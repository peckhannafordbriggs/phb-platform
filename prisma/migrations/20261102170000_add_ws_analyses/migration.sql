-- CreateTable
CREATE TABLE "ws_analyses" (
    "id" BIGSERIAL NOT NULL,
    "project_id" BIGINT NOT NULL,
    "equipment" TEXT NOT NULL,
    "soo_document_id" BIGINT,
    "wire_sheet_ids" JSONB NOT NULL,
    "status" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "prompt_version" INTEGER NOT NULL,
    "usage" JSONB,
    "error" TEXT,
    "rejected" JSONB,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(3),

    CONSTRAINT "ws_analyses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ws_requirements" (
    "id" BIGSERIAL NOT NULL,
    "analysis_id" BIGINT NOT NULL,
    "ordinal" INTEGER NOT NULL,
    "category" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "paragraph_id" TEXT NOT NULL,
    "quote" TEXT NOT NULL,

    CONSTRAINT "ws_requirements_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ws_analyses_project_id_created_at_idx" ON "ws_analyses"("project_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "ws_requirements_analysis_id_ordinal_key" ON "ws_requirements"("analysis_id", "ordinal");

-- AddForeignKey
ALTER TABLE "ws_analyses" ADD CONSTRAINT "ws_analyses_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "ws_projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ws_analyses" ADD CONSTRAINT "ws_analyses_soo_document_id_fkey" FOREIGN KEY ("soo_document_id") REFERENCES "ws_documents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ws_analyses" ADD CONSTRAINT "ws_analyses_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ws_requirements" ADD CONSTRAINT "ws_requirements_analysis_id_fkey" FOREIGN KEY ("analysis_id") REFERENCES "ws_analyses"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- Hand-written below: rules Prisma's schema language cannot express. The
-- vocabularies match lib/modules/wire-sheets/vocab.ts (tests/ws-schema.test.ts
-- reads them back). Milestone 8 widens the status list when comparison lands.
-- ---------------------------------------------------------------------------

ALTER TABLE "ws_analyses" ADD CONSTRAINT "ws_analyses_equipment_not_blank" CHECK (btrim("equipment") <> '');
ALTER TABLE "ws_analyses" ADD CONSTRAINT "ws_analyses_status_check"
  CHECK ("status" IN ('extracting', 'extracted', 'failed'));
ALTER TABLE "ws_analyses" ADD CONSTRAINT "ws_analyses_wire_sheet_ids_check"
  CHECK (jsonb_typeof("wire_sheet_ids") = 'array');
-- A run that has finished says when; one still running has not.
ALTER TABLE "ws_analyses" ADD CONSTRAINT "ws_analyses_finished_check"
  CHECK (("status" = 'extracting') = ("finished_at" IS NULL));
ALTER TABLE "ws_analyses" ADD CONSTRAINT "ws_analyses_error_check"
  CHECK (("status" = 'failed') = ("error" IS NOT NULL));

ALTER TABLE "ws_requirements" ADD CONSTRAINT "ws_requirements_category_check"
  CHECK ("category" IN ('mode', 'setpoint', 'control', 'timing', 'alarm', 'interlock', 'safety', 'failure_position', 'monitoring', 'other'));
ALTER TABLE "ws_requirements" ADD CONSTRAINT "ws_requirements_text_not_blank" CHECK (btrim("text") <> '');
ALTER TABLE "ws_requirements" ADD CONSTRAINT "ws_requirements_quote_not_blank" CHECK (btrim("quote") <> '');
ALTER TABLE "ws_requirements" ADD CONSTRAINT "ws_requirements_paragraph_id_check" CHECK ("paragraph_id" ~ '^P[1-9][0-9]*$');
ALTER TABLE "ws_requirements" ADD CONSTRAINT "ws_requirements_ordinal_check" CHECK ("ordinal" >= 1);
