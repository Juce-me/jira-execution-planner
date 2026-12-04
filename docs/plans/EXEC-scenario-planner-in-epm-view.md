# Scenario Planner Moves From ENG To The EPM View

> **Status:** Proposed, revision 3 (two independent reviews folded in; operator decisions D1, D5 and D6 recorded 2026-12-04; a short re-review is pending). D2 to D4 follow their recommendations unless the operator changes them. Planned on `improvement/planning-missing-epics-pill-compact-details` at the operator's request; execution uses its own branch named for this capability, cut from freshly fetched `origin/main`.

Verified against the working tree on 2026-12-04. Inventories were taken read-only by three agents and then reviewed by two more; line numbers are from that tree and must be re-grepped before editing. Items marked "probe" were not run in a browser.

## Outcome required

Scenario Planner is reached from the EPM view, not from the ENG mode control, in code and in the UI. Its backend, draft storage, history, collaboration and blocked write-back are unchanged, except that its admin access switch is removed (D6): Scenario is available to every signed-in user who can see the EPM view. Nothing about Scenario's behavior changes except where it is mounted, what scopes it, and who can reach it. A dirty draft is never lost because of the move (see the state-machine checklist).

## Forbidden regressions

- A dirty Scenario draft lost or orphaned by a Projects/Scenario toggle, an EPM Home failure, a Group, Team or Sprint switch, an auth or connection recovery, or an access flip, without the existing `blocked_scope` style notice.
- Any backend change other than removing the access switch (D6): no schema or migration change, and the draft routes keep requiring an authenticated OAuth workspace user with CSRF. No change to the scope key format `<sprintId>:<groupId>` (or `<configurationId>:<sprintId>:<groupId>`), the draft payload, or `scenarioGroupState.js` snapshot format. Existing shared drafts stay addressable.
- Jira write-back stays blocked and OAuth-only; no Jira/Home token, service credential or Home/Townsquare call enters the Scenario path.
- EPM tab hidden-until-enabled rule unchanged; Scenario does not make EPM visible.
- Planning, Catch Up, Board and Statistics behavior unchanged; the ENG mode control keeps its other options and geometry.
- The app header and shell do not move between ENG, EPM Projects and EPM Scenario (root learning on header geometry); no change to sticky offsets or z-index except the one `--scenario-sticky-top` value defined in T5 (MRT009).
- EPM project reads or Home traffic added for Scenario, and Scenario reads added for EPM; Initial dashboard load unchanged.
- No new class for an existing control kind; no local layout override of a shared component.

## Current state (verified)

