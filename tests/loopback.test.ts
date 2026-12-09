import { describe, expect, it } from "vitest";
import { loopbackLiteral } from "./loopback";

/**
 * tests/loopback.ts: the word `localhost` in a database URL becomes
 * 127.0.0.1, and nothing else changes. It is what keeps the suite's `psql`
 * logins off Windows' two-second IPv6 attempt (the "random" 30-second
 * timeout in tests/bas-migration-scripts.test.ts).
 */
describe("loopbackLiteral", () => {
  it("rewrites the host, and only the host", () => {
    expect(loopbackLiteral("postgresql://postgres:secret@localhost:5432/phb_platform_test")).toBe(
      "postgresql://postgres:secret@127.0.0.1:5432/phb_platform_test",
    );
    expect(loopbackLiteral("postgres://localhost/db?sslmode=disable")).toBe("postgres://127.0.0.1/db?sslmode=disable");
    expect(loopbackLiteral("postgresql://user@LOCALHOST:55432/db")).toBe("postgresql://user@127.0.0.1:55432/db");
    expect(loopbackLiteral("postgresql://localhost")).toBe("postgresql://127.0.0.1");
  });

  it("leaves every other spelling alone", () => {
    for (const url of [
      "postgresql://postgres:secret@127.0.0.1:5432/phb_platform_test",
      "postgresql://postgres:secret@[::1]:5432/phb_platform_test",
      "postgresql://postgres:secret@db.internal:5432/phb_platform_test",
      "postgresql://postgres:secret@localhost.example.com:5432/phb_platform_test",
      "postgresql://postgres:secret@notlocalhost:5432/phb_platform_test",
      // The word somewhere that is not the host: a user, a password, a database, a parameter.
      "postgresql://localhost:localhost@db.internal:5432/localhost?application_name=localhost",
      "not a url at all",
      "",
    ]) {
      expect(loopbackLiteral(url), url).toBe(url);
    }
  });

  it("the suite's own DATABASE_URL never names localhost", () => {
    // tests/setup.ts ran before this file. If this fails, a test that starts
    // psql is paying two seconds a login on Windows again.
    expect(process.env.DATABASE_URL ?? "").not.toMatch(/@localhost[:/]/i);
    expect(process.env.DATABASE_URL).toBe(loopbackLiteral(process.env.TEST_DATABASE_URL!.trim()));
  });
});
