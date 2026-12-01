import { UsageShell } from "./usage-shell";

/**
 * Admin -> Usage while it loads: its own shell, so the parent's Employees
 * skeleton is never what shows here.
 */
export default function AdminUsageLoading() {
  return (
    <UsageShell range="30d">
      <div aria-busy="true" aria-live="polite" className="flex flex-col gap-5">
        <div className="h-9 w-64 animate-pulse rounded-md bg-[var(--surface)]" />
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
          {Array.from({ length: 5 }, (_, i) => (
            <div key={i} className="h-24 animate-pulse rounded-xl bg-[var(--surface)]" />
          ))}
        </div>
        <div className="h-64 animate-pulse rounded-xl bg-[var(--surface)]" />
      </div>
    </UsageShell>
  );
}
