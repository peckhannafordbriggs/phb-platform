/**
 * The module's closed vocabularies. The CHECK constraints in add_ws_tables hold
 * the same values; tests/ws-schema.test.ts reads them back out of the catalog.
 */

export const DOCUMENT_KINDS = ["soo", "wire_sheet"] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

/** Decided from the file's first bytes, never from its name or the browser's claim. */
export const MIME_TYPES = ["application/pdf", "image/png"] as const;
export type MimeType = (typeof MIME_TYPES)[number];

/**
 * parsed:   read completely.
 * partial:  read, with something the parser could not place (its warnings say what).
 * unparsed: nothing read from it. A screenshot or a scan, or a file uploaded
 *           before reading was built: those have no parser_version, and
 *           reading them again fills it in.
 * failed:   the file could not be opened as what it claims to be.
 */
export const PARSE_STATUSES = ["parsed", "partial", "unparsed", "failed"] as const;
export type ParseStatus = (typeof PARSE_STATUSES)[number];

/**
 * extracting: the model is reading the SOO.
 * extracted:  requirements are stored, not yet compared.
 * comparing:  the model is checking them against the wire sheets.
 * done:       every requirement has a result and the run has an overall result.
 * failed:     the run stopped; `error` says why. Requirements already stored stay.
 */
export const ANALYSIS_STATUSES = ["extracting", "extracted", "comparing", "done", "failed"] as const;
export type AnalysisStatus = (typeof ANALYSIS_STATUSES)[number];

/** What kind of behaviour a requirement describes. The model picks one; the screen groups by it. */
export const REQUIREMENT_CATEGORIES = [
  "mode",
  "setpoint",
  "control",
  "timing",
  "alarm",
  "interlock",
  "safety",
  "failure_position",
  "monitoring",
  "other",
] as const;
export type RequirementCategory = (typeof REQUIREMENT_CATEGORIES)[number];

/**
 * One requirement against the wire sheet evidence (docs/niagara-plan.md):
 * supported:             the sheet shows it, and the finding cites where.
 * potential_mismatch:    the sheet shows something that departs from it, cited. Absence alone is never this.
 * insufficient_evidence: the sheet cannot settle it (a value not printed, an alarm extension, another folder).
 * conflicting:           the SOO disagrees with itself.
 * not_applicable:        not controller logic: hardware, installation, equipment selection.
 */
export const FINDING_RESULTS = ["supported", "potential_mismatch", "insufficient_evidence", "conflicting", "not_applicable"] as const;
export type FindingResult = (typeof FINDING_RESULTS)[number];

export const SEVERITIES = ["high", "medium", "low"] as const;
export type Severity = (typeof SEVERITIES)[number];

/** Computed by code from the findings, never by the model. */
export const OVERALL_RESULTS = ["pass", "fail", "incomplete"] as const;
export type OverallResult = (typeof OVERALL_RESULTS)[number];
