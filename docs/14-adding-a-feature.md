# Adding a feature to a module

The steps for the change you will make most often: a new table or column, a
new API route, a new screen or control, in a module that already exists. Every
step names the file to copy from.

Adding a whole **new module** is `docs/10-adding-a-module.md`. Read
`ARCHITECTURE.md` § 2 first if you have not: this page assumes you know what
the guard is.

The worked example throughout is Freeze Protection, because it is the smallest
module and has every piece: `app/(modules)/freeze-protection/`,
`app/api/modules/freeze-protection/`, `lib/modules/freeze-protection/`,
`tests/fp-*.test.ts`. `docs/15-freeze-protection.md` maps it.

---

## 0 · Before you write anything

1. **Start from an up-to-date `main`, on a new branch.**

   ```bash
   git checkout main && git pull
   git checkout -b feat/<what-it-is>
   ```

   Prefixes: `feat/` new functionality, `fix/` a bug, `refactor/` no behaviour
   change, `chore/` tooling, dependencies, configuration and documentation.
   There is no `docs/` prefix.

2. **Read the module's existing code and tests.** Follow what is there. Most
   modules already have a wrapper, an error type and a test helper for what
   you are about to write.

3. **Check whether your change is on the stop-and-ask list** (`CLAUDE.md` →
   *Working rules*). Stop and ask the owner before anything that:
   touches the change-order automation; sends more than one message per human
   action; weakens a send guard; stores mailbox content in a table; needs a
   broader Microsoft permission; or adds long-running infrastructure.

4. **If you are changing how something already behaves, find it in
   `WHY-ITS-BUILT-THIS-WAY.md`.** Search for the file or function name. Most of
   what looks wrong is deliberate, and the entry says what breaks if you undo
   it.

---

## 1 · The shape of a feature

A feature is up to five pieces. Build them in this order; each is testable
before the next exists.

| # | Piece | Where | Skip it when |
|---|---|---|---|
| 1 | Schema | `prisma/schema.prisma` and a new folder in `prisma/migrations/` | Nothing new is stored |
| 2 | Service | `lib/modules/<key>/…` | Never. Routes and pages do not talk to the database directly |
| 3 | API route | `app/api/modules/<key>/…/route.ts` | The page is server-rendered and has no client-side write |
| 4 | Screen | `app/(modules)/<key>/…` | The feature has no UI |
| 5 | Tests | `tests/<module>-….test.ts` | Never |

Plus, when they apply: an audit action (step 6), an environment variable
(step 7), documentation (step 8).

---

## 2 · Schema: a table or a column

1. Edit `prisma/schema.prisma`. Prefix a module's tables with the module's
   prefix (`fp_`, `bas_`, `cip_`, `kb_`, `co_review_`) through `@@map`.

2. **Author the migration against the scratch database**, not your working
   one:

   ```bash
   npx prisma migrate dev --name add_fp_widget
   ```

   `prisma.config.ts` sends `migrate dev`, `migrate reset` and `db push` to
   `MIGRATE_DEV_DATABASE_URL` and refuses to run if that is unset, remote, or
   the same database as `DATABASE_URL` or `TEST_DATABASE_URL`. Read the
   refusal; do not work around it. `runbook.md` → *Which command touches which
   database*.

3. **Open the generated `migration.sql` and read it.** Three things to do by
   hand:

   - **Delete any `DROP INDEX "kb_chunks_embedding_hnsw_idx"` line.** Prisma
     cannot express that index, so every `migrate dev` proposes dropping it.
     `tests/kb-schema.test.ts` fails if the line survives.
   - **Add what Prisma cannot write**: a `CHECK` constraint, a partial or
     case-insensitive unique index, a column comment. Write the SQL at the end
     of the file. Look at `prisma/migrations/20261022180000_add_fp_tables/` for
     the pattern, and add a test that reads the constraint back
     (`tests/fp-schema.test.ts`).
   - **Leave out anything that is not yours.** If the diff contains changes to
     another module's tables, your scratch database is behind `main`. Stop,
     `npx prisma migrate reset` is the fix and **a person runs it** (Prisma
     asks an AI agent for a consent variable; the agent does not supply it).

