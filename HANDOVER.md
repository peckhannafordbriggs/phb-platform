# PHB Internal Platform — Handover

*For whoever owns this after December 2026. Built by Karthik and Mahi as of December 2026.*

Read this first. It is deliberately short and deliberately honest — about what works, what
doesn't, what will break, and what you can safely ignore.

Other documents, by when you need them:

| When | Read |
|---|---|
| Something is broken right now | `runbook.md`. It is organised by symptom: search it for the words on your screen |
| You want the picture: how a request flows, every job, every identity | `ARCHITECTURE.md` |
| You need to run it locally | `DEVELOPER-SETUP.md` |
| You are about to change something | `WHY-ITS-BUILT-THIS-WAY.md`, then `docs/14-adding-a-feature.md` |
| You are about to build a module | `PLATFORM-CONTEXT.md`, then `docs/10-adding-a-module.md` |
| It is cutover day for the change-order engine | `docs/PHASE-14.md` |

`README.md` maps every other document in the repository.

---

## Where things stand on 7 December 2026

The newest section. Where it disagrees with an older paragraph further down,
this one is right. The first table was **read from the running resources on
7 December 2026**, not from the template or from memory, except where a row
gives another date.

**The address is `https://platform.phb1899.com`.** The original
`azurecontainerapps.io` address still answers.

### What is live

| Piece | State on 7 December 2026 |
|---|---|
| Web app | Runs the image built from the latest merge to `main`. One replica always on, three at most. Sign-in works |
| Modules | All five are registered, by migration, and deployed: Change Orders, BAS, Cost Intelligence, Knowledge Base, Freeze Protection |
| Change Orders send gate | Open (`PHB_ALLOW_SEND` is `true`) since 14 October 2026. Still one person, one draft, one click |
| Needs Review tab | Its settings are on the running app. Replies from a note and the Trash view merged on 1 December |
| Jobs that run by themselves | Cost Intelligence worker · Knowledge Base worker · BAS Reports scheduler and worker · nightly database backup · the change-order intake and classifier (since 11 December) · the change-order shadow run's feed and collector, until they are deleted |
| Nightly backup | Failed every night from 23 November to the morning of 4 December; fixed that day. **Succeeded on 4 (by hand), 5, 6 and 7 December**, read from the job's executions |
| Jobs that only run when a person starts them | The classifier job. Two one-off probe jobs from 30 November are also still there and do nothing; they can be deleted |
| Database | PostgreSQL Flexible Server in `eastus2`, 35 days of point-in-time restore (read 4 December). The deploy applies every migration on `main` when it merges: 56 as of today |
| The change-order engine | **Runs in Azure since Friday 11 December 2026**: two scheduled jobs, the intake at 07:00 and 12:00 and the classifier at 08:00 and 13:00 New York time, weekdays. The laptop's two tasks are disabled and kept as the rollback. `docs/PHASE-14.md` § 10 is the record of the day and lists what is still open |

`ARCHITECTURE.md` § 5 has every job with its schedule, and § 7 every Microsoft
identity and what it may touch.

### What is in flight this week

**The shadow run's window met every exit condition on Thursday 10 December.**
The cloud copy of the change-order engine ran beside the laptop, read the
live folders with an identity that cannot write, and was compared with what the
laptop did. Day one was Monday 7 December and the fourth counted day was
Thursday. At that day's 23:00 UTC report, the deadline the owner set on 7
December, every path was observed or exercised, no STOP row had ever been
written and the only FAIL rows were on two excluded test files. **Read *What
the window proves, and what it does not* in the record before relying on it**:
the four days brought one live item, and it was a test reply. The shadow jobs
still run on their schedule until a person deletes them. § 6 below was written
while the read-only grant was still pending; the grant landed and was proven
on 30 November.

- The record, and the authority on whether the window passed:
  `docs/phase-12-part-e-verification.md`. The rules: `docs/phase-12-part-e-plan.md`
  § 14 onward.
- How to operate it: `runbook.md` → *The change-order shadow run*.
- **Do not tidy, move or reformat those documents, or the `WINDOW.md` and
  report files the jobs write.** They are the evidence under the record until
  the copy is deleted on 15 January 2027.

**Cutover happened on Friday 11 December 2026.** The cloud engine took over
from the laptop: the laptop's two tasks were disabled at 11:14 and the two
production jobs were created at 11:34, New York time. `docs/PHASE-14.md`
§ 10 is the record of the day. Three things from it to know before anything
else:

- **No real change order and no real vendor reply had been through the cloud
  engine when the record was written.** Its runs that day found nothing new
  to do. The first real one is the real test, and § 10's *Still open* table
  lists what to read when it comes.
- **The classifier failed on its first live run** and was fixed the same day
  with a new image. `runbook.md` has the symptom (*the classifier job fails
  within a minute*).
- **The laptop is the rollback until mid-January and stays exactly as it is**:
  tasks disabled, nothing deleted. **Never run both against the live folders
  at once.**

**The production engine jobs are in the template behind `enableCoLive`, which
is on in the owner's parameters file since that day.** That file also holds
the live root, the two tracker paths and the engine image's tag, and it is in
no repository: the table under *What still depends on the person who is
leaving* says how to get it. Turning the flag off removes nothing; the
rollback (`runbook.md` → *Rolling the change-order engine back to the
laptop*) deletes the two jobs by hand.

### What nobody will be told

**The platform has one automatic alert: the Azure budget email.** Nothing
tells anyone that a deploy failed, the nightly backup failed, sign-in broke,
a shadow job stopped, the laptop slept through a run, or a model key was
revoked. The backup failing thirteen nights running, unnoticed, is what that
looks like. The Phase 13 alerts were deployed on 10 December and sent nobody
anything for a day, because the mailbox's address had not been verified with
Azure; **the first alert email arrived on the evening of 11 December, from a
failure forced as a test** (`runbook.md` → *Where Phase 13 stands
(2026-12-11)*). That is one email. Until the alerts have been seen to catch
something on their own, the monitoring is still a person: § 7 below is the routine, and
`ARCHITECTURE.md` § 9 lists what to look at and where. That now includes
the change-order engine's two jobs.

### What still depends on the person who is leaving

The owner (Mahi Sheth) leaves in December 2026. These are bound to that
person or that person's machine, and each needs a new home before the last
day:

| Thing | Where it is now | What to do |
|---|---|---|
| The rollback for the change-order engine | The two scheduled tasks on the owner's laptop, under their Windows account, disabled since cutover on 11 December 2026 | The live engine no longer depends on the laptop. The rollback does, until it is retired in mid-January: if the laptop leaves before then, a rollback means recreating the two tasks on another machine first, and the change-order corpus in SharePoint, `CO Process Handoff`, says how |
| `infra/main.parameters.json` | On the owner's machine only. It is gitignored, because it names the subscription and the resource group | Get the file. Without it a template deployment cannot be run. If it is lost, rebuild it from `infra/main.parameters.example.json` and the running resources: `infra/README.md` → *Deploy* shows how to read the live values a deployment must be told |
| The Azure budget email | Goes to the owner and to one other administrator | Put current addresses in `budgetContactEmails` and run a template deployment (§ 5) |
| The classifier's replay fixtures | A folder on the owner's laptop, outside every repository, because they are derived from real vendor email | Needed only to re-measure the classifier against the laptop's answers. `docs/phase-12-part-d-verification.md` → D0 says what they are and how they were captured |
| Merging to `main`, and the right to bypass its protection | The owner's GitHub account | A GitHub organisation owner names the next person. Bypass is for emergencies only (`CLAUDE.md` → *Working rules*) |
| Template deployments and every by-hand Azure step | The owner's Azure account | Vitis Technologies grants the next person the same roles (`runbook.md` → *What to ask IT for* → Request 1 lists them) |
| The model keys for BAS and Change Orders | Personal Anthropic keys linked to Jim, not to the owner | Nothing now. They stop the day **Jim** leaves (§ 5) |

