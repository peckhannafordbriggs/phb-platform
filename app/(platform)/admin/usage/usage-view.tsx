"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Card } from "@/components/ui/Card";
import { Label } from "@/components/ui/Label";
import { Segmented } from "@/components/ui/Segmented";
import { Table } from "@/components/ui/Table";
import { SpendPerDayChart, UsageBreakdownTable, UsageStat, formatMoney, formatTokens } from "@/components/ui/Usage";
import type { ModuleUsage } from "@/lib/admin/usage";
import { USAGE_RANGE_OPTIONS } from "@/lib/usage/range";

type Breakdown = "byFeature" | "byPerson" | "byProject";
const BREAKDOWNS: { value: Breakdown; label: string }[] = [
  { value: "byFeature", label: "By feature" },
  { value: "byPerson", label: "By person" },
  { value: "byProject", label: "By project" },
];

const WHEN = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "America/New_York",
});

/**
 * One module's AI spend: the shared usage kit (components/ui/Usage.tsx, the
 * Cost Intelligence pattern). What a tab counts is the module's own unit
 * (`usage.unit`): a call, a run, a request.
 */
export function UsageModuleView({ usage }: { usage: ModuleUsage }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [breakdown, setBreakdown] = useState<Breakdown>("byFeature");
  const { totals, unit } = usage;

  return (
    <div className={"flex flex-col gap-5 " + (pending ? "opacity-60" : "")}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented
          label="Date range"
          options={USAGE_RANGE_OPTIONS}
          value={usage.range}
          onChange={(range) => startTransition(() => router.push(`?module=${usage.moduleKey}&range=${range}`))}
        />
        <span className="text-[0.8125rem] text-[var(--muted)]">
          The hard limit is the Anthropic Console spend limit; this page only reports.
        </span>
      </div>

      <div className="grid grid-cols-2 gap-5 lg:grid-cols-5">
        <UsageStat label="Spend" value={formatMoney(totals.spend)} />
        <UsageStat label={unit.plural} value={totals.calls.toLocaleString("en-US")} />
        <UsageStat label={`Average per ${unit.one}`} value={formatMoney(totals.spend / Math.max(totals.calls, 1))} />
        <UsageStat label="Tokens" value={formatTokens(totals.tokens)} />
        <UsageStat label={`${usage.thisMonth.label} so far`} value={formatMoney(usage.thisMonth.spend)} />
      </div>

      {usage.unpriced > 0 && (
        <p className="text-[0.8125rem] text-[var(--warning)]">
          {usage.unpriced.toLocaleString("en-US")} {unit.one}
          {usage.unpriced === 1 ? "" : "s"} used a model with no price in
          the platform&apos;s table, so {usage.unpriced === 1 ? "it is" : "they are"} counted without dollars.
        </p>
      )}

      <SpendPerDayChart days={usage.days} />

      <Card padding="p-0">
        <div className="border-b border-[var(--divider-soft)] px-5 py-3">
          <Segmented label="Breakdown" tone="light" options={BREAKDOWNS} value={breakdown} onChange={setBreakdown} />
        </div>
        <UsageBreakdownTable rows={usage[breakdown]} unit={{ plural: unit.plural, per: unit.per }} />
      </Card>

      <Card>
        <Label>Most expensive {unit.plural.toLowerCase()}</Label>
        {usage.topCalls.length === 0 ? (
          <p className="py-6 text-center text-[0.8125rem] text-[var(--muted)]">
            No {unit.plural.toLowerCase()} in this range.
          </p>
        ) : (
          <Table
            headers={["When", "Feature", "Person", "Project", "Tokens", "Spend"]}
            rows={usage.topCalls.map((c) => [
              WHEN.format(c.at),
              <span key="f" className="truncate">{c.feature}</span>,
              <span key="p" className="truncate">{c.person}</span>,
              <span key="j" className="truncate">{c.project}</span>,
              <span key="t" className="tabular-nums">{formatTokens(c.tokens)}</span>,
              <span key="s" className="font-semibold tabular-nums">{formatMoney(c.spend)}</span>,
            ])}
          />
        )}
      </Card>
    </div>
  );
}
