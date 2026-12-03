import { ok, withBasSettings } from "@/lib/modules/bas/route-helpers";
import { settingsResult } from "@/lib/modules/bas/settings-http";
import { getRenamedPoints } from "@/lib/modules/bas/settings-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ROUTE = "/api/modules/bas/settings/stations/[stationId]/renamed";

/**
 * The renamed-history pairs the rule proposes on one station (2026-12-02),
 * each with both names, the old name's last reading, the new name's first,
 * and how many readings each holds. Read-only: Preview, Merge and "Not the
 * same point" are the routes under this one.
 *
 * Module admins only, like every settings route; a station outside the
 * viewer's scope is 404.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ stationId: string }> },
) {
  return withBasSettings(ROUTE, async (viewer) => {
    const { stationId } = await params;
    return settingsResult(
      () => getRenamedPoints(viewer, stationId),
      (list) => ok(list),
    );
  });
}
