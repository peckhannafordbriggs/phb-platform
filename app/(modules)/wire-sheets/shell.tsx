import Link from "next/link";
import { notFound } from "next/navigation";
import { ModuleHeader } from "@/components/module-header";
import { requireModuleAccess } from "@/lib/authz";
import { moduleAccentStyle } from "@/lib/module-accent";
import {
  WIRE_SHEETS_PATH as BASE,
  WIRE_SHEETS_BLURB,
  WIRE_SHEETS_MODULE_KEY,
  WIRE_SHEETS_MODULE_NAME,
} from "@/lib/modules/wire-sheets/constants";
import type { WsDocumentSummary, WsProjectSummary } from "@/lib/modules/wire-sheets/types";
import type { ParseStatus } from "@/lib/modules/wire-sheets/vocab";
import { Card, Empty, Label, Pill, ProjectActions, RemoveDocument, type Tone, Tabs } from "./ui";

/**
 * Every server piece of the Tridium Niagara screens: the grant check, the
 * chrome, the formatting, the projects table and the document list. Client
 * pieces are in ./ui.tsx.
 */

/** The grant check every page starts with. A missing grant is a 404, as on every module. */
export async function requireAccess() {
  const access = await requireModuleAccess(WIRE_SHEETS_MODULE_KEY);
  if (!access.ok) notFound();
}

