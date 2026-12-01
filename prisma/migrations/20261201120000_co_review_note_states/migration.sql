-- CreateTable
CREATE TABLE "co_review_note_states" (
    "note_id" TEXT NOT NULL,
    "reason" TEXT,
    "set_aside_at" TIMESTAMPTZ(3),
    "set_aside_by_id" UUID,
    "purged_at" TIMESTAMPTZ(3),

    CONSTRAINT "co_review_note_states_pkey" PRIMARY KEY ("note_id")
);

-- CreateTable
CREATE TABLE "co_review_reply_drafts" (
    "draft_message_id" TEXT NOT NULL,
    "note_id" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "co_review_reply_drafts_pkey" PRIMARY KEY ("draft_message_id")
);

-- CreateIndex
CREATE INDEX "co_review_note_states_set_aside_at_idx" ON "co_review_note_states"("set_aside_at");

-- CreateIndex
CREATE INDEX "co_review_reply_drafts_note_id_idx" ON "co_review_reply_drafts"("note_id");

-- CreateIndex
CREATE INDEX "co_review_reply_drafts_created_at_idx" ON "co_review_reply_drafts"("created_at");

-- AddForeignKey
ALTER TABLE "co_review_note_states" ADD CONSTRAINT "co_review_note_states_set_aside_by_id_fkey" FOREIGN KEY ("set_aside_by_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "co_review_reply_drafts" ADD CONSTRAINT "co_review_reply_drafts_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;



-- =============================================================================
-- Everything above this line is what the Prisma migration engine emits for the
-- schema.prisma change (diffed against the test database at head on
-- 2026-12-01), less the `DROP INDEX "kb_chunks_embedding_hnsw_idx"` Prisma
-- always proposes because it cannot express HNSW (CLAUDE.md; the index stays).
-- Everything below was written by hand, because Prisma cannot express it.
-- =============================================================================


-- =============================================================================
-- SECTION 1 - what this is for
--
-- The Needs Review tab gains a lifecycle for its notes: a person can trash a
-- note, mark it done, or reply to its email, and the note leaves the main list
-- for one Trash view. Fifteen days later the Trash entry is purged.
--
-- ALL of it is the platform's own state. The notes live in the SharePoint
-- folder `_needs_review`, which Power Automate owns and the platform's review
-- app can only read (Files.SelectedOperations.Selected, Read on one folder).
-- Nothing here moves, writes or deletes a note; a note set aside here is still
-- in that folder, exactly where the automation left it, until a person moves
-- it to `_archive/` in SharePoint as docs/13-needs-review.md section 9 says.
--
-- What a row holds, and deliberately nothing more: the note's drive item id,
-- a reason, who and when. Never the note's text, its subject or its file name
-- - a note is mail-derived text and CLAUDE.md's no-persistence rule covers it.
-- The Trash view reads each note's name from the folder, as the main list does.
-- =============================================================================


-- =============================================================================
-- SECTION 2 - the two shapes of a note state
--
--   In Trash   reason IN (trashed, done, replied), set_aside_at set,
--              purged_at NULL. set_aside_by_id is the person, or NULL if that
--              employee row is ever deleted (employees are disabled, not
--              deleted, so in practice it is always set).
--   Purged     reason, set_aside_at and set_aside_by_id all NULL, purged_at
--              set. Nothing about the decision is left - not who, not when,
--              not why - and nothing can restore it. What remains is the id,
--              so the note does not come back into the main list while it
--              still sits in the folder.
--
-- A restore deletes the row outright, so "no row" is the third state: in the
-- main list.
-- =============================================================================

ALTER TABLE "co_review_note_states"
  ADD CONSTRAINT "co_review_note_states_shape" CHECK (
    (
      "purged_at" IS NULL
      AND "reason" IN ('trashed', 'done', 'replied')
      AND "set_aside_at" IS NOT NULL
    )
    OR (
      "purged_at" IS NOT NULL
      AND "reason" IS NULL
      AND "set_aside_at" IS NULL
      AND "set_aside_by_id" IS NULL
    )
  );

-- The respond modes. Only reply and reply-all are recorded today
-- (MODES_THAT_MARK_REPLIED in lib/modules/change-orders/review-lifecycle);
-- `forward` is admitted so that changing that decision is a code change.
ALTER TABLE "co_review_reply_drafts"
  ADD CONSTRAINT "co_review_reply_drafts_mode" CHECK (
    "mode" IN ('reply', 'replyAll', 'forward')
  );


-- =============================================================================
-- SECTION 3 - COMMENT ON
-- =============================================================================

COMMENT ON TABLE "co_review_note_states" IS
  'Needs Review: notes a person set aside (trashed, done, replied), keyed by the SharePoint drive item id. Platform state only - the note in _needs_review is never written. No note text, subject or file name. Purged 15 days after set_aside_at to an id-only row.';
COMMENT ON COLUMN "co_review_note_states"."note_id" IS
  'The note''s SharePoint drive item id: opaque, stable across a rename or a move within the drive.';
COMMENT ON COLUMN "co_review_note_states"."reason" IS
  'Why the note left the main list: trashed, done (no action needed) or replied. NULL once purged.';
COMMENT ON COLUMN "co_review_note_states"."set_aside_at" IS
  'When it entered Trash; the 15-day purge counts from here. NULL once purged.';
COMMENT ON COLUMN "co_review_note_states"."purged_at" IS
  'When the Trash entry was purged. Set means the entry is gone for good and the note stays out of the list.';

COMMENT ON TABLE "co_review_reply_drafts" IS
  'Needs Review: a reply draft created from a note, so the send route can move the note to Trash as replied. Draft id and note id only. Consumed by the send; deleted 30 days after creation if never sent.';
COMMENT ON COLUMN "co_review_reply_drafts"."draft_message_id" IS
  'The draft''s Exchange immutable id - the id the send route is called with.';
