import { notFound } from "next/navigation";
import { hasModuleAdmin, requireModuleAccess } from "@/lib/authz";
import { BAS_MODULE_KEY } from "@/lib/modules/bas/constants";
import { AnalyzeTab } from "../analyze-tab";

export const dynamic = "force-dynamic";

/**
 * Analyze - the module's third tab, at /bas/analyze (B5).
 *
 * The BAS grant is enough; there is no module-admin requirement, because the
 * tab can read what the other two tabs read and nothing more - the `bas_analyze`
 * role sees the same allowlist Grafana does. It repeats the grant check rather
 * than inheriting one, for the same reason /bas and /bas/points do: reaching
 * the URL directly is the case that matters, and the tab bar is not involved.
 *
 * No layout wraps this, and none may. See settings/page.tsx.
 *
 * The shell is drawn by the screen (analyze-tab.tsx, 2026-12-07), inside
 * this guarded page as before: its header controls act on the screen's own
 * state. `?chat=<id>` names a saved chat to reopen. It is only a hint for
 * the screen - the chat is read through the API, which answers for the
 * signed-in person's own chats and for nobody else's - so nothing here
 * looks it up, and a made-up id shows a notice and a new chat.
 */
export default async function BasAnalyzePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const access = await requireModuleAccess(BAS_MODULE_KEY);
  if (!access.ok) notFound();

  const canAdminister = await hasModuleAdmin(access.viewer.id, BAS_MODULE_KEY);
  const { chat } = await searchParams;

  return <AnalyzeTab canAdminister={canAdminister} initialChatId={typeof chat === "string" ? chat : null} />;
}
