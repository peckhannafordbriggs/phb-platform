import type { AnalysisStatus, DocumentKind, FindingResult, MimeType, OverallResult, ParseStatus, RequirementCategory, Severity } from "./vocab";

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

/** What the parser found, in a line. Never the parse itself, which can be large. */
export type WsDocumentDigest =
  | {
      kind: "wire_sheet";
      folderPath: string | null;
      exportedOn: string | null;
      blocks: number;
      wires: number;
      links: number;
      warnings: string[];
      /** Findings from lintWireSheet; null when the sheet must be read again first. */
      checks: number | null;
    }
  | { kind: "soo"; pages: number; paragraphs: number };

export interface WsDocumentSummary {
  id: string;
  kind: DocumentKind;
  fileName: string;
  mimeType: MimeType;
  sizeBytes: number;
  revision: string | null;
  parseStatus: ParseStatus;
  /** Why reading failed, when it did. */
  parseError: string | null;
  /** False until a parser has read the file: wire sheets uploaded before milestone 5, SOOs before milestone 6. */
  read: boolean;
  /** A parser exists for this file and has not read it, or read it with an older version. */
  canReadAgain: boolean;
  digest: WsDocumentDigest | null;
  /** Null when the employee row is gone. */
  uploadedBy: string | null;
  uploadedAt: string;
}

/** One piece of wire sheet evidence a finding rests on. `label` says what the sheet shows there, ref included. */
export interface WsCitation {
  /** "S1", "S2": the run's wire sheets in scope order. */
  sheet: string;
  /** "W3", "L5", a block name, or Block.Slot. */
  ref: string;
  label: string;
}

/** A requirement as extracted from the SOO, before any comparison. */
export interface WsExtractedRequirement {
  ordinal: number;
  category: RequirementCategory;
  text: string;
  paragraphId: string;
  quote: string;
}

export interface WsRequirement extends WsExtractedRequirement {
  /** Null until the run compares. */
  result: FindingResult | null;
  severity: Severity | null;
  reasoning: string | null;
  citations: WsCitation[];
  evidenceNeeded: string | null;
  /** Set when code changed or trimmed the model's answer. */
  checkerNote: string | null;
}

/** A requirement the model gave that code refused, and why. Shown, never used. */
export interface WsRejectedRequirement {
  text: string;
  paragraphId: string;
  quote: string;
  reason: string;
}

export interface WsAnalysis {
  id: string;
  equipment: string;
  /** Null when the SOO was removed after the run. */
  soo: { id: string; fileName: string; revision: string | null } | null;
  wireSheets: Array<{ id: string; fileName: string | null }>;
  /** "stalled" is a run left extracting or comparing for over five minutes: the request died. */
  status: AnalysisStatus | "stalled";
  /** Computed by code once every requirement has a result. */
  overallResult: OverallResult | null;
  model: string;
  error: string | null;
  createdBy: string | null;
  createdAt: string;
  finishedAt: string | null;
  requirements: WsRequirement[];
  rejected: WsRejectedRequirement[];
}

export interface WsHistoryEntry {
  id: string;
  at: string;
  sentence: string;
}
