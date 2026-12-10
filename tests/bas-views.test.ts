import { readFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { disconnectDb, testDb } from "./db";
import { EMPTY_AT_STATION, STOPPED_AT_STATION } from "@/lib/modules/bas/stopped-points";
import {
  COLLECTOR_POLL_INTERVAL_MINUTES,
  ROLL_SAFETY_FACTOR,
  SHORT_HORIZON_S,
} from "@/lib/modules/bas/types";
import {
  EQUIPMENT_NAME,
  ROLES,
  SITE_NAME,
  countRows,
  createBasFixture,
  inRollback,
  type Tx,
} from "./bas-fixture";

/**
 * The six `bas_v_*` views.
 *
 * Existence is not the failure mode - a view that exists but no longer runs is.
 * `CREATE VIEW` binds to the columns it selected, so dropping or renaming a
 * column underneath one leaves it in `information_schema.views` while every
 * `SELECT` from it raises. So every test here actually queries the view and
 * reads a row out of it.
 *
 * Ported from `C:\dev\bas-db\scripts\verify.py`. The views are the layer B3, B4
 * and B5 are built on, and Prisma does not model them at all.
 */

afterAll(async () => {
  await disconnectDb();
});

/** Populates the fixture with the readings and checkpoint the views need. */
async function withData(tx: Tx) {
  const f = await createBasFixture(tx);

  // Two instants chosen for the DST assertion: one in EST, one in EDT.
  await tx.$executeRaw`
    INSERT INTO bas_readings (point_id, ts, value_num)
    VALUES (${f.sat}, '2026-01-15T17:00:00Z', 55.0)`;
  await tx.$executeRaw`
    INSERT INTO bas_readings (point_id, ts, value_num)
    VALUES (${f.sat}, '2026-07-15T17:00:00Z', 70.0)`;
  await tx.$executeRaw`
    INSERT INTO bas_readings (point_id, ts, value_bool)
    VALUES (${f.fanCmd}, '2026-01-15T17:00:00Z', true)`;

  // now() inside a transaction is the transaction's start time, so the offsets
  // are computed in SQL rather than in JS - a JS clock skew of a few
  // milliseconds against Postgres would make the at_risk boundary flaky.
  await tx.$executeRaw`
    INSERT INTO bas_sync_checkpoints (point_id, last_record_ts, last_run_at, last_status)
    VALUES (${f.sat}, now() - interval '10 minutes', now(), 'ok')`;

  return f;
}

describe("every view runs and returns rows with the expected columns", () => {
  /**
   * The column lists are the ones B3, B4 and B5 will read. Asserted as a subset
   * rather than an exact match: adding a column to a view is normal, removing
   * one that a screen depends on is not.
   */
  const EXPECTED: Record<string, string[]> = {
    bas_v_point: [
      "point_id",
      "point_name",
      "point_role",
      "point_role_name",
      "measurement",
      "is_setpoint",
      "is_command",
      "is_status",
      "unit",
      "data_type",
      "equipment_id",
      "equipment_name",
      "site_id",
      "site_name",
      "site_timezone",
      "org_name",
      "station_id",
      "niagara_history_name",
      "collection_interval_s",
      "capacity",
      "full_policy",
      "roll_horizon_s",
      "is_active",
    ],
    bas_v_reading: [
      "ts",
      "ts_local",
      "local_hour",
      "local_dow",
      "value_num",
      "value_bool",
      "value_str",
      "status",
      "point_id",
      "point_name",
      "point_role",
      "unit",
      "equipment_name",
      "site_id",
      "site_name",
      "site_timezone",
    ],
    bas_v_setpoint_pair: [
      "equipment_id",
      "equipment_name",
      "site_id",
      "measured_point_id",
      "measured_role",
      "measured_unit",
      "setpoint_point_id",
      "setpoint_role",
      "setpoint_unit",
      "unit_mismatch",
    ],
    bas_v_command_status_pair: [
      "equipment_id",
      "equipment_name",
      "site_id",
      "command_point_id",
      "command_role",
      "status_point_id",
      "status_role",
    ],
    bas_v_collection_health: [
      "point_id",
      "point_name",
      "point_role",
      "equipment_name",
      "site_id",
      "site_name",
      "org_name",
      "station_id",
      "collection_interval_s",
      "capacity",
      "roll_horizon_s",
      "last_record_ts",
      "last_run_at",
      "last_status",
      "consecutive_failures",
      "seconds_since_last_record",
      "roll_risk",
      // add_bas_measured_horizon_and_visibility (2026-09-17). The screen and
      // healthcheck.py read these; the collector writes what they read.
      "completeness",
      "completeness_note",
      "station_count",
      "held_count",
      "completeness_checked_at",
      "observed_span_s",
      "measured_horizon_s",
      "horizon_s",
      "horizon_source",
      // add_bas_shortest_full_span (2026-09-18). The guard reads the SHORTEST
      // full-buffer span, the screen shows the current one beside it, and
      // horizon_state is the four-way word both screens use.
      "shortest_full_span_s",
      "current_full_span_s",
      "horizon_state",
      // bas_data_lost_needs_evidence (2026-12-09). How long the collector has
      // been behind (not how old the newest record is), and why a point is
      // data_lost.
      "behind_since",
      "seconds_behind",
      "loss_evidence",
    ],
    bas_v_data_dictionary: [
      "object_name",
      "object_type",
      "column_name",
      "data_type",
      "is_nullable",
      "column_description",
      "object_description",
    ],
  };

  for (const [view, columns] of Object.entries(EXPECTED)) {
    it(`${view} returns a row carrying its documented columns`, async () => {
      await inRollback(async (tx) => {
        await withData(tx);

        // SELECT *, so a column dropped out from under the view raises here
        // rather than being reported as absent.
        const rows = await tx.$queryRawUnsafe<Array<Record<string, unknown>>>(
          `SELECT * FROM ${view} LIMIT 1`,
        );

        expect(rows.length, `${view} returned no rows`).toBe(1);
        for (const column of columns) {
          expect(
            Object.keys(rows[0] ?? {}),
            `${view} must expose ${column}`,
          ).toContain(column);
        }
      });
    });
  }

  it("bas_v_point carries the role vocabulary alongside the point", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);

      const rows = await tx.$queryRaw<
        Array<{
          point_name: string;
          point_role: string;
          measurement: string | null;
          is_setpoint: boolean;
          site_name: string;
          equipment_name: string | null;
          roll_horizon_s: number | null;
        }>
      >`SELECT point_name, point_role, measurement, is_setpoint, site_name,
               equipment_name, roll_horizon_s
          FROM bas_v_point WHERE point_id = ${f.satSp}`;

      // The join to bas_point_roles is what makes "compare supply air
      // temperature across all air handlers" a single generic query.
      expect(rows[0]?.point_role).toBe(ROLES.satSp);
      expect(rows[0]?.measurement).toBe("temperature");
      expect(rows[0]?.is_setpoint).toBe(true);
      expect(rows[0]?.site_name).toBe(SITE_NAME);
      expect(rows[0]?.equipment_name).toBe(EQUIPMENT_NAME);
      expect(rows[0]?.roll_horizon_s).toBe(450_000);
      // COALESCE(display_name, niagara_history_name) - the readable form.
      expect(rows[0]?.point_name).toBe("AHU-1_SupplyAirTempSp");
    });
  });
});

