# Change Orders and Building Automation on Freeze Protection's page frame (2026-12-01)

Captures for the PR that moved both modules onto `components/ui/PageFrame.tsx`.

## How they were taken

- Headless Chromium through Playwright, device scale 1, a signed-in session
  cookie minted locally. Viewports 1920 x 1000, 1600 x 1000, 1280 x 1000 and
  390 x 844. Each file is the first screen of the page (the header and the top
  of the body), cropped from a full-page capture.
- **Before** is `main` at `7899cfe`, served from a detached worktree; **after**
  is this branch. Both ran against ONE scratch database: every migration on
  `main`, filled with the local development database's BAS rows (the office
  and lab stations, their readings and report runs) and five invented Freeze
  Protection projects.
- Change Orders' mail and Needs Review API was answered inside the browser
  from invented fixtures: every subject `ZZTEST`, every address
  `example.invalid`. No request reached Graph or SharePoint, and no real
  message is in any file here.
- A file named `<screen>-<width>.png` with no `-before` / `-after` suffix
  stands for both: the two captures were byte-identical.

## What the pixels say

| Screen | 1920 | 1600 | 1280 | 390 |
|---|---|---|---|---|
| Freeze Protection (reference) | identical | identical | identical | identical |
| Change Orders - Mailbox | moved to the columns | panes 8 px lower | panes 8 px lower | panes 8 px lower |
| Change Orders - Needs Review | moved to the columns | panes 8 px lower | panes 8 px lower | panes 8 px lower |
| BAS - Projects | moved to the columns | identical | identical | identical |
| BAS - Point Explorer | moved to the columns | the clock line only | the clock line only | identical in the first screen |
| BAS - Reports | moved to the columns | identical | identical | identical |
| BAS - Settings | moved to the columns | 5 pixels, one level | identical | identical |

"Panes 8 px lower": the body now starts 1.5rem under the header, Freeze
Protection's gap, where Change Orders had 1rem. The header is pixel-identical
there. "The clock line": Point Explorer prints the time the page was drawn
(13:34 against 13:53). Cost Intelligence, Knowledge Base and Admin were
captured at 1920 and 1600 before and after as well: identical, except Admin
at 1600 with 82 pixels one level apart - its code is not touched by this
change, so that is the renderer.

At 1600 px and narrower the 88rem cap does not bite (88rem plus the 15rem
sidebar and 2rem a side needs a window of about 1650 px), which is why nothing
moves there.

## Measured positions (px from the window's left edge)

| | 1920: title text | 1920: rule | 1920: body | 1600: title text | 1600: rule | 1600: body |
|---|---|---|---|---|---|---|
| Freeze Protection | 426 | 408 - 1752 | 376 - 1784 | 290 | 272 - 1568 | 272 - 1568 |
| Change Orders, before | 290 | 272 - 1888 | 272 - 1888 | 290 | 272 - 1568 | 272 - 1568 |
| Change Orders, after | 426 | 408 - 1752 | 376 - 1784 | 290 | 272 - 1568 | 272 - 1568 |
| Building Automation, before | 290 | 272 - 1888 | 272 - 1888 | 290 | 272 - 1568 | 272 - 1568 |
| Building Automation, after | 426 | 408 - 1752 | 376 - 1784 | 290 | 272 - 1568 | 272 - 1568 |

The diamond's box starts 1.7 px left of the rule (406.3 at 1920, 270.3 at
1600) on every module: it is a rotated square. Every Building Automation route
measured the same, the sub-bars included (Reports, Scheduled, Questions,
Usage, Recently deleted, the editor, a run page, Settings, Settings - Usage,
Collection Health, Analyze, Point Explorer, Projects); none scrolls sideways at
1920 or 1600.