---

## 1 · What this is, in one page

An internal web platform for Peck Hannaford + Briggs. Employees sign in with their PH+B
Microsoft account and see whichever internal systems an admin has granted them.

Five modules are deployed. Change Orders and BAS came first; Cost Intelligence, Knowledge
Base and Freeze Protection are built in the same repository and deployed beside them.

**Change Orders** — a company-owned interface to the `changeorder@phb1899.com` mailbox. The
change-order automation (eleven Power Automate flows, SharePoint, and two scheduled AI
tasks) creates draft emails; a human reviews and sends them. This module lets that happen
in the platform instead of Outlook.

**BAS** — Building Automation. A collector on the office PC reads sensor history out of
the building controllers every 15 minutes and writes it to the platform's Azure database.
The module browses it, answers questions about it (Analyze), and writes scheduled health
reports from it (Reports).

**Cost Intelligence**, **Knowledge Base** and **Freeze Protection** were built by Karthik
(`krachamolla@phb1899.com`) in this same repository. § 11 says what each does and needs;
`TODO.md` has their open work. They were the first modules built by someone other than
the platform's original author, which is the point: the module contract in
`PLATFORM-CONTEXT.md` was written to be followed rather than explained in person.

### Why it exists

Before this, running the change-order process required a specific laptop configuration: a
synced SharePoint library, a Claude desktop app with folders connected, two scheduled tasks
recreated by hand, and mailbox permission in Outlook. That setup has been handed between
operators once, and the handover took nineteen documents.

The platform's purpose is that an employee needs none of it. They sign in and the system is
there. Onboarding is a toggle, not a setup.

### What it is not

It is **not** a replacement for the change-order automation. Those eleven flows still run,
untouched, and should continue to. The platform sits alongside them.

---

## 2 · The two things that matter most

If you remember nothing else from this document, remember these.

### Outlook must keep working, permanently

The Change Orders module is an *additional* way to review and send change-order email.
Outlook is the original way and must stay functional forever. Don't remove anyone's mailbox
permission, don't decommission anything, don't build a feature the platform is the only
route to.

**Why this protects you.** If the platform breaks and nobody notices for a week, the change
orders still went out. That's the failure mode this design was chosen for, and it's what
makes the platform safe to own casually.

### The BAS database must never be stopped

The building controller keeps roughly 42 hours of sensor history and then **overwrites it
silently**. The collector reads it out every 15 minutes. Past that window, the platform
database is the only copy of that data in existence.

- The web app can be stopped or scaled to zero freely.
- **The PostgreSQL database cannot.** A stopped database means the collector can't write,
  and data is destroyed at the source while nothing is watching.
- Overnight is survivable. A weekend is not — measured at 64.3 h, 64.5 h and 113.4 h.
- Backups are a correctness requirement, not hygiene.

This has already cost real data three times: 22.6 hours per point over 21–24 August,
22.8 over 28–31 August, and 71.7 over 3–8 September. Two causes, not one — a sleeping
laptop, and a laptop away from the building network, which collects nothing even while
awake and firing on cadence. See `docs/09-bas-what-is-built.md`, *Proven in operation*.
The collector has since moved to the office PC and the database to Azure, which removes
both of those causes and not the rule: the office PC can still be switched off, and the
Azure server can still be stopped.

---

## 3 · How it runs

```
Employee browser
      │  Microsoft sign-in (Entra ID)
      ▼
Next.js app (Azure Container Apps, eastus2) — https://platform.phb1899.com
      │
      ├──► PostgreSQL (Azure) ── employees, grants, audit, BAS readings, reports
      ├──► Microsoft Graph ──► changeorder@phb1899.com mailbox; SharePoint folders
      └──► Key Vault ── secrets, by reference, never in the template

Container Apps Jobs, same identity and database, no web traffic:
      Cost Intelligence worker · Knowledge Base worker
      · BAS Reports scheduler and worker
      · nightly database backup (on since 23 Nov 2026; check it weekly — § 7)
      · the change-order shadow run (feed, collector, classifier; phb-co-engine's image)

Separately, and independently:

Building controllers ──► Python collector on the office PC (phb-bas) ──► same PostgreSQL
Change-order automation (11 Power Automate flows) ──► same mailbox
```

`ARCHITECTURE.md` is the longer version of that picture: one request traced through
every layer, every job with its schedule, every identity and what it may touch.

**Deployed as of 9 September 2026, in `eastus2`.** That diagram is the shape of the
running system rather than a plan. All seven Azure resources are up, the migrations are
applied, and the production seed has run once. Sign-in to the deployed site works and
has for weeks: the admins, Mahi and two testers use it. The container app serves
whatever the last merge to `main` deployed — real images built by CI, not the
placeholder, which last appeared in the 13 October incident (`runbook.md` → *A template
deployment fails activation*). See
*Production deployment* below. `runbook.md` → *Deploying to Azure (Phase 7 Part B)* is
kept current and this is a summary.

The platform and the change-order automation **never talk to each other.** Both talk to
Exchange. That independence was verified in Phase 11 — no flow ran during any platform
write window, and nothing the platform did appeared in the pipeline's state.

### Three repositories

| Repo | Contains |
|---|---|
| `phb-platform` | The web app, the jobs, database schema, every module, CI, Azure templates |
| `phb-bas` | The Python collector, Grafana dashboards, MCP server, backup scripts |
| `phb-co-engine` | The change-order engine and classifier, containerised for the move off the laptop (§ 6). **The live engine since 11 December 2026.** Its image is built by hand; no workflow pushes one |

The database is the only connection between `phb-platform` and `phb-bas`. Neither
repository's tests can exercise the other — worth knowing before you trust a green suite.

### Stack

Next.js 15 / TypeScript / React / Tailwind. PostgreSQL with Prisma. Auth.js with the
Microsoft Entra ID provider. Microsoft Graph. Azure Container Apps, Postgres Flexible
Server, Key Vault. Tests in Vitest against a real Postgres database.

Deliberately boring. No microservices, no message queue, no Redis: the background work
runs as Container Apps Jobs, and their queues are rows in the same database.

---

## 4 · Access and accounts

### Who can sign in

Anyone with a `@phb1899.com` account. Signing in grants nothing — an admin has to enable
each module per person.

There is **no create-employee function.** Employees appear in the admin list when they
first sign in. This is intentional.

### The five admins

The list below is what production's `BOOTSTRAP_ADMIN_EMAIL` held when this was written,
not a statement of who should be an admin. **To make someone an admin or remove one, use
the Admin screen.** The variable only feeds the seed, which adds admins and never removes
them, and which ran in production once, on 9 September 2026; it is run again only to
recover from having no admin at all (`runbook.md` → *Zero admins after seeding*). To
change the variable itself, change `bootstrapAdminEmails` in the parameters file and run a
template deployment: edited on the container app by hand, it is drift (§ 7). Remember the
platform refuses to leave zero active admins.

Seeded from the `BOOTSTRAP_ADMIN_EMAIL` environment variable:
- `krachamolla@phb1899.com`
- `msheth@phb1899.com`
- `jschwarz@phb1899.com`
- `jschriner@phb1899.com`
- `bbolten@phb1899.com`

