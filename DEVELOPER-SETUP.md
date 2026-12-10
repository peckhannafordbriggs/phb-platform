# Getting set up on the PHB platform

From nothing to the app running on your machine and the tests passing. Written
for someone who has never seen this codebase or this company.

**Every step below was run in order on 7 December 2026**, from a fresh clone
into an empty folder with a brand-new database, on Windows 11 with Node 24.
Where a step says how long it takes, that is what it took. What was *not* run
that day is said where it applies.

Budget an hour. About twenty minutes of it is waiting: four for the install,
fifteen for the first full test run.

---

## What you are setting up

A Next.js app and a PostgreSQL database, both on your machine. Nothing else:
no queue, no cache, no second service.

Two things about it are unusual, and both are deliberate:

- **Sign-in is real.** It goes to the company's Microsoft tenant, with your own
  `@phb1899.com` account. There are no test accounts and no passwords stored
  anywhere. Until you have a company account and one secret (step 4), the app
  runs and every test passes, but you cannot get past the sign-in page.
- **Some of what your local app talks to is production.** The Change Orders
  module reads the real `changeorder@phb1899.com` mailbox. Read *Things that
  will bite you* at the end before you configure that module.

---

## 1 · Install what you need

| Tool | Version | Check | Notes |
|---|---|---|---|
| **Git** | any recent | `git --version` | |
| **Node.js** | 20 or newer. CI uses **24**; use that if you have the choice | `node --version` | Comes with `npm` |
| **Docker Desktop** | any recent | `docker --version` | The easy way to get the database (step 2). Not needed if you install PostgreSQL yourself |

A shell: every command here is written for **bash** (Git Bash on Windows,
which comes with Git). They also work in PowerShell unless a step says
otherwise.

Later, and only if you need them:

- **Chromium for Playwright**, after step 5's install:
  `npx playwright install chromium` (about 170 MB, into your user profile).
  One test prints a PDF with it. Without it `tests/bas-reports-pdf.test.ts`
  fails with *Executable doesn't exist*, which is that message and not a bug.
- **`psql`**, the PostgreSQL command-line client. Four tests drive SQL scripts
  through it and **skip themselves** when it is not installed. You only have
  it if you installed PostgreSQL natively.
- For one module only:
  - Knowledge Base: **LibreOffice**, to read old Word `.doc` files. Found on
    `PATH` or in its default install folder; without it those files fail with
    a sentence saying so.
  - Cost Intelligence worker: **Python 3** with
    `pip install openpyxl reportlab pypdf Pillow`, **poppler** (`pdftotext`),
    and `npm install -g docx pptxgenjs`. The skills call these; it is what
    `Dockerfile.cip-worker` installs.

---

## 2 · Start a database

The app needs **PostgreSQL 17 with the pgvector extension**. The Knowledge
Base migration creates a `vector` column, and without the extension both
`migrate deploy` and the test setup stop at `20261027120000_add_kb_index`.

### The easy way: one container

```bash
docker run -d --name phb-pg -e POSTGRES_PASSWORD=devpass \
  -p 127.0.0.1:5432:5432 pgvector/pgvector:pg17

docker exec phb-pg createdb -U postgres phb_platform
docker exec phb-pg createdb -U postgres phb_platform_dev
```

That is the image CI uses. On 7 December it gave PostgreSQL 17.12 with
pgvector 0.8.7.

- `devpass` is a password for a database only your machine can reach
  (`127.0.0.1`). Pick your own if you like; you will type it in step 4.
- **Port 5432 already taken?** You have another PostgreSQL running. Map a
  different port, `-p 127.0.0.1:55432:5432`, and use `55432` in step 4.
- The container keeps its data until you remove it. `docker stop phb-pg` and
  `docker start phb-pg` are safe. `docker rm -f -v phb-pg` deletes everything
  in it.

Three databases are used, and they must be three different ones:

| Database | What it is for | Created by |
|---|---|---|
| `phb_platform` | The one your running app uses | you, above |
| `phb_platform_dev` | A scratch database that `prisma migrate dev` may reset whenever it likes | you, above |
| `phb_platform_test` | Wiped between test files | `npm run db:test:setup`, in step 5 |

### The other way: PostgreSQL installed on your machine

