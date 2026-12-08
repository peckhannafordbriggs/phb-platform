import { z } from "zod";

/**
 * What the Settings forms may send (B7.3).
 *
 * Shape only. Whether a project exists, whether a name is already taken and
 * whether a timezone is one PostgreSQL knows are questions the service answers,
 * because they need the database - and a validator that guessed at them would
 * be a second, quieter copy of the rules.
 *
 * IDs are strings, not numbers. `bas_projects.project_id` and
 * `bas_sites.site_id` are PostgreSQL `bigint`, and parsing one through a JS
 * number rounds silently past 2^53. They are carried as strings and converted
 * with `BigInt` at the edge, the same way `parseSiteId` already does.
 */

/** A bigint that arrived as text. Digits only - anything else is not an id. */
const bigintText = z
  .string()
  .trim()
  .regex(/^[0-9]+$/, "That is not a valid id.")
  .max(20);

/**
 * Trimmed, and non-empty AFTER trimming.
 *
 * A name of three spaces passes a naive `min(1)` and then renders as a blank
 * row nobody can click. The transform runs before the length check because Zod
 * applies them in order.
 */
const displayName = z
  .string()
  .trim()
  .min(1, "Enter a name.")
  .max(120, "Names are limited to 120 characters.");

/** Optional free text. An empty string is stored as NULL, not as "". */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => (value.length === 0 ? null : value))
    .nullable()
    .optional();

/**
 * An IANA timezone name, shape-checked here and existence-checked in the
 * service against `pg_timezone_names`.
 *
 * Both halves are needed. This regex accepts `America/Nowhere`, which is not a
 * zone; the database check accepts `EST5EDT`, which is a zone but not one
 * anybody should be storing. Neither alone is the rule.
 *
 * It matters more than it looks. `bas_sites.timezone` is what converts stored
 * UTC back to "what time was it in the building", which is the only frame an
 * occupancy schedule makes sense in. A wrong zone does not error - it shifts
 * every local timestamp on the Point Explorer by a whole number of hours and
 * looks entirely plausible.
 */
const timezone = z
  .string()
  .trim()
  .min(1, "Choose a timezone.")
  .max(64)
  .regex(
    /^[A-Za-z][A-Za-z0-9+_-]*(\/[A-Za-z0-9+_-]+)*$/,
    "That is not an IANA timezone name, e.g. America/New_York.",
  );

export const createProjectSchema = z.object({
  orgId: bigintText,
  name: displayName,
  notes: optionalText(2000),
});

/**
 * Edit carries only what changes. `notes` absent means "leave it"; `notes: null`
 * means "clear it" - which is why `optionalText` is nullable AND optional
 * rather than one or the other.
 */
export const updateProjectSchema = z.object({
  name: displayName.optional(),
  notes: optionalText(2000),
});

export const createBuildingSchema = z.object({
  projectId: bigintText,
  name: displayName,
  timezone,
  address: optionalText(500),
  notes: optionalText(2000),
});

export const updateBuildingSchema = z.object({
  name: displayName.optional(),
  timezone: timezone.optional(),
  address: optionalText(500),
  notes: optionalText(2000),
});

export type CreateProjectInput = z.infer<typeof createProjectSchema>;
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;
export type CreateBuildingInput = z.infer<typeof createBuildingSchema>;
export type UpdateBuildingInput = z.infer<typeof updateBuildingSchema>;

// ---------------------------------------------------------------------------
// Stations (B7.4)
// ---------------------------------------------------------------------------

/**
 * The Niagara station name, and the ONE field in this file that is not trimmed.
 *
 * It appears literally in every oBIX URL and it is case-sensitive:
 * `SpringGroveLabComputer` is the live value, and `springgrovelabcomputer` 404s
 * every request. `.trim()` looks harmless and is not - a trailing space that a
 * person typed is part of what Niagara answers to, or it is not, and this
 * schema is not the place that gets to decide. Whatever was typed is what is
 * stored, and a mismatch shows up as a station that returns nothing rather than
 * as a value silently rewritten here.
 *
 * The length bound and the "not blank" check still apply. Neither alters the
 * value.
 */
