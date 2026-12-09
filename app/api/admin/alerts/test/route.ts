import { fail, ok } from "@/lib/api/response";
import { invalidBody, withAdmin } from "@/lib/admin/route-helpers";
import { isAlertKind } from "@/lib/alerts/kinds";
import { alertRecipientCount } from "@/lib/alerts/recipients";
import { requestTestAlert } from "@/lib/alerts/state";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Ask for a TEST of one platform alert (2026-12-09). Platform admins only.
 *
 * This route SENDS NOTHING. It appends one audit row,
 * `alert.test_requested`, and the scheduler job's next pass - within fifteen
 * minutes - sends a clearly labelled test email to the alert's real
 * recipients and answers the row with `alert.test_sent`. The web app never
 * imports the mail sender (tests/bas-reports-email.test.ts walks the
 * imports), which is the same division a report's Send to me keeps.
 *
 * A test changes no alert's state: the two test actions are never read as
 * state (lib/alerts/state.ts), so a test cannot open, close, remind or
 * silence a real alert. One test per alert may wait at a time: a second
 * request while one waits is a 409, and nothing is written.
 */
export async function POST(request: Request) {
  return withAdmin("/api/admin/alerts/test", async (viewer) => {
    const body: unknown = await request.json().catch(() => null);
    // ONE field, `alert`, and any other is refused rather than ignored: a
    // request can say which alert to test and nothing else - above all not
    // who receives it. The recipients are the alert's own, read from the
    // access model by the scheduler when it sends (lib/alerts/recipients.ts).
    if (body === null || typeof body !== "object" || Array.isArray(body)) return invalidBody("Choose which alert to test.");
    const fields = body as Record<string, unknown>;
    if (Object.keys(fields).some((key) => key !== "alert")) {
      return invalidBody("A test alert takes one field, alert. Who receives it is not something a request can set.");
    }
    const alert = fields.alert;
    if (!isAlertKind(alert)) return invalidBody("Choose which alert to test.");

    const result = await requestTestAlert(alert, viewer.id);
    if (!result.ok) {
      return fail(409, "test_already_waiting", "A test of this alert is already waiting for the scheduler's next pass.");
    }
    return ok({ alert, requestedAt: result.requestedAt.toISOString(), recipients: await alertRecipientCount(alert) }, 202);
  });
}
