# Architecture

How the pieces fit: what runs where, how a request gets through, which identity
may touch what, and what runs on a schedule. Written 7 December 2026 from the
code, the template and the running system, for someone who has never seen any
of it.

This file describes; it does not argue. *Why* a thing is the way it is lives in
`WHY-ITS-BUILT-THIS-WAY.md`. *What to do when it breaks* lives in `runbook.md`.

Where a value was read from the running system rather than from the
repository, it says so and gives the date. The running system can drift from
the repository; `runbook.md` → *A template what-if shows the container app
losing a secret, gaining blank variables, or changing its probes* is what that
looks like.

---

## 1 · The whole system on one page

```mermaid
flowchart TB
  user["Employee's browser"]

  subgraph azure["Azure, one resource group, region eastus2"]
    app["Web app<br/>Next.js on Container Apps<br/>platform.phb1899.com"]
    jobs["Container Apps Jobs<br/>(table in section 5)"]
    db[("PostgreSQL 17<br/>one database")]
    kv["Key Vault<br/>secrets by reference"]
    acr["Container registry<br/>images"]
    blob["Blob storage<br/>nightly dumps"]
  end

  subgraph m365["Microsoft 365"]
    entra["Entra ID<br/>sign-in and app tokens"]
    mailbox["changeorder@phb1899.com<br/>mailbox"]
    sp["SharePoint<br/>AI Sandbox site and others"]
    flows["11 Power Automate flows"]
  end

  subgraph outside["Outside Azure"]
    laptop["One Windows laptop<br/>rollback only since 2026-12-11<br/>its 2 tasks disabled"]
    officepc["Office PC<br/>BAS collector (phb-bas)"]
    jace["Building controllers"]
    anthropic["Anthropic API"]
    github["GitHub Actions<br/>CI and deploy"]
  end

  user -->|"HTTPS"| app
  user -->|"sign in"| entra
  app --> db
  app -->|"Graph"| mailbox
  app -->|"Graph, read"| sp
  app --> anthropic
  jobs --> db
  jobs -->|"Graph: the change-order engine<br/>reads and writes files"| sp
  jobs --> anthropic
  jobs --> blob
  kv -.->|"secret references"| app
  kv -.-> jobs
  acr -.->|"images"| app
  acr -.-> jobs
  github -->|"build, migrate, roll out"| azure

  jace --> officepc -->|"every 15 min"| db
  laptop -.->|"rollback only"| sp
  sp -->|"sentinel file appears"| flows
  flows -->|"create DRAFTS, never send"| mailbox
```

Four things to take from the picture:

1. **One app, one database.** Every module is a folder in the same Next.js
   app and a set of tables in the same PostgreSQL database. There are no
   services to call between modules.
2. **Background work is Container Apps Jobs.** Each job is the same
   repository (or `phb-co-engine`) in a different image. A queue is a table;
   there is no message broker.
3. **The change-order automation is not part of the platform.** The engine,
   the flows and SharePoint were there first and run without the platform.
   Since 2026-12-11 the engine runs as two jobs in the platform's Azure
   environment, from its own repository and as its own identity; the laptop
   it ran on is the rollback.
   The platform is a second way to read the mailbox and send the drafts the
   flows create. The platform and the automation never call each other; both
   talk to Exchange and SharePoint.
4. **The BAS collector is not in this repository.** It lives in `phb-bas` and
   runs on the office PC. The database is the only thing the two share.

### Three repositories

| Repository | Holds | Runs |
|---|---|---|
| `phb-platform` (this one) | The web app, every module, the schema and migrations, the job scripts, the Bicep template, CI | Azure: the web app and six of the jobs |
| `phb-co-engine` | The change-order engine (`run_workflow.py`), the classifier (`co_classifier/`), the shadow-run tooling (`co_shadow/`) | Azure: the two live change-order jobs since cutover on 2026-12-11, and the shadow-run jobs until they are deleted |
| `phb-bas` | The BAS collector, Grafana dashboards, the `bas-mcp` server, the office PC's backup scripts | The office PC |

A file missing from this repository is not missing from version control. Check
the other two before concluding that.

---

## 2 · How a request gets through

Every page and every API route passes the same checks in the same order. The
order matters: each layer assumes the one before it ran, and **the last layer
is the security boundary**, not the first.

