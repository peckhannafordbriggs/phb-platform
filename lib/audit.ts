import type { Prisma, PrismaClient } from "@/lib/generated/prisma/client";

/**
 * Audit action strings. Deliberately a union of literals rather than a database
 * enum: later phases add mail and job actions without a migration.
 *
 * docs/05-database-and-sources.md fixes the Phase 1 set.
 */
export type AuditAction =
  | "login.denied"
  | "employee.provisioned"
  | "employee.profile_completed"
  /**
   * An admin asked the employee to complete their profile again
   * (lib/admin/service.ts, resetProfile). The only correction the platform
   * offers for a profile holding words nobody chose: the name comes from
   * Microsoft and the rest is the employee's own, so an admin edits neither.
   * `metadata.wasCompleted` records whether the profile had been completed.
   */
  | "employee.profile_reset"
  | "employee.enabled"
  | "employee.disabled"
  | "employee.admin_granted"
  | "employee.admin_revoked"
  | "grant.added"
  | "grant.removed"
  /**
   * Module-admin rights on an existing grant (B7.2) - for `bas`, the Settings
   * tab. Distinct from `employee.admin_granted`, which is the platform-wide
   * flag: conflating them in the log would make "who can add a building" and
   * "who can disable an employee" the same question, and they are not.
   *
   * `moduleKey` carries which module. Revoking the grant itself writes
   * `grant.removed` and takes these rights with it, so a `grant.admin_added`
   * with no later `grant.admin_removed` does not mean the person still has it.
   */
  | "grant.admin_added"
  | "grant.admin_removed"
  /**
   * BAS settings (B7.3). Projects and buildings, created and edited in the
   * Settings tab rather than by hand in psql.
   *
   * No `targetEmployeeId` - the subject is a building, not a person, and the
   * column means "which employee this was done TO". The ids and names live in
   * `metadata`, which is also where `previousName` and `previousTimezone` go:
   * an update overwrites the row it describes, so the log is the only place the
   * old value survives.
   *
   * `previousTimezone` in particular. Every reading is stored in UTC and the
   * building's zone is what renders it locally, so moving it silently re-reads
   * years of history by a whole number of hours. Nothing else would ever say
   * when that happened.
   */
  | "bas.project_created"
  | "bas.project_updated"
  | "bas.project_deleted"
  | "bas.building_created"
  | "bas.building_updated"
  | "bas.building_deleted"
  /**
   * Stations and their Niagara logins (B7.4).
   *
   * `bas.credential_set` carries the station, the USERNAME and the key version.
   * Never the password.
   *
   * The username was left out at first, on the grounds that audit_events is
   * append-only so anything written here can never be redacted. That reasoning
   * was backwards. Append-only is the reason TO record it: changing a station's
   * login from `bas_collector` to `admin` is a privilege escalation on a
   * building controller, and a log saying only "the credential changed" cannot
   * show that. A username is not a secret. The password is, and it is not here.
   */
  | "bas.station_created"
  | "bas.station_updated"
  | "bas.station_deleted"
  | "bas.credential_set"
  | "bas.credential_cleared"
  /**
   * A point shown or hidden on the browsing screens (B8.3). Carries `visible`
   * and `collected` - the latter so the row can never be read as "stopped
   * collecting it". Hiding costs nothing; deactivating loses data. The two are
   * different columns and this action only ever touches the first.
   */
  | "bas.point_visibility_changed"
  /**
   * A point's label set, changed or cleared (B8.4). Carries `previousLabel`
   * and `label` (NULL for "cleared - back to the Niagara name"), plus the oBIX
   * key and Niagara's own name so the row identifies the point even after a
   * later rename. Only `bas_points.label` moves; the key is never editable.
   */
  | "bas.point_label_changed"
  /**
   * A point's role or equipment set, changed or cleared (B8.5). Each carries
   * the previous and new value, the oBIX key, Niagara's name and the label,
   * so the row identifies the point after any rename. `viaBulk` and
   * `selectionSize` say whether it was one of a bulk assignment; a bulk
   * change is one row PER POINT, never one row for the selection, so the
   * history of any single point is complete on its own.
   *
   * A role is not cosmetic: the pairing views and the unclassified count
   * read it, so a wrong role changes what a point is judged against. The
   * previous value is here so a judgment that went wrong can be traced to
   * the change that caused it.
   */
  | "bas.point_role_changed"
  | "bas.point_equipment_changed"
  /**
   * Equipment created, edited or deleted (B8.5). The update row carries the
   * previous and new value of every field that moved, including the parent,
   * because reparenting a VAV under a different RTU changes which setpoints
   * it pairs with.
   */
  | "bas.equipment_created"
  | "bas.equipment_updated"
  | "bas.equipment_deleted"
  /**
   * The two name-derived actions on Settings -> Points (2026-11-19), one
   * summary row each beside the per-item rows, like `fp.schedule_imported`.
   *
   * `bas.equipment_from_names`: "Create N pieces of equipment from name
   * prefixes", confirmed. Carries the station, `created` and `matched` (name,
   * id, points attached each), and the point totals. Each new piece of
   * equipment is also a `bas.equipment_created` row with
   * `source: "name_prefixes"`, and each point a `bas.point_equipment_changed`.
   *
   * `bas.suggestions_applied`: "Apply all high-confidence suggestions",
   * confirmed. Carries the station, the level, the selection size, the
   * counts, `byRole` and the names of any equipment created. Each point's
   * change is its own row with `source: "suggestions"`.
   */
  | "bas.equipment_from_names"
  | "bas.suggestions_applied"
  /**
   * The automatic assignment pass (2026-11-19, lib/modules/bas/auto-assign.ts).
   *
   * `bas.point_auto_assigned`: one row per point the pass wrote, carrying
   * the half or halves it filled and WHY - the suggestion's pattern, level
   * and sentence for a role, the prefix rule's sentence for equipment, and
   * whether the equipment was created in the same pass. `trigger` is
   * "scheduler" (actor null: the platform) or "run_now" (actor: the module
   * admin who pressed "Run assignment now"). Never written for a point a
   * person classified: the pass does not touch those.
   *
   * `bas.auto_assignment_ran`: one row per station per pass that wrote
   * anything, and one for every "Run assignment now" press whether or not it
   * did, with the counts and the names of any equipment created. Equipment
   * the pass creates is also a `bas.equipment_created` row with
   * `source: "auto"`.
   */
  | "bas.point_auto_assigned"
  | "bas.auto_assignment_ran"
  /**
   * Dead duplicate copies (2026-11-23, lib/modules/bas/auto-hide.ts).
   *
   * `bas.point_auto_hidden`: the platform hid a point as a dead copy of a live
   * one on another station of the building - both named (the copy at the top
   * level, the live point under `duplicateOf`), the rule that paired them
   * (`prefix` / `exact`), the seven days' numbers for each half, and `swap`
   * when the copy used to be the live half. `trigger` and actor as for
   * `bas.point_auto_assigned`. Never written for a point a person showed or
   * hid.
   *
   * `bas.point_auto_shown`: the platform showed a former copy again -
   * `reason` "readings_vary" (it varies now) or "swap" (it varies and the
   * point it copied is now the flat one, which is hidden in its place).
   *
   * Since 2026-12-07 the same two actions record a history that stopped, or
   * is empty, at the station (lib/modules/bas/auto-hide-stopped.ts), told
   * apart by `reason`: hidden with "stopped_at_station" (`newestReadingAt`,
   * `silentDays`, `measuredHorizonHours`, `horizonMultiple`) or
   * "empty_at_station" (`firstSeenAt`, `listedDays`), each with the
   * `thresholds` it was judged by and, under `station`, what the collector
   * had recorded for the point and its station; shown with "new_reading" and
   * the `previousReason`.
   */
  | "bas.point_auto_hidden"
  | "bas.point_auto_shown"
  /**
   * Renamed histories (2026-12-02, lib/modules/bas/point-merge.ts).
   *
   * `bas.point_rename_merged`: a person merged a point the station had
   * renamed into the point it used to be, from the station's row in
   * Settings. The
   * surviving point is the target (`pointId`, its new `niagaraHistoryName`,
   * the `previousName`), with the merged point's id (`mergedPointId`, now
   * gone), the two dates either side of the rename, the readings moved and
   * duplicates dropped, what was done about the gap, where the role and
   * equipment came from, and what else moved. The one record of a merge:
   * the readings themselves carry no trace of it.
   *
   * `bas.point_rename_dismissed`: "Not the same point" - the pair is never
   * proposed again. The old point (`pointId`) and the one it is not
   * (`notPointId`, `notName`).
   */
  | "bas.point_rename_merged"
  | "bas.point_rename_dismissed"
  /**
   * A question typed into the Analyze tab (B5). One row per question,
   * whatever the outcome, carrying the question, the SQL that ran (or was
   * tried), the row count, the duration and the outcome kind.
   *
   * An audit row rather than only a log line because docs/BAS-B5.md says the
   * record of questions is "the only way to audit a wrong answer after the
   * fact", and container logs age out where audit_events does not. No
   * `targetEmployeeId`: the subject is a question, not a person. Nothing in
   * the metadata is a secret - the SQL runs on a role that can read nothing
   * secret, and the question is the person's own words.
   */
  | "bas.question_asked"
  /**
   * Reports, Phase 1. Every write to a report definition, its questions,
   * its recipients, and an employee's personal library. Metadata always
   * carries `reportId` (a string) and `name` where a report is the subject,
   * because the row it describes may since have been renamed or deleted.
   *
   * `bas.report_recipient_added` carries `email`, `isExternal` and
   * `confirmed`: the plan asks for the external decision to be on the audit
   * row, so that "who sent this building's report outside the company" is
   * answerable from the log alone. The owner is never a recipient row and
   * so never appears here as one.
   *
   * `bas.report_state_changed` carries `from` and `to`; one action for
   * activate, pause and resume, because the sentence is the transition.
   */
  | "bas.report_created"
  | "bas.report_updated"
  | "bas.report_deleted"
  | "bas.report_state_changed"
  | "bas.report_questions_changed"
  | "bas.report_recipient_added"
  | "bas.report_recipient_removed"
  | "bas.personal_question_created"
  | "bas.personal_question_updated"
  | "bas.personal_question_deleted"
  /**
   * Reports, Phase 6. A BAS module admin promoted one of their own saved
   * questions to the shared library as a planner-kind question, with the
   * section, applies-to and required roles it was given. The metadata
   * carries the personal question's id and text and the new library row's
   * id and key, so the row can be traced back to who wrote it.
   */
  | "bas.library_question_promoted"
  /**
   * Reports, Phase 2. A run is started (by the dev script, or by the worker
   * from Phase 3) and finished - succeeded, partial with the reason, or
   * failed with the error - with its cost in tokens and dollars on the
   * finished row. The actor is the person who asked for a manual run, or
   * null for a scheduled one: the platform acted.
   *
   * `bas.building_occupancy_updated` is the Settings tab's occupied-hours
   * field: the fallback occupancy source a report uses when no occupancy
   * point is trended, so the previous and new hours are both recorded.
   */
  | "bas.report_run_started"
  | "bas.report_run_finished"
  /**
   * A run was queued for the worker (Phase 3): by a person from Run now
   * (trigger manual, the actor) or by the scheduler when next_run_at passed
   * (trigger scheduled, actor null). Carries the run id and its period.
   */
  | "bas.report_run_requested"
  /** A module admin gave a report a new owner; `resumed` says whether that un-paused it. */
  | "bas.report_owner_transferred"
  /**
   * A module admin changed the Reports safety ceiling (2026-11-12): the
   * most a run may spend and the longest it may take, one row for the
   * module. Carries `from` and `to`, each `{ usd, minutes }`.
   */
  | "bas.report_ceiling_changed"
  /**
   * A person asked for a run's PDF to be rendered again (Phase 4), after a
   * failed render. Carries the run id, the report's name and the error the
   * failed render had left. The render itself is the worker's and is on the
   * run's own columns, not here.
   */
  | "bas.report_pdf_retry_requested"
  /**
   * A person asked for a run's FAILED email deliveries to be tried again
   * (Phase 4, the email half, 2026-11-17). Carries the run, the report's
   * name, the addresses and how many rows were queued. The sending is the
   * worker's; each row's outcome is on bas_report_deliveries.
   */
  | "bas.report_resend_requested"
  /**
   * A person asked for a copy of a run to be emailed to their own address
   * (2026-11-17). Carries the run, the report's name, the address and the
   * state the row for that address had before, or null when it had none.
   */
  | "bas.report_send_to_me_requested"
  | "bas.building_occupancy_updated"
  /**
   * The Cost Intelligence skill catalog was synced from the skills folder.
   * Carries the sync id, trigger and counts. One row per completed sync; a
   * sync that failed changed nothing and is recorded only in cip_skill_syncs.
   */
  | "cip.skills_synced"
  | "cip.projects_synced"
  | "cip.run_started"
  | "cip.run_cancelled"
  /** A failed run put back in the queue. `resumed`: whether the agent's session is picked up. */
  | "cip.run_continued"
  | "cip.checkpoint_answered"
  /**
   * What the run worker did, with a null actor: the platform acted. Metadata
   * carries the run id (a string), the 1-based step, and for a failure the
   * error the person sees on the run page. Questions carry their text, which is
   * the agent's words about the project, not a secret.
   */
  | "cip.run_succeeded"
  | "cip.run_failed"
  | "cip.question_asked"
  | "cip.outputs_published"
  /**
   * Failures a person ran into. A sync that failed changes nothing, so it was
   * only in cip_*_syncs; it is here too so the audit page shows every error.
   * `cip.request_failed` is an unexpected error in a Cost Intelligence API
   * route: `operation` names it, `error` is the message (never a stack).
   */
  | "cip.skills_sync_failed"
  | "cip.projects_sync_failed"
  | "cip.request_failed"
  /**
   * Cost Intelligence workflows, built by PCEs in Settings. Metadata carries the
   * workflow id and name; updates carry what changed (previousName,
   * previousStatus), step changes carry the old and new folder-name lists.
   */
  | "cip.workflow_created"
  | "cip.workflow_updated"
  | "cip.workflow_steps_changed"
  | "cip.workflow_deleted"
  /**
   * Knowledge Base syncs (lib/modules/knowledge-base/sync.ts). A completed
   * sync carries the sync id, trigger, source kind, status and the project
   * and file counts; a failed one carries the error. A null actor is the
   * platform (a scheduled sync).
   */
  | "kb.synced"
  | "kb.sync_failed"
  /**
   * A module admin emptied the index (lib/modules/knowledge-base/clear.ts).
   * Metadata carries the project, document and passage counts removed. The
   * question history is not touched.
   */
  | "kb.index_cleared"
  /**
   * An employee reported a Knowledge Base answer as wrong, or updated their
   * open report (lib/modules/knowledge-base/reports.ts). Metadata: reportId,
   * questionId, reason, citationN, updated.
   */
  | "kb.answer_reported"
  /**
   * A module admin closed a report as resolved or dismissed. Metadata:
   * reportId, questionId, status, note.
   */
  | "kb.answer_report_closed"
  /**
   * Freeze Protection. Every write in lib/modules/freeze-protection/ writes one
   * of these in the same transaction. Metadata always carries `projectId` and
   * `jobNumber`, because the job number is what a person searches for. Updates
   * carry `changes` (field -> { from, to }) since the row they describe is
   * overwritten; deletes carry what was removed, counts included.
   * `fp.result_updated` also carries the line's disposition after the change.
   *
   * These rows are also the module's history (a unit's history is its rows by
   * `metadata.equipmentId`). Since 2026-10-23 a project is verified once and has
   * no buildings, so `fp.building_*`, `fp.verification_created` and
   * `fp.verification_deleted` are no longer written. They stay in this union
   * because audit rows are permanent and the rows that carry them must still
   * render as sentences.
   */
  | "fp.project_created"
  | "fp.project_updated"
  | "fp.project_deleted"
  | "fp.building_created"
  | "fp.building_updated"
  | "fp.building_deleted"
  | "fp.equipment_created"
  | "fp.equipment_updated"
  | "fp.equipment_deleted"
  | "fp.verification_created"
  | "fp.verification_updated"
  | "fp.verification_deleted"
  | "fp.verification_signed"
  | "fp.verification_unsigned"
  | "fp.result_updated"
  /**
   * The equipment schedule import (2026-11-03): one summary row per import
   * (fileName, created, skipped names), beside one `fp.equipment_created` per
   * unit carrying `source: "import"`, so each unit's history starts there.
   */
  | "fp.schedule_imported"
  /**
   * The verification form import (2026-11-10): one summary row per form
   * (fileName, created, filled, differences). New units get
   * `fp.equipment_created` with `source: "form"`; answers it filled are
   * `fp.equipment_updated` / `fp.result_updated` rows carrying the same source,
   * so history and the review rules see them like a person's own saves.
   */
  | "fp.form_imported"
  | "position.created"
  | "position.updated"
  | "department.created"
  | "department.updated"
  /**
   * Profile field changes. `employee.position_changed` is written by both the
   * self-service route and the admin route - `actorEmployeeId` is what tells them
   * apart. `employee.department_changed` is admin-only, and is also written by
   * the 20260817000000_replace_departments migration with a null actor, which is
   * the honest record for the platform acting rather than a person.
   */
  | "employee.position_changed"
  | "employee.department_changed"
  /** Written only by that migration. No application path deletes a department. */
  | "department.deleted"
  /**
   * Mail. `mail.sent` is the important one and is not logging: under app-only
   * auth Exchange records the application as the sender, not the person, so this
   * row is the ONLY record of who sent a message to a vendor. Its metadata
   * carries the recipients and subject deliberately - docs/07 forbids recipient
   * lists in application *logs*, which is a different thing from an audit trail
   * whose purpose is attribution.
   */
  | "mail.draft_edited"
  | "mail.sent"
  /**
   * Phase 8. `mail.moved` and `mail.deleted` are the two the phase requires,
   * and for the same reason as `mail.sent`: under app-only auth Exchange records
   * the application as having done it, so this row is the only record of which
   * person did.
   *
   * A delete is recoverable - it goes to Deleted Items - so this row is what
   * tells an operator where a message went, not a record of destruction.
   */
  | "mail.moved"
  | "mail.deleted"
  /**
   * A draft the platform created: composed from scratch, or derived from a
   * message by reply, reply-all or forward. The metadata says which, and what it
   * came from, because a reply draft nobody remembers making is otherwise
   * indistinguishable from one the automation produced.
   */
  | "mail.draft_created"
  /** Attachment metadata only - the name and size, never the content. */
  | "mail.attachment_added"
  | "mail.attachment_removed"
  /**
   * Needs Review (2026-12-01). A note left the tab's main list for Trash -
   * `reason` is `trashed`, `done` or `replied` - or came back out of it. One
   * row per note, with `viaBulk` and `selectionSize` for a selection. The
   * metadata names the note by its SharePoint drive item id and the
   * automation's item id, never by its text. Platform state only: no row here
   * means anything was written to SharePoint, because nothing ever is. The
   * fifteen-day purge is logged and not audited, as a report run's is.
   */
  | "review.note_set_aside"
  | "review.note_restored"
  /**
   * Platform alerts (2026-12-09): the collector-silent and backup-missing
   * emails the scheduler job sends (lib/alerts/). One row per email EVENT,
   * not per recipient, written only after at least one recipient's message
   * was accepted, with the platform as the actor (no `actorEmployeeId`).
   *
   * `alert.raised`, `alert.reminded` and `alert.recovered` are also THE
   * ALERT'S MEMORY: the newest of the three for an alert says what is open
   * (`metadata.open`) and when somebody was last told, and that is all the
   * "already sent" state there is - no table of its own. `metadata.alert` is
   * which alert; `recipients` is how many messages were accepted and
   * `recipientEmployeeIds` whose - ids, never addresses.
   *
   * `alert.test_requested` is a platform admin pressing Send test alert on
   * Admin -> Alerts; `alert.test_sent` is the scheduler answering it, naming
   * the request rows it answered. Neither is read as state, so a test can
   * never open, close or silence a real alert.
   */
  | "alert.raised"
  | "alert.reminded"
  | "alert.recovered"
  | "alert.test_requested"
  | "alert.test_sent";