Admins can grant and revoke module access, enable and disable employees, manage the admin
flag, and edit positions and departments. The system refuses to leave zero active admins.

### To remove someone who has left

Disable them in the admin screen. Don't delete — a deleted row orphans their audit history,
and their name is the only record of who sent a given change-order email. Disabling revokes
access on their next request.

IT disabling their Entra account is the outer backstop; SSO then fails regardless.

### The Microsoft app registrations

The platform's own, created by Vitis Technologies (Cost Intelligence and the
Knowledge Base hold their own folder-scoped registrations; `.env.example`
names them):

| Registration | Purpose | Notes |
|---|---|---|
| SSO | Employee sign-in | Client ID `220921c1-f23e-4d01-b354-736884ba3d00`. Client secret expires **13 August 2028** |
| Change Order Mail | Graph access to the mailbox | Client ID `d1795907-d017-4a5e-9da3-033c4bee4ec1`. Scoped by Exchange policy to that one mailbox. **No SharePoint access, by design** |
| phb-platform-co-review | Read-only Graph access to ONE SharePoint folder, `_needs_review`, for the Needs Review tab | Client ID `b9e81eed-5153-4d73-a72a-1f729e37ad21`, created 2026-10-21. `Files.SelectedOperations.Selected` consented and granted Read on that folder only - proven as the app on 2026-11-30: read 200, write 403, the parent folder 404. Signs in with the managed identity through a federated identity credential (added 2026-11-19); no secret. The three template parameters are in the parameters file from 2026-11-30, and the settings were read on the running app on 2026-12-07. `runbook.md` → *What to ask IT for* → *Request 5 status*; `docs/needs-review-verification.md` |
| phb-platform-bas-mail | Sends BAS report email from `controlls@phb1899.com`, and since 2026-12-09 the two platform alerts (`runbook.md` → *Platform alerts*) | **In place and sending** (Request 7). Corrected 2026-12-09 on the owner's word: report runs since 2026-11-20 show *1 of 1 sent* from this sender in production; this line read *Requested, not confirmed* until then. `Mail.Send` only, fenced by its own Exchange policy to that one mailbox, managed identity and no secret. `BAS_REPORTS_ALLOW_SEND` (§ 8) is the gate for both; shut, report email and alert email do not go and each says why. `runbook.md` → *Turning report email on* |

The change-order engine's registrations, including the read-only reader the shadow run
uses (Request 6, granted and proven as the app on 2026-11-30), belong to `phb-co-engine`;
`runbook.md` → *What to ask IT for* has every request and its status, and
`ARCHITECTURE.md` § 7 lists every registration, what it may touch and how it signs in.

**The mailbox fence is load-bearing.** Graph application permissions reach every mailbox in
the tenant by default. An Exchange ApplicationAccessPolicy restricts this app to
`changeorder@phb1899.com` alone, verified as `Granted` for that mailbox and `Denied` for
another. If anyone ever recreates that app registration, the policy must be recreated with
it, and verified.

---

## 5 · What will break, and when

This is the section to keep. Everything here is a known future failure with a known cause.

| What | When | Symptom | What to do |
|---|---|---|---|
| SSO client secret expires | **13 August 2028** | Local sign-in fails with `AADSTS7000215`. **Production is not affected**: it carries no secret and authenticates the token exchange with the managed identity, matched by a federated identity credential on the SSO app registration — `runbook.md` → *Production sign-in authenticates with the managed identity*. If production ever fails with a secret-shaped error, the fault is that a secret was deployed at all. | Ask IT for a new secret, for developer machines only. `runbook.md` → *What expires, and when* |
| BAS database stopped | If anyone applies a cost policy that stops it | Silent data destruction at the controller | Restart immediately; check for gaps on the Collection Health screen |
| Azure spend alert | If misconfigured, or growth | Email at a forecast of 80 % and at 100 % of the $150/month budget, to `msheth@phb1899.com` and `jschwarz@phb1899.com` (`budgetContactEmails` in the gitignored parameters file, both since 2026-11-02) | Expected spend is $60–100. When either person leaves, put a current address in the parameters file and redeploy - `runbook.md` → *Verify the deployment before migrating*, step 1 |
| Collector host offline | The office PC switched off, rebooted or off the network | Gaps appear on Collection Health. Once the Phase 13 alerts are deployed with the collector check (`enableAlerts`, `enableBasCollectorCheck`; built 2 November 2026, not deployed as of 8 December), an email `PHB job failed - <baseName>-bas-collector-check` within about ninety minutes - `runbook.md` → *Alerts* → *The BAS collector is silent* | Restart the collector. Anything past ~42 hours is already gone, and a change-of-value point can roll off in two |
| A scheduled job stops running, or fails | Any night, any weekday | Nothing, until the Phase 13 alerts are deployed - which is how the nightly backup failed thirteen times running in November 2026 with nobody told. Then `PHB job failed - <job>` or `PHB job silent - <job>` by email, to the shared address in `alertContactEmails` | `runbook.md` → *Alerts (Phase 13 Part B)*, one entry per email. Check the rules are deployed (`az monitor scheduled-query list`) and that the address is still a mailbox somebody reads; *Testing the alerts* there says which rules have been made to fire and which have not |
| The Anthropic keys stop | **The day Jim leaves the organisation** | BAS Analyze says the key was rejected, and the change-order classifier stops at its next call. Reports use the same BAS key for their written sentences, so those go too | The BAS key and the Change Orders key are personal keys linked to Jim, kept that way by the owner's decision of 29 October 2026 as an accepted risk. Replace them before he leaves, not after. `runbook.md` → *Both Anthropic keys fail at once as `401 authentication_error`* |
| Node or dependency EOL | Eventually | Build or deploy failures | Routine maintenance |

**The Graph client secret is deliberately not in that table.** Production
authenticates to Graph with a managed identity and a federated identity credential,
and `createGraphCredential` throws on startup if a `GRAPH_CLIENT_SECRET` is present
with `NODE_ENV=production` — so the secret cannot reach production, and its expiry
cannot break it. It still exists in `.env.local` and will expire eventually, which
will break the mailbox **on developer machines only**. That is in `runbook.md` →
*What expires, and when*, where a developer hitting it will look.

**None of these fail loudly.** That's the pattern across this whole system — the
characteristic bug isn't a crash, it's something that quietly didn't happen. `runbook.md`
is organized around symptoms for exactly that reason. The only automatic alert anywhere
is the budget email in the table above; `ARCHITECTURE.md` § 9 lists what nothing watches.

---

## 6 · What is finished and what isn't

### Change Orders — working and verified

Sign in, employee provisioning, admin-controlled access, the full mailbox: folder tree,
message list, reading pane, search, attachments. Draft review, editing and sending —
verified end to end against the live mailbox. Reply, reply-all, forward, compose, move,
delete. Conversation grouping. Pictures in a message body are shown.

A **Needs Review** tab lists the notes the change-order classifier leaves in SharePoint's
`_needs_review` folder, beside the email each one is about. Since 1 December 2026 a person
can reply to or forward that email from the note (through the mailbox's own editor and
send route: one editing surface, one send path), and can move a note to a Trash view as
trashed, done or replied. **SharePoint is still only read**: the note's state is the
platform's own row, the file stays where the automation put it, and a handled note is
still archived by a person in SharePoint. `docs/13-needs-review.md` is the plain-language
reference. The tab says "not connected" if its app registration cannot sign in (§ 4).

