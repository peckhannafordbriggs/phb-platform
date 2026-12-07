import { z } from "zod";
import { fail } from "@/lib/api/response";
import { InvalidTitle, deleteChat, getChat, renameChat } from "@/lib/modules/bas/analyze/chats";
import { CHAT_TITLE_MAX_CHARS } from "@/lib/modules/bas/analyze/types";
import { ok, withBas } from "@/lib/modules/bas/route-helpers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ROUTE = "/api/modules/bas/analyze/chats/[chatId]";

/**
 * One saved chat. Every handler answers 404 `chat_not_found` for a chat that
 * is somebody else's, exactly as for one that was deleted or never existed:
 * a module admin guessing an id learns nothing a stranger would not.
 */
const NOT_FOUND = () => fail(404, "chat_not_found", "That chat was not found.");

/** `.strict()`: the title and nothing else. A chat's owner cannot be changed by any route. */
const RenameSchema = z.object({ title: z.string().max(CHAT_TITLE_MAX_CHARS * 4) }).strict();

/**
 * GET: the chat with every turn as it was shown. Rows read from the
 * platform's own tables; no model call and no query against the sensor data.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ chatId: string }> }) {
  return withBas(ROUTE, async (viewer) => {
    const { chatId } = await params;
    const chat = await getChat(viewer, chatId);
    return chat === null ? NOT_FOUND() : ok(chat);
  });
}

/** PATCH: rename. */
export async function PATCH(request: Request, { params }: { params: Promise<{ chatId: string }> }) {
  return withBas(
    ROUTE,
    async (viewer, input: { title: string }) => {
      const { chatId } = await params;
      try {
        const chat = await renameChat(viewer, chatId, input.title);
        return chat === null ? NOT_FOUND() : ok(chat);
      } catch (error) {
        if (error instanceof InvalidTitle) return fail(422, "validation_failed", error.message);
        throw error;
      }
    },
    async () => {
      const body = (await request.json().catch(() => null)) as unknown;
      const parsed = RenameSchema.safeParse(body);
      return parsed.success
        ? { ok: true, data: parsed.data }
        : { ok: false, message: `Send { title } - between 1 and ${CHAT_TITLE_MAX_CHARS} characters.` };
    },
  );
}

/** DELETE: the chat and every turn in it. The screen asks first; the route does not. */
export async function DELETE(_request: Request, { params }: { params: Promise<{ chatId: string }> }) {
  return withBas(ROUTE, async (viewer) => {
    const { chatId } = await params;
    return (await deleteChat(viewer, chatId)) ? ok({ deleted: true }) : NOT_FOUND();
  });
}
