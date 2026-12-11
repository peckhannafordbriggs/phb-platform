# BAS module — what is built

A record of the Building Automation module as it stands. Companion to
`08-bas-and-niagara.md`, which explains *why* it is shaped this way; this one
says *what exists*.

Failure modes are in `runbook.md` under *BAS — Building Automation module*.

B7's plan, as written before it was built, is `docs/B7_settings_and_hierarchy_plan.md`.
B8's is `docs/B8_point_management_plan.md`; B8.1 (the schema), B8.2 (the
Points list), B8.3 (show/hide), B8.4 (labels) and B8.5 (roles, equipment,
bulk assign and suggestions) are built; B8.6 is not started.

**Last updated:** 17 September 2026 — a third pass. Every figure in it was read
from the repositories, the git logs, the live database or the live stations on
that day, and it **agrees with `phb-bas/bas-collector/ProjectStatus.md`**, which
is the pipeline's own record written the same day from the same sources. Where
the two documents describe the same event they carry the same number; where an
earlier version of this document had a different number, the correction is
noted rather than silently applied. The previous pass (8 September) described
one JACE, synthetic data, three outages and a module with nothing setting
`equipment_id`. None of that is true now.

---

## Two repositories, one system

**This document describes the whole BAS system, which spans two repositories.**
Read that before checking any claim in it, because which repository a claim falls
under decides where to look and what can hold it to account.

| | Owns | Where |
|---|---|---|
| **`phb-platform`** (this repo) | The `bas_*` schema and migrations, the API routes, the Building Automation module and its five screens, the module guard, the BAS tests, the verification tooling — `bas-import`, `bas-checksum`, `bas-verify-import`, `bas-health-oracle`, `bas-tables` — and these docs | `prisma/migrations/`, `app/(modules)/bas/`, `app/api/modules/bas/`, `lib/modules/bas/`, `tests/bas-*.test.ts`, `scripts/bas-*.ts`, `docs/` |
| **`phb-bas`** | `bas-collector` — the Python collector, `healthcheck.py`, `Backup-BasDatabase.ps1`, `Test-BasRestore.ps1`, `setup_backup_role.sql`, `Install-BasTasks.ps1`, its tests — plus `bas-db` (retired), `bas-mcp` and `bas-grafana` | those directories at the repo root, checked out locally with `C:\dev` **as** the repository root |

**This is the module's view. The pipeline's view is
`phb-bas/bas-collector/ProjectStatus.md`.** Each points at the other rather than
restating it: what the collector does on a pass, what the office building's
points are and what was found in them, and the operational record of the
collector host are there; the schema, the screens, the API and the platform's
tests are here. The outage and backup records appear in both because both
repositories are implicated in them, and the figures are identical by
construction.

**The database is the seam, and it is the only one.** The collector knows Niagara
and nothing about the platform. The platform knows the schema and nothing about
Niagara. Neither can break the other except through the database — which is the
property that makes them separately deployable, and, as the backup incident
below shows, also the place where a shared setting couples them without anyone
noticing.

**Neither repository's tests can exercise the other.** `npm test` here covers the
schema, the module and the tooling, and reaches none of the collector, the
dashboards, the MCP server or the backups. The reverse holds too. So a claim in
this document is checkable in `phb-platform`, checkable in `phb-bas`, or
checkable in neither because it is about the JACE, the network or an operational
event — and it is worth knowing which before going looking.

Everything below that belongs to the other side is labelled, either in a repo
column or inline as **(phb-bas)**. Nothing in this document should send a reader
hunting through `phb-platform` for a file that was never in it.

---

## In one paragraph

Two Niagara stations — a lab JACE and **PH+B's own office building at Steel
Place** — are read over oBIX every fifteen minutes by a small Python collector
and written into the platform's PostgreSQL database, where they are kept
permanently. Thirty-nine histories in all, thirty collected: the office has 26
real points and history back to February 2024, attached to one rooftop unit and
ten VAVs (11 equipment rows, `bas_point_links` still empty); the lab has four
synthetic ones. The platform's Building Automation module reads that data in
five tabs; Grafana and Claude Desktop read the same tables. Nothing
is installed on either controller, the account used to read them cannot write
back, and the collector reads its station list and logins from the platform
database, entered through the module's own Settings tab.

---

## The pieces

| Piece | Repo | Where it lives | What it does |
|---|---|---|---|
| **PHBoffice** | — | PHB Steel Place, `10.228.100.210`, Niagara **4.10.0.154** | PH+B's own office. One rooftop unit, ten VAVs. 26 active points, history to 21 Feb 2024 |
| **SpringGroveLabComputer** | — | the lab, `196.1.1.213`, Niagara 4.15.4.24 | Four synthetic points logged every 5 min, 41.6 h buffer. Not PH+B's asset |
| **`bas_collector` Niagara account** | — | on each station | Read-only, `HTTPBasicScheme`. The only thing added to a JACE |
| **Collector** | `phb-bas` | `bas-collector/` | Python. Reads oBIX every 15 min, writes to Postgres. Stations and logins from the database |
| **`bas_*` tables** | `phb-platform` | `prisma/migrations/`, live in the platform database | 14 tables, 6 views, 20 CHECK constraints, 3 triggers. Permanent |
| **Building Automation module** | `phb-platform` | `app/(modules)/bas/`, `app/api/modules/bas/` | Five tabs behind the platform's own login and grants |
| **Grafana dashboards** | `phb-bas` | `bas-grafana/`, served at `localhost:3001` | Second view onto the same data. Development and verification tool, not a deliverable |
| **`bas-mcp`** | `phb-bas` | `bas-mcp/` | Lets Claude Desktop query the data, read-only. Superseded by B5 when that ships |
| **Nightly backup** | `phb-bas` | `bas-collector/Backup-BasDatabase.ps1`, 02:15 to OneDrive, as `bas_backup` | Load-bearing — see *The backup incident* |

Paths are relative to the repository named beside them. A dash means the piece
is in neither repository, because it is a fact about a building rather than a
file. A third station row, `Side`, exists as a `via_parent` placeholder under
PHBoffice in a project called Liberty; it was created through the Settings tab
on 17 September at 10:02 by the module's administrator, has no points and no
login, and was skipped by the collector. **Since 2026-11-20 it is not skipped**:
the collector reads every active via-parent station through its parent, so
`Side` would be looked for as a folder in PHBoffice's history space and fail on
every pass. If it is still registered and is not a real station, mark it
inactive in Settings (or delete it - it has no points). Whether it is staging
for a real building is not recorded.

---

## What is built

| Phase | What | Commit |
|---|---|---|
| **B1** | Twelve tables, six views, the trigger, the data import | `56f2811` (2026-08-21) |
| **B1 tests** | Tests for B1, plus a guard that refuses to run against a stale test database | `92eacfd` (2026-08-21, with B2) |
| **B2** | Module registration, `withBas` guard, tabbed shell | `92eacfd` (2026-08-21) |
| **Three fixes** | Vocabularies into the seed, SQL comments restored, `postinstall` forcing `prisma generate` | `6aa6521` (2026-08-21) |
| **Content verification** | `scripts/bas-checksum.ts`, `npm run bas:verify` — comparison by content, not row counts | `278b723` (2026-08-24, with B3) |
| **B3** | Collection Health screen, time range and building filter | `278b723` (2026-08-24) |
| **Cutover (B6)** | Collector retargeted at the platform database, Grafana and MCP repointed | `abcacf3`, `78776fd` **(phb-bas)**, 2026-08-24 |
| **B4** | Point Explorer, tabbed layout | `e76eba4` (2026-08-24) |
| **Redesign** | Module accent scope, chart accent and chrome, headroom as the hero, the trend zooms | `5235b76` … `752b8af` (2026-08-28) |
| **B7.1** | A project level above buildings, and a place for station credentials | `61336b6` (2026-09-08) |
| **B7.2–B7.4** | The Settings tab, behind a module-admin permission that is **not** platform admin | `1669e63` (2026-09-08) |
| **B7.5–B7.6** | Credential audit gains a username; the BAS filters grow up to the project level | `a409366` (2026-09-09) |
| **B7.5 (collector)** | The collector reads its stations and decrypts its logins from the database; TLS pinned per station | `12bd590` **(phb-bas)**, 2026-09-09 |
| **One station never stops another** | A station with no login is `AWAITING`, amber, no run row; `discover` reads the database too | `09ee0ae` **(phb-bas)**, `37fd2fb` (2026-09-16) |
| **The office JACE** | PHBoffice registered, discovered, first synced, then classified in SQL | 2026-09-16 → 17; the classification has no commit — see *Not built* |
| **Completeness** | A first sync takes everything the station holds; every pass compares the station's count with ours; `add_bas_completeness` | `e15f4bb` **(phb-bas)**, `6e21be2` (2026-09-17) |
| **Measured horizon, visibility, the clock** | The roll horizon measured from a full buffer's span; the verdict read by the view, the screen and the health check; the station's clock offset recorded; `add_bas_measured_horizon_and_visibility` | `2b88ba3` **(phb-bas)**, `09e0041` (2026-09-17) |
| **The backup gets its own role** | `bas_backup`, `BAS_BACKUP_URL`, `.verified` markers, the health check watches freshness | `d77a0cb` **(phb-bas)**, on `fix/backup-role-and-monitoring`, **not yet merged** on 2026-09-17 |
| **Axis precision** | The trend's y-axis chooses round ticks at every zoom, decimals by unit; the stored reading is untouched | `fix/bas-chart-axis-precision` (2026-09-18) |
| **Custom date range** | Point Explorer takes two calendar dates or a year, resolved in the building's zone by PostgreSQL; over 10,000 readings the trend is bucketed with a min–max band and says so; real readings committed as fixtures | `feat/bas-custom-date-range` (2026-09-22) |
| **Value plausibility** | Does the data mean anything: a run of identical readings past a per-kind threshold is flagged, by role, never by a bad-value list; a card on Collection Health and a *Value* column on the Points list; both known dead sensors flagged live, nothing else | `feat/bas-value-plausibility` (2026-09-28), landed from `feat/bas-value-plausibility-reland` (2026-10-01) under the quiet-UI rules |
| **Value kinds on the chart** | The Point Explorer reads the column a point's readings live in, from `data_type`; a boolean point is a stepped line between two labelled states with no numeric axis; string points recognised and left alone | `feat/bas-chart-value-kinds` (2026-10-06) |
| **Readings table and CSV** | A *Chart / Table* toggle on Point Explorer shows the raw rows behind the chart, newest first, paged in SQL, never bucketed; *Download CSV* streams every row in the range with an honest 500,000-row cap; nothing fetched until used | `feat/bas-readings-table` (2026-10-09) |
| **Reports, Phase 1** | A Reports tab: six `bas_*` tables, the spec's twenty questions seeded as the shared library, report definitions with questions, schedule in the building's zone, recipients (owner never a row) and a stored budget; no runs, no jobs, no email, no PDF | `feat/bas-reports-phase-1` (2026-11-10) |
| **Reports, Phase 2** | The engine core: scope, coverage in SQL, the occupancy source, Jim's Step 1 classification, Not Applicable against Not Monitored, four analyses (Data Health, zone comfort, overrides, run outside schedule), fingerprints and New / Still open / Cleared, the roll-up, one narrative call per section under the budget, the HTML template, the Generated sub-tab, the Settings occupied-hours form and a dev script; proven on the office and the lab; no scheduler, PDF or email | `feat/bas-reports-phase-2` (2026-11-10) |
| **Reports, Phase 5** | The remaining thirteen computed questions (VAV, AHU/RTU, hot and chilled water, DX) as pure functions, every number SPEC or CHOSEN in one file; DX applicability by Step 1; the hydronic headline and the DX table on the page; a CI job that builds and prints with the jobs image; the office unchanged | `feat/bas-reports-phase5` (2026-11-16) |

### Test count

**1,343 tests, measured 2026-09-17** on `main` after `09e0041`, of which
515 are in `tests/bas-*.test.ts`. The 10 September figure was
1,272; the growth is completeness and the measured horizon. Every collector suite
*(phb-bas)* is listed under *Tooling*; they are not in this number and cannot be.

---

## The database

**Fourteen** tables under `public` with a `bas_` prefix, managed by Prisma.
Counted from `@@map("bas_*")` in `prisma/schema.prisma`. **Twenty-two since
2026-11-10**: the Reports tab added six (*Reports*, under *The screens*), five
of them platform configuration rather than building data, and its engine two
more, `bas_report_runs` and `bas_report_findings`, both platform-side.

```
bas_orgs
 └── bas_projects                  a job — added by B7.1
      └── bas_sites                a building
           └── bas_stations        a JACE (or a Supervisor). Now three rows
                └── bas_points     one trended value. 39 rows, 30 active
                     └── bas_readings   the numbers. 42,652 on 17 Sep
           └── bas_equipment       RV, VAV-1 … VAV-10 at the office
```

**`bas_projects` sits above buildings**, which is the order the business works
in: a job comes first and the buildings belong to it.

Plus `bas_point_roles` and `bas_equipment_types` (controlled vocabularies, 91 and
25 rows, seeded), `bas_point_links` (empty — see *Classification*),
`bas_station_credentials` (see *Security*), and three operational tables —
`bas_sync_checkpoints`, `bas_ingest_runs`, `bas_data_gaps`.

Six views, all prefixed `bas_v_`. That prefix is **load-bearing**:
`bas_v_data_dictionary` selects objects matching `bas\_%`, so an unprefixed view
would be invisible to it and therefore invisible to the AI.

### What the 17 September migrations added

Two migrations, both on the collector's account of a pass, because the
completeness check found things the schema had no column for:

| Column | Table | What it holds |
|---|---|---|
| `completeness`, `completeness_note`, `completeness_checked_at` | `bas_sync_checkpoints` | `unknown` / `complete` / `backfilling` / `incomplete` (a CHECK), and the comparison as a sentence |
| `station_count`, `station_start`, `station_end`, `held_count` | `bas_sync_checkpoints` | What the station reported and what we hold inside its span, at the last pass |
| `observed_span_s` | `bas_sync_checkpoints` | The station's `end − start`, re-measured every pass. The **current** span, for display |
| `shortest_full_span_s` | `bas_sync_checkpoints` | The **shortest** `observed_span_s` ever recorded while the buffer was full. The guard. Written as `LEAST(existing, new)`, so it only gets shorter (`add_bas_shortest_full_span`, 2026-09-18) |
| `points_incomplete`, `points_backfilling` | `bas_ingest_runs` | A run with any incomplete point is `partial`, never `ok` |
| `clock_offset_s`, `clock_measured_at` | `bas_stations` | Station clock minus host clock, from `/obix/about`. PHBoffice: **+1336 s** |

`bas_v_collection_health` was replaced to carry all of these plus
`measured_horizon_s`, `horizon_s` (measured else configured) and
`horizon_source`, and its `roll_risk` is computed from `horizon_s`. That is what
let a change-of-value point stop reading `roll_horizon_unknown`: it needs only
`capacity` filled in, and once the station reports `count >= capacity` the span
is the horizon. See `WHY-ITS-BUILT-THIS-WAY` § 44 and `runbook.md` → *A BAS run
says `ok` and a point holds nothing*.

