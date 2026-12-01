import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db";
import { writeAuditEvents, type AuditEventInput } from "@/lib/audit";
import { logger, logUnexpected } from "@/lib/logger";
import { CHANGE_ORDERS_MODULE_KEY } from "@/lib/modules/change-orders/constants";
import type { DerivedDraftMode } from "@/lib/modules/change-orders/mail/types";
import {
  ACTION_REASON,
  daysLeftInTrash,
  isTrashExpired,
  marksRepliedOnSend,
  replyLinkCutoff,
  trashCutoff,
  trashExpiresAt,
  type LifecycleAction,
  type NoteLifecycle,
  type ReplySettlement,
  type SetAsideReason,
} from "./rules";

export type { ReplySettlement } from "./rules";

/**
 * The Needs Review lifecycle's database half (2026-12-01).
 *
 * Two tables and nothing else: `co_review_note_states` (what a person decided
 * about a note) and `co_review_reply_drafts` (which reply drafts were started
 * from a note). Neither holds a word of the note or the email - an id, a
 * reason, who and when. This file never imports Graph and never names the
 * review folder: SharePoint is not written by any route, and the lifecycle
 * cannot reach it to try (tests/co-review-read-only.test.ts holds both).
 *
 * THE PURGE IS ENFORCED HERE, ON THE SERVER, TWICE. `purgeExpired` turns every
 * entry past its fifteen days into an id-only row at the start of every
 * Needs Review request - the tab polls every 20 seconds while it is open - and
 * every read applies the same cut-off itself, so an entry the purge has not
 * reached yet is still never listed and never restorable. Neither half
 * depends on the browser.
 */

type Db = Prisma.TransactionClient | typeof prisma;

const TRANSACTION = { timeout: 30_000, maxWait: 10_000 } as const;

/** What `readNoteStates` hands the listing, per note id. */
export interface StoredNoteState {
  noteId: string;
  lifecycle: NoteLifecycle;
}

/**
 * Purges every Trash entry past its fifteen days, and every reply-draft link
 * past its thirty.
 *
 * A purged entry keeps its id and nothing else: who, when and why are
 * cleared, `purged_at` is set, and nothing can restore it. The id stays so a
 * note that still sits in the folder does not come back into the main list -
 * the platform never deletes the note itself, so without it every note a
 * person had finished with would reappear on day sixteen.
 */
export async function purgeExpired(
  db: Db = prisma,
  now: Date = new Date(),
): Promise<{ purged: number; linksDropped: number }> {
  const purged = await db.coReviewNoteState.updateMany({
    where: { purgedAt: null, setAsideAt: { lte: trashCutoff(now) } },
    data: { reason: null, setAsideAt: null, setAsideById: null, purgedAt: now },
  });

  const links = await db.coReviewReplyDraft.deleteMany({
    where: { createdAt: { lte: replyLinkCutoff(now) } },
  });

  if (purged.count > 0 || links.count > 0) {
    logger.info("review.trash_purged", {
      moduleKey: CHANGE_ORDERS_MODULE_KEY,
      count: purged.count,
      reason: `trash_entries=${purged.count} reply_links=${links.count}`,
    });
  }

  return { purged: purged.count, linksDropped: links.count };
}

function displayName(person: { firstName: string | null; lastName: string | null } | null): string | null {
  if (person === null) return null;
  const name = [person.firstName, person.lastName].filter((part) => part !== null && part.length > 0).join(" ");
  return name.length > 0 ? name : null;
}

/**
 * The lifecycle of each of the given notes, from the table, as of `now`.
 *
 * Bounded by the ids the caller passes - the notes in the folder right now -
 * so the query never grows with the number of notes ever purged. A note with
 * no row is `active`. A row past its time is `purged` here even if
 * `purgeExpired` has not reached it.
 */
export async function readNoteStates(
  noteIds: readonly string[],
  now: Date = new Date(),
  db: Db = prisma,
): Promise<Map<string, NoteLifecycle>> {
  const result = new Map<string, NoteLifecycle>();
  for (const id of noteIds) result.set(id, { status: "active" });
  if (noteIds.length === 0) return result;

  const rows = await db.coReviewNoteState.findMany({
    where: { noteId: { in: [...noteIds] } },
    select: {
      noteId: true,
      reason: true,
      setAsideAt: true,
      purgedAt: true,
      setAsideBy: { select: { firstName: true, lastName: true } },
    },
  });

  for (const row of rows) {
    result.set(row.noteId, lifecycleOf(row, now));
  }

  return result;
}

