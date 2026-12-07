# Freeze Protection: what is built

Module key `freeze-protection`. Built by Karthik (October and November 2026).
Written 7 December 2026 from the code, as the map a new owner needs. Failure
modes are in `runbook.md`, part *Freeze Protection*; the reasons for the two
imports are in `runbook.md` → *The equipment schedule import* and *The
verification form import*.

It is also the worked example in `docs/14-adding-a-feature.md`, because it is
the smallest complete module: pages, routes, a service, two tables, tests, one
secret, no job.

---

## What it does

A mechanical contractor has to verify, before a freeze season, that every
piece of equipment with a water, glycol or steam coil exposed to outdoor air is
protected. The module holds that verification.

1. **One project per job number.** The project carries the verification's
   date, its two signatures (completed by, reviewed by) and its transmittal.
2. **Each project holds units** from the job's mechanical equipment schedule.
   The schedule fields and every verification answer live on the unit's own
   row.
3. **Where a unit stands is one pure function**, `disposition()`
   (`lib/modules/freeze-protection/disposition.ts`). The list pills, the
   funnel, the catalog counts and the report all read it, so they cannot
   disagree.
4. **Two PDF imports fill the list**: an equipment schedule from a drawing set
   (one model call per schedule, then deterministic checks) and the fillable
   verification form (no model).
5. **History is the audit log.** Every write puts an `fp.*` row in
   `audit_events` in the same transaction. A unit's History, the *Changed
   after review* warning and the reviewer rule are all read from those rows.
6. **The report prints in the browser.** There is no server-side PDF.

The freeze season printed on the report is 1 November to 1 March
(`FREEZE_SEASON` in `constants.ts`).

---

## Who can do what

**One level: anyone with the module grant can do everything.** That was the
decision of 2026-10-22. There is no module-admin role: the module is absent
from `lib/module-settings.ts`, so the Admin screen offers no *Can change
settings* switch for it and the API answers 422 if asked.

The one rule about people is the **different-engineer rule**, enforced in
`signProject` (`projects.ts`) and again by a database constraint
(`fp_projects_reviewer_not_completer`):

| Action | Refused when | Code |
|---|---|---|
| Mark completed | Already completed | 409 `already_signed` |
| Mark reviewed | Not yet completed | 409 `not_completed` |
| Mark reviewed | The signer completed it, **or recorded any result on the project** | 409 `self_review` |

"Recorded any result" is read from the audit log (`fp.result_updated` rows by
that person), and it includes answers that arrived through a form that person
imported. Any granted employee can remove either signature; removing the
completion also removes the review. Nothing locks after review: a later change
shows as *Changed after review* on the report, and a different engineer
reviews again.

---

## Pages

Both call `requireModuleAccess("freeze-protection")` and answer 404 without
the grant. The frame is `fp-shell.tsx`, with two tabs.

| URL | File | Shows |
|---|---|---|
| `/freeze-protection` | `app/(modules)/freeze-protection/page.tsx` | With no `?project=`: the catalog of projects, a card each. With `?project=<id>`: the Equipment page: the project bar, the equipment list, and the step pane for the selected unit (`&equipment=<id>`) with its History. `?new=project`, `&new=equipment` and `&new=import` open the three forms |
| `/freeze-protection/report` | `report/page.tsx` | With no project: the catalog, linking to reports. With `?project=<id>`: the report for the project, or `&equipment=<id>` for one unit. Signoff and transmittal are edited here. *Print* and *Download* (a self-contained HTML file) |

`load.ts` reads the URL into a project, its lines and the selected unit for
both pages.

---

## API routes

Under `app/api/modules/freeze-protection/`. Every one needs the grant and
nothing more. Writes go through `handleWrite` (`handle.ts`): grant, strict
schema (422), service call, then the service's refusal mapped by
`FP_ERROR_STATUS` in `result.ts`.

