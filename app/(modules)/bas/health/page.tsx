import { notFound } from "next/navigation";
import { requireModuleAdmin } from "@/lib/authz";
import { BAS_MODULE_KEY } from "@/lib/modules/bas/constants";
import { BasShell } from "../bas-shell";
import { CollectionHealth } from "../collection-health";
import { basTab } from "../tabs";

export const dynamic = "force-dynamic";

/**
 * Collection Health, at /bas/health. Module admins only (2026-12-07).
 *
 * It was the module root until the Projects tab took that route (2026-09-30);
 * nothing about the screen changed then, only where it lives.
 *
 * THE GUARD IS SETTINGS'S, WORD FOR WORD: `requireModuleAdmin` and a bare
 * 404. It is an operator's screen - collector runs, roll horizons, vanished
 * points - and the people who can act on any of it are the module admins. A
 * BAS user without the flag gets exactly what they get on /bas/settings: a
 * 404 that does not say the page exists. No new permission was made for it;
 * the grant's `is_module_admin` flag is the whole check.
 *
 * The one route this screen fetches, /api/modules/bas/collection-health,
 * runs the same check on the server (`withBasSettings`). The tab is hidden as
 * well (tabs.ts), but that is presentation: docs/04 is explicit that hiding a
 * nav item is not authorization, and this page and that route are.
 *
 * It repeats the check rather than inheriting one from the tab bar, for the
 * same reason every other tab does: reaching the URL directly is the case
 * that matters, and the tab bar is not involved in it. No layout wraps this,
 * and none may - see settings/page.tsx.
 */
export default async function BasHealthPage() {
  const access = await requireModuleAdmin(BAS_MODULE_KEY);
  if (!access.ok) notFound();

  return (
    <BasShell blurb={basTab("/bas/health").blurb} canAdminister>
      <CollectionHealth canAdminister />
    </BasShell>
  );
}
