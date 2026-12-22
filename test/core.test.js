'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const core = require('../scripts/lib/core');

const config = { semesterStart: '2027-01-04', totalWeeks: 15, graceDays: 2, timezone: '+05:30', faculty: ['prof-x'], milestones: [] };

test('normalizeGroupId accepts common spellings', () => {
  for (const v of ['5', 'G5', 'g-05', 'Group 5', ' G05 ']) assert.equal(core.normalizeGroupId(v), 'G05');
  assert.equal(core.normalizeGroupId('G-101'), 'G101');
  assert.equal(core.normalizeGroupId(''), '');
});

test('parseIssueForm reads only known headings and treats _No response_ as empty', () => {
  const body = '### Group number\n\nG07\n\n### Activities completed\n\n- did a thing\n### not a field\nstill activities\n\n### Milestone details\n\n_No response_';
  const f = core.parseIssueForm(body, core.FORM_LABELS.weekly);
  assert.equal(f.group_number, 'G07');
  assert.match(f.activities_completed, /still activities/);
  assert.equal(f.milestone_details, '');
});

test('renderFormBody round-trips through parseIssueForm', () => {
  const values = { group_number: 'G01', week_number: '3', report_date: '2027-01-20', git_commit_ids: 'abc1234' };
  const f = core.parseIssueForm(core.renderFormBody(core.FORM_LABELS.weekly, values), core.FORM_LABELS.weekly);
  assert.equal(f.group_number, 'G01');
  assert.equal(f.week_number, '3');
  assert.equal(f.activities_completed, '');
});

test('parseMembers handles pipes, commas, @handles, urls, bullets and table headers', () => {
  const m = core.parseMembers([
    '| Roll number | Name | GitHub username |', '|---|---|---|',
    '21CE001 | Aarav Patel | aaravp', '- Diya Shah, 21CE014, @diya-s', '3. https://github.com/kabir99 | Kabir Rao | 21CE020',
  ].join('\n'));
  assert.deepEqual(m, [
    { roll: '21CE001', name: 'Aarav Patel', github: 'aaravp' },
    { roll: '21CE014', name: 'Diya Shah', github: 'diya-s' },
    { roll: '21CE020', name: 'Kabir Rao', github: 'kabir99' },
  ]);
});

test('parseCommits extracts unique SHAs, including from URLs', () => {
  assert.deepEqual(core.parseCommits('abc1234, ABC1234\nhttps://github.com/o/r/commit/0123456789abcdef0123456789abcdef01234567 and 12345'),
    ['abc1234', '0123456789abcdef0123456789abcdef01234567']);
});

test('parseDate supports ISO and Indian formats and rejects bad dates', () => {
  assert.equal(core.parseDate('2027-01-20'), '2027-01-20');
  assert.equal(core.parseDate('20/01/2027'), '2027-01-20');
  assert.equal(core.parseDate('5-2-2027'), '2027-02-05');
  assert.equal(core.parseDate('31/02/2027'), null);
  assert.equal(core.parseDate('next monday'), null);
});

test('parseRepo understands URLs, .git and owner/name', () => {
  assert.equal(core.parseRepo('https://github.com/team/proj.git').fullName, 'team/proj');
  assert.equal(core.parseRepo('https://github.com/team/proj/tree/main').fullName, 'team/proj');
  assert.equal(core.parseRepo('team/proj').fullName, 'team/proj');
  assert.equal(core.parseRepo('gitlab.com/x/y'), null);
});

test('parseFacultyCommand reads multi-line remarks and scores', () => {
  assert.deepEqual(core.parseFacultyCommand('/remark Good work.\nAdd tests.\n/score 8'), { text: 'Good work.\nAdd tests.', score: 8, outOf: 10 });
  assert.deepEqual(core.parseFacultyCommand('/score 4/5'), { text: '', score: 4, outOf: 5 });
  assert.equal(core.parseFacultyCommand('> /remark quoted reply'), null);
  assert.equal(core.parseFacultyCommand('just a comment'), null);
});

test('week due dates, lateness and current week', () => {
  assert.equal(core.weekDueDate(config, 1), '2027-01-12');
  assert.equal(core.isLate('2027-01-12T18:00:00Z', '2027-01-12', '+05:30'), false); // 23:30 IST
  assert.equal(core.isLate('2027-01-12T18:31:00Z', '2027-01-12', '+05:30'), true);
  assert.equal(core.currentWeek(config, new Date('2026-12-01')), 0);
  assert.equal(core.currentWeek(config, new Date('2027-01-11T12:00:00Z')), 2);
  assert.equal(core.currentWeek(config, new Date('2028-01-01')), 15);
});

