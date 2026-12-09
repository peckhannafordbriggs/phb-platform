"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  RECYCLE_DAYS,
  REPORT_DELETE_IN_FLIGHT_TITLE,
  RUN_RETENTION_OPTIONS,
  isRunRetentionMonths,
  reportDeleteHeading,
  reportDeleteSentence,
  type RunRetentionMonths,
} from "@/lib/modules/bas/reports/deletion-words";
import { LIBRARY_SECTIONS } from "@/lib/modules/bas/reports/library";
import { REPORT_PRESETS, type PresetKey } from "@/lib/modules/bas/reports/presets";
import {
  ANALYSIS_WINDOWS,
  WINDOW_LABELS,
  computeNextRun,
  describeCadence,
  scheduleProblem,
  todayIn,
  type AnalysisWindow,
} from "@/lib/modules/bas/reports/schedule";
import {
  REPORT_STATE_LABELS,
  type LibraryQuestionView,
  type OwnerOption,
  type PersonalQuestionView,
  type ReportDetail,
  type ReportOptions,
  type ReportQuestionView,
} from "@/lib/modules/bas/reports/types";
import type { CreateReportInput, UpdateReportInput } from "@/lib/validation/bas-reports";
import { BasShell } from "./bas-shell";
import { ApiError } from "./health-client";
import {
  EXTERNAL_CHIP,
  OWNER_ROW_LABEL,
  activateSavedReport,
  addInline,
  addRecipient,
  answeredBy,
  changeReportState,
  clearTab,
  countSelection,
  createReport,
  deleteReport,
  describeNextRun,
  describeSelection,
  emptySelection,
  fetchLibrary,
  fetchPersonal,
  fetchReport,
  fetchReportOptions,
  fieldForSaveError,
  formFromSchedule,
  offersActivation,
  orderedSelection,
  presetQuestionIds,
  questionMeta,
  removeInline,
  removeRecipient,
  reportStateTone,
  scheduleFromForm,
  selectTab,
  selectionBody,
  selectionFromDetail,
  setInlineSave,
  toggleLibrary,
  togglePersonal,
  transferOwner,
  updateReport,
  type EditorField,
  type QuestionSelectionState,
  type ScheduleForm,
  type SelectedQuestion,
} from "./reports-client";
import { Button, Dropdown, INPUT, Segmented } from "@/components/ui";
import { ConfirmDialog } from "./reports-confirm";
import { TONE_INK, TONE_STYLE } from "./tone";

/** The kit's input, with the gap under its label. Buttons are the kit's `Button` (2026-11-10). */
const FIELD = `${INPUT} mt-1`;

const WEEKDAYS: Array<{ n: number; label: string }> = [
  { n: 1, label: "Mon" },
  { n: 2, label: "Tue" },
  { n: 3, label: "Wed" },
  { n: 4, label: "Thu" },
  { n: 5, label: "Fri" },
  { n: 6, label: "Sat" },
  { n: 7, label: "Sun" },
];

export interface EditorViewer {
  email: string;
  name: string;
}

interface DetailsForm {
  name: string;
  description: string;
  siteId: string;
  stationIds: string[];
  analysisWindow: AnalysisWindow;
  schedule: ScheduleForm;
  timeOfDay: string;
  /** "Keep generated runs for" (2026-11-20), as the segmented control holds it. */
  runRetention: RetentionChoice;
}

type RetentionChoice = (typeof RUN_RETENTION_OPTIONS)[number]["value"];

const retentionChoiceOf = (months: RunRetentionMonths | null): RetentionChoice => (months === null ? "never" : `${months}`);

function retentionMonthsOf(choice: RetentionChoice): RunRetentionMonths | null {
  const n = Number(choice);
  return isRunRetentionMonths(n) ? n : null;
}

/** The sentence under the retention control: what the choice will do, in numbers. */
export function describeRetentionChoice(choice: RetentionChoice): string {
  const months = retentionMonthsOf(choice);
  return months === null
    ? "Every run is kept until someone deletes it."
    : `Runs older than ${months} months move to Recently deleted, where they can be restored for ${RECYCLE_DAYS} days before they are removed for good.`;
}

/**
 * The editor: one page with sections, saved as a draft until activated.
 *
 * Two modes, one component. With no `reportId` the page holds the details,
 * the questions, the window and the schedule, and the first save CREATES the
 * draft with its questions and moves to its page; recipients need a report
 * to belong to, so that section fills in once it exists. With a `reportId`
 * every section is live: details and questions save together with one
 * button, recipients save as they are changed, and the last section
 * activates, pauses, resumes or deletes.
 *
 * THE QUESTIONS ARE A CHECKLIST BEHIND THREE TABS (2026-11-12). Standard
 * weekly, Daily critical-site and Custom in the segmented control, one
 * selection behind all three: a preset's tab lists its questions with boxes,
 * grouped by section, with Select all and Clear for that tab; Custom lists
 * My questions with boxes and the box to type one. Switching tabs changes
 * nothing, and nothing is locked or waits for a save. The selection lives in
 * the form until Save writes it whole; the server stores it in library
 * order, then mine, then typed, and keeps the preset's name as a label only
 * while the shared part still matches.
 *
 * No Limits section: the module's safety ceiling, on the Usage page, applies
 * to every run (2026-11-12).
 *
 * The schedule is previewed with the SAME function the server stores it
 * with (`computeNextRun`), in the building's zone and in UTC, so what the
 * form promises and what the row holds cannot differ.
 *
 * AFTER A SAVE, ACTIVATE FROM THE TOP (2026-12-07). A successful save of a
 * report that is a draft or paused puts two buttons in the header's actions
 * slot - *Activate*, and the red *Activate and run now* - and scrolls back
 * up to them. Activate makes the schedule active and says when it next
 * runs; Activate and run now does that, starts one run through the Run now
 * menu's own request, and goes to the Reports tab where the run is. Leaving
 * without pressing either changes nothing: saved, and not active. Saving an
 * active report shows neither. That is why the editor draws the module
 * shell itself: the header's buttons are this component's state. The page
 * still guards and still decides the shell's two props.
 *
 * The old controls in the last section stay: they activate, resume, pause
 * and delete a report without a save in this visit, which the header's two
 * buttons do not do.
 *
 * A REFUSED SAVE TAKES THE PERSON TO WHAT WAS WRONG, because a successful
 * one now takes them to the top. The message is shown at the field or
 * section it is about and that is scrolled to and focused; a refusal that
 * names nothing is shown, as before, at the top.
 */