export interface AuditEventInput {
  action: AuditAction;
  /** Null means the platform acted, not a person. */
  actorEmployeeId?: string | null;
  /** Null for events with no employee subject - notably login.denied. */
  targetEmployeeId?: string | null;
  moduleKey?: string | null;
  metadata?: Record<string, unknown> | null;
  /**
   * When it happened, for the one writer whose clock is handed to it: the
   * platform alerts read their own rows back to decide whether a reminder is
   * due, and a test moves that clock. Omitted everywhere else, and the
   * database's now() stamps the row as it always has.
   */
  occurredAt?: Date;
}

/**
 * Accepts either the base client or a transaction client, so a caller can write
 * the audit row in the same transaction as the change it describes. A mutation
 * that succeeds without its audit row should not be possible.
 */
type AuditWriter = Pick<PrismaClient, "auditEvent">;

function auditRow(event: AuditEventInput) {
  return {
    action: event.action,
    actorEmployeeId: event.actorEmployeeId ?? null,
    targetEmployeeId: event.targetEmployeeId ?? null,
    moduleKey: event.moduleKey ?? null,
    metadata:
      event.metadata === undefined || event.metadata === null
        ? undefined
        : (event.metadata as Prisma.InputJsonValue),
    ...(event.occurredAt === undefined ? {} : { occurredAt: event.occurredAt }),
  };
}

export async function writeAuditEvent(
  db: AuditWriter,
  event: AuditEventInput,
): Promise<void> {
  await db.auditEvent.create({ data: auditRow(event) });
}

/**
 * Several rows in one INSERT, same shape and same rules as writeAuditEvent
 * (2026-11-19). For an action that writes one row per item over hundreds of
 * items - the automatic assignment pass on a 334-point station - where a row
 * per round trip is most of the transaction's time. Same transaction rule:
 * pass the transaction client, so the rows commit with the change.
 */
export async function writeAuditEvents(
  db: AuditWriter,
  events: readonly AuditEventInput[],
): Promise<void> {
  if (events.length === 0) return;
  await db.auditEvent.createMany({ data: events.map(auditRow) });
}
