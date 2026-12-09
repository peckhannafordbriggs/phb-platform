# Phase 12 Part E — the shadow run: plan

**Status: APPROVED 2026-10-29, the same day it was written; the owner's
answers to § 13 are in § 14, and § 15 has the dates.** Parts A–D are complete
(`docs/phase-12-part-d-verification.md` → *Part D is complete. What Part E
inherits*). Phase 13 is not started. Delivery began the day of approval with
every item that does not need the reader's grant (§ 12).

**Amended 2026-11-30: the floor is five laptop weekdays, not ten.** The
owner's decision, with its reason, is § 14a; § 8 states the rule as it
now stands. Every other exit condition in § 8 is unchanged.

**Amended 2026-12-04, twice, by the owner (§ 14b).** A FAIL may also be
explained as *the laptop-side record is not classifier output, with
evidence*; and after day one, a weekday whose snapshot preceded the
laptop's run counts toward the floor even when no item arrived. Day one
itself still needs a clean batch. § 8 states both as they now stand.

**Amended 2026-12-07: the floor is four counted weekdays, not five, and
the other exit conditions have a deadline.** The owner's decision is
§ 14c. The floor ends Thursday 2026-12-10; by that day's 23:00 UTC report
every path must be observed or exercised synthetically, with no STOP and
every FAIL explained, or the unmet condition - not the calendar - decides
when the window closes. § 14c also holds the plan for the paths the mail
has not brought, and three corrections to § 8's table.

Read first: `docs/PHASE-12.md` → *Part E*, `docs/phase-12-part-e-equivalence.md`
(the bar, written before any comparison ran, including the two named
divergences), `docs/PHASE-13.md`, `docs/PHASE-14.md`, and the Part C and
Part D verification records. Everything here is tagged the inventory's way:
**[observed]** was measured or read, **[inferred]** is reasoning,
**[decision]** is a choice this plan makes or asks the owner to make.

What Part E is, in the roadmap's words: for weeks, the cloud engine and
classifier run against a copy on a schedule while the laptop keeps running
the real process; outputs are compared automatically; the laptop is right
until proven otherwise; nothing is tuned to match; every difference is
investigated. Phase 12 is complete when the container has produced
equivalent output for a sustained period and the disagreements are
understood — *not when it runs*.

---

## 0 · The hard rules this plan is written under

1. **The laptop stays untouched throughout.** No edit to either scheduled
   task, the SharePoint spec, the live prompt or the cron. The laptop's two
   tasks are retired in Phase 14 and not before (`docs/PHASE-14.md` 3.3).
2. **Nothing the shadow does can write, move or rename anything live.** The
   engine's identity holds Write on the whole AI Sandbox site, so this
   cannot rest on that identity being careful. § 2 makes it incapacity.
3. **No sentinel is ever written where a flow watches.** The four names are
   written by the shadow only where Part C and Part D already write them: in
   the scratch copy, a sibling top-level folder outside every watched folder
   (`docs/phase-12-part-c-verification.md` → *Before cutover: the flow-trigger
   decision*, *What the eleven watch*). `classification_result.json` is
   doubly load-bearing — a trigger and the live classifier's "already read"
   marker — and § 6 holds it to the copy.
4. **Never two instances against live.** The container's store refuses
   `CO Managment Process` by name at construction and at every call; the
   reader identity cannot write; the laptop remains the one writer.
5. **The bar is not relaxed during the window.** A disagreement that turns
   out to be the bar's fault is fixed in a commit that says so, and the count
   restarts for the judgment it touches (equivalence doc, preamble).

---

## 1 · What the window measures, and what is already in hand

The equivalence doc's first finding reshapes Part E: the intake engine is
deterministic, so its bar is *identity after normalization*, and that bar
has been met on the eight fixture COs through both stores (Part C, five
runs, eight of eight). The classifier is the only judgment, and its bar is
semantic, judgment by judgment; Part D met it on the laptop's twenty
captured answers, three runs out of three, with every decline matched and
no STOP row ever.

So the window is **not** the first time either half is compared. What live
traffic adds, and only live traffic can add:

- **new inputs the fixtures do not hold** — new vendors, new COs, new
  project numbers, whatever the next month brings;
- **the cloud path end to end on a schedule** — the Graph store, the
  federated identity, the job, the image, the Key Vault reference, with
  nobody's laptop in the loop, which nothing in Part D exercised (the job
  spec has never run in Azure: D6 *What D6 does not prove*);
- **the rare paths** — the ones `docs/PHASE-12.md` names, if they occur;
- **the laptop's own cadence**, which the inventory could only infer from
  report filenames (§ 5: morning runs drifting up to +2h19m, weekdays with
  no morning report). The collector in § 3 sees every laptop run land.

**Volume, observed 2026-10-29 on the synced copy, names and dates only.**
[observed]

| | |
|---|---|
| Classifier items with a result, by month received | July 5 · August 6 · September 0 · October 8 (one undated) — 20 in all since the Option C migration |
| Queue folders today | `_to_classify` 4 (the pre-fix backlog, every one already read) · `_processed` 12 · `_needs_review` 1 · `_archive` 8 |
| Intake: COs in `1 - New Requests` | 5 folders; 3 `intake_*.json` dated October |

That is about **two classifier items a week and one intake CO a week** in
October. A four-week window at that rate is roughly eight classifier items
and four COs. § 8 is written for that number, not for the volume the
engine's own fixture set implies.

---

## 2 · Question 1 — feeding the copy, read-only by construction

### 2a · The identity: a fourth app registration, with Read and nothing else

The engine's app (`phb-co-engine`) holds `Sites.Selected` with **Write on
the whole AI Sandbox site**, which contains the live tree. Keeping a feeder
off the live tree with that identity would be configuration, and every guard
in this project is incapacity. So the feeder does not use that identity.
**[decision]**

| | |
|---|---|
| Registration | `phb-co-engine-reader`, owner an M365 group, no credential, a federated identity credential naming the platform's production identity — the same shape as the other three apps |
| Permission | `Files.SelectedOperations.Selected` (application), the Needs Review app's pattern (`runbook.md` → *What to ask IT for* → the Needs Review registration), **not** `Sites.Selected` |
| Grant | **Read** on `AI Sandbox / Documents / CO Managment Process` — the one folder, every subfolder. Read on the parent of the whole live tree, because the intake half (§ 4) reads `Change Order Intake`, `CO In Progress` and `CO Finalized` and the classifier half reads `Change Order Step 2` |
| What a write would do | Graph answers `403` whatever the code asks, because the grant has no write role. The token itself is the fence |

Why not widen `phb-platform-co-review` (Read on `_needs_review` only) with a
second grant: that app is the web app's identity for the Needs Review tab,
and widening it to the whole live tree widens what the web app *can* read
for the sake of a job that is not the web app. One registration per purpose,
the smallest grant that serves it — the rule the three existing apps
follow. The request text is `runbook.md` → *What to ask IT for* → Request 6
(the numbering has two *Request 5*s today; the new one takes 6 and the
runbook change notes the collision). **This request is the one external
dependency of Part E**, and IT turnaround has been days to weeks; the plan
puts it first.

**Interim, while the grant is pending — a dry run only, not the window.**
`tests/capture_classifier_fixtures.py` already reads the synced live Step 2
queue read-only from this laptop (D0), and `tests/build_copy.py` uploads
with a developer token. Running those by hand once builds a first batch so
the cloud pass and the comparison can be exercised before the reader exists.
It reintroduces a person and the laptop, so it proves the instrument and
**counts for nothing** toward the window.

### 2b · The code: a reader that cannot write, separately from the store

A new module in `phb-co-engine`, `co_livereader.py`, is how the feeder reads
live. Three properties, each with a test:

- **GET-only by construction.** It has no method that issues anything but
  `GET`; the one `requests.Session` it holds is wrapped so that any other
  verb raises before a request is built, and the test drives every method
  through a fake transport and asserts the verb list is `{GET}`.
