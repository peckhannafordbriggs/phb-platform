import { CheckCircle2, Circle } from "lucide-react";
import { notFound } from "next/navigation";
import { WIRE_SHEETS_PATH as BASE } from "@/lib/modules/wire-sheets/constants";
import { getParsedDocument, listDocuments } from "@/lib/modules/wire-sheets/documents";
import { getProject, getProjectHistory } from "@/lib/modules/wire-sheets/projects";
import type { WsProject } from "@/lib/modules/wire-sheets/types";
import { DocumentList, WireSheetDetail, WsShell, formatAt, plural, requireAccess } from "../../shell";
import { Button, Card, Empty, Label, UploadPanel } from "../../ui";

export const dynamic = "force-dynamic";

/**
 * A project's three tabs, one route: /wire-sheets/{id} is Analyze,
 * /documents and /history the others. Anything else is a 404.
 */
export default async function ProjectPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string; tab?: string[] }>;
  searchParams: Promise<{ doc?: string }>;
}) {
  await requireAccess();
  const { projectId, tab = [] } = await params;
  const project = await getProject(projectId);
  if (project === null || tab.length > 1) notFound();

  const view = tab[0] ?? "analyze";
  if (view !== "analyze" && view !== "documents" && view !== "history") notFound();

  return (
    <WsShell project={project}>
      {view === "analyze" && <Analyze project={project} />}
      {view === "documents" && <Documents projectId={project.id} doc={(await searchParams).doc} />}
      {view === "history" && <History projectId={project.id} />}
    </WsShell>
  );
}

/**
 * Until the review is built (milestones 7 and 8 of docs/niagara-plan.md) this
 * says what the project has and what a review needs, so the tab is not blank.
 */
function Analyze({ project }: { project: WsProject }) {
  const checks = [
    project.sooCount > 0
      ? { done: true, text: `${plural(project.sooCount, "sequence of operations", "sequences of operations")} uploaded` }
      : { done: false, text: "Upload the sequence of operations" },
    project.wireSheetCount > 0
      ? { done: true, text: `${plural(project.wireSheetCount, "wire sheet")} uploaded` }
      : { done: false, text: "Upload at least one Workbench wire sheet PDF" },
  ];
  return (
    <Card>
      <Label>Analyze</Label>
      <ul className="flex flex-col gap-2 text-[0.8125rem]">
        {checks.map((c) => (
          <li key={c.text} className="flex items-center gap-2">
            {c.done ? (
              <CheckCircle2 size={16} className="text-[var(--phb-teal-ink)]" aria-label="Done" />
            ) : (
              <Circle size={16} className="text-[var(--muted)]" aria-label="Not yet" />
            )}
            {c.text}
          </li>
        ))}
      </ul>
      <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-[var(--divider-soft)] pt-4">
        <Button variant="primary" disabled>
          Analyze
        </Button>
        <span className="text-[0.8125rem] text-[var(--muted)]">Comparing the SOO with the wire sheets is not built yet.</span>
        {!checks.every((c) => c.done) && (
          <Button href={`${BASE}/${project.id}/documents`} className="ml-auto">
            Go to Documents
          </Button>
        )}
      </div>
    </Card>
  );
}

/** Upload and the list; with ?doc= the list narrows and what was read from that file sits beside it. */
async function Documents({ projectId, doc }: { projectId: string; doc: string | undefined }) {
  const [documents, detail] = await Promise.all([listDocuments(projectId), doc === undefined ? null : getParsedDocument(projectId, doc)]);
  const list = <DocumentList projectId={projectId} documents={documents} selected={detail?.summary.id ?? null} />;
  if (detail?.wireSheet == null) {
    return (
      <>
        <UploadPanel projectId={projectId} />
        {list}
      </>
    );
  }
  return (
    <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
      <div className="flex min-w-0 flex-col gap-4">
        <UploadPanel projectId={projectId} />
        {list}
      </div>
      <WireSheetDetail projectId={projectId} summary={detail.summary} parse={detail.wireSheet} />
    </div>
  );
}

/** Every audited change to the project, newest first, in New York time. */
async function History({ projectId }: { projectId: string }) {
  const entries = await getProjectHistory(projectId);
  return (
    <Card>
      <Label>History</Label>
      {entries.length === 0 ? (
        <Empty>No changes recorded yet.</Empty>
      ) : (
        <ol className="flex flex-col">
          {entries.map((h) => (
            <li key={h.id} className="grid grid-cols-[10rem_minmax(0,1fr)] gap-3 border-b border-[var(--divider-soft)] py-1.5 text-[0.8125rem] last:border-b-0">
              <time dateTime={h.at} className="font-mono text-[0.75rem] text-[var(--muted)]">
                {formatAt(h.at)}
              </time>
              <span>{h.sentence}</span>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}
