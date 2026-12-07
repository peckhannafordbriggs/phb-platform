import { notFound } from "next/navigation";
import { hasModuleAdmin, requireModuleAccess } from "@/lib/authz";
import { BAS_MODULE_KEY } from "@/lib/modules/bas/constants";
import { ReportsRunsScreen } from "../reports-screens";
import { basTab } from "../tabs";

export const dynamic = "force-dynamic";

/**
 * Reports - the module's tab at /bas/reports, opening on the runs
 * (2026-11-11; the list of definitions is /bas/reports/scheduled). The
 * shell draws the Reports bar in place of the module tabs for this path.
 *
 * The BAS grant is enough to reach the tab; which runs are listed is the
 * service's decision per row (owner, or module admin). Guarded here and not
 * by the tab bar, like every other BAS page, and no layout wraps it.
 *
 * The shell is drawn by the screen (2026-12-07), a client component,
 * because the header's Run now and the list beneath it share a notice; the
 * guard and the shell's two props are still decided here.
 */
export default async function BasReportsPage() {
  const access = await requireModuleAccess(BAS_MODULE_KEY);
  if (!access.ok) notFound();

  const canAdminister = await hasModuleAdmin(access.viewer.id, BAS_MODULE_KEY);

  return <ReportsRunsScreen blurb={basTab("/bas/reports").blurb} canAdminister={canAdminister} />;
}