```mermaid
sequenceDiagram
  participant B as Browser
  participant M as middleware.ts (edge)
  participant S as AppShell (pages only)
  participant R as Page or API route
  participant G as lib/authz/guard.ts
  participant D as PostgreSQL
  participant X as Graph / Anthropic

  B->>M: any request
  Note over M: Is there a session cookie at all?<br/>No: pages redirect to /signin,<br/>API routes get 401 JSON
  M->>S: page request
  Note over S: active employee? profile complete?<br/>builds the sidebar from grants
  S->>R: render the page
  M->>R: API request (no AppShell)
  R->>G: requireModuleAccess("module-key")
  G->>D: read the employee and the grant, now
  D-->>G: row or nothing
  G-->>R: ok, or a denial
  Note over R: denial: 401 / 403 / 404 and stop
  R->>D: the module's own work
  R->>X: only where the module needs it
  R-->>B: { data } or { error: { code, message } }
```

### Layer by layer

| Layer | File | What it decides | What it does not decide |
|---|---|---|---|
| Middleware | `middleware.ts` | Whether a session cookie exists. Public paths: `/signin`, `/unauthorized`, `/api/auth/*`, `/api/health`. It also stamps `x-phb-page-request` so Home can tell a person's page load from a background poll | Whether the person may see anything. Its own comment says it is "a convenience redirect, not a security boundary" |
| Shell | `components/app-shell.tsx`, used by `app/(modules)/layout.tsx` and `app/(platform)/layout.tsx` | Sends a disabled employee to `/unauthorized`, an unsigned-in one to `/signin`, an incomplete profile to `/onboarding`. Builds the sidebar from the employee's grants | Module access. A page with no guard of its own would render for anyone signed in |
| Page | `app/(modules)/<key>/page.tsx` | Calls `requireModuleAccess("<key>")` and returns `notFound()` on a denial | |
| API route | `app/api/modules/<key>/**/route.ts` | Calls the same guard, through a wrapper where the module has one, and answers with `denialResponse` | |
| Guard | `lib/authz/guard.ts` | **The boundary.** Reads the employee row and the grant from the database on every call | |

The guard functions, each building on the one before:

```
requireAuthenticated   a valid session that maps to an employee row
  requireEmployee        ... who is active and has completed their profile
    requireModuleAccess    ... and holds a grant for this module
      requireModuleAdmin     ... with the grant's is_module_admin flag
    requireAdmin           ... and is a platform admin (employees.is_platform_admin)
```

The session token holds the person's Entra object id and nothing about access.
Grants are read from the database each time, so a revoked grant stops working
on the person's next request, not at their next sign-in.

### What a denial looks like from outside

`lib/authz/http.ts` → `denialResponse`:

| Denial | HTTP | Why that status |
|---|---|---|
| `unauthenticated`, `session_expired`, `employee_inactive` | 401 | |
| `profile_incomplete`, `not_admin` | 403 | The person exists and is told plainly |
| `no_grant`, `not_module_admin` | **404** | Someone without a grant is not told the module exists |

Every API response has one of two shapes, from `lib/api/response.ts`:
`{ "data": ... }` or `{ "error": { "code": "...", "message": "..." } }`.

### Route wrappers

Most modules wrap the guard so a route cannot forget it. When you add a route
to a module, use that module's wrapper:

| Wrapper | File | Adds |
|---|---|---|
| `withAdmin` | `lib/admin/route-helpers.ts` | `requireAdmin`. A test discovers every `/api/admin/*` route and fails if one calls the guard directly |
| `withMailbox` | `lib/modules/change-orders/mail/route-helpers.ts` | The Change Orders grant, input validation, then the mailbox connection |
| `withReview` | `lib/modules/change-orders/review/route-helpers.ts` | The same for the Needs Review routes |
| `withBas`, `withBasSettings` | `lib/modules/bas/route-helpers.ts` | The BAS grant; the second also requires module admin |
| `handleWrite` | `app/api/modules/freeze-protection/handle.ts` | The Freeze Protection grant, a strict request schema, and the error-to-status map |

One route is deliberately outside the session check:
`…/messages/{id}/inline-images/{attachmentId}`, which serves a picture inside
an email to a sandboxed frame that cannot send a cookie. It is protected by a
signed, one-hour link instead (`withInlineImageLink`;
`WHY-ITS-BUILT-THIS-WAY.md` § 82, the first of the two sections with that
number).

### Signing in

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as auth.ts (Auth.js)
  participant E as Entra ID
  participant L as lib/auth/signin.ts
  participant D as PostgreSQL

  B->>A: /api/auth/signin
  A->>E: redirect to Microsoft
  E-->>A: code
  A->>E: exchange the code (production: managed-identity assertion, no secret)
  E-->>A: id token
  A->>L: applyLoginGate(profile)
  Note over L: right tenant? allowed email domain?<br/>not a guest account?
  L->>D: find the employee by Entra object id, then by email
  Note over L,D: none: create one with ZERO grants<br/>and write a login.first audit row
  L-->>A: allow, or deny (audited as login.denied)
  A-->>B: session cookie (a JWT)