describe("bas_v_reading converts UTC to building-local time", () => {
  /**
   * docs/08's second invariant: every timestamp is `timestamptz` stored UTC, and
   * local time is display only, derived from the site's IANA zone. There is no
   * way to unwind a DST bug afterwards, so this is the test that matters most
   * about time.
   */
  it("renders a winter instant in EST (UTC-5)", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);

      const rows = await tx.$queryRaw<Array<{ local_hour: number }>>`
        SELECT local_hour FROM bas_v_reading
         WHERE point_id = ${f.sat} AND ts = '2026-01-15T17:00:00Z'`;

      expect(rows[0]?.local_hour).toBe(12);
    });
  });

  it("renders a summer instant in EDT (UTC-4), so DST is handled", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);

      const rows = await tx.$queryRaw<Array<{ local_hour: number }>>`
        SELECT local_hour FROM bas_v_reading
         WHERE point_id = ${f.sat} AND ts = '2026-07-15T17:00:00Z'`;

      // The same UTC hour, one hour later locally. A fixed offset would put both
      // at 12 and every occupancy question in July would be an hour out.
      expect(rows[0]?.local_hour).toBe(13);
    });
  });

  it("carries full context on every row, so a reading needs no joins", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);

      const rows = await tx.$queryRaw<
        Array<{
          site_name: string;
          equipment_name: string | null;
          point_role: string | null;
          unit: string | null;
        }>
      >`SELECT site_name, equipment_name, point_role, unit FROM bas_v_reading
         WHERE point_id = ${f.sat} LIMIT 1`;

      // The reason the view exists: an LLM asked to join six tables from a
      // reading to a building name gets it wrong routinely, and plausibly.
      expect(rows[0]).toEqual({
        site_name: SITE_NAME,
        equipment_name: EQUIPMENT_NAME,
        point_role: ROLES.sat,
        unit: "fahrenheit",
      });
    });
  });

  it("shows a null reading as a row with no value", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);

      await tx.$executeRaw`
        INSERT INTO bas_readings (point_id, ts, status)
        VALUES (${f.sat}, '2026-03-01T00:00:00Z', '{down}')`;

      const rows = await tx.$queryRaw<
        Array<{ value_num: number | null; status: string | null }>
      >`SELECT value_num, status FROM bas_v_reading
         WHERE point_id = ${f.sat} AND ts = '2026-03-01T00:00:00Z'`;

      // The view must not filter these out. "The station returned null" and "we
      // never collected" have to stay distinguishable all the way up.
      expect(rows).toHaveLength(1);
      expect(rows[0]?.value_num).toBeNull();
      expect(rows[0]?.status).toBe("{down}");
    });
  });
});

describe("bas_v_setpoint_pair pairs a measurement with its setpoint", () => {
  it("pairs them from point_role alone, with no per-point configuration", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);

      const rows = await tx.$queryRaw<
        Array<{
          measured_point_id: bigint;
          setpoint_point_id: bigint;
          unit_mismatch: boolean;
        }>
      >`SELECT measured_point_id, setpoint_point_id, unit_mismatch
          FROM bas_v_setpoint_pair WHERE equipment_id = ${f.equipmentId}`;

      expect(rows).toHaveLength(1);
      expect(rows[0]?.measured_point_id).toBe(f.sat);
      expect(rows[0]?.setpoint_point_id).toBe(f.satSp);
      expect(rows[0]?.unit_mismatch).toBe(false);
    });
  });

  it("flags a degF measurement against a degC setpoint", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);

      await tx.basPoint.update({
        where: { pointId: f.satSp },
        data: { unit: "celsius" },
      });

      const rows = await tx.$queryRaw<Array<{ unit_mismatch: boolean }>>`
        SELECT unit_mismatch FROM bas_v_setpoint_pair
         WHERE setpoint_point_id = ${f.satSp}`;

      // 55 degF against a setpoint of 12.8 degC is the same temperature. Compare
      // the numbers and you get a confident, wrong answer.
      expect(rows[0]?.unit_mismatch).toBe(true);
    });
  });

  it("cannot pair a point with no equipment, which is why equipment matters", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);

      await tx.basPoint.update({
        where: { pointId: f.satSp },
        data: { equipmentId: null },
      });

      expect(
        await countRows(
          tx,
          `bas_v_setpoint_pair WHERE setpoint_point_id = ${f.satSp}`,
        ),
      ).toBe(0);
    });
  });

  it("drops the pair when either point goes inactive", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);

      await tx.basPoint.update({
        where: { pointId: f.sat },
        data: { isActive: false },
      });

      expect(
        await countRows(
          tx,
          `bas_v_setpoint_pair WHERE equipment_id = ${f.equipmentId}`,
        ),
      ).toBe(0);
    });
  });
});

describe("bas_v_command_status_pair pairs a command with its proof of running", () => {
  it("pairs them from status_of alone", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);

      const rows = await tx.$queryRaw<
        Array<{ command_point_id: bigint; status_point_id: bigint }>
      >`SELECT command_point_id, status_point_id FROM bas_v_command_status_pair
         WHERE equipment_id = ${f.equipmentId}`;

      // Commanded on but not running is one of the most expensive faults in a
      // building and is invisible on an alarm screen. This view is what makes
      // detecting it generic rather than per-building.
      expect(rows).toHaveLength(1);
      expect(rows[0]?.command_point_id).toBe(f.fanCmd);
      expect(rows[0]?.status_point_id).toBe(f.fanStatus);
    });
  });
});

