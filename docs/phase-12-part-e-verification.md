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
| `enableCoShadow` deployed | 2026-12-01, before 15:45 UTC (the first feed execution; inferred from it) |
| First clean batch | Not yet, as of 2026-12-03: neither 2026-12-02 nor 2026-12-03 is day one (*Week 1*, below). The 2026-12-01 batch is not counted. It came from the same run that stopped the window by writing STOP, and the collector could not score it (above) |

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

**What this does not cover.** Attempts 02 to 04 of `ZZ FLOW2 PR-03` are
`NOT REPLAYED`: one intake file was captured where they need two to four.
So the laptop's three re-scrubs of this CO have been compared with nothing,
and "the engines agree on `ZZ FLOW2 PR-03`" is a statement about attempt 01
only.

**Still no day one, as of the 21:00 report.** 2026-12-04 had snapshots at
12:45 and 17:45 UTC and a laptop run at 18:01:35Z, and the feed captured
no item: 29 items, all from 2026-12-01. `WINDOW.md` reads *laptop run days
seen: 3*; the floor's count is zero (plan § 14b).

*(Week 2 and on: one section for each week the window stays open past the
floor - a path not yet covered, a FAIL not yet explained, a count reset.)*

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

| Path | Observed | Exercised synthetically | How |
|---|---|---|---|
| an incomplete PM submission | | | |
| a vendor reply that is not a quote | | | |
| an odd project number | | | |
| near-duplicate change orders | | | |
| a duplicate CO Key | | | |
| a reply before its CO exists | | | |
| a resubmission chain | | | |
| a PM completeness reply | | | |
| a decline on both sides | | | |

---

## What the window proves, and what it does not

*(Written at close. What it does not, known now: PDFs (no LibreOffice,
cutover item 1.7); the sweep on the live `_processed` set; the live Bid
Tracker read beyond the reader's own; the laptop's prompt, which the
shadow cannot see; any behaviour of the container on live timing.)*

---

## Closing

*(The date the floor was met - five laptop weekdays, plan § 14a - and the
date the last of the other exit conditions was met, if later; the owner's
decision that the window is done; and the deletion of the copy thirty days
after cutover.)*