4,116 automated tests across the platform as of 7 December 2026 (a full run takes about
fifteen minutes on a laptop), plus verification records in `docs/` for Phases 1, 8, 9, 11
and 12 Parts B–E, BAS Analyze, the value-plausibility check and Reports Phase 2.

**The UI redesign shipped too**, across several phases rather than as one. The palette is
sampled from the logo and every value carries the WCAG measurement that justifies it;
Archivo and Figtree are split by role rather than by size; the quartered diamond is the
signature. BAS was rebuilt around a headroom hero tile, Home became a personal launcher,
and Change Orders gained resizable panes, breakpoints and keyboard navigation. The record
is `docs/DESIGN-BRIEF.md` and the token comments in `app/globals.css`.

### BAS — working, on real building data

Twenty-four `bas_*` tables, six views, the collector running, six tabs — a Projects tab
of cards, Point Explorer, Analyze, Reports, and Collection Health and Settings behind a
module-admin permission — and scoped database accounts for the collector, the web app and
Analyze. How the data is backed up is in § 7.

**Analyze (B5, 2026-09-21)** is a question box: the model writes one read-only `SELECT`,
it runs as the `bas_analyze` role, and every answer shows the rows, the points and period covered, the hours of
the period nobody was watching, and whether the readings held actually span the period
asked about. Verified live on 21 September against the office data. It needs two things,
and production has both: the Anthropic API key in Key Vault (`ANTHROPIC_API_KEY`,
rotated to a non-expiring key on 16 October 2026) and the `bas_analyze` role on the
Azure database (created 13 October 2026 with `scripts/setup-bas-analyze-role.sql`, its
URL in the vault as `BAS-ASK-DATABASE-URL`). The deployed tab answers questions end to
end, checked 21 October 2026. Without either the tab says it is not configured and
nothing else is affected. A key can be revoked
or run out of credit, and when it does this tab stops, and so do the written sentences in
Reports, which use the same key; `runbook.md` → *Analyze says the model service rejected
the API key*.

**Reports (November 2026)** turn Jim's health-report spec — twenty questions,
`docs/BAS Health Report Build Spec.md` — into a scheduled report per building. Code
computes every number and decides every status; the model writes only the sentences
around them. Each run is stored as a page and a PDF. Two Container Apps Jobs run them: a
scheduler on a 15-minute cron and a worker that drains the queue, both under one
module-wide safety ceiling on spend and time per run that a module admin edits on the
Usage page. **Report email is built and does not send yet**: it waits on the sender app
registration (§ 4) and its own gate (§ 8). It is the one deliberate automatic send in the
platform, from `controlls@phb1899.com`, and never from the Change Orders mailbox. Expect
the office's reports to read mostly *Not Monitored*: its controller does not trend zone
setpoints, fan status or compressors, and that is a station change, not a platform fault.
`runbook.md` has a section per symptom, all under *Reports:*.

B7 added a project level above buildings and encrypted station credentials. The record is
`docs/09-bas-what-is-built.md`; the reasoning is `docs/08-bas-and-niagara.md`.

**The data is real.** The office JACE has been connected since August 2026 and the
module runs on its readings, with the lab station (four synthetic points, not PH+B's
asset) still collected beside it. The history was moved into the Azure database, so the
deployed site shows readings back to 21 February 2024. For the next building the question isn't the
controller's address — it's whether history extensions are configured on its station at
all. If nobody ever set them up, that becomes a Niagara engineering job before it's a
data job.

### Not built, deliberately

- **The CO context panel** — a draft shown alongside its change-order record. The most
  attractive feature proposed and the only one with no Outlook fallback. Cut so nobody
  becomes dependent on the platform.
- **Graph webhooks** — evaluated, measured, declined. Polling every 20 seconds uses 0.3% of
  the API budget and Exchange responds in 250 ms.
- **BAS fault rules and anomaly detection** — the second half of the original *Ask*
  design in `docs/08`. B5 shipped as the Analyze tab (one `SELECT` per question, see
  the BAS section) and stopped there.
- **Moving the change-order AI off the laptop** — not finished rather than not built; see
  below.

### Production deployment (Phase 7 Part B) — deployed, CI live, sign-in working

Part A built the Dockerfile, the CI pipeline and the Bicep. Part B deployed them on
9 September 2026. **Do not act on this summary without reading `runbook.md` →
*Deploying to Azure (Phase 7 Part B)***, which is kept current.

| | |
|---|---|
| Running | Seven resources in `eastus2` at the first deployment, with Container Apps Jobs added since (§ 3). Every migration on `main` is applied by the deploy job on merge — 56 as of 7 December 2026; the count is in `prisma/migrations/`, not here. The production seed ran once, by hand, on 9 September, and never again: a module row reaches production by migration |
| Address | `https://platform.phb1899.com` since 22 October 2026, with a managed certificate; the original `azurecontainerapps.io` address still answers, and a sign-in started there finishes on the new one |
| Region | `eastus2`, not `eastus` — PostgreSQL Flexible Server is **offer-restricted** in `eastus` for this subscription. A restriction, not a quota, so more capacity cannot be requested |
| Sign-in | Works, and has for weeks: the admins, Mahi and two testers use the deployed site. The production redirect URI is therefore in place |
| Image | Real images built from `main` by CI; the deploy app registration is done (`AZURE_CLIENT_ID` set on 16 September 2026), so a merge to `main` runs a real deploy. The placeholder last appeared in the 13 October incident, `runbook.md` → *A template deployment fails activation* |
| Mail | The deployed Change Orders module reads the mailbox, so the Graph federated credential from `runbook.md` → *Request 2* is in place. The send gate has been open in production since 14 October 2026 (§ 8) |

Three permission walls were hit getting here, all from *scope* rather than from the role
names, and all worth knowing before the next Azure task: resource provider registration
is subscription-scoped; `roleAssignments/write` is in Contributor's `notActions`; and Key
Vault **purge** is subscription-scoped, because a soft-deleted vault does not live in a
resource group.

Two traps worth carrying out of it:

- A vault deleted from `eastus` is purged **from `eastus`**, even when the redeployment
  targets `eastus2`. The region argument is where it was, not where it is going.
- `az keyvault list-deleted` returns an **empty array rather than an error** when you
  lack permission to see deleted vaults. That reads exactly like "the name is free" and
  is not. Use `checkNameAvailability`, which answers honestly.

**The BAS data is in the Azure database, and the collector writes there.** The one-shot
move, `scripts/bas-migrate-to-azure/` (export, import in one transaction as a role that
cannot touch the platform's tables, check), was tested against a faithful scratch copy
on 29 September 2026 and has since been run: the deployed Point Explorer shows readings
from 21 February 2024 onward, and the collector on the office PC writes to the Azure
server every 15 minutes, so the deployed site shows today's readings (both checked
20–21 October 2026). `scripts/setup-bas-collector-role.sql` is the collector's
least-privilege role for the Azure server. `BAS_CREDENTIAL_KEY` and `ANTHROPIC_API_KEY`
reach the container app from Key Vault by reference as of 2026-10-01
(`BAS-CREDENTIAL-KEY`, `ANTHROPIC-API-KEY`, each behind a boolean parameter), and the
Analyze tab's `BAS_ASK_DATABASE_URL` the same way since 2026-10-13. The three secret
VALUES are set in the vault by hand and nothing in the repository can tell you whether
that has been done — the deployed site is the check, and as of 21 October 2026 it
passes: the station-login panel decrypts the stored JACE credentials and the Analyze
tab answers. If either says it is not configured in production, a flag went back to
false or the revision predates the deployment that turned it on; `infra/README.md` has
the steps to re-set and confirm each. Each module that calls a model has its **own**
Anthropic key, so they are billed, rate-limited and revoked independently, and none falls
back to another: BAS (`ANTHROPIC_API_KEY`), Change Orders (`CO_ANTHROPIC_API_KEY`, read by
the classifier in `phb-co-engine`'s job and never by the web app, so
`coAnthropicApiKeyInKeyVault` stays false), Cost Intelligence (`ANTHROPIC-API-KEY-CIP`, on
its worker job) and Freeze Protection (`FP_ANTHROPIC_API_KEY`, its schedule import). All of it is in `runbook.md` → *Moving
the BAS data to the Azure database* and the sections after it, and *Secrets set by hand
in Key Vault*.

