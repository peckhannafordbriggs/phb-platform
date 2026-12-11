# PHB Internal Platform

Read this file before every task: everything down to *Current state*, and
*Working rules* and *Reference docs* at the end. *Current state*, in between,
is a dated log of what was built and why, and it is long; search it for the
thing you are about to touch instead of reading it through. Detail lives in
`docs/`, and `README.md` has the map of every document.

---

## What this is

An internal company platform for Peck Hannaford + Briggs. One login, one frontend,
multiple internal systems as modules, admin-controlled access per employee.

**Change Orders** is module #1. It is a company-owned interface to an existing
Microsoft 365 mailbox and automation pipeline that already works. We are building
*around* that system, not rebuilding it. **BAS** (building automation) is module
#2. **Cost Intelligence** is module #3, in progress, built by Karthik
(`krachamolla@phb1899.com`) in this repository. **Knowledge Base** is module
#4, also Karthik's. **Freeze Protection**
(`freeze-protection`) is module #5, built by Karthik: each job's equipment
schedule and its one freeze protection verification.

Two people now work in this repo. `DEVELOPER-SETUP.md` is how a new developer
gets running; `PLATFORM-CONTEXT.md` is the contract a new module satisfies;
`ARCHITECTURE.md` is how the pieces fit (request flow, jobs, identities,
deploys); `docs/14-adding-a-feature.md` is the path a change takes from a
branch to production. None restates another, and none restates `runbook.md`.

The platform is an **additional** client for change-order work. Outlook remains a
fully working path forever. Never build anything the platform is the sole route to.

---

## Stack — decided, do not re-litigate

| Layer | Choice |
|---|---|
| Frontend + backend | Next.js 15 (App Router), TypeScript, React, Tailwind |
| Database | PostgreSQL |
| ORM / migrations | Prisma 7 (`prisma-client` generator, `@prisma/adapter-pg`) |
| Auth | Auth.js (NextAuth v5), Microsoft Entra ID provider |
| Microsoft integration | Microsoft Graph via `@microsoft/microsoft-graph-client` |
| Graph credential | Client secret locally; managed identity + federated credential in prod |
| Hosting | Azure Container Apps, Azure Database for PostgreSQL, Key Vault |
| Node | 20 LTS or newer |
| Package manager | npm |
| Tests | Vitest against a real Postgres test database |

One repo. One app. No microservices, no message queue, no Redis, no Docker Compose
sprawl. If a task seems to need one of those, stop and ask.

(That is about *this* application. The BAS collector, the Grafana dashboards, the
`bas-mcp` server and the database backup and restore scripts live in a separate
repository, `phb-bas`, and always have — the database is the only seam between
them. A file's absence from this repo is not absence from version control. See
`docs/09-bas-what-is-built.md`.)

---

## Settled decisions

Each of these has a reason. Do not build abstractions to keep the alternative open.

**Mail identity: app-only.** One Entra app registration with Graph `Mail.ReadWrite` +
`Mail.Send` (Application), scoped to `changeorder@phb1899.com` by an Exchange
ApplicationAccessPolicy — verified `Granted` for that mailbox and `Denied` for others.
*Why:* onboarding must not require a per-employee mailbox grant, and the scheduled job
needs a token when nobody is signed in. **Do not implement delegated auth.**

**Employee identity: Entra ID SSO.** Separate app registration from the Graph one. The
platform never stores a password and never creates accounts.

**Employees self-provision.** Anyone with a company account can sign in. First sign-in
creates an employee row with **zero module grants** and sends them to profile
completion. Admins **grant access**; they do not create accounts. There is no
create-employee endpoint.

**Exchange is the source of truth for all mail.** Reads go live to Graph. No message
index, no delta tokens, no webhooks, no sync engine. See `docs/03-exchange-and-graph.md`.

**No mail caching beyond short-lived in-memory.** Never persist message bodies or
attachments. The same rule covers the review notes in `_needs_review`
(2026-10-21): a note is model-written text derived from a vendor's email, and
it is mail for this purpose.

**The mailbox is a licensed user mailbox**, shared with the current operator in Outlook.

**Bootstrap admins come from `BOOTSTRAP_ADMIN_EMAIL`** (comma-separated), applied by the
seed, never by a migration. Migrations contain no email addresses. See
`docs/05-database-and-sources.md` for what belongs in a migration versus a seed.

**A new `bas_*` table needs a line in `setup-bas-analyze-role.sql` and a production re-run of it** — CI enforces the line (`tests/bas-analyze-grant-guard.test.ts`), nothing can enforce the re-run (`runbook.md` → *Re-run after a migration*).

**So does a migration that recreates a table the collector writes, in `setup-bas-collector-role.sql`** — CI enforces the line (`tests/bas-collector-grant-guard.test.ts`), the re-run is a person's (`runbook.md` → *The collector stops on "permission denied" for a bas_\* table or sequence* → *Re-run after a migration*; no password needed).

---

## Hard prohibitions

Violating any of these can break a production pipeline PH+B runs on daily.

1. **Never auto-send email from the Change Orders mailbox.** Every outbound message
   from `changeorder@phb1899.com` is created as an unsent draft and sent by a human who
   has read it. `sendMail` appears zero times across all 11 Power Automate flows —
   deliberately. Never add auto-send, bulk-send, send-all, multi-select send, or
   scheduled send to it, by any route. One human, one draft, one deliberate action.
   This is the entire safety model of the change-order system, and nothing below
   loosens it.
   **Scope, stated so it is not read wider or narrower:** the one deliberate automatic
   sender in the platform is BAS report email — a scheduled report, one message per
   recipient, from `controlls@phb1899.com` through its own app registration whose
   Exchange policy refuses every other mailbox, sent only by the Reports worker and only
   while `BAS_REPORTS_ALLOW_SEND` is `true` (`WHY-ITS-BUILT-THIS-WAY.md` § 87). Since
   2026-12-09, by the owner's request, the same sender carries one more thing: the two
   platform alerts (collector silent, backup missing), one message per admin, from the
   same mailbox through the same app registration under the same gate, sent only by the
   last step of the Reports scheduler job (§ 108). Neither is a precedent: any other
   automatic send, from any mailbox, is a stop-and-ask.
2. **Never modify, disable, re-authorize, or export any Power Automate flow.**
3. **Never write these filenames anywhere:** `scrub_result.json`, `vendor_drafts.json`,
   `transfer_ready.json`, `classification_result.json`. They are live flow triggers.
4. **Never write `Bid Tracker.xlsx`** with a script or library. Read-only: code reads it
   by downloading its bytes and reading its tables in memory, never saved back. (Until
   2026-11-30: "only through the Graph workbook API". The workbook API refused a
   folder-scoped app-only read, and a download writes nothing.)
5. **Never "fix" the SharePoint path spelling.** It is `CO Managment Process` — one A.
   Every flow depends on the literal string.
6. **Never bind anything to an individual person's account** — repo, subscription, app
   registration, resource, or credential. Owners are M365 groups.
7. **Never introduce a credential that expires** in production. No client secrets or
   certificates in Azure; production refuses to boot with `GRAPH_CLIENT_SECRET` set.
   Local development may use a client secret in `.env.local`.
8. **Never commit secrets**, and never commit real message content as a test fixture —
   a committed fixture is persistence.

Full context: `docs/02-existing-co-system.md`. Read it before any task touching
Microsoft 365.

---

## Development safety

Development runs against the **live** `changeorder@phb1899.com` mailbox. There is no
test mailbox. Two guards, both enforced inside the mail service, not in route handlers:

- **`PHB_ALLOW_SEND`** — must be `true` for any send. Absent or `false` throws, before
  any network call. **Stays `false` in development except during a deliberate,
  supervised send test.** Production has been `true` since 2026-10-14, after the
  test send of 2026-09-29; the template pins it and `runbook.md` → *The send gate
  is open, deliberately* has the date, the reason and the emergency close.
- **`ZZTEST` convention** — when `NODE_ENV !== 'production'`, write operations are
  permitted only on messages whose subject begins with `ZZTEST`. The subject is read
  from Exchange, never taken from the caller.

Do not weaken, bypass, or add an override to either. Test sends go to the operator's own
address only, never to a vendor.

Everything else is recoverable: deletes go to Deleted Items, moves reverse, a broken
draft can be regenerated. A send cannot be undone. That asymmetry is why the send gate
is separate and stricter.

---

## Verify against the live mailbox, not fixtures

This has earned its place at the top level. Every phase that touched Graph found defects
that mocked transports agreed with:

- `wellKnownName` doesn't exist in Graph v1.0 — it fails the whole request, not just the
  field
- `Projects` is a child of Inbox, so project folders sit at depth 2 and their contents at
  depth 3. A tree that stops short looks empty rather than truncated
- Graph pages mail with `$skip`, not `$skiptoken` — and dropping `$orderby` on an offset
  page corrupts paging silently
- The subject tags are `[CCHMC RFI 229]` / `[CCHMC Bulletin 12]`, and some messages carry
  none. `[CO:` appears nowhere in the mailbox
- Exchange rewrites a literal U+00A0 as `&nbsp;` on write
- Outlook writes a pasted table cell as `<td><p>value</p></td>`
- `DELETE /messages/{id}` does **not** move a message to Deleted Items. It goes to
  Recoverable Items \ Deletions, which needs Outlook's *Recover Deleted Items from
  Server* dialog. A platform delete is a `move` to `deleteditems` instead
- `$search` ignores `Prefer: IdType="ImmutableId"` even with the header on the wire, so
  it is not used at all — search is `$filter=contains(subject,…)`, which honours it. A
  GET cannot translate between the forms; Graph echoes back whichever one addressed the
  resource
- `$filter` and `$orderby` together on messages are refused with `400 InefficientFilter`,
  so Graph will not order a search. The service collects the whole result set and sorts
  it — page-by-page sorting looks ordered and is not
- An attachment's `size` is not its content length. A 337,145-byte PDF reports 337,527,
  and 337,532 after a forward copies it. Compare content, never the reported size
- The Graph SDK does **not** percent-encode `$filter`. `contains(subject,'P&G')` went
  out as two query parameters and Graph answered `400 BadRequest` - for a real project
  name - from the day search shipped until 2026-10-21. Every filter now goes through
  `filterParam` in the mail service; nothing else in the module builds a query string
