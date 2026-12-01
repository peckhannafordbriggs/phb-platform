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
import type { WsAnalysis, WsDocumentSummary, WsProjectSummary } from "@/lib/modules/wire-sheets/types";
import type { SooText } from "@/lib/modules/wire-sheets/soo-text";
import type { FindingResult, OverallResult, ParseStatus } from "@/lib/modules/wire-sheets/vocab";
import { type LintCheck, lintWireSheet } from "@/lib/modules/wire-sheets/lint";
import type { WireSheetParse } from "@/lib/modules/wire-sheets/wire-sheet";
import { Card, CompareButton, DocumentActions, Empty, Label, Pill, ProjectActions, type Tone, Tabs } from "./ui";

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
const status = (d: WsDocumentSummary) => (d.read ? STATUS[d.parseStatus] : { tone: "neutral" as const, word: "Not read yet" });

/** What was read, in one line. */
function digestLine(d: WsDocumentSummary): string | null {
  if (d.parseStatus === "failed") return d.parseError;
  if (d.read && d.parseStatus === "unparsed") {
    return d.mimeType === "image/png" ? "A screenshot. Stored; reading images is not built yet." : "No text or drawing in this PDF. It may be a scan.";
  }
  const g = d.digest;
  if (g === null) return null;
  if (g.kind === "soo") return `${plural(g.pages, "page")} · ${plural(g.paragraphs, "paragraph")}`;
  const checks = g.checks === null ? "read again to check" : g.checks > 0 ? `${g.checks} to check` : null;
  return [g.folderPath, plural(g.blocks, "block"), plural(g.wires, "wire"), plural(g.links, "link"), checks].filter(Boolean).join(" · ");
}

/** A project's documents, SOOs above wire sheets. A name opens what was read from it. */
export function DocumentList({ projectId, documents, selected = null }: { projectId: string; documents: WsDocumentSummary[]; selected?: string | null }) {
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
              const s = status(d);
              const line = digestLine(d);
              return (
                <li key={d.id} className={"flex items-start gap-3 border-t border-[var(--divider-soft)] px-5 py-2.5 " + (d.id === selected ? "bg-[var(--neutral-50)]" : "")}>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {d.digest !== null ? (
                        <Link href={`${BASE}/${projectId}/documents?doc=${d.id}`} scroll={false} className="truncate text-[0.8125rem] font-medium hover:underline">
                          {d.fileName}
                        </Link>
                      ) : (
                        <span className="truncate text-[0.8125rem] font-medium">{d.fileName}</span>
                      )}
                      {d.revision !== null && <span className="font-mono text-[0.75rem] text-[var(--muted)]">rev {d.revision}</span>}
                      <Pill tone={s.tone}>{s.word}</Pill>
                    </div>
                    {line !== null && <p className="mt-0.5 truncate text-[0.75rem] text-[var(--muted)]">{line}</p>}
                    <p className="text-[0.6875rem] text-[var(--muted)]">
                      {d.mimeType === "image/png" ? "PNG" : "PDF"} · {formatBytes(d.sizeBytes)} · {d.uploadedBy ?? "Former employee"} · {formatAt(d.uploadedAt)}
                    </p>
                  </div>
                  <DocumentActions projectId={projectId} documentId={d.id} canReadAgain={d.canReadAgain} />
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </Card>
  );
}

/**
 * Everything read from one document. This is the evidence a review will cite,
 * so it is shown in full, to be checked against the drawing or Workbench
 * before anything is built on it.
 */
export function DocumentDetail({ projectId, summary, parsed }: { projectId: string; summary: WsDocumentSummary; parsed: WireSheetParse | SooText }) {
  const s = status(summary);
  const at = (r: { block: string; slot: string }) => `${r.block}.${r.slot}`;
  const th = "px-2 py-1 font-normal text-[var(--muted)]";
  const td = "px-2 py-1 align-top border-t border-[var(--divider-soft)]";
  const section = (title: string, body: React.ReactNode, open = false) => (
    <details open={open} className="border-t border-[var(--divider-soft)] py-2">
      <summary className="cursor-pointer text-[0.8125rem] font-medium">{title}</summary>
      <div className="mt-2 max-h-96 overflow-auto">{body}</div>
    </details>
  );

  return (
    <Card className="min-w-0 text-[0.75rem]">
      <div className="mb-3 flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="truncate text-[0.875rem] font-medium">{summary.fileName}</p>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-[var(--muted)]">
            <Pill tone={s.tone}>{s.word}</Pill>
            {parsed.kind === "soo" ? (
              <span>{digestLine(summary)}</span>
            ) : (
              <>
                <span className="font-mono">{parsed.folderPath ?? "Folder not found on the sheet"}</span>
                {parsed.exportedOn !== null && <span>exported {parsed.exportedOn}</span>}
              </>
            )}
          </p>
        </div>
        <Link href={`${BASE}/${projectId}/documents`} scroll={false} className="text-[var(--muted)] hover:text-[var(--foreground)]">
          Close
        </Link>
      </div>
      {parsed.kind === "soo" ? (
        <SooParagraphs text={parsed} />
      ) : (
        <WireSheetSections
          parse={parsed}
          checked={summary.digest?.kind === "wire_sheet" && summary.digest.checks !== null}
          at={at}
          th={th}
          td={td}
          section={section}
        />
      )}
    </Card>
  );
}