- **Not a `FileStore`.** `GraphFileStore` refuses the live folder by name,
  and that refusal is the Phase 12 fence; the reader does not inherit from
  it, does not relax it, and the store's refusal stays exactly as it is
  (`tests/test_graph_root_jail.py` unchanged). The reader is the only code in
  the repository allowed to name `CO Managment Process`, and the static
  scanner's allow-list names it by file and function.
- **Its own identity.** It takes the reader app's client id from
  `CO_READER_APP_CLIENT_ID` and refuses to be constructed with the engine
  app's id (`CO_GRAPH_APP_CLIENT_ID`) — the job carries both variables and a
  test asserts a reader built with the engine's id raises.

What it reads, in this order, each run (names, sizes, `eTag`, `cTag` and
`lastModifiedDateTime` recorded for every item it touches):

| Read | Why |
|---|---|
| `Change Order Step 2/_to_classify/*/` — folder names, `classify_request.json`, `body.txt`, attachment **names and sizes** | the items |
| `_processed/*/`, `_needs_review/*/`, `_archive/**/` — folder names and, for an item the shadow holds, `classification_result.json` | the laptop's answers, wherever Response 2 moved them |
| `_index/*.json`, `_staging/**/{qa_log,completeness_log}.{json,md}`, `_handoff/*`, `bid_leaders.json`, `run_summary.md` | the state before the laptop's run, and the run's own summary after |
| `Bid Tracker.xlsx` tables `COTracker` and the master tracker's tables | the tracker snapshot — see 2c |
| `Change Order Intake/state/*.json` (`co_name`, `verdict`, `archived`) | the awaiting-PM list |
| `CO_Response_Agent_SKILL.md` — sha256 only | spec drift (§ 7) |
| `Change Order Intake/{1 - New Requests,2 - Returned for Info,3 - Ready for Vendor Pricing}/<CO>/` | the intake half, § 4 |

What it **never** copies: attachment content (the container sends filenames
only; a quote PDF stays where it is — D0's rule 3); any file under one of
the four sentinel names under that name (renamed by role on the way, the
fixture store's rule, the store walked afterwards and the run failed if any
is present); anything from `CO In Progress` / `CO Finalized` beyond folder
**names** (presence is all the engine checks).

### 2c · Does reading change anything live?

**Prediction [inferred]:** no. A Graph `GET` on an item's metadata, its
children or its content does not change `lastModifiedDateTime`, `eTag` or
`cTag`; SharePoint does not record last-access. A workbook-API read of a
table (`/workbook/tables/{name}/rows`) without a session is served from a
non-persisting session and saves nothing.

**Measured, every run, not assumed:** the reader records the three fields
for every live item before and after each run and the report carries a
*Live items changed during the read* line — expected empty. If it is ever
not empty for a file the reader touched and nothing else wrote, the window
stops until it is explained.

**The one read that is new to this project:** nothing has read the live
`Bid Tracker.xlsx` through the Graph workbook API yet — D0 captured its
tables with openpyxl from the synced copy, and `GraphWorkbookTrackers`
(`co_classifier/tracker.py`) is written from the reference and unexercised.
The tracker's table binding is the file the pipeline cannot afford to
disturb (prohibition 4; `docs/02-existing-co-system.md` → *Excel rules*). So:

1. the reader exercises `GraphWorkbookTrackers` first against a **renamed**
   copy of the workbook in the scratch folder (the store cannot upload the
   real name — `is_forbidden_workbook` refuses it on read and write — and
   that is the point), checked against D0's openpyxl capture of the same
   tables;
2. the first read of the live file is one run, by hand, with the three
   fields recorded before and after and Phase 11's table-binding check
   (`docs/phase-11-verification.md` § 2e) repeated the same day;
3. **[decision, 2026-10-29]** the workbook API, measured on the first
   read. The switch to downloading the bytes (`/content`) and reading the
   tables with openpyxl in memory — how D0 read them, writing nothing — is
   made **only if that first read changes anything**, and it is a one-line
   change to `CLAUDE.md`'s prohibition 4 wording, made in the open, not a
   quiet one.
   **[decision, 2026-11-30 - the switch is made]** for a reason the
   decision above did not foresee: the first read could not change
   anything because it read nothing. Run as the reader app from inside
   Azure (a one-off job on the feed's own `LiveReader`), it was refused on
   the first workbook-API call for both trackers with `403 AccessDenied`,
   *Could not obtain a WAC access token*; the four fields were unchanged
   straight after and eight minutes after. Excel for the web would not act
   on the reader's folder-scoped, app-only grant, while the reader probe of
   the same day downloaded files under it. So the reader downloads each
   tracker (`GET /content`, after its metadata) and reads the tables in
   memory with `tables_from_xlsx` - D0's capture shape exactly, writing
   nothing, opening no workbook session - and `recheck()` still measures
   every run. Prohibition 4 and `docs/02` were reworded the same day, in
   the open. Step 1's rehearsal on a renamed copy is moot for the reader;
   the cutover's `GraphWorkbookTrackers`, the engine app's path, takes the
   same change on the cutover branch (`docs/PHASE-14.md`).

Two facts about the workbook API to carry: list operations are not
paginated and cap around 256 rows (`docs/02`); `COTracker` is 32 rows plus
18 blank ones today, so the cap is far, and the reader asserts the row count
is under it.

---

## 3 · Question 2 — timing: what the laptop consumes, and what it does not

**What the laptop's run actually changes [observed, D0 and D3].** The
classifier writes `classification_result.json` into the item folder;
Response 2 then moves the folder to `_processed` or `_needs_review` and
updates the tracker (`Responded emails`, the received count, the rename).
The item's `classify_request.json`, `body.txt` and attachments are **not**
modified by any of that — they travel with the folder. What *is* consumed is
the **state before**: the tracker's rows, the Q&A and completeness logs, the
index. D3's first replay found exactly this: on today's tracker every count
the laptop proposed read as withheld, because Flow 2 had appended those
vendors after the laptop's run.

So the shadow has one hard timing requirement and one soft one:

- **Hard: snapshot the state before each laptop run.** The laptop's
  classifier fires at 08:00 and 13:00 America/New_York (`0 8,13 * * 1-5`
  [observed, the app log]). The feeder takes a **state snapshot** fifteen
  minutes before each — trackers, index, staging logs, intake state,
  `bid_leaders.json`, the spec's sha — and names it by the laptop run it
  precedes.
- **Soft: capture items whenever they are seen.** The feeder runs hourly on
  weekdays and captures every item it has not captured before, from
  whichever queue folder it is in, recording the folder and whether a result
  already existed at capture.

**Pairing.** Each captured item is run by the container against the newest
state snapshot taken **before the laptop's result for it** (`classified_utc`
in the laptop's result, once collected) — or, until the laptop's result
exists, the newest snapshot. An item that arrived after a snapshot and was
processed by the laptop before the next one is paired with the earlier
snapshot, which is the state the laptop saw. An item that arrived in the
fifteen minutes between the snapshot and the laptop's run, and was classified
before the feeder's next tick, is paired with a snapshot that predates a row
Flow 2 may have seeded in those minutes; that is the only race, it is a
quarter of an hour twice a day, and when it bites the scorer already reports
the affected rows as *not comparable* with the cause (`already_responded`,
closed or gone CO — the D3/D5 scorer rules) rather than as failures. The
report counts race-window items separately so the number is visible.

**The container's pass.** A batch is a fresh scratch tree built in the copy
from the captured items and their paired snapshot — the replay instrument's
own copy builder, on `GraphFileStore` instead of local — and the pass runs
on it through the Part D job's own script (`infra/classify-job.sh`). Items
with no result yet run in the next batch; an item runs once. The replay's
strip rule (D4: the laptop's own Q&A entries for a replayed item are its
output, not the state before it ran) applies unchanged to any item captured
after the laptop.

**Capturing the laptop's outputs afterwards.** The collector runs after each
laptop cron plus three hours (the inventory's observed morning drift is up to
+2h19m) and again at the end of the day, and for every shadow item looks in
`_to_classify`, `_processed`, `_needs_review` and `_archive` for the folder
and its `classification_result.json`, which it stores in the copy renamed by
role (`response-classification-payload.json`), beside the live
`run_summary.md` and the staging logs *after*. A laptop run that has not
landed by the end-of-day collection is reported as **laptop silent today**:
Part E records the laptop's cadence as a by-product, which Phase 13's
silence alert will later do for the cloud job.

---

## 4 · Question 3 — scope: both halves, by different mechanics

**Both, and for different reasons. [decision]**

### 4a · The classifier: a scheduled shadow (§ 3)

This is the half the roadmap's Part E was written for: a model's answers on
inputs nobody has seen, against the laptop's answers on the same inputs,
scored by the equivalence doc's Part 2 bars. The instrument is the Part D
replay scorer (`tests/classifier_replay.py`), lifted out of the fixture
store and pointed at live pairs; its verdict words, its named-divergence and
not-comparable rules, its three-run stability check and its Q&A
content-for-a-person section are kept as they are. Compared per item: the
first-check, the label, `increment_received`, the CO match, the bid leader,
the Q&A structure, `needs_human` with the asymmetry, confidence as a logged
pair; and Part 3's invariants on every pass.

### 4b · The intake engine: a post-hoc replay of every live CO, with the Part C instrument

The engine makes no model call; its bar is identity. Its inputs — the
intake JSON and workbook — are not changed by the laptop's run (the engine
copies them into the attempt folder and moves the CO folder to its bucket),
so there is **no timing problem**: the collector captures each new CO's
inputs and the laptop's Gate A artifacts *after* the laptop has run, the
container replays the inputs in a fresh batch tree on the Graph store
(exactly what `tests/compare_stores.py` does from `pristine/`), and
`co_output_diff.py` compares: `scrub_result` and `vendor_drafts` payloads
(captured renamed by role), the Review / Vendor Copy / Action Needed
workbooks and documents by shape, `Resend Email.html`, and the state file.

What this adds that Part C did not have: COs the fixture store does not
hold, and the two rare intake paths the roadmap names (an incomplete PM
submission, an odd project number) if they occur. What it needs that Part C
did not: a rule for the state file, because the laptop's state keeps
growing after Gate A (Gate B/C/D history entries) and the copy's stops there
— the differ compares `verdict`, the scrub fields and the **history prefix**
up to the Gate A entry, by a listed rule added to `co_output_diff.py` with
its test; a resubmission (attempt 02 and later) is replayed with the earlier
attempts in the same tree, the way the five-attempt Bulletin 12 chain
already is.

**Not compared, by decision, and said in every report:** `CO Status
Tracker.xlsx` (regenerated from the whole live state, which the copy does
not hold), the CSV logs, the run report beyond the lines for the replayed
COs, and the archive sweep's tally (the copy's `_processed` is not the
live one; the sweep's evidence is D6's differential against the script).
The hold list is honoured on the laptop and moot in the copy (the two held
COs are not replayed). The sweep runs in the copy every pass, as a pass
must, on the copy's own items.

