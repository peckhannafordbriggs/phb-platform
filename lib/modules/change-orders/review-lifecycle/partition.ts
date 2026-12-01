import {
  groupNotes,
  summarise,
  type ReviewGroup,
  type ReviewNote,
  type ReviewSummary,
} from "@/lib/modules/change-orders/review/notes";
import type { NoteLifecycle } from "./rules";

/**
 * Splits the folder's notes by what the platform knows about them, as a pure
 * function so the rule is testable without a folder or a database.
 *
 *   active  -> the main list, grouped by subject as before, and the count
 *   trash   -> the Trash view, newest set aside first
 *   purged  -> neither. Its Trash entry ran out; the note is still in the
 *              folder because the platform never removes one.
 */

export type TrashLifecycle = Extract<NoteLifecycle, { status: "trash" }>;

export interface TrashEntry {
  note: ReviewNote;
  lifecycle: TrashLifecycle;
}

export interface PartitionedListing {
  /** The main list's count and dates: notes in the folder and not set aside. */
  summary: ReviewSummary;
  groups: ReviewGroup[];
  trash: TrashEntry[];
  /**
   * Trash entries whose note is no longer in the folder - moved to `_archive/`
   * in SharePoint, most likely. Counted, not listed.
   */
  trashOutsideFolder: number;
}

export function partitionNotes(
  notes: readonly ReviewNote[],
  states: ReadonlyMap<string, NoteLifecycle>,
  trashOutsideFolder = 0,
): PartitionedListing {
  const active: ReviewNote[] = [];
  const trash: TrashEntry[] = [];

  for (const note of notes) {
    const lifecycle = states.get(note.id) ?? { status: "active" };
    if (lifecycle.status === "active") active.push(note);
    else if (lifecycle.status === "trash") trash.push({ note, lifecycle });
  }

  trash.sort((a, b) => {
    if (a.lifecycle.setAsideAt === b.lifecycle.setAsideAt) return a.note.fileName.localeCompare(b.note.fileName);
    return b.lifecycle.setAsideAt.localeCompare(a.lifecycle.setAsideAt);
  });

  return {
    summary: summarise(active),
    groups: groupNotes(active),
    trash,
    trashOutsideFolder,
  };
}

/** Every note in a grouped listing, flat. */
export function notesOf(groups: readonly ReviewGroup[]): ReviewNote[] {
  return groups.flatMap((group) => group.notes);
}
