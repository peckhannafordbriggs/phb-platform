import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { isBuiltin } from "node:module";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ANTHROPIC_API_KEY_VAR,
  DATABASE_URL_VAR,
  SCHEDULER_JOB_VARS,
  WORKER_JOB_VARS,
  WORKER_MAIL_VARS,
  plannerUnavailableReason,
  readSchedulerJobEnv,
  readWorkerJobEnv,
} from "@/lib/modules/bas/reports/job-env";
import { SCHEDULER_ALERT_VARS } from "@/lib/alerts/env";

/**
 * The Reports jobs boot with ONLY what their template entries give them
 * (2026-11-11).
 *
 * The production worker failed at startup on every execution with
 * `ALLOWED_EMAIL_DOMAINS: Invalid input: expected string, received undefined`
 * from lib/env.ts: the script imported one function from the web app's env
 * module, and that module parses the whole web-app boot schema the moment it
 * is imported. The scheduler, which imports nothing from it, succeeded on the
 * same image. tests/bas-reports-jobs.test.ts runs both scripts and passed,
 * because it hands them the developer's full .env.local - the exact thing a
 * job container does not have.
 *
 * Three guards, from the cheapest up:
 *   1. a static walk of each script's import graph: lib/env.ts is unreachable,
 *      and the only modules reading process.env are the database client and
 *      the jobs' own reader;
 *   2. the template's env list for each job covers what the reader needs, and
 *      carries nothing unexplained;
 *   3. each script is spawned under tsx from a directory with no .env file,
 *      with a clean environment holding only the template's variables, and
 *      exits 0 on an empty queue. This is the test that would have caught the
 *      failure: put the lib/env.ts import back in the worker and it fails with
 *      the production message.
 */

const ROOT = path.resolve(process.cwd());
const TSX_CLI = path.join(ROOT, "node_modules", "tsx", "dist", "cli.mjs");
const SCRIPTS = {
  scheduler: "scripts/bas-reports-scheduler.ts",
  worker: "scripts/bas-reports-worker.ts",
} as const;

// ---------------------------------------------------------------------------
// 1. The static import graph
// ---------------------------------------------------------------------------

/**
 * A static import or re-export, across lines: `import {\n a,\n b,\n} from "x"`
 * is the usual shape for more than two names, and a single-line pattern never
 * saw it (2026-11-18: the Cost Intelligence worker's import of the agent SDK
 * was invisible). `import type` / `export type` statements are skipped -
 * they are erased before anything runs, so they load no package.
 */