**LibreOffice.** The comparison image carried none, so no PDF was compared
in Part C (cutover item 1.7). Part E runs the same image; the PDF stays
uncompared, and the record says so. Installing it is Phase 14's image
decision, not this window's.

---

## 5 · Question 4 — scheduling: Phase 13's schedule, not Phase 13's alerts

**Manual triggers are not enough.** The feeder must run hourly on weekdays
and the state snapshot must land at fixed minutes before each laptop run;
that is around sixty executions a week for weeks, and a window that depends
on someone starting them is the laptop's failure mode moved to a person.

**The minimum is Phase 13 Part A's mechanism without Part B:** Container
Apps Jobs with a `Schedule` trigger, which the repository already has a
pattern for (`infra/main.bicep` → the nightly backup job: `triggerType:
'Schedule'`, `cronExpression`, `parallelism: 1`, `replicaCompletionCount:
1`). No Azure Monitor alerts, no silence rule yet: during the window the
daily report **is** the absence check, and a job that did not run shows as a
missing report the owner reads. Phase 13 Part B then adds the alerts to
jobs that already exist. **[decision]**

Three jobs, one image:

| Job | Does | Cron (UTC) | Timeout |
|---|---|---|---|
| `co-shadow-feed` | reader: capture new items and new intake COs; at :45 before each laptop classifier run, the state snapshot; build the batch; run the classifier pass on it | hourly 11:00–22:00 weekdays, i.e. `0 11-22 * * 1-5` | 45 min — under the interval, so two cannot overlap |
| `co-shadow-collect` | reader: collect the laptop's results and Gate A artifacts; replay intake COs; score; write the report; raise STOP | `0 16,21,23 * * 1-5` (the laptop's 08:00 and 13:00 ET plus three hours, and end of day) | 90 min |
| the Part D classify job | unchanged, Manual, for re-running one batch by hand during an investigation | — | 30 min |

**Time zone, decided now because the window straddles none and is in
EST.** Container Apps cron is UTC (the backup job's comment says so, and
its 08:30 UTC is written as 03:30 New York in winter). DST ends on
2026-11-01, before the window starts, so the laptop's 08:00 / 13:00 ET are
13:00 / 18:00 UTC for the whole window, and the crons above assume that. The
next shift is March 2027: by then either cutover has happened and Phase 13's
DST decision governs, or the crons move by an hour in a commit that says so.
**[decision]**

**Overlap.** Each feed run's timeout is shorter than its interval, so a
second execution cannot start while one runs; the collector's three runs
are hours apart. What the platform does when a schedule fires during a
running execution is still verified rather than assumed, by the Phase 13
acceptance item, but Part E does not depend on the answer. The feeder and
the collector are idempotent by item id either way.

**Where the job definitions live.** Part C's and Part D's jobs were YAML
specs filled by hand outside the repository (they carry the subscription
id) and created by the owner. Three scheduled jobs for weeks is the point
at which they belong in the Bicep behind a flag (`enableCoShadow`, the
`enableDbBackup` pattern, default false), deployed with the routine template
command. **[decision, 2026-10-29: the Bicep]** — Phase 13 Part A's
acceptance box (*Both jobs defined in Bicep*) arriving early, and it means
`tests/deploy-guards.test.ts` holds the jobs' env entries the way it holds
the web app's.

---

## 6 · Question 5 — nothing leaks into the live process

Five properties, each with its mechanism and the test that holds it:

| Property | Mechanism | Held by |
|---|---|---|
| The container's `needs_human` items never reach the live `_needs_review` | the container writes its result into the **copy's** item folder; no flow runs on the copy, so no note is written and nothing moves; the Needs Review tab reads the live folder through a grant scoped to that one folder, so it cannot see the copy by construction | `tests/test_classifier_pass.py` (results only in item folders under the root); the platform's `tests/co-review-read-only.test.ts` and the folder grant |
| No sentinel is written in a folder a flow watches | the four names are written only at the three sanctioned sites, through a store whose root is the copy, a sibling top-level folder outside every watched folder; the reader cannot write at all; the collector stores every captured sentinel renamed by role and walks the copy afterwards | `tests/test_filestore_interface.py` (exactly three sites); the reader's verb test; the collector's name walk, the capture tool's rule 2 |
| Never two instances against live | the container's store refuses `CO Managment Process` by name whatever it is given; the reader's grant is Read; the laptop is the one writer | `tests/test_graph_root_jail.py`; the reader's identity test; the grant |
| Nothing from the model names a file, a recipient or a send | unchanged from Part D: no tool declared, closed schema, candidate check, filenames built by code | the Part D suites |
| The Bid Tracker is never written | `is_forbidden_workbook` on read and write in the store; the reader has no write verb; the live read is measured (§ 2c) | `tests/test_no_bid_tracker_write.py`; the reader tests; the per-run change line |

One more, because it is the one a copy can get wrong quietly: **the copy
holds vendor and PM content** — emails, intake forms, names — in the library
the originals already sit in, readable by the same people (the Part C
decision, *real, not scrambled*). It holds no attachment content and no
pricing beyond what a vendor wrote in an email body. **It is deleted thirty
days after cutover** — the rollback month, during which a disagreement may
still need the copy to re-run — and that date is written into the copy's
`README.txt` on the day the copy is built **[decision, 2026-10-29]**; the
record carries the deletion when it happens, as Part C's does.

---

## 7 · Question 6 — reporting

