# CPE Capstone Progress Tracker (drpdpco/cpe-progress)

Milestone progress reporting **on GitHub** for 6th-semester Computer Engineering capstone projects.

- **Groups** submit one report for each of the 5 SLA milestones: date, activities completed, evidence, Git commit IDs.
- **Each student** submits their own individual task for each milestone.
- **Faculty** add remarks as GitHub comments.
- A **GitHub Action** verifies every commit ID against the group's repository, flags late or invalid reports, and rebuilds a **live dashboard** on GitHub Pages.

**Dashboard:** https://drpdpco.github.io/cpe-progress/
**Demo with sample data:** https://drpdpco.github.io/cpe-progress/?demo

---

## How it works

```
Student / group                    GitHub (this repository)                       Dashboard (GitHub Pages)
───────────────                    ───────────────────────                        ────────────────────────
Register group  ──issue form──▶  [Registration] issue ──┐
Group report    ──issue form──▶  [Group report] issue ──┤   GitHub Action
Individual rpt  ──issue form──▶  [Individual] issue ────┼─▶ scripts/sync.js ──▶  data.json ──▶ Overview, groups,
Faculty         ──comment──────▶  "/approve /remark …" ──┘   • verifies commits     students, review queue,
                                                            • posts a check comment CSV export, print
                                                            • applies labels
```

Nothing to host, no database, no passwords: GitHub accounts are the login, issues are the records,
and the full history (including edits) is kept by GitHub.

## Signing in

The dashboard opens on a login page with three options:

| Login | Who | How | Lands on |
|---|---|---|---|
| **Admin** | Project coordinator / HOD (`admins` in `config.json`) | GitHub account (sign-in key) | Overview + admin panel: semester settings, faculty/group allocation, links to edit `config.json`, run the sync, PDFs |
| **Faculty** | Assessing teachers (`faculty` in `config.json`) | GitHub account (sign-in key) | Their own dashboard: review submissions, remarks, marks |
| **Group** | Students | Select group number + type GitHub username | **My tasks**: a milestone picker and two tabs — *My individual task* and *Group report* — with review status, remarks and marks, plus **🎯 Milestones** (what to submit for each SLA milestone, when, and their own mark) |

Students are identified by their GitHub username, which must be listed in their group's registration. The
submission itself is made on GitHub (the dashboard opens the form with everything pre-filled), so GitHub
authenticates the student and the bot checks that the account belongs to the group. Students only see their own
group's pages. Note: like all GitHub Pages sites, the underlying data file is public; the login controls what
each role sees and does, not who can read the data.

## For students

1. **Register your group once** — *Issues → New issue → Register project group*: group number, title,
   repository URL and every member as `Roll number | Full name | GitHub username`.
2. **For each milestone**, by its last date, **every student** submits their own **Individual task submission** from their own GitHub
   account (*My tasks → 👤 My individual task*), and **one member** (usually the group leader) submits the
   **Group report** (*My tasks → 👥 Group report*). The dashboard pre-fills the forms on GitHub.
   **The group report is locked once one member has submitted it:** the other members see it as 🔒 Locked
   and can't submit another one for that milestone. The site checks GitHub just before opening the form, and the bot
   enforces the same rule: a later group report for that milestone by another member is marked *not counted*.
   Only the member who submitted it can change it, by editing the issue. If they can't, the teacher removes it
   (`/remove`) and the milestone opens again.
3. Put the commit SHAs from your project repo in **Git commit IDs** (`git log --oneline`).
4. Within a couple of minutes a bot comments with the checks (✅ commit found, ⚠️ late, …).
   **Edit the issue** to fix mistakes — never open a duplicate.
5. The assessing teacher reviews every submission — **Approved** or **Needs revision** — with remarks and marks.
   If revision is needed, edit the issue; the teacher reviews it again.

## For faculty

### Signing in

Click **Faculty sign in** on the dashboard. Faculty sign in with **their own GitHub account** (protected by
their GitHub username and password). The first time on each device:

1. Click **Create your sign-in key on GitHub**: sign in to GitHub if asked, set *Expiration* to the end of the
   semester (11 Mar 2027 or later), keep `public_repo` ticked and click **Generate token**.
2. Copy the key (starts with `ghp_`) and paste it into the sign-in box. Tick *Keep me signed in* only on your own computer.

The key is stored only in your browser and sent only to GitHub. Delete it any time from
GitHub → Settings → Developer settings → Personal access tokens. After signing in, faculty land on their own
dashboard; **✎ Enter marks** and **✎ Add remark** save directly (as GitHub comments under the faculty's account).
Faculty dashboards, the review queue and the consolidated marksheet are shown only to signed-in faculty.

The key decides who you are; the button only has to match it. **Faculty sign in** accepts only keys of accounts listed
under `faculty` in `config.json` (it refuses the admin's key), and **Admin sign in** accepts only the admin's key.
An admin who is also listed as faculty and uses Faculty sign in gets only the faculty view. The admin's key gives
admin rights on GitHub itself, so keep it as private as a password: never paste it on a shared or a teacher's computer.

### Assessing

Each faculty is assigned 4–5 groups in `config.json`. Submissions are **reviewed** (approve / needs
revision, with remarks) but carry no marks of their own. **Marks follow the CPE syllabus SLA assessment**: each student gets
one mark per milestone (SLA factor), out of that factor's maximum, 50 in all:

| # | Milestone (SLA factor) | Max | Schedule | Assessment |
|---|---|---|---|---|
| M1 | Project Selection & Problem definition | 10 | 16 Dec – 30 Dec 2026 | 30 Dec 2026 |
| M2 | Literature survey and data collection/ Gathering | 05 | 31 Dec 2026 – 13 Jan 2027 | 13 Jan 2027 |
| M3 | Design / concept of project/ Working - Execution of Project | 15 | 14 Jan – 27 Jan 2027 | 27 Jan 2027 |
| M4 | Stage wise progress as per Action plan/milestone/ psychomotor skills acquired | 10 | 28 Jan – 17 Feb 2027 | 17 Feb 2027 |
| M5 | Quality Report Writing | 10 | 18 Feb – 3 Mar 2027 | 3 Mar 2027 |

For each milestone a group submits **one group report** and every student **one individual task**, due by its last
date (30 Dec, 13 Jan, 27 Jan, 17 Feb, 3 Mar). Teachers can **review and mark as soon as students submit, or on that
last date**. Each milestone starts the day after the one before it ends. Teachers and students see the date as
**📝 Assessment by …** on the **🎯 Milestones** card (*My dashboard* / *My tasks*), in *📝 My marks* and in
the printed report. Marking for a milestone opens on its start date; marks entered after its end date are still accepted (the
marksheet shows the milestone as not marked until then). Saving again replaces a student's earlier mark.

**Your faculty dashboard** (*My dashboard* after signing in, bookmark it) shows, from the top:
**📥 Awaiting your review** (the 10 oldest submissions from your groups you haven't reviewed yet, each tagged
*👥 Group submission* — the group's report for a milestone, one per group, sent by one member — or *👤 Individual submission* —
one student's own task for a milestone, with a line of what was written), any marking problems, **Submissions · M1 …**
(pick a milestone: for each group, its group submission and then every student's individual submission, or
*Not submitted*), **🎯 Milestones** (each SLA milestone with what students should submit, its dates and marks, and
how many group reports, individual tasks and marks are in), **📅 Deadlines** (see below) and **📝 Marks** for each group — not a submission, but where you give
each student one mark per milestone. Click a submission to read it in full with its verified commits, then **✎ Review**. The **Review** page
lists the same submissions with filters. Click **✎ Enter marks** (or a milestone in the marksheet), pick the
milestone, type each student's marks (the dialog links each student's individual task and
the group report for it) and **Save marks**: it is saved as a comment on the group's registration issue. The bot reacts 👍 when the
marks are recorded (😕 if something needs fixing).

Commands you can also type directly as comments:

| Command | Effect |
|---|---|
| <pre>/marks milestone 1<br>22CE001: 8<br>22CE002: 7.5</pre> | SLA marks for milestone 1–5, one line per student (roll number or GitHub username), out of that milestone's maximum. Post on the group's registration issue (any of the group's issues works), on or after the milestone's start date. The latest entry for a student/milestone wins. `/marks week N` is no longer used — the bot explains this with 😕. |
| <pre>/deadline milestone 2 2027-01-15</pre> | M2's deadline for this group (its group report and every member's individual task). Post on the group's registration issue (assessing teacher or admin); the latest one wins. `/deadline milestone 2 reset` goes back to the milestone's last date. The dashboard's **📅 Deadlines** card writes this for several groups at once. |
| `/approve` or `/revise` | Review decision (assessing teacher or coordinator only): *Approved* / *Needs revision*. The dashboard's **✎ Review** button writes this together with the remark. |
| `/remark Good progress, add unit tests.` | Records a remark (multi-line allowed). Students are notified by GitHub. |
| `/remove <reason>` | Removes a group report or individual task (assessing teacher or admin); the dashboard's **🗑 Remove** button writes this. The bot closes the issue as *not planned*, so it disappears from the dashboard, marksheet and PDFs; the student is emailed the reason and can submit again. Restore: an admin clicks **Reopen issue** on GitHub. |
| Close as **not planned** or add label `excluded` | Removes spam/duplicates from the dashboard. |

**Milestone dates.** The admin sets each milestone's first and last date, and what students should submit for it, for
the whole class with **🎯 Edit milestones** (home page, or *✎ Edit milestones* on the **🎯 Milestones** card). The last
date is the students' deadline and the date teachers assess by. Milestones may share days, and there may be days between
them. It is saved in `milestones` in `config.json`, and submissions already received are checked again.

**Deadlines for a group.** Students never set deadlines. A teacher can change a milestone's deadline for their own
groups — an admin for any group — in **📅 Deadlines** (on the faculty dashboard; for admins also on the home page):
pick the milestone, the date (the last day to submit) and the groups, then **Save deadline** (or **Back to the last
date**). It is saved as a `/deadline milestone N YYYY-MM-DD` comment on each group's registration issue, so group
members following the issue get an email. Students then see the new date on *My tasks*, and anything submitted after it
is marked *Late* (reports already submitted are re-checked against the new deadline). The deadline can't be before the
milestone starts. A deadline set here wins over the milestone's last date, also when the admin changes that date later.

**Older records.** Until 24 December 2026 reports were weekly. Submissions and `/deadline` comments made for *week 1*
then count for M1.

**Who can do what:** marks and deadlines are accepted only from the group's assigned faculty, a coordinator, or the
repository owner. Remarks can be added by any configured faculty or coordinator. On the dashboard (and in a
printed report opened from it) a teacher sees only their own remarks, under *My remarks*; the admin sees everyone's
(*All faculty remarks*), and students see the remarks on their own reports. They are still comments on the GitHub
issues, so anyone who opens an issue on GitHub sees them all. Students' `/marks`, `/deadline` and
`/remark` comments are ignored.

Other pages: **Marks** (consolidated marksheet for all students, filter by faculty/group, CSV export),
**Review** (reports awaiting remarks, needing attention, late, and marking problems — filter by faculty, type, milestone).

## Progress reports (PDF)

Every night (00:00 IST) the workflow renders PDF reports in the department format and publishes them as assets of
the GitHub release **progress-reports**; the dashboard's **Reports** page links to them:

- one per group: group details, its report for each milestone (date, activities, evidence, Git commit IDs, faculty
  remarks, status), the SLA marks of every member (one per milestone), each member's individual progress, the
  milestones with their maximum marks and schedule,
  and signature blocks (`reportSignatures` in `config.json`);
- one per student, a consolidated marksheet, and one file with all groups;
- **Format K-6** (MSBTE Self Learning Assessment sheet) for the whole class.

Until the last milestone closes the reports are marked *Provisional — up to milestone N of 5*; the first nightly run
after its last date produces the **final** reports. To regenerate immediately: *Actions → Sync reports & deploy
dashboard → Run workflow* (keep "Generate PDF progress reports now" ticked). Any report can also be printed from
the browser via **🖨 Print** (`print.html`).

### Format K-6

**Admin only** (home page, **Marks** and **Reports**). One sheet for the whole class, whichever teacher
assesses each student: roll no., enrolment no., exam seat no., name, the student's mark under each SLA activity (the
five `milestones`, each headed with its maximum, e.g. *Quality Report Writing (10)*) and the total out of
`finalMarksOutOf` (50).
Get it as a **PDF** (nightly, next to the marksheets), **🖨 Print** it, or **⬇ K-6 Excel** for an `.xlsx` in the
department layout. Header values (institute code and name, program, semester, subject, subject teacher,
minimum marks) are in `k6` in `config.json`.

**Student list.** Admin → **⬆ Upload student list**: an Excel (.xlsx) or CSV file with a heading row
*Roll no · Name · Enrolment no · Exam seat no* and one student per row (a filled-in K-6 sheet works too).
Before saving, the dashboard checks the file: students matched to registered groups by roll no. (`01` = `1`) or
exact name, students not in any group, registered students missing from the list, missing numbers and duplicate
roll numbers. **Save list** stores it in this repository as `students.csv` with the admin's sign-in key (it needs
`public_repo`), and the K-6 updates in about 2 minutes. Upload again to correct it; each upload replaces the list.
Once a list is uploaded it decides who is on the K-6 and how names are spelled.

