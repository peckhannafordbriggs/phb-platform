/**
 * Drives the REAL nightly-backup image end to end, locally, with nothing in
 * Azure: `npm run db:backup:verify`. CI runs it on every pull request (job
 * `db-backup-image`).
 *
 * What runs is exactly what production runs - the image built from
 * infra/db-backup/Dockerfile, the script inside it, pg_dump 17 against a
 * PostgreSQL 17 - with two stand-ins for the parts that are Azure's:
 *
 *   - a throwaway `pgvector/pgvector:pg17` container, migrated with the real
 *     Prisma migrations, so the dump is of the platform's own schema (the
 *     Knowledge Base migration needs pgvector; plain postgres:17 stops there,
 *     which is how this script sat unable to run from 2026-10-27 until
 *     2026-12-04 without anybody noticing);
 *   - a fake of the Container Apps identity endpoint and the blob endpoint,
 *     one small HTTP server on this machine, which checks what the script
 *     sends the way the real services would: the identity header and client
 *     id on the token request, the bearer token and the Content-MD5 on the
 *     upload (the service refuses a mismatch with 400, so does this).
 *
 * Then the properties the job is built for are asserted, not assumed:
 *
 *   1. an empty database that has only been migrated is REFUSED by the
 *      image's own size floor, and nothing is uploaded;
 *   2. with data in it, the run exits 0 INSIDE A MEMORY LIMIT SMALLER THAN
 *      THE DUMP. This is the property production lacked: the job has 1 GiB,
 *      the upload used to hold the dump in memory twice over, and every
 *      execution from 2026-11-23 to 2026-12-04 was OOM-killed. A run that
 *      needs memory in proportion to the dump dies here with status 137;
 *   3. one blob lands, its bytes are what pg_dump wrote (MD5 matched by the
 *      "service"), the image's own pg_restore lists the stored bytes, and
 *      they RESTORE into an empty database with the runbook's command - same
 *      tables, same migrations, same rows, pgvector included;
 *   4. the password is nowhere: not in the container's output, not in any
 *      URL or header the fake server saw - with a password built of the
 *      characters that break naive URL handling (@ % : / ? #);
 *   5. five failures each exit non-zero and leave no blob: a refused token,
 *      a refused upload, a wrong database password, no DATABASE_URL at all,
 *      and a dump under the floor. The execution would show Failed rather
 *      than lying.
 *
 * Needs docker and nothing else: the read-back and the restore use the
 * pg_restore in the image, which is the server's major by construction.
 * Writes nothing outside docker. Never touches a real database.
 *
 * Two environment variables, both optional:
 *
 *   DB_BACKUP_VERIFY_IMAGE      verify an image that already exists instead
 *                               of building infra/db-backup - the one in the
 *                               registry, say, after `docker pull`.
 *   DB_BACKUP_VERIFY_MEMORY_MB  the backup container's memory limit (default
 *                               128). The bulk table is sized from it so the
 *                               dump is about one and a quarter times the
 *                               limit; 1024 is the production job, and takes
 *                               a few minutes and about 3 GB of disk.
 */

import { createHash } from "node:crypto";
import { spawn, spawnSync, type SpawnSyncReturns } from "node:child_process";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { AddressInfo } from "node:net";

const ROOT = process.cwd();
const PREBUILT_IMAGE = process.env.DB_BACKUP_VERIFY_IMAGE?.trim() || null;
const IMAGE = PREBUILT_IMAGE ?? "phb-db-backup:verify";
const NETWORK = "phb-db-backup-verify-net";
const PG_CONTAINER = "phb-db-backup-verify-pg";
const PG_IMAGE = "pgvector/pgvector:pg17";
const DATABASE = "phb_platform";
const RESTORE_DATABASE = "phb_platform_restore";
const BULK_TABLE = "zz_db_backup_verify_bulk";
// Every character that a naive URL split or decode gets wrong.
const PASSWORD = "p@ss%word:x/y?z#1";
const PASSWORD_ENCODED = encodeURIComponent(PASSWORD);
const CLIENT_ID = "11111111-2222-3333-4444-555555555555";
const IDENTITY_HEADER = "identity-header-value-never-printed";
const TOKEN = "bearer-token-value-never-printed";
const CONTAINER = "dumps";