4. Apply it to the databases you actually use:

   ```bash
   npx prisma migrate deploy      # your working database
   npm run db:test:setup          # the test database
   ```

   The test suite refuses to start against a test database that is behind the
   migrations folder, and says which command to run.

Rules that have each caused a production fault:

- **Never edit a migration that has been merged.** Production has applied it;
  the edit reaches nothing, and a changed checksum makes `migrate dev` want to
  reset. Write a new migration.
- **Data that production needs goes in a migration, not the seed.** The seed
  ran on production once, on 9 September 2026, and never again. A new row in
  `modules`, a new vocabulary value, a new default setting: `INSERT … ON
  CONFLICT DO NOTHING` in a migration. `docs/05-database-and-sources.md`.
- **No email addresses in a migration.** Admins come from
  `BOOTSTRAP_ADMIN_EMAIL`.
- **A new `bas_*` table needs a line in both role scripts** and a re-run of
  them on production by a person. CI checks the line
  (`tests/bas-analyze-grant-guard.test.ts`,
  `tests/bas-collector-grant-guard.test.ts`); nothing checks the re-run.
- **No mail in a table.** Not a message body, not an attachment, not a
  Needs Review note. Ids, who and when.
- **A broken migration blocks every deploy.** The deploy job applies
  migrations before it rolls out the image. `runbook.md` → *A migration fails
  on deploy*.

---

## 3 · Service: where the logic lives