Replaced again on 2026-09-18 (`add_bas_shortest_full_span`), and the horizon a
point is judged against changed meaning: `measured_horizon_s` is now the
**shortest** full-buffer span ever observed — `LEAST(shortest_full_span_s,
current span)` — not the latest, and three columns were appended:
`shortest_full_span_s`, `current_full_span_s` and `horizon_state`
(`measured` / `configured` / `not_full` / `unknown`). `roll_risk` gained
`buffer_not_full`: the station reports fewer records than capacity, so nothing
has been overwritten and the point is in no risk figure. The Collection Health
table and the Settings Points list both render the horizon through one
`describeHorizon`, so the three states are named identically on both. See
`WHY-ITS-BUILT-THIS-WAY` § 48 and `runbook.md` → *The roll horizon column shows
two numbers*, *A point reads "Not full yet"*.

### Four invariants

**Point identity is a surrogate key, never a name.** A point renamed in Niagara
becomes a new row rather than silently reinterpreting years of history.

**Every timestamp is UTC.** Local time is display only. There is no way to unwind
a DST bug afterwards. (A station whose *own* clock is wrong is a different
matter, and is recorded rather than corrected — see *Proven in operation*.)

**`bas_readings` carries no names, units or equipment.** Denormalising those
multiplies storage roughly 5× and turns a rename into a billion-row rewrite.

**History names are stored exactly as Niagara returns them**, `$`-hex escapes
included. That string goes into the oBIX URL verbatim.

### `roll_horizon_s` is maintained by a trigger

Not a generated column. Prisma reads `GENERATED ALWAYS AS` as a default it cannot
express and proposes an `ALTER … DROP DEFAULT` that PostgreSQL rejects on a
generated column — which permanently blocks every later migration. Prisma ignores
triggers, so a trigger keeps the value correct and the schema diff empty.

**`schema.prisma` is not the whole schema.** Three triggers, **20** CHECK
constraints (13 in `add_bas_tables`, one each in `add_bas_projects`,
`add_station_tls_and_display_name` and `add_bas_point_label_and_visibility`,
two each in `add_bas_completeness` and `add_bas_inactive_reason`) and the six
views live in the migration SQL. Prisma models columns and indexes; it ignores
constraints and triggers.

---

## The screens

One module, **six** tabs — real routes, not client-side state, so each is
bookmarkable and each guards itself independently. Listed in
`app/(modules)/bas/tabs.ts`, which is the one place that knows they exist. The
module opens on Projects (2026-09-30); Collection Health, which opened it
before, is at `/bas/health`.

**Two of the six are for BAS module admins only: Collection Health
(2026-12-07) and Settings.** Both carry `adminOnly` in the tab list and are
offered by one flag, the grant's `is_module_admin`; both pages call
`requireModuleAdmin` and answer anybody else a bare 404; every route behind
either is wrapped by `withBasSettings`. A BAS user without the flag has four
tabs - Projects, Point Explorer, Analyze, Reports.

### Projects — `/bas`

*Projects* on screen; `dashboard` in code (`dashboard.tsx`, `/api/modules/bas/dashboard`,
`getDashboard`) — renamed on screen the day it shipped, files left alone.
One rounded card per row of `bas_projects`, about three across, wrapping. Each
card: the project's name, big; the age of its newest reading - *newest reading
4 min ago*; and *N buildings · N JACEs*. **The card is the same for every BAS
user.** A project with no collected point shows its counts and no reading
line; one with no building is a card and not a link. Clicking a card opens
Point Explorer with the project set and **no point loaded**
(`?project=<id>&point=none`) — the person picks. The payload carries a
joinless project count beside the cards, and the screen says so in red if
they differ. The cards are filled in six brand colours by creation order —
decorative only, no red, no maroon. `runbook.md` → *The BAS module opens on
Projects*.

**No card carries an at-risk figure (2026-12-10).** Until then a module
admin's card led with *No points at risk* or *N points at risk* in a maroon
mark, and from 2026-12-07 `/api/modules/bas/dashboard` answered in two shapes
so that nobody else was sent it. By the owner's decision the figure is on
Collection Health alone. The route sends one answer (`BasDashboard`: name,
counts, `newestReading: { minutesAgo }` per project); `getDashboard` no
longer reads the health view; `narrowDashboard`, `NarrowBasDashboard` and the
cards' *history size unknown* line are gone.

**A stale reading is marked.** Once a project's newest reading is more than
60 minutes old the line becomes *No new readings for 2 h 5 min* in the maroon
mark, white-edged so it reads on every fill. Sixty is the collector-silent
alert's number, imported from `lib/alerts/thresholds.ts`
(`NEWEST_READING_STALE_AFTER_MINUTES` in `lib/home/bas-figure.ts`).
`runbook.md` → *A Projects card says "No new readings for …" in a maroon box,
or the Home card's age is boxed*; `WHY-ITS-BUILT-THIS-WAY.md` §§ 105 and 110;
`tests/bas-collection-health-admin-only.test.tsx`.

### Collection Health — `/bas/health`

**Module admins only since 2026-12-07.** It is an operator's screen and the
module admins are who can act on it. The tab is `adminOnly`, the page is
`requireModuleAdmin` and a 404 exactly as `/bas/settings`, and the one route
the screen fetches, `/api/modules/bas/collection-health`, is wrapped by
`withBasSettings` and refuses anybody else before it reads the query string.
No permission, role, table or migration was added. Nothing below changed for
a module admin. Home (`getHomeData` in `lib/home/service.ts`) no longer
calls the service function `getCollectionHealth`: since 2026-12-10 it runs
two one-statement reads of its own, in `lib/modules/bas/home-reads.ts`. Home's
*Building Automation* card is the same for every BAS user since 2026-12-10:
the newest reading's age and nothing about risk (`basFreshnessFigure`),
boxed in maroon once it is over an hour old. Home's *new data gaps* line
still follows the flag and is not built for anyone else. The switch that grants the flag reads *Module
admin: Settings and Collection Health* on Building Automation's card in
*Admin → Employees*.

In render order:

| | What |
|---|---|
| **Hero tile** | Points at risk, with headroom — *how long until data starts being lost* — as its badge and the per-point risk breakdown behind it. Any check that failed sits above it |
| **Run chart** | Records written per collector run, full width |
| **Four tiles** | Active points (with a live *n of m reporting* badge), total readings, unclassified points, time since the newest reading. *Total readings* is an estimate from PostgreSQL's statistics for `bas_readings`, shown as *about 5.8 million*, and is left out - three tiles - when a project, building or JACE is chosen (2026-12-11; `runbook.md` → *Collection Health's Total readings says "about", or the tile is not there*) |
| **Checks line, or cards** | Three checks: the completeness check (17 Sep) — does the platform hold what the station reports holding — the vanished-point check (18 Sep), and the value-plausibility check (built 28 Sep, landed 1 Oct) — has a measured quantity stopped changing. When all pass they are one muted line, *Checks: station counts match · no vanished points · values still changing (17 judged)*. A check that fails is its full card, in its tone, above the hero: *Station count against ours* (red from one `incomplete` point, amber for `backfilling` or `unknown`, each short point by name with both numbers), *No longer reported by the station* (each vanished point by name with its last record), or *Values that have stopped changing* (amber from one flagged point, never red — a flag is "go and look", not a confirmed fault; each point with how long, at what value with its unit symbol, since when, when it was last different and what it read, and the threshold for its kind; which points were not judged and why; the thresholds themselves; hidden points listed and said. `docs/bas-plausibility-verification.md`) |
| **Tables** | Per-point status — with a *Completeness* column, the unit as its symbol and a *measured* mark on the roll horizon — recent collector runs, recorded data gaps. Every one scrolls in the same seven-row box with a sticky header and its row count in the heading |

**Why the checks are always rendered, as a line when green (30 Sep).** The
completeness check spent a day writing verdicts to a column nothing read —
which is the 28 August failure again, gaps recorded correctly and unread. A
card that only appeared when something was wrong could not be told apart from
a check that had stopped running. So both checks were always-rendered cards,
and now they are always-rendered as one line when they pass and as the full
card when they fail: the same proof at one-tenth the height. `evaluateChecks`
is the one place either verdict is decided, and *pass* is stricter than
*green* — a filtered zero over vanished points elsewhere fails the vanished
check and the card names them.

**The screens stopped narrating themselves the same day.** A label says what
a number is; it no longer explains the feature, justifies the design or
describes the screen's own drawing. The test for every sentence: does it stop
a person misreading a *number* (kept: *a gap means we were not watching, not
that equipment was off* - until 2026-12-07, when it went with every other
sentence under a heading that is the same for every record, the headings
still saying *periods we did not collect*; *reads as a stuck sensor, not a
stable room*) or does
it explain the *UI* (gone: *refreshes every minute while this tab is open*;
*dashed outlines are the gaps the collector recorded*; *a backlog, not a
fault*). Units are symbols everywhere — °F, %, inWC — from one formatter in
`lib/modules/bas/units.ts`, and the stored `unit` column is untouched. The
Home tile led with the state, *No points at risk* or *3 points at risk* in
a maroon mark, until 2026-12-10; it is now the newest reading's age for
everyone, in the same mark once that age is over an hour. Headroom and the
at-risk count are Collection Health's alone. `tests/bas-quiet-ui.test.tsx` drives every quieted element into its
failure state and asserts the loud wording survived.

**Two things here have semantics that must not drift.** Headroom over a partly
unknown set never renders as a bare number — the rule and its reasoning are in
`08`. And *unclassified points* is amber by design: a point with no role is
invisible to role-based questions, which is a backlog item rather than a fault.
`backfilling` is amber for the same reason: a large first sync still paging
resolves itself. `incomplete` is red like `data_lost`, because the only thing
between it and lost is the station's buffer rolling.

Semantic tone lives in one place, `app/(modules)/bas/tone.ts`.

### Point Explorer — `/bas/points`

Point picker, trend chart, and tiles for latest, average, range, readings versus
null records, and distinct values.

**The same for every BAS user, with one sentence that depends on the reader
(2026-12-07).** An empty chart on a preset range used to end *…or check
Collection Health*. A module admin still reads that; anybody else reads *…or
ask a Building Automation module admin*, because Collection Health is not
theirs to open (`NO_READINGS_NEXT_STEP` in `point-explorer.tsx`; the page
passes `canAdminister` from `hasModuleAdmin`). The tiles, the breaks, the
gaps marked on the chart and the *Known data gaps* card do not depend on it.

**Distinct values, not standard deviation**, for judging whether a sensor is
alive. A standard-deviation threshold is unit-dependent and untunable across
buildings — it missed a sensor frozen at 64.5 with σ = 0.08. Distinct-value count
is unit-independent, and it is what found the dead sensor at the office (below).

**The chart breaks across gaps rather than interpolating.** Three mechanisms,
because a break alone reads as a rendering artifact: an inserted null with
`connectNulls={false}`, a shaded band, and a written list of gaps beneath the
chart. See `WHY-ITS-BUILT-THIS-WAY` § 30.

**Drag across the plot to zoom; Reset returns.** The zoom is a domain change,
never a filter on the data, so no zoom can smooth over a gap. **The curve is
`monotone`** for a numeric point, so it never draws a peak the sensor did not
record, and `stepAfter` for a boolean one, so it never slopes between states.
**One point at a time**, so two units never share an axis.

**The y-axis is chosen by the chart, not by Recharts.** Round ticks at every
zoom, a fixed number of decimals by the kind of unit (temperature 1, percent 0,
pressure 2, otherwise 2), one more in the tooltip, and a gutter sized to the
widest label. The readings themselves are float32 as Niagara sent them and are
rounded nowhere but the label. `runbook.md` → *The trend chart's y-axis prints
long decimals*; `WHY-ITS-BUILT-THIS-WAY` § 50.

**A custom date range, resolved in the building's zone (2026-09-22).** Two
date inputs beside the presets, and a button per calendar year that holds
readings. The dates go to PostgreSQL as text and come back as instants against
`bas_sites.timezone`, end exclusive: a single day is the whole day, and the day
the clocks change is 23 or 25 hours long. **Up to 10,000 readings are drawn
raw** — a measured cap, table in `lib/modules/bas/range.ts` — and past that the
trend is bucketed and drawn as an average line with a lowest-to-highest band,
under a sentence on the chart that says so. A range with no readings names the
nearest data instead of drawing an empty chart; one that starts before the
first reading says where the data begins; `bas_data_gaps` rows are outlined on
the chart. The office station's clock offset is stated, not corrected.
`runbook.md` → *The trend chart says "Averaged to one point per …"*, *Which
time zone a Point Explorer date range is in*; `WHY-ITS-BUILT-THIS-WAY` § 53.

**The chart knows which kind of value it is drawing (2026-10-06).** The
service reads the value column the point's `data_type` names - the
collector's declaration from the oBIX record prototype, which agrees with the
populated column on every live point - and carries `valueKind` and, for a
boolean, two `states` words to the browser. A **boolean point** is a stepped
line between two labelled states (Occupied / Unoccupied, Enabled / Disabled,
Alarm / Normal, On / Off, or True / False), its y-axis is those two words and
nothing else, and the tooltip and Latest tile say the word. The reading
travels as 1 or 0, so the break, bucket, custom-range and zoom code is shared;
a bucketed boolean reads as a share of readings. Numeric points are unchanged.
**String and enum points are recognised and otherwise untouched**, pending a
look at the evidence. `lib/modules/bas/value-kind.ts`; `runbook.md` → *A
boolean point's chart is empty, or its axis reads On / Off*;
`WHY-ITS-BUILT-THIS-WAY` § 63.

**The raw readings behind the chart, as a table and as a file (2026-10-09).**
A *Chart / Table* toggle at the right of the trend panel's heading, and a
*Download CSV* button beside it. The table is the stored rows for the same
point over the same two instants the chart's response carries — newest first,
200 a page, `count(*)` and a `LIMIT / OFFSET` slice in SQL — with the count in
the heading and a pager under the rows. A boolean point's rows are its state
words; a numeric row is the stored value whole with the unit symbol; a
timestamp is the tooltip's format in the building's zone with the exact
instant as its title. **It is never bucketed**: it is served by
`lib/modules/bas/readings.ts`, a separate path that imports nothing from the
chart's downsampler, and a test holds every page of the real `points_RoomT`
fixture against the file while the chart draws averages. The CSV is every
row in the range, streamed in keyset chunks, capped at 500,000 rows with the
shortfall said out loud in the warning tone. **Nothing is fetched until the
toggle or the button is used.** `runbook.md` → *The readings table and the
chart disagree, or a CSV export says it was cut*; `WHY-ITS-BUILT-THIS-WAY`
§ 64.

### Analyze — `/bas/analyze` (B5, 2026-09-21)

