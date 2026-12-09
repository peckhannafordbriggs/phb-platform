# Phase 12 Part C — verification record

The two-store comparison reached its acceptance bar on 2026-10-28: on the
fifth run, `20261028-155543`, the change-order engine produced **equivalent
output through `GraphFileStore` and `LocalFileStore` for all eight fixture
COs**, with both halves reading the same intake file for each of the three
COs that have two. This file is the record: what the bar was, what ran, the
five runs including the four that failed and why, what the result proves,
what it does not, and what was kept and deleted afterwards.

Companion to `docs/phase-12-part-b-verification.md`, which is what Part C
inherited. The instrument is `tests/compare_stores.py` in `phb-co-engine`.

**The plan this part was run from was retired on 2026-12-07**, at handover.
What it held that is still true and was recorded nowhere else is in this
file now, under the plan's own headings so that older citations still find
it: *Step 7: the engine app's credential and its site grant, proven as the
app*, *The two guards*, *Where the copy lives*, and the two *Before cutover*
sections. Its run-by-run narrative of the four failed runs is summarised in
*Five runs*; the full text is in the repository's history, in the last
commit before the handover documentation change.

Every figure below is from the instrument's own transcript of the run, saved
before the scratch copy was deleted (*Artifacts*, at the end). Where
something is inferred rather than observed, it says so.

---

## The bar

`docs/phase-12-part-e-equivalence.md`, written 2026-09-22 before any
comparison ran: two trees are equivalent when every file is byte-identical
once **time-derived bytes** are normalized — the timestamps the engine
stamps into state files, run reports and CSV rows, and the run report's own
filename. Workbooks and Word documents compare by structure (cell values,
formats, fills, table ranges, widths; paragraph text), because SharePoint
rewrites Office files on upload (inventory §7c). The differ,
`tests/co_output_diff.py`, names a surviving difference by class: *content
differs*, *unlisted time field*, *only in A/B*, *could not compare*; and
reports two classes that do **not** break equivalence: *differ only in line
endings* and *differ only in a timestamp*.

Both halves run in one container from one image, so Python, openpyxl, the
clock's zone and the absence of LibreOffice are the same on both sides. The
store is the only variable.

## What ran

