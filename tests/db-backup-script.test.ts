import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { testDb } from "./db";

/**
 * The nightly backup's script and image (infra/db-backup/), held to the
 * properties the job is built for. The template side - the conditional
 * resources, the schedule, the role assignment - is in
 * tests/deploy-guards.test.ts; the whole thing running for real, against a
 * throwaway database and a fake of the two Azure endpoints, is
 * `npm run db:backup:verify`.
 *
 * What is pinned here and why:
 *
 *   - the password is never on a command line. pg_dump is run with no
 *     connection argument (libpq reads PGHOST/PGUSER/PGPASSWORD from the
 *     environment), and every curl header that carries a credential goes in
 *     through a config file on stdin, never as a `-H` argument;
 *   - the pg_dump major is the server's major: the Dockerfile's PG_MAJOR
 *     default equals the template's postgresVersion default, and the
 *     template names the image by that number;
 *   - the URL parser - the one piece of logic in the script - is run through
 *     the real bash with the characters that break naive URL handling;
 *   - the dump is never held in memory (2026-12-04). The upload was
 *     `curl --data-binary @file`, which reads the whole file into memory and
 *     copies it - 1,025 MiB for a 510 MiB dump, in a job with 1 GiB - and
 *     every execution from the day the job was created was OOM-killed at that
 *     step, with no FAILED line because a kill prints nothing. The text of
 *     the script is held to `--upload-file` here on every run of the suite;
 *     the behaviour - a dump bigger than the container's memory, uploaded -
 *     is `npm run db:backup:verify`, which CI runs (job `db-backup-image`).
 */

const projectRoot = path.resolve(process.cwd());
const read = (relative: string) => readFile(path.join(projectRoot, relative), "utf8");

const SCRIPT = "infra/db-backup/backup.sh";
const DOCKERFILE = "infra/db-backup/Dockerfile";

/** The script with comment lines removed, so a prohibited token in a comment is not a false positive and one in code is not hidden. */
const codeOnly = (text: string) =>
  text
    .split("\n")
    .filter((line) => !line.trim().startsWith("#"))
    .join("\n");