A question in plain English; one `SELECT` written by the model; the answer
beside **what was actually queried**. The BAS grant is enough — the tab reads
what the other tabs read and nothing more.

**The section is a dropdown, closed by default (2026-12-10).** Its header is
a button - *What was actually queried* - and beside it, in amber, a few words
for every warning inside: *18 gaps, 971.8 hours with no readings · results
cut off at 200 rows*. Nothing beside it means nothing inside is a warning.
Open or closed is per answer and is not remembered. One answer starts open:
the fixed sentence written when no summary could be written (*…Read the
table directly.*), because the table it points to is inside the section. The
answer, the *No data matched* label and the no-query label are outside the
fold. `runbook.md` →
*An Analyze answer shows one line, "What was actually queried", and the gaps
and rows are not on screen*; `WHY-ITS-BUILT-THIS-WAY.md` § 110.

What is inside it for every result that ran (until 2026-12-10 it could not
be collapsed): the
hours of recorded gaps inside the resolved time range (clipped to it, from
`bas_data_gaps`), the points in scope whose roll horizon is unknown, the time
range as resolved, the points and sites by name, what the database holds for
them, and the row count. The SQL itself is not rendered (decision of
2026-09-21; it is in the audit row and the log line). All of it computed by the platform after the
query ran — the model's only contribution to that panel is the time range and
point ids it declared, and both are checked against the database and labelled
where they could not be.

Five kinds of result, rendered from the kind and never from an answer string:
`answered`, `no_data` (zero rows, or one row that is all NULL — the summariser
is never invoked), `clarify`, `cannot_answer` (with every SQL that was tried),
and `not_configured`. One retry at most, said on screen.

