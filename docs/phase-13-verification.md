# Phase 13 Part B and C — the alerts: what was built, what was verified, what waits

**Status: BUILT 2026-11-02 on `feat/phase-13-alerts-HOLD`, BROUGHT UP TO
`main` 2026-12-08 (§ 7), NOT DEPLOYED, NO RULE HAS FIRED.** The branch was
held for five weeks, by the owner's instruction, while Phase 12 Part E's
shadow run got under way. Everything below is tagged the
inventory's way: **[observed]** was read from the live resources or run for
real, **[inferred]** is reasoning, **[decision]** is a choice made here or
asked of the owner.

Read first: `docs/PHASE-13.md` → *Part B* and *Part C*;
`docs/phase-12-part-e-plan.md` § 5 (the schedule mechanism Part A became) and
§ 10 (what PHASE-13 gets wrong); `runbook.md` → *Alerts (Phase 13 Part B)*.

---

## 1 · What is built

All in `infra/main.bicep` under *Alerts (Phase 13 Part B)*, behind
`enableAlerts` (default false), plus one job and one script:

| Piece | Resource | What it does |
|---|---|---|
| The destination | `alertActionGroup`, `<baseName>-alerts` | emails `alertContactEmails`; refuses to deploy with the list empty (`fail()`); common alert schema |
| Failure, per job | `jobFailedAlerts`, a loop over `alertFailureJobs` | `PHB job failed - <job>`: the job's execution logged `BackoffLimitExceeded` or `DeadlineExceeded` in the last thirty minutes; evaluated every five; stateless, actions muted thirty minutes |
| Silence, per scheduled job | `jobSilentAlerts`, a loop over `alertSilenceJobs` | `PHB job silent - <job>`: no `Completed` execution inside the lookback while the check band and the weekday say one was due; evaluated every fifteen minutes over a two-day window; stateless, muted six hours |
| An event-driven job's silence | `jobScalerFailedAlerts`, a loop over `alertScalerJobs` (one rule, `cipScalerFailedAlert`, until 2026-12-08) | `PHB job scaler cannot reach the database - <job>`: `KEDAScalerFailed` from that worker more than `alertScalerFailuresPer30Min` times in thirty minutes |
| The database | `dbAliveAlert` (sev 0), `dbStorageAlert` (sev 2) | `is_db_alive` Maximum under 1 for five minutes; `storage_percent` Average over `alertDbStoragePercent` for an hour |
| The web app | `appServerErrorsAlert` (sev 2) | `Requests` with `statusCodeCategory` 5xx, Total over `alertAppServerErrorsPer15Min` in fifteen minutes |
| The BAS collector's alert | `basCollectorCheckJob` + `infra/db-backup/collector-check.sh` | a half-hourly job from the backup image: psql reads `bas_ingest_runs`, exits non-zero when the newest `ok`/`partial` run is older than `basCollectorSilenceMinutes`; its failure rule is the collector's alert, its silence rule is the check's own |

The job lists are built from the same flags that create the jobs
(`enableCipWorker`, `enableKbWorker`, `enableBasReports`, `enableDbBackup`,
`enableBasCollectorCheck`, `enableCoShadow`), so no job exists without a
failure rule asking after it, no scheduled job without a silence rule and no
event-driven job without a scaler rule, and
`tests/deploy-guards.test.ts` → *Phase 13 Part B* holds every
`Microsoft.App/jobs` resource in the template to a place in those lists. The
job names are variables (`cipWorkerJobName` … `coClassifyJobName`; six on
2026-11-02, nine since 2026-12-08) so a rule can name a job whose resource
is not deployed.

Every number a person might change is a parameter: the three metric
thresholds, the scaler threshold, the silence lookbacks, the four UTC
band hours for the shadow jobs, the check's cron and threshold. The
parameters file carries only the two flags and the address list;
everything else has a default with its reason in the description.

Not built, by decision or by scope: an availability test on the web app
(§ 5); any change to the shadow jobs' crons; anything in `phb-bas`
(`docs/PHASE-13.md` keeps the collector's laptop dependency out of scope, and
this phase adds a watcher, not a mover); dashboards.

---

## 2 · What the live log actually says — the facts the rules rest on

**[observed, 2026-11-02, read-only from the production workspace with
`az monitor log-analytics query` and the Log Analytics REST API.]** Sixty days
of `ContainerAppSystemLogs_CL` for every job that has existed in the
environment (`cip-worker`, and the Part C and Part D by-hand jobs
`co-compare`, `co-step7`, `co-flowprobe`, since deleted):

