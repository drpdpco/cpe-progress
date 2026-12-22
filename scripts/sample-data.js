#!/usr/bin/env node
'use strict';
/**
 * Generates a realistic, clearly-labelled SAMPLE dataset for the dashboard's demo mode.
 * It fabricates GitHub-shaped issues and comments and runs them through the exact same
 * parser/builder as the real sync, so it doubles as an end-to-end test of the pipeline.
 *
 *   node scripts/sample-data.js [--out web/sample-data.json]
 */
const fs = require('node:fs');
const path = require('node:path');
const core = require('./lib/core');

const outIdx = process.argv.indexOf('--out');
const out = outIdx > -1 ? process.argv[outIdx + 1] : 'web/sample-data.json';
const root = path.resolve(__dirname, '..');
const baseConfig = JSON.parse(fs.readFileSync(path.join(root, 'config.json'), 'utf8'));

let seed = 20260601;
const rand = () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = (arr) => arr[Math.floor(rand() * arr.length)];
const hex = (n) => Array.from({ length: n }, () => '0123456789abcdef'[Math.floor(rand() * 16)]).join('');
const DAY = 864e5;

const now = new Date();
const startMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - (8 * 7 + 3) * DAY;
// The demo semester starts ~8 weeks ago; move the milestone dates by the same amount.
const shift = startMs - Date.parse(`${baseConfig.semesterStart}T00:00:00Z`);
const moved = (iso) => (iso ? new Date(Date.parse(`${iso}T00:00:00Z`) + shift).toISOString().slice(0, 10) : iso);
const config = {
  ...baseConfig,
  semesterStart: new Date(startMs).toISOString().slice(0, 10),
  semesterEnd: baseConfig.weekSchedule && baseConfig.weekSchedule.length ? moved(baseConfig.semesterEnd) : new Date(startMs + (7 * baseConfig.totalWeeks - 1) * DAY).toISOString().slice(0, 10),
  milestones: baseConfig.milestones.map((m) => (typeof m === 'string' ? m : { ...m, startDate: moved(m.startDate), endDate: moved(m.endDate) })),
  weekSchedule: (baseConfig.weekSchedule || []).map((x) => ({ ...x, start: moved(x.start), end: moved(x.end) })),
  admins: ['hod-demo'],
  faculty: [
    { github: 'kulkarni-demo', name: 'Prof. S. Kulkarni', groups: ['G01', 'G02', 'G03', 'G04'] },
    { github: 'mehta-demo', name: 'Dr. A. Mehta', groups: ['G05', 'G06', 'G07', 'G08'] },
    { github: 'joshi-demo', name: 'Prof. N. Joshi', groups: ['G09', 'G10', 'G11', 'G12'] },
    { github: 'iyer-demo', name: 'Dr. P. Iyer', groups: ['G13', 'G14', 'G15', 'G16', 'G17'] },
  ],
};
const MSL = core.milestoneList(config);
const MS = MSL.map((m) => m.name);
// activity text per milestone (index into ACTIVITY)
const ACT_OF = [0, 1, 2, 5, 8];
const facultyOf = (gid) => config.faculty.find((f) => f.groups.includes(gid));
const curWeek = core.currentWeek(config, now);

