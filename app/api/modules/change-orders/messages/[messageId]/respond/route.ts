import { ok } from "@/lib/api/response";
import { writeAuditEvent } from "@/lib/audit";
import { prisma } from "@/lib/db";
import { withMailbox } from "@/lib/modules/change-orders/mail/route-helpers";
import { acquireDraftLock } from "@/lib/modules/change-orders/mail/draft-locks";
import { confirmNoteInFolder } from "@/lib/modules/change-orders/review/route-helpers";
import { recordReplyDraft } from "@/lib/modules/change-orders/review-lifecycle/store";
import { derivedDraftSchema } from "@/lib/validation/draft";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ROUTE = "/api/modules/change-orders/messages/[messageId]/respond";

/**
 * Reply, reply-all or forward: creates a draft in Exchange from the message in
 * the path, and returns it in the shape the Phase 6 editor already reads.
 *
 * One route for the three modes, because they are one decision - "start a
 * message from this one" - and Exchange does all the work that differs between
 * them. Three near-identical route files would be three places for the audit
 * row, the lock and the response shape to drift.
 *
 * This route creates and returns. It does not send: the draft goes into the
 * editor, a person reads it, and the send is a separate deliberate request to
 * the send route. There is no path from here to an outbound message.
 *
 * Started from a Needs Review note (2026-12-01), the request names the note.
 * The draft is exactly the one it would otherwise be - Exchange's own reply
 * to the message in the path, threaded on its conversation - and the note is
 * checked against the review folder BEFORE the draft is created, so a bad id
 * creates nothing. For a reply or reply-all the platform then remembers which
 * note the draft came from, so that when somebody sends it the send route can
 * move the note to Trash as `replied`.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ messageId: string }> },
) {
  return withMailbox(
    ROUTE,
    async (service, viewer, input) => {
      const { messageId } = await params;

      if (input.reviewNoteId !== undefined) {
        const refusal = await confirmNoteInFolder(ROUTE, input.reviewNoteId);
        if (refusal !== null) return refusal;
      }

      /**
       * Graph's own operation, per mode. Never string assembly.
       *
       * docs/03: `createReply` and friends return a real draft with the quoting,
       * the In-Reply-To and References headers, and the source conversationId.
       * Intake 6 matches replies by conversation ID, so a hand-built reply
       * breaks the automation's filing silently.
       */
      const draft =
        input.mode === "reply"
          ? await service.createReplyDraft(messageId)
          : input.mode === "replyAll"
            ? await service.createReplyAllDraft(messageId)
            : await service.createForwardDraft(messageId);

      // The person who asked for the draft is the one about to edit it, so the
      // lock is taken here rather than on the editor's first read - the same
      // reasoning as opening a draft for editing.
      const lock = await acquireDraftLock(draft.id, viewer.id);

      const reviewNoteId = input.reviewNoteId;
      const marksReplied = await prisma.$transaction(async (tx) => {
        await writeAuditEvent(tx, {
          action: "mail.draft_created",
          actorEmployeeId: viewer.id,
          targetEmployeeId: viewer.id,
          moduleKey: "change-orders",
          metadata: {
            mode: input.mode,
            draftId: draft.id,
            sourceMessageId: messageId,
            ...(reviewNoteId === undefined ? {} : { reviewNoteId }),
          },
        });

        return reviewNoteId === undefined
          ? false
          : recordReplyDraft(tx, {
              draftMessageId: draft.id,
              noteId: reviewNoteId,
              mode: input.mode,
              actorId: viewer.id,
            });
      });

      return ok({
        draft,
        lock,
        reviewNote:
          reviewNoteId === undefined
            ? null
            : { noteId: reviewNoteId, marksRepliedOnSend: marksReplied },
      });
    },
    async () => {
      const body: unknown = await request.json().catch(() => null);
      const parsed = derivedDraftSchema.safeParse(body);
      return parsed.success
        ? { ok: true, data: parsed.data }
        : { ok: false, message: parsed.error.issues[0]?.message };
    },
  );
}
