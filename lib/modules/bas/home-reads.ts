import { Prisma } from "@/lib/generated/prisma/client";
import type { Viewer } from "@/lib/authz";
import { basSiteScope, siteFilter } from "./service";
import { BAS_CARD_READ_LIMIT, timedRead } from "./timed-read";

/**
 * What Home reads from Building Automation, and nothing more (2026-12-10).
 *
 * Until this file Home called `getCollectionHealth` - the whole Collection
 * Health screen, sixteen statements - twice on every page load: once to take
 * ONE number from it for the card (the newest reading's age), and once, for a
 * module admin, to count the rows of ONE of its lists (the recorded gaps
 * detected since the person was last here). Since 2026-12-10 the card shows
 * the age and nothing about risk, for everybody, so nothing else the screen
 * computes reaches Home at all.
 *
 * Each of the two is now one statement that answers exactly what Home shows.
 *
 * BOTH ARE A CARD'S READ (timed-read.ts): 5 seconds, PostgreSQL stopping at
 * 4.5, and Home's callers catch the failure - the card says the figure is
 * unavailable and the line is left out, while the rest of Home is drawn. Each
 * writes its `bas.route_timing` line under the label it is given.
 *
 * THE NUMBERS ARE THE ONES HOME SHOWED BEFORE, by construction and by test
 * (tests/bas-read-limits.test.ts holds each to `getCollectionHealth`):
 *
 *   The age is Collection Health's "Since newest reading" tile - `now()` less
 *   the newest `bas_readings.ts` among the points of the buildings the viewer
 *   may see. The tile's statement finds that by counting and scanning every
 *   reading; this one asks each point for its newest reading through the
 *   primary key (point_id, ts), one index probe per point, and takes the
 *   newest of those. The same maximum, without reading the table.
 *
 *   The gap count is over the list Collection Health shows - the newest 100
 *   recorded gaps by start - and counts those detected after `since`. The cap
 *   of 100 is that list's, kept so the line says what it said before: if more
 *   than 100 gaps are recorded, a gap that started before the newest 100 is
 *   not counted however recently it was detected. Reported to the owner, not
 *   decided here.
 */

/** Collection Health's cap on its recorded-gaps list (DATA_GAPS_LIMIT in service.ts). */
export const HOME_GAPS_LIST_LIMIT = 100;

/**
 * Minutes since the newest reading in the buildings this viewer may see, or
 * null when there is no reading at all. One statement.
 */
export async function getNewestReadingAge(
  viewer: Viewer,
  read: { route: string },
): Promise<number | null> {
  const { entitled } = await basSiteScope(viewer);

  return timedRead({ route: read.route, limit: BAS_CARD_READ_LIMIT }, async (tx, section) => {
    const rows = await section("newest_reading", () => tx.$queryRaw<Array<{ minutes_since: number | null }>>`
      SELECT (EXTRACT(EPOCH FROM (now() - max(newest.ts))) / 60.0)::float8 AS minutes_since
      FROM bas_points p
      JOIN bas_stations st USING (station_id)
      -- One backward probe of the primary key per point. max() over a single
      -- point_id is an index scan with LIMIT 1; over the whole table it would
      -- be a scan of every reading, which is what this replaces.
      CROSS JOIN LATERAL (
        SELECT max(r.ts) AS ts FROM bas_readings r WHERE r.point_id = p.point_id
      ) newest
      WHERE ${siteFilter(entitled, Prisma.sql`st.site_id`)}
    `);
    return rows[0]?.minutes_since ?? null;
  });
}

/**
 * How many of the recorded gaps Collection Health lists were detected after
 * `since`. One statement. See the file comment for the cap.
 */
export async function countGapsDetectedSince(
  viewer: Viewer,
  since: Date,
  read: { route: string },
): Promise<number> {
  const { entitled } = await basSiteScope(viewer);

  return timedRead({ route: read.route, limit: BAS_CARD_READ_LIMIT }, async (tx, section) => {
    const rows = await section("new_gaps", () => tx.$queryRaw<Array<{ fresh: number }>>`
      -- To the millisecond, as the comparison Home made in JavaScript was.
      SELECT count(*) FILTER (
               WHERE date_trunc('milliseconds', listed.detected_at) > ${since}
             )::int AS fresh
      FROM (
        SELECT g.detected_at
        FROM bas_data_gaps g
        JOIN bas_points p USING (point_id)
        JOIN bas_stations st USING (station_id)
        WHERE ${siteFilter(entitled, Prisma.sql`st.site_id`)}
        ORDER BY g.gap_start DESC
        LIMIT ${HOME_GAPS_LIST_LIMIT}
      ) listed
    `);
    return rows[0]?.fresh ?? 0;
  });
}
