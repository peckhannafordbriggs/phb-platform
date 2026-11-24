"use client";

import { Loader2, Plus, Upload } from "lucide-react";
import Link, { useLinkStatus } from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { WIRE_SHEETS_PATH as BASE } from "@/lib/modules/wire-sheets/constants";
import type { WsAnalysis, WsDocumentSummary, WsProject } from "@/lib/modules/wire-sheets/types";
import type { DocumentKind } from "@/lib/modules/wire-sheets/vocab";

/**
 * Every client piece of the Tridium Niagara screens, in one file: the API
 * calls, the small surfaces, the tab bar, the project forms, upload and
 * remove. Server
 * pieces are in ./shell.tsx.
 *
 * Export components only. Any other value exported from a "use client" file
 * reaches a server component as a stub function, not the value
 * (tests/ws-views.test.tsx holds this file to it).
 *
 * Colour rule: this module's identity is the chrome purple, so purple never
 * carries state here. State is teal, orange or maroon, always with words.
 */

// ---------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------

type CallResult<T> = { ok: true; data: T } | { ok: false; message: string };

/**
 * A write to the module API: JSON, or a FormData upload. Returns the server's
 * own sentence on a refusal, never throws.
 */
async function call<T = unknown>(method: "POST" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<CallResult<T>> {
  const json = body !== undefined && !(body instanceof FormData);
  try {
    const res = await fetch(`/api/modules/wire-sheets${path}`, {
      method,
      headers: json ? { "content-type": "application/json" } : undefined,
      body: body === undefined ? undefined : json ? JSON.stringify(body) : (body as FormData),
    });
    const out = (await res.json().catch(() => null)) as { data: T } | { error: { message: string } } | null;
    if (res.ok && out && "data" in out) return { ok: true, data: out.data };
    if (out && "error" in out) return { ok: false, message: out.error.message };
    if (res.status === 413) return { ok: false, message: "The file is over the 25 MB limit." };
    return { ok: false, message: "Something went wrong. Try again." };
  } catch {
    return { ok: false, message: "Could not reach the platform. Check your connection and try again." };
  }
}

// ---------------------------------------------------------------------------
// Surfaces and controls (the Freeze Protection kit's shapes)
// ---------------------------------------------------------------------------

export function Card({ className = "", padding = "p-5", children }: { className?: string; padding?: string; children: React.ReactNode }) {
  return <div className={`card ${padding} ${className}`}>{children}</div>;
}

export function Label({ children }: { children: React.ReactNode }) {
  return <p className="eyebrow mb-3 text-[var(--muted)]">{children}</p>;
}

export function Empty({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 p-8 text-center text-[0.8125rem] text-[var(--muted)]">
      <span className="diamond opacity-30" aria-hidden="true" />
      {children}
    </div>
  );
}

function LinkPending() {
  const { pending } = useLinkStatus();
  return pending ? <Loader2 size={12} role="status" aria-label="Loading" className="shrink-0 animate-spin opacity-60" /> : null;
}

const BUTTON = {
  base: "inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-[var(--radius-control)] px-4 text-[0.8125rem] font-medium transition-opacity disabled:pointer-events-none disabled:opacity-50",
  primary: "bg-[var(--phb-red-btn)] text-white hover:opacity-90",
  secondary: "border border-[var(--border)] bg-white text-[var(--foreground)] hover:bg-[var(--neutral-50)]",
  quiet: "px-2 text-[var(--muted)] hover:text-[var(--foreground)]",
};

export function Button({
  children,
  variant = "secondary",
  onClick,
  href,
  type = "button",
  disabled = false,
  className = "",
}: {
  children: React.ReactNode;
  variant?: "primary" | "secondary" | "quiet";
  onClick?: () => void;
  href?: string;
  type?: "button" | "submit";
  disabled?: boolean;
  className?: string;
}) {
  const classes = `${BUTTON.base} ${BUTTON[variant]} ${className}`;
  if (href && !disabled) {
    return (
      <Link href={href} className={classes}>
        {children}
        <LinkPending />
      </Link>
    );
  }
  return (
    <button type={type} onClick={onClick} disabled={disabled} className={classes}>
      {children}
    </button>
  );
}

export type Tone = "ok" | "warn" | "bad" | "neutral";
const PILL: Record<Tone, string> = {
  ok: "bg-[color-mix(in_srgb,var(--phb-teal)_22%,transparent)] text-[var(--phb-teal-ink)]",
  warn: "bg-[color-mix(in_srgb,var(--phb-orange)_20%,transparent)] text-[var(--phb-orange-ink)]",
  bad: "bg-[color-mix(in_srgb,var(--phb-maroon)_12%,transparent)] text-[var(--phb-maroon)]",
  neutral: "bg-[var(--neutral-100)] text-[var(--muted)]",
};

/** A state, always in words. */
export function Pill({ tone, children }: { tone: Tone; children: React.ReactNode }) {
  return <span className={"inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[0.6875rem] font-medium " + PILL[tone]}>{children}</span>;
}

const INPUT =
  "h-9 w-full rounded-[var(--radius-control)] border border-[var(--border)] bg-white px-3 text-[0.8125rem] text-[var(--foreground)] focus:border-[var(--module-accent)] focus:outline-none";

const Problem = ({ text }: { text: string | null }) =>
  text === null ? null : <span className="text-[0.75rem] text-[var(--phb-maroon)]">{text}</span>;

// ---------------------------------------------------------------------------
// Tabs
// ---------------------------------------------------------------------------

/** Underlined tab bar, the BAS, CIP and FP pattern. Active tab = bottom border in the module accent. */
export function Tabs({ tabs, actions }: { tabs: Array<{ href: string; label: string }>; actions?: React.ReactNode }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Project sections" className="mt-3 flex flex-wrap items-center justify-between gap-3">
      <ul className="-mb-px flex gap-1 border-b border-[var(--border)]">
        {tabs.map((t) => {
          const active = pathname === t.href;
          return (
            <li key={t.label}>
              <Link
                href={t.href}
                aria-current={active ? "page" : undefined}
                className={
                  "inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-[0.8125rem] transition-colors " +
                  (active ? "font-medium text-[var(--foreground)]" : "border-transparent text-[var(--muted)] hover:text-[var(--foreground)]")
                }
                style={active ? { borderColor: "var(--module-accent)" } : undefined}
              >
                {t.label}
                <LinkPending />
              </Link>
            </li>
          );
        })}
      </ul>
      {actions}
    </nav>
  );
}

