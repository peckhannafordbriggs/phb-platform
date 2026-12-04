# Getting set up on the PHB platform

Everything you need to get the platform running on your machine and start building.
Should take about an hour, most of it waiting on installs.

---

## What you're setting up

The platform is a Next.js app with a PostgreSQL database. You'll run both locally. Sign-in
goes to Microsoft with your real PH+B account, so you log in as yourself — there are no
test accounts and no passwords stored anywhere.

Your module will live in this same repo alongside Change Orders and Building Automation.

---

## 1 · Install what you need

- **Node.js 20 or newer** — `node --version` to check
- **PostgreSQL 16 or newer** — the installer will ask you to set a password for the
  `postgres` user. Write it down, you'll need it in step 3
- **Git**
- **Chromium for Playwright**, after step 5's `npm install`: `npx playwright install chromium`
  (about 170 MB, into your user profile). The BAS Reports worker prints a report to PDF
  with it, and `tests/bas-reports-pdf.test.ts` does the same; until it is there that test
  fails with *Executable doesn't exist*, which is the message and not a bug
- **Optional, only for the module you work on:**
  - Knowledge Base: **LibreOffice**, to read old Word `.doc` files. Found on `PATH` or in
    its default install folder; without it those files fail with a sentence saying so
  - Cost Intelligence worker: **Python 3** with `pip install openpyxl reportlab pypdf Pillow`,
    **poppler** (`pdftotext`), and `npm install -g docx pptxgenjs`. The skills call these;
    it is what `Dockerfile.cip-worker` installs

## 2 · Clone the repo

```bash
git clone https://github.com/peckhannafordbriggs/phb-platform.git
cd phb-platform
npm install
```

## 3 · Create your databases

Three of them: one your app runs against, one that `prisma migrate dev` may reset as
often as it likes, and one the test suite wipes between runs.

```bash
createdb phb_platform
createdb phb_platform_dev
```

The test database is created for you in step 5.

## 4 · Write your `.env.local`

Copy `.env.example` to `.env.local`, then fill it in. **`runbook.md` has a full section on
this** — *"Filling in `.env.local` on a new machine"* — which says exactly where each value
comes from. Short version:

**You generate these yourself:**

| Variable | What to put |
|---|---|
| `DATABASE_URL` | `postgresql://postgres:YOURPASSWORD@localhost:5432/phb_platform` |
| `TEST_DATABASE_URL` | Same but ending `/phb_platform_test` |
| `MIGRATE_DEV_DATABASE_URL` | Same but ending `/phb_platform_dev` |
| `AUTH_SECRET` | Run `npx auth secret` — yours alone, doesn't need to match anyone's |
| `AUTH_URL` | `http://localhost:3000` |
| `BOOTSTRAP_ADMIN_EMAIL` | Your own `@phb1899.com` address. This makes you admin on your own machine |
| `ALLOWED_EMAIL_DOMAINS` | `phb1899.com` |
| `PHB_ALLOW_SEND` | `false` — leave it false, see the warning below |
| `BAS_ASK_DATABASE_URL` | **Optional.** Only for the BAS Analyze tab. Run `npm run bas:analyze:role` and paste what it prints; leave it out and the tab says it is not configured while everything else works. Needs `ANTHROPIC_API_KEY` beside it. `runbook.md` → *Analyze says it is not configured* |
| `CO_MAILBOX` | `changeorder@phb1899.com` |

**Ask the platform owner for these.** They're the same for everyone, just not in the repo:

- `AUTH_MICROSOFT_ENTRA_ID_ID` (client ID, not secret)
- `AUTH_MICROSOFT_ENTRA_ID_TENANT_ID`
- `AUTH_MICROSOFT_ENTRA_ID_SECRET` — get this over Teams, not email

The `GRAPH_*` variables are only needed if you're working on the Change Orders mailbox.
Leave them empty otherwise — the app runs fine without them and that module just reports
itself as not configured.

### Module settings (optional)

Only for the module you work on. Leave the rest empty: each module says it is not
configured and everything else works. Values come from the platform owner over Teams;
`.env.example` explains every variable.

| Module | Set | Without it |
|---|---|---|
| Cost Intelligence | `CIP_SKILLS_DIR` and `CIP_PROJECTS_DIR` (your OneDrive copies), or `CIP_SHAREPOINT_SKILLS_FOLDER`, `CIP_SHAREPOINT_PROJECTS_FOLDER` and `PHB_PLATFORM_CIP_APP_*`. The worker also needs `ANTHROPIC_API_KEY` | Sync says not configured; runs stay Queued |
| Knowledge Base | Source: `KB_LOCAL_SOURCE_DIR` (your OneDrive `KB` folder), or `KB_SHAREPOINT_LIBRARY_URL` and `PHB_PLATFORM_KB_APP_*`. Search: `KB_EMBEDDING_ENDPOINT`, `KB_EMBEDDING_DEPLOYMENT`, `KB_EMBEDDING_API_KEY`. Answers: `KB_ANTHROPIC_API_KEY` | Nothing to index; search by words only; no answers |
| Freeze Protection | `FP_ANTHROPIC_API_KEY` | The schedule import is off; add equipment by hand |

## 5 · Set up the database

```bash
npx prisma migrate deploy      # creates the tables
npm run db:test:setup          # creates and migrates the test database
npm run seed                   # departments, positions, modules, your admin row
npm run seed:dev               # 130 fake employees so lists and filters have volume
```