### Moving the AI layer off the laptop

**Done on 11 December 2026.** The two tasks run in Azure as scheduled jobs and
the laptop's are disabled; `docs/PHASE-14.md` § 10 is the record of the day and says
what is still open. What follows was written before that day and is kept as the history
of how it was done.

The two scheduled AI tasks that drive the change-order automation run on one Windows
machine — **this one**, under `C:\Users\Msheth` — until the Phase 14 cutover moves them
into Azure. The Cowork app log settles which machine, and the crons match what
`09 Scheduled Task Prompts VERBATIM` recorded (a document in the SharePoint
`CO Process Handoff` corpus, § 9). `docs/PHASE-14.md` is the one list for cutover day;
`docs/06-roadmap.md` has the phases.

**Phase 12 Parts A to D are done, and Part E, the shadow run, opened its window on
7 December 2026** (*Where things stand*, at the top, is current). The
engine is in version control for the first time
(`phb-co-engine`), the inventory that every later part depends on is written
(`docs/12-ai-layer-inventory.md`), a dormant `Bid Tracker.xlsx` write was found and
removed, and one file-access interface has been extracted with two implementations. The
Graph one has run against SharePoint as the engine's own identity, from a container in
Azure, and produced output equivalent to the local store's on all eight fixture COs
(2026-10-28; `docs/phase-12-part-c-verification.md`). The two before-cutover decisions
were closed the same day: the intake rule is in the repository, and the sentinel flows'
trigger was observed firing on files the engine's identity wrote through Graph
(`docs/phase-12-part-c-verification.md` → *Before cutover*). Part D (29 October) turned the
laptop's classifier into tested code with four model judgments, each of which may decline
to a person, and replayed it against the laptop's own live answers
(`docs/phase-12-part-d-verification.md`). Part E, the shadow run beside the laptop, is
built; it waits on a read-only app registration requested on 29 October (Request 6), and
its window — at least four counted weekdays since 2026-12-07, five before that (counted, since 2026-12-04, as the plan's § 14b says: a clean batch for day one, then any weekday whose snapshot preceded the laptop's run), and longer until every exit condition holds —
starts the business day after that lands (`docs/phase-12-part-e-verification.md`). The
floor was ten until the owner cut it to five on 2026-11-30, because the grant has consumed
the calendar and Part C already proved equivalence eight for eight
(`docs/phase-12-part-e-plan.md` § 14a). On 2026-12-07 the owner cut it again, to four
counted weekdays ending Thursday 2026-12-10, for the calendar before the owner's departure,
and gave the other exit conditions that day's 23:00 UTC report as their deadline (§ 14c).
Day one was 2026-12-07. If a path is still uncovered, a STOP has been written or a FAIL is
unexplained on Thursday, the window is not done, whatever the date.

**Cutover happened on 11 December 2026**, so the next paragraph is history and the one
after it is yours.

**If you inherit this before cutover**, the day is `docs/PHASE-14.md` § 9, in order, with
`runbook.md` → *Cutover: turning the live engine on* for the commands and what each log
must say. It is a switch, not an overlap: the laptop's two tasks are disabled before the
flag goes on, and nothing ever runs both against the live folders at once — the lock file
and duplicate detection make that actively dangerous, not merely redundant.

**If you inherit this after cutover**, the laptop is the rollback for a month and is then
retired. **The rollback is written for someone who has never seen this project:
`runbook.md` → *Rolling the change-order engine back to the laptop*** — the words it uses,
what to have before you start and who to ask for each thing, numbered steps each with what
you should see, how to tell it worked, and what to do when a step fails. Read it on day one,
before you need it. It belongs to whoever currently owns the platform; if nobody does, or you
do not know who does, Jim Schwarz is the person to ask. The rollback month runs into
January 2027.

---

## 7 · Routine operations

**Granting someone access.** Admin → Employees → find them (they must have signed in once;
the default order puts people with no access at the top) → open the row with its chevron →
switch the module on. Effective immediately, and recorded: the audit log screen shows
sign-ins, grants, admin changes and disables. Mail sends, BAS questions and the rest are
recorded too, but read with SQL rather than on that screen (`runbook.md` → *The audit log
screen does not show a mail send, a BAS question or a profile change*).

**Someone leaves.** Disable them in Admin. Don't delete.

**Checking BAS health.** The Projects tab at `/bas` shows how old each project's newest reading is, in a maroon box once that is over an hour (since 2026-12-10; the cards showed points at risk before). The Collection Health screen at `/bas/health` has the points at risk and the detail, and **needs the Building Automation module-admin permission** (since 2026-12-07): without it `/bas/health` answers *not found* — `runbook.md` → *A user says Collection Health is missing*. *Points at risk* is shown on Collection Health and nowhere else. It counts four things: data confirmed lost, a point the collector has fallen behind on, a history that rolls over in under four collector passes, and a point never collected. A point whose history size (capacity) is unknown is **not** counted in it (since 2026-11-20): it is its own grey line beside the figure, *N points: history size unknown* — **unknown is not safe and
never renders green.**

**Deploying a change.** Every change reaches `main` through a pull request, including the
platform owner's own. One branch per change, named for what it is — `feat/`, `fix/`,
`refactor/`, `chore/` (which covers documentation) or `release/` — and deleted once it
merges; nobody has a standing personal branch. Someone other than the author reviews and
merges. On merge to `main`, CI runs the tests, builds the container image and boots it,
and compiles the Bicep. Nothing deploys from a personal machine.

`deploy.yml` triggers on `main` and is gated on the `AZURE_*` repository variables. The
seven the web app needs are set — `AZURE_CLIENT_ID` was the last, on 16 September 2026 —
so **a merge to `main` deploys to production**: image build, migration, revision rollout.
Four more variables name the worker jobs, and each one that is set makes the same merge
rebuild and roll out that job's image too. The job skips
itself, as a **grey** check rather than a red one, only when one of the first three
variables is empty. Since all are set, a grey check is no longer the gate working; it
means somebody cleared a variable. `runbook.md` → *A deploy fails*.

**The deploy does not wait for the tests.** CI and the deploy are two separate workflows
that both start on the merge. The green tick on the pull request, before it is merged, is
the only automatic check between a change and production. After a merge, look at the
*Deploy* run in the repository's Actions tab: its last step asks the live site's
`/api/health` and fails the run if it does not answer. Nothing emails anyone when it is red.

**Changing the Azure resources themselves** is a template deployment, run by hand, and it
replaces the whole container app with what the template and the gitignored parameters file
say. Two rules come from the times that went wrong. Read the running images and pass them
on the command line (`infra/README.md` → *Deploy*), or the template puts back the
placeholder or a stale image. And run what-if first: if it shows any Delete line, or a
scale change under the app, stop. **A change made by hand in the portal or with `az` is
drift until the parameters file says the same thing** — the next deployment silently
reverts it, as it nearly did twice in November 2026 (a Key Vault reference and the app's
scale). `runbook.md` → *A template what-if shows the container app losing a secret,
gaining blank variables, or changing its probes*.