test('bot data round-trips and forged bot comments are ignored', () => {
  const body = `${core.BOT_MARKER}\n<!-- cpe-data:${core.encodeData({ hash: 'h', x: '-->' })} -->`;
  assert.deepEqual(core.decodeData(body), { hash: 'h', x: '-->' });
  const forged = { user: { login: 'student' }, body };
  const real = { user: { login: core.DEFAULT_BOT }, body };
  assert.equal(core.findBotComment([forged]), null);
  assert.equal(core.findBotComment([forged, real]), real);
});

function fixture() {
  const reg = (n, gid, login, members) => ({
    number: n, title: `[Registration] ${gid}`, html_url: `u/${n}`, state: 'open', labels: [{ name: 'group-registration' }], user: { login },
    created_at: '2027-01-04T05:00:00Z', updated_at: '2027-01-04T05:00:00Z',
    body: core.renderFormBody(core.FORM_LABELS.registration, { group_number: gid, project_title: 'P', github_repository_url: 'https://github.com/t/p', group_members: members }),
  });
  const weekly = (n, gid, week, login, created, extra = {}) => ({
    number: n, title: `[Weekly] ${gid}`, html_url: `u/${n}`, state: 'open', labels: [{ name: 'weekly-report' }], user: { login }, created_at: created, updated_at: created, ...extra,
    body: core.renderFormBody(core.FORM_LABELS.weekly, { group_number: gid, week_number: String(week), report_date: '2027-01-09', git_commit_ids: 'abc1234' }),
  });
  return [
    reg(1, 'G01', 'alice', '1 | Alice | alice\n2 | Bob | bob'),
    reg(2, 'g1', 'mallory', '9 | M | mallory'), // duplicate registration
    weekly(3, 'G01', 1, 'bob', '2027-01-09T10:00:00Z'),
    weekly(4, 'G01', 2, 'mallory', '2027-01-25T10:00:00Z'), // late + not member
    weekly(5, 'G01', 1, 'alice', '2027-01-10T10:00:00Z'), // not counted: bob already holds week 1
    weekly(6, 'G09', 1, 'zed', '2027-01-10T10:00:00Z'), // unknown group
    weekly(7, 'G01', 3, 'bob', '2027-01-20T10:00:00Z', { state: 'closed', state_reason: 'not_planned' }), // excluded
  ];
}

test('buildDataset validates reports, detects duplicates and collects faculty remarks', () => {
  const comments = [
    { issue_number: 3, user: { login: 'prof-x' }, author_association: 'NONE', body: '/remark Nice\n/score 9', created_at: '2027-01-11T00:00:00Z' },
    { issue_number: 3, user: { login: 'bob' }, author_association: 'COLLABORATOR', body: '/remark I grade myself 10', created_at: '2027-01-11T00:00:00Z' },
    { issue_number: 1, user: { login: 'owner' }, author_association: 'OWNER', body: '/remark Approved', created_at: '2027-01-05T00:00:00Z' },
  ];
  const ds = core.buildDataset({ issues: fixture(), comments, config, repo: 'o/r', now: new Date('2027-01-26T00:00:00Z') });
  assert.equal(ds.groups.length, 1);
  assert.equal(ds.groups[0].remarks[0].text, 'Approved');
  assert.equal(ds.rejected.length, 1);
  assert.match(ds.rejected[0].reason, /Duplicate/);
  const by = Object.fromEntries(ds.reports.map((r) => [r.issue, r]));
  assert.equal(by[7], undefined);
  assert.deepEqual(by[3].remarks.map((r) => r.by), ['prof-x']);
  assert.equal(by[3].duplicate, false);
  assert.equal(by[5].duplicate, true);
  assert.equal(by[5].supersededBy, 3);
  assert.equal(by[5].takenBy, 'bob');
  assert.ok(by[5].flags.includes('group-taken'));
  assert.ok(by[4].flags.includes('late'));
  assert.ok(by[4].flags.includes('not-member'));
  assert.ok(by[6].flags.includes('unknown-group'));
  assert.equal(by[5].verification, 'pending');
  assert.equal(ds.currentWeek, 4);
});

