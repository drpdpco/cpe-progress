'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const core = require('../scripts/lib/core');
const CE = require('../web/config-edit');

const realText = fs.readFileSync(path.join(__dirname, '..', 'config.json'), 'utf8');
const current = (text) => core.milestoneList(JSON.parse(text)).map((m) => ({ name: m.name, start: m.start, end: m.end, description: m.description }));

test('milestones editor: unchanged milestones leave config.json exactly as it is', () => {
  assert.equal(CE.setMilestones(realText, current(realText)), realText);
  const crlf = realText.replace(/\r?\n/g, '\r\n');
  assert.equal(CE.setMilestones(crlf, current(crlf)), crlf);
});

test('milestones editor: only the changed milestone lines change, and the result is the intended config', () => {
  const list = current(realText);
  list[0].description = ['Approved title', 'Problem statement with "quotes" – and a dash'];
  Object.assign(list[2], { start: '2027-01-15', end: '2027-02-12', description: ['Design document', 'Working prototype', 'Demo video'] });
  const out = CE.setMilestones(realText, list);
  const a = realText.split(/\r?\n/);
  const b = out.split(/\r?\n/);
  assert.equal(b.length, a.length);
  const diff = b.map((l, i) => (l !== a[i] ? i : -1)).filter((i) => i >= 0);
  assert.equal(diff.length, 2);
  const cfg = JSON.parse(out);
  const before = JSON.parse(realText);
  assert.deepEqual(cfg.milestones[0].description, ['Approved title', 'Problem statement with "quotes" – and a dash']);
  assert.deepEqual(cfg.milestones[2].description, ['Design document', 'Working prototype', 'Demo video']);
  assert.deepEqual({ ...cfg, milestones: null }, { ...before, milestones: null });
  assert.deepEqual([cfg.milestones[2].startDate, cfg.milestones[2].endDate], ['2027-01-15', '2027-02-12']);
  const rest = (c) => c.milestones.map(({ description, startDate, endDate, ...m }) => m);
  assert.deepEqual(rest(cfg), rest(before));
  assert.match(b[diff[0]], /^ {4}\{ "name": "Project Selection & Problem definition", .*"description": \["Approved title", "Problem statement with \\"quotes\\" – and a dash"\] \},$/);
  // The dashboard and the sync read them back the same way.
  assert.deepEqual(core.milestoneList(cfg)[2].description, ['Design document', 'Working prototype', 'Demo video']);
  // Emptying a box removes the description again.
  const cleared = current(out).map((m) => ({ ...m, description: [] }));
  const none = CE.setMilestones(out, cleared);
  assert.equal(none, CE.setMilestones(realText, cleared));
  assert.ok(!/"description"/.test(none));
});

test('milestones editor: refuses when the milestones changed since the page loaded', () => {
  const list = current(realText);
  assert.throws(() => CE.setMilestones(realText, list.slice(1)), /changed since this page was loaded/);
  list[1] = { ...list[1], name: 'Something else' };
  assert.throws(() => CE.setMilestones(realText, list), /changed since this page was loaded/);
});

test('milestones editor: an unusual layout falls back to a standard, equivalent file', () => {
  const text = '{"repo":"o/r","milestones":[{"name":"A","maxMarks":5}],"x":{"milestones":1}}';
  const out = CE.setMilestones(text, [{ name: 'A', start: '2027-01-04', end: '2027-01-08', description: ['p'] }]);
  assert.deepEqual(JSON.parse(out), { repo: 'o/r', milestones: [{ name: 'A', maxMarks: 5, startDate: '2027-01-04', endDate: '2027-01-08', description: ['p'] }], x: { milestones: 1 } });
});
