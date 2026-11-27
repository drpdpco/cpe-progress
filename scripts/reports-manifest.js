#!/usr/bin/env node
'use strict';
/**
 * Adds the list of published PDF reports (GitHub release "progress-reports") to data.json
 * as `pdfReports`, so the dashboard can link to them.
 *
 *   node scripts/reports-manifest.js --data _site/data.json [--repo owner/name]
 */
const fs = require('node:fs');
const { GitHub } = require('./lib/github');

const TAG = 'progress-reports';
const ai = process.argv.indexOf('--data');
const dataFile = ai > -1 ? process.argv[ai + 1] : 'web/data.json';
const ri = process.argv.indexOf('--repo');
const repo = ri > -1 ? process.argv[ri + 1] : process.env.GITHUB_REPOSITORY;

async function main() {
  const ds = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
  ds.pdfReports = null;
  const gh = new GitHub(process.env.GITHUB_TOKEN || process.env.GH_TOKEN);
  const rel = await gh.request('GET', `/repos/${repo}/releases/tags/${TAG}`);
  if (rel.status === 200) {
    const assets = new Map(rel.data.assets.map((a) => [a.name, a]));
    const man = assets.get('reports.json');
    if (man) {
      const res = await fetch(man.url, { headers: { Authorization: `Bearer ${gh.token}`, Accept: 'application/octet-stream', 'User-Agent': 'cpe-progress' } });
      if (res.ok) {
        const m = await res.json();
        m.releaseUrl = rel.data.html_url;
        m.files = m.files.filter((f) => assets.has(f.name)).map((f) => ({ ...f, url: assets.get(f.name).browser_download_url }));
        ds.pdfReports = m;
      }
    }
  }
  fs.writeFileSync(dataFile, JSON.stringify(ds, null, 1));
  console.log(ds.pdfReports ? `PDF reports: ${ds.pdfReports.files.length} files (${ds.pdfReports.final ? 'final' : 'provisional'}, ${ds.pdfReports.generatedAt})` : 'No PDF reports published yet');
}

main().catch((e) => { console.error(e); process.exit(1); });
