import type { CSSProperties, ReactNode } from "react";

/**
 * The frame a module screen sits in: a header column and a body column, both
 * centred and capped at 88rem (2026-12-01).
 *
 * Lifted from Freeze Protection's shell, which drew it for itself (Cost
 * Intelligence still draws the same values in its own copy). The values are
 * Freeze Protection's, unchanged:
 *
 *   - The HEADER column is 88rem with its 2rem padding INSIDE the cap, so the
 *     title, the rule, the blurb, the tab row and its actions sit in 84rem and
 *     the rule stops at the column's edges.
 *   - The BODY column is 88rem with its 2rem padding OUTSIDE the cap, so once
 *     the window is wide enough for the cap to bite (about 1,712 px with the
 *     sidebar) the body is 2rem wider than the header on each side. Narrower
 *     than that the two coincide: the window less the sidebar and 2rem a side.
 *   - 2rem above the header, 1.5rem between the header and the body, 2rem
 *     under the body.
 *
 * Every frame bleeds into `<main>`'s 2rem padding (-mx-8 -my-8) and puts it
 * back itself, so the columns land in the same place whatever the screen
 * draws behind them. A tinted ground, a module's accent scope and any other
 * page-wide class are the caller's, through `className` and `style`: the kit
 * knows no colour and no module.
 *
 * Three ways a screen scrolls, one geometry:
 *
 *   - `body`  One screen tall. The header stays put and the body column
 *             scrolls. Freeze Protection.
 *   - `fill`  One screen tall. The body column is exactly the height left
 *             under the header and does not scroll, for a workspace that is
 *             `h-full` with panes that scroll on their own. Change Orders.
 *   - `page`  The document scrolls, header and all. Building Automation, whose
 *             screens have always scrolled the window and are not rebuilt to
 *             scroll inside a box.
 *
 * Only the one-screen header column is `relative`, as Freeze Protection's
 * always was. In the `page` frame nothing in the header is anchored to its
 * column, and Chromium puts a positioned element over composited content on
 * a layer of its own, which changes how its text is antialiased.
 */
export function PageFrame({
  header,
  scroll = "body",
  className,
  style,
  children,
}: {
  /** The module header, with its tab bar inside it. */
  header: ReactNode;
  scroll?: "body" | "fill" | "page";
  /** Added to the outermost element, e.g. a tinted ground. */
  className?: string;
  /** On the outermost element, e.g. a module's accent scope. */
  style?: CSSProperties;
  children?: ReactNode;
}) {
  const outer = (frame: string) => (className ? `${className} ${frame}` : frame);

  if (scroll === "page") {
    return (
      <div className={outer("-mx-8 -my-8 py-8")} style={style}>
        <div className="mx-auto w-full max-w-[88rem] px-8">{header}</div>
        <div className="px-8 pt-6">
          <div className="mx-auto max-w-[88rem]">{children}</div>
        </div>
      </div>
    );
  }

  return (
    <div className={outer("-mx-8 -my-8 flex h-dvh flex-col")} style={style}>
      <div className="relative mx-auto w-full max-w-[88rem] shrink-0 px-8 pt-8">{header}</div>
      {scroll === "fill" ? (
        <div className="min-h-0 flex-1 px-8 pb-8 pt-6">
          <div className="mx-auto h-full max-w-[88rem]">{children}</div>
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto px-8 pb-8 pt-6">
          <div className="mx-auto flex min-h-full max-w-[88rem] flex-col">{children}</div>
        </div>
      )}
    </div>
  );
}
