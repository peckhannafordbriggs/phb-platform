import { notFound } from "next/navigation";
import { hasModuleAdmin, requireModuleAccess } from "@/lib/authz";
import { BAS_MODULE_KEY } from "@/lib/modules/bas/constants";
import { ReportEditor } from "../../reports-editor";
import { basTab } from "../../tabs";

export const dynamic = "force-dynamic";

/** A new report. The viewer becomes its owner on the first save. */
export default async function NewBasReportPage() {
  const access = await requireModuleAccess(BAS_MODULE_KEY);
  if (!access.ok) notFound();

  const canAdminister = await hasModuleAdmin(access.viewer.id, BAS_MODULE_KEY);
  const { viewer } = access;

  // The editor draws the module shell (2026-12-07); the guard and the shell's two props are decided here.
  return (
    <ReportEditor
      reportId={null}
      viewer={{ email: viewer.email, name: `${viewer.firstName} ${viewer.lastName}`.trim() || viewer.email }}
      shell={{ blurb: basTab("/bas/reports").blurb, canAdminister }}
    />
  );
}
