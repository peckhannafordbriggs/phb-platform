# Why the platform is built this way

*The decisions behind the design, why each one was made, and what breaks if you undo it.
Written August 2026, covering the platform, the Change Orders module through Phase 11, and
the BAS module through B4.*

`README.md` tells you how to run this. `runbook.md` tells you what to do when it
misbehaves. **This page is for when you want to change something** — because most of what
looks odd here is odd on purpose, and nearly every item below was decided after something
went wrong.

Read it before your first change. Not because the reasoning is sacred, but so you know
which rope you're pulling on.

It deliberately mirrors `08 WHY ITS BUILT THIS WAY.md` in the Change Order handoff set.
That document is about the automation; this one is about the platform. If you've read that
one, this format will be familiar.

---

# Part 1 — Platform-wide

## 1 · Two modules, two very different relationships to their data

The platform hosts two modules, and the single most important thing to understand before
changing anything is that they are **opposites** in one specific respect.

| | Change Orders | BAS |
|---|---|---|
| Source of truth | **Exchange.** Always | **This database.** Past ~42 hours, the only copy in existence |
| What we store | Nothing about the mailbox | Everything, permanently |
| If the platform dies | Outlook still works | Data is destroyed at the source, unrecoverably |
| Backups | Irrelevant | A correctness requirement |

A rule that is right for one is wrong for the other. When you read a decision below, check
which module it belongs to before generalizing it.

## 2 · Change Orders: the platform is never the only way to do the work

**The decision.** Outlook remains a fully functional path to `changeorder@phb1899.com`,
permanently. Nobody's mailbox permission is removed because the platform exists. No
feature is built that the platform is the sole route to.

**Why.** The change-order process runs daily and the business depends on it. A platform
that becomes load-bearing is a platform whose outage stops work — and this one was built by
an intern on a four-month clock with no confirmed maintainer afterward. With Outlook
intact, the worst case is "the platform was down for a week and the change orders went out
anyway."

**If you undo it.** You convert every platform bug from an inconvenience into a work
stoppage, on a system nobody may be maintaining.

**Watch for.** This is why the CO context panel was cut. The most attractive feature
proposed, and the only one with no Outlook equivalent — meaning people would have come to
depend on it. Deliberately not built.

## 3 · BAS: the platform *is* the only route, and that is not a mistake

**The decision.** BAS data is stored in the platform database permanently, and past the
roll horizon it is the only copy anywhere. No re-import, no vendor archive, no
station-side backup.

**Why this overrides the don't-duplicate rule.** The general rule is: before creating a
table, ask who the authoritative owner of that information is, and if it isn't the
platform, don't store it. For BAS the honest answer is that the JACE keeps roughly 42
hours and then **destroys its own history silently**. There is no upstream to defer to. The
choice isn't "store it or read it live" — it's "store it or lose it."

**Three consequences, none optional.**

- Backups are a correctness requirement, not hygiene. `Backup-BasDatabase.ps1` and
  `Test-BasRestore.ps1` (in `phb-bas`) are load-bearing.
- Anything reading BAS data for analysis connects as a role with **no write permission**.
- `--truncate-target`, or any manual `DELETE`, needs a verified backup first.

**And it is why the Azure database must never be stopped.** The container app can scale to
zero freely. A stopped database means the collector cannot write, and everything past ~42
hours is destroyed at the station while nothing is watching. Overnight is survivable. A
weekend is not, and that is now measured rather than estimated: 64.3 h, 64.5 h and 113.4 h
of real silence. This has already happened three times, costing 22.6, 22.8 and 71.7 hours
per point. There are two causes: a sleeping laptop, which is the whole of the August
pattern, and — new in September, and never written down before — a laptop away from the
building network, which collects nothing even awake and firing perfectly on cadence,
because the JACE is a private address and there is no VPN.

**If you undo it,** you need a different place for the data to live, not no place.

## 4 · Employees self-provision. Admins grant; they never create.

**The decision.** Anyone with a company account can sign in. First sign-in creates an
employee row with **zero grants** and sends them to profile completion. There is no
create-employee endpoint anywhere.

**Why.** The onboarding goal was "sign in → admin grants access → done" without an IT
ticket per person. Self-provisioning gets there with less: no directory sync, no user
picker, no `User.ReadBasic.All` permission. The admin screen then manages a list populated
by real usage rather than one someone has to keep in step with HR.

**Why it's safe.** A row with no grants sees an empty sidebar and can reach nothing. The
login gate has already rejected anyone outside the tenant, outside the allowed domains, or
holding a guest account.

**Watch for.** The admin list accumulates everyone who ever signed in out of curiosity.
That's why it defaults to filtering on "has at least one grant."

## 5 · Guest accounts are rejected explicitly

**The decision.** The login gate rejects any UPN containing `#EXT#`, on top of checking the
tenant ID and the email domain.

**Why.** B2B guests — vendors, consultants, anyone invited to a Teams channel or SharePoint
site — have real accounts *in your tenant*. A single-tenant app registration does not
exclude them. Without this check, a vendor invited to a SharePoint site can sign into your
internal platform.

## 6 · Grants are read from the database on every request

**The decision.** Module grants never appear in a session token or JWT claim. Every module
route loads them fresh. A cache of a few seconds is acceptable; longer is not.

**Why.** Access changes regularly. If grants are baked into a token at sign-in, revoking
access does nothing until that person signs out, which could be days. Revocation is the
security-relevant event, not granting.

**Supporting mechanism.** `employees.sessions_valid_after` is bumped on disable, and any
session issued before that timestamp is rejected — so disabling takes effect on the next
request, not the next login.

## 7 · A missing grant returns 404, not 403 — and nothing may leak around it

**The decision.** A request to a module route without the grant returns 404. Admin routes
are the exception and return 403, since admin isn't a module.

**Why.** 403 confirms the module exists. Someone probing `/api/modules/payroll/` shouldn't
learn whether a payroll module is being built.

**The subtlety BAS surfaced.** There is deliberately **no Next.js layout wrapping the BAS
tabs**. A layout renders *around* a page that calls `notFound()`, so an ungranted employee
would have seen the module heading and tab bar wrapped around a 404 — confirming the
module's existence to exactly the person it's hidden from. The 404 has to be the whole
response, not the middle of one.

**Watch for.** Both modules have a test that walks their route directory and fails any
handler missing the guard wrapper. Keep those.

## 8 · Migrations contain no email addresses

**The decision.** Schema and reference-data deletion live in migrations. Employee rows and
admin flags live in the seed, driven by `BOOTSTRAP_ADMIN_EMAIL`. One person's profile lives
in the admin screen.

**Why.** A migration with an address in it runs on every future database. A rebuild in 2028
would resurrect a bootstrap admin list that had changed, or remap a specific person who may
no longer exist.

**How it was found.** One migration hardcoded four addresses, and a grep found the same
pattern in two others. All three were removed while a local reset was still cheap — Prisma
checksums a migration once applied, so editing one later forces a database reset.

**Watch for.** The seed creates missing rows and leaves existing ones alone, with one
exception: if there are zero active admins anywhere, it restores the flag. That's the
lockout the list exists for. An earlier version set `isPlatformAdmin: true`
unconditionally, which meant every deploy silently re-promoted anyone demoted through the
UI.

---

# Part 2 — Change Orders

## 9 · Exchange is the source of truth. There is no message index.

**The decision.** Every read goes live to Graph. No table stores messages, folders, delta
tokens, or subscriptions. Bodies and attachment content are never persisted. The only
mailbox-adjacent table is `draft_locks` — an id, a holder, an expiry.

**Why.** A local copy of a mailbox is a second mailbox, and two mailboxes disagree. The
automation moves messages several times a day, so anything cached is stale within minutes.
Worse, a stale message list during a review means acting on a draft that's already gone.

**The test.** If the mail module's tables can't be dropped and rebuilt from Graph with no
loss, a second mailbox has been built by accident. (Note this test does **not** apply to
`bas_*` — see #3.)

**The one exception.** Folders are cached in memory for 30 seconds. A cold walk is 11 Graph
requests and ~1.3 seconds, and a stale folder list is cosmetic. Message lists are
explicitly not cached, and a test asserts four message reads make four requests.

## 10 · App-only auth, fenced to one mailbox

**The decision.** One Entra app registration holds Graph `Mail.ReadWrite` and `Mail.Send`
as **application** permissions, scoped by an Exchange ApplicationAccessPolicy to a
mail-enabled group containing only `changeorder@phb1899.com`.

**Why app-only.** Delegated auth needs every employee granted mailbox permission
individually — recreating the per-person setup the platform exists to eliminate. And a
scheduled job needs a token when nobody is signed in.

**Why the fence is not optional.** Application-level `Mail.ReadWrite` reaches **every
mailbox in the tenant** by default. That's how Microsoft grants it. The access policy is
the only thing making this app safe, and it was verified empirically: `Granted` for
`changeorder@`, `Denied` for another user's mailbox.

**What it costs.** Exchange records the *application* as sender, not the person. The
platform's `mail.sent` audit row is therefore the only record of who sent a message. Treat
it as a deliverable, not as logging.

**Watch for.** The credential has no SharePoint access at all — 403 on everything,
re-verified live on 2026-10-21 (token roles `Mail.ReadWrite`, `Mail.Send`; the
AISandbox site and a site search both 403). Correct, and it stays that way: when
the platform needed SharePoint (§ 69) it got a **separate** registration with a
folder-level grant, not a new consent on this one. Never widen this app.

## 11 · Nothing is ever sent automatically

**The decision.** Every outbound message is created as an unsent draft and sent by a human
who has read it. `sendMail` appears nowhere. No bulk send, no send-all, no multi-select
send, no "send and next", no scheduled send. Reply, forward and compose all create a draft
first and send from it — so even a message a human writes from scratch exists as a
reviewable draft before it goes.

**Why.** Inherited directly from the automation, where it's decision #1, and the reasoning
transfers exactly: the failure mode of every upstream bug becomes "a draft sat there and
nobody sent it," which is visible and harmless. The alternative — mail to a vendor with the
wrong scope — cannot be recalled.

**If you undo it.** You trade a fully reversible failure for an unrecoverable one, on a
system whose characteristic bug is silently wrong data. If the goal is less clicking, make
review faster; don't remove the human.

**Watch for.** Phase 8 was where this was most tempting — a mail client naturally wants a
multi-select toolbar. Conversation grouping is display-only for the same reason: the moment
a thread can be acted on as a unit, one action can send several messages.

## 12 · Two send guards, enforced in the service

**The decision.** `PHB_ALLOW_SEND` must be `true` or a send throws, before any network
call. Outside production, writes are permitted only on messages whose subject begins with
`ZZTEST`. Both live inside the mail service, not in route handlers.

**Why in the service.** A guard in a route handler protects that route. A guard in the
service protects every call site, including ones written later by someone who didn't read
this document.

**Why the subject comes from Exchange.** An earlier design took it from the caller, meaning
a caller passing `"ZZTEST"` as an argument opened the fence. `assertWritable` now fetches
the subject from Exchange and tests that.

**Why "begins with" and not "contains".** Otherwise a vendor could name a real message so
the platform would write to it.

**The one exception, documented.** Compose has no existing message, so its subject comes
from the caller. It's fenced before the create and re-fenced from Exchange after. That's
why "New message" asks for a subject before opening the editor.

**Watch for.** `isZzTestSubject` strips leading `RE:` / `FW:` / `FWD:` before testing,
because `createReply` names its draft `RE: <original>` and every derived draft would
otherwise be uneditable in development. `RE: [CCHMC RFI 229] …` is still refused.

**And a naming trap.** The Bid Tracker's own test rows use `ZZ`, not `ZZTEST` —
`ZZ FLOW1 | PR-04`, `ZZ Test Owner | PR-77`. A `ZZTEST` sweep of that workbook returns
nothing and looks clean. Two conventions are live and they are not the same string.

## 13 · Send the existing draft; never `sendMail`

**The decision.** `POST /messages/{id}/send` on the draft that already exists.

**Why.** `sendMail` with a copied body loses three things the automation depends on: the
attachments Power Automate attached, the `[CCHMC RFI 229]`-style subject tag that
downstream filing reads, and conversation threading. Intake 6 matches vendor replies by
conversation ID — a broken thread means a message that never gets filed, with no error
anywhere.

**Same reasoning for replies.** Use `createReply` / `createReplyAll` / `createForward`
rather than concatenating the original body. Graph sets `In-Reply-To` and `References`
correctly; string assembly doesn't.

## 14 · `Prefer: IdType="ImmutableId"` on every request, set once in the client

**The decision.** A default header on the Graph client, not something call sites add.

**Why.** By default a message ID changes when the message moves folders, and Power
Automate moves messages constantly. A stale ID returns 400, not 404 — it reads as a
malformed request rather than a moved message.

**Watch for.** `$search` ignores the header and returns standard IDs anyway. Part of why
search now uses `$filter` — see #17.

## 15 · The body editor splices text into raw bytes

**The decision.** Draft editing shows a sandboxed preview beside labelled text fields. Each
field maps to a text node's exact byte range in the original HTML, and saving splices the
changed text back at those offsets. Everything outside an edited run is byte-identical by
construction, not by careful re-serialization.

**Why.** The obvious approach — sanitize, edit that, save it back — was measured against
six real automation messages. Body loss 59–83%. Style attributes surviving 0 of 12–28. The
`<style>` block 0 of 6. Concretely: a change-order table keeps its borders but loses the
grey header row, loses Calibri 11pt in every cell, and loses `border-collapse`. The vendor
receives a visibly cheaper email, permanently, after the first save.

**Why not a WYSIWYG editor on raw HTML.** That means vendor-controlled HTML executing in
our origin. Not a tradeoff — an XSS hole next to a send button.

**What it costs.** You can edit text, not structure. There's an "add a paragraph at the
end" affordance and an "edit HTML source" escape hatch that replaces the whole body and
says so.

**Watch for.** The gate before this shipped: parse a real body, splice zero edits, assert
byte-identical output. Nine real bodies, 45 checks. If you change the splice, run it again
— it's the only thing that proves the claim.

## 16 · The CSS allowlist works by omission

**The decision.** `style` attributes are allowed one declaration at a time against a fixed
property list. `<style>` elements are discarded with their contents; `class` and `id` are
stripped.

**Why allow CSS at all.** These bodies keep all their formatting in `style` attributes and
nowhere else. A pane labelled "how the recipient sees it," next to a send button, has to
show what the recipient gets.

**Why omission rather than filtering.** Nothing on the list can name a URL —
`background-image`, the `background` shorthand, `cursor`, `content`, `list-style-image`,
`filter` are absent. So CSS cannot become the read receipt that blocking remote images
exists to prevent. `url(` and `expression(` are unspellable rather than filtered. Nothing
can position, either.

**If you extend the list**, ask whether the property can reference a URL or move an
element. If either, don't. The second layer — sandboxed iframe, `default-src 'none'`,
`script-src 'none'`, no-referrer — stays unchanged.

## 17 · Search is subject-only, by `$filter`

**The decision.** `$filter=contains(subject,'…')`, scoped to the current folder, collected
to a cap and sorted newest-first in our process.

**Why not `$search`.** It ignores `Prefer: IdType="ImmutableId"` and returns standard
folder-scoped IDs, which break the moment a flow moves the message. A stale ID is a
correctness bug; full-text search is a convenience.

**What it costs.** Subject only. Judged acceptable because people hunting a change order
know the project tag — that's what `[CCHMC RFI 229]` is for.

**A correction worth recording.** This was approved partly on the belief that `$filter`
would restore date ordering. It doesn't — Exchange refuses `$filter` with `$orderby`,
returning `InefficientFilter`. Sorting happens in our process. The immutable IDs were
always the real reason.

## 18 · Grouping collects the whole folder; grouping is display-only

**The decision.** With grouping on, the service collects the folder to a cap (500 messages,
5 requests) and groups the complete set. No cursor. Grouping off restores paged reads.

**Why not group page by page.** A group header makes a factual claim — "4 messages, newest
08-25". If messages 5 through 9 are on the next page, that header is *wrong*, not merely
incomplete. A truncated list shows less than there is; a truncated group shows a false
number.

**Why it can't be labelled instead.** Graph gives no conversation message count on a
message summary, so there's no way to know which groups are partial. You'd mark every
group "may be incomplete" until people ignore the label, or mark none and lie silently.

**Why the cap is safe.** The grouped read keeps `$orderby=receivedDateTime desc`, so
truncation drops the *oldest* messages, never the newest.

**Watch for.** Subject is not a usable grouping key. `CCHMC Bulletin 12` holds two
conversations with byte-identical subjects — two vendors answering the same scope request.
Subject grouping would have merged 11 messages into one thread with a false count.

## 19 · Polling at 20 seconds. Webhooks evaluated and declined.

**The decision.** The message list polls every 20 seconds while the tab is focused. Graph
change notifications are not used.

**Why.** Measured: a platform write appeared in the folder listing on the first 250 ms
poll, every time. Exchange isn't the slow part — the interval was the entire user-visible
delay. Changing one number captured nearly all the benefit.

**What webhooks would have cost.** A public HTTPS validation endpoint, a subscription
lifecycle, a renewal job (~3-day expiry), dropped-notification reconciliation, and polling
retained anyway as the floor since delivery is best-effort.

**Budget.** 180 requests per hour per focused tab against roughly 10,000 per 10 minutes.
About 0.3%.

**What would reopen it.** Not user count. A background job that must react to inbound mail
with no human present. Or a sync direction that proves to take minutes — four of six were
never measured, since they need a person acting in Outlook.

**Watch for a coupling nobody would guess.** Tripling the poll rate triples how often the
workspace re-renders. The editor used to reset itself on every parent render, so a faster
interval would have tripled a data-loss bug. Fixed — the callbacks ref in
`draft-editor.tsx` is what makes 20 seconds safe.

## 20 · Delete moves to Deleted Items explicitly

**The decision.** `deleteMessage` issues a move to `deleteditems` rather than a Graph
`DELETE`.

**Why.** `DELETE` does not put the message in Deleted Items. On this mailbox it goes to
Recoverable Items \ Deletions — the dumpster — while Deleted Items never sees it. Nothing
is destroyed, but recovery needs Outlook's "Recover Deleted Items from Server" dialog and
is bounded by the retention window.

The confirmation dialog promises Deleted Items. Softening the promise to match the code
would make a reversible action feel irreversible in a mailbox a daily process depends on.
So the code changed instead.

**And `permanentDelete` appears nowhere.** No legitimate need, and it destroys the audit
trail. A test fails if it appears.

## 21 · The service is the only thing that talks to Graph

**The decision.** `lib/modules/change-orders/mail/service.ts` is the sole path. Route
handlers and components get platform types — no `@odata` fields, no `changeKey`, no Graph
pagination URLs. Failures arrive as a typed `MailError` with a `kind`.

**Why.** Every rule above — the send gate, the ZZTEST fence, immutable IDs, the mailbox not
being overridable by a caller — lives in one place because it has to be enforced once
rather than remembered at every call site.

**Watch for.** The write-method allowlist test. It began as "no write methods exist" in
Phase 4, and Phase 6 converted it to an allowlist rather than deleting it. The value was
never the empty list — it's that adding a new way to change the mailbox requires naming it
in a test first.

---

# Part 3 — BAS

Fuller detail in `docs/09baswhatisbuilt.md` and `docs/08-bas-and-niagara.md`. What follows
is the reasoning most likely to be undone by someone who doesn't know why.

## 22 · Two repositories, and the database is the only seam

**The decision.** `phb-platform` owns the `bas_*` schema, the module, its screens and the
verification tooling. `phb-bas` owns the Python collector, the Grafana dashboards, the MCP
server, and the backup and restore scripts.

**Why.** The collector knows Niagara and nothing about the platform. The platform knows the
schema and nothing about Niagara. Neither can break the other except through the database,
which is what makes them separately deployable.

**What it costs, and this matters when reading any BAS document.** Neither repository's
tests can exercise the other. `npm test` here covers the schema, the module and the
tooling, and reaches none of the collector, the dashboards, the MCP server or the backups.
So roughly half of what's written about BAS will never be caught drifting by a green suite
here. Know which side a claim belongs to before going looking for it.

## 23 · Point identity is a surrogate key, never a name

**The decision.** A point's identity is a database key. A point renamed in Niagara becomes
a **new row** rather than silently reinterpreting years of history.

**Why.** The alternative attaches history to a string an integrator can change at will. The
Change Order automation has the same scar from the other direction — `co_key` derived
independently in two places eventually disagreed, and one change order existed twice with
neither copy complete.

**Related, and equally deliberate.** History names are stored **exactly as Niagara returns
them**, `$`-hex escapes included, because that string goes into the oBIX URL verbatim.
"Tidying" it breaks the fetch.

## 24 · Every timestamp is UTC

**The decision.** Storage is UTC throughout. Local time is display only.

**Why.** There is no way to unwind a DST bug afterwards. An hour that exists twice, or not
at all, silently corrupts a year of trend data and you cannot tell which readings were
affected.

**It also cross-checks.** The 24 August sensor fault appeared at 13:05 UTC in our data and
09:05 EDT in Workbench — which confirmed both the fault and our timestamp handling at once.

## 25 · `bas_readings` carries no names, units or equipment

**The decision.** The readings table holds a point reference, a timestamp and a value.
Nothing denormalized.

**Why.** Denormalizing multiplies storage roughly 5× and turns a rename into a
billion-row rewrite. At 15-minute collection across a real building, that's the difference
between a schema that scales and one that doesn't.

## 26 · `roll_horizon_s` is maintained by a trigger, not a generated column

**The decision.** A trigger keeps it correct. It is deliberately not
`GENERATED ALWAYS AS`.

**Why — this one is a Prisma trap, not a data-modelling choice.** Prisma reads
`GENERATED ALWAYS AS` as a default it can't express, and proposes an `ALTER … DROP DEFAULT`
that PostgreSQL rejects on a generated column. That permanently blocks **every later
migration**. Prisma ignores triggers, so a trigger keeps the value correct and the schema
diff empty.

**What follows.** `schema.prisma` is not the whole schema. The trigger, 13 CHECK
constraints and the six views live in migration SQL. Prisma models columns and indexes; it
ignores constraints and triggers. Don't assume the Prisma file is authoritative.

## 27 · The `bas_v_` prefix is load-bearing

**The decision.** Every view is prefixed `bas_v_`.

**Why.** `bas_v_data_dictionary` selects objects matching `bas\_%`. An unprefixed view is
invisible to it, and therefore invisible to anything reading the dictionary to understand
the schema — including the AI, when B5 ships.

**Same class of bug as the four sentinel filenames in the automation.** A name is a
contract; breaking it fails silently.

## 28 · Unknown never renders green

**The decision.** *Points at risk* counts both `data_lost` — records the station overwrote
before we collected them, gone permanently — and `roll_horizon_unknown`, meaning capacity
hasn't been filled in from Workbench so we cannot tell.

**Why.** "We don't know whether this point is losing data" is not a passing state. Rendering
it green means a dashboard that says everything is fine while data is being destroyed.

**By contrast**, *unclassified points* is amber by design: a point with no role is invisible
to role-based questions, which is a backlog item rather than a fault. The distinction is
deliberate — one is "we might be losing data," the other is "this is less useful than it
could be."

## 29 · Distinct values, not standard deviation

**The decision.** Sensor liveness is judged by distinct-value count.

**Why.** A standard-deviation threshold is unit-dependent and untunable across buildings —
it missed a sensor frozen at 64.5 with σ = 0.08. Distinct-value count is unit-independent
and doesn't need a per-building threshold nobody will maintain.

**Same instinct elsewhere.** Fault rules are value-based because `bas_readings.status` is
always NULL — Niagara doesn't send status with history records over oBIX, and the
`#RecordDef` declares only timestamp and value. **NULL means "not supplied", never "no
fault."** A rule saying −40 °F is not a room temperature also works on Johnson Controls and
Siemens.

## 30 · The chart breaks across gaps, three ways

**The decision.** Where data is missing: an inserted null with `connectNulls={false}`, a
shaded band, and a written list of gaps beneath the chart.

**Why three.** A line drawn straight through a hole asserts readings that never existed —
and in this system, were destroyed. But a break alone reads as a rendering artifact, so
someone dismisses it. Three mechanisms make the gap unmistakably a fact about the data.

**This is the irreplaceability rule showing up in the UI.** A gap recorded is a gap
analysis can account for. The 64.3-hour outage of 21–24 August is visible for exactly this
reason.

## 31 · Three accounts, and the Postgres grants are table-by-table

**The decision.** `bas_collector` in Niagara can read histories and cannot write to the
station at all. `bas_collector` in Postgres can read and write `bas_*` only, and is refused
on `employees` and `audit_events`. `bas_readonly_platform` has SELECT on `bas_*` only, and
is what Grafana and the MCP server use.

**Why table-by-table rather than `ALTER DEFAULT PRIVILEGES`.** Default privileges can't be
filtered by name, so they'd grant access to whatever table Prisma creates next — including
`employees`. The cost is that a new `bas_*` table is invisible until granted, which fails
loudly rather than silently. That's the right direction for this trade.

**Amended 2026-11-19, for sequences only (§ 90).** Tables are still granted by name. Sequences
the administrator creates are now granted to `bas_collector` by default, because a withheld
sequence grant stopped every collector pass for thirteen days and a sequence grant reaches no row.

**Every refusal was tested, not assumed.** A grant that lets the right thing through proves
nothing on its own.

## 32 · Verification is by content, not row counts

**The decision.** `bas-checksum.ts` and `npm run bas:verify` compare content.

**Why.** The import once reported "12/12 tables reconciled, 3,481 rows" and was wrong:
every timestamp had lost its microseconds and a JSON array had become an object. Counts
confirm a row exists, not that it is the same row.

**Keep this in mind for any future migration or restore.** A row count is the easiest
reassurance to produce and the least informative.

## 33 · Synthetic data is left unclassified on purpose

**The decision.** `Temp1`–`Temp3` are History Emulator output and nobody knows what they
represent, so they carry no role.

**Why.** Inventing a role would make the AI answer confidently about something untrue. An
unclassified point is visibly incomplete; a wrongly classified one is invisibly wrong.

**Worth knowing.** The lab station is not PH+B's asset — its licence belongs to Building
Controls & Solutions under a Columbus Temperature Controls project.

---

# Part 4 — The pattern across both modules

## 34 · The recurring defect

The Change Order handoff set names its own defect class: *a rule updated in one place and
not in the other place that restates it.*

This codebase has two, and both are worth stating plainly.

### Documentation was wrong about Graph, repeatedly, and only the live mailbox found it

| What the docs said | What Exchange does |
|---|---|
| `wellKnownName` identifies folders | Beta-only; asking v1.0 fails the entire request |
| The folder tree is one level deep | `Projects` is a child of Inbox — project folders at depth 2, contents at depth 3 |
| Graph pages mail with `$skiptoken` | It uses `$skip`; dropping `$orderby` on an offset page corrupts paging silently |
| Subject tags are `[CO: Owner\|Bulletin]` | `[CCHMC RFI 229]`, `[CCHMC Bulletin 12]`, or no tag. `[CO:` appears nowhere |
| A literal U+00A0 round-trips | Exchange rewrites it as `&nbsp;` |
| A table cell is `<td>value</td>` | Outlook writes pasted cells as `<td><p>value</p></td>` |
| `DELETE` moves to Deleted Items | It goes to Recoverable Items |
| `$search` honours immutable IDs | It ignores the header and returns standard IDs |

The pagination one is the sharpest: the fixtures *invented* `$skiptoken` continuation
links, so the tests agreed with the bug and every listing silently stopped at one page.

**What follows.** Fixtures are right for hostile-HTML tests and error mapping. Anything
about an external system's actual behaviour needs the real thing. When a spec and the
system disagree, the system is right and the spec gets corrected.

### A green test suite covers less than it looks like it does

Two bugs were found by a person clicking, not by any test: the folder tree rendered fully
collapsed (identical in appearance to a truncated tree), and the editor wiped itself every
60 seconds because an inline arrow function sat in an effect's dependency array.

And structurally, `npm test` here cannot reach the BAS collector, the dashboards, the MCP
server or the backups at all — they're in `phb-bas`. Nor can it reach the JACE, the
network, the Postgres grants, or anything that is a fact about a building rather than a
file.

**Click through what you build, and know what your suite can't see.**

## 35 · What is deliberately not built

Listing these so nobody assumes they were forgotten.

**Change Orders** — the CO context panel (a draft alongside its `co_key`, run report and
Q&A log: the most attractive feature proposed, and the only one with no Outlook fallback).
Graph webhooks, declined with a measurement. A message index. Mailbox-wide conversation
grouping — a thread genuinely spans folders, and going mailbox-wide needs a
`conversationId eq` query per thread plus a decision about Deleted Items, which Graph
returns and Outlook hides.

**BAS** — B5, plain-English questions over the data: built as the Analyze tab
(§ 52); its API key reaches production from Key Vault by reference as of 2026-10-01
and its database URL as of 2026-10-13, and the deployed tab answers.
Point classification tooling, deferred because the right shape
depends on how a given integrator named things and most fault rules need `equipment_id`,
which nothing currently sets. Production deployment, once blocked on Azure, is done:
the data is in the Azure database and the collector writes there (`runbook.md` →
*Moving the BAS data to the Azure database*). Multiple buildings —
the schema and filters already support it; the lab station caps around two or three
buildings, beyond which a Niagara Supervisor is a purchase nobody has owned.

**Platform** — roles (there is `is_platform_admin` and there are module grants, nothing
else), per-module admins (schema room left, not implemented), group-based grants mapped to
Entra security groups (worth revisiting past ~50 employees).

## 37 · A module administrator is not a platform administrator

**The decision.** `module_grants.is_module_admin` — a boolean on the grant row — carries
administrative rights over exactly one module. For `bas` that is the Settings tab, which
decides what gets collected. Checked by `requireModuleAdmin(key)`, which denies with
**404**, not 403.

**Why it exists.** Viewing building data and changing what gets collected are different
privileges. A misconfigured station stops collection silently, and silent is the failure
mode this project keeps paying for. Before B7.2 the only way to express "may change BAS
settings" was `is_platform_admin`, which also means "may disable employees" — so adding a
building would have required trusting someone with the employee directory.

**What it reverses.** `docs/04-auth-and-permissions.md` listed per-module admins under
*Deferred — do not build*. That line is struck through rather than deleted, so the
reversal is visible to whoever reads it next.

**Why a column and not a table.** Revoking someone's module access deletes the grant row,
which takes their admin rights with it in the same statement. A `module_admins` table
would let a revoked employee keep an orphaned admin row that nothing would notice — and
nothing checks for that, because nothing would think to.

**Why 404 and not 403.** 403 answers "is there a settings screen?" with yes. The whole
point of the separate right is that this surface is not for everyone, so someone probing
for it should not learn it is there. Same reasoning as a missing module grant, and the
same status.

**Why a platform admin gets nothing implicitly.** `requireModuleAccess` has never had an
`isPlatformAdmin` branch — a platform admin already gets 404 on `/bas` itself without a
grant. Making the admin surface the one exception would mean the audit row *"granted BAS
admin to Jake"* no longer describes everyone who can add a building.

**What breaks if you undo it.** Either building administration goes back to requiring the
platform admin flag — which puts the employee directory in the hands of whoever adds a
building — or the check moves into the routes, where forgetting it is possible again.

### 37.1 · Only for a module that has settings, and the declaration lives in code

**What the genericity cost.** The column knows no module keys — "Change Orders gets the
same capability by ticking a box" — so the admin screen offered *"Can change settings for
Change Orders"*, a permission whose only effect would have been to reach a page that does
not exist. Change Orders is configured in Exchange and in the flows; the platform has
nothing to offer a module admin of it.

**The declaration is `lib/module-settings.ts`, not a column on `modules`.** Whether a
settings page exists is a fact about the repository, and PLATFORM-CONTEXT's own test —
*who is the authoritative owner of this information?* — answers "the code". A boolean in
Postgres is a claim about a file that stays true after someone deletes the file, and it
would need a migration **and a re-seed** to become true: the production seed has run once,
by hand, so the column would read `false` in production and nowhere else until somebody
remembered. A code table ships in the same image as the page it describes.

**An href, not a boolean,** because a boolean cannot be checked against anything.
`tests/module-settings-surface.test.ts` walks `app/` and asserts every declared route
resolves to a real page, which is what stops the table going stale — the check the column
could never have.

**A `Map`, not an object literal, because the lookup carries a permission.**
`lookup[key]` finds inherited members of `Object.prototype`, so a module keyed
`constructor`, `toString` or `valueOf` would have come back truthy and been handed the
settings permission — a guard failing in the one direction it must not. `modules.key` is a
free-text primary key, so those are writable keys rather than theoretical ones; no such
module exists, which is the argument for closing it now rather than after one does.
`Map.get` has no prototype chain to fall through, so the hole is structurally absent
instead of guarded against — an `Object.hasOwn` check would do as well here and would have
to be remembered at the next call site. Caught in review by Codex, not by me, and pinned by
tests that fail against the old lookup.

**The refusal is in the service, not only the component.** `setModuleAdmin` is the single
writer of the column; `bulkGrants` never touches it. Hiding the checkbox alone would leave
the API accepting the request and writing `grant.admin_added` to the audit log for a
permission that grants nothing — a false record, in the one place an admin looks to find
out why somebody has something. It is a hard error rather than a silent no-op: an API that
discards a request it understood makes the checkbox spring back with nothing to explain it.

**422, not 403,** and not 404 like the module surfaces themselves. 403 would say the admin
lacks the standing, and they do not — no admin can make the state exist. The admin API's
own existence is not a secret (that is why it answers 403 rather than 404 to a non-admin),
so there is nothing here to conceal; the combination of values is simply invalid.

**One direction only.** Clearing the flag always succeeds. The local development database
had a `change-orders` row with `is_module_admin = true` when this was written — reachable
by clicking the box the fix removes — and hiding a live permission without leaving a way
to clear it is how it becomes permanent. Where the flag is set on a module with no
settings surface the checkbox still renders, marked, so it can be turned off.

**What breaks if you undo it.** The admin screen goes back to advertising a permission
that leads nowhere, and an audit trail records grants of it. If you undo only the service
half and keep the hidden checkbox, it is worse than before: the permission stays grantable
by API with no UI that shows it was granted.

## 38 · Decorative colour and semantic colour are disjoint sets

**The decision.** Teal, orange and maroon mean ok / warn / bad. A card tinted for
rhythm rather than for state may therefore only use cyan, purple or pink. The two
sets share no member, and `.card--tinted` in `app/globals.css` enforces which
side of the line a fill is on.

**Why.** A dashboard needs some colour for identity or it reads as a spreadsheet.
But a tile filled red for visual interest, sitting beside a tile filled maroon
because something is broken, teaches the reader that colour means nothing here —
and then the maroon one stops working. Keeping the palettes disjoint is what lets
a coloured card be decorative *and* a coloured tile be a fact, on the same
screen, without either weakening the other.

**Watch for.** `--danger` is deliberately maroon rather than red, which is what
frees red for decoration. Anyone "fixing" that to the more obvious red collapses
the two sets in one edit. The module accent is also outside the semantic set:
BAS's cyan says *you are in Building Automation* and appears on the header
diamond, the active tab and the trend line, but never on a tile — that is what
stops a healthy teal tile reading as merely module-coloured.

**If you undo it.** Nothing breaks visibly. The screen just stops being able to
say anything with colour, and the failure is that nobody notices.

## 39 · The Change Orders reading pane stays quiet while its chrome went soft

**The decision.** The soft language — larger radius, tinted shadow, rows as
rounded cards — applies to the module's own furniture: panes, folder rows,
message rows, controls. It stops at the message body. No card around a vendor's
email, no elevation competing with it.

**Why.** The test is **competing content, not which route it is**. A dashboard
has none of its own, so cards and elevation give it presence. The reading pane
renders a vendor's actual email HTML, with the vendor's own colours, tables and
signature block. Framing that in a lifted card puts the platform's styling in
argument with the sender's, and the sender's is the thing being read.

**What it costs.** The module is not uniformly styled, and that looks like an
oversight to anyone who has not read this. It is the opposite: the seam runs
between the frame and the letter.

**Watch for.** `app/globals.css` originally recorded this as "BAS AND HOME,
deliberately — and not the mail screens". That was narrowed rather than
reversed when the chrome went soft, because the test still holds and it was
always about one pane. A comment claiming the mail screens are excluded would
now be false, so it does not say that any more.

## 40 · The `Bid Tracker.xlsx` write was removed, and what justified it

**The decision.** `run_workflow.py` contained `seed_response_bid_tracker()`,
which loaded `Bid Tracker.xlsx` with openpyxl, appended a row, re-set the
`COTracker` table ref and saved the workbook back. It was removed in Phase 12
Part B — the one deliberate logic change in a part whose whole rule was that
nothing but file access changes.

**Why.** Power Automate binds to that workbook's Excel `ListObject`. Rewriting
the file with a library regenerates the internal table IDs; the file still looks
correct and the flow silently stops resolving the table. `docs/02` had already
recorded that as something which happened in production.

**The evidence, because "it might break" would not have been enough.** It had
run for real — `.BidTracker_pre_seed_backup.xlsx`, a filename only that code
ever wrote, is in the response engine's archive. And the failure it produces has
an artifact on disk beside the live workbook:
`.Bid Tracker.broken_table_uid_2026-07-31_1003.xlsx`, preserved next to a backup
taken the same minute. That the seeding caused that particular break is
inference; that it is the break the seeding produces is not.

**What kept it quiet was luck, not design.** Both candidate paths had stopped
resolving, so every call returned "skipped, not reachable" — and the maintainer
knowledge base was telling new operators to set `CO_BID_TRACKER_PATH`, which is
the one variable that would have armed it. Verified afterwards in six places
that it is set nowhere.

**Watch for.** Do not "fix" this by routing the write through the Part B
FileStore. That satisfies the letter of *the tracker is unreachable through the
interface* and none of its intent: the harm is the workbook rewrite, not the
plumbing that reaches it. `tests/test_no_bid_tracker_write.py` in `phb-co-engine`
fails on a path to that workbook, a `BID_TRACKER`-shaped identifier, a read of
that env var, or any workbook write to an unapproved destination. Run against
the pre-removal engine it reports eleven violations, so it is known to have
teeth.

## 41 · Arrow keys move the cursor; they do not open the message

**The decision.** In the Change Orders list, arrows and `j`/`k` move a cursor,
and `Enter` opens. Moving does not fetch.

**Why.** Opening a message is a Graph round trip. Bound to arrow keys, a held
key is one request per row against a live mailbox — and the throttle budget is
shared with the automation that actually matters. So the cursor is free and the
fetch is deliberate, which is the same separation Outlook has between its
reading cursor and its reading pane.

**What follows.** Selection and the cursor are two different states and are drawn
differently: selection is a surface plus the accent rule, the cursor is a ring.
They are usually the same row, and they have to stay legible when they are not.

**Watch for.** A roving `tabIndex` keeps exactly one row in the tab order. Without
it `Tab` walks through every row in the folder before reaching the reading pane,
which is worse than no keyboard support at all.

## 42 · The run lock was routed through the interface, not fixed

**The decision.** Phase 12 Part B put the engine's `.run_workflow.lock` through
the same `FileStore` as every other file — `create_exclusive`, `truncate_write`,
`remove` — and changed none of its behaviour.

**Why.** It is not a mutex and was never one. One of its three outcomes is
literally *proceeding unlocked*: any failure to manage the lock file logs a
warning and continues, deliberately, so lock infrastructure can never wedge a
pipeline the business runs on. And it coordinates one machine only — the
engine's own comment says so, because an `O_EXCL` create on a OneDrive-synced
folder says nothing about what another machine is doing.

**Why not fix it in Part B.** Part B's guarantee is that the extraction changed
no behaviour, and that guarantee is what the differential test could prove.
Rewriting the lock in the same commit would have made "the output is identical"
untestable — and the lock is not what protects Phase 12 anyway. **Isolation is:**
the container points only at a copy, so it can never contend for the live lock.

**Watch for.** Whether the mechanism should change at all is a Phase 14
question, decided at cutover with the live path in view. Until then, do not
describe this lock as mutual exclusion in any document — including a Part C
write-up that would find it convenient to.

## 43 · A station awaiting its login is amber, and the collector writes nothing for it

**Decision.** A direct station registered in Settings with no login stored, that has
*never* had a successful collection run, is a distinct state — *awaiting a login* —
counted separately from failures, rendered amber, and given **no** failed ingest run
by the collector. A station with no login that *has* collected before is a fault: red,
and a failed run against its row every pass. The one fact that tells them apart is
whether it ever worked, read from `bas_ingest_runs`.

**Why.** The precedent is § 28's unclassified-points tile — amber by design, "a
backlog, not a fault." Registering a station and then going to find its password is
the normal order of doing things. The first cut (2026-09-16) recorded a failed run for
that station every fifteen minutes, which means three stations registered on a Friday
afternoon would have the health check reporting failures all weekend for something
nobody needed to act on. That is how people learn to ignore red, and this is the one
system where ignoring red destroys data. The same afternoon had already shown the
opposite failure — a station with no password stopping *every other station* for 75
minutes — so the fix had to make the waiting station visible without making it loud.

**The sentence is shared.** "No login stored - this station will not be collected
until one is set." is the banner on the station's card (`AWAITING_LOGIN` in
`health-client.ts`) and the line the collector logs when it skips the station
(`AWAITING_LOGIN` in `phb-bas/collector/targets.py`). The collector's test reads this
repository's source and fails if the two drift. One state, one sentence, two places.

