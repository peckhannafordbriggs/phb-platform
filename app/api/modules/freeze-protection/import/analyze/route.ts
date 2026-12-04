import { denialResponse, requireModuleAccess } from "@/lib/authz";
import { fail, ok, serverError, validationFailed } from "@/lib/api/response";
import { prisma } from "@/lib/db";
import { logUnexpected } from "@/lib/logger";
import { withUsageContext } from "@/lib/usage/record";
import { readFreezeProtectionAnthropicEnv } from "@/lib/modules/freeze-protection/anthropic-env";
import { FREEZE_PROTECTION_MODULE_KEY } from "@/lib/modules/freeze-protection/constants";
import { AnalyzeError, createScheduleAnalyzer } from "@/lib/modules/freeze-protection/import/analyze";
import { checkSchedule } from "@/lib/modules/freeze-protection/import/validate";
import { analyzeScheduleSchema } from "@/lib/modules/freeze-protection/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ROUTE = "/api/modules/freeze-protection/import/analyze";

const STATUS: Record<AnalyzeError["code"], number> = {
  unavailable: 502,
  unparseable: 502,
  refused: 422,
  too_long: 422,
};

/**
 * Step 2 of the schedule import, once per schedule: the model reads it, then
 * the deterministic checks run (validate.ts). One schedule per request keeps
 * each request well inside the platform's request time limit and lets the
 * browser show progress. Nothing is written.
 */
export async function POST(request: Request) {
  const access = await requireModuleAccess(FREEZE_PROTECTION_MODULE_KEY);
  if (!access.ok) return denialResponse(access.denial);

  const parsed = analyzeScheduleSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return validationFailed();

  const env = readFreezeProtectionAnthropicEnv();
  if (!env.present) {
    return fail(503, "not_configured", `Schedule import is not set up: ${env.missing.join(", ")} is missing. Add equipment by hand, or ask the platform owner to add the key.`);
  }

  try {
    const { projectId, ...block } = parsed.data;
    // The read's model call is recorded against the importer and the job (lib/usage/record.ts).
    const raw = await withUsageContext({ employeeId: access.viewer.id, project: await fpProjectLabel(projectId) }, () =>
      createScheduleAnalyzer(env.values.apiKey).analyze(block),
    );
    return ok(checkSchedule(parsed.data, raw));
  } catch (error) {
    if (error instanceof AnalyzeError) {
      if (error.code !== "too_long" && error.code !== "refused") {
        logUnexpected("fp.import_analyze_failed", error, { route: ROUTE, employeeId: access.viewer.id });
      }
      return fail(STATUS[error.code], error.code, error.message);
    }
    logUnexpected("fp.import_analyze_failed", error, { route: ROUTE, employeeId: access.viewer.id });
    return serverError();
  }
}

/** "224070 UC Old Chem" for the usage record; null when no project was sent or it is gone. */
async function fpProjectLabel(projectId: string | undefined): Promise<string | null> {
  if (!projectId) return null;
  const p = await prisma.fpProject.findUnique({ where: { id: BigInt(projectId) }, select: { jobNumber: true, name: true } });
  return p ? `${p.jobNumber} ${p.name}` : null;
}
