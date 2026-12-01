import { ok } from "@/lib/api/response";
import { summarise } from "@/lib/modules/change-orders/review/notes";
import { purgeExpired, readNoteStates } from "@/lib/modules/change-orders/review-lifecycle/store";
import { withReview } from "@/lib/modules/change-orders/review/route-helpers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ROUTE = "/api/modules/change-orders/review/count";

/**
 * The number on the tab, and the date beside it. One folder listing, no note
 * read, and one query of the platform's own table: this is what the tab bar
 * polls while a Change Orders screen is open.
 *
 * The count is the main list's - notes in the folder that nobody has trashed,
 * marked done or replied to - so the tab and the list never disagree. It
 * runs the purge too, which is what keeps the fifteen days honest while
 * anybody has a Change Orders screen open.
 */
export async function GET() {
  return withReview(ROUTE, async (service) => {
    const files = await service.noteFiles();
    const now = new Date();

    await purgeExpired(undefined, now);
    const states = await readNoteStates(files.map((file) => file.id), now);

    return ok(summarise(files.filter((file) => states.get(file.id)?.status === "active")));
  });
}
