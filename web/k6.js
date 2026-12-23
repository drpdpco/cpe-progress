/* Format K-6 — MSBTE "Self Learning Assessment (SLA)" sheet for the whole class (admin only).
 * One row per student: roll no., enrolment no., exam seat no., name, the marks under each SLA activity
 * (the milestones / assessment factors in config.json, each out of its maxMarks) and the total.
 *
 * The student list (students.csv, uploaded by the admin) decides who is on the sheet and supplies the
 * names, enrolment and exam seat numbers; without it the registered group members are used.
 * Rows are sorted by roll no. The K-6 is final once the last milestone has closed and every student has an
 * enrolment and exam seat no. — then it is sorted by exam seat no.
 *
 *   K6.sheet(ds)                     → { rows, final, missing, listed, status }
 *   K6.html(ds, opts)                → printable A4 portrait page (print.html?k6=1)
 *   K6.xlsx(ds)                      → Uint8Array, Excel workbook in the department layout
 *   K6.csvRows(text) / K6.readXlsxRows(bytes) → rows of cells from a CSV or Excel file
 *   K6.parseStudentRows(rows)        → [{ roll, name, enrolment, seat }]
 *   K6.matchStudents(groups, list)   → how the list matches the registered students
 *   K6.applyStudentList(groups, list) → copies enrolment / seat no. onto members (used by sync)
 *   K6.toCsv(list)                   → students.csv text
 *
 * Shared by the dashboard, print.html, scripts/lib/core.js and the tests, so it has no dependencies.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.K6 = factory();
}(typeof self !== 'undefined' ? self : this, () => {
  'use strict';

  const DEFAULTS = {
    board: 'Maharashtra State Board of Technical Education',
    formNo: 'K-6',
    title: 'SELF LEARNING ASSESSMENT (SLA)',
    subtitle: 'Micro Project / Assignments / Activities for specific learning / Skill development',
    institute: '',
    program: '',
    semester: '',
    subject: '',
    subjectTeacher: '',
    minimumMarks: '',
    signatures: ['Name & Sign of Faculty', 'Coordinator', 'Principal'],
  };
  const settings = (cfg) => ({ ...DEFAULTS, ...((cfg && cfg.k6) || {}) });
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtNum = (n) => (Number.isInteger(n) ? String(n) : Number(n).toFixed(1).replace(/\.0$/, ''));
  const memberKey = (m) => String(m.github || m.roll || m.name || '').toLowerCase();
  const cellText = (v) => (v === null || v === undefined ? '' : fmtNum(v));
  const pad2 = (n) => String(n).padStart(2, '0');
  const actLabel = (m) => (m.max ? `${m.name} (${pad2(m.max)})` : m.name);
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

  /** The SLA activities: data.json carries them (ds.milestones); otherwise read config.milestones. */
  function milestones(ds) {
    if (Array.isArray(ds.milestones) && ds.milestones.length) return ds.milestones;
    return ((ds.config && ds.config.milestones) || []).map((m, i) => (typeof m === 'string'
      ? { n: i + 1, name: m, max: 0 }
      : { n: i + 1, name: m.name, max: Number(m.maxMarks) || 0 }));
  }

  /** Each student's mark per milestone and their total (scaled only if finalMarksOutOf differs from the sum of maxima). */
  function index(ds) {
    const maxTotal = milestones(ds).reduce((s, m) => s + (m.max || 0), 0);
    const outOf = Number(ds.config.finalMarksOutOf) || maxTotal;
    const byStudent = new Map();
    for (const m of ds.marks || []) {
      if (m.milestone === undefined) continue;
      if (!byStudent.has(m.student)) byStudent.set(m.student, new Map());
      byStudent.get(m.student).set(m.milestone, m.value);
    }
    const marks = (key) => byStudent.get(key) || new Map();
    const total = (key) => {
      let sum = 0;
      for (const v of marks(key).values()) sum += v;
      return Math.round((maxTotal && outOf !== maxTotal ? (sum / maxTotal) * outOf : sum) * 10) / 10;
    };
    return { outOf, marks, total };
  }

  const cmp = (a, b) => (!a - !b) || a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' });
  const byRoll = (a, b) => cmp(a.roll, b.roll) || a.name.localeCompare(b.name);
  const bySeat = (a, b) => cmp(a.seat, b.seat) || byRoll(a, b);

  // ------------------------------------------------------------ the sheet --
  function sheet(ds) {
    const ix = index(ds);
    const ms = milestones(ds);
    const info = new Map();
    for (const g of ds.groups || []) for (const m of g.members || []) info.set(memberKey(m), { m, g });
    const row = (roll, enrolment, seat, name, key) => {
      const hit = key ? info.get(key) : null;
      const got = hit ? ix.marks(key) : new Map();
      return {
        roll: String(roll || ''), enrolment: String(enrolment || ''), seat: String(seat || ''), name: String(name || (hit ? hit.m.name : '') || ''),
        group: hit ? hit.g.id : null, registered: !!hit, activities: ms.map((x) => (got.has(x.n) ? got.get(x.n) : null)), marks: hit ? ix.total(key) : 0,
      };
    };
    const entries = ds.studentList && Array.isArray(ds.studentList.entries) && ds.studentList.entries.length ? ds.studentList.entries : null;
    const rows = entries
      ? entries.map((e) => row(e.roll, e.enrolment, e.seat, e.name, e.member))
      : [...info.entries()].map(([k, { m }]) => row(m.roll, m.enrolment, m.seatNo, m.name, k));
    const missing = rows.filter((r) => !r.enrolment || !r.seat).length;
    const final = !!ds.semesterComplete && rows.length > 0 && !missing;
    rows.sort(final ? bySeat : byRoll);
    let status = null;
    if (!final) {
      const parts = [];
      if (!ds.semesterComplete) parts.push(ds.currentMilestone ? `up to milestone ${ds.currentMilestone} of ${milestones(ds).length}` : 'semester not started yet');
      if (!rows.length) parts.push('no students yet');
      else if (missing) parts.push(`enrolment / seat no. missing for ${plural(missing, 'student')}`);
      status = `Provisional — ${parts.join(' · ')}`;
    }
    return { rows, final, missing, listed: !!entries, status };
  }

  const rollChars = (rows) => Math.max(0, ...rows.map((r) => r.roll.length));

  // ------------------------------------------------------------ print / PDF --
  function html(ds, { demo = false } = {}) {
    const cfg = ds.config;
    const k = settings(cfg);
    const ms = milestones(ds);
    const outOf = index(ds).outOf;
    const sh = sheet(ds);
    // Column shares follow the template's widths; a wider roll no. column borrows from the name column.
    const rollPct = rollChars(sh.rows) > 3 ? 8 : 4;
    return `<section class="page k6">
      <div class="k6-top"><div class="k6-board">${esc(k.board)}</div><div class="k6-form">${esc(k.formNo)}</div></div>
      <div class="k6-title">${esc(k.title)}</div>
      <div class="k6-sub">${esc(k.subtitle)}</div>
      ${k.institute ? `<div class="k6-inst">Institute Code and Name : ${esc(k.institute)}</div>` : ''}
      <div class="k6-meta">
        <div><u>Academic Year : ${esc(cfg.academicYear || '')}</u></div><div><u>Semester : ${esc(k.semester || cfg.semester || '')}</u></div><div class="r">${sh.status ? `<span class="stamp">${esc(sh.status)}</span>` : ''}</div>
        <div><u>Program : ${esc(k.program)}</u></div><div class="c"><u>Minimum Marks : ${esc(k.minimumMarks)}</u></div><div class="r big"><u>Subject : ${esc(k.subject)}</u></div>
        <div></div><div></div><div class="c"><u>Subject Teacher : ${esc(k.subjectTeacher)}</u></div>
      </div>
      <table class="k6t"><colgroup><col style="width:${rollPct}%"><col style="width:9%"><col style="width:6.5%"><col style="width:${19.5 - rollPct}%">${ms.map(() => `<col style="width:${(51.5 / Math.max(ms.length, 1)).toFixed(2)}%">`).join('')}<col style="width:7%"><col style="width:6.5%"></colgroup>
        <thead><tr><th rowspan="2">Roll no</th><th rowspan="2">Enrolment No</th><th rowspan="2">Exam Seat No</th><th rowspan="2">Name of the student</th>
          <th colspan="${ms.length}">SLA Activities</th><th rowspan="2">SLA Marks according to LE scheme<br>(${esc(outOf)})</th><th rowspan="2">Student Signature</th></tr>
          <tr>${ms.map((m) => `<th class="act">${esc(actLabel(m))}</th>`).join('')}</tr></thead>
        <tbody>${sh.rows.map((r) => `<tr><td>${esc(r.roll)}</td><td>${esc(r.enrolment)}</td><td>${esc(r.seat)}</td><td class="l">${esc(r.name)}</td>
          ${r.activities.map((v) => `<td>${esc(cellText(v))}</td>`).join('')}<td><strong>${esc(fmtNum(r.marks))}</strong></td><td></td></tr>`).join('')
          || `<tr><td colspan="${ms.length + 6}" class="l">No students yet.</td></tr>`}</tbody></table>
      <div class="k6-sign">${k.signatures.map((s) => `<div>${esc(s)}</div>`).join('')}</div>
      ${sh.status ? `<div class="gen">${esc(sh.status)}. Generated on ${esc(new Date(ds.generatedAt).toLocaleString('en-IN'))} from ${esc(ds.repo)}${demo ? ' · SAMPLE DATA' : ''}. The K-6 is final once the last milestone has closed and every student has an enrolment and exam seat no.; it is then sorted by exam seat no.</div>` : ''}
    </section>`;
  }

  // ------------------------------------------------------------------ Excel --
  const xml = (s) => String(s ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const COLS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const colName = (i) => (i < 26 ? COLS[i] : COLS[Math.floor(i / 26) - 1] + COLS[i % 26]);

  // Cell styles (index into cellXfs below), modelled on the department's K-6 template.
  const X = { board: 1, form: 2, title: 3, sub: 4, inst: 5, meta: 6, metaC: 7, subject: 8, teacher: 9, head: 10, act: 11, cell: 12, name: 13, sign: 14, foot: 15, footC: 16, stamp: 17 };
  const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="12">
<font><sz val="11"/><name val="Calibri"/><family val="2"/></font>
<font><b/><sz val="20"/><name val="Times New Roman"/><family val="1"/></font>
<font><b/><sz val="18"/><name val="Times New Roman"/><family val="1"/></font>
<font><b/><sz val="15"/><name val="Times New Roman"/><family val="1"/></font>
<font><b/><sz val="17"/><name val="Times New Roman"/><family val="1"/></font>
<font><b/><u/><sz val="12"/><name val="Times New Roman"/><family val="1"/></font>
<font><b/><u/><sz val="14"/><name val="Times New Roman"/><family val="1"/></font>
<font><b/><sz val="11"/><name val="Times New Roman"/><family val="1"/></font>
<font><sz val="11"/><name val="Times New Roman"/><family val="1"/></font>
<font><sz val="12"/><name val="Times New Roman"/><family val="1"/></font>
<font><b/><sz val="12"/><name val="Times New Roman"/><family val="1"/></font>
<font><b/><sz val="11"/><color rgb="FFB00000"/><name val="Times New Roman"/><family val="1"/></font>
</fonts>
<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>
<border><left style="thin"><color auto="1"/></left><right style="thin"><color auto="1"/></right><top style="thin"><color auto="1"/></top><bottom style="thin"><color auto="1"/></bottom><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="18">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="2" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="5" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center"/></xf>
<xf numFmtId="0" fontId="5" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="6" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
<xf numFmtId="0" fontId="5" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="7" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="8" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="9" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="9" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="8" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="10" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center"/></xf>
<xf numFmtId="0" fontId="10" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="11" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

  function worksheet(ds, sh) {
    const cfg = ds.config;
    const k = settings(cfg);
    const ms = milestones(ds);
    const n = ms.length;
    const last = 4 + n + 1; // column index of "Student Signature"
    const rows = new Map(); // row number → { ht, cells: Map(col → xml) }
    const merges = [];
    const put = (r, c, v, s, ht) => {
      if (!rows.has(r)) rows.set(r, { ht: null, cells: new Map() });
      const row = rows.get(r);
      if (ht) row.ht = ht;
      const ref = colName(c) + r;
      if (v === null || v === undefined || v === '') row.cells.set(c, `<c r="${ref}" s="${s}"/>`);
      else if (typeof v === 'number') row.cells.set(c, `<c r="${ref}" s="${s}"><v>${v}</v></c>`);
      else row.cells.set(c, `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${xml(v)}</t></is></c>`);
    };
    const span = (r, c1, c2, v, s, ht) => { for (let c = c1; c <= c2; c++) put(r, c, c === c1 ? v : null, s, ht); if (c2 > c1) merges.push(`${colName(c1)}${r}:${colName(c2)}${r}`); };

    span(1, 0, last - 1, k.board, X.board, 29.25); put(1, last, k.formNo, X.form);
    span(2, 0, last, k.title, X.title, 29.25);
    span(3, 0, last, k.subtitle, X.sub, 29.25);
    span(4, 0, last, k.institute ? `Institute Code and Name : ${k.institute}` : '', X.inst, 29.25);
    span(5, 0, 2, `Academic Year : ${cfg.academicYear || ''}`, X.meta, 27); put(5, 3, `Semester : ${k.semester || cfg.semester || ''}`, X.meta); span(5, 5, last, sh.status || '', X.stamp);
    span(6, 0, 2, `Program : ${k.program}`, X.meta, 25.5); put(6, 3, `Minimum Marks : ${k.minimumMarks}`, X.metaC); span(6, 5, last, `Subject : ${k.subject}`, X.subject);
    span(7, 5, last, `Subject Teacher : ${k.subjectTeacher}`, X.teacher, 24.75);

    // Table header (rows 8–9): fixed columns span both rows, activities sit under "SLA Activities".
    const fixed = [[0, 'Roll no'], [1, 'Enrolment No'], [2, 'Exam Seat No'], [3, 'Name of the student'], [4 + n, `SLA Marks according to LE scheme\n(${index(ds).outOf})`], [last, 'Student Signature']];
    for (const [c, label] of fixed) { put(8, c, label, X.head, 20.25); put(9, c, null, X.head, 57); merges.push(`${colName(c)}8:${colName(c)}9`); }
    span(8, 4, 3 + n, 'SLA Activities', X.head);
    ms.forEach((m, i) => put(9, 4 + i, actLabel(m), X.act));

    let r = 10;
    for (const s of sh.rows) {
      put(r, 0, /^(0|[1-9]\d{0,8})$/.test(s.roll) ? Number(s.roll) : s.roll, X.cell, 26.25);
      put(r, 1, s.enrolment, X.cell); put(r, 2, s.seat, X.cell); put(r, 3, s.name, X.name);
      s.activities.forEach((v, i) => put(r, 4 + i, v === null ? null : v, X.cell));
      put(r, 4 + n, s.marks, X.cell); put(r, last, null, X.sign);
      r++;
    }
    if (!sh.rows.length) { span(r, 0, last, 'No students yet.', X.name, 26.25); r++; }
    const foot = r + 3;
    const [f1, f2, f3] = k.signatures;
    span(foot, 2, 4, f1 || '', X.footC, 15.75); put(foot, 6, f2 || '', X.foot); put(foot, Math.max(last - 1, 7), f3 || '', X.foot);

    const rl = rollChars(sh.rows);
    const widths = [rl > 3 ? Math.min(14, Math.round((rl * 1.15 + 1.5) * 100) / 100) : 5.89, 14.44, 11, 35.44, ...ms.map((_, i) => (i ? 15 : 14.55)), 11.33, 12.66];
    const sheetRows = [...rows.keys()].sort((a, b) => a - b).map((rn) => {
      const row = rows.get(rn);
      const cells = [...row.cells.keys()].sort((a, b) => a - b).map((c) => row.cells.get(c)).join('');
      return `<row r="${rn}"${row.ht ? ` ht="${row.ht}" customHeight="1"` : ''}>${cells}</row>`;
    }).join('');
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:${colName(last)}${foot}"/>
<sheetViews><sheetView showGridLines="0" workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/>
<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>
<sheetData>${sheetRows}</sheetData>
<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>
<printOptions horizontalCentered="1"/><pageMargins left="0.3" right="0.25" top="0.5" bottom="0.5" header="0" footer="0"/>
<pageSetup paperSize="9" orientation="portrait" fitToWidth="1" fitToHeight="0"/>
</worksheet>`;
  }

  function xlsx(ds) {
    const sh = sheet(ds);
    const files = [
      { name: '[Content_Types].xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>` },
      { name: '_rels/.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
      { name: 'xl/workbook.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView/></bookViews>
<sheets><sheet name="K-6" sheetId="1" r:id="rId1"/></sheets>
<definedNames><definedName name="_xlnm.Print_Titles" localSheetId="0">'K-6'!$8:$9</definedName></definedNames></workbook>` },
      { name: 'xl/_rels/workbook.xml.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
      { name: 'xl/styles.xml', data: STYLES },
      { name: 'xl/worksheets/sheet1.xml', data: worksheet(ds, sh) },
    ];
    return zip(files, new Date(ds.generatedAt || Date.now()));
  }

  // ------------------------------------------------------ the student list --
  /** One CSV/TSV line → cells (quotes, "" escapes; tab- or semicolon-separated when there is no comma). */
  function splitCsvLine(line) {
    const sep = !line.includes(',') && line.includes('\t') ? '\t' : !line.includes(',') && line.includes(';') ? ';' : ',';
    const out = [];
    let cur = '';
    let q = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (q) {
        if (ch !== '"') cur += ch;
        else if (line[i + 1] === '"') { cur += '"'; i++; } else q = false;
      } else if (ch === '"') q = true;
      else if (ch === sep) { out.push(cur.trim()); cur = ''; } else cur += ch;
    }
    out.push(cur.trim());
    return out;
  }
  /** CSV/TSV text → rows of cells. Blank lines and lines starting with # are skipped. */
  const csvRows = (text) => String(text || '').replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith('#')).map(splitCsvLine);

  /**
   * Rows of cells → [{ roll, name, enrolment, seat }]. The heading row (roll / name / enrol / seat) is
   * looked for in the first 20 rows, so a filled-in K-6 sheet works too; without one the columns are
   * roll, name, enrolment, seat. The list ends at the first row with neither a roll no. nor a name.
   */
  function parseStudentRows(rows) {
    const clean = (rows || []).map((r) => (r || []).map((c) => String(c ?? '').replace(/\s+/g, ' ').trim()));
    let col = { roll: 0, name: 1, enrolment: 2, seat: 3 };
    let start = 0;
    const hi = clean.slice(0, 20).findIndex((r) => r.filter((c) => /\broll|enrol|seat|name/i.test(c)).length >= 2);
    if (hi > -1) {
      const h = clean[hi].map((c) => c.toLowerCase());
      const at = (re) => h.findIndex((c) => re.test(c));
      col = { roll: at(/\broll/), name: at(/name/), enrolment: at(/enrol/), seat: at(/seat/) };
      start = hi + 1;
    }
    const get = (r, i) => (i > -1 && r[i] !== undefined ? r[i] : '');
    const out = [];
    for (const r of clean.slice(start)) {
      const x = { roll: get(r, col.roll), name: get(r, col.name), enrolment: get(r, col.enrolment), seat: get(r, col.seat) };
      if (!x.roll && !x.name) { if (out.length) break; continue; }
      out.push(x);
    }
    return out;
  }
  const parseStudentList = (text) => parseStudentRows(csvRows(text));

  const normRoll = (v) => { const x = String(v || '').trim().toLowerCase().replace(/\s+/g, ''); return /^\d+$/.test(x) ? String(Number(x)) : x; };
  const normName = (v) => String(v || '').toLowerCase().replace(/[.\s]+/g, ' ').trim();

  /** Matches list rows to registered group members: by roll no. (01 = 1), else by exact name. */
  function matchStudents(groups, list) {
    const members = [];
    for (const g of groups || []) for (const m of g.members || []) members.push({ m, g });
    const byRollNo = new Map();
    const byName = new Map();
    members.forEach(({ m }, i) => {
      if (m.roll && !byRollNo.has(normRoll(m.roll))) byRollNo.set(normRoll(m.roll), i);
      if (m.name) { const k = normName(m.name); byName.set(k, byName.has(k) ? -1 : i); }
    });
    const used = new Set();
    const seen = new Set();
    const duplicates = [];
    const entries = (list || []).map((e) => {
      const rk = normRoll(e.roll);
      if (e.roll) { if (seen.has(rk)) duplicates.push(e.roll); seen.add(rk); }
      let i = e.roll && byRollNo.has(rk) ? byRollNo.get(rk) : -1;
      if (i < 0 && e.name && byName.get(normName(e.name)) > -1) i = byName.get(normName(e.name));
      if (i > -1 && used.has(i)) i = -1; // each registered student is matched once
      if (i > -1) used.add(i);
      return { roll: e.roll || '', name: e.name || '', enrolment: e.enrolment || '', seat: e.seat || '', member: i > -1 ? memberKey(members[i].m) : null, group: i > -1 ? members[i].g.id : null };
    });
    return {
      entries,
      students: members.length,
      matched: used.size,
      unmatched: entries.filter((e) => !e.member).map((e) => e.roll || e.name),
      notListed: members.filter((_, i) => !used.has(i)).map(({ m, g }) => ({ roll: m.roll || '', name: m.name || '', group: g.id })),
      duplicates,
      incomplete: entries.filter((e) => !e.enrolment || !e.seat).map((e) => e.roll || e.name),
    };
  }

  /** Copies enrolment / exam seat numbers onto the matched members; returns the list summary for data.json. */
  function applyStudentList(groups, list) {
    for (const g of groups || []) for (const m of g.members || []) { delete m.enrolment; delete m.seatNo; }
    if (!list || !list.length) return null;
    const r = matchStudents(groups, list);
    const byKey = new Map();
    for (const g of groups || []) for (const m of g.members || []) byKey.set(memberKey(m), m);
    for (const e of r.entries) {
      const m = e.member ? byKey.get(e.member) : null;
      if (!m) continue;
      if (e.enrolment) m.enrolment = e.enrolment;
      if (e.seat) m.seatNo = e.seat;
    }
    return { rows: list.length, ...r };
  }

  function toCsv(list) {
    const cell = (v) => { const s = String(v ?? ''); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    return ['Roll no,Name,Enrolment no,Exam seat no', ...list.map((x) => [x.roll, x.name, x.enrolment, x.seat].map(cell).join(','))].join('\n') + '\n';
  }

  // -------------------------------------------- reading an uploaded .xlsx --
  const unxml = (s) => String(s).replace(/&(?:#(\d+)|#x([0-9a-f]+)|(amp|lt|gt|quot|apos));/gi, (_, d, h, n) => (d ? String.fromCodePoint(+d) : h ? String.fromCodePoint(parseInt(h, 16)) : { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[n.toLowerCase()]));
  const textOf = (s) => unxml([...String(s).matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g)].map((m) => m[1]).join(''));

  async function inflateRaw(data) {
    const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  /** Reads the files of a ZIP (stored or deflated) whose names pass `want`. */
  async function unzip(bytes, want) {
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    let eocd = -1;
    for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new Error('This is not an Excel (.xlsx) file.');
    const dec = new TextDecoder();
    const out = {};
    let p = dv.getUint32(eocd + 16, true);
    for (let n = dv.getUint16(eocd + 10, true); n > 0; n--) {
      if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('The Excel file is damaged.');
      const method = dv.getUint16(p + 10, true);
      const size = dv.getUint32(p + 20, true);
      const nlen = dv.getUint16(p + 28, true);
      const name = dec.decode(b.subarray(p + 46, p + 46 + nlen));
      const off = dv.getUint32(p + 42, true);
      p += 46 + nlen + dv.getUint16(p + 30, true) + dv.getUint16(p + 32, true);
      if (!want(name)) continue;
      const start = off + 30 + dv.getUint16(off + 26, true) + dv.getUint16(off + 28, true);
      const raw = b.subarray(start, start + size);
      out[name] = dec.decode(method === 8 ? await inflateRaw(raw) : raw);
    }
    return out;
  }
  const colIndex = (ref) => { let n = 0; for (const ch of String(ref).replace(/\d+$/, '').toUpperCase()) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };

  /** First worksheet of an .xlsx file → rows of cell texts. */
  async function readXlsxRows(bytes) {
    const files = await unzip(bytes, (n) => /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/i.test(n));
    const rid = (/<(?:\w+:)?sheet\b[^>]*?\s(?:\w+:)?id="([^"]+)"/.exec(files['xl/workbook.xml'] || '') || [])[1];
    const rel = rid && [...(files['xl/_rels/workbook.xml.rels'] || '').matchAll(/<Relationship\b[^>]*>/g)].map((m) => m[0]).find((t) => t.includes(`Id="${rid}"`));
    const target = rel ? (/Target="([^"]+)"/.exec(rel) || [])[1] : null;
    const path = target ? (target.startsWith('/') ? target.slice(1) : `xl/${target}`) : Object.keys(files).filter((n) => /^xl\/worksheets\//i.test(n)).sort()[0];
    const ws = path && files[path];
    if (!ws) throw new Error('No worksheet found in the Excel file.');
    const shared = [...(files['xl/sharedStrings.xml'] || '').matchAll(/<(?:\w+:)?si>([\s\S]*?)<\/(?:\w+:)?si>/g)].map((m) => textOf(m[1]));
    const rows = [];
    let next = 0;
    for (const rm of ws.matchAll(/<(?:\w+:)?row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g)) {
      const rn = Number((/\sr="(\d+)"/.exec(rm[1]) || [])[1]) - 1;
      const ri = Number.isInteger(rn) && rn >= 0 ? rn : next;
      next = ri + 1;
      const cells = [];
      let ci = 0;
      for (const cm of (rm[2] || '').matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
        const ref = (/\sr="([A-Z]+\d*)"/i.exec(cm[1]) || [])[1];
        ci = ref ? colIndex(ref) : ci;
        const type = (/\st="([^"]+)"/.exec(cm[1]) || [])[1];
        const inner = cm[2] || '';
        const v = (/<(?:\w+:)?v>([\s\S]*?)<\/(?:\w+:)?v>/.exec(inner) || [])[1];
        let s = '';
        if (type === 's') s = shared[Number(v)] ?? '';
        else if (type === 'inlineStr') s = textOf(inner);
        else if (v !== undefined) {
          s = unxml(v);
          const num = Number(s);
          if (!type && /e/i.test(s) && Number.isFinite(num)) s = Number.isInteger(num) ? num.toLocaleString('en-US', { useGrouping: false }) : String(num);
        }
        cells[ci] = s;
        ci++;
      }
      rows[ri] = Array.from(cells, (c) => c ?? '');
    }
    return Array.from(rows, (r) => r || []);
  }

  // ------------------------------------------------- minimal ZIP (stored) --
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let j = 0; j < 8; j++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(buf) { let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

  function zip(files, when) {
    const enc = new TextEncoder();
    const d = Number.isNaN(when.getTime()) ? new Date() : when;
    const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    const date = ((Math.max(d.getFullYear(), 1980) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    const parts = [];
    const central = [];
    let offset = 0;
    for (const f of files) {
      const name = enc.encode(f.name);
      const data = enc.encode(f.data);
      const crc = crc32(data);
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true);
      lh.setUint16(10, time, true); lh.setUint16(12, date, true); lh.setUint32(14, crc, true);
      lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true); lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
      parts.push(new Uint8Array(lh.buffer), name, data);
      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true);
      ch.setUint16(12, time, true); ch.setUint16(14, date, true); ch.setUint32(16, crc, true);
      ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true); ch.setUint16(28, name.length, true);
      ch.setUint32(42, offset, true);
      central.push(new Uint8Array(ch.buffer), name);
      offset += 30 + name.length + data.length;
    }
    const csize = central.reduce((s, p) => s + p.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
    end.setUint32(12, csize, true); end.setUint32(16, offset, true);
    const all = [...parts, ...central, new Uint8Array(end.buffer)];
    const out = new Uint8Array(all.reduce((s, p) => s + p.length, 0));
    let pos = 0;
    for (const p of all) { out.set(p, pos); pos += p.length; }
    return out;
  }

  return {
    sheet, html, xlsx, settings, milestones, crc32,
    splitCsvLine, csvRows, parseStudentRows, parseStudentList, matchStudents, applyStudentList, toCsv, readXlsxRows,
  };
}));