**What breaks if you undo it.** Make the awaiting station red and the estate learns to
scroll past red. Make the lost-login station amber and a real outage — a login somebody
removed from a station that was collecting yesterday — reads as a to-do item. Key the
distinction on whether a credential row *ever existed* instead of on the run history and
you need a table nobody has, for a question the run history already answers.

## 44 · A first sync takes everything the station holds, and every pass checks that it did

**Decision.** A point with no checkpoint starts collecting at the station's *own*
oldest record — read from the oBIX history object — and pages forward by `limit`,
capped per pass and resumed on the next. There is no bounded first-sync window and
no per-request time window. And on every pass the collector compares the count the
station reports against the rows the platform holds inside the station's own span,
and records the verdict on the point: `complete`, `backfilling`, `incomplete` or
`unknown`. A run with an `incomplete` point is `partial`, never `ok`.

**Why.** The first sync of PHBoffice on 2026-09-16 reported *28/28 points ok,
9,784 records, status ok*, and four of those points had collected nothing. The
window was 30 days; the change-of-value histories had gone quiet 35 days earlier;
every request was empty; and an empty pass was a successful pass. Against the
500-record rolling buffers the same window looked identical to *took everything*,
which is why it was never questioned. The plan is to point this collector at
customers' Supervisors holding years of history. A week of a multi-year archive,
reported as success, is the failure this whole system exists to prevent — and the
station had been saying `count=419` on every pass.

The tolerance is five records, fixed, not a percentage, because a percentage
scales the blind spot with the archive and the archive is where a hole matters.
Drift from the station writing during the pass is closed by ordering — meta first,
upper bound fixed after — not by tolerance, so what the five covers is two records
in one millisecond and a rolling buffer dropping one between two requests.

The window went for the same reason `INITIAL_BACKFILL_DAYS` did: it bounded
nothing that `limit` does not — Niagara iterates a lazy cursor and stops at
`limit`, which is why its own `unboundedQuery` preset is range-unbounded — and it
cost a sparse history one empty request per idle day, every pass. `Occupied` was
paying 36 a pass on the day this was found; a year on, it would have hit the cap
and read `backfilling` forever.

**What breaks if you undo it.** Bring back a bounded first sync and the next
Supervisor imports a window and reports success. Drop the completeness check and
the collector goes back to grading its own homework — a run's status says whether
requests succeeded, and nothing else in the pipeline can say whether the data
arrived. Make the tolerance a percentage and the check goes quiet on precisely the
histories large enough to hide a real hole. Make `backfilling` downgrade the run
and a large first sync is red for a day for something nobody needs to act on,
which is § 43's lesson again. Make `incomplete` *not* downgrade it and the run
status is back to lying in the one case it was changed to catch. The Python that
enforces all of this is in `phb-bas`; the columns it writes, and the CHECK that
holds the vocabulary closed, are in `add_bas_completeness` here.

**The same afternoon, four amendments — each from watching the first live result.**

*The query has no upper bound.* The check's first live finding was a false
positive: two chattering points 70 short, and a `--from-scratch` that fetched
nothing. The JACE's clock is 22 minutes ahead of the collector host, the query
was bounded at the host's `now`, and every record the station had written in the
last 22 minutes sat in the host's future. Two clocks, one comparison. The station
stamps the records, so the station's clock bounds the range and `limit` bounds
the response. The offset itself is measured from `/obix/about` every pass and
recorded on the station, because a wrong station clock also misaligns that
building against every other and hides staleness in the health view; it is
fixed on the station and never corrected in the data, since a corrected value is
one nobody measured.

*The roll horizon is measured where it can be.* A full buffer — `count >=
capacity` — spans exactly what it retains, and the station reports both ends.
That span is recorded every pass, the view derives a horizon from it only when
the buffer is full, and the guard, the screen and the health check prefer it to
`capacity × interval`. A change-of-value point needs only its capacity filled in.
The two numbers stay distinct: one is what the station was configured to do,
the other is what it is doing, and when they disagree the station is right.
A *measured* horizon shorter than four polls is not refused — refusing the
station because one point got chatty stops the other 25 and loses more than it
protects — it is collected, said at ERROR, made `partial`, and CRITICAL in the
health check. A *configured* one is still refused: a person wrote it.

*The verdict is read, in three places.* View, screen, health check. A detector
that wrote a column nobody read for a day was the 28 August failure in a new
coat. `incomplete` is red like `data_lost`; `backfilling` is amber like § 43's
awaiting station, because it resolves itself; `unknown` is amber because
unknown is never green; a point with no checkpoint row reads `unknown`, because
never checked is not checked and fine.

*A filter that matches nothing skips the station and writes no run.* `sync
--only OperatingState` recorded a `failed` run against the lab, which has no
such point, and check 1b reads `bas_ingest_runs` for outages. A few manual
filtered syncs were writing fake outages into the record.

**What breaks if you undo these.** Put `end = host now` back and any station
whose clock runs ahead loses its newest records to every query and reads
`incomplete` forever. Call a half-full buffer's span a horizon and a young
chattering point refuses or alarms the whole station. Refuse on a measured
horizon and one chatty point stops a building. Stop reading the verdict and the
check is silent again.

## 45 · Showing a point is not collecting it, and the schema keeps them apart

**Decision.** `bas_points` carries two independent booleans. `is_active` says
whether the collector *fetches* the point. `is_visible`, added by B8.1 on
2026-09-17, says whether a browsing screen *shows* it. Both default to on. A
user label lives in a third column, `label`, beside Niagara's own
`display_name`, and `discover` writes neither `label` nor `is_visible` — ever.
The six `bas_v_*` views were left alone: none filters on `is_visible`, and none
may.

**Why.** Users asked to "choose which points to pull". What they want is a
shorter list on screen. The two requests look alike and cost differently: a
hidden point is still collected and can be un-hidden at any moment for free,
while a point that is not collected is being overwritten on the station — the
office JACE holds about five days and one status point about two hours — so a
point not collected on Tuesday cannot be recovered on Friday. If the platform
offered one switch, it would be the destructive one, flipped for a cosmetic
reason, and the loss would surface months later as a question with no answer.

The label is a new column rather than a rename because the existing names are
a trap that could not be safely disarmed: `bas_stations.display_name` is what a
person calls the station, and `bas_points.display_name` is what *Niagara* calls
the point. Renaming the point column to make the tables agree was evaluated.
The collector reads and writes it by name in its upsert, its active-points
reader and its sync path, so the rename is a two-repository change that has to
land in one breath, and between the halves every collector pass fails against
a station whose shortest history holds two hours. The SQL name stays; the
Prisma field became `niagaraDisplayName`; both columns carry a `COMMENT` naming
the other and saying it means the opposite; and `tests/bas-schema.test.ts`
asserts that wording.

`discover` re-reads every history on every run and upserts every point. If it
wrote either new column, an afternoon of naming would vanish the next time a
history was added, and nobody would know until they looked. The upsert names
the columns it writes, and `test_point_management.py` *(phb-bas)* proves the
rest by running it: the real migration applied with `prisma migrate deploy` to
a throwaway cluster, a point labelled and hidden, the station's displayName
renamed underneath, and the label and the hide come out unchanged while the
Niagara name beside them updated. Two mutations of the upsert each failed
seven of its checks.

Global rather than per-user, because that is how it was asked for and a join
table is a thing nobody wanted. The trade-off — one person's hide is
everyone's — is on the column comment, where the next person will read it.

**What breaks if you undo this.** Merge the two booleans, or make a screen's
"hide" write `is_active`, and a cosmetic choice destroys data with no error
and no gap marker. Filter a `bas_v_*` view on `is_visible` and Collection
Health can look healthier than the system is — the 28 August failure again,
recorded and read by nobody. Add `label` or `is_visible` to the collector's
upsert and every rediscovery erases the hand-typed names; the phb-bas test
fails, which is what it is for. Rename `bas_points.display_name` in one
repository without the other and the collector stops on its next pass.

## 46 · `migrate dev` has a database of its own, and the CLI is what enforces it

On a development machine the database `DATABASE_URL` names is not a development
database. It is where the collector writes `bas_readings` — 44,750 rows on 17
September 2026, back to February 2024, most of them long since rolled off the
JACE. It is also where `prisma migrate dev` pointed, and while an edit to an
applied migration was being tested, Prisma offered to reset it.

Prisma does ask first. But a prompt is a convention: it is answered by a person
who has typed `y` to it a hundred times on databases that did not matter. The
rule that came out of this is the same one the send gate and the ZZTEST fence
already follow — **a convention someone has to remember is not a guard.**

**Where the guard lives, and why there.** Not in an npm script, because
`npx prisma migrate dev` typed directly skips a script. In `prisma.config.ts`,
because the CLI cannot open a connection without loading it. The config reads
the command from the CLI's own arguments and routes `migrate dev`,
`migrate reset` and `db push` — the three that can drop tables or reset a
database as part of doing their job — to `MIGRATE_DEV_DATABASE_URL`. There is
no fallback to `DATABASE_URL`; a fallback is the accident being prevented.
Everything else, `migrate deploy` included, still goes to `DATABASE_URL`, so
CI, the deploy workflow and the Dockerfile did not change.

**Why it also looks at the data.** Name checks catch the configuration accidents
— unset, remote, same-as-`DATABASE_URL`. They do not catch a variable pointed
at a copy of the live database, or a dump restored into the development one.
So the last check connects and counts `bas_readings`, and refuses if there are
any. Only that table: employees come back on sign-in and reference data comes
from the seed, but readings exist nowhere else. A database that does not exist
yet passes — `migrate dev` creates it.

**The seed follows the command.** `migrate reset` runs the seed afterwards, and
the seed reads `DATABASE_URL`. The config redirects that variable in-process for
a dev-only command, so a reset of the development database seeds the
development database. Without that line the two databases would be cross-wired
in the other direction.

**What breaks if you undo it.** Remove the routing and `migrate dev` is one
`y` away from the only copy of two and a half years of building history. Add a
fallback to `DATABASE_URL` "for convenience" and you have rebuilt the original
hazard with an extra variable. Move the check into an npm script and it protects
the people who use the script. Drop the row count and a restored dump under the
wrong name is a development database until the moment it isn't. The verification
that this works is in `runbook.md` → *Which command touches which database*,
and the test runs the real CLI against a database holding one reading.

## 48 · A horizon is the shortest span the buffer has ever held, and a buffer that has never filled is not a risk

**Decision.** The measured roll horizon of a point is the **shortest**
full-buffer span the station has ever reported for it, kept on
`bas_sync_checkpoints.shortest_full_span_s` and only ever lowered; the span the
station reports today is recorded and shown beside it and governs nothing. A
buffer the station reports below capacity is its own state — `buffer_not_full`,
*Not full yet · 320 of 500* — outside every risk figure, and no message about
it, or about a measured point, names a collection interval.

**Why.** Three things were wrong at once on the live database on 2026-09-18,
and each of them was a screen saying something true-looking that was false.

*The horizon was the latest observation.* `Unit_Status_Mode` measured about two
hours on 17 September and ten hours on the 18th. It is a change-of-value trend
on an RTU suspected of short-cycling: how long 500 records span is how hard the
unit is working, and a quiet afternoon stretches it fivefold. A guard that
reads the latest span forgets the two hours the moment the unit calms down —
and the next bad afternoon overwrites records against a ten-hour horizon nobody
had reason to doubt. The value the poll interval has to beat is the worst the
buffer has been seen to do. So the collector writes `LEAST(existing, new)`
every pass, the view LEASTs once more with the current span, and the column
comment says in as many words that it only ever gets shorter and must never be
raised by hand. A point whose horizon has ever been two hours is a two-hour
point.

*A buffer below capacity was "unknown".* Six office points at 71 to 419 of 500
records — over 207 days to 2.5 years — had never filled and had overwritten
nothing, and were counted at risk. "We have not measured the horizon" and "we
may be losing data" are different statements; the view treated them as one.
Now the view says `buffer_not_full`, the tile does not count it, the headroom
badge names it on its own line, and the tone is neutral: not amber, because
there is nothing to act on, and not green, because green means *inside half a
known horizon* and this point has none.

*The instruction beside "unknown" could not be followed.* It said to fill in
capacity and interval from Workbench. Every one of the eight points is
change-of-value; Workbench shows no interval because there is none. A warning
whose instruction is impossible trains people to scroll past it, which is how
a real one is missed. The collector now words the unknown warning from the
spacing of the readings it already holds — regular spacing may ask for an
interval, uneven spacing says *change-of-value, leave it NULL* and stops — and
that classifier writes nothing anywhere. `HistoryMeta.implied_interval_s()`,
an unused average-spacing guess, was removed rather than left as a temptation:
written into `collection_interval_s`, a derived guess becomes a fact the
trigger mints a `roll_horizon_s` from, and every risk figure is then judged
against a number nobody measured.

**What breaks if you undo it.** Read the latest span and the guard is only as
strict as the last quiet afternoon; `test_completeness.py` *(phb-bas)* and
`tests/bas-views.test.ts` both fail on exactly that mutation, and both were run
with it. Fold not-full back into unknown and six safe points go amber, the
at-risk tile lies by six, and the only instruction offered cannot be carried
out. Suggest an interval for a change-of-value point and someone will type one
in. The one thing the shortest span cannot know is that the buffer got
**bigger**: raising a history's capacity on the station is the one legitimate
reason to reset the column to NULL, and `runbook.md` → *The roll horizon column
shows two numbers* says how.

## 49 · "At risk" is decided in one place, and a test fails if a second place appears

**Decision.** Whether a point is at risk of data loss is answered by one list,
`AT_RISK_ROLL_RISKS`, through `isAtRisk` and `atRiskCount`. The tile, its
breakdown, the hidden-point sentence, the filter sentence, the headroom badge,
the reporting ratio and the Home card all ask it. The one SQL predicate left is
generated from the list. `tests/bas-at-risk-predicate.test.ts` drives every
surface from one fixture with a point in every horizon state and fails if the
list literal is defined anywhere else or any source decides from `ok`.

