/**
 * `localhost` in a database URL, spelled `127.0.0.1` (2026-12-09).
 *
 * WHY. For two months `tests/bas-migration-scripts.test.ts` ->
 * *setup-bas-collector-role.sql* was "known to fail at random" on the
 * owner's laptop with a 30-second timeout. It was never random. Measured on
 * 2026-12-04 and again on 2026-12-09: one `psql` login to
 * `postgresql://...@localhost:<port>/...` takes 2.1 to 2.2 seconds on
 * Windows, and 0.1 seconds to `@127.0.0.1`. Windows resolves `localhost` to
 * the IPv6 address first; a test database in Docker is published on
 * 127.0.0.1 only (DEVELOPER-SETUP.md says to), so every NEW connection waits
 * out the IPv6 attempt before it tries IPv4. That test starts about fourteen
 * `psql` processes, one login each: 14 x 2.1 s is the whole 30 seconds. The
 * rest of the suite never showed it, because node-postgres pools its
 * connections and pays the two seconds once. And the test only "runs" on a
 * fresh database server - it skips itself where the `bas_collector` role
 * already exists - which is why it looked like chance.
 *
 * THE FIX IS THE ADDRESS, NOT THE TIMEOUT. tests/setup.ts hands every test
 * file its DATABASE_URL through this, so whatever spelling a `.env.local`
 * carries, a `psql` the suite starts connects straight to IPv4. Nothing else
 * in the URL is touched - not the port, the user, the password or the query.
 *
 * A database that really listens on IPv6 only would be refused at 127.0.0.1.
 * Spell that one `[::1]` in TEST_DATABASE_URL: only the word `localhost` is
 * rewritten.
 */
export function loopbackLiteral(url: string): string {
  // scheme://authority/rest, where authority is [userinfo@]host[:port]. The
  // host is what follows the LAST "@" of the authority, so a user, a password
  // or a database that happens to be called localhost is never touched.
  const parts = /^(postgres(?:ql)?:\/\/)([^/?#]*)(.*)$/is.exec(url);
  if (parts === null) return url;
  const [, scheme, authority, rest] = parts as unknown as [string, string, string, string];
  const at = authority.lastIndexOf("@");
  const userinfo = authority.slice(0, at + 1);
  const hostAndPort = authority.slice(at + 1);
  const host = /^localhost(?=:|$)/i.exec(hostAndPort);
  if (host === null) return url;
  return `${scheme}${userinfo}127.0.0.1${hostAndPort.slice(host[0].length)}${rest}`;
}
