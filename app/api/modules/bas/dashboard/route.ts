import { getDashboard } from "@/lib/modules/bas/service";
import { ok, withBas } from "@/lib/modules/bas/route-helpers";

// Prisma needs Node, and every route under app/api/modules/* is database-backed.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ROUTE = "/api/modules/bas/dashboard";

/**
 * Every project card, in one response.
 *
 * No inputs: the Projects tab is not filtered, it IS the list. One route rather
 * than one per card for the same reason Collection Health is one route - the
 * screen polls, and N cards fetched separately would be N authorization
 * checks and N different `now()` values per refresh, so two cards could
 * disagree about how old "now" is. `getDashboard` reads them all inside one
 * transaction.
 *
 * ONE ANSWER FOR EVERYONE (2026-12-10). From 2026-12-07 this route chose
 * between two: the cards with the project's at-risk figure for a module
 * admin, and a narrower card for every other BAS user. The figure was then
 * taken off the Projects page for admins too - it is Collection Health's,
 * and that screen is still the module admins' alone - so the service returns
 * the one card and this route returns it to whoever holds the module grant.
 * The response carries nothing that counts a risk state, for anybody.
 */
export async function GET() {
  // `route` is the label on the read's timing line (bas.route_timing).
  return withBas(ROUTE, async (viewer) => ok(await getDashboard(viewer, { route: ROUTE })));
}
