-- =============================================================================
-- Hand-written. No table, no column, no index: schema.prisma is unchanged and
-- the Prisma migration engine emits nothing for this change. One view is
-- replaced and its comments re-stated.
--
--   Section 1  Why: "data lost" was an inference from a clock, and it was wrong.
--   Section 2  bas_v_collection_health, replaced: roll_risk reads evidence, the
--              two stopped states are the view's own, three columns appended.
--   Section 3  COMMENT ON.
--
-- NO ROLE SCRIPT NEEDS A RE-RUN. CREATE OR REPLACE VIEW keeps the view's owner
-- and every grant on it; bas_analyze, bas_collector and bas_readonly_platform
-- hold SELECT on the view as a whole, so the three appended columns are
-- readable the moment this applies. The view reads bas_data_gaps as its OWNER
-- (it is not a security_invoker view), so no role needs a new grant on that
-- table either. tests/bas-views.test.ts proves both against the real role
-- script.
-- =============================================================================


-- =============================================================================
-- SECTION 1 - what this is for
--
-- THE RULE UNTIL TODAY. roll_risk said `data_lost` when
--
--     now() - last_record_ts  >  horizon_s
--
-- that is: more time has passed since the NEWEST RECORD WE HOLD than the
-- station keeps. And `at_risk` at half of that. Neither reads anything the
-- collector saw on its last pass.
--
-- WHY THAT IS WRONG. The newest record we hold is old for two different
-- reasons, and the rule cannot tell them apart:
--
--   a. the collector is behind - it has not read the station, and the station
--      is writing records over ones nobody collected; or
--   b. the collector is up to date and the HISTORY IS QUIET - a change-of-value
--      trend whose value has not changed.
--
-- Unit_Status_Mode is (b) every night. Its buffer is 500 records and on a busy
-- day the unit cycles through them in about two hours, so its measured horizon
-- (the SHORTEST full-buffer span ever seen) is about two hours. When the unit
-- sits in one mode for three hours, the newest record is three hours old, the
-- collector has read the station twelve times in that time and holds every
-- record it has - and the view said `data_lost`, the tile counted it at risk,
-- and the headroom badge read "No headroom left". Nothing was lost.
--
-- The same clock is wrong a second way: last_record_ts is stamped by the
-- STATION and now() is this database's. A station whose clock runs behind
-- reads as further behind than it is.
--
-- THE RULE FROM TODAY. `data_lost` needs evidence, and the evidence is what
-- the collector already records on every pass:
--
--   1. bas_sync_checkpoints.station_start - the oldest record the station
--      still held at the last check - is LATER than last_record_ts, the newest
--      record we hold. Whatever the station wrote between the two is gone. This
--      is the collector's own test (phb-bas, sync.py: `since < earliest`), read
--      from the two columns it leaves behind.
--   2. A bas_data_gaps row with cause 'roll_overwrite' whose end is later than
--      last_record_ts. The collector writes that row BEFORE it fetches, so a
--      pass that found the loss and then failed leaves exactly this.
--
-- Both are "the loss is open": the collector has not yet collected past it.
-- Once it has, the checkpoint is beyond the gap, the point is no longer losing
-- data, and the loss stays on record in bas_data_gaps for good - which is
-- where every screen that lists gaps reads it from. roll_risk is a statement
-- about now; bas_data_gaps is the history.
--
-- AND `at_risk` IS MEASURED FROM WHEN THE COLLECTOR WAS LAST UP TO DATE, not
-- from the newest record. If at the last check the station's newest record
-- (station_end) was already ours, the collector was up to date at that moment
-- (completeness_checked_at, this database's clock) and anything the station
-- has written since is at most that old. Otherwise - the last check left
-- records uncollected, or there has been no check - it is last_record_ts, as
-- before. That instant is `behind_since`, appended below, and
-- `seconds_behind` is its age.
--
-- WHAT WAS `data_lost` AND IS NOW `at_risk`. A collector that has been behind
-- for longer than the whole horizon, with no check since that could show an
-- overwrite, is `at_risk` - it is past half the horizon, and that is all that
-- is known. The loss is very likely; it is not yet evidence. The first pass
-- that reaches the station writes the gap row, and from that moment the row -
-- not a clock - says what was lost and how much.
--
-- THE TWO STOPPED STATES (2026-12-07) MOVE INTO THE VIEW. Since that date the
-- platform's screens have read a point it hid as stopped or empty at the
-- station as `stopped_at_station` / `empty_at_station` (lib/modules/bas/
-- shown-risk.ts), while this view went on saying `data_lost` /
-- `never_collected` to Grafana, healthcheck.py and Analyze's SQL. One answer
-- now: the view says what the screens say, by the same test - the platform
-- has the point hidden for that reason AND the checkpoint's newest record is
-- still the one it was hidden on (or there is still none). The view filters
-- nothing on is_visible; it reads the mark only to name these two states.
-- =============================================================================


-- =============================================================================
-- SECTION 2 - bas_v_collection_health, replaced
--
-- CREATE OR REPLACE VIEW may only append columns, so every existing column
-- keeps its position, name and type. What changes in meaning:
--
--   roll_risk   in this order:
--                 stopped_at_station  hidden by the platform as stopped, and
--                                     last_record_ts is still stopped_since
--                 empty_at_station    hidden by the platform as empty, and
--                                     there is still no record
--                 never_collected     no record has ever been committed
--                 data_lost           loss_evidence is not NULL
--                 at_risk             a horizon is known and seconds_behind is
--                                     past half of it
--                 short_horizon       the horizon is under four polls (3600 s)
--                 ok                  a horizon is known
--                 buffer_not_full
--                 roll_horizon_unknown
--               data_lost no longer needs a horizon: evidence is evidence
--               whether or not the history's size is known.
--
-- Appended:
--
--   behind_since    the instant the collector was last known to hold
--                   everything the station had: completeness_checked_at when,
--                   at that check, station_end was not later than
--                   last_record_ts; else last_record_ts. NULL when never
--                   collected.
--   seconds_behind  now() - behind_since, whole seconds. What at_risk and the
--                   headroom badge are judged on.
--   loss_evidence   'station_start_past_checkpoint', 'overwrite_gap_open', or
--                   NULL. Why a point is data_lost.
--
-- Still cheap: checkpoints, a few columns of bas_points, and one probe of
-- bas_data_gaps per point on its (point_id, gap_start) index. Never the
-- readings table.
-- =============================================================================

CREATE OR REPLACE VIEW bas_v_collection_health AS
SELECT
    p.point_id,
    COALESCE(p.display_name, p.niagara_history_name) AS point_name,
    p.point_role,
    p.unit,
    e.name AS equipment_name,
    s.site_id,
    s.name AS site_name,
    o.name AS org_name,
    st.station_id,
    st.niagara_station_name,
    p.is_active,
    p.collection_interval_s,
    p.capacity,
    p.full_policy,
    p.roll_horizon_s,

    c.last_record_ts,
    c.last_run_at,
    c.last_status,
    c.consecutive_failures,
    c.last_error,

    EXTRACT(EPOCH FROM (now() - c.last_record_ts))::bigint AS seconds_since_last_record,

    CASE
        -- The platform's two stopped states, by the platform's own test: the
        -- mark, and the checkpoint still where it was when the mark was made.
        WHEN NOT p.is_visible AND p.hidden_reason = 'stopped_at_station'
             AND c.last_record_ts IS NOT DISTINCT FROM p.stopped_since THEN 'stopped_at_station'
        WHEN NOT p.is_visible AND p.hidden_reason = 'empty_at_station'
             AND c.last_record_ts IS NULL                            THEN 'empty_at_station'
        WHEN c.last_record_ts IS NULL                                THEN 'never_collected'
        -- Evidence, never a clock. See Section 1.
        WHEN ev.loss_evidence IS NOT NULL                            THEN 'data_lost'
        WHEN hz.horizon_s IS NOT NULL
             AND now() - ev.behind_since
                 > make_interval(secs => hz.horizon_s / 2.0)         THEN 'at_risk'
        -- Four collector polls of 900 s (the 20261120120000 migration).
        WHEN hz.horizon_s IS NOT NULL AND hz.horizon_s < 3600        THEN 'short_horizon'
        WHEN hz.horizon_s IS NOT NULL                                THEN 'ok'
        WHEN hz.not_full                                             THEN 'buffer_not_full'
        ELSE 'roll_horizon_unknown'
    END AS roll_risk,

    c.completeness,
    c.completeness_note,
    c.station_count,
    c.held_count,
    c.completeness_checked_at,
    c.observed_span_s,
    hz.measured_horizon_s,
    hz.horizon_s,
    hz.horizon_source,
    c.shortest_full_span_s,
    hz.current_full_span_s,
    hz.horizon_state,
    eff.capacity              AS effective_capacity,
    eff.capacity_source,
    eff.interval_s            AS effective_interval_s,
    eff.interval_source,
    est.estimated_horizon_s,
    ev.behind_since,
    EXTRACT(EPOCH FROM (now() - ev.behind_since))::bigint AS seconds_behind,
    ev.loss_evidence
FROM bas_points p
JOIN      bas_stations         st ON st.station_id  = p.station_id
JOIN      bas_sites            s ON s.site_id       = st.site_id
JOIN      bas_orgs             o ON o.org_id        = s.org_id
LEFT JOIN bas_equipment        e ON e.equipment_id  = p.equipment_id
LEFT JOIN bas_sync_checkpoints c ON c.point_id      = p.point_id
-- The two numbers the horizon is built from, each with where it came from.
-- An entered value always wins; the assumed capacity is never NULL.
CROSS JOIN LATERAL (
    SELECT
        COALESCE(p.capacity, st.assumed_capacity)                   AS capacity,
        CASE WHEN p.capacity IS NOT NULL THEN 'entered'
             ELSE 'assumed' END                                     AS capacity_source,
        COALESCE(p.collection_interval_s, p.measured_interval_s)    AS interval_s,
        CASE WHEN p.collection_interval_s IS NOT NULL THEN 'entered'
             WHEN p.measured_interval_s IS NOT NULL   THEN 'measured' END
                                                                    AS interval_source
) eff
-- The horizon arithmetic, once. Each step reads the one before.
CROSS JOIN LATERAL (
    SELECT
        -- The span is a horizon only while the buffer is full, judged
        -- against the effective capacity.
        CASE WHEN c.station_count >= eff.capacity
             THEN c.observed_span_s END                             AS current_full_span_s,
        -- Seen with a count, and the count is below the effective capacity.
        (c.station_count IS NOT NULL
             AND c.station_count < eff.capacity)                    AS not_full
) fill
CROSS JOIN LATERAL (
    SELECT
        -- LEAST ignores a NULL operand, so this is the shortest of whatever
        -- exists and NULL only when neither does.
        LEAST(c.shortest_full_span_s, fill.current_full_span_s)     AS measured_horizon_s
) m
CROSS JOIN LATERAL (
    SELECT
        -- capacity x interval when either half was not entered. When both
        -- were, it is roll_horizon_s (the trigger's) and this stays NULL.
        CASE WHEN p.roll_horizon_s IS NULL AND eff.interval_s IS NOT NULL
             THEN LEAST(eff.capacity::bigint * eff.interval_s, 2147483647)::int
        END                                                         AS estimated_horizon_s
) est
CROSS JOIN LATERAL (
    SELECT
        m.measured_horizon_s,
        fill.current_full_span_s,
        fill.not_full,
        COALESCE(m.measured_horizon_s, p.roll_horizon_s, est.estimated_horizon_s)
                                                                    AS horizon_s,
        CASE WHEN m.measured_horizon_s IS NOT NULL   THEN 'measured'
             WHEN p.roll_horizon_s IS NOT NULL       THEN 'configured'
             WHEN est.estimated_horizon_s IS NOT NULL THEN 'estimated' END
                                                                    AS horizon_source,
        CASE WHEN m.measured_horizon_s IS NOT NULL   THEN 'measured'
             WHEN p.roll_horizon_s IS NOT NULL       THEN 'configured'
             WHEN est.estimated_horizon_s IS NOT NULL THEN 'estimated'
             WHEN fill.not_full                      THEN 'not_full'
             ELSE 'unknown' END                                     AS horizon_state
) hz
-- What the collector's last pass left behind, read two ways. Both are NULL
-- for a point never collected: there is no checkpoint to be behind of.
CROSS JOIN LATERAL (
    SELECT
        CASE
            WHEN c.last_record_ts IS NULL THEN NULL
            -- The station's oldest record is newer than our newest: whatever
            -- it wrote between the two has been overwritten uncollected.
            WHEN c.station_start > c.last_record_ts
                THEN 'station_start_past_checkpoint'
            -- The collector recorded an overwrite and has not collected past
            -- it. The gap row is written before the fetch, so a pass that
            -- found the loss and then failed leaves this and nothing else.
            WHEN EXISTS (
                     SELECT 1
                       FROM bas_data_gaps g
                      WHERE g.point_id = p.point_id
                        AND g.cause = 'roll_overwrite'
                        AND g.gap_end > c.last_record_ts)
                THEN 'overwrite_gap_open'
        END                                                         AS loss_evidence,
        CASE
            -- At the last check the station's newest record was already ours:
            -- the collector was up to date at that moment, by this database's
            -- clock. A quiet change-of-value history sits here for as long as
            -- it is quiet, with a newest record hours or months old.
            WHEN c.station_end IS NOT NULL
                 AND c.completeness_checked_at IS NOT NULL
                 AND c.last_record_ts >= c.station_end
                THEN c.completeness_checked_at
            -- The last check left records uncollected, or there has been no
            -- check: behind since the newest record held, as before.
            ELSE c.last_record_ts
        END                                                         AS behind_since
) ev;


-- =============================================================================
-- SECTION 3 - COMMENT ON
--
-- Every column of the view is in bas_v_data_dictionary, which is the model's
-- only description of what the data means.
-- =============================================================================

COMMENT ON VIEW bas_v_collection_health IS
'Per-point collection status. Cheap - reads checkpoints and one index probe of bas_data_gaps,
never scans the readings table.

roll_risk is the important column. "data_lost" means there is EVIDENCE the station overwrote
records nobody collected, and the collector has not yet collected past the loss: the oldest
record the station still held at the last check is newer than the newest record held here, or
the collector recorded a roll_overwrite gap that ends after it (loss_evidence says which). It is
never inferred from how old the newest record is - a quiet change-of-value history has an old
newest record and has lost nothing. Once the collector has collected past the loss the point is
no longer data_lost; the loss itself stays in bas_data_gaps for good. "at_risk" means the
collector has been behind for more than half of what the station keeps (seconds_behind against
horizon_s): nothing is known to be lost, and if it stays behind records will be overwritten.
"short_horizon" means the station keeps less history than four collector polls (under an hour
at the 15-minute poll): one missed run and records are overwritten. Those three, and
"never_collected", are a real risk of data loss. "buffer_not_full" means the station reports
fewer records than the capacity: nothing has been overwritten - informational, not a risk.
"roll_horizon_unknown" means no horizon can be worked out: no full buffer has been seen, no
interval is entered or measured to multiply the capacity by, and the station reports no count.
It is a gap in what we know, NOT safety and NOT a measured risk. Never render it green.
"stopped_at_station" and "empty_at_station" are histories the platform has hidden because they
stopped recording, or never recorded, on the station while the station still answers for them
(bas_points.hidden_reason, stopped_since): nothing is being lost, so neither is a risk, and
neither is healthy - the trend is switched off on the station.

seconds_behind is how long the collector has been behind for this point, and it is NOT the age
of the newest record (that is seconds_since_last_record). When the last check found the
station''s newest record already held here, the collector was up to date at that check and
behind_since is the time of the check; otherwise behind_since is the newest record held.

horizon_s is the retention the risk is judged against, in this order: the MEASURED horizon (the
SHORTEST full-buffer span ever observed, LEAST-ed with the current full span); the CONFIGURED
capacity x collection_interval_s, both entered from Workbench; the ESTIMATED effective capacity x
effective interval, where the capacity may be the station''s assumed_capacity and the interval
may be the measured one. capacity_source (entered / assumed) and interval_source (entered /
measured) say which; every screen labels an assumed or measured number as such. A buffer is
"full" when the station''s count reaches the effective capacity.

A change-of-value trend has no collection interval and none is measured for it (its gaps are
uneven): its horizon is measured once the buffer fills, and until then it reads buffer_not_full.

completeness is the second important column, from the collector''s per-pass comparison of the
station''s own record count against what we hold inside the station''s span. "incomplete" means
the station holds records the platform does not, after asking for everything - not lost yet,
and not arriving on its own. "backfilling" resolves itself. "unknown" is not green.

Filter by point_role to separate "a point is stale" from "a point that matters is stale",
and by site_id to scope to one building. The view does not filter on bas_points.is_visible: a
hidden point is still collected and is still a row here.';

COMMENT ON COLUMN bas_v_collection_health.roll_risk IS
  'never_collected, data_lost (evidence of an overwrite the collector has not collected past; see '
  'loss_evidence), at_risk (the collector is behind by more than half the horizon; see '
  'seconds_behind), short_horizon (the horizon is under four collector polls), ok, buffer_not_full '
  '(informational), roll_horizon_unknown (no horizon can be worked out; not a risk figure, never '
  'green), stopped_at_station or empty_at_station (the platform has hidden the point because its '
  'history stopped, or is empty, on a station that still answers for it; not a risk, not healthy). '
  'The view decides; nothing re-derives it.';

COMMENT ON COLUMN bas_v_collection_health.seconds_since_last_record IS
  'The age of the newest record held for this point, in whole seconds: this database''s now() minus '
  'last_record_ts, which the STATION stamped. How long ago the point last recorded - NOT how far '
  'behind the collector is, which is seconds_behind. A change-of-value history that has not changed '
  'has a large value here and a small one there. NULL when never collected.';

COMMENT ON COLUMN bas_v_collection_health.behind_since IS
  'The instant the collector was last known to hold everything the station had for this point. '
  'completeness_checked_at when that check found the station''s newest record (station_end) already '
  'held here - the collector was up to date then; otherwise last_record_ts, the newest record held. '
  'NULL when never collected.';

COMMENT ON COLUMN bas_v_collection_health.seconds_behind IS
  'now() minus behind_since, in whole seconds: how long the collector has been behind for this '
  'point. What at_risk is judged on, against horizon_s. About one poll interval for a healthy '
  'point, however long ago it last recorded. NULL when never collected.';

COMMENT ON COLUMN bas_v_collection_health.loss_evidence IS
  'Why roll_risk is data_lost, or NULL when there is no evidence of loss. '
  '''station_start_past_checkpoint'': the oldest record the station still held at the last check '
  '(bas_sync_checkpoints.station_start) is later than the newest record held here (last_record_ts), '
  'so what the station wrote between the two was overwritten uncollected. ''overwrite_gap_open'': '
  'bas_data_gaps holds a roll_overwrite row for this point ending after last_record_ts - the '
  'collector recorded the loss and has not collected past it. Both clear when the collector '
  'collects past the loss; the gap row in bas_data_gaps stays.';

-- Re-stated for its last sentences only: the view now reads the mark to name
-- the two stopped states, and still filters nothing on it.
COMMENT ON COLUMN bas_points.is_visible IS
  'Whether this point is SHOWN: on the browsing screens and, since 2026-11-20, in reports, in '
  'the Analyze catalogue and in the stuck-value (plausibility) check. Hidden is for a point that '
  'is not building data - typically a JACE''s local copy of a history that is collected on its '
  'own via-parent station, logging a constant 0; since 2026-11-23 the platform hides such a copy '
  'itself, and since 2026-12-07 a history that has stopped or is empty at the station '
  '(hidden_source, hidden_reason, duplicate_of, stopped_since). REVERSIBLE, and never a collection '
  'decision: a hidden point is still collected, still checked for completeness, and must still be '
  'counted in every data-loss risk figure - a hidden point that starts losing history and says '
  'nothing is the 28 August failure again. The one exception is a point the platform has hidden as '
  'stopped or empty at the station, while that still holds: nothing is being lost, so it is counted '
  'on its own line and not at risk - by the platform''s screens and, since 2026-12-09, by '
  'bas_v_collection_health.roll_risk itself (stopped_at_station / empty_at_station). Compare '
  'is_active, which controls whether the point is FETCHED at all and whose cost is permanent. To '
  'take a point out of view, hide; never deactivate. Global rather than per-user, so one person''s '
  'hide is everyone''s. Set by a person in Settings -> Points, one point or a selection, audited as '
  'bas.point_visibility_changed; set by the platform only for the reasons in hidden_reason, audited '
  'as bas.point_auto_hidden / bas.point_auto_shown. Never written by the collector. The bas_v_* '
  'views do not filter on it: a hidden point is a row in every one of them.';
