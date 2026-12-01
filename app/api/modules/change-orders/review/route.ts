import { ok } from "@/lib/api/response";
import {
  notesOf,
  partitionNotes,
} from "@/lib/modules/change-orders/review-lifecycle/partition";
import {
  countTrashOutsideFolder,
  purgeExpired,
  readNoteStates,
} from "@/lib/modules/change-orders/review-lifecycle/store";
import { withReview } from "@/lib/modules/change-orders/review/route-helpers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ROUTE = "/api/modules/change-orders/review";

/**
 * Every note in `_needs_review`, read, and split by what the platform knows
 * about it: the main list grouped by subject with its count and oldest date,
 * and the Trash view with why each note left and how many days it has.
 *
 * The folder is read and never written - see the service. The split is the
 * platform's own state (review-lifecycle), and expired Trash entries are
 * purged before it is read.
 */
export async function GET() {
  return withReview(ROUTE, async (service) => {
    const listing = await service.listNotes();
    const notes = notesOf(listing.groups);
    const now = new Date();

    await purgeExpired(undefined, now);
    const ids = notes.map((note) => note.id);
    const [states, outside] = await Promise.all([
      readNoteStates(ids, now),
      countTrashOutsideFolder(ids, now),
    ]);

    return ok(partitionNotes(notes, states, outside));
  });
}
