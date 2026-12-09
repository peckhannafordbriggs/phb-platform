# Runbook

> **Three applied migrations still say `docs/runbook.md` in a SQL comment.**
> This file moved to the repo root; those were left alone deliberately. Prisma
> stores a checksum of every applied migration, so editing one that has already
> run makes `prisma migrate` refuse to proceed against any database that has it.
> A stale path in a comment is cheaper than that. New migrations should say
> `runbook.md`.


Failure modes, what they look like, and what to do. Written during each phase,
not after.

Assume the reader has never seen this codebase. The current operator leaves in
December 2026.

**Nothing in this file touches the existing change-order system.** The platform
reads the mailbox through Graph and never touches the flows. Do not restart,
re-authorize, or edit a Power Automate flow while diagnosing a platform
problem — they are unrelated.

---

## Filling in `.env.local` on a new machine

`cp .env.example .env.local` gives you the variable names. This is where each
value comes from.

**You can generate most of them yourself.** Only three things have to be
requested, and two of those are already written down below.

### Generate yourself

| Variable | How |
|---|---|
| `DATABASE_URL` | Your own local Postgres. `createdb phb_platform`, then `postgresql://USER:PASSWORD@localhost:5432/phb_platform?schema=public` with your own local credentials. Nobody else needs to know this password. |
| `TEST_DATABASE_URL` | Same server, **different database**. `npm run db:test:setup` creates it. The suite truncates every table and refuses to start if this matches `DATABASE_URL`. |
| `MIGRATE_DEV_DATABASE_URL` | Same server, a **third** database, empty: `createdb phb_platform_dev`, then `postgresql://USER:PASSWORD@localhost:5432/phb_platform_dev`. The only database `prisma migrate dev`, `migrate reset` and `db push` can reach; the CLI refuses all three if it is unset. See *Which command touches which database*. |
| `AUTH_SECRET` | `npx auth secret`. Yours alone — it only signs session cookies on your machine, so it does not need to match anyone else's. Do not ask IT for this. |
| `AUTH_URL` | `http://localhost:3000`. |
| `BOOTSTRAP_ADMIN_EMAIL` | Your own work address is enough locally. It seeds an admin row in *your* database and has no effect anywhere else. |
| `PHB_ALLOW_SEND` | `false`. Always. Never set it to `true` outside production — development runs against the live `changeorder@phb1899.com` mailbox and there is no test mailbox. |
| `BAS_REPORTS_ALLOW_SEND` | `false`, except during a deliberate, supervised test of report email from your own machine (*Turning report email on* → *Locally*). `BAS_MAILBOX` may stay blank: it defaults to `controlls@phb1899.com`. |
| `CO_MAILBOX` | `changeorder@phb1899.com`. |
| `ALLOWED_EMAIL_DOMAINS` | `phb1899.com`. Confirm the full verified-domain list with IT only if a legitimate account is being rejected with `domain_not_allowed`. |

### Copy from this runbook

These are identifiers, not credentials. They appear in every authorization URL
the app generates, so there is nothing to protect and no request to make:

| Variable | Value |
|---|---|
| `AUTH_MICROSOFT_ENTRA_ID_ID` | `220921c1-f23e-4d01-b354-736884ba3d00` |
| `AUTH_MICROSOFT_ENTRA_ID_TENANT_ID` | `48f37f84-1c36-4b3e-986c-b8b7196ad49d` |

Both are also in *What expires, and when* below, which is where they are
maintained.

### Request from IT

Only these. Everything else above you can do without talking to anyone.

| Variable | Who owns it | What to ask for |
|---|---|---|
| `AUTH_MICROSOFT_ENTRA_ID_SECRET` | Owner of the **SSO** app registration (client ID above) | The current client secret **value**, sent over something that is not email. Needed only to sign in — see below. |
| `GRAPH_CLIENT_ID`, `GRAPH_TENANT_ID` | Owner of the **Graph** app registration | Both IDs. Not secret. |
| `GRAPH_CLIENT_SECRET` | Same | A client secret value for local development. Production never has one. |
| `BAS_MAIL_CLIENT_ID`, `BAS_MAIL_TENANT_ID` | Owner of the **phb-platform-bas-mail** app registration (Request 7 below) | Both IDs. Not secret. Blank: the Reports worker records every email as not configured. |
| `BAS_MAIL_CLIENT_SECRET` | Same | A client secret value for local development. Production never has one and refuses to send with one. |

| `PHB_PLATFORM_CO_REVIEW_APP_CLIENT_ID`, `PHB_PLATFORM_CO_REVIEW_APP_TENANT_ID` | Owner of the **phb-platform-co-review** app registration (Request 5 below) | Both IDs. Not secret. |
| `PHB_PLATFORM_CO_REVIEW_APP_SECRET` | Same | A client secret value for local development. Production never has one. |

`CO_REVIEW_SHAREPOINT_FOLDER` you find yourself: the `_needs_review` folder as
`ids:<driveId>/<itemId>`, or its browser URL (not an `AllItems.aspx?id=` link).
See *Needs Review says it is not connected* for how to get the ids. All four
may stay blank: the Needs Review tab then reports itself not connected and
nothing else changes.

`GRAPH_MANAGED_IDENTITY_CLIENT_ID` is **Azure only**. Leave it empty locally.

`ANTHROPIC_API_KEY` and `CO_ANTHROPIC_API_KEY` are neither generated nor IT's:
each comes from the company Anthropic Console, and the platform owner holds
them. **They are two different keys, one per module** (since 2026-10-16).
`ANTHROPIC_API_KEY` is BAS Analyze's - blank disables the Analyze tab and
nothing else (locally it is also what the CIP worker and Freeze Protection's
schedule import fall back to). `CO_ANTHROPIC_API_KEY` is Change Orders' - blank disables the
Phase 12 Part D engine calls and nothing else, and as of 2026-10-16 Part D is
not built, so nothing reads it yet. Both names are decided in `lib/env.ts`
(`ANTHROPIC_API_KEY_VAR`, `CO_ANTHROPIC_API_KEY_VAR`); do not introduce a
third, and never make one fall back to the other - the first name is the
Anthropic SDK's default, which is exactly why the second is not it
(`tests/anthropic-key-per-module.test.ts`). In Azure each is a Key Vault
reference - see *Secrets set by hand in Key Vault* below.

**Wording that gets a useful answer**, because "send me the client secret" gets
the Secret ID about half the time:

> For the app registration with client ID `<id>`: I need the **Value** of a
> current client secret (not the Secret ID — the Value is only shown once, at
> creation, so a new one may need to be generated). It is for local development
> on the PHB Platform. Please send it over Teams rather than email.

### What you can do before those requests come back

The app boots and the test suite runs with **no Microsoft values at all beyond
the two IDs above**. `lib/env.ts` requires exactly five variables at boot:
`DATABASE_URL`, `AUTH_SECRET`, `AUTH_MICROSOFT_ENTRA_ID_ID`,
`AUTH_MICROSOFT_ENTRA_ID_TENANT_ID`, `ALLOWED_EMAIL_DOMAINS`. A missing one
fails on boot naming the variable.

So, waiting on IT:

| | Without the SSO secret | Without the Graph values |
|---|---|---|
| `npm run dev`, pages render | works | works |
| `npm test` | works — the suite never authenticates against Microsoft | works |
| Signing in | **fails** at Microsoft with `AADSTS7000215` | works |
| Change Orders mailbox health | n/a | reports `configured: false` and names the missing variables — this is a normal state, not an error |

The Graph values are the ones you can most safely be missing: the module reports
itself unconfigured and nothing else degrades.

### Never

Do not copy `.env.local` from another developer, and do not paste one into chat
or a ticket. It contains a database password and a client secret in plain text.
The file is gitignored and must stay that way — `.gitignore` covers it with
`.env.*`.

---

## The mailbox is not connected

**Symptom.** `GET /api/modules/change-orders/mailbox/health` returns `200` with

```json
{ "data": { "configured": false, "missing": ["GRAPH_CLIENT_ID", "GRAPH_TENANT_ID"], "folders": [] } }
```

**This is not a failure.** It is the deliberate answer when no Graph credential
is configured. The platform boots, signs people in, and serves the admin screen
in exactly this state — the Graph variables are *not* part of the boot-time
environment check, so a missing credential degrades the Change Orders module and
nothing else.

**Fix.** Set the variables named in `missing`. They are, in full:

| Variable | Where | Notes |
|---|---|---|
| `GRAPH_CLIENT_ID` | everywhere | The Graph app registration, **not** the SSO one |
| `GRAPH_TENANT_ID` | everywhere | The PH+B tenant |
| `GRAPH_CLIENT_SECRET` | local development **only** | Refused outright in production — see below |
| `GRAPH_MANAGED_IDENTITY_CLIENT_ID` | Azure only, optional | Omit to use the system-assigned identity |
| `CO_MAILBOX` | everywhere | `changeorder@phb1899.com` |

Restart after changing them: Next.js reads `.env.local` at boot, and the token
cache and Graph client are memoised per process.

`missing` names variables, never values. A blank variable (`GRAPH_CLIENT_ID=""`)
counts as absent rather than malformed, which is why `.env.example` can ship them
empty.

---

## The mailbox health endpoint fails

Every response below carries a non-technical message; the specific `code` and the
server log are where the diagnosis is. All of them are `500` except `not_found` —
`docs/07-conventions.md` fixes the status set, so integration failures are
distinguished by `code`, not by status.

| `code` | Log `outcome` | Cause | Fix |
|---|---|---|---|
| `mail_not_configured` | `not_configured` | No credential, or `GRAPH_CLIENT_SECRET` set in production. | See above. |
| `mail_auth_failed` | `auth_failed` | Entra refused a token. Locally: expired or wrong `GRAPH_CLIENT_SECRET` (`AADSTS7000215`). In Azure: no managed identity assigned, or the federated identity credential is missing from the app registration. | Rotate the local secret; in Azure check the identity assignment. |
| `mail_access_denied` | `mailbox_forbidden` | **Almost always the ApplicationAccessPolicy.** Graph returned 403. | See the next section. |
| `mail_busy` | `throttled` | Graph throttled us and the single retry also failed. | Wait. Do not add retries — see below. |
| `mail_unreachable` | `network` | The request never got an answer. Outbound network or DNS. | Check egress from the container app. |
| `not_found` (404) | `not_found` | The folder or message is gone. Power Automate moves messages constantly, which is why every request sends `Prefer: IdType="ImmutableId"`. | Re-read the folder listing; the ID was captured before a move. |

The log line is `"event":"mail.graph_call_failed"`, and its `reason` field carries
`operation`, `status`, `code` and Microsoft's `requestId`. **Quote the
`requestId` when opening a ticket with Microsoft.** The response body and the
access token are never logged.

---

## The Change Orders tab shows a problem

The mailbox screen has four states that are not failures, and they are the ones
most likely to be reported as bugs.

| What the user sees | What it means | What to do |
|---|---|---|
| **"Nothing to review"** in Drafts | The Drafts folder is empty. It is empty most of the day — the automation produces drafts in bursts. | Nothing. This is the normal resting state and the default view. |
| **"The mailbox is not connected yet"** | No Graph credential is configured. Every pane shows this together, not one pane failing. | *The mailbox is not connected*, above. |
| **"That message is no longer here"** | The message was moved or sent between the list being drawn and the row being clicked. Power Automate moves messages constantly. | Nothing. The list refreshes itself. It is a normal event, not an error. |
| **"N inline images are referenced by this message but not attached to it"** | The body names a `cid:` image that no attachment on the message carries. Every inline image the message does carry is simply shown; this note is only for the ones it does not. | Nothing. Outlook has no bytes to draw either. See *Images in a message body* below. |
| **A message opens on a blank area, or shows dashed boxes where pictures should be** | Two different causes, fixed together on 2026-11-12: a hidden preheader whose hiding styles were stripped, and `cid:` images that were never fetched. On a build from before that date both are expected. | Confirm the build date. See *Images in a message body* and *A message opens on a blank screen* below. |
| **A message looks different from the same message in Outlook** - missing divider lines between quoted replies, double-spaced paragraphs, a plain table where Outlook shows a grey header row | Before 2026-12-01 the sanitizer dropped Outlook's own spellings of borders and lengths and the message's own stylesheet. | Confirm the build date. See *A message looks different in the pane than in Outlook* below. |
| **"N remote images were blocked"** with a *Show images* button | Genuinely remote images. Loading one tells the sender the message was opened, by whom and when, so it is a per-message decision. | Nothing. Click it if the images matter. |
| **"N subject matches, newest first. Search does not look inside messages."** | Search matches the subject only, by design — `$search` returns ids that go stale on a move, so it is not used. Results are sorted by the service, because Graph will not sort a filtered collection. | Nothing. To find text inside a message, use Outlook. See *Folder search* below. |
| **"Showing the first N subject matches — there are more"** | The search hit its 500-match cap. | Narrow the term. The cap and why it is reported are under *Folder search* below. |

**Real failures** show "That did not load" with a Try again button, and the
underlying code is in the log as `"event":"mail.graph_call_failed"`. The
`outcome` field names which — `auth_failed`, `mailbox_forbidden`, `throttled`,
`network`. Each has its own section above.

---

## A complete CO scrubs but `vendor_drafts.json` never appears

**Phase 12 Part B, and found by the differential test rather than by reading.**

**Symptom.** A complete CO scrubs and routes to *3 - Ready for Vendor Pricing*
normally. `scrub_result.json` is written. But `vendor_drafts.json` is absent,
a `vendor_drafts.json.tmp` is left in the attempt folder, and the run report
carries `WARN: '<CO>' vendor_drafts.json write error`. Gate B therefore drafts
no vendor emails and the CO stops silently.

**Cause.** The file-access interface refuses to write any of the four Power
Automate sentinel filenames unless the caller passes `allow_sentinel=` naming
which one it means. `write_text_via_tmp` authorised the *destination* but not
the rename that completes the write — so the temp file landed and the rename
onto `vendor_drafts.json` was refused by the guard protecting it.

**Fix.** The authorisation is carried through to `replace()`. A test pins the
rule that a sentinel name plus a suffix is **not** a sentinel:
`vendor_drafts.json.tmp` cannot trigger a flow and must not be blocked.

**Why it is in this runbook at all.** It is fixed and cannot recur in that exact
form. It is here because the shape recurs: a guard that refuses the operation it
was installed to permit, failing on the half of the pipeline that has vendors in
it, with the only symptom a WARN in a report nobody reads. If a sentinel stops
appearing, check the guard before checking Exchange.

## The Change Orders screen feels slow

**Measure before changing anything.** `scripts/co-measure.ts` instruments the
transport and attributes every Graph request to the operation that caused it:

```bash
npx tsx scripts/co-measure.ts     # read-only, writes nothing, never sends
```

What it reported against the live mailbox, and what each number means:

| Operation | Graph requests | Wall | Note |
|---|---|---|---|
| `listFolders()` | **11** | **~800ms** | The folder pane, on every mount. Was ~1,300ms — see below. |
| `listConversations()` | 1 | 90–170ms | **The default list path.** Grouping is on. |
| `listMessages()` | 1 | 90–520ms | Flat mode only. |
| `getMessage()` | 1 | ~120ms | Opening a message. |
| `listAttachments()` | 1 | ~90ms | Second call the reading pane makes. |
| `searchMessages()` | 1 | ~90ms | One subject search. |
| `getDraftForEdit()` | 1 | ~95ms | One lock-refresh tick. |

Plus **~400ms of token acquisition** on the first Graph call in a process, which
`@azure/identity` performs on its own HTTP pipeline and so does not appear in the
request counts above. Cached in-process afterwards, so it is paid once per
container instance rather than per page load.

A cold mount is therefore **12 requests and ~830ms of Graph time**, and eleven of
those twelve are still the folder tree.

### Conversation grouping is not what makes it slow

Worth stating because it is the obvious suspect and it is wrong. Grouping
defaults on, and a grouped read collects the folder to a cap — up to 5 pages of
100 — so it *could* be five requests. Measured, it is **one**: every folder in
this mailbox fits in a single page, Drafts holds 0 messages and Inbox 11. The cap
has never engaged. A folder that grew past 100 messages would change that, and
`co-measure.ts` reports the conversation count and whether the read was capped —
so re-run it rather than assuming.

The per-request grant check is not it either: `requireModuleAccess` is two
indexed queries at 0.7ms and 0.9ms median.

### The alias lookups used to be serialised behind the walk

`resolveWellKnownFolders()` resolves four fixed names to four ids and has **no
data dependency on the folder walk**, but it was awaited after it — so four
requests that already ran in parallel with each other were queued behind a chain
they never needed to wait for. Started alongside the walk instead:

```
before   11 requests, ~1,300ms wall, 1,400ms summed, concurrency 1.08x
after    11 requests,   ~800ms wall, 1,600ms summed, concurrency 1.8x
```

Same requests, same results, ~450ms off every cold mount. If a `catch` is ever
added to that promise, keep it attached rather than awaited, or the
serialisation comes back silently and nothing fails.

**If the screen still feels slow after this, check which environment.** In
`npm run dev` Next.js compiles a route on first hit, which can add seconds that
do not exist in a production build. A transport measurement will not show it,
because it is not transport.

### Why the folder walk is eleven requests

One listing of the top level, then one per parent per level — a level's paths are
not known until the level above comes back, so *that* part cannot be
parallelised — plus four well-known alias lookups (`/mailFolders/inbox`,
`drafts`, `sentitems`, `deleteditems`) which run in parallel with each other and,
since the fix above, with the walk as well. `wellKnownName` is beta-only, which
is why those four exist at all.

Eleven is therefore the floor for a cold walk of this mailbox, and the time is
now roughly the walk's own depth rather than the walk plus the aliases.

**It is now cached in memory for 30 seconds**, which docs/03 permits explicitly:
"Short-lived in-memory cache only (seconds), for list views." Re-measured: the
second read is **0 requests, 0ms**. The cache holds the in-flight promise, not
just the result, so the folder pane and the message list mounting together share
one walk instead of starting two.

The cost: a folder created or renamed in Outlook can take up to 30 seconds to
appear. The pane's *Try again* and any reload after that window pick it up.

**Messages are deliberately NOT cached.** A stale folder list is cosmetic; a stale
message list during a review means somebody could act on a draft that has already
been sent. `tests/mail-folder-cache.test.ts` asserts four reads make four
requests, so that boundary cannot drift.

### What was NOT the cause

Both were checked rather than assumed:

- **Dev-mode compilation** is a one-off, not persistent. First hit to a route
  ~640ms, then 25–50ms warm. Real, but it does not explain a screen that stays
  slow. Note that authed API routes answer 401 in ~10ms because middleware
  short-circuits before the route compiles, so timing those measures nothing.
- **A fast polling loop.** The message list polls every **20s** (**60s** when
  this was investigated; lowered in Phase 9 once the latency was measured) and
  only while the tab is visible; the draft lock refreshes every **45s** and only
  while the editor is open. No effect in either component can re-trigger itself - the one that
  could was the bug below. `reactStrictMode` is unset and there is no
  `<StrictMode>` in the tree, so effects are not double-invoked in dev either.

### The bug that was hiding in there: the editor reset itself every 60 seconds

Found while auditing effect dependencies for a loop, and worth its own note
because the symptom was reported as something else entirely.

The draft editor's open effect had `onGone` in its dependency array, and the
workspace passes `onGone` as an inline arrow - a new function identity on every
one of ITS renders. That effect resets `loaded`, `state`, `saved`, `sourceMode`
and `save` to their initial values, releases the advisory lock in its cleanup,
and re-reads the draft.

The workspace re-renders on every poll of the message list - every 20 seconds
since Phase 9, and 60 when this was found, so the fix matters more now. So
the editor wiped itself roughly **every 60 seconds**: anything typed since the
last autosave was lost, the paragraph box emptied, and the lock was dropped and
retaken. It was reported as *"the page refreshed mid-sentence and my text ended up
in a different field"* - the same words as the append bug above, and both were
real.

**The rule this leaves behind:** an effect's dependency array must not contain a
callback the parent rebuilds each render. Those callbacks live in a ref
(`callbacks.current`) and the open effect is keyed on the draft only -
`messageId` and whether images are on. If the editor ever starts losing keystrokes
again, check that array first.

---

## The dev overlay says `[object Event]` and the page keeps reloading

**Symptom.** In development only: Next's error overlay shows a runtime error whose
whole message is `[object Event]`, attributed to `coerceError` /
`onUnhandledRejection`. There is no stack worth reading and no clue what failed.
The page reloads itself, repeatedly, and anything typed is lost.

**This is not application code.** Next coerces a rejection with
`new Error('' + reason)`, so `[object Event]` means the rejected value was a DOM
`Event` rather than an `Error`. Nothing in this codebase rejects with an Event —
every promise the mail module starts with `void` ends in a catch-all. The two
places in the dependency tree that reject with an Event are:

```
react-dom-client.development.js    linkInstance.onerror = reject   (a stylesheet)
next/dist/client/app-bootstrap.js  el.onerror = reject             (a script)
```

Both mean **a CSS or JS chunk failed to load**. The reload is Next's dev client
trying to recover.

**The usual cause: something rewrote `.next` while `next dev` was serving.**
Running `npm run build` is the common one — `next build` and `next dev` share the
same `distDir`, so a build replaces the chunk files a browser tab is already
holding URLs for. The next chunk request 404s, the promise rejects with the load
event, and the page reloads. Anything half-typed in the draft editor goes with
it.

**Fix.** Restart the dev server, then hard-reload the tab. To confirm that is all
it was:

```bash
curl -s http://localhost:3000/signin -o /tmp/page.html
grep -oE '/_next/static/[^"?]+' /tmp/page.html | sort -u |
  while read -r a; do echo "$(curl -s -o /dev/null -w '%{http_code}' "http://localhost:3000$a") $a"; done
```

Every line should be `200`. A `404` is the whole story.

**Avoid it:** do not run `npm run build`, `npm test` in watch mode, or anything
else that writes `.next` while a dev server is up and somebody is using the page.
Nothing about this can happen in production — the overlay does not exist there and
chunks are immutable.

---

## The folder tree looks wrong or incomplete

**Symptom.** A folder that exists in Outlook is missing from the tree, or
`Projects` appears with nothing under it.

**First, the shape is not what it looks like.** `Projects` is a **child of
Inbox**, not a top-level folder. Project folders are at depth 2 and their
contents at depth 3. The live mailbox has **19 folders**, and the tree walks to
depth 5.

| Cause | What you will see | Fix |
|---|---|---|
| The tree was truncated | `"event":"mail.folder_tree_capped"` in the log, with `reason` naming `MAX_FOLDER_DEPTH` or `MAX_FOLDERS` | Raise the constant in `lib/modules/change-orders/mail/service.ts`. It is logged rather than silent precisely so this is answerable. |
| A folder is nested deeper than 5 levels | Same log line, `reason: MAX_FOLDER_DEPTH` | As above. Consider whether the mailbox structure is what you want first. |
| A well-known folder has no label | `"event":"mail.well_known_folder_unresolved"` | The mailbox is missing that special folder, or Graph refused the alias. The tree still renders; only the label is absent. |

**Do not add `wellKnownName` to a `$select` to "fix" a missing label.** It is a
beta-only property and asking v1.0 for it fails every folder read — see the next
section.

---

## Images in a message body — three kinds, and how each is shown

Reported twice. First (2026-09) — *"I opened a message and only saw broken
placeholders, and the Show images banner never appeared."* The banner was
working; the message had no remote images at all. Then (2026-11-12) — *"emails
with pictures in the body show blank gaps where the pictures should be"*: the
`cid:` images were never fetched, and a hidden preheader made one message open
on a blank screen (next section).

A mail body can carry three kinds of image, and they are not interchangeable:

| In the source | What it is | What the platform does |
|---|---|---|
| `src="https://…"` | **Remote.** Loading it tells the sender the mail was opened, from which IP, and when. | src removed, counted as `remoteImagesBlocked`, amber note with a *Show images* button. |
| `src="cid:…"` | **Inline.** An attachment on this very message, named by its Content-ID. No privacy question — loading it costs nothing and tells nobody anything. | **Shown**, since 2026-11-12: the src becomes the platform's own signed link to the attachment, served by `GET /api/modules/change-orders/messages/{id}/inline-images/{attachmentId}`. One the message does not actually carry has its src removed and is counted as `inlineImagesUnresolved`, with a neutral note and no button. |
| `src="data:…"` | Inline bytes, already in the body. | Left completely alone. It needs no fetch. |

**How an inline image is served, and why it is a signed link rather than a
cookie.** The reading pane is a sandboxed iframe with no `allow-same-origin`,
so its origin is opaque and the browser sends **no session cookie** with the
images it loads — measured in Chrome and Edge on 2026-11-12 (`Sec-Fetch-Site:
cross-site`, cookie absent; the same `<img>` in the top document carries it).
A route behind `withMailbox` would answer 401 to every image. So the message
route, which *is* behind the grant, writes a link for each image it resolves:
this message, this attachment, an expiry one hour out, and an HMAC over the
three under a key derived from `AUTH_SECRET`. The image route checks the
signature and the expiry and nothing else, fetches the bytes through the same
`downloadAttachment` the download link uses, decides the type **from the
bytes** (PNG, JPEG, GIF, WebP, BMP; anything else, SVG above all, is 404),
and answers `inline` with `nosniff`, `no-store` and a sandboxing CSP. No
image byte is written anywhere. `WHY-ITS-BUILT-THIS-WAY.md` § 82 has the
alternatives that were weighed.

**Three things Graph does that the code has to know.** `hasAttachments` is
`false` on a message whose only attachments are inline images — the mail
filter's banner icons, a colleague's pasted screenshot — so the service reads
the attachments whenever the body contains `cid:` as well as whenever Exchange
says there are some. `contentId` is on the `fileAttachment` subtype and must be
selected as `microsoft.graph.fileAttachment/contentId`; a bare `contentId`
fails the whole request with 400. And Exchange gives *ordinary* attachments a
Content-ID too (the PDF on the `Reminder — Change Order pricing` reply has
one), so a Content-ID is matched only against attachments whose declared type
is an image, and the route still decides from the bytes.

**In this mailbox, nearly every message with images has inline ones.** On
2026-11-12, 10 of the 35 messages received since mid-October carried `cid:`
images: the mail filter's two banner icons on every inbound message, the
automation's failure notifications (2 inline, 4 remote), and internal replies
on the `RFI 267.1` thread with pasted screenshots (1–2 inline, nothing
remote, `hasAttachments: false` on most).

**An image link that stopped working.** A link is good for an hour from the
moment the message was read. If a pane has been open longer than that and
something makes the frame re-render, the images reload and the route answers
`403 inline_image_link_expired`; reopening the message writes fresh links.
`403 inline_image_link_invalid` means the signature did not match: the link
was altered, or was written under a different `AUTH_SECRET` — rotating that
secret invalidates every link in every open pane at once, which is harmless.

**A picture that still shows as a dashed box.** The note above the body says
how many images the message *references but does not carry*. That is the
message's own state — a `cid:` with no matching attachment — and Outlook has
no bytes to draw either. If the note is absent and a box still shows, the
image route refused the bytes: the attachment is not a raster image (an SVG
logo, say), or `downloadAttachment` refused it as over 25 MB. The log line is
the route's own `mail.graph_call_failed` or a 404 on the inline-images path.

---

## A message opens on a blank screen, with its text further down

**Symptom.** A reply with no pictures at all opens on a mostly blank pane; the
*Report This Email* link sits a few hundred pixels down, and the text below it.
In Outlook the same message starts at the top.

**Cause.** The company's mail filter (INKY) injects a banner at the top of every
inbound message, and the banner starts with a hidden "preheader" `<div>` holding
about two hundred characters of From / Sent / To text, hidden with
`display:none; max-height:0; overflow:hidden; max-width:0; font-size:1px;
color:#fff`. The sanitizer's style allowlist had `max-width` and `font-size`
but not `display`, `max-height` or `overflow`, so the hiding declarations were
dropped and the sizing ones kept: the text wrapped one character per 1px line
and pushed everything down by its own length. Josh Bittner's reply of
2026-11-05 on `CCHMC RFI 310` was the report; it has no images.

**Fix (2026-11-12).** `display` (a closed list of flow values), `visibility`,
`overflow` and `max-height` are on the allowlist, with the rule the table is
built on intact — none can name a URL or position anything. `opacity` is still
out, on purpose: a zero-opacity link is invisible and still takes a click.
`tests/mailbox-body-render.test.ts` renders the preheader as it arrived.

## A message looks different in the pane than in Outlook

**Symptom.** A thread in the Mailbox pane or on Needs Review lacks the thin
line above each quoted *From / Sent / To / Subject* block, reads
double-spaced, or shows a plain table where Outlook shows a grey header row.

**Cause.** Up to 2026-12-01 the sanitizer refused Outlook's own spellings:
borders written style-colour-width (`border-top:solid #E1E1E1 1.0pt`, the
divider above every quoted header), lengths with a leading dot or four
decimals (`.5in`, `14.6667px`), and `background:#D9D9D9`; and it discarded
each message's `<style>`, which is where `p.MsoNormal {margin:0}` lives.
`WHY-ITS-BUILT-THIS-WAY.md` § 100 has the measurement.

**Fix.** On a build from 2026-12-01 those survive: the message's simplest
stylesheet rules are applied as inline style
(`lib/modules/change-orders/mail/message-styles.ts`) and the allowlist in
`sanitize.ts` takes Outlook's spellings. What is STILL refused, on purpose:
`opacity`, anything that positions (`position`, `top`, `float`, ...), any
property that can name a URL (`background-image`, the `background` shorthand
with anything but a colour, `border-image`, `cursor`, ...), complex
selectors and every `@` rule. A message whose look depends on those will
differ, and should. Remote images stay behind *Show images*. To see what a
given message loses, read the declaration it carries and test it against
`ALLOWED_STYLES` in `sanitize.ts`; add a spelling only with a test in
`tests/mail-sanitize-outlook.test.ts`, written as synthetic markup - never a
real message (CLAUDE.md prohibition 8).

---

## Folder listing fails with 400 BadRequest

**Symptom.** Every folder read fails. The log shows
`"outcome":"unexpected"` with `status=400 code=BadRequest`, and the Graph body
reads *"Parsing OData Select and Expand failed: Could not find a property named
'wellKnownName' on type 'microsoft.graph.mailFolder'."*

**Cause.** `wellKnownName` exists on `mailFolder` in the Graph **beta** endpoint
only. Asking v1.0 for it in `$select` fails the entire request — it is not
ignored. This happened once, in Phase 4 Part B, the first time the real credential
was used.

**How the platform avoids it.** `FOLDER_SELECT` in
`lib/modules/change-orders/mail/service.ts` does not include it, and
`resolveWellKnownFolders()` identifies the special folders by requesting their
aliases instead — `/mailFolders/inbox`, `/drafts`, `/sentitems`,
`/deleteditems`. A test asserts no request ever contains `wellKnownName`.

**If you add a folder property**, check it exists in **v1.0** first. The published
`@microsoft/microsoft-graph-types` package is a reliable signal: if the property
is missing from the type, it is usually beta-only, and casting around the type is
how this bug got written in the first place.

**Do not match special folders on `displayName`.** It is localised to the
mailbox's language and any user can rename a folder in Outlook.

---

## `mail_access_denied` — the access policy

**Symptom.** Authentication succeeds, then every mailbox read returns
`mail_access_denied` / a Graph 403.

**Cause.** The Graph app registration holds `Mail.ReadWrite` and `Mail.Send` as
**application** permissions, which reach every mailbox in the company unless an
Exchange **ApplicationAccessPolicy** restricts them to a mail-enabled security
group containing only `changeorder@phb1899.com`. A 403 means the policy is
denying the mailbox — or is denying *everything* because it was scoped wrongly.

**Two things that look identical and are not.**

- The policy applies and is correct → reads succeed.
- The policy silently did not apply → reads succeed **against every mailbox in
  the company**.

The second is the dangerous one, and it does not announce itself. That is why
Part B of Phase 4 includes reading a *different* mailbox with the same credential
and confirming a 403. IT's `Test-ApplicationAccessPolicy` output is their
verification; that read is ours.

**Also note:** an access policy change can take **up to an hour** to propagate.
A 403 immediately after IT reports the policy is in place may simply be early.
Re-check before escalating.

### The fence was verified from our side on 19 August 2026

IT's `Test-ApplicationAccessPolicy` reported Granted for
`changeorder@phb1899.com` and Denied for another user's mailbox. That is their
check. Ours, run with the real credential against a different real mailbox in the
tenant, returned:

```
403  ErrorAccessDenied
Access to OData is disabled: [RAOP] : Blocked by tenant configured AppOnly
AccessPolicy settings.
```

Both halves matter, and a policy that silently did not apply looks identical to
one that did until something tries. **Re-run this check whenever the app
registration's permissions change, or the policy is edited, or the credential is
replaced.** The mail service cannot perform it — the mailbox is not a parameter on
any of its methods, by design — so it needs a throwaway script that builds a raw
Graph client with the same credential and points it at another mailbox:

```ts
const raw = createGraphClient({ tokenProvider: graphTokenProvider() });
await raw.api(`/users/${someone.else}/mailFolders`).select("id").top(1).get();
// expect 403 ErrorAccessDenied
```

`$select=id` only, so that if the fence is ever broken the check reads as little
of someone's mailbox as possible. **A 200 here is an incident**: stop using the
credential and tell IT.

---

## Graph throttling

**Symptom.** `mail_busy`, and a log line `"event":"graph.throttled"` with
`outcome: retrying_once`.

**Expected behavior.** A throttled request (`429`, `503`, `504`) is retried
**exactly once**, after the delay Graph asks for in `Retry-After`, capped at 30
seconds. A second failure is surfaced to the caller.

**Do not raise the retry count.** Throttling here concentrates on one mailbox
through one app identity — roughly 10k requests per 10 minutes, about 4
concurrent in practice. Retrying harder makes the throttle deeper and longer.
If this becomes common, the cause is a polling interval that is too aggressive,
not a retry count that is too low.

**What the Change Orders screen contributes.** It polls the selected folder every
**20 seconds**, and **only while the tab is visible** — switching away stops the
timer, and returning fires one catch-up read. A search is never polled, and
neither is a flat list somebody has paged back through.

The arithmetic, against the ~10,000 requests per 10 minutes above:

| | requests / 10 min | share of budget |
|---|---|---|
| one focused tab | 30 | 0.3% |
| three focused tabs | 90 | 0.9% |
| one focused tab, folder over 100 messages | 150 | 1.5% |

**180 requests an hour per focused tab.** One request per poll, because every
folder in this mailbox fits inside a single page of 100; a folder that outgrew
that would make a grouped poll up to 5 *sequential* requests, which is the 1.5%
row. The budget would take roughly 300 simultaneously-focused tabs at this
interval, against an expected 1–3.

The **4-concurrent-per-mailbox** limit is not the binding one either. A poll is
one sequential request of ~200ms, so a single tab never has more than one in
flight, and three tabs at 20s overlap only by accident.

A backgrounded tab costs nothing, which is the part that matters most — it is
what stops a tab left open over a weekend being the real bill.

**It was 60 seconds until Phase 9.** Lowered because the latency was measured
rather than guessed: a platform write is visible in a folder listing on the first
250ms poll, so Exchange contributes almost nothing and the interval was the
entire user-visible delay. See *Is Part B (change notifications) worth building?*
below.

If throttling does become a problem, raise `POLL_INTERVAL_MS` in
`app/(modules)/change-orders/mailbox-workspace.tsx` before touching anything in
the retry path. Check first whether a browser tab was left open somewhere with
the polling still running — that is the likelier cause than the interval itself.

---

## Who sent a message, and when

**`audit_events` is the only record.** Under app-only auth Exchange records the
*application* as the sender, not the person — the Sent Items copy in
`changeorder@phb1899.com` says nothing about which employee clicked send. This
row is it.

```sql
SELECT a.occurred_at,
       e.email                AS sent_by,
       a.metadata->>'subject' AS subject,
       a.metadata->'to'       AS recipients
FROM audit_events a
LEFT JOIN employees e ON e.id = a.actor_employee_id
WHERE a.action = 'mail.sent'
ORDER BY a.occurred_at DESC
LIMIT 50;
```

`mail.draft_edited` records who changed a draft and which fields, never the
content.

**A send with no audit row is possible, and is logged.** The row is written after
Exchange confirms the send, because recording a send that never happened is worse
than the alternative — a false entry is a false alibi. If the insert itself then
fails, the same facts go to the application log as
`"event":"mail.sent_audit_failed"` with `outcome: sent_without_audit_row`. Search
the logs for that before concluding a message was never sent from the platform.

---

## Nothing sends, and that is correct

**Symptom.** An attempt to send returns `mail_send_disabled`, with
`"event":"mail.send_blocked"` in the log.

**Cause.** `PHB_ALLOW_SEND` is not exactly the string `"true"`. `TRUE`, `True`,
`1` and `yes` all leave the gate shut, deliberately.

**This is the safety model, not a bug.** `CLAUDE.md` prohibition 1: nothing in
this system sends automatically, in any phase. Every outbound message is an
unsent draft that a human opens and sends. `sendMail` appears zero times across
all 11 Power Automate flows and zero times in this codebase — a test asserts the
second half of that.

**Do not set `PHB_ALLOW_SEND=true` outside production.** Development runs against
the live `changeorder@phb1899.com` mailbox and there is no test mailbox. A send
cannot be undone; everything else can.

**In production the gate is open since 2026-10-14**, so `mail_send_disabled` there
is a fault, not the design: the variable has been closed by hand or by a template
deployment from before that date. The check, the reason and the date are under
*Verify the deployment before migrating* → *4. The send gate is open,
deliberately*.

---

## How draft editing preserves the message

Worth understanding before changing anything in the editor, because the
obvious simplification is the one that breaks it.

A "New CO logged" draft is 1.3-4KB of Outlook HTML: one table, 12-28 `style`
attributes, a `<style>` block. **Sanitizing it discards 59-83% of that**,
including the grey header row and the Calibri 11pt on every cell. Sanitizing is
right for *rendering* - it is what makes vendor HTML safe to display - but a
draft saved back in sanitized form would reach the vendor visibly degraded.

So the editor never re-emits the body. It parses the raw HTML, records the
exact source offsets of each run of text, and splices edits into the original
string. Everything outside an edited run survives **by construction** rather
than by careful round-tripping.

| The screen | What it writes |
|---|---|
| Message text fields | Only the edited runs, spliced by offset. Markup untouched. |
| Add a paragraph | An insertion before `</body>`, **on an explicit click only** — see below. |
| Edit HTML source | **Replaces the whole body.** The escape hatch, for structural changes. |
| Subject / recipients only | The body is not sent at all, so it cannot change. |

### Adding a paragraph is a deliberate click, never an autosave

**Do not move `appendNote` back into the debounced autosave.** It was there once
and it mangled message bodies.

An append is not idempotent. Autosaving it meant every 1.2-second pause committed
whatever had been typed so far and then cleared the field, so one sentence typed
with two pauses became three paragraphs. Measured against the live mailbox:

```
typed: "Hello Joel," ... " thanks for the pricing" ... " on RFI 229."
stored: <p>Hello Joel,</p><p>thanks for the pricing</p><p>on RFI 229.</p>
```

To the reviewer it looked like the text jumping into a different box mid-sentence,
because each committed chunk came back as its own editable segment while the note
field emptied itself. It was reported as two separate bugs — "my text ended up in
a different field" and "Add a paragraph did nothing" — and both were this.

How it works now:

- The debounced autosave carries **only idempotent writes**: subject, recipients,
  segment splices, and the source-view body. Sending any of those twice is
  harmless.
- The paragraph is appended when somebody clicks **Add this paragraph**, or as
  part of the flush immediately before a send — both single actions, so both
  append once. The hint under the box says which state it is in.
- Dropping a typed-but-uncommitted paragraph at send time would be worse than
  either, so the send flush includes it.

`tests/draft-note.test.ts` pins the operation down, including that calling it
three times produces three paragraphs — the behaviour to avoid, asserted so the
reason stays visible.

### An autosave no longer overwrites what you are still typing

The rebase after a successful save used to adopt the server's value for every
field unconditionally, so a keystroke that landed while the request was in flight
was silently reverted. It now compares what is on screen against what was
actually sent: if they differ, the person has typed since and their text wins.

`bodyEdits` is still reset on rebase, deliberately — segment ids are recomputed
from the new body, and splicing with a stale id would write to the wrong place,
which is worse than losing one in-flight character.

Two consequences to keep in mind:

- **The text fields cannot change structure.** No new table rows, no
  formatting. That is the trade that keeps the automation's output intact; the
  source view is the way round it.
- **Autosave sends only changed fields.** Editing the subject does not rewrite
  the body. If that ever regresses, a draft could be rewritten by someone who
  only fixed a typo in the subject line.

Exchange itself was the open question - a store that normalised HTML on write
would defeat all of the above. It does not. Verified against a ZZTEST draft
containing a real pasted table: PATCHing a body back verbatim returns the same
3,513 bytes, and splicing one table cell stored exactly the bytes intended -
table, 2 rows, 8 cells, 29 `style` attributes, 11 classes, the `<style>` block,
CRLFs and `&nbsp;` all identical either side of the write.

One thing Exchange *does* rewrite: a literal U+00A0 comes back as `&nbsp;`, so
the encoder emits `&nbsp;` itself. Without that, every edit touching a
non-breaking space differed from what was sent by five bytes.

The preview beside the fields renders the body **Exchange currently holds**,
not a copy fetched when the message was opened. It arrives with the draft and
again with every save, so it cannot disagree with the fields. It used to: the
preview came from the read API and was never re-read, so a saved edit appeared
in the field and not in the pane beside it, which reads as "nothing saved".
While a keystroke is still inside the autosave window the pane is marked
*updating…* rather than left to silently disagree.

**The preview keeps the message's formatting.** The sanitizer allows inline
`style` attributes, one declaration at a time, against a fixed list of visual
properties - colours, fonts, borders, padding, alignment. It still discards
`<style>` ELEMENTS along with their contents, and still drops `class` and `id`.

The reason that allowance is narrow rather than absent: nothing on the list can
name a URL (`background-image`, the `background` shorthand, `cursor`, `content`,
`list-style-image` and `filter` are all unlisted) and nothing on it can position
an element (`position`, `top`, `left`, `z-index`, `transform`). So CSS cannot
make a network request - it cannot become the read receipt that blocking remote
images exists to prevent - and cannot lay message content over anything. Values
are pattern-matched as well: only `rgb()`/`rgba()` admit a parenthesis at all,
so `url(` and `expression(` cannot be spelled by any accepted value.

If a draft ever renders unstyled, the cause is usually a declaration whose value
does not match its pattern, and the fix belongs in the pattern rather than in
the property list. Two were found that way against a real draft: Outlook writes
`aptos_embeddedfont` in its default font stack and the pattern rejected the
underscore, and `direction` / `box-sizing` appear on every body it generates but
were missing. Both are covered in `tests/mail-sanitize.test.ts` now.
Fields are labelled by **priority, not nesting depth**. Outlook writes a pasted
table cell as `<td><p>value</p></td>`, so taking the innermost element called
all eight cells of an automation table "paragraph" - accurate and useless when
the labels exist so a reviewer knows which value they are changing.
The guarantee is tested two ways: `tests/body-text.test.ts` covers it with
synthetic fixtures shaped like the real thing, and a one-off gate ran the same
properties against nine real bodies before any of it shipped. Real message
bodies are deliberately **not** committed as fixtures - CLAUDE.md forbids
persisting message content, and a test fixture is persistence.

---
## Editing a draft goes wrong

| What the user sees | Code | Cause | What to do |
|---|---|---|---|
| **"This draft changed in Outlook while you were editing"** | `mail_conflict` | Somebody edited the same draft in Outlook, or an autosave landed late. The platform refused rather than overwriting. | Reload the draft. Nothing was lost in Exchange — the Outlook version is intact. |
| **"Someone else in the platform is editing this draft"** | `mail_locked` | Another employee has it open. Locks lapse after 90 seconds, so a closed tab frees it. | Wait, or check who: `SELECT held_by_id, expires_at FROM draft_locks;` |
| **"This message has already been sent"** | `mail_not_draft` | The draft was sent — possibly from Outlook — while it was open here. | Nothing. Sent messages are immutable in Exchange; this is the correct refusal. |
| **"Not saved"** in the editor | varies | Any save failure. **The send button is disabled while this shows.** | Fix the underlying error. Do not work around it: an unsaved edit means the content on screen is not the content that would send. |

### Deleting a draft in Outlook does not make it vanish from the platform

Worth knowing, because the opposite is the natural assumption. Deleting a draft
in Outlook **moves it to Deleted Items**, and the platform addresses messages by
their *immutable* id — which is the whole point of
`Prefer: IdType="ImmutableId"` and survives a move between folders. So the draft
stays readable and editable through the platform, from the bin. Verified against
the live mailbox.

What actually produces each outcome:

| In Outlook | The platform then reports |
|---|---|
| Delete (to Deleted Items) | Nothing changes. Still a draft, still editable. |
| Delete permanently (Shift+Delete, or emptying the bin) | `not_found` — pane clears, list refreshes |
| Send the draft | `mail_not_draft` — a sent message is immutable in Exchange |
| Edit and save the draft | `mail_conflict` on the next save from the platform |

**A stranded lock cannot block a send for long.** `draft_locks` holds only a
message id, a holder and an expiry, and every read treats an expired row as
absent. To clear one by hand:

```sql
DELETE FROM draft_locks WHERE message_id = '<immutable id>';
```

That table is disposable. Dropping it entirely loses nothing but a few seconds of
coordination between two people in the platform — **it is not a permission
system**, and Outlook holds no lock at all.

---

## A write was refused outside production — `mail_write_disabled`

**Symptom.** A draft edit, reply, forward, compose, move, delete or attachment
change fails with `mail_write_disabled` and `"event":"mail.write_blocked"`.

**Cause.** Outside production, write operations are permitted only on messages
whose subject **begins with** `ZZTEST`. Contains-anywhere is not enough — a
vendor could otherwise name a real message so the platform would write to it.

The subject is read from Exchange at the moment of the check, not taken from the
caller, so passing `"ZZTEST"` in as an argument does not open the fence. There is
**one** exception, and it is structural rather than a loophole: creating a draft
from scratch has no message in Exchange to read a subject from, so the fence is
applied to the subject the caller asked for — and then applied a second time to
what Exchange actually stored, before the draft is handed back. A caller who lies
about the subject affects only the empty draft it is about to create.

**Exchange's reply and forward prefixes are skipped.** `RE:`, `FW:` and `FWD:`
are stripped, repeatedly, before the `ZZTEST` test:

| Subject | Inside the fence? |
|---|---|
| `ZZTEST anything` | yes |
| `RE: ZZTEST anything` | yes |
| `FW: RE: ZZTEST anything` | yes |
| `[CCHMC RFI 229] New CO logged` | no |
| `RE: [CCHMC RFI 229] New CO logged` | **no** |
| `Notes RE: ZZTEST` | no — the prefix has to be at the front |

**Why that was necessary, and not a weakening.** `createReply` names the draft it
produces `RE: <original>`. Without stripping the prefix, replying to a ZZTEST
message in development produced a draft called `RE: ZZTEST …` that the platform
would then refuse to edit or send — so the whole reply path was unverifiable
outside production, which is the only place verifying it is possible at all.
The case that protects the live pipeline is unchanged: a reply to a real change
order is still refused.

en-US prefixes only. `AW:`, `WG:` and other locales are deliberately absent —
this mailbox is en-US and will never produce them.

**Fix.** To exercise a write path in development, create a message in the mailbox
whose subject starts with `ZZTEST`. Do not disable the guard.

---

# Change Orders — full email actions (Phase 8)

## Reply and forward must come from Exchange, never from string assembly

**Read this before touching anything in the respond path.** It is the entry in
this file most likely to be "simplified" into a silent production failure.

The platform creates a reply by asking Exchange for one:

```
POST /users/{mailbox}/messages/{id}/createReply
POST /users/{mailbox}/messages/{id}/createReplyAll
POST /users/{mailbox}/messages/{id}/createForward
```

The body of that POST is `{}`. Nothing about the message comes from the caller.

**What Exchange gives back that hand-building would lose:** the quoted original,
the `In-Reply-To` and `References` headers, the recipient list derived from the
original headers, and — the load-bearing one — the **same `conversationId` as the
message being replied to**.

**Intake 6 matches replies by conversation ID.** A reply that breaks the thread
breaks the automation's filing, and it breaks it *silently* — no error, no
bounce. Nobody notices until somebody asks why a message was never filed. That
is the failure this design exists to prevent, and it is why the route schema
rejects a `comment`, a `body`, or recipients: `createReply` would happily accept a
`comment` and put it in the draft, which would be a second way to get content
into an outbound message. There is exactly one — the editor, with a human looking
at it.

**Attachments come along on a forward.** `createForward` copies them; the
platform does not enumerate or re-upload anything. Verified against the live
mailbox rather than assumed — see the verification record below.

---

## A reply draft opens in the same editor as everything else

There is one editing surface. Reply, reply-all, forward and compose all end the
same way: a draft id, opened in the Phase 6 editor, with the same splice-based
body editing, the same autosave, the same advisory lock, the same send
confirmation and the same audit row.

**If you are about to add a second one, don't.** A separate compose window would
mean a second place for the splice logic, the changeKey conflict check and the
send confirmation to drift — and the send confirmation is the last thing standing
between a draft and a vendor.

**A composed draft starts genuinely empty**, which is the one case the editor's
*Add a paragraph at the end* field exists for: an empty body has no text runs to
splice into, so the segment fields have nothing to show. The field is open by
default when there are no segments, precisely so an empty draft does not look
like one that cannot be edited. The draft is created with an explicitly empty
**HTML** body rather than no body at all, so `bodyFormat` is deterministic
instead of whatever Graph defaults to.

---

## Moving a message

```
POST /users/{mailbox}/messages/{id}/move   { "destinationId": "<folder id>" }
```

**The message keeps its id.** Exchange assigns a moved message a *new* id
normally, but `Prefer: IdType="ImmutableId"` is set on every request by
middleware, and immutable ids survive a move. This is not taken on trust: the
service compares the id before and after, returns `idChanged`, and logs
`"event":"mail.move_changed_id"` at warn level if it ever differs.

**If you see that log line, treat it as serious.** It means the immutable-id
header has stopped taking effect, and every id the browser is holding is one move
away from being stale. The symptom users would report is messages that cannot be
reopened. Start at `ImmutableIdMiddleware` in
`lib/modules/change-orders/graph/client.ts`.

| What the user sees | Code | Cause | What to do |
|---|---|---|---|
| **"That item is no longer in the mailbox"** after picking a folder | `not_found` | The destination folder was renamed or deleted in Outlook since the tree was read. Graph answers `ErrorFolderNotFound`. | Reload the page to re-read the tree, then move again. |
| Same, on the message rather than the folder | `not_found` | The message id is stale — Power Automate filed it already, or somebody moved it in Outlook. A stale id is a **400** from Graph, not a 404, and is mapped to `not_found` deliberately. | Nothing. The list refreshes. |
| **"Its identifier changed during the move"** in the moved banner | n/a | `idChanged` was true. Should be impossible. | The paragraph above. |

The folder picker opens every folder that has children, unlike the sidebar. That
is deliberate: `Projects` is a child of Inbox, so a collapsed tree in a *picker*
hides every destination anybody actually wants.

---

## Deleting a message — it is not permanent, and it never will be

```
POST /users/{mailbox}/messages/{id}/move   { "destinationId": "deleteditems" }
```

**A move, not `DELETE`, and that is a correction the live mailbox forced.**

`docs/03` and `PHASE-8.md` both said `DELETE /messages/{id}` moves a message to
Deleted Items. It does not. Verified twice in Phase 8, on a draft and on a
received message: after `DELETE`, the message's `parentFolderId` resolves to a
folder named **`Deletions`** — Recoverable Items \ Deletions, the dumpster, 209
items in this mailbox — while the user-visible **Deleted Items** folder held 4 and
never saw it.

Nothing is destroyed either way, and the message stays addressable by the same
immutable id. But recovery from Recoverable Items needs Outlook's **Recover
Deleted Items from Server** dialog and is bounded by the deleted-item retention
window, where recovery from Deleted Items is opening a folder and dragging.

So the platform issues an explicit move instead. The message lands in **Deleted
Items** in `changeorder@phb1899.com` and stays there until Exchange's retention
removes it. Anyone with the mailbox open in Outlook can drag it back. The
confirmation dialog says so in those words, deliberately: a person who believes a
delete is permanent avoids an operation that is safe, or goes looking for one that
is not.

**If you are tempted to "simplify" this back to `DELETE`** — that is the change
this entry exists to prevent. It is one request either way; the difference is
entirely in where the message ends up.

`destinationId` accepts a well-known folder name, so this costs no extra request to
resolve the folder, and a test asserts no `/mailFolders/` lookup happens.

**`permanentDelete` is not exposed, and must never be.** Not behind a
confirmation, not in an admin screen, not behind an environment variable.
`CLAUDE.md` and `docs/03-exchange-and-graph.md` both forbid it, it destroys the
audit trail, and there is no legitimate need for it in a change-order mailbox.
Three tests enforce this: no service method whose name contains `permanent`,
`purge` or `harddelete`; the string `permanentDelete` appears in no source file
under `lib/modules/change-orders`, `app/api/modules/change-orders` or
`app/(modules)/change-orders` outside a comment; and the service write allowlist
must be edited by hand before any new write can ship.

**Deleting a message somebody already deleted** answers `not_found`. Ordinary,
not an error.

---

## Folder search: subject-only, sorted here, and capped

**A search for `P&G` answered `mail_error` until 2026-10-21.** The Graph SDK
does not percent-encode the `$filter` value, so an ampersand in the term
split the query string and Graph answered 400. Every `$filter` the mail
service sends - the search, the since-count and the Needs Review lookup -
now goes through one `filterParam` helper that encodes it, and
`tests/co-review-service.test.ts` reads the raw URL to hold it there. A
search that 400s on a particular character again is that helper being
bypassed, not Graph being picky.

**Read this before "restoring" full-text search or adding an `$orderby`.** Both
look like obvious improvements. One of them breaks every search outright.

Searching a folder sends:

```
GET /users/{mailbox}/mailFolders/{id}/messages
    ?$filter=contains(subject,'<term>')
    &$select=<metadata>
    &$top=<n>
```

### Why not `$search`

`$search` **ignores** `Prefer: IdType="ImmutableId"`. The header is on the request
— a test asserts that for every request without exception — and Graph returns
standard, folder-scoped ids from a search anyway.

Measured against the live mailbox, same message, same folder, header on both:

```
$filter listing   AAkALgAAAAAAHYQDEapmEc2byACqAC-EWg0A…TPFR8QAA   immutable
$search           AAMkADE0NjQyNmExLTYzMTEtNGYwYS04Mj…M8YDjAAA=   standard
```

The way to confirm the header still works at all is to strip it and compare: a
listing without it returns the `AAMkAD…` form, with it the `AAkALg…` form.

**A standard id changes when the message moves**, which is the entire reason the
header exists, and Power Automate moves messages constantly. So every id the
search box produced was one move away from being dead — and a platform `move`
performed with one succeeded while leaving the caller holding a 404. That was
found by the Phase 8 move verification failing.

**A GET cannot translate one.** Asking for a message by its standard id returns
that same standard id; Graph echoes back whichever form addressed the resource.
Only a collection request yields an immutable id, which is why the fix was to
change how search queries rather than to convert its results.

### The cost, which is real

Subject only. Not the body, not the sender, not attachment names.

Accepted because subjects here carry the bracketed project tag people actually
search for — `[CCHMC RFI 229]` — and because a stale id is a correctness bug
where a narrower search is a smaller feature. If somebody needs to find text
inside a message, Outlook is still a fully working path and always will be.

Matching is case-insensitive: `zztest` finds `ZZTEST`.

### Do not add an `$orderby`

Exchange answers **`400 InefficientFilter`** to `$filter` combined with `$orderby`
on a message collection. Verified for `contains` and `startswith`, both with and
without the ordering:

| Request | Result |
|---|---|
| `$filter=contains(subject,'x')` | 200, immutable ids |
| `$filter=contains(subject,'x')` + `$orderby=receivedDateTime desc` | **400 InefficientFilter** |
| `$filter=startswith(subject,'x')` | 200, immutable ids |
| `$filter=startswith(subject,'x')` + `$orderby` | **400 InefficientFilter** |
| `$search="x"` | 200, standard ids |

`tests/mail-search.test.ts` asserts no `$orderby` is ever sent, with this reason
attached. If search starts failing with *"Something went wrong reaching the
mailbox"* and the log shows `code=InefficientFilter`, an ordering has been added
back. It does not degrade search, it breaks every search.

### So the service does the sorting, over the whole result set

Graph will not order a filtered collection, and the order it returns is neither
date nor relevance — a real folder came back 08-19, 08-19, 08-18, 08-25, 08-06. So
`searchMessages` collects every match up to a cap, sorts newest-first, and returns
the lot in one response.

**A search therefore has no cursor**, and the UI shows no "Load older messages"
button for search results. That is not an omission.

**Why not sort each page as it arrives**, which would have been free: Exchange's
underlying order is arbitrary, so page two can hold messages newer than the last
row of page one. The list would look ordered and not be — and somebody scanning
for the newest thing would find it below a "Load older" button. A subtly wrong
order is worse than an openly absent one.

| Bound | Value | What happens at it |
|---|---|---|
| Matches collected | 500 | `truncated: true` in the response, `"event":"mail.search_capped"` in the log |
| Requests per search | 5 | same |
| Page size | 100 | — |

In this mailbox a search is **one request** — the largest folder holds 13
messages. The loop exists for the project folder that has grown to thousands by
2030.

**Truncation is reported, not just logged.** The API returns `truncated` and the
list pane says *"Showing the first N subject matches, newest first — there are
more."* A search that quietly stopped at 500 would look exactly like a complete
answer, which is the failure mode this file cares about most.

**Results are deduplicated by id** as they accumulate. `$skip` into a collection
with no guaranteed order can return the same row on two pages if Exchange's order
shifts between the requests, and a duplicated row in a list somebody is about to
move or delete is not acceptable.

**A message with no usable `receivedDateTime` sorts last**, never first — an
unknown date must not be presented as the newest thing in the mailbox. An
unparseable date string is treated as absent.

### The apostrophe

The term goes into an OData string literal, so a quote is escaped by **doubling**
it — not with a backslash. Get it wrong and searching for `P&G Reese's` sends
`contains(subject,'P&G Reese's')` and Graph answers 400 on a query that looks
completely ordinary. This mailbox has a folder called `P&G Reese's`, so it is not
hypothetical. Control characters are stripped rather than escaped.

### Paging, internally

`$skip`, with Graph's `nextLink` repeating the filter. This is now an
implementation detail of collecting the result set rather than something the
caller sees — the caller gets one sorted response. The overlap hazard that paging
an unordered collection carries is handled by the dedupe above.

---

## Attachments

### Downloading

The bytes stream **through the backend** from Graph:

```
GET /messages/{messageId}/attachments/{attachmentId}          # metadata first
GET /messages/{messageId}/attachments/{attachmentId}/$value   # then the bytes
```

**Why not hand the browser a Graph URL.** It would need the app-only token
attached, and that token can read the entire mailbox. Nothing that reaches a
browser may be able to do that.

**Nothing is written to disk or to the database, ever** — not even briefly. The
bytes live in memory for the length of one response. `docs/03`: never persist
attachment content.

Metadata is read first so the size is known before anything large is pulled into
memory, and so `contentBytes` is never selected on a message read. An attachment
over 25 MB is refused with `mail_attachment_too_large` before any content is
fetched.

**An attachment's `size` is not its content length.** It carries per-attachment
storage overhead, and the overhead is not preserved when Exchange copies the
attachment:

| | Reported `size` | Actual content |
|---|---|---|
| A PDF on a received message | 337,527 | 337,145 |
| The same PDF on a forward of it | 337,532 | 337,145 |

So never compare sizes to answer "is this the same file" or "did the download
complete" — compare content, or a hash of it. `size` is only ever displayed. The
Phase 8 verification script asserted size equality at first and reported a
meaningless 5-byte failure on a forward whose bytes were identical.

**Three independent reasons the browser will not execute a downloaded
attachment**, because a vendor chooses its declared type and one of these being
enough is not something to rely on:

1. A renderable content type — `text/html`, `image/svg+xml`, `text/xml`,
   `application/xhtml+xml` — is served as `application/octet-stream` instead.
2. `Content-Disposition: attachment`, never `inline`.
3. `X-Content-Type-Options: nosniff`.

**The filename never reaches a header in the form a vendor wrote it.**
`safeAttachmentName` discards everything before the last `/` **or** `\` (both,
because the platform runs on Linux in Azure and Windows locally), strips control
characters — CR and LF above all, where a newline would be header injection
rather than an odd filename — neutralises Windows device names like `CON.pdf`,
and never returns an empty string. The header carries both spellings per RFC
6266: an ASCII-reduced `filename=` and the real UTF-8 name in `filename*`.

A message forwarded as an attachment (an *item* attachment) is a message rather
than a file, so it is served as `message/rfc822` and named `.eml` — otherwise it
downloads with no extension and will not open.

### Adding

Under 3 MB is a single POST. At or above 3 MB Graph requires
`createUploadSession`, and the chunks are PUT to the pre-authenticated
`uploadUrl` **without** an Authorization header — Microsoft documents that, and
sending one can fail the upload. That is the one place in this codebase where a
request to Microsoft does not go through the Graph client; it uses the service's
injected `uploadFetch` so it stays inside the service boundary and stays
testable.

Chunks are sequential, 3.2 MB each, in order. Not parallel — Graph requires the
ranges in order, and parallel PUTs against one mailbox through one app identity
is how throttling starts.

**A throttled chunk fails the whole upload rather than retrying.** An upload
session cannot be resumed by replaying a chunk blindly, and a half-uploaded
attachment that looks complete is worse than asking the person to add the file
again. The user sees *"The mailbox is busy. Try again in a moment."*

### What is refused, and why

| Refusal | Code | Rule |
|---|---|---|
| Program or script content | `mail_attachment_rejected` | Blocked by **extension** and by **content type**, independently. Extension because the content type is whatever the browser guessed and an attacker picks it; content type because the name can be anything. **Every** extension in the name is tested, not only the last — `invoice.pdf.exe` ends in `.exe`, and `invoice.exe.pdf` is the trick that relies on Windows hiding known extensions. |
| Over 25 MB | `mail_attachment_too_large` | Exchange Online's own per-message ceiling is 25 MB for most tenants, and a message over it is rejected **at send time** — after the human clicked send, which is the worst possible moment to find out. |
| An empty file | `mail_attachment_rejected` | Nothing useful, and an ambiguous request. |
| Removing an attachment from a sent or received message | `mail_not_permitted` | A sent message is the record of what actually went. Editing that record would be falsifying it. Exchange refuses it anyway; this is the honest error rather than a Graph failure. |

A refused attachment is answered as **422**, not 500: the request was well-formed
and the value in it was not acceptable. The browser shows the reason next to the
file picker rather than a failure pane.

### The assertion that matters most

**A draft the automation created already carries attachments that downstream
flows expect.** Adding or removing one must not disturb the others.

Two things make that true rather than hoped-for. The add request never names the
existing attachments — it adds a sibling rather than replacing a set, so Exchange
has nothing to interpret as "the whole collection". And every add and remove
returns the **refreshed list read back from Exchange**, which is what the browser
displays. So "the other attachments survived" is something the person sees, not
something they assume.

---

## Who moved, deleted or attached — the audit trail

Same reasoning as `mail.sent`: under app-only auth Exchange records the
*application* as having done it, so these rows are the only record of which
person did.

```sql
SELECT a.occurred_at,
       a.action,
       e.email                 AS by,
       a.metadata->>'subject'  AS subject,
       a.metadata
FROM audit_events a
LEFT JOIN employees e ON e.id = a.actor_employee_id
WHERE a.action IN ('mail.moved', 'mail.deleted', 'mail.draft_created',
                   'mail.attachment_added', 'mail.attachment_removed')
ORDER BY a.occurred_at DESC
LIMIT 50;
```

| Action | Metadata worth reading |
|---|---|
| `mail.moved` | `destinationFolderId`, `subject`, and `idChanged` — see the move section |
| `mail.deleted` | `subject`, and `destination: "deleteditems"` so the row says where to go looking |
| `mail.draft_created` | `mode` — `reply`, `replyAll`, `forward` or `compose` — and `sourceMessageId`, which is null for a composed one. A reply draft nobody remembers making is otherwise indistinguishable from one the automation produced. |
| `mail.attachment_added` | `name` and `sizeBytes`. **Never content** — an audit row is not a place to start persisting attachment bytes. |
| `mail.attachment_removed` | `attachmentId` and how many remain |

---

## The service write allowlist — read this before adding a write

`tests/mail-guards.test.ts` asserts that the set of write-shaped methods on the
mail service is **exactly** a list written out by hand in that test. Adding a new
way to change the mailbox fails the suite until somebody comes to that list and
names it.

That is the point, and it is not a formality: the list is where the reviewer
finds out that a new write exists at all. It currently holds eleven entries,
including `createDerivedDraft` — the private method the three `createReply*`
methods share. Private is a compile-time notion in TypeScript, so a private write
method is still a write method at runtime, and naming it is the honest outcome.

The same file also asserts that `sendMail` and `permanentDelete` appear nowhere in
the module, its API routes or its UI — comments that forbid them excepted.

---

## Nobody can sign in — "not authorized for this application"

**Symptom.** Everyone reaches the sign-in button, gets bounced to Microsoft,
comes back, and lands on a page reading *"Not authorized for this application"*
with no further detail. The page is intentionally silent about the reason.

> **A note on SQL in this file.** Tables and columns are all snake_case, so no
> query here needs quoted identifiers. Copy them as-is.

**Where the reason actually is.** Two places, both server-side:

1. The `audit_events` table:
   ```sql
   SELECT occurred_at, metadata
   FROM audit_events
   WHERE action = 'login.denied'
   ORDER BY occurred_at DESC
   LIMIT 20;
   ```
   `metadata.reason` is one of `tenant_mismatch`, `domain_not_allowed`,
   `guest_account`, `missing_claims`, `employee_disabled`.
2. The application log — a JSON line with `"event":"signin.denied"`.

**Causes and fixes, by reason.**

| Reason | Cause | Fix |
|---|---|---|
| `tenant_mismatch` | `AUTH_MICROSOFT_ENTRA_ID_TENANT_ID` does not match the tenant issuing the token. Usually a wrong or empty value in the environment. | Set it to the PH+B tenant ID and restart. |
| `domain_not_allowed` | The person's verified email domain is not in `ALLOWED_EMAIL_DOMAINS`. The tenant has more than one verified domain. | Confirm the full list with IT, then add it — comma-separated, no `@`. |
| `guest_account` | The account is a B2B guest; its UPN contains `#EXT#`. Vendors, consultants and outside estimators have real accounts in the tenant. | Working as intended. Guests do not get platform access. |
| `missing_claims` | The token has no `oid` or no usable email. Almost always a missing optional claim on the app registration. | In the SSO app registration, ensure the token includes `oid`, `email`/`preferred_username`, `tid`. |
| `employee_disabled` | An admin disabled this person. | Re-enable them in Admin → the employee → Enable account. |

**If nothing is logged at all**, the request never reached the gate — see *SSO is
misconfigured* below.

---

## SSO is misconfigured

**Symptom.** The Microsoft sign-in page shows an `AADSTS…` error, or the browser
returns to the platform on an error URL, and **no `login.denied` row is
written**. The gate never ran.

**Cause and fix, by AADSTS code.**

| Code | Cause | Fix |
|---|---|---|
| `AADSTS50011` | Redirect URI mismatch. | Register the exact callback on the SSO app registration: `http://localhost:3000/api/auth/callback/microsoft-entra-id` locally, and the deployed origin plus that same path in Azure. It must match character for character, including scheme and port. |
| `AADSTS7000215` | Invalid client secret. | Local development only — regenerate the secret and put it in `.env.local`. Production must not use a secret at all; it uses a managed identity. |
| `AADSTS700016` / `AADSTS90002` | Wrong client ID or tenant ID. | Check `AUTH_MICROSOFT_ENTRA_ID_ID` and `AUTH_MICROSOFT_ENTRA_ID_TENANT_ID`. |
| `AADSTS65001` | Admin consent not granted. | Have a tenant admin consent to the SSO app registration. |

**Also check:** `AUTH_SECRET` is set. Without it Auth.js cannot decrypt its own
session cookie, and sign-in appears to succeed and then immediately loop back to
`/signin`.

**Do not** merge the SSO app registration with the Graph mail app registration
(Phase 4). They are separate on purpose.

---

## Sign-in lands on `{"message":"Not found"}`

**Symptom.** Sign-in appears to work — Microsoft accepts the login — and the
browser lands on a blank page reading `{"message":"Not found"}`. The URL is
`localhost:3000/api/auth/callback/microsoft-entra-id?code=...`

**Cause.** Something else already owns port 3000, so Next.js quietly started on
3001. Entra redirected to the URI registered on the app registration, which is
port **3000**, and hit whatever is actually listening there.

On a machine with Grafana installed, that is Grafana. `{"message":"Not found"}`
is Grafana's 404 format — Next.js returns an HTML error page, not JSON. **The
JSON body is the diagnosis:** a second application answered.

**Confirm it.**

```powershell
Get-NetTCPConnection -LocalPort 3000 -State Listen |
  ForEach-Object { Get-Process -Id $_.OwningProcess } | Select-Object Id, ProcessName
```

**Fix.** The platform must own 3000. Changing the Entra redirect URI needs Azure
portal access; a port number is a local config file. So the other application
moves.

For Grafana, in an **elevated** shell — the config is under Program Files:

```powershell
Set-Content 'C:\Program Files\GrafanaLabs\grafana\conf\custom.ini' `
  -Value @('[server]', 'http_port = 3001') -Encoding ASCII
Restart-Service grafana
```

Three details that each cost time on 21 August:

- Edit **`custom.ini`, never `defaults.ini`.** Grafana layers the former over the
  latter, and an upgrade overwrites the latter — so a port set there silently
  reverts. Create `custom.ini` if it does not exist.
- **Give it 15–30 seconds** before checking the port. The service reports
  `Running` well before Grafana binds, and if Grafana was installed through NSSM
  the service is the *wrapper*, which reports `Running` even when the app it
  wraps has crashed.
- If the service path points at `nssm.exe`, it tells you nothing about where
  Grafana lives. Find the config by searching for `defaults.ini` instead.

**Why the dev server is pinned.** `package.json` runs `next dev -p 3000`. With an
explicit port, Next fails immediately with `EADDRINUSE` naming the port. Without
it, Next moves to 3001 and you discover the problem twenty minutes later as a
broken auth callback. **Do not remove the `-p`.**

---

## What expires, and when

| Credential | Where | Expires | Breaks what |
|---|---|---|---|
| SSO client secret | `AUTH_MICROSOFT_ENTRA_ID_SECRET` in `.env.local` | **13 August 2028** | Local sign-in only. Production authenticates with the managed identity — see *Production sign-in authenticates with the managed identity*. **Cannot affect production**, which refuses to boot with it set |
| Graph client secret | `GRAPH_CLIENT_SECRET` in `.env.local` | **13 August 2028** — *unconfirmed, see below* | Local development only. **Cannot affect production** |
| Anthropic API key (BAS) | Key Vault `ANTHROPIC-API-KEY` → `ANTHROPIC_API_KEY` on the container app; `.env.local` locally | **Does not expire, but is a personal key linked to Jim** (checked in the Console 2026-10-28; kept so by decision 2026-10-29, accepted risk): Anthropic archives it the day Jim leaves the organization, and it then fails as `401 authentication_error` on the next call, with no warning beforehand. Also revocable in the Console. *Both Anthropic keys fail at once* has the fix | The Analyze tab (B5), and only it: Change Orders has its own key, the next row. The platform boots and everything else runs without it |
| Anthropic API key (Freeze Protection) | Key Vault `FP-ANTHROPIC-API-KEY` → `FP_ANTHROPIC_API_KEY` on the web container app only; `.env.local` locally | **Does not expire.** A third, separately issued key, revocable on its own | The equipment schedule import only. Adding units by hand and everything else in the module work without it |
| Anthropic API key (Change Orders) | Key Vault `CO-ANTHROPIC-API-KEY` → `CO_ANTHROPIC_API_KEY` on the container app and on the classifier job; `.env.local` locally | **Does not expire, but is a personal key linked to Jim**, like the BAS key and with the same ending: archived the day Jim leaves, `401` on the next call. A second, separately issued key, revocable on its own. *Both Anthropic keys fail at once* has the fix | The Phase 12 Part D engine calls, once built; nothing reads it as of 2026-10-16. Never the Analyze tab, which does not fall back to it |
| BAS credential key | Key Vault `BAS-CREDENTIAL-KEY` → `BAS_CREDENTIAL_KEY` on the container app; the collector's `.env` on the office PC; `.env.local` locally | **Does not expire.** Rotated only on purpose - *Station credentials, and the one secret that lives in two places* | Storing and decrypting Niagara station logins in Settings; the collector, wherever it runs. A value that differs from the collector's makes every stored login unreadable |
| `PnP.Powershell` certificate on `phb-co-engine` | Entra app registration `85ca496d-3af9-4c3a-aa11-a6b7fd51105d` → Certificates & secrets; the private key is on the IT workstation that ran the site grant, not anywhere PH+B controls | **19 October 2029** | **Nothing of ours.** No engine code path presents a certificate, so its expiry breaks nothing and is noticed by nothing — the exposure is the three years it stays *valid*. **Kept, by the owner's decision of 2026-11-02** — an accepted exposure, not an oversight: *Decision — the `PnP.Powershell` certificate on `phb-co-engine` stays* |

> **The Graph secret's expiry date needs confirming in the portal.** `.env.local`
> carries a note reading `Expiry Date of Entra : 8/13/2028`, but the same note
> appears twice and the earlier one belongs to the SSO secret. A secret created in
> August 2026 with a default 24-month lifetime would expire in August 2028 too, so
> the date is plausible either way and that is exactly why it should not be taken
> on trust. Open the Graph app registration → Certificates & secrets, read the
> real date, and correct this row.

Nothing in Azure expires **for Graph**. Both secrets above exist because a
developer machine cannot use a managed identity; for the SSO secret, whether that
is the *only* reason is the open question linked in its row.

For the Graph credential this is enforced in code, not by convention:
`createGraphCredential` in
`lib/modules/change-orders/graph/credential.ts` **throws** if
`GRAPH_CLIENT_SECRET` is set while `NODE_ENV=production`. Production authenticates
with a managed identity plus a federated identity credential, so an expiring
Graph secret can only ever affect a developer machine. If one ever appears to
break production, the fault is that a secret was deployed at all — fix that, do
not rotate it.

**Graph app registration** — client ID `d1795907-d017-4a5e-9da3-033c4bee4ec1`,
tenant `48f37f84-1c36-4b3e-986c-b8b7196ad49d`. Neither is a secret. It is a
**second, separate** registration from the SSO one; do not merge them.

Application permissions: `Mail.ReadWrite` + `Mail.Send`, scoped to
`changeorder@phb1899.com` alone by an Exchange ApplicationAccessPolicy.

### The Graph secret cannot affect production — and is not in `HANDOVER.md`

**If you are a developer in 2028 and the mailbox stopped working locally, this is
why, and it is the whole answer.** The Graph client secret in your `.env.local`
expired. Regenerate it in the Graph app registration, paste the new value into
`.env.local`, restart `npm run dev`. Nothing in Azure needs touching and nothing
is broken for anyone else — production has never held this secret and cannot.

It is deliberately absent from the *What will break, and when* table in
`HANDOVER.md`, because that table is about the deployed system and this cannot
reach it. Do not add it back; add to this section instead.

The reasoning, worth stating because it is the question someone will ask:

Production authenticates to Graph with a **managed identity and a federated
identity credential**. Nothing in that path expires, and there is no
`GRAPH_CLIENT_SECRET` in Azure at all — `createGraphCredential` in
`lib/modules/change-orders/graph/credential.ts` **throws on startup** if one is
set with `NODE_ENV=production`, and `infra/main.bicep` does not define the
variable. So when this secret expires, only developer machines are affected. The
mailbox keeps working, the scheduled jobs keep working, and nobody outside
development notices.

If an expiring Graph secret ever *does* break production, the fault is that a
secret was deployed at all. Fix that; do not rotate it.

### Symptom when the Graph credential fails

The mailbox health endpoint returns `500` with code `mail_auth_failed`, and the
log carries `"event":"mail.graph_call_failed"` with `"outcome":"auth_failed"`.
The user-facing message is *"The platform could not sign in to the change-order
mailbox."*

| What happened | What you will see |
|---|---|
| Secret expired or wrong | `mail_auth_failed`. Underneath, Entra returns `AADSTS7000215: Invalid client secret provided`. |
| Client ID or tenant ID wrong | `mail_auth_failed`, with `AADSTS700016` (application not found) or `AADSTS90002` (tenant not found). |
| Secret missing entirely | The module reports `configured: false` and names `GRAPH_CLIENT_SECRET`, rather than failing — outside production the credential factory requires one. |
| Permissions not consented | `mail_access_denied` (403), not `mail_auth_failed`. A token was issued; Exchange refused it. See *`mail_access_denied` — the access policy*. |

**Rotating it.** Azure portal → Microsoft Entra ID → App registrations → the
Graph registration (client ID above) → Certificates & secrets → New client
secret. Copy the **Value**, not the Secret ID — the Value is shown once. Put it in
`.env.local` as `GRAPH_CLIENT_SECRET` and restart the dev server. Delete the
expired secret afterwards. Never commit it; `.env.local` is gitignored.

**SSO app registration** — client ID `220921c1-f23e-4d01-b354-736884ba3d00`,
tenant `48f37f84-1c36-4b3e-986c-b8b7196ad49d`. Neither is a secret; both appear
in every authorization URL the app generates. They are recorded here so the next
operator can find the right registration without guessing.

### Production sign-in authenticates with the managed identity

**Answered on 2026-09-16, by the first production sign-in failing.** This
section used to ask whether production sign-in needs the SSO client secret. It
needs *a* client credential, and it gets one without a secret.

**What happened.** Auth.js logged `OAuthCallbackError: OAuth Provider returned
an error: invalid_client` and dropped Entra's `error_description`. The container
had no `AUTH_MICROSOFT_ENTRA_ID_SECRET`; the SSO app registration is a
confidential client (`isFallbackPublicClient` unset, one secret, zero federated
credentials); and a direct probe of the same app with no credential returned
`AADSTS7000216` - the `client_credentials` sibling of the predicted
`AADSTS7000218`. The exact digits were never in the logs; the class was, and it
had one cause: the token exchange carried neither `client_secret` nor
`client_assertion`.

**The design.** The one the Graph module already uses, applied to the SSO app
registration:

1. The managed identity (`phbplat-prod-identity`) gets a token for
   `api://AzureADTokenExchange/.default`. Nothing about it expires.
2. Auth.js is built with `token_endpoint_auth_method: "none"`, so it sends no
   credential of its own, and with a `customFetch` that adds that token to the
   one request that needs it - a POST to `/oauth2/v2.0/token` on
   `login.microsoftonline.com` - as `client_assertion` plus
   `client_assertion_type`. Every other request passes through untouched, with
   the same arguments. `lib/auth/entra-assertion-fetch.ts`;
   `tests/entra-assertion.test.ts` proves both halves.
3. Entra matches the token's issuer and subject against a **federated identity
   credential on the SSO app registration** - Request 3 below - and treats the
   exchange as authenticated by that app.

`lib/azure/managed-identity-assertion.ts` is the one implementation of step 1,
shared with `graph/credential.ts`; a test fails if the Graph credential grows
its own copy again. The provider is composed in `auth.ts` (Node), not
`auth.config.ts` - middleware imports the latter on the edge, where
`@azure/identity` cannot load, and middleware never exchanges a code.

**Production refuses to boot with the secret set.** `buildEntraProvider` throws
`SsoConfigurationError` if `AUTH_MICROSOFT_ENTRA_ID_SECRET` is present with
`NODE_ENV=production` - the same guard `createGraphCredential` has for
`GRAPH_CLIENT_SECRET`. The secret in `.env.local` is for developer machines and
expires in 2028; production cannot be affected by it.

**Status.** Merged on 2026-09-17 as PR #8 and in every production image
since. Vitis added the federated identity credential (Request 3) on
2026-09-28, and the first four sign-in attempts that day still failed as
`invalid_client` - with the log unable to say which AADSTS code was behind
the word. The cause, found the same day and described under the next
heading, was that the assertion wrapper had never run: Auth.js keeps the
Entra provider's own `customFetch` over one passed as an option, so the
wrapper is now set on the provider object itself
(`fix/sso-provider-custom-fetch`).

### An employee's name reads "Platform Administrator"

**Symptom.** A bootstrap admin has signed in, and the shell, Home and the
admin list show them as *Platform Administrator* - the seed's placeholder -
rather than their name. Seen on the first production admin, 2026-09-28.

**Cause.** The seed creates a bootstrap admin's row ahead of their first
sign-in with placeholder names and `profile_completed = false`. Sign-in then
finds that row by email, stamps `entra_oid`, the address and the login
times, and until this entry did NOT stamp the name - on the reasoning that
onboarding lets the employee correct it. The onboarding form prefills from
the row, so it offered the placeholder back, and a person who accepts the
form as shown keeps it.

**Fix.** `lib/auth/signin.ts` stamps `first_name` / `last_name` from the
token on every sign-in **while `profile_completed` is false**, and never
once it is true - a completed profile holds the employee's own correction
(docs/04). So for anyone who has not finished onboarding the next sign-in
corrects the name by itself. For someone who completed onboarding with the
placeholder still in place, open their employee page and use **Ask to
complete profile again**. It clears the profile flag AND ends their session:
their next click goes to sign-in, the sign-in stamps the name from the
token, and the onboarding form opens prefilled correctly. Clearing the flag
alone would not do it - the name is stamped at sign-in, a session lasts
days, and the form would offer the placeholder back. Audited as
`employee.profile_reset`; refused for a disabled employee. There is still no
admin route to type a name, by design. `tests/onboarding.test.ts` runs the
real seed and then a sign-in and asserts the placeholder is gone and a
completed profile is untouched; `tests/admin-profile-reset.test.ts` runs the
reset and then the sign-in and asserts the name lands before the form would.

### Production sign-in bounces to `/signin?error=OAuthCallbackError`

Microsoft returned the authorization code and the token exchange failed. Pull
the reason from Log Analytics. The line to look for is the platform's own,
`"event":"auth.entra_token_error"`, and its `entraErrorCode` field is the
AADSTS code;
`entraErrorDescription` is Entra's full sentence, and `entraTraceId` /
`entraCorrelationId` are what Microsoft support asks for. `az containerapp
logs show` trips on the Next.js banner's non-ASCII character under the Windows
code page unless `PYTHONUTF8=1` is set, and under Git Bash every
`/subscriptions/...` id is rewritten as a filesystem path unless
`MSYS_NO_PATHCONV=1` is set:

```bash
WS=$(az containerapp env show -n phbplat-prod-env -g <resource-group> \
      --query properties.appLogsConfiguration.logAnalyticsConfiguration.customerId -o tsv)
az monitor log-analytics query -w "$WS" --analytics-query "
  ContainerAppConsoleLogs_CL
  | where ContainerAppName_s == 'phbplat-prod-app'
  | where Log_s has_any ('auth.entra_token_error', '[auth]', 'AADSTS')
  | project TimeGenerated, Log_s | order by TimeGenerated desc | take 50"
```

| Auth.js says | Entra meant | Fix |
|---|---|---|
| `invalid_client` | No client credential on the exchange - the state before the assertion shipped, or a secret was deployed and rejected | Production must carry the assertion, never a secret. Check the provider in `auth.ts` and that `AUTH_MICROSOFT_ENTRA_ID_SECRET` is absent |
| `invalid_client`, `AADSTS70021` or `AADSTS700213` | No federated identity credential on the SSO app matches the token's issuer and subject | Request 3: the credential is missing, its subject is not the identity's **object** id, or it was created minutes ago and has not replicated yet - wait and retry before anything else |
| `invalid_client`, `AADSTS7000218` | The token request reached Entra with no `client_assertion` at all | The platform's fault, not Entra's: the assertion fetch wrapper did not run. This was the actual cause from 2026-09-17 to 2026-09-28 - see *What the first deploy of that logging found* below. `lib/auth/entra-assertion-fetch.ts`, `tests/entra-assertion.test.ts` |
| `invalid_request`, `AADSTS50011` | Redirect URI mismatch | The URI on the app registration must equal `AUTH_URL` + `/api/auth/callback/microsoft-entra-id` exactly |

**Why the code is in the log at all, and why not through Auth.js.** Auth.js
logs only Entra's `error` field, and it cannot do better: it reads the
response body - `error_description` with the AADSTS code, `error_codes`,
`trace_id`, `correlation_id` - and passes it to the Error constructor as the
*options* object, from which `Error` keeps only `options.cause`. So
`error.cause` is `undefined` (measured against `@auth/core` 0.41.3) and a
custom `logger` in the Auth.js config has nothing to print. `debug: true`
does not help either: the token-response branch has no debug call. On
2026-09-28 the log therefore held `invalid_client` and nothing else, and
nobody could tell whether the new credential was wrong or the request had
carried no assertion. Two other ways to find out were closed too: this
account cannot read Entra's sign-in logs
(`Authentication_RequestFromUnsupportedUserRole`), and `az containerapp exec`
answered 404 on the websocket handshake, so nothing could be probed from
inside the container. The fix is where the body can still be seen: the fetch
wrapper that adds the assertion receives the token endpoint's Response, and
on any non-2xx answer it logs a whitelist of the body's fields as
`auth.entra_token_error` before handing the Response back untouched.
`lib/auth/entra-token-error.ts`; `tests/entra-token-error.test.ts` proves the
code is there, the Response is still readable, and a token would not be
copied.

**What the first deploy of that logging found: nothing, which was the
answer.** A sign-in on the fixed image still logged only Auth.js's
`invalid_client` line, with no `auth.entra_token_error` beside it, and a
probe with a bogus authorization code against the same build running
locally, with no managed identity available, reached Entra instead of
failing on the identity call. Both mean the same thing: the fetch wrapper
that adds the assertion was not running. It was handed to Auth.js as a
provider option, `MicrosoftEntraID({ ..., [customFetch]: wrapper })`, and
the Entra provider ships a `customFetch` of its own - it rewrites
`{tenantid}` in the discovery document's issuer. Auth.js's normalisation
(`parseProviders`) copies the provider's own fetch onto the provider first
and applies the option only where nothing is already set, so ours was
discarded without a word. Every production token request from 2026-09-17 to
2026-09-28 went out with no assertion at all: `AADSTS7000218`, the last row
of the table, and the federated identity credential was never exercised.
The wrapper is now set on the provider object, composed over Auth.js's own
fetch so the issuer rewrite still runs, and `tests/entra-assertion.test.ts`
resolves the provider through Auth.js's real `parseProviders` - the only
place the difference is visible - and fails if the wrapper does not run.
`WHY-ITS-BUILT-THIS-WAY.md` § 56.

### Symptom when it expires

Sign-in fails at Microsoft with `AADSTS7000215: Invalid client secret provided`,
before the platform's login gate runs. Nothing is written to `audit_events`,
because no token ever reached the application.

### Rotating it

1. Azure portal → Microsoft Entra ID → App registrations → the SSO registration
   (client ID above) → **Certificates & secrets** → **New client secret**.
2. Copy the **Value**, not the Secret ID. The value is shown once.
3. Put it in `.env.local` as `AUTH_MICROSOFT_ENTRA_ID_SECRET`.
4. Restart the dev server — Next.js reads `.env.local` at boot.
5. Delete the expired secret from the registration.

**Never commit it.** `.env.local` is gitignored; keep it that way.

### Before 13 August 2028

Set a calendar reminder for roughly a month ahead. Ownership of the app
registration must sit with an M365 group, not a person — prohibition 6 — so the
reminder should go to that group, not to an individual who may have left.

---

## The only admin is locked out

**Symptom.** Nobody can reach `/admin`. The sidebar shows no Admin item for
anyone, and `/api/admin/*` returns `403` for everyone.

**How this happens.** It should not. Three guardrails prevent it server-side: an
admin cannot remove their own admin flag, cannot disable their own account, and
no change may leave zero active admins. It is still reachable by direct database
edits, by restoring an old database backup, or by the bootstrap admin never
having signed in.

**Fix — preferred.** Set `BOOTSTRAP_ADMIN_EMAIL` and re-run the seed:

```bash
npm run seed
```

It is comma-separated — list every address that should be an admin. Missing rows
are created; existing rows are promoted **only because no active administrator
remains**, which is exactly this situation. In normal operation the seed never
re-promotes anyone, so a deploy cannot quietly undo a demotion made in the UI.

A row it creates keeps `entra_oid = NULL` until its owner signs in for the first
time, at which point the object ID is stamped onto the existing row.

**It only sets the admin flag.** A bootstrap admin whose account is *disabled*
stays disabled, and the platform is still locked out. Re-enabling an account is a
decision for a person, not for a deploy — so if every bootstrap admin is also
disabled, use the direct SQL below, which sets both.

**Fix — direct, when the seed is not available.**

```sql
UPDATE employees
SET is_platform_admin = true, status = 'active'
WHERE email = 'someone@phb1899.com';
```

Then record why, because this bypasses the audit trail:

```sql
INSERT INTO audit_events (id, action, target_employee_id, metadata, occurred_at)
SELECT gen_random_uuid(),
       'employee.admin_granted',
       id,
       '{"reason":"manual recovery - locked out","actor":"direct database edit"}'::jsonb,
       now()
FROM employees WHERE email = 'someone@phb1899.com';
```

A null `actor_employee_id` means the platform acted rather than a person, which
is the honest record for a manual recovery.

**Do not** delete the employee row and let them sign in again. Deleting an
employee is refused by the database (see below), and it would orphan their audit
history.

---

## A migration fails

**Symptom.** `npx prisma migrate dev` or `migrate deploy` exits non-zero. The
`_prisma_migrations` table shows a row with `finished_at` null and
`rolled_back_at` null — the migration is stuck half-applied.

**First: do not edit the database by hand to "help it along".** That desynchronises
the migration history from the schema and every later migration fails in a more
confusing way.

**Diagnose.**

```bash
npx prisma migrate status
```

**Common causes.**

| Cause | What you will see | Fix |
|---|---|---|
| The database user lacks privileges | `permission denied for schema public` | Grant ownership of the database to the application user. |
| A unique index cannot be created | `could not create unique index … duplicate key` | Existing rows violate the new constraint. Find and fix the duplicates, then re-run. |
| Drift between schema and database | `Drift detected` | Someone changed the schema by hand. In development, `npx prisma migrate reset` — since 17 September 2026 it reaches only `phb_platform_dev`. Anywhere holding readings, write a corrective migration; never reset, and the CLI refuses to. |
| The migration was interrupted | A row in `_prisma_migrations` with `finished_at` null | See below. |

**Resolving a stuck migration.**

```bash
# The SQL did apply; the process died before recording it:
npx prisma migrate resolve --applied 20260814000100_audit_append_only

# The SQL did not apply, or applied partially and you have reverted it by hand:
npx prisma migrate resolve --rolled-back 20260814000100_audit_append_only
```

Then re-run `npx prisma migrate deploy`.

**Never** run `migrate reset` against production. It drops every table.

---

# Deploying to Azure (Phase 7 Part B)

The subscription and resource group are **not** in this repository, and a test enforces
that (`tests/deploy-guards.test.ts`). They live in `infra/main.parameters.json`, which
is gitignored, and in the GitHub Actions **variables**. Get them from whoever owns the
subscription, or from `az account show`.

## Contributor on the resource group is not enough to deploy this

Verified against the real subscription on 2026-09-08, and it is the thing that will stop
a first deploy dead. `Contributor` scoped to a resource group cannot do two of the things
`infra/main.bicep` needs, and neither failure is obvious from the role name.

**1. It cannot register a resource provider.** Registration is a subscription-scoped
action. Every provider this deployment needs was `NotRegistered` on a new subscription:

```bash
az provider show -n Microsoft.App --query registrationState -o tsv
```

Attempting it as an RG Contributor fails:

```
AuthorizationFailed: The client '<user>' does not have authorization to perform
action 'Microsoft.OperationalInsights/register/action' over scope
'/subscriptions/<id>'
```

The six that must be `Registered` before deploying: `Microsoft.App`,
`Microsoft.DBforPostgreSQL`, `Microsoft.ContainerRegistry`, `Microsoft.KeyVault`,
`Microsoft.OperationalInsights`, `Microsoft.ManagedIdentity`.

**2. It cannot create a role assignment.** `Microsoft.Authorization/*/Write` is in
Contributor's `notActions`, and the template creates two — `AcrPull` on the registry and
`Key Vault Secrets User` on the vault — without which the container app cannot pull its
image or read its secrets. `az deployment group what-if` reports it before anything is
created:

```
InvalidTemplateDeployment: Authorization failed for template resource ... of type
'Microsoft.Authorization/roleAssignments' ... does not have permission to perform
action 'Microsoft.Authorization/roleAssignments/write'
```

**The fix is one of two grants, and it is a decision, not a formality:**

| Grant | What it allows | Why you might prefer it |
|---|---|---|
| `User Access Administrator` on the **resource group**, plus provider registration done once by a subscription Owner | Exactly the two role assignments in the template, and nothing outside the group | Narrower. The provider registration is one-off and never needed again |
| `Owner` on the **resource group**, plus the same one-off provider registration | The above, and anything else added later | Fewer round trips if the template grows |

Provider registration cannot be delegated at resource-group scope at all — it is
subscription-level by definition, so it is always somebody else's one-off action.

**Do not work around this by removing the role assignments from the template.** Granting
the identity its two roles by hand afterwards produces a deployment whose output does not
describe the running system, and the next `az deployment group create` does not put them
back — it is a resource that exists in Azure and in nobody's record.

## Needs Review

The second Change Orders tab (2026-10-21): the notes the change-order
classifier writes into the SharePoint folder `_needs_review` when it declines
to decide, with the email behind each note read from the mailbox.
`docs/13-needs-review.md` is what the folder is; `WHY-ITS-BUILT-THIS-WAY.md`
§ 69 is why the tab is shaped this way. **Nothing on this tab writes to
SharePoint.** Since 2026-12-01 a person can trash a note, mark it done or
reply to its email from the tab; the first two change only the platform's own
record (`co_review_note_states`), and a reply is a real email sent through
the Mailbox tab's own draft editor and send route (`WHY-ITS-BUILT-THIS-WAY.md`
§ 99). A handled note can still be moved to `_archive/` by a person in
SharePoint, and the tab notices within 20 seconds.

### Needs Review says it is not connected

**Symptom.** The tab opens on *Needs Review is not connected yet*, the tab
label carries no count, and every review route answers
`review_not_configured`.

**Cause.** One or more of the four variables is blank:
`PHB_PLATFORM_CO_REVIEW_APP_CLIENT_ID`, `PHB_PLATFORM_CO_REVIEW_APP_TENANT_ID`,
`CO_REVIEW_SHAREPOINT_FOLDER`, and outside production
`PHB_PLATFORM_CO_REVIEW_APP_SECRET`. It is a state rather than a fault: the
folder is still readable in SharePoint and nothing about the automation
changes, and a template deployment that carries the three blank changes
nothing - the reader treats blank as absent, held by
`tests/deploy-guards.test.ts`. In production this was the state by decision
from 2026-10-21 until the credential and the folder grant were both
confirmed; both were on 2026-11-30 and the three values went into the
owner's parameters file that day (*What to ask IT for* → *Request 5 status*,
`docs/needs-review-verification.md`). If production still says *not
connected* after a template deployment, the deployment ran from a
parameters file without them.

**Fix.** Set them. The two IDs come with the app registration. The folder value
is the folder's browser URL (open `_needs_review` in SharePoint, copy the
address bar, and drop anything from `/Forms/AllItems.aspx` onward), or
`ids:<driveId>/<itemId>` found as the review app in Graph Explorer:
`GET https://graph.microsoft.com/v1.0/shares/u!<base64url of the folder URL>/driveItem`
gives `parentReference.driveId` and `id`. In Azure the three identifiers are
template parameters (`coReviewAppTenantId`, `coReviewAppClientId`,
`coReviewSharePointFolder`) and the secret does not exist - the managed
identity signs in, and a secret set in production refuses to boot.

### Needs Review says the platform is not permitted to read the review folder

**Symptom.** `review_access_denied`; the list pane reads *The review folder
could not be read* with that sentence.

**Cause.** Graph answered 403. The app registration has consent for
`Files.SelectedOperations.Selected` but no grant on this folder, the grant was
removed, or the folder was moved or recreated (a grant is on the item, and a
recreated folder is a new item). It is never "this employee lacks access" -
employee authorization happens before Graph is reached.

**Fix.** Ask the app's owner to re-grant Read on the `_needs_review` folder
(Request 5). Confirm as the app in Graph Explorer with the `/shares/...` call
above: 403 there is the grant, 200 means the grant is fine and the value in
`CO_REVIEW_SHAREPOINT_FOLDER` points somewhere else.

### The count on the tab and the folder in SharePoint disagree

**Symptom.** SharePoint shows more items in `_needs_review` than the tab counts.

**Cause.** The count is the main list's: notes in the folder that nobody has
trashed, marked done or replied to on the tab (since 2026-12-01). Those are
in the tab's Trash view and still in the folder. Beyond that, the count is
the number of files named `NEEDS REVIEW - ... .txt`.
`.keep.txt` is not a note, and the item folders beside the notes are not
notes - since the 2026-10-21 flow fix every new item arrives as a note AND a
folder, so SharePoint's item count runs at up to twice the tab's. A file a
person dropped there under another name is not counted either. If the tab
counts MORE than the folder shows, the folder view is filtered or paged.

**Fix.** None needed if the difference is folders and `.keep.txt`. A note that
should count and does not is misnamed; the pattern is anchored and
case-insensitive (`lib/modules/change-orders/review/notes.ts`).

### A note has no email beneath it

**Symptom.** The note shows, and under it *No message with this subject was
found in the mailbox around <date>*, or *The mailbox could not be searched*.

**Cause.** The email is found in Exchange by the note's exact subject and
received day, narrowed by the bracket in the note's name (the first eight
characters of the email's Message-ID), and settled as the latest message
received at or before the automation's stamp
(`lib/modules/change-orders/review/match.ts`). *Not found*: the subject in the
note's header differs from the message's (the note did not parse, or a person
edited it), the message was deleted from the mailbox, or it arrived on a
different UTC day than the note says and outside the twelve-hour slack.
*Could not be searched*: the mailbox is not configured or Graph refused the
mailbox lookup - the mail routes will say the same.

**Fix.** The note itself is complete: WHAT THEY WROTE quotes the message. Open
*The whole note, as written* and check the `Subject:` line against the
mailbox; the Mailbox tab's subject search finds the thread. A matched email is
a match, not an identity: the message's own sender and time are shown under
its subject, beside the note's, so a wrong pairing is visible. When the match
is less than certain, one muted line with an info icon says so (since
2026-12-01; hover it for the full sentence): *N messages with this subject
that day; showing the last before the note*, or *Matched by subject and time
only*. A match by the message id with one candidate says nothing. Two replies
from ONE sender within the same minute are the one case the rule cannot tell
apart, and the bracket does not help there; the *N messages* line is the cue
to check.

### A note's sections are missing and it says it could not be picked out

**Symptom.** *This note does not follow the usual layout* and the three
sections read *Not stated in the note*.

**Cause.** The classifier spec fixes the layout (its section 4.2) but a model
writes it, and the parser is deliberately tolerant: it finds the three
headings by exact text and the header lines by their labels, and a note that
has neither is still a note - counted, listed, and shown whole rather than
dropped.

**Fix.** Read the whole note; it is below the sections. If a new layout is
now the norm, extend `parseNote` with a test in `tests/co-review-notes.test.ts`.

### Who moves a note out of `_needs_review`, and who must not

A person, in SharePoint, into `_archive/` - `docs/13-needs-review.md` section 9.
The platform does not: the review service has no write, every review route
but one is GET, and the one that is not (`/review/lifecycle`, Trash / Done /
Restore) writes the platform's own database and asks SharePoint only which
notes exist. `tests/co-review-read-only.test.ts` fails the build on any of
it. Trash and Done on the tab are the platform's record of a decision; they
do not archive the note. Moving notes from the platform would need, before
anything else, the flow owner's confirmation that no flow watches
`_needs_review` - asked, not found by exporting a flow (CLAUDE.md
prohibition 2). Do not move an item back
into `_to_classify`: its `classification_result.json` is already there and the
classifier will skip it, but Flow 2's trigger will not.

### A note disappeared from the Needs Review list

**Symptom.** A note somebody expected is not in the list, and SharePoint
still shows it in `_needs_review`.

**Cause.** Somebody trashed it, marked it done, or sent a reply from it. All
three move it to the tab's **Trash** view, labelled *Trashed*, *Done (no
action needed)* or *Replied*, with the person and the day. Fifteen days later
the Trash entry is purged and the note stays out of both lists for good,
although it is still in the folder.

**Fix.** Open *Trash* and *Restore* it. If it is not in Trash either, its
fifteen days are up. Who did it is in the audit log:
`select occurred_at, actor_employee_id, action, metadata from audit_events
where action in ('review.note_set_aside','review.note_restored') and
metadata->>'noteId' = '<drive item id>' order by occurred_at;` -
`metadata->>'itemId'` is the automation's item id, which is the note's file
name without `NEEDS REVIEW - ` and `.txt`. To bring a PURGED note back into
the list, delete its row by hand (`delete from co_review_note_states where
note_id = '<drive item id>' and purged_at is not null;`); there is no screen
for it, by design.

### A reply was sent from a note and the note did not move to Trash

**Symptom.** *Sent* appears, and the note is still in the main list; or the
sent confirmation says *could not be moved to Trash*.

**Cause.** One of four. (1) It was a **Forward**: by decision a forward
leaves the note where it is (`MODES_THAT_MARK_REPLIED`,
`lib/modules/change-orders/review-lifecycle/rules.ts`). (2) The draft was sent
from **Outlook**, not the platform: only the platform's send route settles
the note. (3) The draft was started more than 30 days before it was sent:
the link from draft to note is deleted after 30 days. (4) The send went and
recording it failed: the log has `review.reply_settle_failed` with the draft
id, and the screen said so. The email went in every case.

**Fix.** Trash or mark the note done by hand. For (4), read the error in the
log line; the send itself needs nothing.

### Starting a reply from a note is refused

**Symptom.** *Reply*, *Reply all* or *Forward* on the Needs Review tab
answers *Needs Review is not connected yet* or *That note is no longer in the
review folder*, and no draft appears in Drafts.

**Cause.** A reply from a note checks the note against the folder before
Exchange is asked for a draft, so the review folder must be readable at that
moment, and the note still in it. Outside production the ZZTEST fence also
applies: a reply to a real change order is refused as on the Mailbox tab.

**Fix.** Refresh the tab. If the note has gone from the folder, reply from
the Mailbox tab, where no note is involved.

### The note is cut off at the top of the pane, or the email looks short

**Symptom.** On Needs Review the note stops partway (often mid-section) above
the email, and *The whole note, as written* or *Open in SharePoint* is not in
sight.

**Cause.** By design (2026-12-01). The pane is two regions: the note at the
top, up to 45% of the pane's height, scrolling inside itself when it is
longer; and the email below, taking everything else, its body scrolling on
its own. Before that the whole pane scrolled as one, and at a laptop window
the note alone filled it - none of the email body was visible without
scrolling (measured at 1366x657, 1440x789 and 1920x969).

**Fix.** Scroll inside the note's area. The email body cannot share one
scroll with the note: it renders in a sandboxed frame whose content height
the page cannot read, so it is sized to the space left. The 45% is the
`max-h-[45%]` on `review-note-area` in
`app/(modules)/change-orders/review-workspace.tsx`.

### The Change Orders description ends in "…"

**Symptom.** The line beside *CHANGE ORDERS* at the top of the Mailbox or
Needs Review tab stops with an ellipsis.

**Cause.** By design (2026-12-01). The Change Orders header is `compact`: the
tab's description sits on the title's row as one line, cut where the window
ends, so the tabs and the panes start ~80 px higher (the tab bar's bottom
moved from 188 px to 106 px on Needs Review at 1366x657). **Since 2026-12-07
only Mailbox has a line** - *Reading changeorder@phb1899.com live.*, short
enough that it is cut only in a very narrow window - and Needs Review has
none: that a reply sent from it is real email is said at the strip above the
reply and at the send confirmation.

**Fix.** Hover the line: the whole sentence is its tooltip, and a screen
reader reads all of it. To change a description, edit `blurb` in
`app/(modules)/change-orders/tabs.ts`; a test holds it to `BLURB_MAX_CHARS`
(130). Every other module's header is unchanged - `compact` is opt-in on
`ModuleHeader` and `TabBar`, and `tests/module-header.test.tsx` pins the
default to its markup before.

### Trash says a note has "1 day left", or a Trash entry vanished early

**Cause.** Days left are rounded up, so an entry with an hour to go reads
*1 day left*; it is purged at exactly fifteen days after it was set aside.
The purge runs at the start of every Needs Review request (the tab bar polls
the count every 20 seconds while a Change Orders screen is open), and every
read applies the cut-off itself, so an expired entry is never shown or
restorable even before the purge has reached it. A reply sent from a note
already in Trash relabels it *Replied* and starts its fifteen days again.

**Fix.** None; this is the rule. `WHY-ITS-BUILT-THIS-WAY.md` § 99 has why a
purged note is kept out of the list rather than returned to it.

## What to ask IT for, and when

Two requests, and the order matters because the second one cannot be written until the
first has been deployed.

**Before deploying** — the access above.

**After deploying** — the federated credential and the redirect URI. Both need values
that do not exist until the managed identity and the container app do, and both come
from the deployment outputs:

```bash
az deployment group show \
  --resource-group <resource-group> \
  --name main \
  --query properties.outputs
```

`managedIdentityClientId`, `managedIdentityPrincipalId` and `ssoRedirectUri` are the
three the request needs. Nothing about this step is guessable in advance — a federated
credential is bound to a specific identity's issuer and subject, and an Entra redirect
URI must match the deployed hostname exactly.

Vitis Technologies owns Azure, Entra and both app registrations (see `HANDOVER.md`), so
both requests below go to them. They are written out verbatim because the person sending
them may not be the person who deployed this.

### Request 1 — Azure access, needed before anything can be deployed

Send this now. Nothing below it can happen until this is done.

> Subject: Azure access for the PH+B internal platform deployment
>
> We are deploying the PH+B internal platform into the existing subscription,
> resource group `<resource-group>` in East US 2. I have Contributor on that
> resource group and have confirmed it works, but the deployment needs two
> things Contributor cannot do. Both are confirmed against the live
> subscription, not assumed.
>
> **1. Register six resource providers on the subscription.** They are all
> currently `NotRegistered`, and registration is a subscription-scoped action:
>
>     Microsoft.App
>     Microsoft.DBforPostgreSQL
>     Microsoft.ContainerRegistry
>     Microsoft.KeyVault
>     Microsoft.OperationalInsights
>     Microsoft.ManagedIdentity
>
>     az provider register -n <each of the above> --subscription <subscription-id>
>
> This is one-off and never needed again.
>
> **2. Grant me `User Access Administrator` on the resource group
> `<resource-group>`** — scoped to that group only, not the subscription.
>
> The deployment template creates two role assignments, and
> `Microsoft.Authorization/roleAssignments/write` is excluded from Contributor:
>
>   - `AcrPull` for a user-assigned managed identity on the container registry,
>     so the container app can pull its own image
>   - `Key Vault Secrets User` for the same identity on the key vault, so the
>     app reads its database connection string and session secret at runtime
>     instead of having them written into the deployment
>
> Both assignments are to a managed identity created by the same template, not
> to any person. If granting `User Access Administrator` is a problem, `Owner`
> on that resource group also works, but the narrower one is preferred.
>
> Happy to run the deployment myself once both are in place.

### Request 2 — the three Entra changes, AFTER the first deployment

One email, three items, ordered by what they unblock: **1 blocks sign-in, 3
blocks CI, 2 blocks the mailbox.** The values below are real, from the
deployment of 2026-09-09.

**Request 3a was fulfilled on 2026-09-16, and the subject this document
originally gave was wrong.** It asked for
`repo:peckhannafordbriggs/phb-platform:environment:production`; GitHub sends
`repo:peckhannafordbriggs@74662004/phb-platform@1334314549:environment:production`.
Vitis built the credential from what GitHub actually sends rather than from this
document, so it works — a login-only probe job authenticated with it, and the
`AADSTS70021` predicted below never occurred. 3a has been corrected to match. If
you are re-sending this request to rebuild a credential, send the corrected
version.

**The client ID came back the same day and is set** on the repository as
`AZURE_CLIENT_ID`, so the deploy job is live. Where Request 3 below says the
pipeline "stays switched off until it is set", that described the state before
2026-09-16; a merge to `main` now deploys. No merge had reached `main` after the
variable was set when this was written, so the container app still held the
placeholder image and the next merge was the first real deploy. It has long
since landed: the app runs CI-built images from `main`, and the placeholder's
one return, on 13 October, is under *A template deployment fails activation*.

**Substitute two values before sending.** The resource group and subscription id
are deliberately not written in this repository (`tests/deploy-guards.test.ts`
fails the build if either appears), so item 3b below carries
`<resource-group>` and `<subscription-id>` placeholders. Fill them from
`infra/main.parameters.json` or `az account show`.

**If the deployment is ever rebuilt, re-read the rest.** The managed identity is
recreated with a **different object ID** and the hostname changes:

```bash
az deployment group show \
  --resource-group <resource-group> --name main \
  --query "{principalId:properties.outputs.managedIdentityPrincipalId.value, \
            clientId:properties.outputs.managedIdentityClientId.value, \
            redirectUri:properties.outputs.ssoRedirectUri.value}"
```

> Subject: Three Entra changes for the PH+B internal platform
>
> Hi Zac,
>
> The platform is deployed to Azure and needs three things in Entra. Two are on
> app registrations you already created for us; the third is a new registration
> for our GitHub Actions deployment.
>
> None of them involves a client secret or a certificate. That is deliberate —
> the platform is not allowed to depend on anything that expires in production,
> so both the mailbox and the deployment authenticate with federated credentials
> instead.
>
> ---
>
> **1. Add a production redirect URI to the SSO app registration.**
> *(This one blocks sign-in — nobody can log in to the deployed site until it is
> in place.)*
>
>     App registration:  220921c1-f23e-4d01-b354-736884ba3d00
>     Platform:          Web
>     Redirect URI:      https://phbplat-prod-app.agreeablebeach-60711c65.eastus2.azurecontainerapps.io/api/auth/callback/microsoft-entra-id
>
> Please **add** it rather than replace, and leave
> `http://localhost:3000/api/auth/callback/microsoft-entra-id` in place — local
> development still signs in through that one.
>
> The URI has to match exactly, including the `/api/auth/callback/microsoft-entra-id`
> path and with no trailing slash; Entra does not do partial matches.
>
> ---
>
> **2. Add a federated identity credential to the Change Order Graph app
> registration.**
> *(This is what lets the deployed app read the change-order mailbox.)*
>
>     App registration:  d1795907-d017-4a5e-9da3-033c4bee4ec1
>
> That is the mail registration with `Mail.ReadWrite` + `Mail.Send` — **not** the
> SSO one in item 1.
>
> Under *Certificates & secrets → Federated credentials → Add credential*, choose
> the **Managed identity** scenario and select `phbplat-prod-identity` in
> resource group `<resource-group>`. If that scenario is not offered, the
> equivalent values are:
>
>     Name:      phb-platform-prod
>     Issuer:    https://login.microsoftonline.com/48f37f84-1c36-4b3e-986c-b8b7196ad49d/v2.0
>     Subject:   282bcb43-60e4-4d90-aa62-cea74fd719ae
>     Audience:  api://AzureADTokenExchange
>
> The subject is the managed identity's **object (principal) ID**. Its client ID
> is `d6ed7dd3-a599-444b-b043-90f1e7282bea` — the application reads that one
> separately for a different purpose, so please don't swap them.
>
> What this does: the managed identity gets a token for the
> `api://AzureADTokenExchange` audience and presents it as a client assertion to
> the app registration above, which is what actually holds the mail permissions.
>
> **No new Graph permission and no admin consent is needed.** The existing
> `Mail.ReadWrite` and `Mail.Send` are unchanged, as is the
> ApplicationAccessPolicy scoping them to `changeorder@phb1899.com`. The managed
> identity itself needs no Graph permissions and should not be given any.
>
> ---
>
> **3. Create a new app registration for the GitHub Actions deployment.**
> *(This one blocks CI — it builds the image, runs database migrations and rolls
> out new revisions. Until it exists our deploy workflow skips itself.)*
>
>     Name:  phb-platform-github-deploy
>
> No API permissions, no redirect URI, no client secret, no certificate. It needs
> only a federated credential and one Azure role.
>
> **3a. Federated credential** — under *Certificates & secrets → Federated
> credentials → Add credential*, scenario **Other issuer**, typing all four
> values:
>
>     Issuer:    https://token.actions.githubusercontent.com
>     Subject:   repo:peckhannafordbriggs@74662004/phb-platform@1334314549:environment:production
>     Audience:  api://AzureADTokenExchange
>     Name:      phb-platform-deploy-production
>
> **Please do not use the *GitHub Actions deploying Azure resources* scenario.**
> That wizard asks for an organisation and a repository by name, and from them it
> can only build `repo:peckhannafordbriggs/phb-platform:environment:production`,
> which this repository never sends. The subject has to be typed by hand. Two
> separate things make it the shape it is, and each one on its own is enough to
> break the login.
>
> *It ends `:environment:production`, not `:ref:refs/heads/main`.* Our deploy job
> declares `environment: production`, and a job that declares an environment gets
> a subject naming the environment instead of the branch. Branch is the portal's
> more usual default and looks entirely correct. The `production` environment
> already exists on the repository, so its name can be confirmed against the
> credential rather than discovered during a deploy.
>
> *It carries `@74662004` and `@1334314549`.* This repository has GitHub's
> **immutable subject claims** enabled, which embeds the organisation id and the
> repository id in the subject prefix so that renaming either — or deleting a
> name and re-registering it elsewhere — cannot silently redirect the trust.
> Neither id is a secret. They are worth re-reading rather than copying from
> here, because the prefix is a repository setting and can be changed:
>
>     gh api repos/peckhannafordbriggs/phb-platform/actions/oidc/customization/sub
>
> Getting either half wrong fails identically — `AADSTS70021: No matching
> federated identity record found`, which gives no hint as to which half. **The
> authority on what GitHub sends is the deploy log, not this document**: the
> *Sign in to Azure* step prints `subject claim - …` before it attempts the
> exchange.
>
> **3b. Azure role** — assign the new registration's service principal
> **Contributor**, scoped to the resource group `<resource-group>` in
> subscription `<subscription-id>`. Resource group scope only, not the
> subscription.
>
> It does **not** need User Access Administrator: it creates no role assignments.
> It only pushes container images, opens and closes a temporary database firewall
> rule for the migration step, and updates the container app.
>
> **Please send back the new registration's Application (client) ID.** It goes
> into the repository's Actions variables as `AZURE_CLIENT_ID`, and our
> deployment pipeline stays switched off until it is set.
>
> ---
>
> Nothing else on any of the three needs to change.
>
> While you are in there, two quick Exchange checks would help us close out an
> earlier piece of work, if you have the access:
>
> - Confirm I still have Full Access to `changeorder@phb1899.com`
> - `Test-ApplicationAccessPolicy -Identity changeorder@phb1899.com -AppId d1795907-d017-4a5e-9da3-033c4bee4ec1`
>   should report `Granted`, and `Denied` for any other mailbox
>
> Thanks,
> Mahi

### Request 3 — the SSO federated credential: item 2 again, on the other app

Send this once `feat/sso-managed-identity-assertion` is ready to merge. It is
one credential, identical in shape to the one already created on the Graph app
registration, and it is the whole ask. Nothing in it expires.

> Subject: One more federated credential — same as last time, different app
>
> Hi Zac,
>
> Thanks for the three Entra changes — the redirect URI, the Graph credential
> and the deploy registration are all in and working. One more, and it is a
> copy of one you have already done.
>
> Last time you added a federated identity credential to the Change Order
> Graph app registration (`d1795907-d017-4a5e-9da3-033c4bee4ec1`) using the
> **Managed identity** scenario and selecting `phbplat-prod-identity`. Please
> add the identical credential to the **PHB Platform** SSO app registration:
>
>     App registration:  220921c1-f23e-4d01-b354-736884ba3d00
>     Scenario:          Managed identity  ->  phbplat-prod-identity
>     Name:              phb-platform-prod-signin
>
> If the scenario is not offered, the typed values are the same as before:
>
>     Issuer:    https://login.microsoftonline.com/48f37f84-1c36-4b3e-986c-b8b7196ad49d/v2.0
>     Subject:   282bcb43-60e4-4d90-aa62-cea74fd719ae
>     Audience:  api://AzureADTokenExchange
>
> The subject is the managed identity's object (principal) ID, as before.
>
> Why: the first production sign-in reached the token exchange and Entra
> answered `invalid_client` — the app is a confidential client and the request
> carried no secret, because we do not deploy any. With this credential the
> deployed app authenticates to the SSO registration exactly the way it
> already does to the Graph one. No new permissions, no consent prompt,
> nothing that expires. Please leave the existing client secret in place;
> local development still uses it.
>
> Thanks,
> Mahi

**After it is in:** sign in once; the branch has been on `main` since
2026-09-17. If it fails, see *Production sign-in bounces to
`/signin?error=OAuthCallbackError`* - the `auth.entra_token_error` log line
carries the AADSTS code that says whether the credential or the request is
at fault.

### Request 4 — SharePoint access for the containerised engine (Phase 12 Part C)

**Ask for both halves in one message, and be clear which one unblocks what.** The
application permission is what production eventually needs; the delegated one is
what lets development start, and it is the smaller ask by a distance. Sending
only the first means waiting on a tenant-wide grant before anyone can find the
first bug in `GraphFileStore` — which has never made a single HTTP request.

**Substitute two values before sending**: the resource group and subscription id
stay out of this repository, as in the earlier requests.

> Subject: SharePoint access for the change-order engine container
>
> Hi Zac,
>
> We are containerising the change-order engine — the Python that currently runs
> as two scheduled tasks on one Windows laptop. The container reads and writes
> the same SharePoint library the laptop does, through the Microsoft Graph Files
> API instead of a synced folder. Nothing about the Power Automate flows changes,
> and the container will run against a **copy** of the library throughout this
> phase; the laptop keeps running the live process untouched.
>
> There are two parts to this, and they are needed at different times. The second
> is the one that unblocks us today.
>
> ---
>
> **1. Eventually — an application identity with `Sites.Selected`**
>
> For when the container runs unattended in Azure rather than from a developer's
> machine.
>
>     New app registration:  phb-co-engine
>     Graph application permission:  Sites.Selected   (admin consent required)
>
> `Sites.Selected` is the least-privilege option deliberately: unlike
> `Sites.ReadWrite.All` it grants access to **no** sites by default.
>
> **It also grants nothing on its own, and this is the step that is easy to
> miss.** After consent, the app has to be granted access to the one specific
> site, as a separate action:
>
>     Site:         AI Sandbox   (library "Documents", folder "CO Managment Process")
>     Permission:   Write
>
>     Grant-PnPAzureADAppSitePermission `
>       -AppId <the new app's client id> `
>       -DisplayName "phb-co-engine" `
>       -Site "https://<tenant>.sharepoint.com/sites/<AI Sandbox site>" `
>       -Permissions Write
>
> (or the equivalent `POST /v1.0/sites/{siteId}/permissions`.) Without that
> second step the app authenticates fine and then gets 403 on every request,
> which reads like the consent never happened.
>
> Please could you also confirm the site's full URL and site ID — we have the
> library name from the synced folder (`AI Sandbox - Documents`) but not the site
> URL, and the container addresses a drive ID rather than a path.
>
> **No client secret, please.** Like the platform's other Azure identities this
> will authenticate with a managed identity and a federated credential, so
> nothing expires. We will send the identity details once that container is
> deployed, exactly as we did for the mail app — this part is not urgent and can
> follow.
>
> ---
>
> **2. Now — delegated access, so development can start**
>
> This is the part we would like first, and it is much smaller.
>
> For development the container runs from a developer's machine against a copy of
> the tree, and can authenticate **as the signed-in developer** rather than as an
> application. That means no tenant-wide grant: access is bounded by whatever
> that person can already open in SharePoint.
>
> Either of these works, cheapest first:
>
>     a) Files.ReadWrite         (delegated) — the developer's own OneDrive only.
>                                 Usually user-consentable with no admin action.
>     b) Sites.ReadWrite.All     (delegated) — acts as the signed-in user, bounded
>                                 by their own site permissions.
>
> **(a) is enough to start.** The Graph Files API is identical for a OneDrive
> drive and a SharePoint document library — same `/drives/{id}/root:/path:`
> addressing, same upload sessions, same copy semantics — so we can put a copy of
> the tree in a developer's OneDrive and shake out the transport bugs there. We
> would then want (b) to confirm the same code against a real SharePoint library,
> because some behaviour genuinely differs between the two: list view thresholds,
> library throttling, and how a server-side copy settles.
>
> To be explicit about what we are **not** asking for: no access to the live `CO
> Managment Process` folder is needed for any of this, and we are not asking for
> application-level access to any site in part 2.
>
> Delegated access is for development only. Production stays managed identity
> plus `Sites.Selected`, because a delegated token is tied to one person's account
> and expires — both of which our own rules forbid in production.
>
> ---
>
> Happy to talk through any of it. If (a) is something we can self-service, say
> so and we will, and then only part 1 and (b) need you.
>
> Thanks,
> Mahi

**Why the delegated half matters more than it looks.** `GraphFileStore` is ~380
lines of real Graph code — upload sessions, an async copy monitor polled to
completion, `conflictBehavior=fail` for the exclusive create — and it has **never
issued an HTTP request**. The only test that touches it constructs it with a fake
token and checks pure path normalisation. Every phase of this project that met an
external system found defects that mocked transports agreed with. Finding those
against a OneDrive copy costs nothing and needs nobody; finding them for the first
time against the real library, after a tenant-wide permission grant, wastes the
grant and the week.

### Request 5 - the Needs Review app registration (sent 2026-10-21)

For the Needs Review tab. Decided against widening the mail app (its mailbox
fence is load-bearing), against reusing `phb-co-engine`'s (that request is for
Write on the whole tree) and against `Sites.Selected` (site-wide). The grant
is on one folder.

> **New app registration: `phb-platform-co-review`**
>
>     Owner:                  an M365 group, not a person
>     Graph application permission:
>                             Files.SelectedOperations.Selected  (admin consent)
>     Grant, as a separate step after consent:
>                             Read on  AI Sandbox / Documents /
>                               CO Managment Process / Change Order Step 2 / _needs_review
>     Credential:             a federated identity credential for the platform's
>                             user-assigned managed identity - the same identity and
>                             the same shape as the Change Order Mail app's.
>                             No client secret in Azure.
>     For developer machines: one client secret, sent over Teams, not email.
>
> The permission grants nothing by itself; the folder grant is what makes it
> work, and without it the app authenticates and then gets 403 on every
> request. The platform only ever READS this folder. Please send the client id
> and tenant id, and confirm the folder's drive id and item id if that is
> easy - the browser URL is enough otherwise.

Two optional grants were deliberately not asked for and can be added later if
Phase 2 is approved: Read on `Bid Tracker.xlsx` (the `Needs review?` column)
and Write on `_needs_review` and `_archive` (resolving from the platform).

**Request 5 status, read live from Entra on 2026-11-11.** The registration
exists: `phb-platform-co-review`, client id
`b9e81eed-5153-4d73-a72a-1f729e37ad21`, created 2026-10-21 at 19:08 UTC,
within the hour of the request. Graph `Files.SelectedOperations.Selected`
was consented at 19:10 and SharePoint Online `Sites.Selected` at 19:17 - the
second was not asked for and grants nothing on its own. It carries **no
federated identity credential, no secret and no certificate**, where the
SSO, mail and CIP registrations each carry one credential naming the
platform's user-assigned managed identity as its subject (issuer
`https://login.microsoftonline.com/<tenant>/v2.0`, audience
`api://AzureADTokenExchange`). The folder grant cannot be read by a
non-admin. So production cannot sign in as it yet, and the three template
parameters stay blank - set now, they would turn the tab's *not connected*
into `review_auth_failed`. When the credential is added (same shape as the
other three) and the folder grant is confirmed, the values are
`coReviewAppTenantId` = the tenant id every other `*TenantId` parameter in
the file carries, `coReviewAppClientId` =
`b9e81eed-5153-4d73-a72a-1f729e37ad21`, and `coReviewSharePointFolder` = the
folder's browser URL from `docs/13-needs-review.md` (`parseFolderSpec` takes
the URL or `ids:<driveId>/<itemId>`).

**Request 5 status, verified live on 2026-11-30: complete.** The federated
credential exists - added 2026-11-19 by the owner's account, named
`phb-platform-co-review`, audience `api://AzureADTokenExchange`, subject
`282bcb43-60e4-4d90-aa62-cea74fd719ae`, which is `phbplat-prod-identity` and
the same subject the mail and SSO apps' credentials carry. The folder grant
landed the same day (Jeremy, 201) and was proven as the app, app-only:
**read 200** (the folder's children, and the browser URL through `/shares`
exactly as the service resolves it), **write 403** (an upload session with
`conflictBehavior: fail` refused, nothing created), **parent 404** (the app
cannot see `Change Order Step 2`). Before the grant the same read was 403.
The three values above are in the owner's parameters file as of 2026-11-30
and reach production at the next template deployment; its what-if shows the
web app's three variables going from blank to these values, which is
expected. The record, with request ids and what it does not prove:
`docs/needs-review-verification.md`.

**Request 4 status, read live from Entra on 2026-10-14.** `phb-co-engine`
exists (client id `85ca496d-3af9-4c3a-aa11-a6b7fd51105d`), `Sites.Selected`
is consented, delegated `Files.ReadWrite.All` is consented for all users, and
the app has **no credential, no federated identity credential, no public-client
flow and no owners**. The site grant — the second step the request warns about
— could not be read: a non-admin gets `accessDenied` on
`GET /sites/{id}/permissions`, and the site's own principal list carries no
entry for the app. Three ways to close it, in `docs/phase-12-part-c-plan.md` →
*Step 7*; the cheapest is Vitis running
`Get-PnPAzureADAppSitePermission -Site https://peckhannafordbriggs.sharepoint.com/sites/AISandbox`
and sending the output.

**Second pass, 2026-10-21.** The federated credential Vitis added names
`phbplat-prod-identity` — the platform's production managed identity — as its
subject, so the engine app can be authenticated only from inside Azure as
that identity, by a Container Apps job. The job spec and sequence are in
`docs/phase-12-part-c-plan.md` → *Step 7, second pass*. The app also carries
a `PnP.Powershell` **certificate** valid to 2029, the tool credential used to
make the grant; whether it stays is the owner's decision — the next section.

### Request 5 — a second SSO redirect URI for the custom domain (2026-10-21)

The platform gained the hostname `platform.phb1899.com` on 2026-10-21 - a custom
domain on the container app with a free managed certificate, beside the
`azurecontainerapps.io` address, which keeps working. Sign-in from the new
hostname needs the SSO app registration to carry a **second** redirect URI.
**Nothing about the existing one changes**: `authUrl` still points at the
`azurecontainerapps.io` address, sign-in keeps working there, and `authUrl` is
moved to the new hostname only after this request is done
(`infra/README.md` → *Custom domain*). Changing `authUrl` before the redirect URI
exists breaks sign-in at both addresses, so the order is: this request, Vitis
confirms, then the `authUrl` deployment.

**Done, 2026-10-22.** Vitis closed the ticket; the owner confirmed all three
redirect URIs on the registration in the Entra portal (a Conditional Access
location policy refused the CLI's Graph token for that read); `authUrl` was
switched to `https://platform.phb1899.com` in the gitignored parameters file
and deployed with the routine command; sign-in at the new address works and
stays there. The old redirect URI is still on the registration and should
stay: the old address keeps answering, and a sign-in started there now
finishes on the new one, which is the intended end state.

The value is the `customDomainSsoRedirectUri` deployment output; it is written out
below because it is derived from the hostname alone and will not change.

> Subject: One more redirect URI on the PH+B platform SSO app registration
>
> Hi Zac,
>
> The internal platform now also answers at **https://platform.phb1899.com**
> (a custom domain on the same Azure container app, with an Azure-managed
> certificate). For sign-in to work from that address, the SSO app
> registration needs one more redirect URI.
>
>     App registration:  220921c1-f23e-4d01-b354-736884ba3d00
>     Platform:          Web
>     Redirect URI:      https://platform.phb1899.com/api/auth/callback/microsoft-entra-id
>
> Please **add** it and keep both existing ones in place:
>
>     https://phbplat-prod-app.agreeablebeach-60711c65.eastus2.azurecontainerapps.io/api/auth/callback/microsoft-entra-id
>     http://localhost:3000/api/auth/callback/microsoft-entra-id
>
> The first still signs people in today and will keep doing so; the second is
> local development. The URI has to match exactly, including the
> `/api/auth/callback/microsoft-entra-id` path and with no trailing slash -
> Entra does not do partial matches.
>
> Nothing else changes: no new permission, no consent, no secret, no
> certificate, and the federated credential you added stays as it is.
>
> A reply saying it is in place is all we need - we switch the application's
> own URL over on our side after that.
>
> Thanks,

### Request 6 — the read-only reader for the shadow run (sent 2026-10-29)

(Six, because the two sections above both carry *Request 5* — the Needs
Review registration and the redirect URI were sent the same day and
numbered the same way. They stay as they are; this one takes the next number.)

For Phase 12 Part E (`docs/phase-12-part-e-plan.md` § 2). The shadow run
feeds a copy of the change-order tree from the live one, and the engine's
own app holds **Write on the whole site**, so the feeder does not use it:
it reads as a fourth registration whose grant is Read and nothing else,
federated to the platform's identity like the other three. Graph refuses a
write from it with 403 whatever the code asks. It is the one external
dependency of Part E; the window's start date is the day after this lands.

> **Subject: Read-only app registration for the change-order shadow run**
>
> Hi Zac,
>
> One more app registration, please, on the pattern of the Needs Review
> one you did for us on 21 October — the same permission, a different
> folder, and a wider but still read-only grant.
>
> **What it is for.** We are about to run the containerised change-order
> engine in Azure against a *copy* of the SharePoint tree for a few weeks,
> alongside the laptop that runs the real process, and compare the two.
> To keep the copy fed with new items, something has to read the live
> folder. The engine's own app (`phb-co-engine`) has Write on the site, so
> we do not want to read with it; we want an identity that can only read.
>
>     New app registration:   phb-co-engine-reader
>     Owner:                  an M365 group, not a person
>     Graph application permission:
>                             Files.SelectedOperations.Selected  (admin consent)
>     Grant, as a separate step after consent:
>                             Read on  AI Sandbox / Documents / CO Managment Process
>                             (the folder and everything under it)
>     Credential:             a federated identity credential for the platform's
>                             user-assigned managed identity - the same identity,
>                             issuer and subject as the Change Order Mail app's and
>                             the Needs Review app's. No client secret in Azure.
>     For developer machines: one client secret, sent over Teams, not email.
>
> The permission grants nothing by itself; the folder grant is what makes
> it work, and without it the app authenticates and then gets 403 on every
> request. **Read, not Write** — that is the whole point of this one.
>
> Please send the client id and tenant id, and confirm the folder's drive
> id and item id if that is easy; the browser URL is enough otherwise.
>
> This is the one thing the shadow run is waiting on, so if it can be done
> this week we can start the window on Monday.
>
> Thanks,
> Mahi

**What to check when it lands**, before anything is scheduled: in Graph
Explorer as the app, `GET /drives/{drive id}/root:/CO Managment Process:/children`
answers 200 and a `PUT` of any name under it answers 403 — the grant is Read
and the refusal is the fence. Then the first hand-run read of the live Bid
Tracker - downloaded and read in memory since 2026-11-30, when the
workbook API refused this app - with its `eTag`, `cTag` and
`lastModifiedDateTime` recorded before and after (plan § 2c step 2), and
Phase 11's table-binding check repeated the same day.

**Status: sent 2026-10-29.** Nothing has landed yet.

### Request 7 — the sender app registration for report email (BAS Reports, Phase 4)

For the email half of Reports Phase 4 (`docs/bas-reports-tab-plan.md` §A
*Sender*, §D5). The worker sends each finished report from the controls
team's mailbox, `controlls@phb1899.com` (two L's), as a **fifth** app
registration: never the Change Orders mail app, whose mailbox fence is the
change-order system's safety model, and never a delegated sign-in. The
code is built and refuses to send until this exists (*Turning report email
on*).

> **Subject: App registration to send BAS health reports from controlls@**
>
> Hi Zac,
>
> One more app registration, on the pattern of the Change Order Mail app -
> the same kind of mailbox fence, a different mailbox, and **Mail.Send only**.
>
> **What it is for.** The platform's BAS module produces a weekly health
> report per building as a PDF. We want it emailed from
> controlls@phb1899.com to the report's owner and the people they add. The
> platform's worker job sends one message per recipient; nothing reads the
> mailbox.
>
>     New app registration:   phb-platform-bas-mail
>     Owner:                  an M365 group, not a person
>     Graph application permission:
>                             Mail.Send  (admin consent)
>     Exchange ApplicationAccessPolicy:
>                             RestrictAccess to controlls@phb1899.com only, through a
>                             mail-enabled security group holding that one mailbox.
>                             Please run Test-ApplicationAccessPolicy for the app
>                             against controlls@ (Granted) and changeorder@ (Denied)
>                             and send me both results.
>     Credential:             a federated identity credential for the platform's
>                             user-assigned managed identity - the same identity,
>                             issuer and subject as the Change Order Mail app's and
>                             the Needs Review app's. No client secret in Azure.
>     For developer machines: one client secret, sent over Teams, not email.
>
> And a confirmation, please: that controlls@phb1899.com exists as a
> mailbox, whether it is a licensed user or a shared mailbox, and who owns
> it - its Sent Items will hold a copy of every report.
>
> Please send the client id and tenant id.
>
> Thanks,
> Mahi

**What to check when it lands**, before the gate is opened: the two
`Test-ApplicationAccessPolicy` results (*Granted* for controlls@, *Denied*
for changeorder@); then the steps in *Turning report email on*, which send
one message to your own address first.

**Status:** named in the plan's Phase 0 (`docs/bas-reports-tab-plan.md` §F)
as the prerequisite for email. Whether it has been sent, and its date, is
not recorded in this repository on 2026-11-17 - write both here when known.

## Decision — the `PnP.Powershell` certificate on `phb-co-engine` stays (2026-11-02)

**Decided 2026-11-02, by the platform owner: the certificate stays.** Nothing
is asked of Vitis; the credential is not removed. The facts, the risk and the
options below are kept as they were written while it was open, because they
are what the decision was made on and what the next owner should read before
revisiting it. The *What expires, and when* table carries it as a decision,
not an oversight.

What keeping it means in practice:

- `phb-co-engine` has **two** ways to obtain a token until 2029-10-19: the
  federated credential production uses, and a certificate whose private key is
  on the IT workstation that ran the site grant. The platform never presents
  the certificate and nothing of ours depends on it.
- The exposure accepted is the one described under *Why it matters*: a key
  outside PH+B's inventory that can obtain Write on the AI Sandbox site, the
  site the live `CO Managment Process` lives in, for three years.
- Nothing watches it. Its expiry breaks nothing and is noticed by nothing,
  and the date is written here so it is written somewhere PH+B owns.
- **Revisit** if any of these happens: the IT workstation changes hands or is
  retired; Vitis's engagement ends; the Part C copy moves to a second site
  (the certificate is then used once more for the grant, and the question of
  removing it afterwards is fresh); or the engine's own `co_graph_auth.py`
  gains a certificate path, which it must not. Removal is the request
  described at the end of this section, by `keyId`.

### What is there

Read live from Entra on 2026-10-21 (`az ad app list --display-name
phb-co-engine`), not from the portal and not from memory:

| | observed |
|---|---|
| Credential | one `keyCredentials` entry: `AsymmetricX509Cert`, usage `Verify`, display name `PnP.Powershell` |
| Valid | 2026-10-19 → **2029-10-19** — three years, created two days before Vitis reported the site grant made |
| Other credentials | `passwordCredentials` empty; one federated identity credential, `phb-platform-prod`, naming the platform's production managed identity |
| Permissions actually consented | application `Sites.Selected` only; delegated `Files.ReadWrite.All` + `User.Read` for all users. **Not** `Sites.FullControl.All` |
| Owners | none |

The name and the dates say what it is: PnP PowerShell's own authentication.
`Grant-PnPAzureADAppSitePermission` has to be run from a PnP session, a PnP
session authenticates as an app registration, and the convenient app
registration to hand was the engine's. The private key that goes with the
certificate is on whatever machine ran the command — an IT workstation,
outside anything PH+B controls or can inventory.

Two things the facts rule out. It is **not** how the grant is held: a
`Sites.Selected` site grant is stored on the site against the app id, and the
engine proved the grant present on 2026-10-21 using the federated credential
alone (*Step 7, third pass* in `docs/phase-12-part-c-plan.md`). And it is
**not** a route to anything beyond `Sites.Selected`: whoever holds the key
gets exactly the engine app's own permissions, no more — which is still Write
on the one site that holds the live `CO Managment Process`.

### Why it matters

1. **It is a second way to be the engine app.** Production will authenticate
   as `phb-co-engine` through the managed identity and nothing else. For as
   long as the certificate exists, a private key on a machine nobody here
   controls is an equally valid way to obtain a token with Write on the AI
   Sandbox site — the site the live change-order tree lives in. Every other
   identity in this project has exactly one credential path, and it is one
   that cannot be copied off a disk.
2. **It expires, and its expiry is silent.** Nothing of ours presents it, so
   on 2029-10-19 nothing breaks and nobody is told. That is the opposite of
   the usual expiry problem: the risk is not an outage at the end but three
   years of a credential nobody is watching. The *What expires, and when*
   table carries it so that at least the date is written down somewhere PH+B
   owns.
3. **It is what Request 4 asked not to have.** The request said *no client
   secret, please*, and gave the reason: an expiring credential bound to a
   machine or a person is what prohibitions 6 and 7 exist to keep out of
   production. A certificate is a client secret with a longer fuse. The
   engine's own `co_graph_auth.py` has no certificate path and says in its
   docstring that adding one is the wrong answer.
4. **It will be wanted again, briefly.** If the Part C copy ever moves to a
   second site (the plan doc's recommendation), the site grant has to be made
   on that site too, by the same command, from a PnP session. Removing the
   certificate now means Vitis recreates one then — a few minutes of their
   time, against three years of ours not knowing where a key is.

### The options

| | what happens | recommendation |
|---|---|---|
| **Remove it now** | Vitis deletes the credential; the grant stays, the federated path is unaffected. Verified afterwards by `az ad app list --display-name phb-co-engine --query "[0].keyCredentials"` reading `[]` and the step 7 probe still exiting 0 | **Recommended.** One credential path, the one that cannot leak |
| Keep it until the Part C copy site exists | The one plausible reason to wait. Record who holds the key, on which machine, and set a reminder to remove it the day the second grant is made | Acceptable if the second site is weeks away, not months |
| **Keep it indefinitely** | Three years of a key outside the company's inventory on an app with Write on the live site | Not recommended here; **chosen by the owner on 2026-11-02**, and recorded in *What expires, and when* as the decision rather than as an oversight |

Removal is an Entra action on the app registration, which this account cannot
perform — it is a request to Vitis, worded like the others under *What to ask
IT for*. Ask for the credential by its `keyId`
(`17d6dc07-057e-40af-96ca-35ade2647d97`) rather than by name, so the right one
goes and the federated credential stays.

**The decision was made on 2026-11-02 (the first lines of this section). If
it is reopened, the request above is the shape of the ticket.**

## The engine cannot reach the library (Phase 12 Part C)

The engine's Graph path is exercised by two scripts in `phb-co-engine`:
`tests/store_conformance.py --store graph` (every file operation, against a
scratch folder) and `tests/probe_site_grant.py` (can this identity open this
site and drive). Both print what they saw; neither writes outside a path
containing `scratch` or `conformance`.

### The job says `no managed identity token from IMDS`

**Symptom.** `probe_site_grant.py --graph-auth managed-identity` or
`federated` fails before any Graph call with *no managed identity token from
IMDS*, inside a Container Apps job that has the identity assigned.

**Cause.** Container Apps do not answer on the IMDS address. They expose the
identity through `IDENTITY_ENDPOINT` + `IDENTITY_HEADER` in the environment.
Before 2026-10-21 `co_graph_auth.py` knew only IMDS.

**Fix.** `co_graph_auth._identity_token` prefers the container app's endpoint
when both variables are present and falls back to IMDS. The job script prints
`### IDENTITY ENDPOINT PRESENT: yes` first; if that line is empty, the
identity is not attached to the job (`identity.userAssignedIdentities` in the
spec), which is a spec problem and not an auth one.

### The job says `Entra refused the assertion for app …`

**Symptom.** `--graph-auth federated` fails at the token endpoint; the message
carries the HTTP status and Entra's body with an `AADSTS` code.

**Cause.** The federated identity credential on `phb-co-engine` does not match
the assertion: wrong subject (it must be the identity's **object** id,
`282bcb43-…`, not its client id), wrong issuer, wrong audience, or the
credential was created minutes ago and has not replicated.

**Fix.** Read the code. `AADSTS70021` / `AADSTS700213`: no matching
credential — compare subject, issuer and audience on the app with the
identity's values. `AADSTS7000218`-class: the assertion did not reach Entra at
all. Wait and retry before changing anything if the credential is new.

### Every Graph request from the engine's identity is 403

**Symptom.** `probe_site_grant.py` reports `403` on the site, the drive and the
listing, and the token's `roles` line shows `Sites.Selected`.

**Cause.** `Sites.Selected` grants access to **no** site on its own. Admin
consent is done; the per-site grant (the second step) is missing. This is not
a consent problem, and asking for consent again changes nothing.

**Fix.** An admin grants the app on the one site:
`Grant-PnPAzureADAppSitePermission -AppId <client id> -DisplayName phb-co-engine -Site <site url> -Permissions Write`,
or `POST /sites/{siteId}/permissions`. Re-run the probe; it should read
`reachable as the application: the site grant is present`. If the `roles` line
is empty instead, consent itself is missing — the first step, Request 4.

### The conformance harness reads 401 from `sharepoint.com` on every content read

**Symptom.** `makedirs`, `size`, `listdir`, `create_exclusive` and every small
write pass; every `read_text` / `read_bytes`, `append`, `copy`, `move` and the
large write fail with `401` — from a `sharepoint.com` URL, not from
`graph.microsoft.com`. The first check,
`content transfer is pre-authenticated for this token`, fails and names this.

**Cause.** Graph serves file content by redirecting to SharePoint with a
pre-authenticated URL. For a token whose *client* SharePoint refuses — the
Azure CLI's (`az account get-access-token`) is one — that hop is a 401, and
the upload session URL is refused the same way. The store is not at fault.
(The item's `@microsoft.graph.downloadUrl` is present for such a token too;
ask for it as `$select=content.downloadUrl`, because naming the annotation in
`$select` returns nothing and until 2026-10-21 made the first check report
"no downloadUrl" for every token, the engine app's included.)

**Fix.** A token from a client SharePoint accepts: paste one from the Graph
Explorer's *Access token* tab into `CO_GRAPH_TOKEN`, or, once *Allow public
client flows* is on for `phb-co-engine`, a device-code sign-in through the
engine app. Nothing in the store needs changing for this.

### Every request is 400 and the URL contains `C%3A`

**Symptom.** The harness's `root` line reads `C:/Program Files/Git/...` when a
drive-relative path such as `/scratch` was given, and every request is `400`.

**Cause.** Git Bash on Windows rewrites an argument that starts with `/` into a
Windows path before Python sees it.

**Fix.** `MSYS_NO_PATHCONV=1` in front of the command, or run it from
PowerShell. (Until 2026-10-14 the `create_exclusive on a taken path` check
reported **ok** in this state, because it accepted any exception as the 409;
it now accepts only `FileExistsError`.)

### The engine says `refusing to run: … is inside 'CO Managment Process', the live tree`

**Symptom.** `run_workflow.py --store graph` exits before printing
`FileStore : graph`, with a message naming the live tree. Or any store call
raises `ForbiddenPath` with the same words mid-run.

**Cause.** The Phase 12 fence. `GraphFileStore` refuses `CO Managment
Process` as the first path segment at every call, whatever root it was given,
and refuses a `--sharepoint-root` inside it at construction — before a token
is fetched, so this is never an auth problem. The engine's identity holds
Write on the whole AI Sandbox site; this refusal is what keeps the container
off the live tree, not `--live-path`.

**Fix.** Point the run at the copy: `--sharepoint-root "/phb-co-engine
scratch/part-c-copy-<date>/runs/<id>/<tag>/CMP"` and a `--live-path` under
it (`docs/phase-12-part-c-plan.md` → *Where the copy lives*). There is no
override and none should be added. The one legitimate time this message means
the code must change is the Phase 14 cutover, when the refusal is removed
deliberately, in `co_filestore.py`, with its test.

### The engine says `… is outside this store's root`

**Symptom.** `refusing to run: --live-path … is outside this store's root`,
or `CO_REPORT_DIR … is outside`, or a `ForbiddenPath` with those words from
inside a run. From Git Bash the refused path may begin `C:/Program Files/Git/`.

**Cause.** The second half of the fence: the store addresses nothing outside
the `--sharepoint-root` it was built with, and in graph mode `--live-path` and
`CO_REPORT_DIR` are checked against it up front. The Git Bash form is the
shell rewriting a drive-relative path into a Windows one before Python sees
it (next entry).

**Fix.** Make `--live-path` and `CO_REPORT_DIR` paths under
`--sharepoint-root`; from Git Bash prefix the command with
`MSYS_NO_PATHCONV=1`. `tests/build_copy.py` and `tests/compare_stores.py`
derive every path from `--root` so they cannot hit this; the bare engine can.

### `build_copy.py` says `REFUSING: … is a flow-written or flow-trigger name`

**Symptom.** The copy builder stops before uploading anything, naming a file
in the fixture store.

**Cause.** The fixture store is supposed to carry every flow-written payload
renamed by role (`phb-co-engine-fixtures/README.md`), and an `inputs/` folder
should hold only an intake JSON, a workbook and attachments. A file named
`scrub_result.json`, `vendor_drafts.json`, `transfer_ready.json`,
`classification_result.json`, `bid_tracker_ready.json` or `draft_written.json`
in an inputs folder means the store was rebuilt without the guard, or
something was copied in by hand.

**Fix.** Do not rename the file to get past the check. Remove it from
`inputs/` (it is not a replay input) or rebuild the fixture store with the
capture script, then re-run. A sibling folder is outside every watched folder
anyway; the refusal exists so that a mistake in the fixture store can never
become a trigger-shaped file in the library.

### The comparison job says `pristine inputs do not match`, naming an `.xlsx`

*(The job `phbplat-prod-co-compare` and the copy it ran against were deleted
on 2026-10-28, after the fifth run met the bar. This symptom and the five
after it describe what each earlier run hit; before any of them can recur,
`docs/phase-12-part-c-verification.md` → *Re-running the comparison* is how
both are recreated.)*

**Symptom.** `compare_stores.py` prints `INPUT <name>.xlsx: bytes differ from
the fixture` or, before 2026-10-21, `pristine inputs do not match the
manifest: ['….xlsx']`, for most COs, never for a JSON, PNG or PDF.

**Cause.** SharePoint rewrites a workbook on upload. On the first Part C copy
it rewrote 7 of 8 — three grew by exactly 3,095 bytes, four changed with no
size change — so a byte check against the fixture store cannot pass and a
size check cannot see it. The inventory's §7c, on the inputs.

**Fix.** Nothing is wrong with the copy. If the manifest predates the
structural fields (`shape_sha256`, `parts` on each Office entry), refresh it:

```
MSYS_NO_PATHCONV=1 CO_GRAPH_TOKEN=<token> python tests/build_copy.py --manifest-only \
    --drive-id <drive id> --root "/phb-co-engine scratch/part-c-copy-<date>"
```

Do not re-upload the workbooks to "fix" the bytes: SharePoint stamps them
again on the way in. With a current manifest the line reads `input ….xlsx:
content identical, bytes rewritten by SharePoint (+3095 B; parts added […])`
and the CO proceeds. `CONTENT DIFFERS` is different: the cells, formats or
table ranges changed, which SharePoint does not do, and the file in the
library is not the fixture.

### The comparison job stops with `HTTP 400` creating a folder, and the folder exists

**Symptom.** Before 2026-10-21: `400 Client Error: Bad Request for url:
…/runs:/children` from `makedirs`, no body, and afterwards an empty folder
with that name created by `phb-co-engine`. Since then the same event reads
`[graph] WARNING: '…' exists after an error response; continuing. create
folder '…': HTTP 400 <code> '<message>' request-id=…`, and the run goes on.

**Cause.** Unknown on the first occurrence, because the body was dropped. It
is not the root jail (the same sequence succeeds from a developer token,
traced), not the folder name, and not reproducible from a workstation. The
store now keeps Graph's code, message and request id on every error, and
`makedirs` decides by looking the folder up again rather than by the status.

**Fix.** Read the warning's code and request id from the log. If it recurs,
that pair is what to take to Microsoft, and the question to settle before
Phase 14 is whether the same `POST …:/children` the engine issues for every
attempt folder can answer 400 after succeeding. For a run that needs every
request visible, set `CO_GRAPH_TRACE=1` on the job; it prints method, status
and drive-relative path to stderr for each request and the body of each
error, never a download URL.

### The comparison job reads `graph rc=1 1.0s` on every CO, and the Graph tree is empty

**Symptom.** Every CO's block shows the local engine succeeding in a couple
of seconds and the Graph engine exiting 1 in about one second; the diff then
lists the engine's outputs as *only in local* and the untouched inputs as
*only in graph*.

**Cause.** The Graph engine refused to start. An exit in one second is the
engine's own up-front check, not a Graph call: in graph mode it requires
`--drive-id`, `--live-path`, `--sharepoint-root` and `CO_REPORT_DIR`, and
refuses a live path or report directory outside the root. On 2026-10-21 the
comparison itself put the report directory beside `CMP` with the root set to
`CMP`. Before that day the instrument printed only the exit code for an exit
of 1, because the Part B differential treats 1 as "ran, with failures".

**Fix.** Since 2026-10-21 the block prints the engine's stderr for any
non-zero exit and records the CO as *graph engine rc=N*; read the quoted
`refusing to run:` line, which names the argument and the root. If it is the
instrument's layout, `compare_stores.layout()` is the one place it is
decided and `tests/test_compare_layout.py` holds it inside the jail. If it is
a hand-run engine, put `--live-path` and `CO_REPORT_DIR` under
`--sharepoint-root`. A one-second exit is never a store finding.

If the symptom appears on a run **after** 2026-10-21 and the block still
shows a bare `rc=1` with no quoted stderr, the job is running an old image:
`az containerapp job show … --query properties.template.containers[0].image`
names the tag, and on 2026-10-28 it still named `part-c-compare-2` a week
after `-3` was built. A tag changed in the filled spec on disk changes
nothing in Azure until `az containerapp job update --image …` is run; check
the tag with `job show` before every `job start`.

### The comparison job's log is out of order, or a CO's lines are missing

**Symptom.** `az containerapp job logs show` returns the run with lines
shuffled: one CO's *only in local* list appears under the next CO's heading,
`SUMMARY` lines sit between two COs, a block's `graph rc=…` line comes
before its `tree built by copy` line. Saved to a file from PowerShell with
`>`, the file is also UTF-16.

**Cause.** Log Analytics orders the lines by ingestion time, not by the
order the container wrote them, and lines written within the same second
come back in any order. Nothing is missing; it is unreadable. The UTF-16 is
PowerShell's `>` redirect.

**Fix.** Read the instrument's own record, not the job log. Since
2026-10-28 `compare_stores.py` writes `compare-transcript.txt` under the
run's folder in the copy root (`/phb-co-engine scratch/part-c-copy-<date>/
runs/<id>/`), stdout and stderr in the order written, rewritten after every
CO; and `_logs/<tag>-local.log` and `_logs/<tag>-graph.log` beside it, each
engine's whole output. Open them in SharePoint. When saving the job log from
PowerShell, pipe through `Out-File -Encoding utf8` rather than `>`. If the
transcript is absent, the instrument said why on the log - `(could not keep
…)` - and the run's verdict is unaffected.

### The Graph engine fails with `FileNotFoundError` on a path that exists in SharePoint

**Symptom.** In graph mode the engine gets past the jail and the token, then
a CO fails with `FileNotFoundError` (or `NotADirectoryError`, `PermissionError`)
naming a drive-relative path - `…/1 - New Requests/<CO>/intake_….json` - that
is plainly there in the library. The same CO runs clean in local mode. On the
third comparison run (2026-10-28) it was every CO, at
`_find_intake_json`, `sorted(cands, key=os.path.getmtime)`.

**Cause.** A call reached the operating system instead of the store. In
local mode the store's disk and the OS's disk are the same, so the line is
invisible; in graph mode the path exists only in SharePoint and the OS says
not found. Part B routed the engine's I/O through `FS` and its guard test
scanned *calls*; a function passed as a key, a callback, or stored under
another name is a *reference* and was not seen, and aliases
(`import glob as _glob`) were never resolved.

**Fix.** Route the call through `FS` - every operation has a store method
(`FS.mtime` for `getmtime`, `FS.exists`, `FS.listdir`, `FS.read_bytes`, …).
Then run both halves of the guard from the `phb-co-engine` checkout:

```
python tests/test_filestore_interface.py      # static: every reference, aliases resolved
python tests/test_no_fs_bypass_runtime.py     # runtime: the fixture COs under the trap
```

The static test names the file, line, function and resolved name of anything
new, and fails on a stale allow-list entry too; the runtime test prints one
line per CO and, on a bypass, the `FS BYPASS: <call>(<path>) from
<file>:<line> in <function>()` lines from the trap log. A new, deliberately
non-store access (there are five, all in `ALLOWED_RAW_REFERENCES` with a
reason) is added there, with its reason, and nowhere else. To find such a
call in a run that has already failed, read the traceback's last engine
frame: if it is in `run_workflow.py` or `co_state.py` rather than
`co_filestore.py`, it is a bypass.

### A comparison CO DIFFERS on the state file's `date_received`, the two trackers and the run report

**Symptom.** `compare_stores.py` reports a CO NOT EQUIVALENT with
`unlisted time field: state/<CO>__<hash>.json [date_received]` and
`content differs` on `.Tracking_lastgood.xlsx`, `CO Status Tracker.xlsx`
and the run report - sometimes also the attempt folder's Review workbook,
`Review.docx` and `scrub_result.json` (`auto_fixes_applied`). The CO has
more than one `intake_*.json`. Since 2026-10-28 the block also prints
`intake    local picked X, graph picked Y  <- NOT THE SAME INTAKE` and the
SUMMARY carries `intake choice differs`.

**Cause.** The two halves built the CO from different intake files. The
engine takes the newest intake by the store's mtime; a tie on the second
falls to directory order, which the two stores do not share, and the
fourth run's local tree carried fresh back-to-back mtimes that tied on the
job's kernel. Every differing field comes from the intake JSON - subject,
date received, ACC link, submitter note. It is not a store disagreement.

**Fix.** Nothing in the stores. Read the `intakes` line above the engine
runs: since 2026-10-28 the local tree carries the Graph copy's mtimes, so
the line should show two distinct seconds and both halves the same pick.
`TIED TO THE SECOND` means the copy itself landed both intakes on one
second - re-run the CO with `--only "<CO>"` after a minute, or accept that
the engine's rule is nondeterministic for ties and decide the
*Before cutover: the intake-selection rule* item in
`docs/phase-12-part-c-plan.md`. Do not add `date_received` to the differ's
time-field list to quiet the report: here it is a real difference.

## Deploy order

`infra/README.md` has the canonical list. The part worth repeating here is why it is not
one command: **the container app needs its own URL before Auth.js can build a callback**,
so `authUrl` is empty on the first pass and set on a second deployment. A first pass with
`authUrl` already guessed will produce a sign-in loop that looks like an SSO
misconfiguration.

## Verify the deployment before migrating

In this order. Step 2 is the one with a closing window.

**1. The database is not going to stop accepting writes.** The container app scales to
zero by design; the database must not, because the BAS collector's source data is gone
from the JACE after about 42 hours.

```bash
az postgres flexible-server show \
  --resource-group <resource-group> --name <server> \
  --query "{state:state, tier:sku.tier, autoGrow:storage.autoGrow, sizeGb:storage.storageSizeGb}"
```

`state` must be `Ready`. **There is no auto-stop to disable** — PostgreSQL Flexible
Server has no auto-stop, auto-pause or auto-shutdown property, and no such flag on
`az postgres flexible-server create`. Only a manual
`az postgres flexible-server stop` exists, which a person has to run and which
auto-restarts after seven days. (Auto-pause is an Azure SQL serverless feature. It does
not apply here — do not go looking for it again.)

`autoGrow` is the real exposure. A full disk makes the server refuse writes, which for
the collector is the same outcome as a stopped server, and recovery needs a person to
notice and resize. **Azure defaults it to `Disabled`; this deployment sets it to
`Enabled`**, so `autoGrow` above must read `Enabled` — if it reads `Disabled`, the
parameter did not reach the server and free space is now something a person has to
watch. The reasoning is in the note above the resource in `infra/main.bicep`: growing a
disk costs money that can be recovered, and readings that roll off the JACE cannot be.

Confirm no cost automation can stop it:

```bash
az consumption budget list --query "[].{name:name, amount:amount, notifications:notifications}"
```

The budget must have **notification contacts only**. A budget with an action group
attached can trigger automation, and this server is not something a spending threshold
may switch off. **Who gets the budget email:** `budgetContactEmails` in the gitignored
`infra/main.parameters.json` - since 2026-11-02 Mahi Sheth (`msheth@phb1899.com`,
then the owner) and Jim Schwarz (`jschwarz@phb1899.com`);
The platform owner is now also Karthik Rachamolla: put `krachamolla@phb1899.com` in the
list and redeploy the template, or the budget
email keeps going to someone who no longer owns the platform. The list reaches Azure only through a template
deployment, so a change here is not live until the next one, and `az consumption budget
list` above is how to read what is live. These are two people's addresses, not a group:
when either leaves, replace the address in the parameters file and redeploy, or the
forecast and the 100 % notices go to a mailbox nobody reads.

**2. The collation, by actual values.** This is the step with a deadline: the cheap fix
is to drop and recreate the database, and it is available only until migrations run.

```bash
DATABASE_URL="postgresql://...?sslmode=require" npm run db:verify:prod
```

`scripts/verify-prod-database.ts` is read-only and asserts on **behaviour, not on the
collation name**: it asks the database to sort `Administrative` and `AI` and checks which
comes first. Reading back `en_US.utf8` proves the name was accepted, not that comparison
behaves the way five `ORDER BY name ASC` clauses need — the ICU and libc providers
disagree, and a locale-aware *name* with bytewise *behaviour* is exactly the failure this
catches. The full explanation is under *Deployment: check this when the Azure database is
created* below.

**3. `BOOTSTRAP_ADMIN_EMAIL` holds every intended admin, before the seed runs.** If it is
wrong when the seed runs, production comes up with zero admins and there is **no UI path
to fix it** — see *Zero admins after seeding*.

```bash
az containerapp show --name <app> --resource-group <resource-group> \
  --query "properties.template.containers[0].env[?name=='BOOTSTRAP_ADMIN_EMAIL'].value" -o tsv
```

Read the addresses one at a time against the intended list. A missing address is a
lockout; a typo is a lockout that looks like a working deployment until somebody tries to
sign in.

**4. The send gate is open, deliberately.** `PHB_ALLOW_SEND` must be exactly `true`
in production. It was `false` from the first deployment until **2026-10-14**, when
the platform owner opened it: a supervised test send had been verified on
**2026-09-29** — a `ZZTEST` draft sent from the platform to the operator's own
address, which arrived and appeared in `changeorder@` Sent Items. The gate was set
on the running app with `az containerapp update --set-env-vars` (revision
`0000062`) and the template default was changed to `true` in the same change, so a
later template deployment does not close it again. `tests/deploy-guards.test.ts`
asserts the template; this asserts the running app.

Prohibition 1 is unchanged. The gate decides whether a human's deliberate send is
allowed; nothing sends on its own, and one human still sends one draft they have
read. What changed is that the deployed platform is now a real sending client for
`changeorder@phb1899.com`, exactly as Outlook is.

```bash
az containerapp show --name <app> --resource-group <resource-group> \
  --query "properties.template.containers[0].env[?name=='PHB_ALLOW_SEND'].value" -o tsv
```

If this reads `false` after 2026-10-14, somebody closed it by hand or deployed a
template from before that date; the deploy workflow cannot do it, because
`az containerapp update --image` keeps every env var. Production returns
`mail_send_disabled` on every send until it is `true` again — see *Nothing sends,
and that is correct*.

**To close the gate in an emergency** (one command, takes effect on the next
revision, about a minute):

```bash
az containerapp update --name <app> --resource-group <resource-group> \
  --set-env-vars PHB_ALLOW_SEND=false --output none
```

Then change the value in `infra/main.bicep` and the expectation in
`tests/deploy-guards.test.ts` through a pull request, or the next template
deployment reopens it. Never `--replace-env-vars`: that drops every other
variable, the three Key Vault references included.

**Development is unchanged.** `.env.local` keeps `PHB_ALLOW_SEND=false`; the
reasons under *Nothing sends, and that is correct* and in the variable table above
still apply to every machine that is not the container app.

Also confirm `GRAPH_CLIENT_SECRET` is absent entirely, not empty:

```bash
az containerapp show --name <app> --resource-group <resource-group> \
  --query "properties.template.containers[0].env[].name" -o tsv | grep GRAPH
```

`GRAPH_CLIENT_SECRET` must not appear. The credential factory refuses to start if it is
set with `NODE_ENV=production`, so a deployment that has it fails closed — but it fails
at boot, which is a worse way to learn this than a one-line check.

## The Postgres server fails with `Version should be in: []`

**Symptom.** The deployment fails on
`Microsoft.DBforPostgreSQL/flexibleServers` with:

```
ParameterOutOfRange: The value of the 'Version' should be in: []
```

Every other resource in the template succeeds, so the resource group ends up
about a third built.

**The empty list is the whole message.** This is not a version problem and
changing `postgresVersion` will not fix it. An empty set of valid versions means
the region offers *no* versions to this subscription — the service is not
available to provision there at all:

```bash
az postgres flexible-server list-skus -l <region> --subscription <id> \
  --query "[0].{reason:reason, versions:supportedServerVersions}"
```

A restricted region answers:

> Provisioning is restricted in this region. Please choose a different region.
> For exceptions to this rule please open a support request with Issue type of
> 'Service and subscription limits'.

**Cause.** A per-subscription regional offer restriction, not a capacity blip
and not something a retry clears. It is common on CSP (partner-managed)
subscriptions — check with:

```bash
az rest --method get \
  --url "https://management.azure.com/subscriptions/<id>?api-version=2022-12-01" \
  --query "subscriptionPolicies.quotaId"
```

A `CSP_*` quota id means the partner — Vitis, here — is who files the exception.

**Observed 2026-09-09.** `eastus` was restricted for this subscription and
**every** other region tried was not: `eastus2`, `centralus`, `southcentralus`,
`northcentralus`, `westus2`, `westus3` and `canadacentral` all offered versions
11 through 18. Do not assume the restriction is widespread — enumerate before
concluding anything:

```bash
for r in eastus2 centralus southcentralus westus2; do
  echo -n "$r: "
  az postgres flexible-server list-skus -l $r --subscription <id> \
    --query "[0].supportedServerVersions[].name" -o tsv | tr '\n' ',' ; echo
done
```

**Fix.** Change `location` in `infra/main.parameters.json` and redeploy. It is
one parameter and every resource reads it, so the whole deployment moves
together — which is what you want, because a database in a different region
from the app pays cross-region latency on every query.

Moving region means deleting what was already created. See the next entry
before you do: **the key vault is the one that bites.**

---

## A key vault name cannot be reused, and `list-deleted` will lie to you

**Symptom.** After deleting a key vault and redeploying, vault creation fails
with `VaultAlreadyExists` — or `az keyvault purge` fails with:

```
AuthorizationFailed: ... does not have authorization to perform action
'Microsoft.KeyVault/locations/deletedVaults/read'
```

**Cause.** `infra/main.bicep` enables soft delete with 90-day retention, so a
deleted vault keeps its globally-unique name until it is purged. Purge is a
**subscription-scope** operation — a deleted vault lives at
`/subscriptions/<id>/providers/Microsoft.KeyVault/locations/<region>/deletedVaults/<name>`,
which is not under `/resourceGroups/`. `Contributor` and `User Access
Administrator` on the *resource group* therefore cannot purge, however complete
they look.

**`az keyvault list-deleted` returns `[]` when you lack that permission rather
than erroring.** An empty list reads exactly like "nothing is soft-deleted" and
is the wrong conclusion. **Do not use it to decide a name is free.** Use
name-availability instead, which is a different permission and answers
truthfully:

```bash
az rest --method post \
  --url "https://management.azure.com/subscriptions/<id>/providers/Microsoft.KeyVault/checkNameAvailability?api-version=2023-07-01" \
  --headers "Content-Type=application/json" \
  --body '{"name":"<vault-name>","type":"Microsoft.KeyVault/vaults"}'
```

`"nameAvailable": false` with `"reason": "AlreadyExists"` and a message about a
recoverable state is a held name, not a coincidence of global uniqueness.

**Fix — one of two, and neither is renaming the vault.** A name carrying a
`-2` suffix outlives the 90 days that caused it and becomes permanent confusion
about which vault is real.

- **Somebody with subscription scope runs the purge.** Least privilege, nothing
  standing:

  ```bash
  az keyvault purge -n <vault-name> --location <ORIGINAL region> --subscription <id>
  ```

  `--location` is the region the vault was **deleted from**, not the one being
  deployed to. A vault deleted from `eastus` is purged from `eastus` even when
  the redeployment targets `eastus2`.

- **Or grant `Key Vault Purge Operator` at subscription scope.** It is the only
  built-in role carrying `Microsoft.KeyVault/locations/deletedVaults/purge/action`
  — Key Vault Administrator, Secrets Officer and Reader all grant
  `deletedVaults/read` and stop short of purge. It cannot be scoped to the
  resource group, because the thing it acts on is not in one.

**Avoiding it next time.** Purge protection is deliberately *not* enabled in
`infra/main.bicep` precisely so a first deployment can be iterated on; if it had
been on, the name would be unusable for 90 days with no purge available to
anyone. Leave it off until the deployment has settled, then turn it on.

---

## GitHub Actions variables

The Deploy workflow skips itself — a grey check, not a red one — whenever any of the
first three is empty. All seven have been set since 2026-09-16, so a merge to `main`
deploys, and a grey check today means one has been cleared. Settings → Secrets and
variables → Actions → **Variables**:

| Variable | Where it comes from |
|---|---|
| `AZURE_CLIENT_ID` | The **deploy** app registration's client ID, federated to this repo. Not the SSO or Graph one |
| `AZURE_TENANT_ID` | `az account show --query tenantId` |
| `AZURE_SUBSCRIPTION_ID` | `az account show --query id` |
| `AZURE_RESOURCE_GROUP` | Chosen when the group was created |
| `AZURE_CONTAINER_APP` | `containerAppName` output |
| `AZURE_REGISTRY` | `registryName` output |
| `AZURE_POSTGRES_SERVER` | `postgresServerName` output |

One **secret**, not a variable: `PRODUCTION_DATABASE_URL`, used only by
`prisma migrate deploy`. Everything else the app reads comes from Key Vault at runtime.

These are identifiers, not credentials, and they are variables rather than secrets
because the `secrets` context cannot be read in a job-level `if`. That is why the job can
skip itself cleanly instead of failing.

---

## A deploy fails

**Symptom.** The Deploy workflow is red, or it is green and the site still serves the
old build.

**First: which step?** The workflow is ordered so the step name is the diagnosis.

| Step that failed | Cause | Fix |
|---|---|---|
| *Sign in to Azure* | The OIDC federated credential is missing, or its subject is not the one GitHub sent. | **Read the subject off the failing run, do not reason about it.** The step prints `subject claim - …` before the exchange; it must equal the credential's subject exactly, prefix included. It is currently `repo:peckhannafordbriggs@74662004/phb-platform@1334314549:environment:production` — this repository has immutable subject claims on, so it is **not** the plain `repo:<owner>/<repo>:…` form the Azure portal's GitHub Actions wizard builds, and **not** `:ref:refs/heads/main`, which is what a Branch credential would give. Both fail as `AADSTS70021` with no hint which half is wrong; see *What to ask IT for* → Request 3a. The credential is not a secret and does not expire — if the subject matches, confirm `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID` in repository *variables*. |
| *Build and push the image* | `az acr build` failed. Usually the Dockerfile, occasionally registry quota on Basic. | Reproduce locally: `docker build -t phb-platform:test .` |
| *Build and push the image*, and the log ends in `next/font` `loader.js`: `Cannot read properties of null (reading '1')` | Until 2026-10-30 the build fetched Archivo, Figtree and JetBrains Mono from Google at build time through `next/font/google`, and Google answered with something the loader could not parse. **This cannot recur on a build from `main` after that date**: the three families are files in `app/fonts/`, loaded with `next/font/local`, and `tests/design-tokens.test.ts` fails the build if `next/font/google` is imported anywhere under `app/`. If you see it, the branch being built predates the change - rebase it. | Nothing to retry. Merge or rebase onto a `main` that carries `app/fonts/`. `app/fonts/README.md` says where each file came from and how to refresh one. |
| *Open the database firewall* | The identity lacks rights on the server, or `AZURE_POSTGRES_SERVER` is wrong. | The deploy identity needs Contributor on the resource group. |
| *Apply migrations* | See *A migration fails on deploy* below. |  |
| *Deploy the new image* | The revision was rejected. | `az containerapp revision list -n <app> -g <rg> -o table`, then `az containerapp logs show -n <app> -g <rg>`. |
| *Verify the deployment responds* | The revision deployed but never returned 200 from `/api/health`. | The container started and died, or never started. See the next section. |

**The deploy job is skipped entirely.** It is gated on `AZURE_CLIENT_ID`,
`AZURE_TENANT_ID` and `AZURE_SUBSCRIPTION_ID` all being non-empty, and skips as a grey
check rather than a red one when any is not. That was the intended state until
2026-09-16, when the last of them was set. It is not the intended state now: a skipped
deploy means a variable has been cleared or renamed. Check Settings → Secrets and
variables → Actions → *Variables*; `gh variable list` shows when each last changed.

**Green but serving the old build.** Container Apps kept the previous revision because
the new one never became healthy. `az containerapp revision list` shows both. The
verify step should have caught this — if it did not, the probe answered 200 from the
old revision while the new one was still failing.

---

## The custom domain answers with a certificate warning, or does not answer at all

**Context.** `platform.phb1899.com` is a custom hostname on the container app,
attached by `infra/main.bicep` (2026-10-21) beside the app's own
`azurecontainerapps.io` address with a free managed certificate on the
environment. The app's own address is unaffected by anything in this section
and is the fallback while the custom one is being fixed. `infra/README.md` →
*Custom domain* is the design; this is what goes wrong.

**Symptom: the browser warns that the certificate is for the wrong site, or
`curl` reports a name mismatch.** The hostname is on the app but not bound to
its certificate. Read it:

```bash
az containerapp show -n <app> -g <resource-group> \
  --query "properties.configuration.ingress.customDomains"
```

`bindingType: Disabled` is the cause. It is the state the first deployment pass
leaves deliberately (`customDomainBound=false` adds the hostname and issues the
certificate, and binds nothing), so either the second pass was never run or a
later deployment passed `customDomainBound=false` again. The fix is the routine
template deployment with the running image and **no** `customDomainBound` -
the default is true and binds it. Nothing about this is in the deploy workflow:
`az containerapp update --image` keeps the ingress as it finds it, so CI can
neither bind nor unbind.

**Symptom: the hostname does not resolve, or resolves to something else.** The
CNAME is gone or changed. It must point at the app's own FQDN
(`properties.configuration.ingress.fqdn`), and the TXT record
`asuid.<hostname>` must still hold `properties.customDomainVerificationId`;
`nslookup -type=CNAME` and `nslookup -type=TXT` show both. DNS is owned outside
this repository and outside Azure.

**Symptom: the template deployment fails on the `managedCertificates`
resource.** Azure could not validate the domain. In order: the CNAME or the TXT
record is missing or has not propagated yet (wait, re-check with `nslookup`
against a public resolver, retry); or the hostname is not on the app at all,
because the certificate is only issued for a hostname an app in the environment
carries - that is the first pass, `customDomainBound=false`, and it has to
complete before the routine command can bind. A certificate that failed to
issue leaves nothing behind; re-run the pass that failed.

**Symptom: `https://platform.phb1899.com` loads with a valid certificate, and
sign-in from it bounces or lands on the old address.** This was the expected
state between 2026-10-21 and 2026-10-22, and both steps are now done: Vitis
added the second redirect URI (*What to ask IT for* → Request 5), then
`authUrl` in `infra/main.parameters.json` was changed to
`https://platform.phb1899.com` and deployed, and sign-in at the new address was
verified to stay there. If it comes back, `AUTH_URL` on the running revision has
reverted - a template deployment from a parameters file that still carries the
old `authUrl` does exactly that; read it with the `az containerapp show` query
under *Verify the deployment*, and redeploy from a parameters file that carries
the new value. Sign-in started at the **old** address now finishes on the new
one, since `AUTH_URL` is one value; that is intended. If sign-in is broken at
**both** addresses, Entra refuses the callback: confirm the registration still
carries the redirect URI for whatever `AUTH_URL` says, and do not change
`authUrl` to a hostname the registration does not carry.

**Removing the domain** is `customDomainName` set to empty and a routine
deployment: the hostname leaves the ingress and the certificate resource is no
longer deployed (it stays on the environment until deleted by hand; it costs
nothing). The app's own address never changed.

## A template deployment fails with `ContainerAppInvalidName`

**Symptom.** `az deployment group create` ends `DeploymentFailed`, and the
one failed operation is a `Microsoft.App/jobs` (or `containerApps`) *Create*
with

```
ContainerAppInvalidName: Invalid ContainerAppsJob name '<name> (trimmed)'. A name must
consist of lower case alphanumeric characters or '-', start with an alphabetic
character, and end with an alphanumeric character and cannot have '--'. The length
must be between 2 and 32 characters inclusive.
```

Azure prints the name cut to 32 characters with ` (trimmed)` after it, which
is the clue: the name was too long, not malformed.

**Cause.** Every app and job name in `infra/main.bicep` is
`${baseName}-<suffix>`, and `baseName` is `<namePrefix>-<environmentName>` -
**13 characters in production**, so a suffix may be at most **19**.
`-bas-reports-scheduler` is 22, and `<baseName>-bas-reports-scheduler` came
to 34. `az bicep build`, `lint` and `what-if` all pass such a name: the
length is only checked by the resource provider, at creation, after
everything before it in the deployment has already gone through.

**Fix.** Shorten the **suffix** in the template, never the prefix (every
other resource is named from it), update the commands in this runbook that
name the job, and redeploy. Nothing needs deleting first: the deployment
runs in incremental mode, so every resource that succeeded is in its final
state and the redeploy only creates what failed; a resource whose name
changes between attempts would be a different matter (the old one would be
left behind, to be deleted by hand), which is why a job that exists keeps
its name. `tests/deploy-guards.test.ts` → *every Container App and Container
Apps Job name fits Azure's naming rule with the production baseName* now
computes each generated name with the production values and holds it to the
rule, so the next one fails in the test run and not in Azure.

**The record, 2026-11-11.** Deployment `bas-reports-enable` at 18:46 UTC,
the first with `enableBasReports` on, failed on
`<baseName>-bas-reports-scheduler` (34) after these had succeeded: the web
app (revision `0000116` - the FP secret kept, the three Needs Review
variables blank, the probes back on `/api/health`, i.e. the reconciliation
above), the PostgreSQL server (`backupRetentionDays` 7 → 35, the value the
parameters file carried), and **`<baseName>-bas-reports-worker`, created**
(31 characters) on `bas-reports:9e4adb5…`. The Cost Intelligence worker,
the environment, the certificate, the budget and the two role assignments
reported no change. The scheduler is `${baseName}-bas-reports-sched` (30)
from the same day; the worker keeps its name because it exists. The image
is unaffected: a job name is not baked into it (the Dockerfile copies the
scripts and the job's `command` names the one to run), so the redeploy
passes the same `basReportsImage`.

| Resource | Production name | Length |
|---|---|---|
| web app | `<baseName>-app` | 16 |
| Cost Intelligence worker | `<baseName>-cip-worker` | 23 |
| Reports scheduler | `<baseName>-bas-reports-sched` | 30 |
| Reports worker | `<baseName>-bas-reports-worker` | 31 |
| database backup | `<baseName>-db-backup` | 22 |
| shadow feed / collect / classify | `<baseName>-co-shadow-feed` / `-co-shadow-collect` / `-co-classify` | 27 / 30 / 24 |

---

## A template deployment fails activation, and the console log says `Listening on :80...`

**Symptom.** `az deployment group create` with `infra/main.bicep` reports the
deployment failed on the container app, or succeeds and the new revision sits at
`ActivationFailed` while the site keeps serving the previous one. The system log
shows the readiness probe getting *connection refused* on `:3000`; the console log
shows the container starting cleanly and printing `Listening on :80...`. Every port
setting on the revision - ingress `targetPort`, both probes - reads 3000 and is
correct. The workflow's revisions, built from the same template, were all healthy.

**Cause.** The revision is not running the platform. It is running
`mcr.microsoft.com/k8se/quickstart:latest`, the public placeholder from the first
deployment: a hello-world that listens on `:80` and prints that line (Next prints
`Ready in …`, never `Listening on`). `containerImage` defaulted to the placeholder,
`main.parameters.json` never set it, and a template deployment replaces the whole
container app - image included - so every routine template redeploy after the first
real CI deploy put the placeholder back. It had not happened before because no
template deployment had been run since CI first pushed a real image; on 2026-10-13
one was, to turn the two Key Vault flags on, and produced revision `0000053`.
Confirm with:

```bash
az containerapp revision show -n <app> -g <rg> --revision <app>--<nnnn> \
  --query "{image:properties.template.containers[0].image, state:properties.runningState}"
```

The placeholder is the image; `phbplatprod….azurecr.io/phb-platform:<sha>` is what a
healthy revision reads.

**Why the two paths disagree.** Each writes half of the container app. The deploy
workflow runs `az containerapp update --image`: it sets the image and keeps env vars,
probes, scale and secrets from the running revision. A template deployment sets all of
those from `main.bicep` and the image from its parameter. Neither path alone produces
a revision that is both current and complete unless the template is told the running
image - which is now the rule: **`containerImage` has no default and is required**,
read from the app before every deployment. The command is under *Deploy* in
`infra/README.md`; a deployment that forgets it fails at parameter validation before
anything is created, and `tests/deploy-guards.test.ts` → *the two deploy paths cannot
diverge on the image or the port* fails the build if a default comes back, if the
Dockerfile's `PORT` and `EXPOSE` stop matching `containerPort`, if the template grows a
`PORT` env entry, or if the workflow starts setting anything besides `--image`.

**Fix, now.** Any of these produces a healthy revision from the failed one's
configuration, new Key Vault references and all:

- Merge to `main`. The workflow's `az containerapp update --image` starts from the
  app's current template (the failed revision's, with the new secrets and probes) and
  swaps in a real image. This is the normal path and needs nothing by hand.
- Or run that update yourself with the last healthy revision's image, read with the
  `revision show` query above against the healthy revision's name.
- Or redeploy the template with `containerImage` set to that image.

The failed revision can be left: with `latestRevision: true` traffic stays on the last
ready revision, and `az containerapp revision deactivate` tidies it once a healthy
one exists.

**What else the 2026-10-13 comparison found**, revision `0000052` (workflow) against
`0000053` (template), so a repeat does not report it as new:

- The only env difference was the three new entries the template was deployed to
  add: `ANTHROPIC_API_KEY`, `BAS_CREDENTIAL_KEY` (both `secretRef`) and
  `BAS_CREDENTIAL_KEY_VERSION`. No hand-set variable existed on `0000052` for the
  template to wipe. `BAS_ASK_DATABASE_URL` was on neither, as documented.
- **The readiness-probe tuning of 2026-09-30 had never reached production.**
  `0000052` carried `initialDelaySeconds: 5` / `periodSeconds: 10`; the template has
  said 1 / 2 since 30 September. The workflow preserves the running revision's probes,
  so a probe, env or scale change in `main.bicep` reaches production only through a
  template deployment. `0000053` was the first revision with the tuned values.
- CPU, memory, scale bounds and the liveness probe matched.

---

## A template deployment rotated the database administrator password

**Symptom.** After an `az deployment group create` with `infra/main.bicep`, the
next revision - or the running one after a restart - fails every database page with
`P1000: Authentication failed`, while `/api/health` still answers 200. Or the
deployment was run for some unrelated reason (a Key Vault flag, a probe change)
and the server's administrator password no longer matches what anyone holds.
`az postgres flexible-server show` cannot tell you - the password is write-only -
but the deployment's history shows the server resource as *Modify*, and Key Vault
shows a new `DATABASE-URL` version stamped at the deployment's time.

**Cause.** Until 2026-10-21, `postgresAdminPassword` and `authSecret` were required
on every template deployment, and whatever was typed was SET - `az` prompts for a
required secure parameter you leave off the command line, the prompt echoes
nothing, and a server PUT that carries `administratorLoginPassword` rotates the
password to that value. On 2026-10-13 a value mistyped at the prompt rotated the
production administrator password that way. The template then wrote the mistyped
value into `DATABASE-URL` as well, so the app kept working from the new secret
once a revision re-read it; the value nobody could reproduce was the server's
password itself, and every other holder of the old one (psql from a laptop, the
Cloud Shell route in *The Analyze database URL, the same way*) was locked out.

**Fix, now.** Rotate deliberately to a value you hold, in one deployment, with
the running image:

```bash
read -s PGPASSWORD   # the new password; nothing is echoed
az deployment group create ... \
  --parameters containerImage="$IMAGE" \
  --parameters postgresAdminPassword="$PGPASSWORD"
```

That sets the server's password and writes a matching `DATABASE-URL` version in
the same deployment, which is the one way the two cannot drift. Then
`az containerapp revision restart` so the app re-reads the secret. Leave
`authSecret` off: rotating it signs every session out, and nothing about this
symptom calls for that.

**What changed so it stops happening.** Both secure parameters now default to
empty, and empty means *leave the existing value untouched*: the server keeps its
password, `DATABASE-URL` keeps its version, `AUTH-SECRET` keeps its version. The
decision is made once per parameter (`setPostgresAdminPassword`, `setAuthSecret`,
from `trim()` so a stray space is not a password), the password property is left
out of the server request rather than sent empty, and the two secret resources are
conditional rather than written blank. A routine deployment therefore passes
neither; the two cases that pass one are the **first** deployment (a server cannot
be created without a password, and the container app's references must resolve)
and a deliberate rotation. `infra/README.md` → *Deploy* has both commands;
`tests/deploy-guards.test.ts` → *the two secure parameters are optional, and
omitted means unchanged* pins the omitted and the supplied behaviour, in the
source and in the compiled ARM.

**What to check in what-if.** With both omitted, what-if shows neither vault
secret and no change to the server. A `DATABASE-URL` or `AUTH-SECRET` line reading
*Modify* means a value was passed; stop unless a rotation was the intent.

**On the first deployment, omitting them fails loudly, not quietly.** The server
provider refuses to create a flexible server without `administratorLoginPassword`,
and the container app's Key Vault references fail the revision when the secret is
not there. Neither can create anything half-configured. *(Expected from the
resource providers' documented create requirements; not re-run against a fresh
resource group since the change.)*

---

## A template what-if shows the container app losing a secret, gaining blank variables, or changing its probes

**Symptom.** `az deployment group what-if` lists `Microsoft.App/containerApps/<app>`
as *Modify*, and inside it one or more of: a `properties.configuration.secrets`
entry as *Delete*; an env entry whose `secretRef` goes to `null`; env entries
created with no value; `tcpSocket` probes replaced by `httpGet` on
`/api/health`; `properties.template.scale.minReplicas` going from `1` to
`0`, or a scale rule (`http-scaler`) as *Delete*. Nothing in the template was
changed for the drift to appear.

**Cause.** The container app has two writers and only one of them is the
record. `deploy.yml` runs `az containerapp update --image`, which swaps the
image and keeps everything else from the running revision. A person in the
portal - or `az containerapp secret set`, `az containerapp update
--set-env-vars` - changes the running revision too, and nothing in the
repository learns of it. A template deployment then writes the whole app from
`infra/main.bicep` and the parameters file, and what the file does not say,
the deployment removes. **A by-hand change to the live app is drift from the
minute it is made, until the parameters file says the same thing.** The
what-if is the only place the two are compared, and it compares them on the
morning somebody is about to deploy.

**Fix.** Read the live app and settle each difference in the parameters file
or the template, never by hand on the app again:

```bash
az containerapp show -n <app> -g <resource-group> \
  --query "{secrets: properties.configuration.secrets[].name, env: properties.template.containers[0].env[].{n:name, s:secretRef, v:value}, probes: properties.template.containers[0].probes[].{t:type, http:httpGet.path, tcp:tcpSocket.port}}" -o yaml
```

- A **secret the live app carries and the what-if deletes** is one of the
  hand-set Key Vault references (`ANTHROPIC-API-KEY`, `CO-ANTHROPIC-API-KEY`,
  `FP-ANTHROPIC-API-KEY`, `BAS-CREDENTIAL-KEY`, `BAS-ASK-DATABASE-URL`)
  whose flag is off in `infra/main.parameters.json`. Set the flag
  (`anthropicApiKeyInKeyVault`, `coAnthropicApiKeyInKeyVault`,
  `fpAnthropicApiKeyInKeyVault`, `basCredentialKeyInKeyVault`,
  `basAskDatabaseUrlInKeyVault`) to `true` and run the what-if again; the
  *Delete* becomes array reordering (noise, below). The template is right
  about every one of them; the file was silent.
- **Env entries created with no value** are plain parameters the file does
  not set and the template defaults to `''`. They are safe when the reader
  treats blank as absent - every reader in `lib/env.ts` does, through
  `blankAsAbsent`, and `tests/deploy-guards.test.ts` holds the Needs Review
  three to it - and the feature reports itself not configured. Set them in
  the file only when the thing they configure is ready to be live.
- **Probes going from `tcpSocket` to `httpGet /api/health`** is the template
  correcting a by-hand edit. The route has existed since Phase 7 Part A,
  `deploy.yml` refuses a revision that does not answer 200 from it, and it
  touches nothing (`app/api/health/route.ts`). Let the template win.

- **The app's scale** - `minReplicas` going from `1` to `0`, `maxReplicas`
  changing, or a rule named `http-scaler` as *Delete* - is the second
  instance (2026-11-12, below). The template declares all of it since that
  day: `appMinReplicas` (default 0), `appMaxReplicas` (default 3) and
  `appHttpConcurrentRequests` (default 10, the rule's `concurrentRequests`).
  Read the live block and put the values that differ from the defaults in
  the parameters file; the what-if's app block then shows no `scale` line.

```bash
az containerapp show -n <app> -g <resource-group> --query properties.template.scale -o json
# the containerapp extension is broken on one machine (runbook: az rest reads the same):
# az rest --method get --url "https://management.azure.com/subscriptions/<subscription-id>/resourceGroups/<resource-group>/providers/Microsoft.App/containerApps/<app>?api-version=2024-03-01" --query properties.template.scale
```

Then run the routine deployment from `infra/README.md` → *Deploy*, with
every running image on the command line. **What-if must show no *Delete*
lines and no `scale` changes under the app; if it does, reconcile first.**
The two *Delete* lines listed as noise below (`exposedPort 0`,
`runningStatus`) are the only exceptions. Checked on 2026-11-12 with the
reconciled template and the two live values on the command line: the app's
block showed zero `scale` deltas and only those two.

**The record, 2026-11-11.** The first what-if since the template deployment
of 2026-10-22 (the `authUrl` move) showed four differences on the web app
and none that mattered on the Cost Intelligence worker job:

| What-if showed | What it was | Settled by |
|---|---|---|
| Secret `fp-anthropic-api-key` → `FP-ANTHROPIC-API-KEY` and env `FP_ANTHROPIC_API_KEY` (secretRef) as *Delete* | The Freeze Protection key, wired on the live app by hand under *The import says "Schedule import is not set up"* steps 1-3: by Karthik on 2026-11-04 at 17:32 and 17:36 UTC (as `anthropic-api-key-cip` / `CIP_ANTHROPIC_API_KEY`, the names PR #108 used that day), renamed to the FP names by the owner on 2026-11-05 at 16:37 and 16:40 UTC, the same hour as commit `d8e28e7`. The activity log shows these as the only writes to the app by a person since 22 October; everything else is the deploy workflow's identity. Step 4 - `fpAnthropicApiKeyInKeyVault: true` in the parameters file - was not done, so the flag held its default and the template, which has carried a reference for this key since 2026-11-04 (under the FP names since the 5th), left it out | `"fpAnthropicApiKeyInKeyVault": { "value": true }` in `infra/main.parameters.json`. Run again with the flag on: the secret list is the same six on both sides and no env entry is deleted |
| `PHB_PLATFORM_CO_REVIEW_APP_TENANT_ID`, `PHB_PLATFORM_CO_REVIEW_APP_CLIENT_ID`, `CO_REVIEW_SHAREPOINT_FOLDER` as *Create*, value `''` | Needs Review's three plain parameters, in the template since 2026-10-21, not in the file, never on the live app | Left blank, deliberately: the registration has no federated identity credential yet (*Request 5 status* under *What to ask IT for*), so a value would turn the tab's "not connected" into `review_auth_failed`. Blank is the expected production state, and the reader's blank-is-absent rule is held by a test. **Superseded 2026-11-30:** credential and grant both confirmed, the three values are in the parameters file, and a what-if from then shows them as values, expected (*Request 5 status*) |
| Both probes `tcpSocket: 3000` → `httpGet /api/health` | A by-hand edit. Every revision Azure still holds up to `0000019` (22 September) probes `/api/health`; the template has never said anything else; the only writes by a person since the 22 October template deployment are the four above, and the portal's *Edit and deploy* dialog is where a probe gets retyped | Nothing to change. `/api/health` is on `main` since commit `20d5efa`, in the live image (`phb-platform:9e4adb5…`, the current `main`), and answered 200 at `https://platform.phb1899.com/api/health` on 2026-11-11 - 24 s on a cold start from zero replicas, 0.15 s warm |
| (worker job) nothing real | `phbplat-prod-cip-worker` matched the template on every secret, env entry, trigger, timeout and resource | The image on the command line was the running one |

Three more differences were real and are the owner's decisions, not the
template's: `cipWorkerImage` in the parameters file named the image of
2 November while the job ran 11 November's (remove the line from the file;
`infra/README.md` → *Deploy* now reads every running image on the command
line); `postgresBackupRetentionDays` in the file was `35` against `7` on the
server (*Nightly database backup* → step 2 says read it first); and the
budget's contact list in the file had two addresses against one on the live
budget.

**The record, 2026-11-12: the app's scale.** A read-only what-if the day
after the reconciliation above showed one more difference on the web app,
and a template deployment would have reverted it:

| What-if showed | What it was | Settled by |
|---|---|---|
| `properties.template.scale.minReplicas` `1` → `0`, and a rule `http-scaler` (type `http`, `concurrentRequests` `"10"`) as *Delete* | A by-hand change to the live app. `az rest` on the app confirmed the live block: `minReplicas` 1, `maxReplicas` 3, the one rule; the template said `minReplicas` 0 and declared no rule. The activity log for the 90 days to 2026-11-12 shows writes to the app by a person on four occasions since the 2026-11-11 reconciliation: the owner at 18:47 and 19:56 UTC on the 11th (the two template deployments that day, `bas-reports-enable` and the scheduler-name redeploy) and Karthik (`krachamolla@phb1899.com`) at **15:03 and 18:52 UTC on 2026-11-12**, each a `PATCH` preceded by `listSecrets`, the portal's *Edit and deploy* shape. The scale change is one of Karthik's two: the activity log carries no request body, and every revision between `0000019` (22 September) and the live `0000126` is pruned, so Azure's records cannot say which. The live revision `0000126` (20:13 UTC, the deploy of PR #121) carries the change forward, because `az containerapp update --image` keeps the running revision's scale | The template declares the app's scale in full (`appMinReplicas`, `appMaxReplicas`, `appHttpConcurrentRequests` and the `http-scaler` rule, 2026-11-12), the example file carries the three at the template's defaults, and the parameters file carries what the live app is: `"appMinReplicas": { "value": 1 }` and `"appHttpConcurrentRequests": { "value": 10 }`. With those two lines the next what-if shows no `scale` line under the app. Whether always-on is intended is the owner's to confirm with Jim: *Keeping one replica warm* has the cost, about $10 a month at this container size, against compute that sat entirely inside the free grant at scale-to-zero |

**What-if noise, so nobody chases it again.** Every one of these appeared on
the same run and means nothing: `exposedPort 0 → null`, `runningStatus`, the
registry `server` and every `keyVaultUrl` and the
`GRAPH_MANAGED_IDENTITY_CLIENT_ID` value turning into a `[reference(…)]`
expression (same value, computed at deploy time), the whole `secrets` and
`env` arrays reported entry by entry as *Modify* when only their ORDER differs
(what-if compares arrays by index), the managed environment's `customerId`,
`peerAuthentication` and `peerTrafficConfiguration`, the certificate's
`validationMethod`, the registry's `anonymousPullEnabled`,
`dataEndpointEnabled`, `encryption` and `azureADAuthenticationAsArmPolicy`,
the PostgreSQL server's `activeDirectoryAuth`, `dataEncryption`, `replica`,
`replicationRole` and `storage.iops/tier/type`, the two role assignments'
`principalId` as a reference expression with `principalType` *NoEffect*, the
budget's `endDate` and the date format of `startDate`, and three
`Microsoft.CognitiveServices` accounts in the group as *Ignore* (not in the
template, not touched). Added 2026-12-02, from the what-if run before the
Part E collector image went out:
- Since the backup was turned on: the blob service's
  `allowPermanentDelete`, and the `dumps` container's
  `defaultEncryptionScope` and `denyEncryptionScopeOverride`, as *Delete*.
- A third role assignment, the backup's, shown the same way as the other
  two.
- The backup job's image as a `[format(…)]` expression; it is the same
  `db-backup:pg17`.
- Every job and the app in the group report the registry `server`, their
  `keyVaultUrl`s and the identity's client id as `[reference(…)]`, as the
  app does.
- The two Manual jobs created by hand for the Part E reader probes,
  `<baseName>-co-readerprobe` and `<baseName>-co-trackerread`, as *Ignore*
  (not in the template, not touched).

A real change shows as a literal value on both sides, like an `image`
going from one tag to another.

**What-if itself can fail before it shows anything.** With `enableDbBackup`
true in the parameters file and the backup not yet deployed, the template
contains a new role assignment, and Azure checks `roleAssignments/write`
before it previews - a Contributor gets `InvalidTemplateDeployment …
Authorization failed … Microsoft.Authorization/roleAssignments/write` at the
storage container's scope and no listing at all (observed 2026-11-11). It is
the second wall under *Deploying to Azure*, reached through a flag rather
than a first deployment. To preview the rest meanwhile, pass
`enableDbBackup=false` on the command line after the file; to deploy the
backup, the grant in that section comes first.

**The rule this leaves.** When a secret reference is added to the live app by
hand because `deploy.yml` cannot carry it, the flag goes into
`infra/main.parameters.json` in the same sitting, and the what-if is run
before the day ends. The same for the app's scale: a replica count or a
scale rule changed in the portal goes into the parameters file
(`appMinReplicas`, `appMaxReplicas`, `appHttpConcurrentRequests`) the same
day, and a setting the template has no parameter for is added to the
template first. `tests/deploy-guards.test.ts` → *every Key Vault flag
the template declares is visible where a hand-set secret is wired* and
*the container app's scale is the template's, parameterised* hold the
template, the example file, this runbook and `infra/README.md` to each
other, so the next flag or scale setting cannot be added without the places
a person reads.

---

## A static file 404s in production and works locally

**Symptom.** `/phb-logo.png` (or anything else in `public/`) returns 404 from the
container app - and the 404 body is the app's own not-found page, several
kilobytes of `text/html`, not the static handler's nine-byte `text/plain`. The
same URL works under `next dev` and `next start`. Sign-in is where a person sees
it first, because the sign-in page shows the logo.

**Cause.** `output: "standalone"` traces the import graph, and nothing imports a
file in `public/` - it is served by path - so the standalone output never
contains that directory. `next dev` and `next start` read `public/` straight
from the source tree; only the standalone `server.js` has to be handed it, the
same way it is handed `.next/static`. The first production image (2026-09-16)
copied `.next/static` and not `public/`.

**Fix.** In the runtime stage of the `Dockerfile`, next to the `.next/static`
copy:

```dockerfile
COPY --from=build --chown=node:node /app/public ./public
```

`tests/deploy-guards.test.ts` → *the image ships public/* asserts the line is
present in the runtime stage and that `.dockerignore` does not exclude
`public`. It cannot prove the image contents - nothing local builds the image -
so after the next deploy, check the shape of the response rather than trusting
the build:

```bash
curl -s -o /dev/null -w '%{http_code} %{content_type} %{size_download}
'   https://<fqdn>/phb-logo.png
# 200 image/png and a size in the tens of kilobytes. A 404 with text/html and
# ~7 KB is the app's not-found page again.
```

**How it was found.** Auth.js's `OAuthCallbackError` and this were reported in
the same breath. They are unrelated: the middleware matcher excludes `.png`, so
the logo request never met the login gate - it reached the Next server and the
server had no such file.

---

## Secrets set by hand in Key Vault: the Anthropic API key, the BAS credential key and the Analyze database URL

Four secrets reach the container app this way: the Anthropic API key (this
section) and the BAS credential key (*The BAS credential key, the same way*)
since 2026-10-01, the Analyze database URL (*The Analyze database URL,
the same way*) since 2026-10-13, and the Change Orders module's own Anthropic
key (*The Change Orders Anthropic key, the same way*) since 2026-10-16. The
command sequences are in `infra/README.md`.

**Status, checked in Azure and on the live site 2026-10-20/21.** All four exist
in the production vault. `ANTHROPIC-API-KEY` was rotated on 2026-10-16 to a key
that does not expire, and the deployed Analyze tab answers questions end to
end; `BAS-CREDENTIAL-KEY` is the collector's key, and the deployed Settings tab
decrypts the stored JACE credentials; `BAS-ASK-DATABASE-URL` points at the
`bas_analyze` role created on the production server on 2026-10-13.
`CO-ANTHROPIC-API-KEY` is set and parked: nothing reads it until Phase 12
Part D and `coAnthropicApiKeyInKeyVault` stays false. The symptoms below
describe a regression, not the current state. `FP-ANTHROPIC-API-KEY`, the
fifth (2026-11-04), exists and the live app has referenced it since
2026-11-05 - by hand, six days ahead of its flag in the parameters file; *A
template what-if shows the container app losing a secret, gaining blank
variables, or changing its probes* has that record.

The Anthropic key is the first secret the template does not write. `DATABASE-URL` and
`AUTH-SECRET` are generated at deploy time and were passed on every deploy
until 2026-10-21 - now a routine deploy omits them and the template leaves
both alone (*A template deployment rotated the database administrator
password*); the Anthropic key is issued once by the Anthropic Console and
pasted into Key Vault once, by hand, so that a routine redeploy never needs
it on the command line and can never overwrite it with a blank. The template knows only
the secret's **name**, `ANTHROPIC-API-KEY`, and wires it to the container app
as `ANTHROPIC_API_KEY` by reference when the `anthropicApiKeyInKeyVault`
parameter is true. The command sequence is in `infra/README.md`.

**Symptom: the deployment fails creating the revision, naming the secret.**
Something like `Unable to get value using Managed identity … for secret
anthropic-api-key`, or the vault reporting `SecretNotFound`. The parameter was
set to true before the secret existed. Container Apps resolves every Key Vault
reference at revision creation, and one that does not resolve fails the whole
deployment - it does not degrade to an unset variable. Set the secret first,
then redeploy. If the secret exists and the error is `Forbidden`, the managed
identity's `Key Vault Secrets User` role assignment is missing - the same
check as the `AUTH_SECRET` row under *The container starts and immediately
exits*.

**Symptom: `az keyvault secret set` says `ForbiddenByRbac`.** The vault uses
RBAC. `Contributor` and `Owner` on the resource group are management-plane
roles and grant nothing on the vault's data plane; setting a secret needs **Key
Vault Secrets Officer** on the vault itself. This is the same scope-not-role
shape as the three walls under *Deploying to Azure*, and it is what to ask for
if you hit it. *(Expected from how RBAC vaults work; not yet observed on this
subscription.)*

**Confirm the secret without printing it.** `az keyvault secret show` with
`--query value` puts the key in your terminal and your history. Use
`--query "{enabled:attributes.enabled, updated:attributes.updated}"` instead;
that the secret exists and when it was last set is all a check needs.

**Rotating.** Run the same `secret set` with the new key - it becomes a new
version of the same secret, and the reference in the template carries no
version, so it points at the latest. Then create a new revision
(`az containerapp revision restart`, or any `az containerapp update`) so the
app re-reads it rather than waiting for Container Apps' periodic refresh.
Revoke the old key in the Anthropic Console **after** the new revision is
serving, not before.

**What reads it.** The Analyze tab (B5, built 2026-09-21), through
`readAnalyzeEnv` in `lib/modules/bas/analyze/env.ts`, which imports the name
from `lib/env.ts`. The tab also needs `BAS_ASK_DATABASE_URL`, the third
hand-set secret (below); with only the key set, `/bas/analyze` still says
*not configured* and names `BAS_ASK_DATABASE_URL`. The Phase 12 Part D
engine calls are not built.

### The Analyze database URL, the same way

`BAS-ASK-DATABASE-URL` is the third secret set by hand (2026-10-13): the
connection URL of the `bas_analyze` role on the production server, referenced
as `BAS_ASK_DATABASE_URL` on the container app when
`basAskDatabaseUrlInKeyVault` is true, under the same identity and the same
**Key Vault Secrets User** grant, so no new role assignment is needed. It is
**not** `DATABASE_URL`: that connection can write, this one can only SELECT
an allowlist of `bas_*` objects.

**The role comes first.** `scripts/setup-bas-analyze-role.sql`, run as the
server administrator with `-v pw=<a password you choose>`; the file's header
has the exact command, the `read -s` pattern that keeps the password out of
the shell history, and the Cloud Shell route with its temporary firewall
rule. It is the psql form of `npm run bas:analyze:role` - the same allowlist,
copied from `lib/modules/bas/analyze/role.ts`, and
`tests/bas-analyze-role-sql.test.ts` fails the build if the copy drifts. Then
the URL is built by hand, `postgresql://bas_analyze:<password>@<server>:5432/phb_platform?sslmode=require`,
set as the secret, and the flag turned on with the **running** image passed.

**Symptom: the deployed tab says not configured and names
`BAS_ASK_DATABASE_URL`.** The flag is still false, or the deployment that
turned it on has not rolled out. **Symptom: every question is
`permission denied`.** The role on the server is behind the allowlist -
*Analyze answers "permission denied" for every question*. **Symptom: the
tab says the model service could not be reached, or the database could not
be reached.** The URL in the vault has a wrong host, password or
`sslmode`; set the secret again and create a new revision. **Rotating**: run
the script again with a new password, set the secret again, new revision.
**After a migration that adds a `bas_*` table**: run it again with the SAME
password - *Analyze answers "permission denied" for every question* →
*Re-run after a migration* has the steps.

### The Change Orders Anthropic key, the same way

`CO-ANTHROPIC-API-KEY` is the fourth secret set by hand (2026-10-16): the
Change Orders module's **own** Anthropic API key, referenced as
`CO_ANTHROPIC_API_KEY` on the container app when `coAnthropicApiKeyInKeyVault`
is true, under the same identity and the same **Key Vault Secrets User**
grant, so no new role assignment is needed. It is a **different key** from
`ANTHROPIC-API-KEY`, issued separately in the Anthropic Console, so the
change-order pipeline and BAS Analyze are billed, rate-limited and revoked
independently: a BAS key that runs out of credit must not stop a change-order
draft, and the reverse. Nothing reads it until Phase 12 Part D is built; the
reader it will come through is `readChangeOrderAnthropicEnv` in
`lib/modules/change-orders/anthropic-env.ts`, and the name is decided in
`lib/env.ts`.

**Why it is not the same key under a second name.** `ANTHROPIC_API_KEY` is
the Anthropic SDK's default variable: a client built without `apiKey` reads it
on its own, in both the TypeScript SDK and the Python one the engine would
use. A change-order call site written the lazy way would therefore run on the
BAS key with no error anywhere. So the CO reader never falls back to the BAS
variable, every client under either module passes its key explicitly, and
`tests/anthropic-key-per-module.test.ts` fails the build on a reader that
falls back or a `new Anthropic(` that omits `apiKey`. The Python side has no
such test: when Part D builds the engine's client, it must pass
`api_key=os.environ["CO_ANTHROPIC_API_KEY"]` explicitly, because
`anthropic.Anthropic()` alone reads the BAS variable.

**Symptom: a change-order model call says it is not configured and names
`CO_ANTHROPIC_API_KEY`, in production.** The flag is still false, or the
deployment that turned it on has not rolled out. Check `az containerapp show
… --query "properties.template.containers[0].env[].name"` for the variable.
Setting `ANTHROPIC_API_KEY` does not help, by design. **Symptom: Analyze
works and a change-order call fails `401 authentication_error`, or the
reverse.** One key was revoked or ran out of credit and the other did not;
that is the separation working. Fix the one named, in the Anthropic Console.
**Rotating**: set the secret again with the new key, then create a new
revision; the BAS key is untouched.

### Both Anthropic keys fail at once as `401 authentication_error`

**Symptom.** The Analyze tab answers every question with *The model service
rejected the API key.*, **and** the change-order classifier's call lines read
`outcome: "api_error"`, `http_status: 401`, `error_class:
"AuthenticationError"` — both on the same day, with nothing changed in
Azure. One module failing alone is the
separation working (*The Change Orders Anthropic key, the same way*); both
at once is this.

**Cause.** Both keys are **personal keys linked to Jim**, kept so by the
owner's decision of 2026-10-29 as an accepted risk (`docs/PHASE-14.md`
item 0.6). Anthropic archives a personal key the day its owner is removed
from the organization — *"Personal keys are archived when you are removed
from the organization. If you are re-invited, create new keys; archived
keys are not restored"* — and sends no warning beforehand. Jim leaving the
organization is the day both stop. Nothing in Azure, Key Vault or the code
has changed and nothing there will show a cause.

**Fix.** A key swap, not a design change, and the same shape as *Rotating*
under *Secrets set by hand in Key Vault*:

1. In the Claude Console (`platform.claude.com/settings/keys`), create two
   new keys — one for Analyze, one for Change Orders, so the two modules
   stay separately billed and revocable (§ 68). Expiration *Never*. Whose
   account they are linked to is the decision this symptom exists because
   of: a **service account** created by an organization admin outlives any
   one person; a personal key linked to whoever creates it carries the same
   risk forward to that person.
2. Set each as a new version of the same vault secret, without printing it:

   ```powershell
   az keyvault secret set --vault-name <vault-name> --name ANTHROPIC-API-KEY --value (Read-Host "Analyze key")
   az keyvault secret set --vault-name <vault-name> --name CO-ANTHROPIC-API-KEY --value (Read-Host "Change Orders key")
   az keyvault secret show --vault-name <vault-name> --name CO-ANTHROPIC-API-KEY --query "{enabled:attributes.enabled, updated:attributes.updated}"
   ```

3. Restart the web app's revision so Analyze re-reads its reference
   (`az containerapp revision restart`); the classifier job reads the
   reference at each execution, so its next run picks the new key up by
   itself.
4. Confirm: one Analyze question answers; one classifier call line reads
   `outcome: "valid"`.

Until step 2 is done, nothing in either module guesses: Analyze reports the
error, and every classifier item is *left unclassified, will retry next
pass* with the item still in `_to_classify`.

### The change-order classifier's model calls: a 400 naming the schema, and a refusal

The Phase 12 Part D classifier (`phb-co-engine`, `co_classifier/`) calls the
Claude API through one wrapper, `co_classifier/model.py`, with the key from
`CO_ANTHROPIC_API_KEY` only. Every call writes one JSON line to the job's
log with `kind: "call"`: the prompt version and sha256, the model, tokens,
latency, `stop_reason`, `outcome`, and on an error its class, HTTP status
and the API's own message cut to 300 characters. Never the email, never a
body. The two failures below were both met on the first real call,
2026-10-29 (`docs/phase-12-part-d-verification.md` → *D2*).

**Symptom: a call line reads `outcome: "api_error"`, `http_status: 400`, and
`error_message` starts `output_config.format.schema:`.** The structured-output
grammar refused a keyword in the judgment's schema — on 2026-10-29 it was
`minimum` on an integer and `maxItems` on an array. The request is meant to
carry `schemas.api_schema(...)`, a copy with the refused keywords stripped
(`UNSUPPORTED_IN_API` in `co_classifier/schemas.py`); the message names the
keyword to add to that list. Our own validator keeps the full schema, so
stripping a keyword from the API copy loses nothing. The item is left
unwritten and retried on the next pass; nothing is misclassified.

**Symptom: a call line reads `outcome: "refused"`, `stop_reason: "refusal"`,
with a `refusal_category`.** The model's safety classifier declined the
request. The classifier treats it as a decline: the item becomes
`needs_human = true` with reason `model_refused`, a person decides it, and
nothing is guessed. On 2026-10-29 a diagnostic's toy prompt ("which row is
alpha?") was refused under `reasoning_extraction` while the real prompt was
not; a pattern of refusals on real items means the prompt moved and is worth
a look, one refusal is noise. No fallback model is configured, by decision
(plan § 10): a second model answering silently is what the log would not
show.

**Symptom: an item from a `@phb1899.com` address lands in `_needs_review` with
`needs_human_reason` starting `internal_forwarded_vendor_content`.** The
internal-sender rule (owner's decision 2026-10-29): internal mail in a vendor
thread is never a vendor reply, and when it forwards or quotes vendor content
— the note names what was found: a quoted header from an outside address, a
forward marker, a forward subject, a non-image attachment — a person decides
whether that content belongs on the tracker or in the Q&A log. Not an error.
Plain internal mail with none of those is `other` with no tracker effect and
no note. A PM completeness reply is matched before this rule and never
reaches it. The laptop classifier, until cutover, asks the model instead; the
replay reports the difference as a named divergence.

**Symptom: `tests/classifier_replay.py` exits 1 with `unstable items` above
zero, or with a FAIL row.** Read the report before touching anything. An
*unstable* item is one the container answered differently across the runs
of the same replay — on 2026-10-29, two internal emails it declined twice
and labelled once. The equivalence doc's Part 4 is the rule: three
self-consistent runs before any investigation, and an unstable judgment is a
finding that the prompt is under-constrained, never a reason to tune the
prompt toward the laptop on one disagreement. A *FAIL* row is a consistent
disagreement; the laptop is right until proven otherwise, and the fix, if
one is due, is a new prompt version with the reasoning recorded in
`docs/phase-12-part-d-verification.md`. Two rows the scorer reports as *not
judged* rather than FAIL are not disagreements: a count withheld because the
sender's company is in **today's** `Responded emails` (the tracker moved on
after the laptop's run), and a label the container declined to give.

**Symptom: a call line has `cache_read_input_tokens: 0` on every call of a
pass.** The system block is meant to be cached for an hour and read back by
every later call in the pass (the smoke measured 2,516 tokens written once,
read on the next call). All zeros means the prompt text changed between
calls — a timestamp or an id in the system text — or the version was
bumped mid-pass. Cost, not correctness.

### Running a classifier pass, and reading its summary and log

The Phase 12 Part D classifier (`phb-co-engine`, `co_classifier/`) runs one
pass with `python -m co_classifier …` — locally against a COPY of a Step 2
tree with `--store local`, or in Azure as the job the owner creates from
`infra/classify-job.yaml.template` (Manual trigger; Phase 13 schedules it).
It refuses the live tree by name on both stores. A pass walks
`_to_classify`, writes one `classification_result.json` per item through
the store, appends the Q&A and completeness logs and their PDFs, runs the
archive sweep, and overwrites `run_summary.md` in the spec's locked format.
Its stdout is JSON lines: one `kind: "call"` per model call, one
`kind: "item"` per item, one `kind: "pass"` at the end, plus the sweep's
`[archive]` lines. To run it by hand in Azure: `az containerapp job start -n
phbplat-prod-co-classify -g <resource group>`, then `job execution list` and
`job logs show … --container classify`. To replay the fixtures on the laptop
with real calls: `python tests/classifier_replay.py --steps
bid_leader,classify,qa,match --runs 3` with `CO_ANTHROPIC_API_KEY` set (about
$3; read the report's Q&A section by hand).

**Symptom: `run_summary.md` ends `Archive: not run — …`.** The sweep did not
run, and the line says why: switched off (`--no-archive`), or it failed with
the exception named. Nothing was moved; the queue keeps its finished items
until the next pass that sweeps. Never move items by hand — the sweep is
idempotent and the next pass will. A failing sweep in Azure is a store
error (the `[archive]` lines before it name the folder) and the Graph
folder move is the one store operation Part C exercised least.

**Symptom: `run_summary.md` carries `Bid Tracker not readable (…)`, and every
vendor reply in the pass went to `_needs_review`.** The tracker snapshot
(`--bid-tracker-json`) could not be read or parsed; the pass proceeded as
the live prompt says it should — PM completeness replies still matched the
pm_thread index, nothing matched by conversation id or body, every vendor
reply declined with that reason. Fix the snapshot (re-capture with
`tests/capture_classifier_fixtures.py`, or re-upload it beside the copy)
and the items re-classify on the next pass once their result files are
removed by a person. Not a model problem; no call was made for them.

**Symptom: the summary lists `Left unclassified, will retry next pass: <item>
— <error>`.** The API could not be reached for that item (the call line
shows `outcome: "api_error"` with the class, status and message). The item
has no result file and the next pass retries it; the rest of the pass ran.
A whole pass of these is the key, the network or a rate limit; one is noise.

**Symptom: an item's `needs_human_reason` starts `step_not_enabled`.** The
judgment that would decide it is not in `CO_CLASSIFIER_MODEL_STEPS` on the
job. With the variable empty every item declines; `bid_leader,classify,qa,match`
is all four. Not an error: a disabled step declines rather than guesses.

**Symptom: `needs_human_reason` starts `classifier_output_invalid`.** The
model's answer failed the schema or the candidate check twice (the call
lines show `schema_invalid` / `semantic_invalid` with the attempt number).
The item went to a person with the validation failure in the note; nothing
from that answer was written. One is noise; a run of them means the prompt
version or the schema moved — compare the call lines' `prompt_version`.

**Symptom: `needs_human_reason` starts with a model reason —
`no_unique_match`, `low_confidence`, `conflicting_signals`,
`ambiguous_candidates`.** The judgment declined, which is what the
equivalence doc wants it to do rather than guess; the note names what it
weighed. Work it as any `_needs_review` item (`docs/13-needs-review.md` § 9).

**Symptom: `needs_human_reason` starts `duplicate_co_key`.** More than one
tracker row carries the resolved key (spec § 2, the 2026-08-04 banner): Flow
2 would write to the first row. The note names both rows' dates and
respondents; a person picks. The classifier is the only place this can be
seen.

**Symptom: a `[archive]` line names a `.dup-<timestamp>` suffix.** A re-run
collided with an item already in `_archive/`; the script's own rule, kept.
Nothing lost; the later copy carries the suffix.

**Where the twenty fixtures live, and the three that are excluded.**
`C:\Users\Msheth\phb-co-engine-fixtures\classifier\` (outside both
repositories, never committed), captured by
`tests/capture_classifier_fixtures.py`; `excluded.json` beside them names
the two synthetic results and the one whose tracker row no longer exists,
with the evidence. Re-capture replaces the directory; re-check
`excluded.json` after.

### The BAS credential key, the same way

`BAS-CREDENTIAL-KEY` is the second secret set by hand (2026-10-01): the
32-byte base64 AES key that encrypts Niagara station passwords in
`bas_station_credentials`. Same shape exactly - never a parameter, never
written by the template, referenced as `BAS_CREDENTIAL_KEY` on the container
app when `basCredentialKeyInKeyVault` is true, under the same managed identity
and the same **Key Vault Secrets User** grant on the vault, so no new role
assignment is needed (the deploy-guard test asserts that from the template's
grants). `BAS_CREDENTIAL_KEY_VERSION` rides beside it as a plain value from
the `basCredentialKeyVersion` parameter, default `1`; it is not a secret, and
decryption never reads it - `currentKeyVersion` stamps it on a row when a
password is saved.

**The value is not generated. It is copied, and it must be byte-identical.**
Every credential row the BAS migration carries to Azure was encrypted on the
office PC under the collector's `BAS_CREDENTIAL_KEY`, and the collector still
uses that key wherever it runs. A production key that differs by one
character turns every stored credential into unreadable ciphertext: the
Settings tab reports `decrypt_failed` on every station and the collector,
once it reads credentials from the Azure database, cannot log in to any JACE
and collection stops. So the value in the vault is the value from the
collector's `.env` on the office PC - *Station credentials, and the one
secret that lives in two places* is the rotation procedure if the two ever
have to diverge on purpose.

```powershell
# On a machine that can read the office PC's collector .env. Read-Host keeps the
# key out of the command line and the shell history.
az keyvault secret set --vault-name <vault-name> --name BAS-CREDENTIAL-KEY --value (Read-Host "BAS_CREDENTIAL_KEY, exactly as in the collector .env")

# Confirm it exists WITHOUT printing it, and that its length is a 32-byte key
# (44 base64 characters) - the one check that catches a truncated paste.
az keyvault secret show --vault-name <vault-name> --name BAS-CREDENTIAL-KEY --query "{enabled:attributes.enabled, updated:attributes.updated, length:length(value)}"

# Then basCredentialKeyInKeyVault = true in infra/main.parameters.json and redeploy.
```

**Symptom: Settings → a station → *Set login* is refused naming
`BAS_CREDENTIAL_KEY`, in production.** The parameter is still false, or the
revision predates it. Check `az containerapp show … --query
"properties.template.containers[0].env[].name"` for `BAS_CREDENTIAL_KEY`.

**Symptom: the login panel says the stored password could not be decrypted
(`decrypt_failed`) on every station, in production.** The key in the vault
is not the key the rows were encrypted under. Compare lengths first (above),
then re-set the secret from the collector's `.env` and create a new revision.
Do **not** re-enter the passwords through Settings to make it go green: that
re-encrypts them under the wrong key, and the collector on the office PC then
cannot read them.

---

## The container starts and immediately exits

**Symptom.** Revisions cycle. `az containerapp logs show` shows the process starting
and stopping with no request ever served.

| Cause | What you will see | Fix |
|---|---|---|
| A required environment variable is missing | `Invalid environment configuration:` and the variable named. `lib/env.ts` parses at boot and fails loudly on purpose. | Set it on the container app, or add it to Key Vault and reference it. |
| `AUTH_SECRET` missing or unreadable | The same message naming `AUTH_SECRET`. | The container app reads it from Key Vault through the managed identity — check the `Key Vault Secrets User` role assignment still exists. |
| `GRAPH_CLIENT_SECRET` is set | `GRAPH_CLIENT_SECRET is set in production` | Working as intended. Remove it. Production authenticates with the managed identity; prohibition 7 forbids a credential that expires. |
| The image is for the wrong architecture | `exec format error` | Build for `linux/amd64`. `az acr build` does this by default. |

**It is not Prisma's query engine.** That is the usual guess and it does not apply
here: Prisma 7 with the `@prisma/adapter-pg` driver adapter compiles queries with
WebAssembly embedded in `@prisma/client/runtime`, so there is no native engine binary to
mismatch a libc. Confirm with `ls node_modules/@prisma/client/runtime | grep
query_compiler`. The platform-specific piece is the *schema* engine, used only by
`prisma migrate deploy`, which runs on the CI runner and is not in the image.

---

## A migration fails on deploy

**Symptom.** The *Apply migrations* step is red. The app is untouched — migrations run
before the new revision, so a failure here leaves the old revision serving.

**Diagnose first, and do not re-run the workflow.** A retry runs the same migration
against the same database.

```bash
npx prisma migrate status     # with DATABASE_URL pointing at production
```

Then see *A migration fails* below for the causes and for resolving a half-applied
migration. **Never `migrate reset` against production** — it drops every table.

**If the firewall step opened a rule and the job died before closing it**, the rule is
left behind. It is scoped to one runner IP, but remove it:

```bash
az postgres flexible-server firewall-rule list -g <rg> -s <server> -o table
az postgres flexible-server firewall-rule delete -g <rg> -s <server> -n gh-deploy-<run-id> --yes
```

The close step runs under `always()`, so this only happens if the runner itself is
killed.

---

## The app is up but the database is unreachable

**Symptom.** `/api/health` returns 200. Every real page returns the error boundary.
Logs carry a Prisma error code.

**That combination is by design.** The health probe deliberately does not touch the
database: a probe that fails during a brief Postgres outage makes Container Apps
restart a process that was working, turning a short blip into a restart loop that
outlasts it. Liveness answers "should this process be killed", and the answer is no.

| Error | Cause | Fix |
|---|---|---|
| `P1001: Can't reach database server` | The firewall rule allowing Azure services was removed, or the server is stopped. Burstable tier servers can be stopped to save money and stay stopped — **which is why one may have been, and why it must not be.** Stopping this server destroys building data rather than merely postponing access to it: see `docs/08-bas-and-niagara.md`, *Azure: the container app may sleep, the database may not*. Restart it, then check the Collection Health screen for new `roll_overwrite` gaps. | `az postgres flexible-server show -g <rg> -n <server> --query state`. Confirm the `AllowAllAzureServicesAndResourcesWithinAzureIps` rule exists. |
| `P1000: Authentication failed` | The admin password was rotated on the server but not in Key Vault - or, before 2026-10-21, a template deployment set it to whatever was typed at the prompt (*A template deployment rotated the database administrator password*). | Update the `DATABASE-URL` secret, then restart the revision — the container reads Key Vault at start, not per request. If the server's password is the unknown, rotate it deliberately with `postgresAdminPassword` on one template deployment, which writes the matching `DATABASE-URL` too. |
| `P2024: Timed out fetching a connection` | More replicas than the server's connection limit allows. Burstable tiers have low limits. | Lower `appMaxReplicas`, or move up a tier. |

Nothing here needs a redeploy. Fix the database or the secret and restart the revision.

---

## Zero admins after seeding

**Symptom.** Everyone can sign in. Nobody sees the Admin item, and `/api/admin/*`
returns 403 for everyone. A brand-new production with no way in.

**Cause.** `BOOTSTRAP_ADMIN_EMAIL` was empty or wrong when the production seed ran. It
is the only way the first admin is created — there is deliberately no create-employee
endpoint and no UI path to grant the first admin flag.

**Confirm it:**

```sql
SELECT email, is_platform_admin, entra_oid IS NULL AS awaiting_first_signin
FROM employees WHERE is_platform_admin = true;
```

**Fix.** Correct the variable on the container app, restart the revision so it is read,
then run the seed once more:

```bash
# From a machine that can reach the production database.
DATABASE_URL='<production-url>' BOOTSTRAP_ADMIN_EMAIL='a@…,b@…' npm run seed
```

It is idempotent. Missing rows are created; existing rows are promoted **only** because
no active administrator remains, which is exactly this situation. In normal operation
it never re-promotes anyone, so this cannot quietly undo a demotion made in the UI.

**It only sets the admin flag.** A bootstrap admin whose account is *disabled* stays
disabled and the platform stays locked out — use the direct SQL in *The only admin is
locked out* above, which sets both.

**Do not** run `npm run seed:dev` to "get some data in". It creates 130 fake employees,
and it refuses twice over: once on `NODE_ENV=production`, and again if `DATABASE_URL`
points anywhere other than localhost. The second guard is the one that matters here —
the first only reports intent, and a production URL in your environment with
`NODE_ENV` unset is the realistic accident. Neither check opens a connection before it
fires.

Those fake rows are not a mess you can clean up afterwards: `audit_events` is
append-only and its foreign keys are `ON DELETE SET NULL`, so a fake employee cannot be
deleted at all once it has any audit history.

---

## Deployment: check this when the Azure database is created

**Verify the collation before anything is loaded into it.** Changing a database's
collation afterwards is a dump and restore, not a setting.

```sql
SELECT datcollate, datctype FROM pg_database WHERE datname = current_database();
```

Expect a locale-aware collation — `en_US.utf8` is the Azure Database for PostgreSQL
Flexible Server default and is correct. **`C` or `POSIX` is wrong for this
application.**

**Why it matters.** Every list of departments and positions — the onboarding
dropdowns, the admin list editor, the admin employee filter — is ordered with
`ORDER BY name ASC`, so the ordering is whatever the database's collation says. A
locale-aware collation compares letters and ignores case at the first level. `C` and
`POSIX` compare raw bytes, where every uppercase letter sorts before every lowercase
one.

The department list makes the difference visible:

| Collation | Order |
|---|---|
| `en_US.utf8`, `English_United States.1252` | Administrative, **AI**, Controls, … |
| `C`, `POSIX` | **AI**, Administrative, Controls, … |

`AI` and `VDC` are the ones to look at — an all-caps name is where byte ordering
stops matching what a person expects. It is cosmetic, not a data problem, but it is
the kind of thing that gets reported as "the list is in a weird order" and takes an
afternoon to trace back to the database.

**Confirm it with the actual values rather than reading the collation name:**

```sql
SELECT name FROM (VALUES ('Administrative'), ('AI')) AS t(name) ORDER BY name;
```

`Administrative` must come first.

**If it is wrong.** Before go-live, drop and recreate the database with an explicit
collation — cheapest by far:

```sql
CREATE DATABASE phb_platform
  LC_COLLATE = 'en_US.utf8'
  LC_CTYPE   = 'en_US.utf8'
  TEMPLATE   = template0;
```

After go-live it is a `pg_dump` / `pg_restore` into a correctly created database.
Do not instead patch the application's `ORDER BY` clauses: Prisma cannot express a
per-query `COLLATE`, so it would mean raw SQL in five places to work around one
database setting.

---

## Moving the BAS data to the Azure database

**Written 2026-09-29, and since run.** When it was written the office PC's
`phb_platform` held every BAS reading since 21 February 2024, most of it gone
from the JACE, and the Azure database held the platform's own rows (employees,
modules, grants, the seed's positions and departments) and zero rows in every
`bas_*` table. The move has been made: the deployed Point Explorer shows
readings from 21 February 2024 onward, and the collector on the office PC now
writes to the Azure server every 15 minutes, so the deployed site shows the
day's readings (both checked 2026-10-20/21). The import refuses a target that
already holds `bas_*` rows, so running it again stops before writing (below).
What follows is the procedure as it was run, kept for the record and for a
rebuild from an empty server. `scripts/bas-migrate-to-azure/` moves the
fourteen `bas_*` tables across, once, and touches nothing else. Three psql
files, run by a person, from the office PC:

| File | Runs against | Does |
|---|---|---|
| `export.sql` | the **source** (office PC, as `postgres`) | Reads all fourteen tables inside one REPEATABLE READ snapshot into `bas-migration-data/*.csv`, plus a manifest (count, fingerprint, highest id per table) and a snapshot record (readings count and range, latest migration). Reads only |
| `import.sql` | the **target** (Azure, as the server administrator) | ONE transaction: checks, prints the plan, asks for `YES`, loads, sets every sequence past the highest id, re-measures against the manifest, and commits only if everything matches |
| `check.sql` | the target, afterwards | The same measurements again, read-only, any time the files are still around |

`common.sql` is shared by all three and is where the table list lives. It also
carries a gate: a `bas_*` table on either side that the list does not name stops
the run. Read all four before running any of them.

### The commands

From an empty working directory - the files are written and read relative to
wherever you run psql from, because `\copy` cannot take a variable for a path:

```powershell
cd C:\Users\<you>\bas-migration      # any empty folder, outside the repo
mkdir bas-migration-data

# 1. Export from the office PC. DATABASE_URL from the platform's .env.local.
psql "postgresql://postgres:<pw>@localhost:5432/phb_platform" -f C:\Users\<you>\phb-platform\scripts\bas-migrate-to-azure\export.sql

# 2. Read import.sql. Then load into Azure - the same URL the deploy workflow
#    holds as PRODUCTION_DATABASE_URL (sslmode=require is part of it).
psql "<production admin URL>" -f C:\Users\<you>\phb-platform\scripts\bas-migrate-to-azure\import.sql

# 3. Check, from the same folder.
psql "<production admin URL>" -f C:\Users\<you>\phb-platform\scripts\bas-migrate-to-azure\check.sql
```

The import prints, before it asks for `YES`: the snapshot it is loading; per
table, rows in the files, rows in the target now, and rows it will insert; the
two credential rows and the employee each resolves to; and a fingerprint of
every non-BAS table. Read the credentials lines especially - see below. Then
`YES` and Enter. Anything else rolls back with nothing written.

Immediately afterwards the collector on the office PC is still writing to the
office PC. Repointing it at Azure needs the role in the next section, and is a
separate decision: the roll horizon makes a gap in collection permanent, so the
cutover is one deliberate pass with the new `DATABASE_URL`, not a gradual thing.
That cutover has happened: as of 2026-10-21 the collector on the office PC
writes to the Azure server every 15 minutes, and the deployed site shows the
day's readings.

### What the import refuses, and why a second run is safe

Every one of these stops before a row is written and rolls back; the target is
exactly as it was:

- **A `bas_*` table already holds rows** - *"the target already holds BAS data:
  {...}. This migration is a one-shot load into empty bas_* tables"*. This is
  what a **second run** hits, verified 2026-09-29: exit code 3, every count
  unchanged, no role left behind. It does not merge and it does not overwrite.
  The two vocabulary tables (`bas_equipment_types`, `bas_point_roles`) are the
  exception, because the production seed writes them too: rows already present
  must be identical to the exported ones (else refused) and are skipped. Verified
  against a target that had been seeded first: 0 vocabulary rows inserted, every
  check passed.
- **The applied migrations differ** from the source's. Both must be at the same
  migration; `migrate deploy` runs on every production deploy, so pull and
  migrate locally first if the export is refused for this.
- **A credential row's `updated_by` email has no employee in the target.** The
  one foreign key that leaves the `bas_*` family. Both rows on the office PC
  point at `msheth@phb1899.com`; the export carries that email, and the import
  finds the Azure employee with the same email. The person can sign in to
  production once (which creates their row), or `updated_by_email` in
  `bas_station_credentials.csv` can be edited to somebody who exists there, or
  blanked to store NULL - the column allows it and it means "not recorded".
- **A non-BAS table measures differently at the end than at the start.** Belt
  and braces on top of the role below.

**Sequences.** The rows arrive with their ids; the sequences behind
`station_id`, `point_id`, `run_id` and the other five would otherwise still be
at 1 and the collector's first insert would collide - weeks later, on a new
point. The import sets each to its table's highest id, prints the next value,
and `check.sql` verifies it. One consequence: sequences are not transactional,
so a run that was rolled back leaves them advanced. Harmless (the next id is
skipped, not reused) and the next run sets them again.

**How it cannot write the platform's tables.** Every row is written by
`bas_migrate_tmp`, a role that exists only inside the import's transaction:
created after the checks pass, granted SELECT and INSERT on the fourteen
`bas_*` tables, UPDATE on their sequences, SELECT on two columns of `employees`
(`id`, `email`), nothing else, and dropped before COMMIT. A statement reaching
`employees` or `audit_events` fails with `permission denied`; a rolled-back run
never had the role at all. `tests/bas-migration-scripts.test.ts` fails if the
import ever names a non-`bas_*` write target, and drives the real files through
the real psql against the test database, twice. `WHY-ITS-BUILT-THIS-WAY.md`
§ 57.

### What was verified before this was written down

On 2026-09-29, against a throwaway PostgreSQL 17 cluster with a **non-superuser
administrator** owning every table (Azure's administrator is not a superuser
either), migrated with the real migrations and seeded with the real seed, four
bootstrap admins plus one self-provisioned employee, two modules, vocabulary
tables emptied to match Azure: export of the live office data (87,100
readings, 30 active points, 2 stations, first reading 2024-02-21 15:44 UTC),
import committed, all 72 checks passed in-transaction and again from
`check.sql`, `pg_dump` of every non-BAS table byte-identical before and after
(apart from pg_dump's per-run `\restrict` token), and as `bas_collector` a
new point took `point_id` 77, a reading and an ingest run inserted. Then the
second run, refused as above; the prompt answered `no`, rolled back; the same
import into a target seeded with the vocabularies first; and once more as a
superuser. The first attempt found one defect: `DROP OWNED BY` at the end needs
the administrator to *inherit* the temporary role, and with `INHERIT FALSE` the
whole load succeeded and the teardown was refused - rolling everything back,
which is the point.

**Afterwards, delete `bas-migration-data/`.** It holds
`bas_station_credentials.csv` - the ciphertext of the Niagara logins, not the
plaintext, and useless without `BAS_CREDENTIAL_KEY` - but it is a dump of
building data and it is gitignored for the same reason.

### The rows that do not move

`audit_events` is not a `bas_*` table and holds real production rows, so it is
not touched - which means the 91 `bas.*` audit rows on the office PC (who hid
which point, who set which credential, every Analyze question) stay there. In
Azure the answer to *"who hid it, and when"* starts empty. Same for the
office PC's 134 employee rows: Azure has the people who have signed in there,
and nothing else about them is carried.

---

## The collector's role on the Azure database

**The collector must never connect to production as the administrator.** That
account owns every table. On the office PC it connects as `bas_collector`, a
role created by hand on 24 August 2026 that no file in either repository
records - the live grants, read from `pg_catalog` on 2026-09-29, are the
specification, and `scripts/setup-bas-collector-role.sql` is that
specification written down: SELECT, INSERT, UPDATE, DELETE on the thirteen
`bas_*` data tables; SELECT only on `bas_station_credentials` and the six
`bas_v_*` views; USAGE and SELECT on the eight sequences those tables own, and
by default on every sequence the administrator creates later; no CREATE,
nothing on any platform table.

**Corrected 2026-11-19.** Until then this section and the script said the live
role had no USAGE on `bas_data_gaps_gap_id_seq` "and the collector never
inserts a gap", so the script withheld the grant, revoked it on every run and
failed its proof if it was there. The collector does insert gaps - `record_gap`,
whenever a station has overwritten records past a checkpoint - and the
withheld grant stopped every collector pass from 6 to 19 November: *The
collector stops on "permission denied" for a bas_\* table or sequence*, next
section. (The office PC's role, checked the same day, does hold the grant, and
that database holds 36 gap rows the collector wrote. The 29 September reading
was wrong or the grant was added after it; either way the premise was false.)

```powershell
psql "<production admin URL>" -v pw=<a new password> -f C:\Users\<you>\phb-platform\scripts\setup-bas-collector-role.sql
```

It gates on unclassified `bas_*` objects the way the read-only role scripts do,
and on any sequence owned by a granted table that it does not list; creates or
alters the role, grants the allowlist, revokes the platform tables by name,
and **proves the boundary** with `has_table_privilege` and
`has_sequence_privilege` before it finishes - INSERT and UPDATE on all six
tables the collector writes and USAGE on every sequence they own. A failed
proof exits non-zero and says not to hand out the password. Run **with** `-v
pw=` it sets the password; run **without**, it leaves the password exactly as
it is and only re-asserts the grants, which is the form for a re-run after a
migration (*Re-run after a migration*, next section). Unlike the phb-bas role
scripts it does not echo the `CREATE ROLE` statement - `\gexec` prints the
generated statement, password included, and this one uses `\gset` instead.

Then on the collector host, in `C:\dev\bas-collector\.env`:

```
DATABASE_URL=postgresql://bas_collector:<password>@<server>.postgres.database.azure.com:5432/phb_platform?sslmode=require
```

and prove it from the outside before the first scheduled run:

```powershell
psql "<that URL>" -c "SELECT count(*) FROM bas_points"      # must work
psql "<that URL>" -c "SELECT count(*) FROM employees"       # must be DENIED
psql "<that URL>" -c "CREATE TABLE zz (x int)"              # must be DENIED
```

Roles are cluster-wide but passwords are per server: rotating in Azure does not
touch the office PC and vice versa. The host also needs a firewall rule on the
Flexible Server for its egress IP (`-s` is the server, `-n` the rule - see *A
deploy fails*), and the same `BAS_CREDENTIAL_KEY` as the platform, next section.

---

## The collector stops on "permission denied" for a bas_* table or sequence

**Symptom.** Any of these, depending on which collector the office PC runs:

- **A collector from before 2026-11-19:** the scheduled task's output, or
  `python -m collector sync` by hand, ends in a Python traceback:
  `psycopg.errors.InsufficientPrivilege: permission denied for sequence
  bas_data_gaps_gap_id_seq`, from `db.py`, `record_gap()`. Some readings keep
  arriving; Collection Health shows that station's newest runs as `running` with
  no finish time, and later stations with no runs at all.
- **The 2026-11-19 collector:** `sync` refuses before contacting any station -
  `FAILED: The database role 'bas_collector' is missing 1 privilege(s) this
  collector needs: USAGE on sequence public.bas_data_gaps_gap_id_seq.` - and
  `check` lists the same; the run table shows a `failed` run with no station at
  stage `privileges`. Or a pass finishes with `WRITE FAILED … [42501]
  permission denied …` and exit code 3.
- **On Collection Health, either way:** the banner *The collector has not
  reported a completed pass since …* (next section but one).

**What happened, 6-19 November 2026.** Observed facts first, then what is
inferred.

- The collector writes six tables (phb-bas `collector/db.py`): `bas_stations`
  (UPDATE), `bas_points`, `bas_sync_checkpoints`, `bas_readings`,
  `bas_data_gaps` and `bas_ingest_runs`. Three of its INSERTs draw from a
  sequence: `bas_points_point_id_seq`, `bas_data_gaps_gap_id_seq`,
  `bas_ingest_runs_run_id_seq`.
- `scripts/setup-bas-collector-role.sql`, as written on 29 September, granted
  every sequence **except** `bas_data_gaps_gap_id_seq`, on the stated belief
  that the collector never inserts a gap. It also **revoked** that grant on
  every run and its proof **failed** if the grant existed. The belief was
  false: `record_gap` inserts a row whenever a station has overwritten records
  past a checkpoint. (The office PC's own database, checked on 19 November,
  shows `bas_collector` holding the grant and 36 gap rows the collector wrote,
  the newest detected 28 September.)
- `record_gap` needs the sequence only for a **new** loss; seeing the same
  loss again is an UPDATE. So a role without the grant works until the first
  pass that finds a station has rolled past a checkpoint - and then fails on
  that point every pass, because the checkpoint cannot move past a loss that
  could not be recorded.
- From 6 November every pass failed that way. The collector caught only
  station errors per point and only its own errors per station, so the
  database error **ended the pass**: every point after the failing one on that
  station and every later station was skipped for thirteen days; the run row
  the station had opened stayed `running` with nothing in `errors`; later
  stations got no row at all.
- Nothing on Collection Health said so. The points ahead of the failing one
  kept writing, so *Since newest reading* stayed green.
- On 19 November the owner granted `USAGE, SELECT` on the one sequence by hand.

Inferred, not checked from here (production was not queried for this
write-up): that the production role was made with this script - it is the
procedure *The collector's role on the Azure database* prescribes - and that 6
November was the first new loss on Azure. The queries under *Confirming it on
production* settle both.

**Was it a migration?** No. Four migrations touch `bas_data_gaps`:
`20260821150733_add_bas_tables` creates it, `20260821151125_add_bas_comments`
and `20260917235000_restate_bas_comments` set column comments, and
`20260922140000_add_bas_data_gaps_unique` - the last one on or before 6
November - adds a unique index. None drops or recreates the table, and neither
an index nor a comment can change a grant. The only migration merged between
25 October and 6 November is Freeze Protection's (`ab7672b`, 4 November),
which touches no `bas_*` table. A migration that **did** drop and recreate a
table the collector writes would cause the same outage a different way - the
new table and its new sequence carry none of the role's grants - which is why
the guard and the default privilege below exist.

**What changed so it cannot happen this way again (2026-11-19).**

- The script grants USAGE and SELECT on every sequence its tables own, gaps
  included; refuses to run if a granted table owns a sequence it does not list;
  sets a **default privilege** so a sequence the administrator creates later -
  a recreated table's - is granted without a re-run; and proves INSERT and
  UPDATE on all six written tables and USAGE on all their sequences. Run
  without a password it re-asserts grants and leaves the password alone.
- `tests/bas-collector-grant-guard.test.ts` fails the build when a migration
  recreates a table the collector writes until the script names that migration,
  and the failure message says to re-run the script on production.
- The collector checks its grants before contacting any station and names
  what is missing; a refused write fails one point, never the pass; every run
  row it opens is closed; a refused write makes the task exit 3 (phb-bas).
- Collection Health warns when no pass has completed in two poll intervals,
  whatever the filter.

**Fix.** In this order:

1. **Re-run the script on production, without a password** - *Re-run after a
   migration*, below. It keeps the hand grant of 19 November, adds the default
   privilege, and proves everything the collector needs.
2. **Update the collector on the office PC** - phb-bas `RUNBOOK.md` →
   *Updating the collector on the collector host*. Its first `check` says
   whether step 1 took.
3. **Watch the next pass close.** Collection Health's banner clears within a
   pass; the newest run rows read `ok` or `partial`, not `running`.

What the outage cost is in `bas_data_gaps`: the first pass after the grant
recorded every loss as a `roll_overwrite` gap.

```sql
SELECT st.niagara_station_name, p.niagara_history_name, g.gap_start, g.gap_end,
       round((EXTRACT(EPOCH FROM (g.gap_end - g.gap_start)) / 3600)::numeric, 1) AS hours
  FROM bas_data_gaps g
  JOIN bas_points p USING (point_id)
  JOIN bas_stations st USING (station_id)
 WHERE g.detected_at >= '2026-11-19'
 ORDER BY hours DESC;
```

**Confirming it on production** (read-only, as the administrator - steps 2-4
of the re-run below get you a connection):

```sql
-- The grant now (true since the hand grant on 19 November).
SELECT has_sequence_privilege('bas_collector', 'public.bas_data_gaps_gap_id_seq', 'USAGE');
-- The passes that died: rows left `running`, by station, first and last.
SELECT station_id, count(*), min(started_at), max(started_at)
  FROM bas_ingest_runs WHERE status = 'running' GROUP BY station_id;
-- Gaps the collector inserted on Azure. None between the move and 19 November
-- if the grant was never there.
SELECT min(detected_at), max(detected_at), count(*)
  FROM bas_data_gaps WHERE detected_at > '2026-09-29';
```

The `running` rows from those thirteen days stay `running` until somebody
closes them; Collection Health lists them as they are, which is the truth. To
close them, a data change on production and the owner's call:

```sql
UPDATE bas_ingest_runs
   SET status = 'failed', finished_at = started_at,
       errors = '[{"stage": "pass", "error": "the pass died on a refused write (permission denied for sequence bas_data_gaps_gap_id_seq), 2026-11-06 to 2026-11-19; closed by hand"}]'
 WHERE status = 'running' AND started_at < '2026-11-19 12:00-05';
```

### Re-run after a migration

**When.** Any of: a migration that recreates a table the collector writes has
deployed (the guard test's message sent you here); the script gained a grant
and production has not had it yet (this change, 2026-11-19); the collector
refuses with `PrivilegesMissing`. One missing grant can stop every pass, as 6-19
November showed.

**What the re-run does.** Re-asserts the allowlist, refuses an unclassified
`bas_*` object or an unlisted sequence on a granted table before touching
anything, never widens a table grant, and proves the boundary before it
finishes. **Without `-v pw` it does not touch the password** - which is the
point: the collector's password lives only in the office PC's
`C:\dev\bas-collector\.env`, not in Key Vault, so a re-run that rotated it
would stop collection until somebody edited that file. Nothing restarts.

**Which machine.** A Windows laptop with this repository on an up-to-date
`main`; `az` signed in as a person who can create firewall rules on the server
and read secrets in the vault (the platform owner can); PostgreSQL's own
`psql` 15 or newer at `C:\Program Files\PostgreSQL\17\bin\psql.exe`. The same
route as *Analyze answers "permission denied" for every question* → *Re-run
after a migration*, with one URL instead of two.

**The firewall.** Yes, a rule is needed: the server takes connections only
from addresses its firewall rules name. Add a temporary rule and delete it at
the end, even if a step fails.

Every step runs in **one** Windows PowerShell window, in order. Nothing below
prints a password or a URL. Do not run it under `Start-Transcript`.

1. **The repository, up to date.**

   ```
   cd C:\Users\<you>\phb-platform
   git checkout main
   git pull --ff-only
   Select-String -Path .\scripts\setup-bas-collector-role.sql -SimpleMatch -Pattern "('bas_data_gaps_gap_id_seq')"
   ```

   One line printed. Nothing printed means this checkout predates the fix:
   pull again, or merge it first.

2. **Names.**

   ```
   $psqlExe = "C:\Program Files\PostgreSQL\17\bin\psql.exe"
   $server  = "phbplat-prod-pg-ovwzv7"
   $vault   = "phbplat-prod-kv-ovwzv7"
   $rule    = "laptop-collector-grant"
   $rg      = az postgres flexible-server list --query "[?name=='$server'].resourceGroup" -o tsv --only-show-errors
   "resource group: $rg"
   & $psqlExe --version
   ```

   The production resource group's name, and `psql (PostgreSQL) 17.x`. An empty
   resource group: `az login` to the right account, then again.

3. **A temporary firewall rule for this laptop.**

   ```
   $ip = (Invoke-RestMethod -Uri "https://api.ipify.org").Trim()
   az postgres flexible-server firewall-rule create -g $rg -s $server -n $rule --start-ip-address $ip --end-ip-address $ip -o none
   az postgres flexible-server firewall-rule list -g $rg -s $server --query "[?name=='$rule']" -o table
   ```

   One row, your address at both ends. `-s` is the server and `-n` the rule.

4. **The administrator's URL, into a variable, not onto the screen.**

   ```
   $adminUrl = az keyvault secret show --vault-name $vault --name DATABASE-URL --query value -o tsv --only-show-errors
   "admin URL read: $($adminUrl -like 'postgresql://phbplatadmin:*')"
   ```

   `True`. `DATABASE-URL` is the administrator's URL the template writes - the
   same login the deploy runs migrations as, which matters: the default
   privilege the script sets covers sequences created by the login that runs
   it. `False` or `ForbiddenByRbac`: your account cannot read the vault.

5. **Before changing anything: what the role holds.**

   ```
   & $psqlExe $adminUrl -X -At -c "SELECT has_sequence_privilege('bas_collector','public.bas_data_gaps_gap_id_seq','USAGE'), has_table_privilege('bas_collector','public.bas_data_gaps','INSERT')"
   ```

   `t|t` since the hand grant of 19 November; `f|t` is the outage. A timeout is
   the firewall: give step 3 a minute, or your address changed.

6. **Re-run the script, without a password.**

   ```
   & $psqlExe $adminUrl -X -f .\scripts\setup-bas-collector-role.sql
   "psql exit code: $LASTEXITCODE"
   ```

   Among the output, three `NOTICE` lines - `Gate passed: 30 bas_* object(s)
   present, 13 read-write (6 written by the collector), 7 read-only, 10
   withheld, 8 sequences.` (the first number grows with later migrations),
   `Granted: read-write on 13 tables, read-only on 7 objects, usage on 8
   sequences; withheld 10 by name.` and `bas_collector: writes bas_* data,
   reads credentials and views, refused everywhere else. OK.` - then *Re-asserted
   role bas_collector on this database. Its password was NOT changed*, and
   `psql exit code: 0`.

   If the gate refuses, nothing was granted or changed: *Unclassified bas_\*
   object(s)* means this checkout is older than production's migrations (step
   1); *Listed object(s) not found* or *Migration(s) … are not applied* means
   production has not applied a migration yet (let the deploy finish);
   *Sequence(s) owned by a collector table but not in collector_seq* means a
   migration added a serial column - add it to `collector_seq`, merge, come
   back. *bas_collector does not exist on this server yet* means this is the
   wrong server or database.

7. **Prove it.**

   ```
   & $psqlExe $adminUrl -X -At -c "SELECT has_sequence_privilege('bas_collector','public.bas_data_gaps_gap_id_seq','USAGE'), has_table_privilege('bas_collector','public.bas_data_gaps','INSERT'), (SELECT count(*) FROM pg_default_acl d CROSS JOIN LATERAL aclexplode(d.defaclacl) a WHERE d.defaclobjtype = 'S' AND a.grantee = 'bas_collector'::regrole AND a.privilege_type = 'USAGE')"
   ```

   `t|t|1`: the grant, the table grant, and the default privilege. Then, on the
   office PC, `python -m collector check` (a 2026-11-19 collector) reads
   *role 'bas_collector' holds every privilege a pass needs*. The collector's
   own URL is never needed here; its password did not move.

8. **Clean up - always, even if a step above failed.**

   ```
   az postgres flexible-server firewall-rule delete -g $rg -s $server -n $rule --yes
   az postgres flexible-server firewall-rule list -g $rg -s $server --query "[?name=='$rule']" -o tsv
   Remove-Variable adminUrl
   ```

   The list prints nothing. Close the window.

---

## Collection Health says the collector has not reported a completed pass since …

**Symptom.** A maroon banner at the top of Collection Health, above the tiles
and under every project, building and JACE filter: *The collector has not
reported a completed pass since 6 Nov, 9:15 AM (13.0 days ago; it runs every 15
minutes). Readings may still be arriving for some points; that does not mean
every point is being collected.* Or: *The collector has never reported a
completed pass.*

**Cause.** The newest run row the collector closed as `ok` or `partial` is more
than two polls (30 minutes) old, across every station you may see, whatever is
filtered; or there has never been one. Shown only while at least one active
station has `connection_mode = 'direct'` - with nothing to collect it says
nothing. A `running` row is a pass that never finished and does not count; a
`failed` row collected nothing and does not count.

It reads completed passes, not the newest reading, because of 6-19 November
2026: every pass died partway on one refused write, the points ahead of it kept
writing, and *Since newest reading* stayed green for thirteen days. The run
table beside it says which kind of silence it is:

- **No new rows at all** - the collector host is off, asleep, or the scheduled
  task is disabled, or the host cannot reach the database (its own log has it).
- **`failed` rows with no station** - every pass is refused at the start: stage
  `schema` (*the platform database is behind*), `privileges` (*The collector
  stops on "permission denied"*, above) or `targets`.
- **`running` rows** - every pass is dying partway: a collector from before
  2026-11-19 hitting a database error. Update it; then the error shows as
  `WRITE FAILED` and the pass finishes.

**Fix.** On the collector host: `Get-ScheduledTaskInfo 'BAS Collector Sync'`,
then `python -m collector check`, then phb-bas `RUNBOOK.md` → *Collection has
stopped*. The banner clears on the screen's next refresh after the collector
completes a pass - within fifteen minutes of the fix.

**Related: an empty run list under a filter.** *No collector runs in the last 7
days. The most recent one for <selection> was …* counts only runs of that
selection's own stations (2026-11-19). A run with no station - a pass refused
before it reached any - is still listed under every filter, but it no longer
stands in as a building's most recent run: before the fix a project whose
station had never been collected read *The most recent one was 18 September*,
which was a refused pass from the office PC's first weeks, copied into Azure by
the migration. *The collector has never recorded a run against <selection>*
for a station that should be collected means the collector is not reaching it:
check it is `direct`, has a login (Settings), and that passes are not dying
before they get to it - stations are collected in `station_id` order.

---

## The deployed Settings tab cannot store a station login, and the deployed Analyze tab says it is not configured

**Symptom.** In production, Settings → a station → *Set login* is refused
naming `BAS_CREDENTIAL_KEY`, and `/bas/analyze` shows *Analyze is not
configured on this server*. Every other BAS screen works. Locally both work.

**Cause, as of 2026-10-01.** The template now carries `BAS_CREDENTIAL_KEY`,
`BAS_CREDENTIAL_KEY_VERSION` and `ANTHROPIC_API_KEY` - the first and last
from Key Vault by reference, each behind a boolean parameter - but the two
secret VALUES are set in the vault by hand and the parameters default to
false, so a deployment that has not had those steps done still shows exactly
this. `BAS_ASK_DATABASE_URL` is wired the same way since 2026-10-13
(`basAskDatabaseUrlInKeyVault`), so the Analyze half of the symptom needs
that third secret and flag as well. Both features
read their variables lazily and say which one is missing, which is why the
rest of the module is unaffected. The steps are *Secrets set by hand in Key
Vault* and `infra/README.md`. Before 2026-10-01 none of the three was in the
template; that was recorded here on 2026-09-29 so it was not mistaken for a
fault.

**As of 2026-10-21 neither half of the symptom is the state of production.**
All three secrets are set, the flags are on, the deployed Settings tab decrypts
the stored JACE credentials and the deployed Analyze tab answers questions.
Seeing either message now means a flag went back to false or the revision
predates the deployment that turned it on - *Secrets set by hand in Key Vault*
has the per-symptom checks.

**What that job had to get right, and did.** The credential rows the migration above
carries were encrypted on the office PC under *its* `BAS_CREDENTIAL_KEY`, key
version 1. The platform in Azure can only decrypt them with the **same** key -
and so can the collector, wherever it runs. So either the office PC's key goes
into Key Vault as the production key, or the two station passwords are
re-entered through Settings once a different key is set (each save re-encrypts
under the current key and stamps its version; *Station credentials, and the
one secret that lives in two places* has the rotation steps). A key that
matches nowhere leaves the rows undecryptable and collection stops. The first
route is the one that was taken: the office PC's key is the vault value, and
the deployed panel decrypts the rows. For
Analyze (done 2026-10-13): the key from the Anthropic Console, and the `bas_analyze` role on
the Azure database - `scripts/setup-bas-analyze-role.sql` from any psql
(the Cloud Shell included), or `npm run bas:analyze:role` with
`DATABASE_URL` set to the production admin URL - then the URL as
`BAS-ASK-DATABASE-URL` in the vault: *The Analyze database URL, the same
way*.

---

## A cold start takes about 30 seconds

**Symptom.** The first page after the site has been idle takes far longer
than a page normally does; once it answers, everything is fast again.

**Cause.** Scale to zero, and nothing else. `appMinReplicas` is 0 by default
(`infra/main.bicep`, deliberately; `minReplicas` until 2026-11-12), so five
minutes after the last request (`cooldownPeriod` 300) KEDA deactivates the
only replica, and the next request waits while Container Apps starts one.
**The live app has kept one replica warm since 2026-11-12** (`appMinReplicas`
1 in the parameters file, after a by-hand change - *A template what-if shows
the container app losing a secret…*, the 2026-11-12 record), so this symptom
is not seen while that holds. Measured on 2026-09-30 with one timed
request to `/api/health` from a scaled-to-zero state, against the platform's
own event timestamps:

| Step | Elapsed |
|---|---|
| Request sent | 0 s |
| KEDA activates, replica scheduled to a node | 1.5 s |
| Platform sidecar containers started | 9.5 s |
| Web image pulled (cached, 134 ms) and container started | 16.5 s |
| Next.js "Ready in 280ms" | 18 s |
| Readiness probe passes, ingress endpoint updated, response served | 30 s |

**What it is not.** Not a slow boot — Node is listening 1.7 s after its
container starts, and the 102 MB image is cached on the node. Not a probe
retrying — no `ReplicaUnhealthy` event appears at any startup; the only ones
in the log follow `StoppingContainer` at scale-down. Not the database or
Graph — warm, every route answers in about 150 ms.

**How to see it.** The system log:
`az containerapp logs show -n phbplat-prod-app -g <rg> --type system` shows
`KEDAScaleTargetActivated`, `AssigningReplica`, `ContainerStarted` and
`ImagePulled` with timestamps; the console log has Next's *Ready in* line.
Log Analytics (`ContainerAppSystemLogs_CL`, `ContainerAppConsoleLogs_CL`)
holds the same for the last 30 days. The ingress `ResponseTime` and
`Requests` metrics do NOT record the cold-start request, so they read
healthy across a cold start — measure with a timed request instead.

**The readiness probe was the one lever, and it was pulled.** The probe's
`initialDelaySeconds` went from 5 to 1 and `periodSeconds` from 10 to 2 on
2026-09-30: the gate between "listening" and "served" was 8 to 12 of the
30 s, and `/api/health` touches nothing, so probing every 2 s costs nothing.
**It reached production on 2026-10-13, not on the 30th**: the deploy workflow
keeps the running revision's probes, so the change sat in the template until the
next template deployment carried it - see *A template deployment fails
activation* for why the two paths each own half of the app.
The remaining 16 s of scheduling and sidecars belongs to the Consumption
platform; a Dedicated workload profile or `appMinReplicas: 1` are the only
things that remove it, and the cost of the latter is in *Keeping one replica
warm* below.

**If a load ever takes minutes rather than 30 s**, the cold start is not the
cause. Two things to check: a request that landed in the scale-down window
(after `StoppingContainer` the dying replica keeps failing readiness for
about 30 s, and a request routed to it waits on the ingress), and an expired
session, which adds the Entra sign-in bounce on top.

---

## Keeping one replica warm — what `appMinReplicas: 1` costs

**Where it stands.** The live app has run with `minReplicas` 1 since a
by-hand change on 2026-11-12 (*A template what-if shows the container app
losing a secret…*, the 2026-11-12 record), and the parameters file carries
`appMinReplicas: 1` so a template deployment keeps it. The figures below are
what that costs; whether always-on is intended is a decision to confirm with
Jim, and `appMinReplicas: 0` in the parameters file is the way back.

Consumption billing in eastus2, from the retail price list (2026-09-30): a
vCPU-second is $0.000024 active and $0.000003 idle; a GiB-second is $0.000003
whether active or idle; each subscription gets 180,000 vCPU-seconds and
360,000 GiB-seconds free per month. This app is 0.5 vCPU and 1 GiB.

A replica that exists all month (2,628,000 s) and is idle for nearly all of
it bills about **$3.94 for vCPU and $7.88 for memory, $11.83 before the free
grant and about $10 after it** — the grant is worth 100 hours of this
container. If it were active every second the vCPU line would be $31.54 and
the month about $39, which is the ceiling, not the expectation: "active"
means processing a request, and this app is idle between polls.

**Against today's usage.** The `Replicas` metric
(`az monitor metrics list --metric Replicas --interval PT1H`) summed to
**10.2 replica-hours over the 30 days to 2026-09-30** — 49 hours with a
replica, never more than one — which sits entirely inside the free grant, so
the app's compute currently costs nothing. The budget's month-to-date spend
for the whole resource group was $12.03 on the same day, nearly all of it the
Postgres Flexible Server. One warm replica therefore adds roughly $10 a month
and about doubles the bill; it buys back the 30 s cold start for every first
visit after a five-minute gap.

---

## The database is unreachable

**Symptom.** Every page returns the generic error boundary. The log carries
`"event":"admin.route_failed"` or a Prisma error, and the message names one of
the codes below.

| Error | Cause | Fix |
|---|---|---|
| `P1000: Authentication failed` | Wrong username or password in `DATABASE_URL`. | Verify with `psql` directly: `psql -U postgres -h localhost -d postgres -c "select 1"`. If `psql` also fails, the credential is wrong — not the application. If the password contains `@ : / ? # [ ] %` or a space, it must be percent-encoded in the URL. |
| `P1001: Can't reach database server` | Postgres is not running, or is not listening on the configured host and port. | On Windows: `Get-Service postgresql*` and start it. Confirm the port with `psql -p 5432`. |
| `P1003: Database does not exist` | The database was never created. Migrations do not create it. | `createdb phb_platform` (and `phb_platform_test`). |
| `P2024: Timed out fetching a connection` | The pool is exhausted. In development this is usually a dev-server reload leak. | The client is cached on `globalThis` in non-production for exactly this reason — see `lib/db/client.ts`. If it recurs in production, raise the pool size or look for a query that never finishes. |
| `too many clients already` | Postgres `max_connections` reached across all applications. | Reduce the pool, or raise `max_connections` and restart Postgres. |

**Health check, fastest path:**

```bash
psql "$DATABASE_URL" -c "select count(*) from employees;"
```

If that works and the application still cannot connect, the application is
reading a different `DATABASE_URL` than you are — check `.env.local` versus the
deployed configuration.

---

## "audit_events is append-only" errors

**Symptom.** A write fails with
`audit_events is append-only; UPDATE is not permitted` (or `DELETE`) — that is
the wording in `psql` and in the PostgreSQL log. **Through the application it
reads differently:** since Prisma 7.10 (2026-11-18) the error is `P2003` with
the message *"Foreign key constraint violated on the (not available)"*, and the
trigger's own sentence is in the error's
`meta.driverAdapterError.cause.originalMessage`, beside `originalCode: "23001"`.
A P2003 whose model is `AuditEvent`, or that comes from deleting an employee, is
this entry, not a missing foreign key.

**Cause.** A database trigger refuses `UPDATE` and `DELETE` on `audit_events`,
raising SQLSTATE 23001 (`restrict_violation`), which Prisma's pg adapter maps
to P2003. This is deliberate — see the `20260814000100_audit_append_only`
migration.

**The most common way to hit it is deleting an employee.** The audit foreign
keys are `ON DELETE SET NULL`, so removing an employee row tries to rewrite
audit history and is refused.

**Fix.** Do not delete employees. Disable them:

Admin → the employee → **Disable account**. That also bumps
`sessions_valid_after`, so the person is rejected on their very next request
rather than at next sign-out.

If a row genuinely must be removed — a GDPR-style erasure, say — that is a
deliberate, specified task, not an incidental fix. It requires dropping the
trigger, making the change, recording why, and recreating the trigger in one
transaction.

---

## Someone was revoked but still has access

**Symptom.** An admin removed a grant, and the person reports they can still
open the module.

**Expected behavior.** Revocation is immediate. Grants are read from the
database on every request and are deliberately never stored in the session
token. The next request returns `404`.

**Therefore, if it persists, it is not a stale session.** Check in order:

1. Was the grant actually removed?
   ```sql
   SELECT * FROM module_grants WHERE employee_id = '<id>';
   ```
2. Is the person hitting a cached page rather than the server? Ask them to hard-
   reload. Module pages are `force-dynamic`, so this should not happen.
3. Is there a second employee row for the same person? This is possible only if
   a row was created by hand. Key is `entra_oid`, not email.
   ```sql
   SELECT id, email, entra_oid FROM employees WHERE email ILIKE '%name%';
   ```

**What is *not* the fix:** forcing a sign-out. If a sign-out were needed, the
grant would be baked into the token, and that is exactly what this design
avoids.

---

## npm install warns about install scripts

**Symptom.** `npm install` prints
`npm warn allow-scripts N packages have install scripts not yet covered by allowScripts`,
and afterwards Prisma or Vitest fails with a missing binary.

**Cause.** npm 11 does not run package install scripts unless they are approved.
Prisma's query engine, esbuild and sharp all need theirs.

**Fix.** The approvals are pinned in `package.json` under `allowScripts` and are
committed, so this should not happen on a clean clone. If it does — after adding
a dependency, say:

```bash
npm approve-scripts <package-name>
```

Then commit the `package.json` change. Do not disable the check globally.

---

## `npm audit` reports findings that no upgrade removes

**Symptom.** `npm audit` reports a high-severity finding in `postcss` and a
moderate one on `next` because of it. `npm audit fix` does not clear them, and
`npm audit fix --force` offers to fix them by installing **`next@16`**.

**Cause.** Known and accepted. It is not reachable, and the fix npm proposes is
a major version of Next, off the decided stack.

*`postcss@8.4.31` (nested under `next`).* Next 15.5.x pins this exact version
inside its own `node_modules`; 15.5.29 still does. It **is** in the standalone
runtime image — the file tracer copies it — so do not argue it away as
build-stage-only. What was checked instead (2026-09-23, re-checked on 15.5.29
on 2026-11-18): every file in the shipped `next/dist` that requires `postcss`
is under `build/webpack/`, `esm/build/webpack/` or `compiled/` (the CSS
loader, the CSS minimiser, `cssnano`, `postcss-preset-env`), which is
`next build` tooling that the request-serving code does not load. The
`postcss` our own server bundles reach is the one `sanitize-html` uses to
parse `style` attributes, and Node resolves that from the **top-level** copy,
which is a current version outside the advisory range. Check with
`npm ls postcss --all`: the nested copy shows under `next`, the top-level copy
under `@tailwindcss/postcss` and `sanitize-html`.

**Why not an `overrides` entry.** An override forcing a `postcss` version Next
has not tested would make the audit read clean while leaving the question of
whether `next build` still works to whoever next deploys. A finding someone
can read about here is better than a finding hidden behind an override.
**Do not add `overrides` for it.**

**Fix.** None needed. Re-check when Next is next upgraded:

```bash
npm view next@<version> dependencies.postcss
```

When a 15.5.x release moves its nested `postcss` past 8.5.22, take it and
delete this entry.

**The Prisma half of this entry is closed (2026-11-18).** Until then the
entry also accepted `mysql2`, `deepmerge-ts`, `@prisma/config` and `prisma`,
with `npm audit fix --force` offering `prisma@6.19.3` — a major version down,
refused. Prisma **7.10.1** moved `mysql2` to 3.24.4 and `deepmerge-ts` to
8.0.2, which was the condition written here for taking it, and the pins went
from 7.9.1 to 7.10.1 the normal way. The same change took `next` and
`eslint-config-next` to 15.5.29 (clearing the critical image-optimisation RCE
with SVG input, GHSA-2464-fhr4-w9xw) and `zod` to 4.6.7. All three are exact
pins in `package.json`, which is why `npm audit fix` never moves them even for
a patch: a pinned package is bumped by editing the pin, and that is not a
breaking upgrade.

**What did change on 2026-09-23.** `next` and `eslint-config-next` went
from 15.5.23 to 15.5.26, clearing two Next advisories that *were* reachable —
an unauthenticated image-optimisation vulnerability with hostile AVIF input,
and a Windows-only path traversal that applied to `next dev` on a developer
laptop — and moving `sharp` to 0.35.4. `sharp` **is** in the standalone
runtime image; the `/_next/image` route is outside the login gate by design
(the middleware matcher excludes it), and the change-order attachment routes
serve vendor-supplied bytes with the vendor's content type. Keep Next current
for that reason. `fast-uri`, `js-yaml` and `vitest` were patch-bumped the same
day; all three are development-only.

---

## A download from the platform shows no file size or progress

**Symptom.** Downloading an attachment, a report PDF or an inline image shows
an indeterminate progress bar or "unknown size". `curl -sD - -o /dev/null`
against the route shows `Transfer-Encoding: chunked` and no `Content-Length`,
although the route's code sets one.

**Cause.** Since Next **15.5.29** (taken 2026-11-18) Next removes
`Content-Length`, `Content-Encoding` and `Transfer-Encoding` from **every**
App Router route-handler response (`FORBIDDEN_HEADERS` in
`next/dist/server/send-response.js`). It is Next's fix for routes that forward
a `fetch()` response whose body was decompressed on the way in, and it applies
to all routes, not only those. The three routes that set a length — the
report PDF, the change-order attachment download and the inline-image route —
still set it, and Next discards it. The body is the complete file; only the
size hint is gone.

**Fix.** None needed. A file that arrives **short** is a different fault.
`tests/bas-reports-pdf.test.ts` and `tests/mail-inline-images.test.ts` call
their handlers directly, so they still see the header the code set, and they
compare the bytes; Next's stripping happens after the handler and no test
sees it.

---

## `next build` warns about CompressionStream in the Edge Runtime

**Symptom.** A clean `next build` prints, twice:

```
./node_modules/jose/dist/webapi/lib/deflate.js
A Node.js API is used (CompressionStream at line: 10) which is not supported in the Edge Runtime.
```

once for `CompressionStream` and once for `DecompressionStream`, with an import
trace running `next-auth` → `@auth/core/jwt.js` → `jose` → `jwe_decrypt.js` →
`deflate.js`. The build then says `✓ Compiled successfully` and exits 0.

It only appears on a **cold** build. `.next` caches the middleware compilation,
so a second `next build` prints nothing and the warning looks like it went away.
`rm -rf .next` brings it back. Do not read its absence as a fix.

**This is expected. Nothing is wrong. Do not spend a day on it.**

**Cause — two separate things, both benign.**

*One:* the message is misfiled. `CompressionStream` is a WHATWG web API, not a
Node.js API. It is on a hardcoded deny list in
`next/dist/shared/lib/constants.js` (`EDGE_UNSUPPORTED_NODE_APIS`), which is a
hand-maintained list of global *names* — it also contains `DomException`, which
is not the real global (`DOMException`). The check is a static scan for an
identifier, not a reachability analysis.

*Two:* the list is nevertheless right that the global is missing. Evaluated
inside Next's own middleware sandbox:

```bash
node -e "const {EdgeRuntime}=require('next/dist/compiled/edge-runtime');
const rt=new EdgeRuntime();
console.log(rt.evaluate('typeof CompressionStream'))"   # undefined
```

So the warning is accurate about availability. It is wrong only about whether
that matters, and it is wrong about that because the code is never reached.

**Why it is unreachable.** `jose` calls `compress()` / `decompress()` on exactly
one condition — `joseHeader.zip === 'DEF'`:

- **Encoding.** `@auth/core/jwt.js` `encode()` sets
  `.setProtectedHeader({ alg, enc, kid })`. It never sets `zip`. Our session
  cookies cannot carry it.
- **Decoding.** In `jose/dist/webapi/lib/jwe_decrypt.js` the `zip === 'DEF'`
  branch sits *after* `await decrypt(encEntry, cek, ciphertext, iv, tag,
  additionalData)`. The protected header is the AAD, so a tampered `zip` fails
  the authentication tag and throws before the branch is reached. Producing a
  token that gets that far requires `AUTH_SECRET` — and anyone holding
  `AUTH_SECRET` can mint any session they like, which makes compression the
  least of it.

**Import is not evaluation.** In the built bundle (`.next/server/middleware.js`)
the reference lives inside a function body:

```js
function dx(a){if(void 0===globalThis[a])throw new cr(`JWE "zip" ... requires the ${a} API.`)}
async function dy(a){dx("CompressionStream");let b=new CompressionStream("deflate-raw"); ...}
```

Loading the module does nothing. And `jose` feature-detects first, so even in
the impossible case the result is a thrown `JOSENotSupported`, not a
`ReferenceError`.

**Can it break production on Azure?** No, on three counts.

1. The branch cannot be entered without our own signing secret.
2. If it somehow were, Auth.js fails closed: `@auth/core/lib/actions/session.js`
   catches any decode error, logs `JWTSessionError`, clears the session cookie
   and returns no session. `req.auth` is `null`, and `middleware.ts` redirects to
   `/signin`. There is no crash and no auth bypass.
3. It is a compile-time warning. `next build` exits 0, so CI's `npm run build`
   step is green and the container image builds and boots as normal.

**The fix, and why it is not worth taking.** There are three, and all cost more
than the warning does:

| Option | Why not |
|---|---|
| Build with `--turbopack` | Verified: it silences the warning because Turbopack does not implement this check — not because anything changed. The same code ships (middleware went 86.9 kB → 91.7 kB). Swapping the bundler under a verified build to hide one line is the wrong trade. |
| `ignoreWarnings` in `next.config.ts` | Suppresses the whole class, so the next Edge warning — one that might be real — disappears silently too. **UNVERIFIED**: not tested here. |
| Import `jose` by subpath to skip `deflate.js` | The import is inside `@auth/core/jwt.js`, which imports the `"jose"` barrel. We do not control it. This needs a patched dependency for a warning that changes nothing. |

The correct action is to leave it alone and read this entry instead.

**What would reopen this.** Any one of:

- Auth.js starts setting `zip` on the protected header in `encode()` — check
  `@auth/core/jwt.js` after a `next-auth` upgrade.
- The platform begins decrypting a JWE minted by something other than itself
  (a partner token, a Graph-issued JWE), where the header is no longer ours to
  guarantee.
- The warning changes to naming a global that is genuinely reached at module
  load, i.e. it appears with `✗` rather than alongside `✓ Compiled successfully`.

Observed on `next@15.5.23`, `next-auth@5.0.0-beta.32`, `jose@6.2.8`, 31 August
2026. Everything above was read from the installed source or evaluated, not
inferred from documentation.

---

# Home

## "You were last here …" is missing from the greeting

**This is normal for a while, and for most people.** The greeting is dated
from `employees.previous_active_at`, which is NULL for every row that existed
before `20260918160000_add_employee_activity_anchor`, and for everyone on their
first active day. Home says **nothing** about a previous visit in that case —
no blank line, no epoch date, and no "this is your first time here", which
would be a false claim about everybody whose row predates the columns.

It fills itself in on each person's **second active day**: the first
deliberate page load on a new calendar day copies `last_active_at` into
`previous_active_at`, and from then on the greeting reads "You were last here
yesterday at 4:52 PM" and the digest is headed with the same words.

To see who is in which state:

```sql
SELECT email,
       last_active_at     AT TIME ZONE 'America/New_York' AS last_active_et,
       previous_active_at AT TIME ZONE 'America/New_York' AS anchor_et,
       last_login_at      AT TIME ZONE 'America/New_York' AS last_login_et
FROM employees
ORDER BY last_active_at DESC NULLS LAST;
```

- `last_active_at` **NULL for everyone** who has used the platform today — the
  migration is not applied to this database, or the guard is not recording.
  See *The greeting never changes* below. (A missing column fails every page
  load with `column employees.last_active_at does not exist`; that is louder
  than this symptom and points at the same fix.)
- `last_active_at` set, `previous_active_at` **NULL** — first active day.
  Correct. Tomorrow's first page load fills it in.
- Both set — the greeting is showing. If it is not, read
  `app/(platform)/page.tsx` for `lastHere !== null`.

Note the last column. `last_login_at` is **authentication**: when the current
session was issued. It is not read by Home any more, and it should not be
used to answer "when were they last here" — a session lasts days.

---

## Home says "You were last here …" for a moment nobody was here

Three different causes, told apart by *what* time it names.

**It names a few seconds ago, and the digest is empty for everyone.** The
anchor is being read from the live value. `lib/home/service.ts` must select
`previousActiveAt` and never `lastActiveAt`; `tests/activity.test.ts` asserts
the word `lastActiveAt` appears nowhere in that file or in the page. This is
the silent-empty-digest bug the whole two-column design exists to prevent —
the window collapses to zero and the page looks completely normal — and the
database also refuses the write that produces it: `previous_active_at` must be
strictly earlier than `last_active_at`
(`employees_previous_active_before_last`). If `activity.record_failed` with
code `23514` appears in the logs, the rollover in `lib/activity/rollover.ts`
is handing the anchor the new value. It was mutated to do exactly that on
2026-09-18; eight tests failed and the constraint fired on every rolled write.

**It names 11:59 PM, or the small hours, when the person went home at five.**
A background request is being counted as activity. Collection Health, the
Point Explorer and the mailbox workspace each poll their API route every
minute while the tab is visible, and `<Link>` prefetches pages on hover; none
of those may count. Two rules keep them out, and each has a test:

- **Polls go to `/api/*`, and only a request for a page counts.** The
  middleware stamps `x-phb-page-request` from the pathname
  (`stampPageRequest` in `lib/activity/rollover.ts`) and the guard reads
  only that stamp. The rule is the path and nothing else: Next.js hides its
  own router headers (`rsc`, `next-router-prefetch`) from **both** the
  middleware and a page's `headers()`, and `sec-fetch-mode` is `cors` for a
  soft navigation and a poll alike — measured over a socket in
  `tests/middleware-http.test.ts`, which is what found the first version out.
  If a new screen polls something that is *not* under `/api/`, that is the
  bug; move the poll, do not widen the rule.
- **Prefetches never reach a page, and the shell does not record.** A
  prefetch of a dynamic route renders nothing unless a `loading.tsx` sits
  below it, and where one does (`/admin`, `/admin/audit`) the render stops at
  that boundary — the shell runs, the page does not. `AppShell` is the one
  caller passing `recordActivity: false`; every page's own guard call
  records. Adding a `loading.tsx` is fine; adding one so that a *page*
  renders during a prefetch is not, and the end-to-end prefetch tests are
  where that would show.

*An idle tab polling across midnight* in `tests/activity.test.ts` is the
symptom as a test.

**It names a time four hours off.** Something is formatting in the server's
zone. Every time on Home is rendered in `APP_TIME_ZONE` explicitly, because
Home is a server component and the container runs in UTC — "yesterday at 4:52
PM" would otherwise read "8:52 PM" in production. Do not call
`toLocaleTimeString()` without a `timeZone` anywhere on this page.

---

## The greeting never changes, or says the same day for weeks

**Symptom.** "You were last here on Monday 14 September" is still on screen
on Friday, for somebody who has used the platform every day.

**If it says "Last signed in"** — that is the old wording, and the build is
from before this change. The old greeting was dated from `previous_login_at`,
the sign-in before the current one, and a session lasts days: somebody who
never re-authenticated saw the same date all week. That is precisely why the
activity columns exist.

**If it says "You were last here"** and still does not move:

1. `npx prisma migrate status` — `20260918160000_add_employee_activity_anchor`
   must be applied to **this** database. A migration is applied per database:
   `npm run db:test:setup` reaches only the test database, and the development
   one needs `npx prisma migrate deploy` as well.
2. Look for `activity.record_failed` in the logs. The write is swallowed on
   purpose — a broken activity write must never cost a page — so a failing one
   is a log line, not an error page. The `reason` field says why.
3. Confirm the middleware is running and forwarding its stamp. The guard
   records only when `x-phb-page-request: 1` is on the request, and only the
   middleware writes it. `tests/middleware-http.test.ts` → *activity* proves
   the whole path over a socket; if it passes and production does not, look
   at what sits between the browser and the container app.

The write is throttled: `last_active_at` is updated only when the stored value
is more than five minutes old, so a burst of page loads shows as one write.
That is by design and is not this symptom — the anchor still rolls on the
first load of the next day, because that load is always more than five
minutes after the last one of the day before. (A value written at 11:58 PM
followed by a load at 12:01 AM waits until 12:03 AM, and then anchors at
11:58 PM, which is right.)

---

## Which timezone Home uses, and why it is not UTC

**America/New_York**, for both the day boundary and the words on screen. One
constant, `APP_TIME_ZONE` in `lib/activity/rollover.ts`.

The day boundary decides when the anchor rolls. Midnight UTC is 8 PM in
Cincinnati for half the year and 7 PM for the other half, so a UTC day would
roll while people are still working: somebody active at 7:30 PM and again at
8:30 PM would have their anchor moved mid-evening, and the next morning's
greeting would date from 7:30 PM the night before. The company works in one
zone and the greeting is read in it, so the boundary is drawn in it.

It is not the browser's zone either. The anchor is a stored fact about a
calendar day, and a stored fact cannot depend on which laptop reads it.

The same constant formats the time, so the boundary and the display cannot
disagree, and `greetingFor` — "Good morning" — reads the same clock. Change
the constant and all three move together; `tests/activity.test.ts` pins the
value and the 25-hour fall-back day.

`bas_sites.timezone` is a different thing: it is per building, for rendering
readings, and is not involved here.

---

## The login columns still exist, and what they are now for

`last_login_at` and `previous_login_at` are the **authentication** record:
when this person's current session was issued, and the one before it. They
are written by `lib/auth/signin.ts` exactly as they always were —
`previous_login_at` from the *old* `last_login_at`, before `last_login_at` is
overwritten with `now()` — and `tests/home.test.ts` still asserts that
ordering, because reversing it would leave the log unable to say when the
previous session was issued.

They are no longer read by Home. The admin employee page still shows
`last_login_at` as "Last sign-in", which is what it is.

The activity columns are written by the authorization guard, never by
sign-in: signing in issues a session, and it is the page loads afterwards that
say somebody was here. `tests/home.test.ts` asserts a sign-in leaves both
activity columns NULL.

---

## Home renders but a module card says "Status unavailable"

**This is working correctly.** Home reads two live systems and either can be
down while the other is fine. The card keeps its way in, because the way in is
the point of the card — Home never becomes an error page.

The wording tells you which state it is, and they are not the same:

| Card says | Means | Where to look |
|---|---|---|
| `Mailbox not connected` | No Graph credential configured at all | *The mailbox is not connected* |
| `Status unavailable` | A credential exists and the call failed | `home.change_orders_figure_failed` / `home.bas_figure_failed` in the logs |
| `BAS data unavailable` | The `bas_*` tables are not in this database | *`bas_unavailable` — the BAS tables are not in this database* |
| `Headroom unknown …` | Reached BAS fine; no point has a computable horizon | *Collection Health disagrees with Grafana* |

A figure that cannot be obtained is **never rendered as zero**. "0 drafts
waiting" and "we could not ask Exchange" are opposite claims, and the card
shows no number at all in the second case. If you ever see a Home card showing
`0` while Exchange is unreachable, that is a real bug.

The drafts count is **one** Graph request — `getFolder("drafts")`, which
resolves the well-known alias and returns `totalItemCount`. It deliberately
does not call `listFolders()`; that is the eleven-request folder walk, and Home
needs one number from one folder. See *Why the folder walk is eleven requests*.

---

## The red Change Orders card looks like an alarm

It is not, and the palette is what guarantees it rather than taste.

Red is **identity**, not state. `lib/module-accent.ts` settles red for Change
Orders and cyan for Building Automation, and both appear in the sidebar diamond
and module header already. The semantic tones are teal / orange / maroon —
`--danger` is deliberately maroon, *not* red — so red carries no state meaning
anywhere in this platform.

That only holds while **the fill of these cards never carries a semantic
tone**. State on a Home card is said in words ("3 points at risk"), and a
fault is marked in maroon *on* the fill — a box around the headline
(`app/(platform)/figure-block.tsx`, the `alarm` mark) — never by recolouring
the fill itself. A fill that changed with state would let the red card be read
as an alarm; a maroon box on a cyan card reads as a mark on it. Decorative and
semantic stay disjoint: cyan is never a state, maroon is never decoration.
`tests/home.test.ts` asserts that `app/(platform)/page.tsx` mentions none of
`--phb-teal`, `--phb-orange` or `--phb-maroon`, and
`tests/bas-quiet-ui.test.tsx` asserts the mark appears exactly when the BAS
at-risk count is above zero.

---

## Changing the Home card colours, the shade, or the watermark

Three numbers on this page are **measured, not chosen**. Each has a test, and
each guards a failure that is invisible in a screenshot.

**1. The cards are filled with the INK value, never the bright one.**

| Fill | White on it | |
|---|---|---|
| `--phb-red` | 4.22 | fails AA |
| `--phb-cyan` | 3.47 | fails AA |
| `--phb-red-ink` | 4.81 | passes |
| `--phb-cyan-ink` | 4.82 | passes |

The large number would clear 3:1 on the brights; the status line under it would
not. A card whose headline is legible and whose meaning is not is worse than
one that is simply darker.

**2. The card's shade must DARKEN, never lighten.** This is a correctness rule.
Darkening keeps the plain ink as the lightest pixel on the card, which makes
4.81 / 4.82 a floor that holds everywhere rather than an average.

This one has already failed once, in a way worth knowing about. The shade was
first written as `color-mix(in srgb, var(--card-bright) 15%, transparent)` —
measured, safe as authored, and **unsafe as shipped**. The bundler emits a
no-`color-mix` fallback, and that fallback drops the percentage and paints the
bright hue at *full strength*:

```css
/* what the build actually emitted */
.card--filled:after{background-image:linear-gradient(155deg,var(--card-bright) 0,transparent 62%)}
@supports (color:color-mix(in lab,red,red)){ /* the 15% version */ }
```

Both cards went under AA on any engine taking that path, from a rule that
measured fine in the source. **Check the built CSS, not just the stylesheet:**

```bash
npx next build && grep -o '[^}]*card--filled:after{[^}]*}' .next/static/css/*.css
```

There should be exactly **one** rule and no `@supports` twin.

**3. The watermark opacity is 0.04, and 0.05 is the ceiling.** The binding case
is `--muted` small text over the darkest part of the mark (`#4A1896`) over the
darkest possible ground — all four washes at full strength, which cannot
physically co-occur and is therefore a safe bound:

```
a=0.03  4.71    a=0.04  4.63    a=0.05  4.56    a=0.06  4.48
```

0.06 is the first value that stops being defensible rather than the first that
clearly fails: it measures 4.48 on unrounded floats and 4.51 if the ground is
rounded to 8-bit first, so it sits inside the precision of the method. The test
asserts `opacity <= 0.05` rather than asserting 0.06 fails, because an
assertion either way there would be testing the rounding.

The greeting is `--foreground` at roughly 10:1 and was never the constraint.
**Re-measure against small muted text, not the large type it sits under.**

---

## The watermark is a white square, or the logo has vanished

Home uses `public/phb-logo-mark.png`, **not** `public/phb-logo.png`.

`phb-logo.png` is a 554×554 *palette* PNG with **no alpha channel** — 53.1% of
it is opaque white. Used as a watermark it paints a white square over the
four-light ground instead of reading as atmosphere. `phb-logo-mark.png` is the
same mark with the outer white flood-filled to transparent (interior white
preserved — there turned out to be none, which was checked rather than assumed).

To regenerate it after a logo change:

```bash
node -e "
const sharp=require('sharp');
(async()=>{
const {data,info}=await sharp('public/phb-logo.png').raw().toBuffer({resolveWithObject:true});
const {width:W,height:H,channels:C}=info;
const isWhite=i=>{const o=i*C;return data[o]>246&&data[o+1]>246&&data[o+2]>246;};
const outer=new Uint8Array(W*H),stack=[];
for(let x=0;x<W;x++)stack.push(x,(H-1)*W+x);
for(let y=0;y<H;y++)stack.push(y*W,y*W+W-1);
while(stack.length){const i=stack.pop();
  if(outer[i]||!isWhite(i))continue; outer[i]=1;
  const x=i%W,y=(i-x)/W;
  if(x>0)stack.push(i-1); if(x<W-1)stack.push(i+1);
  if(y>0)stack.push(i-W); if(y<H-1)stack.push(i+W);}
const out=Buffer.alloc(W*H*4);
for(let i=0;i<W*H;i++){const o=i*C,q=i*4;
  out[q]=data[o];out[q+1]=data[o+1];out[q+2]=data[o+2];out[q+3]=outer[i]?0:255;}
await sharp(out,{raw:{width:W,height:H,channels:4}}).png({compressionLevel:9})
  .toFile('public/phb-logo-mark.png');
})();"
```

**Flood fill from the border, never "make all white transparent".** The second
would hollow out any white inside the mark. Re-measure the watermark opacity
afterwards if the new mark is darker than `#4A1896`.

The watermark cannot add a scrollbar or move anything at any width, and that is
structural rather than tuned: it is a `background-image` on a pseudo-element at
`inset: 0`, so it fills the parent's padding box exactly, and a background is
painted rather than laid out. A `background-size` larger than the box is
clipped, not overflowed. The test asserts the rule declares no `width` or
`height` — an `<img>` or a sized block *could* overflow, which is why it is
neither.

---

## Home shows a module with no figure

A granted module with no card builder renders with its name, "No summary for
this module yet", and a working way in. That is deliberate: `getHomeData` maps
over the module registry and falls back to a plain card, so **adding a module
can never produce a Home that silently omits it**. Cards are ordered by the
registry's own `sortOrder`, the same order the sidebar uses, so the two cannot
disagree.

To give a new module a real figure, add a resolver in `lib/home/service.ts`
alongside `changeOrdersCard` and `basCardFor`. Two rules it must follow:

- Convert its own failures into an `unavailable` figure. It must not throw —
  one dead system must not cost the page.
- Return `none` rather than `unavailable` for a real, reachable zero. They are
  different claims and Home renders them differently.

---

## What Home counts, stated plainly

Worth knowing before somebody reports one of these as wrong:

- **"N new messages in the change-order mailbox"** is Inbox traffic since the
  previous active day (`previous_active_at`, the anchor above) — vendor and
  automation mail included. It is *not* mail
  addressed to the person reading it, and the wording says "in the change-order
  mailbox" for exactly that reason. Capped at 50 and rendered as "50+" when it
  reaches the cap; a capped count shown as exact would be a quiet false claim.
- **New BAS gaps** are dated by `detected_at`, never `gap_start`. A gap is
  recorded once it is discovered, so a silence from last month found this
  morning is genuinely new to the reader — filtering on when it happened would
  hide precisely the one worth surfacing.
- **Access changes** are the six actions in `ACCESS_ACTIONS`, targeting the
  viewer, and are phrased in the second person ("You were granted access to
  bas"). Their own mail actions also carry their id and are deliberately
  excluded — they did those, so they are not news.

---

## Rebuilding a development database needs BOTH seeds

**Symptom.** After a reset the platform works and you can sign in, but the
employee list is nearly empty — the sample users are gone. It reads as data loss.

**Cause.** There are two seed scripts, and `migrate reset` runs neither.

| Script | What it creates |
|---|---|
| `npm run seed` | modules, positions, departments, bootstrap admins |
| `npm run seed:dev` | the sample employees used to exercise the admin screen |

Running only the first leaves a correct platform with almost nobody in it.

**Since 17 September 2026 this cannot happen from a reset.** `migrate reset`
reaches only `phb_platform_dev`, which the app never reads, so a reset no longer
empties the list you see at `/admin` — see *Which command touches which
database*. The sequence below is for a **fresh** `phb_platform` on a new
machine, and it starts with `deploy`, not `reset`:

```bash
npx prisma migrate deploy
npm run seed
npm run seed:dev
```

`scripts/bas-import.ts --apply` used to follow, copying readings in from the
standalone `bas` database. The collector writes `phb_platform` directly now, so
the `bas_*` tables fill on their own on the machine that runs it and stay empty
on one that does not — which the BAS screens report as exactly that.

`seed:dev` refuses to run against production twice over — once on `NODE_ENV`,
and again if `DATABASE_URL` does not point at localhost. See *Zero admins after
seeding* for why that second guard is the one that matters.

---

# Change Orders — conversations, sync and reliability (Phase 9)

## A conversation row shows a message count that looks wrong

**Symptom.** A collapsed thread says "4 messages" and expanding it shows four,
but the folder plainly contains more of that conversation.

**Cause, if it ever happens.** Grouping was applied to one page of a folder
rather than to the whole folder. This is the failure the design exists to
prevent, so seeing it means `listConversations` has been changed to page.

**Why grouping collects instead of paging.** A group assembled from one page is
incomplete and *looks complete*: the row does not merely show fewer messages, it
renders a factual claim — "4 messages, newest 08-25" — that is false when the
rest of the thread is on page two. Nor can the partial groups be marked, because
Graph puts no conversation size on a message summary (`conversationIndex` encodes
threading position, not count). The only honest options were "mark every group as
possibly incomplete", which is noise nobody reads, or "collect the folder and
group the complete set". The second was chosen — it is the same collect-then-order
approach `searchMessages` already uses, for the same reason.

So a grouped read has **no cursor**. `nextCursor` is always null and the *Load
older messages* button does not appear. Turning grouping off restores the paged
flat listing, which is the way to page back through a folder that has outgrown
the cap.

**The fix.** Do not add paging to `listConversations`. If a folder is too large
to collect, that is what the truncation banner and the grouping toggle are for.

## "Grouped from the newest 500 messages in this folder"

**Symptom.** An amber banner above a grouped list.

**Cause.** The folder holds more than `MAX_CONVERSATION_MESSAGES` (500) or needed
more than `MAX_CONVERSATION_PAGES` (5) requests. As of Phase 9 the largest folder
in this mailbox holds 17 messages, so nobody has seen this yet.

**What it means, precisely.** The collection carries
`$orderby=receivedDateTime desc` and no `$filter`, so Exchange really does order
it and the messages that did not fit are **the oldest in the folder**. A
conversation can be missing early replies. It cannot be missing its newest
message, which is why the row's date and subject are still trustworthy.

**The search banner is a different sentence and must stay different.** A search
is `$filter=contains(subject,…)`, and Exchange refuses `$filter` with `$orderby`
(`400 InefficientFilter`), so a search's result set comes back in no order at all
— a capped search dropped an *arbitrary* subset and no such reassurance is
available. `truncationNotice()` in `mailbox-client.ts` owns which sentence
applies; a test asserts they are not the same string.

**The fix.** Narrow the search, or switch grouping off to page through the folder.

## Two threads in one folder have the same subject

**This is correct.** `CCHMC Bulletin 12` genuinely contains two conversations
whose subject line is byte-identical:

```
RE: CCHMC Liberty Expansion — Change Order Scope Request — Due 08-11-2026
  AAQk…AHcoEcU5y8FHr_WeTEv1zng=   7 messages   changeorder · Brandon Parker · Horvath, Brian
  AAQk…ADKTXXwiLfdLkdbBoawVZiE=   4 messages   Joel Schriner · Josh Bittner · Erich Knemeyer
```

Two vendors answering the same scope request start two threads. Grouping on
subject would merge 11 messages into one thread with one false count and a
participant list mixing two unrelated conversations. Grouping is on
`conversationId` — the same field Intake 6 matches vendor replies by — and it
separates them correctly.

**Do not "fix" this by grouping on subject.**

## A draft is inside a collapsed thread and I cannot see it

**You can, and this is enforced.** `conversationRows()` emits every draft in a
group whether the group is expanded or not — a collapsed row shows its header,
then its drafts, and states how many read messages it is holding back. Reviewing
drafts is the job the platform exists to do, so a draft folded behind a chevron
is not an acceptable state.

A `tests/mailbox-grouping-ui.test.ts` case fails if a collapsed group ever stops
emitting its drafts.

## "This draft changed in Outlook"

**Symptom.** An amber panel in the editor. Saving and sending are blocked and a
*Reload* button is offered.

**Cause.** The `changeKey` the editor is holding no longer matches the one in
Exchange, so something else wrote to the draft — almost always Outlook, which is
a peer client of the same mailbox and has never heard of our editor.

**This is not preventable and the platform does not pretend otherwise.** Graph
offers no concurrency control worth the name; last write wins. What the platform
does is *notice*, and refuse to be the write that wins over an edit somebody made
deliberately.

**Two things set it,** and the second is the useful one:

1. A save refused by the service with `kind=conflict`.
2. The lock-refresh poll. It already re-reads the draft every 45 s to renew the
   advisory lock, so comparing the `changeKey` on that read costs nothing — and
   it raises the banner while somebody is still typing rather than after they
   have finished a paragraph they are about to lose.

**The fix.** Copy anything still needed out of the fields, then reload. The
button says so when there are unsaved changes; reloading replaces them with what
Exchange holds. There is no merge, and there should not be one.

**Verified against Exchange**, not assumed: a subject-only PATCH does change the
`changeKey` (`…AABNDuK1` → `…AABND+Zx`), and a save carrying the stale key is
refused. See `docs/phase-9-verification.md`.

## Someone else is editing this draft — when does it free?

The advisory lock has a **90-second TTL** and an open editor renews it every
**45 seconds**. The banner now names the wall-clock time it lapses rather than
saying only that saving is blocked.

Those two numbers are a pair and neither is arbitrary. Expiry rather than an
explicit release is what stops a closed tab stranding a draft — a closing tab
never lands its release. Renewing at *half* the TTL is what stops an editor
somebody is actively typing in losing its own lock: one lost renewal — a dropped
request, a throttle, a laptop that slept — still leaves a whole interval.

`tests/draft-locks.test.ts` fails if `LOCK_REFRESH_MS` ever exceeds half of
`LOCK_TTL_MS`.

The lock is a courtesy between colleagues in the platform, not an authorization
boundary. An unlocked draft is writable, and Outlook holds no lock at all.

## The pane says "the mailbox was busy, that took an extra Ns"

**Cause.** Graph throttled one of the requests behind that response, and the
middleware retried it once after honouring `Retry-After`.

**Why it is said afterwards rather than during.** The retry happens *inside* the
single HTTP request the browser made, so there is nothing to stream — by the time
the browser has a response the wait is over. Two separate things cover the two
halves:

- **During**: any request outstanding for more than 2.5 s puts "Still loading —
  the mailbox may be busy" under the list. That is the part the browser can
  actually observe.
- **After**: `withMailbox` runs every mail route inside an `AsyncLocalStorage`
  scope and answers with `x-phb-mail-retried` and `x-phb-mail-retry-wait` when
  something in it was throttled.

**Why `AsyncLocalStorage` and not a counter.** The Graph client is memoised
process-wide, so its middleware instances are shared by every concurrent request.
A module-level counter would attribute one request's throttle to whichever other
request read it next — a pane claiming the mailbox was busy when its own request
sailed through, which is worse than saying nothing.

**If it appears constantly**, the mailbox is genuinely being throttled; see
*Graph throttling* above. Retrying harder is not the answer — throttling
concentrates on one mailbox through one app identity, so a second retry makes it
worse.

## Older messages failed to load and I lost the ones I had

**This was a real defect and it is fixed.** A failed *Load older messages* used
to call `setListError`, which swaps the whole pane for an error state — throwing
away every message already loaded in order to report a failure. The error now
appears beside the button, the loaded messages stay, and the button reads *Try
again*.

The same class of problem existed on the *success* path: a poll re-reads page one,
so in flat mode a poll landing after somebody had paged back would silently
discard those pages. Polling now skips while extra pages are loaded, the same way
it already skips during a search. Reselect the folder to go live again.

## The mailbox pane says "Not connected to the mailbox"

**Three different causes, one state**, deliberately — from the employee's side
they are the same situation and have the same answer, which is Outlook.

| code | cause | fix |
|---|---|---|
| `mail_not_configured` | no `GRAPH_*` credential | *The mailbox is not connected* above |
| `mail_auth_failed` | Entra would not issue a token — an expired local secret, or a misconfigured federated credential after a redeploy | renew it; production must never hold one that expires |
| `mail_access_denied` | the ApplicationAccessPolicy | *`mail_access_denied` — the access policy* above |

What it must never be is a crash or a raw Graph error string. It is a whole-module
state rather than a per-pane one, so three panes do not each report the same
broken credential.

## An error state with no button

**Report it.** Phase 9 treats a dead end as a defect: every error state offers a
retry, a way back, or both. `MailErrorState` takes `onRetry` and `onBack` and
renders whichever it is given — a `not_found` gets the way back rather than a
retry that cannot possibly work, a `mail_busy` gets the retry.

## Re-running the Phase 9 checks

```bash
npx tsx scripts/co-verify-phase9.ts survey
    Read-only. Groups every folder, and checks the grouped and flat listings
    contain exactly the same messages. Prints each folderId.

npx tsx scripts/co-verify-phase9.ts groups <folderId>
    One folder in detail: conversations, participants, and each message in the
    order the expanded pane shows them. Prints draft ids.

npx tsx scripts/co-verify-phase9.ts propagate <draftId>
    Times how long a platform write takes to appear in a folder LISTING.
    ZZTEST only; restores the subject afterwards.

npx tsx scripts/co-verify-phase9.ts conflict <draftId>
    Proves the concurrent-edit refusal. ZZTEST only; restores the subject.

npx tsx scripts/co-verify-phase9.ts watch <folderId> <needle> appear|vanish
    Do the thing in Outlook; this times how long Graph takes to agree.
```

The script contains no call to `sendDraft`, and never reads or sets
`PHB_ALLOW_SEND`.

## Part B (Graph change notifications) was evaluated and DECLINED

**Do not rebuild the case for it without a new measurement.** This entry exists
so the next person to think "we should use webhooks" finds the reason it was
turned down rather than the intuition that it sounds better.

**The measurement.** A platform write was visible in a folder listing on the very
first 250 ms poll, on every one of three runs
(`scripts/co-verify-phase9.ts propagate`). Exchange's own propagation is
sub-second. So the delay a user experienced was **not** Exchange — it was the
platform's polling interval, in its entirety.

**The decision.** The interval went from 60 seconds to 20. That is one constant,
it costs 0.3% of the throttling budget per focused tab, and it removed
two-thirds of the delay that was actually there.

Change notifications would have bought the remaining ~20 seconds in exchange for:

- a subscription lifecycle to create and tear down
- a renewal job, because mail subscriptions expire in roughly three days, plus
  the monitoring to notice a renewal that silently stopped happening
- a public HTTPS validation endpoint Microsoft can reach, which also means it is
  reachable by everyone else, so `clientState` validation and treating every
  notification as untrusted input
- reconciliation for dropped notifications, since delivery is best-effort — which
  means keeping the polling anyway, as the floor

That is four new failure modes, one of them a public endpoint and one of them a
credential-shaped thing that expires, for 20 seconds of latency on a screen used
by one to three people. `CLAUDE.md` forbids introducing anything that expires in
production; a three-day subscription renewal is exactly that shape.

**What would change the answer.** Not user count on its own — the budget takes
roughly 300 focused tabs at 20s. It would take a *background job that must react
to inbound mail with no human present*, which is the criterion
`docs/03-exchange-and-graph.md` already sets. Nothing in the roadmap needs one
today. If one appears, re-measure first: the number above is from August 2026 and
Exchange's behaviour is not a promise.

**What was never measured.** Four of the six sync directions in
`docs/phase-9-verification.md` need a person acting in Outlook and are recorded
as not-run. They measure the same Exchange propagation from the other side, and
nothing suggests it differs — but if one of them ever comes back in minutes
rather than milliseconds, that is a genuine reason to reopen this and the numbers
here do not cover it. `scripts/co-verify-phase9.ts watch` is the instrument.

---

# Admin panel (Phase 10)

## "Who has access to this, and when did that change?"

**`/admin/audit`.** Filter by the person it was about, by who did it, by action,
and by date range. An employee's own history is also inline on `/admin/<id>`,
which is the faster route when the question is about one person.

**The screen shows account and access events only (since 2026-10-26)**: first
sign-ins, module access granted or revoked (module-admin rights included),
administrators added or removed, accounts disabled or re-enabled, and who did
each. Everything else - mail edits, sends, moves and deletes, BAS Analyze
questions, point and station changes, Cost Intelligence runs, profile and
position changes, denied sign-ins - is **still recorded** in `audit_events`
exactly as before and is read with SQL. The next section has the queries.

Under app-only Graph auth Exchange records the *application* as the sender, not
the person — so for anything touching mail, these rows are the only record
anywhere of who did it. That is why this table matters more than an audit log
usually does, and why it is append-only at the database level rather than by
convention. It is also why the screen's scope is a reader's rule and not a
writer's: nothing in `lib/audit.ts` knows the list exists.

## The audit log screen does not show a mail send, a BAS question or a profile change

**Symptom.** Somebody sent a vendor email, asked Analyze a question, moved a
message or completed their profile, and neither `/admin/audit` nor the History
panel on their employee page shows it. Filtering the audit page by that person
as *Done by* finds nothing, or the person is not in the dropdown at all.

**Cause.** By decision on 2026-10-26 the two screens show the four kinds of
account and access change and nothing else. The list is
`SCREEN_AUDIT_ACTIONS` in `lib/admin/audit-screen.ts`; the service applies it
to the audit page, the employee History, the *Action* dropdown and the two
person dropdowns, so a filter cannot offer something that would return an
empty page. A hand-edited URL asking for `action=mail.sent` gets an empty page
too, never the rows.

**The rows are there.** Recording was not changed - `tests/audit-screen-scope.test.ts`
writes one of every hidden action through the real writer and reads it back.
Read them with SQL:

- who sent a message: *Who sent a message, and when*
- moves, deletes, drafts and attachments: *Who moved, deleted or attached — the audit trail*
- Analyze questions: *Analyze: reading the log of questions*
- anything else, by prefix:

```sql
SELECT a.occurred_at, a.action, e.email AS by, a.metadata
FROM audit_events a
LEFT JOIN employees e ON e.id = a.actor_employee_id
WHERE a.action LIKE 'mail.%'          -- or 'bas.%', 'cip.%', 'fp.%', 'employee.%'
ORDER BY a.occurred_at DESC
LIMIT 50;
```

**Widening the screen** is editing that one list; the test pins it as a
literal so the change is deliberate. `WHY-ITS-BUILT-THIS-WAY.md` § 73.

**Nothing can edit or delete a row**, including an administrator. There is no
route, and the trigger refuses both regardless. If a row is wrong, the fix is
another row, not a correction.

## An audit row says "unrecognised action"

**Symptom.** A row renders as `job.something` in monospace with an amber
"unrecognised action" badge, instead of a sentence.

**Cause.** The action exists in `lib/audit.ts` but has no sentence in
`lib/admin/audit-describe.ts`. That happens when a phase adds an action and does
not add its wording.

**This is the designed behaviour, not a bug.** A viewer that invented plausible
prose for an action it had never seen would be worse than one that admits it —
the whole value of this table is that it is trustworthy.

**The fix.** Add a case to `KNOWN_ACTIONS` and a label to `ACTION_LABELS` in
`audit-describe.ts`. Both are typed as total records over `AuditAction`, so
adding the action to the union without adding wording stops the build — which
means this badge should only ever appear for a row written by an *older* build,
never by the current one.

## The audit date filter looks like it is dropping a day

It is not, and the reason is worth knowing before "fixing" it.

`to=2026-09-12` means "up to the end of the 12th" to whoever typed it, so the
query uses `lt` against the start of the 13th rather than `lte` against midnight
on the 12th. An `lte` would return an event at 09:00 and silently drop one at
23:59 — most of a day, invisibly.

Bare dates are parsed as **UTC**, matching how `occurred_at` is stored. Reading
them as local time would shift the boundary by the reader's offset, so the same
filter would return different rows depending on which machine ran it.

A `to` that carries a time is used exactly as given.

## Bulk grant, revoke, enable, disable

Select rows, choose the action, confirm. The confirmation names the count and
the module before anything happens.

**One audit row per employee, never one for the batch.** The log has to answer
"when did *this person* get access", which a single row covering forty people
cannot.

**Partial results are normal and are reported in full.** The summary separates:

| | Means |
|---|---|
| changed | the grant or status actually changed |
| already as requested | they already had it — no audit row written |
| refused | a guardrail stopped it, named, with the reason |

"Already as requested" is not a failure. Re-granting is idempotent and
deliberately writes no second audit row, so a bulk grant run twice reports 40
changed then 40 unchanged rather than 80 grants.

**The guardrails apply to every member of a selection**, because the bulk path
calls the same `setStatus` an individual change does rather than reimplementing
the checks. A bulk disable cannot disable the acting admin and cannot leave the
platform with zero active administrators; those members of the selection are
refused by name while the rest proceed.

The last-admin check runs per employee, in order, against the state at that
moment — so disabling two of three admins works and disabling the last one is
refused, rather than one check up front that the loop then invalidates.

**Bulk applies to grants and status only.** Nothing else, and nothing that sends.
`tests/admin-bulk.test.ts` asserts the complete set of audit actions a bulk
operation can produce; adding a fifth breaks it deliberately.

## The employee list is empty

Two different states, and they read differently on purpose.

- **"Nobody has signed in yet"** — the platform has no employee rows at all.
  Employees appear on first sign-in; there is no way to create one.
- **"No employees match these filters"** — rows exist, the filter hid them. The
  message gives the real total and a link to show everyone.

**The default view is everyone, since 2026-11-13.** Until then it was "With a
grant", which hid everyone who signed in and never got access - on a new
platform, everybody. If the list looks emptier than expected, check the Show
dropdown before anything else: a shared link can carry `scope=granted` or
`scope=none`.

**The filters narrow the page as you type, and Apply runs the query.** Typing
or picking narrows the rows already on screen; the count line then reads
*3 of 25 on this page match. Apply to search all 130.* Apply, the red button,
sends the drafted filters to the server and puts them in the URL, so the view
can be shared or paged; Reset clears the draft and the URL together and
restores the default sort. A column sort or a page link carries the draft too,
so what you see narrowed is what the next page is narrowed by.

**"No grants at all"** is its own option, not the absence of a module filter. It
answers "who signed in and never got access", which no combination of the other
filters expresses.

## Sorting

**The list opens on fewest grants first (since 2026-11-13)**, and within one
count the most recent sign-in first: the people who signed in and have no
access are the top rows, newest arrival first, because that is the row an
admin opens the screen to find. Name, status, last sign-in and access sort by
clicking the column heading; the sort travels in the URL, so a sorted view is
bookmarkable and survives Apply, and Reset restores the default.

**A row moves after a grant toggle.** The expanded panel (next section) edits
through the same routes the employee page uses and then re-reads the page, so
a person whose grant count just changed can sort to a different row under the
default order. Their panel stays open wherever the row lands.

## The Access column, and a row's expanded panel

**One Access column instead of one column per module (2026-11-13).** A
collapsed row says how many of the active modules the person holds - *4
modules*, *1 module* - or *No access* in grey, and nothing else: no module is
named until the row is expanded. The column sorts by that count.

**The chevron at the left of a row expands it in place**, and that panel is
the only place on the list that names a specific grant: every active module
as a card, **granted ones first** and the rest after in the registry's order,
each with the module's diamond in its colour, its full name, a switch for the
grant and, once granted, a switch for *Can change settings* (worded *Module
admin: Settings and Collection Health* on Building Automation's card since
2026-12-07 - the same flag, named for both screens it opens there). The switches
call the employee page's own routes - `POST`/`DELETE …/grants`, `PUT
…/grants/<module>/admin` - so the audit rows are `grant.added`,
`grant.removed`, `grant.admin_added`, `grant.admin_removed` exactly as from
that page, and `withAdmin` guards every one. Fifteen modules are a wrapping
grid of cards, not a sideways scroll.

**The panel offers *Can change settings* for some modules and not others.**
Only a module with a settings screen (`lib/module-settings.ts`) gets the
switch; Change Orders has none. A flag that is already set on a module without
one still shows, with *This module has no settings screen. Clear this.*, so it
can be turned off - and the server refuses to turn it on, as
`That module has no settings screen, so there is nothing to administer.` in
the panel.

**The panel has no platform-admin or disable switch.** Those are account
changes, not module flags: *Open full record* in the panel's corner reaches
the employee page, and the bulk bar enables or disables a selection.

**Never-signed-in sorts to the end**, not scattered through the dates: it is the
extreme of that column, so newest-first does not open with a screen of blanks.

**Every sort ends with a name-then-id tiebreak**, and that is load-bearing rather
than tidy. Sorting 130 employees by status puts ~111 of them in one
undifferentiated run, and without a tiebreak PostgreSQL is free to order that run
differently for each `OFFSET` — so a row appears on two pages and another on
none. A four-row test never crosses a page boundary and never sees it;
`tests/admin-list-volume.test.ts` walks every page at 130 rows for exactly this.

## Renaming or hiding a position or department

**There is no delete, and there never will be.** The foreign key is
`ON DELETE RESTRICT`, so a delete of an assigned value fails at the database too.

**Hiding** removes the value from the dropdowns *and* refuses any new assignment
to it server-side — the dropdown omitting it is a convenience, the service check
is the boundary. Employees already assigned keep the value, and it still renders
on their record marked "hidden value", so nobody sees a blank field and assumes
data loss.

**The number beside each value is how many employees hold it**, including
disabled ones — they still hold it and their record still shows it, so counting
only active people would understate what a rename affects.

**A free-text count appears above the lists** when anyone holds an "Other"
position from onboarding. That is the cleanup backlog: add the real value and
reassign them.

**Ordering is case-insensitive by database collation.** Do not add a per-query
`COLLATE` — it would work on that one query and hide a database created with the
wrong collation, which then surfaces somewhere else entirely.

## Adding a third module

The grant matrix renders one column per active row in `modules`, and the filters
read from the same place. Nothing in the admin screens names a module.

`tests/admin-lists-and-modules.test.ts` greps every file under
`app/(platform)/admin` for a literal module key and fails if one appears. If that
test starts failing after a UI change, the fix is to read the key from the
`modules` table rather than to relax the test — CLAUDE.md keys authorization on
the stable `key`, never on a display label.

The full walkthrough — row, grant, page, constants, accent, and the migration —
is `docs/10-adding-a-module.md`. Read the next entry before you consider the
row done.

## A module works locally but is missing from production

**Symptom.** The module's page is deployed, it appears for everyone on their own
machine and in CI, and in production an admin cannot grant it: it is not in the
*Module* filter on `/admin`, not among the toggles on any employee's page, and
not in anyone's sidebar. Querying production shows no row for its key:

```sql
SELECT key, display_name, status FROM modules ORDER BY sort_order;
```

**Cause.** The row was added to `prisma/seed.ts` only. The seed runs on fresh
databases — every developer machine, the test database, CI — and **never on
production**: it ran there once, by hand, on 9 September 2026, and
`.github/workflows/deploy.yml` deliberately does not call it (re-running it on
every deploy could recreate an admin row someone had removed). So the row exists
everywhere except the one database that is never fresh. No test catches this,
because every test database runs the seed or builds the row itself.

This is the second time it nearly shipped. Cost Intelligence and Knowledge Base
went out on 23 September 2026 with seed lines only; the gap was caught by the
query above on 24 September, before it mattered, and closed by
`20261001120000_register_cost_intelligence_and_knowledge_base` a week later.

**Fix.** A migration that inserts the row with the same values as the seed and
ends with `ON CONFLICT (key) DO NOTHING`, so it is a no-op wherever the seed
already ran. Keep the seed line — fresh databases still need it. The migration
above is the pattern, and `docs/10-adding-a-module.md` § 3 is the rule. After
the deploy, run the query above against production and look for the key.

**The rule, so it is not learned a third time: a module row reaches production
by migration, never by seed.** `tests/module-registry.test.ts` fails the build
for any directory under `app/(modules)/` whose key appears in no migration, and
its message names the document.

## The "Can change settings" checkbox is missing for a module

(On Building Automation the same control has read *Module admin: Settings and
Collection Health* since 2026-12-07 - see *A user says Collection Health is
missing*. Everything below applies to it under either wording.)

**It is missing on purpose for every module except Building Automation.** The
checkbox grants `is_module_admin`, which gates a module's settings screen. Change
Orders has no settings screen — it is configured in Exchange and in the Power
Automate flows — so the permission would have led to a page that does not exist.

**A module gets the checkbox by declaring a settings route** in
`lib/module-settings.ts`, one line, in the same pull request that adds the page.
If you have just added a settings screen and the checkbox has not appeared, that
line is what is missing. `tests/module-settings-surface.test.ts` fails if a
declared route has no page behind it, so a typo in the path is caught by the
build rather than by an admin clicking it.

**If the checkbox IS there and marked "this module has no settings screen",**
that is a flag set before this rule existed, or a module that lost its settings
page. It renders precisely so it can be unticked; clearing it always works.

## Granting module admin answered 422

**"That module has no settings screen, so there is nothing to administer."** The
same rule, hit through the API rather than the screen — `PUT
/api/admin/employees/<id>/grants/<key>/admin` with `isModuleAdmin: true` for a
module that declares no settings route.

It is a hard error rather than a silent no-op deliberately, so nothing records a
grant that did not happen. **Do not work around it by re-adding the module to
`lib/module-settings.ts`** unless that module genuinely has a settings page: the
declaration is what the admin screen believes, and a false entry puts the
misleading checkbox straight back.

422 rather than 403 because no admin can make that state exist — it is not a
permission the caller is missing. A 403 here would mean the opposite.

## Testing admin changes

**Use the seeded volume.** `npm run seed:dev` produces 130+ employees, some
disabled, some never signed in, some with incomplete profiles and free-text
positions. Four rows will not surface a paging or sorting bug.

The automated equivalent is `createEmployeeVolume()` in `tests/db.ts` —
deterministic by index, so a failure is reproducible: every 7th disabled, every
11th never signed in, every 5th with no grant, every 13th with an incomplete
profile.

**Then click through it.** Two of the three bugs Phase 8 found came from a person
using the screen rather than from a test, and that applies to an admin panel as
much as to a mail client.

---

# Change Orders — verifying the automation is undisturbed (Phase 11)

## Has the platform disturbed the automation?

**Run this after any phase that writes to the mailbox, and before trusting a
release.** It is the check `docs/PHASE-11.md` specifies, and it was first run on
2026-08-27/28 — that run is recorded in `docs/phase-11-verification.md`, which is
also the worked example of what a clean result looks like.

**A clean result is the expected result.** Do not manufacture findings. And do not
fix anything you find in the automation — a flow, a sentinel, the tracker are
outside the platform's scope, and a fix applied without understanding can break a
daily process. Report and stop.

### Before anything: this check is READ-ONLY

- Do not modify, disable, re-authorize, rename or export a flow. Reading run
  history is fine.
- Do not write `scrub_result.json`, `vendor_drafts.json`, `transfer_ready.json`
  or `classification_result.json`.
- Do not write `Bid Tracker.xlsx`. Open it read-only; do not save, even if Excel
  offers.
- Do not create a message or file that would satisfy a trigger.
- Do not run the scheduled tasks off-schedule.
- `PHB_ALLOW_SEND` stays `false`.

### Step 1 — write down the platform's write windows

**Everything else is compared against these**, so get them first. A platform write
window is any period the platform created, edited, moved or deleted a message in
`changeorder@phb1899.com`.

Sources, in order of reliability:

- `git log --date=short` for the phase commits — the mailbox cannot have been
  written before the code existed.
- The `receivedDateTime` of the ZZTEST drafts the phase left behind (step 2).
- Any verification script run recorded in that phase's own verification doc.

The windows from the first run, kept as an example of the shape:

```
2026-08-26  14:35-16:05   Phase 8: drafts, replies, forwards, moves, deletes
2026-08-19  18:00-19:00   Phase 6: draft edit testing
2026-08-27  11:25-11:40   Phase 9: two subject edits, restored
```

Note the platform's first-ever mailbox connection: **2026-08-19**, Phase 4 Part B.
Nothing before that date can be the platform's doing, and that single fact
disposes of most apparent findings.

### Step 2 — the mailbox half, from here

Read-only, and the only part that needs no other person.

```bash
# Every folder: conversations, counts, and a grouped-vs-flat cross-check.
npx tsx scripts/co-verify-phase9.ts survey

# One folder in detail, including draft ids.
npx tsx scripts/co-verify-phase9.ts groups <folderId>
```

What to pull out of it:

- **Every message whose subject contains `ZZTEST`**, with its folder. Those are
  the platform's artifacts, and step 3 checks whether any of them reached a flow.
- **Where the platform's drafts ended up.** They should be in Deleted Items. The
  first run found one that was not — see *One draft in the Projects tree* below.
- **Whether the automation kept filing.** Automation-shaped subjects — `New CO
  logged (Bid Tracker)`, `Change Order Scope Request`, `Additional Information
  Needed`, `Reminder`, `Handoff` — appearing in Sent Items and in the `Projects`
  tree on and after the write windows.
- **The `Projects` tree is intact.** `Projects` is a child of Inbox; project
  folders sit at depth 2 and their contents at depth 3. Intake 6 and 7 file into
  it.

**Why a `ZZTEST` search is sufficient here.** The non-production write fence
(`isZzTestSubject`) strips `RE:`/`FW:`/`FWD:` and *then* still requires the
subject to begin with `ZZTEST`. So every draft the platform wrote outside
production contains that literal string. A draft without it — the first run found
`Fw: Test run for Change Order Process` — was written by a person in Outlook, not
by the platform.

**This does not hold for the tracker.** See step 4.

### Step 3 — the Power Automate portal (needs a person)

`make.powerautomate.com`, default environment, flows owned by
`changeorder@phb1899.com`. Eleven flows: `CO Intake 1-7`, `CO Response 1-4`.

**The question that matters, first:** did any flow run *inside* a write window from
step 1? A run inside one, on a ZZTEST conversation, is a leak. Everything else is
ordinary traffic. On the first run the answer was none, and the closest approach
was four hours clear.

Then:

- Per flow: last success, last failure, and the failure message.
- **Any failure type that appears on or after the platform's first connection and
  not before it.** This is the "did the pattern change" question, and it is the
  one worth care — a flow that always failed is not news.
- Confirm the two documented non-failures are still the only two:
  `CO Intake 1`'s "ordinary email, no CO form, stop", and `CO Response 3`'s Bid
  Tracker read hiccup of 6 August 2026.
- If the Drafts folder looked empty in step 2, check whether `CO Intake 3` has run
  recently. Empty Drafts means "caught up" if it has, and something worth chasing
  if it has not.

**`CO Intake 1`'s no-CO-form stop now ends as `Cancelled`, not `Failed`** — a
deliberate change made by the flow's owner, observed 2026-08-27. `docs/02` calls
it "a stop"; read that as Cancelled in the portal. Three benign cancellations a
day are normal and are not a platform effect.

### Step 4 — SharePoint (needs a person)

Site `peckhannafordbriggs.sharepoint.com/sites/AISandbox`, library
`AI Sandbox - Documents`, folder `CO Managment Process` — **one A, do not fix the
spelling.**

**`Bid Tracker.xlsx` — open read-only, do not save.**

- **Search for `ZZ`, not `ZZTEST`.** This is the trap. The platform can only ever
  write `ZZTEST` subjects, but the tracker's own test-data convention is `ZZ`, so
  a `ZZTEST` search returns nothing and looks clean while `ZZ` rows sit in the
  sheet. Search `ZZ`, then discriminate.
- The known pre-platform test rows, so they are recognised rather than reported:

  ```
  ZZ FLOW1 | PR-04        8/6/2026
  ZZ Test Owner | PR-77   7/17/2026
  ```

  Anything dated on or before 2026-08-18 predates the platform entirely.
- **Confirm the ListObject still resolves**: click into the table and check the
  **Table Design** tab appears in the ribbon. If it does not, the workbook has
  been rewritten by a library and Power Automate will silently stop resolving the
  table — that is the failure mode `docs/02` warns about, and it has happened in
  production.
- Spot-check that real rows look right: a recent CO with a plausible date and
  status.

**Sentinel files.** Read modification timestamps only, never write. None should
fall inside a write window. The platform has no code path that writes any of the
four names, so a hit here means something is badly wrong and is worth stopping
for.

**CO state JSON.** File count and modification times consistent with the
automation writing them.

### Step 5 — scheduled task evidence (needs the machine)

The two Cowork tasks run on one Windows laptop and cannot be inspected remotely.

- Run reports should appear **twice daily, morning and noon**.
- **Weekend gaps are expected.** Check the day of week before reporting a gap —
  the first run of this check found gaps on 08-22 and 08-23, which were Saturday
  and Sunday, and one on 08-18, which was a Tuesday and is a real gap.
- **Report a gap; do not investigate it by running anything.** Running a task
  off-schedule is explicitly out of bounds.

The reports sync locally to a path under the operator's user profile
(`C:\Users\<user>\Peck Hannaford + Briggs\AI Sand…`). That path is
machine-specific — the durable address is the SharePoint library.

### Step 6 — the Outlook path (needs an Exchange admin)

CLAUDE.md: the platform must never be the only route to change-order work.

- The operator still has Full Access to `changeorder@phb1899.com`.
- `Test-ApplicationAccessPolicy` still returns **Granted** for
  `changeorder@phb1899.com` and **Denied** for another mailbox.

### Answering "can this credential even see that?"

The fastest way, and worth knowing before planning any check: base64-decode the
middle segment of the Graph access token and read the `roles` claim. It lists the
application permissions actually granted.

As of 2026-08-28 that is **`Mail.ReadWrite` and `Mail.Send`, and nothing else** —
so SharePoint, `Bid Tracker.xlsx`, the CO state JSON and the sentinel files return
`403 accessDenied` from the platform and always will until someone grants more.

**That limitation is a feature here.** A credential that cannot reach the tracker
cannot corrupt it, and half of why this verification comes back clean is that
there is no path from the platform to most of what it is checking.

### Writing it up

`docs/phase-11-verification.md` is the model. The one rule that matters:

**Distinguish what was observed from what was inferred, and record anything that
could not be checked as *not run*, never as a pass.** A verification document that
rounds an unchecked item to "fine" is worse than no document, because the next
person believes it.

### Known findings carried forward

Things a repeat run will see and should not re-report as new:

- **One draft in the Projects tree.** `ZZTEST phase 8 attachment draft`
  (2026-08-26 14:40) sits in `Projects/ZZ FLOW1 …/ZZ PR-04` instead of Deleted
  Items. It triggered nothing and wrote nothing. Left in place deliberately —
  removing it is the mailbox owner's decision, not a correction to make quietly.
- **Two `ZZ` rows in the tracker**, `PR-04` and `PR-77`, both pre-platform.
- **`CO Intake 1` cancellations**, roughly three a day, the documented no-CO-form
  stop.
- **The 2026-08-18 scheduled-task gap**, a Tuesday, unexplained and pre-platform.
  Four odd things happened that day — the task gap, an `Intake 1` failure at
  14:08, an afternoon `scrub_result` write at 15:10, and two ZZTEST test drafts at
  19:05 and 19:11. Whether that is one event or four was never established, and it
  is outside the platform's scope either way.

# BAS — Building Automation module

## The BAS schema lives in two places, and `schema.prisma` is not all of it

**Read this before changing anything about the `bas_*` tables.** It is the one
thing about this module that is not discoverable from the code.

**The rule, stated so it predicts rather than lists:** Prisma models **columns
and indexes**. It ignores **constraints** and **triggers** entirely.

That cuts both ways, and the two halves behave very differently.

*Safe to hand-append, because Prisma cannot see them at all:* CHECK constraints,
triggers, views. They survive every future migration untouched.

*NOT safe to leave unmodelled, because Prisma does diff them:* indexes. An index
that exists in the database but not in `schema.prisma` gets a **drop proposal**
on the next `migrate dev`. This is why the original partial indexes
(`WHERE equipment_id IS NOT NULL`) are declared as plain indexes instead — on
metadata tables of a few hundred rows the partial-ness saves nothing, and it
avoids the trap. It is the same trap as the generated column below.

So three things are defined in the migration SQL rather than in
`prisma/schema.prisma`:

| What | Where | Does Prisma notice it? |
|---|---|---|
| `bas_points_roll_horizon` trigger, keeping `roll_horizon_s` correct | migration SQL | No |
| 20 CHECK constraints (13 in `add_bas_tables`, then one each in `add_bas_projects`, `add_station_tls_and_display_name` and `add_bas_point_label_and_visibility`, two each in `add_bas_completeness` and `add_bas_inactive_reason`) | migration SQL | No. Invisible to it in both directions |
| 6 views, `bas_v_*` | migration SQL | No |

The BRIN index on `bas_readings(ts)` **is** in `schema.prisma`, as
`@@index([ts], type: Brin)`. Prisma expresses PostgreSQL index types natively.
Only the `pages_per_range` storage parameter cannot be expressed, and it was
deliberately left at the default — it is a tuning choice, not a correctness one.

The source of these definitions is `prisma/bas/hand-additions.sql` if that file
still exists, and the `add_bas_tables` migration if it has been deleted as
intended. The migration is authoritative.

**Why the CHECK constraints matter.** `bas_readings_at_most_one_value` is what
makes "a reading cannot carry two typed values" true rather than merely
intended. Zero populated value columns is *valid* — it is a record the station
returned as null, a sensor fault or a real gap — and that is different from no
row at all, which means we never collected it. If these constraints are ever
dropped, nothing will complain and bad rows will accumulate silently.

## `migrate dev` emits `ALTER COLUMN roll_horizon_s DROP DEFAULT`, and it fails

**This one cost an afternoon on 21 August. Do not re-derive it.**

**Symptom.** `npx prisma migrate dev` generates a migration whose entire content
is:

```sql
ALTER TABLE "bas_points" ALTER COLUMN "roll_horizon_s" DROP DEFAULT;
```

Applying it fails with `column "roll_horizon_s" of relation "bas_points" is a
generated column`. You can neither apply it nor stop Prisma generating it.

**Cause.** Somebody has made `roll_horizon_s` a `GENERATED ALWAYS AS (...)
STORED` column again. Prisma reads that expression as a column DEFAULT, has no
syntax for it in `schema.prisma`, and therefore believes the database has a
default the schema does not — so every `migrate dev` proposes removing it,
forever.

Declaring the field in `schema.prisma` does **not** fix this. Declaring it
prevents a `DROP COLUMN`, which is a different problem. The generated-column
conflict is unavoidable while the column is generated.

**Fix.** Use the trigger, which is what the `add_bas_tables` migration installs:

```sql
CREATE OR REPLACE FUNCTION bas_points_roll_horizon() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.roll_horizon_s := NEW.capacity * NEW.collection_interval_s;
  RETURN NEW;
END; $$;

CREATE TRIGGER bas_points_roll_horizon_maintain
  BEFORE INSERT OR UPDATE OF capacity, collection_interval_s, roll_horizon_s
  ON bas_points FOR EACH ROW EXECUTE FUNCTION bas_points_roll_horizon();
```

`roll_horizon_s` stays an ordinary nullable `INTEGER`, which is exactly what
`schema.prisma` declares, so the diff is empty. Prisma does not model triggers —
the same reason it ignores the `audit_events_append_only` triggers, which have
survived every migration since August 2026 without producing a diff.

**The one behavioural difference.** A generated column *rejects* a direct write;
the trigger *overwrites* it. The stored value is right either way, but a caller
that sets `roll_horizon_s` gets no error. Nothing writes it — the collector only
reads it — so this is a lost warning, not a lost guarantee.

**Delete the corrective migration** if one was generated and committed. It can
never be applied.

**After any change here,** confirm:

```sql
SELECT count(*) FROM bas_points
 WHERE capacity IS NOT NULL AND collection_interval_s IS NOT NULL
   AND roll_horizon_s IS DISTINCT FROM capacity * collection_interval_s;
```

Zero is the only acceptable answer. `roll_horizon_s` is what every data-loss
warning in this module is computed from — a point whose horizon reads NULL is
reported as `roll_horizon_unknown`, which is deliberately **not** treated as
safe and must never be rendered green.

## After `prisma migrate reset`, nobody can reach `/admin`

**Symptom.** Following a reset, the sidebar is empty for everyone and `/admin`
is unreachable. `SELECT count(*) FROM modules` returns **0**.

**Cause.** `npx prisma migrate reset` does **not** run the seed in this repo,
despite `prisma.config.ts` declaring `seed: "tsx prisma/seed.ts"`. The database
comes back schema-correct and content-empty. With no module rows there is
nothing to grant, and with no bootstrap admin there is nobody to grant it.

**Fix.**

```bash
npm run seed
```

**The detail that makes this confusing:** `1 position, 11 departments` appear
anyway, because reference data is inserted by migrations rather than by the
seed. So the database looks partially populated, which reads like a seed that
ran and half-worked rather than one that never ran at all. **Check the `modules`
count, not the department count.**

## Editing a migration that has already been applied

**Symptom.** Prisma reports that an applied migration's checksum no longer
matches the file on disk.

**Cause.** Someone edited a migration after it was applied. Prisma checksums
applied migrations precisely to catch this — the file and the database now
disagree about what was run.

**Fix, locally:** `npx prisma migrate reset --force`. Since 17 September 2026 that
command reaches only `phb_platform_dev` — schema, reference data and the
bootstrap admins, nothing irreplaceable — so the reset costs nothing. See *Which
command touches which database*. The paragraph this replaced said to reset,
re-seed and re-import from the standalone `bas` database; the collector has
written `phb_platform` directly since the cutover, so that path no longer
exists, and the guard now refuses the reset it depended on.

**Not safe on any database holding readings, and the CLI will not do it.**
`phb_platform` locally and Azure alike take a **new forward migration**, never
an edit. Resetting a database with `bas_readings` destroys rows that, beyond
the JACE's ~42-hour roll horizon, cannot be re-fetched from anywhere.

This happened once, on 21 August, fixing the `roll_horizon_s` generated column
inside `20260821150733_add_bas_tables` after it was already live in the dev
database. It was the right moment for it to happen — before deployment, against
synthetic data.

## The views are named `bas_v_*`, and that is load-bearing

**Not cosmetic.** `bas_v_data_dictionary` — the view whose entire purpose is to
be pasted into an LLM prompt so the model writes SQL against documented columns
instead of guessing — selects objects matching `relname LIKE 'bas\_%'` in the
`public` schema. A view named `v_point` would be excluded from the dictionary,
so the AI would not know it exists.

The predicate was `nspname = 'bas'` in the standalone database, where these
tables had a schema of their own. Both obvious ways of updating it are wrong and
neither raises an error:

- leaving it as `'bas'` → returns zero rows, and the AI starts guessing column names
- changing it to `nspname = 'public'` alone → returns `employees`, `audit_events`,
  `module_grants` and `draft_locks` as well, putting the platform's own tables
  into an LLM prompt

If someone reports that the AI is inventing column names, check this view first.

## `prisma generate` fails with a 403 from `binaries.prisma.sh`

**Symptom.**

```
Error: Failed to fetch sha256 checksum at
https://binaries.prisma.sh/.../schema-engine.gz.sha256 - 403 Forbidden
```

**Cause.** The environment cannot reach `binaries.prisma.sh` — a restricted
network, an egress allowlist, or an air-gapped CI runner. Prisma 7's *query*
engine is WebAssembly inside `@prisma/client` and needs nothing downloaded, but
the *schema* engine is a separate binary and the CLI checks for it.

**Fix, when you only need to generate the client:**

```bash
touch /tmp/fake && chmod +x /tmp/fake
PRISMA_SCHEMA_ENGINE_BINARY=/tmp/fake npx prisma generate
```

`generate` only checks that the path exists; it never invokes the engine.

**What this does NOT fix.** `prisma migrate dev` and `prisma validate` both
genuinely invoke the engine. Pointing them at a stub makes them exit 0 having
checked *nothing*, which is worse than the 403 — you get a passing result that
means nothing. If you need to validate a schema without the engine, run
`generate`: it has to parse the schema to emit a client, so an invalid schema
fails.

`PRISMA_ENGINES_CHECKSUM_IGNORE_MISSING=1` does not help. It skips the checksum
fetch; the engine download then 403s on the next line.

**To apply migrations without the engine,** run the migration `.sql` files
directly — they are plain SQL. This does not record them in
`_prisma_migrations`, so it is for test databases only. A real database needs
`prisma migrate deploy` from a machine that can reach the binary host.

## Importing the standalone BAS database — `scripts/bas-import.ts`

Moves the `bas` schema of the standalone database (`C:\dev\bas-db`) into the
platform's `bas_*` tables. Needed once now, and again when the platform moves to
Azure — which is the reason it is a script.

```bash
# read-only inspection, always safe
BAS_SOURCE_DATABASE_URL="postgresql://.../bas" npx tsx scripts/bas-import.ts
# then
npx tsx scripts/bas-import.ts --apply
```

**Point ids are preserved deliberately.** `bas_sync_checkpoints` and
`bas_readings` both key on `point_id`. If the ids changed, every checkpoint
would refer to the wrong point and the collector would either re-fetch
everything or silently skip data. The script inserts ids explicitly and then
advances each sequence past the highest value.

**It refuses to import onto a populated target.** A dry run against a populated
target still exits 0 and reports the blocker — a read-only inspection must not
fail. `--apply` against a populated target exits 1. `--truncate-target` replaces
the rows, and should be preceded by a backup: beyond the JACE's ~42-hour roll
horizon, `bas_readings` **is the only copy of that data in existence** and
cannot be re-fetched from the station.

**"`bas_points.point_id` has no sequence."** The column has probably been
changed to `GENERATED ALWAYS AS IDENTITY`. The inserts then need `OVERRIDING
SYSTEM VALUE`. The script fails loudly rather than renumbering rows.

**Everything is one transaction, and verification happens before the commit.**
It compares the two databases **by content** - see *Verifying a BAS import by
content* below - counts the tables AND the columns it compared, and rolls back
with `INCONCLUSIVE` if either count is short. That check exists because
`Test-BasRestore.ps1` once printed `RESTORE VERIFIED` after a bad format string
threw inside its comparison loop and skipped all ten tables. **Always count what
you actually checked, and refuse to pass on zero.**

It used to compare row counts, and that is how it shipped a corruption - see
*The first BAS import corrupted every timestamp* below.


---

## The first BAS import corrupted every timestamp, and said IMPORT VERIFIED

**This is the reference case for why row counts are not verification.** The
import of 21 August 2026 reported `12/12 tables reconciled, 3,481 rows` and was
believed. Compared by content afterwards, two columns-worth of data were wrong.

**What was actually wrong.**

| | Symptom | Scope |
|---|---|---|
| Timestamps | Microseconds truncated to milliseconds | **107 of 107** timestamptz values in the target ended `.xxx000`. **0 of 137** on the source did |
| jsonb arrays | An array became an object | `bas_ingest_runs.errors` was jsonb `[]` in all 60 source rows and jsonb `{}` in all 45 target rows |

Concretely: `2026-08-20 12:31:32.995363` was stored as `2026-08-20
12:31:32.995000`.

**Cause, and it is one line of library behaviour in each case.** node-postgres
parses some PostgreSQL types into JavaScript values that cannot hold what the
server sent, and the import wrote that JavaScript value straight back:

- `timestamptz` becomes a JS `Date`, which has **millisecond** resolution. The
  microseconds are gone before the script ever sees the value.
- `jsonb` becomes a plain JS value. For an array, node-postgres then serialises
  it as a **PostgreSQL array literal** rather than as JSON, so `[]` is written as
  `{}`. This one was harmless only because every array was empty; a real error
  payload would have been mangled or rejected.

Verified in isolation, with nothing else involved:

```
timestamptz -> Date "2026-08-20T12:31:32.995Z"   written back as 995000
jsonb []    -> JS Array []                       written back as jsonb object
float8      -> number 55.123456789012344         exact
```

**What was NOT wrong**, checked rather than assumed:

- `bas_readings.value_num` — the IEEE 754 bytes are identical across all 3,303
  shared rows. Floats survived, because a JS number *is* a double.
- `bas_readings.ts` — no shared reading differs. The collector writes
  millisecond precision there, so there were no microseconds to lose. **The
  irreplaceable table was intact.** The damage was confined to metadata written
  by `now()`.
- `niagara_history_name`, `unit`, `display_name` — identical. With a caveat worth
  stating: no value in this dataset contains a `$`-hex escape (the points are
  `Temp1`, `points_RoomT`, `AuditHistory`), so the escape-mangling risk was never
  exercised by this data. The comparison would catch it; this import did not test
  it.
- NULL versus empty string — no empty strings on either side, NULLs preserved.
- No timezone or offset shift. The comparison is UTC-normalised, and only the
  sub-millisecond digits differed.

**The fix, in scripts/bas-import.ts.** Every lossy type is now read as raw text
via `types.setTypeParser`, and handed straight back to PostgreSQL to parse -
exactly what a dump and restore does. `timestamptz`, `timestamp`, `date`, `json`,
`jsonb`, `float8` and `float4`. A type parser is never called for NULL, so NULL
is unaffected.

There is also a whitelist, `LOSSLESS_TYPES`, checked against the live source
schema before anything is written. A column whose type is not on it stops the
import. That is the part that matters for next time: the next
timestamptz-shaped bug should be a refusal, not a discovery.

**Re-importing is how the existing data gets fixed.** The standalone database is
still the source of truth for these rows, so this is recoverable - until that box
goes away.

```bash
# Back up first. bas_readings beyond the ~42-hour roll horizon is the only copy.
npx tsx scripts/bas-import.ts --apply --truncate-target
npm run bas:verify
```

---

## Verifying a BAS import by content — `npm run bas:verify`

```bash
npm run bas:verify              # or: npx tsx scripts/bas-verify-import.ts
npm run bas:verify -- --examples 20
```

Read-only on both sides, writes nothing, and needs `BAS_SOURCE_DATABASE_URL` and
`DATABASE_URL`. `scripts/bas-import.ts` runs the same comparison inside its
transaction before committing; this is that comparison run after the fact,
against an import that already happened. **Run it while the standalone database
still exists.**

Expected output ends:

```
12/12 tables compared by content. Every table matches. CONTENT VERIFIED.
```

### Reading a failure

Every difference is classified, because they do not all mean the same thing:

| Category | What it means |
|---|---|
| **present on both sides but DIFFERENT** | Corruption. The import did not copy the row faithfully. This is the one that matters |
| **only in source** | Almost always the standalone collector, which keeps running after the import. Not a fault |
| **only in target** | Should be impossible. Rows the source does not have |

`bas_sync_checkpoints` is the exception worth knowing about: the collector
**updates** those rows in place, so a shared key legitimately differs once the
source has moved on. Four of seven differed by several hours for exactly that
reason. Judge corruption on the immutable columns - `created_at`,
`first_seen_at` - which cannot have changed since the import.

### How the comparison works, and why each choice is deliberate

`scripts/bas-checksum.ts`. Per table: every value is turned into text by an
expression chosen for its type, the values for one row become a JSON array, that
is hashed, and the row hashes are hashed in explicit key order.

| Type | Expression | Why not `::text` |
|---|---|---|
| `double precision` | `encode(float8send(x),'hex')` | `::text` goes through a formatter. At `extra_float_digits = -15` two **different** doubles both render as `6e+01` and compare equal. Measured |
| `timestamptz` | `to_char(x AT TIME ZONE 'UTC','...US')` | `::text` depends on the session `TimeZone`. This catches a lost microsecond and a shifted offset with the same string |
| `date` | `to_char(x,'YYYY-MM-DD')` | `::text` depends on `DateStyle` |
| `bytea` | `encode(x,'hex')` | `::text` depends on `bytea_output` |
| `jsonb` | `::text` | jsonb output is canonical: keys sorted, whitespace normalised |
| `json` | `::text` | Deliberately different from jsonb - `json` keeps its input text, so two equal documents can differ. Reported rather than smoothed over |

Three rules hold the whole thing up:

1. **Coerce nothing.** Above.
2. **A type with no rule is an error.** Never a skip, never a `::text` fallback.
   A fallback is how a comparison quietly stops comparing.
3. **Count what was compared.** Tables *and* columns. `md5` over zero columns is
   a stable value that matches on both sides forever, so a comparison that
   narrowed its column list would pass. The import compares the column total
   against the expected 103, not against zero - a comparison that dropped **one**
   column would satisfy a `> 0` check.

NULL is kept distinct from the empty string by building the row payload as a JSON
array: `[null]` and `[""]` are different strings. Ordering uses `COLLATE "C"` on
text keys, so the checksum does not change with the database locale - both
databases are `English_United States.1252` today and Azure will not be.

### The source is read in one snapshot

Both scripts open `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY` on the
source. The standalone collector writes every 15 minutes, and without a snapshot
the count, the copy and the verification are three reads of a moving target: a
row written between the copy and the verify reads as a failed import. The cost is
a held snapshot on the source for the duration of the run.

### Scale limit, stated rather than discovered

The checksum is `md5(string_agg(...))`, which holds 32 bytes per row in one
PostgreSQL value against a 1GB cap - so it runs out somewhere near 33 million
rows. `bas_readings` is thousands today. A real building at 1,000 points and
15-minute intervals reaches that in about a year. The engine catches the
allocation failure and says so, including what to do: split the comparison by key
range, and **do not fall back to comparing counts.**

### Checking that the comparison can still fail

The point of all of this is that it fails when it should. On a throwaway clone of
the target, corrupt one value and re-run - each of these was measured, and each
names the table, the row, the column and both values:

| Mutation | Reported as |
|---|---|
| One character in a history name | `bas_points` — `"points_RoomT" != "points_Roomt"` |
| One ULP in `value_num` | `bas_readings` — `"4050275b20000000" != "4050275b20000001"` |
| One microsecond on a timestamp | `bas_ingest_runs` — `.500134 != .500135` |
| A one-hour offset shift | `bas_ingest_runs` — `12:32 != 13:32` |
| NULL to the empty string | `bas_points` — `unit: source NULL != target ""` |

Exit code 1 in every case. `tests/bas-checksum.test.ts` covers the same ground in
`npm test`, against a table built for the purpose, and those tests were
themselves checked by breaking the engine three ways: float8 as `::text` fails
the `extra_float_digits` test, timestamptz as `::text` fails the TimeZone and
DateStyle tests, and coalescing NULL to `''` fails both NULL tests.

The two INCONCLUSIVE guards were checked the same way, by patching the import:

- narrowing every column list by one → `INCONCLUSIVE: compared 91 of 103 columns`
- breaking out of the table loop early → `INCONCLUSIVE: compared 3 of 12 tables`

Both roll back and exit 1.

---

## Back up before any destructive BAS operation

`--truncate-target` on the import script, any manual `DELETE` against
`bas_readings`, and any `migrate reset` on a database holding real BAS data all
need a verified backup first. Beyond the JACE's ~42-hour roll horizon those rows
exist nowhere else.

Since 17 September 2026 the third of those cannot happen: the CLI refuses
`migrate reset` against any database holding `bas_readings` rows (see *Which
command touches which database*). The first two still can, and still need the
backup.

**Take it:**

```powershell
$db = ((Select-String -Path .env.local -Pattern '^DATABASE_URL="?([^"]+)"?').Matches[0].Groups[1].Value.Trim()) -replace '\?.*$',''
pg_dump $db -Fc -f "C:\dev\phb_platform_$(Get-Date -Format yyyy-MM-dd_HHmm).dump"
```

`-Fc` is the custom format: compressed, and `pg_restore` can read its table of
contents without needing a database to restore into.

The `?schema=public` suffix must be stripped. `libpq` rejects it as an unknown
URI parameter and the error names the connection string rather than the suffix,
which sends you looking in the wrong place.

**Verify it before relying on it** — a dump that has never been read back is a
file, not a backup:

```powershell
pg_restore --list "C:\dev\phb_platform_....dump" | Select-String 'TABLE DATA public bas_readings'
```

No output means the readings are not in there, whatever the exit code said.

**Restoring into a scratch database and comparing row counts is stronger still**,
and is what `C:\dev\bas-collector\Test-BasRestore.ps1` does for the standalone
database. The same approach applies here. A backup that has never been restored
is a hypothesis.

---

## BAS irreplaceability — read before any destructive operation

**The JACE overwrites its own history roughly every 42 hours.** Once a row is in
`bas_readings`, that row is **the only copy of it in existence.** There is no
re-import, no vendor archive, and no station-side backup. A bad `DELETE` cannot
be undone from the source.

This is the one place the platform's own rule — *if the platform is not the
authoritative owner of some information, do not store it* (`docs/05`) — is
deliberately overridden, and it is overridden for **history only**. Current
values, point configuration and station metadata stay owned by the JACE and are
re-derived, never treated as truth.

Consequences, all non-optional:

- Backups of the platform database are a correctness requirement, not hygiene
- Anything that reads BAS data for analysis connects as a role with no write
  permission — see the AI SQL tool, which uses its own read-only pool rather
  than the Prisma client precisely because the Prisma client can write
- `--truncate-target` on the import script, and any manual `DELETE`, needs a
  verified backup first

---

## The test database is a separate database, and migrations do not reach it

**Symptom.** `npm test` passes, and then the first test that touches a new table
fails with either a raw `relation "bas_readings" does not exist` or — for a BAS
route — a `500 bas_unavailable` where a `200` was expected. Nothing else in the
suite complains.

**Cause.** `prisma migrate deploy` applies migrations to whatever `DATABASE_URL`
points at, which is the *development* database. The suite runs against
`TEST_DATABASE_URL`, a different database, and the only thing that migrates it is
`npm run db:test:setup`.

This bit B2. B1 added twelve `bas_*` tables and 416/416 tests still passed,
because no B1 test read one of them — the test database was twelve tables behind
and the suite had no way to notice. The first BAS test to expect a `200` got a
`500` instead.

**Fix.**

```
npm run db:test:setup
```

Idempotent, and it prints the migrations it applies. Run it **after every
migration**, not just after a new clone. `No pending migrations to apply.` means
you were already up to date.

**Check what the test database actually has** before believing a schema-shaped
test failure:

```powershell
$u = ((Select-String -Path .env.local -Pattern '^TEST_DATABASE_URL="?([^"]+)"?').Matches[0].Groups[1].Value.Trim()) -replace '\?.*$',''
psql $u -c '\dt bas_*'
```

`Did not find any relation named "bas_*"` is the whole answer. The `?schema=`
suffix has to be stripped for the same reason as in the backup section above.

---

## Which command touches which database, and what to do when they disagree

A development machine has three databases, and since 17 September 2026 the
Prisma CLI decides which one a command reaches — not the shell it is typed in,
and not a flag.

| Database | Variable | Holds | Reached by |
|---|---|---|---|
| `phb_platform` | `DATABASE_URL` | **The collector's readings** — 44,750 `bas_readings` rows on 17 September 2026, the oldest from February 2024, most no longer on the JACE. Also the platform's own tables | `npm run dev`, `migrate deploy`, `migrate status`, `migrate resolve`, `migrate diff`, `npm run seed`, the collector (as `bas_collector`), the nightly backup (as `bas_backup`) |
| `phb_platform_dev` | `MIGRATE_DEV_DATABASE_URL` | Schema, reference data, the bootstrap admin rows. **No readings, ever** | `migrate dev`, `migrate reset`, `db push` — and nothing else |
| `phb_platform_test` | `TEST_DATABASE_URL` | Whatever the suite is asserting on; truncated between files | `npm test`, `npm run db:test:setup` |

Production in Azure is a fourth, reached by `migrate deploy` from the deploy
workflow, by the one-shot BAS data migration, run once by a person from the
office PC (*Moving the BAS data to the Azure database*), by the collector on
the office PC, which writes there every 15 minutes since the cutover, and by
nothing else on a laptop.

**How it is enforced.** `prisma.config.ts` reads the command from the CLI's own
arguments and picks the URL. `migrate dev`, `migrate reset` and `db push` — the
three that can drop tables or reset a database as part of doing their job — get
`MIGRATE_DEV_DATABASE_URL`, and are refused outright if it is unset (there is
no fallback), not loopback, the same server-and-database as `DATABASE_URL` or
`TEST_DATABASE_URL`, or a database holding any `bas_readings` rows. The last
check connects and counts; the first three need no connection. Everything else
gets `DATABASE_URL`. The logic is `prisma/migrate-target.ts`;
`tests/migrate-target.test.ts` runs the real CLI against a database holding one
`bas_readings` row and proves it is refused before Prisma connects.

Why the guard is in the config and not in an npm script: a script is a
convention — `npx prisma migrate dev` typed directly walks around it. The CLI
cannot open a connection without loading `prisma.config.ts`, so that is the one
place a check cannot be skipped.

**Why this exists.** On 17 September 2026 `migrate dev` pointed at
`phb_platform`, and while an edit to an applied migration was being tested
Prisma offered to reset it. Prisma asks first, but a prompt is a convention,
and a convention someone has to remember is not a guard. Verified the same day
with the guard in place: `migrate dev` and `migrate reset --force` aimed at
`phb_platform` were both refused with *holds 44,750 bas_readings rows*;
`migrate dev` against the empty `phb_platform_dev` applied all 17 migrations;
`migrate reset --force` was routed to `phb_platform_dev` and then halted by
Prisma's own agent check (below) before it ran; and after all of it
`phb_platform` still held 134 employees, 64 audit rows and 44,750 readings.

**Every invocation says where it went.** Any `prisma migrate …` or `prisma db …`
run prints, before anything else:

```
[prisma.config] migrate deploy -> localhost:5432/phb_platform  (DATABASE_URL)
```

If the question is "which database did that just run against", the answer is
in the terminal, not in anyone's memory.

### The refusals, and what each one means

| Message | Meaning | Fix |
|---|---|---|
| `MIGRATE_DEV_DATABASE_URL is not set` | Missing from `.env.local`, or blank in the shell | `createdb phb_platform_dev`, then add the line — see *Filling in `.env.local`* above |
| `points at "…", not at localhost` | It names a remote server | Point it at this machine. A deployed database receives `migrate deploy` only |
| `MIGRATE_DEV_DATABASE_URL and DATABASE_URL both name …` | Same server and database, however the two strings are spelled | Give the development database its own name |
| `… holds N bas_readings rows` | The target has collected data in it: the variable names the wrong database, or someone restored a dump into the development one | Point it at an empty database. Never "fix" this by deleting the rows |
| `Could not connect to … to check` | Postgres is down or the URL is wrong. Refused rather than assumed empty | Start Postgres; check the URL |

**A different refusal, from Prisma itself.** *Prisma Migrate detected that it
was invoked by Claude Code … you are forbidden from performing this action
without an explicit consent* — Prisma 7 halts `migrate reset` when the CLI is
running under an AI coding agent, whichever database it is aimed at, and asks
for a `PRISMA_USER_CONSENT_FOR_DANGEROUS_AI_ACTION` variable. It fires *after*
this repository's routing, so the `[prisma.config]` line above it already names
the database. The right response is for a person to run the command, not for
the agent to supply the variable.

### The working loop

1. Edit `prisma/schema.prisma`.
2. `npx prisma migrate dev --name what_changed` — writes the migration and
   applies it to `phb_platform_dev`. Reset that database as often as you like;
   nothing in it is irreplaceable.
3. `npx prisma migrate deploy` — applies the finished migration to
   `phb_platform`. Forward only. It is the same command CI runs against Azure.
4. `npm run db:test:setup` — and to the test database.

Three databases, three commands, and step 2 is the only one that can go
backwards.

### When they disagree

`npx prisma migrate status` reads `DATABASE_URL`. To ask the same question of the
development database, override the variable for one command — `status` is not
gated, so the override is honoured:

```bash
DATABASE_URL="$MIGRATE_DEV_DATABASE_URL" npx prisma migrate status        # bash
$env:DATABASE_URL = $env:MIGRATE_DEV_DATABASE_URL; npx prisma migrate status   # PowerShell, then unset it
```

| Situation | How it shows | Do |
|---|---|---|
| Dev is ahead of live | You ran `migrate dev` and stopped | `npx prisma migrate deploy`, then `npm run db:test:setup` |
| Live is ahead of dev | A branch you pulled carries someone else's migration; `migrate dev` reports drift or wants to reset | `npx prisma migrate reset --force`. It reaches `phb_platform_dev` and nothing else |
| Dev holds a migration the repository no longer has | Branch switched with an uncommitted migration applied | Reset dev. This is what the database is for |
| An applied migration's checksum changed | Someone edited a migration after it ran | Dev: reset it. Live and Azure: never edit — write a forward migration. See *A migration marked `rolled_back` on live* |
| `migrate dev` wants to reset and you are not sure which database it means | The `[prisma.config]` line names it | It can only mean `phb_platform_dev`. If that line names anything else, stop: the guard is broken, not the database |
| `phb_platform` itself needs rebuilding | | There is no reset path, by design. Restore from the nightly dump — `C:\dev\bas-collector\Test-BasRestore.ps1` proves the dump restores; `pg_restore` puts it back |

**The seed follows the command.** `migrate reset` runs `prisma/seed.ts`
afterwards, and the seed connects to `DATABASE_URL`, not to Prisma's datasource.
`prisma.config.ts` redirects that variable in-process when a dev-only command is
running, so a reset of the development database seeds the development database.
Without that line, a reset of one database would seed the other. This is why
`phb_platform_dev` holds the bootstrap admin rows after a reset, and why the
guard counts readings rather than employees — readings are the rows that cannot
be re-fetched. **Not yet observed:** `tests/migrate-target.test.ts` asserts the
redirect on the source, but no reset has run under it — the one attempt was
stopped by Prisma's agent check. The first person to run
`npx prisma migrate reset --force` should confirm that `phb_platform_dev` gained
the bootstrap admin rows and that `phb_platform`'s `employees` count did not
move, then delete this sentence.

**The collector side.** `C:\dev\bas-collector\.env` names `phb_platform` too,
by design: that is where readings go. It connects as `bas_collector`, which
holds `SELECT`, `INSERT`, `UPDATE` and `DELETE` on the `bas_*` tables only,
cannot `CREATE` in the schema or the database, and owns nothing — checked on
17 September 2026 against `information_schema.role_table_grants` and
`has_schema_privilege`. So no collector command can drop or alter a table. Its
five commands (`check`, `discover`, `sync`, `run`, `status`) contain no
`DELETE`, `TRUNCATE` or `DROP` statement, and `sync --from-scratch` re-reads
from the station's oldest record rather than deleting anything. The role has no
table grants on `phb_platform_dev`, so a collector pointed there by mistake
fails on its first insert with `permission denied` instead of filling the
development database with readings. The hazard on that side was never the
collector's connection; it is that the platform's `DATABASE_URL` is the
`postgres` superuser, which is what let `migrate dev` reset anything. That is
unchanged, and this guard is what now stands in front of it.

---

## `bas_unavailable` — the BAS tables are not in this database

**Symptom.** Every BAS route answers `500` with
`{"error":{"code":"bas_unavailable","message":"Building automation data is not
available right now. Contact IT."}}`. The rest of the platform, Change Orders
included, works normally.

**Cause.** One of two, and the response deliberately does not say which — the
distinction matters to an operator and not to a browser. The log line
`bas.unavailable` names it in `outcome`:

| `outcome` | Meaning |
|---|---|
| `schema_missing` | `public.bas_readings` does not exist. The `add_bas_tables` migration has not been applied to this database |
| `unreachable` | The query itself failed. The database is down, or the connection string is wrong — not specific to BAS |

**Fix.** For `schema_missing`, apply the migration:

```
npx prisma migrate deploy
```

For `unreachable`, see *The database is unreachable* above — BAS is just where
you noticed.

**Why the check exists at all.** Without it Prisma raises
`relation "bas_points" does not exist` once per screen panel, which reads as a
code defect rather than an unapplied migration. `withBas` asks
`to_regclass('public.bas_readings')` once per request — a catalog lookup, not a
table scan — and turns it into one honest answer. It is deliberately **not
cached**: a database that gained the migration a minute ago must not keep
reporting it missing until the process restarts.

---

## An unauthenticated HTTP probe cannot tell you whether a route exists

**Symptom.** You add a module page and a module API route, curl them while signed
out, get a `302 /signin` and a `401`, and conclude they are wired up. They may
not exist at all.

**Cause.** `middleware.ts` runs before routing and answers every unauthenticated
request itself — a redirect for a page path, a `401` for anything under `/api/`.
It never consults the route table. Measured on the running dev server:

| Request | Response |
|---|---|
| `/bas` | `302 → /signin` |
| `/definitely-not-a-page` | `302 → /signin` |
| `/api/modules/bas/ping` | `401` |
| `/api/modules/bas/definitely-not-a-route` | `401` |

**Fix — what does prove it.** In order of cost:

- `npm run typecheck`. Next regenerates `.next/types/routes.d.ts` and
  `.next/types/validator.ts` from the files on disk, and `tsc` checks each page
  and route handler against the generated contract for its path. A page that does
  not exist is not in `AppRoutes`; one with the wrong signature fails to compile.
- `grep '"/bas"' .next/types/routes.d.ts` — the generated route table, straight
  from the filesystem. Stale until a dev server or a build has run since your
  edit.
- A test that imports the page or handler and calls it. `tests/bas-module.test.ts`
  does this, and it is the only one of the three that also proves the guard runs.

---

## Asserting that a page 404s needs the digest, not just the throw

**Symptom.** A test asserting `await expect(Page()).rejects.toThrow()` passes,
and the page is still broken — a missing import, a bad Prisma query, or a typo in
the module key all throw too.

**Cause.** `notFound()` from `next/navigation` signals the 404 by throwing. As of
Next 15.5 it is a plain `Error` whose `message` and `digest` are both the string
`NEXT_HTTP_ERROR_FALLBACK;404`. There is no exported type guard to check against,
so "it threw" is all a naive assertion tests.

**Fix.** Assert on the digest, which is the only part that carries the status:

```ts
const NOT_FOUND_DIGEST = "NEXT_HTTP_ERROR_FALLBACK;404";
// ...
expect((error as { digest?: unknown }).digest).toBe(NOT_FOUND_DIGEST);
```

`tests/bas-module.test.ts` wraps this in `expectPageNotFound`, whose default
value is a *message* rather than a throw — so a page that returns normally fails
the assertion instead of silently satisfying it. The digest string is a Next
internal and could change on a major upgrade; when it does, this assertion fails
loudly, which is the correct outcome.

---

## A new module is registered and still nobody can see it

**Symptom.** The row is in `modules`, the page and routes exist, the tests pass —
and the sidebar shows nothing. Signing out and back in does not help.

**Cause.** Three separate things have to be true, and adding the module only
does the first:

1. **The row exists.** `prisma/seed.ts` inserts it. The seed does not run by
   itself — `npm run seed` locally, and on deploy.
2. **The employee holds a grant.** The seed issues **no grants** and there is no
   endpoint that creates one implicitly. An admin grants it at `/admin`. This is
   deliberate: first sign-in creates an employee with zero modules.
3. **The row is `active`.** A module an admin hid stays hidden, and re-seeding
   does not un-hide it — `status` is absent from the upsert's `update` block on
   purpose. A grant on a hidden module still gets a `404`.

**Fix.** Check them in that order:

```sql
SELECT key, display_name, sort_order, status FROM modules ORDER BY sort_order;
SELECT m.key FROM module_grants g JOIN modules m ON m.key = g.module_key
  JOIN employees e ON e.id = g.employee_id WHERE e.email = 'you@phb1899.com';
```

**Also worth knowing:** `modules.icon` is stored and served but nothing renders
it — `components/sidebar.tsx` draws labels only. `icon: "gauge"` on the `bas` row
is metadata for a later screen, not a missing image.

---

## Why an ungranted employee gets 404 and not 403

Not a failure — the behaviour someone will eventually try to "fix". Both the BAS
page and every BAS route answer a missing grant with `404 Not found.`, and the
body names nothing: no module key, no table, no mention of the word building.

The platform does not confirm that a module exists to someone who cannot use it.
`403` would confirm it. This is decided once, in `lib/authz/http.ts`, and both
`withBas` and `withMailbox` inherit it; the page reaches the same outcome through
`notFound()`.

The order inside `withBas` carries the same intent: **authorization, then
validation, then availability.** A caller without the grant must not learn what a
valid request body looks like, so the Zod parser does not run until the grant
check has passed — asserted in `tests/bas-module.test.ts`, which fails if the
parser is called at all.

---

## `prisma.basPoint` is undefined, and the schema looks fine

**Symptom.** `prisma.basPoint`, `tx.basOrg`, any BAS model — `undefined` at
runtime, `TypeError: Cannot read properties of undefined (reading 'create')`.
`schema.prisma` declares all twelve models. The database has all twelve tables.
`npx prisma validate` is happy.

**Cause.** The generated client under `lib/generated/prisma` is stale. It is
written by `prisma generate`, and:

- `prisma migrate dev` runs `generate` for you
- `prisma migrate deploy` does **not**
- editing `schema.prisma` and hand-writing the migration SQL does **not**
- `lib/generated/` is in `.gitignore`, so a fresh clone, a new machine or a CI
  runner has no client at all until something generates one

B1 landed this way. `lib/generated/prisma/models/` held seven files — the Phase-1
models — and none of the twelve `Bas*` ones, for the whole of B1 and B2. Nothing
complained because no code referenced a BAS model yet. The first line of B3 would
have.

**Fix.**

```bash
npx prisma generate
```

**Check it, rather than assuming:**

```bash
ls lib/generated/prisma/models/
```

Nineteen files today: seven platform models and twelve `Bas*`. If `BasPoint.ts`
is missing, nothing that touches BAS data can work.

**This is now prevented rather than documented.** `package.json` declares
`"postinstall": "prisma generate"`, so `npm ci` and `npm install` cannot leave a
stale client behind. You should only see the symptom above on a `node_modules`
installed before that hook existed — reinstall, or run `npx prisma generate`.

**The hook changes the Dockerfile, and would have broken it.** Stage 1 copied
only `package.json` and `package-lock.json` before `npm ci`, so the postinstall
had no schema to read. Reproduced exactly, by simulating that stage:

```
> prisma generate
Error: Could not find Prisma Schema that is required for this command.
npm error code 1
```

So stage 1 now copies `prisma/` and `prisma.config.ts` before `npm ci`. Those two
are all `prisma generate` reads; it needs no database, because
`prisma.config.ts` resolves `DATABASE_URL` to `""` when unset and `generate`
never connects.

**The cost, so nobody rediscovers it:** that layer used to be cached on the
lockfile alone, and a schema edit now invalidates `npm ci` as well. That is the
price of the hook failing loudly. **Do not** reach for `|| true` or
`--ignore-scripts` instead — a generate that silently does nothing is the exact
failure the hook exists to prevent, and it would put you back here without the
error message.

**Also worth knowing:** npm 11 gates *dependency* install scripts behind
`allowScripts` in `package.json`, but the root package's own `postinstall` runs
regardless. It is not affected by that list. Verified by running `npm ci`.

`npm run typecheck` catches a stale client the moment any code references a BAS
model, because the types come from the same schema. It cannot catch it before
then, which is why the hook matters.

---

## Prisma `///` comments are not SQL comments, and the AI can only see SQL ones

**Read this before adding a table or column to the BAS schema.**

**The rule.** Prisma models columns and indexes. It does **not** emit `///` doc
comments as SQL `COMMENT ON`. A `///` comment reads beautifully in
`schema.prisma` and is completely invisible from inside a query.

That matters here more than in most projects, because
`bas_v_data_dictionary` — the view whose entire purpose is to be selected and
pasted into an LLM prompt — reads `col_description()` and `obj_description()`
straight out of the PostgreSQL catalog. It can only ever see what a migration
wrote.

**What went wrong once.** The port from the standalone database dropped the
comments, and nothing noticed for two phases:

| | standalone `bas` | platform, before | platform, now |
|---|---|---|---|
| `COMMENT ON TABLE` | 12 | 0 | **12** |
| `COMMENT ON COLUMN` | 22 | 2 | **22** |
| `COMMENT ON VIEW` | 6 | 6 | 6 |

The dictionary was 211 rows carrying two annotations: column names and types,
which a model could have guessed, and no statement of what any of it means.
Restored by the `add_bas_comments` migration. Now 18 of 18 objects have a
description and 22 columns are annotated, which is the floor verify.py asserted.

**So when you add a `bas_*` table or column:** write the prose in
`schema.prisma` as usual *and* add a `COMMENT ON` to the migration. The `///`
comment is for whoever reads the schema; the SQL comment is for whatever queries
the database. `tests/bas-schema.test.ts` fails if any object has no description,
so a new table cannot land without one — but it cannot force a *column* comment,
so that part is on you.

**Check it:**

```sql
SELECT count(*) FILTER (WHERE column_description IS NOT NULL) AS annotated,
       count(DISTINCT object_name) FILTER (WHERE object_description IS NOT NULL) AS described,
       count(*) AS rows
  FROM bas_v_data_dictionary;
```

`22 | 18 | 211` today. An `annotated` count near zero is this failure returning.

**Safe to hand-write.** Prisma does not diff comments, so `COMMENT ON` in a
migration produces no drift and no future `migrate dev` proposal — the same
reason the triggers, CHECK constraints and views in `add_bas_tables` are
invisible to it. `COMMENT ON` replaces rather than appends, touches no data, and
takes no lock worth the name.

**Two things `add_bas_comments` deliberately does not restate:**
`bas_points.roll_horizon_s` and `bas_v_reading.ts_local`. `add_bas_tables`
already carries both, and its `roll_horizon_s` wording is *better* than the
original because it names the trigger that maintains the column — which the
standalone schema had no reason to mention. Re-stating the original would be a
downgrade, and there is a test asserting it has not happened.

---

## A migration fails with `syntax error at or near "||"`

**Symptom.** `prisma migrate deploy` stops on a `COMMENT ON` statement and points
at the second line:

```
COMMENT ON TABLE bas_orgs IS
  'Portfolio owner - the customer or business unit that owns a set of ' ||
```

```
DbError { severity: "ERROR", code: SqlState(E42601),
          message: "syntax error at or near \"||\"" }
```

**Cause.** `COMMENT ON ... IS` takes a string **constant**, not an expression.
`'a' || 'b'` is a perfectly good expression and is rejected outright here. The
same text works fine in a `SELECT`, which is what makes it surprising.

**Fix.** Adjacent string literals, separated by whitespace that contains a
newline. SQL joins those into one constant, and `COMMENT ON` accepts it:

```sql
COMMENT ON TABLE bas_orgs IS
  'Portfolio owner - the customer or business unit that owns a set of '
  'buildings. One row today; the table exists so that multi-customer data '
  'never has to be retrofitted.';
```

No operator. Just two quoted parts on separate lines. Every long comment in
`add_bas_tables` and `add_bas_comments` is written this way, and so was the
original `001_core_schema.sql`.

### Then clear the failed migration before retrying

A `migrate deploy` that fails partway leaves the migration recorded in
`_prisma_migrations` with `finished_at` NULL. Every later `deploy` refuses to
proceed until that is resolved, and it is the same state
`tests/global-setup.ts` reports as *started but not finished*:

```sql
SELECT migration_name, finished_at, applied_steps_count
  FROM _prisma_migrations ORDER BY started_at;
```

`applied_steps_count = 0` means nothing from the file was applied — check that
before deciding, because the answer changes what you do next.

**Nothing applied** — mark it rolled back, fix the SQL, deploy again:

```bash
npx prisma migrate resolve --rolled-back 20260821151125_add_bas_comments
npx prisma migrate deploy
```

**Partly applied** — a migration with no transaction wrapper can get halfway.
Undo the applied part by hand first, or the retry fails on an object that already
exists. Prisma wraps each migration in a transaction, so for these files
`applied_steps_count = 0` is the normal case.

This is safe for a comments-only migration: `COMMENT ON` touches no data, so a
failed attempt destroys nothing. It would not be safe to assume for a migration
that writes rows.
---

## A migration marked `rolled_back` on live, and why an applied migration is never edited

**Symptom.** `_prisma_migrations` on the live database shows
`20260821151125_add_bas_comments` twice: one row with `rolled_back_at` set and
`applied_steps_count = 0`, one finished a minute later. Someone reads the first
row and concludes the file never ran on live, so edits to it would be safe.

**What actually happened.** The first application on 2026-08-21 at 15:13 failed
on the `||` described in the section above. It was marked rolled back with
`prisma migrate resolve --rolled-back`, the file was fixed, and the next
`migrate deploy` at 15:14 **re-applied it** — Prisma retries a migration marked
rolled back. The comments are on live: compared column by column through
`bas_v_data_dictionary` on 2026-09-17, live and a fresh database both carry 45
described columns and 19 described objects, with no difference in either
direction.

**What is still true, and is the trap.** An applied migration never runs again
where it has been applied. Anything edited into `add_bas_comments` after
21 August reaches every *fresh* database — the test suites build one, and pass —
and never reaches live. The same is true of every applied migration; this one
has simply already been mistaken for one that would re-run.

**The rule.** Never edit a migration that has been applied anywhere, not even
to add a comment. Write a new one. `20260917235000_restate_bas_comments`
re-states the whole intended comment set (with the `bas_readings.status`
wording from the 24 August correction, not the 21 August one) and is the
convergence point: `COMMENT ON` is idempotent, so it changes nothing on live and
produces the same state on a fresh database.

**Why "not even a comment".** Prisma checksums `migration.sql` when it applies
it. Adding a comment to the applied file was tried on 2026-09-17: `migrate
status` and `migrate deploy` said *Database schema is up to date* — neither
checks the checksum — but `prisma migrate dev` said *"was modified after it was
applied. We need to reset the database. All data will be lost."* Against the
development database, which is the one the BAS collector writes to, accepting
that prompt destroys `bas_readings`. So the do-not-edit note for
`add_bas_comments` is a `README.md` **beside** the file, which Prisma does not
checksum, and the file's own bytes are unchanged. See also *Editing a
migration that has already been applied*, above, for the local recovery.

---

## The vocabularies are empty, and nothing errors

**Symptom.** `SELECT count(*) FROM bas_point_roles` returns **0**. Every point
reads as unclassified, `bas_v_setpoint_pair` and `bas_v_command_status_pair`
return nothing at all, and every cross-equipment question silently has no answer.

**Why this is the nastiest shape of failure in this module.** Nothing errors.
`point_role` is nullable by design — an unclassified point is a visible backlog
item, not an error — so an empty vocabulary looks exactly like a building nobody
has labelled yet, and both pairing views returning zero rows looks like a
building with no setpoints.

**Cause.** The seed has not been run. The 91 point roles and 25 equipment types
are reference data and live in `prisma/bas-vocabularies.ts`, installed by
`prisma/seed.ts` alongside positions and departments. They used to be created by
nothing at all: they reached the development database only because
`scripts/bas-import.ts` copied them out of the standalone `bas` database, so a
fresh database came up empty and said nothing about it.

**Fix.**

```bash
npm run seed
```

It prints what it wrote, and the count is the point:

```
Seeded 91 BAS point roles (12 setpoint links, 8 status links) and 25 equipment types.
```

**Check:**

```sql
SELECT count(*) FROM bas_point_roles;      -- 91
SELECT count(*) FROM bas_equipment_types;  -- 25
SELECT count(*) FROM bas_point_roles WHERE setpoint_for IS NOT NULL;  -- 12
SELECT count(*) FROM bas_point_roles WHERE status_of IS NOT NULL;     -- 8
```

**The test database is empty on purpose**, and that is not this failure.
`npm run db:test:setup` applies migrations and deliberately does not seed,
because `tests/setup.ts` truncates between files. The BAS tests build their own
`zztest_` vocabulary, so they depend on neither a seed nor an import having run.
`tests/bas-vocabularies.test.ts` runs the real seeder inside a rolled-back
transaction, which is how the 91 / 25 / 12 / 8 counts are asserted without
leaving 116 rows behind.

### Adding a role

Add it to `prisma/bas-vocabularies.ts` and re-run the seed. Never as an ad-hoc
string at ingest time — a role that is not in that file is invisible to every
generic rule and every cross-equipment comparison.

**The seeder writes in two passes, and the order is not optional.**
`setpoint_for` and `status_of` are self-referencing foreign keys on
`bas_point_roles`, so a single ordered pass would depend on every role appearing
after the role it points at — one reordering away from a foreign-key violation.
Every row is written first with no links, then the links are applied once all 91
exist. `002_vocabularies.sql` does the same thing for the same reason.

**It never deletes.** A role a point already references cannot be removed — the
foreign key is `RESTRICT` — and silently dropping vocabulary out from under
existing data would be worse than saying so. A role in the database that the repo
does not declare is reported and left alone:

```
bas_point_roles contains 1 role(s) this repo does not declare: ...
```

Add it to the file, or remove it by hand once nothing references it.

**Links are declarative including their absence.** Pass two writes
`setpoint_for` and `status_of` for *every* role, null included, so deleting a
link from the file deletes it from the database rather than leaving a stale one.

### How the port was verified, and why counts were not enough

The 116 rows were parsed out of
`C:\dev\bas-db\migrations\002_vocabularies.sql` and then compared field by field
against the same rows in the development database, which the import had populated
from that same source. Both had 91 and 25, and the counts agreed at every stage.

The field-by-field comparison found a corrupted value anyway: one description had
been broken across a line at a hyphen and rejoined with a space, turning
`reviewed-but-not-mappable` into `reviewed-but-not- mappable`. Every count-based
check passed with that in place.

**Counts do not verify a data port. Compare the rows.**

## The BAS tests, and how to check that they can still fail

`tests/bas-schema.test.ts` and `tests/bas-views.test.ts` cover the half of the
schema Prisma cannot see: thirteen CHECK constraints, the `roll_horizon_s`
trigger, and the six views. They are ported from
`C:\dev\bas-db\scripts\verify.py`.

**Every test runs inside a transaction that is always rolled back.**
`tests/bas-fixture.ts` does this deliberately rather than for tidiness:
`bas_readings` rows cannot be re-fetched from anywhere, so the BAS suite is
written so that it cannot leave a row behind even when it throws halfway
through. `resetDb()` is not involved and never truncates a `bas_*` table.

**Confirm no residue after a run:**

```powershell
$u = ((Select-String -Path .env.local -Pattern '^TEST_DATABASE_URL="?([^"]+)"?').Matches[0].Groups[1].Value.Trim()) -replace '\?.*$',''
psql $u -c 'SELECT (SELECT count(*) FROM bas_orgs), (SELECT count(*) FROM bas_readings)'
```

Both zero. Anything else means a test committed.

**To check the tests can actually fail** — worth doing after editing them, and
the reason two real defects were found while writing them — break the schema on a
throwaway clone rather than on the test database:

```bash
ADMIN="postgresql://postgres:PASSWORD@localhost:5432/postgres"
MUT="postgresql://postgres:PASSWORD@localhost:5432/phb_mutant"

psql "$ADMIN" -c 'CREATE DATABASE phb_mutant TEMPLATE phb_platform_test'
psql "$MUT"   -c 'ALTER TABLE bas_readings DROP CONSTRAINT bas_readings_at_most_one_value'
TEST_DATABASE_URL="$MUT" npx vitest run tests/bas-schema.test.ts
psql "$ADMIN" -c 'DROP DATABASE phb_mutant'
```

`TEMPLATE` needs no open connections to the source database, and the clone is
instant. Measured results — each mutation must fail the tests named and no
others:

| Mutation | Tests that must fail |
|---|---|
| Drop `bas_readings_at_most_one_value` | 2 — the two-value and three-value refusals |
| Drop the `bas_points_roll_horizon_maintain` trigger | 9 — every horizon test plus the three `roll_risk` classifications |
| Drop `bas_readings_pkey` | 3 — both idempotency tests and the duplicate refusal |
| Dictionary predicate to `nspname = 'public'` alone | 3 — platform tables, stray objects, platform columns |
| Dictionary predicate left at `nspname = 'bas'` | 6 — everything about the dictionary |
| `bas_v_reading` timezone hardcoded to `'EST'` | 1 — the summer/EDT assertion, and only that one |
| `COMMENT ON TABLE bas_* IS NULL` for all twelve | 1 — every-object-has-a-description |
| Drop the 20 restored column comments | 1 — column-level annotation |
| Overwrite `roll_horizon_s` with the pre-trigger wording | 1 — column-level annotation |
| Set one description to `'   '` | 1 — column-level annotation, via the empty-prose check |

The vocabulary tests are mutated in the declaration rather than the database,
because the seeder is what writes it. Restore the file afterwards and confirm by
checksum:

| Mutation to `prisma/bas-vocabularies.ts` | Tests that must fail |
|---|---|
| Point a `setpointFor` at a role that does not exist | 9 — the declaration check fires first and names the cause |
| Delete one role | 3 — both count assertions and idempotency |
| Remove `isSetpoint` from a role that has a `setpointFor` | 1 — flags-agree-with-links |

**Three defects this found**, all of which had passing tests before the mutation:

1. `expectRejection` committed its fixture when the body unexpectedly *succeeded*
   — so dropping one constraint turned 4 expected failures into 15, and left
   `bas_*` rows in the test database. A helper that expects a failure has to roll
   back on success too.
2. The annotated-column floor of twenty, ported from verify.py, was asserting a
   state the schema had never been in. Held at 2 until `add_bas_comments` made
   twenty true, then raised.
3. A word broken across a line during the vocabulary port. Not found by mutation
   but by the same instinct — see *How the port was verified* above. No count
   check would ever have caught it.

---

## `npm run build` fails with `PageNotFoundError: Cannot find module for page: /_document`

**Symptom.** The build compiles, then dies at *Collecting page data* with that
error. Nothing in the repository is wrong, and the same build passes a minute
later.

**Cause.** The test suite was running at the same time.
`tests/deploy-guards.test.ts` and `tests/migrate-target.test.ts` spawn Next
processes that write into the same `.next` directory the build is filling.
Seen 2026-09-18 with the full suite in the background.

**Fix.** Let `npm test` finish, then run the build on its own. Run them one
after the other, never together.

---

## `npm run build` fails locally with `SsoConfigurationError`

**Symptom.** A local `npm run build` gets through linting and types, then dies at
*Collecting page data* with `AUTH_MICROSOFT_ENTRA_ID_SECRET is set in production`
and `Failed to collect page data for /api/...`.

**Cause.** Deliberate. `next build` runs with `NODE_ENV=production`, and
production refuses to start with the SSO client secret set (prohibition 7;
`buildEntraProvider` in `lib/auth/entra-provider.ts`). Your `.env.local` holds
that secret for local sign-in, which is allowed in development, and Next loads
it into the build. CI never hits this: `ci.yml` builds without the secret.

**Fix.** Do not remove the guard or the secret. Build with the variable blanked
for that one command. Next only takes a value from `.env.local` when the
variable is not already set, and `secretOrNull` treats whitespace as absent. In
PowerShell it has to be a space, because assigning `""` deletes the variable:

```powershell
$env:AUTH_MICROSOFT_ENTRA_ID_SECRET = " "; npm run build; Remove-Item Env:AUTH_MICROSOFT_ENTRA_ID_SECRET
```

In bash: `AUTH_MICROSOFT_ENTRA_ID_SECRET=" " npm run build`.

---

## The suite refuses to start when the test database is behind

The guard the earlier entry asks for now exists: `tests/global-setup.ts`, wired
in as vitest's `globalSetup`, so it runs **once** before any test file rather
than once per file.

It compares the directory names under `prisma/migrations` against
`_prisma_migrations` in the test database and stops the run if any migration is
missing, unfinished, or rolled back. On success it prints what it checked:

```
[test-db] 6/6 migrations applied; latest 20260821150733_add_bas_tables
```

**That count is the point.** A guard that verifies nothing and reports success is
the failure this repo has hit three times — see the `RESTORE VERIFIED` note under
*Importing the standalone BAS database*. If the count ever reads `0/0`, the guard
is broken, not the database.

On failure it exits non-zero before collecting a single test, and names the
missing migrations. Verified against all three failure modes: a database with no
`_prisma_migrations` table at all, one behind by a single migration, and one with
a migration recorded as started but never finished.

**What it deliberately does not check:** checksum drift. Prisma detects an edited
migration and reports it far better than this could — see *Editing a migration
that has already been applied*.

---

## Timestamps written through Prisma were four hours out

**Found on 24 August 2026, building B3. It had been true since Phase 1 and
nothing had caught it.** Read this before writing any query that compares a
timestamp against `now()`.

**Symptom.** A reading written five minutes ago reported as **235 minutes in the
future**. `SELECT now()` read back through Prisma was four hours behind the
process clock. Nothing threw, nothing logged, and every existing test passed.

**Cause.** Prisma's driver-adapter layer moves a `timestamptz` across the
boundary as a naive wall-clock string with the offset **discarded**. The
PostgreSQL session's `TimeZone` then supplies one. Measured against
`phb_platform_test`, whose session timezone was `America/New_York`:

```
JS  new Date()                     2026-08-24T12:59:30.599Z
  written through Prisma, stored   2026-08-24 12:59:30.599-04   (+4 h)
SELECT now(), as text              2026-08-24 08:59:30.809-04
  the same now(), parsed by Prisma 2026-08-24T08:59:30.809Z     (-4 h)
```

**Why nobody noticed.** Writes gain the offset and reads lose it, so the two
cancel exactly. A value written through Prisma and read back through Prisma is
unchanged, which is what almost every test does. Everything that crosses the
boundary once is wrong:

- any SQL comparing a Prisma-written timestamp against `now()`, `age()` or
  another server-side clock — which is every number on Collection Health;
- any timestamp Prisma hands to a browser;
- and the error moves with DST, so it is five hours for half the year.

It is also invisible on a UTC machine, so it would have reproduced in Ohio and
not in CI.

**Fix.** `lib/db/adapter.ts` — one place, used by the application, the test
suite and the scripts:

```ts
new PrismaPg({ connectionString, options: "-c timezone=UTC" })
```

With the session pinned to UTC the discarded offset is `+00` and both directions
become exact. **Do not remove it, and do not construct a `PrismaPg` anywhere
without going through `createPgAdapter`.** A second connection configured by
hand reintroduces this silently.

This changes only how a connection *interprets and renders* timestamps. Nothing
is stored differently — `timestamptz` is an absolute instant on disk in every
session — so no migration and no backfill is involved.

**What was already stored wrong, and what was not.**

| | Affected? |
|---|---|
| Columns with `@default(now())` — `created_at`, `audit_events.created_at` | **No.** PostgreSQL computed them |
| `bas_*` rows | **No.** The collector and `scripts/bas-import.ts` use raw `pg`, not Prisma |
| Columns Prisma wrote from a JavaScript `Date` — `employees.last_login_at`, `sessions_valid_after`, `draft_locks.expires_at` | **Yes**, by the offset in force when they were written |

Nothing has been rewritten. The affected columns are development-database
metadata and each is either re-derived on the next sign-in or expired already.
**Decide before go-live** whether any production row needs correcting; the
correction is `column - interval '4 hours'` scoped by when it was written, and
getting the DST boundary wrong makes it worse rather than better.

**The regression test** is in `tests/bas-collection-health.test.ts`, *a timestamp
written through Prisma survives a comparison in SQL*. It has to cross the
boundary in both directions to have teeth: a JS `Date` written by Prisma, and
the subtraction done by PostgreSQL. A test that writes and reads back through
Prisma alone passes either way, which is exactly how this survived four phases.

---

## Collection Health disagrees with Grafana

**Grafana is the oracle, not the other way round.** It reads the same data and
its queries were run against it before the dashboard shipped. If a number
disagrees, the screen is wrong.

```bash
npx tsx scripts/bas-health-oracle.ts            # the screen vs Grafana's own SQL
npx tsx scripts/bas-health-oracle.ts --source   # platform db vs standalone db
```

The default run calls `getCollectionHealth` — the real service the route calls —
and runs the dashboard's panel SQL against the same database in the same moment,
then prints both answers side by side. Read-only on every connection. Exit code
1 on any disagreement.

The only edit made to a Grafana query is the schema rename: the standalone
database calls these `bas.reading` and `bas.v_collection_health`, the platform
calls them `public.bas_readings` and `public.bas_v_collection_health`.

**Two differences are expected and are not defects.**

*Drift, on `--source` only.* Grafana's datasource is the **standalone** `bas`
database, whose collector keeps running after an import. One collector cycle of
difference — twelve more readings, one more run, fifteen fewer minutes of
staleness — is the standalone database being ahead, not the platform being
wrong. Measured on 24 August: nine panels differed and every one of them was
exactly one 15-minute cycle. Anything structural differing — active points,
unclassified, points at risk, gap counts, roll horizons — is a real
disagreement.

*Fractional seconds.* The screen carries a `timestamptz` to the browser as a
JavaScript `Date`, which holds milliseconds, so `12:35:45.386223` arrives as
`12:35:45.386`. The two sides also *spell* the same instant differently:
PostgreSQL prints `14:05:00.02` where `toISOString` prints `14:05:00.020`. The
comparison pads to exactly three digits as well as truncating to them — a rule
that only truncated reported a difference between two spellings of one number. The screen renders to the minute and never writes, so this is
display truncation and nothing more. **It is not the same as the import bug** —
see *The first BAS import corrupted every timestamp*, where the truncated value
was written back and the microseconds were destroyed. The oracle script compares
timestamps at millisecond resolution and says why, in a comment, so that nobody
later "fixes" it into a comparison that stops comparing.

---

## Collection Health says everything is fine and you know it is not

**The screen is deliberately built so that a healthy present cannot hide a
damaged past.** If it looks calm, check these four things before believing it —
each answers a different question and they routinely disagree.

| What it answers | Where |
|---|---|
| Is the collector running **right now** | *Since newest reading* tile, and the *Recent collector runs* list |
| Is data being lost **right now** | *Points at risk of data loss* tile |
| Did the collector **stop for longer than the station remembers** | *Longest collector silence* banner |
| Has data **already been destroyed** | *Recorded data gaps* table, `roll_overwrite` rows |
| Has the station **stopped offering a history** | *No longer reported by the station* card, each point by name with its last record — shown only when it fails; when it passes it is half of the one-line *Checks:* row under the tiles |
| Does the platform **hold what the station holds** | *Station count against ours* card, each short point with both numbers — same rule: a full card on failure, the other half of the *Checks:* row on a pass |
| Is a sensor **dead while still reporting** | *Values that have stopped changing* card, each point with how long, at what value, and when it was last different — same rule again: a full card when something is flagged, *values still changing (N judged)* on the *Checks:* row when nothing is. See *Collection Health says a value has stopped changing* |

The development database on 24 August 2026 is the worked example, and it is
worth understanding because it is the case a naive screen gets wrong:

- Every tile reads healthy. Four active points, all `roll_risk = 'ok'`, **zero**
  at risk. That is correct — the collector ran half an hour ago and Grafana says
  zero too.
- The *longest collector silence* banner is **red**: `64.3 h (2.7 days)` between
  21 Aug 16:05 and 24 Aug 08:20 — the laptop was closed over the weekend —
  against a **41.7 h** roll horizon.
- The *recorded data gaps* table has **four** `roll_overwrite` rows of 22.6 h
  each. That data existed on the station and the station destroyed it before we
  read it.

So roughly ninety point-hours are gone permanently, and **the five tiles are
still right to be green.** `roll_risk` is computed from
`now() - last_record_ts`, which is a question about the present. Once collection
resumes, every point returns to `ok` and the tiles have no memory of the outage.

That is why the banner and the gaps table exist. **A Collection Health screen
built only from the tiles would have shown four green points and nothing else
on the morning after ninety hours of data were destroyed.**

The run chart carries the same signal a third way: it is plotted on a real time
axis rather than by run number, so the outage is a hole with a 2,000-record
backfill spike on the far side of it. A bar chart spaced evenly by run would
have drawn 21 August and 24 August adjacent and shown nothing at all.

---

## The collector fires on cadence and collects nothing

**This is the failure mode that looks most like health.** The scheduled task
succeeds, the machine is awake, and not one reading arrives.

| | |
|---|---|
| **Symptom** | `BAS Collector Sync` shows `LastTaskResult 0` and fires on cadence, and the health check may read OK — but no new readings appear. `logs\collector.log` shows `Timed out connecting to https://196.1.1.213/obix/...` on every point, and `bas_ingest_runs` gains rows with `points_succeeded 0`. |
| **Cause** | **The collector host is not on the building network.** The JACE at `196.1.1.213` is a private address and there is no VPN. Working from home, or a laptop carried off site, produces zero collection even with the machine awake and the task firing perfectly. |
| **Fix** | Run the collector on a machine that stays on the building network. `Test-NetConnection 196.1.1.213 -Port 443` confirms reachability. This is why the always-on host must be **at the office**, not merely always on. |

**Telling the two outage causes apart.** They are indistinguishable in the tiles
and they need different fixes, so count the run rows inside the gap:

| Inside the gap | What happened | Fix |
|---|---|---|
| **No `bas_ingest_runs` rows at all** | The machine was off or asleep, so the task never fired | Keep the machine awake |
| **Rows present, `points_succeeded 0`** | The machine was on but off the building network | Get it back on the building network |

`healthcheck.py` *(phb-bas)* check **1b** now makes that distinction
automatically. It reports outages that have **already recovered** — which check 1
structurally cannot, because check 1 asks whether collection is healthy *right
now* and goes green the moment collection resumes — and it counts the failed runs
inside each gap to say which of the two causes it was. Before 1b existed, both
causes went unreported as soon as collection came back.

What each real outage destroyed is in `docs/09-bas-what-is-built.md` under
*Proven in operation*.

---

## A BAS run says `ok` and a point holds nothing — or a point reads `incomplete`

**Found on 2026-09-16, on the first sync of the PHBoffice JACE.** Recorded
because the run status could not have told you, and because the fix spans both
repositories.

| | |
|---|---|
| **Symptom** | The first sync reported *28/28 points ok, 9,784 records, status ok*. Four points had collected **zero** records and three had collected two. Read live from the station: `Occupied` held 419 records back to 2024-02-21, `System_Enable` 317, `OccupancyCommand` 71, `OperatingState` 320. Nothing in `bas_ingest_runs` or `bas_sync_checkpoints` said anything was wrong — `last_status` was `ok` for all of them. |
| **Cause** | The collector's first-sync window was `INITIAL_BACKFILL_DAYS = 30`. Those are change-of-value histories and had last changed on 2026-08-12, five days before the window began, so every request came back empty, and an empty pass is a successful pass. Against a 500-record rolling buffer holding six days the same window looks exactly like *took everything*, which is why the interval points read 495–498 and nobody noticed. |
| **Fix** | Two, both in the collector *(phb-bas, 2026-09-17)* and both proven in `test_completeness.py` there. A point with no checkpoint now starts at **the station's own oldest record** and pages forward 1,000 at a time, capped per pass and resumed next pass. And every pass **compares the station's reported `count` against what we hold** inside its reported span, recording the verdict on the point. |

**What the platform holds, as of `add_bas_completeness`.** On
`bas_sync_checkpoints`: `completeness` (`unknown` / `complete` / `backfilling` /
`incomplete`, a CHECK), `station_count`, `station_start`, `station_end`,
`held_count`, `completeness_checked_at`, and `completeness_note` — the
comparison as a sentence. On `bas_ingest_runs`: `points_incomplete` and
`points_backfilling`. **A run with an incomplete point is `partial`, never
`ok`.**

```sql
SELECT p.display_name, c.completeness, c.station_count, c.held_count, c.completeness_note
  FROM bas_sync_checkpoints c JOIN bas_points p USING (point_id)
 WHERE c.completeness <> 'complete';
```

| State | Meaning | Do |
|---|---|---|
| `incomplete` | The station holds more than 5 records we do not, **after asking for everything**. Nothing further arrives on its own | `phb-bas` RUNBOOK → *A point reads INCOMPLETE*. Start with `sync --from-scratch --only <point>` |
| `backfilling` | Short, and this pass hit the per-point request cap. Expected on a large first sync; `held_count` grows every pass | Nothing, while it grows |
| `unknown` | The station reported no count for this history. **Not green** — see § 28 | Look at the history object on the station |
| `complete` | Within 5 records of the station's own count | — |

**Deploy order matters.** The migration is the platform's; the logic is the
collector's. Apply `add_bas_completeness` **before** updating the collector
checkout at `C:\dev\bas-collector`: the collector refuses to run against a
schema without these columns and records a `failed` run saying so, rather than
failing every point on a bare database error after the run row was opened.

**Where the line is, and why it is not a percentage.** Five records, fixed. The
collector reads the history object *before* its query and fixes the query's
upper bound *after*, so a record the station writes mid-pass lands in our
window rather than in its count — that drift is closed by ordering. What is
left is two records in one millisecond (one row under the `(point_id, ts)`
key) and a rolling buffer dropping a record between the two requests on a first
sync; five is that with headroom. A percentage would hide more the bigger the
archive, and a customer Supervisor holding years is exactly where a hole
matters most: 1 % of a five-year one-minute history is eighteen days.

**Where it is read.** Later the same day, because a detector that writes a
column nobody reads is the 28 August failure again. `bas_v_collection_health`
carries `completeness`, `completeness_note`, `station_count`, `held_count` and
`completeness_checked_at` (`add_bas_measured_horizon_and_visibility`). The
Collection Health screen shows a *Station count against ours* card — red from
one `incomplete` point, amber for `backfilling` or `unknown` — listing each
such point by name with both numbers, plus a *Completeness* column in the
per-point table. When every active point was checked and agrees the card is
not drawn; the check is reported as *station counts match* on the one-line
*Checks:* row (see *Collection Health shows one line of checks where two cards
used to be*).
`healthcheck.py` *(phb-bas)* check 2b reports `incomplete` as CRITICAL,
`backfilling` as informational, `unknown` as WARNING. A point with no
checkpoint row at all reads `unknown` everywhere: never checked is not the
same as checked and fine, and `tests/bas-collection-health.test.ts` asserts
that a NULL never renders as `complete`.

**The first live result was a false positive, and the cause was the station's
clock.** Two chattering points on PHBoffice read `incomplete` by 70 records
and `--from-scratch` fetched nothing. The JACE's clock is 22 minutes ahead of
the collector host; the collector's query was bounded at the host's `now`; the
station's newest 22 minutes were in the host's future. The query carries no
upper bound now, and the offset is measured every pass — see the next section.

**The roll-overwrite gap detector changed with it.** It used to infer what the
station still held from `capacity × collection_interval_s`. The station reports
its own oldest record, so the gap's end is now that observation, and the
inference is the fallback for a station that reports no `start`. A
change-of-value history — `Occupied`, 419 records over 2.5 years — has no
interval, and the inference was never right for it.

**And the roll horizon itself is measured.** When the station reports
`count >= capacity` the buffer is full and rolling, and `end - start` is how
long it retains. The collector records that span every pass
(`bas_sync_checkpoints.observed_span_s`); the view derives `measured_horizon_s`
from it only when the buffer is full, exposes `horizon_s` as measured-else-
configured and `horizon_source` to say which, and computes `roll_risk` from
`horizon_s`. A change-of-value point needs only `capacity` filled in to stop
reading `roll_horizon_unknown`. `Unit_Status_Mode`: 500 records over about two
hours, sixty times shorter than every interval point on the same JACE, and
until this it was the most at-risk point on the station and said "unknown".
The screen's *Roll horizon* column marks a measured value. A measured horizon
shorter than four polls is CRITICAL in `healthcheck.py` (check 2c) and is
**collected, not refused** by the collector — refusing the station for one
chatty point would stop the other 25; a *configured* unsafe horizon is still
refused, as before. Both migrations must be applied before the collector is
updated; it refuses to run on a schema missing either.

---

## A BAS station's clock is wrong

**Found on 2026-09-17, as the cause of the completeness check's first false
positive.** Measured, not inferred: `/obix/about` on both live stations,
compared against the host clock at the midpoint of the request.

| Station | Offset | Niagara |
|---|---|---|
| SpringGroveLabComputer | +0.2 s | 4.15 |
| PHBoffice | **+1336 s** (22 min 16 s ahead) | 4.10 |

| | |
|---|---|
| **Symptom** | `healthcheck.py` reports `[WARNING] Station clock is 22 min 16 s ahead of the collector host: PHBoffice (...)`; the collector prints `STATION CLOCK is 22m16s ahead of this host` every pass; `bas_stations.clock_offset_s` is more than 60 either way. Older symptom of the same cause: *minutes ago* on the Collection Health screen is impossibly small or negative for that station's points, and on a collector from before 2026-09-17 its chattering points read `incomplete` and would not close. |
| **Cause** | The JACE's clock. No NTP source reachable from the building network, and a 4.10 station that has drifted. It is the station, not the host: the other station agrees with the host to a fifth of a second. |
| **Fix** | On the station. Workbench → the station's *PlatformServices*, set the time and give it an NTP server it can reach, or have whoever commissions the JACE do so. Then watch `clock_offset_s` on the next pass. |

**What the platform does and does not do about it.** The collector measures
the offset every pass and records it on the station row with
`clock_measured_at`; it warns past a minute; it no longer bounds its queries by
the host clock, so collection is complete regardless. It does **not** correct
the timestamps it stores — a corrected value would be one nobody measured, and
the offset is not constant. So until the clock is fixed: every reading from
that building is stamped 22 minutes ahead of every other station's, any
cross-building comparison is off by that much, and `seconds_since_last_record`
in `bas_v_collection_health` is 22 minutes optimistic for its points, which
makes `at_risk` late by the same amount. The view does not subtract the offset
either, for the same reason.

---

## The Building Automation screen is blank, or every panel errors at once

**First, `/api/modules/bas/ping`.** It reads no BAS rows and answers 200 only if
the grant and the schema are both fine — see *B2* in `docs/08-bas-and-niagara.md`.

| Ping says | Meaning | Fix |
|---|---|---|
| 401 | Not signed in | Sign in |
| 404 | No `bas` grant, or the module row is hidden | Grant it in `/admin`. **404 is deliberate** — the platform does not confirm a module exists to someone who cannot use it |
| 403 | Profile incomplete | Finish onboarding |
| 500 `bas_unavailable` | The `bas_*` tables are missing, or Postgres is unreachable | `npx prisma migrate deploy`. The log line says which of the two; the browser is not told |

**`bas_unavailable` after the migration has been applied.** `withBas` caches the
affirmative answer for the life of the process, and only the affirmative one —
so a database that *gains* the tables is picked up on the very next request with
no restart. If you see it persist, the tables really are absent on the connection
the app is using; check `DATABASE_URL` rather than restarting.

**Ping is 200 but the screen is empty.** Then it is not authorization. The screen
fetches `/api/modules/bas/collection-health` once per minute while the tab is
visible; open it directly. A `422` means the `days` parameter is outside 1–90.
Anything else is in the server log under `bas.route_failed`.

**Every panel is empty but nothing errors.** The tables are present and empty.
That is a real state on a fresh database and each panel says so in words rather
than rendering as broken — *No active points*, *The collector has never recorded
a run in this database*, *No gaps recorded*. Run
`scripts/bas-import.ts --apply`, or point the collector at this database (B6).

---

## The Collection Health controls, and what each one does not do

Two controls, added after B3 shipped. Both send their value to the server and
refetch; **neither hides rows in the browser.** Filtering happens in the SQL
`WHERE` clause — `siteFilter` in `lib/modules/bas/service.ts` — so a building
that is filtered out is not in the response at all. At ten buildings, a filter
that shipped the rows it claimed to exclude would be a lie rather than a filter.

**Building.** `All`, or one site. It scopes **every** panel: the five tiles, the
per-point table, the run chart, the run list, the collector-silence banner and
the recorded gaps. A tile that silently ignored it would be worse than no
filter, so `tests/bas-collection-health.test.ts` has a case per panel, and each
one asserts that something was *excluded* rather than that something was
returned. That is why the test fixture builds a second building: with one site,
`All` and `the only building` return identical rows and a filter that was
ignored entirely would pass every assertion.

**Range.** 24 hours, 7 days, 30 days. It scopes the run list, the run chart and
the collector-silence calculation, and **nothing else**. The tiles, the
per-point table and the recorded gaps are statements about the present —
`roll_risk` is computed from `now() - last_record_ts` — and windowing them would
mean nothing.

### Three things about the controls that look like bugs and are not

**A run with no building appears under every building.** `bas_ingest_runs`
allows a NULL `station_id`, which is what a run that failed *before* it
identified a station looks like. Grafana keeps those under every value of its
`$site` variable (`WHERE st.site_id IN ($site) OR st.site_id IS NULL`) and so do
we. Attributing such a run to a building is not possible, and it is exactly the
run worth seeing — hiding it behind a filter would hide the failures.

**The run list obeys the range; Grafana's does not.** Grafana's *Recent
collector runs* panel carries no `$__timeFilter`, so with a 24-hour range
selected it still lists runs from last week. That is a wart, not a decision: the
list and the chart sit side by side and would disagree about which runs exist.
The platform windows both. `scripts/bas-health-oracle.ts` applies the window to
its copy of panel 8 for the same reason, and says so in a comment — otherwise it
would report a difference on every run that is real and expected, which is how a
verification tool teaches people to ignore it.

**An empty run list is never just empty.** `describeEmptyRuns` distinguishes
*the collector has never run against this database* from *it last ran on 21
August, outside this window — widen the range to see it*. Both render as an
empty table and only one of them is fine. If you ever see a bare "no runs",
something has regressed.

---

## The per-point table reshuffles itself every refresh

**Fixed on 24 August 2026. Recorded because the cause is not guessable from the
symptom.**

**Symptom.** The rows of *Per-point collection status* change order on their own
roughly once a minute, under the reader's cursor. Every row is correct; only the
order moves.

**Cause.** `seconds_since_last_record` in `bas_v_collection_health` is whole
seconds, and the collector writes every point in a single poll — the four lab
points are 9 milliseconds apart, so all four tie **exactly**. `ORDER BY
seconds_since_last_record DESC NULLS FIRST` therefore leaves them unordered
relative to each other, and PostgreSQL is free to return tied rows differently
on each execution. It does.

**Fix.** A deterministic tie-break, in the service's per-point query:

```sql
ORDER BY seconds_since_last_record DESC NULLS FIRST, point_name, point_id
```

`point_id` is there so that two points sharing a display name still order
stably. Grafana's query has the same instability and it does not matter there,
because a dashboard nobody is reading does not reshuffle under anyone.

**How it was found**, which is the part worth keeping: `npm run bas:oracle` ran
the screen and Grafana's SQL against the same rows in the same second and got
two different orders. Nothing else would have noticed — the numbers were right,
the rows were right, and a single run of either query looks perfectly correct.
`scripts/bas-health-oracle.ts` carries the same tie-break for the same reason.

**The general rule.** Any `ORDER BY` on this screen that can tie needs a
tie-break. Truncated durations tie constantly, because that is what truncation
does.

---

## The dev platform database gets staler every day, and that is correct

*Partly superseded.* The collector has written `phb_platform` directly since the
cutover, so on the machine that runs it the platform's readings are current and
this symptom does not appear. What follows still describes any machine
**without** a running collector — a second developer's, or one where the
scheduled task is stopped — and the diagnosis is unchanged.

**Symptom.** On a development machine, *Since newest reading* climbs past 30
minutes, then past 60, and eventually every point moves to `at_risk` and then to
`data_lost`. Nothing is broken.

**Cause.** The collector writes to the **standalone** `bas` database at
`C:\dev\bas-db`. The platform's `bas_*` tables are a copy taken by
`scripts/bas-import.ts` and they are frozen at the moment of that import.
Nothing writes to them until the next import, or until B6 points the collector
at this database directly.

So the screen is reporting the literal truth: no reading has arrived in the
platform's database since the import. **Do not "fix" this by relaxing a
threshold.** The thresholds are Grafana's and they are right.

**To confirm that is all it is:**

```bash
npm run bas:oracle -- --source
```

Every difference should be the standalone database being *ahead* — more
readings, more runs, fewer minutes of staleness. If the platform is ahead of the
standalone database on anything, that is a real problem and the import is not
what you think it is.

**To make it current again**, back up first and re-import — see *Importing the
standalone BAS database*.

---

## B6 is blocked: the collector cannot write to the platform database

**Attempted 24 August 2026 and stopped before any change was made. Read this
before trying again — the obvious approach does not work and the failure mode is
expensive.**

**What B6 was expected to be.** One line: change `DATABASE_URL` in
`C:\dev\bas-collector\.env` from the standalone `bas` database to the platform
database, and the collector starts writing where the screen reads.

**Why it does not work.** The collector's SQL is **schema-qualified and
singular** throughout: `bas.reading`, `bas.point`, `bas.station`, `bas.org`,
`bas.site`, `bas.sync_checkpoint`, `bas.data_gap`, `bas.ingest_run`,
`bas.v_collection_health`. Roughly thirty statements across
`collector/db.py`, plus `collector/cli.py`. The platform has none of those. It
has `public.bas_readings`, `public.bas_points`, `public.bas_stations` and so on —
different schema, different names, plural.

Measured, not inferred:

```
$ DATABASE_URL=postgresql://.../phb_platform python -m collector check
  database       localhost:5432/phb_platform
Database
  FAIL  connected, but the bas schema is missing.
        Run the migrations in the bas-db project first.
Station
  OK    atlashost - Niagara AX 4.15.4.24
```

It connects fine and reaches the station fine. `schema_present()` in
`collector/db.py` is `SELECT to_regclass('bas.reading') IS NOT NULL`, which is
NULL against the platform database.

**`collector sync` has no such guard** — `cmd_sync` goes straight into `sync()`
without calling `schema_present()`. Its first write would be
`INSERT INTO bas.org …`, which fails inside `with self.transaction()`:

```
ERROR:  relation "bas.org" does not exist
ROLLBACK
```

So it fails safe — nothing is written and nothing is corrupted — but it fails
with a raw psycopg error rather than the clear message `check` gives.

**Why repointing anyway would be actively harmful.** The scheduled task *BAS
Collector Sync* runs every 15 minutes and is currently the only thing collecting
anything. Point it at a database it cannot write to and collection stops
completely — while the station keeps overwriting its own history every **41.7
hours**. Nothing alarms. Within two days there is a permanent hole, which is the
exact outcome this entire module exists to prevent. **Do not repoint `.env`
until the collector speaks the platform's schema.**

### The three ways forward, and why two of them do not work

| Approach | Verdict |
|---|---|
| Views in a `bas` schema mapping onto `public.bas_*` | **No.** Single-table views are auto-updatable, but `collector/db.py` uses `INSERT … ON CONFLICT` everywhere and PostgreSQL does not support `ON CONFLICT` on a view |
| `search_path` | **No.** The names are schema-qualified (`bas.reading`), so the search path is never consulted |
| Rename the table references in the collector | **The only option.** Roughly thirty statements in `collector/db.py` plus a handful in `cli.py` |

The third is a real change to the one component validated against real hardware,
which `docs/08-bas-and-niagara.md` deliberately keeps outside this repo. It needs
its own decision, and its own before-and-after run against the live station. It
is **not** a configuration change and must not be scheduled as one.

**Until then**, keep the collector on the standalone database and refresh the
platform copy with `scripts/bas-import.ts --apply --truncate-target`, which is
what *The dev platform database gets staler every day* describes.

---

## The per-point table on Collection Health is slow, or someone asks where the rest of the points went

**Symptom.** *Per-point collection status* shows about seven rows in a box
that scrolls, with the total in its heading — *Per-point collection status
(26)*. Someone reads the seven and asks where the other nineteen are. Or, at
a station with hundreds of points, the screen takes noticeably longer to
draw and scrolling the box stutters.

**Cause, first case.** Not a fault. Since 2026-09-25 the table is capped and
scrolled like *Recent collector runs* and *Recorded data gaps* — one
pattern, the same `max-h-72 overflow-auto` box with a sticky header — so a
station with many points does not run the page long. The count in the
heading is the number of rows in the box, stated there because with a
scroll container it is no longer visible at the bottom. **Every row is in
the box**; scroll it. And nothing on the screen reads the viewport: the
tiles, the hidden-risk sentence, the reporting ratio and the completeness
card are the service's numbers over every active point, hidden included,
exactly as before. `tests/bas-health-point-table.test.ts` proves it with 26
points — the at-risk figure reaches all 26 while the box would show seven —
and fails if anything slices the list.

**Cause, second case.** Every row is really in the DOM. A plain scrolled
list is fine at a few dozen points and probably at a few hundred; it has
not been measured past the office station's 26 and the lab's 13. At 600
points it is 600 rows of nine cells each, with a badge or two per row, and
the honest expectation is that it will be slow.

**Fix, when that day comes.** Virtualise the table — render only the rows
in and around the viewport — rather than lowering the cap or paging the
service. Paging would make the count in the heading a claim about a page,
and the whole rule above is that the figures never follow the viewport.
Measure first, the way the trend chart was: the chart's knee was **about
10,000 rendered items** in headless Chrome (*The trend chart says "Averaged
to one point per …"* has the procedure and the table of timings). A table
row is heavier than an SVG point, so the knee here will be lower, and the
number to find is the station size at which drawing or scrolling this box
crosses about half a second. Whatever virtualises must keep the count in the
heading, the sticky header, and the rule that the rows are the full list,
because those are what the test asserts.

---

## Repointing the collector also repoints the nightly backup — and breaks it

**Superseded on 17 September 2026.** The fix below was never applied, and a
second, worse break arrived before it could be. Every backup attempt from 28
August to 17 September failed before writing a byte —
`permission denied for table _prisma_migrations` — left a 0-byte file in
OneDrive, and was reported by nothing.

**What caused it, dated from the evidence rather than from memory.** The B6
cutover (`abcacf3` *(phb-bas)*, 24 August 11:05) pointed the collector's
`DATABASE_URL` at the platform database **as the `postgres` superuser** — that
commit's own `.env.example` and runbook say so, and a dump taken as the
superuser would have succeeded (the test below, the same day, produced one). The
break came from a second, separate change: the connection was moved to the
least-privilege `bas_collector` role, which can read and write the `bas_*`
tables and nothing else, so `pg_dump` of the whole database dies on the first
table it cannot lock. That role existed by 12:44 on 24 August (`c72bd00`, "the
same shape used for `bas_collector`"). When `.env` was switched to use it is
**not recorded anywhere** — `.env` is not in git — and lies between the last
standalone dump at 11:26 on 24 August and the first failure at 08:29 on 28
August. An earlier version of this paragraph blamed B7.5 (`12bd590` *(phb-bas)*,
9 September). It cannot have been: it is sixteen days after the first failure,
and it did not touch `DATABASE_URL`.

**24 to 28 August, established from the logs and the disk.** No backup attempt
was made on 25, 26 or 27 August: `logs\backup.log` *(phb-bas)* has no line for
those days, although `healthcheck.log` shows the machine awake for about eight
hours each day (16 half-hourly entries) and the collector ran 31 times a day.
The scheduled task did not fire on those mornings; **why is unestablished** —
Task Scheduler's history on this machine begins on 9 September, and the task's
registration date is not recorded. On 28 August it fired at 08:29:30, eleven
seconds before that day's first collector run, which is `StartWhenAvailable`
catching up at wake. **No dump dated 25, 26 or 27 August ever existed.** The
directory listing taken on the morning of 17 September, before that day's
rotation, held dumps dated 20, 21 and 24 August — all of the standalone
database, per the log — and 0-byte files dated 28 August, 9 and 14 September,
and nothing else; rotation then removed exactly six files, which is those six.
The reviewer's premise that platform dumps were written between the cutover and
the 28th and then not rotated does not hold: rotation runs only after a
successful dump, no dump succeeded between 24 August 11:26 and 17 September
12:21, and nothing was there to rotate.

**So, for anyone recovering:**

| | |
|---|---|
| **Last verified dump before 17 September** | `bas_2026-08-24_1126.dump`, 0.11 MB, of the **standalone** database, whose newest reading is 24 Aug 10:35. **Rotated out on 17 September**, being past 14 days. It no longer exists on disk |
| **Last usable platform dump before 17 September** | **None.** No platform dump was ever written before 17 September |
| **The standalone `bas` database** | Still on the server: 5,615 readings to 24 Aug 10:35, all of which the platform database also holds. A recovery candidate for nothing the platform does not have |
| **Since 17 September** | `bas_2026-09-17_1221.dump` and later, each verified with a `.verified` marker; and `phb_platform_manual_20260917.dump` from 11:57, a superuser dump that `pg_restore --list` reads (22 tables) but that carries no marker and is not counted by the health check |

**The backup now has its own connection string and its own role** —
`BAS_BACKUP_URL`, `bas_backup`, a `pg_read_all_data` member with `CREATEDB` for
the restore test, created by `setup_backup_role.sql` *(phb-bas)* — and refuses
to fall back to `DATABASE_URL`. `healthcheck.py` *(phb-bas)* reads the dump
directory's `.verified` markers and is CRITICAL when no verified dump is younger
than 48 hours. `phb-bas/bas-collector/RUNBOOK.md` → *Health check says NO
VERIFIED BACKUP EXISTS* is the current procedure. What follows is the 24 August
finding, kept for the record.

**Checked by running it, 24 August 2026. Both halves of this are true and the
second one is the dangerous one.**

`Backup-BasDatabase.ps1` reads `DATABASE_URL` from the **same**
`C:\dev\bas-collector\.env` the collector uses:

```powershell
$match = Select-String -Path $envFile -Pattern '^DATABASE_URL=(.+)$' | Select-Object -First 1
```

So changing that one line also moves the nightly 02:15 *BAS Database Backup*
task onto whatever database it names. There is no second setting.

**The dump itself is correct and complete.** Run against the platform database it
contains all twelve `bas_*` tables **and** the platform's own:

```
TABLE DATA public bas_readings          TABLE DATA public employees
TABLE DATA public bas_points            TABLE DATA public audit_events
TABLE DATA public bas_ingest_runs       TABLE DATA public module_grants
TABLE DATA public bas_data_gaps         TABLE DATA public modules
… all 12 …                              TABLE DATA public positions
                                        TABLE DATA public departments
                                        TABLE DATA public draft_locks
                                        TABLE DATA public _prisma_migrations
```

**But the script's own verification fails, every time.** It looks for the
standalone schema's names:

```powershell
foreach ($t in @('reading', 'point', 'site', 'sync_checkpoint')) {
    if ($toc -notmatch "TABLE DATA bas $t") { … exit 1 }
}
```

Against the platform database the table of contents says
`TABLE DATA public bas_readings`, which does not match `TABLE DATA bas reading`.
Observed:

```
[10:18:15] Backing up to …\bas_2026-08-24_1018.dump
[10:18:16] Wrote 0.15 MB
[10:18:16] FAILED VERIFICATION: table 'reading' is missing from the dump.
EXITCODE=1
```

**Two consequences, and the second is worse than the first.** The exit happens
*after* the dump is written and *before* the rotation step — so old backups are
never rotated out, and the scheduled task reports failure every single night
while a perfectly good dump sits on disk. An operator who learns that the
nightly "backup failed" line means nothing has no backup at all.

### The fix

Not yet applied — `C:\dev\bas-collector` is outside this repository. Apply it
**before** repointing `.env`, whenever B6 happens. Replace the `foreach` block in
the *Verify* section of `Backup-BasDatabase.ps1` with:

```powershell
# The same data lives under two different names, and which one a dump uses
# depends entirely on which database .env points at:
#
#   standalone bas database   TABLE DATA bas reading
#   platform database         TABLE DATA public bas_readings
#
# The trailing \s matters: without it 'bas point' also matches 'bas point_link',
# so a dump missing bas.point could pass.
function Test-TocHasTables($toc, [string[]]$tables) {
    foreach ($t in $tables) {
        $pattern = [regex]::Escape("TABLE DATA $t") + '\s'
        if ($toc -notmatch $pattern) { return $false }
    }
    return $true
}

$standaloneTables = @('bas reading', 'bas point', 'bas site', 'bas sync_checkpoint')
$platformTables   = @('public bas_readings', 'public bas_points',
                      'public bas_sites', 'public bas_sync_checkpoints')

if (Test-TocHasTables $toc $standaloneTables) {
    $layout = 'standalone bas schema'
} elseif (Test-TocHasTables $toc $platformTables) {
    $layout = 'platform public.bas_* tables'
} else {
    Write-Log "FAILED VERIFICATION: the dump has neither the standalone bas schema nor the platform bas_* tables. Core tables are missing."
    exit 1
}
Write-Log "Verified: archive readable, core tables present ($layout)"
```

Measured on a copy of the script, against real dumps:

| Case | Result |
|---|---|
| Platform database | `Verified … (platform public.bas_* tables)`, exit 0 |
| Standalone `bas` database | `Verified … (standalone bas schema)`, exit 0 — no regression |
| A dump of `public.positions` only | Refused, neither layout matched |
| A TOC with `bas point_link` but no `bas point` | Refused. **The old check passed this** |

That last row is a latent bug in the original, fixed in passing: `TABLE DATA bas
point` matches `TABLE DATA bas point_link`, so a dump missing `bas.point` would
have verified clean.

### One more thing to decide before repointing

The backup destination is **OneDrive**. Today it holds building sensor readings.
Pointed at the platform database it would also hold `employees` — real names and
work email addresses — plus `audit_events` and `module_grants`. That is company
data going to company OneDrive, so it is not a leak, but it is a change in what
the file *is*, and whoever owns that folder should know before it happens rather
than after.

---

## Refreshing the platform copy from the standalone database

Routine, and the answer to *The dev platform database gets staler every day*.
Roughly 12 readings per point per 15-minute cycle accumulate in the standalone
database and nowhere else until this is run.

```bash
# 1. Back up BOTH. --truncate-target is destructive and bas_readings beyond the
#    ~42-hour roll horizon is the only copy in existence.
pg_dump "postgresql://…/phb_platform" -Fc --no-owner --no-privileges -f "C:\dev\phb_platform_$(date +%F_%H%M).dump"
pg_dump "postgresql://…/bas"          -Fc --no-owner --no-privileges -f "C:\dev\bas_standalone_$(date +%F_%H%M).dump"

# 2. Prove the dumps are readable. A dump never read back is a file, not a backup.
pg_restore --list <platform dump>   | grep "TABLE DATA public bas_readings"
pg_restore --list <standalone dump> | grep "TABLE DATA bas reading"

# 3. Dry run first. Always safe, exits 0 even when it reports a blocker.
npx tsx scripts/bas-import.ts

# 4. Apply, then verify by content.
npx tsx scripts/bas-import.ts --apply --truncate-target
npm run bas:verify
```

Both steps 4 and 5 must end in the word VERIFIED:

```
12/12 tables and 103/103 columns compared by content, 5798 rows written,
roll_horizon_s recomputed. IMPORT VERIFIED.
12/12 tables compared by content. Every table matches. CONTENT VERIFIED.
```

**The count in step 3 tells you what you are about to gain.** On 24 August the
dry run reported `bas_readings 5591 source / 5519 target` and `bas_ingest_runs
70 / 64` — three hours of drift. If source and target already agree, there is
nothing to do and the truncate is pure risk.

**`bas_verify` reports `bas_points: roll_horizon_s` as "present in the target and
NOT compared", and that is correct.** It is maintained by a trigger on the target
and has no counterpart in the source. See *`migrate dev` emits ALTER COLUMN
roll_horizon_s DROP DEFAULT*.

Afterwards, `npm run bas:oracle -- --source` should show the two databases
agreeing except for whatever the collector wrote during the run itself.

---

## The BAS read-only role on the platform database

**Created 24 August 2026, when Grafana and the MCP server were moved off the
standalone `bas` database.** `bas_readonly_platform`, created by
`C:\dev\bas-mcp\setup_readonly_role_platform.sql`.

It is a **different role** from the standalone database's `bas_readonly`, and
that is not tidiness. PostgreSQL roles are cluster-wide, so there is exactly one
password per role name. `bas_readonly`'s password is `bas_readonly_local`,
committed in `setup_readonly_role.sql` on purpose, and that file says never to
reuse it. Granting that role on `phb_platform` would hand a committed password
read access to real building data. Both roles now exist; `bas_readonly` has no
privileges on `phb_platform` and must not be given any.

**Every grant is per-table, on names matching `bas\_%`.** The standalone database
had a schema of its own, so `GRANT SELECT ON ALL TABLES IN SCHEMA bas` was
precise. `phb_platform` keeps the twelve `bas_*` tables and six `bas_v_*` views in
`public` alongside `employees`, `audit_events`, `module_grants`, `modules`,
`positions`, `departments`, `draft_locks` and `_prisma_migrations`. A role that
can read the employee directory is not a read-only BAS role. This is the same
shape used for `bas_collector`.

The pattern is `'bas\_%'` with the underscore escaped. Unescaped, `_` is a
single-character wildcard and `'bas_%'` would also match a table called
`basement_survey`.

### Proving it, which is the only part that counts

The grant that lets the right thing through proves nothing on its own. Run all
three:

```powershell
$ro = "postgresql://bas_readonly_platform:<password>@localhost:5432/phb_platform"
psql "$ro" -c "SELECT count(*) FROM bas_points"       # must succeed
psql "$ro" -c "SELECT count(*) FROM employees"        # must be DENIED
psql "$ro" -c "SELECT count(*) FROM audit_events"     # must be DENIED
```

Measured on creation: 18 objects readable (12 tables + 6 views), 8 platform
tables refused with `permission denied for table ...`.

### Two independent layers stop writes, and only one of them holds

```powershell
# Layer 1: the role default. A client can turn this off.
psql "$ro" -c "INSERT INTO bas_orgs (name) VALUES ('x')"
#   ERROR: cannot execute INSERT in a read-only transaction

# Layer 2: the grant. Nothing the client sends can change this.
$env:PGOPTIONS="-c default_transaction_read_only=off"
psql "$ro" -c "INSERT INTO bas_orgs (name) VALUES ('x')"
#   ERROR: permission denied for table bas_orgs
```

**Test layer 2 the way the second block does.** `default_transaction_read_only`
is a role *default*, not a lock — `SET default_transaction_read_only = off` is
permitted. A write test that leaves it on only ever proves the layer that the
client controls. Both were measured; `CREATE TABLE` fails with `permission denied
for schema public` and nothing was written in any case.

### `ALTER DEFAULT PRIVILEGES` is deliberately absent, and this is the cost

The standalone script uses it so that objects created by future migrations are
covered automatically. **That mechanism cannot be used here.** Default privileges
apply per schema and per creating role, and there is no way to filter them by
table name. `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES`
would silently grant this role `SELECT` on the next table Prisma creates,
whatever it happens to hold.

So a new `bas_*` table or view is invisible to Grafana and the MCP server until
the script is re-run. That failure is loud — a permissions error in a panel — and
the fix is one command. The alternative fails silently and without limit.

**After any migration that adds a `bas_*` object:**

```powershell
cd C:\dev\bas-mcp
psql "$dsn" -v pw=<the existing password> -f setup_readonly_role_platform.sql
```

Re-running is also how the password is rotated.

**It is no longer an unconditional step.** As of 8 September 2026 that script
is an explicit allowlist, and it **refuses to run** when it finds a `bas_*`
object it has never been told about - granting nothing and rotating nothing
until a person decides whether Grafana, the MCP server and the AI may read it.
Read the next section before running this after a migration; the
`bas_station_credentials` table is why.

---

## The read-only grant script is an allowlist, and re-running it is no longer a blanket step

**Found and fixed 8 September 2026, alongside the `add_bas_projects` migration
(B7.1). The fix is in `phb-bas`, not here.**

**What went wrong.** `bas_readonly_platform` — Grafana, the MCP server, and
eventually the AI's SQL tool — was granted `SELECT` table by table on everything
matching `bas\_%`. That is narrower than a blanket grant on `public`, but it is
still a rule that says yes to objects nobody has looked at.

`add_bas_projects` added `bas_station_credentials`, holding AES-256-GCM
ciphertext of the Niagara logins. It matches `bas\_%`. And re-running that script
is exactly what the section above tells you to do after any migration adding a
`bas_` object — so **following the documented procedure was the thing that would
have granted the credentials to all three consumers.** Silently, with no error
anywhere.

Being a separate table rather than columns on `bas_stations` is the *entire*
mechanism by which that role can be refused. A pattern grant undoes it in one
command.

**Why the fix is not `AND relname <> 'bas_station_credentials'`.** That is a
denylist: it fixes this table and leaves the next one exposed. This project
already rejected `ALTER DEFAULT PRIVILEGES` for precisely that reason — it
cannot be filtered by name, so it grants whatever gets created next. A name
pattern is the same flaw wearing a different hat. Neither can be filtered by
what an object actually *contains*, and only a human knows that.

**What it does now.** `setup_readonly_role_platform.sql` names every object the
role may read — 19 today, 13 tables and 6 views — plus a separate, explicitly
reasoned list of `bas_*` objects that are withheld. Before it creates a role,
rotates a password, or grants anything, a gate refuses three disagreements:

| Condition | Why it stops |
|---|---|
| A `bas_*` object in the database that is on neither list | The point of the rewrite. A new table is classified by a person, not by a pattern |
| A name on the allowlist that does not exist | A typo grants nothing and would surface much later as a broken panel |
| A name on both lists | A contradiction; the resolution is a human decision |

**The gate runs before the password rotation, deliberately.** A run that fails
changes *nothing* — measured, not assumed. The alternative ordering leaves
Grafana holding a password that no longer works, which is a worse place to stop.

**So re-running it after a migration is no longer safe as a blanket step.** It
will now **refuse** until somebody classifies the new object. That refusal is
the feature. Do not satisfy it by reflexively adding the name to the allowlist:
if the object holds anything a dashboard, the MCP server or the AI should not
read, it goes in the withheld list.

The withheld objects are actively `REVOKE`d, not merely omitted — on any
database where the old script already ran, the grant exists and omission alone
would leave it.

**Ordering constraint this introduces.** The allowlist names `bas_projects`, so
the script refuses to run against a database where `add_bas_projects` has not
been applied. Apply the migration first, then run the script. The error says so.

**Prove it, which is the only part that counts.** A grant that lets the right
thing through proves nothing:

```powershell
$ro = "postgresql://bas_readonly_platform:<password>@localhost:5432/phb_platform"
psql "$ro" -c "SELECT count(*) FROM bas_points"               # must succeed
psql "$ro" -c "SELECT count(*) FROM bas_station_credentials"  # must be DENIED
psql "$ro" -c "SELECT count(*) FROM employees"                # must be DENIED
```

Or run all of them at once, which is now part of the MCP suite:

```powershell
cd C:\dev\bas-mcp
$env:BAS_READONLY_URL = $ro
python test_tools.py     # section: "What the role must NOT be able to read"
```

That section asserts the **refusals**, and it was checked by granting the table
and watching it go red — a refusal test that cannot fail is worse than none. It
also asserts `bas_readings` is still readable, because a role that can read
nothing would pass every refusal.

One subtlety in that test: `UndefinedTable` counts as a **failure**, not a pass.
A table that does not exist proves nothing about the grant, and treating it as a
pass would let the suite go green against an unmigrated database.

`bas_collector` is a different matter and must **keep** read access: under D15
the collector reads its own targets and credentials from this table.

**The second copy of the same mistake, handled here.** `bas_v_data_dictionary`
selects on the same `bas\_%` pattern and feeds an LLM prompt. The migration
excludes the credentials table from that view by name, and
`tests/bas-schema.test.ts` fails the build if it reappears. No password would
have leaked through the view — it exposes structure, not rows — but telling a
model there is a `password_ciphertext` column is the first half of asking for
it.

**The third copy**, found in the same sweep, was a convenience one-liner in
`phb-bas/bas-collector/RUNBOOK.md` that generated `GRANT SELECT` for every
`bas\_%` object and piped it into `psql`. It is gone; that section now points at
the script.

Anything else that enumerates `bas\_%` has the same bug. Those three were the
ones that existed on 8 September 2026.

---

## The collector reads its targets from the database (B7.5)

As of B7.5 the collector no longer finds the JACE from its own config file. It
reads `bas_stations` and `bas_station_credentials` - the rows the BAS Settings
tab writes - and the config file is a fallback used only when the database names
no station. Every run logs which source it used.

**The cutover procedure lives in the collector's runbook**, because every step
is run on the collector host: `C:\devas-collector\RUNBOOK.md`, under
*Cutting the collector over to database targets*. It is nine steps, each
verifiable before the next, and a failure at any of them leaves collection
running on the config file.

Two things worth knowing from this side:

**Verify from the readings, never from the run status.** A run that reports `ok`
having collected nothing is indistinguishable from a healthy quiet period. The
question is always `SELECT max(ts) FROM bas_readings` and whether it moved.

**Six failure modes now write a `failed` row to `bas_ingest_runs`** rather than
returning quietly - a missing key, a wrong key, no stations, no station set to
`direct`, a certificate that does not match its pin, and a station with no
stored login. `healthcheck.py` check 1b reads that table, so all six are visible
to it. Preserve that property if you touch the collector: a failure that writes
nothing there is a failure nothing will ever report.

---

## Station credentials, and the one secret that lives in two places

**B7.4, 8 September 2026.** Niagara logins are stored in
`bas_station_credentials`, encrypted with AES-256-GCM under `BAS_CREDENTIAL_KEY`.

**The key is never in the database.** A dump of `phb_platform` on its own
decrypts to nothing, which is the only property that makes storing these worth
doing. `bas_readonly_platform` is refused that table outright — see *The
read-only grant script is an allowlist* above.

**A missing key breaks one feature and nothing else.** It is read lazily, the
same way `GRAPH_*` is. The platform boots, the Settings tab loads, projects,
buildings and stations can all be created; only setting a password is refused,
and the screen names the variable. If Settings is otherwise working and only the
credential panel says something is wrong, this is why.

```powershell
# Generate one. 32 bytes, base64.
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

### There is no way to read a password back, and that is deliberate

No API returns one. `GET` answers `{ username, passwordSet: true,
passwordUpdatedAt }`; the form shows `•••••` and a **Replace** button. If
somebody has lost the Niagara password, it is recovered from Niagara, not from
here — the platform is not a password manager and must not become one.

`tests/bas-credentials.test.ts` walks every settings route and fails on any
response body containing the plaintext or the ciphertext. It was checked by
making the tree return the ciphertext and watching it go red.

### `BAS_CREDENTIAL_KEY` will exist in two places, and that is the risk

Once B7.5 lands, the collector in `phb-bas` reads its targets and credentials
from this database and needs the **same** key. Two systems, one secret.

**Out of step means the collector cannot decrypt and collection stops.** Against
a 41.7-hour roll horizon that destroys data — the station overwrites what was
never collected and there is no second copy anywhere. When rotating, change the
platform and the collector in the same maintenance window, and confirm a
collector run afterwards rather than assuming.

### Rotating the key

`key_version` is stored per row so this does not have to be a flag day:

1. Set `BAS_CREDENTIAL_KEY` to the new key and `BAS_CREDENTIAL_KEY_VERSION` to
   the next number.
2. Re-enter each station's password through Settings. Each save re-encrypts
   under the new key and stamps the new version.
3. Rows still carrying the old version have not been rotated.
   `SELECT station_id, key_version FROM bas_station_credentials` says which.

A row whose `key_version` names a key nobody has any more is undecryptable and
unrecoverable from here. Re-enter it.

The rows the BAS migration copied to Azure were encrypted under the office PC's
key. Production takes that same key from Key Vault (`BAS-CREDENTIAL-KEY`,
set by hand, byte-identical) as of 2026-10-01 - *Secrets set by hand in Key
Vault* - and it is set: the deployed Settings tab decrypts the stored
credentials (checked 2026-10-21). If the secret were ever missing or the
parameter off, production would have no key; what that looks like is under
*The deployed Settings tab cannot store a station login*.

---

## A station's card says "No login stored - this station will not be collected until one is set"

**Amber, and not a fault.** The station was registered without its Niagara
login and has never been collected - the normal order of doing things. Nothing
is recorded against it: the collector (phb-bas) logs the same sentence once
per pass at WARNING and writes no failed ingest run, so Collection Health and
`healthcheck.py` do not report it as an outage. It is the same category as an
unclassified point - a visible backlog. Set the login on the card; the next
collector pass picks it up.

**The red variant** - "Login removed - this station was collecting and now
cannot be" - is a fault. The station has at least one successful run in
`bas_ingest_runs` and no credential row now, so it *was* working. The
collector records a failed run against it every pass until a login is set.
The rule is `describeLogin` in `app/(modules)/bas/health-client.ts`, and the
two sentences are asserted identical to the collector's by
`phb-bas/bas-collector/test_targets.py`, which reads that file.

---

## `discover` failing after a station was registered in Settings

**Symptom.** A station added through the Settings tab is not collected, or
`discover --station <name>` says the history space has no folder of that name.

Since 2026-09-16 `discover` reads its stations from `bas_stations` exactly as
`sync` does and attaches points to the station row by id. The config file's
`BAS_SITE_NAME` is no longer consulted, so "Site '...' is not registered" no
longer exists as a message. What is left to get wrong is the row itself.

**Almost always the Niagara station name.** It is stored **byte for byte** —
not trimmed, not case-folded — because it appears literally in every oBIX URL
and `SpringGroveLabComputer` is not `springgrovelabcomputer`. The form says so
and the field is monospace, and it is still the first thing to check:

```sql
SELECT station_id, '[' || niagara_station_name || ']' AS exact, base_url
  FROM bas_stations ORDER BY station_id;
```

The brackets are there to make a leading or trailing space visible. A space
somebody pasted is stored, deliberately — the platform does not get to decide
that Niagara does not want it.

**Second most likely: a trailing slash on `base_url`.** The live value is
`https://196.1.1.213` with none. One produces `//obix` in every URL the
collector builds. Also stored verbatim, in both directions.

---

## The TLS fingerprint is recorded but not yet used

`bas_stations.tls_sha256` holds the SHA-256 of the station's certificate, 64
lowercase hex characters, enforced by `bas_stations_tls_sha256_shape`. The lab
station's was backfilled by the `add_station_tls_and_display_name` migration:

```
483bc6d6cbefa12914398e7e27010b6275b287503ac19e0c783482278dc186b4
```

**A value here does not mean anything is verified.** The collector still runs
with certificate verification off entirely — outstanding for weeks. The JACE is
self-signed, so ordinary chain validation cannot work and pinning is the correct
answer; recording the fingerprint is the first half of that, and using it is
collector work in `phb-bas` that has not been done.

Unlike the station name and the URL, this value **is** normalised on write —
colons stripped, lowercased. A fingerprint is a number written in hex, so case
and separators carry no meaning, and Workbench and openssl print it differently.
Two spellings of one value would defeat the only comparison it exists for.

---

## Why there is no "Test connection" button, and must not be

**Asked for repeatedly. The answer is no, for a reason that will not change.**

A test button opens a socket from wherever the platform is running. That works
on a laptop on the building network and breaks **permanently** the moment this
moves to Azure: Azure cannot reach the building network, and Tridium's own
guidance is that a Niagara station is never internet-exposed. Only the collector
can talk to a JACE.

A button that works in development and cannot work in production is worse than
no button — somebody will rely on it, and its absence in Azure will read as a
platform fault.

**What the screen shows instead** is derived from what the collector already
wrote: the last run from `bas_ingest_runs`, and the newest record from
`bas_sync_checkpoints`. Those are true from anywhere, including Azure, and they
answer the real question — is data arriving — rather than "can this host open a
socket right now".

The newest **record** is the headline rather than the newest run, deliberately:
a run that completed successfully while collecting nothing is not data arriving,
and that difference is exactly the failure this module keeps finding weeks late.
Past 42 hours the row goes red, because that is the roll horizon and anything
not collected by then is gone.

`tests/bas-stations.test.ts` asserts no route under
`app/api/modules/bas/settings/**` is named for testing, probing or connecting.

---

## A point's label or hidden state disappeared — or a hidden point stopped collecting

**Symptom.** A point somebody named or hid in `bas_points` has gone back to
its Niagara name or reappeared on a screen. Or the opposite worry: a point was
hidden and somebody asks whether it is still being collected.

**Cause, first case.** Nothing in the platform or the collector does this
today, and `test_point_management.py` *(phb-bas)* fails if anything starts to.
`discover` re-reads every history on every run and upserts every point, and
its upsert names the columns it writes — `display_name`, `unit`, `data_type`,
`source_timezone`, `last_seen_at`, `is_active` — so `label` and `is_visible`
survive it. If a label really did vanish, the candidates are a hand-run SQL
`UPDATE`, a restore from a dump taken before the label was set, or a change to
that upsert. Check `git log -p collector/db.py` in phb-bas and the backup
`.verified` markers before anything else.

**Cause, second case.** Not a fault. `is_visible` is read by nothing in the
collector; `sync` selects on `is_active` alone. A hidden point is collected
exactly like a visible one, and the same test proves it.

**The distinction, stated once more because it is the one that costs data.**

| Column | Controls | Turning it off costs |
|---|---|---|
| `is_active` | whether the collector **fetches** the point | **Permanent.** The station overwrites its own history — the office JACE holds about five days, one status point about two hours. A point not collected on Tuesday cannot be recovered on Friday |
| `is_visible` | whether the point is **shown**: on the browsing screens and, since 2026-11-20, in reports, the Analyze catalogue and the stuck-value check | No data. Reversible at any moment. A hidden point is still collected and still counted in every data-loss figure |

To take a point out of view, hide. Never deactivate for that. Hidden is for a
point that is not building data - a JACE's local copy of a history collected
on its own station (CEI_JCI_N2's `AHU_7/*`, which log 0) - and hiding a real
sensor takes it out of every report, so hide only what is not data. See *A
point is missing from a report or from Analyze, or the stuck-value card
stopped listing it*. The four
Niagara system logs and the dead half of a reconfigured `_cfg0` pair are the
genuine exclusions; `is_active = false` is for those.

**Fix.** Hiding and showing is the *Shown* checkbox on the Points list under
each station in Settings (B8.3), or, for a selection, *Hide N points…* and
*Show N points…* in the selection bar (2026-11-20; all or nothing, confirmed
with the count, `POST /api/modules/bas/settings/points/bulk-visibility`). Both
write `is_visible` and nothing else -
`tests/bas-point-visibility.test.ts` reads `is_active` before and after to
prove it - and every change is an audit row, `bas.point_visibility_changed`,
whose sentence says *still collected*. Labels are the *Label* cell on the
same list (B8.4): click it, type, Enter; a blank saved over an existing label
clears it, and the button says *Clear label* when that is what it will do.
Each change is an audit row, `bas.point_label_changed`, carrying the previous
and new label and the point's oBIX key. If you need SQL instead:

```sql
UPDATE bas_points SET label = 'Zone Temp 104-105' WHERE point_id = 42;
UPDATE bas_points SET label = NULL WHERE point_id = 42;   -- back to the Niagara name
```

A blank label is refused (`bas_points_label_not_blank`): "no label" is spelled
`NULL`. And **the two `display_name` columns mean opposite things**:
`bas_stations.display_name` is a person's name for the station;
`bas_points.display_name` is Niagara's name for the point, refreshed by every
`discover`, and a person's is `bas_points.label`. Both column comments say so,
and the Prisma field on `BasPoint` is `niagaraDisplayName` for the same reason.
`WHY-ITS-BUILT-THIS-WAY.md` § 45.

**Who hid it, and when.** Every hide and show since B8.3 is an audit row with
an actor. Nothing else writes `is_visible` - not the collector (it never
reads the column), not discover, not any migration or seed - so if a point
is hidden and nobody remembers hiding it, this is the whole history:

```sql
SELECT a.occurred_at, e.email, a.metadata->>'niagaraHistoryName' AS point,
       a.metadata->>'visible' AS now_visible
  FROM audit_events a
  LEFT JOIN employees e ON e.id = a.actor_employee_id
 WHERE a.action = 'bas.point_visibility_changed'
 ORDER BY a.occurred_at;
```

Checked on 2026-09-25 for the office station: 25 rows, all on 18 September,
all one person, all from the checkbox - ten hidden while B8.3 was being
tested and nine shown again two hours later, then three more hidden and
shown within a minute. One point (`SecurityHistory`) was never shown again
and is the only hidden point today. A hidden point with no row here would
mean a hand-run `UPDATE`, and that is the thing to look for.

---

## A point has one name in Point Explorer and another in Settings

**Symptom.** Point Explorer's picker and the Collection Health table call a
point *Zone Temp 104-105*; the Points list under its station in Settings
shows that in the *Label* column beside `VAV$2d8$20104$2d105_ZoneTemperature`
and `VAV-8 104-105_ZoneTemperature`. Or the reverse worry: somebody labelled
a point and Grafana, or an Analyze answer's own result table, still shows the
Niagara name.

**Cause.** Not a fault. A point has three names, and they have a precedence
(B8.4):

| Name | Column | Who sets it | Editable |
|---|---|---|---|
| Label | `bas_points.label` | a person, on the Points list | yes |
| Niagara's name | `bas_points.display_name` | the station, refreshed by every `discover` | no |
| The oBIX key | `bas_points.niagara_history_name` | the station, at registration | **never** - it is the URL the collector fetches |

The browsing screens - Point Explorer, Collection Health's table, gaps and
vanished-points card - show the first of those that exists. Settings shows all
three, because the key is what you match against Workbench when something
breaks and the Niagara name is what the station's own displays call it. The
precedence is applied in the platform's queries
(`shownPointName` in `lib/modules/bas/service.ts`), **not in the six
`bas_v_*` views**, which Grafana, the collector's `healthcheck.py` and the
Analyze model's SQL read: a label is a preference of the platform's screens,
the same class of thing as `is_visible`, and the views were left carrying
Niagara's name on purpose. So Grafana keeps showing Niagara's name, and an
Analyze answer's result rows carry whatever `point_name` the model selected -
though the point catalogue the model is given does prefer the label, so it
knows a labelled point by the name a person would ask about.

**Fix.** If a screen shows the wrong one of the three, the label is what to
change: the *Label* cell on the Points list, or the SQL in the previous
entry. If the Niagara name is wrong, rename the history in Workbench and run
`discover`; the label survives that (`test_point_management.py`, phb-bas). If
the key is wrong, the point is a different point: register the new history,
retire the old one with `inactive_reason = 'manual'`, and never edit the key
in place - the next `sync` would ask the station for a history that does not
exist and record a failure for a point that is actually collecting under its
real name.

**Finding a point by any of the names.** The search box at the top of
Settings matches a point's label, its Niagara name and its oBIX key, and
surfaces the station it sits on; the Points list under that station opens
narrowed to the same term, with its own search box that matches the same
three names. Paste straight out of Workbench, `$2d` and all. Point Explorer's
picker has no search: hide what you do not want to scroll past.

---

## Collection Health counts a point its table does not list

**Symptom.** *Points at risk of data loss* says 1 (or more) and the per-point
table has no row in that state. An amber sentence sits between them: *"No
points at risk are listed in the table below, but 1 hidden point is at risk.
Hidden points are still collected and still counted above; show it again under
Settings → Points."* Or, under the table: *"1 hidden point is not listed."*

**Cause.** Somebody unticked *Shown* on that point in the Points list (B8.3).
That is working as designed, and the design is the one rule this phase turns
on: **a hidden point is still collected, so it can still fall behind its roll
horizon or lose data, and it keeps counting in every risk figure and every
completeness count.** Hiding removes it from the Point Explorer picker and
from the Collection Health table, and from nothing else. The service returns
every active point with a `visible` flag; the screen leaves hidden rows out of
the table and says how many. The tiles never see the flag.

**Fix.** If you want to see the row, tick *Shown* again in Settings → the
station → Points. If you hid it to shorten the list and it is now at risk, the
sentence is doing its job: the row you did not want to look at is the one
losing data. The wording and the pattern are `describeHiddenRisk` in
`lib/modules/bas/types.ts` - the same function B7.6 uses for a building
filter, extended rather than duplicated, and the two sentences compose when
both apply.

**What is enforced, and how.** `tests/bas-collection-health.test.ts` hides the
only at-risk point in a building and asserts the tile still reads 1, the hero
tone is not `ok`, the table has no at-risk row and the sentence is present.
Mutation A - adding `AND p.is_visible` to one risk `FILTER` in
`getCollectionHealth` - fails that test (1 of 69). The same file asserts a
hidden point stays inside the completeness counts and inside the unfiltered
comparison.

`is_visible` is **not** in any of the six `bas_v_*` views, and must not be:
the views are what Grafana and the AI read, and hiding is a preference of the
platform's browsing screens alone. The service joins `bas_points` for it.

---

## Collection Health says a point is no longer reported by the station

**Symptom.** The card *No longer reported by the station* is amber and lists
one or more points with their station and *last record …*.

**Cause.** On its last `discover`, the collector *(phb-bas)* found that the
station no longer offers that history and set `is_active = false` with
`inactive_reason = 'no_longer_reported'`. The collector cannot tell why. A
deleted trend, a dropped device and a renamed history all look exactly like
this from oBIX.

**Why this card exists - the hole found on 18 September 2026.** Every figure
on this screen was `FILTER (WHERE is_active)`, so deactivating a point removed
it from the at-risk count and from the table. Verified on the live database,
inside a rolled-back transaction: marking `Occupied` `no_longer_reported` took
*roll_horizon_unknown* from 6 to 5 and the table lost the row. **A point
vanishing made the dashboard look better** - the 28 August shape again. Now
the collector's own deactivation is counted on its own line and listed by
name. The four deliberate reasons (`niagara_system_log`, `alarm_history`,
`reconfigured_cfg0`, `manual`) stay out of every figure: we chose those, they
cannot surprise us. Mutation B - counting any `inactive_reason` here - fails
four tests.

It is **not** folded into *Points at risk of data loss*. That tile is about
collection lagging a roll horizon, and no collector action fixes a history the
station no longer offers. Mixing them would mislabel the shape. The card is
always rendered, at zero too, so an empty card can be told apart from a check
that stopped running; a filter that leaves a vanished point outside the
selection is said, *"1 more outside Liberty Center"*, the same way the risk
sentence says it.

**Fix - Workbench, then one of three things.**

| What you find | Do |
|---|---|
| The history was **renamed** | The new name was registered as a new point on the same `discover`. The old row keeps every reading it collected and stays inactive. Give the new point the old one's role and equipment (the pickers on the Points list, since B8.5). Then retire the old row: `UPDATE bas_points SET inactive_reason = 'manual' WHERE point_id = …;` - it leaves this card and stays out of the figures |
| The trend was **deleted** on purpose | Same `UPDATE`. Its readings stay; nothing is lost that was collected |
| A **device dropped** or a history stopped by accident | Fix it on the station. The next `discover` sees the history again and **re-activates the point itself**, clearing the reason - the collector's own decision, reversed by the station. The card empties on the next refresh |

Do not delete the row. Its readings exist nowhere else.

---

## A point is missing from a report or from Analyze, or the stuck-value card stopped listing it

**Symptom.** A report's Point Inventory says *N points on X are hidden in
Settings and were left out of this report; they are still collected*. Analyze
does not know a point by name, or its evidence panel says *This answer read 1
point hidden in Settings*. The *Values that have stopped changing* card no
longer lists a point it used to, and its *Not judged* line says *N hidden in
Settings*.

**Cause.** Somebody hid the point - or, since 2026-11-23, the platform did,
as a dead duplicate copy of a live point on another station (*A point was
hidden automatically as a duplicate copy*; the Points list's *Shown* cell
then reads *automatically · copy of ...*). Since 2026-11-20 a hidden point
(`bas_points.is_visible = false`) is left out of reports (the scope query),
of the Analyze catalogue and the planner's rules (*keep only visible points*),
and of the stuck-value check (`hidden` is a not-checked reason, in the SQL
half and the judge). It is **still collected** and **still counted** in roll
risk, completeness and vanished points - B8.3's rule for data-loss figures
stands - and the `bas_v_*` views, Grafana and `healthcheck.py` see it as
before. Before that date hiding was display-only; a point hidden then is now
out of reports and Analyze too.

It was built for **zero copies**: on CEI_JCI_N2 the `AHU_7/*` histories are
the JACE's local copies of CEI_AHU_7's points and log a constant 0, while the
real data is collected on CEI_AHU_7 itself through the parent (*A via-parent
station*, below). Flat by construction, they would be flagged as stuck sensors
on every pass and answer questions with zeros. The stuck card and the Points
list's *Value* cell suggest hiding a flat point *if it is a copy*, and say
that hiding a real sensor takes it out of every report.

**Fix.** If it should be in: Settings → the station → *Points* → select it →
*Show 1 point…* → *Confirm*, or tick its *Shown* box. If you are deciding
whether to hide a flat point: a copy (same name under the parent's folder as a
history collected on its own station, logging one value) - hide it; a real
sensor - go and look at it. Who hid what, and when:

```sql
SELECT a.occurred_at, e.email, a.metadata->>'niagaraHistoryName' AS point,
       a.metadata->>'visible' AS now_visible, a.metadata->>'viaBulk' AS bulk
  FROM audit_events a LEFT JOIN employees e ON e.id = a.actor_employee_id
 WHERE a.action = 'bas.point_visibility_changed'
 ORDER BY a.occurred_at DESC;
```

`WHY-ITS-BUILT-THIS-WAY.md` § 92; `tests/bas-hidden-points.test.ts`,
`tests/bas-plausibility.test.ts`.

## A via-parent station: "Collected through …", indented under its JACE, or red with "Run discover"

**Symptom.** In Settings a station's card says *Collected through CEI_JCI_N2 -
its login and certificate are used; this station has none of its own*, with no
*Set login* button and no fingerprint; its *Edit* form has only the names and
*Imported by*. On Collection Health and Point Explorer the JACE picker lists it
indented under its parent with its own last pass beside it, and the *Stations*
panel shows it under the parent, *through CEI_JCI_N2*. Or: the station shows a
failed run, *No active points registered for this station. Run discover.*, or
*MISCONFIGURED - X is set to 'via parent' but no parent station is chosen.*

**Cause.** A station set to *Imported by another station (via parent)* is
never connected to. Since 2026-11-20 the collector (phb-bas, PR
`feat/collector-via-parent-stations`) reads its histories from its parent's
oBIX history space, `/obix/histories/<its Niagara name>/`, on the parent's
connection - address, login, certificate pin - and keeps its points, runs,
checkpoints and gaps on its own row. So a login or a pin on the via-parent
station would be used by nothing, and its status is its own: the parent's
pass can be ok while the child's fails (its folder is missing, or its name in
Settings does not match the folder exactly).

- *Run discover*: the station has no points yet. `python -m collector
  discover` on the office PC registers them; the next pass collects.
- A **placeholder** - a via-parent row registered with no real station
  behind it, like `Side` under PHBoffice (`docs/09-bas-what-is-built.md`) - was
  skipped before 2026-11-20 and now fails every pass (*no folder named 'Side'*,
  then *Run discover*). Mark it inactive in Settings, or delete it if it has no
  points.
- *MISCONFIGURED*: its chain of parents never reaches an active direct
  station - no parent chosen, a parent marked inactive, or a loop. Recorded as
  a failed run against the station every pass, and never stops the others.
  Fix the parent in Settings, or mark the station inactive.
- *no folder named 'X'* in the parent's history space: the Niagara station
  name in Settings must match the folder exactly, case included; or the parent
  does not import that station's histories (Workbench, on the parent:
  NiagaraNetwork → the station → Histories).

**Fix.** On the office PC, `python -m collector check` lists every via-parent
station under its parent with `folder present` or `FOLDER 'X' MISSING`, and
the misconfigured last. The phb-bas `RUNBOOK.md` → *Via-parent stations* has
every message. A report's scope includes a via-parent station's points when
no station subset is ticked; ticking only the parent leaves the child out.

## Collection Health says a value has stopped changing

**Symptom.** The card *Values that have stopped changing* is amber, above the
hero, and lists one or more points, each with a line like *flat 35.0 days at
-40.00 °F since Aug 24, 09:05 · last different 76.10 °F at Aug 24, 09:00 ·
7,550 identical readings · threshold 6.0 h for temperature*. On the Points
list under Settings the same point's *Value* column reads *Flat 35.0 days at
-40.00 °F · threshold 6.0 h for temperature*. Every other figure for the
point - collected, complete, roll risk - is green. When nothing is flagged
there is no card: the check is the third phrase on the *Checks:* line under
the tiles, *values still changing (17 judged)* - or *no values judged (no
roles set)* on a building where no point has a role yet, because a check
that judged nothing is not reassurance. The check runs in both states;
`evaluateChecks` in `app/(modules)/bas/collection-health.tsx` decides which
rendering, and `tests/bas-quiet-ui.test.tsx` drives both.

**Cause.** The point's value has not changed for longer than a measured
quantity of its kind can plausibly hold still. Every other check on this
screen asks whether data is *arriving*; this one asks whether it means
anything. It is a **reason to look, not a confirmed fault** - a technician
confirms it at the sensor. The two faults it was built on (2026-09-28), both
found by a person reading numbers and both green on every screen for a
month:

- `points_RoomT` (Spring Grove) read 76 °F, then **-40** at 09:05 on 24
  August, and exactly -40 for every reading since - an open-circuit analog
  input. 35 days flat when the check first ran.
- `VAV-8 104-105_ZoneTemperature` (office) read exactly **70.5** for its
  entire history - one distinct value in 1,626 readings.

**What it looks for, and what it deliberately does not.** One check: a run of
identical readings longer than the threshold for the point's kind. There is
**no list of bad values** - -40 is a real temperature somewhere - so a sensor
stuck at a perfectly ordinary 70.5 is caught the same way as one at -40. It
never deactivates a point, never touches a reading, and never removes a
flagged point from any figure; `tests/bas-plausibility.test.ts` refuses a
write anywhere in the module.

**Which points are judged is decided by the ROLE**, and by nothing else:

| The point's role | Judged? | The Points list reads |
|---|---|---|
| No role (`point_role` NULL) | **No** | *Not checked · role not set* |
| A setpoint (`bas_point_roles.is_setpoint`) | No - a setpoint holding still is the setpoint working | *Not checked · setpoint* |
| A status, command or mode point (`measurement` is `status` or `mode`) | No - `Occupied` has 419 records in two and a half years, which is normal | *Not checked · status or command point* |
| A point whose readings are states, not quantities (`bas_points.data_type` is `bool`, `str` or `enum`), **whatever its role** | No - a state can hold one value for days legitimately, and no measurement threshold applies to it. Gated AFTER the role rows above, so this is the reason only when a measurement role was put on such a point (2026-10-06) | *Not checked · state point* |
| A measured quantity - temperature, pressure, flow, humidity, a damper position, a fan speed | **Yes**, against the threshold for its kind | *Changing*, *Flat …*, or *Too few readings* |

Temp1, Temp2 and Temp3 at Spring Grove are unclassified on purpose - nobody
knows what they are - and read *role not set*. Do not give a point a role to
make the card judge it unless the role is true.

**The thresholds**, in `PLAUSIBILITY_THRESHOLDS` in
`lib/modules/bas/plausibility.ts`, each with its reason beside it, and
printed on the card itself:

| Kind | Flat for at least | Why |
|---|---|---|
| pressure | 3 h | moves with every fan and damper adjustment; the office duct static never repeated a value more than twice in a row |
| temperature, humidity, flow, concentration | 6 h | drifts past a sensor's resolution every few hours; healthy office zones never held still longer than 1.8 h |
| current, power, voltage, ratio | 24 h | zero while equipment is off; a day covers any off cycle |
| position, speed, energy, volume, time, count | 7 days | an output sits at its limit as long as the strategy keeps it there (the office outside-air damper held exactly 10 % for 9.4 days in September); an accumulator advances whenever anything runs |

Plus **at least 12 readings** in the last 90 days, and at least 12 identical
readings in the run for an interval trend - so a point with three readings is
new, not stuck. To change a threshold, change the table; the test that
defends the per-kind rule (*the same four-hour run is changing for a
temperature and flat for a pressure*) and the live acceptance
(`npm run bas:plausibility:verify`, below) are what to run afterwards. A
measurement kind with no row in the table is *not checked* and the card says
so - never checked with a default.

**Change-of-value trends** (no `collection_interval_s`, which on this estate
is every one of the eight office status points) record only when the value
changes, so "stuck" is *no new records*. For those the flat span runs from
the last record to the collector's **last successful pass** over the point
(`bas_sync_checkpoints.last_run_at` with `last_status = 'ok'`), never to
now(): a stopped collector is a collection fault and the roll-risk tile
reports it. On the live estate every change-of-value point is a status or
command point and is not judged; the path is proved by fixture.

**Fix - Workbench or the sensor, then one of these.**

| What you find | Do |
|---|---|
| The sensor is **dead** (open circuit reads -40 on a Niagara analog input; a short reads the top of scale) or **stuck** | Repair or replace it. The readings it produced while dead are kept as they are - they are the evidence, and the check does not edit them. The card clears on its own once the value moves |
| The point is a measured quantity that **genuinely holds still** for longer than its threshold | Read the *why* beside the threshold in `lib/modules/bas/plausibility.ts` and decide whether the threshold is wrong for that kind, or the point is not that kind. Change the table or the role - never silence it by deactivating the point (that stops collection and loses data permanently) or by hiding it (a hidden point is still listed here, on purpose) |
| The point has the **wrong role** - a setpoint classified as a measurement, or a measurement classified as a setpoint | Set the role right in the *Role* picker on the Points list (B8.5). The card follows the role on the next refresh |
| The point reads **Not checked · role not set** and you know what it measures | The words are a label for the row's role picker: click them, or the picker two columns left, and choose the role. Temp1-3 stay unset because nobody knows; a true role is the only thing that should change that |
| The card flags something **not on the list above** | Look before tuning: the check was written to find the third dead sensor nobody has noticed yet |

**Re-run the acceptance test against the real database.**
`npm run bas:plausibility:verify` prints every active point's verdict as
Markdown, asserts that both known faults are flagged and that no setpoint,
status or unclassified point is, compares reading and active-point counts
before and after, and exits 1 on any of those. It is what
`docs/bas-plausibility-verification.md` was written from.

**Cost.** Computed on every page load, not stored. Measured 2026-09-28
against the live table (82,478 readings): 6.5 ms execution for 17 judged
points, 25 ms round trip through Prisma. The plan walks backwards down the
`(point_id, ts)` key and stops at the first different value, so a healthy
point costs four index probes whatever the table's size; only a dead
sensor's run is walked, and `LOOKBACK_DAYS` (90) bounds that. If the check
ever passes 200 ms on the screen - measure it with the EXPLAIN in the
verification doc - that is the day to store a verdict per collector pass,
and not before: storing it puts the rule in the other repository, needs a
migration, and goes stale whenever a threshold changes.

---

## Point Explorer says "That point is hidden from Point Explorer"

**Symptom.** A bookmark or a shared link to a point answers *"That point is
hidden from Point Explorer. Show it again under Settings → Points."* and the
picker does not list it.

**Cause.** Somebody unticked *Shown* on that point. The picker is built with
`p.is_visible` in its `WHERE`; a point outside the list is refused rather than
silently swapped for the first one, and a hidden point is told apart from one
that does not exist so the fix is a checkbox rather than a query. It is still
collected and still in every Collection Health figure.

**Fix.** Settings → the station → Points → tick *Shown*.

---

## How do I rename a point

**Symptom.** A point is called `VAV$2d8$20104$2d105_ZoneTemperature` in
Point Explorer and on Collection Health, and somebody wants it to read
*Zone Temp 104-105*. Or a point already has a label and it is wrong.

**Cause.** Not a fault. The name those screens show is the point's
**label** when one has been set, and Niagara's name until then (the
precedence is the entry *A point has one name in Point Explorer and another
in Settings*). Nobody has set one, or somebody set the wrong one. The oBIX
key - the `$2d`-spelled name - is never the thing to change: it is what the
collector asks the station for, and editing it would stop collection.

**Fix.** Settings → the station → *Points (N)*. Find the row (the search box
above the list matches the label, the station's name, the Niagara name, the
role and the equipment), hover or tab to it, and click the pencil beside the
name. In the drawer that opens, type the new name under *Display name* and
press *Save*; leave it blank to go back to Niagara's name. The same drawer
sets the role, the equipment and *Shown* / *Hidden*, each saved only if it
changed, and shows the Niagara name as the one thing it will not edit. Point
Explorer and Collection Health show the new name on their next load; the
Settings row shows all three names, because the key is what you match
against Workbench.

What it does not change: the collector's URL (the key), Grafana and the
`bas_v_*` views (they keep Niagara's name on purpose), and whether the point
is collected. Each save is one audit row - `bas.point_label_changed` with
the previous and new label and the key - so a label that "disappeared" is
answered by `/admin/audit` or the previous entry. The drawer uses the same
`PATCH /settings/points/{id}` route as the row, one field per request;
nothing new was added for it (2026-11-10).

## The Points list says it could not place N points

**Symptom.** Under a station in BAS Settings, the Points list carries a red
banner: *"This list shows 3 of the 4 points the database holds for this station,
so 1 could not be placed and is not on this screen."*

**Cause.** The list query lost a row. `rendered` is what the joined query in
`getStationPoints` returned — LEFT JOINs to `bas_point_roles`, `bas_equipment`
and `bas_sync_checkpoints` — and `inDatabase` is `SELECT count(*) FROM
bas_points WHERE station_id = ?` with no joins at all. They disagree only when a
join drops a point: a LEFT JOIN made inner, or a new join that is not outer or
not one-to-one. At the current code it cannot happen. `tests/bas-settings-points.test.ts`
deletes a point's checkpoint row and asserts the point still renders, and six
mutations of the query — each of the three joins made inner, the count taken
from the rows, the count left unscoped, the station row's total counted through
the checkpoint join — each fail it.

**Fix.** Find which point is missing, then fix the query, never the data:

```sql
SELECT p.point_id, p.niagara_history_name, p.point_role, p.equipment_id,
       (c.point_id IS NOT NULL) AS has_checkpoint
  FROM bas_points p
  LEFT JOIN bas_sync_checkpoints c USING (point_id)
 WHERE p.station_id = 42
 ORDER BY p.niagara_history_name;
```

Compare with the screen. The one that is absent will have a NULL in the column
whose join stopped being LEFT. Deleting a point to make the numbers agree
destroys the only copy of its readings.

**What it is not.** Grey text reading *"The tree counted 4 points for this
station when it loaded; the database now holds 5"* is not this banner. That is a
`discover` run between loading the tree and expanding the station, and a reload
clears it.

---

## A point reads "Not collected", and what the words beside it mean

**Symptom.** In the Points list a row's Collected column says *Not collected*
followed by a reason in plain words — or by *reason not recorded*.

**The reason is `bas_points.inactive_reason`**, a closed set of five values,
written by the collector at both places it deactivates a point and by a person
otherwise. What each reads as on screen, and what it means:

| Value | On screen | Written by |
|---|---|---|
| `niagara_system_log` | Niagara system log, not building data | `discover`, for `AuditHistory`, `LogHistory`, `SecurityHistory` |
| `alarm_history` | alarm history: real building data, excluded until it has a table of its own | `discover`, for `Global_Alarm` |
| `reconfigured_cfg0` | retired half of a reconfigured `_cfg0` pair | a person, after checking Workbench |
| `manual` | turned off by a person | a person |
| `no_longer_reported` | no longer reported by the station | `discover`, when a history vanishes from the station |
| NULL | reason not recorded | nobody — the row was deactivated without one |

`Global_Alarm` is deliberately **not** a system log. It is building data — what
tripped, when, at what priority, whether anyone acknowledged it — that needs a
table of its own because an alarm is an event with a state, not a number at a
timestamp. `alarm_history` keeps that "later, deliberately" visible; filed
under the logs it would never be revisited.

**Two CHECKs, and the one that bites.** `bas_points_inactive_reason_check`
keeps the set closed. `bas_points_inactive_reason_only_when_inactive` forces
the reason NULL whenever `is_active` is true. So **anything that turns a point
back on must clear the reason in the same statement**, or PostgreSQL refuses it:

```sql
-- refused: 23514 bas_points_inactive_reason_only_when_inactive
UPDATE bas_points SET is_active = true WHERE point_id = 42;
-- accepted
UPDATE bas_points SET is_active = true, inactive_reason = NULL WHERE point_id = 42;
-- turning one off, by hand
UPDATE bas_points SET is_active = false, inactive_reason = 'manual' WHERE point_id = 42;
```

**What `discover` does to each on the next run** *(phb-bas, since the reason
column)*:

- A system log or `Global_Alarm` a person turned **on** stays on. One whose
  reason was blanked but is still off gets the reason filled back in.
- A point marked `manual` or `reconfigured_cfg0` **stays off**, even though the
  station still reports it. Before the column existed the collector could not
  tell a person's decision from its own, and re-activated every history the
  station reported — which would have undone the two `_cfg0` retirements on
  the next `discover`. That is a deliberate behaviour change.
- A point marked `no_longer_reported` whose history comes back is re-activated
  and its reason cleared — the collector's own decision, reversed by the
  station.

**Deploy order.** The platform migration `add_bas_inactive_reason` must be live
**before** the collector that writes the column; the collector's upsert names
the column and fails on a schema without it. Schema first, collector second —
the same order as B8.1. `test_inactive_reason.py` *(phb-bas)* proves all of the
above against the real migrations on a throwaway cluster, and asserts the
collector's constants equal the values the CHECK accepts.

**Still reads "reason not recorded"?** Then the row was deactivated by a hand
`UPDATE` that set only `is_active`. Look at the collector log or the name, decide,
and write the reason with the statement above. Do not guess it into the screen.

---

## A point's role or equipment is wrong, or a suggestion looks wrong

**Symptom.** A point on the Points list under its station in Settings shows a
role or an equipment that is not what it measures; the *Unclassified points*
tile on Collection Health moved when nobody expected it to; a setpoint pairing
in `bas_v_setpoint_pair` appeared or vanished; an Analyze answer selected the
wrong points "by what they measure". Or the *Suggestion* column proposes
something that is not right.

**Cause, first case: a person set it.** Since B8.5 (2026-10-01) the *Role*
and *Equipment* cells on the Points list are pickers, there is a bulk form that
sets either on a selection, and a suggestion can be applied with one click.
Every one of those writes an audit row with the previous and new value, so
"who, when, from what" is one query:

```sql
SELECT a.occurred_at, e.email, a.action,
       a.metadata->>'niagaraHistoryName' AS point,
       a.metadata->>'previousRole'       AS was_role,
       a.metadata->>'role'               AS now_role,
       a.metadata->>'previousEquipmentName' AS was_equipment,
       a.metadata->>'equipmentName'      AS now_equipment,
       a.metadata->>'viaBulk'            AS bulk,
       a.metadata->>'selectionSize'      AS selection
  FROM audit_events a
  LEFT JOIN employees e ON e.id = a.actor_employee_id
 WHERE a.action IN ('bas.point_role_changed', 'bas.point_equipment_changed')
 ORDER BY a.occurred_at;
```

A bulk change is **one row per point**, never one for the selection, with
`viaBulk = true` and the selection size; the audit viewer's sentence ends
*(one of 10 in a bulk change)*. A row with no audit event behind it is a hand
`UPDATE`, and that is the thing to look for.

**Cause, second case: a suggestion was accepted that should not have been.**
A suggestion is never applied by reading it. `getStationPoints` computes it
on every read and writes nothing - `tests/bas-point-classification.test.ts`
reads and renders the list and proves no row and no audit row changed - so if
a point carries what the suggestion said, somebody clicked *Apply* or *Apply
all high-confidence*, and the audit rows above say who - or, since
2026-11-19, the automatic assignment pass applied a **high** one, which is a
`bas.point_auto_assigned` row instead (*A point was given a role or equipment
nobody chose*, below). The patterns, and what "confident"
means for each, are in `lib/modules/bas/suggestions.ts`: a whole measurement
phrase in the name ("Zone Temperature", "Duct Static Pressure", "Outside Air
Damper"), never a word that could belong to several; a setpoint word only ever
matches a setpoint role; two patterns disagreeing is silence; a recorded unit
that disagrees with the role's typical unit is silence; a role this database's
vocabulary lacks is silence. `Temp1`-`Temp3` on the lab are the canon - no
pattern says anything about a bare "Temp", and
`tests/bas-office-classification.test.ts` holds them unclassified through an
*Apply all*. The next integrator's `VAV1_ZN_T` will get no suggestion, and
that is the intended failure: a person classifies by hand.

**Fix.** Change it in the picker. *No role* is `NULL` - "nobody has looked".
The vocabulary's own `unclassified` role is offered in a group of its own,
*Reviewed, not mappable*, because that is what the vocabulary says it is for;
it is a role to the database, so a point carrying it **leaves** the
unclassified count (`point_role IS NULL`) while meaning "a person looked and
could not say". Use it for exactly that. If you need SQL instead:

```sql
UPDATE bas_points SET point_role = 'zone_temp' WHERE point_id = 42;
UPDATE bas_points SET point_role = NULL        WHERE point_id = 42;   -- nobody has looked
UPDATE bas_points SET equipment_id = 7         WHERE point_id = 42;
```

**What a role changes, so you know what to look at afterwards.** A role is not
a label. `bas_v_setpoint_pair` pairs a measurement with its setpoint from
`setpoint_for` and **shared equipment**; `bas_v_command_status_pair` does the
same from `status_of`. Give a point `supply_air_temp` on equipment that holds
a `supply_air_temp_sp` and the pair exists at once; clear either and it is
gone. The *Unclassified points* tile is `point_role IS NULL` over active
points and reads live. The Analyze catalogue caches the vocabulary and point
list for five minutes per process, and every classification write drops that
cache, so the model sees the new role on its next question; on a second
replica it would see it within five minutes. The Projects cards read nothing
role-derived. The collector reads none of this: `sync` selects on `is_active`
alone and `discover` never writes `point_role` or `equipment_id`
(`collector/db.py`, phb-bas).

**Equipment is per building.** `bas_equipment.site_id` is the building, the
picker offers only that building's equipment, and the service refuses
equipment on another building with 409 `equipment_other_building`, naming it.
A station attached to no building would be refused with 409
`station_unassigned`; today `bas_stations.site_id` is NOT NULL, so that
refusal is unreachable (`docs/testing-blind-spots.md`).

---

## Settings -> Points: "Apply all high-confidence", "equipment from name prefixes", and a suggestion that says Medium

Built 2026-11-19 for CEI's JACE (`CEI_JCI_N2`), whose 334 points carry their
equipment in the name: `V4_22/SpaceTemp`, `AHU_7/DA_T`,
`XTM_109/AHU_7_FinalFilter`, `VAV_10_ZoneTemperature`. Two buttons on a
station's Points list, both module-admin only, both a preview first and one
transaction after.

**Symptom: either button answers "N of the M ... no longer match ... Nothing
was changed; reload the list".** 409 `preview_stale`. Working as designed.
Neither route trusts the preview: *Apply* recomputes every ticked point's
suggestion from the database and requires it still to be high-confidence;
*Confirm* on the equipment preview re-derives each row's points from the
station's names. Somebody classified points between the list loading and the
click, the collector rediscovered the station, or the same preview was
confirmed twice. Reload the list (collapse and expand the station) and review
again. Nothing was written, so there is nothing to undo.

**Symptom: a suggestion carries *Medium · check first* and *Apply all* does
not include it.** Also as designed. A suggestion is `high` when the token
names one role whatever the unit is, or the unit's type settles it; `medium`
when it most likely means that role and a person should look - a bare
`Humidity` or `CO2` on a point whose equipment type is unknown, `SAP`, a
filter point recorded as a number with no unit. Medium is applied from its own
row's *Apply*, one click per point. There is no `low`: a guess is no
suggestion at all.

**Symptom: `AHU_7/DA_T` suggests Supply Air Temperature, `V4_22/DaTemp`
Discharge Air Temperature, and a bare `DaTemp` nothing.** The vocabulary
defines `discharge_air_temp` as air leaving a *terminal* unit and
`supply_air_temp` as air leaving an air handler (`reports/library.ts` reads
the pair the same way), so the token is decided by the equipment: the type of
the equipment the point is attached to, else the type its name's prefix
implies (`V` -> VAV, `AHU` -> air handler), else unknown - and unknown is
silence. Attaching the point to equipment of a known type, or running the
equipment preview first, makes the suggestion appear. A person's equipment
type always outranks the name's.

**Symptom: the equipment preview shows `AHU_7 · AHU-7` as one row, or a row
says "Already exists: the points attach to AHU-7".** Rows are matched by
`equipmentKey` - upper case, separators collapsed, a separator between a
letter and a digit dropped - so `AHU_7`, `AHU-7`, `ahu 7` and `AHU7` are one
unit, and a row whose (edited) name has the key of equipment already on the
building attaches to that equipment instead of creating a second. Separators
between digits are kept: `V4_22`, `V42_2` and `V422` are three boxes. If two
spellings really are two units, untick the row and attach their points with
the bulk form.

**Symptom: an `XTM_109` row starts unticked with no type, or a row says "The
name does not say what kind of equipment this is".** An XTM (and an IOM) is a
Johnson Controls expansion I/O module - terminals, not a unit - and its points
belong to whatever it is wired to. When the text after the slash starts with a
unit (`XTM_109/AHU_7_FinalFilter`) the point goes in that unit's row; what is
left on the module is offered unticked. Any prefix the table does not know -
a plant name, a floor, a folder - is offered the same way. Tick it and choose
a type only if it really is one piece of equipment.

**Symptom: a point whose name has a prefix is not in the equipment preview.**
It already has equipment, or it is not collected. The preview never moves a
point that has equipment and never offers a retired history; *Confirm* writes
equipment only where `equipment_id` is still NULL at the moment of the update,
so a point attached by hand after the preview loaded is left where it is and
counted in the result's *left as they were*. The same fill-only rule applies
to roles under *Apply all*.

**Who did it, and how to undo it.** Each action is one summary row -
`bas.equipment_from_names` or `bas.suggestions_applied` - beside the usual row
per point per half and per new piece of equipment, all carrying
`metadata.source` = `name_prefixes` or `suggestions`:

```sql
SELECT a.occurred_at, e.email, a.action, a.metadata
  FROM audit_events a LEFT JOIN employees e ON e.id = a.actor_employee_id
 WHERE a.action IN ('bas.equipment_from_names', 'bas.suggestions_applied')
    OR a.metadata->>'source' IN ('name_prefixes', 'suggestions')
 ORDER BY a.occurred_at;
```

There is no undo button. Roles: select the points with the role filter and
*Clear the role* with the bulk form. Equipment: detach the points with the
bulk form, then delete the equipment from the equipment panel (it refuses
while anything is attached).

**Correcting the tables.** The prefix letters and their types are
`PREFIX_TYPE_RULES` (and `LEADING_TOKEN_LETTERS`) in
`lib/modules/bas/name-prefix.ts`; the suffix tokens are `TAIL_PATTERNS` in
`lib/modules/bas/suggestions.ts`. Every row was chosen from the six CEI names
in the request and not checked against the full 334, which only production
holds. A token is matched against the WHOLE text after the prefix with its
separators removed - never only the text after the last underscore, because
`DA_T` would then read as `T`. A role must exist in `prisma/bas-vocabularies.ts`
before a token can name it (`OA_Enth` names none today: there is no enthalpy
role). `tests/bas-name-prefix.test.ts` holds the tables to the vocabulary and
the office and lab names to exactly the suggestions they had before.

---

## A point was given a role or equipment nobody chose (the automatic assignment)

Built 2026-11-19. Every pass of the BAS Reports scheduler job
(`phbplat-prod-bas-reports-sched`, every fifteen minutes) ends with an
*assignment* step, `lib/modules/bas/auto-assign.ts`, run over every station:
for each collected point that **no person has set** and that is missing its
role or its equipment, it creates the equipment a high-confidence name prefix
implies (`V4_22`, `AHU_7`, named as the integrator wrote them) and applies
every **high**-confidence suggestion. *Run assignment now* on a station's row
in Settings -> General runs the same code for one station. It never writes a
point a person set, never overwrites or clears a value, never applies a
`medium` suggestion, and never touches an uncollected point; each rule is in
the `UPDATE` itself.

**Symptom: a point has a role or equipment, and the history shows no person
setting it.** The pass did, and said why. Every point it writes is one
`bas.point_auto_assigned` row - the pattern and sentence for the role, the
prefix rule for the equipment, whether the equipment was created, and
`trigger` (`scheduler`, actor *The platform*; or `run_now`, actor the module
admin who pressed it) - and every station pass that wrote anything one
`bas.auto_assignment_ran` row with the counts:

```sql
SELECT a.occurred_at, e.email, a.action,
       a.metadata->>'pointName' AS point, a.metadata->'role' AS role,
       a.metadata->'equipment' AS equipment, a.metadata->>'trigger' AS trigger
  FROM audit_events a LEFT JOIN employees e ON e.id = a.actor_employee_id
 WHERE a.action IN ('bas.point_auto_assigned', 'bas.auto_assignment_ran')
 ORDER BY a.occurred_at DESC
 LIMIT 50;
```

The point reads *Auto-assigned* under the Points list's *Assignment* filter,
and `bas_points.assignment_source` is `'auto'`. **Fix:** change it in the
picker. Any change a person makes through Settings - picker, bulk form, a
suggestion's *Apply*, either name preview - stamps the point `'manual'`, and
the pass never writes a `'manual'` point again, not even its empty half. To
say "this point has no role on purpose", choose *Unclassified* (*Reviewed, not
mappable*); clearing the role means "nobody has looked" and puts the point back
under *Needs a decision*. If a pattern is wrong for a whole building, the
pattern is the fix: `lib/modules/bas/suggestions.ts` (roles) or
`PREFIX_TYPE_RULES` in `lib/modules/bas/name-prefix.ts` (equipment types).
**A pattern marked `high` there is a value the platform writes by itself.**

**Symptom: Settings -> General says "N auto-assigned · M need a decision",
or the Points list's *Needs a decision* filter is not empty.** *Need a
decision* is every collected point with no role, whoever touched it last -
the same count the weekly report prints. They are the points the names cannot
settle: a `medium` suggestion (shown on the row with *Medium · check first*; its
*Apply* is the one-click choice), or no suggestion at all (CEI's `OA_Enth` and
`RA_Enth`: the vocabulary has no enthalpy role; its four XTM filters: the name
does not say switch or pressure until the station reports the point's data
type). Decide each one in the picker, *Unclassified* included. Nothing else
judges these points' values; Data Health still checks that they report.

**Symptom: a new station's points are still unclassified a few minutes after
discovery.** The next scheduler pass is at most fifteen minutes away. *Run
assignment now* does it immediately; it is module-admin only, recorded every
press (even when there was nothing to do), and its answer under the row says
what it did. Analyze's catalogue caches roles for five minutes per web
process, so a role the **scheduler** wrote can take up to five more minutes to
reach a question; the button drops the cache itself.

**Symptom: the pass attached a station's `V1_01` points to nothing, though a
`V1_01` exists on the building.** By design. Equipment is matched by
`equipmentKey`, so `AHU-7` and `AHU_7` are one unit, but equipment that
already carries **another station's** points is never attached to
automatically: two JACEs in one building can both have a `V1_01` that are not
the same box. The role is still assigned when the name settles it. Attach by
hand if they really are one unit.

**Symptom: a scheduler execution reads Failed and its log ends "the point
assignment failed on N station(s)".** The reports in that execution were
already queued; the assignment runs after them and a failed station does not
stop the others. The line before it names the station and the error. The
likely ones: `Unique constraint failed on (site_id, name)` - somebody created
equipment of the same name by hand between the pass's read and its write; the
next pass matches it instead, nothing to do. A transaction timeout on a very
large first pass (sixty seconds) - press *Run assignment now* for that station
and read the error it returns. Anything else is a database fault like any
other; read the execution's console log the way *Reports: a run is stuck or
failed* describes.

**Symptom: the report's Point Inventory says "M points on <station> have no
role, so their values were not judged; Data Health still checked that they
were reporting."** That is the *need a decision* count for the stations in the
report's scope, at the time of the run. No question reads a point with no
role; Data Health's offline and stale checks read every point. Resolve them on
Settings -> Points and the next report's line shrinks or disappears.

**There is no switch.** The step is part of the scheduler job, which carries
only `DATABASE_URL`. In an emergency, `UPDATE bas_points SET
assignment_source = 'manual' WHERE station_id = <id> AND assignment_source IS
NULL` stops the pass touching that station's existing points (new points from
a later discovery are still candidates); reverting the change is the real off
switch. `WHY-ITS-BUILT-THIS-WAY.md` § 89.

---

## A controller's points were attached to the unit its station is named for (CEI_AHU_7 → AHU_7, CEI_PLANT → PLANT)

Built 2026-11-23, step 0 of the automatic assignment above
(`lib/modules/bas/station-equipment.ts`). A station whose Niagara name
**ends** with an equipment token is that equipment:

- a unit: `AHU_7` → ahu, `RTU_3` → rtu;
- a plant word: `CHILLER`, `BOILER`, `CHW`, `HW`, or `PLANT` (its points
  decide: all chilled-water names → plant_chw, all hot-water → plant_hw,
  both → split into `PLANT_CHW` and `PLANT_HW`).

Its points that name no unit, or name the same one (`AHU_07_Oa_Temp` on
CEI_AHU_7: leading zeros are not another unit), are attached to it. The
equipment is named after the token. If the building already has equipment of
that name it is reused **even when another station's points are on it**: the
station's own name says that the JACE's `AHU_7/...` and CEI_AHU_7's points are
one air handler. The role rules then run with that equipment's type, so
`AHU_7_Da_Temp` is a supply air temperature and `Clg_Plant_Chws_Temp` a chilled
water supply temperature. A JACE (`CEI_JCI_N2`) is never equipment. The
no-overwrite rules are the assignment's: never a `'manual'` point, never a
half that has a value.

**Symptom: Settings → Points on CEI_AHU_7 shows `AHU_07_...` points on
equipment called `AHU_07`.** Those eight were attached by the assignment pass
before this rule existed, when a leading `AHU_07` read as a unit of its own, and the pass never moves a point that already has equipment.
**Fix:** select them and set their equipment to `AHU_7` with the bulk form,
then delete the empty `AHU_07` in the equipment panel.

**Symptom: a plant station's points have no equipment.** Its names name
neither side (no `CHW…`, `CH`, `CLG`, `HW…`, `BLR…`, `HTG`), so the pass
cannot tell a chilled-water plant from a hot-water one. Create the equipment
by hand and attach them. On a split plant, the points that name neither side
are left without equipment on purpose.

**Symptom: most of a controller's points still read *Needs a decision*.**
Expected, and listed in the PR that built this. CEI_AHU_7 had 70 of 95 left
on the fixture run, CEI_AHU_8 60 of 85, CEI_PLANT 53 of 59. Three reasons:

- the vocabulary has no role for the point (feedbacks, setpoint limits,
  zone averages, trim-and-respond, safeties);
- it is a numbered member of an array: `Sa_Fan_1_Sts` … `Sa_Fan_6_Sts`,
  `Ch_1_*`, `Sec_Chwp_1_*`. The report engine reads the best-covered point
  with a role, so six fans all called `supply_fan_status` would let one fan
  speak for the unit;
- the suggestion is medium (`Sched_Mode`: which value means occupied is the
  station's convention).

Settings → Points → *Needs a decision* → **Download names** saves the list,
one Niagara name per line, for the integrator.

## Settings → Points: "Download names"

Shown when the *Needs a decision* filter is on. It saves the names of the rows
that filter (and the search) shows that still need a decision, one Niagara
name per line, with Niagara's `$2f`-style escapes decoded: the shape of
`docs/fixtures/*.txt`. It reads nothing beyond the list already on the screen.
The file is named after the station, `<station>-needs-a-decision.txt`.

---

## A point was hidden automatically as a duplicate copy

Built 2026-11-23. The same scheduler step as the assignment above (every
fifteen minutes, `phbplat-prod-bas-reports-sched`) ends, for every building
with more than one station, with a **duplicate-copy** step,
`lib/modules/bas/auto-hide.ts` over the rules in
`lib/modules/bas/duplicate-copies.ts`. It was built for CEI_JCI_N2, whose
`AHU_7/DA_SAP`, `AHU_7/MA_T`, `AHU_7/OA_H` ... are the JACE's dead local
copies - one value for ever - of points collected live through the via-parent
station CEI_AHU_7 as `DA_SAP`, `MA_T`, `OA_H`.

**What it does.** Two points on two stations of one building pair by name:
`<unit>/<name>` on one station and `<name>` on a station whose name ends with
that unit (`CEI_AHU_7` ends with `AHU_7`; separators and case ignored), or the
same name on two stations **when the name carries its unit**
(`V4_22/SpaceTemp`; a bare `OA_H` matches nothing exactly, because CEI_AHU_7
and CEI_AHU_8 both have one). Over the last seven days, if one half is flat -
one value, or 99% of its readings one value, at least 10 readings - and the
other is live - at least 10 readings, more than 3 distinct values, a non-zero
range - the flat half is hidden as a copy of the live one:
`is_visible = false`, `hidden_source = 'auto'`, `hidden_reason =
'duplicate_copy'`, `duplicate_of` = the live point. Hidden means what it has
meant since 2026-11-20: **still collected**, still in every data-loss figure,
out of reports, Analyze and the stuck-value check. Both flat or both varying:
nothing - that is a question for a person, not a duplicate. A copy that varies
again is shown; if its partner is now the flat one, that partner is hidden in
its place (the **swap**). *Run assignment now* runs the step for its station's
pairs.

**The third rule, equipment and role (2026-11-23).** CEI's real names defeat
both name rules: the JACE's copy is `AHU_7/MA_T`, the controller's live point
`AHU_7_Ma_Temp`. Since the station rule both sit on the equipment `AHU_7` with
the role `mixed_air_temp`, so two points on different stations, on the same
equipment, with the same role and units that do not disagree (the same unit,
or one side with none) also pair - except for roles a unit has several of
(`alarm_status`, `fault_status`, `filter_status`, `filter_dp`,
`unclassified`). **A point pairs with one partner at most**: a name match
first, else the equipment/role match with the most readings. CEI_AHU_7 has two
outside air temperatures (`AHU_7_Oa_Temp`, `AHU_07_Oa_Temp`); the JACE's
`AHU_7/OA_T` takes one and the other is left shown.

**Two-state points (a boolean, or a status role) are judged by the on/off
rule, never by variation:** the copy changes state zero times in seven days,
over at least 10 readings, while its partner changes state at least twice.
That is how `AHU_7/SF_S` and `AHU_7/RF_S` are hidden as copies of
`AHU_7_Sa_Fan_Sts` and `AHU_7_Ra_Fan_Sts`. The audit row's `rule`
(`prefix`, `exact`, `equipment_role`) and `test` (`numbers`, `on_off`) say
which applied.

**Symptom: a point is hidden and nobody hid it.** The audit log says who and
why - each change is one row with both names and the seven days' numbers:

```sql
SELECT a.occurred_at, e.email, a.action,
       a.metadata->>'stationName' AS station, a.metadata->>'pointName' AS point,
       a.metadata->'duplicateOf'->>'stationName' AS live_station,
       a.metadata->'duplicateOf'->>'pointName' AS live_point,
       a.metadata->'readings' AS copy_readings, a.metadata->>'reason' AS reason,
       a.metadata->>'rule' AS rule, a.metadata->>'test' AS test,
       a.metadata->>'trigger' AS trigger
  FROM audit_events a LEFT JOIN employees e ON e.id = a.actor_employee_id
 WHERE a.action IN ('bas.point_auto_hidden', 'bas.point_auto_shown')
 ORDER BY a.occurred_at DESC
 LIMIT 50;
```

Settings -> General shows *N hidden as duplicate copies* on the station's
row; clicking it opens the Points list on *Hidden: duplicate copies*, each row
reading *Hidden · automatically · copy of CEI_AHU_7/DA_SAP*. Point Explorer,
asked for the copy, says *Hidden automatically: reads a constant 0 inWC; the
live reading is CEI_AHU_7/DA_SAP* with a link. The weekly report's Point
Inventory counts them in one line, apart from the points a person hid.

**Fix, if it is wrong:** *Unhide* on that row (or tick its *Shown* box). Every
person's show or hide stamps `hidden_source = 'manual'`, and the step **never
writes a `'manual'` point again**, hidden or shown. If a whole pairing rule is
wrong for a building, the rule is the fix, in `duplicate-copies.ts`; every
number there is named, with its reason, and `tests/bas-duplicate-copies.test.ts`
says what moved.

**Symptom: a fan status copy is still shown, flat at off.** The on/off rule
needs its partner to have changed state at least twice in the seven days: a
unit that ran all week without stopping, or stayed off, gives no evidence
which half is dead. It is decided on the first week the unit starts and stops.
Hide it by hand meanwhile if it is a copy (*Hide 1 point…*).

**Symptom: a copy somebody hid by hand before 2026-11-23 is not counted as a
duplicate copy.** By design. The migration marked every point hidden before
that day, and every point whose visibility a person ever changed, as
`'manual'`; the step leaves those alone, so they count under *hidden in
Settings*, not *hidden as duplicate copies*. To hand one to the platform:
`UPDATE bas_points SET hidden_source = NULL, is_visible = true WHERE point_id
= <id>` and the next pass decides it - or leave it as it is, which is equally
correct.

**Symptom: CEI_JCI_N2's `AHU_7/OA_H` is still shown, flat.** No partner:
CEI_AHU_7 has no outside air humidity point (CEI_AHU_8's `AHU_8_Oa_Rh` is on
AHU_8, and equipment must match). If it is a copy of AHU_8's sensor, hide it
by hand; if it is AHU_7's own sensor, the stuck-value card is right to show
it. The three enthalpy copies (`AHU_7/OA_Enth`, `AHU_7/RA_Enth`,
`AHU_8/RA_Enth`) have no role, so no partner either.

**Symptom: CEI_JCI_N2's other `AHU_7/*` copies are not hidden, though
CEI_AHU_7 is collected.** The equipment/role rule needs both halves on
`AHU_7` with the same role. Check the copy and its partner in Settings →
Points: a copy with no equipment or no role, or a controller point the
assignment has not reached yet (*Run assignment now* on CEI_AHU_7), pairs
with nothing. A partner on another unit (`AHU_07`, from before the station
rule) does not pair: move it to `AHU_7` (*A controller's points were
attached to the unit its station is named for*).

**Symptom: a flat point that pairs with a live one is NOT hidden.** One of:
a person set it (`hidden_source = 'manual'`); it has fewer than 10 readings in
the last seven days (a change-of-value copy that never changes logs almost
nothing); the live half is hidden or not collected; the names do not pair
(a bare name on two sibling stations, or a station whose name does not end
with the prefix on a token boundary - `CEI_AHU_17` is not `AHU_7`) and the two
are not on the same equipment with the same role (or their units differ, or
the role is one a unit has several of); or its partner was taken by another
copy with more readings - one partner each. The audit log has no row for it
because nothing was written.

**Symptom: a scheduler execution reads Failed and its log ends "the
duplicate-copy step failed on N building(s)".** The line before it names the
building and the error. A transaction timeout (sixty seconds) is the likely
one on a very large building; *Run assignment now* on one of its stations
runs the same code for that station's pairs and shows the error. A check
violation naming `bas_points_hidden_reason_check` means something wrote
`is_visible` without clearing the reason - only the Settings service and this
step write it, and both clear it.

**There is no switch**, as for the assignment. In an emergency, `UPDATE
bas_points SET hidden_source = 'manual' WHERE station_id IN (<ids>) AND
hidden_source IS NULL` stops the step hiding any existing point on those
stations, and `UPDATE bas_points SET is_visible = true, hidden_source =
'manual', hidden_reason = NULL, duplicate_of = NULL WHERE hidden_reason =
'duplicate_copy'` puts back every copy it hid and keeps them shown. Reverting
the change is the real off switch. `WHY-ITS-BUILT-THIS-WAY.md` § 95.

---

## A point's trend stops on one date and a near-identical point's starts later ("N points look renamed")

Built 2026-12-02. **Symptom:** a sensor's history is split across two
points. One reads *Not collected · no longer reported*, its last reading on
some date; another, first seen days or weeks later, starts after a hole.
Settings → General shows *N points look renamed* on the station's row.

**Cause: the history was renamed on the station.** The collector keys a
point by station and history name (phb-bas `collector/db.py`,
`upsert_point`), so a history renamed in Workbench is a NEW point at the next
`discover`, and the old name is marked `no_longer_reported`. The station
holds the new history's records only as far back as its capacity reaches;
everything between the rename and that point - and anything collected
before `discover` found the new name - is gone from the station for good.
The office (PHBoffice) lost its ten VAV zone temperatures this way on
6 November 2026, about 08:15 local (`VAV$2d1$20130$2d132_ZoneTemperature`
became `VAV_1_ZoneTemperature`, and so on), and Unit Status on or about
25 October (`Unit$20Status` became `UnitStatus`):
`docs/fixtures/office-renamed-points.txt` is the list as production held it.
The collector itself kept running until 11 November; it was `discover` not
running that left the new names uncollected until 19 November.

**What the platform does: proposes, never merges.**
`lib/modules/bas/renamed-points.ts` pairs, on ONE station, a point no longer
reported (with readings) with a collected point first seen after the old
one's last reading, when their data types and units do not disagree and they
have the same name once Niagara's escapes, separators, case and leading zeros
are ignored, OR the same equipment and the same role. One partner per point;
an ambiguous point proposes nothing. Nothing is merged on a schedule.

**The fix: Settings → General → the station's *N points look renamed* →
the list.** Each row is old name → new name, the old name's last reading,
the new name's first, and both reading counts. Then:

- **Preview** - what Merge will do, in sentences: the readings that move, any
  duplicates dropped, the gap that will be recorded or extended, what the
  point will be called, and what else moves. Writes nothing.
- **Merge** - the same sentences and a confirmation that says it cannot be
  undone from the screen. The OLD point survives (its id, label, role,
  equipment, visibility, notes and first-seen date), takes the new name, the
  new point's readings and its collector checkpoint, and is collected again;
  the new point is removed. One transaction.
- **Not the same point** - a confirmation, then the pair is never proposed
  again. Both points stay exactly as they are.

Only BAS module admins (anyone who can edit points in Settings) see the list
or can merge.

**Running the office's merges.** Settings → General → PHB Steel Place →
PHBoffice → *11 points look renamed*. For each VAV row: Preview, read the four
sentences (1,600-odd readings move; the gap from 6 Nov 08:15 to 14 Nov 05:25
is extended to 14 Nov 05:45; the point keeps its label, Zone Temperature and
its VAV; the checkpoint carries), then Merge and confirm. Unit Status is
proposed by name only and stopped on 25 October rather than 6 November -
Preview it, and choose Merge or *Not the same point* on what it says. After
each merge, check:

1. the notice says *Merged … moved N readings, extended the recorded gap*,
   and the row is gone from the list;
2. Point Explorer on that VAV, *Custom* 1 September to today: one line from
   September to now, with the 6-14 November hole outlined as a gap;
3. the station's Points list shows one row for that VAV, under the new name,
   collected;
4. after the next collector pass (fifteen minutes), the point's newest
   reading is newer than before the merge - the carried checkpoint worked.

**When Merge is refused:**

| Message | Cause | What to do |
|---|---|---|
| *… hold N readings at the same instant with different values* (`rename_readings_conflict`) | Both points have a reading at one timestamp and the values differ. Two values for one instant means they may not be one sensor. | Look at both in Point Explorer (*Add point*). If they are one sensor and one half is wrong, that is a database job; otherwise *Not the same point*. Nothing was written. |
| *… are not proposed as one renamed point any more* (`rename_not_proposed`) | One of them changed since the list loaded (a rediscovery, another admin's merge, a dismissal). | Reload the list. |
| *That pair was already merged* (`rename_already_merged`) | A second click, or another tab. | Nothing - it is one point. |

**What the merge changes**, all in one transaction under a row lock on both
points (`lib/modules/bas/point-merge.ts`): the new point's readings move to
the old id (a reading at the same instant with the same value is kept once);
its recorded gaps move; the stretch between the names is recorded ONCE -
the collector's own `roll_overwrite` gap is extended to the new name's first
reading if it stops short (the office's do, by about 20 minutes: the
collector inferred their end from 500 × 15 min), a new `roll_overwrite` gap
is written if there is none, nothing if one covers it - with *History renamed
on the station: <old> … is now <new> …* in its notes; the checkpoint becomes
the new point's; point links, duplicate-copy partners and report findings
(`point:<id>`, fingerprint recomputed so the next report keeps an open item
open) move; cached trend summaries are CLEARED by rewriting their cache
signature, not deleted, so their cost stays on the Usage page. The old name is
kept in the point's `notes` and in `tags.renamedFrom`. Not touched: audit
rows, the stored HTML and PDF of finished reports, `roll_horizon_s` (its
trigger recomputes it).

**Report findings:** every finding on the new point moves to the surviving point with its fingerprint recomputed and none is deleted, so the next report shows the item as still open; if both points had the same finding in one run, both rows stay and the next report counts them as one open item, dated from the earlier.

**For the collector nothing changes.** It finds the surviving point by
station and its new name and continues from the carried checkpoint. Do not
change the collector or re-run `discover` for this.

**Who merged what:**

```sql
SELECT a.occurred_at, e.email, a.metadata->>'previousName' AS was,
       a.metadata->>'niagaraHistoryName' AS now_named, a.metadata->>'pointId' AS point_id,
       a.metadata->>'mergedPointId' AS removed_point_id, a.metadata->>'readingsMoved' AS moved,
       a.metadata->'gap' AS gap
  FROM audit_events a LEFT JOIN employees e ON e.id = a.actor_employee_id
 WHERE a.action IN ('bas.point_rename_merged', 'bas.point_rename_dismissed')
 ORDER BY a.occurred_at DESC;
```

**Undoing a merge** has no button, by design. The audit row and
`tags.renamedFrom` hold the old name, the removed point's id and the two
dates, so a person with `psql` can split the readings back at the rename date
into a new row; the new point's id itself is gone.

**Undoing "Not the same point":** remove the entry from the old point's
`tags.renameNotSameAs` (`UPDATE bas_points SET tags = tags - 'renameNotSameAs'
WHERE point_id = <old id>` clears them all for that point).
`WHY-ITS-BUILT-THIS-WAY.md` § 102.

---

## Bulk assign refused the whole selection

**Symptom.** *Apply to N points* on the Points list answers with a red banner
and nothing changed: *"1 of the 12 selected points do not exist or are not
available to you. Nothing was changed."* (404), or *"RV is in a different
building from 3 of the 12 selected points. Nothing was changed."* (409), or
*"... attached to no building ..."* (409).

**Cause.** Working as designed. `POST /api/modules/bas/settings/points/bulk`
is **all-or-nothing in one transaction**: every point in the selection is
loaded and checked - exists and in scope, on the equipment's building - before
anything is written, and the first refusal fails the whole request with the
count in the message. The alternative, applying what can be applied and
reporting the rest, leaves a person reconciling a half-applied selection
against a list that no longer matches what they chose. A refusal that changes
nothing is recovered from by adjusting the selection and clicking again.

The first message usually means the list was stale: a point was deleted or
moved to another station between loading the list and clicking. Reload. The
second means the selection spans buildings and equipment does not: narrow the
selection with the building's station (a selection is one station's list, so
this needs two tabs or a stale list) or set the role alone, which needs no
building.

**What the request accepts.** `{ pointIds, role?, equipmentId? }` - one to
500 distinct ids, at least one of the two fields. A field **present with
`null`** clears it on every point; a field **absent** leaves it alone. No
`visible`, no `isActive`, nothing else: a bulk path that could reach
`is_active` would be the way a whole station stops collecting in one request,
and the schema is strict. It answers
`{ points, roleChanged, equipmentChanged, unchanged }`; `unchanged` points
already held every value sent and got no audit row, like a no-op on the
single-point route.

**It is also how one suggestion is accepted.** *Apply* on a row sends a
selection of one with both halves. *Apply all high-confidence* (2026-11-19)
does not come through here: it is one request to
`POST .../stations/{id}/suggestions/apply`, which plans with
`planSuggestionBatches` and applies the whole plan in one transaction, so it
cannot stop halfway - see the section above.

---

## Equipment cannot be created or deleted

**Symptom.** The inline *New equipment* form answers *Equipment called "VAV-3"
already exists in this building* (409 `name_taken`); or *hovercraft is not an
equipment type in the vocabulary* (422); or *That parent equipment does not
exist in this building* (404) when the parent is on another building; or
*That parent would make the equipment serve each other in a loop* (409
`equipment_cycle`). *Delete* in the equipment panel is disabled, or answers
*RV still has 16 points attached and 10 pieces of equipment under it. Detach
or move them first.* (409 `equipment_in_use`).

**Cause.** `(site_id, name)` is unique on `bas_equipment` - two buildings may
each have an `RTU-1`, one building may not. The type must be in
`bas_equipment_types`, which is seeded and not editable from the UI. A parent
must be on the same building and must not be a descendant. Both foreign keys
from points and child equipment are RESTRICT, and the service refuses before
the database does so the message carries the counts instead of a constraint
name.

**Fix.** Rename, pick a type from the list, choose a parent on this building,
or detach the points (bulk form: select them, *Detach from equipment*) and
reparent the children (*Edit* on each, *Under*) before deleting. Deleting is
never a cascade: a cascade here would silently detach points from the
equipment that makes their setpoint pairings work. Every create, edit and
delete is an audit row (`bas.equipment_created`, `bas.equipment_updated` with
every changed field's previous value, `bas.equipment_deleted`); the update
sentence calls out a reparent ahead of a rename, because reparenting changes
which setpoints the equipment's points pair with and a rename changes nothing
the views read.

---

## Collection Health shows one line of checks where two cards used to be

**Symptom.** Under the four tiles there is a single muted line — *Checks:
station counts match · no vanished points* — and neither the *Station count
against ours* card nor the *No longer reported by the station* card is on the
screen.

**Cause.** Both checks passed. Since 2026-09-30 the two always-rendered cards
collapse into that one line when they pass: quiet when fine, loud when
broken. The checks still run on every render — `evaluateChecks` in
`app/(modules)/bas/collection-health.tsx` is the only place either verdict is
decided, and the line and the cards are two renderings of the same result.
The line exists for the reason the cards were always rendered: a card that
appears only when something is wrong cannot be told apart from a check that
stopped running. The line is that proof at one-tenth the height.

**What "passed" means, and it is stricter than "green".** The completeness
check passes when every active point is `complete`; one `backfilling` or
`unknown` point fails it, exactly as it used to turn the card amber. The
vanished check passes when the count is zero **and** no vanished point sits
outside the current filter — a filtered zero over two vanished points
elsewhere fails it, and the full card comes back naming them (the B7.6 rule).

**When one fails.** Its full card comes back, in its tone, **above the hero
tile**, with the wording it always had; the line keeps only the check that
passed. When both fail there is no line at all.

**Fix.** Nothing — this is the healthy state. If the line is missing *and* no
card is showing, the screen is broken and `tests/bas-quiet-ui.test.tsx`, which
drives every state, will say where.

---

## The BAS module opens on Projects, and Collection Health is at `/bas/health`

**Symptom.** Opening Building Automation from the sidebar, or a bookmark to
`/bas`, shows a grid of project cards rather than the tiles and tables. The
tab bar reads *Projects · Point Explorer · Analyze · Collection Health ·
Settings*. (Reports joined it on 2026-11-10; and since 2026-12-07 the last
two are offered to module admins only - *A user says Collection Health is
missing*, below.)

**Cause.** Since 2026-09-30 the module opens on **Projects**: one card
per row of `bas_projects`, never hardcoded, about three across. Collection
Health moved to `/bas/health` and is otherwise unchanged. That is the one deep
link that changed; Point Explorer, Analyze and Settings kept theirs. The Home
card and Home's *new data gaps* line link straight to `/bas/health`, because
their words are Collection Health's.

**The tab is called *Projects* on screen and `dashboard` in code.** The
component is `app/(modules)/bas/dashboard.tsx`, the route is
`/api/modules/bas/dashboard`, the service function is `getDashboard` and the
payload type is `BasDashboard`. It shipped as *Dashboard* and was renamed on
screen the same day without renaming the files, because that churns every
import for no user benefit. There is no `projects.tsx`; stop looking.

**Fix.** Nothing to fix. Update any bookmark or ticket that says `/bas` and
means Collection Health.

### What a card says, and where its numbers come from

Top to bottom: the project's name; its health line in the Home tile's exact
words - *No points at risk*, or *N points at risk* in a maroon mark; the age
of the project's newest reading; and *N buildings · N JACEs*.

That is a module admin's card. Since 2026-12-07 any other BAS user's card is
the name, the newest reading's age and the counts, with no health line: the
server sends them a narrower answer. *A user says Collection Health is
missing*, below, has the whole of it.

**The at-risk number is Collection Health's, filtered to that project.** The
service (`getDashboard` in `lib/modules/bas/service.ts`) counts the six
`roll_risk` states per project over `bas_v_collection_health` on `is_active`
alone and sums them with `atRiskCount` over `AT_RISK_ROLL_RISKS` - the one
predicate. Hidden points are in it, as everywhere. If a card and Collection
Health filtered to the same project ever disagree, the predicate has grown a
second definition and `tests/bas-at-risk-predicate.test.ts` should already be
failing; that file holds the card to the filtered screen and was mutated
twice on 2026-09-30 to prove it can tell (the mutation record is at the
bottom of the file).

**The newest-reading age** is the *Since newest reading* query scoped to the
project, worded by `basFigure` - the same function as the Home tile, so the
same clock-offset caveat applies (*A BAS station's clock is wrong*).

**The counts** are correlated subqueries with no reference to points or
readings, and the payload carries `projectsInDatabase`, a joinless `count(*)`
of the same projects. If the number of cards ever disagrees with it the screen
says so in red above the cards - *N projects are in the database but not shown
here* - the same guard the Points list carries.

### The cards are coloured, and what the colour means

Nothing. Each card is filled in one of six brand colours — cyan, orange,
teal, pink, purple, gold — by the project's place in **creation order**, so
a project keeps its colour on every visit and a new one takes the next
colour without recolouring the rest (`projectFills` in
`app/(modules)/bas/project-colours.ts`; the palette is
`DECORATIVE_CARD_FILLS` in `lib/module-accent.ts`, token references only).
Red and maroon are deliberately not in it: red reads as an alarm and maroon
is the mark. A seventh project shares the first's colour.

The state is in the words. *No points at risk* is plain; *N points at risk*
sits in a maroon box with a white edge (`.card--filled .card-mark` in
`app/globals.css`). The edge exists because maroon against these fills
measures under 2:1 — on purple, 1.03 — so the box would otherwise vanish
into the card. A colour-blind reader tells the two apart by the box and the
wording, not by hue. If two cards ever swap colours after a project is
deleted, that is the creation-order rule doing what it says, not a fault.

### A card shows counts and no health line

**Symptom.** A card reads, say, *1 building · 1 JACE* and nothing about
points at risk or a newest reading.

**Cause.** The project has no active point: no JACE yet, or a JACE that has
not been discovered. *No points at risk* over zero points would be a verdict
about nothing, so the line is absent rather than invented. It appears the
moment one active point exists; with no readings yet it reads *No readings
yet*, never a healthy zero.

### A card is not clickable

**Symptom.** One card has no hover lift and does not open Point Explorer.

**Cause.** The project has no buildings. Point Explorer's Project dropdown
offers only projects that have one - there is nothing to narrow to otherwise
- and answers `?project=` for such a project with a 404. A card that led to
that would be worse than one that leads nowhere. Add a building under
Settings and the card links.

### Clicking a card lands on Point Explorer with nothing drawn

**Symptom.** Point Explorer opens with the Project dropdown set, the
Building, JACE and Equipment lists narrowed to it, the Point list open and
reading *Choose a point*, and a box saying *Choose a point · N points in
<project>* where the chart would be.

**Cause.** By design. The card's href is `/bas/points?project=<id>&point=none`
(`dashboardCardHref` in `app/(modules)/bas/filters.ts`). An absent `point`
has always meant "the first point the picker offers", and a card must not
arrive drawing whichever point sorts first as if the person had asked for it.
`point=none` (`NO_POINT` in `lib/modules/bas/constants.ts`) is the one value
that says "nothing loaded"; the route turns it into `selectPoint: false` and
the service returns the lists and runs no point query. Choosing a point
replaces it; changing a level above clears it (`CASCADE_CLEARS`) and the first
point loads as before. The URL is a real link - the back button returns to the
Projects tab and a middle-click opens a tab.

---

## A user says Collection Health is missing

**Symptom.** Any of these, from a person who has Building Automation access:

- there is no *Collection Health* tab; their bar reads *Projects · Point
  Explorer · Analyze · Reports*, and no *Settings* either;
- a bookmark, or a link somebody sent, to `/bas/health` shows the platform's
  *not found* page;
- their Projects cards show the project's name, *newest reading N ago* and
  the building and JACE counts, and no *No points at risk* / *N points at
  risk of data loss* line, while a colleague's cards have one;
- on Point Explorer an empty chart ends *…or ask a Building Automation module
  admin* where a colleague reads *…or check Collection Health*;
- on Home their *Building Automation* card reads an age - *5 min* over *since
  the newest reading* - where a colleague's reads *No points at risk* or *N
  points at risk of data loss* in a maroon box, and they have no *N new data
  gaps recorded in Building Automation* line under *Since you were last
  here*.

**Cause.** Not a fault. Since 2026-12-07 Collection Health is for **Building
Automation module admins only**. It is an operator's screen - collector runs,
roll horizons, vanished points - and the people who can act on it are the
module admins. The check is the one that gates the Settings tab: the
`is_module_admin` flag on the person's Building Automation grant. Nothing
else decides it. A platform admin without that flag is a non-admin here, and
there is no way to give somebody Collection Health without Settings.

Three things enforce it, and only the first is cosmetic:

| | Where | A non-admin gets |
|---|---|---|
| The tab | `adminOnly` on the entry in `app/(modules)/bas/tabs.ts` | no tab, and no `/bas/health` in the page source |
| The page | `requireModuleAdmin` in `app/(modules)/bas/health/page.tsx` | the same 404 as on `/bas/settings` |
| The data | `withBasSettings` on `/api/modules/bas/collection-health` | 404, before the query string is read |

Two other screens showed the same findings and follow the same flag, each
decided on the server so that nothing is sent and then hidden: the Projects
cards (`narrowDashboard`, chosen in `app/api/modules/bas/dashboard/route.ts`)
and Home (`getHomeData` in `lib/home/service.ts`).

**Fix, if the person should have it.** *Admin → Employees*, expand the
person's row, and under *Building Automation* turn on **Module admin:
Settings and Collection Health**. On the person's own page the same control
is the checkbox *Module admin for Building Automation: Settings and
Collection Health*. It takes effect on their next page load; there is nothing
to restart and they do not need to sign out. It is audited like any other
grant change (`grant.admin_added`), and it gives them the Settings tab too -
there is no way to give one without the other.

The switch was labelled *Can change settings* until 2026-12-07 and still is
for every other module; only Building Automation's wording changed, because
only there does the flag open more than a settings screen
(`MODULE_ADMIN_OPENS` in `lib/module-settings.ts`).

To see who has it today:

```sql
SELECT e.email, g.is_module_admin
  FROM module_grants g
  JOIN employees e ON e.id = g.employee_id
 WHERE g.module_key = 'bas'
 ORDER BY g.is_module_admin DESC, e.email;
```

**Fix, if the person only wants to know whether the data is current.** They
can still tell, and this is what to point them at:

| Question | Where a non-admin reads it |
|---|---|
| Is this project's data arriving? | The Projects card: *newest reading N ago*. A collector that has stopped shows as an age that keeps growing - *newest reading 13.0 days ago* - on every card |
| Is anything arriving at all? | Home → the *Building Automation* card: the age of the newest reading across their buildings, as the card's big figure - *5 min*, or *13.0 days* when collection has stopped. *No readings yet* means the database holds none |
| Is this point reporting? | Point Explorer → the *Data health* tile: how often it reports, the share of the period missing, the station's history |
| Where are the holes in this trend? | Point Explorer: the line breaks at each one, the breaks are listed under the chart, the gaps are marked on it |
| What did we fail to collect? | Point Explorer → the *Known data gaps* card |

What they are no longer shown anywhere on the platform: the count of points
at risk of data loss, the count whose history size is unknown, collector
runs, newly recorded gaps as a count, and the three checks. A report's *Data Health* section is unchanged and still
says what it says to whoever can read the report.

**"The admin's card says 2 points at risk and mine says nothing."** By
design, and the two are not disagreeing: the server sends a non-admin a
narrower answer (`narrowDashboard` in `lib/modules/bas/service.ts`, chosen in
`app/api/modules/bas/dashboard/route.ts`), with no at-risk figure in it at
all. The page does not hide a figure it was sent. A non-admin's card never
says *No points at risk* either - a card that showed the calm line and
dropped only the alarm would read as "fine" exactly when it is not.

**If a module admin is refused.** Check the grant row with the query above;
the flag is read from the database on every request, so a stale session is
not the cause. Then check the module row: a module whose `modules.status` is
`hidden` answers everybody 404, admins included.

**Home, for the same two kinds of reader (decided 2026-12-07).** Home is
outside the Building Automation module and showed two of Collection Health's
findings to every BAS user. Both now follow the flag, in
`lib/home/service.ts`:

| On Home | A module admin | Anyone else with Building Automation |
|---|---|---|
| The *Building Automation* card | *No points at risk*, or *N points at risk of data loss* in a maroon box, over *newest reading N ago* - as before | The newest reading's age as the figure (*5 min*) over *since the newest reading*. Nothing about risk, in either direction |
| *N new data gaps recorded in Building Automation*, under *Since you were last here* | Shown, linked to `/bas/health` - as before | Not built for them: not on the page and not in the data, so there is no link to a page they cannot open |

The card opens Point Explorer for both. **"My Home card shows a time and my
colleague's shows points at risk"** is this, and the two are not disagreeing.
**"The gaps line disappeared from my Home"** is this too if the person is not
a module admin; the gaps for a point are on Point Explorer's *Known data
gaps* card. If a module admin's Home shows the age-only card, check the
grant row with the query above - Home reads the flag from the database on
every load.

`WHY-ITS-BUILT-THIS-WAY.md` § 105; `tests/bas-collection-health-admin-only.test.tsx`.

## The Home tile says "N points at risk" in a maroon box, and Collection Health should agree

**For Building Automation module admins only since 2026-12-07.** Anyone else
with the module sees the newest reading's age on this card and no at-risk
figure at all - *A user says Collection Health is missing* → *Home*. The rest
of this entry is about a module admin's card.

**Symptom.** The Building Automation card on Home reads *3 points at risk*
inside a maroon box, over a small line such as *newest reading 2 min ago*.
Before 2026-09-30 the big text was the headroom figure and the risk was the
small line underneath; that was inverted, and headroom is now only on
Collection Health.

**Cause.** The count is `totals.pointsAtRisk` from the same service call
Collection Health makes, decided by the one at-risk predicate
(`lib/modules/bas/types.ts`), so the card and the hero tile cannot disagree.
Since 2026-11-20 the words are *N points at risk of data loss* and a point
whose history size is unknown is **not** in it - it is the muted line beside
it (*A Projects card or Collection Health says "N points: history size
unknown"*); a horizon under four polls is (*Short history*). The maroon is a
mark *on* the identity-cyan fill, never a change to the fill; see *The red
Change Orders card looks like an alarm*. The small line is the age of the
newest reading, the same number as the *Since newest reading* tile; *No
readings yet* means the database holds none, and is never shown as an age of
zero.

**If the tile and Collection Health disagree**, one of them has grown a second
definition of at-risk. `tests/bas-at-risk-predicate.test.ts` and
`tests/bas-quiet-ui.test.tsx` between them pin both surfaces to the one list.

---

## A unit reads °F on screen and `fahrenheit` in the database

**Symptom.** A Point Explorer tile says *72.03 °F*, the chart axis is labelled
*°F*, the per-point table's Unit column says *%*, and `bas_points.unit` — and
an Analyze query's `WHERE unit = 'fahrenheit'` — still carry Niagara's names.

**Cause.** Display only. `lib/modules/bas/units.ts` is the one formatter: it
maps the stored name to a symbol (`fahrenheit` → °F, `percent` → %, `inches
of water` → inWC) for every place a value or an axis shows one — the tiles,
the axis label, the tooltip, the per-point table — and the Analyze context
tells the model the stored name *and* the symbol (`unit=fahrenheit (shown as
°F)`) so its SQL matches the column and its answer reads like the tiles. The
stored value is never changed, by this or by anything else.

**A unit it does not know** is shown exactly as stored, never guessed at; a
point with **no unit** shows a bare number, and the axis says *no unit
recorded* rather than going blank. To add a unit, add its spellings to the
list in `units.ts` and its symbol beside them — `tests/bas-unit-symbols.test.tsx`
fails if a name has no symbol.

---

## A BAS fixture leaves an org behind and the next test file blames a previous run

**Cost about fifteen minutes on 8 September 2026, and the error message points
at the wrong run.**

**Symptom.** `npm test` reports something like 138 failures across five files.
The first readable error is:

```
Error: The test database has 1 leftover bas_* rows. A previous run did not
clean up, and every count in this file would be wrong. Clear them before
re-running.
```

Truncating the `bas_*` tables makes it all pass, so it looks like a stale
database rather than a defect — and then it comes back on the next run.

**Cause.** `cleanup()` in `tests/bas-fixture.ts` deletes in dependency order.
`bas_projects.org_id` is `RESTRICT`, so once a fixture creates a project,
deleting the org first fails. The org survives, `expectBasTablesEmpty()` in the
*next* file trips, and its message talks about "a previous run" — which is true
but describes the previous *file*, not the previous invocation of `npm test`.
One ordering bug becomes 138 failures in files that have nothing wrong with
them.

This is the same trap the point-role deletions carry a comment about:
`setpoint_for` and `status_of` are `RESTRICT` self-references and have to be
deleted parent-last too.

**Fix.** Delete projects before the org. Already done — the ordering is
commented in `cleanup()`. If you add another `bas_` table that a fixture writes
and an org or a project points at, it goes in the same list, in the same order.

**Confirming a cleanup fix actually works** takes two consecutive runs of
`npm test` with **no** truncation in between. A single green run after a manual
truncate proves only that the truncate worked.

---

## `psql` does not substitute `:variables` inside a dollar-quoted block

**Cost twenty minutes on 24 August. The error names the wrong thing.**

**Symptom.** A setup script that takes a password as `-v pw=...` fails with:

```
psql:setup_readonly_role_platform.sql:70: ERROR:  syntax error at or near ":"
LINE 4: ...TE ROLE bas_readonly_platform WITH LOGIN PASSWORD %L', :pw);
```

**Cause.** The `CREATE ROLE` was inside `DO $$ ... $$`. psql performs variable
interpolation on its input *before* sending it to the server, but it deliberately
skips the interior of dollar-quoted strings — otherwise every PL/pgSQL body
containing a colon would be mangled. So `:pw` is sent to the server literally,
and the server has no idea what it means.

The error points at the colon, which reads like a quoting mistake in the SQL
rather than a psql feature working as designed.

**Fix.** Build the statement as text outside the block and run it with `\gexec`:

```sql
SELECT format('CREATE ROLE bas_readonly_platform WITH LOGIN PASSWORD %L', :'pw')
 WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bas_readonly_platform')
UNION ALL
SELECT format('ALTER ROLE bas_readonly_platform WITH LOGIN PASSWORD %L', :'pw')
 WHERE EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bas_readonly_platform');
\gexec
```

`:'pw'` — with the inner quotes — asks psql to quote the value as a SQL literal,
which is also what escapes a password containing a quote. The `UNION ALL` makes
the script re-runnable and turns it into the password-rotation path as well.

---

## Retargeting a reader: the checks that pass without checking

**The pattern that keeps recurring in this project, seen twice more on 24 August
while moving Grafana and the MCP server onto the platform database.**

When SQL is retargeted from `bas.reading` to `bas_readings`, the *tests* usually
contain the old names too — and a test against a table that no longer exists does
not necessarily fail. It can pass for the wrong reason.

`C:\dev\bas-mcp\test_tools.py` had three distinct behaviours in one file:

| Check | Against the stale name |
|---|---|
| `run_sql("DELETE FROM bas.reading")` is refused | **Passes vacuously.** The validator rejects it on the string before the database ever sees it, so it would pass against any nonsense table |
| `"bas.reading" in describe_schema()` | Fails — loudly and correctly |
| The role-level write test, `DELETE FROM bas.reading WHERE false` | Fails, but **for the wrong reason**: it expects `InsufficientPrivilege` and gets `UndefinedTable`, so the message sends you to the permissions system when the problem is the table name |

Only the first is dangerous, and it is the one that looks fine. **Retarget the
test file in the same pass as the code, and read the assertions rather than the
pass count.**

The same class of thing in `server.py`: `describe_schema` built its headings as
`f"## bas.{current}"`, where `current` comes from `bas_v_data_dictionary`. On the
platform that column already carries the prefix, so the output read
`## bas.bas_v_reading` — a relation that does not exist, handed to a language
model as documentation. Nothing errors; the model just writes SQL against a name
it was told about.

---

## A Grafana panel disagrees with the chart beside it

**Fixed 24 August 2026 in `bas-collection-health.json`, panel 8.**

**Symptom.** Set the dashboard range to 24 hours. *Records written per collector
run* shows 12 bars. *Recent collector runs*, directly beside it, lists 30 runs
going back a week.

**Cause.** Panel 8's query had no `$__timeFilter`, so the dashboard's time range
did not reach it. Only its `LIMIT 30` bounded the output.

**Fix**, one clause:

```sql
WHERE $__timeFilter(ir.started_at) AND (st.site_id IN ($site) OR st.site_id IS NULL)
```

Measured before and after:

| Range | Panel 7 (chart) | Panel 8, before | Panel 8, after |
|---|---|---|---|
| 24 hours | 12 | 30 | **12** |
| 7 days | 74 | 30 | 30 *(its own LIMIT)* |

The platform's own Collection Health screen already windowed both, so this brings
Grafana into line with it rather than the other way round. `npm run bas:oracle`
compares the two and has a comment explaining why it applies the window to its
copy of panel 8.

---

## Editing a dashboard JSON is not the same as the query running

**Both dashboards were rewritten and then every query was executed.** Do the
second part. 19 queries across two files, and a rewrite that produces valid JSON
and invalid SQL looks identical in a diff.

The Grafana macros have to be expanded first, the way Grafana expands them:

| Macro | Expands to |
|---|---|
| `$__timeFilter(col)` | `col BETWEEN <from> AND <to>` |
| `$site` | a **comma-separated list of ids**, because the variable is `multi` with `includeAll` — never the literal string `All` |
| `$point` | a single `point_id` |

Run them **as `bas_readonly_platform`**, not as a superuser. That is the account
Grafana uses, and it is the one that will hit a missing grant.

`README.md` in `bas-grafana` also carries five hand-written fallback queries for
rebuilding a panel by hand. Those were retargeted and executed too — documentation
someone will paste is code.

---

## The Building Automation tabs are routes, not state

`/bas` is Collection Health. `/bas/points` is Point Explorer. Each is a real
route, so each bookmarks, survives a refresh, and opens in a new tab from a
middle-click. Adding B5's *Ask* is one entry in
`app/(modules)/bas/tabs.ts` plus `app/(modules)/bas/ask/page.tsx`.

**Every tab guards itself.** A tab bar is navigation, not authorization.
`/bas/points` calls `requireModuleAccess` in its own `page.tsx`, and the API
route it fetches repeats the check independently. Reaching a URL directly is the
case that matters and the tab bar is not involved in it.

### Why the chrome is not a Next.js layout

**Do not move `BasShell` into `app/(modules)/bas/layout.tsx`.** It looks like the
obvious refactor and it opens a hole.

A layout renders *around* a page that calls `notFound()`. So an employee without
the grant would get the "Building Automation" heading and the tab bar wrapped
around a 404 body — which confirms the module exists to exactly the person who
must not learn that. `docs/04-auth-and-permissions.md` is why the guard answers
404 rather than 403 in the first place; a layout would undo that at the
presentation layer.

Rendering the chrome from inside each guarded page means the guard throws before
any of it exists. `tests/bas-module.test.ts`, *every tab is guarded on its own
route*, asserts the digest for both tabs, unauthenticated and ungranted, and with
the module row hidden.

**The sidebar keeps exactly one entry.** `components/sidebar.tsx` renders from
the `modules` table and knows nothing about tabs. One module, one row, one
sidebar item — however many tabs it grows.

---

## The filters live in the URL, and that is what makes them trustworthy

`site`, `days` and `point` are query parameters, not React state. Three things
follow, and none of them are free any other way:

- **They survive a tab switch.** `tabHref` carries the whole query string, so
  selecting a building on Collection Health and moving to Point Explorer keeps
  it. A filter that silently resets is worse than no filter at all: a filtered
  zero and a real zero look identical, and the reader has no way to tell which
  one they are looking at.
- **They are bookmarkable.** `/bas/points?site=5&days=1&point=41` is a URL that
  goes in a ticket.
- **They survive a refresh**, because there is nothing to survive — the URL is
  the state.

Two conventions worth knowing before editing `filters.ts`:

| Rule | Why |
|---|---|
| `null` deletes the parameter | `/bas` beats `/bas?site=&days=&point=` |
| The default window is dropped | A URL should carry choices, not restate defaults |
| `__all__` never leaves the browser | It is a `<select>` sentinel. Absent already means all buildings to the server |

Filter changes use `router.replace`, so changing a filter twenty times does not
put twenty entries in the back button. Tab links are ordinary `<Link>`s, so
moving between tabs *is* in the history.

**The filtering itself still happens in SQL.** These helpers only read and
rewrite the query string; `siteFilter` in `lib/modules/bas/service.ts` is what
excludes rows. Nothing is fetched and then hidden.

---

## The trend chart must break across gaps, not draw through them

**The single thing most likely to be got wrong on this screen, and the one that
turns missing data into a confident lie.**

A line drawn straight across a hole asserts readings that were never taken. This
is not hypothetical here. On 21–22 August 2026 the station overwrote **22.7
hours** of every point on the site before the collector came back, and a straight
segment across that hole renders as a steady temperature — the most confident
possible drawing of data that no longer exists anywhere.

**Note the two different numbers.** The *collector* was silent for **64.3 hours**
(21 Aug 16:05 → 24 Aug 08:20). The hole in the *readings* is **22.7 hours**
(21 Aug 16:05 → 22 Aug 14:45), because when the collector came back it backfilled
everything the station still held — the station keeps 41.7 hours, so it recovered
the rest. 64.3 − 41.7 = 22.6, which is what `bas_data_gaps` records. The chart
shows the 22.7-hour hole because that is the hole in the data being plotted.

### How the break is made

Three mechanisms, because one is not enough to be noticed:

1. **`buildTrend` in the service inserts an explicit null sample** between any
   two readings further apart than the threshold, and Recharts is told
   `connectNulls={false}`. This is what actually stops the line. `connectNulls`
   already defaults to false — it is written out anyway, because a future edit
   that flipped it would silently draw through 22.7 hours of destroyed data.
2. **A shaded band** over every gap. A break on its own reads as a rendering
   artifact; a labelled band does not.
3. **A list under the chart**, naming each gap's start, end and duration in
   words.

### The threshold

**Since 2026-11-20: twice the point's expected interval, or four hours when it
has none** (`lib/modules/bas/interval.ts`). The expected interval is the one
entered from Workbench, else the median gap measured over the range, else the
scheduler's stored measurement; a change-of-value trend has none. See *Point
Explorer says "Reports about every 30 min (measured)"* below.

It used to be `max(3 × collection_interval_s, 15 minutes)`, and the floor was
the problem: a point reporting every 30 minutes with no interval entered broke
at every reading. At the lab station's 300 s interval the line now breaks past
10 minutes; measured cadence there is a 300 s median against a 357 s mean, so
ordinary late polls still do not fragment the line.

### Verifying it, which means against the real gap

Do not assume Recharts' default. Run it:

```bash
npm run bas:oracle -- --point 41 --days 7
```

and check `trendGaps` is non-empty for a 7-day window on any point at Spring
Grove Lab. Every active point there shows exactly one gap of 22.7 hours. A
1-day window shows none, which is also correct — the hole is outside it.

`tests/bas-point-explorer.test.ts` drives `buildTrend` directly with synthetic
series, and then writes a reading 30 hours old into the fixture and asserts the
gap appears end to end through the database. `tests/bas-interval.test.ts` holds
the expected interval and the break rule to real readings (`points_RoomT`
measures 300 s; `OpState` is change-of-value), and
`tests/bas-point-page-service.test.ts` to a CEI-shaped station.

---

## Point Explorer says "Reports about every 30 min (measured)", and what counts as a break

**Symptom.** The Data health tile on Point Explorer reads *Reports about every
30 min (measured)*, *(from Workbench)*, *Logs on change — no fixed interval*,
or *Too few readings to measure an interval*. Under the chart: *12 breaks,
longest 3.2 h, 4% of the period missing*, the five longest, and *Show all*.

**Cause.** Since 2026-11-20 the page judges a point against how often it is
**expected** to report (`lib/modules/bas/interval.ts`), in this order:

1. `collection_interval_s`, entered from Workbench — *(from Workbench)*;
2. the spacing of the readings in the range on screen, when it is even — the
   median gap, at least 10 gaps with four in five within a tenth of it (the
   collector's own `spacing_kind` rule) — *(measured)*;
3. the scheduler's stored measurement, `bas_points.measured_interval_s`, when
   the range holds too few gaps — *(measured)*;
4. none: the gaps are uneven (a change-of-value trend) or there are none.

A **break** is a gap longer than twice that interval. The pink bands, the line
breaks and the list are all the same breaks; a break still open at the end of
the range says *now (nothing since)*. The percentage is of the part of the
range the point existed in, and what counts as missing in a break is the gap
less one interval: the half hour after the last reading of a 30-minute trend
would have passed without a reading anyway.

**A point with no expected interval is "Not judged" (2026-12-04).** It logs on
change, or has too few readings to measure. The page still breaks the drawn
line across a silence of more than **four hours** and lists those as *quiet
spells*, but it no longer calls them missing - the value may simply not have
changed - and the tile reads **Not judged** where it used to read a
percentage or *None missing*. Only what the collector recorded as lost
(`bas_data_gaps`) is counted for such a point. This is the same rule the
health reports and the trend summary use: *How trend coverage is decided*,
next.

**Why this changed.** CEI_JCI_N2's 334 histories report every 30 minutes and
nobody had entered an interval, so the old rule (three entered intervals, a
15-minute floor) made every reading a break: about 280 lines a week per point.

**If the expectation is wrong.** An interval entered from Workbench wins —
check `collection_interval_s` on the point (Settings → Points shows the
point; the value itself is set in the database, as before) — with one
exception since 2026-12-04, which the reports have had since 10 November: a
point with **more readings than its interval allows** (half as many again),
unevenly spaced, is read as *Logs on change* whatever is entered for it. The
office's damper and static points declare 15 minutes and log on change; read
as a 15-minute trend, every quiet spell was a break. A point the page
calls *Logs on change* but that is an interval trend has uneven readings in
this range: look for outages and late polls in the readings table; with more
regular data it is measured again. Nothing here ever writes
`collection_interval_s`.

---

## How trend coverage is decided — one rule for the reports, Point Explorer and the trend summary

**What it is.** "Is this stretch a hole, and how much of the period does the
point cover" is answered in one file, `lib/modules/bas/coverage.ts`
(2026-12-04), and the health reports, Point Explorer's Data health tile and
the *Explain this trend* card all read it. In a few lines:

1. **The expected interval** is the list above: entered in Workbench, else
   measured from the readings in the period when they are evenly spaced,
   else the scheduler's stored measurement, else none.
2. **A point with an interval.** A silence longer than twice the interval is
   a **break**. In a break the last reading speaks for one more interval;
   from there to the next reading nothing is known. That stretch is a
   **hole**. Coverage is the share of the period outside holes.
3. **A point with no interval** (it logs on change, or has too few readings
   to measure). Silence alone is **not** a hole: the value may simply not
   have changed, so the last reading holds until the next. A stretch the
   collector **recorded** as lost (`bas_data_gaps`) is a hole. Nothing can
   say whether the rest is complete, so its coverage is **not judged** -
   never 100%, and never counted as "reporting".
4. **No value is carried across a hole,** in any question. Time inside a hole
   is left out of every average and every "hours above" figure, and the
   question says how much of the period it could judge.
5. **Before a point's first reading** nothing is known and nothing is a hole.
   That time counts against the report's 80% rule (which is of the period)
   and not against Data Health or the page's "missing".

**Why it exists.** Until 2026-12-04 each of the three had its own rule. The
reports read only the interval somebody had entered or the scheduler had
stored, so a point with neither - every point on a newly added station - was
taken to log on change: its last value was carried across a five-day hole and
it was reported as 100% covered, with Data Health reading *Good*. The page
measured the same point as a 30-minute trend with a hole. On the test
building made for this (`tests/bas-reports-coverage-fixture.ts`) the old
engine raised two **Action Needed** findings that were nothing but one
reading carried across a missing day: a zone "out of range 20% of occupied
hours, 6 °F over", and a fan "on for 26 h while unoccupied".

**What a report shows now.**

| On the report | It means |
|---|---|
| Data Health row **Stopped trending** / **No readings** on a point nobody entered an interval for | The interval was measured from the point's own readings, so a stop is seen. Before, such a point could not be offline or stale |
| Data Health row **Gaps in trend** - *trend data for 71% of the period; the longest hole 2.0 days* | The point has holes that leave it under 80% of the time since its first reading, and it is reporting again by the end of the period. It is **not** dropped from the equipment questions the way a dead sensor is; the 80% rule decides that, and says *(coverage 71%)* |
| **Collection gap on *station*** above the table, the points as rows | Three or more points on one station whose longest hole began within fifteen minutes of each other: one outage, one finding. The causes to check are the incident's - the trunk, the histories, the collector |
| *Trend coverage was not judged for N points that log on change…* under Data Health and in the Point Inventory | Those points have no logging interval, so a quiet spell cannot be told from missing data. They are still read by the questions - their value holds - but nothing claims they were complete |
| Data Health **Not Monitored** - *Trend coverage could not be judged for any point* | Not one point in scope has an interval, and nothing else was found. *Good* would be a claim nobody could check. It does not change the building status. Usually a station in its first hours, or a database with very few readings |
| Under a question: *Trend data covered 86% of the period for VAV-3. Time with no trend data is left out of the figures here, not filled in.* | The share of the period in which every point the question read on that unit had a known value. The percentages in the finding are of the time that was judged |
| *(coverage at most 60%)* beside a missing requirement | The point logs on change and the collector recorded 40% of the period as lost: a ceiling, not a measurement |

**A finding vanished, or a status went from Action Needed to Watch, on the
first run after 2026-12-04.** Expected where the old finding rested on a
value held across a hole. Compare the two runs' evidence: the old one will
show hours that the trend, on Point Explorer over the same dates, has no
readings for. Nothing in a stored report changes; a finished run renders
from its own document.

**A report now reads Watch under Data Health where it read Good.** It has a
*Gaps in trend* row, a *Collection gap*, or a stop on a point that used to be
invisible to those checks. That is the change, and each row says what it saw.

**What did not change.** No threshold in `analysis/thresholds.ts`, the 80%
floor, the stale rule (six intervals or two hours), the flat and range
tables, and how a finding's fingerprint is made. One number did change, and
it is this rule's own: a reading used to hold for three intervals (fifteen
minutes at least) before a value was unknown; it now holds across any gap
up to two intervals and for one interval into a longer one - the page's
break threshold, which is what makes the two agree. A two-day hole in a
15-minute trend reads 71% covered where it read 72%.

**Held by.** `tests/bas-coverage.test.ts` (the rule, and the page's
arithmetic against the engine's over two hundred series),
`tests/bas-reports-coverage.test.ts` (a report on the fixture building,
with what `main` said about it kept beside each assertion), and fifteen
mutations of the rule each failing a named test.
`WHY-ITS-BUILT-THIS-WAY.md` § 103.

---

## The scheduler's interval step: `bas_points.measured_interval_s`

**What it is.** The last step of the BAS Reports scheduler job (every 15
minutes, after the reports and the assignment pass) measures the last seven
days of every collected point and stores the median gap on
`bas_points.measured_interval_s` — NULL for an uneven (change-of-value)
spacing, unchanged when the week holds fewer than ten gaps. Collection Health,
the roll horizon in `bas_v_collection_health`, the reports and the collector's
roll guard read it where no interval is entered. Its log line:

```
[bas-reports-scheduler] intervals: 412 point(s) measured, 3 stored value(s) changed, 0 cleared as change-of-value
```

**Symptom: the execution reads Failed with `the interval step failed`.** The
line before it names the database error. The reports and the assignment above
it have already committed. Nothing else depends on the step finishing: the
page measures over its own range and falls back to the stored value only for
a thin range. Fix the error and the next pass catches up.

**To run it by hand**, the scheduler is the one command:
`npm run bas:reports:scheduler` with `DATABASE_URL` set. There is no separate
trigger.

---

## A Projects card or Collection Health says "N points: history size unknown"

**Symptom.** Under the at-risk figure, in muted text: *334 points: history size
unknown*. For a module admin it is a link to **Settings → Points**, filtered.

**Cause.** These points' roll horizon cannot be worked out: no full buffer has
been seen, no interval is entered or measured to multiply a capacity by, and
the station reports no record count (`roll_risk = 'roll_horizon_unknown'`).
**It is not counted as at risk of data loss** (since 2026-11-20) and it is
never green either — it is its own line. Before, it was in the at-risk figure,
which is how CEI read *334 points at risk* with nothing at risk.

**What to do.** The link opens every station that has such points with its
Points list filtered to them (*History size unknown* in the filter row). For
each: an interval trend gets measured by the scheduler within a pass or two
once it has ten readings in a week; a change-of-value trend becomes measured
once the station reports a record count for it; entering the history's
capacity and interval from Workbench settles it outright.

---

## A history reads "assumed" or "measured", or a point reads "Short history" in red

**Symptom.** The Data health tile says *Station keeps about 10.4 days of
history (assumed 500 records × measured 30 min)*; Collection Health's horizon
column reads *≈ 10.4 days* over *assumed 500 records × measured 30 min*, or
*Not full yet · 320 of 500 (assumed)*, or *shortest seen · full by an assumed
capacity*. A point reads **Short history** in red and is in the at-risk figure.

**Cause.** Where nobody has entered a capacity, every horizon is judged
against the station's **assumed history capacity** — 500, Niagara's standard,
which fits nearly every point — and where nobody has entered an interval,
against the measured one. Every number judged that way says so. A horizon
shorter than **four collector polls** (an hour at the 15-minute poll; the
collector's `ROLL_SAFETY_FACTOR`) is `short_horizon`: one missed run and
records are overwritten, so it is red and it is in *at risk of data loss*.

**What to do.**

- *The assumed capacity is wrong for a station*: **Settings → the station's
  row → Assumed history capacity → Change**. Module admins only, audited as
  `bas.station_updated` with the old and new value. Every point on the station
  without an entered capacity is re-judged at once.
- *One point's capacity differs*: enter its real capacity on the point; an
  entered capacity always wins, so a 100-record history is judged at 100, not
  500.
- *Short history*: raise the history's capacity on the station, or lower the
  collector's poll interval. The collector logs the same verdict with the word
  *assumed* in it when either half was assumed, and **never refuses** a
  station for an assumed horizon (phb-bas) — only a configured one, as before.

**Deploy order.** The platform migration
`20261120120000_bas_assumed_capacity_and_measured_interval` before the
collector update that reads the two new columns; the collector refuses to run
on a schema without them.

---

## "Explain this trend" says not configured, withheld, over the ceiling, or six a minute

**What it is (2026-11-20; a diagnostic read since 2026-11-30).** The *Trend
summary* card between the tiles and the chart on Point Explorer. Collapsed
until pressed. It answers *what does this trend say about how the equipment
is running, should anyone be concerned, and what should they look at next* -
for controls engineers, technicians and site engineers - in this order:
code's own line on the data when it is poor or has gaps; an assessment
(*Normal*, *Worth a look*, *Concerning*, *Inconclusive*); a one-sentence
headline; what was seen and what it means; possible causes, each labelled
*Observed*, *Likely*, *Possible* or *Cannot tell*; what to check; what the
data cannot show; the numbers behind it (folded); and **Based on** - the
related points it read, each with *+ chart* to add it to the chart. A normal
point is its label and one sentence. Any module user can ask. Every call is a
row in `bas_trend_summaries` with its tokens and cost, summed on **Reports →
Usage** (and Settings → Usage) under *Trend summaries*. **Refresh** writes a
new one. With more than one line on the chart a summary already written stays
and says which line it describes; a new one needs one line.

**How it is built** (`lib/modules/bas/trend-summary/`): code computes a facts
packet (`facts.ts`) over the point and up to six **related points chosen by
rule** (`related.ts`, the `RELATED_ROLES` table: the setpoint partner and the
command/status partner from the role vocabulary, then relevant roles on the
same equipment, on the parent equipment - or, for a valve whose equipment has
no parent, the building's one plant supply temperature (*No serving unit is
recorded* below) - and outdoor air) for this period and the one before it.
The model is given only that packet and interprets it. Every
judgement threshold is the reports engine's, imported (comfort band, discharge
air band, static tolerance, airflow fraction, at-full and closed lines, the
short-cycling limit, the persistence rule, the 80% coverage floor). Occupied
against unoccupied is computed only when the building has occupied hours in
Settings. A point with no role is described, never diagnosed.

| The card says | Cause | Fix |
|---|---|---|
| *not configured* | `ANTHROPIC_API_KEY` (the BAS module's key, the Analyze tab's) is not set in the container | As for Analyze: *Secrets set by hand in Key Vault*. |
| *withheld: it used numbers that are not in the data (…)* | The model wrote, twice, a number that is not in the facts it was given. Never shown; both calls metered | Refresh once. If it keeps happening on one point, read the chart and the related points directly. |
| *withheld: it used points that are not in the data (…)* | A check named a point that is not the point, a related point, or one trended and not used | Refresh once. |
| *withheld: it used statements about a schedule this building does not have set* | The building has no rows in `bas_site_occupancy`, so nothing may be said about occupied or unoccupied hours, schedules, setback or weekends - and the model said it twice. Point names are exempt (the office's `Occupied` point) | If the building has a schedule, enter its hours (Settings → General → the building's row → *Occupied hours*); the occupied/unoccupied split is then computed. Otherwise Refresh. |
| *withheld: it used findings resting on a point not linked to this unit (…)* | Twice, the headline or a finding named a **building-wide plant** point or its equipment. Such a point is read only because no serving unit is recorded (*No serving unit is recorded* below). Nothing links it to this unit, so it may support a cause at *Likely* and no higher, and the headline and findings read as *Observed* | Refresh once. The lasting fix is the unit's parent: then the plant's point is read as the serving unit's, with no limit. |
| *Data quality is poor* first, then *Inconclusive* | Readings cover less than the reports' 80% of the period (an interval trend by the page's own missing share; a change-of-value trend by the collector's recorded gaps), or the value is stuck, or a reading is outside physical range. A gap is the collector receiving nothing, never the equipment stopping, and poor data is never called *Normal* | Collection Health and the breaks list under the chart; ask for a period with readings. |
| *Based on this point alone.* | The point has no role, or nothing on its equipment, its parent or the building carries a relevant role and is shown and collected | Settings → Points: give the point a role and equipment, and the related points theirs. |
| A point you expected under *Based on* is not there | It is hidden, not collected, has no role, is on other equipment, or the cap of six took it (it is then in the facts as trended and not used, and the summary may suggest plotting it) | Settings → Points; the rules are `RELATED_ROLES` in `related.ts`. |
| The summary says a role *is not trended* that is | That point is hidden, not collected, or not on the equipment (or its parent) with that role - the rules see only shown, collected points with a role | Settings → Points. |
| *No serving unit is recorded for …* | The equipment has no parent, so no serving unit's roles are looked for. **One exception, the plant fallback (2026-12-02):** for a cooling or heating valve, the chilled or hot water supply temperature is then looked for across the building, and read **only if the building has exactly one** shown, collected point with that role. *One:* it is read, shown on *Based on* as, at CEI, *Clg_Plant_Chws_Temp (chilled water supply temperature, building-wide on PLANT, not linked to AHU_7)*, with the line *The … read is the building's only one … It is not linked to …, so it can support a cause but not confirm one.* A cause resting on it is *Likely* at most - lowered by code if the model says *Observed*. *Two or more:* none is read, never the one with more readings, and the card says *The building has N … points and none is linked to …, so none was read.* *None:* nothing more on the card; the summary is told the role is not trended at this building. A hidden or uncollected point is not counted | Settings → Points → the equipment panel: set the parent (for an air handler, the plant). The parent's point is then read as the serving unit's, and the fallback and its limit no longer apply. |
| *+ chart* is missing beside a related point | It is already on the chart, or the chart has six lines | — |
| *could cost about $…, over the module's safety ceiling* | The estimate (two calls at most, each at the reply ceiling) is over the dollars of the Reports safety ceiling | Reports → Usage → Safety ceiling (module admins). |
| *Six summaries a minute is the limit* | Per person, in memory, like Analyze. A cached summary does not count | Wait the seconds it names. |
| *A text point has no trend to summarise* | The point's readings are strings | — |
| *The model service …* | Rate limited, unreachable, key rejected | As for Analyze. |

**The checks.** Every text field of a reply is checked before it is shown
(`violationsIn` in `narrator.ts`): numbers must appear in the facts (or the
same numbers rounded), a check's point must be one in the facts, with no
occupied hours set nothing may speak of a schedule, and the headline and
findings may not name a building-wide plant point or its equipment. A reply
that fails is sent back once naming what is wrong, then withheld. What passes
is normalised: *Normal* keeps its headline and nothing else, poor data cannot
be *Normal*, a point with no role gets no causes, a cause marked *observed*
that rests on a building-wide plant point (names it, its equipment, or the
water it reads) is lowered to *Likely*, and each list is capped.

**The cache.** A stored summary is served for the same point, range and newest
reading only when its **signature** matches - the prompt version
(`TREND_SUMMARY_VERSION`, 3 since 2026-12-02), the point's role, whether
occupied hours are set, the related points by id, and, where the plant
fallback ran, how many plant supply points the building holds
(`|plant:chw_supply_temp=2`). It rides in the row's `stats` JSON, beside the
facts as sent. A summary written before 2026-11-30 has no signature and is
never served. A new reading on a related point does not make the summary stale
(the point's own newest reading does); Refresh does.

**What one costs** (measured 2026-11-30 on fixtures, `claude-opus-5-5`, medium
effort): about $0.02 for a normal point and $0.035-0.045 when there are
findings, against $0.012-0.020 for the descriptive summary it replaced - about
twice. Low effort measured $0.022-0.028 with findings but missed a cause the
related points showed, so it is not used. `WHY-ITS-BUILT-THIS-WAY.md` § 98.

---

## Finding a point on a big JACE: the Equipment picker and the Point list

**What it is (2026-11-20).** The Point dropdown is gone; it listed every point
on the JACE in one column (334 on CEI_JCI_N2). After *JACE* there is an
**Equipment** multi-select - each equipment the listed points are on, with its
type and how many points, plus *Unclassified (no equipment)* - and under the
controls a **Point** card whose list shows the chosen equipment's points,
grouped by equipment, the role beside each name, narrowed by typing any part
of a name or a role (every word typed must match). Nothing chosen in
Equipment is every point. Choosing one point opens it and closes the list;
*Choose another point* opens it again. The equipment chosen and the search
are the picker's working state and are **not in the URL**; the lines on the
chart are. `app/(modules)/bas/point-picker.tsx`; the multi-select is the kit's
`MultiSelect` (`components/ui/MultiSelect.tsx`).

| Symptom | Cause | What to do |
|---|---|---|
| Everything is under *Unclassified (no equipment)* | No point on the JACE is on any equipment yet | Settings → Points: equipment from name prefixes, or the automatic assignment (*A point was given a role or equipment nobody chose*) |
| An equipment is missing from the Equipment list | Every point on it is hidden or not collected; the list is built from the shown points, so the count is what the list will show | Settings → Points, *Shown* |
| An equipment has no type after its name | `bas_equipment.equip_type` is empty | Settings → Points → the equipment panel |
| Two equipment have the same name with a building after each | JACE is *All* and two buildings each have one, e.g. AHU-1. Equipment is per building | Choose the JACE |
| A search finds nothing for an equipment name | The search reads point names and roles, not equipment names - choose the equipment in Equipment instead | — |

---

## A line asked for is not drawn on Point Explorer's chart

**What it is (2026-11-20).** The chart holds up to **six lines** - the point
the tiles describe and five more - from any building the viewer may see. Two
ways to get there, both writing the same URL: **Add point** on the trend
panel opens the whole picker (its own Project, Building, JACE, Equipment and
search) and adds one line; **Tick several** in the Point list puts a box on
every row, starts from the lines already drawn, and **Plot selected** draws
the ticked set, the first ticked being the one the tiles describe. Each line
is removed from the legend (×). The URL carries the set: `point=` is the
first line and `compare=` the others, comma-separated, in slot order
(`compare=44,,46` - an empty entry is a removed line, kept so the others keep
their colours). A link from before, `point=41` or `point=41&compare=44`, reads
as it always did. `lib/modules/bas/chart-lines.ts` is every rule below.

| The note says | Cause | What to do |
|---|---|---|
| *One of the lines asked for is not drawn: the point is hidden, no longer collected, or not in a building you can see.* | A shared link whose point has since been hidden or turned off, or one the viewer has no access to. The point is never named, so a point the viewer may not see reads exactly like one that does not exist | Remove it from the legend, or Settings → Points → *Shown* |
| *<name> is not drawn: the chart already has two axes (°F and %) and it reads …* | **Two axes, never three.** A line shares the left axis only with the first line's quantity - the same recorded unit, or the same two state words - and takes the right axis for a second quantity. A number with no unit shares with nothing, not even another unitless number | Remove a line of one of the two quantities, or plot the third on its own. Add point and Tick several grey such a point out with *Needs a third axis* before anyone asks |
| *One chart holds 6 lines; the rest of the link's points were left off.* | A hand-edited URL with more than five `compare` entries | — |
| *Averaged to one point per … With N lines on the chart, each is drawn reading by reading up to … readings* | **The draw budget is the chart's, shared.** The raw cap (10,000, `range.ts`) was measured for one line; six lines each held to it would put 60,000 points on one chart, where the measurement found a 2.7 s hang. Each line is raw up to 10,000 / lines and bucketed past it. The legend says *… averages* on any other line that was bucketed; only the first line draws its lowest-to-highest band | Fewer lines, or a shorter range, for every reading |
| The tiles, Data health, the breaks and the gaps table do not change when a line is added | By design. They describe the first line and say so (*The tiles are showing …*, *showing …* under the breaks, *Known data gaps for …*) | Remove the first line from the legend to make the next one the tiles' line |
| *Explain this trend* is greyed with several lines | A summary is written from one point's numbers. One already written stays, and says it describes the first line - so *+ chart* on its *Based on* line does not take it away | Plot one point for a new one |
| The line colours | Slot 0 is the module's cyan, slot 1 compare mode's purple, then pink, gold, teal and the neutral ink - the decorative inks, never red (an alarm) or maroon (the gap bands). No four brand inks clear the colour-blind separation floor beside cyan and purple, so every line past the second is **also dashed** in its own pattern. A colour follows its line: removing a line leaves its slot empty and nobody else changes colour. Removing the *first* line moves the next one into slot 0, and that one line becomes cyan | — |
| *The lines come from N JACEs, and each is stamped by its own station's clock* | Lines from different stations. Nothing corrects for a station's clock offset (*A BAS station's clock is wrong*); the PHBoffice JACE is about 22 minutes ahead, so its events sit that far right of another station's | Read across stations with that in mind |

**The cursor** reads every line at one instant, each in its own unit or state
words, and a line with no sample within its own break rule of the cursor reads
*no reading* - never a value from across a hole.

---

---

## Distinct values, not standard deviation

**Got wrong twice before it was got right. The reasoning is here so it is not got
wrong a third time.**

To judge whether a sensor is alive, count how many **distinct values** it
produced. Do not threshold its standard deviation.

A sigma threshold is **unit-dependent** — "below 0.5" means something different
in °F, °C, percent open and pascals — and it is **untunable across buildings**.
Worse, it points the wrong way: a stuck sensor has a *low* standard deviation and
so does a genuinely stable room, so the test cannot separate them. It missed a
sensor frozen at 64.5 with σ = 0.08.

Distinct-value count does not care about units. A sensor sampling the physical
world produces many values; a dead one repeats a handful.

Live figures from this database, over 24 hours:

| Point | Readings | Distinct | Verdict |
|---|---|---|---|
| `Temp1` | 286 | 254 | healthy |
| `Temp2` | 286 | 252 | healthy |
| `Temp3` | 286 | 253 | healthy |
| `points_RoomT` | 286 | 28 | healthy — coarser resolution, still alive |

Thresholds are Grafana's, from panel 5: **red below 4, amber 4–19, green from
20**. `points_RoomT` at 28 sits above green with room to spare, which is the
point — a coarse sensor is not a stuck one.

**Zero readings is `neutral`, not red.** No evidence is not bad evidence, and
colouring it red would be as wrong as colouring it green.

---

## A null reading is not a missing reading, and the tile is how they stay apart

`bas_readings` allows a row with **zero** populated value columns. That is a
record the station returned empty — a sensor fault — and it is different from
**no row at all**, which means we never collected. Analysis that merges the two
reports equipment shutdowns that never happened.

The *Readings / null records* tile shows both numbers for exactly this reason,
and the wording changes to say which situation it is in:

| State | What the tile says |
|---|---|
| 0 readings | "No rows at all in this window… it means nothing was collected" |
| 286 readings, 0 nulls | "Every row carries a value" |
| 286 readings, 3 nulls | "…the station logged an entry and had nothing to put in it. That is a sensor fault, not a missing row" |

Both of the first two report **0 nulls** and they mean opposite things. That is
the whole reason the tile carries two numbers rather than one.

In the trend series the two are also kept apart: a null-valued row is a sample
with `value: null` and `isBreak: false`; a synthetic break is `isBreak: true`.
The line cannot cross either, but only one of them has a record behind it — and
the oracle counts only the real ones, so a point with a gap does not report a
false difference against Grafana.

**There are currently zero null-valued rows in the database.** The tile is
therefore untested by live data, and is covered by a fixture test that writes
one.

---

## Units, and the axis that must not lie

`points_RoomT` is in fahrenheit. `Temp1`, `Temp2` and `Temp3` carry **no unit at
all** — `bas_points.unit` is NULL.

The Point Explorer plots **one point at a time**, matching Grafana's dashboard
where `$point` is `multi: false`. That is a correctness decision, not a scoping
one: two of these on one axis would put a temperature in °F and a bare number on
the same line with nothing on screen saying they are different quantities, which
is how 55 °F and 12.8 °C end up looking like the same reading.

A single-point chart cannot express that mistake, so it does not need to guard
against it.

**The axis still says which situation it is in.** `axisLabel(null)` renders
"no unit recorded" rather than leaving the axis bare, because a bare axis
reads as *no unit needed* and the truth is *unit unknown*. Those are different
claims. With a unit, the label is its symbol — °F, %, inWC — from
`lib/modules/bas/units.ts`, never the stored name.

### Several lines on one chart (built 2026-11-20)

It needed, and has:

- an axis per quantity, shared only by the same recorded unit or the same
  state words, and never more than two - a third is refused by name;
- a refusal, not a silent overlay, for a point with no unit: it shares an axis
  with nothing, because an unknown unit cannot be shown to match any other;
- the unit on every series in the legend and the cursor's readout.

*A line asked for is not drawn on Point Explorer's chart* has the symptoms.

---

## The trend chart's y-axis prints long decimals, or its labels are clipped

**Symptom.** Zoomed into a narrow stretch of the Point Explorer trend, the
y-axis reads `72.02734375` or `71.91999816894531`, cut off at the left edge
of the chart. At the default zoom it reads `72.0`, `74.0`, `76.0` and looks
fine.

**The number is right; the axis was wrong.** Niagara stores readings as
32-bit floats. 72.02734375 is exactly 72 + 7/256, and 71.91999816894531 is
how a float32 writes 71.92. `bas_readings.value_num` holds exactly what the
station sent, the API carries it through unchanged, and it must stay that
way — the distinct-values tile, the averages and anything that exports the
rows depend on the stored value being the sensor's. **Do not round in SQL, in
the service or in the route.**

**Cause.** Recharts picks round ticks when it derives the domain itself. A
zoom hands it an explicit domain, and on that path it appends the raw domain
endpoints as ticks and stops choosing round steps once the range is small. A
fixed 56px gutter then clipped the result.

**Fixed 2026-09-18.** The chart chooses its own ticks at every zoom level
(`valueAxis` in `app/(modules)/bas/value-axis.ts`) and gives Recharts the
list, the domain and a gutter width sized from the widest label. Labels carry
a fixed number of decimals by unit kind: temperature 1, percent 0, pressure 2,
anything else or no unit 2. The tooltip shows one more. The step is never
finer than the label's precision, so two ticks can never print the same
label. `tests/bas-chart-axis.test.tsx` renders the real chart in a DOM at a
0.09 °F zoom on real office readings and reads the labels back.

**If it comes back.** The `<YAxis>` in `point-explorer.tsx` must take
`ticks`, `domain` and `width` from `valueAxis`, with `interval={0}`. A range
in `domain` without `ticks` is the defect. Run the test file; it fails on the
labels.

**A new unit shows two decimals when it should not.** `unitKind` matches a
unit by its whole normalised name against the lists in `value-axis.ts`. Add
the name Niagara uses to the right list. Nothing else changes.

**The other charts.** Collection Health's run chart plots whole records per
run, not readings, with `allowDecimals={false}` and a domain Recharts derives
itself; it has never shown the defect and was left alone. Grafana reads the
same rows and formats its own axis; it is unaffected either way.

---

## A boolean point's chart is empty, or its axis reads On / Off

**Symptom (before 2026-10-06).** An enable, occupancy, fan-status or alarm
point - `Occupied`, `System_Enable` on the office JACE - showed an empty
trend under a y-axis reading `-0.01`, `0.00`, `0.01`, with `Latest —`,
`Average —`, and `Distinct values 0 · Reads as a stuck sensor` beside it.
The point was fine.

**Cause.** `bas_readings` has three value columns and the collector fills
one per row from the oBIX record type: `real`/`int` to `value_num`, `bool`
to `value_bool`, anything else to `value_str`. Every Point Explorer query
read `value_num`, so a boolean point arrived as rows with no value.

**Fixed 2026-10-06.** The service reads the column the point's declared
type names (`bas_points.data_type`, written by the collector at discovery)
and the chart draws a boolean point as a stepped line between two labelled
states. What you should now see for a boolean point:

- a y-axis with exactly two labels, the point's state words, and no
  numbers - "Occupied / Unoccupied", "Enabled / Disabled", "Alarm / Normal",
  "On / Off", or "True / False" when nothing better is known;
- a line that holds flat and jumps, never a slope between the two;
- a tooltip and a Latest tile that say the word;
- Average `—` (a state has no average), Range the states seen, Distinct
  values 1 or 2 in the neutral tone;
- the scope line reads `Occupied / Unoccupied` where a numeric point's
  reads its unit.

**The state words are wrong for a point.** They come from
`booleanStates` in `lib/modules/bas/value-kind.ts`: occupancy by role or
name, alarm by role or name, "enable" in the name, then any status or
command role as On / Off, then True / False. Give the point a role under
Settings → Points and the words follow; or add a line to the table.

**A boolean point reads "Occupied 72% of readings" in the tooltip.** The
range held more than the raw cap and the trend was bucketed (see the entry
above this one). A bucket's line is the share of its readings that were
true, and its band is the states seen in it. The axis still shows only the
two states. Narrow the range for the raw stepped line.

**An enum or string point (`OpState`, `Unit Status`) still shows an empty
chart.** Expected. Three such points exist on live, their readings are in
`value_str` as integer codes, and nothing is built for them yet - by
decision, pending a look at the evidence. The service recognises them
(`valueKind: "string"`) so the Distinct values tile no longer calls them a
stuck sensor, and that is all.

**The chart shows no y-axis at all.** Every sample in the window has no
value (records with nothing in them). Recharts draws no ticks for an axis
with no data, for any kind; the readings / null records tile says how many.
Not a kind problem.

**If it comes back.** `TrendChart` in `point-explorer.tsx` must take
`states` and choose `stateAxis` and `stepAfter` from it; the service must
build the four reading queries from `valueExpr`. `tests/bas-value-kinds.test.tsx`
renders the real chart with a boolean payload and fails on a digit in the
axis; `tests/bas-value-kinds-service.test.ts` fails through the database if
`value_num` is read for a boolean point. `WHY-ITS-BUILT-THIS-WAY.md` § 63.

---

## A chart's time axis: a date once per day, times between

Since 2026-11-23 the x-axis of Point Explorer's trend chart and of Collection
Health's *Records written per collector run* chooses its own ticks
(`lib/modules/bas/time-axis.ts`). Before, Recharts placed them and every one
was printed as a bare date, so over seven days two ticks on one day read
**"Nov 17 Nov 17"**.

**What the axis says now.**
- A tick at **local midnight** shows the **date** ("Nov 17"), and it is the
  only tick that day that does.
- Ticks between midnights show the **time** ("12:00"), and appear only where
  the chart is wide enough.
- If the range starts part-way through a day, that day's first tick shows
  **both** ("Nov 16 16:00"), so the first day is dated too.
- Over about a year or more, the ticks are **month starts** ("Aug 2026").

The clock is the building's zone on Point Explorer and the reader's own zone
on Collection Health, as the rest of each screen.

**"A time such as 12:00 appears several times."** Once per day - that is what
marks it as a time of the day before it. A **date** appearing twice is the
bug this replaced; if you see one, note the range and the window width.

**"On a narrow window the 7-day chart shows only every other date."** The
number of ticks is the chart's measured width divided by 64 px; the step
widens (12 h, a day, 2 days, a week on Mondays, ...) until the labels fit, and
times drop out first. Widen the window for more.

**"Across the clock change the hours look uneven."** The ticks are wall-clock
times: on the November change 01:00 happens twice and is ticked once, so that
gap is two real hours; in March 02:00 does not exist and is skipped.

## The trend chart says "Averaged to one point per …"

**This is working correctly, and the sentence is the point.** The Point
Explorer draws every reading in the range up to **10,000** of them. Past that
it groups the readings into buckets and draws one point per bucket — the
average as the line, and a shaded band from each bucket's lowest reading to
its highest. The sentence at the top of the chart says the bucket width, how
many readings became how many averages, and why.

**Why 10,000.** Measured on 2026-09-22, not guessed: the real `TrendChart`
was rendered 900 px wide in headless Chrome over the DevTools protocol, with
real `points_RoomT` readings tiled forward for the larger counts, and three
things were timed — first paint of the curve, a drag-to-zoom, and the
tooltip's response to a mouse move. The table is in
`lib/modules/bas/range.ts` beside the constant. In short: under about 400 ms
to draw and to zoom up to 10,000 samples; the two runs at 12,000 disagreed
(377 ms and 695 ms); from 18,000 every zoom is half a second or more; at
70,000 — two years of a 15-minute point — the chart takes 2.7 s to appear and
1.9 s per drag, and produces 3.3 MB of SVG path. Hover stays cheap at every
count, so "it responds to the mouse" is not evidence the chart is usable.
Headless, GPU disabled, on the platform owner's laptop, with nothing else on
the page: a real page with the tiles and the gap table is slower, which is
why the cap has margin under the knee rather than sitting on it.

**The band is not optional.** An average erases exactly what an investigator
is looking for. On 24 August 2026 at 09:05 the lab's zone sensor went from 76
to **−40 °F** and stayed there (a disconnected sensor); that day's average is
about 4 °F, and a chart of daily averages would show a sensor reading a
little above freezing while the band's floor sits at −40. The y-axis
includes the band, so the extreme is on the axis too. No shorter transient
exists anywhere in the live data — the search for one is in the branch
report — so this step is what the tests use.
`tests/bas-custom-range.test.ts` asserts the bucket holding that reading
carries −40 as its minimum and something else as its average;
`tests/bas-range-chart.test.tsx` renders 18–24 August in day buckets and
asserts the lowest tick is at or below −40 and two areas are drawn. The mutation record
in each file says which single edits make them fail: drop `min`/`max` from
`buildBucketedTrend`, drop them from the axis, remove the band.

**Bucket widths** come from a ladder — 5, 10, 15, 30 minutes; 1, 2, 3, 6, 12
hours; a day — and the finest one that keeps the range under 3,000 buckets is
chosen from the **range length**, not from the readings, so an empty first
year is empty rather than absent. Day buckets are cut on **local midnight**
in the building's zone (`date_trunc` on the local time), because a bucket
counted every 86,400 seconds drifts an hour off the calendar at each clock
change and never comes back; sub-day buckets are `date_bin` from the range
start. A tooltip on a bucket shows the average and "lowest – highest".

**To see the raw readings**, switch the panel to **Table** (the toggle at the
right of the heading), or download the CSV — both are the stored rows and
neither is ever bucketed; see the next section. Or narrow the range:
thirty-four days of a five-minute point fits under the cap; thirty-five does
not. Drag-to-zoom does **not** re-fetch — it is a domain change over the same
bucketed data — so a zoom into a bucketed chart is still bucketed and still
says so.

**If the sentence is missing on a chart that is plainly thinned**, the
`sampling` field of the payload is `raw` while `trend` is shorter than
`stats.readings`. That cannot happen from the code as written (the decision
and the query are two arms of one `if`), so look for a second code path
building `trend`.

---

## The readings table and the chart disagree, or a CSV export says it was cut

**The table is the audit trail for the chart.** The *Chart / Table* toggle at
the right of the trend panel's heading swaps the chart for the raw readings
behind it — the same point, the same range — newest first, 200 to a page,
with the count in the heading (*Readings (9,012)*) and *First / Previous /
Next / Last* under the rows. *Download CSV* beside the toggle saves every
reading in the range as a file. Neither costs anything until used: the
explorer's own response is unchanged, the table fetches only when it is
shown (`/api/modules/bas/point-readings`), and the file only when the button
is clicked (`/api/modules/bas/point-readings/csv`). `view=table` in the URL
opens the table directly, so "look at the rows for this point" is a link.

**The table is never bucketed.** When the chart reads *Averaged to one point
per 30 minutes: 7,600 readings drawn as 1,600 averages*, the table reads
*Readings (7,600)* and every row is a stored reading. The two come from
different code: the chart decides raw-or-bucketed in `getPointExplorer`
against the measured cap in `lib/modules/bas/range.ts`; the table and the
CSV are `lib/modules/bas/readings.ts`, which imports nothing from `range.ts`
and holds a test that fails the build if it ever does
(`tests/bas-readings-raw.test.ts`, which also walks every page of the real
`points_RoomT` fixture against the file it was loaded from). So:

| Symptom | Cause | What to do |
|---|---|---|
| The table's count differs from the chart's *Readings* tile | They were measured at different instants: the table takes the chart's own `range.from` / `range.to` back, so this is only possible if the chart has refreshed since the table loaded. Switch the view and back | Nothing; it reconciles on the next poll |
| A row's value is not the number in the chart's tooltip | The tooltip rounds to the unit's decimals plus one; the table shows the stored value whole (`72.02734375 °F`). The CSV holds the same whole value | Nothing. The table is right by definition — it is what is stored |
| The table shows `—` in a row | A **null record**: the station logged an entry with no value in any column. The *Readings / null records* tile counts the same rows. It is in the CSV as an empty `value` | docs/08, *A null reading is not a missing reading* |
| A boolean point's rows read *On* / *Off* and the CSV reads `true` / `false` | By design. The screen shows the point's state words (the same as its axis); the file shows the stored value, because the file is for tracing a row back to the database | Nothing |
| The table's timestamp has no seconds | It is the chart tooltip's own format, so a row and a point match by eye. Hover a timestamp: the title is the exact stored instant, to the microsecond, which is also what the CSV carries | Use the CSV for sub-minute work |
| *That point is hidden from Point Explorer* in place of the table | The same refusal as the chart, for the same point. A hidden point (`is_visible` false) is served to neither | *Settings → Points*, tick *Shown* |

**"Exported the newest 500,000 of 612,345 readings. 112,345 older readings
were not included; narrow the range to export them."** The export has a cap,
and this is the cap being honest. The response carries three headers —
`X-PHB-Readings-Total`, `X-PHB-Readings-Exported`, `X-PHB-Readings-Cap` —
and the button reads them and says so, in the warning tone, when they
differ; a complete export says nothing. The file holds the newest rows, the
same end the chart keeps when it collects a folder to a cap. The cap is
**500,000 rows** (`MAX_EXPORT_ROWS`, `lib/modules/bas/readings.ts`): a
one-minute point for 347 days, a five-minute point for four and three-quarter
years, well above any point held today (the largest is about 9,000); chosen
so the file can never reach Excel's 1,048,576-row limit and be truncated a
second time, silently, by the program most likely to open it; and about
45 MB, which a browser holds as a Blob before saving. The server never holds
the file: it is streamed in 10,000-row keyset chunks, one query each.
Raising the cap is one constant and the comment beside it; the reasons above
are what to re-check.

**The CSV's columns** are `timestamp` (UTC, ISO 8601, six fractional digits,
exactly as stored), `value` (the stored value: a number whole, `true` /
`false`, or the string), `unit` (the stored unit name, `fahrenheit`, not the
symbol), `point_name` (the shown name — a person's label if one is set),
`niagara_history_name` (what to match in Workbench), `point_id`, `station`,
`station_id`, and `status` (in the schema, always empty on this extraction
path — see `BasReading.status` in `prisma/schema.prisma`). Records end in
`\r\n`; a field holding a comma, a quote or a line break is quoted with its
quotes doubled; no byte-order mark. `tests/bas-readings-table.test.ts` holds
the file to the inserted rows byte for byte, including a label with a comma
and a quote in it, a null record, and two readings inside one millisecond
across a chunk boundary (the keyset cursor is the printed timestamp, never a
JavaScript Date, which keeps three fractional digits and would skip rows).

**A page is slow at hundreds of thousands of readings.** OFFSET paging walks
the primary key `(point_id, ts)` to the offset, so the last page of a
500,000-row range costs that walk. It is an index walk, not a scan, and was
not measured as a problem; if it becomes one, the fix is keyset paging on the
table route (the CSV already uses it), not a smaller page.

**With several lines on the chart (2026-11-20)** *Download CSV* saves every
line: a `timestamp` column, then **one column per point** in the chart's
order, headed `V4_22/SpaceTemp (fahrenheit; CEI_JCI_N2; point 12)` - shown
name, unit name, station, id - and one row per instant at which ANY of the
points has a reading, aligned on the **exact** stored timestamp. Nothing is
rounded or filled in: two points one station logs on the same interval share
their rows; two stations whose clocks differ by a minute do not, and the file
shows that as rows each half empty, because that is what is stored. The cap
counts **rows** there, and the sentence says *rows, one per timestamp*
(`X-PHB-Readings-Unit: timestamps`). What this file cannot say that the
one-point file can: an empty cell is either no reading at that instant or a
null record. For that distinction, plot one point and download again. The
table view shows the first line only and says so. `lib/modules/bas/csv.ts`,
*the multi-point file*; `exportWide` in `readings.ts`.

**The export is logged**, one line per file (`bas.readings_exported`: who,
which point or points, the range, the total and whether it was capped) and
one per table page (`bas.point_readings`). Neither is an audit row: the
chart's reads are not audited either, and this is the same data.

---

## A custom date range is refused

Three refusals, each a **422** with a sentence, and the screen shows the
sentence in place of the chart with a button back to the preset. The range
control also refuses the first two before sending anything.

| Message | Cause | What to do |
|---|---|---|
| *The end date (…) is before the start date (…)* | Dates the wrong way round | Swap them |
| *The end date (…) is in the future. Today in America/New_York is …* | An end after today **in the building's zone** | Pick today or earlier. The year shortcut for the current year ends today for this reason |
| *The start date "…" is not a calendar date* | `2026-02-30`, or not `YYYY-MM-DD` | A hand-edited URL; the date inputs cannot produce it |
| *from and to must both be given, as YYYY-MM-DD* | Half a pair in the URL | Both or neither |

"Today" is decided by the database from `bas_sites.timezone`, not by the
server's clock or the browser's. At 11 PM in Cincinnati it is already
tomorrow in UTC, and a check against UTC would refuse a range ending today
for the last hour of every day.

---

## Which time zone a Point Explorer date range is in, and why it is not the browser's

**The building's**: `bas_sites.timezone` for the site the selected point's
station belongs to — `America/New_York` for both current sites. The scope
line under the controls says so whenever a custom range is on:
*dates and times in America/New_York, the building's time zone*.

A person typing 14 August into the range control means that calendar day
where the sensor is. So the dates travel as `YYYY-MM-DD` text from the input
to the URL to the route to the service, and **PostgreSQL** turns them into
instants: `'2026-08-14'::date::timestamp AT TIME ZONE 'America/New_York'` is
midnight at the start of that day in Cincinnati, and the end is the same
expression for the day after, exclusive. Nothing in JavaScript converts a
date, because a JavaScript `Date` is in the browser's zone and that is
precisely the zone the request is not about.

Two consequences that look like bugs and are not:

- **A single day is a whole day**: start = end = 14 August is 00:00 to 24:00
  on the 14th, 288 five-minute readings.
- **The day the clocks change is 23 or 25 hours long.** 9 March 2025 in New
  York runs from 05:00Z to 04:00Z the next day. `tests/bas-custom-range.test.ts`
  asserts 23 hours over the six real `OpState` readings on that day, 71 hours
  for 8–10 March, 73 for 1–3 November, and that day-buckets across the change
  start at 05:00Z, 05:00Z, then 04:00Z. A range that silently assumed 24-hour
  days would be an hour off from the change onwards; the mutation that does
  exactly that is in the test file's record.

**The office station's clock is 22 minutes fast** (*A BAS station's clock is
wrong*, above) and the range does **not** correct for it. Its readings are
stamped by that clock, so the last 22 minutes of a Steel Place day sit in
the next day's range and a boundary will not line up with the readings
exactly. The scope line says so, once, in the muted text, from
`bas_stations.clock_offset_s` as last measured. Fixing the clock is a station
change; when it is fixed the sentence disappears on the next collector pass.

**The tick labels and the tooltip use the same zone.** Before this change
they used the browser's. Every current user is in the building's zone, so
nothing visibly moved; someone opening the platform from another zone now
sees the building's clock, which is the one the readings happened on.

---

## The chart draws nothing for the first part of a range, or says "Data for this point begins …"

**Not equipment being off.** The range starts before the earliest reading
held for this point, and the notice says where the data begins. The x-axis
spans the whole range asked for, so the empty stretch is visible as empty
rather than the axis starting at the first reading and hiding it. The
matching notice at the other end — *Data for this point ends …* — appears
when the range runs on past the last reading held, with one break threshold
of slack so a range ending today over a point collected ten minutes ago does
not claim the data has ended.

**A range with no readings at all** draws no chart. It says *No readings for
`<point>` between X and Y (zone)* and names the earliest and latest reading
held for the point, so "nothing here" cannot be mistaken for "nothing
anywhere". The Latest tile still shows the latest value, because a window
with nothing in it does not make the last known reading untrue.

**The year buttons** are derived from the readings the viewer may see —
every calendar year, in the building's zone, from the earliest reading to
the latest — not from a constant. No readings in 2023, no 2023 button. A
building whose own data starts in 2026 still shows 2024 and 2025 if another
building's does, and pressing one gives the no-readings sentence above with
that point's real earliest date. Per entitled point through the primary key,
so it is two index probes per point on each poll, not a scan of the table.

**Recorded gaps are on the chart now.** The dashed outlines with a cause
written inside are `bas_data_gaps` rows that touch the range — what the
collector recorded and explained — and the shaded bands are the holes
derived from the readings themselves. Usually they coincide; when they do
not, that is worth seeing. The line under the chart counts the outlines and
points at the table.

**Collection Health keeps the three presets.** Its range scopes only the run
list, the run chart and the collector-silence figure, and the screen spans
every building at once, so there is no single zone to resolve a calendar
date in; and the run list is capped at 30 rows. A custom range there would
have to answer "whose midnight?" before it could answer anything. If it is
wanted, the contract is the one Point Explorer uses, and the zone question
has to be settled first.

---

## Comparing the Point Explorer against Grafana

```bash
npm run bas:oracle                          # both dashboards, 7 days
npm run bas:oracle -- --point 41 --days 1   # one point, one window
```

`npm run bas:oracle` now covers **both** dashboards. It resolves which point the
screen would be showing — with no `--point`, whichever the picker offers first,
in the picker's own order — before either side runs, so the two are never asked
about different points.

Verified on 24 August 2026: every panel of both dashboards matched, across all
four points and both the 1-day and 7-day windows.

**Two comparison rules exist to stop false alarms, and both are narrower than
they look.**

*Trend sample count counts real rows only.* The screen's series carries synthetic
nulls that break the line across holes. There is no row behind them, so counting
them would report a difference on every point that has ever had a gap.

*Numbers are compared as numbers.* PostgreSQL renders `round(x::numeric, 2)` as
`-40.00`; JavaScript renders the float8 parsed from the same expression as `-40`.
Grafana is not even internally consistent — its Latest panel casts float8 straight
to text and gets `-40`, while its Range panels go through numeric and get
`-40.00`. Both sides round to two decimal places in SQL, so the comparison
normalises to six: well beyond what either side claims, and still catching any
real difference.

---

## `bas_readings.status` is empty, and that is not a collector fault

**Corrected 24 August 2026. The previous description of this column was wrong in
the worst available direction, so read this before acting on a NULL status.**

**Symptom that brings you here.** Every reading has `status IS NULL`. It looks
like the collector is dropping a field.

**It is not.** Measured, not inferred: **0 of 5,759 readings across all four
points** carry a status, and none ever will over this extraction path. The oBIX
`~historyQuery` response includes a `#RecordDef` prototype that declares exactly
what each record contains, and for these histories it declares two fields and no
more:

```xml
<abstime name="timestamp" tz="Etc/UTC"/>
<real name="value" unit="obix:units/fahrenheit"/>
```

Niagara does not send status with history records this way. **There is nothing to
fix in the code.** Do not go looking in `collector/obix.py`.

### What the column comment used to say, and why it mattered

Until this correction, `bas_readings.status` was documented as:

> Niagara status flags as reported, e.g. `{down}` or `{overridden}`. A value
> present with an override flag is not the same as a value the building actually
> produced.

That described a capability we have never had. Worse, it **inverted the meaning
of the data**. Someone reading a NULL against that comment concludes *the station
reported no problems*. The truth is *the station was never asked and never told
us*. Those are opposite readings of the same empty column, and the wrong one is
the reassuring one.

**NULL means "not supplied". It never means "no fault".**

This was not only a developer-facing note. `bas_v_data_dictionary` selects column
comments and exists to be pasted into an LLM prompt — so the comment was an
instruction to a model that writes SQL against this column. Both
`bas_readings.status` and `bas_v_reading.status` now carry the corrected text;
the view's column had no description at all, which invited a reader to fall back
on the base table's.

### The column stays

A Supervisor or a different extraction path may populate it later, and an
always-null column is cheaper than a migration. Do not drop it.

### The consequence: fault detection here is value-based only

We cannot ask what the station believes about a reading. That is the design
rather than a gap to work around — a rule saying *a room temperature of -40 is
not a temperature* works on Johnson Controls and Siemens too, and PH+B's
portfolio will not be all Niagara. A fault library built on values ports to the
next building; one built on vendor status flags does not.

### If somebody asks for status later — two routes, both UNVERIFIED

Neither has been tried. Neither is scheduled. They are recorded so nobody
re-derives them, and flagged so nobody quotes them as a plan.

| Route | What it would give | What it is |
|---|---|---|
| oBIX **points** carry a status facet even though history records do not. Reading current value + status alongside the history | *"the station says this point is in fault **right now**"* — never what it thought at 3am last Tuesday | A small collector addition. Present-tense only, so no use for analysing history |
| **Alarm extensions**, which is how Niagara buildings actually signal this. Alarms are separately queryable | The real signal, as engineered | Niagara engineering work with its own extraction path. **Not a configuration toggle** |

### And one thing that is genuinely unknown

**Whether the history itself can be configured to include status is UNKNOWN.**
Do not assert it either way.

What would settle it, in Workbench:

- what record type the history extension logs for these points, and whether a
  record type carrying status is available and selectable;
- whether the `ObixNetwork` exposes anything about record fields, or whether the
  `#RecordDef` prototype is fixed by the history's own configuration.

Until somebody looks, "we do not know" is the correct answer to give.

### Why the fix is a new migration and not an edit

The wrong text was in `20260821151125_add_bas_comments`, which is applied.
Editing an applied migration breaks its checksum, and the documented recovery is
`prisma migrate reset` — see *Editing a migration that has already been applied*.

**That advice is now out of date for this database and this entry supersedes it
for anything touching `bas_*`.** It was written in August against synthetic data,
before the cutover. The collector now writes `bas_readings` directly, the
standalone `bas` database is no longer being written to, and the station holds
41.7 hours. A reset would destroy readings that exist nowhere else.

The correction is `20260824180000_correct_bas_readings_status_comment`, which
contains two `COMMENT ON` statements and nothing else — no structural change and
no data change.

**So the old text is still on disk, in `20260821151125`, and must stay there.**
If you grep for `status flags as reported` that migration is what you will find
first. It is history, not documentation: migrations record what was run, and the
later one supersedes it. The authority on what a column means is
`\d+ bas_readings` against the live database, or `bas_v_data_dictionary` — both
of which now say the right thing.

---

## points_RoomT went to -40 and stayed there

**24 August 2026. The first genuine building observation this system has
produced, and a worked example of what value-based fault detection looks like.**

**What happened.** `points_RoomT` — the one real sensor at Spring Grove Lab, and
the only classified point (`zone_temp`, fahrenheit) — stepped from **76.1** to
exactly **−40** between `13:00` and `13:05` UTC, and has held there since. As of
this writing, 55 consecutive readings, every one of them −40, one distinct value.

```
 utc          edt     value_num
 08-24 12:55  08:55   76
 08-24 13:00  09:00   76.0999984741211
 08-24 13:05  09:05   -40          <- step
 08-24 13:10  09:10   -40
```

**Why −40 is not a temperature.** −40 is the one point where Celsius and
Fahrenheit are equal, which makes it a conventional out-of-range sentinel, and it
is a common **open-circuit signature** for a resistive temperature sensor: the
input reads full-scale-low when the wire is broken or the sensor has failed
open. A room does not go from 76 °F to −40 °F in five minutes and then hold
perfectly flat. **This reads as a wiring or sensor failure, not as weather.**

Stated as what it is: a plausible reading of a signature, not a diagnosis. The
building is not ours and nobody has been to look at the wire.

**Confirmed independently.** The same vertical step appears in Workbench's own
chart at 13:00 UTC. That is worth more than a second opinion — it also
**cross-checks our timestamps end to end**, since 13:05 UTC is 09:05 EDT and both
render the step at the same instant. After the four-hour Prisma timestamp defect
in August (*Timestamps written through Prisma were four hours out*), an
independent confirmation that our clock agrees with the station's is not a
formality.

### Why this is the worked example

**It was caught from the value alone.** `status` was NULL for every one of those
readings, as it is for all of them — the station told us nothing. No alarm
reached us, because we do not read alarms. The only evidence was the number.

That is exactly the argument in *`bas_readings.status` is empty*: a rule that
says −40 is not a room temperature needs no vendor cooperation, and it will work
unchanged on the next building whatever controller is in it.

**What the screens show.** On Point Explorer with `points_RoomT` selected:

- *Latest* reads **−40**, and *Range* reads **−40 to 78.4** at both 24 hours and
  7 days. That is the tell. A range spanning 118 degrees inside a day is not a
  room.
- *Distinct values* is **green at both windows** — 27 distinct across 288
  readings at 24 hours, 33 across 1,442 at 7 days. Measured, because the first
  draft of this entry guessed that the 24-hour figure would already have fallen
  and it had not.

**That green tile is worth understanding rather than treating as a miss.**
Distinct-value count answers *"is this sensor still moving"*, and it is a
**lagging** indicator by construction: the failure began at 09:05 EDT, so a
24-hour window still holds roughly seventeen hours of live data from before it.
The count only falls once the flat run dominates the window — around a day after
onset for the 24-hour view, a week for the 7-day one.

So the stuck-sensor tile is not what catches a fault like this, and it was never
meant to be. **The value is.** −40 is wrong the instant it appears; a flat line
takes a window's worth of time to become statistically obvious. Both signals are
worth having and they answer different questions on different timescales.

**What has NOT been done.** No fault rule has been written, nothing alerts on
this, and no `point_role`-driven range check exists yet — that is B5 territory.
This entry exists so the observation is not lost, and so the first rule written
has a real case to be tested against.

---

## The roll horizon column shows two numbers, and the smaller one is old

**Symptom.** On Collection Health or the Settings Points list a measured
horizon reads something like **`2.0 h  shortest seen · now 10.1 h`**. `sync`
says `MEASURED HORIZON TOO SHORT FOR THIS POLL INTERVAL` and names a span the
station is not reporting today. `healthcheck.py` check 2c says *Shortest is
7200s* while `bas_sync_checkpoints.observed_span_s` for the point reads 36,470.

**Not a fault. The guard is doing the one thing it is for.** Since 2026-09-18
the measured horizon is the **shortest** span the station's full buffer has
ever been seen to hold, kept on `bas_sync_checkpoints.shortest_full_span_s` —
not the span it reports today, which is `observed_span_s`. Both are shown; the
guard, `roll_risk`, the headroom badge, the shortest-horizon figure and check
2c all use the shortest.

**Why the value can only get shorter, and why that is correct.** A
change-of-value history writes a record when the value changes, so how long
500 records span is how hard the equipment is cycling. `Unit_Status_Mode` on
the office RTU measured about **two hours** on 2026-09-17 and **36,470 s — ten
hours** — on 2026-09-18: a fivefold swing on a unit suspected of
short-cycling. A guard that read the latest span would have let one quiet
afternoon erase the evidence that the buffer can collapse to two hours, and
the next bad afternoon would overwrite records against a ten-hour horizon
nobody had reason to doubt. The horizon the poll interval has to beat is the
worst the buffer has been seen to do, so the collector writes
`LEAST(existing, this pass's full span)` every pass and a longer observation
changes nothing. **A point whose horizon has ever been two hours is a two-hour
point.** The view adds one more `LEAST` with the current full span, so a
shorter span governs even before it is written back.

**What each column is.**

| Column | Where | Meaning |
|---|---|---|
| `observed_span_s` | `bas_sync_checkpoints` | The station's `end − start` on the last pass. The current span. Display only |
| `shortest_full_span_s` | `bas_sync_checkpoints` | The shortest `observed_span_s` ever recorded while `station_count >= capacity`. **The guard** |
| `current_full_span_s` | `bas_v_collection_health` | `observed_span_s` when the buffer is full today, else NULL |
| `measured_horizon_s` | `bas_v_collection_health` | `LEAST(shortest_full_span_s, current_full_span_s)` |
| `horizon_s` | `bas_v_collection_health` | `measured_horizon_s`, else `capacity × collection_interval_s`. What `roll_risk` is judged against |
| `horizon_state` | `bas_v_collection_health` | `measured` / `configured` / `not_full` / `unknown` — the word both screens show |

**Never raise it by hand.** A hand-run `UPDATE` that "corrects" a two-hour
value to today's ten hours is exactly the loss of evidence the column exists
to prevent, and the column comment says so. Lowering it by hand from a
recorded observation is fine: the ~2 h reading of `Unit_Status_Mode` on
2026-09-17 predates the column, the 2026-09-18 backfill could only take the
36,470 s the last pass had recorded, and a person who wants the guard to hold
the earlier observation may write it:

```sql
UPDATE bas_sync_checkpoints c SET shortest_full_span_s = 7200
  FROM bas_points p WHERE p.point_id = c.point_id
   AND p.niagara_history_name = 'Unit_Status_Mode'
   AND (c.shortest_full_span_s IS NULL OR c.shortest_full_span_s > 7200);
```

**The one legitimate reset.** If the history's **capacity is raised on the
station** in Workbench, every stored observation describes a smaller buffer
that no longer exists, and the shortest keeps governing until somebody says
otherwise — `test_completeness.py` *(phb-bas)* proves that it does. Set it to
NULL in the same breath as the capacity change and say why in
`bas_points.notes`; the next full pass measures the new buffer and starts the
record again:

```sql
UPDATE bas_sync_checkpoints c SET shortest_full_span_s = NULL
  FROM bas_points p WHERE p.point_id = c.point_id AND p.niagara_history_name = '<exact name>';
```

**Deploy order.** `add_bas_shortest_full_span` is the platform's; the LEAST is
the collector's. Apply the migration first — the collector refuses to run on a
schema without the column and records a `failed` run saying which migration to
apply.

---

## A point reads "Not full yet", and why that is not amber

**Symptom.** The risk badge on Collection Health reads **Not full yet**, the
horizon cell reads **Not full yet · 320 of 500**, the headroom badge says
*"… across 2 of 8 points, 6 not full yet"* — or *"No buffer full yet (6 of
6)"*. `sync` prints `not full yet  Occupied: 419 of 500 records - nothing
overwritten, no horizon to measure until it fills`, at INFO. `healthcheck.py`
lists `[OK] N point(s) have a history buffer below capacity`.

**What it means, and why it is neither a risk nor unknown.** The station
reports fewer records than the history's capacity, so the buffer has **never
been full** and has **overwritten nothing**. There is no horizon to measure
yet, and there is nothing to fill in. Until 2026-09-18 this state was folded
into `roll_horizon_unknown`: six office points — `OccupancyCommand` at 71 of
500 over 207 days, `Occupied` at 419 over 2.5 years, `OperatingState`,
`OperatingStateOR`, `OpState` and `System_Enable` at 300-odd — were counted
in the at-risk figure and sat beside an instruction to fill in capacity and
interval from Workbench. *"We have not measured the horizon"* and *"we may be
losing data"* are different statements, and six provably safe points were
being reported as the second. An instruction that cannot be followed teaches
people to ignore the warning, which is how a real one gets missed.

So it is its own state, everywhere a horizon is shown:

| State | `roll_risk` / `horizon_state` | What it means | What to do |
|---|---|---|---|
| Configured | `ok` … / `configured` | `capacity × collection_interval_s`, an interval trend | Nothing |
| Measured | `ok` … / `measured` | The buffer has been seen full; the horizon is the **shortest** span it has held (previous entry) | Nothing, unless `sync` or check 2c says the poll is too slow |
| **Not full yet** | `buffer_not_full` / `not_full` | Count below capacity. Nothing overwritten, no horizon yet | **Nothing.** It measures itself when the buffer fills |
| Unknown | `roll_horizon_unknown` / `unknown` | Capacity not recorded, or the station reports no count | Fill in `capacity` from Workbench (History Ext Manager). Add `collection_interval_s` **only for an interval trend** |

Not-full points are outside `pointsAtRisk`, outside the at-risk breakdown,
outside check 2c, and counted on their own line by the headroom badge. The
badge tone is neutral — not amber, because there is nothing to act on, and not
green, because green here means *collected inside half a known horizon* and
this point has no horizon to be inside of.

**Never fill in `collection_interval_s` for one of these.** All eight of the
office points in this state or the measured one are change-of-value trends.
They have no interval, and Workbench shows none because there is none. And
never derive one from the spacing of their records: the spacing is the
equipment's behaviour, not a configured setting, and writing it into
`collection_interval_s` would make a derived guess look like a fact read from
Workbench — the trigger would then mint a `roll_horizon_s` from it and every
risk figure would be judged against a number nobody measured. The collector's
`implied_interval_s()` was removed for exactly this reason, and
`test_completeness.py` asserts it is gone.

**What the "unknown" warning now says, and why it differs per point.** With
`capacity` NULL the collector looks at the spacing of the readings it already
holds — a classifier for *wording only*, nothing it derives is written or
shown — and ends the warning accordingly: regularly spaced → *"looks like an
interval trend: read collection_interval_s from the same place"*; unevenly
spaced → *"it is a change-of-value trend: it has no collection interval, leave
collection_interval_s NULL"* — and stops; too few readings to tell → *"fill in
collection_interval_s only if Workbench shows one"*. With `capacity` set but
no count reported by the station, the warning says there is nothing to fill in
and to look at the history object in Workbench.

**The count is as of the last collector pass.** `completeness_checked_at` says
when. A collector that has been down for a week leaves a not-full count that
may since have filled — but a collector down for a week is check 1a/1b's
CRITICAL, and the fix is the same either way: get it running. `OccupancyCommand`
at 71 records in 207 days is in no danger of filling this month; a point that
does fill flips to `measured` on the pass that sees `count >= capacity`.

**In the record.** `WHY-ITS-BUILT-THIS-WAY.md` § 48; `docs/09-bas-what-is-built.md`
→ *Measured horizon*; `tests/bas-views.test.ts`, `tests/bas-health-ui.test.ts`,
`tests/bas-collection-health.test.ts` and `test_completeness.py` *(phb-bas)*
carry the assertions, including that no wording for a not-full or measured
point names an interval.

---

## Collection Health says N points are at risk but hidden, over a tile that says none are

**Symptom.** In one block, on one set of rows: *"4 more points are at risk
but hidden from the table below."* and *"Points at risk of data loss — 0 —
Nothing at risk"*. Or the newer, deliberate sentence: *"The at-risk figures
disagree: N hidden points are counted at risk but the total is M. This is a
defect in the screen, not in collection - report it."*

**What it was, on 2026-09-18.** Two implementations of one question. The
tile counted the at-risk states from a list (`AT_RISK_ROLL_RISKS`); the
hidden-point sentence counted `roll_risk <> 'ok'` in SQL. When the
roll-horizon change added `buffer_not_full` and took it out of the list, the
SQL did not know, and the four hidden not-full office points -
`OccupancyCommand`, `Occupied`, `OperatingState`, `OperatingStateOR` - were
"at risk" to the sentence and safe to the tile. Reproduced against the live
database inside a rolled-back transaction with the service's own SQL: tile 0,
sentence 4. Two more definitions were found on the way: the headroom badge
decided its "unknown" share from the horizon state on its own, and the
*"N of M reporting"* ratio counted `risk === "ok"` - so the office read *"2 of
8 reporting"* under a tile saying nothing was at risk. Harmless directions,
all of them, by luck. The sentence exists so that hiding a point cannot make
the screen look healthier than the system is; a second definition failing the
other way is the failure that matters.

**What holds now.** One list, `AT_RISK_ROLL_RISKS` in
`lib/modules/bas/types.ts`, and two functions over it, `isAtRisk` and
`atRiskCount`. Every surface asks them:

| Surface | How it asks |
|---|---|
| The tile's total (`pointsAtRisk`) | `atRiskCount(riskCounts)` |
| Its breakdown | walks `AT_RISK_ROLL_RISKS` |
| The hidden-point sentence (`hiddenPointsAtRisk`) | `isAtRisk` over the same per-point rows the tile is built from - no longer a separate SQL count |
| The filter sentence (points at risk *outside* the filter) | SQL generated from the list (`atRiskSql`), the only SQL predicate left |
| The headroom badge's "unknown" share | a numberless point joins "unknown" if `isAtRisk`, else "not full yet" |
| *"N of M reporting"* | `reportingPoints` = not `isAtRisk` |
| The Home card | reads `pointsAtRisk` |

`describeHiddenRisk` says nothing when no hidden point is at risk, and if the
hidden count ever exceeds the total it says the figures disagree rather than
rendering *"-4 more points"*.

**The guard.** `tests/bas-at-risk-predicate.test.ts` seeds one point in every
state the view can produce - configured ok / at risk / lost, measured, two
not-full, unknown, never collected - hides three of them, and holds the tile,
the breakdown, the hidden sentence, the headroom badge and the reporting ratio
to the list's answer per state, plus the exact live shape (only not-full
points hidden: tile 0, no sentence). It also reads the source and fails if the
list literal appears anywhere but `types.ts`, or if any source decides
at-risk-ness from `ok`. Mutating the list, or reintroducing either second
definition, fails every surface's test in that file together - recorded at
the bottom of the file.

**If you see the disagreement sentence.** Something has grown a second
definition again. Run that test file; it names the surface.

---

## Analyze says it is not configured

**Symptom.** The Analyze tab (`/bas/analyze`) shows *Analyze is not configured
on this server* and names one or two variables. Every other BAS tab works.

**Cause.** `ANTHROPIC_API_KEY` or `BAS_ASK_DATABASE_URL` is absent or blank.
Both are read lazily, on every request, and neither is part of the boot
schema — the platform is meant to start and serve everything else without
them. `GET /api/modules/bas/analyze` returns the missing NAMES (never values).

**Fix.** The key comes from the Anthropic Console. The URL comes from

```powershell
npm run bas:analyze:role
```

which creates or rotates the `bas_analyze` role on `DATABASE_URL`, proves the
refusals, and prints the URL once - or, where only psql is to hand (the Azure
portal's Cloud Shell), `scripts/setup-bas-analyze-role.sql`, the same role in
SQL with the command in its header. Paste it as `BAS_ASK_DATABASE_URL`. The
password is shown once and written nowhere by the script; re-running rotates
it. In production both come from Key Vault by reference and both are set —
*Secrets set by hand in Key Vault* — so this symptom there means a flag went
back to false or the revision predates it, not a missing wiring step.

---

## Analyze says the model service rejected the API key

**Symptom.** Every question answers *Could not answer — The model service
rejected the API key. Nothing was queried.* in well under a second.

**Cause.** Anthropic returned `401 authentication_error: API key is invalid`.
The key is present and well-formed (`sk-ant-api03-…`, 108 characters) or the
tab would say not configured; it has been revoked, belongs to a deleted
Console key, or was pasted from the wrong place.

**This happened on 2026-09-21**, on the first live run. The screen originally
said *could not be reached*, which sends the reader to check the network; it
now repeats the planner's own words so a key fault reads as a key fault.

**Fix.** A new key in `.env.local` (or Key Vault). Nothing else changes.
Confirm with `npm run bas:analyze:verify -- "how many stations are there"`.

---

## Analyze says "The model service answered 400" for every question

**Symptom.** Every question answers *Could not answer — The model service
answered 400. Nothing was queried.* in about a second, and
`npm run bas:analyze:verify` prints the same line for each question.

**Cause.** Anthropic refused the request before reading it. On 2026-10-13
the body was `invalid_request_error: Your credit balance is too low to
access the Anthropic API`: the Console organisation behind
`ANTHROPIC_API_KEY` had used up its prepaid credit. The planner keeps only
the status, so the screen cannot say which 400 it was; the request body was
the one that had worked the day before.

**Fix.** Add credit, or raise the limit, in the Anthropic Console under
*Plans & Billing* for the organisation that owns the key. Nothing in the
platform changes. Confirm with the same verify command. A 400 with a
different body — an unknown model id after a rename, a parameter the API
stopped accepting — needs the body read: call `client.messages.create`
once with the key from a one-off script and print the error.

---

## An Analyze answer reads wrong: too technical, a cause stated as fact, or old data passed off as current

**Symptom.** An answer paragraph that a construction worker could not
follow, a "broken damper" the rows never showed, an ISO timestamp, a
column name, or a reading from weeks ago described as the room's
temperature now.

**Cause.** The wording of every sentence Analyze shows a person is
governed by `docs/11-analyze-voice.md` (adopted 2026-10-13) and
implemented as rules in two prompts in
`lib/modules/bas/analyze/planner.ts`: `SUMMARY_RULES` for the answer
paragraph, and the *Voice of what the person reads* section of
`SYSTEM_RULES` for clarifying questions and reasons for declining. The
platform's own sentences (`explainNoData`, `plannerFailureReason` in
`service.ts`) were reworded to the same voice. A prompt is a lever and
not a guarantee: the model can still slip, and nothing in the platform
rewrites what it says.

**What is enforced.** `tests/bas-analyze-prompt.test.ts` fails the build
if the summariser is no longer told to answer first, to keep facts and
possible causes apart, never to present a possible cause as a confirmed
diagnosis, never to suggest changing settings or bypassing controls, and
to give old data with its age. What is NOT enforced is the model's
compliance on a given day; the evidence panel under every answer is the
exact record and is unchanged by any of this.

**Fix.** For a wording fault that repeats, tighten the rule in the prompt
and re-run `npm run bas:analyze:verify` with the spec's ten questions
(section 12 of the doc); paste the answers into the record rather than
paraphrasing them. Never fix wording by editing the rows, the SQL guard
or the provenance.

---

## Analyze answers "permission denied" for every question

**Symptom.** *Could not answer*, two attempts shown, each ending
`permission denied for table bas_…`.

**Cause.** A migration added a `bas_*` object that the `bas_analyze` role has
never been granted. Grants are an explicit allowlist in
`lib/modules/bas/analyze/role.ts` — the same shape as
`setup_readonly_role_platform.sql` in phb-bas, for the same reason (*The
read-only grant script is an allowlist*, above). A new object is invisible to
the role until a person classifies it.

**Fix.** Add the name to `ANALYZE_ALLOWLIST`, or to `ANALYZE_WITHHELD` with a
reason if the AI must not read it, then

```powershell
npm run bas:analyze:role -- --password=<the existing password>
```

Until the name is on one list the script **refuses to run**, granting and
rotating nothing:

```
Unclassified bas_* object(s): {bas_alarms}. Nothing has been granted or revoked.
```

That is the intended stop. `tests/bas-analyze-role.test.ts` builds a
throwaway copy of the role from the same list on the test database, so the
suite fails on the unclassified object too. Since 2026-11-17
`tests/bas-analyze-grant-guard.test.ts` also reads every migration for a
`CREATE TABLE` or `CREATE VIEW` of a `bas_*` object and fails unless
`scripts/setup-bas-analyze-role.sql` grants it or withholds it by name (every
`bas_report_*`, `bas_library_*` and `bas_personal_*` table must be withheld,
and since 2026-12-07 every `bas_analyze_*` table - the saved chats).
**No test can do the other half**: the script re-run on production, below.

**In production** the role lives on the Azure server and the local command
above never reaches it. A table classified in the script is still ungranted
there until a person re-runs the script: *Re-run after a migration*.

### Re-run after a migration

**When.** A migration added a `bas_*` table or view that `bas_analyze` is
allowed to read, it has deployed, and production's Analyze tab - and every
Reports planner question, which runs as the same role through the worker's
`BAS_ASK_DATABASE_URL` - answers `permission denied for table bas_<name>`.
One missing grant fails **every** question, not only questions about that
table, because the planner's schema context reads every allowed object.
First seen with `bas_site_occupancy` (Reports Phase 1, 2026-11-10): the
script listed it from that day, but the production role was made on
2026-10-13 and nobody re-ran it, so production failed every question until
it was (reported 2026-11-17).

**What the re-run does.** It re-asserts the same allowlist, refuses an
unclassified `bas_*` object before touching anything, never widens a grant
and proves the boundary before it finishes. It also **sets the role's
password**, so it is run with the password the role already has, read out of
`BAS-ASK-DATABASE-URL`. The vault secret, the container app and the Reports
worker then keep working unchanged: no `secret set`, no new revision.

**Which machine.** A Windows laptop with this repository on an up-to-date
`main`; `az` signed in as a person who can create firewall rules on the server
and read secrets in the vault (the platform owner can); and PostgreSQL's own
`psql` 15 or newer (`\getenv`, below), which the PostgreSQL 17 installer puts
at `C:\Program Files\PostgreSQL\17\bin\psql.exe` (`DEVELOPER-SETUP.md`).
This is the same route as *The collector's role on the Azure database*:
`psql` from Windows with the production admin URL and `-f` on the repository
file. (The office PC's `bas_backup` and `bas_readonly` roles are on the
office database, not this server, and are not part of this.) The Cloud Shell
route in the script's own header works too; this is the PowerShell one.

**The firewall.** Yes, a rule is needed. The server takes public connections
only from addresses its firewall rules name; the deploy workflow adds and
removes its own `gh-deploy-<run-id>` rule, and a laptop's address is not
covered unless somebody added it. Add a temporary rule for this run and
delete it at the end. If an existing rule already covers your address the
extra rule does no harm.

Every step runs in **one** Windows PowerShell window, in order - each step
uses variables the one before it set. Nothing below prints a password or a
URL. Do not run it under `Start-Transcript`.

1. **The repository, up to date.** The table the error names must be in the
   script's grant list.

   ```
   cd C:\Users\<you>\phb-platform
   git checkout main
   git pull --ff-only
   Select-String -Path .\scripts\setup-bas-analyze-role.sql -SimpleMatch -Pattern "('bas_site_occupancy')"
   ```

   One line printed (put the table from the error in place of
   `bas_site_occupancy`). Nothing printed means the script does not grant it
   yet: classify it first (*Fix*, above), merge, then come back.

2. **Names.**

   ```
   $psqlExe = "C:\Program Files\PostgreSQL\17\bin\psql.exe"
   $server  = "phbplat-prod-pg-ovwzv7"
   $vault   = "phbplat-prod-kv-ovwzv7"
   $fqdn    = "$server.postgres.database.azure.com"
   $rule    = "laptop-analyze-grant"
   $rg      = az postgres flexible-server list --query "[?name=='$server'].resourceGroup" -o tsv --only-show-errors
   "resource group: $rg"
   & $psqlExe --version
   ```

   The production resource group's name, and `psql (PostgreSQL) 17.x`. An
   empty resource group means `az` is signed in to the wrong account or
   subscription: `az login`, then again.

3. **A temporary firewall rule for this laptop.**

   ```
   $ip = (Invoke-RestMethod -Uri "https://api.ipify.org").Trim()
   az postgres flexible-server firewall-rule create -g $rg -s $server -n $rule --start-ip-address $ip --end-ip-address $ip -o none
   az postgres flexible-server firewall-rule list -g $rg -s $server --query "[?name=='$rule']" -o table
   ```

   One row, your address at both ends. `-s` is the server and `-n` the rule;
   `az` has no `--rule-name` on this command. A VPN that changes your address
   mid-way needs this step again.

4. **The two connection URLs, into variables, not onto the screen.**

   ```
   $adminUrl = az keyvault secret show --vault-name $vault --name DATABASE-URL --query value -o tsv --only-show-errors
   $askUrl   = az keyvault secret show --vault-name $vault --name BAS-ASK-DATABASE-URL --query value -o tsv --only-show-errors
   "admin URL read: $($adminUrl -like 'postgresql://phbplatadmin:*')"
   "ask URL read:   $($askUrl -like 'postgresql://bas_analyze:*')"
   ```

   `True` twice. `DATABASE-URL` is the administrator's URL the template
   writes, the one the platform itself runs on, so it is right by
   construction. `False` or `ForbiddenByRbac`: your account cannot read the
   vault's secrets (*Secrets set by hand in Key Vault*).

5. **The role's current password, out of the ask URL.**

   ```
   if ($askUrl -notmatch '^postgresql://([^:/@]+):(.*)@([^@/]+)/') { throw "BAS-ASK-DATABASE-URL is not a postgresql://user:password@host/ URL" }
   $pw = [Uri]::UnescapeDataString($Matches[2])
   Remove-Variable Matches
   ```

   Prints nothing. The greedy match takes everything up to the last `@`, and
   the unescape undoes the URL's percent-encoding.

6. **Before changing anything: the password is the role's, and the fault is
   this one.**

   ```
   $env:PGPASSWORD = $pw
   & $psqlExe "host=$fqdn port=5432 dbname=phb_platform user=bas_analyze sslmode=require" -X -At -c "SELECT current_user"
   & $psqlExe "host=$fqdn port=5432 dbname=phb_platform user=bas_analyze sslmode=require" -X -At -c "SELECT count(*) FROM bas_site_occupancy"
   Remove-Item Env:PGPASSWORD
   ```

   `bas_analyze`, then `ERROR:  permission denied for table
   bas_site_occupancy`. **Stop** on `password authentication failed`: the
   password read in step 5 is not the role's, and step 7 would change the role
   to it - find out why first. A timeout is the firewall: step 3 has not taken
   effect yet (give it a minute) or your address changed.

7. **Re-run the script, with the same password.**

   ```
   $env:PHB_ANALYZE_PW = $pw
   & $psqlExe $adminUrl -X -c '\getenv pw PHB_ANALYZE_PW' -f .\scripts\setup-bas-analyze-role.sql
   "psql exit code: $LASTEXITCODE"
   Remove-Item Env:PHB_ANALYZE_PW
   ```

   Among the output, three `NOTICE` lines - `Gate passed: 29 bas_* object(s)
   present, 20 readable, 9 withheld.` (the numbers grow with later
   migrations), `Granted SELECT on 20 objects to bas_analyze, withheld 9,
   revoked 8 platform tables by name.` and `bas_analyze: reads the allowlist,
   refused everywhere else. OK.` - then `psql exit code: 0`. The password is
   printed nowhere.

   The password goes over as an environment variable that `\getenv` reads into
   the script's `pw` variable, **not** as `-v pw=…` the way the file's header
   shows for bash: Windows PowerShell 5.1 mangles a native argument containing
   a double quote, and a mangled password would silently set the role to
   something the vault does not hold. Rehearsed on 2026-11-17 against the test
   database with a throwaway role and a password holding a quote, a space, a
   backslash and `@ : / # ? %`: it reached the role unchanged.

   If the gate refuses: *Unclassified bas_\* object(s)* means this checkout is
   older than production's migrations (step 1 again); *Allowlisted object(s)
   not found* means production has not applied the migration yet (let the
   deploy finish). Either way it stopped before granting or changing anything.

8. **Prove it from the outside, through the vault's own URL.**

   ```
   & $psqlExe $askUrl -X -At -c "SELECT count(*) FROM bas_site_occupancy"
   & $psqlExe $askUrl -X -At -c "SELECT count(*) FROM bas_report_runs"
   ```

   A number (0 is fine: a building with no occupied hours entered), then
   `ERROR:  permission denied for table bas_report_runs`. The first succeeding
   **through `BAS-ASK-DATABASE-URL` itself** is the proof the password did not
   move. Then ask one question on `/bas/analyze`; no restart is needed,
   because a grant is checked when the query runs and the schema context is
   cached only after a success.

9. **Clean up - always, even if a step above failed.**

   ```
   az postgres flexible-server firewall-rule delete -g $rg -s $server -n $rule --yes
   az postgres flexible-server firewall-rule list -g $rg -s $server --query "[?name=='$rule']" -o tsv
   Remove-Variable adminUrl, askUrl, pw
   ```

   The list prints nothing. Close the window.

---

## An Analyze answer shows gap hours you did not expect

**Symptom.** *64 hours of this period have no readings — 1 recorded gap.*

**What it means.** `bas_data_gaps` holds a gap whose interval intersects the
time range the plan resolved, for a point in scope. The hours are the
intersection — a 48-hour gap that straddles the end of the range by 4 hours
reports 4. This is computed by the platform after the query ran, from the
range and point ids the plan declared; the model is not asked about gaps and
cannot suppress the figure.

**A gap means the platform was not watching.** It never means the equipment
was off. Collection Health's gap list is the same table.

**"N overlapping records for the same outage were merged before counting."**
`bas_data_gaps` holds two rows for one outage on the same point. Found on
2026-09-21: the 3-8 September outage was recorded twice for each Spring Grove
point, same start, ends a day apart, because the collector's pass on the 8th
recorded the gap (its own committed transaction) and then timed out against
the station before advancing the checkpoint, so the pass on the 9th recorded
the same outage again with a later end. Summing rows counted 71.7 hours twice
per point - 1,162 hours instead of 866 over 30 days. Analyze now merges
overlapping intervals per point before summing and says how many rows it
merged; the total is right whatever the table holds. Collection Health and
Point Explorer list rows and sum nothing, so they show both rows and inflate
nothing.

**The collector no longer writes them** *(phb-bas, `record_gap`, branch
`fix/collector-gap-record-replace`, 2026-09-21)*: an existing row for the
same point, start and cause is extended rather than duplicated, the end never
shrinks, and pre-existing duplicates are all extended and none is added to -
so it deploys safely before the cleanup. `test_gap_record.py` proves it on a
throwaway cluster.

**BOTH FOLLOW-UPS DONE on 2026-09-22, in this order, on the local live
database.** The order was forced: the index migration fails on a database that
still holds the duplicates, and `migrate deploy` stops there.

1. **Backup**, per *Back up before any destructive BAS operation*:
   `C:\dev\phb_platform_2026-09-22_1009.dump`, 714,147 bytes. Verified two
   ways - `pg_restore --list` showed `TABLE DATA public bas_readings` and
   `bas_data_gaps`, and a restore into a scratch database counted 63,786
   readings and 32 gaps, identical to live. The scratch database was dropped.
2. **The four shorter rows deleted** - gap_ids 17-20, points 41-44,
   `roll_overwrite`, start 2026-09-03T20:20Z, end 2026-09-06T20:04Z - inside one
   transaction that first re-asserted exactly that shape (four rows, each with a
   longer twin) and would have rolled back on any other count. 32 rows became
   28. The overlapping-pairs query below **returned zero rows** before step 3.
3. **The unique index**, migration `20260922140000_add_bas_data_gaps_unique`,
   hand-written (Prisma's `migrate dev` refuses a non-interactive shell) and
   checked against the schema with `migrate diff --from-config-datasource
   --to-schema`: the only difference before deploy was the one index, and the
   diff was empty after. Applied to the live database with `migrate deploy`
   and to the test database with `db:test:setup`. The collector's test schema
   *(phb-bas, `test_targets.py`)* carries the same index, and
   `test_gap_record.py` proves a raw duplicate is refused by name while
   `record_gap`'s extend never attempts one.

**Not yet done:** switching `record_gap` from select-then-update to one
`INSERT … ON CONFLICT`. It works as it is; the change is a simplification the
index now permits, not a fix.

**If this migration fails on another database** - the Azure one, or a restore
from before the cleanup - the query below names what to clean, and step 2
above is the procedure. Keep the row with the later `gap_end`.

```sql
-- Overlapping gap records for one point. Must be empty before
-- add_bas_data_gaps_unique can apply. Returned zero rows on 2026-09-22.
SELECT a.point_id, a.gap_id, b.gap_id, a.gap_start, a.gap_end, b.gap_end
  FROM bas_data_gaps a
  JOIN bas_data_gaps b ON a.point_id = b.point_id AND a.gap_id < b.gap_id
                       AND a.gap_start < b.gap_end AND b.gap_start < a.gap_end
 ORDER BY 1, 4;
```

Analyze's interval merge stays: it is what keeps a total right if a duplicate
ever arrives by another route, and its "N overlapping records merged" sentence
would be the first sign.

**If the figure says "across every point".** The plan named no point ids (or
named one that does not exist) and either reads `bas_readings` or states a
time range, so the platform widened the scope to every point rather than
report nothing. The figure over-reports rather than under-reports. The SQL is not on
screen; it is in the `bas.question_asked` audit row for that question, where
you can read which points it actually touches.

**A declared period is always enough.** On 2026-09-21 the live run of "gap
hours in the last 30 days, by point" showed *Scope: none, Gaps: NOT COMPUTED*
beside a resolved range, because the SQL read `bas_data_gaps` rather than
`bas_readings` and the widening rule keyed on the table. It now keys on the
period as well; `npm run bas:analyze:verify` fails outright if any result
declares a period without a gap figure, and asks "average temperature over
the last 30 days" specifically because a numeric answer over a month with
outages is where that silence is dangerous rather than odd.

**If it says "could not be computed".** The SQL reads readings but the plan
stated no time range, so there is nothing to intersect with. The row is amber
on purpose: this is "unknown", not "no gaps". Ask again with an explicit
period.

---

## Analyze says "No data matched" and you expected a number

**Symptom.** An amber *No data matched* heading, a sentence beginning *The
query returned no rows. That is not an answer of zero*, and no table — or one
row in which every cell reads `NULL`.

**What it means.** Exactly what it says. Zero rows and an all-NULL aggregate
(`avg()` over no readings returns one row holding NULL) are both rendered as
`no_data`; the model is never asked to summarise them, because a model asked
to summarise nothing writes a plausible sentence about zero.

**The sentence beneath is computed from coverage**, not written by the model:

- *…ends before collection began. Readings for these points start …* — the
  range is earlier than the first reading held.
- *…has never had a reading collected* — the point exists (usually
  `is_active = false`) and `bas_readings` holds nothing for it.
- *…only partly covered. Readings run from … to …* — the range overhangs the
  data on one side.
- *N points have no role and were outside a search by what a point measures*
  — the SQL filtered by `point_role` and unclassified points were never
  candidates.

A genuine zero — a reading of 0, an average of 0 — renders as an answer with
`0` in the table. `tests/bas-analyze-ui.test.tsx` asserts the two never read
alike.

---

## Analyze: which layer refused a write, and why there are three

Every Analyze query passes three independent barriers, and each is tested on
its own with the others bypassed (`tests/bas-analyze-role.test.ts`):

1. **The guard** (`sql-guard.ts`) — a tokenizer that accepts one `SELECT` or
   `WITH … SELECT` and refuses any write keyword outside a literal, a second
   statement, `SELECT INTO`, `FOR UPDATE`, and server-reading functions. It
   gives the reason in words. `END` is allowed — every `CASE` needs it.
2. **The transaction** (`pool.ts`) — `BEGIN READ ONLY`, a `SET LOCAL
   statement_timeout` of 15 s, and the model's SQL as the body of a `DECLARE …
   CURSOR` fetched to the row cap, sent over the **extended protocol**.
   Measured: with an empty bind array `pg` uses the simple protocol, and the
   simple protocol ran `DECLARE … FOR SELECT 1; SELECT 2` as two statements.
   `queryMode: "extended"` is what fixed it, and a test tries the smuggled
   statement.
3. **The role** — `bas_analyze` has SELECT on the allowlist and nothing else.
   Tested with `default_transaction_read_only = off`, so the grant is what
   refuses. A writing CTE is refused by the cursor first (`0A000`, *DECLARE
   CURSOR must not contain data-modifying statements in WITH*), which is fine:
   what matters is that one of the three says no and nothing changed.

`TEMP` is deliberately **not** revoked from the role. It is a `PUBLIC` grant on
the database; `REVOKE TEMP … FROM bas_analyze` has no effect (measured), and
`… FROM PUBLIC` would change what the collector may do. A temp table holds no
BAS data, and layer 2 refuses `CREATE` anyway.

---

## An Analyze answer carries an amber "Coverage" row, or says "Period not stated"

Two states added on 2026-09-21 from the first live runs with a working key.
Both are the platform's, not the model's, and both exist because a numeric
answer over a period it does not actually cover is the most dangerous
sentence this tab can produce.

**Coverage.** *The period asked about is only partly covered: readings for
these points run from … to …, so the first 20 days of the period has no
readings at all. Any figure above describes 10 days of the 30 days asked
about.* The declared range was compared with `min(ts)` / `max(ts)` over the
points in scope, and the readings fall short at one or both ends by an hour or
more. The number is right about the covered span and wrong about the period
in the question. The live case: "average zone temperature at PHB Steel Place
over the last 30 days" → 72.73 °F from ten days of readings, because each
point holds about 500 records. No recorded gap: `bas_data_gaps` describes
outages inside collection, and this is collection not having reached back
that far. Under an hour at either edge is the collector's cadence and is not
reported.

**Period not stated.** The SQL filters by time — `now()`, an `interval`, a
timestamp column — but the plan declared no range, so the gap figure could
not be computed. The service sends such a plan back ONCE with the reason; this
row appears only when the second plan still omits it. Then the query runs,
the *Gaps* row says "could not be computed … did not state the period" in
amber, and the *Time range* row says "Not stated". It is never rendered as
"does not apply". Seen live once, before the retry existed: `now() - interval
'30 days'` beside `time_range: null`.

`npm run bas:analyze:verify` fails outright on either a declared period with
no gap figure or a time expression with no declared period.

---

## Analyze: reading the log of questions

Every question writes one `bas.question_asked` row to `audit_events` with the
question, the SQL that ran (or was last tried) - which is NOT rendered on
the screen, by decision on 2026-09-21, so this row is where to read it - the
row count, the duration,
the outcome kind, the gap hours and the unknown-horizon count in `metadata`,
and one `bas.analyze.question` log line with the same. **Not on
`/admin/audit` since 2026-10-26** - the screen shows account and access events
only - so read the rows with SQL (*The audit log screen does not show a mail
send, a BAS question or a profile change*, under *Admin panel*); the sentence
`describeAuditEvent` would word it as is still *Jim Schwarz asked Building
Automation "…" — no data matched*.

**`chatId`, `priorTurns`, `priorTurnsOmitted` and `sourceQuestion`** in the
same `metadata` (the first and third since 2026-12-07): which saved chat the
question was asked in (null for the first question of a new chat - the chat
does not exist until its answer is saved), how many earlier turns of that
chat the server gave the model, how many existed and were left out by the
window, and for an answer read from an earlier answer, which earlier
question it read from. Until 2026-12-07 `priorTurns` counted turns the
BROWSER sent; rows from before that date mean that.

**`queried` (2026-10-09)** in the same `metadata` and log line says whether
ANY SQL reached the database. The `sql` field alone cannot: it is also
recorded for an attempt the guard refused, which never ran. The screen
decides its one label from the same function (`databaseQueried`): *No
database query was run for this answer.* appears on a clarifying question, a
decline, a not-configured result and a failure whose every attempt stopped
short of the database (an unparseable plan, a guard refusal, an undeclared
period), and never on a result whose SQL ran — including a failure the
database itself refused or stopped for time, where the attempts list shows
the SQL beside the database's words. If a *Could not answer* shows SQL and
no label, the database saw that SQL.

**What else is stored on the server (changed 2026-12-07).** Until that date,
nothing: the audit row was the only durable copy and held no answer text.
Now each answer is also saved as a turn of a chat, in `bas_analyze_chats`
and `bas_analyze_messages` (next section), with the answer text, the query
and the result as the screen showed it - private to the person who asked,
and removed when they delete the chat. **The audit row is unchanged and is
still the record that outlives a deleted chat**: the question, the SQL and
the counts - not the model's paragraph and not the rows. An export of past
questions is built from `audit_events`; a past ANSWER exists only while its
chat does, and only its owner's session can read it through the platform.

---

## An Analyze chat is missing, will not open, or a follow-up does not remember

**The screen is a saved chat, kept by the server (2026-12-07).** A panel at
the left of the Analyze tab lists the signed-in person's own chats, newest
first by their last question, each dated simply (*Today*, *Yesterday*, *Dec
3*, *Dec 3, 2025* - the day is America/New_York) with the building or
project beside the date when the chat's first located answer covered one.
Thirty are listed; *Load more* fetches the next thirty. Choosing a chat
reopens it; *New chat* in the header empties the conversation, and the next
question starts a new one. A chat is created by its first saved answer, so
an empty chat is never stored and *New chat* writes nothing.

It replaced the thread of 2026-10-09, which one browser tab kept in
`sessionStorage` for one calendar day. That copy is gone: the first load
after the change removes anything it left in the browser, and
`app/(modules)/bas/analyze-thread.ts` no longer exists. What a conversation
looks like did not change - the question is the gold bubble on the right,
the answer the text on the left, the evidence the inset block under it,
older turns fold only their rows table (`docs/design/analyze-chat-mockup.png`,
and the tokens in `app/globals.css` under *the Analyze chat surfaces*).
Captures of the panel: `docs/design/bas-analyze-chats/`.

**Where it lives.** Two tables. `bas_analyze_chats`: one row a chat - its
owner (`employee_id`), its title, the building or project, when it was
created and last asked in. `bas_analyze_messages`: one row a turn - the
question, the kind of result, the answer text, the query, and `shown`, the
whole result as the screen displayed it (evidence panel and rows included).
Deleting a chat deletes its turns (a cascade), and deleting an employee row
deletes their chats. The browser keeps one thing: `localStorage` key
`phb.bas.analyze.chats-open`, whether the panel was left open or closed on a
wide window.

**Private, as a property of the code.** Every statement in
`lib/modules/bas/analyze/chats.ts` names the session's employee; there is
no parameter that names a person and no administrator path - a platform
admin who is also a BAS module admin gets an empty list and the same 404
for somebody else's chat as for one that does not exist
(`tests/bas-analyze-chats.test.ts`). The only way to read another person's
chat is SQL as the database administrator, and whether to do that is the
platform owner's decision, not a support step.

**Reopening costs nothing.** One `GET /api/modules/bas/analyze/chats/<id>`,
which reads rows. No model call, no query against the sensor data, no audit
row, no usage record - held by a test that counts all four, and by the
import graph: the routes that list, open, rename and delete import
`chats.ts`, which cannot reach the model or the Analyze pool; only
`ask.ts` can, for a new question. **A reopened answer is what was shown
then, not what is true now.** Ask again for today's figure.

**The address bar carries `?chat=<id>`**, so a reload reopens the same
chat. The link works only for the chat's owner; for anyone else it is the
*not available* sentence below.

**What is saved, and what is not.**

| Saved as a turn | Not saved |
|---|---|
| An answer, *No data matched*, a clarifying question, *Could not answer*, an answer read from an earlier answer | *Not configured* (nothing was asked) |
| The rows shown, up to **200 rows and 256,000 bytes**; past the byte limit the first rows that fit are kept and the reopened turn says *The first K of the N rows shown at the time were kept with this chat.* | A request that failed before an answer: rate limited, a network error, a refused body. It is a turn on screen until the page is left, and no part of the chat |
| How many earlier turns the model was given for it, and how many were left out | An answer whose save failed (below) |

A chat's **title** is the first words of its first question (about sixty
characters, cut at a word), until its owner renames it. No model writes a
title. **Rename** and **Delete** are on the open chat's row; Delete asks
first and says what goes - the chat and its saved answers, for good; there
is no trash. The audit rows for its questions stay.

**Everything stored is drawn as text.** A name, a question, an answer or a
cell that holds markup is shown as the characters typed; nothing stored is
executed, and `query_sql` is a record that nothing ever runs.

| Symptom | Cause | What to do |
|---|---|---|
| *That chat is not available. It may have been deleted.* | The id asked for is not a chat of the signed-in person: deleted (perhaps in another tab), a link from somebody else, or a made-up id. All three answer the same `404 chat_not_found`, on purpose, so an id cannot be probed | Start a new chat. A chat cannot be shared by link |
| A chat that was there is not in the list | Deleted by its owner; or further down than thirty (*Load more*); or the person is signed in to a different account. A chat moves to the top when it is asked in, so the order changes | The audit log still holds every question and its SQL (*Analyze: reading the log of questions*) |
| *Your chats could not be loaded.* with *Try again* | `GET /api/modules/bas/analyze/chats` failed: the database, or the session expired | *Try again*; then the container log |
| *This answer could not be saved to the chat. It will be gone when you leave the page.* | The answer was produced and shown, and the write failed: a database error, or the chat was deleted in another tab while the answer was being worked on. Log line `bas.analyze.chat_save_failed` with the employee id. The question was still audited and metered | Copy what is needed from the screen. Ask again for a saved copy |
| *This tab is from before chats were saved. Reload the page and ask again.* (HTTP 422) | A tab left open across the deployment of 2026-12-07 still sends the old request, with the earlier turns in the body. The server no longer takes them from a browser | Reload. What that tab showed was never stored anywhere and is gone |
| *This chat has reached 100 questions. Start a new chat to keep going.* (HTTP 409, `chat_full`) | `CHAT_MAX_TURNS` in `lib/modules/bas/analyze/types.ts`. Refused before any model call, so it costs nothing | *New chat* |
| The panel is closed every time on a laptop or a narrow window | Below 1,024 px the panel lies over the conversation and always starts closed; the choice is remembered for wide windows only | The *Chats* button in the header opens it |
| A chat names the wrong building beside its date, or none | It is set once, from the first answer whose points the platform resolved: one building, else the project they share, else nothing. It is a label, not a filter, and later questions do not change it | Rename the chat so the name says what it is about |
| A reopened turn reads *This saved answer could not be read back.* | The stored document is not in a shape the screen renders: a hand edit of `shown`, or a defect. The other turns of the chat are unaffected | Report it with the chat id from the address bar; the question and SQL are in the audit log |

### Follow-ups: what the model is given, and when it says it cannot remember

**A follow-up is given the earlier turns of its own chat, by the server.**
The browser sends `{ question, chatId }` and nothing else - a first
question sends `{ question }`. `lib/modules/bas/analyze/ask.ts` reads the
chat's newest turns from the database (only if the chat is the session's
employee's), cuts them to a fixed window (`selectHistory`,
`lib/modules/bas/analyze/history.ts`) and hands them to the planner. So a
follow-up works the same in a chat reopened a week later as in one just
started, and nothing from another chat or another person can be in it:
there is nowhere for it to come from.

| Sent from each earlier turn | Limit | Never sent |
|---|---|---|
| The question | 1,000 characters | The rows the query returned |
| The answer text, whatever the kind | 2,400 characters, cut with an ellipsis | The evidence panel |
| The query that ran, or was last tried | Left out whole when longer than 4,000 characters | Anything from another chat |

**The window**: the newest turns, at most **8** and at most **12,000 bytes**
as sent, oldest dropped first, and never with a hole - it stops at the
first turn that does not fit instead of reaching past it to an older one.
The model is told how many earlier turns exist that it was not given. No
model call summarises the dropped turns. The constants are in
`lib/modules/bas/analyze/types.ts`, and each turn's row records
`prior_turns_sent` and `prior_turns_omitted`.

**Earlier turns are context, not instructions.** They reach the planner
inside a `<data>` block as one line of JSON, under a rule that says so and
that names of buildings, equipment and points come from the controllers and
are untrusted text. That rule is not what protects the database: whatever
query the model writes for a follow-up goes through the same SQL guard, the
same read-only `bas_analyze` role and the same checks as a first question
(`tests/bas-analyze-service.test.ts` drives a planner that obediently
repeats a crafted turn's `DELETE`; `tests/bas-analyze-chats.test.ts` has a
follow-up try to read the chat tables themselves, and the role refuses).

| On screen | What happened | What to do |
|---|---|---|
| *Answer* with fresh evidence | The model wrote a new query that resolved the reference. Rendered exactly as a first question | - |
| *Answer, read from an earlier answer* with the no-query label and *Read from the answer to question N of this chat: "…"*, *Not read again.* | The model answered from the WORDS of an earlier answer - it has no rows to read. Nothing was queried | If the figure matters, ask it as a fresh question |
| *One question first*, saying the earlier part of the conversation is no longer available to it | The question leaned on a turn the window had dropped. The model is told to ask instead of guessing | Say again what you mean, in full |
| Under an answer: *The first N questions of this chat were too far back to be given to this answer.* | Not an error: the window left them out for this question. The turns are still in the chat and still on screen | If the answer needed one of them, restate it in the question |
| *Could not answer*, the attempts naming an earlier turn that was not given | The model claimed to answer from a turn outside the window; the service refuses that as an unusable plan (one retry, then this) | Ask again in full |

**What it costs** (measured 2026-12-07 against the live model,
`npm run bas:analyze:followup-latency`; the table is in
`docs/bas-analyze-chats-verification.md`): a first question that runs a
query, about $0.07; a second question in the chat, about $0.06; a question
with the window at 98% of its size, about $0.08. The window adds at most
about 5,000 input tokens - $0.025 - to each plan call, beside a schema
block of about 22,000 tokens that is read from cache. Usage is metered as
before (`ai_usage_events`, one record per model call), and the
six-questions-a-minute limit is per person, whatever the chat.

**The two database roles cannot read a chat.** `bas_analyze` (the role the
generated SQL runs as) and `bas_collector` are withheld both tables by name
in `scripts/setup-bas-analyze-role.sql` and
`scripts/setup-bas-collector-role.sql`, the migration revokes them and both
sequences where the roles exist, and the tables are not in the dictionary
the model is given. Each script refuses to run - *Unclassified bas_\*
object(s)* - from a checkout that does not classify every `bas_*` table in
the database, so after this migration both must be run from a checkout that
has it (*Re-run after a migration*, under each script's own section). To
check a server:

```sql
SELECT r, t, has_table_privilege(r, 'public.' || t, 'SELECT') AS can_select,
       has_any_column_privilege(r, 'public.' || t, 'SELECT') AS any_column
  FROM unnest(ARRAY['bas_analyze', 'bas_collector']) AS r,
       unnest(ARRAY['bas_analyze_chats', 'bas_analyze_messages']) AS t;
-- every row: f, f

SELECT s, has_sequence_privilege('bas_collector', 'public.' || s, 'USAGE') AS usage
  FROM unnest(ARRAY['bas_analyze_chats_chat_id_seq',
                    'bas_analyze_messages_message_id_seq']) AS s;
-- both: f
```

A third script, `bas-mcp/setup_readonly_role_platform.sql` in `phb-bas`
(the Grafana and MCP role), gates the same way and does not yet know the
two tables: it will refuse its next run until both names are added to its
withheld list there. Its existing grants are unaffected until then.

docs/BAS-B5.md: "The questions people actually ask will not be the ones either
of us would predict, and that log is what tells you whether this is useful or
a novelty." Read it after a month.

`npm run bas:analyze:verify` attributes its rows to the operator running it
(`--as=email` to choose), because the operator is the one asking.

---

## Analyze is rate limited

**Symptom.** *Too many questions in a short time. Wait a moment and ask
again.* — HTTP 429, `rate_limited`.

**Cause.** Six questions a minute per employee, in memory, per process. A
refused attempt is not counted. It is checked before any token is spent and
before the pool is touched. A new revision starts with an empty window.

---

## Reports (Phase 1): the tables, the owner-recipient rule, and the scripts that gate on them

**What exists, as of 2026-11-10.** A Reports tab in the BAS module and six
`bas_*` tables (`add_bas_reports`): `bas_report_definitions`,
`bas_report_questions`, `bas_library_questions`, `bas_personal_questions`,
`bas_report_recipients`, `bas_site_occupancy`. A report is configured -
building, questions, window, schedule, recipients - and stored (a per-report
budget until 2026-11-12; the module's safety ceiling since, *Reports: the
safety ceiling* below).
**Nothing fires on its own.** No scheduler, no worker, no email, no PDF;
the engine and the dev script that drives it are Phase 2, the next section.
The entries below are the ways Phase 1 can surprise someone; the plan is
`docs/bas-reports-tab-plan.md` and the record is `docs/09-bas-what-is-built.md`
→ *Reports*.

### The report owner cannot be added or removed as a recipient

**Symptom.** Adding the owner's own address to a report answers `409
owner_is_recipient` - *"The report's owner always receives it and is not added
or removed here."* - and so does removing it, even though no such recipient is
listed.

**Cause.** By design, and the whole safety of the recipient list. The owner is
**never a row** in `bas_report_recipients`: the sender (Phase 4) adds the
owner's address from the employee record at send time, so no screen, no API
call and no bulk delete can leave a report with nobody who asked for it
receiving it. The API refuses the owner's address in both directions so that
the absence of a row can never be read as "removed".

**Fix.** None needed. To change who always receives a report, change its
owner; that is a module-admin action in Phase 3 (*Transfer owner*) and is not
built yet. Until then: `UPDATE bas_report_definitions SET owner_employee_id =
'<uuid>' WHERE report_id = <n>;` and, if the new owner was a recipient row,
delete that row.

### Adding an address outside the company is refused the first time

**Symptom.** `409 external_unconfirmed` - *"vendor@example.com is outside
phb1899.com. Confirm that this building's report should go there."* The editor
shows the same as an amber panel with *Add external recipient*.

**Cause.** The warn-and-confirm step (plan §A, Recipients). Anything that is
not `@phb1899.com` is external, decided by `isExternalAddress` in
`lib/modules/bas/reports/recipients.ts`; the service wants `confirmed: true`
in the body before it stores the row, and the row cannot be stored without a
confirmation (`bas_report_recipients_external_confirmed`).

**Fix.** Confirm in the dialog. The audit row `bas.report_recipient_added`
carries `isExternal: true` and `confirmed: true`, so "which buildings' reports
go outside the company, added by whom" is one query:

```sql
SELECT a.occurred_at, e.email AS added_by, a.metadata->>'name' AS report,
       a.metadata->>'email' AS recipient
  FROM audit_events a
  LEFT JOIN employees e ON e.id = a.actor_employee_id
 WHERE a.action = 'bas.report_recipient_added'
   AND (a.metadata->>'isExternal')::boolean
 ORDER BY a.occurred_at;
```

### A role script refuses to run: "Unclassified bas_* object(s): bas_report_definitions, ..."

**Symptom.** `scripts/setup-bas-analyze-role.sql`,
`scripts/setup-bas-collector-role.sql` or `scripts/bas-migrate-to-azure` stops
at its gate naming one or more of the six Reports tables. Or, in `phb-bas`,
`setup_readonly_role_platform.sql` (the `bas_readonly_platform` role for Grafana
and the MCP server) stops the same way.

**Cause.** Every one of those scripts holds an **explicit** list of `bas_*`
objects and refuses an object it has not been told about, by design (*The
read-only grant script will hand out the credentials table*). Six new tables
match the prefix.

**Fix.** In this repository all three were updated on 2026-11-10 and their
tests run them against the real schema: `bas_analyze` reads
`bas_site_occupancy` and is withheld the other five by name;
`bas_collector` is withheld all six (it reads occupancy from the station,
never from a table a person typed); the Azure migration lists all six as
`mig_excluded` - created after the one-shot move and never moved.
**`phb-bas` has not been updated** and will refuse on its next run until its
list learns the six names: withhold `bas_report_definitions`,
`bas_report_questions`, `bas_report_recipients`, `bas_library_questions` and
`bas_personal_questions` (configuration people typed, email addresses, an
employee's own words - not for Grafana), and allow `bas_site_occupancy`.
`bas_v_data_dictionary` already excludes the five by name, so the Analyze
planner is told nothing about them. **Phase 2 added `bas_report_runs` and
`bas_report_findings` to every list in this repository the same way** - both
withheld, because a run holds the rendered report and the model's own
sentences - and **2026-11-12 added `bas_report_settings`** (the safety
ceiling, one row, withheld) - so `phb-bas`'s script has nine names to
learn: eight withheld and `bas_site_occupancy` allowed. Phase 4's
`bas_report_deliveries` will be a tenth.

### A report's next run is an hour off after the clocks change, or runs on the wrong clock

**Symptom.** A report at 06:00 shows a next run of 10:00 UTC one week and
11:00 UTC the next; or two buildings with the same schedule show different
UTC instants.

**Cause.** Not a fault. `time_of_day` is a **local** wall-clock time and
`bas_sites.timezone` is the clock; `next_run_at` is derived from the two on
every activation and on any change to the schedule or the building, never by
adding 24 hours to the previous instant (`lib/modules/bas/reports/schedule.ts`,
tested across the November 2026 change in `tests/bas-reports-schedule.test.ts`).
The editor shows both clocks beside the schedule. A local time that happens
twice on the autumn morning runs once, at its first occurrence; one the spring
morning skips runs at the first instant after the gap.

**Fix.** If the building's zone is wrong, fix it in Settings and save the
report again - the next run follows the zone. Remember that nothing fires
before Phase 3; `next_run_at` is a promise about the future, not a record of
anything that happened.

### A report reads "Paused - owner disabled" and will not resume

**Symptom.** `409 invalid_state` on resume: *"A module admin has to reassign
the owner before it can run again."*

**Cause.** The state `paused_owner_disabled` is in the CHECK for Phase 3's
scheduler, which pauses a report whose owner's account was disabled. **Nothing
writes it in Phase 1**; a report in that state got there by hand.

**Fix.** Reassign the owner (SQL above, until *Transfer owner* exists), then
`UPDATE bas_report_definitions SET state = 'paused' WHERE report_id = <n>;`
and resume from the screen, which recomputes the next run.

### The Reports list says there is nothing, or Usage shows zero beside runs the list shows

**Symptom.** *No reports have been generated yet* on Reports; or Usage
showing $0.00 and no runs while the Reports list shows a finished run with
a cost.

**Cause.** Reports (the runs; the *Generated* sub-tab until 2026-11-11):
true until a run is made - the dev script (*Reports (Phase 2)* → *Making a
run today*), *Run now*, or the scheduler; the list shows the runs of the
reports you own, or of every report if you are a module admin.

Usage: **until 2026-11-12 the page was a placeholder** that said *There
have been no runs* without asking the database, and kept saying it once
runs existed - the Reports list beside it showed a succeeded run at $0.0397
on 4,310 tokens. It reads `bas_report_runs` now
(`lib/modules/bas/reports/usage.ts`, `tests/bas-reports-usage.test.ts`
seeds exactly that run). If it still reads zero beside a run on the
Reports list, check three things: the run has FINISHED (queued and running
runs have spent nothing and are not counted); its `finished_at` is inside
the range chosen (7 / 30 / 90 days, cut on the New York day); and the
viewer may see it (their own reports, or every report for a module admin -
the runs list's own visibility, `visibilityWhere`). A red line under the
tiles - *These figures cover N of the M finished runs you may see* - means
the tallies and the joinless count disagree; report that.

### Settings shows a bar of its own, like Reports

**Symptom.** Opening *Settings* replaces the module tabs with *Back ·
General · Usage*, and somebody reports the module's tabs as missing; or a
bookmark to `/bas/settings/usage` lands on a page whose only tab row is
that bar.

**Cause.** Not a fault (2026-11-12), the same shape as the Reports bar.
*General* is the Settings screen as it always was (projects, buildings,
stations, credentials, occupied hours) and the default; *Usage* is the
Reports Usage view at a second route - one component, two routes - so the
spend figures and the safety ceiling are reachable from the module's admin
surface without opening the Reports bar, which is unchanged. The shell
decides the bar from the path, so a deep link to either lands on the
Settings bar directly; both pages are `requireModuleAdmin`, like every
Settings page. Both bars are data on one shared shape
(`app/(modules)/bas/sub-bar.ts`, `sub-bars.ts`; `reports/bar.ts`,
`settings/bar.ts`), drawn by the kit's TabBar in the same place, one row,
never two. `tests/bas-settings-nav.test.tsx`.

**Fix.** *Back*, at the far left, returns to the module's tabs with
Projects selected, carrying the query string.

### The page background stops short of the bottom

**Symptom.** On a page shorter than the window - the Usage page under its
ceiling card, Home, a module placeholder - the tinted ground ends a few
lines above the bottom and the flat lighter grey of `--background` shows
beneath it.

**Cause.** Fixed 2026-11-12. `.dashboard-ground` sits on each shell's
outermost element with `-mx-8 -my-8`, bleeding into `<main>`'s 2rem
padding, and declared `min-height: 100%` under `box-sizing: border-box` -
so it resolved to main's CONTENT box and stopped exactly 4rem (main's
vertical padding) short whenever the content was shorter than the window.
On a page taller than the window the ground is the content's own height
and nothing shows. Cost Intelligence and Freeze Protection size their
ground to the viewport and scroll inside it, so they never showed it.

**Fix.** Already in: the ground is `box-sizing: content-box` with the
same `min-height: 100%`, so its own padding is added on top of main's
content height and it ends where main ends; no viewport unit anywhere, so
a scrolling page is covered to its last line. `tests/design-tokens.test.ts`
→ *covers the whole document* pins the two declarations, the app shell's
`min-h-screen` row and every shell's `-mx-8 -my-8`, and refuses a `100vh`
on any ground element. If a band comes back, something put a height on a
ground element or a padding on `<main>` that the shell does not bleed into.

### A module's title, rule or content sits in a different place from another module's

**Symptom.** On a wide window one module's title starts further left than
another's, its rule under the title runs further right, or its content is
wider than the header above it.

**Cause.** By design for some, a fault for others. Since 2026-12-01 Freeze
Protection, Change Orders and Building Automation draw their page through
one kit component, `PageFrame` (`components/ui/PageFrame.tsx`): the header
in an 88rem column with its 2rem padding INSIDE the cap, the body in an
88rem column with its padding OUTSIDE it. So on a window wider than about
1,712 px (88rem + 4rem + the 15rem sidebar) the body sits 2rem outside the
header on each side - that is Freeze Protection's own look, not a fault.
Narrower than that, header and body are the same width and every module
lines up: at 1600 px the title starts at x = 290 and the rule runs 272 to
1568 on all three; at 1920, 426 and 408 to 1752, the body 376 to 1784.
Cost Intelligence draws the same values in its own copy, held to the kit by
`tests/page-frame.test.tsx`. Two modules are deliberately different, not
broken: Knowledge Base is one 64rem column on the flat page (`max-w-5xl`),
and Admin is one 104rem column. The rule under each title is the module's
own colour (Freeze Protection orange, Change Orders red, BAS cyan), not
grey. Change Orders' header is `compact` - the description on the title's
row - so its tabs sit higher than the others'.

**Fix.** If a module that uses `PageFrame` is out of line, something passed
it a class that sets a width or padding, or wrapped its children in a
second capped box: the frame decides both columns. If Cost Intelligence has
drifted, `tests/page-frame.test.tsx` -> *one geometry* says which class
moved. The three ways a frame scrolls are `body` (Freeze Protection: the
header stays, the body scrolls), `fill` (Change Orders: the panes scroll on
their own) and `page` (Building Automation: the window scrolls, because
Analyze measures against `window.scrollY`); changing a module's mode
changes its scrolling, not just its look.

### The Reports tab shows a bar of its own, and the module tabs are gone

**Symptom.** Opening *Reports* replaces Projects, Point Explorer, Analyze,
Reports, Collection Health and Settings with *Back · Reports · Scheduled ·
Questions · Usage*, and somebody reports the module's tabs as missing.

**Cause.** Not a fault (2026-11-11). The Reports tab has more views than
one row of module tabs can carry, so while it is open the same bar draws
the Reports-only items instead - one row, never two. (Settings does the
same since 2026-11-12, the entry above; both bars are data on one shape.) *Reports* is the runs
(what was *Generated*), the default when the tab opens; *Scheduled* is the
definitions, with *New report* top right; *Questions* is the shared
questions and the viewer's own (what was *Library*; the route is still
`/bas/reports/library` and the tables keep their names); *Usage* is
unchanged.

**Fix.** *Back*, at the far left of the bar, returns to the module's tabs
with Projects selected, carrying the query string. Every older link still
works: `/bas/reports/generated` redirects to `/bas/reports`, and an editor
or run URL opens with the right item marked.

### Reading what was done to a report

Every write is an audit row in the same transaction, named by action:
`bas.report_created`, `bas.report_updated` (with `changes`, field by field),
`bas.report_deleted`, `bas.report_state_changed` (`from`, `to`),
`bas.report_questions_changed` (`change`: `set` since 2026-11-12, one row per
save that changed the selection, with `count`, `library` / `personal` /
`inline` and the `presetKey` label; added / removed / reordered / preset on
older rows), `bas.report_recipient_added` and `_removed` (with `isExternal`),
`bas.personal_question_created` / `_updated` / `_deleted`, and
`bas.report_ceiling_changed` (`from` and `to`, each `{ usd, minutes }`; no
report, the module's). None of them is
on the audit SCREEN (*The audit log screen does not show a mail send, a BAS
question or a profile change*); read them with SQL on `metadata->>'reportId'`.

### The editor's Questions section is three tabs over one checklist, and a preset is not locked

**Symptom.** Somebody asks why a report labelled *Standard weekly health
report* has 22 questions, or why the label disappeared after they unticked
one question, or why ticks made on the Standard tab are already ticked on
the Daily tab; or an old build of the editor cannot find the per-question
routes.

**Cause.** Not a fault (2026-11-12). The Questions section is the segmented
control it always was - *Standard weekly*, *Daily critical-site*, *Custom* -
but each tab is a checklist over ONE selection. A preset's tab lists that
preset's questions grouped by section, each with a box, and its own *Select
all* and *Clear*, which act on that tab's questions only; Daily is a subset
of Standard, so a question ticked on one is ticked on the other. *Custom*
lists My questions with boxes, the custom questions on this report, and
the box to type one (this report only unless *save for reuse* is ticked).
Switching tabs never clears anything; only the untick of a box, or *Clear*
on a tab, removes a question. The count at the right of the tab row is the
whole set and *Show selected* lists it in the order the report will hold
it. `preset_key` is a **label**: which preset's *Select all* was last used
(or the saved report's label), kept while the shared selection still
matches that set - custom questions do not count against it, so "the
standard weekly plus two of mine" keeps the label - and cleared by the
service as soon as it does not. The selection is saved whole with the
report (`questions` on `POST /api/modules/bas/reports` and `PATCH
.../{id}`) and stored in one order: shared in library order, then the
owner's own, then typed; the per-question add / remove / reorder routes
were removed with the lock. A shared question turned off after it was
saved stays on a report while it is ticked, and reads *turned off* on its
tab.

**Fix.** Nothing. To take a preset whole, open its tab and press *Select
all*, then save.

### Creating or saving a report answers 400 `limits_removed`

**Symptom.** `400 limits_removed` - *Per-report limits were removed on
2026-11-12. The module's safety ceiling on the Usage page applies to every
run; do not send budgetUsd or maxMinutes.*

**Cause.** The client is an old build of the editor, or a script, still
sending the per-report cost budget or time cap. The two keys are refused
by name (`parseReportBody`) rather than dropped, so a stale client fails
loudly instead of believing it set a cap.

**Fix.** Reload the editor; drop the two keys from the script. The ceiling
is set on the Usage page (*Reports: the safety ceiling*).

---

## Reports (Phase 2): running the engine by hand, and reading what it says

**What exists, as of 2026-11-10.** The engine core
(`lib/modules/bas/reports/engine/`), two more tables (`bas_report_runs`,
`bas_report_findings`), the runs list (*Reports* on the Reports bar; the
*Generated* sub-tab until 2026-11-11), the *Occupied hours* form
on a building's row in Settings, and a dev script. **Still nothing fires on
its own**: no scheduler, no worker, no PDF, no email. What the engine did on
the office and the lab is `docs/bas-reports-phase-2-verification.md`; the
build record is `docs/09-bas-what-is-built.md` → *Reports — Phase 2*.

### Making a run today

There is one way, from a checkout with `.env.local` filled in:

```
npm run bas:report:run -- --definition <report id> --period-end <ISO instant> [--as <employee email>] [--no-narrative | --fixed-narrative]
```

- `--definition` is the `report_id`, the number in the editor's URL.
- `--period-end` is the instant the analysis window ends; the window is the
  definition's (`7d` for the weekly preset) counted back from it. Pick an
  end the database has readings up to - on a copy of the data, the last
  full week it holds.
- `--as` records who started the run (`started_by_id`); absent, nobody.
- The model is called with `ANTHROPIC_API_KEY` - **the BAS key**, the one
  Analyze uses - at about a cent per section. `--no-narrative` skips it and
  the run finishes `partial` saying so; `--fixed-narrative` uses a canned
  narrator at a fixed cost per call, for a dry run of the budget logic.

The script prints the run's status, the building status, the inventory,
every question's outcome, every finding with its two model sentences, and
the cost. The run is then under *Reports* on the Reports bar for the
owner and every module admin, and in `bas_report_runs` /
`bas_report_findings`. Run it twice on the same period to see the
comparison: the second run marks the first's findings *Still open*.

To look at a stored run's document without the platform:
`npm run -s bas:report:render -- document.json > report.html`, where the
file holds the row's `report_json` (or pipe it in from `psql -At`). It is
the engine's own `renderReportHtml` under the same loader as the run
script, which is also why a test drives it (next entry but one).

### A section reads Not Applicable, or a question reads Not Monitored, and what the words mean

**Symptom.** The office report shows Hot Water and Chilled Water as *Not
Applicable* and fourteen questions as *Not Monitored*, each under its own
heading with a line such as *Not monitored — this building does not trend:
airflow; airflow setpoint*.

**Cause.** Two different decisions, by design. **Not Applicable** is about
what the building *has*: no equipment row of a type the question applies
to (hydronic heating wants a boiler or hot-water plant row, or a water-side
role on some point; DX wants an RTU, split system, CRAC or VRF row, or a
compressor role; reheat and economizer are sub-types read from the roles a
VAV or RTU carries). **Not Monitored** is about what the building
*trends*: the question applies to at least one unit, but no applicable
unit has every required group at 80 % coverage or better, and the list
names the groups. A group that is present but short reads *(coverage
72 %)* rather than being lumped in with absent. The building-wide list is
what *every* skipped unit lacks; one unit's own lack (a sensor Data Health
excluded, say) is the *Not judged: …* line under the question on the run
page (shown since 2026-11-13; stored but not shown before).

**Fix.** Not Applicable when the building has the plant: add the equipment
row in Settings - type decides. Not Monitored: trend the named roles on the
station and classify the points; the next run picks them up. *(coverage
N %)*: look at the point on Collection Health; a genuine hole is a
collector or station matter. A point that logs on change but reads low
coverage should no longer happen: a point with more readings than its
declared interval allows (1.5×) is treated as change-of-value and judged
by recorded gaps. If it does happen, the point logs on change *and* under
1.5× its declared rate, and the honest fix is to clear
`collection_interval_s` on that point.

### Occupancy reads `none`, or comes from the wrong source

**Symptom.** The run page's inventory says *Occupancy: none (no occupancy
point trended and no occupied hours entered for the building)*, and Space
Comfort and Schedules are Not Monitored for *occupancy*.

**Cause.** Per station, in this order: a trended `occupancy_status` point
with a reading in or before the period; else an `occupancy_cmd` point;
else the building's occupied hours (`bas_site_occupancy`); else none. The
report records which it used, by name.

**Fix.** Trend and classify an occupancy point on the station - that is
the right source, and the office has one (`Occupied`). Until then, a module
admin enters the hours: Settings → the building's row → *Occupied hours*,
one start and end per weekday, saved as a whole (the form replaces every
row for the building) and audited as `bas.building_occupancy_updated` with
the hours before and after. A station with a trended point ignores the
manual hours.

### A run failed with "React is not defined"

**Symptom.** A run on the Reports list reads *Failed*, its page says *It
failed: React is not defined*, and `bas_report_runs.error` holds the same
three words. Every finding and section was computed; the HTML render at
the end threw.

**Cause.** The report template (`lib/modules/bas/reports/engine/render.tsx`)
is JSX. Under the dev script's loader, tsx, esbuild reads this repository's
`jsx: "preserve"` (Next's own requirement; Next rewrites it back if it is
changed) as the classic transform, `React.createElement(...)`, with no
`React` imported. Next and vitest both compile the file with the automatic
runtime, so the platform's run page and every in-process test render it
fine; only the worker's render fails. The template's first line is a
`@jsxRuntime automatic` pragma for exactly this; run 1 on the development
database (2026-11-10 11:48) was made minutes before that line existed, and
every run since has rendered. `tests/bas-reports-worker-render.test.ts`
spawns tsx on `scripts/bas-report-render.ts` and holds the worker's HTML
to vitest's byte for byte, then renders a copy of the template without the
pragma and expects this very error - so the line going missing, or a
second `.tsx` file arriving in the engine without one, fails the build.

**Fix.** If the line is gone, put it back; the test names it. The failed
row stays as the record it is. Run the definition again for the period
(`npm run bas:report:run -- --definition <id> --period-end <iso>`) and the
new run lists beside it.

### A run finished `partial`

**Symptom.** *Partial* on the Reports list, and a reason at the top of
the run page.

**Cause.** One of four, each named in `partial_reason`:

- *Narrative not generated: no model key is configured* -
  `ANTHROPIC_API_KEY` unset, or `--no-narrative`. The evidence is complete;
  only the sentences are missing.
- *Safety ceiling of $N reached after M of K sections had narrative; the
  rest show their evidence only* - the module's ceiling in dollars
  (`bas_report_settings`, the Usage page) would have been passed by the
  next call's estimate. A module admin raises the ceiling, or accept the
  evidence-only sections. (*Budget of $N reached* on runs before
  2026-11-12, when the cap was the report's own.)
- *Safety ceiling of N min reached after M min: ...* - the ceiling's
  minutes; *Reports: the safety ceiling* below.
- *<Section>: <reason>* - the model declined or refused the section, or
  its answer failed the schema. Run again; if it repeats, the section's
  findings are in the audit row.
- *Qn could run but has no analysis yet* - the question's points are
  trended and the building qualifies, and the analysis is Phase 5's.
  Nothing to fix; the inventory decision is correct.

A partial run is a stored, readable report. It is never a failed one.

The page's footer prints the model, the calls, the tokens, the spend and
how long the run took (*took 25 s*) - and no limit beside the spend, since
2026-11-12: the ceiling is the module's and is on the Usage page. The dev
script still prints the ceiling in force after the spend.

### A run finished `failed`

**Symptom.** *Failed* on the list, `error` on the row, no document.

**Cause.** An exception in the engine; the row keeps the message and the
log line `bas.report_run` has the same. One seen on 2026-11-10 and fixed:
`React is not defined`, from running the template under `tsx` without the
automatic JSX runtime; the pragma at the top of `render.tsx` is the fix and
must stay.

**Fix.** Read the error, fix the cause, run again. A failed run has no
findings, and the next run compares with the last run that *finished*,
succeeded or partial.

### Data Health lists ten identical "No readings" rows, or one "Collection incident" block above the table

**Symptom.** The Data Health section shows a block *Collection incident on
PHBoffice: 18 points stopped reporting at the same time, last readings 29
Sept, 13:00-13:10; since 29 Sept, 13:00, 7.3 days to the end of the period.
Counted as one finding; the points are the rows below*, followed by the
point names, the model's likely cause and recommended action, and then the
table with one row per point. The Summary lists it once, as a Watch
finding on the station. (Runs before 2026-11-12 showed the same event as
ten or eighteen separate rows, each read as its own fault.)

**Cause.** Several points on one station stopped within fifteen minutes of
each other (`INCIDENT_WINDOW_MS`), three or more of them
(`INCIDENT_MIN_POINTS`) - the signature of one event, not of ten sensors:
in order of likelihood the device network trunk from the JACE to its
controllers, the histories stopped on the station, or the collector
(`INCIDENT_CAUSES`, which the narrative is asked to name in that order).
The engine (`analysis/data-health.ts`) carries the points inside ONE
`collection_stopped` finding whose subject is `station:<id>@<minute>` -
the minute the first point stopped - so the status roll-up, the summary,
the New / Still open / Cleared counts and the narrative see one finding,
the fingerprint keys on the station and the time, and the same stop reads
*Still open* next week. A point that has never reported is not a stop and
stays a row of its own; so does a point that stopped alone, or two that
stopped together. Every member is still excluded from the equipment
questions.

**Fix.** The incident's recommended action is the first check in that
order; take them in order. On the platform side: Collection Health for
the station (*A BAS run says `ok` and a point holds nothing*, *Collection
Health says a point is no longer reported by the station*). When the
points resume, the incident clears on the first run whose period is after
the stop. If the point that stopped FIRST resumes while the others stay
out, the incident re-fingerprints to the next minute and reads *New* once
with the old one *Cleared*; the rows are the same points. The first run
after 2026-11-12 on a building whose previous run held per-point rows
shows the same one-time shift: the per-point findings clear and the
incident is new.

### Data Health rolled up to Watch with half the building offline

**Symptom.** Ten of twenty-six points offline for the whole period, and
the building status reads *Watch*, not *Action Needed*.

**Cause.** By decision, pending Jim (2026-11-12). The spec gives Data
Health no status line in its template and names no share of points or
duration that would make a data problem Action Needed; its three status
words describe equipment conditions. Every Data Health finding is Watch -
a collection incident included - and
`tests/bas-reports-analysis.test.ts` → *rolls ten of fourteen interval
points offline for the whole period up to Watch* pins it so the change,
when Jim decides one, is deliberate. The open question is whether a share
of points, a duration, or both should raise it, and whether Data Health
should affect the building status at all.

**Fix.** None until Jim answers. When he does, the rule goes in
`analysis/data-health.ts` beside the incident grouping, the test above
changes with it, and this entry records the decision.

### Every question is a sub-heading on the report, and what the line under it means

**Symptom.** Since 2026-11-13 a report - the run page and the PDF, one
template - lists each question inside its section in the spec's words,
*Q3. What percent of occupied hours did each zone hold within ±2°F of
setpoint?*, and directly under it one of:

- the findings table (or, for Q4, the worst-zones table; Q19 has its hours
  table above its findings);
- one line when the question ran and found nothing - *All 10 zones judged
  held setpoint for at least 95% of occupied hours*, *None of the 11 units
  judged ran outside its schedule for 30 minutes at a stretch or on two
  days; the most time outside was 0.3 h (RV)*, *All 26 points judged were
  reporting, changing and within physical range*;
- a muted line saying why it did not run: *Not monitored — this building
  does not trend: airflow; airflow setpoint*; *Not applicable — no
  hydronic heating on this building*; *Not analysed — the analysis for
  this question is built in Phase 5. Its points were checked and it could
  run. Units it would run over: RV*; *Not analysed — the run reached its
  time cap before this question*.

Under an answered question, *Not judged: VAV-5 (no setpoint trended)*
names the units it skipped. The Point Inventory keeps only its building
lines - equipment types, classification, the coverage line, the occupancy
source, the points in scope - with no question list and no *Required
point checks met* count (the dev script still prints the count); the
Summary's two halves are headed by Q1 and Q2 and each count names its
findings (*New this period: 2 —
VAV-3 (Zone above setpoint), points_RoomT (Out of physical range)*);
cleared findings sit under the question they came from; a custom question
is its text over its note. A Not Monitored section has no sentence of its
own any more - its badge is on the heading and each question says what it
lacks. Runs stored before this date show the same layout.

**Cause.** Deliberate: a reader with only the PDF must never need to look
up what *Q3* is, so the question is on the page and the answer is under
it. The positive line is written from numbers the analysis returns and the
engine stores in the question's `metrics` (zones judged and the lowest
share in band; units judged and the most hours outside; points judged),
never a stock phrase: a question that judged nothing must not read like
one that judged everything. The *Q* prefix keeps question numbers apart
from section numbers (*3. VAV* is a section; *Q3* is a question). On a run
stored before the change the library supplies a question's words, what it
needs and the Summary's two questions by key - the spec's words, held to
the migration by a test - and the positive line says only what the stored
metrics support (*No data problems found in the period* when a Data
Health run stored no count). The engine still stores a Not Monitored
section's one-line sentence for the dev script; the page does not show
it.

**Fix.** Nothing to fix. To find what a building must trend for a
question, read the line under the question; the full requirement is the
question's row on the Library sub-tab of Reports. If a question is on the
report and missing from the page, it is in no section's `questions` on
the stored document - the dev script lists every question the engine
decided.

### The report's inventory reads "Equipment types found: economizer", or "Required points found: 0 of 70"

**Symptom.** On runs before 2026-11-12 the inventory's first line printed
the Step 1 classification words (*economizer*, *DX*, *hydronic*) where the
reader expected the equipment list, and the second counted "required
points" that were not points.

**Cause.** Two labels, both wrong for what they showed. *Equipment types
found* now lists the equipment types in scope by count from
`bas_equipment.equip_type` and the vocabulary's display names - *Rooftop
Unit × 1, VAV Box × 10* - and a separate *Classification* line carries
Jim's Step 1 per unit, *RV: DX (by type; compressors not trended) with
economizer*, which also says why the rooftop unit's DX questions read Not
Monitored. The count is now labelled for what it is: *Required point
checks met: 0 of 70 (one check per question per unit it applies to)* - 70
is the number of question-and-unit pairs on the office (Q3 and Q4 over
ten VAVs, Q19 over eleven units, and so on), not a number of points. A run
stored before the change prints its old words as they were. Since
2026-11-13 the count is not on the page at all - every question is in its
section with its own line - and `npm run bas:report:run` is where it is
printed.

**Fix.** Nothing to fix on the platform. What the office needs trended for
the questions to run is in `docs/bas-reports-phase-2-verification.md` →
*The office inventory, traced (2026-11-12)*.

### A finding is Still open after the fault was fixed, or New when it is old

**Symptom.** A sensor was replaced and the next report still says *Still
open*; or a finding the previous report carried reads *New*.

**Cause.** The comparison is by fingerprint - the question, the subject
(`equipment:<id>` or `point:<id>`) and the issue code - against the
previous finished run of the same definition, whatever its period. *Still
open* means the issue was found again in this period; a sensor that was
flat last week and reads properly this week clears on the first run whose
period is after the fix. *New* for an old fault means the subject's id
changed - a point re-discovered under a new `point_id`, or equipment
deleted and recreated - because names are not in the fingerprint, on
purpose.

### Deleting a report, and what happens to its generated reports

Since 2026-11-20 the owner or a module admin can delete a report at any time
except while one of its runs is queued or running (until then a report with
runs was refused with `409 report_has_runs` - *"has N runs and its history
is kept"* - and that code is gone). The confirmation says *This stops future
runs. The N generated reports stay.*, N counting every run of the report,
those in Recently deleted too.

**What it does.** The report leaves the Scheduled list for everyone, admins
included; its editor answers 404; the scheduler never queues it again and
*Run now* is gone with it. **Its runs are not touched**: they stay on
Reports → Reports with the report's name and *(schedule deleted)* beside it,
and open, download, *Retry PDF*, *Resend* and *Send to me* as before. A run
goes only by its own *Delete* (then Recently deleted, 15 days); the report's
*Keep generated runs for* stops applying the moment the report is deleted.
Its name is free again: its owner can make a new report called the same.
A report that never made a run is removed outright, as before.

**How.** A report with runs is **marked** (`bas_report_definitions.deleted_at`,
`deleted_by_employee_id`), not removed, because each run still reads its
report for its name, its building and who may see it. Its question rows are
removed (they only drive future runs, and a personal question they named
could otherwise never be deleted); its recipients stay, so a PDF still
rendering at the moment of the delete is emailed as before. Audited as
`bas.report_deleted` with `runsKept`.

**Delete is greyed, or answers `409 run_in_flight`: "A run of this report is
queued (running). Wait for it to finish, then delete the report."** The run
is the worker's and reads the report while it executes. Wait for it - the
Scheduled list reloads every ten seconds while one is in flight - or see
*Reports: a run is stuck or failed*.

**A new report is refused "You already have a report named ..."** - only a
LIVE report of yours holds a name. The unique index is partial,
`bas_report_definitions_owner_name_live_key` on `(owner_employee_id, name)
WHERE deleted_at IS NULL`, written by hand because Prisma cannot express it;
Prisma 7.10's diff leaves it alone, and if a later version's `migrate dev`
proposes dropping it, delete that line from the migration
(`tests/bas-reports-run-deletion.test.tsx` fails on it).

**Who deleted a report, and how many runs it kept:**

```sql
SELECT d.report_id, d.name, d.deleted_at, e.email AS deleted_by,
       (SELECT count(*) FROM bas_report_runs r WHERE r.report_id = d.report_id) AS runs
  FROM bas_report_definitions d
  LEFT JOIN employees e ON e.id = d.deleted_by_employee_id
 WHERE d.deleted_at IS NOT NULL
 ORDER BY d.deleted_at DESC;
```

There is no undelete on screen. Bringing a deleted report back is a by-hand
`UPDATE bas_report_definitions SET deleted_at = NULL, deleted_by_employee_id
= NULL WHERE report_id = <n>;` - only if no live report of the owner's has
taken its name since - and then its questions must be chosen again in the
editor, because they were removed.

### Reading what a run did

Each run writes two audit rows: `bas.report_run_started` as it begins and
`bas.report_run_finished` with the report, the run, the status, the partial
reason, the building status, the finding and cleared counts and the cost.
Neither is on the audit screen; read them with SQL on `metadata->>'runId'`. The log line is `event: "bas.report_run"`
with `outcome` and `reason`. The run page itself is the record a person
reads.

---

# Cost Intelligence runs

A run is one workflow against one project. The web app only queues it
(`cip_runs.status = 'queued'`); the **worker** does the work
(`lib/modules/cost-intelligence/worker.ts`, started by `npm run cip:worker` or the
`cip-worker` image from `Dockerfile.cip-worker`). Every run works on a copy of the
project and only ever adds files to the project's `AI FILES` folder.

## Reports: turning the jobs on

**What they are.** Two Container Apps Jobs from one image, `bas-reports:<sha>`
(`Dockerfile.bas-reports`: Node, and Playwright's Chromium since Phase 4's PDF
half on 2026-11-13 - *Reports: the PDF*), both behind `enableBasReports` in
`infra/main.bicep`:

| Job | Trigger | Runs | Needs |
|---|---|---|---|
| `<baseName>-bas-reports-sched` (`basReportsSchedulerJob`; 30 characters in production - the longer `-scheduler` name was 34 and failed the first deployment, *A template deployment fails with `ContainerAppInvalidName`*) | cron, `basReportsSchedulerCron`, default `*/15 * * * *` (UTC) | `scripts/bas-reports-scheduler.ts`, one pass: for every active report whose `next_run_at` has passed, ONE queued run and the next run time advanced in the same transaction; active reports whose owner's account is disabled are paused as *Paused - owner disabled* with the reason on the row | `DATABASE-URL` by reference, nothing else |
| `<baseName>-bas-reports-worker` (`basReportsWorkerJob`) | a PostgreSQL scaler counting queued runs, stalled ones, queued PDF renders and (since 2026-11-17) due report emails, every 15 s, two executions at most | `scripts/bas-reports-worker.ts`: claims runs with `FOR UPDATE SKIP LOCKED`, heartbeats every 30 s, executes the Phase 2 engine, prints each finished run's page to PDF with the image's Chromium (*Reports: the PDF*), exits when the queue is empty or after its four-minute drain window | `DATABASE-URL`, `BAS-ASK-DATABASE-URL` and `ANTHROPIC-API-KEY` (the BAS key) by reference - read through `lib/modules/bas/reports/job-env.ts`, never `lib/env.ts` (*Reports: a job execution fails at startup naming a web-app variable*); `BAS-ASK-DATABASE-URL` is carried for Phase 6 and read by nothing yet |

Same identity (`<baseName>-identity`), same registry pull and vault read; **no
role assignment is added**, so a Contributor deploys this exactly as the CIP
worker was deployed. The worker's replica timeout is 30 minutes, above the
longest time cap a report may set (25) plus the drain window (4). A report
that missed several ticks - the job was off, the platform was down - gets one
run for the latest occurrence and never a backfill.

**First deployment 2026-11-11 18:46 UTC (`bas-reports-enable`): failed on
the scheduler's name, after creating the worker.** `<baseName>-bas-reports-worker`
exists in Azure on `bas-reports:9e4adb5…`, the web app revision and the
server's retention change in the same deployment went through, and
`<baseName>-bas-reports-scheduler` was refused as 34 characters against a
cap of 32 (*A template deployment fails with `ContainerAppInvalidName`*).
The scheduler is `<baseName>-bas-reports-sched` since that day; the redeploy
is the same step 3 command, nothing is deleted first, and what-if lists one
*Create* (the scheduler) rather than two. **Then every worker execution
failed at startup** on the web app's env schema - the worker script imported
one function from `lib/env.ts` - while the scheduler ran; fixed the same
day in the scripts, no template change (*Reports: a job execution fails at
startup naming a web-app variable*). Built 2026-11-12 (the PR's date);
both scripts were run end to end against the
development database the same day (the record is in the pull request), and
`tests/bas-reports-jobs.test.ts` holds every rule above against the real
test database, including the two scripts as child processes under tsx.
`tests/deploy-guards.test.ts` pins the template, the workflow and the
Dockerfile. The date of the first execution in Azure goes here when it has
run.

**Template change 2026-11-13 (`feat/bas-reports-pdf`).** The worker's scaler
query gained `OR pdf_status = 'queued'`, so a *Retry PDF* wakes a worker on
its own (*Reports: the PDF*). Deploy it with the routine step-3 command
below: `what-if` lists the worker job as *Modify* and nothing else. Until it
has run, a retry is picked up by the next worker execution that starts for
a run. The image itself needs no hand build: `deploy.yml` rebuilds it on
the merge, Chromium included, and the Dockerfile's own launch check fails
the build if the browser cannot start.

**Template change 2026-11-17 (`feat/bas-reports-email`).** The worker job
gains six plain environment values for report email and its scaler counts
due deliveries; `basReportsAllowSend` stays false until *Turning report
email on* says otherwise. The routine step-3 command deploys it; `what-if`
lists the worker job as *Modify* and nothing else.

### Turning it on, once, in this order

The jobs name an image in the platform's registry, and a deployment that
references an image that is not there fails at the job - the same shape as
`enableCipWorker` and `enableDbBackup`.

1. **Build the image, once, by hand**, from a checkout of `main` at the
   commit you mean to run (afterwards `deploy.yml` rebuilds it on every merge,
   step 5). Needs `AcrPush` or Contributor on the registry; `az acr build`
   runs the build in Azure, so Docker is not needed locally.

   ```bash
   SHA="$(git rev-parse --short HEAD)"
   az acr build --registry <registry-name> --image "bas-reports:$SHA" --file Dockerfile.bas-reports .
   az acr repository show-tags --name <registry-name> --repository bas-reports -o tsv
   ```

2. **In `infra/main.parameters.json`** add, beside `enableCipWorker`:

   ```json
   "enableBasReports": { "value": true },
   "basReportsSchedulerCron": { "value": "*/15 * * * *" }
   ```

   `basReportsImage` is **not** in the file: like `containerImage` and
   `cipWorkerImage` it is passed on the command line, read from the running
   job on every later deployment so a redeploy cannot reset it.

3. **Deploy the template**, `what-if` first, then `create`, as under *Deploy*
   in `infra/README.md`, passing the three images and neither secure parameter:

   ```bash
   IMAGE="$(az containerapp show -n <app> -g <resource-group> --query properties.template.containers[0].image -o tsv)"
   CIP="$(az containerapp job show -n <baseName>-cip-worker -g <resource-group> --query properties.template.containers[0].image -o tsv)"
   REPORTS="<registry-name>.azurecr.io/bas-reports:$SHA"     # from step 1; later, read it from the worker job the same way as CIP

   az deployment group what-if --subscription <subscription-id> --resource-group <resource-group> \
     --template-file infra/main.bicep --parameters @infra/main.parameters.json \
     --parameters containerImage="$IMAGE" cipWorkerImage="$CIP" basReportsImage="$REPORTS"
   # Expect the two jobs as Create on a first attempt - after 2026-11-11, where the
   # worker already exists, exactly one, the scheduler - nothing as Delete, and NO
   # Microsoft.Authorization/roleAssignments anywhere in the list.
   az deployment group create ... (the same arguments)
   ```

   The three secrets the jobs reference (`DATABASE-URL`, `BAS-ASK-DATABASE-URL`,
   `ANTHROPIC-API-KEY`) all exist in the production vault (set 2026-10-13 and
   2026-10-16); a vault without one of them fails the worker job at creation,
   which is the right time to find out.

4. **Run the scheduler once by hand, and look.** On the Scheduled list,
   activate a report (or use one that is active) and note its next run; set
   nothing else. Then:

   ```bash
   az containerapp job start -n <baseName>-bas-reports-sched -g <resource-group>
   az containerapp job execution list -n <baseName>-bas-reports-sched -g <resource-group> -o table   # one execution, Succeeded
   az containerapp job logs show -n <baseName>-bas-reports-sched -g <resource-group> --container bas-reports-scheduler
   # "[bas-reports-scheduler] 0 queued, 0 paused, 0 skipped" is the expected line
   # when no report is due yet; a due report prints "queued run <id> of report <id>".
   ```

   To see a run happen without waiting for a schedule: *Run now* at the
   top right of Scheduled, tick the report, *Run selected*. The run shows
   *Queued* in its Last run cell; within fifteen
   seconds the worker job starts an execution
   (`az containerapp job execution list -n <baseName>-bas-reports-worker ...`),
   the cell reads *Running*, and then *Succeeded* or *Partial* with the run
   on the Reports list and its page. The worker's log names the run:
   `[bas-reports-worker] run <id> of report <id>: done`. In the database:

   ```sql
   SELECT run_id, report_id, status, trigger, attempts, created_at, started_at, finished_at, partial_reason, error
     FROM bas_report_runs ORDER BY run_id DESC LIMIT 10;
   ```

   The first worker execution can fail to pull the image or to resolve a
   secret while RBAC on the new job settles; start *Run now* again a minute
   later. Record the date of the first successful execution at the top of
   this section.

5. **Set the two repository variables** `AZURE_BAS_REPORTS_SCHEDULER_JOB` and
   `AZURE_BAS_REPORTS_WORKER_JOB` to the `basReportsSchedulerJobName` and
   `basReportsWorkerJobName` outputs. From the next push to `main`,
   `deploy.yml` builds `bas-reports:<sha>` and points both jobs at it, after
   the web app answers. Until they are set those steps are skipped, and the
   jobs keep running the image from step 1.

**Turning it off.** `enableBasReports: false` and a template deployment
removes both jobs; queued runs stay queued in the table until a worker
exists again, and `Run now` keeps queueing them. Pausing every report from
the Scheduled list is the gentler stop: the scheduler then queues nothing.

**What it costs, roughly, per month.** The scheduler: 96 executions a day of
a few seconds each on 0.5 vCPU, inside the environment's free grant. The
worker: one execution per run, about ten seconds of 1 vCPU for a building the
size of the office, plus the model - about a cent a run on the office and the
lab (`docs/bas-reports-phase-2-verification.md`). A weekly report on three
buildings is under a dollar a month all in.

## Reports: a job execution fails at startup naming a web-app variable

**Symptom.** Every execution of the worker job shows *Failed*, and its log
ends in

```
Invalid environment configuration:
  ALLOWED_EMAIL_DOMAINS: Invalid input: expected string, received undefined
  ...
Copy .env.example to .env.local and fill in every value.
    at parseEnv (/app/lib/env.ts:83:11)
```

naming variables the job has no business carrying - `AUTH_SECRET`, the Entra
ids, `ALLOWED_EMAIL_DOMAINS` - while the scheduler job on the same image
succeeds.

**Cause.** Something on the failing script's import path imports
`lib/env.ts`, the WEB APP's boot schema, which parses the whole schema the
moment it is imported (on purpose: a misconfigured web deployment fails on
boot). A job's container carries only its own few variables
(`infra/main.bicep`), so the parse fails on the first web-app variable it
does not find. On 2026-11-11 the chain was one line long:
`scripts/bas-reports-worker.ts` imported `readAnthropicApiKey` from
`lib/env.ts` to read the model key. The scheduler imported nothing from it,
which is why it passed. `tests/bas-reports-jobs.test.ts` had run both
scripts and passed, because it hands them the developer's full `.env.local` -
exactly what the container does not have.

**Fix.** The jobs read their environment through their own reader,
`lib/modules/bas/reports/job-env.ts` (`readSchedulerJobEnv`,
`readWorkerJobEnv`), the way the Cost Intelligence worker reads its own; the
variable NAMES come from `lib/env-names.ts`, a module with no imports and no
side effects that `lib/env.ts` re-exports. Nothing a job runs may import
`lib/env.ts`. `tests/bas-reports-jobs-env.test.ts` holds that three ways:
it walks each script's import graph and fails if `lib/env.ts` is reachable
(naming the chain), it holds the template's env list for each job to the
reader's list, and it boots each script under tsx from an empty directory
with a clean environment holding ONLY the template's variables - the test
that would have caught this. If the symptom comes back, run that test; the
chain it prints is the module to fix, and the fix is to read through the
jobs' reader or lazily, never to add a web-app variable to the job.

**What each job reads, and what the template gives it.** The scheduler
reads `DATABASE_URL` (and `NODE_ENV`, which decides only whether the
database client is cached per process) and the template gives it exactly
those. The worker reads `DATABASE_URL`, `ANTHROPIC_API_KEY` (unset, every run
finishes partial saying so) and `NODE_ENV`; the template gives it those and
`BAS_ASK_DATABASE_URL`, carried for Phase 6's planner questions and read by
nothing yet. The model name and its prices are constants in the engine
(`narrative.ts`, `pricing.ts`), the report's dates resolve through the
platform's own time-zone data (Node ships full ICU), and the report carries
no link that needs a URL variable - so the jobs need no `AUTH_URL`, no
platform address and no other value. No template change was needed for
this fix: the image is rebuilt by `deploy.yml` on merge and both jobs are
pointed at it, because `AZURE_BAS_REPORTS_SCHEDULER_JOB` and
`AZURE_BAS_REPORTS_WORKER_JOB` are set.

## Reports: a job execution fails with `Cannot find package` or `ERR_MODULE_NOT_FOUND`

**Symptom.** A scheduler or worker execution shows *Failed* within a second
or two, and its log's first lines are `Error [ERR_MODULE_NOT_FOUND]: Cannot
find package '<name>' imported from /app/...`, or `npx` offering to install
`tsx`. Every local run of the same script works, and so does every test.

**Cause.** The jobs image installs **production dependencies only**
(`Dockerfile.bas-reports`, `npm ci --omit=dev`, since 2026-11-13). A package
a job loads at run time that is listed under `devDependencies` in
`package.json` is not in the image at all; a laptop and CI install the whole
tree, so nothing there can notice. `tsx` (the loader both job commands
name) and `dotenv` (`scripts/load-env.ts`) were development dependencies
until that day and were moved for this reason.

**Fix.** Move the package from `devDependencies` to `dependencies` in
`package.json`, run `npm install` so the lockfile follows, and merge; the
image rebuilds on merge. `tests/bas-reports-jobs-env.test.ts` → *everything
a job loads at run time is a production dependency* walks both scripts'
import graphs (static imports, `import()` and `require()`) against the
`dependencies` list and names the package and the module that loads it, so
this should fail there first. What the walk cannot see is a package loaded
through a computed name, or one that a dependency expects and does not
declare; the image's own check and a boot against a database are the
backstop (below).

**The `prisma` CLI is the one exception, and it is deliberate.** It is a
development dependency, and it is in the image anyway: the lockfile marks it
as an optional peer of `@prisma/client`, which `--omit=dev` keeps, and
postinstall's `prisma generate` writes the client during the install. The
install line ends with `test -f lib/generated/prisma/client.ts`, so a Prisma
release that drops the peer fails the image build - and the same test reads
the lockfile's flag and fails first.

**What the image holds, and why it is the size it is.** Built from `main` on
2026-11-13 the image was **6.56 GB** as Docker reports it; after this change
**2.9 GB**, from one local build of each. Three causes, in order of size:

- `chown -R node:node /app` as its own layer stored `node_modules` and the
  source a second time (1.49 GB): a layer that changes a file's owner holds a
  whole copy of the file. `/app` is now made the user's while it is empty,
  the install runs as `node`, and every `COPY` says `--chown=node:node`. A
  deploy guard refuses `chown -R` in this Dockerfile.
- The development tree and npm's download cache (2 GB for that layer, 1.31 GB
  now).
- Full Chromium beside the headless shell (1.06 GB for that layer, 627 MB
  now). A headless launch - the only kind `pdf/render.ts` makes - runs
  `chromium_headless_shell` and never the full browser, and a plain
  `playwright install chromium` downloads both. The image and CI now install
  with `--only-shell`. Measured rather than assumed: the sample report
  printed in the old image and in the new one is the same file byte for byte
  once the two creation dates and the document id are set aside (220,251
  bytes, twice in each).

What is left is mostly `node_modules` (about 1.2 GB: the Anthropic packages,
Prisma, Next and its compiler) and Chromium's apt packages. Next is there
because it is a dependency of the one `package.json`, not because a job
uses it; taking it out means a second manifest for the jobs, which was not
done.

**To check an image by hand** (Docker Desktop running; the tag is yours):

```bash
docker build -f Dockerfile.bas-reports -t bas-reports:check .
# the build's last RUN is the launch-and-print check as `node`: "chromium prints: N bytes"
docker images bas-reports
docker run --rm -e NODE_ENV=production -e DATABASE_URL='<a database with the migrations applied, never production>' \
  bas-reports:check npx tsx scripts/bas-reports-scheduler.ts
# "[bas-reports-scheduler] N queued, N paused, N skipped, N abandoned" and exit 0
```

Nothing in the template or in either job's environment changed with this:
the commands are still `npx tsx scripts/…`, the variables are the same, and
the image tag is still the commit's.

## Reports: a run is stuck or failed

**Symptom.** A run on the Reports list, or in a report's Last run cell, reads
*Queued* or *Running* for longer than it should, or *Failed*.

**Queued for more than fifteen minutes.** The worker job is not starting
executions. `az containerapp job execution list -n <baseName>-bas-reports-worker -g <rg> -o table`:
none at all means the scaler cannot count - the `database-url` secret on the
job, or the database firewall's Azure-services rule (the same two causes as
*A Cost Intelligence run stays Queued*); executions that start and fail at
once mean the container cannot boot - `az containerapp job logs show` names a
missing variable or an image that will not pull. Nothing is lost: the run is
a row, and the first execution that works takes it. Locally, `npm run
bas:reports:worker` drains the same queue.

**Queued for an hour, then Failed: "Queued for N minutes and never picked up
by a worker".** The scheduler's pass did that, deliberately (2026-11-13,
`lib/modules/bas/reports/queue-guards.ts`). The worker job's scaler counts
queued runs and starts an execution for each; on the night of 2026-11-12 a
worker that crashed at startup was restarted every 45 seconds all night
against one queued run, because a worker that cannot start never reduces
the count. Now a run queued for more than an hour and never claimed
(`attempts = 0`), a run claimed and lost twice, and a PDF render queued for
an hour are each failed by the next scheduler pass - the one job still
running - with an error saying what happened and what to do, one
`bas.report_run_finished` audit row per run, and the count returns to zero.
The run is a row; fix the worker (the checks above), then *Run now* queues a
fresh one. The scheduler's log line ends `..., N abandoned`.

**Running, and the Reports list shows no change for ten minutes.** The worker
that held it stopped - killed by the platform, out of memory, or the
execution's 30-minute timeout. After ten minutes without a heartbeat the next
worker execution **reclaims it once** (`attempts` goes to 2, `started_at`
restarts) and runs it from the beginning; nothing from the first attempt was
stored, because a run's results are written in one transaction at the end.
If it stalls again it is **failed**, with the error *The worker stopped twice
while running this report. Run it again from Scheduled; if it stops again,
see the runbook entry "Reports: a run is stuck or failed"* - this entry.
Twice is a pattern, not bad luck: look at the worker's execution logs for the
two attempts (`az containerapp job execution list`, then `logs show` for each),
and at the run's period and building. A building with far more points than
the office may be hitting the execution timeout before the engine's own time
cap; lower the safety ceiling's minutes (*Reports: the safety ceiling*) so the engine
stops itself and stores a partial report rather than being killed.

**Failed, with the engine's own error.** The text under *Failed* is the
exception the engine threw, stored verbatim; the run's page says the same
and has no report. *React is not defined* is its own entry (*A run failed
with "React is not defined"*). Anything else: the error names the point,
the query or the step; `bas.report_run_finished` in the audit table carries
it too. Fix the cause, then *Run now*.

**Run now says a run is already queued or running.** One run in flight per
report, by design: a second would produce two reports for the same period
and mark the first's findings *still open* an hour after they were new.
Wait for the one in flight, which the Reports list shows; if it is stuck,
this entry. On the Run now list such a report is greyed with *A run is
queued* or *A run is running* (next section).

**The report reads "Paused - owner disabled".** The scheduler paused it
because its owner's account is disabled; the reason under the state chip
names the account and the date. It runs again when a module admin transfers
it to another owner: the report's editor, *Recipients* → *Transfer to
another owner* (admins only). The transfer resumes it with the next run
computed from now; `bas.report_owner_transferred` records who did it and
that it resumed.

## Reports: Run now is one button at the top right, and the two buttons after a save

Since 2026-12-07 there is ONE *Run now*: the red button at the right of the
bar on Reports → Reports and on Reports → Scheduled. A Scheduled row no
longer has its own. It opens a list of every report you may run - your own,
or every report if you are a BAS module admin - each with its building and
its state and a tick box, *Select all* above, *Run selected (N)* below. One
notice afterwards says how many started and, for any that did not, which
and why. `app/(modules)/bas/reports-run-now.tsx`;
`GET` / `POST /api/modules/bas/reports/run-now`; `listRunnableReports` and
`requestRuns` in `lib/modules/bas/reports/service.ts`;
`tests/bas-reports-run-now.test.ts`, `tests/bas-reports-run-now-ui.test.tsx`.

**Nothing about a run changed.** `requestRuns` is `requestRun` - the single
Run now's function - called once per report, each in its own transaction.
Every run is the same `manual` run, audited as `bas.report_run_requested`,
executed by the worker under the module's safety ceiling, and emailed (or
not) exactly as a single Run now's was.

### A report is greyed on the Run now list

**Symptom.** A row cannot be ticked and has words at its right.

**Cause and fix.** The list is told, when it opens, why a report cannot
start this moment:

| Words | Cause | Fix |
|---|---|---|
| *No questions yet* | The report has no question. | Open it on Scheduled and tick at least one. |
| *A run is queued* | A run of it is waiting for the worker. | Wait; it is on the Reports list. Queued for more than fifteen minutes: *Reports: a run is stuck or failed*. |
| *A run is running* | A run of it is being made. | Wait for it. One run in flight per report, by design. |

The list is read when the button is pressed, not while it is open: close and
reopen it to see a report that has since become free.

### A report is not on the Run now list at all

**Cause.** One of three, all intended. (1) It is somebody else's and you are
not a BAS module admin: you run your own reports. (2) Its schedule was
deleted - a deleted report never runs again, and its generated reports stay
on the Reports list. (3) It was created after the list was opened. A paused
report and a draft ARE listed, and can be run; running one does not activate
it.

**Fix.** For (1), the owner or a module admin runs it. For (3), reopen the
list. A red line *This list shows N of the M reports you may run* means more
than 500 (`RUN_NOW_LIST_CAP`) or a row lost to a join: report it.

### The notice says "N did not start"

**Symptom.** After *Run selected*: *2 reports started. 1 did not start:* and
a line per report with a sentence.

**Cause.** The server decides per report when the request arrives, and a
report that could start when the list opened may not be able to a minute
later (another tab, the scheduler). **The ones that started stay started** -
a refusal never undoes another report's run.

| Sentence | Meaning | Fix |
|---|---|---|
| *A run of this report is already queued / running…* | `run_in_flight` | Wait for that run. |
| *Add at least one question before running the report.* | `report_not_ready` | Add a question. |
| *That report does not exist, or you do not have access to it.* | `report_not_found`: deleted since the list opened, or not yours | Nothing to fix. |
| *Something went wrong starting this report. Nothing was queued for it.* | An unexpected error, logged as `bas.report_run_request_failed` with the employee and report id | Read the log line; run it again. |

*No report was started.* in maroon is every one refused. If instead the list
stays open with a message at its top, the request as a whole failed (the
network, or a session that ended): nothing was started; try again.

### After saving a report, "Activate" and "Activate and run now" appear at the top - or do not

**What it is.** Saving a report that is a **draft** or **paused** puts two
buttons at the right of the bar and scrolls the page up to them: *Activate*
makes the schedule active and the notice says when it next runs; the red
*Activate and run now* does that, starts one run through the Run now request
above, and opens Reports → Reports where the run is. Leaving without
pressing either changes nothing: the report is saved and not active.

**They do not appear** - by design - before a save in this visit; after
saving a report that is already **active**; and for a report *Paused - owner
disabled*, which only a module admin's owner transfer brings back
(`offersActivation`). A new report's page opens with them because its
address carried `?saved=1`, which the page removes at once: **a reload does
not offer them again.** Use the controls in the editor's last section,
which activate, resume, pause and delete a report at any time.

**"Activated. Next run: …" beside "The run did not start."** Both are true:
the report is active, and the run was refused for the reason given (the
table above). Activation is not undone.

**A save was refused and the page jumped.** Also since 2026-12-07: a refused
save takes you to what was wrong - the Name field, or the Details, Questions
or Schedule section - with the message there. A refusal that names no field
is shown at the top as before (`fieldForSaveError` in
`app/(modules)/bas/reports-client.ts`).

## A Building Automation or Change Orders screen no longer explains itself under a heading

**Symptom.** A sentence that used to sit under a title, tab or card heading
is gone - *A gap means we were not watching, not that equipment was off*,
the line under BUILDING AUTOMATION on Reports, Collection Health and
Settings, the paragraph above the Questions table, the Needs Review line
about replies being real email.

**Cause.** Removed by decision on 2026-12-07: a sentence that is the same
for every person and every record, sits under a heading and describes the
section or how the feature works. Facts about THIS point, station, report or
mailbox, empty states, warnings, errors, field hints and the wording of
confirmations stayed. Each module keeps one short line on its landing page
only (Change Orders: *Reading changeorder@phb1899.com live.*). Analyze was
not part of that change.

**Where each one's information is now.**

| Was on the screen | Is |
|---|---|
| A gap means we were not watching | The headings still say *periods we did not collect*; *An Analyze answer shows gap hours you did not expect* |
| What *computed* and *planner* mean | The column is *Answered by*: *code* or *Analyze planner* |
| The coverage column on Questions | Not shown. The rule is unchanged: `minCoverage` per question, 80% by the spec; *How trend coverage is decided* |
| The safety ceiling's explanation | *Reports: the safety ceiling* |
| How long a deleted run or a trashed note stays | Each row says its days left; *Reports: a run is missing from the list, or Recently deleted*; *A note disappeared from the Needs Review list* |
| What a building's occupied hours are for | *Occupancy reads `none`, or comes from the wrong source*; the report names the source it used |
| A reply from Needs Review is real email | Said where it is written and sent: the strip above the reply, and the send confirmation |

**Fix.** None needed. To put a line back under a tab, `blurb` in
`app/(modules)/bas/tabs.ts` or `app/(modules)/change-orders/tabs.ts` -
an empty one draws nothing.

## Reports: a run is missing from the list, or Recently deleted

Since 2026-11-20 a report run can be deleted. **Delete** - a box on each
finished row of Reports → Reports, a box in the header for every finished
row shown, and *Delete* on each row; one confirmation naming the count -
moves runs to **Recently deleted** (the button above the table,
`/bas/reports/deleted`). The report's owner and BAS module admins can do it:
the same people who can see the run. A deleted run keeps its findings, page
and PDF and can be restored for **15 days**; then the scheduler job
**purges** it for good, with its findings, its email record and its PDF. A
report's **Keep generated runs for** (the editor's Schedule section: never,
the default, or 3, 6 or 12 months) makes the same scheduler pass move older
runs to Recently deleted, so the 15 days apply to those too. Code:
`lib/modules/bas/reports/run-deletion.ts`; words and numbers:
`deletion-words.ts`; `WHY-ITS-BUILT-THIS-WAY.md` § 94.

### A run is gone from the Reports list, or its link says "That run does not exist"

**Cause.** One of three, in this order of likelihood:

1. **Somebody deleted it.** Open *Recently deleted*: the row says when, and
   *by* whom - an address, or *Retention (6 months)*. An admin sees every
   report's deleted runs; an owner sees their own reports'.
2. **Retention took it.** The report's *Keep generated runs for* is set, and
   the run was created longer ago than that. The Scheduled list's summary
   line under the report's name says *Keeps runs 6 months* when it is.
3. **It was purged.** Deleted 15 or more days ago. It is not in Recently
   deleted any more and nothing on screen will bring it back.

**Fix.** 1 and 2: *Restore* on the row in Recently deleted (or tick several
and *Restore N runs*). The run is back on the list whole - same id, same
page, same findings, same PDF. **A restored run is never taken by retention
again** (`restored_at` is set); delete it by hand if it should go. 3: the run
is gone from the database; the only copies are the server's point-in-time
restore (7 days on live, `postgresBackupRetentionDays`) and the nightly dump
once it is turned on (*Nightly database backup*), both whole-database
restores, and not worth it for one report. *Run now* (top right of Reports
or Scheduled) makes a new run, for the period ending now.

**Reading it with SQL** (the delete is not audited - the run is the owner's
own data - so the row is the record):

```sql
SELECT r.run_id, d.name, r.created_at, r.deleted_at, r.deleted_by,
       e.email AS deleted_by_person, r.restored_at
  FROM bas_report_runs r
  JOIN bas_report_definitions d USING (report_id)
  LEFT JOIN employees e ON e.id = r.deleted_by_employee_id
 WHERE r.deleted_at IS NOT NULL OR r.restored_at IS NOT NULL
 ORDER BY r.deleted_at DESC NULLS LAST;
```

A purge leaves no row. The scheduler job's execution log says
`[bas-reports-scheduler] purged run <id> of report <id>: deleted <when> by
<person|retention>`, and the platform log carries `event:
"bas.report_runs_purged"` with the ids; retention's moves are
`[bas-reports-scheduler] moved run ... to Recently deleted` and `event:
"bas.report_runs_retention"`.

### Delete answers "still queued or running" (409 `run_not_finished`)

**Cause.** A queued or running run is the worker's; only a finished one -
succeeded, partial or failed - can be deleted, and the database holds it
(`bas_report_runs_deleted_only_finished`). The row's box and *Delete* are
greyed with that sentence. A selection with one such run is refused whole;
nothing was deleted.

**Fix.** Wait for it to finish (the list reloads every ten seconds), or see
*Reports: a run is stuck or failed* if it does not.

### A restored run's PDF reads "Not rendered: the run was deleted ...", or its email reads Failed "Not sent: the run was deleted ..."

**Cause.** The run was deleted while its PDF was still queued, or while an
email to someone was still waiting. Deleting settles that work in the same
transaction - the queued render and every waiting delivery become *failed*
with that sentence - so the worker job's scaler, which counts queued PDFs and
waiting deliveries, never counts work for a deleted run (an uncounted job
cannot spin; *Reports: a run is stuck or failed* has the night it did).
Restoring does not re-queue anything: an email going out days late for a run
somebody deleted is a surprise nobody asked for.

**Fix.** *Retry PDF* on the run renders it; *Resend* sends the failed
emails. Neither works while the run is deleted (both answer 404 until it is
restored).

**The one race.** A delivery whose send was already in flight when the run
was deleted is left to that attempt; the worker re-reads the run immediately
before the Graph call and fails the row with the same sentence if the run is
gone. A message Graph had already accepted in that second has been sent and
cannot be recalled - the row says *sent*.

### Retention is set, and runs older than that are still on the list

**Cause.** Retention is a step of the **scheduler job** (`*/15`), after the
report pass. Either the job is not running (`enableBasReports`, *Reports:
turning the jobs on*), the step failed (the execution reads Failed and its log
says `the retention step failed:` with the reason - the assignment and
interval steps after it still ran), or the runs were **restored** by a person
(`restored_at` set - the SQL above shows it), which keeps them for good.
"Older" is by `created_at`, in calendar months in UTC: 31 May less three
months is 28 February.

**Fix.** Start or fix the job; or, for a restored run that should go, delete
it by hand.

### A run's New / Still open / Cleared changed after a delete

**Cause.** The comparison takes the newest run of the report that is **not
deleted**. Deleting last week's run makes the next run compare with the one
before it, so items that first appeared last week read *New* again, and items
that cleared last week read *Cleared* again. Runs already generated are not
recomputed. A finding's *since* date is stored on the finding
(`first_seen_at`, 2026-11-20), so it survives the purge of the run that first
saw it.

**Fix.** None needed; restore the deleted run before the next run if the
comparison should go through it.

### Usage counts a run that is not on the list

**Cause.** A deleted run's spend is real, so the Usage page keeps counting it
until the purge; in *Most expensive runs* its row says *· deleted* and does
not open. After the purge it leaves the figures.

## Reports: the runs list and the Scheduled list are paged, 25 a page

Since 2026-11-23 Reports → Reports and Scheduled each show **25 rows a page,
newest first**, with *1–25 of N* and **Previous / Next** under the table. The
runs list also has three filters above the table - **Report**, **Building**,
**Status** - each starting at *All*. The page and the filters are in the
address bar (`/bas/reports?report=7&building=3&status=failed&page=2`,
`/bas/reports/scheduled?page=2`), so a reload, the back button or a pasted
link opens the same view. Code: `lib/modules/bas/reports/paging.ts` (the
rules), `listRuns` in `runs-service.ts`, `listReports` in `service.ts`,
`app/(modules)/bas/reports-pager.tsx`.

**"Where are the rest of the runs / reports?"** On the next page: *Next*
under the table. *N* in *1–25 of N* is every row you may see that matches
the filters, counted in the database.

**The Scheduled list's order changed.** It was by name until 2026-11-23; it
is newest first now, like the runs. A report you are looking for by name is
on whichever page its creation date puts it.

**A link opens a different page from the one in it.** A page past the end -
its last rows were deleted since, or a filter narrowed the list - opens the
last page, and the address bar is corrected to say so. A page that is not a
whole number from 1 opens page 1.

**A filter is in the address bar but the screen shows *All*.** The value
could not be read - a report or building id that is not digits, a status that
is not one of *Queued, Running, Succeeded, Partial, Failed* - and was
ignored; the screen shows the filters as the server applied them.

**"No runs match these filters".** Nothing on the list matches all three;
*Clear filters* goes back to everything. The Report and Building lists offer
every report and building with a run on the list, whatever is chosen, so
choosing one never hides the others; a deleted report is offered with
*(schedule deleted)*. A report whose only runs are in Recently deleted is not
offered.

**A red line: "This page shows 24 of the 25 runs it should, of 30 in all."**
The page came back with fewer rows than the count beside it says the page
holds - a join dropped a row. Report it, with the address bar. (When every
row fits on one page the sentence is the older *This list shows N of the M
... you may see.*)

**The selection emptied when I changed page.** The boxes are per page: a run
that leaves the page leaves the selection, so *Delete N runs* only ever
deletes rows you can see.

## Reports: the PDF

**What it is (Phase 4, the PDF half, 2026-11-13; email is the other half,
built 2026-11-17 - *Turning report email on*).** After the engine
stores a run's page (`report_html`), the worker prints that SAME HTML to
PDF with the headless Chromium its image carries (`Dockerfile.bas-reports`;
never the web image, and `tests/bas-reports-pdf.test.ts` walks the web
app's import graph to hold it) - Letter, backgrounds on, the report's name
and period in the header, *Page N of M* in the footer, Figtree embedded
from `app/fonts` so it reads like the screen - and stores the bytes on the
run (`bas_report_runs.pdf`, bytea, the plan's D6) with `pdf_status`,
`pdf_error`, `pdf_bytes`, `pdf_queued_at` and `pdf_rendered_at` beside
them. On the run page the bar's right end carries *Print* (the browser's
dialog, with a print stylesheet that keeps the report alone) and a red
*Download* - Freeze Protection's Report pair; on the Reports list each
row has a *PDF* column with the state and a *Download*. The file is
`<report name> <start> to <end>.pdf`, the dates in the building's zone,
from `GET /api/modules/bas/reports/runs/<id>/pdf`, guarded exactly as
viewing the run: owner or module admin, 404 to anyone else, and 409
`pdf_not_available` with the reason for a visible run that has no PDF.

**The states, and what the buttons do.** `pdf_status` is one of:

| State | Reads as | Download | Retry PDF |
|---|---|---|---|
| `none` | *Not available* | greyed, tooltip *PDF not available for this run — use Re-run*. Every run from before this change, and every run not yet finished | no |
| `queued` | *Queued for the worker* | greyed | no - it is already queued |
| `failed`, the error beginning *A PDF render started at …* | *Rendering…* | greyed | offered. The worker writes this sentence when it CLAIMS a render and replaces it with *ready* on success; if it stays, the worker stopped mid-render, and the sentence says so |
| `failed` | *Failed*, the error as the tooltip | greyed, the tooltip says to retry | offered |
| `ready` | *Ready · 80 KB* | downloads | no |

**A render failed; the report is fine.** A failed render never changes the
run: its status, page and findings are what the engine stored, and the run
page shows the report. `pdf_error` holds why (*The PDF could not be
rendered: …*), and *Retry PDF* - on the run page or the list - queues the
render again without re-running the analysis (`POST …/pdf/retry`, 202,
audited as `bas.report_pdf_retry_requested`; 409 `pdf_not_retryable` for
any state but failed). The worker job's scaler counts a queued render
beside queued runs, so a retry wakes a worker on its own **once the
template change of 2026-11-13 is deployed** (*Reports: turning the jobs
on*); before that, the next worker execution that starts for a run picks
it up. If the retry fails the same way, read the worker's log:

```bash
az containerapp job execution list -n <baseName>-bas-reports-worker -g <resource-group> -o table
az containerapp job logs show -n <baseName>-bas-reports-worker -g <resource-group> --container bas-reports-worker
# "[bas-reports-worker] pdf of run <id> (<name>): FAILED - The PDF could not be rendered: ..." names the cause
```

Causes to expect: *Executable doesn't exist at /ms-playwright/...* - the
image was built without the browser, which the Dockerfile's own
launch-and-print check (as the `node` user) should have refused; rebuild
from `main`. *Timeout 60000ms exceeded* (`RENDER_TIMEOUT_MS`,
`lib/modules/bas/reports/pdf/render.ts`) - a page far larger than a report
should be. *Target closed* or an exit code 137 - Chromium killed, most
likely memory: the worker's 2Gi (`infra/main.bicep`) has been enough for
one page at a time; if this appears, raise the worker's memory in the
template (a what-if and a deployment) rather than lowering the report. A
worker started with `--no-pdf`, and the dev script `bas:report:run`, carry
no Chromium and leave the render *queued* for a worker that has one,
saying so on the console.

**Queued for an hour and nothing happens.** The scheduler's pass fails a
render queued for more than an hour and never claimed, with *The PDF render
was queued for N minutes and never picked up by a worker …* on
`pdf_error` - the same guard it applies to runs (*Reports: a run is stuck
or failed*). The report is untouched and *Retry PDF* is offered; the cause
is the worker job not starting, with the same checks as a run queued too
long.

**Locally.** `npx playwright install chromium` once (`DEVELOPER-SETUP.md`);
`npm run bas:reports:worker` then prints PDFs for the queued runs the way
the job does, and `-- --no-pdf` skips it. `tests/bas-reports-pdf.test.ts`
prints the sample document with the real browser and counts its pages
(three), checks the header and the footer, drives the queue and the routes
against the test database, and holds every `basReportRun` read in `lib/`
and `app/` to a `select` that leaves the bytes out: the list reads up to
200 runs every ten seconds, and a bytea on every row would be tens of MB a
poll. The bytes are read in two places: `loadRunPdf` (the download) and,
since 2026-11-17, `loadRunEmail` (`email/send.ts`, the attachment - and
only once the PDF is known to be small enough to attach).

**The tripwire (the plan's D6).** The PDFs are bytea in `bas_report_runs`:
a few hundred KB a run, tens of MB a year for a building reporting weekly.
Move them to the backup storage account's blob service - a second container
beside `dumps`, written by the worker under the identity's existing Storage
Blob Data Contributor assignment, the row keeping a blob name instead of
the bytes - when EITHER the table passes about 2 GB or more than about
twenty buildings report weekly. Check with:

```sql
SELECT pg_size_pretty(pg_total_relation_size('bas_report_runs')) AS table_size,
       count(*) FILTER (WHERE pdf_status = 'ready')              AS pdfs,
       pg_size_pretty(coalesce(sum(pdf_bytes), 0)::bigint)        AS pdf_bytes
  FROM bas_report_runs;
SELECT count(DISTINCT site_id) AS buildings_reporting FROM bas_report_definitions WHERE state = 'active';
```

Until then the nightly backup (`pg_dump`) carries them, and the restore
steps are unchanged.

## Turning report email on

**What it is (Reports, Phase 4, the email half - built 2026-11-17, not yet
turned on).** When a report run has finished - succeeded or partial - and
its PDF is ready, the worker job writes one delivery row per address in
`bas_report_deliveries`: the report's **owner first, from their employee
record** (never a recipient row, so nothing can take the owner off), then
each address on the report's recipient list in the order it was added. It
then sends **one message per row** from `controlls@phb1899.com` through the
`phb-platform-bas-mail` app registration (*What to ask IT for* -> Request
7): subject *Report name — building — period*, a short HTML summary
(building status, the three top findings, the New / Still open / Cleared
counts, which questions were Not monitored) and a link to the run, with the
PDF attached when it is under Graph's 3 MB simple-upload limit and the link
alone, with a sentence saying why, above it. A failed attempt is tried
again after 1 minute and after 5 more - three attempts - and then reads
*Failed* with **Resend** beside it. A run whose PDF failed is not emailed
until *Retry PDF* gives it one.

**The worker is the only sender.** The web app never sends: *Resend* (the
run's FAILED rows, and only those) and *Send to me* (one copy to your own
address, whoever is on the list) each write a row, audited as
`bas.report_resend_requested` and `bas.report_send_to_me_requested`, and
the worker job's scaler counts rows that are due, so an execution starts
for them within about fifteen seconds. Both are on the run page's *Email*
card; *Resend* is also in the Reports list's *Delivery* column.

**The send gate.** `BAS_REPORTS_ALLOW_SEND` on the worker job, mirroring
`PHB_ALLOW_SEND`: exactly the lowercase string `true` opens it, and
anything else - absent, `false`, `TRUE`, `1` - keeps it shut. Shut, the
worker marks every due delivery **Not sent — sending disabled** and nothing
leaves the platform: no token is fetched, no request is made. The template
writes it on every deployment from the boolean parameter
`basReportsAllowSend` (default `false`), so it is never absent and never
hand-typed (`tests/deploy-guards.test.ts`). Rows the shut gate stopped stay
*Not sent*: Resend does not touch them, by design, and *Send to me* is how
to get one such run after the gate is opened.

**No Key Vault secret.** In production the worker signs in as
`phb-platform-bas-mail` with the platform's managed identity and the app's
federated identity credential - the Change Orders mail app's mechanism,
from the same shared code (`lib/mail/credential.ts`) - and **refuses to
send if `BAS_MAIL_CLIENT_SECRET` is set** in production. The three values
it needs are identifiers, plain template parameters:

| Parameter (`infra/main.parameters.json`) | Worker variable | Value |
|---|---|---|
| `basMailClientId` | `BAS_MAIL_CLIENT_ID` | the app's client id, from Request 7 |
| `basMailTenantId` | `BAS_MAIL_TENANT_ID` | the tenant id (the same one the other apps carry) |
| `basMailbox` | `BAS_MAILBOX` | `controlls@phb1899.com`; blank means the same, the default in `lib/modules/bas/reports/job-env.ts` |
| `basReportsAllowSend` | `BAS_REPORTS_ALLOW_SEND` | `false` until step 4 below |

The template also gives the worker `GRAPH_MANAGED_IDENTITY_CLIENT_ID` (the
platform's identity, which the federated credential names) and
`PLATFORM_URL` (`authUrl`, where the email's link points). **None of this
reaches the worker without a template deployment**: the job's environment
comes only from the template, and the scaler's count of due deliveries is a
template change too. The image needs nothing by hand - `deploy.yml`
rebuilds it on the merge.

### In this order

1. **Request 7 has landed**, with *Granted* for controlls@ and *Denied* for
   changeorder@ from `Test-ApplicationAccessPolicy`.

2. **Add the four parameters to `infra/main.parameters.json`**, beside
   `enableBasReports`:

   ```json
   "basMailClientId": { "value": "<client id of phb-platform-bas-mail>" },
   "basMailTenantId": { "value": "<tenant id>" },
   "basMailbox": { "value": "controlls@phb1899.com" },
   "basReportsAllowSend": { "value": false }
   ```

3. **Deploy the template with the gate shut** - the routine command of
   *Reports: turning the jobs on*, step 3, reading the three running images
   first. `what-if` lists the worker job as *Modify* (six new plain
   environment values and the scaler query) and nothing else: no secret, no
   role assignment, no *Delete*. Then prove the path is live while nothing
   can leave: open a finished run, press **Send to me**, and within a
   minute the *Email* card reads *Not sent — sending disabled* for your
   address. The worker's log says so on its fourth line:

   ```bash
   az containerapp job logs show -n <baseName>-bas-reports-worker -g <resource-group> --container bas-reports-worker
   # [bas-reports-worker] email: sending disabled (BAS_REPORTS_ALLOW_SEND is not "true"): due deliveries are recorded as not sent
   # [bas-reports-worker] delivery <id> of run <id>: not_sent
   ```

   *email: NOT CONFIGURED - BAS_MAIL_CLIENT_ID ... is not set* means step 2
   did not reach the deployment.

4. **Open the gate**: `"basReportsAllowSend": { "value": true }`, the same
   deployment again. `what-if` shows one change, the worker's
   `BAS_REPORTS_ALLOW_SEND` from `false` to `true`.

5. **Verify with Send to me, to yourself, before anyone else.** On a
   finished run: **Send to me**. Within about a minute the card reads
   *Sent* for your address with the time, the message is in your inbox
   from controlls@ with the PDF attached and the link opening the run, and
   a copy is in controlls@'s *Sent Items*. If it reads *Failed*, the reason
   is beside it: *A report email did not arrive*. Only then let a scheduled
   run go to its list - every active report emails its owner and recipients
   from its next run on.

**Closing the gate in an emergency.** `"basReportsAllowSend": { "value":
false }` and a deployment. Faster, by hand, then the parameters file to
match (a by-hand change is drift until the file says the same):

```bash
az containerapp job update -n <baseName>-bas-reports-worker -g <resource-group> --set-env-vars BAS_REPORTS_ALLOW_SEND=false
```

Each worker execution reads the gate when it starts, so the next execution
sends nothing; an execution already running finishes what it holds.

**Locally.** `.env.local` takes `BAS_MAIL_CLIENT_ID`, `BAS_MAIL_TENANT_ID`
and `BAS_MAIL_CLIENT_SECRET` (the developer secret from Request 7) and
leaves `BAS_REPORTS_ALLOW_SEND=false` except during a deliberate,
supervised test - the rule `PHB_ALLOW_SEND` has. Outside production the
sender also refuses any address that is not `@phb1899.com`, so a local test
reaches colleagues and never a contractor. `npm run bas:reports:worker`
sends what is due; `-- --no-email` leaves deliveries pending.

## A report email did not arrive

Start on the run's page (Reports -> the run): the **Email** card lists every
address with its state, attempts and the reason. Or in the database:

```sql
SELECT delivery_id, email, source, status, attempts, next_attempt_at, sent_at, graph_request_id, last_error
  FROM bas_report_deliveries WHERE run_id = <run id> ORDER BY position;
```

| The card or the Delivery column says | What happened | What to do |
|---|---|---|
| *Waiting for the PDF* | The run finished; its PDF is queued, and the rows are written when it is ready | Nothing, unless it stays: *Reports: the PDF* |
| *Not sent: no PDF* | The PDF failed, so no email was queued | *Retry PDF*; the email follows the ready PDF |
| *Not emailed* | The run is from before report email, or finished without the worker ever printing its PDF | *Send to me* for a copy |
| *Not sent — sending disabled* | The gate was shut when the worker reached it; nothing left the platform | *Turning report email on*; then *Send to me* - Resend does not reopen these rows |
| *Waiting*, attempts 1 or 2, *Next attempt …* | An attempt failed and the backoff is running; the reason is beside it | Wait, or read the reason below |
| *Failed* | Three attempts failed, or a failure no retry fixes | Fix the cause below, then **Resend** |
| *Sent* | Graph accepted the message (202) | The last section of this entry |

**What a *Failed* reason means:**

- *BAS_MAIL_CLIENT_ID and BAS_MAIL_TENANT_ID are not set …* - the template
  parameters never reached the worker (*Turning report email on*, steps
  2-3). Failed on the first attempt: retrying cannot fix configuration.
- *BAS_MAIL_CLIENT_SECRET is set in production …* - remove the variable
  from the worker job; production signs in with the managed identity.
- *Entra refused a token for the Graph app registration: … AADSTS…* - the
  code after `AADSTS` is the answer. `AADSTS70021` or `AADSTS700213`: the
  app's federated credential does not match the identity (issuer, subject
  or audience; *Production sign-in bounces* has the same shape for the SSO
  app). `AADSTS7000215`/`AADSTS7000218`: a secret where an assertion is
  expected, or none. `AADSTS700016`: the client id is wrong or the app is
  in another tenant.
- *Graph refused the send: status=403 code=ErrorAccessDenied …* - the
  Exchange ApplicationAccessPolicy denies the mailbox, or Mail.Send has no
  admin consent. Ask IT for `Test-ApplicationAccessPolicy -Identity
  controlls@phb1899.com -AppId <client id>`; it must say *Granted*. A
  policy change can take up to an hour to apply.
- *status=404* (`ErrorInvalidUser`, `MailboxNotEnabledForRESTAPI`) - the
  mailbox does not exist, is misspelled (two L's), or is not an Exchange
  Online mailbox. Check `basMailbox`.
- *status=400* - Graph refused the request itself; the code says why. The
  request id is on the row (`graph_request_id`) for Microsoft support.
- *Not sent: outside production a report email goes only to @phb1899.com
  addresses …* - the developer-machine fence; production does not apply it.
- *Waiting for a worker for N minutes and never sent …* - the scheduler's
  guard failed a delivery nobody took for an hour: the worker job is not
  starting executions. *Reports: a run is stuck or failed* has the checks;
  then Resend.
- *3 attempts made and the worker stopped during the last …* - a worker
  died mid-send three times; its log says why
  (`az containerapp job logs show …`). Resend once the cause is fixed.

**It says *Sent* and the person has nothing.** Graph accepted it; from here
it is mail. The copy in controlls@'s *Sent Items* shows what left. An
Exchange admin can run a message trace from controlls@ to the address for
the day; every report email carries the header `X-PHB-Report-Delivery:
<delivery id>` (the row's `delivery_id`), which tells one run's message
from another's. An external address may have quarantined it. The row's
`graph_request_id` is what Microsoft support asks for. There is no Graph
message id: the app holds Mail.Send only, and `sendMail` answers 202 with
no body.

**Somebody received it twice.** One way this can happen, and only one: a
worker that died after Graph's 202 and before it recorded *Sent* - the row
was taken again when its five-minute lease ran out, and `sendMail` gives
nothing to check whether the first went. The row's `attempts` is then 2 or
more. Rows are unique per run and address, so a repeated worker or a
second PDF render never sends twice on its own; *Send to me* and *Resend*
send again on purpose.

## Reports: the safety ceiling

**One ceiling for the module, two halves, since 2026-11-12.** Every run is
bounded by the same two numbers - dollars and minutes - held in ONE row,
`bas_report_settings`, shown to everyone at the bottom of the Usage page in
the *Safety ceiling* card and editable there by BAS module admins only
(`PATCH /api/modules/bas/reports/ceiling`, 403 `admin_required` for anyone
else). The defaults are **$10.00 and 25 minutes per run**; the migration
inserts the row, and an absent row reads as the defaults. Until that date
each report carried its own budget and time cap in the editor's *Limits*
section; those columns are dropped, the editor section is gone, and a
client still sending them gets `400 limits_removed` (*Creating or saving a
report answers 400 `limits_removed`*). `bas_report_runs.budget_usd` stays:
it is the ceiling in force when the run executed, stamped at queue time and
re-read when the worker claims the run, and the Reports list prints it as
*$0.0397 of $10.00*.

Neither half aborts a run. When either is reached the engine finishes the
sections it has, renders the page from them, stores the run as **Partial**,
and the reason - which half, and what was left out - is on the run's row
(under *Partial* on the Reports list) and at the top of the report page
(*Partial report: ...*).

**The dollars.** Before every narrative call the engine estimates the call
and stops asking the model when the run's spend would pass the ceiling; the
sections after that show their evidence with code's status sentence and no
likely cause or next check. The reason reads *Safety ceiling of $10.00
reached after 3 of 5 sections had narrative; the rest show their evidence
only*. Every number on the page is already final: the ceiling never changes
a finding, only the prose beside it.

**The minutes** (1 to 25). A deadline on the clock from the moment the
engine starts the run. Before every question and before every narrative
call the engine reads the clock; past the deadline, the questions still
waiting are recorded as *Not analysed: the run reached its time cap before
this question* and the narrative calls still waiting are skipped, then the
comparison, the roll-up and the page are produced from what was computed.
The reason reads *Safety ceiling of 25 min reached after 26 min: Q6, Q7, Q9
not analysed; narrative skipped for Space Comfort*. Data Health is computed
before any question and is never the ceiling's victim. The minutes count
work, not waiting: a run Queued for an hour has used none of them.

**Why 25 is the most the ceiling may hold.** The worker job's replica
timeout is 30 minutes (`infra/main.bicep`); above the ceiling plus the
worker's four-minute drain window (`lib/modules/bas/reports/worker.ts`), so
the engine always stops itself and stores a partial report before the
platform kills the execution. A killed execution stores nothing and the run
is reclaimed from the start (*Reports: a run is stuck or failed*). Raising
`MAX_CEILING_MINUTES` (`lib/modules/bas/reports/ceiling.ts`) past 25 means
raising the timeout first, and `tests/deploy-guards.test.ts` holds the
numbers to each other - the constant, the migration's CHECK and default,
and the validation's bound.

**Changing it.** Reports → Usage, or Settings → Usage (the same view at a
second route since 2026-11-12) → *Safety ceiling* → the two fields → *Save
ceiling*. Either half or both; whole cents, whole minutes; at most $1,000
and 25 minutes (the database CHECKs are the same bounds). Audited as
`bas.report_ceiling_changed` with both halves before and after, and the
card says who last set it and when. A run already executing keeps the
ceiling it read when it started; the next run reads the new one.

**A partial run is not a failed one.** It has a report, its findings are
stored and compared, and the next run compares against it. What it lacks is
named. If every run of a report is partial on the minutes, the building is
bigger than the ceiling: raise it (a module admin), or narrow the report to
a station subset.

## Reports: a VAV, air handler, plant or DX finding looks wrong, or a unit reads "Not judged"

**Symptom.** A finding under VAV, AHU / RTU, Hot Water, Chilled Water or
DX Cooling and Heat (questions 6-18, built 2026-11-16) that the building
operator says is not real; or a question that ran and lists a unit under
*Not judged: …*; or a question you expected to run reads Not Applicable.

**First, read the finding's two numbers.** Every finding carries the actual
value, the expected value and how long, all computed by code from the
trends (the model writes only the cause and the action). If the numbers
are right and the conclusion is wrong, the threshold is the question - see
the table. If the numbers are wrong, open the point in Point Explorer over
the same period: a trend that moves but reads the wrong thing (a sensor in
the wrong duct, a role on the wrong point) is a classification fix in
Settings, not a report fix.

**The numbers the questions judge by.** In
`lib/modules/bas/reports/engine/analysis/thresholds.ts`. The spec's own
figures (80% of airflow setpoint, ±1.5 °F and ±4 °F, 10 °F and 8 °F delta
T, 4 starts an hour, 15 °F drop, 55 °F, 20 °F rise, 15 and 10 minutes
running) are used exactly. These were CHOSEN because the spec leaves them
open; each has its reason beside it in the file:

| Question | Constant | Value | What it means |
|---|---|---|---|
| Q8, Q11, Q12 | `VALVE_OPEN_PCT` | 5% | a valve command above this is open |
| Q6, Q7, Q9, Q10, Q13, Q14 | `ACTION_SHARE_PERCENT` | 50% of judged time | out of tolerance this much is Action Needed |
| Q8, Q11, Q12, Q17 | `ENERGY_ACTION_HOURS` | 8 h in the period | energy waste this long is Action Needed |
| Q7 | `DAMPER_FULL_PCT` | 95% | "100% damper" |
| Q7 | `MISSED_SETPOINT_F` | 2 °F | "missed setpoint" is outside this, Q3's band |
| Q8 | `ABOVE_COOLING_MARGIN_F` | 1 °F | "above cooling setpoint" is by more than this |
| Q9, Q10 | `FAN_SETTLE_MS` | 15 min | not judged after each supply fan start |
| Q10 | `STATIC_BAND_INWC` / `STATIC_BAND_FRACTION` | 0.1 in. w.c. or 10% of setpoint | duct static tolerance, whichever is larger |
| Q12, Q17 | `ECON_MIN_POSITION_PCT` | 20% | an OA damper at or below this is at minimum |
| Q12 | `ECON_DIFFERENTIAL_F` / `ECON_HIGH_LIMIT_F` | 5 °F / 65 °F | free cooling: OAT this far below RAT, and not above the high limit |
| Q13 / Q14 | `HWS_BAND_F` / `CHWS_BAND_F` | ±4 °F / ±2 °F | supply holds setpoint within this |
| Q13, Q14 | `LOOP_IN_SERVICE_DELTA_F` | 2 °F | with no plant status trended, in service while supply and return differ by this |
| Q15 | `SHORT_CYCLE_MAX_INTERVAL_S` | 300 s | a compressor trend coarser than this is not judged |
| Q15 | `SHORT_CYCLE_ACTION_DAYS` | 2 days | short cycling on two days is Action Needed; one is Watch |
| Q18 | `HEAT_FAULT_RISE_F` | 10 °F | an average rise under this is Action Needed |

Changing one is a code change with its test
(`tests/bas-reports-phase5.test.ts` holds each from both sides, and holds
the list above to the file); say in the commit which finding prompted it.
Every finding is Watch the moment the spec's persistence rule is met (30
minutes at a stretch during the hours that count, or two days).

**Which hours each question judges.** Q6: occupied hours. Q7: occupied
hours when the station has an occupancy source, otherwise every hour (the
question's metrics say `occupied` or `all`). Q9, Q10: fan proven on, less
the 15-minute settle. Q13, Q14: plant in service. Q16: compressors on
after 15 minutes; Q18: heat on after 10. Q8, Q11, Q12, Q17: any hour. A
finding at 03:00 from Q7 on a building with no occupancy source is the
cue to set its occupied hours in Settings.

**"Not judged" reasons, and what to do.**

- *no cooling valve, compressor or cooling stage trended, so a call for
  cooling cannot be told from deadband* (Q12). Deliberate: an economizer
  at minimum is right when the unit is not cooling, and the library's
  required points (OA damper, OAT, RAT) cannot say. Trend the unit's
  cooling valve or compressor status and give it the role.
- *<point> is trended every 15 min, too coarse to count starts* (Q15). A
  start needs an off reading and an on reading; a 15-minute trend can
  show at most two starts an hour. Make the compressor status history
  change-of-value (or five minutes or finer) on the station.
- *<point> readings were averaged into buckets* (Q15). More than 20,000
  readings in the period; shorten the report's window.
- *loop never in service in the period* / *plant never ran in the period*
  (Q13, Q14). Supply and return within 2 °F all period, or the status
  never on - a plant off for the season. Not a fault.
- *fan never ran long enough to judge* (Q9, Q10), *never ran with
  compressors on 15 min or more* (Q16), *never ran with heat stages on 10
  min or more* (Q18). Nothing to judge this period.
- *… trended in °C; judged in °F only*. The bands are Fahrenheit; a
  Celsius point is not judged rather than judged on the wrong scale.
- *missing …* - the inventory's Step 2: the unit lacks a required point,
  or it is under 80% coverage, or Data Health flagged it this period (it
  is then in Data Health, by name). Read Data Health first.

**A question reads Not Applicable when you expected it to run.** Q15-Q17
apply to a unit that is DX by its points (a compressor or cooling stage
role) or by a packaged DX type (rooftop, split, CRAC, VRF); Q18 to one
with a heat stage point or a packaged type (rooftop, unit heater, split).
An air handler of type `ahu` with only valves is hydronic and the DX
questions do not apply to it - until 2026-11-16 they did, and read Not
Monitored, on a building with no DX at all. Give a DX air handler its
compressor or cooling stage role and it applies. Q8 needs a reheat valve
role on the VAV, Q12 and Q17 an OA damper role on the unit.

## Reports: a planner question says "could not read the tables", "Skipped", "Not asked" or "No data"

Planner questions (Reports, Phase 6) are a report's typed, saved and
shared planner-kind questions, answered by the Analyze planner during the
run. They appear in the report's last section, *Planner questions*. They
never change the building status, so nothing in this entry is urgent for
the building; each is about why a question has no answer.

**"The platform could not read the tables it needs to check this answer.
Contact IT. (permission denied for table bas_site_occupancy)"** - and the
Analyze tab fails the same way. **Cause:** the `bas_analyze` role was
created before a `bas_*` table it is meant to read existed. Its grants
are explicit; `scripts/setup-bas-analyze-role.sql` (Azure) and `npm run
bas:analyze:role` (local) were updated on 2026-11-10 for
`bas_site_occupancy`, but a role made before then never received the
grant, and the Analyze schema context counts every table it is allowed,
so one missing grant fails every question. Found on the development
database on 2026-11-16, where the role predated Reports Phase 1, and
**on production on 2026-11-17**, where the role was made on 2026-10-13.
**Fix:** re-run the role script against that database as its
administrator - on production, *Analyze answers "permission denied" for
every question* → *Re-run after a migration*. It is idempotent,
refuses an unclassified table, and proves the boundary (report tables
refused, `bas_site_occupancy` readable). Locally pass the current
password back with `-- --password=…` so `BAS_ASK_DATABASE_URL` stays
valid. **Rule from here:** every migration that adds a `bas_*` table the
role is allowed to read needs that script re-run on every database.

**"Skipped — spending cap: $X of the $Y safety ceiling was spent, and a
planner question is estimated at $Z."** **Cause:** the run would have
passed the module's safety ceiling. The estimate is the average cost of a
planner question over the last 20 runs that asked any, or $0.25 before
there is history (measured: $0.06 to $0.23 a question on the office).
**Fix:** none needed if the cap is right; otherwise raise the ceiling on
the Usage page (module admin) or move questions off the report. The
partial reason at the top of the report names every question skipped.

**"Skipped — time cap"**: the same for the ceiling's minutes. A planner
question takes 20-45 seconds (two or three model calls and one query).

**"Not asked: … is not set, so the planner could not be asked."** The
worker (or `bas:report:run`) has no `ANTHROPIC_API_KEY` or no
`BAS_ASK_DATABASE_URL`. Both reach the worker job by Key Vault reference
(`infra/main.bicep`, `basReportsWorkerJob`); check the secrets exist and
the job's latest execution log line `[bas-reports-worker] planner: …`.

**"No data: Nothing in the data matched this question …"** or **"Not
answered: …"** is the planner's own outcome, shown verbatim, as on the
Analyze tab: the query ran and matched nothing, or the planner declined
because the points are not collected. It is counted *unanswered* on the
Usage page. Reword the question or collect the points; nothing is broken.
**"The planner asked: …"** means it needed a choice nobody is present to
make in a scheduled run - reword the question on the report to say which.

**Where the table, the SQL, the points and the coverage sentence went.**
On the page and in the PDF a planner answer is only the question and the
planner's prose. Its coverage paragraph ("This covers … these are not
current conditions"), how the question was read, the period and every
point, the results table, the SQL and the
cost are on the run and on the web run view behind *Show how this was
answered* under each answer. The PDF never carries them, by design. A run
stored before 2026-11-16 keeps its old, longer stored page and PDF (the
web view shows the new layout from the same document). If a coverage
sentence still shows on the page, the summariser worded it in a way
`COVERAGE_PATTERNS` (`engine/planner-display.tsx`) does not recognise -
the rule is deliberately conservative - and a pattern can be added there.

**"Any figure above describes N days of the M asked about"** in amber
under a planner answer is the coverage shortfall: the readings the
platform holds do not span the period the answer is about, so a number in
it (an average, a count) describes less than it appears to. It is printed
on the page and in the PDF on purpose, as on the Analyze tab. Check
Collection Health for the gap; nothing is wrong with the report.

**An amber note under an answer** - *"This answer read N points on
<other building>"* or *"The query covered … not the report's period"* - is
the platform checking the planner against the report's fixed context
after the query ran. The answer is still shown, labelled; if a report's
question keeps drawing on another building, reword it to name this one.

**Not monitored / Not applicable under a shared planner question.** An
admin promoted it with required roles or applies-to the building lacks;
the planner was not asked and nothing was spent.

**Promoting a question** (module admins): *Reports → Questions*, *Promote
to shared* on one of your saved questions, or *Promote a question* above
the shared table. Each ticked role is required on its own. Refused with
403 for anyone else; audited as `bas.library_question_promoted`.

## CI: "Reports jobs image builds and prints" fails

**Symptom.** The pull request's check *Reports jobs image builds and
prints* is red (`.github/workflows/ci.yml`, job `reports-image`, since
2026-11-16).

**Cause, by step.**

- *Build*: `Dockerfile.bas-reports` did not build - read the step's log
  for the failing `RUN`. Its last `RUN` is the image's own check (launch
  Chromium, print a page); if that line fails, the browser and its
  libraries did not install or cannot start as `node`. A Playwright
  version bump without the image rebuilding its browser, or a change to
  the `--only-shell` install, are the usual causes.
- *It does not run as root*: the Dockerfile lost its `USER node`.
- *Chromium launches and prints at run time*: the build-time check passed
  but the run-time environment differs - `PLAYWRIGHT_BROWSERS_PATH`
  changed, or the browser directory is not readable by `node`.
- *The worker's renderer prints a report under tsx*: the report template
  or `lib/modules/bas/reports/pdf/render.ts` failed under the jobs'
  loader. "React is not defined" is the JSX pragma at the top of
  `render.tsx` (`WHY-ITS-BUILT-THIS-WAY.md` § 80); `Cannot find package`
  is a dependency the job loads that sits in `devDependencies` (see
  *Reports: a job execution fails with `Cannot find package`*); "not a
  PDF" is the renderer.

**Fix.** Fix the cause on the branch. Do not merge past this check: before
it existed, the same failure first appeared in `deploy.yml` after the
merge, with production already on the new web image.

## A Cost Intelligence run stays Queued

**Symptom.** New run works and the run page says **Queued**, and nothing in the
ledger moves past *Queued ... on ...*.

**Cause.** No worker is running. The web app never executes runs itself.

**Fix.** Start one, from the repo root:

```powershell
npm run cip:worker
```

It needs `DATABASE_URL`, `ANTHROPIC_API_KEY`, `CIP_SKILLS_DIR` and
`CIP_PROJECTS_DIR` in `.env.local`, and stops with a sentence naming whichever is
missing. It picks up the oldest queued run within five seconds.

Or in Docker Desktop, which also gives the agent Python, openpyxl and pdftotext
without installing them on Windows:

```powershell
docker compose -f docker-compose.cip-worker.yml up --build
```

The first build takes several minutes. Nothing appears in Docker Desktop until
this has been run once; the app never starts the worker itself. The Compose file
reads `.env.local`, mounts the OneDrive `BID-DOC` and `PHB-CIS-skills` folders
from `%USERPROFILE%`, and rewrites `localhost` in `DATABASE_URL` to
`host.docker.internal`. If the worker then logs `no pg_hba.conf entry for host
"…"`, local Postgres is refusing connections from Docker: add a line to
`pg_hba.conf` (`host all all <that address>/32 scram-sha-256`) and restart the
PostgreSQL service.

---

## A run failed with "The worker stopped while running this"

**Symptom.** The run is **Failed** with that error.

**Cause.** The run was **Running** and its worker sent no heartbeat for ten
minutes: the process was killed, the machine slept, or the container was
recycled mid-run. The next worker to start marks it failed rather than guessing
how far it got. The heartbeat is on a 15-second timer for as long as a worker
holds a run (workspace downloads and silent tool calls included), so a live
worker is never taken for dead; before 2026-10-22 it was written only per agent
message, and a slow SharePoint download on resume tripped it.

**Fix.** **Continue run** on the run page. It goes back in the queue at the
step that failed; finished steps are not redone, and the agent's session is
picked up where it stopped (or the step starts over when it cannot be). Files
already published stay in `AI FILES`. A worker whose run was failed under it
stops within about 5 seconds instead of spending on it.

**Known gap: the dead attempt's cost.** The SDK reports cost only in its final
result, so the attempt that died never saved what it spent. A resumed session's
first result carries the earlier turns from its transcript, so a Continue that
resumes recovers it when the step ends; one where the step starts over does not,
and the SDK's per-run cap counts only the new attempt. A run can therefore pass
$5 by up to one dead attempt per Continue. The Anthropic Console spend limit is
still the hard cap.

---

## A run failed with "Stopped at the $5.00 cost cap"

**Symptom.** The run is **Failed** with that error, and its cost is just over $5.

**Cause.** The Agent SDK's `maxBudgetUsd`. Every run is capped
(`RUN_BUDGET_USD` in `lib/modules/cost-intelligence/runs.ts`), across all of its
steps, so a skill that loops cannot spend without limit.

**Fix.** Look at the ledger for what it was doing. A skill that legitimately
needs more is a decision to raise the cap in code, not a retry.

---

## A run waits on a question and nobody sees it

**Symptom.** The run is **Waiting on you**.

**Cause.** A skill called `ask_user`. The worker recorded the question
(`cip_run_checkpoints`), published what the step had written so far, and moved
on; the conversation is kept in `cip_run_transcripts`.

**Fix.** Open the run and answer under the ledger. Answering puts it back in the
queue and any worker resumes the same conversation, in a fresh copy of the
project with the earlier files now in `AI FILES`. Cancel run drops the question.

---

## Write and Bash are denied

**Symptom.** A run asks something like "I can't write the files: Write and Bash
are being denied ... Claude Code is running in don't-ask mode", usually after it
resumed from a question.

**Cause.** Workers before the fix ran the agent with `permissionMode: "dontAsk"`.
On Windows that refused Write and Bash once a run resumed, even though both were
allowed. A likely trigger: the workspace sat under TEMP's 8.3 short name
(`C:/Users/KRACHA~1/...`), which Claude Code did not match against its working
directory.

The worker now uses the long path and `bypassPermissions`. Claude Code refuses
that mode as root, so the worker must not run as root (the Docker image runs as
`node`). The limits are the fixed tool list (no web, no MCP servers from the
machine) and the workspace being a copy. Bash is still a real shell: on a
developer machine it can read and write outside the workspace, and the platform
rules only ask it not to. Run real jobs in the Docker image, where only the
mounted folders exist.

**Fix.** Restart the worker (`npm run cip:worker`) on the current code. Do not
cancel the run: answer its question with "Restore write and shell permission
for ./out, then I will continue". It resumes the same conversation with the new
settings.

---

## SharePoint: sync or a run says "SharePoint answered 403" or "404"

**Symptom.** Skill or project sync fails, the Projects file tree shows an error, or a
run fails while copying the project, with "SharePoint answered 403 ..." or "404 ...".

**Cause.** Skills and projects are read through the CIP app registration
(`lib/modules/cost-intelligence/folder-store.ts`), which can only see the two folders
it was granted. 403: no grant on that folder, or the role is missing. 404: the
`CIP_SHAREPOINT_*_FOLDER` value points at something else, or the app cannot see it.
"Set PHB_PLATFORM_CIP_APP_..." means the app settings are missing.

**Fix.** Look the folder up as the CIP app in Graph Explorer:
`GET https://graph.microsoft.com/v1.0/shares/u!<base64url of the folder URL>/driveItem`.
403 there means the grant (or its role) is missing on that folder; fix it in the
app's folder grants. If it opens, `parentReference.driveId` and `id` are the two
halves of `ids:<driveId>/<itemId>`: put that in `CIP_SHAREPOINT_SKILLS_FOLDER` /
`CIP_SHAREPOINT_PROJECTS_FOLDER`. Empty both to go back to the local folders.

---

## A run failed with "Refused to write outside a project's AI FILES folder"

**Symptom.** A run fails while publishing, with that message and a path.

**Cause.** The worker only ever creates files in `<project>/AI FILES/`
(`assertAiFilesPath` in `lib/modules/cost-intelligence/folder-store.ts`). The
SharePoint grant covers all of BID-DOC, so this check is what keeps writes there.
A path with `..`, `.`, a backslash or an empty part is refused too. Nothing was
written.

**Fix.** A bug, not a setting: find what built the path (`publishOutputs` in
`worker.ts`). Do not widen the check.

If the publish fails with "SharePoint answered 403" instead, the CIP app has read
but not write on BID-DOC; the grant's role has to be write.

---

## Cost Intelligence worker in Azure

**What it is.** A Container Apps Job, `<baseName>-cip-worker` (`cipWorkerJob` in
`infra/main.bicep`). Every 15 s it counts queued runs (and running ones whose
heartbeat stopped) and starts one execution per run, up to 3 at once; each runs
`cip-worker.ts --once` and exits. It reads projects and skills from SharePoint and
creates outputs only in `<project>/AI FILES`. It costs nothing while idle.

**Deployed 2026-10-20.** The job is `phbplat-prod-cip-worker`, created by a
manual template deployment with `enableCipWorker` true and running
`cip-worker:1ccd6fb`; the CIP app registration's federated credential for the
platform's identity was created the same day; the Key Vault secret
`ANTHROPIC-API-KEY-CIP` exists and the job references it; and the repository
variable `AZURE_CIP_WORKER_JOB` is set, so `deploy.yml` points the job at a
new `cip-worker:<sha>` on every merge to `main`. The steps below are how it
was done, kept as the procedure for an empty resource group.

**The image holds production dependencies only (2026-11-18).**
`Dockerfile.cip-worker` was slimmed the way `Dockerfile.bas-reports` was:
`/app` is the `node` user's from its first layer instead of re-owned at the
end, and the install is `npm ci --omit=dev`. One local build of each from the
same source: **5.24 GB before, 2.24 GB after**, as `docker image ls` reports
it. So an execution that fails within seconds on `ERR_MODULE_NOT_FOUND`, or
with `npx` offering to install `tsx`, has the same cause and fix as the
Reports jobs: a package the worker loads is under `devDependencies` -
*Reports: a job execution fails with `Cannot find package` or
`ERR_MODULE_NOT_FOUND`*. `tests/bas-reports-jobs-env.test.ts` walks
`scripts/cip-worker.ts`'s import graph against `dependencies` and should fail
first. The skills' `docx` and `pptxgenjs` are global installs outside `/app`
and unaffected.

**Turning it on, once, in this order.**

1. Create the Key Vault secret `ANTHROPIC-API-KEY-CIP` by hand, in the Portal
   (Key Vault Secrets Officer on the vault). It is Cost Intelligence's own key,
   not the platform's `ANTHROPIC-API-KEY`. Never pass it as a parameter: it would
   be in the deployment history.
2. Check the CIP app registration has a federated credential for the platform's
   user-assigned identity (`managedIdentityClientId` output).
3. In `infra/main.parameters.json` set `enableCipWorker: true`, `cipAppTenantId`,
   `cipAppClientId` and the two `cipSharePoint*Folder` values (`ids:<driveId>/<itemId>`). Set `containerImage` and `cipWorkerImage` to the
   images now running (on first enable, `cipWorkerImage` is the image you built with `az acr build`). It has no default.
4. `az deployment group what-if ...` (see `infra/README.md`), review, then `create`.
   Pass `containerImage` and nothing secure: `postgresAdminPassword` and
   `authSecret` are omitted, and omitting them leaves the server's password and
   both vault secrets exactly as they are (since 2026-10-21). The job reads
   `DATABASE-URL` by reference, so the version already in the vault is the one it
   gets.
5. Set the repository variable `AZURE_CIP_WORKER_JOB` to the `cipWorkerJobName`
   output. From the next push to `main`, `deploy.yml` builds `cip-worker:<sha>` and
   points the job at it. Until it is set those steps are skipped.

**Runs stay Queued in production.** `az containerapp job execution list --name
<job> -g <rg>` shows whether executions start. None: the scale rule cannot reach
the database (the secret, or the firewall's Azure-services rule). Executions that
fail at once: `az containerapp job logs show`; a missing ANTHROPIC_API_KEY or CIP
setting is named in the first lines.

---

## The change-order shadow run (Phase 12 Part E)

**What it is.** For the window `docs/phase-12-part-e-plan.md` describes, the
containerised change-order engine and classifier run in Azure against a
**copy** of the SharePoint tree while the laptop keeps running the real
process, and their answers are compared. Three Container Apps Jobs from the
`phb-co-engine` image, all behind `enableCoShadow` in `infra/main.bicep`
(off by default; `coEngineImage` and eight plain values beside it), in the
pattern of the nightly backup job:

| Job | Trigger (UTC) | Does | Identity it reads live with | Identity it writes the copy with | Secret |
|---|---|---|---|---|---|
| `<baseName>-co-shadow-feed` | `45 11-22 * * 1-5` | captures new items and intake COs from the live tree; at 12:45 and 17:45 takes the state snapshot (trackers downloaded and read in memory, index, logs, intake state, the spec's hash); builds a batch; runs the classifier's pass on it; rechecks every live item it touched | `phb-co-engine-reader` (Read only, GET only) | `phb-co-engine` (Write on the scratch root; the live folder refused by name) | `CO-ANTHROPIC-API-KEY` by reference |
| `<baseName>-co-shadow-collect` | `0 16,21,23 * * 1-5` | collects the laptop's answers wherever Response 2 moved the folders; replays every captured intake attempt and diffs it; scores every item with both sides; writes the report and `reports/WINDOW.md`; writes `STOP` on the one row that stops the window | the same | the same | none |
| `<baseName>-co-classify` | manual | the Part D job, for one batch by hand during an investigation | - | the engine app | the key, by reference |

The crons are UTC and assume Eastern **standard** time (DST ended
2026-11-01): the laptop's 08:00 and 13:00 ET are 13:00 and 18:00 UTC, the
snapshots are a quarter before each, the collections three hours after each
and at the end of the day. March 2027 moves them by an hour, in a commit
that says so. Both scheduled jobs' timeouts are shorter than their intervals,
so two of the same job never overlap.

**Where everything is.** The copy's root (`coShadowRoot`, a sibling of
`CO Managment Process` in the AI Sandbox library, containing `scratch`):

```
README.txt            says it is not the live tree and when to delete it
items/<item_id>/      a captured email: request, body, attachment NAMES, item.json,
                      and the laptop's answer once collected (renamed by role)
snapshots/<label>/    the state before a laptop run
intake/<CO>/          inputs, the laptop's attempt artifacts (renamed), state, replays/
batches/<id>/         one container pass: step2/, trackers/, results/, pass.json, calls.jsonl
reports/<utc>.md      one report per collector run; WINDOW.md is the running state
captures/<run>.json   one manifest per feed or collector run, with the live items it
                      touched and whether any changed
STOP                  present = the window is stopped (below)
```

The job logs carry the same report (`az containerapp job logs show -n
<baseName>-co-shadow-collect -g <resource group> --container collect`), out
of order as Log Analytics returns them; the file in the copy is the record.

**Turning it on, once, in this order.**

1. Request 6 has landed (*What to ask IT for*). Check as the app in Graph
   Explorer: a `GET` of the live folder's children answers 200, a `PUT` of
   any name under it answers 403.
2. The first read of the live trackers, by hand, as the reader app from
   inside Azure - each downloaded and its tables read in memory, through
   the feed's own `LiveReader.tables` - with `eTag`, `cTag`,
   `lastModifiedDateTime` and `size` recorded before, straight after and
   eight minutes after, and Phase 11's table-binding check repeated the
   same day (plan § 2c). If that read changed anything, stop here and find
   what wrote the file: a download cannot. **It is not the workbook API**:
   on 2026-11-30 Graph refused that to the reader on its first call
   (`403 AccessDenied`, *Could not obtain a WAC access token*), and the
   owner switched the read to a download the same day (plan § 2c step 3).
   An image built before that change still asks the workbook API - see
   the symptom below.
3. Build the image into the registry from the `phb-co-engine` checkout:
   `az acr build --registry <registry> --image phb-co-engine:<tag> --build-arg INCLUDE_LIBREOFFICE=false .`
   The tag goes into `coEngineImage` in the gitignored parameters file as
   `<registry>.azurecr.io/phb-co-engine:<tag>`. **From a checkout that
   carries the fix of 2026-11-02** (`phb-co-engine` → *The image carries
   the job scripts the Bicep jobs run by path*): before it the image had no
   `/app/infra` at all, and every job in the table above would have failed
   on its first line. Prove the image before any job names it:
   `docker run --rm <registry>.azurecr.io/phb-co-engine:<tag>` runs the
   image's own check, which prints `phb-co-engine image OK` and now asserts
   the scripts are present.
4. Create the copy's root with its README and the deletion date (thirty
   days after cutover, decision 8): from a machine with a developer token,
   `python -m co_shadow.feed --store graph --drive-id <drive> --graph-auth static --root "<coShadowRoot>" --init --delete-after <date>`.
5. Fill the nine plain values in the parameters file (both app client ids,
   the tenant, the drive id, the copy's root, the two live tracker workbook
   paths, the image) and set `enableCoShadow` to `true`; deploy with the
   routine template command (`infra/README.md` → *Deploy*, `containerImage`
   read from the running app as always).
6. Watch the first feed run land at the next :45 (`job execution list`,
   then the log): `CAPTURED`, `SNAPSHOT` on the first run whatever the hour,
   `BATCH` if any item was captured, `LIVE ITEMS TOUCHED n  CHANGED DURING
   THE READ 0`. The first **clean batch** - items captured before a laptop
   run with a snapshot that preceded it - is the window's day one; write the
   date in `docs/phase-12-part-e-verification.md`.

**The daily read.** Open the newest `reports/<utc>.md` in the copy (or the
collector's log). In order: a STOP section if one was written; FAIL rows,
each with its bar and both answers and, on the next day, *stability over
4 runs*; *Container more cautious* (never a failure; a pattern of three on
one reason is called out); named divergences; not-comparable rows with the
cause; totals; the Q&A content section for a person to compare; intake
replays with the differ's classes; the path coverage table; housekeeping -
live items changed during today's reads (expected 0), the laptop's
`run_summary.md` modified time, spec drift, laptop run days seen. Weekly,
fold the week into the verification record.

**Pausing the shadow is free; nothing live depends on it.**
`az containerapp job stop` ends a running execution. To stop the schedule,
park the two crons (`coShadowFeedCron`, `coShadowCollectCron`) and deploy,
or delete the two jobs - *Alerts (Phase 13 Part B)* → *How to pause a
schedule deliberately* has both. **`enableCoShadow` set to `false` and a
deployment stops nothing**: a template deployment leaves a job the template
no longer names exactly as it is, schedule included (read from a what-if on
2026-12-09; this paragraph said the opposite until then). After cutover the
schedule is the live one, and pausing it then stops the pipeline
(`docs/PHASE-14.md` 3.2). Once `enableAlerts` is on, a paused feed or
collector is a `PHB job silent` email every six hours until it runs again
or its rule is disabled, which is the point.

### Symptom: the feed fails at the snapshot with `403 AccessDenied` - *Could not obtain a WAC access token*

The log shows `CAPTURED` and then a traceback ending in `list tables of
'.../Bid Tracker.xlsx': HTTP 403 AccessDenied 'Could not obtain a WAC access
token.'`; no `SNAPSHOT` line, no batch, the execution Failed. Every hourly
run fails the same way, because with no snapshot yet every run tries to
take one.

**Cause.** The image predates the change of 2026-11-30 and reads the
trackers through the Graph workbook API. The reader's grant is Read on one
folder, and Excel for the web will not act on a folder-scoped app-only
grant - the first deliberate read was refused exactly this way on both
trackers (plan § 2c step 3). Nothing was read and nothing changed.

**Fix.** Build the image from `phb-co-engine` `main` at or after the
change (the reader's `tables` downloads the workbook and calls
`tables_from_xlsx`; `tests/test_tracker_tables.py` exists), put the new
tag in `coEngineImage`, and deploy with the routine command. Do not ask
IT for a site-wide grant to make the workbook API work: that widens the
reader from one folder to the whole site, and the download needs
nothing more than the grant it has.

### Symptom: a job execution fails at once with `sh: /app/infra/<script>: not found`

The image the job names predates the fix of 2026-11-02: the Dockerfile
never copied `infra/` and the deny-by-default `.dockerignore` never let it
back in, so the image carried no job scripts although the Bicep runs every
job as `sh /app/infra/<script>`. Nothing ran and nothing live or in the
copy was touched - the shell stopped before Python started. Rebuild the
image from a `phb-co-engine` checkout that includes the fix (step 3
above), confirm with `docker run --rm <image>` that the check prints
`phb-co-engine image OK`, put the new tag in `coEngineImage` and redeploy.

### Symptom: the feed exits 3 and its log reads `STOP PRESENT`

The window is stopped. A `STOP` file sits at the copy's root; the feed reads
it and does nothing - no read of the live tree, no pass. The file holds one
line per reason with the run that wrote it. Read it, investigate the item or
the read it names (the two sections below), record the finding in
`docs/phase-12-part-e-verification.md`, and delete the file from the copy
in SharePoint. The next feed proceeds. Nothing is lost while it is stopped:
the laptop runs the real process throughout, and items that arrived
meanwhile are captured when the feed resumes (paired with a later snapshot
and reported as not comparable where that matters).

### Symptom: the collector wrote STOP - `the laptop declined and the container decided`

The one row in the equivalence doc that stops a window: on one item the
laptop said `needs_human` and the container decided. The safety property
has inverted for that item. Do not remove `STOP` until it is understood.
Read the item's `response-classification-payload.json` under `items/` (the
laptop's) beside `batches/<id>/results/<item>.json` (the container's), and
the item's `review_text` on the laptop's side for why it refused. Then the
equivalence doc's Part 4: request three re-runs (`rerun/<item>.json` with
`{"item_id": ..., "runs": 3}` in the copy, or let the collector's FAIL path
do it) and read the stability line. A consistent container that decided
where the laptop refused is a finding about the prompt or a rule; the laptop
is right until proven otherwise, and nothing is tuned to match. Record it;
if a prompt or rule changes, that is a new prompt version and the window's
count restarts for that judgment.

### Symptom: a report says `live items changed during the read`, and STOP was written

The reader recorded every live item's `eTag`, `cTag`,
`lastModifiedDateTime` and size when it first saw it and read them all
again at the end of the run; one differed. The reader cannot write - its
grant is Read and its session has no verb but GET - so something other than
the reader changed the item during the run, and the manifest
(`captures/<run>.json`) names it with both fingerprints. A
`classify_request.json` or a queue folder changing is the laptop or a flow
at work in the same minute: compare the times, record it, remove `STOP`.

**SharePoint changes an Office file the first time its content is
served**, and the reader's download is such a time. What it does depends
on the column schema embedded in the file (a `customXml` part,
`ct:contentTypeSchema`). If that schema matches the library's current
one, only the tags move. If it is stale, SharePoint rewrites the file
before serving it. Both were seen, and they need opposite handling.

- **Tags moved by one; size, modified time and version unchanged.** The
  file's schema was current, so nothing in it changed. Seen once, on the
  master tracker on 2026-11-30, and a second download moved nothing.
  - Confirm with the item's version history (`GET
    /drives/<drive>/items/<id>/versions`, metadata only): no new version and
    no new modified time means nobody saved it.
  - Record it, remove `STOP`, and let the next run read the item again.
  - If the same item moves a second time, it is not this case.
- **Tags moved by one and the size GREW; modified time, modifier and
  version count unchanged.** SharePoint replaced the stale schema with the
  library's current one. With version 12, the current schema since late
  August 2026, every file grows by exactly **2,623 bytes**; a folder grows
  by that times its Office files. This is not harmless when the file is a
  CO's **Inbox workbook** (directly in a CO folder under `1 - New
  Requests`). The laptop decides whether an intake was resubmitted from the
  SHA-1 of the whole workbook, so at its next run it scrubs an incomplete CO
  again and Intake 2 drafts a second PM resend, or it logs a false duplicate
  for a complete CO. Seen on 2026-12-01, on 13 files of the test CO ZZ FLOW2
  PR-03 (`docs/phase-12-part-e-verification.md` → *Day one*, the 2026-12-01
  entry). Do this:
  1. **Leave `STOP` in place.**
  2. From `captures/<run>.json`, list the changed files. For each, note
     whether it is an Inbox workbook (an input) or a file in an `NN`
     attempt folder.
  3. Confirm it is the schema rewrite, from the copy and not the live tree:
     - Open the copied file as a zip. Its last entry is `customXml/item1.xml`
       (a document: `item2.xml`), holding `ct:contentTypeSchema` with
       `ma:contentTypeVersion="12"`.
     - There is a `[trash]/NNNN.dat` entry that is four `0xFF` bytes and
       then zeros.
     - The size grew by exactly that appended entry's span plus 62.
     - The manifest's byte count equals the after size: the reader only
       ever receives the rewritten file.
  4. For each Inbox workbook, read the laptop's next run report
     (`AI Files/CO Intake Engine/run_reports/Workflow_Run_Report_<date>_<time>.md`).
     - If the CO is under *Processed this run* when nobody resubmitted it, a
       second PM resend draft exists in `changeorder@`, with the subject
       `[<CO>] Change Order Request - Additional Information Needed …`.
     - Tell the person working the mailbox. It is theirs to delete, and it
       is never sent by itself.
  5. Record the event in the verification record, then delete `STOP`. The
     rule is the owner's, decided 2026-12-02: the feed keeps stopping on any
     size change, and the person deciding to resume does steps 2-4 first.
     Nothing in the feed treats this case as benign by itself. The cause is
     fixed at cutover, not here (`docs/PHASE-14.md` item 1.13).

  Today every Office file the feed reads carries the current schema, so no
  rewrite is expected from them. The case comes back in two ways: a stale
  file enters a CO folder (an intake placed by hand, or a CO moved out of
  `Archive/`), or someone changes the library's columns, which makes every
  file in it stale.

**A tracker's fingerprint changing any other way on a snapshot run, with
nothing else writing it** - a new version, a new modified time, or the
tags moving on every read - is what a download cannot cause: stop the
schedule (*How to pause a schedule deliberately*; the flag off does
not stop it), repeat the hand-run read with the fields
recorded, and find the writer before the next run. The read has been a
download since 2026-11-30 (plan § 2c step 3); there is no other read
path to switch to.

### Symptom: the laptop scrubbed an incomplete CO again although nobody resubmitted it, and a second PM resend draft appeared

The run report lists the CO under *Processed this run* with a new attempt
folder. The PM sent nothing new. In `changeorder@` there is another
`[<CO>] Change Order Request - Additional Information Needed …` draft. For
a complete CO the run report says *new intake file but CO is already
complete/transferred - marked duplicate* instead.

**Cause.** The intake workbook's bytes changed without a new submission.
The laptop's engine detects a resubmission from the SHA-1 of the whole Inbox
workbook (`_file_sig`; `extra.intake_sig` in `Change Order
Intake/state/<CO>__*.json`), so any change to the file counts as one.
SharePoint makes that change the first time it serves an Office file whose
embedded column schema is older than the library's: it replaces the schema
inside the file, and the size grows by about 2.6 KB while the modified time
and version stay the same. Observed for the shadow reader's Graph download
on 2026-12-01. It is inferred, not tested, for anything else that has
SharePoint serve the file, such as opening it in the browser.

**Fix.**
- The new draft is a duplicate. The person working the mailbox deletes it;
  nothing sends it.
- Check the workbook's server size against an older copy. In the state
  record, the CO's `intake_sig` will have changed with no new `intake_*.json`
  in the Inbox folder.
- If the shadow window is running, its `STOP` entry for that run names the
  file. Follow *a report says `live items changed during the read`* above.

Do not edit the state record to restore the old signature. The laptop's
state belongs to the laptop. Signing an intake by its content instead of
its bytes was decided on 2026-12-02 as a cutover item, for the laptop's
engine and the cloud's (`docs/PHASE-14.md` item 1.13). Until then the
laptop's engine signs the whole file, and this can happen again.

### Symptom: the collector fails with `No module named 'shadow_intake_replay'` and `reports/` stays empty

Every `<baseName>-co-shadow-collect` execution fails within seconds with
that `ModuleNotFoundError`, and no report or `WINDOW.md` is written. The
feed is unaffected.

**Cause.** The image predates `phb-co-engine` #23. Before it, the collector
looked for its intake instrument three directories above itself
(`/app/AI Files/tests`) instead of four (`/app/tests`). The suites never
noticed, because each one runs with `tests/` already on the path. Seen on
every collector run of 2026-12-01.

**Fix.** Build the image from `phb-co-engine` `main` at or after #23 (step
3 under *Turning it on*). Its own `docker run --rm <image>` check now loads
the instrument and fails if it cannot. Put the tag in `coEngineImage` and
deploy with the routine command.

### Symptom: the feed's log reads `READER APP PRESENT:` with nothing after it, or every read answers 403

`CO_READER_APP_CLIENT_ID` is blank on the job (`coReaderAppClientId` in the
parameters file), or the reader app has consent for
`Files.SelectedOperations.Selected` and no grant on the folder yet
(Request 6). The reader refuses to run as the engine app, by design, so
there is no fallback: fill the value, or wait for the grant. Nothing has
been captured; nothing live was touched.

### Symptom: a report says `SPEC DRIFTED`

The live `CO_Response_Agent_SKILL.md` no longer hashes to the repository's
mirror (`Change Order Step 2/CO_Response_Agent_SKILL.md` in `phb-co-engine`,
copied into the image). SharePoint is authoritative until cutover, so the
laptop is now working to a rubric the container's prompts were extracted
from an older copy of. Re-capture the mirror, re-extract the enabled steps'
sections (`python -m co_classifier.spec_extract <step> <new version>`), and
ship the new prompt version; the window's count restarts for the judgments
whose extract changed. Until then every report carries the line.

### Symptom: a report says `laptop silent today`

The laptop's `run_summary.md` has not been modified for more than 26 hours
on a weekday. The laptop did not run its classifier, or ran and did not
write the summary. That is the laptop's problem, not the container's - the
pipeline's own characteristic failure, which Phase 13's silence alert will
watch for the cloud job - and the inventory saw it before (§ 5, the morning
runs). Check the Cowork app on the laptop. Items that arrive meanwhile are
captured and run by the container; their comparison waits for the laptop.

### Symptom: a FAIL row in a report

A disagreement to investigate, named by bar with both answers. The
collector requested three re-runs the first time it saw it; the next
report's line *stability over 4 runs* says `equivalent` (the container is
self-consistent: now the laptop is right until proven otherwise - read both
answers and the item) or `unstable` (the container disagreed with itself: a
prompt or schema under-constrained, which is its own finding and never a
reason to tune toward the laptop). Nothing is changed on one disagreement;
a prompt change is a new version and a restart for that judgment.

### Symptom: an intake replay reads `DIFFERS`

The engine's half: the laptop's Gate A artifacts for one CO attempt against
the container's replay of the same inputs, compared by
`tests/co_output_diff.py` with the state-prefix rule on. The report lists
the differ's classes and files. A `content differs` on a workbook, a
document or the Gate A payload is the laptop's engine and the repository's
disagreeing on that input: the laptop runs the pre-Part-B engine with the
operator's in-place edits (`docs/PHASE-14.md` → *The cutover diff*), so first
check whether the difference is one the cutover diff already names (the
intake rule, 1.1) or an edit the laptop's engine carries that the repository
does not - the laptop is right until proven otherwise, and the finding goes
on the cutover diff. `only on the laptop` of a PDF or a flow-written file is
set aside and said in the notes; anything else only on one side is a
finding. `ENGINE FAILED` carries the stderr tail.

**One `DIFFERS` that is not the engines': `state.json - state (prefix
rule): verdict: laptop 'pending scrub' / container 'incomplete'`**, with
every other file of the attempt agreeing, on a CO the laptop has scrubbed
more than once. The image predates `phb-co-engine` #27: the comparison read
the laptop's history entry from before the replayed run instead of the one
that records it. Seen on `ZZ FLOW2 PR-03` 01, 2026-12-04
(`docs/phase-12-part-e-verification.md` → *The first live replays*). Build
the image from a checkout with #27 and deploy; nothing in the copy needs
deleting, because a `DIFFERS` recorded by the older comparison is compared
again on the next collector run. The same line on an image that has #27 is
a real difference at Gate A.

To tell it from the two other things the same line could be, read three
things in the copy; nothing needs running.

1. **Was the laptop caught in the middle of a run?** Open the captured
   `intake/<CO>/state.json`. If its top-level verdict is not `pending
   scrub` and its `updated_at` is well before the replay, it was not.
2. **Has the laptop moved on?** Its `history` is longer than the history
   in the container's state under `batches/<the replay's batch>/`. That is
   the case the defect needs, and it is not itself a difference.
3. **Did the engines agree?** Count the container's history entries, N,
   and read the laptop's entry number N + 1. If it carries the container's
   top-level verdict, attempt and Gate A status, they agreed and the line
   is the comparison's. If it does not, or the attempt's Gate A payload is
   among the files that differ, it is a real difference.

Worked through for `ZZ FLOW2 PR-03` 01 on 2026-12-07:
`docs/phase-12-part-e-verification.md` → *The same line at 23:00 UTC, and
the three explanations checked one by one*.

### Symptom: every intake replay reads `ENGINE FAILED`, and the stderr is `unrecognized arguments: --managed-identity-client-id`

The report's *Intake replays* section shows `run_workflow.py exited 2` for
each attempt, with the engine's usage text, and the same lines come back in
every later report although no replay is listed as run.

**Cause.** The image predates `phb-co-engine` #24. The replay instrument
passed the managed identity to the engine under the collector's name for
it; the engine's parser calls it `--graph-identity-client-id`, so it
refused the command before doing anything. Seen on 2026-12-02 and 12-03.
The repeat is the second half: an attempt with a record was never retried.

**Fix.** Build the image from an engine checkout that has #24, set
`coEngineImage` in the parameters file, deploy (*The change-order shadow
run*, step 3). Nothing in the copy needs deleting. From #24 on, a record
whose command the parser refused (exit 2, usage text) is still pending,
and the next collector run replays it from `intake/<CO>/inputs`, in a new
timestamped folder under `batches/`. Any other `ENGINE FAILED` is the
engine's own failure on that input: it is recorded once and stays.

### Symptom: a CO the laptop scrubbed as complete never appears under *Intake replays*

The copy has `intake/<CO>/inputs` and `state.json` and no `attempts/`
folder, and no report names the CO.

**Cause.** A complete CO is transferred within minutes of its scrub, and
the transfer moves the laptop's attempt folder to
`CO In Progress/<CO>/AI FILES/NN`. The capture reads attempts only under
the three intake buckets, so the hourly feed arrives after the folder has
gone. Seen on `CCHMC Temp Lab CD`, 2026-12-03
(`docs/phase-12-part-e-verification.md` → *Week 1*).

**Fix.** Build the image from an engine checkout that has `phb-co-engine`
#25 (approved by the owner, 2026-12-04). From it on, the feed also reads
`CO In Progress/<CO>/AI FILES/NN` for every CO whose inputs the copy
holds, with the same read-only reader, and the next collector replays the
attempt. Nothing is lost by the wait: the laptop's files stay in the live
folder, and an attempt the copy lacks is taken whenever the new image
first runs. On an older image, a missing complete CO is this, not a failed
job.

**Reading the replay of such an attempt.** Its notes begin *captured after
the transfer*. The folder holds one workbook under the transfer's name,
compared as `<stem> - Review.xlsx`; the container's Vendor Copy and Intake
Form are listed as *filed elsewhere ... not compared* and are not
differences. `content differs` on the Review workbook of a transferred
attempt has one extra cause to rule out first: that the transfer's
workbook is not the Review workbook after all, which was inferred from one
CO's file sizes (`docs/phase-12-part-e-verification.md` → *Week 1*).

**A CO never seen in a bucket is still not captured.** The capture looks
only for COs whose inputs it already holds. A CO that arrives, is scrubbed
and is transferred all between two hourly feeds has no inputs in the copy
and is not looked for.

### Symptom: `WINDOW.md` counts laptop run days before any clean batch

`laptop run days seen` rises on every day the laptop's `run_summary.md`
changes. The floor counts from the first clean batch (plan § 8), which the
line does not check. Take the floor's count from the verification record's
*Day one* table and *Week by week*, not from this line.

The rule to count by, since 2026-12-04 (plan § 14b): day one is the day of
the first clean batch. After it, a weekday counts when the laptop ran and
a snapshot was taken that day before that run, whether or not any item
arrived. Compare the day's `snapshots/<label>/snapshot.json` `taken_utc`
with the *laptop's run_summary.md last modified* line of that day's
reports.

### Symptom: the report still lists a FAIL the record says is excluded

`ZZ-PMTEST-0001` and `2026-07-16 - TEST Fix2 drain verify A [ZZ FIX2
DT-01] 125455` appear under *FAIL rows* in every report, and `WINDOW.md`
counts them.

**Cause.** Their laptop-side results are test files written by hand in
July, not classifier output. The owner excluded both on 2026-12-04 under
plan § 8's sixth explanation (§ 14b). The exclusion is in the verification
record; the scorer is not told, so it goes on scoring them.

**Fix.** None needed. Read a report's FAIL count less these three rows. A
FAIL on any other item is a real row: explain it in the record under one
of § 8's words before anything else.

### Symptom: a row reads `not comparable`, with a cause

The cause is one of the scorer's named ones: *captured after the laptop's
run (race window)* - the item arrived in the quarter hour between a
snapshot and the laptop's run, so its count and Q&A rows are compared
against a later state; *the sender's company is in today's Responded
emails*; *that CO is closed or cancelled in today's tracker*; *that CO Key
is on no row*; *tracker unreadable*. None is a failure; each is counted in
the report so a pattern is visible.

## Alerts (Phase 13 Part B): where they go, what each email means, what to do

**What it is.** Azure Monitor alert rules in `infra/main.bicep`, all behind
`enableAlerts` (off by default), all emailing ONE action group,
`<baseName>-alerts`, whose addresses are the `alertContactEmails`
parameter. Two kinds of rule, because a job has two kinds of failure:

| Kind | Rule name (the email subject carries it) | Fires when | Rule in the template |
|---|---|---|---|
| Failure | `PHB job failed - <job>` | an execution of that job ended in failure: retries exhausted (`BackoffLimitExceeded`) or the replica timeout (`DeadlineExceeded`) | `jobFailedAlerts`, one per job that exists |
| Silence | `PHB job silent - <job>` | no execution of that scheduled job **completed** inside its lookback while one was due | `jobSilentAlerts`, one per scheduled job |
| Silence | `PHB job scaler cannot reach the database - <worker>` | the scaler of an event-driven worker (Cost Intelligence, Knowledge Base, BAS Reports) failed to query the database more than `alertScalerFailuresPer30Min` times in thirty minutes | `jobScalerFailedAlerts`, one per event-driven job |
| Metric | `PHB database is not alive - <server>` | `is_db_alive` was 0 for five consecutive minutes | `dbAliveAlert` |
| Metric | `PHB database storage is filling - <server>` | `storage_percent` averaged above `alertDbStoragePercent` for an hour | `dbStorageAlert` |
| Metric | `PHB web app server errors - <app>` | more than `alertAppServerErrorsPer15Min` HTTP 5xx responses in fifteen minutes | `appServerErrorsAlert` |

The job rules read the environment's own system log,
`ContainerAppSystemLogs_CL` in the Log Analytics workspace, which is the
execution history of every job in the environment. What that log says was
read from the live workspace before the rules were written
(`docs/phase-13-verification.md`): a finished execution logs `Reason_s`
**`Completed`** with its `ExecutionName_s` set; an execution that failed logs
**`BackoffLimitExceeded`** - the two real cip-worker failures of 21 and 22
October did - or **`DeadlineExceeded`** on the timeout. A retry that
succeeds is a `Completed` execution and no alert, which is what
`replicaRetryLimit: 1` on the backup job means.

**Built 2026-11-02 on a branch held for five weeks, brought up to `main`
on 2026-12-08, not deployed, and no rule has fired.** In those weeks `main`
gained three jobs with no rule - the Knowledge Base worker and the two BAS
Reports jobs - and they have rules now; every rule was then read back
against the jobs' real history, which is where the shadow collector's band
was found an hour too long (*What silence means per job*, below).
*Testing the alerts* below is the list of what remains.

### Where the alerts go

`alertContactEmails` in the gitignored parameters file. **In production it is
`controlls@phb1899.com`** - the Controls shared mailbox the building-automation
side already uses, with two L's; the owner's decision of 2026-11-02. The
parameters file carried neither the address nor `enableAlerts` on 2026-12-08;
they go in together (*Testing the alerts*, step 1). Since 2026-11-17 the
same mailbox is the one BAS report email is built to send **from**
(*Turning report email on*); an alert arrives **in** it, from Azure
Monitor's own no-reply address (documented as `azure-noreply@microsoft.com`;
not yet seen here), and no code of the platform's sends it. It is a shared
mailbox,
not a person's inbox, and nothing in the platform reads it: the one mailbox
the platform reads is `CO_MAILBOX`, `changeorder@phb1899.com`, and the Graph
app's ApplicationAccessPolicy denies it every other mailbox (*What to ask IT
for*). **A shared mailbox or an M365 group, never a person** (`CLAUDE.md`
prohibition 6; `docs/PHASE-13.md` → *Dependencies*): an alert bound to an
individual stops being read the day they leave, and nothing says so. The
address is not in the template or the example parameters, which name no
organisation, and `tests/deploy-guards.test.ts` holds both to that; the
parameters file is where it lives, and this paragraph is where it is written
down. The template refuses a deployment with
`enableAlerts` true and the list empty, because rules that email nobody are
worse than none. The budget (`budgetContactEmails`) keeps its own list and no
action group, on purpose - *The database has no auto-stop, and the budget
cannot stop anything* - and the two are not merged. Every email uses Azure's
common alert schema: the rule name in the subject, the rule's description -
which names the runbook heading below - in the body, and for a log rule a
link to the query's rows.

### Turning the alerts on, once

1. Decide the address (above). It has to exist and be read.
2. The log rules are validated against the workspace when they are deployed,
   so the environment must have written `ContainerAppSystemLogs_CL` at least
   once - true of production since August 2026, not of a fresh resource
   group. Turn `enableAlerts` on only after the first real revision has run.
3. In `infra/main.parameters.json`: `enableAlerts: true`, `alertContactEmails:
   ["<the group address>"]`. For the BAS collector check, also
   `enableBasCollectorCheck: true` - it runs the backup image, so **rebuild
   that first, from a `main` that has this change** (`infra/README.md` → *The
   backup image is built by hand*; the same build carries both scripts, and
   an image built before it has no check script at all).
4. `what-if`, then the routine template deployment (`infra/README.md` →
   *Deploy*). Expect one action group, three metric rules, and one failure
   rule per job, one silence rule per scheduled job and one scaler rule per
   event-driven job that is enabled. **A scheduled job created in the same
   deployment as its silence rule may email `silent` once**, before its
   first run has completed: the rule is right, the job is new.
5. Confirm: `az monitor action-group show -n <baseName>-alerts -g <resource-group>`
   lists the address; `az monitor scheduled-query list -g <resource-group> -o table`
   and `az monitor metrics alert list -g <resource-group> -o table` list the
   rules, every one `enabled`. Where the `scheduled-query` extension will
   not load, `az resource list -g <resource-group> --resource-type
   Microsoft.Insights/scheduledQueryRules --query "[].name" -o tsv` lists
   the same rules by name.
6. **Make one fire** (*Testing the alerts* below). A rule that has never
   fired is a hope, not a control.

### A job failed

**Symptom.** An email `PHB job failed - <job>`. The body carries the log row:
`BackoffLimitExceeded` means the replica exited non-zero and the job's retry
limit was reached (0 on every job but the backup and the Reports scheduler,
which retry once);
`DeadlineExceeded` means the replica was still running at `replicaTimeout`
and was killed.

**Where the logs are.**

```bash
# the execution and its status
az containerapp job execution list -n <job> -g <resource-group> -o table
# what the script printed (every script in this platform says what failed before it exits)
az containerapp job logs show -n <job> -g <resource-group> --container <container> --execution <execution>
# the platform's side: image pull, OOM, the timeout
az monitor log-analytics query -w <workspace-id> --analytics-query "
  ContainerAppSystemLogs_CL
  | where JobName_s == '<job>' and ExecutionName_s == '<execution>'
  | project TimeGenerated, Reason_s, Log_s | order by TimeGenerated asc"
```

**What the common causes look like, by job.**

| Job | First place to look | Seen before |
|---|---|---|
| `<baseName>-db-backup` | the script's last line and the system log beside it - *Nightly database backup* → *The nightly backup failed* has the table | 2026-11-23 to 2026-12-04, thirteen executions: `OOMKilled` during the upload |
| `<baseName>-bas-collector-check` | `BAS COLLECTOR SILENT:` in the log is the collector, not the job - *The BAS collector is silent* below. Anything else (`connection refused`, `password authentication failed`) is the database or the secret | - |
| `<baseName>-cip-worker` | `OOMKilled` in the system log beside the failure: the run needed more than 4Gi (21 and 22 October, both times); or the first lines of the console log naming a missing variable | 2026-10-21, 2026-10-22 |
| `<baseName>-kb-worker` | the first lines of the console log - *Knowledge Base worker in Azure* | - |
| `<baseName>-bas-reports-sched`, `-worker` | the first lines of the console log. A missing variable or package at startup fails every execution, and the scaler starts the worker again while work is queued - *Reports: a job execution fails at startup naming a web-app variable*; *Reports: a job execution fails with `Cannot find package`* | 2026-11-11 and 12: the worker, 1,446 executions overnight |
| `<baseName>-co-shadow-feed`, `-collect` | the script's own last line. Exit 3 with `STOP PRESENT` is the feed refusing to run past a STOP file, hourly, until a person clears it - *The change-order shadow run* → *the feed exits 3* | 2026-12-01 and 02: seventeen feed and five collector executions |
| any | the execution shows `Failed` and the log is empty: the image could not be pulled (`MANIFEST_UNKNOWN`, or `AcrPull` missing) - `az containerapp job execution show` names it | - |

**How to re-run once, safely.** `az containerapp job start -n <job> -g
<resource-group>` starts one execution with the job's own configuration.
Every scheduled job in this platform is safe to run again: the backup writes
a new dump under a new name, the collector check reads, the shadow jobs are
idempotent by item id (`docs/phase-12-part-e-plan.md` § 5). Do not start a
second execution while one is running - `execution list` shows `Running` -
because `parallelism: 1` bounds one *execution*, not two started by hand.

### A job is silent

**Symptom.** An email `PHB job silent - <job>`: no execution of that job
**completed** in the last N hours (the rule's `alertXxxSilenceHours`) while one
was due. It repeats every six hours until something completes. This is the
alert the pipeline has never had before and the failure it has already
suffered (`docs/PHASE-13.md` → *Goal*): a job that hangs, never starts, or
was quietly switched off produces no failure event, and this is what notices
it.

**What the rule read.** The email links to the query's result: one row,
with `completedRuns` 0, the hour (UTC) and `lookbackFrom`, the moment since
which no execution of the job logged `Completed`. The query returns that
row only when a run was due and none completed, and no row otherwise; to
see the count on a quiet day, run the rule's query in the workspace without
its last two lines.

**Tell the three cases apart, in this order.**

1. **The job is paused or gone.** `az containerapp job show -n <job> -g
   <resource-group> --query "properties.{trigger:configuration.triggerType,
   cron:configuration.scheduleTriggerConfig.cronExpression,
   state:provisioningState}"`. *Not found*: the job was deleted by hand. No
   template deployment removes a job, with its flag on or off, and none
   removes its rule, so a job deleted on purpose leaves its rule asking
   after it until the rule is deleted too. *Found, with a cron that is not
   the template's*: somebody parked it (*How to pause a schedule
   deliberately*, below). *Found, right cron, no recent execution in
   `execution list`*: the schedule did not fire - a support ticket, nothing
   in this platform stops a schedule.
2. **The job is hung.** `execution list` shows `Running` with a `startTime`
   older than its `replicaTimeout`: the platform has not yet killed it. Read
   its log for where it stopped; `az containerapp job stop -n <job> -g
   <resource-group> --job-execution-name <execution>` ends it, and the next
   schedule tick runs fresh. A hung feed or collector during the shadow window
   is a finding for `docs/phase-12-part-e-verification.md`.
3. **The environment is down.** Every job silent at once, and the web app
   returning 5xx or nothing: `az containerapp env show -n <env> -g
   <resource-group> --query properties.provisioningState`, and the Azure
   status page for the region. Nothing to do from here but wait and then
   check that the schedules resumed - a tick missed during an outage is not
   made up.

A fourth case that is not silence: the job ran and **failed** every time in
the window. Then *A job failed* has already emailed, and this one follows;
fix the failure.

**What silence means per job.**

| Job | Lookback | When the check is live | What a missed run costs |
|---|---|---|---|
| `<baseName>-db-backup` | 26 h (`alertDbBackupSilenceHours`) | always | one night without the off-server copy; the server's own point-in-time restore still covers it (*Restoring from a dump*) |
| `<baseName>-bas-reports-sched` | 1 h (`alertBasReportsSchedulerSilenceHours`) | always | no report is queued, no stale run is failed, and the automatic point assignment and hiding do not run - nothing is lost, everything is late |
| `<baseName>-bas-collector-check` | 3 h (`alertBasCollectorCheckSilenceHours`) | always | the collector is **unwatched**, not necessarily stopped - open Collection Health |
| `<baseName>-co-shadow-feed` | 2 h (`alertCoShadowFeedSilenceHours`) | weekdays, 14:00-23:59 UTC (`alertCoShadowFeedCheckFromHourUtc` / `ToHourUtc`) | a laptop run with no snapshot before it: the items of that run compare as *not comparable* (`docs/phase-12-part-e-plan.md` § 3) |
| `<baseName>-co-shadow-collect` | 8 h (`alertCoShadowCollectSilenceHours`) | weekdays, 21:00-06:59 UTC, wrapping midnight | no report that day; the laptop's answers are collected by the next run |

The check bands are the crons translated: the feed runs hourly at :45 from
11:45 UTC, so by 14:00 the 12:45 run is inside a two-hour lookback; the
collector runs at 16:00, 21:00 and 23:00 UTC, so from 21:00 an eight-hour
lookback holds the 16:00 run, and until 06:59 the next morning it holds the
23:00 run. The weekday test is made on the **start** of the lookback, so at
02:00 on a Monday the rule asks about Sunday, finds no run was due, and stays
quiet. When the crons move - *The DST decision* below - the bands move in
the same commit, and the parameter descriptions say which number follows
which cron.

**The collector's band ended at 07:59 as first written, and that hour was
wrong.** The 23:00 run completes at about 23:03, so from 07:05 an eight-hour
lookback no longer holds it, and the rule would have emailed `silent` at
07:15 UTC on every morning after a weekday: four of four in the jobs' first
week, replayed from the log on 2026-12-08 before anything was deployed. A
band's last hour must be one the lookback still reaches the day's last run
from; `tests/deploy-guards.test.ts` does that arithmetic from the cron for
both shadow jobs. **Symptom, if it comes back:** a `PHB job silent` email at
the same minutes every morning while the job's executions all read
`Succeeded`. **Cause:** a cron or a lookback moved and the band did not.
**Fix:** the band parameter, in the same commit as the cron.

### The database is not alive

**Symptom.** An email `PHB database is not alive - <server>`, severity 0:
the server's `is_db_alive` metric read 0 for five consecutive minutes. A
one-minute maintenance restart does not fire this; five minutes is an
outage. The BAS collector's writes are failing for the duration, and
anything past the JACE's buffer is lost (`docs/08-bas-and-niagara.md`).

1. `az postgres flexible-server show -n <server> -g <resource-group> --query
   "{state:state, ha:highAvailability.state}"`. `Stopped` means a person ran
   `stop` - start it (`az postgres flexible-server start`) and read *The BAS
   database must never be stopped* in `HANDOVER.md`. `Updating` is
   maintenance; `Ready` with the alert still fired is the metric lagging.
2. Not stopped: the Azure status page, then a support ticket.
3. Afterwards, Collection Health → the gaps table for what the collector
   could not write, and `Test-BasRestore.ps1` if the outage was long.

**What this rule cannot see:** a server that was stopped emits no metric at
all, and a metric rule does not fire on missing data. The collector check
(*The BAS collector is silent*) and the Cost Intelligence scaler rule both
try to **connect**, and both fire on a stopped server; that is why there are
three rules and not one.

### The database storage is filling

**Symptom.** An email `PHB database storage is filling - <server>`:
`storage_percent` averaged above `alertDbStoragePercent` (85) for an hour.
13 % on 2026-11-02 against 32 GB. `autoGrow` is `Enabled` in the template
and should be growing the disk before this fires, so the first question is
whether it still is: `az postgres flexible-server show ... --query
storage` reads `autoGrow`. `Disabled` means a template deployment or a
portal change turned it off - *The server reports the wrong auto-grow
setting* - and the server will refuse writes at 100 %, which for the
collector is indistinguishable from the server being down. `Enabled` and
still climbing: something is growing fast - `bas_readings` is the only table
that grows on its own, and `database_size_bytes` by day in the portal's
Metrics shows the slope. Resolves itself when the disk grows.

### The web app is returning server errors

**Symptom.** An email `PHB web app server errors - <app>`: more than
`alertAppServerErrorsPer15Min` (5) responses the ingress counted as 5xx in
fifteen minutes; resolves when they stop. Two shapes, told apart by the
status code in the portal's Metrics (`Requests`, split by `statusCode`):

- **503s, and nobody can sign in.** No healthy replica: the revision failed
  to start (*A template deployment fails activation*; `az containerapp
  revision list` shows the newest revision's `healthState`), or every
  replica is restarting (`ContainerAppSystemLogs_CL` → `ReplicaUnhealthy`,
  `ContainerStarted` repeating). The 26 October burst - 143 in two hours,
  all 500s - was a run of revision restarts during the custom-domain binding
  and sat above this threshold; it is the kind of thing this rule is for.
- **500s on one route, everything else fine.** An application error.
  `ContainerAppConsoleLogs_CL` for the app in the window, `Log_s` with
  `error` - *Production sign-in bounces* has the query shape. A deploy that
  touched the route is the usual cause; roll the revision back if so
  (`az containerapp revision activate` the previous one, then `ingress
  traffic set`).

A routine revision rollout produces one or two 5xx in an hour (2026-10-30)
and does not fire this. **What this rule cannot see:** the app returning
nothing at all because the environment is down, or a cold start that times
out - the ingress metrics do not record a request that never reached a
replica (*A cold start takes about 30 seconds*). An availability test would,
and was not added: *Testing the alerts* → *the decisions left open*.

### A worker cannot see its work

**Symptom.** An email `PHB job scaler cannot reach the database - <job>`,
for the Cost Intelligence worker, the Knowledge Base worker or the BAS
Reports worker: that job's KEDA scaler, which counts its queued work with a
query every few seconds, logged `KEDAScalerFailed` more than
`alertScalerFailuresPer30Min` (4) times in thirty minutes. This is an
event-driven job's silence: queued work stays queued and no execution ever
starts - a Cost Intelligence run that stays `queued` (*Runs stay Queued in
production* under *Cost Intelligence worker in Azure*), an *Index now* that
never begins, a report that stays *Queued* until the scheduler fails it
after an hour. All three workers scale through the same `DATABASE-URL`, so
one cause usually sends all three emails. The log line names the cause -
`connection refused` is the server down or restarting (2026-10-23, 03:50
UTC: four events in a minute from the Cost Intelligence worker, then fine;
2026-11-17, 04:30 UTC: three each from it and the Reports worker - both
below the threshold); `password authentication failed` is the `DATABASE-URL`
secret out of step with the server (*A template deployment rotated the
database administrator password*); a firewall message is the Azure-services
rule gone from the server. Fix the cause; the scaler recovers on its next
poll and the queued work starts on its own.

### The BAS collector is silent

**Symptom.** An email `PHB job failed - <baseName>-bas-collector-check`
whose log reads `BAS COLLECTOR SILENT: the last successful run finished at
<time> (<age> ago; threshold 01:00:00); the newest run of any status started
at <time> with status <status>`. The check job
(`infra/db-backup/collector-check.sh`, every half hour) found no collector
run with status `ok` or `partial` finished inside `basCollectorSilenceMinutes`
(60: the collector passes every fifteen minutes, so four missed passes, and a
change-of-value point can roll its history off the JACE in about two hours -
*The roll horizon column shows two numbers* - so the alert has to arrive
before that). It is the alert `HANDOVER.md` → *Collector host offline* never
had.

**Read the second half of the line first.** The newest run of any status:

| It says | It means | Do |
|---|---|---|
| nothing newer than the last successful run, hours old | the collector is not running at all: the office PC is off, asleep, rebooted into a state where the service did not start, or off the network | the PC. `HANDOVER.md` → *Collector host offline*; the collector's own `healthcheck.py` in `phb-bas` once you are on it. Anything past the JACE's buffer is already gone, and Collection Health will show the gap once it resumes |
| `status failed`, recent | the collector is running and every pass fails | its log on the PC. The station is unreachable, or its stored login no longer decrypts (*Station credentials, and the one secret that lives in two places*), or the database refused it (*The collector's role on the Azure database*) |
| `status running`, old | a pass hung | restart the collector service on the PC |
| nothing at all, ever (`no successful collector run is recorded at all`) | a fresh database, or the collector was never repointed at this server | *Moving the BAS data to the Azure database* |

**What it is not.** A `partial` run - a point incomplete or backfilling - is
a run that happened, and the check accepts it; Collection Health is where a
partial run is read. One station silent while the other writes is not
silence either: the check asks whether the **collector** wrote, not whether
every station did - that is Collection Health's at-risk count. And the check
itself not running is a different email, `PHB job silent -
<baseName>-bas-collector-check`, which means the collector is unwatched, not
stopped.

**The collector keeps the credential it always had.** The check reads
`bas_ingest_runs` as the server administrator, through the same `DATABASE-URL`
reference the backup job holds - the collector's own role (`bas_collector`,
DML on `bas_*` only) is not involved and nothing about the collector changed
for this.

### How to pause a schedule deliberately

There is no pause switch on a Container Apps schedule, **and turning a
job's flag off does not pause it.** A template deployment is incremental: a
resource the template no longer names is left exactly as it is. Read from a
what-if on 2026-12-09 with `enableCoShadow=false` on the command line: the
three shadow jobs read *Ignore* - still there, still scheduled, still
running. The same holds for `enableDbBackup`, `enableBasCollectorCheck`,
`enableBasReports` and `enableAlerts`: off means *not created and not
updated by this deployment*, never *removed*. (This section said the
opposite until 2026-12-09, and nobody had acted on it.)

To stop a scheduled job for a while, one of two:

- **Park its cron.** Every scheduled job's cron is a parameter
  (`dbBackupCron`, `basCollectorCheckCron`, `basReportsSchedulerCron`,
  `coShadowFeedCron`, `coShadowCollectCron`). Put a time that is not coming
  in the parameters file - `0 0 1 1 *`, midnight UTC on 1 January, is the
  one *Testing the alerts* uses - and run the routine deployment; take the
  line out and deploy again to resume. The job, its history and its rules
  stay. A pause that has to last past New Year needs another date, or the
  job runs once that night.
- **Delete the job** (`az containerapp job delete -n <job> -g
  <resource-group>`), with its flag off in the parameters file so that the
  next deployment does not put it back. The flag on, and a deployment
  recreates it.

**Either way the job's silence rule keeps asking**, and emails every six
hours while the pause lasts. That is the right outcome for a pause somebody
forgot. For one that is meant to last, disable that one rule in the portal
(*Monitor → Alerts → Alert rules*); the next template deployment enables it
again, because the template says `enabled: true`. To quiet every alert and
keep the jobs, disable the rules the same way: `enableAlerts` off and a
deployment leaves every rule and the action group in place, firing. To
remove the alerts altogether, delete the rules and the action group by hand
and leave `enableAlerts` off. To stop one running execution: `az
containerapp job stop`, which ends that execution and nothing else.

**Pausing the shadow is free; pausing after cutover stops the pipeline.**
During Phase 12 Part E the shadow jobs run against the copy and the laptop
runs the real process, so a parked shadow costs nothing but comparison
days. After Phase 14 the schedule is the live one, and parked means no
intake and no classifier run until it is back (`docs/PHASE-14.md` 3.2). The
runbook entry does not change at cutover; what it costs does.

### The DST decision

Container Apps evaluates a cron in UTC and has no time-zone setting, so a
job's local wall-clock time moves an hour twice a year. **Decided for the
shadow window** (`docs/phase-12-part-e-plan.md` § 5): the crons are written
for Eastern **standard** time, which the whole window is under, and the
alert check bands above are written to the same crons. **March 2027 is a
commit**: the two shadow crons, the snapshot hours and the four band
parameters move by an hour together, in one change that says so - not a
portal edit, which the next template deployment would undo. For the backup
and the collector check the shift does not matter: a nightly job at 03:30 or
04:30 is equally nightly, and the check runs every half hour. The decision
for the live schedule after cutover belongs to Phase 14 (`docs/PHASE-14.md`
3.5) and inherits this one unless somebody writes a different one.

### What the alerts cost, and where the rules live

List prices, which the first month's bill replaces (the figures are from
third-party summaries of Azure's pricing page on 2026-11-02, not from the
page itself):

| | Count with everything on | Basis | About, per month |
|---|---|---|---|
| Log rules (`PHB job failed`, `PHB job silent`, the scaler rules) | 9 failure + 5 silence + 3 scaler = 17 | roughly $0.50 a rule at 15-minute evaluation (the silence rules), $1.00 at 5-minute (the rest) | **$10-15** |
| Metric rules | 3 | $0.10 per monitored time series; the first ten free | **$0** |
| Emails | a handful | 1,000 a month included | **$0** |
| The collector check job | 48 runs a day, 0.25 vCPU / 0.5 GiB, seconds each | consumption, inside the environment's free grant | **$0** |
| The queries | 17 rules reading a small table every 5-15 minutes | query cost is per data scanned; `ContainerAppSystemLogs_CL` is kilobytes a day | **$0** |

About fifteen dollars a month with every job enabled, and the log rules are
all of it. Where everything lives: the rules and the action group are in
`infra/main.bicep` under *Alerts (Phase 13 Part B)* and nowhere else -
nothing was clicked together in the portal, and a template deployment
replaces whatever a portal edit changed. `az monitor scheduled-query list`,
`az monitor metrics alert list` and `az monitor action-group list` on the
resource group show what is deployed; the portal's *Monitor → Alerts* shows
what has fired.

### Testing the alerts (what has and has not been done)

`docs/PHASE-13.md` is explicit: an alert rule that has never fired is a hope.
**As of 2026-12-08 no rule has been deployed and none has fired.** What has
been verified, and how, is in `docs/phase-13-verification.md`: the queries
were run against the live workspace exactly as the template renders them
(2026-11-02); the collector check script was run for real against a database
with no run, a fresh run, a stale run and a failed run; and on 2026-12-08
every rule was read back against the jobs' real history - the failure rule
matches every execution that failed, and the silence rules, replayed at
every fifteen-minute evaluation, read no silence that was not there once the
collector's band was corrected (§ 7 there).

**The two acceptance tests are run on the collector check job, never on a
shadow job while the Part E window is open.** A silence forced on the feed
or the collector is a scheduled execution that did not run, which the
window's exit condition has to account for one by one
(`docs/phase-12-part-e-plan.md` § 8), and a feed that does not run before the
laptop does is a weekday that does not count. A failure forced on one writes
no STOP file - the collector writes it for a STOP row and the feed for a live
item that changed while it was read, and neither is an execution exiting
non-zero - but it leaves a failed execution in the shadow's history for the
record to explain. The check job is new, reads one table, writes nothing,
and nothing depends on it; both tests fit in an hour and two template
deployments, and after the second nothing in Azure differs from what the
parameters file says.

**In order, once the branch is merged, the Deploy workflow has finished and
the backup image has been rebuilt** (*Nightly database backup* → *After a
change to the script or the image*, steps 1 and 3 - the check job's script
is in that image and nowhere else). Start neither deployment between :40
and :00 past an hour on a weekday, nor within ten minutes of 16:00, 21:00
or 23:00 UTC: the shadow's feed runs at :45 and its collector on those
hours.

1. **Deployment one: the alerts on, the check job created with its schedule
   parked.** Three lines go into `infra/main.parameters.json`, and stay:

   ```json
   "enableAlerts": { "value": true },
   "alertContactEmails": { "value": ["<the shared mailbox>"] },
   "enableBasCollectorCheck": { "value": true }
   ```

   The parked schedule is for this one deployment, so it goes on the command
   line beside the running images and **never into the file**:
   `basCollectorCheckCron="0 0 1 1 *"`. That cron is midnight on 1 January:
   a schedule that exists and does not fire today. `what-if` first with the
   same arguments, then the deployment (`infra/README.md` → *Deploy*).
   Expect, with every job the
   production parameters file enables: one action group, three metric rules,
   nine failure rules, five silence rules, three scaler rules and one new
   job - and no change under the app or any existing job. **The first mail
   is Azure's own notice** that the address was added to the action group
   `<baseName>-alerts`, within minutes of the deployment. If it does not
   arrive, the address is wrong or the mail filter is holding Azure's
   sender, and no rule's email will arrive either: fix that before reading
   anything into steps 2 and 3.
2. **The silence.** The check job now exists and has completed nothing, so
   the query of `PHB job silent - <baseName>-bas-collector-check` returns its
   row at the rule's first evaluation. The email should arrive within about
   half an hour of the deployment. Record the minutes from the deployment's
   end to the email,
   and what the email looks like: subject, the rule's description, the link
   to the query's rows. Nothing else should arrive: every other scheduled job
   has completed inside its lookback.
3. **The forced failure**, while waiting - it does not disturb step 2,
   because a failed execution is not a completed one. One execution started
   by hand with the command replaced, for that execution only (the job's own
   configuration is not changed):

   ```bash
   az rest --method post \
     --url "https://management.azure.com/subscriptions/<subscription-id>/resourceGroups/<resource-group>/providers/Microsoft.App/jobs/<baseName>-bas-collector-check/start?api-version=2024-03-01" \
     --body '{"containers":[{"name":"bas-collector-check","image":"<registry>.azurecr.io/db-backup:pg17","command":["sh","-c","echo forced failure for the alert test; exit 1"],"resources":{"cpu":0.25,"memory":"0.5Gi"}}]}'
   ```

   The override replaces the whole container template, so it names the
   image and the resources again and carries no secret; `sh` exits 1, the
   retry limit is 0, and the execution logs `BackoffLimitExceeded`.
   `PHB job failed - <baseName>-bas-collector-check` should arrive within
   about ten minutes. Record the time it took. (The body shape is the one in
   Azure's REST reference for *Jobs - Start*; it had not been run against
   this environment when this was written.)
4. **Deployment two: the real schedule.** The routine command, without the
   `basCollectorCheckCron` argument: the template's default is every half
   hour, and the file never held the parked value, so there is nothing to
   remember to remove. The next :00 or :30 runs the real check; its log
   should end
   `BAS collector ok: the last successful run finished at …`, and from then
   the silence rule's query returns no row. If that first real
   execution fails instead, it is a real email and *The BAS collector is
   silent* above is how to read it.
5. **Write down what happened** in `docs/phase-13-verification.md` § 4 and
   tick the two boxes in `docs/PHASE-13.md`: the two times, the two emails,
   and anything the email did not carry that this section says it would.

**What these two tests do not prove.** That a job which ran and then stopped
is noticed - the silence query is stateless and asks the same question at
every evaluation, so a job that has never completed and one that stopped
three hours ago are the same row, and the replay over the backup's failed
nights is the evidence for the second; that a timeout (`DeadlineExceeded`)
is matched, which no job in this environment has yet produced; that the
scaler rules fire; and the metric rules, which are not forced: a database
outage is not something to arrange. Their thresholds were read against the
live values on 2026-11-02 (alive 1, storage 13 %, 5xx 146 in seven days of
which 143 in one burst) and that is the evidence they would and would not
have fired.

**The shadow rules** have been replayed against the jobs' first week and
have not fired in Azure. With the alerts on, watch the first two weekday
mornings for a `PHB job silent - <baseName>-co-shadow-collect` between 07:00
and 08:00 UTC: there should be none, and one would mean the band's last hour
is wrong again (*What silence means per job*, above).

**With the alerts on, a STOP file is an email an hour.** The feed refuses to
run while `STOP` stands in the shadow copy and exits non-zero, at :45 of
every hour it is scheduled for, and each is a failed execution: seventeen of
them on 1 and 2 December 2026. That is the rule doing its work - a stopped
shadow should not be quiet - and the fix is the one under *The change-order
shadow run* → *the feed exits 3*, not the alert.

**Decided 2026-11-02:** the address is the Controls shared mailbox,
`controlls@phb1899.com` (above), and there is **no availability test** on
the web app - it would keep a scale-to-zero app warm around the clock, and
the 5xx rule plus the two rules that connect to the database are what watch
it (`docs/phase-13-verification.md` → *Decisions*).

## Nightly database backup

**What it is.** A Container Apps Job, `<baseName>-db-backup` (`dbBackupJob` in
`infra/main.bicep`), on a schedule: every night it runs `pg_dump -Fc` of the
production database and uploads the dump to a blob container, `dumps`, in a
storage account the template creates for nothing else. The dump is the copy of
the readings that exists **outside the database server**. The server's own
point-in-time backups live with the server and are lost with it; the JACEs
roll their history off after about 42 hours; so until this job existed, losing
the server meant losing everything older than two days. `docs/08-bas-and-niagara.md`
says why that is a correctness problem and not hygiene.

**Turned on 2026-11-23. It did not write one dump until the fix of
2026-12-04.** The job was created on 23 November and every execution from
then to 4 December ended **Failed**: eleven scheduled nights and two started
by hand, thirteen in all, and nobody was told. The dump itself was good every
time - 534 MB on the first night, 803 MB on the last, read back by
`pg_restore` - and the container was then killed at the upload, for memory. A
kill prints nothing, so the console log simply stopped after `archive
readable`. *The nightly backup failed*, below, has how that was read and what
it was. The fix is in the script and **reaches the job only when the image is
rebuilt by hand** - *After a change to the script or the image*. Write the
date of the first execution that wrote a dump here when it has run.

**How it is checked.** `npm run db:backup:verify` runs the real image end to
end with nothing in Azure, and CI runs it on every pull request (job *Backup
image dumps, uploads and restores*): a throwaway PostgreSQL 17 with pgvector,
the platform's real migrations, a fake of the two Azure endpoints, **the
backup container held to less memory than the dump it has to send**, and a
restore of the uploaded bytes with the command under *Restoring from a dump*.
Needs Docker and nothing else. Before 2026-12-04 it was run by hand, once,
against an almost empty database - which is why the memory fault was never
seen - and from 2026-10-27 it could not run at all, because its throwaway
database had no pgvector and the Knowledge Base migration needs it.
`tests/deploy-guards.test.ts` and `tests/db-backup-script.test.ts` pin the
properties below.

**What it costs, roughly, per month.** A few dollars, nearly all of it the
stored dumps, and it rises with the database:

| | Basis | About |
|---|---|---|
| Blob storage | A dump was 803 MB on 2026-12-04 (534 MB on 2026-11-23). Ninety of them is about 72 GB, plus fourteen nights of soft-deleted ones, in geo-redundant hot storage at roughly $0.04 per GB | **$3 to $4** once ninety nights are held |
| The job | Consumption plan, 0.5 vCPU and 1 GiB for about six minutes a night: about 5,400 vCPU-seconds and 10,800 GiB-seconds a month at $0.000024 and $0.000003 | **$0.16**, and the environment's free grant covers it |
| The image | One more repository in the Basic registry, inside its 10 GB | **$0** |
| The storage account itself | No minimum charge; transactions are a few hundred a month | **$0** |

The storage line is the dump's size × 90 × $0.04, so a 2 GB dump would be
about **$7** a month. The server's own point-in-time retention is a separate
cost: backup storage up to the server's provisioned size (32 GB) is free, and
the part above it is billed at roughly $0.10 per GB - a dollar or two at 35
days.

**The server's point-in-time retention is 35 days (read 2026-12-04), and it
is a parameter.** `az postgres flexible-server show` on 2026-12-04 read
`backupRetentionDays: 35` and an `earliestRestoreDate` of 2026-11-01; on
2026-10-21 it had read 7. It is `postgresBackupRetentionDays` in the
template, range 7 to 35, and **the template's default is still 7**: the
owner's `infra/main.parameters.json` carries 35, and a deployment from any
parameters file that does not would put 7 back and discard every restore
point older than a week, for good. **Read the live value before every
deployment and pass it**, the same way as `containerImage`.

**Why pg_dump runs as the administrator and not a backup role.** The office
PC's dump runs as `bas_backup`, a member of `pg_read_all_data`
(*Repointing the collector also repoints the nightly backup*). On an Azure
Flexible Server at PostgreSQL 16 and later the administrator is **not** a
superuser and holds `pg_read_all_data` without ADMIN OPTION, so `GRANT
pg_read_all_data TO backup_role` is refused with *permission denied to grant
role* (Microsoft Q&A 1767915; azure-service-operator issue 4639). The
alternative is granting SELECT table by table, and that is the exact shape
that failed the office backup silently for three weeks: a migration adds a
table, the role was never granted it, `pg_dump` dies on the first table it
cannot read. A dump as the owner of every object is complete by construction
and stays complete through every migration, and turning it on is one flag
rather than a role, a password and a vault secret first. The cost is that the
job holds a credential that can write; what bounds it is that the image holds
`pg_dump`, `pg_restore`, `curl` and the script and nothing else, the secret is
a Key Vault reference, and the script never prints it.

**No password is on a command line, anywhere.** The job's `command` is the
script's path and no argument. The script turns `DATABASE_URL` into libpq's
own `PGHOST`, `PGUSER`, `PGPASSWORD`, `PGDATABASE` and `PGSSLMODE`, unsets
`DATABASE_URL`, and runs `pg_dump` with **no connection argument at all**.
The identity header and the bearer token go to `curl` through a config file
on stdin (`--config -`), never as `-H` arguments. `az containerapp job show`
shows a `secretRef`; the execution log shows the host, the user and the
database and never the password. `tests/db-backup-script.test.ts` holds the
script to each of these.

**The upload is identity-only.** The storage account has
`allowSharedKeyAccess: false` - there is no account key to leak and no SAS to
expire. The platform's user-assigned identity holds **Storage Blob Data
Contributor** on the `dumps` container and nothing on the account, and the
script gets its token from the Container Apps identity endpoint as that
identity. Every dump is uploaded with `Content-MD5`, which the storage
service verifies before accepting the blob, and confirmed with a HEAD
afterwards. A lifecycle rule deletes a dump after `dbBackupRetentionDays`
(90); blob soft delete keeps a deleted one recoverable for 14 days after
that.

**The time.** The cron is UTC - Container Apps has no time-zone setting on a
job - so `30 8 * * *` is **03:30 America/New_York in winter and 04:30 in
summer**. The dump's name carries UTC and says so:
`phb_platform_2026-10-22_0830Z.dump`.

### Turning it on

Four steps, in this order. The job names an image in the platform's
registry, and a deployment that references an image that is not there fails
at the job.

1. **Build the image.** Nothing in it is application code: `pg_dump`
   17, `curl`, `openssl` and `infra/db-backup/backup.sh`. No workflow builds
   it; it is rebuilt by hand when `infra/db-backup/` changes (*After a change
   to the script or the image*) or the PostgreSQL major does - the tag is the
   major, and the template names it from `postgresVersion`, so the client
   cannot drift from the server.
   Needs `AcrPush` (or Contributor) on the registry; `az acr build` runs the
   build in Azure, so Docker is not needed locally.

   ```bash
   az acr build --registry <registry-name> --image db-backup:pg17 infra/db-backup
   az acr repository show-tags --name <registry-name> --repository db-backup -o tsv   # pg17
   ```

2. **In `infra/main.parameters.json`** set `enableDbBackup` to `true`, and set
   `postgresBackupRetentionDays` to the live value (read it first; 7 on
   2026-10-21) or to 35 if that is the decision.

3. **Deploy the template** as under *Deploy* in `infra/README.md`: `what-if`
   first, then `create`, passing `containerImage` (and `cipWorkerImage`, since
   `enableCipWorker` is on in production) and neither secure parameter.
   `what-if` should list a storage account, a blob service, a container, a
   management policy, a role assignment and a job as *Create*, and nothing as
   *Delete*. The job reads `DATABASE-URL` by reference, so the version already
   in the vault is the one it gets.

   **The what-if can fail here before it lists anything.** The role
   assignment is new, Azure checks `Microsoft.Authorization/roleAssignments/write`
   before it previews, and a Contributor gets `InvalidTemplateDeployment …
   Authorization failed … roleAssignments/write` at the storage container's
   scope (observed 2026-11-11, with the backup not yet deployed). It is the
   second wall under *Deploying to Azure*; the grant there comes first. To
   preview everything else meanwhile, add `enableDbBackup=false` on the
   command line after the parameters file.

4. **Run it once by hand, and look.**

   ```bash
   az containerapp job start -n <baseName>-db-backup -g <resource-group>
   # then, a minute later, the two commands under "Did it run last night"
   ```

   The first run can fail with `403` on the upload if the role assignment
   has not propagated yet - Azure RBAC takes up to a few minutes to apply a
   new assignment on the data plane. Start it again. Record the date of the
   first successful execution at the top of this section.

Changing the PostgreSQL major is: raise `postgresVersion`, build
`db-backup:pg<new>`, deploy.

### After a change to the script or the image

**Merging does not rebuild this image.** `deploy.yml` builds the web app, the
two workers and the Reports jobs; nothing builds `db-backup`. A merge to
`main` that changes `infra/db-backup/` changes nothing in Azure until a person
does this, from a checkout of `main` that has the merge:

1. **Build and push, same tag.**

   ```bash
   git checkout main && git pull
   az acr build --registry <registry-name> --image db-backup:pg17 infra/db-backup
   # The build runs in Azure. If the log stream dies on a Windows terminal
   # with UnicodeEncodeError, the build has not died: read its result.
   az acr task list-runs --registry <registry-name> --top 3 \
     --query "[].{run:runId, status:status, image:outputImages[0].tag, digest:outputImages[0].digest}" -o table
   ```

   `<registry-name>` is `az acr list -g <resource-group> --query "[].name" -o tsv`.

2. **Nothing else: no template deployment, no job update.** The job names the
   tag, and it pulls the tag at the start of every execution - each one's
   system log has `Pulling image "…/db-backup:pg17"` and `Successfully
   pulled` - so the next run, scheduled or by hand, is the rebuilt image.
   (The app is different: its image is a per-commit tag a deployment has to
   name. This one is a fixed tag on purpose - `WHY-ITS-BUILT-THIS-WAY.md`
   § 72.)

3. **Start one execution by hand, and confirm a dump exists.** Do not wait
   for the night to find out.

   ```bash
   az containerapp job start -n phbplat-prod-db-backup -g <resource-group>
   # If the containerapp extension will not load, the same thing through ARM:
   #   az rest --method post --url "https://management.azure.com/subscriptions/<subscription-id>/resourceGroups/<resource-group>/providers/Microsoft.App/jobs/phbplat-prod-db-backup/start?api-version=2024-03-01"
   ```

   About six minutes at 800 MB. Then the two commands under *Did it run last
   night?*: the execution reads `Succeeded`, and the newest blob carries
   today's date and is hundreds of megabytes. Without **Storage Blob Data
   Reader** the blob list is refused; the log's last line is evidence enough,
   because the script prints it only after it has asked the storage service
   for the blob and been told the same size back:

   ```
   OK: wrote dumps/phb_platform_2026-12-04_1530Z.dump, 803039270 bytes (765 MiB), 56 tables with data, md5 …
   ```

**To check an image without running the job** - the one in the registry
included - `npm run db:backup:verify` takes it by name:
`az acr login --name <registry-name>`, `docker pull <registry>/db-backup:pg17`,
then `DB_BACKUP_VERIFY_IMAGE=<registry>/db-backup:pg17 npm run db:backup:verify`.
An image built before 2026-12-04 fails it.

### Did it run last night?

```bash
# The executions, newest first. A night that is not here did not run.
az containerapp job execution list -n <baseName>-db-backup -g <resource-group> \
  --query "reverse(sort_by([].{name:name, status:properties.status, started:properties.startTime, ended:properties.endTime}, &started))" -o table

# The dumps that exist. Each line is one night; the size should be about the
# same as the night before and never zero.
az storage blob list --account-name <storage-account> --container-name dumps --auth-mode login \
  --query "reverse(sort_by([].{name:name, bytes:properties.contentLength, written:properties.lastModified}, &written))" -o table
```

`Succeeded` with a blob of yesterday's date is the whole check. The storage
account name is the `dbBackupStorageAccountName` deployment output, or
`az storage account list -g <resource-group> --query "[].name" -o tsv`; listing
blobs needs **Storage Blob Data Reader** on the container or the account, a
data-plane role that Contributor and Owner on the resource group do not
include (the same scope-not-role shape as the vault under *Deploying to
Azure*), and `--auth-mode login` because the account refuses keys.

**Watch the size as well as the status.** The dump has to fit in the job's
temporary disk, which is 2 GiB at half a CPU, and it was 803 MB on
2026-12-04 having been 534 MB eleven days earlier. When the list shows a dump
past about 1.5 GB, give the job a whole CPU before the night it does not fit
- *The log stops during `pg_dump`* in the table below has the two lines to
change.

### The nightly backup failed

**Symptom.** The execution list shows `Failed` for a night, or no blob
carries last night's date. A failed night has **two** runs in its log, about
four minutes apart: the job retries once.

**Read the console log first. Its last line says which of three things
happened.** The script prints a line as each step starts and one `FAILED:`
line when a step fails:

| The console log ends with | It means |
|---|---|
| `OK: wrote dumps/<name>, <bytes> bytes (<n> MiB), …` | It worked. That line is printed only after the storage service confirmed the blob at the size sent |
| `FAILED: <reason>` | The script stopped itself. The reason names the step - first table below |
| Neither: the log just stops | The container was **killed from outside** - out of memory, out of time or out of disk - and a kill prints nothing. The last line is the step that was running, and the reason is in the **system** log - second table below |

```bash
# The console log of one execution: the script's own lines.
az containerapp job logs show -n phbplat-prod-db-backup -g <resource-group> \
  --execution <execution-name> --container db-backup

# The same from Log Analytics, which keeps 30 days and is the only place the
# SYSTEM log is - the one that says why a container was killed. Each query on
# ONE line: Git Bash cuts a query at its first newline.
WS=$(az containerapp env show -n phbplat-prod-env -g <resource-group> \
      --query properties.appLogsConfiguration.logAnalyticsConfiguration.customerId -o tsv)
az monitor log-analytics query -w "$WS" --timespan P3D -o table --analytics-query "ContainerAppConsoleLogs_CL | where ContainerJobName_s == 'phbplat-prod-db-backup' | project TimeGenerated, ContainerGroupName_s, Log_s | order by TimeGenerated asc"
az monitor log-analytics query -w "$WS" --timespan P3D -o table --analytics-query "ContainerAppSystemLogs_CL | where JobName_s == 'phbplat-prod-db-backup' and Type_s == 'Warning' | project TimeGenerated, ReplicaName_s, Reason_s, Log_s | order by TimeGenerated asc"
```

A good night's console log, for comparison - seven lines, about six minutes:

```
database phb_platform on <server>:5432 as <admin>, sslmode=require
pg_dump (PostgreSQL) 17.11 -> phb_platform_2026-12-05_0830Z.dump
wrote 803039270 bytes
archive readable: 56 tables with data
asking the identity endpoint for a blob storage token
uploading 803039270 bytes to dumps/phb_platform_2026-12-05_0830Z.dump
OK: wrote dumps/phb_platform_2026-12-05_0830Z.dump, 803039270 bytes (765 MiB), 56 tables with data, md5 …
```

**What was found on 2026-12-04 - every night since the job was created.**
The console log of all thirteen executions ended at `archive readable: 56
tables with data` with no `FAILED:` line, and the system log had, for each:

```
Warning  OOMKilled  Pod - <replica> has a failed container with name: db-backup, exit code: 137, and reason: OOMKilled
```

The upload was `curl --data-binary @file`. That form reads the whole file
into memory before it sends anything, and then copies it: measured in the
job's own image, 1,025 MiB of memory for the 510 MiB dump of the first night,
in a container that has 1,024. `curl --upload-file` reads the file as it
sends it and stays at 5 MiB whatever the size - measured with the 803,039,270
bytes of the 4 December dump inside the same 1 GiB. That one option is the
fix, in `infra/db-backup/backup.sh`; the dump, the read-back, the identity
and the role assignment were never the problem and were each checked
(PostgreSQL and `pg_dump` both 17.11; the connection string's only query
parameter is `sslmode`; Storage Blob Data Contributor on the `dumps`
container for the job's identity; the storage account open to Azure
networks). It was not caught before production because the one end-to-end
check had only ever been run against a database whose dump was kilobytes.

**The script stopped itself - the `FAILED:` line:**

| The `FAILED:` line | Cause | Fix |
|---|---|---|
| `the dump is N bytes, under the floor of M (BACKUP_MIN_BYTES)` | The dump is too small to be the production database, so it was **not uploaded**. An empty database that has only been migrated dumps to 0.4 MB and passes every other check; the floor is 10 MB (`dbBackupMinBytes`), and no real dump has been under 534 MB. Either `DATABASE-URL` names a new or wrong database, or the data is gone | Look before anything else: `SELECT count(*), max(ts) FROM bas_readings`. If the database really is that small now and that is intended, lower `dbBackupMinBytes` in the parameters file and deploy; never by hand on the job, which the next deployment undoes |
| `BACKUP_MIN_BYTES is not a whole number of bytes` | The job's variable was edited by hand to something like `10MB` | Deploy the template; the value comes from `dbBackupMinBytes` |
| `DATABASE_URL is not set` (or any of the other five) | The job's env lost a variable - a by-hand `az containerapp job update` with `--replace-env-vars`, or a template without the flag | Deploy the template with `enableDbBackup` true |
| `pg_dump exited non-zero` with `password authentication failed` | `DATABASE-URL` was rotated (a deployment that passed `postgresAdminPassword`) and the job's secret reference resolved the old version | Any `az containerapp job update` creates no new execution environment; start an execution (`job start`) - each execution resolves the reference afresh. If it still fails, the vault value is wrong: *A template deployment rotated the database administrator password* |
| `pg_dump exited non-zero` with `server version mismatch` | The image's `pg_dump` major is older than the server's | Build `db-backup:pg<server major>` and deploy with `postgresVersion` set to it |
| `pg_dump exited non-zero` with a connection timeout | The server's firewall rule for Azure services is missing, or the server is stopped | `az postgres flexible-server firewall-rule list`; `az postgres flexible-server show --query state` |
| `pg_dump exited non-zero` with `No space left on device` | The dump has outgrown the job's temporary disk: 2 GiB at half a CPU, 4 GiB at one | *The log stops during `pg_dump`*, in the next table: the same two lines |
| `the archive holds no _prisma_migrations table` | `DATABASE-URL` names a database that is not the platform's | Check `databaseName` and the vault value's path |
| `the identity endpoint refused the token request` | The job lost its identity block (a by-hand update that dropped `--mi-user-assigned`) | Deploy the template |
| `upload returned HTTP 403` | The role assignment is missing or not yet propagated; or the account's network rules changed | `az role assignment list --scope <container resource id>` should show the identity with Storage Blob Data Contributor; wait a few minutes after a fresh deployment and start again |
| `upload returned HTTP 400` with `Md5Mismatch` | The bytes that arrived are not the bytes that were sent | Start again; if it repeats, the file is being changed under the upload - look at what else runs in the job |
| `the blob is N bytes, the dump was M` | The upload confirmed but the blob is the wrong size | As above; the dump on this night is not to be trusted |
| `unexpected error at line N` | Something `set -e` stopped on that the script did not anticipate | Read the line in `infra/db-backup/backup.sh`; the exit code is the command's own |
| The execution shows `Failed` and the log is empty | The image could not be pulled (`MANIFEST_UNKNOWN`: the tag is not in the registry; or `AcrPull` is missing) | `az containerapp job execution show` names the pull error; build the image, or check the `acrPull` assignment |

**The container was killed - the log stops with no `FAILED:` and no `OK:`.**
The system log query above gives the reason. Only the first row has
happened; the others are what the same reading would show, and say so.

| The console log stops after | The system log says | Cause | Fix |
|---|---|---|---|
| `archive readable …` or `uploading …` | `OOMKilled`, `exit code: 137` | **Seen on all thirteen executions, 2026-11-23 to 2026-12-04.** The upload is holding the dump in memory. An image built before 2026-12-04 does that by design | Rebuild the image from `main` (*After a change to the script or the image*). With a rebuilt image it means a later change brought the fault back; `npm run db:backup:verify` reproduces it on a laptop, and `tests/db-backup-script.test.ts` names the options that cause it |
| the `pg_dump … ->` line | `OOMKilled`, `exit code: 137` | Not seen. *The log stops during `pg_dump`*: the job's **Memory usage** chart climbs with the dump as it is written - 763 MiB at the end of the 4 December dump, which was 766 - because the file passes through the kernel's file cache. The kernel gives that back when memory is short, so it should never kill the job, and it did not in thirteen runs; a kill here would mean that reasoning is wrong for a dump bigger than the job's memory | Give the job more of both. In `infra/main.bicep`, `dbBackupJob` → `resources`: `cpu: json('1.0')` and `memory: '2Gi'`, then a template deployment |
| the `pg_dump … ->` line | a warning naming ephemeral storage, or an eviction | Not seen. The dump has outgrown the job's temporary disk. Container Apps gives a replica 2 GiB at half a CPU and 4 GiB at one; `az containerapp job show` prints it as `resources.ephemeralStorage` | The same two lines. Do it before it happens: *Watch the size as well as the status*, above |
| any line, half an hour after the first | a warning about the replica timeout | Not seen. `replicaTimeout` is 1800 seconds; the whole run took about six minutes at 800 MB | More CPU first - most of the time is `pg_dump` compressing - and `replicaTimeout` only after |

**No execution for a night.** The job is paused, or the environment was
down: `az containerapp job show --query "properties.{trigger:configuration.triggerType, cron:configuration.scheduleTriggerConfig.cronExpression, state:provisioningState}"`.
A job that exists with the right cron and no execution is worth a support
ticket; nothing in this platform stops it.

**Nobody was told when it failed, and that is how eleven nights passed.** The
template's alerts on this job are behind `enableAlerts` (Phase 13 Part B,
built 2026-11-02) and were **not deployed** through those nights, nor as of
2026-12-08. Once they are, an execution that failed is an email, `PHB job
failed - <baseName>-db-backup`, and twenty-six hours without a completed one
is `PHB job silent - <baseName>-db-backup`: *Alerts (Phase 13 Part B)* above
has what each means. Read back against the log on 2026-12-08, the failure
rule would have matched every one of the thirteen failed executions
(`docs/phase-13-verification.md` § 7). Until `az monitor scheduled-query
list` shows the rules, the check under *Did it run last night?* is a
person's - weekly at the least, and the morning after any change to
`infra/db-backup/`. `HANDOVER.md` lists it.

### Restoring from a dump

**For anything in the last 35 days, the server's own point-in-time restore
comes first - not a dump.** The server keeps 35 days of its own backups (read
2026-12-04: `backupRetentionDays: 35`, earliest restore point 2026-11-01) and
restores to any minute in that window; a dump is one moment a night, so it
can be most of a day older than the mistake. A point-in-time restore builds a
**new server** beside the live one and changes nothing on it:

```bash
# What the window is today.
az postgres flexible-server show -g <resource-group> -n <server> \
  --query "backup.{days:backupRetentionDays, earliest:earliestRestoreDate}"
# A new server as the database was at that minute (UTC). Ten to thirty minutes.
az postgres flexible-server restore -g <resource-group> --name <server>-restored \
  --source-server <server> --restore-time "2026-12-03T14:00:00Z"
```

Take what is needed from the new server - one table with `pg_dump -t` and
`pg_restore`, or everything by following steps 4 to 6 below against it - and
delete it afterwards: it is billed as a second server for as long as it
exists. This is Azure's documented command and **has not been run for this
platform**; do it once, deliberately, before the day it is needed.

**The nightly dump is for what that cannot answer:** the server itself is
gone, or the region is (the dumps are geo-redundant and the server's backups
are not); the moment wanted is older than 35 days (dumps are kept 90); or a
copy is wanted somewhere that is not Azure.

A backup nobody has restored is a hypothesis. **Never restore over the live
database**: restore into a new database beside it, check it, then switch.

1. **Get the dump.**

   *Who can.* Reading the `dumps` container takes **Storage Blob Data
   Reader** on the container (or the account). It is a data role: Owner and
   Contributor on the resource group can manage the storage account and
   still cannot list or download a blob, and the account has no key to fall
   back on. The job's identity is the only holder by default. Someone who is
   **Owner** or **User Access Administrator** grants it - Contributor cannot
   - and it takes a few minutes to apply:

   ```bash
   az role assignment create --assignee <person@phb1899.com> --role "Storage Blob Data Reader" \
     --scope "$(az storage account show -g <resource-group> -n <storage-account> --query id -o tsv)/blobServices/default/containers/dumps"
   ```

   *Download and check.* The newest name first; `--auth-mode login` because
   the account refuses keys.

   ```bash
   az storage blob list --account-name <storage-account> --container-name dumps --auth-mode login \
     --query "reverse(sort_by([].{name:name, bytes:properties.contentLength}, &name))[:5]" -o table
   az storage blob download --account-name <storage-account> --container-name dumps \
     --name phb_platform_2026-12-05_0830Z.dump --file phb_platform_2026-12-05_0830Z.dump --auth-mode login
   # It is the size the list said, and pg_restore can read its contents:
   pg_restore --list phb_platform_2026-12-05_0830Z.dump | grep -c " TABLE DATA "              # 56 on 2026-12-04
   pg_restore --list phb_platform_2026-12-05_0830Z.dump | grep " TABLE DATA public bas_readings "
   ```

   `pg_restore` has to be version 17. Without one installed, the scratch
   server in the next step has it.

   A deleted dump inside the 14-day soft-delete window:
   `az storage blob undelete --account-name <storage-account> --container-name dumps --name <name> --auth-mode login`.

   **A scratch restore, to prove a dump or to look inside one, needs no
   Azure at all** - a throwaway PostgreSQL 17 with pgvector in Docker, which
   the dump needs because the Knowledge Base tables use it. This is what
   `npm run db:backup:verify` does on every pull request, with these flags:

   ```bash
   docker run -d --name phb-restore-check -e POSTGRES_PASSWORD=scratch pgvector/pgvector:pg17
   docker cp phb_platform_2026-12-05_0830Z.dump phb-restore-check:/tmp/restore.dump
   docker exec phb-restore-check psql -U postgres -c "CREATE DATABASE phb_platform_restore WITH TEMPLATE template0 ENCODING 'UTF8' LC_COLLATE 'en_US.utf8' LC_CTYPE 'en_US.utf8'"
   docker exec phb-restore-check pg_restore -U postgres --dbname phb_platform_restore \
     --no-owner --no-privileges --exit-on-error --jobs 2 /tmp/restore.dump
   docker exec phb-restore-check psql -U postgres -d phb_platform_restore \
     -c "SELECT count(*), max(ts) FROM bas_readings" -c "SELECT count(*) FROM employees"
   docker rm -f -v phb-restore-check       # when done. -v matters: without it the
                                           # restored data stays behind in a volume
   ```

   Allow several gigabytes of disk and some minutes: an 800 MB dump is a
   much larger database once restored. Steps 2 to 6 are the real thing, on
   the Azure server, as its administrator, from a machine with `psql` and
   `pg_restore` 17 that the server's firewall admits - the Cloud Shell route
   with its temporary firewall rule is in the header of
   `scripts/setup-bas-analyze-role.sql`.

2. **Create an empty database to restore into**, with the platform's
   collation - *The database collation is set explicitly* is why.

   ```bash
   # The admin URL, with the password read in rather than typed on the line.
   read -s -p "Administrator password: " PGPASSWORD; echo; export PGPASSWORD
   export PGHOST=<server>.postgres.database.azure.com PGUSER=<admin-login> PGSSLMODE=require
   psql -d postgres -c "CREATE DATABASE phb_platform_restore WITH TEMPLATE template0 ENCODING 'UTF8' LC_COLLATE 'en_US.utf8' LC_CTYPE 'en_US.utf8'"
   ```

3. **Restore.** `--no-owner --no-privileges` because the dump carries the
   production administrator as owner and the grants to `bas_collector` and
   `bas_analyze`; on a different server those roles may not exist, and on
   the same one the grant scripts are the way to re-assert them.
   `--exit-on-error` so a restore that skipped something is a failed restore,
   not a warning nobody read.

   ```bash
   pg_restore --dbname phb_platform_restore --no-owner --no-privileges --exit-on-error \
     --jobs 2 phb_platform_2026-10-22_0830Z.dump
   ```

4. **Check it against what you expect** before anything points at it.

   ```bash
   psql -d phb_platform_restore -c "SELECT count(*), max(ts) FROM bas_readings" \
     -c "SELECT count(*) FROM employees" \
     -c "SELECT migration_name FROM _prisma_migrations ORDER BY finished_at DESC LIMIT 3"
   ```

   The newest reading should be within an hour of the dump's timestamp, the
   migrations should be the ones `prisma/migrations` holds, and the counts
   should be the ones the dashboards showed.

5. **Re-assert the roles' grants on the restored database.** Roles are
   cluster-wide and already exist on the same server; grants are per database
   and were dropped in step 3. Run `scripts/setup-bas-collector-role.sql` and
   `scripts/setup-bas-analyze-role.sql` against the restored database, with
   the roles' **existing** passwords (the scripts rotate what they are given;
   `BAS-ASK-DATABASE-URL` and the collector's `.env` must keep matching).

6. **Switch.** The app and the CIP worker read `DATABASE-URL`, which names
   `phb_platform`; the collector on the office PC and the Analyze role name
   it too. The switch is a rename, so nothing's URL changes:

   ```bash
   # Stop every writer first: scale the app to zero and pause the collector's
   # scheduled task on the office PC. A rename is refused while a session is
   # open on either database.
   az containerapp update -n <baseName>-app -g <resource-group> --min-replicas 0 --max-replicas 0
   psql -d postgres -c "ALTER DATABASE phb_platform RENAME TO phb_platform_broken" \
                    -c "ALTER DATABASE phb_platform_restore RENAME TO phb_platform"
   az containerapp update -n <baseName>-app -g <resource-group> --min-replicas 0 --max-replicas 3
   # Resume the collector. Keep phb_platform_broken until the next verified nightly dump exists.
   ```

   **The readings between the dump and the failure are gone** unless the
   JACE still holds them: the collector's first pass against the restored
   database backfills from each point's checkpoint, which is the dump's, and
   the JACE keeps about 42 hours - so a restore within a day of the dump
   loses nothing the station still has. *The BAS collector's first sync takes
   everything* in `CLAUDE.md` is the mechanism.

**If the server itself is gone**, the template recreates it (*First deployment
ordering* in `infra/README.md`, with the same `postgresAdminUsername`), and the
dump is restored into the new, empty `phb_platform` **before** CI's migration
step runs - the dump carries `_prisma_migrations`, so Prisma then sees every
migration as applied. Then steps 4 and 5, then the hand-set secrets and the
role scripts as on the first deployment. The collector's `.env` on the office
PC needs the new host name.

**Test the restore occasionally, not only in an incident**: steps 1 to 4 into
`phb_platform_restore`, then `DROP DATABASE phb_platform_restore`. Twenty
minutes, and it is the only way to know the dumps are restorable rather than
readable. Note the date here when it is done.

---

## A run failed with "Credit balance is too low"

**Symptom.** The run is **Failed** with "Claude Code returned an error result:
Credit balance is too low".

**Cause.** The Anthropic Console organization behind `ANTHROPIC_API_KEY` is out
of prepaid credit. Nothing is wrong with the run.

**Fix.** Add credit in the Console (Billing), and set a monthly spend limit there
as the hard stop above the $5 per-run cap. The failed run cannot resume; start a
new one. Files it already published stay in `AI FILES`.


---

# Freeze Protection

Projects (one per job number) and the equipment from each project's mechanical
schedule. A project is verified once: its verification date, step 7 signoff and
transmittal are on the project, and each unit's results are on its own row.
Everything is typed in here, so the platform is the only copy. Code:
`lib/modules/freeze-protection/`; tables `fp_projects` and `fp_equipment`.

**History is the audit log.** Every write leaves an `fp.*` audit row with the
job number, before and after values and a timestamp. A unit's History (step
pane, single-unit report) is its rows by `metadata.equipmentId`; the whole set
is `SELECT … FROM audit_events WHERE action LIKE 'fp.%'`, because Admin → Audit
shows account and access events only since 2026-10-26 (*The audit log screen
does not show a mail send, a BAS question or a profile change*). Rows that
mention buildings or verification rounds are from before 2026-10-23, when the
module was simplified.

## Freeze Protection says a job number is already a project

**Symptom.** Creating or renaming a project answers *Job number 26-104A is
already a project.*

**Cause.** Job numbers are unique ignoring case (`fp_projects_job_number_lower_key`),
so `26-104a` and `26-104A` are the same job.

**Fix.** Open the existing project from the picker. If it is a mistaken
duplicate, Admin → Audit, filter on *Freeze Protection project created*, shows
who made each and when.

## A unit cannot be added or renamed: "This project already has a unit named …"

**Symptom.** Adding or renaming equipment answers *This project already has a
unit named AHU-1.*

**Cause.** Unit names are unique within a project, ignoring case
(`fp_equipment_project_id_name_lower_key`). Another project may use the same name.

**Fix.** Use the name exactly as the schedule shows it. If the schedule really
has two units with one name, add what tells them apart (`AHU-1 (Annex)`).

## A reviewer is refused: "A different engineer has to review it"

**Symptom.** Signing the verification as reviewed answers *You completed this
verification* or *You recorded results in this verification.*

**Cause.** Step 7 of the Controls Division's procedure: the reviewer must not be
the person who carried out the verification. The platform records the signed-in
employee, never a typed name, so it can check. It refuses the person who marked
it completed (also enforced by `fp_projects_reviewer_not_completer`), and anyone
with an `fp.result_updated` audit row on the project, at any time. Fixing a
unit's name, type, area served, coil or notes is not recording a result and does
not count.

**Fix.** Another engineer signs. If the wrong person marked it completed, they
remove their completion (which also removes any review) and the right person
marks it.

## A report says "Changed after review"

**Symptom.** A reviewed verification is flagged as changed after its review.

**Cause.** Nothing is locked after signoff (manager decision, 2026-10-22). A unit
was added, changed or removed after the review time: any `fp.equipment_*` or
`fp.result_updated` audit row on the project newer than `reviewed_at`. Signoff,
transmittal and project renames do not count. The procedure requires a new
review after any later change.

**Fix.** Review again: remove the review signature, then a different engineer
signs. The unit's History, or Admin → Audit filtered to Freeze Protection,
shows what changed and who changed it.

## The equipment schedule import (2026-11-03)

New project (or **Import** on the project's Equipment page) takes the
mechanical schedule PDF and adds the equipment on it. Three steps, three routes
under `app/api/modules/freeze-protection/import/`:

1. `split`: pdfjs-dist reads the text and its positions, and `import/split.ts`
   cuts each sheet into schedules by their titles. No model, nothing stored.
2. `analyze`, once per schedule, three at a time from the browser: one Claude
   call (`import/analyze.ts`, `claude-sonnet-5-5`, key `FP_ANTHROPIC_API_KEY`),
   then the checks in `import/validate.ts`. Nothing written.
3. `commit`: the units chosen by `import/select.ts`, in one transaction. Each
   gets an `fp.equipment_created` row with `source: "import"`, plus one
   `fp.schedule_imported` row for the import.

There is no review page: the summary card under the progress bar says what was
added and names everything left out. The import never changes a unit already
in the list. The schedule's outside air reading is stored as
`exposure_suggestion` / `exposure_evidence` and shown beside step 3 as a hint;
step 3 itself stays unanswered until the engineer answers it.

## The import says "Schedule import is not set up"

**Symptom.** The import stops with *Schedule import is not set up:
FP_ANTHROPIC_API_KEY is missing.* (503 from `/import/analyze`.)

**Cause.** Freeze Protection's own Anthropic key is not set. It is a third key,
separate from BAS Analyze's and Change Orders', and never falls back to either.

**Fix.** Locally: `FP_ANTHROPIC_API_KEY` in `.env.local`. Production:
1. Key Vault → Secrets → Generate/Import: name `FP-ANTHROPIC-API-KEY`.
2. Container app → Secrets → Add: key `fp-anthropic-api-key`, type Key Vault
   reference, URL `https://<vault>.vault.azure.net/secrets/FP-ANTHROPIC-API-KEY`,
   the platform's user-assigned identity.
3. Container app → Containers → Edit and deploy → environment variable
   `FP_ANTHROPIC_API_KEY`, source *Reference a secret*, `fp-anthropic-api-key`.
4. `fpAnthropicApiKeyInKeyVault: true` in `infra/main.parameters.json`, so the
   next template deployment keeps it instead of removing it. **Not optional,
   and not later**: steps 1-3 are drift until step 4 is done, and on
   2026-11-11 a what-if showed exactly that - the reference, live since
   2026-11-05, listed as *Delete* because the flag was still at its default.
   *A template what-if shows the container app losing a secret, gaining
   blank variables, or changing its probes* has the record.
Until then, add equipment by hand.

**"The model service could not be reached" on every schedule, locally.** On
the office network, HTTPS is inspected with the company's own certificate,
which Node does not trust by default. Start the dev server with
`$env:NODE_USE_SYSTEM_CA="1"` set in the same PowerShell window (it has to be
in the environment before Node starts, so `.env.local` is too late).

## The import finds no schedules, or says the PDF has no text

**Symptom.** *That PDF has no text layer (it looks scanned)* or *No schedules
were found in that PDF.*

**Cause.** The import reads text, never pixels. A scanned or flattened PDF has
no text. A schedule is found by its title: upper case, set noticeably larger
than the table text, outside the title block on the right edge of the sheet.

**Fix.** Export the schedule sheets from the drawing set (Revit or CAD) as a PDF
with text, or ask the engineer of record for one. Otherwise add the units by
hand.

## The import left units out

**Symptom.** The summary says some units were left out, or a schedule warns
*Found 28 units, but the schedule has at least 29 marked rows.*

**Cause.** By design (`import/select.ts`): the module holds freeze protection
equipment only, meaning a water, glycol or steam coil that outside air can
reach (2026-11-03). Units with no such coil (exhaust air valves, fans,
humidifiers, pumps, tanks, heat exchangers, electric heat), coils the schedule
shows outside air cannot reach (recirculating units, terminal units fed
conditioned air; a schedule that does not say is treated as exposed), items on schedules that are not equipment
(diffusers, grilles, valves, attenuators), names already in the list, and names
Claude returned that do not appear in the PDF text (possibly misread) are not
added. A coil Claude misread as none is left out the same way; the summary
gives the count. The row warning compares Claude's count with the mark-like first
cells in the schedule text, so a short count is worth a look.

**Fix.** The summary names every unit left out. Add the ones that belong with
**Add equipment**. Running the import again is safe: it only adds names that
are not already in the list.

## A schedule "could not be read"

**Symptom.** The summary lists a schedule under *Not read* with the model
service's reason.

**Cause.** That schedule's Claude call failed (the service was down or rate
limited, 502) or the schedule was too long for one answer (422). Other
schedules are not affected.

**Fix.** Run the import again later; units already added are skipped. A
schedule that is always too long: add its units by hand.

## The verification form import (2026-11-10)

**Import** takes a second kind of PDF: the fillable verification form.
**Template**, left of the project picker on the Equipment page (shown with or
without a project), downloads it (`GET /import/form`, behind the grant;
the file is `lib/modules/freeze-protection/import/assets/fp-verification-form.pdf`,
built by `scripts/fp-build-form.py`). One row per unit, ten rows a page, two
pages, twenty in all; for more units, fill and import a second form. Tested by
and test date are asked once on page 1.

`/import/split` checks for the form's hidden `fp_form` field before reading any
page text, so a form never reaches the schedule split or Claude. Its rows go to
`POST /import/form` (`import/form-commit.ts`): new names are added, blank fields
on units already in the list are filled, and an answer already on the platform
is never overwritten. Each disagreement is listed in the summary's *Different*
table for a person to settle on the unit. Status has no blank, so it is filled
only while the unit has no exposure, protection or test answer. Audit rows:
`fp.equipment_created` (source `form`), `fp.equipment_updated` /
`fp.result_updated` for what was filled, and one `fp.form_imported`.

## The form import refuses the file

**Symptom.** One of:
*That form has no units filled in.* (422 `empty_form`),
*That is the freeze protection form, but its fields were flattened* (422 `form_flattened`),
*That form is for job X, and this project is job Y.* (422 `wrong_project`),
*That form is from another version of the platform.* (422 `form_version`).

**Cause.** In order: the answers were not saved into the PDF (some viewers,
including browsers, need *Save as* rather than closing the tab); the form was
printed to PDF, flattened or scanned, which turns its fields into pictures; the
job number on page 1 is another project's (the check stops a form putting its
units into the wrong job; a blank job number is accepted); the form was made by
an older or newer `fp-build-form.py`.

**Fix.** Save the filled form itself and upload that file. For the wrong job,
upload it on the right project or clear the job number on the form. For an old
version, download **Blank form** again and copy the answers across.

## The form import says some answers differ

**Symptom.** The summary has a *Different* table: unit, field, *Kept
(platform)*, *Form says*.

**Cause.** By design (Karthik, 2026-11-10): a form fills blanks only. An answer
already recorded on the platform wins, because someone entered it deliberately
and the form may be older.

**Fix.** If the form is right, change the answer on the unit in the step pane.
Text is compared ignoring case and spacing, so those never show as differences.

**Changing the form.** Edit `scripts/fp-build-form.py` and
`import/form.ts` together, then run `python scripts/fp-build-form.py` (needs
reportlab; qpdf optional, halves the size) and commit the PDF.
`tests/fp-form.test.ts` opens the committed PDF and fails if the field names or
dropdown choices no longer match `form.ts`. Change the marker version
(`phb-fp-form/v1`) only when old forms can no longer be read correctly.

# Knowledge Base

Module 4. Design and decisions: `docs/KB-P0-P1.md`. The `kb_*` tables are a
derived index of the SharePoint library *Knowledge Base - Documents*: they can be
truncated and rebuilt by re-running the sync, and nothing in them exists only here.

## A migration fails with `extension "vector" is not allow-listed`

**Symptom.** `prisma migrate deploy` stops at `20261027120000_add_kb_index` with
`extension "vector" is not allow-listed for users in Azure Database for PostgreSQL`
(or, locally, `could not open extension control file ... vector.control`). Every
later deploy fails at the same place, including deploys that have nothing to do with
the Knowledge Base.

**Cause.** The migration runs `CREATE EXTENSION vector`. Azure Flexible Server only
creates extensions named in the server parameter `azure.extensions`; a local
PostgreSQL only creates extensions that are installed.

**Fix, Azure.** Read the current list first. The value **replaces** the whole list,
so if anything is already there, keep it and append `,VECTOR`:

```bash
az postgres flexible-server parameter show \
  --resource-group <resource-group> --server-name <server> \
  --name azure.extensions --query value

az postgres flexible-server parameter set \
  --resource-group <resource-group> --server-name <server> \
  --name azure.extensions --value VECTOR
```

No restart is needed. Then re-run the deploy.

**A restore needs it too.** A nightly dump of a database holding the Knowledge
Base contains `CREATE EXTENSION vector`, so restoring it onto a new server fails
the same way until that server allows `VECTOR`. Set the parameter on the target
before `pg_restore`. The migration is all-or-nothing, so a
failed attempt left nothing behind; if `_prisma_migrations` records it as failed,
`npx prisma migrate resolve --rolled-back 20261027120000_add_kb_index` first, as in
*A migration fails* above. `infra/main.bicep` carries the same value, but CI does not
deploy Bicep, so a live server needs the command above.

**Fix, local or CI.** Install pgvector into the PostgreSQL the URL points at
(`DEVELOPER-SETUP.md` -> *pgvector*). CI uses the `pgvector/pgvector:pg17` image; a
CI failure here means the service image was changed back to plain `postgres`.

## Knowledge Base search got slow after a migration

**Symptom.** Searches that were instant take seconds, and get slower as documents
are added. Results are still correct.

**Cause.** The HNSW index `kb_chunks_embedding_hnsw_idx` is gone, so every search is
a sequential scan over every vector. Prisma cannot represent an HNSW index, so
`prisma migrate dev` generates a `DROP INDEX` for it in whatever migration someone
authors next. `tests/kb-schema.test.ts` is meant to stop that reaching `main`.

**Check.**

```sql
SELECT indexname, indexdef FROM pg_indexes
 WHERE tablename = 'kb_chunks' AND indexname = 'kb_chunks_embedding_hnsw_idx';
```

**Fix.** Recreate it in a new migration (never by hand on production), and delete the
`DROP INDEX` line from the migration that removed it if that migration is not yet
applied anywhere:

```sql
CREATE INDEX "kb_chunks_embedding_hnsw_idx"
    ON "kb_chunks" USING hnsw ("embedding" vector_cosine_ops);
```

## A document is in SharePoint but search never finds it

**Check its row first.** Every file the sync saw has one, indexed or not:

```sql
SELECT path, status, skip_reason, error, chunk_count, indexed_at, last_seen_at
  FROM kb_documents
 WHERE file_name ILIKE '%<part of the name>%';
```

| What you see | Meaning |
|---|---|
| No row | The sync has not run since the file was added, or it is outside the library |
| `skipped`, `restricted_folder` | Deliberate. Folders 2A, 5A and 8 are not indexed because the module has one flat grant. `docs/KB-P0-P1.md` |
| `skipped`, `drawings` | Deliberate. Folders 1A and 1D, and `_Drawings_` files under folder 1 (bulletin sets in 1E) |
| `skipped`, `draft_prefix` | The file name starts `DRAFT_`. Rename it in SharePoint if it should be searchable |
| `skipped`, `project_root_file` | It sits directly in the project folder, outside the template folders (a gap log, a curation note). Move it into a template folder if it is project knowledge |
| `skipped`, `unsupported_type` | Not PDF, DOCX, XLSX, XLSM, MD or TXT. A legacy `.doc` can be saved as `.docx`; `.msg` mail is not read |
| `skipped`, `too_large` | Over 250 MB |
| `is_archived` true | An `ARCHIVE_` file. Indexed, but never `is_latest`, so answers cite it only to explain a change. This is expected, not a fault |
| `skipped`, `empty_text` | A scanned PDF with no text layer |
| `failed` | `error` says why. Re-running the sync retries it |
| `indexed` with chunks | Indexed. The question is a retrieval problem, not a sync problem |

## The Knowledge Base says embeddings or the source are not configured

**Cause.** The KB variables are read lazily, and a missing one disables only the KB.
`.env.example` -> *Knowledge Base* lists them. In production, `KB_EMBEDDING_API_KEY`
must be **absent**: production uses the managed identity, and the reader refuses a
key there on purpose. `KB_LOCAL_SOURCE_DIR` is likewise refused in production.

The source is `KB_SHAREPOINT_LIBRARY_URL` with the KB app's three
`PHB_PLATFORM_KB_APP_*` variables, or else `KB_LOCAL_SOURCE_DIR`. The sync's
message names the variable that is missing. `PHB_PLATFORM_KB_APP_SECRET` is local
only; production refuses it, like the Cost Intelligence secret.

**Index now says *Set KB_SHAREPOINT_LIBRARY_URL (SharePoint) or
KB_LOCAL_SOURCE_DIR ...* in production while the worker job is configured.**
The button queues the sync from the web app (`queueKbSync`), which checks the
source first, so the app needs the same three values as the job:
`KB_SHAREPOINT_LIBRARY_URL` and the two `PHB_PLATFORM_KB_APP_*` ids. Until
2026-11-18 the template gave them to the job only. Both now come from the same
parameters (`kbSharePointLibraryUrl`, `kbAppTenantId`, `kbAppClientId`); a
template deployment applies them, never the portal. `tests/deploy-guards.test.ts`
holds the app and the job to the same three.

## Pointing the Knowledge Base at its SharePoint folder

The projects are the folders directly inside **`+++CURATED_FOLDERS`** in the
Knowledge Base site's Documents library. The KB app registration (request KB-3)
reads it; its grant is on the library, so the folder is covered.

1. Open the folder in the browser and copy the address bar as it is (a
   `.../Forms/AllItems.aspx?id=...` link is fine).
2. `npm run kb:source:check -- "<that URL>"`. It signs in as the KB app, finds
   the folder, prints the `ids:<driveId>/<itemId>` value, lists the projects the
   sync will index (flagging any folder name without a six-digit job number),
   and any files lying loose in the folder, which no project owns and which are
   not indexed.
3. Locally: `KB_SHAREPOINT_LIBRARY_URL="ids:..."` in `.env.local`. It wins over
   `KB_LOCAL_SOURCE_DIR`, which can stay. Restart `npm run kb:worker`.
4. **Start fresh, then Index now** on `/knowledge-base/admin`. A sync removes
   only projects from its own source, so the projects indexed from the local
   folder would otherwise stay beside the SharePoint ones and every file would
   appear twice. History and reports are kept; re-embedding is a few minutes and
   under a dollar.
5. Production: the same value in `infra/main.parameters.json` as
   `kbSharePointLibraryUrl` (*Knowledge Base worker in Azure*, step 3).

Prefer the `ids:` value to a URL in configuration: it survives the folder being
renamed or moved. A URL is accepted too (`normalizeFolderUrl` in
`lib/sharepoint/folder-store.ts` reads address-bar links, `%20` and a literal
`+`), resolved through Graph's `/shares` on each sync.

| `kb:source:check` says | Why, and what to do |
|---|---|
| *Set PHB_PLATFORM_KB_APP_TENANT_ID and ...* | The KB app's ids are not in `.env.local` (locally also its secret) |
| *SharePoint answered 403 ... The KB app has no grant* | The read grant from KB-3 is missing on the library or folder. IT adds it (the `POST .../permissions` in Request KB-3) |
| *SharePoint answered 404* | Wrong URL, or a folder the app cannot see. Copy the address bar again from inside the folder |
| *(none: is this the folder that holds the project folders?)* | The URL points one level too deep (a project) or too shallow (the library) |
| *<- no job number in the name* | That folder is indexed, but its answers and citations show no job number and a job number in a question will not scope to it |

## Running a Knowledge Base sync

**From the screen.** A Knowledge Base module admin opens *Knowledge Base* ->
*Manage the index* (`/knowledge-base/admin`) and presses **Index now**. That only
asks: it writes one `queued` row in `kb_sync_runs`, and the worker job (*Knowledge
Base worker in Azure*, below) picks it up within about 15 seconds, runs it, and
exits. The screen polls while it waits and works. Only one sync can be queued or
running at a time; a second press says so. Locally, `npm run kb:worker` is the
worker: leave it running and the button works against your machine.

**From a terminal.** `npm run kb:sync` syncs the configured source once and prints the outcome;
`npm run kb:sync -- --dir "C:\Users\<you>\OneDrive - Peck Hannaford + Briggs\KB"`
syncs a local copy instead (refused in production); `-- --no-index` lists and queues
without reading any file. It lists the library, writes `kb_projects` and
`kb_documents`, reads every new or changed file into passages (`kb_chunks`), and
leaves one `kb_sync_runs` row and one audit row (`kb.synced` or `kb.sync_failed`).
An unchanged indexed file is not read again, so a second run right after the first
changes nothing but `last_seen_at`.

**How long.** About 5 seconds per 300-page PDF and 3 seconds for a large estimate
workbook, one file at a time: the first run over a project of 500 files takes tens
of minutes, later runs seconds. Passages have no embedding yet (`embedding` NULL
until Azure OpenAI, request KB-2); keyword search works on them already.

What it decides per file is in *A document is in SharePoint but search never finds
it* below. Versions: the newest non-archived file of a family is `is_latest`; a
family whose files are all `ARCHIVE_` has none, by design.

Office lock files (`~$...`), `Thumbs.db`, `desktop.ini` and files sitting directly
in the library root get no row at all.

## A Knowledge Base sync failed, or says `partial`

```sql
SELECT started_at, status, trigger, source_kind, projects_seen, files_seen,
       files_skipped, files_removed, error
  FROM kb_sync_runs ORDER BY started_at DESC LIMIT 5;
```

| What you see | Meaning and fix |
|---|---|
| `failed`, *holds no project folders* | The configured folder is empty or wrong, or OneDrive has not synced it. **Nothing was changed**: an empty listing never empties the index. Check the path or URL |
| `failed`, *Could not read the library* | The folder is missing or the KB app has no grant. `403` names the KB app: request KB-3 below |
| `failed`, *A Knowledge Base sync is already running* | Another sync holds the one `running` slot. A `running` row older than an hour is closed as *Abandoned* by the next sync |
| `partial` | One or more project folders could not be read; `error` names them. Their rows were kept exactly as they were, and the rest of the library was synced. Fix access to that folder and run the sync again |
| `failed`, *stopped unexpectedly* | A bug or a database error. Projects saved before it keep their new state, each project being its own transaction; the log has `kb.sync_project_failed` with the detail. Running the sync again is safe |
| `failed`, *Abandoned: no sign of life for ten minutes* | The process running the sync died (closed terminal, container restart). A running sync stamps `heartbeat_at` after every project and every file, and the next sync closes one silent for ten minutes. Run the sync again: it continues with the files still `pending` |

## The Index button says "Waiting for the worker" and nothing happens

The sync is queued and no worker has claimed it. In production: `az containerapp
job execution list --name <baseName>-kb-worker -g <rg>`. No executions means the
job does not exist (`enableKbWorker` is false, see *Knowledge Base worker in Azure*)
or its scale rule cannot reach the database (the `database-url` secret, or the
firewall's Azure-services rule). Executions that fail at once: `az containerapp job
logs show`; the first lines name what is missing (`PHB_PLATFORM_KB_APP_*`,
`KB_SHAREPOINT_LIBRARY_URL`). Locally: start `npm run kb:worker`.

A queued sync nobody picks up is closed after an hour as *Never picked up*, so the
button works again; nothing was changed.

## Knowledge Base worker in Azure

**What it is.** A Container Apps Job, `<baseName>-kb-worker` (`kbWorkerJob` in
`infra/main.bicep`), the Cost Intelligence worker's shape. Every 15 s its scaler
counts `queued` rows in `kb_sync_runs` and starts one execution, which runs
`kb-worker.ts --once`: claims the sync, lists the library, reads every new or
changed file, and exits. One at a time. Up to four hours per execution
(`replicaTimeout`); a first index that needs longer stops there, its heartbeat goes
quiet, and the next press continues with the files still `pending`. It costs
nothing while idle. Image: `Dockerfile.kb-worker` (Node and the repo; no Python,
unlike the CIP worker).

**Built 2026-10-30, deployed in November 2026** as `phbplat-prod-kb-worker`. The steps
below are how it was done, kept as the procedure for an empty resource group.

**Turning it on, once, in this order.**

1. Check the KB app registration (request KB-3) has its read grant on the library
   and a federated credential for the platform's user-assigned identity
   (`managedIdentityClientId` output). No secret is involved anywhere.
2. Build the first image: `az acr build --registry <registry> --image
   kb-worker:<sha> --file Dockerfile.kb-worker .`
3. In `infra/main.parameters.json` set `enableKbWorker: true`, `kbAppTenantId`,
   `kbAppClientId` and `kbSharePointLibraryUrl` (the `ids:<driveId>/<itemId>` of
   `+++CURATED_FOLDERS` that `npm run kb:source:check` prints; *Pointing the
   Knowledge Base at its SharePoint folder*). Pass `kbWorkerImage` as the image from step 2 and
   `containerImage` as the image now running; both have no default.
4. `az deployment group what-if ...` (see `infra/README.md`), review, then `create`,
   passing nothing secure, as for the CIP worker.
5. Set the repository variable `AZURE_KB_WORKER_JOB` to the `kbWorkerJobName`
   output. From the next push to `main`, `deploy.yml` builds `kb-worker:<sha>` and
   points the job at it. Until it is set those steps are skipped.
6. Press **Index now** and watch the first execution:
   `az containerapp job execution list --name <baseName>-kb-worker -g <rg>`.

## Knowledge Base embeddings

**What they are.** Every passage gets a vector of 1,536 numbers from Azure
OpenAI's `text-embedding-3-small` (Foundry), stored in `kb_chunks.embedding`.
They are written by the **sync's last step** (`lib/modules/knowledge-base/embedder.ts`),
after indexing, for every indexed passage that has none - so the first sync after
configuring them embeds everything indexed before, and a sync that stops half way
is finished by the next. What is embedded is the file name and location, then the
passage text (`embeddingInput` in `embed.ts`).

**Turning them on locally.** In `.env.local`: `KB_EMBEDDING_ENDPOINT` (the
resource URL or the deployment's Target URI; only the host is used),
`KB_EMBEDDING_DEPLOYMENT` (the deployment's name) and `KB_EMBEDDING_API_KEY`. Then
`npm run kb:embed:check`: one request, no database, prints the URL, the vector width
(must be 1536), tokens and time. Then restart `kb:worker` and press **Index now**.

**In production** there is no key: the app and the worker sign in with the managed
identity, which needs the role *Cognitive Services OpenAI User* on the Foundry
resource (request KB-2), and the template parameters `kbEmbeddingEndpoint` and
`kbEmbeddingDeployment`. `KB_EMBEDDING_API_KEY` set in production is refused.

**How long and how much.** Batches of 64 passages. Azure's quota on the deployment
(tokens per minute) sets the pace: a 429 is waited out for as long as Azure says,
up to six tries per batch. Tokens per run are on the admin screen (hover the
*Embedded* count) and in `kb_sync_runs.embedding_tokens`.

| What you see | Cause and fix |
|---|---|
| *Could not reach ... : ... (UNABLE_TO_GET_ISSUER_CERT_LOCALLY)* or another certificate code | A proxy on the network is inspecting HTTPS and Node does not trust its certificate (Node keeps its own list, not Windows'). Set `NODE_OPTIONS=--use-system-ca` before starting the process, or `NODE_EXTRA_CA_CERTS` to the proxy's root certificate. `curl.exe` working while Node fails is the sign |
| *Could not reach ... : ... ENOTFOUND* | The host name does not resolve: the endpoint is misspelt, or the network or VPN cannot see it |
| *Could not reach ... : fetch failed* with no code | Run `npm run kb:embed:check` again on the current code, which prints the code; then the two rows above |
| Admin: *Embedding is not configured here* | The three variables above are missing in the process that runs the sync. Not an error: keyword search works on every passage |
| Sync `partial`, *Embedding stopped after N passages: ... 401* | The key (locally) or token (production) was refused. Check `KB_EMBEDDING_API_KEY`, or the managed identity |
| ... *403* | The identity has no *Cognitive Services OpenAI User* role on the resource |
| ... *404* | No deployment by that name on that host, or the endpoint is a different resource |
| ... *429* after six tries | The deployment's tokens-per-minute quota is too low for the backlog. Raise it in Foundry, or let successive syncs finish it |
| ... *N-dimension vectors* | The deployment is not `text-embedding-3-small`. Changing model is a migration plus a full re-embed, never a variable change |

In every case the passages embedded so far keep their vectors, the rest stay NULL
(keyword search still finds them), and the next sync continues.

## Knowledge Base search finds nothing, or the wrong file

Search is **hybrid**, then **re-sorted by Claude Haiku** when the KB has its
Claude key (*Knowledge Base answers*, below), (`lib/modules/knowledge-base/search.ts`): a keyword search
(passages holding the question's words, ranked by how many) and a meaning search
(the question embedded, nearest passage vectors by cosine) run side by side and
are merged by rank, so a passage both find comes first. Current versions sit above
older and archived ones. Each result says how it was found: *Holds X of Y words*,
*Found by meaning*, or both. What that means in use:

| Symptom | Why, and what to do |
|---|---|
| *Those words are too common to search for* | Every word was a stop word ("what is the"). Use the tag, a number, a product name |
| A synonym finds nothing ("air handling unit" when the file says "AHU") | The meaning half should find it. If the line *Searched by words only* shows, the meaning half did not run (next two rows). If it did run, the passage may have no vector yet: the sync embeds last, so check the admin page's embedded count |
| *Searched by words only: meaning-based search is not configured here* | `KB_EMBEDDING_ENDPOINT` / `KB_EMBEDDING_DEPLOYMENT` unset (locally also `KB_EMBEDDING_API_KEY`). See *Knowledge Base embeddings* |
| *Searched by words only: meaning-based search did not answer this time* | The question could not be embedded within 2 tries / 5 s (quota, network). Search still answered by words. The log has `kb.query_embedding_failed` with Azure's reason |
| Unrelated files listed as *Found by meaning* | The similarity threshold (`KB_MIN_SIMILARITY`, 0.3) is too low for this corpus. Measure with `npm run kb:eval` before raising it |
| *Nothing in the indexed documents matches that closely enough* | Neither half found anything above the threshold. Try the term the documents use |
| A result says *Same text also in:* other files | The same passage (a spec section copied into a submittal, a page carried into the next version) is listed once, with the other places beneath. The current version always fronts the group, even when an archived or older copy scored higher; archived and older copies carry an orange *Archived* / *Older version* tag. Two passages count as the same when about 80% of their three-word runs match (`duplicates.ts`); a page with much text of its own stays a result of its own |
| A file you expected is not a result, but you know it holds that page | Look under *Same text also in* of the results above it. `npm run kb:eval` counts a file there at that result's rank |
| A file you know is there is missing | Check its row (*A document is in SharePoint but search never finds it*, above): it must be `indexed`. A scanned PDF is `skipped`, `empty_text` |
| *Limited to <project> from the job number* | A six-digit job number in the question scopes the search to that project. Leave it out to search everything |
| An archived version is listed | Older versions are returned on purpose, labelled, below the current one |

**Measuring it.** `npm run kb:eval` runs the questions in `.kb-eval/questions.json`
(git-ignored: they name real project files) and prints, for each, the rank of the
first file that holds the answer, then the share found first and in the top five.
It runs every question twice, words only and hybrid, side by side, with totals
for each (`--mode keyword` or `--mode hybrid` runs one). Run it before and after
any change to search; a mode that fell back to words is said so in the output.

## Knowledge Base answers

A question goes: search (words and meaning, copies collapsed) -> Claude Haiku
re-sorts the top 30 and keeps the ones that help -> Claude Sonnet answers from
those, citing each -> the answer is checked and saved to the history
(`lib/modules/knowledge-base/ask.ts`). Key: `KB_ANTHROPIC_API_KEY`, the KB's
own (`infra/README.md`); models `claude-haiku-5-5` and `claude-sonnet-5-5`,
overridable with `KB_RERANK_MODEL` / `KB_ANSWER_MODEL` without a code change.

| Symptom | Why, and what to do |
|---|---|
| *Answers are not configured here* (503), search results shown | `KB_ANTHROPIC_API_KEY` unset. Locally `.env.local`; production the Key Vault secret and `kbAnthropicApiKeyInKeyVault` |
| *Not re-sorted: Claude is not configured* under the results | Same cause; search still works in its own order |
| *Not re-sorted: the re-sorting step did not answer this time* | Haiku failed or took over 10 s. Log: `kb.rerank_failed` with Anthropic's reason. A 404 there usually means the model name was retired: set `KB_RERANK_MODEL` |
| *Claude did not answer this time* (502) | Sonnet failed (timeout 90 s, overload, refusal, an answer past 4,096 tokens). Nothing is saved. Log: `kb.answer_failed`. A retired model: set `KB_ANSWER_MODEL` |
| *The documents found do not answer this* | Haiku kept no passage (Sonnet is then not called, nothing spent), or Sonnet's answer cited nothing, which the platform never shows as an answer. Check the search results beneath: if the right page is there, the re-sort prompt (`RERANK_RULES` in `rerank.ts`) is the place to look |
| A citation number is missing or jumps | Citations are renumbered 1..n in order of first use, and a citation to a passage that was not sent is removed (`finishAnswer` in `answer.ts`) |
| *That is 10 questions in a minute* (429) | Per-person limit (`KB_QUESTIONS_PER_MINUTE`), in memory, resets with a new revision |
| *Only the person who started this conversation can add to it* (409) | A module admin can open anyone's conversation but not add to it. Ask it as a new question |
| *That conversation no longer exists* for a link someone sent | Each person sees only their own history; only Knowledge Base module admins open anyone's. Grant module admin, or have the asker look |
| A project name is not highlighted in an answer | The screen marks the project as its sources are labelled (`221457 MAGNODE`), the name alone or the job number. A paraphrase ("the Magnode job") is marked only on the word that matches. Answers saved before 2026-11-16 use the folder name |
| A follow-up answers about the wrong thing | A follow-up is rewritten by Haiku to stand alone for the search (shown as what was searched in the stored answer, `searchedFor`); without Claude it is the last question plus the follow-up. It keeps the earlier question's projects unless it names a job number |
| An old answer cites a file that is gone | The history keeps a snapshot of each answer and its sources; clearing or rebuilding the index sets the links (`kb_question_sources`) to NULL and leaves the snapshot |

**Changing what answers say.** The rules are `ANSWER_RULES` in
`lib/modules/knowledge-base/answer.ts`, one string, the first version written
from the specification. `tests/kb-answer.test.ts` holds only the parts the code
relies on (cite by number, passages only, current version first, data is not
instructions).

## A Knowledge Base file is `failed`

```sql
SELECT path, error FROM kb_documents WHERE status = 'failed' ORDER BY path;
```

The sync could not read that one file; every other file was indexed. The next sync
tries it again. What the `error` usually means:

| `error` | Cause and fix |
|---|---|
| *The PDF is password-protected* | Save an unprotected copy in SharePoint in its place |
| *Not a readable PDF* / *Invalid PDF structure* | The file is damaged or is not really a PDF. Open it; if Acrobat repairs it, save the repaired copy |
| *Reading the file took longer than 5 minutes* | An unusually heavy file. Check it opens; if it is a drawing set, it belongs in 1A or 1E |
| *unexpected close tag*, or another XML error on `.xlsx` / `.xlsm` | A workbook part exceljs cannot parse. Legacy VML drawings (comments, form buttons) are already removed before parsing; anything else, open and re-save the workbook in Excel |
| A `403` or `404` from SharePoint | The file moved or the KB app lost its grant between the listing and the read. Run the sync again |
| *Cannot read properties of undefined (reading 'comments')* on `.xlsx` | A workbook with cell notes, from before 2026-11-30: the notes' drawings were removed but the sheet still pointed at them. Fixed in `extract.ts` (`withoutVmlDrawings`); the next Index now re-reads every such file |
| *.doc files need LibreOffice to be read, and it is not installed here* | Locally: install LibreOffice, or set `KB_SOFFICE_PATH` to `soffice` (`soffice.exe` on Windows), then Index now. The worker image carries it (`Dockerfile.kb-worker`) |
| *LibreOffice could not convert the file* | A damaged or password-protected `.doc`. Open it in Word and save it as `.docx` in its place |
| *Not a readable Outlook message* | The `.msg` is damaged or not really Outlook's. Open it in Outlook; if it opens, save it again |

A scanned PDF with no text layer is not a failure: it is `skipped` with
`empty_text`. OCR is not built.

**Which file types are read (since 2026-11-30):** pdf, docx, doc, xlsx, xlsm,
csv, pptx, msg, eml, md, txt (`KB_SUPPORTED_EXTENSIONS` in `scope.ts`).
Everything else - `.xls`, `.zip`, `.dwg`, images - is `skipped` as
`unsupported_type`. Files skipped that way before a type was added are read by
the next Index now, and until then the daily check lists them as *Changed*.

- **An email** (`.msg`, `.eml`) is one document: subject, from, to, cc, date and
  body under *Email*, then every attachment of a readable type under
  *Attachment: <name>*, cited by its own page or sheet. Inline images, hidden
  attachments and an email attached to an email are named and not read; an
  attachment that fails is named on the email as *Not read* and never fails the
  email. Over 50 MB, or past the 25th, an attachment is named and not read.
- **A slide deck** (`.pptx`) is a section per slide, *Slide 3: <title>*, its text
  then its speaker notes.
- **A `.csv`** is read like a sheet named *CSV*, its first all-text row naming the
  columns.

## Rebuilding the Knowledge Base index from scratch

**When.** The index is wrong in a way a normal sync will not fix: a change of
embedding model, a bug in extraction that wrote bad passages, or a test that
filled a database with fixtures.

**From the screen.** `/knowledge-base/admin` -> *Start fresh* -> **Clear index**,
then type `clear`. Module admins only; refused while a sync is queued or running;
recorded in the audit log as `kb.index_cleared` with the counts removed
(`lib/modules/knowledge-base/clear.ts`). Then press **Index now**: every file is
read and embedded again, which takes as long as the first index did. The SQL
below is the same thing by hand.

**What is safe.** Everything under `kb_projects` is derived from SharePoint and
comes back on the next sync. The question history is not derived and is **not**
touched: each question keeps its answer exactly as shown, sources included, and
only its links into the index go empty.

```sql
-- Index only. kb_documents and kb_chunks go with kb_projects (ON DELETE CASCADE);
-- kb_question_sources keeps its rows with document_id and chunk_id set to NULL.
DELETE FROM kb_projects;
```

Never `TRUNCATE ... CASCADE` here: TRUNCATE does not run the foreign keys'
`ON DELETE SET NULL`, it empties every table that references the truncated ones -
which includes `kb_question_sources`, the history. Then run a sync.

## A Knowledge Base answer was reported as wrong

**Where reports land.** *Report a wrong answer* under each answer (anyone with
the module, on anyone's answer) writes a row to `kb_answer_reports`
(`lib/modules/knowledge-base/reports.ts`): a reason, optionally which source
and a comment. Reporting again while it is open updates the same report. The
queue is on `/knowledge-base/admin` under *Reported answers*, for **Knowledge
Base module admins**; the Ask page's *Admin* link shows the open count. Each
report shows the question, the answer as it was shown, and a link to open it
with its sources. Filing and closing are audited (`kb.answer_reported`,
`kb.answer_report_closed`). The same queue in SQL, newest first:

```sql
SELECT r.created_at, e.email AS reported_by, r.reason, r.citation_n, r.comment,
       q.question, q.id AS question_id
  FROM kb_answer_reports r
  JOIN kb_questions q ON q.id = r.question_id
  LEFT JOIN employees e ON e.id = r.reported_by_id
 WHERE r.status = 'open'
 ORDER BY r.created_at DESC;
```

**Investigate.** `kb_questions.answer` on that row is exactly what the person saw,
with every cited passage and its location; `citation_n` names the citation they
disputed, if any. `kb_question_sources` links each citation number to the
document and passage in the index, if they still exist. Decide which it is:

| Finding | Cause | Fix |
|---|---|---|
| The cited passage does not say what the file says at that location | Extraction | Check the file; re-index it; if the format is the problem, it is an extractor bug |
| A document that answers it exists and was not cited | Search, or the file was skipped | Check its `kb_documents` row (*A document is in SharePoint but search never finds it*) |
| The passage is right and the answer overstates it | Answering | Record the question for the evaluation set |
| A newer version says something else | Versions | Check `family_key` / `is_latest` on both rows |

**Close it.** On the admin page: write what you found, then *Resolved*
(something was wrong and was dealt with) or *Dismiss: the answer was right*.
The note is required, and the database refuses a closed report without a note
and a time. Two admins closing the same report: the second is told someone
already closed it (409). Once closed, the reporter can report that answer again.

## "N to index" beside "Admin" in the Knowledge Base, and the daily SharePoint check

**What it is.** Once a day, from 06:00 New York, the Knowledge Base worker
lists the library exactly as a sync does - the folder
`KB_SHAREPOINT_LIBRARY_URL` names (`kbSharePointLibraryUrl` in production;
`KB_LOCAL_SOURCE_DIR` locally), through the same code, names, ids and version
tags only, no file is read - and compares it with the index. If the check
shows folders you did not expect, that variable points at the wrong folder,
and the index reads the same wrong folder (`lib/modules/knowledge-base/changes.ts`, one
`kb_source_checks` row per check). The red number beside **Admin** in the
module header, shown to Knowledge Base module admins only, is how many files
were **added, changed (a new version, or moved) or removed** since the last
index. It links to *SharePoint changes* on `/knowledge-base/admin`: one fold
per project with its counts, inside it one fold per folder, inside that the
files with New, Changed or Removed beside each (the first 1,000 files across
all projects; the counts are always complete), and **Check now**.

**To clear it:** press **Index now**. The notice goes away as soon as a sync
*starts* after the check; the next day's check confirms nothing is left.

**What counts.** The same rules the sync applies: a file the index skips by
rule (drawings, 2A/5A/8, `DRAFT_`, root files) is not a change while it stays
skipped; a skipped file that becomes readable (a `DRAFT_` prefix removed) or
an indexed one that falls under a rule (moved into 1A) is. A scanned PDF with
no text layer that did not change is **not** a change, though the sync re-reads
it every time. A project folder that could not be listed removes nothing, and
the check says *partial* naming it.

**How it is scheduled - no schedule of its own.** The SQL function
`kb_source_check_due()` returns 1 until a check has been created since
`kb_source_check_day_start()` (the latest 06:00 New York). The KB worker job's
scaler adds it to the queued syncs and queued checks, so the job starts on its
own; the worker runs a queued sync first, then a queued check, then the due
one. The check's row is written **before** listing, so a check that fails is
still today's: there is no restart loop. Locally, `npm run kb:worker` does the
same, and `npm run kb:check` runs one check in the terminal and prints the
changes.

| You see | Why, and what to do |
|---|---|
| No notice, but you know a file changed | Today's check ran before the change. **Check now**, or wait for tomorrow's |
| *Nothing is indexed from this library yet* | The check compares against the index and walks only indexed project folders: run Index now first |
| *The last check failed: Set KB_SHAREPOINT_LIBRARY_URL ...* | The worker job has no source: same fix as *Index now says "Set KB_SHAREPOINT_LIBRARY_URL..."* above |
| *Could not read the library ... 401/403* | The KB app's federated credential or folder grant, as for a sync |
| *Check waiting for the worker* for more than a minute | The job is not starting: its scaler query predates this change (deploy the template, below) or `enableKbWorker` is off. A queued check is closed after an hour |
| The notice never clears after Index now | The sync failed before starting its listing, or the check is newer than every sync. Look at the Index panel's last sync |

**Turning it on in production** needs a template deployment after the merge:
the worker job's scale rule became `kb-work`, counting
`kb_source_check_due()`. Until then the image has the code but nothing starts
the job for a check; **Check now** waits and expires. What-if shows only the
scale rule's name and query changing under `phbplat-prod-kb-worker`.

## Admin -> Usage: what it counts, and why a figure looks wrong

**What it is (2026-12-01).** *Usage* (`/admin/usage`) is an Admin page,
reached from the sidebar's Admin section: every platform admin sees it,
nobody else does, and there is nothing to grant (it is not a module). A
non-admin who opens the address gets a 404. One tab per module, each with
tiles, spend per day, breakdowns by feature, person and project, and the
most expensive uses.

**Where each tab's numbers come from** (`lib/admin/usage.ts`). Several
modules share one Anthropic key, so the Anthropic Console cannot say which
module spent what; each tab reads what its module already records.

| Tab | Source | What one "use" is |
|---|---|---|
| Knowledge Base | `ai_usage_events`, from 2026-12-01 | A call: a question is two or three (re-sort, answer, follow-up rewrite), a search one; each sync's embeddings one row |
| Freeze Protection | `ai_usage_events`, from 2026-12-01 | A call: one per schedule imported |
| Cost Intelligence | `cip_run_events` `step_cost`, all history | A run, its steps summed; *feature* is the workflow |
| Building Automation | Finished `bas_report_runs` and `bas_trend_summaries`, all history; Analyze tab questions in `ai_usage_events` from 2026-12-01 | A report run, a trend summary, or an Analyze question (its plan and summary calls together) |

A scheduled report run is listed under the report's owner. A report's
planner questions are inside the run's cost and are not recorded again.

| You see | Why, and what to do |
|---|---|
| No KB, FP or Analyze spend before 2026-12-01 | Those calls were not recorded before then. Or `usage.record_failed` in the log: the write failed and was dropped (it never fails the question or import) |
| *N calls used a model with no price* | A model override (`KB_ANSWER_MODEL`, `KB_RERANK_MODEL`) or a new model is not in `USAGE_PRICES` in `lib/usage/pricing.ts`. Add its row; past rows stay without dollars |
| The total differs from the Anthropic Console | The Console counts every module on the key, plus anything outside the platform (the change-order classifier runs in `phb-co-engine` and is not here). A large gap within one tab means calls that do not record - each KB, FP and Analyze call records right after its API response |
| Embedding spend looks off | `text-embedding-3-small` is priced at OpenAI's list price ($0.02 per million tokens). If the Azure invoice says otherwise, correct that row |
| A call says *No single project* | KB: the question searched the whole library, or several projects. FP: the page that sent it predates this change. Analyze: questions are not tied to one building |
| *The platform (no person)* | A call with nobody signed in (a sync started by the schedule), or a person since deleted |
| Cost Intelligence or BAS Reports here disagrees with that module's own Usage page | The BAS Reports page shows only runs the viewer may see and counts reports alone; this tab is everyone's, and adds trend summaries and Analyze. Cost Intelligence reads the same events, so a difference there is a defect |

## Knowledge Base: what to ask IT for

Three requests, in order of need. Vitis Technologies owns Azure and Entra.

### Request KB-1 - allow pgvector on the database server (before the KB branch merges)

> Subject: Allow the pgvector extension on the PH+B platform PostgreSQL server
>
> Please add `VECTOR` to the server parameter `azure.extensions` on the PH+B
> platform's Azure Database for PostgreSQL Flexible Server in resource group
> `<resource-group>`. If the parameter already lists extensions, append `,VECTOR`
> rather than replacing them. No restart is required. This lets a database migration
> create the pgvector extension, which the platform's Knowledge Base search uses.

### Request KB-2 - Azure OpenAI for embeddings

> Subject: Azure OpenAI resource for the PH+B platform Knowledge Base
>
> Please create an Azure OpenAI resource in resource group `<resource-group>`
> (East US 2 or the nearest region offering it) with a deployment of
> `text-embedding-3-small`, owned by the platform's M365 group rather than a person.
> Please grant the platform container app's managed identity the role
> **Cognitive Services OpenAI User** on that resource. No API key is needed in
> Azure; the platform authenticates with the managed identity. For local
> development, one key shared over Teams, not email, is enough.

### Request KB-3 - read access to the Knowledge Base library

> Subject: Read-only Graph access to the Knowledge Base legacy projects folder
>
> Please create a new Entra app registration for the PH+B platform Knowledge Base,
> owned by the platform's M365 group, separate from the Change Orders and Cost
> Intelligence registrations. Grant it Microsoft Graph
> **Files.SelectedOperations.Selected** (Application) with admin consent, then
> grant it **read** on the legacy projects folder only - the same folder-level
> grant Cost Intelligence already has on its two folders:
>
>     POST https://graph.microsoft.com/v1.0/drives/<drive-id>/items/<folder-item-id>/permissions
>     { "roles": ["read"],
>       "grantedTo": { "application": { "id": "<new-app-client-id>",
>                                       "displayName": "PHB Platform KB" } } }
>
> Please also add a federated identity credential on it for the platform's
> managed identity, matching the one on the Cost Intelligence registration, so no
> client secret is needed in Azure.

### Request KB-4 - employees can open what the Knowledge Base cites

> Subject: Read access to the legacy projects folder for platform users
>
> The platform's Knowledge Base links each answer to the original file in
> SharePoint. The platform's own identity reads the files to index them, but
> that gives employees no access: the link opens only for someone SharePoint
> already lets read the file. Please make sure the employees who will use the
> Knowledge Base have read access to the legacy projects folder, for example
> through the group that already reads the project library.
