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
 * extracted:  requirements are stored (milestone 7 ends here).
 * failed:     the run stopped; `error` says why.
 */
export const ANALYSIS_STATUSES = ["extracting", "extracted", "failed"] as const;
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
