# Adding a module

Read this before adding a module, not after. It is written for two readers at
once: a new developer who has never opened this repository, and an AI agent
given "add a module" as a task. Everything here is a file path you can open, a
command you can run, or a check you can verify.

The one thing to take away if you read nothing else:

> **A module row reaches development and test databases through
> `prisma/seed.ts`, and reaches PRODUCTION only through a migration.** You need
> both, with the same values, and the migration carries
> `ON CONFLICT (key) DO NOTHING`.

Section 4 is the story of how that rule was learned.

---

## 1. What a module is here

The platform is one login, one sidebar, and a set of modules. An employee sees
a module in the sidebar only when an admin has granted it to them. A module is
made of five pieces:

| Piece | What it is | Where it lives |
|---|---|---|
| **A row in the `modules` table** | The module's key, name, description, icon, sort order and status. **This row is what makes the module exist.** The sidebar, the admin screen and every access check read it. | The database: `prisma/seed.ts` **and** a migration (section 3) |
| **A grant per employee** | A row in `module_grants` saying this employee may open this module. Admins create these in the admin screen; no code creates them. | The database, through `/admin` |
| **A page** | The screen a granted employee sees at `/<key>`. It checks the grant server-side before rendering anything. | `app/(modules)/<key>/page.tsx` |
| **A constants file** | The module key as a TypeScript constant, so code never spells it as a loose string. | `lib/modules/<key>/constants.ts` |
| **An accent entry** | Which of the logo's five colours the module wears in the sidebar and header. | `lib/module-accent.ts`, the `ASSIGNED` map |

The row is what makes it exist. The code is what makes it do something.

A module that does something will also have an API namespace
(`app/api/modules/<key>/*`), a service layer (`lib/modules/<key>/*`) and
possibly a settings screen. Those are described in `PLATFORM-CONTEXT.md` under
*The integration contract*. This document is about the five pieces above,
because they are the ones a module cannot be seen without.

Two words that come up constantly:

- **key** — the short, stable identifier, lowercase with hyphens:
  `change-orders`, `bas`, `cost-intelligence`, `knowledge-base`. It is the
  primary key of the `modules` table, the URL segment, and what every access
  check compares. It never changes once a module exists. Authorization keys on
  this, never on the display name.
- **grant** — permission for one employee to open one module. Nothing else
  grants access: not being an admin, not having a company account, not having
  the page deployed.

---

## 2. Where each piece goes — Cost Intelligence as the worked example

Cost Intelligence (`cost-intelligence`) was registered on 2026-09-23 as the
smallest possible module: a row, a constants file, a page that shows a
placeholder card, and an accent entry. That is the minimum that makes a
module visible and grantable, and it is what this section shows. Cost
Intelligence has grown into a full module since, so its page no longer looks
like 2b; the placeholder component is still there for a new module's first
page. Copy the shape below; substitute your key. Section 7 is what comes
after.

### 2a. The constants file — `lib/modules/cost-intelligence/constants.ts`

```ts
/** Authorization key for the Cost Intelligence module. Matches the seeded row and the URL segment. */
export const COST_INTELLIGENCE_MODULE_KEY = "cost-intelligence";

export const COST_INTELLIGENCE_MODULE_NAME = "Cost Intelligence";
```

The key constant must equal the directory name under `app/(modules)/` and the
`key` of the database row. Three spellings of the same string, and all three
have to agree.

### 2b. The page — `app/(modules)/cost-intelligence/page.tsx`

```tsx
import { notFound } from "next/navigation";
import { ModulePlaceholder } from "@/components/module-placeholder";
import { requireModuleAccess } from "@/lib/authz";
import {
  COST_INTELLIGENCE_MODULE_KEY,
  COST_INTELLIGENCE_MODULE_NAME,
} from "@/lib/modules/cost-intelligence/constants";

export const dynamic = "force-dynamic";

export default async function CostIntelligencePage() {
  const access = await requireModuleAccess(COST_INTELLIGENCE_MODULE_KEY);
  if (!access.ok) notFound();

  return (
    <ModulePlaceholder
      moduleKey={COST_INTELLIGENCE_MODULE_KEY}
      title={COST_INTELLIGENCE_MODULE_NAME}
    />
  );
}
```

