import { CheckCircle2, Circle } from "lucide-react";
import { notFound } from "next/navigation";
import { WIRE_SHEETS_PATH as BASE } from "@/lib/modules/wire-sheets/constants";
import { listAnalyses } from "@/lib/modules/wire-sheets/analyses";
import { getParsedDocument, listDocuments } from "@/lib/modules/wire-sheets/documents";
import { getProject, getProjectHistory } from "@/lib/modules/wire-sheets/projects";
import type { WsDocumentSummary } from "@/lib/modules/wire-sheets/types";
import { AnalysisView, DocumentDetail, DocumentList, WsShell, formatAt, plural, requireAccess } from "../../shell";
import { AnalyzeForm, Button, Card, Empty, Label, UploadPanel } from "../../ui";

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
  searchParams: Promise<{ doc?: string; analysis?: string }>;
}) {
  await requireAccess();
  const { projectId, tab = [] } = await params;
  const project = await getProject(projectId);
  if (project === null || tab.length > 1) notFound();

  const view = tab[0] ?? "analyze";
  if (view !== "analyze" && view !== "documents" && view !== "history") notFound();

  return (
    <WsShell project={project}>
      {view === "analyze" && <Analyze projectId={project.id} analysisId={(await searchParams).analysis} />}
      {view === "documents" && <Documents projectId={project.id} doc={(await searchParams).doc} />}
      {view === "history" && <History projectId={project.id} />}
    </WsShell>
  );
}

/**
 * The scope bar and the selected run (?analysis=, or the newest). Until the
 * project has an SOO with text and a wire sheet, a checklist says what to upload.
 */
async function Analyze({ projectId, analysisId }: { projectId: string; analysisId: string | undefined }) {
  const [documents, analyses] = await Promise.all([listDocuments(projectId), listAnalyses(projectId)]);
  const label = (d: WsDocumentSummary) => `${d.fileName}${d.revision === null ? "" : ` rev ${d.revision}`}`;
  const soos = documents.filter((d) => d.kind === "soo" && d.digest !== null);
  const sheets = documents.filter((d) => d.kind === "wire_sheet");
  const selected = analyses.find((a) => a.id === analysisId) ?? analyses[0];

  if (soos.length === 0 || sheets.length === 0) {
    const checks = [
      { done: soos.length > 0, text: soos.length > 0 ? "A sequence of operations with text" : "Upload the sequence of operations (a PDF with text)" },
      { done: sheets.length > 0, text: sheets.length > 0 ? plural(sheets.length, "wire sheet") : "Upload at least one Workbench wire sheet PDF" },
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
        <Button href={`${BASE}/${projectId}/documents`} className="mt-4">
          Go to Documents
        </Button>
      </Card>
    );
  }

  return (
    <>
      <AnalyzeForm
        projectId={projectId}
        soos={soos.map((d) => ({ id: d.id, label: label(d) }))}
        sheets={sheets.map((d) => ({ id: d.id, label: label(d), folder: d.digest?.kind === "wire_sheet" ? d.digest.folderPath : null }))}
      />
      {selected !== undefined && <AnalysisView projectId={projectId} analysis={selected} earlier={analyses.filter((a) => a.id !== selected.id)} />}
    </>
  );
}

/** Upload and the list; with ?doc= the list narrows and what was read from that file sits beside it. */
async function Documents({ projectId, doc }: { projectId: string; doc: string | undefined }) {
  const [documents, detail] = await Promise.all([listDocuments(projectId), doc === undefined ? null : getParsedDocument(projectId, doc)]);
  const list = <DocumentList projectId={projectId} documents={documents} selected={detail?.summary.id ?? null} />;
  if (detail?.parsed == null) {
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
      <DocumentDetail projectId={projectId} summary={detail.summary} parsed={detail.parsed} />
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
