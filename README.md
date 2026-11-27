# CPE Capstone Progress Tracker

Weekly progress reporting **on GitHub** for 6th-semester Computer Engineering capstone projects.

- **Groups** submit a weekly report: date, activities completed, milestone achieved, Git commit IDs.
- **Each student** can submit their own weekly individual report.
- **Faculty** add remarks (and optional scores) as GitHub comments.
- A **GitHub Action** verifies every commit ID against the group's repository, flags late or invalid reports, and rebuilds a **live dashboard** on GitHub Pages.

**Dashboard:** https://profrhrathod.github.io/cpe-capstone-progress/
**Demo with sample data:** https://profrhrathod.github.io/cpe-capstone-progress/?demo

---

## How it works

```
Student / group                    GitHub (this repository)                       Dashboard (GitHub Pages)
───────────────                    ───────────────────────                        ────────────────────────
Register group  ──issue form──▶  [Registration] issue ──┐
Weekly report   ──issue form──▶  [Weekly] issue ────────┤   GitHub Action
Individual rpt  ──issue form──▶  [Individual] issue ────┼─▶ scripts/sync.js ──▶  data.json ──▶ Overview, groups,
Faculty         ──comment──────▶  "/remark … /score 8" ──┘   • verifies commits     students, review queue,
                                                            • posts a check comment CSV export, print
                                                            • applies labels
```

Nothing to host, no database, no passwords: GitHub accounts are the login, issues are the records,
and the full history (including edits) is kept by GitHub.

## For students

1. **Register your group once** — *Issues → New issue → Register project group*: group number, title,
   guide, repository URL and every member as `Roll number | Full name | GitHub username`.
2. **Every week**, one member submits the **Weekly group report** and every member submits an
   **Individual report** from their own GitHub account. The dashboard's *Submit report* page pre-fills the forms.
3. Put the commit SHAs from your project repo in **Git commit IDs** (`git log --oneline`).
4. Within a couple of minutes a bot comments with the checks (✅ commit found, ⚠️ late, …).
   **Edit the issue** to fix mistakes — never open a duplicate.

## For faculty

Comment on any report (or registration) issue:

| Command | Effect |
|---|---|
| `/remark Good progress, add unit tests.` | Records a remark (multi-line allowed). Students are notified by GitHub. |
| `/score 8` or `/score 4/5` | Optional score; can go on the line after `/remark`. |
| Close as **not planned** or add label `excluded` | Removes spam/duplicates from the dashboard. |

The dashboard's **Faculty review** page lists reports awaiting remarks, reports needing attention
(invalid commits, non-members, unknown group) and late reports, filterable by guide, type and week.
**✎ Add remark** copies a ready-made `/remark` comment and opens the issue.

Only the repository owner and the usernames in `config.json → faculty` can record remarks.

## Administration

Edit **`config.json`** and commit — the dashboard rebuilds automatically:

| Key | Meaning |
|---|---|
| `semesterStart` | Monday of week 1 (`YYYY-MM-DD`). Week *n* is due at the end of day `start + 7n − 1 + graceDays`. |
| `totalWeeks`, `graceDays`, `timezone` | Semester length, grace period, timezone used for deadlines. |
| `faculty` | GitHub usernames allowed to add remarks. |
| `facultyNames` *(optional)* | `{ "username": "Prof. Name" }` display names. |
| `milestones` | Milestone checklist (keep in sync with `.github/ISSUE_TEMPLATE/2-weekly-report.yml`). |
| `institute`, `courseName`, `semester`, `academicYear` | Shown in the header. |

**Private group repositories:** the default Action token can only read public repositories. To verify
commits in private repos, create a fine-grained token with *Contents: read* on those repos and save it
as the repository secret `VERIFY_TOKEN` (*Settings → Secrets and variables → Actions*).

**Labels** (`weekly-report`, `verified`, `needs-attention`, `reviewed`, `late`, …) are created and kept
in sync automatically, so you can also filter reports directly in the GitHub Issues tab.

The sync runs on every issue/comment event, on every push, nightly at 00:00 IST, and manually via
*Actions → Sync reports & deploy dashboard → Run workflow*.

## Development

Requires Node.js 20+ (no npm dependencies).

```bash
npm test                      # unit tests for parsing, validation, deadlines, remarks
npm run sample                # generate web/sample-data.json
GH_TOKEN=$(gh auth token) node scripts/sync.js --repo owner/name --dry-run   # build web/data.json without writing to GitHub
npm run serve                 # http://localhost:5173  (add ?demo for sample data)
```

| Path | Purpose |
|---|---|
| `.github/ISSUE_TEMPLATE/` | Registration, weekly and individual report forms |
| `.github/workflows/sync-and-deploy.yml` | Verifies, labels, builds and deploys |
| `scripts/lib/core.js` | Pure parsing/validation/dataset logic (tested) |
| `scripts/sync.js` | GitHub API sync: verification comments, labels, `data.json` |
| `scripts/sample-data.js` | Sample dataset generator for demo mode |
| `web/` | Static dashboard (HTML/CSS/vanilla JS) |
| `test/` | `node --test` unit tests |

## Privacy note

GitHub Pages sites are public, and so is this repository, so student names, roll numbers, reports
and remarks are visible to anyone with the link. If that is not acceptable, make the repository
private (students then need to be added as collaborators) and remove roll numbers from the registration form.
