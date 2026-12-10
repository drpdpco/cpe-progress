'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const core = require('../scripts/lib/core');
const K6 = require('../web/k6.js');

const config = {
  academicYear: '2026-27', semester: 'VI', semesterStart: '2027-01-04', totalWeeks: 15, finalMarksOutOf: 15,
  faculty: [{ github: 'ProfA', name: 'Prof. A', groups: ['G01'] }, { github: 'profb', name: 'Prof. B', groups: ['G02'] }],
  milestones: [{ name: 'Survey', maxMarks: 5, startDate: '2027-01-04', endDate: '2027-01-15' }, { name: 'Design', maxMarks: 10, startDate: '2027-01-18', endDate: '2027-01-29' }],
  k6: { institute: '0024, Test Polytechnic', subject: 'CPE - 316004', subjectTeacher: 'Prof. C', minimumMarks: 20 },
};
const groups = () => [
  { id: 'G01', faculty: { github: 'ProfA', name: 'Prof. A' }, members: [{ roll: '10', name: 'Zed', github: 'zed' }, { roll: '2', name: 'Amy & Co', github: 'amy' }] },
  { id: 'G02', faculty: { github: 'profb', name: 'Prof. B' }, members: [{ roll: '5', name: 'Bob', github: 'bob' }] },
];
const base = {
  config, generatedAt: '2027-04-05T10:00:00Z', repo: 'o/r', currentWeek: 15, semesterComplete: true,
  reports: [
    { type: 'weekly', groupId: 'G01', week: 2, milestone: 'Survey' },
    { type: 'weekly', groupId: 'G01', week: 1, milestone: 'Survey' },
    { type: 'weekly', groupId: 'G01', week: 4, milestone: 'Design', duplicate: true },
    { type: 'individual', groupId: 'G01', week: 3, milestone: 'Design' },
    { type: 'weekly', groupId: 'G02', week: 3, milestone: 'Design' },
  ],
  marks: [{ student: 'zed', milestone: 1, value: 4 }, { student: 'zed', milestone: 2, value: 7.5 }, { student: 'amy', milestone: 2, value: 9 }],
};
/** Dataset with an uploaded list, built the same way as sync.js does. */
function withList(list, extra = {}) {
  const gs = groups();
  return { ...base, ...extra, groups: gs, studentList: K6.applyStudentList(gs, list) };
}

/** Reads a stored (uncompressed) ZIP, checking every CRC. */
function unzipStored(bytes) {
  const buf = Buffer.from(bytes);
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const files = {};
  let p = buf.readUInt32LE(eocd + 16);
  for (let i = 0; i < buf.readUInt16LE(eocd + 10); i++) {
    assert.equal(buf.readUInt32LE(p), 0x02014b50);
    const size = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28);
    const off = buf.readUInt32LE(p + 42);
    const start = off + 30 + buf.readUInt16LE(off + 26);
    const data = buf.subarray(start, start + size);
    assert.equal(K6.crc32(data), buf.readUInt32LE(p + 16));
    files[buf.toString('utf8', p + 46, p + 46 + nlen)] = data.toString('utf8');
    p += 46 + nlen;
  }
  return files;
}

/** Builds a deflated ZIP like Excel writes, to test reading uploaded files. */
function deflatedZip(files) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const n = Buffer.from(name);
    const raw = Buffer.from(text);
    const data = zlib.deflateRawSync(raw);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(K6.crc32(raw), 14);
    lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(n.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(8, 10); ch.writeUInt32LE(K6.crc32(raw), 16);
    ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(n.length, 28); ch.writeUInt32LE(offset, 42);
    parts.push(lh, n, data);
    central.push(ch, n);
    offset += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(central.length / 2, 8); end.writeUInt16LE(central.length / 2, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...parts, cd, end]));
}

test('K-6 without a list: every registered student in one sheet, by roll no., provisional', () => {
  const sh = K6.sheet({ ...base, groups: groups() });
  assert.deepEqual(sh.rows.map((r) => r.roll), ['2', '5', '10']); // across both teachers
  assert.equal(sh.final, false);
  assert.equal(sh.status, 'Provisional — enrolment / seat no. missing for 3 students');
  const zed = sh.rows[2];
  assert.deepEqual(zed.activities, [4, 7.5], 'one mark per milestone');
  assert.equal(zed.marks, 11.5); // total of the milestone marks, out of 5 + 10
  assert.deepEqual(sh.rows[0].activities, [null, 9]);
  assert.deepEqual(sh.rows[1].activities, [null, null]);
  assert.equal(sh.rows[1].marks, 0);
  assert.deepEqual(K6.milestones(base).map((m) => [m.n, m.name, m.max]), [[1, 'Survey', 5], [2, 'Design', 10]]);
  // a different finalMarksOutOf scales the total
  const half = K6.sheet({ ...base, config: { ...config, finalMarksOutOf: 30 }, groups: groups() });
  assert.equal(half.rows[2].marks, 23);
});