| | |
|---|---|
| Engine | `phb-co-engine`, branch `feat/graph-store-root-jail`, tip 1e77037 at the fifth run |
| Image | `phbplatprodovwzv7.azurecr.io/phb-co-engine:part-c-compare-6`, `INCLUDE_LIBREOFFICE=false` |
| Job | `phbplat-prod-co-compare`, a manual Container Apps job in `phbplat-prod-env`, identity `phbplat-prod-identity`, 1800 s timeout, 0.5 CPU / 1 GiB |
| Identity to SharePoint | the `phb-co-engine` app registration (`Sites.Selected`, Write on the AI Sandbox site), reached by a federated credential naming the platform's production identity — `--graph-auth federated`; no secret anywhere |
| Inputs | `/phb-co-engine scratch/part-c-copy-2026-10-21/pristine/` — the eight fixture COs' replay inputs (an intake workbook, one or two `intake_*.json`, attachments where the CO had them), uploaded 2026-10-21, manifest refreshed 19:56 UTC that day with structural fingerprints |
| Per CO | inputs re-downloaded and verified against the manifest; a Graph tree built by server-side copy under `runs/<id>/<tag>/CMP/`; a local tree in `/tmp` from the same bytes carrying the Graph copy's mtimes; the engine run once with `--store local` and once with `--store graph`, each confined to its own `CMP`; the Graph tree downloaded; both trees diffed |
| Output of a run | `runs/<id>/compare-transcript.txt` (everything printed, in order), `runs/<id>/_logs/<tag>-{local,graph}.log` (each engine's whole stdout and stderr), the eight Graph trees in place |

## Step 7: the engine app's credential and its site grant, proven as the app (2026-10-21)

**Identifiers**, read from Graph on 2026-10-14:

    site id   peckhannafordbriggs.sharepoint.com,7abfad4b-146d-4d07-928b-225ce24a7feb,96084a5d-a324-4fbe-bb1e-5d27a69d3d48
    drive id  b!S62_em0UB02SiyJc4kp_611KCJYko75Pux5dJ6adPUh2meyF7kbNS7bA44dg1_Yg   (library "Documents")
    app id    in runbook.md, "What to ask IT for", Request 4                         (phb-co-engine)

The engine takes these as `--drive-id` / `CO_GRAPH_DRIVE_ID` and
`--live-path` (drive-relative); there is no config file.
`CO_GRAPH_MANAGED_IDENTITY_CLIENT_ID` is the *identity's* client id, not the
app's.

**The credential**, read back from Entra on 2026-10-21 after Vitis reported
it added:

| | observed |
|---|---|
| Federated identity credential `phb-platform-prod` | issuer: this tenant; subject: the object id of `phbplat-prod-identity`; audience `api://AzureADTokenExchange` |
| That subject | `phbplat-prod-identity`, the platform's production user-assigned identity |
| Also on the app | a certificate credential, `PnP.Powershell` — `runbook.md` → *Decision — the `PnP.Powershell` certificate on `phb-co-engine` stays* |
| The site grant | not readable by a non-admin (`GET /sites/{id}/permissions` is `accessDenied`); provable only **as the app** |

So the app can be authenticated only from inside Azure, as the platform's
identity — not from a laptop, not from GitHub Actions — and the probe and
the harness run as a Container Apps **job** in `phbplat-prod-env` carrying
`phbplat-prod-identity`, from the engine image in the production registry.
That is how the Cost Intelligence worker job authenticates to its own app
registration.

**What was built for it** *(phb-co-engine)*: `co_graph_auth.federated` — the
identity's token for the exchange audience, presented as a
`client_assertion` to the app; the platform's `managed-identity-assertion.ts`
in Python, with no SDK. It reads the container app's identity endpoint
(`IDENTITY_ENDPOINT` + `IDENTITY_HEADER`), which is not IMDS, and keeps
Entra's error body on refusal because it carries the AADSTS code.
`--graph-auth federated` on the engine, the harness and the probe, with
three env values, none secret: `CO_GRAPH_APP_CLIENT_ID`,
`CO_GRAPH_TENANT_ID`, `CO_GRAPH_MANAGED_IDENTITY_CLIENT_ID`.
`infra/step7-job.sh` is what the job runs: `tests/probe_site_grant.py` with
the write probe, then the full `tests/store_conformance.py`, both against
`/phb-co-engine scratch/conformance-scratch`, a top-level folder of the AI
Sandbox library beside `CO Managment Process` and never inside it.

**The job.** Creating a job in the production resource group is the owner's
action. The filled spec is a one-off file outside both repositories (it
carries the subscription id). Its shape is
`phb-co-engine/infra/classify-job.yaml.template` without the secret:
`type: Microsoft.App/jobs`, `location: eastus2`, user-assigned identity
`phbplat-prod-identity`, environment `phbplat-prod-env`, trigger `Manual`,
timeout 900 s, no retries, registry `phbplatprodovwzv7.azurecr.io` pulled
with the same identity, image `phb-co-engine:step7` (built with `az acr
build … --build-arg INCLUDE_LIBREOFFICE=false`), `cpu 0.5`, `memory 1Gi`,
command `sh -c "echo <base64 of infra/step7-job.sh> | base64 -d | sh"`
(base64 because `--args -c …` is parsed as an option by the CLI, and a YAML
spec sidesteps it), and the `CO_GRAPH_*` values plus `CO_SITE_ID`.

    export PYTHONIOENCODING=utf-8
    az containerapp job create -n phbplat-prod-co-step7 -g <resource group> --yaml <filled spec>
    az containerapp job start  -n phbplat-prod-co-step7 -g <resource group>
    az containerapp job execution list -n phbplat-prod-co-step7 -g <resource group> -o table
    az containerapp job logs show -n phbplat-prod-co-step7 -g <resource group> --container step7 --execution <execution name>
    az containerapp job delete -n phbplat-prod-co-step7 -g <resource group> --yes

(`PYTHONIOENCODING`: on Windows the CLI crashed printing pip's output with a
`charmap` codec error during `az acr build`; the build is server-side and
finished regardless.) The log reads in three parts: `### PROBE` with its
verdict line and `### PROBE EXIT n`, `### CONFORMANCE` with the 16 checks,
`### DONE`. Then delete the job and the scratch folder; keep the log.

**Reading the probe's exit code.**

| exit | identity line | verdict |
|---|---|---|
| 0 | `application app <the engine app's client id>`, roles `Sites.Selected` | working — the site grant is present |
| 2, roles shown | same | consent done, **no grant on this site** |
| 2, roles empty | `application`, roles `-` | no consent (or a token issued before it) |
| 3 | any | bad token — and `no token: Entra refused the assertion …` before it means the federated credential did not match (the AADSTS code follows) |

Run by a signed-in developer the probe reads *reachable as a person, which
proves nothing about the application*, exit 0.

**The result** (the owner created and ran the job on 2026-10-21):

| | result |
|---|---|
| `probe_site_grant.py` | **exit 0** — identity `application`, roles `Sites.Selected`; site, drive and listing 200; the write probe created and removed a folder: **the grant is present, and it is Write** |
| `store_conformance.py` | **15 of 16** |
| the one failure | `content transfer is pre-authenticated for this token` — while the text and binary round-trips, append, copy, move and the 5 MiB upload all passed |

So the credential works, the site grant is present, and `GraphFileStore`
holds on the real library as the real identity. Every one of Part B's four
`GRAPH-TODO`s was exercised against SharePoint by the identity production
will use: the 409 behind `create_exclusive`, append as read-modify-write, a
server-side copy settled before the next read, `rglob` over a nested tree,
and the upload-session path above 4 MB.

What the library showed afterwards, read before deleting it: the whole tree
under `phb-co-engine scratch/conformance-scratch` created by `phb-co-engine`
(`copy_dst.txt` by *SharePoint App* — the server-side copy runs as
SharePoint, not as the caller), `audit.csv` at 12 bytes (three appended
rows), `large.bin` at exactly 5,242,880, `lock.lck`, `move_dst.txt` and no
`move_src.txt`, five `marker.json` five levels deep. Deleted; nothing else
was written anywhere.

**The 16th check was wrong, not the store.** It asked for
`$select=id,size,@microsoft.graph.downloadUrl` and treated a missing URL as
"SharePoint refuses this client"; Graph ignores the annotation when it is
named in `$select` (the form is `content.downloadUrl`). The check now
performs an actual read of what it just wrote. Re-run after the fix: local
16/16; as a developer 9/16 with the same six content reads failing
(`runbook.md` → *The conformance harness reads 401 from `sharepoint.com` on
every content read*). **Not re-run as the app**: the fix changes only how
the check decides, not what the store does.

## The two guards (2026-10-21)

Both in `co_filestore.GraphFileStore` *(phb-co-engine)*, each with tests,
built before the copy was:

| guard | what it does | where it bites |
|---|---|---|
| **the root jail** | `root` is a required constructor argument; every request URL is built from a path check against it, so a path outside the root never becomes a request. The drive root is refused as a root, because the live tree is in it | every store method, before any HTTP |
| **the live folder, by name** | `CO Managment Process` as the first path segment is refused at every call whatever the root, case-insensitively, and a root inside it is refused at construction — before the engine fetches a token, so the refusal cannot read like an auth error | construction, and every call |

The one write permitted above the root is `makedirs` creating the root's own
ancestor folders, so a fresh scratch root can be made. In graph mode the
engine requires `--sharepoint-root` as well as `--drive-id` and
`--live-path`, validates the root first, and refuses a `--live-path` or
`CO_REPORT_DIR` outside it up front. Writing the tests found a real ordering
defect: `replace`, `copy` and `move` looked at the destination before the
source, so `replace(<live>, <copy>)` would have asked Graph whether the
destination existed before anything refused the source. Both paths are now
confined before any request in all three.

`tests/test_graph_root_jail.py`, 14 tests, offline: every store method with
a live path on a session whose every call raises; every spelling; traversal;
case; the ancestor door; and the real engine as a subprocess, pointed
exactly where the laptop points, which stops at the root with no token set.
Mutation: with the by-name refusal removed, 5 of the 14 fail and the jail
still reports the same paths as outside, so the two layers are independent.
**Removing the by-name refusal is the Phase 14 cutover change
(`docs/PHASE-14.md` 1.2), made deliberately and nowhere else.**

Before the guards existed the container was already kept off the live
library by three things, none of them the lock (which fails open and
coordinates one machine): nothing is mounted (the engine's default roots
come from `expanduser("~")` and a OneDrive folder that does not exist in the
image, and `detect_live_path()` globs `/sessions/*/mnt/…`, also absent);
graph mode auto-detects nothing (`--drive-id` has no default); and fixtures
are mounted read-only and never enter an image layer (`.dockerignore` denies
by default). `tests/test_container_isolation.py` asserts the first.

## Where the copy lives — decided 2026-10-21: a sibling folder in AI Sandbox

A copy of the tree for the container is a **top-level sibling of
`CO Managment Process` in the AI Sandbox `Documents` library**, under
`phb-co-engine scratch`. A second site was recommended first; the platform
owner decided otherwise on 2026-10-21. Both sides are kept so the decision
can be revisited on its merits rather than rediscovered.

**What was recommended, and why.** `Sites.Selected` is granted per site. A
copy in a sibling folder of the same library means the app holds Write on
the site that contains the live `CO Managment Process` — so the container
would be kept off the live tree by configuration (`--live-path`) rather than
by incapacity, which is the weaker of the two and the opposite of how every
other guard in this project is built. A copy site would give the app Write
on a site holding *no* live folder.

**Why AI Sandbox was chosen anyway.**

1. **The comparison is about the real target library.** Library throttling,
   list view thresholds and how a server-side copy settles are exactly the
   behaviours that do not transfer between drives. A second site is a second
   library, and a comparison passed there would still have to be re-run here
   before anyone trusted it.
2. **A second site costs two things nobody on the team can do** — creating a
   team site and a second `Sites.Selected` grant on it from Vitis — for a
   copy that is deleted when the comparison is written up.
3. **The weakness the recommendation named is answered in code, not by
   placement.** Two guards in `GraphFileStore` (*The two guards*) make the
   fence incapacity: the store is confined to the folder it is given, and
   refuses the live folder by name whatever it is given. The engine cannot
   be pointed at the live tree in graph mode without a code change.
4. **The flow-trigger argument for a copy site was wrong.** A "file created"
   trigger's folder parameter scopes it, so a flow watching the copy's
   folder does not need a copy site.

**The layout Part C used.**
`/phb-co-engine scratch/part-c-copy-2026-10-21/`: `README.txt` (says it is
not the live tree, and when to delete it), `pristine/_manifest.json` (every
input file with its byte count and sha256), `pristine/<CO name>/` (the
replay inputs of one fixture run), `runs/<id>/<tag>/CMP/` (one engine tree
per comparison run, built from pristine). The string `CO Managment Process`
appears nowhere under it; `--sharepoint-root` is `…/CMP` and the engine's
`CO In Progress` / `CO Finalized` checks resolve inside the copy. Built by
`tests/build_copy.py` *(phb-co-engine)* from the A3 fixture store.

**Which COs, and why.** The eight the Part B and Part C differentials ran —
CCHMC Bulletin 09, the Bulletin 12 chain with both same-subject
conversations, Bulletin 13, RFI 169, 187, 229, 238, and ZZ PR-98 — because
they are the only fixture runs with replay inputs, and between them cover:
returned for information, complete, the old template, a five-attempt
resubmission, two conversations with one subject, and two attachment copies
(RFI 238's P&ID, Bulletin 13's image), which are the only inputs that
exercise Graph server-side copy through the real engine.

**What data is in it, decided: real, not scrambled.** The intake JSON (the
PM's address, subject, ACC link, note) and the intake workbook (project,
owner, GC, dates, six PH+B names, the change narrative, the vendor table of
company, contact and email), plus the two attachments. **No pricing**: the
intake path is a request for pricing; quotes, `Bid Tracker.xlsx` and the
response engine live under `Change Order Step 2` and the transferred
packages, none of which is in the copy. Scrambling was declined because the
copy sits in the library the originals already sit in, readable by the same
people, so it adds no disclosure; a scrambler would have to preserve cell
positions, formats, the typo dictionary's hits and the label-search
fallback, and would be new code needing its own verification; and it would
cut the link to the fixture store, where six of fourteen artifacts
reproduce exactly.

**Never in a copy**: anything a flow writes or triggers on —
`transfer_ready.json`, `classification_result.json`,
`bid_tracker_ready.json`, `draft_written.json` and the two engine sentinels
as inputs — the Archive folders, prior attempts, and the whole of Step 2.
The builder reads the fixture store and never the live folder, so none of
those can travel, and it refuses the six names outright on top of the
store's own sentinel rule.

## Five runs

| # | Date (UTC) | Run id | Image | Execution | Outcome | What was wrong, and whose fault |
|---|---|---|---|---|---|---|
| 1 | 2026-10-21 19:38 | `20261021-193816` | `part-c-compare` | not in the job's history on 2026-10-28 (the job was recreated after it); log saved by the owner | Nothing compared | **Instrument.** Inputs verified by bytes, and SharePoint rewrites 7 of 8 uploaded workbooks; the one CO that passed crashed on a `400` creating a folder, body dropped. Office inputs verify by structure since; every store error carries Graph's code and request id |
| 2 | 2026-10-21 20:32 | `20261021-203211` | `part-c-compare-2` | `z5k50xy` | Nothing compared: Graph engine `rc=1` in 1 s on all eight | **Instrument — setup mistake 1.** The report directory was put beside `CMP` while the engine's jail root was `CMP`; the engine refused, correctly, and the instrument printed only the exit code, having copied the Part B differential's reading of exit 1 as "ran" |
| — | 2026-10-21 → 28 | | `part-c-compare-3` built, never run | | | **Process.** The fix was built into `-3` and the filled spec said `-3`, but the job in Azure was never updated and still carried `-2` a week later. Caught before the third start; `job show` before `job start` has been the rule since |
| 3 | 2026-10-28 14:24 | `20261028-142400` | `part-c-compare-4` | `tiwby16` | Nothing compared: Graph engine `rc=1` in 7 s on all eight, `FileNotFoundError` on the intake JSON | **Engine.** `sorted(cands, key=os.path.getmtime)` in `_find_intake_json` reached the container's disk for a file that existed only in SharePoint — the one filesystem access Part B's extraction missed, because its guard scanned calls and a key function is a reference. Fixed (`key=FS.mtime`); every filesystem reference inventoried; the scan rewritten; a runtime trap added |
| 4 | 2026-10-28 15:08 | `20261028-150825` | `part-c-compare-5` | `z32kar4` | Graph engine `rc=0` on all eight; **six EQUIVALENT, two DIFFERS** (Bulletin 12, ZZ PR-98) | **Instrument — setup mistake 2.** The local tree's files were written back to back, so the two intakes' mtimes were whatever the job's kernel stamped, and the local half picked the OLDER intake while the Graph half picked the newer. Not a store disagreement: every differing file was a field from the intake JSON. The transcript also said only "DIFFERS", because the differ's `report()` had bound `sys.stdout` at import, before the transcript's tee |
| 5 | 2026-10-28 15:55 | `20261028-155543` | `part-c-compare-6` | `oynbdk3` | **Eight of eight EQUIVALENT** | — |

Two of the five were the instrument misconfiguring its own inputs (runs 2
and 4), one was a process slip between runs (the job spec), one was an
engine defect the comparison existed to find (run 3), and one was a wrong
assumption about SharePoint (run 1). The store itself was never found at
fault. That the instrument needed five attempts to ask the question
correctly is recorded here on purpose: each failure also hardened the
instrument — ordered transcript, full engine logs, stderr on any non-zero
exit, classes and files in the SUMMARY, both halves on one clock, the intake
each half picked printed — and those are what make the fifth run's verdict
readable without trusting anyone's memory.

Two notes the table has no room for:

- **Run 1, what SharePoint did to the uploaded workbooks.** Three grew by
  exactly 3,095 bytes (parts added; they had carried no SharePoint metadata
  before): Bulletin 09, RFI 169, ZZ PR-98. Four kept their size and changed
  bytes (stamped in place; they had been captured from the library):
  Bulletin 12, Bulletin 13, RFI 187, RFI 229. One was unchanged: RFI 238.
  All fourteen JSON, PNG and PDF inputs were unchanged, hash for hash
  (Graph's `quickXorHash`, read as metadata). This is why Office inputs are
  verified by structure and not by bytes.
- **Run 4, why the local half's two intakes tied, is inferred and not
  observed.** Thirty trials of the same two writes in the same image on a
  WSL2 kernel never produced a tie. The job runs on an older node kernel,
  and a tie leaves the order to `os.listdir`, which on Linux is hash order.
  Run 5 removed the dependence rather than explaining it.

## The fifth run

`SUMMARY  run 20261028-155543`, verbatim:

```
  CCHMC Bulletin 09        EQUIVALENT
  CCHMC Bulletin 12        EQUIVALENT
  CCHMC Bulletin 13        EQUIVALENT
  CCHMC RFI 169            EQUIVALENT
  CCHMC RFI 187            EQUIVALENT
  CCHMC RFI 229            EQUIVALENT
  CCHMC RFI 238            EQUIVALENT
  ZZ PR-98                 EQUIVALENT

GraphFileStore and LocalFileStore produced equivalent output for every
CO once time-derived bytes are normalized.
```

Per CO, from the transcript:

| CO | Inputs | Graph tree built | local engine | graph engine | Files downloaded | Classes reported |
|---|---|---|---|---|---|---|
| CCHMC Bulletin 09 | workbook (rewritten by SharePoint, content identical), 1 intake | 18.5 s | rc 0, 2.0 s | rc 0, 47.5 s | 10 | none |
| CCHMC Bulletin 12 | workbook (rewritten), 2 intakes | 20.1 s | rc 0, 2.6 s | rc 0, 49.8 s | 10 | run report: timestamp only |
| CCHMC Bulletin 13 | workbook (rewritten), PNG, 2 intakes | 19.8 s | rc 0, 2.6 s | rc 0, 51.8 s | 12 | run report: timestamp only |
| CCHMC RFI 169 | workbook (rewritten), 1 intake | 18.8 s | rc 0, 2.1 s | rc 0, 49.1 s | 10 | run report: timestamp only |
| CCHMC RFI 187 | workbook (rewritten), 1 intake | 19.2 s | rc 0, 2.7 s | rc 0, 52.4 s | 10 | run report: timestamp only |
| CCHMC RFI 229 | workbook (rewritten), 1 intake | 17.4 s | rc 0, 2.7 s | rc 0, 51.7 s | 10 | none |
| CCHMC RFI 238 | workbook (bytes identical), PDF, 1 intake | 19.1 s | rc 0, 2.7 s | rc 0, 51.3 s | 12 | run report: timestamp only |
| ZZ PR-98 | workbook (rewritten), 2 intakes | 19.2 s | rc 0, 2.5 s | rc 0, 53.7 s | 10 | run report: timestamp only |

*Timestamp only* is the expected non-breaking class: the two halves ran a
minute apart and the run report's header carries the minute it was written
in. The two COs with no class at all ran within the same minute.

The three two-intake COs, the line the fourth run earned:

```
intakes   intake_20260729200259.json 2026-10-28T15:57:25Z, intake_20260730141559.json 2026-10-28T15:57:27Z
intake    local picked intake_20260730141559.json, graph picked intake_20260730141559.json

intakes   intake_20260825171424.json 2026-10-28T15:58:49Z, intake_20260825172438.json 2026-10-28T15:58:50Z
intake    local picked intake_20260825172438.json, graph picked intake_20260825172438.json

intakes   intake_20260722170746.json 2026-10-28T16:05:48Z, intake_20260722172908.json 2026-10-28T16:05:49Z
intake    local picked intake_20260722172908.json, graph picked intake_20260722172908.json
```

The copies landed one to two seconds apart, no tie, both halves on the same
clock, both picking the newer intake — the one the laptop picks.

Every input line read *bytes identical to the fixture* or *content identical,
bytes rewritten by SharePoint* with the touched OOXML parts named; no input
failed verification. No `400` recurred on folder creation.

## What this proves

- `GraphFileStore` and `LocalFileStore` are interchangeable for the engine's
  Gate A path on real change orders: the intake read, the 22-field scrub,
  the attempt folder (`Intake Form.xlsx`, the Review and Vendor Copy
  workbooks, `Review.docx` or `Action Needed.docx`, `Resend Email.html`,
  `scrub_result.json`, `vendor_drafts.json`), the state file, the two
  tracker workbooks, the run report, misc attachments carried into the
  attempt folder (PNG, PDF), and the CSV audit appends.
- The two sentinel writes (`scrub_result.json`, `vendor_drafts.json`) are
  produced through Graph with the same content as locally. They were written
  into a copy whose folder no flow watches; whether a Graph-written sentinel
  triggers a flow identically is the *Before cutover* question, not this one.
- The engine runs on Linux, as the engine's own identity, against SharePoint,
  with no secret and no laptop in the path.
- Part B's four `GRAPH-TODO`s hold on the real library: the real 409 behind
  `create_exclusive`, append as read-modify-write with one writer, a
  server-side copy settled before the next read (every CO copies then reads
  its inputs; no stale read in 40 CO-runs across the five runs), and `rglob`
  over the tree. Step 7's conformance harness had already exercised each as
  the app (15 of 16, the 16th the check's own premise, since corrected).

## What this does not prove

- **PDF rendering.** The image carries no LibreOffice, so
  `render_xlsx_to_pdf` returned `None` on both halves and no PDF was
  produced or compared. The laptop's run produces one. Phase 14's image
  decides whether to install it; if it does, the comparison must be re-run
  with it on both sides.
  **Corrected 2026-11-02: the laptop's run produces no PDF either.**
  `render_xlsx_to_pdf` has no caller, in `f8645b7` or in the repository,
  and the A3 fixture store holds no rendered PDF (its one `.pdf` is a PM's
  attachment copied through), so nothing was skipped on either half and
  no re-run is owed to LibreOffice. The premise was the inventory's § 3c
  row, corrected the same day; `docs/PHASE-14.md` 1.7 carries the
  decision that remains.
- **The later gates.** The copies' `CO In Progress` and `CO Finalized` were
  empty, so transfer detection ran only in the negative. Nothing here
  exercises the Gate C/D paths.
- **Flow triggering — closed later the same day, by observation.** Whether
  a file written through Graph by the app triggers the sentinel flows'
  trigger as a sync-written file does was not part of the comparison. It
  was then observed: a throwaway flow on the same trigger type fired on both
  of the engine's write shapes under the app identity, final names, two
  samples (*Before cutover: the flow-trigger decision*, below).
- **The intake-selection rule — closed later the same day, in the
  repository.** The fourth run showed that "newest `intake_*.json` by mtime"
  is an assumption about the store's clock. The fifth run passed because
  both halves had one clock. The engine in the repository now sorts by the
  creation time in the name; the laptop's copy keeps the old rule until
  cutover (*Before cutover: the intake-selection rule*, below).
- **Concurrency.** One engine, one CO at a time. `append_bytes` is still a
  read-modify-write; the lock is still a file that fails open.
- **Speed at volume.** The Graph half took 44 to 54 s per CO against 2 to
  3 s locally — about twenty times slower, one Graph round trip per file
  operation. Not a defect, and well inside a scheduled run's budget for the
  volumes seen (a handful of COs a day), but cutover planning should know
  the number.
- **Eight COs** from one project family plus one synthetic. The inputs are
  what the fixture store holds, not a sample chosen for coverage.

## Before cutover: the intake-selection rule — DECIDED YES, 2026-10-28, done in the repository

`_find_intake_json` took the newest `intake_*.json` by the store's mtime.
The fourth comparison run showed what a re-stamped file does to that rule:
the older submission becomes the one the CO is built from, silently.
"Newest by mtime" assumes the store's clock orders the intakes as Gate A
created them. In production it does: the flow creates them minutes apart,
and both the OneDrive-synced mtime and the Graph store's
`lastModifiedDateTime` follow creation. What breaks the assumption is
anything that re-stamps a file - an operator opening and re-saving an older
intake, a restore from the recycle bin or version history, a migration or
copy. The owner decided for the deterministic key the same day.

**The rule now** (`phb-co-engine`, `_intakes_newest_first`, built on branch
`feat/intake-by-name-stamp`): the creation time Gate A stamped into the name
decides — `intake_<yyyymmddhhmmss>.json`, UTC (Gate A's `utcNow()`), written
once by the flow's Create file and never re-stamped; `date_received` inside
agrees with it. The store's mtime is read only when it must be: a legacy
`intake.json` has no stamp, two candidates can carry one stamp (two
spellings), a stamp can fail to parse. The exact name is the last key, so
the order is total and never the directory's. For distinctly stamped names
no mtime is read at all, which under Graph is one request fewer per
candidate. `tests/test_intake_selection.py` holds every branch — the
re-stamped older file, the tie in both listing orders, a legacy file alone
and against a stamped one, an unparsable stamp, two spellings of one stamp,
an unreadable newest — and the end-to-end case on disk through
`LocalFileStore` with the mtimes set the wrong way round. The Part B
differential is still eight of eight, the static scanner and the runtime
trap pass, and `ci_suites` requires the suite.

**Repository only.** The laptop's copy of the engine keeps the old rule
until cutover, by the same decision; the function's docstring says so. It
is item 1.1 of `docs/PHASE-14.md`, and a rollback to the laptop re-opens it
(item 4.2).

**Does it change any current outcome? No.** Read-only survey of the live
tree on 2026-10-28 — the synced folder for local mtimes, Graph for
`lastModifiedDateTime`, the state files for what the engine chose, nothing
opened but state JSON and nothing written:

| Folder (under `1 - New Requests\Archive`) | Intakes | Newest by name | Newest by local mtime | Newest by Graph | State file says the engine used |
|---|---|---|---|---|---|
| CCHMC Bulletin 12 | `…200259`, `…141559` | `…141559` | same | same | same |
| CCHMC Bulletin 13 | `…171424`, `…172438` | `…172438` | same | same | same |
| ZZ PR-98 | `…170746`, `…172908` | `…172908` | same | same | same |

Twenty-three folders in the tree hold an intake file; those three hold two.
In every one the mtimes trail the name stamp by zero to two seconds (the
flow's Create file, or the sync engine for the synthetic CO), all three
orders agree, and the engine's recorded choice is the newest by name. The
rule changes which file would be chosen only after something re-stamps an
older intake, which nothing in the tree has done.

## Before cutover: the flow-trigger decision — PASSED 2026-10-28, two samples

`PHASE-12.md` Part C: *"writing a file through Graph changes its metadata.
Power Automate matches on filenames, so this should be irrelevant — verify
that rather than assuming it."* The owner deferred the verification on
2026-10-21 and decided for it on 2026-10-28; it ran the same day.

**Why it was a decision and not a task.** Verifying it needs a flow watching
a folder the engine's identity writes into, which means creating a twelfth
flow. Prohibition 2 forbids modifying, disabling, re-authorizing or
exporting the eleven; creating a new one is not literally any of those, but
it is close enough to the line to be a decision rather than an assumption.
What the owner approved: a disposable personal flow in the owner's own
environment and connection, touching none of the eleven, using no shared
connection, sending nothing, deleted after the observation. The alternative
considered and not used: query the library's list items the way the trigger
does (`/sites/{id}/lists/{listId}/items` filtered on `Created`, or the drive
`delta`) and show an app-created item has the same shape as a Power
Automate-created one. Strong, and still not the trigger.

**What the eleven watch** (from the engine's own flow map): Intake 2 watches
`2 - Returned for Info` every minute; Intake 3 watches `3 - Ready for Vendor
Pricing` every five; Intake 5 polls `CO In Progress` with a filename
condition; all under `CO Managment Process`. A sibling top-level folder is
outside every watched folder — the library's six other top-level folders see
daily activity and fire nothing, which Phase 11's run-history check can
confirm from the portal.

**What the four sentinel flows actually use**, from the specs in
`phb-co-engine` (`AI Files/CO Intake Engine/specs/power-automate/`):
Intake 2 (`scrub_result.json`) — SharePoint, *When a file is created
(properties only)*, subfolders included, a Condition on
`Name == 'scrub_result.json'` (`GateA_Incomplete_Path_Context.md`); Intake 3
(`vendor_drafts.json`) — the same trigger on site `AISandbox`, library
`Documents`, *Include Subfolders: Yes*, Condition
`@equals(triggerBody()?['{FilenameWithExtension}'], 'vendor_drafts.json')`
(`Gate_B_SharePoint_Repoint_Fixes_2026-07-09.md`); Intake 4
(`transfer_ready.json`) — the same trigger
(`Gate_C_SharePoint_Repoint_Fixes_2026-07-09.md`). Response 2
(`classification_result.json`) is documented only in the Response engine's
as-built: a SharePoint file-created trigger under `_to_classify/` with a
trigger condition `endsWith(…['body/Name'], 'classification_result.json')`
and `splitOn` — the same connector and event with the gate in the trigger
rather than an action.

**Evidence that needed no flow** (read live 2026-10-21):

- Power Automate's own `transfer_ready.json` in an archived Bulletin 13
  attempt folder was created by API — author `changeorder`, application
  `Microsoft Power Platform` — and Intake 4 fires on exactly that file every
  time. So a "file created" trigger in this pipeline already fires on files
  that did not arrive through the OneDrive sync client.
- The engine's sync-written `scrub_result.json` and `vendor_drafts.json`
  beside it differ from the Power Automate file only in author, editor and
  application fields; content type, version and name are identical.
- A Graph app-only write shows the app as author, and a server-side copy
  shows `SharePoint App` — observed on the step 7 scratch tree.
- No card in the seven intake flows reads author or editor, per the
  card-level map (*inferred* for expressions, which the map does not list
  exhaustively).

**What the engine writes, and why the probe writes two files.** The two
sentinels leave the engine by different methods: `scrub_result.json` by
`FS.write_text`, one PUT of the final name; `vendor_drafts.json` by
`FS.write_text_via_tmp`, a PUT of `<name>.tmp` then a rename onto the final
name. A "file created" trigger can see those differently — a poll between
the two sees the tmp name. So `tests/probe_flow_trigger.py` *(phb-co-engine,
merged as PR #7)* writes `probe_direct_<run id>.json` by the first method
and `probe_via_tmp_<run id>.json` by the second, by the same store class,
the same methods and the same argument shapes;
`tests/test_flow_trigger_probe.py` ties both to the engine's two write
sites. The sentinel names themselves are refused by construction.

**Flat, not in a subfolder — and what that leaves unobserved.** The engine
writes into a fresh attempt folder it creates first. The trigger as built
offered four fields — site, library, folder, columns — and no subfolder
option, and whether *When a file is created (properties only)* watches
subfolders is not documented either way: Microsoft's page for the older
folder-scoped trigger says that one does not, third-party pages for this
one say it does, and forum reports conflict. So the probe writes directly
into the trigger's folder, with the run id in each name because the trigger
fires on creation. Depth is established in production for this trigger
type: Intake 2 and 3 fire today on sync-written files two folders below
their trigger folder. What nobody had observed was the *principal*, and that
is what the flat probe isolates. **A pass says nothing new about depth for
the app principal.**

**How it was run** (everything was deleted afterwards; these are the steps
to repeat it):

1. SharePoint, AI Sandbox → *Documents* → `phb-co-engine scratch` → new
   folder `flow-trigger-probe`. It must exist before the flow is built: the
   trigger's folder picker only offers folders that exist. Beside
   `CO Managment Process`, never inside it.
2. In the owner's own Power Automate account: *Automated cloud flow*, named
   so nobody mistakes it for one of the eleven. Trigger **SharePoint → When
   a file is created (properties only)**, exactly four fields: *Site
   Address* `https://peckhannafordbriggs.sharepoint.com/sites/AISandbox`;
   *Library Name* `Documents`; *Folder*
   `/phb-co-engine scratch/flow-trigger-probe`; *Limit Columns by View*
   `Use all columns (Do not limit)`. No trigger condition. One **Compose**
   whose inputs are the trigger's *File name with extension*, *Full Path*,
   *Created*, *Modified*, *Created By* and *ID*. Saved and On; no other
   action. The job is the test; the *Test* button is not used.
3. Image `phb-co-engine:flow-probe` (`az acr build --registry <registry>
   --image phb-co-engine:flow-probe --build-arg INCLUDE_LIBREOFFICE=false .`;
   on Windows set `PYTHONIOENCODING=utf-8` first). Job
   `phbplat-prod-co-flowprobe` from a filled spec: container `flowprobe`,
   command `infra/flow-trigger-job.sh` base64-encoded, 300 s, the compare
   job's identity and environment,
   `CO_PROBE_ROOT=/phb-co-engine scratch/flow-trigger-probe` (the root must
   contain `scratch`; the store refuses the live folder by name whatever it
   says). `job show` to read the tag back, `job start`,
   `job execution list`, then `job logs show … --container flowprobe
   --execution <name> --format text | Out-File -Encoding utf8 <file>`.
4. The log must end `### PROBE EXIT 0` after a `this run :` line naming
   exactly `probe_direct_<run id>.json` and `probe_via_tmp_<run id>.json`,
   and two `item` lines whose `createdBy.application` names `phb-co-engine`.
   A `.tmp` for this run in the listing, or `PROBE EXIT 2`, is a finding
   about the via-tmp shape before the flow is even consulted.
5. Open the flow's *28-day run history*; allow up to fifteen minutes. Run
   the job a second time for a second sample: the via-tmp race, if it
   exists, is a timing race.
6. Afterwards delete the job, the flow and the folder; save the job log.

**What counts as a pass.**

| You see | It means |
|---|---|
| a run whose *File name with extension* is `probe_direct_<run id>.json` | the `scrub_result.json` shape fires on an item the app created through Graph — **pass for Intake 2 and 4's shape** |
| a run whose *File name with extension* is `probe_via_tmp_<run id>.json` | the `vendor_drafts.json` shape fires with its **final** name — **pass for Intake 3's shape**; together with the line above, **the check passes** |
| a run showing `probe_via_tmp_<run id>.json.tmp` and **no** run showing `probe_via_tmp_<run id>.json` | the rename is invisible to the trigger: under Graph, Gate B's condition would never match. **A finding** — the via-tmp write must become a direct write before Phase 14 (a `write_text_via_tmp` → `write_text` change at one site, with the differential as its check) |
| *Created By* is the app (`phb-co-engine`) rather than a person | expected; record it — no card in the seven intake flows reads author (inferred, from the card map) |
| **no run at all** for `probe_direct_<run id>.json` after fifteen minutes, while the job log shows both items created | the trigger does not see application-created items. **Cutover blocked**; it goes to Vitis with the item ids from the log |

**Outcome: PASSED, 2026-10-28, two samples.** Job
`phbplat-prod-co-flowprobe` created and started twice by the owner.

| Run id | Execution | Job log | Items (Graph, read back) | Flow runs seen |
|---|---|---|---|---|
| `20261028-180408` | `gv2pfh9` | `### PROBE EXIT 0`; both written in 4.8 s | `probe_direct_…` created 18:04:11Z; `probe_via_tmp_…` created 18:04:12Z, modified 18:04:13Z (the rename); both `createdBy.application` = `phb-co-engine (85ca496d-…)`, `createdBy.user` = `SharePoint App` | one run each for `probe_direct_20261028-180408.json` and `probe_via_tmp_20261028-180408.json`, **both under their final names** |
| `20261028-180729` | `0zdc4x2` | `### PROBE EXIT 0`; both written in 5.5 s | `probe_direct_…` created 18:07:34Z; `probe_via_tmp_…` created 18:07:34Z, modified 18:07:35Z; same creator | one run each, **both final names** |

**No `.tmp` name appeared in any flow run.** So: SharePoint's *When a file
is created (properties only)* trigger fires on an item an application-only
principal creates through Graph; it fires for the one-PUT shape
(`scrub_result.json`'s) and for the PUT-then-rename shape
(`vendor_drafts.json`'s), and for the latter it reports the final name,
twice out of two with the rename landing one second after the create. The
trigger's *Created By* is the app. Four Graph items, two job logs
(`C:\Users\Msheth\compare-runs\flowprobe-executions.log`, pulled from Log
Analytics) and the flow's run history as read by the owner agree.

What two samples do not prove: that the rename can never be polled between
the create and the rename. The window is about one second against a poll
interval of a minute or more, and Intake 3 lives with the same window today
under the sync client; the engine-side cure (write the final name once, as
the scrub result does) is one call-site change if a miss ever shows
(`docs/PHASE-14.md` 1.5).

Cleaned up the same day: the job deleted (ARM `DELETE`, confirmed
`ResourceNotFound`), the folder `flow-trigger-probe` with its four files
deleted to the site recycle bin (confirmed `itemNotFound`, parent folder
empty), the throwaway flow deleted by the owner.

## Artifacts

**Kept.** The instrument's own records, saved to the owner's machine before
the folder was deleted, outside both repositories because the engine logs
name real change orders: `C:\Users\Msheth\compare-runs\` holds a README,
the transcripts of runs 3, 4 and 5, and the three engine logs the fourth
run's classification rests on. The owner's saved job logs for runs 1 and 2
are `C:\Users\Msheth\compare-job-2026-10-21.log` and
`compare-job-run2.log` (UTF-16, and out of order, as Log Analytics returns
them). The job's execution history was read on 2026-10-28 before deletion:
`z5k50xy` (run 2, `-2`), `tiwby16` (run 3, `-4`), `z32kar4` (run 4, `-5`),
`oynbdk3` (run 5, `-6`), all `Succeeded` as executions whatever the
comparison inside them said.

**Deleted on 2026-10-28, after this record was written.**

- The job `phbplat-prod-co-compare` (ARM `DELETE`, confirmed `ResourceNotFound`
  afterwards).
- The copy, `/phb-co-engine scratch/part-c-copy-2026-10-21` in the AI Sandbox
  library: 5,569,036 bytes in 3 items — `pristine/` (9 items: eight COs'
  inputs and `_manifest.json`), `README.txt`, and `runs/` holding
  `20261021-193816` (empty), `20261021-203211` (8 trees, 558 KB),
  `20261028-142400` (599 KB), `20261028-150825` (1.9 MB), `20261028-155543`
  (1.9 MB). It went to the site recycle bin. The parent folder
  `phb-co-engine scratch` stays, empty, for the next instrument.

Nothing under `CO Managment Process` was touched at any point; the store
refuses that name at every call and at construction, and the job's identity
was granted on the AI Sandbox site only.

## Re-running the comparison

Everything needed is in the two repositories except two files the owner
holds: the fixture store (`phb-co-engine-fixtures`, real data, beside the
`phb-co-engine` checkout) and the filled job spec (carries the subscription
id). In order:

1. **Rebuild the copy**, from the laptop with a developer token:
   `MSYS_NO_PATHCONV=1 CO_GRAPH_TOKEN=<az account get-access-token --resource https://graph.microsoft.com> python tests/build_copy.py --drive-id <drive id> --root "/phb-co-engine scratch/part-c-copy-<date>"`. The manifest it writes carries the structural fingerprints; nothing a flow writes is ever uploaded (the builder refuses those names).
2. **Build the image** in the production registry: `az acr build --registry <registry> --image phb-co-engine:<tag> --build-arg INCLUDE_LIBREOFFICE=false .` from the `phb-co-engine` root, then pull it and run `tests/test_compare_layout.py` and `tests/test_graph_root_jail.py` inside it — the tag is not the proof, the tests inside are.
3. **Recreate the job** from the filled spec with the new tag and the new `CO_COPY_ROOT`: `az containerapp job create -n phbplat-prod-co-compare -g <resource group> --yaml <filled spec>`; the spec's command is `infra/compare-job.sh` base64-encoded. Creating it is the owner's action.
4. `job show` to read the tag back, `job start`, then read
   `runs/<id>/compare-transcript.txt` in the copy, not the job log.
5. Delete the job and the copy when done, and add the run to the table above.

The runbook's four comparison-job symptoms (`runbook.md`, from *The
comparison job says `pristine inputs do not match`*) cover what each earlier
run hit.
