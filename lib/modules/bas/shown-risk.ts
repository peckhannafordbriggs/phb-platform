import { Prisma } from "@/lib/generated/prisma/client";

/**
 * The health view AS THE PLATFORM'S SCREENS READ IT.
 *
 * `bas_v_collection_health` with one more column, `shown_risk`, which every
 * platform query that decides or shows a point's risk reads.
 *
 * SINCE 2026-12-09 `shown_risk` IS THE VIEW'S OWN `roll_risk`, renamed and
 * nothing else. From 2026-12-07 until then this relation replaced the view's
 * risk for a point the automatic pass had hidden as stopped or empty at the
 * station - `stopped_at_station` / `empty_at_station` where the view said
 * `data_lost` / `never_collected` - which meant the screens and everything
 * else that reads the view (Analyze's SQL, the read-only role, Grafana,
 * healthcheck.py) gave two answers about the same point. The
 * `20261209150000_bas_data_lost_needs_evidence` migration moved that test
 * into the view, word for word: the platform has the point hidden for that
 * reason AND the checkpoint's newest record is still the one it was hidden on
 * (`stopped_since`), or there is still no record. So the status still cannot
 * outlive the fact, and there is one answer.
 *
 * WHY THE RELATION STAYS. It is the one name the two services read, and
 * tests/bas-at-risk-predicate.test.ts fails on a `roll_risk` read anywhere
 * else in them. If a screen ever again needs to read a point differently
 * from the view, this is the one place that would say so - and a service
 * reading the view's column directly would be the 2026-09-18 two-definitions
 * defect waiting for that day.
 *
 * Use it as `FROM ${HEALTH_AS_SHOWN} h`. A plain subquery the planner
 * flattens: a filter on `h.site_id` or `h.point_id` reaches the view exactly
 * as before.
 */
export const HEALTH_AS_SHOWN = Prisma.sql`(
  SELECT hv.*, hv.roll_risk AS shown_risk
    FROM bas_v_collection_health hv
)`;