| Event | `Reason_s` | `Type_s` | `ExecutionName_s` | `Log_s` shape |
|---|---|---|---|---|
| execution finished successfully | `Completed` | Normal | set | `Execution '<name>' for Job '<job>' has successfully completed` — or, on the Part C/D images, `Pod - <pod> has a succeeded container with name: <c>, exit code: 0, and reason: Completed`; both carry `Completed` |
| execution failed, retries exhausted | `BackoffLimitExceeded` | Warning | set | `Job has reached the specified backoff limit` |
| the cause beside it | `OOMKilled` | Warning | set | `… has a failed container … exit code: 137, and reason: OOMKilled` |
| the scaler could not poll | `KEDAScalerFailed` | Warning | empty | `error establishing postgreSQL connection: … connect: connection refused` |
| job-level noise | `SyncingSecretFromAzureKeyVault…`, `KEDAScalingDecision`, `ContainerAppReady`, … | Normal | empty | — |

`DeadlineExceeded` (the replica timeout) was **not** observed - no job has
timed out in this environment - and is in the failure query on the strength
of Microsoft's own troubleshooting post for Container Apps jobs, which
documents it as `Job was active longer than specified deadline`. It is the
one reason string in the rules that is inferred rather than read. **[inferred]**

Cross-checked against the execution history (`az rest` on the job's
`executions`): nine cip-worker executions, seven `Succeeded`, two `Failed`
(`59dgz` on 21 October, `hhjjr` on 22 October) - and the failure query,
rendered from the template and run over thirty days, returned **exactly
those two** and nothing else. **[observed]**

The `Executions` metric on `Microsoft.App/jobs` (with a `state` dimension)
exists and was **not** used for silence: a metric rule does not fire on
missing data, and a job that never ran emits no data point, which is the
case the silence rule exists for. The log query counts completions with an
aggregate that exists whatever happened - a job that logged nothing counts
0 - so a job that never ran is seen and not merely absent. **[decision]**
(As first written the query printed one row with `missed` 1 or 0. Its shape
changed on 2026-12-08 and its logic did not: § 7.)

---

## 3 · What was verified, and how

**The queries, rendered as the template renders them.** A script read
`jobSilentQuery` and `jobFailedQuery` out of `infra/main.bicep`, substituted
the placeholders the way the `replace()` chain does, and ran each against the
live workspace over a two-day timespan (the rule's `windowSize`). **[observed,
2026-11-02 15:32 UTC, a Monday]** The columns below are the silence query's
as it was written that day; § 7 has its present form.

| Rendered for | `missed` | `completedRuns` | `checkedNow` | Why that is right |
|---|---|---|---|---|
| `db-backup`, 26 h, always | 1 | 0 | true | the backup job does not exist yet; the rule is behind `enableDbBackup` and would not be deployed |
| `co-shadow-feed`, 2 h, 14-23 UTC weekdays | 1 | 0 | true | 15:32 on a Monday is in the band and no feed has ever run |
| `co-shadow-collect`, 8 h, 21-07 UTC weekdays | 0 | 0 | **false** | 15:32 is outside a band that wraps midnight: the wrap logic holds |
| `cip-worker`, 47 h, always | 1 | 0 | true | the last cip execution was 22 October |
| failure query, `cip-worker`, 2 days | — | 0 rows | — | no failure in the window; over 30 days, the two real ones |

**The collector check, for real.** `infra/db-backup/collector-check.sh` run
through the bash and psql on this machine against the test database, with
rows inserted by hand and then by `tests/db-backup-script.test.ts`:
**[observed]**

| State of `bas_ingest_runs` | Threshold | Exit | Log line |
|---|---|---|---|
| empty | 60 | 1 | `BAS COLLECTOR SILENT: no successful collector run is recorded at all (threshold 01:00:00)` |
| one `ok` run finished 4 min ago | 60 | 0 | `BAS collector ok: the last successful run finished at … (00:04:00 ago; threshold 01:00:00)` |
| the same | 3 | 1 | `BAS COLLECTOR SILENT: the last successful run finished at … (00:04:00 ago; threshold 00:03:00); the newest run of any status started at … with status ok` |
| `ok` 2 h ago, `failed` 1 min ago, `running` 30 s ago | 60 | 1 | `… the newest run of any status started at … with status running` |
| a `partial` run 4 min ago | 60 | 0 | ok |
| threshold `abc`, `0`, `-5`, empty, with an unroutable URL | — | 1 | `BAS_COLLECTOR_SILENCE_MINUTES must be a positive integer` before any connection |