| Route | Methods | Does |
|---|---|---|
| `projects` | GET, POST | List for the picker; create |
| `projects/[id]` | GET, PATCH, DELETE | The project and its equipment; edit identity, date, transmittal; delete (units go with it) |
| `projects/[id]/signoff` | POST | `{ role: "completed" \| "reviewed", signed: boolean }` |
| `equipment` | POST | Add a unit |
| `equipment/[id]` | GET, PATCH, DELETE | GET is the unit's history, newest 200 audit rows; PATCH takes any subset of fields |
| `import/split` | POST | Takes the uploaded PDF, says whether it is a form or a schedule, and cuts a drawing set into schedules. No model. Nothing is stored |
| `import/analyze` | POST | One schedule per request: the model call and the checks. Nothing is written |
| `import/commit` | POST | Saves the chosen units, 1 to 1,000, in one transaction |
| `import/form` | GET, POST | GET downloads the blank form. POST saves up to 500 form rows |

Service refusals and their statuses: `not_found` 404; `invalid` and
`wrong_project` 422; `job_number_taken`, `name_taken`, `already_signed`,
`not_completed`, `self_review` 409.

---

## Service files

`lib/modules/freeze-protection/`:

| File | Holds |
|---|---|
| `constants.ts` | The module key and name; the freeze season |
| `projects.ts` | Projects: list, get, create, update, delete; `signProject`; *changed after review* |
| `equipment.ts` | Units: list, add, update, delete; `getHistory` from the audit log |
| `catalog.ts` | The front-page cards and their counts |
| `disposition.ts` | `disposition`, `visibleSteps`, `funnel`, `toneCounts`. Pure functions, no database |
| `schemas.ts` | The strict request shapes and the row caps |
| `result.ts` | `FpResult`, the error codes and their HTTP statuses, `parseId`, text limits |
| `dates.ts` | Date-only helpers; "today" is New York's |
| `vocab.ts` | Labels and the closed value lists. A test holds them equal to the database's CHECK constraints |
| `anthropic-env.ts` | `readFreezeProtectionAnthropicEnv`: lazy, and never a fallback to another module's key |
| `import/pdf.ts` | Reads the PDF with `pdfjs-dist`; tells a form from a drawing; the size and page limits |
| `import/split.ts` | Cuts sheets into schedules by title |
| `import/analyze.ts` | The one model call, its prompt and its error mapping |
| `import/validate.ts` | `checkSchedule`: deterministic checks on what the model returned |
| `import/merge.ts`, `import/select.ts` | Merge a unit found on several schedules; decide which units an import adds |
| `import/commit.ts` | `importEquipment` |
| `import/form.ts`, `import/form-commit.ts` | The form's field contract and `parseForm`; `importForm` |
| `import/assets/fp-verification-form.pdf` | The blank form that *Template* downloads |

---

## Database

Two tables, in `prisma/schema.prisma` as `FpProject` and `FpEquipment`.

| Table | Holds | Notes |
|---|---|---|
| `fp_projects` | Job number, name, verification date, signoff, transmittal | Employee references are `SET NULL` on delete and show as *Former employee* |
| `fp_equipment` | One row per unit: schedule fields, every answer, where it came from (`source`) | `project_id` cascades on delete |

**Several rules exist only in the migration SQL**, because Prisma cannot write
them. Do not expect to find them in `schema.prisma`:

- `fp_projects_job_number_lower_key`: a job number is unique ignoring case.
- `fp_equipment_project_id_name_lower_key`: a unit name is unique within its
  project, ignoring case.
- `fp_projects_reviewer_not_completer`: the reviewer is not the completer.
- CHECK constraints on status, coil, exposure, protection, the test answers,
  and on the signoff timestamps.

`tests/fp-schema.test.ts` reads them back from the database.

Migrations, in order:

| Migration | Does |
|---|---|
| `20261022173115_register_freeze_protection` | The module's row in `modules` (`ON CONFLICT DO NOTHING`). This is how the module reached production |
| `20261022180000_add_fp_tables` | The first schema, five tables |
| `20261023150000_simplify_freeze_protection` | Drops three of them; results move onto the unit, signoff onto the project |
| `20261103120000_fp_equipment_import` | The import's columns: `exposure_suggestion`, `exposure_evidence`, `source` |

The schedule import also writes a row to `ai_usage_events` (feature
`fp.schedule_import`), which feeds Admin → Usage.

---

## Audit actions

Written today: `fp.project_created`, `fp.project_updated`,
`fp.project_deleted`, `fp.verification_updated`, `fp.verification_signed`,
`fp.verification_unsigned`, `fp.equipment_created`, `fp.equipment_updated`,
`fp.equipment_deleted`, `fp.result_updated`, `fp.schedule_imported`,
`fp.form_imported`. Each carries `projectId` and `jobNumber` in its metadata;
unit rows carry `equipmentId`; an imported unit's `fp.equipment_created`
carries `source` (`"import"` or `"form"`).

