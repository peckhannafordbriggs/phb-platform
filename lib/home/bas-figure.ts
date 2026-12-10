import { formatMinutes } from "@/app/(modules)/bas/health-client";
import { COLLECTOR_SILENT_AFTER_MINUTES } from "@/lib/alerts/thresholds";
import type { Figure } from "./service";

/**
 * What Home's Building Automation card and a Projects card say about
 * collection: HOW OLD THE NEWEST READING IS, and nothing about risk.
 *
 * NO "POINTS AT RISK" ON EITHER PAGE (2026-12-10). Until that day a BAS
 * module admin's card led with "No points at risk" / "N points at risk of
 * data loss" (`basFigure`, deleted with this change), and everyone else's
 * carried the age alone. The at-risk figure was taken off Home and Projects
 * by the owner's decision: it is Collection Health's, where the per-point
 * breakdown behind it is, and it is shown there alone. Every BAS user now
 * gets the card a non-admin got, and nothing in this file takes a count of
 * anything - only an age - so it cannot word a risk.
 *
 * WHAT KEEPS A CARD FROM LOOKING CALMER THAN THE SYSTEM: THE STALE MARK. A
 * newest reading more than an hour old is marked on the card, in the app's
 * one warning style for a filled card (a maroon box around the words, never
 * a recoloured fill). The threshold is the collector-silent alert's own
 * number, imported, not retyped - four missed passes of a collector that
 * syncs every fifteen minutes - so the card and the email agree about when
 * quiet has become silence.
 *
 * Its own module, with no import of the auth chain, so a test can drive it
 * and read the rendered text without a session.
 */

/** Minutes after which the newest reading is marked as stale. The alert's number. */
export const NEWEST_READING_STALE_AFTER_MINUTES = COLLECTOR_SILENT_AFTER_MINUTES;

/**
 * Past the line, and only past it: exactly sixty minutes is not stale. No
 * readings at all (`null`) is not "stale" either - it is said in its own
 * words, "No readings yet", and never dressed as an old reading.
 */
export function newestReadingIsStale(minutesSinceNewestReading: number | null): boolean {
  return (
    minutesSinceNewestReading !== null &&
    minutesSinceNewestReading > NEWEST_READING_STALE_AFTER_MINUTES
  );
}

/**
 * A Projects card's one line about collection while the reading is fresh:
 * "newest reading 4 min ago", or "No readings yet".
 */
export function newestReadingStatus(minutesSinceNewestReading: number | null): string {
  return minutesSinceNewestReading === null
    ? "No readings yet"
    : `newest reading ${formatMinutes(minutesSinceNewestReading)} ago`;
}

/**
 * The same line once the reading is stale, for the mark: "No new readings
 * for 2 h 5 min", "No new readings for 13.0 days". The age in plain words,
 * from the same number and the same formatter as the fresh line.
 */
export function staleReadingWarning(minutesSinceNewestReading: number): string {
  return `No new readings for ${formatMinutes(minutesSinceNewestReading)}`;
}

/**
 * The Home card's figure, for every BAS user: the age itself as the
 * headline - "4 min" over "since the newest reading", the name Collection
 * Health's own tile gives the same number - so a building that stopped
 * reporting reads "13.0 days" in the card's largest type.
 *
 * Past the stale line the figure carries `alarm`, and the card boxes the
 * age in maroon (FigureBlock). It never says "No points at risk": the card
 * makes no health claim at all, and the one fact it states is the one a
 * stale building cannot hide.
 *
 * `null` is no readings at all, said as such and never as a healthy zero.
 */
export function basFreshnessFigure(minutesSinceNewestReading: number | null): Figure {
  if (minutesSinceNewestReading === null) {
    return { state: "none", value: "No readings yet", status: "Nothing has been collected so far" };
  }
  const figure = {
    state: "ok" as const,
    value: formatMinutes(minutesSinceNewestReading),
    status: "since the newest reading",
  };
  return newestReadingIsStale(minutesSinceNewestReading) ? { ...figure, alarm: true } : figure;
}
