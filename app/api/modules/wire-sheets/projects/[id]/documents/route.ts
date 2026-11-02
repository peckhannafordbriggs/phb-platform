import { denialResponse, requireModuleAccess } from "@/lib/authz";
import { fail, ok, serverError, validationFailed } from "@/lib/api/response";
import { logUnexpected } from "@/lib/logger";
import { MAX_UPLOAD_BYTES, WIRE_SHEETS_MODULE_KEY } from "@/lib/modules/wire-sheets/constants";
import { listDocuments, uploadDocument } from "@/lib/modules/wire-sheets/documents";
import { WS_ERROR_STATUS } from "@/lib/modules/wire-sheets/result";
import { uploadFieldsSchema } from "@/lib/modules/wire-sheets/schemas";
import type { IdParams } from "../../../handle";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** A 25 MB upload over a slow connection, then reading it. */
export const maxDuration = 60;

const ROUTE = "/api/modules/wire-sheets/projects/[id]/documents";
const FIELDS = new Set(["file", "kind", "revision"]);

export async function GET(_request: Request, { params }: IdParams) {
  const access = await requireModuleAccess(WIRE_SHEETS_MODULE_KEY);
  if (!access.ok) return denialResponse(access.denial);
  const { id } = await params;
  return ok(await listDocuments(id));
}

/**
 * One file per request, multipart: `file`, `kind` (soo | wire_sheet) and an
 * optional `revision`. Any other field is a 422, as a strict JSON body would be.
 */
export async function POST(request: Request, { params }: IdParams) {
  const access = await requireModuleAccess(WIRE_SHEETS_MODULE_KEY);
  if (!access.ok) return denialResponse(access.denial);
  const { id } = await params;

  // Refuse an oversized body before reading it, when the client says how big it is.
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_UPLOAD_BYTES + 64 * 1024) return fail(413, "too_large", "The file is over the 25 MB limit.");

  const form = await request.formData().catch(() => null);
  if (form === null) return validationFailed("Send the file as multipart form data.");
  if ([...form.keys()].some((k) => !FIELDS.has(k)) || form.getAll("file").length !== 1) return validationFailed();
  const file = form.get("file");
  if (!(file instanceof File)) return validationFailed("Choose a file to upload.");
  const fields = uploadFieldsSchema.safeParse({
    kind: form.get("kind"),
    ...(form.has("revision") && { revision: form.get("revision") }),
  });
  if (!fields.success) return validationFailed("Say whether the file is a sequence of operations or a wire sheet.");

  try {
    const result = await uploadDocument(access.viewer.id, id, {
      ...fields.data,
      fileName: file.name,
      bytes: new Uint8Array(await file.arrayBuffer()),
    });
    if (!result.ok) return fail(WS_ERROR_STATUS[result.code], result.code, result.message);
    return ok(result.data, 201);
  } catch (error) {
    logUnexpected("ws.document_upload_failed", error, { route: ROUTE, employeeId: access.viewer.id });
    return serverError();
  }
}