describe("bas_v_collection_health classifies roll risk", () => {
  /**
   * The *Points at risk* tile on the B3 screen reads this column. The two
   * classifications that matter are `data_lost` - the station overwrote records
   * before we collected them, permanently - and `roll_horizon_unknown`, which is
   * an absence of knowledge and must never render green.
   *
   * The fixture horizon is 500 x 900 = 450000s = 5.2 days, so `at_risk` begins
   * at 2.6 days behind. There is no second boundary at 5.2 (2026-12-09):
   * `data_lost` is evidence of an overwrite, never a length of time, and has
   * its own describe block below. These tests move `last_record_ts` on a
   * checkpoint with no recorded check, which is "behind since the newest
   * record held".
   */
  async function riskAfter(tx: Tx, pointId: bigint, interval: string) {
    await tx.$executeRawUnsafe(
      `UPDATE bas_sync_checkpoints
          SET last_record_ts = now() - interval '${interval}'
        WHERE point_id = $1`,
      pointId,
    );
    const rows = await tx.$queryRaw<Array<{ roll_risk: string }>>`
      SELECT roll_risk FROM bas_v_collection_health WHERE point_id = ${pointId}`;
    return rows[0]?.roll_risk;
  }

  it("reads ok for a point collected minutes ago", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);

      expect(await riskAfter(tx, f.sat, "10 minutes")).toBe("ok");
    });
  });

  it("reads at_risk past half the horizon", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);

      // 4 days: past 2.6, short of 5.2.
      expect(await riskAfter(tx, f.sat, "4 days")).toBe("at_risk");
    });
  });

  it("reads at_risk, not data_lost, past the whole horizon when nothing shows an overwrite", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);

      // 10 days against a 5.2-day horizon. Until 2026-12-09 this read
      // data_lost, from the clock alone. Records are very likely gone - and
      // the first pass that reaches the station records exactly which, as a
      // gap row, which is the evidence data_lost now waits for.
      expect(await riskAfter(tx, f.sat, "10 days")).toBe("at_risk");
    });
  });

  it("reads never_collected when there is no checkpoint at all", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);

      // fanCmd has readings but no checkpoint row, which is the state of a point
      // discovered by the collector but not yet collected from.
      const rows = await tx.$queryRaw<Array<{ roll_risk: string }>>`
        SELECT roll_risk FROM bas_v_collection_health WHERE point_id = ${f.fanCmd}`;

      expect(rows[0]?.roll_risk).toBe("never_collected");
    });
  });

  it("reads roll_horizon_unknown when capacity has not been filled in", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);

      await tx.$executeRaw`
        INSERT INTO bas_sync_checkpoints (point_id, last_record_ts, last_status)
        VALUES (${f.unknown}, now() - interval '10 minutes', 'ok')`;

      const rows = await tx.$queryRaw<Array<{ roll_risk: string }>>`
        SELECT roll_risk FROM bas_v_collection_health WHERE point_id = ${f.unknown}`;

      // Collected ten minutes ago, so on recency alone this would be "ok". It is
      // not ok - we cannot tell, and unknown is not safe.
      expect(rows[0]?.roll_risk).toBe("roll_horizon_unknown");
    });
  });

  it("never reports ok or at_risk for a point with no horizon, at any staleness", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);

      await tx.$executeRaw`
        INSERT INTO bas_sync_checkpoints (point_id, last_record_ts, last_status)
        VALUES (${f.unknown}, now(), 'ok')`;

      for (const interval of ["1 minute", "4 days", "10 days", "400 days"]) {
        const risk = await riskAfter(tx, f.unknown, interval);
        expect(risk, `staleness ${interval}`).toBe("roll_horizon_unknown");
      }
    });
  });

  /**
   * The measured horizon (2026-09-17). A change-of-value history has no
   * collection interval, so capacity x interval is NULL and the view used to
   * say roll_horizon_unknown for it forever. The station reports count, start
   * and end for every history, and when the buffer is FULL - count >= capacity
   * - the span from start to end is how long it retains. Unit_Status_Mode on
   * PHBoffice: 500 records over two hours, sixty times shorter than every
   * interval point beside it, and the most at-risk point on the station read
   * "unknown".
   */
  async function measured(
    tx: Tx,
    pointId: bigint,
    opts: {
      capacity: number | null;
      count: number;
      spanS: number;
      ago: string;
      /**
       * The stored shortest full span (add_bas_shortest_full_span). Omitted
       * means "whatever the row holds", which for a fresh row is NULL - the
       * shape of a point the collector has not yet passed with the new column.
       */
      shortestS?: number | null;
    },
  ) {
    await tx.$executeRawUnsafe(
      `UPDATE bas_points SET capacity = $1 WHERE point_id = $2`,
      opts.capacity,
      pointId,
    );
    await tx.$executeRawUnsafe(
      `INSERT INTO bas_sync_checkpoints
         (point_id, last_record_ts, last_status, station_count, observed_span_s)
       VALUES ($1, now() - interval '${opts.ago}', 'ok', $2, $3)
       ON CONFLICT (point_id) DO UPDATE
         SET last_record_ts = EXCLUDED.last_record_ts,
             station_count = EXCLUDED.station_count,
             observed_span_s = EXCLUDED.observed_span_s`,
      pointId,
      opts.count,
      opts.spanS,
    );
    if (opts.shortestS !== undefined) {
      await tx.$executeRawUnsafe(
        `UPDATE bas_sync_checkpoints SET shortest_full_span_s = $1 WHERE point_id = $2`,
        opts.shortestS,
        pointId,
      );
    }
    const rows = await tx.$queryRaw<
      Array<{
        roll_risk: string;
        horizon_s: number | null;
        measured_horizon_s: number | null;
        horizon_source: string | null;
        horizon_state: string;
        current_full_span_s: number | null;
        shortest_full_span_s: number | null;
      }>
    >`SELECT roll_risk, horizon_s, measured_horizon_s, horizon_source,
             horizon_state, current_full_span_s, shortest_full_span_s
        FROM bas_v_collection_health WHERE point_id = ${pointId}`;
    return rows[0];
  }

  it("uses the station's own span as the horizon when its buffer is full", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);

      // A COV point: capacity filled in, no interval, so roll_horizon_s is NULL.
      // The station says 500 records over 7200 s. Collected ten minutes ago.
      const row = await measured(tx, f.unknown, {
        capacity: 500, count: 500, spanS: 7200, ago: "10 minutes",
      });

      expect(row?.horizon_source).toBe("measured");
      expect(row?.measured_horizon_s).toBe(7200);
      expect(row?.horizon_s).toBe(7200);
      expect(row?.roll_risk).toBe("ok");
    });
  });

  it("judges at_risk against the measured two hours, not against unknown", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);

      // 90 minutes against a 2-hour horizon: past half, short of all.
      expect(
        (await measured(tx, f.unknown, { capacity: 500, count: 500, spanS: 7200, ago: "90 minutes" }))
          ?.roll_risk,
      ).toBe("at_risk");
      // 3 hours behind, with no check recorded since: still at_risk. Whether
      // the station has rolled records is a question for evidence
      // (2026-12-09), and 50 minutes - inside half - is ok.
      expect(
        (await measured(tx, f.unknown, { capacity: 500, count: 500, spanS: 7200, ago: "3 hours" }))
          ?.roll_risk,
      ).toBe("at_risk");
      expect(
        (await measured(tx, f.unknown, { capacity: 500, count: 500, spanS: 7200, ago: "50 minutes" }))
          ?.roll_risk,
      ).toBe("ok");
    });
  });

  it("does not call a half-full buffer's span a horizon, and does not call it unknown either", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);

      // 419 of 500: Occupied's shape. Its span is how much it holds so far,
      // not how long it retains - and a buffer below capacity has overwritten
      // NOTHING. Until 2026-09-18 this read roll_horizon_unknown and was
      // counted at risk beside six provably safe office points. It is its own
      // state now: not_full, informational, not a risk.
      const row = await measured(tx, f.unknown, {
        capacity: 500, count: 419, spanS: 78_000_000, ago: "10 minutes",
      });

      expect(row?.measured_horizon_s).toBeNull();
      expect(row?.horizon_s).toBeNull();
      expect(row?.horizon_source).toBeNull();
      expect(row?.horizon_state).toBe("not_full");
      expect(row?.roll_risk).toBe("buffer_not_full");
      expect(row?.roll_risk).not.toBe("roll_horizon_unknown");
    });
  });

  it("keeps a not-full buffer out of every horizon-judged state at any staleness", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);

      // OperatingState: 320 of 500 over 2.5 years, newest record long ago. No
      // amount of staleness turns "nothing overwritten" into at_risk or
      // data_lost, and none turns it into ok either - there is no horizon to
      // be inside of.
      for (const ago of ["10 minutes", "100 hours", "400 days"]) {
        const row = await measured(tx, f.unknown, {
          capacity: 500, count: 320, spanS: 78_000_000, ago,
        });
        expect(row?.roll_risk, `staleness ${ago}`).toBe("buffer_not_full");
      }
    });
  });

  /**
   * The shortest span, not the latest (2026-09-18). Unit_Status_Mode measured
   * about two hours on 2026-09-17 and ten hours the next day - a fivefold
   * swing, because a change-of-value point's horizon is how hard the
   * equipment is cycling. The guard has to hold the worst the buffer has been
   * seen to do, or a quiet afternoon erases the evidence.
   *
   * MUTATIONS, each applied to the TEST database's view by hand and restored
   * (38 passed clean afterwards), 2026-09-18:
   *   V1  measured_horizon_s := the CURRENT full span (the latest, the old
   *       behaviour)            -> "guards on the SHORTEST..." and "holds the
   *       shortest when the buffer is currently below capacity" fail (2)
   *   V2  measured_horizon_s := the STORED shortest only
   *                              -> 4 fail, including "lets a shorter CURRENT
   *       span govern" and "uses the station's own span as the horizon when
   *       its buffer is full" (a fresh row has no stored shortest yet)
   *   V3  the buffer_not_full branch removed from roll_risk
   *                              -> both not-full tests fail (2)
   * And in TypeScript, each restored: T1 computeHeadroom files a not-full
   * point as unknown -> 6 headroom tests; T2 pointsAtRisk counts
   * buffer_not_full -> 2 service tests; T3 the not-full cell borrows the
   * unknown explanation -> 1 UI test (the one that forbids "interval");
   * T4 basRiskTone("buffer_not_full") = "ok" -> 2 UI tests.
   */
  it("guards on the SHORTEST full-buffer span, and reports the current one beside it", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);

      // Stored shortest 2 h, station reporting 10 h today. 3 h behind: past
      // half of 2 h, inside half of 10 h. The 2 h governs, so this is at_risk
      // - under the 10 h span it would read ok.
      const row = await measured(tx, f.unknown, {
        capacity: 500, count: 500, spanS: 36_470, ago: "3 hours", shortestS: 7200,
      });

      expect(row?.shortest_full_span_s).toBe(7200);
      expect(row?.current_full_span_s).toBe(36_470);
      expect(row?.measured_horizon_s).toBe(7200);
      expect(row?.horizon_s).toBe(7200);
      expect(row?.horizon_source).toBe("measured");
      expect(row?.horizon_state).toBe("measured");
      expect(row?.roll_risk).toBe("at_risk");
    });
  });

  it("lets a shorter CURRENT span govern even when the stored shortest is longer", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);

      // The collector maintains the shortest, so this shape should not occur -
      // but if some writer ever records a span without lowering the shortest,
      // the LEAST in the view still guards on the smaller number.
      const row = await measured(tx, f.unknown, {
        capacity: 500, count: 500, spanS: 3600, ago: "50 minutes", shortestS: 36_470,
      });

      expect(row?.measured_horizon_s).toBe(3600);
      expect(row?.horizon_s).toBe(3600);
      expect(row?.roll_risk).toBe("at_risk");
    });
  });

  it("holds the shortest when the buffer is currently below capacity", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);

      // Seen full at 2 h once; the station now reports 480 of 500 (a cleared
      // or trimmed history). The point has proven it can roll in two hours,
      // and the proof is what the guard keeps.
      const row = await measured(tx, f.unknown, {
        capacity: 500, count: 480, spanS: 5000, ago: "10 minutes", shortestS: 7200,
      });

      expect(row?.current_full_span_s).toBeNull();
      expect(row?.measured_horizon_s).toBe(7200);
      expect(row?.horizon_state).toBe("measured");
      expect(row?.roll_risk).toBe("ok");
    });
  });

  /**
   * The migration's backfill, run as the file states it. The migration itself
   * ran once against the test database and cannot be re-run to prove it, so
   * the statement is cut out between its markers and run against fixture rows
   * inside a rollback.
   */
  async function backfillStatement(): Promise<string> {
    const { readFile } = await import("node:fs/promises");
    const sql = await readFile(
      "prisma/migrations/20260918120000_add_bas_shortest_full_span/migration.sql",
      "utf8",
    );
    const statement = sql.split("-- BACKFILL BEGIN")[1]?.split("-- BACKFILL END")[0];
    expect(statement, "the backfill statement is delimited in the migration").toBeTruthy();
    return statement ?? "";
  }

  it("backfills the shortest from a FULL buffer's span and leaves a not-full one NULL", async () => {
    const backfill = await backfillStatement();

    await inRollback(async (tx) => {
      const f = await withData(tx);

      // Two rows the way live had them on 2026-09-18: one full at 36,470 s,
      // one at 320 of 500. Both start with the column NULL.
      await measured(tx, f.sat, {
        capacity: 500, count: 500, spanS: 36_470, ago: "10 minutes", shortestS: null,
      });
      await measured(tx, f.unknown, {
        capacity: 500, count: 320, spanS: 78_000_000, ago: "10 minutes", shortestS: null,
      });

      await tx.$executeRawUnsafe(backfill);

      const rows = await tx.$queryRaw<
        Array<{ point_id: bigint; shortest_full_span_s: number | null }>
      >`SELECT point_id, shortest_full_span_s FROM bas_sync_checkpoints
         WHERE point_id IN (${f.sat}, ${f.unknown})`;
      const byId = new Map(rows.map((r) => [r.point_id.toString(), r.shortest_full_span_s]));

      expect(byId.get(f.sat.toString())).toBe(36_470);
      expect(byId.get(f.unknown.toString())).toBeNull();
    });
  });

  it("does not let the backfill RAISE a shortest that is already recorded", async () => {
    const backfill = await backfillStatement();

    await inRollback(async (tx) => {
      const f = await withData(tx);
      await measured(tx, f.sat, {
        capacity: 500, count: 500, spanS: 36_470, ago: "10 minutes", shortestS: 7200,
      });

      await tx.$executeRawUnsafe(backfill);

      const rows = await tx.$queryRaw<Array<{ shortest_full_span_s: number | null }>>`
        SELECT shortest_full_span_s FROM bas_sync_checkpoints WHERE point_id = ${f.sat}`;
      expect(rows[0]?.shortest_full_span_s).toBe(7200);
    });
  });

  /**
   * THE PRECEDENCE (2026-11-20). Capacity: entered, else the station's
   * assumed capacity (500 by default). Interval: entered, else the measured
   * one. Horizon: the measured full-buffer span, else capacity x interval as
   * configured (both entered), else as estimated (either half not entered).
   * Every row says where each half came from.
   *
   * This replaced "cannot know a buffer is full when nobody has filled in its
   * capacity". A count of 500 against an assumed 500 is now judged full; if
   * the real buffer is 1,000, that span is half the real horizon - the error
   * is towards warning, and an entered capacity always wins.
   */
  async function horizonOf(
    tx: Tx,
    pointId: bigint,
    opts: {
      capacity: number | null;
      intervalS: number | null;
      measuredS: number | null;
      /** null: the station reported no count. */
      count: number | null;
      spanS?: number | null;
      ago?: string;
    },
  ) {
    await tx.$executeRawUnsafe(
      `UPDATE bas_points SET capacity = $1, collection_interval_s = $2, measured_interval_s = $3 WHERE point_id = $4`,
      opts.capacity,
      opts.intervalS,
      opts.measuredS,
      pointId,
    );
    await tx.$executeRawUnsafe(
      `INSERT INTO bas_sync_checkpoints (point_id, last_record_ts, last_status, station_count, observed_span_s)
       VALUES ($1, now() - interval '${opts.ago ?? "10 minutes"}', 'ok', $2, $3)
       ON CONFLICT (point_id) DO UPDATE
         SET last_record_ts = EXCLUDED.last_record_ts,
             station_count = EXCLUDED.station_count,
             observed_span_s = EXCLUDED.observed_span_s,
             shortest_full_span_s = NULL`,
      pointId,
      opts.count,
      opts.spanS ?? null,
    );
    const rows = await tx.$queryRaw<
      Array<{
        roll_risk: string;
        horizon_s: number | null;
        horizon_source: string | null;
        horizon_state: string;
        effective_capacity: number;
        capacity_source: string;
        effective_interval_s: number | null;
        interval_source: string | null;
        estimated_horizon_s: number | null;
      }>
    >`SELECT roll_risk, horizon_s, horizon_source, horizon_state, effective_capacity,
             capacity_source, effective_interval_s, interval_source, estimated_horizon_s
        FROM bas_v_collection_health WHERE point_id = ${pointId}`;
    return rows[0];
  }

  it("judges a buffer full against the station's assumed capacity when none is entered, and says it was assumed", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);
      const row = await horizonOf(tx, f.unknown, { capacity: null, intervalS: null, measuredS: null, count: 500, spanS: 7200 });
      expect(row).toMatchObject({
        horizon_state: "measured",
        horizon_s: 7200,
        effective_capacity: 500,
        capacity_source: "assumed",
        roll_risk: "ok",
      });
    });
  });

  it("lets an entered capacity beat the assumed one, so a 1,000-record buffer at 500 is not full", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);
      const row = await horizonOf(tx, f.unknown, { capacity: 1000, intervalS: null, measuredS: null, count: 500, spanS: 7200 });
      expect(row).toMatchObject({
        horizon_state: "not_full",
        horizon_s: null,
        effective_capacity: 1000,
        capacity_source: "entered",
        roll_risk: "buffer_not_full",
      });
    });
  });

  it("reads the assumed capacity from the point's own station, and a change there moves it", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);
      await tx.$executeRaw`UPDATE bas_stations SET assumed_capacity = 400 WHERE station_id = ${f.stationId}`;
      const row = await horizonOf(tx, f.unknown, { capacity: null, intervalS: null, measuredS: null, count: 450, spanS: 7200 });
      expect(row).toMatchObject({ horizon_state: "measured", effective_capacity: 400, capacity_source: "assumed" });
    });
  });

  it("estimates assumed capacity x measured interval when the station reports no count (CEI's shape)", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);
      // Nothing entered, a 30-minute measured spacing, no count: 500 x 1800 s.
      const row = await horizonOf(tx, f.unknown, { capacity: null, intervalS: null, measuredS: 1800, count: null });
      expect(row).toMatchObject({
        horizon_state: "estimated",
        horizon_source: "estimated",
        horizon_s: 900_000,
        estimated_horizon_s: 900_000,
        effective_capacity: 500,
        capacity_source: "assumed",
        effective_interval_s: 1800,
        interval_source: "measured",
        roll_risk: "ok",
      });
    });
  });

  it("lets an entered interval beat the measured one", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);
      const row = await horizonOf(tx, f.unknown, { capacity: null, intervalS: 60, measuredS: 1800, count: null });
      expect(row).toMatchObject({ effective_interval_s: 60, interval_source: "entered", horizon_s: 30_000, horizon_state: "estimated" });
    });
  });

  it("judges an entered capacity of 100 at a measured 1-minute spacing from its 100, not the assumed 500", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);
      // 100 x 60 s = 6,000 s (100 minutes), where 500 x 60 s would be 30,000 s.
      const hundred = await horizonOf(tx, f.unknown, { capacity: 100, intervalS: null, measuredS: 60, count: null });
      expect(hundred).toMatchObject({ horizon_s: 6000, capacity_source: "entered", interval_source: "measured" });
      // 100 minutes is more than four 15-minute polls, so it is not red at
      // today's poll. Half of it is: 50 records at a minute is 50 minutes.
      expect(hundred?.roll_risk).toBe("ok");
      const fifty = await horizonOf(tx, f.unknown, { capacity: 50, intervalS: null, measuredS: 60, count: null });
      expect(fifty).toMatchObject({ horizon_s: 3000, roll_risk: "short_horizon" });
      // So is 100 records at a 30-second spacing.
      const fast = await horizonOf(tx, f.unknown, { capacity: 100, intervalS: null, measuredS: 30, count: null });
      expect(fast).toMatchObject({ horizon_s: 3000, roll_risk: "short_horizon" });
    });
  });

  it("calls a horizon short below four collector polls exactly", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);
      // Both entered: configured, 60 x 60 = 3,600 s - exactly four polls of 900 s.
      const atLine = await horizonOf(tx, f.unknown, { capacity: 60, intervalS: 60, measuredS: null, count: null });
      expect(atLine).toMatchObject({ horizon_state: "configured", horizon_s: SHORT_HORIZON_S, roll_risk: "ok" });
      const under = await horizonOf(tx, f.unknown, { capacity: 59, intervalS: 61, measuredS: null, count: null });
      expect(under).toMatchObject({ horizon_s: 3599, roll_risk: "short_horizon" });
      // And a collector behind half of it is at_risk, which outranks short.
      const behind = await horizonOf(tx, f.unknown, { capacity: 50, intervalS: 60, measuredS: null, count: null, ago: "30 minutes" });
      expect(behind?.roll_risk).toBe("at_risk");
    });
  });

  it("still says unknown when there is no count and no interval, assumed capacity or not", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);
      const row = await horizonOf(tx, f.unknown, { capacity: null, intervalS: null, measuredS: null, count: null });
      expect(row).toMatchObject({ horizon_state: "unknown", horizon_s: null, roll_risk: "roll_horizon_unknown", capacity_source: "assumed" });
    });
  });

  it("holds the view's four-poll literal to the collector's constants", async () => {
    const rows = await testDb.$queryRaw<Array<{ def: string }>>`
      SELECT pg_get_viewdef('bas_v_collection_health'::regclass, true) AS def`;
    expect(SHORT_HORIZON_S).toBe(COLLECTOR_POLL_INTERVAL_MINUTES * 60 * ROLL_SAFETY_FACTOR);
    expect(rows[0]?.def).toMatch(new RegExp(`horizon_s < ${SHORT_HORIZON_S}\\b`));
  });

  it("prefers the measured horizon to the configured one when both exist", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);

      // sat is configured at 500 x 900 = 450000 s. The station says its full
      // buffer spans 7200 s - the interval in Workbench is wrong, or the point
      // was reconfigured. The measurement wins, and says so: 3 h behind is
      // at_risk against 7200 s and would be ok against 450000 s.
      const row = await measured(tx, f.sat, {
        capacity: 500, count: 500, spanS: 7200, ago: "3 hours",
      });

      expect(row?.horizon_source).toBe("measured");
      expect(row?.horizon_s).toBe(7200);
      expect(row?.roll_risk).toBe("at_risk");
    });
  });

  it("falls back to the configured horizon when the station reports no span", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);

      const rows = await tx.$queryRaw<Array<{ horizon_s: number | null; horizon_source: string | null }>>`
        SELECT horizon_s, horizon_source FROM bas_v_collection_health WHERE point_id = ${f.sat}`;

      expect(rows[0]?.horizon_source).toBe("configured");
      expect(rows[0]?.horizon_s).toBe(450_000);
    });
  });

  /**
   * The completeness verdict, passed through (2026-09-17). For a day the
   * collector wrote it and nothing read it. This is the first reader.
   */
  it("carries the completeness verdict and its numbers", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);

      await tx.$executeRaw`
        UPDATE bas_sync_checkpoints
           SET completeness = 'incomplete', station_count = 500, held_count = 430,
               completeness_note = 'ZZTEST station holds 70 we do not',
               completeness_checked_at = now()
         WHERE point_id = ${f.sat}`;

      const rows = await tx.$queryRaw<
        Array<{ completeness: string; station_count: number; held_count: number; completeness_note: string }>
      >`SELECT completeness, station_count, held_count, completeness_note
          FROM bas_v_collection_health WHERE point_id = ${f.sat}`;

      expect(rows[0]?.completeness).toBe("incomplete");
      expect(rows[0]?.station_count).toBe(500);
      expect(rows[0]?.held_count).toBe(430);
      expect(rows[0]?.completeness_note).toContain("70");
    });
  });

  it("reads NULL completeness for a point with no checkpoint, never 'complete'", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);

      // fanCmd has no checkpoint row. A LEFT JOIN gives NULL, and the service
      // turns NULL into unknown. What it must never be is a value that reads
      // as checked.
      const rows = await tx.$queryRaw<Array<{ completeness: string | null }>>`
        SELECT completeness FROM bas_v_collection_health WHERE point_id = ${f.fanCmd}`;

      expect(rows[0]?.completeness).toBeNull();
    });
  });

  it("lists every point, including unclassified ones", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);

      const rows = await tx.$queryRaw<Array<{ point_id: bigint }>>`
        SELECT point_id FROM bas_v_collection_health
         WHERE station_id = ${f.stationId} ORDER BY point_id`;

      // A point with no role is an explicit, visible backlog item rather than a
      // hidden one - so the health view must not filter on point_role.
      expect(rows.map((r) => r.point_id)).toEqual([
        f.sat,
        f.satSp,
        f.fanCmd,
        f.fanStatus,
        f.unknown,
      ]);
    });
  });

  it("reports the checkpoint's own status and failure count", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);

      await tx.$executeRaw`
        UPDATE bas_sync_checkpoints
           SET last_status = 'error', consecutive_failures = 3,
               last_error = 'connection refused'
         WHERE point_id = ${f.sat}`;

      const rows = await tx.$queryRaw<
        Array<{
          last_status: string;
          consecutive_failures: number;
          seconds_since_last_record: bigint;
        }>
      >`SELECT last_status, consecutive_failures, seconds_since_last_record
          FROM bas_v_collection_health WHERE point_id = ${f.sat}`;

      expect(rows[0]?.last_status).toBe("error");
      expect(rows[0]?.consecutive_failures).toBe(3);
      // 10 minutes, give or take the transaction's own duration.
      expect(Number(rows[0]?.seconds_since_last_record)).toBeGreaterThanOrEqual(
        590,
      );
    });
  });
});

