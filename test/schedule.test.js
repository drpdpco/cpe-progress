'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const core = require('../scripts/lib/core');
const Schedule = require('../web/schedule');
const CE = require('../web/config-edit');

const real = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config.json'), 'utf8'));
const base = { semesterStart: '2026-12-15', semesterEnd: '2027-03-31', totalWeeks: 15, graceDays: 2, timezone: '+05:30' };

test('week schedule: without set weeks, 7 days each from semesterStart, due 2 grace days later, last week to semesterEnd', () => {
  const w = Schedule.weeks(base);
  assert.equal(w.length, 15);
  assert.deepEqual(w[0], { week: 1, start: '2026-12-15', end: '2026-12-21', due: '2026-12-23', set: false });
  assert.deepEqual(w[1], { week: 2, start: '2026-12-22', end: '2026-12-28', due: '2026-12-30', set: false });
  assert.deepEqual(w[14], { week: 15, start: '2027-03-23', end: '2027-03-31', due: '2027-04-02', set: false });
  // The live config.json follows the same rules.
  const live = Schedule.weeks(real);
  assert.equal(live.length, real.totalWeeks);
  for (let i = 1; i < live.length; i++) assert.equal(live[i].start, Schedule.addDays(live[i - 1].end, 1));
});

test('week schedule: a week the admin set is due on its last day; the next weeks follow on from it', () => {
  const c = { ...base, weekSchedule: [{ week: 1, start: '2026-12-15', end: '2026-12-23' }, { week: 3, start: '2027-01-04', end: '2027-01-10' }] };
  const w = Schedule.weeks(c);
  assert.deepEqual(w[0], { week: 1, start: '2026-12-15', end: '2026-12-23', due: '2026-12-23', set: true });
  assert.deepEqual(w[1], { week: 2, start: '2026-12-24', end: '2026-12-30', due: '2027-01-01', set: false });
  // 31 Dec – 3 Jan is a break: week 3 was set to start on 4 Jan.
  assert.deepEqual(w[2], { week: 3, start: '2027-01-04', end: '2027-01-10', due: '2027-01-10', set: true });
  assert.deepEqual(w[3], { week: 4, start: '2027-01-11', end: '2027-01-17', due: '2027-01-19', set: false });
  assert.equal(Schedule.weekOf(c, '2026-12-23'), 1);
  assert.equal(Schedule.weekOf(c, '2026-12-24'), 2);
  assert.equal(Schedule.weekOf(c, '2027-01-02'), 2); // in the break: still week 2
  assert.equal(Schedule.weekOf(c, '2027-01-04'), 3);
  assert.equal(Schedule.weekOf(c, '2026-11-01'), 1);
  assert.equal(Schedule.weekOf(c, '2027-06-01'), 15);
  // Current week uses the date in the semester's timezone: 23 Dec 20:00 UTC is already 24 Dec in India.
  assert.equal(Schedule.current(c, new Date('2026-12-23T17:00:00Z')), 1);
  assert.equal(Schedule.current(c, new Date('2026-12-23T20:00:00Z')), 2);
  assert.equal(Schedule.current(c, new Date('2026-12-14T12:00:00Z')), 0);
  // Setting the last week turns off the stretch to semesterEnd.
  assert.equal(Schedule.weeks({ ...base, weekSchedule: [{ week: 15, start: '2027-03-23', end: '2027-03-27' }] })[14].end, '2027-03-27');
  // Invalid entries are ignored.
  assert.equal(Schedule.weeks({ ...base, weekSchedule: [{ week: 1, start: '2026-12-23', end: '2026-12-15' }, { week: 99, start: '2026-12-15', end: '2026-12-16' }] })[0].set, false);
});

test('week schedule: the editor refuses overlapping weeks, reversed dates and missing dates', () => {
  assert.deepEqual(Schedule.validate(base, [{ week: 1, start: '2026-12-15', end: '2026-12-23' }]), []);
  assert.match(Schedule.validate(base, [{ week: 1, start: '2026-12-15', end: '2026-12-23' }, { week: 2, start: '2026-12-20', end: '2026-12-27' }]).join(), /week 2 starts on or before the last day of week 1/);
  assert.match(Schedule.validate(base, [{ week: 3, start: '2027-01-10', end: '2027-01-04' }]).join(), /last day is before the first day/);
  assert.match(Schedule.validate(base, [{ week: 3, start: '2027-01-04', end: '' }]).join(), /choose both dates/);
  assert.match(Schedule.validate(base, [{ week: 16, start: '2027-01-04', end: '2027-01-05' }]).join(), /not between 1 and 15/);
});

