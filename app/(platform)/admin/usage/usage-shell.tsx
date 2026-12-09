import { ModuleHeader } from "@/components/module-header";
import { TabBar } from "@/components/ui/TabBar";
import { USAGE_TABS, type UsageTabKey } from "@/lib/admin/usage";
import type { UsageRange } from "@/lib/usage/range";

/**
 * Admin -> Usage's chrome: the Admin header and ground (the chrome purple by
 * name, as on Employees), titled Usage, with one tab per module. Its own
 * page, reached from the sidebar only: Employees and Usage do not link to
 * each other.
 */
export function UsageShell({
  active,
  range,
  children,
}: {
  /** None while loading: the tab being opened is not known yet. */
  active?: UsageTabKey;
  range: UsageRange;
  children: React.ReactNode;
}) {
  return (
    <div className="dashboard-ground -mx-8 -my-8 px-8 py-8">
      <div className="mx-auto max-w-[104rem]">
        <ModuleHeader
          moduleKey="admin"
          accent="var(--accent)"
          title="Usage"
          blurb="What each module spends on AI. Platform admins only."
        >
          <TabBar
            label="Usage by module"
            tabs={USAGE_TABS.map((t) => ({
              href: `/admin/usage?module=${t.moduleKey}&range=${range}`,
              label: t.label,
              active: t.moduleKey === active,
            }))}
          />
        </ModuleHeader>

        <div className="mt-6">{children}</div>
      </div>
    </div>
  );
}
