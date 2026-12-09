-- AlterTable
ALTER TABLE "bas_points" ADD COLUMN     "stopped_since" TIMESTAMPTZ;


-- =============================================================================
-- Everything above this line is what the Prisma migration engine emits for the
-- schema.prisma change (less the kb_chunks HNSW DROP INDEX it always emits,
-- which must never ship - tests/kb-schema.test.ts). Everything below it was
-- written by hand, because Prisma cannot express it.
--
--   Section 1  Why: a history that stopped at the station is not data being
--              lost, and the platform now says so and hides it by itself.
--   Section 2  The CHECKs: two more reasons, and the date that goes with one.
--   Section 3  No backfill, and why.
--   Section 4  COMMENT ON.
--
-- ONE COLUMN, NO TABLE, NO VIEW. Both roles hold table-level grants on
-- bas_points, so neither setup-bas-analyze-role.sql nor
-- setup-bas-collector-role.sql needs a re-run after this migration.
-- =============================================================================


-- =============================================================================
-- SECTION 1 - what this is for
--
-- Read from production on 2026-12-07: thirteen points on CEI_AHU_7 and
-- CEI_AHU_8 have their newest reading on 5-8 January 2026. The collector reads
-- their station every fifteen minutes, the station answers for each history,
-- and it has nothing newer - the trend was stopped on the station eleven
-- months ago. Each has a measured roll horizon of one to four days, so the
-- view calls every one of them `data_lost` and they stood in "points at risk"
-- for a loss that is not happening. Three carry roles the reports read (two
-- cooling_valve_cmd, one outside_air_temp), so a report could judge a unit
-- from a value frozen in January.
--
-- From this migration on, the scheduler's point pass recognises such a point
-- (lib/modules/bas/stopped-points.ts holds the definition and its numbers;
-- lib/modules/bas/auto-hide-stopped.ts reads and writes), hides it exactly as
-- it hides a dead duplicate copy - hidden_source 'auto', its own reason - and
-- shows it again the moment a newer reading arrives. A hidden point is out of
-- reports, Analyze and the stuck-value check (2026-11-20) and is still
-- collected.
--
--   hidden_reason  'stopped_at_station'  it has readings, the newest is over
--                                        30 days old and at least 20 measured
--                                        roll horizons old, and the station
--                                        answered for this history within 24
--                                        hours with nothing newer.
--                  'empty_at_station'    it has never had a reading, the
--                                        station has listed it for over 30
--                                        days, and the station answered for it
--                                        within 24 hours with a count of zero.
--   stopped_since  the newest reading the point held when it was hidden as
--                  stopped. The status the screens show ("Stopped at the
--                  station since ...") holds only while the checkpoint's newest
--                  record still equals it, so the status cannot outlive the
--                  fact even if the pass that clears it stops running.
--
-- The bas_v_* views are NOT changed: `roll_risk` in bas_v_collection_health
-- still reads `data_lost` / `never_collected` for these points, for Grafana,
-- healthcheck.py and the model's SQL. The status is a reading of the
-- platform's screens (lib/modules/bas/shown-risk.ts), the same class of thing
-- as is_visible and label.
-- =============================================================================


-- =============================================================================
-- SECTION 2 - the CHECKs
--
-- The reason CHECK is widened by two values and otherwise unchanged: a reason
-- only while the PLATFORM has the point hidden. stopped_since and the stopped
-- reason travel as a pair, both ways - a stopped mark with no date could not
-- be told from one whose point has since recorded again.
-- =============================================================================

ALTER TABLE bas_points DROP CONSTRAINT bas_points_hidden_reason_check;

ALTER TABLE bas_points
  ADD CONSTRAINT bas_points_hidden_reason_check
  CHECK (
    hidden_reason IS NULL
    OR (hidden_reason IN ('duplicate_copy', 'stopped_at_station', 'empty_at_station')
        AND hidden_source = 'auto' AND NOT is_visible)
  );

ALTER TABLE bas_points
  ADD CONSTRAINT bas_points_stopped_since_check
  CHECK ((hidden_reason IS NOT DISTINCT FROM 'stopped_at_station') = (stopped_since IS NOT NULL));


-- =============================================================================
-- SECTION 3 - no backfill
--
-- Nothing is marked here. The first scheduler pass after the deployment
-- judges every point by the definition, with the collector's evidence as it
-- stands that minute, and writes one audit row per point it hides. A
-- migration that hid them would hide them with no audit row and on evidence
-- read at migration time rather than at the pass.
-- =============================================================================


-- =============================================================================
-- SECTION 4 - COMMENT ON
-- =============================================================================

COMMENT ON COLUMN bas_points.stopped_since IS
  'The newest reading this point held when the platform hid it as ''stopped_at_station'': the date its '
  'history stopped on the station. Set only with that hidden_reason, and always with it (a CHECK holds '
  'the pair). A reading newer than this shows the point again automatically. Platform-written; never '
  'written by the collector.';

COMMENT ON COLUMN bas_points.hidden_source IS
  'Who last decided is_visible. ''auto'': the automatic point pass (the BAS Reports scheduler job every '
  'pass, or "Run assignment now" in Settings) hid the point - as a dead duplicate copy, or because its '
  'history stopped or is empty at the station - or showed it again. ''manual'': a person did, through '
  'Settings - the Shown box, Hide or Show on a selection, or Unhide. NULL: nobody has decided; shown. '
  'The automatic pass never writes a ''manual'' point, hidden or shown. Backfilled ''manual'' for every '
  'point hidden before 2026-11-23 and every point whose visibility a person ever changed.';

COMMENT ON COLUMN bas_points.hidden_reason IS
  'Why the platform hid this point. ''duplicate_copy'': over the last seven days it read one value '
  '(or 99% of its readings were one value) while the point it matches on another station of the same '
  'building had at least 10 readings, more than 3 distinct values and a non-zero range - a JACE''s dead '
  'local copy of a history collected live elsewhere (lib/modules/bas/duplicate-copies.ts). '
  '''stopped_at_station'': it has readings, the newest is more than 30 days old and at least 20 times '
  'its MEASURED roll horizon old, and within the last 24 hours the collector asked the station for this '
  'history, the station answered, and its newest record is the one already held - the trend was stopped '
  'on the station, nothing is being lost (stopped_since holds the date). ''empty_at_station'': it has '
  'never had a reading, the station has listed the history for more than 30 days, and within the last '
  '24 hours the station answered for it with a record count of zero. Both in '
  'lib/modules/bas/stopped-points.ts. Set only while hidden_source is ''auto'' and the point is hidden; '
  'NULL otherwise.';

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
  'stopped or empty at the station, while that still holds: nothing is being lost, so the platform''s '
  'screens count it on its own line and not at risk. Compare is_active, which controls whether the '
  'point is FETCHED at all and whose cost is permanent. To take a point out of view, hide; never '
  'deactivate. Global rather than per-user, so one person''s hide is everyone''s. Set by a person '
  'in Settings -> Points, one point or a selection, audited as bas.point_visibility_changed; set by '
  'the platform only for the reasons in hidden_reason, audited as bas.point_auto_hidden / '
  'bas.point_auto_shown. Never written by the collector. The bas_v_* views do not filter on it.';