test('week schedule: the sync uses it for lateness, milestones and the current week', () => {
  const cfg = { semesterStart: '2027-01-04', totalWeeks: 15, graceDays: 2, timezone: '+05:30', faculty: ['prof-x'], milestones: [] };
  const reg = { number: 1, title: '[Registration] G01', html_url: 'u/1', state: 'open', labels: [{ name: 'group-registration' }], user: { login: 'x' }, created_at: '2027-01-04T05:00:00Z',
    body: core.renderFormBody(core.FORM_LABELS.registration, { group_number: 'G01', project_title: 'P', group_members: '22CE001 | Alice | alice' }) };
  const rep = (n, type, week) => ({ number: n, title: `[${type}]`, html_url: `u/${n}`, state: 'open', labels: [{ name: core.TYPE_LABELS[type] }], user: { login: 'alice' }, created_at: '2027-01-09T05:00:00Z',
    body: core.renderFormBody(core.FORM_LABELS[type], { group_number: 'G01', week_number: String(week), report_date: '2027-01-09' }) });
  const issues = [reg, rep(2, 'weekly', 1), rep(3, 'individual', 2)];
  const plain = core.buildDataset({ issues, comments: [], config: cfg, repo: 'o/r', now: new Date('2027-01-09T06:00:00Z') });
  const sched = core.buildDataset({ issues, comments: [], config: { ...cfg, weekSchedule: [{ week: 1, start: '2027-01-04', end: '2027-01-08' }] }, repo: 'o/r', now: new Date('2027-01-09T06:00:00Z') });
  const p = Object.fromEntries(plain.reports.map((r) => [r.issue, r]));
  const s = Object.fromEntries(sched.reports.map((r) => [r.issue, r]));
  assert.equal(p[2].dueDate, '2027-01-12');
  assert.equal(p[2].late, false);
  assert.equal(s[2].dueDate, '2027-01-08'); // week 1 now ends 8 Jan and is due that day: 9 Jan is late
  assert.equal(s[2].late, true);
  assert.equal(s[2].weekSet, true);
  assert.equal(s[3].dueDate, '2027-01-17'); // week 2 follows on: 9–15 Jan, due 17 Jan
  assert.equal(s[3].late, false);
  assert.equal(sched.currentWeek, 2);
  assert.equal(plain.currentWeek, 1);
  assert.deepEqual(sched.weeks.slice(0, 2).map((x) => [x.start, x.end, x.due, x.set]), [['2027-01-04', '2027-01-08', '2027-01-08', true], ['2027-01-09', '2027-01-15', '2027-01-17', false]]);
  assert.equal(core.weekRange(sched.config, 2).start, '2027-01-09');
  // The bot refreshes its comment on a scheduled week (the due date it shows changed), not on the others.
  assert.notEqual(s[2].verifyHash, p[2].verifyHash);
});

test('week schedule: a week can have a deadline other than its last day; nothing else moves', () => {
  const real = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config.json'), 'utf8'));
  const sched = real.weekSchedule.map(({ due, ...x }) => x);
  const plain = Schedule.weeks({ ...real, weekSchedule: sched });
  const later = sched.map((x) => (x.week === 1 ? { ...x, due: '2026-12-26' } : x));
  const w = Schedule.weeks({ ...real, weekSchedule: later });
  assert.deepEqual(w[0], { week: 1, start: '2026-12-15', end: '2026-12-23', due: '2026-12-26', set: true });
  assert.deepEqual(w.slice(1), plain.slice(1));
  assert.equal(Schedule.weekOf({ ...real, weekSchedule: later }, '2026-12-24'), 2);
  assert.deepEqual(Schedule.validate(real, later), []);
  // A bad deadline is reported, and ignored if it is in the file anyway.
  const bad = [{ week: 1, start: '2026-12-15', end: '2026-12-23', due: '2026-12-10' }];
  assert.match(Schedule.validate(real, bad).join(), /week 1: the deadline is before the first day/);
  assert.equal(Schedule.weeks({ ...real, weekSchedule: bad })[0].due, '2026-12-23');
  assert.match(Schedule.validate(real, [{ ...bad[0], due: '26-12-2026' }]).join(), /week 1: the deadline is not a date/);
  // The editor writes "due" only when it differs from the last day.
  const saved = JSON.parse(CE.setWeekSchedule(JSON.stringify(real, null, 2), [later[0], { ...sched[1], due: sched[1].end }])).weekSchedule;
  assert.deepEqual(saved, [{ week: 1, start: '2026-12-15', end: '2026-12-23', due: '2026-12-26' }, sched[1]]);
});

test('week schedule: saved into config.json after graceDays, one week per line, the rest of the file untouched', () => {
  const text = fs.readFileSync(path.join(__dirname, '..', 'config.json'), 'utf8').replace(/\r\n/g, '\n');
  const cleared = CE.setWeekSchedule(text, []);
  const out = CE.setWeekSchedule(cleared, [{ week: 3, start: '2027-01-04', end: '2027-01-10' }, { week: 1, start: '2026-12-15', end: '2026-12-23' }]);
  const cfg = JSON.parse(out);
  assert.deepEqual(cfg.weekSchedule, [{ week: 1, start: '2026-12-15', end: '2026-12-23' }, { week: 3, start: '2027-01-04', end: '2027-01-10' }]);
  assert.match(out, /"graceDays": \d+,\n {2}"weekSchedule": \[\n {4}\{ "week": 1, "start": "2026-12-15", "end": "2026-12-23" \},\n {4}\{ "week": 3, "start": "2027-01-04", "end": "2027-01-10" \}\n {2}\],\n/);
  const { weekSchedule, ...rest } = cfg;
  const { weekSchedule: _w, ...before } = JSON.parse(text);
  assert.deepEqual(rest, before);
  // Changing it again rewrites it in place; clearing leaves an empty list.
  const again = CE.setWeekSchedule(out, [{ week: 1, start: '2026-12-15', end: '2026-12-24' }]);
  assert.equal(again.split('\n').length, out.split('\n').length - 1);
  assert.deepEqual(JSON.parse(CE.setWeekSchedule(again, [])).weekSchedule, []);
});
