import Link from "next/link";

/**
 * Beside "Admin": how many files changed in SharePoint since the last index,
 * from the latest daily check (lib/modules/knowledge-base/changes.ts). Nothing
 * at zero. It links to the admin screen's change list, and clears when a sync
 * starts after the check.
 *
 * An "updates available" notice, not an alarm: a dot in the module's accent
 * and a count in muted text, the way an app says there is something new to
 * pull in. Red (--danger) is for failures, and nothing here has failed.
 */
export function LibraryChangesMarker({ count }: { count: number }) {
  if (count <= 0) return null;
  const label = `${count} file${count === 1 ? "" : "s"} changed in SharePoint since the last index`;
  return (
    <Link
      href="/knowledge-base/admin#library-changes"
      title={label}
      aria-label={label}
      data-testid="kb-library-changes-marker"
      className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] px-2 py-0.5 text-xs text-[var(--muted)] hover:text-[var(--foreground)]"
    >
      <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-[var(--module-accent)]" />
      {count > 99 ? "99+" : count} to index
    </Link>
  );
}
