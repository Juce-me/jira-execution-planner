# Department Editor Layout and Copy Clarity Implementation Plan

> **Status:** Done. Executed on branch `improvement/department-settings-clarity` (Tasks 0 to 9, one final-review fix wave and one code-review fix commit); the full `make verify` result at the publication head is recorded in the pull request description. Kept for audit context only. Plan 1 of 4 for the Department settings and capacity rules design; it covers piece 1a only.
>
> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Regroup the Settings → Departments → Department setup editor into eight sections that each say what they are for and why, with no hidden text, one shared pattern, and "Department" wording throughout.

**Architecture:** Rewrite the render of `TeamGroupsSettings.jsx` section by section on the existing design-system kinds (`group-projects-subsection`, `team-selector-label`, `group-field-helper`, `team-selector-empty`, `selected-team-chip`, `team-search-*`). `GroupEpicSelector.jsx` moves onto the same classes. One wrapping chip modifier and editor-scoped CSS are the only new styles. Strings, defaults and server messages change in one wording task. No data shape, route or save path changes.

**Tech Stack:** React 19 (JSX), esbuild, `node --test` source/markup probes, Playwright (Chromium), Flask message strings.

**Spec:** [Department settings and capacity rules design](SUPPORT-department-settings-and-capacity-rules-design.md), Piece 1a. Piece 1b (key summaries on Ad Hoc and Excluded chips, a backend read) is a separate later plan; this plan renders bare keys exactly as today.

## Global Constraints

- Operator decisions (2026-12-03): every multi-value list keeps an always-visible search with no reveal control; "Department" wherever it fits without splitting the UI; sub-tabs "Department setup" and "Department labels"; Scenario is untouched.
- No new request, route, storage field or save payload change. Initial load is unchanged.
- Desktop only (1440×900 and 1280×720). No touch, mobile or keyboard-only work; park keyboard findings in `docs/TODO.md` Deferred.
- A new class needs a ratchet entry with a reason and a `docs/design-system.md` map entry; no `transition: all`, no transform in `:hover`; reuse existing classes.
- The first-run guide step order stays `name`, `teams`, `components`, `favorite`, `visibility`; the targets `data-first-run-guide-target` (`name`, `teams`, `components`, `favorite`, `visibility`), `data-first-run-guide-allow="teams"` on Refresh and the onboarding target `configuration-team-add` keep resolving.
- Fit: "fits" means the editor pane's scroll height is no taller than today's at both viewports, measured for the reference fixture; no horizontal scroll with a 120-character value.
- Run `npm ci` once in this worktree, then `npm run build` before any test that reads `frontend/dist`. The worktree has no `.venv`; run Python with the main checkout's `.venv/bin/python`, backend tests through `tests/run_isolated_runtime_tests.py`. Chromium specs: `npm run test:frontend:ui -- <spec>.js`. Serve nothing on port 5050.
- Commits: descriptive subject under 72 characters, no attribution trailer, no local paths or personal data. Do not push; publication needs the operator's confirmation and `PATH=/opt/homebrew/opt/node@20/bin:$PATH make verify`.

## Review Focus

- A Department with no Teams but Components or Allocation values: empty text, enabled favorite heart and scope behavior stay correct (`groupHasScope`).
- A 120-character Component or Allocation value and a long Ad Hoc key list: chips wrap inside the editor, no clipped text, no horizontal scroll.
- Exactly 12 Teams and exactly 200 Allocation values: the cap sentence replaces the input and no chip is hidden.
- Catalog states: loading, refreshing, Sprint-gated, unavailable; each reason is visible text, never `title` only.
- The first-run guide active over the new sections: every guide target resolves and inert controls stay inert.

---

## Task 0: Mockup and measurement gate

Blocks every later task. The operator approves the screenshots before Task 1 starts.

