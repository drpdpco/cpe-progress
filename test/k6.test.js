'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../scripts/lib/core');
const K6 = require('../web/k6.js');

const config = {
  academicYear: '2026-27', semester: 'VI', totalWeeks: 15, marksPerWeek: 10, finalMarksOutOf: 50,
  faculty: [{ github: 'ProfA', name: 'Prof. A', groups: ['G01'] }, { github: 'profb', name: 'Prof. B', groups: ['G02'] }],
  milestones: [{ name: 'Survey', from: 1, to: 2 }, { name: 'Design', from: 3, to: 4 }],
  k6: { institute: '0024, Test Polytechnic', subject: 'CPE - 316004', minimumMarks: 20 },
};
const ds = {
  config, generatedAt: '2027-04-05T10:00:00Z', repo: 'o/r', currentWeek: 15, semesterComplete: true,
  groups: [
    { id: 'G01', faculty: { github: 'ProfA', name: 'Prof. A' }, members: [
      { roll: '10', name: 'Zed', github: 'zed', enrolment: '2200240010', seatNo: '1110' },
      { roll: '2', name: 'Amy & Co', github: 'amy' }] },
    { id: 'G02', faculty: { github: 'profb', name: 'Prof. B' }, members: [{ roll: '5', name: 'Bob', github: 'bob' }] },
  ],
  reports: [
    { type: 'weekly', groupId: 'G01', week: 2, milestone: 'Survey' },
    { type: 'weekly', groupId: 'G01', week: 1, milestone: 'Survey' },
    { type: 'weekly', groupId: 'G01', week: 4, milestone: 'Design', duplicate: true },
    { type: 'individual', groupId: 'G01', week: 3, milestone: 'Design' },
    { type: 'weekly', groupId: 'G02', week: 3, milestone: 'No new milestone this week' },
  ],
  marks: [{ student: 'zed', week: 1, value: 10 }, { student: 'zed', week: 2, value: 5 }, { student: 'amy', week: 1, value: 9 }],
};

/** Reads a stored (uncompressed) ZIP, checking every CRC. */
function unzip(bytes) {
  const buf = Buffer.from(bytes);
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(eocd > 0, 'end of central directory');
  const files = {};
  let p = buf.readUInt32LE(eocd + 16);
  for (let i = 0; i < buf.readUInt16LE(eocd + 10); i++) {
    assert.equal(buf.readUInt32LE(p), 0x02014b50);
    const size = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28);
    const off = buf.readUInt32LE(p + 42);
    assert.equal(buf.readUInt32LE(off), 0x04034b50);
    const start = off + 30 + buf.readUInt16LE(off + 26);
    const data = buf.subarray(start, start + size);
    assert.equal(K6.crc32(data), buf.readUInt32LE(p + 16));
    files[buf.toString('utf8', p + 46, p + 46 + nlen)] = data.toString('utf8');
    p += 46 + nlen;
  }
  return files;
}

test('K-6 sheets: one per teacher, rows by roll no., ✓ week from group reports, final marks', () => {
  assert.deepEqual(K6.sheets(ds).map((s) => s.teacher.name), ['Prof. A', 'Prof. B']);
  const a = K6.sheets(ds, 'profa')[0];
  assert.deepEqual(a.rows.map((r) => r.roll), ['2', '10']);
  assert.deepEqual(a.rows[1].activities, [1, null], 'earliest week; duplicate and individual reports ignored');
  assert.equal(a.rows[1].marks, 5); // 15 / 150 × 50
  assert.equal(a.rows[0].marks, 3); //  9 / 150 × 50
  assert.equal(a.rows[1].enrolment, '2200240010');
  assert.equal(a.rows[1].seat, '1110');
  assert.equal(K6.tick(1), '✓ Wk 1');
  assert.equal(K6.tick(null), '');
  assert.deepEqual(K6.sheets(ds, 'nobody')[0].rows, []);
});

