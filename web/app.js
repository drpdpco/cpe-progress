/* Capstone Progress Tracker — dashboard (vanilla JS, no build step). */
(() => {
  'use strict';

  // ------------------------------------------------------------ helpers --
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const app = $('#app');
  const DEMO = new URLSearchParams(location.search).has('demo');
  const DAY = 864e5;
  // Replaced with the commit id at deploy time; data.json carries the same id.
  const APP_VERSION = '__APP_VERSION__';
  const S = { ds: null, idx: null, filters: { groups: {}, students: {}, review: { tab: 'pending' } }, lastPath: null };

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const safeUrl = (u) => (typeof u === 'string' && /^https:\/\//i.test(u) ? u : null);
  const plural = (n, w, p) => `${n} ${n === 1 ? w : (p || w + 's')}`;
  const pct = (a, b) => (b ? (a < b ? Math.min(99, Math.round((a * 100) / b)) : 100) : 0);
  const fmtDate = (iso) => {
    if (!iso) return '—';
    const d = new Date(iso.length === 10 ? iso + 'T00:00:00' : iso);
    return Number.isNaN(d.getTime()) ? esc(iso) : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  };
  const fmtDateTime = (iso) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const rel = (iso) => {
    const s = (Date.now() - Date.parse(iso)) / 1000;
    if (s < 60) return 'just now';
    if (s < 3600) return `${Math.round(s / 60)} min ago`;
    if (s < 86400) return `${Math.round(s / 3600)} h ago`;
    const d = Math.round(s / 86400);
    if (d < 30) return d === 1 ? 'yesterday' : `${d} days ago`;
    return fmtDate(iso);
  };
  const initials = (name) => esc(String(name || '?').replace(/[-_]demo$/i, '').split(/[\s._-]+/).filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join('') || '?');
  const hueOf = (s) => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
  const avatar = (login, cls = '') => `<span class="avatar ${cls}" style="background:hsl(${hueOf(login)} 45% 45%)" aria-hidden="true">${initials(login)}</span>`;
  const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
  const facultyName = (login) => {
    const f = S.idx && S.idx.facultyByKey.get(String(login).toLowerCase());
    return (f && f.name) || (S.ds.config.facultyNames && S.ds.config.facultyNames[login]) || login;
  };

  /** Minimal, safe markdown: escapes everything, then lists, `code`, **bold** and https links. */
  function mdLite(text) {
    const inline = (s) => s
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(https:\/\/[^\s<]+[^\s<.,;:)])/g, '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>');
    let html = '';
    let list = false;
    for (const raw of esc(text).split(/\r?\n/)) {
      const l = raw.trim();
      const m = l.match(/^(?:[-*+]|\d+[.)])\s+(.*)$/);
      if (m) { if (!list) { html += '<ul>'; list = true; } html += `<li>${inline(m[1])}</li>`; continue; }
      if (list) { html += '</ul>'; list = false; }
      if (l) html += `<p>${inline(l)}</p>`;
    }
    if (list) html += '</ul>';
    return html || '<p class="muted">—</p>';
  }

  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast.t);
    toast.t = setTimeout(() => { t.hidden = true; }, 3200);
  }

  // ------------------------------------------------------------- auth ----
  // Faculty sign in with their own GitHub account. The key is only ever sent to api.github.com.
  const AUTH_KEY = DEMO ? 'cpe-auth-demo' : 'cpe-auth';
  const auth = {
    load() { try { return JSON.parse(sessionStorage.getItem(AUTH_KEY) || localStorage.getItem(AUTH_KEY) || 'null'); } catch { return null; } },
    save(v, remember) { auth.clear(); (remember ? localStorage : sessionStorage).setItem(AUTH_KEY, JSON.stringify(v)); },
    clear() { sessionStorage.removeItem(AUTH_KEY); localStorage.removeItem(AUTH_KEY); },
  };
  S.user = auth.load();

  /** 'coordinator' | 'faculty' | null for a GitHub login. */
  function roleFor(login) {
    const l = String(login || '').toLowerCase();
    if (!l) return null;
    if (l === String(S.ds.repo).split('/')[0].toLowerCase() || S.idx.coordinators.includes(l)) return 'coordinator';
    if (S.idx.facultyByKey.has(l)) return 'faculty';
    return null;
  }
  const me = () => (S.user && roleFor(S.user.login) ? S.user : null);
  // A coordinator who is also listed as faculty and used Faculty sign in gets only the faculty view (as: 'faculty').
  const isCoordinator = () => !!me() && roleFor(me().login) === 'coordinator' && me().as !== 'faculty';
  const myFaculty = () => (me() ? S.idx.facultyByKey.get(me().login.toLowerCase()) || null : null);
  /** Can the signed-in user give marks to this group? Mirrors the server-side rule in core.canAssess. */
  const canAssessGroup = (g) => !!me() && (isCoordinator() || !!(g && g.faculty && g.faculty.github.toLowerCase() === me().login.toLowerCase()));
  const displayName = (u) => (myFaculty() && myFaculty().name) || u.name || u.login;

  // Students enter with their group number + GitHub username (identification only — GitHub itself
  // authenticates them when they click Create on the pre-filled form, and the bot checks membership).
  const STU_KEY = DEMO ? 'cpe-student-demo' : 'cpe-student';
  const stuStore = {
    load() { try { return JSON.parse(sessionStorage.getItem(STU_KEY) || localStorage.getItem(STU_KEY) || 'null'); } catch { return null; } },
    save(v, remember) { stuStore.clear(); (remember ? localStorage : sessionStorage).setItem(STU_KEY, JSON.stringify(v)); },
    clear() { sessionStorage.removeItem(STU_KEY); localStorage.removeItem(STU_KEY); },
  };
  S.studentSession = stuStore.load();
  function student() {
    const s = S.studentSession;
    if (!s || !S.idx) return null;
    const g = S.idx.groups.get(s.groupId);
    const m = g && g.members.find((x) => x.github && x.github.toLowerCase() === String(s.github).toLowerCase());
    return m ? { group: g, member: m, key: memberKey(m) } : null;
  }
  /** 'admin' | 'faculty' | 'student' | null */
  const role = () => (me() ? (isCoordinator() ? 'admin' : 'faculty') : student() ? 'student' : null);
  /** Remarks shown to the signed-in user: a teacher sees only their own; the admin and students see them all. */
  const seeRemarks = (list) => { const l = list || []; if (role() !== 'faculty') return l; const who = me().login.toLowerCase(); return l.filter((m) => String(m.by || '').toLowerCase() === who); };
  /** Groups the signed-in user may see: admin → all, faculty → their assigned groups, student → own group. */
  function inScope(gid) {
    const r = role();
    if (r === 'admin') return true;
    if (r === 'faculty') { const g = S.idx.groups.get(gid); return !!(g && g.faculty && g.faculty.github.toLowerCase() === me().login.toLowerCase()); }
    if (r === 'student') { const st = student(); return !!st && st.group.id === gid; }
    return false;
  }
  const visibleGroups = () => S.ds.groups.filter((g) => inScope(g.id));

  function signOut() {
    auth.clear();
    stuStore.clear();
    S.user = null;
    S.studentSession = null;
    renderUserBox();
    location.hash = '#/';
    route();
    toast('Signed out');
  }

  function renderUserBox() {
    const box = $('#user-box');
    const u = me();
    const st = !u && student();
    const r = role();
    $$('#nav [data-roles]').forEach((a) => {
      const roles = a.dataset.roles.split(',');
      a.hidden = !(roles.includes('*') || (r && roles.includes(r)) || (!r && roles.includes('guest')));
    });
    const fl = $('#nav-faculty');
    if (fl) fl.textContent = r === 'faculty' ? 'My dashboard' : 'Faculty';
    const mg = $('#nav-mygroup');
    if (mg && st) mg.href = groupHref(st.group.id);
    if (u) {
      box.innerHTML = `<a class="user-chip" href="${myFaculty() && !isCoordinator() ? facultyHref(myFaculty()) : '#/'}" title="Signed in as ${esc(u.login)}">${avatar(displayName(u))}${esc(displayName(u))} <span class="muted small">(${esc(u.login)})</span>${isCoordinator() ? ' <span class="chip blue">Admin</span>' : ''}</a><button class="btn sm ghost" id="signout-btn">Sign out</button>`;
    } else if (st) {
      box.innerHTML = `<a class="user-chip" href="#/me" title="GitHub: ${esc(st.member.github)}">${avatar(st.member.name)}${esc(st.member.name)} · ${esc(st.group.id)}</a><button class="btn sm ghost" id="signout-btn">Sign out</button>`;
    } else {
      box.innerHTML = '<a class="btn sm" href="#/">Sign in</a>';
    }
    const so = $('#signout-btn');
    if (so) so.onclick = signOut;
  }

  function openSignin(kind, after) {
    if (typeof kind === 'function') { after = kind; kind = 'faculty'; }
    kind = kind === 'admin' ? 'admin' : 'faculty';
    $('#signin-title').textContent = kind === 'admin' ? 'Admin sign in' : 'Faculty sign in';
    const dlg = $('#signin-dialog');
    const err = $('#signin-error');
    err.hidden = true;
    $('#signin-live').hidden = DEMO;
    $('#signin-demo').hidden = !DEMO;
    const until = S.ds.config.semesterEnd || '';
    $('#signin-token-link').href = `https://github.com/settings/tokens/new?scopes=public_repo&description=${encodeURIComponent(`${S.ds.config.courseName} tracker sign-in${until ? ' until ' + until : ''}`)}`;
    $('#signin-token').value = '';
    if (DEMO) {
      $('#signin-demo-user').innerHTML = kind === 'admin'
        ? S.idx.coordinators.map((c) => `<option value="${esc(c)}">${esc(c)} (admin)</option>`).join('')
        : S.idx.faculty.map((f) => `<option value="${esc(f.github)}">${esc(f.name)} (faculty)</option>`).join('');
    }
    $('#signin-cancel').onclick = () => dlg.close();
    $('#signin-form').onsubmit = async (e) => {
      e.preventDefault();
      err.hidden = true;
      const go = $('#signin-go');
      try {
        go.disabled = true;
        go.textContent = 'Checking…';
        let user;
        if (DEMO) {
          user = { login: $('#signin-demo-user').value, name: null, token: null, demo: true };
        } else {
          const token = $('#signin-token').value.trim();
          if (!/^(ghp_|github_pat_|gho_)[A-Za-z0-9_]{20,}$/.test(token)) throw new Error('That does not look like a GitHub key. It should start with ghp_.');
          const res = await fetch('https://api.github.com/user', { headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' } });
          if (res.status === 401) throw new Error('GitHub did not accept this key. It may be mistyped, expired or deleted — create a new one.');
          if (!res.ok) throw new Error(`GitHub returned an error (${res.status}). Try again in a minute.`);
          const gh = await res.json();
          const scopes = (res.headers.get('x-oauth-scopes') || '').split(',').map((s) => s.trim());
          if (!roleFor(gh.login)) throw new Error(`The GitHub account "${gh.login}" is not registered as faculty or coordinator in config.json.`);
          if (token.startsWith('ghp_') && !scopes.includes('public_repo') && !scopes.includes('repo')) throw new Error('This key is missing the public_repo permission, so it cannot save marks. Create a new key with public_repo ticked.');
          user = { login: gh.login, name: gh.name || null, token };
        }
        if (!roleFor(user.login)) throw new Error('Not a faculty account.');
        if (kind === 'admin' && roleFor(user.login) !== 'coordinator') throw new Error(`The GitHub account "${user.login}" is not an admin. Use Faculty sign in instead.`);
        // The door decides the role: the admin's key is refused at Faculty sign in (unless the admin is also listed as faculty, who then gets only the faculty view).
        if (kind === 'faculty' && !S.idx.facultyByKey.has(user.login.toLowerCase())) throw new Error(`This sign-in key belongs to the admin account "${user.login}", not to a faculty member. Use Admin sign in for it, or enter your own faculty sign-in key here.`);
        user.as = kind;
        stuStore.clear();
        S.studentSession = null;
        auth.save(user, $('#signin-remember').checked);
        S.user = user;
        dlg.close();
        renderUserBox();
        toast(`Signed in as ${displayName(user)} (GitHub: ${user.login})`);
        if (typeof after === 'function') { route(); after(); } else { const dest = kind === 'faculty' && myFaculty() ? facultyHref(myFaculty()) : isCoordinator() ? '#/' : myFaculty() ? facultyHref(myFaculty()) : '#/'; if (location.hash === dest) route(); else location.hash = dest; }
      } catch (ex) {
        err.textContent = ex.message;
        err.hidden = false;
      } finally {
        go.disabled = false;
        go.textContent = 'Sign in';
      }
    };
    dlg.showModal();
    (DEMO ? $('#signin-demo-user') : $('#signin-token')).focus();
  }

  function gate(title, text) {
    return `<div class="card gate"><h2>${title}</h2><p class="muted">${text}</p><button class="btn primary" data-signin="1">Faculty sign in</button></div>`;
  }

  /** Post a comment on an issue as the signed-in faculty member. */
  async function postComment(issue, body) {
    const u = me();
    if (!u) throw new Error('Please sign in first.');
    if (u.demo) return { demo: true };
    const res = await fetch(`https://api.github.com/repos/${S.ds.repo}/issues/${issue}/comments`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${u.token}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ body }),
    });
    if (res.status === 401) { auth.clear(); S.user = null; renderUserBox(); throw new Error('Your sign-in key has expired or was deleted. Please sign in again.'); }
    if (res.status === 403 || res.status === 404) throw new Error('GitHub refused the comment. Make sure your key has the public_repo permission.');
    if (!res.ok) throw new Error(`GitHub returned an error (${res.status}).`);
    return res.json();
  }

  /** After saving, poll data.json until the bot has rebuilt the dashboard, then re-render. */
  function watchForUpdate() {
    if (DEMO || S.watching) return;
    S.watching = true;
    const started = Date.now();
    const was = S.ds.generatedAt;
    const tick = async () => {
      try {
        const res = await fetch(`data.json?t=${Date.now()}`, { cache: 'no-store' });
        const ds = await res.json();
        if (ds.generatedAt !== was && Date.parse(ds.generatedAt) > started - 5000) {
          S.ds = ds;
          S.idx = buildIndex(ds);
          S.pending.clear();
          S.pendingDeadlines.clear();
          S.watching = false;
          const y = window.scrollY;
          route();
          window.scrollTo(0, y);
          toast('Dashboard updated with your changes ✓');
          return;
        }
      } catch { /* keep polling */ }
      if (Date.now() - started < 8 * 60e3) setTimeout(tick, 20e3); else S.watching = false;
    };
    setTimeout(tick, 30e3);
  }
  S.pending = new Map();
  S.pendingDeadlines = new Map(); // "G01|3" → date (or null for "back to default"), until the bot records it

  // ----------------------------------------------------------- data model --
  const FLAG_TEXT = {
    'unknown-group': ['bad', 'Group not registered'],
    'not-member': ['bad', 'Submitter not a group member'],
    'invalid-week': ['bad', 'Invalid week number'],
    'invalid-date': ['warn', 'Unreadable report date'],
    'no-commits': ['bad', 'No commit IDs'],
    'commit-invalid': ['bad', 'Commit not found'],
    late: ['warn', 'Late'],
    duplicate: ['', 'Superseded'],
    'group-taken': ['warn', 'Not counted: group report already submitted by another member'],
  };
  const STATUS = {
    ontime: { label: 'Submitted on time', icon: '✓' },
    late: { label: 'Submitted late', icon: '!' },
    missing: { label: 'Not submitted', icon: '✕' },
    open: { label: 'Due — window open', icon: '' },
    upcoming: { label: 'Upcoming', icon: '' },
  };

  function buildIndex(ds) {
    const groups = new Map(ds.groups.map((g) => [g.id, g]));
    const weekly = new Map();
    const indiv = new Map();
    const byIssue = new Map();
    for (const r of ds.reports) {
      byIssue.set(r.issue, r);
      if (r.duplicate) continue;
      if (r.type === 'weekly') {
        if (!weekly.has(r.groupId)) weekly.set(r.groupId, new Map());
        weekly.get(r.groupId).set(r.week, r);
      } else {
        const k = r.author.toLowerCase();
        if (!indiv.has(k)) indiv.set(k, new Map());
        indiv.get(k).set(r.week, r);
      }
    }
    const students = [];
    const seen = new Set();
    for (const g of ds.groups) {
      for (const m of g.members) {
        const key = (m.github || m.roll || m.name).toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        students.push({ key, name: m.name, roll: m.roll, github: m.github, groupId: g.id });
      }
    }
    for (const r of ds.reports) {
      if (r.type !== 'individual') continue;
      const k = r.author.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      students.push({ key: k, name: r.studentName || r.author, roll: r.roll, github: r.author, groupId: r.groupId, unlisted: true });
    }
    const studentByKey = new Map(students.map((s) => [s.key, s]));
    const marks = new Map();
    for (const m of ds.marks || []) {
      if (!marks.has(m.student)) marks.set(m.student, new Map());
      if (m.milestone !== undefined) marks.get(m.student).set(m.milestone, m);
    }
    const faculty = [];
    const coordinators = [...(ds.config.admins || []), ...(ds.config.coordinators || [])].map((x) => String(x).toLowerCase());
    for (const f of ds.config.faculty || []) {
      if (typeof f === 'string') coordinators.push(f.toLowerCase());
      else if (f && f.github) faculty.push({ key: f.github.toLowerCase(), github: f.github, name: f.name || f.github, groups: f.groups || [], placeholder: !/^[A-Za-z0-9-]+$/.test(f.github) });
    }
    const facultyByKey = new Map(faculty.map((f) => [f.key, f]));
    return { groups, weekly, indiv, byIssue, students, studentByKey, marks, faculty, facultyByKey, coordinators };
  }

  // ------------------------------------------------------------- marks ---
  // Marks are given per milestone (SLA assessment factor), each out of its own maximum, from the milestone's
  // start date; the total is out of the sum of the maxima (scaled only if finalMarksOutOf differs from it).
  const markMilestones = () => milestones().filter((m) => m.max > 0);
  const maxTotal = () => markMilestones().reduce((a, m) => a + m.max, 0);
  const finalOutOf = () => Number(cfg().finalMarksOutOf) || maxTotal();
  const scaled = () => maxTotal() > 0 && finalOutOf() !== maxTotal();
  const memberKey = (m) => String(m.github || m.roll || m.name || '').toLowerCase();
  /** A student's marks: milestone number → mark. */
  const studentMarks = (key) => S.idx.marks.get(key) || new Map();
  function marksTotal(key) {
    const map = studentMarks(key);
    let sum = 0;
    for (const m of map.values()) sum += m.value;
    return { sum: Math.round(sum * 100) / 100, count: map.size, final: Math.round((scaled() ? (sum / maxTotal()) * finalOutOf() : sum) * 10) / 10 };
  }
  const tzs = () => cfg().timezone || 'Z';
  /** Marking for a milestone opens on its start date; its window ends on its end date (later marks are still accepted). */
  const msOpen = (ms) => !ms.start || Date.now() >= Date.parse(`${ms.start}T00:00:00${tzs()}`);
  const msOver = (ms) => (ms.end ? Date.now() > Date.parse(`${ms.end}T23:59:59${tzs()}`) : !!ms.week && Date.now() > dueMs(ms.week));
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const fmtDay = (iso) => { const [, mo, d] = String(iso).split('-').map(Number); return `${d} ${MONTHS[mo - 1]}`; };
  const msDates = (ms) => (ms.start && ms.end ? `${fmtDay(ms.start)} – ${fmtDay(ms.end)}` : weeksLabel(ms));
  /** Option text in the weekly report's "Milestone achieved" list — must match .github/ISSUE_TEMPLATE/2-weekly-report.yml. */
  const milestoneOption = (ms) => (ms.start && ms.end ? `${ms.name} (${msDates(ms)})` : `${ms.name}${ms.from ? ` (weeks ${ms.from}–${ms.to})` : ''}`);
  const msLabel = (ms) => `M${ms.n} · ${ms.short || ms.name}`;
  /** Teachers assess a milestone on its last day (its end date). */
  const msAssess = (ms) => ms.end || null;
  /** "today" / "tomorrow" / "in 5 days" for an ISO date, counted in the semester's timezone. */
  const whenText = (iso) => { const t = window.Schedule ? window.Schedule.today(cfg().timezone) : new Date().toISOString().slice(0, 10); const d = Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${t}T00:00:00Z`)) / DAY); return d < 0 ? `${plural(-d, 'day')} ago` : d === 0 ? 'today' : d === 1 ? 'tomorrow' : `in ${d} days`; };
  const msWeeks = (ms) => (ms.from && ms.to ? (ms.from === ms.to ? `week ${ms.to}` : `weeks ${ms.from}–${ms.to}`) : '');
  /** Milestone to offer first when entering marks: the earliest open one with a student still unmarked, else the latest open one. */
  function suggestMilestone(g) {
    const open = markMilestones().filter(msOpen);
    const todo = open.find((ms) => g.members.some((m) => !studentMarks(memberKey(m)).has(ms.n)));
    return (todo || open[open.length - 1] || markMilestones()[0] || { n: 1 }).n;
  }
  /** "✎ Enter marks" button for the milestone to mark next, or the date marking opens. */
  function enterMarksButton(g, cls = 'btn sm') {
    const ms = markMilestones().find((x) => x.n === suggestMilestone(g));
    if (!ms) return '';
    if (!msOpen(ms)) return `<span class="muted small">Marking opens ${fmtDate(ms.start)}</span>`;
    return `<button class="${cls}" data-marks="${esc(g.id)}" data-ms="${ms.n}">✎ Enter marks · ${esc(msLabel(ms))}</button>`;
  }
  const fmtNum = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(1).replace(/\.0$/, ''));
  const groupFaculty = (g) => (g && g.faculty) || null;
  const groupFacultyName = (g) => (groupFaculty(g) ? groupFaculty(g).name : (g && g.guide) || 'Not assigned');
  /** Marks entered so far, out of one per student for every milestone whose marking has opened, for a set of groups. */
  function marksProgress(groups) {
    const open = markMilestones().filter(msOpen);
    let need = 0;
    let have = 0;
    for (const g of groups) for (const m of g.members) for (const ms of open) { need++; if (studentMarks(memberKey(m)).has(ms.n)) have++; }
    return { need, have };
  }
  function groupsByFaculty() {
    const order = new Map(S.idx.faculty.map((f, i) => [f.key, i]));
    const rank = (g) => (g.faculty && order.has(g.faculty.github.toLowerCase()) ? order.get(g.faculty.github.toLowerCase()) : 999);
    return [...S.ds.groups].sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id, 'en', { numeric: true }));
  }
  const groupsOfFaculty = (f) => S.ds.groups.filter((g) => g.faculty && g.faculty.github.toLowerCase() === f.key);
  const facultyHref = (f) => `#/faculty/${encodeURIComponent(f.key)}`;

  /** Students (members) × milestones marksheet. `rows` = [{member, group}], optional group sub-headers. */
  function marksheet(rows, { groupHeaders = false, editableGroup = null } = {}) {
    const mss = markMilestones();
    const cols = mss.length + 2 + (scaled() ? 1 : 0);
    const head = mss.map((ms) => {
      const label = `${esc(msLabel(ms))}<span class="ms-sub">/${ms.max} · ${esc(msDates(ms))}</span>`;
      const tip = `Milestone ${ms.n}: ${ms.name}\nOut of ${ms.max} · ${msDates(ms)}${msAssess(ms) ? ` · assessment on ${fmtDate(msAssess(ms))}` : ''}${msOpen(ms) ? '' : ' (not open yet)'}`;
      const inner = editableGroup && msOpen(ms) ? `<button class="wkbtn" data-marks="${esc(editableGroup.id)}" data-ms="${ms.n}" title="${esc(`Enter marks for ${msLabel(ms)}`)}">${label}</button>` : label;
      return `<th class="ms${msOpen(ms) && !msOver(ms) ? ' cur' : ''}" data-tip="${esc(tip)}">${inner}</th>`;
    }).join('');
    let lastGroup = null;
    const body = rows.map(({ member, group }) => {
      let pre = '';
      if (groupHeaders && group.id !== lastGroup) {
        lastGroup = group.id;
        pre = `<tr class="grp"><td class="who grp" colspan="${cols}"><a href="${groupHref(group.id)}"><span class="gid">${esc(group.id)}</span></a> ${esc(group.title)} <span class="muted">· ${esc(groupFacultyName(group))}</span></td></tr>`;
      }
      const key = memberKey(member);
      const map = studentMarks(key);
      const st = S.idx.studentByKey.get(key);
      const cells = mss.map((ms) => {
        const pk = `${key}|${ms.n}`;
        if (S.pending.has(pk)) return `<td class="pending" data-tip="Saved — waiting for the bot to record it">${fmtNum(S.pending.get(pk))}⏳</td>`;
        const m = map.get(ms.n);
        const who = `${member.name} · ${msLabel(ms)}`;
        if (m) {
          const tip = `${who}\n${fmtNum(m.value)}/${ms.max}${m.outOf !== ms.max ? ` (entered ${fmtNum(m.raw)}/${m.outOf})` : ''}\nby ${facultyName(m.by)} on ${fmtDate(m.at)}`;
          return `<td class="${m.value < ms.max * 0.4 ? 'low' : ''}" data-tip="${esc(tip)}">${fmtNum(m.value)}</td>`;
        }
        if (msOver(ms)) return `<td class="unmarked" data-tip="${esc(`${who}\nNot marked yet${ms.end ? ` — marking window ended ${fmtDate(ms.end)}` : ''}`)}">–</td>`;
        if (msOpen(ms)) return `<td class="unmarked" data-tip="${esc(`${who}\nMarking open${ms.end ? ` until ${fmtDate(ms.end)}` : ''}`)}">·</td>`;
        return `<td class="future" data-tip="${esc(`${who}\nMarking opens ${fmtDate(ms.start)}`)}">·</td>`;
      }).join('');
      const t = marksTotal(key);
      return `${pre}<tr><td class="who">${st ? `<a href="${studentHref(st)}"><strong>${esc(member.name)}</strong></a>` : `<strong>${esc(member.name)}</strong>`}<div class="muted">${esc(member.roll || member.github || '')}</div></td>${cells}
        <td class="tot${scaled() ? '' : ' final'}" data-tip="${esc(`${t.count} of ${mss.length} milestones marked`)}">${fmtNum(t.sum)}<span class="muted">/${maxTotal()}</span></td>${scaled() ? `<td class="final">${fmtNum(t.final)}<span class="muted">/${finalOutOf()}</span></td>` : ''}</tr>`;
    }).join('');
    return `<div class="table-wrap"><table class="sheet"><thead><tr><th class="who">Student</th>${head}<th class="tot">Total</th>${scaled() ? '<th>Final</th>' : ''}</tr></thead><tbody>${body || `<tr><td colspan="${cols}" class="muted">No students.</td></tr>`}</tbody></table></div>`;
  }

  const cfg = () => S.ds.config;
  const weeks = () => Array.from({ length: cfg().totalWeeks }, (_, i) => i + 1);
  /** The week-by-week schedule (web/schedule.js): weeks the admin set in config.weekSchedule, the rest 7 days each. */
  let schedMemo = null;
  function sched() {
    const c = cfg();
    if (!schedMemo || schedMemo.c !== c || schedMemo.v !== S.schedVer) schedMemo = { c, v: S.schedVer, list: window.Schedule ? window.Schedule.weeks(c) : null };
    return schedMemo.list;
  }
  const schedWeek = (w) => (sched() && sched()[w - 1]) || null;
  /** Did the admin set week w's dates? Such a week is due on its last day, or on the deadline set with it. */
  const weekIsSet = (w) => !!(schedWeek(w) && schedWeek(w).set);
  /** Week w's first and last day. */
  function weekRange(w) {
    const x = schedWeek(w);
    if (x && x.start) return { start: x.start, end: x.end };
    const s = Date.parse(`${cfg().semesterStart}T00:00:00Z`);
    let end = s + (7 * w - 1) * DAY;
    if (w === cfg().totalWeeks && cfg().semesterEnd) end = Math.max(end, Date.parse(`${cfg().semesterEnd}T00:00:00Z`));
    return { start: new Date(s + 7 * (w - 1) * DAY).toISOString().slice(0, 10), end: new Date(end).toISOString().slice(0, 10) };
  }
  /** Default deadline of week w: the deadline (usually the last day) of a week the admin set, else the end of the week plus the grace days. */
  const defaultDue = (w) => (schedWeek(w) && schedWeek(w).due) || new Date(Date.parse(`${weekRange(w).end}T00:00:00Z`) + (cfg().graceDays || 0) * DAY).toISOString().slice(0, 10);
  const grace = () => Number(cfg().graceDays) || 0;
  /** The default deadline rule in words. */
  const graceRule = () => (grace() > 0 ? `the end of the week + ${plural(grace(), 'grace day')}` : 'the last day of the week');
  /** Is week w due on its last day by default? (Not with grace days, or a deadline of its own in the week schedule.) */
  const dueOnLastDay = (w) => defaultDue(w) === weekRange(w).end;
  /** Deadline a teacher or admin set for a group's week ({ date, by, at } or null). */
  function customDue(w, gid) {
    if (!gid) return null;
    const k = `${gid}|${w}`;
    if (S.pendingDeadlines && S.pendingDeadlines.has(k)) { const d = S.pendingDeadlines.get(k); return d ? { date: d, pending: true } : null; }
    return (S.ds.deadlines && S.ds.deadlines[gid] && S.ds.deadlines[gid][w]) || null;
  }
  /** Last day to submit week w's group report and individual tasks — for a group if given (its teacher may have changed it). */
  const dueDate = (w, gid) => (customDue(w, gid) || {}).date || defaultDue(w);
  /** The SLA milestones (assessment factors) as computed by the sync — scripts/lib/core.js milestoneList. */
  const milestones = () => S.ds.milestones || (cfg().milestones || []).map((m, i) => (typeof m === 'string'
    ? { n: i + 1, name: m, short: m, max: 0, start: null, end: null, from: null, to: null, week: null, description: [] }
    : { n: i + 1, name: m.name, short: m.short || m.name, max: Number(m.maxMarks) || 0, start: m.startDate || null, end: m.endDate || null, from: m.from || m.to || null, to: m.to || null, week: m.to || null,
      description: (Array.isArray(m.description) ? m.description : String(m.description || '').split('\n')).map((x) => String(x).replace(/^\s*(?:[-*•]|\d{1,2}[.)])\s+/, '').trim()).filter(Boolean) }));
  const weeksLabel = (ms) => (ms.from && ms.to ? (ms.from === ms.to ? `W${ms.to}` : `W${ms.from}–${ms.to}`) : '');
  const milestoneNames = () => milestones().map((m) => m.name);
  const dueMs = (w, gid) => Date.parse(`${dueDate(w, gid)}T23:59:59${cfg().timezone || 'Z'}`);
  const pastDueWeeks = (gid) => weeks().filter((w) => Date.now() > dueMs(w, gid));
  function weekStatus(report, w, gid) {
    if (report) return report.late ? 'late' : 'ontime';
    if (Date.now() > dueMs(w, gid)) return 'missing';
    if (w <= S.ds.currentWeek) return 'open';
    return 'upcoming';
  }
  const groupWeekly = (gid) => S.idx.weekly.get(gid) || new Map();
  const studentWeekly = (login) => (login ? S.idx.indiv.get(login.toLowerCase()) : null) || new Map();
  const canonical = (list) => list.filter((r) => !r.duplicate);
  const reportHref = (r) => `#/report/${r.issue}`;
  const groupHref = (gid) => `#/group/${encodeURIComponent(gid)}`;
  const studentHref = (s) => `#/student/${encodeURIComponent(s.key)}`;

  // ------------------------------------------------------------- pieces --
  function cell(status, title, href, reviewed) {
    const cls = `cell s-${status}${reviewed ? ' reviewed' : ''}`;
    const tip = esc(title);
    return href
      ? `<a class="${cls}" href="${href}" data-tip="${tip}" aria-label="${tip}">${STATUS[status].icon}</a>`
      : `<span class="${cls}" data-tip="${tip}" aria-label="${tip}">${STATUS[status].icon}</span>`;
  }

  function legend(includeReviewed = true) {
    return `<div class="legend">
      <span><i class="sw s-ontime">✓</i>On time</span>
      <span><i class="sw s-late">!</i>Late</span>
      <span><i class="sw s-missing">✕</i>Missing</span>
      <span><i class="sw s-open"></i>Due now</span>
      <span><i class="sw s-upcoming"></i>Upcoming</span>
      ${includeReviewed ? '<span><i class="sw ring"></i>Faculty remark added</span>' : ''}
    </div>`;
  }

  function weekStrip(map, label, gid) {
    return `<div class="strip">${weeks().map((w) => {
      const r = map.get(w);
      const st = weekStatus(r, w, gid);
      const tip = `${label} · Week ${w}\n${STATUS[st].label}${r ? `\nSubmitted ${fmtDate(r.createdAt)}` : `\nDue ${fmtDate(dueDate(w, gid))}`}${r && seeRemarks(r.remarks).length ? '\nFaculty remark added' : ''}`;
      return `<div class="wk">${cell(st, tip, r ? reportHref(r) : null, r && seeRemarks(r.remarks).length)}<span>W${w}</span></div>`;
    }).join('')}</div>`;
  }

  function verChip(r) {
    const m = {
      verified: ['ok', '✓ Commits verified'],
      failed: ['bad', '✕ Commit not found'],
      unverifiable: ['warn', '? Commits not verifiable'],
      pending: ['', '… Verification pending'],
      none: ['bad', 'No commit IDs'],
    }[r.verification] || ['', r.verification];
    return `<span class="chip ${m[0]}">${m[1]}</span>`;
  }

  function reviewChip(r) {
    if (r.review && r.review.status === 'approved') return `<span class="chip ok" title="Approved by ${esc(facultyName(r.review.by))} on ${fmtDate(r.review.at)}">✓ Approved</span>`;
    if (r.review && r.review.status === 'revise') return `<span class="chip bad" title="Revision requested by ${esc(facultyName(r.review.by))} on ${fmtDate(r.review.at)}">↺ Needs revision</span>`;
    return '<span class="chip warn">Awaiting review</span>';
  }
  const reviewLabel = (r) => (r.review ? (r.review.status === 'approved' ? 'Approved' : 'Needs revision') : 'Awaiting review');
  function reviewButton(r) {
    if (!me()) return '';
    const g = S.idx.groups.get(r.groupId);
    return `<button class="btn sm ${canAssessGroup(g) ? 'primary' : ''}" data-remark="${esc(r.issue)}">${canAssessGroup(g) ? '✎ Review' : '✎ Add remark'}</button>`;
  }

  function flagChips(r, skip = []) {
    if (r.flags.includes('group-taken')) skip = [...skip, 'duplicate'];
    return r.flags.filter((f) => !skip.includes(f) && FLAG_TEXT[f]).map((f) => `<span class="chip ${FLAG_TEXT[f][0]}">${FLAG_TEXT[f][1]}</span>`).join('');
  }

  function commitList(r) {
    if (!r.commits.length) return '<p class="muted">No commit IDs provided.</p>';
    const icon = { verified: '✓', 'not-found': '✕', unverifiable: '?', pending: '…' };
    const txt = { 'not-found': 'Not found in the group repository', unverifiable: 'Repository not accessible — could not verify', pending: 'Verification pending' };
    return `<ul class="commits">${r.commits.map((c) => {
      const href = safeUrl(c.url);
      const short = esc(c.short || c.input.slice(0, 7));
      return `<li class="c-${esc(c.status)}"><span class="ci" title="${esc(c.status)}">${icon[c.status] || '?'}</span>
        <code>${href ? `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${short}</a>` : short}</code>
        <span class="cm" title="${esc(c.message || '')}">${c.message ? esc(c.message) : `<span class="muted">${txt[c.status] || ''}</span>`}</span>
        ${c.author ? `<span class="ca">${esc(c.author)}${c.date ? ' · ' + fmtDate(c.date) : ''}</span>` : ''}</li>`;
    }).join('')}</ul>`;
  }

  function remarksHtml(list, empty = '') {
    if (!list.length) return empty;
    return `<div class="remarks">${list.map((m) => `<div class="remark">
      <div class="remark-head">${avatar(m.by, 'sm')}<strong>${esc(facultyName(m.by))}</strong><span class="muted">${fmtDate(m.at)}</span>
      ${m.score !== null && m.score !== undefined ? `<span class="score" title="Score">${esc(m.score)}/${esc(m.outOf || 10)}</span>` : ''}</div>
      ${m.text ? `<div class="remark-body prose">${mdLite(m.text)}</div>` : ''}</div>`).join('')}</div>`;
  }

  function reportCard(r, { showGroup = true } = {}) {
    const g = S.idx.groups.get(r.groupId);
    const isW = r.type === 'weekly';
    const head = isW ? `Week ${esc(r.week ?? '?')} · Group report` : `Week ${esc(r.week ?? '?')} · ${esc(r.studentName || r.author)}${r.roll ? ` <span class="muted">(${esc(r.roll)})</span>` : ''}`;
    const issueUrl = safeUrl(r.url);
    return `<article class="report${r.duplicate ? ' dup' : ''}" id="r${r.issue}">
      <div class="report-head">
        <div class="who">${avatar(r.author)}
          <div style="min-width:0">
            <div class="title">${showGroup ? `<a class="gid" href="${groupHref(r.groupId)}">${esc(r.groupId || '?')}</a> ` : ''}<a href="${reportHref(r)}" style="color:inherit">${head}</a></div>
            <div class="sub">${isW ? 'Weekly group report' : 'Individual report'} by <strong>${esc(r.author)}</strong> · submitted ${fmtDateTime(r.createdAt)}${r.date ? ` · report date ${fmtDate(r.date)}` : ''}${showGroup && g ? ` · ${esc(g.title)}` : ''}</div>
          </div>
        </div>
        <div class="chips">
          ${r.late ? '<span class="chip warn">! Late</span>' : (r.dueDate ? '<span class="chip ok">✓ On time</span>' : '')}
          ${verChip(r)}
          ${reviewChip(r)}${seeRemarks(r.remarks).length ? `<span class="chip violet">✎ ${plural(seeRemarks(r.remarks).length, 'remark')}</span>` : ''}
          ${flagChips(r, ['late', 'commit-invalid', 'no-commits'])}
        </div>
      </div>
      <div class="report-body">
        <div>
          ${isW && r.milestone ? `<section><h4>Milestone achieved</h4><span class="milestone">${r.milestone.startsWith('No ') ? '' : '★ '}${esc(r.milestone)}</span>${r.milestoneDetails ? `<div class="prose small" style="margin-top:6px">${mdLite(r.milestoneDetails)}</div>` : ''}</section>` : ''}
          ${!isW && (r.contribution || r.hours) ? `<section class="chips">${r.contribution ? `<span class="chip blue">Module: ${esc(r.contribution)}</span>` : ''}${r.hours ? `<span class="chip">⏱ ${esc(r.hours)} h</span>` : ''}</section>` : ''}
          <section><h4>${isW ? 'Activities completed' : 'Tasks completed'}</h4><div class="prose">${mdLite(r.activities)}</div></section>
        </div>
        <div>
          <section><h4>Git commit IDs</h4>${commitList(r)}
            ${r.activityCount !== null && r.activityCount !== undefined ? `<p class="small muted" style="margin:8px 0 0">${r.activityCount >= 100 ? '100+' : esc(r.activityCount)} ${isW ? 'commits in the group repository' : 'commits by this student'} during the 7 days up to the report date.</p>` : ''}
          </section>
          <section><h4>Teacher review</h4>${r.review ? `<p class="small" style="margin:0 0 6px">${reviewChip(r)} by <strong>${esc(facultyName(r.review.by))}</strong> on ${fmtDate(r.review.at)}</p>` : '<p class="muted small" style="margin:0 0 6px">Not reviewed yet.</p>'}
            ${remarksHtml(seeRemarks(r.remarks), '')}</section>
        </div>
      </div>
      <div class="report-foot">
        <span>Issue #${esc(r.issue)}${r.takenBy ? ` · not counted: the group report for this week was already submitted by ${esc(r.takenBy)} in <a href="#/report/${esc(r.takenIssue)}">#${esc(r.takenIssue)}</a>` : r.duplicate ? ` · superseded by <a href="#/report/${esc(r.supersededBy)}">#${esc(r.supersededBy)}</a>` : ''}${r.dueDate ? ` · due ${fmtDate(r.dueDate)}` : ''}${r.verifiedAt ? ` · checked ${rel(r.verifiedAt)}` : ''}</span>
        <span class="actions">
          ${reviewButton(r)}${removeButton(r)}${issueUrl ? `<a class="btn sm" href="${esc(issueUrl)}" target="_blank" rel="noopener noreferrer">Open on GitHub ↗</a>` : '<span class="muted">Sample report (not on GitHub)</span>'}
        </span>
      </div>
    </article>`;
  }

  function newIssueUrl(template, fields = {}, title = '') {
    const u = new URL(`${S.ds.repoUrl}/issues/new`);
    u.searchParams.set('template', template);
    if (title) u.searchParams.set('title', title);
    for (const [k, v] of Object.entries(fields)) if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, String(v));
    return u.toString();
  }

  // ------------------------------------------------------------ chart ----
  function weeklyChart() {
    const T = cfg().totalWeeks;
    const n = S.ds.groups.length;
    const data = weeks().map((w) => {
      let ontime = 0; let late = 0; let missing = 0;
      for (const g of S.ds.groups) { const r = groupWeekly(g.id).get(w); if (r) { if (r.late) late++; else ontime++; } else if (Date.now() > dueMs(w, g.id)) missing++; }
      const past = Date.now() > dueMs(w);
      return { w, ontime, late, missing, past: past || missing > 0 };
    });
    const W = 760; const H = 230; const L = 34; const R = 8; const Tp = 12; const B = 28;
    const max = Math.max(n, 1, ...data.map((d) => d.ontime + d.late));
    const band = (W - L - R) / T;
    const bw = Math.min(30, band * 0.62);
    const y = (v) => Tp + (H - Tp - B) * (1 - v / max);
    const ticks = [...new Set([0, Math.round(max / 2), max])];
    const roundTop = (x, y0, w, h, r = 4) => (h <= 0 ? '' : `M${x},${y0 + h}V${y0 + Math.min(r, h)}Q${x},${y0} ${x + r},${y0}H${x + w - r}Q${x + w},${y0} ${x + w},${y0 + Math.min(r, h)}V${y0 + h}Z`);
    let s = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Weekly group reports submitted on time and late, per week">`;
    for (const t of ticks) s += `<line class="grid-line" x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}"/><text x="${L - 8}" y="${y(t) + 4}" text-anchor="end">${t}</text>`;
    s += `<line class="base" x1="${L}" x2="${W - R}" y1="${y(0)}" y2="${y(0)}"/>`;
    for (const d of data) {
      const cx = L + band * (d.w - 0.5);
      const x = cx - bw / 2;
      const hOn = y(0) - y(d.ontime);
      const hLate = y(0) - y(d.late);
      const gap = d.ontime && d.late ? 2 : 0;
      if (d.ontime) s += d.late ? `<rect class="b-ontime" x="${x}" y="${y(d.ontime)}" width="${bw}" height="${hOn}"/>` : `<path class="b-ontime" d="${roundTop(x, y(d.ontime), bw, hOn)}"/>`;
      if (d.late) s += `<path class="b-late" d="${roundTop(x, y(d.ontime) - hLate - gap, bw, hLate)}"/>`;
      const cur = d.w === S.ds.currentWeek;
      s += `<text x="${cx}" y="${H - 9}" text-anchor="middle" class="${cur ? 'cur' : ''}">W${d.w}</text>`;
      const tip = `Week ${d.w}${cur ? ' (current)' : ''}\nOn time: ${d.ontime}\nLate: ${d.late}${d.past ? `\nMissing: ${d.missing}` : `\nDue ${fmtDate(dueDate(d.w))}`}`;
      s += `<rect class="hit" x="${cx - band / 2}" y="${Tp}" width="${band}" height="${H - Tp - B + 4}" data-tip="${esc(tip)}"/>`;
    }
    return s + '</svg>';
  }

  // ------------------------------------------------------------- views ---
  function viewOverview() {
    const ds = S.ds;
    const c = cfg();
    const cw = ds.currentWeek;
    const canon = canonical(ds.reports);
    const weekly = canon.filter((r) => r.type === 'weekly');
    const indiv = canon.filter((r) => r.type === 'individual');
    const withCommits = canon.filter((r) => r.commits.length);
    const verified = withCommits.filter((r) => r.verification === 'verified').length;
    const reviewed = canon.filter((r) => r.review).length;
    const students = S.idx.students.filter((s) => !s.unlisted).length;
    const expected = ds.groups.reduce((a, g) => a + pastDueWeeks(g.id).length, 0);
    const dueWeeklyDone = ds.groups.reduce((a, g) => a + pastDueWeeks(g.id).filter((w) => groupWeekly(g.id).get(w)).length, 0);
    const mp = marksProgress(ds.groups);
    const weekInfo = cw === 0
      ? `<div class="eyebrow">Semester</div><div class="big">Starts ${fmtDate(c.semesterStart)}</div><div class="muted small">${c.totalWeeks} weeks · ${fmtDate(c.semesterStart)} – ${fmtDate(c.semesterEnd || weekRange(c.totalWeeks).end)}</div>`
      : ds.semesterComplete ? `<div class="eyebrow">Semester</div><div class="big">Completed</div><div class="muted small">All ${c.totalWeeks} weeks done · <a href="#/reports">final PDF reports</a></div>`
      : `<div class="eyebrow">Current week</div><div class="big">Week ${cw} <span class="muted" style="font-size:1rem;font-weight:500">of ${c.totalWeeks}</span></div>
         <div class="progress"><span style="width:${pct(cw, c.totalWeeks)}%"></span></div>
         <div class="muted small" style="margin-top:6px">Week ${cw} report due ${fmtDate(dueDate(cw))} (${dueOnLastDay(cw) ? 'last day of the week' : weekIsSet(cw) ? `week ${cw} ends ${fmtDate(weekRange(cw).end)}` : `incl. ${plural(grace(), 'grace day')}`})${ds.groups.some((g) => customDue(cw, g.id)) ? ' · some groups have a deadline set by their teacher' : ''}</div>`;

    let html = `<section class="hero">
      <div><div class="eyebrow">${esc(c.institute)}</div>
        <h1>${esc(c.courseName)} — Semester ${esc(c.semester)} · ${esc(c.academicYear)}</h1>
        <p>Weekly progress reports submitted on GitHub by every project group and student, with verified Git commit IDs and faculty remarks.</p>
        <div class="actions" style="margin-top:14px"><a class="btn primary" href="#/submit">Submit a report</a><a class="btn" href="#/review">Faculty review queue</a></div>
      </div>
      <div class="weekbox">${weekInfo}</div>
    </section>`;

    if (!ds.groups.length) {
      html += `<div class="card empty"><h3>No groups registered yet</h3>
        <p>Each capstone group registers once; after that they submit weekly reports and the dashboard fills in automatically.</p>
        <div class="actions" style="justify-content:center">
          <a class="btn primary" href="${esc(newIssueUrl('1-group-registration.yml'))}" target="_blank" rel="noopener">Register a group ↗</a>
          <a class="btn" href="?demo#/">Explore the demo with sample data</a><a class="btn" href="#/help">Read the guide</a></div></div>`;
      return html;
    }

    html += `<section class="kpis">
      <div class="kpi"><div class="label">Groups</div><div class="value">${ds.groups.length}</div><div class="sub">${plural(students, 'student')}</div></div>
      <div class="kpi"><div class="label">Weekly reports</div><div class="value">${weekly.length}</div><div class="sub">${expected ? `${pct(dueWeeklyDone, expected)}% of due reports in` : 'none due yet'}</div></div>
      <div class="kpi"><div class="label">Individual reports</div><div class="value">${indiv.length}</div><div class="sub">from ${plural(new Set(indiv.map((r) => r.author)).size, 'student')}</div></div>
      <div class="kpi"><div class="label">Marks entered</div><div class="value">${mp.need ? pct(mp.have, mp.need) + '%' : '—'}</div><div class="sub"><a href="#/marks">${mp.need ? `${mp.have} of ${mp.need} student marks so far` : `marking opens ${fmtDate((markMilestones()[0] || {}).start)}`}</a></div></div>
      <div class="kpi"><div class="label">Commits verified</div><div class="value">${pct(verified, withCommits.length)}%</div><div class="sub">${verified} of ${plural(withCommits.length, 'report')}</div></div>
      <div class="kpi"><div class="label">Teacher reviewed</div><div class="value">${pct(reviewed, canon.length)}%</div><div class="sub"><a href="#/review">${canon.length - reviewed} awaiting review</a></div></div>
    </section>`;

    if (role() === 'admin') html += adminPanel() + (ds.groups.length ? deadlinesCard(ds.groups, { admin: true }) : '');
    html += facultyTable();
    html += `<section class="card"><div class="card-head"><h2>Weekly group reports</h2>
      <div class="legend"><span><i class="sw s-ontime"></i>On time</span><span><i class="sw s-late"></i>Late</span></div></div>
      ${weeklyChart()}<p class="small muted" style="margin:8px 0 0">Out of ${plural(ds.groups.length, 'registered group')}. Hover a week for details.</p></section>`;

    html += `<section class="card"><div class="card-head"><h2>Submission matrix</h2>${legend()}</div>
      <div class="matrix-wrap"><table class="matrix"><thead><tr><th class="rowhead">Group</th>
      ${weeks().map((w) => `<th class="${w === cw ? 'cur' : ''}">W${w}</th>`).join('')}<th>Done</th></tr></thead><tbody>
      ${groupsByFaculty().map((g, i, arr) => {
        const m = groupWeekly(g.id);
        const gpd = pastDueWeeks(g.id);
        const due = gpd.length;
        const done = gpd.filter((w) => m.get(w)).length;
        const fname = groupFacultyName(g);
        const sub = i === 0 || groupFacultyName(arr[i - 1]) !== fname
          ? `<tr><td class="rowhead" style="background:var(--surface-2);font-size:.78rem;color:var(--muted);font-weight:700">${esc(fname)}</td><td colspan="${cfg().totalWeeks + 1}" style="background:var(--surface-2)"></td></tr>` : '';
        return `${sub}<tr><td class="rowhead"><a href="${groupHref(g.id)}"><span class="gid">${esc(g.id)}</span><span class="t" title="${esc(g.title)}">${esc(g.title)}</span></a></td>
          ${weeks().map((w) => {
            const r = m.get(w);
            const st = weekStatus(r, w, g.id);
            const tip = `${g.id} · Week ${w}\n${STATUS[st].label}${r ? `\n${r.milestone && !r.milestone.startsWith('No ') ? r.milestone + '\n' : ''}${seeRemarks(r.remarks).length ? 'Faculty remark added' : 'Awaiting remark'}` : ''}`;
            return `<td>${cell(st, tip, r ? reportHref(r) : null, r && seeRemarks(r.remarks).length)}</td>`;
          }).join('')}
          <td class="sum">${done}/${due}</td></tr>`;
      }).join('')}</tbody></table></div></section>`;

    const recent = canon.slice(0, 8);
    const remarks = canon.flatMap((r) => seeRemarks(r.remarks).map((m) => ({ m, r }))).concat(ds.groups.flatMap((g) => seeRemarks(g.remarks).map((m) => ({ m, g }))))
      .sort((a, b) => Date.parse(b.m.at) - Date.parse(a.m.at)).slice(0, 7);
    html += `<div class="grid cols-2 section">
      <section class="card"><div class="card-head"><h2>Latest submissions</h2><a class="small" href="#/review?tab=all">View all</a></div>
        <ul class="feed">${recent.map((r) => `<li>${avatar(r.author, 'sm')}<div class="txt"><a href="${reportHref(r)}"><span class="gid">${esc(r.groupId)}</span> Week ${esc(r.week)} · ${r.type === 'weekly' ? 'group report' : esc(r.studentName || r.author)}</a>
          <div class="q">${esc(r.type === 'weekly' && r.milestone && !r.milestone.startsWith('No ') ? r.milestone : (r.activities || '').replace(/^[-*]\s*/gm, '').split('\n')[0])}</div></div><time>${rel(r.createdAt)}</time></li>`).join('') || '<li class="muted">No submissions yet.</li>'}</ul></section>
      <section class="card"><div class="card-head"><h2>Recent faculty remarks</h2></div>
        <ul class="feed">${remarks.map(({ m, r, g }) => `<li>${avatar(m.by, 'sm')}<div class="txt"><strong>${esc(facultyName(m.by))}</strong> on
          ${r ? `<a href="${reportHref(r)}"><span class="gid">${esc(r.groupId)}</span> Week ${esc(r.week)}${r.type === 'individual' ? ' · ' + esc(r.studentName || r.author) : ''}</a>` : `<a href="${groupHref(g.id)}"><span class="gid">${esc(g.id)}</span> registration</a>`}
          ${m.score !== null && m.score !== undefined ? `<span class="chip violet">${esc(m.score)}/${esc(m.outOf || 10)}</span>` : ''}
          <div class="q">${esc(m.text)}</div></div><time>${rel(m.at)}</time></li>`).join('') || '<li class="muted">No remarks yet.</li>'}</ul></section>
    </div>`;
    return html;
  }

  function groupStats(g) {
    const m = groupWeekly(g.id);
    const pd = pastDueWeeks(g.id);
    const reports = [...m.values()];
    const latestMilestone = reports.filter((r) => r.milestone && !r.milestone.startsWith('No ')).sort((a, b) => b.week - a.week)[0];
    const memberReports = canonical(S.ds.reports).filter((r) => r.type === 'individual' && r.groupId === g.id);
    return {
      submitted: reports.length,
      dueDone: pd.filter((w) => m.get(w)).length,
      due: pd.length,
      late: reports.filter((r) => r.late).length,
      reviewed: reports.filter((r) => seeRemarks(r.remarks).length).length,
      latestMilestone: latestMilestone ? latestMilestone.milestone : null,
      milestonesDone: new Set(reports.map((r) => r.milestone).filter((x) => milestoneNames().includes(x))).size,
      last: reports.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0] || null,
      individual: memberReports.length,
      attention: reports.some((r) => r.flags.some((f) => FLAG_TEXT[f] && FLAG_TEXT[f][0] === 'bad')),
    };
  }

  const facSelect = (id, cur) => `<select id="${id}" aria-label="Faculty"><option value="">Faculty: all</option>${S.idx.faculty.map((x) => `<option value="${esc(x.key)}" ${cur === x.key ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>`;

  function viewGroups() {
    const f = S.filters.groups;
    const ds = { ...S.ds, groups: visibleGroups() };
    const opts = (key) => [...new Set(ds.groups.map((g) => g[key]).filter(Boolean))].sort();
    const sel = (id, label, values) => `<select id="${id}" aria-label="${label}"><option value="">${label}: all</option>${values.map((v) => `<option ${f[id] === v ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>`;
    return `<div class="page-head"><div><div class="eyebrow">Project groups</div><h1>${plural(ds.groups.length, 'group')}</h1>
      <p>Click a group to see its weekly reports, members' individual reports, verified commits and remarks.</p></div>
      <div class="actions"><button class="btn" id="export-all">⬇ Export all reports (CSV)</button>
      ${role() === 'admin' ? `<a class="btn primary" href="${esc(newIssueUrl('1-group-registration.yml'))}" target="_blank" rel="noopener">+ Register group ↗</a>` : ''}</div></div>
      <div class="filters">
        <input type="search" id="q" placeholder="Search group no., title, member, roll no., faculty…" value="${esc(f.q || '')}" aria-label="Search groups">
        ${sel('division', 'Division', opts('division'))}${role() === 'admin' ? facSelect('guide', f.guide) : ''}${sel('domain', 'Domain', opts('domain'))}
        <select id="sort" aria-label="Sort"><option value="id">Sort: group no.</option><option value="behind" ${f.sort === 'behind' ? 'selected' : ''}>Sort: most behind</option><option value="recent" ${f.sort === 'recent' ? 'selected' : ''}>Sort: latest activity</option></select>
      </div>
      <div id="group-list"></div>`;
  }

  function renderGroupList() {
    const f = S.filters.groups;
    const q = (f.q || '').toLowerCase().trim();
    let list = visibleGroups().filter((g) => (!f.division || g.division === f.division) && (role() !== 'admin' || !f.guide || (g.faculty && g.faculty.github.toLowerCase() === f.guide)) && (!f.domain || g.domain === f.domain)
      && (!q || [g.id, g.title, groupFacultyName(g), g.domain, g.abstract, ...g.members.flatMap((m) => [m.name, m.roll, m.github])].join(' ').toLowerCase().includes(q)));
    const stats = new Map(list.map((g) => [g.id, groupStats(g)]));
    if (f.sort === 'behind') list = [...list].sort((a, b) => (stats.get(a.id).dueDone - stats.get(a.id).due) - (stats.get(b.id).dueDone - stats.get(b.id).due));
    if (f.sort === 'recent') list = [...list].sort((a, b) => Date.parse(stats.get(b.id).last?.createdAt || 0) - Date.parse(stats.get(a.id).last?.createdAt || 0));
    $('#group-list').innerHTML = list.length ? `<div class="group-grid">${list.map((g) => {
      const s = stats.get(g.id);
      // Not a link itself: the week boxes inside are links, and a link inside a link splits the card. The title's
      // link covers the card instead (.gcard-link in styles.css).
      return `<div class="card gcard">
        <div class="chips"><span class="gid">${esc(g.id)}</span>${g.division ? `<span class="chip">Div ${esc(g.division)}</span>` : ''}${g.domain ? `<span class="chip blue">${esc(g.domain)}</span>` : ''}${s.attention ? '<span class="chip bad">Needs attention</span>' : ''}</div>
        <h3><a class="gcard-link" href="${groupHref(g.id)}">${esc(g.title)}</a></h3>
        <div class="meta">Faculty: ${esc(groupFacultyName(g))} · ${esc(g.members.map((m) => m.name.split(' ')[0]).join(', ') || 'No members listed')}</div>
        <div>${weekStrip(groupWeekly(g.id), g.id, g.id)}</div>
        <div class="meta">Latest milestone: <strong style="color:var(--text)">${esc(s.latestMilestone || '—')}</strong></div>
        <div class="stats"><div><b>${s.dueDone}/${s.due}</b>due reports</div><div><b>${s.individual}</b>individual</div></div>
      </div>`;
    }).join('')}</div>` : '<div class="card empty"><h3>No groups match</h3><p>Try clearing the filters.</p></div>';
  }

  function viewGroup(id) {
    const g = S.idx.groups.get(id);
    if (!g) return notFound(`Group ${esc(id)} is not registered.`);
    const s = groupStats(g);
    const repo = g.repo && safeUrl(g.repo.url);
    const all = S.ds.reports.filter((r) => r.groupId === g.id);
    const weekly = all.filter((r) => r.type === 'weekly').sort((a, b) => (b.week - a.week) || (Date.parse(b.createdAt) - Date.parse(a.createdAt)));
    const indiv = all.filter((r) => r.type === 'individual').sort((a, b) => (b.week - a.week) || (Date.parse(b.createdAt) - Date.parse(a.createdAt)));
    const doneMilestones = new Map();
    for (const r of canonical(weekly)) if (milestoneNames().includes(r.milestone) && (!doneMilestones.has(r.milestone) || r.week < doneMilestones.get(r.milestone))) doneMilestones.set(r.milestone, r.week);
    const allRemarks = [...seeRemarks(g.remarks).map((m) => ({ m, label: 'Group registration' })), ...canonical(all).flatMap((r) => seeRemarks(r.remarks).map((m) => ({ m, r, label: `Week ${r.week} · ${r.type === 'weekly' ? 'group report' : r.studentName || r.author}` })))]
      .sort((a, b) => Date.parse(b.m.at) - Date.parse(a.m.at));
    const regUrl = safeUrl(g.url);

    return `<div class="page-head"><div><div class="eyebrow"><a href="#/groups">Groups</a> / ${esc(g.id)}</div>
        <h1><span class="gid" style="font-size:1.1rem;vertical-align:middle">${esc(g.id)}</span> ${esc(g.title)}</h1>
        <div class="chips">${g.domain ? `<span class="chip blue">${esc(g.domain)}</span>` : ''}${g.flags.map((f) => `<span class="chip bad">${({ 'repo-invalid': 'Invalid repository URL', 'no-members': 'No members listed', 'no-faculty': 'No faculty assigned' })[f] || esc(f)}</span>`).join('')}</div></div>
      <div class="actions no-print">
        <a class="btn primary" href="#/submit?group=${encodeURIComponent(g.id)}">Submit report</a>
        <button class="btn" id="export-group">⬇ CSV</button>${reportButtons({ pdf: pdfFor((f) => f.kind === 'group' && f.group === g.id), print: printHref('group=' + encodeURIComponent(g.id)) })}
        ${regUrl ? `<a class="btn" href="${esc(regUrl)}" target="_blank" rel="noopener">Edit registration ↗</a>` : ''}</div></div>

      <section class="card">
        ${g.abstract ? `<div class="prose">${mdLite(g.abstract)}</div>` : '<p class="muted">No abstract provided.</p>'}
        <div class="info-grid">
          <div><span>Assessing faculty</span>${g.faculty && S.idx.facultyByKey.get(g.faculty.github.toLowerCase()) ? `<a href="${facultyHref(S.idx.facultyByKey.get(g.faculty.github.toLowerCase()))}">${esc(g.faculty.name)}</a>` : '<span class="chip bad">Not assigned</span>'}</div>
          <div><span>Division</span>${esc(g.division || '—')}</div>
          <div><span>Repository</span>${repo ? `<a href="${esc(repo)}" target="_blank" rel="noopener">${esc(g.repo.fullName)} ↗</a>` : esc(g.repoInput || '—')}</div>
          <div><span>Registered</span>${fmtDate(g.createdAt)}</div>
          <div><span>Weekly reports</span>${s.dueDone}/${s.due} due · ${s.late} late</div>
        </div>
      </section>

      <section class="card"><div class="card-head"><h2>Weekly submission timeline</h2>${legend()}</div>${weekStrip(groupWeekly(g.id), g.id, g.id)}</section>

      <section class="card"><div class="card-head"><h2>Milestones · SLA factors</h2><span class="muted small">${doneMilestones.size} of ${milestones().length} reported achieved</span></div>
        <div class="stepper">${milestones().map((ms, i) => { const m = ms.name; const late = !doneMilestones.has(m) && msOver(ms); const now = !doneMilestones.has(m) && !late && (ms.start ? msOpen(ms) : !!ms.from && S.ds.currentWeek >= ms.from && S.ds.currentWeek <= ms.to); return `<div class="step ${doneMilestones.has(m) ? 'done' : ''}" ${late ? 'style="border-color:var(--critical);color:var(--critical-text)"' : now ? 'style="border-color:var(--primary)"' : ''}><b>${doneMilestones.has(m) ? `✓ DONE WEEK ${doneMilestones.get(m)}` : `${i + 1} · ${esc(msDates(ms))}${late ? ' · OVERDUE' : now ? ' · NOW' : ''}`}</b>${esc(m)}${ms.max ? ` <span class="small" style="opacity:.8">(${ms.max} marks)</span>` : ''}${doneMilestones.has(m) && ms.from ? `<div class="small" style="opacity:.8">planned ${esc(msDates(ms))}</div>` : ''}</div>`; }).join('')}</div></section>

      <section class="card"><div class="card-head"><h2>Members & individual progress</h2><span class="muted small">Click a member to see their reports</span></div>
        <div class="table-wrap"><table class="data"><thead><tr><th>Student</th><th>Roll no.</th><th>GitHub</th><th>Individual reports (W1–W${cfg().totalWeeks})</th><th class="num">Marks (/${finalOutOf()})</th></tr></thead><tbody>
        ${g.members.map((m) => {
          const st = S.idx.studentByKey.get((m.github || m.roll || m.name).toLowerCase());
          const map = studentWeekly(m.github);
          return `<tr class="clickable" data-href="${st ? studentHref(st) : ''}"><td><div style="display:flex;gap:8px;align-items:center">${avatar(m.github || m.name, 'sm')}<strong>${esc(m.name)}</strong></div></td><td>${esc(m.roll || '—')}</td>
            <td>${m.github ? esc(m.github) : '<span class="chip bad">missing</span>'}</td><td>${weekStrip(map, m.name, g.id)}</td>
            <td class="num"><strong>${fmtNum(marksTotal(memberKey(m)).final)}</strong></td></tr>`;
        }).join('') || '<tr><td colspan="5" class="muted">No members listed in the registration.</td></tr>'}</tbody></table></div></section>

      <section class="card"><div class="card-head"><h2>SLA marks</h2>
        <div class="actions no-print">${canAssessGroup(g) ? enterMarksButton(g) : ''}</div></div>
        <p class="muted small" style="margin-top:-6px">One mark per student for each milestone, out of the marks under its name, entered by ${g.faculty ? esc(g.faculty.name) + ' (or a coordinator)' : 'a coordinator — no faculty is assigned to this group yet'} from the milestone's start date. Click a milestone to enter or change its marks.</p>
        ${marksheet(g.members.map((m) => ({ member: m, group: g })), { editableGroup: canAssessGroup(g) ? g : null })}</section>

      <div class="section">
        <div class="tabs no-print" role="tablist">
          <button class="active" data-tab="weekly">Weekly group reports <span class="count">${weekly.length}</span></button>
          <button data-tab="indiv">Individual reports <span class="count">${indiv.length}</span></button>
          <button data-tab="remarks">${role() === 'faculty' ? 'My remarks' : 'All faculty remarks'} <span class="count">${allRemarks.length}</span></button>
        </div>
        <div class="tab-panel" data-panel="weekly">${weekly.map((r) => reportCard(r, { showGroup: false })).join('') || '<div class="card empty">No weekly reports yet.</div>'}</div>
        <div class="tab-panel" data-panel="indiv" hidden>${indiv.map((r) => reportCard(r, { showGroup: false })).join('') || '<div class="card empty">No individual reports yet.</div>'}</div>
        <div class="tab-panel" data-panel="remarks" hidden><div class="card">${allRemarks.length ? `<ul class="feed">${allRemarks.map(({ m, r, label }) => `<li>${avatar(m.by, 'sm')}<div class="txt">
          <strong>${esc(facultyName(m.by))}</strong> · ${r ? `<a href="${reportHref(r)}">${esc(label)}</a>` : esc(label)} ${m.score !== null && m.score !== undefined ? `<span class="chip violet">${esc(m.score)}/${esc(m.outOf || 10)}</span>` : ''}
          <div class="prose small">${mdLite(m.text)}</div></div><time>${fmtDate(m.at)}</time></li>`).join('')}</ul>` : `<p class="empty">${role() === 'faculty' ? 'You have not added remarks to this group yet.' : 'No remarks yet.'}</p>`}</div></div>
      </div>`;
  }

  function viewStudents() {
    const f = S.filters.students;
    return `<div class="page-head"><div><div class="eyebrow">Students</div><h1>${plural(S.idx.students.filter((x) => inScope(x.groupId)).length, 'student')}</h1>
      <p>Individual weekly submissions by each student, matched by their GitHub account.</p></div>
      <div class="actions"><button class="btn" id="export-indiv">⬇ Export individual reports (CSV)</button></div></div>
      <div class="filters"><input type="search" id="sq" placeholder="Search name, roll no., GitHub username…" value="${esc(f.q || '')}" aria-label="Search students">
      <select id="sgroup" aria-label="Group"><option value="">Group: all</option>${visibleGroups().map((g) => `<option ${f.group === g.id ? 'selected' : ''} value="${esc(g.id)}">${esc(g.id)} — ${esc(g.title.slice(0, 40))}</option>`).join('')}</select></div>
      <div class="card" style="padding:6px 8px"><div class="table-wrap" id="student-table"></div></div>`;
  }

  function renderStudentTable() {
    const f = S.filters.students;
    const q = (f.q || '').toLowerCase().trim();
    const rows = S.idx.students.filter((s) => inScope(s.groupId) && (!f.group || s.groupId === f.group) && (!q || [s.name, s.roll, s.github, s.groupId].join(' ').toLowerCase().includes(q)))
      .sort((a, b) => a.groupId.localeCompare(b.groupId, 'en', { numeric: true }) || String(a.roll).localeCompare(String(b.roll)));
    $('#student-table').innerHTML = rows.length ? `<table class="data"><thead><tr><th>Student</th><th>Roll no.</th><th>Group</th><th class="num">Reports</th><th class="num">Due weeks covered</th><th class="num">Late</th><th>Last submitted</th><th class="num">Marks (/${finalOutOf()})</th></tr></thead><tbody>
      ${rows.map((s) => {
        const map = studentWeekly(s.github);
        const rs = [...map.values()];
        const last = rs.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
        const pd = pastDueWeeks(s.groupId);
        const covered = pd.filter((w) => map.get(w)).length;
        return `<tr class="clickable" data-href="${studentHref(s)}"><td><div style="display:flex;gap:8px;align-items:center">${avatar(s.github || s.name, 'sm')}<div><strong>${esc(s.name)}</strong>${s.unlisted ? ' <span class="chip bad">not in group list</span>' : ''}<div class="muted small">${esc(s.github || 'no GitHub username')}</div></div></div></td>
          <td>${esc(s.roll || '—')}</td><td><span class="gid">${esc(s.groupId)}</span></td><td class="num">${rs.length}</td>
          <td class="num">${pd.length ? `${covered}/${pd.length}` : '—'} ${pd.length && covered < pd.length ? '<span class="chip bad" style="margin-left:4px">' + (pd.length - covered) + ' missing</span>' : ''}</td>
          <td class="num">${rs.filter((r) => r.late).length}</td><td>${last ? rel(last.createdAt) : '<span class="muted">never</span>'}</td><td class="num"><strong>${fmtNum(marksTotal(s.key).final)}</strong></td></tr>`;
      }).join('')}</tbody></table>` : '<p class="empty">No students match.</p>';
  }

  function viewStudent(key) {
    const s = S.idx.studentByKey.get(String(key).toLowerCase());
    if (!s) return notFound('Student not found.');
    const g = S.idx.groups.get(s.groupId);
    const reports = S.ds.reports.filter((r) => r.type === 'individual' && s.github && r.author.toLowerCase() === s.github.toLowerCase()).sort((a, b) => b.week - a.week);
    const canon = canonical(reports);
    const hours = canon.reduce((a, r) => a + (r.hours || 0), 0);
    const verifiedCommits = canon.flatMap((r) => r.commits).filter((c) => c.status === 'verified').length;
    const member = g ? g.members.find((m) => memberKey(m) === s.key) : null;
    const mt = marksTotal(s.key);
    return `<div class="page-head"><div><div class="eyebrow"><a href="#/students">Students</a> / ${esc(s.name)}</div>
      <h1 style="display:flex;gap:12px;align-items:center">${avatar(s.github || s.name)} ${esc(s.name)}</h1>
      <p>${s.roll ? `Roll no. ${esc(s.roll)} · ` : ''}${s.github ? `GitHub <strong>${esc(s.github)}</strong> · ` : ''}${g ? `<a href="${groupHref(g.id)}"><span class="gid">${esc(g.id)}</span> ${esc(g.title)}</a>` : `Group ${esc(s.groupId)} (not registered)`}</p></div>
      <div class="actions">${member ? reportButtons({ pdf: pdfFor((f) => f.kind === 'student' && f.student === s.key), print: printHref('student=' + encodeURIComponent(s.key)) }) : ''}<a class="btn primary" href="#/submit?group=${encodeURIComponent(s.groupId)}&member=${encodeURIComponent(s.key)}">Submit individual report</a></div></div>
      <section class="kpis" style="grid-template-columns:repeat(4,minmax(0,1fr))">
        <div class="kpi"><div class="label">Individual reports</div><div class="value">${canon.length}</div><div class="sub">${pastDueWeeks(s.groupId).filter((w) => studentWeekly(s.github).get(w)).length} of ${pastDueWeeks(s.groupId).length} due weeks</div></div>
        <div class="kpi"><div class="label">Hours logged</div><div class="value">${hours}</div><div class="sub">self-reported</div></div>
        <div class="kpi"><div class="label">Verified commits</div><div class="value">${verifiedCommits}</div><div class="sub">across all reports</div></div>
        <div class="kpi"><div class="label">Marks</div><div class="value">${fmtNum(mt.final)}<span class="muted" style="font-size:1rem;font-weight:500"> / ${finalOutOf()}</span></div><div class="sub">${mt.count} of ${markMilestones().length} milestones marked</div></div>
      </section>
      <section class="card"><div class="card-head"><h2>Weekly timeline</h2>${legend()}</div>${weekStrip(studentWeekly(s.github), s.name, s.groupId)}</section>
      ${member && g ? `<section class="card"><div class="card-head"><h2>SLA marks</h2><span class="muted small">by ${esc(groupFacultyName(g))}</span></div>${marksheet([{ member, group: g }])}</section>` : ''}
      <div class="section">${reports.map((r) => reportCard(r)).join('') || '<div class="card empty">No individual reports yet.</div>'}</div>`;
  }

  function viewReport(num) {
    const r = S.idx.byIssue.get(Number(num));
    if (!r) return notFound(`Report #${esc(num)} is not available — it may have been removed by the teacher or an admin.`);
    const map = r.type === 'weekly' ? groupWeekly(r.groupId) : studentWeekly(r.author);
    const prev = map.get(r.week - 1);
    const next = map.get(r.week + 1);
    return `<div class="page-head"><div><div class="eyebrow"><a href="${groupHref(r.groupId)}">${esc(r.groupId)}</a> / Week ${esc(r.week)} / #${esc(r.issue)}</div>
      <h1>${r.type === 'weekly' ? 'Weekly group report' : 'Individual report'} — Week ${esc(r.week)}</h1></div>
      <div class="actions">${prev ? `<a class="btn" href="${reportHref(prev)}">← Week ${prev.week}</a>` : ''}${next ? `<a class="btn" href="${reportHref(next)}">Week ${next.week} →</a>` : ''}</div></div>
      ${reportCard(r)}`;
  }

  function viewReview(q) {
    const f = S.filters.review;
    if (q.get('tab')) f.tab = q.get('tab');
    return `<div class="page-head"><div><div class="eyebrow">Faculty</div><h1>Review queue</h1>
      <p>Add remarks by commenting <code>/remark your feedback</code> on the report's GitHub issue — or use <strong>✎ Add remark</strong> below.</p></div>
      <div class="actions"><button class="btn" id="export-all">⬇ Export all reports (CSV)</button></div></div>
      <div class="filters">
        ${role() === 'admin' ? facSelect('rguide', f.guide) : ''}
        <select id="rtype" aria-label="Type"><option value="">Type: all</option><option value="weekly" ${f.type === 'weekly' ? 'selected' : ''}>Weekly group reports</option><option value="individual" ${f.type === 'individual' ? 'selected' : ''}>Individual reports</option></select>
        <select id="rweek" aria-label="Week"><option value="">Week: all</option>${weeks().map((w) => `<option value="${w}" ${String(f.week) === String(w) ? 'selected' : ''}>Week ${w}</option>`).join('')}</select>
      </div>
      <div class="tabs" id="review-tabs"></div><div id="review-list"></div>`;
  }

  function renderReview() {
    const f = S.filters.review;
    const base = canonical(S.ds.reports).filter((r) => inScope(r.groupId)).filter((r) => {
      const g = S.idx.groups.get(r.groupId);
      return (role() !== 'admin' || !f.guide || (g && g.faculty && g.faculty.github.toLowerCase() === f.guide)) && (!f.type || r.type === f.type) && (!f.week || String(r.week) === String(f.week));
    });
    const bad = (r) => r.flags.some((x) => FLAG_TEXT[x] && FLAG_TEXT[x][0] === 'bad');
    const tabs = {
      pending: ['Awaiting review', base.filter((r) => !r.review).sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))],
      revise: ['Needs revision', base.filter((r) => r.review && r.review.status === 'revise')],
      attention: ['Needs attention', base.filter(bad)],
      late: ['Late', base.filter((r) => r.late)],
      reviewed: ['Approved', base.filter((r) => r.review && r.review.status === 'approved')],
      all: ['All', base],
    };
    const mi = (S.ds.markIssues || []).filter((x) => inScope(x.groupId) || (me() && String(x.by).toLowerCase() === me().login.toLowerCase())).filter((x) => { const g = S.idx.groups.get(x.groupId); return role() !== 'admin' || !f.guide || (g && g.faculty && g.faculty.github.toLowerCase() === f.guide) || String(x.by).toLowerCase() === f.guide; });
    if (mi.length) tabs.marking = ['Marking problems', mi];
    if (S.ds.rejected.length && role() === 'admin') tabs.rejected = ['Rejected issues', S.ds.rejected];
    if (!tabs[f.tab]) f.tab = 'pending';
    $('#review-tabs').innerHTML = Object.entries(tabs).map(([k, [label, list]]) => `<button data-rtab="${k}" class="${f.tab === k ? 'active' : ''}">${label} <span class="count">${list.length}</span></button>`).join('');
    const list = tabs[f.tab][1];
    if (f.tab === 'marking') {
      $('#review-list').innerHTML = `<div class="card"><p class="muted small">These <code>/marks</code> and <code>/deadline</code> comments were not (fully) recorded. Edit the comment on GitHub to fix it — the bot re-reads it automatically.</p>${markIssuesList(list)}</div>`;
      return;
    }
    if (f.tab === 'rejected') {
      $('#review-list').innerHTML = `<div class="card"><p class="muted small">These issues were ignored by the dashboard. Fix them on GitHub (edit the issue) or close them as "not planned".</p>
        <table class="data"><thead><tr><th>Issue</th><th>Title</th><th>Reason</th></tr></thead><tbody>${list.map((x) => `<tr><td>${safeUrl(x.url) ? `<a href="${esc(x.url)}" target="_blank" rel="noopener">#${esc(x.issue)}</a>` : '#' + esc(x.issue)}</td><td>${esc(x.title)}</td><td>${esc(x.reason)}</td></tr>`).join('')}</tbody></table></div>`;
      return;
    }
    $('#review-list').innerHTML = list.length ? `<div class="card" style="padding:6px 8px"><div class="table-wrap"><table class="data"><thead><tr><th>Group</th><th>Week</th><th>Report</th><th>Submitted</th><th>Checks</th><th>Review</th><th></th></tr></thead><tbody>
      ${list.map((r) => `<tr class="clickable" data-href="${reportHref(r)}"><td><span class="gid">${esc(r.groupId)}</span></td><td>${esc(r.week)}</td>
        <td>${r.type === 'weekly' ? 'Group report' : esc(r.studentName || r.author)}<div class="muted small">by ${esc(r.author)}</div></td>
        <td class="nowrap">${fmtDate(r.createdAt)}<div class="muted small">${rel(r.createdAt)}</div></td>
        <td><div class="chips">${verChip(r)}${flagChips(r, ['commit-invalid', 'no-commits'])}</div></td>
        <td>${reviewChip(r)}${seeRemarks(r.remarks).length ? ` <span class="chip violet">${seeRemarks(r.remarks).length}</span>` : ''}</td>
        <td class="nowrap">${reviewButton(r)} ${removeButton(r)}</td></tr>`).join('')}
      </tbody></table></div></div>` : `<div class="card empty"><h3>Nothing here 🎉</h3><p>No reports in this list for the selected filters.</p></div>`;
  }

  function viewSubmit(q) {
    const groups = S.ds.groups;
    const gsel = q.get('group') || '';
    const msel = q.get('member') || '';
    const cw = Math.max(1, Math.min(S.ds.currentWeek || 1, cfg().totalWeeks));
    return `<div class="page-head"><div><div class="eyebrow">Students</div><h1>Submit a progress report</h1>
      <p>Reports are submitted as GitHub issues in <a href="${esc(S.ds.repoUrl)}" target="_blank" rel="noopener">${esc(S.ds.repo)}</a>. Pick your group below and we'll pre-fill the form for you.</p></div></div>
      ${DEMO ? '<div class="callout warn" style="margin-bottom:14px">You are in demo mode — the buttons below still open the <strong>real</strong> submission forms.</div>' : ''}
      <div class="steps">
        <section class="card stepcard"><h2>Register your group (once per semester)</h2>
          <p class="muted">One member registers the group with the project title, repository URL and every member's roll number, name and GitHub username. Only listed GitHub accounts can submit reports for the group.</p>
          <a class="btn" href="${esc(newIssueUrl('1-group-registration.yml'))}" target="_blank" rel="noopener">🧑‍🤝‍🧑 Register a new group ↗</a></section>
        <section class="card stepcard"><h2>Choose your group and week</h2>
          <div class="form-row">
            <div class="field"><label for="s-group">Group</label><select id="s-group"><option value="">— Select your group —</option>${groups.map((g) => `<option value="${esc(g.id)}" ${g.id === gsel ? 'selected' : ''}>${esc(g.id)} — ${esc(g.title)}</option>`).join('')}</select></div>
            <div class="field"><label for="s-member">I am (for individual report)</label><select id="s-member"></select></div>
            <div class="field"><label for="s-week">Week number</label><input id="s-week" type="number" min="1" max="${cfg().totalWeeks}" value="${cw}"></div>
            <div class="field"><label for="s-date">Report date</label><input id="s-date" type="date" value="${today()}"></div>
          </div>
          <p class="small muted" id="s-due"></p></section>
        <section class="card stepcard"><h2>Open the pre-filled form on GitHub</h2>
          <p class="muted">Fill in activities, milestone and your <strong>Git commit IDs</strong> (run <code>git log --oneline</code> in your project repository), then click <em>Create</em>. A bot verifies the commits within a couple of minutes and the dashboard updates.</p>
          <div class="actions"><a class="btn primary" id="go-weekly" target="_blank" rel="noopener">📅 Weekly group report ↗</a><a class="btn primary" id="go-indiv" target="_blank" rel="noopener">🧑‍💻 Individual report ↗</a></div>
          <p class="small muted" style="margin-top:10px">Made a mistake? Don't open a new issue — <strong>edit</strong> the one you submitted. The checks re-run automatically.</p></section>
      </div>`;
  }

  function wireSubmit() {
    const gEl = $('#s-group'); const mEl = $('#s-member'); const wEl = $('#s-week'); const dEl = $('#s-date');
    const preMember = new URLSearchParams(location.hash.split('?')[1] || '').get('member') || '';
    const fillMembers = () => {
      const g = S.idx.groups.get(gEl.value);
      mEl.innerHTML = `<option value="">— Select your name —</option>${g ? g.members.map((m) => { const k = (m.github || m.roll || m.name).toLowerCase(); return `<option value="${esc(k)}" ${k === preMember ? 'selected' : ''}>${esc(m.name)}${m.roll ? ` (${esc(m.roll)})` : ''}</option>`; }).join('') : ''}`;
    };
    const update = () => {
      const g = S.idx.groups.get(gEl.value);
      const w = Math.max(1, Math.min(Number(wEl.value) || 1, cfg().totalWeeks));
      const m = g && g.members.find((x) => (x.github || x.roll || x.name).toLowerCase() === mEl.value);
      const gid = g ? g.id : '';
      $('#go-weekly').href = newIssueUrl('2-weekly-report.yml', { group: gid, week: w, date: dEl.value }, `[Weekly] ${gid || 'G__'} · Week ${w}`);
      $('#go-indiv').href = newIssueUrl('3-individual-report.yml', { group: gid, week: w, date: dEl.value, name: m && m.name, roll: m && m.roll }, `[Individual] ${gid || 'G__'} · Week ${w} · ${m ? m.name : 'Your name'}`);
      const rw = g && groupWeekly(g.id).get(w);
      $('#s-due').innerHTML = `Week ${w} report is due by <strong>${fmtDate(dueDate(w, gid))}</strong> (${customDue(w, gid) ? 'deadline set by your teacher' : weekIsSet(w) || !grace() ? `week ${w} runs ${fmtDate(cfgWeekStart(w))} – ${fmtDate(cfgWeekEnd(w))}${dueOnLastDay(w) ? '; due on its last day' : ''}` : `${fmtDate(cfgWeekStart(w))} – ${fmtDate(cfgWeekEnd(w))} plus ${plural(grace(), 'grace day')}`}).`
        + (rw ? ` <span class="chip warn">Your group already submitted week ${w} — <a href="${reportHref(rw)}">view</a>. Edit that issue instead of submitting again.</span>` : '');
    };
    gEl.addEventListener('change', () => { fillMembers(); update(); });
    [mEl, wEl, dEl].forEach((el) => el.addEventListener('input', update));
    fillMembers();
    update();
  }
  const cfgWeekStart = (w) => weekRange(w).start;
  const cfgWeekEnd = (w) => weekRange(w).end;

  function viewHelp() {
    const c = cfg();
    return `<div class="page-head"><div><div class="eyebrow">Guide</div><h1>How the progress tracker works</h1>
      <p>Everything lives on GitHub: students submit reports as issues, a bot verifies commits, faculty add remarks as comments, and this dashboard is rebuilt automatically.</p></div></div>
      <div class="flow">
        <div class="card"><h3><span class="ico">1</span>Register</h3><p class="small muted">Each group registers once with its project, repository and members' GitHub usernames.</p></div>
        <div class="card"><h3><span class="ico">2</span>Report weekly</h3><p class="small muted">Group + individual reports: date, activities, milestone and Git commit IDs.</p></div>
        <div class="card"><h3><span class="ico">3</span>Auto-verify</h3><p class="small muted">A GitHub Action checks each commit exists in the group repo, flags late or invalid reports and comments the result.</p></div>
        <div class="card"><h3><span class="ico">4</span>Faculty remarks</h3><p class="small muted">Faculty comment <code>/remark …</code> on the issue; it appears here and the students are notified by GitHub.</p></div>
      </div>
      <div class="grid cols-2 section">
        <section class="card"><h2>For students</h2><p class="callout" style="margin:0 0 10px">New to GitHub? The <a href="#/guide"><strong>📗 Student guide</strong></a> explains every step — account, repository, commit, push and submitting — with fixes for common problems.</p><ul>
          <li><strong>Sign in:</strong> on the first page choose <strong>Group</strong>, select your group number and type your GitHub username. You land on <strong>My tasks</strong>.</li>
          <li>On <em>My tasks</em> fill in this week's task (you can load your commits from the group repository) and click <strong>Submit on GitHub</strong>. GitHub opens with everything filled in — check you are signed in to GitHub as yourself and click <em>Create</em>.</li>
          <li>Create a GitHub account and make sure your username is listed in your group's registration.</li>
          <li>Commit your project work regularly to your group repository. Keep it <strong>public</strong>, or ask the coordinator to add read access, so commits can be verified.</li>
          <li>Every week (weeks 1–${esc(c.totalWeeks)}), <strong>any member</strong> submits the <strong>weekly group report</strong>, and <strong>every student</strong> submits their own <strong>individual task</strong> from their own GitHub account.</li>
          <li>Your assessing teacher reviews each submission: <strong>Approved</strong> or <strong>Needs revision</strong>, with remarks and marks. You get a GitHub notification.</li>
          <li>Each week's deadline is shown as <em>Due …</em> on My tasks: ${grace() ? `usually the end of the week plus ${plural(grace(), 'grace day')}, or the last day of a week whose dates the admin set` : 'usually the last day of the week'}, unless your teacher sets a different deadline for your group. Week 1 starts on ${fmtDate(weekRange(1).start)} and week ${c.totalWeeks} ends on ${fmtDate(weekRange(c.totalWeeks).end)}.</li>
          <li>Find commit IDs with <code>git log --oneline</code>, or copy them from the repository's <em>Commits</em> page on GitHub.</li>
          <li>Wrong details, or revision requested? <strong>Edit</strong> your issue; don't create a duplicate. For your individual task, the latest submission for a week replaces earlier ones. A group report belongs to the member who submitted it first: once it is in, the others can't submit one for that week, and only that member can edit it.</li>
        </ul><a class="btn primary" href="#/submit">Submit a report</a></section>
        <section class="card"><h2>For faculty</h2>
          <p><strong>Sign in:</strong> click <em>Faculty sign in</em> (top right). Faculty use their own GitHub account (GitHub username + password); the first time on a device you create a sign-in key on GitHub and paste it. After signing in you land on your dashboard, where <em>✎ Enter marks</em> and <em>✎ Add remark</em> save directly. Only the groups assigned to you can be marked.</p>
          <p>The dashboard saves your entries as comments on the GitHub issues. You can also type these comments on GitHub yourself:</p>
          <table class="data cmds"><tbody>
            <tr><td><code>/approve</code> or <code>/revise</code></td><td>Your review decision for the submission (assessing teacher or coordinator). Shown as <em>Approved</em> / <em>Needs revision</em> on the dashboard and in the PDF reports.</td></tr>
            <tr><td><code>/remark Good progress, add test cases.</code></td><td>Records a remark (multi-line allowed).</td></tr>
            <tr><td><code>/remove Duplicate submission</code></td><td>Removes the submission (assessing teacher or admin) — same as the <strong>🗑 Remove</strong> button. The student is emailed the reason and can submit again; an admin can restore it on GitHub with <em>Reopen issue</em>.</td></tr>
            <tr><td><pre class="code" style="margin:0">/marks milestone 1
22CE001: 8
22CE002: 7.5
22CE003: 9</pre></td><td><strong>SLA marks for one milestone</strong>, one line per student by roll number or GitHub username, out of that milestone's maximum: ${markMilestones().map((ms) => `M${ms.n} ${esc(ms.short)} (${ms.max}, ${esc(msDates(ms))})`).join(' · ')}. Post on the group's registration issue, on or after the milestone's start date. Saving again replaces the earlier marks. The bot reacts 👍 when recorded, 😕 if something needs fixing. Easiest: use <strong>✎ Enter marks</strong> on your <a href="#/faculty">faculty dashboard</a>.</td></tr>
            <tr><td><code>/deadline week 3 2027-01-05</code></td><td><strong>Week 3's deadline for this group</strong> — its group report and every member's individual task (assessing teacher or admin). Post on the group's registration issue; <code>/deadline week 3 reset</code> goes back to the default. Easiest: <strong>📅 Deadlines</strong> on your <a href="#/faculty">faculty dashboard</a>, for several groups at once.</td></tr>
            <tr><td>Comment on a <em>registration</em> issue</td><td>Group-level remark (e.g. project approval).</td></tr>
            <tr><td>Close an issue as <em>not planned</em> or add label <code>excluded</code></td><td>Removes spam or duplicates from the dashboard.</td></tr>
          </tbody></table>
          <p class="small muted" style="margin-top:10px">Remarks can be added by any configured faculty or coordinator. <strong>Marks</strong> are accepted only from the group's assessing faculty (set in <code>config.json</code>) or a coordinator. Students' <code>/remark</code> and <code>/marks</code> comments are ignored. To change marks, post them again (the latest entry counts) or edit your comment.</p></section>
      </div>
      <section class="card section"><h2>Automated checks on every report</h2>
        <div class="table-wrap"><table class="data"><tbody>
          <tr><td><span class="chip ok">✓ Commits verified</span></td><td>Every commit ID exists in the group's registered repository.</td></tr>
          <tr><td><span class="chip bad">✕ Commit not found</span></td><td>A commit ID does not exist in the repository (typo, wrong repo, or not pushed).</td></tr>
          <tr><td><span class="chip warn">? Not verifiable</span></td><td>The repository is private or missing. An admin can add a <code>VERIFY_TOKEN</code> secret with read access.</td></tr>
          <tr><td><span class="chip warn">! Late</span></td><td>Submitted after the week's deadline (${grace() ? `end of week + ${plural(grace(), 'grace day')}, the last day of a week the admin scheduled` : 'usually the last day of the week'}, or the deadline the teacher set for the group).</td></tr>
          <tr><td><span class="chip bad">Submitter not a group member</span></td><td>The GitHub account that opened the issue isn't listed in the group registration.</td></tr>
          <tr><td><span class="chip bad">Group not registered</span></td><td>The group number doesn't match any registration.</td></tr>
        </tbody></table></div></section>
      <section class="card section"><h2>Progress reports (PDF)</h2>
        <p>Complete progress reports for every group (weekly group reports, each member's individual progress, marks, milestones and signature blocks), every student, a consolidated marksheet and an all-groups file are generated as PDFs every night. After week ${esc(c.totalWeeks)} closes (${fmtDate(dueDate(c.totalWeeks))}) the nightly run produces the <strong>final</strong> reports. Download them from <a href="#/reports">Reports</a>, or use <em>🖨 Print</em> → <em>Save as PDF</em> any time.</p></section>
      <section class="card section" ${role() === 'admin' ? '' : 'hidden'}><h2>Administration</h2>
        <p>Semester settings live in <code>config.json</code> in the <a href="${esc(S.ds.repoUrl)}" target="_blank" rel="noopener">tracker repository</a>: semester dates (${fmtDate(c.semesterStart)}${c.semesterEnd ? ' – ' + fmtDate(c.semesterEnd) : ''}), number of weeks (${esc(c.totalWeeks)}), grace days (${esc(c.graceDays)}), faculty GitHub usernames and the milestone list. Commit a change and the dashboard is rebuilt within a few minutes. The data also refreshes nightly.</p>
        <p class="muted small">Data last generated ${fmtDateTime(S.ds.generatedAt)}. <a href="?demo#/">Explore the demo with sample data</a>.</p></section>`;
  }

  // ------------------------------------------------------- student guide --
  const GUIDE_VIDEOS = [
    ['CPE Progress Tracking for SLA', 'rathod_sir', 'Recorded live session · 55 min', 'https://www.youtube.com/live/Mw4pH75c-eQ', true],
    ['Complete Git and GitHub Tutorial for Beginners', 'Apna College', 'Hindi · 1 h 14 min', 'https://www.youtube.com/watch?v=Ez8F0nW6S-w'],
  ];

  /** Step-by-step GitHub guide for students; personalised when a student is signed in. */
  function viewGuide() {
    const c = cfg();
    const st = role() === 'student' ? student() : null;
    const user = st ? st.member.github : 'your-username';
    const repo = st && st.group.repo && st.group.repo.fullName ? st.group.repo : null;
    const repoPath = repo ? repo.fullName : 'leader-username/project-name';
    const folder = repo ? repo.name : 'project-name';
    const code = (s) => `<pre class="code">${esc(s)}</pre>`;
    const step = (id, title, body) => `<li class="g-step"><span class="g-num">${id}</span><div><h3>${title}</h3>${body}</div></li>`;
    const ext = (href, text) => `<a href="${esc(href)}" target="_blank" rel="noopener">${text}</a>`;
    const invite = repo ? ext(`https://github.com/${repoPath}/invitations`, `github.com/${esc(repoPath)}/invitations`) : '<code>github.com/leader-username/project-name/invitations</code>';
    const toc = [['g-rules', 'Golden rules'], ['g-setup', 'A · One-time setup'], ['g-weekly', 'B · Every week'], ['g-problems', 'C · Problems & fixes'], ['g-videos', 'D · Videos']];
    return `<div class="page-head"><div><div class="eyebrow">Student guide</div><h1>Using GitHub for your capstone project</h1>
        <p>Step by step, for students who have never used GitHub. Do <strong>Part A once</strong> at the start of the semester, then <strong>Part B every week</strong>.</p></div>
        <div class="actions no-print"><button class="btn" id="guide-copy">🔗 Copy link</button><button class="btn" onclick="window.print()">🖨 Print</button></div></div>
      <nav class="guide-toc no-print" aria-label="Guide sections">${toc.map(([id, t]) => `<button class="chip" data-jump="${id}">${t}</button>`).join('')}</nav>
      <div class="callout" style="margin-bottom:16px">${st
        ? `The commands below are filled in for you: GitHub username <strong>${esc(user)}</strong>${repo ? `, group repository <strong>${esc(repoPath)}</strong>` : ''}.`
        : `In the commands below, replace <code>your-username</code> with your GitHub username and <code>leader-username/project-name</code> with your group's repository. Tip: sign in on the <a href="#/">first page</a> as a <strong>Group</strong> and this guide fills them in for you.`}</div>

      <section class="card" id="g-rules"><h2>⭐ Golden rules</h2><ul class="g-rules">
        <li>Always use <strong>your own</strong> GitHub account — never a friend's, a teacher's or the lab's.</li>
        <li>Submit only through <strong>My tasks</strong> in this tracker. Never fork or edit the tracker's own repository on GitHub.</li>
        <li><strong>Every student</strong> submits an individual task every week; <strong>one member</strong> (usually the group leader) also submits the group report. Once it is in, it is locked for the other members.</li>
        <li>Made a mistake? <strong>Edit</strong> your report on GitHub — don't submit a new one.</li>
        <li>Never share your GitHub password or sign-in codes with anyone.</li>
      </ul></section>

      <section class="card section" id="g-setup"><h2>Part A — One-time setup</h2><p class="muted small">At the start of the semester, before week 1.</p><ol class="g-steps">
        ${step('A1', 'Create your GitHub account', `<p>Go to ${ext('https://github.com/signup', 'github.com/signup')}, choose a simple username (for example <code>rajat-patil</code>) and verify your email. Write your username down and give it to your group leader.</p>`)}
        ${step('A2', 'Group leader: create the group repository', `<p>On GitHub click <strong>+</strong> (top right) → <strong>New repository</strong> → type a name (for example <code>smart-attendance</code>) → choose <strong>Public</strong> → tick <strong>Add a README file</strong> → <strong>Create repository</strong>.</p><p class="small muted">It must be <strong>Public</strong> so the tracker can check your commits.</p>`)}
        ${step('A3', 'Group leader: add your team members', '<p>Open the repository → <strong>Settings</strong> → <strong>Collaborators</strong> → <strong>Add people</strong> → type each member\'s GitHub username → <strong>Add</strong>. GitHub emails each member an invitation.</p>')}
        ${step('A4', 'Members: accept the invitation', `<p>Open the invitation email from GitHub, or go to ${invite} while signed in as <strong>yourself</strong> → <strong>Accept invitation</strong>.</p><p class="small muted">“404 – Page not found”? You are signed in to GitHub as someone else. Sign out, sign in with your own account and open the link again.</p>`)}
        ${step('A5', 'Get your group registered', '<p>Each group is registered once — by the project coordinator, or by one member using <em>Register your group</em> on the first page — with the project title, the repository link and every member\'s <strong>roll number and GitHub username</strong>.</p><p class="small muted">To check: on the first page choose <strong>Group</strong>, pick your group and type your username. If it isn\'t accepted, ask the coordinator to correct the registration.</p>')}
        ${step('A6', 'Install Git', `<p>Download Git from ${ext('https://git-scm.com/downloads', 'git-scm.com/downloads')} and install it with the default options. This also installs <strong>Git Bash</strong> — use it for all the commands in this guide.</p><p class="small muted">To open Git Bash in a folder: right-click inside the folder → <em>Show more options</em> → <strong>Open Git Bash here</strong>.</p>`)}
        ${step('A7', 'Copy the project to your computer', `<p>Open Git Bash in the folder where you keep your projects and run:</p>${code(`git clone https://${user}@github.com/${repoPath}.git\ncd ${folder}`)}<p class="small muted">Your username before <code>@github.com</code> makes Git sign in as <strong>you</strong>, even on a shared lab computer. The first time you push, a <em>Connect to GitHub</em> window opens: choose <strong>Sign in with your browser</strong> and authorise.</p>`)}
        ${step('A8', 'Tell Git your name', `<p>Inside the project folder run (with the email of your GitHub account):</p>${code(`git config user.name "${st ? st.member.name : 'Your Name'}"\ngit config user.email "you@example.com"`)}<p class="small muted">Use the same email as your GitHub account, so your commits show your name and picture on GitHub.</p>`)}
      </ol></section>

      <section class="card section" id="g-weekly"><h2>Part B — Every week</h2>
        <p class="muted small">Week 1 starts on ${fmtDate(weekRange(1).start)}; week ${esc(c.totalWeeks)} ends on ${fmtDate(weekRange(c.totalWeeks).end)}. The admin sets each week's dates in <strong>🗓 Week schedule</strong> (otherwise a week runs 7 days). ${grace() ? `A week's reports are due by the end of the week plus ${plural(grace(), 'grace day')}, or on the last day of a week the admin set.` : 'A week\'s reports are due on the last day of the week, unless the admin set another deadline there.'} A group's teacher (or an admin) can set a different deadline for any week in <strong>📅 Deadlines</strong> on their dashboard. Reports after the deadline are marked <strong>Late</strong>.</p>
        <ol class="g-steps">
        ${step('B1', 'Save your work to GitHub (commit and push)', `<p>In Git Bash, inside your project folder:</p>${code('git pull\ngit add .\ngit commit -m "Week 3: login page form validation"\ngit push')}<p class="small muted"><code>git pull</code> first brings in your teammates' latest work. Write a message that says what you did.</p>`)}
        ${step('B2', 'Copy your commit ID', `${code('git log --oneline -5')}<p>The first word of each line (for example <code>4f55ac1</code>) is a <strong>commit ID</strong>. You can also open your repository on GitHub → <strong>Commits</strong> → click the copy button next to your commit. On <em>My tasks</em>, <strong>Load my commits</strong> can fill them in for you.</p>`)}
        ${step('B3', 'Check you are signed in to GitHub as yourself', `<p>Open ${ext('https://github.com', 'github.com')} and look at the picture at the top right. If it is someone else's account: click it → <strong>Sign out</strong>, then sign in with your own.</p><p class="callout warn small">Your report is saved under <strong>whichever GitHub account is signed in</strong> in the browser — not the username you type in the tracker.</p>`)}
        ${step('B4', 'Sign in to the tracker', '<p>On the <a href="#/">first page</a> choose <strong>Group</strong>, select your group number, type your GitHub username → <strong>Enter</strong>. You land on <strong>My tasks</strong>.</p>')}
        ${step('B5', 'Submit your individual task — every student', '<p>On <em>My tasks</em>, choose the week, open the <strong>👤 My individual task</strong> tab, fill in what you did, your module, the commit IDs and hours → <strong>Submit my task on GitHub</strong>. GitHub opens with everything filled in: check it and click <strong>Create</strong>.</p>')}
        ${step('B6', 'Group report — one member', '<p>Once a week for the whole group, by one member (usually the group leader): on <em>My tasks</em>, open the <strong>👥 Group report</strong> tab, fill in the activities completed, the milestone reached (<strong>🎯 Milestones</strong> on <em>My tasks</em> says what each one asks for) and the commit IDs → submit the same way.</p><p>Once it is in, the tab shows <strong>🔒 Locked</strong> for the other members: they can read it but not submit another one for that week. Only the member who submitted it can change it, by editing it (B7).</p>')}
        ${step('B7', 'Check the bot’s reply', '<p>Within about 2 minutes a bot comments on your report: ✅ everything is fine, or ⚠️ with what to fix (for example, a commit ID that was not found).</p><p>To fix something, open your report on GitHub → <strong>•••</strong> (top right of your report) → <strong>Edit</strong> → correct it → <strong>Update comment</strong>. Don\'t submit a new report.</p>')}
        ${step('B8', 'Read your teacher’s review', '<p>Your teacher marks the report <strong>Approved</strong> or <strong>Needs revision</strong> and adds remarks and marks. GitHub emails you. If it needs revision, edit your report as in B7.</p>')}
      </ol></section>

      <section class="card section" id="g-problems"><h2>Part C — Problems and fixes</h2>
        <div class="table-wrap"><table class="data g-table"><thead><tr><th>You see</th><th>What it means</th><th>What to do</th></tr></thead><tbody>
          <tr><td><code>Permission to … denied to <em>someone-else</em></code> (error 403) when you run <code>git push</code></td><td>Git signed in with another person's account, or you haven't accepted the invitation yet.</td>
            <td>Accept the invitation (A4). Then, in your project folder, run:${code(`git remote set-url origin https://${user}@github.com/${repoPath}.git\ngit push`)}Still another person's name? This computer's Git uses a saved GitHub login. Run these two lines once in your project folder, then push again:${code('git config --local credential.https://github.com.helper ""\ngit config --local --add credential.https://github.com.helper manager')}</td></tr>
          <tr><td>The invitation link shows <strong>404 – Page not found</strong></td><td>You are signed in to GitHub with a different account.</td><td>Sign out on github.com, sign in as yourself and open the link again.</td></tr>
          <tr><td><strong>“You need to fork this repository to propose changes”</strong></td><td>You opened the tracker's own repository and tried to edit a file.</td><td>Don't fork it. You never need to change anything there — submit from <em>My tasks</em>.</td></tr>
          <tr><td><em>My tasks</em> shows <strong>Not submitted</strong>, or the bot says you are <strong>not listed</strong> in the group</td><td>The report was created from someone else's GitHub account.</td><td>Ask your teacher to remove it, sign in to GitHub as yourself (B3) and submit again.</td></tr>
          <tr><td>The bot says <strong>Commit not found</strong></td><td>The commit isn't pushed yet, the ID has a typo, or it is from another repository.</td><td>Run <code>git push</code>, check the ID with <code>git log --oneline</code>, then edit your report (B7).</td></tr>
          <tr><td><code>rejected … (fetch first)</code> when you run <code>git push</code></td><td>A teammate pushed before you.</td><td>Run <code>git pull</code>, then <code>git push</code> again.</td></tr>
          <tr><td>Your username isn't accepted on the first page</td><td>It isn't in your group's registration, or it is spelt differently.</td><td>Check the spelling on your GitHub profile and ask the coordinator to correct the registration.</td></tr>
          <tr><td>You submitted the same week twice</td><td>For your individual task the latest one counts; the older one is marked <em>Superseded</em>.</td><td>Nothing to do — or ask your teacher to remove the extra one.</td></tr>
          <tr><td>The <strong>Group report</strong> tab shows <strong>🔒 Locked</strong>, or the bot says the group report is <strong>not counted</strong></td><td>Another member of your group already submitted that week's group report.</td><td>Nothing to submit. If something in it must change, ask that member to edit it. If they can't, ask your teacher to remove it; then the week opens again.</td></tr>
        </tbody></table></div></section>

      <section class="card section" id="g-videos"><h2>Part D — Videos</h2>
        <p class="muted small">Watch the session on CPE progress tracking first. Then, if you are new to Git, watch the beginner course — focus on creating a repository, <code>clone</code>, <code>commit</code>, <code>push</code> and collaborators.</p>
        <div class="table-wrap"><table class="data"><tbody>${GUIDE_VIDEOS.map(([t, ch, meta, url, first]) => `<tr><td>${ext(url, `${esc(t)} ↗`)}${first ? ' <span class="chip ok">Start here</span>' : ''}</td><td>${esc(ch)}</td><td class="muted small">${esc(meta)}</td></tr>`).join('')}</tbody></table></div></section>
      <p class="muted small no-print" style="margin-top:16px">How reports, reviews and marks work: <a href="#/help">Help</a>.</p>`;
  }

  // ------------------------------------------------------ faculty views --
  function facultyStats(f) {
    const groups = groupsOfFaculty(f);
    const ids = new Set(groups.map((g) => g.id));
    const reports = canonical(S.ds.reports).filter((r) => ids.has(r.groupId));
    const mp = marksProgress(groups);
    return {
      groups, students: groups.reduce((a, g) => a + g.members.length, 0),
      awaiting: reports.filter((r) => !r.review).length,
      attention: reports.filter((r) => r.flags.some((x) => FLAG_TEXT[x] && FLAG_TEXT[x][0] === 'bad')).length,
      problems: (S.ds.markIssues || []).filter((x) => ids.has(x.groupId) || String(x.by).toLowerCase() === f.key).length,
      mp,
    };
  }

  function facultyTable() {
    if (!S.idx.faculty.length) return '';
    const unassigned = S.ds.groups.filter((g) => !g.faculty);
    return `<section class="card"><div class="card-head"><h2>Faculty & assessment progress</h2><a class="small" href="#/faculty">Faculty dashboards →</a></div>
      <div class="table-wrap"><table class="data"><thead><tr><th>Faculty</th><th>Groups</th><th class="num">Students</th><th class="num">Awaiting review</th><th class="num">Marks entered</th><th class="num">Marking problems</th></tr></thead><tbody>
      ${S.idx.faculty.map((f) => {
        const s = facultyStats(f);
        return `<tr class="clickable" data-href="${facultyHref(f)}"><td><strong>${esc(f.name)}</strong>${f.placeholder ? ' <span class="chip warn">set GitHub username</span>' : `<div class="muted small">${esc(f.github)}</div>`}</td>
          <td><div class="chips">${s.groups.map((g) => `<span class="gid">${esc(g.id)}</span>`).join('') || '<span class="muted">none registered yet</span>'}</div></td>
          <td class="num">${s.students}</td><td class="num">${s.awaiting}</td>
          <td class="num">${s.mp.need ? `${pct(s.mp.have, s.mp.need)}%` : '—'}<div class="muted small">${s.mp.have}/${s.mp.need}</div></td>
          <td class="num">${s.problems ? `<span class="chip bad">${s.problems}</span>` : '0'}</td></tr>`;
      }).join('')}
      ${unassigned.length ? `<tr><td colspan="6"><span class="chip bad">Not assigned to any faculty</span> ${unassigned.map((g) => `<a class="gid" href="${groupHref(g.id)}">${esc(g.id)}</a>`).join(' ')} <span class="muted small">— add these group numbers to a faculty in config.json</span></td></tr>` : ''}
      </tbody></table></div></section>`;
  }

  function viewFacultyList() {
    return `<div class="page-head"><div><div class="eyebrow">Faculty</div><h1>Faculty dashboards</h1>
      <p>Each faculty assesses the groups assigned to them in <code>config.json</code>. Open your dashboard to review reports and enter the SLA milestone marks. Bookmark it for quick access.</p></div></div>
      <div class="fac-grid">${S.idx.faculty.map((f) => {
        const s = facultyStats(f);
        return `<a class="card fac-card" href="${facultyHref(f)}"><div style="display:flex;gap:10px;align-items:center">${avatar(f.name)}<div><h3 style="margin:0">${esc(f.name)}</h3>
          <div class="muted small ${f.placeholder ? 'placeholder' : ''}">${f.placeholder ? '⚠ GitHub username not set' : esc(f.github)}</div></div></div>
          <div class="chips">${f.groups.map((id) => `<span class="gid" style="${S.idx.groups.has(id) ? '' : 'opacity:.45'}" title="${S.idx.groups.has(id) ? '' : 'Not registered yet'}">${esc(id)}</span>`).join('')}</div>
          <div class="stats"><div><b>${s.students}</b>students</div><div><b>${s.awaiting}</b>awaiting review</div><div><b>${s.mp.need ? pct(s.mp.have, s.mp.need) + '%' : '—'}</b>marks entered</div></div></a>`;
      }).join('') || '<div class="card empty">No faculty configured. Add them to <code>config.json</code>.</div>'}</div>
      ${S.idx.coordinators.length ? `<p class="muted small section">Coordinators (can mark any group): ${S.idx.coordinators.map(esc).join(', ')}</p>` : ''}`;
  }

  function viewFaculty(key) {
    const f = S.idx.facultyByKey.get(String(key).toLowerCase());
    if (!f) return notFound('Faculty not found.');
    const s = facultyStats(f);
    const ids = new Set(s.groups.map((g) => g.id));
    const pending = canonical(S.ds.reports).filter((r) => ids.has(r.groupId) && !r.review).sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
    const problems = (S.ds.markIssues || []).filter((x) => ids.has(x.groupId) || String(x.by).toLowerCase() === f.key);
    // Week picker for "Submissions · week N": every week up to the current one, or the latest week anything was submitted for.
    const subs = canonical(S.ds.reports).filter((r) => ids.has(r.groupId) && r.week >= 1 && r.week <= cfg().totalWeeks);
    const upto = Math.min(cfg().totalWeeks, Math.max(1, S.ds.currentWeek, ...subs.map((r) => r.week)));
    const expected = s.groups.length + s.groups.reduce((a, g) => a + g.members.length, 0);
    const wk = Math.min(upto, S.filters.facWeek || Math.max(1, S.ds.currentWeek));
    const weekOpts = Array.from({ length: upto }, (_, i) => upto - i)
      .map((w) => `<option value="${w}" ${w === wk ? 'selected' : ''}>Week ${w} · ${subs.filter((r) => r.week === w).length} of ${expected} submitted</option>`).join('');
    S.facGroups = s.groups;
    return `<div class="page-head"><div><div class="eyebrow"><a href="#/faculty">Faculty</a> / ${esc(f.name)}</div>
      <h1 style="display:flex;gap:12px;align-items:center">${avatar(f.name)} ${esc(f.name)}</h1>
      <p>${f.placeholder ? '<span class="chip warn">GitHub username not set in config.json — marks from this faculty cannot be accepted yet</span>' : `GitHub <strong>${esc(f.github)}</strong> · `}Assessing ${plural(s.groups.length, 'group')}, ${plural(s.students, 'student')}.</p></div>
      <div class="actions"><button class="btn" id="export-fac-marks">⬇ Marks CSV</button>${marksheetButtons(f.key)}</div></div>
      <section class="kpis" style="grid-template-columns:repeat(4,minmax(0,1fr))">
        <div class="kpi"><div class="label">Groups / students</div><div class="value">${s.groups.length} / ${s.students}</div></div>
        <div class="kpi"><div class="label">Marks entered</div><div class="value">${s.mp.need ? pct(s.mp.have, s.mp.need) + '%' : '—'}</div><div class="sub">${s.mp.have} of ${s.mp.need} student marks so far</div></div>
        <div class="kpi"><div class="label">Submissions awaiting review</div><div class="value">${s.awaiting}</div></div>
        <div class="kpi"><div class="label">Marking problems</div><div class="value">${problems.length}</div><div class="sub">${problems.length ? 'see below' : 'none'}</div></div>
      </section>
      ${pending.length ? `<section class="card" style="border-top:4px solid var(--primary)"><div class="card-head"><h2>📥 Awaiting your review</h2><span class="muted small">${pending.length} · oldest first</span></div>
        <p class="muted small" style="margin-top:-6px">Your to-do list, both kinds together: <span class="chip blue">👥 Group submission</span> the group's weekly report, one per group, sent by one member · <span class="chip">👤 Individual submission</span> one student's own weekly task.</p>
        <div class="table-wrap"><table class="data"><thead><tr><th>Group</th><th>Week</th><th>Type</th><th>Who · what they wrote</th><th>Received</th><th>Checks</th><th></th></tr></thead><tbody>${pending.slice(0, 10).map((r) => { const g = S.idx.groups.get(r.groupId); return `<tr class="clickable" data-href="${reportHref(r)}"><td><span class="gid">${esc(r.groupId)}</span></td><td class="nowrap">Week ${esc(r.week)}</td><td class="nowrap">${kindChip(r)}</td>
          <td><strong>${r.type === 'weekly' ? `Whole group, sent by ${esc(g ? memberName(g, r.author) : r.author)}` : esc(r.studentName || r.author)}</strong><div class="small muted">${esc(subPreview(r, 110))}</div></td><td class="nowrap">${rel(r.createdAt)}</td><td><div class="chips">${verChip(r)}${flagChips(r, ['commit-invalid', 'no-commits'])}</div></td>
          <td class="nowrap">${reviewButton(r)} ${removeButton(r)}</td></tr>`; }).join('')}</tbody></table></div>${pending.length > 10 ? `<p class="small" style="margin:8px 0 0">Showing the 10 oldest. <a href="#/review">See all ${pending.length} on the Review page →</a></p>` : ''}
        <p class="small muted" style="margin:8px 0 0">Click a row to read the submission in full and check its commits.</p></section>` : ''}
      ${problems.length ? `<section class="card"><div class="card-head"><h2>Marking problems</h2><span class="muted small">These marks or deadlines were not recorded — fix the comment on GitHub (edit it) and they will be picked up.</span></div>${markIssuesList(problems)}</section>` : ''}
      ${milestonesCard(s.groups, { mine: !!me() && me().login.toLowerCase() === String(f.github || '').toLowerCase() })}
      <section class="card"><div class="card-head"><h2>Submissions · week <span id="fac-wk">${wk}</span></h2>
        <div class="week-pick"><label for="fac-week" class="small muted"><strong>Week</strong></label><select id="fac-week">${weekOpts}</select></div></div>
        <p class="muted small" style="margin-top:-6px">Everything each of your groups handed in for the chosen week, reviewed or not: first the group's <strong>👥 Group submission</strong>, then each student's <strong>👤 Individual submission</strong>. Click one to read it in full, see its commits and review it.</p>
        <div id="fac-subs">${facultyWeekHtml(s.groups, wk)}</div></section>
      ${s.groups.length ? deadlinesCard(s.groups) : ''}
      ${s.groups.map((g) => `<section class="card"><div class="card-head"><h2>📝 Marks · <a href="${groupHref(g.id)}"><span class="gid">${esc(g.id)}</span></a> ${esc(g.title)}</h2>
          <div class="actions">${canAssessGroup(g) ? enterMarksButton(g, 'btn primary sm') : ''}</div></div>
          <p class="muted small" style="margin-top:-6px"><strong>Not a submission.</strong> This is where you give each student one mark per milestone (SLA factor), out of the marks under its name, after reading the group's and the student's submissions for those weeks. Marking for a milestone opens on its start date. Click a milestone to enter or change its marks. Total out of ${maxTotal()}${scaled() ? `, final scaled to ${finalOutOf()}` : ''}.</p>
          ${marksheet(g.members.map((m) => ({ member: m, group: g })), { editableGroup: canAssessGroup(g) ? g : null })}</section>`).join('') || `<div class="card empty"><h3>No assigned groups have registered yet</h3><p>Assigned group numbers: ${f.groups.map(esc).join(', ') || 'none'}</p></div>`}
      ${!f.placeholder ? `<section class="card"><div class="card-head"><h2>🔔 Email notifications</h2>
        <div class="actions"><a class="btn sm" href="https://github.com/settings/notifications" target="_blank" rel="noopener">Check my GitHub email settings ↗</a>
</div></div>
        <p class="small" style="margin:0 0 6px">You are <strong>@mentioned</strong> automatically on every new submission from your groups, so GitHub emails <strong>${esc(f.github)}</strong> at the address on that GitHub account — no setup needed. Students are emailed when you review their work.</p>
        <p class="small muted" style="margin:0">Not getting emails? In GitHub <em>Settings → Notifications</em>, make sure <em>Email</em> is ticked for “Participating, @mentions and custom”.</p></section>` : ''}`;
  }

  const kindChip = (r) => (r.type === 'weekly' ? '<span class="chip blue">👥 Group submission</span>' : '<span class="chip">👤 Individual submission</span>');

  /** One line of what was written in a submission (activities or tasks completed), for lists. */
  function subPreview(r, n = 160) {
    const t = String(r.activities || '').split('\n').map((x) => x.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim()).filter(Boolean).join(' · ');
    return t.length > n ? `${t.slice(0, n - 1)}…` : t;
  }

  /** What each group handed in for week w: the group report and every member's individual task. */
  function facultyWeekHtml(groups, w) {
    if (!groups.length) return '<p class="muted">No assigned groups have registered yet.</p>';
    const notIn = (g) => (Date.now() > dueMs(w, g.id) ? '<span class="chip bad">Not submitted</span>' : `<span class="chip">Not yet</span> <span class="muted small">due ${fmtDate(dueDate(w, g.id))}</span>`);
    const row = (who, r, g) => `<tr><td>${who}</td>
      <td>${r ? `<a href="${reportHref(r)}">${esc(subPreview(r) || 'Open the submission')}</a>${r.type === 'weekly' && r.milestone && !/^No /i.test(r.milestone) ? `<div class="small muted">Milestone: ${esc(r.milestone)}</div>` : ''}${r.type === 'individual' && (r.contribution || r.hours) ? `<div class="small muted">${[r.contribution ? `Module: ${esc(r.contribution)}` : '', r.hours ? `${esc(r.hours)} h` : ''].filter(Boolean).join(' · ')}</div>` : ''}` : notIn(g)}</td>
      <td class="nowrap">${r ? `${fmtDate(r.createdAt)}${r.late ? ' <span class="chip warn">Late</span>' : ''}` : ''}</td>
      <td>${r ? `<div class="chips">${verChip(r)}${reviewChip(r)}</div>` : ''}</td>
      <td class="nowrap">${r ? reviewButton(r) : ''}</td></tr>`;
    return groups.map((g) => {
      const gr = groupWeekly(g.id).get(w);
      return `<div class="fac-week-group"><h3><a href="${groupHref(g.id)}"><span class="gid">${esc(g.id)}</span> ${esc(g.title)}</a></h3>
        <div class="table-wrap"><table class="data"><thead><tr><th>Who</th><th>What they submitted</th><th>Submitted</th><th>Checks · review</th><th></th></tr></thead><tbody>
        <tr class="subhead"><td colspan="5"><span class="chip blue">👥 Group submission</span> the group's weekly report: one per group, sent by one member for everyone</td></tr>
        ${row(`<strong>Whole group</strong>${gr ? `<div class="small muted">sent by ${esc(memberName(g, gr.author))}</div>` : ''}`, gr, g)}
        <tr class="subhead"><td colspan="5"><span class="chip">👤 Individual submissions</span> each student's own weekly task: one per student</td></tr>
        ${g.members.map((m) => row(`${esc(m.name)}<div class="small muted">${esc(m.roll || m.github || '')}</div>`, studentWeekly(m.github).get(w), g)).join('')}
        </tbody></table></div></div>`;
    }).join('');
  }

  // -------------------------------------------------------- milestones ---
  /**
   * "🎯 Milestones": the SLA milestones students work to — the same list they pick from in the weekly report —
   * with what they should submit for each (config.json milestones[].description), dates and marks.
   * Teachers (groups): how many of the groups reported each one achieved and how many students have its marks.
   * A student (student: { key, group }): the weeks their group reported it achieved and their own mark.
   */
  function milestonesCard(groups, { mine = false, student: stu = null } = {}) {
    const list = milestones();
    if (!list.length) return '';
    const members = groups.flatMap((g) => g.members);
    const cur = list.find((ms) => ms.start && msOpen(ms) && !msOver(ms));
    const whose = mine ? 'Your groups' : 'These groups';
    const stuProgress = (ms) => {
      const wks = [...groupWeekly(stu.group.id).values()].filter((r) => r.milestone === ms.name).map((r) => r.week).sort((a, b) => a - b);
      const mk = studentMarks(stu.key).get(ms.n);
      const rep = wks.length ? `Your group reported it achieved in week ${wks.join(', ')}` : 'Your group has not reported it achieved yet';
      const mark = ms.max ? (mk ? ` · your mark <strong>${fmtNum(mk.value)} / ${ms.max}</strong>` : ' · not marked yet') : '';
      return `<div class="small muted ms-prog">${rep}${mark}</div>`;
    };
    const items = list.map((ms) => {
      const now = !!cur && cur.n === ms.n;
      const state = !msOpen(ms) ? `<span class="chip">Starts ${fmtDate(ms.start)}</span>`
        : now ? '<span class="chip blue">Now</span>'
          : msOver(ms) ? `<span class="chip">Window over${stu ? '' : ' · marks still accepted'}</span>` : '';
      const d = ms.description || [];
      // Without a description teachers just see the dates and marks; the admin is told where to add it.
      const desc = d.length ? (d.length === 1 ? `<p>${esc(d[0])}</p>` : `<ul>${d.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`)
        : role() === 'admin' ? '<p class="muted">Not added yet — click <a href="#" data-edit-milestones>✎ Edit descriptions</a>.</p>' : '';
      const reported = groups.filter((g) => [...groupWeekly(g.id).values()].some((r) => r.milestone === ms.name)).length;
      const marked = members.filter((m) => studentMarks(memberKey(m)).has(ms.n)).length;
      const progress = !msOpen(ms) ? '' : stu ? stuProgress(ms) : groups.length
        ? `<div class="small muted ms-prog">${whose}: <strong>${reported} of ${groups.length}</strong> reported it achieved${ms.max ? ` · marks given to <strong>${marked} of ${members.length}</strong> students` : ''}</div>` : '';
      return `<li class="ms-item${now ? ' now' : ''}"><div class="ms-num">M${ms.n}</div><div class="ms-body">
        <div class="ms-title"><strong>${esc(ms.name)}</strong>${ms.max ? ` <span class="chip">${ms.max} marks</span>` : ''} ${state}</div>
        <div class="small muted">${[ms.start && ms.end ? `${fmtDate(ms.start)} – ${fmtDate(ms.end)}` : '', msWeeks(ms)].filter(Boolean).join(' · ')}</div>
        ${msAssess(ms) ? `<div class="ms-assess${now ? ' now' : ''}">📝 Assessment on <strong>${fmtDate(msAssess(ms))}</strong>${now ? ` <span class="muted">· ${esc(whenText(msAssess(ms)))}</span>` : ''}</div>` : ''}
        ${desc ? `<div class="ms-what"><div class="ms-what-label">${stu ? 'What to submit' : 'What students should submit'}</div>${desc}</div>` : ''}${progress}</div></li>`;
    }).join('');
    return `<section class="card" id="milestones"><div class="card-head"><h2>🎯 Milestones · ${stu ? 'what to submit' : 'what students should submit'}</h2><div class="actions"><span class="muted small">${plural(list.length, 'SLA milestone')}${maxTotal() ? ` · ${maxTotal()} marks in all` : ''}</span>${role() === 'admin' ? '<button class="btn sm" data-edit-milestones>✎ Edit descriptions</button>' : ''}</div></div>
      <p class="muted small" style="margin-top:-6px">${stu
    ? `What your teacher expects for each milestone and when. In each weekly <strong>👥 Group report</strong>, choose the milestone your group achieved that week; ${esc(groupFacultyName(stu.group))} assesses each milestone on its <strong>📝 assessment date</strong> and gives each of you one mark for it (<strong>📝 My marks</strong> below).`
    : 'The same milestones students see, with the same descriptions: they pick the one they achieved in each weekly report, and you assess each milestone on its <strong>📝 assessment date</strong>, giving each student one mark for it in <strong>📝 Marks</strong> below (marking opens on its start date).'}</p>
      <ol class="ms-list">${items}</ol></section>`;
  }

  // --------------------------------------------------------- deadlines ---
  /**
   * "📅 Deadlines": each week's deadline (group report and individual tasks) for a set of groups, and a form
   * to change it — a teacher for their own groups, an admin for any. Saved as "/deadline week N YYYY-MM-DD"
   * comments on the groups' registration issues; the bot applies them (scripts/lib/core.js resolveDeadlines).
   */
  function deadlinesCard(groups, { admin = false } = {}) {
    const editable = groups.filter(canAssessGroup);
    S.dlGroups = editable;
    const cw = Math.max(1, Math.min(S.ds.currentWeek || 1, cfg().totalWeeks));
    const rows = weeks().map((w) => {
      const byDate = new Map();
      for (const g of groups) { const d = customDue(w, g.id); if (d) { if (!byDate.has(d.date)) byDate.set(d.date, []); byDate.get(d.date).push(g.id); } }
      const set = [...byDate.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([d, ids]) => `<div><strong>${fmtDate(d)}</strong> <span class="muted small">${ids.length === groups.length && groups.length > 1 ? 'all groups' : ids.map(esc).join(', ')}</span></div>`).join('');
      return `<tr class="${w === S.ds.currentWeek ? 'cur' : ''}"><td class="nowrap">Week ${w}${w === S.ds.currentWeek ? ' <span class="chip blue">now</span>' : ''}</td><td class="nowrap small">${fmtDate(weekRange(w).start)} – ${fmtDate(weekRange(w).end)}${weekIsSet(w) ? ' <span class="chip blue" title="Dates set by the admin in the week schedule">set</span>' : ''}</td>
        <td class="nowrap">${fmtDate(defaultDue(w))}</td><td>${set || '<span class="muted">— default</span>'}</td></tr>`;
    }).join('');
    const form = editable.length ? `<form id="dl-form" class="dl-form">
        <div class="form-row" style="margin:0">
          <div class="field"><label for="dl-week">Week</label><select id="dl-week">${weeks().map((w) => `<option value="${w}" ${w === cw ? 'selected' : ''}>Week ${w} · ${fmtDate(weekRange(w).start)} – ${fmtDate(weekRange(w).end)}</option>`).join('')}</select></div>
          <div class="field"><label for="dl-date">Deadline — last day to submit</label><input type="date" id="dl-date" required></div>
        </div>
        <div class="field"><label>For groups</label><div class="dl-groups">${editable.map((g) => `<label class="chk" title="${esc(g.title)}"><input type="checkbox" value="${esc(g.id)}" checked> <span class="gid">${esc(g.id)}</span></label>`).join('')}
          ${editable.length > 1 ? '<span class="small"><a href="#" data-dl-all="1">All</a> · <a href="#" data-dl-all="0">None</a></span>' : ''}</div></div>
        <p class="small muted" id="dl-hint" style="margin:0 0 8px"></p>
        <div class="actions"><button type="submit" class="btn primary" id="dl-go">Save deadline</button><button type="button" class="btn" id="dl-reset">Back to default</button></div>
      </form>` : '';
    return `<section class="card" id="deadlines"><div class="card-head"><h2>📅 Deadlines</h2><div class="actions"><span class="muted small">${admin ? `all ${plural(groups.length, 'group')}` : `your ${plural(groups.length, 'group')}`}</span>${role() === 'admin' ? '<button class="btn sm" data-edit-weeks>🗓 Week schedule</button>' : ''}</div></div>
      <p class="muted small" style="margin-top:-6px">The last day to submit each week's <strong>👥 group report</strong> and every student's <strong>👤 individual task</strong>. Students can't change it. By default it is ${grace() ? `the end of the week + ${plural(grace(), 'grace day')}, or the last day of a week whose dates ${role() === 'admin' ? 'you' : 'the admin'} set in the week schedule (marked <span class="chip blue">set</span>)` : `the last day of the week, or the deadline set with it; the weeks' dates come from the week schedule (<span class="chip blue">set</span> by ${role() === 'admin' ? 'you' : 'the admin'})`}; ${admin ? 'as admin you can set it for any group' : 'you can set it for your groups'}. Students see the new deadline on My tasks, and anything submitted after it is marked <strong>Late</strong>.</p>
      ${form}
      <div class="table-wrap" style="margin-top:12px"><table class="data"><thead><tr><th>Week</th><th>Dates</th><th>Default deadline</th><th>Deadline set by teacher / admin</th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
  }

  function wireDeadlines() {
    const groups = S.dlGroups || [];
    const wSel = $('#dl-week');
    const dIn = $('#dl-date');
    const boxes = () => $$('#dl-form .dl-groups input');
    const chosen = () => boxes().filter((i) => i.checked).map((i) => S.idx.groups.get(i.value)).filter(Boolean);
    const hint = () => {
      const w = Number(wSel.value);
      const gs = chosen();
      $('#dl-hint').innerHTML = gs.length
        ? `Week ${w}: default deadline ${fmtDate(defaultDue(w))}. Saved as the comment <code>/deadline week ${w} ${esc(dIn.value || 'YYYY-MM-DD')}</code> on the registration issue of ${gs.map((g) => esc(g.id)).join(', ')}, as <strong>${esc(me().login)}</strong>${me().demo ? ' (demo — not saved)' : ''}. Group members following the issue get a GitHub email; the dashboard updates in about a minute.`
        : 'Choose at least one group.';
    };
    const fill = () => {
      const w = Number(wSel.value);
      const first = chosen()[0] || groups[0];
      dIn.min = weekRange(w).start;
      dIn.value = dueDate(w, first && first.id);
      hint();
    };
    const save = async (date) => {
      const w = Number(wSel.value);
      const gs = chosen();
      if (!gs.length) { toast('Choose at least one group.'); return; }
      if (date !== null) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { dIn.focus(); toast('Choose the deadline date.'); return; }
        if (date < weekRange(w).start) { dIn.focus(); toast(`The deadline can't be before week ${w} starts (${fmtDate(weekRange(w).start)}).`); return; }
      }
      const body = date
        ? `/deadline week ${w} ${date}\nWeek ${w} deadline: ${fmtDate(date)} — for the group report and every member's individual task.`
        : `/deadline week ${w} reset\nWeek ${w} deadline is back to the default: ${fmtDate(defaultDue(w))}.`;
      const go = $('#dl-go');
      go.disabled = true;
      $('#dl-reset').disabled = true;
      let done = 0;
      try {
        for (const g of gs) {
          go.textContent = `Saving ${done + 1} of ${gs.length}…`;
          await postComment(g.issue, body);
          S.pendingDeadlines.set(`${g.id}|${w}`, date);
          done++;
        }
        toast(me().demo ? 'Demo mode — deadline shown locally only.' : `Week ${w} deadline saved for ${plural(done, 'group')} ✓ The dashboard updates in about a minute.`);
        const y = window.scrollY;
        route();
        window.scrollTo(0, y);
        if (!me().demo) watchForUpdate();
      } catch (ex) {
        toast(`${ex.message}${done ? ` (saved for ${done} of ${gs.length} groups)` : ''}`);
        go.disabled = false;
        go.textContent = 'Save deadline';
        $('#dl-reset').disabled = false;
      }
    };
    wSel.onchange = fill;
    dIn.oninput = hint;
    boxes().forEach((i) => { i.onchange = hint; });
    $$('[data-dl-all]').forEach((a) => { a.onclick = (e) => { e.preventDefault(); boxes().forEach((i) => { i.checked = a.dataset.dlAll === '1'; }); hint(); }; });
    $('#dl-form').onsubmit = (e) => { e.preventDefault(); save(dIn.value); };
    $('#dl-reset').onclick = () => save(null);
    fill();
  }

  function wireFacWeek() {
    const sel = $('#fac-week');
    sel.onchange = () => {
      const w = Number(sel.value);
      S.filters.facWeek = w;
      $('#fac-wk').textContent = w;
      $('#fac-subs').innerHTML = facultyWeekHtml(S.facGroups || [], w);
    };
  }

  function markIssuesList(list) {
    return `<div class="table-wrap"><table class="data"><thead><tr><th>Where</th><th>By</th><th>When</th><th>Problem</th></tr></thead><tbody>${list.map((x) => `<tr>
      <td><span class="gid">${esc(x.groupId || '?')}</span> ${safeUrl(x.url) ? `<a href="${esc(x.url)}" target="_blank" rel="noopener">comment on #${esc(x.issue)} ↗</a>` : `#${esc(x.issue)}`}</td>
      <td>${esc(facultyName(x.by))}</td><td class="nowrap">${fmtDate(x.at)}</td><td>${x.problems.map((p) => `<div>⚠ ${esc(p)}</div>`).join('')}</td></tr>`).join('')}</tbody></table></div>`;
  }

  function viewMarks() {
    const f = S.filters.marks || (S.filters.marks = {});
    return `<div class="page-head"><div><div class="eyebrow">Assessment</div><h1>Marksheet</h1>
      <p>SLA marks given by the assessing faculty, one per milestone: ${markMilestones().map((ms) => `${esc(msLabel(ms))} (${ms.max})`).join(' · ')}. Total out of ${maxTotal()}${scaled() ? `, final scaled to ${finalOutOf()}` : ''}. Unmarked milestones count as zero.</p></div>
      <div class="actions"><button class="btn" id="export-marks">⬇ Export marksheet (CSV)</button>${marksheetButtons(myMarksheetKey())}</div></div>
      ${role() === 'admin' ? k6Card() : ''}
      <div class="filters"><input type="search" id="mq" placeholder="Search name, roll no., group…" value="${esc(f.q || '')}" aria-label="Search">
        <select id="mfac" aria-label="Faculty" ${role() === 'admin' ? '' : 'hidden'}><option value="">Faculty: all</option>${S.idx.faculty.map((x) => `<option value="${esc(x.key)}" ${f.fac === x.key ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>
        <select id="mgroup" aria-label="Group"><option value="">Group: all</option>${visibleGroups().map((g) => `<option value="${esc(g.id)}" ${f.group === g.id ? 'selected' : ''}>${esc(g.id)}</option>`).join('')}</select></div>
      ${(S.ds.markIssues || []).length ? `<div class="callout warn" style="margin-bottom:14px">${plural(S.ds.markIssues.length, 'marking comment')} could not be fully recorded. <a href="#/review?tab=marking">Review problems</a></div>` : ''}
      <div class="card" style="padding:8px"><div id="marks-table"></div></div>`;
  }

  function marksRows() {
    const f = S.filters.marks || {};
    const q = (f.q || '').toLowerCase().trim();
    const rows = [];
    for (const g of groupsByFaculty().filter((x) => inScope(x.id))) {
      if (f.group && g.id !== f.group) continue;
      if (role() === 'admin' && f.fac && !(g.faculty && g.faculty.github.toLowerCase() === f.fac)) continue;
      for (const m of g.members) if (!q || [m.name, m.roll, m.github, g.id, g.title].join(' ').toLowerCase().includes(q)) rows.push({ member: m, group: g });
    }
    return rows;
  }
  const renderMarks = () => { $('#marks-table').innerHTML = marksheet(marksRows(), { groupHeaders: true }); };

  function exportMarksCsv(rows, filename) {
    const mss = markMilestones();
    const head = ['Roll no.', 'Student name', 'GitHub', 'Group', 'Project title', 'Assessing faculty', ...mss.map((ms) => `${msLabel(ms)} (/${ms.max})`), `Total (/${maxTotal()})`, ...(scaled() ? [`Final (/${finalOutOf()})`] : []), 'Milestones marked'];
    const lines = rows.map(({ member, group }) => {
      const map = studentMarks(memberKey(member));
      const t = marksTotal(memberKey(member));
      return [member.roll, member.name, member.github, group.id, group.title, groupFacultyName(group), ...mss.map((ms) => (map.has(ms.n) ? map.get(ms.n).value : '')), t.sum, ...(scaled() ? [t.final] : []), t.count];
    });
    downloadCsv([head, ...lines], filename);
  }

  function downloadCsv(table, filename) {
    const cellv = (v) => { let s = String(v ?? ''); if (/^[=+\-@]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
    const csv = table.map((r) => r.map(cellv).join(',')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast(`Exported ${plural(table.length - 1, 'row')}`);
  }

  // ------------------------------------------------------- marks entry --
  function openMarks(groupId, n) {
    const g = S.idx.groups.get(groupId);
    if (!g) return;
    if (!me()) { openSignin(() => openMarks(groupId, n)); return; }
    if (!canAssessGroup(g)) { toast(`Only ${groupFacultyName(g)} or a coordinator can enter marks for ${g.id}.`); return; }
    const open = markMilestones().filter(msOpen);
    if (!open.length) {
      const first = markMilestones()[0];
      toast(first ? `Marking opens on ${fmtDate(first.start)} (${msLabel(first)}).` : 'No milestones with marks are set up in config.json.');
      return;
    }
    const dlg = $('#marks-dialog');
    const sel = $('#marks-ms');
    const pick = open.find((ms) => ms.n === Number(n)) || open.find((ms) => ms.n === suggestMilestone(g)) || open[open.length - 1];
    sel.innerHTML = open.map((ms) => `<option value="${ms.n}" ${ms === pick ? 'selected' : ''}>${esc(msLabel(ms))} · out of ${ms.max} · ${esc(msDates(ms))}${msAssess(ms) ? ` · assessment ${esc(fmtDay(msAssess(ms)))}` : ''}</option>`).join('');
    $('#marks-title').textContent = `Enter marks · ${g.id}`;
    const cur = () => open.find((ms) => ms.n === Number(sel.value));
    const fill = () => {
      const ms = cur();
      $('#marks-sub').textContent = `${g.title} · assessing faculty: ${groupFacultyName(g)} · Milestone ${ms.n}: ${ms.name} · out of ${ms.max}`;
      // The weeks of this milestone that have started, to show how much work each student handed in.
      const wks = ms.from ? weeks().filter((w) => w >= ms.from && w <= Math.min(ms.to, S.ds.currentWeek)) : [];
      const gDone = wks.filter((w) => groupWeekly(g.id).get(w)).length;
      $('#marks-work').innerHTML = wks.length ? `Weeks ${ms.from}–${ms.to}${ms.to > S.ds.currentWeek ? ` (week ${S.ds.currentWeek} so far)` : ''}: group reports <strong>${gDone} of ${wks.length}</strong>. Read the submissions on the <a href="${groupHref(g.id)}" target="_blank">group page</a>.` : '';
      $('#marks-rows').innerHTML = g.members.map((m, i) => {
        const key = memberKey(m);
        const pk = `${key}|${ms.n}`;
        const have = S.pending.has(pk) ? { value: S.pending.get(pk) } : studentMarks(key).get(ms.n);
        const done = wks.filter((w) => studentWeekly(m.github).get(w)).length;
        return `<tr><td>${esc(m.roll || '—')}</td><td><strong>${esc(m.name)}</strong></td>
          <td>${wks.length ? `<span class="chip ${done === wks.length ? 'ok' : done ? 'warn' : 'bad'}">${done} of ${wks.length} weeks</span>` : '<span class="muted">—</span>'}</td>
          <td class="num"><input type="number" min="0" max="${ms.max}" step="0.5" data-i="${i}" value="${have ? fmtNum(have.value) : ''}" aria-label="Marks for ${esc(m.name)}"> <span class="muted">/ ${ms.max}</span></td></tr>`;
      }).join('');
      $$('#marks-rows input').forEach((inp) => inp.addEventListener('input', preview));
      preview();
    };
    const preview = () => {
      const ms = cur();
      const lines = $$('#marks-rows input').filter((inp) => inp.value !== '').map((inp) => {
        const m = g.members[Number(inp.dataset.i)];
        return `${m.roll || m.github}: ${inp.value}`;
      });
      $('#marks-preview').textContent = `/marks milestone ${ms.n}\n${lines.join('\n')}`;
      $('#marks-hint').innerHTML = `Saved as a comment on the group's registration issue (#${esc(g.issue)}) as <strong>${esc(me().login)}</strong>${me().demo ? ' (demo — not saved)' : ''}.${msOver(ms) ? ` The marking window for this milestone ended on ${esc(fmtDate(ms.end))}; late marks are still accepted.` : ''} The bot confirms with 👍 and the marksheet updates in about a minute. To correct marks later, just save them again.`;
    };
    sel.onchange = fill;
    $('#marks-cancel').onclick = () => dlg.close();
    $('#marks-form').onsubmit = async (e) => {
      e.preventDefault();
      const ms = cur();
      const bad = $$('#marks-rows input').find((inp) => inp.value !== '' && !(Number(inp.value) >= 0 && Number(inp.value) <= ms.max));
      if (bad) { bad.focus(); toast(`Marks for ${msLabel(ms)} must be between 0 and ${ms.max}`); return; }
      if (!$$('#marks-rows input').some((inp) => inp.value !== '')) { toast('Enter marks for at least one student'); return; }
      const go = $('#marks-go');
      go.disabled = true;
      go.textContent = 'Saving…';
      try {
        await postComment(g.issue, $('#marks-preview').textContent);
        $$('#marks-rows input').filter((inp) => inp.value !== '').forEach((inp) => S.pending.set(`${memberKey(g.members[Number(inp.dataset.i)])}|${ms.n}`, Number(inp.value)));
        dlg.close();
        toast(me().demo ? 'Demo mode — marks shown locally only.' : 'Marks saved ✓ The marksheet refreshes automatically in about a minute.');
        const y = window.scrollY;
        route();
        window.scrollTo(0, y);
        watchForUpdate();
      } catch (ex) { toast(ex.message); } finally { go.disabled = false; go.textContent = 'Save marks'; }
    };
    fill();
    dlg.showModal();
  }

  // ------------------------------------------------------------ reports --
  const printHref = (q) => `print.html?${q}${DEMO ? '&demo' : ''}`;
  const pdfFiles = () => (S.ds.pdfReports && S.ds.pdfReports.files) || [];
  const pdfFor = (pred) => pdfFiles().find(pred) || null;
  function reportButtons({ pdf, print, label = 'report' }) {
    return `${pdf && safeUrl(pdf.url) ? `<a class="btn" href="${esc(pdf.url)}" title="${S.ds.pdfReports.final ? 'Final' : 'Provisional'} PDF generated ${fmtDateTime(S.ds.pdfReports.generatedAt)}">📄 PDF ${label}</a>` : ''}<a class="btn" href="${print}" target="_blank" rel="noopener">🖨 Print ${label}</a>`;
  }

  /** Marksheet buttons: a faculty member's own marksheet, or the department-wide one for admins. */
  function marksheetButtons(facKey) {
    if (facKey) return reportButtons({ pdf: pdfFor((f) => f.kind === 'faculty-marksheet' && f.faculty === facKey), print: printHref('marksheet=1&faculty=' + encodeURIComponent(facKey)), label: 'marksheet' });
    return reportButtons({ pdf: pdfFor((f) => f.name === 'consolidated-marksheet.pdf'), print: printHref('marksheet=1'), label: 'marksheet' });
  }
  const myMarksheetKey = () => (role() === 'faculty' && me() ? me().login.toLowerCase() : null);

  // ------------------------------------------------------------- K-6 ---
  /** Format K-6 (MSBTE SLA sheet): one sheet for the whole class, admin only. */
  function k6Buttons() {
    return `${reportButtons({ pdf: pdfFor((f) => f.kind === 'k6'), print: printHref('k6=1'), label: 'K-6' })}<button class="btn" data-k6x title="Excel file in the K-6 layout">⬇ K-6 Excel</button><button class="btn" data-upload-students>⬆ Upload student list</button>`;
  }
  function k6Note() {
    const c = cfg();
    const sh = window.K6 ? window.K6.sheet(S.ds) : { rows: [], final: false, status: '' };
    const sl = S.ds.studentList;
    const order = sh.final ? 'sorted by <strong>exam seat no.</strong>' : 'sorted by roll no. (by exam seat no. once final)';
    const when = sh.final ? '<strong>Final.</strong>'
      : `<strong>${esc(sh.status)}.</strong> It becomes final when week ${c.totalWeeks} has closed (${fmtDate(dueDate(c.totalWeeks))}) and every student has an enrolment and exam seat no.`;
    const chip = (n, text, list) => (n ? ` <span class="chip warn" title="${esc(list.join(', '))}">${plural(n, 'student')} ${text}</span>` : '');
    const list = sl ? `Student list: ${plural(sl.rows, 'student')} uploaded.${chip((sl.unmatched || []).length, 'not in any group', sl.unmatched || [])}${chip((sl.notListed || []).length, 'registered but not in the list', (sl.notListed || []).map((x) => `${x.roll || x.name} (${x.group})`))}${chip((sl.incomplete || []).length, 'without enrolment / seat no.', sl.incomplete || [])}`
      : '<span class="chip warn">No student list uploaded yet</span> — enrolment and seat numbers are blank, and the registered group members are listed.';
    return `${plural(sh.rows.length, 'student')} in one sheet, ${order}: ✓ and week for each SLA activity the student's group reported, and the final marks out of ${finalOutOf()}. ${when}<br>${list}`;
  }
  const k6Card = () => `<section class="card" style="margin-bottom:14px"><div class="card-head"><h2>📋 Format K-6 (SLA) — whole class</h2><div class="actions">${k6Buttons()}</div></div>
    <p class="small muted" style="margin:0">${k6Note()}</p></section>`;
  function downloadK6() {
    if (!window.K6) { toast('Could not build the K-6 file — reload the page and try again.'); return; }
    const sh = window.K6.sheet(S.ds);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([window.K6.xlsx(S.ds)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    a.download = `K-6-${String(cfg().academicYear || '').replace(/[^0-9A-Za-z-]+/g, '')}${sh.final ? '' : '-provisional'}.xlsx`.replace('K-6--', 'K-6-');
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast(sh.final ? 'Final K-6 downloaded' : 'K-6 downloaded — provisional');
  }

  /** Admin uploads the class list (Excel or CSV); it is saved in the tracker repository as students.csv. */
  function openStudentsUpload() {
    if (role() !== 'admin') { toast('Only the admin can upload the student list.'); return; }
    const dlg = $('#students-dialog');
    const file = $('#students-file');
    const check = $('#students-check');
    const go = $('#students-go');
    let list = null;
    file.value = '';
    check.innerHTML = '';
    go.disabled = true;
    file.onchange = async () => {
      list = null;
      go.disabled = true;
      const f = file.files[0];
      if (!f) { check.innerHTML = ''; return; }
      check.innerHTML = '<p class="muted small">Reading…</p>';
      try {
        const rows = /\.xlsx$/i.test(f.name) ? await window.K6.readXlsxRows(new Uint8Array(await f.arrayBuffer()))
          : /\.xls$/i.test(f.name) ? (() => { throw new Error('Old .xls files cannot be read — in Excel use File → Save As → Excel Workbook (.xlsx) or CSV.'); })()
          : window.K6.csvRows(await f.text());
        list = window.K6.parseStudentRows(rows);
        if (!list.length) throw new Error('No students found. The file needs a heading row with Roll no (and Name, Enrolment no, Exam seat no), then one student per row.');
        check.innerHTML = studentsCheck(list);
        go.disabled = false;
      } catch (ex) { list = null; check.innerHTML = `<div class="callout warn">${esc(ex.message)}</div>`; }
    };
    $('#students-cancel').onclick = () => dlg.close();
    $('#students-form').onsubmit = async (e) => {
      e.preventDefault();
      if (!list) return;
      go.disabled = true;
      go.textContent = 'Saving…';
      try {
        if (me().demo) {
          S.ds.studentList = window.K6.applyStudentList(S.ds.groups, list);
          toast('Demo mode — the list is used on this page only, nothing is saved.');
        } else {
          await saveRepoFile('students.csv', window.K6.toCsv(list), `Update the K-6 student list (${plural(list.length, 'student')})`);
          toast('Student list saved ✓ The K-6 updates in about 2 minutes.');
          watchForUpdate();
        }
        dlg.close();
        const y = window.scrollY;
        route();
        window.scrollTo(0, y);
      } catch (ex) { toast(ex.message); } finally { go.disabled = false; go.textContent = 'Save list'; }
    };
    dlg.showModal();
  }
  function studentsCheck(list) {
    const r = window.K6.matchStudents(S.ds.groups, list);
    const both = list.filter((x) => x.enrolment && x.seat).length;
    const warn = (n, text, items) => (n ? `<li>⚠ <strong>${plural(n, 'student')}</strong> ${text}: ${items.slice(0, 12).map(esc).join(', ')}${items.length > 12 ? ' …' : ''}</li>` : '');
    const problems = [
      warn(r.unmatched.length, 'in the list but not in any registered group (on the K-6 with no activities and 0 marks)', r.unmatched),
      warn(r.notListed.length, 'registered in a group but not in the list (left out of the K-6)', r.notListed.map((x) => `${x.roll || x.name} (${x.group})`)),
      warn(r.incomplete.length, 'without enrolment or exam seat no.', r.incomplete),
      r.duplicates.length ? `<li>⚠ Roll no. listed twice: ${r.duplicates.map(esc).join(', ')}</li>` : '',
    ].join('');
    return `<div class="callout ${problems ? 'warn' : ''}"><strong>${plural(list.length, 'student')}</strong> read · ${r.matched} matched to registered students · ${both} with enrolment and seat no.</div>
      ${problems ? `<ul class="small" style="margin:4px 0 0;padding-left:18px">${problems}</ul>` : '<p class="small" style="margin:4px 0 0">✓ Every student matched and has both numbers.</p>'}
      <div class="table-wrap" style="max-height:240px;overflow:auto;margin-top:6px"><table class="data"><thead><tr><th>Roll no</th><th>Name</th><th>Enrolment no</th><th>Exam seat no</th><th>Group</th></tr></thead><tbody>
      ${r.entries.map((e) => `<tr><td>${esc(e.roll)}</td><td>${esc(e.name)}</td><td>${esc(e.enrolment) || '<span class="chip warn">missing</span>'}</td><td>${esc(e.seat) || '<span class="chip warn">missing</span>'}</td><td>${e.group ? `<span class="gid">${esc(e.group)}</span>` : '<span class="chip warn">none</span>'}</td></tr>`).join('')}
      </tbody></table></div>`;
  }
  /**
   * Admin sets the week-by-week schedule: each week's first and last day, for every group. A week whose dates
   * are set is due on its last day, unless its deadline is changed too; the following weeks follow on automatically. Saved in config.json as
   * "weekSchedule" (web/schedule.js has the rule).
   */
  function openWeekEditor() {
    if (role() !== 'admin') { toast('Only the admin can change the week schedule.'); return; }
    if (!window.ConfigEdit || !window.Schedule) { toast('Please reload the page and try again.'); return; }
    const dlg = $('#wk-dialog');
    const go = $('#wk-go');
    const c = cfg();
    const original = window.Schedule.weeks(c).filter((x) => x.set).map((x) => ({ week: x.week, start: x.start, end: x.end, ...(x.due !== x.end ? { due: x.due } : {}) }));
    const set = new Map(original.map(({ week, ...v }) => [week, v]));
    // "due" is kept only when it differs from the week's last day.
    const list = () => [...set.entries()].sort(([a], [b]) => a - b).map(([week, v]) => ({ week, start: v.start, end: v.end, ...(v.due && v.due !== v.end ? { due: v.due } : {}) }));
    $('#wk-table').innerHTML = `<thead><tr><th>Week</th><th>First day</th><th>Last day</th><th>Deadline</th><th></th></tr></thead><tbody>${weeks().map((w) => `<tr data-w="${w}">
        <td class="nowrap"><strong>Week ${w}</strong>${w === S.ds.currentWeek ? ' <span class="chip blue">now</span>' : ''}</td>
        <td><input type="date" class="wk-from" aria-label="Week ${w} first day"></td><td><input type="date" class="wk-to" aria-label="Week ${w} last day"></td>
        <td class="nowrap small"><input type="date" class="wk-by" aria-label="Week ${w} deadline"> <span class="muted wk-due"></span></td><td class="nowrap wk-state"></td></tr>`).join('')}</tbody>`;
    const refresh = () => {
      const all = window.Schedule.weeks({ ...c, weekSchedule: list() });
      for (const tr of $$('#wk-table tbody tr')) {
        const w = Number(tr.dataset.w);
        const x = all[w - 1];
        const mine = set.get(w);
        const from = tr.querySelector('.wk-from');
        const to = tr.querySelector('.wk-to');
        if (document.activeElement !== from) from.value = mine ? mine.start || '' : x.start || '';
        if (document.activeElement !== to) to.value = mine ? mine.end || '' : x.end || '';
        const by = tr.querySelector('.wk-by');
        if (document.activeElement !== by) by.value = (mine ? mine.due || mine.end : x.due) || '';
        tr.classList.toggle('wk-set', !!mine);
        const extra = x.due && x.end ? Math.round((Date.parse(x.due) - Date.parse(x.end)) / DAY) : 0;
        tr.querySelector('.wk-due').textContent = !x.due ? '' : extra === 0 ? 'last day' : `${extra > 0 ? '+' : '−'}${plural(Math.abs(extra), 'day')}`;
        tr.querySelector('.wk-state').innerHTML = mine ? '<span class="chip blue">set</span> <button type="button" class="btn sm" data-wk-auto title="Back to automatic dates">↺</button>' : '<span class="muted small">auto</span>';
      }
      const problems = window.Schedule.validate(c, list());
      $('#wk-problems').innerHTML = problems.length ? `<div class="callout warn small">${problems.map((p) => `<div>⚠ ${esc(p)}</div>`).join('')}</div>` : '';
      go.disabled = problems.length > 0;
    };
    $('#wk-table').onchange = (e) => {
      const tr = e.target.closest('tr[data-w]');
      if (!tr) return;
      const w = Number(tr.dataset.w);
      const end = tr.querySelector('.wk-to').value;
      // The deadline follows the last day until it is changed itself.
      const due = e.target.classList.contains('wk-by') ? e.target.value : (set.get(w) || {}).due;
      set.set(w, { start: tr.querySelector('.wk-from').value, end, ...(due && due !== end ? { due } : {}) });
      refresh();
    };
    $('#wk-table').onclick = (e) => {
      const b = e.target.closest('[data-wk-auto]');
      if (!b) return;
      set.delete(Number(b.closest('tr[data-w]').dataset.w));
      refresh();
    };
    $('#wk-cancel').onclick = () => dlg.close();
    $('#wk-form').onsubmit = async (e) => {
      e.preventDefault();
      const next = list();
      if (window.Schedule.validate(c, next).length) return;
      if (JSON.stringify(next) === JSON.stringify(original)) { dlg.close(); toast('No changes.'); return; }
      const changed = [...new Set([...next, ...original].map((x) => x.week))].filter((w) => JSON.stringify(next.find((x) => x.week === w)) !== JSON.stringify(original.find((x) => x.week === w))).sort((a, b) => a - b);
      go.disabled = true;
      go.textContent = 'Saving…';
      try {
        if (!me().demo) await saveRepoFile('config.json', (cur) => window.ConfigEdit.setWeekSchedule(cur, next), `Update the week schedule (week ${changed.join(', ')})`);
        // Show it right away; the next data.json (after the sync) has the same weeks and re-checks lateness.
        c.weekSchedule = next;
        S.schedVer = (S.schedVer || 0) + 1;
        S.ds.weeks = window.Schedule.weeks(c);
        S.ds.currentWeek = window.Schedule.current(c);
        toast(me().demo ? 'Demo mode — shown on this page only, nothing is saved.' : 'Week schedule saved ✓ Everyone sees it in about 3 minutes.');
        if (!me().demo) watchForUpdate();
        dlg.close();
        const y = window.scrollY;
        route();
        window.scrollTo(0, y);
      } catch (ex) { toast(ex.message); } finally { go.textContent = 'Save schedule'; go.disabled = false; }
    };
    refresh();
    dlg.showModal();
  }

  /** Admin edits what students should submit for each milestone; saved in config.json (milestones[].description). */
  function openMilestoneEditor() {
    if (role() !== 'admin') { toast('Only the admin can edit the milestone descriptions.'); return; }
    if (!window.ConfigEdit) { toast('Please reload the page and try again.'); return; }
    const dlg = $('#ms-dialog');
    const go = $('#ms-go');
    const list = milestones();
    $('#ms-fields').innerHTML = list.map((ms) => `<div class="field" style="margin:0">
        <label for="ms-d-${ms.n}">M${ms.n} · ${esc(ms.name)} <span class="muted" style="font-weight:500">${[ms.max ? `${ms.max} marks` : '', ms.start && ms.end ? `${fmtDate(ms.start)} – ${fmtDate(ms.end)}` : ''].filter(Boolean).join(' · ')}</span></label>
        <textarea id="ms-d-${ms.n}" rows="4" placeholder="One point per line">${esc((ms.description || []).join('\n'))}</textarea></div>`).join('');
    $('#ms-cancel').onclick = () => dlg.close();
    $('#ms-form').onsubmit = async (e) => {
      e.preventDefault();
      const next = list.map((ms) => ({ name: ms.name, description: window.ConfigEdit.descriptionLines($(`#ms-d-${ms.n}`).value) }));
      const changed = next.filter((x, i) => JSON.stringify(x.description) !== JSON.stringify(list[i].description || []));
      if (!changed.length) { dlg.close(); toast('No changes.'); return; }
      go.disabled = true;
      go.textContent = 'Saving…';
      try {
        if (!me().demo) {
          await saveRepoFile('config.json', (cur) => window.ConfigEdit.setMilestoneDescriptions(cur, next),
            `Update the milestone descriptions (${changed.map((x) => `M${list[next.indexOf(x)].n}`).join(', ')})`);
        }
        // Show them right away; the next data.json (after the sync) carries the same text.
        const apply = (arr) => (arr || []).forEach((ms, i) => { if (ms && typeof ms === 'object' && next[i]) ms.description = next[i].description; });
        apply(S.ds.milestones);
        apply(cfg().milestones);
        toast(me().demo ? 'Demo mode — shown on this page only, nothing is saved.' : 'Milestone descriptions saved ✓ Teachers and students see them in about 3 minutes.');
        if (!me().demo) watchForUpdate();
        dlg.close();
        const y = window.scrollY;
        route();
        window.scrollTo(0, y);
      } catch (ex) { toast(ex.message); } finally { go.disabled = false; go.textContent = 'Save descriptions'; }
    };
    dlg.showModal();
  }

  /**
   * Creates or replaces a file in the tracker repository with the admin's sign-in key.
   * text may be a function: it gets the file's current text and returns the new text.
   */
  async function saveRepoFile(path, text, message) {
    const u = me();
    if (!u) throw new Error('Please sign in first.');
    const url = `https://api.github.com/repos/${S.ds.repo}/contents/${path}`;
    const headers = { Authorization: `Bearer ${u.token}`, Accept: 'application/vnd.github+json' };
    const expired = () => { auth.clear(); S.user = null; renderUserBox(); return new Error('Your sign-in key has expired or was deleted. Please sign in again.'); };
    const cur = await fetch(`${url}?ref=main&t=${Date.now()}`, { headers, cache: 'no-store' });
    if (cur.status === 401) throw expired();
    let sha;
    if (typeof text === 'function') {
      if (!cur.ok) throw new Error(`Could not read ${path} from GitHub (${cur.status}).`);
      const j = await cur.json();
      sha = j.sha;
      const raw = atob(String(j.content || '').replace(/\s/g, ''));
      text = text(new TextDecoder().decode(Uint8Array.from(raw, (c) => c.charCodeAt(0))));
    } else sha = cur.ok ? (await cur.json()).sha : undefined;
    let bin = '';
    for (const b of new TextEncoder().encode(text)) bin += String.fromCharCode(b);
    const res = await fetch(url, { method: 'PUT', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ message, content: btoa(bin), sha, branch: 'main' }) });
    if (res.status === 401) throw expired();
    if (res.status === 403 || res.status === 404) throw new Error('GitHub refused to save the file. The admin sign-in key needs the public_repo permission and write access to the tracker repository.');
    if (res.status === 409 || res.status === 422) throw new Error('The file was changed on GitHub at the same time — please upload again.');
    if (!res.ok) throw new Error(`GitHub returned an error (${res.status}).`);
    return res.json();
  }

  function viewReports() {
    const pr = S.ds.pdfReports;
    const inScopeG = (g) => inScope(g.id);
    const c = cfg();
    const finalDue = fmtDate(dueDate(c.totalWeeks));
    const status = !pr
      ? `<div class="callout warn">No PDF files have been generated yet. They are created automatically every night (00:00 IST). Meanwhile, use <strong>🖨 Print</strong> and choose <em>Save as PDF</em>.</div>`
      : `<div class="callout ${pr.final ? '' : 'warn'}"><strong>${pr.final ? 'Final reports' : (pr.week ? `Provisional reports — up to week ${esc(pr.week)}` : 'Provisional reports — semester not started yet')}</strong> · generated ${fmtDateTime(pr.generatedAt)}.
          ${pr.final ? 'The semester is complete; these are the end-of-semester reports.' : `Reports are regenerated every night. The <strong>final</strong> reports are produced automatically after week ${c.totalWeeks} closes (${finalDue}).`}
          ${role() === 'admin' ? `<a href="${esc(pr.releaseUrl)}" target="_blank" rel="noopener">All files on GitHub ↗</a>` : ''}</div>`;
    const pdfLink = (f) => (f && safeUrl(f.url) ? `<a href="${esc(f.url)}">📄 PDF</a> <span class="muted small">${Math.round(f.size / 1024)} KB</span>` : '<span class="muted">—</span>');
    const facSheet = (f) => [`Marksheet — ${esc(f.name)}`, pdfFor((x) => x.kind === 'faculty-marksheet' && x.faculty === f.key), printHref('marksheet=1&faculty=' + encodeURIComponent(f.key))];
    const combined = role() === 'admin' ? [
      ['All groups — complete progress reports', pdfFor((f) => f.name === 'all-groups-progress-reports.pdf'), printHref('all=groups')],
      ['Consolidated marksheet (all students)', pdfFor((f) => f.name === 'consolidated-marksheet.pdf'), printHref('marksheet=1')],
      ['Format K-6 (SLA) — whole class', pdfFor((f) => f.kind === 'k6'), printHref('k6=1'), true],
      ['All students — individual progress reports', null, printHref('all=students')],
      ...S.idx.faculty.filter((f) => groupsOfFaculty(f).length).map(facSheet),
    ] : role() === 'faculty' && myFaculty() ? [facSheet(myFaculty())] : [];
    return `<div class="page-head"><div><div class="eyebrow">End of semester</div><h1>Progress reports</h1>
      <p>Complete progress reports of every group and student in the department format — weekly activities, milestones, Git commit IDs, faculty remarks, marks and signature blocks.</p></div>
      ${me() && isCoordinator() && !DEMO ? `<div class="actions"><a class="btn" href="${esc(S.ds.repoUrl)}/actions/workflows/sync-and-deploy.yml" target="_blank" rel="noopener" title="Open the workflow and click 'Run workflow'">⟳ Regenerate PDFs now ↗</a></div>` : ''}</div>
      ${status}
      <section class="card section" ${combined.length ? '' : 'hidden'}><div class="card-head"><h2>${role() === 'admin' ? 'Combined reports' : 'My marksheet'}</h2></div><div class="table-wrap"><table class="data"><tbody>
        ${combined.map(([t, f, p, k6]) => `<tr><td><strong>${t}</strong></td><td>${pdfLink(f)}</td><td><a href="${p}" target="_blank" rel="noopener">🖨 Print view</a></td><td>${k6 ? '<a href="#" data-k6x>⬇ Excel</a>' : ''}</td></tr>`).join('')}
      </tbody></table></div></section>
      <section class="card"><div class="card-head"><h2>Group reports</h2><span class="muted small">Each includes the weekly group report, every member's individual progress, the marks table and milestones.</span></div>
        <div class="table-wrap"><table class="data"><thead><tr><th>Group</th><th>Project</th><th>Faculty</th><th>PDF</th><th>Print</th></tr></thead><tbody>
        ${groupsByFaculty().filter(inScopeG).map((g) => `<tr><td><a class="gid" href="${groupHref(g.id)}">${esc(g.id)}</a></td><td>${esc(g.title)}</td><td>${esc(groupFacultyName(g))}</td>
          <td>${pdfLink(pdfFor((f) => f.kind === 'group' && f.group === g.id))}</td><td><a href="${printHref('group=' + encodeURIComponent(g.id))}" target="_blank" rel="noopener">🖨 Print view</a></td></tr>`).join('') || '<tr><td colspan="5" class="muted">No groups registered yet.</td></tr>'}
        </tbody></table></div></section>
      <section class="card"><div class="card-head"><h2>Student reports</h2></div>
        <div class="table-wrap"><table class="data"><thead><tr><th>Roll no.</th><th>Student</th><th>Group</th><th>PDF</th><th>Print</th></tr></thead><tbody>
        ${groupsByFaculty().filter(inScopeG).flatMap((g) => g.members.map((m) => `<tr><td>${esc(m.roll || '—')}</td><td>${esc(m.name)}</td><td><span class="gid">${esc(g.id)}</span></td>
          <td>${pdfLink(pdfFor((f) => f.kind === 'student' && f.student === memberKey(m)))}</td><td><a href="${printHref('student=' + encodeURIComponent(memberKey(m)))}" target="_blank" rel="noopener">🖨 Print view</a></td></tr>`)).join('') || '<tr><td colspan="5" class="muted">No students yet.</td></tr>'}
        </tbody></table></div></section>`;
  }

  // -------------------------------------------------------------- login --
  function viewLogin() {
    const c = cfg();
    const groups = S.ds.groups;
    return `<section class="login-hero"><div class="eyebrow">${esc(c.institute)}</div>
        <h1>${esc(c.courseName)} Progress Tracker</h1>
        <p>Semester ${esc(c.semester)} · Academic Year ${esc(c.academicYear)} · ${fmtDate(c.semesterStart)} – ${fmtDate(c.semesterEnd || weekRange(c.totalWeeks).end)}</p></section>
      <div class="login-grid">
        <section class="card login-card"><div class="login-ico" aria-hidden="true">🛡️</div><h2>Admin</h2>
          <p class="muted">Project coordinator / Head of Department — faculty and group allocation, all reports, marksheets and PDFs.</p>
          <button class="btn primary" data-signin="admin">Admin sign in</button>
          <p class="small muted">Sign in with your GitHub account.</p></section>
        <section class="card login-card"><div class="login-ico" aria-hidden="true">👩‍🏫</div><h2>Faculty</h2>
          <p class="muted">Review the weekly submissions of your assigned groups — approve, request revision, add remarks and marks.</p>
          <button class="btn primary" data-signin="faculty">Faculty sign in</button>
          <p class="small muted">Sign in with your GitHub account.</p></section>
        <section class="card login-card group"><div class="login-ico" aria-hidden="true">🧑‍🤝‍🧑</div><h2>Group</h2>
          <p class="muted">Students: submit this week's task with your GitHub username.</p>
          <form id="group-login" class="login-form" autocomplete="on">
            <label for="gl-group">Group number</label>
            <select id="gl-group" required><option value="">— Select your group —</option>${groups.map((g) => `<option value="${esc(g.id)}">${esc(g.id)} — ${esc(g.title.length > 42 ? g.title.slice(0, 41) + '…' : g.title)}</option>`).join('')}</select>
            <label for="gl-user">Your GitHub username</label>
            <input id="gl-user" required autocomplete="username" autocapitalize="off" spellcheck="false" placeholder="${DEMO ? 'e.g. aarav-patel-1' : 'e.g. aaravpatel'}">
            <label class="check"><input type="checkbox" id="gl-remember"> Remember me on this device</label>
            <p class="small" id="gl-error" style="color:var(--critical-text)" hidden></p>
            <button class="btn primary" type="submit">Enter</button>
          </form>
          ${groups.length ? '' : '<p class="callout warn small">No groups are registered yet. One member of each group registers it first.</p>'}
          <p class="small muted">New group? <a href="${esc(newIssueUrl('1-group-registration.yml'))}" target="_blank" rel="noopener">Register your group on GitHub ↗</a></p>
          <p class="small"><a href="#/guide">📗 New to GitHub? Read the student guide</a></p></section>
      </div>
      <p class="muted small" style="text-align:center;margin-top:20px"><a href="#/guide">Student guide</a> · <a href="#/help">How it works</a>${DEMO ? '' : ' · <a href="?demo#/">Try the demo with sample data</a>'}</p>`;
  }

  function wireLogin() {
    const form = $('#group-login');
    if (!form) return;
    if (DEMO) $('#gl-group').addEventListener('change', (e) => {
      const g = S.idx.groups.get(e.target.value);
      if (g && g.members[0]) $('#gl-user').placeholder = `e.g. ${g.members[0].github}`;
    });
    form.onsubmit = (e) => {
      e.preventDefault();
      const err = $('#gl-error');
      err.hidden = true;
      const g = S.idx.groups.get($('#gl-group').value);
      const raw = $('#gl-user').value.trim().replace(/^@/, '').replace(/^https?:\/\/(www\.)?github\.com\//i, '').replace(/\/.*$/, '');
      const fail = (html) => { err.innerHTML = html; err.hidden = false; };
      if (!g) return fail('Please select your group.');
      if (!/^[A-Za-z0-9-]{1,39}$/.test(raw)) return fail('Enter your GitHub username (letters, numbers and hyphens).');
      const m = g.members.find((x) => x.github && x.github.toLowerCase() === raw.toLowerCase());
      if (!m) {
        return fail(`<strong>${esc(raw)}</strong> is not listed as a member of ${esc(g.id)}. Check the spelling, or ask your group to add your GitHub username by editing the ${safeUrl(g.url) ? `<a href="${esc(g.url)}" target="_blank" rel="noopener">group registration</a>` : 'group registration'}.`);
      }
      auth.clear();
      S.user = null;
      S.studentSession = { groupId: g.id, github: m.github };
      stuStore.save(S.studentSession, $('#gl-remember').checked);
      renderUserBox();
      toast(`Welcome, ${m.name.split(' ')[0]}!`);
      location.hash = '#/me';
    };
  }

  // ---------------------------------------------------------- my tasks --
  const myWeekDefault = () => Math.max(1, Math.min(S.ds.currentWeek || 1, cfg().totalWeeks));

  const memberName = (g, login) => { const x = g.members.find((y) => y.github && y.github.toLowerCase() === String(login).toLowerCase()); return x ? x.name : String(login); };

  /** My tasks: one week picker, then two separate tabs — the student's own individual task and the group report. */
  function viewMe(sub) {
    const st = student();
    const { group: g, member: m } = st;
    const c = cfg();
    const myLogin = m.github.toLowerCase();
    const mine = studentWeekly(m.github);
    const grp = groupWeekly(g.id);
    const pd = pastDueWeeks(g.id);
    const t = marksTotal(st.key);
    const reviewed = [...mine.values()];
    const approved = reviewed.filter((r) => r.review && r.review.status === 'approved').length;
    // Revisions this student must make: their own tasks, and group reports they submitted (only the submitter can edit one).
    const revise = [...reviewed, ...[...grp.values()].filter((r) => r.author.toLowerCase() === myLogin)]
      .filter((r) => r.review && r.review.status === 'revise').sort((a, b) => a.week - b.week);
    const missing = pd.filter((w) => !mine.get(w));
    const gMissing = pd.filter((w) => !grp.get(w));
    const cw = myWeekDefault();
    const lastWeek = Math.max(cw, ...mine.keys(), ...grp.keys());
    const weekOpts = weeks().filter((w) => w <= Math.max(cw, 1)).reverse();
    const groupTab = sub === 'group';
    const red = (s) => `<span style="color:var(--critical-text)">${s}</span>`;
    return `<div class="page-head"><div><div class="eyebrow">My tasks</div><h1>Welcome, ${esc(m.name)}</h1>
        <p><a href="${groupHref(g.id)}"><span class="gid">${esc(g.id)}</span> ${esc(g.title)}</a> · Roll no. ${esc(m.roll || '—')} · GitHub <strong>${esc(m.github)}</strong> · Teacher: ${esc(groupFacultyName(g))}</p></div>
        <div class="actions"><a class="btn" href="#/guide">📗 Student guide</a>${reportButtons({ pdf: pdfFor((f) => f.kind === 'student' && f.student === st.key), print: printHref('student=' + encodeURIComponent(st.key)), label: 'my report' })}</div></div>
      <section class="kpis" style="grid-template-columns:repeat(4,minmax(0,1fr))">
        <div class="kpi"><div class="label">${S.ds.currentWeek ? 'Current week' : 'Semester starts'}</div><div class="value">${S.ds.currentWeek ? `Week ${S.ds.currentWeek}` : fmtDate(c.semesterStart)}</div><div class="sub">${S.ds.currentWeek ? `due ${fmtDate(dueDate(S.ds.currentWeek, g.id))}${customDue(S.ds.currentWeek, g.id) ? ' · set by your teacher' : ''}` : `${c.totalWeeks} weeks`}</div></div>
        <div class="kpi"><div class="label">My individual tasks</div><div class="value">${mine.size}</div><div class="sub">${missing.length ? red(`${missing.length} missing`) : 'none missing'} · ${approved} approved</div></div>
        <div class="kpi"><div class="label">Group reports</div><div class="value">${grp.size}</div><div class="sub">${gMissing.length ? red(`${gMissing.length} missing`) : 'none missing'}</div></div>
        <div class="kpi"><div class="label">My marks</div><div class="value">${fmtNum(t.final)}<span class="muted" style="font-size:1rem;font-weight:500"> / ${finalOutOf()}</span></div><div class="sub">${t.count} of ${markMilestones().length} milestones marked</div></div>
      </section>
      ${revise.length ? `<div class="callout warn" style="margin-bottom:16px"><strong>Your teacher asked for a revision:</strong>${revise.map((r) => `<div style="margin-top:6px">Week ${esc(r.week)} ${r.type === 'weekly' ? 'group report' : 'task'} — ${esc((r.remarks.slice(-1)[0] || {}).text || 'see remarks')} ${safeUrl(r.url) ? `· <a href="${esc(r.url)}" target="_blank" rel="noopener">Edit on GitHub ↗</a>` : ''}</div>`).join('')}<div class="small muted" style="margin-top:6px">Open the issue, click <em>⋯ → Edit</em>, update it and save. Your teacher reviews it again.</div></div>` : ''}
      <div class="card me-weekbar no-print"><div class="week-pick"><label for="me-week"><strong>Week</strong></label><select id="me-week">${weekOpts.map((w) => `<option value="${w}" ${w === cw ? 'selected' : ''}>Week ${w} · ${fmtDate(weekRange(w).start)} – ${fmtDate(weekRange(w).end)}${mine.get(w) ? ' · task ✓' : ''}${grp.get(w) ? ' · group ✓' : ''}</option>`).join('')}</select></div>
        <span class="muted small">Your individual task and the group report are two separate submissions. Choose the week, then open each tab.</span></div>
      <div class="tabs no-print" role="tablist">
        <button type="button" role="tab" data-tab="indiv" class="${groupTab ? '' : 'active'}">👤 My individual task <span class="count" id="tab-indiv-st"></span></button>
        <button type="button" role="tab" data-tab="group" class="${groupTab ? 'active' : ''}">👥 Group report <span class="count" id="tab-group-st"></span></button>
      </div>
      <div class="tab-panel" data-panel="indiv" ${groupTab ? 'hidden' : ''}>
        <section class="card"><div class="card-head"><h2>My individual task · week <span class="me-wk"></span></h2><span class="muted small">Every member submits their own, from their own GitHub account</span></div><div id="task-area"></div></section>
        <section class="card"><div class="card-head"><h2>My individual tasks</h2>${legend()}</div>
          ${weekStrip(mine, m.name, g.id)}
          <div class="table-wrap" style="margin-top:12px"><table class="data"><thead><tr><th>Week</th><th>Submitted</th><th>Review</th><th>Teacher remarks</th></tr></thead><tbody>
          ${weeks().filter((w) => w <= lastWeek).reverse().map((w) => {
            const r = mine.get(w);
            return `<tr ${r ? `class="clickable" data-href="${reportHref(r)}"` : ''}><td>Week ${w}</td>
              <td>${r ? `${fmtDate(r.createdAt)}${r.late ? ' <span class="chip warn">Late</span>' : ''}` : (Date.now() > dueMs(w, g.id) ? '<span class="chip bad">Not submitted</span>' : '<span class="muted">Due ' + fmtDate(dueDate(w, g.id)) + '</span>')}</td>
              <td>${r ? reviewChip(r) : '—'}</td><td class="small">${r && r.remarks.length ? esc(r.remarks.slice(-1)[0].text || '') : '—'}</td></tr>`;
          }).join('')}</tbody></table></div></section>
      </div>
      <div class="tab-panel" data-panel="group" ${groupTab ? '' : 'hidden'}>
        <section class="card"><div class="card-head"><h2>Group report · week <span class="me-wk"></span></h2><span class="muted small">One per group per week, by one member. Once it is in, it is locked for the others.</span></div><div id="group-area"></div></section>
        <section class="card"><div class="card-head"><h2>Members' individual tasks · week <span class="me-wk"></span></h2></div><div id="team-area"></div></section>
        <section class="card"><div class="card-head"><h2>Our group reports</h2></div>
          <div class="table-wrap"><table class="data"><thead><tr><th>Week</th><th>Submitted by</th><th>Submitted</th><th>Milestone</th><th>Review</th><th>Teacher remarks</th></tr></thead><tbody>
          ${weeks().filter((w) => w <= lastWeek).reverse().map((w) => {
            const r = grp.get(w);
            return `<tr ${r ? `class="clickable" data-href="${reportHref(r)}"` : ''}><td>Week ${w}</td>
              <td>${r ? `${esc(memberName(g, r.author))}${r.author.toLowerCase() === myLogin ? ' <span class="muted small">(you)</span>' : ''}` : '—'}</td>
              <td>${r ? `${fmtDate(r.createdAt)}${r.late ? ' <span class="chip warn">Late</span>' : ''}` : (Date.now() > dueMs(w, g.id) ? '<span class="chip bad">Not submitted</span>' : '<span class="muted">Due ' + fmtDate(dueDate(w, g.id)) + '</span>')}</td>
              <td class="small">${r && r.milestone && !/^No /i.test(r.milestone) ? esc(r.milestone) : '—'}</td>
              <td>${r ? reviewChip(r) : '—'}</td><td class="small">${r && r.remarks.length ? esc(r.remarks.slice(-1)[0].text || '') : '—'}</td></tr>`;
          }).join('')}</tbody></table></div></section>
      </div>
      ${milestonesCard([g], { student: st })}
      ${myMarksCard(st.key, g)}`;
  }

  /** The student's SLA marks: one row per milestone with its marking window and the mark so far. */
  function myMarksCard(key, g) {
    const map = studentMarks(key);
    const t = marksTotal(key);
    return `<section class="card"><div class="card-head"><h2>📝 My marks (SLA)</h2><span class="muted small">Given by ${esc(groupFacultyName(g))}, one mark per milestone</span></div>
      <div class="table-wrap"><table class="data"><thead><tr><th>#</th><th>Milestone (SLA factor)</th><th>Schedule</th><th>Assessment</th><th class="num">Marks</th></tr></thead><tbody>
      ${markMilestones().map((ms) => {
        const mk = map.get(ms.n);
        const state = mk ? `<strong>${fmtNum(mk.value)}</strong> / ${ms.max}` : msOver(ms) ? `<span class="muted">not marked yet · </span>/ ${ms.max}` : msOpen(ms) ? `<span class="chip blue">marking now</span> / ${ms.max}` : `<span class="muted">— / ${ms.max}</span>`;
        return `<tr><td>M${ms.n}</td><td>${esc(ms.name)}</td><td class="nowrap">${esc(msDates(ms))}${msWeeks(ms) ? ` <span class="muted small">· ${esc(msWeeks(ms))}</span>` : ''}</td><td class="nowrap">${msAssess(ms) ? fmtDate(msAssess(ms)) : '—'}</td><td class="num nowrap">${state}</td></tr>`;
      }).join('')}
      <tr class="subhead"><td></td><td><strong>Total</strong></td><td></td><td></td><td class="num"><strong>${fmtNum(t.final)}</strong> / ${finalOutOf()}</td></tr></tbody></table></div></section>`;
  }

  /** Group report of the selected week, submitted by another member: read-only for this student. */
  function groupLockedBox(r, g, w) {
    const who = memberName(g, r.author);
    return `<div class="status-box"><div class="chips"><span class="chip">🔒 Locked</span>${reviewChip(r)}${r.late ? '<span class="chip warn">Submitted late</span>' : '<span class="chip ok">On time</span>'}${verChip(r)}</div>
      <div class="small">The week ${w} group report was submitted by <strong>${esc(who)}</strong> (${esc(r.author)}) on <strong>${fmtDateTime(r.createdAt)}</strong>. It counts for the whole group, so the other members can't submit another one for this week.</div>
      ${r.remarks.length ? remarksHtml(r.remarks) : '<p class="muted small" style="margin:0">No teacher remarks yet.</p>'}
      <p class="small muted" style="margin:0">Only ${esc(who)} can change it, by editing it on GitHub. If something in it is wrong, ask them.</p>
      <div class="actions"><a class="btn sm" href="${reportHref(r)}">View</a></div></div>`;
  }

  /** A group report found on GitHub that the dashboard has not picked up yet (the bot takes a few minutes). */
  function liveLockBox(issue, g, w, own) {
    const who = memberName(g, issue.user.login);
    return `<div class="status-box"><div class="chips">${own ? '<span class="chip ok">✓ Already submitted</span>' : '<span class="chip">🔒 Locked</span>'}<span class="chip">Waiting for the automatic check</span></div>
      <div class="small">${own ? 'You' : `<strong>${esc(who)}</strong> (${esc(issue.user.login)})`} submitted the week ${w} group report on <strong>${fmtDateTime(issue.created_at)}</strong> as issue #${esc(issue.number)}. It appears here within a few minutes.</div>
      <p class="small muted" style="margin:0">${own ? 'To change it, edit that issue on GitHub. Don\'t submit a second one.' : `It counts for the whole group, so you can't submit another one for this week. If something must change, ask ${esc(who)} to edit it on GitHub.`}</p>
      ${safeUrl(issue.html_url) ? `<div class="actions"><a class="btn sm" href="${esc(issue.html_url)}" target="_blank" rel="noopener">Open on GitHub ↗</a></div>` : ''}</div>`;
  }

  function submissionStatus(r, label) {
    const g = S.idx.groups.get(r.groupId);
    return `<div class="status-box"><div class="chips">${reviewChip(r)}${r.late ? '<span class="chip warn">Submitted late</span>' : '<span class="chip ok">On time</span>'}${verChip(r)}</div>
      <div class="small">${esc(label)} submitted on <strong>${fmtDateTime(r.createdAt)}</strong> by <strong>${esc(r.author)}</strong>.</div>
      ${r.remarks.length ? remarksHtml(r.remarks) : '<p class="muted small" style="margin:0">No teacher remarks yet.</p>'}
      <div class="actions"><a class="btn sm" href="${reportHref(r)}">View</a>${safeUrl(r.url) ? `<a class="btn sm" href="${esc(r.url)}" target="_blank" rel="noopener">Open / edit on GitHub ↗</a>` : ''}</div>
      ${r.review && r.review.status === 'revise' ? '<p class="small" style="margin:0;color:var(--critical-text)">Revision requested — open it on GitHub, click <em>⋯ → Edit</em>, update and save.</p>' : ''}
      ${g && r.type === 'weekly' ? '<p class="small muted" style="margin:0">Only the member who submitted the group report can edit it on GitHub.</p>' : ''}</div>`;
  }

  function commitPicker(prefix, g, w, author) {
    const ok = g.repo && g.repo.fullName;
    return `<div class="actions" style="margin-top:6px"><button type="button" class="btn sm" id="${prefix}-load" ${ok ? '' : 'disabled'}>⟳ Load ${author ? 'my' : 'group'} commits for week ${w}</button>
      <span class="small muted">${ok ? `from ${esc(g.repo.fullName)}` : 'No valid repository in the group registration'}</span></div><div id="${prefix}-list"></div>`;
  }

  async function loadCommits(prefix, g, w, author) {
    const list = $(`#${prefix}-list`);
    const r = weekRange(w);
    const until = `${defaultDue(w)}T23:59:59Z`;
    list.innerHTML = '<p class="small muted">Loading commits…</p>';
    try {
      const url = `https://api.github.com/repos/${g.repo.fullName}/commits?since=${r.start}T00:00:00Z&until=${until}&per_page=50${author ? `&author=${encodeURIComponent(author)}` : ''}`;
      const res = await fetch(url, { headers: { Accept: 'application/vnd.github+json' } });
      if (res.status === 404) throw new Error('Repository not found or private — type your commit IDs instead.');
      if (res.status === 403 || res.status === 429) throw new Error('GitHub limit reached for now — type your commit IDs instead.');
      if (!res.ok) throw new Error(`GitHub returned ${res.status} — type your commit IDs instead.`);
      const commits = await res.json();
      if (!commits.length) { list.innerHTML = `<p class="small muted">No commits ${author ? 'linked to your GitHub account ' : ''}found in week ${w}. ${author ? 'Commits made with an email that is not on your GitHub account are not matched — type the IDs instead.' : ''}</p>`; return; }
      list.innerHTML = `<div class="commit-pick">${commits.map((cm) => `<label><input type="checkbox" value="${esc(cm.sha.slice(0, 7))}"><code>${esc(cm.sha.slice(0, 7))}</code><span>${esc(String(cm.commit.message).split('\n')[0].slice(0, 80))}</span><span class="muted small">${fmtDate(cm.commit.author && cm.commit.author.date)}</span></label>`).join('')}</div>`;
      const ta = $(`#${prefix}-commits`);
      $$('input[type=checkbox]', list).forEach((cb) => cb.addEventListener('change', () => {
        const ids = new Set(ta.value.split(/[\s,]+/).filter(Boolean));
        if (cb.checked) ids.add(cb.value); else ids.delete(cb.value);
        ta.value = [...ids].join('\n');
      }));
    } catch (e) {
      list.innerHTML = `<p class="small" style="color:var(--critical-text)">${esc(e.message)}</p>`;
    }
  }

  /** Opens GitHub's pre-filled form, in `tab` if one was opened already during the click. */
  function openPrefilled(url, what, tab) {
    if (url.length > 7500) { if (tab) tab.close(); toast('The text is too long for one link — shorten it a little.'); return false; }
    if (tab) { tab.opener = null; tab.location.href = url; } else window.open(url, '_blank', 'noopener');
    toast(`GitHub opened in a new tab — check you are signed in there, then click Create to submit your ${what}.`);
    watchForUpdate();
    return true;
  }

  /** Answer to one question of a GitHub issue form ("### Label", blank line, answer). */
  function formValue(body, label) {
    const text = String(body || '').replace(/\r\n/g, '\n');
    const at = text.toLowerCase().indexOf(`### ${label.toLowerCase()}\n`);
    if (at < 0) return '';
    const rest = text.slice(at + label.length + 5);
    const end = rest.search(/^###[ \t]/m);
    return (end < 0 ? rest : rest.slice(0, end)).trim();
  }
  const normGroupId = (v) => { const d = String(v || '').match(/\d+/); return d ? 'G' + String(parseInt(d[0], 10)).padStart(2, '0') : String(v || '').trim().toUpperCase(); };

  /**
   * The bot needs a few minutes to pick up a new submission, so just before a student opens GitHub for a group report,
   * look there for a report of the same group and week by a member that the dashboard does not show yet.
   * Returns the earliest such issue, or null (also when GitHub can't be asked; the bot still enforces the lock).
   */
  async function liveGroupReport(g, w) {
    if (DEMO) return null;
    try {
      const res = await fetch(`https://api.github.com/repos/${S.ds.repo}/issues?labels=weekly-report&state=all&sort=created&direction=desc&per_page=50`, { headers: { Accept: 'application/vnd.github+json' } });
      if (!res.ok) return null;
      const members = new Set(g.members.map((x) => String(x.github || '').toLowerCase()).filter(Boolean));
      if (g.author) members.add(String(g.author).toLowerCase());
      const skip = ['excluded', 'invalid', 'spam'];
      return (await res.json())
        .filter((i) => !i.pull_request && i.state_reason !== 'not_planned' && !(i.labels || []).some((l) => skip.includes(l.name)))
        .filter((i) => i.user && members.has(String(i.user.login).toLowerCase()))
        .filter((i) => normGroupId(formValue(i.body, 'Group number')) === g.id && Number((formValue(i.body, 'Week number').match(/\d+/) || [])[0]) === w)
        .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))[0] || null;
    } catch { return null; }
  }

  function wireMe() {
    const st = student();
    if (!st) return;
    const { group: g, member: m } = st;
    const myLogin = m.github.toLowerCase();
    const wSel = $('#me-week');
    // Keep the open tab in the address, so a refresh (or the update after submitting) stays on it.
    $$('[data-tab]').forEach((b) => b.addEventListener('click', () => history.replaceState(null, '', b.dataset.tab === 'group' ? '#/me/group' : '#/me')));
    const render = () => {
      const w = Number(wSel.value);
      $$('.me-wk').forEach((e) => { e.textContent = w; });
      const mine = studentWeekly(m.github).get(w);
      $('#tab-indiv-st').textContent = mine ? '✓ submitted' : 'to do';
      $('#task-area').innerHTML = mine ? submissionStatus(mine, `Your week ${w} task was`) : `<form id="tf" class="task-form">
          <div class="form-row" style="margin:0">
            <div class="field"><label for="tf-date">Report date</label><input type="date" id="tf-date" value="${today()}"></div>
            <div class="field"><label for="tf-module">Module / contribution area</label><input id="tf-module" placeholder="Front-end, Back-end, ML model, Testing…"></div>
            <div class="field"><label for="tf-hours">Hours spent</label><input id="tf-hours" type="number" min="0" step="0.5" placeholder="8"></div>
          </div>
          <div class="field"><label for="tf-tasks">Tasks completed this week *</label><textarea id="tf-tasks" rows="4" required placeholder="- Built the attendance report screen&#10;- Wrote unit tests for the API"></textarea></div>
          <div class="field"><label for="tf-commits">Git commit IDs *</label><textarea id="tf-commits" rows="3" required placeholder="a1b2c3d (one per line)"></textarea>${commitPicker('tf', g, w, m.github)}</div>
          <div class="actions"><button class="btn primary" type="submit">Submit my task on GitHub ↗</button></div>
          <p class="small muted" style="margin:0">GitHub opens with everything filled in. Make sure you are signed in to GitHub as <strong>${esc(m.github)}</strong>, then click <em>Create</em>. Your submission appears here within a few minutes and your teacher is notified.</p>
        </form>`;
      const gr = groupWeekly(g.id).get(w);
      const grMine = !!gr && gr.author.toLowerCase() === myLogin;
      $('#tab-group-st').textContent = !gr ? 'to do' : grMine ? '✓ submitted by you' : `🔒 by ${memberName(g, gr.author)}`;
      $('#group-area').innerHTML = gr ? (grMine ? submissionStatus(gr, `Your week ${w} group report was`) : groupLockedBox(gr, g, w)) : `<form id="gf" class="task-form">
          <div class="field"><label for="gf-acts">Activities completed by the group *</label><textarea id="gf-acts" rows="4" required placeholder="- Designed the database schema&#10;- Integrated login with the API"></textarea></div>
          <div class="form-row" style="margin:0">
            <div class="field"><label for="gf-ms">Milestone achieved</label><select id="gf-ms"><option value="">No new milestone this week</option>${milestones().map((ms) => `<option>${esc(milestoneOption(ms))}</option>`).join('')}</select></div>
            <div class="field"><label for="gf-details">Milestone details / evidence</label><input id="gf-details" placeholder="Link to SRS document, demo video…"></div>
          </div>
          <div class="field"><label for="gf-commits">Git commit IDs (group repository) *</label><textarea id="gf-commits" rows="3" required placeholder="a1b2c3d (one per line)"></textarea>${commitPicker('gf', g, w, null)}</div>
          <div class="actions"><button class="btn primary" type="submit" id="gf-go">Submit group report on GitHub ↗</button></div>
          <p class="small muted" style="margin:0">Only <strong>one member</strong> submits it (usually the group leader). Agree in your group who does it this week: once it is in, it is <strong>locked for the others</strong> and only that member can edit it. On GitHub, choose the same <strong>milestone</strong> in the dropdown, tick the declaration and click <em>Create</em>.</p>
        </form>`;
      $('#team-area').innerHTML = `<div class="table-wrap"><table class="data"><thead><tr><th>Member</th><th>Week ${w} task</th><th>Review</th></tr></thead><tbody>${g.members.map((x) => {
        const r = studentWeekly(x.github).get(w);
        return `<tr><td>${avatar(x.name, 'sm')} ${esc(x.name)}${x === m ? ' <span class="muted small">(you)</span>' : ''}</td><td>${r ? `<span class="chip ok">Submitted ${fmtDate(r.createdAt)}</span>` : '<span class="chip">Not yet</span>'}</td><td>${r ? reviewChip(r) : '—'}</td></tr>`;
      }).join('')}</tbody></table></div>`;

      const tf = $('#tf');
      if (tf) {
        const lb = $('#tf-load');
        if (lb) lb.onclick = () => loadCommits('tf', g, w, m.github);
        tf.onsubmit = (e) => {
          e.preventDefault();
          if (!$('#tf-tasks').value.trim()) { $('#tf-tasks').focus(); return; }
          if (!$('#tf-commits').value.trim()) { $('#tf-commits').focus(); toast('Add at least one Git commit ID.'); return; }
          openPrefilled(newIssueUrl('3-individual-report.yml', {
            group: g.id, name: m.name, roll: m.roll, week: w, date: $('#tf-date').value, tasks: $('#tf-tasks').value.trim(),
            module: $('#tf-module').value.trim(), commits: $('#tf-commits').value.trim(), hours: $('#tf-hours').value,
          }, `[Individual] ${g.id} · Week ${w} · ${m.name}`), 'task');
        };
      }
      const gf = $('#gf');
      if (gf) {
        const lb = $('#gf-load');
        if (lb) lb.onclick = () => loadCommits('gf', g, w, null);
        gf.onsubmit = async (e) => {
          e.preventDefault();
          if (!$('#gf-acts').value.trim()) { $('#gf-acts').focus(); return; }
          if (!$('#gf-commits').value.trim()) { $('#gf-commits').focus(); toast('Add at least one Git commit ID.'); return; }
          const url = newIssueUrl('2-weekly-report.yml', {
            group: g.id, week: w, date: today(), activities: $('#gf-acts').value.trim(), milestone: $('#gf-ms').value,
            milestone_details: $('#gf-details').value.trim(), commits: $('#gf-commits').value.trim(),
          }, `[Weekly] ${g.id} · Week ${w}`);
          // Open the tab during the click (so pop-up blockers allow it), then check GitHub before filling it in.
          const tab = DEMO ? null : window.open('about:blank', '_blank');
          const go = $('#gf-go');
          go.disabled = true;
          go.textContent = 'Checking GitHub…';
          const found = await liveGroupReport(g, w);
          go.disabled = false;
          go.textContent = 'Submit group report on GitHub ↗';
          if (found) {
            if (tab) tab.close();
            const own = String(found.user.login).toLowerCase() === myLogin;
            $('#group-area').innerHTML = liveLockBox(found, g, w, own);
            $('#tab-group-st').textContent = own ? '✓ submitted by you' : `🔒 by ${memberName(g, found.user.login)}`;
            return;
          }
          openPrefilled(url, 'group report', tab);
        };
      }
    };
    wSel.onchange = render;
    render();
  }

  function adminPanel() {
    const c = cfg();
    const placeholders = S.idx.faculty.filter((f) => f.placeholder);
    const unassigned = S.ds.groups.filter((g) => !g.faculty);
    const repo = S.ds.repoUrl;
    return `<section class="card" style="border-top:4px solid var(--primary)"><div class="card-head"><h2>Admin</h2><span class="muted small">Signed in as ${esc(me().login)}</span></div>
      <div class="info-grid" style="margin-top:0">
        <div><span>Semester</span>${fmtDate(c.semesterStart)} – ${fmtDate(c.semesterEnd || weekRange(c.totalWeeks).end)} · ${c.totalWeeks} weeks</div>
        <div><span>Deadlines</span>${grace() ? `end of each week + ${plural(grace(), 'grace day')}` : 'last day of each week'}${(sched() || []).some((x) => x.set) ? ` · ${plural(sched().filter((x) => x.set).length, 'week')} scheduled by you${grace() ? ' (due on the last day)' : ''}` : ''}${(sched() || []).filter((x) => x.set && x.due !== x.end).map((x) => ` · week ${x.week} due ${fmtDate(x.due)}`).join('')}</div>
        <div><span>Marks</span>${markMilestones().length} SLA milestones · total out of ${maxTotal()}${scaled() ? `, final scaled to ${finalOutOf()}` : ''}</div>
        <div><span>Faculty</span>${S.idx.faculty.length}${placeholders.length ? ` <span class="chip warn">${placeholders.length} without GitHub username</span>` : ''}</div>
        <div><span>Groups</span>${S.ds.groups.length} registered${unassigned.length ? ` <span class="chip bad">${unassigned.length} not assigned</span>` : ''}</div>
        <div><span>Admins</span>${S.idx.coordinators.map(esc).join(', ') || '—'}</div>
        <div><span>K-6 student list</span>${S.ds.studentList ? `${plural(S.ds.studentList.rows, 'student')} · ${S.ds.studentList.rows - (S.ds.studentList.incomplete || []).length} with enrolment & seat no.` : 'not uploaded yet'}</div>
      </div>
      <div class="admin-links" style="margin-top:14px">
        <a class="btn sm" href="${esc(repo)}/edit/main/config.json" target="_blank" rel="noopener">✎ Edit faculty, groups & semester (config.json) ↗</a>
        <a class="btn sm" href="${esc(repo)}/actions/workflows/sync-and-deploy.yml" target="_blank" rel="noopener">⟳ Run sync / regenerate PDFs ↗</a>
        <a class="btn sm" href="${esc(repo)}/issues" target="_blank" rel="noopener">All submissions on GitHub ↗</a>
        <a class="btn sm" href="#/faculty">Faculty dashboards</a><a class="btn sm" href="#/reports">PDF reports</a>
        <a class="btn sm" href="${esc(repo)}#starting-a-new-batch-next-academic-year" target="_blank" rel="noopener">📘 New batch checklist ↗</a>
        <a class="btn sm" href="#/guide">📗 Student guide (share with students)</a>
        <button class="btn sm" data-upload-students>⬆ Upload student list for K-6</button>
        <button class="btn sm" data-edit-milestones>🎯 Milestone descriptions</button>
        <button class="btn sm" data-edit-weeks>🗓 Week schedule</button>
      </div></section>
      ${k6Card()}`;
  }

  function notFound(msg = 'Page not found.') {
    return `<div class="card empty"><h3>${msg}</h3><p><a href="#/">Back to overview</a></p></div>`;
  }

  // ------------------------------------------------------------ export ---
  function exportCsv(reports, filename) {
    const cols = [
      ['Report type', (r) => (r.type === 'weekly' ? 'Weekly (group)' : 'Individual')], ['Group', (r) => r.groupId], ['Project title', (r) => r.groupTitle || ''],
      ['Week', (r) => r.week], ['Report date', (r) => r.date || r.rawDate], ['Submitted at', (r) => r.createdAt], ['Submitted by (GitHub)', (r) => r.author],
      ['Student name', (r) => r.studentName || ''], ['Roll no.', (r) => r.roll || ''], ['Milestone achieved', (r) => r.milestone || ''],
      ['Activities / tasks completed', (r) => r.activities], ['Git commit IDs', (r) => r.commits.map((c) => c.sha).join(' ')],
      ['Commit verification', (r) => r.verification], ['Timeliness', (r) => (r.late ? 'Late' : 'On time')], ['Hours', (r) => r.hours ?? ''],
      ['Flags', (r) => r.flags.join(', ')], ['Faculty remarks', (r) => seeRemarks(r.remarks).map((m) => `${facultyName(m.by)} (${m.at.slice(0, 10)}): ${m.text}`).join(' || ')],
      ['GitHub issue', (r) => r.url || ''],
    ];
    const cellv = (v) => { let s = String(v ?? ''); if (/^[=+\-@]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
    const csv = [cols.map((c) => cellv(c[0])).join(','), ...reports.map((r) => cols.map((c) => cellv(c[1](r))).join(','))].join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast(`Exported ${plural(reports.length, 'report')}`);
  }

  // ------------------------------------------------------------ remarks --
  /** Teacher review: decision (approve / needs revision) and remark. Marks are given per milestone (openMarks), never here. */
  function openRemark(issue) {
    const r = S.idx.byIssue.get(Number(issue));
    if (!r) return;
    if (!me()) { openSignin(() => openRemark(issue)); return; }
    const g = S.idx.groups.get(r.groupId);
    const assess = canAssessGroup(g);
    const indiv = r.type === 'individual';
    const dlg = $('#remark-dialog');
    $('#remark-title').textContent = assess ? (indiv ? 'Review individual task' : 'Review group report') : 'Add remark';
    $('#remark-target').textContent = `${r.groupId} · Week ${r.week} · ${indiv ? 'Individual task — ' + (r.studentName || r.author) : 'Weekly group report'} (#${r.issue})`;
    $('#review-decision').hidden = !assess;
    $$('#review-decision input').forEach((i) => { i.checked = i.value === (r.review ? '' : 'approved'); });
    if (r.review) $$('#review-decision input').find((i) => i.value === '').checked = true;
    $('#remark-text').value = '';
    const decision = () => (assess ? ($$('#review-decision input').find((i) => i.checked) || {}).value || '' : '');
    const body = () => {
      const lines = [];
      const d = decision();
      if (d) lines.push(d === 'approved' ? '/approve' : '/revise');
      const t = $('#remark-text').value.trim();
      if (t) lines.push(`/remark ${t}`);
      return lines.join('\n');
    };
    const preview = () => { $('#remark-preview').textContent = body() || '(nothing to save yet)'; };
    preview();
    $('#remark-hint').textContent = `Saved as a comment on the GitHub issue as ${me().login}${me().demo ? ' (demo — not saved)' : ''}. The student is notified by GitHub.`;
    $('#remark-text').oninput = preview;
    $$('#review-decision input').forEach((i) => { i.onchange = preview; });
    $('#remark-cancel').onclick = () => dlg.close();
    $('#remark-form').onsubmit = async (e) => {
      e.preventDefault();
      const d = decision();
      const text = $('#remark-text').value.trim();
      if (d === 'revise' && !text) { $('#remark-text').focus(); toast('Please tell the student what to revise.'); return; }
      if (!body()) { $('#remark-text').focus(); toast('Choose a decision or write a remark.'); return; }
      const go = $('#remark-go');
      go.disabled = true;
      go.textContent = 'Saving…';
      try {
        await postComment(r.issue, body());
        dlg.close();
        toast(me() && me().demo ? 'Demo mode — review not saved.' : 'Review saved ✓ The dashboard updates in about a minute.');
        watchForUpdate();
      } catch (ex) { toast(ex.message); } finally { go.disabled = false; go.textContent = 'Save review'; }
    };
    dlg.showModal();
    (assess ? $('#review-decision input') : $('#remark-text')).focus();
  }

  // ------------------------------------------------------------ remove ---
  /** Admin, or the group's assessing teacher, may remove a submission. Mirrors core.canAssess. */
  const canRemove = (r) => !!me() && canAssessGroup(S.idx.groups.get(r.groupId));
  const removeButton = (r) => (canRemove(r) ? `<button class="btn sm danger" data-remove="${esc(r.issue)}" title="Remove this submission">🗑 Remove</button>` : '');

  function openRemove(issue) {
    const r = S.idx.byIssue.get(Number(issue));
    if (!r) return;
    if (!me()) { openSignin(() => openRemove(issue)); return; }
    if (!canRemove(r)) { toast(`Only ${groupFacultyName(S.idx.groups.get(r.groupId))} or an admin can remove this submission.`); return; }
    const dlg = $('#remove-dialog');
    const ta = $('#remove-reason');
    $('#remove-target').textContent = `${r.groupId} · Week ${r.week} · ${r.type === 'weekly' ? 'Weekly group report' : 'Individual task — ' + (r.studentName || r.author)} · submitted by ${r.author} on ${fmtDate(r.createdAt)} (#${r.issue})`;
    ta.value = '';
    $$('#remove-quick [data-reason]').forEach((b) => { b.onclick = () => { ta.value = b.dataset.reason; ta.focus(); }; });
    $('#remove-cancel').onclick = () => dlg.close();
    $('#remove-form').onsubmit = async (e) => {
      e.preventDefault();
      const reason = ta.value.trim().replace(/\s*\n\s*/g, ' ');
      if (!reason) { ta.focus(); toast('Please give a reason — the student will see it.'); return; }
      const go = $('#remove-go');
      go.disabled = true;
      go.textContent = 'Removing…';
      try {
        await postComment(r.issue, `/remove ${reason}`);
        dlg.close();
        // Hide it straight away; the bot closes the issue on GitHub within a minute.
        S.ds.reports = S.ds.reports.filter((x) => x.issue !== r.issue);
        S.idx = buildIndex(S.ds);
        toast(me().demo ? 'Demo mode — submission hidden locally only.' : 'Submission removed ✓ The student is emailed the reason and can submit again.');
        if (location.hash.startsWith('#/report/')) location.hash = S.idx.groups.has(r.groupId) ? groupHref(r.groupId) : '#/review';
        else { const y = window.scrollY; route(); window.scrollTo(0, y); }
        watchForUpdate();
      } catch (ex) { toast(ex.message); } finally { go.disabled = false; go.textContent = 'Remove submission'; }
    };
    dlg.showModal();
    ta.focus();
  }

  // ------------------------------------------------------------- router --
  function route() {
    if (!S.ds) return;
    const h = location.hash.replace(/^#\/?/, '');
    const [p, qs] = h.split('?');
    const parts = p.split('/').filter(Boolean).map((x) => { try { return decodeURIComponent(x); } catch { return x; } });
    const q = new URLSearchParams(qs || '');
    const top = parts[0] || '';
    const navKey = { group: 'groups', student: 'students', report: null, '': (role() ? '' : null) }[top];
    const active = navKey === undefined ? top : navKey;
    $$('#nav a').forEach((a) => a.classList.toggle('active', a.dataset.nav === active));
    $('#nav').classList.remove('open');
    let html;
    const r = role();
    const st = r === 'student' ? student() : null;
    const ownIssue = (n) => { const x = S.idx.byIssue.get(Number(n)); return !!x && !!st && x.groupId === st.group.id; };
    const studentOk = st && (['', 'me', 'help', 'guide', 'reports', 'submit'].includes(top) || (top === 'group' && parts[1] === st.group.id)
      || (top === 'report' && (!S.idx.byIssue.has(Number(parts[1])) || ownIssue(parts[1]))) || (top === 'student' && st.group.members.some((x) => memberKey(x) === String(parts[1] || '').toLowerCase())));
    const facultyOk = r !== 'faculty' || !['group', 'report', 'student'].includes(top)
      || (top === 'group' && inScope(parts[1]))
      || (top === 'report' && (!S.idx.byIssue.has(Number(parts[1])) || inScope(S.idx.byIssue.get(Number(parts[1])).groupId)))
      || (top === 'student' && inScope((S.idx.studentByKey.get(String(parts[1] || '').toLowerCase()) || {}).groupId));
    if (!r && top !== 'help' && top !== 'guide') html = viewLogin();
    else if (!facultyOk) html = `<div class="card gate"><h2>Not one of your groups</h2><p class="muted">Faculty can open only the groups assigned to them${myFaculty() ? ` (${myFaculty().groups.map(esc).join(', ')})` : ''}.</p><a class="btn primary" href="${myFaculty() ? facultyHref(myFaculty()) : '#/'}">Go to my dashboard</a></div>`;
    else if (r === 'student' && !studentOk) html = '<div class="card gate"><h2>Not available</h2><p class="muted">Students can see their own group\'s pages only.</p><a class="btn primary" href="#/me">Go to My tasks</a></div>';
    else switch (top) {
      case '': html = r === 'student' ? (location.replace('#/me'), '') : r === 'faculty' && myFaculty() ? (location.replace(facultyHref(myFaculty())), '') : viewOverview(); break;
      case 'me': html = r === 'student' ? viewMe(parts[1]) : notFound(); break;
      case 'groups': html = viewGroups(); break;
      case 'group': html = viewGroup(parts[1]); break;
      case 'students': html = viewStudents(); break;
      case 'student': html = viewStudent(parts[1]); break;
      case 'report': html = viewReport(parts[1]); break;
      case 'review': html = me() ? viewReview(q) : gate('Faculty review queue', 'Sign in as faculty to review reports and add remarks.'); break;
      case 'marks': html = me() ? viewMarks() : gate('Marksheet', 'The consolidated marksheet is available to faculty. Sign in with your GitHub account.'); break;
      case 'faculty': {
        if (!me()) { html = gate('Faculty dashboard', 'Sign in with your GitHub account to open your dashboard, review submissions and enter SLA marks.'); break; }
        const own = myFaculty();
        if (!parts[1]) { html = !isCoordinator() && own ? (location.replace(facultyHref(own)), '') : viewFacultyList(); break; }
        html = isCoordinator() || (own && own.key === parts[1].toLowerCase()) ? viewFaculty(parts[1]) : gate('Not your dashboard', 'Faculty can open only their own dashboard. Coordinators can open every dashboard.');
        break;
      }
      case 'submit': html = r === 'student' ? (location.replace('#/me'), '') : viewSubmit(q); break;
      case 'help': html = viewHelp(); break;
      case 'guide': html = viewGuide(); break;
      case 'reports': html = viewReports(); break;
      default: html = notFound();
    }
    app.innerHTML = html;
    document.body.classList.toggle('signed-out', !r);
    if (S.lastPath !== p) { window.scrollTo(0, 0); S.lastPath = p; }
    wire(top, parts);
    wireLogin();
    if ($('#me-week')) wireMe();
    if ($('#fac-week')) wireFacWeek();
    if ($('#dl-form')) wireDeadlines();
  }

  function wire(top, parts) {
    $$('[data-href]', app).forEach((tr) => tr.addEventListener('click', (e) => { if (!e.target.closest('a,button') && tr.dataset.href) location.hash = tr.dataset.href; }));
    $$('[data-tab]', app).forEach((b) => b.addEventListener('click', () => {
      $$('[data-tab]', app).forEach((x) => x.classList.toggle('active', x === b));
      $$('[data-panel]', app).forEach((p) => { p.hidden = p.dataset.panel !== b.dataset.tab; });
    }));
    if (top === 'guide') {
      const cp = $('#guide-copy', app);
      if (cp) cp.onclick = async () => {
        const url = location.origin + location.pathname + '#/guide';
        try { await navigator.clipboard.writeText(url); toast('Link copied — share it with your students.'); } catch { prompt('Copy this link:', url); }
      };
      $$('[data-jump]', app).forEach((b) => b.addEventListener('click', () => { const el = document.getElementById(b.dataset.jump); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }));
    }
    const exp = $('#export-all', app);
    if (exp) exp.onclick = () => exportCsv(S.ds.reports.filter((r) => inScope(r.groupId)), `capstone-reports-${today()}.csv`);
    if (top === 'groups' && $('#q')) {
      const f = S.filters.groups;
      $('#q').addEventListener('input', (e) => { f.q = e.target.value; renderGroupList(); });
      ['division', 'guide', 'domain', 'sort'].forEach((id) => { const el = $('#' + id); if (el) el.addEventListener('change', (e) => { f[id] = e.target.value; renderGroupList(); }); });
      renderGroupList();
    }
    if (top === 'group') {
      const b = $('#export-group', app);
      if (b) b.onclick = () => exportCsv(S.ds.reports.filter((r) => r.groupId === parts[1]), `${parts[1]}-reports-${today()}.csv`);
    }
    if (top === 'students' && $('#sq')) {
      const f = S.filters.students;
      $('#sq').addEventListener('input', (e) => { f.q = e.target.value; renderStudentTable(); });
      $('#sgroup').addEventListener('change', (e) => { f.group = e.target.value; renderStudentTable(); });
      $('#export-indiv').onclick = () => exportCsv(S.ds.reports.filter((r) => r.type === 'individual' && inScope(r.groupId)), `individual-reports-${today()}.csv`);
      renderStudentTable();
    }
    if (top === 'review' && $('#review-tabs')) {
      const f = S.filters.review;
      [['rguide', 'guide'], ['rtype', 'type'], ['rweek', 'week']].forEach(([id, k]) => { const el = $('#' + id); if (el) el.addEventListener('change', (e) => { f[k] = e.target.value; renderReview(); }); });
      $('#review-tabs').addEventListener('click', (e) => { const b = e.target.closest('[data-rtab]'); if (b) { f.tab = b.dataset.rtab; renderReview(); } });
      renderReview();
    }
    if (top === 'submit' && $('#s-group')) wireSubmit();
    if (top === 'marks' && $('#mq')) {
      const f = S.filters.marks || (S.filters.marks = {});
      $('#mq').addEventListener('input', (e) => { f.q = e.target.value; renderMarks(); });
      $('#mfac').addEventListener('change', (e) => { f.fac = e.target.value; renderMarks(); });
      $('#mgroup').addEventListener('change', (e) => { f.group = e.target.value; renderMarks(); });
      $('#export-marks').onclick = () => exportMarksCsv(marksRows(), `marksheet-${today()}.csv`);
      renderMarks();
    }
    if (top === 'faculty' && parts[1]) {
      const fac = S.idx.facultyByKey.get(parts[1].toLowerCase());
      const b = $('#export-fac-marks', app);
      if (fac && b) b.onclick = () => exportMarksCsv(groupsOfFaculty(fac).flatMap((g) => g.members.map((m) => ({ member: m, group: g }))), `marks-${fac.key}-${today()}.csv`);
    }
  }

  // ------------------------------------------------------- global events --
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-remark]');
    if (b) { e.preventDefault(); e.stopPropagation(); openRemark(b.dataset.remark); return; }
    const si = e.target.closest('[data-signin]');
    if (si) { e.preventDefault(); openSignin(si.dataset.signin === 'admin' ? 'admin' : 'faculty'); return; }
    const rm = e.target.closest('[data-remove]');
    if (rm) { e.preventDefault(); e.stopPropagation(); openRemove(rm.dataset.remove); return; }
    const kx = e.target.closest('[data-k6x]');
    if (kx) { e.preventDefault(); e.stopPropagation(); if (role() === 'admin') downloadK6(); return; }
    const up = e.target.closest('[data-upload-students]');
    if (up) { e.preventDefault(); e.stopPropagation(); openStudentsUpload(); return; }
    const em = e.target.closest('[data-edit-milestones]');
    if (em) { e.preventDefault(); e.stopPropagation(); openMilestoneEditor(); return; }
    const ew = e.target.closest('[data-edit-weeks]');
    if (ew) { e.preventDefault(); e.stopPropagation(); openWeekEditor(); return; }
    const mk = e.target.closest('[data-marks]');
    if (mk) { e.preventDefault(); e.stopPropagation(); openMarks(mk.dataset.marks, mk.dataset.ms); }
  }, true);

  const tip = $('#tooltip');
  const showTip = (el, x, y) => {
    tip.textContent = el.getAttribute('data-tip');
    tip.hidden = false;
    const r = tip.getBoundingClientRect();
    tip.style.left = Math.min(window.innerWidth - r.width - 8, Math.max(8, x + 12)) + 'px';
    tip.style.top = (y + 16 + r.height > window.innerHeight ? y - r.height - 10 : y + 16) + 'px';
  };
  document.addEventListener('mousemove', (e) => {
    const el = e.target.closest && e.target.closest('[data-tip]');
    if (el) showTip(el, e.clientX, e.clientY); else tip.hidden = true;
  });
  document.addEventListener('focusin', (e) => {
    const el = e.target.closest && e.target.closest('[data-tip]');
    if (el) { const r = el.getBoundingClientRect(); showTip(el, r.left, r.bottom - 8); } else tip.hidden = true;
  });
  document.addEventListener('scroll', () => { tip.hidden = true; }, { passive: true });

  $('#theme-btn').addEventListener('click', () => {
    const cur = document.documentElement.getAttribute('data-theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    const next = cur === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem('cpe-theme', next);
  });
  $('#menu-btn').addEventListener('click', () => {
    const n = $('#nav');
    n.classList.toggle('open');
    $('#menu-btn').setAttribute('aria-expanded', n.classList.contains('open'));
  });
  window.addEventListener('hashchange', route);

  // --------------------------------------------------------------- boot --
  async function load() {
    const file = DEMO ? 'sample-data.json' : 'data.json';
    try {
      const res = await fetch(`${file}?t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
      S.ds = await res.json();
      // An older cached copy of the app is running: reload once with a versioned URL so the browser fetches the new files.
      if (!DEMO && S.ds.appVersion && APP_VERSION !== '__APP' + '_VERSION__' && S.ds.appVersion !== APP_VERSION) {
        const u = new URL(location.href);
        if (u.searchParams.get('v') !== S.ds.appVersion) { u.searchParams.set('v', S.ds.appVersion); location.replace(u.toString()); return; }
      }
    } catch (err) {
      app.innerHTML = `<div class="card empty"><h3>Progress data is not available yet</h3><p>${esc(err.message)}</p>
        <p>The data file is generated by the GitHub Action. ${DEMO ? '' : '<a class="btn" href="?demo#/">Open the demo with sample data</a>'}</p></div>`;
      return;
    }
    S.idx = buildIndex(S.ds);
    const c = S.ds.config;
    $('#brand-title').textContent = `${c.courseName} Progress`;
    $('#brand-sub').textContent = `${c.institute} · Sem ${c.semester} · ${c.academicYear}`;
    document.title = `${c.courseName} Progress Tracker · ${c.institute}`;
    $('#demo-banner').hidden = !DEMO;
    renderUserBox();
    $('#footer').innerHTML = `<span>${esc(c.institute)} · ${esc(c.courseName)} · Semester ${esc(c.semester)} · ${esc(c.academicYear)}</span>
      <span>Updated ${rel(S.ds.generatedAt)}${DEMO ? ' · <strong>sample data</strong>' : ''}</span>`;
    route();
  }
  load();
})();
