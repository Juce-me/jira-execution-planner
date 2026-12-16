# Statistics Source Fixes and Legacy ↔ DELIVERY Range Compatibility: Implementation Plan

> **Status:** Not started (2026-12-16). Validated in two rounds by independent read-only reviews (see "Validation"); all confirmed findings applied. Implementation plan for [SUPPORT-statistics-source-fixes-and-era-compatibility-design.md](SUPPORT-statistics-source-fixes-and-era-compatibility-design.md) (the contract; decisions Q1–Q5 recorded there; deviations listed under "Deviations from the design"), on `feature/statistics-fixes-and-delivery-compat`. Postmortem: [MRT034](../postmortem/MRT034-stats-range-stamped-with-viewed-quarter.md). Related: [EXEC-stats-lineage-migration.md](EXEC-stats-lineage-migration.md) (its Task 0 live probe and Task 6 latency run stay owned there; this plan records the probe result it gates on).

## Goal

1. Every Sprint of a same-era range loads in Excluded Capacity, Effort Split, Project Track and Mono vs Cross (design section 1).
2. A Sprint that fails is a gap, never a zero, in every range view, and every failure message names an action that recovers it for the person reading it (section 2).
3. A range that crosses the Legacy → DELIVERY boundary sums Story Points as recorded, names each era's unit and marks the boundary; Excluded capacity stays a key list (Initiatives in DELIVERY, Epics in Legacy) and says when listed keys do not apply to an era (section 3, Q1, Q3).
4. Lead Times' Legacy → DELIVERY lineage through `Relates` is tested on the real link shape and cannot fail silently when a cross-era pair uses another link type (section 4, Q4).

One PR (Q2) in three ordered steps: Step 1 = Tasks 1–5, Step 2 = Tasks 6–11, Step 3 = Tasks 12–14; Tasks 15–16 close it.

## Deviations from the design

Decided while planning, from the validation round; the design is updated to match in the same commit.

- **Refresh keeps its contract.** The header button "Refresh tasks and sprints from Jira" keeps refetching every Sprint (it clears `excludedCapacityCacheRef` through `resetStatsTransientRefs` and sends `refresh: true`). The only change is that a partial result is never stored under the `range::` key, so the next non-forced load of the same range (returning to the view, changing and restoring the range) fetches only the Sprints that are missing, and the header Refresh retries everything. No new "retry failed" control.
- **No recomputed `meta.lineage` for capacity views and no `incompleteKeys`.** Nothing renders `meta.lineage` outside Lead Times (`StatsPanel.jsx`, cohort note only), so recomputing it in the chunk merge would produce a value no one sees. Dropped from this PR; recorded in `docs/TODO.md` for the view that first needs it.
- **Failure sentences render as `stats-note` lines**, not in the monospace `cohort-warnings` block the design's finding F-B criticises. Lead Times' own `cohort-unavailable` note is unchanged.
- **Non-canonical Sprint names are sent unstamped.** The server parses `quarter` (`catalog_selectors` → `parse_quarter`, 400 `invalid_quarter` for "2026Q4 S1"), and such a Sprint is never in a configuration's in-range catalog (`in_range_sprints` keeps canonical names only), so stamping it can only fail.
- **Parentless rows** in Mono vs Cross are stated in its note with a count and the next action ("N items have no parent in Jira and are not counted. Set their parent in Jira."), not as a new chart figure.

## Rules that apply to every task

- Read the instruction chain (root `AGENTS.md`, `docs/plans/AGENTS.md`, nested `AGENTS.md` under a touched directory) and the target file before editing; locate code **by symbol**. Line numbers quoted here are anchors from `7c1328ed`.
- Test first: write the failing test, run it to see it fail, then implement.
- Never edit `frontend/dist`; run `npm run build` before any check that reads it.
- Commands: backend `.venv/bin/python tests/run_isolated_runtime_tests.py <module>`; frontend unit `node --test <file>`; Chromium `npm run build` then `npm run test:frontend:ui -- <spec>` (desktop Chromium only).
- Structure budgets: `dashboard.jsx` is at its exact ceiling and `StatsPanel.jsx` has about 40 lines of headroom; `useStatsDerivedB` is a reviewed hook. Any task that grows a registered file past its ceiling or edits a reviewed hook re-syncs that file's ceiling, aggregates, `unresolved` inventory and `sourceDigest` in `scripts/extraction_lint/owner_budgets.json` in the same commit, then runs `scripts/extraction_lint/run.sh` (the only check of `sourceDigest`; no CI runs it) and `.venv/bin/python tests/run_isolated_runtime_tests.py tests.test_codebase_structure_budgets`. Prefer moving new pure logic into the stats builder modules over growing the hook. Never golf unrelated lines.
- Live data is read-only and transient: numbers only, no saved screenshots, the operator signs in. No real issue keys in committed files or fixtures.
- Checkpoint commit after each task's focused checks pass, as the configured noreply identity, descriptive subject, no attribution trailer; read `git show --stat HEAD` and `git status` after each commit.
- Focused runs skip Scenario suites (no task touches a contract Scenario consumes); the full `make verify` run in Task 16 runs everything.