export function ReportEditor({
  reportId,
  viewer,
  shell,
  justSaved = false,
}: {
  reportId: string | null;
  viewer: EditorViewer;
  /** The module shell's two props, decided on the server by the page that renders this. */
  shell: { blurb: string; canAdminister: boolean };
  /** The page was opened by the save that created this report (`?saved=1`). */
  justSaved?: boolean;
}) {
  const router = useRouter();
  const [options, setOptions] = useState<ReportOptions | null>(null);
  const [library, setLibrary] = useState<LibraryQuestionView[] | null>(null);
  const [personal, setPersonal] = useState<PersonalQuestionView[] | null>(null);
  const [report, setReport] = useState<ReportDetail | null>(null);
  const [form, setForm] = useState<DetailsForm | null>(null);
  const [selection, setSelection] = useState<QuestionSelectionState>(emptySelection());
  const [error, setError] = useState<ApiError | null>(null);
  /** The field or section a refused save is about; null shows the message at the top. */
  const [errorField, setErrorField] = useState<EditorField | null>(null);
  /** Set by a refused save or activation: go to that field. A new object each time, so the same field twice still moves. */
  const [located, setLocated] = useState<{ field: EditorField | null } | null>(null);
  const [notice, setNotice] = useState<string | null>(justSaved ? "Draft saved." : null);
  /** A save succeeded while this page was open - what the header's two buttons wait for. */
  const [savedThisVisit, setSavedThisVisit] = useState(justSaved);
  const [busy, setBusy] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);

  // `?saved=1` has been read; a reload should not offer the buttons again.
  useEffect(() => {
    if (justSaved) window.history.replaceState(null, "", window.location.pathname);
  }, [justSaved]);

  // Take the person to what a refused save was about.
  useEffect(() => {
    if (located === null) return;
    if (located.field === "name") {
      nameRef.current?.scrollIntoView({ block: "center" });
      nameRef.current?.focus({ preventScroll: true });
      return;
    }
    const target = document.getElementById(located.field === null ? TOP_ERROR_ID : sectionDomId(located.field));
    target?.scrollIntoView({ block: "start" });
    target?.focus({ preventScroll: true });
  }, [located]);

  const loadReport = useCallback(async (signal?: AbortSignal) => {
    if (reportId === null) return null;
    const detail = await fetchReport(reportId, signal);
    setReport(detail);
    setSelection(selectionFromDetail(detail));
    return detail;
  }, [reportId]);

  const reloadPersonal = useCallback(async () => {
    setPersonal(await fetchPersonal());
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      try {
        const [opts, lib, mine, detail] = await Promise.all([
          fetchReportOptions(controller.signal),
          fetchLibrary(controller.signal),
          fetchPersonal(controller.signal),
          loadReport(controller.signal),
        ]);
        setOptions(opts);
        setLibrary(lib);
        setPersonal(mine);
        const firstSite = opts.sites[0];
        const timezone = detail?.site.timezone ?? firstSite?.timezone ?? "UTC";
        setForm(
          detail === null
            ? {
                name: "",
                description: "",
                siteId: firstSite?.siteId ?? "",
                stationIds: [],
                analysisWindow: "7d",
                schedule: formFromSchedule(null, todayIn(timezone)),
                timeOfDay: "06:00",
                runRetention: "never",
              }
            : {
                name: detail.name,
                description: detail.description ?? "",
                siteId: detail.site.siteId,
                stationIds: detail.stationIds,
                analysisWindow: detail.analysisWindow,
                schedule: formFromSchedule(detail.schedule, todayIn(timezone)),
                timeOfDay: detail.timeOfDay,
                runRetention: retentionChoiceOf(detail.runRetentionMonths),
              },
        );
        setError(null);
      } catch (cause) {
        if (cause instanceof DOMException && cause.name === "AbortError") return;
        setError(cause instanceof ApiError ? cause : new ApiError("unexpected", "Something went wrong."));
      }
    })();
    return () => controller.abort();
  }, [loadReport]);

  /** A refusal: shown at the field it is about when `locate`, and the person taken there. */
  const refuse = useCallback((cause: unknown, locate: boolean) => {
    const apiError = cause instanceof ApiError ? cause : new ApiError("unexpected", "Something went wrong.");
    setError(apiError);
    if (!locate) return;
    const field = fieldForSaveError(apiError.code, apiError.message);
    setErrorField(field);
    setLocated({ field });
  }, []);

  /**
   * Run a write, then reload the report. Errors shown as the server wrote
   * them. `locate` is for a save: the refusal goes to the field it is about.
   */
  const run = useCallback(
    async (action: () => Promise<unknown>, done?: string, locate = false): Promise<boolean> => {
      setBusy(true);
      setError(null);
      setErrorField(null);
      setNotice(null);
      try {
        await action();
        await loadReport();
        if (done !== undefined) setNotice(done);
        return true;
      } catch (cause) {
        refuse(cause, locate);
        return false;
      } finally {
        setBusy(false);
      }
    },
    [loadReport, refuse],
  );

  const site = useMemo(
    () => options?.sites.find((s) => s.siteId === form?.siteId) ?? null,
    [options, form?.siteId],
  );
  const timezone = site?.timezone ?? report?.site.timezone ?? "UTC";

  const spec = form === null ? null : scheduleFromForm(form.schedule);
  const scheduleIssue = spec === null ? "Complete the schedule." : scheduleProblem(spec);
  const preview = useMemo(() => {
    if (spec === null || scheduleIssue !== null || form === null) return null;
    try {
      return computeNextRun(spec, form.timeOfDay, timezone, new Date());
    } catch {
      return null;
    }
  }, [spec, scheduleIssue, form, timezone]);

  const inShell = (children: React.ReactNode, actions?: React.ReactNode) => (
    <BasShell blurb={shell.blurb} canAdminister={shell.canAdminister} actions={actions}>
      {children}
    </BasShell>
  );

  if (form === null || options === null || library === null) {
    return inShell(<p className="p-6 text-sm text-[var(--muted)]">{error?.message ?? "Loading…"}</p>);
  }

  const set = (patch: Partial<DetailsForm>) => setForm((f) => (f === null ? f : { ...f, ...patch }));

  const detailsBody = (): CreateReportInput | null => {
    if (spec === null) return null;
    return {
      name: form.name,
      description: form.description.length === 0 ? null : form.description,
      siteId: form.siteId,
      stationIds: form.stationIds,
      presetKey: selection.presetClicked,
      analysisWindow: form.analysisWindow,
      schedule: spec,
      timeOfDay: form.timeOfDay,
      questions: selectionBody(selection, library),
      runRetentionMonths: retentionMonthsOf(form.runRetention),
    };
  };

  /** A save the form can refuse without asking the server: say it at the field, and go there. */
  const refuseAt = (field: EditorField, message: string) => {
    setNotice(null);
    setError(new ApiError("validation_failed", message));
    setErrorField(field);
    setLocated({ field });
  };

  const saveDetails = async () => {
    if (form.name.trim().length === 0) return refuseAt("name", "Enter a name for the report.");
    const body = detailsBody();
    if (body === null || scheduleIssue !== null) return refuseAt("schedule", scheduleIssue ?? "Complete the schedule.");
    const savesForReuse = selection.inline.some((d) => d.save);
    if (reportId === null) {
      // The report's own page opens saying so (`?saved=1`), which is where
      // the header's two buttons are offered.
      await run(
        async () => {
          const created = await createReport(body);
          router.push(`/bas/reports/${encodeURIComponent(created.reportId)}?saved=1`);
        },
        "Draft saved.",
        true,
      );
    } else {
      const patch: UpdateReportInput = { ...body };
      const ok = await run(() => updateReport(reportId, patch), "Saved.", true);
      if (!ok) return;
      setSavedThisVisit(true);
      // Back to the top, where the notice is and, for a report that is not
      // active, the two buttons.
      window.scrollTo({ top: 0 });
      if (savesForReuse) await reloadPersonal();
    }
  };

  /** The header's two buttons. Activation, then - when asked - one run through Run now's own request. */
  const activate = async (andRun: boolean) => {
    if (report === null) return;
    setBusy(true);
    setError(null);
    setErrorField(null);
    setNotice(null);
    try {
      const result = await activateSavedReport(report.reportId, andRun);
      if (result.run !== null && result.run.started) {
        // To the Reports tab, where the run is.
        router.push("/bas/reports");
        return;
      }
      await loadReport();
      setNotice(`Activated. Next run: ${describeNextRun(result.nextRunAt, report.site.timezone)}.`);
      if (result.run !== null) {
        // Active, and the run was refused: both are true and both are said.
        setError(new ApiError(result.run.code ?? "unexpected", `The run did not start. ${result.run.reason ?? "It could not be started."}`));
      }
      window.scrollTo({ top: 0 });
    } catch (cause) {
      refuse(cause, true);
    } finally {
      setBusy(false);
    }
  };

  const ownerEmail = report?.ownerEmail ?? viewer.email;
  const ownerName = report?.ownerName ?? viewer.name;
  // My questions go on my own reports: a new report is mine, an existing one
  // is the owner's. A module admin editing somebody else's report keeps the
  // owner's questions and types any of their own in.
  const canUsePersonal = report === null || report.isOwner;
  // Delete is refused while a run is in flight (2026-11-20); the button says so before the server does.
  const reportRunInFlight = report?.lastRun?.status === "queued" || report?.lastRun?.status === "running";

  const at = (field: EditorField) => (error !== null && errorField === field ? error.message : undefined);

  return inShell(
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <Link href="/bas/reports/scheduled" className="text-sm text-[var(--muted)] hover:underline">
          ← Scheduled reports
        </Link>
        {report !== null && <StateChip state={report.state} />}
      </div>

      {error !== null && errorField === null && (
        <p id={TOP_ERROR_ID} tabIndex={-1} className="scroll-mt-6 rounded-[var(--radius-row)] border p-4 text-sm" style={TONE_STYLE.bad} role="alert">
          {error.message}
        </p>
      )}
      {notice !== null && (
        <p className="rounded-[var(--radius-row)] border p-3 text-sm" style={TONE_STYLE.ok} role="status">
          {notice}
        </p>
      )}

      {/* 1. Details */}
      <Section title="Details" n={1} id={sectionDomId("building")} error={at("building")}>
        <Field label="Name" error={at("name")}>
          <input
            ref={nameRef}
            className={FIELD}
            value={form.name}
            maxLength={120}
            onChange={(e) => set({ name: e.target.value })}
            required
            aria-invalid={at("name") !== undefined ? true : undefined}
          />
        </Field>
        <Field label="Description" hint="Optional.">
          <textarea className={FIELD + " h-auto py-2"} rows={2} maxLength={2000} value={form.description} onChange={(e) => set({ description: e.target.value })} />
        </Field>
        <Field label="Building">
          <Dropdown
            label="Building"
            value={form.siteId}
            onChange={(siteId) => set({ siteId, stationIds: [] })}
            placeholder="No buildings are registered"
            options={options.sites.map((s) => ({
              value: s.siteId,
              label: `${s.projectName} → ${s.name} (${s.timezone})`,
            }))}
            className="mt-1"
          />
        </Field>
        {site !== null && site.stations.length > 1 && (
          <Field
            label="Stations"
            hint="None ticked means every station on the building, including those collected through another station."
          >
            {/*
              A tree (2026-11-20): a via-parent station under the station whose
              import carries it. Ticking a parent does not tick its children -
              each is a station of its own, with points of its own.
            */}
            <ul className="mt-1 space-y-1 text-sm" data-testid="bas-report-station-picker">
              {site.stations.map((st) => {
                const checked = form.stationIds.includes(st.stationId);
                return (
                  <li key={st.stationId} style={{ paddingLeft: `${st.depth * 1.25}rem` }}>
                    <label className="flex items-center gap-1.5">
                      {st.depth > 0 && (
                        <span aria-hidden="true" className="text-[var(--muted)]">↳</span>
                      )}
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          set({
                            stationIds: e.target.checked
                              ? [...form.stationIds, st.stationId]
                              : form.stationIds.filter((id) => id !== st.stationId),
                          })
                        }
                      />
                      {st.name}
                      {st.viaParent && (
                        <span className="text-xs text-[var(--muted)]">
                          {st.parentName !== null ? `through ${st.parentName}` : "via parent"}
                        </span>
                      )}
                    </label>
                  </li>
                );
              })}
            </ul>
          </Field>
        )}
      </Section>

      {/* 2. Questions */}
      <Section title="Questions" n={2} id={sectionDomId("questions")} error={at("questions")}>
        <QuestionsChecklist
          library={library}
          personal={personal ?? []}
          selection={selection}
          onChange={setSelection}
          canUsePersonal={canUsePersonal}
          ownerQuestionsOnReport={report?.questions.filter((q) => q.kind === "personal") ?? []}
          disabled={busy}
        />
      </Section>

      {/* 3. Analysis window */}
      <Section title="Analysis window" n={3}>
        <Segmented
          tone="light"
          label="Analysis window"
          options={ANALYSIS_WINDOWS.map((w) => ({ value: w, label: WINDOW_LABELS[w] }))}
          value={form.analysisWindow}
          onChange={(analysisWindow) => set({ analysisWindow })}
        />
      </Section>

      {/* 4. Schedule */}
      <Section title="Schedule" n={4} id={sectionDomId("schedule")} error={at("schedule")}>
        <ScheduleFields
          form={form.schedule}
          timeOfDay={form.timeOfDay}
          onChange={(schedule) => set({ schedule })}
          onTime={(timeOfDay) => set({ timeOfDay })}
        />
        <p className="mt-3 text-sm">
          {scheduleIssue !== null ? (
            <span style={{ color: TONE_INK.warn }}>{scheduleIssue}</span>
          ) : spec !== null ? (
            <>
              {describeCadence(spec, form.timeOfDay)}, {timezone} time.
              {preview !== null && (
                <>
                  {" "}
                  Next run would be <span className="font-medium">{describeNextRun(preview.toISOString(), timezone)}</span>.
                </>
              )}
            </>
          ) : null}
        </p>
        <div className="mt-4 border-t border-[var(--divider-soft)] pt-4" data-testid="bas-report-retention">
          <p className="mb-2 text-sm font-medium">Keep generated runs for</p>
          <Segmented
            tone="light"
            label="Keep generated runs for"
            options={RUN_RETENTION_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
            value={form.runRetention}
            onChange={(runRetention) => set({ runRetention })}
          />
          <p className="mt-2 text-xs text-[var(--muted)]">{describeRetentionChoice(form.runRetention)}</p>
        </div>
      </Section>

      {/* 5. Recipients */}
      <Section title="Recipients" n={5}>
        <OwnerRow name={ownerName} email={ownerEmail} />
        {report !== null && options.canAdminister && (
          <TransferOwner
            owners={options.owners.filter((o) => o.employeeId !== report.ownerEmployeeId)}
            busy={busy}
            onTransfer={(employeeId) => run(() => transferOwner(report.reportId, employeeId), "Owner transferred.")}
          />
        )}
        {report === null ? (
          <p className="mt-3 text-sm text-[var(--muted)]">Save the draft to add more recipients.</p>
        ) : (
          <RecipientsSection
            report={report}
            companyDomain={options.companyEmailDomain}
            busy={busy}
            onAdd={(email, confirmed) =>
              run(() => addRecipient(report.reportId, { email, confirmed }), `${email} added.`)
            }
            onRemove={(email) => run(() => removeRecipient(report.reportId, email))}
            lastError={error}
          />
        )}
      </Section>

      {/* 6. Review and activate */}
      <Section title="Review and activate" n={6}>
        <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1 text-sm">
          <dt className="text-[var(--muted)]">Report</dt>
          <dd>{form.name.length > 0 ? form.name : "(unnamed)"}</dd>
          <dt className="text-[var(--muted)]">Building</dt>
          <dd>{site?.name ?? "—"}{form.stationIds.length > 0 ? ` · ${form.stationIds.length} stations` : ""}</dd>
          <dt className="text-[var(--muted)]">Questions</dt>
          <dd>{describeSelection(selection, library)}</dd>
          <dt className="text-[var(--muted)]">Window</dt>
          <dd>{WINDOW_LABELS[form.analysisWindow]}</dd>
          <dt className="text-[var(--muted)]">Schedule</dt>
          <dd>{spec === null ? "—" : `${describeCadence(spec, form.timeOfDay)} (${timezone})`}</dd>
          <dt className="text-[var(--muted)]">Keeps runs</dt>
          <dd>{RUN_RETENTION_OPTIONS.find((o) => o.value === form.runRetention)?.label ?? "Never"}</dd>
          <dt className="text-[var(--muted)]">Recipients</dt>
          <dd>{ownerEmail}{report !== null && report.recipients.length > 0 ? ` + ${report.recipients.length}` : ""}</dd>
          <dt className="text-[var(--muted)]">State</dt>
          <dd>{report === null ? "Not saved" : REPORT_STATE_LABELS[report.state]}</dd>
        </dl>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button className="font-medium" disabled={busy || options.sites.length === 0} onClick={() => void saveDetails()}>
            {reportId === null ? "Save as draft" : "Save changes"}
          </Button>
          {report !== null && (report.state === "draft" || report.state === "paused") && (
            <Button
              disabled={busy}
              onClick={() => run(() => changeReportState(report.reportId, report.state === "paused" ? "resume" : "activate"), "Activated.")}
            >
              {report.state === "paused" ? "Resume" : "Activate"}
            </Button>
          )}
          {report !== null && report.state === "active" && (
            <Button  disabled={busy} onClick={() => run(() => changeReportState(report.reportId, "pause"), "Paused.")}>
              Pause
            </Button>
          )}
          {report !== null && (
            <Button
              disabled={busy || reportRunInFlight}
              title={reportRunInFlight ? REPORT_DELETE_IN_FLIGHT_TITLE : undefined}
              onClick={() => setConfirmingDelete(true)}
              testId="report-delete"
            >
              Delete report
            </Button>
          )}
        </div>
        {report !== null && report.state === "active" && (
          <p className="mt-3 text-sm text-[var(--muted)]">
            Next run: {describeNextRun(report.nextRunAt, report.site.timezone)}.
          </p>
        )}
      </Section>
      {report !== null && confirmingDelete && (
        <ConfirmDialog
          heading={reportDeleteHeading(report.name)}
          sentence={reportDeleteSentence(report.runCount)}
          confirmLabel="Delete report"
          busyLabel="Deleting…"
          busy={busy}
          testIdPrefix="report-delete"
          onCancel={() => setConfirmingDelete(false)}
          onConfirm={() =>
            void run(async () => {
              await deleteReport(report.reportId);
              router.push("/bas/reports/scheduled");
            }).then(() => setConfirmingDelete(false))
          }
        />
      )}
    </div>,
    // Undefined, never an empty fragment: the bar draws its actions slot only when there is something in it.
    offersActivation(report?.state ?? null, savedThisVisit) ? (
      <SavedReportActions busy={busy} onActivate={() => void activate(false)} onActivateAndRun={() => void activate(true)} />
    ) : undefined,
  );
}

