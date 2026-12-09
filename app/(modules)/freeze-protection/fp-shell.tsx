import { ModuleHeader } from "@/components/module-header";
import { PageFrame } from "@/components/ui";
import { moduleAccentStyle } from "@/lib/module-accent";
import {
  FREEZE_PROTECTION_MODULE_KEY,
  FREEZE_PROTECTION_MODULE_NAME,
} from "@/lib/modules/freeze-protection/constants";
import { FpNav, type Tab } from "./fp-nav";

/** Chrome for every Freeze Protection view. A component, not a layout, so it never wraps a 404. */
export function FpShell({
  projectId,
  actions,
  children,
}: {
  /** Carried across tabs so Equipment and Report open on the same project. */
  projectId?: string;
  /** Right-aligned controls on the tab row. */
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    // One screen tall: the header stays put and only the content scrolls (the CIP shape).
    // The frame is the kit's PageFrame (2026-12-01), lifted from this shell with its
    // values unchanged; the page renders pixel for pixel as it did.
    // No focus outline inside the module, matching Cost Intelligence, by decision (2026-10-21).
    <PageFrame
      scroll="body"
      className="dashboard-ground [&_:focus-visible]:outline-none!"
      style={moduleAccentStyle(FREEZE_PROTECTION_MODULE_KEY)}
      header={
        <ModuleHeader
          moduleKey={FREEZE_PROTECTION_MODULE_KEY}
          title={FREEZE_PROTECTION_MODULE_NAME}
          blurb="Coil freeze exposure, safeties and test results, by project."
        >
          <FpNav tabs={tabs(projectId)} actions={actions} />
        </ModuleHeader>
      }
    >
      {children}
    </PageFrame>
  );
}

const BASE = "/freeze-protection";

/** The project travels in the URL, so a tab switch keeps it and a refresh restores it. */
function tabs(projectId?: string): Tab[] {
  const query = projectId ? `?project=${encodeURIComponent(projectId)}` : "";
  return [
    { href: `${BASE}${query}`, label: "Equipment", path: BASE, exact: true },
    { href: `${BASE}/report${query}`, label: "Report", path: `${BASE}/report` },
  ];
}
