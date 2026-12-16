# Statistics Source Fixes and Legacy ↔ DELIVERY Range Compatibility: Implementation Plan

> **Status:** In execution (2026-12-16): Task 0 recorded. Revised after review of `84423621` (see Validation). Execution and live evidence pending. Implementation plan for [SUPPORT-statistics-source-fixes-and-era-compatibility-design.md](SUPPORT-statistics-source-fixes-and-era-compatibility-design.md) (the contract; decisions Q1–Q5 recorded there; deviations listed under "Deviations from the design"), on `feature/statistics-fixes-and-delivery-compat`. Postmortem: [MRT034](../postmortem/MRT034-stats-range-stamped-with-viewed-quarter.md). Related: [EXEC-stats-lineage-migration.md](EXEC-stats-lineage-migration.md) (its Task 0 live probe and Task 6 latency run stay owned there; this plan records the probe result it gates on).

## Goal

1. Every Sprint of a same-era range loads in Excluded Capacity, Effort Split, Project Track and Mono vs Cross (design section 1).
2. A Sprint that fails is a gap, never a zero, in every range view, and every failure message names an action that recovers it for the person reading it (section 2).
3. A range that crosses the Legacy → DELIVERY boundary sums Story Points as recorded, names each era's unit and marks the boundary; Excluded capacity stays a key list (Initiatives in DELIVERY, Epics in Legacy) and says when listed keys do not apply to an era (section 3, Q1, Q3).
4. Lead Times' Legacy → DELIVERY lineage through `Relates` is tested on the real link shape and cannot fail silently when a cross-era pair uses another link type (section 4, Q4).

One PR (Q2) in three ordered steps: Step 1 = Tasks 1–5, Step 2 = Tasks 6–11, Step 3 = Tasks 12–14; Tasks 15–16 close it.

## Deviations from the design

These decisions supersede the initial design. The current design incorporates them.

- **Refresh keeps its contract.** The header button "Refresh tasks and sprints from Jira" keeps refetching every Sprint (it clears `excludedCapacityCacheRef` through `resetStatsTransientRefs` and sends `refresh: true`). The only change is that a partial result is never stored under the `range::` key, so the next non-forced load of the same range (returning to the view, changing and restoring the range) fetches only the Sprints that are missing, and the header Refresh retries everything. No new "retry failed" control.
- **No recomputed `meta.lineage` for capacity views and no `incompleteKeys`.** Nothing renders `meta.lineage` outside Lead Times (`StatsPanel.jsx`, cohort note only), so recomputing it in the chunk merge would produce a value no one sees. Dropped from this PR; record in Task 15 in `docs/TODO.md` for the view that first needs it.
- **Failure sentences render as `stats-note` lines**, not in the monospace `cohort-warnings` block the design's finding F-B criticises. Lead Times' own `cohort-unavailable` note is unchanged.
- **Non-canonical Sprint names are sent unstamped.** The server parses `quarter` (`catalog_selectors` → `parse_quarter`, 400 `invalid_quarter` for "2026Q4 S1"), and such a Sprint is never in a configuration's in-range catalog (`in_range_sprints` keeps canonical names only), so stamping it can only fail.
- **Parentless rows** in Mono vs Cross are stated in its note with a count and the next action ("N items have no parent in Jira and are not counted. Set their parent in Jira."), not as a new chart figure.

## Rules that apply to every task

- Read the instruction chain (root `AGENTS.md`, `docs/plans/AGENTS.md`, nested `AGENTS.md` under a touched directory) and the target file before editing; locate code **by symbol**. Line numbers quoted here are anchors from `7c1328ed`.
- Test first: write the failing test, run it to see it fail, then implement.
- Never edit `frontend/dist`; run `npm run build` before any check that reads it.
- Commands: backend `.venv/bin/python tests/run_isolated_runtime_tests.py <module>`; frontend unit `node --test <file>`; Chromium `npm run build` then `npm run test:frontend:ui -- <spec>` (desktop Chromium only).
- Structure budgets: `dashboard.jsx` is at its exact ceiling and `StatsPanel.jsx` has about 40 lines of headroom; `useStatsDerivedB` is a reviewed hook. Any task that grows a registered file past its ceiling or edits a reviewed hook re-syncs that file's ceiling, aggregates, `unresolved` inventory and `sourceDigest` in `scripts/extraction_lint/owner_budgets.json` in the same commit, then runs `scripts/extraction_lint/run.sh` (the only check of `sourceDigest`; no CI runs it) and `.venv/bin/python tests/run_isolated_runtime_tests.py tests.test_codebase_structure_budgets`. Prefer moving new pure logic into the stats builder modules over growing the hook. Never golf unrelated lines. Review inputNames, expandedInputNames, returnNames, propNames, exact counts and inventory rationale for affected interfaces, including workSummaries. Measure first and justify each required increase. Before UI edits capture the pinned style baseline and synthetic laptop and wide desktop screenshots. Compare violation identities, geometry and matching after screenshots without widening measurement scope.
- Live data is read-only and transient: numbers only, no saved screenshots, the operator signs in. No real issue keys in committed files or fixtures. Preserve authenticated user and workspace scope on all reads. Keep the existing JSON POST wrappers and `X-Requested-With` header for source, phase and cohort, and the capacity GET wrapper. No mutations, CSRF policy changes or credential fallback. Test stale responses after a scope switch.
- Checkpoint commit after each task's focused checks pass, as the configured noreply identity, descriptive subject, no attribution trailer; read `git show --stat HEAD` and `git status` after each commit.
- Focused runs skip Scenario suites (no task touches a contract Scenario consumes); the full `make verify` run in Task 16 runs everything.

## File Map

