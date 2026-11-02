import { deleteDocument, readAgain } from "@/lib/modules/wire-sheets/documents";
import { type DocParams, handleWrite } from "../../../../handle";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** Reading a large drawing set takes a few seconds. */
export const maxDuration = 60;

const ROUTE = "/api/modules/wire-sheets/projects/[id]/documents/[docId]";

/** Reads the stored file again with the current parser. No body. */
export async function POST(request: Request, { params }: DocParams) {
  const { id, docId } = await params;
  return handleWrite(request, {
    route: ROUTE,
    event: "ws.document_read_again_failed",
    schema: null,
    run: (actorId) => readAgain(actorId, id, docId),
  });
}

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