- `hasAttachments` is **false** on a message whose only attachments are inline images
  (the mail filter's banner icons, a pasted screenshot). Anything that reads the
  attachments only when Exchange says there are some never finds the pictures a body
  references by `cid:`
- `contentId` is on the `fileAttachment` subtype: `$select=contentId` on the attachments
  collection fails the whole request with 400, and so does casting the collection. The
  form Graph answers is `$select=…,microsoft.graph.fileAttachment/contentId`. Exchange
  gives ordinary attachments a Content-ID too, so having one does not mean inline
- The sandboxed reading pane sends **no session cookie** with the images it loads: its
  origin is opaque, so a `SameSite=Lax` cookie stays home (`Sec-Fetch-Site: cross-site`,
  measured in Chrome and Edge, 2026-11-12). A cookie-gated image route answers 401 to
  every picture, silently, inside the frame

Fixtures are right for hostile-HTML tests and error mapping. Anything about Graph's
actual behaviour needs the real mailbox.

---

## Current state

**Phases 1–6 complete.** Platform shell, Entra SSO with the full login gate,
self-provisioning and onboarding, employees / grants / audit, authorization middleware,
admin screen, Graph connection, read-only mailbox with folder tree and search, and draft
review / edit / send verified end to end.

**Phase 7 Part A complete** — Dockerfile, CI, Bicep.

**Part B is DEPLOYED and seeded, as of 2026-09-09.** Production runs in
**eastus2**, not eastus: PostgreSQL Flexible Server is offer-restricted in
`eastus` for this CSP subscription and was available in every other region
tried, so `location` moved and every resource followed it — it is one parameter
and the whole deployment reads it. All seven resources are up, the twelve
migrations are applied, and the production seed has run **once**, by hand.

Four things were verified against the **live** resources rather than the
template, each being expensive or impossible to correct later:

- the collation sorts `Administrative` before `AI` **by actual values**, checked
  while the database was still empty (`npm run db:verify:prod`)
- the container app carries all four bootstrap addresses — a wrong value here
  means zero admins and no UI path back
- `PHB_ALLOW_SEND` is `false` (opened to `true` on 2026-10-14, see *Development
  safety* above), and `GRAPH_CLIENT_SECRET` is **absent** rather than blank
- the server reports `autoGrow: Enabled` and `state: Ready`, no auto-stop
  property exists on the resource type at all, and the budget carries contacts
  with no action group

Four employee rows exist, all `is_platform_admin`, all with `entra_oid` null
until each person's first sign-in stamps it. No module grants: being an admin is
not a grant.

**Three permission walls were hit in order, all from scope rather than from the
role names**, and all written up in `runbook.md`: provider registration is
subscription-scoped; `roleAssignments/write` is in Contributor's `notActions`;
and key vault **purge** is subscription-scoped, because a soft-deleted vault
does not live in a resource group. On that last one — `az keyvault list-deleted`
returns an **empty array rather than an error** when you lack permission, which
reads exactly like "the name is free" and is not. Use `checkNameAvailability`.

**The container app runs real images built from `main`.** It held the
placeholder until CI's first real push; the placeholder came back once, in
the 13 October template deployment (*A template deployment must be told
which image to keep*, below), and that fix ended it.

**CI is fully wired, and the deploy job is no longer inert.** All seven
`AZURE_*` repository **variables** are set and were verified against live Azure,
the `PRODUCTION_DATABASE_URL` **secret** is set, and the `production`
**environment** exists with no protection rules. `AZURE_CLIENT_ID` was filled in
on 2026-09-16, so the deploy job's `if:` guard now passes and **a merge to
`main` runs a real production deploy** — image build, database migration,
revision rollout. **The Deploy workflow does not wait for CI**: a commit that
reaches `main` with failing tests is deployed all the same, which happened
once, on 2026-11-05 (`runbook.md` → *CI is red on `main` and production is
running that commit*). Whether deploys are currently gated is the platform
owner's decision; check
the repository variables and the `production` environment before merging rather
than assuming either state.

**The OIDC credential is proven, not assumed.** A login-only probe job
authenticated against live Entra on 2026-09-16, and what it found corrected this
file. The subject GitHub actually sends is
`repo:peckhannafordbriggs@74662004/phb-platform@1334314549:environment:production`:
entity type **Environment** rather than Branch, *and* the organisation and
repository ids embedded, because this repository has GitHub's **immutable
subject claims** enabled. So the plain `repo:<owner>/<repo>:…` form that the
Azure portal's *GitHub Actions* credential wizard builds is **not** what this
repository sends, and neither is `ref:refs/heads/main`. Both fail as
`AADSTS70021` with no hint as to which half is wrong, and the subject has to be
typed by hand. `runbook.md` → *What to ask IT for* → Request 3a carries it.

**Production sign-in was tested on 2026-09-16 and failed as predicted** —
`invalid_client` at the token exchange, because production carries no SSO
secret and the SSO app registration is a confidential client. The decision
went the way prohibition 7 points: **not** a secret in Azure, but the managed
identity's token presented as a `client_assertion`, matched by a federated
identity credential on the SSO app registration — the same mechanism the Graph
module already uses, now one shared implementation in
`lib/azure/managed-identity-assertion.ts`. Merged 2026-09-17 (PR #8).
Production refuses to boot if `AUTH_MICROSOFT_ENTRA_ID_SECRET` is set. The
logo (`public/`) fix shipped separately.

**Vitis added the SSO federated credential on 2026-09-28, and sign-in still
failed as `invalid_client`.** The log could not say why: Auth.js discards
Entra's error body when it builds its error, so the AADSTS code never
reached the log, and neither the Entra sign-in logs nor `az containerapp
exec` were available to this account. The platform now logs the code itself,
from the one place that still sees the body (`lib/auth/entra-token-error.ts`,
`auth.entra_token_error`). The first deploy of that logging showed the
assertion wrapper **had never run**: the Entra provider ships a `customFetch`
of its own, and Auth.js keeps it over one passed as an option, so every
production token request since the 17th went out with no assertion
(`AADSTS7000218`). The wrapper is now set on the provider object, composed
over Auth.js's own fetch, and the test resolves the provider through Auth.js's
real `parseProviders`. **Built on `fix/sso-provider-custom-fetch`, and it
signs in: production sign-in has worked for weeks, used by the admins, Mahi
and two testers.** `WHY-ITS-BUILT-THIS-WAY.md` § 56;
`runbook.md` → *Production sign-in bounces to
`/signin?error=OAuthCallbackError`*.

A defect Part B surfaced: the deploy workflow's firewall step passed the server
as `--name` and the rule as `--rule-name`, so it could never have run. `-s` is
the server and `-n` is the rule. It only executes on a GitHub runner, one step
before the migration, so nothing local would ever have caught it; a test now
asserts both invocations.

The subscription id and resource group are in `infra/main.parameters.json`
(gitignored) and CI variables only; `tests/deploy-guards.test.ts` fails the build
if either appears in any deployment file **or** in the documentation, including
the verbatim access requests in `runbook.md`.

**Phase 8 complete, verified live.** Reply / reply-all / forward via Graph's own
`createReply*` operations, compose from scratch, move, delete to Deleted Items,
and attachment download / add / remove. Every one of them produces or edits a
draft that opens in the **Phase 6 editor** — there is one editing surface and
adding a second is a mistake. `permanentDelete` is exposed nowhere and a test
enforces that. `docs/phase-8-verification.md` records what Exchange actually
did, including four claims the docs had wrong; `scripts/co-verify-phase8.ts`
re-runs it and never sends.

One guard changed, deliberately: the ZZTEST fence now skips Exchange's own
`RE:` / `FW:` prefixes, because `createReply` names its draft `RE: <original>`
and every derived draft would otherwise be uneditable outside production. A reply
to a real change order is still refused. See `runbook.md`.

Folder search is subject-only as a result: `$search` returns ids that go stale on a
move, so it is not used. See the list above.

**Phase 9 Part A complete. Part B evaluated and DECLINED.** Conversation
grouping, concurrent-edit honesty and resilience shipped. Graph change
notifications were measured against and turned down: Exchange propagates a write
into a folder listing in under 250ms, so the poll interval was the entire delay.
It went from 60s to **20s** — 180 requests an hour per focused tab, 0.3% of the
~10k-per-10-minutes budget — and a subscription lifecycle, a three-day renewal
job, a public validation endpoint and dropped-notification reconciliation were
judged not worth the remaining 20 seconds for one to three users. **Do not
rebuild the case for webhooks without a new measurement**; the reasoning and the
conditions that would reopen it are in `docs/PHASE-9.md` and `runbook.md`.

The one design decision that phase turned on: **a grouped listing collects the
folder to a cap and groups the complete set. It does not group a page and it has
no cursor.** A group assembled from one page renders a factual claim — "4
messages, newest 08-25" — that is false when the rest of the thread is on page
two, and Graph offers no per-message conversation size to notice it with. The
collection is ordered newest-first with no `$filter`, so what a cap drops is the
oldest; a thread can be missing early replies and never its newest message, and
the banner says exactly that. Flat mode keeps the paged cursor and is the way
past the cap. Do not add paging to `listConversations`.

Grouping is on `conversationId`, never subject: `CCHMC Bulletin 12` really does
hold two different conversations with a byte-identical subject line, and merging
them would have produced one thread of eleven with a false count.

Grouping is display only. No action anywhere takes a conversation.

`docs/phase-9-verification.md` records what Exchange actually did. Four of the six
sync directions still need a person acting in Outlook and are marked not-run
rather than assumed.

Grouping is scoped to the open folder, so a conversation row reads "7 in this
folder" rather than "7 messages" — a thread spans folders, and the folder-scoped
count would otherwise be a false claim about the thread.

**Phase 10 complete — the admin panel holds up at volume.** The audit log is
readable: `/admin/audit` filters by target, actor, action and date range, an
employee's own history is inline on their page, and `describeAuditEvent` renders
a row as a sentence rather than an action string beside two UUIDs. An action the
build has no wording for renders as itself and says so — a viewer that invented
prose for an unrecognised action would be worse than one that admits it, and
`KNOWN_ACTIONS` is a total record so adding an action without wording stops the
build.

Bulk grant, revoke, enable and disable, with a confirmation naming the count and
one audit row per employee. The bulk path calls the same guarded `setStatus` an
individual change does, so the four guardrails apply to every member of a
selection; refusals are reported by name and by reason rather than as a count.

Sorting by name, status and last sign-in, a "no grants at all" scope, per-value
employee counts on the positions and departments lists, and two visually distinct
empty states. Every sort carries a name-then-id tiebreak, which is load-bearing:
sorting 130 employees by status is one run of 111 ties, and without it a page
boundary repeats one row and drops another.

Tested against a deterministic 130-employee fixture, not four rows.
`runbook.md` has the operational notes under *Admin panel (Phase 10)*.

**Phase 11 complete — the automation is verified undisturbed.** Nine phases of
platform work have not touched the change-order pipeline, and this is now
*observed* rather than argued from the design. No flow ran inside any of the three
platform write windows, no new failure type appeared after the platform first
connected on 2026-08-19, `Bid Tracker.xlsx` holds no ZZTEST row and its table
binding still resolves, no sentinel was written during a platform window, and the
scheduled tasks are on cadence. Three independent sources — portal run history,
tracker state, mailbox contents — agree on the same events.

Two things a repeat run will see and should not report as new: the tracker's
pre-platform test rows use the **`ZZ`** prefix, not `ZZTEST`, so sweep it for `ZZ`
and discriminate by date; and `CO Intake 1`'s documented no-CO-form stop now ends
as **Cancelled** rather than Failed, after a deliberate change by the flow's
owner. `docs/phase-11-verification.md` is the record, and `runbook.md` has
the repeatable procedure including the portal and SharePoint steps.

Still open: the two Exchange admin checks (operator Full Access, and
`Test-ApplicationAccessPolicy`), and one unexplained weekday gap in the
scheduled-task reports on 2026-08-18 — pre-platform, so outside the phase.

**The UI redesign shipped.** Not a numbered phase; it landed across several. The
palette is sampled from `public/phb-logo.png` rather than invented, and every
value carries the measurement that justifies it — a two-tier fill/ink split
exists because only purple and maroon clear WCAG AA as text. Archivo and Figtree
are split **by role, never by size**: Archivo is signage, Figtree is anything a
person reads. The quartered diamond is the signature at three sizes, and the
tinted radial ground carries the dashboards. BAS was rebuilt around a hero tile,
Home became a personal launcher, and Change Orders was softened with resizable
panes, breakpoints and keyboard navigation.

Two rules from it that are easy to undo by accident, both enforced in code:
**decorative colour and semantic colour are disjoint sets**, and **the Change
Orders reading pane stays quiet while its chrome went soft** — the test is
competing content, and a vendor's own email is competing content. See
`WHY-ITS-BUILT-THIS-WAY.md` §§ 38–39, `docs/DESIGN-BRIEF.md`, and the token
comments in `app/globals.css`, which are the authority on any colour value.

**Phase 12 Parts A, B, C and D complete — Part D's six steps landed
2026-10-28/29; Part E is built and its shadow window met every exit
condition on 2026-12-10 (its own entry, below).** The change-order engine —
`run_workflow.py`, ~196 KB, which had no version control at all — is now a
repository, `phb-co-engine`, with the first commit verified byte-identical to
the SharePoint copy. `docs/12-ai-layer-inventory.md` is the inventory every
later part depends on, and it distinguishes what was observed from what was
inferred.

Two findings from it that change what a later part may assume:

- **A dormant `Bid Tracker.xlsx` write was found in the engine and removed** —
  the one deliberate logic change in Part B. It is the exact operation that
  silently breaks a Power Automate table binding, it had run before, and the
  broken-table artifact is still on disk. Guarded now by a test.
  `WHY-ITS-BUILT-THIS-WAY.md` § 40.
- **Conversation grouping is not what makes the mail screen slow.** The folder
  tree is, and its cost was serialisation rather than volume. Measured, fixed,
  and recorded in `runbook.md` → *The Change Orders screen feels slow*.

**Part C, complete.** The engine is containerised and reaches SharePoint
through `GraphFileStore` as its own app registration — `Sites.Selected`,
granted Write on the AI Sandbox site only, with a federated credential that
names the platform's production identity, so it authenticates only from
inside Azure and holds no secret. The store is confined to the root it is
given and refuses `CO Managment Process` by name at every call and at
construction, before any token is fetched. The two-store comparison
(`tests/compare_stores.py`, one container, both halves on the same inputs,
the Part E equivalence definition as the bar) reached **eight of eight
EQUIVALENT on the fifth run, `20261028-155543`**, both halves reading the
same intake for every two-intake CO. It took five runs, and the four before
it failed in the instrument or the engine and never in the store: inputs
byte-checked where SharePoint rewrites workbooks (run 1); the instrument's
own report directory outside the engine's jail (run 2); the job never
updated to the fixed image, and then one `os.path.getmtime` the Part B
guard could not see because a key function is a reference, not a call (run
3); the local tree's back-to-back mtimes tying on the job's kernel so the two
halves read different intakes (run 4). **`docs/phase-12-part-c-verification.md`
is the record** — the bar, the five runs, what the result proves, what it
does not (no PDF rendering in the image, the later gates, flow triggering,
concurrency, speed at volume: the Graph half is about twenty times slower per
CO), and what was kept and deleted, with the reasoning run by run (the
Part C plan was retired into it on 2026-12-07). Two guards later parts inherit: the file-access scan
in `phb-co-engine` reads references with aliases resolved, and
`tests/test_no_fs_bypass_runtime.py` replays the fixture COs with the engine
forbidden to touch its tree. The job and the scratch copy were deleted on
2026-10-28; the verification record says how to recreate both.

**The two before-cutover items, both decided yes and both CLOSED on
2026-10-28 (the verification record's two *Before cutover* sections):**

1. **The intake-selection rule — done, in the repository** (merged).
   `_find_intake_json` takes the newest `intake_*.json` by the creation time
   Gate A stamped into its name, reading the store's mtime only for a legacy
   `intake.json` or a tie, the exact name last; eleven tests, differential
   still eight of eight. A read-only survey of the live tree found no folder
   where name order and either clock disagree, so no current outcome changes.
   **The laptop's engine keeps the old rule until cutover**, by decision;
   it is item 1.1 of the cutover checklist, `docs/PHASE-14.md`.
2. **The flow-trigger check — PASSED, two samples.** A throwaway flow in the
   owner's account on SharePoint's *When a file is created (properties
   only)* fired for both files the engine's identity wrote through Graph by
   the engine's two sentinel shapes (one PUT; PUT then rename), under their
   final names both times, no `.tmp` ever seen; the job logs and the four
   Graph items name `phb-co-engine` as creator. Phase 14 is no longer gated
   on it. The job, the folder and the flow are deleted.

**Part D, complete 2026-10-29 — the classifier is code with four model
judgments.** `phb-co-engine/AI Files/CO Intake Engine/co_classifier/` does
what the laptop's `co-response-classifier` Cowork task does, and the
inventory's claim held: the intake engine makes no model call and the
classifier is the only judgment. What A2 did not say and D1 found: most of
the classifier's task is a rule the spec states outright (the pm_thread
first-check, the conversation-id lookup, the duplicate CO Key refusal, the
received-count derivation, the rename target, the note template) and is
now tested Python; four judgments go to `claude-opus-5-5` — bid leader on
ambiguity, classification, Q&A extraction, CO match by body inference —
each behind a switch (`CO_CLASSIFIER_MODEL_STEPS`), each through one client
that reads **`CO_ANTHROPIC_API_KEY` only**, sends one turn with structured
output and no tools, validates the answer against a closed schema and then
against the candidates code supplied, and logs metadata and never the
email. **A judgment may always decline**, and every decline is
`needs_human` through the existing Flow 2 route. Measured, not argued: the
laptop's twenty live answers were captured read-only as fixtures and every
step was replayed three times against them under
`docs/phase-12-part-e-equivalence.md`'s bars — 15 of 17 matches equivalent,
every item the laptop declined declined by the container too, **no STOP row
ever**, no instability with all four judgments on. Three things the owner
decided on the way are **named divergences** from the laptop, recorded in
the equivalence doc and carried to the live spec at cutover: a
`@phb1899.com` sender in a vendor thread is never a vendor reply (code,
before the model; forwarded vendor content goes to a person); one Q&A entry
per commitment, not per email; `answers_note` for an answer to a
scope-request note. Two things the first real call found that no fixture
could: the structured-output grammar refuses `minimum` and `maxItems` (the
request carries a stripped copy of the schema, our validator keeps the
full one), and a toy prompt was refused under `reasoning_extraction` while
the real one was not. The archive sweep runs through the store with a
differential against the shipped script; the response-side scripts ride in
the image by name; the job spec is `infra/classify-job.yaml.template`,
Manual trigger, the key as a Key Vault reference under the platform's
identity — **`coAnthropicApiKeyInKeyVault` stays false**, because the web
app never reads it. Both Anthropic keys are **personal keys linked to Jim**,
kept that way by the owner's decision of 2026-10-29 as an accepted risk:
the day Jim leaves the organization, Anthropic archives his keys and both
the Analyze tab and the classifier stop at the next call (`docs/PHASE-14.md`
item 0.6; `runbook.md` → *Both Anthropic keys fail at once*). The repo's `render_qa_pdf.py` differs
from the live script (item 1.12). `docs/phase-12-part-d-verification.md` is
the record, D0 through D6; `runbook.md` → *Running a classifier pass, and
reading its summary and log*; `WHY-ITS-BUILT-THIS-WAY.md` § 75.

**Part E — built, waiting on one grant (2026-10-30).** The plan was approved
on 2026-10-29 (`docs/phase-12-part-e-plan.md`, § 14 the owner's eight
decisions, § 15 the dates) and every delivery item that does not need the
reader's grant was built the same day and the next, in `phb-co-engine`
(`co_shadow/`: the read-only reader - GET only by construction, its own
app registration, the live folder named in one module; the capture renamed
by role with attachment bytes never read; the batch, the pairing and strip
rules, the feed, the collector with the Part E scorer lifted unchanged into
the package, the report and `WINDOW.md`, the STOP file the feed refuses to
run past; the intake replay as an instrument beside the differ, with the
state-prefix rule) and in this repository (three jobs behind
`enableCoShadow` in the template, two identities, one secret; `runbook.md`
→ *The change-order shadow run*). **The one external dependency is Request
6**, the reader app registration with Read on the live folder, sent
2026-10-29. The window starts the business day after it lands; the floor
is **five laptop weekdays** after the first clean batch — **cut from ten
by the owner on 2026-11-30**, because the grant has consumed the calendar
and Part C already proved eight of eight (plan § 14a) — and the exit is
path coverage, every other exit condition unchanged; any failure extends
the window rather than shipping. `docs/phase-12-part-e-verification.md` is the
record, to be filled week by week; `WHY-ITS-BUILT-THIS-WAY.md` § 76.
**Amended by the owner on 2026-12-04 (plan § 14b):** day one still needs
a clean batch; after it, a weekday whose snapshot preceded the laptop's
run counts toward the five even with no new item; and a FAIL may be
explained as *the laptop-side record is not classifier output, with
evidence* - first used to exclude `ZZ-PMTEST-0001` and `ZZ FIX2 DT-01`,
which the reports still print. As of 2026-12-04 there is no day one yet.
`WINDOW.md`'s day count knows neither rule; the record is the count.
**Amended by the owner on 2026-12-07 (plan § 14c): the floor is four
counted weekdays, ending Thursday 2026-12-10**, for the calendar before
the owner's departure, giving up one quiet day; and the other exit
conditions have a deadline - by Thursday's 23:00 UTC report every path
observed or exercised synthetically, no STOP, every FAIL explained, or
that condition and not the calendar decides the close. **Day one was
2026-12-07.** Read that day, three paths were uncovered and the report's
table was wrong in four places; `phb-co-engine` #28 carries the two
`ZZSHADOW` exercises (near-duplicate keys, a duplicate CO Key), the replay
of a resubmission with the form the laptop kept at each attempt (the
engine re-scrubs on the form's bytes, not on a new intake file), and the
collector's corrections. **Merged, built and deployed the same day as
`part-e-shadow-ab9c3a3`, and by that day's 23:00 UTC report every path
was observed or exercised**: both exercises held three runs of three and
the chain replayed EQUIVALENT through Graph. The record's *Week 2* has
each run and what it does not show; the count stood at one of four that
evening and **two of four after Tuesday 2026-12-08**, a day with no new
item, the laptop's two runs each after a snapshot, and `CCHMC 18` scrubbed
by the laptop and replayed EQUIVALENT.
**Every exit condition held at the 23:00 UTC report of Thursday
2026-12-10, the deadline plan § 14c set**: four counted weekdays (Monday
to Thursday; Wednesday and Thursday, like Tuesday, with no new item), no
STOP row in any of the window's 20 reports, no FAIL row beyond the two
excluded items', every path observed or exercised, and every execution
since the 20:45 UTC feed of 2026-12-02 `Completed` (95 of them; the 21
that failed are all on 1 and 2 December and explained in the record).
**Read what that is before relying on it**: the cloud path proven on the
live timetable, and seven intake replays EQUIVALENT against the laptop's
engine, on one classifier item captured live before the laptop ran - the
owner's own test reply, answered by the internal-sender rule in code. No
vendor's live reply was classified ahead of the laptop. The record's
*What the window proves, and what it does not* is the list, and its
*Closing* says whose decision the close is. **Closing stops nothing**: the
three shadow jobs run until a person deletes them, and the copy is
deleted on 2027-01-15.
`runbook.md` → *The synthetic exercises*.

**Two findings from cutover prep, 2026-11-02, both true today.** (1) The
`phb-co-engine` image never carried `infra/`: the three shadow jobs in the
Bicep run `sh /app/infra/<script>` and every one would have failed on its
first line. Fixed in `phb-co-engine` (the Dockerfile copies `infra/*.sh`,
the image's own check asserts them, the image test holds it); **the shadow
image must be built from a checkout with that fix** — `runbook.md` → *The
change-order shadow run*, step 3, and the symptom entry beside it. (2)
`render_xlsx_to_pdf` has no caller, in the laptop's engine or the
repository's, so the intake engine renders no PDF on either side and
LibreOffice changes nothing it writes; cutover item 1.7's premise is
corrected in `docs/PHASE-14.md`, `docs/12-ai-layer-inventory.md` § 3c and
`docs/phase-12-part-c-verification.md`.

**Cutover prep was built on 2026-11-02 and held until the day. Cutover
happened on 2026-12-11 and both pull requests merged that morning** (the
cutover entry at the end of this log). As written while it was held: two
draft pull requests
titled `[HOLD until Part E passes]`, one per repository, not to be merged
until the shadow window passes. In `phb-co-engine`: the one code change that
is cutover — `GraphFileStore` no longer refuses `CO Managment Process` by
name, the root jail is its only fence, the shadow package keeps its own
refusal of a copy root in the live tree, the Part D classify job keeps to
`scratch`, `tests/test_cutover.py` holds all of it and the real engine
pointed where the laptop points runs past the old fence — plus the two
production job scripts and the spec mirror's § 1.5 and § 3.1.1 (items 2.3
and 2.4, placed so no prompt extract moves). In this repository: the two
production jobs behind **`enableCoLive`** (off, every live value blank, held
by the deploy guards in source and compiled ARM), `docs/PHASE-14.md` § 8
(every item's prep status, item 0.5 answered) and § 9 (the order of
operations on the day), `runbook.md` → *Cutover: turning the live engine
on*, `HANDOVER.md` rewritten for the person who inherits the rollback, and
`docs/phase-14-spec-and-prompt-edits.md`. The owner decided the same day:
the lock stays (1.6), the image is built without LibreOffice (1.7, the
unused function a later cleanup), the SharePoint engine copies are not
replaced on the day and the Cowork task is not edited (disagreements 7 and
8). The rollback is written for someone with no background (`runbook.md` →
*Rolling the change-order engine back to the laptop*), owned by whoever
currently owns the platform, Jim Schwarz the person to ask if nobody does.
`WHY-ITS-BUILT-THIS-WAY.md` § 111. **Brought up to `main` on 2026-12-09:**
the two jobs are named by variables and carry a failure and a silence rule
like every job (Phase 13's guard; their bands are not back-tested), and the
classifier's Azure name is `<baseName>-co-resp-classifier` - the laptop
task's name is 35 characters with the production `baseName` against Azure's
cap of 32 and would have failed the cutover deployment. In
`docs/PHASE-14.md` the tracker-download item is 1.14 and the two decided
disagreements are 7 and 8, `main` having taken 1.13 and 6. **Corrected on
2026-12-10, the day before the planned cutover:** § 9 and the runbook's
cutover and rollback sections said a flag turned off removes its jobs. A
read-only what-if of the cutover deployment read the shadow jobs and their
rules as *Ignore*, so the shadow's five jobs and five rules are deleted by
hand once cutover has settled (§ 9 step 9; `runbook.md` → *After cutover:
deleting the shadow jobs and their rules*), and **a rollback deletes the two
live jobs by hand, with no deployment** - the old page told its reader to
wait for them to disappear. The same what-if un-parks the collector check
job unless its cron is passed again. The copy is deleted on 2027-01-15.
**Item 1.13 does not gate cutover** (the owner, 2026-12-10): it is built
nowhere and is the successor's first engine task.

**Part C therefore has nothing left that gates Phase 14.** The one item it
left open, the `PnP.Powershell` certificate on the `phb-co-engine` app
registration, was **decided on 2026-11-02: it stays**, an accepted exposure
(`runbook.md` → *Decision — the `PnP.Powershell` certificate on
`phb-co-engine` stays*; `docs/PHASE-14.md` 6.1). **Everything any document
says must happen at, before or after cutover is gathered in one place,
`docs/PHASE-14.md`, each item with its source** — the cutover diff, the
prompts' change of authority, the schedule, rollback, and where the
documents disagree. Add to it only from a source document.

**The BAS collector's first sync takes everything, and every pass checks that
it did (2026-09-17).** The first sync of PHBoffice reported 28/28 points ok with
four points at zero records: the collector's first-sync window was 30 days and
those change-of-value histories had gone quiet 35 days earlier. Now a point with
no checkpoint starts at the station's own oldest record and pages by `limit`,
and every pass compares the station's reported count with what the platform
holds, recording `complete` / `backfilling` / `incomplete` / `unknown` on
`bas_sync_checkpoints` and making a run with an incomplete point `partial`. The
columns are this repository's (`add_bas_completeness`); the logic is the
collector's (`phb-bas`). **Apply both migrations before updating the
collector** (`add_bas_completeness`, `add_bas_measured_horizon_and_visibility`)
— it refuses to run on a schema missing either. `WHY-ITS-BUILT-THIS-WAY.md`
§ 44; `runbook.md` → *A BAS run says `ok` and a point holds nothing*.

Same day, four amendments from the first live result: the query has **no upper
bound**, because the PHBoffice JACE's clock is 22 minutes ahead of the host and
a host-bounded query hid its newest records (the offset is now measured every
pass and recorded on `bas_stations`); the roll horizon is **measured** from a
full buffer's span and preferred to capacity × interval, so a change-of-value
point needs only `capacity`; the verdict is **read** by the view, the health
screen and `healthcheck.py`; and a `--only` filter that matches nothing on a
station skips it rather than recording a fake failed run. Fixing the JACE's
clock is a station change and is open. `runbook.md` → *A BAS station's clock is
wrong*.

**B8.1 complete — the point-management schema, and nothing else (2026-09-17).**
`bas_points` gained `label` (what a person calls a point) and `is_visible`
(whether it appears on the browsing screens), both defaulting to how every row
behaves today. The distinction that must not blur: **`is_active` is whether the
collector fetches a point, and turning it off loses data permanently;
`is_visible` is whether a screen shows it, and costs nothing.** Collect
everything, filter what you see. The column comments say so and a test asserts
the wording. The `display_name` trap — a person's name on stations, Niagara's
on points — was resolved with a new column rather than a rename, because the
collector writes the point column by name and a rename would fail every
collector pass until phb-bas caught up; the Prisma field is
`niagaraDisplayName` so TypeScript reads correctly. **`discover` never writes
either new column**, proven by `test_point_management.py` *(phb-bas)* against
the real migration on a throwaway cluster. No screen, no API; B8.2 onward not
started. `WHY-ITS-BUILT-THIS-WAY.md` § 45; `runbook.md` → *A point's label or
hidden state disappeared*.

**B8.2 complete — the read-only Points list (2026-09-17).** Expanding a station
in Settings lists its points: label, Niagara name, the station's own name for
it, role, equipment, collected, completeness, visible. Loaded on expansion from
`GET /api/modules/bas/settings/stations/{id}/points`; the count on the station
row is a joinless count inside the tree query, so it is right without anyone
expanding. **Uncollected points are shown**, with the reason beside them in
plain words (next entry). **The list carries its own counting guard** — `rendered` from the joined query
against `inDatabase` from `count(*)` with no joins, red on screen when they
disagree — and six mutations of the query each fail the test. No filtering on
`is_visible`, no editing, no search; the six views, Point Explorer and
Collection Health are untouched. Org scoping is a source-text assertion only,
recorded in `docs/testing-blind-spots.md`. `runbook.md` → *The Points list says
it could not place N points*.

**Why a point is not collected is now recorded (2026-09-17).**
`bas_points.inactive_reason`, five values closed by a CHECK —
`niagara_system_log`, `alarm_history`, `reconfigured_cfg0`, `manual`,
`no_longer_reported` — and a second CHECK forcing it NULL whenever `is_active`
is true, so a row cannot claim a reason for being off while it is on; anything
that reactivates a point clears the reason in the same statement.
**`Global_Alarm` is `alarm_history`, never a system log**: it is building data
that needs its own table, excluded later and deliberately. The migration
backfilled the nine inactive points on live by exact name and `_cfgN` suffix
and reports what it left. The collector *(phb-bas)* writes the reason at both
places it deactivates a point, defines the values once in
`collector/reasons.py`, and its `test_inactive_reason.py` reads the CHECK back
out of the catalog to prove the two sets match — as does
`tests/bas-schema.test.ts` for the TypeScript copy. One behaviour change rode
in with it: a point marked `manual` or `reconfigured_cfg0` **stays off across
a rediscovery**, where before the collector re-activated every history the
station reported. **Deploy the platform migration before the collector.**
`runbook.md` → *A point reads "Not collected", and what the words beside it
mean*.

**`add_bas_comments` was not the trap it looked like.** Live's
`_prisma_migrations` has it twice: rolled back at 15:13 on 21 August, re-applied
at 15:14 — Prisma retries a rolled-back migration on the next deploy. Live and
a fresh database carry the identical 45 column comments. What is true of it is
true of every applied migration: edits never reach a database that has applied
it. `20260917235000_restate_bas_comments` re-states the whole set as the
convergence point, and a `README.md` beside the old file says do not edit it —
beside, not inside, because `prisma migrate dev` treats a changed checksum on an
applied migration as grounds to reset the database. `runbook.md` → *A
migration marked `rolled_back` on live*.

**`migrate dev` has a database of its own, enforced by the CLI (2026-09-17).**
Locally `DATABASE_URL` is the database the collector writes — 44,750
`bas_readings` rows, back to February 2024, most gone from the JACE — and
`prisma migrate dev` pointed at it until Prisma offered to reset it.
`prisma.config.ts` now routes `migrate dev`, `migrate reset` and `db push` to
`MIGRATE_DEV_DATABASE_URL` and refuses them if it is unset, remote, the same
database as `DATABASE_URL` or `TEST_DATABASE_URL`, or holds any `bas_readings`
row; everything else, `migrate deploy` included, still reads `DATABASE_URL`,
so CI and deploy are untouched. Verified against the live database: both
commands refused with the row count, and `migrate dev` against the empty
`phb_platform_dev` applied all 17 migrations. **The guard is in the config,
not an npm script, because the CLI cannot connect without loading it.**
Prisma 7 separately halts `migrate reset` when run by an AI agent and asks
for a consent variable; a person runs that command, the agent does not supply
the variable. The collector side was checked too: `bas_collector` is DML-only
on `bas_*` and has no grants on the dev database. `WHY-ITS-BUILT-THIS-WAY.md`
§ 46; `runbook.md` → *Which command touches which database*.

**B8.3 complete — show/hide, and the risk rule (2026-09-18).** The *Shown*
checkbox on the Points list is editable: `PATCH /settings/points/{id}` with
`{ visible }`, one field, no `isActive`, audited as
`bas.point_visibility_changed` with `collected` recorded beside it. A hidden
point leaves the Point Explorer picker and the Collection Health table and
**nothing else** (until 2026-11-20, when it also left reports, Analyze and the
stuck-value check - see that entry) - it stays in every risk figure and completeness count, the
totals never see `is_visible`, and `describeHiddenRisk` was extended rather
than duplicated: *"No points at risk are listed in the table below, but 1
hidden point is at risk."* Tested by hiding the only at-risk point in a
building. `is_visible` is in none of the six views, on purpose.

**A hole predating B8.3, found and closed the same day:** every Collection
Health figure was `FILTER (WHERE is_active)`, so the collector marking a
vanished history `no_longer_reported` **removed it from the at-risk count** -
a deleted trend made the dashboard look better. Verified on live inside a
rolled-back transaction (6 → 5). Such points are now counted on their own
line and listed by name with their last record in an always-rendered card,
not folded into the at-risk hero; the four deliberate reasons stay out of
every figure. Both rules were mutation-checked. In phb-bas the same day: the
reconfigured-pair message now reads both halves' state from the database
(both active / resolved / exactly what was found) instead of asserting
"BOTH are registered and active" blind, and the skipped-folder line says
that `RV` may be a separate controller needing its own station row.
`runbook.md` → *Collection Health counts a point its table does not list*,
*Collection Health says a point is no longer reported by the station*.

**Roll-horizon reporting: three distinct states, and the shortest span
(2026-09-18).** Read against live: eight office points with capacity 500 and
no interval, all change-of-value trends. Six had never filled their buffer
(`OperatingState` 320/500 over 2.5 years) and read `roll_horizon_unknown`
beside an instruction to fill in an interval that does not exist; two were
full and rolling, and the same `Unit_Status_Mode` that measured about two
hours on the 17th measured ten on the 18th, because a COV point's span is how
hard the equipment cycles - storing the latest reading let a quiet afternoon
erase the evidence. Now: **configured** (capacity x interval), **measured**
(the buffer has been seen full; the horizon is the **SHORTEST** full-buffer
span ever observed, `bas_sync_checkpoints.shortest_full_span_s`, written as
`LEAST(existing, new)` by the collector every pass and LEAST-ed again with
the current span by the view; the current span is shown beside it), **not
full yet** (`roll_risk = 'buffer_not_full'`, count below capacity, nothing
overwritten, informational, in no risk figure, says how full - 320 of 500),
and **unknown** (capacity not recorded or no count from the station; still
amber). Backfilled from the one observation held; the value can only get
shorter and a person may lower it, never raise it; the one reset is a capacity
change on the station. **No code path suggests filling in an interval for a
change-of-value point**: the collector words the unknown warning from the
spacing of the readings it holds and stops when that spacing is uneven, and
its `implied_interval_s()` guess is gone. Wherever a horizon is shown - sync
output, `healthcheck.py`, Collection Health, the Points list - the three
states are named distinctly. Every rule was mutation-checked, including the
shortest-span logic replaced by the latest value. **Deploy the platform
migration (`add_bas_shortest_full_span`) before the collector.**
`WHY-ITS-BUILT-THIS-WAY.md` § 48; `runbook.md` → *The roll horizon column
shows two numbers*, *A point reads "Not full yet"*.

**One at-risk predicate (2026-09-18, same day).** The live screen read *"4
more points are at risk but hidden"* over *"0 — Nothing at risk"*: the tile
counted from `AT_RISK_ROLL_RISKS` and the hidden-point sentence counted
`roll_risk <> 'ok'` in SQL, and the roll-horizon change had moved only the
first. Two more private definitions were found (the headroom badge's unknown
share, the "N of M reporting" ratio). All of them now call `isAtRisk` /
`atRiskCount` over the one list in `lib/modules/bas/types.ts`; the only SQL
predicate left is generated from it. `tests/bas-at-risk-predicate.test.ts`
drives every surface from one fixture holding every horizon state and fails
if the list literal appears anywhere else or any source decides from `ok`.
Do not write `roll_risk <> 'ok'` or `risk === "ok"` to mean "at risk" - ever.
`runbook.md` → *Collection Health says N points are at risk but hidden, over a
tile that says none are*; `WHY-ITS-BUILT-THIS-WAY.md` § 49.

**Home dates itself from activity, not authentication (2026-09-18).** The
greeting read "Last signed in on Monday" all week because a session lasts
days and `previous_login_at` is the sign-in before the current one. Two new
columns on `employees`: `last_active_at`, the live value, written by
`requireAuthenticated` on deliberate page loads and navigations only,
throttled to one write per five minutes; and `previous_active_at`, the
**anchor**, frozen for a calendar day (**America/New_York**, never UTC) and
the ONLY value the greeting and digest read. **Do not read `lastActiveAt` on
Home** - the window collapses to zero and the digest empties silently; a
source-text test and a CHECK (`employees_previous_active_before_last`) both
refuse it, and the mutation was run: eight tests fail. Background polls are
not activity because they go to `/api/*`: the middleware stamps
`x-phb-page-request` from the **pathname** and the guard reads only that.
**Not from headers** - Next hides `rsc` and `next-router-prefetch` from both
the middleware and a render, which an end-to-end test over a socket found
after the unit tests had passed. Prefetches are excluded by structure: a
prefetch never renders past a `loading.tsx`, so `AppShell` is the one caller
passing `recordActivity: false` and every page's own guard call records. A
NULL anchor renders nothing - no "first time here". Wording: "You were last here yesterday at 4:52
PM", and the digest heading carries the same phrase. The login columns are
unchanged and remain the audit record. `lib/activity/`;
`WHY-ITS-BUILT-THIS-WAY.md` § 51; `runbook.md` → *Home*.

**B5 complete — the Analyze tab (2026-09-21).** A question box over the
sensor data, at `/bas/analyze`, between Point Explorer and Settings. The
model writes ONE `SELECT`; it runs as a dedicated PostgreSQL role
(`bas_analyze`, `npm run bas:analyze:role`, same allowlist shape as
`bas_readonly_platform`, credentials table withheld) inside a `READ ONLY`
transaction, as the body of a cursor, over the **extended protocol** — that
last word is load-bearing: `pg` falls back to the simple protocol when the
bind array is empty, and the simple protocol ran a smuggled second statement
until a test tried it. Statement timeout 15s, row cap 200, six questions a
minute per employee. **Provenance is computed by our code after the query
runs** — gap hours clipped to the resolved range from `bas_data_gaps`,
unknown-horizon points from `horizon_state = 'unknown'`, coverage from
`bas_readings` — and rendered on every result, never collapsible (until
2026-12-10: a dropdown since, closed by default, its warnings on the closed
header - that entry, below). **Zero
rows is not zero:** a result with no rows, or one row that is all NULL, is
its own `no_data` kind, the summariser is never called for it, and the
explanation is written from coverage. Every question is one audit row
(`bas.question_asked`) and one log line, both carrying the question and the
SQL. Two variables, both lazy: `ANTHROPIC_API_KEY` and `BAS_ASK_DATABASE_URL`;
missing either renders a not-configured state. Neither was in
`infra/main.bicep` when B5 shipped; both are now, as Key Vault references
(the 2026-10-01 and 2026-10-13 entries below), and both are set in production.

**Verified live the same day, once a working key arrived**, and the live
runs found three things a scripted planner could not: the widening rule
keyed on `bas_readings` rather than on a declared period, so a gap question
over `bas_data_gaps` showed *Scope: none, Gaps: NOT COMPUTED* beside a
resolved range; the model wrote `now() - interval '30 days'` and declared no
range, so nothing widened at all; and a 30-day average came back from ten
days of readings with only the model happening to mention it. All three are
now the platform's: a declared period widens on its own, a time expression
with no declared range is sent back once and then flagged *Period not
stated*, and **`coverageShortfall`** compares the range with `min(ts)` /
`max(ts)` and renders amber on every answered result — *"Any figure above
describes 10 days of the 30 days asked about."* `npm run bas:analyze:verify`
asks a building-specific 30-day average precisely because that is where the
silence is dangerous, and fails the run on either fault.
`docs/bas-b5-verification.md` is the record, results pasted verbatim.
`WHY-ITS-BUILT-THIS-WAY.md` § 52; `runbook.md` → *Analyze*. **Added
2026-10-09:** every `Attempt` records `ran` (whether the SQL reached the
database), `databaseQueried(result)` decides from it, and a result it is
false for carries *No database query was run for this answer.* — a guard
refusal shows SQL and is still no query; the audit row carries the same
`queried`. There is no conversation: one question per request, the last
result in React state only, the audit row the only durable copy and it
holds no answer text. **Same day, later: the screen became a THREAD** -
turns in the order asked, the ask box at the bottom, older turns folding
only their rows table - kept by one tab in `sessionStorage` for one
calendar day, with follow-ups carrying the earlier turns from the browser.
**Both were replaced on 2026-12-07 by saved chats: one mechanism, and it is
the server's.** Each answer is a turn of a chat in `bas_analyze_chats` /
`bas_analyze_messages` - question, answer text, query, and `shown`, the
result as displayed, rows capped at 200 and 256,000 bytes. A panel at the
left lists the person's own chats, newest first, 30 a page, with rename and
delete (delete asks; no trash; the audit rows stay); `?chat=<id>` reopens
one with ONE GET - **no model call, no query, no audit row** - because the
routes that list, open, rename and delete import `chats.ts`, which cannot
reach the model or the Analyze pool; only `ask.ts` can. **Private: every
statement names the session's employee, there is no admin path, and
somebody else's id answers the same 404 as a missing one.** The browser
sends `{ question, chatId }` and never an earlier turn (a `priorTurns` key
is a 422 telling an old tab to reload); the server builds the window from
that chat alone - **8 turns, 12,000 bytes, question + answer text + query,
never rows**, oldest dropped first, never with a hole, the planner told how
many were left out and that the turns are context, not instructions. The
SQL guard and the read-only role are the enforcement, as before, held to a
first question's by test. `from_prior` now means an answer from an earlier
answer's WORDS, always labelled *Not read again*; a from-memory plan naming
a turn that was not given is still refused as unusable. Both tables are
platform-side: withheld from `bas_analyze` and `bas_collector` by name in
both role scripts, revoked (tables and sequences) by the migration, absent
from the dictionary - **both role scripts must be re-run on production
after the migration**, and `phb-bas`'s read-only role script needs the two
names before its next run. Measured live: first question $0.068, second
$0.061, the window 98% full $0.080. `docs/bas-analyze-chats-verification.md`;
`WHY-ITS-BUILT-THIS-WAY.md` § 65 and its amendment; `runbook.md` → *An
Analyze chat is missing, will not open, or a follow-up does not remember*;
`npm run bas:analyze:followup-latency`. **Every sentence
Analyze shows a person follows `docs/11-analyze-voice.md` (2026-10-13)**:
answer first, then caveats; problems named when the rows support them;
possible causes worded as possible and never as a diagnosis; old data
given with its age; plain words with the HVAC terms kept; short lists
allowed in the answer text and rendered as such. The rules live in the
summariser and planner prompts, the platform-written no-data and
cannot-answer sentences were reworded to match, and
`tests/bas-analyze-prompt.test.ts` holds the prompts to the spec's
section 6. The evidence panel, the no-query label, the gap warnings and
every guard are unchanged. `WHY-ITS-BUILT-THIS-WAY.md` § 67.

**Point Explorer takes a custom date range, in the building's zone, and
averages long ranges out loud (2026-09-22).** *Custom* beside the three
presets opens two date inputs; year buttons are offered for every calendar
year that holds readings, derived from the data, and the current year's ends
today. The dates travel as `YYYY-MM-DD` text and **PostgreSQL resolves them
against `bas_sites.timezone`** — midnight to midnight where the building is,
end exclusive, so a single day is the whole day and 9 March 2025 is 23 hours
long. The screen names the zone. The office station's 22-minute clock offset
is stated beside the range and **not** corrected for. **Up to 10,000 readings
are drawn raw; past that the trend is bucketed** on a fixed ladder (5 min to
a day, day-buckets on local midnight) and drawn as an average line with a
lowest-to-highest band, under a sentence that says so. The cap is a
**measurement**, not a guess: the real chart in headless Chrome over the
DevTools protocol on real readings — under 400 ms to draw and to zoom at
10,000, half a second per zoom from 18,000, a 2.7 s hang at 70,000 — and the
table is beside the constant in `lib/modules/bas/range.ts`. A range with no
readings names the nearest data instead of drawing an empty chart; one that
starts before the data says where the data begins; the recorded gaps from
`bas_data_gaps` are outlined on the chart. **Collection Health keeps its
presets**: its range scopes only run history and the screen spans buildings,
so there is no single zone to resolve a date in. Tested over **real
readings** committed as fixtures (`tests/fixtures/bas-live-*.json`): the
11–12 September hole, a range from before the first reading, an empty
December, the 23-hour day, and the −40 °F sensor fault of 24 August surviving
into the band; the mutations that drop min/max, assume 24-hour days or cut
day-buckets with `date_bin` each fail a named test.
`WHY-ITS-BUILT-THIS-WAY.md` § 53; `runbook.md` → *The trend chart says
"Averaged to one point per …"*, *A custom date range is refused*, *Which
time zone a Point Explorer date range is in*.

**The per-point table on Collection Health scrolls (2026-09-25).** About
seven rows, then scroll within the panel - the same `max-h-72
overflow-auto` box with a sticky header the collector-runs and data-gaps
tables use, not a second pattern - with the row count in the heading. Every
row stays in the DOM and **no figure reads the viewport**: tiles, the
hidden-risk sentence, the reporting ratio and completeness are the service's
numbers over every active point, proved in
`tests/bas-health-point-table.test.ts` with 26 points where the box would
show seven. At hundreds of points the answer is virtualisation, not a
smaller cap or paging; `runbook.md` → *The per-point table on Collection
Health is slow* carries the chart's 10,000-item knee as the reference to
measure against.

**B8.4 complete — editable labels, one precedence, three-name search
(2026-09-25).** The *Label* cell on the Points list is editable; `PATCH
/settings/points/{id}` takes `{ label }` or `{ visible }`, **one per
request**, through a strict schema that refuses any other key - `isActive`
and `niagaraHistoryName` are 422, not stripped. Audited as
`bas.point_label_changed` with previous and new label and the oBIX key. A
point's three names have a precedence, **label → Niagara's `display_name` →
`niagara_history_name`**, and the browsing screens (Point Explorer picker
and selected point, Collection Health table, gaps, vanished points) show the
first that exists through ONE fragment, `shownPointName`; a source-text test
fails on a bare `point_name` in a SELECT or ORDER BY in `service.ts`.
Settings shows all three - the key is what you match against Workbench, and
it is editable nowhere. **The six views were not changed**: `point_name` in
`bas_v_*` is still Niagara's, for Grafana, `healthcheck.py` and the model's
SQL; a label is a preference of the platform's screens, the same class as
`is_visible`. Search - the Settings box and one on the Points list - matches
all three names, so a name pasted from Workbench (`$2d` and all) finds a
point the screen calls something else, and the list opens narrowed to the
tree's term. **The fallback is the normal path**: every real point has
`label` NULL and both real stations have `display_name` NULL, so
`tests/bas-point-label.test.ts` asserts every screen with no labels first,
then with Niagara's name nulled, then the station fallback, and seeds a
label only after. `discover` still never writes `label`:
`test_point_management.py` *(phb-bas)* was re-run against this checkout,
27/27. The "six hidden points" were answered from the audit log: every hide
was the B8.3 checkbox on 18 September, and one point is hidden today;
nothing else in either repository writes `is_visible`. Roles, equipment and
bulk actions were B8.5, below. `WHY-ITS-BUILT-THIS-WAY.md` § 54; `runbook.md` → *A
point has one name in Point Explorer and another in Settings*, and *Who hid
it, and when* under *A point's label or hidden state disappeared*.

**The BAS data migration to Azure is scripted and tested (2026-09-29), and
has since been run** — the deployed Point Explorer shows readings from 21
February 2024 and from today, because the collector on the office PC now
writes to the Azure server every 15 minutes (checked 2026-10-20/21).
`scripts/bas-migrate-to-azure/` — `export.sql` from the office
PC, `import.sql` into Azure in ONE transaction, `check.sql` after — moves the
fourteen `bas_*` tables once. The import writes every row as `bas_migrate_tmp`,
a role that exists only inside its transaction with INSERT on `bas_*`, UPDATE
on their sequences and SELECT on two columns of `employees`, so it is
**incapable** of touching the platform's tables rather than careful not to;
every non-`bas_*` table is fingerprinted before and after as well. It refuses a
target with any `bas_*` data (so a second run stops, verified), a schema
mismatch, and a credential row whose `updated_by` email has no employee in the
target — the one FK that leaves the family, carried as an email and resolved
there. Sequences are set past the highest id and checked. Tested against a
throwaway cluster as a non-superuser administrator, with the live 87,100
readings, and `tests/bas-migration-scripts.test.ts` drives the real files
through psql. `scripts/setup-bas-collector-role.sql` is the collector's role for
Azure, written from the live grants (nothing in either repo created it before).
**The container app had no `BAS_CREDENTIAL_KEY` and no `ANTHROPIC_API_KEY`** —
fixed in the template on 2026-10-01 (two entries down). `runbook.md` → *Moving
the BAS data to the Azure database* and the two sections after it;
`WHY-ITS-BUILT-THIS-WAY.md` § 57.

**The BAS screens are quiet when fine and loud when broken (2026-09-30).**
Display and wording only; no query, figure or predicate changed. The two
always-rendered check cards on Collection Health collapse to one line —
*Checks: station counts match · no vanished points* — when both pass, and a
failing check is its full card, in its tone, **above** the hero. The check
runs in both states: `evaluateChecks` is the one place either verdict is
decided, and *pass* is stricter than *green* (a filtered zero with vanished
points elsewhere fails). The Home tile leads with the state — *No points at
risk*, or *3 points at risk* in a maroon **mark on** the cyan fill, never a
recoloured fill — over the newest reading's age (until 2026-12-10: the tile
is the age alone since, in the same mark once over an hour old); headroom is
Collection Health's alone. Units are symbols everywhere (°F, %, inWC) from ONE formatter,
`lib/modules/bas/units.ts`, driven by the unit column and leaving the stored
value untouched. Every table in the module scrolls in the same seven-row box
with the count in its heading. About a dozen sentences of meta-commentary
went; the test for each was whether it stops a **number** being misread
(stays) or explains the **UI** (goes). `tests/bas-quiet-ui.test.tsx` drives
every quieted element into its failure state and asserts the loud wording
survived. `WHY-ITS-BUILT-THIS-WAY.md` § 58; `runbook.md` → *Collection Health
shows one line of checks where two cards used to be*.

**The BAS module opens on a Projects tab (2026-09-30).** New first tab at `/bas`,
labelled *Projects* on screen and `dashboard` in code (component, route, types
- renamed on screen the same day, files left alone, runbook says so);
Collection Health moved to `/bas/health` and is the one deep link that changed
(Home's *new data gaps* line points there; Home's card itself opens Point
Explorer since 2026-10-13, its figure still Collection Health's). One card per row of
`bas_projects`, never hardcoded: name, the Home tile's health line via the same
`basFigure`, newest-reading age, *N buildings · N JACEs* (the health line and
`basFigure` went on 2026-12-10; that entry, below). **The per-project
at-risk number is the one predicate scoped to the project** — per-state counts
over the view, `atRiskCount` over `AT_RISK_ROLL_RISKS`, hidden points in — and
`tests/bas-at-risk-predicate.test.ts` now holds the card to Collection Health
filtered to that project; two mutations (a private not-ok count; a dropped
state) failed there and **only** there, because the dashboard's own fixture has
no not-full point to tell them apart with. No active point → counts and no
health line, never an invented one. A project with no building is a card and not
a link: the cascade 404s it. A card opens Point Explorer with the project set and
**nothing loaded** — `?point=none` (`NO_POINT`), the first value that can say so;
absent `point` still means the picker's first. `projectsInDatabase` is the
joinless guard beside the cards. `runbook.md` → *The BAS module opens on
Projects*; `WHY-ITS-BUILT-THIS-WAY.md` § 59.

**The cards are filled in brand colours that mean nothing (same day).**
Home's `.card--filled`, one of six fills (`DECORATIVE_CARD_FILLS`, token
references, no red and no maroon) by **creation order** of `project_id`, so a
new project takes the next colour and nobody else's moves. All text full
white: Home's 85% white measures under AA on the ink fills. The at-risk mark
gained a white edge (`.card-mark`) because maroon against every fill is under
2:1 and 1.03 on purple. Colour-blind reading: the boxed words, never the hue.
Mutation run: colour from the at-risk count fails two tests by name.
`WHY-ITS-BUILT-THIS-WAY.md` § 60; `runbook.md` → *The cards are coloured, and
what the colour means*.

**B8.5 complete — roles and equipment through the UI, with suggestions
(2026-10-01).** The Points list gained a **role picker** (the 91-role
vocabulary in four groups from the flags it already carries: measurements,
setpoints, commands, statuses, plus the vocabulary's own `unclassified` for
"reviewed, not mappable"), an **equipment picker** with **create equipment
inline** (name, type, optional parent, optional notes - the office VAVs carry
their rooms there) and an equipment panel where a parent can be set after
creation, a **selection with bulk assign** (all shown / none; role and/or
equipment on the selection in one action, confirmed with the count), and
**suggestions** from name patterns that are **never written by anything but
a click**. The single-point PATCH is the same strict one-field schema
(`{ role }` or `{ equipmentId }`, unknown keys 422); `POST
/settings/points/bulk` is **all-or-nothing in one transaction** - one bad id
or equipment on another building refuses the whole selection with the count
and writes nothing - and is the one place a role and an equipment travel
together, because accepting a suggestion is one human action on both. One
audit row per point per field, previous and new value, `viaBulk` and
`selectionSize` on the row. **A role is not cosmetic**: the setpoint and
command/status pair views, the unclassified tile, the Analyze catalogue and
the value-plausibility check (next entry; it was not on main when B8.5 was
built, which is why that PR said no such check existed) judge a point by it.
`tests/bas-point-classification.test.ts` asserts a role brings a point into
the pair views and clearing it takes it out, and
`tests/bas-plausibility.test.ts` that a point with no role is *not checked,
role not set* and a setpoint is never flagged; the tile reads live, the
catalogue's five-minute cache is dropped on every classification write, and
the Projects cards read nothing role-derived.
**The acceptance test** (`tests/bas-office-classification.test.ts`) seeds
the office JACE's real 32 names and reproduces the 17 September SQL
classification - 20 roles, one RTU, ten VAVs under it with their rooms in
notes, two labels - **through the routes the UI calls**, using "Apply all"
for 17 points and one bulk request for the 16 RTU points, and asserts the end
state row for row against `tests/fixtures/bas-office-classification.json`,
read from live. The lab's `Temp1`-`Temp3` carry no suggestion and end as
unclassified as they began. Mutations run: auto-applying suggestions with a
loosened "Temp" pattern fails the canon test; a bulk path that wrote the
whole station fails by point id; dropping `.strict()` from the role PATCH
fails at both the schema and the route. `station_unassigned` is unreachable
while `bas_stations.site_id` is NOT NULL and is recorded in
`docs/testing-blind-spots.md`. `WHY-ITS-BUILT-THIS-WAY.md` § 61;
`runbook.md` → *A point's role or equipment is wrong, or a suggestion looks
wrong*, *Bulk assign refused the whole selection*, *Equipment cannot be
created or deleted*.
**The value-plausibility check (built 2026-09-28, LANDED 2026-10-01).** It
sat unmerged on `feat/bas-value-plausibility` for ten days while main moved
under it, and these notes said it was deployed when it was not; the B8.5
work on 1 October, looking only at main, then wrote that no role-keyed check
existed. It exists now. Every check before it asked whether data was
arriving; none asked whether it meant anything, and two dead sensors sat
green for a month - `points_RoomT` at exactly -40 since 24 August, `VAV-8
104-105_ZoneTemperature` at exactly 70.5 for its whole history. One check:
a run of identical readings longer than a threshold for the point's KIND of
measurement, from `lib/modules/bas/plausibility.ts`. **No list of bad
values** - the evidence is the flatness, not the number. **The role decides
who is judged**: `is_setpoint` and a `measurement` of `status` or `mode`
exclude a point, no role means *not checked, role not set* and never a
guess, and the SQL that selects judged points is generated from the same
threshold table the TypeScript applies, with a test walking all 91
vocabulary roles through both. Thresholds are per kind (pressure 3 h,
temperature 6 h, electrical 24 h, outputs and accumulators 7 days), each
with its reason in the table and printed on the card, each defended against
the longest healthy run measured in live history; plus at least 12 readings.
A change-of-value trend is measured from its last record to the collector's
last successful pass, never to now(). **Under the quiet-UI rules it is the
third check**: `evaluateChecks` decides it beside completeness and vanished
points; when nothing is flagged it is one phrase on the *Checks:* line,
*values still changing (17 judged)* - or *no values judged (no roles set)*,
because a check that judged nothing is not reassurance - and when something
is, the full card, amber, above the hero, with its finding sentences intact
and hidden points listed and said. On the Points list it is a *Value*
column, in `settings-points.tsx` where the list now lives; *Not checked ·
role not set* is a label for the row's role picker, so the words are the
door. Values print through the unit-symbol formatter (°F, inH₂O). Never
deactivates, never edits a reading, never a confirmed fault, never removed
from a figure. **Computed on every page load, not stored: 6.5 ms** for 17
judged points, four index probes per healthy point; revisit at 200 ms.
**Acceptance re-run on 1 October against the frozen 29 September database**
- both faults flagged, nothing else, no setpoint or status point, Temp1-3
*not checked, role not set* - via `npm run bas:plausibility:verify`;
`docs/bas-plausibility-verification.md` is the record, both runs, with the
mutations re-run. `WHY-ITS-BUILT-THIS-WAY.md` § 55; `runbook.md` →
*Collection Health says a value has stopped changing*.

**Cost Intelligence and Knowledge Base are registered by migration
(2026-10-01).** Their rows were in `prisma/seed.ts` only, from PR #25 on
23 September. The seed runs on every fresh database and never on production
— once, by hand, on 9 September, before either row existed — so the deployed
platform had both pages and neither row: nothing to grant, nothing in any
sidebar. Verified by querying the production `modules` table on 24 September
(`bas` and `change-orders` only). One migration,
`20261001120000_register_cost_intelligence_and_knowledge_base`, inserts both
with the seed's values and `ON CONFLICT (key) DO NOTHING`; they land `active`,
because that is what every other database holds, a row with no grants is
invisible, and no admin screen could un-hide them later. The seed lines stay.
**A module row reaches production by migration, never by seed**, and
`tests/module-registry.test.ts` fails the build for any directory under
`app/(modules)/` whose key is in no migration — it also drives the real
migration file against a seed-populated database (nothing changes) and an
empty one (both appear). `docs/10-adding-a-module.md` is the walkthrough,
written for a new developer and an agent alike; `runbook.md` → *A module
works locally but is missing from production*.
**Two secrets reach the container app from Key Vault by reference (built
2026-09-17, LANDED and extended 2026-10-01).** `feat/anthropic-api-key-keyvault`
was the second branch found built, verified and never merged. Re-applied onto
main and extended to the BAS credential key the identical way: each is a
Key Vault secret in the vault's naming style (`ANTHROPIC-API-KEY`,
`BAS-CREDENTIAL-KEY`), **never a template parameter and never written by the
template** - a person sets the value once with `az keyvault secret set` -
referenced from the container app as `ANTHROPIC_API_KEY` and
`BAS_CREDENTIAL_KEY` behind `anthropicApiKeyInKeyVault` and
`basCredentialKeyInKeyVault` (default false, because Container Apps resolves
every reference at revision creation and a missing secret fails the whole
deployment). `BAS_CREDENTIAL_KEY_VERSION` rides beside the key as a **plain**
value from `basCredentialKeyVersion` (default `"1"`): it is not a secret,
decryption never reads it, `currentKeyVersion` stamps it on a row when a
password is saved. **The names are decided in `lib/env.ts`** -
`ANTHROPIC_API_KEY_VAR`, `BAS_CREDENTIAL_KEY_VAR`,
`BAS_CREDENTIAL_KEY_VERSION_VAR` - and imported by the two readers; the
deploy-guard tests hold the readers, `lib/env.ts` and the bicep to each other,
assert each variable is a `secretRef` and never a `value:`, and assert from
the template's own grants that the one **Key Vault Secrets User** assignment
on the vault covers both, so no new role assignment is needed. **The BAS key is
copied, not generated**: every stored credential was encrypted on the office
PC under the collector's key, and a vault value that differs by one byte turns
them all into unreadable ciphertext. No secret value is anywhere in the
repository. **`BAS_ASK_DATABASE_URL` is wired the same way since 2026-10-13**
(`BAS-ASK-DATABASE-URL`, `basAskDatabaseUrlInKeyVault`), and
`scripts/setup-bas-analyze-role.sql` is the psql form of the `bas_analyze`
role for the Azure server - the same allowlist as `role.ts`, held to it by
`tests/bas-analyze-role-sql.test.ts`, runnable from the portal's Cloud Shell.
The deployed Analyze tab stays *not configured* until the role exists there,
the URL is in the vault and the flag is on — all three done: the role was
created on 2026-10-13, the secret exists, and the deployed tab answers
questions end to end (checked 2026-10-21). All three hand-set secrets are set
in production; `ANTHROPIC-API-KEY` was rotated to a non-expiring key on
2026-10-16. `az bicep build` and `lint`
pass locally; removing either `env:` entry fails a named guard test.
`infra/README.md` has the two command sequences and the click to confirm each;
`runbook.md` → *Secrets set by hand in Key Vault*.

**A template deployment must be told which image to keep (2026-10-13).** The
first template deployment since CI pushed a real image - run to turn the two
Key Vault flags on - produced revision `0000053`, `ActivationFailed`: a
hello-world on `:80` under probes for `:3000`. Reported as a port
disagreement; every port on the revision was 3000 and right. The image was
the drift: `containerImage` defaulted to the public placeholder, the
parameters file never set it, and a deployment replaces the whole app. Two
writers each own half of the container app - the workflow's `az containerapp
update --image` sets the image and keeps the rest; the template sets the rest
and the image too - and the same comparison found the readiness-probe tuning
of 30 September had never reached production for the mirror reason. Now
**`containerImage` is required, read from the running app before every
deployment** (`infra/README.md` → *Deploy*), the placeholder is passed
explicitly on the very first deployment only, the template sets no `PORT`
entry and the Dockerfile is the one place the port is decided.
`tests/deploy-guards.test.ts` → *the two deploy paths cannot diverge on the
image or the port* holds it, mutations run. The secrets did sync; the fix
for the live app is the next merge to `main`, or the same update by hand.
`WHY-ITS-BUILT-THIS-WAY.md` § 66; `runbook.md` → *A template deployment
fails activation*.

**The plausibility gate has a type half (2026-10-06).** The role gate alone
would have judged a boolean or enum point on a measurement threshold the
moment somebody gave it a measurement role - a fan status misclassified as
`zone_temp`, flagged after six hours of running. `bool`, `str` and `enum`
(`bas_points.data_type`, `STATE_DATA_TYPES`) are now never judged whatever
the role, with their own reason, `state_type`, worded *state point*; the
SQL half is `checkedTypeSql`, the judge reads the same list, and a test
walks all seven declared types through both. **It sits after the role
gates**, so a state point with no role still reads *role not set* and the
live run is unchanged before and after: 17 judged, 2 flat, 15 changing, the
five bool and string points with identical reasons. Either half removed
makes the agreement guard throw. `WHY-ITS-BUILT-THIS-WAY.md` § 55
amendment; `docs/bas-plausibility-verification.md` → *The type gate*;
`runbook.md` → *Collection Health says a value has stopped changing*.
**The trend chart knows what kind of value it is drawing (2026-10-06).**
`bas_readings` has three value columns and the collector fills one per row
from the oBIX type; every Point Explorer query read `value_num`, so the two
visible boolean points (`Occupied`, `System_Enable`) rendered as an empty
plot under an axis of `-0.01 / 0.00 / 0.01` with *Distinct values 0 · Reads
as a stuck sensor* beside it. Now the service picks the column from
`bas_points.data_type` - the collector's declaration from the record
prototype, which agrees with the populated column on all 39 live points;
`unknown` falls back to the readings, and a declared type is never overruled
by them - and carries `valueKind` and, for a boolean, two `states` words to
the browser. A boolean point is a **stepped line** between **two labelled
states** (occupancy → Occupied/Unoccupied, alarm → Alarm/Normal, "enable" →
Enabled/Disabled, any status or command role → On/Off, else True/False), the
axis is those two words and nothing else, the tooltip and Latest tile say
the word, Average is `—`, Range is the states seen, and the distinct-values
tile is not judged. The reading travels as 1/0 so breaks, bucketing, custom
ranges and zoom are one code path; a bucketed boolean reads *"Occupied 72%
of readings"*. Numeric points are unchanged. **String points (three on
live, enum codes in `value_str`) are recognised and otherwise untouched, by
decision.** No chart shows two units: one point at a time, since B4. Four
mutations run. `lib/modules/bas/value-kind.ts`;
`WHY-ITS-BUILT-THIS-WAY.md` § 63; `runbook.md` → *A boolean point's chart
is empty, or its axis reads On / Off*.

**Point Explorer has a readings table and a CSV export (2026-10-09).** A
*Chart / Table* toggle at the right of the trend panel's heading, and
*Download CSV* beside it; `view=table` in the URL opens the table. The table
is the STORED rows behind the chart - the same point over the very two
instants the chart's response carries (`range.from` / `range.to`), newest
first, 200 a page, `count(*)` and `LIMIT / OFFSET` in SQL - and it is
**never bucketed**: `lib/modules/bas/readings.ts` is a separate path that
imports nothing from `range.ts`, and `tests/bas-readings-raw.test.ts` walks
every page of the real `points_RoomT` fixture against the file while the
chart draws 1,600 averages of the same 7,600 readings. A boolean row is its
state word, a numeric row is the stored value whole with the unit symbol, a
timestamp is the tooltip's format in the building's zone with the exact
microsecond instant as its title. The CSV (`/point-readings/csv`) is every
row in the range, streamed in 10,000-row keyset chunks with the cursor as the
printed timestamp (a Date keeps three fractional digits and skips rows),
capped at **500,000 rows** - under Excel's sheet limit so a capped file
cannot be cut a second time silently - and when the cap bites the response's
three headers become a sentence under the heading saying what was exported
and what was not. `true` / `false` and the unit NAME in the file, because
the file is for tracing rows back to the database. A hidden point is refused
with the chart's own sentence. **Nothing is fetched until the toggle or the
button is used**; the explorer's response is unchanged. `status` is in the
file (always empty on this path) and not on the screen. `runbook.md` → *The
readings table and the chart disagree, or a CSV export says it was cut*;
`WHY-ITS-BUILT-THIS-WAY.md` § 64.

**Change Orders has its own Anthropic key (2026-10-16).** `CO_ANTHROPIC_API_KEY`,
a second key separate from BAS Analyze's `ANTHROPIC_API_KEY`, so the two
modules are billed, rate-limited and revoked independently. Name in
`lib/env.ts` (`CO_ANTHROPIC_API_KEY_VAR`), reader
`readChangeOrderAnthropicEnv` in `lib/modules/change-orders/anthropic-env.ts`,
Key Vault `CO-ANTHROPIC-API-KEY` behind `coAnthropicApiKeyInKeyVault` - the
fourth hand-set secret, same shape as the other three; the secret exists in
the production vault, parked, and `coAnthropicApiKeyInKeyVault` stays false.
**Nothing in this repository reads it**: the web app makes no change-order
model call. Since 2026-10-29 the classifier in `phb-co-engine` does, as the
classify and shadow-feed jobs (deployed 2026-12-01), which carry their own
reference to the secret; do not delete it as unused. The rule
that matters: `ANTHROPIC_API_KEY` is the SDK's default name, so a client built
without an explicit `apiKey` runs on the BAS key silently - the CO reader never
falls back to it and `tests/anthropic-key-per-module.test.ts` walks both module
trees for a bare `new Anthropic(`. The Python engine must pass `api_key=`
explicitly for the same reason. `WHY-ITS-BUILT-THIS-WAY.md` § 68;
`runbook.md` → *The Change Orders Anthropic key, the same way*.

**Freeze Protection has its own Anthropic key (2026-11-04).**
`FP_ANTHROPIC_API_KEY`, a third key, read only by the equipment schedule import
(`lib/modules/freeze-protection/import/`). Name in `lib/env.ts`
(`FP_ANTHROPIC_API_KEY_VAR`), reader `readFreezeProtectionAnthropicEnv`, Key
Vault `FP-ANTHROPIC-API-KEY` behind `fpAnthropicApiKeyInKeyVault`, on the web
container app only. Same rule as Change Orders: every client passes `apiKey`,
never a fallback; `tests/fp-anthropic-key.test.ts` holds it. The import reads PDFs with
`pdfjs-dist` (Apache-2.0), listed in `serverExternalPackages`.
`runbook.md` → *The equipment schedule import*.

**Template drift found and reconciled (2026-11-11).** The first what-if since
the 22 October template deployment showed the live app losing the FP key's
secret and variable, gaining the three Needs Review variables blank, and its
probes going from `tcpSocket` back to `httpGet /api/health`. The template was
right on all three: the FP reference was put on the live app by hand on 4-5
November (Karthik, then the owner renaming it) under the runbook's own steps,
and the parameters-file step was missed; the Needs Review three stay blank by
decision, because the registration (client id in `HANDOVER.md`) has no
federated credential yet (both resolved 2026-11-30, see *Needs Review*
below); the probes were retyped in the portal, and the
route is on `main`, in the live image and answered 200 live. **A by-hand
change to the container app is drift until the parameters file says the same
thing.** Also found: the owner's parameters file carried a stale
`cipWorkerImage` - `infra/README.md` → *Deploy* now reads every running image
and passes it on the command line - and with `enableDbBackup` true before the
backup exists, what-if fails on `roleAssignments/write` before it lists
anything. `runbook.md` → *A template what-if shows the container app losing a
secret, gaining blank variables, or changing its probes*; guards in
`tests/deploy-guards.test.ts`.

**Template drift, second instance: the app's scale (2026-11-12).** A
read-only what-if the next day showed the live app at `minReplicas` 1 with an
`http-scaler` rule (10 concurrent requests) the template did not declare; a
deployment would have reverted both. The activity log puts the change in one
of Karthik's two by-hand `PATCH`es on 2026-11-12 (15:03 or 18:52 UTC); the
log carries no body and the revisions between are pruned, so which one is
not recorded. The template now declares the app's scale in full -
`appMinReplicas` (0), `appMaxReplicas` (3), `appHttpConcurrentRequests`
(10) and the rule - in place of the old `minReplicas` / `maxReplicas`
parameters, the example file carries the three, and the parameters file is
where the live values (1 and 10) go. **What-if must show no Delete lines
and no scale changes under the app; if it does, reconcile first**
(`infra/README.md` → *Deploy*). Always-on costs about $10 a month at this
container size (`runbook.md` → *Keeping one replica warm*); whether it is
intended is the owner's to confirm with Jim.

**Needs Review, Phase 1 - visibility, read-only (2026-10-21).** The Change
Orders module has a tab bar on the BAS pattern (`app/(modules)/change-orders/tabs.ts`,
`co-shell.tsx`): *Mailbox* at `/change-orders` and *Needs Review* at
`/change-orders/review`, the label carrying the live count, *Needs Review (14)*,
polled every 20 s while visible. The tab lists the notes the change-order
classifier writes into the SharePoint folder `_needs_review` when it declines
to decide, grouped by subject with the oldest date beside the count, and for a
selected note shows its four sections as escaped text and, beneath it, the
email it is about **from Exchange** - found by exact subject and day through
one new mail-service lookup (`findMessagesReceivedBetween`, mailbox-wide, GET
only), narrowed by the bracket in the note's name (the first eight characters
of the email's Message-ID, verified for all 14 live notes) and settled as the
**latest message received at or before the note's stamp**, never the nearest:
the automation stamps 45-70 s after Exchange, and two replies 72 s apart put
the nearest on the wrong side - and opened through the mailbox's own message
route, so the sanitizer, the sandboxed pane and the attachment streaming route
are the existing ones and not a second copy. **The count is the number of files named `NEEDS REVIEW -
*.txt`**; `.keep.txt` and the item folders are not notes. **Read-only, as a
property of the code**: the review service has no method that moves, writes or
deletes, every route exports GET and nothing else, and
`tests/co-review-read-only.test.ts` holds both to the source text while
`tests/co-review-service.test.ts` holds the wire - a handled note is still
moved to `_archive/` by a person in SharePoint, which is the routine in
`docs/13-needs-review.md` §9. **A third app registration**,
`phb-platform-co-review` (ticket sent 2026-10-21), on the Cost Intelligence
pattern: `Files.SelectedOperations.Selected`, granted **Read on the one
folder**, never the mail app (its mailbox fence is load-bearing) and never
`Sites.Selected` (site-wide); production signs in as it with the managed
identity, the same shared credential factory as the mail app, and refuses a
secret. Until the grant lands every review route answers
`review_not_configured` and the tab says so; the app boots without any of the
four variables (`lib/env.ts` → `readReviewEnv`). **Not built, by decision:**
resolving or dismissing from the platform (Phase 2), the Bid Tracker's `Needs
review?` column (every row read `N` on 2026-10-21), notifications. The live
folder on 2026-10-21 held 14 notes and ONE item folder - ten notes have no
item folder anywhere, which is why the email comes from the mailbox and why
"has an item folder" is shown as a fact rather than assumed.
`WHY-ITS-BUILT-THIS-WAY.md` § 69; `runbook.md` → *Needs Review*.
**Request 5 complete, 2026-11-30:** the federated credential (added
2026-11-19, subject `phbplat-prod-identity`) and the folder grant are both
confirmed live - as the app, read 200, write 403, parent 404 - and the three
template parameters are in the owner's parameters file. **The three
variables were read, non-empty, on the running app on 2026-12-07**; nobody has
yet recorded opening the tab in production.
`docs/needs-review-verification.md`.
**The two secure template parameters are optional, and omitted means unchanged
(2026-10-21).** `postgresAdminPassword` and `authSecret` in `infra/main.bicep`
default to empty; empty or whitespace leaves the server's administrator
password, the `DATABASE-URL` version and the `AUTH-SECRET` version exactly as
they are, and non-empty sets them as before. Until then both were required on
every deployment and whatever was typed was set - a value mistyped at the
prompt on 2026-10-13 rotated the production administrator password. The
decision is made once per parameter (`setPostgresAdminPassword`,
`setAuthSecret`, from `trim()`), the password property is **left out** of the
server request rather than sent empty, and the two secret resources are
conditional. **A routine template deployment passes `containerImage` and
neither secure parameter**; the first deployment and a deliberate rotation
pass them. `tests/deploy-guards.test.ts` pins both ways, in the source and in
the compiled ARM where `az` is installed. `WHY-ITS-BUILT-THIS-WAY.md` § 70;
`runbook.md` → *A template deployment rotated the database administrator
password*; `infra/README.md` → *Deploy*.
**A nightly database backup, outside the server (built 2026-10-21, not yet
turned on).** Behind `enableDbBackup` (default false, the `enableCipWorker`
pattern): a geo-redundant storage account with shared-key access **off**, one
container `dumps`, a 90-day lifecycle rule, a Storage Blob Data Contributor
assignment for the platform's identity scoped to that container, and a
scheduled Container Apps Job (`30 8 * * *` UTC - 03:30 New York in winter,
04:30 in summer) running `pg_dump -Fc` from an image built once by hand
(`db-backup:pg17`, `infra/db-backup/`; the tag is `postgresVersion`, so client
and server are one number). The job reads `DATABASE-URL` by reference and the
script moves it into libpq's own `PG*` variables, so **`pg_dump` runs with no
connection argument** and every credential header goes to `curl` on stdin;
the execution log never holds the password. **The administrator's
connection, not a backup role, by decision**: on Azure Flexible Server at
PostgreSQL 16+ the admin cannot grant `pg_read_all_data`, and per-table
grants are the shape that broke the office backup silently. Dumps are named
in UTC, read back with `pg_restore --list`, uploaded with `Content-MD5` the
service verifies, and confirmed with a HEAD; any failure exits non-zero so
the execution shows Failed. Verified end to end against a throwaway
PostgreSQL 17 and a fake of both Azure endpoints (`npm run
db:backup:verify`, 26 checks); `tests/deploy-guards.test.ts` and
`tests/db-backup-script.test.ts` pin it. **Found on the way: the server's
point-in-time retention is 7 days on live, not 35**, and the template said
`7` as a literal; it is `postgresBackupRetentionDays` now (default 7 until
2026-12-09, 35 since), read live before a deployment like `containerImage`. `runbook.md` → *Nightly
database backup* has turning it on, the nightly check, the restore steps
and the cost; `WHY-ITS-BUILT-THIS-WAY.md` § 72.

**The nightly backup was turned on on 2026-11-23 and failed every night until
2026-12-04 - thirteen executions, no dump, nobody told.** Read from the logs,
not guessed: the console log of every run ended at `archive readable` with no
`FAILED:` line, and the system log said `OOMKilled`, exit code 137. The upload
was `curl --data-binary @file`, which holds the file in memory twice over -
1,025 MiB for the first night's 510 MiB dump, in a job with 1 GiB. It is
`--upload-file` now (5 MiB at any size, measured at the 803 MB of 4
December), every step logs that it is starting, and a dump under
`dbBackupMinBytes` (10 MB, the script's default too, held equal by a test) is
refused. **Nothing in `infra/db-backup/` reaches the job until a person
rebuilds the image** (`az acr build … db-backup:pg17`); no workflow builds
it, the job pulls the tag at every execution, and no template deployment is
needed. `npm run db:backup:verify` had been run once, against a near-empty
database, and could not run at all after the Knowledge Base migration (no
pgvector); it now uses `pgvector/pgvector:pg17`, **holds the backup container
to less memory than the dump**, restores the uploaded bytes with the
runbook's command, and runs in CI (job `db-backup-image`). Live on
2026-12-04: point-in-time retention reads **35 days** (the template default
was 7 until 2026-12-09 and is 35 since; the owner's parameters file carries
35), and the dump must fit
the job's 2 GiB of temporary disk - raise the job's CPU before it does not.
**First dump written 2026-12-04** (an execution started by hand); the
scheduled nights of 5, 6 and 7 December ended Succeeded.
Still true until the Phase 13 alerts are deployed (below): nothing alerts on
a failed night. `runbook.md` → *The nightly
backup failed*, *After a change to the script or the image*, *Restoring from
a dump*; `WHY-ITS-BUILT-THIS-WAY.md` § 72 amendment.

**The custom domain `platform.phb1899.com` is in the template (2026-10-21).**
`customDomainName` puts the hostname on the container app's ingress beside the
`azurecontainerapps.io` address, which keeps working, with a free managed
certificate on the environment; `customDomainBound` defaults to **true** and is
passed as `false` exactly once, on the first deployment that sets the hostname,
because Azure will not issue a certificate for a hostname no app carries and
the app cannot bind one that does not exist. The parameters file carries only
the hostname, so a routine redeploy keeps the binding. The certificate is
named from the app by `resourceId()`, never symbolically - it depends on the
app, and a reference back is a cycle. Deployed in two passes by the owner on
2026-10-21 (the agent's deployment was refused as a production change; what-if
had shown the two expected effects and nothing else), and verified live: both
addresses answer, the certificate's subject is the hostname. **`authUrl`
moved on 2026-10-22**, in the order that keeps sign-in working: Vitis added
the second redirect URI first (`runbook.md` → *What to ask IT for* → Request
5, confirmed in the portal by the owner), then `authUrl` was switched to
`https://platform.phb1899.com` in the gitignored parameters file and deployed
with the routine command, and sign-in at the new address stays there. The old
redirect URI stays on the registration and the old address keeps answering; a
sign-in started there finishes on the new one. **The parameters file is the
only place the new `authUrl` lives**: a template deployment from a copy that
still carries the old value moves sign-in back. `WHY-ITS-BUILT-THIS-WAY.md`
§ 71; `runbook.md` → *The custom domain answers with a certificate warning*;
`infra/README.md` → *Custom domain*.

**The audit log SCREEN shows account and access events only (2026-10-26).**
`/admin/audit` and the History panel on an employee's page show first
sign-ins, module access granted or revoked (module-admin rights included),
administrators added or removed, accounts disabled or re-enabled, and who did
each - nine actions, `SCREEN_AUDIT_ACTIONS` in `lib/admin/audit-screen.ts`,
applied by the service to the list, the count, the *Action* dropdown and the
two person dropdowns. **Recording is unchanged**: mail edits, sends, moves and
deletes, Analyze questions and the rest are written exactly as before and read
with SQL; `mail.sent` is still the only record of who sent a vendor email, and
`lib/audit.ts` does not know the list exists - a test holds the source to it.
`WHY-ITS-BUILT-THIS-WAY.md` § 73; `runbook.md` → *The audit log screen does
not show a mail send, a BAS question or a profile change*.

**Knowledge Base Phases 0 and 1 complete; Phase 2 (sync and indexing) in progress (2026-10-28).**
Module 4 is a search index over the legacy project folders in SharePoint, built
on Cost Intelligence's folder store, sync pattern and worker job. Two kinds of table: the INDEX (`kb_projects`, `kb_documents`, `kb_chunks`,
`kb_sync_runs`), **derived and rebuildable**, never the files; and the HISTORY
(`kb_conversations`, `kb_questions`, `kb_question_sources`, `kb_answer_reports`),
the platform's own record, central and kept indefinitely, which keeps an answer
snapshot and survives a rebuild. The index uses pgvector `vector(1536)` (Azure OpenAI `text-embedding-3-small`
assumed), an HNSW cosine index, and a trigger-kept `tsvector`. **The migration
needs pgvector everywhere it runs** - `azure.extensions` += `VECTOR` on the live
server before merge (and on any server a backup is restored onto),
`pgvector/pgvector:pg17` in CI, an install on each developer's PostgreSQL.
**Prisma cannot express HNSW, so the next `migrate dev` will generate
`DROP INDEX "kb_chunks_embedding_hnsw_idx"`; delete that line** -
`tests/kb-schema.test.ts` fails on it. Decided: folders 2A, 5A, 8 and 1A, 1D stay
excluded; Azure OpenAI embeddings; a report-a-wrong-answer button in the first
release; `ARCHIVE_` files indexed and tagged, never latest; each person sees their own
question history and KB module admins see everyone's (changed 2026-11-16); the source is the Knowledge Base site's Documents library,
every project in it legacy. **The sync exists** (`lib/modules/knowledge-base/sync.ts`,
`npm run kb:sync`), on the folder store now shared with Cost Intelligence
(`lib/sharepoint/folder-store.ts`, the KB takes it read-only), and it indexes what
it finds: PDF by page (pdfjs), Word by heading (mammoth), Excel by sheet and cell
range (exceljs), Markdown and text, into `kb_chunks` with exact locations
(`extract.ts`, `chunk.ts`, `indexer.ts`). Embeddings are not written yet (NULL until
KB-2). The admin **Index now** button (`/knowledge-base/admin`) queues a sync for
a Container Apps Job, `kbWorkerJob` (`scripts/kb-worker.ts`, `Dockerfile.kb-worker`),
built and **not yet turned on** (`enableKbWorker`); `npm run kb:worker` is the
worker locally. **Keyword search is built** (`search.ts`, the search box at
`/knowledge-base`, `GET /api/modules/knowledge-base/search`): any-word matching
ranked by coverage, variants for plurals and tags (AV-1/AV1), quoted phrases, job
number scoping, current versions first, every result citing page, section or
sheet and cells. `npm run kb:eval` measures it against `.kb-eval/questions.json`
(git-ignored). **Embeddings are written (2026-11-10)**:
the sync's last step embeds every passage without a vector through Azure OpenAI's
v1 API (`embed.ts`, `embedder.ts`; `npm run kb:embed:check`), an API key locally
and the managed identity in production; tests clear `KB_EMBEDDING_*` and never
reach Azure. **Search is hybrid (2026-11-10)**: keyword and vector results merged by reciprocal rank, a 0.3 similarity floor, and a stated fallback to words when embeddings are unavailable; `npm run kb:eval` compares the two modes. **Answers and shared history are built (2026-11-11)**: Claude Haiku re-sorts the top 30, Claude Sonnet answers from what it kept with every statement cited, checked by `finishAnswer`, saved to the history; the KB's own key `KB_ANTHROPIC_API_KEY` (Key Vault `KB-ANTHROPIC-API-KEY`, `kbAnthropicApiKeyInKeyVault`), never a fallback to the other two. The answer rules are a first version. *Report a wrong answer* and the module admins' queue on `/knowledge-base/admin` are built (`reports.ts`, audited). Access requests KB-1 to KB-4 approved; the Azure OpenAI deployment (KB-2) exists on Foundry as of 2026-11-10, and the managed identity's role on it is not yet verified. `docs/KB-P0-P1.md`; `runbook.md` ->
*Knowledge Base*.

**Reports, Phase 1 - the tab, the library and the schedule; nothing runs
(2026-11-10, PR #109).** A *Reports* tab in the BAS module between Analyze
and Collection Health, four sub-tabs (Reports, Generated, Usage, Library),
six `bas_*` tables (`add_bas_reports`), the spec's twenty questions
(`docs/BAS Health Report Build Spec.md`, Jim, 27 October) seeded as the
shared library with their sections, applies-to types and required roles,
two locked presets as data (`health_weekly`, `health_daily`), definitions
with questions, a schedule as a local time of day in the building's zone
(`next_run_at` derived, never a day added to an instant, tested across the
November change), recipients and a stored budget. **The owner is never a
recipient row**: the sender adds the owner at send time and the API refuses
the owner's address both ways. An address outside `phb1899.com` is refused
until confirmed, and the audit row says `isExternal`. **Five of the six
tables are platform configuration, not building data**: excluded from
`bas_v_data_dictionary`, withheld from `bas_analyze` and `bas_collector`,
not moved by the Azure migration script; `bas_site_occupancy` is building
data and visible to all three. `WHY-ITS-BUILT-THIS-WAY.md` § 77;
`runbook.md` → *Reports (Phase 1)*; `docs/bas-reports-tab-plan.md`.

**Reports, Phase 2 - the engine core, proven on the office and the lab
(2026-11-10).** `lib/modules/bas/reports/engine/` turns a definition and a
period end into a stored run: scope (site → stations → equipment → points
with roles), per-point coverage in SQL, the occupancy source per station
(a trended `occupancy_status` point, else `occupancy_cmd`, else the
building's occupied hours from the new Settings field, else none - and the
report says which), Jim's Step 1 classification, Not Applicable (no unit
of the type) against Not Monitored (the missing roles named, a shortfall
labelled *(coverage N%)*), four analyses - Data Health (q20: offline,
stale, flat by the plausibility thresholds, outside the physical range),
zone comfort (q03/q04), overrides (q05, `occupancy_override`, the one
override role the vocabulary has), run outside schedule (q19) - as pure
functions over sample-and-hold series under the spec's persistence rule,
fingerprints `sha256(question|subject|issue)` for New / Still open /
Cleared and the carry-forward, a status roll-up that NA and NM never touch,
one `claude-opus-5-5` call per rendered section writing ONLY the status
sentence and each finding's likely cause and next check in the `docs/11`
voice, estimated before each call and stopped at `budget_usd` (partial,
with the reason), and a server-rendered React template that is both the
Generated sub-tab's page and the standalone HTML stored on the run. **Code
computes, the model narrates**: every number on the page is read from a
finding and never from prose, and every point Data Health flags is
withheld from every equipment question. Two tables, `bas_report_runs` and
`bas_report_findings`, both platform-side and in every gated list;
`bas_analyze` cannot read them. `npm run bas:report:run -- --definition
<id> --period-end <iso>` is the only trigger: no scheduler, worker, PDF or
email (Phases 3 and 4), and Q6-Q18 are decided but not analysed (Phase 5).
**Measured on the office and the lab, not argued**: the office run stores
one finding (VAV-8's zone temperature flat at 70.5 °F, under Data Health
only), the hydronic sections Not Applicable, fourteen questions Not
Monitored naming airflow, setpoint, compressor and fan-status roles, and a
second run marks it still open; the lab run puts `points_RoomT` (-40 °F)
under Data Health only. Each cost under a cent. Found on the way, now a
rule: the office's damper and static points declare a 900 s interval and
log on change (1,454 readings a week, one 47-hour silence), so **a point
with more readings than its interval allows is change-of-value everywhere**
(`COV_LIKE_FACTOR`) and its silences are held values, not holes.
`docs/bas-reports-phase-2-verification.md` is the record;
`WHY-ITS-BUILT-THIS-WAY.md` §§ 78-79; `runbook.md` → *Reports (Phase 2)*.

**Reports, Phase 3 - the jobs (2026-11-12, built, not yet turned on).**
Reports run unattended: a scheduler pass (`scripts/bas-reports-scheduler.ts`)
queues ONE run for every active definition whose `next_run_at` has passed
and advances it in the same locked transaction - missed ticks collapse into
one run for the latest occurrence, never a backfill - and pauses reports
whose owner is disabled as `paused_owner_disabled` with the reason on the
row; a module admin's owner transfer (new: service, route, editor control)
resumes them. A worker (`scripts/bas-reports-worker.ts`) claims runs with
`FOR UPDATE SKIP LOCKED`, heartbeats every 30 s, executes the engine and
drains the queue; a stalled run is reclaimed once (`attempts`) and failed
with a clear error the second time. **The run row comes first**: the engine
is `enqueueRun` + claim + `executeQueuedRun`, and the dev script is the
three in one call, so there is one execution path. Two caps: `budget_usd`
and the new `max_minutes` (1-25, default 20), a deadline read before every
question and narrative call; past it the run finishes partial naming the
cap and what was skipped. *Run now* on Scheduled (one button in the bar
since 2026-12-07), owner or admin, one in flight per report. Infrastructure behind `enableBasReports`: two Container
Apps Jobs from `Dockerfile.bas-reports` (`bas-reports:<sha>`, built by
`deploy.yml`), the scheduler on `*/15 * * * *` UTC, the worker on a
PostgreSQL scaler, two executions at most, 30-minute timeout, **no new role
assignment**; the worker runs under tsx, not a compiled build
(`WHY-ITS-BUILT-THIS-WAY.md` § 80). `tests/bas-reports-jobs.test.ts` drives
every rule above against the real test database, both scripts included as
child processes. `runbook.md` → *Reports: turning the jobs on* has the
parameter lines and the order of commands; *Reports: a run is stuck or
failed*; *Reports: the safety ceiling* (*what the caps do* until 2026-11-12). **First production deployment
2026-11-11: failed on the scheduler job's name** - `-bas-reports-scheduler`
made it 34 characters against Azure's cap of 32 - after the worker job and
the app revision had gone through. The scheduler is
`${baseName}-bas-reports-sched` from that day, the worker keeps its name
because it exists, nothing in Azure is deleted before the redeploy, and a
deploy guard now computes every app and job name with the production
values and holds each to the rule. `runbook.md` → *A template deployment
fails with `ContainerAppInvalidName`*. **Then every worker execution failed
at startup** on `ALLOWED_EMAIL_DOMAINS`: the script imported one function
from `lib/env.ts`, which parses the web app's whole boot schema on import.
The jobs now read their few variables through
`lib/modules/bas/reports/job-env.ts`, the names come from the
side-effect-free `lib/env-names.ts` (re-exported by `lib/env.ts`), and
**nothing a job runs may import `lib/env.ts`** -
`tests/bas-reports-jobs-env.test.ts` walks each script's import graph,
holds the template's env lists to the readers, and boots each script from
an empty directory with only the template's variables. No template change.
`runbook.md` → *Reports: a job execution fails at startup naming a web-app
variable*.

**Pictures in a message body are shown, and a hidden preheader stays hidden
(2026-11-12).** Reported as *"emails with pictures show blank gaps"* with
Josh Bittner's `RFI 310` reply of 5 November as the example; the live
mailbox showed two causes, and the example had only the second. (1) `cid:`
images were counted and placeholdered, never fetched: 10 of the 35 messages
since mid-October carry them - the mail filter's banner icons on every
inbound message, pasted screenshots on internal replies. Now the message
route resolves each Content-ID among the message's attachments (read
whenever the body contains `cid:`, because `hasAttachments` is false for
inline-only messages) and writes the platform's own **signed link** in place
of the src: one message, one attachment, an hour, HMAC under a key derived
from `AUTH_SECRET`. `GET …/messages/{id}/inline-images/{attachmentId}` is
the one mail route not behind `withMailbox`, by measurement rather than
choice - the sandboxed pane's opaque origin sends no session cookie - and
it decides the type from the bytes (raster only, SVG refused), answers
inline with `nosniff` and `no-store`, and consults no session. The pane's
CSP names the platform's origin and the message routes' path, since
`'self'` is nothing to an opaque origin. Neither `allow-same-origin` nor
`data:` inlining, for the reasons in `WHY-ITS-BUILT-THIS-WAY.md` § 82. (2)
Josh's reply has no images: the mail filter's hidden preheader `<div>`
(`display:none; max-height:0; overflow:hidden; max-width:0; font-size:1px`)
lost its hiding declarations to the style allowlist and kept `max-width:0`,
so two hundred characters of 1px white text wrapped one per line and pushed
the message a few hundred pixels down. `display` (flow values only),
`visibility`, `overflow` and `max-height` are allowed now; `opacity` still
is not. A relative `<img src>` from a vendor is removed, so the only
same-origin request a body can cause is one the service wrote. `runbook.md`
→ *Images in a message body*, *A message opens on a blank screen*.
**Reports - the questions checklist, one safety ceiling, and a Usage page
that reads the database (2026-11-12).** The editor's Questions section
keeps its three tabs - *Standard weekly* / *Daily critical-site* / *Custom*
- and each tab is a checklist over ONE selection: a preset's tab lists its
questions with boxes and its own *Select all* and *Clear* (that tab's
questions only), Daily's ticks are Standard's, switching tabs changes
nothing, My questions have boxes on *Custom*, and a custom question is
typed in with a *save for reuse* tick; the count and *Show selected* at the
right of the tab row are the whole set. **Nothing is locked**: the
selection is saved whole with the report, stored shared-then-mine-then-
typed, and `preset_key` is a label kept only while the shared part still
matches the preset (custom questions do not count against it). The
per-report budget and time cap are **gone** - columns dropped, editor
section removed, `400 limits_removed` to a client still sending them - in
favour of **one module safety ceiling**, `bas_report_settings` ($10.00 and
25 minutes per run by default), edited by module admins from the bottom of
the Usage page and read by the engine for every run; a run that reaches
either half finishes partial and says so. The Usage page was a Phase 1
placeholder that said *There have been no runs* without asking; it now
reads `bas_report_runs` on the shared usage components
(`components/ui/Usage.tsx`, promoted from Cost Intelligence), and is also
*Settings → Usage*: Settings now swaps the module bar for a bar of its own
exactly as Reports does - *Back · General · Usage* - with both bars data
on one shared sub-bar shape (`app/(modules)/bas/sub-bar.ts`). Same day: the tinted ground stopped 4rem short on
any page shorter than the window (`min-height: 100%` under border-box on an
element bleeding into `<main>`'s padding); it is content-box now and a
guard refuses a viewport unit on any ground element.
`WHY-ITS-BUILT-THIS-WAY.md` § 81; `runbook.md` → *Reports: the safety
ceiling*, *The editor's Questions section is three tabs over one
checklist*, *Settings shows a bar of its own*, *The page background stops
short of the bottom*.

**Reports - the rendered report, corrected from the first production run
(2026-11-12).** The office's first production run read *Equipment types
found: economizer* and *Required points found: 0 of 70*. Traced on the dev
database: the lookup is right and the office's points lack the roles -
no zone setpoint, no fan status, no compressor point is trended on the
JACE at all, so Q3/Q4/Q9/Q19 need histories added on the station before
anything is assigned in Settings (`docs/bas-reports-phase-2-verification.md`
→ *The office inventory, traced*). The page now lists the equipment TYPES
by count with a separate per-unit *Classification* line, labels the count
as checks, shows the model's likely cause and recommended action under
every Data Health row and Summary finding, says what a Not Monitored
section needs in one line pointing at the inventory, and prints the spend
and the run's duration with no limit. **Points on one station that stop
within fifteen minutes of each other, three or more, are ONE
`collection_stopped` finding** (subject `station:<id>@<minute>`, a CHECK
widened by migration), rendered as a block above the Data Health table
with the rows beneath; the narrative names the causes in order (device
network trunk, histories stopped, collector). **Every Data Health finding
stays Watch**: the spec is silent on a share or a duration, a test pins it,
and the question is Jim's (`runbook.md` → *Data Health rolled up to Watch
with half the building offline*). `WHY-ITS-BUILT-THIS-WAY.md` § 82.

**Reports, Phase 4, the PDF half (2026-11-13; email waits on the sender
app registration, Request 7).** After the engine stores a run's page the
worker prints the SAME HTML to PDF with headless Chromium - Playwright's,
in the job image only (`Dockerfile.bas-reports`, with a launch-and-print
check as the `node` user) and never the web image, held by a walk of the
web app's import graph - Letter, the report name and period in the header,
page numbers in the footer, Figtree embedded - and stores it as bytea on
the run (`bas_report_runs.pdf` and five columns beside it, each held to
`pdf_status` by a CHECK). **A failed render never fails the run**: the
failure is on the PDF columns, with *Retry PDF* on the run page and the
list, which queues a render without re-running the analysis. **A worker
claims a render by writing the failure first** - *a render started at …
and has not finished* - and overwrites it with ready, so a worker that
dies mid-render leaves an honest row and there is no stuck state. On the
run page: *Print* and a red *Download*, Freeze Protection's pair, in the
bar's actions slot; on the Reports list, a *PDF* column with Download per
row, greyed with *PDF not available for this run — use Re-run* for runs
from before. `GET /api/modules/bas/reports/runs/<id>/pdf` is guarded
exactly as viewing the run. **Every `basReportRun` read in `lib/` and
`app/` is a `select` that leaves the bytes out**, held by a test: the list
polls 200 rows every ten seconds. **The spin guard:** on the night of
2026-11-12 a worker crashing at startup was restarted by the scaler every
45 seconds all night against one queued run; the scheduler's pass now fails
a run queued for an hour and never claimed, a run lost twice, and a PDF
queued for an hour, so the scaler's count returns to zero
(`queue-guards.ts`, shared with the worker; the test runs the template's
own scaler query). The worker's scaler query gained `OR pdf_status =
'queued'`, a template change the owner deploys; the image rebuilds on
merge. `WHY-ITS-BUILT-THIS-WAY.md` § 83; `runbook.md` → *Reports: the
PDF*; `docs/design/bas-reports-pdf/`.

**The Reports jobs image is production dependencies and the headless shell
only (2026-11-13).** `Dockerfile.bas-reports` built to 6.56 GB; it is 2.9 GB
from the same source. `chown -R node:node /app` stored `/app` twice, so
`/app` is the user's from its first layer and every `COPY` says `--chown`;
the install is `npm ci --omit=dev`, run as `node`; and Playwright installs
with `--only-shell`, because a headless launch never runs the full browser
(the sample report prints byte-identical in both images, dates and id
aside). **A package a job loads at run time must be in `dependencies`**:
`tsx` and `dotenv` moved there, and `tests/bas-reports-jobs-env.test.ts`
walks both scripts' import graphs against the list. The `prisma` CLI stays
a development dependency and survives `--omit=dev` as an optional peer of
`@prisma/client`; the install asserts the generated client exists. No
template or job env change. `runbook.md` → *Reports: a job execution fails
with `Cannot find package` or `ERR_MODULE_NOT_FOUND`*.

**Reports - every question on the page, in its own words (2026-11-13).**
The rendered report lists each question a report carries as a sub-heading
in the spec's words inside its section - *Q3. What percent of occupied
hours…* - with its answer beneath: the findings, or one factual line from
numbers the analysis now returns (zones judged and the lowest share in
band; units judged and the most hours outside schedule; points judged), or
the muted reason it did not run with the points it lacks, and the units it
skipped. The Point Inventory keeps its building lines only - the question
bullets and the *Required point checks met* count are off the page, since
every question is in its section; the Summary's halves are headed by Q1
and Q2 and
name the findings behind each count; cleared findings are grouped under
their question; a custom question is its text over its note. `needs` and
`summary.questions` are stored on new documents; old ones render with the
library's words. **The `Q` prefix keeps question numbers apart from
section numbers** - *3. VAV* is a section, *Q3* a question.
`WHY-ITS-BUILT-THIS-WAY.md` § 84; `runbook.md` → *Every question is a
sub-heading on the report, and what the line under it means*.

**Reports, Phase 5 - every one of the twenty questions has an analysis
(2026-11-16).** Q6-Q18 are thirteen pure functions in
`lib/modules/bas/reports/engine/analysis/` (`vav.ts`, `air-handlers.ts`,
`hydronic.ts`, `dx.ts`, one shape in `common.ts`, dispatched from
`EQUIPMENT_QUESTIONS`), each returning findings with actual / expected /
duration, the units it skipped and why, and the headline its one-line
answer prints. **Every number is in `analysis/thresholds.ts`, marked SPEC
(the library text's, used exactly) or CHOSEN (with its reason)**, and
`CHOSEN_THRESHOLDS` is held to the file by a test. Three rules a later
change must not undo: Q12 judges only while the unit calls for cooling,
so a unit with no cooling point is not judged (the one place a function
asks more than its library row, which stays as Jim wrote it); the DX
questions apply by Step 1 (points or a packaged DX type), so a hydronic
`ahu` no longer reads the DX section Not Monitored; and Q9/Q10 skip the
fan's first 15 minutes, Q15 a trend coarser than five minutes. No role was
added. Proven by fixture tests per question (finding, no finding, a Data
Health exclusion, NA/NM) and a full run on a synthetic building with
every role - all twenty answered, `succeeded`, exactly the planted
faults; the office re-run on `main` and on the branch is identical, Q6-Q18
still Not Monitored. CI now builds `Dockerfile.bas-reports` and prints a
report with the worker's renderer in it (job `reports-image`).
`WHY-ITS-BUILT-THIS-WAY.md` § 85; `runbook.md` → *Reports: a VAV, air
handler, plant or DX finding looks wrong, or a unit reads "Not judged"*,
*CI: "Reports jobs image builds and prints" fails*.

**Reports, Phase 6 - planner questions run (2026-11-16).** A report's
typed, saved and shared planner-kind questions are answered by the
Analyze planner in the run, through the tab's own steps 4-9, moved
unchanged into `lib/modules/bas/analyze/core.ts` so the worker never
imports the environment reader - with the report's building, stations
and period as fixed context, checked after the query (an amber note for a
point on another building or another period). They run **after** the
narrative, each checked against both halves of the safety ceiling with an
estimate averaged from the last 20 runs ($0.25 before any history);
what is left past either is listed by name, *Skipped — spending cap* /
*time cap*, and the run is partial. Answers are one *Planner questions*
section, **shown, never tracked**: no fingerprint, no finding row, no
status. On the page and in the PDF an answer is the question and the
planner's prose only (its coverage paragraph split off by a conservative
pattern rule), plus two amber lines - another building or period, and the
coverage shortfall; the
coverage paragraph, the reading, every point, the table, the SQL and the
cost are behind *Show how this was answered* on the web run view only (a
`ReportView` slot the stored HTML never fills, plus a print rule). Five counters on the run (`20261116120000_bas_report_runs_planner`)
feed the Usage page and the estimate. A BAS module admin can promote
their own saved question to the shared library as a planner question
(section, applies-to, required roles; audited
`bas.library_question_promoted`); a promoted question's requirements are
judged before the planner is asked. Office dev run 18: $0.2313 and
$0.0631 for the two custom questions, $0.3012 the run. **Found on the
way:** the local `bas_analyze` role predated `bas_site_occupancy` and
failed every Analyze question until the role script was re-run;
production was not checked. `WHY-ITS-BUILT-THIS-WAY.md` § 86;
`runbook.md` → *Reports: a planner question says …*.

**Reports, Phase 4, the email half - built 2026-11-17, cannot send until
Request 7 lands and the gate is opened.** When a run has finished
(succeeded or partial) and its PDF is ready, the worker writes one
`bas_report_deliveries` row per address - the owner first, from the
employee record, never a recipient row; then the recipient rows - unique
on (run, email), and sends **one message per row** from
`controlls@phb1899.com` through a fifth app registration,
`phb-platform-bas-mail` (Mail.Send, fenced by its own
ApplicationAccessPolicy), with `sendMail`: three attempts on a 1- and
5-minute backoff, then *Failed* with **Resend**. The PDF rides along under
Graph's 3 MB simple-upload line, the link alone above it. **The worker is
the only sender**: Resend (failed rows only) and *Send to me* write rows,
audited, and the scaler counts due rows; `sendMail` appears in one file
(`email/mailer.ts`) and nothing under `app/` imports it, held by a test.
**`BAS_REPORTS_ALLOW_SEND`** mirrors `PHB_ALLOW_SEND` - exactly `true`
opens it - is written on every deployment from `basReportsAllowSend`
(default false), and shut means every due row is *Not sent — sending
disabled* with no token fetched; outside production the sender also
refuses any non-`@phb1899.com` address. **No Key Vault secret**: the
managed identity and a federated credential, from the Change Orders
credential and client, now shared as `lib/mail/` (Change Orders' tests
unchanged and green); a client secret in production is refused. The
template must be deployed before the gate can open - the worker's
environment and the scaler's count come only from it. Prohibition 1 is
the change-order system's and is untouched: a different mailbox and app,
decided in the plan (§A *Sender*, §D5). `graph_request_id`, not a message
id: `sendMail` answers 202 with no body. `WHY-ITS-BUILT-THIS-WAY.md` § 87;
`runbook.md` → *Turning report email on*, *A report email did not arrive*,
*What to ask IT for* → Request 7.

**Admin → Employees on the shared kit (2026-11-13).** The page wears the
module shells' chrome - the tinted ground, the header with the chrome purple
by name (`ModuleHeader`'s new `accent`; Admin is not a module and has no key
in `lib/module-accent.ts`), one tab row with *Copy invite email*, *Audit log*
and *Positions & departments* as kit buttons at its right - and the kit's
search box, dropdowns, table, pills and buttons below, every colour it had
kept. Three behaviour changes, all decided by the owner: **the default Show
is Everyone** (was *With a grant*); **the default sort is fewest grants
first, then most recent sign-in** (`sort=access`, a fourth sort key), so the
people who signed in and have nothing are the top rows; and **one Access
column** - a count in words, *4 modules* or *No access* in grey, and nothing
else - replaces the column per module. A chevron expands a row in place to
every module, granted ones first, each with its diamond in its colour, its
full name, a switch for the grant and one for settings rights, through the
employee page's own routes and audit events, as a wrapping grid that holds
fifteen modules without a sideways scroll; **the panel is the only place on
the list that names a specific grant** (the owner's decision, same day, over
a first pass that put a chip per module on the collapsed row). The filters
narrow the page live as you type; Apply, the red primary, runs the server
query into the URL; Reset clears both. Two kit additions, each defaulting to
the old rendering: `Table` `columns` and `detail`, and `Switch`; the four
other modules were re-captured byte-identical to prove it
(`docs/design/admin-employees-kit/`).
The audit log and the lists pages keep their own chrome. `runbook.md` →
*Admin panel (Phase 10)*; `tests/admin-employees-ui.test.tsx`.

**Settings -> Points derives equipment and roles from point names, for a
whole station at once (2026-11-19).** For CEI's JACE (`CEI_JCI_N2`, 334
points named `V4_22/SpaceTemp`, `AHU_7/DA_T`, `XTM_109/AHU_7_FinalFilter`).
*Create N pieces of equipment from name prefixes* opens a preview - one row
per unit, prefix -> name -> type -> points, name and type editable, I/O
modules and unknown prefixes unticked - and *Confirm* creates and attaches in
one transaction; *Apply all high-confidence* opens a checklist of the
suggestions it would apply and does the same. Both routes recompute
everything from the database and refuse a stale preview (409
`preview_stale`); neither takes a role or a point id it did not derive
itself; both write a half only where it is still NULL; each action is one
summary audit row (`bas.equipment_from_names`, `bas.suggestions_applied`)
beside the per-point rows, `source` on each. Suggestions now carry a level,
`high` or `medium`, and only `high` is applied in bulk. Suffix tokens are
read whole after the prefix, never after the last underscore, and the
equipment decides discharge air (`discharge_air_temp` on a terminal,
`supply_air_temp` on an air handler, silence on unknown). The tables -
`PREFIX_TYPE_RULES` in `lib/modules/bas/name-prefix.ts`, `TAIL_PATTERNS` in
`lib/modules/bas/suggestions.ts` - were chosen from six CEI names and await
Nathan's correction against the full list. `WHY-ITS-BUILT-THIS-WAY.md`
§ 88; `runbook.md` -> *Settings -> Points: "Apply all high-confidence",
"equipment from name prefixes", and a suggestion that says Medium*.

**Points are assigned automatically, and a person outranks it for good
(2026-11-19).** The BAS Reports scheduler job (`*/15`, after the reports)
ends with an assignment pass over every station, `lib/modules/bas/auto-assign.ts`:
for each collected point no person has set and missing a half, it creates the
equipment a high-confidence prefix implies (one per prefix per station, named
as written; never attached to a unit another station's points are on) and
applies every **high** suggestion; **medium stays a click**. *Run assignment
now* on a station's row in Settings -> General runs the same function. New
column `bas_points.assignment_source` (`'auto'` / `'manual'` / NULL, CHECK,
backfilled `'manual'` for every point classified before): **every person's
write through Settings stamps `'manual'` - #133's previews included - and the
pass never writes a `'manual'` point, not even its empty half**; the rule is in
the `UPDATE`, so a person's write between read and write wins. Audited per
point (`bas.point_auto_assigned`, with the pattern and its reason; actor *The
platform* or the person who pressed the button) and per station
(`bas.auto_assignment_ran`). *Needs a decision* = collected and no role,
whoever touched it - one predicate (`pointNeedsDecision`) behind the General
count, the Points filter and the report's new Point Inventory line, which says
role-less points' **values** were not judged (Data Health still checks they
report). This reverses § 61's "never auto-apply" for `high` only. Tokens, second
round, against CEI's full 334 (`docs/fixtures/cei-point-names.txt`): CEI now
leaves exactly seven names for a person (three enthalpy points - no vocabulary
role - and four XTM filters until the station reports their data type); the
office pass writes exactly the 17 roles applied by hand in September and
nothing else. Merging puts the pass in production on the next scheduler image.
`WHY-ITS-BUILT-THIS-WAY.md` § 89; `runbook.md` -> *A point was given a role or
equipment nobody chose (the automatic assignment)*.

**The collector stopped for thirteen days on a grant this repository withheld
(6-19 November 2026), and three things now stop it recurring silently.**
Every pass died on `permission denied for sequence bas_data_gaps_gap_id_seq`:
`setup-bas-collector-role.sql` withheld that grant on the false belief that
the collector never inserts a gap, revoked it on every run and failed its
proof if it existed; `record_gap` inserts on the first new loss. **No
migration was involved** (`add_bas_data_gaps_unique` only adds an index). The
script now grants every sequence its tables own, sets a default privilege on
sequences (tables stay by name, § 31 amended), proves what the collector
actually does, and re-runs without touching the password, which lives only in
the office PC's `.env`; the guard test holds it to the migrations. In phb-bas
the collector checks its grants before contacting a station, a refused write
fails one point and never the pass, every run row is closed, and the task
exits 3. Collection Health warns, above everything and whatever the filter,
when no pass has completed in two poll intervals (`CollectorPass`,
`describeCollectorSilence`), and an empty run list under a filter no longer
reports a station-less run as the selection's most recent one - the source of
*"no runs since 18 September"*. **Production needs the script re-run once,
then the collector updated** (`runbook.md` → *The collector stops on
"permission denied" for a bas_\* table or sequence*). `WHY-ITS-BUILT-THIS-WAY.md`
§ 90.

**Points are judged against how often they actually report, and an unknown
history is its own line (2026-11-20).** For CEI_JCI_N2 (334 histories every 30
minutes, nothing entered), which drew ~280 breaks a week per point and read
*334 points at risk*. **Expected interval** (`lib/modules/bas/interval.ts`):
entered `collection_interval_s`, else the median gap when the spacing is even
(the collector's `spacing_kind` rule), over the range and stored by the
scheduler's new last step as `bas_points.measured_interval_s`, else none
(change-of-value); a **break** is a gap over twice it, or over four hours with
none. Point Explorer: one *Data health* tile (interval and source, % missing,
the station's history with *assumed*/*measured* beside it, stuck and
physical-range warnings) in place of Readings/Null and Distinct values; the
breaks as one line, the five longest and *Show all*; a *Trend summary* card
(on demand, `claude-opus-5-5`, numbers from code, every number in the reply
checked against them, cached by point + range + newest reading in
`bas_trend_summaries`, metered on the Usage page, under the Reports safety
ceiling); *Compare points* (same JACE, a right axis unless both share a
recorded unit, `compare=` in the URL). **Assumed capacity**:
`bas_stations.assumed_capacity`, 500 by default, edited in Settings; the view's
horizon is the measured span, else capacity x interval configured, else
*estimated*, with `capacity_source`/`interval_source`. **The at-risk list lost
`roll_horizon_unknown`** (now the muted *N points: history size unknown*,
linked to Settings -> Points filtered, admins only) **and gained
`short_horizon`** (a horizon under four 900 s polls, red). The collector side
is phb-bas's own PR (deploy the platform migration first).
`WHY-ITS-BUILT-THIS-WAY.md` § 91; `runbook.md` -> *Point Explorer says
"Reports about every 30 min (measured)"*, *A Projects card or Collection
Health says "N points: history size unknown"*, *"Explain this trend" says ...*.

**Via-parent stations are collected through their parent, and Hidden means
"not building data" (2026-11-20).** The collector (phb-bas PR #12) reads a
station set to *via parent* from its parent's history space,
`/obix/histories/<its Niagara name>/`, on the direct ancestor's connection
(address, login, pin; `parent_station_id` walked to the first `direct`
station), with its own points, runs, checkpoints and gaps; a chain that never
reaches an active direct station is MISCONFIGURED - named and a failed run
against its own row every pass. For CEI_JCI_N2's CEI_AHU_7, CEI_AHU_8 and
CEI_PLANT; **`discover` must be run once after the collector is pulled**. The
platform: one tree (`lib/modules/bas/station-tree.ts`) orders every JACE list -
Collection Health and Point Explorer pickers (indented, each station's OWN last
pass beside it), a new *Stations* panel on Collection Health, the Reports
station picker; the runs table names each run's station; a via-parent card in
Settings says *Collected through <parent>* where the login block was, with no
fingerprint, and its Edit form is names and parent only. **Hidden
(`is_visible = false`) now also leaves reports, the Analyze catalogue and the
stuck-value check** - B8.3's "nothing else" no longer holds for those three;
a hidden point is still collected and still in every data-loss figure, the
`bas_v_*` views are unchanged, and leaving is said (*N hidden in Settings* on
the Not judged line, the report's Point Inventory, Analyze's evidence panel).
*Hide N points…* / *Show N points…* on a selection, all or nothing, audited per
point. Built for CEI_JCI_N2's `AHU_7/*` local copies, which log 0; the stuck
card suggests hiding a copy and says hiding a real sensor drops it from
reports. Migration `20261120140000_bas_hidden_points_leave_analysis` re-states
the two column comments only. `WHY-ITS-BUILT-THIS-WAY.md` § 92; `runbook.md` ->
*A point is missing from a report or from Analyze...*, *A via-parent station:
"Collected through ..."...*.

**Point Explorer picks by equipment and draws up to six lines (2026-11-20).**
The Point dropdown (334 points in one column on CEI_JCI_N2) is an **Equipment**
multi-select after the JACE - type and point count each, plus *Unclassified
(no equipment)* - and a **Point list** grouped by equipment, role beside each
name, searched by any part of a name or role; none chosen is every point. The
multi-select is the kit's new `MultiSelect`. One chart draws **up to six
lines** from any building the viewer may see, by *Add point* (the whole picker
with its own cascade) or *Tick several* → *Plot selected*; the URL carries the
set as slots (`point=` then `compare=44,,46`, an empty entry a removed line so
the others keep their colours; old `point=`/`compare=<id>` links unchanged).
**Two axes, never three**: a line shares the left axis only with the first
line's quantity (same recorded unit, or same state words; a unitless number
shares with nothing), a second quantity takes the right, a third is not drawn
and named (`lib/modules/bas/chart-lines.ts`, run by the service and the
picker). **The raw draw cap is the chart's, shared** - 10,000 / lines - because
it was measured for one line. Lines 3-6 are dashed as well as coloured: no
brand inks clear the colour-blind floor beside cyan and purple. Tiles, breaks
and gaps are the first line's and say so; the trend summary is off with more
than one line; *Download CSV* is a column per point on the exact timestamp
(`X-PHB-Readings-Unit: timestamps`). `WHY-ITS-BUILT-THIS-WAY.md` § 93.
**The time axis (same PR, 2026-11-23):** Point Explorer's and Collection
Health's x-axes choose their ticks (`lib/modules/bas/time-axis.ts`) - a date
once per day on its midnight, times between where the measured width allows,
month starts past a year - so a date never prints twice ("Nov 17 Nov 17" on 7
days before). `tests/bas-time-axis.test.tsx` holds it as rules and as rendered.
`runbook.md` → *Finding a point on a big JACE*, *A chart's time axis: a date
once per day, times between*, *A line asked for is not drawn
on Point Explorer's chart*.

**Report runs can be deleted, to a 15-day Recently deleted, and a report can
keep its runs for a set time (2026-11-20).** On Reports → Reports a box on
each finished row, a header box for every finished row shown, *Delete* per
row, and one confirmation naming the count; the report's owner or a BAS
module admin, the run's own visibility. A delete is a MARK -
`bas_report_runs.deleted_at`, `deleted_by` (`person` / `retention`),
`deleted_by_employee_id` - and the run's findings, page and PDF stay; it
leaves the list, the Scheduled list's *Last run*, and every action on a run
(open, PDF, Retry PDF, Resend, Send to me answer 404 until restored), and
**is never the previous run of a comparison**. *Recently deleted*
(`/bas/reports/deleted`) lists the viewer's deleted runs with the days left
and Restore, single or on a selection; the notice after a delete offers
Undo. The existing scheduler job (`bas-reports-sched`) gained a step after
the report pass: **retention** - *Keep generated runs for* on the editor's
Schedule section, never by default, 3, 6 or 12 months, shown on the
Scheduled list's summary line when set - moves finished runs created before
that to Recently deleted as `retention`, and the **purge** removes every run
deleted 15 days ago or more, findings and deliveries by cascade, logged and
not audited per run. **A restored run is never taken by retention again**
(`restored_at`). Only a finished run is deleted (a CHECK), and the delete
settles its queued PDF and waiting deliveries to failed in the same
transaction so the worker's scaler never counts work for a deleted run; no
delivery rows are written for one, and the sender re-reads the run before
every Graph call. The delete and the restore are not audited; the retention
setting is, in `bas.report_updated`. `bas_report_findings.first_seen_at` is
new and backfilled, so *since* survives the purge of the run that first saw
an item. Usage keeps counting a deleted run's spend until the purge.
**Deleting a report touches none of its runs** (same change): the owner or
a module admin deletes a report at any time except while one of its runs is
queued or running (`409 run_in_flight`; `report_has_runs` is gone); it
leaves every Scheduled list for everyone and never runs again, and its runs
stay on the Reports list labelled *(schedule deleted)*, opening, downloading
and emailing as before, going only by their own Delete - retention stops with
the report. A report with runs is MARKED (`bas_report_definitions.deleted_at`)
because each run reads it for its name, building and visibility; its question
rows go, its recipients stay; one with no runs is removed outright. Its name
is free again through a hand-written PARTIAL unique index,
`bas_report_definitions_owner_name_live_key` - Prisma cannot express it and
7.10's diff leaves it alone; a test fails if a migration drops it. The
confirmation: *This stops future runs. The N generated reports stay.*
**Both lists are paged (2026-11-23, same PR):** Reports → Reports and
Scheduled are 25 rows a page, newest first (`created_at`, then the id - the
tiebreak is load-bearing), *1–25 of N* with Previous / Next, counted and paged
in SQL, a page past the end served as the last page; the runs list filters by
Report, Building and Status, whose options are every report and building with
a run on the list whatever is chosen. Page and filters are in the URL. The
Scheduled list was by name before. `lib/modules/bas/reports/paging.ts`;
`tests/bas-reports-paging.test.tsx`.
`WHY-ITS-BUILT-THIS-WAY.md` § 94; `runbook.md` → *Reports: a run is missing
from the list, or Recently deleted*, *Deleting a report, and what happens to
its generated reports*, *Reports: the runs list and the Scheduled list are
paged, 25 a page*.

**Dead duplicate copies are hidden automatically (2026-11-23).** For
CEI_JCI_N2's `AHU_7/*` histories, the JACE's dead copies of points collected
live on the via-parent station CEI_AHU_7. The scheduler's point pass, after
the assignment, runs per building with more than one station
(`lib/modules/bas/auto-hide.ts`; the rules alone, with every number, in
`lib/modules/bas/duplicate-copies.ts`): names pair as `<unit>/<name>` with
`<name>` on a station whose name ends with `<unit>` (token boundary,
separators and case ignored), or the same name on two stations **only when
the name carries its unit** - narrower than asked, because CEI_AHU_7 and
CEI_AHU_8 share bare names and an idle unit would have its real sensors
hidden. Over seven days one half flat (one value or 99%, at least 10
readings) and the other live (at least 10, more than 3 distinct, non-zero
range): the flat half is hidden, `hidden_source 'auto'`, `hidden_reason
'duplicate_copy'`, `duplicate_of` the live point, audited
`bas.point_auto_hidden` with both names; a copy that varies again is shown,
and if its partner is now flat the two swap (`bas.point_auto_shown`). One
names query and ONE readings aggregate per building. **New
`bas_points.hidden_source`: every person's show or hide stamps `'manual'`
and clears the reason (a CHECK), and the step never writes a `'manual'`
point**; the migration marked `'manual'` every point hidden before and every
point the audit log says a person showed or hid. Booleans are never "live"
by these numbers (since § 97 they have the on/off rule instead). *Run
assignment now* runs it for its station's pairs. Settings -> General: *N
hidden as duplicate copies*, opening the Points list on its new *Hidden:
duplicate copies* filter with *copy of <station>/<point>* and *Unhide*; Point
Explorer: a note with the constant and a link to the live point; the report's
Point Inventory: one line, apart from the person-hidden one.
`WHY-ITS-BUILT-THIS-WAY.md` § 95; `runbook.md` → *A point was hidden
automatically as a duplicate copy*.

**A station named for a unit or a plant is that equipment (2026-11-23).**
CEI's controllers were read from production, read-only through the
`bas_analyze` role, into `docs/fixtures/cei-controller-point-names.txt`
(station, name, unit, data type; 242 points). The assignment pass's step 0
(`lib/modules/bas/station-equipment.ts`): a station ending in `AHU_7`/`RTU_3`
is that unit; `CHILLER`/`BOILER`/`CHW`/`HW`/`PLANT` is a plant, a bare
`PLANT` typed by its points (all chilled water → plant_chw; both sides →
split `PLANT_CHW`/`PLANT_HW`, a point naming neither left without
equipment). Points naming no unit, or the same one (`AHU_07_` ≡ `AHU_7`), are
attached, to the building's existing equipment of that name **even if
another station's points are on it**; `CEI_JCI_N2` is never equipment. Third
round of suffix tokens over every CEI token the vocabulary has a role for
(`Da_Press`, `Sa_Fan_Sts/Cmd/Sig`, `Oa_Dmpr_Sig`, `Clg_Sig`, `Zn_Press`,
`Chws_Temp`, `Chws_Temp_Spt`, …), `Clg_Plant_` stripped before a plant's
measurement, and `Spt` a setpoint word. **Numbered array members
(`Sa_Fan_1_Sts`, `Ch_1_*`, `Sec_Chwp_1_*`) are silent by design**: the report
engine reads the best-covered point with a role. *Download names* on Settings
→ Points' *Needs a decision* filter saves the list as a file. Found on the
way: PR #140's name rules cannot pair CEI's real names (`AHU_7/MA_T` vs
`AHU_7_Ma_Temp`) - the equipment/role rule below does. `WHY-ITS-BUILT-THIS-WAY.md` § 96; `runbook.md` → *A
controller's points were attached to the unit its station is named for*.

**Dead copies also pair by equipment and role, and two-state copies by
the on/off rule (2026-11-23).** `lib/modules/bas/duplicate-copies.ts`: a third
pairing rule - two points on different stations, same equipment, same role,
units that do not disagree (the same, or one side unitless: wider than the
request's "both unitless", because the JACE's points read from production
carry none) - never for `alarm_status`, `fault_status`, `filter_status`,
`filter_dp`, `unclassified`. **One partner per point**: a name match, else the
equipment/role match with the most readings. A two-state pair (boolean or a
status role) is never judged by variation: the copy changes state zero times
in seven days over ≥10 readings while its partner changes ≥2 times. The change
count rides in the same single aggregate (a `lag` window). On CEI's real names
(`createCeiControllerFixture`) one pass hides `AHU_7/DA_SAP`, `DA_T`, `MA_T`,
`OA_T`, `RA_HUM`, `RA_T`, `RF_S`, `SF_S` and `AHU_8/OA_H`, `RA_HUM`; `AHU_7/OA_H`
has no AHU_7 partner and the enthalpies no role. An AHU_8 sensor sitting flat
is never a copy of AHU_7's: equipment must match. Audit rows carry `rule` and
`test`. `WHY-ITS-BUILT-THIS-WAY.md` § 97; `runbook.md` → *A point was hidden
automatically as a duplicate copy*.

**"Explain this trend" reads the equipment, not the chart (2026-11-30).**
The Point Explorer card answers how the equipment is running, whether to be
concerned and what to check next: an assessment (*Normal*, *Worth a look*,
*Concerning*, *Inconclusive*), a headline, findings, causes each labelled
*Observed* / *Likely* / *Possible* / *Cannot tell*, checks naming real points,
limitations, and *Based on* with *+ chart* per related point. **Code detects,
the model interprets**: `lib/modules/bas/trend-summary/facts.ts` computes the
packet - data quality first, time at full or closed, state changes and Q15
starts, reversals, the previous period, and per related point setpoint
tracking, command against status, output at full while off setpoint, heating
and cooling together - with **every threshold imported from the reports
engine**, none written here. **Related points by rule** (`related.ts`,
`RELATED_ROLES`): vocabulary partners, then relevant roles on the equipment,
its parent and outdoor air, at most six, hidden and inactive never; a missing
role is "not trended" only if that kind of unit could have it. Occupied
against unoccupied only when `bas_site_occupancy` has rows; otherwise a word
check withholds any schedule talk. Numbers and point names in the reply are
checked as before; *Normal* is the headline alone; poor data is never
*Normal*. The cache key adds a signature (prompt version, role, schedule,
related ids) in the row's `stats` JSON - **no migration**; older rows are
never served. Coverage uses the page's interval rule, not `computeCoverage`,
so an unmeasured CEI point is not "100% covered" across a hole. About twice
the old cost per summary at medium effort (measured; low effort missed a
cause). `WHY-ITS-BUILT-THIS-WAY.md` § 98; `runbook.md` → *"Explain this
trend" says not configured, withheld, over the ceiling, or six a minute*.
**Needs Review, Phase 2 - replies and a lifecycle, all platform-side
(2026-12-01).** The note's email, already rendered by the Mailbox tab's pane,
gained *Reply*, *Reply all* and *Forward*: the mailbox's own respond route,
told which note it came from and checking it against the folder BEFORE
Exchange creates the draft, then the Phase 6 editor and send route - one
editing surface, one send path, no Move or Delete for the email here. A note
can be trashed or marked done from the pane (top right) or a selection in the
list; it leaves the main list and the tab's count for ONE Trash view, labelled
*Trashed*, *Done (no action needed)* or *Replied*, with days left and
*Restore*. A sent reply or reply-all moves its note to Trash as `replied`,
AFTER the send and its `mail.sent` row and never able to fail the send's
answer (`review.reply_settle_failed` if it does); a forward leaves the note,
by decision (`MODES_THAT_MARK_REPLIED`). **SharePoint is still only read**:
two new tables, `co_review_note_states` and `co_review_reply_drafts`, keyed by
the note's drive item id, holding an id, a reason, who and when - never note
text; the one POST route (`/review/lifecycle`) asks SharePoint only which notes
exist; `replied` cannot be claimed by a caller. **Purge**: fifteen days after a
note entered Trash its entry is cleared to an id-only row (CHECK-held) that
keeps the note out of both lists for good, because the note is still in the
folder; it runs at the start of every Needs Review request and every read
applies the cut-off, with no job. Audited as `review.note_set_aside` /
`review.note_restored`. The tab's blurb said replies are real email until
2026-12-07; it is said at the reply strip and the send confirmation.
Same branch: **the reading pane keeps what Outlook draws** - borders in any
part order, Outlook's length spellings, `background` as a lone colour,
`<font>` / `<center>` and checked table attributes, and the message's own
simple stylesheet rules applied as inline style through the same allowlist
(`mail/message-styles.ts`); `opacity`, positioning and anything that can name a
URL still refused. Measured on 135 real messages; the Bulletin 18 thread the
request named does not exist in `changeorder@` (newest message 2026-11-18),
so RFI 267.1 of 29 October stood in. `WHY-ITS-BUILT-THIS-WAY.md` §§ 99-100;
`runbook.md` -> *A note disappeared from the Needs Review list*, *A reply was
sent from a note and the note did not move to Trash*, *A message looks
different in the pane than in Outlook*.

**One page frame for Freeze Protection, Change Orders and Building
Automation (2026-12-01).** Freeze Protection's columns - header in 88rem
with its padding inside the cap, body in 88rem with its padding outside,
1.5rem between - are the kit's `PageFrame`, in three scroll modes: `body`
(Freeze Protection, switched only after byte-identical captures), `fill`
(Change Orders' panes) and `page` (Building Automation, whose window still
scrolls; Analyze reads `window.scrollY`). At 1600 px nothing moves - every
module's title is at x = 290 and its rule 272-1568 - because the cap bites
only above ~1,712 px; at 1920 all three put the title at 426, the rule at
408-1752 and the body at 376-1784. Each rule stays the module's accent
(Freeze Protection's is orange, not grey); Change Orders keeps its compact
header. Cost Intelligence, Knowledge Base and Admin untouched.
`WHY-ITS-BUILT-THIS-WAY.md` § 101; `runbook.md` -> *A module's title, rule
or content sits in a different place from another module's*.

**A history renamed on the station is merged, one confirmed pair at a time
(2026-12-02).** The collector keys a point by (station, history name), so a
rename is a new point and the old one `no_longer_reported`. Read from
production: the office's ten VAV zone temperatures (6 November) and Unit
Status (~25 October), `docs/fixtures/office-renamed-points.txt`.
`lib/modules/bas/renamed-points.ts` PROPOSES pairs - one station, the old
point no longer reported with readings, the new one collected with readings
and first seen after it, same name (escapes, separators, case, leading zeros
ignored) or same equipment and role, one partner each - and Settings ->
General shows *N points look renamed*, opening a list with Preview, Merge and
*Not the same point*. **Nothing merges without a click.** The merge
(`lib/modules/bas/point-merge.ts`) is one transaction under a lock on both
rows, re-checking the pair: the OLD id survives with its label, role,
equipment and notes and takes the new name, readings (identical duplicates
kept once; a different value at one instant refuses the whole merge),
checkpoint, gaps, links, duplicate partners, report findings (fingerprints
recomputed) and trend summaries (cleared by signature, kept for Usage); the
stretch between is recorded once, extending the collector's own gap. The old
name is in `notes` and `tags.renamedFrom`; dismissals in `tags.renameNotSameAs`.
No migration, no collector change. `WHY-ITS-BUILT-THIS-WAY.md` § 102;
`runbook.md` -> *A point's trend stops on one date and a near-identical
point's starts later*.

**One coverage rule: no value is carried across a hole, and "not judged" is
never 100% (2026-12-04).** `lib/modules/bas/coverage.ts` (on `isBreak` /
`knownUntil` in `interval.ts`, span maths in `spans.ts`) decides, for the
health reports, Point Explorer and the trend summary alike: the expected
interval (entered, else measured from the period's readings, else stored,
else none); a **break** is a silence over twice it, the last reading speaks
one interval into it and the rest is a **hole**; a point with no interval
holds its value across silence, loses only what `bas_data_gaps` recorded,
and its coverage is **not judged**. Before it the engine read only entered
and stored intervals: a point with neither (a newly added station) was held
across a five-day hole and reported 100% covered, Data Health *Good*; on the
fixture building two **Action Needed** findings were one reading carried
across a missing day. **`segments(series, range)` has no hold of its own**
(`heldSpans`); `withCoverage` builds every series for the engine and the
trend summary; the SQL `computeCoverage` is gone. **The hold changed with
it**: three intervals (15 min floor) became the page's rule, so a two-day
hole reads 71% where it read 72%. Data Health gained *Gaps in trend*
(`gaps`: under 80% of the time since first reading, reporting again by the
end; **not excluded** from equipment questions) and *Collection gap*
(`collection_gap`: three or more on a station, clustered apart from stops so
no incident's fingerprint moves); its positive line never counts a
not-judged point as reporting, and with nothing judged and nothing found the
section is **Not Monitored**, not Good. Each question stores
`metrics.periodJudged` and prints *Trend data covered N% of the period…*
when it is not all of it. The reports' logs-on-change test (more readings
than the interval allows) is in the rule, now only for **uneven** readings,
and the page reads those points the same way; a no-interval point's tile
says **Not judged**, its quiet spells over four hours are listed and still
break the drawn line, and are not missing. No threshold in
`analysis/thresholds.ts`, no fingerprint, no schema changed; stored reports
render as before; `TREND_SUMMARY_VERSION` 3 → 4. `WHY-ITS-BUILT-THIS-WAY.md`
§ 103; `runbook.md` → *How trend coverage is decided*.

**The collector finds new and renamed histories itself (phb-bas, 2026-12-04).**
Every `sync` pass lists each station first (one request): a history with no
point is registered and collected in that pass; a collected point the listing
lacks is marked `no_longer_reported` only after three listings in a row and
only if the station has stopped answering for it. The count rides in
`bas_ingest_runs.errors` as an entry with `"stage": "discovery"` - no schema
change - and **that entry is a note, not an error**: since 2026-12-09
Collection Health counts it apart and shows *N notes* in grey beside the run
(until then it read *1 error* in red on a healthy pass), and only a discovery
entry carrying an `error` key is an error. `AUTO_DISCOVER=0` switches it off.
Same day, for the same reason: `couldBeRenamed` lets the new point be first
seen up to **30 minutes** (two collector passes, `RENAME_CLOCK_TOLERANCE_MS`)
before the old point's last reading, because the two times are read off
different clocks and a new name is now registered within minutes of the
rename - a station clock running ahead (the office's measured 22 minutes) hid
the pair for good. phb-bas `RUNBOOK.md` → *A history was added or renamed on
the station*; `runbook.md` → *A collector run reads "1 note"*, *A renamed
pair that is never offered*.

**The BAS and Change Orders screens state facts, reports have one Run now,
and a saved report is activated from the top (2026-12-07).** Interface only,
no migration. (1) **Static helper text is gone** from every Building
Automation and Change Orders page except Analyze: a sentence that is the same
for every person and every record, sits under a title, tab or card heading
and describes the section or how the feature works. Twenty-one, among them
the gap line § 58 had kept, the line under the module title on every
sub-page, the Questions paragraph and the Needs Review header warning - which
is still said at the reply strip and the send confirmation, held by a test.
Empty states, facts about this point / station / report / mailbox, warnings,
field hints and confirmation wording stayed. **One short line under the title
on a module's landing page only** (Change Orders: *Reading
changeorder@phb1899.com live.*); an empty `blurb` draws nothing. Where a
label needed its sentence, the label changed: the Questions column is
*Answered by*, *code* or *Analyze planner*. (2) **The Questions table has no
Coverage column**; `minCoverage` and the engine's use of it are untouched,
held by a test. (3) **One red *Run now*** in the bar of Reports and of
Scheduled, none on a row: a list of the reports the person may run (their
own; every report for a module admin; paused and draft listed, a deleted
schedule never), a tick box each, *Run selected (N)*, and one notice.
`requestRuns` is `requestRun` once per report, each its own transaction -
**do not add a second way to queue a run** - so a refusal never undoes
another's start and the answer is 200 with an outcome per report. (4) Saving
a **draft or paused** report puts *Activate* and the red *Activate and run
now* in the bar (`offersActivation`; a new report's page reads `?saved=1`
once); a refused save goes to the field it is about. The editor's old
activate / pause / delete controls stay: they act without a save. The two
list screens and the editor draw `BasShell` themselves, as client components,
because the header's button and the body share state; the pages still guard.
`WHY-ITS-BUILT-THIS-WAY.md` § 104; `runbook.md` → *Reports: Run now is one
button at the top right, and the two buttons after a save*, *A Building
Automation or Change Orders screen no longer explains itself under a
heading*.

**Collection Health is for BAS module admins only (2026-12-07).** It is an
operator's screen, and the check is Settings's as it is - the grant's
`is_module_admin` flag - with no new permission, role, table or migration.
Three places enforce it: the tab is `adminOnly`; `/bas/health` is
`requireModuleAdmin` and the bare 404 `/bas/settings` gives; the one route
behind the screen, `/api/modules/bas/collection-health`, is `withBasSettings`
and refuses before the query string is read. **Projects answers in two
shapes, decided on the server**: a module admin gets the cards as before;
every other BAS user gets `narrowDashboard`'s - the name, the building and
JACE counts, the newest reading's age - with no `health` key and no figure
that counts a risk state. An allowlist, field by field; the page draws what
arrived and hides nothing, and the *history size unknown* line goes with the
figure. **A non-admin's card never says *No points at risk***: both halves of
the claim went and the age stayed, which is how the rule that a screen must
not look healthier than the system is kept. Point Explorer is the same for
everyone but one sentence: an empty chart ends *…or check Collection Health*
for an admin and *…or ask a Building Automation module admin* for anyone else
(`NO_READINGS_NEXT_STEP`). `getDashboard`, the at-risk predicate and its
tests are untouched; tests in six existing files sign in as a module admin
where they assert an admin's view. **Home follows the same two rules, in
`getHomeData`** (the owner's decision, same day): a non-admin's BAS card is
`basFreshnessFigure` - the newest reading's age as the headline, *5 min* over
*since the newest reading*, built from the age alone so it cannot word a
risk - and the *new data gaps* line is not built for them at all; an admin's
Home is unchanged; the page never asks who is reading. **The switch that
grants the flag reads *Module admin: Settings and Collection Health* for
Building Automation** (`MODULE_ADMIN_OPENS` in `lib/module-settings.ts`) and
*Can change settings* for every other module, as before. **Since 2026-12-10
the two shapes and Home's two figures are gone** - every BAS user gets the
non-admin's card; who can open Collection Health is unchanged (that entry,
below).
`WHY-ITS-BUILT-THIS-WAY.md` § 105; `runbook.md` → *A user says Collection
Health is missing*; `tests/bas-collection-health-admin-only.test.tsx`.

**A history that stopped at the station is its own status, hidden
automatically, and not counted at risk (2026-12-07).** For CEI's thirteen
points with a newest reading from 5-8 January 2026, each with a measured
buffer and a station still answering for it. The scheduler's point pass,
after the duplicate step, runs `lib/modules/bas/auto-hide-stopped.ts` (the
rules alone, with every number, in `lib/modules/bas/stopped-points.ts`): a
collected point is **stopped** when its newest reading is over 30 days old,
its roll horizon is **measured** and the silence is at least 20 of them, and
**the collector recorded that the station answered for that history within
24 hours** - the point's own attempt `ok`, a station count, nothing newer on
the station, and the station's latest finished pass `ok` or `partial`. *Not
full yet* and *Unknown* never qualify (a quiet alarm is not stopped); a
sensor writing one value for ever is recording and stays the stuck-value
check's; **nothing qualifies on a station whose passes are failing**. A
history listed over 30 days with no record and a station count of zero is
**empty**. The point is hidden - `hidden_source 'auto'`, `hidden_reason
'stopped_at_station'` / `'empty_at_station'`, new column
`bas_points.stopped_since` = the checkpoint's newest record, copied in SQL -
audited (`bas.point_auto_hidden`, with the numbers and the collector's
evidence), and shown again by the pass when a newer reading arrives
(`bas.point_auto_shown`, `reason: "new_reading"`). Role and equipment are not
touched. **A person's show or hide stamps `'manual'` and the step never
writes that point again** - refused in the candidate query, the rule and each
`UPDATE`. **The two statuses are not in `AT_RISK_ROLL_RISKS`**: what a screen
shows is `shown_risk` from ONE relation, `HEALTH_AS_SHOWN`
(`lib/modules/bas/shown-risk.ts`), which holds the status only while the
checkpoint's newest record still equals `stopped_since`; **no service reads
the view's `roll_risk` directly**, held by `tests/bas-at-risk-predicate.test.ts`.
**The `bas_v_*` views were unchanged until 2026-12-09** (the entry below):
the view now says the two statuses itself. Collection Health: *N points stopped at the station* under the
at-risk figure, with the list; out of the reporting ratio and the headroom
badge. Settings → General: *N hidden: stopped at the station*; the Points
list's *Hidden: stopped at the station (N)*, each with Unhide - which makes
the point the person's and judged like any other (since 2026-12-09 *OK* for
a stopped history, not *Data lost*). Reports: counted in
the Point Inventory's existing hidden-points line. Migration
`20261207140000_bas_auto_hide_stopped_points` is one column and two CHECKs;
**neither role script needs a re-run** (table-level grants). Dry run on
production, read-only as `bas_analyze`: exactly the thirteen; CEI_AHU_7's six
never-collected histories qualify as empty from 2026-12-20.
`WHY-ITS-BUILT-THIS-WAY.md` § 106; `runbook.md` → *A point was hidden
automatically and should not have been*; `tests/bas-stopped-points.test.tsx`.

**Phase 13 Parts B and C - the alerts: built 2026-11-02, brought up to
`main` 2026-12-08, deployed 2026-12-10. No email arrived until the address
was verified on the evening of 2026-12-11; the forced failure then passed
with its email seen, and the silence email and Deployment two are still
owed** (the cutover entry and the one after it, at the end of this log;
what follows is the entry as written before any deployment). Part A's schedule
mechanism was delivered by Part E's E5 (the three shadow jobs); this is the
alerting beside it, all in `infra/main.bicep` behind `enableAlerts` (default
false): one action group emailing `alertContactEmails` (**a shared mailbox
or a group, never a person**; the template refuses an empty list with
`fail()`), a **failure rule per job** (`PHB job failed - <job>`: the
execution logged `BackoffLimitExceeded` or `DeadlineExceeded`), a **silence
rule per scheduled job** (`PHB job silent - <job>`: a query that starts
from the log table and returns a row only when a `Completed` execution was
due and absent - counted with a `summarize` that has no `by`, so a job that
logged nothing still counts 0 - the weekday decided on the start of the
lookback so a band wrapping midnight still asks about Friday night on a
Saturday morning), a **scaler rule per event-driven
job** (`KEDAScalerFailed`: queued work that never starts), and three metric
rules (`is_db_alive`, `storage_percent`, `Requests` 5xx). **The BAS
collector's alert is a job**, `<baseName>-bas-collector-check` behind
`enableBasCollectorCheck`, from the backup image: every half hour
`infra/db-backup/collector-check.sh` reads the newest `ok`/`partial` row of
`bas_ingest_runs` and exits non-zero past `basCollectorSilenceMinutes` (60,
because a change-of-value point rolls off the JACE in about two hours), so
the job-failure rule is the collector's alert - **and the backup image must
be rebuilt by hand from a `main` that carries the script before the flag
goes on**. The job lists are built from the flags that create the jobs,
every job's name is a variable, and a deploy guard holds every
`Microsoft.App/jobs` resource to a place in the lists: **a new job without
a rule fails the build.** That guard sat on the held branch for five weeks
while `main` gained three jobs with no rule (the Knowledge Base worker, the
two Reports jobs); they have rules now. **Read back against the live log,
not guessed** (2026-12-08, every job event the workspace holds): the failure
rule matches all thirteen failed backups, the Reports worker's overnight
spin and the feed's failures behind the STOP file; the silence rules,
replayed every fifteen minutes, read no silence that was not there **once
the shadow collector's band ended at 06 and not 07** (the 23:00 run leaves
an eight-hour lookback at 07:00: four false mornings of four as first
written); `DeadlineExceeded` is still from documentation. **Not verified:
nothing is deployed, no rule has fired, no email has been seen.** PHASE-13's
two acceptance tests - a forced failure and a forced silence - are run on
the collector check job, **never on a shadow job while the Part E window is
open**, by `runbook.md` → *Testing the alerts*. The address is the Controls
shared mailbox, **`controlls@phb1899.com`** (two L's; the owner's decision
of 2026-11-02), read by nothing in the platform; it lives only in the
gitignored parameters file, which carried neither it nor either flag on
2026-12-08. No availability test, by decision. With the alerts on, the
feed's refusal to run past a STOP file in the shadow copy is an email an
hour until a person clears it, by design. **A flag turned off pauses and
removes nothing**: a template deployment is incremental, so a job or a rule
the template stops naming is left as it is, schedule included (what-if,
2026-12-09: the three shadow jobs read *Ignore* under
`enableCoShadow=false`); a schedule is paused by parking its cron parameter
or deleting the job - `runbook.md` → *How to pause a schedule
deliberately*. `docs/phase-13-verification.md`
(§ 7 is the read-back); `runbook.md` → *Alerts (Phase 13 Part B)*;
`WHY-ITS-BUILT-THIS-WAY.md` § 107.

**The platform sends two alerts of its own: collector silent and backup
missing (2026-12-09).** The BAS Reports scheduler job's LAST step
(`lib/alerts/`, `alertStep` in `scripts/bas-reports-scheduler.ts`) checks,
every pass: each station the collector connects to **directly** for a pass
that finished `ok` or `partial` in the last 60 minutes (a failed or running
pass is not contact; a via-parent station follows its parent and is never
listed), and the **newest dump in the `dumps` container** for being under 26
hours old and at least 10 MB (the container, listed GET-only, never the
backup job's exit code). One email listing every silent station to every
active BAS module admin; one about the backup to every active platform
admin; recipients read at send time, no address anywhere. **Once when it
starts, once every 24 hours while it lasts, once when it clears.** The
state is the audit log - the newest `alert.raised` / `alert.reminded` /
`alert.recovered` row for an alert is what the last email left open and
when - so there is **no new table and no migration**, and **nothing is
recorded unless an email was accepted**: with the gate shut, nobody holding
the right or every send refused, the pass logs it and the first pass that
can send sends the first email. Sent through the report mailer under
`BAS_REPORTS_ALLOW_SEND`, which the template now writes to the scheduler
from the same parameter by the same expression as the worker; ten plain
values on the scheduler job, **no new resource, no role assignment** (the
platform's identity already holds Storage Blob Data Contributor on the
container), no secret. One switch, `platformAlertsEnabled` /
`PLATFORM_ALERTS_ENABLED`, default on. The step runs even when the
scheduled work threw, is capped at three minutes, and never changes the
exit code. *Admin → Alerts* (`/admin/alerts`) shows the recipient counts
and has **Send test alert**: the route writes `alert.test_requested`, the
scheduler's next pass sends a labelled TEST to the real recipients and
writes `alert.test_sent`; the web app still imports no sender, and a test
is never read as state. **Three guards were amended, not removed** - the
mailer's importer list (now three, exact), the template's "only the worker
carries the gate" (now the two jobs, never the web app), the scheduler's
env list - each with the date. **The known limit: if the scheduler job
stops, neither alert fires**; Phase 13's `PHB job silent` rule on it covers
that once deployed. **Nothing reaches the job until a template deployment
runs.** The alerts share report email's gate (`basReportsAllowSend`), which
is open in production: report runs since 2026-11-20 show *1 of 1 sent* (the
owner's word, 2026-12-09). **The scheduler can send only these emails, only
to people the access model names** - one send call, recipients from
`alertRecipients` alone, no address from a request, a row or a setting -
held by tests. Not proven: the container listing against real
storage, an email in a real inbox. `WHY-ITS-BUILT-THIS-WAY.md` § 108;
`runbook.md` → *You received a collector silent email*, *You received a
backup missing email*, *Sending a test alert*, *An alert was due and no
email arrived*, *Turning the platform alerts off for maintenance*,
*Deploying the alert settings, once, after the merge*;
`tests/platform-alerts.test.ts`.

**"Data lost" needs evidence, "at risk" counts from when the collector was
last up to date, and the view says what the screens say (2026-12-09).** For
`Unit_Status_Mode`, a change-of-value trend with a two-hour measured horizon
that read *Data lost* every time the unit sat in one mode for longer than
that. The rule was `now() - last_record_ts > horizon_s` - the age of the
newest record, which cannot tell a late collector from a quiet history. One
migration, `20261209150000_bas_data_lost_needs_evidence`, replaces
`bas_v_collection_health` and nothing else (no table, no column, no schema
change): **`data_lost` only when the collector's own record shows an
overwrite it has not collected past** - `bas_sync_checkpoints.station_start`
later than `last_record_ts`, or a `roll_overwrite` row in `bas_data_gaps`
ending after it; the new column `loss_evidence` says which, and a loss the
collector HAS collected past is history in `bas_data_gaps`, not a status.
**`at_risk` is judged on `seconds_behind`**, counted from `behind_since`: the
last check that found the station's newest record already held
(`completeness_checked_at`), else `last_record_ts` as before. **A collector
behind for longer than the whole horizon is `at_risk`, not `data_lost`**,
until the first pass writes the gap rows; the collector-silent banner and
email say it is down. The headroom badge counts down from `minutesBehind`,
and a `data_lost` point has none. **The two stopped states are the view's
own**, by the screens' test, so Analyze's SQL, the read-only role, Grafana
and `healthcheck.py` give the screens' answer; `HEALTH_AS_SHOWN` is now
`roll_risk AS shown_risk` and a test refuses it a `CASE`. A stopped point a
person unhides reads *OK*, not *Data lost*. **No role script needs a re-run**
(a replaced view keeps its grants; proved with the migration's own statement
in `tests/bas-views.test.ts`) and nothing in phb-bas changes. Eight
mutations of the view each fail a named test. **Production was not read**:
the shape is the one this repository recorded in September.
`WHY-ITS-BUILT-THIS-WAY.md` § 109; `runbook.md` → *A point reads "Data
lost", or read it every quiet night and no longer does*.

**Analyze's "What was actually queried" is a dropdown, and "points at risk"
is on Collection Health alone (2026-12-10, both by the owner's request).**
Interface only; no migration, no API change to Analyze or Collection Health.
(1) **The evidence section under every Analyze answer is closed by default**
- a new answer and every earlier answer of a saved chat - behind a real
button (`EvidenceDisclosure` in `analyze.tsx`: native `<button>`,
`aria-expanded`, `aria-controls`, the kit's chevron; the content stays in
the DOM under `hidden`, unchanged). Open or closed is per answer and **not
remembered**. **One answer starts open** (same day, the owner's): the fixed
sentence written when no summary could be written - *…Read the table
directly.* - because the table is inside the section; recognised by its
exact text, new or reopened (`SUMMARY_FALLBACK_ANSWER`, `isSummaryFallback`
in `analyze/types.ts`, the one constant `core.ts` writes). This reverses B5's "never collapsible", and what keeps the
reason for that rule is the **closed header's summary**: one fragment, in the
section's amber, for every line inside that is amber - *18 gaps, 971.8 hours
with no readings · readings do not cover the whole period · results cut off
at 200 rows* - and nothing when nothing warns. `evidenceCaveats`
(`analyze-client.ts`) builds it from the object the section draws, with no
arithmetic. **Never folded:** the answer, *No data matched*, and *No
database query was run for this answer.* (2) **No Projects card and no Home
card says anything about points at risk, for anyone.** Module admins get the
card everyone else had since 2026-12-07: name, newest reading's age,
building and JACE counts. `basFigure`, `narrowDashboard`, the two response
shapes and the cards' *history size unknown* line are deleted;
`getDashboard` no longer reads the health view and
`/api/modules/bas/dashboard` sends one answer. **Collection Health, its
route, the view and who may open it are untouched**, and Home's *new data
gaps* line is still a module admin's alone. **The card colour was and is
creation order** (`projectFills`); it never followed the figure. **New: a
stale reading is marked.** Neither card warned on an old reading before -
*newest reading 13.0 days ago* was printed plain. Past **60 minutes** (the
collector-silent alert's constant, imported as
`NEWEST_READING_STALE_AFTER_MINUTES` in `lib/home/bas-figure.ts`; past, not
at) a Projects card reads *No new readings for 2 h 5 min* in the maroon
`.card-mark`, and Home's card boxes its age through `FigureBlock`'s `alarm`.
It is a reading's age from the source each card already used, not a
collector pass's, so a project whose only points log on change can be marked
on a quiet hour. Sixteen mutations run, all caught, recorded in the two test
headers. **Not verified: neither screen was opened in a browser.**
`WHY-ITS-BUILT-THIS-WAY.md` § 110; `runbook.md` → *An Analyze answer shows
one line, "What was actually queried", and the gaps and rows are not on
screen*, *A Projects card says "No new readings for …" in a maroon box, or
the Home card's age is boxed*; `tests/bas-analyze-evidence-dropdown.test.tsx`,
`tests/bas-collection-health-admin-only.test.tsx`.

**Every BAS read has a chosen limit, the database stops before it, and
every read says where its time went (2026-12-10).** Production, 9 December:
two first loads of Collection Health said *That did not load* and worked on
reload - `getCollectionHealth`'s one transaction (sixteen statements, eighteen
under a filter; a transaction for one `now()`, not for a snapshot) overran
Prisma's DEFAULT 5,000 ms at 5,525 and 8,529 ms, at two different statements.
`lib/modules/bas/timed-read.ts` is now how a BAS read opens its transaction:
each named `section` first sets a transaction-local `statement_timeout` to
what is left of the budget, so PostgreSQL cancels the running statement
itself - without it Prisma waits for that statement to finish, measured - and
one line, **`bas.route_timing`** (`route`, `outcome`, `durationMs`, `limitMs`,
`sectionsMs`, `failedSection` on a failure; numbers and section names only),
is written per read. **The rule, the owner's: a page a person opens on
purpose and waits for gets 20 seconds; a card on a landing page gives up at 5
and fails soft.** Two named limits and no default - `BAS_PAGE_READ_LIMIT`
(20 s, the database stopping at 18.5): Collection Health, Point Explorer, the
readings table, the trend summary's Point Explorer read, and Projects;
`BAS_CARD_READ_LIMIT` (5 s, stopping at 4.5): **Home's two reads and nothing
else**, held by a walk of the source. Projects is the tab a person opens the
module on: it had the card's limit for a few hours, the live read measured
4.57 s against the 4.5 s stop, and the owner moved it. Its *newest reading*
per project is now each point's newest reading through the primary key and
the newest of those - Home's lookup - not `max(ts)` over the join to
`bas_readings` (synthetic data, 2.88 million readings: about 560 ms to about
3 ms); a test holds each project's age to the old statement's answer, an
uncollected and a hidden point included. **Home no longer runs the Collection Health read**: since #176 its
card shows only the newest reading's age, so `lib/modules/bas/home-reads.ts`
asks for that in one statement (each point's newest reading through the
primary key, not a scan of `bas_readings`) and, for module admins, counts the
new gaps in one more, over Collection Health's own list of the newest 100 -
that list's cap kept, so the line says what it said. A slow Home read is
*Status unavailable* on the card and no gaps line, the rest of Home drawn, as
before. **No Collection Health query changed and nothing is cached.** Not yet
known: which section is slow in production - `reading_totals` counts every
row of `bas_readings` on every load and is the first suspect (answered and
changed on 2026-12-11: the entry below). The CSV export
streams outside a transaction and is not on the helper. `runbook.md` →
*Collection Health says "That did not load" on a first load and works on
reload* (the rule and the table of limits); `tests/bas-health-read-timing.test.ts`,
`tests/bas-read-limits.test.ts`, `tests/bas-home-soft-failure.test.ts`.

**Collection Health's `reading_totals` no longer reads the readings table;
*Total readings* is an estimate (2026-12-11).** Production's timing line:
`reading_totals` was 2,893 ms of a 3,479 ms warm load and 5,983 ms of an
8,436 ms cold one, the median of five loads 7,568 ms - 70 to 80 percent of
the page, as `count(*)` and `max(ts)` over every reading. One statement
still, same section name. **The age is the same figure**: each point's newest
reading through the primary key, the newest of those - Projects' and Home's
lookup - over every point of the stations in scope, collected or not, hidden
or not, held to the old statement's answer with no filter and under every
project, building and JACE. **The total is PostgreSQL's own estimate for the
table** (`lib/modules/bas/row-estimate.ts`: rows per page as last analysed x
pages on disk now, the planner's arithmetic, summed over leaf partitions if
the table ever has them), **shown only with no filter**, as *about 5.8
million*, two figures; under any filter, or when the statistics cannot say (a
table never analysed), the response carries `null` and the screen draws three
tiles with nothing in its place. **Nothing maintained gives the exact count**:
`held_count` is the count inside the station's buffer span, by design;
`sum(records_written)` is per station and was 15 short on the development
copy. No counter table, trigger, cache or collector change, by the owner's
decision. The response field is `totals.readingsEstimate` (was
`totalReadings`); **nothing may treat it as exact** - a caller that needs
the count runs `count(*)` itself, as Grafana, the MCP server and the
collector already do. The oracle script judges the line within five percent
(`EST`) or skips it under `--site` (`SKIP`). Plausibility and every other
section are unchanged; at 1.7 s cold, plausibility is the next part to read.
On synthetic data (850 points, 5.76 million readings) the statement went
from about 325 ms to about 7 ms warm. **Production's number after the change
is not measured**, and the tile was not opened in a browser.
`WHY-ITS-BUILT-THIS-WAY.md` § 112; `runbook.md` → *Collection Health's Total
readings says "about", or the tile is not there*;
`tests/bas-health-reading-totals.test.tsx`.

**Cutover happened on Friday 2026-12-11: the cloud engine is the live
change-order engine, and the laptop is the rollback.** The laptop's two
tasks were disabled at 11:14 ET (the owner's word). Deployment
`cutover-20261211` created `<baseName>-co-intake-scrub` and
`<baseName>-co-resp-classifier` with their four alert rules at 11:34 ET,
after a what-if shown to the owner, the parked `basCollectorCheckCron` on
its command line. The first intake run, by hand, read `LIVE TREE` and exited
0, and the 17:00 UTC scheduled run went alone. **The classifier failed on
its first run**, in 38 seconds, having written nothing: `ForbiddenPath`,
because `infra/co-classifier-job.sh` roots the store on `Change Order Step
2` and passes the intake state folder beside it. The shadow window never
took that path - its batch reads a snapshot of the state inside its own
root. Fixed the same day in `phb-co-engine` #29 (a second store rooted on
the state folder alone, behind a view that can only read; the classifier's
own store not widened), image `phb-co-engine:cutover-20261211b`, a second
deployment at 12:26 ET and a clean run at 17:26 UTC, which was also the
first tracker read as the engine app (item 1.14). **An engine image for the
live jobs is built from `phb-co-engine` `main` at or after `0bdc59b`.**
The first scheduled classifier run, 18:00 UTC, went alone and exited 0 with
nothing to process.
**Read what the day does not show:** no new change order and no new vendor
reply reached either job, so the cloud engine has written no state file, no
sentinel and no classification on the live tree. Items 1.1, 1.4, 1.5, 1.9,
1.10 and 1.11 wait for the first real one. **Item 0.5 was accepted by the
owner with a caveat that is still open:** the grep found `scrub_timestamp`
in Intake 2 and `drafted_timestamp` in Intake 3, each only inside a Parse
JSON schema and read by no expression, but all eleven exports are dated
2026-08-04. Intake 2's and Intake 3's run history on the first cloud-written
sentinel closes it, and only the flows' owner, signed in as `changeorder@`,
can read that. Three things differ from the laptop's runs and are normal:
a run report is dated in UTC, `1 - New Requests/_parse` was emptied of 28
stale staging files, and no lock file sits in the live root between runs.
**The alerts fire and nobody is told** (true when written; answered that
evening, in the next entry). Phase 13's rules were deployed on
2026-12-10; the action group has been triggered for the parked check job's
silence since that evening and, on the day, for the classifier's real
failure, ninety seconds after it; its one receiver is enabled and reads
`controlls@phb1899.com` letter for letter; and no email from Azure Monitor
has been seen. A ticket is with Vitis. **The two acceptance tests are
unfinished**: the forced failure has not been run, and the check job is
parked on the command line only, so **every template deployment carries
`basCollectorCheckCron="0 0 1 1 *"` until they are finished** - one that
leaves it off un-parks the job. **Not done on the day:** the SharePoint
spec edits and relabelling (2.1, 2.3, 2.4, the owner's), and § 9 step 9,
parked by the owner until the following week - the shadow's five jobs and
five rules are still there and the feed still runs every hour.
`docs/PHASE-14.md` § 10 is the record and its *Still open* table the list;
`runbook.md` → *the classifier job fails within a minute*, *a rule fired in
Azure and no email arrived*, *Where Phase 13 stands (2026-12-11)*.

**The alert emails were never sent, because the address was unverified;
it is verified now and the forced failure's email arrived (2026-12-11,
evening).** Azure Monitor holds every notification to a new email address
until somebody there answers a verification email, within thirty minutes of
the action group being saved. The one for `controlls@phb1899.com` came with
the 10 December deployment and was found a day later, expired. The receiver
read `status: Enabled` the whole time; the field that says it,
`verificationStatus`, is returned only under API version
`2026-03-01-preview`, and read `VerificationPending`. So the morning's
conclusion - fired and lost on the way to the mailbox - was wrong, and the
ticket with Vitis asked for a trace of mail that was never sent. There is
no resend in the API (the portal has a **Resend** button, not tried): the
receiver was renamed `email-0` to `email-0b` by hand at 20:08:51 UTC, which
sent a second verification email, and it read `Verified` at 20:18:55. The
forced failure was then run as the runbook writes it: started 20:19:37,
`Failed` within half a minute, `PHB job failed -
<baseName>-bas-collector-check` fired and the action group executed at
20:23:13, and the email was in the mailbox with that time in its subject
and a complete body - name, severity, condition, resource, the description
with its runbook entry, the query and a link to its rows (the owner's
word). **What that is: one rule's email, once.** No silence email has been
seen; every notification of the parked job's silence rule so far fell
before the verification. **Still true: every template deployment carries
`basCollectorCheckCron="0 0 1 1 *"`** until the owner runs Deployment two on
purpose, which nothing now blocks. **New: the live receiver is `email-0b`
and the template's is `email-0`**; the next template deployment renames it
back, Azure documents verification as the address's across the tenant, and
that has not been observed - read `verificationStatus` after it. **A new
address in `alertContactEmails` needs a person in that mailbox when the
deployment finishes.** `docs/phase-13-verification.md` § 8; `runbook.md` →
*Symptom: an alert receiver reads `VerificationPending`*, *Symptom: a rule
fired in Azure and no email arrived* (step 1b), *Where Phase 13 stands
(2026-12-11)*.

Roadmap: `docs/06-roadmap.md`. Do not implement a later phase without being told to.

---

## Working rules

**Before implementing:** read the existing code, follow existing conventions, check
whether the functionality partly exists already.

**After implementing:** run tests, typecheck, lint, verify the build, and state what you
changed and what you verified. Distinguish what you observed from what you inferred.

**One branch per change. Nothing goes straight to `main`.** Branch from an
up-to-date `main`, commit, push, open a pull request, merge, delete the branch.
This applies to everyone, the platform owner included — nobody has a standing
personal branch. `DEVELOPER-SETUP.md` states this for the person; this is the
same rule for an agent working on their behalf.

Name the branch for what the change is:

| Prefix | For |
|---|---|
| `feat/` | new functionality |
| `fix/` | bug fixes |
| `refactor/` | restructuring without changing behaviour |
| `chore/` | tooling, dependencies, config, documentation |
| `release/` | release preparation |

Documentation is `chore/`. There is no `docs/` prefix.

**An agent finishes at the pull request, never at the merge (rule of
2026-11-02).** When the work on a branch is done: push it, open a pull request
against `main` with `gh pr create`, and end the report with the PR link. If the
branch is built on top of another branch that has not merged yet, open its PR
against *that* branch and say so in the PR description. **Never merge** — the
platform owner merges everything, in the order the report gives.

**`main` is protected by a repository ruleset** — pull request required, no
force-push, no deletion — and the ruleset is authoritative. Where this file and
the ruleset disagree, the ruleset wins and this file is what is out of date.

**The owner holds bypass rights, and they are for emergencies.** A broken
`main`, a revert that cannot wait. Not for routine work, not for a change that
seems too small to be worth a PR, and never on an agent's own judgment.

The trap is that **bypassing does not fail**. A direct push to `main` prints

```
remote: - Changes must be made through a pull request.
```

and then **succeeds**, which reads like a warning and is not — it is the
protection being overridden. On 2026-09-22 an agent pushed documentation to
`main` that way, having acted on a "commit straight to `main`" rule that
predated the ruleset. Nothing looked wrong at the time. If you see that line,
say so plainly instead of treating the exit code as permission.

**Use judgment without asking** on reversible, conventional, low-risk, internal choices.

**Stop and ask** before anything that could touch the existing change-order system,
sends more than one message per human action, weakens either send guard, adds a table
holding mailbox data, requires broader Microsoft permissions, adds long-term
infrastructure, or conflicts with this file.

**Every phase ships operational docs, and that includes module work.** For each new
failure mode: the symptom, the cause, the fix. Written during the phase, in
`runbook.md` — one runbook for the whole platform, organised by symptom rather than
by module, because whoever hits a symptom will not know which module owns it.

The reason is a deadline, not a preference: the current operator leaves in December
2026, and this platform must be operable by someone who has never seen it. A module
whose failure modes live only in its author's head fails that test no matter how
well it is written.

---

## Reference docs

**At the repo root, because they are what somebody reaches for first:**

| File | Contents | Who it is for |
|---|---|---|
| `README.md` | **The map.** What this is, every other document and when to read it, and the fifteen-minute local setup | Anyone, first |
| `ARCHITECTURE.md` | **How the pieces fit.** How a request flows, the code map, every job and its schedule, the change-order pipeline, every Entra app and what it may touch, how code reaches production, what nothing watches. Diagrams in Mermaid | Someone about to debug or extend it |
| `DEVELOPER-SETUP.md` | **Start here if you are a new developer.** Installs, databases, `.env.local`, seeds, first test run — and the things that bite before they bite | Someone about to write code |
| `PLATFORM-CONTEXT.md` | **Read before designing a module.** What the platform already provides, the four-part integration contract, and the seven decisions a module makes for itself | Someone about to design one |
| `HANDOVER.md` | **Start here if you are inheriting this.** What this is, what must not break, what will fail and when, what to do first | Whoever owns it after December 2026 |
| `WHY-ITS-BUILT-THIS-WAY.md` | **Read before changing something.** More than a hundred decisions, why each was made, and what breaks if you undo it. Section numbers have collided in merges; cite number and title | Anyone changing existing behaviour |
| `runbook.md` | Failure modes, recovery, what expires and when. Its first pages say how to use it, who can fix what, and what to do in the first ten minutes of a production problem | Anyone with a broken thing |
| `TODO.md` | Open work on Cost Intelligence, Knowledge Base, Freeze Protection, Wire Sheets and Admin → Usage, written by Karthik on 2026-12-03 | Whoever picks those modules up |

Setup instructions live in `DEVELOPER-SETUP.md` and the per-variable detail lives
in `runbook.md` → *Filling in `.env.local` on a new machine*. Do not restate
either anywhere else — point at them.

**Reference, in `docs/`:**

| File | Contents |
|---|---|
| `docs/01-vision-and-modules.md` | Product vision, module architecture, UI shape |
| `docs/02-existing-co-system.md` | **What already exists and must not break** |
| `docs/03-exchange-and-graph.md` | Exchange as source of truth, Graph rules and gotchas |
| `docs/04-auth-and-permissions.md` | Login rules, authorization contract, admin security |
| `docs/05-database-and-sources.md` | Schema ownership, migration vs seed, source of truth |
| `docs/06-roadmap.md` | Phases 1–14 |
| `docs/PHASE-1.md`, `docs/PHASE-4.md` to `docs/PHASE-13.md` | **The phase specifications as issued**, one file per phase (1 and 4 to 13; phases 2 and 3 never had one). History: what each phase was asked to do. What was actually built is in this file and the verification records |
| `docs/PHASE-14.md` | **The cutover checklist — the one list for cutover day.** Every item any document says must happen at, before or after the cloud engine takes over, with its source; first the cutover diff (the intake rule, the by-name refusal, the Bid Tracker write, the timezone stamps), then prompts, schedule, rollback, and where the documents disagree |
| `docs/07-conventions.md` | Code, API, errors, logging, secrets, environments |
| `docs/08-bas-and-niagara.md` | **BAS: why the module is shaped this way** — Niagara, oBIX, the roll horizon, headroom |
| `docs/09-bas-what-is-built.md` | BAS: what exists, and which of the two repos owns each piece |
| `docs/10-adding-a-module.md` | **Read before adding a module.** The five pieces, Cost Intelligence as the worked example, and the rule that a module row reaches production only by migration |
| `docs/11-analyze-voice.md` | **The canonical spec for every sentence Analyze shows a person** — answers, clarifying questions, no-data and error text. The team's voice guideline, verbatim, adopted 2026-10-13; the summariser and planner rules in `lib/modules/bas/analyze/planner.ts` implement it |
| `docs/KB-P0-P1.md` | **Knowledge Base: decisions, scope, the index schema, the phase plan** and the access still to request |
| `docs/12-ai-layer-inventory.md` | **Phase 12: what the change-order engine reads, writes and decides.** The input to every later part |
| `docs/14-adding-a-feature.md` | **Read before changing anything.** The path of one change from a branch to production: where code goes, schema and migrations, routes and guards, screens, audit, a new variable or secret, tests, the guard tests that will stop you, and the branch, pull request and merge rules |
| `docs/15-freeze-protection.md` | **Freeze Protection, the module:** what it does, its routes, tables, rules, imports, audit actions and tests |
| `docs/13-needs-review.md` | **The `_needs_review` folder, in plain language:** what a note is, why items land there, the routine for working one, and the 2026-10-21 flow fix. The reference the Needs Review tab is built against |
| `docs/needs-review-verification.md` | **The Needs Review tab's access, checked live:** the federated credential read from Entra, the folder grant proven as the app on 2026-11-30 (read 200, write 403, parent 404, with request ids), the parameter values, and what is left to check after the deployment |
| `docs/testing-blind-spots.md` | Claims the test suite can check only by reading source text: for each, why it cannot be provoked and what would turn it into a real test |
| `docs/BAS-B5.md`, `docs/B7_settings_and_hierarchy_plan.md`, `docs/B8_point_management_plan.md` | Building Automation plans as issued: the Analyze tab, Settings and the hierarchy, point management |
| `docs/bas-b5-verification.md` | The Analyze tab's verification record, results pasted verbatim |
| `docs/DESIGN-BRIEF.md` | The redesign brief as issued, plus what the build actually chose where the two differ |
| `docs/phase-1-verification.md` | Manual verification record |
| `docs/phase-8-verification.md` | What Exchange actually did for the email actions |
| `docs/phase-9-verification.md` | Grouping, conflicts, and the latency that decides Part B |
| `docs/phase-11-verification.md` | Evidence the platform has not disturbed the automation |
| `docs/phase-12-part-b-verification.md` | The file-access extraction: what was measured, and what is still unproven |
| `docs/bas-analyze-chats-verification.md` | **Analyze's saved chats and follow-up memory, 2026-12-07:** how Analyze worked before and what a question cost, the two tables, what a follow-up is given and the limits, the measured cost of a first question, a second and one at the limit, what the tests and the twenty-four mutations prove, and the by-hand steps after the merge |
| `docs/bas-plausibility-verification.md` | **The value-plausibility check against live data:** both dead sensors flagged, nothing else, the thresholds defended by the longest healthy runs, the cost measured, four mutations |
| `docs/phase-12-part-c-verification.md` | **Part C's record, 2026-10-28:** the bar, the five comparison runs including the four that failed and why, what eight-of-eight proves and does not, what was kept and deleted, and how to re-run |
| `docs/phase-12-part-d-verification.md` | **Part D's record, step by step:** D0's capture (20 laptop answers, three excluded with evidence); D1's harness and the first replay — every reproducible deterministic item equivalent, no FAIL, no STOP, no model call made; D2's bid leader — the scorer against the live master names, the first real call and the two things it found (the schema keywords the API refuses; a refusal on a toy prompt), the cache read back; D3's classification — the first replay on the real emails, 13 of 15 labels exact three of three, the injection fixture answered as a plain quote, and the internal-sender rule the owner decided the same day — a named divergence from the laptop, decided by code before the model, after which both unstable internal items come out the same way every run; D4's Q&A log — code keeps the record in the laptop's own shape, the model adds the writer's words, one prompt change after a consistent miss, the owner's two Q&A decisions built the same day; D5's match by body inference — 15 of 17 equivalent, every item the laptop declined declined by the container too, no STOP, no instability across three runs, the two gaps both closed COs the container was never offered; D6's plumbing — the archive sweep through the store held to the shipped script by a differential, the tracker-unreadable rule, the image with the scripts, the job spec |
| `docs/phase-12-part-e-plan.md` | **Part E, the plan, approved 2026-10-29:** a read-only reader identity with Read on the live tree, the state snapshot before each laptop run, both halves (the classifier as a scheduled shadow, the intake engine as a post-hoc replay with the Part C instrument), Phase 13's schedule without its alerts, the STOP file, the daily report, exit by path coverage with a floor of four counted weekdays (five until 2026-12-07, ten until 2026-11-30), the cost, what `PHASE-13.md` now gets wrong, the owner's eight decisions (§ 14), the floor amended on 2026-11-30 (§ 14a), § 8 amended on 2026-12-04 (§ 14b), the floor amended again on 2026-12-07 with a deadline for the other exit conditions and the plan for the paths the mail has not brought (§ 14c), and the dates counting the IT grant (§ 15, the forecast of 2026-10-29) |
| `docs/phase-12-part-e-equivalence.md` | **Part E: what counts as equivalent**, written 2026-09-22 before any comparison ran so the bar cannot be set to fit a disagreement; recovered and re-checked 2026-10-28 |
| `docs/phase-12-part-e-verification.md` | **Part E's record:** what E1–E6 built and where it is held, the one finding from the real engine on the way, then day one, the weeks, every disagreement, the path coverage table at close, what the window proves and does not |
| `docs/phase-13-verification.md` | **Phase 13 Parts B and C, the alerts:** what the rules are, the live log facts they rest on (`Completed`, `BackoffLimitExceeded`), the rendered queries run against the workspace, the collector check run for real, what has NOT been verified (no rule has fired), the decisions, where `PHASE-13.md` disagrees with the Part E plan, and § 7 - the read-back of 2026-12-08: what each rule would have done over the jobs' real history, the three jobs that had no rule, and the band it corrected |
| `docs/BAS Health Report Build Spec.md` | **Jim's spec for the BAS health report** (27 October 2026): the twenty questions with their sections, applies-to and points required, the persistence rules, the Not Applicable / Not Monitored rule and the template every report follows |
| `docs/bas-reports-tab-plan.md` | **The Reports tab plan:** the decisions from the clarifying round, the data model, the engine's twelve steps, the seven phases and what each is done when |
| `docs/bas-reports-phase-2-verification.md` | **Reports Phase 2's record:** the office and the lab runs verbatim, the bar item by item, the change-of-value coverage finding, what the tests prove with synthetic series, what the phase does not prove, and the deviations from the plan with their reasons |