| File | Change | Tasks |
|---|---|---|
| `frontend/src/api/engApi.js` | Modify `fetchExcludedCapacityStatsSource`: optional per-Sprint `context` stamped with `contextSelector`, replacing `scoped` + ambient `stampBody` | 1 |
| `frontend/src/api/statsApi.js` | Modify `fetchProjectTrackPhaseDurations`: accept a per-era context | 9 |
| `frontend/src/api/jiraCatalogApi.js` | Read only. Reuse `fetchCapacityIssues` | 10 |
| `frontend/src/workStructure/configurationContext.js` | Read (`contextSelector`, `canonicalQuarter`, `quarterFromSprintName`, `configurationForQuarter` if here); modify only for a pure helper | 1, 6 |
| `frontend/src/stats/useStatsData.js` | Modify `sprintScoped`; both source call sites (automatic `runAutomaticStatsRead`, `fetchSprintChunk`); range-cache write; error parsing; `workSummaries` input; per-era phase request; the four stats-source cache-key sites; the key-applicability request and its cache | 1, 2, 3, 6, 7, 8, 9, 10 |
| `frontend/src/stats/excludedCapacityStats.js` | Modify `buildSprintSourceFailureChunk`, `loadExcludedCapacityStatsSourceChunks` (`meta.sprintId` on every chunk, true loaded count), `mergeExcludedCapacityStatsSourceChunks` (reasons, era tag), the range builders, `summarizeEffortTypeSplitTotals` (No Allocation); new pure helper for the range-cache rule | 2, 3, 7, 8 |
| `frontend/src/stats/projectTrackStats.js` | Modify `buildProjectTrackSprintSeries`, `buildProjectTrackBreakdownRows`, `buildProjectTrackColumnSplit` (gaps), membership, totals and phase key partition before flattening, `CLOSED_EPIC_STATUSES` use per era if Task 0.4 requires | 3, 8, 9 |
| `frontend/src/stats/ExcludedCapacityLineChart.jsx` | Modify `valueFor`, axis max, path segments, `resolveHoverPoint`, `detailTextFor` for null values; boundary divider | 3, 10 |
| `frontend/src/stats/ProjectTrackSprintChart.jsx` | Modify: unavailable Sprint drawn as a gap, not `|| 0`; boundary divider | 3, 10 |
| `frontend/src/stats/StatsPanel.jsx` | Modify: Mono footprint gaps, all-failed cards, phase feedback, shared unavailable note and failure sentences in Excluded, Project Track and Mono vs Cross; `scopeLine` wording; Mono vs Cross scope line and Range card; `combinedScope` gate for the No Allocation legend and copy; boundary note; key-applicability statement | 3, 4, 8, 9, 10 |
| `frontend/src/stats/StatsUnavailableNote.jsx` | Create: one component for the unavailable note and failure sentences (registered in `docs/design-system.md`) | 4 |
| `frontend/src/stats/statsScope.js` | Modify: Sprint selector and ownership resolver, reuse `classifyPeriods`; range-aware label; code → sentence helper with audience (administrator / not) | 1, 4, 6, 10 |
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
| `tests/ui/work_structure_stats_epm.spec.js` (or a sibling spec reusing its `mockApp`) | Modify: full-app promoted-workspace range cases with a quarter-enforcing source mock | 5, 7, 9, 11 |
| `tests/ui/stats_panel_stub.js`, `tests/ui/stats_lineage.spec.js` | Modify only for panel-only rendering cases (note, divider geometry) | 5, 11 |
| `docs/features/statistics.md`, `docs/ontology.md`, `docs/README_ANALYTICS.md`, `docs/design-system.md`, `docs/TODO.md`, `docs/postmortem/MRT034-…`, `docs/postmortem/README.md`, `docs/plans/EXEC-stats-lineage-migration.md`, `docs/plans/README.md`, the design doc | Modify (Task 15; the design doc in this commit) | 15 |
| `scripts/extraction_lint/owner_budgets.json`, `tests/test_codebase_structure_budgets.py` | Modify only to re-sync reviewed measurements, interfaces and digests | any |

Every path exists at `7c1328ed` except `StatsUnavailableNote.jsx` (Create); Task 0 re-checks with `rg --files`.

## Task 0: Settle the open facts (read-only, no code)

Record each answer under "Task 0 record" before Task 1. Stop and ask the operator if an answer changes a decision.

1. **Copy targets and audience.** Confirm the header refresh button's title ("Refresh tasks and sprints from Jira", `dashboard.jsx`), the admin path Settings → Admin → Project config → configuration → Scope → "Refresh Sprint values" (`AdminSettingsTabs.jsx`, `WorkConfigurationsEditor.jsx`), the Department path Settings → Departments → Excluded capacity / Ad Hoc capacity (`TeamGroupsSettings.jsx`), and that `workSetupNotice.canEditSettings` and `adminContacts` reach `StatsPanel` via `workSetupNotice` (the `UnconfiguredWorkspaceNotice` pattern) for audience-specific sentences.
2. **Key applicability request.** Verify Task 10 against `get_capacity_issues`, `fetchCapacityIssues` and the current list validators. Record maximum combined size or unknown. The GET limit is 100 keys per batch. Do not assume one batch.
3. **Team field across eras.** Confirm the shared Team invariant in `backend/services/work_structure.py` (`ALWAYS_SHARED_FIELD_NAMES`) and `tests/test_stats_lineage_api.py` (`test_counterpart_team_uses_the_one_shared_team_field`). Use the same Team id across both fixtures. Sprint and Story Points field mappings can differ.
4. **DELIVERY closed statuses.** Compare `CLOSED_EPIC_STATUSES` (`projectTrackStats.js`) with DELIVERY Initiative statuses in configuration data or synthetic fixtures; a mismatch becomes a Task 8 test.
5. **Sprint matcher.** Read `taskMatchesSprint`; record whether two canonical quarter names can collide by substring; if so, add a regression in Task 3.
6. **Exact Sprint name.** Confirm the client's `availableSprints[].name` is the same string the server compares in `admit_sprint_source`, and which Sprints in the merged catalog can have non-canonical names.
7. **Failure codes.** List every `error` value the source route can return (`sprint_catalog_mismatch`, `sprint_catalog_pending`, `configuration_incomplete`, `config_storage_unavailable`, `invalid_quarter`, the Jira-failure sentence, timeouts) and confirm the sentence map in Task 4 covers each, with anything else mapped to `unknown`.
8. **Cross-era duplicate keys.** Check whether one issue key can appear in chunks of both eras (a leaf carried across Sprints of both configurations); record the answer for Task 7's merge rule.

## Step 1: source fix and unavailable-never-zero

### Task 1: send each Sprint's own quarter