```

- **Nobody creates accounts.** The first sign-in creates the employee row.
  There is no create-employee route, and a test asserts there never is one.
- **Signing in grants nothing.** An admin switches modules on per person at
  Admin → Employees.
- **The first admins come from `BOOTSTRAP_ADMIN_EMAIL`**, applied by
  `prisma/seed.ts` and at first sign-in. Nothing else can make the first
  admin, and the platform refuses to leave zero active admins.
- **Production carries no sign-in secret.** The token exchange is
  authenticated by the managed identity (`lib/azure/managed-identity-assertion.ts`).
  A developer's machine uses a client secret in `.env.local`.

---

## 3 · Where the code lives

```
app/
  (platform)/            Home, Admin, Profile. Not modules; no grant needed beyond sign-in
  (modules)/<key>/       One folder per module's pages. The folder name IS the module key
  api/
    admin/               Platform admin routes, all through withAdmin
    modules/<key>/       One folder per module's API routes
    auth/, health/, me/, onboarding/
  signin/, onboarding/, unauthorized/
components/
  app-shell.tsx          The frame every signed-in page renders inside
  sidebar.tsx            Built from the employee's grants
  ui/                    The shared kit: Button, Table, Field, PageFrame, ...
lib/
  authz/                 The guard and its HTTP mapping
  auth/                  The sign-in gate and the Entra provider
  audit.ts               writeAuditEvent and the list of every audit action
  admin/                 The admin service, and audit-describe.ts (one sentence per action)
  env.ts, env-names.ts   Every environment variable, validated; names only in the second
  azure/, mail/, sharepoint/   Shared credentials and Graph clients
  modules/<key>/         Each module's services. Pages and routes call these; nothing else
prisma/
  schema.prisma          Every table
  migrations/            Applied to production by the deploy job, in order
  seed.ts, seed-dev.ts   Reference data; a fixture of people for development
scripts/                 Job entry points (*-worker.ts, *-scheduler.ts), verification scripts, role SQL
infra/
  main.bicep             Every Azure resource
  main.parameters.example.json
  db-backup/             The backup job's image