/**
 * `data_lost` needs evidence (2026-12-09, the
 * 20261209150000_bas_data_lost_needs_evidence migration).
 *
 * THE RULE BEFORE: now() - last_record_ts > horizon_s. The age of the newest
 * record held, against what the station keeps. It cannot tell a collector
 * that is behind from a history that is quiet, and Unit_Status_Mode - a
 * change-of-value trend with two hours of horizon - read "Data lost" every
 * night the unit sat in one mode, with the collector up to date.
 *
 * THE RULE NOW: the collector's own record shows an overwrite it has not
 * collected past. Either the oldest record the station still held at the last
 * check is newer than the newest record held here, or a roll_overwrite gap
 * row ends after it. And `at_risk` counts from when the collector was last up
 * to date (`behind_since`), not from the newest record.
 *
 * MUTATIONS, each applied to the TEST database's view and restored,
 * 2026-12-09, with this file and tests/bas-at-risk-predicate.test.ts run
 * after each (84 tests; 84 passed again once restored). What failed:
 *   E1  data_lost back to the clock (now() - last_record_ts > horizon_s)
 *         -> 13: "a quiet change-of-value history ...", "stays ok for a
 *            quiet history ...", "past the whole horizon with no evidence
 *            ...", both "a real overwrite ..." and eight more
 *   E2  the station_start evidence removed
 *         -> 7: both "a real overwrite ..." here, and five surfaces in the
 *            predicate file (its lost point is lost by this evidence)
 *   E3  the open-gap evidence removed
 *         -> 2: "an overwrite the collector recorded ...", "another point's
 *            gap ..."
 *   E4  the gap test without `gap_end > last_record_ts` (any gap, for ever)
 *         -> 1: "is no longer data_lost once the collector has collected
 *            past it ..."
 *   E5  the gap test without `cause = 'roll_overwrite'`
 *         -> 1: "a gap of another cause is not evidence ..."
 *   E6  behind_since := last_record_ts always (the old clock for at_risk)
 *         -> 4: "a quiet change-of-value history ...", "stays ok ...", "a
 *            horizon under four polls ...", "counts behind from the last
 *            check ..."
 *   E7  the two stopped branches removed
 *         -> 11: "reads stopped_at_station ...", "reads empty_at_station
 *            ..." here, and nine in the predicate file
 *   E8  the stopped branch without `last_record_ts IS NOT DISTINCT FROM
 *       stopped_since`
 *         -> 1: "only while the newest record is still the one it was
 *            hidden on"
 */
