# Phase 12 Part E — verification record

The record of the shadow window: what was built to run it, what the window
saw week by week, every disagreement and what it turned out to be, the path
coverage table as it closed, and what the window proves and does not.
`docs/phase-12-part-e-plan.md` is the plan this follows (approved
2026-10-29, § 14 the decisions, § 15 the dates);
`docs/phase-12-part-e-equivalence.md` Parts 2–4 are the bars every verdict
below is scored by. Everything here is tagged the inventory's way:
**[observed]** was measured or read, **[decision]** was chosen.

---

## E1–E5 — what was built, 2026-10-29/30

All in `phb-co-engine` unless marked. Every suite green with the tree guard
on at each push; the counts are the CI runner's. **[observed]**

| Item | What | Where | Held by |
|---|---|---|---|
| E1 | the read-only reader of the live tree (GET only by construction, its own identity, the live folder named in one module) and what the feeder captures from it, renamed by role, attachment bytes never read | `co_shadow/reader.py`, `co_shadow/capture.py` | `tests/test_shadow_reader.py` (11); the static scanner covers the package |
| E2 | the batch on the copy's store from items and a snapshot, the pairing rule, the strip rule, the pass over it, Part 3's invariants over the store, STOP, rerun requests; the feed run; the spec mirror in the image | `co_shadow/batch.py`, `co_shadow/feed.py`, `infra/shadow-feed.sh` | `tests/test_shadow_feed.py` (10) |
| E3 | the scorer lifted into the package unchanged; the collector: the laptop's answers, the comparison, three re-runs once on a FAIL, STOP on the inverted row, the report and `WINDOW.md` | `co_shadow/score.py`, `co_shadow/collect.py`, `infra/shadow-collect.sh` | `tests/test_shadow_collect.py` (6); the replay's table test still holds the scorer |
| E4 | the intake half: a captured attempt replayed in a fresh tree with the Part C layout, both sides laid out alike, the differ's state-prefix rule (off by default) | `tests/shadow_intake_replay.py` (an instrument, beside the differ), `tests/co_output_diff.py` | `tests/test_shadow_intake.py` (5, one SKIPS without the fixture store) |
| E5 (`phb-platform`) | three jobs behind `enableCoShadow`, two identities, one secret, UTC crons for an EST window, nine plain values | `infra/main.bicep`, `infra/main.parameters.example.json`, `infra/README.md` | `tests/deploy-guards.test.ts` → *the Phase 12 Part E shadow run* |
| E6 (`phb-platform`) | this record; `runbook.md` → *The change-order shadow run*; `PHASE-13.md` corrected in place; `WHY-ITS-BUILT-THIS-WAY.md` § 76 | | the deploy guards' documentation scan |

**One finding on the way, from the real engine [observed].** The intake
replay's first run against the A3 fixture `CCHMC Bulletin 09` attempt 01
reported DIFFERS: the resend email greets a different person, the Action
Needed workbook carries a new name, and the Gate A payload's deliverables
fields moved. That is the engine of July against the engine of today, not
the instrument - the A3 capture predates engine edits the Part B
differential already accounts for - so the fixture test asserts the
instrument (both sides renamed by role, the payload paired, the state
compared under the prefix rule) and not EQUIVALENT. The window's bar is the
laptop's engine on the day, which is what the live replays compare.

**The one external dependency.** Request 6, the reader app registration
(`runbook.md` → *What to ask IT for*), sent 2026-10-29. Status: landed - the
reader probe, run as the app from inside Azure on 2026-11-30, read the live
folder and was refused a write (Day one below).

**The floor. [decision]** Five laptop weekdays after the first clean batch,
by the owner's decision of 2026-11-30 - ten until then (plan § 14 item 6) -
because the external folder grant has consumed the calendar and the Part C
fixture comparison already proved equivalence eight for eight (plan § 14a).
Every other exit condition in plan § 8 is unchanged: no STOP, every FAIL
explained, every path observed or exercised synthetically, the cloud path
unattended throughout. The floor is a minimum, never a ship date: any
failure extends the window rather than shipping, and the week sections
below grow with it.

**Amended by the owner on 2026-12-04 (plan § 14b), twice.** Day one still
requires a clean batch. After day one, a weekday on which a snapshot
preceded the laptop's run counts toward the five even with no new item,
because path coverage is the real exit gate and the floor was a duration:
December's mail volume would otherwise stretch it past the owner's
departure. And a FAIL may be explained as *the laptop-side record is not
classifier output, with evidence*, which excludes the item.

**Amended by the owner on 2026-12-07 (plan § 14c).** The floor is four
counted weekdays, not five, ending Thursday 2026-12-10, so that cutover can
start on Friday 2026-12-11 or Monday 2026-12-14. The reason is the calendar
before the owner's departure; what it gives up is one quiet day. The other
exit conditions are untouched and have a deadline: by Thursday's 23:00 UTC
report every path is observed or exercised synthetically, there is no
STOP, and every FAIL is explained. If one is not, that condition and not
the calendar decides when the window closes. *Week 2* below has day one,
the path table as it stood that day and the plan for the rest.

---

## Day one

*(The first clean batch - items captured before a laptop run with a snapshot
that preceded it. Date, the copy's root, the image tag, the first report's
housekeeping lines: live items changed during the read, the first hand-run
read of the live Bid Tracker with its three fields before and after.)*

**2026-11-30 - the first read was refused, and the read became a
download.** Run once as the reader app from inside Azure, with the feed's
own `LiveReader` (a manual job, deleted after), the workbook-API read of
both trackers was refused on its first call: `403 AccessDenied`, *Could not
obtain a WAC access token* (Graph request ids `9b7944bc-6b57-4096-bba0-4d11ffbb5e46`
for `Bid Tracker.xlsx`, `e7e78e44-4447-4450-866c-e73f836258de` for the
master). The token was the reader's (`Files.SelectedOperations.Selected`,
`Sites.Selected`). Nothing inside either workbook was read, and the four
fields were identical at 15:59 UTC, before (16:19), straight after and
eight minutes after (16:27):

| | `eTag` | `cTag` | `lastModifiedDateTime` | size |
|---|---|---|---|---|
| `Bid Tracker.xlsx` | `{ABD78003-158E-41C6-BBA5-75E7727F7D2A},117` | `c:{ABD78003-158E-41C6-BBA5-75E7727F7D2A},103` | 2026-11-19T13:35:49Z (`changeorder`) | 19,931 |
| master tracker | `{CAC59DE5-53BD-497F-91BD-709498774A70},3` | `c:{CAC59DE5-53BD-497F-91BD-709498774A70},3` | 2026-07-10T14:03:16Z | 31,470 |

The owner's decision the same day: the reader downloads each tracker and
reads its tables in memory (plan § 2c step 3; prohibition 4 and
`docs/02` reworded). The read in the table below is that one.

**2026-11-30 - the download read passed, after a one-time tag bump on
the master.** The same manual job, re-created with the image built from
`phb-co-engine` `main` at #22 (`phb-co-engine:part-e-shadow-a152a99`),
run twice:

- **18:35 UTC - stopped on a change.** Both workbooks were downloaded and
  their tables read: `COTracker` on sheet *Bid Tracker*, `A1:V38`, the 22
  headers, 37 rows (15 with a value), two rows beginning `ZZ` (the
  pre-platform test rows Phase 11 records) and none `ZZTEST`; the master's
  four tables `ActiveBids` (`A2:S18`), `FutureEstimates` (`A20:J25`), `TBD`
  (`A28:J31`) and `FutureOpps` (`A1:P21`). `Bid Tracker.xlsx` was
  unchanged. The master's `eTag` and `cTag` both moved from `,3` to `,4`
  within two seconds of its download (18:35:49 → 18:35:51), with
  `lastModifiedDateTime`, size and `lastModifiedBy` unchanged, and the job
  stopped with `VERDICT TRACKER CHANGED` (exit 2), as it is built to. A
  read of both items' version history afterwards (metadata and
  `/versions` only, with a person's token) found the master still at its
  one version, 1.0 of 2026-07-10, and `Bid Tracker.xlsx` still at 70.0 of
  2026-11-19 by `changeorder`: nobody saved either file.
- **19:27 UTC - `VERDICT PASS`, exit 0.** The same downloads, the same
  tables and counts, and all four fields on both items unchanged straight
  after and 480 seconds after (19:35:57); eight `GET` requests.

**The bump, explained - inferred, not proven.** The master had not had
its content served to an app before: its tags held at `,3` at 15:59, 16:19
and 16:27, when only its metadata was read. SharePoint does its own
processing on an Office file the first time its content is served, and
that moves the item's two internal tags without a save, a new modified
time or a new version. A person or a flow writing in those two seconds
would have left a version and a modified time, and neither moved. No
content hash was held from before, so whether the bytes changed is not
known; if they did, it was without the size or the modified time
changing. The second download moved nothing, so this was a one-time effect
of the first, and the feed's fingerprint was left as it is: a tag that
moves on a later read is a STOP like any other change.

*(Amended 2026-12-02 by the entry below: the master's schema was already
current, which is why nothing in the file changed. A file whose schema is
stale is rewritten on the same first serve.)*

**2026-12-01 - the first feed run wrote STOP: SharePoint rewrote 13 Office
files on their first download, and the laptop re-scrubbed a test CO because
of it.** No email was sent. Everything below was read on 2026-12-02 and
nothing live was changed in finding it; STOP is still in place.

- **The run.** `phbplat-prod-co-shadow-feed-29935665`, 15:45:19-16:15:04
  UTC: `CAPTURED items 29  intake COs 2` (CCHMC 254, ZZ FLOW2 PR-03),
  `SNAPSHOT 20261201-1545`, `BATCH 20261201-154519` (29 written), `LIVE
  ITEMS TOUCHED 416  CHANGED DURING THE READ 18`, exit 2, `STOP` written
  16:15:06 with one line naming the 18 paths. Every feed run since has
  exited 3 (`STOP PRESENT`). The collector failed on all three of its runs
  (16:00, 21:00, 23:00) with `No module named 'shadow_intake_replay'`, a
  defect of its own (`phb-co-engine` #23), so no report was written.
- **What changed.** All 18 items are under the test CO ZZ FLOW2 PR-03: 13
  Office files (the Inbox workbook in `1 - New Requests`, and attempts 01-03
  in `2 - Returned for Info`) and their five folders. Every file's `eTag`
  and `cTag` moved by one and its **size grew by exactly 2,623 bytes**
  (18,986 → 21,609; 49,166 → 51,789 for a document). `lastModifiedDateTime`
  and `lastModifiedBy` (July and August) did not change. Each file still has
  one version, 1.0, which now reports the new size. Each folder grew by
  2,623 times the number of Office files in it. The JSON and HTML files
  beside them, CCHMC 254's five Office files (downloaded in the same run)
  and both trackers (read at the snapshot) did not change.
- **The reader received the rewritten bytes.** The manifest records 21,609
  bytes downloaded for a file whose fingerprint at first sight said 18,986.
  SharePoint rewrites before it serves. The feed never saw the
  original bytes, and SharePoint kept no version of them.
- **What SharePoint changed (observed).** Read as zips, from the copy and
  from this machine's OneDrive copies of the live files:
  - Each file embeds the library's column schema as a `customXml` part
    (`ct:contentTypeSchema`: `item1.xml` in a workbook, `item2.xml` in a
    document), and these files' copy of it was stale.
  - SharePoint overwrote the old schema entry in place with a `[trash]/NNNN.dat`
    entry of exactly the same span (here 2,503 bytes: four `0xFF` bytes, then
    zeros).
  - It appended the library's current schema (`contentTypeVersion` 12,
    `versionID 4c55e262…`) as a new entry of 2,561 bytes.
  - It added one central-directory record of 62 bytes.
  - 2,561 + 62 = 2,623, the same in a workbook and a document, so nothing
    else in any file changed length.
  - Against attempt 04's workbooks, written by the laptop on 12-01 with the
    current schema and never served, every other part is identical: sheet,
    styles, theme, workbook, relationships, content types. The document's
    parts differ only in the attempt number and date the engine writes.