/**
 * The backup container's whole memory, and the data that makes the dump
 * bigger than it. Each bulk row is one mebibyte of base64 text, which gzip
 * takes to about three quarters, so 1.6 times the limit in rows is a dump of
 * about one and a quarter times the limit: bigger than everything the
 * container has, where the upload this replaced needed twice the dump.
 * Not tighter than that on purpose. The dump passes through the kernel's
 * file cache on its way to disk, and a container given far less memory
 * than the file it is writing is at the mercy of how fast the disk takes
 * it - a property of the machine, not of the script.
 */
const MEMORY_MB = Number(process.env.DB_BACKUP_VERIFY_MEMORY_MB ?? 128);
if (!Number.isInteger(MEMORY_MB) || MEMORY_MB < 32) {
  console.error("DB_BACKUP_VERIFY_MEMORY_MB must be a whole number of mebibytes, 32 or more.");
  process.exit(1);
}
const MEMORY_BYTES = MEMORY_MB * 1024 * 1024;
const BULK_ROWS = Math.ceil(MEMORY_MB * 1.6);
/** The floor the image applies when the job passes none (infra/db-backup/backup.sh). */
const DEFAULT_FLOOR_BYTES = 10_000_000;

interface Seen {
  method: string;
  url: string;
  headers: Record<string, string>;
  status: number;
}

function run(
  cmd: string,
  args: string[],
  opts: { env?: Record<string, string>; input?: string | Buffer } = {},
): SpawnSyncReturns<string> {
  return spawnSync(cmd, args, {
    cwd: ROOT,
    encoding: "utf8",
    env: { ...process.env, ...opts.env },
    input: opts.input,
    maxBuffer: 64 * 1024 * 1024,
  });
}

function must(result: SpawnSyncReturns<string>, what: string): string {
  if (result.status !== 0) {
    throw new Error(`${what} failed (${result.status}):\n${result.stdout}\n${result.stderr}`);
  }
  return result.stdout;
}

const failures: string[] = [];
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "  ok  " : "  FAIL"} ${what}`);
  if (!ok) failures.push(what);
}

function md5Base64(bytes: Buffer): string {
  return createHash("md5").update(bytes).digest("base64");
}

const mib = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MiB`;