// ---------------------------------------------------------------------------
// Project forms
// ---------------------------------------------------------------------------

const orNull = (s: string) => (s.trim() === "" ? null : s);

/** A button that opens into a one-line form. A new project opens on its Documents tab. */
export function NewProject() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [job, setJob] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  if (!open) {
    return (
      <div className="flex justify-end">
        <Button variant="primary" onClick={() => setOpen(true)}>
          <Plus size={14} aria-hidden="true" /> New project
        </Button>
      </div>
    );
  }
  return (
    <Card>
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          startTransition(async () => {
            const r = await call<WsProject>("POST", "/projects", { name, jobNumber: orNull(job) });
            if (!r.ok) return setError(r.message);
            router.push(`${BASE}/${r.data.id}/documents`);
          });
        }}
      >
        <label className="flex min-w-[16rem] flex-1 flex-col gap-1 text-[0.75rem] text-[var(--muted)]">
          Project name
          <input autoFocus required value={name} onChange={(e) => setName(e.target.value)} className={INPUT} />
        </label>
        <label className="flex w-40 flex-col gap-1 text-[0.75rem] text-[var(--muted)]">
          Job number (optional)
          <input value={job} onChange={(e) => setJob(e.target.value)} className={INPUT + " font-mono"} />
        </label>
        <Button onClick={() => setOpen(false)}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={pending}>
          Create
        </Button>
        <Problem text={error} />
      </form>
    </Card>
  );
}

