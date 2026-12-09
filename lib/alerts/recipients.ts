import { prisma } from "@/lib/db";
import type { AlertKind } from "./kinds";

/**
 * Who an alert goes to, READ AT SEND TIME from the access model and never
 * from a list anywhere else (2026-12-09). No address is written in the code,
 * the template or a parameter: the people who hold the right today are the
 * people who are told today, and granting or revoking the right on Admin ->
 * Employees is the whole of managing the list.
 *
 *   collector silent   every ACTIVE employee whose Building Automation grant
 *                      carries the module-admin flag - the people who can
 *                      open Settings and Collection Health, which is where
 *                      the email sends them. The same rule the guard applies
 *                      (lib/authz/guard.ts, requireModuleAdmin): the flag is
 *                      a column on the grant, the module must be active, and
 *                      being a platform admin is NOT being a module admin.
 *
 *   backup missing     every ACTIVE employee with is_platform_admin - the
 *                      rule requireAdmin applies. The database is the
 *                      platform's, not a module's.
 *
 * "Active" is employees.status = 'active': a disabled account receives
 * nothing, exactly as it can open nothing. An admin who has never signed in
 * (a bootstrap address whose Entra id is not stamped yet) is still an admin
 * and still receives it.
 */

export const BAS_MODULE_KEY = "bas";

export interface AlertRecipient {
  employeeId: string;
  email: string;
}

export async function alertRecipients(kind: AlertKind): Promise<AlertRecipient[]> {
  const rows =
    kind === "collector_silent"
      ? await prisma.employee.findMany({
          where: {
            status: "active",
            grants: { some: { moduleKey: BAS_MODULE_KEY, isModuleAdmin: true, module: { status: "active" } } },
          },
          select: { id: true, email: true },
          orderBy: [{ email: "asc" }, { id: "asc" }],
        })
      : await prisma.employee.findMany({
          where: { status: "active", isPlatformAdmin: true },
          select: { id: true, email: true },
          orderBy: [{ email: "asc" }, { id: "asc" }],
        });
  return rows.map((r) => ({ employeeId: r.id, email: r.email }));
}

export async function alertRecipientCount(kind: AlertKind): Promise<number> {
  return (await alertRecipients(kind)).length;
}
