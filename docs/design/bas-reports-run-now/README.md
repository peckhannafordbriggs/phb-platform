# One Run now, and the two buttons after a save (2026-12-07)

Captures for the pull request that replaced the Run now button on every
Scheduled row with one button in the bar, and added *Activate* and
*Activate and run now* to the bar after a save.

| File | What it shows |
|---|---|
| `run-now-menu-open.png` | Scheduled. *New report* (secondary) and the red *Run now* at the right of the bar; the list open, nothing ticked, *Run selected (0)* greyed. A paused report and a draft are listed; the report with no question and the one with a run queued are greyed with the reason; somebody else's report names its owner (the viewer is a module admin). |
| `run-now-menu-selected.png` | *Select all* ticked: the four that can start are ticked, the two that cannot are not, *Run selected (4)*. |
| `run-now-notice.png` | After *Run selected*. One of the four was started from another tab in between, so the server refused it: *3 reports started. 1 did not start:* with the report and the reason. The three that started show *Queued just now* in the list beneath, which reloaded. No row has a Run now. |
| `reports-header.png` | Reports → Reports: the same red *Run now* at the right of the bar, and the runs just queued. |
| `after-save-two-buttons.png` | The editor of a draft after *Save changes*: *Activate* (secondary) and the red *Activate and run now* at the right of the bar, the page scrolled back to the top, *Saved.* |
| `after-activate.png` | After *Activate*: the report is Active, the notice gives its next run in the building's zone and in UTC, and the two buttons are gone. |

## How they were taken

A dev server of the branch (`npx next dev -p 3100`) against a throwaway
database on a `pgvector/pgvector:pg17` container - migrated with `prisma
migrate deploy`, seeded through the service (`createReport`,
`changeReportState`, `enqueueRun`) with two buildings, six reports and two
made-up employees - and Playwright's Chromium at 1440x900, signed in with a
session cookie minted for the seeded employee. Every state is reached by
clicking: the menu by its button, the notice by *Run selected*, the two
buttons by *Save changes*. Nothing in them is from production, and the
names are invented.

The refusal in `run-now-notice.png` was produced the way it happens: with
the list open and four reports ticked, a second request (the page's own
`fetch` to `POST /api/modules/bas/reports/run-now`) started one of them, and
*Run selected* was pressed after.
