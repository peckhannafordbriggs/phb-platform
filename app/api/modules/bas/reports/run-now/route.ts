import { ok, withBas } from "@/lib/modules/bas/route-helpers";
import { reportsResult } from "@/lib/modules/bas/reports/http";
import { parseBody } from "@/lib/modules/bas/reports/parse";
import { listRunnableReports, requestRuns } from "@/lib/modules/bas/reports/service";
import { runReportsSchema, type RunReportsInput } from "@/lib/validation/bas-reports";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ROUTE = "/api/modules/bas/reports/run-now";

/**
 * What the Run now menu lists (2026-12-07): every report the caller may run
 * today - their own, or every report for a module admin - with its
 * building, its state, and why it cannot start this moment when it cannot.
 * `withBas`: the BAS grant is the door; which reports is the service's
 * decision per row.
 */
export async function GET() {
  return withBas(ROUTE, async (viewer) => ok(await listRunnableReports(viewer)));
}

/**
 * Run now on a selection. Each report goes through the single Run now's own
 * function, once, and the answer says what happened to each: started with
 * its run id, or refused with the reason. 200 whatever the mix - a report
 * that could not start never undoes one that did, so there is no single
 * status that would be true of the whole request. Accepted, not done: the
 * worker runs them.
 */
export async function POST(request: Request) {
  return withBas(
    ROUTE,
    async (viewer, input: RunReportsInput) =>
      reportsResult(
        () => requestRuns(viewer, input.reportIds),
        (result) => ok(result),
      ),
    parseBody(request, runReportsSchema),
  );
}