- Test first (`node --test tests/test_work_structure_write_builders.js`): Exercise the production selector extracted into `statsScope.js` with catalog, id and viewed context, then feed its result through the real wrapper. Update the old `scoped: false` case. Passing a prebuilt stamp alone cannot prove selection.
  - Legacy context viewed at 2026Q4: requests for the 2026Q2, 2026Q3 and 2026Q4 Sprints carry `quarter` equal to each Sprint's exact name and the same `configurationId`, `configurationRevision`, `configurationDigest`;
  - DELIVERY context viewed at 2027Q2: the 2027Q1 Sprint carries `quarter: "2027Q1"`;
  - a Sprint outside the viewed configuration's range is unstamped (mixed-era unchanged);
  - a Sprint whose name is not a canonical quarter is unstamped;
  - a call through `fetchExcludedCapacityStatsSource` with a per-Sprint context is still aborted and discarded when the active work context changes mid-flight (the abort keys on the module-level active context in `requestContext.js`, not on the stamp).
- Backend (`.venv/bin/python tests/run_isolated_runtime_tests.py tests.test_work_structure_catalogs`): the real `admit_sprint_source`, with a fake `snapshot_loader` holding one Legacy and one DELIVERY configuration, admits a Sprint whose `quarter` equals its own name for each era and still raises `sprint_catalog_mismatch` for the viewed quarter of a different Sprint (this pins the server half of the regression; the route test in `tests/test_work_structure_stats.py` mocks `admit_sprint_source`).
- Implement: `fetchExcludedCapacityStatsSource` takes `context` (or `null`) and stamps `contextSelector(context)`; `sprintScoped(id)` becomes a function returning `{...workContext, quarter: sprint.name}` when `sprintInContext` holds **and** `canonicalQuarter(sprint.name) === sprint.name`, else `null`; pass it at both call sites. Keep the request under `runInWorkContext`, including unstamped calls. Null or unpromoted means no selectors. A non-canonical id may still fail admission.
- Expected: client regression fails before and passes after. Unchanged server admission and abort behavior are compatibility checks; `node --test tests/test_frontend_api_source_guards.js` stays green.

### Task 2: structured failure reasons and a range cache that never keeps a partial result

- Test first (`node --test tests/test_excluded_capacity_stats.js`), on pure helpers. Update the existing concurrency case to keep three settled chunks but finish at two successes and assert structured reasons instead of warning text.
  - `buildSprintSourceFailureChunk` records `meta.unavailableReasons[sprintId]` = the response's `error` when it is a known code (Task 0.7), `timeout` for the 30 s abort, otherwise `unknown`, and **no longer writes** "Sprint N excluded capacity source failed: <code>" into `meta.warnings`; the merge unions reasons;
  - stamp string `meta.sprintId` on each client chunk before any cache write, including automatic reads and failure chunks. Return successful `loadedSprintCount` from the loader and use it in progress and final merges instead of chunk length. Merge distinct `meta.loadedSprintIds` alongside failed ids. Pending ids are neither failed nor loaded. Pass only settled periods to `classifyPeriods`. Replace the loader’s `warnings[0]` read with structured `errors[]` entries containing sprintId and reason. Propagate authentication and superseded aborts without creating failure chunks.
  - `shouldStoreRangeResult(meta)` requires every requested id loaded and no failures. Never cache failure chunks. Keep the existing aggregate edit and cancellation guards.
- Implement: keep the server code in `fetchSprintChunk`'s error; use the helper before the `range::` write in the effect (both the progressive and automatic paths); the automatic path writes the range key only when all chunks are present (unchanged) and none is a failure. Keep failure metadata even when every Sprint fails. Replace the generic throw and data reset with an actionable all-failed state. Suppress numeric summaries, empty-work messages and phase reads until there is a success.
- Task 5 proves missing-only re-entry and forced all-Sprint refresh. In a mounted hook test spy on the explicit recorder with a matching marker, assert one partial coverage result on marked partial Refresh and none on ordinary re-entry. Assert the separate aggregate `trackApiResult` once per completed partial load, independent of per-request telemetry.

### Task 3: gaps, not zeros, in every range builder and chart

- Test first (`node --test tests/test_excluded_capacity_stats.js tests/test_project_track_stats.js tests/test_stats_panel.js`): with one of three Sprints unavailable,
  - per-Sprint series keep the Sprint's x position with a `null` value: `buildExcludedCapacityLineSeries`, `buildExcludedCapacityTimeSeries`, `buildEpicTeamCrossShareLineSeries`, `buildEpicTeamModeSprintRows`, `buildProjectTrackSprintSeries`;
  - restrict membership and lineage ranking to successfully loaded periods before computing totals, shares, breakdowns, columns and phase keys. Cover `buildEffortTypeSplitRows`, `buildEpicTeamModeShare`, `buildEpicTeamModeOverall`, `summarizeProjectTrackTotals`, `buildProjectTrackBreakdownRows`, `buildProjectTrackColumnSplit` and `inScopeEpicKeys`. Use a successful issue with a failed first Sprint and a loaded later Sprint in its history. Project Track uses the first eligible entry in that history consistently. An empty eligible set admits nothing.
  - `ExcludedCapacityLineChart` (server-rendered): the path breaks at the null, no circle there, axis max ignores nulls, Task 5 verifies pointer behavior;
  - `ProjectTrackSprintChart`: the unavailable Sprint has no bar (not a zero bar) and is labelled unavailable.
- Implement: builders accept `unavailableSprintIds` (from `meta`); `valueFor` returns `null` for a missing value; the max, `resolveHoverPoint` and `detailTextFor` skip nulls; path generation starts a new `M` segment after a null; `ProjectTrackSprintChart` stops using `|| 0` for unavailable Sprints. Wire the ordered display range and separate eligible ids through hook options and memo dependencies. Preserve loaded zeros. In the Mono footprint branch before width, title or numeric formatting and render an unavailable label without a fill. Test pending, failed, loaded empty and populated periods together.

### Task 4: one unavailable note, sentences per audience, Mono vs Cross scope