// ---------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------

/** The message at the top of the page, for a refusal that is about no one field. */
const TOP_ERROR_ID = "bas-report-error";

/** The section a refused save scrolls to. Name has its own input; the building is in Details. */
function sectionDomId(field: Exclude<EditorField, "name">): string {
  return `bas-report-section-${field}`;
}

/**
 * The header's two buttons after a save of a report that is not active
 * (2026-12-07), in the bar's actions slot: the secondary first and the red
 * primary last, as every module's header has them. Pure in its props.
 */
export function SavedReportActions({
  busy = false,
  onActivate,
  onActivateAndRun,
}: {
  busy?: boolean;
  onActivate?: () => void;
  onActivateAndRun?: () => void;
}) {
  return (
    <>
      <Button disabled={busy} onClick={onActivate} testId="report-activate">
        Activate
      </Button>
      <Button variant="primary" disabled={busy} onClick={onActivateAndRun} testId="report-activate-run">
        Activate and run now
      </Button>
    </>
  );
}

function Section({
  title,
  n,
  id,
  error,
  children,
}: {
  title: string;
  n: number;
  /** Set on a section a refused save can be about, so the page can go to it. */
  id?: string;
  /** The refusal, when it is about this section. */
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <section id={id} tabIndex={id === undefined ? undefined : -1} className="card scroll-mt-6 p-5 focus-visible:outline-none!">
      <h2 className="eyebrow text-[var(--muted)]">
        {n}. {title}
      </h2>
      {error !== undefined && (
        <p className="mt-3 rounded-[var(--radius-row)] border p-3 text-sm" style={TONE_STYLE.bad} role="alert">
          {error}
        </p>
      )}
      <div className="mt-3">{children}</div>
    </section>
  );
}