describe("bas_v_collection_health: data lost needs evidence", () => {
  interface Evidence {
    roll_risk: string;
    loss_evidence: string | null;
    seconds_behind: bigint | null;
    seconds_since_last_record: bigint | null;
    behind_since: Date | null;
    horizon_s: number | null;
  }
  const read = async (tx: Tx, pointId: bigint) =>
    (
      await tx.$queryRaw<Evidence[]>`
        SELECT roll_risk, loss_evidence, seconds_behind, seconds_since_last_record,
               behind_since, horizon_s
          FROM bas_v_collection_health WHERE point_id = ${pointId}`
    )[0]!;

  /**
   * What one collector pass leaves on a checkpoint, as offsets from now().
   * `null` clears a column. The collector writes station_start / station_end /
   * completeness_checked_at together, only when the station answers.
   */
  async function checkpoint(
    tx: Tx,
    pointId: bigint,
    c: { last: string | null; stationStart?: string | null; stationEnd?: string | null; checked?: string | null },
  ) {
    const at = (v: string | null | undefined) => (v == null ? "NULL" : `now() - interval '${v}'`);
    await tx.$executeRawUnsafe(
      `INSERT INTO bas_sync_checkpoints
         (point_id, last_record_ts, last_run_at, last_status, station_start, station_end, completeness_checked_at)
       VALUES ($1, ${at(c.last)}, now(), 'ok', ${at(c.stationStart)}, ${at(c.stationEnd)}, ${at(c.checked)})
       ON CONFLICT (point_id) DO UPDATE
         SET last_record_ts = EXCLUDED.last_record_ts,
             station_start = EXCLUDED.station_start,
             station_end = EXCLUDED.station_end,
             completeness_checked_at = EXCLUDED.completeness_checked_at`,
      pointId,
    );
  }
  const gap = (tx: Tx, pointId: bigint, start: string, end: string, cause = "roll_overwrite") =>
    tx.$executeRawUnsafe(
      `INSERT INTO bas_data_gaps (point_id, gap_start, gap_end, cause)
       VALUES ($1, now() - interval '${start}', now() - interval '${end}', $2)`,
      pointId,
      cause,
    );
  /** Unit_Status_Mode: capacity 500, no interval, a full buffer once seen to span two hours. */
  async function twoHourCov(tx: Tx, pointId: bigint) {
    await tx.$executeRaw`UPDATE bas_points SET capacity = 500, collection_interval_s = NULL WHERE point_id = ${pointId}`;
    await tx.$executeRaw`
      UPDATE bas_sync_checkpoints
         SET station_count = 500, observed_span_s = 36470, shortest_full_span_s = 7200
       WHERE point_id = ${pointId}`;
  }

  // ---- the three the change was asked to prove ------------------------------

  it("a real overwrite: the station's oldest record is newer than our newest, and that is data_lost", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);

      // sat keeps 5.2 days. Our newest record is 6 hours old - far inside the
      // horizon, so the old clock rule said ok - but at its last check the
      // station's OLDEST record was 2 hours old. Four hours of records were
      // written and overwritten without being collected.
      await checkpoint(tx, f.sat, { last: "6 hours", stationStart: "2 hours", stationEnd: "1 minute", checked: "1 minute" });

      const row = await read(tx, f.sat);
      expect(row.roll_risk).toBe("data_lost");
      expect(row.loss_evidence).toBe("station_start_past_checkpoint");
    });
  });

  it("a real overwrite is data_lost whether or not the history's size is known", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);

      // `unknown` has no capacity, no interval and no count: no horizon at
      // all. The clock rule could never call it lost. Evidence can.
      await checkpoint(tx, f.unknown, { last: "6 hours", stationStart: "2 hours", stationEnd: "1 minute", checked: "1 minute" });

      const row = await read(tx, f.unknown);
      expect(row.horizon_s).toBeNull();
      expect(row.roll_risk).toBe("data_lost");
    });
  });

  it("a quiet change-of-value history with a short horizon has lost nothing: ok, not data_lost", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);

      // Unit_Status_Mode overnight. The newest record is five hours old -
      // two and a half times the two-hour horizon - because the unit has sat
      // in one mode. The collector read the station ten minutes ago and the
      // station's newest record is the one already held.
      await checkpoint(tx, f.unknown, { last: "5 hours", stationStart: "15 hours", stationEnd: "5 hours", checked: "10 minutes" });
      await twoHourCov(tx, f.unknown);

      const row = await read(tx, f.unknown);
      expect(row.horizon_s).toBe(7200);
      expect(row.loss_evidence).toBeNull();
      expect(row.roll_risk).toBe("ok");
      // The two clocks, side by side: five hours since it last recorded, ten
      // minutes behind.
      expect(Number(row.seconds_since_last_record)).toBeGreaterThanOrEqual(5 * 3600 - 5);
      expect(Number(row.seconds_behind)).toBeGreaterThanOrEqual(595);
      expect(Number(row.seconds_behind)).toBeLessThan(700);
    });
  });

  it("stays ok for a quiet history however long it is quiet", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);

      for (const quiet of ["3 hours", "2 days", "40 days", "400 days"]) {
        await checkpoint(tx, f.unknown, { last: quiet, stationStart: "500 days", stationEnd: quiet, checked: "10 minutes" });
        await twoHourCov(tx, f.unknown);
        expect((await read(tx, f.unknown)).roll_risk, `quiet for ${quiet}`).toBe("ok");
      }
    });
  });

  it("a horizon under four polls is still short_horizon for a quiet history - red, and not data_lost", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);
      await checkpoint(tx, f.unknown, { last: "5 hours", stationStart: "6 hours", stationEnd: "5 hours", checked: "10 minutes" });
      await twoHourCov(tx, f.unknown);
      await tx.$executeRaw`UPDATE bas_sync_checkpoints SET shortest_full_span_s = 3000 WHERE point_id = ${f.unknown}`;

      const row = await read(tx, f.unknown);
      expect(row.horizon_s).toBe(3000);
      expect(row.roll_risk).toBe("short_horizon");
    });
  });

  it("a point with no pass yet is never_collected, with no evidence and nothing to be behind of", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);

      // fanCmd: discovered, no checkpoint row at all.
      const none = await read(tx, f.fanCmd);
      expect(none.roll_risk).toBe("never_collected");
      expect(none.loss_evidence).toBeNull();
      expect(none.behind_since).toBeNull();
      expect(none.seconds_behind).toBeNull();

      // A checkpoint row with no record - the station answered and the
      // history is empty - is the same, even beside a stray gap row.
      await checkpoint(tx, f.fanCmd, { last: null, stationStart: null, stationEnd: null, checked: "5 minutes" });
      await gap(tx, f.fanCmd, "3 days", "1 day");
      const empty = await read(tx, f.fanCmd);
      expect(empty.roll_risk).toBe("never_collected");
      expect(empty.loss_evidence).toBeNull();
      expect(empty.seconds_behind).toBeNull();
    });
  });

  // ---- the gap row as evidence ----------------------------------------------

  it("an overwrite the collector recorded and has not collected past is data_lost", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);

      // The collector writes the gap row BEFORE it fetches. This is a pass
      // that found the loss - records between 6 h and 2 h ago overwritten -
      // and then failed: the checkpoint is where it was, and no check was
      // recorded, so station_start says nothing.
      await checkpoint(tx, f.sat, { last: "6 hours" });
      await gap(tx, f.sat, "6 hours", "2 hours");

      const row = await read(tx, f.sat);
      expect(row.roll_risk).toBe("data_lost");
      expect(row.loss_evidence).toBe("overwrite_gap_open");
    });
  });

  it("is no longer data_lost once the collector has collected past it, and the gap row stays", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);
      await gap(tx, f.sat, "6 hours", "2 hours");

      // The next pass collected from the station's oldest record to its
      // newest. The loss is history now: in bas_data_gaps, not in roll_risk.
      await checkpoint(tx, f.sat, { last: "1 minute", stationStart: "2 hours", stationEnd: "1 minute", checked: "1 minute" });

      const row = await read(tx, f.sat);
      expect(row.loss_evidence).toBeNull();
      expect(row.roll_risk).toBe("ok");
      expect(await countRows(tx, `bas_data_gaps WHERE point_id = ${f.sat}`)).toBe(1);
    });
  });

  it("a gap of another cause is not evidence of an overwrite", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);
      await checkpoint(tx, f.sat, { last: "6 hours" });
      await gap(tx, f.sat, "6 hours", "2 hours", "collector_down");

      const row = await read(tx, f.sat);
      expect(row.loss_evidence).toBeNull();
      expect(row.roll_risk).toBe("ok");
    });
  });

  it("another point's gap is not this point's evidence", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);
      await checkpoint(tx, f.sat, { last: "6 hours" });
      await checkpoint(tx, f.satSp, { last: "6 hours" });
      await gap(tx, f.satSp, "6 hours", "2 hours");

      expect((await read(tx, f.sat)).roll_risk).toBe("ok");
      expect((await read(tx, f.satSp)).roll_risk).toBe("data_lost");
    });
  });

  // ---- behind, without evidence ---------------------------------------------

  it("past the whole horizon with no evidence is at_risk, at any staleness - never data_lost", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);

      // 5.2 days of horizon; the collector has not been seen for 10, 40, 400.
      // Records are very likely being overwritten. Nothing recorded says so
      // yet, and the first pass that reaches the station will.
      for (const behind of ["10 days", "40 days", "400 days"]) {
        await checkpoint(tx, f.sat, { last: behind });
        const row = await read(tx, f.sat);
        expect(row.roll_risk, `behind ${behind}`).toBe("at_risk");
        expect(row.loss_evidence, `behind ${behind}`).toBeNull();
      }
    });
  });

  it("counts behind from the last check that found the collector up to date, when that check is old", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);

      // Up to date four days ago, and not checked since: four days behind
      // (past half of 5.2), though the newest record is four days old either
      // way. Then the same record with a check ten minutes ago: ok.
      await checkpoint(tx, f.sat, { last: "4 days", stationStart: "9 days", stationEnd: "4 days", checked: "4 days" });
      expect((await read(tx, f.sat)).roll_risk).toBe("at_risk");

      await checkpoint(tx, f.sat, { last: "4 days", stationStart: "9 days", stationEnd: "4 days", checked: "10 minutes" });
      const row = await read(tx, f.sat);
      expect(row.roll_risk).toBe("ok");
      expect(Number(row.seconds_behind)).toBeLessThan(700);
    });
  });

  it("is behind since its newest record when the last check left records on the station uncollected", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);

      // Checked ten minutes ago, but the station's newest record is newer
      // than ours: the check did not find the collector up to date, so it
      // does not reset the clock.
      await checkpoint(tx, f.sat, { last: "4 days", stationStart: "5 days", stationEnd: "11 minutes", checked: "10 minutes" });

      const row = await read(tx, f.sat);
      expect(row.roll_risk).toBe("at_risk");
      expect(Number(row.seconds_behind)).toBeGreaterThanOrEqual(4 * 86_400 - 5);
    });
  });

  it("is behind since its newest record when no check has ever been recorded", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);
      await checkpoint(tx, f.sat, { last: "4 days" });

      const row = await read(tx, f.sat);
      expect(row.roll_risk).toBe("at_risk");
      expect(Number(row.seconds_behind)).toBe(Number(row.seconds_since_last_record));
    });
  });
});