**Why.** Hours after § 48 shipped, the live screen read *"4 more points are at
risk but hidden from the table below"* directly above *"Points at risk of data
loss — 0 — Nothing at risk"*. The four were not-full office points somebody
had hidden. The tile counted from the list, which § 48 had updated; the
sentence counted `roll_risk <> 'ok'` in SQL, which nobody knew to update
because nothing said it was the same question. Looking for others turned up
two more: the headroom badge sorted numberless points into "unknown" by
horizon state on its own, and the *"N of M reporting"* badge counted
`risk === "ok"` - so the office read *"2 of 8 reporting"* under a tile that
said nothing was at risk. Four implementations of one predicate, agreeing by
coincidence and diverging in the harmless direction. The hidden-point sentence
exists so that hiding a point cannot make the screen look healthier than the
system is (§ 45's risk rule); a private definition that drifts the other way -
silent about a genuinely at-risk hidden point - is exactly the failure it was
built to prevent, and it would look like a working screen.

So the fix was not to patch the sentence to match the tile. Every surface now
calls one thing, the hidden count is taken from the same per-point rows as the
tile rather than from its own SQL, and the sentence says *"the at-risk figures
disagree - report it"* rather than rendering prose over a negative number if
the two ever part again.

**What breaks if you undo it.** Add `buffer_not_full` to the list, or remove
`roll_horizon_unknown`, and the predicate test fails on the tile, the
breakdown, the sentence, the badge and the ratio at once - that is how you know
they share it; if only one fails, they have stopped. Write `roll_risk <> 'ok'`
or `.risk !== "ok"` anywhere under `lib/` or `app/` and the source-text guard
fails. Both mutations were run and are recorded in the test file.

## 50 · The chart chooses its own axis, and a reading is never rounded to make one readable

**Decision.** The Point Explorer's y-axis is decided by the platform, not by
Recharts: `valueAxis` (`app/(modules)/bas/value-axis.ts`) chooses round tick
values from whatever is on screen, at every zoom level, and the chart hands
Recharts the list, with the domain equal to the tick range. Every label
carries a fixed number of decimals chosen by the kind of unit - a tenth of a
degree for a temperature, whole percent, hundredths for a pressure, two for
anything else or for no unit - and the tick step is never finer than that
precision. The tooltip shows one more decimal than the axis. The gutter is
sized from the widest label. The stored value, the API response and the
chart's data array are untouched.

**Why.** Zoomed to under a degree, the axis read `72.02734375`, clipped at
the gutter. The number is real. Niagara sends 32-bit floats, 7/256 is exactly
representable, and 71.91999816894531 is how a float32 says 71.92 - it is what
the office's VAV-1 zone sensor reported on 17 September 2026. The database
holds those values exactly and must go on doing so: a rounded reading is a
wrong reading, and the distinct-values tile that found a dead sensor at the
office counts exact values. The defect was in the display. Recharts rounds
ticks for a domain it derives itself, but a zoom is an explicit domain, and
on that path it appends the raw endpoints as ticks and stops rounding once
the range is narrow. Two obvious fixes were both wrong: rounding the data
would have made the tiles lie, and a label formatter alone would have printed
71.9 four times over four different ticks. So the step is bounded below by
the label's own precision, and when the zoom is narrower than one step the
ticks bracket the data rather than subdividing it.

Recharts also renders no axis at all on the server - `renderToStaticMarkup`
gives back an empty wrapper - so the proof had to render the real chart in a
DOM. jsdom was added as a dev dependency for that one file.

**What breaks if you undo it.** Give the `YAxis` a range instead of the tick
list and `tests/bas-chart-axis.test.tsx` fails on the labels it reads back
from the SVG at a sub-degree zoom on real office readings. Round in the
service or the route and *carries a float32 value exactly as stored* fails
in `tests/bas-point-explorer.test.ts`. Put the gutter back to a constant and
the width assertion fails. Swap the tooltip back to the two-decimal tile
formatter and the rendered tooltip test fails. The axis test throws, rather
than passing, when it finds no ticks - a server-rendered chart would
otherwise have passed it by having nothing to assert against.

## 51 · "Last here" is activity, not authentication, and the anchor is a second column

**Decision.** Home's greeting and its "since" digest are dated from
`employees.previous_active_at`, an anchor frozen for a whole calendar day in
America/New_York. `last_active_at` is the live value: the most recent
deliberate page load or navigation, written by the authorization guard when
the stored value is more than five minutes old. The first deliberate action on
a new day copies the live value into the anchor and nothing else ever touches
it. The greeting reads "You were last here yesterday at 4:52 PM" and the
digest is headed with the same phrase, computed once. A NULL anchor renders
nothing. Background polls, prefetches and hot refreshes are not activity. The
login columns are untouched and still the authentication record.

**Why.** The greeting read "Last signed in on Monday, September 14" all week,
and "since you last signed in — 2 new data gaps" quietly covered four days
while reading like it meant yesterday. The columns it read were correct:
`previous_login_at` is the sign-in before the current one, and both login
columns update on a real sign-in. A session simply lasts days, so somebody who
is here every day never re-authenticates, and a fact about authentication was
being shown as a fact about presence. New fact, new columns.

Two columns rather than one because the obvious single column is a trap. If
the greeting reads a value the current request has just moved, the window is
zero seconds wide, the digest is permanently empty, and the screen looks
completely normal while telling you nothing — the same shape as the backup
that never ran. So the anchor is a separate column that the request cannot
move, `lib/home/service.ts` never selects the live value, a test asserts the
word `lastActiveAt` appears nowhere in that file or the page, and the database
refuses a row where the anchor equals the live value
(`employees_previous_active_before_last`). The rollover was mutated to hand
the anchor the new value: eight tests failed and the constraint fired on every
rolled write. The bug is a `23514` in the log on the first morning, not an
empty digest for months.

The day boundary is one application zone, not UTC and not the browser's.
Midnight UTC is 8 PM in Cincinnati; a UTC day would roll while people are
still working. The same constant formats the time on screen, because Home is
a server component and the container runs in UTC — the old `formatSignIn`
called `toLocaleTimeString()` with no zone, so production would have said
"8:52 PM" for a 4:52 PM visit.

What counts as activity is the hardest edge, and the first answer was
wrong. Collection Health polls its API every minute while its tab is open; if
a poll counted, a tab left open overnight would anchor the next morning at
11:59 PM and the digest would cover nothing — the empty page again, from the
other direction. The first version told a navigation from a poll by Next's
own router headers, `rsc: 1` and `next-router-prefetch`, and every unit test
with a mocked `headers()` agreed. Then an end-to-end test minted a real
session cookie and drove the real middleware and a real render over a socket,
and neither header was there: Next's middleware adapter strips them before
the middleware runs and its request store strips them again before a page's
`headers()`, and `sec-fetch-mode` is `cors` for a soft navigation and a poll
alike. So the rule is the **path**, which the middleware can see and a page
cannot: it stamps `x-phb-page-request` from the pathname, the guard reads
only the stamp, and polls are excluded because they go to `/api/*`.
Prefetches are excluded by structure instead: a prefetch renders nothing
unless a `loading.tsx` sits below it, and where one does the render stops at
that boundary — the shell runs, the page does not — so the shell is the one
caller that passes `recordActivity: false`, and every page's own guard call
records. That page-level call is also why a shell hook alone would never
have worked: a shared layout is not re-rendered on a navigation between two
pages beneath it. A side effect in an authorization function is not a
pattern to copy, and the comment there says so.

**What breaks if you undo it.** Read `lastActiveAt` in `lib/home/service.ts`
and the source-text guard in `tests/activity.test.ts` fails; write it into
the anchor and eight tests fail before the database refuses the row. Count a
poll as activity and *an idle tab polling across midnight* fails. Decide from
a header again and *does not decide from headers* fails on the function's
own source, and the socket tests in `tests/middleware-http.test.ts` fail the
way they did the first time. Let the shell record and *does not count a
prefetch of a page WITH a loading boundary* fails. Move the boundary to UTC
and *is drawn in the application timezone, not UTC* fails on a 7:30 PM /
8:30 PM pair. Format without a zone and *formats in the application timezone,
not the server's* fails. Stamp the activity columns from sign-in and
`tests/home.test.ts` fails, because signing in is not being here.
`runbook.md` → *Home*.

## 52 · A wrong answer must look different from a right one, and the model is not what makes it so

**Decision.** The Analyze tab (B5) lets a person ask a question of the sensor
data in plain English. The model writes one `SELECT`. Everything that makes
the answer trustworthy — what was queried, how many rows came back, how many
hours of the period nobody was watching, which points have an unknown roll
horizon, whether the period is even covered by data — is computed by the
platform after the query runs and rendered on every result. The model is not
asked about any of it and cannot suppress it.

**Why.** Every other part of BAS is built against one failure mode: silence.
Gaps are drawn three ways; unknown never renders green. A question box is the
easiest place to undo all of that — "the average was 68°F last week" in a
confident sentence, while 22 hours of that week were never recorded, and
nothing about the sentence says so. So the bar was never "does it answer". It
was: does a wrong or partial answer look different from a right one.

Four consequences, each of which would have gone the other way if the model
had been the authority:

- **Zero rows is not zero.** A query that matches nothing, or an aggregate
  over nothing (one row, every cell NULL), is its own result kind. The
  summariser is never called for it, because a model asked to summarise
  nothing writes a plausible sentence about zero. The explanation beneath it is
  written from coverage: readings for these points start on the 15th; this
  point has never had a reading; the range is only partly covered.
- **Gap overlap is ours.** From `bas_data_gaps`, clipped to the range the plan
  resolved, for the points the plan declared. When the plan declares no
  points but the SQL reads readings, the scope is widened to every point — the
  figure over-reports rather than under-reports. When the plan declares no
  time range, the figure is `null` and renders amber as "could not be
  computed", never as "no gaps".
- **No confidence score.** The model has no calibrated sense of whether its
  SQL was right, so a number would look authoritative and mean nothing. What
  is shown instead is what the query covered, in words: the points and sites,
  the period, the gap hours, the coverage, the rows. The SQL itself was on
  screen for the first day and was removed by decision on 2026-09-21 - it
  stays in the audit row and the log line, where a wrong answer is audited,
  and off the screen, where the people asking do not read SQL.
- **"I can't tell you that, because…" is a success.** Clarify and
  cannot-answer are first-class kinds. One retry at most, and the screen says
  a retry happened.

**Safety is in the code, not the prompt.** The prompt is the only lever on the
model's behaviour and prompts get ignored. So three barriers, each tested
alone with the other two bypassed: a dedicated PostgreSQL role
(`bas_analyze`) with SELECT on an explicit allowlist — same shape as
`bas_readonly_platform`, credentials table withheld, gate that refuses an
unclassified `bas_*` object; a `READ ONLY` transaction with the model's SQL as
the body of a cursor, fetched to a row cap under a statement timeout; and a
tokenizer that accepts one `SELECT` and refuses everything else with a reason.
The live run found the fourth thing: node-postgres uses the simple protocol
when the bind array is empty, and the simple protocol ran a smuggled second
statement. `queryMode: "extended"` is one word and it is load-bearing.

**What breaks if you undo it.** Render every result through one answer
string, and a filtered zero, a real zero and a network failure read alike —
the failure the tiles on Collection Health exist to prevent, reintroduced in a
sentence. Let the model report the gap figure, and the figure vanishes the day
the prompt drifts. Reuse the Prisma client for the model's SQL, and the second
and third barriers are gone: Prisma connects as the owner. Revoke `TEMP` from
`PUBLIC` to make one proof pass, and the collector's next pass may fail.

**What the live runs taught, the same day.** Three faults a scripted planner
could not have found, each of which was the model doing something
reasonable that the platform's rules had not anticipated:

- The widening rule keyed on "reads `bas_readings`". A gap question reads
  `bas_data_gaps`, declared a range and no points, and got *Scope: none,
  Gaps: NOT COMPUTED* beside a resolved range. A declared period is a claim
  about that period whatever table the SQL reads, so the period alone now
  widens.
- The model wrote `now() - interval '30 days'` and declared `time_range:
  null`, because the prompt required a range only when readings were read.
  Prompts get ignored, so the rule moved into code: a time expression with no
  declared range is sent back once, and if still missing the result carries
  *Period not stated* in amber. Never "does not apply".
- A 30-day average came back as 72.73 °F from ten days of readings, because
  each point holds about 500 records. No recorded gap: `bas_data_gaps`
  describes outages inside collection, not collection never having reached
  that far back. The model happened to mention it; happening to is not a
  guarantee. `coverageShortfall` compares the declared range with `min(ts)`
  / `max(ts)` over the points in scope and renders on every answered result:
  *"Any figure above describes 10 days of the 30 days asked about."*

The verification script now asks a building-specific 30-day average on
purpose — a numeric answer over a month with outages is where the silence is
dangerous rather than odd — and fails the run on either fault.
`docs/bas-b5-verification.md` carries the results verbatim, including the two
questions the model answered with a clarifying question where the spec
expected a number, and why that was the right answer over two buildings.

**Amended 2026-12-10: the section folds, and its closed header carries the
warnings (§ 110).** "Rendered on every result" meant always open until this
date. By the owner's request *What was actually queried* is a dropdown,
closed by default. What this section protects still holds, in the form that
matters: the closed header lists, in amber, a few words for every line
inside that is amber, so an answer with 971.8 hours of gaps does not look
like an answer with none. What is computed, and that the model cannot
suppress it, is unchanged.

## 53 · A long range is averaged out loud, in the building's zone, and the band is not optional

**Decision.** The Point Explorer takes a custom date range — two calendar
dates, or a year button offered only for years that hold readings — and
resolves it in the **building's** time zone, in PostgreSQL, from
`bas_sites.timezone`. Up to 10,000 readings are drawn raw. Past that the
readings are grouped into buckets from a fixed ladder and the chart draws the
average as a line **and a band from each bucket's lowest reading to its
highest**, with a sentence on the chart saying so: what the bucket is, how
many readings became how many averages, and that the band is where a spike
will be. A range that holds no readings draws no chart and names the nearest
data that exists; one that starts before the data says where the data begins.

**Why 10,000 is a measurement.** The first version of the cap, 12,000, was a
guess with a plausible sentence beside it. This one was measured: the real
chart component rendered in headless Chrome over the DevTools protocol, on
real readings, timing first paint, a drag-to-zoom and a hover, twice per
count. Hover stayed under 40 ms at every count because Recharts memoises the
path — which is why "it responds" would have been the wrong thing to
measure. Draw and zoom did not: 366 / 266 ms at 10,000; 377 or 695 ms at
12,000 depending on the run; 842 / 548 ms at 18,000; 2.7 s / 1.9 s at
70,000, which is two years of a 15-minute point. The table is in
`lib/modules/bas/range.ts` next to the constant, and `runbook.md` → *The
trend chart says "Averaged to one point per …"* carries the method. The
first attempt used Chrome's `--virtual-time-budget` and measured every CPU
cost as 0 ms; it is in the branch report so nobody repeats it.

**Why average AND band, not average alone.** An average is the one statistic
guaranteed to hide the thing a complaint is about. On 24 August 2026 the
lab's zone sensor went from 76 to −40 °F and stayed there; that day's average
is about 4 °F, and the band's floor is at −40. The alternative the
brief allowed — cap the range and refuse — was honest but would have made
"what did this room do in 2025" unanswerable. The band was the smaller cost,
and it is enforced three ways: the SQL selects min and max, the sample
carries them, the axis includes them. Each is mutation-checked.

**Why the database resolves the dates.** A person picking 14 August means
that day where the sensor is. JavaScript cannot express "midnight on 14
August in America/New_York" without a library; PostgreSQL can, in one
expression, and already holds the zone per site. So the dates are text all
the way to the query, and the day the clocks change is 23 or 25 hours long
without anyone writing DST code. The same reasoning put day-buckets on
`date_trunc` of the local time rather than `date_bin(86400)`: the fixed
interval drifts an hour off the calendar at each change and never recovers.

**Why the year buttons come from the data.** A 2023 button over a database
whose first reading is February 2024 is a button that always disappoints,
and the list of years is one query away. It is derived per entitled point
through the primary key rather than as `min(ts)` over the table, because a
BRIN index cannot answer min or max and the alternative was a sequential
scan on every poll.

**Why the station's clock is mentioned and not corrected.** The office JACE
is 22 minutes fast (§ 44's amendments; `runbook.md` → *A BAS station's clock
is wrong*). Correcting the range for it would produce boundaries nobody
measured, against an offset that is not constant. The range is the
calendar's; the scope line says the station's readings are stamped by a
clock that far off; that is the whole of it.

**Why not Collection Health.** Its range scopes only run history, the screen
spans every building at once so there is no single zone to resolve a
calendar date in, and the run list is capped at 30. Declined, with the
reasoning in the runbook, rather than built with a hidden "whose midnight"
inside it.

**What breaks if you undo it.** Drop `min`/`max` from `buildBucketedTrend`
and *an extreme in the source data survives into what is drawn* fails in
`tests/bas-custom-range.test.ts`; drop them from the axis or remove the band
`<Area>` and `tests/bas-range-chart.test.tsx` fails on the SVG. Make the end
of a day `start + 24 h` and *a single day is that whole day, even the
23-hour one* fails on 9 March 2025. Cut day buckets with `date_bin` and *day
buckets are cut on local midnight across the change* fails on the third
bucket's start. Remove the sampling notice and the panel test fails on the
missing element. Each of those was run, and the record is in the test files.

## 54 · A label wins on the browsing screens, the key stays in Settings, and the fallback is tested first

**Decision.** A point has three names, and B8.4 (2026-09-25) fixed their
precedence: what a person typed (`bas_points.label`), then what Niagara
reports (`bas_points.display_name`), then the oBIX key
(`niagara_history_name`), which always exists. The browsing screens show the
first that exists; Settings shows all three. The precedence is one SQL
fragment in the platform's read service, `shownPointName`, and one pure
function, `pointDisplayName`, and a test fails the build if a query in that
file selects or orders by a bare `point_name` again. **The six `bas_v_*`
views were not changed** and still carry Niagara's name as `point_name`. The
key is editable nowhere: the label PATCH is a strict schema that refuses a
body naming `niagaraHistoryName` or `isActive`.

**Why.** Nobody reading Point Explorer needs
`VAV$2d8$20104$2d105_ZoneTemperature`, but the person matching a broken point
against Workbench needs exactly that string, escapes and all, so the ugly
name is hidden from the people browsing and one click away from the person
troubleshooting. Search matches all three names for the same reason: the
name someone pastes is the one they have, not the one the screen chose.

The views were left alone because they are read by things that are not this
platform's screens - Grafana, the collector's `healthcheck.py`, and the SQL
the Analyze model writes - and a label is a preference of these screens, the
same class of thing as `is_visible`, which § 45 kept out of the views on the
same grounds. Restating six views to change one column's meaning for three
consumers nobody asked to change was the larger and less reversible option.
The Analyze catalogue already built the point list with
`COALESCE(label, display_name, niagara_history_name)`, so the model knows a
labelled point by the name a person would use; its result rows carry
whatever `point_name` its own SQL selected, and the runbook says so.

The key is not editable because it is the URL. It goes into the collector's
oBIX request verbatim; edit it and the next `sync` asks the station for a
history that does not exist, records a failure, and the real history rolls
on uncollected under its real name. There is no code path that writes it.

**The fallback is tested first.** Every real point has `label` NULL, and
`bas_stations.display_name` is NULL on both real stations. A suite in which
every fixture carries a label passes while the live system shows blanks
everywhere. `tests/bas-point-label.test.ts` therefore starts from a fixture
with no labels and asserts, on every screen, that Niagara's name renders,
then nulls Niagara's name and asserts the key renders, then asserts the
station-name fallback the same way - and only after that seeds a label. The
note in `docs/testing-blind-spots.md` that asked for this order was written
from the station mistake and has been removed now that the test exists.

**What breaks if you undo this.** Put the label into the views and Grafana's
panel titles, the healthcheck's messages and the model's result columns all
change meaning in one migration, for consumers in another repository. Add
`niagaraHistoryName` to the PATCH schema and a typo stops a point
collecting with no error until the horizon has rolled past. Seed a label in
the first test and the fallback - the path every point is on - goes back to
being unproven. Select `h.point_name` directly in a new query and the
source-text test fails; that is what it is for.

## 55 · The evidence is the flatness, not the number, and the role decides who is judged

**Decision.** The value-plausibility check (built 2026-09-28, landed
2026-10-01) asks one question of a point: has its value stopped changing
when it should have? A run of identical readings longer than a threshold for
the point's *kind* of measurement is flagged as "looks stuck, go and look".
Which points are judged is decided by the role - `bas_point_roles.is_setpoint`
and `measurement` - and by nothing else. There is no list of bad values.
Nothing is stored; the check runs on every page load.

**How it landed.** The branch sat unmerged for ten days while main took the
quiet-UI rewrite (§ 58), unit symbols, the Projects tab and B8.5 (§ 61),
and the notes said it was deployed when it was not. Where it met the quiet
rules, the quiet rules won: the check is the third verdict `evaluateChecks`
decides, one phrase on the *Checks:* line when nothing is flagged - *values
still changing (17 judged)*, or *no values judged (no roles set)*, because a
check that judged nothing must not read as reassurance - and its full card,
with every finding sentence it had, when something is. The Points-list
column followed the list into `settings-points.tsx`, where *not checked,
role not set* is now a label for the row's role picker: B8.5 put a door
beside the invitation, and the words open it. Values print through the
unit-symbol formatter. The acceptance was re-run against the frozen 29
September database with the same two faults found and the same silence on
every setpoint and status point, and the mutations were re-run.

**Why.** Every check before this one asked whether data was *arriving*.
Two dead sensors arrived on time, complete, no gaps, for a month:
`points_RoomT` at exactly -40 since 24 August (an open-circuit analog input)
and `VAV-8 104-105_ZoneTemperature` at exactly 70.5 for its whole history.
Both were found by a person reading numbers. The dashboard said all clear
the whole time, which is worse than no dashboard.

*The evidence is the flatness.* -40 and 32767 are what dead inputs often
read, and a hard-coded list of them would have caught one of the two faults
and missed the other - 70.5 is an ordinary room. It would also be a guess
dressed as a fact: -40 is a real temperature somewhere. A step followed by a
flat line and a flat line with no step have the same signature, and the
signature is what is checked.

*The role decides.* A check that flags every setpoint is worse than no
check, because people learn to ignore it and then miss the real one. A
setpoint holding still is the setpoint working; `Occupied` has 419 records in
two and a half years and that is normal. The roles table already carried the
distinction - `is_setpoint`, and a `measurement` kind of `status` or `mode`
for the state words - and it was set on the twenty office points that matter.
A point with no role is not checked and says *role not set*, never guessed
at: Temp1, Temp2 and Temp3 are unclassified because nobody knows what they
are, and a check that guessed would erase that fact. The SQL that picks the
judged points is generated from the same threshold table the TypeScript
applies, and a test walks all 91 roles in the vocabulary through both halves
and fails on the first disagreement; the judge itself throws rather than
guessing if it ever meets a row the two halves disagree on.

*Thresholds are per kind, defended by measurement.* One number for
everything would flag a damper at its minimum position (the office
outside-air damper held exactly 10 % for 9.4 days in September, correctly)
or miss a duct static that has been flat for six hours (broken). So pressure
is 3 h, temperature 6 h, outputs and accumulators a week, electrical a day -
each with its reason in the table and printed on the card, each sitting
clear of the longest healthy run measured in the live history. A kind with
no row is not judged with a default; it lands in a test that lists it until
somebody decides.

*Nothing is stored.* Measured against the live table: 6.5 ms for 17 judged
points, because the plan walks backwards down the primary key and stops at
the first different value - a healthy point costs four index probes whatever
the table's size, and only a dead sensor's run is walked, bounded at 90
days. A verdict stored per collector pass would live in the other repository
(`phb-bas`), need a migration, and go stale whenever a threshold here
changed. The condition to revisit is written down: 200 ms on the live screen.

**What breaks if you undo it.** Add a bad-value list and the next stuck
sensor at an ordinary value is missed while a cold-room sensor reading a
real -40 is flagged. Drop `NOT is_setpoint` from `checkedRoleSql` and every
setpoint on the office unit is flagged the next time the unit holds a
setpoint for a shift - and the judge throws, because the two halves no
longer agree; drop the TypeScript branch too and the acceptance test lists
the setpoint in `flat`. Guess a role for an unclassified point and the check
starts making claims about a number nobody can name. Use one threshold and
either the dampers are flagged weekly or the pressures never are. Measure a
change-of-value point to now() and a stopped collector reads as a dead
sensor. Store the verdict and a threshold change here leaves the stored
column wrong until the collector is redeployed. Deactivate a point to silence
the card and the station overwrites what was not collected.

**Amendment, 2026-10-06: the type is a gate too.** The role gate alone had a
hole: a boolean or enum point given a measurement role - a fan status
misclassified as `zone_temp` - would have been judged on that measurement's
threshold and flagged after six hours of running. Nothing on live was in that
position, but the vocabulary makes it one click away. The gate now has a
second half, `checkedTypeSql` in SQL and the same `STATE_DATA_TYPES` list in
the judge: `bool`, `str` and `enum` are never judged, whatever the role, with
their own reason, `state_type`, worded *state point*. It sits AFTER the role
gates on purpose, so a state point with no role still reads *role not set* -
the words that open the role picker - and so no verdict or wording that
existed before changed: the live run before and after is 17 judged, 2 flat,
15 changing, and the five bool and string points carry the same reasons they
did. A test walks all seven declared types through both halves; removing
either half makes the agreement guard throw and fails the named test.

---

## 56 · The assertion fetch is set on the provider object, and the test goes through Auth.js's own normalisation

**What.** Production sign-in authenticates the token exchange with the managed
identity's token as a `client_assertion`, added by a fetch wrapper handed to
Auth.js as the provider's `customFetch`. The wrapper is assigned to the
provider **object** that `MicrosoftEntraID()` returns, after the call,
composed over the fetch Auth.js put there itself. It is not passed in the
options. `tests/entra-assertion.test.ts` resolves the provider through
Auth.js's real `parseProviders`, imported by file path because the package
does not export it, and asserts the resolved fetch sends the assertion.

**Why.** Because the other way looked right, passed every unit test, and did
nothing. The Entra provider ships a `customFetch` of its own: it rewrites
`{tenantid}` in the discovery document's issuer, which Entra returns
literally for a tenant-specific issuer. Auth.js's normalisation rest-spreads
the provider, which copies that symbol-keyed fetch onto the defaults, and
then applies the option's fetch only where nothing is already set. So a
wrapper passed as `MicrosoftEntraID({ ..., [customFetch]: wrapper })` is
silently discarded for this provider, and this provider only. Every
production token request from 2026-09-17 to 2026-09-28 went out with no
assertion; Entra refused each as `invalid_client`; the federated identity
credential, waited on for eleven days, was never presented. Nothing in a
unit test of the wrapper could see this, and the test that checked
`provider.options[customFetch]` was checking the copy Auth.js ignores.

The composition is kept for a narrower reason than it first looked. Auth.js's
fetch exists because the `common` and `organizations` discovery documents
carry a literal `{tenantid}` as their issuer, which oauth4webapi would
reject against the configured issuer. This platform's issuer is
tenant-specific, and that document carries the GUID and no placeholder -
read live on 2026-09-28 - so in production the rewrite is a no-op. Ours
wraps theirs anyway: replacing a provider's own fetch changes that
provider's behaviour for every issuer it supports, and a wrapper that only
adds one thing to one request should not. (Auth.js's regex takes `\w+` as
the tenant, which a GUID is not; the test records that as Auth.js's
behaviour rather than correcting it.)

**What breaks if you undo it.** Move the wrapper back into the options and
sign-in fails as `invalid_client` again, with `AADSTS7000218` in the
`auth.entra_token_error` line and every wrapper test still green. Drop the
composition and nothing visible breaks today, which is exactly why the
regression test asserts it: the day the issuer is changed to `common`,
discovery would fail with no obvious connection to sign-in. Either way the
test fails first, because it resolves the provider the way Auth.js does
rather than the way the code reads.

## 57 · The data migration writes as a role that cannot reach the employee table

**What.** `scripts/bas-migrate-to-azure/import.sql` loads the fourteen `bas_*`
tables into the Azure database inside one transaction. Before the first row is
written it creates `bas_migrate_tmp`, grants it INSERT on those tables, UPDATE
on their eight sequences and SELECT on `employees (id, email)`, switches the
session to it with `SET LOCAL ROLE`, and drops it again before `COMMIT`. Every
non-`bas_*` table is fingerprinted before and after, and a difference refuses
the commit.

**Why.** The instruction was that the script be *incapable* of writing
`employees`, `modules`, `module_grants` and the rest — not careful. Care is a
property of the author on the day; a privilege boundary is a property of the
run. With the role in place, a wrong table name in a future edit of the file
fails with `permission denied` instead of succeeding quietly. The fingerprint is
the second layer, there so that the run *prints* the proof rather than relying
on the reader to know the role's grants.

The role is transient because roles are cluster-wide and this migration runs
once: a permanent `bas_migrate` would outlive its only use, and a rolled-back
run should leave nothing — including no role — behind. It is created inside
the transaction so that both hold at once.

**What it cost.** One defect on the first run against a non-superuser
administrator, which is what Azure's is: `DROP OWNED BY` at the teardown needs
the administrator to *inherit* the role's privileges, and the first version
granted membership with `INHERIT FALSE`. The load succeeded, the teardown was
refused, and the whole thing rolled back — the failure mode the design wants,
observed rather than argued. `GRANT … WITH SET TRUE, INHERIT TRUE` is the fix,
and the comment beside it says so.

**What breaks if you undo it.** Running the COPYs as the administrator makes
the "must not touch" tables reachable by any statement in the file, and the
only thing between a typo and the employee table is a reviewer's eye. The
fingerprint would still catch a change after the fact, but "rolled back
because it changed employees" is a worse place to be than "could not".

---

## 58 · Quiet when fine, loud when broken — and the loud half is what the tests hold

**What.** On 2026-09-30 the BAS screens stopped narrating themselves. A label
says what a number is; it no longer explains the feature, justifies the
design, or describes the screen's own drawing. Concretely: the two
always-rendered check cards on Collection Health — *Station count against
ours* and *No longer reported by the station* — collapse to one muted line,
*Checks: station counts match · no vanished points*, when both pass, and each
comes back as its full card, in its tone, above the hero, when it fails. The
Home tile leads with the state (*No points at risk*, or *3 points at risk* in
a maroon mark) over the newest reading's age, and headroom moved to Collection
Health alone. Units are symbols — °F, %, inWC — from one formatter driven by
the unit column, with the stored value untouched. Every table in the module
scrolls in the same seven-row box. And about a dozen sentences went: *refreshes
every minute while this tab is open*, *a backlog, not a fault*, *dashed
outlines are the gaps the collector recorded and explained*, *not limited to
the window*, *read-only; the question becomes one database query*.

**Why.** That prose was useful while the module was being built — every
sentence was a design decision written where its author would see it — and to
a person running a building it is noise, and noise is how a real warning gets
skimmed past. The test for each sentence was one question: does it stop a
person misreading a **number**, or does it explain the **UI**? The first stays
— *a gap means we were not watching, not that equipment was off* prevents a
real misreading by a real user; *reads as a stuck sensor, not a stable room*
is the product working. The second goes.

*Amended 2026-12-07 (§ 104):* the gap sentence was removed too, by the
owner's decision, under a wider rule - any sentence under a heading that is
the same for every person and every record. The two gap tables' headings
still say *periods we did not collect*.

The check cards are the case worth writing down. They were always rendered,
green included, because a card that appears only when something is wrong
cannot be told apart from a check that stopped running (§ 43's lesson, again).
That reasoning still holds and the line is its answer: the check runs on
every render — `evaluateChecks` is the only place either verdict is decided —
and the line and the card are two renderings of one result. A screen with
neither a line nor a card is a broken screen, not a healthy one. And *pass*
is stricter than *green*: the vanished check fails on a filtered zero with
vanished points elsewhere, so the B7.6 false calm still renders the full card.

**The Home tile's mark is the one place this brushed against § 38.** The
redesign's rule is that decorative colour and semantic colour are disjoint
sets, and the runbook said a Home card carries no state colour at all. The
brief asked for the at-risk headline in red, because a tile that reads calmer
than the screen behind it is worse than one that clashes. The resolution keeps
the rule and satisfies the brief: the **fill** is identity cyan and never
changes with state; the fault is a maroon **mark on** the fill. Cyan is still
never a state, maroon is still never decoration. `tests/home.test.ts` still
asserts `page.tsx` names no tone token; the mark lives in `figure-block.tsx`
and `tests/bas-quiet-ui.test.tsx` asserts it appears exactly when the count is
above zero.

**What it cost.** The diet is cheap; what it must not cost is the failure
states, and so `tests/bas-quiet-ui.test.tsx` drives every collapsed or quieted
element into its unhealthy state and asserts the full loud wording on the
rendered HTML: a station-count mismatch, a vanished point, a filtered zero with
vanished points elsewhere, both checks failing at once, points at risk on the
Home tile. Each collapse was mutated to swallow the unhealthy state too, and
the tests failed by name. `tests/bas-unit-symbols.test.tsx` renders a tile, the
axis label, the tooltip and the per-point table and reads the symbol back.

**What breaks if you undo it.** Adding a sentence back is harmless. Making a
check card conditional on failure *without* the line — "it only shows when
there is a problem" — recreates the indistinguishable-from-broken screen the
cards existed to prevent, and the quiet-UI test fails on the healthy fixture.
Rendering the Home tile from a second at-risk count, or tinting its fill,
breaks the two tests named above.

**Amended 2026-12-10 (§ 110).** The Home tile no longer leads with *No points
at risk* / *N points at risk*; that figure is Collection Health's alone. The
tile's figure is the newest reading's age, and its loud state is that age in
the same maroon mark once it is over an hour old. Quiet when fine, loud when
broken still describes it; what counts as broken on that tile changed.

---

## 59 · The Projects card's number is Collection Health's, and "nothing loaded" had to become sayable

**What.** On 2026-09-30 the BAS module gained a Projects tab and opens on it
(labelled *Dashboard* for a day; the component, route and types still carry
that name, deliberately - see the runbook):
one card per row of `bas_projects`, about three across. Each card is the
project's name, its health in the Home tile's words — *No points at risk*, or
*N points at risk* in a maroon mark — over the age of its newest reading, and
*N buildings · N JACEs*. Collection Health moved from `/bas` to `/bas/health`.
Clicking a card opens Point Explorer with the project set and **no point
loaded**, at `/bas/points?project=<id>&point=none`.

**Why the number comes from where it does.** The card's at-risk figure is
per-state counts over `bas_v_collection_health` filtered on `is_active` alone
— hidden points in — summed in TypeScript by `atRiskCount` over
`AT_RISK_ROLL_RISKS`. It decides nothing itself; the component never sees a
risk state and takes the service's number through the same `basFigure` the
Home tile uses. Four private definitions of "at risk" were found on one
screen on 2026-09-18 (§ 49) and unified; a new screen is precisely where a
fifth appears, because it is the one place nobody is looking for the old
bug. So `tests/bas-at-risk-predicate.test.ts` holds a card to
`getCollectionHealth(viewer, { projectId })` for the same project, from the
fixture that has a point in every horizon state.

Two mutations were run to prove the hold is real. Give the card its own
count — `active_points - risk_ok`, the 18 September sentence's answer — and
three tests fail, all in the predicate file, while the Projects tab's own test
file passes 31 of 31: its fixture has no not-full point, so it cannot tell
the difference. Zero one state on the card alone and two fail, again only
there. That asymmetry is the argument for holding every surface in one file
against one fixture rather than each in its own: the fixture that can tell
is the one that matters, and a surface tested only against a fixture that
cannot is a surface with a hole shaped exactly like the last defect.

**Why the health line is sometimes absent.** A project with no active point
— no JACE yet, or one that has discovered nothing — shows its counts and no
health line. *No points at risk* over zero points is a verdict about nothing,
and § 58's rule was to be quiet when fine, not to be reassuring when empty.
It appears with the first active point; with no readings it reads *No
readings yet*, never a healthy zero. And a project with no buildings is a card
but not a link: the Point Explorer cascade has always offered only projects
that have a building, and answers one that has none with a 404. A card that
leads to a 404 is worse than one that leads nowhere.

**Why `point=none` exists.** Point Explorer's URL is its state — the filters
live in the query string, `app/(modules)/bas/filters.ts` — and an absent
`point` has always meant "the first point the picker offers". That is right for a
bookmark and wrong for a card: someone who clicked *Liberty Center* would see
whichever point sorts first drawn as if they had asked for it, under a URL
that says nothing about a point. There was no value that meant "nothing", so
one was added — `none`, which no id can collide with — and the route turns it
into `selectPoint: false`, the service returns the lists and runs no point
query, and the screen says *Choose a point*. Choosing one replaces it;
changing a level above clears it through the same cascade as before. The card
is a real href, so the back button returns to the Projects tab.

**Why the counts have a guard.** The card query LEFT JOINs buildings and the
health view and groups by project; a join that dropped or doubled a project
would show the wrong number of cards with nothing on screen to notice it by.
The payload carries a joinless `count(*)` of the same projects, and the screen
says so in red when they differ — the `stationsAccountedFor` pattern from the
Points list (§ 45), applied to the one screen where "how many projects" is the
whole point.

**What breaks if you undo it.** Computing the card's number in the component,
or in SQL of its own, is the September defect with a new address; the
predicate test's card case and its source-text guard both fail. Rendering a
health line for a project with no active point fails the dashboard test's
absence cases. Making the card an href for a project with no buildings sends
people to a 404. Dropping `selectPoint` and letting a card arrive with an
absent `point` draws the first point under a URL that never asked for it, and
the "nothing loaded" tests fail.

**Amended 2026-12-10 (§ 110).** The card has no number to hold to Collection
Health any more: the at-risk figure left the Projects cards for everyone.
The predicate test now asserts the opposite of its old card case - that the
card's payload carries no risk field at all. The second half of this
section, "nothing loaded", is unchanged.

---

## 60 · The Projects cards are filled in brand colours, and the colour is allowed to mean nothing

**What.** Same day as § 59, the project cards became filled cards in Home's
`.card--filled` language. Each project takes one of six brand fills —
cyan, orange, teal, pink, purple, gold, in the mark's order — by its place in
**creation order** (`project_id`), through `DECORATIVE_CARD_FILLS` and
`decorativeCardFill` in `lib/module-accent.ts` and `projectFills` beside the
component. All text on a card is full white. The at-risk mark is the Home
tile's maroon box, now with a one-pixel white edge, from one stylesheet rule
(`.card--filled .card-mark`).

**Why creation order.** The cards display org-then-name. Had colour followed
position on screen, a project named *Aardvark Plaza* created next year would
sort first and recolour every other card; had it followed a hash of the id,
two of three projects could share a colour on the day there are three. Rank
by id is stable on every visit, gives a new project the next colour, and
changes nobody else's. The one thing that shifts it is deleting a project,
which shifts those created after it by one — the rarer event by far, and the
colour never meant anything, so nothing is lost.

**Why not red, and why not maroon.** Red is Change Orders' identity on Home,
and the one hue a person reads as an alarm untaught; a project card in it
would say something is wrong about a project that is fine. Maroon is the
mark's colour on every surface. Both are left out rather than argued
legible.

**Why the mark has a white edge.** Measured from the tokens: maroon against
every ink fill is under 2:1, and against purple it is 1.03 — the box would
vanish into the card. On Home's cyan card the same box measures 1.94 and
reads only because its white words do. Here the edge is white, which clears
3:1 against every fill by a wide margin because the fills were chosen so that
white *text* clears 4.5, and the words inside are white on maroon at 9.36. So
the mark never relies on its own colour. A colour-blind reader tells a
healthy card from an at-risk one by the boxed words *N points at risk*
against the unboxed *No points at risk*; the fill tells them only which
project.

**Why full white.** Home's status line is white at 85%. On the ink fills that
measures between 3.8 and 4.1, under AA; the ink tier was derived so that full
white clears 4.5, not tinted white. `tests/bas-dashboard-colours.test.ts`
records the measurement rather than fixing Home, which is a separate
decision.

**What breaks if you undo it.** Deriving the fill from anything but ids —
the mutation run was `decorativeCardFill(pointsAtRisk)` — fails the
"does not change with its health" test and the source-text guard on
`project-colours.ts`. Adding red or maroon to the palette fails the palette
test by name. Putting the mark's colours back inline, or dropping its edge,
fails the stylesheet-rule test. Tinting the text fails the contrast test on
the first ink fill it is measured against.

**Amended 2026-12-10 (§ 110).** The mark now holds *No new readings for …*
where it held *N points at risk*. The fill is still creation order and
nothing else; the mutation was re-run with the fill taken from the reading's
age and the same two tests fail, under their new names.

---

## 61 · A suggestion is a sentence until a person clicks, a bulk change is all or nothing, and the acceptance test is the SQL we did by hand

**Decision.** B8.5 (2026-10-01) put roles and equipment in the UI three
ways: a picker per point through the same strict one-field PATCH as the
label, a bulk endpoint that takes a selection and is all-or-nothing in one
transaction, and name-pattern suggestions that the platform computes on
every read and writes never. The feature was accepted against one test:
the office JACE's 26 active points, classified by hand in SQL on 17
September, reproduced through the routes the UI calls and compared row for
row with a fixture read from the live database.

*(Amended 2026-11-19: § 89 reverses "never auto-apply" for `high`
suggestions only. The automatic assignment pass applies them to points no
person has set; `medium` is still a click, and `Temp1`-`Temp3` still get
nothing.)*

**Why suggestions never auto-apply.** The standing rule from B7: `Temp1`-
`Temp3` on the lab are deliberately unclassified because nobody knows what
they measure, and a made-up role makes the Analyze model answer confidently
about something untrue. A pattern that is right about `VAV-3 120-121_
ZoneTemperature` is still a guess; a guess a human confirms is fine and a
guess written silently is not. So the engine returns a sentence and a
button, the read that computes it is proven to change nothing, and the
mutation that applied suggestions on read with a loosened "Temp" pattern
fails the canon test by name. "Confident" is defined per pattern and shown
on the row: a whole measurement phrase, setpoint words only to setpoint
roles, disagreement is silence, a unit conflict is silence, a role the
vocabulary lacks is silence. The next integrator's `VAV1_ZN_T` gets nothing,
and that is the intended failure.

**Why bulk is all or nothing.** A selection is one statement - "these ten
are zone temperatures on their VAVs" - and nine right points plus one wrong
one is a wrong statement, not nine right ones. Applying what can be applied
leaves a person reconciling a half-applied selection against a list that
no longer matches what they chose; refusing with the count and changing
nothing is recovered from by adjusting the selection and clicking again.
It costs nothing in traceability because a bulk change is one audit row per
point per field either way, with `viaBulk` and the selection size on the
row. The bulk endpoint is also the one place a role and an equipment travel
together, because accepting a suggestion is one human action on both; the
single-point PATCH stays one field per request so one request stays one
audit row.

**Why a role is not cosmetic, and the test says so.** The pairing views
join a measurement to its setpoint from `setpoint_for` and shared equipment,
the unclassified tile is `point_role IS NULL`, the Analyze catalogue lists
roles with counts, and the value-plausibility check (§ 55) judges a measured
quantity by the threshold for its role's kind and judges nothing with no
role. That last one was not on main when B8.5 was built - the branch
carrying it had sat unmerged for ten days - so the B8.5 pull request said no
role-keyed check existed in this repository. It was true of main and false
of the project; § 55 records the landing. Assigning a role moves a point into those verdicts
and clearing it moves it out, and the test asserts that against the real
views rather than a description of them. The one line beside the picker
says so in the words the quiet-UI rule allows: it stops a number being
misread. The catalogue's five-minute cache is dropped on every
classification write; the collector reads none of these columns.

**Why the acceptance test is the one from September.** The plan said it in
so many words: we classified the office by hand first so this feature would
have a known-correct answer. The fixture is that answer, read from live on
1 October. The test does not call the service; it calls the route handlers
with the bodies the UI sends, uses *Apply all* where the suggestions were
confident (17 points, ten VAVs created), creates the RTU and reparents the
VAVs afterwards (the edit the prompt said must be possible), attaches the
16 RTU points in one bulk request selected the way the filters select, and
sets the three remaining roles one at a time. If the routes could not
reproduce something the SQL did, that would be a missing feature, and the
fixture is not the thing to relax.

**What breaks if you undo this.** Write a suggestion on read and the lab
test fails on `Temp1`. Apply a bulk change to the filter or the station
instead of the selection and the "NO other point" test fails by point id.
Drop `.strict()` from the PATCH and `isActive` rides in beside `role`; two
tests fail, one at the schema and one at the route. Let a partial bulk
succeed and the all-or-nothing tests see rows change after a 404. Give the
single PATCH two fields and one request becomes two audit rows with one
cause.

---

## 62 · The two hand-set secrets are references the template knows by name, and the BAS key is copied, never generated

**Decision.** `ANTHROPIC_API_KEY` and `BAS_CREDENTIAL_KEY` reach the
container app from Key Vault by reference (`ANTHROPIC-API-KEY`,
`BAS-CREDENTIAL-KEY`), each behind a boolean parameter that defaults to
false. Neither is a template parameter, secure or otherwise, and the
template never writes either secret. A person sets each value once with
`az keyvault secret set`. The variable names are decided in `lib/env.ts` and
imported by the two readers; `BAS_CREDENTIAL_KEY_VERSION` is a plain value.
Built 2026-09-17 for the Anthropic key, found unmerged on 1 October (the
second such branch that day), re-landed and extended to the BAS key the same
way.

**Why by reference and never a parameter.** `DATABASE-URL` and `AUTH-SECRET`
are generated at deploy time, so passing them on every deploy was natural
(and, since § 70, no longer done - a routine deploy omits them and the
template leaves both alone). These two are issued elsewhere - the Anthropic
Console; the collector's `.env` on the office PC - and a secure parameter
would put them on every deploy's command line and let a blank redeploy
overwrite them. A reference means a routine redeploy never touches the value.

**Why the boolean.** Container Apps resolves every Key Vault reference when
it creates a revision, and a reference to a secret that does not exist fails
the whole deployment rather than degrading to an unset variable. The
parameter is the person saying "the secret is there now".

**Why the BAS key is copied, byte for byte.** Every row in
`bas_station_credentials` was encrypted on the office PC under the
collector's key, and the collector keeps using it wherever it runs. A key
generated for Azure would read every stored credential as `decrypt_failed`,
and re-entering the passwords to make the panel green would re-encrypt them
under a key the collector does not have - collection stops against a
41.7-hour roll horizon. One secret, two systems, one value (§ 57 is the
migration that carries the rows; the runbook's *one secret that lives in two
places* is the rotation).

**Why the version is a plain value.** It is a small integer stamped on a row
when a password is saved so a rotation does not need a flag day; decryption
never reads it. Treating it as a secret would be a second Key Vault entry to
keep in step for nothing.

**Why no new role assignment.** The managed identity holds **Key Vault
Secrets User** on the vault itself, which covers every secret in it. The
deploy-guard test asserts that from the template's grants - one assignment,
vault-scoped, that role id, the app's identity, both references under it -
rather than from a sentence saying so.

**What breaks if you undo this.** Make either a `@secure()` parameter and
the guard fails, and a blank redeploy can wipe the key. Give either a
`value:` instead of a `secretRef:` and the guard fails. Generate a BAS key
for Azure and every stored station login is unreadable the moment the
revision starts. Spell a variable name in a reader instead of importing it
and the guard fails; rename it in `lib/env.ts` without the bicep and the
guard fails. Remove either `env:` entry and two guard tests fail by name -
that mutation was run.

---

## 63 · A boolean point is a state, and the chart has to know which kind it is drawing before it chooses an axis

**Decision.** The Point Explorer reads the value column a point's readings
actually live in, decided from `bas_points.data_type`, and draws a boolean
point as a stepped line between two labelled states - "Occupied" /
"Unoccupied", "Enabled" / "Disabled", "On" / "Off", or "True" / "False" when
nothing says better. The y-axis is those two words and nothing else; the
tooltip and the Latest tile say the word, never the number. Numeric points
are untouched: unit on the axis and in the tooltip through the one
formatter, two decimals and "no unit recorded" when no unit is stored.
String points are recognised (`valueKind: "string"`) and otherwise left
exactly as they were, by decision, until the evidence has been looked at.
2026-10-06.

**What was wrong.** `bas_readings` has `value_num`, `value_bool` and
`value_str`, the collector fills exactly one per row from the oBIX record
type, and every Point Explorer query read `value_num`. A boolean point's 421
rows therefore arrived as 421 null samples: an empty plot under an axis that
read -0.01 / 0.00 / 0.01 (observed by calling `valueAxis([], null)`),
"Latest —", and "Distinct values 0 · Reads as a stuck sensor, not a stable
room" on a point that was working perfectly. The chart had no idea what kind
of thing it was drawing, because nothing told it.

**Where the knowledge comes from, and why there.** `data_type` is written by
the collector at discovery from the history's `#RecordDef` prototype and is
CHECK-constrained to seven values. On live it agrees with the populated
column on all 39 points, and no point has readings in two columns - so it is
the authority, and the readings refine it only when it is `unknown` (the
column default, held by no live point). A declared type is never overruled by
the data: a `real` point with a stray boolean row is a collector defect to
find, not a chart to redraw, and letting the data vote would let the axis
change kind as the window moved. The decision is one pure function,
`valueKindOf` in `lib/modules/bas/value-kind.ts`, used by the service to
pick the SQL expression and carried to the browser as `PointOption.valueKind`.

**Why 1 and 0 in the series rather than a second series type.** A boolean
travels through `TrendPoint.value` as `(value_bool::int)::float8` - NULL stays
NULL - so the break logic, the bucketing, the custom date range and the
zoom are the same code for every kind. The chart alone turns the number back
into the word (`stateWord`), and the only place that is awkward is a
downsampled bucket, where the average is the share of readings that were
true. The tooltip says exactly that - "Occupied 72% of readings" beside a
band of "Unoccupied – Occupied" - and the axis still shows only the two
states, because a bucket average is not a third state. Two state points
with 811 readings between them will not hit the 10,000 cap soon; the path
exists so that when one does, nothing lies.

**Why the state words are chosen the way they are.** The data cannot say -
`value_bool` is true or false. The words come from what the point is FOR:
occupancy roles or names, alarm roles or names, "enable" in the name, then
any status or command role as On / Off, then True / False. Roles before
names, because a role is a person's classification and a name is whatever
the integrator typed. The table is five lines in `booleanStates` and is
meant to be added to.

**Why the tiles changed too.** The chart and the tiles are one screen about
one point. A chart saying "Occupied" above a tile saying "stuck sensor" is
the same false claim in a different box. Average reads "—" for a state - the
database's mean of 1s and 0s is a share of readings, not of time, and a dash
is truer; Range reads the states seen; Distinct values is not judged for a
boolean or string point, because two is the healthy maximum and the numeric
thresholds would call every working one dead.

**Why no second axis.** The question "what happens when one chart shows two
units" has no case: the Point Explorer is one point at a time, and that is a
correctness decision recorded in the component's header since B4. No shared
axis exists to fix.

**What breaks if you undo this.** Draw the boolean with `monotone` and three
tests fail (the line slopes between states, the band slopes, the source
guard). Hand a boolean the numeric axis and six fail - raw, zoomed, bucketed,
a single sample, a mostly-null series, and the gridline rule. Read
`value_num` for every kind in the service and four fail against the real
database, including the undeclared-type fallback. Judge a boolean's distinct
values on the numeric thresholds and one fails. All four mutations were run.
`tests/bas-value-kinds.test.tsx`, `tests/bas-value-kinds-service.test.ts`.

---

## 64 · The readings table is a second path, not a second view of the first one

**Decision.** Point Explorer's trend panel has a *Chart / Table* toggle and
a *Download CSV* button. The table is the stored rows behind the chart —
same point, the same two instants the chart's response carries — newest
first, 200 a page, paged in SQL; the CSV is every row in the range, streamed
in keyset chunks, capped at 500,000 rows and saying so when the cap bites.
Both are served by `lib/modules/bas/readings.ts`, which is not
`getPointExplorer` and imports nothing from `range.ts`: no cap, no ladder,
no `avg()`. Nothing runs until the toggle or the button is used. 2026-10-09.

**Why a second path.** The chart's 10,000-reading cap is a measurement of
what Recharts can draw and zoom under 400 ms (§ 53). It is a fact about SVG
path points. A table does not draw a path and a file does not draw anything,
so applying the cap to them would be applying a measurement to the thing it
did not measure. The alternative — "reuse the explorer and page the trend" —
would hand the table the bucketed series whenever the chart was bucketed,
and the table exists for the moment the chart looks wrong. A table of the
chart's averages is a second drawing of the same guess. The whole value of
the thing is that it cannot agree with the chart by construction; it has to
agree with the database.

**Why instants and not dates.** The explorer resolves a calendar range in
the building's zone, by PostgreSQL (§ 53), and its response carries the
result as `range.from` / `range.to`. The table and the CSV take those two
instants back exactly. Re-deriving the dates in a second place would be a
second implementation of the zone rule to keep in step; taking the instants
means "the same range the chart is showing" is true because it is literally
the same two values. It also freezes a preset's trailing window between page
1 and page 2, so paging a *last 7 days* table does not shift under a reading
that arrived in between. The zone still travels, for display: a row's
timestamp is the chart tooltip's own formatter in the chart's own zone, so a
row and a point match by eye, and the exact instant is the cell's title.

**Why the stored value and not the tooltip's.** The tooltip rounds to the
unit's decimals plus one, because it is a label. The table shows
`72.02734375 °F` — the float32 Niagara sent, whole, with the symbol through
the one formatter — because it is evidence. The CSV goes one step further
and writes `true` / `false` where the screen says *On* / *Off*, and the unit
name where the screen shows the symbol: the file is for tracing a row back to
the database, and a file that repeated the screen's display choices could not
do that. A boolean point's rows on screen are its state words, the same words
as its axis (§ 63), and never a digit.

**Why the cap is honest, and why 500,000.** A silently truncated export is
worse than no export: the person has a file, it looks complete, and the
oldest readings — where the problem they are investigating usually is — are
simply absent. So the server counts first, streams up to the cap, and sends
three headers (`total`, `exported`, `cap`); the button fetches rather than
links, precisely so it can read them, and turns a shortfall into a sentence
in the warning tone with the one action that gets the rest. The number:
under Excel's 1,048,576-row sheet limit with room to spare, so a capped file
cannot be truncated a second time, quietly, by the program most likely to
open it; about 45 MB, which a browser holds as a Blob; and one point at a
one-minute cadence for 347 days, far past any point held today. The platform
never holds the file — 10,000-row chunks, one query each, with the cursor as
the printed timestamp rather than a Date, because a Date keeps three
fractional digits and the column keeps six, and a truncated cursor skips
rows.

**Why `status` is in the file and not on the screen.** It is a real column
and it is always NULL on this extraction path (`BasReading.status`). A file
is for completeness, so it carries the column empty; a screen column that
is always a dash is louder than the toggle, and the brief said nothing may
be. Same reasoning for the seconds: the table's timestamp is the tooltip's
format, and the exact instant is a hover away.

**What breaks if you undo it.** Route the table through `getPointExplorer`
and `tests/bas-readings-raw.test.ts` fails: over the real `points_RoomT`
fixture with the chart's cap at 2,000 it asserts the table holds every one of
the 7,600 raw readings, timestamp and value, while the chart holds 1,600
averages, and that most of those averages are values no reading ever had.
Import anything from `range.ts` into `readings.ts` and the same file's
source test fails. Make the cursor a Date and the two-rows-in-one-millisecond
test fails. Drop the headers or the sentence and the jsdom test fails on the
exact wording. Fetch the table on page load and the "chart view makes no
request" test fails. `tests/bas-readings-table.test.ts`,
`tests/bas-readings-raw.test.ts`, `tests/bas-readings-table-ui.test.tsx`;
`runbook.md` → *The readings table and the chart disagree, or a CSV export
says it was cut*.

---

## 65 · A follow-up carries its own context, and an answer from memory names its source

**Decision.** The Analyze tab's follow-ups work by the browser sending the
newest earlier turns of today's thread with the question - at most six,
24 KB, each cut to question, interpretation, SQL, answer and a sample of up
to twenty rows - and the server staying stateless about it. The model may
answer a follow-up from those rows without a query, and when it does the
result is its own kind, `from_prior`, rendered with the no-query label and a
provenance panel naming the earlier question it read from. 2026-10-09.

**Why the browser sends the context.** The thread already lives in the
browser for a day (§ 64's successor, the thread); a server-side copy would
be a second store of the same thing with a lifetime to reconcile, and
nothing on the server needs it between requests. Sending it makes the
request self-describing - the audit row records how many turns came with
the question - and makes the caps enforceable in one place that cannot be
bypassed: the route validates the shape, bounds every string, refuses an
unknown key and refuses the set by count and by size, so a hand-made body
can be no larger than the screen would send.

**Why an earlier turn cannot be a way around the guard.** It never touches
the database. The planner is shown it inside a data block with the rule
that it is data; whatever SQL the model then writes goes through the same
guard, the same read-only role and the same transaction as a first
question. The test is a planner that obediently repeats a crafted turn's
`DELETE FROM bas_orgs`, twice: the guard refuses both, nothing ran, the
table is unchanged. The prompt is not load-bearing for safety and was not
before.

**Why these fields and these caps.** Question, interpretation and answer
are a few hundred bytes and are what "those" refers to. The SQL lets a
follow-up be a modification rather than a reinvention. The rows are the
hard call: without any, "which of those was worst" needs a new query every
time, which is honest but slow; with all of them a 200-row table is 10 KB
a turn. Twenty rows is the size of the lists people say "those" about -
points, gaps, runs - and a longer table goes as a flagged sample with the
instruction to query rather than guess from it. Six turns and 24 KB is
about six thousand tokens beside a schema block that is cached, so a
follow-up costs roughly what a first question costs. Measured on
2026-10-09 against the live model and the local database
(`npm run bas:analyze:followup-latency`), two runs:

| Question | Earlier turn sent | Result | Time |
|---|---|---|---|
| Points with no reading in 24 h | none | answered, 39 rows | 20.4 s |
| "Which of those has gone the longest?" | yes, 4.3 KB, rows a sample (20 of 39) | answered: a NEW query, ranked | 32.5 s |
| the same words, cold | none | clarify: "which points did you mean?" | 6.3 s |
| Gap hours in 30 days, by point | none | answered, 10 rows | 15.2 s |
| "Which of those had the most?" | yes, 2.4 KB, all 10 rows | **from_prior**, source named | 6.0 s |
| the same words, cold | none | clarify | 6.8 s |
| "How many points had any gap at all?" | yes, all 10 rows | **from_prior**, source named | 12.4 s |

Two things the numbers show. The model follows the partial-sample rule
without being pushed: over the 39-row result it wrote a new query, over
the complete 10-row result it read from memory. And a follow-up answered
from memory is the cheapest thing the tab does - one model call, no query,
no summary - while a follow-up that queries costs a first question plus a
larger plan call. The cold runs are the control: without the earlier turn
the same words are unanswerable, and the model says so.

**Why a from-memory answer is its own kind.** An answer with no query is
exactly the case the no-query label exists for, and `databaseQueried` is
false for it, so the label comes for free. But the label alone says only
what did NOT happen. The source panel says what did: which earlier
question's rows were read, where that turn sits in the thread, and whether
the model had all of its rows or a sample - amber when a sample, because a
"worst" picked from twenty of a hundred and thirty-seven rows is not the
worst. The service refuses a from-memory plan that names a turn outside
what was sent: the model cannot have read it.

**What breaks if you undo it.** Send `priorTurns: []` for a first question
and the thread test fails on the body byte for byte. Drop a cap and the
route test or the thread test fails by name. Let a from-memory answer
through without a source and the UI test fails on the panel's wording.
Route the earlier SQL anywhere but the planner's data block and the
obedient-model test fails on `bas_orgs`. `tests/bas-analyze-prompt.test.ts`,
`tests/bas-analyze-service.test.ts`, `tests/bas-analyze-route.test.ts`,
`tests/bas-analyze-thread.test.tsx`, `tests/bas-analyze-ui.test.tsx`.

### Amended 2026-12-07 - the server keeps the chat, and the browser sends only its id

**Decision.** Everything above about WHERE the context comes from is
reversed; everything about what an earlier turn may DO stands. Each answer
is saved as a turn of a chat in two tables, `bas_analyze_chats` and
`bas_analyze_messages`, private to the person who asked. A follow-up names
its chat and nothing else; the server reads that chat's newest turns, cuts
them to a window - at most 8 turns and 12,000 bytes, each turn its
question, its answer text and its query, **never the rows** - and gives
them to the planner. The `sessionStorage` thread, the `priorTurns` request
field and the twenty-row sample are gone. One mechanism.

**Why the reasoning above reversed.** "A server-side copy would be a second
store of the same thing" was true while a conversation lasted one day in
one tab. The thing asked for - find last week's chat and carry on - makes
the server's copy the only store. And once the server holds the turns,
accepting them from the browser as well would be a second source it had to
trust: the route's caps existed to bound a hand-made body, and with no body
there is nothing to bound. The route refuses a `priorTurns` key outright,
with a sentence that tells a tab from before the change to reload.

**Why no rows, and what it costs.** An earlier answer's rows are the bulk
of a turn and the part that grows without limit; the question, the answer
text and the query are what "those" and "the same for last week" refer to.
Without rows the window's size does not depend on how big a table was, and
a follow-up that needs a figure writes a query for it - which is also the
only way the figure can be checked. The price is the cheapest thing the tab
used to do: a `from_prior` answer can no longer read "which of those rows
was the worst" off a table. It still exists, as an answer from an earlier
answer's WORDS, and its panel always says *Not read again* in amber.

**Why 8 turns and 12,000 bytes.** The bar was that a follow-up with a full
window costs no more than about twice a first question. The window is
input tokens on the plan call and nothing else, so the bar is set by the
cheapest first question - one that ends at the plan call, $0.025 to $0.039
- not by a typical one. Measured live at 16,000 bytes: 1.95x to 2.01x that
case, at 2.54 bytes a token. At 12,000 a full window is about 5,000 tokens,
$0.025: at most about 2x the cheapest question and 1.2x to 1.4x one that
runs a query. Measured on 2026-12-07: first question $0.0678, second
$0.0610, with the window 98% full $0.0802
(`docs/bas-analyze-chats-verification.md` has the runs verbatim). Real
turns are about 2,000 bytes, so bytes bind before turns do; eight is for
runs of short clarifying exchanges.

**Why the window never has a hole.** It stops at the first turn that does
not fit instead of skipping it for an older, smaller one. A window with a
turn missing from its middle reads as a complete conversation and is not;
one that is short at the old end can be described in one sentence, and is:
the planner is told how many earlier turns exist that it was not given,
and told to ask when a question leans on one. No model call summarises the
dropped turns - a summary is a second answer nobody checked.

**Why private even from module admins.** A chat is somebody's working
notes: half-formed questions, a wrong guess, a name typed in passing. The
accountable record - who asked what, and the SQL that ran - is the audit
row, which no chat setting touches and which survives a deleted chat.
Privacy is in the statements, not in a check before them: every query in
`chats.ts` names the session's employee, somebody else's chat answers the
same 404 as one that does not exist, and no function takes a person as a
parameter. The two database roles that have no business there
(`bas_analyze`, whose SQL the model writes, and `bas_collector`) are
withheld both tables by name, revoked by the migration, and the tables are
left out of the dictionary: a model that could read its own earlier prose
back as data would treat it as evidence.

**Why the result is stored as one document.** "Reopens exactly as it was,
at no cost" means storing what the renderer was given. A normalised copy
would be a second contract with the renderer, and every later change to a
result's shape would need a migration of old chats. The rows are capped
(200 rows, 256,000 bytes) and the reopened turn says when fewer were kept.
Reopening imports the store and nothing else: `chats.ts` cannot reach the
model or the Analyze pool, and only `ask.ts` can, for a new question.

**Why saving cannot fail an answer.** The save happens after the answer
exists, and an answer that was paid for is returned whether or not the
write succeeds - marked unsaved, with a sentence saying it will be gone
when the page is left.

**What breaks if you undo it.** Twenty-four mutations were run and each
fails a named test (`docs/bas-analyze-chats-verification.md` § 5). The
ones that matter most: drop the owner from any one statement in `chats.ts`
and the stranger and admin tests fail; let the window exceed its bytes,
walk oldest-first or skip a large turn and the 400-chat property fails;
skip the guard for a follow-up and the crafted-turn tests fail; move a chat
table onto the role's allowlist and the role tests fail; ask anything on
reopen and nine screen tests fail. `tests/bas-analyze-chats.test.ts`,
`tests/bas-analyze-history.test.ts`, `tests/bas-analyze-chats-ui.test.tsx`;
`tests/bas-analyze-thread.test.tsx` is gone with the file it tested.
`runbook.md` → *An Analyze chat is missing, will not open, or a follow-up
does not remember*.

---

## 66 · The template is told which image to keep, because two writers each own half of the container app

**Decision.** `containerImage` in `infra/main.bicep` has no default. Every
template deployment reads the image the app is running and passes it on the
command line; only the very first deployment, when the registry is empty,
passes the public placeholder, explicitly. The parameters file never holds the
image, and the template sets no `PORT` env entry - the Dockerfile's `PORT` and
`EXPOSE` are the one place the port is decided, and `containerPort` must equal
them.

**Why.** Two things write the container app. The deploy workflow runs `az
containerapp update --image`: it sets the image and keeps every other setting
from the running revision. A template deployment sets every other setting from
the file and - because a deployment replaces the whole resource - the image
too. Each path owns half, and neither looks at the other's half. The template
used to default the image to `mcr.microsoft.com/k8se/quickstart:latest` for
the first-deployment bootstrap, the parameters file never overrode it, and the
default was harmless for as long as nobody ran a template deployment after CI
had pushed a real image. On 2026-10-13 somebody did, to turn two Key Vault
flags on, and it produced revision `0000053`: a hello-world listening on
`:80` under probes for `:3000`, `ActivationFailed`. The incident was reported
as a port disagreement, and every port on the revision was 3000 and right;
the image was the drift. The same comparison found the mirror case: the
readiness-probe tuning of 30 September had never reached production, because
the workflow never applies the template's probes.

A required parameter was chosen over the template reading the running image
from an `existing` resource reference. The lookup would be automatic, but it
needs a conditional `existing` resource for the first deployment and depends
on ARM evaluating only the taken branch of `if()`, and neither can be
verified without running a deployment. A missing required parameter fails at
validation before anything is created, which is testable from the file, and
the cost is one `az containerapp show` before each deployment.

**What breaks if you undo it.** Give the parameter a default and the next
routine redeploy puts that image into production silently - the deployment
reports success and the revision fails activation. Put the image in the
parameters file and it goes stale on the next merge, which is the same
failure one step removed. Add a `PORT` env entry to the template and the
workflow path carries it forward, so the Dockerfile and the template can
disagree with nothing to notice. `tests/deploy-guards.test.ts` → *the two
deploy paths cannot diverge on the image or the port* holds all of it: the
mutations were run, and restoring the default or changing the Dockerfile's
port each fails by name. `runbook.md` → *A template deployment fails
activation*.

---

## 67 · Analyze speaks like a controls engineer on a job site, and the rule it must never break is the one about causes

On 2026-10-13 the team issued a voice guideline for Analyze and it was
adopted verbatim as `docs/11-analyze-voice.md`. The readers are
construction workers, site engineers, controls engineers, technicians,
maintenance teams and project managers, and the test is whether the first
can follow an answer that the rest still find useful.

**What changed.** The summariser's rules (`SUMMARY_RULES`,
`lib/modules/bas/analyze/planner.ts`) gained the spec's shape: answer
first, then caveats; problem-identification framing when the rows support
it; engineering detail kept and implementation detail dropped; plain words
with the HVAC terms kept; old data given with its age; next steps only
when they follow from the rows, and never a suggestion to change settings
or bypass a control. The four-sentence cap and the no-bullets rule went,
because a multi-equipment answer needs a short list to be scannable, and
the answer renderer now shows paragraph breaks and `- ` bullets - nothing
else. The planner's messages (clarifying questions, reasons for declining)
and the platform's own no-data and cannot-answer sentences took the same
voice.

**What did not change.** The query, the guard, the read-only role, the
provenance, the evidence panel, the no-query label, the gap warnings, the
audit row, every cap. The voice is a layer over the same facts, and the
plain-language rules of § 65's successor (2026-10-13, earlier the same day)
stay underneath it.

**The rule that is paranoid on purpose.** Section 6 of the spec: a
possible cause is never presented as a confirmed diagnosis. A model that
says "Room 107 has a broken damper" from a temperature reading has
invented a fact, and on a job site an invented fact sends someone to the
wrong part of the building. So the summariser is told to label each
statement as confirmed, suggested, possible or undeterminable, to word a
cause as "could be caused by … the readings don't confirm the cause yet",
and never to name a broken part the rows have not shown; the prompt test
fails the build if that instruction is missing. What the test cannot do
is make the model obey; the evidence panel is what lets a reader check.

**What breaks if you undo it.** Drop the section-6 rule and the answers
drift toward diagnoses nobody measured. Drop the age-of-data rule and a
reading from 29 September becomes "the room is 73 °F" in November. Put the
four-sentence cap back and the ten-room answer becomes a wall of text or
loses rooms.

## 68 · Two modules, two Anthropic keys, and the one that is not the SDK's default name

**Decision.** BAS Analyze reads `ANTHROPIC_API_KEY`; Change Orders reads
`CO_ANTHROPIC_API_KEY`, a second key issued separately in the Anthropic
Console (2026-10-16). Both names are decided in `lib/env.ts`, each module
has its own lazy reader (`readAnalyzeEnv`, `readChangeOrderAnthropicEnv`),
neither falls back to the other, and in Azure each is its own Key Vault
secret behind its own boolean (`CO-ANTHROPIC-API-KEY`,
`coAnthropicApiKeyInKeyVault`), the same shape as § 62. Nothing in the
change-order code calls the API yet - Phase 12 Part D will - so the change
is the door and the wiring, not a call site. *(True when written, on
2026-10-16. Since 2026-10-29 the classifier in `phb-co-engine` is the call
site: § 75. The web app still never reads this key.)*

**Why two keys.** One key is one bill, one rate limit and one revocation.
A BAS key that runs out of prepaid credit (it has, `runbook.md` → *Analyze
says "The model service answered 400" for every question*) would stop a
change-order draft; revoking a key leaked from one module would take the other down
with it. The change-order pipeline is the thing PH+B runs daily and the
Analyze tab is a convenience, and they should not share a failure.

**Why the CO name is not the SDK's default.** `ANTHROPIC_API_KEY` is what
`new Anthropic()` and `anthropic.Anthropic()` read when given no key. If the
change-order variable were that name, the separation would be gone; if the
change-order *client* were built without an explicit key, it would silently
run on the BAS variable with no error anywhere - the one failure in this
design that makes no noise. So the CO reader never falls back, every
`new Anthropic(` under either module must pass `apiKey`, and
`tests/anthropic-key-per-module.test.ts` walks both module trees to hold
both rules on files that do not exist yet.

**What breaks if you undo it.** Alias `CO_ANTHROPIC_API_KEY` to the
`anthropic-api-key` secretRef in the bicep and the deployment is clean and
the pipeline bills to BAS; a deploy-guard test fails by name. Add `??
env.ANTHROPIC_API_KEY` to the CO reader and the blank-beside-a-real-BAS-key
test fails. Build a change-order client as `new Anthropic({ timeout })` and
the source-text test names the file.

## 69 · Needs Review reads one folder as a third identity, and the email it shows comes from the mailbox

**Decision (2026-10-21).** The Change Orders module gained a *Needs Review*
tab that lists the notes the change-order classifier writes into the
SharePoint folder `_needs_review` when it declines to decide. Three things
were decided about how, and each was the less obvious choice.

**A third app registration, folder-scoped.** `phb-platform-co-review`, with
`Files.SelectedOperations.Selected` granted *Read* on the one folder - the
Cost Intelligence pattern (`lib/modules/cost-intelligence/folder-store.ts`),
not `Sites.Selected`. Not the mail app: its Exchange ApplicationAccessPolicy
fence is the one thing that makes application-level `Mail.ReadWrite` safe
(§ 10), and adding a SharePoint consent to it would muddy that story for the
sake of one folder. Not `phb-co-engine`'s identity either: its open request
is for *Write* on the whole `CO Managment Process` tree, which the platform
must never hold. And not `Sites.Selected`, which the earlier note in § 10
named, because it is site-wide - every library and folder on AI Sandbox,
the live Bid Tracker and `_to_classify` included - where the folder grant is
exactly the folder. Production signs in as the new app the same way the mail
app does, through `createGraphCredential` with a different client id, so the
prohibition-7 rules are inherited rather than copied: a secret in production
refuses to boot (`tests/deploy-guards.test.ts` → *the Needs Review app
registration reaches the container without a secret*).

**The email comes from Exchange, not from the item folder.** A note names a
subject and a date, and its filename carries the automation's stamp to the
second and, in brackets, the first eight characters of the email's Internet
Message-ID - checked against all fourteen live notes. The platform already
reads the mailbox, and a mailbox-wide filter by exact subject and day found
every note's message on 2026-10-21. The pairing rule is the **latest message
received at or before the stamp**, after the bracket has narrowed the
candidates to one sender: the stamp is Power Automate's clock after Exchange
already has the message, 45 to 70 seconds later on every note, and the first
draft's "nearest in time" picked somebody else's reply for a pair 72 seconds
apart (`lib/modules/change-orders/review/match.ts`;
`tests/co-review-match.test.ts` keeps that pair).
So the Needs Review tab opens the message through the mailbox's own message
route - the sanitizer, the sandboxed pane and the attachment streaming route
are the Phase 5-8 ones, unchanged - and the SharePoint grant stays at one
folder. It also makes the backlog work: on 2026-10-21 the folder held 14
notes and ONE item folder, because until that day's flow fix the email folder
never moved out of `_to_classify`, and ten of those fourteen have no item
folder anywhere any more. Reading `body.txt` beside the note would have
shown nothing for most of what was waiting. The match is stated as a match
on screen, with the message's own sender and time beside the note's.

**Read-only, enforced in code.** `_needs_review` is a queue folder the
automation owns (`docs/13-needs-review.md` §11), and the standing rule is
that Power Automate moves items between queue folders. The platform reading
the folder changes no prohibition in CLAUDE.md; the platform writing to it is
a decision Phase 1 was told not to make. So the review service has no method
that moves, writes, renames or deletes, every review route exports `GET` and
nothing else, the browser has no button that acts on a note, and
`tests/co-review-read-only.test.ts` holds all three to the source text while
`tests/co-review-service.test.ts` asserts every request on the wire is a
GET. A handled note is moved to `_archive/` by a person in SharePoint, and
the tab notices on its next poll. The count is the number of files named
`NEEDS REVIEW - *.txt` - `.keep.txt` and the item folders are not notes -
and the oldest date sits beside it so fourteen old notes read as a backlog
rather than as a fault.

**Notes are text.** A note is model-written prose that quotes a vendor's
email. It is rendered as escaped text through React text nodes, never
through the HTML sanitizer, which is an allowlist for markup and would turn
"a < b" into "a". `tests/co-review-ui.test.tsx` renders a hostile note and
reads the HTML back.

**What breaks if you undo it.** Put the grant on the mail app and § 10's
fence is no longer the whole story of that identity. Ask for `Sites.Selected`
and the token reads the live Bid Tracker. Read the email from the item
folder and the backlog shows nothing. Add a move to the service and two
tests fail by name - and the next classifier run may find an item in a
folder it did not expect, which is the failure docs/13 §7 took three months
to notice the first time.
## 70 · The two secure parameters are optional, and an omitted one changes nothing

**What it is.** `postgresAdminPassword` and `authSecret` in `infra/main.bicep`
default to empty (2026-10-21). Empty - or whitespace - means *leave the existing
value untouched*: the database server keeps its current administrator password,
the `DATABASE-URL` vault secret keeps its current version, `AUTH-SECRET` keeps
its current version. Non-empty does what it always did: sets the password,
writes a new `DATABASE-URL`, writes a new `AUTH-SECRET`. A routine template
deployment passes `containerImage` and neither secure parameter; the first
deployment and a deliberate rotation pass one or both.

**Why.** Until that day both were required on every deployment, and a required
secure parameter you leave off the command line is prompted for, with nothing
echoed. Whatever was typed was SET, because a flexible-server PUT that carries
`administratorLoginPassword` rotates the password to it. On 2026-10-13 a value
mistyped at that prompt rotated the production administrator password. The
deployment had been run to turn two Key Vault flags on; nothing about it was
meant to touch the database. A parameter whose only safe value on a routine
deployment is *the exact current value, retyped* is a parameter that will one
day be mistyped, and "pass the current values on every run" was the
instruction every document gave.

**Why the decision is made once, in a variable, and not at each use.** The
password is used in two places (the server property and the URL the
`DATABASE-URL` secret is written from) and the session secret in one. If each
use tested emptiness for itself, the three tests could disagree - a server
left alone while `DATABASE-URL` was rewritten with an empty password is the
worst outcome available, because it breaks the running app while looking like
a no-op. `setPostgresAdminPassword` and `setAuthSecret` are the only two
places "was a value supplied" is decided; every use is behind one of them,
and the source-text test counts the uses.

**Why the property is left out, not set to null or empty.** Three shapes were
available for "do not rotate". Sending the current password back would need
the deployer to know it, which is the original problem. Sending `null` or `''`
is a PUT that *carries* `administratorLoginPassword`, and what a provider does
with an empty password is at best a validation error and at worst a rotation
to nothing. Spreading an empty object into the properties leaves the key out
of the request entirely, which is the one form a provider cannot
misinterpret: an update with no password is an update that keeps the password.
The compiled ARM shows it as `if(variables('setPostgresAdminPassword'),
createObject('administratorLoginPassword', …), createObject())` inside a
`shallowMerge`, and the test reads that out of `az bicep build` where the CLI
is installed.

**Why the secrets are conditional resources rather than written with the old
value.** The template cannot read a vault secret's value, so the only way to
"write the same thing" would be to not write. A conditional resource with the
condition false is not deployed: no PUT, no new version, the container app's
reference - which carries no version - keeps resolving to what is there. The
symbolic references (`databaseUrlSecret.name`, `authSecretSecret.name`) stay in
the container app and the worker job so that on a first deployment the secrets
are written before anything references them; ARM ignores a dependency on a
resource whose condition is false, so on a redeploy the skipped secret blocks
nothing.

**Why `DATABASE-URL` follows the password's condition and not its own.** The
URL embeds the password. A deployment that rotates the password must write the
URL in the same deployment or the app is locked out of its own database; a
deployment that does not rotate it must not touch the URL, because the only
URL it could write would carry an empty password. One condition, the
password's, gives exactly those two behaviours. A test asserts the secret is
conditional on `setPostgresAdminPassword` and not on `setAuthSecret`.

**Why `trim()`.** The failure being closed is a value mistyped at a prompt. A
single space is the easiest value to type by accident and the hardest to see
afterwards, and `empty(' ')` is false. Whitespace-only is treated as omitted.
A real password is never whitespace-only, so nothing is lost.

**What breaks if you undo this.** Make either parameter required again and
the first test in the block fails on the missing `= ''`. Write
`administratorLoginPassword: postgresAdminPassword` back as a bare property
and the *absent, never sent empty or null* test fails, as does the compiled
check's count of one mention inside the `if`. Drop the `if (…)` from either
secret resource and the *conditional on their own parameter* test fails; swap
`DATABASE-URL` onto the session secret's condition and the same test names it.
Test emptiness at a use site instead of through the variable and the
supplied-path test, which allows each use exactly one shape, fails on the
line. Put the values back into the routine command in `infra/README.md` and
the README test fails on the block. `runbook.md` → *A template deployment
rotated the database administrator password*.

## 71 · The custom domain is in the template, bound by default, and attached in two passes

**What it is.** `platform.phb1899.com` is a custom hostname on the production
container app (2026-10-21), beside the `azurecontainerapps.io` address rather
than instead of it, with a free Azure managed certificate issued on the
Container Apps environment. It is declared in `infra/main.bicep`:
`customDomainName` (default empty, attaches nothing) and `customDomainBound`
(default **true**). The hostname goes on the ingress as one entry in one of two
states; the certificate is a `managedCertificates` resource on the environment,
conditional on the hostname, validated through the CNAME, deployed after the
app. `authUrl` is untouched by any of it.

**Why in the template.** `az containerapp hostname bind` would have done it in
one afternoon and been undone by the next routine template deployment, because
a deployment replaces the whole container app and a hostname the template did
not know about is not carried forward. That is the `containerImage` lesson of
2026-10-13 (§ 66) applied to a hostname, and the test that holds it is in the
same file.

**Why two passes.** Azure refuses to issue a managed certificate for a
hostname that no app in the environment carries, and the app cannot bind a
certificate that does not yet exist. So the first deployment that sets the
hostname passes `customDomainBound=false` on the command line - hostname added,
certificate issued, nothing bound - and the next routine deployment binds it.
The certificate is named from the app with `resourceId()` rather than a
symbolic reference, on purpose: the certificate depends on the app, and a
symbolic reference back would be a cycle.

**Why the default is true.** The alternative - default false, and the
parameters file carrying `customDomainBound: true` after the first pass - makes
every later deployment depend on a line in a gitignored file. Lose the line
and the hostname silently drops to `Disabled` and answers with the wrong
certificate. With the default true the parameters file carries only the
hostname, the first pass is the one time the flag is typed, and forgetting it
afterwards is the correct state. The same shape as the placeholder image: the
exceptional value is passed once on the command line and never written down.

**Why sign-in does not move with it.** `authUrl` decides where Auth.js builds
its callback, and Entra accepts only the redirect URIs the SSO app registration
carries. Changing `authUrl` to the new hostname before that registration has
the matching URI breaks sign-in at both addresses, so the order is fixed: the
hostname and certificate (this), then Request 5 to Vitis, then `authUrl`.

**What breaks if you undo it.** Bind the hostname by hand instead and the next
template deployment removes it. Flip the default to false and a routine redeploy
unbinds the certificate. Reference the certificate symbolically from the app and
Bicep refuses the cycle; drop the `dependsOn` and Azure refuses to issue. Put
the binding in the example parameters and the guard test names the key. Derive
`AUTH_URL` from the hostname and the same test fails on the line.
`tests/deploy-guards.test.ts` → *the custom domain lives in the template*;
`runbook.md` → *The custom domain answers with a certificate warning*.

## 72 · The nightly dump runs as the administrator, with no password on any command line

**Decision (2026-10-21).** A scheduled Container Apps Job dumps the
production database every night with `pg_dump -Fc` and uploads the file to a
blob container that nothing else writes, as the platform's managed identity.
The job reads `DATABASE-URL` - the administrator's connection, the same secret
the app and the CIP worker read - rather than a backup role of its own. The
script turns the URL into libpq's `PGHOST`, `PGUSER`, `PGPASSWORD`,
`PGDATABASE` and `PGSSLMODE`, unsets it, and runs `pg_dump` with no
connection argument; the two headers that carry a credential reach `curl`
through a config file on stdin. The storage account refuses shared-key
access. Everything is behind one flag, off by default.

**Why the administrator.** The office PC's dump runs as `bas_backup`, a
member of `pg_read_all_data`, and that was the first design here. On an
Azure Flexible Server at PostgreSQL 16 and later the administrator is not a
superuser and holds `pg_read_all_data` without ADMIN OPTION, so it cannot
grant membership of it - *permission denied to grant role* (Microsoft Q&A
1767915; azure-service-operator issue 4639). What is left is granting SELECT
table by table, and that is the exact mechanism that failed the office
backup every night for three weeks in August and September: a migration
added a table, the role had never been granted it, and `pg_dump` died on the
first table it could not read (§ 44's neighbour, *Repointing the collector
also repoints the nightly backup* in `runbook.md`). `ALTER DEFAULT
PRIVILEGES` would cover tables the administrator creates, which is every
Prisma migration, and nothing a different role ever created - a third way to
be incomplete. A dump as the owner of every object is complete by
construction and stays complete through every migration. It also makes
turning the backup on one parameter flip, as asked, instead of a role, a
password and a vault secret first.

**What that costs, and what bounds it.** The job holds a credential that can
write. The image holds `pg_dump`, `pg_restore`, `curl`, `openssl` and one
script; the script's only SQL is pg_dump's reads; the secret is a vault
reference, never printed; and `tests/db-backup-script.test.ts` fails the
build if a `pg_dump` line ever carries a connection argument, a `-H` ever
carries a credential, or `set -x` ever appears. If Azure's administrator
gains the ADMIN OPTION on `pg_read_all_data` - Microsoft said in 2024 a fix
was being worked on - the switch is a role, a password-only vault secret
(the script already takes the connection as separate variables, so a URL
would not even be needed) and one `secretRef`.

**Why the password is kept off every command line even inside a container
nobody can exec into.** Because "nobody can" is a property of today's
permissions, and the execution log is read by whoever is debugging a failed
night, at a distance, in a hurry. A rule with no exceptions is cheaper to
hold than a rule with a reason.

**Why the image is built once by hand and tagged with the server's major.**
Nothing in it is application code, so a per-commit tag would be a value for
a redeploy to get wrong (§ 66). The template names the image from
`postgresVersion`, the Dockerfile's default is held equal to it by a test,
and a `pg_dump` older than the server refuses to run - so the tag, the client
and the server are one number and cannot drift apart silently.

**What was found on the way.** The server's point-in-time retention was
believed to be 35 days and reads 7 on the live server, and the template said
`7` as a literal, so a template deployment would have reset a portal change
silently - the same drift as § 66, in another property. It is a parameter
now, defaulting to the live value.

**Amendment, 2026-12-04: the dump is never held in memory, and the check
that would have said so runs in CI.** The job was turned on on 23 November
and all thirteen executions to 4 December were OOM-killed at the upload.
`curl --data-binary @file` reads the file into memory and then copies it:
1,025 MiB for the first night's 510 MiB dump, measured in the job's image, in
a container that has 1,024. A kill prints nothing, so the log stopped after
`archive readable` with no `FAILED:` line, and nothing alerts on the job, so
nobody was told. The upload is `--upload-file` now - 5 MiB at any size,
measured with the 803 MB of the 4 December dump - every step logs that it is
starting, so a log that stops says where, and a dump under `dbBackupMinBytes`
(10 MB: an empty migrated database dumps to 0.4 MB, the smallest real dump
was 534 MB) is refused rather than uploaded. The floor is deliberately loose.
A refused dump is a night with no backup, so it catches only a dump that
cannot be this database; "smaller than last night" is a person's judgment
and stays one.

It reached production because the end-to-end check, `npm run
db:backup:verify`, had been run once, by hand, against a database whose dump
was kilobytes - and from 27 October could not run at all, its throwaway
database having no pgvector. It now holds the backup container to less
memory than the dump it sends, restores the uploaded bytes with the
runbook's command, needs nothing but Docker, and runs in CI on every pull
request. A property nobody runs is not held.

**"Built by hand" also means a merge does not rebuild it.** The fix reached
the job only when a person rebuilt the image. That is the price of the fixed
tag and it is accepted: the alternative is a workflow that re-pushes the
tag on every merge, pulling whatever `postgres:17-alpine` is that day under a
job nobody watches. It is written at the top of the Dockerfile and in
`runbook.md` → *After a change to the script or the image*.

**What breaks if you undo it.** Dumping as a per-table-granted role brings
back the silent three weeks. Putting the URL on `pg_dump`'s command line
puts the password in `ps` and, the first time somebody adds `set -x` to
debug, in the execution log. Giving the storage account a key gives the
platform its first credential that can leak and never expires. Turning the
flag on before the image is built fails the whole deployment at the job.
Sending the dump with `--data-binary`, or any other `@file` form, brings back
a kill with no message on the night the dump passes half the job's memory.
Tightening the floor to "about last night's size" turns a legitimate shrink
into backups that stop.

## 73 · The audit screen shows account and access events; the table records everything

**The decision.** Since 2026-10-26 `/admin/audit` and the History panel on an
employee's page show four kinds of event and nothing else: an account created
(first sign-in), module access granted or revoked, an administrator added or
removed, an account disabled or re-enabled - each with who did it. Mail
edits, sends, moves and deletes, BAS Analyze questions, point and station
changes, Cost Intelligence runs, profile and position changes and denied
sign-ins are hidden from the screen. Every one of them is still recorded.

**Why.** The admin screens answer one question - who can get in, to what, and
who decided - and the log had grown to fifty-odd action kinds, most of them a
module's own operational trail. A platform admin scanning for "when did Sarah
get Change Orders" was reading past a hundred Analyze questions to find it.
The operational rows have a different reader and a different tool: an operator
with a specific question and SQL, which is how `runbook.md` has always
answered *who sent this* and *who moved that*.

**Why a reader's rule and not a writer's.** `mail.sent` is the only record
anywhere of which person sent a vendor email, because the mail app sends as
itself and Exchange records the application. Hiding that row from a screen
costs nothing; not writing it would destroy the one alibi the system has. So
the list lives in `lib/admin/audit-screen.ts`, is applied by the service to
every reader behind the two screens, and `lib/audit.ts` does not import it -
`tests/audit-screen-scope.test.ts` holds that to the source text, writes one
of every hidden action through the real writer, and reads it back from the
table after the screen has declined to show it.

**Why the filters follow the list.** The *Action* dropdown offers only the
shown actions, and the two person dropdowns offer only people with a shown
row. Phase 10's rule for the dropdowns was that no option may produce an
empty page by construction; a dropdown offering *Message sent* over a list
that never shows one is exactly that. A hand-edited URL asking for a hidden
action gets an empty page rather than the rows, so the URL is not a side door.

**What breaks if you undo it.** Filtering in the page components instead of
the service puts the count, the paging and the dropdowns out of step with the
rows - *"14 events"* over nine lines. Reading the list from `lib/audit.ts`
makes a display preference capable of losing a record. Widening the list to
one module's events because that module wants its history on the screen
reopens the question for every module; the module's own screens, which
Freeze Protection already has, are where a unit's history belongs.

## 74 · The engine's file-access guard reads references and replays real COs, because a list of calls is what failed

**What.** Phase 12 Part B put one interface, `FileStore`, between the
change-order engine and its files, and a test held the extraction: no raw
filesystem call left in `run_workflow.py` or `co_state.py` except the ones
listed with a reason. The third Part C comparison run (2026-10-28), the
first in which the engine ran against a Graph-backed tree, failed every CO on
`sorted(cands, key=os.path.getmtime)`. The guard now has two halves: a static
scan that reads every `Name` and `Attribute` node with import aliases
resolved, and a runtime trap (`tests/fs_trap.py`) that replays the eight
fixture COs through the real engine with every disk-reaching function
wrapped to log and raise when an engine frame names a tree path.

**Why.** The old scan visited `ast.Call` nodes and read `node.func`. That is
the natural way to write "find the calls to X", and it is wrong for the
question being asked, which was "does anything here reach the disk". A key
function, a callback handed to `map`, a function stored under another name
and `from os.path import getmtime` all reach the disk without a call node
whose function is `os.path.getmtime`. The scan also compared spelled names,
so `import glob as _glob; _glob.glob(...)` never matched its own allow-list
entry; that entry had matched nothing since the day it was written, and the
engine's docstring calling the glob "the only filesystem call left" was a
claim nothing had checked. In local mode none of this shows: the store's
disk and the OS's disk are one, so a bypass returns the right answer. It
takes a store whose files are somewhere else to make the line visible, and
that is why Part C exists.

The runtime half is there because the static half, however widened, is a
list of names, and a list of names is exactly what just failed. The trap
needs no list: wrap what can touch a disk, watch the caller's file, and run
the real engine over real inputs. It is proved on itself - the exact pre-fix
function is reinstated for one CO and must be caught - and the eight-of-eight
clean replay is the same evidence the Part B differential rests on.

**What breaks if you undo it.** Narrowing the scanner back to calls lets the
next `key=` or `map(open, …)` through to the first Graph run, where it fails
every CO at once and nothing in local testing predicts it. Dropping the
mutation test lets the trap rot silently: a trap that wraps the wrong
functions passes every replay. Routing the stage directory through the trap
would flag every workbook save, because staging is local by the interface's
own contract, and the first response would be to loosen the trap.

## 47 · The judgment I'd most want to pass on

Three things, none of them technical.

**When a spec and the running system disagree, the running system is right.** True of
Graph, and just as true of the automation. The eleven flows have documented defects —
`/me/` in three of them working by coincidence, Office Scripts in a personal OneDrive,
fixed waits standing in for race handling. All of it is load-bearing and none of it should
be tidied without a specific reason and a plan.

**A rule you can't operationalize isn't a rule.** "Don't break working systems" told nobody
anything until it became a list: eleven flows, four sentinel filenames, one misspelled
path, one Excel file that must never be written by a library. Specificity is what makes a
prohibition followable.

**The failure mode to design against is silence.** It's the thread running through
everything here. A sentinel file saved as `scrub_result (1).json`. A folder tree that
renders collapsed. A conversation group with a false count. An import reporting 12/12
tables reconciled while every timestamp lost its microseconds. A dashboard tile rendering
green because capacity was unknown. Data being destroyed at a station over a weekend
because a laptop was closed.

None of those crashed. When you add something, ask what it looks like when it silently
doesn't work — and make that state visible.

## 75 · The classifier is code with four judgments, every judgment can decline, and the laptop's answers are the bar

**Decision (Phase 12 Part D, 2026-10-28/29).** The `co-response-classifier`
Cowork task — a model reading a 65 KB spec and doing the whole job by hand
each morning — was replaced by `co_classifier/`, in which every rule the
spec states is Python and only four things go to a model: the bid-leader
master-row match when code finds more than one plausible row, the
classification, the Q&A extraction, and the CO match by body inference
when neither the conversation id nor Power Automate resolved it. Each is
behind a switch; a switched-off judgment declines; a judgment may always
decline; every decline is `needs_human` through the Flow 2 route that
already exists. One client, one key (`CO_ANTHROPIC_API_KEY`, never the
SDK's default), one turn, structured output, no tools, a closed schema
and then the candidate-list check — the model picks among what code
supplied or says null, and can name no file, path, recipient or CO the
tracker does not hold.

**Why code first.** The plan assumed the judgment was the work. Reading the
spec judgment by judgment showed that most of the task — the pm_thread
first-check, the conversation-id lookup, the duplicate-key refusal, the
received-count and revision rules, the rename target, the note template,
the locked summary — is a rule written down, which the agent re-read every
morning. A rule in code is tested; a rule in a prompt is hoped for. It also
made every model call small and specific, which is what makes a closed
schema and a candidate list possible at all.

**Why the laptop's own answers are the bar, with three replays each.** The
only definition of "correct" this phase has is what the laptop produced.
Twenty live answers were captured read-only; every step was replayed three
times against them under `docs/phase-12-part-e-equivalence.md` before the
next began, and the one row that stops a shadow run — the laptop declined,
the container decided — never appeared. Three runs because a model
disagreeing with itself is a finding about the prompt, not about the
laptop (Part 4 of that doc); on the one email where it happened, nothing
was tuned.

**Why named divergences rather than silent ones.** Three times the owner
decided the container should answer differently from the laptop (internal
senders, one Q&A entry per commitment, `answers_note`). Each is a dated
section in the equivalence doc, a verdict word in the replay, and a cutover
item in `docs/PHASE-14.md` that updates the live spec and prompt. A shadow
run that failed on them would be measuring the decision, not the code; a
scorer that quietly passed them would be hiding a difference a bid leader
will see on the PDF.

**Why `claude-opus-5-5` at `high`, and no fallback (owner's decision,
2026-10-28; `EFFORT = "high"` and `MAX_TOKENS = 4096` read back from
`co_classifier/constants.py` on 2026-12-07).** `output_config.effort: "high"`, adaptive thinking left at
its default (the `thinking` parameter omitted), structured outputs,
`max_tokens` 4096, non-streaming, no tools, the Python SDK pinned
(`anthropic==2.3.0`), the client built as
`anthropic.Anthropic(api_key=os.environ["CO_ANTHROPIC_API_KEY"])` and
nothing else. The bar is "the laptop is right until proven otherwise", and
the laptop's model is recorded nowhere that could be read. The stronger
generally available tier at `high` effort means a Part E disagreement is
about the prompt or the data, not model capacity, which is the only thing
the window can act on. Cost is not a factor at this volume. Not Sonnet 5.5
yet: probably as good on the label and cents cheaper, and the place to
find out is the Part E window's data, after the window. Not Fable 5.1:
different API behaviour, a 30-day retention requirement, and a price the
task does not need. `stop_reason == "refusal"` is a decline. No server-side
fallback model is configured: a second model answering a classification
silently is exactly what the log would not show. Structured output is
`output_config.format`, because assistant prefill is gone and a forced
`tool_choice` is a 400 on this model.

**What breaks if you undo it.** Let a client be built without `api_key=`
and the pipeline bills to BAS Analyze's key with no error anywhere (§ 68).
Send the full schema to the API and every array field is a 400 at the
grammar (`minimum`, `maxItems`: measured on the first real call). Let the
model name a filename and the next injected email names `Bid Tracker.xlsx`.
Configure a fallback model and a refusal becomes a second model's answer
the log does not show. Drop a divergence from the equivalence doc and the
shadow run's first internal email is a FAIL that is not one. Tune a prompt
on one disagreement and the next replay is the one that moved.

## 76 · The shadow run reads live with an identity that cannot write, and stops itself on one row

**Decision (Phase 12 Part E, 2026-10-29/30).** The shadow run feeds a copy
of the change-order tree from the live one, so something has to read
`CO Managment Process`. It does not read as the engine's app, which holds
Write on the whole site; it reads as a fourth registration,
`phb-co-engine-reader`, whose grant is Read on that one folder, through a
reader (`co_shadow/reader.py`) whose session has no verb but GET, which
addresses the live folder and nothing else — the mirror image of the
store's jail — and which refuses to be built with the engine app's client
id. Every live item it touches is fingerprinted and read again at the end
of the run; a changed fingerprint writes STOP. The copy is written through
the engine's store, rooted on the copy, refusing the live folder by name as
it has since Part C. A STOP file at the copy's root stops the feed before it
reads anything; the collector writes it on the one row the equivalence doc
says stops a window — the laptop declined and the container decided — and
only a person removes it.

**Why.** Every guard in this project is incapacity, not care, and a feeder
kept off the live tree by its own code would be the weaker kind. The grant
makes a write a 403 whatever the code asks; the verb wrapper makes it
unreachable before a request exists; the path rule makes the reader and the
store incapable of addressing the same tree. Three refusals, each enough on
its own. The STOP file exists because the window's one unacceptable outcome
— the container deciding where the laptop refused — must stop the next pass
without anyone remembering to stop it, and because a stop that a job can
clear is not a stop: a person reads the reason, records the finding, and
deletes the file.

**Two smaller decisions that ride with it.** The live tracker workbooks are
downloaded and their tables read in memory, as prohibition 4 reads since
2026-11-30 - the design was the Graph workbook API until it refused the
reader's folder-scoped, app-only read on the first call (*Could not obtain
a WAC access token*), and a download writes nothing and opens no workbook
session, so it cannot reach the table binding the prohibition protects;
undo it and every snapshot fails - and their names
are configuration on the job — the packages spell neither, and the Bid
Tracker guard would refuse them if they did. And the state-prefix rule in
the differ is off by default: the Part B and Part C differentials compare a
state file as the JSON it is, and only the shadow's intake half, where the
laptop's state has moved on through the flows and the copy's has not, turns
the rule on.

**What breaks if you undo it.** Read live as the engine app and the fence
is a line of configuration. Add a verb to the reader and the first bug that
builds a wrong path writes into the live tree. Let a job clear STOP and the
inverted row becomes a line in a report nobody read that morning.

`docs/phase-12-part-e-plan.md` § 2, § 6, § 7; `runbook.md` → *The
change-order shadow run*; `phb-co-engine` → `tests/test_shadow_reader.py`,
`tests/test_shadow_feed.py`, `tests/test_shadow_collect.py`.


## 77 · The report owner is never a recipient row, and five `bas_` tables the model is never told about

**What I did.** Reports (Phase 1, 2026-11-10) stores who receives a report in
`bas_report_recipients` - **additional** recipients only. The owner is not a
row. The sender adds the owner's address from the employee record at send
time, and the recipients API refuses the owner's address whether you try to
add it or remove it (`owner_is_recipient`). The owner always receives the
report, and there is no row whose deletion could change that.

Five of the phase's six tables - definitions, questions, recipients, the
shared library, personal questions - match the `bas_` prefix and hold no
building data: configuration people typed, email addresses, an employee's own
words. They are excluded from `bas_v_data_dictionary` by name, withheld from
`bas_analyze` and `bas_collector` by name, and listed as not moving in the
Azure migration script. `bas_site_occupancy`, the sixth, is building data and
visible to all three.

**Why.** A row-based "owner recipient" is exactly the thing a bulk delete, a
reassign or a careless edit removes, and a report nobody asked for receiving
is a report nobody reads when it says *Action Needed*. The plan asked for the
owner to be "enforced server-side"; a fact derived at send time cannot be
un-enforced by any client, because no client holds it.

The exclusion is the credentials-table lesson applied a fourth time: the
dictionary view is pasted into a prompt, the role scripts refuse an object
they have not been told about, and every `bas_` table is therefore a decision
to make rather than a pattern to match. A model told about a table it is then
refused writes a query that fails and reports it could not answer; telling it
nothing is the honest schema.

**What breaks if you undo it.** Make the owner a row and the first "clear
recipients" removes them. Drop a table from any one of the lists and that
script refuses to run - which is the point, and the reason `phb-bas`'s own
read-only role script will stop at its gate until it learns the six names
(`runbook.md` → *Reports (Phase 1)*).

`docs/bas-reports-tab-plan.md` §A, §D1, §D7; `lib/modules/bas/reports/`;
`tests/bas-reports-routes.test.ts`, `tests/bas-schema.test.ts`.

## 78 · One UI kit for every module, and the kit knows no colour

**What I did.** Cost Intelligence arrived (PR #64) with a component kit of its
own under `app/(modules)/cost-intelligence/ui/`, and Freeze Protection (#78,
#108) copied most of it and added form fields, an empty state and a callout.
On 2026-11-10 the two became one kit at `components/ui/` - the Cost
Intelligence components verbatim, Freeze Protection's additions folded in -
and the module paths became re-exports, so neither module's views moved and
both render what they rendered before. `tests/ui-kit.test.tsx` pins that at
the markup: the module path IS the kit's function, not a copy; the class sets
of every default are the strings the module shipped with; Freeze Protection's
five tone words render the kit's five tones byte for byte.

Change Orders' chrome was then moved onto it: the tab bar, the pane headers,
every button, the Draft pill, the Conversations / All messages control, the
three dialogs, the review list. Its reading pane, the draft editor, the body
renderer and the attachment flow were not touched - the same test refuses the
kit in those four files - and neither was any of its colours.

The kit has two properties, both enforced by that test. It carries no
behaviour: a component takes values and callbacks, and the view owns the
handlers. And it carries no colour: every value is a platform token or
`--module-accent`; no kit file holds a hex value, a Tailwind palette colour,
a module key or an import from `lib/modules`. The one exception is
deliberate and small: the three fills a button may take (the platform's button
red, white, the danger ink) and the five tones a state may take (ok, warn, bad,
draft, muted) are platform decisions, recorded once, in the kit.

**Why.** Three modules had three buttons, two pills and two eyebrows, each a
little different, and the next module was about to add a fourth set. A
module-local kit is right for a module's own vocabulary - Freeze Protection's
funnel, the Change Orders folder tree - and wrong for a button, because a
button that differs between modules says nothing except that two people wrote
it. The two-register rule (§ 39) is about *content*: the reading pane stays
quiet because a vendor's email competes with it. It was never a reason for the
module's own furniture to differ from the next module's.

Colour stays out of the kit for the reason the module header exists
(`components/module-header.tsx`): a control reads `--module-accent` and never
learns which module it is in. The moment a kit component took a `module` prop,
every colour decision would be made twice, and § 38's separation of decorative
from semantic colour would have a second place to go wrong.

Change Orders kept its colours because the request was a physical restyle, and
because the one place the kit's palette and the module's disagree is a
distinction worth keeping: the confirm in its three dialogs is the platform
accent, or maroon for a delete, never the red of the Send button. Nothing in
that module that is not Send may look like Send, so those three buttons take
the kit's shape by hand and keep their own fill.

**What breaks if you undo it.** Write a button in a view and it drifts the
first time the kit changes. Name a colour in a kit file and the build fails.
Delete a module's `ui/` re-exports and its views stop compiling - the path is
a courtesy, not a second kit. Put a `module` prop on a kit component and the
module header's rule is gone.

`components/ui/`; `docs/07-conventions.md` → *UI*; `tests/ui-kit.test.tsx`;
the before/after screenshots in `docs/design/shared-ui-kit/`.
## 78 · Code computes, the model narrates: every number on a report page is read from a finding, and a flagged sensor is a Data Health row and nothing else

**What I did.** Reports (Phase 2, 2026-11-10) splits a report's work in
two. The engine - TypeScript, deterministic, tested with synthetic series
whose answers are known - resolves the scope, measures coverage, decides
what applies and what is monitored, runs the analyses, compares with the
previous run and rolls the status up. Every finding it produces carries its
evidence: the actual value, the expected one, the duration or the percent,
and when. The model is called once per rendered section, is handed those
findings as a data block, and returns a status sentence and, per finding by
index, a likely cause worded as likely and a next check. Its answer is
validated against a closed schema and matched to the findings by index; it
cannot add a finding, drop one or change a number, because the renderer
(`render.tsx`) reads every number from the finding's evidence and never
from the prose. The call is estimated before it is made and the run stops
at the budget, partial and saying so; a declined call leaves the section's
evidence standing.

Before any equipment question runs, Data Health runs, and every point it
flags - offline, stale, flat, outside its physical range - is withheld from
every other question. A flat sensor is one row under Data Health, not a
zone that was in band all week.

**Why.** A report is read by someone who may send a truck. The spec's whole
structure is numbers under persistence rules and thresholds, and numbers
are the thing a language model is worst at keeping straight across a page:
a model asked to write the report would, sooner or later, state a percent
that is not in the data, and nobody would know which one. Giving it only
the wording of a finding the code already made bounds the damage to a
wrong *cause* - which the page labels as likely and the reader checks - and
never a wrong *fact*. It also makes the model optional: the run with no key
is the same report without sentences, and the suite proves the engine with
a fixed narrator and no model at all.

The exclusion is the plausibility lesson applied to a second consumer. On
the office, VAV-8's zone temperature has read exactly 70.5 °F for weeks.
Offered to the comfort question it is a perfect zone; it is a dead sensor,
and the comfort question was built never to see it. Data Health first is
the ordering that makes every later "in band" a claim about a live reading.

**What breaks if you undo it.** Let the renderer take a number from the
narrative and the first transposed digit is on a page with the company's
name on it. Let a flagged point through to the equipment questions and a
dead sensor becomes the best-behaved zone in the building. Call the model
per finding instead of per section and a weekly report at nine sections
costs many times more for the same words. Drop the estimate before the
call and a mis-set budget is discovered by the bill.

`lib/modules/bas/reports/engine/` (`run.ts`, `narrative.ts`, `render.tsx`,
`analysis/data-health.ts`); `tests/bas-reports-render.test.tsx` (*takes
every number from the evidence*), `tests/bas-reports-engine.test.ts`
(*keeps the flat point out of the comfort section*);
`docs/bas-reports-phase-2-verification.md`.

## 79 · Not Applicable is what the building has; Not Monitored is what it trends

**What I did.** The plan's wording was "classify equipment from roles
present: hydronic if `*_valve_cmd`, DX if `compressor_*`". The engine
decides *applicability* from equipment type first - a boiler, chiller or
plant row makes the hydronic questions apply; an RTU, split system, CRAC or
VRF row makes the DX questions apply - and from roles only as a second way
in. Whether an applicable question is *monitored* is then decided from
roles and coverage, the missing groups named, a present but short one
labelled *(coverage N %)*. Both outcomes are on the run page; neither
touches the status.

**Why.** The office has a rooftop unit with no compressor point trended.
By roles alone the DX questions would be Not Applicable there, which reads
as "this building has no DX cooling" - false, and the kind of false that
hides an unmonitored unit forever, because Not Applicable is the one
outcome nobody is asked to fix. Not Monitored with *compressor status or
stage command* named is a work order.

**What breaks if you undo it.** Classify by roles alone and every
unmonitored unit leaves the report as Not Applicable, which is the opposite
of what Jim's checklist asks the first remote building to show. Fold a
coverage shortfall into "missing" and the next person trends a point that
is already trended.

`lib/modules/bas/reports/engine/inventory.ts`;
`tests/bas-reports-analysis.test.ts` (*applies the hydronic questions to
nothing on a DX-only building*, *a coverage shortfall is a miss*).


## 80 · The report worker runs under tsx, not a compiled build

**The decision.** The two BAS Reports jobs (Phase 3) run their scripts the way
the laptop runs `npm run bas:report:run`: `npx tsx scripts/bas-reports-worker.ts`
and `npx tsx scripts/bas-reports-scheduler.ts`, from an image that copies the
repository and compiles nothing (`Dockerfile.bas-reports`). The Cost
Intelligence worker already runs this way; this entry says why it was kept
when the alternative was weighed.

**Why it was weighed at all.** Run 1 on the development database failed with
*React is not defined* (PR #112): the report template is JSX, and tsx's
esbuild reads this repository's `jsx: "preserve"` - Next's requirement - as
the classic transform, with no React in scope. Next and vitest both use the
automatic runtime, so no in-process test could see it. The fix is a
`@jsxRuntime automatic` pragma on the template, and
`tests/bas-reports-worker-render.test.ts` spawns tsx on the engine's own
render and holds its HTML byte for byte to vitest's. A compiled build for the
image would have been another way out: `tsc` or esbuild with `jsx:
react-jsx`, and `node dist/...` in the container.

**Why tsx won.** One loader, everywhere the engine runs: the laptop's dev
script, the worker in Azure, and the test that proves the render. A compiled
image is a fourth transform of the same source - a second tsconfig or a
build flag that only the image uses - and the thing that went wrong in run 1
was precisely a transform the tests did not exercise. The loader test is
load-bearing only if production runs the loader it spawns. With tsx in the
image, the test, the dev script and the job agree by construction, and
`tests/bas-reports-jobs.test.ts` goes further: it runs both scripts as child
processes under tsx against the test database, so the worker's entry point
and its loader are exercised on every CI run. The cost is a second or so of
startup per execution for esbuild to transform the sources, and an image
that carries TypeScript rather than JavaScript; at one execution per run and
a handful of runs a week, neither registers.

**What breaks if you undo it.** Switching the image to a compiled build
without extending the loader test to the compiled path brings back the one
class of failure that cannot be seen from inside vitest: a transform
production uses and no test does. If a compiled build is ever wanted - for
startup time at hundreds of runs an hour, say - the user's own condition
applies: extend `tests/bas-reports-worker-render.test.ts` to render through
the compiled artefact too, in the same CI run, before the Dockerfile changes.

## 82 · Inline images are served through a signed link, not a cookie

(§ 81 is the Reports questions checklist, on its own branch at the time of
writing.)

**The decision.** A `cid:` image in a message body is rendered through
`/api/modules/change-orders/messages/{id}/inline-images/{attachmentId}?exp=…&sig=…`:
a link the grant-gated message route writes for each inline image it finds
among the message's attachments, signed with HMAC-SHA256 under a key derived
from `AUTH_SECRET`, good for an hour. The image route (`withInlineImageLink`)
checks the signature and the expiry and consults no session. The bytes come
through the same `downloadAttachment` the download link uses, the type is
decided from the bytes (five raster formats; SVG and everything else refused),
and the response is `inline`, `nosniff`, `no-store`, with a sandboxing CSP of
its own. The sandboxed reading pane is unchanged, and its document's CSP names
the platform's origin plus the message routes' path - the one same-origin
destination a body can now reach - rather than `'self'`, which an opaque origin
cannot satisfy.

**Why not the obvious route.** The obvious design is an `<img>` pointing at a
route behind `withMailbox`, same auth as everything else in the module. It
cannot work, and the reason was measured rather than reasoned: the pane is a
sandboxed iframe without `allow-same-origin`, so its origin is opaque, and in
Chrome and Edge an `<img>` inside it goes out as `Sec-Fetch-Site: cross-site`
with **no** `SameSite=Lax` cookie - which is what Auth.js sets. The same
`<img>` in the top document, or in an unsandboxed frame, carries the cookie.
The probe was sixty lines on 2026-11-12: a Node HTTP server that sets a Lax
cookie on its one page, that page holding an `<img>` of its own, an
unsandboxed srcdoc frame with one, and a frame with the pane's exact
`sandbox` attribute with one, headless Chrome and then Edge opening it from a
fresh profile, and the server logging which `/img` requests carried the
cookie and what `Sec-Fetch-Site` they declared. A cookie-gated route would
answer 401 to every image in every message.

**Why not the other two.** `allow-same-origin` on the frame makes the cookie
flow and removes one of the three layers between a vendor's markup and the
platform's origin (message-body.tsx: sanitizer, sandbox, CSP). The sandbox
would still forbid script, but a sanitizer bypass plus a browser bug would
then land in the platform's origin rather than an opaque one, and the frame's
own requests would carry the viewer's credentials wherever a body pointed
them. Inlining the bytes as `data:` URLs keeps every layer and was the design
the runbook had already declined: it puts every image into the message JSON,
every time the message is read, on the one screen where vendor content meets
a send button; a blob: URL fails for the same reason a cookie does - Blink
checks a blob URL's origin against the requesting document's, and an opaque
origin can request none.

**What the link is and is not.** It is a capability to read one image of one
message for an hour, minted only after the viewer passed the grant check,
carried only inside a document that sends no referrer. The attachment id is
part of what is signed, so a link cannot be pointed at another attachment, and
the key is derived with a purpose label, so the session secret is never used
as a MAC key directly. It is not a session: it cannot list, move, send or
read anything else, and the route it reaches consults the session for nothing
- a test holds that `auth()` is never called. Rotating `AUTH_SECRET` voids
every link in every open pane at once, which is harmless.

**Two Graph facts that shaped the service, both verified live.**
`hasAttachments` is `false` on a message whose only attachments are inline
images, so the attachments are read whenever the body contains `cid:` and not
only when Exchange says so. `contentId` lives on the `fileAttachment` subtype
and is selected as `microsoft.graph.fileAttachment/contentId`; a bare
`contentId` fails the request with 400, and so does casting the collection.
Exchange also gives ordinary attachments a Content-ID, so a reference is
matched only against attachments whose declared type is an image - and the
route still decides from the bytes, because the declared type is the
vendor's.

**What breaks if you undo it.** Put the image route behind `withMailbox` and
every inline image is a 401 broken-image glyph, in every message, with no
error in any pane - the request happens inside the frame. Add `'self'` to the
document's CSP instead of the origin and nothing loads either. Serve the
declared content type and an SVG attachment opened directly runs script in
the platform's origin. Drop the `cid:` test on the body and the mail filter's
banner icons go back to dashed boxes on every inbound message, because
Exchange reports those messages as having no attachments.
## 81 · A report's questions are a checklist, a preset is a label, and the only cap is the module's

**What I did (2026-11-12).** The editor's Questions section keeps its
segmented control - *Standard weekly*, *Daily critical-site*, *Custom* - and
makes each tab a checklist over ONE selection. A preset's tab lists that
preset's questions grouped by section, each with a box ticked from the
shared set, with its own *Select all* and *Clear* that act on that tab's
questions only; Daily is a subset of Standard, so a tick on one shows on the
other, and switching tabs changes nothing. *Custom* lists My questions with
boxes, the custom questions on this report with a *save for reuse* tick,
and the box to type one. The count at the right of the tab row is the whole
set and *Show selected* lists it in report order. The selection is saved
whole with the report and stored in one order - shared in library order,
then the owner's own, then typed. `preset_key` stays on the definition as a
label of the preset whose *Select all* was last used, kept while the shared
selection still matches that set and cleared by the service the moment it
does not; it restricts nothing, and the `preset_locked` refusal and the
per-question add / remove / reorder routes are gone. The per-report cost
budget and time cap are gone too: one row, `bas_report_settings`, holds the
module's safety ceiling - $10.00 and 25 minutes per run by default - edited
by BAS module admins from the Usage page (Reports → Usage, or Settings →
Usage, the same view at a second route under a Settings bar drawn like
the Reports bar, both as data on one shared shape) and read by the engine
for every run; the two definition columns are dropped and the create / update APIs
refuse the keys with 400. The Usage page itself was a Phase 1 placeholder
that said *There have been no runs* without asking; it now reads
`bas_report_runs` on the same components as Cost Intelligence's *Usage &
cost*, which moved to `components/ui/Usage.tsx` for both modules to share.

**Why.** Phase 1 made the presets locks because the spec's twenty questions
are meant to compare week to week and building to building, and a lock
seemed the way to keep them whole. In use the lock was the obstacle: the
first real request was "the standard weekly plus two questions of mine",
and the only route to it was clearing the preset, losing the label, and
adding questions one call at a time on a saved draft. A checklist gives the
same twenty in the same order with one click, and the label survives
exactly as long as it is true - the service judges the shared selection
against the preset's set on every save, so the Scheduled list's *Standard
weekly health report* under a report is a fact about its questions, not a
memory of a button. Custom questions do not count against the match, on
purpose: they are what the person added to the standard, not a departure
from it. *Select all* is not a preset click and earns no label, for the
same reason - the label says what was chosen, not what happens to coincide.

The first cut that day was a flat list of all twenty with four buttons
above it. It was reversed the same day for the three tabs, because the two
named reports are things people talk about by name - "the standard weekly",
"the daily" - and a tab shows each as the report it is, six or twenty
questions under its own name, where a flat list shows one undifferentiated
twenty and makes the presets into buttons. What survived the reversal is
the part that matters: one selection behind every tab, so the tabs are
views and never modes, and nothing is lost by looking.

The per-report budget asked every author to decide a dollar figure they had
no basis for, and a report's author is not the person who pays the bill.
What the module needs is one ceiling no run may pass, set by the people who
see the spend - which is why it lives on the Usage page, beside the figures
it bounds, and nowhere else. The ceiling is read when a run executes, not
when it was queued, and stamped on the run so the record says what applied.

The placeholder was the honest page on 10 November and a false one by the
12th; the lesson is the Projects-cards one again: a screen that reports a
number must read it. The Usage service carries the same joinless count the
other BAS lists do, and the page goes red when the tallies and the count
disagree.

**What breaks if you undo it.** Put the lock back and the first mixed
report is impossible again. Let the client set `preset_key` and the label
becomes a memory. Move the ceiling back onto the definition and every
author decides a number for the company's bill; drop the 400 and an old
editor believes it set a cap it did not. Read the ceiling at queue time and
an admin's change waits an unknown time to apply. Replace the Usage query
with a placeholder and the page lies within a day.

`lib/modules/bas/reports/service.ts` (`resolveSelection`, `setSafetyCeiling`),
`lib/modules/bas/reports/ceiling.ts`, `lib/modules/bas/reports/usage.ts`,
`prisma/migrations/20261112150000_bas_reports_safety_ceiling/`;
`tests/bas-reports-routes.test.ts`, `tests/bas-reports-usage.test.ts`,
`tests/bas-reports-ui.test.tsx`; `runbook.md` → *Reports: the safety
ceiling*, *The editor's Questions section is a checklist*.

## 82 · Ten points that stop at the same minute are one finding, and a data problem is Watch until Jim says otherwise

**What I did (2026-11-12).** The first production run of the office
report listed ten points as *No readings* since the same minute on the
same station, one row each, and the page read as ten faults. Data Health
now clusters the points on one station whose last readings fall within
fifteen minutes of each other and, at three or more, carries them inside
ONE `collection_stopped` finding: the rows stay in the table, under a block
that says how many stopped, when, and that they count once; the subject is
`station:<id>@<minute>`, so the fingerprint keys on the station and the
minute the first point stopped; and the narrative is told it is one event
and asked to name the causes in order - the device network trunk from the
JACE to its controllers, the histories stopped on the station, the
collector. A point that never reported, or that stopped alone, stays a row
of its own. Every member is still excluded from the equipment questions.

The same run rolled the building up to *Watch* with ten of twenty-six
points out, and that stays. Jim's spec gives Data Health no status line in
its template and no share-of-points or duration rule; its three status
words are about equipment. A test pins Watch so that the first change to it
is a decision, not a drift.

The page changed around it: *Equipment types found* now lists the
equipment types by count and a *Classification* line carries Step 1 per
unit; every Data Health row and every Summary finding shows the model's
likely cause and recommended action; a Not Monitored section is its badge
and one line pointing at the inventory; the footer is the spend and the
duration, with no limit.

**Why.** A reader who sends a truck reads a table of ten identical rows as
ten jobs. The signature of one stop - one station, one minute - is in the
data and the code can see it; the model cannot be trusted to merge ten
findings into one (it may not add or drop a finding, by § 78), so the
merging had to be the engine's, before the narrative, with the status and
the counts following the one finding rather than the ten. Fingerprinting
on the station and the minute is what makes the same stop *Still open*
next week and a second stop on the same station *New*: a fingerprint on
the station alone would make every later outage the same open item
forever.

Keeping Watch is the same discipline as § 79: a severity rule the spec
does not state is a rule I would be inventing, and it would decide whether
somebody drives to a building. The honest state is Watch with the question
on record.

The rest is the difference between a label and what it labels. "Equipment
types found: economizer" was a true sentence about the wrong thing; "0 of
70" counted checks under a word that means points. A report that will be
compared week to week by people who did not build it cannot carry a line
that means something other than it says.

**What breaks if you undo it.** Flatten the incident back into rows and the
status counts the same outage ten times, the summary's three findings are
three of its rows, and the narrative writes ten likely causes for one
event. Fingerprint it on the station alone and outages never clear.
Decide a severity threshold here and the next person reads it as Jim's.
Print the limit beside the spend and the page claims a per-report budget
the editor no longer has.

`lib/modules/bas/reports/engine/analysis/data-health.ts`
(`INCIDENT_WINDOW_MS`, `INCIDENT_MIN_POINTS`, `INCIDENT_CAUSES`),
`inventory.ts` (`equipmentTypesFound`, `classificationText`),
`wording.ts`, `render.tsx`, `narrative.ts`;
`prisma/migrations/20261112200000_bas_report_findings_station_incident/`;
`tests/bas-reports-analysis.test.ts` (*groups points on one station that
stopped together*, *rolls ten of fourteen interval points offline ... up
to Watch*), `tests/bas-reports-engine.test.ts` (*a period after the data
stopped*), `tests/bas-reports-render.test.tsx`; `runbook.md` → *Data
Health lists ten identical "No readings" rows*, *Data Health rolled up to
Watch with half the building offline*.

## 83 · The PDF is the page printed, Chromium lives in the job image, and a render claims by writing its failure first

**What I did (2026-11-13).** Reports' Phase 4, the PDF half. After the
engine stores a run's page, the worker prints that same `report_html` with
headless Chromium - Playwright's, installed into `Dockerfile.bas-reports`
at the version the lockfile pins, with a launch-and-print check as the
image's unprivileged user so a browser that cannot start fails the build -
to a Letter PDF with the report's name and period in the header, page
numbers in the footer and Figtree embedded from `app/fonts`, and stores the
bytes on the run as bytea with five columns beside them, each held to
`pdf_status` by a CHECK. A render is queued the moment the page is stored
and by *Retry PDF* on a failed one; the worker job's scaler counts queued
renders; a worker takes one by setting it to `failed` with a sentence
saying a render started at this time and has not finished, and overwrites
that with `ready`. A failed render never touches the run. The run page
carries *Print* and a red *Download* in the bar's actions slot, the
Freeze Protection pair; the list carries a *PDF* column. Every
`basReportRun` read in the app is a `select` that leaves the bytes out,
and the web app's import graph never reaches the module that launches a
browser.

In the same change, the spin guard: the scheduler's pass fails a run
queued for an hour and never claimed, a run lost twice, and a render
queued for an hour, each with an error naming what happened and what to
do, so the scaler's count returns to zero.

**Why.** One rendering: the plan's decision, because a screen and a PDF
that disagree are two reports, and the model's prose is already held to
the findings by § 78 - a second renderer would be a second place for a
number to come from. The browser in the job image and nowhere else,
because the web app never prints, and 400 MB of Chromium in the image that
serves pages is 400 MB of attack surface and cold start for nothing; the
graph test is there because "never" has to be checked, not remembered.

The claim that writes its failure first is the honest shape for a step
that can die without a word. A `rendering` state needs a heartbeat and a
reaper to be true, and a worker killed by memory under Chromium would
leave it forever. Writing "started and has not finished" and overwriting
it on success means the row is true at every instant a person can read it,
and *Retry PDF* is the only recovery there is, offered exactly when it is
needed. A failed render never failing the run follows from what a PDF is
here: a copy of the page, for sending; the page and the findings are the
record.

The `select` rule is arithmetic: a few hundred KB a row, two hundred rows,
every ten seconds, per open tab. A global `omit` on the Prisma client was
tried first and retyped every `PrismaClient` parameter in the codebase; a
select per read, with a test walking every read, costs nothing at runtime
and nothing in types.

The spin guard sits in the scheduler because the worker is the thing that
is broken when it is needed. On 2026-11-12 the scaler restarted a worker
that could not boot every 45 seconds all night against one queued run: the
count the scaler reads never fell, because only a worker reduces it. The
scheduler is the job still running in that state, so it is the job that
takes abandoned work out of the count - and the test runs the template's
own scaler query, read from `infra/main.bicep`, so "returns to zero" is
the real predicate and not a copy of it.

**What breaks if you undo it.** Render the PDF from a second template and
the two drift on the first change to one of them. Put Chromium in the web
image and every revision carries a browser it never uses, with the graph
test failing to say so. Replace the claim-writes-failure with a `rendering`
state and a worker killed mid-render leaves a render that reads "in
progress" forever, with no Retry. Let a failed render fail the run and a
browser crash deletes a week's findings from the Reports list. Read runs
with `include` and the list pulls every PDF on every poll. Move the spin
guard into the worker and the night of 2026-11-12 happens again.

`lib/modules/bas/reports/pdf/` (`render.ts`, `jobs.ts`, `naming.ts`),
`queue-guards.ts`, `worker.ts`, `scheduler.ts`, `runs-service.ts`
(`loadRunPdf`, `retryRunPdf`), the two routes under
`app/api/modules/bas/reports/runs/[runId]/pdf/`,
`app/(modules)/bas/reports-run-actions.tsx`, `Dockerfile.bas-reports`,
`infra/main.bicep` (the worker's scaler query),
`prisma/migrations/20261113090000_bas_report_runs_pdf/`;
`tests/bas-reports-pdf.test.ts`, `tests/bas-reports-queue-guards.test.ts`,
`tests/deploy-guards.test.ts`; `runbook.md` → *Reports: the PDF*, *Reports:
a run is stuck or failed*.

## 84 · Every question is on the report in its own words, and a question that found nothing says what it checked

**What I did (2026-11-13).** The rendered report lists each question a
report carries as a sub-heading in the spec's words inside its section -
*Q3. What percent of occupied hours did each zone hold within ±2°F of
setpoint?* - with its answer directly beneath: the findings it raised, or
one line from the analysis's own numbers when there were none, or the
reason it did not run with the points it lacks. The inventory keeps its
building lines and nothing per question - its bullets and its count went,
because a thing said once under its heading need not be said again above
it; the Summary heads its halves with the spec's first two questions; cleared findings are
grouped under their question; a custom question is its text over its note.
The analysis functions return the headline numbers the positive line needs
(how many zones, the lowest share in band; how many units, the most hours
outside schedule; how many points judged), and the engine stores them in
the question's metrics beside what the question needed, so the page is
derived from the document, and a document from before this change renders
with the library's words for the same keys.

**Why.** The first production run was read by someone who knew the spec by
number, and the page assumed everyone would: *Q3 (Space Comfort): missing
…*, *Q6 could run but has no analysis yet*, a Not Monitored section that
said *see Point Inventory*. A PDF goes to people who have never seen the
spec's table. A reader who has to look up what Q3 is does not look it up;
they skim the chips. Putting the question on the page is what makes the
thing under it an answer.

The positive line is written from numbers rather than as a stock phrase
for the reason every number on the page comes from a finding (§ 78).
*Nothing found* is a claim about how hard the question looked, and *All 10
zones judged held setpoint for at least 95% of occupied hours* is
checkable - it names the count that would be wrong if a zone had been
quietly skipped, and the skipped ones are listed beside it. A report that
says *Good* without saying what it judged is the plausibility lesson
again: a dead sensor is the best-behaved zone in the building until
someone asks how many zones were judged.

The library as the fallback for old documents, rather than a migration of
stored JSON, because the document is the record of a run: the words a
question had when it ran are stored from this change on, and a run from
before is rendered with the words the library holds now - the spec's,
verbatim, held to the migration by a test - which are the words it had.

**What breaks if you undo it.** Drop the heading and the PDF is a list of
chips keyed by numbers nobody has. Replace the positive line with a stock
sentence and a question that judged nothing reads the same as one that
judged everything. Number the heading without the Q and the two schemes -
sections 0-9, questions 1-20 - collide on the page: *3. VAV* is a section
and *Q3* is a question, and the prefix is what keeps them apart.

`lib/modules/bas/reports/engine/render.tsx`, `wording.ts`, `run.ts`
(`needs`, `summary.questions`, the headline metrics),
`analysis/comfort.ts`, `analysis/schedules.ts`;
`tests/bas-reports-render.test.tsx`;
`docs/design/bas-report-question-layout/`; `runbook.md` → *Every question
is a sub-heading on the report, and what the line under it means*.

## 85 · Every number a question judges by is either the spec's or chosen in one file, and a function never guesses past what its points prove

**What I did (2026-11-16).** Questions 6-18 are thirteen pure functions
over the units the inventory already qualified, one shape for all of them
(`analysis/common.ts`), each returning its findings, the units it skipped
with the reason, and the headline numbers its one-line answer prints. Every
threshold they apply is a named constant in `analysis/thresholds.ts`,
marked SPEC (the library text's figure, used exactly) or CHOSEN (the spec
leaves it open) with its reason, and `CHOSEN_THRESHOLDS` lists the chosen
ones, held to the file by a test that reads the source. Three judgments
went further than "pick a number":

1. **Q12 judges only while the unit calls for cooling.** The library's
   required points for Q12 are Jim's - OA damper, OAT, RAT - and they
   cannot tell an economizer at minimum in its deadband (correct) from one
   at minimum while compressors or a cooling valve run (the fault). So the
   function needs a cooling point the row does not name, and a unit
   without one is listed as not judged with that reason rather than judged
   on a guess. The row was left as Jim wrote it.
2. **The DX questions apply by Step 1, not by type alone.** The library's
   type list for Q15-Q17 includes `ahu` (an air handler can be DX), so a
   hydronic air handler made the whole DX section read Not Monitored on a
   building with no compressors. Now a unit is DX when its points say so or
   its type is a packaged DX type, and Q18's gas or electric heat likewise.
3. **A fan's first 15 minutes are not judged** (Q9, Q10), and a compressor
   trend coarser than five minutes is not judged for short cycling (Q15).

**Why.** The spec's first rule is that a false alarm costs a truck roll,
and each of the three is a place where the data looked like an answer and
was not one. An economizer at minimum on a mild afternoon with no cooling
call is the deadband working. A hydronic air handler "missing compressor
status" tells the reader the building has DX it is not trending, which is
false. Every morning's cold start misses a ±1.5 °F band for ten minutes,
and the spec's own "two or more days" rule turns that into a recurring
finding on every unit in the building. A 15-minute trend cannot show five
starts an hour, so "no short cycling" from it would be a claim the data
cannot support - not judging it, and saying why, is the honest answer.

The numbers live in one file, split SPEC from CHOSEN, because the next
argument about a finding will be about a number, and the person having it
needs to know in one place whether it is Jim's or ours. A chosen number
that drifts from what the runbook prints is a report nobody can audit; the
test that reads the file's comments makes the list and the code one thing.

**What breaks if you undo it.** Drop Q12's cooling-call rule and every
economizer that rests at minimum between calls is a Watch, weekly, on
every building. Apply DX by type alone and Phase 7's checklist item - the
hydronic building leaves the DX section out - fails on any building with
an `ahu`. Remove the settle time and Q9 and Q10 raise a finding on every
unit that starts every morning. Inline a threshold in a function and the
list in the runbook is wrong without anything failing.

`lib/modules/bas/reports/engine/analysis/` (`common.ts`, `thresholds.ts`,
`vav.ts`, `air-handlers.ts`, `hydronic.ts`, `dx.ts`), `inventory.ts`
(`applicableUnits`); `tests/bas-reports-phase5.test.ts`,
`tests/bas-reports-phase5-building.test.ts`; `runbook.md` → *Reports: a
VAV, air handler, plant or DX finding looks wrong, or a unit reads "Not
judged"*.

---

## 86 · A report's planner questions run on the Analyze tab's own path, after the narrative, shown and never tracked

**What I did (2026-11-16).** Reports Phase 6 made planner questions run.
Steps 4-9 of an Analyze question moved from `analyze/service.ts` into
`analyze/core.ts`, unchanged, and both the tab and the report engine call
that one function. A report's question gets the same guard, the same
read-only role, the same provenance and the same no-data rule as a
question typed on the tab; what differs is around it - no rate limit, no
`bas.question_asked` row (the run stores the question, SQL and outcome),
and a fixed context in the plan call's user turn.

**Why a separate file and not an export of `service.ts`.** The report
worker must not import `lib/env.ts` (§ 80's amendment: it parses the web
app's boot schema on import, and the worker died on it), and `service.ts`
reads the environment through `analyze/env.ts`. `core.ts` reads nothing but
its arguments. `tests/bas-reports-jobs-env.test.ts` walks the worker's
import graph and boots it with only the template's variables.

**Why after the narrative.** The ceiling is shared. The computed findings
are the report; a custom question is an addition. Run in D3's order, a
report with ten planner questions could spend the ceiling and leave the
findings without their likely cause and next check. Run last, the
planner gets what is left and says by name what it skipped.

**Why checked after, not only told before.** The plan call is told the
building, stations and period, and that no one can answer a clarifying
question. Prompts get ignored (the planner's own header says so), so the
platform compares the provenance it computed with the context and prints
an amber note for a point on another building or a different period. The
`bas_analyze` role is still what stops a read of a report table; a test
asks the planner for `bas_report_runs` and the database refuses it.

**Why shown, never tracked.** A planner answer is model-written SQL and
model-written prose. A fingerprint over that would say an issue "cleared"
when the model phrased it differently. So the answers carry no marker, no
finding row and no part in a status, and the section says so once.

**Why the estimate is a history average.** The narrative estimates from
prompt length; a planner question's cost is mostly the schema block and
whatever the model writes, which prompt length does not predict. The
counters on the run (`planner_asked`, `planner_cost_usd`) give the
average over the last 20 runs that asked any, and a starting $0.25 before
there is any (above the dearer of the two measured office questions). A
CHECK holds the planner's cost within the run's, which is also what
caught a mutation that dropped the planner's cost from the total.

**Why the page shows only the answer (same day, twice).** The first
version printed everything the Analyze tab shows; the second still
printed a table and a provenance line; in the office's run both buried
two answers. A report is read by somebody deciding what to do about a
building, often from the PDF. So the page and the PDF carry the question
and the planner's prose - which already names the numbers that matter -
and two amber lines, each the platform's verdict that the answer may not
mean what it reads as: the note for another building or period (it may be
about the wrong thing), and the coverage shortfall (a number in it
describes less of the period than it says). The shortfall was in the
panel for one revision and came back to the page at the owner's direction
the same day, which is where the Analyze tab has always kept it. The
rest is behind a button on the web run view for whoever wants to check
the planner's work. The summariser's own coverage paragraph is
split off at display time by a conservative pattern rule, because the
answer is stored as one string and the stored document is not rewritten.
The button is a slot the web page fills rather than a flag on the
template, so the static render the worker prints has no way to include
it, and a print rule covers the web page's own Print.

**What breaks if you undo it.** Duplicate steps 4-9 and the report and
the tab drift on what "no data" means. Import `service.ts` from the
engine and the worker boots the web app's environment. Run planner
questions first and a large custom list can starve the narrative.
Fingerprint planner answers and New / Cleared becomes a measure of the
model's wording.

## 87 · Report email: the worker is the only sender, one message per address, behind a gate of its own, on the Change Orders credential

**What I did (2026-11-17).** The email half of Reports Phase 4. A ready
PDF writes the run's delivery rows (owner first, from the employee
record; then the recipient rows), unique on (run, email), and the worker
sends one `sendMail` per row from `controlls@phb1899.com` as
`phb-platform-bas-mail`. Three attempts on a 1- and 5-minute backoff,
then *Failed* and Resend. `BAS_REPORTS_ALLOW_SEND` gates it.

**Why this does not break prohibition 1.** Prohibition 1 is the
change-order system's safety model: vendor mail from `changeorder@`, one
human, one draft. This is a different mailbox, a different app whose
Exchange policy refuses every other mailbox, and a decision the owner
made in the plan (§A *Sender*, §D5) - a scheduled report to the people
who asked for it. Nothing here can reach `changeorder@`: the mailbox is
this module's configuration and the app's policy is the fence at Exchange.

**Why the worker and never the web app.** One sender is one place to
gate, log and test. Resend and Send to me write rows; the scaler counts
due rows, so they still go within seconds. A test holds `sendMail` to one
file and the mailer's importers to the worker's path.

**Why a gate of its own, set explicitly.** `PHB_ALLOW_SEND` is the change
orders' and has been `true` since 2026-10-14; reusing it would open report
email the moment the code deployed. The new gate is written on every
template deployment from a boolean, so it is never absent (which would
read as shut, silently) and never hand-typed. Shut, the worker marks rows
*Not sent* in one statement before any claim, and the mailer refuses again
before any request.

**Why `sendMail` and no message id.** Request 7 grants Mail.Send only: the
app may send as the mailbox and may not read or write its items, so the
draft-then-send the Change Orders module uses is not open to it, and
`sendMail` answers 202 with no body. The row keeps Graph's request id; the
message carries `X-PHB-Report-Delivery: <delivery id>` for a trace. The
price: a worker that dies between the 202 and the database write sends
that one message again after the lease. Asking for Mail.ReadWrite to close
that window would widen the app's grant for a rare duplicate of a report
email - not worth it.

**Why the shared `lib/mail/`.** The worker's import graph must never reach
`lib/env.ts` (§ 80), and the Change Orders credential imported it at the
top. The mechanism - assertion in production, secret on a developer
machine, a secret in production refused - moved to `lib/mail/credential.ts`
with `production` passed in, and the middleware chain to
`lib/mail/graph-client.ts`; Change Orders keeps its file names, its
MailError vocabulary and every test unchanged. A second copy of the
credential path would be two places for prohibition 7 to drift.

**Why rows are written at PDF-ready and not at run end.** The plan sends
after the PDF exists; writing rows earlier would mean a row waiting on a
render that may fail. A failed render writes none, and Retry PDF's success
writes them then.

**What breaks if you undo it.** Send from the web app and the gate has two
homes. Reuse `PHB_ALLOW_SEND` and production starts mailing reports the
day this merges. Drop the unique key and a repeated worker mails everyone
twice. Read the owner from a recipient row and a removed row silences the
owner. Copy the credential instead of sharing it and the next
prohibition-7 fix lands in one of the two.

## 88 · A point's name proposes; a person confirms a preview; the server recomputes before it writes

CEI's JACE carries the equipment in 334 point names (`V4_22/SpaceTemp`,
`AHU_7/DA_T`). Settings -> Points now derives a unit per prefix and a role
per suffix token, and applies either to a whole station in one action
(2026-11-19). Six decisions hold it together.

**The preview is recomputed, never trusted.** The equipment confirm sends
rows by key with a name and a type, never point ids; the suggestions confirm
sends point ids, never roles. The service derives the rows and suggestions
again from the database with the same functions the list used, and refuses
the whole request (`preview_stale`) when they no longer match. A route that
took point ids and roles from the browser would be a second bulk endpoint
without the bulk endpoint's checks.

**Fill, never overwrite.** Both actions write a half only where it is NULL,
in a conditional `updateMany` inside the transaction, through the one write
path (`applyClassificationIn`). A point a person classified after the preview
loaded is left as they left it. The bulk form and the pickers keep their
overwrite: a person choosing a value means it.

**The whole tail, not the last underscore.** The request said "the suffix
after the slash or last underscore". `DA_T`, `OA_T`, `RA_HUM` and `DA_SAP`
all contain an underscore, and their last segments are `T`, `T`, `HUM` and
`SAP`. A token is the whole text after the prefix with its separators
removed, compared exactly, so `RA_CO2` is not `CO2` and `OA_Humidity` is not
a bare `Humidity`.

**The equipment decides discharge air.** The vocabulary's
`discharge_air_temp` is a terminal unit's and `supply_air_temp` an air
handler's, and the reports read them that way. Mapping `DA_T` to discharge
everywhere, as asked, would have put an AHU's supply air under the terminal
role. The class comes from attached equipment first, then the name's prefix,
and unknown is silence.

**Two levels, and only `high` goes in bulk.** Abbreviations are shorter than
phrases, and some (`SAP`, a bare `CO2` on an unknown unit) are probably
right and worth a look. `medium` is shown and applied one row at a time; there
is no `low`. Every B8.5 phrase pattern is `high`, and the office's 17
suggestions are unchanged.

**An I/O module is not equipment.** `XTM_109/AHU_7_FinalFilter` belongs to
AHU_7; the module is offered only for points that name nothing else, unticked
and untyped. Spellings that differ only in separators (`AHU_7`, `AHU-7`) are
one unit by `equipmentKey`, and so is existing equipment, so the preview
cannot create a near-duplicate of a unit the building already has.

**What breaks if you undo it.** Trust the preview and a stale tab attaches
points somebody re-filed a minute ago. Overwrite and the action erases hand
work. Read the last underscore and every abbreviation in the request reads as
`T`. Map discharge air without the equipment and the AHU questions in the
reports find a terminal's role on an air handler. Bulk-apply `medium` and a
return-air CO2 becomes a space CO2 on every unit at once.

## 89 · High-confidence names are applied by the platform; a person's choice outranks it for good

**Decision.** From 2026-11-19 the platform assigns roles and equipment by
itself. Every pass of the BAS Reports scheduler job ends with an assignment
step (`lib/modules/bas/auto-assign.ts`) that, for each collected point no
person has set and that is missing a half, creates the equipment a
high-confidence name prefix implies and applies every high-confidence
suggestion; *Run assignment now* runs the same function for one station. A
new column, `bas_points.assignment_source`, records who decided: `'auto'` for
the pass, `'manual'` for any person's write through Settings, NULL for
nobody. The pass never writes a `'manual'` point, fills only empty halves,
and leaves `medium` for a person.

**This reverses § 61, deliberately, and only for `high`.** § 61's reason was
that a guess written silently makes the Analyze model and the reports answer
confidently about something untrue. That still holds for a guess. What
changed is that `high` stopped being one: after two rounds against real
names, a `high` suggestion is a whole phrase or a token that names one role
on the equipment it is on, and on CEI's 334 names and the office's 32 the
pass writes nothing a person disagreed with - the office test runs the pass
over the September names and requires every value it writes to equal the
hand classification, and `Temp1`-`Temp3` to stay untouched. What it is NOT
is silent: one audit row per point with the pattern and its sentence, an
*Auto-assigned* filter, a count on the station row. And the cost of NOT
assigning grew: CEI is 334 points, the report judges nothing without a role,
and a person clicking through 327 obvious ones is how the other seven - the
ones that need a decision - get missed.

**Why `medium` stays a click.** A medium suggestion is the token's most
likely meaning with a reason to look (a bare `CFM` on a unit of unknown
type, a filter recorded as a number). Writing it would be § 61's silent
guess. It stays on the row under *Needs a decision* as a one-click choice.

**Why one column protects the whole point.** Two NULL halves look the same
whether nobody has looked or a person cleared them, so the halves alone
cannot tell the pass what it may fill. One column, not one per half: a
person who touched a point is the person who finishes it, and the pass not
filling the other half of a `'manual'` point costs one click, where filling
it against their intent costs a wrong judgment nobody notices. Every write
through `applyClassificationIn` - the pickers, the bulk form, a suggestion's
*Apply*, and #133's two previews - stamps `'manual'`, because each is a
person's action. The rule lives in the pass's `UPDATE`, not only in its
plan, so a person's write that lands between the pass's read and its write
wins.

**Why "needs a decision" ignores who touched it.** The question a person
asks is "which points does nothing judge?", and the answer is the collected
points with no role. A deliberate "no role" already exists - the
vocabulary's `unclassified`, "reviewed, not mappable" - and clearing a role
means "nobody has looked". So Settings -> General, the Points filter and the
report's Point Inventory all count `is_active AND point_role IS NULL`, one
predicate (`pointNeedsDecision`).

**Why another station's equipment is not attached to.** Equipment is
matched by `equipmentKey`, and two JACEs in one building can each have a
`V1_01` that is not the same box. Equipment already carrying another
station's points is left to a person; the role half still applies.

**Why in the scheduler job.** It already runs every fifteen minutes with
nothing but `DATABASE_URL`, which is all the pass needs; a new job would be
new infrastructure for a few hundred milliseconds of work. The pass is
environment-free because the job's import graph must be
(`tests/bas-reports-jobs-env.test.ts`), so it cannot drop the web app's
Analyze cache: a scheduler-written role reaches Analyze within five minutes.
The step runs after the reports and a failing station fails the execution
without stopping the others.

**Why the missing roles were mapped, not added.** The request named
`damper_position`, `oa_damper_position`, `airflow` and `airflow_sp`, which
the vocabulary does not hold. Its own descriptions cover them -
`vav_damper_cmd` is "commanded terminal box damper position", the rule the
B8.5 Outside Air Damper pattern already follows; `supply_air_flow` is the
role the Reports VAV questions read - and a role is added to the vocabulary
deliberately, not to fit a token.

**What breaks if you undo it.** Drop the `'manual'` check and the pass puts
back a role a person cleared, every fifteen minutes. Apply `medium` and a
bare `CFM` on an air handler becomes a box's airflow. Attach to another
station's unit and a zone on one JACE pairs with a setpoint on another. Run
it from the web app instead of the job and a building nobody opens in
Settings is never assigned. Remove the audit row and a role nobody chose is
untraceable to the name that produced it.

## 90 · The collector's role: tables by name, sequences by default, and a pass that a refused write cannot end

**Decision.** From 2026-11-19 `scripts/setup-bas-collector-role.sql` grants
USAGE and SELECT on every sequence the collector's tables own - including
`bas_data_gaps_gap_id_seq`, which it had withheld - and sets `ALTER DEFAULT
PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO
bas_collector`, so a sequence the administrator creates later is granted
without a re-run. Tables are still granted by name and never by default. The
script lists the six tables the collector writes with the migration that
created each, and `tests/bas-collector-grant-guard.test.ts` fails the build
when a migration recreates one. Run without a password, the script re-asserts
grants and leaves the password alone. In phb-bas the same day: the collector
checks its grants before contacting any station, a refused write fails one
point and never the pass, every run row it opens is closed, and the task
exits 3 when the database refused anything. Collection Health warns when no
pass has completed in two poll intervals, whatever the filter.

**Why.** From 6 to 19 November 2026 every collector pass died on
`permission denied for sequence bas_data_gaps_gap_id_seq`. The script had
withheld that grant on the belief that the collector never inserts a gap; it
does, whenever a station has overwritten records past a checkpoint. Because
the belief was written into the script's proof - which failed if the grant
existed - every run of the script removed it. Nothing failed until the first
new loss, and then the collector's error handling turned one point's refused
INSERT into thirteen days of skipped points and stations, with run rows left
`running` and nothing on Collection Health saying so. No migration was
involved; `runbook.md` → *The collector stops on "permission denied" for a
bas_\* table or sequence* has the account.

**Why the default privilege is for sequences only.** § 31's reason for naming
every table still holds: a default table grant would hand the collector the
next table Prisma creates, credentials or report recipients included. A sequence grant reaches no row: USAGE and SELECT
let the role draw a number and read the last one. The exposure is that the
collector could burn an id or learn a counter; the protection is that a
migration which recreates a table the collector writes cannot strip the
sequence its INSERTs need. Default privileges apply only to objects created by
the role that set them, so the script must run as the login migrations run as
- the administrator, in production - and its proof checks the entry exists.

**Why the proof now checks what the collector does.** The old proof checked
one INSERT and one sequence and asserted the gaps sequence was absent: it
proved a boundary the collector could not work inside. Now it checks INSERT and
UPDATE on all six written tables and USAGE on every sequence they own, read
from the catalog, so the script cannot pass while the collector would fail.

**Why the collector exits 3 rather than 0 on a `partial` pass with a refused
write.** A refusal does not heal itself - a grant, a constraint, a dropped
connection - and the scheduled task's last result is the one signal on the
office PC a person might glance at. `partial` for an incomplete point or a
short horizon still exits 0, as before; only refused writes change the code.

**What breaks if you undo it.** Withhold a sequence the collector's INSERTs use
and the first time it needs it every pass stops at that point. Drop the default
privilege and a migration that recreates `bas_data_gaps` does the same until
someone re-runs the script. Turn the proof back into a single spot check and a
missing grant passes it. Let a database error escape `sync_point` again and one
point ends the pass for every station behind it, leaving `running` rows and
no record. Narrow the Collection Health banner by the filter and an outage
disappears from the building someone happens to be looking at.

## 91 · A point is judged against how often it actually reports, and an unknown history is a line of its own, never a risk figure

**Decision (2026-11-20).** Point Explorer, Collection Health, the Projects card,
the reports and the collector's roll guard judge every point against two
numbers where nobody has entered them from Workbench, each labelled where it is
used:

- **The expected interval**: `collection_interval_s` when entered; else the
  median gap between the readings, when the gaps are even (the collector's own
  `spacing_kind` rule: ten gaps, four in five within a tenth of the median) -
  over the range on screen, and stored nightly-ish by the scheduler's pass as
  `bas_points.measured_interval_s`; else none. A **break** is a gap over twice
  the expected interval, or over four hours with none. One summary line, the
  five longest, *Show all*.
- **The assumed capacity**: `bas_points.capacity` when entered; else
  `bas_stations.assumed_capacity`, 500 by default (Niagara's standard), editable
  per station in Settings. The horizon in `bas_v_collection_health` is the
  measured full-buffer span, else capacity × interval as configured, else as
  *estimated* (either half not entered); `capacity_source` and
  `interval_source` say which.

And the at-risk figure changes membership: `roll_horizon_unknown` leaves
`AT_RISK_ROLL_RISKS` for a muted line of its own, *history size unknown*, and
`short_horizon` - a horizon under four collector polls - joins it, red.

**Why.** CEI_JCI_N2: 334 interval histories reporting every 30 minutes, nothing
entered. The 15-minute break floor drew about 280 breaks a week per point, one
line each; the absent capacity made every point `roll_horizon_unknown`, which
the one predicate counted: *334 points at risk*, of which none was. A warning
that is always on teaches people to stop reading it, which is how a real one is
missed - the reason § 48 split `buffer_not_full` out of unknown in September.

**Why the measured interval is its own column and never
`collection_interval_s`.** The 2026-09-18 rule (`add_bas_shortest_full_span`):
a derived guess must not look like a fact read from Workbench. The measurement
is NULL for exactly the change-of-value trends that rule protects, and the
page says *measured* beside it.

**Why an assumed capacity may call a buffer full.** A count of 500 against an
assumed 500 might be half of a real 1,000-record buffer; its span is then
half the real horizon. The error runs towards warning, never towards calm, and
an entered capacity always wins. What must NOT hold an assumption is the
stored minimum: the collector writes `shortest_full_span_s` only from an
entered capacity, and infers a `roll_overwrite` gap only from the configured
`roll_horizon_s`, so nothing permanent rests on 500. The view computes the
assumed-capacity span live, every read.

**Why the at-risk figure keeps `at_risk`, `data_lost` and `never_collected`
beside `short_horizon`.** The request said short horizons should be "the only
case" in the figure. Taken literally that drops the states that say the
collector has fallen behind or never read a point - the 6-19 November outage
would have read *0 at risk of data loss* on every card. The figure is "a real
roll risk the horizon or the collector shows"; only the unknown left it.

**Why the trend summary may not invent a number.** It is the report rule
(§ 78, *code computes, the model narrates*) applied to prose that has to carry
numbers: the stats are computed and rounded in code, and every number in the
reply is checked against them; a reply that fails twice is withheld and the
card says so. Every call is a row with its cost, so the Usage page and the
safety ceiling see all of them; the cache is keyed by point, range and newest
reading so the same data is never paid for twice.

**Why compare mode shares an axis only for one recorded unit.** The reason the
explorer was one point at a time (B4): 55 °F and a bare 12.8 on one scale look
like the same quantity. Two points with the same recorded unit share the left
axis; anything else - including two unitless points - gets a right axis
labelled with its own unit, and the legend says which line is which. The
comparison is limited to the same JACE and loads through the same function as
the point, so the two lines cannot be drawn by two rules.

**What breaks if you undo it.** Fall back to a fixed break floor and an
interval trend nobody configured becomes a wall of breaks again. Put the
unknown state back in the at-risk list and a station nobody has documented
reads as hundreds of points at risk, over the one predicate's own test. Let the
collector persist a span judged against an assumed capacity and a 1,000-record
buffer is stuck at half its horizon forever. Let the summary through without
the number check and the one sentence a person quotes is the one the data does
not contain.

## 92 · A via-parent station is collected through its parent and shown under it; Hidden means "not building data"

**Decision (2026-11-20).** Two halves, one cause.

1. **Via-parent stations are collected** (phb-bas, `collector/targets.py`). A
   station set to *via parent* is read from its parent's oBIX history space,
   `/obix/histories/<its Niagara name>/`, on its DIRECT ANCESTOR's connection -
   address, login, certificate pin - found by walking `parent_station_id`
   until a `direct` station. Its points, runs, checkpoints, gaps and
   roll-guard verdicts are its own row's. A chain that never reaches an active
   direct station is MISCONFIGURED: named, a failed run against its own row
   every pass, never a silent skip. On the platform every JACE list orders
   such a station under its parent with its own last pass
   (`orderStationTree`, one function for Collection Health, Point Explorer
   and the Reports station picker); its Settings card says *Collected through
   <parent>* where the login block was, and its Edit form offers the names
   and the parent only.
2. **Hidden leaves analysis.** `bas_points.is_visible = false` now also
   leaves reports, the Analyze catalogue and the stuck-value check, as well as
   the browsing screens; it stays collected and stays in every data-loss
   figure. Set per point (the *Shown* box) or on a selection (*Hide N
   points…*), audited per point as `bas.point_visibility_changed`.

**Why.** Production registered CEI_AHU_7, CEI_AHU_8 and CEI_PLANT under
CEI_JCI_N2, and the collector read only direct stations - three registered
stations, never collected, and each card asking for a login it would never
use. Collecting them exposed the second problem: CEI_JCI_N2 keeps its own
local copies of CEI_AHU_7's histories (`AHU_7/*`), which log 0. Flat by
construction, every one of them is a stuck sensor to the plausibility check
and a zero to every report and question - while the real values sit on
CEI_AHU_7.

**Why the parent's pin, login and address, and never the child's.** The
collector never opens a connection to a via-parent station (D12: that needs
obixDriver-rt and a commissioning upgrade on each JACE). The bytes on the wire
are the parent's certificate, so the parent's pin is the only one that can
mean anything; a fingerprint or login stored on the child would be a claim
that something checks it.

**Why the parent's clock and version are not written onto the child.** The
connection's `/obix/about` answers for the parent. Imported records keep the
source station's timestamps, so the parent's offset says nothing about them,
and a Niagara version recorded on the child would be the parent's. Nothing is
written rather than the wrong machine's numbers.

**Why MISCONFIGURED is red and never "awaiting".** A via-parent row is created
through a form that requires a parent; a broken chain means somebody changed
something - deactivated the JACE, pointed two stations at each other. The one
amber case is inherited: a child whose direct ancestor has no login yet and
that has never collected waits with its parent, in a sentence that names the
parent's missing login.

**Why Hidden and not a second flag.** The Points list already calls
`is_visible = false` *Hidden*. A second, different "hidden" for "not building
data" would have put two meanings on one word on one row. The cost is that a
point hidden before 2026-11-20 for display reasons now also leaves reports and
Analyze; hiding was audited from B8.3 on, so who hid what is answerable
(`runbook.md` → *A point is missing from a report or from Analyze*).

**Why a hidden point stays in the data-loss figures.** B8.3's rule: hiding
must never make the dashboard look better about losing history. A zero copy
that stops being collected is still a collector problem worth seeing. What it
leaves is everything that treats its VALUES as building data. And it leaves
the stuck-value check out loud: the *Not judged* line counts *N hidden in
Settings*, and a report's Point Inventory says how many were left out.

**What breaks if you undo it.** Read only direct stations and every station
behind a JACE is registered and never collected, with nothing saying so. Use
the child's own connection fields and a stale address or pin from before the
station was re-parented is used. Write the parent's clock onto the child and
Point Explorer reports a skew the child does not have. Let hidden points back
into the stuck check and reports and CEI's local copies are a permanent amber
card and a page of zeros; drop them from the risk figures as well and hiding
becomes a way to make an outage disappear.

## 93 · Point Explorer finds a point by its equipment, and one chart draws up to six lines on two axes

**Decision (2026-11-20).** The Point dropdown is replaced by an **Equipment**
multi-select after the JACE (each equipment with its type and point count,
plus *Unclassified (no equipment)*) and a **Point list** grouped by
equipment, the role beside each name, searched by any part of a name or role.
The chart draws **up to six lines** from anywhere the viewer may see, reached
by *Add point* (the whole picker, its own cascade) or *Tick several* → *Plot
selected*; the URL carries the set (`point=` and `compare=` in slot order).
The tiles, breaks and gaps describe the first line and say so; the trend
summary is per point and is off with more than one line; *Download CSV* is a
column per point aligned on the exact timestamp. Compare mode's same-JACE
limit (§ 91) is gone.

**Why a list and not a better dropdown.** CEI_JCI_N2 has 334 points named
`V4_22/SpaceTemp`; a dropdown that jumps by first letter puts 300 of them
under *V*. Equipment is the unit a person thinks in, and the assignment work
(§§ 88-89) has already put most points on one. None chosen is every point,
so a four-point lab station is no worse off.

**Why two axes and never three.** § 91's rule, carried to six lines: lines
share an axis only when they are the same quantity - the same recorded unit,
or the same two state words - and a number with no unit shares with nothing.
A third quantity would need a third scale, and a third scale on one chart is
where a reader stops checking which line belongs to which; the line is not
drawn and the note names it and the two axes in use. The picker greys such a
point out before it is asked for. The rule is one pure function
(`lib/modules/bas/chart-lines.ts`) that both the service and the browser run;
the service's verdict wins.

**Why the draw budget is shared.** `MAX_RAW_TREND_POINTS` (10,000) was measured
for ONE line: under 400 ms to draw and zoom at 10,000, a 2.7 s hang at
70,000 (§ 53). Six lines each held to it would draw 60,000 points. The cap is
now the chart's: each line is raw up to its share and bucketed past it, and
the sampling notice says so.

**Why a colour follows its line, not its position.** Removing the third of
five lines must not repaint the fourth and fifth - people track a line by its
colour. The URL holds slots, and a removed line leaves its slot empty
(`compare=44,,46`); adding fills the first empty one. Slot 0 is the module's
accent and is always the line the tiles describe, so removing the first line
moves the next into slot 0 and recolours that one line only. Slots 0 and 1
keep compare mode's cyan and purple; 2-5 are the remaining decorative inks
and the neutral ink, never red or maroon. No four brand inks clear the
colour-blind separation floor beside cyan and purple (best ΔE 7.8; 12.9 for
cyan against teal under normal vision), so every line past the second also
has its own dash, and the legend and the cursor's readout name every line.

**Why the CSV aligns on the exact timestamp.** Rounding to a minute, or
carrying a value forward, would be a resampling the file's reader cannot see.
Exact alignment puts one station's points on shared rows and leaves two
stations' clocks visibly apart. The one thing it loses - an empty cell is
either no reading or a null record - is kept by the one-point file, which is
unchanged.

**Why the x-axis ticks are chosen, not left to Recharts (2026-11-23).**
Recharts places time ticks where its arithmetic lands, and the formatter
printed every one as a bare date: over seven days two ticks fell on one day
and the axis read "Nov 17 Nov 17" - a date printed twice and nothing to say
what the second meant. A formatter cannot fix that, because it never sees the
other ticks. `timeAxisTicks` chooses them on the building's clock: local
midnights carry the date, once; ticks between carry only the time; the first
tick of a partial first day carries both; month starts past a year. The
density comes from the chart's measured width (a ResizeObserver - the
ResponsiveContainer hands its size to the chart through context, out of the
planner's reach) and Recharts is told to draw every tick, so it never drops
the one that carried a date. Collection Health's run chart takes the same
planner in the reader's zone.

**What breaks if you undo it.** Give each line the full raw cap and a
six-line week of five-minute points hangs the tab. Let a third quantity onto
an axis and 55 °F and 12.8 % share a scale. Colour lines by position and
every removal repaints the survivors. Put the equipment selection in the URL
and a shared chart carries someone's half-finished filter; leave the lines out
of it and a chart cannot be shared at all.

## 94 · A report run is deleted to a recycle period, never at once; retention deletes the same way, and a restore outranks it; deleting a report touches none of its runs

**Decision (2026-11-20).** Report runs are no longer kept for ever.

1. **Delete is a mark.** The report's owner or a BAS module admin - the
   people who can see the run - deletes one run or a selection from Reports →
   Reports. `deleted_at`, `deleted_by = 'person'` and `deleted_by_employee_id`
   are set; the findings, page and PDF stay. The run leaves the list, the
   comparison, and every action on a run (404 until restored).
2. **Recently deleted, 15 days.** `/bas/reports/deleted` lists the viewer's
   deleted runs with the days left; Restore puts a run back whole.
3. **The purge** is a step of the existing scheduler job: a run deleted 15
   days ago or more is removed in one `DELETE`, its findings and deliveries
   by cascade, its PDF with the row. Logged, not audited per run.
4. **Retention per report**: *Keep generated runs for* - never (the default),
   3, 6 or 12 months. The same scheduler step moves a finished run created
   before that to Recently deleted, `deleted_by = 'retention'`, so the 15-day
   undo applies to it as well. **A run a person restored is never taken by
   retention again** (`restored_at`).
5. **Only a finished run** is deleted - a CHECK holds it - and deleting one
   settles the work it would leave waiting: a queued PDF and every waiting
   email become failed with a sentence saying Restore, then Retry PDF or
   Resend.
6. **Deleting a report touches none of its runs.** The owner or a module
   admin deletes a report at any time except while one of its runs is queued
   or running. It leaves every Scheduled list, for everyone, and never runs
   again; its runs stay on the Reports list labelled *(schedule deleted)* and
   open, download and email as before; they go only by their own Delete, and
   retention stops with the report. A report with runs is MARKED
   (`deleted_at`), its question rows removed and its recipients kept; one
   with no runs is removed outright. Its name is free again, through a
   partial unique index on live reports.

**Why a mark and a recycle period, not a delete.** A run is a record
somebody may have acted on, and it is the previous run of the next one. A
mis-click on a selection of twenty should cost a click to undo, not a
database restore that takes every other table back with it. Fifteen days
covers a two-week absence.

**Why retention goes through Recently deleted rather than deleting outright.**
A retention setting is chosen once and acts for months. The first time it
takes something someone wanted is the moment the setting turns out to be
wrong; the 15 days are the time to notice, restore and change it.

**Why a restored run is exempt from retention.** Without it a restore of a
run retention took is undone by the next pass, fifteen minutes later, and
the run lands back in Recently deleted with a fresh 15 days - a loop a person
cannot get out of except by changing the setting. A restore is a person
saying "keep this one", and a person outranks the automation (§ 89).

**Why the delete settles queued and waiting work in the same transaction.**
The worker job's scaler counts queued PDFs and waiting deliveries
(`infra/main.bicep`). Work the worker would refuse for a deleted run, still
counted, is the spin of 12 November 2026: an execution restarted every 45
seconds against a row it will never take. Settled to *failed*, nothing is
counted. Two further guards stop a deleted run being emailed by a path the
settle cannot see: no delivery rows are written for a deleted run when an
in-progress render finishes, and the sender re-reads the run immediately
before the Graph call.

**Why restore does not re-queue the settled work.** An email arriving days
late for a run somebody deleted surprises everyone on it. Retry PDF and
Resend are one click each, and each is the person's decision.

**Why `first_seen_at` was added to findings.** "Since 10/14" on an open item
was read through `first_seen_run_id`, which is `ON DELETE SET NULL`. Once a
run can be purged, the run that first saw a long-open item takes the date
with it, and every later report prints the item with no *since* and sorts it
first in *Open Items Carried Forward*. The date is stored on the finding,
backfilled from the run, and read after the run so nothing changed while the
run exists.

**Why deleting a report keeps its runs, and marks rather than removes it.**
Until now a report with runs could not be deleted at all (`report_has_runs`),
so a report nobody wanted any more could only be paused, and sat on the
Scheduled list for good. The runs are the record; the report is the
schedule that makes more of them. Stopping the schedule must not take the
record with it, and must not make anyone go through Recently deleted for
runs they still want. The row stays because every run reads it for its
name, its building, and - through its owner - who may see it; copying those
onto every run would be a second source of truth for each. The questions go
because they only drive future runs, and a personal question they named
would otherwise be undeletable by its owner, whose editor for that report is
gone. The recipients stay because a PDF still rendering when the report was
deleted is emailed exactly as it would have been.

**Why not while a run is queued or running.** That run is the worker's, and
it reads the report as it executes; the delete takes the definition's row
lock - the one Run now and the scheduler take - and checks for a run in
flight under it, so nothing can be queued between the check and the delete.

**Why retention stops with the report.** "Runs are deleted only through their
own Delete" once the report is gone: a setting on a report that no longer
exists and cannot be edited must not keep deleting things.

**Why the two lists are paged in SQL, newest first, with an id tiebreak
(2026-11-23).** The runs list read the newest 200 rows and the Scheduled list
every report; a year of daily reports on a few buildings passes 200 runs, and
the 201st would have been unreachable from the screen. 25 a page, counted and
paged in the database, ordered by `created_at` then the id - runs queued by
one scheduler pass share an instant, and without the id two of them can swap
across a page boundary so one is shown twice and the other never (the
Phase 10 lesson, tested here with ten runs in one instant straddling row 25).
The Scheduled list moved from name order to newest first, as asked. A page
past the end is served as the last page rather than an empty one, because
deleting the last rows of the last page would otherwise leave the person on a
blank page with rows behind them. The filters' options come from every run on
the list, not from the filtered set, so choosing a report never hides the
other reports from the menu. The page and the filters live in the URL so a
reload or a pasted link is the same view.

**Why the delete is not audited.** The run is its owner's own data, and the
owner's request. `deleted_by_employee_id` is the record until the purge; the
purge is a log line. Restoring is not audited either; changing the retention
setting is, as `bas.report_updated` with the change.

**Why Usage keeps counting a deleted run.** The money was spent. It counts
until the purge and its row says *deleted* and does not open.

**What breaks if you undo it.** Hard-delete on click and a slip is
unrecoverable short of a whole-database restore. Let retention delete
outright and a wrong setting removes a year of reports in one pass. Drop the
restore exemption and a restored run bounces back to Recently deleted every
fifteen minutes. Let a deleted run be the previous run and deleting a bad
report changes nothing about the next one's New / Still open. Skip the
settle and the worker's scaler counts work for a deleted run that nothing
will take. Read the first-seen date only through the run and the purge
erases how long an item has been open. Remove a deleted report's row and its
runs lose their name and their visibility; leave its questions and its
owner can never delete a personal question it used; let retention outlive
it and a report nobody can open keeps deleting runs.

## 95 · The platform hides a dead duplicate copy by itself, from numbers alone, and a person's show or hide outranks it for good

**Decision (2026-11-23).** CEI_JCI_N2's `AHU_7/*` histories are the JACE's
dead local copies of points collected live through the via-parent station
CEI_AHU_7; since § 92 people were hiding them by hand. The scheduler's point
pass now does it (`lib/modules/bas/auto-hide.ts`; the rules alone in
`lib/modules/bas/duplicate-copies.ts`):

1. **Pairs by name, within one building.** `<unit>/<name>` on one station
   with `<name>` on a station whose name ends with `<unit>` on a token
   boundary, separators and case ignored; or the same name on two stations
   when the name carries its unit. The unit is what `parsePointName` finds
   for the assignment pass, and must have letters and a number.
2. **The dead-copy test is numbers only**, over seven days: one half flat
   (one value, or 99% one value, at least 10 readings), the other live (at
   least 10 readings, more than 3 distinct values, a non-zero range). Then the
   flat half is hidden with `hidden_source 'auto'`, `hidden_reason
   'duplicate_copy'`, `duplicate_of` the live point. Both flat, both varying,
   or either short of data: nothing.
3. **A person outranks it, hidden or shown, for good.** New
   `bas_points.hidden_source`: every person's change through Settings stamps
   `'manual'`, and the step's `UPDATE` refuses a `'manual'` point. The
   migration marked `'manual'` every point hidden before that day and every
   point the audit log says a person ever showed or hid.
4. **It undoes its own decision when the evidence goes.** A copy that varies
   again is shown; if its partner is now the flat one, the partner is hidden
   in its place (the swap). Both audited.
5. **Cheap.** Per building with more than one station: the names, and ONE
   aggregate over the paired points' last seven days - never a query per
   point. Nothing to change writes nothing.

**Why from numbers and not from the name alone.** A name pair is evidence two
points describe one measurement; it is not evidence which one is dead. The
JACE's copy is usually the dead one, but a controller that drops off the
via-parent station while the JACE's link still works makes it the other way
round - and the swap exists for exactly that. A constant is something the
data says, and the copy's note on Point Explorer prints the value it reads.

**Why exact names only when the name carries its unit - narrower than asked.**
The request asked for exact-name matches across stations. CEI_AHU_7 and
CEI_AHU_8 are sibling stations of one building and hold the same bare names
(`OA_H`, `RA_HUM`). An air handler that sits off for a week reads flat; the
other one's same-named point varies; a bare exact match would hide the idle
unit's real sensors as "copies" of the running one's, and take them out of
every report and the stuck-value check. With the unit in the name
(`V4_22/SpaceTemp` on two JACEs), the name says which unit it is. The prefix
rule, which is unit-specific by construction, covers the CEI case.

**Why a flat half needs ten readings too.** Not in the request, which set ten
only for the live half. One or two readings that agree are not evidence; a
real CEI copy logs 336 a week. A change-of-value copy that never changes logs
almost nothing and is left to a person.

**Why booleans are never called live.** The request's live test is "more
than 3 distinct values"; a status cycling on and off has two. So CEI's
`AHU_7/SF_S` and `AHU_7/RF_S` copies stay shown. Loosening it for booleans
would let any two statuses that disagree for a week hide one of them; that is
a decision for a person, and the runbook says how to hide them by hand.

**Why a separate column, not `assignment_source`.** A person who set a point's
role has not decided whether it is shown, and a person who unhid a copy has
not decided its role. One column each, the same two words.

**Why the person's change clears the reason, enforced by a CHECK.** A reason
describes the platform's decision. Once a person has decided, the point is
"hidden in Settings" or shown, and a lingering `duplicate_copy` would count
it twice - as the platform's on Settings -> General and on the report, as the
person's in the audit log. The CHECK makes a reason without the platform's
own hide impossible.

**Why the note is on Point Explorer and not an error.** A person who follows a
bookmark to a copy needs the live reading, not a red box. A point a person
hid is still refused as before: the platform knows what replaces a dead copy;
it does not know what replaces a point somebody chose to hide.

**What breaks if you undo it.** Drop the `'manual'` guard and the next pass
re-hides a point somebody unhid on purpose, every fifteen minutes. Pair bare
names across siblings and an idle unit's sensors vanish from its reports.
Judge by name alone and a live controller's points disappear the day its own
station is the one that died. Stop clearing the reason on a person's change
and the CHECK refuses every Unhide.

## 96 · A station named for a unit or a plant is that equipment; numbered members of an array are left for a person

**Decision (2026-11-23).** CEI's controllers were read from production
(`docs/fixtures/cei-controller-point-names.txt`): CEI_AHU_7, CEI_AHU_8 and
CEI_PLANT, via-parent stations under CEI_JCI_N2. The assignment pass's new
step 0 (`lib/modules/bas/station-equipment.ts`) treats a station whose name
ends with an equipment token as that equipment:

- `AHU_7` → ahu, `RTU_3` → rtu;
- `CHILLER`, `BOILER`, `CHW`, `HW`, or `PLANT`, whose points decide its type
  and split it when it mixes both sides.

Its points that name no unit, or the same one, are attached; the role rules
then run with that type. The third round of suffix tokens covers every token
in those names that the vocabulary has a role for, and `Spt` became a
setpoint word.

**Why the station, and not only the name.** CEI_PLANT's names carry no unit at
all (`Clg_Plant_Chws_Temp`); the station is the only place it is written.
CEI_AHU_7's names carry `AHU_7_` - and eight carry `AHU_07_`, which the prefix
rule read as a second unit. The station's name settles both.

**Why reuse equipment another station's points are on.** The prefix rule
(§ 89) refuses that, because two JACEs' `V1_01` need not be one box. Here the
station is named for the unit, and is the via-parent child of the JACE whose
`AHU_7/...` points made that equipment: the evidence the prefix rule lacked.
A second `AHU_7` would also be refused by the building's unique name.

**Why the PLANT split uses the plant types, not chiller and boiler.** The
request said HW/BLR → boiler and CHW/CH → chiller. A split half carries the
loop's supply and return temperatures and its pumps, which belong to the
plant, not to one machine. The report library treats chiller and plant_chw
(and boiler and plant_hw) alike, so the reports are the same either way. A
station named `BOILER` or `CHILLER` still gets that type.

**Why numbered members stay silent.** `Sa_Fan_1_Sts` … `Sa_Fan_6_Sts`,
`Ch_1_Sts`, `Sec_Chwp_1_Sts`. The vocabulary has one supply fan status per
unit, and the report engine reads the best-covered point carrying a role
(`analysis/common.ts` `pick`). Six fans of an array all called
`supply_fan_status` would let one stopped fan say the unit was off. The
un-numbered aggregate (`Sa_Fan_Sts`) takes the role. Members are a person's,
or the vocabulary's, decision.

**Why `Spt`.** Every CEI controller setpoint is `…_Spt`. Rule 1 (a setpoint
word decides the setpoint roles) did not know the spelling, so
`AHU_7_Da_Temp_Spt` was not a setpoint and matched nothing.

**What breaks if you undo it.** Drop step 0 and CEI_PLANT's points have no
equipment, so the hydronic questions read Not Applicable. CEI_AHU_7's points
are then never attached to AHU_7, and the eight `AHU_07_` points get a unit of
their own. Give numbered members the unit's role and a report judges an air
handler by whichever fan of six was best trended.

## 97 · Dead copies also pair by equipment and role, one partner each; a two-state copy is judged by whether it ever changes

**Decision (2026-11-23).** § 95's name rules pair nothing on CEI as it really
is: the JACE's copy is `AHU_7/MA_T`, the controller's live point
`AHU_7_Ma_Temp`. Since § 96 both sit on the equipment `AHU_7` with the role
`mixed_air_temp`. So (`lib/modules/bas/duplicate-copies.ts`):

1. **A third pairing rule, equipment and role.** Two points on different
   stations of one building, on the same equipment, with the same role and
   units that do not disagree, are a candidate pair. Then the same dead-copy
   test, action, audit, swap and no-overwrite rules as § 95.
2. **One partner each.** A name match first; else the equipment/role match
   with the most readings between the two; then by id. Pairs are taken in
   that order, and one whose point already has a partner is dropped.
3. **The on/off rule.** A two-state pair - a boolean, or a status role - is
   never judged by variation. The copy changes state zero times in seven
   days, over at least 10 readings; its partner changes state at least twice.
   The change count comes from the same single aggregate, as a window over
   the same rows.

**Why units may be missing on one side - wider than asked.** The request
said "same unit, or both unitless". The three CEI_JCI_N2 points read from
production on 2026-11-23 carry no unit. If the `AHU_7/*` copies don't either,
"both unitless" pairs only the two fan statuses and the step again hides
almost nothing. The same equipment and the same role already say which
quantity it is; two units that are both there and differ still refuse.

**Why some roles never pair by equipment.** `alarm_status` and
`fault_status` are one general flag per unit; a unit's quiet alarm beside a
busy one is not a copy of it. A unit has a pre-filter and a final filter.
`unclassified` is a person saying "no role".

**Why one partner.** CEI_AHU_7 has two outside air temperatures
(`AHU_7_Oa_Temp`, `AHU_07_Oa_Temp`). Without the rule a copy could be
recorded against either, varying pass to pass, and a live point could be
"the original" of two copies at once. The best-trended partner is the
stable choice; the other stays shown.

**Why the on/off rule asks for two changes.** One change could be a single
start or stop in the week. Two is a unit seen going both ways, against a
copy that never moved. A unit that ran all week without stopping gives no
evidence, and the copy waits for a week that does.

**What breaks if you undo it.** Drop the equipment/role rule and CEI's
copies stay visible, judged as stuck sensors and averaged into nothing. Pair
alarms by role and a unit's quiet alarm hides as a "copy" of its busy one.
Drop one-partner and a copy's recorded original flips between two points.
Judge two-state points by variation and no fan status is ever hidden;
judge them by one change and a unit that started once on Monday hides its
real status.

## 98 · "Explain this trend" reads the equipment, not the chart: code detects, the model interprets, and related points are chosen by rule

**Decision (2026-11-30).** The trend summary of § 91 restated what the chart
already showed - lowest, highest, average, rises, falls. It now answers what
the trend says about how the equipment is running, whether to be concerned
and what to check next (`lib/modules/bas/trend-summary/`):

1. **Code computes a facts packet; the model only interprets it**
   (`facts.ts`). Data quality first; level and daily shape as before; time at
   full and closed for positions and speeds; state changes and, for
   compressors, starts per hour; direction reversals for control outputs and
   controlled variables; occupied against unoccupied; the same measures for
   the period just before; and, per related point, setpoint tracking,
   command against status, an output at full while its quantity is off
   setpoint, heating and cooling together, and whether it moved with this
   point. Short labels of what code flagged (`detected`) lead the model.
2. **Related points by rule, never by the model and never from a name**
   (`related.ts`). The setpoint and command/status partners from the role
   vocabulary's `setpoint_for` / `status_of` on the same equipment - the
   pairing views' join - then `RELATED_ROLES`, one small table of relevant
   roles on the same equipment and on the parent, then outdoor air. At most
   six; hidden and inactive points are never candidates. A role looked for
   and missing is listed as not trended - unless that kind of unit could not
   have it (`couldHave`: the reports' own DX / hydronic classification and
   the type's category), so nobody is told to trend a compressor on a
   chilled-water air handler.
3. **The thresholds are the reports engine's, imported** - the comfort band,
   the discharge air band, the static tolerance, the airflow fraction, the
   at-full and closed lines, the short-cycling limit, the persistence rule,
   the 80% coverage floor. Where the reports have none (humidity against its
   setpoint, CO2, hunting) the packet carries the measurement and no
   judgement, and the model may describe but not call it out of range.
4. **The answer is structured and checked.** An assessment, a headline,
   findings, causes each with an evidence level (observed, likely, possible,
   cannot tell), checks naming real points, limitations, and the numbers
   apart from the prose. Numbers must be in the facts, a check's point must
   be in the facts, and with no occupied hours set nothing may speak of a
   schedule; a reply that fails goes back once, then is withheld. Code then
   normalises: *Normal* is its headline alone, poor data is never *Normal*,
   a point with no role gets no causes.

**Why code and not the model finds the problems.** A model handed readings
finds patterns that are not there and cannot be checked; one handed facts
can be held to them, number by number. It also keeps the input small: the
packet is a few kilobytes whatever the range.

**Why the reports' thresholds and no others.** The card and a report must
never disagree about whether a zone held setpoint. A generic comfort range
from the model would be a standard nobody here chose.

**Why the schedule gate is enforced by a word check.** Without occupied
hours there is no basis for "it should not run at night", and a model told
not to say it still sometimes does. The check strips point names first (the
office has a point called `Occupied`).

**Why the coverage figure is the page's, not `computeCoverage`'s.** The
engine reads only the stored interval; a CEI point nobody has entered an
interval for, before the scheduler measures one, reads to it as
change-of-value - held across a five-day hole and 100% covered. The card
measures the interval the way Point Explorer does, so its "poor data" agrees
with the Data health tile beside it.

**Why no migration.** The cache needed the prompt version and the related
set in its key. Both ride in the row's `stats` JSON as a `signature`, matched
by a JSON-path filter, and the structured answer in `summary` as JSON. A row
written before has no signature and is never served.

**Why medium effort, at about twice the cost.** Measured on fixtures: $0.012
to $0.020 a summary before; after, about $0.02 for a normal point and $0.035
to $0.045 with findings, most of the rise being the longer answer. Low effort
cost $0.022-0.028 with findings but, on the planted fault, called the zone's
load the likely cause and missed the serving unit's supply air warming in
step - the one thing the related points are there to show.

**What breaks if you undo it.** Send readings instead of facts and numbers
can no longer be checked. Let the model pick related points and it will
guess from names. Write a threshold here and the card and the reports drift
apart. Drop the schedule check and buildings with no hours set get told
their nights are wrong. Drop the signature and summaries from the old prompt
are served as new.

**Amendment, 2026-12-02: the plant fallback - exactly one, and Likely at
most.** The serving-unit step asks the parent equipment, and CEI's air
handlers have none: the plant is equipment of its own on its own station
(`CEI_PLANT`), so a cooling valve's `chw_supply_temp` and a heating valve's
`hw_supply_temp` were never read, and the card said only *No serving unit is
recorded for AHU_7*. Now, when the equipment has no parent and a rule wants
one of those two roles from the serving unit (`PLANT_SUPPLY_ROLES` in
`related.ts`), the candidate query offers every shown, collected point with
that role in the building, and the selection reads one **only when the
building holds exactly one**. It takes the serving unit's place in the
order, under the same cap of six, as relationship *building-wide plant*, and
is said to be unlinked everywhere it appears: in the facts (`buildingWide`),
on the *Based on* line (*building-wide on PLANT, not linked to AHU_7*) and in
a limitation (*… can support a cause but not confirm one*). With two or more,
none is read and a limitation says the building has N and none is linked to
the unit; with none, the role is *not trended at this building*. A unit with
a parent is unchanged. If the building's one point sits on the unit's own
equipment, it is linked to the unit and reads as *same equipment*. On a unit
with five relevant points of its own, the plant point takes the sixth place
and outdoor air goes past the cap - the existing order, serving unit before
outdoor air.

**Why exactly one, and never the busiest.** With two plants, which one
serves this coil is a fact nobody has recorded. The one with more readings
is a guess, and a confident diagnosis on the wrong plant's water is worse
than none. One point in the building very probably serves the coil, but
that is still not known, which is why the next rule exists. The fix for both
cases is the same: set the unit's parent in Settings → Points, and the
plant's point is read as the serving unit's, with no limit.

**Why Likely at most, and why in code as well as the prompt.** Nothing links
the point to this coil, so nothing explained from it may be stated above
*Likely*. The prompt says so (rule 11), and code holds it, because a model
told not to does it anyway sometimes. A headline or finding that names the
point or its equipment is sent back once, then withheld: both read as
*Observed* on the card. A cause marked *observed* that names the point, its
equipment or the water it reads ("chilled water") is lowered to *likely* -
wider than the naming check on purpose, because lowering is the safe
direction. Measured on a synthetic week shaped like CEI's AHU_7, three calls
each: before, every reply rated the chilled water *Cannot tell*; after,
every reply rated it *Likely*, named the plant point only in a check, and
cost about $0.053 a summary against $0.047 (+11%: 145 more input tokens and
slightly longer replies). `TREND_SUMMARY_VERSION` is 3, and the signature
carries the fallback's count, because none and several give the same related
set but different facts.

**What breaks if you undo it.** Drop the exactly-one rule and a building with
two plants gets a diagnosis on whichever logged more. Drop the cap and a
point nothing links to this unit becomes an observed cause. Drop the count
from the signature and a building that goes from no plant point to two keeps
serving the summary that called it not trended.
## 99 · Needs Review notes are trashed, finished and replied to in the platform's own database; SharePoint is still only read

(§ 98 is the BAS trend summary, on its own branch at the time of writing.)

**Decision (2026-12-01).** The Needs Review tab gained a lifecycle. A person
can trash a note, mark it done, or reply to its email; the note leaves the
main list for one Trash view, labelled *Trashed*, *Done (no action needed)*
or *Replied*, and fifteen days later its Trash entry is purged on the server.
All of it lives in two platform tables keyed by the note's SharePoint drive
item id - `co_review_note_states` and `co_review_reply_drafts` - and the note
itself is never written, moved or deleted.

**Why platform state and not SharePoint.** `_needs_review` is a queue folder
Power Automate owns (docs/13 § 11), and the review app's grant is Read on
that one folder (§ 69). Moving a note to `_archive/` from the platform would
need a wider grant and would make the platform a writer of a folder the
automation reads. So the platform keeps its own record of what a person
decided, and the folder stays exactly as the automation left it. Archiving a
note in SharePoint is still a person's job, and the tab notices.

**Why a purged note leaves an id behind.** The platform never deletes the
note, so the note is still in the folder on day sixteen. If the purge deleted
the row outright, every note anybody had finished with would come back into
the main list after fifteen days. The purge therefore clears who, when and
why and stamps `purged_at`; the id-only row keeps the note out of both lists
and cannot be restored. A CHECK holds the two shapes apart. Confirmed by
the owner on 2026-12-01: a purged note stays hidden for good, because
otherwise every handled note resurrects on day sixteen.

**Why the purge runs on every request, not on a job.** Every Needs Review
read - the list, the 20-second count the tab bar polls, a note, an action -
first purges what is due, and every read applies the fifteen-day cut-off
itself, so an entry the purge has not reached is still never listed or
restorable. That enforces the rule on the server without new
infrastructure. What it does not do is erase a row on day fifteen while
nobody has a Change Orders screen open; the row then holds an id, a reason,
an employee id and two timestamps until the next request. Confirmed by the
owner on 2026-12-01: the tab is used daily, an expired entry is unrestorable
either way, and a timed job is not worth new infrastructure.

**Why a reply is linked at draft time and settled after the send.** The
reply is the mailbox's own respond route - Exchange's `createReply`, threaded
on the email's conversation so the vendor's answer comes back to the watched
mailbox - opened in the Phase 6 editor and sent by the Phase 6 send route:
one editing surface, one send path, one human, one draft. The respond route
checks the note against the folder BEFORE it creates the draft, and records
which note the draft came from; the send route, AFTER the send and its
`mail.sent` row, moves that note to Trash as `replied` and consumes the link.
The send's answer never depends on that bookkeeping: a failure is logged as
`review.reply_settle_failed` and the screen says the note did not move,
because an error after a send reads as "not sent" and invites a second one.
Linking at draft time also means a reply started from a note and sent later
from the Mailbox tab still moves the note. `replied` cannot be claimed by a
caller: the lifecycle route takes Trash, Done or Restore only.

**Why a forward does not count.** Reply and reply-all answer the person who
wrote; a forward usually hands the email to a colleague, and handing it on is
not handling it - confirmed by the owner on 2026-12-01: passing something
along is not answering it. `MODES_THAT_MARK_REPLIED` is the one line to
change, and the table's CHECK already admits `forward`.

**What breaks if you undo it.** Write the state into SharePoint and the
platform needs a grant the owner decided against and becomes a second writer
of an automation queue. Delete a purged row outright and finished notes
reappear on day sixteen. Settle before the send, or let a settle failure fail
the response, and a note moves for a reply that never went, or a person sends
a reply twice. Let a selection reach respond or send and the Needs Review
list becomes a bulk sender (CLAUDE.md prohibition 1).
`tests/co-review-read-only.test.ts` holds the SharePoint half;
`tests/co-review-lifecycle.test.ts`, `tests/co-review-lifecycle-routes.test.ts`
and `tests/co-review-workspace-ui.test.tsx` hold the rest.

## 100 · The reading pane keeps what Outlook draws: the message's own simple stylesheet becomes inline style, and the allowlist follows Outlook's spellings

**Decision (2026-12-01).** The sanitizer's allowlist was widened from
measurement, not from a list of what might be nice, so that a thread reads in
the Mailbox pane and on Needs Review the way it reads in Outlook. Measured on
135 HTML messages in the change-order mailbox (June to November 2026):

- `border-top:solid #E1E1E1 1.0pt`, the line above every quoted From / Sent /
  To / Subject block from Outlook for Windows, was dropped 77 times in 80,
  because the border pattern accepted width-style-colour only and Outlook
  writes style-colour-width. Borders now take their parts in any order.
- Lengths written `.5in`, `.0001pt` or `14.6667px` were refused - 92 widths,
  84 paddings, 52 heights - so indents and cell padding vanished. A leading
  dot and four decimals are now accepted.
- `background:#D9D9D9`, how Outlook writes a grey header row, was dropped 158
  times. The shorthand is accepted when its whole value is a colour.
- Outlook on the web's reply header sits in `<font face color>`; Power
  Automate centres with `<center>`. Both are allowed, the font tag's
  attributes checked by value, as are `bgcolor`, a cell's `width` and
  `height`, and `align`.
- The look of most messages lives in their own `<style>`: `p.MsoNormal
  {margin:0}` on 64 messages and 1,228 paragraphs, OWA's `P {margin:0}` on 62.
  The sanitizer discarded it, so every paragraph took a 1em margin and a
  thread read double-spaced. `message-styles.ts` now reads the sheet's
  simplest rules - a tag, a class, or both, and `a:link` - and prepends their
  declarations to each element's inline style, where the SAME allowlist
  filters them. Every at-rule is skipped whole, and nothing that descends,
  matches attributes or states is honoured.
- The pane's own forced line height of 1.55 went to `normal`, and a
  blockquote no longer greys its words. This applies to every message - the
  Mailbox pane, Needs Review and the draft preview alike - as the owner
  confirmed on 2026-12-01.

On the real long thread (RFI 267.1, 29 October) the pane went from 3,545px to
2,336px against 2,250px for the message's own HTML, with all 14 bordered
elements present against 11.

**What is still refused, and why.** `opacity` (1,417 declarations, almost all
`1`, the default; the rest `0`, an invisible link that still takes a click).
`position`, `top`, `left`, `z-index`, `float`, `transform`: they lay content
over content. `background-image`, `list-style-image`, `border-image`,
`content`, `cursor`, `filter`, and the `background` shorthand with anything
but a colour: each can name a URL, and a URL is a read receipt. Remote images
stay behind *Show images*. Scripts, forms, event handlers, `class` and `id`
are dropped as before.

**Why inlining is not a new hole.** A sender could always write the same
declarations inline. The only new surface is parsing the sheet, which is
bounded (200 KB, 2,000 rules) and linear - no regular expression walks the
stylesheet. The sanitizer's output is display-only: nothing it returns is
written back to Exchange, so none of this changes what a vendor receives.

**What breaks if you undo it.** Drop the sheet and Outlook threads read
double-spaced again; restore the ordered border pattern and the dividers
between messages vanish; admit `opacity` or a `background` with a URL and
the pane gains an invisible link and a read receipt.
`tests/mail-sanitize-outlook.test.ts` holds both halves with synthetic
Outlook-shaped markup - never real mail.


## 101 · One page frame: Freeze Protection's columns, in the kit, for Change Orders and Building Automation

**Decision (2026-12-01).** The frame Freeze Protection drew for itself -
the header in an 88rem column with its 2rem padding inside the cap, the
body in an 88rem column with its padding outside, 2rem above, 1.5rem
between, 2rem below - is the kit's `PageFrame`, and Freeze Protection,
Change Orders and Building Automation all draw through it. Before, Change
Orders had no frame (its title at the window's left, its rule and panes to
the right edge) and Building Automation had one 104rem column for header
and body alike. Freeze Protection was switched to the kit only because its
captures came out byte-identical at 390, 1280, 1600 and 1920 px;
`tests/page-frame.test.tsx` pins its markup class for class.

**Three scroll modes, one geometry.** Freeze Protection is `body` (one
screen, the body scrolls under a still header). Change Orders is `fill`
(one screen, the body exactly the height left, because its workspace is
`h-full` and its panes scroll on their own). Building Automation is `page`
(the window scrolls, header and all), because its screens always have and
Analyze measures its panel against `window.scrollY`; moving it into a
scrolling box would change behaviour, not layout. Only the one-screen
header column is `position: relative`, as Freeze Protection's was.

**What was asked and not done, and why.** The request said the rule under
the title should be "the neutral grey Freeze Protection uses". Freeze
Protection's rule is its accent colour (orange, `rgb(243,161,30)`
measured), as every module's is; making Change Orders' and BAS's grey
would have made them the only two that differ. Each module keeps its
accent rule. Change Orders keeps the `compact` header it was given
earlier the same day (PR #150: the description on the title's row, the tabs
closer) rather than Freeze Protection's vertical spacing, because that was
asked for after this layout and for a reason - the reading pane's height.
Removing `compact` from `co-shell.tsx` gives it Freeze Protection's spacing.

**Not changed, by instruction.** Cost Intelligence draws the same values
in its own copy and was left alone; a drift guard holds it to the kit.
Knowledge Base is one 64rem column on the flat page, and Admin one 104rem
column; both are references here and differ from the frame.

**What breaks if you undo it.** Drop the kit frame from Change Orders and
its panes run to the window's right edge again; give BAS back its 104rem
column and on a 1920 window its title sits 136 px left of every other
module's; switch BAS to `body` and Analyze scrolls its answers to the
wrong place.

## 102 · A renamed history is merged into the point it used to be, one confirmed pair at a time, and the old point survives

**Decision (2026-12-02).** A history renamed on the station is two points
to the platform, because the collector keys a point by (station, history
name). The platform now PROPOSES such pairs (`lib/modules/bas/renamed-points.ts`)
and a person MERGES one at a time from the station's row in Settings
(`lib/modules/bas/point-merge.ts`), in one transaction. Read from production
on 2026-12-02: the office's ten VAV zone temperatures, renamed 6 November,
and Unit Status, renamed about 25 October.

**Why the old point survives, not the new one.** Everything that names a
point by id - a bookmarked Point Explorer link, an audit row, a report
finding from September, a person's label and role - names the old one, which
has carried the sensor for months. The new one is a few weeks old and was
classified by the automatic pass. Keeping the old id means only the new id
has to be repointed, and nothing a person wrote is lost.

**Why proposals and never an automatic merge.** A merge cannot be undone
from the screen, and the rule can be wrong: two VAV zone temperatures on one
VAV, or a history that stopped while an unrelated one started. The cost of a
person reading four sentences per pair is small; the cost of an automatic
merge of two sensors is a trend that lies and cannot be separated without
`psql`. So the rule is narrow - one station; the old point no longer
reported and holding readings; the new one collected, holding readings and
first seen after the old one stopped; types and units that do not disagree;
the same name once escapes, separators, case and leading zeros are ignored,
or the same equipment and role (the duplicate-copy exclusions apply) - and
one partner each, with an ambiguous point proposing nothing.

**Why the merge re-checks the pair under a lock.** The collector writes the
new point every fifteen minutes, a second admin could merge or dismiss the
same pair, and a double click sends two requests. Locking both rows and
asking the rule again inside the transaction makes all three either wait or
be refused, and the collector's foreign-key insert waits on the lock rather
than writing to a row about to vanish.

**Why the collector's gap is extended, not a second row written.** The
collector already recorded the office's loss (6 Nov 13:15 to 14 Nov 10:25
UTC), with its end inferred from 500 × 15 min; the new histories begin at
10:45. Writing a second gap beside it would count the loss twice; leaving it
leaves twenty minutes unmarked. Extending is the collector's own rule for a
loss seen again (`record_gap`: extend, never duplicate, never shrink). When
there is no gap, one is written as `roll_overwrite` - the readings between
were on the station under the new name and rolled off before anyone
collected them, which is what that cause means - and the rename goes in its
notes, because no cause names a rename and none is invented. Its
`detected_at` is when the new name was first seen, not the merge, so the
health check does not alarm on a weeks-old loss.

**Why trend summaries are cleared by signature, not deleted.** Each
summary row is also what the call cost, and the Usage page sums them. The
cache matches on the row's signature, so rewriting it to `cleared: …` stops
every future hit and keeps the spend.

**Interpretations the request did not settle.**

- *"Takes the new row's capacity and interval"*: the new row's value wins
  where it has one, and the old row's stays where the new row has none -
  `discover`'s own rule for a point it sees again. The office's new VAV
  points have no capacity or interval entered (the collector never writes
  them); taking NULL would have thrown away 500 and 900 s, entered by hand,
  and turned a configured horizon into an assumed one.
- *Label*: kept, and taken from the new row only when the old row has none,
  as for role and equipment.
- *Report findings*: `point:<id>` subjects are repointed and their
  fingerprints recomputed with the engine's own formula, so next week's
  report sees an open item as still open. The stored HTML and PDF of a
  finished report are documents as sent and are not rewritten; nor are audit
  rows.
- *"Not the same point" without a migration*: the old point's `tags`, a JSON
  column nothing else writes.

**What breaks if you undo it.** Merge automatically and two sensors on one
VAV become one trend nobody can separate. Keep the new id and every link to
the old point, its label and its findings goes dead. Skip the re-check and a
double click merges a removed point, or a dismissed pair is merged anyway.
Write a second gap and every gap total counts the office's loss twice.
Delete trend summaries and the Usage page under-reports what was spent.

**Amended 2026-12-09: "first seen after the last reading" allows 30 minutes.**
The rule compared `first_seen_at`, stamped by the database, with the old
point's last reading, stamped by the station, as if they were one clock.
While a renamed history waited days for a hand-run `discover` that never
mattered. Since the collector registers a new name within one pass (phb-bas,
2026-12-04), a station clock running ahead by more than those few minutes -
the office's measured 22 - put the old point's last reading after the moment
the new one was first seen, and the pair was refused for good. The new point
may now have been first seen up to two collector passes before it
(`RENAME_CLOCK_TOLERANCE_MS`). Two passes, because the collection interval is
the only unit the rule can reason in: it covers a clock up to half an hour
ahead wherever in the pass the rename fell, and a point first seen earlier
than that was collected beside the old one pass after pass, which is the
case the rule exists to refuse. **If you undo it**, every rename on a station
whose clock is ahead goes back to being unmergeable from the screen. **If you
widen it** far past a pass or two, a point added shortly before another was
removed starts being offered as its rename; a person still has to confirm,
but the list stops being trustworthy. The station's measured
`clock_offset_s` was not used: it is the offset now, not at the rename, and
a fixed allowance can be tested on both sides.

## 103 · One coverage rule for the reports, the point page and the trend summary: no value is carried across a hole, and a point nobody can judge is "not judged", never 100%

**The decision (2026-12-04).** Where a point's value is known, what a hole
is, and what its trend coverage is are answered in one pure file,
`lib/modules/bas/coverage.ts`, built on two functions in `interval.ts`
(`isBreak`, `knownUntil`). The health reports, Point Explorer's Data health
tile and the *Explain this trend* card all read it. A point with an expected
interval - entered in Workbench, else measured from the period's own
readings, else the scheduler's stored measurement - has a **break** wherever
it is silent for more than twice that interval; in a break the last reading
speaks for one more interval and the rest is a **hole**. A point with no
interval holds its value across silence, loses only what the collector
recorded as lost (`bas_data_gaps`), and its coverage is **not judged**.

**What it replaced.** Three rules. The reports engine read only the entered
and the stored interval, computed coverage in SQL with a hold of three
intervals, and took every other point to log on change: value held without
limit, 100% covered. Point Explorer measured the interval from the readings
on screen and broke at two intervals, or four hours with none, and counted
all of a quiet spell as missing. The trend summary took the page's interval
and the engine's hold. So one point could be 4% missing on the page, 100%
covered in the report and both in the summary. The case that exposed it
(PR #148) was a point with nothing entered and nothing stored yet - every
point of a newly added station: the engine carried Tuesday's last value
across a five-day hole and Data Health read *Good*.

**Why one rule and not three made to agree.** Because they had been "made to
agree" before, by a comment. The engine's sample-and-hold now has no hold of
its own: `segments` asks `heldSpans` for the stretches and attaches values,
and there is no other way for a question to read a value in time. The
page's missing share is the same arithmetic over the break rows it already
asks the database for, and `tests/bas-coverage.test.ts` holds the two to
each other over two hundred series with holes.

**Why the page's threshold and not the engine's.** The owner's instruction
was the page's, and it is the better number: three intervals let a 15-minute
trend miss two readings in a row without anybody saying so. The consequence
is small and is stated wherever it shows - a two-day hole reads 71% covered
where it read 72%.

**Why "not judged" and not a number.** A point that logs on change may sit
at one value for a week. Calling that 100% covered claims something nobody
checked; calling it a hole is a false alarm on every setpoint in the
building. So it is neither: the value holds, so the questions that read it
still run exactly as they did, and the report says, once under Data Health
and once in the Point Inventory, how many points could not be judged and
why. The 80% floor is applied to what such a point can at most have - the
period less the recorded losses - so a point the collector recorded as
mostly lost still fails it, as before.

**Why the logs-on-change test moved into the rule, and gained a condition.**
The reports already overrode a declared interval when a point recorded half
as many readings again as it allows (the office's damper and static points:
900 s declared, 1,454 uneven readings in a week). The page did not, and
called every quiet spell on those points a break. One rule means the page
reads them the same way now. The condition added is that the readings are
not evenly spaced: an interval trend with a wrong number entered is not a
point that logs on change, and treating it as one would stop judging it at
all.

**Why Data Health grew two findings instead of a status.** A point whose
trend is under 80% and that is reporting again by the end of the period was
invisible: not offline, not stale. It is a *Gaps in trend* row now; three or
more on one station whose holes begin together are one *Collection gap*,
for the reason a stop is one incident (§ 82, *Ten points that stop at the
same minute are one finding*) - a collector outage on a
334-point station is one event, not 334 rows. Gaps are clustered apart from
stops so that no existing incident's subject, and therefore no fingerprint,
moves. A point with gaps is **not** excluded from the equipment questions as
a dead sensor is: its readings are good where it has them, the holes are
judged by nobody, and the spec's 80% rule decides whether what is left is
enough and says the figure.

**Why Not Monitored when nothing can be judged.** With no finding and not
one point whose silence can be told from a hole, *Good* would be a statement
about nothing. *Watch* would be an alarm about nothing. *Not Monitored*
is the status the report already has for "this could not be checked", and
it does not move the building status.

**What did not change, on purpose.** Every number in
`analysis/thresholds.ts`; the 80% floor; the stale rule; the flat and range
tables; `fingerprintOf`. A finished report renders from its stored document,
and every new field on a document is optional, so an old run prints as it
did. No schema change: the trend summary's prompt version went from 3 to 4,
which is the cache key, so a stored summary written from the old facts is
never served.

**What breaks if you undo it.** Give the engine a hold of its own again and
a newly added station is 100% covered across whatever it missed, with
Action Needed findings built on one carried reading - the fixture in
`tests/bas-reports-coverage-fixture.ts` produces two. Count a quiet spell as
missing and every setpoint is a data problem. Call a not-judged point
covered and Data Health says *Good* about trends nobody could check.
Cluster gaps with stops and an incident that has been open for three weeks
reads *New*. Fifteen mutations, each of these among them, fail a named test.

## 104 · The screens say facts, not explanations; one Run now for every report; and a saved report is activated from the top of the page

**What.** Three changes to Building Automation and Change Orders on
2026-12-07, interface only, no migration.

*Static helper text is gone.* A sentence that is the same for every person
and every record, sits under a title, tab or card heading, and describes
what the section is or how the feature works, was removed from every page
of the two modules but Analyze. Twenty-one of them, listed in the pull
request. What stayed: empty states; anything that states a fact about this
point, station, report or mailbox; errors, warnings and validation; the
wording of confirmations and previews for an action that changes or deletes
something; labels, units, legends, placeholders, field hints. One short line
under the module title on each module's landing page, and none on a
sub-page. The Questions table lost its Coverage column.

*One Run now.* The button on every Scheduled row became one red button in
the bar of Reports and of Scheduled, opening a list with a tick box per
report.

*Activate from the top after a save.* Saving a draft or a paused report
puts *Activate* and the red *Activate and run now* in the bar.

**Why the sentences went.** § 58 removed the sentences that explained the
UI and kept the ones that stop a number being misread. This goes one step
further on the owner's instruction: a sentence a person has read once is,
from the second visit on, the thing between them and the figure they came
for, and on these screens the people are the same few every day. Where a
sentence was holding up a label, the label was fixed instead - *computed*
and *planner* meant nothing without their paragraph, so the column is
*Answered by* and the cells read *code* and *Analyze planner*.

**Why the Needs Review warning could go from the header.** *Replies sent
here are real email* was the one removed line that guards an action. It is
still said at the two places the action happens - the strip above a reply
and the confirmation before a send - and a test holds those two to the
source, so the header was the third telling, not the only one.

**Why the menu calls the single function in a loop.** `requestRuns` is
`requestRun` once per report, each in its own transaction, and nothing
else. A batch insert would have been one more way to queue a run, and every
check a run goes through - the report is the caller's and not deleted, it
has a question, nothing of it is queued or running, the audit row - would
have had a second copy to keep in step. The safety ceiling is the worker's,
read when a run executes, so a run queued this way is under it like any
other; a test queues two from the menu's request and watches the worker
stop each at a lowered ceiling.

**Why 200 whatever the mix, and no rollback.** Each report's start is its
own transaction on purpose: the instruction was that starting some must not
be undone because another was refused, and the opposite - all or nothing -
would make one report with a run in flight block nine that could go. So
there is no single status that is true of the request, and the answer is a
list: started with a run id, or refused with the service's code and
sentence. The notice names the refused ones from the menu's own list, so a
refusal for a report the person cannot see never carries its name.

**Why blocked reports are listed greyed and not hidden.** A report that is
missing from a list of "what I can run" reads as a permission problem or a
bug. *A run is queued* beside it reads as what it is. The greying is a
courtesy from the moment the list opened; the server still decides.

**Why the two screens and the editor draw the module shell themselves.**
Every other BAS page renders the shell from the server. These three have a
button in the header whose result the body shows - the notice and the
reloaded list; the two buttons that exist only after this component's own
save - and that is client state shared across the shell's boundary. The
pages still call `requireModuleAccess` and `hasModuleAdmin` on the server
and still decide the shell's props; nothing about who may see the page
moved.

**Why a refused save now goes to the field.** A successful save scrolls to
the top, where the two buttons are. A refused one that left its message at
the top as before would have looked, from where the Save button is, like
nothing happened; so the message is shown at the field or section it is
about and that takes the focus. A refusal that names nothing still stands
at the top.

**Why the old activate control stayed.** The header's buttons exist only
after a save in this visit. The control in the editor's last section
activates, resumes, pauses and deletes a report at any time, without a
save; the two do not replace it.

**What breaks if you undo it.** Queue runs in one statement and the
in-flight check, the audit row and the "not found for a stranger" rule each
need a second implementation - `tests/bas-reports-run-now.test.ts` fails on
the duplicate id, the report with a run in the way and the other person's
report. Make the request all-or-nothing and one busy report blocks the
rest. Put a description back on a sub-page and `tests/co-tabs.test.ts`
fails; put the coverage cell back and `tests/bas-reports-ui.test.tsx`
counts seven columns.

## 105 · Collection Health is the module admins' screen; everyone else keeps the newest reading's age and Point Explorer, and is never told "no points at risk"

**What.** On 2026-12-07 Collection Health became a screen for Building
Automation module admins only. Six things, all in this repository, no
migration:

- the tab is `adminOnly` in `app/(modules)/bas/tabs.ts`, offered by the flag
  that offers Settings;
- `/bas/health` calls `requireModuleAdmin` and answers anybody else the bare
  404 that `/bas/settings` gives them;
- the one route the screen fetches, `/api/modules/bas/collection-health`, is
  wrapped by `withBasSettings`;
- the Projects route answers in two shapes: the cards as they were for a
  module admin, and `narrowDashboard`'s for every other BAS user - the
  project's name, its building and JACE counts and the age of its newest
  reading, and no figure that counts a risk state;
- Home, which showed two of the screen's findings to every BAS user, follows
  the same two rules (`lib/home/service.ts`): a module admin's *Building
  Automation* card and *new data gaps* line are what they were, and anyone
  else's card is the newest reading's age and nothing about risk, with no
  gaps line built for them at all;
- the switch that grants the flag says what it opens: for Building Automation
  it reads *Module admin: Settings and Collection Health*
  (`MODULE_ADMIN_OPENS` in `lib/module-settings.ts`), and for every other
  module *Can change settings*, as before.

One sentence was reworded by reader: Point Explorer's empty chart ends *…or
check Collection Health* for a module admin and *…or ask a Building
Automation module admin* for anyone else.

**Why.** It is an operator's screen. Every figure on it is about the
collector and the stations' buffers - runs, roll horizons, completeness,
vanished points - and what each one asks for is something only a module
admin can do. To everybody else it was an alarm with no handle: *4 points at
risk of data loss*, read by somebody who came to look at a room temperature,
is a worry they cannot act on and a question to the operator about something
the operator already has on screen. The owner's decision.

**Why the Settings check as it is, and not a permission of its own.** The
people who can act on Collection Health are the people who can open Settings:
that is where a station's login, a point's collection and a history's size
are changed. A separate "may see collection health" right would have been a
second flag whose only honest value is the first one's. So nothing was made:
no permission, no role, no table, no migration. The grant's
`is_module_admin` flag is the whole check, through the three things that
already existed for Settings - `adminOnly`, `requireModuleAdmin`,
`withBasSettings`. The cost, accepted: nobody can be given Collection Health
without Settings.

**What everyone else still sees.**

| Where | What a BAS user who is not a module admin has |
|---|---|
| Projects | Each project's name, *newest reading N ago*, *N buildings · N JACEs* |
| Home | The *Building Automation* card: the newest reading's age as its figure (*5 min* over *since the newest reading*) and the way in to Point Explorer. No at-risk headline and no *new data gaps* line |
| Point Explorer | All of it, unchanged: the four tiles including *Data health*, the breaks in the line and their list, the gaps marked on the chart, the *Known data gaps* card |
| Reports, Analyze | Unchanged |

**Why that keeps the rule that a screen must not look healthier than the
system.** The rule (§§ 45, 49, 58, 59) is about what a screen CLAIMS: a
screen that says something about health has to say it from everything the
system knows - hidden points counted, vanished points counted, one predicate.
It was never a rule that every reader is shown every figure. So the test for
each thing a non-admin still sees is whether it now says more than is known.

*The card claims nothing about risk.* The at-risk line went in both its
forms. Dropping only the alarm and keeping *No points at risk* on a calm
project would have been the violation: on the day that project starts losing
history the line would simply disappear, and an absence where a reassurance
used to be reads as nothing at all. So the calm line is not sent either, and
a test fails if the card ever words a figure for a payload that has none.
What is left is a fact rather than a verdict - the age of the newest reading,
the same number from the same query and the same `now()` as the admin's card,
in `basFigure`'s own words. A fact of that kind cannot look healthier than
the system: a collector that has been down for thirteen days is *newest
reading 13.0 days ago* on every card, to everybody.

*Point Explorer was not narrowed, on purpose.* It is where a person looks at
data, and everything it says is about the data in front of them: where this
trend has holes, what was not collected for this point, how often it reports
and how much of the period is missing. A trend drawn without its holes is
exactly a screen looking healthier than the system, so none of it depends on
who is reading.

*And a reader who was sent to Collection Health is sent to a person.* Not to
a 404, and not to silence.

What a non-admin is no longer told is that some other point - one they are
not looking at - is close to losing history, or that the collector has not
finished a pass. That is information withheld, by decision, and it is the
honest name for it; it is not a statement that things are fine. The alarm has
one audience now, the one that can act on it, and for that audience nothing
moved: the same figures, the one at-risk predicate, hidden points counted,
and `tests/bas-at-risk-predicate.test.ts` unchanged.

**Why the server narrows the response and the page hides nothing.** A figure
sent to a browser and not drawn is still in the browser - in the network tab
today, and on the screen the day somebody adds a component that renders what
is there. So a non-admin's response has no `health` key and none of the
counts, and the cards draw whichever shape arrived: a full payload gets its
figure even when the component is told the reader is not an admin, and a test
says so, because the component must never be mistaken for the boundary.
`narrowDashboard` is an allowlist written out field by field, not a spread
with deletions, so a field the full card gains later stays out of the narrow
one until somebody adds it deliberately. The *history size unknown* line went
with the figure: it is one of the same per-state counts.

**Why `getDashboard` stayed whole and the route chooses.** `getDashboard` is
what the at-risk tests hold to Collection Health, project by project, and
narrowing is a decision about a response, not about the data. The route makes
it with `hasModuleAdmin` after `withBas` has run `requireModuleAccess` - the
two together are `requireModuleAdmin` - used to choose an answer rather than
to refuse one, because Projects is everybody's tab.

**Why the refusal comes before the query string.** `withBasSettings` denies
before the route parses anything. A non-admin asking for `?days=400` is
answered 404, not the 422 an admin gets, and the body is byte for byte the
one a person with no grant receives and the one Settings gives: nothing about
the answer says the route exists.

**Why the sentence is text and not a link.** The admin has the tab, so a link
would be a second way to a place one click away. For everybody else there is
nowhere on the platform to link to; a name for who to ask is the whole of the
help available.

**The tests that changed.** Tests in six existing files had asserted, as a
plain BAS user, something that is now a module admin's: the rendered tab bar
and the pinned list of admin-gated tabs; the page opening on the grant alone
(twice); the Projects route's at-risk figure; and every call of the
Collection Health route in its own file and in the cascade file. Each now
signs in as a module admin, or expects the four tabs. No case was removed and
no assertion loosened, and each has a counterpart in
`tests/bas-collection-health-admin-only.test.tsx` asserting what the plain
user gets instead.

**Home, by the same two rules.** Home is not part of the Building Automation
interface, and it was the one screen outside the module that showed
Collection Health's findings: the at-risk headline on the *Building
Automation* card, and the line *N new data gaps recorded in Building
Automation*, which linked to `/bas/health`. Both call the service on the
server, so gating the route did not touch them. It was found while building
the rest, reported instead of guessed at, and decided by the owner the same
day: the same two rules.

- *The card.* `getHomeData` asks `hasModuleAdmin` once - the check Settings,
  Collection Health and the Projects route use - and a non-admin's card is
  built by `basFreshnessFigure`, which takes the newest reading's age and
  nothing else. It has no count in its arguments, so it cannot word a risk:
  neither *3 points at risk* nor *No points at risk*. The age is the card's
  headline, in its largest type, over *since the newest reading* - the name
  Collection Health's own tile gives the same number. On Projects the age is
  the small line because the project's name is the headline; on Home the
  figure IS the headline, so a building that stopped reporting reads *13.0
  days* as the biggest thing on the card. No reading at all is *No readings
  yet*, never a zero.
- *The gaps line.* It counts rows of a Collection Health table and links to
  that screen. For a non-admin `newGapsSince` is not called: the line is not
  hidden, it does not exist in their `HomeData`, and there is no dead link.
  The gaps for a point are still on Point Explorer's *Known data gaps* card.
- *An admin's Home is what it was*, held by a test that compares the card
  with `basFigure` over Collection Health's own totals.

The narrowing is in the service, not the page. The page draws the `HomeData`
it is given and never asks who is reading; a test fails if it starts to.

**Why the switch's label changed for one module.** The flag is one column on
the grant, and the admin screens called it *Can change settings* for every
module, which was the whole truth while a settings screen was all it opened.
For Building Automation it now opens an operator's screen as well, and a
switch that says "settings" while granting that under-describes a permission
to the person granting it. The control is drawn by shared code but once per
module, with the module's key in hand, so the wording could change for
Building Automation alone: the module declares what the flag opens beside
the declaration of its settings route, and both admin screens word the
control from that - *Module admin: Settings and Collection Health* in the
access panel, *Module admin for Building Automation: Settings and Collection
Health* on the employee's page. A module with no entry keeps *Can change
settings* exactly, so Cost Intelligence and Knowledge Base did not move.
Wording only: nothing reads the table to grant or refuse.

**What breaks if you undo it.** Twenty-six mutations were run - fourteen for
the module, twelve for Home and the label - and every one failed a named
test; the record is at the top of
`tests/bas-collection-health-admin-only.test.tsx`. Give Home's full figure to
everyone, invert its check, decide it from the platform-admin flag, or ask
for the gaps line without the flag, and a non-admin's `HomeData` carries a
risk word or a link to `/bas/health` and the test that searches it fails.
Let the non-admin's figure say *No points at risk*, or turn no readings into
*0 min*, and the figure's own tests fail. Take `adminOnly` off the
tab and the rendered bar test finds the label in a non-admin's markup. Put
the page or the route back on the grant alone and a plain BAS user reads the
whole screen, or its whole payload - the page and route tests fail, and so
does the one that compares the refusal with Settings's. Serve `getDashboard`
to everyone, or spread the full card into the narrow one, and the test that
searches a non-admin's raw response for any risk word fails. Let the card
word a figure from the narrow payload and a project that is losing history
reads *No points at risk* to everyone who is not an admin - the 28 August
failure with a new audience. Add a sentence that names Collection Health to a
screen everybody opens and the sweep fails until somebody decides who it is
for.

**Amended 2026-12-10 (§ 110): the non-admin's card is everyone's card.** The
two response shapes, `narrowDashboard` and Home's two figures are gone: a
module admin's Projects card and Home card are now the ones this section
gave everyone else. Collection Health is still the module admins' screen,
enforced in the same three places, and Home's *new data gaps* line still
follows the flag. "Never told *No points at risk*" now holds for every
reader the simplest way: no card has such a line.

## 106 · A history that stopped at the station is its own status, hidden by the platform and never counted at risk; the evidence is what the collector recorded, and the views are not changed

**Decision (2026-12-07).** Thirteen points on CEI's two air-handler
controllers had a newest reading from 5 to 8 January 2026. Each had a full
buffer whose span had been measured - 24.9 hours to 3.7 days - and each sat
on a station the collector read successfully every fifteen minutes, which
answered for the history every time and held nothing newer. Collection
Health called all thirteen *Data lost* and counted them at risk; three carry
roles a report reads (two `cooling_valve_cmd`, one `outside_air_temp`). They
are not losing data. Nothing is being written to them on the station, so
nothing is being overwritten, and a figure that says *13 points at risk* over
a building that is losing nothing teaches its reader to ignore the figure.

A point in that state is now recognised by the scheduler's point pass, given
its own status - *Stopped at the station since <the date of its newest
reading>* - hidden with its own reason, and shown again by the same pass when
it records again. No person clicks anything. The rules alone, with every
number, are `lib/modules/bas/stopped-points.ts`; the database half is
`lib/modules/bas/auto-hide-stopped.ts`, run after the duplicate-copy step
(§ 95) by the same job and by *Run assignment now*.

**The definition, and why each condition is there.** All of them must hold.

- **(a) At least one reading, the newest more than 30 days old**
  (`STOPPED_MIN_SILENCE_DAYS`). Thirty days is longer than any outage this
  system has recorded and longer than any report period: a point silent for
  less is still a finding for a person - Data Health reports it exactly as
  before - and a point silent for more has stopped being news.
- **(b) A MEASURED roll horizon, and silence of at least 20 times it**
  (`STOPPED_HORIZON_MULTIPLE`). A measured horizon is the proof the history
  was once busy: its buffer filled and its span was seen. *Not full yet* and
  *Unknown* never qualify, whatever their dates. This is the condition that
  keeps the alarms out. `AHU_7_Frz_Alm` has one record, from January, and so
  does every alarm that has never tripped since: a change-of-value point that
  has not changed is doing its job, and nothing measured says it should have
  written anything. Twenty horizons, not one, because a quiet stretch of a
  few horizons is ordinary for a change-of-value trend (§ 48 - the horizon
  kept is the *shortest* span ever seen); the thirteen real points were
  between 158 and 323 horizons silent.
- **(c) The station is answering for this point.** This is the condition
  that separates *the history stopped* from *we stopped hearing*, and it is
  decided only from what the collector writes down:
  - the point's own last attempt succeeded, within 24 hours
    (`bas_sync_checkpoints.last_status = 'ok'`, `last_run_at`). The
    collector's first step for every point on every pass is a GET of that
    history on the station; a history the station no longer lists fails
    there and the attempt is recorded as an error;
  - the station gave its own count for the history on that attempt
    (`station_count` not null, `completeness_checked_at` within 24 hours);
  - the station's newest record is not newer than the platform's
    (`station_end <= last_record_ts`), so it is not a backfill in progress;
  - the station's latest finished pass, within 24 hours, collected
    (`bas_ingest_runs.status` of `ok` or `partial`).
  `partial` is accepted, by decision: the collector writes it when the pass
  collected and something else on the station faulted, and this point's own
  attempt is still required to be `ok`. A `failed`, `awaiting` or unfinished
  pass, or none in the window, and **nothing on that station qualifies** -
  silence from a station that is not answering is the outage this module
  exists to report, and must stay loud.
- **(d) No person has decided the point's visibility.** As for duplicate
  copies: `hidden_source = 'manual'` is never written by the step, hidden or
  shown.

**Empty at the station** is the same idea for a history that never had a
record: listed by the collector for more than 30 days
(`EMPTY_MIN_LISTED_DAYS`, from `first_seen_at`), the station's own count for
it zero, and (c) in full. A point with no checkpoint at all - nothing shows
the station was ever asked - stays *Never collected*.

**What happens to a point that qualifies.** `is_visible = false`,
`hidden_source = 'auto'`, `hidden_reason = 'stopped_at_station'` (or
`'empty_at_station'`), and for a stopped history `stopped_since` = the
checkpoint's newest record, copied inside the `UPDATE`. Hidden means what it
has meant since § 92: still collected, out of reports, Analyze and the
stuck-value check. Role, equipment, label and `is_active` are not touched.
One `bas.point_auto_hidden` audit row per point, carrying the numbers it was
judged by, the thresholds, and under `station` everything the collector had
recorded; one `bas.point_auto_shown` (`reason: "new_reading"`) when it comes
back.

**Why a column, and why the status is not just the reason.**
`bas_points.stopped_since` is the one schema change (no new table; two CHECKs
hold it to the reason). The status a screen shows is decided in one SQL
relation, `HEALTH_AS_SHOWN` in `lib/modules/bas/shown-risk.ts`: the view's
own `roll_risk`, replaced by `stopped_at_station` only while the point is
hidden with that reason **and the checkpoint's newest record still equals
`stopped_since`**. So the status cannot outlive the fact. The collector
writes a new record at any minute and the pass runs every fifteen; in
between, the point is still hidden and already reads whatever the view says,
never *Stopped since January* beside a reading from today. The date is
copied in SQL because a timestamp that has been through JavaScript has lost
its microseconds and would never compare equal.

**Why the views are not changed.** *(Reversed on 2026-12-09, § 109: the
view now says `stopped_at_station` / `empty_at_station` itself, and
`data_lost` needs evidence. What follows is the reasoning of 2026-12-07.)*
`bas_v_collection_health` still says
`data_lost` for these points, and Grafana, `healthcheck.py` *(phb-bas)* and
the Analyze model's SQL still read it. The stopped status depends on
`is_visible`, which § 54 and § 92 keep out of every view on purpose: a view
is the collector-side truth, and what the platform's screens choose to show
is the platform's. A view that hid risk because a platform flag said so would
be the first one that could make the office PC's health check look better
than the data.

**One at-risk definition, changed in one place.** `AT_RISK_ROLL_RISKS`
(§ 49) does not hold the two new statuses, and that absence is the whole
change to the definition: every figure - the Collection Health tile, the
breakdown, the hidden-risk sentence, the Projects card, Home - already
counted from that list. `STOPPED_ROLL_RISKS` beside it is the new count,
*N points stopped at the station*, drawn under the at-risk figure with every
point named, its station and the date. The reporting ratio and the headroom
badge leave these points out too: a history that ended in January is not at
risk and is not "reporting" either. `tests/bas-at-risk-predicate.test.ts`
holds a stopped and an empty point in its fixture and every surface to not
counting them, and fails on a read of the view's `roll_risk` anywhere in the
services outside `shown-risk.ts`.

**A person's choice wins, in three places.** The query that loads
candidates, the rule, and each `UPDATE` all refuse a `'manual'` point. A
person who unhides a stopped point gets it back as their own: it reads *Data
lost* again, counts at risk again, and is never hidden automatically again.
A point a person hid is never shown by the step, new reading or not. The
platform's own show leaves `hidden_source = 'auto'`, so a history that comes
back and stops again a month later is hidden again.

**Measured on production before the merge (2026-12-07, read-only, as
`bas_analyze`).** The definition qualified exactly the thirteen points and
none of the six it was expected to leave alone (three alarms with no
measured horizon; `Unit_Status_Mode`, lost against a two-hour horizon but
last written that day; `points_RoomT` and `V1_03/DaTemp`, both recording).
Six more histories on CEI_AHU_7 (`AHU_7_Ra_Fan_DP_1` to `_6`) have never had
a record and the station's count for each is zero, but they were first
listed on 2026-11-20; they qualify as empty on 2026-12-20 and stay *Never
collected*, at risk, until then.

**What breaks if you undo it.** The mutation record is at the foot of
`tests/bas-stopped-points.test.tsx`. Put either status in the at-risk list
and twelve tests fail across two files, every surface together. Drop the
equality with `stopped_since` and a point that has just recorded still reads
*Stopped*. Accept a failed pass, lower either threshold, drop the
station-holds-nothing-newer test or the point's own `ok`, and a named point
in the fixture that must not be hidden is hidden. Remove all three
"a person decided" guards and a point somebody unhid is taken back from
them on the next pass - the one failure the whole mechanism cannot be
allowed to have.

## 107 · Silence is the absence of a completed execution, and the collector's alert is a job that fails

**Decision (2026-11-02, Phase 13 Part B, built on a branch held until
2026-12-08; numbered 77 there, and 107 here because main had reached 105
and 106 was taken by an open change).** Every
Container Apps job in the template has a failure rule, every scheduled
one a silence rule and every event-driven one a scaler rule, all scheduled
queries over the environment's system log; the BAS collector - which runs on the office PC and writes a table -
is watched by a half-hourly job whose failure *is* the alert; all of it
emails one action group that refuses to exist without an address.

**Why the silence rule counts from a row that always exists.** The
phase's own note says it: the failure alert is table stakes and the absence
check is the thing this pipeline has never had. A job that hangs or never
starts produces no event, so nothing *inside* the job can report it, and a
metric rule does not fire on missing data - `Executions` with a `state`
dimension exists on `Microsoft.App/jobs` and is exactly the wrong tool,
because a job that never ran emits no data point. The query therefore
starts from the system log, counts the job's completed executions inside
the lookback with a `summarize` that has no `by` - one row, holding 0, even
for a job that has logged nothing at all - and keeps that row only when a
run was due and the count is 0. The rule fires on a row that says *due and
absent*: it never rests on how Azure reads an empty result, and "nothing
was due" is decided inside the query instead of being left to look like
silence. The weekday test is made on the start of the lookback, not on now,
so a band that wraps midnight still asks about Friday's last run on a
Saturday morning, and on a Monday morning does not ask about a Sunday run
that was never due.

**Why the reasons are read from the live log, not the docs.** Microsoft's
table reference documents a `Reason` column and nothing about its values.
Sixty days of the production workspace said what a finished execution logs
(`Completed`, with the execution name set) and what a failed one logs
(`BackoffLimitExceeded`, for the two real cip-worker failures in October),
and the failure query rendered from the template returned exactly those two
executions and no others. `DeadlineExceeded` is the one string taken from
documentation, because no job here has timed out yet
(`docs/phase-13-verification.md` § 2). The rule the platform keeps - *verify
against the live resource, not fixtures* - applies to Azure's log schema as
much as to Graph.

**Why the collector's alert is a job.** Azure Monitor reads logs and
metrics. The collector's heartbeat is `bas_ingest_runs`, a table, and the
honest alternatives were worse: the server's connection logs through a
diagnostic setting would prove the collector *connected*, not that it
*succeeded*, and would bill every line the server writes; `tup_inserted` as
a metric would be masked by a day of admin edits. A job from the backup
image (which already holds psql) that reads the newest `ok` or `partial`
run and exits non-zero past the threshold reuses the one mechanism the
phase builds - job failure and job silence - and the check not running is
the silence rule's case. The threshold is sixty minutes because a
change-of-value point can roll its history off the JACE in about two hours
(§ 48), so the email has to land inside that, not after.

**Why a failure is one email and a silence is four a day.** The rules are
stateless with muted actions: a stateful rule resolves when the failure row
leaves the window and sends *Resolved* fifteen minutes later for a thing
nobody fixed, which teaches a reader to ignore the second mail and then the
first. The metric rules are stateful because *the database is back* is a
fact worth sending.

**Why one rule per job and not one rule with a dimension.** PHASE-13 says
the subject must name the job. A dimension split puts the job in the body.
A rule per job at about fifty cents a month - nine jobs on 2026-12-08 - is the
price of a subject that can be read on a phone.

**Why the address is a parameter that refuses to be empty.** Prohibition 6,
and PHASE-13's dependency line: an alert bound to a person stops being read
the day they leave and nothing says so. The template cannot tell a group
from a person, so it does what it can - it refuses silence, with `fail()` on
an empty list - and the parameter's description says the rest.

**What breaks if you undo it.** Give the silence query's `summarize` a
`by`, or count completions and alert below one, and a job that never ran
returns no row at all: the rule then rests on how Azure reads an empty
result, which its own guidance says a log alert does badly.
Move the silence rules out from behind the jobs' flags and a deployment
creates a rule for a job it never created, which emails every six hours
from its first evaluation. (The flags decide what a deployment creates, and
nothing else: one turned off later removes neither the job nor its rule -
`runbook.md` → *How to pause a schedule deliberately*.) Point
`alertContactEmails` at a
person and the control expires with their account. Change the collector
check to count `running` or `failed` as success and a collector that cannot
reach its station reads as healthy. And the acceptance boxes PHASE-13 cares
about most - a forced failure and a forced silence, each producing an
email - are still open: the rules compile, the queries run, and nothing has
fired, which is the difference between *configured* and *works* that the
phase exists to close (`docs/phase-13-verification.md` § 4).

**Amended 2026-12-08, when the branch was brought up to a main 171 commits
on.** The month it was held is the argument for it. The nightly backup was
turned on and failed thirteen times with nobody told; the Reports worker
crashed at startup and was started again 1,446 times overnight; the shadow
feed failed seventeen times in two days behind a STOP file. Every one left
`BackoffLimitExceeded` in the log with its execution name, exactly as the
failure rule reads it, and the rule would have matched all of them
(`docs/phase-13-verification.md` § 7). Four things changed on the way:

- **Three jobs had been added on main with no rule** - the Knowledge Base
  worker and the two BAS Reports jobs - because the guard that holds every
  job to the lists was on this branch and not on main. They have rules now,
  and their names are variables like the rest. *A guard on a held branch
  guards nothing.*
- **The scaler rule is one per event-driven job**, not the Cost
  Intelligence worker's alone: all three workers scale on a PostgreSQL
  query, and a scaler that cannot reach the database is each one's
  silence. Thirty days of the log held one half hour with any such event,
  three each from two workers, under the threshold of four.
- **The shadow collector's band ended an hour too late.** Written from the
  cron before any shadow job had run, it expected the 23:00 run until
  07:59; an eight-hour lookback stops holding that run at 07:00. Replayed
  against the jobs' first week, the rule read a silence that was not there
  at 07:15, 07:30 and 07:45 on four mornings of four. The band ends at 06
  now, a test does the arithmetic from the cron, and the lesson is the
  platform's usual one: *a band written from a schedule is a guess until it
  is read against the log.* A rule that cries wolf every morning is ignored
  by the first Friday.
- **The silence query starts from its table now.** As first written it was
  a run of `let` statements ending in `print missed = ...`: one row always,
  `missed` 1 or 0, read by the rule as a measure. Azure's guidance is that
  an alert query should start with a table; its documentation says nothing
  either way about `print`; and ARM's preflight turned out not to read a
  rule's query at all - a copy of the template with a syntax error in the
  query validated `Succeeded`. So whether Azure would take that shape could
  only have been learned from the deployment that needed it, in the week
  the shadow window closes. The table-first form keeps the one property
  that mattered - the count exists even when the job logged nothing - and
  is the failure rule's own shape, rows counted above zero. Both forms were
  run against the live workspace at the same moment for every rule and for
  eight forced variants: thirteen pairs, no disagreement. *What cannot be
  verified before a deployment should look like what the vendor documents.*

---

## 108 · The platform's own two alerts live in the scheduler job, remember in the audit log, and go to whoever holds the right today

**Decision (2026-12-09, the owner's request).** Twice in a quarter
something stopped and nobody was told: the collector's PC was in standby
for 47.6 hours from 1 to 3 December, and the nightly backup failed every
night from 23 November to 4 December. Both were found by a person looking.
The last step of the BAS Reports scheduler job (`lib/alerts/`, called from
`scripts/bas-reports-scheduler.ts`) now checks two things on every pass and
emails: **collector silent** - a station the collector connects to directly
with no successful pass for more than 60 minutes - to every active Building
Automation module admin; **backup missing** - the newest dump in storage
older than 26 hours, under 10 MB, or absent - to every active platform
admin. Once when the problem starts, once every 24 hours while it lasts,
once when it clears.

**Why the scheduler job, and not a new one.** The thing that fails is the
office PC, so nothing may run there; and a new job is a new thing that can
stop silently, with its own image, identity and rule. The scheduler already
runs every ten or fifteen minutes around the clock, already holds the
database connection, and runs as the platform's one managed identity - which
already holds Storage Blob Data Contributor on the `dumps` container,
because the backup job uploads with it. So the alert step needed **no new
resource, no new role assignment and no new secret**: ten plain values on
an existing job. It is the last step, runs even when the scheduled work
before it threw, is bounded at three minutes, and cannot change the
execution's exit code: an alert that fails must never stop a report being
queued.

**The known limit: if the scheduler stops, neither alert fires.** A watcher
cannot report its own absence (§ 107 says the same of every job). What
covers it is outside the platform: the Azure Monitor rule `PHB job silent -
<baseName>-bas-reports-sched`, one hour, in the Phase 13 template - built,
and on 2026-12-09 not yet deployed. Until it is, a stopped scheduler is
found by a person. That is a smaller hole than the one this closes - the
scheduler has completed an execution at least every twelve minutes for the
26 days its log was read - but it is a hole, and the runbook says so first.

**Why this beside Phase 13, which watches the same two things.** They
differ in three ways that matter. *Who is told:* Phase 13 emails one shared
mailbox; these go to the people who hold the right to act, read from the
access model at the moment of sending, so the list follows the people
without anyone editing it. *What is evidence:* Phase 13's backup rule reads
the job's execution (did one complete in 26 hours); this reads the
container (is there a dump of real size written in 26 hours) - and thirteen
nights of executions that "ran" and wrote nothing is why the request said
the backup itself. *What is watched:* Phase 13's collector check asks
whether the collector wrote at all; this asks per station, so one JACE
going quiet while the other writes is told. And they fail differently:
Phase 13 needs `microsoft.insights` registered and an action group; this
needs the report sender. Neither replaces the other, and the thresholds are
held equal by a test (60 minutes, 26 hours, 10 MB) so the two never tell
different stories about the same night.

**Why the state is the audit log, and nothing else.** "Already sent" needs
three facts per alert: what the last email left open, when it went, and
that it went. An audit row for every alert sent was required anyway, and
that row holds all three - so the newest `alert.raised` / `alert.reminded`
/ `alert.recovered` row for an alert **is** its state
(`lib/alerts/state.ts`). No table, no migration, no grant to re-run, and
the state cannot drift from the record because they are one row. The
consequence that makes it safe: **nothing is written unless an email was
accepted**. With the gate shut, nobody holding the right, or every send
refused, the pass logs it and remembers nothing, so the first pass that can
send sends the *first* email - not a reminder a day late about a problem
nobody was told had started.

**Why per station, in one email.** The request is one email listing every
silent station. Tracking only "is anything silent" would let a long-dead
JACE hide the PC failing: the alert is already open, so the PC going down
would wait for tomorrow's reminder. So the open set is station ids, and a
station that joins it is a problem starting - one email, listing all of
them, the new one marked. A station going inactive or via-parent is dropped
without a "recovered" email: it did not recover.

**Why the web app still sends nothing.** *Send test alert* on Admin →
Alerts writes one audit row (`alert.test_requested`); the scheduler's next
pass sends the labelled test and answers it (`alert.test_sent`). The same
division a report's *Send to me* keeps: the route asks, a job sends. The
two test actions are never read as state, which is what "changes no alert
state" means in code.

**What this changed that had been a rule.** Until this day the Reports
worker was the platform's only automatic sender, and three tests and
CLAUDE.md's prohibition 1 said so. The scheduler is now the second, for
these two alerts only, through the same sender, mailbox, app registration
and gate (`BAS_REPORTS_ALLOW_SEND`, written to both jobs from one parameter
by one expression). The three tests were amended, each with the date and
the reason, and still refuse a third: the mailer has exactly three
importers, the template exactly two carriers, and the web app is neither.
**Prohibition 1 itself is untouched** - nothing sends from
`changeorder@phb1899.com` but a person. The owner accepted the second
sender on 2026-12-09 on one condition, which is now pinned by tests: **the
scheduler can send only the alert emails (problem, reminder, recovery,
test), only to recipients computed from the access model, and never to an
address supplied by a request, a row or a setting.** In code that is one
send call in `lib/alerts` (`sendToAll` in `pass.ts`), whose recipients come
from `alertRecipients` and nowhere else; `recipients.ts` reads the employees
table by fixed rules and takes nothing but the alert's kind; the pass's
options have no recipient field; the alert settings hold no address; a test
request row is read for its kind and its id only; and the route refuses any
body field but `alert`. The job script hands the mailer to the pass and
never calls it.

**What breaks if you undo it.**

- *Move the alerts to the web app or a route:* the web app would import the
  sender, and an alert would fire only while somebody had a page open.
- *Record state when nothing was sent:* opening the send gate a week into
  an outage sends nothing until the next day's reminder.
- *Judge the backup by the job's exit code:* the exact failure of
  November - a job that ended, and no dump.
- *Count a failed or running pass as contact:* the exact failure of 6-19
  November, when every pass died partway for thirteen days.
- *Let the step throw:* a storage outage stops reports being queued.

**Not proven.** The List Blobs call has never run against the real
container - it is the documented REST form over a fake endpoint, and
CLAUDE.md's rule applies: the first production pass that prints *Backup
missing: 1 dump(s)…* is the verification. No alert email has reached a real
inbox; *Send test alert* is how that is checked (`runbook.md` → *Deploying
the alert settings, once, after the merge*). Report email itself is on in
production - runs since 2026-11-20 show *1 of 1 sent*, the owner's word of
2026-12-09 - so the sender, its credential and the gate are not what is
unproven; this code's use of them is. And two executions overlapping - a by-hand start beside a cron
tick - could each send the same email once: there is no lock, by decision,
because the cost is one duplicate email and the alternative is a lock that
can be left held.

---

## 109 · "Data lost" is evidence the collector recorded, never the age of a reading; "at risk" counts from when the collector was last up to date; and the view says what the screens say

**Decision (2026-12-09).** `bas_v_collection_health.roll_risk` said
`data_lost` when `now() - last_record_ts > horizon_s`: more time has passed
since the newest record held than the station keeps. It was an inference from
one clock and it was wrong in an ordinary situation. `Unit_Status_Mode` is a
change-of-value trend whose buffer once filled in two hours, so its measured
horizon (§ 48: the shortest full span ever seen) is two hours. Every time the
unit sat in one mode for longer than that, its newest record was older than
its horizon and the screen said *Data lost*, counted the point at risk and
read *No headroom left* - with the collector reading the station every
fifteen minutes and holding every record it had.

Three changes, all in the view
(`20261209150000_bas_data_lost_needs_evidence`):

1. **`data_lost` needs evidence.** Either the oldest record the station
   still held at the last check (`station_start`) is later than the newest
   record held (`last_record_ts`), or a `roll_overwrite` row in
   `bas_data_gaps` ends after it. Both are things the collector already
   writes; the first is its own test for recording a gap (`since < earliest`
   in phb-bas `sync.py`), read from the two columns it leaves behind. The
   new column `loss_evidence` says which.
2. **`at_risk` counts from `behind_since`.** When the last check found the
   station's newest record already held (`last_record_ts >= station_end`),
   the collector was up to date at that check, and the point is behind since
   `completeness_checked_at` - this database's clock. Otherwise it is behind
   since `last_record_ts`, as before. `seconds_behind` is its age, and the
   headroom badge counts down from it.
3. **The two stopped states (§ 106) are the view's own.**
   `stopped_at_station` and `empty_at_station`, by the test the platform's
   screens already used: the platform has the point hidden for that reason
   and the checkpoint's newest record is still the one it was hidden on.

**Why evidence and not a better clock.** A clock can say how long the
collector has been away; it cannot say what the station did in that time. A
change-of-value history writes when the value changes, so "longer than the
horizon" may be one record or none. The collector, when it arrives, reads the
station's oldest record and knows. So the two questions are split: *how far
behind is the collector* is a clock (`at_risk`), and *did the station
overwrite something* is a record (`data_lost`).

**Why "open" - a gap the collector has collected past is not `data_lost`.**
`roll_risk` is a statement about now, and it feeds a figure - points at risk -
that has to be able to return to zero. A gap row is permanent. A point that
lost two hours in September and has been collected every fifteen minutes
since is not losing data; its loss is in `bas_data_gaps`, which is what the
gap tables on Collection Health and Point Explorer, Home's *new data gaps*
line, the reports' coverage rule and Analyze's provenance all read.

**What this gives up, knowingly.** A collector that has been down for longer
than a whole horizon used to turn every point red, *Data lost*. It now leaves
them amber, *At risk*, until the first pass that reaches the station writes
the gap rows. That is the owner's instruction - say *Data lost* only with
evidence - and it is covered from the other side: the banner on Collection
Health when no pass has completed (§ 90), the *collector silent* email
(§ 108), and `healthcheck.py`. The one case with no second voice is a single
point whose requests fail on a station that otherwise answers: it sits at
*At risk* with its `last_status` in error, where it used to go red. If that
proves too quiet, the place to change is a third state for "behind by more
than the whole horizon" - not putting the clock back into `data_lost`.

**Why the stopped states moved into the view, reversing § 106's "the views
are not changed".** § 106 kept them out because they depend on `is_visible`,
and a view that hid risk because a platform flag said so could make the
office PC's health check look better than the data. With change 1 that
concern has no object: a stopped history whose station answers reads `ok`
from the evidence alone, with or without the flag, so the flag no longer
removes anything from a risk figure - it only names the state. What was left
was two answers to one question: the screens said *Stopped at the station*
while Analyze's SQL, the read-only role, Grafana and `healthcheck.py` said
`data_lost`. The view still filters nothing on `is_visible`; every point is a
row.

**`HEALTH_AS_SHOWN` stays, as a rename.** The services still read
`shown_risk` from one relation (`lib/modules/bas/shown-risk.ts`), which is
now `roll_risk AS shown_risk` and nothing else, and
`tests/bas-at-risk-predicate.test.ts` fails if it grows a `CASE` or if a
service reads `roll_risk` directly. One door, in case a screen ever needs to
differ from the view again.

**No role script re-run.** `CREATE OR REPLACE VIEW` keeps the view's grants,
the appended columns are covered by them, and the view reads `bas_data_gaps`
as its owner. `tests/bas-views.test.ts` replays the migration's statement
over a view with a grantee and reads it as that role.

**What breaks if you undo it.**

- *Put the clock back in `data_lost`:* `Unit_Status_Mode` reads *Data lost*
  every quiet night. Thirteen tests fail by name (mutation E1 in
  `tests/bas-views.test.ts`).
- *Count any `roll_overwrite` row, open or not:* every point that ever lost
  a record is *Data lost* for good and points at risk never returns to zero.
- *Judge `at_risk` from `last_record_ts` again:* the same quiet point reads
  *At risk* instead - a milder false alarm, in the same figure.
- *Feed the headroom badge the newest record's age:* *No headroom left*
  beside *None at risk*, the two-definitions defect of § 49.
- *Drop the `last_record_ts IS NOT DISTINCT FROM stopped_since` test:* a
  point reads *Stopped since January* beside a reading from today until the
  next pass.

**Not verified.** Production was not read for this change (no access was
used). `Unit_Status_Mode`'s shape is the one recorded in this repository on
2026-09-17/18 (500 records, a two-hour shortest span, ten hours on a quiet
day). The first Collection Health load after the deployment is the check:
the query in `runbook.md` → *A point reads "Data lost", or read it every
quiet night and no longer does*.

---

## 110 · "What was actually queried" folds and "points at risk" lives on Collection Health alone; each got one honest line in exchange

**Decision (2026-12-10, both the owner's).** Two things earlier sections
defended were changed on request. Neither was removed for nothing: each left
one line behind that keeps the reason the old rule existed.

**1. Analyze: the evidence section is a dropdown, closed by default.** § 52
had it always open, because a wrong or partial answer must look different
from a right one and the evidence is what shows the difference. A fold on
its own breaks that: 971.8 hours of gaps behind a closed heading looks like
a clean answer. So the closed header carries a summary.

- **One fragment for each line the section prints in amber**, in amber, in
  the section's order: *18 gaps, 971.8 hours with no readings · readings do
  not cover the whole period · results cut off at 200 rows*. A clean
  answer's header is the heading alone. So the two still look different
  while closed.
- **The figures are the section's own.** `evidenceCaveats`
  (`app/(modules)/bas/analyze-client.ts`) reads the object the section draws
  and does no arithmetic; it asks `gapsTone` whether the gaps row is a
  warning, the function the section asks. The API and the stored chat turns
  are unchanged.
- **A real button.** A native `<button>` with `aria-expanded` and
  `aria-controls`, the arrow the Settings rows and the Employees table use,
  no library. The content stays in the page with the `hidden` attribute, so
  what is inside is the same markup open or closed.
- **Per answer, and not remembered.** The state is the component's. A
  reload, or leaving a chat and coming back, shows every answer closed. The
  browser keeps nothing about Analyze since § 65's amendment, and this does
  not start again.
- **Three things are never folded:** the answer, the *No data matched*
  label, and *No database query was run for this answer.* Whether the
  database was consulted is not evidence to go looking for.
- **The summary stays when the section is open**, so the header does not
  change under the pointer.
- **One answer starts open (same day, the owner's).** When the rows came
  back and the model could not write a summary, the answer is a fixed
  sentence that ends *Read the table directly* - and the table is inside the
  section. An answer that sends the reader to something folded away is a dead
  end, so that answer alone starts open, new or reopened from a saved chat.
  It is recognised by its exact text, from the one constant that
  `analyze/core.ts` writes (`SUMMARY_FALLBACK_ANSWER`,
  `lib/modules/bas/analyze/types.ts`), not by a new field: a saved turn holds
  the sentence and nothing else that says so. **If you reword the sentence,
  keep recognising the old one**, or turns saved under it go back to closed.
  An answer that merely quotes it stays closed.

**2. Projects and Home: no at-risk figure for anyone.** § 105 took it from
everyone but module admins; this takes it from them too. It is on Collection
Health, unchanged, for the people who can open that screen.

- **What went with it:** `basFigure`, `narrowDashboard`, the two response
  shapes of `/api/modules/bas/dashboard`, the per-state counts in
  `getDashboard` (which no longer reads the health view), and the cards'
  *history size unknown* line, which sat under the figure and was one of the
  same counts.
- **What it would have left behind:** a card with no loud state at all. The
  age was printed plain however old - § 105 relied on *13.0 days* being
  readable - and § 58's rule needs a loud half.
- **So a stale reading is marked.** Past 60 minutes a Projects card reads
  *No new readings for 2 h 5 min* in the maroon mark that held the at-risk
  count, and Home's card boxes its age the same way. Sixty is the
  collector-silent email's constant, imported and not retyped
  (`lib/alerts/thresholds.ts`), so the card and the email cannot drift. The
  mark is past 60, not at it.
- **Same source as before.** The Projects age is the project's newest
  reading; Home's is Collection Health's total. It is a reading's age, not a
  collector pass's, so a project whose only points log on change can be
  marked on a quiet hour. Accepted and written in the runbook: a second
  source for the cards was not asked for, and a collector's pass times are
  Collection Health's.
- **The colour did not change and never followed the figure.** Creation
  order, § 60.

**What breaks if you undo it.** Each was applied, the tests run and the file
restored on 2026-12-10; the records are in the headers of
`tests/bas-analyze-evidence-dropdown.test.tsx` and
`tests/bas-collection-health-admin-only.test.tsx`.

- *Open the dropdown by default:* eleven tests fail. That is the decision's
  record, not a defect; change them with it.
- *Drop the summary from the closed header, or one fragment of it:* an
  answer with gaps, or cut off at the row limit, looks clean until somebody
  opens it. Eight tests fail for the line, seven for the gaps fragment, two
  for the row limit.
- *Fold the no-query label inside:* an answer that read nothing looks like
  one that read the database.
- *Mark at `>=` 60, at 120, or never:* the line tests fail from both sides,
  on Projects and on Home.
- *Put "No points at risk" back on a card:* seven tests fail, and it is
  § 105's hazard again - a calm line on a screen that no longer carries the
  alarm.
- *Take the fill from the reading's age:* the two colour tests fail.

**Not verified.** The two screens were not opened in a real browser for this
change; the tests draw them in jsdom and as static markup. How the summary
wraps on a narrow window, and how the maroon mark sits on each of the six
fills with the longer words, are the first things to look at after the
merge. `runbook.md` → *An Analyze answer shows one line, "What was actually
queried", and the gaps and rows are not on screen*; *A Projects card says
"No new readings for …" in a maroon box, or the Home card's age is boxed*.

---

## 111 · At cutover the fence moves from the store to the shadow, and the repoint is a flag

**Decision (2026-11-02, built on hold until Part E passes).** Phase 14's one
code change removes `GraphFileStore`'s by-name refusal of `CO Managment
Process` — at construction and at every call — and puts nothing in its place
inside the store. The root jail stays and is the store's only fence. The
refusal that keeps the *shadow* off the live tree moves into the shadow
package itself (`co_shadow.capture.copy_root`, now on any path segment), the
Part D classify job's script refuses a root without `scratch`, and the
production jobs are two scheduled Container Apps Jobs behind `enableCoLive`,
off by default, with the live root a parameter filled on the day and spelled
nowhere in code.

**Why not an override on the store** — an environment variable that unlocks
the live tree. Because an override is configuration, and the project's rule
since Part C is that every guard is incapacity. After cutover a store rooted
on the live tree *is* the pipeline; a store that refuses it unless told not to
has not made the live tree safer, it has made every production run depend on
a flag being set, and the first job spec copied without the flag stops the
pipeline for a reason that reads like a bug. The jail says what a job can
touch; the job's root says what it is for; the banner (`LIVE TREE` or
`A COPY`) says which it was, in the log, every run.

**Why the refusal moves to the shadow rather than disappearing.** The
shadow's copy and the production engine share an identity (the engine app,
Write on the site) and an image. The one thing that must never happen after
cutover is a shadow job building its copy inside the live tree — a second
writer on the live folders. The store cannot know which caller it serves;
the shadow package can, so the check lives there, tested on both stores and
in the reader's own suite, and removing it fails four tests by name.

**Why the production jobs are in the Bicep now, off.** Cutover is a code
change, a new image and the repoint, in that order; the repoint needs
something to point. Writing the jobs on the day would mean writing
infrastructure under time pressure with the laptop disabled. Written now, the
deploy guards hold them — conditional on the flag, the crons an hour apart as
on the laptop, the classifier's key by reference, the intake job with no
secret, `CO_BID_TRACKER_PATH` never set, nothing naming the live folder — the
compiled ARM is checked, and the day is a parameters file and a deploy.

**Why the spec edits are new subsections.** Items 2.3 and 2.4 edit the live
spec, and the classifier's prompts are verbatim extracts of named spec
sections with an immutable hash per version. An edit inside § 1.1–1.4 or
§ 3.1 would change an extract and force a new prompt version at cutover — a
prompt change with no replay behind it, on the day. § 1.5 and § 3.1.1 say the
same things where no extract reaches, and a test holds the placement.

**What breaks if you undo it.** Put the by-name refusal back and the
production jobs refuse to start, by design, with a message that reads like
the Phase 12 fence working. Drop `copy_root`'s refusal and a mistyped
`coShadowRoot` is a second writer on the live tree. Turn `enableCoLive` on
with the laptop's tasks enabled and two engines interleave on the same
queues — the one thing `docs/PHASE-14.md` 3.4 exists to prevent.

`docs/PHASE-14.md` § 8, § 9; `runbook.md` → *Cutover: turning the live engine
on*; `phb-co-engine` → `co_filestore.py` (the comment above
`LIVE_LIBRARY_FOLDER`), `tests/test_cutover.py`, `infra/co-intake-job.sh`,
`infra/co-classifier-job.sh`.

---

## 112 · "Total readings" is the database's estimate or it is not shown, and the newest reading is asked of each point

**Decision (2026-12-11).** Collection Health's `reading_totals` statement no
longer reads `bas_readings`. *Since newest reading* is each point's newest
reading through the primary key and the newest of those. *Total readings* is
PostgreSQL's own estimate for the table with no filter, labelled *about* and
rounded to two figures, and is left out of the page when a project, building
or JACE is chosen or when the statistics cannot say.

**What it replaced, and what that cost.** One statement, `count(*)` and
`max(ts)` over every reading joined to its points, on every load. Production's
timing line put it at 2,893 ms of a 3,479 ms warm load and 5,983 ms of an
8,436 ms cold one - 70 to 80 percent of the page, for a total nobody acts on
to the last digit and an age that one index probe per point answers.

**Why the age may change how it is found and not what it is.** The tile is a
claim about the present that the collector-silence banner, Home and Projects
all repeat. So the new statement is held to the old statement's answer, by a
test that runs the old statement as it was written, with no filter and under
every selection the page can make. It counts the same points the join did:
every point of the stations in scope, collected or not, hidden or not.

**Why an estimate and not an exact number from somewhere cheaper.** There is
no such number. `bas_sync_checkpoints.held_count` is the count inside the
station's own buffer span, by design - it is what the completeness check
compares with the station - and sums to a sixth of the table on the
development copy. `sum(bas_ingest_runs.records_written)` is per station and
15 rows short of the count on the same copy, because a run row and the rows
it wrote are not one transaction's worth of truth. A counter table, a trigger
on the collector's inserts or a cache would each give an exact number and
each is a second thing that has to stay right on a table whose rows cannot be
re-fetched; the owner ruled all three out, and the collector was not to
change.

**Why the planner's arithmetic and not `reltuples` alone.** `reltuples` stands
still between two visits by autovacuum, and on a table that only grows that
is up to a tenth of the table. Rows-per-page as last measured, times the
pages on disk now, is what the planner itself uses, and it moves with the
table: 5,759,577 against a count of 5,759,600 on synthetic data, 86,942
against 87,100 on the development copy of the real data. A test holds the
figure to `EXPLAIN`'s row estimate, and another triples the table after an
`ANALYZE` and holds it within five percent.

**Why nothing under a filter, rather than a scoped count.** The statistics
are the whole table's. A scoped figure means reading the rows again - the
cost this change removes - and the whole-table figure beside *in Liberty
Center* would be a wrong number that looks right. "Leave it out" is the one
option that cannot mislead; the row closes to three tiles so the gap does not
read as a figure that failed to load.

**Why NULL, and no tile, when the statistics cannot say.** A table never
analysed has `reltuples = -1`. Treating that as zero would put *about 0*
over a restored database holding years of readings. One leaf of a partitioned
table that nobody has analysed makes the whole answer NULL for the same
reason: a sum that silently leaves a partition out is a smaller number with
nothing saying so. `bas_readings` is not partitioned today; the fragment sums
over leaves anyway because the first draft used `pg_partition_tree` alone,
which returns no rows for an ordinary table, and returned NULL for the only
table it is used on.

**Why the field was renamed.** `totals.totalReadings` became
`totals.readingsEstimate`, `number | null`. A field that kept its name and
changed its meaning would have compiled everywhere it was used as a count;
the rename made the compiler list every reader, and there were two: the
screen and `scripts/bas-health-oracle.ts`.

**What reads the exact count, and still gets it.** Nothing outside this page
read this page's number except the oracle script. Grafana's *Total readings*
panel, the MCP server's summary, the collector's own status query,
`verify_chain.py` and Analyze each run their own `count(*)`; no `bas_v_*`
view counts readings. The oracle now prints the screen's estimate beside
Grafana's count and judges it within five percent (`EST`), or skips the line
when the screen shows no total (`SKIP`).

**What breaks if you undo it.** Put `count(*)` back and the page is three to
six seconds slower on every load, and the slowest loads sit near the old
5-second limit again. Show the estimate under a filter and a building reads
the whole company's total. Drop the word *about*, or print the estimate to
the last digit, and the screen claims a precision it does not have. Read
`reltuples` without scaling and the tile lags the table by up to a tenth
between autovacuum's visits. Eighteen mutations of this kind were run on
2026-12-11 and each fails a named test.

`lib/modules/bas/row-estimate.ts`; `lib/modules/bas/service.ts`
(`reading_totals`); `runbook.md` → *Collection Health's Total readings says
"about", or the tile is not there*, *Collection Health says "That did not
load" on a first load and works on reload*;
`tests/bas-health-reading-totals.test.tsx`.
