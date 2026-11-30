import "./load-env";

/**
 * One library change check, now, in this terminal: lists the configured
 * Knowledge Base library and prints what was added, changed or removed since
 * the index last saw it, the same way the worker's daily check does
 * (lib/modules/knowledge-base/changes.ts). Reads no file and changes nothing
 * in the index; it writes one kb_source_checks row, which the "N to index"
 * notice beside Admin reads.
 *
 *   npm run kb:check             check now
 *   npm run kb:check -- --reset  first close a check left waiting or running
 *                                (a Ctrl+C'd run, a worker that died)
 *
 * Listing a whole SharePoint library takes as long as the listing step of a
 * sync: it prints how long it has been going every 15 seconds. Ctrl+C closes
 * the check as failed, so the next one can start.
 */

const TICK_MS = 15_000;

async function main() {
  const { claimQueuedKbSourceCheck, queueKbSourceCheck, runKbSourceCheck } = await import(
    "../lib/modules/knowledge-base/changes"
  );
  const { kbSource } = await import("../lib/modules/knowledge-base/source");
  const { prisma } = await import("../lib/db");

  let checkId: string | null = null;
  const closeOnInterrupt = async () => {
    if (checkId) {
      await prisma.kbSourceCheck
        .updateMany({
          where: { id: checkId, status: { in: ["queued", "running"] } },
          data: { status: "failed", finishedAt: new Date(), error: "Stopped with Ctrl+C." },
        })
        .catch(() => undefined);
    }
    process.exit(130);
  };
  process.on("SIGINT", () => void closeOnInterrupt());

  const started = Date.now();
  const timer = setInterval(() => {
    console.log(`[kb-check] still listing the library… ${Math.round((Date.now() - started) / 1000)} s`);
  }, TICK_MS);

  try {
    if (process.argv.includes("--reset")) {
      const closed = await prisma.kbSourceCheck.updateMany({
        where: { status: { in: ["queued", "running"] } },
        data: { status: "failed", finishedAt: new Date(), error: "Closed by kb:check --reset." },
      });
      console.log(`[kb-check] closed ${closed.count} check(s) left waiting or running`);
    }

    const source = kbSource();
    console.log(`[kb-check] listing ${source.ok ? source.source.label : "(no library configured)"}`);
    await queueKbSourceCheck();
    checkId = await claimQueuedKbSourceCheck(new Date());
    if (!checkId) throw new Error("Another worker took the check first.");

    const outcome = await runKbSourceCheck({ checkId });
    clearInterval(timer);
    console.log(JSON.stringify({ ...outcome, seconds: Math.round((Date.now() - started) / 1000) }, null, 2));
    const row = await prisma.kbSourceCheck.findUniqueOrThrow({ where: { id: checkId }, select: { changes: true } });
    for (const c of row.changes as Array<{ kind: string; project: string; path: string }>) {
      console.log(`${c.kind.padEnd(8)} ${c.project}/${c.path}`);
    }
    if (outcome.status === "failed") process.exitCode = 1;
  } finally {
    clearInterval(timer);
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error("[kb-check]", message);
  if (/already waiting or running/.test(message)) {
    console.error("[kb-check] A check is still open (an earlier run stopped part way). Run: npm run kb:check -- --reset");
  }
  process.exitCode = 1;
});
