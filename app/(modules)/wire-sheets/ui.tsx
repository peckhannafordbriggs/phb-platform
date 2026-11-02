"use client";

import { Loader2, Plus } from "lucide-react";
import Link, { useLinkStatus } from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { WsProject } from "@/lib/modules/wire-sheets/types";

/**
 * Every client piece of the Tridium Niagara screens, in one file: the API
 * call, the small surfaces, the tab bar and the two project forms. Server
 * pieces are in ./shell.tsx.
 *
 * Colour rule: this module's identity is the chrome purple, so purple never
 * carries state here. State is teal, orange or maroon, always with words.
 */

export const BASE = "/wire-sheets";

// ---------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------

type CallResult<T> = { ok: true; data: T } | { ok: false; message: string };

/** A write to the module API. Returns the server's own sentence on a refusal, never throws. */
async function call<T = unknown>(method: "POST" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<CallResult<T>> {
  try {
    const res = await fetch(`/api/modules/wire-sheets${path}`, {
      method,
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (await res.json().catch(() => null)) as { data: T } | { error: { message: string } } | null;
    if (res.ok && json && "data" in json) return { ok: true, data: json.data };
    if (json && "error" in json) return { ok: false, message: json.error.message };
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