`npx prisma migrate dev` is not in that list on purpose. It goes to `phb_platform_dev` and
nowhere else — the CLI refuses to run it against anything holding BAS readings, or against
the database `DATABASE_URL` names. Author a migration there, then `migrate deploy` it to
`phb_platform`. `runbook.md` → *Which command touches which database* has the loop.

### pgvector

The Knowledge Base migration creates the `vector` extension, so your PostgreSQL
needs pgvector installed **before** `migrate deploy` or `db:test:setup`, or both stop
at `20261027120000_add_kb_index`. Check with:

```sql
SELECT name, default_version FROM pg_available_extensions WHERE name = 'vector';
```

No row means it is not installed. On Windows, pgvector's own instructions build it
with the Visual Studio C++ build tools, from an *x64 Native Tools Command Prompt*
run as Administrator:

```cmd
set "PGROOT=C:\Program Files\PostgreSQL\18"
git clone --branch v0.8.7 https://github.com/pgvector/pgvector.git pgvector-0.8.7
cd pgvector-0.8.7
nmake /F Makefile.win
nmake /F Makefile.win install
```

Set `PGROOT` to your installed version, and build a pgvector release that
supports it: **PostgreSQL 18 needs pgvector 0.8.1 or later** (0.8.0 stops with
`vacuum_delay_point: too few arguments`). The prompt must be *x64 Native Tools
Command Prompt for VS*, run as administrator, with the *Desktop development with
C++* workload installed. On macOS, `brew install pgvector`. Then
re-run step 5. `runbook.md` -> *A migration fails with "extension "vector" is not
allow-listed"*.

## 6 · Run it

```bash
npm run dev
```

Open `http://localhost:3000`, sign in with your PH+B account, complete your profile.

You should land on Home as an admin. Go to Admin, find yourself, and toggle on whichever
modules you want to look at.

Two modules do their work in a background worker. Run it in a second terminal only when
you need it:

| Command | Does |
|---|---|
| `npm run cip:worker` | Cost Intelligence runs. Without it a new run stays Queued |
| `npm run kb:worker` | Knowledge Base **Index now** and **Check now**. `npm run kb:source:check -- "<folder URL>"` checks the SharePoint source first |

## 7 · Check the tests pass

```bash
npm test
```

About 3,800 of them as of December 2026, against your real test database. If they pass,
you're set up correctly. One file prints a PDF with Chromium: if
`tests/bas-reports-pdf.test.ts` says the executable doesn't exist, run
`npx playwright install chromium` once (step 1) and run it again.

---

## Before you start building

**Read `WHY-ITS-BUILT-THIS-WAY.md`.** It's the reasoning behind every design decision in
here. Most of what looks odd is odd for a reason, and the document says which.

`PLATFORM-CONTEXT.md` covers what the platform already provides — auth, employees, grants,
the admin screen — so you don't rebuild any of it, plus the four-part contract a new module
has to satisfy.

`CLAUDE.md` is the short version of the rules.

---

## Things that will bite you if nobody tells you

**Your local app talks to the real change-order mailbox.** There is no test mailbox. Two
guards protect it: `PHB_ALLOW_SEND` must be `true` for anything to send, and outside
production the app will only modify messages whose subject starts with `ZZTEST`. Leave both
alone. If you need to test something in the mailbox, make a draft in Outlook with a
`ZZTEST` subject.

**Never write `Bid Tracker.xlsx` from code**, and never write these four filenames
anywhere: `scrub_result.json`, `vendor_drafts.json`, `transfer_ready.json`,
`classification_result.json`. They're live triggers for Power Automate flows that run the
change-order process daily.

**The SharePoint path is misspelled** — `CO Managment Process`, one A. Eleven flows depend
on the exact string. Don't fix it.

**Nothing sends email automatically, ever.** Every outbound message is a draft a human
reads and sends. Don't build bulk send, send-all, multi-select send, or anything that sends
more than one message per click.

**The database schema is shared.** Your tables live in the same `prisma/schema.prisma` and
the same migration history as everything else, so a broken migration blocks the whole
platform's deploy. Prefix your tables consistently — Building Automation uses `bas_`.

**`migrate dev` has its own database, and the CLI enforces it.** On the machine that runs
the BAS collector, `phb_platform` holds two and a half years of building readings that
exist nowhere else, and `migrate dev` once offered to reset it. So `migrate dev`,
`migrate reset` and `db push` only ever reach `MIGRATE_DEV_DATABASE_URL`, and refuse to run
if that is unset or points at anything holding `bas_readings`. Don't work around the
refusal; read what it says.

---

## How we're working in the repo

One branch per change. Branch from an up-to-date `main`, commit, push, open a pull
request, and delete the branch once it merges. Platform admin review and approves.

Name the branch for what the change is:

| Prefix | For |
|---|---|
| `feat/` | new functionality |
| `fix/` | bug fixes |
| `refactor/` | restructuring without changing behaviour |
| `chore/` | tooling, dependencies, config, documentation |
| `release/` | release preparation |

Documentation goes under `chore/` — there is no separate `docs/` prefix.

CI runs the full test suite on every push, on every branch, not only on pull requests. A
failing test in your branch blocks your PR; a failing test on `main` blocks everyone's
deploy.

---

## If something doesn't work

`runbook.md` is organized by symptom — find what you're seeing, it'll say what causes it
and what to do. The sign-in failures in particular have unhelpful error messages, and the
runbook translates them.

If it's not in there, ask.