tests/                   One Vitest suite, against a real PostgreSQL
.github/workflows/       ci.yml and deploy.yml
```

Modules, by key:

| Key | Name | Built by | Background work |
|---|---|---|---|
| `change-orders` | Change Orders | Mahi | None in this repository. The engine and classifier are `phb-co-engine` |
| `bas` | Building Automation | Mahi | The Reports scheduler and worker. The collector is `phb-bas` |
| `cost-intelligence` | Cost Intelligence | Karthik | The CIP worker |
| `knowledge-base` | Knowledge Base | Karthik | The KB worker |
| `freeze-protection` | Freeze Protection | Karthik | None |

Home, Admin and Profile are the platform itself, not modules: they have no
row in `modules` and no grant.

---

## 4 · The database

One PostgreSQL 17 Flexible Server, one database, with the `vector` extension
(the Knowledge Base needs it, so every copy of the database does, restored
copies included).

| Who connects | As | Can do | Where the credential lives |
|---|---|---|---|
| The web app and every platform job | The server's administrator | Everything | Key Vault secret `DATABASE-URL`, by reference |
| The deploy workflow, for migrations only | The administrator | Everything | GitHub secret `PRODUCTION_DATABASE_URL` |
| BAS Analyze's model-written `SELECT` | `bas_analyze` | Read an allowlist of `bas_*` tables and views, in a read-only transaction | Key Vault secret `BAS-ASK-DATABASE-URL` |
| The BAS collector on the office PC | `bas_collector` | Insert and update `bas_*` data tables, nothing else | The office PC's own `.env`, in no repository |
| Grafana and the `bas-mcp` server (`phb-bas`) | A read-only role | Read `bas_*` | `phb-bas` |

Table prefixes say who owns a table: no prefix is the platform's own
(`employees`, `modules`, `module_grants`, `audit_events`, …); `bas_`, `cip_`,
`kb_`, `fp_` and `co_review_` belong to the module. `docs/05-database-and-sources.md`
has the rules for what goes in a migration and what goes in a seed.

Two rules that have each cost an outage when broken:

- **A new `bas_*` table needs a grant line in the role scripts and a re-run of
  them on production.** CI checks the line; nothing can check the re-run.
  `runbook.md` → *The collector stops on "permission denied" for a bas_\* table
  or sequence*.
- **The database must never be stopped.** The building controllers overwrite
  their own history after about 42 hours; past that, this database is the only
  copy. `HANDOVER.md` § 2.

**There is no mail in the database.** Message bodies, attachments and the
Needs Review notes are read from Exchange and SharePoint when asked for and
never stored. Tables hold ids, who and when.

---

## 5 · Background work: every job and its schedule

All jobs are Container Apps Jobs in the same environment as the web app, run
as the same managed identity, and read the same database. Each is switched on
by a boolean in the template's parameters file. Names are
`<baseName>-<suffix>`; in production `baseName` is `phbplat-prod`.

Times in the *Trigger* column are **UTC**, because that is what a Container
Apps cron means. New York is UTC−5 in winter and UTC−4 in summer.

| Job (suffix) | Flag | Trigger | What it does | Image, and who builds it | Code |
|---|---|---|---|---|---|
| `bas-reports-sched` | `enableBasReports` | Cron. Template default `*/15 * * * *`; the running job read `*/10 * * * *` on 2026-12-07 | Queues one run for each report that is due; pauses reports whose owner is disabled; then the point passes (automatic role and equipment assignment, dead-copy hiding, measured intervals), retention and the 15-day purge; fails runs stuck in the queue | `bas-reports:<sha>`, built by `deploy.yml` on every merge | `scripts/bas-reports-scheduler.ts` |
| `bas-reports-worker` | `enableBasReports` | Event: rows waiting in `bas_report_runs`, PDFs to render, emails due. At most two at once, 30 minutes each | Runs the report engine, prints the PDF with headless Chromium, sends report email when its gate is open | The same image | `scripts/bas-reports-worker.ts` |
| `cip-worker` | `enableCipWorker` | Event: rows queued in `cip_runs`. At most three at once, one hour each | Runs a Cost Intelligence skill on a project's bid documents and writes the output to SharePoint | `cip-worker:<sha>`, built by `deploy.yml` | `scripts/cip-worker.ts` |
| `kb-worker` | `enableKbWorker` | Event: a sync or a source check queued, or the daily check due (from 06:00 New York). Four hours at most | Reads the Knowledge Base library in SharePoint, extracts and chunks documents, writes embeddings | `kb-worker:<sha>`, built by `deploy.yml` | `scripts/kb-worker.ts` |
| `db-backup` | `enableDbBackup` | Cron `30 8 * * *` (03:30 New York in winter) | `pg_dump` of the whole database to blob storage, verified, kept 90 days | `db-backup:pg17`, **built by hand**; no workflow builds it | `infra/db-backup/backup.sh` |
| `bas-collector-check` | `enableBasCollectorCheck` | Cron `*/30 * * * *` | Reads the newest successful collector run in `bas_ingest_runs` and exits non-zero when it is over an hour old, so that its failure alert is the collector's alert. In the template; created by the first alerts deployment (section 9) | The backup's image, `db-backup:pg17`, **built by hand** | `infra/db-backup/collector-check.sh` |
| `co-shadow-feed` | `enableCoShadow` | Cron `45 11-22 * * 1-5` | Part E shadow run: reads the live change-order tree read-only, copies new items to a scratch copy, runs the cloud classifier on the copy | `phb-co-engine:<tag>`, **built by hand** from `phb-co-engine` | `phb-co-engine` → `co_shadow/` |
| `co-shadow-collect` | `enableCoShadow` | Cron `0 16,21,23 * * 1-5` | Compares what the cloud classifier decided with what the laptop decided, writes the daily report | The same image | `phb-co-engine` → `co_shadow/` |
| `co-classify` | `enableCoShadow` | Manual | One classifier pass against the copy, started by a person | The same image | `phb-co-engine` → `co_classifier/` |
| `co-intake-scrub` | `enableCoLive`, **on since cutover, 2026-12-11** | Cron `0 12,17 * * 1-5` | The production intake engine on the live change-order tree: the laptop's `co-intake-scrub` task moved to Azure. Never beside the laptop's tasks | The same image, built from the cutover commit | `phb-co-engine` → `run_workflow.py`, `infra/co-intake-job.sh` |
| `co-resp-classifier` | `enableCoLive`, **on since cutover, 2026-12-11** | Cron `0 13,18 * * 1-5` | The production response classifier, an hour after the intake: the laptop's `co-response-classifier` task, its Azure name shortened to fit 32 characters | The same image | `phb-co-engine` → `co_classifier/`, `infra/co-classifier-job.sh` |

Read on 2026-12-07, the resource group also held two manual jobs made by hand
on 2026-11-30 while proving the shadow reader's access (suffixes
`co-readerprobe` and `co-trackerread`). They are in no template, run only when
someone starts them, and can be deleted once the shadow window has closed.

**Created by the cutover deployment of 2026-12-11:** the two production
change-order jobs behind `enableCoLive` (the last two rows), the laptop's
schedule moved to Azure. The flag, the live root and the engine image's tag
are in the owner's parameters file. `docs/PHASE-14.md` § 10 is the record
of the day and `runbook.md` → *Cutover: turning the live engine on* has the
commands. **The shadow's three jobs above are still there** and run until a
person deletes them (`docs/PHASE-14.md` § 9 step 9).

**A flag turned off does not stop a job.** A template deployment leaves a
job the template no longer names exactly as it is, schedule included.
`runbook.md` → *How to pause a schedule deliberately* has the two ways
that do.

### What is scheduled and is not a job

| What | Where | When | Owner |
|---|---|---|---|
| BAS collector | Office PC, Windows Task Scheduler | Every 15 minutes | `phb-bas` |
| The laptop's two change-order tasks (`co-intake-scrub`, `co-response-classifier`) | The owner's laptop, scheduled AI tasks | **Disabled since cutover on 2026-12-11.** Kept as the rollback for a month; the two jobs in the table above do this work now | Whoever owns the platform |
| Power Automate flows | Microsoft's cloud | When a sentinel file appears, or mail arrives | The flows' owner. **Never modify them** |
| Browser polling | Each open tab | Mailbox and Needs Review count every 20 s; BAS screens every 60 s | The platform |

### How a queue works here

A job that is triggered by "an event" is watching a SQL query. The pattern is
the same in all three workers:

1. A person presses a button. The route writes a row with status `queued` and
   returns immediately.
2. The job's scaler runs a `SELECT count(*)` every few seconds. Above zero, it
   starts an execution.
3. The worker claims a row with `FOR UPDATE SKIP LOCKED`, does the work, and
   writes the result to the same row. A stalled claim is retried once and then
   failed with a reason.

Two consequences worth knowing. A worker that crashes at startup is restarted
by the scaler for as long as the count is above zero, so the Reports scheduler
also fails anything queued for an hour (`runbook.md` → *Reports: a run is
stuck or failed*). And **a job script must never import `lib/env.ts`**: that
file validates the web app's whole environment on import and the job does not
have it. Jobs read their variables through their own small reader; a test
walks each script's imports to hold this.

---

## 6 · The change-order pipeline, and where the platform touches it

The pipeline existed before the platform. `docs/02-existing-co-system.md` is
the reference; this is the shape.

```mermaid
flowchart LR
  pm["PM emails a CO form"] --> mailbox["changeorder@ mailbox"]
  mailbox --> f1["Flows: intake"]
  f1 --> sp["SharePoint tree<br/>CO Managment Process"]
  sp --> eng["Engine, a job in Azure<br/>run_workflow.py<br/>07:00, 12:00 New York"]
  eng -->|"writes scrub_result.json<br/>vendor_drafts.json"| sp
  sp --> f2["Flows: drafting"]
  f2 -->|"DRAFT emails"| mailbox
  mailbox --> human["A person reads each draft<br/>and sends it"]
  human -->|"Outlook, or the platform"| vendors["Vendors"]
  vendors -->|"replies"| mailbox
  mailbox --> f3["Flows: response capture"]
  f3 --> sp
  sp --> cls["Classifier, a job in Azure<br/>08:00, 13:00 New York"]
  cls -->|"classification_result.json,<br/>or a note in _needs_review"| sp
