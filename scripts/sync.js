#!/usr/bin/env node
'use strict';
/**
 * Reads every registration / report issue in the tracker repository, verifies
 * Git commit IDs against each group's repository, posts (or updates) one bot
 * comment per report, keeps status labels in sync and writes data.json for the
 * dashboard.
 *
 *   node scripts/sync.js [--repo owner/name] [--out web/data.json] [--dry-run]
 *
 * Env: GITHUB_TOKEN (or GH_TOKEN) — required.
 *      VERIFY_TOKEN — optional PAT with read access to private group repositories.
 *      BOT_LOGIN    — login that writes bot comments (default github-actions[bot]).
 */
const fs = require('node:fs');
const path = require('node:path');
const core = require('./lib/core');
const { GitHub } = require('./lib/github');

const LABEL_DEFS = {
  'group-registration': ['1d76db', 'Capstone group registration'],
  'group-report': ['0e8a16', 'Group report for a milestone'],
  'individual-report': ['5319e7', 'Individual student task for a milestone'],
  verified: ['2da44e', 'All commit IDs verified'],
  'needs-attention': ['d93f0b', 'Automated checks found a problem'],
  reviewed: ['8250df', 'Faculty remark recorded'],
  late: ['fbca04', 'Submitted after the due date'],
  approved: ['0e8a16', 'Approved by the assessing teacher'],
  'needs-revision': ['b60205', 'Teacher asked for a revision — edit the issue'],
  excluded: ['cccccc', 'Ignored by the dashboard'],
};

function args() {
  const out = {};
  const a = process.argv.slice(2);
  for (let i = 0; i < a.length; i++) {
    if (!a[i].startsWith('--')) continue;
    const k = a[i].slice(2);
    out[k] = a[i + 1] && !a[i + 1].startsWith('--') ? a[++i] : true;
  }
  return out;
}

async function verifyReport(gh, report, group, repoCache, config) {
  const v = { hash: report.verifyHash, checkedAt: new Date().toISOString(), repo: null, repoStatus: 'none', commits: [], activity: null };
  const unverifiable = (status) => report.commitIds.map((id) => ({ input: id, sha: id, short: id.slice(0, 7), status, url: null }));
  if (!group || !group.repo) { v.commits = unverifiable('unverifiable'); return v; }

  const full = group.repo.fullName;
  v.repo = full;
  if (!repoCache.has(full)) {
    const r = await gh.request('GET', `/repos/${full}`);
    repoCache.set(full, r.status === 200 ? { ok: true, fullName: r.data.full_name } : { ok: false, status: r.status });
  }
  const info = repoCache.get(full);
  if (!info.ok) { v.repoStatus = 'inaccessible'; v.commits = unverifiable('unverifiable'); return v; }
  v.repoStatus = 'ok';
  v.repo = info.fullName;

  for (const id of report.commitIds) {
    const r = await gh.request('GET', `/repos/${info.fullName}/commits/${id}`);
    if (r.status === 200) {
      v.commits.push({
        input: id,
        sha: r.data.sha,
        short: r.data.sha.slice(0, 7),
        status: 'verified',
        message: String(r.data.commit.message || '').split('\n')[0].slice(0, 120),
        author: (r.data.commit.author && r.data.commit.author.name) || '',
        login: r.data.author ? r.data.author.login : null,
        date: r.data.commit.author ? r.data.commit.author.date : null,
        url: r.data.html_url,
      });
    } else if (r.status === 404 || r.status === 422) {
      v.commits.push({ input: id, sha: id, short: id.slice(0, 7), status: 'not-found', url: null });
    } else {
      v.commits.push({ input: id, sha: id, short: id.slice(0, 7), status: 'unverifiable', url: null });
    }
  }

  // Commits since the milestone started, up to the report date.
  const ms = core.milestoneOf(config, report.milestone);
  if (!ms || !ms.start) return v;
  const since = new Date(Date.parse(`${ms.start}T00:00:00${config.timezone || 'Z'}`)).toISOString();
  const until = new Date(Date.parse(report.date ? `${report.date}T23:59:59${config.timezone || 'Z'}` : report.createdAt)).toISOString();
  let q = `/repos/${info.fullName}/commits?since=${since}&until=${until}&per_page=100`;
  if (report.type === 'individual') q += `&author=${encodeURIComponent(report.author)}`;
  const act = await gh.request('GET', q);
  if (act.status === 200 && Array.isArray(act.data)) v.activity = act.data.length;
  return v;
}

