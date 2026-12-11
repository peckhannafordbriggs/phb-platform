# Phase 14 — Cutover checklist

**This is the one list for cutover day.** Everything that any document in
either repository says must happen at, before or after the moment the cloud
engine takes over from the laptop is gathered here, each item with the
document it came from. Nothing on this list was invented for it: if an item
has no pointer, it does not belong here. When a source document changes, change
the item; when an item is done, mark it here and leave the source as the
record of why.

**Cutover happened on Friday 2026-12-11.** The laptop's two tasks are
disabled and the two production jobs run the change-order engine on the live
tree. § 10 is the record of the day: what was read at each step, each item of
§ 1 as confirmed or still open, the classifier's failed first run and its
fix, item 0.5 as the owner accepted it, and where the alerts stand. Read
§ 10's *Still open* before treating this phase as finished. The paragraph
below is the status of the day before, kept as written.

Status as of **2026-12-10**: Phase 12 Parts A to D are complete. Part E, the
shadow run, opened its window on 2026-12-07 and its floor ends with the
23:00 UTC report of 2026-12-10; `docs/phase-12-part-e-verification.md` is
its record and says whether it has passed. Phase 13's schedule exists as
the shadow jobs. Its alerts merged on 2026-12-09 and were deployed on
2026-12-10: the action group, seventeen log rules and three metric rules
were read back from the resource group that day, and whether the two
acceptance tests have been run is `docs/phase-13-verification.md`'s to say.
The nightly database backup has been on since 2026-11-23 and wrote its
first dump on 2026-12-04. The two decisions Part C left were both closed on
2026-10-28. Nothing in Part C gates this phase. What gates it is the
sequence below. **The cutover prep is built, on two draft pull requests
titled `[HOLD until Part E passes]`, one per repository, not to be merged
until the shadow window passes; cutover is planned for the morning of
Friday 2026-12-11.** § 8 below says, item by item, what is done, what can
only happen on the day, and the decisions the owner made on 2026-11-02;
§ 9 is the order of operations on the day, corrected on 2026-12-10.

Read `docs/06-roadmap.md` → *Phase 14* for the goal, `docs/PHASE-12.md` for
what cutover is not (it is not Phase 12), and `docs/PHASE-13.md` for the
schedule that cutover repoints.

---

## 0 · What has to be true before cutover day

| # | Item | Source |
|---|---|---|
| 0.1 | **Done 2026-10-29.** Phase 12 Part D: the Cowork judgment steps replaced one at a time, lowest consequence first, every model response schema-validated, no model output naming a file, choosing a recipient or triggering a send. What Part E inherits from it is in `docs/phase-12-part-d-verification.md` → *D6* | `docs/PHASE-12.md` → *Part D* |
| 0.2 | Phase 13 is done: the container runs against the **copy** on the laptop's schedule, with failure and silence alerts, and the runbook entries written in that phase | `docs/PHASE-13.md` → *Where this sits in the sequence*, *Part C — Operations* |
| 0.3 | Phase 12 Part E is done: shadow running against the copy until every exit condition in `docs/phase-12-part-e-plan.md` § 8 holds (0.4 is one of them), and for no less than the floor — **four counted weekdays** after the first clean batch, **amended 2026-12-07** from five by the owner's decision (plan § 14c: the floor ends Thursday 2026-12-10, and by that day's 23:00 UTC report every path is observed or exercised synthetically, with no STOP and every FAIL explained, or the unmet condition decides the close), **amended 2026-11-30** from ten to five (plan § 14a), and **amended 2026-12-04** (plan § 14b): day one still needs a clean batch, a later weekday whose snapshot preceded the laptop's run counts even with no new item, and a FAIL may be explained as a laptop-side record that is not classifier output, with evidence; the sources' "weeks" is read as *Where the documents disagree* item 6 says. Every disagreement investigated, the laptop right until proven otherwise, equivalence for the judgment steps defined in writing before the window started (it is: `docs/phase-12-part-e-equivalence.md`). "Phase 12 is complete when the container has produced equivalent output for a sustained period, and the disagreements are understood. Not when it runs." | `docs/PHASE-12.md` → *Part E*; `docs/06-roadmap.md` → *Phase 12*; `docs/phase-12-part-e-plan.md` → § 8, § 14a, § 14b, § 14c |
| 0.4 | The shadow run never wrote any of the four sentinel files into the live tree, and the one stop-the-window condition in the equivalence doc (the container deciding where the laptop refused) never fired | `docs/phase-12-part-e-equivalence.md` → *Part 2* (the stop-the-window row under `needs_human`), *Part 3 · Structural invariants* |
| 0.5 | **Answered from the documents, 2026-11-02: nothing reads either value, and one check remains for the day.** The flow map, read from all eleven exports (`FLOW_FACTS_VERIFIED_2026-08-04.md`), lists every field Response 2 declares and reads and names no timestamp; every timestamp a flow writes anywhere is its own `utcNow()` (`PA_Flow_Spec_Stage2.md` *Last PA Action At*, `PA_Flow_Spec_Stage4.md` `transferred_at`, `Gate_D_Design_Spec.md` `date_solicited`). The build specs for the two sentinel readers name what they take from the payloads: Intake 2 reads `reply_email.to/cc/subject/body`, `co.name` and `deliverables.highlighted_form_filename` from `scrub_result.json`; Intake 3 reads `co.name`, `attempt`, `vendor_emails[]`, `vendor_roster`, `vendor_copy_filename` and `cc_list` from `vendor_drafts.json`. `scrub_timestamp` and `drafted_timestamp` are read by nothing but the differ, which normalises them away. The flows trigger on the filename. **So 1.4's value change is harmless to the flows as documented, and the `Z` can be corrected in a change of its own after cutover.** The check on the day, because the exports live inside the live tree and this prep did not read it: unzip the eleven ZIPs in `AI Files/Power Automate Flow Exports/` and `grep -l "scrub_timestamp\|drafted_timestamp" */definition.json` — the expected answer is no file; a hit reopens this item before the flag is turned on. **Run on 2026-12-11: two files, not none - Intake 2 and Intake 3, each naming its field only inside a Parse JSON schema, read by no expression. The owner accepted the item on that reading, with one caveat that is still open: § 10 → *Item 0.5*** | `docs/phase-12-part-e-equivalence.md` → *The timezone shift is expected and must not be normalized away*; `phb-co-engine` → `specs/power-automate/FLOW_FACTS_VERIFIED_2026-08-04.md` § 8, `PA_Flow_Spec_Stage2.md` § 4, `Gate_B_Modification_BuildSteps.md`, `Gate_B_SharedMailbox_Draft_BuildSteps.md` |
| 0.6 | **Decided 2026-10-29: both Anthropic keys stay as they are — personal keys linked to Jim; accepted risk.** Checked in the Claude Console on 2026-10-28: neither `ANTHROPIC-API-KEY` nor `CO-ANTHROPIC-API-KEY` expires, both are personal keys linked to Jim, and the owner decided not to replace them with service-account keys. **The risk, plainly:** the day Jim leaves the organization, Anthropic archives his personal keys, and both the BAS Analyze tab and the change-order classifier stop working at the next call, as `401 authentication_error`. Nothing warns beforehand. The recovery is a key swap, not a design change: `runbook.md` → *Both Anthropic keys fail at once as `401 authentication_error`*. Federation (`runbook.md` → *Not built: Workload Identity Federation for the Anthropic keys*) remains the hardening option after Part E, not a condition of cutover | `docs/phase-12-part-d-verification.md` → *The decisions Part D was built under*, item 5, and *Part D is complete. What Part E inherits*; `runbook.md` → *What expires, and when*, *Both Anthropic keys fail at once*; Anthropic → *Authentication* → *Key types* |

---

## 1 · The cutover diff: what changes in the engine the day the cloud takes over

The laptop runs the engine as it was before Part B (`phb-co-engine` `f8645b7`
plus whatever the operator has edited in place); the cloud runs the
repository's engine. **The cutover diff is the list of every way those two
differ, each confirmed on the day.** The known ways:

| # | Item | Source |
|---|---|---|
| **1.1** | **The intake rule.** The laptop still picks the newest `intake_*.json` by modified time. The repository engine picks it by the timestamp in the filename, falling back to modified time only for a legacy `intake.json` or a tie, and the new rule ships **only when the cloud engine takes over**. The cutover diff must list `_find_intake_json` (`_intakes_newest_first` beside it) and confirm the new rule is what is running — `tests/test_intake_selection.py` passing on the deployed image, and the first cloud run's state file naming the newest intake by name. A read-only survey on 2026-10-28 found no live folder where the two rules would choose differently, so no in-flight CO changes outcome on the day | `docs/phase-12-part-c-verification.md` → *Before cutover: the intake-selection rule*; `CLAUDE.md` → Part C paragraph; `docs/12-ai-layer-inventory.md` § 2 (the intake row); `run_workflow.py` → `_intakes_newest_first` docstring |
| 1.2 | **Remove the by-name refusal of `CO Managment Process` in `co_filestore.py`, deliberately, with its test.** Until this is done the Graph store cannot address the live tree at all, by construction; this is the one code change that *is* cutover, and it is made nowhere else and for no other reason | `docs/phase-12-part-c-verification.md` → *The two guards*; `runbook.md` → *The engine says `refusing to run: … is inside 'CO Managment Process', the live tree`*; `co_filestore.py` comment above `LIVE_LIBRARY_FOLDER` |
| 1.3 | **The dormant Bid Tracker write.** Removed from the repository lineage in Part B; **still present on the laptop** until cutover. The live mitigation stays in force until then: do not set `CO_BID_TRACKER_PATH`, and do not put a `Bid Tracker.xlsx` into `Change Order Intake`. After cutover the mitigation is no longer needed because the code is gone, and `tests/test_no_bid_tracker_write.py` is the guard. The laptop's own knowledge-base doc still tells a new operator to set `CO_BID_TRACKER_PATH` — an open doc edit the operator never made; it becomes moot when the laptop retires | `docs/12-ai-layer-inventory.md` § 3b (*Two things remain true of production*) and the *Open, and the operator's call* note; `WHY-ITS-BUILT-THIS-WAY.md` § 40 |
| 1.4 | **The timezone value change.** Three fields carry `datetime.now()` plus a literal `Z`: `scrub_timestamp` in `scrub_result.json`, `drafted_timestamp` in `vendor_drafts.json`, `history[].at` in the state file. On the laptop they are wrong by the UTC offset; in the container they are right. **The same event stamps four to five hours later after cutover**, in two sentinel payloads. Do not correct the `Z` in the same phase as the runtime-timezone change, or the diff becomes unreadable; answer item 0.5 first | `docs/phase-12-part-e-equivalence.md` → *The timezone shift is expected and must not be normalized away* |
| 1.5 | **The via-tmp sentinel write.** `vendor_drafts.json` is written as `<name>.tmp` then renamed. The sentinel flows' trigger was observed firing on the final name twice out of two with the rename landing one second after the create; two samples do not rule out a poll landing inside that second. If the shadow run ever shows a miss, the cure is one call-site change (write the final name once, as `scrub_result.json` already is), with the differential as its check | `docs/phase-12-part-c-verification.md` → *Before cutover: the flow-trigger decision* → *Outcome* |
| 1.6 | **The lock.** It is a lock file through the FileStore interface, best-effort, fails open, coordinates one machine, and is not a mutex. "Whether the mechanism should change at all is a Phase 14 question, decided at cutover with the live path in view." **Decided 2026-11-02: unchanged.** The lock stays a best-effort lock file through the store; the schedule is the guard (one job, `parallelism: 1`, a timeout shorter than the interval, no retry), and the lock is never described as mutual exclusion | `docs/PHASE-12.md` → *Part C* (the lock paragraph); `WHY-ITS-BUILT-THIS-WAY.md` § 42; `docs/12-ai-layer-inventory.md` → *The lock is best-effort* |
| 1.7 | **PDF rendering — premise corrected 2026-11-02.** The comparison image carried no LibreOffice and no PDF was compared, but **the laptop's run produces none either**: `render_xlsx_to_pdf` is defined and never called, in `f8645b7` as in the repository, and the A3 fixture store holds no rendered PDF. The only PDFs in the pipeline are the classifier's, drawn by `reportlab` (`render_qa_pdf.py`, `render_completeness_pdf.py`), which need no LibreOffice. So the image decision is about a function nothing calls, and no comparison re-run is owed either way. **Decided 2026-11-02: build without LibreOffice** (`--build-arg INCLUDE_LIBREOFFICE=false`, as every image so far); deleting the unused `render_xlsx_to_pdf` is a later cleanup, not part of cutover | `docs/phase-12-part-c-verification.md` → *What this does not prove* (corrected the same day); `docs/12-ai-layer-inventory.md` § 3c and § 5 (corrected) |
| 1.8 | **The `400` on folder creation.** Seen once, on the first comparison run, with the folder present afterwards; never reproduced; every store error now carries Graph's code and request id. If it recurs it is a finding to understand before cutover, because it is the same `POST …:/children` the engine issues for every attempt folder | `docs/phase-12-part-c-verification.md` → *Five runs*, run 1; `runbook.md` → *The comparison job stops with `HTTP 400` creating a folder*; `co_filestore.py` → `makedirs` comment |
| 1.9 | **`rglob` at depth.** Walked folder by folder, correct, never measured against a deep tree; "a performance question for Phase 14" | `docs/phase-12-part-b-verification.md` → the 2026-10-28 closure note |
| 1.10 | **Speed at volume.** The Graph half took 44 to 54 s per CO against 2 to 3 s locally, one round trip per file operation. Not a defect, inside a scheduled run's budget at a handful of COs a day; cutover planning should know the number | `docs/phase-12-part-c-verification.md` → *What this does not prove* |
| 1.11 | **The internal-sender rule.** The container decides a `@phb1899.com` sender in a vendor thread by code before any model call — `other` with no tracker effect, or `needs_human` when the message forwards or quotes vendor content — where the laptop asks the model. Owner's decision 2026-10-29, a named divergence in the equivalence doc so the shadow run does not call it a failure; after cutover it is simply how the classifier works | `docs/phase-12-part-e-equivalence.md` → *Named divergences*; `docs/phase-12-part-d-verification.md` → *D3*; `phb-co-engine` → `co_classifier/rules.py` → `internal_vendor_content` |
| 1.12 | **`render_qa_pdf.py` differs from the live copy.** The repository's renderer groups the answers from one email under one heading, shows the scope-request note an answer addresses (`answers_note`) beside it, and escapes vendor text; the live script on SharePoint does none of these. The container renders the handoff PDF with the repository's copy. At cutover the live script is replaced by the repository's, in the same step as the engine (item 1.1 and the `Change Order Step 2` scripts) | `phb-co-engine` → `Change Order Step 2/render_qa_pdf.py` (its docstring dates the change); `docs/phase-12-part-d-verification.md` → *D4* |
| 1.13 | **Sign an intake by the workbook's content, not the whole file's bytes, in the laptop's engine and in the cloud engine. Decided by the owner 2026-12-02.** Today `_file_sig` is the SHA-1 of the whole Inbox workbook, stored as `extra.intake_sig`. In `ingest_pending` a new value means a resubmission: an incomplete CO is scrubbed again and Intake 2 drafts a PM resend, and a complete CO is logged as a duplicate. SharePoint changes those bytes with nobody saving the file: the first time it serves a workbook whose embedded column schema is older than the library's, it swaps in the current schema and the file grows. **The reason, observed on 2026-12-01:** the shadow reader's first download rewrote the test CO ZZ FLOW2 PR-03's workbook this way. At 12:07 ET the laptop scrubbed the CO again (attempt 04), and Intake 2 drafted a duplicate PM resend, which was never sent. The cloud engine reads every workbook through Graph, so after a change to the library's columns every incomplete CO would do the same on its next run (inferred). **The change:** sign what the engine reads. Either the workbook's parts, decompressed and by name, without the parts SharePoint writes (the observed rewrite touched only `customXml/` and added `[trash]/`), or the cell values. **The change must handle two things.** (a) Every in-flight CO's state holds a whole-file SHA-1. Compared with a signature of a new form, every incomplete CO would look resubmitted on the first run: this incident on every CO at once. Store the new signature under a new key, with the grace the engine already gives a missing `intake_sig` (record it without re-queueing), and test an in-flight CO across the switch. (b) Today a PM who sends back an unchanged form gets a new attempt; under a content signature it would be skipped as the same submission. Decide which is wanted. **Done when** a test replays a stale-schema rewrite of an Inbox workbook and finds no resubmission, on the deployed image and in the laptop's copy. Until the laptop's copy is changed, the laptop stays exposed to any change of the library's columns, and so does a rollback to it (4.2). **Decided by the owner 2026-12-10: this item does not gate cutover.** The failure is a duplicate PM-resend draft that nobody sends, in a rare case; the runbook already carries the symptom; and the change is the successor's first engine task (`HANDOVER.md` § 10). On cutover day it is built in neither repository: `_file_sig` is still the SHA-1 of the whole file, on the engine's `main` and on its HOLD branch (read 2026-12-10) | `docs/phase-12-part-e-verification.md` → *Day one*, the 2026-12-01 entry and the decision of 2026-12-02; `runbook.md` → *the laptop scrubbed an incomplete CO again although nobody resubmitted it*; `phb-co-engine` → `run_workflow.py` → `_file_sig`, `ingest_pending` |
| 1.14 | **The classifier's tracker read is a download.** The cloud classifier (`--trackers graph`, `GraphWorkbookTrackers`) downloads each live tracker as the engine app (`GET /content`) and reads its tables in memory with `tables_from_xlsx`, writing nothing and opening no workbook session. Until 2026-11-30 it read through the Graph workbook API; that day the API refused the shadow's reader app on its first call (`403 AccessDenied`, *Could not obtain a WAC access token*), and the owner switched every tracker read to a download and reworded prohibition 4. It is the request the shadow reader makes at every snapshot of the window, and `tests/test_cutover.py` holds the two to each other; it has never run as the engine app against the live workbooks, so the first cloud classifier run is its first real call | `docs/phase-12-part-e-plan.md` § 2c step 3 (decision, 2026-11-30); `CLAUDE.md` prohibition 4; `docs/02-existing-co-system.md` → *Excel rules*; `phb-co-engine` → `co_classifier/tracker.py` |

