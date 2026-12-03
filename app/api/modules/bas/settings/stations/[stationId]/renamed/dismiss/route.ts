import { ok, withBasSettings } from "@/lib/modules/bas/route-helpers";
import { settingsResult } from "@/lib/modules/bas/settings-http";
import { dismissRenamedPoint } from "@/lib/modules/bas/settings-service";
import { renamePairSchema, type RenamePairInput } from "@/lib/validation/bas-settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ROUTE = "/api/modules/bas/settings/stations/[stationId]/renamed/dismiss";

/**
 * "Not the same point" (2026-12-02): `{ oldPointId, newPointId }`, a pair
 * the rule proposes right now, never proposed again. Remembered in the old
 * point's `tags`, no migration; touches no reading and no other column.
 * 409 `rename_not_proposed` otherwise. Module admins only. Audited as
 * `bas.point_rename_dismissed`.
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
        () => dismissRenamedPoint(viewer, stationId, input),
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
