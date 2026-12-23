/* Printable progress reports (A4 landscape). Used for "Print / Save as PDF" and by the PDF generator.
 *   print.html?group=G01        group report incl. every member's individual progress and marks
 *   print.html?student=<key>    one student's report
 *   print.html?all=groups       every group report, one after another
 *   print.html?all=students     every student report
 *   print.html?marksheet=1      consolidated marksheet
 *   print.html?k6=1             Format K-6 (SLA) for the whole class
 *   add &demo to use the sample data
 */
(() => {
  'use strict';
  const q = new URLSearchParams(location.search);
  const DEMO = q.has('demo');
  const doc = document.getElementById('doc');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtDate = (iso) => {
    if (!iso) return '—';
    const d = new Date(iso.length === 10 ? iso + 'T00:00:00' : iso);
    return Number.isNaN(d.getTime()) ? esc(iso) : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  };
  const fmtNum = (n) => (Number.isInteger(n) ? String(n) : Number(n).toFixed(1).replace(/\.0$/, ''));
  const lines = (t) => {
    const items = String(t || '').split(/\r?\n/).map((l) => l.trim().replace(/^(?:[-*+]|\d+[.)])\s+/, '')).filter(Boolean);
    return items.length ? items.map((l) => `-${esc(l)}`).join('<br>') : '—';
  };

  let D;
  let cfg;
  const idx = {};

  /** Milestone n's deadline: the one the group's teacher or an admin set (D.deadlines), else its last date. */
  const dueMs = (n, gid) => {
    const set = gid && D.deadlines && D.deadlines[gid] && D.deadlines[gid][n];
    return Date.parse(`${set ? set.date : (msOf(n) || {}).end}T23:59:59${cfg.timezone || 'Z'}`);
  };
  const genAt = () => Date.parse(D.generatedAt);
  /** The milestones in the progress tables: those that have started, all of them at the end of the semester. */
  const msShown = () => { const l = D.semesterComplete ? milestones() : milestones().filter(msOpen); return l.length ? l : milestones().slice(0, 1); };
  const memberKey = (m) => String(m.github || m.roll || m.name || '').toLowerCase();
  /** The SLA milestones (assessment factors) as computed by the sync — web/schedule.js. */
  const milestones = () => D.milestones || [];
  const msOf = (n) => milestones().find((ms) => ms.n === n);
  // Marks: one per milestone, each out of its own maximum; total out of their sum (scaled only if finalMarksOutOf differs).
  const markMilestones = () => milestones().filter((m) => m.max > 0);
  const maxTotal = () => markMilestones().reduce((a, m) => a + m.max, 0);
  const finalOutOf = () => Number(cfg.finalMarksOutOf) || maxTotal();
  const scaled = () => maxTotal() > 0 && finalOutOf() !== maxTotal();
  const msOpen = (ms) => !ms.start || genAt() >= Date.parse(`${ms.start}T00:00:00${cfg.timezone || 'Z'}`);
  const msOver = (ms) => !!ms.end && genAt() > Date.parse(`${ms.end}T23:59:59${cfg.timezone || 'Z'}`);
  const msDates = (ms) => (ms.start && ms.end ? `${fmtDate(ms.start)} – ${fmtDate(ms.end)}` : 'no dates set');
  /** First column of the progress tables. */
  const msCell = (ms) => `<strong>M${ms.n}</strong> ${esc(ms.short)}<br><span class="muted">${esc(msDates(ms))}</span>`;
  const facultyName = (login) => {
    const f = (cfg.faculty || []).find((x) => typeof x === 'object' && String(x.github).toLowerCase() === String(login).toLowerCase());
    return f ? f.name : login;
  };
  const guideOf = (g) => (g && g.faculty ? g.faculty.name : (g && g.guide) || '—');

  function index() {
    idx.groups = new Map(D.groups.map((g) => [g.id, g]));
    idx.group = new Map(); // group → milestone number → its group report
    idx.indiv = new Map(); // GitHub username → milestone number → the student's individual task
    for (const r of D.reports) {
      if (r.duplicate) continue;
      const map = r.type === 'group' ? idx.group : idx.indiv;
      const k = r.type === 'group' ? r.groupId : r.author.toLowerCase();
      if (!map.has(k)) map.set(k, new Map());
      map.get(k).set(r.milestone, r);
    }
    idx.marks = new Map();
    for (const m of D.marks || []) {
      if (!idx.marks.has(m.student)) idx.marks.set(m.student, new Map());
      if (m.milestone !== undefined) idx.marks.get(m.student).set(m.milestone, m);
    }
  }
  const marksOf = (key) => idx.marks.get(key) || new Map();
  function total(key) {
    let sum = 0;
    for (const m of marksOf(key).values()) sum += m.value;
    return { sum: Math.round(sum * 100) / 100, final: Math.round((scaled() ? (sum / maxTotal()) * finalOutOf() : sum) * 10) / 10, count: marksOf(key).size };
  }

  function status(r, n, gid) {
    if (r) {
      const late = r.late ? '<br><span class="muted">(submitted late)</span>' : '';
      if (r.review && r.review.status === 'approved') return `Approved${late}`;
      if (r.review && r.review.status === 'revise') return `<span class="bad">Needs revision</span>${late}`;
      return `Submitted – awaiting review${late}`;
    }
    return genAt() > dueMs(n, gid) ? '<span class="bad">Not submitted</span>' : 'Due';
  }
  const commits = (r) => (r && r.commits.length ? r.commits.map((c) => `<span class="mono">${esc(c.short || c.input.slice(0, 7))}</span> ${
    c.status === 'verified' ? '<span class="ok">✓</span>' : c.status === 'not-found' ? '<span class="bad">✗ not found</span>' : '<span class="muted">?</span>'}`).join('<br>') : '—');
  /**
   * Like the dashboard (seeRemarks in app.js): a teacher signed in to the dashboard sees only their own remarks;
   * the admin, students and the PDF generator (not signed in) see them all.
   */
  function teacherLogin() {
    let a = null;
    try { const k = DEMO ? 'cpe-auth-demo' : 'cpe-auth'; a = JSON.parse(sessionStorage.getItem(k) || localStorage.getItem(k) || 'null'); } catch { a = null; }
    const l = a && a.login ? String(a.login).toLowerCase() : '';
    if (!l) return null;
    const admins = [String(D.repo || '').split('/')[0], ...(cfg.admins || []), ...(cfg.coordinators || []), ...(cfg.faculty || []).filter((f) => typeof f === 'string')].map((x) => String(x).toLowerCase());
    const isFaculty = (cfg.faculty || []).some((f) => typeof f === 'object' && String(f.github).toLowerCase() === l);
    if (admins.includes(l) && a.as !== 'faculty') return null;
    return isFaculty ? l : null;
  }
  const seeRemarks = (list) => { const t = teacherLogin(); return t ? (list || []).filter((m) => String(m.by || '').toLowerCase() === t) : list || []; };
  const remarks = (r) => (r && seeRemarks(r.remarks).length ? seeRemarks(r.remarks).map((m) => `<div class="remark">${esc(m.text || '')}${m.score !== null && m.score !== undefined ? ` [${esc(m.score)}/${esc(m.outOf || 10)}]` : ''} – <em>${esc(facultyName(m.by))}</em></div>`).join('') : '—');

  function header(title) {
    const kind = D.semesterComplete
      ? '<span class="stamp final">Final report</span>'
      : `<span class="stamp">${D.currentMilestone ? `Provisional — up to milestone ${D.currentMilestone} of ${milestones().length}` : 'Provisional — semester not started yet'}</span>`;
    return `<div class="head"><h1>${esc(cfg.institute)}</h1>
      <div class="sub">Semester ${esc(cfg.semester)} - ${esc(cfg.courseName)} · Academic Year ${esc(cfg.academicYear)}</div>
      <h2>${esc(title)}</h2>
      <div class="kind">${kind} &nbsp; Semester: ${fmtDate(cfg.semesterStart)} – ${fmtDate(cfg.semesterEnd)}</div></div>`;
  }
  function footer(signNames = {}) {
    const labels = cfg.reportSignatures || ['Project Guide', 'Project Coordinator', 'Head of Department'];
    return `<div class="sign">${labels.map((l) => `<div><div class="who">${esc(signNames[l] || '')}</div><div class="line">${esc(l)}</div></div>`).join('')}</div>
      <div class="gen">Generated on ${new Date(D.generatedAt).toLocaleString('en-IN')} by ${esc(cfg.courseName)} Progress Tracker · data from ${esc(D.repo)}${DEMO ? ' · SAMPLE DATA' : ''}</div>`;
  }

  /** Students × milestones: one mark per SLA milestone, then the total. */
  function marksTable(rows) {
    const mss = markMilestones();
    return `<table class="marks"><thead><tr><th class="l">Roll no.</th><th class="l">Student name</th>${rows.some((x) => x.group) ? '<th class="l">Group</th>' : ''}
      ${mss.map((ms) => `<th title="${esc(ms.name)}">M${ms.n} ${esc(ms.short || '')}<br>/${ms.max}</th>`).join('')}<th>Total<br>/${maxTotal()}</th>${scaled() ? `<th>Final<br>/${finalOutOf()}</th>` : ''}</tr></thead><tbody>
      ${rows.map(({ m, group }) => {
        const k = memberKey(m);
        const mm = marksOf(k);
        const t = total(k);
        return `<tr><td class="l">${esc(m.roll || '—')}</td><td class="l">${esc(m.name)}</td>${group ? `<td class="l">${esc(group.id)}</td>` : ''}
          ${mss.map((ms) => `<td>${mm.has(ms.n) ? fmtNum(mm.get(ms.n).value) : (msOver(ms) ? '–' : '')}</td>`).join('')}
          <td><strong>${fmtNum(t.sum)}</strong></td>${scaled() ? `<td><strong>${fmtNum(t.final)}</strong></td>` : ''}</tr>`;
      }).join('')}</tbody></table>`;
  }

  function individualTable(m, g) {
    const map = (m.github && idx.indiv.get(m.github.toLowerCase())) || new Map();
    return `<table><thead><tr><th style="width:14%">Milestone</th><th style="width:8%">Date</th><th style="width:25%">Tasks completed</th><th style="width:9%">Module</th>
      <th style="width:11%">Git Commit ID</th><th class="c" style="width:5%">Hours</th><th style="width:20%">Faculty remarks</th><th style="width:8%">Status</th></tr></thead><tbody>
      ${msShown().map((ms) => {
        const r = map.get(ms.n);
        return `<tr><td>${msCell(ms)}</td><td>${r ? fmtDate(r.date || r.createdAt) : '—'}</td><td>${r ? lines(r.activities) : '—'}</td><td>${r ? esc(r.contribution || '—') : '—'}</td>
          <td>${commits(r)}</td><td class="c">${r && r.hours ? esc(r.hours) : '—'}</td><td>${remarks(r)}</td><td>${status(r, ms.n, g && g.id)}</td></tr>`;
      }).join('')}</tbody></table>`;
  }

  function groupReport(g) {
    const reps = idx.group.get(g.id) || new Map();
    return `<section class="page">${header('Group Progress Report')}
      <table class="info"><tbody>
        <tr><th>Group</th><td>${esc(g.id)}</td><th>Project guide</th><td>${esc(guideOf(g))}</td></tr>
        <tr><th>Project title</th><td colspan="3">${esc(g.title)}</td></tr>
        <tr><th>Team members</th><td colspan="3">${g.members.map((m) => `${esc(m.name)}${m.roll ? ` (${esc(m.roll)})` : ''}`).join(', ') || '—'}</td></tr>
        <tr><th>Repository</th><td colspan="3">${esc(g.repo ? g.repo.url : g.repoInput || '—')}</td></tr>
        <tr><th>Domain</th><td>${esc(g.domain || '—')}</td><th>Division</th><td>${esc(g.division || '—')}</td></tr>
      </tbody></table>

      <table><thead><tr><th style="width:14%">Milestone</th><th style="width:8%">Date</th><th style="width:23%">Activity completed</th><th style="width:14%">Evidence</th>
        <th style="width:12%">Git Commit ID / Version No.</th><th style="width:19%">Faculty remarks</th><th style="width:10%">Status</th></tr></thead><tbody>
        ${msShown().map((ms) => {
          const r = reps.get(ms.n);
          return `<tr><td>${msCell(ms)}</td><td>${r ? fmtDate(r.date || r.createdAt) : '—'}</td><td>${r ? lines(r.activities) : '—'}</td><td class="links">${r && r.milestoneDetails ? lines(r.milestoneDetails) : '—'}</td><td>${commits(r)}</td><td>${remarks(r)}</td><td>${status(r, ms.n, g.id)}</td></tr>`;
        }).join('')}
      </tbody></table>

      <h3>SLA marks of team members (one mark per milestone)</h3>
      ${marksTable(g.members.map((m) => ({ m })))}

      <h3>Individual progress of team members</h3>
      ${g.members.map((m) => `<h4>${esc(m.name)}${m.roll ? ` (${esc(m.roll)})` : ''}${m.github ? ` <span class="muted">· GitHub: ${esc(m.github)}</span>` : ''} — SLA marks ${fmtNum(total(memberKey(m)).final)}/${finalOutOf()}</h4>${individualTable(m, g)}`).join('')}

      <h3>Milestones (SLA factors)</h3>
      <table><thead><tr><th class="c" style="width:4%">#</th><th>Milestone</th><th class="c" style="width:8%">Max marks</th><th class="c" style="width:22%">Schedule · assessment</th><th style="width:22%">Group report</th></tr></thead><tbody>
        ${milestones().map((ms, i) => {
          const r = reps.get(ms.n);
          const st = r || genAt() > dueMs(ms.n, g.id) ? status(r, ms.n, g.id) : msOpen(ms) ? 'In progress' : 'Not started';
          return `<tr><td class="c">M${i + 1}</td><td>${esc(ms.name)}</td><td class="c">${ms.max ? esc(ms.max) : '—'}</td><td class="c">${esc(msDates(ms))}${ms.end ? `<br>Assessment by ${esc(fmtDate(ms.end))}` : ''}</td><td>${st}</td></tr>`;
        }).join('')}
      </tbody></table>
      ${seeRemarks(g.remarks).length ? `<h3>General remarks</h3><table><tbody>${seeRemarks(g.remarks).map((m) => `<tr><td style="width:12%">${fmtDate(m.at)}</td><td>${esc(m.text)}${m.score !== null && m.score !== undefined ? ` [${esc(m.score)}/${esc(m.outOf || 10)}]` : ''} – <em>${esc(facultyName(m.by))}</em></td></tr>`).join('')}</tbody></table>` : ''}
      ${footer({ 'Project Guide': guideOf(g) })}</section>`;
  }

  function studentReport(m, g) {
    const t = total(memberKey(m));
    return `<section class="page">${header('Individual Progress Report')}
      <table class="info"><tbody>
        <tr><th>Student name</th><td>${esc(m.name)}</td><th>Roll no.</th><td>${esc(m.roll || '—')}</td></tr>
        <tr><th>Group</th><td>${esc(g.id)}</td><th>Project guide</th><td>${esc(guideOf(g))}</td></tr>
        <tr><th>Project title</th><td colspan="3">${esc(g.title)}</td></tr>
        <tr><th>GitHub</th><td>${esc(m.github || '—')}</td><th>Repository</th><td>${esc(g.repo ? g.repo.url : g.repoInput || '—')}</td></tr>
        <tr><th>SLA marks</th><td>${t.count} of ${markMilestones().length} milestones marked</td><th>Total</th><td><strong>${fmtNum(t.final)} / ${finalOutOf()}</strong></td></tr>
      </tbody></table>
      <h3>Individual tasks by milestone</h3>
      ${individualTable(m, g)}
      <h3>SLA marks (one mark per milestone)</h3>
      ${marksTable([{ m }])}
      ${footer({ 'Project Guide': guideOf(g) })}</section>`;
  }

  function marksheetReport(facultyKey) {
    const groups = facultyKey ? D.groups.filter((g) => g.faculty && g.faculty.github.toLowerCase() === facultyKey) : D.groups;
    if (facultyKey) {
      const fname = facultyName(facultyKey);
      return `<section class="page">${header(`Marksheet — ${fname}`)}
        ${groups.length ? marksTable(groups.flatMap((g) => g.members.map((m) => ({ m, group: g })))) : '<p>No registered groups are assigned to this faculty member yet.</p>'}
        ${footer({ 'Project Guide': fname })}</section>`;
    }
    const rows = [];
    for (const g of groups) for (const m of g.members) rows.push({ m, group: g });
    const byFaculty = new Map();
    for (const r of rows) {
      const k = guideOf(r.group);
      if (!byFaculty.has(k)) byFaculty.set(k, []);
      byFaculty.get(k).push(r);
    }
    return `<section class="page">${header('Consolidated Marksheet')}
      ${[...byFaculty.entries()].map(([fac, list]) => `<h3>${esc(fac)}</h3>${marksTable(list)}`).join('')}
      ${footer()}</section>`;
  }

  function findStudent(key) {
    for (const g of D.groups) for (const m of g.members) if (memberKey(m) === String(key).toLowerCase()) return { m, g };
    return null;
  }

  async function main() {
    try {
      const res = await fetch(`${DEMO ? 'sample-data.json' : 'data.json'}?t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`data file: HTTP ${res.status}`);
      D = await res.json();
      cfg = D.config;
      index();
      let html = '';
      let title = 'Progress Report';
      if (q.get('group')) {
        const g = idx.groups.get(q.get('group'));
        if (!g) throw new Error(`Group ${q.get('group')} not found`);
        html = groupReport(g);
        title = `${g.id} – Progress Report`;
      } else if (q.get('student')) {
        const s = findStudent(q.get('student'));
        if (!s) throw new Error('Student not found');
        html = studentReport(s.m, s.g);
        title = `${s.m.roll || s.m.name} – Individual Progress Report`;
      } else if (q.get('all') === 'groups') {
        html = D.groups.map(groupReport).join('');
        title = 'All Groups – Progress Reports';
      } else if (q.get('all') === 'students') {
        html = D.groups.flatMap((g) => g.members.map((m) => studentReport(m, g))).join('');
        title = 'All Students – Individual Progress Reports';
      } else if (q.has('marksheet')) {
        const fk = (q.get('faculty') || '').toLowerCase() || null;
        html = marksheetReport(fk);
        title = fk ? `Marksheet – ${facultyName(fk)}` : 'Consolidated Marksheet';
      } else if (q.has('k6')) {
        if (!window.K6) throw new Error('K-6 module not loaded');
        html = window.K6.html(D, { demo: DEMO });
        title = `K-6 – ${window.K6.sheet(D).final ? 'Final' : 'Provisional'}`;
        const portrait = document.createElement('style');
        portrait.textContent = '@page { size: A4 portrait; margin: 10mm 8mm 10mm; }';
        document.head.appendChild(portrait);
      } else {
        throw new Error('Nothing selected — open this page from the dashboard.');
      }
      doc.innerHTML = html || '<p class="loading">No data.</p>';
      document.title = title;
      document.getElementById('tb-info').textContent = `${title}${D.semesterComplete ? ' · Final' : D.currentMilestone ? ` · Provisional (up to M${D.currentMilestone})` : ' · Provisional'}`;
      document.getElementById('back').href = `./${DEMO ? '?demo' : ''}#/`;
      if (q.has('autoprint')) setTimeout(() => window.print(), 300);
    } catch (e) {
      doc.innerHTML = `<p class="loading">Could not build the report: ${esc(e.message)}</p>`;
    } finally {
      document.body.dataset.ready = '1';
    }
  }
  main();
})();
