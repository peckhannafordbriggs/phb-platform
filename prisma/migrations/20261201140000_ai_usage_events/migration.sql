-- AI usage, recorded by the platform (2026-12-01).
--
-- Several modules share one Anthropic API key, so the Anthropic Console cannot
-- say which module spent what. Every model call a module makes writes one row
-- here: which module and feature, which model, the tokens the API reported,
-- what that cost at lib/usage/pricing.ts's prices, who asked and for which
-- project. Admin -> Usage (/admin/usage, platform admins) reads it. Knowledge Base and
-- Freeze Protection write it from this change; other modules follow.
-- lib/usage/record.ts.

CREATE TABLE "ai_usage_events" (
    "id" UUID NOT NULL,
    "module_key" TEXT NOT NULL,
    "feature" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "input_tokens" INTEGER NOT NULL DEFAULT 0,
    "output_tokens" INTEGER NOT NULL DEFAULT 0,
    "cache_read_tokens" INTEGER NOT NULL DEFAULT 0,
    "cache_write_tokens" INTEGER NOT NULL DEFAULT 0,
    "cost_usd" DECIMAL(12,6),
    "employee_id" UUID,
    "project" TEXT,
    "ref" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_usage_events_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ai_usage_events_tokens_check" CHECK (
        "input_tokens" >= 0 AND "output_tokens" >= 0 AND "cache_read_tokens" >= 0 AND "cache_write_tokens" >= 0
    )
);

CREATE INDEX "ai_usage_events_module_key_created_at_idx" ON "ai_usage_events"("module_key", "created_at" DESC);
CREATE INDEX "ai_usage_events_employee_id_idx" ON "ai_usage_events"("employee_id");

ALTER TABLE "ai_usage_events" ADD CONSTRAINT "ai_usage_events_employee_id_fkey"
    FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

COMMENT ON TABLE "ai_usage_events" IS
  'One row per model call a module made: module, feature, model, tokens as the API reported them, cost at lib/usage/pricing.ts prices (NULL for a model with no price). Written by lib/usage/record.ts, read by Admin -> Usage.';
COMMENT ON COLUMN "ai_usage_events"."project" IS
  'The project the call was for, as people read it (a KB project label, an FP job number and name); NULL when none.';