## File Map

| File | Change | Tasks |
|---|---|---|
| `frontend/src/api/engApi.js` | Modify `fetchExcludedCapacityStatsSource`: optional per-Sprint `context` stamped with `contextSelector`, replacing `scoped` + ambient `stampBody` | 1 |
| `frontend/src/api/statsApi.js` | Modify `fetchProjectTrackPhaseDurations`: accept a per-era context | 9 |
| `frontend/src/api/jiraCatalogApi.js` | Reuse the existing capacity-issue lookup wrapper (or add a thin one beside it) for Statistics | 10 |
| `frontend/src/workStructure/configurationContext.js` | Read (`contextSelector`, `canonicalQuarter`, `quarterFromSprintName`, `configurationForQuarter` if here); modify only for a pure helper | 1, 6 |
| `frontend/src/stats/useStatsData.js` | Modify `sprintScoped`; both source call sites (automatic `runAutomaticStatsRead`, `fetchSprintChunk`); range-cache write; error parsing; `workSummaries` input; per-era phase request; the four stats-source cache-key sites; the key-applicability request and its cache | 1, 2, 3, 6, 7, 9, 10 |
| `frontend/src/stats/excludedCapacityStats.js` | Modify `buildSprintSourceFailureChunk`, `loadExcludedCapacityStatsSourceChunks` (`meta.sprintId` on every chunk, true loaded count), `mergeExcludedCapacityStatsSourceChunks` (reasons, era tag), the range builders, `summarizeEffortTypeSplitTotals` (No Allocation); new pure helper for the range-cache rule | 2, 3, 7, 8 |
| `frontend/src/stats/projectTrackStats.js` | Modify `buildProjectTrackSprintSeries`, `buildProjectTrackBreakdownRows`, `buildProjectTrackColumnSplit` (gaps), `CLOSED_EPIC_STATUSES` use per era if Task 0.4 requires | 3, 8 |
| `frontend/src/stats/ExcludedCapacityLineChart.jsx` | Modify `valueFor`, axis max, path segments, `resolveHoverPoint`, `detailTextFor` for null values; boundary divider | 3, 10 |
| `frontend/src/stats/ProjectTrackSprintChart.jsx` | Modify: unavailable Sprint drawn as a gap, not `|| 0`; boundary divider | 3, 10 |
| `frontend/src/stats/StatsPanel.jsx` | Modify: shared unavailable note and failure sentences in Excluded, Project Track and Mono vs Cross; `scopeLine` wording; Mono vs Cross scope line and Range card; `combinedScope` gate for the No Allocation legend and copy; boundary note; key-applicability statement | 4, 8, 10 |
| `frontend/src/stats/StatsUnavailableNote.jsx` | Create: one component for the unavailable note and failure sentences (registered in `docs/design-system.md`) | 4 |
| `frontend/src/stats/statsScope.js` | Modify: reuse `classifyPeriods`; range-aware label; code → sentence helper with audience (administrator / not) | 4, 10 |
| `frontend/src/stats/statsLineage.js` | Modify `lineageNoteText`: other-link-type sentence | 13 |
| `frontend/src/dashboard.jsx` | Modify the `useStatsDerivedB` call: pass `workBootstrap.summaries` | 6 |
| `jira_server.py` | Modify the cohort lineage meta (`otherTypeLinked`, `linkTypesSeen`) | 13 |
| `backend/services/stats_lineage.py` | Modify: a second pass over non-`Relates` links with the same opposite-side and level test as the `Relates` path | 13 |
| `frontend/src/styles/stats/excluded-capacity.css` | Modify only for the note and divider hooks (`pointer-events: none` on the divider) | 4, 10 |
| `tests/test_work_structure_write_builders.js` | Modify: per-Sprint own-quarter body (both eras), non-canonical name unstamped, mixed-era unstamped, mid-flight abort through `fetchExcludedCapacityStatsSource` | 1 |
| `tests/test_work_structure_stats.js` | Modify: phase request per era (`statsApi.js` test at the existing phase case); summaries resolver; the existing merge case | 6, 7, 9 |
| `tests/test_frontend_api_source_guards.js` | Read; unpromoted bodies unchanged (must stay green) | 1 |
| `tests/test_work_structure_catalogs.py` | Modify: the real `admit_sprint_source` with a fake `snapshot_loader` admits an own-quarter Sprint per era and still rejects a mismatched quarter (`tests/test_work_structure_stats.py` mocks `admit_sprint_source`, so it cannot prove this) | 1 |
| `tests/test_excluded_capacity_stats.js` | Modify: reasons, range-cache rule, loaded count, gaps in builders, era tag and merge rule, mixed-era Effort Split totals | 2, 3, 7, 8 |
| `tests/test_project_track_stats.js`, `tests/test_project_track_phase_stats.js` | Modify: gaps, per-era closed statuses, per-era phase keys | 3, 8, 9 |
| `tests/test_project_track_phase_api.py` | Modify only if no case pins the per-request `PROJECT_TRACK_PHASE_MAX_EPICS` cap | 9 |
| `tests/test_stats_panel.js` | Modify: shared note in three views, sentences per audience, Range card, scope line, No Allocation gate, boundary note, key-applicability statement, chart null handling (server-rendered) | 3, 4, 8, 10 |
| `tests/test_excluded_capacity_stats_source_guards.js` | Modify where it pins `ExcludedCapacityLineChart` / `StatsPanel` source text that these tasks change; run it in every UI task | 3, 4, 10 |
| `tests/test_stats_lineage.py`, `tests/test_stats_lineage_api.py`, `tests/test_stats_lineage.js` | Modify: real-shape fixtures, new cases, other-link-type counting | 12, 13 |
| `tests/ui/work_structure_stats_epm.spec.js` (or a sibling spec reusing its `mockApp`) | Modify: full-app promoted-workspace range cases with a quarter-enforcing source mock | 5, 11 |
| `tests/ui/stats_panel_stub.js`, `tests/ui/stats_lineage.spec.js` | Modify only for panel-only rendering cases (note, divider geometry) | 5, 11 |
| `docs/features/statistics.md`, `docs/ontology.md`, `docs/README_ANALYTICS.md`, `docs/design-system.md`, `docs/TODO.md`, `docs/postmortem/MRT034-…`, `docs/postmortem/README.md`, `docs/plans/EXEC-stats-lineage-migration.md`, `docs/plans/README.md`, the design doc | Modify (Task 15; the design doc in this commit) | 15 |
| `scripts/extraction_lint/owner_budgets.json`, `tests/test_codebase_structure_budgets.py` | Modify only to re-sync a ceiling or digest | any |