const niagaraStationName = z
  .string()
  .min(1, "Enter the Niagara station name.")
  .max(120)
  .refine((v) => v.trim().length > 0, "Enter the Niagara station name.");

/**
 * The oBIX base URL, also stored verbatim.
 *
 * The live value is `https://196.1.1.213` with NO trailing slash. Adding one
 * produces `//obix` in every URL the collector builds. A trailing slash the
 * person typed is left alone for the same reason - this is not the layer that
 * knows how the collector concatenates.
 */
const baseUrl = z
  .string()
  .trim()
  .min(1, "Enter the station address.")
  .max(500)
  .refine(
    (v) => /^https?:\/\//i.test(v),
    "The address must start with http:// or https://.",
  );

/**
 * SHA-256 of the TLS certificate: 64 hex characters.
 *
 * Normalised, unlike the two above, and the difference is the point. A
 * fingerprint is a number written in hex, so `AB:CD` and `abcd` are the same
 * number - colons and case are presentation. Workbench and openssl each print
 * it their own way, and someone pasting from either should not have to know
 * which. The station name and the URL are identifiers whose exact bytes matter;
 * this is a value whose bytes do not.
 */
const tlsSha256 = z
  .string()
  .trim()
  .transform((v) => v.replace(/[\s:]/g, "").toLowerCase())
  .refine(
    (v) => v.length === 0 || /^[0-9a-f]{64}$/.test(v),
    "A certificate fingerprint is 64 hex characters. Colons are ignored.",
  )
  .transform((v) => (v.length === 0 ? null : v))
  .nullable()
  .optional();

const connectionMode = z.enum(["direct", "via_parent"]);

/**
 * The form requires what the shape implies; the DATABASE deliberately does not.
 *
 * B7.1 allows `via_parent` with no parent, because that is exactly what a JACE
 * linked in Workbench and not yet labelled here looks like, and B7.2 renders it
 * amber as "discovered, unassigned". A CHECK constraint enforcing this would
 * make those rows impossible to store, which would hide the very thing the
 * amber exists to surface.
 *
 * So it is enforced HERE, on the way in through a form, and nowhere else. A row
 * that arrives any other way is allowed to be incomplete and is shown as such.
 */
function requireModeFields<T extends {
  connectionMode: "direct" | "via_parent";
  baseUrl?: string | null;
  parentStationId?: string | null;
}>(value: T, ctx: z.RefinementCtx): void {
  if (value.connectionMode === "direct") {
    if (value.baseUrl === undefined || value.baseUrl === null || value.baseUrl === "") {
      ctx.addIssue({
        code: "custom",
        path: ["baseUrl"],
        message: "A direct station needs an address.",
      });
    }
  } else if (
    value.parentStationId === undefined ||
    value.parentStationId === null ||
    value.parentStationId === ""
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["parentStationId"],
      message: "Choose the station that imports this one's history.",
    });
  }
}

export const createStationSchema = z
  .object({
    siteId: bigintText,
    niagaraStationName,
    displayName: optionalText(120),
    connectionMode,
    baseUrl: baseUrl.nullable().optional(),
    parentStationId: bigintText.nullable().optional(),
    tlsSha256,
    notes: optionalText(2000),
    /** Optional at creation - a station can be registered before anyone has the login. */
    username: optionalText(200),
    password: z.string().min(1).max(1000).nullable().optional(),
  })
  .superRefine(requireModeFields);

export const updateStationSchema = z
  .object({
    niagaraStationName: niagaraStationName.optional(),
    displayName: optionalText(120),
    connectionMode: connectionMode.optional(),
    baseUrl: baseUrl.nullable().optional(),
    parentStationId: bigintText.nullable().optional(),
    tlsSha256,
    notes: optionalText(2000),
    isActive: z.boolean().optional(),
    /**
     * The history capacity assumed for this station's points whose own
     * capacity is not entered (2026-11-20). Niagara's default is 500; the
     * CHECK on the column holds the same bounds.
     */
    assumedCapacity: z
      .number({ message: "Enter the assumed capacity as a whole number of records." })
      .int("Enter the assumed capacity as a whole number of records.")
      .min(1, "The assumed capacity must be at least 1 record.")
      .max(1_000_000, "The assumed capacity can be at most 1,000,000 records.")
      .optional(),
  });