Install PostgreSQL 17 (16 also works), remember the password you give the
`postgres` user, then:

```bash
createdb -U postgres phb_platform
createdb -U postgres phb_platform_dev
```

You must also install **pgvector** into it. Check whether you have it:

```sql
SELECT name, default_version FROM pg_available_extensions WHERE name = 'vector';
```

No row means it is not installed. On macOS, `brew install pgvector`. On
Windows, pgvector's own instructions build it with the Visual Studio C++ build
tools, from an *x64 Native Tools Command Prompt for VS* run as Administrator,
with the *Desktop development with C++* workload installed:

```cmd
set "PGROOT=C:\Program Files\PostgreSQL\17"
git clone --branch v0.8.7 https://github.com/pgvector/pgvector.git pgvector-0.8.7
cd pgvector-0.8.7
nmake /F Makefile.win
nmake /F Makefile.win install
```

Set `PGROOT` to your installed version. PostgreSQL 18 needs pgvector 0.8.1 or
later (0.8.0 stops with `vacuum_delay_point: too few arguments`).

*The native path was not re-run on 7 December; the Docker path was. If the
native build fights you, use the container.*

---

## 3 · Get the code

```bash
git clone https://github.com/peckhannafordbriggs/phb-platform.git
cd phb-platform
```

You need to be a member of the `peckhannafordbriggs` organisation on GitHub to
clone it. `HANDOVER.md` § 9 says who can add you.

---

## 4 · Write your `.env.local`

```bash
cp .env.example .env.local
```

`.env.local` is ignored by Git. **Never commit it, and never paste a value
from it anywhere.**

`.env.example` names more than fifty variables. You need **seven** of them to
run the app and the tests, and **one more** to sign in. Everything else stays
blank until you work on the module that reads it.

### The seven: enough to run and test

| Variable | What to put | Where the value comes from |
|---|---|---|
| `DATABASE_URL` | `postgresql://postgres:<password>@127.0.0.1:5432/phb_platform?schema=public` | You: the password from step 2 |
| `TEST_DATABASE_URL` | `postgresql://postgres:<password>@127.0.0.1:5432/phb_platform_test` | You. **No `?schema=public` on this one**: see the note below |
| `MIGRATE_DEV_DATABASE_URL` | `postgresql://postgres:<password>@127.0.0.1:5432/phb_platform_dev?schema=public` | You |
| `AUTH_SECRET` | The output of `npx auth secret` | You generate it. It signs session cookies on your machine only and does not need to match anyone else's |
| `BOOTSTRAP_ADMIN_EMAIL` | Your own `@phb1899.com` address | You. It makes you an administrator in *your* database and nowhere else |
| `AUTH_MICROSOFT_ENTRA_ID_ID` | The SSO application's client id | `runbook.md` → *Filling in `.env.local` on a new machine* → *Copy from this runbook*. An identifier, not a secret |
| `AUTH_MICROSOFT_ENTRA_ID_TENANT_ID` | The company's tenant id | Same place |

Four more already have the right value in `.env.example`. Leave them:
`AUTH_URL` (`http://localhost:3000`), `ALLOWED_EMAIL_DOMAINS` (`phb1899.com`),
`CO_MAILBOX`, and `PHB_ALLOW_SEND` (`false`, **always**, on a developer's
machine).

Notes that save an hour each:

- **Use `127.0.0.1`, not `localhost`**, in the three URLs. On Windows,
  `localhost` tries IPv6 first and every connection from `psql` waits two
  seconds for it to fail. Since 2026-12-09 the test suite spells it that way
  for itself whatever `.env.local` says (`tests/loopback.ts`), and
  `.env.example` carries `127.0.0.1`; `psql` by hand and the npm scripts
  still use the URL as you wrote it.
- **`TEST_DATABASE_URL` takes no `?schema=public`.** A few tests hand that URL
  to `psql`, and `psql` refuses the parameter. With it there, and `psql`
  installed, four tests fail with `invalid URI query parameter: "schema"`.
  This happened on the 7 December run; removing the parameter fixed all four.
- **The two Microsoft ids only have to be non-empty for the app to start.**
  With placeholder text in both, the app boots, the sign-in page renders and
  the whole suite passes. Real values are needed only to sign in.