async function ensureLabels(gh, repo) {
  const existing = new Set((await gh.paginate(`/repos/${repo}/labels`)).map((l) => l.name.toLowerCase()));
  // Group reports used to be weekly: rename their label once, which keeps it on the reports that have it.
  const { group } = core.TYPE_LABELS;
  if (existing.has(core.OLD_GROUP_LABEL) && !existing.has(group)) {
    const [color, description] = LABEL_DEFS[group];
    const res = await gh.request('PATCH', `/repos/${repo}/labels/${core.OLD_GROUP_LABEL}`, { new_name: group, color, description });
    if (res.status === 200) { existing.add(group); console.log(`Renamed the label ${core.OLD_GROUP_LABEL} to ${group}`); }
  }
  for (const [name, [color, description]] of Object.entries(LABEL_DEFS)) {
    if (!existing.has(name)) await gh.request('POST', `/repos/${repo}/labels`, { name, color, description });
  }
}

async function syncLabels(gh, repo, issue, desired) {
  const current = new Set(core.labelNames(issue));
  let changes = 0;
  const add = [...desired].filter((l) => !current.has(l));
  if (add.length) { await gh.request('POST', `/repos/${repo}/issues/${issue.number}/labels`, { labels: add }); changes++; }
  for (const l of core.MANAGED_LABELS) {
    if (current.has(l) && !desired.has(l)) {
      await gh.request('DELETE', `/repos/${repo}/issues/${issue.number}/labels/${encodeURIComponent(l)}`);
      changes++;
    }
  }
  return changes;
}