/**
 * Setting a credential. Its own route and its own schema, because it is the one
 * payload in this file that carries a secret.
 *
 * `password` is required here - this endpoint exists to replace it. Clearing a
 * credential is DELETE on the same path, which is a different intent and should
 * not be spelled as an empty string somebody might submit by accident.
 */
export const setCredentialSchema = z.object({
  username: z.string().trim().min(1, "Enter the username.").max(200),
  password: z.string().min(1, "Enter the password.").max(1000),
});

/**
 * A person's label for a point (B8.4). Trimmed; blank becomes NULL, because
 * "no label" has exactly one spelling and the database refuses the others
 * (`bas_points_label_not_blank`). Same length cap as every other name here.
 */
const pointLabel = z
  .string()
  .trim()
  .max(120, "Labels are limited to 120 characters.")
  .transform((value) => (value.length === 0 ? null : value))
  .nullable();

/**
 * A role key as the vocabulary spells it: `zone_temp`, `supply_air_temp_sp`.
 * Shape only - whether it is IN bas_point_roles is the service's question,
 * because the vocabulary is a table. `null` clears the role back to "nobody
 * has looked".
 */
const pointRole = z
  .string()
  .trim()
  .min(1, "Choose a role.")
  .max(64)
  .regex(/^[a-z0-9_]+$/, "That is not a role key.")
  .nullable();

/**
 * What may change on a point: `visible` (B8.3), `label` (B8.4), `role` or
 * `equipmentId` (B8.5). ONE per request, and nothing else.
 *
 * STRICT, so a key this schema does not name is refused rather than dropped.
 * There is no `isActive` here and there must not be: turning collection off is
 * permanent in effect, and it does not belong on the same payload as a
 * cosmetic checkbox or a name. Before B8.4 an unknown key was silently
 * stripped; now it is a 422, which is the answer a caller that tried to reach
 * `is_active` should get. Nor is the oBIX key (`niagara_history_name`) here:
 * it goes into the collector's URL verbatim and editing it stops the point
 * collecting.
 *
 * One field per request keeps one audit row per change. A body that carries
 * two is refused, not half-applied. The bulk endpoint is the one place a role
 * and an equipment travel together, because accepting a suggestion is one
 * human action on both - see bulkClassifySchema.
 */
export const updatePointSchema = z
  .object({
    visible: z.boolean().optional(),
    label: pointLabel.optional(),
    role: pointRole.optional(),
    equipmentId: bigintText.nullable().optional(),
  })
  .strict()
  .refine(
    (value) =>
      [value.visible, value.label, value.role, value.equipmentId].filter(
        (field) => field !== undefined,
      ).length === 1,
    { message: "Send exactly one of visible, label, role or equipmentId per request." },
  );

/**
 * A bulk classification (B8.5): a selection of points, and a role and/or an
 * equipment to set on every one of them. A key PRESENT with `null` clears
 * that field; a key ABSENT leaves it alone. At least one of the two must be
 * present, or the request asks for nothing.
 *
 * STRICT like the single-point schema, for the same reason: `isActive` and
 * `visible` are not here, and a bulk path that could reach `is_active` would
 * be a way to stop collecting a whole station in one request.
 *
 * Capped at 500 ids. The office JACE has 26 points and the plan's large site
 * has 600 per project; a selection is one station's list, and 500 is above
 * any station seen while keeping one transaction's work bounded.
 */
export const bulkClassifySchema = z
  .object({
    pointIds: z
      .array(bigintText)
      .min(1, "Select at least one point.")
      .max(500, "Bulk changes are limited to 500 points at a time.")
      .refine((ids) => new Set(ids).size === ids.length, {
        message: "The same point is listed twice.",
      }),
    role: pointRole.optional(),
    equipmentId: bigintText.nullable().optional(),
  })
  .strict()
  .refine((value) => value.role !== undefined || value.equipmentId !== undefined, {
    message: "Send a role, an equipmentId, or both.",
  });

