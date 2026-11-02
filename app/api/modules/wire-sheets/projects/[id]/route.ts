import { denialResponse, requireModuleAccess } from "@/lib/authz";
import { notFound, ok } from "@/lib/api/response";
import { WIRE_SHEETS_MODULE_KEY } from "@/lib/modules/wire-sheets/constants";
import { deleteProject, getProject, updateProject } from "@/lib/modules/wire-sheets/projects";
import { updateProjectSchema } from "@/lib/modules/wire-sheets/schemas";
import { type IdParams, handleWrite } from "../../handle";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ROUTE = "/api/modules/wire-sheets/projects/[id]";

/** The project. */
export async function GET(_request: Request, { params }: IdParams) {
  const access = await requireModuleAccess(WIRE_SHEETS_MODULE_KEY);
  if (!access.ok) return denialResponse(access.denial);
  const { id } = await params;
  const project = await getProject(id);
  if (project === null) return notFound("Project not found.");
  return ok({ project });
}

export async function PATCH(request: Request, { params }: IdParams) {
  const { id } = await params;
  return handleWrite(request, {
    route: ROUTE,
    event: "ws.project_update_failed",
    schema: updateProjectSchema,
    run: (actorId, body) => updateProject(actorId, id, body),
  });
}

export async function DELETE(request: Request, { params }: IdParams) {
  const { id } = await params;
  return handleWrite(request, {
    route: ROUTE,
    event: "ws.project_delete_failed",
    schema: null,
    run: (actorId) => deleteProject(actorId, id),
  });
}
