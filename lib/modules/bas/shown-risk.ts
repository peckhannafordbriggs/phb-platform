import { Prisma } from "@/lib/generated/prisma/client";
import { EMPTY_AT_STATION, STOPPED_AT_STATION } from "./stopped-points";

/**
 * The health view AS THE PLATFORM'S SCREENS READ IT (2026-12-07).
 *
 * `bas_v_collection_health` with one more column, `shown_risk`: the view's
 * own `roll_risk`, except for a point the automatic pass has hidden because
 * its history stopped, or is empty, at the station - which reads
 * `stopped_at_station` / `empty_at_station` instead of `data_lost` /
 * `never_collected`.
 *
 * THE ONE PLACE the view's risk is replaced. Every platform query that
 * decides or shows a point's risk reads `shown_risk` from this relation, and
 * tests/bas-at-risk-predicate.test.ts fails on a `roll_risk` read anywhere
 * else in the two services - a screen reading the view's column directly
 * would count a stopped point at risk beside a tile that does not.
 *
 * THE STATUS CANNOT OUTLIVE THE FACT. The mark alone is not enough:
 *
 *   - stopped: the checkpoint's newest record must still be the very record
 *     the point was hidden on (`stopped_since`). The moment the collector
 *     writes a newer one, the point reads whatever the view says - at risk
 *     included - even if the pass that would un-hide it never runs again.
 *   - empty: the checkpoint must still hold no record.
 *   - both: only while the platform has it hidden. A person's Show or Hide
 *     clears the reason (settings-service.ts), and with it the status.
 *
 * The view itself is unchanged, as it was for `label` and `is_visible`:
 * Grafana, healthcheck.py and the model's SQL still read `roll_risk`, which
 * still says `data_lost` for these points. The status is a reading of the
 * platform's screens.
 *
 * Use it as `FROM ${HEALTH_AS_SHOWN} h`. A plain subquery over a join on a
 * primary key: the planner flattens it, and a filter on `h.site_id` or
 * `h.point_id` reaches the view exactly as before.
 */
// The two words as SQL literals. Constants of this build, never input.
const STOPPED = Prisma.raw(`'${STOPPED_AT_STATION}'`);
const EMPTY = Prisma.raw(`'${EMPTY_AT_STATION}'`);

export const HEALTH_AS_SHOWN = Prisma.sql`(
  SELECT hv.*,
         CASE
           WHEN NOT sp.is_visible AND sp.hidden_reason = ${STOPPED}
                AND hv.last_record_ts IS NOT DISTINCT FROM sp.stopped_since
             THEN ${STOPPED}
           WHEN NOT sp.is_visible AND sp.hidden_reason = ${EMPTY}
                AND hv.last_record_ts IS NULL
             THEN ${EMPTY}
           ELSE hv.roll_risk
         END AS shown_risk
    FROM bas_v_collection_health hv
    JOIN bas_points sp ON sp.point_id = hv.point_id
)`;
