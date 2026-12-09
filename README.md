# PHB Platform

The internal web platform of Peck Hannaford + Briggs, a mechanical contractor
in Cincinnati. Employees sign in with their company Microsoft account and see
the internal systems an admin has switched on for them. Each system is a
**module**.

It runs at `https://platform.phb1899.com`, on Azure, from this repository.

| Module | What it is for |
|---|---|
| **Change Orders** | A company-owned way to read the `changeorder@phb1899.com` mailbox and send the draft emails the change-order automation prepares. A person reads every draft before it goes |
| **Building Automation (BAS)** | Sensor history from building controllers: browse it, ask questions of it, get scheduled health reports |
| **Cost Intelligence** | Runs Claude skills on a project's bid documents |
| **Knowledge Base** | Search and cited answers over past project documents |
| **Freeze Protection** | Each job's equipment schedule and its freeze-protection verification |

One Next.js app, one PostgreSQL database, a handful of background jobs.
`ARCHITECTURE.md` has the picture.

---

## Which document do I want?

Read in this order if you are new. Each one says what it is for in its first
lines.

### Start here

| You want to | Read |
|---|---|
| Run it on your machine | [`DEVELOPER-SETUP.md`](DEVELOPER-SETUP.md). The short version is below |
| Understand how the pieces fit | [`ARCHITECTURE.md`](ARCHITECTURE.md): request flow, jobs and schedules, every identity and what it may touch, how a merge reaches production |
| Take the whole thing over | [`HANDOVER.md`](HANDOVER.md): what is live, what must not break, what will fail and when, who to ask |
| Fix something that is broken | [`runbook.md`](runbook.md): organised by symptom. Search it for the words on your screen |
| Know the rules before changing anything | [`CLAUDE.md`](CLAUDE.md): the prohibitions, the settled decisions, the working rules. Written for AI agents and equally binding on people |
| Know why something odd is that way | [`WHY-ITS-BUILT-THIS-WAY.md`](WHY-ITS-BUILT-THIS-WAY.md): one numbered entry per decision, with what breaks if you undo it |

### Building

| You want to | Read |
|---|---|
| Add a route, a table or a screen | [`docs/14-adding-a-feature.md`](docs/14-adding-a-feature.md) |
| Add a whole module | [`PLATFORM-CONTEXT.md`](PLATFORM-CONTEXT.md) first (what the platform gives you and the decisions that are yours), then [`docs/10-adding-a-module.md`](docs/10-adding-a-module.md) (the steps) |
| Deploy, or change anything in Azure | [`infra/README.md`](infra/README.md) |
| Follow the code conventions | [`docs/07-conventions.md`](docs/07-conventions.md) |
| Know what the tests cannot see | [`docs/testing-blind-spots.md`](docs/testing-blind-spots.md) |
| Pick up unfinished work on Cost Intelligence, Knowledge Base, Wire Sheets | [`TODO.md`](TODO.md) |

### Reference, by subject

