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
