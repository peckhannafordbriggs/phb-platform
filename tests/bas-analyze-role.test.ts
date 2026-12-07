import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Pool } from "pg";
import {
  ANALYZE_ALLOWLIST,
  ANALYZE_WITHHELD,
  PLATFORM_TABLES,
  analyzeRoleProofs,
} from "@/lib/modules/bas/analyze/role";
import { buildSchemaContext } from "@/lib/modules/bas/analyze/schema-context";
import {
  QueryFailure,
  runGuardedSelect,
} from "@/lib/modules/bas/analyze/pool";
import { testDb } from "./db";
import {
  createTestRole,
  dropTestRole,
  testRolePool,
} from "./bas-analyze-role-fixture";

/**
 * The boundary, proved against a real database rather than described.
 *
 * docs/BAS-B5.md: "verified by testing the refusals rather than the grants".
 * A grant that lets the right thing through proves nothing on its own, so
 * every write below is attempted with the role's read-only DEFAULT TURNED
 * OFF - the layer a client controls - so that the grant is the layer being
 * tested. Then the READ ONLY transaction and the cursor are tested on their
 * own, with the guard bypassed on purpose, because each barrier has to hold
 * without the others.
 */

let ro: Pool;
let rw: Pool;

beforeAll(async () => {
  await createTestRole();
  ro = testRolePool(true);
  rw = testRolePool(false);
});

afterAll(async () => {
  await ro.end().catch(() => undefined);
  await rw.end().catch(() => undefined);
  await dropTestRole();
  await testDb.$disconnect();
});

async function refusedBy(pool: Pool, sql: string): Promise<string> {
  const client = await pool.connect();
  try {
    await client.query(sql);
    throw new Error(`expected refusal for: ${sql}`);
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("expected refusal")) throw error;
    return (error as { code?: string }).code ?? "";
  } finally {
    client.release();
  }
}

