import type { NextResponse } from "next/server";
import {
  denialResponse,
  requireModuleAccess,
  requireModuleAdmin,
  type AccessResult,
  type Viewer,
} from "@/lib/authz";
import { fail, ok, validationFailed } from "@/lib/api/response";
import { prisma } from "@/lib/db";
import { logUnexpected, logger } from "@/lib/logger";
import { BAS_MODULE_KEY } from "./constants";

/**
 * The wrapper every BAS route uses, modelled on
 * lib/modules/change-orders/mail/route-helpers.ts.
 *
 * Because the wrapper is what calls requireModuleAccess, a route cannot be
 * written without the grant check. Handlers below this point must never call
 * requireModuleAccess themselves - if a handler needs the viewer it is handed
 * one, and if it is not wrapped it has no viewer at all.
 */
export type ParsedInput<T> =
  | { ok: true; data: T }
  /**
   * A refused body. 422 `validation_failed` unless the hook names another
   * status and code: the Reports routes answer 400 `limits_removed` to a
   * key the API no longer has (2026-11-12), so an old client fails loudly.
   */
  | { ok: false; message?: string; status?: number; code?: string };

/**
 * Why the platform can be "connected" to Postgres and still have no BAS data.
 *
 * The bas_* tables arrive in a migration (add_bas_tables), and a database that
 * has the platform's own tables but not that migration is a real state - a fresh
 * environment where `migrate deploy` has not run, or a restore from a backup
 * predating B1. Prisma would answer with a raw `relation "bas_points" does not
 * exist`, once per panel. This turns it into one honest answer.
 *
 * `unreachable` is the database itself failing, which is not specific to BAS but
 * reaches the caller through the same door.
 */
type BasAvailability =
  | { available: true }
  | {
      available: false;
      reason: "schema_missing" | "unreachable";
      /** Server-side diagnostics. Never serialised into a response. */
      detail: string;
    };

/**
 * The affirmative answer is cached for the life of the process. The negative
 * answers are not, and that asymmetry is the whole design.
 *
 * B2 left this uncached because it was one `to_regclass` on one ping route.
 * Collection Health polls, so the same catalog lookup now runs on every refresh
 * to detect a condition that changes when a migration is applied and at no other
 * time.
 *
 * Caching only `available: true` keeps the property that made it uncached in the
 * first place. A database that gains the add_bas_tables migration is picked up on
 * the very next request, because "missing" was never remembered. Going the other
 * way needs someone to DROP the table out from under a running process, which is
 * not a state worth paying a round trip per panel to notice.
 *
 * `unreachable` is deliberately in the same not-cached bucket: a five-second
 * Postgres blip must not leave the module dark until the container restarts.
 *
 * Process-local on purpose. There is no shared cache to invalidate and no
 * revalidation window to reason about - a new revision starts with an empty one.
 */
let schemaConfirmed = false;

/** Test-only. Nothing in the application calls this. */
export function resetBasAvailabilityCache(): void {
  schemaConfirmed = false;
}

export async function basDataAvailability(): Promise<BasAvailability> {
  if (schemaConfirmed) return { available: true };

  try {
    // bas_readings stands in for the whole schema: it is the last table the
    // migration creates and the one every screen ultimately joins to.
    const rows = await prisma.$queryRaw<
      Array<{ present: boolean }>
    >`SELECT to_regclass('public.bas_readings') IS NOT NULL AS present`;

    if (rows[0]?.present !== true) {
      return {
        available: false,
        reason: "schema_missing",
        detail:
          "public.bas_readings does not exist. The add_bas_tables migration " +
          "has not been applied to this database.",
      };
    }

    schemaConfirmed = true;
    return { available: true };
  } catch (error) {
    return {
      available: false,
      reason: "unreachable",
      detail: error instanceof Error ? error.message : String(error),
    };
  }
}

/** One non-technical string for both reasons. Neither is the caller's fault. */
const UNAVAILABLE_MESSAGE =
  "Building automation data is not available right now. Contact IT.";

/**
 * The order of the three steps is deliberate, and is the same order withMailbox
 * uses.
 *
 *   1. Authorization. An unauthenticated caller learns nothing else, including
 *      what a valid body would look like. A caller without the grant gets 404,
 *      not 403 - the platform does not confirm that a module exists to someone
 *      who cannot use it.
 *   2. Validation. A malformed request is malformed whether or not the BAS
 *      tables happen to be present, so it is answered honestly.
 *   3. Availability. Only then is "there is no BAS data here" the answer.
 */
export async function withBas<T = undefined>(
  route: string,
  handler: (viewer: Viewer, input: T) => Promise<NextResponse>,
  parse?: () => Promise<ParsedInput<T>>,
): Promise<NextResponse> {
  return guarded(requireModuleAccess(BAS_MODULE_KEY), route, handler, parse);
}

/**
 * The same wrapper for the module's SETTINGS routes, differing in one line: the
 * guard is `requireModuleAdmin`, so the caller needs the BAS grant AND that
 * grant's `is_module_admin` flag (B7.2).
 *
 * A separate wrapper rather than a boolean argument to `withBas`. A flag would
 * make the unguarded-by-default case the one you get by forgetting to pass
 * something, and the whole point of these wrappers is that the guard is not
 * something a route can forget. `tests/bas-settings.test.ts` walks
 * app/api/modules/bas/settings/** and fails any handler that does not use this.
 *
 * Also the wrapper of the one route behind Collection Health
 * (/api/modules/bas/collection-health, 2026-12-07): that screen is the module
 * admins' alone and takes the Settings check as it is, rather than a second
 * wrapper that would be this one under another name.
 * `tests/bas-collection-health-admin-only.test.tsx` holds it there.
 *
 * The denial is 404, not 403 - see requireModuleAdmin. Everything after the
 * guard is shared with withBas, including the schema-availability check, so the
 * two cannot drift on how they report an unmigrated database.
 */
export async function withBasSettings<T = undefined>(
  route: string,
  handler: (viewer: Viewer, input: T) => Promise<NextResponse>,
  parse?: () => Promise<ParsedInput<T>>,
): Promise<NextResponse> {
  return guarded(requireModuleAdmin(BAS_MODULE_KEY), route, handler, parse);
}

async function guarded<T>(
  guard: Promise<AccessResult>,
  route: string,
  handler: (viewer: Viewer, input: T) => Promise<NextResponse>,
  parse?: () => Promise<ParsedInput<T>>,
): Promise<NextResponse> {
  const access = await guard;
  if (!access.ok) return denialResponse(access.denial);

  let input = undefined as T;
  if (parse !== undefined) {
    const parsed = await parse();
    if (!parsed.ok) {
      return parsed.status !== undefined && parsed.code !== undefined
        ? fail(parsed.status, parsed.code, parsed.message ?? "The submitted values are not valid.")
        : validationFailed(parsed.message);
    }
    input = parsed.data;
  }

  const availability = await basDataAvailability();
  if (!availability.available) {
    // The reason is named in the log and not in the response: an operator needs
    // to know which of the two it is, a browser does not.
    logger.error("bas.unavailable", {
      route,
      employeeId: access.viewer.id,
      moduleKey: BAS_MODULE_KEY,
      outcome: availability.reason,
      reason: availability.detail,
    });

    return fail(500, "bas_unavailable", UNAVAILABLE_MESSAGE);
  }

  try {
    return await handler(access.viewer, input);
  } catch (error) {
    logUnexpected("bas.route_failed", error, { route });
    return fail(500, "server_error", "Something went wrong. Try again.");
  }
}

export { ok };
