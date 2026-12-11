import { Prisma } from "@/lib/generated/prisma/client";

/**
 * ABOUT how many rows a table holds, from PostgreSQL's own statistics, as a
 * scalar SQL expression (2026-12-11). It reads the catalog and never the table.
 *
 * WHY IT EXISTS. Collection Health's "Total readings" tile was `count(*)` over
 * every row of `bas_readings` on every load: 2.9 seconds warm and 6.0 seconds
 * cold in production (the timing line, reported 2026-12-11), 70 to 80 percent
 * of the page, for a number nobody acts on to the last digit. Nothing the
 * platform or the collector maintains gives that count exactly (the search is
 * in runbook.md, *Collection Health's Total readings says "about", or the
 * tile is not there*), so the tile shows this instead and says "about".
 *
 * WHAT IT IS. The planner's own estimate, by the planner's own arithmetic:
 *
 *   rows per page when the table was last analysed or vacuumed
 *     (pg_class.reltuples / pg_class.relpages)
 *   x the pages the table has on disk NOW (pg_relation_size / block_size)
 *
 * Scaling by today's pages is what keeps it close between two ANALYZEs on a
 * table that only grows: `reltuples` alone stands still until autovacuum next
 * visits, the density barely moves. It is the number `EXPLAIN SELECT * FROM
 * <table>` prints as `rows=`, and tests/bas-health-reading-totals.test.ts
 * holds it to that.
 *
 * NULL, NEVER A GUESS, when the statistics cannot say:
 *
 *   - `reltuples` is -1: the table has never been analysed or vacuumed (a
 *     database just restored from a dump, until autovacuum's first visit);
 *   - the table was analysed while empty (`relpages` 0) and has pages now:
 *     there is no density to scale.
 *
 * An analysed table with no pages on disk is 0, which is not a guess.
 *
 * PARTITIONS. `bas_readings` is one ordinary table today. If it is ever
 * partitioned, the parent holds no rows and no pages of its own, so the
 * estimate is summed over the LEAVES - an ordinary table being its own one
 * leaf (`pg_partition_tree` returns nothing at all for one, which the first
 * draft of this found out by returning NULL). One leaf that cannot say makes
 * the whole answer NULL: a sum that silently left a partition out would be a
 * smaller number with nothing saying so.
 *
 * HOW IT CAN BE WRONG, and by how much. It is the density at the last ANALYZE
 * or VACUUM applied to today's size, so it drifts with anything that changes
 * rows-per-page since then: rows deleted and not yet vacuumed still occupy
 * their pages (a point merge that drops duplicates; a deleted point's
 * cascade), and a run of unusually wide or narrow rows moves the average. On
 * the development copy of the real data (2026-12-11) it read 86,942 against a
 * count of 87,100 - 0.2 percent. The screen rounds to two figures and says
 * "about"; do not put it anywhere that needs the count.
 *
 * `relation` is a table name, resolved through the search path exactly as an
 * unqualified name in a FROM clause is. It is a bound parameter, never
 * spliced: `$1::regclass`.
 */
export function tableRowEstimate(relation: string): Prisma.Sql {
  return Prisma.sql`(
    SELECT CASE WHEN count(*) = count(leaf.estimate) THEN sum(leaf.estimate) END
      FROM (
        SELECT CASE
                 WHEN c.reltuples < 0 THEN NULL
                 WHEN c.relpages > 0 THEN
                   c.reltuples::float8 / c.relpages
                     * (pg_relation_size(c.oid) / current_setting('block_size')::bigint)
                 WHEN pg_relation_size(c.oid) = 0 THEN 0
                 ELSE NULL
               END AS estimate
          FROM (
            -- An ordinary table is its own one leaf...
            SELECT ${relation}::regclass::oid AS relid
            UNION
            -- ...and a partitioned one is its leaf partitions. The parent
            -- itself (relkind 'p') is dropped by the join below.
            SELECT t.relid::oid
              FROM pg_partition_tree(${relation}::regclass) t
             WHERE t.isleaf
          ) member
          JOIN pg_class c ON c.oid = member.relid AND c.relkind <> 'p'
      ) leaf
  )::float8`;
}
