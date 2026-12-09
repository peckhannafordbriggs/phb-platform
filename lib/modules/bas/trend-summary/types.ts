import type { TrendFacts } from "./facts";

/**
 * What "Explain this trend" answers. Pure types, so the page's client code
 * can name them without importing the service.
 *
 * 2026-11-20: 3-5 sentences describing the chart. 2026-11-30: a diagnostic
 * read of the equipment - an assessment, a headline, what was seen and what
 * it means, possible causes each with its evidence level, what to check next
 * and what the data could not show - from a facts packet code computed over
 * the point and the related points chosen for it by rule (facts.ts,
 * related.ts).
 */

export type TrendSummaryState =
  | "written"
  | "withheld"
  | "no_data"
  | "not_summarisable"
  | "not_configured"
  | "over_ceiling"
  | "rate_limited";

export type TrendAssessment = "normal" | "worth_a_look" | "concerning" | "inconclusive";

/** Observed: in the facts. Likely: the related-point facts support it. Possible: fits, cannot be confirmed. Cannot tell: not trended. */
export type EvidenceLevel = "observed" | "likely" | "possible" | "cannot_tell";

export type MattersFor = "comfort" | "energy" | "reliability" | "control" | "data";

export interface TrendFinding {
  /** What was seen - always Observed, from the facts. */
  seen: string;
  meaning: string;
  mattersFor: MattersFor;
  couldBeNormal: "yes" | "possibly" | "no";
  /** When it could be normal: the operation it would be normal for. */
  normalIf: string | null;
}

export interface TrendDiagnosis {
  assessment: TrendAssessment;
  headline: string;
  findings: TrendFinding[];
  causes: Array<{ cause: string; evidence: EvidenceLevel }>;
  /** `point` is a real point's exact name when the check is on one, else null. */
  checks: Array<{ check: string; point: string | null }>;
  /** What the data could not show, beyond what code already knows (`TrendSummaryResult.limitations`). */
  limitations: string[];
  /** The supporting numbers, kept out of the prose. */
  evidence: Array<{ label: string; value: string }>;
}

/** A related point the summary read, for the card's "Based on" line. */
export interface BasedOnPoint {
  pointId: string;
  name: string;
  role: string;
  relationship: string;
  /**
   * A "building-wide plant" point (the plant fallback, related.ts): the
   * equipment it is on, and the unit it is NOT linked to - both named on the
   * card. Absent for every other relationship.
   */
  buildingWide?: { equipment: string | null; notLinkedTo: string | null };
}

export interface TrendSummaryResult {
  state: TrendSummaryState;
  /** The model's answer, checked and normalised; null when there is none. */
  diagnosis: TrendDiagnosis | null;
  /** Why there is no diagnosis, in words; null when there is one. */
  message: string | null;
  /**
   * Code's own word on the data, shown before anything the model wrote:
   * poor (under the reports' coverage floor, stuck, or out of physical
   * range), gaps, or good. Null when there are no facts.
   */
  dataQuality: { verdict: "good" | "gaps" | "poor"; note: string | null } | null;
  /** What code knows the data cannot show: no role, no equipment, no occupied hours set. */
  limitations: string[];
  /** The related points the facts were computed over, in the order the rules chose them. */
  basedOn: BasedOnPoint[];
  /** The range the summary covers - the cached row's, on a cache hit. */
  rangeFrom: string;
  rangeTo: string;
  timezone: string | null;
  newestReadingAt: string | null;
  generatedAt: string | null;
  /** True when this came from an earlier call and cost nothing now. */
  cached: boolean;
  costUsd: number;
  model: string | null;
  facts: TrendFacts | null;
}
