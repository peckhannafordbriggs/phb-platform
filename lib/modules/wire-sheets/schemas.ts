import { z } from "zod";
import { NAME_MAX } from "./result";
import { DOCUMENT_KINDS } from "./vocab";

/**
 * Request shapes, shared by the routes and the tests. Strict, so a misspelled
 * field is a 422 instead of a silent no-op (the CIP, BAS and FP rule).
 */

const name = z.string().max(NAME_MAX);

export const createProjectSchema = z.strictObject({
  name,
  jobNumber: name.nullable().optional(),
});

export const updateProjectSchema = z.strictObject({
  name: name.optional(),
  jobNumber: name.nullable().optional(),
});

/** The form fields that travel beside the file in an upload. The file is checked by the service. */
export const uploadFieldsSchema = z.strictObject({
  kind: z.enum(DOCUMENT_KINDS),
  revision: name.nullable().optional(),
});

/** One analysis: the equipment as the SOO names it, one SOO, and the wire sheets that implement it. */
export const startAnalysisSchema = z.strictObject({
  equipment: z.string().max(100),
  sooDocumentId: z.string().regex(/^[1-9]\d{0,18}$/),
  wireSheetDocumentIds: z.array(z.string().regex(/^[1-9]\d{0,18}$/)).max(20),
});

export type CreateProjectInput = z.infer<typeof createProjectSchema>;
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;
export type UploadFields = z.infer<typeof uploadFieldsSchema>;
export type StartAnalysisInput = z.infer<typeof startAnalysisSchema>;