Put the behaviour in `lib/modules/<key>/`. A service function takes plain
arguments (the acting employee's id, validated input) and returns a result.
It does not see a `Request`, and it does not check the grant; the route does.

Copy the shape of `createProject` in
`lib/modules/freeze-protection/projects.ts`:

```ts
export async function createProject(actorId: string, input: CreateProjectInput): Promise<FpResult<FpProject>> {
  // 1. validate what a schema cannot (trimmed names, cross-field rules)
  // 2. one transaction: the write AND its audit row
  const id = await prisma.$transaction(async (tx) => {
    const p = await tx.fpProject.create({ data: { … } });
    await writeAuditEvent(tx, {
      action: "fp.project_created",
      actorEmployeeId: actorId,
      moduleKey,
      metadata: { projectId: p.id.toString(), jobNumber: p.jobNumber },
    });
    return p.id;
  });
  // 3. a refusal is a returned value with a code, not a thrown error
}
```

Three habits the codebase holds everywhere:

- **The write and its audit row share a transaction.** If one fails, neither
  happened.
- **A refusal the user caused is a result (`fail("job_number_taken", …)`); a
  fault is a thrown error.** The route maps the first to a 4xx with the code
  and logs the second as a 500.
- **Request shapes are strict zod schemas** (`lib/modules/<key>/schemas.ts`,
  `.strict()`), so an unknown field is a 422 instead of being silently
  dropped.

---

## 4 · API route

Create `app/api/modules/<key>/<thing>/route.ts`. Use the module's wrapper if
it has one (`ARCHITECTURE.md` § 2 lists them). Freeze Protection's is
`handleWrite`:

```ts
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ROUTE = "/api/modules/freeze-protection/projects";

export async function GET() {
  const access = await requireModuleAccess(FREEZE_PROTECTION_MODULE_KEY);
  if (!access.ok) return denialResponse(access.denial);
  return ok(await listProjects());
}

export async function POST(request: Request) {
  return handleWrite(request, {
    route: ROUTE,
    event: "fp.project_create_failed",
    schema: createProjectSchema,
    run: (actorId, body) => createProject(actorId, body),
    status: 201,
  });
}
```

What every route must do, in this order:

1. **Call the guard first**, before reading the body or the query string.
   `requireModuleAccess("<key>")` for anyone with the grant;
   `requireModuleAdmin("<key>")` for a settings action; `withAdmin` for a
   platform-admin route.
2. **Return `denialResponse(access.denial)` on a denial.** Do not write your
   own status: a missing grant must be a 404, and that mapping lives in one
   place.
3. **Validate the input** and answer `validationFailed()` (422).
4. **Answer with `ok(data)` or `fail(status, code, message)`** from
   `lib/api/response.ts`. No other response shape.
5. **Log an unexpected error with `logUnexpected(event, error, context)`** and
   answer `serverError()`. Never put a message body, an attachment or a secret
   in a log line.

**Grant-gating a single action inside a module** (the Collection Health
pattern): the check is server-side, in the page *and* in the route. Hiding a
button is a rendering decision; the route must refuse on its own.
`hasModuleAdmin` answers yes or no without denying, for a page that shows
more to a module admin. It is for rendering only; its own comment says it is
never a security boundary. The page behind a hidden tab still calls
`requireModuleAdmin`, and so does every route that page fetches.

**A module-admin action needs a settings surface declared** in
`lib/module-settings.ts`, or the Admin screen will not offer the *Can change
settings* switch for the module and the API answers 422.
`tests/module-settings-surface.test.ts`.

---

## 5 · Screen

A page is a server component that calls the guard and renders:

```tsx
export const dynamic = "force-dynamic";

export default async function RegisterPage({ searchParams }: { searchParams: Promise<FpSearchParams> }) {
  const access = await requireModuleAccess(FREEZE_PROTECTION_MODULE_KEY);
  if (!access.ok) notFound();
  …
}
```

- **Every page calls the guard itself.** `AppShell` checks that someone is
  signed in; it does not check the module.
- **Use the shared kit**, `components/ui/` (`Button`, `Table`, `Field`,
  `Pill`, `PageFrame`, `TabBar`, …). It takes tokens, not colours.
- **Colours are tokens from `app/globals.css`.** No hex value in a component.
  Decorative colour and semantic colour are separate sets and stay separate
  (`WHY-ITS-BUILT-THIS-WAY.md` §§ 38–39). `tests/design-tokens.test.ts` and
  `tests/ui-kit.test.tsx` hold both.
- **Archivo is for signage, Figtree is for anything a person reads.** By role,
  never by size.
- **Static helper text under a heading is not wanted** on Building Automation
  and Change Orders screens (§ 104). State a fact about this record, or say
  nothing.

Two build-only traps. Neither shows in `npm run dev`, typecheck or the tests;
only `npm run build` catches them, so build before you push a change that
moves imports around:

- **A `"use client"` file must not import anything that imports `@/lib/db`.**
  Split the constants into a file with no Prisma import and import that.
- **A route's import graph must not reach `react-dom/server`.** The BAS
  Reports engine is the one place that renders React to a string, and routes
  import its queue (`engine/queue.ts`), never the renderer (`engine/run.ts`).

---

## 6 · An audit action

Anything a person would later ask "who did that, and when?" about gets an
audit row.

1. Add the action string to the `AuditAction` union in `lib/audit.ts`.
   Convention: `<module>.<thing>_<past tense verb>`.
2. Add its sentence to `KNOWN_ACTIONS` in `lib/admin/audit-describe.ts`. That
   object is typed as a total record over `AuditAction`, so **the typecheck
   fails until you do**. That is the point.
3. Write the row with `writeAuditEvent(tx, { action, actorEmployeeId,
   targetEmployeeId?, moduleKey?, metadata })`, inside the same transaction as
   the change.

`audit_events` is append-only, enforced by a database trigger. There is no
update or delete, in code or by hand. The Admin → Audit screen shows nine
account-and-access actions only; a module's own rows are read with SQL or
shown by the module itself, as Freeze Protection's unit History does
(`runbook.md` → *The audit log screen does not show a mail send, a BAS
question or a profile change*).

---

## 7 · An environment variable, a secret, or anything in Azure

This is where a small feature turns into four files and a hand-off to the
owner. Avoid it when you can.

**A plain variable the web app reads:**

1. Name it in `lib/env-names.ts`. Read it in `lib/env.ts` through a **lazy**
   reader (copy `readReviewEnv`), so a missing value disables your feature and
   nothing else. Only five variables are required at boot; do not add a sixth.
2. Add it to `.env.example` with a comment saying where the value comes from.
3. Add a parameter to `infra/main.bicep` with a default that leaves the
   feature off, an `env` entry on the container app, and the parameter to
   `infra/main.parameters.example.json`.
4. Tell the owner: the value goes in the gitignored parameters file and
   reaches production at the next template deployment, which they run.

**A secret:** never a template parameter and never written by the template.
It is a Key Vault secret a person sets by hand, referenced from the container
behind a boolean flag that defaults to `false`. Copy how
`fpAnthropicApiKeyInKeyVault` is wired, end to end. `runbook.md` → *Secrets
set by hand in Key Vault*.

**An Anthropic key:** one per module, never a fallback to another module's.
Always pass `apiKey` explicitly: `new Anthropic()` with no argument silently
reads `ANTHROPIC_API_KEY`, which is BAS's.

**A job:** `docs/10-adding-a-module.md` and `ARCHITECTURE.md` § 5. A job
script must not import `lib/env.ts`.

`tests/deploy-guards.test.ts` enforces the infrastructure rules. The ones that
catch a newcomer:

| The test fails with | Because |
|---|---|
| A flag "is in the example parameters file as false" | Every Key Vault flag in the template must appear, `false`, in `infra/main.parameters.example.json` |
| A flag "is named in the README and in the runbook" | Every such flag must be mentioned in `infra/README.md` and `runbook.md` |
| "never commits the subscription id or resource group" | You pasted a real id into a deployment file or into `runbook.md`, `CLAUDE.md`, `HANDOVER.md` or `infra/README.md`. Write `<resource-group>` and `<subscription-id>` |
| "every Container App and Container Apps Job name fits Azure's naming rule" | A job name over 32 characters with the production base name. Shorten the suffix |
| "is an environment variable backed by a secretRef, never a plain value" | A secret was given to the container as a `value:` |
| "requires containerImage", "ships none of them in the example file" | An image parameter was given a default or put in the example file. Images are read from the running resource before a deployment |
| "lets the workflow set the image and nothing else" | `deploy.yml` was changed to set an environment variable or scale. That is the template's job |

A change to `infra/main.bicep` is not live when your pull request merges. It
is live when the owner runs a template deployment. Say so in the pull request.

---

## 8 · Tests

Tests run against a real PostgreSQL. Only the session is mocked.

```ts
vi.mock("@/auth", () => ({ auth: vi.fn() }));   // before importing a route

import { auth } from "@/auth";
import * as projects from "@/app/api/modules/freeze-protection/projects/route";
import { createEmployee, disconnectDb, grantModule, resetDb, testDb } from "./db";
```

`tests/db.ts` has the helpers: `resetDb`, `createEmployee`, `grantModule`,
`grantModuleAdmin`, `revokeModule`, and seeders for module rows.
`tests/fp-routes.test.ts` is the file to copy.

**The tests every feature needs:**

1. **No session → 401 on every route.**
2. **No grant → 404 on every route, and nothing was written**: no row, no
   audit event. This is the test that matters most. Keep one list of every
   handler in the module and walk it, so a route added later cannot be
   forgotten:

   ```ts
   const EVERY_ROUTE: [string, () => Promise<Response>][] = [ … ];

   it("404 on every route without the grant, and nothing is written", async () => {
     await signIn(false);
     for (const [name, call] of EVERY_ROUTE) expect((await call()).status, name).toBe(404);
     expect(await testDb.fpProject.count()).toBe(0);
   });
   ```

3. **A module-admin route → 404 for a plain grant.**
4. **Bad input → 422**, an unknown field included.
5. **The behaviour itself**, and the audit row it writes.

Run one file while you work, the whole suite before you push:

```bash
npx vitest run tests/fp-routes.test.ts
npm run typecheck && npm run lint && npm test && npm run build
```

Things that waste an afternoon:

- **`npm test` and `npm run build` must not run at the same time**, and
  neither beside `npm run dev` in the same folder. Two tests start Next and
  write `.next`. Run them one after the other.
- **`npm run build` reads `.env.local` with `NODE_ENV=production`**, where a
  client secret is forbidden, and fails with `… is set in production`. Blank
  them for the build:
  `AUTH_MICROSOFT_ENTRA_ID_SECRET= GRAPH_CLIENT_SECRET= npm run build`
  (`runbook.md` → *`npm run build` fails locally with `SsoConfigurationError`*).
- **Tests run one file at a time against one database** (`fileParallelism:
  false`). A test that leaves rows behind breaks a later file. Clean up what
  `resetDb` does not, notably BAS vocabularies.
- **A fixture is persistence.** Never commit real mail, a real vendor's
  document or a real name as a test fixture.
- **What no test can see is written down**: `docs/testing-blind-spots.md`.
  Anything about how Graph, Exchange or SharePoint actually behave needs the
  live system; a mocked transport will agree with a wrong assumption
  (`CLAUDE.md` → *Verify against the live mailbox, not fixtures*).

---

## 9 · Documentation, in the same pull request

1. **`runbook.md`: an entry for every new way this can fail.** Symptom as the
   heading, in the words a person would see on screen or in a log. Then
   cause, then fix, then who can do it. The operator after December 2026 has
   never seen this code.
2. **`WHY-ITS-BUILT-THIS-WAY.md`: an entry if you made a choice someone will
   want to undo.** What was chosen, why, what breaks if it is reversed.
   Append at the end with the next number.
3. **`CLAUDE.md` → *Current state*: a paragraph**, dated, if the feature
   changes what an agent may assume.
4. **The module's own doc** if it has one (`docs/15-freeze-protection.md`,
   `docs/13-needs-review.md`, `docs/09-bas-what-is-built.md`).