```

The safety model of the whole pipeline is one rule: **every outbound message is
created as a draft and sent by a person who has read it.** No flow sends.
The platform keeps that rule and adds nothing that could break it
(`CLAUDE.md` → *Hard prohibitions*).

What the platform does to this picture:

| The platform | Touches | Through | Can it write? |
|---|---|---|---|
| Mailbox tab | The mailbox: read, edit a draft, send one draft, reply, forward, move, delete to Deleted Items | The *Change Order Mail* app | Yes, to mail. Never more than one message per human action |
| Needs Review tab | The `_needs_review` folder in SharePoint | The `phb-platform-co-review` app | **No.** Read on that one folder; write answers 403. The tab's own state (trashed, done, replied) lives in the platform's database |
| Everything else in the pipeline | Nothing | | The mail app has no SharePoint permission at all |

### The move off the laptop (Phases 12 to 14)

The engine and the two scheduled tasks ran on one person's laptop until
2026-12-11. Moving them to Azure was the last large piece of work, done in a
strict order so that the laptop stayed the working system until the cloud
copy was proven.

| Part | What | State on 2026-12-11 |
|---|---|---|
| 12 A–B | Inventory; the engine put in version control; file access extracted behind one interface | Done |
| 12 C | The engine in a container, reaching SharePoint through Graph as its own identity; eight of eight fixture COs equivalent | Done 2026-10-28. `docs/phase-12-part-c-verification.md` |
| 12 D | The classifier as tested code with four model judgments | Done 2026-10-29. `docs/phase-12-part-d-verification.md` |
| 12 E | **Shadow run**: the cloud classifier runs against a copy, beside the laptop, and the two are compared every day | **Window closed.** Every exit condition held at the 23:00 UTC report of 10 December. The shadow jobs still run until a person deletes them. `docs/phase-12-part-e-verification.md` is the record and the authority |
| 13 | Alerts and silence rules for every job | Deployed 2026-12-10. The address was verified and the first email seen on 2026-12-11 (a forced failure); the silence email and the second test deployment are still owed; section 9 |
| 14 | **Cutover**: the production jobs take over and the laptop's tasks are disabled | **Done 2026-12-11.** `docs/PHASE-14.md` § 10 is the record, with what is still open. The laptop is the rollback for a month |

Since cutover, **the two live jobs are the only things in Azure that write to
the live change-order tree.** The engine's file store is confined to the root
it is given: the intake job's is the live folder, and the classifier's is
`Change Order Step 2` inside it. The shadow package still refuses a root
inside the live tree and writes only to its copy.

---

## 7 · Identities: every Entra app and what it may touch

There is **one managed identity**, `phbplat-prod-identity`. Every container
(the web app and every job) runs as it. On its own it can do three things in
Azure: pull images from the registry, read secrets from the Key Vault, and
write blobs to the backup container.

To reach Microsoft 365 it borrows the identity of an **app registration**. Each
registration trusts the managed identity through a *federated identity
credential*: the container asks Azure for a token as itself, presents it to
Entra, and receives a token as the app. **No secret is stored in Azure for any
of them**, and production refuses to start if one is set
(`CLAUDE.md` prohibition 7). A developer's machine uses client secrets in
`.env.local` instead, for the first two only.

```mermaid
flowchart LR
  mi["Managed identity<br/>phbplat-prod-identity"]
  mi -->|"federated credential"| sso["SSO app"]
  mi --> mail["Change Order Mail app"]
  mi --> rev["phb-platform-co-review"]
  mi --> basmail["phb-platform-bas-mail"]
  mi --> cip["Cost Intelligence app"]
  mi --> kb["Knowledge Base app"]
  mi --> eng["phb-co-engine"]
  mi --> rdr["phb-co-engine-reader"]

  sso --> s1["Sign employees in"]
  mail --> s2["ONE mailbox:<br/>changeorder@phb1899.com"]
  rev --> s3["ONE folder, read only:<br/>_needs_review"]
  basmail --> s4["Send from ONE mailbox:<br/>controlls@phb1899.com"]
  cip --> s5["Two SharePoint folders:<br/>skills, bid-document projects"]
  kb --> s6["The Knowledge Base library, read"]
  eng --> s7["The AI Sandbox site, write<br/>(code refuses the live folder)"]
  rdr --> s8["The live change-order folder,<br/>read only"]