describe("bas_v_collection_health: the two stopped states are the view's own", () => {
  /**
   * 2026-12-07 gave the platform's screens `stopped_at_station` and
   * `empty_at_station` for a point the automatic pass had hidden, while the
   * view went on saying `data_lost` / `never_collected` to Analyze's SQL, the
   * read-only role, Grafana and healthcheck.py. Since 2026-12-09 the view
   * says it, by the screens' own test.
   */
  const riskOf = async (tx: Tx, pointId: bigint) =>
    (await tx.$queryRaw<Array<{ roll_risk: string }>>`
      SELECT roll_risk FROM bas_v_collection_health WHERE point_id = ${pointId}`)[0]?.roll_risk;
  /** As lib/modules/bas/auto-hide-stopped.ts leaves a point it hid as stopped. */
  const hideAsStopped = (tx: Tx, pointId: bigint) =>
    tx.$executeRaw`
      UPDATE bas_points p
         SET is_visible = false, hidden_source = 'auto', hidden_reason = 'stopped_at_station',
             stopped_since = (SELECT last_record_ts FROM bas_sync_checkpoints c WHERE c.point_id = p.point_id)
       WHERE p.point_id = ${pointId}`;

  it("uses the platform's two words, letter for letter", () => {
    // The view spells them as literals; shown-risk.ts used to build them from
    // these constants. If either constant changes, the view must too.
    expect(STOPPED_AT_STATION).toBe("stopped_at_station");
    expect(EMPTY_AT_STATION).toBe("empty_at_station");
  });

  it("reads stopped_at_station for a point the platform hid as stopped", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);
      await tx.$executeRaw`
        UPDATE bas_sync_checkpoints SET last_record_ts = now() - interval '334 days' WHERE point_id = ${f.sat}`;
      await hideAsStopped(tx, f.sat);

      expect(await riskOf(tx, f.sat)).toBe("stopped_at_station");
    });
  });

  it("only while the newest record is still the one it was hidden on", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);
      await tx.$executeRaw`
        UPDATE bas_sync_checkpoints SET last_record_ts = now() - interval '334 days' WHERE point_id = ${f.sat}`;
      await hideAsStopped(tx, f.sat);

      // The collector writes a newer record. The mark is still on the point -
      // the pass that clears it has not run - and the status is already gone.
      await tx.$executeRaw`
        UPDATE bas_sync_checkpoints SET last_record_ts = now() - interval '1 minute' WHERE point_id = ${f.sat}`;

      expect(await riskOf(tx, f.sat)).toBe("ok");
    });
  });

  it("reads empty_at_station for a point hidden as empty, until its first record", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);
      await tx.$executeRaw`
        UPDATE bas_points
           SET is_visible = false, hidden_source = 'auto', hidden_reason = 'empty_at_station'
         WHERE point_id = ${f.fanCmd}`;
      expect(await riskOf(tx, f.fanCmd)).toBe("empty_at_station");

      await tx.$executeRaw`
        INSERT INTO bas_sync_checkpoints (point_id, last_record_ts, last_status)
        VALUES (${f.fanCmd}, now() - interval '1 minute', 'ok')`;
      expect(await riskOf(tx, f.fanCmd)).not.toBe("empty_at_station");
    });
  });

  it("gives no status to a point a person hid, or one hidden as a duplicate copy", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);
      await tx.$executeRaw`
        UPDATE bas_points SET is_visible = false, hidden_source = 'manual' WHERE point_id = ${f.sat}`;
      await tx.$executeRaw`
        UPDATE bas_points
           SET is_visible = false, hidden_source = 'auto', hidden_reason = 'duplicate_copy', duplicate_of = ${f.sat}
         WHERE point_id = ${f.fanCmd}`;

      expect(await riskOf(tx, f.sat)).toBe("ok");
      expect(await riskOf(tx, f.fanCmd)).toBe("never_collected");
    });
  });

  it("still returns a row for every point: hiding filters nothing out of the view", async () => {
    await inRollback(async (tx) => {
      const f = await withData(tx);
      const before = await countRows(tx, `bas_v_collection_health WHERE site_id = ${f.siteId}`);
      await tx.$executeRaw`UPDATE bas_points SET is_visible = false, hidden_source = 'manual' WHERE point_id = ${f.sat}`;
      expect(await countRows(tx, `bas_v_collection_health WHERE site_id = ${f.siteId}`)).toBe(before);
    });
  });
});

