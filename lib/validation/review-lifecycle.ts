import { z } from "zod";
import { MAX_NOTES_PER_ACTION } from "@/lib/modules/change-orders/review-lifecycle/rules";

/**
 * One Trash / Done / Restore request on Needs Review notes (2026-12-01).
 *
 * Strict, like every write schema here: an unknown key is refused rather
 * than stripped. There is no reason in the body - Trash means `trashed` and
 * Done means `done`; `replied` is never something a caller can claim, it is
 * written only by the send route after a reply has actually gone.
 */
export const reviewLifecycleSchema = z.strictObject({
  action: z.enum(["trash", "done", "restore"]),
  noteIds: z
    .array(z.string().trim().min(1).max(512))
    .min(1, "Select at least one note.")
    .max(MAX_NOTES_PER_ACTION, `At most ${MAX_NOTES_PER_ACTION} notes at once.`),
});

export type ReviewLifecycleInput = z.infer<typeof reviewLifecycleSchema>;