/** Times in New York, the way every other module shows them. */
const AT = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "America/New_York" });
const DAY = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "America/New_York" });
export const formatAt = (iso: string) => AT.format(new Date(iso));
const formatBytes = (n: number) => (n < 1048576 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1048576).toFixed(1)} MB`);
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * Chrome for every view. A component, not a layout, so it never wraps a 404.
 * The home page has no tabs; a project has three, plus rename and delete.
 */
export function WsShell({ project, children }: { project?: WsProjectSummary; children: React.ReactNode }) {
  const base = project && `${BASE}/${project.id}`;
  return (
    <div
      className="dashboard-ground -mx-8 -my-8 flex h-dvh flex-col [&_:focus-visible]:outline-none!"
      style={moduleAccentStyle(WIRE_SHEETS_MODULE_KEY)}
    >
      <div className="relative mx-auto w-full max-w-[88rem] shrink-0 px-8 pt-8">
        <ModuleHeader moduleKey={WIRE_SHEETS_MODULE_KEY} title={WIRE_SHEETS_MODULE_NAME} blurb={project ? undefined : WIRE_SHEETS_BLURB}>
          {project && base && (
            <>
              <p className="mt-3 flex flex-wrap items-baseline gap-x-2 text-[0.8125rem]">
                <Link href={BASE} className="text-[var(--muted)] hover:text-[var(--foreground)]">
                  Projects
                </Link>
                <span className="text-[var(--muted)]" aria-hidden="true">/</span>
                <span className="font-medium">{project.name}</span>
                {project.jobNumber !== null && <span className="font-mono text-[var(--muted)]">{project.jobNumber}</span>}
              </p>
              <Tabs
                actions={<ProjectActions project={project} />}
                tabs={[
                  { href: base, label: "Analyze" },
                  { href: `${base}/documents`, label: "Documents" },
                  { href: `${base}/history`, label: "History" },
                ]}
              />
            </>
          )}
        </ModuleHeader>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-8 pb-8 pt-6">
        <div className="mx-auto flex min-h-full max-w-[88rem] flex-col gap-4">{children}</div>
      </div>
    </div>
  );
}

/** Every project, newest first. A row opens the project on its Analyze tab. */
export function ProjectList({ projects }: { projects: WsProjectSummary[] }) {
  const th = "px-3 py-2 font-normal first:pl-5 last:pr-5";
  const td = "px-3 py-2.5 first:pl-5 last:pr-5";
  return (
    <Card padding="p-0" className="overflow-hidden">
      <div className="px-5 pt-5">
        <Label>Projects ({projects.length})</Label>
      </div>
      {projects.length === 0 ? (
        <Empty>No projects yet. Create one to upload a sequence of operations and its wire sheets.</Empty>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[0.8125rem]">
            <thead className="text-[0.75rem] text-[var(--muted)]">
              <tr className="border-b border-[var(--divider-soft)]">
                <th className={th}>Project</th>
                <th className={th}>Job</th>
                <th className={th + " text-right"}>SOOs</th>
                <th className={th + " text-right"}>Wire sheets</th>
                <th className={th}>Created by</th>
                <th className={th}>Created</th>
                <th className={th}>Last activity</th>
              </tr>
            </thead>
            <tbody>
              {projects.map((p) => (
                <tr key={p.id} className="border-b border-[var(--divider-soft)] last:border-b-0 hover:bg-[var(--neutral-50)]">
                  <td className={td}>
                    <Link href={`${BASE}/${p.id}`} className="font-medium hover:underline">
                      {p.name}
                    </Link>
                  </td>
                  <td className={td + " font-mono text-[var(--muted)]"}>{p.jobNumber ?? ""}</td>
                  <td className={td + " text-right font-mono"}>{p.sooCount}</td>
                  <td className={td + " text-right font-mono"}>{p.wireSheetCount}</td>
                  <td className={td}>{p.createdBy ?? "Former employee"}</td>
                  <td className={td + " whitespace-nowrap"}>{DAY.format(new Date(p.createdAt))}</td>
                  <td className={td + " whitespace-nowrap text-[var(--muted)]"}>{formatAt(p.lastActivityAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

const STATUS: Record<ParseStatus, { tone: Tone; word: string }> = {
  parsed: { tone: "ok", word: "Read" },
  partial: { tone: "warn", word: "Read, with gaps" },
  unparsed: { tone: "neutral", word: "Nothing to read" },
  failed: { tone: "bad", word: "Could not be read" },
};

/** A project's documents, SOOs above wire sheets. Download and remove on each row. */
export function DocumentList({ projectId, documents }: { projectId: string; documents: WsDocumentSummary[] }) {
  const groups = [
    { title: "Sequences of operations", docs: documents.filter((d) => d.kind === "soo") },
    { title: "Wire sheets", docs: documents.filter((d) => d.kind === "wire_sheet") },
  ].filter((g) => g.docs.length > 0);

  return (
    <Card padding="p-0" className="overflow-hidden pb-2">
      <div className="px-5 pt-5">
        <Label>Documents ({documents.length})</Label>
      </div>
      {groups.length === 0 && <Empty>Nothing uploaded yet.</Empty>}
      {groups.map((g) => (
        <div key={g.title}>
          <p className="px-5 pb-1 pt-3 text-[0.75rem] text-[var(--muted)]">
            {g.title} ({g.docs.length})
          </p>
          <ul>
            {g.docs.map((d) => {
              const s = d.read ? STATUS[d.parseStatus] : { tone: "neutral" as const, word: "Not read yet" };
              return (
                <li key={d.id} className="flex items-start gap-3 border-t border-[var(--divider-soft)] px-5 py-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-[0.8125rem] font-medium">{d.fileName}</span>
                      {d.revision !== null && <span className="font-mono text-[0.75rem] text-[var(--muted)]">rev {d.revision}</span>}
                      <Pill tone={s.tone}>{s.word}</Pill>
                    </div>
                    <p className="text-[0.6875rem] text-[var(--muted)]">
                      {d.mimeType === "image/png" ? "PNG" : "PDF"} · {formatBytes(d.sizeBytes)} · {d.uploadedBy ?? "Former employee"} · {formatAt(d.uploadedAt)}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <a
                      href={`/api/modules/wire-sheets/projects/${projectId}/documents/${d.id}/file`}
                      className="px-2 text-[0.75rem] text-[var(--muted)] hover:text-[var(--foreground)]"
                    >
                      Download
                    </a>
                    <RemoveDocument projectId={projectId} documentId={d.id} />
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </Card>
  );
}