describe("the 2026-12-09 view change needs no role script re-run", () => {
  /**
   * The claim at the top of the migration, proved with the migration's own
   * statement: CREATE OR REPLACE VIEW keeps every grant on the view, the three
   * appended columns are readable under the grant a role already holds, and
   * the view reads bas_data_gaps as its owner, so a reader needs no grant on
   * that table.
   */
  it("a role holding only SELECT on the view still reads it, new columns included, after the view is replaced", async () => {
    const sql = (
      await readFile(
        path.join(process.cwd(), "prisma/migrations/20261209150000_bas_data_lost_needs_evidence/migration.sql"),
        "utf8",
      )
    ).replace(/\r\n/g, "\n");
    const start = sql.indexOf("CREATE OR REPLACE VIEW bas_v_collection_health AS");
    const end = sql.indexOf(") ev;", start);
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    const createView = sql.slice(start, end + ") ev;".length);

    await inRollback(async (tx) => {
      const f = await withData(tx);
      await tx.$executeRawUnsafe(`CREATE ROLE zztest_health_reader NOLOGIN`);
      await tx.$executeRawUnsafe(`GRANT SELECT ON bas_v_collection_health TO zztest_health_reader`);

      // The migration's statement, run over a view that already has a grantee.
      await tx.$executeRawUnsafe(createView);

      const [priv] = await tx.$queryRaw<Array<{ view: boolean; col: boolean; gaps: boolean; points: boolean }>>`
        SELECT has_table_privilege('zztest_health_reader', 'bas_v_collection_health', 'SELECT') AS view,
               has_column_privilege('zztest_health_reader', 'bas_v_collection_health', 'loss_evidence', 'SELECT') AS col,
               has_table_privilege('zztest_health_reader', 'bas_data_gaps', 'SELECT') AS gaps,
               has_table_privilege('zztest_health_reader', 'bas_points', 'SELECT') AS points`;
      expect(priv).toEqual({ view: true, col: true, gaps: false, points: false });

      // And it really reads: as that role, with no grant on any table under it.
      await tx.$executeRawUnsafe(`SET LOCAL ROLE zztest_health_reader`);
      const rows = await tx.$queryRaw<Array<{ roll_risk: string; loss_evidence: string | null; seconds_behind: bigint | null }>>`
        SELECT roll_risk, loss_evidence, seconds_behind FROM bas_v_collection_health WHERE point_id = ${f.sat}`;
      await tx.$executeRawUnsafe(`RESET ROLE`);
      expect(rows).toHaveLength(1);
      expect(rows[0]?.roll_risk).toBe("ok");
    });
  });

  it("describes every appended column, for the dictionary the model reads", async () => {
    const rows = await testDb.$queryRaw<Array<{ column_name: string; column_description: string | null }>>`
      SELECT column_name, column_description FROM bas_v_data_dictionary
       WHERE object_name = 'bas_v_collection_health'
         AND column_name IN ('behind_since', 'seconds_behind', 'loss_evidence', 'roll_risk', 'seconds_since_last_record')`;
    expect(rows).toHaveLength(5);
    for (const row of rows) expect(row.column_description ?? "", row.column_name).not.toBe("");
    const roll = rows.find((r) => r.column_name === "roll_risk")!.column_description!;
    expect(roll).toContain("stopped_at_station");
    expect(roll).toContain("evidence");
  });
});
