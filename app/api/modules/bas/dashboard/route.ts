import { hasModuleAdmin } from "@/lib/authz";
import { BAS_MODULE_KEY } from "@/lib/modules/bas/constants";
import { getDashboard, narrowDashboard } from "@/lib/modules/bas/service";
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
 * TWO ANSWERS, DECIDED HERE (2026-12-07). A card's at-risk figure is
 * Collection Health's, and Collection Health is the module admins' screen.
 * So a module admin is answered with the cards as they have always been, and
 * every other BAS user with `narrowDashboard`'s: name, the two counts and the
 * newest reading's age, and no figure that counts a risk state. The narrowing
 * is on the server because a figure sent and not drawn is still in the
 * browser.
 *
 * The check is the one that offers the Settings tab: `hasModuleAdmin` on the
 * BAS grant, from the session's employee. `withBas` has already run
 * `requireModuleAccess`, so the two together are `requireModuleAdmin` - used
 * here to choose an answer rather than to refuse one, since the Projects tab
 * is everybody's.
 */
export async function GET() {
  return withBas(ROUTE, async (viewer) => {
    const dashboard = await getDashboard(viewer);
    const admin = await hasModuleAdmin(viewer.id, BAS_MODULE_KEY);
    return ok(admin ? dashboard : narrowDashboard(dashboard));
  });
}
