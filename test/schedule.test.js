'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const core = require('../scripts/lib/core');
const Schedule = require('../web/schedule');

const real = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config.json'), 'utf8'));
// M1 and M2 share 24–26 December, and 14 March is between M2 and M3.
const cfg = {
  timezone: '+05:30', faculty: ['prof-x'],
  milestones: [
    { name: 'Problem definition', maxMarks: 10, startDate: '2026-12-15', endDate: '2026-12-26' },
    { name: 'Literature survey', short: 'Survey', maxMarks: 5, startDate: '2026-12-24', endDate: '2027-03-13' },
    { name: 'Report', maxMarks: 10, startDate: '2027-03-15', endDate: '2027-03-31' },
  ],
};
const noon = (d) => new Date(`${d}T06:30:00Z`); // 12:00 in India

test('config.json: five dated milestones in order, nothing left of the old week settings', () => {
  const list = Schedule.milestones(real);
  assert.equal(list.length, 5);
  assert.deepEqual(Schedule.validate(list), []);
  for (const k of ['totalWeeks', 'graceDays', 'weekSchedule']) assert.equal(k in real, false);
});

test('milestones: number, short name, marks, dates and description; bad dates and plain names have no dates', () => {
  assert.deepEqual(Schedule.milestones(cfg)[1], { n: 2, name: 'Literature survey', short: 'Survey', max: 5, start: '2026-12-24', end: '2027-03-13', description: [] });
  assert.deepEqual(Schedule.milestones({ milestones: ['A', { name: 'B', startDate: '2027-02-31', endDate: 'soon' }] }).map((m) => [m.n, m.name, m.short, m.max, m.start, m.end]),
    [[1, 'A', 'A', 0, null, null], [2, 'B', 'B', 0, null, null]]);
  assert.deepEqual(Schedule.milestones({}), []);
});

test('current milestone: M1 until its last day although M2 has started, then M2; in a gap, the one before it', () => {
  const at = (d) => Schedule.current(cfg, noon(d));
  assert.deepEqual(['2026-12-14', '2026-12-15', '2026-12-24', '2026-12-26', '2026-12-27', '2027-03-13', '2027-03-14', '2027-03-15', '2027-06-01'].map(at), [0, 1, 1, 1, 2, 2, 2, 3, 3]);
  // The date is the one in the semester's timezone: 26 Dec 19:00 UTC is already 27 Dec in India.
  assert.equal(Schedule.current(cfg, new Date('2026-12-26T18:00:00Z')), 1);
  assert.equal(Schedule.current(cfg, new Date('2026-12-26T19:00:00Z')), 2);
  assert.equal(Schedule.complete(cfg, noon('2027-03-31')), false);
  assert.equal(Schedule.complete(cfg, noon('2027-04-01')), true);
  assert.equal(Schedule.complete({ milestones: ['A'] }, noon('2027-04-01')), false);
});

test('the editor allows milestones to share days, and refuses missing, reversed or out-of-order dates', () => {
  const l = (...dates) => dates.map(([start, end], i) => ({ n: i + 1, start, end }));
  assert.deepEqual(Schedule.validate(l(['2026-12-15', '2026-12-26'], ['2026-12-24', '2027-01-13'])), []);
  assert.match(Schedule.validate(l(['2026-12-15', ''])).join(), /M1: choose both dates/);
  assert.match(Schedule.validate(l(['2026-12-15', '2026-12-26'], ['2027-01-13', '2026-12-24'])).join(), /M2: the last date is before the first date/);
  assert.match(Schedule.validate(l(['2026-12-15', '2026-12-26'], ['2026-12-10', '2027-01-13'])).join(), /M2 starts before M1 starts/);
  assert.match(Schedule.validate(l(['2026-12-15', '2026-12-26'], ['2026-12-20', '2026-12-24'])).join(), /M2 ends before M1 ends/);
});