function lifecycleOf(
  row: {
    reason: string | null;
    setAsideAt: Date | null;
    purgedAt: Date | null;
    setAsideBy: { firstName: string | null; lastName: string | null } | null;
  },
  now: Date,
): NoteLifecycle {
  if (row.purgedAt !== null || row.setAsideAt === null || row.reason === null) {
    return { status: "purged" };
  }
  if (isTrashExpired(row.setAsideAt, now)) return { status: "purged" };

  return {
    status: "trash",
    reason: row.reason as SetAsideReason,
    setAsideAt: row.setAsideAt.toISOString(),
    expiresAt: trashExpiresAt(row.setAsideAt).toISOString(),
    daysLeft: daysLeftInTrash(row.setAsideAt, now),
    setAsideBy: displayName(row.setAsideBy),
  };
}

/**
 * How many Trash entries are for notes no longer in the folder - moved to
 * `_archive/` in SharePoint, most likely. They are not listed (there is no
 * name to list them by without reading SharePoint for something that is not
 * there), and the Trash view says how many there are so the number is not a
 * mystery. They purge on the same fifteen days.
 */
export async function countTrashOutsideFolder(
  folderNoteIds: readonly string[],
  now: Date = new Date(),
  db: Db = prisma,
): Promise<number> {
  return db.coReviewNoteState.count({
    where: {
      purgedAt: null,
      setAsideAt: { gt: trashCutoff(now) },
      noteId: { notIn: [...folderNoteIds] },
    },
  });
}

/** The note ids a request names, with the automation's item id for each. */
export interface NoteRef {
  noteId: string;
  /** The automation's item id from the file name - how a person finds the note in SharePoint. */
  itemId: string;
}

export interface LifecycleOutcome {
  /** Notes this request changed. */
  changed: string[];
  /** Notes it left alone, because they were already where it would put them. */
  unchanged: string[];
}

/**
 * Trash, Done or Restore, for one note or a selection, in ONE transaction
 * with one audit row per note it changed.
 *
 * Trash and Done put a note in Trash only if it is in the main list: a note
 * already in Trash keeps its reason and its clock (restore it first to
 * relabel it), and a purged one stays purged. Restore takes a note out of
 * Trash only while its fifteen days are not up.
 *
 * Every write is conditional in SQL, row by row, so two people acting on the
 * same note at once produce one change and one audit row, not two.
 */
export async function applyLifecycleAction(
  input: {
    action: LifecycleAction;
    notes: readonly NoteRef[];
    actorId: string;
    now?: Date;
  },
  db: typeof prisma = prisma,
): Promise<LifecycleOutcome> {
  const now = input.now ?? new Date();
  const changed: string[] = [];
  const unchanged: string[] = [];
  const viaBulk = input.notes.length > 1;

  await db.$transaction(async (tx) => {
    await purgeExpired(tx, now);
    const audit: AuditEventInput[] = [];

    for (const note of input.notes) {
      if (input.action === "restore") {
        const deleted = await tx.coReviewNoteState.deleteMany({
          where: {
            noteId: note.noteId,
            purgedAt: null,
            setAsideAt: { gt: trashCutoff(now) },
          },
        });
        if (deleted.count === 0) {
          unchanged.push(note.noteId);
          continue;
        }
        changed.push(note.noteId);
        audit.push({
          action: "review.note_restored",
          actorEmployeeId: input.actorId,
          moduleKey: CHANGE_ORDERS_MODULE_KEY,
          metadata: {
            noteId: note.noteId,
            itemId: note.itemId,
            viaBulk,
            selectionSize: input.notes.length,
          },
        });
        continue;
      }

      const reason = ACTION_REASON[input.action];
      const created = await tx.coReviewNoteState.createManyAndReturn({
        data: [{ noteId: note.noteId, reason, setAsideAt: now, setAsideById: input.actorId }],
        skipDuplicates: true,
        select: { noteId: true },
      });
      if (created.length === 0) {
        unchanged.push(note.noteId);
        continue;
      }
      changed.push(note.noteId);
      audit.push({
        action: "review.note_set_aside",
        actorEmployeeId: input.actorId,
        moduleKey: CHANGE_ORDERS_MODULE_KEY,
        metadata: {
          noteId: note.noteId,
          itemId: note.itemId,
          reason,
          viaBulk,
          selectionSize: input.notes.length,
        },
      });
    }

    await writeAuditEvents(tx, audit);
  }, TRANSACTION);

  return { changed, unchanged };
}

