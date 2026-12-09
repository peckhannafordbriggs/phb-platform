"use client";

import { Analyze } from "./analyze";
import { BasShell } from "./bas-shell";

/**
 * The Analyze tab inside the module's shell (2026-12-07).
 *
 * The shell's bar has the kit's `actions` slot, and Analyze's two header
 * controls - Chats and New chat - act on the screen's own state, so the
 * screen has to be what draws the shell. This file is that join and nothing
 * else: analyze.tsx stays free of the shell (and of next/navigation), which
 * is what lets a test render the screen on its own.
 *
 * `canAdminister` is resolved on the server by the page, as for every tab.
 * It decides whether the Settings tab is offered and nothing about chats: a
 * module admin sees their own chats, exactly as anyone does.
 */
export function AnalyzeTab({
  canAdminister,
  initialChatId,
}: {
  canAdminister: boolean;
  initialChatId: string | null;
}) {
  return (
    <Analyze
      initialChatId={initialChatId}
      frame={(actions, body) => (
        <BasShell blurb="" canAdminister={canAdminister} actions={actions}>
          {body}
        </BasShell>
      )}
    />
  );
}
