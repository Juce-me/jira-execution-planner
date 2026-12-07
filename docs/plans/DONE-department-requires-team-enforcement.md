# Department Requires A Team: Global Enforcement

> **Status:** Done (implemented and verified; operator decision 2026-12-07, option D7(b) of [Scenario Planner in the EPM view](DONE-scenario-planner-in-epm-view.md)). Implemented on `improvement/scenario-epm-followups`; uncommitted at the time of writing, so the head commit is named when it is committed.

## Outcome

Every Department (a `group` in code, `workspace_group_configs.payload.groups[*].teamIds`) has at least one Team id. Component-only and Allocation-only Departments are not exempt, and nothing falls back for a Department without Teams.

The rule splits read-tolerant from write-strict:

- Reads, the seed (`ensure_workspace_group_config`), `load_effective_groups` and `load_shared_groups` still accept a stored Department without Teams and never raise on it (`_normalize_shared_payload` keeps `allow_empty=True`).
- A save refuses a Department that is added or edited in that save and has no Teams (`group_config.teamless_group_errors`, called inside the compare-and-set transaction of `shared_group_config.save_shared_groups` and in the file-mode branch of `save_groups_config`). An untouched stored legacy empty Department never blocks the save of another Department. The refusal is HTTP 400 `{"error": "invalid_groups_config", "errors": ["Department \"X\" must include at least one Team."]}`, the existing shape of that route (file mode keeps its `{"errors": [...]}` shape).
- `_group_has_work_scope` (backend) and `groupHasScope` (frontend) count Teams only, so a legacy Department without Teams cannot be a personal favorite or the first-run choice.
- Settings blocks the save with the same message through `groupConfigValidationErrors` (`departmentsWithoutTeams`, mirroring the server rule against the stored `groupsConfig`) and never sends it. The first-run guide cannot advance past its Teams step without a Team and `validateFirstRunPendingGroup` requires one.

### Fix in place (operator addition, 2026-12-07)

A Department in use without Teams is repaired, not only refused. `useFirstRunConfiguration` opens Settings on Departments → Department setup once per page load when the active Department has no Team (not during first run, not before the first-run Department choice is done); `useTeamGroupSelectionEffect` selects that Department in the left list; `DepartmentsSettingsTab` renders the existing `FirstRunGroupConfigurationGuide` coachmark with a new `teamRequired` mode (copy "Add a Team", no step counter, no buttons, no focus trap) on the Teams picker (`data-first-run-guide-target="teams"`). It unmounts when a Team is added. `useSharedConfigSave` additionally blocks Save while the active Department has no Team, even a stored untouched legacy one. No Jira call, no analytics event (allowlist row in `docs/README_ANALYTICS.md`). Deviation: the operator named the onboarding tour (`frontend/src/onboarding/*`); its `configuration` module already points at the Teams picker, but it persists completion, skips completed modules and cannot gate on a condition, so the existing first-run configuration coachmark (the same onboarding bubble family, anchored on the same target) was reused. The only `dashboard.jsx` edit is passing `activeGroupId` into the `useTeamGroupSelectionEffect` call. Chromium case: "a Department in use without Teams opens Settings on it with a Team-required bubble on its Teams picker" in `tests/ui/shared_department_groups.spec.js` (asserts selection, bubble copy, geometry on the picker, Save blocked, screenshot, bubble cleared and Save enabled after adding a Team).

## Current Accuracy

Verified on 2026-12-07 against the working tree. Decisions made while executing:

- New and duplicated Department drafts (`buildFirstRunGroupDraft`, `addGroupDraftRow`) still start with `teamIds: []`: the user adds Teams afterwards in the editor, and the block is at Continue and at Save. Creating them pre-filled is not possible because the Team choice is the user's.
- Legacy detection compares the saved Department with the draft on name, Components, Allocation, excluded and Ad Hoc capacity Epics, Team labels and board. The server compares the whole normalized Department and stays the authority.
- The Scenario "no Team ids" disabled state and `tests/test_eng_sprint_selector_state.js` inputs with `teamIds: []` stay as defensive guards for stored legacy Departments; their logic is unchanged.
- No data migration: the local application database has no Department without Team ids. A workspace that does have one keeps it readable until someone edits it.

## Files touched

Backend: `backend/services/group_config.py`, `backend/services/shared_group_config.py`, `backend/routes/settings_routes.py`.

Frontend: `frontend/src/settings/groupConfigUtils.js`, `useSharedConfigSave.js`, `useGroupVisibilityPreferences.js`, `FirstRunGroupConfigurationGuide.jsx`, `FirstRunGroupSelectionModal.jsx`, `TeamGroupsSettings.jsx`.

Tests: `tests/test_shared_group_config_service.py`, `tests/test_shared_group_config_routes.py`, `tests/test_group_config_utils.js`, `tests/test_use_shared_config_save.js`, `tests/test_first_run_group_configuration.js`, `tests/test_team_groups_settings_copy.js`, and the Chromium fixtures that saved or expected `teamIds: []`.

Docs: `AGENTS.md` section 11, `docs/ontology.md` (Department Configuration), `docs/features/eng-workflows.md`, `README.md`, `docs/TODO.md`, `docs/plans/README.md`, and a one-line note in `DONE-scenario-planner-in-epm-view.md`.

## Open items

- Departments saved before this rule keep working but cannot be favorites; the operator may ask for a one-off audit of production workspaces.