async function main() {
  const a = args();
  const repo = a.repo || process.env.GITHUB_REPOSITORY;
  if (!repo) throw new Error('Pass --repo owner/name or set GITHUB_REPOSITORY.');
  const dry = !!a['dry-run'];
  const out = a.out || 'web/data.json';
  const botLogin = process.env.BOT_LOGIN || core.DEFAULT_BOT;
  const root = path.resolve(__dirname, '..');
  const config = JSON.parse(fs.readFileSync(path.join(root, 'config.json'), 'utf8'));
  // Enrolment / exam seat numbers for Format K-6 (optional file, edited by the admin).
  const csv = path.join(root, 'students.csv');
  const students = fs.existsSync(csv) ? core.parseStudentList(fs.readFileSync(csv, 'utf8')) : null;

  const gh = new GitHub(process.env.GITHUB_TOKEN || process.env.GH_TOKEN);
  const vgh = process.env.VERIFY_TOKEN ? new GitHub(process.env.VERIFY_TOKEN) : gh;

  if (!dry) await ensureLabels(gh, repo);
  const issues = await gh.paginate(`/repos/${repo}/issues?state=all&sort=created&direction=asc`);
  const comments = await gh.paginate(`/repos/${repo}/issues/comments?sort=created&direction=asc`);
  console.log(`Fetched ${issues.length} issues and ${comments.length} comments from ${repo}`);

  let ds = core.buildDataset({ issues, comments, config, repo, botLogin, students });

  // Teacher/admin asked to remove a submission (/remove <reason>): close it as "not planned".
  const removals = core.findRemovals({ issues, comments, config, groups: ds.groups, botLogin });
  for (const x of removals) {
    console.log(`  removing #${x.issue} (requested by ${x.by}${x.reason ? ': ' + x.reason : ''})`);
    if (dry) continue;
    const res = await gh.request('PATCH', `/repos/${repo}/issues/${x.issue}`, { state: 'closed', state_reason: 'not_planned' });
    if (res.status !== 200) { console.log(`    could not close #${x.issue}: ${res.status}`); continue; }
    await gh.request('POST', `/repos/${repo}/issues/comments/${x.commentId}/reactions`, { content: 'rocket' });
    const issue = issues.find((i) => i.number === x.issue);
    Object.assign(issue, { state: 'closed', state_reason: 'not_planned' });
  }
  if (removals.length && !dry) ds = core.buildDataset({ issues, comments, config, repo, botLogin, students });
  const groupMap = new Map(ds.groups.map((g) => [g.id, g]));
  const byIssue = core.groupComments(comments);
  const repoCache = new Map();
  const MAX_VERIFY = Number(process.env.MAX_VERIFY || 80);
  let verified = 0;

  for (const r of ds.reports) {
    if (r.checked || verified >= MAX_VERIFY) continue;
    const g = groupMap.get(r.groupId);
    const v = await verifyReport(vgh, r, g, repoCache, config);
    const body = core.renderBotComment(r, g, v, config);
    const existing = core.findBotComment(byIssue.get(r.issue) || [], botLogin);
    if (!dry) {
      if (existing) await gh.request('PATCH', `/repos/${repo}/issues/comments/${existing.id}`, { body });
      else await gh.request('POST', `/repos/${repo}/issues/${r.issue}/comments`, { body });
    }
    // Reflect the new bot result in memory so this run's data.json is up to date.
    const fake = { id: existing ? existing.id : -r.issue, issue_number: r.issue, user: { login: botLogin }, body, created_at: v.checkedAt };
    if (existing) Object.assign(existing, { body });
    else comments.push(fake);
    verified++;
    console.log(`  verified #${r.issue} (${r.type} ${r.groupId} M${r.milestone}) -> ${v.commits.map((c) => c.status).join(', ') || 'no commits'}`);
  }
  if (verified) ds = core.buildDataset({ issues, comments, config, repo, botLogin, students });

  let labelChanges = 0;
  if (!dry) {
    const issueMap = new Map(issues.map((i) => [i.number, i]));
    for (const r of ds.reports) labelChanges += await syncLabels(gh, repo, issueMap.get(r.issue), core.desiredLabels(r, 'report'));
    for (const g of ds.groups) labelChanges += await syncLabels(gh, repo, issueMap.get(g.issue), core.desiredLabels(g, 'group'));
  }

  // Acknowledge faculty /marks comments: 👍 accepted, 😕 has a problem (details on the dashboard).
  let reacted = 0;
  if (!dry) {
    for (const x of ds._reactions) {
      if (x.has || x.commentId < 0) continue;
      await gh.request('POST', `/repos/${repo}/issues/comments/${x.commentId}/reactions`, { content: x.content });
      reacted++;
    }
  }
  delete ds._reactions;
  ds.appVersion = process.env.APP_VERSION || null;
  for (const r of ds.reports) delete r.verifyHash;
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(ds, null, 1));

  const summary = `Groups: ${ds.groups.length} · Group reports: ${ds.reports.filter((r) => r.type === 'group').length} · ` +
    `Individual reports: ${ds.reports.filter((r) => r.type === 'individual').length} · Newly verified: ${verified} · ` +
    `Removed: ${removals.length} · K-6 student list: ${ds.studentList ? `${ds.studentList.matched}/${ds.studentList.students} matched` : 'none'} · Marks: ${ds.marks.length} (problems: ${ds.markIssues.length}, reactions added: ${reacted}) · Label changes: ${labelChanges} · API calls: ${gh.calls + (vgh === gh ? 0 : vgh.calls)}${dry ? ' · DRY RUN' : ''}`;
  console.log(summary);
  console.log(`Wrote ${out}`);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Capstone sync\n\n${summary}\n`);
}

main().catch((e) => { console.error(e); process.exit(1); });