```

| Registration | Used by | Permission | What fences it | Request in `runbook.md` |
|---|---|---|---|---|
| SSO | The web app, at sign-in | OpenID sign-in | The sign-in gate checks tenant, email domain and guest status in code | *What to ask IT for* → Requests 2, 3 and the second Request 5 (redirect URI) |
| Change Order Mail | The web app, Change Orders module | Graph `Mail.ReadWrite` and `Mail.Send`, application | An Exchange **ApplicationAccessPolicy** limits it to `changeorder@phb1899.com`. Without the policy it could read every mailbox in the company. No SharePoint permission, by design | Request 2; *`mail_access_denied` — the access policy* |
| `phb-platform-co-review` | The web app, Needs Review tab | `Files.SelectedOperations.Selected`, Read on one folder | The grant itself: read 200, write 403, the parent folder 404, proven as the app on 2026-11-30 | The first Request 5; `docs/needs-review-verification.md` |
| `phb-platform-bas-mail` | The BAS Reports worker job | Graph `Mail.Send` | Its own ApplicationAccessPolicy, limited to `controlls@phb1899.com`; and the `BAS_REPORTS_ALLOW_SEND` gate | Request 7; *Turning report email on* |
| Cost Intelligence app | The web app and the CIP worker | `Files.SelectedOperations.Selected` and `Lists.SelectedOperations.Selected`, on two folders | The grants. It adds new files in a project's `AI FILES` folder and replaces nothing | *Cost Intelligence* part |
| Knowledge Base app | The web app and the KB worker | The same two permissions, on one library, read | The grant | *Knowledge Base: what to ask IT for* |
| `phb-co-engine` | The two live change-order jobs since 2026-12-11, and the shadow-run jobs | `Sites.Selected`, Write on the AI Sandbox site | The file store is confined to the root it is given. Since cutover the store no longer refuses the live folder by name; the shadow package still does. It also carries one certificate, kept by decision (2026-11-02) | Request 4; *Decision — the `PnP.Powershell` certificate on `phb-co-engine` stays* |
| `phb-co-engine-reader` | The shadow feed job | Read on the live change-order folder | Read only, and the reader code makes only GET requests | Request 6 |
| GitHub deploy app (`phb-platform-github-deploy`) | `deploy.yml` | Azure roles on the resource group | Its federated credential names this repository's `production` environment and nothing else | Request 3a |

Client ids are not in this file. The ones a person needs are in `HANDOVER.md`
§ 4 and `runbook.md`; the rest are in the gitignored parameters file.

**Who creates and changes these: IT (Vitis Technologies).** Nobody on the
platform side can add a credential, a permission or a redirect URI to an app
registration. Every change is a ticket, and `runbook.md` → *What to ask IT
for, and when* holds the text of every one that has been sent.

### Other credentials

| Credential | Used for | Lives in | Expires |
|---|---|---|---|
| Anthropic key, BAS (`ANTHROPIC-API-KEY`) | Analyze, report sentences, trend summaries | Key Vault | Personal key linked to Jim: stops the day Jim leaves the organisation |
| Anthropic key, Change Orders (`CO-ANTHROPIC-API-KEY`) | The classifier, in the `phb-co-engine` jobs. The web app never reads it | Key Vault | The same |
| Anthropic key, Freeze Protection (`FP-ANTHROPIC-API-KEY`) | The equipment schedule import | Key Vault | See `runbook.md` → *What expires, and when* |
| Anthropic key, Knowledge Base (`KB-ANTHROPIC-API-KEY`) | Answers | Key Vault | The same |
| Anthropic key, Cost Intelligence (`ANTHROPIC-API-KEY-CIP`) | The CIP worker | Key Vault | The same |
| BAS credential key (`BAS-CREDENTIAL-KEY`) | Decrypts the stored controller logins | Key Vault, and the office PC | Never. It must be the **same bytes** in both places |
| Azure OpenAI | Knowledge Base embeddings | No key: the managed identity holds a role on the resource | |
| SSO client secret | Local sign-in only | Each developer's `.env.local` | 13 August 2028 |
| Graph client secret | Local mailbox access only | Each developer's `.env.local` | `runbook.md` → *What expires, and when* |

One key per module, and none falls back to another, so each can be billed,
limited and revoked alone. `ANTHROPIC_API_KEY` is the SDK's default variable
name, so a client built without an explicit key would silently run on the BAS
key; tests walk each module's source to forbid it.

---

## 8 · How code reaches production

```mermaid
flowchart LR
  dev["Branch<br/>feat/ fix/ chore/ ..."] --> pr["Pull request to main"]
  pr --> ci["ci.yml: five jobs"]
  pr --> review["Someone other than<br/>the author merges"]
  review --> main["main"]
  main --> deploy["deploy.yml"]
  deploy --> b["Step 1: build images in the registry"]
  b --> m["Step 2: prisma migrate deploy<br/>on the production database"]
  m --> r["Step 3: point the web app at the new image"]
  r --> h["Step 4: poll /api/health for 200"]
  h --> j["Step 5: point the worker jobs at their new images"]