**Provisional → final.** The K-6 is sorted by **roll no.** and stamped *Provisional* (with the reason) until both:
the last milestone has closed, and every student in the list has an enrolment and exam seat no. Then it is **final**, has no
stamp, and is sorted by **exam seat no.** Print and Excel are final at once; the final PDF comes with the next
nightly run (or *⟳ Regenerate PDFs now*).

## Administration

Edit **`config.json`** and commit — the dashboard rebuilds automatically:

| Key | Meaning |
|---|---|
| `semesterStart`, `semesterEnd` | First and last day of the semester (`YYYY-MM-DD`), shown on the pages and reports. |
| `timezone` | Timezone used for deadlines (a deadline ends at midnight there). |
| `faculty` | The assessing faculty: `{ "github": "username", "name": "Prof. Name", "groups": ["G01", "G02", …] }`. Replace the `FACULTY_n_GITHUB` placeholders with real GitHub usernames. |
| `admins` | GitHub usernames of the admins (project coordinator, HOD): Admin login, can review and mark **any** group. (`coordinators` is accepted as an older name.) |
| `finalMarksOutOf` | Total SLA marks (50). If it differs from the sum of the milestones' `maxMarks`, the total is scaled to it. |
| `milestones` | The SLA milestones / assessment factors: `{ "name", "short", "maxMarks", "startDate", "endDate", "description" }` (dates `YYYY-MM-DD`). `endDate` is the deadline of the group report and the individual tasks, and the assessment date (the rules are in `web/schedule.js`). `description` is what students should submit for it — a list of points (`["…", "…"]`) or one text — shown in **🎯 Milestones** on the teachers' dashboards and on students' *My tasks*. The admin edits dates and descriptions on the dashboard with **🎯 Edit milestones**, which changes only the milestone lines. Teachers give one mark per student per milestone, out of `maxMarks`, from `startDate`; after `endDate` an unmarked or unreported milestone shows as overdue. `short` is the column heading on the marksheet. The two report forms in `.github/ISSUE_TEMPLATE/` list the milestones by number, name and marks (no dates) — keep them in sync when a name changes (a test checks it). |
| `reportSignatures` | Signature lines printed at the bottom of PDF reports. |
| `k6` | Format K-6 header: `institute` (code and name), `program`, `semester`, `subject`, `subjectTeacher`, `minimumMarks`. |
| `institute`, `courseName`, `semester`, `academicYear` | Shown in the header. |

