import type { PointSeries } from "@/lib/modules/bas/reports/engine/types";

/**
 * A series a test writes out by hand, before the coverage fields
 * (2026-12-04). The engine's loaders decide those from the readings
 * (reports/engine/series.ts `withCoverage`); a test that states an interval
 * and a coverage outright gets the fields that go with them: judged when it
 * has an interval, and the share missing that its stated coverage implies.
 * A test about the coverage rule itself builds its series through
 * `withCoverage` instead, or sets the fields.
 */
export type HandmadeSeries = Omit<PointSeries, "coverageJudged" | "noInterval" | "missingShare" | "holeMs" | "longestHole"> &
  Partial<Pick<PointSeries, "coverageJudged" | "noInterval" | "missingShare" | "holeMs" | "longestHole">>;

export function handmade(series: HandmadeSeries): PointSeries {
  return {
    coverageJudged: series.intervalS !== null,
    noInterval: series.intervalS === null ? "logs_on_change" : null,
    missingShare: Math.max(0, 1 - series.coverage),
    holeMs: 0,
    longestHole: null,
    ...series,
  };
}
