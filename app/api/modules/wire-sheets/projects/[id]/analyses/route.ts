import { runAnalysis } from "@/lib/modules/wire-sheets/analyses";
import { createExtractor } from "@/lib/modules/wire-sheets/extract";
import { fail } from "@/lib/modules/wire-sheets/result";
import { startAnalysisSchema } from "@/lib/modules/wire-sheets/schemas";
import { type IdParams, handleWrite } from "../../../handle";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** One model call over the whole SOO. Typically under a minute; the client allows two. */
export const maxDuration = 180;

const ROUTE = "/api/modules/wire-sheets/projects/[id]/analyses";

/** Runs one analysis and answers when it has finished, with what it found or why it stopped. */
export async function POST(request: Request, { params }: IdParams) {
  const { id } = await params;
  return handleWrite(request, {
    route: ROUTE,
    event: "ws.analysis_request_failed",
    schema: startAnalysisSchema,
    run: async (actorId, body) => {
      const made = createExtractor();
      if ("missing" in made) return fail("not_configured", `Analysis is not set up: ${made.missing} is not set.`);
      return runAnalysis(actorId, id, body, made.extractor);
    },
    status: 201,
  });
}