/** Rename and delete, on the tab row. Delete asks once more in place, not in a browser dialog. */
export function ProjectActions({ project }: { project: WsProject }) {
  const router = useRouter();
  const [mode, setMode] = useState<"idle" | "rename" | "delete">("idle");
  const [name, setName] = useState(project.name);
  const [job, setJob] = useState(project.jobNumber ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const run = (method: "PATCH" | "DELETE", body: unknown, done: () => void) => {
    setError(null);
    startTransition(async () => {
      const r = await call(method, `/projects/${project.id}`, body);
      if (!r.ok) return setError(r.message);
      done();
    });
  };

  if (mode === "rename") {
    return (
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          run("PATCH", { name, jobNumber: orNull(job) }, () => {
            setMode("idle");
            router.refresh();
          });
        }}
      >
        <input aria-label="Project name" required value={name} onChange={(e) => setName(e.target.value)} className={INPUT + " w-56"} />
        <input aria-label="Job number" value={job} onChange={(e) => setJob(e.target.value)} placeholder="Job" className={INPUT + " w-28 font-mono"} />
        <Button onClick={() => setMode("idle")}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={pending}>
          Save
        </Button>
        <Problem text={error} />
      </form>
    );
  }
  if (mode === "delete") {
    return (
      <div className="flex items-center gap-2 text-[0.8125rem]">
        Delete this project and all its documents?
        <Button onClick={() => setMode("idle")}>Keep</Button>
        <Button variant="primary" disabled={pending} onClick={() => run("DELETE", undefined, () => router.push(BASE))}>
          Delete
        </Button>
        <Problem text={error} />
      </div>
    );
  }
  return (
    <div className="flex items-center gap-1">
      <Button variant="quiet" onClick={() => setMode("rename")}>
        Rename
      </Button>
      <Button variant="quiet" onClick={() => setMode("delete")}>
        Delete
      </Button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Documents
// ---------------------------------------------------------------------------

const KINDS: Array<{ value: DocumentKind; label: string; hint: string }> = [
  { value: "wire_sheet", label: "Wire sheets", hint: "Workbench wire sheet exports (PDF) or screenshots (PNG)" },
  { value: "soo", label: "Sequence of operations", hint: "Mechanical sheets or the full drawing set (PDF)" },
];

/**
 * Pick the kind, optionally a revision, then drop or choose files. Several
 * files go up one after another, one request each, and each reports for itself.
 */
export function UploadPanel({ projectId }: { projectId: string }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<DocumentKind>("wire_sheet");
  const [revision, setRevision] = useState("");
  const [over, setOver] = useState(false);
  const [results, setResults] = useState<Array<{ name: string; ok: boolean; message: string }>>([]);
  const [pending, startTransition] = useTransition();

  function send(files: File[]) {
    if (files.length === 0) return;
    setResults([]);
    startTransition(async () => {
      for (const file of files) {
        const form = new FormData();
        form.set("file", file);
        form.set("kind", kind);
        if (revision.trim() !== "") form.set("revision", revision.trim());
        const r = await call<WsDocumentSummary>("POST", `/projects/${projectId}/documents`, form);
        const message = !r.ok ? r.message : r.data.parseStatus === "failed" ? "stored, but could not be read" : "uploaded";
        setResults((prev) => [...prev, { name: file.name, ok: r.ok, message }]);
      }
      if (input.current) input.current.value = "";
      router.refresh();
    });
  }

  return (
    <Card>
      <Label>Upload</Label>
      <div className="flex flex-wrap items-end gap-3">
        <div role="radiogroup" aria-label="Document kind" className="flex rounded-[var(--radius-control)] border border-[var(--border)] bg-white p-0.5">
          {KINDS.map((k) => (
            <button
              key={k.value}
              type="button"
              role="radio"
              aria-checked={kind === k.value}
              title={k.hint}
              onClick={() => setKind(k.value)}
              className={
                "h-8 rounded-[calc(var(--radius-control)-2px)] px-3 text-[0.8125rem] " +
                (kind === k.value ? "bg-[var(--neutral-100)] font-medium text-[var(--foreground)]" : "text-[var(--muted)] hover:text-[var(--foreground)]")
              }
            >
              {k.label}
            </button>
          ))}
        </div>
        <label className="flex w-44 flex-col gap-1 text-[0.75rem] text-[var(--muted)]">
          Revision (optional)
          <input value={revision} onChange={(e) => setRevision(e.target.value)} placeholder="9.2.25" className={INPUT + " font-mono"} />
        </label>
      </div>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          send([...e.dataTransfer.files]);
        }}
        className={
          "mt-3 flex flex-col items-center gap-2 rounded-[var(--radius-control)] border border-dashed px-4 py-6 text-center text-[0.8125rem] text-[var(--muted)] transition-colors " +
          (over ? "border-[var(--module-accent)] bg-[var(--neutral-50)]" : "border-[var(--border)]")
        }
      >
        <Upload size={18} aria-hidden="true" />
        <span>
          Drop {kind === "soo" ? "SOO" : "wire sheet"} files here, or{" "}
          <button type="button" className="font-medium text-[var(--foreground)] underline" onClick={() => input.current?.click()} disabled={pending}>
            choose files
          </button>
          . PDF or PNG, up to 25 MB each.
        </span>
        <input ref={input} type="file" multiple accept="application/pdf,image/png,.pdf,.png" className="sr-only" onChange={(e) => send([...(e.target.files ?? [])])} />
        {pending && <span>Uploading and reading…</span>}
      </div>

      {results.length > 0 && (
        <ul className="mt-3 flex flex-col gap-1 text-[0.8125rem]">
          {results.map((r, i) => (
            <li key={`${r.name}-${i}`} className={r.ok ? "" : "text-[var(--phb-maroon)]"}>
              <span className="font-medium">{r.name}</span>: {r.message}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/**
 * A document row's actions: "Read again" when a newer reader exists, and
 * "Remove", which asks once more in place. History records both.
 */
export function DocumentActions({ projectId, documentId, canReadAgain }: { projectId: string; documentId: string; canReadAgain: boolean }) {
  const router = useRouter();
  const [armed, setArmed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const cls = "px-2 text-[0.75rem] text-[var(--muted)] hover:text-[var(--foreground)] disabled:opacity-50";
  const run = (method: "POST" | "DELETE") =>
    startTransition(async () => {
      setError(null);
      const r = await call(method, `/projects/${projectId}/documents/${documentId}`);
      if (!r.ok) return setError(r.message);
      setArmed(false);
      router.refresh();
    });

  return (
    <span className="flex items-center">
      {armed ? (
        <>
          <button type="button" className={cls} onClick={() => setArmed(false)}>
            Keep
          </button>
          <button type="button" disabled={pending} className={cls + " font-medium !text-[var(--phb-maroon)]"} onClick={() => run("DELETE")}>
            Confirm remove
          </button>
        </>
      ) : (
        <>
          {canReadAgain && (
            <button type="button" disabled={pending} className={cls} onClick={() => run("POST")}>
              {pending ? "Reading…" : "Read again"}
            </button>
          )}
          <a href={`/api/modules/wire-sheets/projects/${projectId}/documents/${documentId}/file`} className={cls}>
            Download
          </a>
          <button type="button" className={cls} onClick={() => setArmed(true)}>
            Remove
          </button>
        </>
      )}
      <Problem text={error} />
    </span>
  );
}

// ---------------------------------------------------------------------------
// Analyze
// ---------------------------------------------------------------------------

type Option = { id: string; label: string };

/** "EF-2" from "/Control Logic/EF-2": a sheet's folder is usually named for its equipment. */
const folderName = (path: string | null) => path?.split("/").filter(Boolean).at(-1) ?? null;

/**
 * The scope bar: equipment as the SOO names it, the SOO, and the wire sheets
 * that implement it. Typing an equipment name ticks the sheets whose folder
 * carries that name, until a sheet is ticked by hand.
 */
export function AnalyzeForm({ projectId, soos, sheets }: { projectId: string; soos: Option[]; sheets: Array<Option & { folder: string | null }> }) {
  const router = useRouter();
  const [equipment, setEquipment] = useState("");
  const [soo, setSoo] = useState(soos[0]?.id ?? "");
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [phase, setPhase] = useState<"reading" | "comparing" | null>(null);
  const [pending, startTransition] = useTransition();

  const matching = new Set(sheets.filter((s) => equipment.trim() !== "" && folderName(s.folder)?.toLowerCase() === equipment.trim().toLowerCase()).map((s) => s.id));
  const chosen = picked ?? matching;
  const suggestions = [...new Set(sheets.map((s) => folderName(s.folder)).filter((f): f is string => f !== null))];

  const toggle = (id: string) => {
    const next = new Set(chosen);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setPicked(next);
  };

  return (
    <Card>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          startTransition(async () => {
            // Two requests, one model call each, so neither runs into a request time limit.
            setPhase("reading");
            const r = await call<WsAnalysis>("POST", `/projects/${projectId}/analyses`, { equipment, sooDocumentId: soo, wireSheetDocumentIds: [...chosen] });
            if (r.ok && r.data.status === "extracted" && chosen.size > 0) {
              setPhase("comparing");
              const c = await call<WsAnalysis>("POST", `/projects/${projectId}/analyses/${r.data.id}`);
              if (!c.ok) setError(c.message);
            }
            setPhase(null);
            if (!r.ok) return setError(r.message);
            router.push(`${BASE}/${projectId}?analysis=${r.data.id}`, { scroll: false });
            router.refresh();
          });
        }}
      >
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex w-48 flex-col gap-1 text-[0.75rem] text-[var(--muted)]">
            Equipment
            <input required list="ws-equipment" value={equipment} onChange={(e) => setEquipment(e.target.value)} placeholder="EF-2" className={INPUT + " font-mono"} />
            <datalist id="ws-equipment">
              {suggestions.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          </label>
          <label className="flex min-w-[14rem] flex-1 flex-col gap-1 text-[0.75rem] text-[var(--muted)]">
            Sequence of operations
            <select value={soo} onChange={(e) => setSoo(e.target.value)} className={INPUT}>
              {soos.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          <Button type="submit" variant="primary" disabled={pending}>
            {pending ? "Analyzing…" : "Analyze"}
          </Button>
        </div>
        <fieldset className="flex flex-wrap gap-x-4 gap-y-1 text-[0.8125rem]">
          <legend className="mb-1 text-[0.75rem] text-[var(--muted)]">Wire sheets</legend>
          {sheets.map((s) => (
            <label key={s.id} className="flex items-center gap-1.5">
              <input type="checkbox" checked={chosen.has(s.id)} onChange={() => toggle(s.id)} />
              {s.label}
            </label>
          ))}
        </fieldset>
        {phase !== null && (
          <p className="text-[0.75rem] text-[var(--muted)]">
            {phase === "reading" ? `Step 1 of 2: reading the SOO for ${equipment.trim() || "the equipment"}.` : "Step 2 of 2: comparing each requirement with the wire sheets."} Each step takes up to a minute.
          </p>
        )}
        <Problem text={error} />
      </form>
    </Card>
  );
}

/** Compare a run's requirements with its wire sheets: for a run that stopped after reading the SOO, or again. */
export function CompareButton({ projectId, analysisId, again }: { projectId: string; analysisId: string; again: boolean }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  return (
    <span className="inline-flex items-center gap-2">
      <Button
        variant={again ? "secondary" : "primary"}
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            setError(null);
            const r = await call("POST", `/projects/${projectId}/analyses/${analysisId}`);
            if (!r.ok) return setError(r.message);
            router.refresh();
          })
        }
      >
        {pending ? "Comparing… up to a minute" : again ? "Compare again" : "Compare with wire sheets"}
      </Button>
      <Problem text={error} />
    </span>
  );
}