---

## 2 · Prompts and authority

| # | Item | Source |
|---|---|---|
| 2.1 | **Prompts move to the repository as source of truth only at cutover**, and the SharePoint copies are re-labelled as mirrors **the same day**. Until then SharePoint is authoritative and the repo copy is the mirror. Two authoritative copies is the defect this project exists to prevent | `docs/06-roadmap.md` → *Phase 12*; `docs/05-database-and-sources.md` → *AI prompts* row; `docs/PHASE-12.md` → *Part D* |
| 2.2 | The two scheduled-task prompts recorded verbatim in the SharePoint `CO Process Handoff` corpus (`09 Scheduled Task Prompts VERBATIM`) are what the cloud schedule must reproduce; the crons were checked against them in Phase 11 | `HANDOVER.md` § 6 (the paragraph before *Moving the AI layer off the laptop*); `docs/05-database-and-sources.md` |
| 2.3 | **Update the authoritative live spec and the live classifier prompt with the internal-sender rule at cutover**: in `CO_Response_Agent_SKILL.md` § 1 and in the scheduled-task prompt, a `@phb1899.com` sender in a vendor thread is never a vendor reply, forwarded or quoted vendor content goes to review, PM completeness replies are unchanged. Until cutover SharePoint stays authoritative, the repo mirror stays a mirror, and the laptop keeps using the model for these | `docs/phase-12-part-e-equivalence.md` → *Named divergences*; item 2.1 |
| 2.4 | **Update the authoritative live spec with the two Q&A decisions of 2026-10-29 at cutover**: § 3.1 says one Q&A entry per commitment (not per email) and that the handoff PDF groups the entries from one email; § 3.1 and § 4.0 describe `answers_note`, the scope-request note an answer addresses, carried as a field in `qa_log.json` and shown on the PDF. Until cutover SharePoint stays authoritative and the laptop keeps logging one entry per email | `docs/phase-12-part-e-equivalence.md` → *Named divergences* 2; item 2.1 |

---

## 3 · Scheduling and the laptop tasks

| # | Item | Source |
|---|---|---|
| 3.1 | **The Phase 13 job is repointed from the copy to live at cutover; the schedule itself does not change.** See the flag below: the repoint is not a configuration change alone | `docs/PHASE-13.md` → *Where this sits in the sequence* |
| 3.2 | **After cutover, pausing the schedule stops the pipeline.** Before it, pausing the shadow is free. The runbook entry Phase 13 writes must say both | `docs/PHASE-13.md` → *Part C — Operations* |
| 3.3 | **The laptop's two scheduled tasks keep running throughout Phases 12 and 13** and are retired only in Phase 14, after the centralized version has run correctly for a sustained period | `docs/PHASE-13.md` → *Out of scope*; `docs/06-roadmap.md` → *Phase 14* |
| 3.4 | **Never run both against the live folders at once.** The lock file and duplicate detection make double-running actively dangerous, not merely redundant. Cutover is a switch, not an overlap | `docs/PHASE-12.md` → *The prime directive*; `docs/06-roadmap.md` → *Phase 12*; `HANDOVER.md` → *Moving the AI layer off the laptop* |
| 3.5 | The DST decision for the schedule and its reasoning, recorded in Phase 13's runbook entries, carries over unchanged | `docs/PHASE-13.md` → *Part C — Operations* |

---

## 4 · Rollback

| # | Item | Source |
|---|---|---|
| 4.1 | **Keep the laptop path documented as rollback for at least a month after cutover.** Retire it only after that. The procedure is written for someone with no background — `runbook.md` → *Rolling the change-order engine back to the laptop*: who owns it (whoever currently owns the platform; Jim Schwarz is the person to ask if nobody does), what to have before starting and who to ask for each thing, the steps with what each should show, how to tell it worked, what to do when a step fails — and `HANDOVER.md` links to it | `docs/06-roadmap.md` → *Phase 14*; `HANDOVER.md` → *Moving the AI layer off the laptop*; `runbook.md` → *Rolling the change-order engine back to the laptop* |
| 4.2 | Rollback is the laptop's engine with the laptop's rules: the old intake rule (1.1), the dormant Bid Tracker write and its mitigation (1.3), the local-time `Z` stamps (1.4), and the whole-file intake signature (1.13) unless the laptop's copy was changed with the cloud's. Rolling back re-opens each of those; the month is for deciding not to | items 1.1, 1.3, 1.4, 1.13 above |

---

## 5 · After cutover: production hardening

| # | Item | Source |
|---|---|---|
| 5.1 | Audit logs, error monitoring, security and permission review, backups, failed-job alerts, email action logging, AI execution logs, release process, recovery procedures — the roadmap's list for this phase, after the switch | `docs/06-roadmap.md` → *Phase 14* |
| 5.2 | **Done (corrected 2026-12-10; this row said *not yet turned on*).** The nightly database backup has been on since 2026-11-23 behind `enableDbBackup`. Its first thirteen executions failed and nobody was told; the first dump was written on 2026-12-04, and the platform's own *backup missing* email was added on 2026-12-09 | `runbook.md` → *Nightly database backup*, *The nightly backup failed*, *You received a backup missing email*; `CLAUDE.md` → the backup entries of 2026-10-21 and 2026-11-23 |

---

## 6 · Open decisions that do not block cutover

| # | Item | Source |
|---|---|---|
| 6.1 | **DECIDED 2026-11-02: the `PnP.Powershell` certificate on the `phb-co-engine` app registration STAYS.** A second way to be the engine app, private key on an IT workstation, valid to 2029-10-19; production authenticates through the managed identity only and never presents it. Kept by the owner's decision as an accepted exposure; nothing is asked of Vitis. The runbook section keeps the facts and the conditions that would reopen it | `runbook.md` → *Decision — the `PnP.Powershell` certificate on `phb-co-engine` stays*; `docs/phase-12-part-c-verification.md` → *Step 7: the engine app's credential and its site grant, proven as the app* |
| 6.2 | The engine's `/me/` Graph mail calls in Intake 1, 6 and 7 resolve to whoever owns the flow connection; correct today, silently repoints on a connection swap. Parked by decision 2026-08-04, to be done before any swap, not after — a flow item, not an engine one, listed here because a cutover that also swaps connections would trip it | `phb-co-engine` → `specs/power-automate/FLOW_FACTS_VERIFIED_2026-08-04.md` § 1 |

---

## 7 · Closed before cutover — do not redo

| Item | Closed | Record |
|---|---|---|
| The two-store comparison: `GraphFileStore` and `LocalFileStore` equivalent on all eight fixture COs | 2026-10-28, fifth run | `docs/phase-12-part-c-verification.md` |
| The flow-trigger check: the sentinel flows' trigger fires on items the engine's identity creates through Graph, both write shapes, final names | 2026-10-28, two samples | `docs/phase-12-part-c-verification.md` → *Before cutover: the flow-trigger decision* |
| The intake-selection rule: decided, implemented in the repository, no current outcome changed | 2026-10-28 | `docs/phase-12-part-c-verification.md` → *Before cutover: the intake-selection rule*; item 1.1 is what remains of it |
| The site grant: `Sites.Selected`, Write on the AI Sandbox site, proven as the app | 2026-10-21 | `docs/phase-12-part-c-verification.md` → *Step 7: the engine app's credential and its site grant, proven as the app* |
| Change Orders has its own Anthropic key, wired through Key Vault and parked for Part D | 2026-10-16 | `CLAUDE.md` → *Change Orders has its own Anthropic key* |

