import { Prisma } from "@/lib/generated/prisma/client";

/**
 * Every write returns a result instead of throwing, the Freeze Protection and
 * CIP shape. Routes turn a code into a status with WS_ERROR_STATUS and nothing else.
 */

export type WsErrorCode = "not_found" | "invalid" | "duplicate_file" | "too_large" | "unsupported_file" | "busy" | "not_configured";

export type WsResult<T> = { ok: true; data: T } | { ok: false; code: WsErrorCode; message: string };

export const WS_ERROR_STATUS: Record<WsErrorCode, number> = {
  not_found: 404,
  invalid: 422,
  duplicate_file: 409,
  too_large: 413,
  unsupported_file: 415,
  busy: 409,
  not_configured: 503,
};

export const ok = <T>(data: T): WsResult<T> => ({ ok: true, data });
export const fail = <T>(code: WsErrorCode, message: string): WsResult<T> => ({ ok: false, code, message });

/** A route param to an id, or null for anything that is not a positive whole number. */
export function parseId(raw: string): bigint | null {
  return /^[1-9]\d{0,18}$/.test(raw) ? BigInt(raw) : null;
}

export const isUniqueViolation = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";

/** Trimmed, with empty meaning absent. */
export function cleanText(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

export const NAME_MAX = 200;
