import { z } from "zod";
import { fail } from "@/lib/api/response";
import { BasError } from "@/lib/modules/bas/errors";
import {
  DEFAULT_WINDOW_DAYS,
  MAX_WINDOW_DAYS,
  MIN_WINDOW_DAYS,
  getCollectionHealth,
  parseProjectId,
  parseSiteId,
  parseStationId,
} from "@/lib/modules/bas/service";
import { ok, withBasSettings } from "@/lib/modules/bas/route-helpers";

// Prisma needs Node, and every route under app/api/modules/* is database-backed.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ROUTE = "/api/modules/bas/collection-health";

/**
 * Two inputs, and the window is bounded rather than clamped silently.
 *
 * `?days=400` is a caller asking for something this screen does not do, so it is
 * answered 422 instead of quietly served seven days of data and believed to be
 * four hundred. The service clamps as well - two layers, because the service is
 * also called from places that are not this route.
 *
 * `site` is deliberately NOT validated here beyond its shape. Whether a given
 * building exists, and whether this employee may see it, are the same question
 * and only the service can answer it - it holds the entitlement. The route's job
 * is to turn its answer into a status.
 */
const QuerySchema = z.object({
  days: z.coerce
    .number()
    .int()
    .min(MIN_WINDOW_DAYS)
    .max(MAX_WINDOW_DAYS)
    .default(DEFAULT_WINDOW_DAYS),
  site: z.string().trim().max(32).optional(),
  project: z.string().trim().max(32).optional(),
  station: z.string().trim().max(32).optional(),
});

/**
 * Everything on the Collection Health screen, in one response.
 *
 * One route rather than one per panel, deliberately. The screen polls, and five
 * tiles that each fetched separately would be five authorization checks, five
 * availability checks and five different `now()` values per refresh - so the
 * tiles could disagree with the table they sit above. See
 * `getCollectionHealth`, which reads all of it inside one transaction.
 *
 * MODULE ADMINS ONLY (2026-12-07), by the Settings wrapper as it is:
 * `withBasSettings` is `requireModuleAdmin`, so a BAS user without the
 * grant's `is_module_admin` flag is answered 404 here exactly as on any
 * Settings route, before the query string is read or the database asked.
 * Collection Health is an operator's screen and this is the only route behind
 * it; hiding the tab would not have been a refusal. The service function is
 * still called from the server by screens that show their own, narrower part
 * of it (the Projects cards, Home) - what reaches a browser from THIS route
 * is the whole screen, and that is what is gated.
 */
export async function GET(request: Request) {
  return withBasSettings(
    ROUTE,
    async (
      viewer,
      input: {
        days: number;
        site?: string;
        project?: string;
        station?: string;
      },
    ) => {
      try {
        return ok(
          await getCollectionHealth(viewer, {
            windowDays: input.days,
            siteId: parseSiteId(input.site),
            projectId: parseProjectId(input.project),
            stationId: parseStationId(input.station),
            // For the `bas.route_timing` line this read writes, once per
            // request, on success and on failure (lib/modules/bas/timed-read.ts).
            route: ROUTE,
          }),
        );
      } catch (error) {
        if (error instanceof BasError && error.code === "site_not_found") {
          // 404, matching what the module guard does for a missing grant. A
          // building the employee may not see must not be distinguishable from
          // one that does not exist.
          return fail(404, "not_found", error.message);
        }
        throw error;
      }
    },
    async () => {
      const search = new URL(request.url).searchParams;
      const parsed = QuerySchema.safeParse({
        days: search.get("days") ?? undefined,
        site: search.get("site") ?? undefined,
        project: search.get("project") ?? undefined,
        station: search.get("station") ?? undefined,
      });

      if (!parsed.success) {
        return {
          ok: false,
          message: `days must be a whole number between ${MIN_WINDOW_DAYS} and ${MAX_WINDOW_DAYS}.`,
        };
      }

      return { ok: true, data: parsed.data };
    },
  );
}