describe("the backup script never puts a credential on a command line", () => {
  it("runs pg_dump with no connection argument at all", async () => {
    const code = codeOnly(await read(SCRIPT));
    // Invocations: pg_dump followed by an option. The log and fail lines that
    // merely name pg_dump are not.
    const dumpLines = code.split("\n").filter((line) => /\bpg_dump\s+-/.test(line) && !/--version/.test(line));
    expect(dumpLines.length).toBe(1);
    const [line] = dumpLines;
    expect(line).toMatch(/pg_dump --format=custom --file="\$file"/);
    for (const forbidden of ["--dbname", " -d ", "-h ", "--host", "-U ", "--username", "DATABASE_URL", "PGPASSWORD", "postgresql://", "--password"]) {
      expect(line, `pg_dump line must not carry ${forbidden}`).not.toContain(forbidden);
    }
  });

  it("moves the URL into libpq's own variables and unsets it before pg_dump runs", async () => {
    const code = codeOnly(await read(SCRIPT));
    for (const variable of ["PGHOST", "PGPORT", "PGUSER", "PGPASSWORD", "PGDATABASE", "PGSSLMODE"]) {
      expect(code).toMatch(new RegExp(`^\\s*${variable}=`, "m"));
    }
    const unsetAt = code.indexOf("unset DATABASE_URL");
    const dumpAt = code.search(/pg_dump --format=custom/);
    expect(unsetAt).toBeGreaterThan(-1);
    expect(dumpAt).toBeGreaterThan(unsetAt);
  });

  it("passes the identity header and the bearer token to curl on stdin, never as a -H argument", async () => {
    const code = codeOnly(await read(SCRIPT));
    // Every curl invocation reads a config from stdin.
    const curls = code.split("\n").filter((line) => /\bcurl\b/.test(line));
    expect(curls.length).toBe(3); // token, PUT, HEAD
    for (const line of curls) expect(line).toContain("--config -");
    // The credentials appear only inside the printf that feeds that stdin.
    for (const line of code.split("\n")) {
      if (/--header|(^|\s)-H\s/.test(line)) {
        expect(line, line).not.toMatch(/Authorization|IDENTITY_HEADER|\$token/i);
      }
    }
    expect(code).toMatch(/printf 'header = "X-IDENTITY-HEADER: %s"\\n' "\$IDENTITY_HEADER" \|/);
    expect(code).toMatch(/printf 'header = "Authorization: Bearer %s"\\n' "\$token" \|/);
    // And the token is never echoed.
    expect(code).not.toMatch(/log [^\n]*\$token/);
    expect(code).not.toMatch(/set -x/);
  });

  it("fails closed: strict mode, every step ends in fail, and the partial file goes with it", async () => {
    const code = codeOnly(await read(SCRIPT));
    expect(code).toMatch(/^set -euo pipefail$/m);
    expect(code).toMatch(/^fail\(\) \{ log "FAILED: \$\*"; exit 1; \}$/m);
    for (const step of [
      "is not set",
      "is not a postgresql:// URL",
      "carries no password",
      "pg_dump exited non-zero",
      "pg_dump wrote an empty file",
      "pg_restore cannot read the archive",
      "holds no _prisma_migrations table",
      "BACKUP_MIN_BYTES is not a whole number of bytes",
      "under the floor of",
      "the identity endpoint",
      "returned no access_token",
      "upload returned HTTP",
      "the blob is not there after the upload",
      "the dump was",
    ]) {
      expect(code, step).toContain(step);
    }
    // No partial dump survives a failure after the file exists: one EXIT trap
    // removes it, set after the file is named and before pg_dump writes it.
    const trapAt = code.indexOf(`trap "rm -f '$file' '$out' '$head'" EXIT`);
    const dumpAt = code.indexOf("pg_dump --format=custom");
    expect(trapAt).toBeGreaterThan(-1);
    expect(dumpAt).toBeGreaterThan(trapAt);
    // And an exit set -e forces without a fail() still says so.
    expect(code).toMatch(/^trap 'log "FAILED: unexpected error at line \$LINENO[^']*' ERR$/m);
  });

  it("reads the archive back and checks the upload the way the service does", async () => {
    const code = codeOnly(await read(SCRIPT));
    expect(code).toContain('pg_restore --list "$file"');
    expect(code).toContain("TABLE DATA public _prisma_migrations");
    expect(code).toContain('--header "Content-MD5: ${md5}"');
    expect(code).toContain('--header "x-ms-blob-type: BlockBlob"');
    expect(code).toMatch(/\[ "\$length" != "\$bytes" \]/);
    // Nothing hangs for the replica timeout on a dead endpoint.
    for (const line of code.split("\n").filter((l) => /\bcurl\b/.test(l))) {
      expect(line).toMatch(/--connect-timeout \d+ --max-time \d+/);
    }
  });

  it("names the dump by its UTC time and says so", async () => {
    const code = codeOnly(await read(SCRIPT));
    expect(code).toContain('stamp="$(date -u +%Y-%m-%d_%H%MZ)"');
    expect(code).toContain('name="${PGDATABASE}_${stamp}.dump"');
  });

  it("streams the dump to the blob and never reads it into memory", async () => {
    const code = codeOnly(await read(SCRIPT));
    const curls = code.split("\n").filter((line) => /\bcurl\b/.test(line));
    // Exactly one request sends the file, and it sends it with --upload-file:
    // a PUT whose body curl reads from disk as it goes.
    const senders = curls.filter((line) => line.includes('"$file"'));
    expect(senders.length).toBe(1);
    expect(senders[0]).toContain('--upload-file "$file"');
    // Every spelling of "take the body from this argument" reads a file named
    // with @ into memory first - and --data-binary copies it again. None may
    // appear anywhere in the code.
    // (`--form ` with its space: pg_dump's --format is not curl's --form.)
    for (const forbidden of ["--data-binary", "--data-raw", "--data ", "--data=", "--json", "--form ", "--form=", "--form-string", '@"$file"', "@$file"]) {
      expect(code, `the script must not use ${forbidden}`).not.toContain(forbidden);
    }
    // The short forms, -d and -F, only inside a curl invocation (`tr -d` is
    // not one): the curl line and the continuation lines after it.
    const lines = code.split("\n");
    const invocations: string[] = [];
    for (let i = 0; i < lines.length; i++) {
      if (!/\bcurl\b/.test(lines[i]!)) continue;
      let text = lines[i]!;
      while (lines[i]!.trimEnd().endsWith("\\") && i + 1 < lines.length) text += `\n${lines[++i]!}`;
      invocations.push(text);
    }
    expect(invocations.length).toBe(3);
    for (const invocation of invocations) {
      expect(invocation, invocation).not.toMatch(/(^|\s)-[a-zA-Z]*[dF]\b/);
    }
    // The one --data-urlencode is the token request's query string, sent
    // with --get: three short values, no file.
    const urlencoded = code.split("\n").filter((line) => line.includes("--data-urlencode"));
    expect(urlencoded.length).toBe(3);
    for (const line of urlencoded) expect(line).not.toContain("@");
    expect(curls.find((line) => line.includes("IDENTITY_ENDPOINT"))).toContain("--get");
    // Nothing else slurps the dump either: the digest is a stream, and the
    // only thing captured from pg_restore is its table of contents.
    expect(code).toContain('md5="$(openssl dgst -md5 -binary "$file" | base64 | tr -d \'\\n\')"');
    expect(code).not.toMatch(/\$\(\s*(cat|base64|xxd|od)\s+[^)]*"\$file"/);
    expect(code).not.toMatch(/<\s*"\$file"/);
  });

  it("refuses a dump under the size floor before it asks Azure for anything, and the default is the template's", async () => {
    const code = codeOnly(await read(SCRIPT));
    const bicep = await read("infra/main.bicep");
    const scriptDefault = code.match(/local floor="\$\{BACKUP_MIN_BYTES:-(\d+)\}"/)?.[1];
    const templateDefault = bicep.match(/^param dbBackupMinBytes int = (\d+)$/m)?.[1];
    expect(scriptDefault).toBeDefined();
    // One number in two places: the script's is what the image uses when the
    // job passes none - which is every run until the template is next
    // deployed - and the template's is what it passes after. Different
    // values would make a deployment change the floor silently.
    expect(scriptDefault).toBe(templateDefault);
    // Far above an empty, migrated database's dump (384,095 bytes, which
    // `npm run db:backup:verify` measures and holds to a tenth of the floor)
    // and far below any dump production has written (534,841,818 at least).
    expect(Number(scriptDefault)).toBeGreaterThanOrEqual(3_840_950);
    expect(Number(scriptDefault)).toBeLessThanOrEqual(53_484_181);
    // A floor that is not a number is refused, not treated as zero.
    expect(code).toMatch(/if \[\[ ! "\$floor" =~ \^\[0-9\]\+\$ \]\]; then fail "BACKUP_MIN_BYTES is not a whole number of bytes"; fi/);
    // The comparison, and its place: after the archive has been read back,
    // before the token request and the upload.
    const floorAt = code.indexOf('if [ "$bytes" -lt "$floor" ]; then');
    expect(floorAt).toBeGreaterThan(code.indexOf('pg_restore --list "$file"'));
    expect(floorAt).toBeLessThan(code.indexOf("IDENTITY_ENDPOINT\" \\"));
    expect(floorAt).toBeLessThan(code.indexOf("--upload-file"));
  });

  it("says each step is starting, and ends on one line naming what it wrote and how big", async () => {
    const code = codeOnly(await read(SCRIPT));
    // A container killed from outside - out of memory, out of time - prints
    // nothing, so the last line in the log is the only evidence of where it
    // was. Each step that can take time announces itself before it runs.
    const order = [
      'log "pg_dump ',
      "pg_dump --format=custom",
      'log "wrote ${bytes} bytes"',
      'log "archive readable: ',
      'log "asking the identity endpoint for a blob storage token"',
      "--get \"$IDENTITY_ENDPOINT\"",
      'log "uploading ${bytes} bytes to ${BACKUP_CONTAINER}/${name}"',
      "--upload-file",
      'log "OK: wrote ${BACKUP_CONTAINER}/${name}, ${bytes} bytes (',
    ];
    let at = -1;
    for (const marker of order) {
      const next = code.indexOf(marker, at + 1);
      expect(next, marker).toBeGreaterThan(at);
      at = next;
    }
    // One OK line, the last thing main does.
    expect((code.match(/log "OK: /g) ?? []).length).toBe(1);
    expect(code.slice(at)).toMatch(/^log "OK: wrote [^\n]*MiB\), \$\{tables\} tables with data, md5 \$\{md5\}"\n\}/);
  });

  it("has LF line endings, because a CR after the shebang is 'bad interpreter' in the container", async () => {
    const raw = await read(SCRIPT);
    expect(raw.includes("\r")).toBe(false);
    expect(raw.startsWith("#!/usr/bin/env bash\n")).toBe(true);
    const attributes = await read(".gitattributes");
    expect(attributes).toMatch(/^\*\.sh text eol=lf$/m);
  });
});

describe("the image is the server's major, and the template agrees", () => {
  it("pins PG_MAJOR to the template's postgresVersion default and builds from the official image", async () => {
    const dockerfile = await read(DOCKERFILE);
    const bicep = await read("infra/main.bicep");
    const major = dockerfile.match(/^ARG PG_MAJOR=(\d+)$/m)?.[1];
    expect(major).toBeDefined();
    expect(bicep).toContain(`param postgresVersion string = '${major}'`);
    expect(dockerfile).toMatch(/^FROM postgres:\$\{PG_MAJOR\}-alpine$/m);
    // The template names the image by the same number, as a variable - not a
    // parameter that a redeploy could set to something else.
    expect(bicep).toContain("var dbBackupImage = '${registry.properties.loginServer}/db-backup:pg${postgresVersion}'");
    expect(bicep).not.toMatch(/param dbBackupImage/);
  });

  it("installs what the script uses, runs unprivileged, and the entrypoint is the template's command", async () => {
    const dockerfile = await read(DOCKERFILE);
    const bicep = await read("infra/main.bicep");
    expect(dockerfile).toMatch(/^RUN apk add --no-cache bash curl openssl$/m);
    expect(dockerfile).toMatch(/^USER postgres$/m);
    expect(dockerfile).toMatch(/^COPY backup\.sh \/usr\/local\/bin\/phb-db-backup$/m);
    expect(dockerfile).toMatch(/^ENTRYPOINT \["\/usr\/local\/bin\/phb-db-backup"\]$/m);
    expect(bicep).toMatch(/command: \[\s*'\/usr\/local\/bin\/phb-db-backup'\s*\]/);
  });
});

// --- the parser, through the real bash --------------------------------------

const bash = spawnSync("bash", ["--version"], { encoding: "utf8" });
const haveBash = bash.status === 0;

function parse(url: string | undefined): { status: number | null; fields: string[]; output: string } {
  const program = [
    `source ${SCRIPT}`,
    `parse_database_url "$1"`,
    `printf '%s\\n' "$PGHOST" "$PGPORT" "$PGUSER" "$PGPASSWORD" "$PGDATABASE" "$PGSSLMODE"`,
  ].join("; ");
  const result = spawnSync("bash", ["-c", program, "_", url ?? ""], { cwd: projectRoot, encoding: "utf8" });
  return {
    status: result.status,
    fields: result.stdout.replace(/\n$/, "").split("\n"),
    output: result.stdout + result.stderr,
  };
}

describe.skipIf(!haveBash)("parse_database_url, in bash", () => {
  /**
   * RFC 3986 encoding, which is what Bicep's uriComponent() writes into
   * DATABASE-URL: everything but A-Z a-z 0-9 - . _ ~ is %XX. JavaScript's
   * encodeURIComponent leaves ! ' ( ) * bare, and a bare quote in an argument
   * is also what the Windows bash on the PATH would swallow at the command
   * line, so the test encodes exactly as the template does.
   */
  const rfc3986 = (s: string) =>
    encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

  it("decodes a password made of every character that breaks naive URL handling", () => {
    const password = "p@ss%word:x/y?z#1 +\\q'\"!*()";
    const url = `postgresql://postgres:${rfc3986(password)}@phbplat-prod-pg-abc123.postgres.database.azure.com:5432/phb_platform?sslmode=require`;
    const { status, fields } = parse(url);
    expect(status).toBe(0);
    expect(fields).toEqual([
      "phbplat-prod-pg-abc123.postgres.database.azure.com",
      "5432",
      "postgres",
      password,
      "phb_platform",
      "require",
    ]);
  });

  it("defaults the port to 5432 and sslmode to require, and takes postgres:// too", () => {
    const { status, fields } = parse("postgres://u:pw@db.example/mydb");
    expect(status).toBe(0);
    expect(fields).toEqual(["db.example", "5432", "u", "pw", "mydb", "require"]);
  });

  it("reads sslmode from the query string among other keys", () => {
    const { status, fields } = parse("postgresql://u:pw@h:6543/d?schema=public&sslmode=disable&x=1");
    expect(status).toBe(0);
    expect(fields[1]).toBe("6543");
    expect(fields[5]).toBe("disable");
  });

  it("refuses what it cannot parse rather than guessing", () => {
    for (const [url, reason] of [
      ["mysql://u:pw@h/d", "is not a postgresql:// URL"],
      ["postgresql://u@h/d", "carries no password"],
      ["postgresql://u:pw@h", "names no database"],
      ["postgresql://u:pw@h:abc/d", "has a non-numeric port"],
      ["postgresql://u:@h/d", "has an empty password"],
      ["postgresql://:pw@h/d", "has an empty user"],
    ] as const) {
      const { status, output } = parse(url);
      expect(status, url).toBe(1);
      expect(output, url).toContain(`FAILED: DATABASE_URL ${reason}`);
      // The refusal never prints the URL it refused.
      expect(output).not.toContain("pw");
    }
  });
});

// --- the BAS collector check, which shares the image and the parser ----------

const CHECK = "infra/db-backup/collector-check.sh";

describe("the collector check script never puts a credential on a command line, and shares the backup's parser", () => {
  it("runs psql with no connection argument, through the backup script's own parser", async () => {
    const code = codeOnly(await read(CHECK));
    const psqlLines = code.split("\n").filter((line) => /\bpsql\b/.test(line));
    expect(psqlLines.length).toBeGreaterThan(0);
    for (const line of psqlLines) {
      expect(line).not.toMatch(/\s(-h|-U|-d|-p|-W|--host|--username|--dbname|--port)\b/);
      expect(line).not.toMatch(/postgres(ql)?:\/\//);
      expect(line).not.toMatch(/DATABASE_URL/);
    }
    // one parser in the image: this file sources the backup script for it
    expect(code).toMatch(/^source "\$\{PHB_DB_BACKUP_SCRIPT:-\/usr\/local\/bin\/phb-db-backup\}"$/m);
    expect(code).not.toMatch(/^parse_database_url\(\)/m);
    expect(code).toMatch(/parse_database_url "\$DATABASE_URL"\s*\n\s*unset DATABASE_URL/);
    expect(code).toMatch(/ON_ERROR_STOP=1/);
  });

  it("judges silence from the newest run that succeeded - ok or partial - and names the newest run of any status when it fails", async () => {
    const code = codeOnly(await read(CHECK));
    expect(code).toMatch(/status IN \('ok', 'partial'\) AND finished_at IS NOT NULL/);
    expect(code).toMatch(/RAISE EXCEPTION 'BAS COLLECTOR SILENT: no successful collector run/);
    expect(code).toMatch(/RAISE EXCEPTION 'BAS COLLECTOR SILENT: the last successful run finished at/);
    expect(code).toMatch(/the newest run of any status started at % with status %/);
    expect(code).toMatch(/RAISE NOTICE 'BAS collector ok/);
    // reads one table, writes nothing
    expect(code).not.toMatch(/\b(INSERT|UPDATE|DELETE|TRUNCATE|CREATE|ALTER|DROP)\b/i);
  });

  it("has LF line endings, like the backup script and for the same reason", async () => {
    const raw = await read(CHECK);
    expect(raw).not.toContain("\r");
    expect(raw.startsWith("#!/usr/bin/env bash\n")).toBe(true);
  });

  it("is in the image beside the backup, and the template runs it by that path with no argument", async () => {
    const dockerfile = await read(DOCKERFILE);
    const bicep = await read("infra/main.bicep");
    expect(dockerfile).toMatch(/^COPY collector-check\.sh \/usr\/local\/bin\/phb-bas-collector-check$/m);
    expect(dockerfile).toMatch(/^RUN chmod 0555 \/usr\/local\/bin\/phb-bas-collector-check$/m);
    // the entrypoint stays the backup; the check job overrides it with its command
    expect(dockerfile).toMatch(/^ENTRYPOINT \["\/usr\/local\/bin\/phb-db-backup"\]$/m);
    expect(bicep).toMatch(/command: \[\s*'\/usr\/local\/bin\/phb-bas-collector-check'\s*\]/);
  });
});

// --- the check, for real, against the test database --------------------------

const psqlProbe = spawnSync("psql", ["--version"], { encoding: "utf8", shell: true });
const havePsql = psqlProbe.status === 0;

/**
 * The test database as the script wants it: tests/setup.ts has pointed
 * DATABASE_URL at TEST_DATABASE_URL. A local or CI test server has no TLS,
 * and the parser's default is `require` (the Azure server's demand), so a
 * URL that says nothing about sslmode gets `disable` here - the test's own
 * database, not a change to the script.
 */
function testDatabaseUrl(): string {
  const url = process.env.DATABASE_URL ?? "";
  if (/[?&]sslmode=/.test(url)) return url;
  return `${url}${url.includes("?") ? "&" : "?"}sslmode=disable`;
}

function runCheck(env: Record<string, string>): { status: number | null; output: string } {
  const result = spawnSync("bash", [CHECK], {
    cwd: projectRoot,
    encoding: "utf8",
    env: { ...process.env, PHB_DB_BACKUP_SCRIPT: SCRIPT, DATABASE_URL: testDatabaseUrl(), BAS_COLLECTOR_SILENCE_MINUTES: "60", ...env },
  });
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

describe.skipIf(!haveBash || !havePsql)("the collector check, run for real against the test database", () => {
  const run = (sql: string) => testDb.$executeRawUnsafe(sql);
  beforeEach(async () => {
    await run("DELETE FROM bas_ingest_runs");
  });
  afterAll(async () => {
    await run("DELETE FROM bas_ingest_runs");
    await testDb.$disconnect();
  });

  it("fails when no successful run has ever been recorded", () => {
    const { status, output } = runCheck({});
    expect(status).not.toBe(0);
    expect(output).toContain("BAS COLLECTOR SILENT: no successful collector run is recorded at all");
    expect(output).toContain("FAILED: the collector check did not pass");
  });

  it("passes on a run that finished inside the threshold, and says how old it is", async () => {
    await run("INSERT INTO bas_ingest_runs (started_at, finished_at, status) VALUES (now() - interval '5 minutes', now() - interval '4 minutes', 'ok')");
    const { status, output } = runCheck({});
    expect(status).toBe(0);
    expect(output).toContain("BAS collector ok: the last successful run finished at");
    expect(output).toContain("OK: the BAS collector has written within the last 60 minutes");
  });

  it("treats a partial run as a run that happened", async () => {
    await run("INSERT INTO bas_ingest_runs (started_at, finished_at, status) VALUES (now() - interval '5 minutes', now() - interval '4 minutes', 'partial')");
    expect(runCheck({}).status).toBe(0);
  });

  it("fails when the newest successful run is older than the threshold, naming the run, its age and the threshold", async () => {
    await run("INSERT INTO bas_ingest_runs (started_at, finished_at, status) VALUES (now() - interval '5 minutes', now() - interval '4 minutes', 'ok')");
    const { status, output } = runCheck({ BAS_COLLECTOR_SILENCE_MINUTES: "3" });
    expect(status).not.toBe(0);
    expect(output).toMatch(/BAS COLLECTOR SILENT: the last successful run finished at .* \(00:0[34]:\d\d ago; threshold 00:03:00\)/);
  });

  it("does not count a failed or still-running run as success, and names it as the newest run", async () => {
    await run("INSERT INTO bas_ingest_runs (started_at, finished_at, status) VALUES (now() - interval '2 hours', now() - interval '2 hours', 'ok')");
    await run("INSERT INTO bas_ingest_runs (started_at, finished_at, status) VALUES (now() - interval '1 minute', now(), 'failed')");
    await run("INSERT INTO bas_ingest_runs (started_at, status) VALUES (now() - interval '30 seconds', 'running')");
    const { status, output } = runCheck({});
    expect(status).not.toBe(0);
    expect(output).toMatch(/the newest run of any status started at .* with status running/);
  });

  it("refuses a threshold that is not a positive integer before it touches a database", () => {
    for (const bad of ["abc", "0", "-5", ""]) {
      const { status, output } = runCheck({ BAS_COLLECTOR_SILENCE_MINUTES: bad, DATABASE_URL: "postgresql://u:p@203.0.113.1:5432/nowhere" });
      expect(status, bad).not.toBe(0);
      expect(output, bad).toMatch(/BAS_COLLECTOR_SILENCE_MINUTES (must be a positive integer|is not set)/);
      expect(output, bad).not.toContain("203.0.113.1");
    }
  });
});