**Backing up and restoring the database.** The BAS readings live in the Azure database
now, so that is the copy that matters. It has two backups. The server's own
point-in-time restore keeps 35 days (read 4 December 2026) and is the first choice for
anything inside that window, but it is lost with the server. The nightly dump to blob
storage, outside the server, was turned on on 23 November 2026 **and failed every night
until it was fixed on 4 December — thirteen executions, no dump written, nobody told**,
because nothing alerted on it. The Phase 13 alerts are what tells somebody - `PHB job
failed - <baseName>-db-backup` for a failed night, `PHB job silent - <baseName>-db-backup`
for a missing one (`runbook.md` → *Alerts (Phase 13 Part B)*) - and they were built on
2 November and **not deployed** through those nights. They were deployed on 10 December,
and the first email from any of them - a forced test failure, not the backup's - reached the
mailbox on 11 December (`runbook.md` → *Where Phase 13 stands (2026-12-11)*). The backup's
own alert has never fired, so **look, weekly: `runbook.md` →
*Nightly database backup* → *Did it run last night?*** The same section has *The nightly backup failed* (how to read
the log), *After a change to the script or the image* (the image is rebuilt by hand; a
merge does not do it), and the restore procedure. Run the restore once before you need
it — an untested backup isn't a backup. `Test-BasRestore.ps1` in `phb-bas` is the restore
test for the office PC's own database, the primary copy before the move to Azure.

**Verifying the platform hasn't disturbed the automation.** `runbook.md` has the full
repeatable procedure under *Has the platform disturbed the automation?* — six steps across
the mailbox, the Power Automate portal, SharePoint, the collector host and Exchange admin.

---

## 8 · Things to know that aren't written anywhere else

**The SharePoint path is misspelled.** `CO Managment Process` — one A. All eleven flows
depend on the literal string. Do not fix it.

**Two test-data conventions are live and they're different strings.** The platform uses
`ZZTEST`. The Bid Tracker's own test rows use `ZZ`. Searching for `ZZTEST` in that workbook
returns nothing and looks clean while two `ZZ` rows sit in it.

**Four filenames are load-bearing** in the automation: `scrub_result.json`,
`vendor_drafts.json`, `transfer_ready.json`, `classification_result.json`. Each triggers a
flow when it appears. A file saved as `scrub_result (1).json` triggers nothing and reports
no error. Never write these names.

