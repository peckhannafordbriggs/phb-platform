import { notFound } from "next/navigation";
import { TabBar } from "@/components/ui/TabBar";
import { USAGE_TABS, getModuleUsage, parseUsageTab } from "@/lib/admin/usage";
import { requireAdmin } from "@/lib/authz";
import { parseUsageRange } from "@/lib/usage/range";
import { AdminShell } from "../admin-shell";
import { UsageModuleView } from "./usage-view";

export const dynamic = "force-dynamic";

/**
 * /admin/usage[?module=<key>&range=7d|30d|90d]: what each module spends on AI,
 * one tab per module, from the platform's own record (ai_usage_events,
 * lib/usage/record.ts). Platform admins only, like the audit log and the
 * employee list: Admin is not a module, so there is nothing to grant.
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
    <AdminShell active="usage">
      <TabBar
        label="Usage by module"
        tabs={USAGE_TABS.map((t) => ({
          href: `/admin/usage?module=${t.moduleKey}&range=${range}`,
          label: t.label,
          active: t.moduleKey === moduleKey,
        }))}
      />
      <div className="mt-6">
        <UsageModuleView usage={usage} />
      </div>
    </AdminShell>
  );
}
