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
| `enableCoShadow` deployed | 2026-12-01, before 15:45 UTC (the first feed execution; inferred from it) |
| First clean batch | Not yet. The 2026-12-01 batch is not counted. It came from the same run that stopped the window by writing STOP, and the collector could not score it (above) |

---

## Week by week

*(One section per week: laptop run days seen, items scored, the verdict
totals, every FAIL and what it was, every STOP (expected: none), named
divergences counted, not-comparable causes counted, the intake replays and
their classes, spec drift, live items changed during reads, laptop silent
days, cost from the budget's actuals.)*

### Week 1

*(Week 2 and on: one section for each week the window stays open past the
floor - a path not yet covered, a FAIL not yet explained, a count reset.)*

---

## Disagreements, one by one

*(Each FAIL or STOP: the item, the bar, both answers, the stability line,
what it turned out to be - unstable, scorer, bar, a named divergence added
by decision, a container defect fixed with its restart, or the laptop's own
defect - and the record pointer.)*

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