function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: React.ReactNode }) {
  return (
    <label className="mb-3 block text-sm">
      <span className="text-[0.75rem] text-[var(--muted)]">{label}</span>
      {children}
      {error !== undefined && (
        <span className="mt-1 block text-xs" style={{ color: TONE_INK.bad }} role="alert">
          {error}
        </span>
      )}
      {hint !== undefined && <span className="mt-1 block text-xs text-[var(--muted)]">{hint}</span>}
    </label>
  );
}

export function StateChip({ state }: { state: ReportDetail["state"] }) {
  const tone = reportStateTone(state);
  return (
    <span className="inline-block rounded-full border px-2.5 py-0.5 text-[0.6875rem] font-medium" style={{ ...TONE_STYLE[tone], color: TONE_INK[tone] }}>
      {REPORT_STATE_LABELS[state]}
    </span>
  );
}

/**
 * A module admin hands the report to another owner (Phase 3). The one way a
 * report the scheduler paused for a disabled owner runs again, so the form
 * says so. The owner row above stays as it is: the transfer is a separate,
 * deliberate act, not an edit of a field.
 */
function TransferOwner({
  owners,
  busy,
  onTransfer,
}: {
  owners: OwnerOption[];
  busy: boolean;
  onTransfer: (employeeId: string) => Promise<boolean>;
}) {
  const [to, setTo] = useState("");
  return (
    <div className="mt-3 flex flex-wrap items-end gap-2">
      <Field label="Transfer to another owner" hint="Module admins only. A report paused because its owner's account was disabled is resumed by this.">
        <Dropdown
          label="New owner"
          value={to}
          onChange={setTo}
          placeholder="Choose an employee"
          options={owners.map((o) => ({ value: o.employeeId, label: `${o.name} (${o.email})` }))}
          className="mt-1 min-w-[18rem]"
        />
      </Field>
      <Button size="sm" disabled={busy || to.length === 0} onClick={() => void onTransfer(to).then((ok) => ok && setTo(""))}>
        Transfer owner
      </Button>
    </div>
  );
}

