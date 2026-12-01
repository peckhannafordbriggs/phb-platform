import { fail, ok } from "@/lib/api/response";
import { applyLifecycleAction } from "@/lib/modules/change-orders/review-lifecycle/store";
import { withReview } from "@/lib/modules/change-orders/review/route-helpers";
import { reviewLifecycleSchema } from "@/lib/validation/review-lifecycle";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ROUTE = "/api/modules/change-orders/review/lifecycle";

/**
 * Trash, Done or Restore - one note or a selection (2026-12-01).
 *
 * THE ONE REVIEW ROUTE THAT WRITES, AND IT WRITES ONLY THE PLATFORM'S OWN
 * DATABASE. SharePoint is read once, to check that every selected note is
 * still in the folder and to learn the item id each audit row names; the
 * note itself is never written, moved or deleted (the review service has no
 * method that could, and tests/co-review-read-only.test.ts holds this file
 * to that). A note set aside here is still in `_needs_review`, exactly where
 * the automation left it.
 *
 * All or nothing: a selection naming a note that has left the folder is
 * refused whole, with how many, and changes nothing - the same rule as the
 * BAS bulk assign. Within a valid selection, a note already where the action
 * would put it is reported as unchanged, not as an error.
 *
 * Nothing here can send, and nothing here can say `replied`: that reason is
 * written only by the send route, after a reply has actually gone.
 */
export async function POST(request: Request) {
  return withReview(
    ROUTE,
    async (service, viewer, input) => {
      const ids = [...new Set(input.noteIds)];
      const files = await service.noteFiles();
      const byId = new Map(files.map((file) => [file.id, file]));

      const missing = ids.filter((id) => !byId.has(id));
      if (missing.length > 0) {
        return fail(
          409,
          "review_notes_left_folder",
          `${
            missing.length === 1
              ? "One of the selected notes is"
              : `${missing.length} of the selected notes are`
          } no longer in the review folder, so nothing was changed. Refresh the list and try again.`,
        );
      }

      const outcome = await applyLifecycleAction({
        action: input.action,
        notes: ids.map((id) => ({ noteId: id, itemId: byId.get(id)!.itemId })),
        actorId: viewer.id,
      });

      return ok({ action: input.action, ...outcome });
    },
    async () => {
      const body: unknown = await request.json().catch(() => null);
      const parsed = reviewLifecycleSchema.safeParse(body);
      return parsed.success
        ? { ok: true, data: parsed.data }
        : { ok: false, message: parsed.error.issues[0]?.message };
    },
  );
}
