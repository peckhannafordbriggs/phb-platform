import { notFound } from "next/navigation";
import { requireModuleAccess } from "@/lib/authz";
import { CHANGE_ORDERS_MODULE_KEY } from "@/lib/modules/change-orders/constants";
import { CoShell } from "./co-shell";
import { MailboxWorkspace } from "./mailbox-workspace";
import { MAILBOX_TAB_HREF, coTab } from "./tabs";

export const dynamic = "force-dynamic";

/**
 * The read-only Change Orders mailbox.
 *
 * Guarded server-side, exactly like every route it calls. Navigating straight to
 * /change-orders without a grant must not render the module and must not reveal
 * that it exists - hence notFound() rather than a 403 screen. Hiding the sidebar
 * item is not authorization; this is.
 *
 * The workspace is a client component because the panes are interactive and poll
 * while focused. It fetches through the module's own API routes, each of which
 * repeats this grant check independently.
 */
export default async function ChangeOrdersPage() {
  const access = await requireModuleAccess(CHANGE_ORDERS_MODULE_KEY);
  if (!access.ok) notFound();

  return (
    // The Mailbox tab, since 2026-10-21. The header, the tab bar and the frame
    // come from CoShell, whose body column is one screen less the header - the
    // definite height three independently scrolling panes need (2026-12-01;
    // before, this page sized itself to the viewport less the shell's
    // padding). The blurb is the tab's own, so the tab and the page cannot
    // describe themselves differently.
    <CoShell blurb={coTab(MAILBOX_TAB_HREF).blurb}>
      <MailboxWorkspace />
    </CoShell>
  );
}