const IMPORT_RE = /(?:^|\n)\s*(?:import|export)\s+(?!type\s)(?:[^'";]*?\s+from\s+)?['"]([^'"]+)['"]/g;
const ENV_READ_RE = /process\.env(?:\.([A-Za-z_][A-Za-z0-9_]*)|\[\s*(?:['"]([A-Za-z_][A-Za-z0-9_]*)['"]|([A-Za-z_][A-Za-z0-9_]*))\s*\])/g;

/** `import("x")` and `require("x")`: a package loaded lazily is still a package the image must carry. */
const LAZY_RE = /(?:import|require)\(\s*['"]([^'"]+)['"]\s*\)/g;

/** `@scope/name/sub/path` -> `@scope/name`; `name/sub` -> `name`. */
const packageName = (spec: string) => spec.split("/").slice(0, spec.startsWith("@") ? 2 : 1).join("/");

const stripComments = (source: string) =>
  source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

function resolveImport(spec: string, from: string): string | null {
  if (spec.startsWith("node:")) return null;
  let base: string;
  if (spec.startsWith("@/")) base = path.join(ROOT, spec.slice(2));
  else if (spec.startsWith(".")) base = path.resolve(path.dirname(from), spec);
  else return null; // a package
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts"), path.join(base, "index.tsx")]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return path.normalize(candidate);
  }
  return null;
}

interface Graph {
  /** Every reachable module, repo-relative with forward slashes. */
  modules: string[];
  /** How each module was reached: child -> parent. */
  parent: Map<string, string | null>;
  /** process.env reads per module: the name, or `[CONST]` for a bracketed identifier. */
  envReads: Map<string, string[]>;
  /** Every npm package a reachable module loads (static, dynamic or require): package name -> the first module that names it. */
  packages: Map<string, string>;
}

const rel = (file: string) => path.relative(ROOT, file).split(path.sep).join("/");

function walk(entry: string): Graph {
  const start = path.join(ROOT, entry);
  const parent = new Map<string, string | null>([[start, null]]);
  const envReads = new Map<string, string[]>();
  const packages = new Map<string, string>();
  const queue = [start];
  const modules: string[] = [];
  while (queue.length > 0) {
    const file = queue.shift()!;
    modules.push(rel(file));
    const code = stripComments(readFileSync(file, "utf8"));
    const reads = [...code.matchAll(ENV_READ_RE)].map((m) => m[1] ?? m[2] ?? `[${m[3]}]`);
    if (reads.length > 0) envReads.set(rel(file), [...new Set(reads)].sort());
    for (const m of [...code.matchAll(IMPORT_RE), ...code.matchAll(LAZY_RE)]) {
      const spec = m[1]!;
      const target = resolveImport(spec, file);
      if (target !== null && !parent.has(target)) {
        parent.set(target, file);
        queue.push(target);
      }
      const local = spec.startsWith("@/") || spec.startsWith(".");
      if (!local && !isBuiltin(spec) && !packages.has(packageName(spec))) packages.set(packageName(spec), rel(file));
    }
  }
  return { modules, parent, envReads, packages };
}

function chainTo(graph: Graph, target: string): string[] {
  const full = path.join(ROOT, target);
  if (!graph.parent.has(full)) return [];
  const chain: string[] = [];
  for (let cur: string | null | undefined = full; cur; cur = graph.parent.get(cur)) chain.unshift(rel(cur));
  return chain;
}

describe("neither job script can reach the web app's env schema", () => {
  for (const [job, script] of Object.entries(SCRIPTS)) {
    it(`${job}: lib/env.ts is not on the import graph of ${script}`, () => {
      const graph = walk(script);
      expect(graph.modules.length).toBeGreaterThan(20);
      expect(graph.modules).toContain("lib/db/client.ts");
      const chain = chainTo(graph, "lib/env.ts");
      expect(chain, `lib/env.ts reached by: ${chain.join(" -> ")}`).toEqual([]);
      // The names module it may use instead has no imports and no side effects.
      const names = stripComments(readFileSync(path.join(ROOT, "lib/env-names.ts"), "utf8"));
      expect(names).not.toMatch(/^\s*import\b/m);
      expect(names).not.toMatch(/process\.env/);
    });

    it(`${job}: the only module reading process.env directly is the database client; the jobs' reader takes env as a parameter`, () => {
      const graph = walk(script);
      expect([...graph.envReads.keys()]).toEqual(["lib/db/client.ts"]);
      expect(graph.envReads.get("lib/db/client.ts")).toEqual(["DATABASE_URL", "NODE_ENV"]);
      // The reader is on the graph, reads through the imported names and never
      // a literal, and defaults its parameter to process.env rather than
      // reaching for it inside.
      expect(graph.modules).toContain("lib/modules/bas/reports/job-env.ts");
      const reader = stripComments(readFileSync(path.join(ROOT, "lib/modules/bas/reports/job-env.ts"), "utf8"));
      expect(reader).toMatch(/env\[DATABASE_URL_VAR\]/);
      expect(reader).toMatch(/env\[ANTHROPIC_API_KEY_VAR\]/);
      expect(reader).not.toMatch(/["'`]ANTHROPIC_API_KEY["'`]/);
      expect(reader).toMatch(/from "@\/lib\/env-names"/);
      expect(reader).not.toMatch(/from "@\/lib\/env"/);
    });
  }

  it("the Cost Intelligence worker, the pattern the jobs follow, does not reach it either", () => {
    expect(chainTo(walk("scripts/cip-worker.ts"), "lib/env.ts")).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// 1b. The packages on the graph against package.json's `dependencies`
// ---------------------------------------------------------------------------

/**
 * The jobs image installs with `npm ci --omit=dev` (2026-11-13; with the
 * development tree in it and /app stored twice by a recursive chown the image
 * was 6.56 GB). So a package either script loads at run time must be in
 * `dependencies`: one that is only in `devDependencies` is simply absent from
 * the image, and the job dies on its first line with ERR_MODULE_NOT_FOUND -
 * in Azure, since every local run and every test here has the whole tree.
 * `tsx` (the loader both commands name) and `dotenv` (scripts/load-env.ts)
 * were development dependencies until this test was written.
 */
describe("everything a job loads at run time is a production dependency", () => {
  const pkg = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")) as {
    dependencies: Record<string, string>;
    devDependencies: Record<string, string>;
  };
  const dockerfile = readFileSync(path.join(ROOT, "Dockerfile.bas-reports"), "utf8")
    .split(/\r?\n/)
    .filter((l) => !l.trim().startsWith("#"))
    .join("\n");

  it("the image installs production dependencies only", () => {
    const installs = dockerfile.match(/npm (?:ci|install|i)\b[^\n&\\]*/g) ?? [];
    expect(installs.map((i) => i.trim())).toEqual(["npm ci --omit=dev"]);
  });

  for (const [job, script] of Object.entries(SCRIPTS)) {
    it(`${job}: every package on the import graph of ${script} is in dependencies`, () => {
      const { packages } = walk(script);
      // The walk does see packages: the database adapter and the env loader at the least.
      expect([...packages.keys()]).toContain("@prisma/adapter-pg");
      expect([...packages.keys()]).toContain("dotenv");
      const missing = [...packages].filter(([name]) => !(name in pkg.dependencies)).map(([name, from]) => `${name} (loaded by ${from})`);
      expect(missing, "move these from devDependencies to dependencies, or the jobs image lacks them").toEqual([]);
    });
  }

  it("the worker's graph carries the browser and the model client; the scheduler's carries neither", () => {
    const worker = [...walk(SCRIPTS.worker).packages.keys()];
    for (const name of ["playwright", "@anthropic-ai/sdk", "react", "react-dom", "zod"]) expect(worker, name).toContain(name);
    const scheduler = [...walk(SCRIPTS.scheduler).packages.keys()];
    expect(scheduler).not.toContain("playwright");
    expect(scheduler).not.toContain("@anthropic-ai/sdk");
  });

  it("the loader the commands name, and the CLI postinstall generates the client with, survive --omit=dev", () => {
    // `npx tsx <script>` is the command of both jobs (the template, held in tests/deploy-guards.test.ts).
    expect(pkg.dependencies.tsx).toBeDefined();
    // No package is listed twice: the two entries could drift.
    expect(Object.keys(pkg.dependencies).filter((name) => name in pkg.devDependencies)).toEqual([]);
    // `prisma` is a development dependency that the lockfile does NOT mark
    // dev-only - it is an optional peer of @prisma/client - so --omit=dev
    // keeps it and postinstall's `prisma generate` still runs in the image.
    // If a Prisma release drops that peer, this fails here and not in the build.
    const lock = JSON.parse(readFileSync(path.join(ROOT, "package-lock.json"), "utf8")) as {
      packages: Record<string, { dev?: boolean; devOptional?: boolean }>;
    };
    expect(lock.packages["node_modules/prisma"]).toBeDefined();
    expect(lock.packages["node_modules/prisma"]!.dev).toBeUndefined();
    for (const name of ["tsx", "esbuild", "dotenv", "playwright", "playwright-core"]) {
      const entry = lock.packages[`node_modules/${name}`];
      expect(entry, name).toBeDefined();
      expect(entry!.dev, name).toBeUndefined();
      expect(entry!.devOptional, name).toBeUndefined();
    }
    // prisma.config.ts, which the CLI loads to generate, takes dotenv and prisma/config from node_modules and nothing else.
    const config = stripComments(readFileSync(path.join(ROOT, "prisma.config.ts"), "utf8"));
    const bare = [...config.matchAll(IMPORT_RE)].map((m) => m[1]!).filter((spec) => !spec.startsWith(".") && !isBuiltin(spec));
    expect(bare.sort()).toEqual(["dotenv", "prisma/config"]);
  });
});

/**
 * The Cost Intelligence worker image installs the same way (2026-11-18,
 * Dockerfile.cip-worker slimmed as Dockerfile.bas-reports was), so the same
 * rule holds for its one script. Its env reads are not held here: it reads
 * its own variables directly and has its own tests.
 */
describe("everything the Cost Intelligence worker loads at run time is a production dependency", () => {
  const CIP_SCRIPT = "scripts/cip-worker.ts";
  const pkg = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")) as {
    dependencies: Record<string, string>;
    devDependencies: Record<string, string>;
  };
  const dockerfile = readFileSync(path.join(ROOT, "Dockerfile.cip-worker"), "utf8")
    .split(/\r?\n/)
    .filter((l) => !l.trim().startsWith("#"))
    .join("\n");

  it("the image installs production dependencies only into /app", () => {
    const installs = (dockerfile.match(/npm (?:ci|install|i)\b[^\n&\\]*/g) ?? []).map((i) => i.trim());
    // The skills' global docx/pptx libraries are outside /app and outside the lockfile.
    expect(installs).toEqual(["npm install -g docx pptxgenjs", "npm ci --omit=dev"]);
  });

  it(`every package on the import graph of ${CIP_SCRIPT} is in dependencies`, () => {
    const { packages, modules } = walk(CIP_SCRIPT);
    // The walk follows the script's lazy import of the worker and sees its packages.
    expect(modules).toContain("lib/modules/cost-intelligence/worker.ts");
    for (const name of ["@prisma/adapter-pg", "dotenv", "@anthropic-ai/claude-agent-sdk"]) expect([...packages.keys()], name).toContain(name);
    const missing = [...packages].filter(([name]) => !(name in pkg.dependencies)).map(([name, from]) => `${name} (loaded by ${from})`);
    expect(missing, "move these from devDependencies to dependencies, or the CIP worker image lacks them").toEqual([]);
  });

  it("the agent SDK's peers are production dependencies, and its platform binaries are optional dependencies that --omit=dev keeps", () => {
    const sdk = JSON.parse(
      readFileSync(path.join(ROOT, "node_modules/@anthropic-ai/claude-agent-sdk/package.json"), "utf8"),
    ) as { peerDependencies?: Record<string, string>; optionalDependencies?: Record<string, string> };
    for (const peer of Object.keys(sdk.peerDependencies ?? {})) expect(pkg.dependencies, peer).toHaveProperty([peer]);
    expect(Object.keys(sdk.optionalDependencies ?? {})).toContain("@anthropic-ai/claude-agent-sdk-linux-x64");
    const lock = JSON.parse(readFileSync(path.join(ROOT, "package-lock.json"), "utf8")) as {
      packages: Record<string, { dev?: boolean; devOptional?: boolean; optional?: boolean }>;
    };
    const linux = lock.packages["node_modules/@anthropic-ai/claude-agent-sdk-linux-x64"];
    expect(linux).toBeDefined();
    expect(linux!.dev).toBeUndefined();
    expect(linux!.devOptional).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// 2. The template's env lists against the readers
// ---------------------------------------------------------------------------

function jobEnvNamesInTemplate(resource: string): string[] {
  const bicep = readFileSync(path.join(ROOT, "infra/main.bicep"), "utf8").split(/\r?\n/).filter((l) => !l.trim().startsWith("//")).join("\n");
  const start = bicep.indexOf(`resource ${resource} `);
  expect(start, resource).toBeGreaterThan(-1);
  const rest = bicep.slice(start + 1);
  const end = Math.min(...[rest.indexOf("\nresource "), rest.indexOf("\nvar "), rest.indexOf("\noutput ")].filter((i) => i > 0));
  const block = rest.slice(0, end);
  const envList = /\n\s*env: \[([\s\S]*?)\n\s*\]/.exec(block)?.[1] ?? "";
  return [...envList.matchAll(/name: '([A-Z0-9_]+)'/g)].map((m) => m[1]!).sort();
}

describe("the template gives each job exactly what its reader needs, and nothing unexplained", () => {
  it("scheduler: DATABASE_URL by reference, NODE_ENV, and the alert step's plain values - nothing else", () => {
    // AMENDED 2026-12-09: the scheduler's last step sends the platform alerts
    // (lib/alerts), so its list grew by exactly SCHEDULER_ALERT_VARS - the
    // report sender's six and the four alert settings, each with a reader in
    // lib/alerts/env.ts or readWorkerMailEnv. Still an exact list: a name
    // with no reader fails here.
    const names = jobEnvNamesInTemplate("basReportsSchedulerJob");
    expect(names).toEqual([...SCHEDULER_JOB_VARS, ...SCHEDULER_ALERT_VARS, "NODE_ENV"].sort());
    expect(new Set(names).size).toBe(names.length);
  });

  it("worker: DATABASE_URL, ANTHROPIC_API_KEY and BAS_ASK_DATABASE_URL by reference, and NODE_ENV", () => {
    const names = jobEnvNamesInTemplate("basReportsWorkerJob");
    for (const required of WORKER_JOB_VARS) expect(names, required).toContain(required);
    // BAS_ASK_DATABASE_URL is read since Phase 6 (2026-11-16): the planner
    // questions run their SQL as bas_analyze. Anything else appearing here
    // needs a reader and a line in the runbook.
    expect(WORKER_JOB_VARS).toContain("BAS_ASK_DATABASE_URL");
    // The report email (2026-11-17): six plain values, read by readWorkerMailEnv.
    expect([...WORKER_MAIL_VARS].sort()).toEqual(
      ["BAS_MAILBOX", "BAS_MAIL_CLIENT_ID", "BAS_MAIL_TENANT_ID", "BAS_REPORTS_ALLOW_SEND", "GRAPH_MANAGED_IDENTITY_CLIENT_ID", "PLATFORM_URL"].sort(),
    );
    expect(names).toEqual([...WORKER_JOB_VARS, ...WORKER_MAIL_VARS, "NODE_ENV"].sort());
  });

  it("the readers take what they declare, trimmed, and name DATABASE_URL when it is missing", () => {
    expect(DATABASE_URL_VAR).toBe("DATABASE_URL");
    expect(ANTHROPIC_API_KEY_VAR).toBe("ANTHROPIC_API_KEY");
    expect(readSchedulerJobEnv({ DATABASE_URL: " postgresql://x " })).toEqual({ databaseUrl: "postgresql://x" });
    expect(readWorkerJobEnv({ DATABASE_URL: "postgresql://x", ANTHROPIC_API_KEY: " k ", BAS_ASK_DATABASE_URL: " postgresql://ask " })).toEqual({
      databaseUrl: "postgresql://x",
      anthropicApiKey: "k",
      askDatabaseUrl: "postgresql://ask",
    });
    expect(readWorkerJobEnv({ DATABASE_URL: "postgresql://x", ANTHROPIC_API_KEY: "k" }).askDatabaseUrl).toBeNull();
    // The planner's unavailability names the variables, never a value.
    expect(plannerUnavailableReason({ anthropicApiKey: "k", askDatabaseUrl: null })).toBe("BAS_ASK_DATABASE_URL is not set, so the planner could not be asked.");
    expect(plannerUnavailableReason({ anthropicApiKey: null, askDatabaseUrl: null })).toBe(
      "ANTHROPIC_API_KEY and BAS_ASK_DATABASE_URL are not set, so the planner could not be asked.",
    );
    expect(plannerUnavailableReason({ anthropicApiKey: "k", askDatabaseUrl: "postgresql://ask" })).toBeNull();
    expect(readWorkerJobEnv({ DATABASE_URL: "postgresql://x", ANTHROPIC_API_KEY: "  " }).anthropicApiKey).toBeNull();
    expect(() => readWorkerJobEnv({ ANTHROPIC_API_KEY: "k" })).toThrow(/DATABASE_URL is not set/);
    expect(() => readSchedulerJobEnv({})).toThrow(/scheduler job/);
    // The web app's variables mean nothing to them.
    expect(readWorkerJobEnv({ DATABASE_URL: "postgresql://x", ALLOWED_EMAIL_DOMAINS: "", AUTH_SECRET: "" })).toEqual({ databaseUrl: "postgresql://x", anthropicApiKey: null, askDatabaseUrl: null });
  });
});

// ---------------------------------------------------------------------------
// 3. Boot each script with ONLY the template's variables, from a bare directory
// ---------------------------------------------------------------------------

/**
 * Operating-system plumbing the child process needs to exist at all - PATH and
 * the Windows system root for sockets, a temp directory, a home. None of it is
 * application configuration. Everything else, .env.local included, is withheld:
 * scripts/load-env.ts reads .env.local from the working directory, and the
 * working directory here is an empty temporary one, as /app in the image has
 * no .env file either (.dockerignore).
 */
const OS_PLUMBING = ["PATH", "Path", "SystemRoot", "SYSTEMROOT", "windir", "ComSpec", "TEMP", "TMP", "TMPDIR", "HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "LANG", "LC_ALL"];

function cleanEnv(templateVars: Record<string, string>): NodeJS.ProcessEnv {
  // Built up from nothing; the project's ProcessEnv augmentation makes NODE_ENV
  // required, and the template variables supply it below.
  const env = {} as NodeJS.ProcessEnv;
  for (const name of OS_PLUMBING) if (process.env[name] !== undefined) env[name] = process.env[name];
  // tsx finds tsconfig.json (the `@/` alias) from the working directory, which
  // is deliberately not the repository; point it at the repository's.
  env.TSX_TSCONFIG_PATH = path.join(ROOT, "tsconfig.json");
  return { ...env, ...templateVars };
}

describe("each job boots and exits cleanly with only its template variables and no .env file", () => {
  let bareDir: string;
  beforeAll(async () => {
    bareDir = await mkdtemp(path.join(os.tmpdir(), "phb-job-env-"));
  });
  afterAll(async () => {
    await rm(bareDir, { recursive: true, force: true });
  });

  const run = (script: string, env: NodeJS.ProcessEnv, args: string[] = []) =>
    spawnSync(process.execPath, [TSX_CLI, path.join(ROOT, script), ...args], {
      cwd: bareDir,
      env,
      encoding: "utf8",
      timeout: 120_000,
    });

  /**
   * The child's output without its stack frames. A frame line (`    at …`) in
   * an assertion message is parsed by vitest as part of the test's own stack,
   * and it then tries to load source maps for the child's files and aborts
   * the run - which is how the first mutation run of this file hid its own
   * result.
   */
  const shown = (result: { stdout: string; stderr: string }) =>
    `${result.stderr}\n${result.stdout}`
      .split(/\r?\n/)
      .filter((line) => !/^\s+at\s/.test(line))
      .slice(0, 16)
      .join("\n");

  /** The failure this file exists for, checked before the exit code so it is the message a reader sees. */
  const notTheWebAppSchema = (result: { stdout: string; stderr: string }) => {
    expect(result.stderr, `the job booted the web app's env schema:\n${shown(result)}`).not.toMatch(
      /Invalid environment configuration|ALLOWED_EMAIL_DOMAINS|AUTH_SECRET|AUTH_MICROSOFT_ENTRA_ID/,
    );
  };

  it("the scheduler: DATABASE_URL and NODE_ENV=production, empty queue, exit 0", () => {
    const result = run(SCRIPTS.scheduler, cleanEnv({ DATABASE_URL: process.env.DATABASE_URL!, NODE_ENV: "production" }));
    notTheWebAppSchema(result);
    expect(result.status, shown(result)).toBe(0);
    expect(result.stdout).toMatch(/\[bas-reports-scheduler\] \d+ queued, \d+ paused, \d+ skipped/);
  }, 150_000);

  it("the worker: DATABASE_URL, BAS_ASK_DATABASE_URL, a dummy ANTHROPIC_API_KEY and NODE_ENV=production, empty queue, exit 0", () => {
    const result = run(
      SCRIPTS.worker,
      cleanEnv({
        DATABASE_URL: process.env.DATABASE_URL!,
        BAS_ASK_DATABASE_URL: "postgresql://bas_analyze:unused@localhost:5432/unused",
        ANTHROPIC_API_KEY: "sk-ant-test-never-called",
        NODE_ENV: "production",
      }),
      ["--once"],
    );
    notTheWebAppSchema(result);
    expect(result.status, shown(result)).toBe(0);
    // The key was read: a narrator exists and names its model. No run was
    // queued, so it was never called.
    expect(result.stdout).toMatch(/\[bas-reports-worker\] narrator: claude-/);
    expect(result.stdout).toContain("[bas-reports-worker] 0 run(s) worked");
  }, 150_000);

  it("the worker without the key still boots, and says the runs will finish partial", () => {
    const result = run(SCRIPTS.worker, cleanEnv({ DATABASE_URL: process.env.DATABASE_URL!, NODE_ENV: "production" }), ["--once"]);
    notTheWebAppSchema(result);
    expect(result.status, shown(result)).toBe(0);
    expect(result.stdout).toContain(`narrator: none (${ANTHROPIC_API_KEY_VAR} unset; runs finish partial)`);
  }, 150_000);
});