**The template.** `az bicep build` and `az bicep lint` clean (Bicep 0.46.1
locally; CI installs the latest). The compiled ARM carries seven
`Microsoft.Insights` resources, every one conditional on `enableAlerts` (the
scaler rule on `enableCipWorker` as well), the two rule families as `copy`
loops over the job lists, and the check job conditional on
`enableBasCollectorCheck` running `[variables('dbBackupImage')]` with the
script path as its whole command. `tests/deploy-guards.test.ts` pins all of
it; `tests/db-backup-script.test.ts` pins the script and runs it.

**The live values the metric thresholds were set against. [observed,
2026-11-02]** `is_db_alive` 1.0 and `storage_percent` 13.3 over the last
day; `Requests` over seven days 1,613 × 200, 1,893 × 302, **146 × 500**, of
which 143 fell in two hours on 26 October during a run of revision restarts
(fifteen `ContainerStarted`, fifty-six `ReplicaUnhealthy` with the readiness
probe refused) while the custom domain was being bound, and 1 + 2 in two
hours on 30 October around a routine rollout. The 5xx threshold of 5 in
fifteen minutes fires on the first and not on the second.

---

## 4 · What has NOT been verified

- **The silence test's email, and Deployment two.** *(Rewritten on the
  evening of 2026-12-11; § 8 is what changed. Until 2026-12-10 this bullet
  read: no rule has been deployed, and none has fired. Until that evening:
  rules have fired in Azure and no email has been seen, both boxes open.)*
  `docs/PHASE-13.md`'s box *A forced failure produces an email alert* is
  **ticked**: forced, fired, and its email seen in the mailbox (§ 8). *A
  disabled job produces a silence alert within its window* stays **open**:
  the rule has fired since 2026-12-10 and every notification so far fell
  while the address was unverified, so no silence email has been seen.
  What was read earlier on 2026-12-11, read-only, before the cause was
  known:
  - `PHB job silent - <baseName>-bas-collector-check` first fired at 18:14
    UTC on 2026-12-10 and at every evaluation after it; the check job is
    parked and has completed nothing, which is the silence test's condition.
    The alert's history records *Action group … executed* at 18:14, 00:14,
    06:14 and 12:14 UTC, once per six-hour mute.
  - `PHB job failed - <baseName>-co-resp-classifier` fired at 16:40:26 UTC
    on 2026-12-11 for a real execution that failed at 16:38:55 with
    `BackoffLimitExceeded`: about ninety seconds, on a rule evaluated every
    five minutes. It was not forced; it was the classifier's first live run
    (`docs/PHASE-14.md` § 10).
  - `PHB job silent - <baseName>-co-resp-classifier` fired at 16:35:32 UTC,
    a minute after the job was created with no completed run, inside its
    hours: the first-day email `runbook.md` said to expect.
  - The action group's one email receiver is enabled and its address is
    `controlls@phb1899.com` letter for letter. No alert processing rule
    exists. No email from Azure Monitor had been seen in the mailbox (the
    owner's word), and this bullet said where the notifications went was
    with IT. They went nowhere: the address was unverified (§ 8).
  - **Not done:** Deployment two (the check job is still parked, by a
    command-line argument on every deployment since), and the time and
    subject of a silence email.
- **The shadow rules have never fired in Azure.** *(As written on
  2026-11-02: no shadow job had run, the bands were written from the crons,
  and "a false silence alert on the first weekday is a band to correct, not
  a job to fix".)* The jobs have run since 2026-12-01 and the bands were
  replayed against their first week on 2026-12-08, before any deployment:
  the feed's holds, the collector's was an hour too long and is corrected
  (§ 7).
- **`DeadlineExceeded`** is in the failure query from documentation, not from
  this environment's log (§ 2).
- **The email itself has been seen once, for one failure rule** (§ 8; this
  bullet read *has not been seen* until 2026-12-11). The common alert schema
  puts the rule's name in the subject, after `Fired:Sev1 Azure Monitor
  Alert` and before the time the alert fired, and the body carried what was
  expected of it. A silence rule's email and a metric rule's have not been
  seen.
- **`fail()` on an empty address list** compiles and is in the ARM as a
  conditional expression; whether ARM evaluates it only when the action group
  is deployed (the condition true) is the documented behaviour of conditional
  resources and was not exercised with a deployment.
- **The cost** is list price from third-party summaries; the first bill
  replaces it (`runbook.md` → *What the alerts cost*).

---

## 5 · Decisions

**Made here [decision], each reversible by a parameter or a line:**

1. **Silence is the absence of `Completed`, not the presence of anything
   else** - the query returns a row exactly when a completed execution was
   due and missing. (`docs/PHASE-13.md` → *Alert on absence of
   success, not presence of failure*.)
2. **One failure rule per job, not one rule for all jobs with a dimension
   split**, so that the email subject names the job as PHASE-13 asks; the
   cost is a rule per job, about fifty cents a month each.
3. **Failure and silence rules are stateless with muted actions** (thirty
   minutes; six hours), so a failure is one email and a silence is a reminder
   four times a day, and neither sends a *Resolved* mail for a job nobody
   fixed. The metric rules are stateful because *the database is back* is
   worth a mail.
4. **The BAS collector's alert is a job whose failure is the alert**, from
   the backup image, because Azure Monitor reads logs and metrics and the
   collector's heartbeat is a table. It runs as the administrator through the
   same `DATABASE-URL` reference the backup holds; nothing about the
   collector or its role changed.
5. **`partial` counts as a run that happened**; Collection Health is where a
   partial run is read.
6. **The job names became variables** in the template, so the rules can name
   a job without reading a resource that may not be deployed; no name
   changed.

**Decided by the owner on 2026-11-02:**

1. **The address is `controlls@phb1899.com`** - the Controls shared mailbox
   the building-automation side already uses (two L's). It belongs in the
   gitignored `infra/main.parameters.json` as `alertContactEmails` - this
   line said it had been set there on 2026-11-02, and on 2026-12-08 the file
   carried no such entry (§ 7) - and never in the template or the example
   file, which name no organisation. It is a shared mailbox, not a person's
   inbox. Since 2026-11-17 it is also the mailbox BAS report email is built
   to send **from**, through its own app registration (`CLAUDE.md` → *Reports,
   Phase 4, the email half*); an alert is sent **to** it by Azure Monitor,
   not by the platform, and the two do not meet. **Nothing in
   the platform reads it** [observed, 2026-11-02]: a search of this
   repository and `phb-bas` for the address finds nothing, the only mailbox
   the platform reads is `CO_MAILBOX` (`changeorder@phb1899.com`, by
   configuration), and the Graph app's ApplicationAccessPolicy denies every
   other mailbox.
2. **No availability test on the web app.** The 5xx rule sees errors the
   ingress counted; it cannot see the app returning nothing (environment
   down, a cold start that times out). An Application Insights standard test
   pinging `/api/health` every five minutes would, and would also keep a
   scale-to-zero app warm around the clock - `minReplicas: 0` is a deliberate
   choice in the template. Left out.
3. **`docs/PHASE-13.md` corrected** on the three items of § 6 below (the
   Part A job list, the sequence diagram's cutover line, the key line), each
   marked in place with the date and the source.

---

## 6 · Where `docs/PHASE-13.md` and the Part E plan disagree

`docs/phase-12-part-e-plan.md` § 10 already lists nine corrections to
PHASE-13. Read against what this part built, the ones a reader of PHASE-13
would act on wrongly, left **unchanged in PHASE-13** for the owner:

| PHASE-13 says | What is true, and where | What this part did |
|---|---|---|
| Part A: *two* Container Apps Jobs, `intake-scrub` at 07:00/12:00 and `response-classifier` at 08:00/13:00, ordered | three jobs, feed/collect/classify, on the Part E plan's crons, with no ordering requirement during the shadow (plan § 5, § 10 items 2 and 5); Part A was delivered by Part E's E5 | wrote the silence rules for the three jobs that exist |
| *At cutover the schedule itself doesn't change* (the sequence diagram) | cutover is a code change, a new image and the repoint, in that order (`docs/PHASE-14.md` 1.2, 3.1); PHASE-13's own paragraph below the diagram already says so, the diagram does not | nothing |
| *12 A–D … (D: key wired 2026-10-01)* | that is the BAS key; Change Orders' key is `CO-ANTHROPIC-API-KEY` since 2026-10-16 and reaches the job, not the web app | nothing |
| Part B: *one rule per job, window matched to its schedule (roughly: no successful run in the last N hours during weekdays)* | built as written, with the window as a lookback plus a check band, because *during weekdays* alone would ask about Sunday on Monday morning | the band parameters, § 1 |
| Part B: *Test both paths deliberately* | not possible before merge and not done | § 4 |
| Part C: *the DST decision* | decided for the window by the Part E plan § 5; PHASE-14 3.5 inherits it | wrote it into the runbook as the window's decision, not a new one |
| *Dependencies: Phase 12 Part C — the container exists* | true, and Part D's image is what the jobs run | nothing |

The first three rows were applied to `docs/PHASE-13.md` on 2026-11-02 (the
sequence diagram, Part A, and the acceptance boxes Part E closed), each with
the date and `docs/phase-12-part-e-plan.md` § 10 as the source. The rest of
§ 10 of the Part E plan stands beside it for the write-up.

---

## 7 · Brought up to `main` on 2026-12-08: what had moved, and every rule read back against the jobs' real history

The branch was held from 2026-11-02 to 2026-12-08 and `main` moved 171
commits under it. Everything in this section is **[observed]** on
2026-12-08 unless it says otherwise; sections 1 to 6 are the record of
2026-11-02 and are corrected in place only where a sentence had become
false.

### What had moved

| On `main` since 2026-11-02 | What it meant here | What was done |
|---|---|---|
| Three jobs added, each with a literal name: `kbWorkerJob` (Event), `basReportsSchedulerJob` (Schedule), `basReportsWorkerJob` (Event) | no rule for any of them. `infra/main.bicep` merged without a conflict, so git said nothing; this branch's own guard (§ 1) failed on the merged template, which is what it is for | three name variables; all three in `alertFailureJobs`; the scheduler in `alertSilenceJobs` with `alertBasReportsSchedulerSilenceHours` (1); the scaler rule made a loop, `jobScalerFailedAlerts` over `alertScalerJobs`, one rule per event-driven worker (`alertCipScalerFailuresPer30Min` became `alertScalerFailuresPer30Min`) |
| The nightly backup was turned on (2026-11-23), failed thirteen times, and was fixed (2026-12-04); its image is rebuilt by hand, and CI builds and exercises it | the documents here said *not yet turned on*; the collector check runs from that image | documents corrected. **The image must be rebuilt from a `main` that carries `collector-check.sh` before `enableBasCollectorCheck` is turned on** - an image built earlier has no such path |
| The shadow jobs exist and have run since 2026-12-01 | the shadow rules could be read against real executions for the first time | *The silence rules, replayed* below; one band corrected |
| `WHY-ITS-BUILT-THIS-WAY.md` had reached § 105 | § 77 was taken | the section is § 107 (106 is held by an open change) |
| The parameters file | § 5 said the address was set there on 2026-11-02. On 2026-12-08 the file carried no `alertContactEmails`, no `enableAlerts` and no `enableBasCollectorCheck` | § 5 corrected; the lines go in at `runbook.md` → *Testing the alerts*, step 1 |

Seven files conflicted: six documents and `tests/deploy-guards.test.ts`.

### The log, read back

Every terminal job event in the production workspace over the thirty days
to 2026-12-08 13:23 UTC - `Completed`, `BackoffLimitExceeded` or
`DeadlineExceeded`, with an execution name: 9,342 rows, the first of
2026-11-11.

| Job | `Completed` rows | `BackoffLimitExceeded` rows | When | What the failure rule would have done |
|---|---|---|---|---|
| `db-backup` | 10, all since 2026-12-04 20:58 | **13** | 2026-11-23 21:19 to 2026-12-04 08:41 | matched every one; about twelve emails at a thirty-minute mute. **Nobody was told for eleven nights; this is the rule that tells them** |
| `bas-reports-worker` | 20 | **1,446** | 2026-11-11 20:30 to 2026-11-12 13:55 | matched every one; an email each half hour for seventeen hours, about thirty-five |
| `co-shadow-feed` | 82 | **17** | 2026-12-01 16:15 to 2026-12-02 19:45, hourly, behind the STOP file | one email an hour |
| `co-shadow-collect` | 23 | **5** | 2026-12-01 16:01 to 2026-12-02 16:01 | four or five emails |
| `bas-reports-sched` | 7,650 | 0 | - | nothing |
| `kb-worker` | 24 | 0 | - | nothing |
| `cip-worker` | 46 | 0 | - | nothing |

Three facts beside the table. **`DeadlineExceeded` appears nowhere** in the
thirty days, so it is still the one reason string taken from documentation
(§ 2). **A finished execution logs `Completed` twice**, about two and a half
minutes apart - first the execution's line, then the replica's, the two
shapes of § 2 - so the silence query's `completedRuns` counts two for each
execution; the rule asks only whether it is zero. And **two jobs
in the log are not in the template** (`co-readerprobe`, `co-trackerread`,
made by hand in November; the second failed twice): they have no rule,
because the lists are built from the template's flags, and a job made by
hand is watched by whoever made it.

### The silence rules, replayed

`jobSilentQuery`'s logic was written out in a script and evaluated every
fifteen minutes against the `Completed` rows above - the rule's own
frequency. It is a replay of the logic, not of Azure evaluating the rule.

| Rule | Replayed over | Evaluations | Read a missed run at | Reading |
|---|---|---|---|---|
| `db-backup`, 26 h, every hour of every day | 2026-12-05 00:00 to 12-08 13:15, since the fix | 342 | 0 | quiet while the job is healthy |
| the same | 2026-11-24 00:00 to 12-04 20:00, the failed nights | 1,041 | 1,041 | the job had completed nothing: an email every six hours from the day it was turned on |
| `co-shadow-feed`, 2 h, 14-23 UTC on weekdays | 2026-12-03 00:00 to 12-08 13:15 | 534 | 0 | the band is right |
| `co-shadow-collect`, 8 h, **21-07** UTC as first written | the same | 534 | **12**: 07:15, 07:30 and 07:45 on 3, 4, 5 and 8 December | **false, every one.** The 23:00 run had completed at 23:02 to 23:05 each night; from 07:05 an eight-hour lookback no longer holds it |
| `co-shadow-collect`, 8 h, **21-06** UTC | the same | 534 | 0 | the correction: `alertCoShadowCollectCheckToHourUtc` is 6 |
| `bas-reports-sched`, 1 h, every hour of every day | 2026-11-13 00:00 to 12-08 13:15 | 2,454 | 0 | the longest gap between two completions in twenty-six days was 12 min 20 s |

The band's last hour is safe by construction now, not by margin: the last
evaluation inside it is before 07:00, its lookback starts before 23:00, and
the 23:00 run cannot complete before it starts.
`tests/deploy-guards.test.ts` does that arithmetic from the cron's own hours
for both shadow jobs and fails on 7.

**The scaler rules.** `KEDAScalerFailed` over the same thirty days: one half
hour with any, 2026-11-17 04:30 UTC, three rows from `cip-worker` and three
from `bas-reports-worker`; none from `kb-worker`. A rule fires above four.

### The rendered queries, run again

All seventeen log queries, rendered from the merged template with the
production names and the template's defaults, run against the live
workspace over each rule's own window (2026-12-08 13:52 UTC, a Tuesday):
nine failure queries and three scaler queries returned no row; the silence
queries, in the form they had at that minute, returned one row each -

| Rendered for | `missed` | `completedRuns` | `checkedNow` |
|---|---|---|---|
| `bas-reports-sched`, 1 h | 0 | 11 | true |
| `db-backup`, 26 h | 0 | 2 | true |
| `bas-collector-check`, 3 h | **1** | 0 | true |
| `co-shadow-feed`, 2 h, 14-23 | 0 | 4 | false (13:52 is before the band) |
| `co-shadow-collect`, 8 h, 21-06 | 0 | 0 | false |

- so if the rules were deployed at that minute, exactly one would fire: the
silence of a check job that does not exist yet. That is the forced-silence
test, and why it is run with the job's schedule parked (`runbook.md` →
*Testing the alerts*).

### The silence query, rewritten to start from its table (same day)

**Why.** The query above was `let` statements ending in `print missed =
...`, with `missed` as the rule's measure. Microsoft's guidance for alert
queries says they "should always start with a table"; the pages on writing
and troubleshooting log alert rules say nothing either way about `print`;
and the one check that looked like evidence was not. `az deployment group
validate` had answered `Succeeded` for this template with the alert
parameters on - and answered `Succeeded` again, forty-nine resources
validated, for a copy whose silence query had an unbalanced parenthesis.
**ARM's preflight does not read a rule's query**, so a deployment is the
first thing that does, and the first deployment is the one the two
acceptance tests ride on. The query was changed to the shape the guidance
describes instead of finding out then. **[observed: the validate result.
Inferred: nothing about whether the first form would have been refused.]**

**What changed, and what did not.** The query starts from
`ContainerAppSystemLogs_CL`, takes its lookback as a literal in `ago()`,
counts completions with a `summarize` that has no `by`, and keeps the row
only where the first form said `missed` 1; the rule counts rows above zero,
as the failure rule does, and has no measure column. The band, the weekday
test on the start of the lookback, the lookbacks and every parameter are
the same expressions.

**Both forms, the same moment, the live workspace** (2026-12-08 14:14 UTC,
hour 14, each over the rule's two-day window). The table-first form must
return its one row exactly where the first form reads `missed` 1, and no
row everywhere else:

| Rendered for | First form: `missed`, `completedRuns`, `checkedNow` | Table-first form |
|---|---|---|
| `bas-reports-sched`, 1 h, always | 0, 12, true | no row |
| `db-backup`, 26 h, always | 0, 2, true | no row |
| `bas-collector-check`, 3 h, always | **1**, 0, true | **one row** |
| `co-shadow-feed`, 2 h, 14-23, weekdays | 0, 4, true | no row |
| `co-shadow-collect`, 8 h, 21-06, weekdays | 0, 0, false | no row |
| forced: nothing logged, band 14-14 (holds the hour) | **1**, 0, true | **one row** |
| forced: nothing logged, band 15-16 (does not) | 0, 0, false | no row |
| forced: nothing logged, band 14-13 (wraps, holds the hour) | **1**, 0, true | **one row** |
| forced: nothing logged, band 16-12 (wraps, does not) | 0, 0, false | no row |
| forced: nothing logged, weekdays only, 3 h (starts Tuesday) | **1**, 0, true | **one row** |
| forced: nothing logged, weekdays only, 47 h (starts Sunday) | 0, 0, false | no row |
| forced: completions present, band 14-13 (wraps, holds the hour) | 0, 12, true | no row |
| forced: completions present, weekdays only, 1 h | 0, 12, true | no row |

Thirteen pairs, no disagreement. "Nothing logged" is the collector check
job, which is in the template and has never existed, so the workspace holds
no line for it at all: the case a `summarize` with a `by`, or a plain row
count, would answer with no row. Each row returned carried
`completedRuns` 0, the hour, and the start of the lookback.

**Rendered again from the committed template** (14:22 UTC): nine failure
queries and three scaler queries, no row; four silence queries, no row; the
collector check's, one row - the same single rule that would fire.

### The template and the tests

`az bicep build` and `lint` clean. `tests/deploy-guards.test.ts` and
`tests/db-backup-script.test.ts`: 159 tests pass, the collector check run
for real against `main`'s rewritten `backup.sh`, whose parser it sources.
Eleven mutations of the template each fail exactly one Phase 13 test: the
Knowledge Base worker out of the failure list, the Reports scheduler out of
the silence list, the Reports worker out of the scaler list, the collector's
band back to 7, a job given a literal name again; and, for the silence
query, a `by` on its count, the row kept whether or not a run was missed,
the weekday decided on now, a `let` in front of the table, the lookback
computed instead of written as a literal, and the rule back to a measure
column.

A read-only `what-if` against production, with the owner's parameters file
as it stood and the four test parameters on the command line (`enableAlerts`,
`alertContactEmails`, `enableBasCollectorCheck`, the parked
`basCollectorCheckCron`): **22 resources created** - the action group, three
metric rules, nine failure rules, five silence rules, three scaler rules and
the collector check job - and, compared line for line with a what-if of
`main`'s own template on the same parameters, **no other difference**: no
resource deleted, nothing changed under the app or any existing job.

### What this section does not prove

Section 4 stands, less its second item: nothing is deployed, no rule has
fired, no email has been seen, and the two acceptance boxes are open. The
replay does not model the minutes a log row takes to reach the workspace; a
row that arrives late can only make a silence rule read a missed run where the
replay did not, and the feed's lookback holds about an hour of slack after
each run against that. The scaler threshold is one half hour of evidence.
And the forced-failure command in the runbook is the shape Azure's REST
reference gives for starting an execution with its template replaced; it
had not been run against this environment. Nor has Azure been seen to
accept one of these rules: the queries run against the workspace through
the query API, the template compiles and validates, and neither is the
alert service reading a rule. The first deployment with `enableAlerts` on
is the first time it does, and a rule refused there fails that deployment
at the rule, with every resource created before it left in place.

---

## 8 · The first email: an unverified address, and the forced failure (2026-12-11)

Every time below is UTC on 2026-12-11 and was read from Azure, except where
it says *the owner's word*.

### Why a day of alerts reached nobody

The deployment of 2026-12-10 created the action group with one email
receiver, `controlls@phb1899.com`. Azure Monitor sent that address a
verification email and, until it was answered, nothing else. The email
arrived on the Thursday and was found on the Friday, after the thirty
minutes it allows (the owner's word). Meanwhile the rules fired and each
alert's history recorded *Action group … executed*: at 18:14 on the 10th,
00:14, 06:14 and 12:14 for the parked check job's silence, and 16:40:26 for
the classifier's real failure. None produced an email.

Nothing read on the morning of the 11th said why. The receiver's `status`
was `Enabled`, the address was right, there was no alert processing rule,
and the conclusion written into this file and the runbook was that the mail
had been lost between Azure and the mailbox. A ticket went to IT for a
message trace. The conclusion was wrong.

The field that says it is `verificationStatus`, and it is returned only
under API version `2026-03-01-preview`. Read with `2025-09-01-preview`,
`2024-10-01-preview` and `2023-01-01` (the version the template deploys
with), the same receiver comes back without it:

```
"emailAddress": "controlls@phb1899.com",
"name": "email-0",
"status": "Enabled",
"useCommonAlertSchema": true,
"verificationStatus": "VerificationPending"
```

Azure's documentation (the *Action groups* page, as read that day): *"Email
addresses must be verified through a one-time passcode (OTP) within 30
minutes of saving the action group"*, *"If the passcode expires, open the
action group and select Resend"*, *"An unverified receiver can't receive
alert or test notifications after enforcement is active"*, and *"This
verification persists across all past and future action groups within the
same tenant."* The page names no API, CLI or template route to resend, and
the provider's operation list has none: write, delete and read on an action
group, and a test notification.

### The second verification email

| Time | What |
|---|---|
| 20:08:51 | The action group saved by hand with the receiver renamed `email-0` → `email-0b`: one `PUT` at `2023-01-01` carrying the group's location, tags, short name, enabled flag and the one receiver, same address. Read back: `email-0b`, `VerificationPending` |
| 20:18:55 | The receiver read `Verified`, polled every twenty seconds; the owner had answered the new email in the mailbox |

The portal's **Resend** was not tried. Whether a save that changes nothing
also sends a verification email was not tried either.

### The forced failure

`runbook.md` → *Testing the alerts*, step 3, as written: one execution of
`<baseName>-bas-collector-check` started through *Jobs - Start* with the
container's command replaced by `sh -c "echo forced failure for the alert
test; exit 1"`, the same image and resources, no secret.

| Time | What |
|---|---|
| 20:19:37 | The execution started (requested 20:19:34) |
| by 20:20:09 | Its status read `Failed` |
| 20:23:13.39 | `PHB job failed - <baseName>-bas-collector-check` fired, not suppressed |
| 20:23:13.58 | Its history: *Action group <baseName>-alerts executed (Configured on alert rule)* |
| 8:23:13 PM | The time in the subject of the email in `controlls@`: `Fired:Sev1 Azure Monitor Alert PHB job failed - <baseName>-bas-collector-check … at 12/11/2026 8:23:13 PM` (the owner's word; the middle of the subject was not copied) |

Three minutes and thirty-six seconds from the execution's start to the
alert, on a rule evaluated every five minutes. The job was read afterwards:
its command, its image and its parked schedule are what they were.

**The email's body** (the owner's word, the same evening): the alert's
name, its severity, the condition, the affected resource, the description,
the search query with a link to its results, the threshold and the value
measured - all present. The description is the rule's own, read from the
live rule that evening: *An execution of <baseName>-bas-collector-check
ended in failure (retries exhausted, or the replica timeout). The log line
in the alert names which. runbook.md -> Alerts -> "A job failed".* So the
email names the job, the condition and the runbook entry, which is the
third thing `docs/PHASE-13.md` asks of an alert. The body's text was not
copied into this record, and whether the results link opens for somebody
reading the shared mailbox was not tried.

**What this corrects in § 7:** the body for *Jobs - Start* in the runbook
had not been run against this environment. It has, and Azure accepted it as
written.

### What this proves, and what it does not

It proves one path end to end, once: a failed execution of one job, its
failure rule, the action group, and an email in the shared mailbox that
names the rule.

It does not prove:

- **The silence email.** The silence rule on the same job has fired since
  the 10th. All four of the action group's executions recorded for it fell
  before the address was verified. The first one after 20:18:55 is the
  first that can arrive, and nobody has reported it.
- **When the email arrived.** The subject carries the time the alert fired,
  which is Azure's; the time the message reached the mailbox was not
  recorded.
- **That the earlier notifications are gone.** None from 10 or 11 December
  has been reported as arriving late; nobody has said they looked.
- **That the receiver stays verified across the next template deployment**,
  which names it `email-0` again. The documentation says verification is
  the address's, tenant-wide. Read `verificationStatus` after that
  deployment (`runbook.md` → *Symptom: an alert receiver reads
  `VerificationPending`*).
- **Anything about the other twenty-three rules' emails.** They share the
  action group, and that is the argument, not an observation.

**Still to do:** see a silence email and record its time and subject;
Deployment two, the owner's, which un-parks the check job; then tick the
second box in `docs/PHASE-13.md`.

---

## Related

- `docs/PHASE-13.md` — the specification, with the corrections above beside it
- `docs/phase-12-part-e-plan.md` § 5, § 10, § 15 (*Phase 13 Part B* and *Part
  C* as work done during the window)
- `docs/PHASE-14.md` 0.2, 3.2, 3.5
- `runbook.md` → *Alerts (Phase 13 Part B)*; *Nightly database backup*;
  *Cost Intelligence worker in Azure*; *The change-order shadow run*
- `WHY-ITS-BUILT-THIS-WAY.md` § 107
- `tests/deploy-guards.test.ts` → *Phase 13 Part B*;
  `tests/db-backup-script.test.ts` → *the collector check*