- Test first (`node --test tests/test_stats_panel.js tests/test_excluded_capacity_stats_source_guards.js`):
  - Excluded Capacity, Project Track and Mono vs Cross render `StatsUnavailableNote`: "Unavailable periods (not zero): …" plus one `stats-note` sentence per failed Sprint, the code in the hover `title`; no `cohort-warnings` text contains a failure code;
  - sentences per audience: an administrator sees the exact control path; anyone else sees "ask an administrator (names) to …" with `adminContacts`; texts follow design section 2 with the targets from Task 0.1, and `sprint_catalog_pending`, `invalid_quarter` and `unknown` have their own sentences; With no contacts use “ask your administrator”. For mismatch or pending, retry via header Refresh then refresh Sprint values in the owning configuration. For incomplete setup direct the administrator to finish that configuration. For an invalid quarter select a canonical range, for timeout narrow the range and retry, for storage, Jira or unknown errors retry and contact support if persistent. Never interpolate upstream text.
  - Mono vs Cross renders the scope line and, when relevant, the parentless-rows sentence (Deviations);
  - the scope line reads "<children> grouped by <parent>" ("Stories grouped by Epic" in Legacy, "Epics grouped by Initiative" in DELIVERY);
  - the Mono vs Cross Range card (the only Range card) reads "2 of 3 loaded" from `loadedSprintCount`.
- Implement: create `StatsUnavailableNote.jsx` using `classifyPeriods` and the `stats-note` class; the sentence helper lives in `statsScope.js`; replace the two inline notes (`excluded-capacity-unavailable`, `project-track-unavailable`; no CSS or test depends on them) and add the note to Mono vs Cross; fix `scopeLine`.

### Task 5: Step 1 browser proof and replay

