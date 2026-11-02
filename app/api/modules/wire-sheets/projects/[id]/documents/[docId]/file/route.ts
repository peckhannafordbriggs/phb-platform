import { denialResponse, requireModuleAccess } from "@/lib/authz";
import { notFound } from "@/lib/api/response";
import { WIRE_SHEETS_MODULE_KEY } from "@/lib/modules/wire-sheets/constants";
import { getDocumentFile } from "@/lib/modules/wire-sheets/documents";
import type { DocParams } from "../../../../../handle";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The original file, byte for byte. Served as an attachment with the stored
 * type and nosniff, so an uploaded file never renders as a page of the platform.
 */
export async function GET(_request: Request, { params }: DocParams) {
  const access = await requireModuleAccess(WIRE_SHEETS_MODULE_KEY);
  if (!access.ok) return denialResponse(access.denial);
  const { id, docId } = await params;
  const file = await getDocumentFile(id, docId);
  if (file === null) return notFound("Document not found.");
  const ascii = file.fileName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return new Response(Buffer.from(file.content), {
    headers: {
      "content-type": file.mimeType,
      "content-length": String(file.content.byteLength),
      "content-disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
      "x-content-type-options": "nosniff",
      "cache-control": "private, no-store",
    },
  });
}