Five older actions are still in the `AuditAction` union and are no longer
written, since the simplification of 2026-10-23: `fp.building_created`,
`fp.building_updated`, `fp.building_deleted`, `fp.verification_created`,
`fp.verification_deleted`. Old rows with those actions still exist and still
need their wording, so leave them in the union.

**None of these appears on Admin → Audit**, which shows account and access
events only. Read them in the unit's History, or with SQL:

```sql
SELECT a.occurred_at, e.email, a.action, a.metadata
  FROM audit_events a
  LEFT JOIN employees e ON e.id = a.actor_employee_id
 WHERE a.action LIKE 'fp.%'
 ORDER BY a.occurred_at DESC
 LIMIT 100;
```

---

## The two imports

Both start from *New project* (with an optional PDF) or *Import* on the
Equipment page. `import/split` looks at the file and decides which it is.

### Equipment schedule (a drawing set)

| | |
|---|---|
| Limits | 40 MB, 60 pages, and the PDF must have a text layer (a scan is refused) |
| Model | `claude-sonnet-5-5`, one call per schedule, three at a time from the browser. 150-second timeout, one retry, structured output |
| Key | `FP_ANTHROPIC_API_KEY` only, passed explicitly. Missing: *Schedule import is not set up*, and nothing else in the module is affected |
| What is added | Equipment schedules only; coil is water, glycol or steam; exposure not "unlikely"; the unit's name must appear in the PDF's own text; the name is not already in the project |
| What is stored | The units. **The uploaded PDF is never kept** |

The model reads; code decides. Every unit the model returns is checked
against the PDF's text by `checkSchedule` before a person sees it, and the
person ticks which to add.

### Verification form (the fillable PDF)

Recognised by a hidden field, `fp_form` = `phb-fp-form/v1`. Twenty rows on two
pages. The import adds new unit names, **fills blanks only, never overwrites**,
and lists every answer that differs from what the platform holds for a person
to settle on the unit. A form whose job number is another project's is
refused (422 `wrong_project`).

The blank form is built by `scripts/fp-build-form.py` (Python with
`reportlab`). **Nothing runs that script**: no npm script, no CI step. A
person runs it and commits the PDF. `tests/fp-form.test.ts` holds the PDF's
field names and choices equal to `import/form.ts`, so a form changed without
the code fails the build. `runbook.md` → *The form import says some answers
differ* ends with the steps, under **Changing the form**.

---

## Infrastructure

| Piece | Where |
|---|---|
| The key | Key Vault secret `FP-ANTHROPIC-API-KEY`, set by hand. Template flag `fpAnthropicApiKeyInKeyVault` (default `false`), on the web app only |
| Jobs, storage, app registrations | None |
| Build | `next.config.ts` lists `pdfjs-dist` in `serverExternalPackages` and copies the form PDF into the standalone build with `outputFileTracingIncludes` |
| Local | `FP_ANTHROPIC_API_KEY` in `.env.local`, or leave it blank and add equipment by hand |

---

## Tests

| File | Covers |
|---|---|
| `tests/fp-routes.test.ts` | Every route: 401, 404 without the grant with nothing written, validation, the service through HTTP |
| `tests/fp-service.test.ts` | Projects, units, signoff, the different-engineer rule, history |
| `tests/fp-disposition.test.ts` | Every disposition code and tone |
| `tests/fp-schema.test.ts` | The constraints that exist only in SQL; the vocabulary against the CHECKs |
| `tests/fp-import.test.ts`, `tests/fp-import-parse.test.ts` | Split, checks, merge, selection, commit |
| `tests/fp-form.test.ts` | The form contract and the form import |
| `tests/fp-views.test.tsx` | The screens, rendered |
| `tests/fp-anthropic-key.test.ts` | The key is the module's own and is always passed explicitly |

**The model call itself is not exercised by the suite**: no test holds a key,
and the tests feed `checkSchedule` and the rest a prepared answer. A change to
the prompt or to `IMPORT_MODEL` therefore has to be tried by hand, against a
real schedule PDF, before it merges.

---

## Open work

None recorded: `TODO.md` → *Freeze Protection* reads "Nothing open."