- The app checks exactly five variables when it starts (`lib/env.ts`):
  `DATABASE_URL`, `AUTH_SECRET`, the two Microsoft ids and
  `ALLOWED_EMAIL_DOMAINS`. A missing one stops the boot and names itself.

### One more: to sign in

| Variable | What it is | Where the value comes from |
|---|---|---|
| `AUTH_MICROSOFT_ENTRA_ID_SECRET` | The SSO application's client secret, for local development only. Production never has one and refuses to start with one | A person. `runbook.md` → *Filling in `.env.local` on a new machine* → *Request from IT* says who, and gives wording that gets the right thing. Receive it over Teams, never email |

Signing in also needs **you** to have a `@phb1899.com` Microsoft account, and
the app to be on **port 3000**: the address Microsoft sends you back to,
`http://localhost:3000/api/auth/callback/microsoft-entra-id`, is registered on
the application and another port is refused.

The secret expires on 13 August 2028 and can only ever affect developers'
machines (`runbook.md` → *What expires, and when*).

### Everything else: one module at a time

Leave these blank until you work on the module. Each module then says it is
not configured, and everything else works. `.env.example` explains every
variable in a comment above it, and `runbook.md` → *Filling in `.env.local` on
a new machine* says who holds each value.

| Module | Set | Without it |
|---|---|---|
| Change Orders mailbox | `GRAPH_CLIENT_ID`, `GRAPH_TENANT_ID`, `GRAPH_CLIENT_SECRET` | The Mailbox tab says it is not connected |
| Change Orders, Needs Review | `PHB_PLATFORM_CO_REVIEW_APP_*` and `CO_REVIEW_SHAREPOINT_FOLDER` | The tab says it is not connected |
| BAS Analyze | `BAS_ASK_DATABASE_URL`: run `npm run bas:analyze:role` and paste what it prints. Needs `ANTHROPIC_API_KEY` beside it. `runbook.md` → *Analyze says it is not configured* | The tab says it is not configured |
| BAS report email | `BAS_MAIL_*`; `BAS_REPORTS_ALLOW_SEND` stays `false` | Every report email is recorded as not configured |
| Cost Intelligence | `CIP_SKILLS_DIR` and `CIP_PROJECTS_DIR` (your OneDrive copies), or `CIP_SHAREPOINT_SKILLS_FOLDER`, `CIP_SHAREPOINT_PROJECTS_FOLDER` and `PHB_PLATFORM_CIP_APP_*`. The worker also needs `ANTHROPIC_API_KEY` | Sync says not configured; runs stay Queued |
| Knowledge Base | Source: `KB_LOCAL_SOURCE_DIR` (your OneDrive `KB` folder), or `KB_SHAREPOINT_LIBRARY_URL` and `PHB_PLATFORM_KB_APP_*`. Search: `KB_EMBEDDING_ENDPOINT`, `KB_EMBEDDING_DEPLOYMENT`, `KB_EMBEDDING_API_KEY`. Answers: `KB_ANTHROPIC_API_KEY` | Nothing to index; search by words only; no answers |
| Freeze Protection | `FP_ANTHROPIC_API_KEY` | The schedule import is off; add equipment by hand |

There is one model key **per module**, and none falls back to another. That
is deliberate (`WHY-ITS-BUILT-THIS-WAY.md` § 68).

---

## 5 · Install, create the tables, load the reference data

```bash
npm ci                         # 4 minutes. Also generates the Prisma client
npx prisma migrate deploy      # 12 seconds. Creates every table in phb_platform
npm run db:test:setup          # 12 seconds. Creates and migrates phb_platform_test
npm run seed                   # 5 seconds. Modules, positions, departments, your admin row
npm run seed:dev               # 3 seconds. 130 fake employees, so lists have volume
```

Use `npm ci`, not `npm install`: it installs exactly what `package-lock.json`
says and never rewrites it.

What you should see:

- `migrate deploy` ends with *All migrations have been successfully applied*
  (56 of them on 7 December).
- `db:test:setup` prints `[test-db] 56/56 migrations applied`.
- `seed:dev` refuses to run against any database that is not on your own
  machine. That is the guard working.