Every path exists at `7c1328ed` except `StatsUnavailableNote.jsx` (Create); Task 0 re-checks with `rg --files`.

## Task 0: Settle the open facts (read-only, no code)

Record each answer under "Task 0 record" before Task 1. Stop and ask the operator if an answer changes a decision.

1. **Copy targets and audience.** Confirm the header refresh button's title ("Refresh tasks and sprints from Jira", `dashboard.jsx`), the admin path Settings → Admin → Project config → configuration → Scope → "Refresh Sprint values" (`AdminSettingsTabs.jsx`, `WorkConfigurationsEditor.jsx`), the Department path Settings → Departments → Excluded capacity / Ad Hoc capacity (`TeamGroupsSettings.jsx`), and that `workSetupNotice.canEditSettings` and `adminContacts` reach `StatsPanel` (the `UnconfiguredWorkspaceNotice` pattern) for audience-specific sentences.
2. **Key applicability request.** `/api/settings/capacity-issues` (`get_capacity_issues`) resolves keys to issue types; `useCapacityIssueDetails` is used only by Settings and stores `null` for unresolved keys, so Statistics needs its own request. Confirm `KEY_BATCH_SIZE` and the response shape (type id and name), and that Excluded + Ad Hoc lists fit one batch for current Departments' maximum list size; otherwise batch and record the bound.
3. **Team field across eras.** From the configuration summaries' field mappings, confirm both configurations use the same Team field; if not, Task 8 names each era's Team rows separately.
4. **DELIVERY closed statuses.** Compare `CLOSED_EPIC_STATUSES` (`projectTrackStats.js`) with DELIVERY Initiative statuses in configuration data or synthetic fixtures; a mismatch becomes a Task 8 test.
5. **Sprint matcher.** Read `taskMatchesSprint`; record whether two canonical quarter names can collide by substring; if so, add a regression in Task 3.
6. **Exact Sprint name.** Confirm the client's `availableSprints[].name` is the same string the server compares in `admit_sprint_source`, and which Sprints in the merged catalog can have non-canonical names.
7. **Failure codes.** List every `error` value the source route can return (`sprint_catalog_mismatch`, `sprint_catalog_pending`, `configuration_incomplete`, `config_storage_unavailable`, `invalid_quarter`, the Jira-failure sentence, timeouts) and confirm the sentence map in Task 4 covers each, with anything else mapped to `unknown`.
8. **Cross-era duplicate keys.** Check whether one issue key can appear in chunks of both eras (a leaf carried across Sprints of both configurations); record the answer for Task 7's merge rule.

