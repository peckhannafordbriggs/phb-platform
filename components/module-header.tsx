import { moduleAccentStyle } from "@/lib/module-accent";

/**
 * The header every module screen opens with.
 *
 * Three jobs, and the third is the one that matters:
 *
 *   1. Names the module, in Archivo - signage rather than prose.
 *   2. Carries the module's diamond in the module's own colour, which is the
 *      same shape and the same colour as the active item in the sidebar. Those
 *      two marks agreeing is what makes the colour mean "which system am I in"
 *      rather than "somebody liked red".
 *   3. Publishes `--module-accent` and `--module-accent-ink` to everything
 *      inside it. A control that needs the module's colour - a Send button, a
 *      chart line - reads the variable and never learns which module it is in.
 *
 * The colour comes from lib/module-accent.ts, keyed on the module key. That is a
 * lookup with no authority: a key it does not know still gets a colour, and the
 * worst case is the wrong one.
 */
export function ModuleHeader({
  moduleKey,
  title,
  blurb,
  accent,
  children,
  compact,
}: {
  moduleKey: string;
  title: string;
  /** One line. Longer than that belongs on the screen, not in its header. */
  blurb?: string;
  /**
   * A platform screen's own colour, in place of the module lookup (2026-11-13).
   * Admin is not a module and has no key in lib/module-accent.ts; it wears the
   * chrome purple by name. Used as fill and ink both, so only a value that
   * clears AA as text belongs here - purple does, at 8.65.
   */
  accent?: string;
  /** Tabs, or anything else that belongs to the header rather than the page. */
  children?: React.ReactNode;
  /**
   * The blurb on the title's own row, one line, cut with an ellipsis and
   * whole on hover, and the tabs closer under the hairline (2026-12-01).
   * For a screen whose content needs the height - Change Orders' reading
   * panes, where the three-line description cost the email body ~90 px at a
   * laptop window. Off by default: every other module renders as before.
   */
  compact?: boolean;
}) {
  const style =
    accent !== undefined
      ? ({ "--module-accent": accent, "--module-accent-ink": accent } as React.CSSProperties)
      : moduleAccentStyle(moduleKey);
  const hasBlurb = blurb !== undefined && blurb.length > 0;
  // Compact adds classes and never changes the default's: every header drawn
  // without it renders byte for byte as before (tests/module-header.test.tsx).
  const isCompact = compact === true;

  return (
    <header className="shrink-0" style={style}>
      <div className={isCompact ? "flex min-w-0 items-center gap-2.5" : "flex items-center gap-2.5"}>
        <span
          className="diamond diamond--filled"
          style={{ color: "var(--module-accent)" }}
          aria-hidden="true"
        />
        {/* Compact keeps the title whole and lets the blurb beside it give way. */}
        <h1
          className={
            (isCompact ? "shrink-0 " : "") +
            "font-display text-[1.0625rem] font-semibold uppercase tracking-[0.06em]"
          }
        >
          {title}
        </h1>
        {/*
          The cut is visual only: the whole sentence is in the markup, so a
          screen reader reads all of it, and the title attribute shows it on
          hover.
        */}
        {isCompact && hasBlurb && (
          <p
            data-testid="module-blurb"
            className="ml-1 min-w-0 truncate border-l border-[var(--border)] pl-3 text-sm text-[var(--muted)]"
            title={blurb}
          >
            {blurb}
          </p>
        )}
      </div>

      {/*
        A hairline in the module's colour, then the page. Two pixels of accent
        rather than a filled bar: the brief's rule is that saturated colour is
        for state and identity and never for filling areas, and a coloured band
        across the top of a dense screen is filling an area.
      */}
      <div
        className={(isCompact ? "mt-1.5" : "mt-2") + " h-px w-full"}
        style={{ background: "var(--module-accent)" }}
        aria-hidden="true"
      />

      {/* An empty blurb renders nothing rather than an empty paragraph's margin. */}
      {!isCompact && hasBlurb && (
        <p className="mt-3 max-w-3xl text-sm text-[var(--muted)]">{blurb}</p>
      )}

      {children}
    </header>
  );
}