describe("the allowlist and nothing else", () => {
  it("reads every allowlisted object", async () => {
    for (const name of ANALYZE_ALLOWLIST) {
      const client = await ro.connect();
      try {
        await expect(client.query(`SELECT * FROM public."${name}" LIMIT 1`)).resolves.toBeDefined();
      } finally {
        client.release();
      }
    }
  });

  it("is refused the credentials table, by grant", async () => {
    // 42501 insufficient_privilege. Not a read-only error: the GRANT is what
    // says no, with read-only off.
    for (const { name } of ANALYZE_WITHHELD) {
      expect(await refusedBy(rw, `SELECT count(*) FROM public."${name}"`)).toBe("42501");
    }
  });

  it("cannot read the saved chats: not a table, not a column, not a sequence, not through the dictionary", async () => {
    // Saved Analyze chats (2026-12-07) are what each person asked and what
    // they were told. The role every generated query runs under must not be
    // able to read them - a question that could, could read everyone's. Real
    // rows are put there first, so "refused" is not "empty".
    await testDb.employee.deleteMany({ where: { email: "zz-role-chat-owner@phb1899.com" } });
    const employee = await testDb.employee.create({
      data: {
        email: "zz-role-chat-owner@phb1899.com",
        entraOid: "oid-zz-role-chat-owner",
        firstName: "ZZ",
        lastName: "ChatOwner",
        profileCompleted: true,
      },
    });
    try {
      const chat = await testDb.basAnalyzeChat.create({
        data: {
          employeeId: employee.id,
          title: "ZZ private chat",
          messages: {
            create: {
              position: 1,
              question: "ZZ a private question",
              kind: "answered",
              answer: "ZZ a private answer",
              querySql: "SELECT 1",
              shown: { kind: "answered", table: { columns: ["c"], rows: [["ZZ a private row"]] } },
            },
          },
        },
      });
      expect(await testDb.basAnalyzeMessage.count({ where: { chatId: chat.chatId } })).toBe(1);

      // The two tables are named as withheld, and are on no list of what may be read.
      const withheld = ANALYZE_WITHHELD.map((entry) => entry.name);
      for (const table of ["bas_analyze_chats", "bas_analyze_messages"]) {
        expect(withheld).toContain(table);
        expect(ANALYZE_ALLOWLIST as readonly string[]).not.toContain(table);
      }

      // 42501 with read-only OFF: the grant is what refuses, not the transaction.
      for (const sql of [
        "SELECT count(*) FROM bas_analyze_chats",
        "SELECT count(*) FROM bas_analyze_messages",
        "SELECT 1 FROM bas_analyze_chats LIMIT 1",
        "SELECT title, employee_id FROM bas_analyze_chats",
        "SELECT question FROM bas_analyze_messages",
        "SELECT answer FROM bas_analyze_messages",
        "SELECT query_sql FROM bas_analyze_messages",
        "SELECT shown FROM bas_analyze_messages",
        "SELECT m.question FROM bas_points p JOIN bas_analyze_messages m ON true",
        "SELECT (SELECT count(*) FROM bas_analyze_messages) FROM bas_sites",
        "TABLE bas_analyze_chats",
        "INSERT INTO bas_analyze_messages (chat_id, position, question, kind, shown) VALUES (1, 99, 'x', 'clarify', '{}')",
        "UPDATE bas_analyze_chats SET title = 'taken'",
        "DELETE FROM bas_analyze_messages",
        "SELECT nextval('bas_analyze_chats_chat_id_seq')",
        "SELECT last_value FROM bas_analyze_messages_message_id_seq",
      ]) {
        expect(await refusedBy(rw, sql), sql).toBe("42501");
      }

      // The way a question's SQL actually runs: the cursor, the READ ONLY transaction.
      for (const sql of ["SELECT question, answer FROM bas_analyze_messages", "SELECT title FROM bas_analyze_chats"]) {
        await expect(runGuardedSelect(ro, sql, { statementTimeoutMs: 5_000, rowCap: 10 })).rejects.toMatchObject({
          code: "42501",
        });
      }

      // The catalog's own word for it.
      const privileges = await testDb.$queryRaw<Array<{ granted: boolean }>>`
        SELECT has_table_privilege('bas_analyze_test', c.oid, 'SELECT')
            OR has_any_column_privilege('bas_analyze_test', c.oid, 'SELECT') AS granted
          FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relname IN ('bas_analyze_chats', 'bas_analyze_messages')`;
      expect(privileges).toEqual([{ granted: false }, { granted: false }]);

      // And the model is never shown them: neither is an object in the
      // dictionary the role CAN read, and the schema text built from it
      // carries none of their columns and none of their contents. (The
      // dictionary's own description names them once, in the list of what it
      // leaves out and the model is refused - as it does the report tables.)
      const listed = await runGuardedSelect(
        ro,
        "SELECT DISTINCT object_name FROM bas_v_data_dictionary WHERE object_name LIKE 'bas_analyze%'",
        { statementTimeoutMs: 5_000, rowCap: 10 },
      );
      expect(listed.rows).toEqual([]);
      const context = await buildSchemaContext(ro);
      for (const column of ["last_asked_at", "query_sql", "rows_stored", "prior_turns_sent", "prior_turns_omitted"]) {
        expect(context.text, column).not.toContain(column);
      }
      expect(context.text).not.toContain("ZZ a private");
      expect(context.text).not.toContain("ZZ private chat");
      const mentions = context.text.split("\n").filter((line) => line.includes("bas_analyze_"));
      expect(mentions).toHaveLength(1);
      expect(mentions[0]).toContain("the model is refused");

      // Nothing above changed a row.
      const row = await testDb.basAnalyzeChat.findUniqueOrThrow({ where: { chatId: chat.chatId } });
      expect(row.title).toBe("ZZ private chat");
      expect(await testDb.basAnalyzeMessage.count({ where: { chatId: chat.chatId } })).toBe(1);
    } finally {
      // The chat and its message go with the employee (ON DELETE CASCADE).
      await testDb.employee.delete({ where: { id: employee.id } });
    }
    expect(await testDb.basAnalyzeChat.count({ where: { title: "ZZ private chat" } })).toBe(0);
  });

  it("is refused employees, audit_events and every platform table", async () => {
    for (const name of PLATFORM_TABLES) {
      expect(await refusedBy(rw, `SELECT count(*) FROM public."${name}"`)).toBe("42501");
    }
  });

  it("cannot write, even with read-only turned off", async () => {
    const before = await testDb.basOrg.count();

    expect(await refusedBy(rw, "INSERT INTO bas_orgs (name) VALUES ('bas_analyze_test_write')")).toBe("42501");
    expect(await refusedBy(rw, "UPDATE bas_points SET is_active = false")).toBe("42501");
    expect(await refusedBy(rw, "DELETE FROM bas_data_gaps")).toBe("42501");
    expect(await refusedBy(rw, "TRUNCATE bas_readings")).toBe("42501");
    expect(await refusedBy(rw, "CREATE TABLE bas_analyze_test_t (x int)")).toBe("42501");
    expect(await refusedBy(rw, "SELECT nextval('bas_orgs_org_id_seq')")).toBe("42501");

    expect(await testDb.basOrg.count()).toBe(before);
  });

  it("can create a temp table with read-only off - and the READ ONLY transaction refuses it", async () => {
    // TEMP is a PUBLIC grant on the database and is deliberately not revoked
    // (role.ts says why). This test pins BOTH halves so the decision stays
    // visible: the grant layer lets it through, the transaction layer does
    // not, and that is the layer every Analyze query runs inside.
    const loose = await rw.connect();
    try {
      await expect(loose.query("CREATE TEMP TABLE bas_analyze_test_tmp (x int)")).resolves.toBeDefined();
      await loose.query("DROP TABLE bas_analyze_test_tmp");
    } finally {
      loose.release();
    }

    const strict = await rw.connect();
    try {
      await strict.query("BEGIN READ ONLY");
      let code = "";
      try {
        await strict.query("CREATE TEMP TABLE bas_analyze_test_tmp2 (x int)");
      } catch (error) {
        code = (error as { code?: string }).code ?? "";
      }
      // 25006 read_only_sql_transaction.
      expect(code).toBe("25006");
      await strict.query("ROLLBACK");
    } finally {
      strict.release();
    }
  });

  it("passes every proof the setup script runs", async () => {
    for (const proof of analyzeRoleProofs()) {
      const client = await rw.connect();
      let succeeded: boolean;
      try {
        await client.query(proof.sql);
        succeeded = true;
      } catch {
        succeeded = false;
      } finally {
        client.release();
      }
      expect(succeeded, `${proof.sql} - ${proof.why}`).toBe(proof.mustSucceed);
    }
  });

  it("carries the role-level defaults", async () => {
    const client = await ro.connect();
    try {
      // SHOW names its one column after the setting.
      const timeout = await client.query<Record<string, string>>("SHOW statement_timeout");
      const readOnly = await client.query<Record<string, string>>("SHOW default_transaction_read_only");
      expect(Object.values(timeout.rows[0]!)[0]).toBe("30s");
      expect(Object.values(readOnly.rows[0]!)[0]).toBe("on");
    } finally {
      client.release();
    }
  });
});