- Full-app Chromium on `mockApp` from `tests/ui/work_structure_stats_epm.spec.js` (two configurations, request log): the `/api/stats/excluded-capacity-source` mock enforces the server rule (409 `sprint_catalog_mismatch` when a stamped `quarter` differs from the Sprint's name), so the case fails without Task 1. Fixtures: a three-quarter Legacy range viewed at its last quarter and a two-quarter DELIVERY range viewed at its last quarter (synthetic keys). Extend catalogs, request logs and response rows by physical Sprint id. Parameterize dashboard preferences, digest, roleTypes, contacts and permissions. Include a selected Sprint outside the range. Use a mounted hook fixture in this spec with injected refs for recorder, edit fence and automatic job assertions. SSR proves static markup only.
  - For Excluded Capacity, Mono vs Cross and Project Track: every source request's `quarter` equals its Sprint name; no unavailable note; one point or bar per Sprint.
  - With one Sprint forced to fail: the note lists it; the line has a gap (no circle and no hover target at that x; the readout works on the points either side, pointer-positioned inside the panel); the sentence shown matches the audience; re-entering the view requests only that Sprint; the header refresh requests all; no visible text contains the raw failure code. Test both audiences, no contacts, one failed Sprint as the entire range, all failed, auth expiry, timeout and successful retry. Assert the footprint gap explicitly. Delay one reply and verify the pending count. Match refresh bodies including `refresh: true`.
  - Settled element-level geometry for the note (inside its panel, no clip, not overlapping the chart).
- Replay (operator-visible, read-only): `npm run build`, confirm the server on port 5050 serves this checkout's current bundle, then in the already-open local dashboard view 2026Q4 with range 2026Q2–2026Q4 in Excluded Capacity and Mono vs Cross; record only loaded counts per view (expected 3 each). Keep only aggregate counts. No screenshots, exports, keys or saved settings.

## Step 2: mixed-era compatibility

### Task 6: give the stats hooks every configuration's summary

- Test first (`node --test tests/test_work_structure_stats.js`): a pure resolver maps a Sprint to its owning summary by quarter (the `configurationForQuarter` rule), for a Legacy Sprint, a DELIVERY Sprint and a non-canonical name (none).
- Implement: pass `workBootstrap.summaries` from the `useStatsDerivedB` call in `dashboard.jsx` as `workSummaries` (id, revision, digest, model, quarter range, `roleTypes`). Request stamping does **not** change: other-era Sprints stay unstamped; the resolver only names the era for tagging (Task 7), the per-era phase request (Task 9) and key applicability (Task 10). Use `buildConfigurationContext` for stamps. Unknown owners have no inferred tag or promoted phase request. Unpromoted workspaces retain their original untagged calculations and unstamped requests.

### Task 7: era tag at merge

- Test first (`node --test tests/test_excluded_capacity_stats.js`):
  - every merged row with a resolved owner carries `fields.workConfigurationId` and `fields.workModel` (`legacy` | `rnd_2027`) of the configuration owning its chunk's `meta.sprintId`;
  - progressive merges (`onProgress`) and the automatic background-refresh merge (`runAutomaticStatsRead` commit, which merges a fresh chunk with cached ones without the loader) tag the same way;
  - when one key appears in chunks of both eras (Task 0.8), the kept payload is the one `mergeIssuePayload` keeps today and the tag follows that payload; the test pins it.
- Implement in `mergeExcludedCapacityStatsSourceChunks` with a `sprintId → summary` resolver passed by the caller. Stamp copies before deduplication. Never mutate cached source payloads. In the mounted fixture run the real automatic effect with a fresh selected Sprint and a cached sibling. Verify tags, stamps and a complete range write, then missing sibling, stale job and edited aggregate cases with no replacement of the held chart.

### Task 8: era-aware Effort Split, Mono vs Cross and Project Track

- Test first, mixed sets with and without links (`node --test tests/test_excluded_capacity_stats.js tests/test_project_track_stats.js tests/test_stats_panel.js`):
  - the No Allocation segment, legend and copy appear whenever any in-range row is DELIVERY, whatever quarter is viewed: replace only the range Effort Split `combinedScope` gate in `StatsPanel.jsx` with "any row tagged `rnd_2027`"; `summarizeEffortTypeSplitTotals` gains `nonePoints` / `nonePercent` so the cards and segments sum to 100% within rounding for positive totals. Use the row tag for segment visibility in the builder too. Preserve unrelated Team and cohort behavior and classification precedence;
  - Mono vs Cross buckets are Epic × Sprint for Legacy rows and Initiative × Sprint for DELIVERY rows, by tag; parentless rows are counted for the note;
  - Project Track applies each era's closed statuses if Task 0.4 found a difference.
- Implement in `StatsPanel.jsx`, `summarizeEffortTypeSplitTotals`, the Mono vs Cross builders and `projectTrackStats.js`.

### Task 9: per-era phase request and cache keys

- Test first (`node --test tests/test_work_structure_stats.js tests/test_project_track_phase_stats.js`): parent keys are split by `fields.workConfigurationId`, one phase request per era stamped with that era's context (quarter = latest in-range Sprint name of that era); merge successful responses by concatenating `epics` and `meta.warnings`, summing `meta.processedEpicCount` and OR-ing `meta.truncated`; each request is bounded server-side by `PROJECT_TRACK_PHASE_MAX_EPICS` (`jira_server.py`), so the total is one cap per era in range, at most two (a backend case in `tests.test_project_track_phase_api` pins the per-request cap if none does today); the four stats-source cache-key sites in `useStatsData.js` include `catalogContextKey` of every configuration touched by the range, and a revision change in either era invalidates; the cohort uses of `statsWorkCatalogKey` stay as they are.
- Implement in the phase effect (`useStatsData.js`) and `fetchProjectTrackPhaseDurations` (`statsApi.js`). Partition filtered rows before `inScopeEpicKeys` loses ownership. Deduplicate and sort keys per owner. Wait for settled source data for the current range and skip empty partitions. Bind effect dependencies and cache identity to owner → keys, stamp and request quarter. Cancel both requests on scope change, discard stale replies and show retry without caching a combined result if either fails. Preserve automatic phase suppression. Test delayed progress, sibling failure, truncation count, swapped ownership with identical flat keys, and revision changes in either owner in the mounted fixture. Keep one unstamped request before promotion.

### Task 10: range-aware labels, boundary note and key applicability

- Test first (`node --test tests/test_stats_panel.js tests/test_excluded_capacity_stats_source_guards.js`):
  - derive labels and role words from selected range owners independently of the header. Test a wholly opposite-era range in each direction and a crossing range labelled "2026Q4 · Legacy → 2027Q2 · DELIVERY". Keep cohort scope independent.
  - controls naming the parent use the range owner's word only for a single-era range, otherwise "Excluded Epics / Initiatives";
  - the boundary note appears once for a crossing range ("2026Q4 and earlier: Legacy, Stories · 2027Q1 and later: DELIVERY, Epics. Points are summed as recorded.") and never for a single-era range;
  - per-Sprint charts (`ExcludedCapacityLineChart`, `ProjectTrackSprintChart`) draw one divider between the last Legacy and first DELIVERY Sprint, with `pointer-events: none`;
  - evaluate Excluded and Ad Hoc separately for each represented era, including single-era ranges. Follow `parent_term` in `backend/services/planning_work.py`. Compare by id for DELIVERY and configured Legacy parents. Only Legacy compatibility uses the Epic name. Test all three. Only a nonempty, fully checked list with zero matches gets “does not apply”. Missing keys, missing comparison fields, absent role captures and failed lookups mean “could not be checked” with a retry action. Test mixed known and unknown keys and a valid Ad Hoc list beside an inapplicable Excluded list.
- Use `fetchCapacityIssues` only in active promoted Excluded Capacity and Project Track ranges. GET `/api/settings/capacity-issues?keys=…` returns `{issues:[{key,summary,issueType:{id,name,hierarchyLevel}}]}`. Normalize, deduplicate and sort the union, skip empty lists and send sequential batches of at most 100. Cache complete type results in memory by signed-in workspace, Department and list signature. Re-evaluate against current roles. Abort on scope change, ignore stale responses, preserve auth handling, retry incomplete lookups on re-entry or Refresh. Use one helper for list sources and edit destinations. Both point to Settings → Departments today. Future Excluded uses the configuration union and admin Scope editor, while Ad Hoc stays Department-owned.

### Task 11: Step 2 browser proof

- Full-app Chromium on `mockApp` with a Legacy-viewed range containing DELIVERY Sprints, and the reverse: the boundary note and divider render once at the boundary x; hover readouts work on both sides of the divider; the No Allocation segment and legend are present in both; labels are range-aware; viewed-era Sprints carry their own name as `quarter` and other-era Sprints are unstamped; the phase request is split per era; the key-applicability statement appears for a Department whose list holds only Legacy keys; one lookup for 100 distinct keys, two for 101, none on complete cache reuse, empty lists or unrelated initial load. Exercise failed and omitted results, retry, scope changes, phase counts and opposite-era single ranges without dividers. Settled element-level geometry for the note and divider, and paired synthetic desktop screenshots for the PR. Run the design section 3 example with independent work, a parent link alone and a leaf link. Assert the exact SP values across views from both header quarters using different Sprint and SP field mappings with a shared Team. Verify the parent link in Lead Times separately in Task 12.

## Step 3: Lead Times proof

### Task 12: real-shape fixtures

- `tests/test_stats_lineage.py`, `tests/test_stats_lineage_api.py`, `tests/test_stats_lineage.js` (`.venv/bin/python tests/run_isolated_runtime_tests.py tests.test_stats_lineage tests.test_stats_lineage_api`; `node --test tests/test_stats_lineage.js`): fixtures use the shape recorded in design F-C: link `type` `{id, name: "Relates", inward: "relates to", outward: "relates to"}`; stub `id`, `key`, `fields.summary`, `fields.status` (with `statusCategory`), `fields.priority`, `fields.issuetype` (`id`, `name`, `hierarchyLevel`, and `subtask` at planning level). The link on the Initiative is `outwardIssue` (observed); the reverse on the Epic is `inwardIssue` (inferred, outside the planning-level probe). Terminal states come from `status.name`, which the matcher reads.
- New cases: Initiative created in a Legacy-owned quarter; Last N with a Legacy selector; a counterpart returned without its back-link; an Initiative with no child Epics whose Legacy Epic is open; the unset-default `STATS_LINEAGE_LINKS`. For the section 3 parent-only link, assert one collapsed Lead Times row with earliest creation and an open DELIVERY head even after the Legacy Epic closes. A leaf link alone cannot join the parents.
- Expected: all pass without matcher changes; a failure is a real defect, fixed here and recorded.

### Task 13: no silent miss on another link type

- Test first (same modules): a link between a Legacy item and a DELIVERY item at matching levels (the same side and level test the `Relates` path applies) but of another type is counted in `meta.lineage.otherTypeLinked` (number of such pairs) and listed in `meta.lineage.linkTypesSeen` (distinct type names only), and is never combined; a pair seen from both ends counts once (deduplicated like the overlap pairs in `_scan`); links between two items of one era, and links whose levels do not match, are never counted, whatever their type; the Lead Times note reads "N Legacy–DELIVERY pairs are linked with a type other than Relates, so they are not combined. If the work continues in DELIVERY, link the pair with Relates in Jira." and appears only when N > 0.
- Implement: in `stats_lineage.py` add a second scan over non-`Relates` links (`_scan` drops them before the side test today) reusing the side and level checks; surface both fields in the cohort meta (`jira_server.py`); add the sentence in `lineageNoteText` (`statsLineage.js`). Scan only visible parent pairs touching cohort rows after alias reconciliation, without additional reads. Deduplicate unordered pairs across directions and types. Subtract pairs with Relates in either direction before counting or collecting names. Exclude overlapping or unknown sides. Test dual links, multiple other types, disabled lineage, old payloads, and zero qualifying pairs (0 and [] when computed). Leave capacity meta unchanged.

### Task 14: live gates (operator-run, numbers only)

- **Gate L1 (planning level).** Inspect the DELIVERY Epic’s linked Legacy Story stub in one operator-authorized read. Verify Relates, direction recognized, integer hierarchyLevel 0 and subtask false. Record only numeric pass flags. If any check fails revisit Task 12 and the unrestricted Legacy matcher.
- **Gate L2 (route and UI).** For a known pair with DELIVERY work in the selected Created range, check the same lineage annotation on each fetched member, one distinct group for the pair included in `meta.lineage.valid`, and one collapsed UI row. Verify earliest creation. Open head means null endDate and leadTimeDays through today. A Done head uses the latest Done terminal date across members. Another terminal head uses the latest Done Legacy date if present, otherwise its own end. Record counts and numeric pass flags only.
- Record only aggregate numbers in both plans (lineage Task 0). Save no payloads, keys, screenshots, traces, dates of issues or settings. Failed, skipped or inconclusive checks block publication until verified. Steps 1–2 can proceed.

## Closing

### Task 15: analytics, design system and docs

- `docs/README_ANALYTICS.md`: extend the existing "Statistics lineage collapse" row with the Lead Times other-link-type sentence, and add one no-event row for the range-view readouts (shared unavailable note and sentences, Mono vs Cross scope line and Range card, parentless-rows sentence, boundary note and divider, key-applicability statement): trigger none, `event_type=none`, `event_name=none`, `feature_name=statistics`, reason, and the note that returning to a range after a partial load now issues a new request and so one more `api_result`. No GA4 runbook change. Run `.venv/bin/python -m unittest tests.test_agents_md_learnings`.
- `docs/design-system.md`: register `StatsUnavailableNote`, the `stats-note` reuse, and the divider hook with any ratchet allowance.
- `docs/features/statistics.md`: per-Sprint own quarter, gaps in every range view, sentences per audience, Refresh rule, mixed-era labels and boundary, key applicability, the Lead Times other-link-type sentence.
- `docs/ontology.md` (never line 3; touched sections' `Verified on` only): Statistics source, Excluded capacity (key-applicability statement), Legacy ↔ DELIVERY lineage (`otherTypeLinked`, `linkTypesSeen`).
- `docs/TODO.md`: the dropped capacity `meta.lineage` display, and any outstanding follow-up. Neither live gate can be deferred past publication.
- MRT034: status Resolved with commit and verification; its `docs/postmortem/README.md` row.
- Lineage plan: Gate L1/L2 results under its Task 0.

### Task 16: full verification and publication readiness

- `PATH=/opt/homebrew/opt/node@20/bin:$PATH make verify` (or any Node 20 first on `PATH`); read `tmp/verification/result.json`; every required stage passes; record elapsed time and stage verdicts here. Run `scripts/extraction_lint/run.sh` once more on the final tree. Include reviewed untracked executable inputs via repeated `--include` if needed. Apply root section 10 verification reuse and publication checks.
- Server check: `.venv/bin/python jira_server.py` starts without pre-banner warnings and `curl http://localhost:5050/api/test` answers (from a worktree, another port).
- Tick each Acceptance Checklist row against evidence.
- At publication: rename this plan to `DONE-…`, set its status, Outcome and Current Accuracy, update the `docs/plans/README.md` link and every reference, in the publishing commit; the operator confirms before push.

## Acceptance Checklist

| # | Claim | Proof |
|---|---|---|
| A1 | Same-era multi-quarter ranges load every Sprint, both eras | Task 1 node and backend tests; Task 5 full-app spec with the quarter-enforcing mock; Task 5 replay record |
| A2 | The stamp is the Sprint's exact name; non-canonical names unstamped; mismatches still rejected | Task 1 tests |
| A3 | Stale-context abort unchanged | Task 1 abort test through `fetchExcludedCapacityStatsSource` |
| A4 | A failed Sprint is a gap, never a zero, in the Excluded trend, Effort Split, Project Track and Mono vs Cross, in builders and charts | Task 3 history, totals and footprint tests; Task 5 full-app gap and hover assertions |
| A5 | Every failure shows a sentence with a working action for its audience and no raw code; partial results are never range-cached; header Refresh refetches all | Task 2 helper tests; Task 4 panel tests; Task 5 all-failed, auth, recorder, request-count and text assertions |
| A6 | Mono vs Cross shows the note, sentences, scope line and a true "N of M loaded" | Task 2 loaded-count test; Task 4 panel tests; Task 5 |
| A7 | Scope line reads children grouped by parent | Task 4 panel test |
| A8 | Linked and independent totals match the section 3 example from either header quarter. Rows carry their era, including after a background refresh; No Allocation shows whenever DELIVERY rows exist; Effort Split totals sum to 100 | Task 7 (progressive and automatic merge) and Task 8 tests; Task 11 |
| A9 | Each era's phase request and cache keys use its own configuration; fan-out bounded | Task 9 partition, failure and revision tests; Task 11 request log |
| A10 | Crossing ranges show range-aware labels, one boundary note and one non-interactive divider | Task 10 tests; Task 11 geometry and screenshot |
| A11 | Excluded stays key-based; the statement shows only when an era's listed keys do not apply, never on a failed lookup, and costs one request per batch on a cache miss, none for an empty list | Task 10 tests; Task 11 request counts |
| A12 | Lineage matcher passes on the real link shape and the new cases | Task 12 tests |
| A13 | A cross-era pair linked only by non-`Relates` types is visible with a next action; same-era and level-mismatched links never counted | Task 13 tests |
| A14 | Planning-level link shape and the cohort route verified on real data | Task 14 Gate L1 and L2 records |
| A15 | Analytics, design-system, ontology, feature docs and TODO updated; MRT034 resolved | Task 15 diff; `tests.test_agents_md_learnings` |
| A16 | Full suite green with Node 20; extraction lint green; server starts clean | Task 16 `result.json`, lint output, `/api/test` |

## Task 0 record

Recorded 2026-12-16 on `2097db5b` (read-only; no decision changed, no operator question raised).

1. **Copy targets and audience.** Header button `title`/`aria-label` "Refresh tasks and sprints from Jira" (`dashboard.jsx`, ENG view outside Scenario). Admin path: settings tab "Admin" (`useSettingsModalState.js`) → sub-tab "Project config" (`AdminSettingsTabs.jsx`) → configuration list "Project configurations" → tab "Scope" (`WorkConfigurationsEditor.jsx` `TABS`) → button "Refresh Sprint values" next to "Sprints" (rendered only after the bundle was saved once; disabled without edit rights). Department path: tab "Departments" → "Excluded capacity" / "Ad Hoc capacity" (`TeamGroupsSettings.jsx`). `workSetupNotice = { scope, canEditSettings, adminContacts, onOpenSettings }` reaches `StatsPanel` as a prop. `adminContacts` is a list of display names, and the server fills it only for non-editors while setup is missing (`settings_routes.py`), so on a completed setup a non-administrator usually has no names: the sentences fall back to "ask your administrator" (Task 4 rule), with no server change in this PR.
2. **Key applicability request.** `GET /api/settings/capacity-issues?keys=` (`get_capacity_issues`): keys normalized (strip, uppercase, dedupe), 400 `invalid_capacity_issue_keys` above `KEY_BATCH_SIZE = 100` or for a key failing `[A-Z][A-Z0-9_]{0,60}-[0-9]+`; response `{issues:[{key, summary, issueType:{id, name, hierarchyLevel}}]}`, invisible or missing keys silently omitted (so an omitted key is "could not be checked"); 429 `jira_rate_limited`, 502 `jira_unavailable`, auth via the standard 401. `fetchCapacityIssues(backendUrl, keys, signal)` passes the signal. Department lists have **no maximum size** (only the Excluded/Ad Hoc overlap check), so the combined size is unknown and the lookup must batch sequentially at 100.
3. **Team field across eras.** `ALWAYS_SHARED_FIELD_NAMES = ('team',)` (`work_structure.py`); a configuration's own Team mapping is overwritten to shared. `test_counterpart_team_uses_the_one_shared_team_field` asserts the counterpart search reads only the Legacy Team field. Fixtures use one Team id across eras; Sprint and Story Points fields may differ.
4. **DELIVERY closed statuses.** `CLOSED_EPIC_STATUSES = {done, killed, incomplete}` (Epic mode only). No configuration, fixture or service classifies statuses by model, and DELIVERY fixtures use only Done, Killed and To Do, so no per-era difference exists to test: Task 8 keeps one closed set. Model-independent gaps noted for `docs/TODO.md` (not in scope): Postponed is terminal in `is_terminal_epic_status` but open here; Closed/Resolved/Released/Cancelled/Won't do are not recognized.
5. **Sprint matcher.** Two canonical names (`YYYYQn`, same length) never collide, but `taskMatchesSprint` also accepts `sprintName.includes(token)`, and a task's numeric Sprint id token is a substring of a canonical name when short (id `202` matches "2026Q4", id `2026` matches every 2026 quarter). Task 3 adds the regression and stops substring matching on purely numeric tokens (ids still match exactly).
6. **Exact Sprint name.** `availableSprints[].name` is the catalog row `name` the server compares literally in `admit_sprint_source` (`item.get('name') != quarter`). Configuration catalogs admit only canonical names (`in_range_sprints` → `_name_in_range`); a non-canonical name can only appear in an unpromoted catalog row (`configuration_id is None`), where nothing is stamped.
7. **Failure codes.** The source route can return: `sprint_catalog_mismatch` (409), `sprint_catalog_pending` (503), `configuration_incomplete` (409), `config_storage_unavailable` (503), `invalid_quarter` / `invalid_configuration_id` (400), `department_required` / `department_teams_required` (400), `department_not_found` (404), the Jira failure body `error: "Failed to fetch excluded-capacity stats source"` (Jira's status), a 500 with `message`, and 401 auth. The client adds `timeout`. Task 4 maps mismatch, pending, incomplete, storage, invalid quarter, Jira failure (`jira_unavailable`) and timeout; everything else is `unknown`.
8. **Cross-era duplicate keys.** Each chunk is fetched with its configuration's planning clause (leaf type: Story in Legacy, Epic in DELIVERY by default), so one key appears in both eras only if both configurations admit the same leaf type and the issue carries a Sprint of each. Chunks merge in range order and `mergeIssuePayload` keeps the first (earliest Sprint) payload, filling only a missing `epicSummary`; Task 7 tags the kept payload and pins this.

Every File Map path exists except `StatsUnavailableNote.jsx` (Create), checked with `rg --files`.

## Execution status

Baseline note: at `2097db5b`, `scripts/extraction_lint/run.sh` already exits 1 on ESLint's warning ratchet (102 warnings, maximum 101); owner budgets and the handle guard are clean. This plan does not change the ratchet; each task keeps the warning count at 102 and owner budgets at 0 problems.

- **Task 1 (done).** `sprintRequestContext` (`statsScope.js`) picks the stamp from the catalog, id and viewed context; `fetchExcludedCapacityStatsSource` takes `context` and stamps `contextSelector(context)` (no ambient `stampBody`); both call sites pass it. Node: four new cases in `tests/test_work_structure_write_builders.js` (fail before: no selector; pass after), source guards 79/79 (the harness gains a no-context `contextSelector` stub). Backend: `AdmitSprintSourceOwnQuarterTests` (real `admit_sprint_source`, fake `snapshot_loader`) passes on unchanged server code, `tests.test_work_structure_catalogs` 33/33. `useStatsDerivedB` digest re-pinned (members unchanged).
- **Task 2 (done).** Failure chunks carry `meta.sprintId`, `unavailableSprintId` and `unavailableReasons` (known code, `timeout` or `unknown`, via `sourceFailureReason`) and no warning text; every successful chunk is stamped by `withChunkSprintId` on a copy before caching (progressive and automatic paths); the loader returns the successful `loadedSprintCount`, reports `failedSprintIds` in progress, and rethrows authentication (`isFatalError`) and superseded aborts. `shouldStoreRangeResult` guards both `range::` writes. Every Sprint failing now publishes the failure metadata (no generic error); a superseded abort is silent. The explicit recorder records only when some Sprint loaded. Node: `tests/test_excluded_capacity_stats.js` 38/38 (existing concurrency case updated, four helper cases added), `tests/test_use_stats_data.js` 53/53 with two mounted-hook cases (missing-only re-entry, forced all-Sprint refresh with `refresh: true`, one `partial` record only on a marked Refresh, one aggregate `trackApiResult` per completed load, all failed, auth); both mounted cases fail on the pre-Task-2 source. Digest re-pinned (members unchanged).
- **Task 3 (done).** Unloaded Sprints (failed or still pending) are gaps, never zeros. `rangeEligibility` takes `meta.loadedSprintIds` (an empty loaded set admits nothing); the time series, cross-share lines and Mono vs Cross Sprint rows emit null-valued `unavailable` rows at the Sprint's position; effort split, Overall and Epic/Team share sum only loaded Sprints; `taskMatchesSprint` no longer lets a numeric id substring-match a canonical name (fact 5). Project Track skips gap Sprints for first-Sprint attribution and returns `unavailable` ids in order with labels. `ExcludedCapacityLineChart` returns null for gaps, skips them in the axis max and hover, starts a new `M` segment after a gap and draws no circle; `ProjectTrackSprintChart` labels a gap Sprint `Unavailable` with no bar; the Mono vs Cross footprint draws a gap row with an empty track and `Unavailable`. Node: `test_excluded_capacity_stats.js` 41/41, `test_project_track_stats.js` 33/33, `test_stats_panel.js` 24/24 (three server-rendered chart cases), other stats suites unchanged and green. Deviation from test-first: the builder changes were written before their tests; the new builder tests were then run against the stashed pre-Task-3 source (3 and 1 failures) and the chart tests against the pre-change chart source (3 failures), and all pass after. `useStatsDerivedB` gains one member (`excludedCapacityData.meta.loadedSprintIds`, 127 to 128) with digest and rationale updated; `StatsPanel` digest re-pinned (members unchanged).


## Validation

**Round 1 (2026-12-16).** Three independent read-only reviewers, each given only this plan and the design: (1) source of truth and contracts, (2) verification quality, (3) UI, analytics and project rules. No Blocker. Every finding below was checked against source before it was applied.

- P1 applied: the Refresh contract (Refresh refetches all; only partial range caching changes); the Chromium harness (moved to the full-app `mockApp` with a quarter-enforcing mock; the panel stub cannot see requests); chunks carry no Sprint id (loader stamps `meta.sprintId`); the loader counts failures as loaded ("N of M" from `unavailableSprintIds`); the abort test must go through `fetchExcludedCapacityStatsSource`; key applicability needs its own lazy request and must treat an unresolved key as unchecked; File Map gaps (`statsApi.js`, `projectTrackStats.js`, `ProjectTrackSprintChart.jsx`, Project Track tests, `test_work_structure_stats.py`, the source-guard test, the full-app spec).
- P2 applied: the No Allocation gate lives in `StatsPanel.jsx` and the totals lack `nonePoints`; non-canonical names (sent unstamped); failure codes enumerated with `unknown`; `roleTypes` in the summaries; `otherTypeLinked` count and a second non-`Relates` scan; capacity `meta.lineage` dropped (no consumer); chart nulls in axis, hover and readout; `ProjectTrackSprintChart` zero bars; sentences as `stats-note`, not `cohort-warnings`; audience-specific copy and real control names; parentless rows decided as a note; analytics `feature_name=statistics` and the existing lineage row; docs list completed; `sourceDigest` checked by `scripts/extraction_lint/run.sh`; hover edge and divider assertions; four cache-key sites and the phase fan-out bound.
- Minor applied: null-with-position for per-Sprint series; Range card exists only in Mono vs Cross; test files named for Tasks 9 and 13; full run is not filtered; replay checks the served bundle; Gate L1 method and no keys recorded.
- Not applied: none.

**Round 2 (2026-12-16).** One fresh read-only reviewer on the revised plan and design. No Blocker. Applied after checking source: the raw failure code still reached `meta.warnings` and the monospace block (the failure chunk stops writing it; panel and browser assertions added); the automatic background-refresh merge bypasses the loader (`meta.sprintId` stamped in `fetchSprintChunk` and the automatic commit; test added); the backend admission test moved to the real `admit_sprint_source` with a fake `snapshot_loader`, because the route test mocks it; design doc phrases aligned with the deviations (lineage meta, warnings block, gaps, analytics `feature_name`, Refresh, abort test file); key-applicability trigger, cache and request-count assertion (moved to Task 11) defined; its edit target is the same for every reader because Department lists are not admin-only; `otherTypeLinked` deduplicates a pair seen from both ends; phase payload merge and the server-side cap stated; Task 3 totals marked as pins; the existing merge test named. Not applied: none. This assessment preceded the review below.

**Contract review (2026-12-16, `84423621`).** Three read-only reviews followed by source checks. Revised the failure and progress states, multi-Sprint membership, phase partition and response, owner labels, lookup batching, link diagnostics and operator gates. Browser and mounted-hook checks now cover effects that static rendering cannot observe. These are execution requirements. No implementation or live result is claimed.
