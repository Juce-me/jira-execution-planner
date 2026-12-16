# Settings people can scan

Status: executed
Type: feature

The [Settings redesign execution plan](../../plans/DONE-settings-redesign.md) now governs implementation, production ownership, validation and acceptance. Keep this brief for the design rationale and early measurements.

## Decision to test

Open a configured workspace directly on the selected Department. Within five seconds a returning editor should be able to point to the Department, its Teams, where to exclude work and how to save. Keep the existing first-run route for an unconfigured workspace. Preserve explicit entry points from Board and other views.

The supplied screenshot shows the title, a generic mission statement, a prominent onboarding action, two navigation rows, then personal visibility and Duplicate. The first screen spends its strongest emphasis on actions unrelated to adding Teams. Keep the searchable Department list, selection and shared Save. Give the first editable space to the work.

In the pre-redesign [Chromium fixture](../../../tests/ui/department_editor_clarity.spec.js) with eight selected Teams, the right pane measures 1,063 px tall. Only 445 px fit at 1280×720 and 546 px at 1440×900. At laptop size, Team search is visible and the pane ends just after Components. Allocation and both capacity selectors are below the fold. The visibility and Duplicate section alone uses 109 px, about a quarter of the visible pane. This fixture uses a reduced shell and inert save callbacks. It measures layout only.

## Approved Departments interaction and layout

[Layout A](../../../assets/mockups/departments-prototype.html) is the accepted Departments reference for implementation. Preserve it across the remaining Settings work. The layout switcher, synthetic data and simulation controls stay in the prototype.

- Use the searchable Department rail, inline name and compact Setup, Team labels and Board tabs. Retain the active tab when switching Departments and preserve pending edits by Department. Keep one shared footer with save state, recovery and Cancel.
- In Setup use five open rows in order. Teams, Excluded capacity, Ad Hoc capacity, DELIVERY Allocation when applicable, then Components. Keep selections and removal in the middle and search at the right. Show limits, inside/outside capacity and Product/Tech choices without opening help. Match A's direct category switch and compact Team labels rows.
- Keep one Board per Department. Give each column a visible colour swatch, a single keep-open star choice and optional limits. Keep separate drag handles for movable columns and status chips, keyboard alternatives, a fixed final position, unmapped fallback and a link to the saved Jira source for authorized editors.
- Before accepting implementation compare A and the real editor with identical fixtures at both desktop sizes below, with help off and on. Assert all applicable Setup searches are in view for the default A sample, preserve wrapping for longer lists and run the task budgets, keyboard checks and cross-Department isolation tests. Review any departure from A before shipping.

## Prototype decisions

Admin covers both Legacy and DELIVERY in Scope, Source and Field mapping, plus Capacity source, Priority weights, Access and Performance. Try a Sprint boundary change, shared field override, missing mapping recovery and saved configuration check with Field help open. The prototype uses synthetic data and a DELIVERY Department Board context. Live catalog and authorization behaviour still require implementation testing.

- Performance shows weekly results, units, legends and exact values. Keep both graphs and legends visible with help expanded on the laptop fixture. Copy latest results uses the five newest loads matching the filters, regardless of hover. Include UTC timestamps, outcomes, durations and available stage timings. Keep weekly metrics in the charts. Board weeks have median and p95 only. Disable copying when empty. Provide selectable text if clipboard access fails. Verify against the same filtered rows as the table. Use only display-safe results and exclude credentials, private identifiers and raw payloads.
- Connections separates the personal EPM preference from saved Home access. Turning off the view preserves the user's private EPM configuration. Show “Only you” for EPM scope and project-label mappings, correcting the demo's shared wording. Test access recovery, the saved state before and after Save and cross-tab Cancel.
- EPM separates Scope from Projects. Reject stale sub-goal selections after a main goal change. Show the selected scope and exact label per project. Check current, archived and all views, mask-filtered search, explicit all-label search, metadata-only rows, temporary Home hiding and custom project deletion. Keep missing prerequisites actionable. Never change Home from these controls.

## Original layout sketch

The approved A reference above governs Departments wherever this early sketch differs.

Illustrative values for a configured DELIVERY workspace. Brackets mean interactive controls. The right pane sections are already expanded.

```text
Settings                                     [Field help] [Onboarding] [Close]
Admin    Departments    Connections    EPM

[+ Add department]       Atlas  [Rename]     Shared department       [More ▾]
[Find department/team]   Setup    Team labels    Board
                         Teams   2/12
Atlas · 2 teams   ♥      [North ×] [South ×] [Find a team…]
Orbit · 4 teams          Excluded capacity · outside total   [Find initiative…]
                         Ad Hoc capacity · inside total     [Find initiative…]
                         DELIVERY Allocation                [Find value…]
                         Product  [Platform ×]    Tech  [Operations ×]
                         Components                         [Find component…]

                         Unsaved changes · 1 section       [Cancel] [Save]
```

