# My Team Workspace Implementation Plan (#311)

> **Status:** Proposed, not started. Gated: Task 0 (operator decisions, the OAuth scope probe, the mock gate and the baseline) must pass before Task 1. Execution branch: `feature/311-my-team-workspace-design` (carries the design commits; it was rebased onto `origin/main` `18d38697` on 2026-12-07). Review this plan with the Plan Review Prompt in `docs/plans/AGENTS.md` before executing.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the first iteration of a sibling ENG mode, `My Team`: team strip, "items need your attention" list, and capacity with People (current, future and All work), for the reporter or watcher of a team's quarterly capacity ticket.

**Architecture:** Two new read-only backend routes (`teams`, `roster`) resolve roles and rosters server-side from the quarterly capacity tickets under the signed-in user's OAuth context. The frontend adds a fifth ENG mode in new `frontend/src/myTeam/` modules, reuses the existing alert rules after extracting their data feed (Option 2 of the design), the Board progress bar, the shared Story Points editor and the existing `/api/capacity` read.

**Tech Stack:** Python 3.10+ / Flask (`backend/`), React 19 + esbuild (`frontend/src/`), `unittest`, `node --test`, Playwright (Chromium), PostgreSQL only.

**Spec:** [SUPPORT-my-team-workspace-design-311.md](SUPPORT-my-team-workspace-design-311.md) (rev 8). Section numbers below refer to it. The visual contract is the mock `tmp/my-team-mock/my-team-mock.html` (gitignored; rebuild with `python3 tmp/my-team-mock/build.py` from the worktree root; the plan never depends on it being committed).

## Global Constraints