---

## 10 · Pull request, merge, deploy

1. Push the branch and open a pull request against `main`. Say what changed,
   what you ran, what you saw, and what you could not check. Separate
   *observed* from *inferred*.
2. CI runs five jobs on the pull request (`ARCHITECTURE.md` § 8). All must be
   green.
3. **Someone other than the author merges.** An AI agent never merges; it
   stops at the pull request.
4. **The merge deploys to production.** `deploy.yml` builds the image,
   applies your migration to the production database, and rolls out, in about
   fifteen minutes. It does not wait for CI. Do not merge beside a template
   deployment.
5. Watch the *Deploy* run. If it fails: `runbook.md` → *A deploy fails*.
6. **After the deploy, do the by-hand parts**, if your change has any: the
   template deployment for a Bicep change, a role script re-run for a new
   `bas_*` table, a Key Vault secret. A merge does none of them
   (`ARCHITECTURE.md` § 8, *What a merge does not deploy*).
7. Delete the branch.

`main` is protected by a repository ruleset: a pull request is required. The
owner can bypass it and a bypassing push **succeeds** while printing
`remote: - Changes must be made through a pull request.` That line is the
protection being overridden, not a warning to ignore. Bypass is for a broken
`main`, nothing else.

---

## A checklist to paste into the pull request

```
- [ ] Branch from current main, named feat/ fix/ refactor/ chore/
- [ ] Every new route calls the guard first and answers denialResponse
- [ ] Test: 401 with no session, 404 with no grant, nothing written
- [ ] Migration read by eye; no HNSW drop line; nothing edited in an old migration
- [ ] Production data is in a migration, not only the seed
- [ ] Audit action added to lib/audit.ts and worded in audit-describe.ts
- [ ] No secret, subscription id or resource-group name anywhere
- [ ] typecheck, lint, test, build: all run, one after another
- [ ] runbook.md entry for each new failure mode
- [ ] By-hand steps after merge listed for the owner (template, role script, secret)
```
