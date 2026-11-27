'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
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
    weekly(5, 'G01', 1, 'alice', '2027-01-10T10:00:00Z'), // supersedes #3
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
  assert.equal(by[3].duplicate, true);
  assert.equal(by[3].supersededBy, 5);
  assert.equal(by[5].duplicate, false);
  assert.ok(by[4].flags.includes('late'));
  assert.ok(by[4].flags.includes('not-member'));
  assert.ok(by[6].flags.includes('unknown-group'));
  assert.equal(by[5].verification, 'pending');
  assert.equal(ds.currentWeek, 4);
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