- Scenario is one ENG mode: `showScenario` is state in `frontend/src/dashboard.jsx` (892), mutually exclusive with Planning, Stats and Board by `eng/engModeState.js`, listed by `eng/EngModeControl.jsx:36-42`, mounted at `dashboard.jsx:6873-6884` for `selectedView === 'eng' && showScenario && engWorkspaceConfigured && scenarioPlannerAvailable === true`, inside a lazy boundary. About 35 read sites exist across `dashboard.jsx` and the modules named under T4.
- Scenario state is owned by `App()`: `useScenarioState` (354) and `useScenarioPlanner` (4312) are called unconditionally, so a dirty draft survives mode switches today. App-level consumers read it: connection-recovery snapshot (5885-5908), freshness guards (6045, `dashboardFreshnessAdapters.js:15`), export keys (4589-4601), group-state snapshot (2753, 2808, 2864-2871, 2924), config-save rerun (3969).
- About 5.7k lines live in `frontend/src/scenario/` (`ScenarioView.jsx` 993 lines, eight `use*` files, pure layout cores) plus `frontend/src/api/scenarioApi.js` and `frontend/src/styles/scenario/*`. `ScenarioView` takes seven props and runs its own server fetch (`POST /api/scenario`) with `{sprint, teams, excluded_capacity_epics, lane_mode, anchor_date}`; it does not read Planning state. It does read the shared `searchQuery`.
- The backend has no ENG or EPM dependency: routes in `backend/routes/scenario_routes.py` and `scenario_draft_routes.py`, handlers in `jira_server.py`, service `backend/scenario_drafts.py`, tables `scenario_drafts*`, pure `planning/` package. Access is OAuth user context plus the tool-admin or workspace `scenarioPlanner.enabledForEveryone` switch (`403 scenario_locked`). Drafts are shared per workspace and scope key.
- The scope key is built by the client (`scenario/scenarioUtils.js:176-184`); the backend treats it as opaque. It omits Teams, so a Team change keeps the same draft id on different data (existing behavior).
- The EPM view is `epm/EpmView.jsx` mounted at `dashboard.jsx:6993-7017`. Its only switch is the project-state control Active, Backlog, Archived. The header shows the Sprint selector on Active only, and no Department or Team selector. ENG tasks do not load while `selectedView === 'epm'` (`dashboard.jsx:3561`).
- While `selectedView === 'epm'`, `useEpmViewData` (`dashboard.jsx:2039`) keeps loading EPM projects. Any `home_access_denied` calls `invalidateHomeAvailability` (`epm/useEpmViewData.js:159,256,320,366,431`; `epm/useEpmNavigationState.js:28`), which sets access DENIED, hides EPM navigation, and the effect at `dashboard.jsx:1455-1465` sets `selectedView = 'eng'`.
- EPM visibility is one rule (`dashboardRuntime.js:644-672`, `epm/useEpmNavigationState.js`): OAuth mode, the user's private Enable EPM setting, provider-verified Home read scopes, and `GET /api/epm/access` returning `available`. During cold load `access === null` also hides navigation.
- Team selection: the hydration effect at `dashboard.jsx:4163-4201` is gated on `tasksFetched`, and the task loader returns early unless `selectedView === 'eng'`. `applyGroupState` resets `tasksFetched` to false (2860). `teamSelectionUtils.mjs:35-57` treats the group's configured Team ids as authoritative and falls back to task-derived ids only when none are configured.
- Source guards that currently forbid or pin the old shape: `tests/test_epm_view_source_guards.js:554` (EPM modules must not contain `showScenario`), `tests/test_epm_shell_source_guards.js:61` (positive assertion that `dashboard.jsx` keeps the ENG gating string), `tests/test_frontend_api_source_guards.js:185-200` (EPM files must not call `/api/scenario`).
- `dashboard.jsx` is 7509 lines, exactly at its extraction-lint `lineCeiling` and at its `hookCeilings`.
- Scenario lines in `dashboard.jsx` that must be handled individually (not as one block): 3100-3115 (inside `resetSprintScopedState`, which closes at 3116) and 3135-3171; lines 3118-3133 are unrelated Sprint effects and must stay; 3721-3724 clears stale `scenarioData` on Sprint or Team change; 3969-3990 is the config-save Scenario rerun.

## Decisions the operator must record before execution

**D1. Access. Recorded 2026-12-04: A.** Scenario inside EPM is reachable only when the EPM view is visible, including transient states (cold-load `access === null`, a Home hiccup). Users without Enable EPM, Home scopes or Home access do not see Scenario; the release note says so.
- D1a (required): a dirty draft blocks the eviction at `dashboard.jsx:1455-1465` and the surface stays mounted (Scenario does not use Home), and EPM project reads are gated on `epmSurface === 'projects'` so a Home failure can only occur on the Projects surface.
- Rejected: keeping Scenario reachable without EPM (it would override the standing EPM-hidden rule).

**D2. Scope inputs in EPM.** Scenario needs the Department group, Sprint, Teams and `excludedEpicSet`.
- Recommended: a Scenario-only controls row directly under the unchanged EPM header (not in the header, so the header does not move) shows the existing Department group selector, Team selector and Sprint selector reusing current renderers. "All teams" is built from `activeGroupTeamIds` (configured group Team ids, falling back to the Team catalog), never from ENG-loaded tasks. Team selection is reconciled by a view-independent path (T2), not by the `tasksFetched` hydration effect. The active scope is visible in the same view.
- Rejected: reusing whatever ENG last selected with no controls (hidden state).

**D3. Navigation shape.** Recommended: a new EPM surface control "Projects | Scenario" (existing `SegmentedControl` with the `eng-mode-control` class, left of the state tabs); the state tabs show only on Projects. Rejected: a fourth state tab.