## Step 1: source fix and unavailable-never-zero

### Task 1: send each Sprint's own quarter

- Test first (`node --test tests/test_work_structure_write_builders.js`):
  - Legacy context viewed at 2026Q4: requests for the 2026Q2, 2026Q3 and 2026Q4 Sprints carry `quarter` equal to each Sprint's exact name and the same `configurationId`, `configurationRevision`, `configurationDigest`;
  - DELIVERY context viewed at 2027Q2: the 2027Q1 Sprint carries `quarter: "2027Q1"`;
  - a Sprint outside the viewed configuration's range is unstamped (mixed-era unchanged);
  - a Sprint whose name is not a canonical quarter is unstamped;
  - a call through `fetchExcludedCapacityStatsSource` with a per-Sprint context is still aborted and discarded when the active work context changes mid-flight (the abort keys on the module-level active context in `requestContext.js`, not on the stamp).
- Backend (`.venv/bin/python tests/run_isolated_runtime_tests.py tests.test_work_structure_catalogs`): the real `admit_sprint_source`, with a fake `snapshot_loader` holding one Legacy and one DELIVERY configuration, admits a Sprint whose `quarter` equals its own name for each era and still raises `sprint_catalog_mismatch` for the viewed quarter of a different Sprint (this pins the server half of the regression; the route test in `tests/test_work_structure_stats.py` mocks `admit_sprint_source`).
- Implement: `fetchExcludedCapacityStatsSource` takes `context` (or `null`) and stamps `contextSelector(context)`; `sprintScoped(id)` becomes a function returning `{...workContext, quarter: sprint.name}` when `sprintInContext` holds **and** `canonicalQuarter(sprint.name) === sprint.name`, else `null`; pass it at both call sites.
- Expected: new tests fail before and pass after; `node --test tests/test_frontend_api_source_guards.js` stays green.

### Task 2: structured failure reasons and a range cache that never keeps a partial result

- Test first (`node --test tests/test_excluded_capacity_stats.js`), on pure helpers:
  - `buildSprintSourceFailureChunk` records `meta.unavailableReasons[sprintId]` = the response's `error` when it is a known code (Task 0.7), `timeout` for the 30 s abort, otherwise `unknown`, and **no longer writes** "Sprint N excluded capacity source failed: <code>" into `meta.warnings`; the merge unions reasons;
  - every chunk carries `meta.sprintId`, stamped in `fetchSprintChunk` before it is cached (so cached chunks reused by the automatic path carry it too) and on the fresh chunk in the automatic commit; the loader returns `loadedSprintCount` = Sprints that loaded (failures are not counted as loaded);
  - a new helper `shouldStoreRangeResult(meta)` is false when any Sprint is unavailable.
- Implement: keep the server code in `fetchSprintChunk`'s error; use the helper before the `range::` write in the effect (both the progressive and automatic paths); the automatic path writes the range key only when all chunks are present (unchanged) and none is a failure.
- Prove in the full-app spec (Task 5): after a partial load, leaving and re-entering the view requests only the missing Sprint; the header refresh requests every Sprint; the partial-load result is recorded once per load (`recordExplicit` with `partial`, `useStatsData.js`).

### Task 3: gaps, not zeros, in every range builder and chart

- Test first (`node --test tests/test_excluded_capacity_stats.js tests/test_project_track_stats.js tests/test_stats_panel.js`): with one of three Sprints unavailable,
  - per-Sprint series keep the Sprint's x position with a `null` value: `buildExcludedCapacityLineSeries`, `buildExcludedCapacityTimeSeries`, `buildEpicTeamCrossShareLineSeries`, `buildEpicTeamModeSprintRows`, `buildProjectTrackSprintSeries`;
  - totals and shares exclude the Sprint (already true because failure chunks carry no issues; these are pins, not test-first failures): `buildEffortTypeSplitRows`, `buildEpicTeamModeShare`, `buildEpicTeamModeOverall`, `buildProjectTrackBreakdownRows`, `buildProjectTrackColumnSplit`;
  - `ExcludedCapacityLineChart` (server-rendered): the path breaks at the null, no circle there, axis max ignores nulls, hover resolution skips nulls, the readout never shows "0" for the gap;
  - `ProjectTrackSprintChart`: the unavailable Sprint has no bar (not a zero bar) and is labelled unavailable.
- Implement: builders accept `unavailableSprintIds` (from `meta`); `valueFor` returns `null` for a missing value; the max, `resolveHoverPoint` and `detailTextFor` skip nulls; path generation starts a new `M` segment after a null; `ProjectTrackSprintChart` stops using `|| 0` for unavailable Sprints.

