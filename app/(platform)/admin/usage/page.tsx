import { notFound } from "next/navigation";
import { getModuleUsage, parseUsageTab } from "@/lib/admin/usage";
import { requireAdmin } from "@/lib/authz";
import { parseUsageRange } from "@/lib/usage/range";
import { UsageShell } from "./usage-shell";
import { UsageModuleView } from "./usage-view";

export const dynamic = "force-dynamic";

/**
 * /admin/usage[?module=<key>&range=7d|30d|90d]: what each module spends on AI,
 * one tab per module (lib/admin/usage.ts says where each tab's figures come
 * from). Platform admins only, like the audit log and the employee list:
 * Admin is not a module, so there is nothing to grant. Reached from the
 * sidebar.
 */
export default async function AdminUsagePage({
  searchParams,
}: {
  searchParams: Promise<{ module?: string; range?: string }>;
}) {
  const access = await requireAdmin();
  if (!access.ok) notFound();

  const params = await searchParams;
  const moduleKey = parseUsageTab(params.module);
  const range = parseUsageRange(params.range);
  const usage = await getModuleUsage(moduleKey, range);

  return (
    <UsageShell active={moduleKey} range={range}>
      <UsageModuleView usage={usage} />
    </UsageShell>
  );
}
