import { compareAnalysis } from "@/lib/modules/wire-sheets/analyses";
import { createComparer } from "@/lib/modules/wire-sheets/compare";
import { fail } from "@/lib/modules/wire-sheets/result";
import { handleWrite } from "../../../../handle";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** One model call over the requirements and the sheets. Typically under a minute. */
export const maxDuration = 180;

const ROUTE = "/api/modules/wire-sheets/projects/[id]/analyses/[analysisId]";

/** Compares the run's requirements with its wire sheets. No body. Answers when finished. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string; analysisId: string }> }) {
  const { id, analysisId } = await params;
  return handleWrite(request, {
    route: ROUTE,
    event: "ws.compare_request_failed",
    schema: null,
    run: async (actorId) => {
      const made = createComparer();
      if ("missing" in made) return fail("not_configured", `Analysis is not set up: ${made.missing} is not set.`);
      return compareAnalysis(actorId, id, analysisId, made.comparer);
    },
  });
}