/** Owner first, locked, labelled required. Not a row anywhere - a fact rendered. */
export function OwnerRow({ name, email }: { name: string; email: string }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-[var(--radius-row)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm">
      <span>
        <span className="font-medium">{name}</span> <span className="text-[var(--muted)]">{email}</span>
      </span>
      <span className="text-xs text-[var(--muted)]">{OWNER_ROW_LABEL}</span>
    </div>
  );
}

export { questionMeta };

/** The three tabs of the Questions section. A tab is a view onto ONE selection, never a mode of the report. */
export type QuestionsTab = "standard" | "daily" | "custom";

const TAB_OF_PRESET: Record<PresetKey, QuestionsTab> = { health_weekly: "standard", health_daily: "daily" };
const PRESET_OF_TAB: Record<Exclude<QuestionsTab, "custom">, PresetKey> = { standard: "health_weekly", daily: "health_daily" };
const TAB_OPTIONS: Array<{ value: QuestionsTab; label: string }> = [
  { value: "standard", label: "Standard weekly" },
  { value: "daily", label: "Daily critical-site" },
  { value: "custom", label: "Custom" },
];

/** Which tab opens first: the saved label's, else Custom for a report that is only custom questions, else Standard. */
export function initialQuestionsTab(selection: QuestionSelectionState): QuestionsTab {
  if (selection.presetClicked !== null) return TAB_OF_PRESET[selection.presetClicked];
  return selection.library.length === 0 && selection.personal.length + selection.inline.length > 0 ? "custom" : "standard";
}