/** The two Azure endpoints the script talks to, as one server. */
function fakeAzure(
  store: Map<string, Buffer>,
  seen: Seen[],
  behaviour: { refuseToken: boolean; refuseUpload: boolean },
) {
  return createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const body = Buffer.concat(chunks);
      const url = new URL(req.url ?? "/", "http://fake");
      const headers: Record<string, string> = {};
      for (const [k, v] of Object.entries(req.headers)) headers[k] = Array.isArray(v) ? v.join(",") : (v ?? "");
      const answer = (status: number, payload: string | Buffer = "", extra: Record<string, string> = {}) => {
        seen.push({ method: req.method ?? "", url: req.url ?? "", headers, status });
        res.writeHead(status, extra);
        res.end(payload);
      };

      if (req.method === "GET" && url.pathname === "/token") {
        const ok =
          !behaviour.refuseToken &&
          headers["x-identity-header"] === IDENTITY_HEADER &&
          url.searchParams.get("client_id") === CLIENT_ID &&
          url.searchParams.get("resource") === "https://storage.azure.com/" &&
          url.searchParams.get("api-version") === "2019-08-01";
        if (!ok) return answer(401, JSON.stringify({ error: "unauthorized" }));
        return answer(200, JSON.stringify({ access_token: TOKEN, expires_on: "9999999999", token_type: "Bearer" }), {
          "content-type": "application/json",
        });
      }

      const blob = url.pathname.match(new RegExp(`^/${CONTAINER}/([^/]+)$`));
      if (blob) {
        if (headers.authorization !== `Bearer ${TOKEN}`) return answer(403, "<Error><Code>AuthorizationFailure</Code></Error>");
        const name = decodeURIComponent(blob[1]!);
        if (req.method === "PUT") {
          // What the storage service says when the role assignment is missing.
          if (behaviour.refuseUpload) return answer(403, "<Error><Code>AuthorizationPermissionMismatch</Code></Error>");
          if (headers["x-ms-blob-type"] !== "BlockBlob") return answer(400, "<Error><Code>MissingRequiredHeader</Code></Error>");
          if (headers["content-md5"] !== md5Base64(body)) return answer(400, "<Error><Code>Md5Mismatch</Code></Error>");
          if (String(body.length) !== headers["content-length"]) return answer(400, "<Error><Code>InvalidHeaderValue</Code></Error>");
          store.set(name, body);
          return answer(201, "", { "content-md5": headers["content-md5"]!, etag: '"1"' });
        }
        if (req.method === "HEAD") {
          const stored = store.get(name);
          if (!stored) return answer(404);
          return answer(200, "", { "content-length": String(stored.length), "content-md5": md5Base64(stored) });
        }
      }
      return answer(404, "<Error><Code>ResourceNotFound</Code></Error>");
    });
  });
}

function containsSecret(text: string): string[] {
  const found: string[] = [];
  for (const [label, value] of [
    ["the password", PASSWORD],
    ["the encoded password", PASSWORD_ENCODED],
    ["the bearer token", TOKEN],
    ["the identity header", IDENTITY_HEADER],
  ] as const) {
    if (text.includes(value)) found.push(label);
  }
  return found;
}

interface Outcome {
  status: number | null;
  stdout: string;
  stderr: string;
}

/**
 * One execution of the job's container, inside the memory limit and with no
 * swap to hide behind (--memory-swap equal to --memory).
 *
 * Asynchronous, unlike every other docker call here: the fake Azure is an
 * HTTP server in THIS process, and a spawnSync would block the event loop
 * for as long as the container waited for an answer - which is forever.
 */
function runBackup(env: Record<string, string>): Promise<Outcome> {
  const args = [
    "run", "--rm", "--network", NETWORK, "--add-host=host.docker.internal:host-gateway",
    `--memory=${MEMORY_MB}m`, `--memory-swap=${MEMORY_MB}m`,
  ];
  for (const [k, v] of Object.entries(env)) args.push("-e", `${k}=${v}`);
  args.push(IMAGE);
  return new Promise((resolve, reject) => {
    const child = spawn("docker", args, { cwd: ROOT });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (d: string) => (stdout += d));
    child.stderr.setEncoding("utf8").on("data", (d: string) => (stderr += d));
    child.on("error", reject);
    child.on("close", (status) => resolve({ status, stdout, stderr }));
  });
}

/** psql inside the throwaway server, SQL on stdin, one unaligned value back. */
function psql(database: string, sql: string): string {
  return must(
    run("docker", ["exec", "-i", PG_CONTAINER, "psql", "-U", "postgres", "-d", database, "-v", "ON_ERROR_STOP=1", "-At", "-q"], { input: sql }),
    `psql on ${database}`,
  ).trim();
}

/**
 * The image's own pg_restore, on bytes handed to it on stdin. `cat` first:
 * pg_restore reading a pipe stops after the table of contents for --list,
 * and the writer on this side would get a broken pipe for the rest.
 */
function pgRestoreInImage(bytes: Buffer, restoreArgs: string, extra: string[] = []): SpawnSyncReturns<string> {
  return run(
    "docker",
    ["run", "-i", "--rm", ...extra, "--entrypoint", "sh", IMAGE, "-c", `cat > /tmp/read-back.dump && pg_restore ${restoreArgs} /tmp/read-back.dump`],
    // The password by name only, so its value is in this process's
    // environment and never on docker's command line.
    { input: bytes, env: { PGPASSWORD: PASSWORD } },
  );
}

