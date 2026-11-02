import { deleteDocument } from "@/lib/modules/wire-sheets/documents";
import { type DocParams, handleWrite } from "../../../../handle";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ROUTE = "/api/modules/wire-sheets/projects/[id]/documents/[docId]";

/** Removes the document. History keeps its name and hash. */
export async function DELETE(request: Request, { params }: DocParams) {
  const { id, docId } = await params;
  return handleWrite(request, {
    route: ROUTE,
    event: "ws.document_delete_failed",
    schema: null,
    run: (actorId) => deleteDocument(actorId, id, docId),
  });
}
