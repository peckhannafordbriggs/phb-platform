-- AlterTable
ALTER TABLE "ws_analyses" ADD COLUMN     "compare_prompt_version" INTEGER,
ADD COLUMN     "compare_usage" JSONB,
ADD COLUMN     "overall_result" TEXT;

-- AlterTable
ALTER TABLE "ws_requirements" ADD COLUMN     "checker_note" TEXT,
ADD COLUMN     "citations" JSONB,
ADD COLUMN     "evidence_needed" TEXT,
ADD COLUMN     "reasoning" TEXT,
ADD COLUMN     "result" TEXT,
ADD COLUMN     "severity" TEXT;


-- ---------------------------------------------------------------------------
-- Hand-written below. The comparison (milestone 8) adds two run states and the
-- per-requirement findings. Vocabularies match lib/modules/wire-sheets/vocab.ts.
-- ---------------------------------------------------------------------------

ALTER TABLE "ws_analyses" DROP CONSTRAINT "ws_analyses_status_check";
ALTER TABLE "ws_analyses" ADD CONSTRAINT "ws_analyses_status_check"
  CHECK ("status" IN ('extracting', 'extracted', 'comparing', 'done', 'failed'));

-- Finished means resting: extracted, done or failed.
ALTER TABLE "ws_analyses" DROP CONSTRAINT "ws_analyses_finished_check";
ALTER TABLE "ws_analyses" ADD CONSTRAINT "ws_analyses_finished_check"
  CHECK (("status" IN ('extracting', 'comparing')) = ("finished_at" IS NULL));

-- The overall result exists exactly when the comparison finished, and is
-- computed by code (lib/modules/wire-sheets/compare.ts, overallResult).
ALTER TABLE "ws_analyses" ADD CONSTRAINT "ws_analyses_overall_result_check"
  CHECK (("status" = 'done') = ("overall_result" IS NOT NULL)
         AND ("overall_result" IS NULL OR "overall_result" IN ('pass', 'fail', 'incomplete')));

ALTER TABLE "ws_requirements" ADD CONSTRAINT "ws_requirements_result_check"
  CHECK ("result" IS NULL OR "result" IN ('supported', 'potential_mismatch', 'insufficient_evidence', 'conflicting', 'not_applicable'));
ALTER TABLE "ws_requirements" ADD CONSTRAINT "ws_requirements_severity_check"
  CHECK ("severity" IS NULL OR "severity" IN ('high', 'medium', 'low'));
-- A finding has its reasoning; one not yet compared has neither.
ALTER TABLE "ws_requirements" ADD CONSTRAINT "ws_requirements_finding_check"
  CHECK (("result" IS NULL) = ("reasoning" IS NULL));
-- Severity is for what needs attention: a mismatch or missing evidence.
ALTER TABLE "ws_requirements" ADD CONSTRAINT "ws_requirements_severity_scope_check"
  CHECK ("severity" IS NULL OR "result" IN ('potential_mismatch', 'insufficient_evidence'));