const FIRST = ['Aarav', 'Diya', 'Vivaan', 'Ananya', 'Aditya', 'Isha', 'Kabir', 'Meera', 'Arjun', 'Saanvi', 'Rohan', 'Kavya', 'Ishaan', 'Riya', 'Yash', 'Pooja', 'Om', 'Sneha', 'Harsh', 'Nidhi', 'Dev', 'Tanvi', 'Neel', 'Krisha', 'Parth', 'Jiya', 'Manav', 'Hetvi', 'Rudra', 'Aditi', 'Jay', 'Khushi'];
const LAST = ['Patel', 'Shah', 'Mehta', 'Desai', 'Joshi', 'Trivedi', 'Pandya', 'Bhatt', 'Kulkarni', 'Iyer', 'Rao', 'Nair', 'Chauhan', 'Parmar', 'Solanki', 'Vyas'];
const PROJECTS = [
  ['Smart Attendance System using Face Recognition', 'Computer Vision'],
  ['Crop Disease Detection from Leaf Images', 'Artificial Intelligence / Machine Learning'],
  ['Blockchain-based Academic Certificate Verification', 'Blockchain'],
  ['Campus Event Management Mobile App', 'Mobile Application'],
  ['IoT-based Smart Parking System', 'Internet of Things'],
  ['AI Chatbot for College Admission Queries', 'Natural Language Processing'],
  ['Online Exam Proctoring with Anomaly Detection', 'Artificial Intelligence / Machine Learning'],
  ['Hostel & Mess Management Web Portal', 'Web Application'],
  ['Library Book Recommendation Engine', 'Data Science / Analytics'],
  ['Phishing URL Detection Browser Extension', 'Cyber Security'],
  ['Serverless Alumni Networking Platform', 'Cloud Computing'],
  ['Sign Language to Text Translator', 'Computer Vision'],
  ['Smart Energy Meter with Usage Analytics', 'Internet of Things'],
  ['Fake News Detection for Regional Languages', 'Natural Language Processing'],
  ['Placement Preparation & Mock Interview Portal', 'Web Application'],
  ['Medicine Reminder & Pharmacy Locator App', 'Mobile Application'],
  ['Decentralised Voting System for Student Elections', 'Blockchain'],
];
const COMMIT_MSGS = ['Add login and registration pages', 'Set up project structure and CI', 'Implement REST API for reports', 'Fix validation bug in form', 'Add unit tests for core module',
  'Integrate dataset preprocessing pipeline', 'Train baseline CNN model', 'Design database schema', 'Add dashboard charts', 'Refactor authentication middleware', 'Write SRS document draft',
  'Add UML diagrams', 'Connect sensors to MQTT broker', 'Deploy to staging server', 'Improve model accuracy with augmentation', 'Update README and setup guide'];
const ACTIVITY = [
  ['Surveyed 12 research papers on the problem domain', 'Finalised problem statement with guide', 'Identified gaps in existing systems'],
  ['Prepared Software Requirements Specification (SRS)', 'Listed functional and non-functional requirements', 'Conducted stakeholder interviews'],
  ['Drew system architecture and data-flow diagrams', 'Created use-case, class and sequence diagrams', 'Designed database schema (ER diagram)'],
  ['Built Figma wireframes for all screens', 'Reviewed prototype with guide and incorporated feedback'],
  ['Implemented authentication module', 'Developed core processing module', 'Wrote REST APIs and connected front-end'],
  ['Integrated front-end with back-end services', 'Resolved merge conflicts and module interface issues'],
  ['Wrote unit and integration tests', 'Performed user acceptance testing with 15 students', 'Fixed 9 reported bugs'],
  ['Deployed application on cloud server', 'Configured domain, HTTPS and CI/CD pipeline'],
  ['Drafted project report chapters 1–4', 'Prepared plagiarism check and formatting'],
  ['Prepared final presentation slides and demo video'],
];
const REMARKS = ['Good progress. Keep the commit history granular and meaningful.', 'Literature survey is thin — add at least 5 recent IEEE papers.',
  'Well-structured SRS. Add measurable non-functional requirements.', 'Diagrams look good; correct the cardinality in the ER diagram.',
  'Commit messages are vague. Follow the "verb + what" convention.', 'Excellent work this week. Demo the module in the next review.',
  'Work distribution seems uneven — ensure every member commits code.', 'Please attach test results / screenshots in the next report.',
  'Submitted late. Adhere to the weekly deadline.', 'Integration approach is sound. Plan for load testing.'];

const issues = [];
const comments = [];
let num = 0;
let cid = 1000;
const at = (ms) => new Date(Math.min(ms, now.getTime() - 3600e3)).toISOString();
const mkIssue = (type, title, values, login, createdMs) => {
  num++;
  const issue = {
    number: num, title, html_url: null, state: 'open', state_reason: null,
    labels: [{ name: core.TYPE_LABELS[type] }], user: { login },
    body: core.renderFormBody(core.FORM_LABELS[type], values), created_at: at(createdMs), updated_at: at(createdMs),
  };
  issues.push(issue);
  return issue;
};
const mkComment = (issue, login, body, ms, assoc = 'NONE') => comments.push({
  id: cid++, issue_number: issue.number, user: { login }, author_association: assoc, body, created_at: at(ms), updated_at: at(ms), html_url: null,
});

