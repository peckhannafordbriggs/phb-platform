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

| | |
|---|---|
| Grant landed | Proved 2026-11-30 by the reader probe (the live folder read, a write refused) |
| First hand-run tracker read: `eTag` / `cTag` / `lastModifiedDateTime` before → after | 2026-11-30 19:27-19:35 UTC, unchanged on both: `Bid Tracker.xlsx` `,117` / `,103` / 2026-11-19T13:35:49Z; master `,4` / `,4` / 2026-07-10T14:03:16Z. PASS. The 18:35 run's one-time `,3` → `,4` on the master is above |
| Phase 11 table-binding check repeated | 2026-11-30, by the owner after the 19:27 run: `Bid Tracker.xlsx` opened in the browser, nothing edited, the Table Design tab appears in the table. The job's `COTracker` line is the same table seen from the downloaded file |
| Copy root, README deletion date | `/phb-co-engine scratch/part-e-shadow-2026-11-30`, created 2026-11-30 20:55 UTC with `--init`; README: *DELETE THIS FOLDER ON 2027-01-15* |
| Image | `phb-co-engine:part-e-shadow-a152a99` (engine `main` at #22), digest `sha256:d8454837932cc97d6e6546600d6483434522edb7340b75a3a37b537c1459e088` |
| `enableCoShadow` deployed | |
| First clean batch | |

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