---

## 8 · Cutover prep status (2026-11-02)

Built on two draft pull requests, each titled `[HOLD until Part E passes]`
and not to be merged until the shadow window passes: `phb-co-engine`
`feat/cutover-prep-HOLD` (stacked on the image fix `fix/image-carries-job-scripts`,
which is **not** on hold and should merge now, because the shadow jobs
cannot start without it) and `phb-platform` `feat/cutover-prep-HOLD`
(stacked on `chore/cutover-prep-findings`, likewise not on hold; both of those merged on 2026-11-02). What
each item needed, and where it stands (a row corrected since carries its
date):

| # | Prep done | On the day, or still open |
|---|---|---|
| 0.1 | Done 2026-10-29 | — |
| 0.2 | Phase 13 Part A exists as the shadow's three scheduled jobs. **Parts B and C are built and deployed (corrected 2026-12-10; this row said *not built*).** The alerts merged on 2026-12-09 and were deployed on 2026-12-10: one action group, a failure rule for every job, a silence rule for every scheduled job, and the runbook entries under *Alerts (Phase 13 Part B)*. The two live jobs have their own failure and silence rules in the template (the `alertCoLive*` parameters; their hours are not back-tested) | Nothing is re-targeted on the day: the cutover deployment creates the four rules with the two jobs (what-if, 2026-12-10). Whether the two acceptance tests have been run is `docs/phase-13-verification.md`'s to say. The shadow jobs' five rules are deleted by hand with their jobs (§ 9 step 9) |
| 0.3, 0.4 | Nothing to build; the window and its record | The window; Request 6 is the gate |
| 0.5 | **Answered** (the row above) | The one-minute grep of the eleven `definition.json` files |
| 0.6 | Decided | — |
| 1.1 | In the repository since 2026-10-28; `tests/test_intake_selection.py` runs in the image's suite and the HOLD engine branch changes nothing here | Run the suite inside the cutover image; read the first cloud run's state file for the intake it named |
| 1.2 | **Done, on the engine HOLD branch.** `GraphFileStore` no longer refuses the live folder by name, at construction or at any call; the root jail is its only fence. What still refuses the live tree is listed in the comment above `LIVE_LIBRARY_FOLDER`: the shadow package refuses a copy root inside it on both stores (now on any path segment), the Part D classify job's script refuses a root without `scratch`, the local classifier entry point refuses a local root inside the synced library, and the reader addresses nothing else. `tests/test_cutover.py` (8 tests, required by `ci_suites.py`) holds the new shape, the real engine pointed where the laptop points runs past the old fence and stops only at a dead proxy, and both mutations (the refusal put back; the shadow's removed) fail by name | Merge the branch; build the image from merged `main`; prove it with `docker run --rm <image>` and the suite inside it |
| 1.3 | The code is gone from the repository lineage; `tests/test_no_bid_tracker_write.py` runs in the image; the deploy guards now assert the Bicep never sets `CO_BID_TRACKER_PATH` on any job | Confirm no `Bid Tracker.xlsx` sits in `Change Order Intake` (a read, as the reader app). The laptop's knowledge-base doc becomes moot when the laptop retires |
| 1.4 | Answered by 0.5: harmless to the flows. No code change at cutover, on purpose; the `Z` correction is its own later change | Read the first cloud run's `scrub_result.json` and state file: the stamps are UTC, four or five hours later than the laptop's for the same instant, and the differ's classes name it |
| 1.5 | Nothing to change unless the window shows a miss. The one call site is `write_vendor_drafts_json` → `FS.write_text_via_tmp(...)`; the cure would be the plain `write_text(..., allow_sentinel=SENTINEL_VENDOR_DRAFTS)` that `scrub_result.json` already uses | Decide from the window's reports |
| 1.6 | **Decided 2026-11-02: the lock stays as it is** — a lock file through the store, best-effort, failing open — and the schedule is the guard (one job, `parallelism: 1`, a timeout shorter than the interval, no retry), not the lock. The mechanism works unchanged through Graph (`create_exclusive`, exercised in Part C). Changing it would be engine surgery for a property the scheduler already provides | One read before the flag goes on: the live root's `.run_workflow.lock`. Absent, released or older than 30 minutes is fine (the first cloud run reclaims it); a fresh one from a laptop run still in flight makes the first cloud run exit without changes, which is correct, and the next schedule picks up |
| 1.7 | **Premise corrected** (the row above): no PDF is rendered by the intake engine on either side, so no comparison re-run is owed. **Decided 2026-11-02: build without LibreOffice** — `INCLUDE_LIBREOFFICE=false`, as every image so far has been: smaller, faster to pull, and the function it would serve has no caller. The alternative, the Dockerfile's default `true`, would carry `libreoffice-calc` and fonts for dead code. Deleting `render_xlsx_to_pdf` and the Dockerfile's LibreOffice stanza is a later cleanup of its own, not part of cutover | Build with `--build-arg INCLUDE_LIBREOFFICE=false`; `runbook.md` → *Cutover* carries the command |
| 1.8 | Unchanged; every store error carries Graph's code and request id | If the `400` recurs in the window's intake replays, it is a finding to understand before the day |
| 1.9, 1.10 | Nothing to build: the window's intake replays run the engine through the Graph store on a tree of the live depth, and each report carries the per-CO time | Carry the numbers from the window's record into this file at close |
| 1.11 | In code since Part D; the spec edit is 2.3 | — |
| 1.12 | The repository's renderer rides in the image and is what the container runs. **Whether the SharePoint copy is replaced on the day is disagreement 7 below**, for the owner | Per the decision |
| 1.13 | **Not built, in either repository** (read 2026-12-10). **Decided by the owner 2026-12-10: it does not gate cutover** — the failure is an unsent duplicate draft in a rare case, and the runbook carries the symptom (*the laptop scrubbed an incomplete CO again although nobody resubmitted it*; the cloud engine doing the same would look the same, which is inferred) | After cutover: the successor's first engine task (`HANDOVER.md` § 10). Until it is built, a second attempt on an incomplete CO that no PM resubmitted is this, and the second resend draft is deleted unsent |
| 1.14 | **Done, on the engine HOLD branch** (2026-11-30): `GraphWorkbookTrackers` downloads and parses; `tests/test_cutover.py` holds its requests to the shadow reader's and a refused download to `NullTrackers` with its reason. The shadow reader made the same change on `main` (`phb-co-engine` #22), so the window's snapshots are this read, measured | On the first cloud classifier run (§ 9 step 6): the log has no `### TRACKER UNREADABLE` line and `run_summary.md` no *Bid Tracker not readable*. If either appears, every vendor reply that run went to a person - said, not silent - and the reason on the line is the finding |
| 2.1 | The merge of the engine HOLD branch is the moment the repository becomes authoritative | Re-label the SharePoint spec and prompts as mirrors the same day; apply the 2.3 and 2.4 text to the SharePoint spec the same day (the mirror in the image otherwise reports drift) |
| 2.2 | The two production jobs' crons default to the verified crons, in UTC for Eastern standard time, the classifier an hour after the intake; the deploy guards hold both and the hour gap | — |
| 2.3 | **Drafted**: the spec mirror gains § 1.5 *Internal senders* (engine HOLD branch), placed after § 1.4's rule so the sections the classify prompt quotes verbatim are byte-for-byte unchanged and no prompt version moves; the scheduled-task prompt's edit is `docs/phase-14-spec-and-prompt-edits.md` § 2 | Apply both to SharePoint and to the Cowork task on the day — see disagreement 8 on whether the task's edit is wanted at all |
| 2.4 | **Drafted**: § 3.1.1 *Entry granularity, and the note an answer addresses* and the § 4.0 `qa_log.json` row (engine HOLD branch), placed before § 3.2 so § 3.1's extract is unchanged; `tests/test_cutover.py` and `test_classifier_prompts.py` hold the placement | Apply to SharePoint on the day |
| 3.1 | **The repoint exists**: two scheduled jobs in `infra/main.bicep` behind `enableCoLive` (off, every live value blank), `<baseName>-co-intake-scrub` and `<baseName>-co-resp-classifier` (shortened on 2026-12-09: the laptop task's name is 35 characters with the production `baseName` and Azure allows 32), from the one `coEngineImage`, running `infra/co-intake-job.sh` and `infra/co-classifier-job.sh`; the live root and the two tracker paths are parameters filled on the day and spelled nowhere in code; the deploy guards hold all of it, in the source and in the compiled ARM | Fill `coLiveRoot`, `coLiveBidTrackerPath`, `coLiveMasterPath`, set `enableCoLive` true and `enableCoShadow` false, deploy with the routine command. `enableCoShadow` false stops the template managing the shadow jobs and removes none of them (corrected 2026-12-10): § 9 step 9 deletes them |
| 3.2 | `runbook.md` → *Cutover: turning the live engine on* says both: pausing the shadow is free; pausing after cutover stops the pipeline | — |
| 3.3, 3.4 | § 9 is the order that makes it a switch and not an overlap | On the day, in that order |
| 3.5 | The live crons are written for Eastern standard time, as the shadow's are; the March 2027 change is a commit that says so | Phase 13 Part C's entry, when written, carries the same decision |
| 4.1, 4.2 | **The rollback is written for someone with no background**: `runbook.md` → *Rolling the change-order engine back to the laptop* (the words it uses, what to have before starting and who to ask, numbered steps each with what it should show, how to tell it worked, what to do when a step fails), linked from `HANDOVER.md`. It belongs to whoever currently owns the platform; Jim Schwarz is the person to ask if nobody does. Decided 2026-11-02: no individual is named | — |
| 5.1 | After the switch, per the roadmap | — |
| 5.2 | On since 2026-11-23, first dump 2026-12-04 (corrected 2026-12-10); not part of cutover | — |
| 6.1 | Decided | — |
| 6.2 | A flow item, unchanged; cutover swaps no connection | — |

**What this prep did not read, by instruction:** the live tree. The laptop's
engine (`CO Managment Process/AI Files/CO Intake Engine/run_workflow.py`)
and the eleven flow exports both live inside it, so item 2 of the prep
(the engine comparison) is `f8645b7` — verified byte-identical to the
laptop's copy on 2026-09-10 — against the repository, and the in-place
edits the operator may have made since are confirmed on the day, which is
what the diff section already asks. The comparison by function, over 58
commits and 945 changed lines in `run_workflow.py` and 107 in `co_state.py`:
every hunk is the Part B store extraction (filesystem calls behind `FS.*`,
CSV and JSON writes assembled in memory, the lock through `create_exclusive`,
staging through the store's scratch area) **except** the three this file
already names — the intake rule (1.1: `_intake_name_time`,
`_intakes_newest_first`, `_find_intake_json`), the Bid Tracker write (1.3:
`BID_TRACKER_PATH_HOST`, `_resolve_bid_tracker_path`,
`seed_response_bid_tracker` and their call in `place_artifacts`, removed) and
graph mode itself (`main`: `--store`, `--drive-id`, `--graph-auth`,
`--sharepoint-root` required in graph mode, `--stage-dir`). The timezone
value (1.4) is a runtime difference, not a code one. Nothing else in the
diff changes what the engine writes, which is what the Part B differential
measured (eight of eight) and the window's intake replays measure again on
live inputs.

## 9 · Order of operations on the day

Each step's source is the item it serves. Cutover is a switch, not an
overlap (3.4): nothing after step 4 starts until step 4 is done.
**Corrected on 2026-12-10**, the day before the planned cutover, against a
read-only what-if of the cutover deployment and the resource group as it
stood that day. What the correction changed is listed after the steps.

1. **Preconditions, all true**: the window is written up and the owner has
   said it is done (0.3) — on `main`, the record's *Path coverage at close*
   is filled in; no STOP ever (0.4); the grep in 0.5 found no file; the two
   pull requests still open are merged in order — `phb-co-engine`
   `feat/cutover-prep-HOLD`, then `phb-platform` `feat/cutover-prep-HOLD`
   (the two they were stacked on, `fix/image-carries-job-scripts` and
   `chore/cutover-prep-findings`, merged on 2026-11-02). Both are drafts:
   mark each ready first. Merging the platform one starts the Deploy
   workflow, which takes about fifteen minutes and moves the images of the
   web app, the Cost Intelligence worker and both Reports jobs: wait until
   it has finished before step 5 reads the running images. The image is
   built from merged `main` without LibreOffice (1.7, decided) and tagged
   for the day (`runbook.md` → *Cutover*), and `docker run --rm <image>`
   prints `phb-co-engine image OK`; the suite runs inside the image
   (`tests/ci_suites.py`, or at least `tests/test_cutover.py` and
   `tests/test_intake_selection.py`) and passes (1.1, 1.2). Nothing in this
   step touches the live tree, so all of it can be done before step 2.
2. **The laptop's last runs land**: the last intake and classifier pair
   before the switch both write their report and summary (3.3). Read them.
   For a morning cutover that pair is the 07:00 intake and the 08:00
   classifier (America/New_York), and step 3 is done before the 12:00
   intake; for an afternoon one it is the 12:00 and the 13:00.
3. **Disable the laptop's two scheduled tasks** in the Cowork app — disable,
   not delete; they are the rollback (4.1). Confirm the third, duplicate
   definition (`co-response-side-clasification`) carries no schedule.
4. **Read the live root once**, in the OneDrive-synced folder on the owner's
   machine or in SharePoint in a browser: no fresh `.run_workflow.lock`
   (1.6); no `Bid Tracker.xlsx` in `Change Order Intake` (1.3); nothing in
   `1 - New Requests` mid-ingest. Not as the reader app: it signs in only
   as the platform's identity, from inside Azure, and nobody can be it from
   a laptop.
5. **The parameters file**: `enableCoLive` true, `coLiveRoot`,
   `coLiveBidTrackerPath`, `coLiveMasterPath` filled, `coEngineImage` the
   day's tag, `enableCoShadow` false. **`enableCoShadow` false removes
   nothing**: a template deployment is incremental, so the three shadow
   jobs and their alert rules stay exactly as they are, still running,
   until step 9 deletes them; false only stops this deployment and later
   ones from updating them. The copy stays for the rollback month. The
   images of the web app, the Cost Intelligence worker, the Reports worker
   and the Knowledge Base worker are read from the running resources and
   passed on the command line, as on every deployment (`infra/README.md` →
   *Deploy*). Run what-if first. On 2026-12-10 it showed the two jobs and,
   with `enableAlerts` true, four alert rules created (`PHB job failed -`
   and `PHB job silent -` for each job), the shadow jobs and their rules
   *Ignore*, no Delete line and no scale change under the app. It also
   showed the collector check job's cron going from the parked `0 0 1 1 *`
   to `*/30 * * * *`, because the alerts' first deployment parked it on the
   command line only: if the alert tests are not finished (`runbook.md` →
   *Testing the alerts*), pass `basCollectorCheckCron="0 0 1 1 *"` on this
   command line too. Deploy with the routine command; read the two job
   names back from the outputs (3.1).
6. **First cloud runs, by hand, before the schedule fires**: start the
   intake job, read its log — `FileStore : graph`, the root, **`LIVE
   TREE`**, the run report under `run_reports`, the state file naming the
   newest intake by name (1.1), the UTC stamps (1.4) — then the classifier
   job the same way (`run_summary.md` in the spec's locked format; the
   trackers downloaded and read, no `### TRACKER UNREADABLE` line (1.14)).
   `runbook.md` → *Cutover* has the commands, in a form that needs no CLI
   extension. With the alerts on, each new job's silence rule emails once
   if one of its fifteen-minute checks falls between the job's creation and
   its first completed run, inside the rule's hours (intake 13 to 22 UTC,
   classifier 14 to 23 UTC): expected, not a failure. Then leave the
   schedule to it; after a morning cutover the first unattended run is the
   17:00 UTC intake the same day.
7. **SharePoint, the same day**: apply the 2.3 and 2.4 text to the live
   spec; re-label the spec and the prompts as mirrors (2.1); the engine
   copies per disagreement 7.
8. **Record the day** in § 10 of this file: each item of § 1 as confirmed,
   with what was read. (This step said § 7 until the day. § 7 is the list of
   what was closed before cutover, so the day has a section of its own.)
9. **Once the cutover has settled, delete the shadow by hand.** Settled
   means the first scheduled cloud runs have landed and been read, and the
   owner says so. Turning `enableCoShadow` off did not remove anything
   (step 5), and until this is done the shadow feed keeps running every
   hour against the copy, on the change-order model key. Five jobs: the
   three shadow jobs (`<baseName>-co-shadow-feed`, `-co-shadow-collect`,
   `-co-classify`) and the two by-hand leftovers of 2026-11-30
   (`-co-readerprobe`, `-co-trackerread`). Five alert rules: `PHB job
   failed -` for the feed, the collector and the classify job, and `PHB job
   silent -` for the feed and the collector. Jobs first, then their rules:
   `runbook.md` → *After cutover: deleting the shadow jobs and their rules*
   has the commands and what each should show. The copy is not deleted in
   this step.
10. **The rollback month** (4.1, 4.2): the laptop stays as it is, tasks
    disabled, nothing deleted; rollback is `runbook.md` → *Rolling the
    change-order engine back to the laptop*, written for someone with no
    background. The copy is deleted on **2027-01-15**, the date its own
    README carries, and the deletion is recorded in
    `docs/phase-12-part-e-verification.md`. (Plan § 6 and the README both
    call that "thirty days after cutover", which a cutover on 2026-12-11
    would make 2027-01-10; the owner settled it on the README's date on
    2026-12-10.)

**What the correction of 2026-12-10 changed**, for anyone holding an older
copy of this section. Step 1 named four pull requests; two were long
merged. Step 2 named only the afternoon pair of laptop runs. Step 4 said to
read the live root as the reader app, which cannot be done from a laptop.
Step 5 said the shadow's three jobs go when `enableCoShadow` is false; they
do not, and step 9 is new because of it. Step 5 named one image where the
routine command reads four, and did not know about the parked collector
check. Step 6 did not mention the silence rules' first email. The copy's
deletion date was "thirty days after this day". The rollback had the same
mistake as step 5 — it told its reader to wait for the two jobs to
disappear after a deployment, which never happens — and `runbook.md` →
*Rolling the change-order engine back to the laptop* was rewritten the same
day: the jobs are deleted by hand.

## 10 · The day: Friday 2026-12-11

**Cutover happened.** The laptop's two tasks were disabled at 11:14 ET and
the two production jobs were created at 11:34 ET. The intake engine ran on
the live tree at its first attempt. The classifier stopped at startup on its
first run, having written nothing, and ran clean 49 minutes later from a
corrected image. **No new change order and no new vendor reply reached
either job during the day**, so every check that needs one is still open;
the list is at the end of this section.

Times are UTC; ET is UTC-5. *The owner's word* marks what the owner
reported and this record did not read for itself. Everything else was read
on the day: executions and logs from Azure, and names, sizes and times of
files from the OneDrive-synced copy of the live tree on the owner's machine.
Nothing was written to the live tree from that machine. **The record was
written after the 18:00 run and holds nothing later.**

### What happened, in order

| UTC | What | Read from |
|---|---|---|
| 13:14 | The laptop's last runs landed: `Workflow_Run_Report_2026-12-11_0814.md` (the laptop names a report in its local time) and `run_summary.md` | The synced tree |
| 13:35 | The Part E close merged, `phb-platform` #177 | GitHub |
| 13:56 | `phb-co-engine` #20 merged, `d7db21c` | GitHub |
| 13:57 | `phb-platform` #107 merged, `01dbf9d` | GitHub |
| 14:17 | Image `phb-co-engine:cutover-20261211` pushed (digest `sha256:8077a678…`), built by the owner. Its in-image checks were the owner's; this record did not see them | The registry |
| 16:14 | Both laptop tasks disabled (11:14 ET) | The owner's word |
| 16:15 | § 9 step 4. The lock file in the live root was marked released by the laptop's 08:14 run; no `Bid Tracker.xlsx` under `Change Order Intake`; nothing mid-ingest in `1 - New Requests` | The synced tree |
| 16:26 | The Deploy workflow started by the merge of #178 (16:12) finished. The four running images were read after it | GitHub, Azure |
| 16:27 | What-if of the cutover deployment, with `basCollectorCheckCron="0 0 1 1 *"` on the command line: six resources to create (the two jobs, and `PHB job failed -` and `PHB job silent -` for each), no Delete, no scale change under the app, the collector check job's schedule unchanged. Shown to the owner before the deployment | `az deployment group what-if` |
| 16:34 | Deployment `cutover-20261211` Succeeded (11:34 ET); both job names returned | The owner's word; both jobs read back |
| 16:35 to 16:37 | First intake run, started by hand: `phbplat-prod-co-intake-scrub-jstefds`, Succeeded | Executions, log |
| 16:38 | First classifier run, started by hand: `phbplat-prod-co-resp-classifier-vk5z8jb`, **Failed** at startup | Executions, log |
| 16:57 | `phb-co-engine` #29 merged, `0bdc59b`: the fix | GitHub |
| 17:00 to 17:02 | First scheduled intake run, alone: `phbplat-prod-co-intake-scrub-29950140`, Succeeded, still on the first image | Executions, log |
| 17:04 | What-if of the second deployment, the parked cron on the command line again: nothing to create or delete; the image on the two live jobs is the only change | `az deployment group what-if` |
| 17:26 | Deployment `cutover-20261211b` Succeeded (12:26 ET) | The owner's word; the image on the next execution |
| 17:26 to 17:28 | Classifier run, started by hand, on `cutover-20261211b`: `phbplat-prod-co-resp-classifier-4diud82`, Succeeded | Executions, log |
| 18:00 to 18:01 | First scheduled classifier run, alone, on `cutover-20261211b`: `phbplat-prod-co-resp-classifier-29950200`, Succeeded. The same four items skipped as already holding a result, `nothing to process`, `### CLASSIFY EXIT 0`, no `### TRACKER UNREADABLE` line | Executions, log |

### The first intake run

The log read, in order: `### LIVE ROOT: /CO Managment Process`, **`LIVE
TREE: this run is the production engine on the real change-order folders`**,
`root='CO Managment Process'`, `FileStore : graph … auth=federated`, `Live
folder:`, `Report dir :`, `Transfer detect:`, then

```
  - Swept 28 stale staging file(s) from Inbox/_parse/ (PA's own delete had not cleared them): […]
  - Tracking.xlsx regenerated from state/ (5 active CO(s)).
  - WARN: reclaiming stale run lock (released at 2026-12-11T08:14:30, released by prior run).
Processed: 0   Skipped: 5   Failed: 0
Report: /CO Managment Process/AI Files/CO Intake Engine/run_reports/Workflow_Run_Report_2026-12-11_1637.md
### INTAKE EXIT 0
```

The report is in the live tree (1,750 bytes, 16:37:27). The scheduled run at
17:00 read the same way without the sweep and the lock line, and wrote
`Workflow_Run_Report_2026-12-11_1701.md` (388 bytes).

**Three things the cloud engine did on its first run that the laptop never
did.** None is a defect; each is something a person who knew the laptop's
tree will notice.

- **It emptied `1 - New Requests/_parse`.** Twenty-eight staging workbooks
  that the flow's own delete had left behind were removed. The engine has
  always tried to sweep them: the laptop's last report lists the same files
  under *Could not remove stale Inbox/_parse/ file(s)*. Through Graph the
  delete works. Only the `_movetest` folder is left there.
- **It removed the lock file.** The laptop could not delete it either (its
  last report: *host blocked delete; overwrote lock contents*) and left
  `.run_workflow.lock` in the live root marked released. After the cloud run
  there is no lock file there at all (read 17:36).
- **It dates a run report in UTC**, in its name and in its heading.
  `…_1637.md` is the run that ended at 11:37 ET; the laptop's last report,
  `…_0814.md`, is in local time. Anyone looking for "the noon run" in
  `run_reports` now looks for `_17…`.

Both cloud reports list the same five change orders as the laptop's last
one, all skipped as already scrubbed, and nothing else.

### The classifier's failed first run, and the fix

The first run stopped 38 seconds after it started:

```
co_filestore.ForbiddenPath: 'CO Managment Process/Change Order Intake/state' is outside
this store's root 'CO Managment Process/Change Order Step 2'. The store addresses nothing
outside the folder it was given.
### CLASSIFY EXIT 1
```

**Cause.** `infra/co-classifier-job.sh` roots the classifier's store on
`<root>/Change Order Step 2` and passes `--intake-state <root>/Change Order
Intake/state`, which the classifier reads for the list of change orders
waiting on a PM. That folder is beside the store's root, not inside it, and
the root is the store's fence. The pass ended while it was being set up,
before any item was read.

**Why the shadow window did not find it.** The shadow's batch reads a
snapshot of the intake state that sits inside its own root. The production
job script is the first caller to ask a Step 2 store for the live state
folder, and it ran nowhere before this day. The window proved the classifier
and the store; it never ran this script against this layout.

**What the failed run did.** It wrote nothing: `run_summary.md` still
carried the laptop's 13:14 time afterwards, and no other file in the live
tree changed. Both trackers had been downloaded before it stopped, with no
`### TRACKER UNREADABLE` line. `PHB job failed -
phbplat-prod-co-resp-classifier` fired in Azure at 16:40, about ninety
seconds after the execution ended.

**The fix**, `phb-co-engine` #29: with `--store graph` the intake state
folder gets a second store, rooted on exactly that folder, handed to the
classifier behind a view with three read methods and no other. The
classifier's own store is not widened: it still addresses nothing outside
Step 2. The job script is unchanged. Two tests in `tests/test_cutover.py`
hold it, one of which runs the CLI on the arguments read out of the job
script itself; put back, the defect fails that test with the production
error word for word. The alternative, rooting the classifier's store on the
whole live tree, was not taken: the store that writes would then reach the
intake folders.

**The second image.** `phb-co-engine:cutover-20261211b`, built from engine
`main` at `0bdc59b` without LibreOffice, registry run `chc5`, digest
`sha256:f85b2c2994c00ba3fe1aba5bcc88adb4f3a41156fe24dea2d5eae8f263a35199`.
Pulled and run the same day: `phb-co-engine image OK`, and the whole suite
inside it, the way CI runs it (the merged checkout mounted read-only at
`/repo`): 35 of 35 suites, all 34 required present. `tests/test_cutover.py`
and `tests/test_intake_selection.py` are among them.

**The run on the second image** read `### STEPS:
bid_leader,classify,qa,match`, the archive sweep's two lines (nothing to
archive), then