Two lines matter. `requireModuleAccess` is the security boundary: an employee
without a grant gets a 404, whether or not the sidebar showed them a link. And
`ModulePlaceholder` is the designed "Content not available — this module has no
screens in this build yet" card, so a granted module with no screens yet says
so rather than erroring.

The directory `app/(modules)/` already has a `layout.tsx` that wraps every
module in the platform shell (sidebar, header). You do not add a layout.

### 2c. The accent entry — `lib/module-accent.ts`

```ts
const ASSIGNED: ReadonlyMap<string, number> = new Map([
  ["change-orders", 0],
  ["bas", 1],
  ["cost-intelligence", 3],
  ["knowledge-base", 4],
  ["freeze-protection", 2],
]);
```

The number is an index into the five logo colours (red, cyan, orange, teal,
pink). **All five are taken** since Freeze Protection took orange on
2026-10-22, so a sixth module needs a design decision rather than a line.
Until it gets one, an unassigned key wears the chrome purple (`EXHAUSTED` in
the file), never another module's colour; `tests/module-accent.test.ts`
asserts that.

### 2d. The seed row — `prisma/seed.ts`

```ts
const MODULES = [
  // ... change-orders, bas ...
  {
    key: "cost-intelligence",
    displayName: "Cost Intelligence",
    description:
      "Bid estimates and the reasoning behind each cost line.",
    icon: "calculator",
    sortOrder: 300,
  },
  // ... knowledge-base ...
];
```

The seed upserts every row in that list. Status is not in the object: it takes
the column default, `active`, and the seed never writes status on re-run so an
admin who hid a module is not overridden by the next deploy.

### 2e. The migration — `prisma/migrations/<timestamp>_register_<key>/migration.sql`

Section 3. **This is the piece that was missed.**

### Build order, with commands

1. Create `lib/modules/<key>/constants.ts` (2a).
2. Create `app/(modules)/<key>/page.tsx` (2b).
3. Add the `ASSIGNED` line (2c).
4. Add the row to `MODULES` in `prisma/seed.ts` (2d).
5. Create the migration folder and file by hand (section 3). The folder name is
   a 14-digit timestamp, an underscore, and a name:
   `prisma/migrations/20261001120000_register_cost_intelligence_and_knowledge_base/`
   is the example. Prisma records migrations by folder name; nothing else
   registers it.
6. Apply and seed locally:

   ```bash
   npx prisma migrate deploy        # applies the migration to your development database
   npm run db:test:setup            # applies it to the test database (the suite refuses to run otherwise)
   npm run seed                     # idempotent; your dev database gets the row from here too
   ```

7. Run the guard, then the suite:

   ```bash
   npm test -- tests/module-registry.test.ts
   npm test
   ```

8. Grant yourself the module at `/admin` (section 6) and open `/<key>`.

Checks you can verify rather than remember:

- `grep -rn "'<key>'" prisma/migrations/` prints a line inside an
  `INSERT INTO modules`.
- `grep -n 'key: "<key>"' prisma/seed.ts` prints a line.
- `ls app/(modules)/<key>/page.tsx` exists.
- `grep -n '"<key>"' lib/module-accent.ts` prints a line inside `ASSIGNED`.
- `npm test -- tests/module-registry.test.ts` passes. It fails, naming the
  key and this document, if any of the first two are missing.

---

## 3. The production rule

Three kinds of database run this platform, and they come into being
differently:

| Database | How it gets its tables | How it gets its module rows |
|---|---|---|
| Your development database (`DATABASE_URL`) | `npx prisma migrate deploy` | `npm run seed` — you ran it when you set up |
| The test database (`TEST_DATABASE_URL`) | `npm run db:test:setup` | The tests build their own rows per file |
| CI's test database | `npm run db:test:setup` in `.github/workflows/ci.yml` | Same |
| **Production (Azure)** | `npx prisma migrate deploy`, run by `.github/workflows/deploy.yml` on every merge to `main` | **The seed ran ONCE, by hand, on 9 September 2026, and never runs again.** `deploy.yml` says so in a comment and does not call it. |

So: **a fresh database gets its module rows from the seed. Production is never
fresh.** The one database that matters most is the one database the seed does
not reach. Anything that only the seed adds exists everywhere except there.

That is why a module needs both:

- **The seed line**, so every fresh database (a new developer's machine, CI, a
  rebuilt test database) has the row.
- **The migration**, so production has it. Migrations are the only thing that
  runs against production automatically.

Same values in both, and the migration ends with `ON CONFLICT (key) DO
NOTHING`, so on every database the seed already populated it inserts nothing
and changes nothing, and running it twice is safe. The migration must never
`UPDATE` an existing row: an admin may have changed the status, and a deploy
must not undo that.

The shape, from `20261001120000_register_cost_intelligence_and_knowledge_base`:

```sql
INSERT INTO modules (key, display_name, description, icon, sort_order, status)
VALUES
  (
    'cost-intelligence',
    'Cost Intelligence',
    'Bid estimates and the reasoning behind each cost line.',
    'calculator',
    300,
    'active'
  )
ON CONFLICT (key) DO NOTHING;
```

Write `status` explicitly. `active` means a granted employee sees it; `hidden`
means nobody can open it even with a grant, and it does not appear in the admin
screen's module filter. There is no admin screen that changes a module's
status, so a row that lands `hidden` needs a second migration or a hand edit on
production to turn on. Land `active` unless you have a reason not to, and write
the reason in the migration's comment.

Why not seed production on every deploy instead? Because the seed also writes
the bootstrap admin rows from `BOOTSTRAP_ADMIN_EMAIL`, and a deploy that re-ran
it could silently recreate an admin someone had deliberately removed. That is
decided and recorded in `deploy.yml`; do not re-open it to save writing a
migration.

What `docs/05-database-and-sources.md` says about reference data in general —
"adding reference data: seed (a migration may also add it)" — is true for
positions and departments because they are admin-editable in the UI and nobody
needs one to exist on a particular day. A module row is different: the code
that ships beside it is unreachable until the row exists, so for modules the
migration is not optional.

---

## 4. What happened in September 2026