test('K-6 print view: escaped, header from config, provisional before the semester ends', () => {
  const h = K6.html({ ...ds, semesterComplete: false, currentWeek: 6 }, 'profa');
  assert.match(h, /Amy &amp; Co/);
  assert.match(h, /Institute Code and Name : 0024, Test Polytechnic/);
  assert.match(h, /Subject Teacher : Prof\. A/);
  assert.match(h, /Provisional — up to week 6 of 15/);
  assert.match(h, /✓ Wk 1/);
  assert.doesNotMatch(K6.html(ds, 'profa'), /Provisional/);
  assert.equal((K6.html(ds).match(/class="page k6"/g) || []).length, 2);
});

test('K-6 Excel: valid ZIP, one worksheet per teacher, values and print titles', () => {
  const files = unzip(K6.xlsx(ds));
  for (const f of ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml']) assert.ok(files[f], f);
  assert.match(files['xl/workbook.xml'], /name="K-6 Prof\. A".*name="K-6 Prof\. B"/s);
  assert.match(files['xl/workbook.xml'], /_xlnm\.Print_Titles" localSheetId="0">'K-6 Prof\. A'!\$8:\$9/);
  const s1 = files['xl/worksheets/sheet1.xml'];
  assert.match(s1, /Amy &amp; Co/);
  assert.match(s1, /<c r="A10" s="\d+"><v>2<\/v><\/c>/); // roll no. 2 first, as a number
  assert.match(s1, /<c r="G11" s="\d+"><v>5<\/v><\/c>/); // final marks of roll no. 10 (after the 2 activities)
  assert.match(s1, /<c r="H8" s="\d+" t="inlineStr"><is><t xml:space="preserve">Student Signature<\/t>/);
  assert.match(s1, /✓ Wk 1/);
  assert.match(s1, /<mergeCell ref="E8:F8"\/>/); // "SLA Activities" over the 2 activities
  assert.match(files['xl/worksheets/sheet2.xml'], /Bob/);
  assert.equal(Object.keys(unzip(K6.xlsx({ ...ds, groups: [] }))).filter((n) => n.startsWith('xl/worksheets/')).length, 1);
});

test('students.csv: header detection, quotes, tabs, comments; matched by roll no. or exact name', () => {
  const list = core.parseStudentList(['﻿Roll no,Name,Enrollment No,Exam Seat No', '1,Aarav Patel,2200240001,110001', '', '# note',
    '"02","Shah, Diya",2200240002,', '7\tKabir\t22\t33'].join('\r\n'));
  assert.deepEqual(list, [
    { roll: '1', name: 'Aarav Patel', enrolment: '2200240001', seat: '110001' },
    { roll: '02', name: 'Shah, Diya', enrolment: '2200240002', seat: '' },
    { roll: '7', name: 'Kabir', enrolment: '22', seat: '33' },
  ]);
  assert.deepEqual(core.parseStudentList('5,Om Rao,E5,S5'), [{ roll: '5', name: 'Om Rao', enrolment: 'E5', seat: 'S5' }]);
  const groups = [{ members: [{ roll: '2', name: 'Diya' }, { roll: '', name: 'aarav  patel' }, { roll: '9', name: 'X' }] }];
  assert.deepEqual(core.applyStudentList(groups, list), { rows: 3, students: 3, matched: 2, unmatched: ['7'] });
  assert.equal(groups[0].members[0].enrolment, '2200240002');
  assert.equal(groups[0].members[0].seatNo, undefined);
  assert.equal(groups[0].members[1].seatNo, '110001');
  assert.equal(core.applyStudentList(groups, []), null);
  const built = core.buildDataset({ issues: [], config: { ...config, semesterStart: '2027-01-04', faculty: [] }, repo: 'o/r', students: list });
  assert.equal(built.studentList.rows, 3);
  assert.equal(core.buildDataset({ issues: [], config: { ...config, semesterStart: '2027-01-04', faculty: [] }, repo: 'o/r' }).studentList, null);
});