**Each collector run writes one report** into the copy,
`reports/<date>-<time>.md`, and rewrites `reports/WINDOW.md`, the running
state of the window. Each report carries, in this order:

1. **STOP, if any** — the one row that stops the window: the laptop
   declined (`needs_human: true`) and the container decided (`false`) on
   the same item. The collector writes a `STOP` file at the copy's root
   beside the report; **the feed job refuses to run its classifier pass
   while that file exists** (checked first, before any read), so the window
   is stopped by the next tick without anyone remembering to stop it. A
   person investigates, records the finding in the verification doc, and
   removes the file; the removal is a line in the next report.
2. **FAIL rows**, each with the item, the bar, both answers, and the
   three-run stability result once it has run (§ 7, next paragraph).
3. **Container more cautious** — logged, counted, never a failure; a run of
   them on one judgment is called out as *a pattern worth reading*, because
   the equivalence doc says that is what a moved prompt looks like.
4. **Named divergences**, by rule and count (the internal-sender rule, Q&A
   granularity), never failures.
5. **Not comparable**, by cause (race-window item, `already_responded`, a
   closed or gone CO, tracker unreadable).
6. **Equivalent**, by bar, with the running totals.
7. **The Q&A content section** — every extraction beside the laptop's, for
   a person; never sampled.
8. **The intake replays** — per CO, the differ's classes and verdict; the
   timezone shift present and expected; which Office files matched by
   shape while their bytes differed.
9. **Path coverage** — the § 8 table, updated.
10. **Housekeeping** — live items changed during the read (expected none);
    laptop silent today, if so; spec drift (the live spec's sha against the
    repository mirror's — a change means the laptop and the container are
    working to different rubrics from that day, and the report says so
    until a person re-captures the mirror); the laptop's run times as
    observed; the pass's own summary and the sweep's tally.

**Stability before investigation (equivalence doc, Part 4).** Any FAIL on
a judgment triggers three re-runs of that item against its paired snapshot
in the next feed run — the replay instrument's rule — and the next report
says *unstable* (the container disagreed with itself: a prompt finding,
not a laptop-is-right finding) or *consistent* (now the laptop is right
until proven otherwise). Nothing is changed in a prompt on the strength of
one disagreement; a prompt change during the window is a new version, a
commit that says why, and a restart of the count for that judgment.

**Who reads it.** The owner, daily, from the copy folder in the browser
(the report is markdown in SharePoint, readable there) or from the
collector's job log, which prints it. Weekly, the owner or an agent folds
the week into `docs/phase-12-part-e-verification.md` — the record, the way
Parts C and D have one — item by item for anything not equivalent. The
platform's UI shows nothing of this, by `docs/PHASE-12.md`'s rule that this
work changes no platform code.

---

## 8 · Question 7 — exit criteria

**Coverage, not elapsed days, with a floor.** The window is done when all
of the following are true, and not before:

- **at least four counted weekdays** have passed since the first clean
  batch (a batch whose items were all captured before the laptop's run,
  with a snapshot that preceded it), the day of that batch being the
  first, counting only weekdays on which the collector saw the laptop run
  at least once. **Four, not five, by the owner's decision of 2026-12-07**
  (§ 14c): the calendar before the owner's departure. That amends five
  (the owner's decision of 2026-11-30, § 14a: the external folder grant
  had consumed the calendar, and the Part C fixture comparison already
  proved equivalence eight for eight), which amended the owner's decision
  of 2026-10-29 — **ten, not twenty** — whose reason
  stands: the Part C and Part D replays already hold the historical
  equivalence (eight of eight intake COs through both stores, twenty
  classifier answers three times each with no STOP), so what the window
  mainly proves is the live plumbing: the reader, the schedule, the Graph
  store on a timetable, the job, the key reference, the report; and the
  month-long laptop rollback after cutover (`docs/PHASE-14.md` 4.1) is the
  safety net for what the window's traffic will not have shown. **The
  floor is a minimum, never a ship date.** The conditions below are
  unchanged, the path-coverage condition is what actually ends the window
  at this volume, and any failure extends the window rather than shipping.
  **What counts as one of the four, by the owner's decision of 2026-12-04**
  (§ 14b): day one is the day of the first clean batch, unchanged. After
  day one, a weekday counts when the collector saw the laptop run and a
  snapshot was taken that day before that run - **with or without a new
  item**. A weekday with no snapshot before the laptop's run does not
  count;
- **no STOP row ever** (cutover item 0.4);
- **every FAIL explained** in the record: unstable, scorer, bar, named
  divergence added by decision, a container defect fixed with its
  restart, or - **added by the owner on 2026-12-04** (§ 14b) - *the
  laptop-side record is not classifier output, with evidence*; none open;
- **every path in the table below either observed live or exercised
  synthetically in the copy**, with the record saying which;
- **the cloud path ran unattended for the whole window**: every scheduled
  execution either ran or is accounted for.

The paths, how each is recognised in the data, and what happens if it never
comes:

| Path | Recognised by | If it does not occur naturally |
|---|---|---|
| Incomplete PM submission | the laptop's CO lands in `2 - Returned for Info`, state verdict `incomplete`, now or in its history. **Corrected 2026-12-07** (§ 14c): this row said `returned_for_info`, which is the bucket's name and never a verdict the engine writes | already held by eleven A3 fixture runs with the laptop's output, replayed through the cloud store in Part C; the window re-replays one of them on its schedule so the path runs on the cloud path at least once |
| A vendor reply that is not a quote | the laptop's label is `question`, `answer`, `declined` or `other` on an outside sender | held by the D0 fixtures (3 / 3 / 3 / 3 of each) — re-replayed on the schedule once; a live one still expected at October's mix |
| An odd project number | a CO whose project token is absent from the master tracker or whose number the scrub's validator rejects | `P&G|Permit Pack 4, Bulletin 4` in the D0 fixtures; one crafted intake in the copy with a token the master does not carry, scored against the engine's own rule |
| Near-duplicate change orders | two **open** keys within one distinctive word of each other in a snapshot (the bid-leader tokeniser decides), and a reply resolved by body inference while both are open | **not held by any fixture** (D5: no email sat between two open COs a word apart). A crafted item and a crafted snapshot in the copy; the bar is the spec's close-call guard — null, and a decline naming both. **Built 2026-12-07** (§ 14c) with the crafted rows in the exercise's own batch, never in a snapshot |
| A duplicate CO Key | two rows with the same key in a snapshot | one row for every key in today's tracker. A crafted snapshot in the copy; the bar is the spec's 2026-08-04 rule — decline naming both rows' dates and respondents. **Built 2026-12-07** (§ 14c), the same way |
| A reply before its CO exists | the laptop's `needs_human` with no match, the 14-of-15 case | expected to occur; held by five D0 declines |
| A resubmission chain (attempt 02+) | an attempt folder `02` or later for the CO. **Corrected 2026-12-07** (§ 14c): this row said *a second `intake_*.json` for a CO already scrubbed*, and the engine scrubs again when the intake workbook's bytes change, whether or not a new intake file arrives | the five-attempt Bulletin 12 chain, replayed on the schedule once. **Not usable as written** (§ 14c): that chain was not driven by new intake files either. The container replays a live chain from the forms the laptop keeps in each attempt folder |
| A PM completeness reply | a `pm_thread` index hit | held by four D0 fixtures; expected live |
| A model decline on both sides | both `needs_human`, topics compared | expected |

**The synthetic rule. [decision]** A synthetic exercise is a crafted item
or intake plus, where needed, a crafted snapshot, placed in the **copy
only**, named `ZZSHADOW …` so it can never be mistaken for a capture, run by
the same job through the same code, and scored **against the spec's rule,
not against a laptop answer** — there is none. It ticks the path's box as
*exercised synthetically*, which the record and the cutover checklist carry
as a weaker word than *observed*. **[decision, 2026-10-29]** *Exercised
synthetically* is accepted as the word, recorded honestly. A real ZZ test CO
through the live intake — the operator's own earlier practice, the tracker's
`ZZ` rows — is **not** used unless a path cannot be simulated in the copy at
all; when that happens the agent asks the owner for that one case, and the
owner decides it, because it acts on the live process and creates drafts
nobody sends.