**`npx prisma migrate dev` is not in that list on purpose.** It is the command
that *authors* a migration, and it may reset the database it runs against. So
it only ever reaches `MIGRATE_DEV_DATABASE_URL`, and the CLI refuses it
otherwise. You write a migration there, then `migrate deploy` it to
`phb_platform`. `runbook.md` → *Which command touches which database, and
what to do when they disagree* has the loop, and `docs/14-adding-a-feature.md`
§ 2 has the rules for a migration.

If `migrate deploy` stops on `extension "vector"`, your PostgreSQL has no
pgvector: go back to step 2.

---

## 6 · Run it

```bash
npm run dev
```

Ready in about four seconds. Then check, in a browser or with `curl`:

| Address | You should get |
|---|---|
| `http://localhost:3000/api/health` | `{"status":"ok"}` |
| `http://localhost:3000/signin` | The sign-in page |
| `http://localhost:3000/` | A redirect to `/signin` |
| `http://localhost:3000/api/me` | `401` with a JSON body. An API route never answers with a sign-in page |

All four were checked on 7 December with placeholder Microsoft ids.

**With the sign-in secret in place** (*not re-run on 7 December; this is how
it has worked for every developer since August*): press *Sign in with
Microsoft*, use your company account, fill in the short profile form. You land
on Home as an administrator, because your address is in
`BOOTSTRAP_ADMIN_EMAIL`. An administrator has no module access by default, on
purpose: go to **Admin**, find yourself, and switch on the modules you want to
see.

If sign-in fails, the message on screen is rarely the cause. Search
`runbook.md` for the exact words: *Nobody can sign in*, *SSO is
misconfigured*, and *Sign-in lands on `{"message":"Not found"}`* cover almost
all of it.

Two modules do their work in a background worker. Run one in a second terminal
only when you need it:

| Command | Does |
|---|---|
| `npm run cip:worker` | Cost Intelligence runs. Without it a new run stays Queued |
| `npm run kb:worker` | Knowledge Base **Index now** and **Check now**. `npm run kb:source:check -- "<folder URL>"` checks the SharePoint source first |

---

## 7 · Check your setup the way CI does

```bash
npm run typecheck
npm run lint
npm test
```

`npm test` is the whole suite, against the real `phb_platform_test` database.
On 7 December: **210 files, 4,116 tests, 14 minutes 51 seconds** on a laptop.
The files run one after another, never in parallel, because they share that
database.

What a first run can show that is not a bug in your change:

| You see | Cause | Fix |
|---|---|---|
| Four failures: `psql: error: invalid URI query parameter: "schema"` | `?schema=public` on `TEST_DATABASE_URL` | Remove it (step 4) |
| `tests/bas-reports-pdf.test.ts`: *Executable doesn't exist* | Playwright's Chromium is not installed | `npx playwright install chromium` |
| The run stops before any test: *TEST_DATABASE_URL is not set. The suite truncates every table and refuses to run without a database of its own* | The variable is missing or blank | Step 4 |
| A test of yours passes alone and fails in the full run | It left rows behind, or depends on rows another file left | `docs/14-adding-a-feature.md` § 8 |
| Every database test fails after you pull | A new migration arrived | `npm run db:test:setup` again |

One file while you work: `npx vitest run tests/<file>`.

**Do not run `npm test` and `npm run build` at the same time.** Two test files
start Next.js themselves and write into the same `.next` folder a build uses.

### Building

```bash
AUTH_MICROSOFT_ENTRA_ID_SECRET= GRAPH_CLIENT_SECRET= npm run build
```

A production build refuses to run with a client secret present, because
production must never hold one. Your `.env.local` has them, so blank both for
the one command. In PowerShell, set `$env:AUTH_MICROSOFT_ENTRA_ID_SECRET = ''`
and `$env:GRAPH_CLIENT_SECRET = ''` first. `runbook.md` → *`npm run build`
fails locally with `SsoConfigurationError`* is the entry for this.

Run a build before you push anything that changes imports between `lib/`,
`app/` and a `'use client'` file. Two kinds of mistake pass typecheck, lint and
every test, and fail only in the build (`docs/14-adding-a-feature.md` § 5).

---

## Things that will bite you if nobody tells you

