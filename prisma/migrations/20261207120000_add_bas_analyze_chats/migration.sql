-- CreateTable
CREATE TABLE "bas_analyze_chats" (
    "chat_id" BIGSERIAL NOT NULL,
    "employee_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "site_id" BIGINT,
    "project_id" BIGINT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_asked_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bas_analyze_chats_pkey" PRIMARY KEY ("chat_id")
);

-- CreateTable
CREATE TABLE "bas_analyze_messages" (
    "message_id" BIGSERIAL NOT NULL,
    "chat_id" BIGINT NOT NULL,
    "position" INTEGER NOT NULL,
    "question" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "answer" TEXT,
    "query_sql" TEXT,
    "shown" JSONB NOT NULL,
    "rows_shown" INTEGER,
    "rows_stored" INTEGER,
    "prior_turns_sent" INTEGER NOT NULL DEFAULT 0,
    "prior_turns_omitted" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bas_analyze_messages_pkey" PRIMARY KEY ("message_id")
);

-- CreateIndex
CREATE INDEX "bas_analyze_chats_employee_id_last_asked_at_chat_id_idx" ON "bas_analyze_chats"("employee_id", "last_asked_at" DESC, "chat_id" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "bas_analyze_messages_chat_id_position_key" ON "bas_analyze_messages"("chat_id", "position");

-- AddForeignKey
ALTER TABLE "bas_analyze_chats" ADD CONSTRAINT "bas_analyze_chats_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bas_analyze_chats" ADD CONSTRAINT "bas_analyze_chats_site_id_fkey" FOREIGN KEY ("site_id") REFERENCES "bas_sites"("site_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bas_analyze_chats" ADD CONSTRAINT "bas_analyze_chats_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "bas_projects"("project_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bas_analyze_messages" ADD CONSTRAINT "bas_analyze_messages_chat_id_fkey" FOREIGN KEY ("chat_id") REFERENCES "bas_analyze_chats"("chat_id") ON DELETE CASCADE ON UPDATE CASCADE;



-- =============================================================================
-- Everything above this line is what the Prisma migration engine emits for the
-- schema.prisma change (diffed against a database at head on 2026-12-07), less
-- the `DROP INDEX "kb_chunks_embedding_hnsw_idx"` it always adds because
-- Prisma cannot express HNSW (tests/kb-schema.test.ts). Everything below was
-- written by hand, because Prisma cannot express it.
--
--   Section 1  Why.
--   Section 2  CHECK constraints.
--   Section 3  bas_v_data_dictionary excludes both tables.
--   Section 4  COMMENT ON.
--   Section 5  A defensive REVOKE, as every platform-side bas_ table has.
-- =============================================================================


-- =============================================================================
-- SECTION 1 - why
--
-- Until 2026-12-07 an Analyze conversation lived in one browser tab
-- (sessionStorage) for one calendar day, and a follow-up carried the earlier
-- turns in the request body, sample rows included. Nothing a person asked
-- could be found again the next day, and the server took the browser's word
-- for what had been said.
--
-- These two tables are the chat, kept by the platform: bas_analyze_chats is
-- one chat and who owns it; bas_analyze_messages is one turn - the question,
-- the answer text, the query, and the result exactly as the screen showed it.
-- A chat is PRIVATE to its owner (lib/modules/bas/analyze/chats.ts names the
-- employee in every statement; there is no admin path). Reopening one reads
-- rows and costs nothing. A follow-up is given, by the server, the newest
-- earlier turns of ITS OWN chat as question, answer text and query - never
-- the rows, never another chat.
--
-- Platform data, not building data. The generated SQL of the Analyze tab runs
-- as bas_analyze, which must not be able to read what people asked or what
-- they were told: both tables are excluded from the dictionary the model is
-- given (Section 3), withheld from bas_analyze and bas_collector by name in
-- the two role scripts, and revoked here in case a hand-made grant exists.
-- =============================================================================


-- =============================================================================
-- SECTION 2 - CHECK constraints
-- =============================================================================

ALTER TABLE bas_analyze_chats
  ADD CONSTRAINT bas_analyze_chats_title_present
    CHECK (char_length(btrim(title)) BETWEEN 1 AND 120);

ALTER TABLE bas_analyze_messages
  ADD CONSTRAINT bas_analyze_messages_kind_known
    CHECK (kind IN ('answered', 'no_data', 'clarify', 'cannot_answer', 'from_prior')),
  ADD CONSTRAINT bas_analyze_messages_position_from_one
    CHECK (position >= 1),
  ADD CONSTRAINT bas_analyze_messages_question_present
    CHECK (char_length(question) BETWEEN 1 AND 1000),
  ADD CONSTRAINT bas_analyze_messages_shown_is_object
    CHECK (jsonb_typeof(shown) = 'object'),
  -- Rows kept are never more than rows shown, and the two are set together.
  ADD CONSTRAINT bas_analyze_messages_rows_kept_within_shown
    CHECK (
      (rows_shown IS NULL AND rows_stored IS NULL)
      OR (rows_shown IS NOT NULL AND rows_stored IS NOT NULL
          AND rows_stored >= 0 AND rows_stored <= rows_shown)
    ),
  ADD CONSTRAINT bas_analyze_messages_prior_turns_non_negative
    CHECK (prior_turns_sent >= 0 AND prior_turns_omitted >= 0);


-- =============================================================================
-- SECTION 3 - bas_v_data_dictionary excludes the new tables
--
-- The dictionary is the schema the Analyze planner is given. A chat is what a
-- person asked and what the model answered: not building data, private to
-- one person, and a model told about a table it is then refused writes a
-- query that fails. The same decision as the report tables and the trend
-- summaries.
-- =============================================================================

CREATE OR REPLACE VIEW bas_v_data_dictionary AS
SELECT
    c.relname AS object_name,
    CASE c.relkind WHEN 'r' THEN 'table' WHEN 'v' THEN 'view' ELSE c.relkind::text END AS object_type,
    a.attname                            AS column_name,
    format_type(a.atttypid, a.atttypmod) AS data_type,
    NOT a.attnotnull                     AS is_nullable,
    col_description(c.oid, a.attnum)     AS column_description,
    obj_description(c.oid, 'pg_class')   AS object_description
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
WHERE n.nspname = 'public'
  AND c.relname LIKE 'bas\_%'
  AND c.relname <> 'bas_station_credentials'
  AND c.relname NOT IN (
        'bas_report_definitions',
        'bas_report_questions',
        'bas_report_recipients',
        'bas_library_questions',
        'bas_personal_questions',
        'bas_report_runs',
        'bas_report_findings',
        'bas_report_settings',
        'bas_report_deliveries',
        'bas_trend_summaries',
        'bas_analyze_chats',
        'bas_analyze_messages'
      )
  AND c.relkind IN ('r','v')
ORDER BY c.relkind DESC, c.relname, a.attnum;

COMMENT ON VIEW bas_v_data_dictionary IS
  'The entire annotated BAS schema in one query. Intended to be selected and pasted into an '
  'LLM prompt as context, so the model writes SQL against documented columns rather than '
  'guessing from names. Scoped to bas_-prefixed objects: the platform''s own employee and '
  'audit tables are deliberately NOT exposed here; bas_station_credentials is excluded by '
  'name, and so are the nine report tables (bas_report_definitions, bas_report_questions, '
  'bas_report_recipients, bas_library_questions, bas_personal_questions, bas_report_runs, '
  'bas_report_findings, bas_report_settings, bas_report_deliveries), bas_trend_summaries and '
  'the two saved-chat tables (bas_analyze_chats, bas_analyze_messages) - '
  'configuration people typed, documents the platform wrote, the addresses it sent them '
  'to and what people asked the Analyze tab, not building data, and the model is refused '
  'them. Keep the COMMENT ON statements '
  'current - they are not decoration, they are the model''s only description of what the '
  'data means.';


-- =============================================================================
-- SECTION 4 - COMMENT ON
-- =============================================================================

COMMENT ON TABLE bas_analyze_chats IS
  'One saved Analyze chat (2026-12-07): its owner, its title, and the building or project '
  'its first located answer covered. PRIVATE to employee_id - the application names the '
  'owner in every statement and has no administrator path. Platform data, not building '
  'data: excluded from bas_v_data_dictionary and withheld from bas_analyze and bas_collector.';
COMMENT ON COLUMN bas_analyze_chats.title IS
  'The first words of the first question until the owner renames it. Never written by a model.';
COMMENT ON COLUMN bas_analyze_chats.site_id IS
  'The building the chat is about: set once, by the first answer whose points (as the '
  'platform resolved them) sit on exactly one building. NULL until then, and NULL when the '
  'points span buildings.';
COMMENT ON COLUMN bas_analyze_chats.project_id IS
  'The project the chat is about: set with site_id, or alone when the first located '
  'answer covered several buildings of one project.';
COMMENT ON COLUMN bas_analyze_chats.last_asked_at IS
  'When the newest question in the chat was asked. Written by the application in whole '
  'milliseconds, never by this default: the list is paged on (last_asked_at, chat_id).';

COMMENT ON TABLE bas_analyze_messages IS
  'One turn of a saved Analyze chat: the question, and what the screen showed for it. '
  'Deleted with its chat. answer and query_sql are what a later follow-up in the SAME chat '
  'is given as context; shown is the whole result as displayed, rows included, and is never '
  'sent to the model again. Platform data, not building data: excluded from '
  'bas_v_data_dictionary and withheld from bas_analyze and bas_collector.';
COMMENT ON COLUMN bas_analyze_messages.position IS
  'Order within the chat, from 1. Unique per chat.';
COMMENT ON COLUMN bas_analyze_messages.kind IS
  'What kind of result was shown: answered, no_data, clarify, cannot_answer or from_prior.';
COMMENT ON COLUMN bas_analyze_messages.answer IS
  'The answer text as shown, whatever the kind: the model''s paragraph, the platform''s '
  'no-data sentence, the clarifying question, or the reason for declining.';
COMMENT ON COLUMN bas_analyze_messages.query_sql IS
  'The query that ran, or the last one tried. A record: nothing ever executes this column.';
COMMENT ON COLUMN bas_analyze_messages.shown IS
  'The result exactly as the screen showed it, as JSON, so reopening the chat renders it '
  'with no model call and no query. Rendered as text; never executed, never read as markup.';
COMMENT ON COLUMN bas_analyze_messages.rows_shown IS
  'Rows the screen showed for this turn. NULL for a result with no table.';
COMMENT ON COLUMN bas_analyze_messages.rows_stored IS
  'Rows kept in shown. Fewer than rows_shown only when the rows were larger than the '
  'storage limit; the reopened turn then says how many were kept.';
COMMENT ON COLUMN bas_analyze_messages.prior_turns_sent IS
  'Earlier turns of this chat the planner was given for this question (question, answer '
  'text and query each; never rows).';
COMMENT ON COLUMN bas_analyze_messages.prior_turns_omitted IS
  'Earlier turns of this chat that existed and were not given, because the fixed window '
  'dropped the oldest.';


-- =============================================================================
-- SECTION 5 - a defensive REVOKE, as add_bas_report_runs did
--
-- Neither role is granted these tables by anything in either repository: the
-- role scripts grant by name. This removes a grant made by hand, and costs
-- nothing where there is none. The scripts' own lists are what keep the
-- withholding explicit (scripts/setup-bas-analyze-role.sql,
-- scripts/setup-bas-collector-role.sql).
-- =============================================================================

DO $revoke$
DECLARE
    r text;
BEGIN
    FOREACH r IN ARRAY ARRAY['bas_readonly_platform', 'bas_analyze', 'bas_collector'] LOOP
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
            EXECUTE format('REVOKE ALL ON TABLE public.bas_analyze_chats FROM %I', r);
            EXECUTE format('REVOKE ALL ON TABLE public.bas_analyze_messages FROM %I', r);
            EXECUTE format('REVOKE ALL ON SEQUENCE public.bas_analyze_chats_chat_id_seq FROM %I', r);
            EXECUTE format('REVOKE ALL ON SEQUENCE public.bas_analyze_messages_message_id_seq FROM %I', r);
        END IF;
    END LOOP;
END
$revoke$;