const groups = PROJECTS.map(([title, domain], gi) => {
  const id = `G${String(gi + 1).padStart(2, '0')}`;
  const size = 4 + (gi % 3 === 1 ? 1 : 0);
  const members = Array.from({ length: size }, (_, k) => {
    const n = gi * 5 + k;
    const first = FIRST[n % FIRST.length];
    const last = LAST[(n * 7 + gi) % LAST.length];
    return { roll: `22CE${String(n + 1).padStart(3, '0')}`, name: `${first} ${last}`, github: `${first}-${last}-${n + 1}`.toLowerCase() };
  });
  const owner = `${members[0].github}`;
  const reg = mkIssue('registration', `[Registration] ${id} · ${title}`, {
    group_number: id, project_title: title, project_domain: domain, division: gi < 9 ? 'A' : 'B',
    github_repository_url: `https://github.com/${owner}/${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 30)}`,
    group_members: members.map((m) => `${m.roll} | ${m.name} | ${m.github}`).join('\n'),
    project_abstract: `This project, "${title}", addresses a real problem faced by students and staff on campus. The team will design, implement and evaluate a working prototype, documenting each phase of the software development life cycle.`,
  }, members[0].github, startMs + (gi % 3) * DAY + 10 * 3600e3);
  return { id, title, members, reg, fac: facultyOf(id).github, diligence: 0.72 + rand() * 0.26, skill: members.map(() => 5.5 + rand() * 3.5) };
});
mkComment(groups[0].reg, groups[0].fac, '/remark Project approved. Scope is appropriate for a 15-week capstone.', startMs + 4 * DAY);
mkComment(groups[4].reg, groups[4].fac, '/remark Approved. Procure the hardware (sensors, ESP32) before week 4.', startMs + 4 * DAY);

