import { ManagedIdentityCredential } from "@azure/identity";
import { BACKUP_MISSING_AFTER_HOURS, HOUR_MS } from "./thresholds";

/**
 * The backup-missing check (2026-12-09): is last night's dump actually in the
 * backup container?
 *
 * THE EVIDENCE IS THE BACKUP ITSELF, never the job's exit code. From 23
 * November to 4 December 2026 the nightly job ran thirteen times and wrote
 * no dump; what would have said so on the first morning is the container
 * holding nothing new. So this lists the container the job uploads to
 * (infra/main.bicep, `dumps` on the backup storage account) and looks at the
 * newest `.dump` blob:
 *
 *   no dump at all                      -> missing;
 *   the newest is older than 26 hours   -> missing (a night was skipped);
 *   the newest is under the size floor  -> missing (too small to be this
 *                                          database - the job's own floor,
 *                                          BACKUP_MIN_BYTES).
 *
 * HOW IT IS ALLOWED TO LOOK. The scheduler job runs as the platform's one
 * user-assigned identity, and the template already gives that identity
 * Storage Blob Data Contributor on this one container (`backupBlobWrite`) -
 * the assignment the backup job uploads under. Listing blobs is inside that
 * role, so NO role was added or widened for this. The account refuses shared
 * keys, so the only credential is the identity's own token, fetched here for
 * the storage audience and sent as a Bearer header; no SAS, no key, nothing
 * in a URL.
 *
 * It reads. It never writes, deletes or downloads a dump: one List Blobs
 * call (GET), and the answer's names, dates and sizes.
 */

export interface BackupDump {
  name: string;
  lastModified: Date;
  bytes: number;
}

export interface BackupStore {
  /** Every `.dump` blob in the container. Throws when the container cannot be listed. */
  listDumps(): Promise<BackupDump[]>;
}

export interface BackupStoreConfig {
  /** `https://<account>.blob.core.windows.net/`, the job's BACKUP_BLOB_ENDPOINT. */
  blobEndpoint: string;
  container: string;
  /** The user-assigned identity's client id. */
  managedIdentityClientId: string | null;
}

export interface BackupStoreDeps {
  fetchImpl?: typeof fetch;
  /** Replaces the managed identity (a test, which has none). */
  token?: () => Promise<string>;
}

export const STORAGE_SCOPE = "https://storage.azure.com/.default";
/** The version the backup job's own requests carry (infra/db-backup/backup.sh). Bearer tokens need 2017-11-09 or later. */
export const STORAGE_API_VERSION = "2023-11-03";

export class BackupListError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BackupListError";
  }
}

const decodeXml = (s: string) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");

const tag = (xml: string, name: string): string | null => {
  const m = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(xml);
  return m === null ? null : decodeXml(m[1]!);
};

/**
 * One page of a List Blobs answer. The service's XML is flat and
 * machine-written, so the three fields are read by tag rather than through a
 * parser the platform does not otherwise carry. A blob whose date or size
 * cannot be read is an error, not a blob quietly left out: a dump this
 * cannot see is a dump it would report missing.
 */
export function parseBlobList(xml: string): { blobs: BackupDump[]; nextMarker: string | null } {
  const blobs: BackupDump[] = [];
  for (const m of xml.matchAll(/<Blob>([\s\S]*?)<\/Blob>/g)) {
    const body = m[1]!;
    const name = tag(body, "Name");
    const modified = tag(body, "Last-Modified");
    const length = tag(body, "Content-Length");
    const when = modified === null ? Number.NaN : Date.parse(modified);
    const bytes = length === null ? Number.NaN : Number(length);
    if (name === null || Number.isNaN(when) || !Number.isFinite(bytes) || bytes < 0) {
      throw new BackupListError(`The storage service listed a blob this could not read (name ${name === null ? "missing" : "present"}, date ${modified ?? "missing"}, size ${length ?? "missing"}).`);
    }
    blobs.push({ name, lastModified: new Date(when), bytes });
  }
  const marker = tag(xml, "NextMarker");
  return { blobs, nextMarker: marker === null || marker.length === 0 ? null : marker };
}