### Task 4: one unavailable note, sentences per audience, Mono vs Cross scope

- Test first (`node --test tests/test_stats_panel.js tests/test_excluded_capacity_stats_source_guards.js`):
  - Excluded Capacity, Project Track and Mono vs Cross render `StatsUnavailableNote`: "Unavailable periods (not zero): …" plus one `stats-note` sentence per failed Sprint, the code in the hover `title`; no `cohort-warnings` text contains a failure code;
  - sentences per audience: an administrator sees the exact control path; anyone else sees "ask an administrator (names) to …" with `adminContacts`; texts follow design section 2 with the targets from Task 0.1, and `sprint_catalog_pending`, `invalid_quarter` and `unknown` have their own sentences;
  - Mono vs Cross renders the scope line and, when relevant, the parentless-rows sentence (Deviations);
  - the scope line reads "<children> grouped by <parent>" ("Stories grouped by Epic" in Legacy, "Epics grouped by Initiative" in DELIVERY);
  - the Mono vs Cross Range card (the only Range card) reads "2 of 3 loaded" from `unavailableSprintIds`.
- Implement: create `StatsUnavailableNote.jsx` using `classifyPeriods` and the `stats-note` class; the sentence helper lives in `statsScope.js`; replace the two inline notes (`excluded-capacity-unavailable`, `project-track-unavailable`; no CSS or test depends on them) and add the note to Mono vs Cross; fix `scopeLine`.

### Task 5: Step 1 browser proof and replay

