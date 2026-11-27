# CPE Capstone Progress Tracker (drpdpco/cpe-progress)

Weekly progress reporting **on GitHub** for 6th-semester Computer Engineering capstone projects.

- **Groups** submit a weekly report: date, activities completed, milestone achieved, Git commit IDs.
- **Each student** can submit their own weekly individual report.
- **Faculty** add remarks (and optional scores) as GitHub comments.
- A **GitHub Action** verifies every commit ID against the group's repository, flags late or invalid reports, and rebuilds a **live dashboard** on GitHub Pages.

**Dashboard:** https://drpdpco.github.io/cpe-progress/
**Demo with sample data:** https://drpdpco.github.io/cpe-progress/?demo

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
   repository URL and every member as `Roll number | Full name | GitHub username`.
2. **Every week**, one member submits the **Weekly group report** and every member submits an
   **Individual report** from their own GitHub account. The dashboard's *Submit report* page pre-fills the forms.
3. Put the commit SHAs from your project repo in **Git commit IDs** (`git log --oneline`).
4. Within a couple of minutes a bot comments with the checks (✅ commit found, ⚠️ late, …).
   **Edit the issue** to fix mistakes — never open a duplicate.

## For faculty

Each faculty is assigned 4–5 groups in `config.json` and assesses the individual students of those
groups **every week** (out of `marksPerWeek`, default 10). Over 15 weeks that gives a total out of 150,
which the dashboard also scales to `finalMarksOutOf` (default 50).

**Your faculty dashboard** (*Faculty → your name*, bookmark it) shows a marksheet for each of your groups,
the reports waiting for your remarks and any marking problems. Click **✎ Enter marks**, type each
student's marks, and the dashboard copies a ready-made comment and opens the right GitHub issue — just paste
and click *Comment*. The bot reacts 👍 when the marks are recorded (😕 if something needs fixing).

Commands you can also type directly as comments:

| Command | Effect |
|---|---|
| <pre>/marks week 5<br>22CE001: 8<br>22CE002: 7.5</pre> | Weekly marks per student (roll number or GitHub username). Post on the group's weekly report, or on its registration issue if the group missed the week. The latest entry for a student/week wins. |
| `/marks 8` on an individual report | Marks for that student for that week. |
| `/remark Good progress, add unit tests.` | Records a remark (multi-line allowed). Students are notified by GitHub. |
| `/score 8` or `/score 4/5` | Optional rating of the report; can go on the line after `/remark`. |
| Close as **not planned** or add label `excluded` | Removes spam/duplicates from the dashboard. |

**Who can do what:** marks are accepted only from the group's assigned faculty, a coordinator, or the
repository owner. Remarks can be added by any configured faculty or coordinator. Students' `/marks` and
`/remark` comments are ignored.

Other pages: **Marks** (consolidated marksheet for all students, filter by faculty/group, CSV export),
**Review** (reports awaiting remarks, needing attention, late, and marking problems — filter by faculty, type, week).

## Administration

Edit **`config.json`** and commit — the dashboard rebuilds automatically:

| Key | Meaning |
|---|---|
| `semesterStart` | Monday of week 1 (`YYYY-MM-DD`). Week *n* is due at the end of day `start + 7n − 1 + graceDays`. |
| `totalWeeks`, `graceDays`, `timezone` | Semester length, grace period, timezone used for deadlines. |
| `faculty` | The assessing faculty: `{ "github": "username", "name": "Prof. Name", "groups": ["G01", "G02", …] }`. Replace the `FACULTY_n_GITHUB` placeholders with real GitHub usernames. |
| `coordinators` | GitHub usernames that can remark on and mark **any** group (e.g. project coordinator, HOD). |
| `marksPerWeek`, `finalMarksOutOf` | Weekly marks scale and the scaled final total. |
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
