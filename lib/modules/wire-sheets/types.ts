import type { DocumentKind, MimeType, ParseStatus } from "./vocab";

/**
 * The shapes the Tridium Niagara screens and routes use. Closed vocabularies
 * live in ./vocab.ts beside the CHECK constraints that hold them.
 */

export interface WsProjectSummary {
  id: string;
  name: string;
  jobNumber: string | null;
  /** Null when the employee row is gone. */
  createdBy: string | null;
  createdAt: string;
  sooCount: number;
  wireSheetCount: number;
  /** The newest upload, or the project's creation when it has none. */
  lastActivityAt: string;
}

export type WsProject = WsProjectSummary;

export interface WsDocumentSummary {
  id: string;
  kind: DocumentKind;
  fileName: string;
  mimeType: MimeType;
  sizeBytes: number;
  revision: string | null;
  parseStatus: ParseStatus;
  /** False until a parser has read the file. Every upload before milestone 5 is unread. */
  read: boolean;
  /** Null when the employee row is gone. */
  uploadedBy: string | null;
  uploadedAt: string;
}

export interface WsHistoryEntry {
  id: string;
  at: string;
  sentence: string;
}