```
### RUN SUMMARY
### items: written 0, dry_run 0, skipped_has_result 4, skipped_cancelled 0, left_unwritten 0
nothing to process
### CLASSIFY EXIT 0
```

with no `### TRACKER UNREADABLE` line, and `run_summary.md` rewritten in
`Change Order Step 2` at 17:27:52. The four items it saw are the four
folders that have sat in `_to_classify` since October, each already holding
a result.

### Item 0.5: two hits, accepted with one caveat

The grep was run before the flag went on, over the eleven export ZIPs in
`AI Files/Power Automate Flow Exports/`, read in memory from the synced
tree. The expected answer was no file. It found two:

| Export | Field | Where it appears |
|---|---|---|
| Intake 2 | `scrub_timestamp` | Inside the Parse JSON action's schema, which is a sample `scrub_result.json` pasted in as the schema |
| Intake 3 | `drafted_timestamp` | Inside the Parse JSON action's schema, as `{"type":"string"}` |

In both definitions the name appears in the schema and nowhere else: no
expression reads either field, and the only date function in the two is
Intake 3's own `utcNow()`. A field that is declared and never read does not
care whether its value is the laptop's local time or the container's UTC.
**The owner accepted item 0.5 on that reading, and the deployment went
ahead.**

**The caveat.** All eleven exports are dated **2026-08-04**. They are the
flows as they stood that day, not as they run today, and at least one flow
has been edited since: `CO Response 2` gained a step on 2026-10-21
(`docs/13-needs-review.md` § 7). No edit to Intake 2 or Intake 3 since
August is recorded anywhere this project can read, and nothing here can
read a flow's current definition. **What closes it** is the run history of
Intake 2 and Intake 3 on the first sentinel the cloud engine writes - Intake
2 on its first `scrub_result.json`, Intake 3 on its first
`vendor_drafts.json` - each run Succeeded with its Parse JSON action green.
That history is visible only to the flows' owner, signed in to Power
Automate as `changeorder@`. **Open at the end of the day: the cloud engine
has written no sentinel yet.**

