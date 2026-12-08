-- The library change check looks inside the project folders already indexed
-- only (2026-11-30): listing every file of every folder in the library took
-- minutes and listed tens of thousands of files nobody indexes. A project
-- folder that is new at the top of the library is counted once, by name,
-- never walked. `projects` holds every project's totals, so the admin screen
-- groups the change list by project however long it is; `changes` keeps the
-- files by name up to its cap. lib/modules/knowledge-base/changes.ts.

ALTER TABLE "kb_source_checks"
    ADD COLUMN "new_projects" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "projects" JSONB NOT NULL DEFAULT '[]';

COMMENT ON COLUMN "kb_source_checks"."projects" IS
  'Every project with a change: [{ "project": <folder>, "added", "changed", "removed": <counts>, "newFolder": <true when the folder is new in the library and not indexed> }], sorted by folder.';
COMMENT ON COLUMN "kb_source_checks"."changes" IS
  'The first 1000 changed files, [{ "kind": "added"|"changed"|"removed", "project": <folder>, "path": <path in project> }], sorted by project then path. The counts and `projects` are the full totals.';