/** The dumps the backup job writes: `<database>_<UTC stamp>.dump`. Anything else in the container is not a backup. */
export const isDump = (blob: Pick<BackupDump, "name">) => blob.name.endsWith(".dump");

export function createAzureBackupStore(config: BackupStoreConfig, deps: BackupStoreDeps = {}): BackupStore {
  const fetchImpl = deps.fetchImpl ?? fetch;
  let credential: ManagedIdentityCredential | null = null;
  const token =
    deps.token ??
    (async () => {
      credential ??= new ManagedIdentityCredential(config.managedIdentityClientId !== null ? { clientId: config.managedIdentityClientId } : {});
      const result = await credential.getToken(STORAGE_SCOPE);
      if (result === null) throw new BackupListError("The managed identity returned no token for the storage audience.");
      return result.token;
    });

  return {
    async listDumps(): Promise<BackupDump[]> {
      const bearer = await token();
      const base = `${config.blobEndpoint.replace(/\/+$/, "")}/${encodeURIComponent(config.container)}`;
      const out: BackupDump[] = [];
      let marker: string | null = null;
      // A page holds 5,000 blobs and the lifecycle rule keeps 90 nights; the
      // loop exists so a container somebody filled is still read to its end.
      for (let page = 0; page < 50; page += 1) {
        const url = `${base}?restype=container&comp=list&maxresults=5000${marker === null ? "" : `&marker=${encodeURIComponent(marker)}`}`;
        const response = await fetchImpl(url, {
          method: "GET",
          headers: { Authorization: `Bearer ${bearer}`, "x-ms-version": STORAGE_API_VERSION },
          signal: AbortSignal.timeout(30_000),
        });
        if (!response.ok) {
          // The status, the service's own error code and its request id.
          // Never the body beyond the code, and never a header that was sent.
          const body = await response.text().catch(() => "");
          const code = tag(body, "Code");
          const requestId = response.headers.get("x-ms-request-id");
          throw new BackupListError(
            `The backup container could not be listed: status=${response.status} code=${code ?? "none"}${requestId !== null ? ` requestId=${requestId}` : ""}.`,
          );
        }
        const parsed = parseBlobList(await response.text());
        out.push(...parsed.blobs.filter(isDump));
        if (parsed.nextMarker === null) return out;
        marker = parsed.nextMarker;
      }
      throw new BackupListError("The backup container listing did not end after 50 pages.");
    },
  };
}

export type BackupVerdict =
  | { missing: false; newest: BackupDump }
  | { missing: true; reason: "no_dump"; newest: null }
  | { missing: true; reason: "too_old" | "too_small"; newest: BackupDump };

export function newestDump(dumps: readonly BackupDump[]): BackupDump | null {
  let newest: BackupDump | null = null;
  for (const d of dumps) {
    if (newest === null || d.lastModified.getTime() > newest.lastModified.getTime()) newest = d;
  }
  return newest;
}

/**
 * Only the NEWEST dump is judged. A good dump from two nights ago does not
 * excuse last night's, and a small newest dump is last night's failure even
 * with a full-sized one beside it. Older than 26 hours means MORE than: a
 * dump exactly 26 hours old is not yet missing.
 */
export function judgeBackup(dumps: readonly BackupDump[], now: Date, minBytes: number): BackupVerdict {
  const newest = newestDump(dumps);
  if (newest === null) return { missing: true, reason: "no_dump", newest: null };
  if (now.getTime() - newest.lastModified.getTime() > BACKUP_MISSING_AFTER_HOURS * HOUR_MS) {
    return { missing: true, reason: "too_old", newest };
  }
  if (newest.bytes < minBytes) return { missing: true, reason: "too_small", newest };
  return { missing: false, newest };
}