**Saved chats and follow-up memory (2026-12-07).** Every answer is saved as
a turn of a chat, private to the person who asked: `bas_analyze_chats` (the
owner, a title that is the first words of the first question, the building
or project) and `bas_analyze_messages` (the question, the answer text, the
query, and the result as displayed, rows capped at 200 and 256,000 bytes).
A panel at the left of the tab lists the person's chats, newest first;
reopening one reads rows and nothing else - no model call, no query.
A follow-up sends its chat's id, and the server gives the planner the
newest earlier turns of that chat alone, as question, answer text and
query - never rows - within 8 turns and 12,000 bytes. This replaced the
`sessionStorage` thread and the browser-sent `priorTurns` of 2026-10-09.
`chats.ts` is the store (and cannot reach the model), `history.ts` the
window, `ask.ts` the one place the two meet the question service. Both
tables are withheld from `bas_analyze` and `bas_collector` and left out of
`bas_v_data_dictionary`. A sixth kind of result, `from_prior` (an answer
from an earlier answer's words), has existed since 2026-10-09.
`docs/bas-analyze-chats-verification.md` is the record.

`lib/modules/bas/analyze/`: `sql-guard.ts` (tokenizer, one SELECT only),
`role.ts` (the allowlist, shared by the setup script and the refusal tests),
`pool.ts` (READ ONLY transaction, cursor, extended protocol, timeout, row
cap), `provenance.ts`, `schema-context.ts` (built from
`bas_v_data_dictionary` plus live counts), `planner.ts` (the Anthropic calls),
`service.ts` (the order of operations), `rate-limit.ts`. Tests:
`tests/bas-analyze-*.test.ts`, 74 of them, against the real test database
through a throwaway copy of the role.

Verified live on 2026-09-21 with the real model over the PHBoffice and Spring
Grove data — `docs/bas-b5-verification.md` has every result verbatim. The
live runs found three faults the scripted tests could not (a widening rule
keyed on the wrong thing, an undeclared period beside `now() - interval`, a
30-day average from ten days of readings), and each became a platform rule:
`periodUndeclared` and `coverageShortfall` on every result, both amber.

**Not yet:** production wiring of the two variables into Key Vault, and the
role on the Azure database.

### Settings — `/bas/settings`

**B7.2–B7.6, shipped.** What gets collected: projects, buildings, stations and
their credentials, created and edited through the UI. Behind
`requireModuleAdmin('bas')`, which is **not** the platform admin flag —
`module_grants.is_module_admin` carries administrative rights over exactly one
module, and denies with 404 rather than 403. One employee holds it.

Why the separate permission: viewing building data and changing what gets
collected are different privileges. A misconfigured station stops collection
silently, and silent is the failure mode this module is built against. Putting
it behind the platform admin flag would have handed the employee directory to
whoever adds a building. See `WHY-ITS-BUILT-THIS-WAY` § 37.

**Credentials are write-only.** A station's Niagara login is encrypted with
AES-256-GCM under `BAS_CREDENTIAL_KEY` into `bas_station_credentials`, written
through `PUT /stations/{id}/credential`, and **never returned by any route**: the
settings query selects the username and `updated_at` and not the ciphertext,
with a comment saying a column never selected cannot be leaked by a later change
to the serialiser. The collector *(phb-bas)* decrypts with the same key; the
cross-language round trip is asserted by its `test_targets.py` against this
repository's `credentials.ts`. The `bas_v_data_dictionary` view — which feeds an
LLM prompt — excludes the credentials table by name.

**Every settings write records an audit event**, `bas.project_created`,
`bas.building_created`, `bas.station_created`, `bas.credential_set` and their
updates and deletes, with the actor. That is how the `Side` station row above
was explained in two queries.

**Points (B8.2).** Expanding a station lists its points, read-only: label,
Niagara name (the oBIX key, in full), the station's own name for the history,
role, equipment, collected, completeness and visible. Loaded on expansion from
`GET /settings/stations/{id}/points`, not with the tree; the count on the
station row is a correlated `count(*)` on `bas_points` alone, so it is right
whether or not anyone expands. **Points that are not collected are listed**,
with why beside them in plain words from `bas_points.inactive_reason` — five
values, closed by a CHECK, and a second CHECK that forces it NULL on any point
that is on. `Global_Alarm` reads as *alarm history* and never as a system log:
it is building data waiting for a table of its own. A NULL reads "reason not
recorded"; the platform never derives one from the name.
The list has the same kind of guard the tree has: `rendered` from the joined
query against `inDatabase` from a count with no joins, and a red banner when
they disagree. Nothing filters this list on `is_visible`, deliberately: a
hidden point has to be somewhere it can be shown again.

**Show/hide (B8.3, 18 September).** The *Shown* checkbox on that list is the
one editable thing on a point. It PATCHes `/settings/points/{id}` with
`{ visible }` - a schema with one field and no `isActive`, ever - writes
`is_visible` alone, and records `bas.point_visibility_changed` with
`collected: true` beside it. A hidden point leaves the Point Explorer picker
(a bookmark to one is told it is hidden, not gone) and the Collection Health
table, and **nothing else**: it stays in every risk figure, every
completeness count and the unfiltered comparison, and the screen says so with
the B7.6 sentence extended - *"No points at risk are listed in the table
below, but 1 hidden point is at risk."* Tested by hiding the only at-risk
point in a building and asserting the screen does not read as all clear;
adding `is_visible` to a risk `FILTER` fails it. `is_visible` is in none of
the six views; the service joins `bas_points` for it.

**The per-point table scrolls (25 September).** *Per-point collection
status* is capped at about seven rows and scrolls within the panel, the same
`max-h-72 overflow-auto` box with a sticky header that *Recent collector
runs* and *Recorded data gaps* already use, and the count of rows is in the
heading - *Per-point collection status (26)* - because a scroll container
takes the total off the bottom of the list. Every row stays in the DOM and
nothing reads the viewport: the tiles, the hidden-risk sentence, the
reporting ratio and the completeness card are the service's numbers over
every active point, as they were. `tests/bas-health-point-table.test.ts`
proves it with 26 points and fails on any slice of the list. Virtualisation
is the answer at a station with hundreds of points, not a smaller cap;
`runbook.md` → *The per-point table on Collection Health is slow* has the
reference figure to measure against.
**Labels (B8.4, 25 September).** The *Label* cell on the Points list is
editable: click, type, Enter; blank clears. `PATCH /settings/points/{id}`
with `{ label }` - the same route as `{ visible }`, now a strict schema that
takes exactly one of the two and refuses any other key, so a body carrying
`isActive` or `niagaraHistoryName` is a 422 rather than silently stripped.
Trimmed, 120 characters, blank stored as NULL. Audited as
`bas.point_label_changed` with the previous and new label and the oBIX key,
in three sentence shapes (labelled, relabelled, cleared). A point's three
names have a precedence - **label, then Niagara's `display_name`, then the
`niagara_history_name` key** - and the browsing screens show the first that
exists: Point Explorer's picker and selected point, Collection Health's
table, gap list and vanished-points card. Settings shows all three; the key
is what you match against Workbench. The precedence is one SQL fragment,
`shownPointName`, over `COALESCE(p.label, <view>.point_name)`, and a test
fails the build on a bare `point_name` in any SELECT list or ORDER BY. **The
views were not changed**: `point_name` in `bas_v_*` is still Niagara's, for
Grafana, `healthcheck.py` and the model's SQL, though the Analyze catalogue
already preferred the label. Search - the Settings box and a new one on the
Points list - matches all three names, so a name pasted out of Workbench
finds a point the screen calls something else. Every real point has label
NULL, so the fallback is the normal path and `tests/bas-point-label.test.ts`
asserts it first, on every screen, with the fixture's labels all NULL; the
same file asserts the station-name fallback (`bas_stations.display_name` is
NULL on both real stations too). The oBIX key is editable nowhere.

**Points editing (2026-11-10).** Changing a point's display name was not
discoverable: the *Label* cell was an inline editor that looked like text.
Now every row shows its display name - the label, or Niagara's name until
one is set - with a pencil that appears on hover and on focus, and an
unlabelled row says *Add label* beneath the name. The pencil opens a side
drawer for that one point: the display name, the role picker and the
equipment picker the row already had, *Shown* or *Hidden*, and a read-only
line *Niagara name: `<niagara_history_name>`* saying that this is the
collector's key and cannot change. Save writes only what changed, through
the same four single-field `PATCH /settings/points/{id}` requests the row
uses - `{ label }`, `{ role }`, `{ equipmentId }`, `{ visible }` - so the
audit rows are the ones those requests already write
(`bas.point_label_changed`, `bas.point_role_changed`,
`bas.point_equipment_changed`, `bas.point_visibility_changed`); there is no
new endpoint and no new audit action. The row's own role and equipment
pickers, the *Shown* checkbox, bulk assign and the suggestions all stay.
The search box over the Points list is the shared kit's and now matches the
role's name and the equipment's as well as the three names, so *zone temp*
or *RTU-1* finds the points that carry them; the Settings tree's box still
matches the five things it always did. The module's screens moved onto the
shared UI kit the same day (`docs/07-conventions.md` → *UI*): the kit's tab
bar, buttons, dropdowns, segmented strips and search boxes, with every
colour, filter, guard and counting check exactly as before.
`runbook.md` → *How do I rename a point*; `tests/bas-points-drawer.test.tsx`.

**Value plausibility (built 28 September, landed 1 October).** The
third check: a measured quantity whose value has held still past the
threshold for its kind, by role. One phrase on the *Checks:* line when
nothing is flagged, the full amber card when something is (the *Checks
line, or cards* row above). On the Points list, a *Value* column per point -
*Flat 35.0 days at -40.00 °F · threshold 6.0 h for temperature*,
*Changing*, *Too few readings*, or *Not checked* with the reason: *role not
set*, *setpoint*, *status or command point*, *not collected*. *Role not set*
is a label for the row's role picker. `lib/modules/bas/plausibility.ts`;
`docs/bas-plausibility-verification.md`.

**Roles and equipment (B8.5, 1 October).** The *Role* cell is a picker over
the 91 roles in four groups (measurements, setpoints, commands, statuses, from
`is_setpoint` / `is_command` / `is_status`), with the vocabulary's own
`unclassified` in a fifth, "reviewed, not mappable"; *No role* is NULL. The
*Equipment* cell is a picker over the building's equipment with *New
equipment…*, which opens an inline form - name, type from
`bas_equipment_types`, optional parent, optional notes - and attaches the
point on creation. An *Equipment in this building* panel under the list
edits name, type, parent and notes after the fact and deletes equipment
nothing depends on. A selection column with *Select all N shown* (the search
and the three filters - role, equipment, collected - decide what is shown)
feeds a bulk form: role and/or equipment on the selection, confirmed with a
sentence naming the count. A *Suggestion* column shows what a name pattern
would classify a point as, with an *Apply* button, and *Apply all N* in the
toolbar - nothing is written until one of those is clicked; a point with no
confident pattern shows a dash. API: `PATCH /settings/points/{id}` takes
`{ role }` or `{ equipmentId }` under the same strict one-field schema;
`POST /settings/points/bulk` takes `{ pointIds, role?, equipmentId? }`,
all-or-nothing in one transaction, one audit row per point per field;
`GET /settings/vocabularies`, `GET /settings/buildings/{siteId}/equipment`,
`POST /settings/equipment`, `PATCH`/`DELETE /settings/equipment/{id}`. Five
audit actions (`bas.point_role_changed`, `bas.point_equipment_changed`,
`bas.equipment_created/updated/deleted`). The patterns and what "confident"
means for each are in `lib/modules/bas/suggestions.ts`; a role is judged
against the real vocabulary and the point's unit, and ambiguity is silence.
The acceptance test reproduces the office's 17 September SQL classification
through the routes (`tests/bas-office-classification.test.ts`, fixture read
from live). Not changed: the collector, the views, the vocabulary itself.

**A point the station stopped reporting is surfaced (18 September).** Found
while building B8.3: every figure on Collection Health was
`FILTER (WHERE is_active)`, so the collector marking a vanished history
`no_longer_reported` removed it from the at-risk count - a deleted trend made
the dashboard look better. Verified on live in a rolled-back transaction.
Now `pointsNoLongerReported` and `vanished` (name, station, last record) are
in the payload, rendered as an always-present card, amber from one, and
carried into the unfiltered comparison. Not in the at-risk hero: that tile is
about lagging a horizon, and this is about a history that is gone. The four
deliberate reasons stay out. `runbook.md` → *Collection Health says a point
is no longer reported by the station*.

**A history that stopped at the station is its own status, and hidden
automatically (2026-12-07).** Thirteen CEI points with a newest reading from
January, each with a measured buffer of one to four days, each on a station
that still answers for it with nothing newer, read *Data lost* and counted
at risk while losing nothing. The scheduler's point pass now ends with a
step (`lib/modules/bas/auto-hide-stopped.ts`; the rules and every number in
`lib/modules/bas/stopped-points.ts`) that hides such a point with the reason
`stopped_at_station` - newest reading over 30 days old, silence at least 20
measured horizons, and the collector's own record that the station was asked
for that history and answered within a day - and shows it again when a new
reading arrives. A history listed over 30 days that never had a record, with
a station count of zero, is `empty_at_station`. One column,
`bas_points.stopped_since`; no table. Until 2026-12-09 no view changed and
Grafana and `healthcheck.py` went on saying `data_lost`; since then
`bas_v_collection_health.roll_risk` says the two statuses itself (next
entry). The status holds only while the checkpoint's newest record still
equals `stopped_since`; the services read it through one relation,
`HEALTH_AS_SHOWN` (`lib/modules/bas/shown-risk.ts`).
Neither status is in `AT_RISK_ROLL_RISKS`: Collection Health draws *N points
stopped at the station* under the at-risk figure, with the list; Settings →
General shows *N hidden: stopped at the station* per station, and the Points
list filters to them, each with Unhide. A person's show or hide outranks the
step for good, as for duplicate copies. `tests/bas-stopped-points.test.tsx`;
`runbook.md` → *A point was hidden automatically and should not have been*;
`WHY-ITS-BUILT-THIS-WAY.md` § 106.

**"Data lost" needs evidence (2026-12-09).** `roll_risk` said `data_lost`
when the newest record held was older than the station keeps, which is also
true of a change-of-value history that has not changed: `Unit_Status_Mode`,
two hours of measured horizon, read *Data lost* every quiet night with the
collector up to date. `bas_v_collection_health` is replaced by one migration
(`20261209150000_bas_data_lost_needs_evidence`, a view and its comments,
nothing else). `data_lost` now means the collector's record shows an
overwrite it has not collected past - the station's oldest record at the
last check is later than our newest, or a `roll_overwrite` gap row ends
after it (`loss_evidence`). `at_risk` is judged on `seconds_behind`, counted
from the last check that found the collector up to date (`behind_since`),
and no longer becomes `data_lost` by waiting. The headroom badge counts from
the same number. `stopped_at_station` and `empty_at_station` are produced by
the view, so every reader of it - Analyze, the read-only role, Grafana,
`healthcheck.py` - gets the screens' answer. Owned by this repository; no
collector change, no role script re-run. `tests/bas-views.test.ts`;
`runbook.md` → *A point reads "Data lost", or read it every quiet night and
no longer does*; `WHY-ITS-BUILT-THIS-WAY.md` § 109.

### Reports — `/bas/reports` (Phase 1, 2026-11-10)

**What exists.** A tab between Analyze and Collection Health. Opening it
swaps the module's tab bar for a **Reports bar** (2026-11-11): the same kit
component in the same place, one row, never two. Left to right: *Back*,
which returns to the module bar with Projects selected and carries the
query string; *Reports* (`/bas/reports`, the runs - the default when the
tab is opened - and a run at `/bas/reports/generated/<runId>`);
*Scheduled* (`/bas/reports/scheduled`, the definitions, with *New report*
top right, and the editor at `/bas/reports/new` and `/bas/reports/<id>`);
*Questions* (`/bas/reports/library` - the route and the tables keep the
name Library; the screen says Questions everywhere); and *Usage* (an
honest placeholder until Phase 6). `/bas/reports/generated` redirects to
`/bas/reports`, so every older link lands where it did. Until 2026-11-11
these were a second, smaller row of sub-tabs under the module's, named
*Reports*, *Generated*, *Library* and *Usage*. The list is
`app/(modules)/bas/reports/bar.ts`; `tests/bas-reports-ui.test.tsx` holds
the bar, the deep links and Back. The plan is
`docs/bas-reports-tab-plan.md`; the spec it serves is `docs/BAS Health
Report Build Spec.md` (Jim, 27 October 2026). Phase 1 is schema, library,
definitions and screens; the engine is Phase 2, below. **Nothing fires on
its own**: no scheduler, no worker, no email, no PDF. A report activated
today is scheduled - `next_run_at` is computed - and nothing fires until
Phase 3.

**Six tables** (`add_bas_reports`): `bas_report_definitions`,
`bas_report_questions`, `bas_library_questions`, `bas_personal_questions`,
`bas_report_recipients`, `bas_site_occupancy`. Twenty-six CHECK constraints of
their own (`tests/bas-reports-schema.test.ts`). **The owner is never a
recipient row**: the sender adds the owner's address at send time, and the
recipients API refuses the owner's address on the way in and on the way
out. An address outside `phb1899.com` is refused until the client sends
`confirmed: true`, and the audit row (`bas.report_recipient_added`)
carries `isExternal`. **Five of the six are platform-side**, not building
data: they are excluded from `bas_v_data_dictionary` by name, withheld
from `bas_analyze`, withheld from `bas_collector`, and listed as not
moving in `scripts/bas-migrate-to-azure/common.sql`; `bas_site_occupancy`
is building data and visible to all three. `runbook.md` → *Reports (Phase
1)* has the consequence for `phb-bas`'s own read-only role script.

**The shared library** is the spec's twenty questions as rows, kind
`computed`, each with its section, the spec's *Applies to* wording beside
equipment-type keys, the *Points required* column as role-key requirement
groups (`lib/modules/bas/reports/library.ts`), `min_coverage` 0.800, and
`analysis_fn` naming the function Phase 2 implements. One TypeScript
source, installed by the seed and by the migration (`ON CONFLICT DO
NOTHING`), held to each other by `tests/bas-reports-library.test.ts`. Two
presets as data (`presets.ts`): `health_weekly`, all twenty in the
spec's order; `health_daily`, Summary, Space Comfort and Data Health.
**Locked until 2026-11-12, buttons since** - the entry at the end of the
Reports sections says what changed; in Phase 1 a preset report's questions
were materialised into `bas_report_questions` and the question routes
refused to edit them (`preset_locked`), and custom reports took library,
personal (the owner's own, nobody else's) and typed questions one call at
a time.

**The schedule** is a local time of day plus the building's zone; the
instant is derived (`schedule.ts`, pure, used by the editor's preview and
the service alike) and recomputed on activation and on any change to the
clock inputs, never by adding a day to an instant. Four kinds: daily,
every N days from an anchor date, weekly on weekdays, monthly on a day
clamped to the month. `tests/bas-reports-schedule.test.ts` walks the
November 2026 change both ways. **Visibility**: owner or module admin,
everyone else 404, decided in the service per row. State machine: draft →
active ↔ paused; `paused_owner_disabled` is in the CHECK for Phase 3 and
nothing sets it yet. The budget is stored and not enforced. API under
`app/api/modules/bas/reports/**`, every route through `withBas`
(`tests/bas-reports-routes.test.ts` walks them). Not built in Phase 1:
the Settings tab's occupied-hours field (built in Phase 2, below), admin
promotion to the shared library, *Run now*, *History*.

### Reports — Phase 2 (2026-11-10): the engine core

**What exists.** `lib/modules/bas/reports/engine/` turns one definition
and one period end into a stored run: `run.ts` (`executeReportRun`) owns
the sequence, `scope.ts` loads it, `inventory.ts` decides it, `analysis/`
judges it, `compare.ts` and `rollup.ts` summarise it, `narrative.ts` words
it, `render.tsx` draws it. Two more tables (`add_bas_report_runs`):
`bas_report_runs` - status (`queued`, `running`, `succeeded`, `partial`,
`failed`), trigger, period, zone, budget, metered cost and tokens, timing,
`partial_reason`, `error`, the report as JSON and as standalone HTML,
`previous_run_id` - and `bas_report_findings`, one row per finding with
its evidence, fingerprint, state and the run it was first seen in.
Sixteen CHECKs between them (`partial` must carry a reason, `failed` an
error, a finished run a document, a run is never its own previous).
**Both are platform-side**: excluded from `bas_v_data_dictionary`,
withheld from `bas_analyze` and `bas_collector`, not moved by the Azure
script - a run holds the rendered report and the model's sentences, and
the model that answers Analyze questions must not read its own prose back
as data. `runbook.md` → *Reports (Phase 2)*.

**The sequence, in the order the code runs it.**

1. *Scope.* Site → stations (the definition's subset, or all) → equipment
   → active points with roles. Per point: the readings in the period (raw,
   or `date_bin`-bucketed above 20,000), the last reading before the
   period as the carry-in value, the recorded gaps, and **its expected
   interval and coverage by the one rule in `lib/modules/bas/coverage.ts`**
   (2026-12-04; `withCoverage` in `series.ts`), which Point Explorer and
   the trend summary read too. The interval is entered, else measured
   from the period's own readings, else stored. A silence over twice it
   is a break, in which the last reading speaks for one more interval and
   the rest is a hole. A point with no interval holds its value across
   silence, loses only the collector's recorded gaps, and its coverage is
   *not judged*. (Until that day: coverage in SQL by a hold of three
   intervals, from the entered or stored interval only - a point with
   neither was 100% covered across any hole.)
   **A point with more readings than its declared interval allows (1.5×,
   unevenly spaced) logs on change in practice and is treated so
   everywhere**: the office's damper and static points declare 900 s and
   log on change, and the first live run read a 47-hour quiet stretch as
   a hole.
2. *Occupancy per station*, recorded on the report: a trended
   `occupancy_status` point, else `occupancy_cmd`, else the building's
   occupied hours from `bas_site_occupancy` - the new *Occupied hours*
   form on a building's row in Settings, `PUT
   /settings/buildings/{siteId}/occupancy`, module admin, one start and
   end per weekday, audited as `bas.building_occupancy_updated` - else
   none; a question that needs occupancy is then Not Monitored for it.
3. *Data Health first* (q20): offline (an interval trend with no reading
   in the period), stale (last reading more than six intervals, at least
   two hours, before the end), out of physical range (per role and unit,
   `PHYSICAL_RANGES`, under the persistence rule), flat (the plausibility
   thresholds and `MIN_READINGS`, the longest identical run). **Every
   flagged point is excluded from every equipment question.** A
   change-of-value point is never offline or stale for keeping quiet; a
   setpoint, a status or a state point is never judged for flatness.
4. *Classification* (Jim's Step 1) and *applicability*: hydronic from
   plant equipment types or water-side roles, DX from unit type or
   compressor roles, staged heat from the role; reheat and economizer
   sub-types from the roles a VAV or RTU carries. **Not Applicable is
   decided by what the building has** (no unit of the type); **Not
   Monitored by what it trends** (no applicable unit has every required
   group at 80 % coverage or better; the missing groups named, a present
   but short one as *(coverage N %)*). The building-wide missing list is
   what every skipped unit lacks, falling back to the union; a unit's own
   lack is on its own skipped line.
5. *Analysis*, pure functions over sample-and-hold series (`series.ts`):
   q03/q04 zone comfort (percent of occupied minutes within ±2 °F of the
   active setpoint or the heating/cooling pair; Watch past 10 %, Action
   Needed past 50 % or 5 °F; the worst ten with their busiest two-hour
   window), q05 overrides (`occupancy_override`, the one override role
   the vocabulary has), q19 run outside schedule (eight status roles;
   hours and days; Action Needed past twenty hours). The spec's
   persistence rule throughout: 30 minutes in one stretch, or two days of
   more than a spike. Q6-Q18 are decided (NA / NM / could run) and not
   analysed until Phase 5; a question that could run makes the run
   partial and says so.
6. *Comparison*: fingerprint `sha256(question|subject|issue)` with the
   subject `equipment:<id>` or `point:<id>`; New / Still open / Cleared
   against the previous finished run of the same definition; open Action
   Needed items carried forward with their first-seen run and date.
7. *Roll-up*: section status from its findings' priorities, building
   status from the sections; NA and NM never move either.
8. *Narrative*: one `claude-opus-5-5` call per rendered section with the
   findings as a data block, returning only the status sentence and, per
   finding by index, a likely cause (worded as likely) and a next check,
   in the `docs/11` voice; validated against a closed schema; metered at
   the price table in `pricing.ts`; estimated before each call and stopped
   at `budget_usd` with the reason. A declined call leaves the section's
   evidence standing and the run partial.
9. *Render and persist*: `ReportView` is the run's page and, through
   `renderReportHtml`, the standalone HTML on the run; it follows the
   spec's template - point inventory (types found, Not Monitored with the
   missing points, Not Applicable dropped and listed), summary, sections,
   Data Health, Open Items Carried Forward - and **every number on it is
   read from a finding's evidence, never from the prose**.

**Screens.** *Reports*, the Reports bar's first item and the tab's default
view (the *Generated* sub-tab until 2026-11-11), lists runs (status,
period, duration, cost) for the reports the viewer owns or, as a module
admin, all, and
opens one at `/bas/reports/generated/<runId>`. Visibility is the
definition's (owner or module admin, everyone else 404), decided in
`runs-service.ts`. A report with runs could not be deleted
(`report_has_runs`, 409) until 2026-11-20; since then deleting a report
stops its future runs and leaves its runs on the list, labelled *(schedule
deleted)*, and a run goes only by its own Delete, to Recently deleted
(`WHY-ITS-BUILT-THIS-WAY.md` § 94). The dev script `npm run bas:report:run --
--definition <id> --period-end <iso>` is the only trigger; `--as`,
`--no-narrative` and `--fixed-narrative` are its options.

**Tested** with synthetic series (`tests/bas-reports-analysis.test.ts`),
the template and the prompt (`tests/bas-reports-render.test.tsx`), and a
synthetic building run end to end against the real schema
(`tests/bas-reports-engine.test.ts`); and **run on the office and the
lab**, `docs/bas-reports-phase-2-verification.md`. Not built, by the
phase's scope: scheduler, worker, PDF, email, *Run now*, the Usage tab,
Q6-Q18's analyses. `WHY-ITS-BUILT-THIS-WAY.md` §§ 78-79.

**The template under the worker's loader (2026-11-11).** Run 1 on the
development database had failed with `React is not defined`:
`engine/render.tsx` is JSX, and the dev script runs under tsx, whose
esbuild reads this repository's `jsx: "preserve"` (Next's requirement) as
the classic transform - `React.createElement` with no React imported. Next
and vitest both use the automatic runtime, so every in-process test passed
and the fault existed only under the worker. The template names its
runtime in a pragma on line 1 (added the same day, minutes after that run;
every run since has rendered), and `tests/bas-reports-worker-render.test.ts`
now spawns tsx on `scripts/bas-report-render.ts` - the engine's own
`renderReportHtml`, under the worker's loader - holds its HTML byte for
byte to vitest's, and proves it can see the fault by rendering a copy of
the template without the pragma and expecting the stored run's error.
`npm run -s bas:report:render -- <document.json>` renders any run's
`report_json` to HTML by hand. `runbook.md` → *A run failed with "React
is not defined"*.

### Reports — Phase 3 (2026-11-12): the jobs

**What exists.** Reports run unattended. A **scheduler**
(`lib/modules/bas/reports/scheduler.ts`, `scripts/bas-reports-scheduler.ts`,
`npm run bas:reports:scheduler`) runs one pass: for every active definition
whose `next_run_at` has passed it inserts ONE `queued` run - trigger
`scheduled`, the period the definition's window ending at the occurrence
that was due - and advances `next_run_at` in the same transaction on the
locked row, so two passes cannot queue the same occurrence. A definition
that missed several ticks gets one run for the latest occurrence that has
passed, never a backfill (`collapseMissedTicks`, pure, built on Phase 1's
`computeNextRun`; the DST cases are that file's tests and are not
repeated). Before any of that, every active definition whose owner's
account is disabled is moved to `paused_owner_disabled` with the reason on
the new `paused_reason` column and a `bas.report_state_changed` audit row;
a module admin's **transfer of the owner** (`transferReportOwner`,
`PATCH /api/modules/bas/reports/<id>/owner`, the editor's *Transfer to
another owner* control for admins) is what resumes it - that path did not
exist before this phase, and the runbook's SQL workaround is retired.

A **worker** (`lib/modules/bas/reports/worker.ts`,
`scripts/bas-reports-worker.ts`, `npm run bas:reports:worker`) claims the
oldest run that needs one with `FOR UPDATE SKIP LOCKED` - queued, or
running with no heartbeat for ten minutes and a reclaim left - heartbeats
every 30 s, executes the engine through `executeQueuedRun` and goes back
for the next until the queue is empty or its four-minute drain window
closes. A stalled run is reclaimed once (`bas_report_runs.attempts`, 1 → 2,
`started_at` restarted) and failed with a clear error if it stalls again;
the Container Apps scaler counts by the same predicate the claim uses.
**The run row comes first**: the engine was split into `enqueueRun`
(queued row), the claim, and `executeQueuedRun` (reads the period and the
trigger from the row); the dev script's `executeReportRun` is the three in
one call, so the laptop, the worker and the tests are one execution path.

**Two caps** (per report until 2026-11-12; the module's one safety
ceiling since - the entry at the end of the Reports sections). Beside
`budget_usd`, a wall-clock cap `max_minutes` per definition (1 to 25,
default 20; the editor's *Limits* section). The engine reads a deadline
before every question and every narrative call; past it, the questions
still waiting are `not_run` with the time-cap note, the narrative still
waiting is skipped, and the run is `partial` with a reason naming the cap,
the elapsed minutes and exactly what was skipped - on the run's row, on the
Reports list and at the top of the page. Data Health is computed before the
loop and is never the cap's victim. The worker job's replica timeout (30
minutes) is held above the cap plus the drain window by a deploy guard.

**Run now.** Owner or module admin (decided in the service):
`POST /api/modules/bas/reports/<id>/runs` queues a `manual` run with the
period ending now, audited as `bas.report_run_requested`; refused with
`run_in_flight` (409) while a run of that report is queued or running, and
with `report_not_ready` for a report with no questions. The Last run cell
shows the newest run - *Queued just now*, *Running*, then its outcome,
linked to the run page - and both the Scheduled list (while a run is in
flight) and the Reports list reload every ten seconds while visible.
**Since 2026-12-07 the screen has one button for it**, red, at the right of
the bar on Reports and on Scheduled (a button per Scheduled row before): a
list of the reports the person may run, a tick box each, *Run selected (N)*.
`GET /api/modules/bas/reports/run-now` is the list (`listRunnableReports`)
and `POST` the request (`requestRuns`), which is the function above called
once per report, each in its own transaction, answering 200 with what
happened to each - a refusal never undoes another report's start. The same
request is the second half of the editor's *Activate and run now*, one of
two buttons the bar shows after a save of a draft or paused report.

**Infrastructure**, on the `cipWorkerJob` and `dbBackupJob` patterns: in
`infra/main.bicep`, `enableBasReports` (default false), `basReportsImage`
(no placeholder default, passed on the command line) and
`basReportsSchedulerCron` (`*/15 * * * *`, UTC); two jobs,
`basReportsSchedulerJob` (Schedule trigger, 600 s timeout, one retry) and
`basReportsWorkerJob` (Event trigger, a `postgresql` KEDA rule on the
queued-or-stalled count, two executions at most, 1800 s timeout, no retry),
both on the platform's identity with the registry pull and vault read it
already holds - **no new role assignment**. The worker reads `DATABASE-URL`,
`BAS-ASK-DATABASE-URL` and `ANTHROPIC-API-KEY` by reference; the scheduler
only `DATABASE-URL`. One image, `Dockerfile.bas-reports` (Node 24, no
Chromium until Phase 4), built as `bas-reports:<sha>` by `deploy.yml` on
merge and applied to each job once its repository variable
(`AZURE_BAS_REPORTS_SCHEDULER_JOB`, `AZURE_BAS_REPORTS_WORKER_JOB`) is set.
**The worker runs under tsx**, not a compiled build - the same loader as
`bas:report:run` and the one `tests/bas-reports-worker-render.test.ts`
proves the template under (`WHY-ITS-BUILT-THIS-WAY.md` § 80).

**Tested** in `tests/bas-reports-jobs.test.ts` against the real test
database: missed ticks → one run with the next time advanced, and nothing
on the next pass; owner disabled → paused with the reason and resumed by a
transfer (and the transfer refused to a plain owner, to an employee without
the grant, and to a stranger); two workers never claim the same run, with
one row held locked in a transaction while the other claims, and two
simultaneous claims taking two runs; a stalled run reclaimed once then
failed with the error; the time cap → partial naming the cap and the
questions it skipped; Run now refused in flight, refused with no questions,
404 to a stranger, 202 then 409 through the route; the worker end to end in
process; **and both scripts as child processes under tsx** against the same
database. `tests/deploy-guards.test.ts` pins the flag, the parameters, both
jobs, the secrets, the absence of a role assignment, the workflow steps, the
Dockerfile and the three numbers of the time cap. Not built, by the phase's
scope: PDF and email (Phase 4); nothing here makes either harder - a
delivery is a step after `executeQueuedRun` stores the run. `runbook.md` →
*Reports: turning the jobs on*, *Reports: a run is stuck or failed*,
*Reports: the safety ceiling* (*what the caps do* until 2026-11-12).

### Filters

Time range (24 h / 7 d / 30 d, and on Point Explorer a custom `from`/`to`
pair of calendar dates in the building's zone, or a year) and a project →
building → station cascade with "All" at every level. All live in the URL;
`days` and `from`/`to` are alternatives and one helper switches between them.
Filtering happens in the `WHERE` clause, and entitlement and selection are
kept apart and intersected; a site outside the entitlement returns 404,
matching the module guard. Collection Health keeps the three presets: its
range scopes only run history and the screen spans buildings, so there is no
single zone to resolve a calendar date in.

---

### Reports — the questions checklist, the safety ceiling, and a Usage page that reads (2026-11-12)

**What changed.** Three product decisions on the Reports tab, in one
branch (`feat/bas-reports-editor-questions-usage`).

**The editor's Questions section is three tabs over one checklist.** The
segmented control it always had - *Standard weekly*, *Daily critical-site*,
*Custom* - with each tab a checklist and ONE selection behind all three. A
preset's tab lists that preset's questions grouped by section, each with a
box ticked from the shared set, with *section · computed/planner · applies
to* beside it, and its own *Select all* and *Clear* acting on that tab's
questions only; Daily is a subset of Standard, so a tick on one shows on the
other, and switching tabs changes nothing. *Custom* lists My questions with
boxes, the custom questions on this report (kind `inline`, with a *save for
reuse* tick per question and one on the box to type one), and the box
itself. The count at the right of the tab row is the whole set and *Show
selected* lists it in report order. Visible on a new report before any
save. The selection travels whole as `questions` on create and update
(`lib/validation/bas-reports.ts`), the service validates it and stores it
in one order - shared in library order, then personal, then inline
(`resolveSelection`, `writeQuestions`) - and `preset_key` is a label of the
preset whose *Select all* was last used, kept while the shared part matches
(`presetMatching`). Nothing is locked: `preset_locked`, `invalid_reorder`,
`question_not_found`, the per-question routes and the move buttons are
gone. A Phase 1 preset report round-trips through the new save to the same
rows (`tests/bas-reports-routes.test.ts`); the tabs and the shared selection
are `tests/bas-reports-ui.test.tsx`. The Questions page is unchanged.
(The first cut that day was a flat list with four buttons; the tabs
replaced it the same day, and the one selection behind them is what
survived.)

**Settings → Usage, and the ground.** Settings gained a bar of its own on
the Reports bar's shape - *Back · General · Usage*, drawn by the shell in
place of the module tabs, one row, never two: *General*, the screen
Settings always was, and *Usage*, the Reports Usage view at
`/bas/settings/usage` - one component, two routes, the ceiling card
editable because every Settings page is module-admin. Both bars are data
on one shared sub-bar shape (`sub-bar.ts`, the registry `sub-bars.ts`,
`reports/bar.ts`, `settings/bar.ts`), with the longest-prefix routing and
the Back item written once. The Reports bar is unchanged. And the tinted ground on every shell now covers the document:
`.dashboard-ground` is `box-sizing: content-box` with `min-height: 100%`,
because the border-box version stopped 4rem short on any page shorter than
the window (`runbook.md` → *The page background stops short of the
bottom*; `tests/design-tokens.test.ts`). No colour changed.

**One safety ceiling.** `bas_report_settings`, one row
(`bas_reports_safety_ceiling`): `ceiling_usd` (default 10.00, at most
1,000) and `ceiling_minutes` (default and at most 25), `updated_by_id`;
`budget_usd` and `max_minutes` DROPPED from `bas_report_definitions`;
`bas_report_runs.budget_usd` kept as the ceiling in force when the run
executed, stamped at queue time and re-read at execution. Read by
`readSafetyCeiling` (`ceiling.ts`, importable by the jobs), set by
`setSafetyCeiling` (module admin, audited `bas.report_ceiling_changed`),
`GET` / `PATCH /api/modules/bas/reports/ceiling`. The engine's two partial
reasons now read *Safety ceiling of $N reached...* and *Safety ceiling of
N min reached...*. The editor's Limits section is gone and the create /
update APIs answer `400 limits_removed` to `budgetUsd` or `maxMinutes`.
The new table is withheld from `bas_analyze` and `bas_collector`, excluded
from the dictionary, and listed as not moving in the Azure migration
script - every allowlist, as the Phase 1 tables were.

**Usage reads the database.** `lib/modules/bas/reports/usage.ts` over the
finished runs the viewer may see (the runs list's `visibilityWhere`),
counted on the day they finished in New York: totals, the month so far,
spend per day, by report and by building, the ten most expensive runs, a
joinless count, and the ceiling. The page (`reports-usage.tsx`) is built on
`components/ui/Usage.tsx` - the stat tile, the bar chart and the breakdown
table, moved there from Cost Intelligence's `usage-view.tsx`, which now
imports them - with the BAS run-status chip and a *Safety ceiling* card at
the bottom. The range helpers are shared too (`lib/usage/range.ts`). The
bug it replaced: the page was the Phase 1 placeholder, static, saying
*There have been no runs* beside a Reports list showing one;
`tests/bas-reports-usage.test.ts` seeds that run ($0.0397, 4,310 tokens)
and reads it back. `WHY-ITS-BUILT-THIS-WAY.md` § 81; `runbook.md` →
*Reports: the safety ceiling*, *The editor's Questions section is a
checklist*, *The Reports list says there is nothing, or Usage shows zero*.

### Reports — the rendered report, corrected from the first production run (2026-11-12)

**What changed** (`fix/bas-report-rendering`). The first production run of
the office report read *Equipment types found: economizer* and *Required
points found: 0 of 70*, showed Data Health as point / problem / evidence /
since with no cause or action, repeated every Not Monitored question's
missing roles in its section after the inventory had listed them, printed
the spend as *$0.0397 of $2.00* after the per-report budget was gone, and
listed ten points that stopped at the same minute as ten faults.

- **The inventory.** *Equipment types found* lists the types in scope by
  count with the vocabulary's names (`EquipmentTypeFound[]`, from
  `bas_equipment_types.display_name`, loaded in `scope.ts`); a
  *Classification* line carries Jim's Step 1 per unit in words
  (`classificationText`: *DX (by type; compressors not trended) with
  economizer*); the count is labelled *Required point checks met: N of M
  (one check per question per unit it applies to)*. The diagnosis that
  prompted it is `docs/bas-reports-phase-2-verification.md` → *The office
  inventory, traced*: the lookup was right, the office's points lack the
  roles, and most of the missing points are not trended on the JACE at all.
- **Likely cause and recommended action everywhere.** A Data Health row
  carries the model's two sentences on a second line under it, and so does
  each Summary finding; the Data Health evidence cell carries the duration.
  The narrative call is unchanged - one per section, by index, numbers
  final.
- **Collection incidents.** Points on one station whose last readings fall
  within fifteen minutes of each other, three or more, are ONE
  `collection_stopped` finding with the points inside its evidence
  (`IncidentPoint[]`), subject `station:<id>@<minute>`, rendered as a block
  above the Data Health table with the member rows below it; the status,
  the summary, the counts and the narrative see one finding, and the
  narrative is asked to name the causes in order - the device network
  trunk, the histories stopped on the station, the collector. The
  `subject_key` CHECK admits the third shape
  (`bas_report_findings_station_incident`).
- **Severity.** Every Data Health finding stays Watch: the spec is silent
  on a share or a duration, and a test pins the decision until Jim decides
  one (`runbook.md` → *Data Health rolled up to Watch with half the
  building offline*).
- **Repetition and the footer.** A Not Monitored section is its badge and
  one line from `wording.ts` (*Not monitored — needs ...; see Point
  Inventory*), derived from the stored questions so old runs render the
  same way; the footer prints the spend and the run's duration
  (`header.durationMs`) and no limit.

Documents stored before this date render too: their types line is printed
as the words it held, and they have no classification line and no
duration. `tests/bas-reports-render.test.tsx` holds every change above
against the fixture and a pre-change copy of it; the incident is driven
through `dataHealth` in `tests/bas-reports-analysis.test.ts` and end to end
in `tests/bas-reports-engine.test.ts` (*a period after the data stopped*).
`WHY-ITS-BUILT-THIS-WAY.md` § 82.

### Reports — Phase 4, the PDF half (2026-11-13)

**What exists.** A run's report as a PDF, rendered by the worker from the
stored `report_html` with headless Chromium
(`lib/modules/bas/reports/pdf/render.ts`: Playwright, Letter, backgrounds,
the report name and period in the header, *Page N of M* in the footer,
Figtree embedded from `app/fonts`; the browser is in `Dockerfile.bas-reports`
only, with its own launch-and-print check as the `node` user) and stored on
the run as bytea (`bas_report_runs.pdf`, with `pdf_status`, `pdf_error`,
`pdf_bytes`, `pdf_queued_at` and `pdf_rendered_at`, each held to the status
by a CHECK in `20261113090000_bas_report_runs_pdf`). The engine queues the
render as it stores the page; the worker drains queued renders after every
run and once more at the end of an execution (`pdf/jobs.ts`:
`claimNextPdfJob` writes the in-progress failure first and
`renderClaimedPdf` overwrites it with ready, or records why not). A failed
render never changes the run. *Retry PDF* (`retryRunPdf`,
`POST /api/modules/bas/reports/runs/<id>/pdf/retry`, 202, audited as
`bas.report_pdf_retry_requested`) queues a failed render again; the
worker's scaler query counts queued renders so a retry wakes a worker.
`GET /api/modules/bas/reports/runs/<id>/pdf` serves the bytes as
`<report name> <start> to <end>.pdf` under the run's own visibility rule
(`loadRunPdf`, the one read of the bytes); a visible run with no PDF is 409
`pdf_not_available` with the reason. Email is the other half of Phase 4,
built 2026-11-17 (below), and needs the sender app registration to send.

**On screen.** The run page's bar carries *Print* (the browser's dialog
over `PRINT_PAGE_CSS`, the report alone) and a red *Download*
(`reports-run-actions.tsx`, the Freeze Protection pair, in `BasShell`'s new
`actions` slot); the Reports list has a *PDF* column with the state in
words and a *Download* per row, greyed with its reason until the PDF is
ready - *PDF not available for this run — use Re-run* for runs from before
- and *Retry PDF* when a render failed. While a render is queued or in
progress the run page polls every ten seconds.

**The spin guard** (`queue-guards.ts`, shared with the worker): the
scheduler's pass fails a run queued for an hour and never claimed, a run
claimed and lost twice, and a render queued for an hour, each with an error
saying what happened and what to do, so the worker job's scaler count
returns to zero. The scheduler's summary line ends `..., N abandoned`.

**Held by** `tests/bas-reports-pdf.test.ts` (the real Chromium on the
sample document: three pages, header, footer; the queue, the routes, the
CHECKs, the import graph, the `select` rule),
`tests/bas-reports-queue-guards.test.ts` (each guard, the template's own
scaler query before and after, the script), `tests/bas-reports-jobs.test.ts`
(the worker script prints the PDF), `tests/bas-reports-ui.test.tsx` (the
column, the row, the actions slot) and `tests/deploy-guards.test.ts` (the
Dockerfile, CI's browser install, the scaler query). Captures:
`docs/design/bas-reports-pdf/`. `WHY-ITS-BUILT-THIS-WAY.md` § 83;
`runbook.md` → *Reports: the PDF*.

### Reports — every question on the page, in its own words (2026-11-13)

**What changed** (`feat/bas-report-question-layout`). The rendered report
(`lib/modules/bas/reports/engine/render.tsx`, the run page and the PDF
alike) lists each question the report carries inside its section as a
sub-heading in the spec's words - *Q3. What percent of occupied hours did
each zone hold within ±2°F of setpoint?* - with its answer directly beneath:

- the findings it raised this period (the existing rows with evidence,
  likely cause, recommended action and the New / Still open / Cleared
  chips); Q4 is answered by its worst-zones table, Q19 shows its hours
  table above its findings;
- or one factual line when it ran and found nothing, written from numbers
  the analysis now returns and the engine stores in the question's
  `metrics` - `zonesJudged` and `lowestPercentInBand` on `ComfortResult`,
  `judged` and `longestOutside` on `SchedulesResult`, `judged` on the
  overrides and Data Health results: *All 10 zones judged held setpoint for
  at least 95% of occupied hours*, *None of the 11 units judged ran outside
  its schedule for 30 minutes at a stretch or on two days; the most time
  outside was 0.3 h (RV)*, *All 26 points judged were reporting, changing
  and within physical range*;
- or, muted, why it did not run: *Not monitored — this building does not
  trend: airflow; airflow setpoint*, *Not applicable — no hydronic heating
  on this building*, *Not analysed — the analysis for this question is
  built in Phase 5. Its points were checked and it could run. Units it
  would run over: RV*.

Units a question skipped are named under it (*Not judged: VAV-5 (no
setpoint trended)*). The section's badge stays on the section heading; a
Not Monitored section no longer carries a line of its own. The Point
Inventory lost its *Not Monitored* bullets, its *Not Applicable and left
out* line and its *Required point checks met* count - a question table
stood in for the bullets for one commit and went as a duplicate - and
keeps the equipment types, the classification, the coverage line, the
occupancy source and the points in scope; every question is in its
section. `needs` (the spec's Points-required words from the library row
the engine read, `describeRequiredRoles`) is stored on every
`QuestionResult` as the record of what was checked and printed nowhere.
The Summary heads its two
halves with the spec's Q1 and Q2 (`summary.questions`, stored) and names
the findings behind each count. Cleared findings are grouped under the
question they came from; a custom question is its text over its note. The
`Q` prefix is what keeps question numbers apart from the section numbers
(*3. VAV* is a section; *Q3* is a question). Documents stored before this
date render with the library supplying the words, the needs and the
Summary's two questions, and a positive line that says only what the
stored metrics support. The wording is in `wording.ts` (`questionHeading`,
`positiveAnswer`, `notMonitoredLine`, `notApplicableLine`, `notRunLine`,
`skippedLine`; `TIME_CAP_NOTE` moved there so the template and its test
need no engine import), and `h3` joined the print rules' `break-after:
avoid`. The dev script prints the same positive line, and the
required-checks count.

**Held by** `tests/bas-reports-render.test.tsx`: the order of heading and
answer for every outcome, all twenty questions under their headings and
once only, the inventory kept to its building lines, the cleared groups,
the pre-change document, and the stylesheet's colour set unchanged; `tests/bas-reports-pdf.test.ts` holds
the sample document's new page count. Captures:
`docs/design/bas-report-question-layout/`. `WHY-ITS-BUILT-THIS-WAY.md`
§ 84; `runbook.md` → *Every question is a sub-heading on the report, and
what the line under it means*.

### Reports — Phase 5 (2026-11-16): the remaining computed questions

**What exists.** Every one of the twenty questions has an analysis. Q6-Q18
are thirteen pure functions in four files under
`lib/modules/bas/reports/engine/analysis/` - `vav.ts` (Q6 airflow below
80% of setpoint while occupied, Q7 damper at 100% and still off setpoint,
Q8 reheat open above cooling setpoint), `air-handlers.ts` (Q9 DAT held
setpoint, ±1.5 °F modulating and ±4 °F staged DX; Q10 duct static tracked
setpoint; Q11 heating and cooling together; Q12 economizer at minimum with
free cooling available), `hydronic.ts` (Q13 and Q14, one loop function:
supply on setpoint and delta T at its minimum), `dx.ts` (Q15 starts per
sliding hour per stage, Q16 DAT drop with compressors on 15 minutes, Q17
compressors below 55 °F with the economizer shut, Q18 DAT rise with heat on
10 minutes). One shape for all thirteen (`common.ts`): the units the
inventory qualified and an `AnalysisContext` (period, zone, excluded
points, each unit's occupied hours or null, its station's points for
outdoor air) in; findings, skipped units with reasons, and metrics out.
`EQUIPMENT_QUESTIONS` in `analysis/index.ts` is the table `run.ts`
dispatches through; `ANALYSIS_AVAILABILITY` has no `not_built` entry left,
and `NOT_BUILT_NOTE` stays for documents stored before.

**The numbers** are in `analysis/thresholds.ts`, each marked SPEC (the
library text's own figure, used exactly) or CHOSEN (the spec leaves it
open; each with its reason). `CHOSEN_THRESHOLDS` lists the chosen ones and
a test holds the list to the file. `runbook.md` → *Reports: a VAV, air
handler, plant or DX finding looks wrong, or a unit reads "Not judged"*
prints them. Every question raises Watch the moment the spec's persistence
rule is met; what makes Action Needed is per question and chosen.

**What each returns for its one-line answer** - `judged`, and the headline
the line prints when nothing was found: the most hours (Q6-Q8, Q11, Q12,
Q17), the lowest share in band (Q9, Q10), on-target share and average
delta T (Q13, Q14 - also the template's *HWS on target: x% | Avg delta T:
x °F* line under the question), the peak starts (Q15), the lowest average
drop or rise (Q16, Q18). The DX section draws the template's table (Unit |
starts/hr peak | avg DAT drop | avg DAT rise) from Q15, Q16 and Q18's
per-unit metrics (`dxTableRows` in `render.tsx`).

**Hours judged.** Q6 occupied hours (its required points include
occupancy). Q7 occupied hours where the station has an occupancy source,
every hour where it has none, and `metrics.hoursJudged` says which. Q9 and
Q10 while the fan is proven on, less 15 minutes after each start. Q16
after 15 minutes of compressor run and Q18 after 10 of heat, as the spec
says. Q13 and Q14 while the plant is in service (its status, or supply and
return 2 °F apart). Q8, Q11, Q12 and Q17 any hour the condition holds.

**Two applicability changes in `inventory.ts`.** The DX questions (Q15-Q17)
apply to a unit that is DX by its points or by a packaged DX type, and Q18
to one with a heat stage point or a packaged heat type: the library's type
list includes `ahu`, so by type alone a hydronic air handler read the DX
section as Not Monitored on a building with no DX. The office is
unchanged (RV is a rooftop unit). And `align` - the slice-by-slice join of
several series that comfort used privately - moved to `series.ts` with
`slicesWhere`, `slicesMs`, `slicesMean` and `afterFirst`.

**The one place a function asks for more than the library row.** Q12
needs a call for cooling (a cooling valve, compressor or cooling stage on
the unit) to tell an economizer at minimum in its deadband, which is
right, from one at minimum while mechanical cooling runs, which is the
fault. The library row - Jim's Points-required column, *OA damper, OAT,
RAT* - is unchanged, so a unit without a cooling point is runnable, is
judged by nothing, and is listed under the question as not judged with
that reason. No vocabulary role was added: every role the functions read
was already in `prisma/bas-vocabularies.ts`.

**Held by** `tests/bas-reports-phase5.test.ts` (pure, 57 tests): per
question a case that must raise a finding with its numbers, a case just
under the threshold or shorter than the persistence rule, a case where
Data Health flags one of the unit's points (flat, out of range, stopped)
and the equipment finding is absent although the same data without the
exclusion raises it, and Not Applicable / Not Monitored; plus a unit with
exactly the library's roles judged by every function, and the CHOSEN list
held to the file. Mutations run: no fan settle, return air before mixed,
excluded points read, Q6 over every hour, four starts an hour counted as
short cycling - each fails a named test. `tests/bas-reports-phase5-building.test.ts`
runs both presets through the real engine against the test database on a
building with every role: all twenty questions answered, the run
`succeeded`, exactly the four planted faults found with their numbers,
the headline and the DX table on the page.

**Re-run on the office** (local copy, `--fixed-narrative`), the same two
periods on `main`'s code and on this branch: identical question outcomes,
missing lists, findings and inventory. Q6-Q18 still read Not Monitored, or
Not Applicable for Q8, Q13 and Q14.

**CI.** `.github/workflows/ci.yml` gained the job *Reports jobs image
builds and prints*: it builds `Dockerfile.bas-reports` (its own cache
scope), refuses a root user, repeats the launch-and-print check at run
time, and prints the shared fixture report with the worker's own Chromium
renderer under tsx, mounted read-only. Until then only `deploy.yml` built
that image, after a merge. `runbook.md` → *CI: "Reports jobs image builds
and prints" fails*.

### Reports — Phase 6 (2026-11-16): planner questions run

**What exists.** A report's typed questions, the owner's saved ones and
shared planner-kind questions are answered by the Analyze planner in the
run, one question at a time, with the report's building, stations and
period as fixed context. `lib/modules/bas/analyze/core.ts` is steps 4-9
of an Analyze question (plan, guard, run, provenance, no-data check,
summarise), taken out of `service.ts` so the Analyze tab and the report
worker share one path; `service.ts` wraps it exactly as before.
`lib/modules/bas/reports/engine/planner-questions.ts` is the batch side:
`createAnthropicReportPlanner` (claude-opus-5 through `ANTHROPIC_API_KEY`,
SQL as `bas_analyze` through `BAS_ASK_DATABASE_URL`), a meter that prices
every plan and summary call from the API's usage, the per-question
estimate, and `toPlannerAnswer`, which stores the outcome and checks it
against the context (a point on another building, a period other than the
report's) - the prompt asks, the platform verifies.

**In the run** (`run.ts`), after the narrative, so the computed report's
prose is never what the ceiling cuts. A shared planner question with
applies-to or required roles is judged against the building first (Not
applicable / Not monitored, nothing spent). Before each question both
halves of the safety ceiling are checked; past either, every remaining
question is listed by name, *Skipped — spending cap* or *Skipped — time
cap*, and the run finishes partial naming them. No planner (a variable
missing) is also partial, naming the variable. Answers are stored on the
document as `plannerAnswers`, rendered as one *Planner questions* section
whose header says once that they are shown and not tracked; nothing there
is a finding, a fingerprint or a status input. Five counters on the run
(`planner_asked`, `_answered`, `_unanswered`, `_skipped`, `_cost_usd`,
migration `20261116120000_bas_report_runs_planner`) feed the Usage page's
*Planner questions* line and the next run's estimate.

**What a reader sees (revised twice the same day).** The page and the PDF
show two things per planner question: the question as the sub-heading
and the planner's prose answer - its paragraphs and list as written -
less the summariser's coverage paragraph ("This covers 22 September …
these are not current conditions"), which `splitPlannerAnswer` moves to
the panel by a conservative rule (a later, non-list paragraph that opens
or reads the way those sentences do; anything unrecognised stays on the
page). Two amber lines are the exceptions and stay visible on both: the
note for a query that read another building or another period, and the
coverage shortfall ("Any figure above describes N days of the M asked
about"). Everything else - the coverage paragraph, how the question was
read, the period and every point, the gap figures, the results table (dates
local), the SQL and the cost - is behind a kit secondary Button, *Show
how this was answered*, on the web run view only
(`app/(modules)/bas/reports-planner-how.tsx`, filling `ReportView`'s
`plannerDetails` slot; `engine/planner-display.tsx` holds the split, the
cell formatter and the panel). The stored HTML has no slot, so the PDF
never has the button or the panel, and `REPORT_CSS` hides `.planner-how`
under `@media print` for the web page's own Print; a test prints both
through the real Chromium and reads the PDF's text. Nothing stored
changed: the answer is stored whole. Runs stored before this keep their
old `report_html` and PDF; the web view re-renders from the document.

**Promotion.** A BAS module admin can put one of their own saved
questions into the shared library as a planner question with a section,
applies-to and required roles - *Promote to shared* on the personal row,
or *Promote a question* on the shared table. `POST
/api/modules/bas/reports/library` (403 `admin_required` otherwise),
audited as `bas.library_question_promoted`; `GET
/api/modules/bas/reports/library/promotion` says whether the viewer may.

**Measured on the office** (run 18 on the development database, period
ending 29 September): *Which zone was warmest on average during occupied
hours?* answered in 41 s for $0.2313; *How many readings did the
collector store per day?* in 23 s for $0.0631; the run $0.3012 with the
narrative. Captures in `docs/design/bas-reports-planner/`.
`WHY-ITS-BUILT-THIS-WAY.md` § 86; `runbook.md` → *Reports: a planner
question*.

### Reports — Phase 4, the email half (2026-11-17)

**What exists.** `bas_report_deliveries` (`20261117120000_add_bas_report_deliveries`):
one row per address per run, unique on (run, email), status `pending` /
`sent` / `failed` / `not_sent`, attempts (at most three), the next attempt
time, the last error, Graph's request id and when it was sent. Written by
`enqueueRunDeliveries` (`deliveries.ts`) in the transaction that stores a
ready PDF (`pdf/jobs.ts`), for a run that succeeded or finished partial:
the owner first from the employee record, then the recipient rows. Sent
by the worker (`email/send.ts` `drainDeliveries`, after each run's PDFs and
at the end of an execution) through `email/mailer.ts`: the gate, then the
company-only fence outside production, then one `sendMail` per row from
`BAS_MAILBOX` (default `controlls@phb1899.com`) as `phb-platform-bas-mail`
on the shared credential and client (`lib/mail/`, moved out of the Change
Orders module the same day). The message is `email/message.ts`: subject,
building status, three top findings, New / Still open / Cleared, the Not
monitored line, the PDF line and the link. *Resend* (failed rows only) and
*Send to me* (`runs-service.ts`; `POST …/runs/<id>/deliveries/resend` and
`…/send-to-me`, 202, audited) write rows for the worker. The scheduler's
pass fails a delivery due for an hour and never taken (`queue-guards.ts`).

**On screen.** The Reports list's *Delivery* column (`DeliveryCell`):
*3 of 3 sent*, *1 failed* with Resend, *Not sent — sending disabled*,
*Waiting for the PDF*. The run page's *Email* card (`RunDeliveries`): every
address with its state, attempts and reason, Resend and Send to me.

**Template.** The worker job gains six plain values - `BAS_MAIL_CLIENT_ID`,
`BAS_MAIL_TENANT_ID`, `BAS_MAILBOX` from parameters with empty defaults,
`BAS_REPORTS_ALLOW_SEND` from `basReportsAllowSend` (default false),
`GRAPH_MANAGED_IDENTITY_CLIENT_ID` and `PLATFORM_URL` - and its scaler
counts due deliveries. No secret, no role assignment.

**Not built.** Anything that sends without the worker; a per-report
choice of whether to email; a digest across reports; message ids (the app
holds Mail.Send only). **Not proven:** a send to the live mailbox - the
app does not exist yet. Every Graph behaviour here is from the
documentation and the fake transport, and CLAUDE.md's rule applies: the
first real Send to me is the verification (*Turning report email on*).

### Platform alerts — collector silent and backup missing (2026-12-09)

**What exists.** `lib/alerts/`, run as the LAST step of the scheduler job's
script (`scripts/bas-reports-scheduler.ts` → `alertStep`), in this
repository only - nothing in `phb-bas`, nothing on the collector PC.

| File | What it is |
|---|---|
| `thresholds.ts` | The numbers, each with its reason: 60 minutes, 26 hours, 24 hours, 10 MB, and the hour a test request stays valid |
| `collector.ts` | One query: every active `direct` station with its building and its newest run finished `ok` or `partial` (`bas_ingest_runs`). Via-parent stations are not read |
| `backup.ts` | Lists the `dumps` container (Blob REST, GET only, the managed identity's token) and judges the newest `.dump` |
| `decide.ts` | Pure: what is wrong now + what the last email left open + the clock → raise, remind, recover or nothing |
| `state.ts` | The alert's memory: the newest `alert.raised` / `alert.reminded` / `alert.recovered` audit row. No table |
| `recipients.ts` | Read at send time: active BAS module admins (collector); active platform admins (backup) |
| `message.ts` | The emails, including the labelled test |
| `pass.ts` | `runAlertPass`: both checks, the sends, the test requests. Never throws |
| `env.ts` | The four settings; `admin.ts` what Admin → Alerts shows |

Sent through the report mailer (`reports/email/mailer.ts`), one message per
recipient, from the BAS mailbox, under `BAS_REPORTS_ALLOW_SEND`. Audit
actions: `alert.raised`, `alert.reminded`, `alert.recovered`,
`alert.test_requested`, `alert.test_sent`.

**On screen.** *Admin → Alerts* (`/admin/alerts`, platform admins): per
alert, how many people receive it, whether one is open, the last email, and
**Send test alert** (`POST /api/admin/alerts/test`, which writes a request
row; the scheduler sends).

**Template.** The scheduler job gains ten plain values: the report sender's
six, `PLATFORM_ALERTS_ENABLED` from `platformAlertsEnabled` (default true),
and `BACKUP_BLOB_ENDPOINT`, `BACKUP_CONTAINER`, `BACKUP_MIN_BYTES` from the
backup's own parameters (blank while `enableDbBackup` is off, and the backup
is then not checked). No resource, no role assignment, no secret.

**Which repo.** All of it is `phb-platform`. The collector is not changed
and does not know it is watched; the only seam is the run rows it already
writes.

**Not built.** An alert when the scheduler itself stops (Phase 13's Azure
Monitor rule covers that, once deployed); per-person opt-out; alerts for
anything else. **Not proven:** the container listing against real storage,
and an email reaching a real inbox - `runbook.md` → *Sending a test alert*.
`WHY-ITS-BUILT-THIS-WAY.md` § 108; `tests/platform-alerts.test.ts`.

## Classification — the office building, in SQL

**This is the section the 8 September version said could not exist yet** —
"most fault rules need `equipment_id`, which nothing currently sets." On 17
September the office building was classified by hand, in SQL, in about thirty
minutes:

| | |
|---|---|
| Equipment | one `rtu`, `RV`, and ten `vav` children of it, `VAV-1` … `VAV-10`, with room numbers |
| Points attached | **all 26** active points have an `equipment_id` |
| Roles | **20 of 26** points carry one, across **11** distinct roles |
| Setpoint pairs | **two** resolve automatically through `bas_point_roles.setpoint_for` — duct static pressure, and supply air temperature |
| Command/status pairs | none — the command and status roles are not assigned |
| `bas_point_links` | **still empty on 21 September 2026.** "Attached" means attached to equipment; nothing is linked point-to-point. "Which unit serves this sensor" is answered from `parent_equipment_id` alone, and the Analyze tab's answer says so — live: *"This comes solely from the parent-equipment link in bas_equipment, since no point-link records exist to corroborate it."* |

**Six points are deliberately unclassified**, by the same rule as `Temp1`–`Temp3`
on the lab station: `OperatingState`, `OperatingStateOR`, `OpState`,
`System_Enable`, `Unit Status` and `Unit_Status_Mode` are the station's own state
and mode enumerations, their codes are not decoded, and inventing a role would
make the AI answer confidently about something untrue. They read `unclassified`,
amber, on the Collection Health screen, and that is correct.

Four Niagara system logs and the dead halves of two reconfigured `_cfg0` pairs
are inactive. The point inventory itself — what each history is, what its
horizon measures, what was found in it — is `ProjectStatus.md` *(phb-bas)*, not
here.

**Thirty minutes for 26 points is the case for B8.** There is still no point
management in the UI: no way to set a role, create equipment, rename a point or
mark one inactive. Every one of those was SQL. `docs/B8_point_management_plan.md`
is the plan; its central decision — *collect everything, filter what you see*,
because `is_active` is permanent and a hidden point is not — was written from
doing this by hand. B8.1, the schema, is built: `bas_points.label` and
`bas_points.is_visible`, both defaulting to how every row behaves today, with
`test_point_management.py` *(phb-bas)* proving `discover` writes neither.
B8.2 reads them: the Points level of the Settings tree shows every point on a
station, uncollected ones included, with a counting guard of its own. B8.3
made *Shown* editable, B8.4 the label, and B8.5 the role and equipment, with
bulk assign and suggestions - the office classification is now reproducible
through the UI, and the acceptance test does so on every run.

---

## Security

**Five Postgres roles and two Niagara accounts, each scoped to what it needs.**

| Account | Where | Can |
|---|---|---|
| `bas_collector` (Niagara) | on each JACE | Read histories, `HTTPBasicScheme`. Cannot write to the station at all |
| `bas_collector` (Postgres) | platform database | Read/write `bas_*` only. Refused on `employees`, `audit_events`, `_prisma_migrations` — which is the refusal that broke the backup, below. Created by hand on the office PC; for the Azure server, `scripts/setup-bas-collector-role.sql` *(this repo)* carries the same grants read from the live catalog and proves them |
| `bas_readonly_platform` | platform database | SELECT on an **explicit allowlist** of `bas_*` objects, excluding the credentials table. Grafana and the MCP server |
| `bas_backup` | platform database | `pg_read_all_data` — reads every table, writes none — plus `CREATEDB` for the restore test's scratch database. **Added 17 September**, `setup_backup_role.sql` *(phb-bas)*, which proves its own grants before finishing |
| `bas_analyze` | platform database | SELECT on the **same explicit allowlist** as `bas_readonly_platform`, credentials table withheld. The Analyze tab's SQL and nothing else. **Added 21 September**, `npm run bas:analyze:role` *(this repo)*, which gates on unclassified `bas_*` objects and proves the refusals with read-only OFF before printing the URL. `TEMP` is deliberately not revoked — it is a `PUBLIC` grant and revoking it would change every role; the READ ONLY transaction refuses it instead |
| `postgres` | platform database | Superuser. Migrations and the developer's `.env.local`. **In no script and no scheduled task** |
| `bas`, `bas_readonly` | the retired standalone database | Rollback path only |

Every refusal was tested, not assumed. A grant that lets the right thing through
proves nothing on its own.

The read-only grants are an **explicit allowlist**, and the script that applies
them **refuses to run** when it meets a `bas_*` object it has not been told
about. The reason is `bas_station_credentials`: it matches `bas\_%`, and a
pattern-based grant would have handed Grafana the encrypted logins as a reward
for following the runbook. See `runbook.md` → *The read-only grant script will
hand out the credentials table*.

**Module access** uses the platform's own guard. `requireModuleAccess('bas')`,
404 rather than 403 for a missing grant. A test walks `app/api/modules/bas/**`
and fails any handler that skips the wrapper. **No Next.js layout wraps the
tabs**, so an ungranted employee does not get the module heading around a 404.
Settings and, since 2026-12-07, Collection Health ask for more:
`requireModuleAdmin('bas')` on the page and `withBasSettings` on every route
behind it, 404 again, so the grant alone opens neither.

**Certificate pinning.** Each station's TLS fingerprint is recorded on its row
and the collector *(phb-bas)* verifies by fingerprint rather than by chain — a
JACE presents a self-signed certificate, so a chain check cannot succeed and
pinning is stricter than one would be. Both direct stations are pinned.

---

## Tooling

**In `phb-platform`:**

| Command | What |
|---|---|
| `npx tsx scripts/bas-import.ts` | Dry run — counts only, writes nothing |
| `… --apply` | Import. One transaction, verified before commit |
| `npx tsx scripts/bas-checksum.ts` | Content checksum of the `bas_*` tables |
| `npm run bas:plausibility:verify` | The value-plausibility acceptance test against the real database: every active point's verdict as Markdown, both known faults must be flagged, no setpoint or status point may be, counts compared before and after. Exit 1 on any failure |
| `npm run bas:verify` | Independent content comparison of two databases |
| `npm run bas:oracle` | Compares the screens against the Grafana dashboards' own SQL *(phb-bas)*, same moment |
| `npx tsx scripts/bas-tables.ts` | Table inspection |

**In `phb-bas`** — version controlled there, alongside the collector. Nothing in
`phb-platform` can exercise them:

| Command | What |
|---|---|
| `python -m collector check / discover / sync / status` | Connectivity; register a station's histories; one pass; health |
| `python healthcheck.py` | Collection, outages already recovered, completeness, cadence, station clocks, **backup freshness**, and its own schema |
| `Backup-BasDatabase.ps1` | Nightly dump as `bas_backup`, verified, marked, rotated |
| `Test-BasRestore.ps1` | Restores the newest verified dump to a scratch database and compares ten tables |
| `setup_backup_role.sql` | Creates `bas_backup` and proves what it can and cannot do |
| `test_completeness.py`, `test_targets.py`, `test_discover.py`, `test_healthcheck_outage.py`, `test_backup.py`, `verify_chain.py` | 124 / 83 / 71 / 145 / 41 / 40 on 17 September. Each but the last builds its own throwaway PostgreSQL cluster and never opens the live database |

**Verification is by content, not row counts.** The import once reported
"12/12 tables reconciled, 3,481 rows" and was wrong: every timestamp had lost its
microseconds and a JSON array had become an object.

---

## Constraints that are not bugs

### `bas_readings.status` is always NULL

Niagara does not send status with history records over oBIX. The response's
`#RecordDef` declares exactly two fields, timestamp and value. **NULL means "not
supplied", never "no fault."** Fault detection here is value-based only, which
is portable: a rule saying −40 °F is not a room temperature works on Johnson
Controls and Siemens too.

### The lab data is synthetic; the office data is real

Seven histories on the lab station, four collected (the other three are
Niagara's own system logs). `Temp1`–`Temp3` are History Emulator output and
nobody knows what they represent, so they are deliberately left unclassified.
`points_RoomT` is a real sensor and the station's one `zone_temp`. That station
is **not PH+B's asset**: its licence belongs to Building Controls & Solutions.
The full inventory of both stations, as read on 21 September 2026, is in
`docs/08`, *The state of the data*.

PHBoffice is real, PH+B's own, and holds history back to 21 February 2024 for
its change-of-value points. Its clock is 22 minutes ahead of the collector host
(below), so **every timestamp stored for it is stamped in its own time**, and
that is not corrected in the data because a corrected value is one nobody
measured.

### Irreplaceability

Past the roll horizon, the platform database is **the only copy of that data in
existence**. No re-import, no vendor archive, no station-side backup. For the
office that horizon is about five days for most points and about **two hours**
for its cycling status points; for the lab, 41.6 hours.

Three consequences, none optional: backups are a correctness requirement rather
than hygiene — and *The backup incident* below is what it looks like when that
requirement is met on paper and not in fact; anything reading BAS data for
analysis connects as a role with no write permission; and `--truncate-target`
or any manual `DELETE` needs a **verified** backup first.

### Azure

The container app may be scaled to zero freely. **The PostgreSQL server must not
be stopped.** A stopped database means the collector cannot write, and anything
past the roll horizon is destroyed at the station while nothing is reading.
Overnight is survivable. **A weekend is not, and that is measured**: five
stretches of collector silence are recorded in `bas_ingest_runs` — 64.3 h,
64.5 h, 137.8 h, 64.3 h, and one more of 16 h that cost nothing — and every one
past 41.6 hours destroyed data. In all of them it was the collector host that
stopped rather than the database, but the arithmetic does not care which end of
the seam fails. See *Proven in operation*.

---

## Proven in operation

**A real sensor fault, caught from the data — the lab, 24 August.** `points_RoomT`
stepped from ~73 °F to exactly −40 at 09:05 and held there. −40 is identical in
Celsius and Fahrenheit and is a common open-circuit signature. Confirmed in
Workbench, whose chart shows the same step at 13:00 UTC — which also
cross-checks our timestamps. Nothing told us; the station sends no status. It was
found because −40 is not a temperature.

**A dead sensor in a real building, found by the first question asked — the
office, 17 September.** VAV-8 (rooms 104–105) has read **exactly 70.5 °F for
every one of its 580 readings** — one distinct value across the whole span the
station holds. Every other zone moves, by 1.1 to 7.4 °F. No fault rule was
needed: the Point Explorer's distinct-values tile is the test. Whether the
rooftop unit's status point, which steps between three states every ~12 seconds
and so gives its 500-record buffer a two-to-five-hour horizon, means the machine
is short-cycling or the point is chattering **is not established**, and neither
document says otherwise. Both findings are written up with the numbers in
`ProjectStatus.md` *(phb-bas)*.

**Zero records, reported ok — the office's first sync, 16 September.** The run
said *28/28 points ok, 9,784 records*. Read live the next day: three points held
**nothing** (`Occupied`, 419 on the station; `System_Enable`, 317;
`OccupancyCommand`, 71) and three held two records of about 300 — **about 1,700
records across six points**. The collector's first-sync window was 30 days and
those change-of-value histories had last changed 35 days earlier; every request
came back empty, and an empty pass was a successful pass. Against the lab's
42-hour buffers the same window had always looked like "took everything". Nothing
was destroyed — the station still held it all — but nothing in the pipeline could
have said so, and a customer Supervisor would have imported a week of years. The
collector now starts at the station's own oldest record, and **every pass
compares the station's reported count with what the platform holds**. The verdict
is on `bas_sync_checkpoints.completeness` *(this repo)*, computed in
`collector/sync.py` *(phb-bas)*, and read by the screen, the view and the health
check. `runbook.md` → *A BAS run says `ok` and a point holds nothing*.

**The check's first live result was a false positive, and the cause was the
JACE's clock — the same day.** Two chattering points read `incomplete` by 70
records and a re-fetch could not close it. `/obix/about` on PHBoffice reported
11:00:38 against a host at 10:38:21; the lab station agreed with the host to
0.2 s. The collector's query was bounded at the host's `now`, so every record
the station had written in the last 22 minutes sat in the host's future. The
query has no upper bound now; the offset is measured every pass and recorded on
`bas_stations.clock_offset_s`; the health check reports it at WARNING; fixing the
clock is a station change and is **open**. `runbook.md` → *A BAS station's clock
is wrong*.

### Real data loss, recorded honestly — five outages

Read from `bas_ingest_runs` and `bas_data_gaps` on 17 September, and identical to
the table in `ProjectStatus.md` *(phb-bas)*. A silence longer than the lab
station's 41.6-hour buffer destroys data; the ~16-hour silence every weeknight
does not, and there are nineteen of those.

| Collection silent | For | Failed runs inside | Destroyed per point | Recorded |
|---|---|---|---|---|
| Thu 20 Aug 16:06 → Fri 21 Aug 08:06 | 16.0 h | 0 | nothing | — |
| Fri 21 Aug 16:05 → Mon 24 Aug 08:20 | 64.3 h | 0 | **22.6 h** | 24 Aug |
| Fri 28 Aug 15:50 → Mon 31 Aug 08:20 | 64.5 h | 0 | **22.8 h** | 31 Aug — and unread for eight days |
| Thu 3 Sep 16:20 → Wed 9 Sep 10:11 | **137.8 h** | 10 | **96.2 h** | 8 Sep as 71.7 h, then 9 Sep as 96.2 h |
| Fri 11 Sep 16:05 → Mon 14 Sep 08:20 | 64.3 h | 0 | **22.6 h** | 14 Sep |

**Five outages, four destroying data, about 164 hours per point.** Two
corrections to the 8 September version of this document, which said three
outages and 117 hours:

- **The 11–14 September weekend was missing.** Same shape as the two August
  weekends, same loss, detected on the Monday, and in no document until now.
- **The September outage was longer and cost more than recorded.** Collection was
  silent 137.8 hours to the first *successful* run, not 113.4 to the first
  attempt; the ten failed runs inside it are the host firing from the wrong
  network. The gap was recorded twice — 71.7 h on 8 September, 96.2 h on 9
  September as the station's window moved on — and there is **no lab reading
  between 6 Sep 16:04 and 7 Sep 16:31**, so the loss is the larger figure. The
  duplicate rows are a wart of the old inferred gap detector; it now uses the
  station's own oldest record and cannot record one loss twice.

The arithmetic is the roll horizon: silence minus the buffer is what the station
overwrote before we read it. Collection resumed on 9 September and again on 14
September; the newest lab reading is current.

### Two causes, not one

1. **The laptop sleeps** — no collection. The scheduled task never fires because
   the machine is not awake. The whole of the weekend pattern.
2. **Mahi works from home** — no collection *even with the laptop awake*, because
   the JACEs are on the building network and there is no VPN. The scheduled task
   fires perfectly, writes a failed run every fifteen minutes, and collects
   nothing. The ten failed runs inside the September outage are this.

**So the availability requirement is not "a machine that stays on". It is a
machine that stays on and never leaves the building network.** A host awake in
the wrong place looks healthy in every tile.

### Recording a failure is not the same as noticing it

**The 28–31 August outage sat in `bas_data_gaps` for eight days without appearing
in a single document**, while five commits edited `runbook.md` and `CLAUDE.md`.
The gap-recording machinery worked perfectly. Reading it was the weak link, and
the tiles go green the moment collection resumes. That is why `healthcheck.py`
*(phb-bas)* check 1b reports outages that have **already recovered**, since those
are precisely the ones nothing else will mention again.

It happened twice more in September, in smaller ways, and the pattern is the
lesson: the completeness check wrote `incomplete` to a column for a day before
anything read it, and — the large one — the backup failed for three weeks while
the health check watched collection and nothing else.

### The backup incident

**The nightly backup never once succeeded against the platform database.** The
first attempt after the 24 August cutover was on 28 August; it and every attempt
until 17 September died before writing a byte:

```
pg_dump: error: query failed: ERROR:  permission denied for table _prisma_migrations
FAILED: pg_dump exited 1
```

The last verified dump was `bas_2026-08-24_1126.dump`, of the standalone
database retired that day — and no platform dump was ever written before 17
September: no attempt at all was made on 25, 26 or 27 August (the task did not
fire; why is unestablished, Task Scheduler's history begins on 9 September), and
the directory listing taken on 17 September before rotation held nothing dated
between the 24th and the 28th. Three 0-byte `.dump` files sat in OneDrive looking
like backups in a directory listing. The scheduled task showed `LastTaskResult 1`
and stopped firing on 14 September. For those three weeks the 42,000 readings in
the platform database — including the office's history to February 2024, which
the JACE no longer holds — existed in exactly one place.

**Cause: one environment variable serving two jobs with opposite privilege
needs.** `Backup-BasDatabase.ps1` read the collector's `DATABASE_URL` from the
same `.env`. The B6 cutover (`abcacf3` *(phb-bas)*, 24 August) pointed that at
the platform database as the `postgres` superuser, which a dump can use; then,
between 24 August 11:26 and 28 August 08:29, the connection was moved to the
least-privilege `bas_collector` role — correctly, the collector must not be able
to read `employees`, and the role existed by 12:44 on the 24th — but the exact
moment is in no tracked file, because `.env` is not in git. `pg_dump` of a whole
database as that role fails on the first table it cannot lock. Tightening one job
broke the other, silently, at a distance, days later. (An earlier version of this
section blamed B7.5, which shipped on 9 September, sixteen days after the first
failure, and did not touch `DATABASE_URL`.) **Nobody noticed for three weeks
because nothing watched it.** The health check watched collection; the one thing
protecting the data once collected had no monitoring at all.

This is the clearest example in the project of a shared setting coupling two
things with opposite needs, and it is the reason *The database is the seam*
above now says the seam is also where a shared setting couples them without
anyone noticing.

**What changed, 17 September** *(phb-bas, `fix/backup-role-and-monitoring`)*:

- A `bas_backup` role: `pg_read_all_data`, the documented way to let a
  non-superuser take a complete dump, plus `CREATEDB` for the restore test's
  scratch database. Reads everything, writes nothing. Its own connection string,
  `BAS_BACKUP_URL`. Both scripts refuse to run without it and refuse
  `bas_collector` by name, rather than falling back.
- A verified dump gets a `.verified` marker beside it; a failed attempt's partial
  file is deleted; rotation removes empties.
- **`healthcheck.py` reads the dump directory** — the files and their markers, not
  the task's exit code. No verified dump in 48 hours is CRITICAL, the same
  severity as records being overwritten at the station, because it is the same
  class of loss. It runs even when the database is unreachable.
- The health check also guards its own schema: on 17 September it ran between two
  platform migrations and died with a traceback on a missing column, reporting
  nothing. A schema that is behind is now a CRITICAL finding; the other checks
  still report.
- Proven the failure first, then the fix: `test_backup.py` *(phb-bas)* runs the
  real scripts against a throwaway cluster carrying this repository's migrations;
  the wrong role fails loudly and the health check goes CRITICAL; `bas_backup`
  dumps, the restore test says `RESTORE VERIFIED`, and ageing the marker past
  48 hours turns the check CRITICAL.

Live at 12:21 on 17 September: a 0.49 MB dump verified with 254 archive entries,
the restore test matched all ten tables (42,652 readings), the health check read
`[OK] Newest verified backup is 0.0 h old`. Rotation also removed the three
August dumps of the retired standalone database, which were past the 14-day
retention, so the last verified dump from before that day **no longer exists on
disk**; the standalone database itself is still on the server with 5,615
readings to 24 August 10:35, every one of which the platform also holds. The
recovery table in `runbook.md` → *Repointing the collector also repoints the
nightly backup* says where to look and where not to bother; `RUNBOOK.md`
*(phb-bas)* → *Health check says NO VERIFIED BACKUP EXISTS* is the procedure.

---

## What was checked, and where

**Confirmed on 2026-09-17** against the files, the live database and the live
stations:

| Claim | Checked |
|---|---|
| 14 `bas_*` tables | `@@map("bas_*")` in `prisma/schema.prisma` — 14 |
| 6 views, all `bas_v_` prefixed | `information_schema.views` — 6 |
| 20 CHECK constraints, 3 triggers | `pg_constraint`, `pg_trigger` on the live database |
| 17 migrations applied | `_prisma_migrations`; the last five dated 17 September. `add_bas_comments` appears twice there — a rolled-back attempt and the successful re-application a minute later — and that is correct |
| Five tabs, Projects first | `app/(modules)/bas/tabs.ts` lists five (Projects added 2026-09-30, `Dashboard` in code); the module opens on `/bas`, Collection Health is `/bas/health` |
| Credentials never returned | the settings query selects `cred.username` and `cred.updated_at` and says why the ciphertext is not there |
| Every settings write audited | `audit_events`: `bas.project_created`, `bas.building_created`, `bas.station_created`, `bas.credential_set`, and their updates and deletes, each with an actor |
| Two direct stations, one via-parent placeholder | `bas_stations`, with addresses, versions, pins and clock offsets |
| 26 of 32 office histories active, 20 classified, 11 roles, 11 equipment, 2 setpoint pairs, `bas_point_links` empty | `bas_points`, `bas_equipment`, `bas_v_setpoint_pair`, `bas_point_links` |
| 42,652 readings; five silences; the gap rows | `bas_readings`, `bas_ingest_runs`, `bas_data_gaps` |
| The backup's three weeks of failure | `logs\backup.log` *(phb-bas)* and the 0-byte files, before they were rotated |
| The clock offset | `/obix/about` on both stations against the host, at the request midpoint |

**Checkable in `phb-bas`, not here:** the collector's behaviour on a pass, the
health check's findings, the backup and restore scripts, the six test suites.
**Checkable in neither** and taken from the people who did them: how oBIX was
enabled on the office JACE (reported as needing only an `ObixNetwork` component
and a read-only user, with no firmware upgrade — nothing in either repository
records it), and why each collector outage happened.

---

## Not built

**B5 — asking questions in plain English.** Built as the Analyze tab on
2026-09-21 (the *B5 — Ask — BUILT as "Analyze"* section above). In Azure the
Anthropic API key reaches the container app from Key Vault by reference as of
2026-10-01 (`ANTHROPIC-API-KEY`, name decided in `lib/env.ts`, set in the vault
by hand - `runbook.md` → *Secrets set by hand in Key Vault*), and the tab's
second variable, `BAS_ASK_DATABASE_URL`, the same way as of 2026-10-13; the
`bas_analyze` role exists on the production server and the deployed tab
answers questions (checked 2026-10-21). It supersedes `bas-mcp`
*(phb-bas)*.

**B8 — point management.** Designed 17 September; B8.1, the schema, and B8.2,
the read-only Points list, built the same day; B8.3, show/hide with the risk
rule, on 18 September; B8.4, labels with precedence and three-name search, on
25 September; B8.5, roles and equipment with bulk assign and suggestions, on
1 October; B8.6 not started: `docs/B8_point_management_plan.md`. A role,
equipment and a label are set in the UI now; marking a point inactive is
still SQL, by design. The six office state points still wait for someone to
decode them, and the picker is where that answer goes.

**Production deployment - the data half is done.** The BAS data is in the Azure
database and the collector on the office PC writes there every 15 minutes: the
deployed Point Explorer shows readings from 21 February 2024 and from today
(checked 2026-10-20/21). The move was `scripts/bas-migrate-to-azure/`, and the
collector's role on the Azure server is `scripts/setup-bas-collector-role.sql`
— `runbook.md` → *Moving the BAS data to the Azure database*. What the plan
also asked for and this file does not record as settled: an always-on host
**that stays on the building network** - five outages say the laptop is not
that host, and whether the office PC is it for good is not decided here.

**Multiple buildings, the way they were planned.** The 20 August plan was one
central station importing other JACEs' histories over the NiagaraNetwork, so
that no production JACE needed a firmware upgrade. **The office was connected
directly instead** — on 4.10 it needed no upgrade. The other route is now in
use (2026-11-20): CEI_JCI_N2's history space holds `CEI_AHU_7`, `CEI_AHU_8`
and `CEI_PLANT` as folders named after their source stations, and the
collector reads each through CEI_JCI_N2's connection as a station of its own
(phb-bas `collector/targets.py`; `WHY-ITS-BUILT-THIS-WAY.md` § 92).

**Fixing the office JACE's clock, and decoding its six state codes.** Both are
station-side or engineering work, both open, and the second is what stands
between "the status point cycles every 12 seconds" and a verdict on the machine.

---

## The open dependencies

Not one any more. **An always-on host on the building network**, so the five
outages stop at five. **A backup that stays watched**: the mechanism is fixed and
monitored as of today, and the first nightly run under it has not yet happened.
~~An API key for B5~~ - in hand as of 2026-09-17. And **B8**, before the next
building is classified by hand.
