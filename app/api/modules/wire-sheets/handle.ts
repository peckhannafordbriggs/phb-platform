import type { z } from "zod";
import { denialResponse, requireModuleAccess } from "@/lib/authz";
import { fail, ok, serverError, validationFailed } from "@/lib/api/response";
import { logUnexpected } from "@/lib/logger";
import { WIRE_SHEETS_MODULE_KEY } from "@/lib/modules/wire-sheets/constants";
import { WS_ERROR_STATUS, type WsResult } from "@/lib/modules/wire-sheets/result";

/**
 * The one shape every Tridium Niagara JSON write route has, so none of them
 * can skip a step: the grant check (anyone granted can do everything, decision
 * 2026-10-30; a missing grant is a 404 via denialResponse), strict body
 * validation (422), the service call, and the service's refusal mapped through
 * WS_ERROR_STATUS.
 */
export async function handleWrite<S extends z.ZodType, T>(
  request: Request,
  options: {
    route: string;
    event: string;
    schema: S | null;
    run: (actorId: string, body: z.infer<S>) => Promise<WsResult<T>>;
    status?: number;
  },
) {
  const access = await requireModuleAccess(WIRE_SHEETS_MODULE_KEY);
  if (!access.ok) return denialResponse(access.denial);

  let body: z.infer<S> = undefined as z.infer<S>;
  if (options.schema !== null) {
    const parsed = options.schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return validationFailed();
    body = parsed.data;
  }

  try {
    const result = await options.run(access.viewer.id, body);
    if (!result.ok) return fail(WS_ERROR_STATUS[result.code], result.code, result.message);
    return ok(result.data, options.status);
  } catch (error) {
    logUnexpected(options.event, error, { route: options.route, employeeId: access.viewer.id });
    return serverError();
  }
}

export type IdParams = { params: Promise<{ id: string }> };
export type DocParams = { params: Promise<{ id: string; docId: string }> };
