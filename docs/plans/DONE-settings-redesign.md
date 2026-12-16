# Settings redesign implementation plan

> **Status:** Done. Executed on `feature/settings-redesign-review` in [PR #387](https://github.com/Juce-me/jira-execution-planner/pull/387). The operator accepted the Settings changes and the full verification suite passed. The complete fixture matrix, representative-user timing, zoom, assistive technology and combined multi-user walkthrough remain unverified. See [follow-ups](../TODO.md).

[Production differences](#differences-to-settle-before-coding) · [Interaction and help](#shared-interaction-contract) · [Save and recovery](#save-and-recovery-test-matrix) · [Implementation sequence](#implementation-sequence) · [Test map](#verification-and-release-criteria) · [Acceptance journeys](#acceptance-journeys)

## Outcome and authority

A returning editor can identify the current scope, find the relevant control, understand its effect and save without reading a page of instructions. A first-time editor can finish setup without knowing Jira field IDs. Use one compact desktop dialog with outlined buttons for Admin, Departments, Connections and EPM as permitted, one optional contextual help row and the existing save workflow.

Reviewed against repository revision `e729ee76` on 2026-12-16. The [interactive prototype](../../assets/mockups/departments-prototype.html) is the visual and interaction reference. Use A · Rows for Departments, including the single Board. See the [earlier UX brief](../agents/features/2026-12-16-executed-settings-ux.md) for measurements and first sketches. This plan supersedes the sketches for implementation. Keep the prototype available for comparison outside the served application.

**Acceptance rule.** Every existing action, entry point, permission, recovery path, keyboard interaction and downstream effect must still work. Use the existing React owners and replace the presentation incrementally. Production contracts govern data, permissions, availability, validation and timing. When a capability is absent from the demo, give it a home in the redesign and a regression check. Resolve newly discovered product conflicts before changing behavior.

### Differences to settle before coding

| Demo shortcut | Production requirement |
| --- | --- |
| All tabs visible, EPM labeled shared and initially on | Derive tabs from grants. EPM scope, prefix, issue grouping and project overrides belong to the user's private default view. Use “Only you”. Its visibility preference defaults off and has a separate writer. |
| One local object saves everything | Preserve the existing sequence, separate revisions, immediate personal actions, partial success and retry. Show which parts are shared, private, committed or still pending. |
| Duplicate clears Teams and aliases. The sample catalog implies global exclusivity. | Duplicate the actual draft through the existing handler. Keep real membership checks, refresh, import/export, repair and first-run paths. |
| Two fixed Admin configurations, simplified types and mandatory fields | Support every live editor mode. Distinguish invalid edits from an incomplete but saveable configuration. Preserve compatibility states and all current data sources. |
| All Board data comes from a demo DELIVERY source | Use the saved configuration identity and scope for that Department. Keep the existing status catalog, defaults, preview, validation and retention metadata. |
| Fake access, projects, simulated refresh, sample averages and five weeks | Remove demo controls and layout variants from production. Use supported user actions, real display-safe data and server aggregates. Never infer a missing statistic. |
| Projects unavailable until setup is complete | Keep Projects prerequisites local. An incomplete EPM scope must not introduce a new application-wide Save block. |

## Delivery boundaries

- In scope are the [Settings components](../../frontend/src/settings/), [EPM settings](../../frontend/src/epm/EpmSettings.jsx) and [tab adapter](../../frontend/src/epm/EpmSettingsTab.jsx), existing [Settings CSS](../../frontend/src/styles/settings/), directly affected onboarding targets, tests, fixtures and documentation. Add small presentation helpers, help descriptors and a pure performance text formatter here as needed. Limit dashboard edits to verified wiring. Keep lazy loading and existing chunk boundaries.
- Keep existing endpoints, payload shapes, persistence, revision handling, grants, OAuth and cache ownership. No API additions, database changes, backend migrations, live Jira/Home writes, new dependency, new telemetry transport or new global store. Keep prototype HTML, simulated permissions, dummy data and its switcher outside the runtime bundle. No production access is necessary.
- Reuse the [design system](../design-system.md), including the registered tab, picker, chip, status, focus, chart and hover patterns. Match the prototype's hierarchy and spacing using approved tokens. Reconcile obsolete map entries before changing them. Follow [the project map](../ontology.md), [configuration ownership](../../backend/security/CONFIGURATION_OWNERSHIP.md) and [EPM picker postmortem](../postmortem/MRT011-epm-settings-overgeneralized-selection-ux.md). Use the prototype skill for comparison and the product-design audit for visual acceptance.
- Tests and captured evidence are part of each increment. A task may touch its named owner, narrowly related styles, consumers and tests. Do not fork the settings logic or rewrite the prototype as a second application. Work in a dedicated feature branch based on a freshly checked base. Keep changes reversible by increment.

## Shared interaction contract

### Shell, navigation and help

1. Keep the dialog title, current section, scope, visible dirty state and secondary onboarding replay. Remove the generic mission statement. Keep the close affordance, backdrop, focus restoration, layered Escape handling and existing keyboard Save shortcut. The footer stays visible and reports validation, save outcomes and recovery actions. Use the actual section gates and original tab IDs even when the displayed text changes.
2. One Field help disclosure per dialog. Start collapsed, retain its state while navigating or switching Department, and reset on reopening. Do not persist it in preferences or count it as a draft change. Reserve two lines above the footer when expanded. Longer hints scroll within the row. Only deliberate disclosure changes the row's footprint. At normal zoom all supplied hints must fit at the target laptop width. Allow wrapping at zoom without clipping or covering fields.
3. Associate a short, effect-oriented description with each non-obvious control or group. Use stable semantic keys and the active field, hierarchy level or scope for copy. Resolve the closest target on pointer entry or focus, including picker menus rendered in another layer. Keyboard focus wins until deliberate pointer movement. Ignore motion within one target. Retain the last useful explanation on exit, reset on tab/scope change, clear stale hints when a target disappears and never steal focus. Avoid re-rendering the entire form on pointer travel.
4. Use a button with `aria-expanded` and `aria-controls`. Keep descriptions linked to their controls with `aria-describedby` while collapsed, preserving existing validation associations. Keep instructions available for disabled controls via the visible label or adjacent reason. Announce errors and action results once. Avoid a live announcement for every hover. Preserve accessible names, visible focus, logical tab order, arrow navigation, Home/End where supported, Enter selection, Escape closing the nearest layer first and focus return.
5. Keep requirements, current values, saved versus draft scope, consequences, permissions, irreversible actions, blocked reasons and recovery beside the affected control. Hide optional examples and explanations only. Delete restatements such as “Duplicate creates a copy”. Each warning names an action or links to the owner that can fix it. Never rely on colour, title text or a mouse alone.

| Visible at a glance | Optional field help |
| --- | --- |
| Teams · 4 of 12 | Search by Jira team name. Refresh if a team is missing. |
| Excluded capacity · Outside total | Select work to leave out of team capacity, such as quarterly planning. |
| Ad Hoc · Inside total | Track urgent work separately while keeping it in capacity. |
| Allocation · Product / Tech | Choose a category beside a value. Select its category to change it. |
| Team · Edit in Legacy | Both configurations use the Team field selected in Legacy. |
| Copy latest results | Copy timings for the five newest matching loads. |
| EPM view · Only you | Turning off the view keeps your saved goals and project labels. |
| Jira label · Map label | Choose one exact label. Unmapped Home projects show metadata only. |

### Ownership, permissions and persistence

| Area | Authority to retain | Negative proof |
| --- | --- | --- |
| Admin and project inputs | Explicit `userCanEditSettings === true`. Access also requires management availability and tool admin. Performance uses its own capability. Re-evaluate on refresh and after changes to grants. | Loading, missing, false and malformed grants never enable editing or restricted requests. Never fetch the directory or diagnostics through a hidden tab or a deep link. |
| Department definition, Teams, aliases, Components, capacity, Allocation and Board | Collaborative workspace group payload through `/api/groups-config` with `configRevision`. Authenticated non-admin collaborators retain access. | Editing one Department preserves all sibling drafts, stored IDs, labels, Board and unrelated fields. No workspace Admin write from the group editor. |
| Favorite, visibility, active selection and onboarding | Existing signed-in user preferences and current immediate/deferred handlers. Distinguish the personal favorite from any shared default. | No cross-user effect or change to shared group defaults. Do not imply Cancel undoes an already completed preference write. |
| Connections | Personal visibility and saved access check through `/api/epm/preferences`. Keep the existing condition for rendering the preference. | Toggling a checkbox grants no access. Turning off preserves saved EPM settings. Save and the shortcut on Connections remain gated on a dirty preference. |
| EPM | Independent `userCanEditEpmConfig` grant and `/api/epm/config`. Preserve the owner's unrelated private fields, existing EPM tab and Sprint. | Two users in the same workspace can save different goals and labels. No shared configuration write or other user's cache invalidation. EPM remains available to eligible non-admins. |
| Performance | Existing authorized read via `fetchAdminPerformance` and `/api/admin/performance`. Copy is an explicit, browser-local action. | No network request for hover, legend interaction, table expansion or copy. No raw payload, personal identifiers, credential material or analytics in copied text. |

Keep existing requested-with, token-bound CSRF, workspace/site and user-context protections on writes. Keep the existing user OAuth read boundary for Jira and Home. Preserve global authentication recovery. This work makes no Home route readiness claim and requires no OAuth probe or service credential.

### Save and recovery test matrix

Keep [useSharedConfigSave](../../frontend/src/settings/useSharedConfigSave.js), [modal state](../../frontend/src/settings/useSettingsModalState.js) and [permissions](../../frontend/src/settings/useSettingsPermissions.js) as authorities. One footer can initiate several independent writes. It cannot promise an atomic save.

| Exercise | Required result |
| --- | --- |
| Enter from normal gear, Board setup, EPM gear, onboarding, unconfigured workspace or a repair action | Correct authorized section, selected entity and focus. Preserve explicit targets, remembered inner tabs, initial load gates and return path. Non-editors get current recovery guidance. |
| Edit several sections, switch scope, navigate back, Cancel or close | No draft loss on navigation. Retain dirty section count and actual close/confirm choices. Keep editing restores focus. Discard resets only pending changes. Clean close writes nothing. |
| Submit by button and shortcut together | One in-flight operation. Validate the existing gates, route to the first failing section and focus the exact field. No duplicate calls or clean-section writes. |
| Save mixed changes | Follow current Admin section or bundle order with chained revisions, groups and applicable personal changes, private EPM config, view preference and first-run completion. Assert ordered requests and accepted baselines against the existing handler. Preserve edits typed after submission. |
| Fail a later write or return an old read after Save | Name committed and pending sections. Retry pending work only. Keep drafts on failure. Preserve Board/config read fences and generation checks through authoritative reload. No stale catalog or late success overwrites newer data. |
| Concurrent group and workspace edits | Exercise separate 409 paths. Groups retain Keep mine / Discard mine. Workspace retains Keep mine / Use latest. Preserve unrelated edits on rebase and reload, repeat-conflict recovery and existing remote-change handling. No silent overwrite. |
| Lose authentication, permission or connectivity during search or Save | Stop unauthorized work, preserve recoverable drafts, suppress stale results and duplicate notices, disable unsafe retry and keyboard submit until current authority returns. Restore correct scope after recovery. |
| Complete first run or replay | Preserve required selection, create/duplicate/repair, guided steps, Save and continue, server snapshot verification and preference-only retry after a committed save. Preserve tour deferral for shared links and replay reset failures. |

## Outcome

Implemented on 2026-12-16 on `feature/settings-redesign-review` against `2a5c81e9`. The final review added outlined section buttons, compact Department actions, two reserved lines of contextual help above the footer and per-load performance diagnostics. The source of truth is the running dashboard. The independent reviews checked keyboard behavior, draft and permission handling, weekly diagnostics, Board availability and the two desktop sizes. Findings included a hidden Add column action, stale Access responses, an uncommitted limit on keyboard Save, invalid mixed-filter combinations, misleading aggregate zeroes and validation focus lost on tab changes.

| Entry and control | Destination, scope and write timing | Reader and regression coverage |
| --- | --- | --- |
| Gear, first run, repair links and replay | Authorized Settings tab, remembered leaf and existing onboarding preferences. Help stays local to the open dialog. | Modal state, guide and dashboard. `onboarding_tour`, `shared_department_groups`, `settings_unified_save` |
| Department selection, name, Teams, capacity, Components, Allocation, aliases and More | Shared group draft. Save writes groups with revision checks. Import and Duplicate affect the selected draft or its new copy. Export reads the saved group. Personal favorites and selector visibility retain separate handlers. | ENG selectors, capacity, Statistics and readiness. `department_editor_clarity`, `shared_department_groups`, `work_structure_capacity_allocation` |
| Board columns, limits, statuses, colours, star and retention | One Board in the selected shared group. Save with the group. Status catalogue uses saved Jira source. | ENG Board and status colour readers. `group_board_composer`, `eng_group_board_settings_tab`, `eng_group_board_view`, `status_column_colours` |
| Project config, flat source, mappings, capacity and weights | Admin workspace draft or quarterly bundle. Test reads saved configuration. Save uses existing section order and revision recovery. | Planning, Board and reporting. `work_structure_settings`, `settings_unified_save` |
| Access and Performance | Separate grants. Authorized directory edits persist through Save. Filtered diagnostics are read-only and copy is browser-local. | Permission refresh and load report. `settings_admin_access`, `load_performance` |
| Connections and EPM | Personal visibility and private default-view configuration save independently. Hiding a Home row lasts until refresh. Deleting a custom row changes the draft. | EPM navigation, Home scope and rollups. `epm-view-gating`, `epm_oauth_public_reads`, `epm_settings_visual_states`, isolated EPM configuration and cache tests |

## Current Accuracy

- The final `make verify` run passed in 2,450.977 seconds. Build passed in 1.232 seconds, backend in 1,099.160 seconds (4,130 passed, one skipped), frontend unit tests in 19.671 seconds (4,371 passed) and Chromium in 1,330.754 seconds (2,749 passed, 32 skipped). The local report is `tmp/verification/run-qvygatn4/result.json`.
- [Department actions](../../assets/screenshots/settings-department-actions.png) and [Performance](../../assets/screenshots/settings-load-performance.png) show the final layout using synthetic data. The screenshots supersede the prototype for button styling, help placement and the available More actions.

- The original gate in `useSettingsModalState` checks draft count. Team labels remain available before the first Save so that teams and aliases can be configured together.
- The prototype's controls use the registered application styles, actual capability gates and real data. The Admin editor keeps saved-source Sprint refresh in Scope. Jira status assignment remains in the Department Board. No sample access states or test identities ship.
- Validation now separates plain save errors from interactive actions. Selecting an issue opens its owning tab. A dirty Connections preference exposes mixed-draft blockers and conflict recovery. A clean preference retains Close and the existing shortcut guard.
- Additional baseline and comparison evidence is local and ignored by Git. Look under `tmp/settings/before`, `tmp/settings/review`, `tmp/department-editor-clarity`, `tmp/work-config-production`, `tmp/load-performance` and `tmp/h4c/epm-settings-qa`. Chromium fixtures use synthetic data. The isolated backend selection below passed 309 tests.
- Final focused runs passed `npm run build`, 4,314 frontend tests, the 21 structure and documentation checks and owner inventory validation. One Chromium run passed 103 cases, including the opt-in DOM capture of every tab and an edited Department. The Department, Board and unified save run passed 171 cases with only that same opt-in capture skipped. The runs overlap. Earlier review failures were corrected and rechecked in focused runs.
- The two remaining checklist items concern the full fixture matrix and the combined manual walkthrough. The reference screenshots use different list sizes in some states. Automated isolation evidence includes `test_runtime_routes_isolate_real_private_defaults_by_user_and_workspace`, `test_users_and_workspaces_are_isolated` and the Home cache partition tests.
- Checkmarks below record implementation. Manual acceptance remains open for representative-user timing, zoom, assistive technology and the combined multi-user walkthrough. Do not infer completion of those checks from component or isolated route tests.

## Implementation sequence

Each numbered item is a focused change with a check. Finish the baseline before layout edits. Establish the common shell before moving sections. Keep the application runnable at every checkpoint. Paths below are relative to `frontend/src/settings/` unless qualified. The test map below is part of every step.

| Sequence | Ready to proceed when |
| --- | --- |
| [1. Baseline](#1-capture-the-baseline-and-protect-existing-behavior) → [2. Shell](#2-dialog-and-contextual-help) | Current actions have coverage and the common dialog passes with the original section bodies. |
| [3. Departments](#3-departments-and-first-run) → [4. Board](#4-one-board-per-department) | Layout A and the onboarding, preference, import and Board round trips pass. |
| [5. Admin](#5-admin-configuration) → [6. Performance](#6-performance-reporting-and-copy) | All configuration modes, restricted roles, graph interactions and copied results pass. |
| [7. Connections and EPM](#7-connections-and-epm) → [8. Closeout](#8-closeout-and-release) | Personal isolation, combined saves, visual checks and the cross-tab journeys pass. |

### 1. Capture the baseline and protect existing behavior

- [x] **1.1 Inventory.** Trace rendered actions from `SettingsModalContainer.jsx` into their handlers and tests, including hidden menus, mode switches, first run and disabled states. Record the current control, permission, draft owner, write timing, downstream reader, destination and test in this plan or the associated test fixtures. Every source action must have a destination. Record new discoveries before moving anything.
- [ ] **1.2 Fixtures.** Capture current UI, prototype A and production after each slice using the same synthetic data at 1280×720 and 1440×900. Include ordinary user, restricted editor, tool admin, incomplete workspace, populated and empty Departments. Record scroll, clicks, initial and per-tab request counts, field bounds and Save payloads. Keep screenshots sanitized. Pin current style inputs and violation identities before editing.
- [x] **1.3 Guards.** Run the focused baseline tests below. Add failing interaction checks for new behavior before implementing it. Register changed mutation controls, call sites, writers and allowed entity keys in the existing design-system registry before wiring. Test actual allowed and denied bindings. Keep the existing write boundaries. Reconcile structure budgets and source guards without enlarging baselines or dropping inputs.

### 2. Dialog and contextual help

- [x] **2.1 Navigation.** Update `SettingsModal.jsx`, `SettingsModalContainer.jsx` and `useSettingsModalState.js` only where necessary. Render compact authorized tabs, secondary onboarding, stable section keys, focus order and the existing save footer. Test all entry points, dirty switching and shortcut guards.
- [x] **2.2 Help.** Add a small dialog-owned help component and keyed descriptions. Keep ephemeral help state separate from data hooks. Bind labels, controls, chips, menus, chart points and keyboard alternatives. Test collapsed, expanded, pointer-to-keyboard transition, target removal and reopened states. Assert stable geometry while hints change.
- [x] **2.3 Feedback.** Reuse the validation banner and conflict actions. Add actionable focus routing for off-screen or inactive errors. Check focus after validation, popover dismissal, removal, partial save and conflict recovery. No field may be obscured by the footer or dropdown clipping.

### 3. Departments and first run

- [x] **3.1 Selection.** In `DepartmentsSettingsTab.jsx` and `TeamGroupsSettings.jsx`, use one searchable Department rail with team counts, favorite and personal visibility. Retain selection by ID across Setup, Team labels and Board. Keep rename inline. Add Department selects its editable default name. Preserve search by Team, hidden groups, edit locks and favorite failure feedback.
- [x] **3.2 Department tools.** Use compact single-line rows in More for Duplicate, Export JSON, Import JSON and Delete Department. Explain each on hover or focus in Field help. Confirm the Sprint review consequence at deletion. Use `useTeamGroupSettings.js` handlers. Duplicate the full draft including Teams and aliases. Export the selected saved Department. Preserve import checks, target ID/name, omitted Allocation handling, file failures and replacement confirmation. Show deletion scope and actual save timing. Exercise protected, unsaved and last-Department states.
- [x] **3.3 Setup.** Keep visible rows in A order. Teams, Excluded, Ad Hoc, applicable DELIVERY Allocation, Components. Put current chips in the middle and direct search at right. Keep remove, wrapping and keyboard behavior. Preserve Refresh teams, source identity, Sprint validity, membership checks and freshness. A failed catalog must not block unrelated edits. Require 1–12 Teams on edited/new and active Departments under existing rules. Test 12, 13, long names and an untouched stored teamless Department.
- [x] **3.4 Capacity.** Keep `GroupEpicSelector.jsx` and `useCapacityIssueDetails.js` for issue keys, summaries, links, type cues, batched detail reads, stale/unavailable states and cross-era keys. Keep key/summary search and case-insensitive overlap prevention. Verify Planning, Board and Statistics read the same saved inclusions and exclusions without mutating Jira.
- [x] **3.5 Allocation and Components.** Keep `AllocationTypeSelector.jsx` promotion or existing-value visibility. Respect saved field mapping, incomplete options, typed exact values, cancellation, 200 entries and 255-character limits. Provide direct Product/Tech assignment and category change for one existing value without remove/re-add. Preserve exact identity and unknown values. Keep Components' actual legacy scope. Verify old and promoted saves, unclassified values and downstream counts.
- [x] **3.6 Team labels.** Keep the nonempty Department draft prerequisite, per-Team keyboard search, up to three ordered case-insensitively distinct aliases, any-match behavior, scalar import normalization and existing clearing behavior. Test state after removal, reorder, team change and reload. Keep focus on the affected Team.
- [x] **3.7 Guided flows.** Rebind `FirstRunConfigurationContainer.jsx`, `FirstRunGroupConfigurationGuide.jsx` and tour targets to the real moved controls. Preserve selection search, mandatory repair, refresh exceptions and focus through Save and continue. Exercise replay, skip, interrupted onboarding and shared-link resumption.

### 4. One Board per Department

- [x] **4.1 Composer.** Reuse `GroupBoardsTab.jsx`, `GroupBoardSettings.jsx` and `groupBoardModel.js`. Display Board while retaining internal `boards`. Show the saved Jira source and appropriate correction path. Keep saved scope identity, catalog loading, missing source, denied, empty, stale and retry states. Do not query using unsaved Admin choices.
- [x] **4.2 Column controls.** Expose all seven colours through a visible swatch and keyboard picker. Retain status colour inheritance, one optional starred column, inline naming, min/max and actual breach readouts. Preserve 12-column limit, unique names, bounds, ordered IDs, retention metadata, terminal rules and reset confirmation. A malformed limit blocks saving. A workload outside valid limits warns only.
- [x] **4.3 Ordering and status mapping.** Separate drag grips for columns and statuses. Preserve insertion before the terminal column, midpoint placement, horizontal scrolling, edge auto-scroll, Alt+arrows, announcements and focus retention. Keep the final position fixed. Moving a status changes its sole owner. Provide picker alternatives, unassigned-first search, stale entries and return to Unmapped. Show the real preview and first-column fallback. Test reset, delete, an empty nonterminal column, save, reload and isolation across two Departments.


### 5. Admin configuration

- [x] **5.1 Routing.** Keep `AdminSettingsContainer.jsx`, `AdminSettingsTabs.jsx` and `settingsTabIds.js` as the entry point. Group the current destinations in the prototype rail. Flat mode keeps Scope projects, Jira source and Field mapping. Enabled mode opens Project config with its own Scope, Source and Field mapping. Preserve virtual first promotion and promoted-but-disabled read-only recovery. Do not mount both editors or let a stale grant start a privileged request.
- [x] **5.2 Scope.** Keep `WorkConfigurationsEditor.jsx` and `workConfigurationModel.js` as the full-bundle editor. Show the dismissible live-history notice only for substantive edits to the selected configuration. Retain per-entry names and dirty flags, nested tab and search state, Jira IDs preference and fixed alignment. Require unique names and contiguous open-ended Sprint ranges. Disambiguate repeated values by source, store the canonical quarter and preserve valid typed selection. Keep the saved-source refresh path. Support multiple Legacy Product/Tech projects and exactly one DELIVERY project, including Enter and clear/replace flows.
- [x] **5.3 Source.** Keep `workConfigurationFormProps.js`, `JiraFieldSettings.jsx` and `useWorkConfigurationSettings.js`. Preserve named board resolution, inherited versus explicit source, Sprint field override, missing/stale results, bounded catalog retries and testing of saved values only. New board choices cannot supply authority to a Department until saved. Retain Sprint/Team reload and configuration-cache invalidation behavior after a successful change.
- [x] **5.4 Field mapping.** Use `MappingPickerRow.jsx` and the existing search, selected chip, remove and keyboard behaviors. Support Legacy Story → Epic → Initiative and DELIVERY Epic → Initiative → Objective → Strategy. Keep same-name and level disambiguation, unsupported levels, gating on saved project, captured filter retirement confirmation, compatibility and names-only save/discard behavior. Preserve full-field-catalog searches and unresolved saved mappings. Show issue hierarchy beside fields with a compact preview.
- [x] **5.5 Field semantics.** Preserve Story Points, Team, Parent Name, Delivery Owner, Project Track, DELIVERY Allocation and Sprint in Source. Team remains shared through Legacy. Sprint and Story Points can inherit, override, deliberately clear and explicitly return to shared. For flat structural changes retain project, Sprint, Parent Name, Story Points and Team requirements. For the quarterly editor retain missing-tab indicators and incomplete saves, separate from blocking range/name errors. Display each error once plus the footer count. Verify preview, save, reopen, conflict and the affected dashboard query.
- [x] **5.6 Capacity and weights.** Label the existing capacity destination “Capacity source”. Preserve paired project/field selection or clearing, type filters and test actions in `useCapacityMappingSettings.js`. Link department-specific exclusions to the current editor without losing drafts. Keep all priorities, decimals, nonnegative validation, source and live sum in `usePriorityWeightsSettings.js`. Do not add a sum-to-one constraint. If offering Reset weights, restore existing app defaults to the draft only.
- [x] **5.7 Access.** Preserve `AdminAccessSettings.jsx` membership by account ID, eligible signed-in accounts, inactive locks, loading, failure, refresh and grant loss. Show the real impact before Save and retain server refusal paths. A disabled or unauthorized session cannot read the directory, submit changes or retain stale admin controls.

### 6. Performance reporting and copy

- [x] **6.1 Filter and response identity.** Keep `PerformanceSettings.jsx` and [the existing performance service](../../backend/services/load_performance.py). Use the 30-day server query, current default and All surfaces, Department or EPM Project, scope, Sprint, cache, revision and configuration cohort. Retain option labels, active secondary-filter disclosure, clearing incompatible selections, explicit Refresh, cancellation and global 401 behavior. Distinguish pending, stale, paused, empty, failed and truncated results. A slower response for older filters must never replace a newer snapshot.
- [x] **6.2 Readability.** Put filters and Copy latest results above the latest period, sample count, available timing summaries and thresholds. Show seconds and week dates, visible legends, distinct marks as well as colours, large enough axis labels and an exact data alternative. Fit the default pair of charts, legends and summary in the laptop fixture with Field help open. When a split or zoom needs more space, stack in the scrolling pane. Keep all controls accessible. Highlight a point by pointer or focus, restore the selected period on exit and retain explicit week selection, legend isolation and stable tooltips.
- [x] **6.3 Preserve evidence.** Adapt `PerformanceBoardWeeks.jsx`, `PerformanceCatchUpWeeks.jsx` and `PerformanceEpmWeeks.jsx`. Keep sortable week/load tables, time-order revision boundaries, EPM project ranking, expanded lanes, stage times, counts, cache, completeness, errors and retry evidence. Preserve exclusions, partial periods, contextual/mixed warnings, preliminary small samples, history cap, filter-option and 200-row sample truncation. Distinguish the 2 s target and 4 s p95 threshold. Never declare success from unverified or insufficient data.
- [x] **6.4 Copy.** Build a pure formatter over the same successfully resolved data and normalized filter snapshot as the view. Follow [the existing clipboard fallback](../../frontend/src/shareView/ShareViewButton.jsx). On explicit activation capture the current snapshot before awaiting the clipboard. Announce success only after confirmed completion. On denial or unavailable clipboard expose selected read-only text, keyboard copy, close and focus return. Never replace clipboard contents automatically, issue another query or persist copy text. Clear stale feedback on selection change.

| Result set | Graphs and exact data |
| --- | --- |
| Board | Preserve separate scopes and weekly four-phase median stacks with p95. Show total median and p95 from the server. No weekly mean is supplied. Do not sum medians into a total percentile or infer a weekly average from recent loads. |
| Catch Up | Separate List loaded and Fully loaded, each with its own eligible count, average, median and p95. Preserve missing first-content data. |
| EPM | Separate Projects listed and Rollup loaded. Preserve the selected project's own lane timing, independent counts and missing-data states. Do not substitute full-page timing for a project. |
| Other or aggregate views | Keep existing daily trend, summary, methodology and evidence. Use the latest eligible daily period or explicitly labeled overall summary when no weekly series exists. Preserve missing values as unavailable. |

**Copy acceptance.** Copy up to five newest matching observations in descending UTC order with outcome, duration, available stage timings, cache and completeness evidence. Include only active filters. Keep targets and measurement notes in the UI and show weekly statistics on the charts. Fall back to the latest available summary only for reports without timestamped observations. Use latest matching results independently of hover, selected historical week, expanded rows or table sorting. Keep sample outcome and duration distinct from aggregate eligibility. Use an explicit allowlist. Omit internal IDs, cohort digests, raw requests, private details and lane payloads. If a filter only has an opaque identifier, indicate that a specific filter is applied without copying the identifier. Disable while pending, failed, empty, paused, unauthorized or stale. Test zero, fewer than five, split scopes, missing metrics, a changed filter during copy, clipboard rejection and manual fallback. Compare the resulting text with the rendered data.

### 7. Connections and EPM

- [x] **7.1 Connections.** Keep `UserConnectionsSettings.jsx` and `useEpmViewPreference.js`. Lead with personal visibility and saved access status. Preserve Off, Checking, Available, Sign in again, No goals found, No access, Unavailable, save failure and recovery. Use the existing auth and retry paths. Link to EPM scope only where permitted. Do not ship the demo state picker, fake signed-in identity or a token form. Confirm the toggle alone cannot activate a capability or erase private mappings.
- [x] **7.2 Scope.** Keep `useEpmSettings.js`, `epmConfigDraft.js` and `frontend/src/epm/EpmSettings.jsx`. Show the detected site, applicable quarter hierarchy and edit permissions, main goal, sub-goals and label prefix. Preserve issue grouping outside workspace-controlled quarters. Use compact selected values with search on change. Clear children only when the root changes or is cleared. Keep unique keys, nested scope, keyboard removal, empty/error states and stale-response guards. No project fetch on opening Scope or help.
- [x] **7.3 Projects.** Preserve `frontend/src/epm/epmProjectUtils.mjs`, existing readiness rules, explicit focus links to missing prerequisites, lazy load, refresh timestamp, cached/stale evidence, retry and no-result states. Keep Current, Archived and All, sorting by name/status/label, Home links, status pills, display overrides and unresolved saved rows. Keep original identifiers and scroll position across searches. Test long labels and an anchored menu next to the pinned footer.
- [x] **7.4 Mapping.** Resolve one exact matching Home tag or manual Jira label. Strip trailing mask stars for lookup. Keep explicit all-label mode. Never send a wildcard as a rollup label or infer a fallback. Preserve Home-only metadata, overrides, custom row creation/edit/removal, empty custom row cleanup and existing save validation. Hide Home rows only until refresh. Deleting a custom row changes the private draft. Verify no remote project mutation and private cache isolation after save, failure and Cancel.
- [ ] **7.5 Cross-tab proof.** As two users in one workspace and a user in another, change a personal preference and private scope alongside an allowed shared edit. Reopen, change Sprint and verify each viewer's saved view, visible Departments and Board. Exercise partial failure and permission revocation while requests are outstanding. Assert no user, project or label data leaks into another user's view.

### 8. Closeout and release

- [x] **8.1 Analytics.** Preserve [the existing taxonomy](../README_ANALYTICS.md) and `frontend/src/analytics/dashboardAnalytics.js::trackSettingsAction`. Keep `trigger=userevent`, `event_type=event`, `event_name=settings_action`, `feature_name=settings`, existing section tokens including `boards`, workflow and result enums, dirty state and count buckets. Preserve search and onboarding contracts and existing exclusions. A direct category change uses the same accounting as the existing draft edit and Save. No double-count on render, retry or tab restoration.
- [x] **8.2 Privacy.** Record no-event allowlist entries for Field help, hint changes, chart inspection and diagnostic copy/fallback. These are transient assistance or local diagnostics. Trigger, event type and event name are none, feature is settings, typed params none. No clipboard contents, raw search strings, IDs, issue data or access details. Keep GA4_ENABLED and the two existing dataLayer triggers. Review [the GA4 runbook](SUPPORT-ga4-user-configuration.md) if the taxonomy changes. Verify emitted and forbidden calls.
- [x] **8.3 Documentation and cutover.** Update affected feature docs, design-system map, ownership links, test fixtures and relevant ontology section dates only. Keep help examples in sync with actual behavior. Remove superseded markup and styles only after migrating consumers and guide targets. Keep the prototype as a reference. Capture before/after evidence and remaining limitations. A failed gate returns the affected slice for correction. Revert presentation changes in reverse dependency order if needed, retaining the existing storage and readers. Never roll back by overwriting user data.

## Verification and release criteria

### Preflight for implementation

Run from the feature checkout with pinned Node 20, installed project dependencies, Chromium and the isolated PostgreSQL runner available. Read the current instruction chain in each target directory. Confirm the prototype and its plan are present in the checkout. Check for intervening work before using the baseline.

```sh
git status --short --branch
git log -1 --oneline
node --version
npm run build
node --test tests/test_design_system_ratchets.js tests/test_design_system_write_contract.js tests/test_design_system_hover_foundation.js
.venv/bin/python -m unittest tests.test_agents_md_learnings tests.test_codebase_structure_budgets
```

Record any baseline failure separately. Rebuild before browser checks. Run affected rows after each increment. Paths in the next table use `tests/test_<name>.js` and `tests/ui/<name>.spec.js`. Extend existing tests first. Where coverage is absent, add focused real-dialog Chromium cases for help, cross-tab ownership and copy. Do not remove coverage to accommodate new markup.

| Steps | Node checks | Chromium suites |
| --- | --- | --- |
| 1–2 and save | settings_modal_container, use_settings_modal_state, use_settings_permissions, settings_section_key_parity, settings_config_read_state, use_shared_config_save, groups_config_conflict, workspace_config_conflict | settings_unified_save, settings_admin_access, global_auth_lock, unconfigured_workspace_gate |
| 3 | use_team_group_settings, group_config_utils, team_groups_settings_copy, group_visibility_utils, group_epic_selector, first_run_group_configuration, use_first_run_configuration | department_editor_clarity, shared_department_groups, onboarding_tour, shareable_view_links, work_structure_capacity_allocation |
| 4 | group_board_model, group_config_utils | group_board_composer, eng_group_board_settings_tab, eng_group_board_view |
| 5 | work_structure_settings, jira_field_settings_default_markup, use_capacity_mapping_settings, use_priority_weights_settings | work_structure_settings, work_structure_scope_sprint_values, work_structure_sprint_admission_refresh, settings_admin_access, settings_unified_save |
| 6 | performance_settings, load_performance | load_performance |
| 7 | use_epm_settings, epm_project_utils, epm_settings_tab, epm_settings_source_guards, epm_view_source_guards | epm_settings_visual_states, epm-view-gating, epm-settings-gear, epm_initial_config_load, epm_multi_subgoal_visual, epm_oauth_public_reads |
| 8 | analytics_events, analytics_source_guards, onboarding_analytics, work_structure_analytics, design_system_ratchets, design_system_write_contract | design_system_hover_surfaces, settings_unified_save, onboarding_tour |

Example focused checks and integration coverage for the implementation follow. Use isolated synthetic data only.

```sh
node --test tests/test_use_settings_modal_state.js tests/test_use_shared_config_save.js
npm run test:frontend:ui -- settings_unified_save.spec.js department_editor_clarity.spec.js
npm run test:frontend:ui -- load_performance.spec.js epm_settings_visual_states.spec.js
.venv/bin/python tests/run_isolated_runtime_tests.py tests.test_shared_group_config_routes tests.test_shared_group_config_import tests.test_group_board
.venv/bin/python tests/run_isolated_runtime_tests.py tests.test_work_structure_routes tests.test_shared_admin_config_validation tests.test_shared_admin_config_recovery
.venv/bin/python tests/run_isolated_runtime_tests.py tests.test_load_performance tests.test_epm_config_api tests.test_epm_view_enabled_preference tests.test_epm_home_cache_isolation
```

### Acceptance journeys

Measure pointer activations through Save from the intended section, beginning with a selected Department, short results and satisfied permissions. Record typing, scrolling, wrong turns and recovery separately. Do not trade away validation to hit a budget.

| Journey | Evidence required |
| --- | --- |
| Add Department | At most four activations. Add, replace selected name by typing, focus Team search, choose result, Save. Reload and verify identity, membership and untouched siblings. |
| Add Team, exclude work, record Ad Hoc or assign Allocation | At most three each. Focus search, choose result or category, Save. Additional selections share one Save. Reclassify directly and verify one saved change. |
| Find and edit | With help closed, all applicable Setup searches visible on A's default sample. Repeat with help expanded. Check long chips and max-size lists can scroll without hiding remove controls. Confirm five-second recognition of target, Teams, exclusions and Save with representative users before claiming usability gains. |
| Configure Board | Drag a new column before the final one, set colour, move a status and change a limit. Repeat by keyboard. Save, reopen and inspect the actual ENG Board, preview, fallback and colour effects. |
| Admin setup | Complete the empty-workspace route, switch models and fix a range, map required fields, override and re-share a field, test saved state, save and reopen. Repeat without Admin rights. |
| Inspect and copy | Exercise Board, Catch Up, EPM and All. Apply secondary filters, inspect an older week and copy. Verify the newest matching snapshot, accessible table, keyboard travel, tooltip bounds and fallback. |
| Personal EPM | Toggle visibility, change main goal, add two sub-goals, map a label, hide and refresh a Home row, create and delete a custom row. Save and reopen as both users. |
| Failure and recovery | Inject stale responses, partial save, both conflict types, auth expiry and Save during a pending edit. Verify requests, committed state and pending changes after retry, Cancel and reload. |

Finish only when every inventory item has a passing test or documented manual evidence, every intentional visual change has settled screenshots at both sizes, help works by keyboard and pointer in every section, and network traces show no additional initial-load work or hover-triggered fetches. Check zoom, visible focus, contrast and screen-reader descriptions manually. Record unresolved gaps honestly.

The [repository delivery rules](../../AGENTS.md) govern verification reuse and publication.
