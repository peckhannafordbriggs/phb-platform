import "./load-env";

/**
 * The Knowledge Base worker: runs the syncs the admin's Index button queues,
 * and the library change checks (lib/modules/knowledge-base/changes.ts):
 * Check now's, and the daily one once kb_source_check_due() says so.
 *
 *   npm run kb:worker            keep polling for work (local)
 *   npm run kb:worker -- --once  do at most one sync or one check, then exit
 *                                (a Container Apps Job execution)
 *
 * Needs DATABASE_URL and the KB source (KB_SHAREPOINT_LIBRARY_URL with the
 * PHB_PLATFORM_KB_APP_* identity, or KB_LOCAL_SOURCE_DIR locally). In Azure
 * the job (infra/main.bicep, kbWorkerJob) is started by its scaler when a
 * `queued` kb_sync_runs or kb_source_checks row appears or today's check is
 * due, and runs this with --once.
 *
 * Ctrl+C / SIGTERM stops after the sync in hand; one cut off mid-way stops
 * sending heartbeats and is closed by the next sync after ten minutes, and
 * the files it had not reached stay `pending` for the next one.
 */

const POLL_MS = 5_000;
const once = process.argv.includes("--once");
let stopping = false;

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    if (stopping) process.exit(1);
    stopping = true;
    console.log(`[kb-worker] ${signal}: finishing the current sync, then stopping. Press again to force.`);
  });
}

async function main() {
  const { claimQueuedKbSync, syncKnowledgeBase } = await import("../lib/modules/knowledge-base/sync");
  const { claimQueuedKbSourceCheck, runKbSourceCheck, startScheduledKbSourceCheck } = await import(
    "../lib/modules/knowledge-base/changes"
  );
  const { prisma } = await import("../lib/db");

  try {
    while (!stopping) {
      // One piece of work per turn, in this order: a queued sync, a queued
      // check (Check now), then today's scheduled check if it is due. The
      // scaler counts the same three (infra/main.bicep, kbWorkerJob).
      let worked = false;
      const claimed = await claimQueuedKbSync(new Date());
      if (claimed) {
        worked = true;
        console.log(`[kb-worker] sync ${claimed.id} (${claimed.trigger}) started`);
        const outcome = await syncKnowledgeBase({
          trigger: claimed.trigger,
          triggeredById: claimed.triggeredById,
          claimedId: claimed.id,
        });
        console.log(`[kb-worker] sync ${claimed.id} ${outcome.status}`, JSON.stringify(outcome));
        if (outcome.status === "failed") process.exitCode = 1;
      } else {
        const checkId =
          (await claimQueuedKbSourceCheck(new Date())) ?? (await startScheduledKbSourceCheck(new Date()));
        if (checkId) {
          worked = true;
          console.log(`[kb-worker] library check ${checkId} started`);
          const outcome = await runKbSourceCheck({ checkId });
          console.log(`[kb-worker] library check ${checkId} ${outcome.status}`, JSON.stringify(outcome));
          if (outcome.status === "failed") process.exitCode = 1;
        } else if (once) {
          console.log("[kb-worker] nothing queued");
        }
      }
      if (once) break;
      if (!worked) await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error("[kb-worker]", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