```

Two workflows, in `.github/workflows/`:

**`ci.yml`** runs on every pull request and on every push to `main`. It needs
no Azure access and no secrets. Five jobs: `verify` (typecheck, lint, the
whole test suite against PostgreSQL with pgvector, then a production build);
`image` (the web image builds, runs as a non-root user, and answers
`/api/health`); `reports-image` (the Reports job image builds and prints a
PDF); `db-backup-image` (the backup image dumps, uploads and restores);
`infra` (the Bicep compiles).

**`deploy.yml`** runs on every push to `main`. **A merge is a production
deploy.** It does not wait for CI. It signs in to Azure with no secret
(GitHub's OIDC token, matched by a federated credential), builds the images,
opens the database firewall for the runner, applies migrations, closes the
firewall, moves the web app to the new image, and waits for the health check.
It then moves the worker jobs. It never runs the seed, never changes an
environment variable and never changes the Azure resources themselves.

**Changing the Azure resources is a third path, done by hand:** a template
deployment of `infra/main.bicep` with the gitignored
`infra/main.parameters.json`. It replaces the whole container app definition
with what the template says. `infra/README.md` → *Deploy* is the procedure.
Three rules, each learned from an incident:

1. Read every running image and pass it on the command line, or the template
   puts a stale image back.
2. Run `what-if` first. Any *Delete* line, or a scale change under the app,
   means the running system has drifted; reconcile before deploying.
3. A change made by hand in the portal is drift until the parameters file
   says the same thing.

So there are **two writers to the container app**: the workflow owns the image
and nothing else; the template owns everything else and the image too.
`WHY-ITS-BUILT-THIS-WAY.md` § 66.

### What a merge does not deploy

| Thing | How it gets to production |
|---|---|
| The `db-backup` image | A person runs `az acr build`. `runbook.md` → *After a change to the script or the image* |
| The `phb-co-engine` image for the live change-order jobs (and the shadow jobs while they exist) | Built by hand from `phb-co-engine`. For the live jobs the tag goes into `coEngineImage` and a template deployment points them at it: `runbook.md` → *Cutover: turning the live engine on* → *The image* |
| Anything in `infra/main.bicep` | A template deployment |
| A Key Vault secret's value | A person, with `az keyvault secret set`. `runbook.md` → *Secrets set by hand in Key Vault* |
| A database role's grants (`bas_analyze`, `bas_collector`) | A person re-runs the role script |
| The seed | Never. It ran once, by hand, on 2026-09-09. A module row reaches production by migration |
| The BAS collector | `phb-bas`, on the office PC |

---

## 9 · Alerts: what tells anyone that something broke

Said plainly, because it is the largest gap in the system:

**Until the Phase 13 alerts are deployed there is one alert: a budget
email.** Azure emails the
addresses in `budgetContactEmails` at a forecast of 80 % and at an actual
100 % of the monthly budget. It takes no action.

Nothing else notifies anyone. A failed job, a stopped collector, a failed
backup and a 500 from the web app are all visible only to someone who looks.
The nightly backup failed thirteen nights in a row in November and December
2026 before anyone saw it.

What exists instead, and where to look:

| To know whether | Look at |
|---|---|
| The web app is up | `https://platform.phb1899.com/api/health` |
| The BAS collector is writing | Collection Health (`/bas/health`); it shows a warning above everything when no pass has completed in two poll intervals |
| Last night's backup ran | `runbook.md` → *Nightly database backup* → *Did it run last night?* |
| A job failed | The job's execution history in the Azure portal, and its logs in Log Analytics (kept 30 days) |
| A deploy failed | The *Deploy* workflow's run on GitHub; it is red, and nobody is emailed unless they watch the repository |
| The shadow run is healthy | The daily report it writes; `runbook.md` → *The change-order shadow run* |
| The change-order engine ran | The two jobs' executions; the report each intake run writes under `AI Files/CO Intake Engine/run_reports` in the live tree, dated in UTC; `run_summary.md` in `Change Order Step 2` for the classifier |

