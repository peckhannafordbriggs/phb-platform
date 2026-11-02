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

export type CreateProjectInput = z.infer<typeof createProjectSchema>;
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;
export type UploadFields = z.infer<typeof uploadFieldsSchema>;
