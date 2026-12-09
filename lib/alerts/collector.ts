import { prisma } from "@/lib/db";
import { COLLECTOR_SILENT_AFTER_MINUTES, MINUTE_MS } from "./thresholds";

/**
 * The collector-silent check (2026-12-09): which stations has the collector
 * stopped succeeding against?
 *
 * The evidence is bas_ingest_runs, the row the collector on the office PC
 * writes for every station on every pass. For each ACTIVE station the
 * collector CONNECTS TO DIRECTLY (connection_mode = 'direct'), the newest
 * run that FINISHED with status 'ok' or 'partial' is its last successful
 * pass:
 *
 *   - 'partial' is a pass that happened and found a point incomplete. Data
 *     arrived; it is not silence, and Collection Health is where a partial
 *     pass is read. The Phase 13 check job counts it the same way
 *     (infra/db-backup/collector-check.sh);
 *   - a 'failed' pass does not count, however recent: a collector failing
 *     every fifteen minutes is a collector collecting nothing;
 *   - a 'running' pass does not count: it has no finished_at, and a pass
 *     that never finishes is how a hung collector looks.
 *
 * A station read THROUGH A PARENT (connection_mode = 'via_parent') is not
 * here at all. It is collected on its parent's connection, so its silence is
 * its parent's silence and the parent's line in the email covers it; a
 * second line for it would be the same fault said twice.
 *
 * A direct station with no successful pass at all is silent once it has
 * existed for longer than the threshold (first_seen_at), and the email says
 * "never" where the time would be.
 *
 * One query, read-only. The clock is the caller's: nothing here calls now().
 */

export interface StationPass {
  stationId: string;
  /** What a person calls the station: its display name, else Niagara's. */
  stationName: string;
  buildingName: string;
  /** The building's zone, for printing the time where the building is. */
  timezone: string;
  lastSuccessAt: Date | null;
  firstSeenAt: Date;
}

interface StationPassRow {
  station_id: bigint;
  station_name: string;
  building_name: string;
  timezone: string;
  first_seen_at: Date;
  last_success_at: Date | null;
}

/** Every active station the collector connects to directly, with its newest successful pass. */
export async function readDirectStationPasses(): Promise<StationPass[]> {
  const rows = await prisma.$queryRaw<StationPassRow[]>`
    SELECT st.station_id,
           COALESCE(NULLIF(btrim(st.display_name), ''), st.niagara_station_name) AS station_name,
           si.name AS building_name,
           si.timezone,
           st.first_seen_at,
           (SELECT max(r.finished_at)
              FROM bas_ingest_runs r
             WHERE r.station_id = st.station_id
               AND r.status IN ('ok', 'partial')
               AND r.finished_at IS NOT NULL) AS last_success_at
      FROM bas_stations st
      JOIN bas_sites si ON si.site_id = st.site_id
     WHERE st.is_active
       AND st.connection_mode = 'direct'
     ORDER BY si.name, station_name, st.station_id`;
  return rows.map((r) => ({
    stationId: r.station_id.toString(),
    stationName: r.station_name,
    buildingName: r.building_name,
    timezone: r.timezone,
    lastSuccessAt: r.last_success_at,
    firstSeenAt: r.first_seen_at,
  }));
}

/** Silent: no successful pass for MORE than the threshold - exactly sixty minutes is not yet silent. */
export function isSilent(station: StationPass, now: Date): boolean {
  const since = station.lastSuccessAt ?? station.firstSeenAt;
  return now.getTime() - since.getTime() > COLLECTOR_SILENT_AFTER_MINUTES * MINUTE_MS;
}

export function silentStations(stations: readonly StationPass[], now: Date): StationPass[] {
  return stations.filter((s) => isSilent(s, now));
}
