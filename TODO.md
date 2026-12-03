# TODO

Open work on Karthik's modules: Cost Intelligence, Knowledge Base, Freeze
Protection, Wire Sheets and Admin -> Usage. Written 3 December 2026. One line
per item; delete it when it is done. What each module is and needs:
`HANDOVER.md` § 11.

## Cost Intelligence

- [ ] Replace search with a free prompt: the user types what they want to
  create, and a small model matches it to the right workflow and skills. The
  search bar today shows `PLACEHOLDER_SKILLS`
  (`lib/modules/cost-intelligence/placeholder-settings.ts`); delete that file
  with it.
- [ ] Use the Knowledge Base as a reference in runs, through an MCP server, an
  API or A2A on the Knowledge Base.
- [ ] Cheaper runs: Haiku for reading, Sonnet only for reasoning; prompt and
  project-history caching; checkpoints that outlive the 5-minute cache.
- [ ] Model choice per run. Edit skills from the platform.
- [ ] Clean up the Claude logs in a run: fewer raw commands, readable lines.
  Logging for development.
- [ ] Once PR #152 merges: remove the module's own Usage page. Admin -> Usage
  covers it.

## Knowledge Base

- [ ] OCR. Scanned PDFs and drawings are skipped as `empty_text`.
- [ ] Index change orders. They are not indexed today. Financial folders (2A,
  5A, 8) and drawings (1A, 1D) stay excluded by decision.

## Freeze Protection

Nothing open.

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
- [ ] Create wire sheets, not only analyse them: generate a wire sheet from the
  SOO. The plan left "logic generation" out of the first version.

## Admin -> Usage: PR #152, not merged

- [ ] Add `app/(platform)/admin/usage/loading.tsx` to the list in
  `tests/activity.test.ts`. CI fails without it.