### § 1, item by item

| # | On the day | State |
|---|---|---|
| 1.1 | `tests/test_intake_selection.py` passes inside `cutover-20261211b`. No run processed a change order, so the cloud engine has written no state file: the three in `Change Order Intake/state` are dated 2 October, 1 December and 8 December | **Half open**: the first state file the cloud engine writes names the newest intake by name |
| 1.2 | Both intake logs read `LIVE TREE`, with `root='CO Managment Process'`; the store addressed the live folder. `tests/test_cutover.py` passes in the image | Confirmed |
| 1.3 | No `Bid Tracker.xlsx` under `Change Order Intake` (16:15). The laptop, which carried the write, is off | Confirmed |
| 1.4 | The laptop's half was seen: the lock it released reads `2026-12-11T08:14:30`, local time. The cloud engine has written none of the three fields. One difference this item did not name was seen instead: run reports are named in UTC (above) | **Open**: read the first cloud `scrub_result.json`, `vendor_drafts.json` and state file |
| 1.5 | No sentinel written | **Open**: the first `vendor_drafts.json`, and Intake 3's run on it |
| 1.6 | The first run reclaimed the laptop's released lock and said so; the lock file is gone from the live root afterwards. The three intake and classifier runs that completed did not overlap | Confirmed |
| 1.7 | Both images built with `INCLUDE_LIBREOFFICE=false` | Confirmed |
| 1.8 | No `400` in any of the day's logs. No run created a folder | Not exercised |
| 1.9, 1.10 | With nothing to process and five items skipped, the intake runs took 2 min 36 s and 2 min 10 s from start to end; the classifier, with four items already holding a result, 66 s. No per-CO time yet | **Open**: the first run that processes a change order |
| 1.11 | No item reached the classifier | Not exercised live |
| 1.12 | The SharePoint copy was not replaced, by the decision of 2026-11-02 (disagreement 7): the live `render_qa_pdf.py` still carries its July date. The container renders with its own copy | As decided |
| 1.13 | Not built. Does not gate cutover (the owner, 2026-12-10) | Open: the successor's first engine task |
| 1.14 | The first tracker downloads as the engine app, on the failed run and again on the clean one: no `### TRACKER UNREADABLE` line, nothing in `run_summary.md` about an unreadable tracker | Confirmed |