test('the sync: a report is due on its milestone\'s last date, in the semester\'s timezone', () => {
  const reg = { number: 1, title: '[Registration] G01', html_url: 'u/1', state: 'open', labels: [{ name: 'group-registration' }], user: { login: 'x' }, created_at: '2026-12-15T05:00:00Z',
    body: core.renderFormBody(core.FORM_LABELS.registration, { group_number: 'G01', project_title: 'P', group_members: '1 | Alice | alice' }) };
  const rep = (n, type, ms, created) => ({ number: n, title: `[${type}]`, html_url: `u/${n}`, state: 'open', labels: [{ name: core.TYPE_LABELS[type] }], user: { login: 'alice' }, created_at: created,
    body: core.renderFormBody(core.FORM_LABELS[type], { group_number: 'G01', milestone_number: ms, report_date: '2026-12-26' }) });
  const issues = [reg,
    rep(2, 'group', 'M1 · Problem definition', '2026-12-26T18:00:00Z'), // 23:30 on 26 Dec in India
    rep(3, 'individual', '1', '2026-12-26T19:00:00Z'), // 00:30 on 27 Dec
    rep(4, 'individual', 'Milestone 2', '2026-12-26T19:00:00Z'),
    rep(5, 'individual', '7', '2026-12-26T19:00:00Z'),
    rep(6, 'individual', '', '2026-12-26T19:00:00Z')];
  const ds = core.buildDataset({ issues, comments: [], config: cfg, repo: 'o/r', now: noon('2026-12-27') });
  const by = Object.fromEntries(ds.reports.map((r) => [r.issue, r]));
  assert.deepEqual([2, 3, 4].map((n) => [by[n].milestone, by[n].dueDate, by[n].late]), [[1, '2026-12-26', false], [1, '2026-12-26', true], [2, '2027-03-13', false]]);
  for (const n of [5, 6]) { assert.ok(by[n].flags.includes('invalid-milestone')); assert.equal(by[n].dueDate, null); assert.equal(by[n].late, false); }
  assert.equal(ds.currentMilestone, 2);
  assert.equal(ds.semesterComplete, false);
  // When the admin moves a milestone's last date, lateness and the bot's comment follow.
  const later = core.buildDataset({ issues, comments: [], config: { ...cfg, milestones: [{ ...cfg.milestones[0], endDate: '2026-12-28' }, ...cfg.milestones.slice(1)] }, repo: 'o/r', now: noon('2026-12-27') });
  const r3 = later.reports.find((r) => r.issue === 3);
  assert.equal(r3.late, false);
  assert.notEqual(r3.verifyHash, by[3].verifyHash);
  const v = { repo: null, repoStatus: 'none', commits: [], activity: null, checkedAt: 'x' };
  assert.match(core.renderBotComment(by[3], ds.groups[0], v, cfg), /\| Milestone \/ due date \| ⚠️ M1 · Problem definition · due 2026-12-26 · \*\*late\*\* \|/);
  assert.match(core.renderBotComment(by[5], ds.groups[0], v, cfg), /\| Milestone \| ⚠️ "7" is not between 1 and 3 \|/);
});

test('records from before 24 Dec 2026, when reports were weekly: week 1 is M1', () => {
  // The body and label of a real group report sent with the old form.
  const old = (n, label, login, week, extra = '') => ({ number: n, title: `[Weekly] G02 · Week ${week}`, html_url: `u/${n}`, state: 'open', labels: label ? [{ name: label }] : [], user: { login }, created_at: '2026-12-23T10:00:00Z',
    body: `### Group number\n\nG02\n\n### Week number\n\n${week}\n\n### Report date\n\n2026-12-23\n\n### Activities completed\n\n- Chose the topic\n\n### Milestone achieved\n\nProject Selection & Problem definition (15 Dec – 23 Dec)\n\n### Milestone details\n\nLink\n\n### Git commit IDs\n\nabc1234${extra}` });
  const reg = { number: 1, title: '[Registration] G02', html_url: 'u/1', state: 'open', labels: [{ name: 'group-registration' }], user: { login: 'x' }, created_at: '2026-12-15T05:00:00Z',
    body: core.renderFormBody(core.FORM_LABELS.registration, { group_number: 'G02', project_title: 'P', group_members: '1 | Alice | alice\n2 | Bob | bob' }) };
  const newer = { ...old(4, 'group-report', 'bob', 1), created_at: '2026-12-24T10:00:00Z',
    body: core.renderFormBody(core.FORM_LABELS.group, { group_number: 'G02', milestone_number: 'M1 · Problem definition', report_date: '2026-12-24' }) };
  const comments = [{ id: 9, issue_number: 1, user: { login: 'prof-x' }, author_association: 'NONE', created_at: '2026-12-23T00:00:00Z', body: '/deadline week 1 2026-12-28\nWeek 1 deadline: 28 Dec 2026 — for the group report and every member\'s individual task.' }];
  const ds = core.buildDataset({ issues: [reg, old(2, 'weekly-report', 'alice', 1), old(3, 'individual-report', 'bob', 1), newer, old(5, null, 'alice', 3)], comments, config: cfg, repo: 'o/r', now: noon('2026-12-27') });
  const by = Object.fromEntries(ds.reports.map((r) => [r.issue, r]));
  assert.deepEqual([by[2].type, by[2].milestone, by[2].activities, by[2].milestoneDetails, by[2].dueDate], ['group', 1, '- Chose the topic', 'Link', '2026-12-28']);
  assert.deepEqual([by[3].type, by[3].milestone], ['individual', 1]);
  assert.equal(by[4].takenBy, 'alice'); // her old report still holds the group report for M1
  assert.deepEqual([by[5].type, by[5].milestone], ['group', null]); // any other week: the bot asks for the milestone
  assert.ok(by[5].flags.includes('invalid-milestone'));
  assert.deepEqual(Object.keys(ds.deadlines.G02), ['1']);
  assert.deepEqual(ds.markIssues, []);
});
