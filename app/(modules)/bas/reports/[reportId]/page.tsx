import { notFound } from "next/navigation";
import { hasModuleAdmin, requireModuleAccess } from "@/lib/authz";
import { BAS_MODULE_KEY } from "@/lib/modules/bas/constants";
import { ReportEditor } from "../../reports-editor";
import { basTab } from "../../tabs";

export const dynamic = "force-dynamic";

/**
 * One report's editor. The id is digits or it is not a report; whether the
 * viewer may see THIS report is the API's answer when the editor loads it,
 * and a report that is not theirs reads as not found there too.
 *
 * The editor draws the module shell (2026-12-07), because the header's
 * actions slot carries its two after-save buttons; the guard and the
 * shell's two props are decided here. `?saved=1` is how the save that
 * created the report says so to the page it lands on.
 */
export default async function BasReportPage({
  params,
  searchParams,
}: {
  params: Promise<{ reportId: string }>;
  searchParams: Promise<{ saved?: string | string[] }>;
}) {
  const access = await requireModuleAccess(BAS_MODULE_KEY);
  if (!access.ok) notFound();

  const { reportId } = await params;
  if (!/^[0-9]{1,20}$/.test(reportId)) notFound();

  const canAdminister = await hasModuleAdmin(access.viewer.id, BAS_MODULE_KEY);
  const { viewer } = access;

  return (
    <ReportEditor
      reportId={reportId}
      viewer={{ email: viewer.email, name: `${viewer.firstName} ${viewer.lastName}`.trim() || viewer.email }}
      shell={{ blurb: basTab("/bas/reports").blurb, canAdminister }}
      justSaved={(await searchParams).saved === "1"}
    />
  );
}