### The rest of § 9

- **Step 3**: the owner's word for both tasks. Whether the third, duplicate
  definition (`co-response-side-clasification`) carries no schedule was not
  reported to this record.
- **Step 5**: the parameters file holds `enableCoLive` true, the three
  `coLive*` values, `coEngineImage` on the `b` tag and `enableCoShadow`
  false. Two backups of the file from before each edit are on the owner's
  machine, outside the repository.
- **Step 7, SharePoint the same day (2.1, 2.3, 2.4)**: the owner's. Read at
  17:29, the live `CO_Response_Agent_SKILL.md` was last modified on
  2026-08-04, so the spec edits had not been applied by then. The
  classifier's log printed nothing about the mirror.
- **Step 9 is parked** by the owner until the following week. The shadow's
  three jobs, the two by-hand leftovers and their five rules are all still
  there, and the feed still runs every hour against the copy on the
  change-order model key. With the laptop off, what the shadow's collector
  compares against is no longer a laptop's answer (inferred, not read):
  nothing it reports after 16:14 on this day belongs to the Part E record.
- **Step 10**: the laptop is as it was, tasks disabled, nothing deleted.

### The alerts: firing in Azure, and no email seen

**Answered the same evening; the section below is the day as it was read
before the cause was known, and its conclusion is wrong.** The address had
not been verified with Azure, so Azure had sent nothing: no mail was lost
and the mail filter was not involved. It was verified at 20:18:55 UTC, the
forced failure was run at 20:19:37, its alert fired at 20:23:13 and its
email was seen in the mailbox. `docs/phase-13-verification.md` § 8 is the
record; `runbook.md` → *Symptom: an alert receiver reads
`VerificationPending`* is the check that was missing.

Phase 13's rules have been in production since 2026-12-10. On this day they
did what they were written to do, and **no email from them has been seen**.

Read on the day, read-only:

- The action group has one email receiver, enabled, and its address is
  `controlls@phb1899.com` exactly: twenty-one characters, two L's.
- `PHB job silent - phbplat-prod-bas-collector-check` has fired at every
  fifteen-minute evaluation since 18:14 on 2026-12-10. That is the parked
  job never having completed, which is the silence test's own condition.
  The alert's history shows the action group triggered at 18:14, 00:14,
  06:14 and 12:14: once per six-hour mute, as the rule is written.
- No alert processing rule was found that could have suppressed a
  notification.