describe("runGuardedSelect holds without the guard", () => {
  // Every call here bypasses sql-guard.ts on purpose.

  it("enforces the statement timeout", async () => {
    const started = Date.now();
    await expect(
      runGuardedSelect(rw, "SELECT pg_sleep(5)", { statementTimeoutMs: 300, rowCap: 10 }),
    ).rejects.toMatchObject({ name: "QueryFailure", timedOut: true, code: "57014" });
    expect(Date.now() - started).toBeLessThan(4_000);
  });

  it("enforces the row cap and reports truncation", async () => {
    const result = await runGuardedSelect(rw, "SELECT generate_series(1, 1000) AS n", {
      statementTimeoutMs: 5_000,
      rowCap: 200,
    });
    expect(result.rowCount).toBe(200);
    expect(result.rows.length).toBe(200);
    expect(result.truncated).toBe(true);
    expect(result.rowCap).toBe(200);
    expect(result.columns).toEqual(["n"]);
  });

  it("does not report truncation at exactly the cap", async () => {
    const result = await runGuardedSelect(rw, "SELECT generate_series(1, 200) AS n", {
      statementTimeoutMs: 5_000,
      rowCap: 200,
    });
    expect(result.rowCount).toBe(200);
    expect(result.truncated).toBe(false);
  });

  it("refuses two statements at the protocol level", async () => {
    // The extended protocol rejects a string holding two commands; the cursor
    // would reject it too. Either way it never runs.
    await expect(
      runGuardedSelect(rw, "SELECT 1; SELECT 2", { statementTimeoutMs: 5_000, rowCap: 10 }),
    ).rejects.toBeInstanceOf(QueryFailure);
  });

  it("refuses a write as a cursor body, and a writing CTE inside READ ONLY", async () => {
    const before = await testDb.basOrg.count();

    // DECLARE CURSOR FOR INSERT is a syntax error before any privilege check.
    await expect(
      runGuardedSelect(rw, "INSERT INTO bas_orgs (name) VALUES ('x')", {
        statementTimeoutMs: 5_000,
        rowCap: 10,
      }),
    ).rejects.toBeInstanceOf(QueryFailure);

    // A CTE that writes is refused by one of THREE layers, and which one
    // answers first is PostgreSQL's business: the cursor itself (0A000,
    // "DECLARE CURSOR must not contain data-modifying statements in WITH" -
    // measured, this is the one that fires), the READ ONLY transaction
    // (25006), or the grant (42501). What matters is that it is refused and
    // nothing changed.
    let code = "";
    try {
      await runGuardedSelect(
        rw,
        "WITH d AS (DELETE FROM bas_orgs RETURNING 1) SELECT count(*) FROM d",
        { statementTimeoutMs: 5_000, rowCap: 10 },
      );
    } catch (error) {
      code = (error as QueryFailure).code ?? "";
    }
    expect(["0A000", "25006", "42501"]).toContain(code);

    expect(await testDb.basOrg.count()).toBe(before);
  });

  it("returns a permission error for a platform table as QueryFailure 42501", async () => {
    await expect(
      runGuardedSelect(rw, "SELECT count(*) FROM employees", { statementTimeoutMs: 5_000, rowCap: 10 }),
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("flattens cells: bigint and numeric stay strings, dates become ISO UTC", async () => {
    const result = await runGuardedSelect(
      rw,
      "SELECT 9007199254740993::bigint AS big, 1.10::numeric AS n, '2026-09-21T12:00:00Z'::timestamptz AS ts, NULL::text AS nothing, true AS b",
      { statementTimeoutMs: 5_000, rowCap: 10 },
    );
    expect(result.rows[0]).toEqual([
      "9007199254740993",
      "1.10",
      "2026-09-21T12:00:00.000Z",
      null,
      true,
    ]);
  });
});
