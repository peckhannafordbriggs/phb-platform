"use client";

import { Send } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Card, Pill } from "@/components/ui";
import type { AlertKind } from "@/lib/alerts/kinds";
import { BACKUP_MISSING_AFTER_HOURS, COLLECTOR_SILENT_AFTER_MINUTES, REMINDER_EVERY_HOURS } from "@/lib/alerts/thresholds";

/**
 * Admin -> Alerts (2026-12-09): one card per alert and one action, Send test
 * alert. Pure constants and types only are imported from lib/alerts - nothing
 * here can reach the database or the mail sender.
 *
 * The button asks the server to queue a test; the scheduler job's next pass
 * sends it. So the notice says "within about 15 minutes", never "sent".
 */

export interface AlertViewRow {
  kind: AlertKind;
  label: string;
  audience: string;
  recipients: number;
  open: number;
  last: { words: string; when: string } | null;
  testWaitingSince: string | null;
}

const WHEN: Record<AlertKind, string> = {
  collector_silent: `A station the collector connects to directly has had no successful pass for more than ${COLLECTOR_SILENT_AFTER_MINUTES} minutes.`,
  backup_missing: `The newest backup in storage is more than ${BACKUP_MISSING_AFTER_HOURS} hours old, or too small to be a real backup.`,
};

type Notice = { tone: "ok" | "bad"; text: string };

export function AlertsView({ rows }: { rows: AlertViewRow[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<AlertKind | null>(null);
  const [notice, setNotice] = useState<Partial<Record<AlertKind, Notice>>>({});

  async function sendTest(row: AlertViewRow): Promise<void> {
    setBusy(row.kind);
    setNotice((n) => ({ ...n, [row.kind]: undefined }));
    try {
      const response = await fetch("/api/admin/alerts/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ alert: row.kind }),
      });
      const body = (await response.json().catch(() => null)) as { data?: { recipients?: number }; error?: { message?: string } } | null;
      if (response.ok) {
        const n = body?.data?.recipients ?? row.recipients;
        setNotice((all) => ({
          ...all,
          [row.kind]: {
            tone: "ok",
            text:
              n === 0
                ? "Test asked for, but nobody would receive it: no active person holds the right. Nothing will be sent."
                : `Test asked for. The scheduler sends it within about 15 minutes, to ${n} ${n === 1 ? "person" : "people"}.`,
          },
        }));
        router.refresh();
      } else {
        setNotice((all) => ({ ...all, [row.kind]: { tone: "bad", text: body?.error?.message ?? "The test could not be asked for. Try again." } }));
      }
    } catch {
      setNotice((all) => ({ ...all, [row.kind]: { tone: "bad", text: "The test could not be asked for. Check your connection and try again." } }));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      {rows.map((row) => {
        const note = notice[row.kind];
        return (
          <Card key={row.kind}>
            <div className="flex items-start justify-between gap-3">
              <h2 className="text-sm font-semibold">{row.label}</h2>
              {row.open > 0 ? <Pill tone="bad">Open</Pill> : <Pill tone="muted">Nothing open</Pill>}
            </div>
            <p className="mt-2 text-[0.8125rem] text-[var(--muted)]">{WHEN[row.kind]}</p>

            <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[0.8125rem]">
              <dt className="text-[var(--muted)]">Sent to</dt>
              <dd data-testid={`alert-recipients-${row.kind}`}>
                {row.recipients === 0 ? (
                  <span className="text-[var(--phb-maroon)]">Nobody: no active person holds the right</span>
                ) : (
                  `${row.recipients} ${row.recipients === 1 ? "person" : "people"}`
                )}
                <span className="text-[var(--muted)]"> ({row.audience})</span>
              </dd>
              <dt className="text-[var(--muted)]">Last email</dt>
              <dd>{row.last === null ? "None yet" : `${row.last.words}, ${row.last.when}`}</dd>
              <dt className="text-[var(--muted)]">Repeats</dt>
              <dd>Once when it starts, every {REMINDER_EVERY_HOURS} hours while it lasts, once when it clears</dd>
            </dl>

            <div className="mt-4 flex flex-wrap items-center gap-3">
              <Button
                onClick={() => void sendTest(row)}
                disabled={busy !== null || row.testWaitingSince !== null}
                testId={`alert-test-${row.kind}`}
                title="Sends a clearly labelled TEST email to the same people. Changes nothing else."
              >
                <Send size={16} aria-hidden="true" />
                {busy === row.kind ? "Asking…" : "Send test alert"}
              </Button>
              {row.testWaitingSince !== null && note === undefined && (
                <span className="text-[0.8125rem] text-[var(--muted)]">A test asked for {row.testWaitingSince} is waiting for the scheduler.</span>
              )}
            </div>
            {note !== undefined && (
              <p role="status" className={`mt-3 text-[0.8125rem] ${note.tone === "ok" ? "text-[var(--phb-teal-ink)]" : "text-[var(--phb-maroon)]"}`}>
                {note.text}
              </p>
            )}
          </Card>
        );
      })}
    </div>
  );
}