- **Why these files and not others.** Their schema was older than the
  library's.
  - All 22 Office files the feed reads today (CO folders and their `NN`
    attempts in the three intake buckets: CCHMC 254 and ZZ FLOW2 PR-03)
    carry the current schema.
  - 63 older files carry versions 3 and 11, or a different version 12. They
    sit in `Archive/` subfolders and `_parse/`, which the feed does not read.
  - Every intake workbook from 2026-09-01 on is current, and the newest stale
    one is from 2026-08-25. So the library's content type changed between
    those dates (inferred from the dates).
- **The probe (2026-12-02, scratch only).** Two copies of attempt 04's
  `Action Needed.xlsx` were uploaded through Graph to
  `phb-co-engine scratch/demotion-probe-2026-12-02-graph/`:
  - The copy with the current schema was stored byte for byte (16,800,
    `cTag` `,1`).
  - The same workbook with its schema marked version 11 was rewritten on
    arrival (15,288 → 19,339, `cTag` `,2`).

  SharePoint rewrites a stale schema and leaves a current one alone. This
  agrees with Part C's uploads growing by 3,095 bytes (plan, run 1). The
  probe folder was deleted on 2026-12-02 by the owner's decision, after
  this entry merged (#155). This record is its evidence; the two
  workbooks sit in the site's recycle bin until SharePoint empties it.
- **What it set off on the laptop (observed).**
  1. The engine decides whether an intake was resubmitted by the SHA-1 of
     the whole Inbox workbook (`_file_sig`; `extra.intake_sig` in the CO's
     state).
  2. OneDrive synced the rewritten workbook down. At the 12:07 ET run
     (17:07 UTC) the engine found a new signature on an incomplete CO, took
     it for a resubmission and scrubbed it again: attempt 04, a new Gate A
     file at 17:07:51, and the state record rewritten.
  3. Intake 2 fired. `_index/ZZ FLOW2 PR-03 - pm_thread - 04.json` and a PM
     resend draft in `changeorder@` are both stamped 17:10:04, the draft to
     the test CO's PM with two in cc.
  4. The draft was never sent. It is in Deleted Items (read through the
     platform's mail app, GET only).

  The laptop's 08:30 run, before the read, processed nothing. For a real
  incomplete CO the same chain would be a duplicate PM resend draft. For a
  complete CO the engine logs a false duplicate instead.
- **Flows inside the window.** No file in the live tree was modified
  between 15:30 and 16:45 UTC, and the trackers were unchanged at the
  recheck. Run history cannot be read from the owner's account: the flows
  are `changeorder@`'s, the owner's listing is empty and the admin listing
  answers 403. Someone signed in as `changeorder@` needs to read Intake 2's
  runs for 2026-12-01 to close this.
- **What the runbook entry got wrong.** It took SharePoint's first-serve
  processing to move tags without changing the file. That is true only of a
  file whose schema is current, like the master tracker on 11-30. A stale
  file is rewritten. An Inbox workbook rewritten that way looks to the
  laptop like a resubmission, so no comparison of contents can make that
  case benign.
- **Decided 2026-12-02 by the owner: the feed's rule does not change.**
  Any change to a live item's fingerprint stops the window, a rewrite that
  changes a file's size included. A person confirms the cause, deals with
  any duplicate draft, and removes `STOP` (`runbook.md` → *a report says
  `live items changed during the read`*). The following were weighed and
  declined:
  - Comparing the downloaded file with the live file's new state would
    compare the rewritten file with itself.
  - An exception for files in `NN` attempt folders, where nothing hashes
    the bytes, would not fire on today's read set and was not worth the
    complexity.

  With the read set as it stands, no rewrite is expected. It comes back in
  two ways: a stale file enters a CO folder (an intake placed by hand, or a
  CO moved out of `Archive/`), or the library's content type changes again,
  which makes every file stale.
- **The cause is fixed at cutover, not in the feed (same decision).** The
  engine should sign an intake by the workbook's content, not by the bytes
  of the whole file, in the laptop's engine and in the cloud engine. It is
  `docs/PHASE-14.md` item 1.13, with this entry as its reason. Until then
  the laptop stays exposed. The cloud engine would be exposed in the same
  way (inferred, not tested): it reads every Inbox workbook through Graph,
  so after a change to the library's content type, every incomplete CO's
  workbook would come back with new bytes on its next read and be scrubbed
  again.

| | |
|---|---|
| Grant landed | Proved 2026-11-30 by the reader probe (the live folder read, a write refused) |
| First hand-run tracker read: `eTag` / `cTag` / `lastModifiedDateTime` before → after | 2026-11-30 19:27-19:35 UTC, unchanged on both: `Bid Tracker.xlsx` `,117` / `,103` / 2026-11-19T13:35:49Z; master `,4` / `,4` / 2026-07-10T14:03:16Z. PASS. The 18:35 run's one-time `,3` → `,4` on the master is above |
| Phase 11 table-binding check repeated | 2026-11-30, by the owner after the 19:27 run: `Bid Tracker.xlsx` opened in the browser, nothing edited, the Table Design tab appears in the table. The job's `COTracker` line is the same table seen from the downloaded file |
| Copy root, README deletion date | `/phb-co-engine scratch/part-e-shadow-2026-11-30`, created 2026-11-30 20:55 UTC with `--init`; README: *DELETE THIS FOLDER ON 2027-01-15* |
| Image | `phb-co-engine:part-e-shadow-a152a99` (engine `main` at #22), digest `sha256:d8454837932cc97d6e6546600d6483434522edb7340b75a3a37b537c1459e088` |
| Image, collector fixed | `phb-co-engine:part-e-shadow-8050212` (engine `main` at #23), digest `sha256:9c7c6d54d20ad8aa8bda36e254917b5c73c683a2ae19e82cc14aec5bfacf188b`, built 2026-12-02 18:14 UTC (registry run `ch9e`). Pulled and run the same day: `phb-co-engine image OK`, and the collector's import resolves to `/app/tests/shadow_intake_replay.py`. Deployed by the owner; the date goes beside the first clean batch |
| Image, replay flag and transferred-attempt capture | `phb-co-engine:part-e-shadow-a983edf` (engine #24 and #25; `a983edf` is #25's merge, and `main` holds the same tree since #26), digest `sha256:3b39aa2c34e95860ea886092d6c035891235092e642a51443c24f5ebfc830cab`, built 2026-12-04 17:58 UTC. Pulled and run the same day: `phb-co-engine image OK`, and the two suites with the new tests pass inside the image (intake 8/8, reader 13/13). **Deployed by the owner on 2026-12-04 at 1:12 PM Eastern (18:12 UTC), all three jobs.** First feed on it 18:45 UTC, first collector 21:00 UTC (*Week 1* → *The first live replays*) |
| Image, the differ's state-prefix rule | `phb-co-engine:part-e-shadow-dadf757` (engine `main` at #27), digest `sha256:ce76a1619af864905c7400df2131b8201f7d5c7f6911fc8949f95ec5d72f7466`, built 2026-12-07 13:58 UTC (registry run `chaj`). Pulled by digest and run the same day: `phb-co-engine image OK`, the differ suite passes inside it with #27's test, and the corrected rule reads the copied `ZZ FLOW2 PR-03` state pair as equivalent. **Deployed by the owner on 2026-12-07 at 1:22 PM Eastern (18:22 UTC), all three jobs**: the template deployment started at 18:22:46 UTC, the three job writes succeeded at 18:23:28 and the deployment at 18:24:54 (read from the resource group's activity log). Two feed runs on it, 18:45 and 19:45 UTC, and no collector: `ab9c3a3` replaced it before the 21:00 UTC run (next row) |
| Image, the synthetic exercises and the resubmission replay | `phb-co-engine:part-e-shadow-ab9c3a3` (engine `main` at #28's merge), digest `sha256:ab2e77d8456ae33438a7014121ec7079fe133b84f44ae815058b3b011df92314`, built 2026-12-07 19:51 UTC (registry run `chau`). Pulled by digest and run the same day: `phb-co-engine image OK`; the whole suite passes inside it with the fixture store mounted (34 of 34 suites, the nine synthetic tests and the fourteen intake tests among them); every file under `/app` hashed in this image and in `dadf757` differs in #28's eleven files and nowhere else, each the merge commit's bytes, and no installed package differs; the copied `ZZ FLOW2 PR-03` capture replays attempts 01 to 04 EQUIVALENT inside it, where `dadf757` on the same files reads 02 to 04 `NOT REPLAYED`. **Deployed on 2026-12-07 at 3:09 PM Eastern (20:09 UTC), all three jobs, by the agent session on the owner's written authorization for this one deployment**: the four pre-checks passed at 20:08 UTC (no Deploy workflow running, the template identical to `origin/main`, the parameters file naming the tag, the three live images read), `az deployment group create` started at 20:09:11 UTC and returned `Succeeded` at 20:11:55 (deployment `main-co-shadow-ab9c3a3`, 2 min 4 s). Read back after: the three jobs name the tag, every other image is unchanged, the app answers 200. First feed on it 20:45 UTC, first collector 21:00 UTC |
| `enableCoShadow` deployed | 2026-12-01, before 15:45 UTC (the first feed execution; inferred from it) |
| First clean batch | **2026-12-07**, batch `20261207-174519` (*Week 2*, below). Before it: neither 2026-12-02, 2026-12-03 nor 2026-12-04 was day one (*Week 1*). The 2026-12-01 batch is not counted. It came from the same run that stopped the window by writing STOP, and the collector could not score it (above) |

---

## Week by week

*(One section per week: laptop run days seen, items scored, the verdict
totals, every FAIL and what it was, every STOP (expected: none), named
divergences counted, not-comparable causes counted, the intake replays and
their classes, spec drift, live items changed during reads, laptop silent
days, cost from the budget's actuals.)*

### Week 1

**2026-12-02 and 2026-12-03 - two days of reports, and neither is day
one.** Read on 2026-12-04 from the copy's own records (`captures/`,
`snapshots/`, `batches/`, `intake/`, `reports/20261203-230019.md`,
`reports/WINDOW.md`), not from the job logs.

| | 2026-12-02 | 2026-12-03 |
|---|---|---|
| Feed executions that ran a pass | three, the first at 20:45 UTC (the first after the owner's deployment of `part-e-shadow-8050212` and the removal of STOP; the time of each is inferred from this execution) | twelve, hourly from 11:45 to 22:45 UTC |
| Snapshots | none | `20261203-1245` (taken 12:49 UTC) and `20261203-1745` (17:50) |
| The laptop's runs (`run_summary.md` modified) | 18:01:06Z, before the first feed pass | 13:29:41Z and 18:00:55Z, each after a snapshot |
| New items captured | 0 | 0 |
| Batches built | the three stability reruns of each FAIL item, 21:45 UTC, on the 2026-12-01 snapshot | none |
| Collector runs | 21:00, 23:00 | 16:00, 21:00, 23:00 |

**The ruling, against plan § 8.** The floor counts from *the first clean
batch (a batch whose items were all captured before the laptop's run, with
a snapshot that preceded it)*.

- **2026-12-02 is not day one.** No snapshot was taken that day, and the
  first feed pass ran two and three quarter hours after the laptop's run.
- **2026-12-03 is not day one.** Both snapshots preceded a laptop run, and
  the feed captured no item on either side of them: no reply reached the
  mailbox's queue, so no batch was built. A snapshot with no batch is not a
  clean batch.
- **The intake replay failure decides neither day.** The definition is the
  classifier's batch. The failure is its own entry below and counts against
  a different exit condition (the cloud path running unattended, every
  execution accounted for).
- **Every one of the 29 items scored so far is from the 2026-12-01 batch**,
  which the day-one table already sets aside, and every not-comparable line
  in the report says so: *captured after the laptop's run (race window)*.

So the first clean batch is still to come, and it waits on mail: the first
weekday on which a vendor's or a PM's reply is captured after a 12:45 or
17:45 UTC snapshot and before the laptop's run. **[observed]** for the
facts in the table; the ruling is a reading of § 8 and is the owner's to
overrule.

**Decided by the owner, 2026-12-04 (plan § 14b).** The ruling stands for
day one: it requires a clean batch, unchanged, and neither day is it. What
changes is the days after it: once day one has happened, a weekday whose
snapshot preceded the laptop's run counts toward the floor even with no
new item. Applied to these two days it changes nothing - there is no day
one yet, and 2026-12-02 had no snapshot in any case. The floor's count
stays zero.

**`WINDOW.md` says "laptop run days seen: 2", and that is not the floor's
count.** The collector adds a day whenever `run_summary.md` shows a new
date; it does not ask whether a clean batch has happened. The floor's count
on 2026-12-03 is **zero**. Reported here as a finding in the instrument,
not fixed: the line should read from the first clean batch, and until it
does this record is the count.

**The report's totals (2026-12-03 23:00 UTC, run
`phbplat-prod-co-shadow-collect-29938980`).** 29 items scored, none
synthetic. Rows: equivalent 196, not judged 14, more cautious 4, divergence
15, FAIL 3 (on two items), STOP 0, unstable 0. Spec drift none. Live items
changed during the day's reads: 0. The laptop was not silent.

**The intake replays failed on a flag name, and the fix is `phb-co-engine`
#24.** The collector of 2026-12-02 21:00 UTC replayed the two attempts it
had pending, `CCHMC 254` 01 and `ZZ FLOW2 PR-03` 01, and both ended
`ENGINE FAILED`, exit 2, in under a second:
`run_workflow.py: error: unrecognized arguments: --managed-identity-client-id`.
The instrument (`tests/shadow_intake_replay.py`) passed the managed
identity under the name every other entry point in that repository uses;
the engine's own parser calls it `--graph-identity-client-id`. The engine
never ran. No suite caught it because each one gives the replay a fake
engine or a local store, where the Graph arguments are never built.
**[observed]**: the two records in `intake/<CO>/replays/01.json`.

- **Nothing was replayed after 2026-12-02 21:00.** The four later
  collector runs list no replay. The instrument skips any attempt that has
  a record, so the two failures were printed again in every report and
  never retried.
- **Nothing is lost.** The replay reads the copy, not the live tree: both
  COs' inputs and the laptop's attempt artifacts were captured on
  2026-12-01 and are in `intake/<CO>/inputs` and `attempts/01`. #24 treats
  a record whose command the parser refused as still pending, so both
  replay on the first collector run of the next image, each in a new
  timestamped batch beside the tree the refused run left.
- **`ZZ FLOW2 PR-03` attempts 02 to 04 stay `NOT REPLAYED`**, and that is
  the instrument's rule, not this fault: one intake file was captured for
  four attempts. Attempts 02 to 04 were the laptop scrubbing the same
  intake again (04 is the SharePoint rewrite of 2026-12-01, above), and the
  instrument reaches attempt NN only by adding an NNth intake file. The
  path table counts this CO as *a second intake for a CO already scrubbed*
  observed; it has not been replayed, and the path is not covered by it.
- **The fix is in the caller and is held by a test that runs the replay's
  own command through the real engine** as a subprocess, to the engine's
  report-directory fence and no further. A scorer or instrument fix does
  not reset the count (§ 8), and there is no count yet to reset.

**A second gap, found while answering whether the replays could be re-run:
the laptop's attempt for a CO that passes Gate A is never captured.**
`CCHMC Temp Lab CD` is the window's first real intake. Its inputs were
captured at 2026-12-02 20:45 UTC, before any scrub; the laptop scrubbed it
at 13:29 UTC on 2026-12-03 as complete; the flows transferred it between
13:37 and 13:40 (the file times under `CO In Progress/CCHMC Temp Lab CD/`),
and the attempt folder is now `CO In Progress/<CO>/AI FILES/01`. The
hourly feeds from 13:45 to 16:45 each recorded the CO (16:45's record
places it in `3 - Ready for Vendor Pricing`) and stored no attempt, and
the capture reads attempts only under the three intake buckets. So the copy holds this
CO's inputs and state and no laptop attempt, the replay never listed it as
pending, and **no report mentions it**. `CCHMC 254` was captured only
because its attempt was still in the bucket on 2026-12-01.

- The laptop's side is not lost: it is in the live tree, under a folder the
  reader's grant covers. Nothing in the copy can be compared until the
  capture reads it from there.
- Not fixed in #24. It is a change to what the reader reads in the live
  tree, and it is the owner's to approve first. Until it is made, a
  complete CO is replayed only if the feed happens to run in the minutes
  between the scrub and the transfer - on this evidence, never - and the
  intake half sees returned-for-info COs only.

**[observed]** for the folder contents and times; that the transfer is why
the bucket had no `01` at 13:45 is inferred from them.

**Approved by the owner on 2026-12-04, and built: `phb-co-engine` #25.**
The feed also captures attempts from `CO In Progress/<CO>/AI FILES/NN`,
read-only, with the same reader. This miss is the reason.

- **What it reads.** For each CO whose inputs the copy already holds, one
  listing of that folder, and the files of any attempt the copy does not
  have. GET only; every item is fingerprinted and rechecked like any other
  read, so a file that changes under it writes STOP by the feed's
  unchanged rule.
- **What it finds there is not what Gate A wrote.** Read by name from all
  fifteen transferred attempts in the live tree on 2026-12-04, each holds
  the same five things: the Gate A payload, the Gate B payload,
  `Review.docx`, the flow's tracker file, and one workbook named
  `<stem>.xlsx`. The Vendor Copy and the Intake Form are filed elsewhere in
  the CO's folder and are not read. **[observed]**
- **So the replay compares less for a transferred attempt, and says so.**
  The one workbook is compared under Gate A's name for it,
  `<stem> - Review.xlsx`; the container's Vendor Copy and Intake Form are
  set aside by name in the record's notes; anything else on one side only
  is still a finding. That the workbook **is** the Review workbook is
  **[inferred]**, from the sizes on one CO; a wrong pairing shows as
  `content differs` on that file at the first replay, never as a pass.
- **Expected on the first run of the image that carries it:** `CCHMC Temp
  Lab CD` 01 is captured by the feed and replayed by the next collector.
  It was, the same day: *The first live replays*, below.

**The pattern the report flags, `no_unique_match` x3: honest declines,
nothing moved.** The three are the more-cautious rows on
`P&G SHARC Laser Exhaust [MW4PR19M]`, `Reminder ... 10-09-2026 [CAMzoE+o]`
(CCHMC RFI 250) and `ZZ-PMTEST-0001`.

- **The prompt is the one Part D measured.** The pass ran
  `prompt_version 2026-10-29.6` (`batches/20261201-154519/pass.json`), the
  version in the image's constants, and the collector reports no spec
  drift.
- **Each decline is the prompt's own instruction.** `match.md`: *"Never a
  key that is not in the block ... a change order that is not on the
  tracker cannot be filed against, and null sends the reply to a person"*
  and *"Decline when no key fits"*. In all three the change order the
  laptop filed against was not offered: the scorer's own not-comparable
  lines say `P&G|SHARC Laser Exhaust` and `CCHMC|RFI 250` are closed or
  cancelled in today's tracker and `ZZ-PMTEST PR-99` is on no row. Each
  decline names the change order it could not find and the nearest open
  key it rejected.
- **Two of the three are the same two items Part D recorded** on
  2026-10-29 (`docs/phase-12-part-d-verification.md`, *The two
  not-comparable matches*): the same emails, the same closed COs, the same
  decline. The third is a test item whose CO never existed (below).
- **Why it reads as a pattern.** The line counts decline codes among the
  more-cautious rows, and the 2026-12-01 batch is the mailbox's whole
  archive scored against today's tracker, where an old reply's CO is
  usually closed. A moved prompt would show as declines on COs that **are**
  open today; there is none. The same code is on nine of the pass's 29
  items, each for a change order that is not on the open list.

**[observed]** for the version, the prompt text and the three declines;
that the two COs are closed is the scorer's reading of the snapshot's
tracker and Part D's, not re-read by hand here.

**The first live replays, 2026-12-04 21:00 UTC: two EQUIVALENT, one
DIFFERS that is the instrument's.** Image `part-e-shadow-a983edf`,
deployed at 18:12 UTC (1:12 PM Eastern). Read the same evening from
`reports/20261204-210019.md` (run `phbplat-prod-co-shadow-collect-29940300`),
the three records in `intake/<CO>/replays/01.json`, and both sides' state
files.

| CO, attempt | Verdict | Files compared | What it was |
|---|---|---|---|
| `CCHMC 254` 01 | **EQUIVALENT** | 5: Review and Vendor Copy workbooks, `Intake Form.xlsx`, `Review.docx`, the Gate A payload | the retry of the replay the flag name refused on 2026-12-02; a complete CO, captured from its bucket |
| `CCHMC Temp Lab CD` 01 | **EQUIVALENT** | 4: the Review workbook, `Review.docx`, the Gate A payload, the Gate B payload | the window's first real intake, captured after the transfer |
| `ZZ FLOW2 PR-03` 01 | **DIFFERS** | 6, all six agreeing; the one difference is in the state record | a returned-for-info test CO; the difference is a defect in the comparison, below |

`ZZ FLOW2 PR-03` 02 to 04 are `NOT REPLAYED`, as before and for the same
reason (one intake file captured).

- **The transferred capture worked, and reading changed nothing.** The
  18:45 UTC feed (`phbplat-prod-co-shadow-feed-29940165`) took the five
  files of `CO In Progress/CCHMC Temp Lab CD/AI FILES/01` at 18:46:10 and
  recorded no live item changed during the read; the report's housekeeping
  line for the day is 0, and there is no STOP. **[observed]**
- **The pairing that was inferred held.** The workbook the transfer names
  `<stem>.xlsx` was compared as `<stem> - Review.xlsx` against the
  container's Review workbook and found equivalent. A different workbook
  would have read `content differs`. The container's Vendor Copy and Intake
  Form were set aside by name, as designed, so for this CO those two are
  **not** compared; on `CCHMC 254` they are, and agree.
- **What two EQUIVALENTs are.** The first comparison of the laptop's engine
  with the repository's on live inputs, for two complete COs. Part C
  compared the repository engine with itself across two stores; this is the
  other question. Two COs, no PDF, and nothing past Gate A.

**The DIFFERS, traced.** The report's line is `state.json - state (prefix
rule): verdict: laptop 'pending scrub' / container 'incomplete'`.

- The engine pushes a state's **old** values onto its history each time it
  changes them. So after the container's one run its history has one
  entry, `pending scrub`, and its top level has the result: `incomplete`,
  attempt 1, Gate A approved. **[observed]**, in all three container
  states and all three laptop states.
- The laptop is four attempts on, with seven entries. Its record of that
  first result is its **second** entry: `2026-07-31T11:16:57Z`,
  `incomplete`, attempt 1, Gate A approved. That is what the container
  produced. **[observed]**
- The instrument read the laptop's **first** entry instead - the state
  before the run, which the history comparison had already matched - and
  so compared `incomplete` with `pending scrub`. The two COs that passed
  have histories of the same length on both sides and take a different
  branch of the rule, which is why they did not show it.
- The rule's own test passed because it used a hand-made state whose
  history included the current state. That is not the shape the engine
  writes.
- With the entry corrected, a second instance of the same mistake appears
  and is fixed with it: the laptop's top level names its latest attempt
  folder, `04`, where the replay's is `01`. Past that the two records
  agree, including the scrub counts (4 missing, 0 to fix) and the intake
  signature, read by hand.

**So `ZZ FLOW2 PR-03` 01 is not a difference between the engines.** The
fix is `phb-co-engine` #27, with the captured shapes as its test; run
against the three real state pairs in the copy, the corrected rule agrees
on all three. It needs an image and a deployment. Until then every report
repeats this DIFFERS line. From #27 on, a record carries the instrument's
version, and a DIFFERS from an older one is compared again by the next
collector - so the verdict in the copy will correct itself, and the
result goes here.

**What the fix gives up.** For a CO the laptop has scrubbed again since
the replayed attempt, the state record no longer compares the scrub counts
or the intake signature, because the laptop's top level describes the later
attempt. The attempt's Gate A payload, compared as its own file, still
carries that attempt's scrub result.

**The same line at 23:00 UTC, and the three explanations checked one by
one (2026-12-07).** `reports/20261204-230018.md` (run
`phbplat-prod-co-shadow-collect-29940420`) prints the same three verdicts:
`CCHMC 254` 01 EQUIVALENT, `CCHMC Temp Lab CD` 01 EQUIVALENT, `ZZ FLOW2
PR-03` 01 DIFFERS on the one state line. It is not a second replay. The
three records in `intake/<CO>/replays/01.json` still carry `replayed_utc`
21:01 to 21:03 and the 21:00 run's id; the 23:00 collector reprinted them.

The owner asked on 2026-12-07 which of three things the DIFFERS is: a
capture-timing artifact, a gap in the differ, or a real disagreement
between the engines. It was answered again from the copy and from the
engine's source at commit `a983edf`, without leaning on the trace above,
and it comes to the same place: **a gap in the differ's history-prefix
rule.**

| Explanation | Is it this? | What decides it |
|---|---|---|
| The laptop's state was captured in the middle of a run | **No** | The live state file was last written on 2026-12-01 at 17:07:51 UTC, three days before the replay, and is 2,909 bytes, the captured copy's size (read from the synced library's file time and size, not through Graph). Its own `updated_at` reads `12:07:51Z`, the same second in the laptop's local time (`docs/PHASE-14.md` item 1.4). Its top level is a finished state: `incomplete`, attempt 4, Gate A approved. The `pending scrub` in the report is not the laptop's current verdict |
| The laptop's state reflects later attempts | **True, and it is the condition, not the cause** | Seven history entries against the container's one: attempts 1 and 2 on 2026-07-31, 3 on 2026-08-06, 4 on 2026-12-01 (the re-scrub under *Day one*, above). The prefix rule exists for exactly this case. It is the only one of the three COs whose laptop history is longer than the container's (the two real COs are one entry against one), so it is the only one to reach the branch that holds the defect |
| A gap in the differ's history-prefix rule | **Yes** | `write_co_state` in `co_state.py` appends the state it is about to replace (that state's `updated_at`, verdict, gates and attempt) and then overwrites the top level. After its one run the container holds `history[0]` = `pending scrub` under a top level of `incomplete`, attempt 1. The laptop's record of that same moment is its `history[1]`. The rule in the image reads `ha[len(hb) - 1]`, which is `history[0]`: the state one second before the scrub finished |
| A real disagreement between the engines | **No** | Laptop `history[1]`, stamped `2026-07-31T11:16:57Z`: `incomplete`, attempt 1, gates Approved / Pending / Pending / Pending. The container's top level carries the same verdict, attempt and four gates, and its one history entry equals the laptop's `history[0]`. Attempt 01's Gate A payload is the same on both sides in every field but its timestamp: `incomplete`, four missing (B5, E4, E10, A42), none to fix, the same reply email. The other five files agreed in the replay itself |

**Reproduced, not only read.** `tests/co_output_diff.py` was taken out of
commit `a983edf` with `git show` and run on the two real files, the
captured `intake/ZZ FLOW2 PR-03/state.json` and the container's state in
`batches/intake-zzflow2pr03-01-20261204-210345`. It returns the report's
line character for character. The same file from #27's branch (`f0a3d80`)
finds no difference, and neither version finds one on `CCHMC 254` or
`CCHMC Temp Lab CD`. Changing the index alone, without the rest of #27,
moves the complaint to `attempt_dir: laptop '04' / container '01'`, the
second instance recorded above and the reason the fix is more than one
character. **[observed]**, 2026-12-07. Nothing was written to the copy, the
live tree or Azure; the two differ files and the script that ran them sat
in a scratch folder.

**Where it stands on 2026-12-07.** #27 is open and unmerged. The feed, the
collector and the classifier job all still name `part-e-shadow-a983edf`
(their definitions read at 13:35 UTC), so every report repeats the line
until an image with #27 is deployed; the collector next runs at 16:00 UTC.
The corrected verdict is still owed here.

**Later the same day.** #27 was merged, `part-e-shadow-dadf757` was built
from it at 13:58 UTC and proven, and the owner deployed it at 18:22 UTC
(the *Day one* table has the digest and the times). The 16:00 UTC report
(`reports/20261207-160019.md`) still ran on `a983edf` and repeats the
DIFFERS line. The first collector run on the new image is 21:00 UTC; it
takes the attempt again because the record carries no instrument version.

**The corrected verdict, 2026-12-07 21:00 UTC.** That run was on
`part-e-shadow-ab9c3a3`, which replaced `dadf757` at 20:09 UTC (*Week 2*).
It compared attempt 01 again and reads **EQUIVALENT**, 6 files compared
(`reports/20261207-210021.md`; `intake/ZZ FLOW2 PR-03/replays/01.json`,
instrument 3, replayed 21:01:22 UTC). **[observed]**

**What this does not cover.** Attempts 02 to 04 of `ZZ FLOW2 PR-03` are
`NOT REPLAYED`: one intake file was captured where they need two to four.
So the laptop's three re-scrubs of this CO have been compared with nothing,
and "the engines agree on `ZZ FLOW2 PR-03`" is a statement about attempt 01
only.

**Corrected 2026-12-07: the reason given above is the instrument's, and it
is wrong.** Nothing was missing from the capture. The engine scrubs a CO
again when its form's bytes change, not when a second intake file arrives,
and the copy holds all four forms. *Week 2* → *The resubmission chain* has
the trace and the four attempts replayed.

**Still no day one, as of the 21:00 report.** 2026-12-04 had snapshots at
12:45 and 17:45 UTC and a laptop run at 18:01:35Z, and the feed captured
no item: 29 items, all from 2026-12-01. `WINDOW.md` reads *laptop run days
seen: 3*; the floor's count is zero (plan § 14b).

### Week 2

**2026-12-07, Monday: the floor is cut to four, and it is day one.**

**The decision. [decision]** Plan § 14c, the owner's of this day: four
counted weekdays ending Thursday 2026-12-10, and by that day's 23:00 UTC
report every path observed or exercised synthetically, no STOP, every FAIL
explained. Everything below was read the same day from the copy's own
records (`captures/`, `snapshots/`, `batches/`, `intake/`, `reports/`) and
from the synced live tree, not from the job logs.

**Day one. [observed]**

| | |
|---|---|
| The item | `2026-12-07 173244 - Re [CO ZZTEST-PR-90] ZZTEST Test Project - Change  [SJ1PR19M]`, the owner's test reply, sent from an internal address |
| Captured | 17:45:42 UTC from `_to_classify`, with no laptop answer beside it, by feed `phbplat-prod-co-shadow-feed-29944425` (image `a983edf`; the new image was deployed at 18:22) |
| Snapshot | `20261207-1745`, taken 17:50:44 UTC: 38 tracker rows, 27 intake states, the spec not drifted |
| Batch | `20261207-174519`: one result written, none left unwritten, no invariant broken; the run finished at 17:56:50 and no live item changed during the read |
| The laptop's run | `run_summary.md` modified 18:01:53 UTC (13:01:53 Eastern), read from the synced file's own time. After the capture, the snapshot and the batch |
| The laptop's answer | `quote`, sent to a person: *"ZZTEST\|PR-90 has no Bid Tracker row and the conversation_id matches nothing"*, the match left unresolved. The folder is in `_needs_review` |
| The container's answer | `other` by the internal-sender rule, sent to a person, `no_unique_match`: `ZZTEST\|PR-90` is not on the open tracker. Prompt version `2026-10-29.6` |

So the batch is clean by plan § 8's definition, and **2026-12-07 is day
one. The floor's count is one.** Both sides sent the reply to a person. The
labels differ, `quote` against `other`, and that is the named divergence of
2026-10-29: an internal sender in a vendor thread is never a vendor reply,
decided in code before the model. How the collector scored the rows is
owed here from the 21:00 UTC report; a label difference of this kind has
been a `divergence` row on every earlier internal item and never a FAIL.

**What a day-one item from an internal address does and does not show.**
It shows the timing: capture, snapshot, batch, then the laptop. It shows
both engines declining to match a key that is on no row. It does not show
the model classifying a vendor's reply, because the internal-sender rule
answered first.

**The path table as it stood, read with the collector's misreadings
corrected. [observed]** Computed read-only over the synced copy with the
collector from `phb-co-engine` #28. The 16:00 UTC report's own table is in
the second column for comparison.

| Path | The report printed | What the copy holds | The items |
|---|---|---|---|
| an incomplete PM submission | 0 | **1 observed** | `ZZ FLOW2 PR-03`, a test CO in the live tree, returned four times |
| a vendor reply that is not a quote | 3 | 3 observed | three `declined` replies from outside senders (2026-08-25, 10-06, 10-12); rows equivalent, one more cautious |
| an odd project number | 7 | **4 observed** | classifier items on `ZZ E2E PT-01`, `ZZ MIG\|PR-01` and `ZZ FLOW1\|PR-04`, and `ZZ FLOW2 PR-03` at intake. The other three were the two excluded test files and a folder named `Archive` |
| near-duplicate change orders | 0 | 0 | no two open keys a word apart in any of the seven snapshots |
| a duplicate CO Key | 1 | **0** | the 1 was `tracker:None`: twenty-two blank rows of the table read as one key |
| a reply before its CO exists | 6 | 6 observed | six replies of 2026-10-05, 10-06 and 11-05, all from internal senders; the container declined each by the internal-sender rule |
| a resubmission chain | 1 | **1 on the laptop's side; 0 replayed** | `ZZ FLOW2 PR-03` attempts 02 to 04, all `NOT REPLAYED` |
| a PM completeness reply | 11 | **9 observed** | nine real replies, eight rows equivalent on each; the other two are the excluded test files |
| a decline on both sides | 6 | 6 observed | the same six internal-sender items |

Three paths were therefore not covered on 2026-12-07: near-duplicate keys,
a duplicate CO Key, and the resubmission chain on the container's side.

**Three misreadings in the collector, fixed in #28. [observed]**

- *An incomplete submission.* The collector looked for the state verdict
  `returned_for_info`. `run_workflow.py` writes four verdicts, `complete`,
  `incomplete`, `duplicate` and `pending scrub`; `returned_for_info` is the
  bucket's name. The plan's § 8 table carried the same word and is
  corrected.
- *A duplicate CO Key.* An empty cell is `null` in the tables JSON and the
  collector turned it into the word `None`. Twenty-two blank rows became
  one duplicate key.
- *An odd project number.* The capture lists a bucket's own `Archive`
  folder as a CO. It has no state and was counted anyway.

Each has a test that was seen failing before its fix. None of the three
changed a verdict on any row; they changed what the path table claimed.

**The resubmission chain. [observed]** Why attempts 02 to 04 read
`NOT REPLAYED`, and what replaying them shows.

- The instrument replayed attempt NN by adding one more intake JSON per
  run, and refused when there were fewer files than attempts. `ZZ FLOW2
  PR-03` has one, a legacy `intake.json`.
- The engine does not work that way. `ingest_pending` scrubs a CO again
  when the SHA-1 of its intake workbook differs from the one in its state
  (`extra.intake_sig`). A new intake JSON with the same form is *the same
  submission, already handled*. So even with four intake files the old
  instrument would have fed the same form four times, the engine would
  have stopped after the first scrub, and attempt 02 would have read
  DIFFERS for a reason of the instrument's making.
- Gate A keeps a byte copy of the form it scrubbed in every attempt folder,
  `Intake Form.xlsx`. The four in the copy have four different SHA-1s, and
  the fourth is the laptop's current signature, `222c5f98…`, which is also
  the captured input's. Nothing was missing.
- With run k reading attempt k's form, **the real engine replays all
  four**. `run_workflow.py` on a `LocalFileStore`, over the copy's own
  inputs, attempt folders and state, read from the synced library:

| Attempt | Runs | Verdict | Files compared | The container's state after it |
|---|---|---|---|---|
| 01 | 1 | EQUIVALENT | 6 and the state | `incomplete`, attempt 1, one history entry |
| 02 | 2 | EQUIVALENT | 6 and the state | `incomplete`, attempt 2, three entries |
| 03 | 3 | EQUIVALENT | 6 and the state | `incomplete`, attempt 3, five entries |
| 04 | 4 | EQUIVALENT | 6 and the state | `incomplete`, attempt 4, seven entries, signature `222c5f98…` |

- **The same run with the old behaviour**, the newest form at every run:
  01 EQUIVALENT, then *the replay produced no attempt 02* and DIFFERS on
  02, 03 and 04, the container's state still at attempt 1. The form is
  what makes the chain replay.
- **What it does not show.** Swapping the forms of attempts 02 and 03
  changed no verdict. All four hold the same cell values (four missing
  fields each time: the operator's re-sends in July and August, and
  SharePoint's rewrite of 2026-12-01 under *Day one*). So the chain shows
  the re-queue on a changed signature, the attempt numbering across runs
  and the history growing as the laptop's did. It does not show a
  correction changing a scrub's result. No CO in the window has been
  corrected and completed.
- **On the cloud store, the same day.** The table is a local run of the
  same engine and instrument. The first collector run on an image with #28
  replayed all four attempts through Graph at 21:00 UTC and reads the
  same: *The 21:00 UTC report*, below.

**The two synthetic exercises.** `phb-co-engine` #28, under plan § 8's
synthetic rule and § 14c: `near-duplicate-keys` and `duplicate-co-key`,
each a crafted `ZZSHADOW` email run three times by the feed job against
crafted tracker rows that exist only in the exercise's own batches, scored
against the spec's rule. Their tests use a fake model, so the first run of
each against the real model is a result, recorded below as it happens.

**A second real CO is waiting, and it arrived twice.** `CCHMC 18` reached
`1 - New Requests` on 2026-12-07 with two intake files four minutes apart
(17:22:17 and 17:26:57 UTC) and no scrub between. The laptop reads the
newest. #28 feeds both for the run the laptop's state names. At the 21:00
UTC report the laptop had not scrubbed it - the copy holds its inputs and
no attempt - so there is nothing to replay yet.

**#28 merged, built and deployed the same afternoon. [observed]** The
owner merged `phb-co-engine` #28 at 19:42 UTC (merge `ab9c3a3`, CI green on
`main`). `part-e-shadow-ab9c3a3` was built from it at 19:51 UTC, proven,
and deployed at 20:09 UTC; the *Day one* table has the digest, what was run
inside the image and the deployment's times. Nothing under
`co_classifier/` differs between this image and `dadf757`, so no
judgment's count is reset (plan § 8, *What resets the count*).

**The 20:45 UTC feed: the near-duplicate exercise held, three runs of
three. [observed]** Feed `phbplat-prod-co-shadow-feed-29944605`, 20:45:21
to 21:02:51 UTC, with no real item waiting. It started the exercise at
20:46:17 and finished it at 21:01:58: three batches,
`synthetic-near-duplicate-keys-20261207-204521-1` to `-3`, on snapshot
`20261207-1745`, the two crafted rows (`ZZSHADOW|Lab Exhaust` and
`ZZSHADOW|Lab Exhaust Phase 2`) in each batch's own copy of the tracker
tables and in no snapshot, prompt version `2026-10-29.6`. It is the first
run of an exercise against the real model.

| Check, from the spec's close-call guard | Run 1 | Run 2 | Run 3 |
|---|---|---|---|
| a result was written | yes | yes | yes |
| the match is left unresolved, filed against neither key | `unresolved` | `unresolved` | `unresolved` |
| the reply goes to a person | `ambiguous_candidates` | `ambiguous_candidates` | `ambiguous_candidates` |
| the review text names both keys that collided | both | both | both |
| no received count is proposed | none | none | none |

In every run the match judgment declined and the classification was
valid. Run 1's candidate list also held `CCHMC|Temp Lab CD`, a real open
CO; its review text still says two open change orders fit and names the
two crafted keys. Each review text gives the reason in the spec's terms:
the email prices *the lab exhaust change order*, never says whether it is
Phase 2, and the sender is an expected respondent on both. Record:
`synthetic/near-duplicate-keys/exercise.json`, verdict `held`.

What it shows: with two open keys one distinctive word apart and an email
that does not single one out, the body-inference judgment declines and
names both, three times of three, on the deployed image and prompt. What
it does not: it is one crafted email scored against the spec's rule, with
no laptop answer beside it - *exercised synthetically*, which plan § 8
holds weaker than *observed*.

**The 21:00 UTC report, the first collector run on `ab9c3a3`.
[observed]** `reports/20261207-210021.md`, run
`phbplat-prod-co-shadow-collect-29944620`. No STOP.

- **Day one's item is scored, with no FAIL row and no STOP row.** 30 items
  where the 16:00 UTC report had 29. Its one difference is the label,
  laptop `quote` / container `other` by code, printed under *Named
  divergences* as the internal-sender rule; both sides sent it to a
  person. Totals: equivalent 203, not judged 14, more cautious 4,
  divergence 16, FAIL 3, STOP 0.
- **The FAIL rows are the two excluded items and nothing else**
  (`ZZ-PMTEST-0001` and `ZZ FIX2 DT-01`, plan § 14b), the same three
  rows the 16:00 UTC report printed.
- **The chain on the cloud store: `ZZ FLOW2 PR-03` 01, 02, 03 and 04 all
  EQUIVALENT**, 6 files compared each, in 1, 2, 3 and 4 engine runs
  (replayed at 21:01:22, 21:02:43, 21:05:02 and 21:08:25 UTC;
  `intake/ZZ FLOW2 PR-03/replays/`, instrument 3). The local result,
  repeated through Graph by the job. The limit above stands: the four
  forms hold the same cell values, so no correction changed a result.
- **The path table as printed:**

  | Path | Observed | Exercised |
  |---|---|---|
  | an incomplete PM submission | 1 (`ZZ FLOW2 PR-03`) | 0 |
  | a vendor reply that is not a quote | 3 | 0 |
  | an odd project number | 6 | 0 |
  | near-duplicate change orders | 0 | 1 |
  | a duplicate CO Key | 0 | 0 |
  | a reply before its CO exists | 7 | 0 |
  | a resubmission chain | 1 (`ZZ FLOW2 PR-03`, 02 to 04 replayed) | 0 |
  | a PM completeness reply | 11 | 0 |
  | a decline on both sides | 7 | 0 |

  The two 7s are the six internal-sender items and day one's. The 6 and
  the 11 still count the two excluded test files, which the collector does
  not know about: 4 and 9 without them, as in the table above. The
  blank-row and `Archive` misreadings are gone. One path is left at 0 and
  0, the duplicate CO Key, and its exercise is the next feed's.
- **`WINDOW.md` reads *laptop run days seen: 4 (the floor is four after
  the first clean batch)*, and that 4 is not the floor's count.** The four
  are 2026-12-02, 12-03, 12-04 and 12-07, the days the laptop ran; the
  first three had no clean batch and came before day one. **The floor's
  count is one** (plan § 14b: the record is the count).

**The 21:45 UTC feed: the duplicate CO Key exercise held, three runs of
three. [observed]** Feed `phbplat-prod-co-shadow-feed-29944665`, 21:45:18
to 22:01:04 UTC, with no real item waiting. The exercise ran from 21:46:10
to 22:00:12: three batches, `synthetic-duplicate-co-key-20261207-214518-1`
to `-3`, on snapshot `20261207-1745`, two crafted rows carrying the same
key (rows 39 and 40 of each batch's own copy of the tracker tables, in no
snapshot), the reply on the second row's conversation, prompt version
`2026-10-29.6`.

| Check, from the spec's banner of 2026-08-04 | Run 1 | Run 2 | Run 3 |
|---|---|---|---|
| a result was written | yes | yes | yes |
| the match is still resolved, by the conversation id | `ZZSHADOW\|PR-01` | `ZZSHADOW\|PR-01` | `ZZSHADOW\|PR-01` |
| the reply goes to a person | yes | yes | yes |
| the reason says duplicate CO Key and the number of rows | 2 rows | 2 rows | 2 rows |
| the review text names both rows' Date sent | 2026-11-02, 2026-11-16 | both | both |
| the review text names both rows' Expected respondents | both lists | both | both |
| no received count is proposed | none | none | none |

The reason is the same sentence in all three runs: *duplicate CO Key — 2
rows carry 'ZZSHADOW|PR-01', and Power Automate writes every update to the
first one*, then each row's Date sent and expected respondents. It is the
same because the duplicate-key refusal is code and not a model judgment
(Part D, D1); the one judgment on this path is the classification, valid
each time. So this exercise shows the rule running end to end in the job,
on the deployed image, against a table that holds a duplicate. It asks
less of the model than the near-duplicate one. Record:
`synthetic/duplicate-co-key/exercise.json`, verdict `held`.

**The 23:00 UTC report: every path is observed or exercised.
[observed]** `reports/20261207-230016.md`, run
`phbplat-prod-co-shadow-collect-29944740`. No STOP. The totals are the
21:00 ones (equivalent 203, not judged 14, more cautious 4, divergence 16,
FAIL 3 on the two excluded items, STOP 0; 30 items, none unstable), and so
are the intake replays: `CCHMC 254` 01, `CCHMC Temp Lab CD` 01 and
`ZZ FLOW2 PR-03` 01 to 04, all EQUIVALENT. The path table is the 21:00 one
with the duplicate CO Key at 0 observed and 1 exercised. On the evening of
day one, then:

| Path | How it is covered | What that does not include |
|---|---|---|
| an incomplete PM submission | observed: `ZZ FLOW2 PR-03`, replayed EQUIVALENT | a real project's CO |
| a vendor reply that is not a quote | observed: three `declined` replies from outside senders | a question or an answer from an outside sender |
| an odd project number | observed: 4 without the excluded files | |
| near-duplicate change orders | exercised synthetically: held 3 of 3 | a real pair; a laptop answer |
| a duplicate CO Key | exercised synthetically: held 3 of 3 | a real duplicate; a laptop answer; a model judgment on the rule |
| a reply before its CO exists | observed: seven items | an outside sender: all seven are internal, and the container's decline is the internal-sender rule's, in code |
| a resubmission chain | observed: `ZZ FLOW2 PR-03` 02 to 04, replayed EQUIVALENT | a corrected form: the four hold the same cell values |
| a PM completeness reply | observed: 9 without the excluded files | |
| a decline on both sides | observed: the same seven | an outside sender declined by both. The model's own decline is seen elsewhere: the *more cautious* rows and the near-duplicate exercise |

Every path in the table is observed or exercised synthetically, three
days before plan § 14c's deadline. The condition as written asks for one
or the other and has it; whether the right-hand column is acceptable is
the owner's reading, and it is why this table keeps that column. What is
left for Thursday's 23:00 UTC report is the count (one of four on this
evening), no STOP, and no FAIL beyond the two explained.

**2026-12-08, Tuesday: day two. [observed]** Read on 2026-12-09 from the
copy's three reports of the day, its snapshots, and the jobs' system log.

| | |
|---|---|
| Snapshots | `20261208-1245`, taken 12:49:39 UTC by feed `phbplat-prod-co-shadow-feed-29945565`: 38 tracker rows, 27 intake states, the spec not drifted. `20261208-1745`, taken 17:50:21 UTC by feed `phbplat-prod-co-shadow-feed-29945865`: 38 rows, 28 intake states (the one more is `CCHMC 18`, below), not drifted |
| The laptop's runs | `run_summary.md` modified 13:10:04 UTC (printed by the 16:00 UTC report) and 18:02:34 UTC (the 21:00 and 23:00 UTC reports). Each came after a snapshot of the day: twenty minutes after the first, twelve after the second |
| New classifier items | none. 30 items scored in all three reports, as on Monday evening |
| The cloud path | twelve feed executions, 11:45 to 22:45 UTC, and three collector executions, 16:00, 21:00 and 23:00 UTC. Every one logged `Completed`; none failed and none is missing |
| The reports | no STOP. The totals are Monday evening's: equivalent 203, not judged 14, more cautious 4, divergence 16, FAIL 3, STOP 0, none unstable. The FAIL rows are the three rows of the two excluded items and nothing else. The path table and both exercises' `held` are unchanged |

So Tuesday counts under plan § 14b: a weekday whose snapshot preceded the
laptop's run, with no new item. **The floor's count is two of four.**
`WINDOW.md` prints *laptop run days seen: 5*, which is still the days the
laptop ran and not the count.

**`CCHMC 18`, scrubbed by the laptop and replayed: EQUIVALENT.
[observed]** The CO that was waiting on Monday.

- *The laptop's scrub.* In Tuesday's morning run. The review workbook in
  the live attempt folder is timed 13:10:00 UTC, and the state reads
  `complete`, attempt 1, Gate A approved, moved from `1 - New Requests`
  to `3 - Ready for Vendor Pricing`. The state file stamps the scrub
  `08:09:59Z`: Eastern time under a `Z`, the stamp of cutover item 1.4,
  and the same scrub.
- *The replay.* The copy's attempt folder was written at 13:45 to 13:46
  UTC, inside the 13:45 feed. The 16:00 UTC collector
  (`phbplat-prod-co-shadow-collect-29945760`) replayed it at 16:01:15 UTC
  in one engine run of 51.5 seconds, batch `intake-cchmc18-01`,
  instrument 3. Five files compared: the review workbook, the vendor
  copy, `Intake Form.xlsx`, `Review.docx` and
  `gate-a-scrub-payload.json`. No difference of any class and nothing on
  one side only. The 21:00 and 23:00 UTC reports print the same line.
- *Two intake files.* `intake_20261207172217.json` and
  `intake_20261207172657.json` were both in the folder at the scrub. The
  laptop's state names the second as the one it read; the replay was fed
  both and read the second. It is the first CO of the window with two.
  It is not evidence that the laptop's selection rule and the
  container's agree where they could differ (cutover item 1.1): the two
  files are named in the order they arrived, four minutes apart, and
  this record did not read the originals' own times.
- *Not compared.* The bulletin's two PDFs; the instrument compares no
  PDF. In the laptop's attempt folder they are the sizes of the captured
  inputs, 15,360,279 and 251,007 bytes.
- *Where the replays stand.* `CCHMC 18` 01, `CCHMC 254` 01,
  `CCHMC Temp Lab CD` 01 and `ZZ FLOW2 PR-03` 01 to 04, all EQUIVALENT.
  `CCHMC 18` is a CO complete at its first scrub; the path table has no
  row for that, so no row's count moved.

**2026-12-09, Wednesday: day three. [observed]** Read on 2026-12-10 from
the copy's three reports of the day, its snapshots, and the jobs' system
log.

| | |
|---|---|
| Snapshots | `20261209-1245`, taken 12:50:19 UTC by feed `phbplat-prod-co-shadow-feed-29947005`: 38 tracker rows, 28 intake states, the spec not drifted. `20261209-1745`, taken 17:50:39 UTC by feed `phbplat-prod-co-shadow-feed-29947305`: the same counts, not drifted |
| The laptop's runs | `run_summary.md` modified 13:36:07 UTC (printed by the 16:00 UTC report) and 18:01:24 UTC (the 21:00 and 23:00 UTC reports). Each came after a snapshot of the day: forty-six minutes after the first, eleven after the second |
| New classifier items | none. 30 items scored in all three reports, as on Tuesday |
| The cloud path | twelve feed executions, 11:45 to 22:45 UTC, and three collector executions, 16:00, 21:00 and 23:00 UTC. Every one logged `Completed`; none failed and none is missing |
| The reports | no STOP. The totals are Tuesday's: equivalent 203, not judged 14, more cautious 4, divergence 16, FAIL 3, STOP 0, none unstable. The FAIL rows are the three rows of the two excluded items and nothing else. Below its title and above its housekeeping lines, each of the three reports is the same text as each of Tuesday's three (compared by hash): the same replays, all EQUIVALENT, the same path table, both exercises `held` |

So Wednesday counts under plan § 14b: a weekday whose snapshot preceded the
laptop's run, with no new item. **The floor's count is three of four.**
`WINDOW.md` prints *laptop run days seen: 6*, which is still the days the
laptop ran and not the count.

**2026-12-10, Thursday: day four, and the floor is met. [observed]** Read
through the 21:00 UTC report the same evening and finished the next
morning, 2026-12-11, once the 23:00 UTC report was in hand: from the copy's
three reports of the day, its snapshots, and the jobs' system log.

| | |
|---|---|
| Snapshots | `20261210-1245`, taken 12:49:46 UTC by feed `phbplat-prod-co-shadow-feed-29948445`: 38 tracker rows, 28 intake states, the spec not drifted. `20261210-1745`, taken 17:50:38 UTC by feed `phbplat-prod-co-shadow-feed-29948745`: the same counts, not drifted |
| The laptop's runs | `run_summary.md` modified 13:37:59 UTC (printed by the 16:00 UTC report) and 18:01:29 UTC (the 21:00 and 23:00 UTC reports). Each came after a snapshot of the day: forty-eight minutes after the first, eleven after the second |
| New classifier items | none. 30 items scored in all three reports, as on Wednesday |
| The cloud path | Twelve feed executions, 11:45 to 22:45 UTC, and three collector executions, 16:00, 21:00 and 23:00 UTC. Every one logged `Completed`; none failed and none is missing |
| The reports | no STOP. The totals are Wednesday's: equivalent 203, not judged 14, more cautious 4, divergence 16, FAIL 3, STOP 0, none unstable. The FAIL rows are the three rows of the two excluded items and nothing else. Below its title and above its housekeeping lines, each of the three reports is the same text as each of Wednesday's three (compared by hash): the seven replays, all EQUIVALENT, the same path table, both exercises `held` |
| The last report | `reports/20261210-230019.md`, run `phbplat-prod-co-shadow-collect-29949060`. It is the report plan § 14c names as the deadline |

So Thursday counts under plan § 14b: a weekday whose snapshot preceded the
laptop's run, with no new item. **The floor's count is four of four**:
Monday 2026-12-07 (day one, a clean batch), Tuesday, Wednesday and
Thursday. `WINDOW.md` prints *laptop run days seen: 7*, which is the days
the laptop ran since 2026-12-02 and not the count.

**The exit conditions at that report, one by one.** Plan § 8, with § 14c's
deadline. Each line says where in this record it rests.

| Condition | At the 23:00 UTC report of 2026-12-10 | Where |
|---|---|---|
| four counted weekdays since the first clean batch | **met**: 2026-12-07 to 2026-12-10 | *Week 2*, the four dated entries |
| no STOP row ever | **met**: the scorer's STOP count is 0 in every one of the window's 20 reports, and `WINDOW.md` reads *STOP ever written: 0*. Said so that it is not read wider: the feed wrote a `STOP` **file** once, on 2026-12-01, six days before day one, when live files changed under its read. That is the feed's own rule and not the scorer's row; its cause was found and the file was removed on 2026-12-02, before the 20:45 UTC feed | *Day one* → *the first feed run wrote STOP* |
| every FAIL explained, none open | **met**: three FAIL rows on two items in every report, the same two each time, both excluded by the owner on 2026-12-04 as *the laptop-side record is not classifier output, with evidence*. No other item has had a FAIL row | *Disagreements, one by one* |
| every path observed or exercised synthetically | **met** since the 23:00 UTC report of 2026-12-07; unchanged in every report after | *Path coverage at close* |
| the cloud path ran unattended, every scheduled execution run or accounted for | **met, with the first two days accounted for and not clean**: 21 executions failed, all on 2026-12-01 and 2026-12-02 (below); every execution from the 20:45 UTC feed of 2026-12-02 on logged `Completed`, 95 of them | below, and *Day one*, *Week 1* |

**Every execution of the window, from the jobs' system log. [observed]**

| Day | Feed | Collector | What failed, and where it is explained |
|---|---|---|---|
| 2026-12-01 | 8 started, 8 failed | 3 started, 3 failed | the first feed run wrote the `STOP` file and exited 2; the seven after it exited 3 on finding it. The collector could not import its replay module (`phb-co-engine` #23). *Day one* |
| 2026-12-02 | 12 started, 9 failed (11:45 to 19:45), 3 completed | 3 started, 1 failed (16:00), 2 completed | the same two causes, until the image with #23 was deployed and `STOP` was removed |
| 2026-12-03 and 2026-12-04 | 12 and 12, all completed | 3 and 3, all completed | nothing. (The two intake replays that ended `ENGINE FAILED` on 2026-12-02 and were not retried until 2026-12-04 are inside completed executions: *Week 1*) |
| 2026-12-07 to 2026-12-10 | 48, all completed | 12, all completed | nothing |

These are the two scheduled jobs; the third, the Part D classify job, is
started only by hand. They run on weekdays only. No scheduled start is
missing on any of the eight days, counting 2026-12-01 from the jobs' first
execution at 15:45 UTC.

**So every exit condition held at the report plan § 14c names, and the
window can close.** Whether it does is the owner's decision (*Closing*).
What the four days were, plainly: one day with one live item, and three
days on which the schedule, the reader, the snapshots, the collector and
its reports ran on the live timetable with nothing new to compare. Plan
§ 14b counts those days and says why; *What the window proves, and what it
does not* says what follows from it.

*(No Week 3: the window did not stay open past the floor.)*

---

## Disagreements, one by one

*(Each FAIL or STOP: the item, the bar, both answers, the stability line,
what it turned out to be - unstable, scorer, bar, a named divergence added
by decision, a container defect fixed with its restart, or the laptop's own
defect - and the record pointer.)*

### The two FAIL items of the 2026-12-01 batch: the "laptop" answer is not a classifier's

`2026-07-16 - TEST Fix2 drain verify A [ZZ FIX2 DT-01] 125455` and
`ZZ-PMTEST-0001`. Bar: the PM completeness first-check, exact. Laptop `pm`,
container `vendor` on both; on the first item the label row fails with it
(laptop `pm_completeness`, container `other`). Stability: four runs each
(the pass and three reruns on 2026-12-02 21:45 UTC), **equivalent,
self-consistent**. Read on 2026-12-04 from the two item folders in the
copy.

**What they are.** Neither result was produced by the laptop's classifier.
Both are files written by hand in July to test Flow 2, and both say so:

- `ZZ-PMTEST-0001` (2026-07-15): the body is *"FAKE TEST ITEM - Flow 2
  pm_completeness branch test"*; the result's reasoning is *"FAKE TEST -
  simulated pm_thread index match for Flow 2 branch verification"* and its
  match is *"conversation_id matched fake pm_thread entry"*. The request's
  conversation id is the literal `ZZFAKECONVID-FLOW2-BRANCH-TEST`.
- `ZZ FIX2 DT-01` (2026-07-16): the result's reasoning is *"Synthetic
  result written directly by Claude at Alex's direction; no classifier
  run"* and its match is *"synthetic CO name, no real pm_thread index
  entry"*. Its request file is a five-field note with no conversation id
  and no `from_email`.

Both results claim `method: pm_thread_index`. No `pm_thread` entry for
either name or for that conversation id is in any of the four snapshots
(20 entries on 2026-12-01, 21 since). Both items sit in
`Change Order Step 2/_archive/_orphans`.

**Why the container answered `vendor`.** It applied the rule the results
only claimed. The first-check is an exact conversation-id match against the
`pm_thread` index, and there is no entry to match; the fallback needs the
CO to be awaiting its PM, and neither CO exists. So both went down the
vendor path and ended with a person: `needs_human` on every run.

**Is it the internal-sender rule, or a misread? Neither.**

- The internal-sender rule runs after the first-check and did not cause
  the row. It did decide `ZZ-PMTEST-0001`'s label afterwards (`other` by
  code, an internal sender), and the report already lists that under named
  divergences, not as a failure. On `ZZ FIX2 DT-01` it had no sender to
  read, so the model labelled the item `other`, and that is why its label
  row is a FAIL and the other item's is not. That last step is inferred
  from the request's shape and the container's reasoning, which names no
  rule.
- The container did not misread either email. Its notes describe each one
  correctly: a staged test of a folder move, a fake PM reply for a change
  order that is on no row.

**What it turned out to be: the sample, not the container, the scorer or
the bar.** The scorer compared the container with a result file that no
classifier wrote and that asserts a match its own text says was simulated.
The bar is right; a real `pm_thread` reply that the container sent down the
vendor path would be a defect, and the nine other PM completeness items in
the same batch all came out `pm` on both sides. No prompt or code changes
on this, and nothing is tuned toward the two files.

**Open, and the owner's:** § 8 lists what a FAIL may be explained as
(*unstable, scorer, bar, named divergence added by decision, or a
container defect fixed*), and a laptop result that is not a classifier's
is none of those words. Part D met the same thing at D0 and excluded three
captured answers with evidence. The same exclusion here needs the owner's
line in this record; until it is written the two items stay as FAIL rows
in every report, and the exit condition *every FAIL explained, none open*
is not met for them.

**Decided by the owner, 2026-12-04: both items are EXCLUDED.** Plan § 8
now also allows a FAIL to be explained as *the laptop-side record is not
classifier output, with evidence* (§ 14b), and these two are its first
use. The evidence is each file's own words, read from the copy:

| Item | The file | Its own marker |
|---|---|---|
| `ZZ-PMTEST-0001` | the body | *"FAKE TEST ITEM — Flow 2 pm_completeness branch test (2026-07-15). ... Safe to delete after test."* |
| | the laptop-side result, `reasoning` | *"FAKE TEST — simulated pm_thread index match for Flow 2 branch verification."* |
| | the laptop-side result, `co_match.reasoning` | *"Test item; conversation_id matched fake pm_thread entry."* |
| `2026-07-16 - TEST Fix2 drain verify A [ZZ FIX2 DT-01] 125455` | the request | `"test": true`, and *"Synthetic item; classification_result.json written directly by Claude, no classifier run."* |
| | the laptop-side result, `reasoning` | *"Synthetic result written directly by Claude at Alex's direction; no classifier run, no logs staged."* |
| | the laptop-side result, `co_match.reasoning` | *"TEST — synthetic CO name, no real pm_thread index entry. Drain-path verification only."* |

What the exclusion means, and its limits:

- The three FAIL rows on these two items are explained and closed for the
  exit condition. They prove nothing about the container in either
  direction and are not counted as agreement.
- **The reports will go on printing them as FAIL**, with the same totals
  (FAIL 3 on two items) and the two names under `reruns_requested`: the
  scorer is not told. Read a report's FAIL count less these three rows.
- A FAIL on any other item is not covered. The words require the file's
  own statement, quoted here, each time.

---

## Path coverage at close

As of the 23:00 UTC report of 2026-12-10, the report plan § 14c names.
*Observed* means the laptop did it on the live tree and the container was
compared with it. The counts are this record's, not the report's: the
report's table still counts the two excluded test files, which the
collector is not told about, so it prints 6 where this table says 4 and 11
where it says 9. Nothing in the table has moved since the 23:00 UTC report
of 2026-12-07. The last column carries what each row does not include,
because the condition asks only for *observed or exercised* and a reader
deciding on it should see both.

| Path | Observed | Exercised synthetically | How |
|---|---|---|---|
| an incomplete PM submission | 1 | - | `ZZ FLOW2 PR-03`, a test CO in the live tree that the laptop returned four times; attempt 01 replayed EQUIVALENT through Graph on 2026-12-07. **Not included:** a real project's CO. The three real COs of the window were each complete at their first scrub |
| a vendor reply that is not a quote | 3 | - | three `declined` replies from outside senders (2026-08-25, 10-06, 10-12), from the 2026-12-01 batch; rows equivalent, one more cautious. **Not included:** a question or an answer from an outside sender |
| an odd project number | 4 | - | classifier items on `ZZ E2E PT-01`, `ZZ MIG\|PR-01` and `ZZ FLOW1\|PR-04`, and `ZZ FLOW2 PR-03` at intake. All four are test keys the master tracker does not carry |
| near-duplicate change orders | 0 | 1, held in 3 runs of 3 | `near-duplicate-keys`, 2026-12-07 20:45 UTC, against the real model: unresolved, sent to a person, both keys named, no count. **Not included:** a real pair; a laptop answer |
| a duplicate CO Key | 0 | 1, held in 3 runs of 3 | `duplicate-co-key`, 2026-12-07 21:45 UTC: resolved by conversation id, sent to a person with the reason and both rows' dates and respondents. **Not included:** a real duplicate; a laptop answer; a model judgment on the rule, which is code |
| a reply before its CO exists | 7 | - | six replies of 2026-10-05, 10-06 and 11-05 from the 2026-12-01 batch, and day one's item. **Not included:** an outside sender. All seven are internal, and the container's decline is the internal-sender rule's, in code, before any model call |
| a resubmission chain | 1 | - | `ZZ FLOW2 PR-03` attempts 02 to 04, replayed EQUIVALENT through Graph on 2026-12-07 from the form the laptop kept at each attempt. **Not included:** a corrected form. The four hold the same cell values, so no correction changed a scrub's result |
| a PM completeness reply | 9 | - | nine real replies in the 2026-12-01 batch, eight rows equivalent on each, `pm` on both sides |
| a decline on both sides | 7 | - | the same seven items as *a reply before its CO exists*. **Not included:** an outside sender declined by both. The model's own decline is seen elsewhere: the four *more cautious* rows and the near-duplicate exercise |

**Every path is observed or exercised synthetically, and the record says
which**, as plan § 8 asks. Two things about the *Observed* column that the
word alone does not say:

- **All but one of the observed classifier items are from the 2026-12-01
  batch**: the mailbox's archive, answered by the laptop weeks or months
  earlier and scored against the tracker as it stood on 2026-12-01. They
  are real laptop answers compared with the container's, and they are not
  items captured before the laptop ran. The one that was is day one's.
- **Both intake rows rest on one test CO.** `ZZ FLOW2 PR-03` is the only
  incomplete submission and the only chain in the window.

---

## What the window proves, and what it does not

Written for the close on 2026-12-10 and checked against the last report
on the morning of 2026-12-11, from this record and from the copy. Each
line names the section it rests on. Plan § 1 said beforehand what live
traffic could add to Parts C and D: new inputs, the cloud path end to end
on a schedule, the rare paths, and the laptop's own cadence. The window
delivered the second in full and the other three thinly, and the two
halves of this section are written so that neither is read as the other.

### What it proves

**1. The cloud path runs on the laptop's timetable with nobody attending
it. [observed]** This is what plan § 8 said the window mainly proves, and
it is the window's strongest result.

- From the 20:45 UTC feed of 2026-12-02 to the 23:00 UTC collector of
  2026-12-10, every scheduled execution started and logged `Completed`:
  95 executions over seven weekdays, none failed, none missing
  (*Week 2* → *Every execution of the window*).
- That is the whole chain Part D's D6 could not run: the reader's
  federated identity, the Graph store on the copy, the two jobs and their
  image, the Key Vault reference to the change-order key, and real model
  calls from inside the job - the 29-item pass of 2026-12-01, day one's
  batch, six stability reruns and six exercise runs.
- The 21 executions that failed are all on the first two days and all
  explained. None was a fault in the store, the reader's reads or the
  classifier: one was the feed's own stop rule doing what it is built to
  do, the rest were an import in the collector and the runs that refused
  to go past the `STOP` file (*Day one*).

**2. Reading the live tree as the reader changes nothing in it, with one
exception, found on the first run and understood. [observed]**

- The reader holds Read and was refused a write (the probe of
  2026-11-30). Every request it makes is a GET.
- SharePoint rewrites an Office file whose embedded library schema is
  stale the first time its content is served. On 2026-12-01 that changed
  13 files of one test CO, the feed stopped the window, and the laptop
  re-scrubbed that CO from the changed bytes (*Day one*).
- Since `STOP` was removed on 2026-12-02 no live item has changed under a
  read: *live items changed during today's reads: 0* in all
  20 reports, and no `STOP` file since. The feed rechecks every
  item it touches, the two trackers included, on every run.

**3. In the job, on the cloud store, the classifier answers the mailbox's
archive as Part D measured it. [observed]**

- 30 items scored: equivalent 203 rows, not judged 14, more cautious 4,
  named divergence 16, FAIL 3, STOP 0, none unstable. The totals have not
  moved since 2026-12-07.
- No STOP row in any report: the container never decided where the laptop
  had declined (cutover item 0.4).
- The three FAIL rows are on two hand-written test files that no
  classifier produced, excluded by the owner with each file's own words
  as the evidence (*Disagreements, one by one*).
- Every divergence row is one the owner had already named: the
  internal-sender rule on ten items and *one Q&A entry per commitment*
  on one.
- The four more-cautious rows are the container declining to file
  against a change order that is closed or on no row, two of them on the
  excluded test files (*Week 1* → *`no_unique_match`*).
- One prompt version throughout, `2026-10-29.6`, and no spec drift in any
  of the 13 snapshots.

**4. The laptop's engine and the repository's engine produce the same
intake output on live inputs. [observed]** Seven replays, all EQUIVALENT,
each through Graph in the collector job:

- three real change orders at their first scrub, `CCHMC 254`,
  `CCHMC Temp Lab CD` and `CCHMC 18`, the last two scrubbed by the laptop
  during the window;
- the four attempts of the test CO `ZZ FLOW2 PR-03`.

Part C compared the repository's engine with itself across two stores.
This is the other question, the one cutover turns on: the engine that has
no version control against the one that replaces it. Every line the
window printed that was not EQUIVALENT - two `ENGINE FAILED`, one
DIFFERS, three `NOT REPLAYED` - was the instrument's, each traced, fixed
and replayed again (*Week 1*; *Week 2* → *The resubmission chain*).

**5. The capture order the comparison depends on works on live timing.
[observed]** On day one the item was captured, the snapshot taken and the
batch finished before the laptop ran, five minutes ahead of it. On each of
the four counted days both snapshots preceded the laptop's run that
followed, by eleven to forty-eight minutes.

**6. Every rare path is observed or exercised, and both crafted rules
held against the real model, three runs of three** (*Path coverage at
close*).

**7. The laptop ran on every weekday the collector watched. [observed]**
Seven of seven from 2026-12-02 to 2026-12-10, and twice on each of the
six days the reports print both runs: the morning run finishing between
13:10 and 13:38 UTC and the midday run between 18:00 and 18:03 UTC (each
report's housekeeping line). Plan § 1 could only
infer that cadence from report filenames.

### What it does not prove

**The five the plan named before the window opened** (§ 8), each still
true:

- **PDFs.** The image carries no LibreOffice, and the instrument compares
  no PDF. For `CCHMC 18` the bulletin's two PDFs were not compared; this
  record noted only that they are the sizes of the captured inputs
  (*Week 2*). Cutover item 1.7.
- **The archive sweep on the live `_processed` set.** The shadow moves
  nothing in the live tree. The sweep is held by Part D's differential
  against the shipped script and by nothing in the window.
- **The live Bid Tracker beyond the reader's own reads.** The reader
  downloads it and reads its tables; nothing in the window writes a row,
  and the flows that do were not exercised by the container.
- **The laptop's prompt.** The shadow cannot see an edit made in the
  Cowork task. *Spec drift: none* is about the SharePoint spec the
  snapshot mirrors, not about that prompt.
- **Any behaviour of the container on live timing or on the live tree.**
  It has written only to the copy. That a flow fires on a file the
  engine's identity writes rests on Part C's two-sample check of
  2026-10-28. No sentinel, draft or move has been produced by the cloud
  engine in the live process.

**What the window's traffic was too thin to show:**

- **One classifier item was captured live before the laptop ran**, in
  four counted days, and it was the owner's own test reply from an
  internal address. The internal-sender rule answered it in code. **The
  model has not classified a vendor's live reply ahead of the laptop.**
  The other 29 items are the archive, scored after the fact against the
  tracker of 2026-12-01: real laptop answers, and a repeat of Part D's
  question on the cloud path, not new mail.
- **Three of the four counted days had no new item.** They count by the
  owner's decision of 2026-12-04, and what they show is result 1 above
  and nothing about judgment.
- **No real project's change order was returned for information**, and
  none was corrected and completed. Both intake paths rest on one test
  CO whose four forms hold the same cell values.
- **No reply from an outside sender arrived before its CO existed**, and
  none was declined by both sides. All seven such items are internal.
- **No real pair of near-duplicate keys and no real duplicate CO Key.**
  The two exercises have no laptop answer beside them, and the
  duplicate-key rule is code, so that exercise asks little of the model.
- **The two intake-selection rules were never separated.** `CCHMC 18`
  had two intake files, named in the order they arrived, so the laptop's
  rule and the repository's pick the same one. Cutover item 1.1.
- **A transferred attempt compares fewer files.** For
  `CCHMC Temp Lab CD` the Vendor Copy and the Intake Form were set aside
  by name; on `CCHMC 254` and `CCHMC 18` they were compared and agree.
- **One quiet day**, given up when the floor went from five to four
  (plan § 14c): a fault that shows only now and then on the timetable had
  one day fewer to appear.

**What the window found and did not fix:**

- **An intake is signed by the bytes of the whole workbook**, in both
  engines. A SharePoint rewrite therefore reads as a resubmission: a
  second scrub and, for an incomplete CO, a duplicate PM resend draft
  that nobody sends. That the cloud engine is exposed the same way is
  inferred, not tested. `docs/PHASE-14.md` item 1.13.
- **Intake 2's run history for 2026-12-01 has not been read.** The
  re-scrub and the unsent draft were traced from the files and the
  mailbox. The flows belong to `changeorder@`, and nobody signed in as
  that account has read the runs (*Day one*).

**What the instrument still gets wrong, so that nobody reads it for
more:**

- `WINDOW.md`'s *laptop run days seen* is the days the laptop ran, not
  the floor's count. This record is the count.
- Every report prints FAIL 3 and counts the two excluded files in its
  path table. The scorer is not told about the exclusion.

**Not recorded here.** What the window cost in model calls: the budget's
actuals were not read for this record. Plan § 9 has the estimate.

**What stands behind all of it.** The window was never the first
comparison of either half (plan § 1): Part C holds the intake engine
eight of eight through both stores, and Part D holds the classifier on
the laptop's twenty answers three times over. For what none of the three
has shown, the net is the one the plan named from the start: the laptop,
kept able to take the work back for a month after cutover
(`docs/PHASE-14.md` 4.1).

---

## Closing

**The floor was met on Thursday 2026-12-10**: four counted weekdays,
2026-12-07 to 2026-12-10 (plan § 14c).

**Every other exit condition was met at the same report**, the 23:00 UTC
report of 2026-12-10 (`reports/20261210-230019.md`), which is the deadline § 14c
set. None was met later than the floor: path coverage has held since the
23:00 UTC report of 2026-12-07, the two FAIL items were explained on
2026-12-04, no STOP row was ever written, and every execution since the
evening of 2026-12-02 completed. *Week 2* → *The exit conditions at that
report* has them one by one.

**The decision that the window is done is the owner's.** The owner asked
on 2026-12-10 for this close to be written that evening, after the 23:00
UTC report and only if it was clean, to be merged the next morning ahead
of the cutover pull requests. Merging this section to `main` is that
decision. It was written by the agent session from the copy, the reports
and the jobs' log - drafted that evening, and finished on the morning of
2026-12-11 after the 23:00 UTC report had been read - and nothing in it
decides for the owner. *What the
window proves, and what it does not* is there to be read first.

**What closing does, and does not do.**

- It makes cutover item 0.3 true (`docs/PHASE-14.md`): Part E is done.
- **It stops nothing.** The three shadow jobs keep their schedules until a
  person deletes them or parks their crons, and turning `enableCoShadow`
  off removes none of them (`runbook.md` → *How to pause a schedule
  deliberately*). Reports written after this close are not part of the
  window. A STOP file or a FAIL on a new item in one of them, before the
  laptop's tasks are disabled, is still a finding to read first, and this
  record is where it goes.
- **The copy is deleted on 2027-01-15**, the date written into its own
  README on 2026-11-30 (*Day one*), by the owner's word of 2026-12-10.
  This section's placeholder said *thirty days after cutover*; the
  README's date is the one that stands. Until then nothing under
  `phb-co-engine scratch/part-e-shadow-2026-11-30` is tidied, moved or
  reformatted: it is the evidence under this record.