**Files:**
- Create: `tests/fixtures/departmentEditorReference.mjs` (reference props builder, precedent `tests/fixtures/groupBoardReference.mjs`)
- Create: `tests/ui/department_editor_harness.jsx` (mounts the real `TeamGroupsSettings` inside the real modal shell DOM, precedent `tests/ui/group_board_composer_harness.jsx`)
- Create: `tests/ui/department_editor_clarity.spec.js` (precedent `tests/ui/group_board_composer.spec.js`: esbuild bundle of the harness plus `dashboard.css`, Playwright route for the harness URL)
- Create: `assets/mockups/department-editor-clarity.html` (hand-authored static mockup of the new editor using the repository's real class names and the built `dashboard.css`, linked the way `assets/mockups/planning-review-chrome-217.html` links it)

**Interfaces:**
- Produces: `referenceDepartmentEditorProps(overrides?) -> props` for `TeamGroupsSettings` with the reference data (8 Teams selected of 12 available, 4 Components, 1 Product and 1 Tech Allocation value, 7 Ad Hoc and 5 Excluded keys, personal preferences on, Sprint-gating off, workspace promoted, no first-run guide) and no-op callbacks; `BASELINE_PANE_SCROLL_HEIGHT = { 1440: <n>, 1280: <n> }` pinned after Step 4.
- Consumed by: Tasks 3 to 6 (markup probes and geometry assertions).

- [ ] **Step 1: Write the fixture builder and the harness.** The harness shell keeps the production `.group-modal` height (`min(86vh, 720px)`), unlike `group_board_composer_harness.jsx`, so `.group-pane-right` scrolls as in the app.
- [ ] **Step 2: Write the failing measurement test** `pane scroll height is no taller than the recorded baseline at 1440x900 and 1280x720` (reads `.group-pane-right` `scrollHeight` per viewport, compares to `BASELINE_PANE_SCROLL_HEIGHT`, writes screenshots to `tmp/department-editor-clarity/`). `tmp/` is already gitignored (`.gitignore` line 79).
- [ ] **Step 3: Run it against today's code** with `BASELINE_PANE_SCROLL_HEIGHT` set to `Infinity` placeholders to capture the real numbers: `npm run build && npm run test:frontend:ui -- department_editor_clarity.spec.js`. Expected: numbers printed. Pin them as the constants (Advanced collapsed, as today renders by default).
- [ ] **Step 4: Author the static mockup** for the editor at both viewports with the eight sections of the design (Department, Teams, Components, DELIVERY Allocation, Ad Hoc, Excluded, Data, Delete Department), the visible purpose sentences, the Teams tools line, the three-tab row ("Department setup", "Department labels", "Boards") and the "Save a Department first" reason. Also author the wrap-modifier chip with a 120-character value. Capture screenshots at 1440×900 and 1280×720 and measure its pane height against the baseline.
- [ ] **Step 5: Operator gate.** Present the before and after screenshots and the measured heights; if the mockup exceeds the baseline, apply the design's reduction order (purpose sentences to one line, Data row beside Delete Department) and re-measure; if it still exceeds, stop and give the operator the numbers. Do not start Task 1 without an explicit approval. Record the approval date in this plan's Outcome section.
- [ ] **Step 6: Commit** the fixture, harness, spec and mockup: `git add tests/fixtures/departmentEditorReference.mjs tests/ui/department_editor_harness.jsx tests/ui/department_editor_clarity.spec.js assets/mockups/department-editor-clarity.html && git commit -m "Add Department editor reference harness and clarity mockup"`.

---

## Task 1: Department wording

**Files:**
- Modify: `frontend/src/settings/TeamGroupsSettings.jsx`, `DepartmentsSettingsTab.jsx`, `groupsConfigConflict.js`, `useTeamGroupSettings.js`, `useSharedConfigSave.js`, `GroupBoardsTab.jsx` and `useJiraProjectSettings.js` (comments only), `groupConfigUtils.js` (default-name consumers)
- Modify: `backend/routes/settings_routes.py` (409 `group_config_conflict` message), `backend/services/group_config.py` (validation messages that say `Group "..."` or "group")
- Test: the pinned strings found by `grep -rn "Team groups\|Group labels\|Group name\|New Group\|Add group\|Delete group\|Save at least one group first\|Failed to save groups\|Untitled group\|No group" tests` (design 1a lists the known files: `test_departments_settings_tab.js`, `test_groups_config_conflict.js`, `test_use_team_group_settings.js`, `test_planning_sprint_review.js`, `test_first_run_group_configuration.js`, `settings_unified_save.spec.js`, `shared_department_groups.spec.js`, `eng_group_board_settings_tab.spec.js`, `work_structure_settings.spec.js`, `onboarding_tour.spec.js`, `design_system_hover_surfaces.spec.js`, `planning_review_integration.spec.js`, plus Python tests found by grepping the two backend messages)

**Interfaces:**
- Produces: the new copy below. The default new Department name is `New Department` (generated id prefix `new-department`); the duplicate fallback name is `Department copy`.

| Old | New |
| --- | --- |
| pane title and compact button `Groups` | `Departments` |
| `+ Add group` / `Delete group` | `+ Add Department` / `Delete Department` |
| `Search groups or teams...` | `Search Departments or Teams...` |
| `{n} group(s)` | `{n} Department(s)` |
| `No groups match this search.` | `No Departments match this search.` |
| `No groups yet. Click "Add group" to create one.` | `No Departments yet. Click "Add Department" to create one.` |
| `Select a group to edit, or add a new one.` | `Select a Department to edit, or add a new one.` |
| placeholder `Group name` | `Department name` |
| `Untitled group` / `No group selected` | `Untitled Department` / `No Department selected` |
| first-run copy | `Easiest way to get started: duplicate an existing Department, then adjust its Teams.` / `Create a Department, add its Teams, then save and choose it as your starting Department.` |
| `...Keep both IDs if this group needs work from both periods.` | `...if this Department needs...` |
| sub-tabs `Team groups`, `Group labels` | `Department setup`, `Department labels` |
| Labels tab `title` `Save at least one group first` | dropped (visible text arrives in Task 6) |
| `Add teams in Team groups first, then return here to map labels.` | `Add Teams in Department setup first, then return here to map labels.` |
| `Select a group to edit its team label mappings.` | `Select a Department to edit its Team label mappings.` |
| `Team groups changed while you were editing...` (both variants and the saved-sections message) | `Departments changed while you were editing...` |
| backend 409 `Team groups were changed by another user. Reload the latest groups before saving.` | `Departments were changed by another user. Reload the latest Departments before saving.` |
| `Failed to save groups.` / `Failed to load groups config.` / `Failed to export groups configuration.` | `Failed to save Departments.` / `Failed to load Departments.` / `Failed to export Department settings.` |
| export and import errors (`Select a group before exporting`, `Save the selected group before exporting`, import equivalents) | the same sentences with `Department` |

- [ ] **Step 1: Update every pinned test** found by the grep above to the new strings (`buildGroupId` expectations become `new-department`, `new-department-1`). A string that would force a wrapped control keeps "group" and is listed in this plan's Outcome.
- [ ] **Step 2: Run to see them fail:** `node --test tests/test_departments_settings_tab.js tests/test_groups_config_conflict.js tests/test_use_team_group_settings.js tests/test_planning_sprint_review.js tests/test_first_run_group_configuration.js` and the isolated backend runner on the Python modules found. Expected: FAIL on the old strings.
- [ ] **Step 3: Apply the table.** Edit the strings only; keep the `Manage team groups` gear label for Task 8.
- [ ] **Step 4: Run the same commands plus `npm run build`.** Expected: PASS. Run the focused Chromium specs that pin tab names (`shared_department_groups.spec.js`, `settings_unified_save.spec.js`, `eng_group_board_settings_tab.spec.js`) with `--grep "Department"` first, then in full.
- [ ] **Step 5: Commit:** `git add -A frontend backend tests && git commit -m "Use Department wording across the Department editor and its messages"` and verify with `git show --stat HEAD` and `git status`.

---

## Task 2: Editor styles

**Files:**
- Modify: `frontend/src/styles/settings/group-editor.css`, `team-groups.css`
- Modify: `docs/design-system.md` (map entry for the modifier), `tests/design_system_baseline.json` (ratchet entry with a reason)
- Test: `tests/ui/department_editor_clarity.spec.js`

**Interfaces:**
- Produces: `.selected-team-chip.is-wrapping` (`white-space: normal`, `max-width: 100%`, `border-radius: var(--radius)`; its `.team-name` wraps with `overflow-wrap: anywhere`; wins over the `nowrap` rule at `group-editor.css` `.selected-team-chip .team-name`); an editor-scoped divider (reuse `.group-projects-divider` from `team-groups.css` if it fits, otherwise `.group-editor > .group-projects-subsection + .group-projects-subsection { border-top: 1px solid var(--border); padding-top: ... }`); `.group-editor .group-visible-control { min-height: 0 }` as an editor-scoped override (the shared `.group-visible-control` stays unchanged).

- [ ] **Step 1: Write the failing assertions** in the Playwright spec: a chip with a 120-character value and `is-wrapping` has `scrollWidth <= clientWidth` on `.team-name`, its box right edge is inside `.group-editor`, and the visibility row height is under 44px.
- [ ] **Step 2: Run:** `npm run build && npm run test:frontend:ui -- department_editor_clarity.spec.js --grep "wrapping chip"`. Expected: FAIL.
- [ ] **Step 3: Add the three rules** and register the modifier and the scoped override in the design-system map and the ratchet baseline, naming the reason. The `.group-visible-control` consumers outside this editor (EPM Connections card, Board composer, Scenario admin lock, `WorkConfigurationsEditor.jsx`) must not change.
- [ ] **Step 4: Run the spec plus the design-system guards** (`node --test tests/test_design_system*.js`, and the existing `.group-visible-control` specs). Expected: PASS.
- [ ] **Step 5: Commit** (`Add wrapping chip modifier and editor-scoped divider`).

---

## Task 3: Department, Teams, Data and Delete sections

**Files:**
- Modify: `frontend/src/settings/TeamGroupsSettings.jsx`, `DepartmentsSettingsTab.jsx`, `useTeamGroupSettings.js`, `useSettingsModalState.js`, `frontend/src/dashboard.jsx` (the `DepartmentsSettingsTab` props around the `workConfig.baseline` line), `frontend/src/styles/settings/group-editor.css` (delete the orphaned `.group-advanced*` rules)
- Test: `tests/test_team_groups_settings_copy.js` (new: renders `TeamGroupsSettings` with `referenceDepartmentEditorProps` through `renderToStaticMarkup`, esbuild pattern of `tests/test_departments_settings_tab.js`), `tests/test_departments_settings_tab.js`, `tests/test_use_settings_modal_state.js`, `tests/test_use_team_group_settings.js`, `tests/ui/shared_department_groups.spec.js`, `tests/ui/eng_group_board_settings_tab.spec.js`

**Interfaces:**
- Consumes: Task 1 strings, Task 2 classes.
- Produces: `TeamGroupsSettings` loses `showGroupAdvanced` and `setShowGroupAdvanced` (also removed from `DepartmentsSettingsTab`, `dashboard.jsx`, `useTeamGroupSettings.js`, `useSettingsModalState.js`; `showGroupImport` and `setShowGroupImport` stay); an inner `TeamsToolsLine` render used in the Teams section when a Department is active and in the pane top when none is, so Refresh stays reachable.

Copy (exact):
- Department section: checkbox helper adds `Only affects your own Department menu.` when `personalGroupPreferencesEnabled`; the recorded `Favorite Departments are always shown.` stays; Duplicate helper `Creates a new Department with a copy of these settings.`; a disabled heart shows `Add Teams, Components or Allocation values first` as visible text beside it.
- Teams heading `Teams {n} of 12`; helper `Teams whose Jira work belongs to this Department. Maximum 12.`; tools line `Search list: {N} Teams, cached {time}. Teams already used by another Department are not offered.` with Refresh; when `sprintGated`: `Teams not in the selected Sprint are listed but cannot be added.`; visible states `Loading teams...`, `Waiting for Sprint data...`, `Wait for team membership to load`, and the reason Refresh is disabled; all chips shown (drop `is-capped`); at 12 the input is replaced by `12 of 12 Teams selected.`; results over 10 say `Showing 10 of {N}, keep typing to narrow.`; no results say `No Teams found, or already used by another Department.`; empty chips text `Add Teams or Components to scope this Department's work` (+ ` or DELIVERY Allocation values` when the Allocation section is shown); the `No teams available` text names the Refresh button in the same section.
- Data row (always visible): `Export JSON` with `Downloads this Department's saved settings.`; `Import JSON` with `Replaces only this Department's settings draft; Save to persist.`; the textarea and Apply Import appear after Import is chosen.
- Delete: `Delete Department` with `Delete applies when you Save. A Department added later that receives the same internal id reattaches this one's Sprint review data; archiving its review columns avoids that.` Keep the `Danger zone` title.
- Removed: the `Advanced` `<details>`, the `Configure board` block (its sentence moves into the Components and Allocation helpers), the `title="Scoped to sprint"` span, the title-only `Not in the selected sprint` (replaced by the visible Sprint-gated sentence).

- [ ] **Step 1: Write failing markup probes** in `tests/test_team_groups_settings_copy.js`: no `details`, no `group-advanced`, no `Configure board`; contains each copy string above for the reference props; with 12 Teams the markup contains `12 of 12 Teams selected.` and no `team-search-input`; with `sprintGated: true` it contains the Sprint-gated sentence; with no Department the tools line and Refresh render once.
- [ ] **Step 2: Run** `node --test tests/test_team_groups_settings_copy.js`. Expected: FAIL.
- [ ] **Step 3: Rewrite the Department, Teams, Data and Delete sections** of `TeamGroupsSettings.jsx` on `group-projects-subsection` / `team-selector-label` / `group-field-helper` / `team-selector-empty`, keeping `team-selector`, `data-first-run-guide-target="teams"` and `data-onboarding-target="configuration-team-add"`; thread the new props and remove the `showGroupAdvanced` plumbing end to end (grep every name).
- [ ] **Step 4: Update the pinned specs** (Advanced and Configure-board clicks in `shared_department_groups.spec.js` and `eng_group_board_settings_tab.spec.js` go away; `Teams 0/12` becomes `Teams 0 of 12`; `test_departments_settings_tab.js` drops the "Advanced" prop-name filter).
- [ ] **Step 5: Run** `node --test tests/test_team_groups_settings_copy.js tests/test_departments_settings_tab.js tests/test_use_settings_modal_state.js tests/test_use_team_group_settings.js`, `npm run build`, then the two Chromium specs. Expected: PASS.
- [ ] **Step 6: Commit** (`Regroup the Department editor's Department, Teams, Data and Delete sections`); verify `git show --stat HEAD`.

---

## Task 4: Components, Ad Hoc and Excluded sections

**Files:**
- Modify: `frontend/src/settings/GroupEpicSelector.jsx`, `TeamGroupsSettings.jsx`, `DepartmentsSettingsTab.jsx`, `frontend/src/dashboard.jsx` (pass `entityNames`), `frontend/src/styles/settings/group-editor.css` (delete orphaned `component-search-*` rules once unused)
- Test: `tests/test_team_groups_settings_copy.js`, `tests/test_group_epic_selector.js` (new), `tests/ui/shared_department_groups.spec.js`, `tests/ui/eng_group_board_view.spec.js`, `tests/ui/department_editor_clarity.spec.js`

**Interfaces:**
- Consumes: `entityNames` from `useWorkEntityNames` (`dashboard.jsx` around line 3804; check it is in scope at the `DepartmentsSettingsTab` mount, otherwise lift it) giving `parentPlural` for the viewed quarter's configuration.
- Produces: `TeamGroupsSettings` prop `entityNames`; `GroupEpicSelector({ label, helper, placeholder, ... })` (the existing props plus `helper`, `placeholder`) rendered on `group-projects-subsection`, `team-selector-label`, `group-field-helper`, `selected-team-chip is-wrapping` with `remove-btn`, `team-search-wrapper`/`team-search-input`/`team-search-results`/`team-search-result-item`.

Copy (exact): Components heading `Components`; helper `Jira Components that identify this Department's Epics. They scope Missing Information and Lead Times in both eras, and the Board in Legacy quarters (see the Boards tab).` (use the configured parent name in place of "Epics"); empty `No Components: Missing Information and Lead Times use Teams only, and the Legacy Board's Component scope is unavailable.` (re-verify against `engSprintSelectorState.js` and the `MISSING_INFO_COMPONENT` environment fallback, empty by default); placeholder `Search Components to add...`. Ad Hoc heading `Ad Hoc capacity`; helper `{parentPlural} whose work is extra or urgent client needs, tracked as its own category inside capacity.`. Excluded heading `Excluded capacity`; helper `{parentPlural} whose work is not counted in a Team's capacity: mandatory quarter activities, operations and management.`. Both key lists add `Keys from the other era stay listed.` Placeholder `Search {parentPlural} by key or summary...`; no-results text uses the same noun.

- [ ] **Step 1: Write failing probes:** markup contains the helper sentences with the configured name (use `entityNames.parentPlural = 'Initiatives'`), contains no `component-chip`, `component-search`, `component-selector` inside the editor, and chips carry `is-wrapping`; `GroupEpicSelector` renders `helper` when the list is empty.
- [ ] **Step 2: Run** `node --test tests/test_team_groups_settings_copy.js tests/test_group_epic_selector.js`. Expected: FAIL.
- [ ] **Step 3: Move Components, Ad Hoc and Excluded onto the shared classes** and add the three props; keep every handler, ref and search behavior (Backspace-to-last-chip handlers stay because the input is always visible); keep `data-first-run-guide-target="components"` on the Components wrapper. `GroupBoardSettings.jsx` keeps `component-chip`, `component-selector`, `selected-components-list`; delete only `component-search-*` CSS if nothing else uses it (`grep`).
- [ ] **Step 4: Update pinned specs:** `shared_department_groups.spec.js` and `eng_group_board_view.spec.js` (`Search components...` → `Search Components to add...`, `.component-search-result-item` → `.team-search-result-item`, `.component-chip` → `.selected-team-chip`, `Epics for Ad Hoc capacity` → new heading).
- [ ] **Step 5: Add Playwright geometry assertions** for each of the three sections in `department_editor_clarity.spec.js`: heading present, purpose sentence visible, no clipped chip (`scrollWidth <= clientWidth`), no horizontal scroll with a 120-character value, 7 Ad Hoc and 5 Excluded chips all visible.
- [ ] **Step 6: Run** the node probes, `npm run build`, and `npm run test:frontend:ui -- department_editor_clarity.spec.js shared_department_groups.spec.js eng_group_board_view.spec.js`. Expected: PASS.
- [ ] **Step 7: Commit** (`Move Components, Ad Hoc and Excluded onto the shared picker pattern`).

---

## Task 5: DELIVERY Allocation section

**Files:**
- Modify: `frontend/src/settings/AllocationTypeSelector.jsx`, `TeamGroupsSettings.jsx`, `DepartmentsSettingsTab.jsx`, `frontend/src/dashboard.jsx` (pass `workConfig.promoted`; verify the field exists at `useWorkConfigurationSettings.js:52`)
- Test: `tests/test_allocation_type_selector.js`, `tests/test_team_groups_settings_copy.js`, `tests/ui/work_structure_settings.spec.js`, `tests/ui/department_editor_clarity.spec.js`

**Interfaces:**
- Consumes: `promoted: boolean` (the `/api/config` `workConfigurationsPromoted` signal), `savedAllocationSource(bundle)` (exported, unchanged), `group.allocationTypes`.
- Produces: `AllocationTypeSelector({ backendUrl, group, savedWorkConfigurations, setGroupDraft, promoted, bundleLoading })`; the section renders when `promoted || (group.allocationTypes || []).length > 0`; while `bundleLoading` the section and saved values render and only the administrator sentence is held back.

Behavior and copy (exact): heading `DELIVERY Allocation`; with a saved source: `Initiative Allocation values that define this Department's DELIVERY Board, each classified Product or Tech. Blank or unmapped values are No Allocation.`; without one (promoted, bundle loaded): `Ask an administrator to save the DELIVERY Allocation field in Project config → Field mapping to list its values.`, saved values stay visible and removable, and there is no input at all. The search input is always visible when a source exists, with no `autoFocus` and no reveal button; `open` is kept only for result-list visibility; at 200 values the input is replaced by `200 of 200 values selected.`; Product and Tech lists sit side by side in `.settings-two-col-grid`; empty list text `No Product values: none of this Department's values count as Product.` (and the Tech equivalent `No Tech values.`); Allocation chips use `is-wrapping`; the result rows keep the Product and Tech buttons; the placeholder is `Type to search Allocation values`.

- [ ] **Step 1: Write failing probes:** unpromoted with no values renders nothing; unpromoted with a stored value renders the section and the chip; promoted without source renders the administrator sentence and no `input`; promoted with source renders an `input` and no `Add Allocation value` button and no `autoFocus`; 200 values render the cap sentence and no input; `bundleLoading` with a stored value renders the chip and no administrator sentence.
- [ ] **Step 2: Run** `node --test tests/test_allocation_type_selector.js tests/test_team_groups_settings_copy.js`. Expected: FAIL.
- [ ] **Step 3: Implement** the signature and behavior above in `AllocationTypeSelector.jsx` and pass the props from `dashboard.jsx` through `DepartmentsSettingsTab.jsx`.
- [ ] **Step 4: Update `work_structure_settings.spec.js`:** remove every `Add Allocation value` click (around lines 776, 799, 805, 854, 1281, 1292, 1314, and the visibility assertion around 819), type into the always-visible search instead, and update the class allowlist for the Allocation pane (around line 816) for `is-wrapping` and `settings-two-col-grid`.
- [ ] **Step 5: Run** the node probes, `npm run build`, `npm run test:frontend:ui -- work_structure_settings.spec.js department_editor_clarity.spec.js`. Expected: PASS, including Product and Tech columns side by side at 1280×720. This step also deletes the `test.fail` annotation Task 3 put on the whole-pane fit assertion in `department_editor_clarity.spec.js` (the pane must now measure at most `BASELINE_PANE_SCROLL_HEIGHT` at both viewports) and re-verifies the Data section's pinned height bound once Task 4's divider is in.
- [ ] **Step 6: Commit** (`Show the DELIVERY Allocation section for promoted workspaces with always-visible search`).

---

## Task 6: Tab strip, Labels reason, first-run guide

**Files:**
- Modify: `frontend/src/settings/DepartmentsSettingsTab.jsx`, `FirstRunGroupConfigurationGuide.jsx`
- Test: `tests/test_departments_settings_tab.js`, `tests/test_first_run_group_configuration.js`, `tests/ui/design_system_hover_surfaces.spec.js`, `tests/ui/shared_department_groups.spec.js`, `tests/ui/onboarding_tour.spec.js`, `tests/ui/department_editor_clarity.spec.js`

**Interfaces:** the Labels sub-tab keeps `disabled={!labelsTabEnabled}` and drops its `title`; a sibling `<span className="group-modal-meta" id="department-labels-reason">Save a Department first</span>` renders beside the `role="tablist"` element (not a child of it) only while the tab is disabled, and the tab carries `aria-describedby="department-labels-reason"`. The guide's Components step copy matches the Components purpose sentence from Task 4.

- [ ] **Step 1: Write failing assertions:** tab labels are `Department setup`, `Department labels`, `Boards`; with `labelsTabEnabled: false` the reason text renders outside the tablist and the tab has no `title`; at 1280×720 the three tabs and the reason sit on one row without wrapping (`getBoundingClientRect` on each).
- [ ] **Step 2: Run** `node --test tests/test_departments_settings_tab.js tests/test_first_run_group_configuration.js`. Expected: FAIL.
- [ ] **Step 3: Implement,** updating the guide's Components copy and keeping its step order and targets.
- [ ] **Step 4: Update pinned specs** for the tab names and the disabled Labels resting text (`design_system_hover_surfaces.spec.js` around lines 431 and 533, `shared_department_groups.spec.js`, `onboarding_tour.spec.js` around lines 1223 and 1790, `settings_unified_save.spec.js` tab-label map), and add a Playwright check that every first-run guide target resolves with the guide active over the new sections.
- [ ] **Step 5: Run** the node tests, `npm run build`, and the five Chromium specs above. Expected: PASS.
- [ ] **Step 6: Commit** (`Rename Department sub-tabs and show why Department labels is disabled`).

---

## Task 7: Documentation

**Files:**
- Modify: `docs/design-system.md` (a Department editor kind row; the Allocation picker row rewritten for always-visible search), `AGENTS.md` section 11 (rewrite the settings-search learning to say multi-value pickers keep an always-visible search; the learning about opening the Groups drawer for compact name editing; run `tests.test_agents_md_learnings`), `README.md` (setup step `Team groups` → `Department setup`), `docs/features/eng-workflows.md` (the `Group labels` tab), `docs/ontology.md` (`Departments/Team groups` wording and any entry naming `TeamGroupsSettings`, `GroupEpicSelector` or `AllocationTypeSelector`; never edit line 3; date only the touched section's `Verified on`), `docs/README_ANALYTICS.md` (an explicit no-event reason row for removing the `Advanced` disclosure), `docs/plans/README.md` (index line for this plan), this plan (Outcome and Current Accuracy)
- Leave: `docs/features/alerts.md` (unrelated "Team groups" sense)

- [ ] **Step 1: Write the doc edits above.** Also record in the design that 1a shipped and 1b remains.
- [ ] **Step 2: Run** the main checkout's `.venv/bin/python -m unittest tests.test_agents_md_learnings` and `node --test tests/test_design_system*.js`. Expected: PASS.
- [ ] **Step 3: Commit** (`Document the Department editor layout and wording`).

---

## Task 8: Header gear label

Separate so it can be dropped without touching the editor.

**Files:**
- Modify: `frontend/src/dashboard.jsx` (title and aria-label `Manage team groups` → `Manage Departments`), `tests/ui/share_view_control_harness.jsx`, `tests/test_epm_view_source_guards.js` and every spec found by `grep -rln "Manage team groups" tests`
- Test: the same files

- [ ] **Step 1: Replace** the label in the source and mechanically in the tests (`grep -rl "Manage team groups" frontend tests | xargs sed -i '' 's/Manage team groups/Manage Departments/g'`), then `grep -rn "Manage team groups" frontend tests` returns nothing.
- [ ] **Step 2: Run** `node --test tests/test_epm_view_source_guards.js`, `npm run build`, and two representative specs (`settings_unified_save.spec.js`, `global_auth_lock.spec.js`). Expected: PASS.
- [ ] **Step 3: Commit** (`Rename the header gear label to Manage Departments`).

---

## Task 9: Final verification

- [x] **Step 1: Fit acceptance.** `npm run build && npm run test:frontend:ui -- department_editor_clarity.spec.js`: pane scroll height at 1440×900 and 1280×720 is at most `BASELINE_PANE_SCROLL_HEIGHT`, no horizontal scroll with the 120-character value, all eight sections present with purpose sentences. Capture before and after screenshots into `tmp/department-editor-clarity/` and describe the visible difference; compare with the approved mockup.
- [x] **Step 2: First-run and guard checks:** `shared_department_groups.spec.js` first-run tests and `onboarding_tour.spec.js` pass; run `tests.test_codebase_structure_budgets` through the main checkout's `.venv` Python and re-sync `scripts/extraction_lint/owner_budgets.json` ceilings and `sourceDigest` for any registered file that grew or whose hook source changed (never edit unrelated lines).
- [x] **Step 3: Full delivery verification** (run at the publication head; result in the pull request description): `PATH=/opt/homebrew/opt/node@20/bin:$PATH make verify`; Scenario-specific backend, unit and Chromium tests may be excluded because nothing here touches Scenario or a contract it consumes, recorded with the results.
- [x] **Step 4: Switch this plan to done** before any push: rename to `DONE-department-editor-layout-copy-clarity.md`, set the top status, fill Outcome and Current Accuracy, update `docs/plans/README.md` and the design's links in the same commit.

## Outcome

Implemented with changes. The implementation is now the source of truth. Pane scroll height is 1063 px at 1440x900 and 1280x720 against the pinned 1099 px baseline. A code review after the fix wave added: Team chips use `is-wrapping`; an empty Team catalog keeps the search visible but disabled beside its notice; disabled favorite hearts show `Saving your favorite…` during a preference save; the Ad Hoc and Excluded epic searches send the configuration scope (`configurationId`, `configurationRevision`, `quarter`) a promoted workspace requires (`searchEpics` in `jiraCatalogApi.js`, `epicSearchScope` in `useTeamGroupSettings.js`). Execution log and rulings:

- Task 0 gate: operator approved the mockup on 2026-12-03 with the Delete Department sentence kept at its full design wording (archiving clause included). Pinned baseline `BASELINE_PANE_SCROLL_HEIGHT` is 1099 px at both 1440x900 and 1280x720 (the modal is 980 px wide at both). Approved copy is the mockup's one-line purpose sentences for Components and DELIVERY Allocation (shortened from the design wording); every purpose sentence stays on one line.
- Wording (Task 1 and follow-ups): the duplicate fallback name is `<source name> Copy` (`Department Copy` when the source has no name; `useTeamGroupSettings.js`), not the `Department copy` the table above says. The remaining Boards-tab, first-run chooser and left-pane Department labels strings were renamed in `3f873953` and `456139ac`.
- Task 8 renamed the header gear title and aria-label to `Manage Departments`. Strings that kept the old wording on purpose: Admin `PerformanceSettings.jsx` filter label `Group`; the thrown `Groups config error {status}` message in `useTeamGroupSettings.js`; the Teams search placeholder `Search teams to add...` (lowercase `teams`).
- Styles: the visibility-row override is scoped to `fieldset.group-editor .group-visible-control` (the shared 44px minimum stays for every other consumer); the wrapping chip modifier `is-wrapping` and the editor-scoped divider are registered in `docs/design-system.md`.
- Allocation: the section sits after Components. `AllocationTypeSelector` takes only `bundleLoading`; `TeamGroupsSettings` decides visibility at the render site with `showAllocationSection = promoted === true || allocationTypes.length > 0`, and `dashboard.jsx` passes `workBootstrap.promoted || workConfig.promoted` and a `bundleLoading` derived from `workConfig.active`, a missing baseline and an idle or loading state.
- `GroupEpicSelector` gained `helper`, `placeholder` and `noResultsText` props (`noResultsText` is the no-result sentence with the configured parent noun); Components renders inline on the same shared classes rather than through `GroupEpicSelector`. The `emptyText` prop that Task 4 first added had no production caller and was dropped in the final-review wave.
- Deferred follow-ups (recorded in `docs/TODO.md`): the heart-reason (`Add Teams, Components or Allocation values first`), the first-run validation message and the visibility-preferences favorite message still mention Allocation in workspaces where that section never appears; the Teams search placeholder `Search teams to add...` and the README feature bullets `Team groups` keep the old wording.
- Tab strip: the Department labels reason `Save a Department first` is a sibling `group-modal-meta` span of the tablist, referenced by `aria-describedby`, with no `title`.
- Task 7 documentation: `AGENTS.md` section 11 learnings rewritten (multi-value pickers keep an always-visible search; the Department name learning dropped its drawer/mobile clause), README, eng-workflows, onboarding, personal-group-star and architecture sub-tab names, design-system rows, ontology entry, analytics no-event row, and the design doc records that 1a is implemented and 1b remains.

## Current Accuracy

Partially accurate: the goal, section order, copy and verification still apply; the Teams empty-catalog behavior (disabled search beside the notice, not a replaced input), the Team chip modifier and the epic-search scope differ from the task text above. Piece 1b (key summaries), piece 2 (Ad Hoc), piece 3 (Excluded appearance) and piece 4 (Excluded move) are separate later plans.