**D4. Analytics continuity.** `page_name eng/scenario` becomes `epm/scenario`; `eng_mode` is not sent for it; feature names `scenario`, `scenario_drafts` and all `scenario_action` workflows are unchanged; the Projects/Scenario switch gets its own `userevent` (`feature_name epm_surface`, typed param `surface`). Old `eng/scenario` pageviews stop (#323 precedent).

**D5. Where Scenario state lives. Recorded 2026-12-04: A.** `useScenarioState` and `useScenarioPlanner` stay in `App()`; the EPM-mounted container is only a mount point that receives the same seven props. The draft survives the Projects/Scenario toggle and every App-level consumer (connection-recovery snapshot 5885-5908, freshness guards 6045 and `dashboardFreshnessAdapters.js:15`, export keys 4589-4601, group-state snapshot 2753/2808/2864-2871/2924, config-save rerun 3969) keeps working. Extracting a `ScenarioHost` out of `App()` was considered and declined as a separate, larger refactor (about 170 references and 35 inputs); it stays possible later. Cost: `dashboard.jsx` grows by `epmSurface` and its wiring, so only that file's `lineCeiling` and `hookCeilings` are re-synced deliberately in the same commit, offset by deleting the ENG mount and effects where possible.

**D6. Remove the Scenario access switch. Recorded 2026-12-04.** The admin Access card control (`scenarioPlanner.enabledForEveryone`) and the tool-admin gate go away. Reaching Scenario requires only what reaching the EPM view requires (D1). Server side the Scenario routes keep OAuth authentication and CSRF but no longer return `403 scenario_locked`; the server does not check Home or EPM access for them, so EPM visibility is a UI gate only (any authenticated workspace user can call the draft API, as with Planning). A legacy stored `scenarioPlanner` key in a workspace config payload is tolerated on read and dropped on the next admin save; no migration.

## Design

State. Remove `showScenario` from the ENG booleans and `engModeState`. Add `epmSurface` (`projects` | `scenario`) beside `epmTab`. Replace every `showScenario` read with one derived boolean `scenarioSurfaceActive = selectedView === 'epm' && epmSurface === 'scenario' && showEpmNavigation` (exported from one place and used by all call sites; no module re-derives it). `epmSurface` is not persisted: `loadUiPrefs` returns `projects` (the existing "Scenario never opens on load" behavior), so no saved-pref contradiction exists. Old persisted `showScenario` values are ignored.

Mount. `App()` keeps the Scenario hooks (D5-A); `EpmView` renders either the project rollup or a lazy Scenario container; `EpmView` receives it as a prop/slot so EPM modules still import no Scenario symbol and call no `/api/scenario` (guards keep a negative assertion). The `engWorkspaceConfigured` condition stays in the mount condition. Polling (`useScenarioRealtime`) is gated on `scenarioSurfaceActive` so it pauses when the surface is hidden.

Shared state in EPM. `searchQuery` is shared by EPM project filtering and Scenario: it is cleared on every surface switch (decided here, pinned by a test). EPM project reads run only when `epmSurface === 'projects'`.

Scope. D2. Existing scope-key, drift behavior (Sprint/Team change nulls `scenarioData` while overrides and `draftMeta` persist) is kept and made explicit: the clearing at 3721-3724 and 3100-3115 is re-homed to the new scope-change point, not deleted.

## State-machine checklist (each row needs a test or an explicit "unchanged, re-pinned in the new mount")

| Flow | Required behavior |
| --- | --- |
| Dirty draft, Projects/Scenario toggle | Draft and overrides survive (D5-A: state stays in `App()`). Toggle does not require confirm. |
| Dirty draft, Group switch | Same guard model as Planning's `guardedSetActiveGroupId`: a confirm before discarding. This is new because EPM now exposes the selector. |
| Dirty draft, Sprint or Team change | Existing drift behavior kept and documented; a Team change keeps the draft id (existing); no new data-loss path. |
| Sprint becomes completed or none | Scenario surface shows its existing blocked notice and the control disables; it does not navigate away; the dirty draft stays. |
| EPM becomes unavailable (Home denial, access flip, cold `null`) | Clean draft: fall back to ENG Catch Up. Dirty draft: stay mounted and show a notice; fallback after save or discard. |
| Access flip mid-edit | Removed with the access switch (D6, T4b); until T4b lands a `403 scenario_locked` keeps its existing handling. An application 401 locks the app behind the one recovery screen. |
| Save, stale save, conflict, rollback, SSE/realtime | Untouched; re-pinned in the EPM mount by the existing collaboration and history specs; realtime pauses when the surface is not active. |
| Auth-expired / connection recovery | Capsules (`api/connectionRecoveryState.js:10-18,63-74`, `api/authResumeState.js:13`, exact key sets) keep their schema: Scenario is `selectedView: 'epm'` with a new `epmSurface: 'scenario'` field added to the key sets and version-bumped. A capsule from the old bundle (`selectedView: 'eng'`, `engMode: 'scenario'`) maps to the EPM Scenario surface when available, otherwise ENG Catch Up with the existing `blocked_scope` notice if a draft was dirty (`connectionScenarioRecovery.js:152-160`). Any application 401 still locks the app behind the one recovery screen. |
| Config save while Scenario open | The EPM gear opens EPM settings; Department config can be saved from there. Decide by probe in T0 whether a Department save marks `refreshTarget === 'scenario'`; if it can, Scenario reruns as today, otherwise the target is removed with its test. |
| Refresh button, freshness | In Scenario the header Refresh and `resolveFreshnessSurface` use the Scenario adapter first (before the EPM adapter); EPM project reads do not run underneath. A dirty draft blocks only its own refresh. |
| Jira Export keys | In Scenario, export keys come from Scenario (order fixed before the EPM branch), not EPM. |
| Search | Cleared on surface switch; Scenario still filters by it afterwards. |
| Share links | Remain refused for Scenario; EPM already has no Share control; a recipient's saved Scenario opens the link's ENG view. |
| Reload | Opens Projects (`epmSurface` not persisted). |

## Endpoint contract matrix

No route, method, auth mode, CSRF, request or response shape changes. The existing `POST /api/scenario` and `scenario_draft_routes` contracts are the unchanged boundary; `tests.test_scenario_access_lock`, `test_scenario_draft_routes`, `test_scenario_drafts_db`, `test_work_structure_scenario_denial` and `test_endpoint_policy_inventory` are re-run unchanged as proof. A frontend source guard asserts EPM modules and the container call only the existing Scenario API module, with no Jira, Home or token helper, and a negative assertion fails if a Home/Townsquare import enters `scenario/`.

## Tasks (execute in order; each is its own commit and must leave the build and its named tests green)

**T0. Probes and baseline (no commit).** (a) Whether the ENG list and capacity panel render beneath Scenario today and what `ScenarioView.jsx:867` (scroll to `[data-task-key]`) depends on; remove or replace the scroll if it only worked with the list mounted. (b) With `selectedView === 'epm'`, confirm group config and Team catalog are loaded and an all-teams run works for both a group with configured Team ids and one without. (c) Whether a Department save can set `refreshTarget === 'scenario'` from EPM. (d) `rg` sweep (below) with counts. (e) Baseline run of Verification with counts. A failing probe changes D2 or the state table; stop and report.

**T1. Additive EPM surface.** Add `epmSurface`, `scenarioSurfaceActive`, the Projects|Scenario control (hidden or disabled for no Sprint, completed Sprint, `scenarioPlannerAvailable !== true`), mount the container from `EpmView` via slot, gate EPM reads and `useScenarioRealtime` on the surface, clear `searchQuery` on switch, add the D1a eviction protection. The ENG Scenario mode still works in this commit (both mounts read the same App state). Rewrite the three source guards to the new boundary here, with negative assertions.
Files: `dashboard.jsx`, `dashboardRuntime.js`, `epm/EpmView.jsx`, `epm/EpmControls.jsx`, `epm/useEpmNavigationState.js` only if the eviction guard needs it, new `scenario/ScenarioSurface.jsx` (mount point), `scripts/extraction_lint/owner_budgets.json` (dashboard `lineCeiling`/`hookCeilings` only), the three guard tests.
Acceptance: Playwright: Projects|Scenario appears only when EPM is visible and Scenario available; Scenario mounts and runs; a dirty draft survives toggling; Home denial while dirty keeps the surface; guards pass; `tests.test_codebase_structure_budgets` passes.

**T2. Scope controls and Team reconciliation (D2).** Controls row for Group, Team, Sprint; `activeGroupTeamIds`-based all-teams; a view-independent Team hydration path replacing the `tasksFetched` dependency for Scenario; Group-switch dirty guard; re-home the stale-data clearing (3100-3115, 3721-3724).
Files: `dashboard.jsx` or the surface, `scenario/useScenarioDraft.js` (`scenarioTeamIds`), `scenario/ScenarioView.jsx`, `teamSelectionUtils.mjs` only if its group-first rule needs a new exported helper.
Acceptance: unit tests for the helper with and without configured group Team ids; Playwright all-teams run with no ENG tasks; Group/Sprint/Team switch with a dirty draft behaves per the state table; no stale or foreign team ids in the posted body (asserted on the request).

**T3. Freshness, Refresh, export, recovery, config save.** Scenario-first `resolveFreshnessSurface` and `refreshActiveViewFromJira` (`dashboardFreshnessAdapters.js:6`, `dashboard.jsx` ~5952), export-key order (4589-4601), `sourceSurface` (6279) and Refresh title (6288), capsule schema and old-bundle mapping, `connectionScenarioRecovery.js`, `useConnectionRecovery.js`, `useSharedConfigSave.js` (176, 535), `configSaveRefreshUtils.mjs`.
Acceptance: unit tests per module; Playwright: Refresh in Scenario does not request EPM projects; auth-resume from both capsule shapes; dirty draft recovery notice.

**T4. Remove the ENG Scenario mode.** Delete the ENG option and mount (`dashboard.jsx:6873-6884`), `showScenario` from `engModeState`, `EngModeControl`, `useShareViewApply.js:40`, `eng/engStatusTransitionUtils.js:57`, `dashboardRuntime.js:770` forced-off handling and every remaining read site listed in the sweep; migrate every spec and unit test in the inventory below in the same commit.
Acceptance: the sweep returns zero hits; the full inventory passes; `dashboard.jsx` ceilings re-synced to the final numbers.

**T4b. Remove the access switch (D6).** Backend: drop the `scenario_locked` gate (`jira_server.py` ~4329-4353, `backend/routes/scenario_routes.py:16`, `scenario_draft_routes.py`), the access GET/PUT (`backend/routes/settings_routes.py` ~2335-2345), `scenarioPlannerForEveryone` in the config payload (1281) and the `scenarioPlanner` section in `backend/config/shared_config.py` (allowed-section list at 17, validator at 138-144; read tolerates and drops a legacy key). Frontend: remove `scenarioPlannerAccess`, `scenarioPlannerAvailable` and their plumbing (`dashboard.jsx`, `settings/useSettingsPermissions.js`, `useFirstRunConfiguration.js`, `useSharedConfigSave.js`, `AdminSettingsContainer.jsx`, `AdminAccessSettings.jsx` card, `workspaceConfigConflict.js`, `FirstRunGroupConfigurationGuide.jsx`, `api/configApi.js`); the Projects|Scenario control then depends on EPM visibility, a selected Sprint and a non-completed Sprint only. Tests: delete `tests/test_scenario_access_lock.py` and `tests/ui/scenario_admin_lock.spec.js`; add a replacement that an authenticated user reaches the Scenario and draft routes with no switch, an unauthenticated one gets 401, and an unsafe method without CSRF is refused (named negative tests on the concrete route symbols); update `test_shared_admin_config_validation.py`, `test_use_settings_permissions.js`, `test_use_first_run_configuration.js`, `test_use_shared_config_save.js`, `test_settings_section_key_parity.js`, `test_scenario_draft_routes.py`, `test_work_structure_scenario_denial.py`, `test_oauth_stats_routes.py`, `test_endpoint_policy_inventory`. Docs: `backend/security/CONFIGURATION_OWNERSHIP.md` matrix row for the switch removed and its note replaced, `docs/features/scenario-planner.md`, `docs/README_ANALYTICS.md` Admin access rows, `docs/ontology.md` (date only). Read `backend/security/CONFIGURATION_OWNERSHIP.md` before editing.
Acceptance: the isolated backend runner passes the updated modules; a source guard fails if `scenarioPlanner` or `scenario_locked` reappears in `backend/`, `jira_server.py` or `frontend/src` (legacy-key tolerance in `shared_config.py` carries a marked allow); the Admin Access card shows no Scenario control; settings save with a legacy payload succeeds and drops the key.

**T5. Header, sticky, analytics, onboarding, copy.** Verify the header does not move between ENG, Projects and Scenario (screenshots and element geometry at 1440x900 and 1280x720; compact EPM sticky header). Define `--scenario-sticky-top` for EPM and keep `--sticky-scenario-z`. Rename page name to `epm/scenario`, add the `epm_surface` event and typed param, update `analytics/events.js`, `dashboardAnalytics.js`, title/page-name maps and their tests. Update `onboardingSteps.js:196` mode-control text and confirm nothing keys a Scenario tour step on `'scenario'` (`onboardingActiveSurface` maps EPM to `'epm'`). Release-note and Scenario empty-state copy say Scenario needs the EPM view.

**T6. Docs and final sweep.** `docs/features/scenario-planner.md` (also its stale test reference), `docs/features/epm-view.md`, `eng-workflows.md`, `shareable-view-links.md`, `onboarding.md`, `docs/README_ANALYTICS.md` (page name, `epm_surface`, Scenario rows, reviewed date), `docs/design-system.md` (Scenario entries, new control), `docs/ontology.md` touched sections (date only; never line 3), `backend/security/CONFIGURATION_OWNERSHIP.md` (access unchanged; EPM visibility additionally required to reach it), `README.md`, this plan to `DONE-` with Outcome and Current Accuracy and its index entry, `docs/TODO.md` for anything deferred.

## Files allowed to touch

Only the files named per task above plus tests and docs in the inventory. Backend only as named in T4b (no `planning/`, schema, migration, `package*.json` or `frontend/dist` change). A needed file not listed is added to this plan first.

## Test and source inventory (the sweep is the contract; the list is the current known set)

Zero-hit sweep after T4 (run and record counts at T0 and T4): `rg -n "showScenario|engMode.?:?.?'scenario'|name: ?'Scenario'|getByRole\('radio', \{ name: 'Scenario'|eng/scenario|engModeState" frontend tests docs README.md` must return only intentional hits listed in the task commit message.
Playwright specs: `scenario_admin_lock`, `scenario_draft_history`, `scenario_draft_collaboration`, `scenario_focus_positions`, `share_view_control`, `dashboard_data_freshness`, `planning_review_integration`, `eng_group_board_view` (mode matrix), `onboarding_tour`, `ga4_tag_and_events`, `app_render_counts` (207-218, re-pin render ceilings), `group_switch_state_restore`, `epm-view-gating`, `epm_oauth_public_reads`, `shareable_view_links`.
Node/unit: `test_connection_recovery_owners`, `test_planning_connection_recovery`, `test_onboarding_tour_utils`, `test_share_view_control`, plus the analytics, freshness, config-save-refresh, share-link and the three source guards.
New coverage: dirty draft survives Projects/Scenario toggle; Home denial while dirty; Group/Sprint/Team switch while dirty; all-teams with and without configured group Team ids; both capsule shapes; header geometry identical across ENG, Projects and Scenario; legacy `scenarioPlanner` key in a stored payload (T4b); signed-out and no-CSRF negative tests on the Scenario routes.

## Out of scope

Backend other than T4b, schema and migrations; Jira write-back; the deferred history, save and rollback rebuild; draft storage ownership; any change to Planning; the Team-omitting scope key.

## Risks

- Users lose Scenario if they lack EPM (D1); mitigation: operator decision, Admin copy, release note.
- `dashboard.jsx` grows under D5-A; ceilings are re-synced deliberately, nothing else is golfed.
- D6 widens server-side access: any authenticated workspace user can use the Scenario draft API, with EPM visibility enforced only in the UI. This is the operator's decision; Jira write-back stays blocked, so the exposure is shared draft data, as with Planning. Accepted by the operator on 2026-12-04 (the server does not also require EPM access).
- Header geometry and sticky offsets are test-pinned and the compact EPM header differs from ENG; screenshots plus element assertions are required, not screenshots alone.
- `app_render_counts` ceilings may shift once state placement is implemented.
- Wide source-guard rewrites can mask a real regression; every rewritten guard keeps a negative assertion that fails if the old coupling returns.
- Not verified in the reviews: `jira_server.py` handler lines 4079-4949 (unchanged by this plan).

## Verification (local, isolated only)

Isolated backend runner (`.venv/bin/python tests/run_isolated_runtime_tests.py <module>`) for `tests.test_scenario_access_lock`, `tests.test_scenario_draft_routes`, `tests.test_scenario_drafts_db`, `tests.test_work_structure_scenario_denial`, `tests.test_endpoint_policy_inventory`, `tests.test_codebase_structure_budgets`, `tests.test_agents_md_learnings`; node `--test` for every node file in the inventory; `npm run build` first; focused Chromium specs for every spec in the inventory; screenshots of Projects and Scenario at 1440x900 and 1280x720 with settled animations. `make verify` is not run locally by operator instruction; record that when publishing.

## Review log

- 2026-12-04, review 1 (structure and executability): not executable as first written; blockers were red intermediate commits, missing contract sections, incomplete test inventory, header contradiction, incomplete analytics, budget handling. Folded into this revision.
- 2026-12-04, review 2 (correctness and hidden coupling): P1 state placement, Home-failure eviction, Team reconciliation, missing state-machine rows; P2 missing read sites, Refresh/freshness, shared `searchQuery`, test gaps, `epmSurface` persistence; false claims (line ranges, guard line numbers, "all teams from capacityTasks") corrected. Folded into this revision (D1a, D5, state table, T2, T3).
- 2026-12-04, operator decisions: D1 A with D1a, D5 A (state stays in `App()`, the extraction task is dropped), D6 remove the access switch. Folded into revision 3.
- Pending: a short re-review of revision 3 before execution.
