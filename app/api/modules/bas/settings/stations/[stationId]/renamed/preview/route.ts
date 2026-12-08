import { ok, withBasSettings } from "@/lib/modules/bas/route-helpers";
import { settingsResult } from "@/lib/modules/bas/settings-http";
import { previewRenamedPointMerge } from "@/lib/modules/bas/settings-service";
import { renamePairSchema, type RenamePairInput } from "@/lib/validation/bas-settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ROUTE = "/api/modules/bas/settings/stations/[stationId]/renamed/preview";

/**
 * What Merge would do to one proposed pair (2026-12-02), measured from the
 * database and WRITING NOTHING: the readings that move, the duplicates
 * dropped, any reading at the same instant with a different value (which
 * refuses the merge), the gap that will be recorded or extended, what the
 * point will be called, and what else moves. A GET, because it changes
 * nothing; the pair is `?old=<id>&new=<id>`.
 *
 * 409 `rename_not_proposed` for a pair the rule does not propose right now;
 * 404 for a point not on this station. Module admins only.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ stationId: string }> },
) {
  return withBasSettings(
    ROUTE,
    async (viewer, input: RenamePairInput) => {
      const { stationId } = await params;
      return settingsResult(
        () => previewRenamedPointMerge(viewer, stationId, input),
        (preview) => ok(preview),
      );
    },
    async () => {
      const query = new URL(request.url).searchParams;
      const parsed = renamePairSchema.safeParse({
        oldPointId: query.get("old") ?? "",
        newPointId: query.get("new") ?? "",
      });
      if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message };
      return { ok: true, data: parsed.data };
    },
  );
}
