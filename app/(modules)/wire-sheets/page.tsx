import { notFound } from "next/navigation";
import { ModulePlaceholder } from "@/components/module-placeholder";
import { requireModuleAccess } from "@/lib/authz";
import { WIRE_SHEETS_MODULE_KEY, WIRE_SHEETS_MODULE_NAME } from "@/lib/modules/wire-sheets/constants";

export const dynamic = "force-dynamic";

/**
 * Registered and grantable, with no screens yet (milestone 1 of
 * docs/niagara-plan.md). The projects list replaces this placeholder in milestone 3.
 */
export default async function WireSheetsPage() {
  const access = await requireModuleAccess(WIRE_SHEETS_MODULE_KEY);
  if (!access.ok) notFound();

  return <ModulePlaceholder moduleKey={WIRE_SHEETS_MODULE_KEY} title={WIRE_SHEETS_MODULE_NAME} />;
}