Phase 13 adds an action group and alert rules for every job (failed, and
silent when it should have run), the database (alive, storage), the web app
(5xx) and the collector. It is in the template behind `enableAlerts` and
reaches production only when the parameters file turns it on and a template
deployment runs: `az monitor scheduled-query list` on the resource group
shows whether it has. Every alert goes to one shared mailbox, never a
person. `runbook.md` → *Alerts (Phase 13 Part B)* says what each email
means and what to do; `docs/PHASE-13.md` is the specification.

**Deployed on 2026-12-10, and seen to work end to end once:** a forced
failure's email reached the mailbox on the evening of 2026-12-11, after the
address was verified - Azure sends an unverified address nothing, and for a
day it sent nothing (`runbook.md` → *Where Phase 13 stands (2026-12-11)*,
*Symptom: an alert receiver reads `VerificationPending`*). One email is not
a record of the alerts working: keep the weekly routine in `HANDOVER.md`
§ 7 until they have been seen to catch something on their own.

---

## 10 · Environments

| | Local | CI | Production |
|---|---|---|---|
| Runs | `npm run dev` on a developer's machine | GitHub Actions | Azure Container Apps |
| Database | The developer's own PostgreSQL, three databases (`DEVELOPER-SETUP.md`) | A throwaway `pgvector/pgvector:pg17` container | The Azure server |
| Sign-in | The real Entra tenant, with a client secret | Mocked | The real tenant, managed identity |
| Mailbox | **The live mailbox.** There is no test mailbox | None: no Graph credential in the suite | The live mailbox |
| Can it send mail? | Only with `PHB_ALLOW_SEND=true`, and only a message whose subject starts `ZZTEST` | No | Yes, one draft per human action |

There is no staging environment. The two guards on the *Local* column are the
reason development against the live mailbox is safe; both are enforced inside
the mail service, not in route handlers (`CLAUDE.md` → *Development safety*).
Do not weaken either.

---

## Where to read next

| You want to | Read |
|---|---|
| Run it on your machine | `DEVELOPER-SETUP.md` |
| Add a route, a table or a screen to a module | `docs/14-adding-a-feature.md` |
| Add a whole module | `docs/10-adding-a-module.md`, after `PLATFORM-CONTEXT.md` |
| Fix something that is broken | `runbook.md` |
| Know why something odd is odd on purpose | `WHY-ITS-BUILT-THIS-WAY.md` |
| Deploy or change Azure | `infra/README.md` |
| Take the whole thing over | `HANDOVER.md` |