test('K-6 with the uploaded list: list names, unregistered students included, final sorted by seat no.', () => {
  const list = [
    { roll: '10', name: 'Zed Z.', enrolment: '2200240010', seat: '1300' },
    { roll: '02', name: 'Amy', enrolment: '2200240002', seat: '1200' },
    { roll: '5', name: 'Bob', enrolment: '2200240005', seat: '1250' },
    { roll: '7', name: 'Newcomer', enrolment: '2200240007', seat: '1100' },
  ];
  const sh = K6.sheet(withList(list));
  assert.equal(sh.final, true);
  assert.equal(sh.status, null);
  assert.deepEqual(sh.rows.map((r) => r.seat), ['1100', '1200', '1250', '1300']);
  assert.deepEqual(sh.rows.map((r) => r.name), ['Newcomer', 'Amy', 'Bob', 'Zed Z.']);
  assert.equal(sh.rows[0].registered, false);
  assert.equal(sh.rows[0].marks, 0);
  assert.equal(sh.rows[3].marks, 11.5);

  // still running → provisional and by roll no., even with every number present
  const running = K6.sheet(withList(list, { semesterComplete: false, currentWeek: 9 }));
  assert.equal(running.final, false);
  assert.equal(running.status, 'Provisional — up to week 9 of 15');
  assert.deepEqual(running.rows.map((r) => r.roll), ['02', '5', '7', '10']);

  // semester over but a seat no. missing → provisional, by roll no.
  const gap = K6.sheet(withList(list.map((x, i) => (i === 2 ? { ...x, seat: '' } : x))));
  assert.equal(gap.final, false);
  assert.equal(gap.status, 'Provisional — enrolment / seat no. missing for 1 student');
  assert.deepEqual(gap.rows.map((r) => r.roll), ['02', '5', '7', '10']);
});

