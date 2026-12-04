'use strict';
/**
 * Core, dependency-free logic shared by the sync job, the sample-data
 * generator and the tests. Everything in here is pure (no network, no fs).
 */
const crypto = require('node:crypto');

const DEFAULT_BOT = 'github-actions[bot]';
const BOT_MARKER = '<!-- cpe-bot -->';
const DATA_RE = /<!--\s*cpe-data:([A-Za-z0-9+/=]+)\s*-->/;
const DAY = 864e5;

const TYPE_LABELS = {
  registration: 'group-registration',
  weekly: 'weekly-report',
  individual: 'individual-report',
};
const MANAGED_LABELS = ['verified', 'needs-attention', 'reviewed', 'late', 'approved', 'needs-revision'];
const EXCLUDE_LABELS = ['excluded', 'invalid', 'spam'];
const ATTENTION_FLAGS = ['unknown-group', 'not-member', 'invalid-week', 'invalid-date', 'no-commits', 'commit-invalid'];

/** Field labels exactly as written in .github/ISSUE_TEMPLATE/*.yml */
const FORM_LABELS = {
  registration: ['Group number', 'Project title', 'Project domain', 'Division', 'Project guide',
    'GitHub repository URL', 'Group members', 'Project abstract'],
  weekly: ['Group number', 'Week number', 'Report date', 'Activities completed', 'Milestone achieved',
    'Milestone details', 'Git commit IDs', 'Plan for next week', 'Challenges faced', 'Declaration'],
  individual: ['Group number', 'Student name', 'Roll number', 'Week number', 'Report date', 'Tasks completed',
    'Module or contribution area', 'Git commit IDs', 'Hours spent', 'Plan for next week', 'Challenges faced'],
};

// ---------------------------------------------------------------- parsing --

function slug(label) {
  return String(label).toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
}

/** Parse the markdown body GitHub renders for an issue form. Only known headings count. */
function parseIssueForm(body, labels) {
  const text = String(body || '').replace(/\r\n/g, '\n');
  const wanted = new Map(labels.map((l) => [l.toLowerCase(), slug(l)]));
  const re = /^###[ \t]+(.+?)[ \t]*$/gm;
  const heads = [];
  let m;
  while ((m = re.exec(text))) {
    const key = wanted.get(m[1].toLowerCase());
    if (key) heads.push({ key, start: m.index, end: re.lastIndex });
  }
  const out = {};
  heads.forEach((h, i) => {
    const next = i + 1 < heads.length ? heads[i + 1].start : text.length;
    let v = text.slice(h.end, next).trim();
    if (/^_no response_$/i.test(v)) v = '';
    if (!(h.key in out)) out[h.key] = v;
  });
  return out;
}

/** Inverse of parseIssueForm — used by the sample generator and tests. */
function renderFormBody(labels, values) {
  return labels.map((l) => {
    const v = values[slug(l)];
    return `### ${l}\n\n${v === undefined || v === null || v === '' ? '_No response_' : v}`;
  }).join('\n\n');
}

function normalizeGroupId(v) {
  if (!v) return '';
  const s = String(v).trim();
  const d = s.match(/\d+/);
  if (d) return 'G' + String(parseInt(d[0], 10)).padStart(2, '0');
  return s.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 20);
}

const GH_USER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;

/** "Roll | Name | GitHub" per line; tolerant of commas, tabs, bullets, tables, @handles and URLs. */
function parseMembers(text) {
  const members = [];
  for (let line of String(text || '').replace(/\r\n/g, '\n').split('\n')) {
    line = line.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '').trim();
    if (!line || /^\|?\s*:?-{3,}/.test(line)) continue;
    if (/roll/i.test(line) && /name/i.test(line) && /git/i.test(line)) continue; // header row
    const parts = line.split(/\s*[|,\t]\s*/).map((s) => s.trim()).filter(Boolean);
    if (!parts.length) continue;
    let github = '';
    const rest = [];
    for (const p of parts) {
      const gh = p.match(/^(?:https?:\/\/(?:www\.)?github\.com\/|@)([A-Za-z0-9-]{1,39})\/?$/i);
      if (gh && !github) github = gh[1];
      else rest.push(p);
    }
    if (!github && rest.length >= 3 && GH_USER.test(rest[rest.length - 1])) github = rest.pop();
    let roll = '';
    let name = '';
    for (const p of rest) {
      if (!roll && /\d/.test(p) && !/\s/.test(p)) roll = p;
      else if (!name) name = p;
    }
    if (!name && !roll && !github) continue;
    members.push({ roll, name: name || github || roll, github });
  }
  return members;
}