Keep the current name directly editable. Rename above denotes the input affordance, without a separate editing mode. Keep the selected Department in view across Setup, Team labels and Board where eligible. Put the personal visibility control with the favorite in the list, labeled “Show in my menu”. When locked, explain “Remove favorite to hide”. Preserve each control's actual save timing. Move Duplicate, Export, Import and Delete into More. Separate destructive actions, retain confirmation and show scope and timing before committing. The tradeoff is one extra click for infrequent tools. Verify frequency in task testing.

Use existing typography, controls and spacing tokens. Reduce repeated uppercase headings, divider lines and empty-state prose. Keep labels above or beside inputs even when filled. Put search before long chip lists so adding stays within reach. Use paired capacity fields where width permits, stacking before labels or results clip. Never truncate the selected issue key or hide removal controls. No extra task dashboard, accordions or mandatory help clicks.

## One optional help line

- Delete the generic subtitle and sentences that merely restate a button. “Duplicate department” needs no definition.
- Field help toggles a fixed two-line area above the footer, collapsed by default. Keep the choice while the modal stays open. Only an explicit toggle changes layout. When expanded and idle, show the current section's useful constraint or example. Hovering a field or focusing it by keyboard replaces that text. Keep the last relevant hint on pointer exit until another target or section is selected. Keyboard navigation takes precedence over a stationary pointer.
- Examples include “Teams — Search by Jira team name” and “Allocation — Choose Product or Tech beside a result”. Use the current parent type in capacity examples. Never imply that a mapping changes Jira.
- Use a real button with expanded state and a controlled region. Associate explanations with the relevant inputs for assistive technology even when collapsed. Avoid announcing every pointer movement. Allow wrapping under zoom. Test keyboard-only use and pointer travel between controls.
- Keep requirements, current scope, consequences, blockers and recovery beside the affected control at all times. Show “Add at least one team”, the 12-team limit, missing permissions, source failures and validation only when relevant. Every blocker names a next step. A collapsed line must never prevent completing a task.

## Interaction budgets

Start at Settings → Departments → Setup with the target selected, prerequisites available and an ordinary short list. Count pointer activations through Save. Typing and scrolling are recorded separately. Add one for opening Settings and one for selecting a different visible Department when needed. These are proposed limits, not measured completion times.

| Task | Shortest proposed path | Target | Current friction to test |
| --- | --- | ---: | --- |
| Create a group (Department) | Add department → type over selected default name → click Team search → type → select result → Save | 4 | Name is in the list, Teams in another pane. Select and focus the new name automatically. |
| Add one Team | Click search → type → select → Save | 3 | Teams follows visibility and Duplicate. Keep focus ready for the next search, with one Save for the batch. |
| Exclude work | Click Excluded search → type key or summary → select → Save | 3 | Below Components, optional Allocation and Ad Hoc. Show the effect on capacity before selection. |
| Track urgent work | Click Ad Hoc search → type → select → Save | 3 | Easy to confuse with exclusion. Pair with Excluded and keep the distinction visible. |
| Assign an Allocation value | Click search → type → choose Product or Tech directly on the result → Save | 3 | Already a direct choice. Move it up and remove redundant empty descriptions. |
| Correct a category | Remove value → search → type → choose other category → Save | 4 | Test a direct reclassification only if the existing path causes mistakes. |

The existing Team, issue and Allocation pickers already support search and selection. Aim to eliminate hunting and scrolling without adding clicks. For a populated reference Department at 1280×720 and 1440×900, require Team search on entry and both capacity and Allocation targets visible or directly reachable in one activation. Try the open layout first. If lists push targets out of view, test compact in-page links with counts that focus the existing searches. Count that activation in results. Preserve every chip, including keys from another era.

## Review across Settings