/**
 * Hide or show a selection of points (2026-11-20). One boolean, the same
 * `visible` the single-point PATCH takes, on up to 500 points at once. Strict:
 * no `isActive` - hiding never stops collection, and a bulk path that could
 * reach `is_active` would be the fastest way a station stops being collected.
 */
export const bulkVisibilitySchema = z
  .object({
    pointIds: z
      .array(bigintText)
      .min(1, "Select at least one point.")
      .max(500, "Bulk changes are limited to 500 points at a time.")
      .refine((ids) => new Set(ids).size === ids.length, {
        message: "The same point is listed twice.",
      }),
    visible: z.boolean({ message: "Say whether to show or hide the points." }),
  })
  .strict();

/**
 * "Create N pieces of equipment from name prefixes", confirmed (2026-11-19).
 *
 * Rows by KEY - the equipmentKey the preview derived - with the name and
 * type a person settled on. No point ids: the service derives each row's
 * points again from the station's names, so a request cannot attach a point
 * the preview did not show. `equipType` may be absent only for a row whose
 * name matches existing equipment; the service decides that, and refuses a
 * new row without one. Strict, like every settings payload.
 */
export const equipmentFromNamesSchema = z
  .object({
    rows: z
      .array(
        z
          .object({
            key: z.string().trim().min(1).max(120),
            name: displayName,
            equipType: z.string().trim().min(1).max(64).nullable().optional(),
          })
          .strict(),
      )
      .min(1, "Choose at least one row.")
      .max(500, "At most 500 pieces of equipment at a time.")
      .refine((rows) => new Set(rows.map((r) => r.key)).size === rows.length, {
        message: "The same row is listed twice.",
      }),
  })
  .strict();

/**
 * One renamed-history pair (2026-12-02): the old point, no longer reported,
 * and the new point the station renamed it to. Ids only - the service checks
 * that the rule proposes this pair on this station right now, and refuses
 * anything else. Strict, like every settings payload; the preview reads the
 * same two ids from the query string through the same schema.
 */
const pointIdText = z.string().regex(/^\d{1,18}$/, "That is not a point id.");
export const renamePairSchema = z
  .object({ oldPointId: pointIdText, newPointId: pointIdText })
  .strict()
  .refine((pair) => pair.oldPointId !== pair.newPointId, { message: "A point cannot be merged with itself." });

/**
 * "Apply all high-confidence suggestions", confirmed (2026-11-19). The
 * selection the preview showed and nothing else: the service recomputes each
 * point's suggestion and refuses one that is no longer high-confidence. 2,000
 * is above any station seen (CEI: 334) and keeps one transaction bounded.
 */
export const applySuggestionsSchema = z
  .object({
    pointIds: z
      .array(bigintText)
      .min(1, "Choose at least one suggestion.")
      .max(2000, "At most 2,000 suggestions at a time.")
      .refine((ids) => new Set(ids).size === ids.length, {
        message: "The same point is listed twice.",
      }),
  })
  .strict();

/**
 * Equipment (B8.5). A name unique within its building, a type from
 * bas_equipment_types, an optional parent on the same building, optional
 * notes - the office VAVs carry their room numbers there ("Serves 130-132").
 * Whether the type exists, the parent is on the same building and the chain
 * does not loop are the service's questions.
 */
export const createEquipmentSchema = z
  .object({
    siteId: bigintText,
    name: displayName,
    equipType: z.string().trim().min(1, "Choose an equipment type.").max(64),
    parentEquipmentId: bigintText.nullable().optional(),
    notes: optionalText(2000),
  })
  .strict();

/**
 * Edit carries only what changes, like updateProjectSchema. `parentEquipmentId`
 * absent means "leave it"; `null` means "no parent" - which is the edit the
 * prompt names: the ten VAVs all point at the RTU, and that has to be settable
 * after the fact.
 */