for (const g of groups) {
  for (let w = 1; w <= curWeek; w++) {
    // the week's last day and deadline follow the week schedule (web/schedule.js)
    const weekEnd = Date.parse(`${core.weekRange(config, w).end}T00:00:00Z`);
    const dueEnd = Date.parse(`${core.weekDueDate(config, w)}T00:00:00Z`);
    const isCurrent = w === curWeek;
    if (isCurrent && rand() < 0.5) continue; // current week: only some groups have submitted yet
    if (!isCurrent && rand() > g.diligence + 0.08) continue; // missed week
    const late = !isCurrent && rand() < 0.13;
    const created = late ? dueEnd + (1 + Math.floor(rand() * 3)) * DAY + 5 * 3600e3 : weekEnd - Math.floor(rand() * 3) * DAY + 15 * 3600e3;
    // milestone being worked on this week, and the one (if any) whose planned window ends now (sometimes a week late)
    const cur = Math.max(0, MSL.findIndex((m) => w >= m.from && w <= m.to));
    const mIdx = ACT_OF[cur] ?? 0;
    const g0 = g.done || (g.done = new Set());
    const finishing = MSL.findIndex((m, i) => !g0.has(i) && (w === m.to || (w === m.to + 1 && rand() < 0.9)) && rand() < 0.88);
    if (finishing > -1) g0.add(finishing);
    const milestone = finishing > -1 ? core.milestoneOption(MSL[finishing]) : 'No new milestone this week';
    const shas = Array.from({ length: 1 + Math.floor(rand() * 3) }, () => hex(40));
    const submitter = g.id === 'G03' && w === 4 ? 'outsider-demo' : pick(g.members).github;
    const reportDate = new Date(Math.min(created, weekEnd)).toISOString().slice(0, 10);
    const fields = {
      group_number: g.id, week_number: String(w), report_date: reportDate,
      activities_completed: ACTIVITY[mIdx].map((a) => `- ${a}`).join('\n'),
      milestone_achieved: milestone,
      milestone_details: milestone.startsWith('No') ? '' : `Completed "${core.normalizeMilestone(milestone)}" and reviewed it with the guide.`,
      git_commit_ids: shas.map((s) => s.slice(0, rand() < 0.5 ? 7 : 40)).join('\n'),
      declaration: '- [X] This report was discussed and agreed upon by all group members.',
    };
    const issue = mkIssue('weekly', `[Weekly] ${g.id} · Week ${w}`, fields, submitter, created);
    issue._shas = shas;
    // Group report lock: a second member of G02 also submits week 3 a few hours later; the bot does not count it.
    if (g.id === 'G02' && w === 3) {
      const other = g.members.find((x) => x.github !== submitter);
      if (other) mkIssue('weekly', `[Weekly] ${g.id} · Week ${w}`, fields, other.github, created + 3 * 3600e3)._shas = shas;
    }
    issue._bad = g.id === 'G06' && w === 2;
    if (!isCurrent && rand() < 0.72) {
      const text = late ? REMARKS[8] : pick(REMARKS);
      const score = 6 + Math.floor(rand() * 5);
      const decision = rand() < 0.1 ? '/revise' : '/approve';
      mkComment(issue, g.fac, `${decision}\n/score ${score}\n/remark ${decision === '/revise' ? 'Commit IDs do not match the activities. Update the report.' : text}`, created + (1 + Math.floor(rand() * 3)) * DAY);
    }
    if (rand() < 0.15) mkComment(issue, pick(g.members).github, 'Updated the commit list as discussed in the review.', created + 2 * 3600e3, 'NONE');

    for (const m of g.members) {
      if (rand() > (isCurrent ? 0.4 : g.diligence - 0.05)) continue;
      const icreated = created - Math.floor(rand() * 2) * DAY + Math.floor(rand() * 6) * 3600e3;
      const ishas = Array.from({ length: 1 + Math.floor(rand() * 2) }, () => hex(40));
      const ii = mkIssue('individual', `[Individual] ${g.id} · Week ${w} · ${m.name}`, {
        group_number: g.id, student_name: m.name, roll_number: m.roll, week_number: String(w), report_date: new Date(Math.min(icreated, weekEnd)).toISOString().slice(0, 10),
        tasks_completed: `- ${pick(ACTIVITY[mIdx])}\n- Reviewed teammates' pull requests`,
        module_or_contribution_area: pick(['Front-end', 'Back-end API', 'Database', 'ML model', 'Testing', 'Documentation', 'Hardware / IoT']),
        git_commit_ids: ishas.map((s) => s.slice(0, 7)).join(', '), hours_spent: String(4 + Math.floor(rand() * 10)),
      }, m.github, icreated);
      ii._shas = ishas;
      if (!isCurrent && rand() < 0.75) {
        const rev = rand() < 0.12;
        mkComment(ii, g.fac, rev ? '/revise\n/remark Describe the tasks in more detail and add your own commit IDs.' : `/approve${rand() < 0.4 ? `\n/remark ${pick(REMARKS)}` : ''}`, icreated + 2 * DAY);
      }
      ii._member = m;
    }
  }
}

// SLA marks: one "/marks milestone N" comment per group on its registration issue, for each milestone whose
// marking has opened — nearly all closed milestones are marked, about half of the one open now.
// A student's mark follows their skill and how many of the milestone's weeks they submitted a task for.
const nowMs = now.getTime();
for (const g of groups) {
  for (const ms of MSL.filter((m) => m.max > 0)) {
    const opens = Date.parse(`${ms.start}T00:00:00Z`);
    const ends = Date.parse(`${ms.end}T23:59:59Z`);
    if (opens > nowMs) continue;
    const over = ends < nowMs;
    if (rand() > (over ? 0.93 : 0.5)) continue;
    const wks = Array.from({ length: ms.to - ms.from + 1 }, (_, i) => ms.from + i).filter((w) => w <= curWeek);
    const lines = g.members.map((m, k) => {
      const did = wks.filter((w) => issues.some((i) => i._member === m && i.title.startsWith(`[Individual] ${g.id} · Week ${w} `))).length;
      const share = wks.length ? did / wks.length : 1;
      const v = ms.max * (0.3 + 0.7 * share) * (g.skill[k] / 9) + (rand() - 0.5) * ms.max * 0.1;
      return `${m.roll}: ${Math.max(0, Math.min(ms.max, Math.round(v * 2) / 2))}`;
    });
    const when = over ? ends + (1 + Math.floor(rand() * 3)) * DAY : Math.max(opens + 10 * 3600e3, nowMs - 20 * 3600e3);
    mkComment(g.reg, g.fac, `/marks milestone ${ms.n}\n${lines.join('\n')}`, Math.min(when, nowMs - 3600e3));
  }
}
// A few deliberate mistakes so the "Marking problems" list has something to show.
mkComment(groups[1].reg, groups[6].fac, `/marks milestone 1\n${groups[1].members[0].roll}: 9`, startMs + 12 * DAY);
mkComment(groups[9].reg, groups[9].fac, `/marks milestone 2\n${groups[9].members[0].roll}: 4\n22CE999: 3`, startMs + 26 * DAY);
mkComment(groups[4].reg, groups[4].fac, `/marks week 3\n${groups[4].members[0].roll}: 8`, startMs + 23 * DAY);