test('group report lock: the first member to submit holds the week, later reports by others are not counted', () => {
  const reg = { number: 1, title: '[Registration] G01', html_url: 'u/1', state: 'open', labels: [{ name: 'group-registration' }], user: { login: 'alice' },
    created_at: '2027-01-04T05:00:00Z', updated_at: '2027-01-04T05:00:00Z',
    body: core.renderFormBody(core.FORM_LABELS.registration, { group_number: 'G01', project_title: 'P', github_repository_url: 'https://github.com/t/p', group_members: '1 | Alice | alice\n2 | Bob | bob\n3 | Cara | cara' }) };
  const rep = (n, kind, week, login, created, extra = {}) => ({
    number: n, title: `[${kind}] G01`, html_url: `u/${n}`, state: 'open', labels: [{ name: kind === 'Weekly' ? 'weekly-report' : 'individual-report' }],
    user: { login }, created_at: created, updated_at: created, ...extra,
    body: kind === 'Weekly'
      ? core.renderFormBody(core.FORM_LABELS.weekly, { group_number: 'G01', week_number: String(week), report_date: '2027-01-09', git_commit_ids: 'abc1234' })
      : core.renderFormBody(core.FORM_LABELS.individual, { group_number: 'G01', student_name: login, week_number: String(week), report_date: '2027-01-09', tasks_completed: 'x', git_commit_ids: 'abc1234' }),
  });
  const issues = [reg,
    rep(10, 'Weekly', 1, 'mallory', '2027-01-08T10:00:00Z'), // not a member: does not take the week
    rep(11, 'Weekly', 1, 'bob', '2027-01-09T10:00:00Z'), // first member: holds week 1
    rep(12, 'Weekly', 1, 'alice', '2027-01-09T11:00:00Z'), // blocked
    rep(13, 'Weekly', 1, 'bob', '2027-01-10T10:00:00Z'), // holder resubmits: newest of bob's counts
    rep(14, 'Individual', 1, 'alice', '2027-01-09T12:00:00Z'), // individual tasks are not affected
    rep(15, 'Individual', 1, 'cara', '2027-01-09T12:30:00Z'),
  ];
  const ds = core.buildDataset({ issues, config, repo: 'o/r', now: new Date('2027-01-26T00:00:00Z') });
  const by = Object.fromEntries(ds.reports.map((r) => [r.issue, r]));
  assert.equal(by[13].duplicate, false);
  assert.equal(by[11].duplicate, true);
  assert.equal(by[11].takenBy, undefined);
  assert.equal(by[12].duplicate, true);
  assert.equal(by[12].supersededBy, 13);
  assert.equal(by[12].takenBy, 'bob');
  assert.equal(by[12].takenIssue, 11);
  assert.ok(by[12].flags.includes('group-taken'));
  assert.ok(by[10].flags.includes('group-taken') && by[10].duplicate);
  assert.equal(by[14].duplicate, false);
  assert.equal(by[15].duplicate, false);
  const body = core.renderBotComment(by[12], ds.groups[0], { repo: 't/p', repoStatus: 'ok', commits: [], activity: null, checkedAt: 'x' }, config);
  assert.match(body, /already submitted by `bob` in #11/);
  assert.match(body, /not counted/);

  // If the teacher removes bob's reports (closed as not planned), the week opens again: alice's report counts.
  for (const n of [11, 13]) Object.assign(issues.find((i) => i.number === n), { state: 'closed', state_reason: 'not_planned' });
  const ds2 = core.buildDataset({ issues, config, repo: 'o/r', now: new Date('2027-01-26T00:00:00Z') });
  const r12 = ds2.reports.find((r) => r.issue === 12);
  assert.equal(r12.duplicate, false);
  assert.equal(r12.takenBy, undefined);
  assert.notEqual(r12.verifyHash, by[12].verifyHash); // the bot rewrites its comment on #12
});

test('bot verification is applied only when the hash still matches', () => {
  const issues = fixture();
  const ds1 = core.buildDataset({ issues, config, repo: 'o/r' });
  const r = ds1.reports.find((x) => x.issue === 5);
  const v = { hash: r.verifyHash, checkedAt: 'now', repo: 't/p', repoStatus: 'ok', activity: 4,
    commits: [{ input: 'abc1234', sha: 'abc1234ff', short: 'abc1234', status: 'verified', message: 'm', url: 'x' }] };
  const comments = [{ issue_number: 5, user: { login: core.DEFAULT_BOT }, body: core.renderBotComment(r, ds1.groups[0], v, config) }];
  const ds2 = core.buildDataset({ issues, comments, config, repo: 'o/r' });
  const r2 = ds2.reports.find((x) => x.issue === 5);
  assert.equal(r2.verification, 'verified');
  assert.equal(r2.activityCount, 4);
  assert.deepEqual([...core.desiredLabels(r2, 'report')], ['verified']);
  // Editing the commit list invalidates the cached verification.
  issues.find((i) => i.number === 5).body = issues.find((i) => i.number === 5).body.replace('abc1234', 'def5678');
  const ds3 = core.buildDataset({ issues, comments, config, repo: 'o/r' });
  assert.equal(ds3.reports.find((x) => x.issue === 5).verification, 'pending');
});

test('renderBotComment neutralises mentions and table-breaking text', () => {
  const r = { type: 'weekly', groupId: 'G01', week: 1, dueDate: '2027-01-12', late: false, date: '2027-01-09', author: 'bob', flags: [] };
  const body = core.renderBotComment(r, { id: 'G01', title: 'A | @everyone' }, { repo: 't/p', repoStatus: 'ok', commits: [], activity: null, checkedAt: 'x' }, config);
  assert.ok(!body.includes(' @everyone'));
  assert.ok(body.includes('A \\| @​everyone'));
});

// ------------------------------------------------------------- marks ----
const mcfg = {
  ...config, coordinators: ['coord'],
  faculty: [{ github: 'fac-a', name: 'Prof A', groups: ['G01'] }, { github: 'fac-b', name: 'Prof B', groups: ['G02'] }],
  milestones: [
    { name: 'Problem definition', maxMarks: 10, startDate: '2027-01-04', endDate: '2027-01-08' },
    { name: 'Survey', maxMarks: 5, startDate: '2027-01-11', endDate: '2027-01-20' },
  ],
};

test('parseMarksCommand reads milestone (and old week) headers, per-student lines and single values', () => {
  assert.deepEqual(core.parseMarksCommand('/marks milestone 3\n22CE001: 8\n- @alice 7/10\nbob - 9\n\nnonsense line here'), {
    week: null, milestone: 3, single: null,
    entries: [{ who: '22CE001', value: 8, outOf: null }, { who: 'alice', value: 7, outOf: 10 }, { who: 'bob', value: 9, outOf: null }],
    errors: ['nonsense line here'],
  });
  assert.deepEqual(core.parseMarksCommand('/marks 8.5'), { week: null, milestone: null, single: { value: 8.5, outOf: null }, entries: [], errors: [] });
  assert.deepEqual(core.parseMarksCommand('/marks m2 4/5'), { week: null, milestone: 2, single: { value: 4, outOf: 5 }, entries: [], errors: [] });
  assert.deepEqual(core.parseMarksCommand('/marks w12 4/5'), { week: 12, milestone: null, single: { value: 4, outOf: 5 }, entries: [], errors: [] });
  assert.equal(core.parseMarksCommand('/marks factor 1\n22CE001: 8').milestone, 1);
  assert.equal(core.parseMarksCommand('/remark nice'), null);
});

test('faculty assignment comes from config, legacy string lists still work', () => {
  assert.deepEqual(core.facultyForGroup(mcfg, 'G02'), { github: 'fac-b', name: 'Prof B' });
  assert.equal(core.facultyForGroup(mcfg, 'G09'), null);
  assert.deepEqual(core.facultyConfig({ faculty: ['Old-Prof'] }).coordinators, ['old-prof']);
});

function marksFixture() {
  const reg = (n, gid, members) => ({
    number: n, title: `[Registration] ${gid}`, html_url: `u/${n}`, state: 'open', labels: [{ name: 'group-registration' }], user: { login: 'x' },
    created_at: '2027-01-04T05:00:00Z', body: core.renderFormBody(core.FORM_LABELS.registration, { group_number: gid, project_title: 'P', group_members: members }),
  });
  const rep = (n, type, gid, week, login) => ({
    number: n, title: `[${type}]`, html_url: `u/${n}`, state: 'open', labels: [{ name: core.TYPE_LABELS[type] }], user: { login }, created_at: '2027-01-09T05:00:00Z',
    body: core.renderFormBody(core.FORM_LABELS[type], { group_number: gid, week_number: String(week), report_date: '2027-01-09' }),
  });
  return [
    reg(1, 'G01', '22CE001 | Alice | alice\n22CE002 | Bob | bob'),
    reg(2, 'G02', '22CE010 | Carol | carol'),
    rep(3, 'weekly', 'G01', 1, 'alice'),
    rep(4, 'individual', 'G01', 2, 'bob'),
  ];
}
const cm = (id, issue, login, body, at, extra = {}) => ({ id, issue_number: issue, user: { login }, author_association: 'NONE', body, created_at: at, ...extra });

test('marks: one per milestone, out of its maximum, from its start date; assigned faculty, coordinators and owner only; latest wins', () => {
  const comments = [
    cm(1, 1, 'fac-a', '/marks milestone 1\n22CE001: 8\nbob: 6', '2027-01-10T00:00:00Z'),
    cm(2, 1, 'fac-b', '/marks milestone 1\n22CE001: 2', '2027-01-10T01:00:00Z'), // not assigned to G01
    cm(3, 1, 'alice', '/marks milestone 1\n22CE001: 10', '2027-01-10T02:00:00Z'), // student: ignored silently
    cm(8, 1, 'fac-a', '/marks milestone 2\n22CE001: 4', '2027-01-10T12:00:00Z'), // before 11 Jan (IST): too early
    cm(4, 3, 'coord', '/marks m1\n22CE001: 9\nzed: 5', '2027-01-11T00:00:00Z'), // on a weekly report: overrides #1 for alice, zed unknown
    cm(5, 4, 'fac-a', '/marks milestone 2 4/5', '2027-01-12T00:00:00Z', { reactions: { '+1': 1 } }), // individual report: bob
    cm(6, 1, 'fac-a', '/marks week 1\n22CE002: 7', '2027-01-12T00:00:00Z'), // old weekly marks: explained
    cm(7, 2, 'owner', '/marks milestone 2\ncarol 6', '2027-01-12T00:00:00Z', { author_association: 'OWNER' }), // over the maximum (owner allowed)
    cm(10, 1, 'fac-a', '/marks\n22CE002: 7', '2027-01-12T00:00:00Z'), // no milestone
    cm(9, 4, 'fac-a', '/score 4/5', '2027-01-12T01:00:00Z'), // a report score is not a mark any more
  ];
  const ds = core.buildDataset({ issues: marksFixture(), comments, config: mcfg, repo: 'o/r' });
  const got = Object.fromEntries(ds.marks.map((m) => [`${m.student}|${m.milestone}`, [m.value, m.max, m.by]]));
  assert.deepEqual(got, { 'alice|1': [9, 10, 'coord'], 'bob|1': [6, 10, 'fac-a'], 'bob|2': [4, 5, 'fac-a'] });
  const probs = ds.markIssues.map((x) => x.problems.join('; '));
  assert.equal(probs.length, 6);
  assert.match(probs[0], /fac-b is not the assessing faculty for G01/);
  assert.match(probs[1], /marking for milestone 2 \(Survey\) opens on 11 Jan 2027/);
  assert.match(probs[2], /"zed" is not a member/);
  assert.match(probs[3], /weekly marks are no longer used .*\/marks milestone N" \(1–2\)/);
  assert.match(probs[4], /carol: 6 is outside 0–5 \(milestone 2 is out of 5\)/);
  assert.match(probs[5], /milestone is missing or invalid/);
  assert.deepEqual(ds._reactions.map((r) => [r.commentId, r.content, r.has]),
    [[1, '+1', false], [2, 'confused', false], [8, 'confused', false], [4, 'confused', false], [5, '+1', true], [6, 'confused', false], [7, 'confused', false], [10, 'confused', false]]);
  assert.deepEqual(ds.groups.map((g) => g.faculty && g.faculty.name), ['Prof A', 'Prof B']);
  assert.deepEqual(ds.milestones.map((m) => [m.n, m.max, m.from, m.to]), [[1, 10, 1, 1], [2, 5, 2, 3]]);
});

test('semester end stretches the last week; completion and milestones', () => {
  const c = { semesterStart: '2026-12-15', semesterEnd: '2027-03-31', totalWeeks: 15, graceDays: 2, timezone: '+05:30',
    milestones: ['A', { name: 'B', week: 4 }] };
  assert.deepEqual(core.weekRange(c, 1), { start: '2026-12-15', end: '2026-12-21' });
  assert.deepEqual(core.weekRange(c, 15), { start: '2027-03-23', end: '2027-03-31' });
  assert.equal(core.weekDueDate(c, 14), '2027-03-24');
  assert.equal(core.weekDueDate(c, 15), '2027-04-02');
  assert.equal(core.currentWeek(c, new Date('2026-12-15T00:00:00+05:30')), 1);
  assert.equal(core.currentWeek(c, new Date('2027-03-30T12:00:00Z')), 15);
  assert.equal(core.semesterComplete(c, new Date('2027-04-02T18:00:00Z')), false);
  assert.equal(core.semesterComplete(c, new Date('2027-04-03T00:00:00Z')), true);
  const none = { max: 0, start: null, end: null };
  assert.deepEqual(core.milestoneList(c), [{ n: 1, name: 'A', short: 'A', ...none, from: null, to: null, week: null, description: [] }, { n: 2, name: 'B', short: 'B', ...none, from: 4, to: 4, week: 4, description: [] }]);
  assert.deepEqual(core.milestoneList({ milestones: [{ name: 'Testing & bug fixing', from: 11, to: 13 }] }),
    [{ n: 1, name: 'Testing & bug fixing', short: 'Testing & bug fixing', ...none, from: 11, to: 13, week: 13, description: [] }]);
  assert.equal(core.weekOfDate(c, '2026-12-21'), 1);
  assert.equal(core.weekOfDate(c, '2026-12-22'), 2);
  assert.equal(core.weekOfDate(c, '2027-04-30'), 15);
});

test('config.json: the five SLA factors are the milestones, 50 marks in all, scheduled by date', () => {
  const real = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config.json'), 'utf8'));
  const list = core.milestoneList(real);
  assert.deepEqual(list.map((m) => [m.max, m.start, m.end, m.from, m.to]), [
    [10, '2026-12-15', '2026-12-23', 1, 1], [5, '2026-12-24', '2027-01-13', 2, 4], [15, '2027-01-14', '2027-02-10', 5, 8],
    [10, '2027-02-11', '2027-03-13', 9, 12], [10, '2027-03-15', '2027-03-31', 13, 15]]);
  assert.equal(core.milestoneMaxTotal(real), 50);
  assert.equal(real.finalMarksOutOf, 50);
  // The weekly report form lists exactly these milestones, in the same words the dashboard uses.
  const yml = fs.readFileSync(path.join(__dirname, '..', '.github', 'ISSUE_TEMPLATE', '2-weekly-report.yml'), 'utf8').replace(/\r\n/g, '\n');
  const block = yml.slice(yml.indexOf('id: milestone\n'), yml.indexOf('validations:', yml.indexOf('id: milestone\n')));
  const options = [...block.matchAll(/^ {8}- "?(.*?)"?$/gm)].map((m) => m[1]);
  assert.deepEqual(options, ['No new milestone this week', ...list.map(core.milestoneOption)]);
  assert.equal(core.milestoneOption(list[4]), 'Quality Report Writing (15 Mar – 31 Mar)');
  assert.deepEqual(options.slice(1).map(core.normalizeMilestone), list.map((m) => m.name));
});

test('milestone dropdown values are normalised to the milestone name', () => {
  assert.equal(core.normalizeMilestone('Testing & bug fixing (weeks 11–13)'), 'Testing & bug fixing');
  assert.equal(core.normalizeMilestone('Requirement analysis (SRS) (weeks 2-3)'), 'Requirement analysis (SRS)');
  assert.equal(core.normalizeMilestone('Requirement analysis (SRS)'), 'Requirement analysis (SRS)');
  assert.equal(core.normalizeMilestone('No new milestone this week'), 'No new milestone this week');
  assert.equal(core.normalizeMilestone('Literature survey and data collection/ Gathering (28 Dec – 8 Jan)'), 'Literature survey and data collection/ Gathering');
  const issue = { number: 1, title: '[Weekly]', labels: [{ name: 'weekly-report' }], user: { login: 'a' }, created_at: '2027-01-01T00:00:00Z',
    body: core.renderFormBody(core.FORM_LABELS.weekly, { group_number: 'G01', week_number: '9', milestone_achieved: 'Implementation - Phase 1 (core modules) (weeks 4–9)' }) };
  assert.equal(core.parseReport(issue, 'weekly').milestone, 'Implementation - Phase 1 (core modules)');
});

test('teacher review: /approve and /revise from the assigned teacher only; remark text stays clean', () => {
  assert.equal(core.parseDecision('/approve\n/remark ok'), 'approved');
  assert.equal(core.parseDecision('/revise\n/remark add tests'), 'revise');
  assert.equal(core.parseDecision('/approve\n/revise'), 'revise');
  assert.equal(core.parseDecision('please /approve'), null);
  assert.deepEqual(core.parseFacultyCommand('/approve\n/marks 8\n/remark Well done.\nKeep it up.'), { text: 'Well done.\nKeep it up.', score: null, outOf: null });
  const comments = [
    cm(11, 4, 'fac-b', '/approve', '2027-01-12T00:00:00Z'), // not assigned to G01 -> ignored
    cm(12, 4, 'bob', '/approve', '2027-01-12T01:00:00Z'), // student -> ignored
    cm(13, 4, 'fac-a', '/revise\n/remark Add screenshots.', '2027-01-12T02:00:00Z'),
    cm(14, 3, 'fac-a', '/revise', '2027-01-12T00:00:00Z'),
    cm(15, 3, 'coord', '/approve\n/remark Fixed, approved.', '2027-01-13T00:00:00Z'),
  ];
  const ds = core.buildDataset({ issues: marksFixture(), comments, config: mcfg, repo: 'o/r' });
  const by = Object.fromEntries(ds.reports.map((r) => [r.issue, r]));
  assert.equal(by[4].review.status, 'revise');
  assert.equal(by[4].review.by, 'fac-a');
  assert.equal(by[4].remarks[0].text, 'Add screenshots.');
  assert.equal(by[3].review.status, 'approved');
  assert.equal(by[3].review.by, 'coord');
  assert.ok(core.desiredLabels(by[3], 'report').has('approved'));
  assert.ok(core.desiredLabels(by[4], 'report').has('needs-revision'));
  assert.equal('nextPlan' in by[3], false);
});

test('admins key works like coordinators', () => {
  assert.deepEqual(core.facultyConfig({ admins: ['HOD'], coordinators: ['Old'] }).coordinators, ['hod', 'old']);
  assert.equal(core.canAssess({ user: { login: 'hod' }, author_association: 'NONE' }, null, { admins: ['HOD'] }), true);
});

test('bot comment mentions the assessing teacher (real usernames only)', () => {
  const r = { type: 'weekly', groupId: 'G01', week: 1, dueDate: '2027-01-12', late: false, date: '2027-01-09', author: 'bob', flags: [] };
  const v = { repo: 't/p', repoStatus: 'ok', commits: [], activity: null, checkedAt: 'x' };
  const body = core.renderBotComment(r, { id: 'G01', title: 'P', faculty: { github: 'prof-a', name: 'Prof A' } }, v, config);
  assert.match(body, /\| Assessing teacher \| @prof-a \(Prof A\) — please review \|/);
  const none = core.renderBotComment(r, { id: 'G01', title: 'P', faculty: { github: 'FACULTY_2_GITHUB', name: 'X' } }, v, config);
  assert.ok(!none.includes('Assessing teacher'));
});

test('milestone descriptions: a list or text with one point per line', () => {
  assert.deepEqual(core.milestoneDescription({ description: ['Problem statement', ' ', 'Approved project title '] }), ['Problem statement', 'Approved project title']);
  assert.deepEqual(core.milestoneDescription({ description: '- Problem statement\n• Objectives\n2. Scope\nPlain line' }), ['Problem statement', 'Objectives', 'Scope', 'Plain line']);
  assert.deepEqual(core.milestoneDescription({ name: 'X' }), []);
  const list = core.milestoneList({ ...mcfg, milestones: [{ ...mcfg.milestones[0], description: 'One paragraph about what to submit.' }, mcfg.milestones[1]] });
  assert.deepEqual(list.map((m) => m.description), [['One paragraph about what to submit.'], []]);
});

test('deadlines: the group teacher or an admin sets a week deadline on the registration issue; lateness follows it', () => {
  assert.deepEqual(core.parseDeadlineCommands('/deadline week 2 2027-01-20\nWeek 2 deadline: 20 Jan\n/deadline w3 reset\n/deadline week 4: 05-02-2027'), [
    { week: 2, date: '2027-01-20', reset: false, raw: '2027-01-20' },
    { week: 3, date: null, reset: true, raw: 'reset' },
    { week: 4, date: '2027-02-05', reset: false, raw: '05-02-2027' },
  ]);
  assert.equal(core.parseDeadlineCommands('/remark Week 2 deadline is 20 Jan'), null);
  const comments = [
    cm(21, 1, 'fac-a', '/deadline week 1 2027-01-08\nWeek 1 deadline: 8 Jan 2027', '2027-01-08T00:00:00Z'), // G01 week 1: earlier than default
    cm(22, 1, 'fac-b', '/deadline week 2 2027-01-25', '2027-01-08T01:00:00Z'), // not G01's teacher
    cm(23, 2, 'coord', '/deadline week 2 2027-01-25', '2027-01-08T02:00:00Z'), // admin, G02
    cm(24, 1, 'fac-a', '/deadline week 2 2027-01-02', '2027-01-08T03:00:00Z'), // before week 2 starts
    cm(25, 1, 'fac-a', '/deadline week 3 31/02/2027', '2027-01-08T04:00:00Z'), // no such date
    cm(26, 1, 'fac-a', '/deadline week 4 2027-02-01', '2027-01-08T05:00:00Z'),
    cm(27, 1, 'fac-a', '/deadline week 4 reset', '2027-01-08T06:00:00Z'), // back to the default
    cm(28, 3, 'fac-a', '/deadline week 5 2027-02-10', '2027-01-08T07:00:00Z'), // not on the registration issue: ignored
    cm(29, 1, 'alice', '/deadline week 1 2027-03-01', '2027-01-08T08:00:00Z'), // students can't
  ];
  const ds = core.buildDataset({ issues: marksFixture(), comments, config: mcfg, repo: 'o/r' });
  const slim = Object.fromEntries(Object.entries(ds.deadlines).map(([g, ws]) => [g, Object.fromEntries(Object.entries(ws).map(([w, d]) => [w, [d.date, d.by]]))]));
  assert.deepEqual(slim, { G01: { 1: ['2027-01-08', 'fac-a'] }, G02: { 2: ['2027-01-25', 'coord'] } });
  const by = Object.fromEntries(ds.reports.map((r) => [r.issue, r]));
  assert.equal(by[3].dueDate, '2027-01-08'); // submitted 9 Jan: on time by default (12 Jan), late now
  assert.equal(by[3].dueSet, true);
  assert.equal(by[3].late, true);
  assert.ok(by[3].flags.includes('late'));
  assert.equal(by[4].dueDate, '2027-01-19'); // week 2, no deadline set for G01: end of week + 2 grace days
  assert.equal(by[4].dueSet, false);
  const probs = ds.markIssues.map((x) => x.problems.join('; '));
  assert.equal(probs.length, 3);
  assert.match(probs[0], /^deadline: fac-b is not the assessing faculty for G01/);
  assert.match(probs[1], /week 2: the deadline 2 Jan 2027 is before the week starts \(11 Jan 2027\)/);
  assert.match(probs[2], /week 3: could not read the date "31\/02\/2027"/);
  assert.deepEqual(ds._reactions.map((r) => [r.commentId, r.content]),
    [[21, '+1'], [22, 'confused'], [23, '+1'], [24, 'confused'], [25, 'confused'], [26, '+1'], [27, '+1']]);
  // Without a set deadline the bot's check (and its hash) is unchanged; with one, the bot comment shows it.
  const plain = core.buildDataset({ issues: marksFixture(), comments: [], config: mcfg, repo: 'o/r' });
  const pby = Object.fromEntries(plain.reports.map((r) => [r.issue, r]));
  assert.equal(pby[4].verifyHash, by[4].verifyHash);
  assert.notEqual(pby[3].verifyHash, by[3].verifyHash);
  const v = { repo: 't/p', repoStatus: 'ok', commits: [], activity: null, checkedAt: 'x' };
  assert.match(core.renderBotComment(by[3], ds.groups[0], v, mcfg), /due 2027-01-08 \(deadline set by the teacher\) · \*\*late\*\*/);
});

test('/remove: only the assigned teacher, admins or owner; processed requests are skipped', () => {
  assert.deepEqual(core.parseRemoveCommand('/remove Duplicate submission'), { reason: 'Duplicate submission' });
  assert.deepEqual(core.parseRemoveCommand('/delete\nWrong group'), { reason: 'Wrong group' });
  assert.equal(core.parseRemoveCommand('please /remove this'), null);
  const issues = marksFixture();
  const ds = core.buildDataset({ issues, config: mcfg, repo: 'o/r' });
  const find = (comments) => core.findRemovals({ issues, comments, config: mcfg, groups: ds.groups }).map((x) => [x.issue, x.by, x.reason]);
  assert.deepEqual(find([cm(1, 3, 'fac-b', '/remove not mine', '2027-01-10T00:00:00Z')]), []); // other teacher
  assert.deepEqual(find([cm(2, 3, 'alice', '/remove oops', '2027-01-10T00:00:00Z')]), []); // student
  assert.deepEqual(find([cm(3, 3, 'fac-a', '/remove Duplicate', '2027-01-10T00:00:00Z')]), [[3, 'fac-a', 'Duplicate']]);
  assert.deepEqual(find([cm(4, 4, 'coord', '/remove Test entry', '2027-01-10T00:00:00Z')]), [[4, 'coord', 'Test entry']]);
  assert.deepEqual(find([cm(5, 3, 'fac-a', '/remove Duplicate', '2027-01-10T00:00:00Z', { reactions: { rocket: 1 } })]), []); // processed
  assert.deepEqual(find([cm(6, 1, 'fac-a', '/remove', '2027-01-10T00:00:00Z')]), []); // registrations are not removable this way
  issues.find((i) => i.number === 3).state_reason = 'not_planned';
  assert.deepEqual(find([cm(7, 3, 'fac-a', '/remove again', '2027-01-10T00:00:00Z')]), []); // already excluded
});