**Private group repositories:** the default Action token can only read public repositories. To verify
commits in private repos, create a fine-grained token with *Contents: read* on those repos and save it
as the repository secret `VERIFY_TOKEN` (*Settings → Secrets and variables → Actions*).

**Labels** (`group-report`, `individual-report`, `verified`, `needs-attention`, `reviewed`, `late`, …) are created and kept
in sync automatically, so you can also filter reports directly in the GitHub Issues tab.

The sync runs on every issue/comment event, on every push, nightly at 00:00 IST, and manually via
*Actions → Sync reports & deploy dashboard → Run workflow*.

### Editing or removing a group

- **Edit** (wrong member username, repository URL, title…): group page → **Edit registration ↗**, or open the
  registration issue on GitHub → **⋯ → Edit** → fix → **Update comment**. Only the person who registered the
  group and the admin can edit it. Do **not** change the group number after students have submitted reports —
  remove the group and register it again instead.
- **Remove:** registration issue → **Close issue ▾ → Close as not planned**. **Restore:** **Reopen issue**.

## Starting a new batch (next academic year)

The tracker holds one batch per repository. Keep the finished batch as a permanent archive and start the
new batch in a fresh copy — students keep the same dashboard link.

**When the semester is over** (after the final PDF reports have been generated):

1. Download the final PDFs from the dashboard's **Reports** page (they also stay on GitHub).
2. Rename this repository for the archive: **Settings → General → Repository name** →
   `cpe-progress-2026-27`. Its dashboard moves to `https://drpdpco.github.io/cpe-progress-2026-27/`.