export const updateEquipmentSchema = z
  .object({
    name: displayName.optional(),
    equipType: z.string().trim().min(1, "Choose an equipment type.").max(64).optional(),
    parentEquipmentId: bigintText.nullable().optional(),
    notes: optionalText(2000),
  })
  .strict()
  .refine(
    (value) =>
      value.name !== undefined ||
      value.equipType !== undefined ||
      value.parentEquipmentId !== undefined ||
      value.notes !== undefined,
    { message: "Nothing to change." },
  );

/**
 * A building's occupied hours (Reports, Phase 2): one range per weekday,
 * ISO numbered, as HH:MM in the building's zone; 24:00 is the end of the
 * day. The whole week is sent at once and replaces what is stored, so a
 * weekday absent from the list is unoccupied.
 */
const clockTime = z
  .string()
  .trim()
  .regex(/^(([01][0-9]|2[0-3]):[0-5][0-9]|24:00)$/, "Enter the time as HH:MM.");

export const siteOccupancySchema = z
  .object({
    days: z
      .array(
        z
          .object({
            weekday: z.number().int().min(1).max(7),
            start: clockTime,
            end: clockTime,
          })
          .strict()
          .refine((d) => d.start < d.end, { message: "The end has to be after the start." }),
      )
      .max(7)
      .refine((days) => new Set(days.map((d) => d.weekday)).size === days.length, {
        message: "A weekday is listed twice.",
      }),
  })
  .strict();

export type SiteOccupancyInput = z.infer<typeof siteOccupancySchema>;

export type CreateStationInput = z.infer<typeof createStationSchema>;
export type UpdateStationInput = z.infer<typeof updateStationSchema>;
export type UpdatePointInput = z.infer<typeof updatePointSchema>;
/** The visibility half of UpdatePointInput, as the service takes it. */
export interface UpdatePointVisibilityInput {
  visible: boolean;
}
/** The label half. `null` clears the label; the screen falls back to Niagara's name. */
export interface UpdatePointLabelInput {
  label: string | null;
}
/** The role half (B8.5). `null` clears the role. */
export interface UpdatePointRoleInput {
  role: string | null;
}
/** The equipment half (B8.5). `null` detaches the point. */
export interface UpdatePointEquipmentInput {
  equipmentId: string | null;
}
export type BulkClassifyInput = z.infer<typeof bulkClassifySchema>;
export type BulkVisibilityInput = z.infer<typeof bulkVisibilitySchema>;
export type EquipmentFromNamesInput = z.infer<typeof equipmentFromNamesSchema>;
export type RenamePairInput = z.infer<typeof renamePairSchema>;
export type ApplySuggestionsInput = z.infer<typeof applySuggestionsSchema>;
export type CreateEquipmentInput = z.infer<typeof createEquipmentSchema>;
export type UpdateEquipmentInput = z.infer<typeof updateEquipmentSchema>;
export type SetCredentialInput = z.infer<typeof setCredentialSchema>;

// ---------------------------------------------------------------------------
// The Settings tree's filters (B7.6), read from the query string
// ---------------------------------------------------------------------------

/**
 * Tolerant, like readFilters in app/(modules)/bas/filters.ts and for the same
 * reason: these arrive from a URL a person may have edited or a bookmark from
 * an older build. An unrecognised `mode` means "no mode filter", not a 422 -
 * refusing to render the screen because one query parameter is stale would be
 * a worse answer than showing it unfiltered.
 *
 * The search term is capped. It goes into an ILIKE, and there is no sensible
 * reason for a 4KB one.
 */
export const settingsQuerySchema = z.object({
  q: z.string().trim().max(200).catch("").default(""),
  mode: z
    .enum(["direct", "via_parent", "unconfigured"])
    .nullable()
    .catch(null)
    .default(null),
  state: z
    .enum(["collecting", "stale", "never"])
    .nullable()
    .catch(null)
    .default(null),
  cred: z.enum(["set", "unset"]).nullable().catch(null).default(null),
});