| Subject | Documents |
|---|---|
| The platform itself | [`docs/01-vision-and-modules.md`](docs/01-vision-and-modules.md) (product shape) · [`docs/04-auth-and-permissions.md`](docs/04-auth-and-permissions.md) (sign-in, the authorization contract) · [`docs/05-database-and-sources.md`](docs/05-database-and-sources.md) (who owns which table; migration or seed) · [`docs/DESIGN-BRIEF.md`](docs/DESIGN-BRIEF.md) (the visual design) |
| Change Orders | [`docs/02-existing-co-system.md`](docs/02-existing-co-system.md) (**the automation that already exists and must not break**) · [`docs/03-exchange-and-graph.md`](docs/03-exchange-and-graph.md) (how the mailbox is read) · [`docs/13-needs-review.md`](docs/13-needs-review.md) (the Needs Review tray) · [`docs/needs-review-verification.md`](docs/needs-review-verification.md) (its access, proven live) |
| Moving the change-order engine off the laptop | [`docs/12-ai-layer-inventory.md`](docs/12-ai-layer-inventory.md) (what the engine reads, writes and decides) · [`docs/PHASE-12.md`](docs/PHASE-12.md), [`docs/PHASE-13.md`](docs/PHASE-13.md) · [`docs/PHASE-14.md`](docs/PHASE-14.md) (**the cutover checklist**) |
| Freeze Protection | [`docs/15-freeze-protection.md`](docs/15-freeze-protection.md) |
| Building Automation | [`docs/08-bas-and-niagara.md`](docs/08-bas-and-niagara.md) (why it is shaped this way) · [`docs/09-bas-what-is-built.md`](docs/09-bas-what-is-built.md) (what exists, and which repository owns it) · [`docs/11-analyze-voice.md`](docs/11-analyze-voice.md) · [`docs/BAS Health Report Build Spec.md`](<docs/BAS Health Report Build Spec.md>) · [`docs/bas-reports-tab-plan.md`](docs/bas-reports-tab-plan.md) |
| Knowledge Base | [`docs/KB-P0-P1.md`](docs/KB-P0-P1.md) |
| Cost Intelligence | [`app/(modules)/cost-intelligence/docs/`](<app/(modules)/cost-intelligence/docs>) |
| Roadmap | [`docs/06-roadmap.md`](docs/06-roadmap.md): every phase and its status |

### Records: what was built, and what was observed when it was checked

Kept as written. Read one when you need to know exactly what was proven and
what was not.

| Kind | Documents |
|---|---|
| Phase briefs (what each phase set out to build) | [`docs/PHASE-1.md`](docs/PHASE-1.md), [`docs/PHASE-4.md`](docs/PHASE-4.md) to [`docs/PHASE-14.md`](docs/PHASE-14.md). There is no brief for Phases 2 and 3 |
| Verification records, platform and Change Orders | `docs/phase-1-verification.md`, `phase-8-`, `phase-9-`, `phase-11-verification.md` |
| Verification records, the engine | `docs/phase-12-part-b-verification.md`, `…-part-c-verification.md`, `…-part-d-verification.md` · `docs/phase-12-part-e-plan.md`, `…-part-e-equivalence.md`, `…-part-e-verification.md` (**the shadow run; in progress, do not tidy**) |
| Verification records, BAS | `docs/bas-b5-verification.md`, `bas-plausibility-verification.md`, `bas-reports-phase-2-verification.md`, `bas-analyze-chats-verification.md` |
| BAS build plans | `docs/BAS-B5.md`, `docs/B7_settings_and_hierarchy_plan.md`, `docs/B8_point_management_plan.md` |
| Design captures | `docs/design/*/README.md`: before-and-after screenshots for each interface change |

Small READMEs sit beside what they explain: `app/fonts/`,
`scripts/bas-migrate-to-azure/`,
`prisma/migrations/20260821151125_add_bas_comments/`.

---

## Running it locally: the short path

About fifteen minutes on a machine that already has **Git**, **Node.js 20 or
newer** and **Docker**. Measured on 7 December 2026: the install took four
minutes and everything after it under one. `DEVELOPER-SETUP.md` is the full
version, including PostgreSQL without Docker and what each variable is.

```bash
# 1. The code
git clone https://github.com/peckhannafordbriggs/phb-platform.git
cd phb-platform

# 2. A database: PostgreSQL 17 with pgvector, which the migrations need
docker run -d --name phb-pg -e POSTGRES_PASSWORD=devpass \
  -p 127.0.0.1:5432:5432 pgvector/pgvector:pg17
docker exec phb-pg createdb -U postgres phb_platform
docker exec phb-pg createdb -U postgres phb_platform_dev

# 3. Configuration
cp .env.example .env.local
#    then fill in the seven lines DEVELOPER-SETUP.md step 4 lists

# 4. Dependencies, tables, reference data
npm ci
npx prisma migrate deploy
npm run db:test:setup
npm run seed
npm run seed:dev

# 5. Run it
npm run dev
```

Open `http://localhost:3000`. You should see the sign-in page, and
`http://localhost:3000/api/health` should answer `{"status":"ok"}`.

