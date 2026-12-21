'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const core = require('../scripts/lib/core');
const CE = require('../web/config-edit');

const realText = fs.readFileSync(path.join(__dirname, '..', 'config.json'), 'utf8');
const current = (text) => core.milestoneList(JSON.parse(text)).map((m) => ({ name: m.name, description: m.description }));

test('milestone descriptions editor: unchanged descriptions leave config.json exactly as it is', () => {
  assert.equal(CE.setMilestoneDescriptions(realText, current(realText)), realText);
  const crlf = realText.replace(/\r?\n/g, '\r\n');
  assert.equal(CE.setMilestoneDescriptions(crlf, current(crlf)), crlf);
});

test('milestone descriptions editor: only the changed milestone lines change, and the result is the intended config', () => {
  const list = current(realText);
  list[0].description = ['Approved title', 'Problem statement with "quotes" – and a dash'];
  list[2].description = '- Design document\n• Working prototype\n\n3. Demo video';
  const out = CE.setMilestoneDescriptions(realText, list);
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
  assert.deepEqual(cfg.milestones.map(({ description, ...m }) => m), before.milestones.map(({ description, ...m }) => m));
  assert.match(b[diff[0]], /^ {4}\{ "name": "Project Selection & Problem definition", .*"description": \["Approved title", "Problem statement with \\"quotes\\" – and a dash"\] \},$/);
  // The dashboard and the sync read them back the same way.
  assert.deepEqual(core.milestoneList(cfg)[2].description, ['Design document', 'Working prototype', 'Demo video']);
  // Emptying a box removes the description again.
  const cleared = current(out).map((m) => ({ ...m, description: [] }));
  const none = CE.setMilestoneDescriptions(out, cleared);
  assert.equal(none, CE.setMilestoneDescriptions(realText, cleared));
  assert.ok(!/"description"/.test(none));
});

test('milestone descriptions editor: refuses when the milestones changed since the page loaded', () => {
  const list = current(realText);
  assert.throws(() => CE.setMilestoneDescriptions(realText, list.slice(1)), /changed since this page was loaded/);
  list[1] = { ...list[1], name: 'Something else' };
  assert.throws(() => CE.setMilestoneDescriptions(realText, list), /changed since this page was loaded/);
});

test('milestone descriptions editor: an unusual layout falls back to a standard, equivalent file', () => {
  const text = '{"repo":"o/r","milestones":[{"name":"A","maxMarks":5}],"x":{"milestones":1}}';
  const out = CE.setMilestoneDescriptions(text, [{ name: 'A', description: ['p'] }]);
  assert.deepEqual(JSON.parse(out), { repo: 'o/r', milestones: [{ name: 'A', maxMarks: 5, description: ['p'] }], x: { milestones: 1 } });
  assert.deepEqual(CE.descriptionLines(' - one \n\n2) two\nthree'), core.milestoneDescription({ description: ' - one \n\n2) two\nthree' }));
});
