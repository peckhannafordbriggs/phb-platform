-- The daily SharePoint change check (2026-11-30). Once a day the Knowledge
-- Base worker lists the library - no file is read - and compares it with what
-- the index holds: files added, changed (a new version, or moved) and removed
-- since the last index. The latest check lights the marker beside "Admin" in
-- the module header until a sync runs after it. lib/modules/knowledge-base/changes.ts.

CREATE TABLE "kb_source_checks" (
    "id" UUID NOT NULL,
    "trigger" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMPTZ(3),
    "finished_at" TIMESTAMPTZ(3),
    "files_seen" INTEGER NOT NULL DEFAULT 0,
    "files_added" INTEGER NOT NULL DEFAULT 0,
    "files_changed" INTEGER NOT NULL DEFAULT 0,
    "files_removed" INTEGER NOT NULL DEFAULT 0,
    "changes" JSONB NOT NULL DEFAULT '[]',
    "error" TEXT,

    CONSTRAINT "kb_source_checks_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "kb_source_checks_trigger_check" CHECK ("trigger" IN ('manual', 'scheduled')),
    CONSTRAINT "kb_source_checks_status_check" CHECK ("status" IN ('queued', 'running', 'ok', 'partial', 'failed'))
);

CREATE INDEX "kb_source_checks_created_at_idx" ON "kb_source_checks"("created_at" DESC);

-- One check queued or running at a time, the kb_sync_runs_one_active_key shape.
CREATE UNIQUE INDEX "kb_source_checks_one_active_key"
    ON "kb_source_checks" ((true))
    WHERE "status" IN ('queued', 'running');

-- When today's check day began: the most recent 06:00 in New York, as an
-- instant. 06:00 is before anyone opens the module and after any overnight
-- filing; New York because that is the office's day (DST included).
CREATE FUNCTION kb_source_check_day_start() RETURNS timestamptz
    LANGUAGE sql STABLE
AS $$
    SELECT (date_trunc('day', (now() AT TIME ZONE 'America/New_York') - interval '6 hours')
            + interval '6 hours') AT TIME ZONE 'America/New_York'
$$;

-- Whether today's check is due: 1 when no check has been created since
-- kb_source_check_day_start(), else 0. Defined once, here, because two
-- readers need the same answer: the worker job's scaler (infra/main.bicep),
-- which starts an execution when it is 1, and the worker (changes.ts), which
-- then runs the check. A check row is written before any listing, so a due
-- check is no longer due the moment it starts, whatever happens next.
CREATE FUNCTION kb_source_check_due() RETURNS integer
    LANGUAGE sql STABLE
AS $$
    SELECT CASE WHEN EXISTS (
        SELECT 1 FROM kb_source_checks WHERE created_at >= kb_source_check_day_start()
    ) THEN 0 ELSE 1 END
$$;

COMMENT ON TABLE "kb_source_checks" IS
  'Daily look at the SharePoint library for files added, changed or removed since the index last saw them. Lists only; reads no file. The Admin marker reads the latest finished one until a sync starts after it.';
COMMENT ON COLUMN "kb_source_checks"."changes" IS
  'The first 200 changes, [{ "kind": "added"|"changed"|"removed", "project": <folder>, "path": <path in project> }], sorted by project then path. The counts are the full totals.';