/**
 * Remembers that a reply draft was started from a note, so the send can
 * settle the note. Only for the modes that count as replying (rules.ts); a
 * forward records nothing and its send leaves the note alone.
 *
 * Takes a transaction so the respond route writes it with the draft's audit
 * row: a link without the row that explains it, or the row without the link,
 * would each be a half-true record.
 */
export async function recordReplyDraft(
  db: Db,
  input: { draftMessageId: string; noteId: string; mode: DerivedDraftMode; actorId: string },
): Promise<boolean> {
  if (!marksRepliedOnSend(input.mode)) return false;

  await db.coReviewReplyDraft.upsert({
    where: { draftMessageId: input.draftMessageId },
    create: {
      draftMessageId: input.draftMessageId,
      noteId: input.noteId,
      mode: input.mode,
      createdById: input.actorId,
    },
    update: { noteId: input.noteId, mode: input.mode },
  });
  return true;
}

/**
 * After a draft has been SENT: if it was started from a note, that note
 * moves to Trash as `replied`.
 *
 * Called by the send route after the send succeeded and after its audit row,
 * never before - the email goes regardless, and this only changes the note's
 * state. A note in the main list moves to Trash; a note already in Trash
 * (trashed or done before the reply went) is relabelled `replied` with a
 * fresh fifteen days; a purged one stays purged. The link is consumed.
 *
 * Returns null for a draft no note started, which is every draft composed in
 * the Mailbox tab.
 */
export async function settleSentReplyDraft(
  input: { draftMessageId: string; actorId: string; now?: Date },
  db: typeof prisma = prisma,
): Promise<ReplySettlement | null> {
  const now = input.now ?? new Date();

  return db.$transaction(async (tx) => {
    const link = await tx.coReviewReplyDraft.findUnique({
      where: { draftMessageId: input.draftMessageId },
      select: { noteId: true, mode: true },
    });
    if (link === null) return null;

    await tx.coReviewReplyDraft.delete({ where: { draftMessageId: input.draftMessageId } });
    await purgeExpired(tx, now);

    const existing = await tx.coReviewNoteState.findUnique({
      where: { noteId: link.noteId },
      select: { purgedAt: true },
    });
    if (existing !== null && existing.purgedAt !== null) {
      return { status: "already_purged", noteId: link.noteId } as const;
    }

    await tx.coReviewNoteState.upsert({
      where: { noteId: link.noteId },
      create: { noteId: link.noteId, reason: "replied", setAsideAt: now, setAsideById: input.actorId },
      update: { reason: "replied", setAsideAt: now, setAsideById: input.actorId },
    });

    await writeAuditEvents(tx, [
      {
        action: "review.note_set_aside",
        actorEmployeeId: input.actorId,
        moduleKey: CHANGE_ORDERS_MODULE_KEY,
        metadata: {
          noteId: link.noteId,
          reason: "replied",
          mode: link.mode,
          draftMessageId: input.draftMessageId,
          viaBulk: false,
          selectionSize: 1,
        },
      },
    ]);

    return { status: "replied", noteId: link.noteId } as const;
  }, TRANSACTION);
}

/**
 * The send route's call: `settleSentReplyDraft`, but it never throws.
 *
 * By the time this runs the message has gone and cannot be unsent, so a
 * failure here must not turn the send's answer into an error - the person
 * would read "failed" and send it again. The failure is logged at error level
 * with the draft id, and the answer says the note did not move so the screen
 * can say so.
 */
export async function settleSentReplyDraftSafely(
  draftMessageId: string,
  actorId: string,
  route: string,
): Promise<ReplySettlement | null> {
  try {
    return await settleSentReplyDraft({ draftMessageId, actorId });
  } catch (error) {
    logUnexpected("review.reply_settle_failed", error, {
      route,
      employeeId: actorId,
      moduleKey: CHANGE_ORDERS_MODULE_KEY,
      outcome: "sent_note_not_moved",
      reason: `draftMessageId=${draftMessageId}`,
    });
    return { status: "failed", noteId: null };
  }
}
