import type { DerivedDraftMode } from "@/lib/modules/change-orders/mail/types";

/**
 * The Needs Review lifecycle, as pure rules (2026-12-01).
 *
 * A note in `_needs_review` can leave the tab's main list three ways - a
 * person trashes it, marks it done, or sends a reply from it - and every way
 * leads to the same place: one Trash view, for fifteen days, then gone. All
 * of it is the PLATFORM's state, in its own database, keyed by the note's
 * SharePoint drive item id. The note itself is never written, moved or
 * deleted: the review app can only read the folder, and the folder belongs
 * to Power Automate (docs/13-needs-review.md section 11).
 *
 * No database and no Graph here, so the browser can import the labels and the
 * day arithmetic without pulling Prisma into the client bundle.
 */

/** How long a note stays in Trash before its entry is purged. */
export const TRASH_DAYS = 15;

/**
 * How long a reply draft created from a note is remembered if it is never
 * sent. Long enough for a draft left overnight or over a holiday; short
 * enough that the table does not keep ids for drafts deleted in Outlook.
 */
export const REPLY_LINK_DAYS = 30;

/** At most this many notes in one Trash / Done / Restore request. */
export const MAX_NOTES_PER_ACTION = 200;

export const SET_ASIDE_REASONS = ["trashed", "done", "replied"] as const;
export type SetAsideReason = (typeof SET_ASIDE_REASONS)[number];

/**
 * What the Trash view says about why a note left the list, in the words the
 * owner chose (2026-12-01).
 */
export const REASON_LABELS: Record<SetAsideReason, string> = {
  trashed: "Trashed",
  done: "Done (no action needed)",
  replied: "Replied",
};

/**
 * The respond modes whose SENT draft moves the note to Trash as `replied`.
 *
 * Reply and reply-all answer the person who wrote; a forward usually hands
 * the email to a colleague, and handing it on is not handling it, so a sent
 * forward leaves the note where it is. Adding "forward" here is the whole of
 * changing that decision - the table's CHECK already admits it.
 */
export const MODES_THAT_MARK_REPLIED: readonly DerivedDraftMode[] = ["reply", "replyAll"];

export function marksRepliedOnSend(mode: DerivedDraftMode): boolean {
  return MODES_THAT_MARK_REPLIED.includes(mode);
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** The instant a Trash entry set aside at `setAsideAt` is purged. */
export function trashExpiresAt(setAsideAt: Date): Date {
  return new Date(setAsideAt.getTime() + TRASH_DAYS * DAY_MS);
}

/**
 * Whether an entry is past its fifteen days at `now`.
 *
 * Every read applies this, not only the purge: an entry the purge has not yet
 * reached is still never shown or restorable once its time is up, so the
 * rule holds whether or not the purge has run.
 */
export function isTrashExpired(setAsideAt: Date, now: Date): boolean {
  return trashExpiresAt(setAsideAt).getTime() <= now.getTime();
}

/** The cut-off: an entry set aside at or before this instant has expired. */
export function trashCutoff(now: Date): Date {
  return new Date(now.getTime() - TRASH_DAYS * DAY_MS);
}

/** The cut-off for an unsent reply-draft link. */
export function replyLinkCutoff(now: Date): Date {
  return new Date(now.getTime() - REPLY_LINK_DAYS * DAY_MS);
}

/**
 * Whole days left, rounded UP: an entry with 14 days and an hour left reads
 * "15 days left", and one with an hour left reads "1 day left" rather than
 * "0", because it is still there to restore. Zero only once it has expired.
 */
export function daysLeftInTrash(setAsideAt: Date, now: Date): number {
  const remaining = trashExpiresAt(setAsideAt).getTime() - now.getTime();
  return remaining <= 0 ? 0 : Math.ceil(remaining / DAY_MS);
}

export function describeDaysLeft(daysLeft: number): string {
  if (daysLeft <= 0) return "Purging now";
  return daysLeft === 1 ? "1 day left" : `${daysLeft} days left`;
}

/**
 * Where a note stands, as the API reports it.
 *
 * `active` is in the main list. `trash` carries what the Trash view shows.
 * `purged` is a note whose Trash entry ran out while the note still sits in
 * the folder: it is in neither list and cannot be restored.
 */
export type NoteLifecycle =
  | { status: "active" }
  | {
      status: "trash";
      reason: SetAsideReason;
      setAsideAt: string;
      expiresAt: string;
      daysLeft: number;
      /** "First Last", or null when the person is not known. */
      setAsideBy: string | null;
    }
  | { status: "purged" };

/** What the send route reports about the note behind a sent draft. */
export type ReplySettlement =
  | { status: "replied"; noteId: string }
  /** The note's Trash entry had already been purged; it stays purged. */
  | { status: "already_purged"; noteId: string }
  /** The message went; recording that the note was replied to did not. */
  | { status: "failed"; noteId: string | null };

/**
 * One sentence for a sent confirmation about the note behind the draft, or
 * null when no note started it. Said on either tab: a reply started from a
 * note and sent later from the Mailbox tab still moves the note.
 */
export function describeReplySettlement(settlement: ReplySettlement | null | undefined): string | null {
  if (settlement === null || settlement === undefined) return null;
  switch (settlement.status) {
    case "replied":
      return "The Needs Review note it answers moved to Trash, labelled Replied. Restore it from Trash within 15 days if it still needs attention.";
    case "already_purged":
      return "The Needs Review note it answers had already left Trash for good, so nothing about it changed.";
    case "failed":
      return "The Needs Review note it answers could not be moved to Trash. The message went regardless; trash the note by hand on the Needs Review tab.";
  }
}

/** What one Trash / Done / Restore request is. */
export type LifecycleAction = "trash" | "done" | "restore";

export const ACTION_REASON: Record<Exclude<LifecycleAction, "restore">, SetAsideReason> = {
  trash: "trashed",
  done: "done",
};
