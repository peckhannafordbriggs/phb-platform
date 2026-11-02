-- CreateTable
CREATE TABLE "ws_projects" (
    "id" BIGSERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "job_number" TEXT,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ws_projects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ws_documents" (
    "id" BIGSERIAL NOT NULL,
    "project_id" BIGINT NOT NULL,
    "kind" TEXT NOT NULL,
    "file_name" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "content" BYTEA NOT NULL,
    "revision" TEXT,
    "parse_status" TEXT NOT NULL,
    "parsed" JSONB,
    "parse_error" TEXT,
    "parser_version" INTEGER,
    "uploaded_by_id" UUID,
    "uploaded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ws_documents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ws_projects_created_at_idx" ON "ws_projects"("created_at" DESC);

-- CreateIndex
CREATE INDEX "ws_documents_project_id_idx" ON "ws_documents"("project_id");

-- CreateIndex
CREATE UNIQUE INDEX "ws_documents_project_id_sha256_key" ON "ws_documents"("project_id", "sha256");

-- AddForeignKey
ALTER TABLE "ws_projects" ADD CONSTRAINT "ws_projects_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ws_documents" ADD CONSTRAINT "ws_documents_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "ws_projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ws_documents" ADD CONSTRAINT "ws_documents_uploaded_by_id_fkey" FOREIGN KEY ("uploaded_by_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- Hand-written below: rules Prisma's schema language cannot express. Each
-- closed vocabulary matches lib/modules/wire-sheets/vocab.ts exactly
-- (tests/ws-schema.test.ts reads them back), so a value the service does not
-- know cannot be stored by any other path.
-- ---------------------------------------------------------------------------

ALTER TABLE "ws_projects" ADD CONSTRAINT "ws_projects_name_not_blank" CHECK (btrim("name") <> '');
ALTER TABLE "ws_projects" ADD CONSTRAINT "ws_projects_job_number_not_blank"
  CHECK ("job_number" IS NULL OR btrim("job_number") <> '');

ALTER TABLE "ws_documents" ADD CONSTRAINT "ws_documents_kind_check"
  CHECK ("kind" IN ('soo', 'wire_sheet'));
ALTER TABLE "ws_documents" ADD CONSTRAINT "ws_documents_mime_type_check"
  CHECK ("mime_type" IN ('application/pdf', 'image/png'));
ALTER TABLE "ws_documents" ADD CONSTRAINT "ws_documents_parse_status_check"
  CHECK ("parse_status" IN ('parsed', 'partial', 'unparsed', 'failed'));
ALTER TABLE "ws_documents" ADD CONSTRAINT "ws_documents_file_name_not_blank" CHECK (btrim("file_name") <> '');
ALTER TABLE "ws_documents" ADD CONSTRAINT "ws_documents_revision_not_blank"
  CHECK ("revision" IS NULL OR btrim("revision") <> '');

-- The size column states the content's length and nothing else. 25 MB is the
-- upload limit (lib/modules/wire-sheets/constants.ts, MAX_UPLOAD_BYTES).
ALTER TABLE "ws_documents" ADD CONSTRAINT "ws_documents_size_check"
  CHECK ("size_bytes" = octet_length("content") AND "size_bytes" BETWEEN 1 AND 26214400);
ALTER TABLE "ws_documents" ADD CONSTRAINT "ws_documents_sha256_check"
  CHECK ("sha256" ~ '^[0-9a-f]{64}$');

-- What was read is present exactly when reading did not fail.
ALTER TABLE "ws_documents" ADD CONSTRAINT "ws_documents_parsed_check"
  CHECK (("parse_status" = 'failed') = ("parsed" IS NULL));
