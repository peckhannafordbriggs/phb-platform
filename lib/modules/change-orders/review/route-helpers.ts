import type { NextResponse } from "next/server";
import { validationFailed } from "@/lib/api/response";
import { denialResponse, requireModuleAccess, type Viewer } from "@/lib/authz";
import { CHANGE_ORDERS_MODULE_KEY } from "@/lib/modules/change-orders/constants";
import type { ParsedInput } from "@/lib/modules/change-orders/mail/route-helpers";
import { ReviewError } from "./errors";
import { reviewErrorResponse, reviewRouteError } from "./http";
import {
  reviewConnectionStatus,
  reviewService,
  type ChangeOrderReviewService,
} from "./service";

/**
 * The wrapper every review route uses, mirroring mail/route-helpers.ts.
 *
 * Because the wrapper is what calls requireModuleAccess, a route cannot be
 * written without the grant check. The Needs Review tab is part of the Change
 * Orders module and keys on the same grant: anyone who may read the mailbox
 * may read the notes about it, and nobody else may.
 *
 * Authorization first, so an unauthenticated caller learns nothing - not even
 * that the folder is unconfigured. Then, for the one route that takes a body,
 * validation, so a malformed request is answered honestly whether or not the
 * folder is connected - the withMailbox order. Then "is the folder
 * configured", answered once here rather than by each handler, so the tab
 * renders one not-connected state instead of a failure per pane.
 */
export async function withReview<T = undefined>(
  route: string,
  handler: (service: ChangeOrderReviewService, viewer: Viewer, input: T) => Promise<NextResponse>,
  parse?: () => Promise<ParsedInput<T>>,
): Promise<NextResponse> {
  const access = await requireModuleAccess(CHANGE_ORDERS_MODULE_KEY);
  if (!access.ok) return denialResponse(access.denial);

  try {
    let input = undefined as T;
    if (parse !== undefined) {
      const parsed = await parse();
      if (!parsed.ok) return validationFailed(parsed.message);
      input = parsed.data;
    }

    const status = reviewConnectionStatus();
    if (!status.configured) {
      return reviewErrorResponse(
        new ReviewError("not_configured", {
          detail: `Missing review configuration: ${status.missing.join(", ")}`,
        }),
      );
    }

    return await handler(reviewService(), access.viewer, input);
  } catch (error) {
    return reviewRouteError(route, error);
  }
}

/**
 * For a MAIL route that was told which note it is acting from - the respond
 * route, when a reply is started on the Needs Review tab: null when the note
 * is in the review folder, or the review route's own refusal when it is not
 * (or the folder is not connected, or cannot be read).
 *
 * The caller has already passed withMailbox's grant check, which is the same
 * Change Orders grant every review route keys on. This reads the note - GET,
 * like everything in this library - and writes nothing.
 */
export async function confirmNoteInFolder(
  route: string,
  noteId: string,
): Promise<NextResponse | null> {
  try {
    const status = reviewConnectionStatus();
    if (!status.configured) {
      return reviewErrorResponse(
        new ReviewError("not_configured", {
          detail: `Missing review configuration: ${status.missing.join(", ")}`,
        }),
      );
    }
    await reviewService().readNote(noteId);
    return null;
  } catch (error) {
    return reviewRouteError(route, error);
  }
}