**`Bid Tracker.xlsx` must never be written by a script.** Power Automate binds to the Excel
table; a library rewrite regenerates internal IDs and the flow silently stops resolving it.
Read it only by downloading its bytes and reading its tables in memory - never saved back.
(Until 2026-11-30 the rule said "through the Graph workbook API only"; the workbook API
refused the shadow reader's folder-scoped read, and a download writes nothing.)

**`PHB_ALLOW_SEND` gates every send.** It must be `false` outside production. It exists
because development runs against the live mailbox — there is no test mailbox. In
production it has been `true` since 2026-10-14, pinned by the template; the date, the
reason and the one-command emergency close are in `runbook.md` → *The send gate is
open, deliberately*.

**BAS report email has a gate of its own, `BAS_REPORTS_ALLOW_SEND`,** written on every
template deployment from `basReportsAllowSend` (default `false`). It is deliberately not
`PHB_ALLOW_SEND`: reusing the open Change Orders gate would have started mailing reports
the day the code deployed. Report email and, since 2026-12-09, the two platform alerts
(collector silent, backup missing — `runbook.md` → *Platform alerts*) are the only
automatic sends in the platform, both under this one gate and both scoped to
`controlls@phb1899.com`; the Change Orders rule — one human, one draft,
one deliberate send — is untouched (`CLAUDE.md` prohibition 1;
`WHY-ITS-BUILT-THIS-WAY.md` §§ 87, 108).

**One outstanding oddity, harmless.** On 26 August, CO Intake 3 logged ten successful runs
but one message reached Sent Items. Possibly a per-vendor fan-out, possibly retries.
Nothing to do with the platform. Worth understanding if you ever work on that flow.

---

## 9 · Who to ask

| Topic | Who | How |
|---|---|---|
| Azure, Entra, app registrations, federated credentials, Exchange policies, Microsoft licensing | **Vitis Technologies**, the company's outside IT provider | By ticket. Every request made so far is in `runbook.md` → *What to ask IT for*, word for word with its status; copy the closest one. They do exactly what the ticket says, so say exactly what you need and how you will check it |
| Mailbox permissions, M365 access | Brenda Bolten | |
| The change-order process itself | Whoever is operating it | |
| What a BAS health report should ask, and what a finding should be called | **Jim**, the author of `docs/BAS Health Report Build Spec.md` | One is still open: `runbook.md` → *Data Health rolled up to Watch with half the building offline* |
| The model keys for BAS and Change Orders | **Jim**: both are personal Anthropic keys linked to Jim (§ 5) | Replace them before Jim leaves, not after |
| A building's controls: a history to add on a controller, a station's clock, what a point is | **The Controls team**, `controlls@phb1899.com` (two L's; it is also the address BAS report email is sent from) | |
| Niagara itself, and the lab station's licence | Building Controls & Solutions | |
| Cost Intelligence, Knowledge Base, Freeze Protection, Wire Sheets | Karthik (`krachamolla@phb1899.com`); after Karthik leaves, § 11 and `TODO.md` | |
| Who merges, who deploys, who holds the parameters file | Until December 2026, Mahi Sheth. After that, whoever the company names: *Where things stand*, at the top, lists what has to be handed to them | |

The change-order automation has its own nineteen-document handoff set in SharePoint under
`CO Process Handoff`. Start with `00 START HERE` and `08 WHY ITS BUILT THIS WAY`. That
corpus is about the automation; this repository's `docs/` is about the platform.

---

## 10 · What I would do first, in your position

1. **Confirm you can sign in and reach the admin screen.** If not, nothing else matters —
   go to `runbook.md` → *Zero admins after seeding*.
2. **Check the BAS Collection Health screen.** It's the only part of this system where
   neglect destroys something irrecoverable. It opens only for a Building Automation
   module admin: if you have no *Collection Health* tab, a platform admin turns on
   *Module admin: Settings and Collection Health* under Building Automation on your row
   in *Admin → Employees*.
3. **Read `WHY-ITS-BUILT-THIS-WAY.md` before your first change.** Most of what looks odd is
   odd on purpose.
4. **Look at last night's backup**, and put it in your week (§ 7). It failed thirteen
   nights in a row once and nobody was told.
5. **Cutover happened on 11 December 2026: read `docs/PHASE-14.md` § 10, its *Still open*
   table first.** The first real change order through the cloud engine may not have been
   read by anyone yet. The laptop is the rollback until mid-January: find out whose it is,
   and that its two tasks are still disabled.
6. **Make `docs/PHASE-14.md` item 1.13 your first change to the
   change-order engine.** The engine decides that a project manager resubmitted a form by
   hashing the whole file, and SharePoint can change a file's bytes with nobody saving it.
   When that happens an incomplete change order is checked a second time and a second
   resend email is drafted. Nothing sends it, and `runbook.md` has the symptom (*the laptop
   scrubbed an incomplete CO again although nobody resubmitted it*). The fix was decided on
   2 December 2026 and is built nowhere; on 10 December the owner decided it does not hold
   up cutover and is the first engine task after it.
7. **Go down the table in *What still depends on the person who is leaving*** and make
   sure each row has a new home.
8. **Run it locally** (`DEVELOPER-SETUP.md`) and make one small change through a pull
   request, end to end, before you need to make one in a hurry.

---

## 11 · Cost Intelligence, Knowledge Base, Freeze Protection

Open work: `TODO.md`. Failures: `runbook.md`, by symptom.

| Module | What it does | Runs on |
|---|---|---|
| Cost Intelligence | Runs Claude skills on a project's bid documents and saves the output in the project's `AI FILES` folder in SharePoint | The web app, and the Azure job `phbplat-prod-cip-worker`, which does the runs |
| Knowledge Base | Search and cited answers over past project documents in SharePoint | The web app, and the Azure job `phbplat-prod-kb-worker`, which indexes and checks SharePoint for changes each morning |
| Freeze Protection | Each job's equipment schedule and its freeze protection verification | The web app only |

### What each needs

| Module | Key Vault secret | Microsoft access | Parameters file |
|---|---|---|---|
| Cost Intelligence | `ANTHROPIC-API-KEY-CIP` | CIP app registration, scoped to the skills folder and the BID-DOC projects folder | `enableCipWorker`, `cipWorkerImage`, `cipAppTenantId`, `cipAppClientId`, `cipSharePointSkillsFolder`, `cipSharePointProjectsFolder` |
| Knowledge Base | `KB-ANTHROPIC-API-KEY` | KB app registration, read on `+++CURATED_FOLDERS` (KB-3). Azure OpenAI `text-embedding-3-small` (KB-2). pgvector on the server (KB-1) | `enableKbWorker`, `kbWorkerImage`, `kbAppTenantId`, `kbAppClientId`, `kbSharePointLibraryUrl`, `kbEmbeddingEndpoint`, `kbEmbeddingDeployment`, `kbAnthropicApiKeyInKeyVault` |
| Freeze Protection | `FP-ANTHROPIC-API-KEY` | None | `fpAnthropicApiKeyInKeyVault` |

Both app registrations sign in with the platform's managed identity; there is no secret in
Azure. The repository variables `AZURE_CIP_WORKER_JOB` and `AZURE_KB_WORKER_JOB` make every
merge to `main` rebuild the worker's image. The KB requests are in `runbook.md` ->
*Knowledge Base: what to ask IT for*.

### Must not break

- Cost Intelligence only adds new files in `<project>/AI FILES`. It never replaces a file
  or writes anywhere else.
- The KB index (`kb_projects`, `kb_documents`, `kb_chunks`, `kb_sync_runs`) can be rebuilt
  from SharePoint. The KB history (`kb_conversations`, `kb_questions`,
  `kb_question_sources`, `kb_answer_reports`) cannot. Never drop it.
- Every database the platform runs on needs pgvector allowed, a restored copy included.
- The KB embeddings resource is moving from `krachamolla-6408-resource` to
  `phb-platform-openai` (December 2026). Delete the first once `kbEmbeddingEndpoint`
  points at the second and search works.

### Not merged

- Wire Sheets (Tridium Niagara). Parked as a tag: *Parked experiments*, below. Its open
  work is in `TODO.md`.

Admin -> Usage (AI spend per module), PR #152, merged on 4 December 2026.

### Parked experiments

Work that was started, is not on `main`, and is kept as a git tag so that its branch can
be deleted. A tag runs nothing and deploys nothing.

**Wire Sheets (Tridium Niagara)**, tag `parked/wire-sheets-2026-12-01`, parked on
11 December 2026. Karthik's module for checking Niagara wire sheet PDFs against a
project's sequence of operations: its pages and API routes, four `ws_*` tables, a PDF
parser, and the model calls that extract requirements and compare them. **Unfinished:**
11 commits, the last on 1 December 2026; a merge with `main` conflicts; one of its four
CI checks (*Typecheck, lint, test, build*) failed on its last commit; it was never merged
and never deployed, and none of its tables is in any migration on `main`. What is left
to build is in `TODO.md`. This brings it back as a local branch, whether or not the
branch still exists on GitHub:

```
git fetch origin 697107a8ed25a850f8c4fae64340acd23e5e2d5e:refs/heads/feat/wire-sheets
```

The long value is the commit the tag points at.

---

## 12 · Standing decisions, with their dates and reasons

Each of these was decided on purpose, and each has been questioned at least
once since. Before reopening one, read the entry named in the last column:
it says what breaks if the decision is undone. `§` numbers are sections of
`WHY-ITS-BUILT-THIS-WAY.md`.

### The platform

| Decision | When | Why | Where |
|---|---|---|---|
| One repository, one Next.js app, one PostgreSQL. No microservices, message queue, Redis or staging environment | August 2026 | Whoever inherits this is one person. Background work is Container Apps Jobs whose queues are database rows | `CLAUDE.md` → *Stack* |
| Sign-in is Microsoft Entra ID only. The platform stores no password and creates no account | August 2026 | Identity is IT's job; a second user store is a second thing to forget to disable | § 4, § 5 |
| Employees appear by signing in, with no access. Admins grant; they never create | August 2026 | Onboarding is a toggle, and nobody is granted something by default | § 4 |
| Grants are read from the database on every request, never from the session | August 2026 | A revoked grant takes effect on the next request, not at sign-out | § 6 |
| A missing grant answers 404, not 403 | August 2026 | A module you cannot use should not be discoverable | § 7 |
| A module admin is not a platform admin | September 2026 | Someone can run a module's settings without being able to grant access | § 37 |
| Bootstrap admins come from the seed, never from a migration. Migrations contain no email addresses | August 2026 | A migration is permanent and public; a list of people is neither | § 8 |
| A module row reaches production by migration, never by seed | 1 October 2026 | The production seed ran once. Two modules had pages and no row, so nothing could be granted | `docs/10-adding-a-module.md` |
| `migrate dev` has a database of its own, enforced by the Prisma config | 17 September 2026 | It once offered to reset the only copy of the BAS readings | § 46 |
| No credential that expires in production. Every Microsoft sign-in from Azure is the managed identity with a federated credential; production refuses to start with a client secret | Mail: August 2026. Sign-in: 17 September 2026 | An expiring secret is an outage with a date on it and nobody left who remembers it | `CLAUDE.md` prohibition 7, § 56 |
| Nothing is bound to one person's account: owners are groups | August 2026 | People leave | `CLAUDE.md` prohibition 6 |
| One branch per change, a pull request for everything, the owner merges, an agent never does | Ruleset since September 2026; the agent rule 2 November 2026 | A merge to `main` is a production deploy | `CLAUDE.md` → *Working rules* |
| The audit screen shows account and access events only; everything is still recorded | 26 October 2026 | The screen is for "who can see what"; mail sends and questions are read with SQL | § 73 |
| One model key per module, each under its own name, none falling back to another | 16 October 2026 (Change Orders); 4 November (Freeze Protection); 11 November (Knowledge Base) | Billed, limited and revoked separately. The SDK's default name would silently use the BAS key | § 68 |
| The BAS and Change Orders model keys are personal keys linked to Jim | 29 October 2026 | An accepted risk, chosen by the owner over waiting for an organisation key. They stop the day Jim leaves | § 5 above; `runbook.md` → *Both Anthropic keys fail at once* |

### Change Orders

| Decision | When | Why | Where |
|---|---|---|---|
| Outlook stays a complete, working path forever. Nothing is built that only the platform can do | August 2026 | If the platform is down for a week, the change orders still went out | § 2 |
| Nothing is ever sent automatically from `changeorder@`. One person, one draft, one click | Inherited from the automation; held since August 2026 | It is the whole safety model: `sendMail` appears in none of the eleven flows | § 11, § 13 |
| The mail identity is app-only, fenced to the one mailbox by an Exchange policy. No delegated access | August 2026; fence verified 19 August | No per-employee mailbox grant, and a token when nobody is signed in | § 10 |
| Exchange is the source of truth. No message is stored; no index, no webhooks, no sync | August 2026 | A second copy of mail is a second thing to keep right, and a privacy problem | § 9 |
| Two send guards in the mail service: the send gate, and `ZZTEST`-only writes outside production | August 2026 | Development runs against the live mailbox. A send cannot be undone | § 12 |
| The send gate is open in production | 14 October 2026, after the supervised test send of 29 September | The module is for sending reviewed drafts | `runbook.md` → *Verify the deployment before migrating*, item 4 |
| Change notifications (webhooks) evaluated and declined; the screen polls every 20 seconds | Phase 9, September 2026 | Exchange answers in 250 ms; a subscription lifecycle was not worth 20 seconds for three users | § 19 |
| A conversation list collects the whole folder to a cap and groups it; no paging | Phase 9 | A group built from one page states a count that is false | § 18 |
| Delete is a move to Deleted Items. Permanent delete is exposed nowhere | Phase 8 | Graph's own delete goes somewhere Outlook cannot easily reach | § 20 |
| Search is subject-only | Phase 8 | Full-text search returns ids that go stale when a message moves | § 17 |
| Needs Review reads one SharePoint folder through its own identity, and never writes to SharePoint. Trash, done and replied are the platform's own rows | 21 October and 1 December 2026 | The mail identity's fence must not widen; the notes are the automation's files | § 69, § 99 |
| The context panel (a draft beside its change-order record) was not built | August 2026 | It was the one feature with no Outlook equivalent | § 6 above |

### The change-order engine (Phases 12 to 14)

| Decision | When | Why | Where |
|---|---|---|---|
| The engine's dormant `Bid Tracker.xlsx` write was removed | Phase 12 Part B, September 2026 | Writing the workbook from a library breaks the flows' table binding without an error | § 40 |
| `Bid Tracker.xlsx` is read by downloading its bytes; never written, never through the workbook API | 30 November 2026 | The workbook API refused a folder-scoped read. A download writes nothing | `CLAUDE.md` prohibition 4 |
| The cloud engine reaches SharePoint as its own identity, limited to one site, and refuses the live folder by name | Part C, complete 28 October 2026 | A copy can be wrong safely; the live tree cannot | § 74, `docs/phase-12-part-c-verification.md` |
| An intake is chosen by the time stamped in its file name, not the file system's clock | 28 October 2026 | SharePoint and a container disagree about modified times. The laptop keeps the old rule until cutover | `docs/phase-12-part-c-verification.md` → *Before cutover* |
| The certificate another tool left on the engine's app registration stays | 2 November 2026 | An accepted exposure, written down, cheaper than the outage risk of removing it | `runbook.md` → *Decision — the `PnP.Powershell` certificate on `phb-co-engine` stays* |
| The classifier is tested code with four model judgments; any judgment may decline to a person | Part D, 29 October 2026 | Most of the task was a rule the old prompt stated outright; a model should decide only what is a judgment | § 75 |
| Three named differences from the laptop's classifier (an internal sender is never a vendor reply; one Q&A entry per commitment; `answers_note`) | 29 October 2026 | Decided by the owner during the replay, to be carried into the live prompt at cutover | `docs/phase-12-part-e-equivalence.md` |
| The shadow run reads live with an identity that cannot write, and one STOP file halts it | Part E, plan approved 29 October 2026 | The comparison must be unable to disturb what it measures | § 76 |
| Signing an intake by the workbook's content (`docs/PHASE-14.md` 1.13) does not hold up cutover; it is the first engine task after it | 10 December 2026 | The failure is a duplicate resend draft that nobody sends, in a rare case, and the runbook carries the symptom | `docs/PHASE-14.md` 1.13; § 10 above |
| The shadow window's minimum length: ten laptop weekdays, cut to five, then counted differently, then cut again to end on 10 December | 29 October, 30 November, 4 December and 7 December 2026 | The read-only grant took a month, and Part C had already shown the engine equivalent. Every other exit condition was kept each time | `docs/phase-12-part-e-plan.md` § 14 onward |

### Infrastructure

| Decision | When | Why | Where |
|---|---|---|---|
| Production is in `eastus2` | 9 September 2026 | PostgreSQL Flexible Server is offer-restricted in `eastus` for this subscription | `runbook.md` → *Deploying to Azure (Phase 7 Part B)* |
| The subscription id and resource group name are never written in the repository or the documents | September 2026 | A test fails the build if either appears | `tests/deploy-guards.test.ts` |
| A template deployment is told which image to keep | 13 October 2026 | The template and the deploy workflow each own half of the container app; a default image once replaced the running one | § 66 |
| The two secure template parameters are optional; left out means unchanged | 21 October 2026 | A mistyped value at a prompt rotated the production database password | § 70 |
| A change made by hand in Azure is drift until the parameters file says the same | 11 and 12 November 2026 | The next deployment silently reverts it; it nearly did twice | § 7 above |
| Secrets a person sets are Key Vault secrets the template knows by name and never writes | 1 October 2026 | The value is in one place and in no deployment history | § 62 |
| The custom domain is in the template, bound in two passes | 21 and 22 October 2026 | Azure will not issue a certificate for a name no app carries | § 71 |
| The nightly backup runs as the database administrator, to storage outside the server | Built 21 October, on since 23 November, working since 4 December 2026 | The server's own backups are lost with the server; a narrower role cannot be granted on this service | § 72 |
| The web app keeps one replica always on | 12 November 2026, by hand, then put in the parameters file | Found as drift and kept. About ten dollars a month. **Never confirmed as intended**: an open question, below | `runbook.md` → *Keeping one replica warm* |

**Building Automation** has as many decisions again, and they are that module's
own: `docs/08-bas-and-niagara.md`, `docs/09-bas-what-is-built.md` and the BAS
entries of `WHY-ITS-BUILT-THIS-WAY.md`. The two that reach outside the module
are in this document already: the database must never be stopped (§ 2), and
report email is the one automatic sender, from its own mailbox behind its own
gate (§ 8).

### Open questions, not decisions

- **Is one always-on replica intended?** It was found, not chosen
  (`runbook.md` → *Keeping one replica warm*).
- **The two Exchange admin checks from Phase 11** have never been run: the
  operator's Full Access on the mailbox, and `Test-ApplicationAccessPolicy`
  from the Exchange side (`docs/phase-11-verification.md`).
- **`CO Intake 3` logged ten runs and one sent message on 26 August 2026**
  (§ 8). Unexplained, and nothing to do with the platform.
- **Key Vault purge protection is off**, left that way so the first
  deployments could be repeated. `runbook.md` → *A key vault name cannot be
  reused, and `list-deleted` will lie to you* says to turn it on once the
  deployment has settled. It has settled; nobody has turned it on.

---

*First written 28 August 2026; revised 14 September 2026, when the platform was deployed
and a second developer joined; last revised 18 November 2026, to match what is running:
the data in Azure, Reports and the jobs, the Admin screen, and the drift rule; and on
7 December 2026, for the handover itself: *Where things stand*, who to ask, and the
standing decisions in § 12. Where I wasn't sure, I said so rather than
guessing — that convention runs through the whole `docs/` folder and is worth keeping.*
