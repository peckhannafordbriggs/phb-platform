import type { MessageSummary } from "@/lib/modules/change-orders/mail/types";
import type {
  ReviewGroup,
  ReviewNote,
  ReviewSummary,
} from "@/lib/modules/change-orders/review/notes";
import type { TrashEntry } from "@/lib/modules/change-orders/review-lifecycle/partition";
import type {
  LifecycleAction,
  NoteLifecycle,
} from "@/lib/modules/change-orders/review-lifecycle/rules";
import { request } from "./draft-client";
import { apiGet } from "./mailbox-client";

/**
 * The browser's view of the Needs Review API. The same `{ data }` /
 * `{ error }` envelope as the mailbox, the same ApiError, so the components
 * branch on a code the platform defined and never on an HTTP status.
 *
 * Reading is all GET. The one write is `changeNoteLifecycle` - Trash, Done or
 * Restore - and it changes only the platform's own record of a note; the note
 * in SharePoint is never touched. Sending a reply goes through the mailbox's
 * own respond and send routes (draft-client.ts), like every other send.
 */

/** The code every review route answers with until the folder grant lands. */
export const REVIEW_NOT_CONFIGURED = "review_not_configured";

/**
 * Fired on `window` after a Trash / Done / Restore or a sent reply, so the
 * tab bar re-reads its count at once instead of on its next 20-second poll.
 */
export const REVIEW_CHANGED_EVENT = "phb:co-review-changed";

export function announceReviewChanged(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(REVIEW_CHANGED_EVENT));
}

export interface ReviewListingResult {
  /** The main list's count and dates. */
  summary: ReviewSummary;
  groups: ReviewGroup[];
  trash: TrashEntry[];
  /** Trash entries whose note has since left the folder: counted, not listed. */
  trashOutsideFolder: number;
}

export type MailboxMatch =
  | {
      status: "matched";
      message: MessageSummary;
      candidates: number;
      day: string;
      /** How the pairing was made; the screen says it beside the email. */
      matchedBy: "message_id_and_time" | "subject_and_time";
    }
  | { status: "none"; day: string | null }
  | { status: "unavailable" };

export interface ReviewNoteResult {
  note: ReviewNote;
  mailbox: MailboxMatch;
  lifecycle: NoteLifecycle;
}

export interface LifecycleResult {
  action: LifecycleAction;
  changed: string[];
  unchanged: string[];
}

const BASE = "/api/modules/change-orders/review";

export function fetchReviewListing(signal?: AbortSignal): Promise<ReviewListingResult> {
  return apiGet(BASE, signal);
}

export function fetchReviewCount(signal?: AbortSignal): Promise<ReviewSummary> {
  return apiGet(`${BASE}/count`, signal);
}

export function fetchReviewNote(noteId: string, signal?: AbortSignal): Promise<ReviewNoteResult> {
  return apiGet(`${BASE}/notes/${encodeURIComponent(noteId)}`, signal);
}

/** Trash, Done or Restore for one note or a selection. Platform state only. */
export function changeNoteLifecycle(
  action: LifecycleAction,
  noteIds: readonly string[],
): Promise<LifecycleResult> {
  return request(`${BASE}/lifecycle`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action, noteIds }),
  });
}