/** What a restored database must have in common with the one that was dumped. */
const FINGERPRINT_SQL = `
  SELECT concat_ws(' | ',
    (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public') || ' tables',
    (SELECT count(*) FROM _prisma_migrations) || ' migrations',
    (SELECT count(*) FROM pg_extension WHERE extname = 'vector') || ' vector extension',
    (SELECT count(*) FROM ${BULK_TABLE}) || ' bulk rows',
    (SELECT md5(string_agg(md5(payload), '' ORDER BY id)) FROM ${BULK_TABLE})
  );`;

async function main(): Promise<void> {
  must(run("docker", ["info", "--format", "{{.ServerVersion}}"]), "docker info (is Docker running?)");

  const store = new Map<string, Buffer>();
  const seen: Seen[] = [];
  const behaviour = { refuseToken: false, refuseUpload: false };
  const server = fakeAzure(store, seen, behaviour);
  // All interfaces: the container reaches this machine as host.docker.internal,
  // which is not loopback from inside the Docker VM.
  await new Promise<void>((resolve) => server.listen(0, "0.0.0.0", resolve));
  const port = (server.address() as AddressInfo).port;
  const endpoint = `http://host.docker.internal:${port}`;

  // Everything attached to the network goes first - a backup container from
  // an interrupted earlier run keeps the network alive otherwise. `-v` on
  // every removal: the PostgreSQL images declare a data VOLUME, so a container
  // removed without it leaves its whole database behind as an anonymous
  // volume nothing will ever delete - half a gigabyte a run of this script,
  // found on 2026-12-04 when the disk filled.
  const removeDockerState = () => {
    const attached = run("docker", ["ps", "-aq", "--filter", `network=${NETWORK}`]).stdout.trim().split(/\s+/).filter(Boolean);
    for (const id of attached) run("docker", ["rm", "-f", "-v", id]);
    run("docker", ["rm", "-f", "-v", PG_CONTAINER]);
    run("docker", ["network", "rm", NETWORK]);
  };
  const cleanup = () => {
    removeDockerState();
    server.close();
  };

  try {
    if (PREBUILT_IMAGE) {
      console.log(`Verifying the existing image ${IMAGE} (DB_BACKUP_VERIFY_IMAGE) ...`);
      must(run("docker", ["image", "inspect", "--format", "{{.Id}}", IMAGE]), `docker image inspect ${IMAGE} (pull it first)`);
    } else {
      console.log("Building the image from infra/db-backup ...");
      must(run("docker", ["build", "-q", "-t", IMAGE, "infra/db-backup"]), "docker build");
    }

    console.log(`Starting a throwaway PostgreSQL 17 with pgvector (${PG_IMAGE}) ...`);
    removeDockerState();
    must(run("docker", ["network", "create", NETWORK]), "docker network create");
    must(
      run("docker", [
        "run", "-d", "--name", PG_CONTAINER, "--network", NETWORK,
        "-e", `POSTGRES_PASSWORD=${PASSWORD}`, "-e", `POSTGRES_DB=${DATABASE}`,
        "-p", "127.0.0.1:0:5432", PG_IMAGE,
      ]),
      "docker run postgres",
    );
    const hostPort = must(run("docker", ["port", PG_CONTAINER, "5432/tcp"]), "docker port").trim().split(":").pop();
    for (let i = 0; ; i++) {
      const ready = run("docker", ["exec", PG_CONTAINER, "pg_isready", "-U", "postgres", "-d", DATABASE]);
      if (ready.status === 0) break;
      if (i > 60) throw new Error("postgres did not become ready");
      await new Promise((r) => setTimeout(r, 1000));
    }
    // The server's own first start can accept a connection and then restart
    // once initdb finishes; a second ready is the real one.
    await new Promise((r) => setTimeout(r, 2000));

    console.log("Applying the platform's migrations to it ...");
    const hostUrl = `postgresql://postgres:${PASSWORD_ENCODED}@127.0.0.1:${hostPort}/${DATABASE}?sslmode=disable`;
    must(
      run(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], {
        env: { DATABASE_URL: hostUrl },
      }),
      "prisma migrate deploy",
    );

    const containerUrl = `postgresql://postgres:${PASSWORD_ENCODED}@${PG_CONTAINER}:5432/${DATABASE}?sslmode=disable`;
    // No BACKUP_MIN_BYTES: the floor is the image's own default, which is
    // what the production job runs on until the template passes a value.
    const baseEnv = {
      DATABASE_URL: containerUrl,
      BACKUP_BLOB_ENDPOINT: `${endpoint}/`,
      BACKUP_CONTAINER: CONTAINER,
      AZURE_CLIENT_ID: CLIENT_ID,
      IDENTITY_ENDPOINT: `${endpoint}/token`,
      IDENTITY_HEADER,
    };
    const show = (outcome: Outcome) =>
      console.log((outcome.stdout + outcome.stderr).trimEnd().split("\n").map((l) => `     | ${l}`).join("\n"));
    /** A failure run's last lines: what it said as it stopped, which is what its checks are about. */
    const showEnd = (outcome: Outcome) =>
      console.log((outcome.stdout + outcome.stderr).trimEnd().split("\n").slice(-3).map((l) => `     | ${l}`).join("\n"));

    console.log("\n1. An empty database that has only been migrated is refused");
    const empty = await runBackup(baseEnv);
    show(empty);
    const emptyOutput = empty.stdout + empty.stderr;
    const emptyBytes = Number(emptyOutput.match(/wrote (\d+) bytes/)?.[1] ?? NaN);
    check(empty.status !== 0, `exits non-zero (${empty.status})`);
    check(
      new RegExp(`FAILED: the dump is ${emptyBytes} bytes, under the floor of ${DEFAULT_FLOOR_BYTES} \\(BACKUP_MIN_BYTES\\)`).test(emptyOutput),
      `says the dump (${emptyBytes} bytes) is under the image's default floor of ${DEFAULT_FLOOR_BYTES}`,
    );
    check(emptyBytes > 0 && emptyBytes * 10 < DEFAULT_FLOOR_BYTES, "and the floor is more than ten times an empty database's dump");
    check(store.size === 0 && seen.length === 0, `and uploads nothing - the refusal comes before any request to Azure (${seen.length} seen)`);
    // Whatever step 1 did, step 2 is judged on its own requests.
    store.clear();
    seen.length = 0;

    console.log(`\n   Filling ${BULK_TABLE} with ${BULK_ROWS} MiB that does not compress away ...`);
    psql(
      DATABASE,
      `CREATE TABLE ${BULK_TABLE} (id integer PRIMARY KEY, payload text NOT NULL);
       ALTER TABLE ${BULK_TABLE} ALTER COLUMN payload SET STORAGE EXTERNAL;
       INSERT INTO ${BULK_TABLE} (id, payload)
       SELECT g, (SELECT string_agg(encode(sha512((g::text || ':' || i::text || ':' || random()::text)::bytea), 'base64'), '')
                    FROM generate_series(1, 11916) AS i)
         FROM generate_series(1, ${BULK_ROWS}) AS g;`,
    );
    const source = psql(DATABASE, FINGERPRINT_SQL);

    console.log(`\n2. A dump bigger than the container's whole memory (${MEMORY_MB} MiB, no swap)`);
    const good = await runBackup(baseEnv);
    const output = good.stdout + good.stderr;
    show(good);
    check(good.status === 0, `exits 0 (${good.status}${good.status === 137 ? " - 137 is the kernel's out-of-memory kill" : ""})`);
    check(store.size === 1, `exactly one blob landed (${store.size})`);
    const [name, bytes] = [...store.entries()][0] ?? ["", Buffer.alloc(0)];
    check(
      bytes.length > MEMORY_BYTES,
      `the dump (${mib(bytes.length)}) is bigger than the memory the container had (${MEMORY_MB} MiB) - held in memory, it could not have been sent`,
    );
    check(/^phb_platform_\d{4}-\d{2}-\d{2}_\d{4}Z\.dump$/.test(name), `the name carries the UTC date and says so: ${name}`);
    check(
      output.includes(`OK: wrote ${CONTAINER}/${name}, ${bytes.length} bytes (${Math.floor(bytes.length / 1048576)} MiB)`),
      "one line says what was written, where, and how big - the byte count the server stored",
    );
    const putReq = seen.find((s) => s.method === "PUT");
    const headReq = seen.find((s) => s.method === "HEAD");
    check(putReq?.status === 201 && putReq.headers["content-md5"] === md5Base64(bytes), "the upload carried the Content-MD5 the service verified");
    check(
      putReq?.headers["content-length"] === String(bytes.length) && putReq.headers["transfer-encoding"] === undefined,
      "it was sent with its exact Content-Length, not chunked - Put Blob refuses a body with no length",
    );
    check(headReq?.status === 200, "the blob was confirmed with a HEAD after the upload");
    for (const step of ["pg_dump", "archive readable", "asking the identity endpoint", `uploading ${bytes.length} bytes`]) {
      check(output.includes(step), `the log says the step is starting: "${step}"`);
    }

    console.log("\n3. The stored bytes read back, and restore");
    const toc = pgRestoreInImage(bytes, "--list");
    check(toc.status === 0, "the image's pg_restore lists the stored bytes");
    check(/TABLE DATA public _prisma_migrations/.test(toc.stdout), "the archive holds _prisma_migrations");
    check(/TABLE DATA public bas_readings/.test(toc.stdout), "the archive holds bas_readings");
    check(/TABLE DATA public employees/.test(toc.stdout), "the archive holds employees");
    check(/TABLE DATA public kb_chunks/.test(toc.stdout), "the archive holds kb_chunks, the pgvector table");
    const tables = (toc.stdout.match(/ TABLE DATA /g) ?? []).length;
    check(output.includes(`${tables} tables with data`), `the log's table count matches pg_restore's (${tables})`);
    // The runbook's own restore: an empty database with the platform's
    // collation, then --no-owner --no-privileges --exit-on-error.
    psql("postgres", `CREATE DATABASE ${RESTORE_DATABASE} WITH TEMPLATE template0 ENCODING 'UTF8' LC_COLLATE 'en_US.utf8' LC_CTYPE 'en_US.utf8';`);
    const restored = pgRestoreInImage(
      bytes,
      `--host ${PG_CONTAINER} --username postgres --dbname ${RESTORE_DATABASE} --no-owner --no-privileges --exit-on-error --jobs 2`,
      ["--network", NETWORK, "-e", "PGPASSWORD"],
    );
    check(restored.status === 0, `pg_restore puts it into an empty database with the runbook's command (${restored.status}) ${restored.stderr.trim().split("\n").slice(-2).join(" / ")}`);
    const target = restored.status === 0 ? psql(RESTORE_DATABASE, FINGERPRINT_SQL) : "(not restored)";
    check(target === source, `the restored database matches the one that was dumped: ${target}`);

    console.log("\n4. The password is nowhere");
    check(containsSecret(output).length === 0, `the container's output holds no secret (${containsSecret(output).join(", ") || "none"})`);
    const leaked = seen.flatMap((s) => containsSecret(s.url + JSON.stringify(s.headers)).map((l) => `${l} in ${s.method} ${s.url.split("?")[0]}`));
    const tokenInHeaderOnly = seen
      .filter((s) => s.method !== "GET")
      .every((s) => s.headers.authorization === `Bearer ${TOKEN}` && !s.url.includes(TOKEN));
    check(!leaked.some((l) => l.startsWith("the password") || l.startsWith("the encoded password")), `no request to the fake Azure carried the password (${leaked.filter((l) => l.includes("password")).join("; ") || "none"})`);
    check(tokenInHeaderOnly, "the token travels in the Authorization header and never in a URL");
    check(output.includes(`as postgres, sslmode=disable`), "sslmode came from the URL's query string");

    console.log("\n5. Five failures, each Failed rather than quiet");
    store.clear();
    behaviour.refuseToken = true;
    const refused = await runBackup(baseEnv);
    behaviour.refuseToken = false;
    showEnd(refused);
    check(refused.status !== 0, `a refused token exits non-zero (${refused.status})`);
    check(store.size === 0, "and uploads nothing");
    check(/FAILED: the identity endpoint/.test(refused.stdout + refused.stderr), "and says which step failed");
    check(containsSecret(refused.stdout + refused.stderr).length === 0, "and prints no secret");

    behaviour.refuseUpload = true;
    const forbidden = await runBackup(baseEnv);
    behaviour.refuseUpload = false;
    showEnd(forbidden);
    check(forbidden.status !== 0, `a refused upload exits non-zero (${forbidden.status})`);
    check(store.size === 0, "and leaves no blob");
    check(/FAILED: upload returned HTTP 403: .*AuthorizationPermissionMismatch/.test(forbidden.stdout + forbidden.stderr), "and prints the service's own reason");
    check(containsSecret(forbidden.stdout + forbidden.stderr).length === 0, "and prints no secret");

    const wrongPassword = await runBackup({ ...baseEnv, DATABASE_URL: containerUrl.replace(PASSWORD_ENCODED, "wrong") });
    showEnd(wrongPassword);
    check(wrongPassword.status !== 0, `a wrong database password exits non-zero (${wrongPassword.status})`);
    check(store.size === 0, "and uploads nothing");
    check(/FAILED: pg_dump exited non-zero/.test(wrongPassword.stdout + wrongPassword.stderr), "and names pg_dump");

    const { DATABASE_URL: _dropped, ...withoutUrl } = baseEnv;
    void _dropped;
    const unset = await runBackup(withoutUrl);
    showEnd(unset);
    check(unset.status !== 0, `no DATABASE_URL exits non-zero (${unset.status})`);
    check(/FAILED: DATABASE_URL is not set/.test(unset.stdout + unset.stderr), "and says so");
    check(store.size === 0, "and uploads nothing");

    // The floor from the job's environment, set just past this dump: the
    // same database that uploaded a moment ago is now refused.
    const floor = bytes.length + 1;
    const underFloor = await runBackup({ ...baseEnv, BACKUP_MIN_BYTES: String(floor) });
    showEnd(underFloor);
    check(underFloor.status !== 0, `a dump one byte under BACKUP_MIN_BYTES exits non-zero (${underFloor.status})`);
    check(new RegExp(`FAILED: the dump is \\d+ bytes, under the floor of ${floor} `).test(underFloor.stdout + underFloor.stderr), "and names the floor it was held to");
    check(store.size === 0, "and uploads nothing");
    const badFloor = await runBackup({ ...baseEnv, BACKUP_MIN_BYTES: "10MB" });
    showEnd(badFloor);
    check(badFloor.status !== 0 && /FAILED: BACKUP_MIN_BYTES is not a whole number of bytes/.test(badFloor.stdout + badFloor.stderr), "a floor that is not a number is refused before anything runs");
  } finally {
    cleanup();
  }

  console.log("");
  if (failures.length > 0) {
    console.log(`${failures.length} check(s) failed:\n  - ${failures.join("\n  - ")}`);
    process.exit(1);
  }
  console.log("All checks passed: the image dumps, verifies, uploads a dump bigger than its memory with MD5, confirms, restores, and fails loudly.");
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