- OAuth user context only: no Basic or API-token credentials, no service token, no Home/Townsquare, no local OAuth token-store helper (`oauth_session_data`, `save_oauth_session`, `oauth_refresh_lock`, `OAUTH_TOKEN_STORE`). Negative tests patch named symbols to fail.
- Role is personalization, never authorization; every route returns only what the caller's own Jira token can read. No role-based 403.
- The only user-initiated Jira write is Story Points through `POST /api/issues/<issue_key>/field` (`backend/routes/eng_routes.py`), writing only its own issue key. Nothing else writes.
- PostgreSQL only; no SQLite paths. Run backend tests through `.venv/bin/python tests/run_isolated_runtime_tests.py tests.<module>`.
- Desktop Chromium, laptop and wide screens only; no touch, mobile or keyboard-a11y work (decisions 2026-12-02).
- Design system: reuse the registered classes and components (section 6 of the spec); every new kind needs a registered class, a `docs/design-system.md` map row and a ratchet allowlist entry with a reason; use the ratchet's exact `0.xrem` spellings; no layout override of a reused control; no transform in `:hover`, no `transition: all`.
- No change to sticky offsets or z-index (MRT009); no change to Scenario availability rules.
- `frontend/dist` is never committed or edited; run `npm ci` once in this worktree, then `npm run build` before any test that reads it.
- Never use port 5050 (the main checkout's server). Worktree servers use another port, e.g. `--server_port 5051`.
- No agent branding or attribution in commits or PR text; no real issue keys, emails or local paths in committed files.
- Commit after each task's focused tests pass; nothing is pushed or published before `make verify` passes at the exact head and the operator confirms (root `AGENTS.md` section 10).

## Review Focus

Failure modes the spec implies that most likely bite a team lead; each has a test in the owning task.

1. A user who is a reporter or watcher only in the **next** quarter, or only in the selected quarter outside the window (Task 1 `test_lookup_window_*`; Task 3 `quarter change keeps the team`).
2. A team name or link value with quotes, backslashes, regex metacharacters or over 80 characters reaching the JQL search (Task 1 `test_team_value_escaping`; Task 2 codec test).
3. A capacity ticket with an empty value, a missing ticket and duplicate tickets being indistinguishable in `/api/capacity` `capacities` (Task 4 `entries`-based tests).
4. A team with 40+ watchers, or a watcher list Jira will not return, showing zero people or a wrong count (Task 1 restricted-roster test; Task 3 count test).
5. A Catch Up regression from the alert refactor or the `isCatchUpMode` change (Task 2 and Task 5 regression gates; Task 5 shared dismissal restore per group).

---

## Task 0: Gates (no product code)

**Files:** Modify `docs/plans/EXEC-my-team-workspace-311.md` (record results only). Throwaway, uncommitted: a probe route in `backend/routes/dev_routes.py`, reverted before Task 1.

- [ ] **Step 1: Operator decisions recorded in this plan.** Obtain and write down each: (a) Postponed Work maps to Finish (spec section 7, proposed); (b) Missing Epic and Empty Epic are dropped from v1 (proposed); (c) Sprint-versus-quarter option (a) of spec section 13 (period state from Sprint state, else calendar quarter; "current quarter" is the active Sprint's quarter, else the calendar quarter); (d) verb pill in its own aligned slot, after the summary (mock gate); (e) the All work scope token: a new My Team token, not a generalized `boardStrictScope`. Any "no" changes the spec first.
- [ ] **Step 2: OAuth scope probe.** On a second server from this worktree (port 5051, the user signs in themselves), add a temporary dev route that, under the user's OAuth context, runs the role search `reporter = currentUser() OR watcher = currentUser()` and `GET /issue/{key}/watchers` on one ticket and returns only counts and status codes. Pass criteria: both calls answer 200 under the existing scopes (`read:jira-work`). If the search fails, switch Task 1 to the accountId form (spec section 5 fallback); if the watchers call is refused, Task 1 renders `rosterStatus='restricted'` and the plan is re-reviewed before continuing. Record counts only (no keys, names or URLs). Revert the dev route; verify `git diff --stat -- backend/routes/dev_routes.py` is empty.
- [ ] **Step 3: Mock gate.** The operator approves the mock, including its failure and empty-states view, as the visual contract for Tasks 3 to 5. Write "approved on <date>" here.
- [ ] **Step 4: Baseline.** Run `PATH=/opt/homebrew/opt/node@20/bin:$PATH make verify` once at the branch head (Node 20 first on PATH; PostgreSQL binaries on PATH or `JEP_TEST_PG_BIN`). Record the verdict per stage and the elapsed time from `tmp/verification/result.json`. Explain each pre-existing failure (cause, user impact, reproducibility, remedy) before asking to accept it.
- [ ] **Step 5: Numeric gates fixed before measuring.** Write, in this plan, the thresholds for: Catch Up cold-load request count and time (unchanged within the measurement noise recorded in Step 4), My Team first paint, and the maximum Jira requests for `teams` (at most 2 searches plus 1 per quarter for capacity) and `roster` (1 watchers call). Measure with the existing in-app load measurement.
- [ ] **Step 6: Commit** the recorded results (`git add docs/plans/EXEC-my-team-workspace-311.md`; verify with `git show --stat HEAD`).

## Task 1: Role lookup and roster routes (backend)

**Files:**
- Create: `backend/services/my_team.py`, `backend/routes/my_team_routes.py`
- Modify: `backend/app.py` (`register_blueprints`: import and register `my_team_routes.bp` beside `capacity_routes`), `backend/security/policy.py` (two `EndpointPolicy` rows, class `authenticated_read`, after `capacity-read`), `backend/security/CONFIGURATION_OWNERSHIP.md` (one row: derived per-user read-only view, no stored state except the later last-used-team preference)
- Test: Create `tests/test_my_team_roles.py`, `tests/test_my_team_routes.py`; existing gates `tests/test_endpoint_policy_inventory.py`, `tests/test_backend_route_source_guards.py`

**Interfaces:**
- Produces (`backend/services/my_team.py`):
  - `escape_jql_string(value: str) -> str` (backslash and double quote)
  - `build_role_jql(quarter: str, *, capacity_project: str) -> str` (summary phrase search plus the role clause)
  - `resolve_roles(quarter: str, *, jira_get, capacity_project: str, include_quarters: tuple[str, ...]) -> RoleResult` where `RoleResult = {teams: list[RoleTeam], truncated: bool}`, `RoleTeam = {teamName, catalogTeamId?, ticketKey?, quarter, role: 'reporter'|'watcher', state: 'ok'|'duplicate'|'missing_ticket'|'missing_reporter'|'missing_assignee', duplicateKeys?}`
  - `fetch_roster(ticket_key: str, *, jira_get) -> RosterResult` (`lead?`, `epm?`, `people[{accountId, displayName, avatarUrl, roles}]`, `rosterStatus: 'ok'|'empty'|'unavailable'|'restricted'|'missing_ticket'`)
- Routes: `GET /api/my-team/teams?quarter=` and `GET /api/my-team/roster?quarter=&team=`, bodies and errors exactly as spec section 14 (a missing ticket is a 200 with a typed state; `409 capacity_config_conflict` and `{enabled:false}` handling mirror `/api/capacity`).
- Consumes: `normalize_capacity_team_name`, the anchored-regex post-filter and the page constants (`capacity.py`: 200 per page, 10 pages) from `backend/services/capacity.py`; `paged_search_bytes` for continuation sizing; `current_jira_get` through the request auth context.

- [ ] **Step 1: Write failing tests** in `tests/test_my_team_roles.py`: `test_role_jql_uses_current_user_clause`, `test_team_value_escaping` (quotes, backslashes, `.*[](){}` and a value over 80 characters are escaped or rejected), `test_lookup_window_current_next_and_selected`, `test_reporter_wins_over_watcher`, `test_duplicate_tickets_listed_and_none_used`, `test_missing_assignee_and_reporter_states`, `test_page_limit_returns_truncated_not_no_team`, `test_fuzzy_summary_hits_discarded_by_regex`, `test_one_ticket_naming_several_teams`. In `tests/test_my_team_routes.py`: `test_roster_restricted_when_watchcount_positive_and_list_empty`, `test_roster_403_is_restricted`, `test_missing_ticket_is_200_typed_state`, `test_capacity_project_not_configured`, `test_two_users_never_share_cached_roles`, `test_workspace_isolation`, `test_no_request_context_path_reaches_real_auth_wrapper`, `test_no_write_methods_called` (patch every Jira write method, `jira_basic` and the service-token helpers to raise).
- [ ] **Step 2: Run** `.venv/bin/python tests/run_isolated_runtime_tests.py tests.test_my_team_roles tests.test_my_team_routes`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** the service and routes. Cache key `(user, workspace, quarter)` for `teams` and `(user, workspace, quarter, team)` for `roster`, 5-minute TTL, request dedupe, invalidated by the header Refresh and by a Story Points save (the route exposes no invalidation endpoint: the cache is keyed on a `refreshToken` query value the client bumps). Config getters catch `ConfigStorageError` and fall back to defaults in the no-request-context path.
- [ ] **Step 4: Run** the same command plus `.venv/bin/python tests/run_isolated_runtime_tests.py tests.test_endpoint_policy_inventory tests.test_backend_route_source_guards`. Expected: PASS.
- [ ] **Step 5: Start the server** (`.venv/bin/python jira_server.py --server_port 5051`) with no Python warning before the Flask banner, and `curl http://localhost:5051/api/test` answers (401 unauthenticated is expected). Then commit.

## Task 2: Fifth ENG mode shell

**Files:**
- Modify: `frontend/src/dashboard.jsx` (every mode-flag and `engMode` site: re-grep `showBoard`, 36 occurrences at the current head; `isCatchUpMode` adds `&& !showMyTeam`; resume mapping; `saveUiPrefs`; snapshots; render gates), `frontend/src/eng/engModeState.js` (`deriveActiveEngMode`: `my-team` after board and before catch-up; the four mutual-exclusion effects and `applyEngMode` clear `showMyTeam`; a fifth effect), `frontend/src/eng/EngModeControl.jsx` (first option), `frontend/src/shareView/viewDefaults.js`, `codec.js`, `applyController.js`, `resolver.js` (mode `my-team`; one new key `team`, grammar and escaping per spec section 4), `frontend/src/analytics/dashboardAnalytics.js` (`eng_mode` ternary, `SHARE_VIEW_SURFACES` only if Share is offered), `scripts/extraction_lint/owner_budgets.json` (edit only `dashboard.lineCeiling`, currently 7587, and touched `hookCeilings`), `docs/features/shareable-view-links.md`
- Create: `frontend/src/myTeam/MyTeamMode.jsx` (container: renders the states below), `frontend/src/myTeam/myTeamModeState.js`
- Test: Create `tests/test_my_team_mode_sites.js`, `tests/ui/eng_my_team_shell.spec.js`; modify `tests/ui/eng_group_board_view.spec.js`, `tests/test_analytics_source_guards.js`, the share-link codec tests

**Interfaces:** Produces `showMyTeam` (App state) and `<MyTeamMode scope={...} />`; the My Team scope token (`quarter`, `allWork: boolean`) used by Tasks 3 to 5. Consumes the header Sprint selector value; All work is a new option shown only while My Team is active (never a `selectedSprint = null` path and never `boardStrictScope`).

- [ ] **Step 1: Write failing tests.** `test_my_team_mode_sites.js`: greps the four existing flag names plus `showMyTeam` across the enumerated files and fails when a site names the four but not `showMyTeam`. Codec tests: a link with `mode=my-team` and `team` of 80 characters, a quote, a backslash and a regex character round-trips or is rejected as specified; unknown values fall back. Playwright `eng_my_team_shell.spec.js`: entry visible to a user with no role and shows "No team matched" (no team data requested); Catch Up alert requests do not fire in My Team; the mode control keeps single-row fixed-height geometry. `eng_group_board_view.spec.js` gains My Team idle versus focused search, with and without `epmEnabled`, at widths 1060 to 1280, with the new first option.
- [ ] **Step 2: Run** `node --test tests/test_my_team_mode_sites.js` (FAIL), then after the build `npm run test:frontend:ui -- eng_my_team_shell.spec.js` (FAIL).
- [ ] **Step 3: Implement** the wiring. States rendered by `MyTeamMode`: loading (`LoadingRows`), No team matched, "Capacity project not visible to you", "Teams may be incomplete" with Retry (truncated), "Team capacity is not configured". Arrival by link or restored preference applies the role rule (spec section 4).
- [ ] **Step 4: Run** `npm run build`, `node --test tests/test_*.js`, `.venv/bin/python tests/run_isolated_runtime_tests.py tests.test_codebase_structure_budgets`, `node tests/test_dashboard_regrowth_guard.js`, and the two specs above. Expected: PASS; if a registered hook's source changed, re-stamp only that interface's `sourceDigest` and say so in the commit.
- [ ] **Step 5: Commit** (verify `git show --stat HEAD` lists exactly the files above).

## Task 3: Team strip and switcher

**Files:**
- Create: `frontend/src/myTeam/useMyTeamTeams.js`, `useMyTeamRoster.js`, `MyTeamStrip.jsx`, `MyTeamTeamSwitcher.jsx`, `myTeamPeople.js`, `frontend/src/styles/eng/my-team.css` (imported from `frontend/src/styles/dashboard.css`)
- Modify: `frontend/src/ui/PersonAvatar.jsx` (add the 34, 48, 30 and 20px slot sizes behind an explicit `size` prop; the 14px default is unchanged), `docs/design-system.md` (element-map rows: person chip, avatar stack), `tests/design_system_baseline.json` (only the allowlist entries the ratchet requires, each with a reason)
- Test: Create `tests/test_my_team_people.js`, `tests/ui/eng_my_team_strip.spec.js`

**Interfaces:** Consumes the Task 1 routes. Produces `orderPeople(people, signedInAccountId) -> person[]` (signed-in person first, the rest alphabetical by display name, Unassigned last) and `countOtherMembers(roster) -> number` (watchers minus lead and EPM), used by Task 4. The switcher reuses the shared `sprint-dropdown-*` toggle at its shared height; it lists teams alphabetically with role labels, last used first (the stored last-used team is deferred to Task 7).

- [ ] **Step 1: Write failing tests:** `test_order_people_signed_in_first_then_alpha`, `test_unassigned_last`, `test_count_other_members_excludes_lead_and_epm`, `test_lead_and_epm_deduplicated_with_role_labels`; Playwright: lead avatar 48px against 34px, stack of five plus `+N`, "N other members", names on the stack and `+N` titles, "Not set" for a missing lead or EPM, "Members not set yet" for an empty list, "Roster unavailable" for restricted, quarter change keeps the team and shows "No capacity ticket for <quarter>", settled hover assertions for the switcher and ticket link.
- [ ] **Step 2: Run** `node --test tests/test_my_team_people.js` (FAIL) and the strip spec (FAIL).
- [ ] **Step 3: Implement** modules and CSS using only the registered classes and the declared new kinds; typography uses ratchet spellings.
- [ ] **Step 4: Run** the build, both tests, `node --test tests/test_design_system_ratchets.js tests/test_design_system_hover_foundation.js`. Expected: PASS.
- [ ] **Step 5: Commit** (and compare a screenshot of the strip against the mock; describe the visible difference).

## Task 4: Capacity and People

**Files:**
- Create: `frontend/src/myTeam/capacityBars.js`, `useMyTeamTasks.js`, `useMyTeamCapacity.js`, `MyTeamCapacityPanel.jsx`, `MyTeamPeople.jsx`, `MyTeamAllWork.jsx`
- Modify: `frontend/src/eng/EngControls.jsx` (the All work option on the My Team Sprint selector only), `frontend/src/styles/eng/my-team.css`, `docs/design-system.md` (multi-segment bar, People row, paired panels), `tests/design_system_baseline.json` (only required entries)
- Test: Create `tests/test_my_team_capacity_bars.js`, `tests/ui/eng_my_team_capacity.spec.js`

**Interfaces:** Produces `computeBars({buckets: {done, inProgress, left}, unassigned, capacity: number|null}) -> {scale, segments, markerAt|null, delta: {kind: 'free'|'over', sp}}` with `scale = max(total, capacity)`, the marker only when `total > capacity`, person bars on the same scale (spec section 6 "One scale in every view"). Consumes `/api/capacity?sprint=<quarter>&teams=...` and reads `entries` (not `capacities`) to separate no ticket, empty value and duplicates; buckets follow the Department board status mapping; team-scoped task loads keyed by the team's catalog Team ids, independent of `selectedSprint` and the private Team selection.

- [ ] **Step 1: Write failing tests:** `test_scale_is_max_of_total_and_capacity`, `test_marker_only_when_over_capacity`, `test_person_bars_sum_to_team_bar`, `test_unassigned_counts_in_team_total`, `test_zero_is_not_unavailable`, `test_entries_distinguish_missing_empty_duplicate`, `test_quarter_without_sprint_is_unavailable`, `test_future_quarter_taken_is_accepted_or_in_progress`; Playwright: Q4, 2027Q1 and All work panels have equal single-quarter widths and equal All work widths, "4 SP free" or "35 SP over" beside every team total, no pale remainder on person bars, "Assigned SP" once, `0` quiet, hover readout pointer-positioned with edge bounds (assert each edge), 17-row People list scroll, People row click expands inline issues read-only.
- [ ] **Step 2: Run** `node --test tests/test_my_team_capacity_bars.js` (FAIL), then the spec (FAIL).
- [ ] **Step 3: Implement.** The in-progress segment is flat blue (no shimmer); Left is the new grey modifier; the marker reuses the `.microbar-marker` rule; All work renders two panels, now left and next right, no People list; a missing current ticket still renders the next panel (states view of the mock).
- [ ] **Step 4: Run** the build, tests, the design-system ratchet tests and the `tests/ui` spec. Expected: PASS.
- [ ] **Step 5: Commit** with screenshots for the PR notes (element captures, not full-page).

## Task 5: Attention list and shared dismissal

**Files:**
- Create: `frontend/src/myTeam/MyTeamAttention.jsx`, `MyTeamAttentionQuarter.jsx` (one hook call per quarter), `attentionItems.js`, `frontend/src/eng/alertDismissals.js`
- Modify: `frontend/src/eng/useEngAlerts.js` (accept a scoped cohort and filter inputs from its caller; behavior for Catch Up unchanged), `frontend/src/eng/useStoryReadiness.js` (per-quarter scope for the Epic-required source), `frontend/src/dashboard.jsx` (the loading effect re-gated so Catch Up keeps its loads; a single dismissal owner replaces `dismissedAlertKeys` and `dismissedStoryRequirementIds`, including group snapshot save and restore), `frontend/src/eng/EngAlertsPanel.jsx` (read dismissals from the shared owner), `frontend/src/eng/EpicBlock.jsx` and `StoryRequirementCard.jsx` (same owner), `frontend/src/styles/eng/my-team.css`
- Test: Create `tests/test_my_team_attention_items.js`, `tests/ui/eng_my_team_attention.spec.js`; run all existing alert specs (`eng_alert_*`, `eng_alerts_panel_summary.spec.js`) unchanged

**Interfaces:** Produces `flattenAlerts(groups, readiness, {quarter}) -> AttentionItem[]` with `AttentionItem = {category: 'Create Epic'|'Unblock'|'Finish'|'Fill info'|'Set team capacity', key, summary, quarter, assigneeAccountId?, action}` following the spec section 7 mapping table (ten categories: six included, four dropped); the single dismissal owner `useAlertDismissals() -> {isDismissed(category, key), dismiss(category, key), restoreForGroup(snapshot), snapshotForGroup()}` keyed by category + issue key (team + quarter + category for Set team capacity). The window is the selected Sprint only (two quarters under All work), Epic required first, four rows then the toggle after row four.

- [ ] **Step 1: Write failing tests:** `test_each_category_included_or_dropped` (all ten), `test_epic_required_sorts_first_then_unblock_finish_fill_info`, `test_four_rows_then_show_more_count`, `test_quarter_label_only_under_all_work`, `test_set_team_capacity_only_when_entries_empty_or_no_ticket`, `test_set_team_capacity_clears_only_with_ticket_value` (a local Planning number does not clear it), `test_dismissal_shared_across_views_including_epic_required`, `test_dismissal_restored_per_group_snapshot`; Playwright: badge counts equal rows (9, 55, 64 in the fixture), the toggle stays after row four when expanded, per-block retry beside a healthy block.
- [ ] **Step 2: Run** `node --test tests/test_my_team_attention_items.js` (FAIL).
- [ ] **Step 3: Refactor first, behavior-preserving:** extract the loading effect's inputs so `useEngAlerts` runs from a supplied cohort; prove the Catch Up alert specs and unit tests pass before adding My Team (run them now and again at the end of this task).
- [ ] **Step 4: Implement** the My Team list, the new Epic-required row host, the adapter and the dismissal owner; measure Catch Up cold load against the Task 0 thresholds.
- [ ] **Step 5: Run** the build, all `tests/test_*.js`, every alert Playwright spec and `tests.test_codebase_structure_budgets`. Expected: PASS and the load gate met.
- [ ] **Step 6: Commit** (separately commit the behavior-preserving refactor first).

## Task 6: Story Points in place in both alert views

**Files:**
- Modify: `frontend/src/eng/EngAlertsPanel.jsx` and `MyTeamAttention.jsx` (host `StoryPointsEditor` in the Fill info row), `frontend/src/analytics/dashboardAnalytics.js` (`ISSUE_FIELD_EDIT_SURFACES` adds `my_team`), `docs/design-system.md` (Jira-write contract JSON: the two alert-row hosts), `docs/README_ANALYTICS.md` (rows, per Task 7), `frontend/src/eng/alertStoryNavigation.js` (the "Fix fields" link keeps working for rows that do not edit in place)
- Test: modify `tests/test_design_system_write_contract.js`, `tests/test_analytics_source_guards.js`; Create `tests/ui/eng_my_team_story_points.spec.js`

**Interfaces:** Consumes `StoryPointsEditor` (`frontend/src/issues/StoryPointsEditor.jsx`, `triggerClassName="task-inline-sp"`) and `POST /api/issues/<issue_key>/field`; the single-editor rule (`issueFieldEdits.activeEditor`); the row leaves only after Jira confirms.

- [ ] **Step 1: Write failing tests:** Playwright: Enter saves, Escape cancels, 23px minimum width, failure keeps the editor and the typed value with an inline error even inside "Show more", a stale value reloads and keeps the item, a saved `0` keeps the row, an alert row and a task card never both edit, a Sprint or team switch mid-edit abandons the editor, a 401 mid-edit follows the terminal lock, dismissal is blocked while editing, the write sends only its own issue key (assert the request body). Write-contract test: both new hosts are listed and pinned.
- [ ] **Step 2: Run** the spec and the two node tests. Expected: FAIL.
- [ ] **Step 3: Implement** the hosting and the analytics surface; no new write route.
- [ ] **Step 4: Run** build, tests, the spec and the existing Planning and Catch Up Story Points specs (no regression). Expected: PASS.
- [ ] **Step 5: Commit.**

## Task 7: Docs, registrations and delivery

**Files:**
- Create: `docs/features/my-team.md`
- Modify: `docs/design-system.md` (final element map and write contract), `docs/README_ANALYTICS.md` (rows for `eng_mode=my_team`, page `eng/my_team`, `source_surface`, typed `userevent` rows for team switch, row expand, attention "Show more" and the in-place edit; bucketed counts only; no names, keys, teams or account ids), `docs/ontology.md` (new concept entries with verification date; do not edit line 3), `docs/features/alerts.md` (shared dismissal, My Team consumer), `docs/features/shareable-view-links.md`, `docs/TODO.md` (deferred: keyboard a11y, update wall, time logging, landing default, EPM view, per-person spread, in-app Epic creation, sortable People rows), `docs/plans/README.md` (index line), this plan (Outcome, Current Accuracy, rename to `DONE-my-team-workspace-311.md`, update every link), `docs/plans/SUPPORT-my-team-workspace-design-311.md` (status line and a pointer to the DONE plan)
- Modify (preference): the last-used-team value in the user's private saved view, named by its exact key in `backend/security/CONFIGURATION_OWNERSHIP.md`; stored as the catalog Team id; cleared when the team leaves the user's list

- [ ] **Step 1: Write the docs** above; run `.venv/bin/python -m unittest tests.test_agents_md_learnings` (it fails on duplicate bullets, plan links and analytics rows).
- [ ] **Step 2: Full verification.** `PATH=/opt/homebrew/opt/node@20/bin:$PATH make verify`; read every stage verdict and the elapsed time. Run `.venv/bin/python jira_server.py --server_port 5051` and `curl http://localhost:5051/api/test`; verify the process on the port is this checkout's and serves the current bundle. Skip Scenario-specific tests only if nothing Scenario consumes changed, and record the exclusion.
- [ ] **Step 3: Publication gate** (root `AGENTS.md` section 10): fetch the base, record base and head SHAs, run `git status --short`, `git log --oneline origin/main..HEAD`, `git diff --name-status origin/main...HEAD`, compare the commit list and every path with this plan, then **stop and ask the operator** before any push or PR. After a PR exists: read back the rendered body, check the remote head and changed files, and report the actual CI state.
- [ ] **Step 4: Rename** this plan to `DONE-*` in the commit that completes the work, with the execution branch or head commit named in its status note.

## Self-review

- Spec coverage: section 0 to 8 (Tasks 1 to 5), section 7 Story Points and dismissal (Tasks 5, 6), section 12 states (Tasks 2 to 5), section 14 routes (Task 1), section 16 cross-cutting (Tasks 2, 6, 7), section 15 slice 0 (Task 0). Sections 9 (update wall, time logging) and the later slices are deliberately out of this plan.
- Open items this plan does not resolve: assignee-to-watcher accountId equality (unverified; the roster join in Task 4 uses a mismatch label "Not in current roster" until Task 0 or later data proves it), and the OAuth scope result of Task 0.
- Forbidden regressions: Catch Up alert behavior and load, Planning and Board Story Points editing, Scenario, header geometry, sticky stack, the capacity write route, share-link behavior of the four existing modes.