3. Freeze it: **Actions → Sync reports & deploy dashboard → ⋯ → Disable workflow**.

**For the new batch:**

4. On the archived repository click **Use this template → Create a new repository**, name it
   **`cpe-progress`**, **Public**. (This repository is already marked as a template.) The copy has all the
   code, forms and automation but none of the old submissions.
5. In the new repository: **Settings → Pages → Source: GitHub Actions**.
6. Edit **`config.json`**: `semesterStart`, `semesterEnd`, `academicYear`, the `faculty` list with group
   allocation, `admins`, and the dates of the `milestones`. Commit — the dashboard is live again at
   `https://drpdpco.github.io/cpe-progress/`.
7. New groups register as before. Faculty keep their GitHub accounts and sign-in keys.

| | Finished batch | New batch |
|---|---|---|
| Repository | `drpdpco/cpe-progress-2026-27` (archived, workflow disabled) | `drpdpco/cpe-progress` |
| Dashboard | `drpdpco.github.io/cpe-progress-2026-27` | `drpdpco.github.io/cpe-progress` (unchanged) |
| Data | Frozen: submissions, reviews, marks, final PDFs | Starts empty |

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
| `.github/ISSUE_TEMPLATE/` | Registration, group report and individual task forms |
| `.github/workflows/sync-and-deploy.yml` | Verifies, labels, builds and deploys |
| `scripts/lib/core.js` | Pure parsing/validation/dataset logic (tested) |
| `scripts/sync.js` | GitHub API sync: verification comments, labels, `data.json` |
| `scripts/sample-data.js` | Sample dataset generator for demo mode |
| `students.csv` | Class list for Format K-6: roll no., name, enrolment and exam seat no. (admin uploads it from the dashboard) |
| `web/k6.js` | Format K-6 sheet, Excel file, and reading/matching the student list (shared by dashboard, print view, sync and tests) |
| `web/` | Static dashboard (HTML/CSS/vanilla JS) |
| `test/` | `node --test` unit tests |

## Privacy note

GitHub Pages sites are public, and so is this repository, so student names, roll numbers, reports,
remarks and the enrolment / exam seat numbers in `students.csv` are visible to anyone with the link.
If that is not acceptable, make the repository private (students then need to be added as collaborators)
and remove roll numbers from the registration form.