/**
 * The Questions section (2026-11-12, tabs since the same day's second pass).
 * Pure in its props, so a node test can render each tab and read the boxes.
 *
 * Three tabs in the segmented control - Standard weekly, Daily critical-site,
 * Custom - and ONE selection behind them. A preset's tab lists that preset's
 * questions, grouped by section, each with a box ticked from the shared set,
 * and its own Select all and Clear, which act on that tab's questions only;
 * Daily is a subset of Standard, so a question ticked on one shows ticked on
 * the other. Custom lists My questions with boxes, the custom questions on
 * this report, and the box to type one. Switching tabs changes nothing.
 * Nothing is locked and nothing waits for a save: the count at the right of
 * the tab row is the whole set, and "Show selected" lists it in the order the
 * report will hold it.
 */
export function QuestionsChecklist({
  library,
  personal,
  selection,
  onChange,
  canUsePersonal,
  ownerQuestionsOnReport = [],
  disabled = false,
  initialTab,
  initialShowSelected = false,
}: {
  library: LibraryQuestionView[];
  personal: PersonalQuestionView[];
  selection: QuestionSelectionState;
  onChange: (next: QuestionSelectionState) => void;
  /** Whether My questions and "save for reuse" are offered: the viewer owns (or is creating) the report. */
  canUsePersonal: boolean;
  /** For a module admin on somebody else's report: the owner's own questions, kept and shown read-only. */
  ownerQuestionsOnReport?: ReportQuestionView[];
  disabled?: boolean;
  /** The tab to open on; decided from the selection when absent. */
  initialTab?: QuestionsTab;
  initialShowSelected?: boolean;
}) {
  const [tab, setTab] = useState<QuestionsTab>(initialTab ?? initialQuestionsTab(selection));
  const [showSelected, setShowSelected] = useState(initialShowSelected);
  const count = countSelection(selection);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented tone="light" label="Questions" options={TAB_OPTIONS} value={tab} onChange={setTab} />
        <div className="flex items-center gap-3 text-sm">
          <span data-testid="questions-count">
            {count} question{count === 1 ? "" : "s"} ticked
          </span>
          <Button size="sm" ariaExpanded={showSelected} onClick={() => setShowSelected((s) => !s)}>
            {showSelected ? "Hide selected" : "Show selected"}
          </Button>
        </div>
      </div>

      {showSelected && <SelectedQuestionsList items={orderedSelection(selection, library, personal)} />}

      {tab === "custom" ? (
        <CustomTab
          personal={personal}
          selection={selection}
          onChange={onChange}
          canUsePersonal={canUsePersonal}
          ownerQuestionsOnReport={ownerQuestionsOnReport}
          disabled={disabled}
        />
      ) : (
        <PresetTab key={tab} presetKey={PRESET_OF_TAB[tab]} library={library} selection={selection} onChange={onChange} disabled={disabled} />
      )}
    </div>
  );
}