function parseCommits(text) {
  const seen = new Set();
  const out = [];
  for (const m of String(text || '').matchAll(/\b[0-9a-f]{7,40}\b/gi)) {
    const sha = m[0].toLowerCase();
    if (!seen.has(sha)) { seen.add(sha); out.push(sha); }
    if (out.length >= 10) break;
  }
  return out;
}

function isoDate(y, mo, d) {
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
}

/** Accepts YYYY-MM-DD, DD-MM-YYYY, DD/MM/YYYY, DD.MM.YYYY */
function parseDate(v) {
  if (!v) return null;
  const s = String(v).trim();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return isoDate(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/);
  if (m) return isoDate(+m[3], +m[2], +m[1]);
  return null;
}

function parseRepo(v) {
  if (!v) return null;
  const s = String(v).trim();
  let m = s.match(/github\.com[/:]([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]+?)(?:\.git)?(?:[/#?]|$)/i);
  if (!m) m = s.match(/^([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]+?)(?:\.git)?$/);
  if (!m) return null;
  const fullName = `${m[1]}/${m[2]}`;
  return { owner: m[1], name: m[2], fullName, url: `https://github.com/${fullName}` };
}

function parseNumber(v) {
  const m = String(v || '').match(/\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : null;
}

/** `/remark <text>` (multi-line) and/or `/score 8` or `/score 8/10` */
function parseFacultyCommand(body) {
  const text = String(body || '').replace(/\r\n/g, '\n');
  const rm = text.match(/^[ \t]*\/remarks?\b[ \t]*([\s\S]*)$/im);
  const sc = text.match(/^[ \t]*\/score[ \t]+(\d+(?:\.\d+)?)(?:[ \t]*\/[ \t]*(\d+))?/im);
  if (!rm && !sc) return null;
  const remark = rm ? rm[1].replace(/^[ \t]*\/(?:score|marks?|approved?|revise|revision|needs-revision|reject|rework)\b.*$/gim, '').trim() : '';
  return {
    text: remark,
    score: sc ? Number(sc[1]) : null,
    outOf: sc && sc[2] ? Number(sc[2]) : (sc ? 10 : null),
  };
}

/** `/remove <reason>` (also /delete, /exclude) → { reason } or null. */
function parseRemoveCommand(body) {
  const m = String(body || '').replace(/\r\n/g, '\n').match(/^[ \t]*\/(?:remove|delete|exclude)\b[ \t]*([\s\S]*)$/im);
  if (!m) return null;
  return { reason: m[1].replace(/^[ \t]*\/\w+.*$/gm, '').trim() };
}

/**
 * Submissions that a teacher asked to remove and the bot has not processed yet.
 * Allowed: the group's assessing teacher, admins (coordinators) and the repository owner.
 * A processed /remove comment carries the bot's 🚀 reaction, so reopening the issue keeps it open.
 */
function findRemovals({ issues, comments, config, groups, botLogin = DEFAULT_BOT }) {
  const byIssue = groupComments(comments);
  const groupMap = new Map(groups.map((g) => [g.id, g]));
  const out = [];
  for (const issue of issues) {
    if (issue.pull_request || isExcluded(issue)) continue;
    const type = classifyIssue(issue);
    if (type !== 'weekly' && type !== 'individual') continue;
    const g = groupMap.get(parseReport(issue, type).groupId) || null;
    const cs = (byIssue.get(issue.number) || []).slice().sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
    for (const c of cs) {
      if (!c.user || c.user.login === botLogin) continue;
      const cmd = parseRemoveCommand(c.body);
      if (!cmd || !isFaculty(c, config) || !canAssess(c, g, config)) continue;
      if (c.reactions && c.reactions.rocket > 0) continue; // already processed
      out.push({ issue: issue.number, commentId: c.id, by: c.user.login, reason: cmd.reason });
      break;
    }
  }
  return out;
}

/** Teacher's review decision in a comment: 'approved' | 'revise' | null (last one wins). */
function parseDecision(body) {
  let d = null;
  for (const line of String(body || '').replace(/\r\n/g, '\n').split('\n')) {
    if (/^[ \t]*\/approved?\b/i.test(line)) d = 'approved';
    else if (/^[ \t]*\/(?:revise|revision|needs-revision|reject|rework)\b/i.test(line)) d = 'revise';
  }
  return d;
}

function classifyIssue(issue) {
  const labels = labelNames(issue);
  for (const [k, v] of Object.entries(TYPE_LABELS)) if (labels.includes(v)) return k;
  const t = String(issue.title || '').toLowerCase();
  if (/^\s*\[(group\s+)?registration\]/.test(t)) return 'registration';
  if (/^\s*\[weekly/.test(t)) return 'weekly';
  if (/^\s*\[individual/.test(t)) return 'individual';
  return null;
}

function labelNames(issue) {
  return (issue.labels || []).map((l) => (typeof l === 'string' ? l : l.name || '').toLowerCase());
}

function isExcluded(issue) {
  if (issue.state_reason === 'not_planned') return true;
  const labels = labelNames(issue);
  return EXCLUDE_LABELS.some((l) => labels.includes(l));
}

// ------------------------------------------------------------------ dates --

/** Week n runs 7 days from semesterStart; the last week stretches to semesterEnd when that is later. */
function weekRange(config, week) {
  const start = Date.parse(`${config.semesterStart}T00:00:00Z`);
  let end = start + (7 * week - 1) * DAY;
  if (week === config.totalWeeks && config.semesterEnd) end = Math.max(end, Date.parse(`${config.semesterEnd}T00:00:00Z`));
  return { start: new Date(start + 7 * (week - 1) * DAY).toISOString().slice(0, 10), end: new Date(end).toISOString().slice(0, 10) };
}

function weekDueDate(config, week) {
  const end = Date.parse(`${weekRange(config, week).end}T00:00:00Z`);
  return new Date(end + (config.graceDays || 0) * DAY).toISOString().slice(0, 10);
}

/** True once the last week's due date (incl. grace days) has passed. */
function semesterComplete(config, now = new Date()) {
  return now.getTime() > Date.parse(`${weekDueDate(config, config.totalWeeks)}T23:59:59${config.timezone || 'Z'}`);
}

/**
 * Milestones may be plain names, { name, week } or { name, from, to } (planned week range).
 * `week` is always the last planned week (used for "overdue").
 */
function milestoneList(config) {
  return (config.milestones || []).map((m) => {
    if (typeof m === 'string') return { name: m, from: null, to: null, week: null };
    const to = m.to || m.week || null;
    return { name: m.name, from: m.from || to, to, week: to };
  });
}

/** "Testing & bug fixing (weeks 11–13)" → "Testing & bug fixing" (form options carry the planned weeks). */
function normalizeMilestone(v) {
  return String(v || '').replace(/\s*\(weeks?\s*\d+\s*[–-]?\s*\d*\)\s*$/i, '').trim();
}

function isLate(createdAt, dueDate, tz) {
  return Date.parse(createdAt) > Date.parse(`${dueDate}T23:59:59${tz || 'Z'}`);
}

function currentWeek(config, now = new Date()) {
  const start = Date.parse(`${config.semesterStart}T00:00:00${config.timezone || 'Z'}`);
  if (Number.isNaN(start)) return 0;
  const diff = now.getTime() - start;
  if (diff < 0) return 0;
  return Math.min(config.totalWeeks, Math.floor(diff / (7 * DAY)) + 1);
}

// ------------------------------------------------------------ bot comment --

function encodeData(obj) {
  return Buffer.from(JSON.stringify(obj), 'utf8').toString('base64');
}

function decodeData(body) {
  const m = String(body || '').match(DATA_RE);
  if (!m) return null;
  try { return JSON.parse(Buffer.from(m[1], 'base64').toString('utf8')); } catch { return null; }
}

/** Only trust bot comments written by the real bot account — anyone can paste the marker. */
function findBotComment(comments, botLogin = DEFAULT_BOT) {
  let found = null;
  for (const c of comments) {
    if (c.user && c.user.login === botLogin && String(c.body || '').includes(BOT_MARKER)) found = c;
  }
  return found;
}

// ------------------------------------------------------ faculty & marks --

/** Accepts the current shape ({github,name,groups}[] + coordinators) and the legacy string list. */
function facultyConfig(config) {
  const list = [];
  const coordinators = [...(config.admins || []), ...(config.coordinators || [])].map((s) => String(s).toLowerCase());
  for (const f of config.faculty || []) {
    if (typeof f === 'string') coordinators.push(f.toLowerCase());
    else if (f && f.github) list.push({ github: String(f.github), name: f.name || f.github, groups: (f.groups || []).map(normalizeGroupId) });
  }
  return { list, coordinators };
}

function facultyForGroup(config, groupId) {
  const f = facultyConfig(config).list.find((x) => x.groups.includes(groupId));
  return f ? { github: f.github, name: f.name } : null;
}

const loginOf = (c) => String((c.user && c.user.login) || '').toLowerCase();

function isFaculty(comment, config) {
  const login = loginOf(comment);
  const { list, coordinators } = facultyConfig(config);
  return comment.author_association === 'OWNER' || coordinators.includes(login) || list.some((f) => f.github.toLowerCase() === login);
}

/** Marks may only be given by the group's assessing faculty, a coordinator or the repository owner. */
function canAssess(comment, group, config) {
  const login = loginOf(comment);
  if (comment.author_association === 'OWNER' || facultyConfig(config).coordinators.includes(login)) return true;
  return !!(group && group.faculty && group.faculty.github.toLowerCase() === login);
}

const memberKey = (m) => String(m.github || m.roll || m.name || '').toLowerCase();

function findMember(group, who) {
  const w = String(who || '').replace(/^@/, '').toLowerCase();
  if (!w) return null;
  return group.members.find((m) => (m.roll && m.roll.toLowerCase() === w) || (m.github && m.github.toLowerCase() === w)) || null;
}

/**
 * `/marks week 5` followed by one line per student (`ROLL: 8`, `github-user 7/10`),
 * or `/marks 8` on an individual report. Returns null when the comment has no /marks command.
 */
function parseMarksCommand(body) {
  const lines = String(body || '').replace(/\r\n/g, '\n').split('\n');
  const i = lines.findIndex((l) => /^[ \t]*\/marks?\b/i.test(l));
  if (i < 0) return null;
  const errors = [];
  const entries = [];
  let week = null;
  let single = null;
  let rest = lines[i].replace(/^[ \t]*\/marks?\b/i, '').trim();
  const wm = rest.match(/^(?:week|wk|w)\s*[-:#]?\s*(\d+)\b\s*[:,-]?\s*/i);
  if (wm) { week = Number(wm[1]); rest = rest.slice(wm[0].length).trim(); }
  if (rest) {
    const sm = rest.match(/^[:=-]?\s*(\d+(?:\.\d+)?)(?:\s*\/\s*(\d+(?:\.\d+)?))?\s*$/);
    if (sm) single = { value: Number(sm[1]), outOf: sm[2] ? Number(sm[2]) : null };
    else errors.push(rest);
  }
  for (const raw of lines.slice(i + 1)) {
    const l = raw.trim();
    if (!l || l.startsWith('```') || l.startsWith('>') || l.startsWith('<!--')) continue;
    if (l.startsWith('/')) break;
    const m = l.match(/^(?:[-*]\s*)?@?([A-Za-z0-9][A-Za-z0-9._-]*?)\s*(?:[:=|,\t–]|\s-\s|\s)\s*(\d+(?:\.\d+)?)(?:\s*\/\s*(\d+(?:\.\d+)?))?\s*$/);
    if (m) entries.push({ who: m[1], value: Number(m[2]), outOf: m[3] ? Number(m[3]) : null });
    else errors.push(l);
  }
  return { week, single, entries, errors };
}

function extractRemarks(comments, config, botLogin = DEFAULT_BOT) {
  const out = [];
  for (const c of comments) {
    if (!c.user || c.user.login === botLogin) continue;
    if (!isFaculty(c, config)) continue;
    const cmd = parseFacultyCommand(c.body);
    if (!cmd) continue;
    out.push({
      by: c.user.login, at: c.created_at, updatedAt: c.updated_at || c.created_at,
      text: cmd.text, score: cmd.score, outOf: cmd.outOf, url: c.html_url || null,
    });
  }
  return out.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

function md(s) {
  // neutralise table pipes, mentions and code fences in user-provided text
  return String(s || '').replace(/[\r\n]+/g, ' ').replace(/\|/g, '\\|').replace(/`/g, "'").replace(/@/g, '@\u200b').slice(0, 140);
}

const FLAG_TEXT = {
  'unknown-group': 'Group number is not registered',
  'not-member': 'Submitted by someone not listed as a group member',
  'invalid-week': 'Week number is outside the semester range',
  'invalid-date': 'Report date could not be read (use YYYY-MM-DD)',
  'no-commits': 'No Git commit ID was provided',
  'commit-invalid': 'One or more commit IDs were not found in the repository',
  late: 'Submitted after the due date',
  duplicate: 'Superseded by a newer submission for the same week',
};

function renderBotComment(report, group, v, config) {
  const ok = '✅';
  const warn = '⚠️';
  const kind = report.type === 'weekly' ? 'Weekly group report' : 'Individual progress report';
  const rows = [];
  rows.push(['Registered group', group ? `${ok} ${md(group.id)} — ${md(group.title)}` : `${warn} ${md(report.groupId || '(blank)')} is not registered`]);
  // Mentioning the assessing teacher makes GitHub notify (email) them about this submission.
  if (group && group.faculty && GH_USER.test(group.faculty.github)) rows.push(['Assessing teacher', `@${group.faculty.github} (${md(group.faculty.name)}) — please review`]);
  rows.push(['Submitted by group member', report.flags.includes('not-member')
    ? `${warn} \`${md(report.author)}\` is not listed in ${md(report.groupId)}` : `${ok} \`${md(report.author)}\``]);
  if (report.flags.includes('invalid-week')) rows.push(['Week', `${warn} "${md(report.week)}" is not between 1 and ${config.totalWeeks}`]);
  else rows.push(['Week / due date', `${report.late ? warn : ok} Week ${report.week} · due ${report.dueDate} · ${report.late ? '**late**' : 'on time'}`]);
  rows.push(['Report date', report.date ? `${ok} ${report.date}` : `${warn} could not read "${md(report.rawDate)}"`]);
  if (!v.repo) rows.push(['Repository', `${warn} group has no valid repository URL`]);
  else if (v.repoStatus !== 'ok') rows.push(['Repository', `${warn} \`${md(v.repo)}\` is not accessible (private or missing) — commits cannot be verified`]);
  else rows.push(['Repository', `${ok} [${md(v.repo)}](https://github.com/${v.repo})`]);
  if (!v.commits.length) rows.push(['Git commit IDs', `${warn} none provided`]);
  for (const c of v.commits) {
    const label = `Commit \`${c.input.slice(0, 12)}\``;
    if (c.status === 'verified') rows.push([label, `${ok} [${md(c.message)}](${c.url}) — ${md(c.author)}, ${String(c.date).slice(0, 10)}`]);
    else if (c.status === 'not-found') rows.push([label, `❌ not found in \`${md(v.repo)}\``]);
    else rows.push([label, `${warn} could not be verified`]);
  }
  if (v.activity !== null && v.activity !== undefined) {
    rows.push([report.type === 'weekly' ? 'Commits in repo (7 days up to report date)' : 'Your commits (7 days up to report date)',
      `${v.activity >= 100 ? '100+' : v.activity}`]);
  }
  const table = ['| Check | Result |', '|---|---|', ...rows.map(([a, b]) => `| ${a} | ${b} |`)].join('\n');
  return [
    BOT_MARKER,
    `### 🤖 Automated check — ${kind}`,
    '',
    table,
    '',
    '> **Teacher:** review this from your faculty dashboard, or reply with `/approve` or `/revise` plus `/remark <feedback>`' + (report.type === 'individual' ? ' and `/marks 8`.' : '.'),
    '> **Students:** to fix a mistake or after a revision request, edit this issue — the checks re-run automatically.',
    '',
    `<sub>Last checked ${v.checkedAt}</sub>`,
    `<!-- cpe-data:${encodeData(v)} -->`,
  ].join('\n');
}

// ------------------------------------------------------------- dataset ----

function parseRegistration(issue) {
  const f = parseIssueForm(issue.body, FORM_LABELS.registration);
  return {
    id: normalizeGroupId(f.group_number),
    rawId: f.group_number || '',
    issue: issue.number,
    url: issue.html_url,
    title: f.project_title || '(untitled project)',
    domain: f.project_domain || '',
    division: f.division || '',
    guide: f.project_guide || '',
    repo: parseRepo(f.github_repository_url),
    repoInput: f.github_repository_url || '',
    members: parseMembers(f.group_members),
    abstract: f.project_abstract || '',
    author: issue.user ? issue.user.login : '',
    createdAt: issue.created_at,
    updatedAt: issue.updated_at,
    state: issue.state,
    remarks: [],
    flags: [],
  };
}

function parseReport(issue, type) {
  const f = parseIssueForm(issue.body, FORM_LABELS[type]);
  const r = {
    type,
    issue: issue.number,
    url: issue.html_url,
    title: issue.title,
    groupId: normalizeGroupId(f.group_number),
    week: parseNumber(f.week_number),
    rawDate: f.report_date || '',
    date: parseDate(f.report_date),
    commitIds: parseCommits(f.git_commit_ids),
    author: issue.user ? issue.user.login : '',
    createdAt: issue.created_at,
    updatedAt: issue.updated_at,
    state: issue.state,
  };
  if (r.week !== null) r.week = Math.trunc(r.week);
  if (type === 'weekly') {
    r.activities = f.activities_completed || '';
    r.milestone = normalizeMilestone(f.milestone_achieved);
    r.milestoneDetails = f.milestone_details || '';
    r.declared = /\[x\]/i.test(f.declaration || '');
  } else {
    r.activities = f.tasks_completed || '';
    r.studentName = f.student_name || '';
    r.roll = f.roll_number || '';
    r.contribution = f.module_or_contribution_area || '';
    r.hours = parseNumber(f.hours_spent);
  }
  return r;
}

function isMember(group, login) {
  const l = String(login || '').toLowerCase();
  if (!l) return false;
  return group.members.some((m) => m.github && m.github.toLowerCase() === l) || group.author.toLowerCase() === l;
}

function verifyHash(r, g) {
  const flags = r.flags.filter((f) => !['commit-invalid', 'duplicate'].includes(f)).sort().join(',');
  const key = [r.type, r.groupId, r.week, r.date, r.author, r.commitIds.join(','), g && g.repo ? g.repo.fullName.toLowerCase() : '', flags,
    g && g.faculty ? g.faculty.github.toLowerCase() : ''].join('|');
  return crypto.createHash('sha256').update(key).digest('hex').slice(0, 16);
}

function groupComments(comments) {
  const map = new Map();
  for (const c of comments) {
    const n = c.issue_number || Number(String(c.issue_url || '').split('/').pop());
    if (!map.has(n)) map.set(n, []);
    map.get(n).push(c);
  }
  return map;
}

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

/**
 * students.csv (for Format K-6) → [{ roll, name, enrolment, seat }]. Columns are found by their
 * header (roll / name / enrol / seat); without a header the order is roll, name, enrolment, seat.
 * Blank lines and lines starting with # are ignored.
 */
function parseStudentList(text) {
  const rows = String(text || '').replace(/^﻿/, '').split(/\r?\n/)
    .filter((l) => l.trim() && !l.trim().startsWith('#')).map(splitCsvLine).filter((r) => r.some(Boolean));
  if (!rows.length) return [];
  let col = { roll: 0, name: 1, enrolment: 2, seat: 3 };
  const h = rows[0].map((c) => c.toLowerCase());
  if (h.some((c) => /\broll|enrol|seat|name/.test(c))) {
    const at = (re) => h.findIndex((c) => re.test(c));
    col = { roll: at(/\broll/), name: at(/name/), enrolment: at(/enrol/), seat: at(/seat/) };
    rows.shift();
  }
  const get = (r, i) => (i > -1 && r[i] !== undefined ? String(r[i]).trim() : '');
  return rows.map((r) => ({ roll: get(r, col.roll), name: get(r, col.name), enrolment: get(r, col.enrolment), seat: get(r, col.seat) }))
    .filter((x) => x.roll || x.name);
}

const normRoll = (v) => { const x = String(v || '').trim().toLowerCase().replace(/\s+/g, ''); return /^\d+$/.test(x) ? String(Number(x)) : x; };
const normName = (v) => String(v || '').toLowerCase().replace(/[.\s]+/g, ' ').trim();

/** Copies enrolment / exam seat numbers from the student list onto group members (by roll no., else by exact name). */
function applyStudentList(groups, list) {
  if (!list || !list.length) return null;
  const byRoll = new Map();
  const byName = new Map();
  list.forEach((x, i) => {
    if (x.roll && !byRoll.has(normRoll(x.roll))) byRoll.set(normRoll(x.roll), i);
    if (x.name) { const k = normName(x.name); byName.set(k, byName.has(k) ? -1 : i); }
  });
  const used = new Set();
  let students = 0;
  let matched = 0;
  for (const g of groups) {
    for (const m of g.members) {
      students++;
      let i = m.roll && byRoll.has(normRoll(m.roll)) ? byRoll.get(normRoll(m.roll)) : -1;
      if (i < 0 && m.name && byName.get(normName(m.name)) > -1) i = byName.get(normName(m.name));
      if (i < 0) continue;
      if (list[i].enrolment) m.enrolment = list[i].enrolment;
      if (list[i].seat) m.seatNo = list[i].seat;
      used.add(i);
      matched++;
    }
  }
  return { rows: list.length, students, matched, unmatched: list.filter((_, i) => !used.has(i)).map((x) => x.roll || x.name).slice(0, 50) };
}

function buildDataset({ issues, comments = [], config, repo, now = new Date(), botLogin = DEFAULT_BOT, sample = false, students = null }) {
  const byIssue = groupComments(comments);
  const groups = [];
  const groupMap = new Map();
  const reports = [];
  const rejected = [];
  const contexts = []; // issues whose comments may carry /marks
  const sorted = issues.filter((i) => !i.pull_request).sort((a, b) => a.number - b.number);

  for (const issue of sorted) {
    const type = classifyIssue(issue);
    if (!type || isExcluded(issue)) continue;
    const cs = byIssue.get(issue.number) || [];
    const remarks = extractRemarks(cs, config, botLogin);
    if (type === 'registration') {
      const g = parseRegistration(issue);
      g.remarks = remarks;
      if (!g.id) { rejected.push({ issue: issue.number, url: issue.html_url, title: issue.title, reason: 'Missing group number' }); continue; }
      if (groupMap.has(g.id)) {
        rejected.push({ issue: issue.number, url: issue.html_url, title: issue.title, reason: `Duplicate registration — ${g.id} is already registered in #${groupMap.get(g.id).issue}` });
        continue;
      }
      g.faculty = facultyForGroup(config, g.id);
      if (!g.faculty) g.flags.push('no-faculty');
      if (!g.repo) g.flags.push('repo-invalid');
      if (!g.members.length) g.flags.push('no-members');
      groupMap.set(g.id, g);
      groups.push(g);
      contexts.push({ type, issue: issue.number, url: issue.html_url, groupId: g.id, week: null, author: g.author });
    } else {
      const r = parseReport(issue, type);
      r.remarks = remarks;
      const bc = findBotComment(cs, botLogin);
      r._bot = bc ? decodeData(bc.body) : null;
      reports.push(r);
      contexts.push({ type, issue: issue.number, url: issue.html_url, groupId: r.groupId, week: r.week, author: r.author });
    }
  }

  const { marks, markIssues, reactions } = resolveMarks({ contexts, byIssue, groupMap, config, botLogin });

  for (const r of reports) {
    const g = groupMap.get(r.groupId);
    r.groupTitle = g ? g.title : null;
    r.review = null;
    for (const c of byIssue.get(r.issue) || []) {
      if (!c.user || c.user.login === botLogin || !isFaculty(c, config) || !canAssess(c, g, config)) continue;
      const d = parseDecision(c.body);
      if (d && (!r.review || Date.parse(c.created_at) >= Date.parse(r.review.at))) r.review = { status: d, by: c.user.login, at: c.created_at, url: c.html_url || null };
    }
    r.flags = [];
    if (!g) r.flags.push('unknown-group');
    else if (!isMember(g, r.author)) r.flags.push('not-member');
    if (!(r.week >= 1 && r.week <= config.totalWeeks)) { r.flags.push('invalid-week'); r.dueDate = null; r.late = false; }
    else { r.dueDate = weekDueDate(config, r.week); r.late = isLate(r.createdAt, r.dueDate, config.timezone); if (r.late) r.flags.push('late'); }
    if (!r.date) r.flags.push('invalid-date');
    if (!r.commitIds.length) r.flags.push('no-commits');

    r.verifyHash = verifyHash(r, g);
    const bot = r._bot && r._bot.hash === r.verifyHash ? r._bot : null;
    delete r._bot;
    r.checked = !!bot;
    const vmap = new Map(bot ? (bot.commits || []).map((c) => [c.input, c]) : []);
    r.commits = r.commitIds.map((id) => vmap.get(id) || {
      input: id, sha: id, short: id.slice(0, 7), status: 'pending', url: g && g.repo ? `${g.repo.url}/commit/${id}` : null,
    });
    r.activityCount = bot && typeof bot.activity === 'number' ? bot.activity : null;
    r.verifiedAt = bot ? bot.checkedAt : null;
    if (!r.commits.length) r.verification = 'none';
    else if (!bot) r.verification = 'pending';
    else if (r.commits.every((c) => c.status === 'verified')) r.verification = 'verified';
    else if (r.commits.some((c) => c.status === 'not-found')) r.verification = 'failed';
    else r.verification = 'unverifiable';
    if (r.verification === 'failed') r.flags.push('commit-invalid');
  }

  // Duplicates: newest submission for the same group/week (or student/week) wins.
  const keyOf = (r) => (r.type === 'weekly' ? `w|${r.groupId}|${r.week}` : `i|${r.groupId}|${r.author.toLowerCase()}|${r.week}`);
  const latest = new Map();
  for (const r of reports) {
    const prev = latest.get(keyOf(r));
    if (!prev || Date.parse(r.createdAt) >= Date.parse(prev.createdAt)) latest.set(keyOf(r), r);
  }
  for (const r of reports) {
    const win = latest.get(keyOf(r));
    r.duplicate = win !== r;
    if (r.duplicate) { r.supersededBy = win.issue; r.flags.push('duplicate'); }
  }

  reports.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  groups.sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
  const studentList = applyStudentList(groups, students);

  return {
    schema: 1,
    generatedAt: now.toISOString(),
    sample,
    repo,
    repoUrl: `https://github.com/${repo}`,
    config,
    currentWeek: currentWeek(config, now),
    semesterComplete: semesterComplete(config, now),
    groups,
    reports,
    marks,
    markIssues,
    rejected,
    studentList,
    _reactions: reactions,
  };
}

function resolveMarks({ contexts, byIssue, groupMap, config, botLogin }) {
  const max = Number(config.marksPerWeek) || 10;
  const found = [];
  for (const ctx of contexts) {
    for (const c of byIssue.get(ctx.issue) || []) {
      if (!c.user || c.user.login === botLogin || !isFaculty(c, config)) continue;
      let cmd = parseMarksCommand(c.body);
      if (!cmd && ctx.type === 'individual') {
        const f = parseFacultyCommand(c.body);
        if (f && f.score !== null) cmd = { week: null, single: { value: f.score, outOf: f.outOf }, entries: [], errors: [] };
      }
      if (cmd) found.push({ ctx, c, cmd });
    }
  }
  found.sort((a, b) => Date.parse(a.c.created_at) - Date.parse(b.c.created_at) || (a.c.id || 0) - (b.c.id || 0));

  const map = new Map();
  const markIssues = [];
  const reactions = [];
  for (const { ctx, c, cmd } of found) {
    const problems = [];
    const login = c.user.login;
    const g = groupMap.get(ctx.groupId);
    if (!g) problems.push(`group "${ctx.groupId || '?'}" is not registered`);
    else if (!canAssess(c, g, config)) problems.push(`${login} is not the assessing faculty for ${g.id}${g.faculty ? ` (assigned: ${g.faculty.name})` : ''}`);
    else {
      const week = cmd.week !== null ? cmd.week : ctx.week;
      if (!(week >= 1 && week <= config.totalWeeks)) problems.push(`week is missing or invalid — write "/marks week N" (1–${config.totalWeeks})`);
      else {
        const entries = cmd.entries.map((e) => ({ ...e, member: findMember(g, e.who) }));
        if (cmd.single) {
          if (ctx.type === 'individual') entries.unshift({ who: ctx.author, value: cmd.single.value, outOf: cmd.single.outOf, member: findMember(g, ctx.author) });
          else problems.push('give marks per student, one line each: "ROLL-NO: marks"');
        }
        if (!entries.length && !cmd.single) problems.push('no student marks found under /marks');
        for (const e of entries) {
          const outOf = e.outOf || max;
          if (!e.member) { problems.push(`"${e.who}" is not a member of ${g.id} (use roll number or GitHub username)`); continue; }
          if (!(e.value >= 0 && e.value <= outOf)) { problems.push(`${e.who}: ${e.value} is outside 0–${outOf}`); continue; }
          const key = memberKey(e.member);
          map.set(`${key}|${week}`, {
            student: key, roll: e.member.roll, name: e.member.name, groupId: g.id, week,
            value: Math.round((e.value / outOf) * max * 100) / 100, raw: e.value, outOf,
            by: login, at: c.created_at, issue: ctx.issue, url: c.html_url || null,
          });
        }
      }
      for (const err of cmd.errors) problems.push(`could not read "${String(err).slice(0, 60)}"`);
    }
    if (problems.length) markIssues.push({ issue: ctx.issue, issueUrl: ctx.url || null, groupId: ctx.groupId, by: login, at: c.created_at, url: c.html_url || null, problems });
    if (c.id) reactions.push({ commentId: c.id, content: problems.length ? 'confused' : '+1', has: !!(c.reactions && c.reactions[problems.length ? 'confused' : '+1'] > 0) });
  }
  const marks = [...map.values()].sort((a, b) => a.groupId.localeCompare(b.groupId, 'en', { numeric: true }) || a.student.localeCompare(b.student) || a.week - b.week);
  return { marks, markIssues, reactions };
}

function desiredLabels(item, kind) {
  const set = new Set();
  if (item.remarks && item.remarks.length) set.add('reviewed');
  if (kind === 'group') {
    if (item.flags.length) set.add('needs-attention');
    return set;
  }
  if (item.flags.some((f) => ATTENTION_FLAGS.includes(f))) set.add('needs-attention');
  else if (item.verification === 'verified') set.add('verified');
  if (item.late) set.add('late');
  if (item.review && item.review.status === 'approved') set.add('approved');
  if (item.review && item.review.status === 'revise') set.add('needs-revision');
  return set;
}

module.exports = {
  DEFAULT_BOT, BOT_MARKER, TYPE_LABELS, MANAGED_LABELS, EXCLUDE_LABELS, FORM_LABELS, FLAG_TEXT,
  slug, parseIssueForm, renderFormBody, normalizeGroupId, parseMembers, parseCommits, parseDate, parseRepo,
  parseNumber, parseFacultyCommand, classifyIssue, isExcluded, labelNames, weekDueDate, weekRange, isLate,
  currentWeek, encodeData, decodeData, findBotComment, isFaculty, extractRemarks, renderBotComment,
  semesterComplete, milestoneList, normalizeMilestone, parseDecision, parseRemoveCommand, findRemovals,
  facultyConfig, facultyForGroup, canAssess, memberKey, findMember, parseMarksCommand, resolveMarks,
  parseRegistration, parseReport, isMember, buildDataset, desiredLabels, groupComments,
  splitCsvLine, parseStudentList, applyStudentList,
};