**Two things that fifteen minutes does not include:**

- **Signing in.** Sign-in goes to the company's real Microsoft tenant. You
  need a `@phb1899.com` account and one secret that is not in the
  repository. `DEVELOPER-SETUP.md` step 4 says who has it. Until then the
  app runs, the sign-in page renders and the **whole test suite passes**; you
  just cannot get past the sign-in page.
- **The mailbox, SharePoint and the model features.** Each needs its own
  credentials and each says "not configured" without them. Nothing else is
  affected.

Then check your setup the way CI does:

```bash
npm run typecheck
npm run lint
npm test           # the whole suite, against the test database
```

---

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Development server on port 3000 |
| `npm run build` | Production build. Locally, blank the two client secrets first: `docs/14-adding-a-feature.md` § 8 |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | ESLint |
| `npm test` | The whole Vitest suite against `TEST_DATABASE_URL` |
| `npx vitest run tests/<file>` | One test file |
| `npm run db:test:setup` | Creates and migrates the test database. Run it again after any new migration |
| `npm run seed` | Modules, positions, departments, BAS vocabularies, the bootstrap admins. Safe to re-run |
| `npm run seed:dev` | 130 fake employees so lists have volume. Refuses to run against anything but a local database. Run `seed` first |
| `npx prisma migrate dev --name <what>` | Author a migration, against the scratch database only |
| `npx prisma migrate deploy` | Apply migrations to `DATABASE_URL` |

Module workers and checks, run only when you work on that module:

| Command | What it does |
|---|---|
| `npm run cip:worker` | Cost Intelligence run worker. Without it a run stays Queued |
| `npm run kb:worker` | Knowledge Base worker: **Index now**, **Check now**, the daily check |
| `npm run kb:sync`, `kb:check`, `kb:source:check`, `kb:embed:check`, `kb:eval` | One Knowledge Base step in the foreground. See `runbook.md` → *Knowledge Base* |
| `npm run bas:reports:scheduler`, `bas:reports:worker` | One pass of the BAS Reports jobs, locally |
| `npm run bas:report:run`, `bas:report:render` | Run or re-render one BAS report |
| `npm run bas:analyze:role` | Creates the local read-only database role the Analyze tab needs |
| `npm run db:backup:verify` | Runs the backup image end to end against throwaway containers. Needs Docker |
| `npm run db:verify:prod` | Checks a production database's collation by value. The owner runs it |

---

## Three rules to know before you touch anything

The full list is `CLAUDE.md` → *Hard prohibitions*. These three are the ones a
newcomer breaks by accident:

1. **Your local app talks to the real change-order mailbox.** There is no test
   mailbox. Nothing sends unless `PHB_ALLOW_SEND` is `true`, and outside
   production the app only changes messages whose subject starts with
   `ZZTEST`. Leave both guards alone.
2. **Never write `Bid Tracker.xlsx`, and never write a file named
   `scrub_result.json`, `vendor_drafts.json`, `transfer_ready.json` or
   `classification_result.json`.** They are live triggers for the Power
   Automate flows the business runs on. The SharePoint folder really is
   spelled `CO Managment Process`, with one *a*; do not fix it.
3. **A merge to `main` deploys to production.** Every change goes through a
   pull request from its own branch, and someone other than the author
   merges.

---

## Layout

```
app/(platform)/         Home, Admin, Profile
app/(modules)/<key>/    one folder per module's pages
app/api/                routes; app/api/modules/<key>/ per module
components/             the shell, the sidebar, the shared UI kit
lib/                    authz/ is the authorization boundary;
                        modules/<key>/ holds each module's services
prisma/                 schema, migrations, seeds
scripts/                job entry points, verification scripts, role SQL
infra/                  the Bicep template and its README
tests/                  one Vitest suite against a real PostgreSQL
.github/workflows/      ci.yml and deploy.yml
```

`ARCHITECTURE.md` § 3 has the longer map. `lib/auth`, `lib/authz` and `lib/db`
never import from `lib/modules/*`: dependencies point one way.
