import { denialResponse, requireModuleAccess } from "@/lib/authz";
import { ok } from "@/lib/api/response";
import { WIRE_SHEETS_MODULE_KEY } from "@/lib/modules/wire-sheets/constants";
import { createProject, listProjects } from "@/lib/modules/wire-sheets/projects";
import { createProjectSchema } from "@/lib/modules/wire-sheets/schemas";
import { handleWrite } from "../handle";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ROUTE = "/api/modules/wire-sheets/projects";

/** Every project ever created, newest first. */
export async function GET() {
  const access = await requireModuleAccess(WIRE_SHEETS_MODULE_KEY);
  if (!access.ok) return denialResponse(access.denial);
  return ok(await listProjects());
}

export async function POST(request: Request) {
  return handleWrite(request, {
    route: ROUTE,
    event: "ws.project_create_failed",
    schema: createProjectSchema,
    run: (actorId, body) => createProject(actorId, body),
    status: 201,
  });
}