test('K-6 print view and Excel: header from config, escaped, one sheet with print titles', () => {
  const ds = withList([{ roll: '2', name: 'Amy & Co', enrolment: 'E2', seat: 'S2' }], { semesterComplete: false, currentWeek: 6 });
  const h = K6.html(ds);
  assert.match(h, /Amy &amp; Co/);
  assert.match(h, /Institute Code and Name : 0024, Test Polytechnic/);
  assert.match(h, /Subject Teacher : Prof\. C/);
  assert.match(h, /Provisional — up to week 6 of 15/);
  assert.match(h, /<th class="act">Survey \(05\)<\/th><th class="act">Design \(10\)<\/th>/);
  assert.match(h, /<td>9<\/td><td><strong>9<\/strong><\/td>/);
  assert.match(h, /SLA Marks according to LE scheme<br>\(15\)/);
  assert.equal((h.match(/class="page k6"/g) || []).length, 1);

  const files = unzipStored(K6.xlsx(ds));
  for (const f of ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/worksheets/sheet1.xml']) assert.ok(files[f], f);
  assert.match(files['xl/workbook.xml'], /<sheet name="K-6" sheetId="1" r:id="rId1"\/>/);
  assert.match(files['xl/workbook.xml'], /_xlnm\.Print_Titles" localSheetId="0">'K-6'!\$8:\$9/);
  const s1 = files['xl/worksheets/sheet1.xml'];
  assert.match(s1, /<c r="A10" s="\d+"><v>2<\/v><\/c>/);
  assert.match(s1, /Amy &amp; Co/);
  assert.match(s1, /<c r="F10" s="\d+"><v>9<\/v><\/c>/); // Amy's "Design" mark
  assert.match(s1, /<c r="G10" s="\d+"><v>9<\/v><\/c>/); // total, after the 2 activities
  assert.match(s1, /Survey \(05\)/);
  assert.match(s1, /<mergeCell ref="E8:F8"\/>/);
  assert.match(s1, /Provisional — up to week 6 of 15/);
});

test('student list: CSV and Excel uploads, heading row found anywhere, list ends at the first empty row', async () => {
  const csv = ['﻿Roll no,Name,Enrollment No,Exam Seat No', '1,Aarav Patel,2200240001,110001', '', '# note',
    '"02","Shah, Diya",2200240002,', '7\tKabir\t22\t33'].join('\r\n');
  assert.deepEqual(K6.parseStudentList(csv), [
    { roll: '1', name: 'Aarav Patel', enrolment: '2200240001', seat: '110001' },
    { roll: '02', name: 'Shah, Diya', enrolment: '2200240002', seat: '' },
    { roll: '7', name: 'Kabir', enrolment: '22', seat: '33' },
  ]);
  assert.deepEqual(core.parseStudentList('5,Om Rao,E5,S5'), [{ roll: '5', name: 'Om Rao', enrolment: 'E5', seat: 'S5' }]);

  // A filled-in K-6 sheet: title rows above the heading, signature row and a stray table below.
  const rows = [['Maharashtra State Board'], ['K-6'], [], ['Roll no', 'Enrolment No', 'Exam Seat No', 'Name of the student', 'SLA Activities'],
    ['', '', '', '', 'Survey'], ['1', '2200240001', '110001', 'Aarav'], ['2', '2200240002', '110002', 'Diya'], [], ['', '', 'Name & Sign of Faculty'], ['', '1', '', '1–2', 'Pending']];
  assert.deepEqual(K6.parseStudentRows(rows).map((x) => `${x.roll}|${x.enrolment}|${x.seat}|${x.name}`), ['1|2200240001|110001|Aarav', '2|2200240002|110002|Diya']);

  // An Excel file as Excel writes it: deflated, shared strings, numbers, empty self-closing rows.
  const xlsx = deflatedZip({
    'xl/workbook.xml': '<workbook xmlns:r="x"><sheets><sheet name="List" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Type="t" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/sharedStrings.xml': '<sst><si><t>Roll no</t></si><si><t>Name</t></si><si><t>Enrolment no</t></si><si><t>Exam seat no</t></si><si><r><t>Aarav </t></r><r><t>Patel &amp; Co</t></r></si></sst>',
    'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row r="1"/><row r="2"><c r="A2" t="s"><v>0</v></c><c r="B2" t="s"><v>1</v></c><c r="C2" t="s"><v>2</v></c><c r="D2" t="s"><v>3</v></c></row>'
      + '<row r="3"><c r="A3"><v>1</v></c><c r="B3" t="s"><v>4</v></c><c r="C3"><v>2.200240001E9</v></c><c r="D3"><v>110001</v></c></row></sheetData></worksheet>',
  });
  assert.deepEqual(K6.parseStudentRows(await K6.readXlsxRows(xlsx)), [{ roll: '1', name: 'Aarav Patel & Co', enrolment: '2200240001', seat: '110001' }]);

  // Our own Excel download can be uploaded again.
  const ds = withList([{ roll: '5', name: 'Bob', enrolment: '2200240005', seat: '1250' }]);
  assert.deepEqual(K6.parseStudentRows(await K6.readXlsxRows(K6.xlsx(ds))), [{ roll: '5', name: 'Bob', enrolment: '2200240005', seat: '1250' }]);
  assert.deepEqual(K6.parseStudentList(K6.toCsv([{ roll: '1', name: 'Shah, Diya "D"', enrolment: 'E', seat: 'S' }])), [{ roll: '1', name: 'Shah, Diya "D"', enrolment: 'E', seat: 'S' }]);
});

test('student list matching: by roll no. or exact name, problems reported, numbers copied to members', () => {
  const gs = [{ id: 'G01', members: [{ roll: '2', name: 'Diya' }, { roll: '', name: 'aarav  patel' }, { roll: '9', name: 'X' }] }];
  const list = [{ roll: '1', name: 'Aarav Patel', enrolment: '2200240001', seat: '110001' }, { roll: '02', name: 'Shah, Diya', enrolment: '2200240002', seat: '' },
    { roll: '7', name: 'Kabir', enrolment: '22', seat: '33' }, { roll: '7', name: 'Kabir again', enrolment: '', seat: '' }];
  const r = core.applyStudentList(gs, list);
  assert.equal(r.rows, 4);
  assert.equal(r.matched, 2);
  assert.deepEqual(r.unmatched, ['7', '7']);
  assert.deepEqual(r.notListed, [{ roll: '9', name: 'X', group: 'G01' }]);
  assert.deepEqual(r.duplicates, ['7']);
  assert.deepEqual(r.incomplete, ['02', '7']);
  assert.equal(gs[0].members[0].enrolment, '2200240002');
  assert.equal(gs[0].members[0].seatNo, undefined);
  assert.equal(gs[0].members[1].seatNo, '110001');
  assert.equal(core.applyStudentList(gs, []), null);
  assert.equal(gs[0].members[1].seatNo, undefined, 'an empty list clears old numbers');
  const built = core.buildDataset({ issues: [], config: { ...config, faculty: [] }, repo: 'o/r', students: list });
  assert.equal(built.studentList.rows, 4);
  assert.equal(core.buildDataset({ issues: [], config: { ...config, faculty: [] }, repo: 'o/r' }).studentList, null);
});
