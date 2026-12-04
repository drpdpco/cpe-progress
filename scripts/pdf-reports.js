#!/usr/bin/env node
'use strict';
/**
 * Renders web/print.html into PDF files with headless Chrome/Edge over the DevTools protocol
 * (no npm dependencies; needs Node 22+ for the built-in WebSocket).
 *
 *   node scripts/pdf-reports.js --site _site --out pdf-out [--demo] [--only groups|students|combined]
 *
 * Writes one PDF per group, one per student, a combined all-groups PDF, the consolidated and
 * per-teacher marksheets and Format K-6 sheets, plus reports.json describing them.
 */
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const os = require('node:os');
const { spawn } = require('node:child_process');

const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a.startsWith('--')) args[a.slice(2)] = process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[++i] : true;
}
const site = path.resolve(args.site || 'web');
const out = path.resolve(args.out || 'pdf-out');
const demo = !!args.demo;

function findChrome() {
  const candidates = [process.env.CHROME_PATH,
    '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium-browser', '/usr/bin/chromium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'];
  const found = candidates.find((p) => p && fs.existsSync(p));
  if (!found) throw new Error('Chrome/Edge not found — set CHROME_PATH.');
  return found;
}

function serve(root) {
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
  const server = http.createServer((req, res) => {
    const file = path.normalize(path.join(root, decodeURIComponent(req.url.split('?')[0])));
    if (!file.startsWith(root)) { res.writeHead(403); return res.end(); }
    fs.readFile(file, (err, buf) => {
      if (err) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': (types[path.extname(file)] || 'application/octet-stream') + '; charset=utf-8' });
      res.end(buf);
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

async function launch(chromePath) {
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cpe-chrome-'));
  const proc = spawn(chromePath, ['--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--remote-debugging-port=0', `--user-data-dir=${userDir}`, 'about:blank'], { stdio: 'ignore' });
  const portFile = path.join(userDir, 'DevToolsActivePort');
  for (let i = 0; i < 150 && !fs.existsSync(portFile); i++) await new Promise((r) => setTimeout(r, 100));
  if (!fs.existsSync(portFile)) throw new Error('Chrome did not start.');
  const port = fs.readFileSync(portFile, 'utf8').split('\n')[0].trim();
  let pages = [];
  for (let i = 0; i < 50 && !pages.length; i++) {
    pages = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).filter((t) => t.type === 'page');
    if (!pages.length) await new Promise((r) => setTimeout(r, 100));
  }
  return { proc, userDir, wsUrl: pages[0].webSocketDebuggerUrl };
}

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map();
  const listeners = new Map();
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
    } else if (msg.method && listeners.has(msg.method)) {
      for (const fn of listeners.get(msg.method)) fn(msg.params);
      listeners.delete(msg.method);
    }
  };
  return new Promise((resolve, reject) => {
    ws.onerror = () => reject(new Error('DevTools connection failed'));
    ws.onopen = () => resolve({
      send: (method, params = {}) => new Promise((res, rej) => { const n = ++id; pending.set(n, { resolve: res, reject: rej }); ws.send(JSON.stringify({ id: n, method, params })); }),
      once: (method) => new Promise((res) => { if (!listeners.has(method)) listeners.set(method, []); listeners.get(method).push(res); }),
      close: () => ws.close(),
    });
  });
}

async function render(page, url, file) {
  const loaded = page.once('Page.loadEventFired');
  await page.send('Page.navigate', { url });
  await loaded;
  const t0 = Date.now();
  for (;;) {
    const r = await page.send('Runtime.evaluate', { expression: 'document.body && document.body.dataset.ready === "1"', returnByValue: true });
    if (r.result.value) break;
    if (Date.now() - t0 > 30000) throw new Error(`Timed out rendering ${url}`);
    await new Promise((res) => setTimeout(res, 100));
  }
  const pdf = await page.send('Page.printToPDF', {
    printBackground: true,
    preferCSSPageSize: true,
    displayHeaderFooter: true,
    headerTemplate: '<span></span>',
    footerTemplate: '<div style="width:100%;font:8px serif;color:#555;text-align:center">Page <span class="pageNumber"></span> of <span class="totalPages"></span></div>',
  });
  fs.writeFileSync(file, Buffer.from(pdf.data, 'base64'));
  return fs.statSync(file).size;
}

async function main() {
  const ds = JSON.parse(fs.readFileSync(path.join(site, demo ? 'sample-data.json' : 'data.json'), 'utf8'));
  fs.mkdirSync(out, { recursive: true });
  const safe = (s) => String(s).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-|-$/g, '');
  const memberKey = (m) => String(m.github || m.roll || m.name || '').toLowerCase();
  const only = args.only;
  const jobs = [];
  if (!only || only === 'combined') {
    if (ds.groups.length) jobs.push({ name: 'all-groups-progress-reports.pdf', kind: 'combined', title: 'All groups — progress reports', q: 'all=groups' });
    if (ds.groups.length) jobs.push({ name: 'consolidated-marksheet.pdf', kind: 'combined', title: 'Consolidated marksheet', q: 'marksheet=1' });
    const facs = new Map();
    for (const gr of ds.groups) if (gr.faculty) facs.set(gr.faculty.github.toLowerCase(), gr.faculty);
    for (const [key, f] of facs) jobs.push({ name: `marksheet-${safe(f.github)}.pdf`, kind: 'faculty-marksheet', faculty: key, title: `Marksheet — ${f.name}`, q: `marksheet=1&faculty=${encodeURIComponent(key)}` });
    if (ds.groups.length) jobs.push({ name: 'k6-all-teachers.pdf', kind: 'combined', title: 'Format K-6 — all teachers', q: 'k6=1' });
    for (const [key, f] of facs) jobs.push({ name: `k6-${safe(f.github)}.pdf`, kind: 'faculty-k6', faculty: key, title: `Format K-6 — ${f.name}`, q: `k6=1&faculty=${encodeURIComponent(key)}` });
  }
  for (const g of ds.groups) {
    if (!only || only === 'groups') jobs.push({ name: `${safe(g.id)}-progress-report.pdf`, kind: 'group', group: g.id, title: `${g.id} — ${g.title}`, q: `group=${encodeURIComponent(g.id)}` });
    if (!only || only === 'students') {
      for (const m of g.members) jobs.push({ name: `student-${safe(m.roll || m.github || m.name)}.pdf`, kind: 'student', group: g.id, student: memberKey(m), title: `${m.name}${m.roll ? ` (${m.roll})` : ''}`, q: `student=${encodeURIComponent(memberKey(m))}` });
    }
  }

  const server = await serve(site);
  const base = `http://127.0.0.1:${server.address().port}/print.html`;
  const chrome = await launch(findChrome());
  const page = await cdp(chrome.wsUrl);
  await page.send('Page.enable');
  const done = [];
  try {
    for (const j of jobs) {
      const size = await render(page, `${base}?${j.q}${demo ? '&demo' : ''}`, path.join(out, j.name));
      done.push({ name: j.name, kind: j.kind, group: j.group || null, student: j.student || null, faculty: j.faculty || null, title: j.title, size });
      process.stdout.write('.');
    }
  } finally {
    page.close();
    chrome.proc.kill();
    server.close();
    try { fs.rmSync(chrome.userDir, { recursive: true, force: true }); } catch { /* temp dir */ }
  }
  const manifest = { generatedAt: new Date().toISOString(), dataGeneratedAt: ds.generatedAt, final: !!ds.semesterComplete, week: ds.currentWeek, files: done };
  fs.writeFileSync(path.join(out, 'reports.json'), JSON.stringify(manifest, null, 1));
  console.log(`\nGenerated ${done.length} PDFs (${manifest.final ? 'final' : `provisional, week ${manifest.week}`}) in ${out}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
