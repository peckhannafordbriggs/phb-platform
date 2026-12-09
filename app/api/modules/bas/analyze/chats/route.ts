import { listChats } from "@/lib/modules/bas/analyze/chats";
import { ok, withBas } from "@/lib/modules/bas/route-helpers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ROUTE = "/api/modules/bas/analyze/chats";

/**
 * GET: the caller's own saved chats, newest first, a page at a time.
 *
 * There is no parameter that names a person: the list is always the
 * session's employee's, for a module admin exactly as for anyone else.
 * `before` is the cursor the previous page returned; anything else in its
 * place is read as no cursor.
 */
export async function GET(request: Request) {
  return withBas(ROUTE, async (viewer) => {
    const before = new URL(request.url).searchParams.get("before");
    return ok(await listChats(viewer, before));
  });
}
