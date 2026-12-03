# TODO

Open work on Karthik's modules: Cost Intelligence, Knowledge Base, Freeze
Protection, Wire Sheets and Admin -> Usage. Written 3 December 2026. One line
per item; delete it when it is done. What each module is and needs:
`HANDOVER.md` § 11.

## Before Karthik leaves

- [ ] **Settle which embeddings resource the Knowledge Base uses.** Both are in the
  platform's resource group. Production points at `krachamolla-6408-resource`
  (made in Foundry, named after Karthik); `phb-platform-openai`, made for
  request KB-2, looks unused. Either point `kbEmbeddingEndpoint` at
  `phb-platform-openai` (it needs a `text-embedding-3-small` deployment and the
  managed identity's *Cognitive Services OpenAI User* role; same model, so no
  re-index) and delete the other, or keep it and delete the unused one.
- [ ] **Confirm who owns the Anthropic keys** `ANTHROPIC-API-KEY-CIP`,
  `KB-ANTHROPIC-API-KEY` and `FP-ANTHROPIC-API-KEY`. A personal key stops the
  day its owner leaves (`HANDOVER.md` § 5).
- [ ] **Land or close the open branches:** `feat/wire-sheets` and `cleanup/kb`
  (PR #152), below. Then check the old ones are already in `main` and delete
  them: `feat/phb-platform-kb`, `update/phb-platform-fp`, `feat/update-cip`,
  `feat/fp-import-form`.
- [ ] **Record when the CIP and KB app registrations' local client secrets
  expire** in `runbook.md` -> *What expires, and when*. They only affect
  developer machines; production uses the managed identity.

## Cost Intelligence

- [ ] Real search. Skill results still come from `PLACEHOLDER_SKILLS`
  (`lib/modules/cost-intelligence/placeholder-settings.ts`) and link to ids the
  catalog does not have; run results come back with it.
- [ ] A note and file attachments on a new run. The note bar and paperclip are
  mockups (`RunNotes`, `TODO(backend)`).
- [ ] Jobs page: each project with its runs, its input and output folders, and
  the decisions made on it.
- [ ] Skill catalog: show when `main` has unpublished changes, and a publish flow
  with acceptance checks.
- [ ] Daily scheduled skill and project sync. Measure project sync on the full
  BID-DOC folder first (one Graph request per folder).
- [ ] Cheaper runs: Haiku for reading, Sonnet only for reasoning; prompt and
  project-history caching; checkpoints that outlive the 5-minute cache.
- [ ] Model choice per run. Edit skills from the platform.
- [ ] The ledger: fewer raw commands, more readable lines. Logging for
  development.
- [ ] Tailor responses to a person's resume.
- [ ] The worker image's tools ("fix docker for tools" in the old list; the
  detail was not written down).
- [ ] Once PR #152 merges: remove the module's own Usage page. Admin -> Usage
  covers it.

## Knowledge Base

- [ ] OCR. Scanned PDFs and drawings are skipped as `empty_text`.
- [ ] Index change orders. They are not indexed today. Financial folders (2A,
  5A, 8) and drawings (1A, 1D) stay excluded by decision.
- [ ] Real answer rules. `ANSWER_RULES` in `answer.ts` is a first version. An
  answer takes about 18 s.
- [ ] A real question set for `npm run kb:eval` (15-20 questions with known
  answers), and tune search against it.
- [ ] An admin view of files that failed or were skipped.
- [ ] A sync whose worker died stays "running" until a worker polls again. The
  admin page should call one with no heartbeat for 10 minutes stopped.
- [ ] Production: set the repository variable `AZURE_KB_WORKER_JOB` (the
  `kbWorkerJobName` output). Without it a merge does not rebuild
  `kb-worker:<sha>` and the job keeps an old image.
- [ ] Production: confirm the template deployment that added the daily
  SharePoint check is live (the KB worker's scaler counts
  `kb_source_check_due()`).
- [ ] `kb_conversations.employee_id` cascades on delete: deleting an employee
  row deletes their KB history. Employees are disabled, not deleted, today.

## Freeze Protection

- [ ] Nothing open recorded as of 3 December 2026.

## Wire Sheets (Tridium Niagara): branch `feat/wire-sheets`, not merged

Module key `wire-sheets`, tables `ws_*`. The plan is `docs/niagara-plan.md` on
the branch. Built: projects, upload, wire sheet parser, SOO text, requirement
extraction, comparison with an overall result. Analyze uses BAS's
`ANTHROPIC_API_KEY`, by decision.

- [ ] Merge `main` into it (12 commits behind on 3 December) and run the full
  suite.
- [ ] Its four migrations are dated 30 October and 2 November, before migrations
  already on `main`. Rename them to after `main`'s newest so the history reads in
  order. A local database that already applied them needs the old rows removed
  from `_prisma_migrations`.
- [ ] Engineer review: accept, reject or amend each finding, each one an audit
  row (plan step 9 and rule 6). Not built.
- [ ] Pilot on EF-1 and EF-2 with seeded errors, and record the result (plan
  step 10).
- [ ] Decide the plan's open items: project view layout, who sees projects, the
  accent colour.
- [ ] Update `docs/niagara-plan.md` to the code's names: it says `niagara` and
  `nia_*`, the code uses `wire-sheets` and `ws_*`.

## Admin -> Usage: PR #152, not merged

- [ ] Add `app/(platform)/admin/usage/loading.tsx` to the list in
  `tests/activity.test.ts`. CI fails without it.
- [ ] The PR also makes CI run on pushes to `main` only (pull requests still
  run). If that stays, update `DEVELOPER-SETUP.md` -> *How we're working in the
  repo*, which says every push on every branch.
- [ ] Sonnet cache reads are $0.10 per million tokens in `lib/usage/pricing.ts`
  and $0.20 in `lib/modules/bas/reports/engine/pricing.ts`. Check the price and
  make them match.
- [ ] Not recorded yet: the Knowledge Base's query embeddings, and the
  change-order classifier (it runs in `phb-co-engine`).
