/* Format K-6 — MSBTE "Self Learning Assessment (SLA)" sheet, one per subject teacher.
 * Each SLA activity is a milestone from config.json: the cell shows ✓ and the week the group
 * reported it. The last column is the student's final marks (out of finalMarksOutOf).
 * Enrolment / exam seat numbers come from students.csv (members' `enrolment` / `seatNo`).
 *
 *   K6.sheets(ds, facultyKey?)        → [{ teacher, groups, rows }]   (all teachers when no key)
 *   K6.html(ds, facultyKey?, opts)    → printable A4 portrait pages (print.html?k6=1)
 *   K6.xlsx(ds, facultyKey?)          → Uint8Array, an Excel workbook (one worksheet per teacher)
 *
 * Shared by the dashboard, print.html and the Node tests, so it has no dependencies.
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
    minimumMarks: '',
    signatures: ['Name & Sign of Faculty', 'Coordinator', 'Principal'],
  };
  const settings = (cfg) => ({ ...DEFAULTS, ...((cfg && cfg.k6) || {}) });
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtNum = (n) => (Number.isInteger(n) ? String(n) : Number(n).toFixed(1).replace(/\.0$/, ''));
  const memberKey = (m) => String(m.github || m.roll || m.name || '').toLowerCase();
  const tick = (w) => (w ? `✓ Wk ${w}` : '');

  function milestones(cfg) {
    return (cfg.milestones || []).map((m) => (typeof m === 'string' ? { name: m } : { name: m.name, from: m.from || m.to || m.week, to: m.to || m.week }));
  }

  /** Marks totals and the week each group first reported each milestone. */
  function index(ds) {
    const cfg = ds.config;
    const maxTotal = (Number(cfg.marksPerWeek) || 10) * cfg.totalWeeks;
    const outOf = Number(cfg.finalMarksOutOf) || maxTotal;
    const sums = new Map();
    for (const m of ds.marks || []) sums.set(m.student, (sums.get(m.student) || 0) + m.value);
    const names = new Set(milestones(cfg).map((m) => m.name));
    const done = new Map();
    for (const r of ds.reports || []) {
      if (r.type !== 'weekly' || r.duplicate || !names.has(r.milestone)) continue;
      if (!done.has(r.groupId)) done.set(r.groupId, new Map());
      const d = done.get(r.groupId);
      if (!d.has(r.milestone) || r.week < d.get(r.milestone)) d.set(r.milestone, r.week);
    }
    const final = (key) => Math.round(((sums.get(key) || 0) / maxTotal) * outOf * 10) / 10;
    return { outOf, final, done };
  }

  const byRoll = (a, b) => (!a.roll - !b.roll) || a.roll.localeCompare(b.roll, 'en', { numeric: true, sensitivity: 'base' }) || a.name.localeCompare(b.name);

  /** One sheet per subject teacher (in config order); groups without a teacher go last. */
  function sheets(ds, facultyKey) {
    const fk = facultyKey ? String(facultyKey).toLowerCase() : null;
    const ix = index(ds);
    const ms = milestones(ds.config);
    const teachers = (ds.config.faculty || []).filter((f) => f && typeof f === 'object' && f.github)
      .map((f) => ({ key: String(f.github).toLowerCase(), name: f.name || f.github }));
    const byTeacher = new Map();
    for (const g of ds.groups || []) {
      const k = g.faculty && g.faculty.github ? String(g.faculty.github).toLowerCase() : '';
      if (fk && k !== fk) continue;
      if (!byTeacher.has(k)) byTeacher.set(k, []);
      byTeacher.get(k).push(g);
    }
    const keys = fk ? [fk] : [...teachers.map((t) => t.key).filter((k) => byTeacher.has(k)), ...[...byTeacher.keys()].filter((k) => !teachers.some((t) => t.key === k))];
    return keys.map((k) => {
      const groups = byTeacher.get(k) || [];
      const t = teachers.find((x) => x.key === k);
      const name = t ? t.name : k ? (groups[0] && groups[0].faculty && groups[0].faculty.name) || k : 'Not assigned';
      const rows = [];
      for (const g of groups) {
        const d = ix.done.get(g.id) || new Map();
        for (const m of g.members || []) {
          rows.push({
            roll: String(m.roll || ''), enrolment: String(m.enrolment || ''), seat: String(m.seatNo || ''), name: String(m.name || ''), group: g.id,
            activities: ms.map((x) => d.get(x.name) || null), marks: ix.final(memberKey(m)),
          });
        }
      }
      rows.sort(byRoll);
      return { teacher: { key: k, name }, groups: groups.map((g) => g.id), rows };
    });
  }

  function status(ds) {
    if (ds.semesterComplete) return null;
    return ds.currentWeek ? `Provisional — up to week ${ds.currentWeek} of ${ds.config.totalWeeks}` : 'Provisional — semester not started yet';
  }

  // ------------------------------------------------------------ print / PDF --
  function html(ds, facultyKey, { demo = false } = {}) {
    const cfg = ds.config;
    const k = settings(cfg);
    const ms = milestones(cfg);
    const outOf = index(ds).outOf;
    const st = status(ds);
    const list = sheets(ds, facultyKey);
    if (!list.length) return '<section class="page k6"><p>No registered groups yet.</p></section>';
    // Column shares follow the template's widths; a wider roll no. column borrows from the name column.
    return list.map((sh) => { const rollPct = rollChars(sh) > 3 ? 8 : 4; return `<section class="page k6">
      <div class="k6-top"><div class="k6-board">${esc(k.board)}</div><div class="k6-form">${esc(k.formNo)}</div></div>
      <div class="k6-title">${esc(k.title)}</div>
      <div class="k6-sub">${esc(k.subtitle)}</div>
      ${k.institute ? `<div class="k6-inst">Institute Code and Name : ${esc(k.institute)}</div>` : ''}
      <div class="k6-meta">
        <div><u>Academic Year : ${esc(cfg.academicYear || '')}</u></div><div><u>Semester : ${esc(k.semester || cfg.semester || '')}</u></div><div class="r">${st ? `<span class="stamp">${esc(st)}</span>` : ''}</div>
        <div><u>Program : ${esc(k.program)}</u></div><div class="c"><u>Minimum Marks : ${esc(k.minimumMarks)}</u></div><div class="r big"><u>Subject : ${esc(k.subject)}</u></div>
        <div></div><div></div><div class="c"><u>Subject Teacher : ${esc(sh.teacher.name)}</u></div>
      </div>
      <table class="k6t"><colgroup><col style="width:${rollPct}%"><col style="width:9%"><col style="width:6.5%"><col style="width:${19.5 - rollPct}%">${ms.map(() => `<col style="width:${(51.5 / Math.max(ms.length, 1)).toFixed(2)}%">`).join('')}<col style="width:7%"><col style="width:6.5%"></colgroup>
        <thead><tr><th rowspan="2">Roll no</th><th rowspan="2">Enrolment No</th><th rowspan="2">Exam Seat No</th><th rowspan="2">Name of the student</th>
          <th colspan="${ms.length}">SLA Activities</th><th rowspan="2">SLA Marks according to LE scheme<br>(${esc(outOf)})</th><th rowspan="2">Student Signature</th></tr>
          <tr>${ms.map((m) => `<th class="act">${esc(m.name)}</th>`).join('')}</tr></thead>
        <tbody>${sh.rows.map((r) => `<tr><td>${esc(r.roll)}</td><td>${esc(r.enrolment)}</td><td>${esc(r.seat)}</td><td class="l">${esc(r.name)}</td>
          ${r.activities.map((w) => `<td>${esc(tick(w))}</td>`).join('')}<td><strong>${esc(fmtNum(r.marks))}</strong></td><td></td></tr>`).join('')
          || `<tr><td colspan="${ms.length + 6}" class="l">No registered groups are assigned to this teacher yet.</td></tr>`}</tbody></table>
      <div class="k6-sign">${k.signatures.map((s) => `<div>${esc(s)}</div>`).join('')}</div>
      ${st ? `<div class="gen">${esc(st)}. Generated on ${esc(new Date(ds.generatedAt).toLocaleString('en-IN'))} from ${esc(ds.repo)}${demo ? ' · SAMPLE DATA' : ''}. The final K-6 is produced after week ${esc(cfg.totalWeeks)} closes.</div>` : ''}
    </section>`; }).join('');
  }
  /** Longest roll no. on a sheet: class roll numbers (1–99) keep the template's narrow column. */
  const rollChars = (sh) => Math.max(0, ...sh.rows.map((r) => r.roll.length));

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
    const ms = milestones(cfg);
    const n = ms.length;
    const last = 4 + n + 1; // column index of "Student Signature"
    const L = colName(last);
    const st = status(ds);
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
    span(5, 0, 2, `Academic Year : ${cfg.academicYear || ''}`, X.meta, 27); put(5, 3, `Semester : ${k.semester || cfg.semester || ''}`, X.meta); span(5, 5, last, st || '', X.stamp);
    span(6, 0, 2, `Program : ${k.program}`, X.meta, 25.5); put(6, 3, `Minimum Marks : ${k.minimumMarks}`, X.metaC); span(6, 5, last, `Subject : ${k.subject}`, X.subject);
    span(7, 5, last, `Subject Teacher : ${sh.teacher.name}`, X.teacher, 24.75);

    // Table header (rows 8–9): fixed columns span both rows, activities sit under "SLA Activities".
    const fixed = [[0, 'Roll no'], [1, 'Enrolment No'], [2, 'Exam Seat No'], [3, 'Name of the student'], [4 + n, `SLA Marks according to LE scheme\n(${index(ds).outOf})`], [last, 'Student Signature']];
    for (const [c, label] of fixed) { put(8, c, label, X.head, 20.25); put(9, c, null, X.head, 57); merges.push(`${colName(c)}8:${colName(c)}9`); }
    span(8, 4, 3 + n, 'SLA Activities', X.head);
    ms.forEach((m, i) => put(9, 4 + i, m.name, X.act));

    let r = 10;
    for (const s of sh.rows) {
      put(r, 0, /^\d+$/.test(s.roll) ? Number(s.roll) : s.roll, X.cell, 26.25);
      put(r, 1, s.enrolment, X.cell); put(r, 2, s.seat, X.cell); put(r, 3, s.name, X.name);
      s.activities.forEach((w, i) => put(r, 4 + i, tick(w), X.cell));
      put(r, 4 + n, s.marks, X.cell); put(r, last, null, X.sign);
      r++;
    }
    if (!sh.rows.length) { span(r, 0, last, 'No registered groups are assigned to this teacher yet.', X.name, 26.25); r++; }
    const foot = r + 3;
    const [f1, f2, f3] = k.signatures;
    span(foot, 2, 4, f1 || '', X.footC, 15.75); put(foot, 6, f2 || '', X.foot); put(foot, Math.max(last - 1, 7), f3 || '', X.foot);

    const rl = rollChars(sh);
    const widths = [rl > 3 ? Math.min(14, Math.round((rl * 1.15 + 1.5) * 100) / 100) : 5.89, 14.44, 11, 35.44, ...ms.map((_, i) => (i ? 15 : 14.55)), 11.33, 12.66];
    const sheetRows = [...rows.keys()].sort((a, b) => a - b).map((rn) => {
      const row = rows.get(rn);
      const cells = [...row.cells.keys()].sort((a, b) => a - b).map((c) => row.cells.get(c)).join('');
      return `<row r="${rn}"${row.ht ? ` ht="${row.ht}" customHeight="1"` : ''}>${cells}</row>`;
    }).join('');
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:${L}${foot}"/>
<sheetViews><sheetView showGridLines="0" workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/>
<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>
<sheetData>${sheetRows}</sheetData>
<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>
<printOptions horizontalCentered="1"/><pageMargins left="0.3" right="0.25" top="0.5" bottom="0.5" header="0" footer="0"/>
<pageSetup paperSize="9" orientation="portrait" fitToWidth="1" fitToHeight="0"/>
</worksheet>`;
  }

  /** Excel sheet names: ≤31 chars, no []:*?/\ and unique. */
  function sheetNames(list) {
    const used = new Set();
    return list.map((sh) => {
      const base = (`K-6 ${sh.teacher.name}`.replace(/[[\]:*?/\\']/g, ' ').replace(/\s+/g, ' ').trim() || 'K-6').slice(0, 31);
      let name = base;
      for (let i = 2; used.has(name.toLowerCase()); i++) name = `${base.slice(0, 31 - String(i).length - 1)} ${i}`;
      used.add(name.toLowerCase());
      return name;
    });
  }

  function xlsx(ds, facultyKey) {
    let list = sheets(ds, facultyKey);
    if (!list.length) list = [{ teacher: { key: '', name: '' }, groups: [], rows: [] }];
    const names = sheetNames(list);
    const files = [
      { name: '[Content_Types].xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
${list.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>` },
      { name: '_rels/.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
      { name: 'xl/workbook.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView/></bookViews>
<sheets>${names.map((nm, i) => `<sheet name="${xml(nm)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>
<definedNames>${names.map((nm, i) => `<definedName name="_xlnm.Print_Titles" localSheetId="${i}">'${xml(nm.replace(/'/g, "''"))}'!$8:$9</definedName>`).join('')}</definedNames></workbook>` },
      { name: 'xl/_rels/workbook.xml.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${list.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
      { name: 'xl/styles.xml', data: STYLES },
      ...list.map((sh, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: worksheet(ds, sh) })),
    ];
    return zip(files, new Date(ds.generatedAt || Date.now()));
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

  return { sheets, html, xlsx, status, settings, tick, crc32 };
}));
