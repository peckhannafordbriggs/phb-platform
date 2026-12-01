import { AdminShell } from "../admin-shell";

/**
 * Admin -> Usage while it loads: its own shell with the Usage tab active, so
 * the parent's Employees skeleton is never what shows here.
 */
export default function AdminUsageLoading() {
  return (
    <AdminShell active="usage">
      <div aria-busy="true" aria-live="polite" className="flex flex-col gap-5">
        <div className="h-9 w-64 rounded-md animate-pulse bg-[var(--surface)]" />
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
          {Array.from({ length: 5 }, (_, i) => (
            <div key={i} className="h-24 rounded-xl animate-pulse bg-[var(--surface)]" />
          ))}
        </div>
        <div className="h-64 rounded-xl animate-pulse bg-[var(--surface)]" />
      </div>
    </AdminShell>
  );
}
