import { notFound } from "next/navigation";
import { hasModuleAdmin, requireModuleAccess } from "@/lib/authz";
import { BAS_MODULE_KEY } from "@/lib/modules/bas/constants";
import { ScheduledReportsScreen } from "../../reports-screens";
import { basTab } from "../../tabs";

export const dynamic = "force-dynamic";

/**
 * Scheduled - the report definitions the viewer may see, one row each, with
 * New report and Run now in the header (2026-12-07; New report sat in the
 * list's own row before, and every row had its own Run now). This list was
 * /bas/reports until the Reports bar (2026-11-11). The editor at
 * /bas/reports/new and /bas/reports/<id> belongs to this item.
 *
 * The shell is drawn by the screen, a client component, because the
 * header's Run now and the list beneath it share a notice; the guard and
 * the shell's two props are still decided here.
 */
export default async function BasScheduledReportsPage() {
  const access = await requireModuleAccess(BAS_MODULE_KEY);
  if (!access.ok) notFound();

  const canAdminister = await hasModuleAdmin(access.viewer.id, BAS_MODULE_KEY);

  return <ScheduledReportsScreen blurb={basTab("/bas/reports").blurb} canAdminister={canAdminister} />;
}