/** The whole selection in report order. Pure, for the test and the toggle alike. */
export function SelectedQuestionsList({ items }: { items: SelectedQuestion[] }) {
  return (
    <ol className="divide-y divide-[var(--divider-soft)] rounded-[var(--radius-row)] border border-[var(--border)] bg-[var(--surface)]" aria-label="Selected questions">
      {items.length === 0 && <li className="px-3 py-2 text-sm text-[var(--muted)]">Nothing ticked yet.</li>}
      {items.map((item, i) => (
        <li key={`${item.kind}:${i}`} className="flex items-start gap-3 px-3 py-2 text-sm">
          <span className="w-6 shrink-0 tabular-nums text-[var(--muted)]">{i + 1}.</span>
          <span className="min-w-0 flex-1">
            {item.text}
            <span className="ml-2 text-xs text-[var(--muted)]">{item.meta}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

/** One preset's questions with boxes ticked from the shared selection, and its own Select all and Clear. */
function PresetTab({
  presetKey,
  library,
  selection,
  onChange,
  disabled,
}: {
  presetKey: PresetKey;
  library: LibraryQuestionView[];
  selection: QuestionSelectionState;
  onChange: (next: QuestionSelectionState) => void;
  disabled: boolean;
}) {
  const ticked = new Set(selection.library);
  const wanted = new Set(presetQuestionIds(presetKey, library));
  const rows = [...library]
    .filter((q) => wanted.has(q.libraryQuestionId) && (q.enabled || ticked.has(q.libraryQuestionId)))
    .sort((a, b) => a.position - b.position || a.libraryQuestionId.localeCompare(b.libraryQuestionId));
  const tickedHere = rows.filter((q) => ticked.has(q.libraryQuestionId)).length;

  return (
    <div className="space-y-3">
      <div className="flex justify-end gap-2" role="group" aria-label={`${REPORT_PRESETS[presetKey].label} selection`}>
        <Button size="sm" disabled={disabled || tickedHere === rows.length} onClick={() => onChange(selectTab(selection, presetKey, library))}>
          Select all
        </Button>
        <Button size="sm" disabled={disabled || tickedHere === 0} onClick={() => onChange(clearTab(selection, presetKey, library))}>
          Clear
        </Button>
      </div>
      <div className="max-h-[30rem] overflow-auto rounded-[var(--radius-row)] border border-[var(--border)]" role="group" aria-label={`${REPORT_PRESETS[presetKey].label} questions`}>
        {LIBRARY_SECTIONS.map((section) => {
          const inSection = rows.filter((q) => q.section === section.key);
          if (inSection.length === 0) return null;
          return (
            <div key={section.key}>
              <div className="sticky top-0 z-10 bg-[var(--surface)] px-3 py-1 text-xs font-medium text-[var(--muted)]">{section.label}</div>
              {inSection.map((q) => (
                <label key={q.libraryQuestionId} className="flex items-start gap-3 border-t border-[var(--divider-soft)] px-3 py-2 text-sm">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={ticked.has(q.libraryQuestionId)}
                    disabled={disabled}
                    onChange={(e) => onChange(toggleLibrary(selection, q.libraryQuestionId, e.target.checked))}
                    aria-label={`Q${q.position}: ${q.text}`}
                  />
                  <span className="w-7 shrink-0 tabular-nums text-[var(--muted)]">{q.position}.</span>
                  <span className="min-w-0 flex-1">
                    {q.text}
                    <span className="ml-2 text-xs text-[var(--muted)]">{questionMeta(q)}</span>
                    {!q.enabled && (
                      <span className="ml-2 inline-block rounded-full border px-2 py-0.5 text-[0.6875rem] font-medium" style={{ ...TONE_STYLE.warn, color: TONE_INK.warn }}>
                        turned off
                      </span>
                    )}
                  </span>
                </label>
              ))}
            </div>
          );
        })}
        {rows.length === 0 && <p className="px-3 py-3 text-sm text-[var(--muted)]">The shared library is empty. Run the seed.</p>}
      </div>
    </div>
  );
}

/** My questions with boxes, the custom questions on this report, and the box to type one. */
function CustomTab({
  personal,
  selection,
  onChange,
  canUsePersonal,
  ownerQuestionsOnReport,
  disabled,
}: {
  personal: PersonalQuestionView[];
  selection: QuestionSelectionState;
  onChange: (next: QuestionSelectionState) => void;
  canUsePersonal: boolean;
  ownerQuestionsOnReport: ReportQuestionView[];
  disabled: boolean;
}) {
  const [draft, setDraft] = useState("");
  const [saveDraft, setSaveDraft] = useState(false);
  const tickedPersonal = new Set(selection.personal);

  return (
    <div className="space-y-4">
      {canUsePersonal ? (
        <div>
          <h3 className="text-sm font-medium">My questions</h3>
          <ul className="mt-2 divide-y divide-[var(--divider-soft)] rounded-[var(--radius-row)] border border-[var(--border)]" aria-label="My questions">
            {personal.length === 0 && (
              <li className="px-3 py-2 text-sm text-[var(--muted)]">Nothing saved yet. Tick &ldquo;save for reuse&rdquo; on a question below to keep it here.</li>
            )}
            {personal.map((p) => (
              <li key={p.personalQuestionId}>
                <label className="flex items-start gap-3 px-3 py-2 text-sm">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={tickedPersonal.has(p.personalQuestionId)}
                    disabled={disabled}
                    onChange={(e) => onChange(togglePersonal(selection, p.personalQuestionId, e.target.checked))}
                    aria-label={p.text}
                  />
                  <span className="min-w-0 flex-1">
                    {p.text}
                    <span className="ml-2 text-xs text-[var(--muted)]">my question · {answeredBy("planner")}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </div>
      ) : ownerQuestionsOnReport.length > 0 ? (
        <div>
          <h3 className="text-sm font-medium">The owner&apos;s questions on this report</h3>
          <ul className="mt-2 divide-y divide-[var(--divider-soft)] rounded-[var(--radius-row)] border border-[var(--border)]" aria-label="The owner's questions">
            {ownerQuestionsOnReport.map((q) => (
              <li key={q.questionId} className="px-3 py-2 text-sm">
                {q.text}
                <span className="ml-2 text-xs text-[var(--muted)]">the owner&apos;s · kept when you save</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div>
        <h3 className="text-sm font-medium">Custom questions on this report</h3>
        <ul className="mt-2 divide-y divide-[var(--divider-soft)] rounded-[var(--radius-row)] border border-[var(--border)]" aria-label="Custom questions">
          {selection.inline.length === 0 && <li className="px-3 py-2 text-sm text-[var(--muted)]">None yet.</li>}
          {selection.inline.map((d) => (
            <li key={d.key} className="flex items-start gap-3 px-3 py-2 text-sm">
              <span className="min-w-0 flex-1">
                {d.text}
                <span className="ml-2 text-xs text-[var(--muted)]">this report only · {answeredBy("planner")}</span>
              </span>
              {canUsePersonal && (
                <label className="flex shrink-0 items-center gap-1.5 text-xs">
                  <input type="checkbox" checked={d.save} disabled={disabled} onChange={(e) => onChange(setInlineSave(selection, d.key, e.target.checked))} />
                  save for reuse
                </label>
              )}
              <Button size="sm" disabled={disabled} onClick={() => onChange(removeInline(selection, d.key))}>
                Remove
              </Button>
            </li>
          ))}
        </ul>
        <label className="mt-3 block text-sm">
          <span className="text-[0.75rem] text-[var(--muted)]">Add a custom question to this report</span>
          <textarea
            className={FIELD + " h-auto py-2"}
            rows={2}
            maxLength={1000}
            value={draft}
            placeholder="e.g. Which VAVs were above setpoint for more than two hours while occupied?"
            onChange={(e) => setDraft(e.target.value)}
          />
        </label>
        <div className="mt-2 flex flex-wrap items-center gap-3 text-sm">
          <Button
            size="sm"
            disabled={disabled || draft.trim().length === 0}
            onClick={() => {
              onChange(addInline(selection, draft, canUsePersonal && saveDraft));
              setDraft("");
            }}
          >
            Add
          </Button>
          {canUsePersonal && (
            <label className="flex items-center gap-1.5 text-xs">
              <input type="checkbox" checked={saveDraft} disabled={disabled} onChange={(e) => setSaveDraft(e.target.checked)} />
              save for reuse
            </label>
          )}
        </div>
      </div>
    </div>
  );
}

function ScheduleFields({
  form,
  timeOfDay,
  onChange,
  onTime,
}: {
  form: ScheduleForm;
  timeOfDay: string;
  onChange: (form: ScheduleForm) => void;
  onTime: (timeOfDay: string) => void;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Frequency">
        <Dropdown
          label="Frequency"
          value={form.kind}
          onChange={(kind) => onChange({ ...form, kind: kind as ScheduleForm["kind"] })}
          options={[
            { value: "daily", label: "Daily" },
            { value: "every_n_days", label: "Every N days" },
            { value: "weekly", label: "Weekly, on chosen weekdays" },
            { value: "monthly", label: "Monthly, on a day" },
          ]}
          className="mt-1"
        />
      </Field>
      <Field label="Time of day" hint="24-hour, in the building's zone.">
        <input className={FIELD} type="time" value={timeOfDay} onChange={(e) => onTime(e.target.value)} required />
      </Field>
      {form.kind === "every_n_days" && (
        <>
          <Field label="Every N days">
            <input className={FIELD} inputMode="numeric" value={form.intervalDays} onChange={(e) => onChange({ ...form, intervalDays: e.target.value })} />
          </Field>
          <Field label="Counting from" hint="A calendar date in the building's zone.">
            <input className={FIELD} type="date" value={form.anchorDate} onChange={(e) => onChange({ ...form, anchorDate: e.target.value })} />
          </Field>
        </>
      )}
      {form.kind === "weekly" && (
        <div className="sm:col-span-2">
          <span className="text-sm font-medium">Weekdays</span>
          <div className="mt-1 flex flex-wrap gap-2">
            {WEEKDAYS.map((d) => {
              const on = form.weekdays.includes(d.n);
              return (
                <button
                  key={d.n}
                  type="button"
                  className={"rounded-full border border-[var(--border)] px-3 py-1 text-xs transition-colors" + (on ? " bg-[var(--surface)] font-medium" : "")}
                  aria-pressed={on}
                  onClick={() => onChange({ ...form, weekdays: on ? form.weekdays.filter((n) => n !== d.n) : [...form.weekdays, d.n] })}
                >
                  {d.label}
                </button>
              );
            })}
          </div>
        </div>
      )}
      {form.kind === "monthly" && (
        <Field label="Day of the month" hint="1 to 31. A day the month lacks runs on its last day.">
          <input className={FIELD} inputMode="numeric" value={form.dayOfMonth} onChange={(e) => onChange({ ...form, dayOfMonth: e.target.value })} />
        </Field>
      )}
    </div>
  );
}

function RecipientsSection({
  report,
  companyDomain,
  busy,
  onAdd,
  onRemove,
  lastError,
}: {
  report: ReportDetail;
  companyDomain: string;
  busy: boolean;
  onAdd: (email: string, confirmed: boolean) => Promise<boolean>;
  onRemove: (email: string) => Promise<boolean>;
  lastError: ApiError | null;
}) {
  const [email, setEmail] = useState("");
  const [pendingExternal, setPendingExternal] = useState<string | null>(null);

  // The server said "external, not confirmed": show the warning for THAT address.
  useEffect(() => {
    if (lastError?.code === "external_unconfirmed") setPendingExternal(email.trim().toLowerCase());
  }, [lastError, email]);

  const submit = async (confirmed: boolean) => {
    const address = email.trim().toLowerCase();
    if (address.length === 0) return;
    const ok = await onAdd(address, confirmed);
    if (ok) {
      setEmail("");
      setPendingExternal(null);
    }
  };

  return (
    <div className="mt-3 space-y-3">
      <ul className="divide-y divide-[var(--divider-soft)] rounded-[var(--radius-row)] border border-[var(--border)]" aria-label="Additional recipients">
        {report.recipients.length === 0 && <li className="px-3 py-2 text-sm text-[var(--muted)]">No additional recipients.</li>}
        {report.recipients.map((r) => (
          <li key={r.email} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
            <span>
              {r.email}
              {r.isExternal && (
                <span className="ml-2 inline-block rounded-full border px-2 py-0.5 text-[0.6875rem] font-medium" style={{ ...TONE_STYLE.warn, color: TONE_INK.warn }}>
                  {EXTERNAL_CHIP}
                </span>
              )}
            </span>
            <Button size="sm"  disabled={busy} onClick={() => void onRemove(r.email)}>Remove</Button>
          </li>
        ))}
      </ul>

      <div className="flex flex-wrap items-end gap-2">
        <label className="text-sm">
          <span className="font-medium">Add an address</span>
          <input className={FIELD + " min-w-[18rem]"} type="email" value={email} onChange={(e) => { setEmail(e.target.value); setPendingExternal(null); }} />
        </label>
        <Button  disabled={busy || email.trim().length === 0} onClick={() => void submit(false)}>
          Add
        </Button>
      </div>

      {pendingExternal !== null && (
        <div className="rounded-[var(--radius-row)] border p-4 text-sm" style={TONE_STYLE.warn} role="alertdialog" aria-label="Confirm an external recipient">
          <p className="font-medium">{pendingExternal} is outside {companyDomain}.</p>
          <p className="mt-1">
            This building&apos;s health report, with its equipment names and readings, will be emailed there on every run. The addition is recorded in the audit log as an external recipient.
          </p>
          <div className="mt-3 flex gap-2">
            <Button  disabled={busy} onClick={() => void submit(true)}>
              Add external recipient
            </Button>
            <Button  disabled={busy} onClick={() => setPendingExternal(null)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