// Deadlines: Prof. Kulkarni gave her groups 3 more days for week 6 and set week 10's deadline ahead of time;
// one comment by another teacher has a date before the week starts (shown under marking problems).
const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);
const defaultDueMs = (w) => Date.parse(`${core.weekDueDate(config, w)}T00:00:00Z`);
for (const g of groups.filter((x) => x.fac === 'kulkarni-demo')) {
  mkComment(g.reg, g.fac, `/deadline week 6 ${isoDay(defaultDueMs(6) + 3 * DAY)}\nWeek 6 deadline extended by 3 days.`, startMs + 40 * DAY);
  mkComment(g.reg, g.fac, `/deadline week 10 ${isoDay(defaultDueMs(10) - DAY)}\nWeek 10 deadline: one day earlier than usual.`, nowMs - 2 * DAY);
}
mkComment(groups[5].reg, groups[5].fac, `/deadline week 7 ${isoDay(startMs + 20 * DAY)}`, startMs + 44 * DAY);

// Pass 1: build to learn verify hashes; then fabricate bot verification comments; pass 2: final.
const repo = process.env.GITHUB_REPOSITORY || 'sample/capstone-progress';
const first = core.buildDataset({ issues, comments, config, repo, now });
const issueMap = new Map(issues.map((i) => [i.number, i]));
const gmap = new Map(first.groups.map((g) => [g.id, g]));
for (const r of first.reports) {
  const src = issueMap.get(r.issue);
  const g = gmap.get(r.groupId);
  const shaFor = (input) => (src._shas || []).find((s) => s.startsWith(input)) || input;
  const v = {
    hash: r.verifyHash, checkedAt: new Date(Date.parse(r.createdAt) + 60e3).toISOString(), repo: g && g.repo ? g.repo.fullName : null, repoStatus: g && g.repo ? 'ok' : 'none',
    commits: r.commitIds.map((input, k) => (src._bad && k === 0
      ? { input, sha: input, short: input.slice(0, 7), status: 'not-found', url: null }
      : { input, sha: shaFor(input), short: input.slice(0, 7), status: 'verified', message: pick(COMMIT_MSGS), author: r.studentName || pick(g ? g.members : [{ name: 'Student' }]).name, date: r.createdAt, url: null })),
    activity: r.type === 'weekly' ? 3 + Math.floor(rand() * 25) : 1 + Math.floor(rand() * 8),
  };
  mkComment(src, core.DEFAULT_BOT, core.renderBotComment(r, g, v, config), Date.parse(r.createdAt) + 60e3, 'NONE');
}
// Enrolment / exam seat numbers for the Format K-6 demo (every 11th student left blank on purpose).
const students = groups.flatMap((g) => g.members).map((m, i) => (i % 11 === 5 ? { roll: m.roll, name: m.name, enrolment: '', seat: '' }
  : { roll: m.roll, name: m.name, enrolment: `2200240${m.roll.slice(-3)}`, seat: String(110100 + i) }));
const ds = core.buildDataset({ issues, comments, config, repo, now, sample: true, students });
for (const r of ds.reports) delete r.verifyHash;
delete ds._reactions;
fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
fs.writeFileSync(out, JSON.stringify(ds));
console.log(`Sample data: ${ds.groups.length} groups, ${ds.reports.length} reports, ${ds.marks.length} marks (${ds.markIssues.length} problems), current week ${ds.currentWeek} -> ${out}`);