**Your local app talks to the real change-order mailbox.** There is no test
mailbox. Two guards protect it: `PHB_ALLOW_SEND` must be `true` for anything
to send, and outside production the app will only change messages whose
subject starts with `ZZTEST`. Leave both alone. To test something in the
mailbox, make a draft in Outlook with a `ZZTEST` subject.

**Never write `Bid Tracker.xlsx` from code**, and never write a file with one
of these four names anywhere: `scrub_result.json`, `vendor_drafts.json`,
`transfer_ready.json`, `classification_result.json`. They are live triggers
for the Power Automate flows that run the change-order process every day.

**The SharePoint path is misspelled**: `CO Managment Process`, one *a*. Eleven
flows depend on the exact string. Do not fix it.

**Nothing sends change-order email automatically, ever.** Every message from
`changeorder@phb1899.com` is a draft that a person reads and sends. Do not
build bulk send, send-all, multi-select send, or anything that sends more than
one message per click. (The one automatic sender in the platform is the BAS
report email, from a different mailbox; prohibition 1 in `CLAUDE.md` → *Hard
prohibitions* draws the line.)

**The database schema is shared.** Your tables live in the same
`prisma/schema.prisma` and the same migration history as everything else, so a
broken migration stops the whole platform's deploy. Prefix your tables:
`bas_`, `fp_`, `kb_`, `cip_`.

**`migrate dev` has its own database, and the CLI enforces it.** On the
machine that ran the BAS collector, `phb_platform` held two and a half years
of building readings that existed nowhere else, and `migrate dev` once offered
to reset it. So `migrate dev`, `migrate reset` and `db push` only reach
`MIGRATE_DEV_DATABASE_URL`, and refuse to run if that is unset or points at
anything holding `bas_readings`. Do not work around the refusal; read what it
says.

**`npm ci` fails on Windows while `npm run dev` is running.** The dev server
holds Next's compiler binary open and npm cannot replace it. Stop the server,
install, start it again.

**A merge to `main` deploys to production**, a few minutes later, without
waiting for anything. See the next section.

---

## How we work in the repository

**One branch per change. Nothing goes straight to `main`.** Branch from an
up-to-date `main`, commit, push, open a pull request, and delete the branch
once it merges.

```bash
git checkout main && git pull
git checkout -b fix/short-name-of-the-change
# ...work, commit...
git push -u origin fix/short-name-of-the-change
gh pr create --base main
```

Name the branch for what the change is:

| Prefix | For |
|---|---|
| `feat/` | new functionality |
| `fix/` | bug fixes |
| `refactor/` | restructuring without changing behaviour |
| `chore/` | tooling, dependencies, config, documentation |
| `release/` | release preparation |

Documentation goes under `chore/`. There is no `docs/` prefix.

**What checks your change, and when:**

- **CI** (`.github/workflows/ci.yml`) runs on every pull request and on every
  push to `main`: typecheck, lint, the whole suite, the image builds, the
  infrastructure template. It does **not** run on a branch that has no pull
  request, so open the pull request to get the checks.
- **Deploy** (`.github/workflows/deploy.yml`) runs on every push to `main`. It
  **does not wait for CI**. The green tick on the pull request, before the
  merge, is the only automatic check standing between a change and
  production.

**Who merges:** the platform owner. `main` is protected by a repository
ruleset: pull request required, no force-push, no deletion. If a direct push
to `main` ever prints `remote: - Changes must be made through a pull request.`
and then succeeds, that is not a warning; it is the protection being bypassed
by an account allowed to. Say so, do not carry on. `CLAUDE.md` → *Working
rules* has the whole of it.

---

## Where to go next

| You want to | Read |
|---|---|
| See how the pieces fit | `ARCHITECTURE.md` |
| Know the rules that are not negotiable | `CLAUDE.md` → *Hard prohibitions*, *Development safety* |
| Add a route, a table or a screen | `docs/14-adding-a-feature.md` |
| Add a module | `PLATFORM-CONTEXT.md`, then `docs/10-adding-a-module.md` |
| Know why something odd is that way | `WHY-ITS-BUILT-THIS-WAY.md` |
| Fix something that is broken | `runbook.md`. It is organised by symptom: search it for the words on your screen |

If it is not in any of those, ask. `HANDOVER.md` § 9 says who.