- Full-app Chromium on `mockApp` from `tests/ui/work_structure_stats_epm.spec.js` (two configurations, request log): the `/api/stats/excluded-capacity-source` mock enforces the server rule (409 `sprint_catalog_mismatch` when a stamped `quarter` differs from the Sprint's name), so the case fails without Task 1. Fixtures: a three-quarter Legacy range viewed at its last quarter and a two-quarter DELIVERY range viewed at its last quarter (synthetic keys).
  - For Excluded Capacity, Mono vs Cross and Project Track: every source request's `quarter` equals its Sprint name; no unavailable note; one point or bar per Sprint.
  - With one Sprint forced to fail: the note lists it; the line has a gap (no circle and no hover target at that x; the readout works on the points either side, pointer-positioned inside the panel); the sentence shown matches the audience; re-entering the view requests only that Sprint; the header refresh requests all; no visible text contains the raw failure code.
  - Settled element-level geometry for the note (inside its panel, no clip, not overlapping the chart).
- Replay (operator-visible, read-only): `npm run build`, confirm the server on port 5050 serves this checkout's current bundle, then in the already-open local dashboard view 2026Q4 with range 2026Q2–2026Q4 in Excluded Capacity and Mono vs Cross; record only "all three quarters loaded: yes/no". Nothing saved.

## Step 2: mixed-era compatibility

### Task 6: give the stats hooks every configuration's summary

- Test first (`node --test tests/test_work_structure_stats.js`): a pure resolver maps a Sprint to its owning summary by quarter (the `configurationForQuarter` rule), for a Legacy Sprint, a DELIVERY Sprint and a non-canonical name (none).
- Implement: pass `workBootstrap.summaries` from the `useStatsDerivedB` call in `dashboard.jsx` as `workSummaries` (id, revision, digest, model, quarter range, `roleTypes`). Request stamping does **not** change: other-era Sprints stay unstamped; the resolver only names the era for tagging (Task 7), the per-era phase request (Task 9) and key applicability (Task 10).

### Task 7: era tag at merge

- Test first (`node --test tests/test_excluded_capacity_stats.js`):
  - every merged row carries `fields.workConfigurationId` and `fields.workModel` (`legacy` | `rnd_2027`) of the configuration owning its chunk's `meta.sprintId`;
  - progressive merges (`onProgress`) and the automatic background-refresh merge (`runAutomaticStatsRead` commit, which merges a fresh chunk with cached ones without the loader) tag the same way;
  - when one key appears in chunks of both eras (Task 0.8), the kept payload is the one `mergeIssuePayload` keeps today and the tag follows that payload; the test pins it.
- Implement in `mergeExcludedCapacityStatsSourceChunks` with a `sprintId → summary` resolver passed by the caller.

### Task 8: era-aware Effort Split, Mono vs Cross and Project Track

- Test first, mixed set without links (`node --test tests/test_excluded_capacity_stats.js tests/test_project_track_stats.js tests/test_stats_panel.js`):
  - the No Allocation segment, legend and copy appear whenever any in-range row is DELIVERY, whatever quarter is viewed: replace the `combinedScope` gate in `StatsPanel.jsx` with "any row tagged `rnd_2027`"; `summarizeEffortTypeSplitTotals` gains `nonePoints` / `nonePercent` so the cards and segments sum to 100;
  - Mono vs Cross buckets are Epic × Sprint for Legacy rows and Initiative × Sprint for DELIVERY rows, by tag; parentless rows are counted for the note;
  - Project Track applies each era's closed statuses if Task 0.4 found a difference.
- Implement in `StatsPanel.jsx`, `summarizeEffortTypeSplitTotals`, the Mono vs Cross builders and `projectTrackStats.js`.

### Task 9: per-era phase request and cache keys

- Test first (`node --test tests/test_work_structure_stats.js tests/test_project_track_phase_stats.js`): parent keys are split by `fields.workConfigurationId`, one phase request per era stamped with that era's context (quarter = latest in-range Sprint name of that era); the two responses merge by concatenating `epics` and OR-ing `meta.truncated`; each request is bounded server-side by `PROJECT_TRACK_PHASE_MAX_EPICS` (`jira_server.py`), so the total is one cap per era in range, at most two (a backend case in `tests.test_project_track_phase_api` pins the per-request cap if none does today); the four stats-source cache-key sites in `useStatsData.js` include `catalogContextKey` of every configuration touched by the range, and a revision change in either era invalidates; the cohort uses of `statsWorkCatalogKey` stay as they are.
- Implement in the phase effect (`useStatsData.js`) and `fetchProjectTrackPhaseDurations` (`statsApi.js`).

### Task 10: range-aware labels, boundary note and key applicability

- Test first (`node --test tests/test_stats_panel.js tests/test_excluded_capacity_stats_source_guards.js`):
  - a crossing range's scope label reads "2026Q4 · Legacy → 2027Q2 · DELIVERY"; single-era ranges keep today's label;
  - controls naming the parent use the viewed era's word only for a single-era range, otherwise "Excluded Epics / Initiatives";
  - the boundary note appears once for a crossing range ("2026Q4 and earlier: Legacy, Stories · 2027Q1 and later: DELIVERY, Epics. Points are summed as recorded.") and never for a single-era range;
  - per-Sprint charts (`ExcludedCapacityLineChart`, `ProjectTrackSprintChart`) draw one divider between the last Legacy and first DELIVERY Sprint, with `pointer-events: none`;
  - key applicability: one request to `/api/settings/capacity-issues` when a capacity view (Excluded Capacity, Project Track) is open, the range crosses into an era, and the Department's Excluded or Ad Hoc list is non-empty, within `KEY_BATCH_SIZE`, cached by the list signature so revisiting the view sends nothing; no request when the list is empty; a key applies to an era when its type matches that era's parent type (by type id in DELIVERY, by type name in Legacy, from `roleTypes`); an unresolved key counts as "could not be checked", never as "does not apply"; the statement shows only when an era has listed keys and none apply, and names the same edit target for every reader (Settings → Departments → Excluded capacity / Ad Hoc capacity; Department lists are editable by every signed-in user, so no "ask an administrator"), from one helper so target and audience can change together when the list moves to the planned admin-only per-configuration list.
- Implement in `statsScope.js`, `StatsPanel.jsx` and both charts.

### Task 11: Step 2 browser proof

- Full-app Chromium on `mockApp` with a Legacy-viewed range containing DELIVERY Sprints, and the reverse: the boundary note and divider render once at the boundary x; hover readouts work on both sides of the divider; the No Allocation segment and legend are present in both; labels are range-aware; viewed-era Sprints carry their own name as `quarter` and other-era Sprints are unstamped; the phase request is split per era; the key-applicability statement appears for a Department whose list holds only Legacy keys; exactly one `/api/settings/capacity-issues` request per list signature, and none when the list is empty. Settled element-level geometry for the note and divider, and one screenshot for the PR.

## Step 3: Lead Times proof

### Task 12: real-shape fixtures

- `tests/test_stats_lineage.py`, `tests/test_stats_lineage_api.py`, `tests/test_stats_lineage.js` (`.venv/bin/python tests/run_isolated_runtime_tests.py tests.test_stats_lineage tests.test_stats_lineage_api`; `node --test tests/test_stats_lineage.js`): fixtures use the shape recorded in design F-C: link `type` `{id, name: "Relates", inward: "relates to", outward: "relates to"}`; stub `id`, `key`, `fields.summary`, `fields.status` (with `statusCategory`), `fields.priority`, `fields.issuetype` (`id`, `name`, `hierarchyLevel`, and `subtask` at planning level). The link on the Initiative is `outwardIssue` (observed); the reverse on the Epic is `inwardIssue` (inferred until Gate L1). Terminal states come from `status.name`, which the matcher reads.
- New cases: Initiative created in a Legacy-owned quarter; Last N with a Legacy selector; a counterpart returned without its back-link; an Initiative with no child Epics whose Legacy Epic is open; the unset-default `STATS_LINEAGE_LINKS`.
- Expected: all pass without matcher changes; a failure is a real defect, fixed here and recorded.

### Task 13: no silent miss on another link type

- Test first (same modules): a link between a Legacy item and a DELIVERY item at matching levels (the same side and level test the `Relates` path applies) but of another type is counted in `meta.lineage.otherTypeLinked` (number of such pairs) and listed in `meta.lineage.linkTypesSeen` (distinct type names only), and is never combined; a pair seen from both ends counts once (deduplicated like the overlap pairs in `_scan`); links between two items of one era, and links whose levels do not match, are never counted, whatever their type; the Lead Times note reads "N Legacy–DELIVERY pairs are linked with a type other than Relates, so they are not combined. Link them with Relates in Jira." and appears only when N > 0.
- Implement: in `stats_lineage.py` add a second scan over non-`Relates` links (`_scan` drops them before the side test today) reusing the side and level checks; surface both fields in the cohort meta (`jira_server.py`); add the sentence in `lineageNoteText` (`statsLineage.js`).

### Task 14: live gates (operator-run, numbers only)

- **Gate L1 (planning level).** One read-only issue read of a Legacy Story with a `Relates` link to a DELIVERY Epic (the operator's browser or their connected Jira tool): record type name, stub `issuetype.hierarchyLevel`, `issuetype.subtask`, and on which issue `inwardIssue` / `outwardIssue` sits. Record no issue keys. If `subtask` is absent, Task 12's planning fixture and the matcher's unrestricted Legacy match are revisited before publication.
- **Gate L2 (route).** For one known pair with DELIVERY work, the cohort route's network response shows one lineage row, `meta.lineage` counts it, the start is the earliest start of the pair, the end the Initiative's terminal date (or today while open). Counts only.
- Results go here and under the lineage plan's Task 0. A failed gate blocks publication, not Steps 1–2 work.

## Closing

### Task 15: analytics, design system and docs

- `docs/README_ANALYTICS.md`: extend the existing "Statistics lineage collapse" row with the Lead Times other-link-type sentence, and add one no-event row for the range-view readouts (shared unavailable note and sentences, Mono vs Cross scope line and Range card, parentless-rows sentence, boundary note and divider, key-applicability statement): trigger none, `event_type=none`, `event_name=none`, `feature_name=statistics`, reason, and the note that returning to a range after a partial load now issues a new request and so one more `api_result`. No GA4 runbook change. Run `.venv/bin/python -m unittest tests.test_agents_md_learnings`.
- `docs/design-system.md`: register `StatsUnavailableNote`, the `stats-note` reuse, and the divider hook with any ratchet allowance.
- `docs/features/statistics.md`: per-Sprint own quarter, gaps in every range view, sentences per audience, Refresh rule, mixed-era labels and boundary, key applicability, the Lead Times other-link-type sentence.
- `docs/ontology.md` (never line 3; touched sections' `Verified on` only): Statistics source, Excluded capacity (key-applicability statement), Legacy ↔ DELIVERY lineage (`otherTypeLinked`, `linkTypesSeen`).
- `docs/TODO.md`: the dropped capacity `meta.lineage` display, and any gate item still unverified at publication.
- MRT034: status Resolved with commit and verification; its `docs/postmortem/README.md` row.
- Lineage plan: Gate L1/L2 results under its Task 0.

### Task 16: full verification and publication readiness

- `PATH=/opt/homebrew/opt/node@20/bin:$PATH make verify` (or any Node 20 first on `PATH`); read `tmp/verification/result.json`; every required stage passes; record elapsed time and stage verdicts here. Run `scripts/extraction_lint/run.sh` once more on the final tree.
- Server check: `.venv/bin/python jira_server.py` starts without pre-banner warnings and `curl http://localhost:5050/api/test` answers (from a worktree, another port).
- Tick each Acceptance Checklist row against evidence.
- At publication: rename this plan to `DONE-…`, set its status, Outcome and Current Accuracy, update the `docs/plans/README.md` link and every reference, in the publishing commit; the operator confirms before push.

## Acceptance Checklist

| # | Claim | Proof |
|---|---|---|
| A1 | Same-era multi-quarter ranges load every Sprint, both eras | Task 1 node and backend tests; Task 5 full-app spec with the quarter-enforcing mock; Task 5 replay record |
| A2 | The stamp is the Sprint's exact name; non-canonical names unstamped; mismatches still rejected | Task 1 tests |
| A3 | Stale-context abort unchanged | Task 1 abort test through `fetchExcludedCapacityStatsSource` |
| A4 | A failed Sprint is a gap, never a zero, in the Excluded trend, Effort Split, Project Track and Mono vs Cross, in builders and charts | Task 3 tests; Task 5 full-app gap and hover assertions |
| A5 | Every failure shows a sentence with a working action for its audience and no raw code; partial results are never range-cached; header Refresh refetches all | Task 2 helper tests; Task 4 panel tests; Task 5 request-count and text assertions |
| A6 | Mono vs Cross shows the note, sentences, scope line and a true "N of M loaded" | Task 2 loaded-count test; Task 4 panel tests; Task 5 |
| A7 | Scope line reads children grouped by parent | Task 4 panel test |
| A8 | Rows carry their era, including after a background refresh; No Allocation shows whenever DELIVERY rows exist; Effort Split totals sum to 100 | Task 7 (progressive and automatic merge) and Task 8 tests; Task 11 |
| A9 | Each era's phase request and cache keys use its own configuration; fan-out bounded | Task 9 tests; Task 11 request log |
| A10 | Crossing ranges show range-aware labels, one boundary note and one non-interactive divider | Task 10 tests; Task 11 geometry and screenshot |
| A11 | Excluded stays key-based; the statement shows only when an era's listed keys do not apply, never on a failed lookup, and costs one cached request per list signature, none for an empty list | Task 10 tests; Task 11 request counts |
| A12 | Lineage matcher passes on the real link shape and the new cases | Task 12 tests |
| A13 | A cross-era non-`Relates` pair is visible with a next action; same-era and level-mismatched links never counted | Task 13 tests |
| A14 | Planning-level link shape and the cohort route verified on real data | Task 14 Gate L1 and L2 records |
| A15 | Analytics, design-system, ontology, feature docs and TODO updated; MRT034 resolved | Task 15 diff; `tests.test_agents_md_learnings` |
| A16 | Full suite green with Node 20; extraction lint green; server starts clean | Task 16 `result.json`, lint output, `/api/test` |

## Task 0 record

Not started.

## Validation

**Round 1 (2026-12-16).** Three independent read-only reviewers, each given only this plan and the design: (1) source of truth and contracts, (2) verification quality, (3) UI, analytics and project rules. No Blocker. Every finding below was checked against source before it was applied.

- P1 applied: the Refresh contract (Refresh refetches all; only partial range caching changes); the Chromium harness (moved to the full-app `mockApp` with a quarter-enforcing mock; the panel stub cannot see requests); chunks carry no Sprint id (loader stamps `meta.sprintId`); the loader counts failures as loaded ("N of M" from `unavailableSprintIds`); the abort test must go through `fetchExcludedCapacityStatsSource`; key applicability needs its own lazy request and must treat an unresolved key as unchecked; File Map gaps (`statsApi.js`, `projectTrackStats.js`, `ProjectTrackSprintChart.jsx`, Project Track tests, `test_work_structure_stats.py`, the source-guard test, the full-app spec).
- P2 applied: the No Allocation gate lives in `StatsPanel.jsx` and the totals lack `nonePoints`; non-canonical names (sent unstamped); failure codes enumerated with `unknown`; `roleTypes` in the summaries; `otherTypeLinked` count and a second non-`Relates` scan; capacity `meta.lineage` dropped (no consumer); chart nulls in axis, hover and readout; `ProjectTrackSprintChart` zero bars; sentences as `stats-note`, not `cohort-warnings`; audience-specific copy and real control names; parentless rows decided as a note; analytics `feature_name=statistics` and the existing lineage row; docs list completed; `sourceDigest` checked by `scripts/extraction_lint/run.sh`; hover edge and divider assertions; four cache-key sites and the phase fan-out bound.
- Minor applied: null-with-position for per-Sprint series; Range card exists only in Mono vs Cross; test files named for Tasks 9 and 13; full run is not filtered; replay checks the served bundle; Gate L1 method and no keys recorded.
- Not applied: none.

**Round 2 (2026-12-16).** One fresh read-only reviewer on the revised plan and design. No Blocker. Applied after checking source: the raw failure code still reached `meta.warnings` and the monospace block (the failure chunk stops writing it; panel and browser assertions added); the automatic background-refresh merge bypasses the loader (`meta.sprintId` stamped in `fetchSprintChunk` and the automatic commit; test added); the backend admission test moved to the real `admit_sprint_source` with a fake `snapshot_loader`, because the route test mocks it; design doc phrases aligned with the deviations (lineage meta, warnings block, gaps, analytics `feature_name`, Refresh, abort test file); key-applicability trigger, cache and request-count assertion (moved to Task 11) defined; its edit target is the same for every reader because Department lists are not admin-only; `otherTypeLinked` deduplicates a pair seen from both ends; phase payload merge and the server-side cap stated; Task 3 totals marked as pins; the existing merge test named. Not applied: none. Two rounds reached; no Blocker or P1 remains open.
