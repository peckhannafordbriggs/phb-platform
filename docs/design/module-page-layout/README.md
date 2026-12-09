# Module page frame - captures (2026-12-01)

Change Orders and Building Automation on Freeze Protection's page frame, now
the kit's `PageFrame` (`components/ui/PageFrame.tsx`).

Captured with Playwright's Chromium against a dev server on a scratch
database: real BAS rows copied from a development database (station
credentials left out), three synthetic Freeze Protection projects, and
Change Orders answered inside the browser from **synthetic** fixtures - no
mailbox was read and no real mail appears here. Widths are the window
(viewport) width; the sidebar is 240 px of it. Full-page captures.
Palette-compressed for size; every measurement below was taken from the
uncompressed captures with `getBoundingClientRect()`.

`before/` holds a capture only where before and after differ. Where only
`after/` has a file, the before capture was byte-identical, apart from the
point page's "as of hh:mm" clock.

## Where the columns are (CSS px from the window's left edge)

| Window | Module | Title starts | Rule | Body column |
|---|---|---|---|---|
| 1600 | Freeze Protection | 290 | 272 - 1568 | 272 - 1568 |
| 1600 | Change Orders (before and after) | 290 | 272 - 1568 | 272 - 1568 |
| 1600 | Building Automation (before and after) | 290 | 272 - 1568 | 272 - 1568 |
| 1920 | Freeze Protection | 426 | 408 - 1752 | 376 - 1784 |
| 1920 | Change Orders, before | 290 | 272 - 1888 | 272 - 1888 |
| 1920 | Change Orders, after | 426 | 408 - 1752 | 376 - 1784 |
| 1920 | Building Automation, before | 290 | 272 - 1888 | 272 - 1888 |
| 1920 | Building Automation, after (every screen, both sub-bars) | 426 | 408 - 1752 | 376 - 1784 |
| 1920 | Cost Intelligence (reference, unchanged) | 426 | 408 - 1752 | 376 - 1784 |
| 1600 | Knowledge Base (reference, unchanged) | 426 | 408 - 1432 | 408 - 1432 |
| 1600 | Admin (reference, unchanged) | 290 | 272 - 1568 | 272 - 1568 |

At 1600 px nothing moves horizontally: the 88rem cap bites only on a window
wider than about 1,712 px. The one change visible at 1600, 1280 and 390 is
Change Orders' panes starting 7 px lower (1.5rem under the tabs, Freeze
Protection's gap, where the page had 1rem).

## Files

- `after/fp-1600.png`, `after/fp-1920.png` - the reference, byte-identical
  before and after at 390, 1280, 1600 and 1920 px (Freeze Protection now
  draws through the kit frame).
- `before/` and `after/co-mailbox-*.png`, `co-review-*.png` - Change Orders.
- `before/` and `after/bas-projects-1920.png`, `bas-point-1920.png` - BAS where
  the change shows; `after/bas-*-1600|1280|390.png` - BAS at the widths where
  it does not.
- At 390 px every module, Freeze Protection included, has 86 px of content
  beside the 240 px sidebar; that is the platform shell, unchanged here.
