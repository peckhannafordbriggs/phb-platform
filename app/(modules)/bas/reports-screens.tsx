"use client";

import { useState } from "react";
import { Button } from "@/components/ui";
import { BasShell } from "./bas-shell";
import type { RunNowNotice } from "./reports-client";
import { GeneratedView } from "./reports-generated";
import { ReportsListView } from "./reports-list";
import { RunNowMenu, RunNowNoticeBar } from "./reports-run-now";

/**
 * The Reports tab and the Scheduled tab as whole screens (2026-12-07): the
 * module's shell with *Run now* in the bar's actions slot, and the list
 * beneath it.
 *
 * They are client components that render the shell, where every other BAS
 * page renders the shell from the server, for one reason: the button in the
 * header and the list in the body have to talk. A Run now ends in ONE
 * notice above the list and a list that reloads to show the runs it queued,
 * and both are state that the header button sets and the body reads. The
 * page still does the guarding - `requireModuleAccess` and `hasModuleAdmin`
 * on the server, before either of these is rendered - and still decides
 * the shell's two props; nothing about who may see the tab moved here.
 *
 * The header's order is the other modules': secondary buttons first, the
 * red primary last. *Run now* is the primary on both tabs; *New report*, on
 * Scheduled, is secondary beside it (it was a small button in the list's
 * own row until this change).
 */

interface ScreenProps {
  blurb: string;
  canAdminister: boolean;
}

function useRunNow() {
  const [notice, setNotice] = useState<RunNowNotice | null>(null);
  const [reload, setReload] = useState(0);
  return {
    notice,
    reload,
    done: (next: RunNowNotice) => {
      setNotice(next);
      setReload((n) => n + 1);
    },
    dismiss: () => setNotice(null),
  };
}

/** /bas/reports - the generated runs. */
export function ReportsRunsScreen({ blurb, canAdminister }: ScreenProps) {
  const runNow = useRunNow();
  return (
    <BasShell blurb={blurb} canAdminister={canAdminister} actions={<RunNowMenu onDone={runNow.done} />}>
      <RunNowNoticeBar notice={runNow.notice} onDismiss={runNow.dismiss} />
      <GeneratedView reloadSignal={runNow.reload} />
    </BasShell>
  );
}

/** /bas/reports/scheduled - the report definitions. */
export function ScheduledReportsScreen({ blurb, canAdminister }: ScreenProps) {
  const runNow = useRunNow();
  return (
    <BasShell
      blurb={blurb}
      canAdminister={canAdminister}
      actions={
        <>
          <Button href="/bas/reports/new" testId="new-report">
            New report
          </Button>
          <RunNowMenu onDone={runNow.done} />
        </>
      }
    >
      <RunNowNoticeBar notice={runNow.notice} onDismiss={runNow.dismiss} />
      <ReportsListView reloadSignal={runNow.reload} />
    </BasShell>
  );
}
