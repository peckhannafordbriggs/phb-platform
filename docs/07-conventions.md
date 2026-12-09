# Conventions

## API

Consistent response and error shapes across all routes.

```
success:  { data: <T> }
error:    { error: { code: string, message: string } }
```

Status codes: `401` unauthenticated, `403` authenticated but forbidden action, `404`
missing module grant or missing resource, `422` validation, `500` unexpected.

The frontend asks for domain concepts ("the change-order inbox"), never Microsoft
internals. All integration complexity stays in the backend.

Validate every input at the boundary with a schema (Zod). Never trust a client-supplied
employee ID, role, or permission.

## Errors

External integrations fail. Handle Graph errors, expired credentials, permission
failures, rate limiting, database failures, network failures.

- Never swallow an error silently.
- Never return a raw backend error or stack trace to the browser.
- User-facing messages are useful and non-technical; server-side diagnostics are
  detailed.

## Logging

Structured logs. Include: request ID, employee ID, route, outcome, duration.

**Never log:** message bodies, attachment content, access or refresh tokens, secrets,
API keys, recipient lists in full.

Log enough to diagnose a failure without leaking content.

## Secrets

Never commit. Never hardcode. Use environment configuration locally and Key Vault in
Azure.

Provide `.env.example` with every variable named and no real values.

**`.env.example` is the list of variables**, each with a comment saying what
reads it and where its production value comes from. It is not repeated here,
because a second list goes stale. The names themselves are constants in
`lib/env-names.ts`, so a reader, the template and a test can be held to one
spelling.

The core, which every environment has:

```
DATABASE_URL
AUTH_SECRET
AUTH_URL
AUTH_MICROSOFT_ENTRA_ID_ID
AUTH_MICROSOFT_ENTRA_ID_SECRET        # local dev only; production refuses to boot with it
AUTH_MICROSOFT_ENTRA_ID_TENANT_ID
ALLOWED_EMAIL_DOMAINS                 # comma-separated
BOOTSTRAP_ADMIN_EMAIL                 # comma-separated
PHB_ALLOW_SEND                        # the send gate, enforced in the mail service.
                                      # false in development, always. true in
                                      # production since 2026-10-14 (CLAUDE.md,
                                      # Development safety)
```

Two rules for anything beyond the core:

- **Only the core is validated at boot** (`lib/env.ts`). Every module's own
  variables are read **lazily**, the first time the feature is used, and a
  missing one makes that feature say "not configured" and nothing else. The
  platform must start and serve every other screen with no Graph credential
  and no model key.
- **A job never imports `lib/env.ts`**: it would fail on the web app's
  variables, which a job does not have. A job reads its own few through a
  small reader and takes the names from `lib/env-names.ts`.

`docs/14-adding-a-feature.md` § 7 is the procedure for adding a variable or a
secret, including the deploy-guard tests that will fail if a step is missed.

## Environments

There are two: a developer's machine and production. **There is no staging
environment** and no test mailbox; the guards in `CLAUDE.md` → *Development
safety* are what stand in for one. Local and production share no
configuration. Never hardcode URLs, database locations, tenant configuration,
credentials, or callback URLs.

## Code

Prefer: small focused functions, clear names, explicit types, reusable services,
framework conventions, comments explaining *why*.

Avoid: giant files, unnecessary abstraction layers, duplicated business logic, magic
constants, hidden side effects, hardcoded environment assumptions.

Do not introduce microservices, event buses, Kubernetes, custom auth, custom email
infrastructure, workflow engines, or plugin frameworks. If a task seems to require one,
stop and ask.

## UI

Every screen is drawn with the shared kit in `components/ui/`: buttons, cards,
pills, the switch, the segmented control, the tab bar, tables (with an
optional column template and an expanded-row panel), dropdowns, form fields,
the empty state and the callout. **For new UI the kit is the rule, not a
suggestion.**
A module does not write its own button. If the kit lacks a piece, add it to the
kit, with the two properties the rest of it has:

- **No behaviour.** A component takes values and callbacks; handlers and data
  live in the view that renders it.
- **No colour of its own.** It reads the platform tokens in `app/globals.css` and
  the module header's `--module-accent`, so the same button is red in Change
  Orders and teal in Cost Intelligence without either module telling it so. The
  three fills a button may take and the five tones a state may take are
  platform decisions recorded in the kit; a tone is a state (ok, warn, bad,
  draft, muted), never decoration.

What the kit decides is the *physical* style: the control radius, the card
surface and its shadow, the 36px button, the pill, through the `--radius-*` and
`--shadow-*` tokens. What a module decides is its palette and its own
components (a funnel, a chart, a folder tree). A module-local `ui/` directory,
where one still exists, only re-exports the kit at the path the module's views
import from; it holds no styles.

Promoted from the Cost Intelligence kit on 2026-11-10. `WHY-ITS-BUILT-THIS-WAY.md`
§ 78 has the reasoning; `tests/ui-kit.test.tsx` holds the kit to these rules.

## Definition of done

A phase is not complete because code exists. Completion is demonstrated behavior.

Every phase has explicit acceptance criteria, each one verifiable. Automated where
possible; where manual, document what was done and what was observed.

Include **negative tests**. For authorization especially, the test that matters is
that an ungranted request is rejected — not that a granted one succeeds.

## Runbook

`runbook.md`, written during each phase, not after. For every new failure mode:

- What the symptom looks like to a user
- What causes it
- How to fix it
- What expires and when, if anything

Assume the reader has never seen this codebase.

## Idempotency

Never assume a scheduled job runs exactly once. Where duplication is dangerous —
duplicate drafts, repeated flow triggers, double sends — design for it explicitly.
The platform does both now: every job claims its work with a row lock, and the BAS
report sender writes one delivery row per run and address, unique, before any send
(`ARCHITECTURE.md` § 5).