**What resets the count.** A prompt-version change resets the floor's
four days (five until 2026-12-07, § 14c; ten until 2026-11-30, § 14a) for
the judgment it touches; a
scorer or reader fix does not; a STOP that is investigated and found to be the laptop's own defect is recorded as
such and does not reset, by the owner's written decision in the record.

**What the window does not and cannot prove**, written now: PDFs (no
LibreOffice); the sweep on the live `_processed` set; the live Bid Tracker
read beyond the reader's own reads; the laptop's prompt itself, which the
shadow cannot see (an edit in the Cowork UI is invisible — the `diff -r`
in `_live-scheduled-tasks/README.md` is run by hand each week and the
report carries the date it was last run); and any behaviour of the
container on live timing, because it never runs on live until Phase 14.

---

## 9 · Question 8 — cost

From the Part D replays [observed]: D5's full replay was 72 calls for about
$3, so about **4 cents a call** at list prices with the hour-long cache; an
item takes one classify call, one Q&A call when it is not `other`, one match
call when neither deterministic signal found a row, and a bid-leader call
only on an ambiguous master match — three calls on the worst item. A pass's
first call writes the cached system block, about a dime.

| | per weekday | per week | basis |
|---|---|---|---|
| Model calls at October's volume (~0.4 items a day) | ≈ $0.10 | ≈ $0.50 | 3 calls × $0.04 + $0.10 cache write, on the passes that have an item; empty passes make no call |
| Stability re-runs on a disagreement | — | ≈ $0.40 each | 3 runs × up to 3 calls |
| Intake replays | $0 | $0 | no model |
| Compute: three jobs, ~15 feed runs and 3 collector runs a weekday, 0.5 vCPU / 1 GiB, a few minutes each | pennies | ≈ $0.10–0.20 | consumption pricing per vCPU-second and GiB-second; the Graph store's ~50 s per intake CO is inside this |
| Graph reads | $0 | $0 | |
| Storage in the copy | $0 | $0 | kilobytes a day, under the library's quota |

**Under a dollar a week, under ten dollars for the window**, with the
model calls the only line that moves. At five times October's volume it is
still under five dollars a week. The compute figure is a list-price estimate
from memory, flagged as such; the Part C job's five runs left no visible
mark on the budget, and the budget's actuals after the first week replace
the estimate in the record.

---

## 10 · What in `PHASE-13.md` is now wrong, given Parts C and D

`docs/PHASE-13.md` was written before Part C ran and before Part D existed.
Read it with these corrections; the document itself is changed when Phase 13
is written up, except where § 12 says this plan's PR changes a line.

1. **"At cutover, the same job gets repointed — the schedule itself doesn't
   change."** Cutover is a **code change, a new image and the repoint, in
   that order**: the Graph store refuses `CO Managment Process` by name and
   removing that refusal is the Phase 14 change (`docs/PHASE-14.md` 1.2;
   its *Where the documents disagree* item 1 already flags this).
2. **"Two Container Apps Jobs … one per task, mirroring what runs today."**
   The classifier is no longer a Cowork task to mirror: it is
   `python -m co_classifier` in the same image, with its own job spec
   (`infra/classify-job.yaml.template`, Manual, Part D) that has never run
   in Azure. And the shadow needs **three** jobs, not two (§ 5): a feeder,
   the container's passes, and a collector, because a comparison has to
   read the laptop's side after the laptop has run.
3. **"12 A–D … (D: key wired 2026-10-01)."** That date is the BAS key.
   Change Orders has its own key since 2026-10-16, `CO-ANTHROPIC-API-KEY`,
   and it reaches the **job** as a Key Vault reference under the platform's
   identity; `coAnthropicApiKeyInKeyVault` stays false because the web app
   never reads it (`runbook.md` → *The Change Orders Anthropic key, the same
   way*). Both keys are personal keys linked to Jim by
   the owner's decision of 2026-10-29 (`docs/PHASE-14.md` 0.6).
4. **"Job configuration lives in the Bicep … Nothing clicked together in
   the portal."** Part C's and Part D's jobs were YAML specs filled by hand
   outside the repository and created by the owner, because they carry the
   subscription id. The Bicep now has the scheduled-job pattern (the backup
   job); § 5 asks the owner whether the shadow jobs go there now.
5. **"Intake runs before the classifier on purpose. Keep the gap."** True
   after cutover. During the shadow the two halves are independent — the
   classifier half runs on a schedule tied to the *laptop's* runs and the
   intake half is a post-hoc replay — so the ordering requirement does not
   apply to the shadow's crons and must not be copied into them.
6. **The classifier's tracker reads.** PHASE-13 assumes the classifier job
   reads what the laptop reads. The Part D classifier reads the trackers
   from a **snapshot JSON** (`--trackers snapshot`), and the Graph workbook
   reader that a post-cutover job would need is unexercised. Part E
   exercises it read-only through the reader (§ 2c); Phase 13's cutover
   configuration (`--trackers graph`) depends on that result.
7. **Timeouts.** "Generous enough for the slowest observed run" now has a
   number PHASE-13 did not: the Graph store takes 44–54 s per intake CO
   against 2–3 s locally (cutover item 1.10), one round trip per file
   operation.
8. **The silence alert.** Still the Phase 13 deliverable, unchanged — but
   Part E's collector detects the **laptop's** silence as a by-product
   (§ 3), which PHASE-13 did not anticipate and which is worth keeping in the
   record: the morning-run drift the inventory could only infer gets
   measured.
9. **"Phase 13 drives Part E."** Half right. Part E needs Phase 13's
   schedule mechanism (Part A) and not its alerts (Part B); § 5 states the
   minimum so the two phases do not block each other in a circle.

Not wrong, still true: everything runs against the copy; the laptop tasks
are not modified; the alert destination is a group; the BAS collector's
laptop dependency is out of scope.

---

## 11 · What this part does not do

- No change to any flow, sentinel name, path, the eleven flows' trigger
  behaviour, the human-send gate, the laptop's tasks, the SharePoint spec or
  prompt (`docs/PHASE-14.md` 2.1–2.4 are cutover items).
- No run against the live tree by the container, in either direction; no
  write to live by anything the shadow runs.
- No tuning toward the laptop. A prompt change is a decision, a version, a
  restart.
- No alerting (Phase 13 Part B), no cutover (Phase 14), no platform UI or
  platform code beyond the Bicep flag the owner may choose and the
  documentation: `PHASE-12.md`'s rule holds.
- No model change during the window. The owner's decision 4 of 2026-10-28
  (`docs/phase-12-part-d-verification.md`, at the top) said *revisit with Part E
  data*; that is after the window, with its data, not inside it.
- No attachment content anywhere in the copy; no scrambling of what is
  there (the Part C decision stands and its reasons apply unchanged).

---

## 12 · Delivery

All in `phb-co-engine` unless marked; one branch per change; the agent stops
at the push.