| Area and UX risk | Change to test | Keep intact |
| --- | --- | --- |
| Global navigation and saving — location and scope can be lost | Compact title and secondary onboarding action. Keep active section, dirty count and Save in view. Link errors to the field, including across tabs. | Existing unified save, unsaved-close choices, retry and conflict recovery. Never imply a partial save succeeded. |
| Department labels — repeated selection and explanation | Retain Department context. Show Team name, selected labels and Add label together. Use “Any match · up to 3” once. | Saved Department prerequisite, per-Team mapping, chip removal and keyboard search. |
| Board — one per Department | Show the saved Jira source with a link to Admin for authorized editors. Map statuses by drag or picker, keep unmapped work in the first column and preview counts. Support ordering, colours, one starred column and optional epic limits. Show missing saved scope and how to resolve it at the point of failure. | Saved project/board scope, column order, color inheritance and validation. |
| Admin project configuration — too many setup decisions at once | Show current project, Jira source and missing required mappings first. Keep each configured field next to its change control. Group optional mappings separately. | Project config and legacy Scope projects, Jira source and Field mapping modes, locked fields and unavailable states. |
| Admin Capacity and Priority weights — ambiguous terminology | Label the former “Capacity source” and show project and numeric field together. Put priority and current weight on each row. | Shared scope and validation. Never suggest the source picker excludes work. |
| Access and Performance — action vs diagnostics | Keep access consequences beside role controls. Lead diagnostics with the selected period and result, with detail on demand. | Existing eligibility and admin gates. |
| Connections — personal vs shared changes | Show connection state, account scope and the relevant action together. Separate the personal EPM view preference from account actions. | Immediate actions retain their timing. Show Save for a changed preference as today. |
| EPM — small choices buried in metadata | Keep selected root goal and sub-goal compact and editable. Show each project with its exact label, missing mappings first when actionable. | Preserve selection patterns, tag mask vs exact label, read-only boundaries and permission gates. |
| First run and recovery — too much or too little guidance | Keep the guided route, required steps and Save and continue. Make replay secondary for returning users. | Guide anchors, teamless draft recovery, disabled reasons, permissions and safe exit. |

For DELIVERY, show Allocation only under the existing promotion or stored-value rule. If the source is missing, keep saved values visible and direct authorized admins to Project config → Field mapping. Tell other users what to request. Distinguish loading, empty results and incomplete Jira results. Allocation classifies existing values as Product or Tech. No new category schema is proposed.

## Delivery and evidence

1. Capture current screenshots, scroll distances, clicks, wrong turns and errors for the table above in synthetic configured, first-run and restricted sessions. Compare the same data at both viewport sizes. Test a five-second glance followed by unprompted tasks with five representative editors. Target four of five finding the right starting control without help, zero wrong-scope saves and no increase in median actions on the four requested tasks.
2. Prototype the shell and Setup first. Test with help collapsed and expanded, long chips, 12 Teams, no catalog, failed search, a favorite, unsaved edits and a conflicting save. Check settled layout, zoom, focus order, Escape, Tab, Enter, announcements and no horizontal overflow. Compare screenshots and task counts before applying the pattern elsewhere.
3. Apply the validated copy and hierarchy rules across the remaining rows. Review each area with its permitted role. Retain the current APIs, storage, permissions, analytics vocabulary and Jira write boundaries. No new network calls on opening Settings or hovering. Review the existing settings tracking and document any allowlist decision before implementation. Never collect field values or hover text.

Implementation scope is the relevant components and hooks under [settings](../../../frontend/src/settings/), [EPM settings](../../../frontend/src/epm/EpmSettings.jsx), [Settings styles](../../../frontend/src/styles/settings/), their focused tests, existing fixture and affected documentation. Before changing controls, inventory their bindings, pin mutation contracts, measure the existing style baseline and review [design system](../../design-system.md), [ontology](../../ontology.md) and [EPM picker postmortem](../../postmortem/MRT011-epm-settings-overgeneralized-selection-ux.md). Preserve established search, selected chip and removal behavior.

Build with Node 20 and run focused desktop Chromium checks for department_editor_clarity, shared_department_groups, settings_unified_save, eng_group_board_settings_tab, settings_admin_access, work_structure_settings, epm_settings_visual_states and unconfigured_workspace_gate. Replace obsolete assertions about permanent helper sentences with coverage of the same information in the correct states. Keep the existing fit and wrapping checks. Verify guide targets and focus recovery after moving controls.

Evidence for this proposal comes from the supplied screenshot and the current [modal state](../../../frontend/src/settings/useSettingsModalState.js), [Department editor](../../../frontend/src/settings/TeamGroupsSettings.jsx), [Allocation picker](../../../frontend/src/settings/AllocationTypeSelector.jsx) and [Admin tab definitions](../../../frontend/src/settings/settingsTabIds.js). The remaining screens have a source-based review. Live interaction, usability and accessibility results remain unverified.

## Outcome

Implemented with changes on `feature/settings-redesign-review`. The app uses layout A, one contextual help row and the existing permission and persistence boundaries. The [implementation plan](../../plans/DONE-settings-redesign.md) records acceptance evidence and checks still due.

## Current Accuracy

The prototype illustrates the hierarchy and interaction model. The real application determines access, supported filters, saved board source, exact EPM labels and recovery. Team labels are available as soon as a Department exists in the draft. Home visibility and EPM mappings remain personal. The original measurements describe the baseline.