Cost Intelligence and Knowledge Base shipped their pages on 23 September 2026
(PR #25): constants, pages, accent entries, and rows in `prisma/seed.ts`. Every
test passed. Both modules appeared on every developer machine and in CI. Both
could be granted, both rendered their placeholder card, both wore the right
colour.

The deployed platform could not show either to anyone. Production's `modules`
table held `bas` and `change-orders`, because the seed had run there once on
9 September, before either row existed, and never ran again. The pages were
deployed and guarded on a key that no row carried, so no admin could grant
them and no sidebar could list them.

Nobody's test could have caught it. Every test database runs the seed, or
builds the row it needs by hand, so every test sees a world in which the row
exists. The miss was found by a person querying the production `modules` table
on 24 September — caught before it mattered, because nobody had yet been
promised either module in production. Then, with the fix still unwritten a
week later, the same gap nearly shipped a second time. The migration named
above is the fix, and `tests/module-registry.test.ts` now fails the build
before there can be a third.

The lesson in one line: **"works on my machine" and "exists in production" are
separated by exactly one migration, and no test catches it because every test
database runs the seed.**

---

## 5. Verifying after a deploy

The deploy workflow applies migrations and rolls the revision; it does not
check that the rows arrived. Check it yourself, once, after the deploy that
carries your migration.

**The query.** Connect to the production database the way `runbook.md` →
*Verify the deployment before migrating* describes (a connection string with
`sslmode=require`, and your client address on the server's firewall), then:

```sql
SELECT key, display_name, status, sort_order
  FROM modules
 ORDER BY sort_order;
```

Your key is a row, with `status = 'active'`. If it is not there, the migration
did not apply — `SELECT migration_name, finished_at FROM _prisma_migrations
ORDER BY started_at DESC LIMIT 5;` says whether it ran, and `runbook.md` →
*A migration fails on deploy* is the next step.

**The admin screen.** Sign in to the deployed platform as a platform admin and
open `/admin`. The *Module* filter above the employee list offers one option
per active module; yours is in it. Open any employee: the grants section shows
one toggle per module, and yours is there. If the filter and the toggle both
lack it, the row is missing or `hidden`; if they have it, the row is right and
what remains is granting.

---

## 6. How grants work

A grant is one row in `module_grants`: an employee, a module key, who granted
it and when, and an `is_module_admin` flag that only matters for modules with
a settings screen. Admins create and remove grants at `/admin`, individually
or in bulk. Every change is an audit row.

What a grant does, and does not do:

- **A module with no grants is invisible to everyone, no matter what its row
  says.** The sidebar lists only modules the signed-in employee holds a grant
  for (`listGrantedModules` in `lib/authz/guard.ts`), and the page guard
  (`requireModuleAccess`) answers 404 without one. A freshly registered module
  shows up for nobody until an admin grants it — including the admin.
- **Being a platform admin is not a grant.** An admin can grant themselves a
  module; they do not hold it by default. `CLAUDE.md` states this as a settled
  decision.
- **A `hidden` module is unreachable even with a grant.** The guard checks the
  module's status as well as the grant. Hiding is how a module is taken out of
  service without deleting anyone's grant.
- **Grants are not seeded and not migrated.** They are per-person decisions,
  and a migration must not name a person (`docs/05-database-and-sources.md`,
  *What a migration must not contain*). After a deploy, a new module has zero
  grants in production until an admin acts.

So the full path from "merged" to "a person sees it" is: migration applied by
the deploy → row exists → admin opens `/admin`, finds the employee, turns the
module on → the employee's next page load shows it in the sidebar.

---

## 7. After the five pieces: what a working module adds

The five pieces make a module exist and open. Everything a module then does
follows the same path as any other change, which is
`docs/14-adding-a-feature.md`: read it next. This section is the list of what
a real module adds, where each thing goes, and the test that will stop the
build if it is done wrong. Freeze Protection is the smallest complete module
in the repository and the one to copy from; `docs/15-freeze-protection.md` is
its map.

| What you add | Where it goes | The rule | What stops you if you get it wrong |
|---|---|---|---|
| **API routes** | `app/api/modules/<key>/…/route.ts` | Every handler begins with `requireModuleAccess(<KEY>)` and returns `denialResponse(access.denial)` when it fails: 404 without a grant, never 403. The body is parsed with a strict zod schema (422 on anything unexpected). Answers go through `ok`, `fail`, `validationFailed` and `serverError` in `lib/api/response.ts`. Write one wrapper for the module and use it in every route: `app/api/modules/freeze-protection/handle.ts` is the model | Your own route tests. A route test must mock `@/auth` or it will not load. The middleware already answers 401 to an unauthenticated `/api/*` request (`tests/middleware-http.test.ts`) |
| **A service layer** | `lib/modules/<key>/` | Routes and pages are thin. Prisma is called only from here, so a rule lives in one place and is tested without HTTP | A `'use client'` file that imports anything reaching `@/lib/db` breaks `npm run build` and nothing earlier: keep constants a client needs in a file with no Prisma import |
| **Tables** | `prisma/schema.prisma` and a migration, tables prefixed for the module (`fp_`, `kb_`, `bas_`) | `docs/14-adding-a-feature.md` § 2. Never edit a migration that has been applied anywhere | The suite refuses to start when the test database is behind: `npm run db:test:setup` |
| **The module's chrome and tabs** | A shell **component** beside the pages (`fp-shell.tsx`), built from `PageFrame`, `ModuleHeader` and `moduleAccentStyle` | A component, not a `layout.tsx`, so it never wraps a 404. Every page still calls `requireModuleAccess` itself | `tests/page-frame.test.tsx`, `tests/module-header.test.tsx` |
| **A settings screen, and module admins** | The page, plus one line in `MODULE_SETTINGS_SURFACES` in `lib/module-settings.ts`, in the same pull request | The settings page and its routes use `requireModuleAdmin`. The line is what makes the admin screen offer the settings switch for your module | `tests/module-settings-surface.test.ts` fails if a declared route has no page. Granting module admin on a module with no line answers 422 |
| **Audit rows** | A new action in the union in `lib/audit.ts`, written in the same transaction as the change | `docs/14-adding-a-feature.md` § 6. Wording goes in `lib/admin/audit-describe.ts` | `KNOWN_ACTIONS` is a total record: an action without wording fails typecheck |
| **A figure on the Home card** | A resolver in `lib/home/service.ts` | Optional. Without one the card still appears, with no figure. A figure must be real and must turn its own failure into "unavailable" | `runbook.md` → *Home shows a module with no figure* |
| **A model key** | Its own variable name in `lib/env-names.ts`, its own lazy reader under `lib/modules/<key>/`, its own Key Vault secret behind a `…InKeyVault` flag in `infra/main.bicep` | One key per module, passed to the client explicitly, never a fallback to another module's. `ANTHROPIC_API_KEY` is the SDK's default name, so a client built without `apiKey` silently uses Building Automation's key | Copy `tests/fp-anthropic-key.test.ts` for your module. `tests/deploy-guards.test.ts` fails unless the new flag is named in **both** `infra/README.md` and `runbook.md` |
| **Any other variable** | `lib/env-names.ts`, `.env.example`, and `infra/main.bicep` if production needs it | `docs/14-adding-a-feature.md` § 7. Read lazily, so the app boots without it and the module says *not configured* | `tests/deploy-guards.test.ts` holds readers, names and template to each other |
| **Work that outlives a request** | A queue table, and a Container Apps Job that drains it (`scripts/<job>.ts`, its own Dockerfile, a job in `infra/main.bicep` behind an `enable…` flag, a build step and a variable in `deploy.yml`) | `PLATFORM-CONTEXT.md`, decision 6. A job script must never import `lib/env.ts`, which parses the web app's whole boot schema. The job's full name must fit Azure's 32 characters | `tests/bas-reports-jobs-env.test.ts` is the model for the import-graph test. `tests/deploy-guards.test.ts` computes every job name with the production values |
| **Nothing in the admin screens** | — | The admin pages read modules from the `modules` table and never name one | `tests/admin-lists-and-modules.test.ts` fails on a literal module key under `app/(platform)/admin` |
| **Runbook entries** | `runbook.md`, one per new failure mode: symptom, cause, fix, who can fix it | Written in the same pull request. A module whose failure modes live in its author's head is not finished | Nothing automatic. This is the one a reviewer has to ask for |

Then the pull request, the merge and the deploy are
`docs/14-adding-a-feature.md` §§ 9 and 10. Two things from there that
matter more for a module than for a small change: a merge to `main` **is** a
production deployment, migration included, and it does not wait for the
tests; and the row your migration inserts makes the module grantable in
production the moment it lands, so merge the registration only when the page
behind it is fit to be seen by whoever an admin grants it to.

---

## The guard, and what it cannot do

`tests/module-registry.test.ts` runs in the suite and in CI. It drives the real
migration file against the real test database in both states (seed-populated:
nothing changes; empty: both rows appear with the seed's values), and it walks
every directory under `app/(modules)/` and fails — naming the key and this
document — if the key is missing from `prisma/seed.ts` or from every
migration. `change-orders` and `bas` are allowed through without a migration
because they were seeded on production by hand; that allowlist is two entries
long and the test asserts it stays that way.

It cannot check that the migration **ran** on production. Only section 5 does
that.