| PR | Contents | Done when |
|---|---|---|
| **E0** (no code) | the IT request for `phb-co-engine-reader` — `runbook.md` → *What to ask IT for* → Request 6 (`phb-platform`) | **sent 2026-10-29**; the grant is the one external dependency |
| **E1** reader | `co_livereader.py`: GET-only, own identity, the live folder named here and nowhere else; capture of items (names, request, body, attachment names), snapshots, laptop results renamed by role, intake COs; the per-run change line; the sentinel name walk; `tests/test_livereader.py` | the verb test, the identity test and the name walk pass with a fake transport; the static scanner allow-lists the file |
| **E2** batch and pass | the batch builder on `GraphFileStore` (the replay's copy builder, generalised), snapshot pairing, the STOP check, `infra/shadow-feed.sh` | a batch built from a captured item runs through the Part D pass on the copy, locally against a fake Graph |
| **E3** collector and scorer | the replay scorer over live pairs, the report, `WINDOW.md`, STOP, the stability re-run request, spec-drift and laptop-silence lines; `infra/shadow-collect.sh` | the scorer's self-test passes on crafted pairs for every verdict word, including a STOP that writes the file and a feed run that refuses while it exists |
| **E4** intake replay | capture of a live CO's inputs and Gate A artifacts; replay on the Graph store (`compare_stores.py` generalised); the state-prefix rule in `co_output_diff.py` with its test; the chain case | the eight fixture COs still eight of eight through the new path; a crafted post-Gate-B state matches on the prefix and fails on a changed scrub field |
| **E5** the jobs | three specs — YAML templates, or the Bicep flag `enableCoShadow` by the owner's choice (§ 13) — crons, timeouts, both app client ids, the key reference; `tests/test_classifier_image.py` extended to the two scripts | `az bicep build` and the deploy guards pass if Bicep; the templates carry placeholders only if YAML |
| **E6** docs (`phb-platform`) | `docs/phase-12-part-e-verification.md` skeleton (the record, with the path table and the per-week sections); `runbook.md` symptoms (*the shadow stopped: a `STOP` file*, *a report says live items changed during the read*, *spec drift*, *laptop silent today*, *the feed job finds no grant*); `PHASE-13.md` item 1 of § 10 corrected in place; `CLAUDE.md` current state; `WHY-ITS-BUILT-THIS-WAY.md` § on the read-only reader | the deploy guards pass; nothing restates another doc |

**Owner's actions, in order:** send Request 6; after the grant, the first
hand-run read of the live tracker with the fields recorded (§ 2c step 2);
build the copy root and create the jobs (or deploy the flag); watch the
first clean batch land; read the daily report; decide the § 13 items.

---

## 13 · Decisions asked of the owner — as written before approval

1. **The reader's identity.** A fourth registration with Read on
   `CO Managment Process` (recommended, § 2a) — or widen
   `phb-platform-co-review` with a second grant and share it.
2. **The live Bid Tracker read.** Workbook API as prohibition 4 reads
   today, measured on the first run (§ 2c) — and if that read is shown to
   touch the file, whether to download bytes and read with openpyxl in
   memory, which changes `CLAUDE.md`'s wording.
3. **Scope.** Both halves (§ 4, recommended), or the classifier alone with
   the intake half left to its Part C evidence.
4. **Where the jobs are defined.** The Bicep behind `enableCoShadow`
   (recommended: three scheduled jobs for weeks, and Phase 13's box early)
   — or YAML specs by hand as Parts C and D did.
5. **The synthetic rule and the live ZZ option** (§ 8): accept *exercised
   synthetically* as the word for a path that does not occur, and decide
   case by case whether to put a real ZZ CO through the live intake.
6. **The floor.** Twenty laptop weekdays after the first clean batch
   (§ 8), or longer.
7. **The report's home.** The copy folder and the job log (§ 7), read
   daily by the owner — or a different reader.
8. **The copy's deletion date**, written into its README on day one.

## 14 · Decisions — made by the owner on 2026-10-29

The plan was approved on 2026-10-29 with these answers, and delivery
started the same day.

1. **Reader:** a fourth registration, `phb-co-engine-reader`, Read on
   `CO Managment Process` (§ 2a as written).
2. **Bid Tracker:** the workbook API, measured on the first read; switch
   to download-and-read-in-memory **only if that read changes anything**
   (§ 2c step 3). **Superseded 2026-11-30:** the switch is made - the
   workbook API refused the reader's first read outright (§ 2c step 3).
3. **Scope:** both halves (§ 4).
4. **Jobs:** in the Bicep behind `enableCoShadow` (§ 5).
5. **Synthetic:** *exercised synthetically* accepted, recorded honestly;
   **no real ZZ CO through the live intake unless a path cannot be
   simulated**, and then the agent asks, case by case (§ 8).
6. **Floor: ten laptop weekdays** after the first clean batch, not twenty
   — the Part C and D replays already cover the historical equivalence, the
   window mainly proves the live plumbing, and the month-long laptop
   rollback after cutover is the safety net (§ 8, the reason beside the
   number). **Amended 2026-11-30 to five laptop weekdays — § 14a.**
   **Amended 2026-12-07 to four counted weekdays — § 14c.**
7. **Report:** the copy folder and the job log, read daily by the owner
   (§ 7).
8. **Copy deletion:** thirty days after cutover, in the copy's README on
   day one (§ 6).

Also decided the same day, from the owner's message: the owner leaves in
December, so speed matters; every delivery item that does not need the
grant starts at once; and the work that can run *during* the window —
Phase 13's alerts and the cutover preparation — is listed in § 15 so
nothing waits on the window ending.

## 14a · Decision — the floor amended by the owner on 2026-11-30

**[decision] The floor is five laptop weekdays after the first clean
batch, not ten.** This amends § 14 item 6 and nothing else. A laptop
weekday is counted exactly as before: a weekday on which the collector saw
the laptop run at least once.

**The reason, as the owner gave it:** the external folder grant has
consumed the calendar, and the Part C fixture comparison already proved
equivalence eight for eight.

- *The grant.* The window cannot start until Request 6 — the reader's Read
  on `CO Managment Process`, sent 2026-10-29 — lands. § 15 planned for it
  between 2026-11-02 and 2026-11-12 and put the window at about 11-09 to
  11-20. As of this decision the verification record holds no first clean
  batch. **[observed]**
- *The evidence already held.* `GraphFileStore` and `LocalFileStore`
  EQUIVALENT on all eight fixture COs, the fifth run, `20261028-155543`
  (`docs/phase-12-part-c-verification.md`). **[observed]**

**What does not change — § 8 as written:**

- **no STOP row ever** (cutover item 0.4);
- **every FAIL explained** in the record, none open;
- **every path in the § 8 table observed live or exercised
  synthetically**, the record saying which;
- **the cloud path ran unattended for the whole window**;
- *What resets the count* (§ 8), which now resets five days rather than ten.

**Any failure extends the window rather than shipping.** Reaching the floor
ends nothing by itself: while any condition above is unmet the window stays
open, however long that takes.

**What it gives up, plainly. [inferred]** Each of the laptop's two tasks
runs twice a weekday (§ 3 for the classifier;
`docs/12-ai-layer-inventory.md` § 1 for both), so the floor now spans
about ten runs of each on the live timetable rather than twenty. A fault
that shows only now and then on that timetable — like the intake scrub's
drifting morning runs and the weekdays with no morning report that the
inventory saw (§ 5) — has fewer chances to appear before cutover. The
month-long laptop rollback (`docs/PHASE-14.md` 4.1) remains the net for
it. At October's volume (§ 1: about two
classifier items and one intake CO a week) five weekdays bring roughly two
classifier items and one CO, so the path table, not the floor, is expected
to set the window's length.

Carried, the same day, to `docs/PHASE-12.md` → *Part E*, `docs/PHASE-14.md`
0.3 and *Where the documents disagree* item 6,
`docs/phase-12-part-e-verification.md`, `HANDOVER.md`, `CLAUDE.md`, and the
`WINDOW.md` line `phb-co-engine`'s collector prints (`co_shadow/collect.py`).

## 14b · Decisions — § 8 amended twice by the owner on 2026-12-04

Both were asked by the record of the window's first two days
(`docs/phase-12-part-e-verification.md` → *Week 1* and *Disagreements, one
by one*), and both amend § 8 and nothing else.

**1. [decision] A FAIL may be explained as "the laptop-side record is not
classifier output, with evidence."** § 8 listed five things a FAIL could
turn out to be - unstable, scorer, bar, a named divergence added by
decision, a container defect fixed with its restart - and every one of
them assumes the laptop's side of the row is something the laptop's
classifier produced.

- *The reason.* The mailbox's archive holds result files that people wrote
  by hand to test the flows. The scorer cannot tell one from a classifier's
  answer, and comparing the container with a file nobody's classifier wrote
  measures nothing. Part D met the same thing at D0 and excluded three
  captured answers with evidence
  (`docs/phase-12-part-d-verification.md`). **[observed]**
- *The evidence the words require.* The file's own text saying so, quoted
  in the record: a test marker, a statement that no classifier ran. Not an
  inference from the answer being wrong, and never the container's
  disagreement by itself.
- *What it does.* An item explained this way is **excluded**: its rows are
  no longer open FAILs for the exit condition, and it proves nothing about
  the container either way. The report goes on printing its rows, because
  the scorer is not told; the record is where the exclusion lives.
- *First use, the same day:* `ZZ-PMTEST-0001` and
  `2026-07-16 - TEST Fix2 drain verify A [ZZ FIX2 DT-01] 125455`.

**2. [decision] After day one, a weekday whose snapshot preceded the
laptop's run counts toward the five-day floor even with zero new items.**
Day one is unchanged: it requires a clean batch, as § 8 defines one.

- *The reason, as the owner gave it:* the floor was a duration, and path
  coverage is the real exit gate; December's mail volume would otherwise
  stretch the floor past the owner's departure.
- *What the days showed.* From 2026-12-02 to 12-04 the feed captured no
  item at all. Under § 8 as written, a floor day needed mail, so the floor
  could not advance however well the cloud path ran. **[observed]**
- *What a counted day still proves.* The schedule, the reader, the
  snapshot before the laptop's run, the collector and its report all ran on
  the live timetable - what § 8 says the window mainly proves.
- *What it gives up, plainly.* **[inferred]** A counted day may now hold no
  comparison at all, so five days can pass with few or no new items scored.
  Nothing else catches that except the path table, which is why the two
  must be read together: the floor says the plumbing held for a week, and
  only the paths say the container was compared.

**What does not change:** day one's definition; no STOP row ever; every
FAIL explained, none open; every path observed live or exercised
synthetically; the cloud path unattended for the whole window; what resets
the count. Any failure still extends the window rather than shipping.

**Not carried to the collector.** `WINDOW.md`'s *laptop run days seen*
still counts every day the laptop's summary changed and knows neither
rule. The count of record is the verification record's.

Carried, the same day, to `docs/PHASE-12.md` → *Part E*, `docs/PHASE-14.md`
0.3, `docs/phase-12-part-e-verification.md`, `HANDOVER.md`, `CLAUDE.md` and
`runbook.md`.

## 14c · Decision — the floor amended by the owner on 2026-12-07, and a deadline for the rest

**[decision] The floor is four counted weekdays, not five, ending Thursday
2026-12-10, so that cutover can start on Friday 2026-12-11 or Monday
2026-12-14.** This amends § 14a's number and nothing else. A day is
counted exactly as § 14b left it: day one is the day of the first clean
batch, and after it a weekday counts when the laptop ran and a snapshot was
taken that day before that run, with or without a new item.

**The reason, as the owner gave it:** the calendar before the owner's
departure.

**What it gives up, as the owner gave it: one quiet day.** Spelled out,
**[inferred]**: under § 14b a counted day after day one need hold no item,
so the fifth day would most likely have been one more day of the schedule,
the reader, the two snapshots, the collector and its three reports running
on the live timetable with nothing new to compare - two more runs of each
of the laptop's tasks. A fault that shows only now and then on that
timetable has one day fewer to appear before cutover. No comparison is
given up that the path table does not already require, and the month-long
laptop rollback (`docs/PHASE-14.md` 4.1) remains the net.

**What does not change, and now has a deadline. [decision]** By the
collector's 23:00 UTC report of Thursday 2026-12-10:

- **every path in § 8's table is observed live or exercised
  synthetically**, the record saying which;
- **no STOP row**, ever;
- **every FAIL explained** in the record, none open.

The cloud path running unattended, and *What resets the count*, are
unchanged too. **If any of these is unmet at that report, the window stays
open, and that condition - not the calendar - decides when it closes.** The
floor is still a minimum and never a ship date.

**Where the days stand on the day of the decision. [observed]** Monday
2026-12-07 is the first day with a clean batch: the 17:45 UTC feed captured
one item from the queue before the laptop's 18:00 UTC run, took snapshot
`20261207-1745` at 17:50, and ran its batch with one result written, none
left unwritten and no invariant broken. So the four days are Monday to
Thursday, and each of Tuesday, Wednesday and Thursday needs only a
snapshot before the laptop's run. `docs/phase-12-part-e-verification.md` →
*Week 2* has the day and how the item scored.

### The paths the mail has not brought: the plan

Read on 2026-12-07 from the copy, with the collector's three misreadings
(below) corrected. *Observed* means the laptop did it on the live tree and
the container was compared with it; the items are named in the record.

| Path | On 2026-12-07 | What covers it by Thursday | It depends on |
|---|---|---|---|
| Incomplete PM submission | **Observed**: `ZZ FLOW2 PR-03`, a test CO in the live tree that the laptop returned four times. Every report read 0, because the collector looked for the wrong word | The corrected collector prints it. Attempt 01's replay is compared again by the image deployed on 2026-12-07 | the engine change's image, for the table only |
| A vendor reply that is not a quote | **Observed**: three `declined` replies from outside senders, every row equivalent or more cautious | nothing owed | - |
| An odd project number | **Observed**: three classifier items on `ZZ` keys the master tracker does not carry, and `ZZ FLOW2 PR-03` at intake | nothing owed | - |
| Near-duplicate change orders | **Neither.** No two open keys sit a word apart in any snapshot | the synthetic exercise `near-duplicate-keys` | the engine change merged and its image deployed; **and the model applying the guard** |
| A duplicate CO Key | **Neither.** One row for every real key. The reports' count of 1 was twenty-two blank rows | the synthetic exercise `duplicate-co-key` | the engine change merged and its image deployed |
| A reply before its CO exists | **Observed**: six. All six are from internal senders, so the container sent them to a person by the internal-sender rule, in code, before any model call | nothing owed. Said because the model's own no-match decline on an outside sender is not in the window's mail; Part D's fixtures hold that case | - |
| A resubmission chain | **Observed on the laptop's side only**: `ZZ FLOW2 PR-03`, attempts 02 to 04. The container had replayed none of them, and with the instrument as it was it never could | the corrected instrument replays 02, 03 and 04 at the first collector run on the new image | the engine change merged and its image deployed |
| A PM completeness reply | **Observed**: nine, eight rows equivalent on each | nothing owed | - |
| A model decline on both sides | **Observed**: the same six internal-sender items | nothing owed | - |

**The two exercises. [decision, under § 8's synthetic rule]** Built in
`phb-co-engine` (`co_shadow/synthetic.py`). Each is a crafted `ZZSHADOW`
email with invented senders at `.example`, run by the feed job after its
real batches, **three times** (the equivalence doc's Part 4: one answer is
not evidence), and scored against the spec's rule because there is no
laptop answer. The path is ticked only when the rule held in all three
runs.

- `near-duplicate-keys`. Two open rows, `ZZSHADOW|Lab Exhaust` and
  `ZZSHADOW|Lab Exhaust Phase 2`, and a fresh email from a vendor on both
  lists that prices "the lab exhaust change order" and never says which.
  The spec's close-call guard: the match is left unresolved, the reply goes
  to a person, the review text names both keys, no count is proposed.
- `duplicate-co-key`. Two rows with the key `ZZSHADOW|PR-01`, different
  dates and respondents, and a reply on the second row's conversation. The
  spec's rule of 2026-08-04: the match is still resolved, the reply goes to
  a person with a reason that says duplicate CO Key and the number of rows,
  the review text names both rows' Date sent and Expected respondents, no
  count is proposed.

Where they differ from this plan's words: § 8 says *a crafted snapshot*.
The crafted rows are appended to the exercise batch's **own copy** of the
tracker table instead, and nothing is written under `items/` or
`snapshots/`. A crafted snapshot would have been the newest snapshot for
every real item that arrived after it. One exercise runs per hourly feed
run; a fault in one is recorded and never changes the feed's exit code.

**The resubmission chain is replayed, not simulated.** The engine scrubs a
CO again when its intake workbook's bytes change, and Gate A keeps a byte
copy of the form it scrubbed in every attempt folder. The copy therefore
already holds the four forms `ZZ FLOW2 PR-03` was scrubbed from. The
instrument now feeds run k the form of attempt k. Run through the real
engine on a local store, from the copy's own files, attempts 01 to 04 all
read EQUIVALENT (`docs/phase-12-part-e-verification.md` → *Week 2*). Its
limit, said now: all four of that CO's forms hold the same cell values, so
the chain shows the re-queue, the attempt numbering and the history. It
does not show a correction changing a scrub's result; no CO in the window
has been corrected and completed.

**What was wrong, in the collector and in this plan. [observed]**

1. The collector looked for an incomplete submission as verdict
   `returned_for_info`. That is § 8's own word, and it is the bucket's
   name: the engine writes `complete`, `incomplete`, `duplicate` or
   `pending scrub`. The row is corrected above.
2. The collector read twenty-two blank tracker rows as one duplicate CO Key
   named `None`, and a bucket's own `Archive` folder as one odd project
   number.
3. § 8 recognised a resubmission by *a second `intake_*.json`*, and the
   replay was built on that. The engine's trigger is the workbook's
   signature. `ZZ FLOW2 PR-03` has one intake file and four attempts, so
   three of them read `NOT REPLAYED`. The row is corrected above.
4. § 8's fallback for that path, the five-attempt Bulletin 12 chain in the
   fixture store, is not replayable as written for the same reason: its
   first five attempts share one intake file.

**What can still decide the window. [inferred]** Each of these, not the
calendar, would hold it open past Thursday:

- **The engine change is not deployed in time.** Three paths wait on it.
  The exercises take the first two hourly feed runs after the deployment
  and the chain takes the first collector run. Deployed by Wednesday
  2026-12-09, Wednesday's 21:00 UTC report shows all three and Thursday is
  spare. Deployed after Thursday's 20:45 UTC feed run, they cannot be in
  Thursday's 23:00 UTC report.
- **The near-duplicate exercise reads `NOT HELD`.** That would mean the
  classifier filed a reply against one of two colliding keys, or declined
  without naming both. It is a finding about the classifier, to be
  explained like any FAIL, and a prompt change to fix it resets the count
  for that judgment (§ 8).
- **A chain replay reads `DIFFERS` on the cloud store.** The local run used
  the same engine and instrument on a different store.
- **A STOP row, or a FAIL nobody can explain**, on any real item between
  now and Thursday.

**Nothing in the engine change resets the count.** It touches the feed,
the collector and the replay instrument. The classifier and its prompts are
unchanged (prompt version `2026-10-29.6`), and § 8 resets only on a
prompt-version change.

**No real ZZ change order through the live intake is asked for.** Every
uncovered path can be exercised in the copy.

Carried, the same day, to `docs/PHASE-12.md` → *Part E*, `docs/PHASE-14.md`
0.3 and *Where the documents disagree* item 6,
`docs/phase-12-part-e-verification.md`, `HANDOVER.md`, `CLAUDE.md`,
`runbook.md`, and the `WINDOW.md` line `phb-co-engine`'s collector prints.

## 15 · Dates, counting the IT grant

**Note, 2026-11-30.** This section is the forecast of 2026-10-29 and is
left as written. Its row *Ten laptop weekdays reached* and the *ten-day
floor* in the first bullet below are the floor before § 14a; the floor is
now five. None of these dates has been re-forecast.

**Note, 2026-12-07.** Four since that day (§ 14c), ending Thursday
2026-12-10 if Monday 2026-12-07 is day one; the dates below are still the
forecast of 2026-10-29.

Written 2026-10-29, a Thursday. Every date below is a weekday. The one
external dependency is the reader's grant (Request 6, sent 2026-10-29).
Vitis has taken **one day** (the SSO redirect URI, 2026-10-21 → 22),
**about two days** (the site grant, reported 2026-10-21) and **eleven days**
(the SSO federated credential, 2026-09-17 → 28) on the three comparable
requests, so the grant is planned as two to ten business days: **between
2026-11-02 and 2026-11-12**.

| Milestone | Best | Likely | Worst | Gated by |
|---|---|---|---|---|
| E1–E6 built, pushed, reviewed, merged | 2026-11-04 | 2026-11-06 | 2026-11-06 | nothing external — the agent and the owner's reviews |
| The grant lands | 11-02 | 11-06 | 11-12 | Vitis |
| First hand-run read of the live tracker, measured; copy root built with its README; `enableCoShadow` deployed | the business day after the grant | 11-09 | 11-13 | the grant, then the owner's deployment |
| **First clean batch** (the window's day 1) | Tue 11-03 | **Mon 11-09** | Mon 11-16 | the jobs running before a laptop run |
| Ten laptop weekdays reached | 11-16 | **Fri 11-20** | Tue 12-01 (Thanksgiving, 11-26 and 11-27, is two weekdays the laptop may not run; they do not count) | the laptop running; no STOP; no restart |
| Window written up, path table closed (observed or exercised) | 11-17 | **Mon 11-23** | 12-02 | the record |
| Cutover (Phase 14) | week of 11-23 | **week of 11-30** | week of 12-07 | Phase 13 Part B and the cutover prep below, done during the window |

So the window runs **about 2026-11-09 to 2026-11-20**, with 2026-11-16 to
12-01 as the case where the grant takes its longest. Two things the dates
make plain:

- **The rollback month runs past the owner's departure.** A cutover in the
  week of 11-30 puts the end of the laptop-rollback month at the start of
  January 2027. Rollback needs the laptop and someone who can run it
  (`docs/PHASE-14.md` 4.2); `HANDOVER.md` must say who that is after
  December, or the safety net the ten-day floor leans on is a net nobody
  can lift. This is the one item in Part E that is a person, not a build.
- **Nothing waits on the window ending.** Built or done *during* the
  window, in parallel with the daily reports:
  - **Phase 13 Part B** — the failed-execution alert and the silence query
    on the three shadow jobs, to a shared mailbox; tested by making each
    fire (a forced failure, a job disabled for a window). The jobs exist
    from day 1 of the window, so the alerts can be built against them.
  - **Phase 13 Part C** — the runbook entries for a failed run, a silence
    alert, a deliberate pause, and the DST decision (§ 5 holds it for the
    window; Phase 13 writes it for after).
  - **Cutover prep, `docs/PHASE-14.md` § 1 and § 2** — the cutover diff
    confirmed item by item against the laptop's engine (1.1, 1.3, 1.4), the
    by-name refusal removal written on a branch that is **not merged** until
    the day (1.2), the LibreOffice image decision (1.7), the live spec and
    prompt edits drafted for 2.3 and 2.4, the `--trackers graph` path for the
    classifier exercised by the reader's measured reads (§ 10 item 6), and
    `HANDOVER.md` → *Moving the AI layer off the laptop* rewritten for the
    person who inherits the rollback.
  - **Item 0.5** — whether anything downstream reads `scrub_timestamp` or
    `drafted_timestamp`, answered from the flow map during the window so
    1.4 is decided before the day.
  - **The `PnP.Powershell` certificate request** (6.1) — no longer a
    request: decided 2026-11-02, the certificate stays (`docs/PHASE-14.md`
    6.1).

---

## Related

- `docs/PHASE-12.md` → *Part E*, *Hard constraints*, *Acceptance criteria*
- `docs/phase-12-part-e-equivalence.md` — the bar; Parts 2–4 are the
  scorer, Part 3 the invariants, Part 6 the window
- `docs/phase-12-part-c-verification.md` — the instrument this reuses for
  the intake half, and the five runs it took to make it honest
- `docs/phase-12-part-d-verification.md` — the replay scorer, its verdict
  words and the three tracker-moved-on rules the shadow inherits; *What
  Part E inherits*
- `docs/PHASE-13.md`, with § 10 above beside it
- `docs/PHASE-14.md` 0.2–0.5, 1.7, 1.10, 3.1–3.5
- `docs/12-ai-layer-inventory.md` § 1 (the two tasks and their crons), § 2,
  § 3a, § 4d, § 5 (the lock, the run report, the observed cadence), § 7b
- `docs/13-needs-review.md` § 5–9 — what a refusal looks like live
- `phb-co-engine`: `tests/capture_classifier_fixtures.py`,
  `tests/build_copy.py`, `tests/compare_stores.py`,
  `tests/classifier_replay.py`, `tests/co_output_diff.py`,
  `co_classifier/tracker.py` (`GraphWorkbookTrackers`),
  `infra/classify-job.yaml.template`, `_live-scheduled-tasks/README.md`
