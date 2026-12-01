import type { CSSProperties, ReactNode } from "react";

/** One screen tall, bled into main's padding. The body scrolls, not the document. */
const SCREEN = "-mx-8 -my-8 flex h-dvh flex-col";

/**
 * Bled into main's padding, with the vertical half put back as the frame's own
 * padding: the ground is content-box, so that padding is what carries it to
 * main's last pixel on a page shorter than the window.
 */
const PAGE = "-mx-8 -my-8 py-8";

/** The header column: 88rem, padding inside the cap. */
const HEADER_COLUMN = "mx-auto w-full max-w-[88rem] px-8";

/**
 * The frame a module screen sits in: a header column and a body column, both
 * centred, both capped at 88rem (2026-12-01).
 *
 * Lifted from Freeze Protection's shell, which drew it for itself, as Cost
 * Intelligence still does in its own copy. The values are theirs, unchanged:
 *
 *   - The HEADER column is 88rem with its 2rem padding INSIDE the cap, so the
 *     title, the rule under it, the blurb, the tab row and the actions sit in
 *     84rem. The rule stops at the column's edges.
 *   - The BODY column is 88rem with its 2rem padding OUTSIDE the cap, so on a
 *     window wide enough for the cap to bite the body is 2rem wider than the
 *     header on each side. Below that width both columns are the window less
 *     the sidebar and 2rem a side, and they coincide.
 *   - 2rem above the header, 1.5rem between the header and the body, 2rem
 *     under the body.
 *
 * Capped because a screen stretched edge to edge on a wide monitor puts a
 * label and its number a foot apart. One cap for every module, because a
 * header that moves when you change module reads as a different product.
 *
 * Three ways the screen scrolls, one geometry:
 *
 *   - `body`  One screen tall; the header stays put and the body column
 *             scrolls. Freeze Protection.
 *   - `fill`  One screen tall; the body column is exactly the height left
 *             under the header, so a workspace that is `h-full` with panes
 *             scrolling on their own fills it. Change Orders.
 *   - `page`  The document scrolls, header and all. For screens that scroll
 *             the window themselves - Building Automation's Analyze thread
 *             reads `window.scrollY` - and would break inside a scroller.
 *
 * `ground` is the tinted `.dashboard-ground` (app/globals.css). Every frame
 * bleeds into `<main>`'s 2rem padding with -mx-8 -my-8 whether or not it is
 * tinted, so the columns land in the same place either way; a screen that
 * never had the tint keeps the flat page by passing `ground={false}`.
 *
 * Colour is the caller's: `style` carries a module's accent scope when its
 * whole page should read `--module-accent`, and is left off when only the
 * header should (the header sets its own).
 */
export function PageFrame({
  header,
  scroll = "body",
  ground = true,
  style,
  className,
  children,
}: {
  /** The module header, with its tab bar inside it. */
  header: ReactNode;
  scroll?: "body" | "fill" | "page";
  ground?: boolean;
  /** On the outermost element, e.g. a module's accent scope. */
  style?: CSSProperties;
  /** Added to the outermost element's classes. */
  className?: string;
  children?: ReactNode;
}) {
  const outer = (frame: string) => [ground ? "dashboard-ground" : "", frame, className ?? ""].filter(Boolean).join(" ");

  if (scroll === "page") {
    return (
      <div className={outer(PAGE)} style={style}>
        {/*
          Not `relative`, unlike the one-screen column below. Measured on
          Building Automation's Settings and Point Explorer (2026-12-01): with
          the column positioned, the title, blurb and tabs rendered with
          greyscale rather than subpixel antialiasing - every glyph a few
          levels different, nothing moved - and without it the screens were
          pixel-identical to before. Chromium puts a positioned element on a
          layer of its own when content near it is composited; which content
          on those two pages does it was not pinned down. Nothing in a header
          here is anchored to the column, so the position bought nothing.
        */}
        <div className={HEADER_COLUMN}>{header}</div>
        <div className="px-8 pt-6">
          <div className="mx-auto max-w-[88rem]">{children}</div>
        </div>
      </div>
    );
  }

  return (
    <div className={outer(SCREEN)} style={style}>
      <div className={`relative ${HEADER_COLUMN} shrink-0 pt-8`}>{header}</div>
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
