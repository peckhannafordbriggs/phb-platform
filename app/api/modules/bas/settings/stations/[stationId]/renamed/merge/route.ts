import { ok, withBasSettings } from "@/lib/modules/bas/route-helpers";
import { settingsResult } from "@/lib/modules/bas/settings-http";
import { mergeRenamedPoint } from "@/lib/modules/bas/settings-service";
import { renamePairSchema, type RenamePairInput } from "@/lib/validation/bas-settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ROUTE = "/api/modules/bas/settings/stations/[stationId]/renamed/merge";

/**
 * Merge one renamed-history pair, confirmed by a person (2026-12-02):
 * `{ oldPointId, newPointId }`.
 *
 * The service re-checks, under a row lock on both points, that the rule
 * proposes exactly this pair on this station NOW, and refuses anything else:
 * 409 `rename_not_proposed`, 409 `rename_already_merged` for a second click,
 * 409 `rename_readings_conflict` when the two hold different values at one
 * instant, 404 for a point not on this station. Any refusal, and any failure
 * part-way, writes nothing - it is one transaction.
 *
 * There is no scheduled or bulk path to this: one pair per request, one
 * request per click. Module admins only. Audited as `bas.point_rename_merged`.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ stationId: string }> },
) {
  return withBasSettings(
    ROUTE,
    async (viewer, input: RenamePairInput) => {
      const { stationId } = await params;
      return settingsResult(
        () => mergeRenamedPoint(viewer, stationId, input),
        (result) => ok(result),
      );
    },
    async () => {
      const body: unknown = await request.json().catch(() => null);
      const parsed = renamePairSchema.safeParse(body);
      if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message };
      return { ok: true, data: parsed.data };
    },
  );
}
