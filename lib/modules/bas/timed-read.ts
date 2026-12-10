import type { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db";
import { logger } from "@/lib/logger";
import { BasError } from "./errors";

/**
 * A read that is several statements inside one interactive transaction, with a
 * limit somebody chose, a database that stops a little before it, and one log
 * line saying where the time went (2026-12-10).
 *
 * WHY IT EXISTS. `getCollectionHealth` ran its sixteen statements inside
 * `prisma.$transaction(fn)` with no options, which is Prisma's default: the
 * transaction expires 5,000 ms after it begins. On 9 December production logged
 * two first loads of Collection Health at 5,525 ms and 8,529 ms, each stopped
 * at a different statement - so it was the total that ran over, not one query -
 * and the screen said "That did not load" until it was reloaded. Nothing had
 * decided that 5 seconds was the right limit; nothing said which part was slow.
 *
 * THE RULE, AND THE TWO LIMITS (the owner's, 2026-12-10).
 *
 *   A PAGE A PERSON OPENS ON PURPOSE AND WAITS FOR gets 20 seconds
 *   (`BAS_PAGE_READ_LIMIT`): Collection Health, Point Explorer, the readings
 *   table, and Projects. Twenty against three numbers - the slowest load seen
 *   was 8.5 s, so it clears that more than twice over; Collection Health and
 *   Projects poll every 60 s, so a request cut off at 20 s is never still
 *   running when its successor starts; and it is a ceiling for a cold start,
 *   not a target.
 *
 *   A CARD ON A LANDING PAGE GIVES UP EARLY AND FAILS SOFT (`BAS_CARD_READ_LIMIT`,
 *   5 seconds): Home's Building Automation card and Home's "new data gaps"
 *   line, AND NOTHING ELSE. Five is what both ran on before this file
 *   existed. Nobody opened Home to wait for a BAS figure: a slow read there
 *   is caught by its caller and the card says the figure is unavailable,
 *   while the rest of the page is drawn.
 *
 *   Projects is the module's own first tab - a person opened Building
 *   Automation to see it, and nothing catches its failure but "That did not
 *   load" - so it is a page, whatever its tiles look like. For a few hours on
 *   2026-12-10 it had the card's limit; production then measured that read at
 *   4.57 s, past the card's 4.5 s database stop, and the owner moved it.
 *
 * Every caller names its limit. There is no default, on purpose: the defect
 * this file answers was a limit nobody had chosen.
 *
 * `maxWait` - how long Prisma waits to be given a connection and begin - is
 * written down at its default, 2,000 ms. Nothing observed says it is wrong; the
 * `begin` number on the log line is how it would be found if it were.
 *
 * THE DATABASE STOPS FIRST. When Prisma's limit passes it does not cancel the
 * statement that is running: it marks the transaction expired, queues ROLLBACK
 * behind that statement on the same connection, and refuses the NEXT one ("A
 * query cannot be executed on an expired transaction"). So a cut-off request
 * waits for its last statement however long that takes (measured: a 30-second
 * statement under a 2-second limit failed after 30.3 seconds). Here every
 * section first sets `statement_timeout` to what is left of the database's
 * budget - the limit less its margin, 18.5 s for a page and 4.5 s for a card -
 * so PostgreSQL cancels the running statement itself, before Prisma's limit,
 * and the error that reaches the log (`57014`, "canceling statement due to
 * statement timeout") arrives while the section it belongs to is still known.
 * A section that would start with nothing left is refused without being sent.
 *
 * It is set with `set_config(..., true)`, which is SET LOCAL: it ends with the
 * transaction, so a pooled connection never carries it to the next request.
 * That is also why this is safe only inside the transaction and is done
 * nowhere else. The cost is one extra round trip per section.
 *
 * THE LOG LINE, `bas.route_timing`, once per read, on success and on failure:
 * the route, the outcome, the total, the limit, and the milliseconds each
 * section took. NUMBERS AND SECTION NAMES ONLY. A section name is a literal in
 * the calling code; nothing from a row, a request or a person is on the line.
 * See runbook.md -> *Collection Health says "That did not load" on a first
 * load and works on reload*.
 *
 * NOT A CACHE AND NOT A REWRITE. Every statement is the one it was.
 */

/** A read's limit, and how long before it PostgreSQL cancels the running statement. */
export interface BasReadLimit {
  /** The transaction's limit, in milliseconds. Prisma's `timeout`. */
  readonly timeoutMs: number;
  /** The database's budget is `timeoutMs` less this. */
  readonly dbStopMarginMs: number;
}

/** A page a person opens on purpose and waits for. See the file comment. */
export const BAS_PAGE_READ_LIMIT: BasReadLimit = Object.freeze({
  timeoutMs: 20_000,
  dbStopMarginMs: 1_500,
});

/**
 * A card on a landing page: gives up early, and its caller fails soft. The
 * margin is half a second rather than the page's 1.5 s scaled exactly (375 ms),
 * because what it has to cover - the cancel reaching the client before
 * Prisma's own timer fires - does not shrink with the limit.
 */
export const BAS_CARD_READ_LIMIT: BasReadLimit = Object.freeze({
  timeoutMs: 5_000,
  dbStopMarginMs: 500,
});

/** Prisma's default wait for a connection, written down rather than inherited. */
export const BAS_READ_MAX_WAIT_MS = 2_000;

export const BAS_ROUTE_TIMING_EVENT = "bas.route_timing";

/**
 * Runs one named part of the read and records how long it took. A name used
 * twice is summed. Everything that touches `tx` goes through one.
 */
export type ReadSection = <R>(name: string, run: () => Promise<R>) => Promise<R>;

export interface TimedReadOptions {
  /**
   * What the log line calls this read: the route's path, or a caller's own
   * label where there is no route (Home's two calls).
   */
  route: string;
  /** `BAS_PAGE_READ_LIMIT` or `BAS_CARD_READ_LIMIT`. Tests pass small ones. */
  limit: BasReadLimit;
  /** For tests. Production callers leave it alone. */
  maxWaitMs?: number;
}

/**
 * The database's budget was already spent when a section was about to start.
 * The statement is not sent. The word "timeout" is in the message so the
 * runbook's log query finds it beside PostgreSQL's own.
 */
export class BasReadDeadlineError extends Error {
  constructor(
    readonly section: string,
    readonly budgetMs: number,
  ) {
    super(
      `BAS read timeout: the ${budgetMs} ms database budget was spent before section "${section}" started.`,
    );
    this.name = "BasReadDeadlineError";
  }
}

/** The two sections the helper measures itself, around the caller's own. */
export const BEGIN_SECTION = "begin";
export const COMMIT_SECTION = "commit";

export async function timedRead<T>(
  options: TimedReadOptions,
  work: (tx: Prisma.TransactionClient, section: ReadSection) => Promise<T>,
): Promise<T> {
  const timeoutMs = options.limit.timeoutMs;
  const maxWaitMs = options.maxWaitMs ?? BAS_READ_MAX_WAIT_MS;
  const budgetMs = timeoutMs - options.limit.dbStopMarginMs;

  const sectionsMs: Record<string, number> = {};
  const record = (name: string, since: number) => {
    sectionsMs[name] = (sectionsMs[name] ?? 0) + Math.round(performance.now() - since);
  };

  const askedAt = performance.now();
  // Which part is running (read only when something throws), and when the
  // caller's work returned. On an object, because both are written inside the
  // callback and read outside it.
  const state: { running: string | null; returnedAt: number | null } = {
    running: BEGIN_SECTION,
    returnedAt: null,
  };

  try {
    const result = await prisma.$transaction(
      async (tx) => {
        // Prisma starts its clock when the transaction begins, which is the
        // instant before this callback is called. Ours starts here.
        const beganAt = performance.now();
        record(BEGIN_SECTION, askedAt);
        state.running = null;

        const section: ReadSection = async (name, run) => {
          const startedAt = performance.now();
          state.running = name;
          try {
            const left = Math.floor(budgetMs - (startedAt - beganAt));
            if (left <= 0) throw new BasReadDeadlineError(name, budgetMs);
            // Transaction-local (the third argument), in milliseconds.
            await tx.$queryRaw`SELECT set_config('statement_timeout', ${String(left)}, true)`;
            const value = await run();
            state.running = null;
            return value;
          } finally {
            record(name, startedAt);
          }
        };

        const value = await work(tx, section);
        state.returnedAt = performance.now();
        state.running = COMMIT_SECTION;
        return value;
      },
      { timeout: timeoutMs, maxWait: maxWaitMs },
    );

    if (state.returnedAt !== null) record(COMMIT_SECTION, state.returnedAt);
    logger.info(BAS_ROUTE_TIMING_EVENT, {
      route: options.route,
      outcome: "ok",
      durationMs: Math.round(performance.now() - askedAt),
      limitMs: timeoutMs,
      sectionsMs,
    });
    return result;
  } catch (error) {
    if (state.returnedAt !== null) record(COMMIT_SECTION, state.returnedAt);
    // A BasError is the read refusing what was asked for - a building this
    // person may not see - and the route answers 404. It is not slowness and
    // not a fault, and the line says so.
    const refused = error instanceof BasError;
    const fields = {
      route: options.route,
      outcome: refused ? "refused" : "failed",
      durationMs: Math.round(performance.now() - askedAt),
      limitMs: timeoutMs,
      sectionsMs,
      ...(state.running === null ? {} : { failedSection: state.running }),
    };
    if (refused) logger.info(BAS_ROUTE_TIMING_EVENT, fields);
    else logger.warn(BAS_ROUTE_TIMING_EVENT, fields);
    throw error;
  }
}
