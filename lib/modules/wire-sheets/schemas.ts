import { z } from "zod";
import { NAME_MAX } from "./result";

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

export type CreateProjectInput = z.infer<typeof createProjectSchema>;
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;
