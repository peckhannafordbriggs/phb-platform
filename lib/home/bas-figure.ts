import { formatMinutes } from "@/app/(modules)/bas/health-client";
import type { Figure } from "./service";

/**
 * The BAS card's figure: the STATE as the headline, and how fresh the data is
 * underneath.
 *
 * "No points at risk" or "3 points at risk" is the number this module exists
 * to answer, so it is the big text. It used to be the small line under a
 * headroom figure - "2.2 h headroom across 24 of 30 points, 6 not full yet" -
 * which put the detail above the verdict, and headroom belongs on Collection
 * Health where the per-point breakdown behind it is. The count is the
 * service's `pointsAtRisk`, decided by the one at-risk predicate
 * (lib/modules/bas/types.ts), so this card and the hero tile cannot disagree;
 * a point with an unknown horizon is in it, because unknown is not safe.
 *
 * Above zero the figure carries `alarm`, and the card marks it red: the tile
 * may never look calmer than Collection Health does.
 *
 * The small line is the age of the newest reading, from the same total the
 * "Since newest reading" tile shows. `null` there means no readings at all,
 * which is said as such and never as a healthy zero.
 *
 * Its own module, with no import of the auth chain, so
 * tests/bas-quiet-ui.test.tsx can drive it at zero and at one and read the
 * rendered text without a session.
 */
export function basFigure(totals: {
  pointsAtRisk: number;
  minutesSinceNewestReading: number | null;
}): Figure {
  const atRisk = totals.pointsAtRisk;
  const status = newestReadingStatus(totals.minutesSinceNewestReading);

  if (atRisk === 0) {
    return { state: "none", value: "No points at risk", status };
  }
  return {
    state: "ok",
    // "of data loss" (2026-11-20): the figure counts a real roll risk only,
    // since the history-size-unknown points left it for a muted line of
    // their own, and the words say which question the number answers.
    value: atRisk === 1 ? "1 point at risk of data loss" : `${atRisk} points at risk of data loss`,
    status,
    alarm: true,
  };
}

/**
 * The small line on its own: how old the newest reading is.
 *
 * Split out (2026-12-07) because a Projects card for a BAS user who is not a
 * module admin shows this line and no figure above it, and the two cards must
 * say it in the same words. `basFigure` calls this; nothing about the Home
 * tile or the admin's card changed.
 */
export function newestReadingStatus(minutesSinceNewestReading: number | null): string {
  return minutesSinceNewestReading === null
    ? "No readings yet"
    : `newest reading ${formatMinutes(minutesSinceNewestReading)} ago`;
}

/**
 * The Home card's figure for a BAS user who is NOT a module admin
 * (2026-12-07): how old the newest reading is, and nothing about risk.
 *
 * It takes the age and nothing else, so it cannot say anything about risk:
 * there is no count in its arguments to word. The headline is the age itself -
 * "4 min" over "since the newest reading", the name Collection Health's own
 * tile gives the same number - so a building that stopped reporting reads
 * "13.0 days" in the card's largest type. That is what keeps the rule that a
 * card may never look calmer than the screen behind it: the card makes no
 * health claim at all, and the one fact it states is the one a stale building
 * cannot hide. It never says "No points at risk" - a reader who cannot open
 * Collection Health could not check it.
 *
 * `null` is no readings at all, said as such and never as a healthy zero.
 */
export function basFreshnessFigure(minutesSinceNewestReading: number | null): Figure {
  if (minutesSinceNewestReading === null) {
    return { state: "none", value: "No readings yet", status: "Nothing has been collected so far" };
  }
  return {
    state: "ok",
    value: formatMinutes(minutesSinceNewestReading),
    status: "since the newest reading",
  };
}