- The owner has seen no email from Azure Monitor in the mailbox at all (the
  owner's word).
- Entra holds two similar addresses, `controlls@` (display name *Controlls*,
  a licensed user account) and `controls@` (display name *Controls*). The
  action group's is the first, as decided on 2026-11-02.

**So the case is fired and not delivered**, somewhere between Azure Monitor
handing the message over and the mailbox. Nothing readable from the owner's
account says where: not the mailbox, not Azure's delivery log, not an
Exchange message trace. A ticket is open with Vitis Technologies (the
owner's word).

The two new jobs' rules fired as § 9 step 6 said they would, and one fired
for a real failure:

- `PHB job failed - phbplat-prod-co-resp-classifier` at 16:40:26, for the
  failed run that ended at 16:38:55. It is the first time a failure rule
  has fired in Azure on a real `BackoffLimitExceeded`. The alert's history
  shows the action group triggered a second later.
- `PHB job silent - phbplat-prod-co-resp-classifier` from 16:35:32, a
  minute after the job was created with no completed run, inside its hours.
  It repeated at 16:50, 17:05 and 17:20, each inside the six-hour mute,
  and raised nothing after the first completed run at 17:28. The intake
  job's two rules did not fire at all: its first run completed three minutes
  after the job was created.

**The alert tests are not finished, and are not to be read as passed.**
`docs/PHASE-13.md`'s two acceptance boxes stay open:

1. No alert email has arrived. Until one is seen in the mailbox, a rule
   firing in Azure tells nobody anything. *(One arrived that evening.)*
2. The forced failure (`runbook.md` → *Testing the alerts*, step 3) has not
   been run. *(Run that evening; passed, and its box is ticked. The silence
   box is still open: no silence email has been seen.)*
3. The collector check job is still parked on `0 0 1 1 *`. The parked
   schedule was on the command line of both of this day's deployments and
   is not in the parameters file, so **the next template deployment that
   leaves the argument off un-parks the job**. Until the tests are
   finished, every deployment carries `basCollectorCheckCron="0 0 1 1 *"`.
4. *Deployment two* and the write-up in `docs/phase-13-verification.md` § 4
   follow those.

Until then the change-order jobs are watched the way everything was before
Phase 13: a person reads the executions and the run reports.

### Still open

| What | Whose | Closed by |
|---|---|---|
| The 0.5 caveat | The owner, as `changeorder@` | Intake 2's and Intake 3's run history on the first cloud-written sentinel |
| Items 1.1, 1.4, 1.5, 1.9, 1.10 | Whoever reads the first real run | The first change order the cloud engine processes: its state file, its `scrub_result.json` and `vendor_drafts.json`, the time it took |
| Item 1.11, and the classifier on a real vendor reply | The same | The first vendor reply the cloud classifier decides |
| 2.1, 2.3, 2.4: the SharePoint spec and its relabelling | The owner | § 9 step 7 |
| ~~Alert email delivery~~ | Closed 2026-12-11, evening: the address was unverified, not the mail lost. The ticket with Vitis asked for a trace of mail that was never sent; withdrawing it is the owner's | `docs/phase-13-verification.md` § 8 |
| The Phase 13 silence email, and Deployment two | The owner | A `PHB job silent` email seen in the mailbox; then `runbook.md` → *Testing the alerts*, steps 4 and 5 |
| The alert receiver's name, `email-0b` live against `email-0` in the template | Whoever runs the next template deployment | Read `verificationStatus` after it (`runbook.md` → *Symptom: an alert receiver reads `VerificationPending`*) |
| The shadow's five jobs and five rules | The owner, parked until the following week | § 9 step 9 |
| Item 1.13 | The successor | `HANDOVER.md` § 10 |
| The rollback month, and the copy's deletion on 2027-01-15 | Whoever owns the platform | § 9 step 10 |

## Where the documents disagree, or have gone stale

Found while gathering the list. Flagged here; the first two were corrected
in the same change that created this file, the rest are left for their
owners.

1. **Is cutover a repoint or a code change?** `docs/PHASE-13.md` says *"At
   cutover, the same job gets repointed — the schedule itself doesn't
   change."* `docs/phase-12-part-c-verification.md` (*The two guards*), `runbook.md` and
   `co_filestore.py` say the Graph store refuses `CO Managment Process` by
   name at construction and at every call, and that removing that refusal
   is the Phase 14 change. Both are true of different layers, but a reader
   of PHASE-13 alone would expect to change one environment variable. **It
   is a code change, a new image and the repoint, in that order** (items 1.2
   and 3.1). PHASE-13 is not changed here; it should say so when Phase 13 is
   written up.
2. **Stale status lines, corrected 2026-10-28:** `docs/PHASE-12.md`'s Part C
   banner said two decisions were open before Phase 14, and
   `docs/phase-12-part-e-equivalence.md` said the flow-trigger decision
   was deferred and gates Phase 14. Both were true when written and not
   since 2026-10-28.
3. **"Run in parallel" versus "never run both against live."**
   `docs/06-roadmap.md` → *Phase 14* says to retire the laptop only after the
   centralized version *"has run correctly in parallel for a sustained
   period"*; `docs/PHASE-12.md`, the roadmap's own Phase 12 section and
   `HANDOVER.md` say never to run both against the live folders. They agree
   only if "in parallel" means the shadow run against the copy. Read it that
   way; the wording is left as is.
4. **"Byte-identical" versus "equivalent."** `docs/PHASE-12.md`'s Part C
   checklist box says byte-identical; the bar that was actually set and met
   is byte-identical once time-derived bytes are normalized, with Office
   files compared by structure. The box's tick text already says so; the
   heading wording is left.
5. **Line numbers in the inventory** refer to the pre-removal engine
   (`f8645b7`), which is what the laptop runs; the repository's line numbers
   have moved. Not a disagreement, but a trap for anyone diffing on the day:
   diff by function name, not by line.
6. **"Weeks" versus a floor of five laptop weekdays (2026-11-30).** The
   owner cut the shadow window's floor to five laptop weekdays — one
   calendar week — on 2026-11-30 (`docs/phase-12-part-e-plan.md` § 14a).
   Several documents still describe Part E in weeks: `docs/06-roadmap.md`
   → *Phase 12* (*"for weeks before cutover"*), `docs/PHASE-12.md` (*"why
   Part E is measured in weeks"*), `docs/PHASE-13.md`'s sequence (*"weeks
   of shadow running"*), `HANDOVER.md` (*"shadow-run against a copy for
   weeks"*) and `docs/phase-12-part-e-equivalence.md` Part 6 (*"Weeks, not
   days"*). They agree if "weeks" is read as how long path coverage is
   expected to take at this volume, not as a minimum: the floor is the
   minimum, and the window ends only when every plan § 8 condition holds.
   Read it that way. The equivalence doc was written before any comparison
   ran so that its bar could not be moved to fit a result, and it is left
   as written; so are the others. Item 0.3 was amended the same day.
   **Four since 2026-12-07** (plan § 14c), with the same reading: the
   floor is the minimum, and since that day the other conditions have a
   date of their own, Thursday 2026-12-10's 23:00 UTC report.
7. **Does the SharePoint engine copy get replaced on the day?** Item 1.12
   says the live `render_qa_pdf.py` is replaced by the repository's "in the
   same step as the engine (item 1.1 and the `Change Order Step 2`
   scripts)"; item 4.2 says rollback is "the laptop's engine with the
   laptop's rules". Both cannot hold: a laptop that runs the repository's
   engine runs the new intake rule and no Bid Tracker write, and its task
   prompt copies two files where the repository's engine needs a third
   (`co_filestore.py`). **Decided 2026-11-02: no — the SharePoint copies
   are not replaced on the day.** The container carries its own
   engine and renderer; the SharePoint copies become the rollback engine,
   re-labelled as such and not authoritative (2.1), untouched for the month;
   when the laptop retires they are replaced or deleted with it. Then 1.12
   is moot and 4.2 is exactly right.
8. **Item 2.3 asks for the scheduled-task prompt to take the internal-sender
   rule at cutover; item 4.2 says rollback runs the laptop's rules.** After
   cutover the Cowork task is disabled and runs only as rollback, so editing
   it changes what rollback does. **Decided 2026-11-02: no — the task is
   not edited.** A rollback is the laptop exactly as it ran through the
   window, which is what 4.2 promises. The edit stays drafted in
   `docs/phase-14-spec-and-prompt-edits.md` § 2 so the decision can be
   reopened with the text in hand.