/** An SOO's paragraphs in reading order, each with the id a requirement will quote it by. */
function SooParagraphs({ text }: { text: SooText }) {
  return (
    <ol className="flex max-h-[70vh] flex-col gap-2 overflow-auto border-t border-[var(--divider-soft)] pt-3">
      {text.paragraphs.map((p) => (
        <li key={p.id} className="grid grid-cols-[3.5rem_minmax(0,1fr)] gap-2">
          <span className="font-mono text-[var(--muted)]" title={`Page ${p.page}, ${p.x} from the left, ${p.y} from the top`}>
            {p.id}
          </span>
          <span className="whitespace-pre-line">{p.text}</span>
        </li>
      ))}
    </ol>
  );
}

function WireSheetSections({
  parse,
  checked,
  at,
  th,
  td,
  section,
}: {
  parse: WireSheetParse;
  /** False when the sheet was read by an older reader: the checks trust the current one. */
  checked: boolean;
  at: (r: { block: string; slot: string }) => string;
  th: string;
  td: string;
  section: (title: string, body: React.ReactNode, open?: boolean) => React.ReactNode;
}) {
  return (
    <>
      {parse.warnings.length > 0 && (
        <ul className="mb-3 list-disc pl-5 text-[var(--phb-orange-ink)]">
          {parse.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
      {parse.unlabelledStubs > 0 && (
        <p className="mb-3 text-[var(--muted)]">
          {plural(parse.unlabelledStubs, "link stub")} without a visible marker. The link table below still lists every link.
        </p>
      )}
      <LintSection parse={parse} checked={checked} section={section} />
      {section(
        `Blocks (${parse.blocks.length})`,
        <table className="w-full text-left">
          <thead>
            <tr>
              <th className={th}>Name</th>
              <th className={th}>Type</th>
              <th className={th}>Visible slots</th>
            </tr>
          </thead>
          <tbody>
            {parse.blocks.map((b) => (
              <tr key={b.name}>
                <td className={td + " font-medium"}>{b.name}</td>
                <td className={td + " text-[var(--muted)]"}>{b.type ?? ""}</td>
                <td className={td + " font-mono"}>{b.slots.join(", ")}</td>
              </tr>
            ))}
          </tbody>
        </table>,
        true,
      )}
      {section(
        `Wires on the sheet (${parse.wires.length})`,
        <table className="w-full text-left">
          <tbody>
            {parse.wires.map((w) => (
              <tr key={w.id}>
                <td className={td + " font-mono text-[var(--muted)]"}>{w.id}</td>
                <td className={td + " font-mono"}>{at(w.from)}</td>
                <td className={td + " text-[var(--muted)]"}>to</td>
                <td className={td + " font-mono"}>{at(w.to)}</td>
                <td className={td + " text-[var(--muted)]"}>{w.drawn === "stubs" ? "drawn as stubs" : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>,
      )}
      {section(
        `Links off the sheet (${parse.links.length})`,
        <table className="w-full text-left">
          <thead>
            <tr>
              <th className={th}>Link</th>
              <th className={th}>On the sheet</th>
              <th className={th}>Source</th>
              <th className={th}>Target</th>
            </tr>
          </thead>
          <tbody>
            {parse.links.map((l, i) => (
              <tr key={`${l.id}-${i}`}>
                <td className={td + " font-mono text-[var(--muted)]"}>{l.id}</td>
                <td className={td + " font-mono"}>{l.at === null ? "" : at(l.at)}</td>
                <td className={td + " break-all font-mono"}>{l.source}</td>
                <td className={td + " break-all font-mono"}>{l.target}</td>
              </tr>
            ))}
          </tbody>
        </table>,
      )}
      {parse.labels.length > 0 &&
        section(
          `Text on the sheet (${parse.labels.length})`,
          <ul className="flex flex-col gap-0.5">
            {parse.labels.map((t, i) => (
              <li key={`${t}-${i}`}>{t}</li>
            ))}
          </ul>,
        )}
    </>
  );
}

const RUN: Record<WsAnalysis["status"], { tone: Tone; word: string }> = {
  extracting: { tone: "neutral", word: "Reading the SOO" },
  extracted: { tone: "neutral", word: "Requirements found, not compared" },
  comparing: { tone: "neutral", word: "Comparing" },
  done: { tone: "neutral", word: "Compared" },
  failed: { tone: "bad", word: "Did not finish" },
  stalled: { tone: "bad", word: "Stopped responding" },
};

const OVERALL: Record<OverallResult, { tone: Tone; word: string; means: string }> = {
  pass: { tone: "ok", word: "Pass", means: "Every applicable requirement is supported by the wire sheets." },
  fail: { tone: "bad", word: "Fail", means: "At least one requirement departs from what the wire sheets show." },
  incomplete: { tone: "warn", word: "Incomplete", means: "No mismatch found, but the wire sheets cannot settle every requirement." },
};

const FINDING: Record<FindingResult, { tone: Tone; word: string; order: number }> = {
  potential_mismatch: { tone: "bad", word: "Potential mismatch", order: 0 },
  conflicting: { tone: "warn", word: "Conflicting", order: 1 },
  insufficient_evidence: { tone: "warn", word: "Insufficient evidence", order: 2 },
  supported: { tone: "ok", word: "Supported", order: 3 },
  not_applicable: { tone: "neutral", word: "Not applicable", order: 4 },
};
const SEVERITY_ORDER = { high: 0, medium: 1, low: 2 } as const;

/**
 * One run: its scope and, once compared, the overall result and a finding per
 * requirement, problems first, each with the sheet evidence it rests on and
 * the SOO words it came from. Earlier runs are links.
 */
export function AnalysisView({ projectId, analysis, earlier }: { projectId: string; analysis: WsAnalysis; earlier: WsAnalysis[] }) {
  const run = RUN[analysis.status];
  const overall = analysis.overallResult === null ? null : OVERALL[analysis.overallResult];
  const th = "px-2 py-1.5 font-normal text-[var(--muted)]";
  const td = "px-2 py-1.5 align-top border-t border-[var(--divider-soft)]";
  const soo = analysis.soo === null ? "a removed SOO" : `${analysis.soo.fileName}${analysis.soo.revision === null ? "" : ` rev ${analysis.soo.revision}`}`;
  const sheets = analysis.wireSheets.map((w, i) => `S${i + 1} ${w.fileName ?? "a removed sheet"}`);
  const compared = analysis.requirements.some((r) => r.result !== null);
  const rows = compared
    ? [...analysis.requirements].sort(
        (a, b) =>
          FINDING[a.result ?? "insufficient_evidence"].order - FINDING[b.result ?? "insufficient_evidence"].order ||
          SEVERITY_ORDER[a.severity ?? "low"] - SEVERITY_ORDER[b.severity ?? "low"] ||
          a.ordinal - b.ordinal,
      )
    : analysis.requirements;
  const counts = (Object.keys(FINDING) as FindingResult[])
    .map((k) => [k, analysis.requirements.filter((r) => r.result === k).length] as const)
    .filter(([, n]) => n > 0)
    .map(([k, n]) => `${n} ${FINDING[k].word.toLowerCase()}`);
  const canCompare = analysis.requirements.length > 0 && analysis.status !== "extracting" && analysis.status !== "comparing";

  return (
    <Card padding="p-0" className="overflow-hidden">
      <div className="px-5 pt-5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-[0.9375rem] font-medium">{analysis.equipment}</span>
          {overall !== null ? <Pill tone={overall.tone}>{overall.word}</Pill> : <Pill tone={run.tone}>{run.word}</Pill>}
          <span className="text-[0.8125rem]">{compared ? counts.join(" · ") : plural(analysis.requirements.length, "requirement")}</span>
          {canCompare && (
            <span className="ml-auto">
              <CompareButton projectId={projectId} analysisId={analysis.id} again={analysis.status === "done"} />
            </span>
          )}
        </div>
        <p className="mt-1 text-[0.75rem] text-[var(--muted)]">
          {soo} · {sheets.length === 0 ? "no wire sheets" : sheets.join(", ")} · {analysis.createdBy ?? "Former employee"} · {formatAt(analysis.createdAt)} · {analysis.model}
        </p>
        {overall !== null && <p className="mt-2 text-[0.8125rem]">{overall.means} This reviews documents only: it is not a test of the running system.</p>}
        {analysis.error !== null && <p className="mt-2 text-[0.8125rem] text-[var(--phb-maroon)]">{analysis.error}</p>}
        {analysis.status === "stalled" && <p className="mt-2 text-[0.8125rem] text-[var(--phb-maroon)]">The run never reported back. Run it again.</p>}
      </div>

      {rows.length > 0 && (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-[0.8125rem]">
            <thead>
              <tr>
                <th className={th + " pl-5"}>#</th>
                <th className={th}>Requirement</th>
                {compared && <th className={th}>Finding</th>}
                <th className={th + " pr-5"}>From the SOO</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.ordinal}>
                  <td className={td + " pl-5 font-mono text-[var(--muted)]"}>{r.ordinal}</td>
                  <td className={td + " min-w-[14rem]"}>
                    {r.text}
                    <span className="block text-[0.6875rem] text-[var(--muted)]">{r.category.replace("_", " ")}</span>
                  </td>
                  {compared && (
                    <td className={td + " min-w-[20rem]"}>
                      {r.result === null ? (
                        <span className="text-[var(--muted)]">Not compared</span>
                      ) : (
                        <>
                          <span className="flex flex-wrap items-center gap-1.5">
                            <Pill tone={FINDING[r.result].tone}>{FINDING[r.result].word}</Pill>
                            {r.severity !== null && <span className="text-[0.6875rem] text-[var(--muted)]">{r.severity}</span>}
                          </span>
                          <span className="mt-1 block">{r.reasoning}</span>
                          {r.evidenceNeeded !== null && <span className="mt-1 block text-[0.75rem]">Needed: {r.evidenceNeeded}</span>}
                          {r.citations.length > 0 && (
                            <ul className="mt-1 text-[0.6875rem] text-[var(--muted)]">
                              {r.citations.map((c) => (
                                <li key={`${c.sheet}:${c.ref}`} className="break-all">
                                  <span className="font-mono">{c.sheet}</span> {c.label}
                                </li>
                              ))}
                            </ul>
                          )}
                          {r.checkerNote !== null && <span className="mt-1 block text-[0.6875rem] text-[var(--phb-orange-ink)]">{r.checkerNote}</span>}
                        </>
                      )}
                    </td>
                  )}
                  <td className={td + " pr-5 text-[0.75rem] text-[var(--muted)]"}>
                    <span className="font-mono">{r.paragraphId}</span> &ldquo;{r.quote}&rdquo;
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {analysis.rejected.length > 0 && (
        <details className="mx-5 mt-3 border-t border-[var(--divider-soft)] pt-2 text-[0.75rem]">
          <summary className="cursor-pointer text-[var(--phb-orange-ink)]">
            {plural(analysis.rejected.length, "answer")} left out: the quote could not be found in the SOO
          </summary>
          <ul className="mt-2 flex flex-col gap-1.5">
            {analysis.rejected.map((r, i) => (
              <li key={i}>
                {r.text} <span className="text-[var(--muted)]">({r.reason} Quoted: &ldquo;{r.quote}&rdquo;)</span>
              </li>
            ))}
          </ul>
        </details>
      )}

      {earlier.length > 0 && (
        <div className="mt-3 border-t border-[var(--divider-soft)] px-5 py-3 text-[0.75rem]">
          <span className="text-[var(--muted)]">Earlier runs: </span>
          {earlier.map((a, i) => (
            <span key={a.id}>
              {i > 0 && <span className="text-[var(--muted)]"> · </span>}
              <Link href={`${BASE}/${projectId}?analysis=${a.id}`} scroll={false} className="hover:underline">
                {a.equipment}, {formatAt(a.createdAt)}
                {a.overallResult !== null && `, ${OVERALL[a.overallResult].word}`}
              </Link>
            </span>
          ))}
        </div>
      )}
      <div className="h-5" />
    </Card>
  );
}

const CHECK_LABEL: Record<LintCheck, string> = {
  unused_output: "Output goes nowhere",
  disconnected: "Not connected",
  two_sources: "Two sources",
};

/**
 * What the checks found on the sheet. Code, not a model: each line says what
 * the reader saw, to be confirmed in Workbench, since a graphic or a hidden
 * slot can use what the sheet does not show.
 */
function LintSection({
  parse,
  checked,
  section,
}: {
  parse: WireSheetParse;
  checked: boolean;
  section: (title: string, body: React.ReactNode, open?: boolean) => React.ReactNode;
}) {
  if (!checked) {
    return <p className="mb-3 text-[var(--muted)]">Read this sheet again to run the checks: it was read by an older version of the reader.</p>;
  }
  const findings = lintWireSheet(parse);
  return section(
    `Checks (${findings.length})`,
    findings.length === 0 ? (
      <p className="text-[var(--muted)]">Nothing found. Checked: logic whose output goes nowhere, blocks with no connection, and inputs fed by two sources.</p>
    ) : (
      <ul className="flex flex-col gap-1.5">
        {findings.map((f) => (
          <li key={`${f.check}:${f.block}:${f.slot ?? ""}`} className="grid grid-cols-[9rem_minmax(0,1fr)] gap-2">
            <span className="text-[var(--phb-orange-ink)]">{CHECK_LABEL[f.check]}</span>
            <span>{f.message}</span>
          </li>
        ))}
      </ul>
    ),
    findings.length > 0,
  );
}
