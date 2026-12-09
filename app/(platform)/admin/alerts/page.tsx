import { notFound } from "next/navigation";
import { ModuleHeader } from "@/components/module-header";
import { getAlertAdminRows } from "@/lib/alerts/admin";
import { PLATFORM_TIMEZONE, formatWhen } from "@/lib/alerts/message";
import { requireAdmin } from "@/lib/authz";
import { AlertsView, type AlertViewRow } from "./alerts-view";

export const dynamic = "force-dynamic";

const LAST_WORDS = {
  "alert.raised": "Problem email sent",
  "alert.reminded": "Reminder sent",
  "alert.recovered": "Recovery email sent",
} as const;

/**
 * /admin/alerts: the platform's two alerts - collector silent, backup
 * missing - with who would receive each today (a count), what each last
 * said, and the one by-hand action there is: Send test alert. Platform
 * admins only, like every Admin page; reached from the sidebar.
 *
 * The page sends nothing. The button asks, the scheduler job's next pass
 * sends (app/api/admin/alerts/test/route.ts). Times are formatted here, on
 * the server, in the company's zone, so the page reads the same in every
 * browser. runbook.md -> "Sending a test alert".
 */
export default async function AdminAlertsPage() {
  const access = await requireAdmin();
  if (!access.ok) notFound();

  const rows: AlertViewRow[] = (await getAlertAdminRows()).map((row) => ({
    kind: row.kind,
    label: row.label,
    audience: row.audience,
    recipients: row.recipients,
    open: row.open,
    last:
      row.lastAction === null || row.lastNotifiedAt === null
        ? null
        : { words: LAST_WORDS[row.lastAction], when: formatWhen(new Date(row.lastNotifiedAt), PLATFORM_TIMEZONE) },
    testWaitingSince: row.testWaitingSince === null ? null : formatWhen(new Date(row.testWaitingSince), PLATFORM_TIMEZONE),
  }));

  return (
    <div className="dashboard-ground -mx-8 -my-8 px-8 py-8">
      <div className="mx-auto max-w-[104rem]">
        <ModuleHeader
          moduleKey="admin"
          accent="var(--accent)"
          title="Alerts"
          blurb="The emails the platform sends when the BAS collector goes silent or a nightly backup is missing. Platform admins only."
        />
        <div className="mt-6">
          <AlertsView rows={rows} />
        </div>
      </div>
    </div>
  );
}
