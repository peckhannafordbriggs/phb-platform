import { denialResponse, requireModuleAdmin } from "@/lib/authz";
import { fail, ok, serverError } from "@/lib/api/response";
import { logger, logUnexpected } from "@/lib/logger";
import { getKbSourceChanges, KbCheckInProgressError, queueKbSourceCheck } from "@/lib/modules/knowledge-base/changes";
import { KNOWLEDGE_BASE_MODULE_KEY } from "@/lib/modules/knowledge-base/constants";
import { KbSourceNotConfiguredError } from "@/lib/modules/knowledge-base/sync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ROUTE = "/api/modules/knowledge-base/source-check";

/**
 * GET  /api/modules/knowledge-base/source-check   what changed in SharePoint
 *      since the last index, from the latest check (changes.ts). Polled while
 *      a check waits or runs.
 * POST /api/modules/knowledge-base/source-check   Check now: queue a check for
 *      the worker job. 202; 409 while one waits or runs; 503 when no library
 *      is configured.
 *
 * Knowledge Base module admins only; anyone else gets 404. The check never
 * runs in this process: listing a large library takes longer than a request.
 */
export async function GET() {
  const access = await requireModuleAdmin(KNOWLEDGE_BASE_MODULE_KEY);
  if (!access.ok) return denialResponse(access.denial);
  try {
    return ok(await getKbSourceChanges());
  } catch (error) {
    logUnexpected("kb.source_changes_failed", error, { route: ROUTE, employeeId: access.viewer.id });
    return serverError();
  }
}

export async function POST() {
  const access = await requireModuleAdmin(KNOWLEDGE_BASE_MODULE_KEY);
  if (!access.ok) return denialResponse(access.denial);
  try {
    const queued = await queueKbSourceCheck();
    logger.info("kb.source_check_queued", {
      route: ROUTE,
      employeeId: access.viewer.id,
      moduleKey: KNOWLEDGE_BASE_MODULE_KEY,
    });
    return ok(queued, 202);
  } catch (error) {
    if (error instanceof KbCheckInProgressError) return fail(409, "check_in_progress", error.message);
    if (error instanceof KbSourceNotConfiguredError) return fail(503, "kb_not_configured", error.message);
    logUnexpected("kb.source_check_queue_failed", error, { route: ROUTE, employeeId: access.viewer.id });
    return serverError();
  }
}
