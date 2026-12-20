# Design system and own-issue write contract

Verified on 2026-10-29. This map records Part 1 write boundaries, Part 2 foundation and the released Part 3 surface migration. The original integrated verification passed; current hover-refinement results and the resolved WebKit search-clear test race are recorded in the [execution plan](plans/DONE-design-system-part-3.md). The [delivery design](plans/SUPPORT-design-system-hover-contract-design.md) keeps spec #3 scales/shared Button work separate.

Reuse an existing kind, component and class before adding another. One kind should have one look and one hover language. Interactive hover communicates clickability; passive rows and cards should not acquire it. The hover system changes colour and borders without moving or resizing controls. Existing selectors consume foundation tokens; there are no new kind classes, grouped kind lists or cascade layers. Resting fills, dimensions, typography and mutation behavior remain unchanged. Three lifts and all ten transition-all declarations are removed; obsolete surface elevations and movement resets leave the shrink-only baseline as their ownership batch is verified.

## Element map

| Kind | Canonical component or entry point | Existing hooks / variants | Hover kind and write boundary | Deferred target |
| --- | --- | --- | --- | --- |
| Status pill | `ui/StatusPill.jsx`, `issues/StatusTransitionMenu.jsx` | `status-pill`, co-applied `task-status`; passive span / interactive button; compact `epic-status-pill` variant on the Board Epic card's progress row and the EPM project board header (which shows no Jira label; the duplicates callout renders it as `epic-key` text) | Brightness and semantic tints with the shared ring; interactive menu writes its own issue only | Reuse existing StatusPill |
| Priority and Project Track controls | `issues/PriorityTransitionMenu.jsx`, `issues/PriorityIcon.jsx` (the passive icon `renderPriorityIcon` returns), `issues/ProjectTrackTransitionMenu.jsx` | `priority-transition`, `task-priority-icon` (`styles/eng/status-transitions.css`, `styles/eng/issues.css`), `epic-track-indicator` (`styles/eng/epics.css`) | Priority uses its issue; Project Track uses its displayed `epicKey`; never its children | Reuse existing issue controls. The priority label is the portaled `eng/EpicHeaderValueReadout.jsx` readout (`alwaysOn transient pointerTransparent`), never a `::after`: it paints above the sticky Epic header, filter bar and Planning panel and passes the pointer through; the menu trigger shows it on mouse hover or focus-visible and closes it while the menu is open, the passive icon also pins it on a touch tap, and where the name already sits beside the icon (filter options, menu option markers, the Planning Table cell) `withoutReadout` renders the bare icon; `alwaysOn` readouts mount no truncation observers |
| Person avatar | `ui/PersonAvatar.jsx` (host list `ui/avatarHosts.js`, mirrored by `backend/security/avatar_urls.py`) | Existing slots only: `task-assignee-icon` (14px in Story rows and the Planning assignee capacity name cells, after the fixed mark slot, where the Unassigned row keeps the slot empty for alignment, 20px in the Epic header) and `epm-project-board-owner-avatar`; the Board Epic card and panel Assignee and Delivery owner rows and the Planning Table Assignee and Delivery Owner cells (#336) place the same `task-assignee-icon` box through `PersonAvatarSlot` (12px inside `.eng-board .eperson`, 14px in the table cells); descendant `img` rule, no new class hook. My Team (#311) adds an explicit `size` prop (20, 30, 34 or 48; the img's width and height, the 14px default unchanged) for its own `my-team-avatar` slots (see the My Team Team strip row) | Passive: no hover, not a click target, writes nothing; a failed or non-allowlisted URL renders the slot's existing glyph or initials | None |
| Pill, chip, badge | Classes in the registry below | Semantic labels, filters, selected chips, remove actions | Passive labels write nothing; remove/select writes only the represented local selection | Ring only for interactive controls |
| Buttons | Existing native buttons; no shared Button | Filled, secondary, transparent, light, pending / disabled | Enabled global foundation uses the 8% own-text-colour overlay and ring; action-specific authority | Button/scales in spec #3 |
| Icon buttons | `ui/IconButton.jsx` | `icon-button--sm`, `icon-button--md` (`styles/shared/controls.css`); loading/variant hooks | Tinted circle for unframed icons; existing visible borders determine framed hover shape; action-specific authority | Reuse existing primitive |
| Planning inclusion and options | `eng/PlanningActionBar.jsx`, `eng/PlanningReviewStateCluster.jsx`, `eng/PlanningPopover.jsx` | Direct `planning-action-button`/`uncheck-button` row (Select All, Clear Selection, Undo, Status ▾, Open in Jira as a `planning-icon-button` with `JiraMarkIcon`, the short `planning-stats` summary (`PlanningOverviewSummary`) in the flexible gap whose values never ellipsize, right-aligned `planning-panel-collapse` labelled Details, preceded only while capacity is enabled, compact or expanded, by the `planning-action-button planning-icon-button planning-panel-refresh` icon with `RefreshGlyph` (`PlanningOverviewPanel`; accessible name Refresh capacity / Refreshing capacity with `aria-busy`, guarded against repeat activation until its read settles), whose stale/unavailable `planning-panel-capacity-status` line ends with the same glyph); short visible labels keep full accessible names; Include by status is a `PlanningPopover` holding one `planning-actions` line of `planning-action-button` toggles (`active` + `aria-pressed` when fully included); `fb-trigger` in the state cluster; Select All/Clear Selection scope readouts reuse `EpicHeaderValueReadout`; the summary line has no readout | Local inclusion gestures only; Save plan submits the controller's combined app-storage transaction. No Jira write. Collapse preserves the primary controls | Reuse existing button, filter and popover grammar |
| Planning row info | `eng/PlanningReviewTable.jsx::PlanningRowInfo` with `eng/EpicHeaderValueReadout.jsx` (`alwaysOn` mode), `eng/planningRowDetailsModel.js::planningRelatedKeys`, `ui/IconButton.jsx` and `ui/StatusPill.jsx` | One Summary-line trigger per real row, pinned to the right edge of the cell (the title flexes to fill, the copy-link icon sits left of it), `data-planning-row-info`: the existing small `IconButton` (`planning-review-column-action`, the (i) glyph) or, for a row needing points, the same `IconButton` with the one added modifier `planning-review-alert` (`data-planning-row-info="alert"`; an inline 14px SVG, a disc with an exclamation mark, in `--alert-missing` ink (the mark in `--bg-primary`), a circular button so hover = overlay plus ring along that circle; no emoji glyph, no new palette value, font-size or radius), or, for an Epic with missing children, the existing `status-pill` with `planning-review-awaiting` / `planning-review-awaiting-icon` (`⚠️ N`) in the `planning-review-awaiting-trigger` wrapper, never both. One readout lists only the lines that apply: missing children (up to five Teams then `+N more`), the next action first (a parent whose children all lack points: `N Stories have no Story Points: click to show them`; a Story without points: `Missing Story Points: type a number in this row`), loaded dependencies (up to five keys per category), subtasks and the update date; Summary editing hides the trigger | Passive; hover opens the readout, a click pins it, no dialog or request, no write. Dependencies come from already-loaded data only | None |
| First-run Department picker | `settings/FirstRunGroupSelectionModal.jsx`, `settings/FirstRunConfigurationContainer.jsx` | Always show `group-filter-input`. Wrap full names inside `department-first-run-option-name`. Use the checked radio and star with an action label for the shared choice. | Skip the picker for new users with an eligible link. Use the existing verified private preference save and show the picker on failure. `eng/EngControls.jsx` reuses `control-readonly-value` to identify a single Department on arrival. | None |
| View and Epic link copy | `shareView/ShareViewButton.jsx` | Existing `header-icon-button`, `secondary compact`, small `IconButton`; `[data-share-view]` placement hooks | Header Copy view link omits focus; Epic title/real Planning Epic summary action passes its own key. Foundation framed hover; reserved 24px Epic slot reveals on header/row hover or focus and remains visible on touch. Clipboard only; no Jira write | Reuse one capture and clipboard lifecycle; success checkmark, compact export feedback only for warnings/manual copy |
| Export feedback and manual copy | `components/JiraExportButton.jsx`, `shareView/ShareViewButton.jsx` | Existing `jira-export-toast` warnings, neutral `jira-export-menu` manual URL, `search-input`, `secondary compact` dismissal | No ordinary-success popup; existing compact control hover and selectable read-only URL, no write | Reuse existing export surfaces; menu body inherits the existing menu-item typography contract from `export.css` |
| Settings section tabs | Existing buttons in `settings/SettingsModal.jsx`, `settings/AdminSettingsTabs.jsx`, `settings/DepartmentsSettingsTab.jsx` and `epm/EpmSettings.jsx` | `group-modal-tab` (`styles/settings/team-groups.css`); active / inactive / disabled | Top-level buttons have a neutral border and an accent border when selected. Child tabs keep their underline. Hover preserves geometry. | Preserve section selection and existing focus outlines. The Departments sub-tabs sit in the existing `work-config-tabbar` row; a disabled tab's reason is visible `group-modal-meta` text beside the `role="tablist"` element (a sibling, rendered only while the tab is disabled, referenced by `aria-describedby`), never a `title` |
| Settings configuration list | Reuse the editable Department row from `settings/TeamGroupsSettings.jsx` and the Project config editor | Existing `group-list-item`, `group-list-name-input`, `group-list-select`, `group-list-name`, `group-list-line`, `group-list-meta-line`, `group-list-dot`, `group-list-meta`, `group-list-name-error` in `styles/settings/team-selector.css`; active editable name, inactive select, range metadata and inline invalid name | Keep the exact Department row structure and focus/edit/select behavior; omit Department-only star/team actions. Configuration rows use quarter metadata, not a new button kind | No `data-config-select` appearance override and no flex-filling tab variant; production extraction, if needed, must preserve Department markup |
| Settings Project config editor layout | `settings/WorkConfigurationsEditor.jsx` (production Admin -> Project config), driven by `settings/useWorkConfigurationSettings.js` | Layout-only wrappers `work-config-editor`, `work-config-header*`, `work-config-panel`, `work-config-fields`, `work-config-note`, `work-config-ranges`, `work-config-refresh`, `work-config-preview-line`, `work-config-summary`, `work-config-save-feedback` in `styles/settings/group-editor.css`; every control inside keeps its existing kind: Department list rows (`group-list-item` family), nested `group-modal-tab` tabs, `selected-team-chip`, `team-search-*` pickers, `group-name-input`, `secondary compact` buttons | Wrappers carry no control appearance, hover, font-size or radius; the right pane has one scroll owner (`work-config-panel`) with header and nested tabs fixed, compact screens reuse the shared Department drawer (`group-pane-left.is-mobile-active`), and the modal-size overrides are scoped with `:has(.work-config-editor)` so Departments keep their geometry. Edits patch local draft state only; the single footer Save writes the bundle through `POST /api/work-structure/config` | One Jira IDs checkbox (`group-visible-control`) in the header replaces per-tab pills; ids render only in a fixed `field-id-slot` on the label row (`visibility`, never in the chip); the Preview collapses to one line with a `secondary compact` toggle; the footer shows one validation message that opens the first issue. Reuse for any second configuration list; no new chip, pill, button, dropdown, font-size or radius value. Hierarchy rows and the Scope From/Through Sprint pickers reuse `MappingPickerRow` (`(required)`/`(optional)` suffix, in-menu empty message; `kind="sprint"`; an option may be `disabled` (`aria-disabled`, listed but not selectable) and carry a `detail` hint) |
| Settings mapping picker | `settings/JiraFieldSettings.jsx`, optional `settings/MappingPickerRow.jsx` | Existing `group-projects-subsection`, `selected-team-chip`, `issue-type-chip`, `remove-btn`, `team-search-input` and `team-search-results`; selected value, remove, then search | Existing chip/remove/input hover and focus; patches only the represented local mapping, no Jira write. Opt-in hierarchy/field rows preserve default production markup | Reuse in the quarterly configuration fixture; no new kind classes or style values. The DELIVERY Allocation Product/Tech picker (`settings/AllocationTypeSelector.jsx`, Department setup tab) reuses the Legacy project chip/search control grammar: `team-search-*`, `project-type-btn`, `selected-team-chip product-chip\|tech-chip`, `remove-btn`, `group-field-helper`; no new kind. The Allocation search is always visible (no reveal button or autoFocus) once a saved Allocation field exists; Product and Tech lists sit side by side in `settings-two-col-grid` with the `is-wrapping` chip modifier; at 200 values a sentence replaces the input |
| Department editor rows | `settings/TeamGroupsSettings.jsx`, `settings/GroupEpicSelector.jsx`, `settings/AllocationTypeSelector.jsx` | `[data-departments]`, `group-projects-subsection`, `selected-team-chip is-wrapping`, `team-search-input`, `group-list-select` | Retain inline search up to the cap, removal and keyboard focus. More uses four plain rows with per-action Field help. Import opens a separate step. Delete confirms the Save timing and Sprint review implications. | Teams, Excluded, Ad Hoc, applicable Allocation, Components. Each row keeps its consequence and any blocking reason visible. Reclassification updates one value of the selected Department draft. |
| Field help | `settings/SettingsFieldHelp.jsx` in `settings/SettingsModal.jsx` | `secondary compact`, `[data-field-help-row]`, `[data-settings-help]` | One disclosure per modal. Reserve two lines above the footer when open. Focus and pointer select hints. Preserve aria-describedby and validation associations while collapsed. | Short effects only. Keep warnings, permissions, errors and save consequences beside the control. No persistence or telemetry. |
| Settings navigation | `settings/AdminSettingsTabs.jsx`, `settings/DepartmentsSettingsTab.jsx`, `settings/UserConnectionsSettings.jsx`, `epm/EpmSettings.jsx` | `[data-settings-dialog]` scopes header, help, editor, validation, footer. Reuse section tabs, group rail and user-connection-status. | Preserve selection and grants across changes. Vertical Admin rail supports arrow navigation. Keep visibility and saved access separate. | One personal EPM scope, one shared Board per Department. Home rows hide temporarily. Delete applies to custom rows. |
| Performance diagnostics | `settings/PerformanceSettings.jsx`, `settings/PerformanceFilters.jsx`, `settings/PerformanceBoardWeeks.jsx`, `settings/PerformanceCatchUpWeeks.jsx` | Existing performance chart, readout, legend and table hooks, `secondary compact` copy, `search-input` fallback | Inspect by keyboard and pointer. Copy the five newest filtered loads independently of chart selection. Keep timing notes collapsed. My Team uses PerformanceWeeksView for SP and Time Logged with independent counts and gaps. | Show units, sample counts and partial periods. No copy-triggered request. |
| Department capacity issue chip | `settings/GroupEpicSelector.jsx`, `issues/WorkTypeGlyph.jsx`, `eng/EpicHeaderValueReadout.jsx` | Existing `selected-team-chip is-wrapping` and `remove-btn`. The `data-capacity-issue` attribute limits the resolved chip to 12rem and gives the summary one line with an ellipsis. Chips wrap as a group. | The existing readout shows the full summary, Jira type and key on hover or keyboard focus of the remove button. Remove edits the Department draft by key. | Use the returned Jira type for each issue, including issues from the other era. Unresolved keys retain their original wrapping chip and remove control. |
| EPM project loading | `epm/EpmRollupPanel.jsx`, `ui/LoadingState.jsx` | `epm-project-board`, `epm-project-board-toggle`, `loading-state-inline` inside the expanded body while Jira loads | Existing toggle, local expansion only | None |
| Segmented control | `ui/SegmentedControl.jsx`; ENG mode control `eng/EngModeControl.jsx`; EPM Projects \| Scenario control `epm/EpmSurfaceControl.jsx` | `segmented-control`, `eng-mode-control` (`styles/shared/controls.css`, `styles/eng/controls.css`) | Ordinary overlay/ring; selected fill and ink plus ring only; local view state (`epmSurface` for the EPM control, which writes no Jira or storage) | Preserve fixed-row layout. The EPM control passes the `eng-mode-control` hook with no local layout CSS and sits right-aligned in `.view-filters`; it replaced the ENG Scenario segment and the Share-button `header-icon-reserve` slot, which no longer exist (the header no longer reserves a slot for a hidden control in Scenario) |
| Control field and dropdown trigger | `ui/ControlField.jsx`, `dashboard.jsx::renderSprintControl` | `control-field`, `sprint-dropdown-toggle`, `sprint-dropdown-option` (`styles/shared/controls.css`, `styles/shared/header.css`); selected value, search-on-change. My Team (#311, `eng/EngControls.jsx::TeamControl` `myTeam` prop): the Teams trigger becomes a single-Team picker on the same `team-dropdown-*` classes with radio rows, an unresolved name shows the `team-dropdown-placeholder` text (italic, secondary ink), and the compact header shows the Department as passive `control-readonly-value` text inside a `control-field` (no hover, keeps its width up to 10rem and ellipsizes past it so the compact Sprint and Teams triggers keep their room, writes nothing). When every Team name is unresolved, the picker opens once by itself without taking the focus. The My Team shell's page states are `my-team-message` lines (bold title, explanation, and the next action as an existing `alert-action`: Retry, Sign in again or Open Settings on a native button, whose global button surface `button.alert-action` neutralises in `styles/eng/alerts.css`, so it reads as the approved mock's accent text action) and its hand-off row is `my-team-handoff`: an "Open in" label, then one `alert-action` arrow link per destination, with the Board link followed by its plain-text disclosure that Board keeps the Sprint and Department only; all inside the layout-only `my-team-view` section (modifier `is-centered` for the whole-page context-unsupported state); loading reuses `LoadingState` (`styles/eng/controls.css`); none are registry hooks | Ordinary overlay/ring, selected treatment plus ring; native fields preserve their existing field/focus rules; local scope or settings state | Reuse layout and focus tokens |
| Menu options | `issues/IssueFieldOptionMenu.jsx` | Status, priority, Project Track options | Row tint; delegates to registered handler | Preserve own-key target |
| Planning points and Create in Jira | `issues/StoryPointsEditor.jsx` and `eng/PlanningReviewTable.jsx` | Allow typing during validation and keep the pending value on its row. Reuse `task-key-link` for prefilled Epic creation. | Enter submits only the bound issue. A late save preserves the next editor. The link opens Jira for confirmation. | Existing controls and geometry |
| Inline text edits and links | `issues/IssuePersonEditor.jsx`, `issues/IssueSummaryEditor.jsx`, `issues/IssueTeamEditor.jsx`, `issues/StoryPointsEditor.jsx` | Assignee/delivery owner, Summary, Team, Story points; Planning's Add assignee (`eng/PlanningAssigneeAddPicker.jsx`) wraps `IssuePersonEditor` with `matchQuery={null}` (its results carry no email), `emptyLabel="Add assignee"` and `maxOptions={10}` | Underline; editors write `activeEditor.issueKey`, links write nothing; the Add assignee wrapper writes the assignee capacity store (application storage, a row with a name snapshot), never a Jira field | Scale cleanup in spec #3 |
| Statistics range notes (verified 2026-12-16) | `stats/StatsUnavailableNote.jsx`, `stats/StatsPanel.jsx` | Reuses `stats-note` with no new class: `data-stats-unavailable-note` (periods line), one `data-stats-unavailable-sprint` sentence per failed Sprint (`title` holds the reason code), `data-stats-parentless`, `data-stats-key-applicability` for the Excluded capacity key statement, `data-stats-work-scope="range"` for a range's own scope line and `data-stats-era-boundary` for the configuration boundary note; unloaded Sprints are chart gaps and footprint rows read `Unavailable`. Mixed ranges keep these scope and boundary notes only in Mono vs Cross and omit capacity key notes. The No Allocation Share card reuses `stats-card` when unallocated points exceed zero. In `styles/stats/project-track.css`, `project-track-controls` keeps the shared Mode switch in the filter row with narrower Sprint triggers. Its selected radio identifies the mode. `stats-era-divider` (`styles/stats/excluded-capacity.css`; SVG `line`, `data-stats-era-divider`) is the dashed boundary line in `ExcludedCapacityLineChart.jsx` and `ProjectTrackSprintChart.jsx`: `--text-secondary` stroke, `stroke-dasharray: 5 4`, opacity 0.6, `pointer-events: none` | Text only; each sentence names its next action; the divider never takes the pointer, so readouts on both sides keep working | Never draw an unloaded Sprint as zero; draw at most one divider per chart |
| Chart segments, legends and readouts | `stats/ProjectTrackSprintChart.jsx`, `stats/ExcludedCapacityLineChart.jsx` | `project-track-sprint-segment` (`styles/stats/project-track.css`), `stacked-bar--strip` (opt-in `variant="strip"` of `stats/StackedBar.jsx`, a 5px label-less strip that fills its host and takes the pointer there, resolving the segment at the pointer's x on a `row.total` axis, with `readoutLineCount` for multi-line readouts; strip segments may opt into two layers of their colour (segment `tone` paints the segment `solid` (70%), `tint` (28%) or `over` (stripes of both) over `--bg-secondary`, `overlay: { value, tone }` is drawn on top from its left edge with the existing `stacked-bar-strip-part` hook; hit testing still sees one segment); the Planning assignee underbar wraps it with `planning-assignee-underbar`, which covers the whole capacity track below the capacity markers and draws one segment per person, max(Planned capacity, Estimated effort) wide, solid effort first, then tinted free capacity or striped effort beyond capacity, plus a solid Unassigned effort segment, on the bar's shared axis that includes the strip total (no overflow mark), and tints each person's table row `planning-assignee-tinted` with the person colour, only while the strip is drawn and only for people with a segment (Planned capacity or Estimated effort above 0); the assignee palette is the stats palette without lemon, magenta and amber, so no person matches the Unassigned pink or the amber bar and cue text), `excluded-capacity-line-point` (`styles/stats/excluded-capacity.css`), `burnout-legend` (`styles/stats/burnout.css`); dimmed, isolated, hovered/readout states. Settings -> Admin -> Performance reuses the grammar in `settings/PerformanceBoardWeeks.jsx`: `performance-week-segment`, `performance-week-legend-item` (native `aria-pressed` buttons on `burnout-legend`, no hover paint, like `effort-type-split-legend-item`), `performance-week-hover-bubble` on the shared `burnout-hover-*` rows, and its table buttons `performance-sort`, `performance-week-pick`, `performance-load-toggle` (foundation overlay plus inset ring) (`styles/settings/performance.css`). `settings/PerformanceCatchUpWeeks.jsx` reuses the same legend, readout and `performance-phase` hooks, extended with the `is-avg`, `is-median` and `is-p95` slugs (colour plus circle, square and diamond shape) and the SVG-only `performance-line-path` and `performance-line-point`, plus `performance-week-counts`, which lets only the readout's counts row wrap instead of truncating; `ExcludedCapacityLineChart` is not reused because its API is Team, Sprint and percent specific | Existing readouts; never infer Jira writes from a click | Keep readable readout and no global lift |
| DELIVERY No Allocation surfaces (verified 2026-11-09) | `eng/EngFilterBar.jsx` facet (`eng/engCatchUpFilters.js`, `eng/engBoardFilters.js`), `eng/PlanningProjectSplitBar.jsx`, `eng/CapacityNoAllocationCells.jsx`, `stats/StatsTeamsView.jsx`, `stats/EffortTypeSplitChart.jsx` | The Allocation facet is the Project Track facet machinery (`allowEmpty`, `showZeroCountOptions`, `emptyLabel`/`emptyDescription` empty state and its existing classes), no new class. Modifiers on existing classes, DELIVERY only: split-bar third segment `project-bar-fill none` (drawn last, `--muted` tint) with `tech-adhoc`/`none-adhoc` Ad Hoc subsegments inside their side (`styles/planning/stat-cards.css`); Planned Teams Effort No Allocation group reusing `capacity-cell`/`metric`/`capacity-total` cells under the attribute hook `.capacity-grid[data-allocation="delivery"]` (13 columns, `styles/stats/capacity-grid.css`); Stats Teams `stats-col none` group and the horizontally scrolling table frame `.stats-view [data-allocation="delivery"]` (`styles/stats/tables.css`); Effort Split `effort-type-split-legend-item none` / `effort-type-split-segment none` in the "No track" grey (`styles/stats/excluded-capacity.css`). Not registry hooks (no hook suffix); Legacy markup carries neither the modifiers nor `data-allocation` | Passive segments and cells: no hover of their own beyond the existing split-bar tooltip and chart readout; the Effort Split legend item keeps the native legend button grammar; writes nothing | Reuse these modifiers for any further No Allocation surface |
| Planning row refresh and feedback | `eng/PlanningReviewTable.jsx`, `ui/EpicRefreshButton.jsx`, `eng/usePlanningRowMotion.js` | Reuse `epic-refresh-button`, `data-refresh` row and cell states, and `planning-review-sr-only` for the count. Reduced motion keeps static feedback. | Read-only request for the bound parent. Departing rows have no actions. | Preserve row height and focus |
| Hover-reveal controls | `issues/IssueCard.jsx`, `eng/EpicBlock.jsx` | `task-remove` (`styles/eng/issues.css`), `epic-refresh-button` (`styles/eng/epics.css`); hover, focus-within, busy/error and touch fallbacks | Reveal only; tap remains available | Preserve touch behavior |
| Planning parent children expander | `eng/PlanningReviewTable.jsx::ChildrenToggle`, `eng/planningReviewTableModel.js::planningReviewChildRows` | `planning-review-expand` (`styles/eng/planning-review-table.css`): a 16px native button with a chevron that starts the Summary line of a parent with children (`aria-expanded`), the only control for it, on a parent with children or awaited children; other parents render the same class on an inert `aria-hidden` span so titles align. Child rows add `planning-review-child-row` (Summary cell indent past the slot plus 14px, same width budget); an awaited child adds `planning-review-requirement-row` (`planningReviewRequirementRows`), the ENG Stories Required alert tint (`--alert-missing` 10% over `--bg-primary`) on every cell, no new colour literal. No pill/chip/badge/button-suffixed class, no new font-size or radius value; hover is the foundation 8% overlay plus inset ring, no transform. The Sprint SP cell stays a plain number | Local: opens the parent's child Story rows in the same table; they reuse the Stories-view cell renderers and editors, each writing only its own issue key. Parent points stay read-only. Awaited-child rows are synthetic: no checkbox, editor or write; their Key cell is the existing `task-key-link` link kind (text "Create in Jira", new tab, `jira_issue_create` link analytics) once Jira's project and issue type ids are known, else the text "Not created"; no new class, glyph or width. The parent's warning icon and its `⚠️ N` pill (above) open the same state and never close it | Reuse for any parent row that rolls up its children |
| Derived column marker | `eng/PlanningReviewTable.jsx::DerivedMarker` with `eng/EpicHeaderValueReadout.jsx` (`alwaysOn` mode) | `planning-review-derived-marker` (`styles/eng/planning-review-table.css`): a native button, superscript "S" (Story property on an Epic view) or "E" (Epic property on a Story view), zero-height 24px-wide inline-block with an absolute 24×24 `::before` hit area; leads a numeric heading, trails a text heading; the docked/real copy that is not reachable is `tabIndex -1`, `aria-hidden` and suppressed | Unframed tinted circle on the hit area; opens its readout by mouse hover, focus-visible or a tap that pins it; writes nothing. Not a registry hook (no hook suffix). Also the Planning assignee capacity marks (`eng/PlanningAssigneeCapacity.jsx::MarkSlot`): the same button in a fixed 14px leading slot `[data-assignee-mark]` before every row's avatar (empty when unmarked; positioning only, an attribute hook, no new class), its 24x24 hit area centred on the 14px icon, with two inline-SVG icons in the app icon style (24-unit viewBox, currentColor, round caps): on plan, a rounded `--good` square with a `--bg-secondary` check; over, two bold rounded exclamation marks in `--warn`. They resemble the check-mark and double-exclamation emoji without any emoji font. The marks use `EpicHeaderValueReadout`'s opt-in `transient` mode: a mouse or pen click neither pins the readout nor focuses the mark, a touch tap pins it until a second tap, an outside tap or a scroll | Reuse for any other derived-column marker or per-row status mark |
| Inherited-view hint and its dismiss | `eng/PlanningReviewTable.jsx` (hint row) with `ui/IconButton.jsx` | `planning-review-hint` wrapper row (`styles/eng/planning-review-table.css`) holding one `planning-review-guidance` line and a small `IconButton` dismiss (`icon-button--sm` plus the existing `planning-review-column-action`, named "Dismiss layout hint"); shown after the capability, error, form-error and recovery lines and hidden while any shows. Not registry hooks (no hook suffix) | Unframed tinted circle of `planning-review-column-action`; works by tap; dismissal is a private browser preference, no write | Reuse for any other dismissible guidance line |
| Related-item links (verified 2026-12-01) | `eng/RelatedItemsControl.jsx` with `ui/IconButton.jsx` and `eng/PlanningPopover.jsx`; placed by `issues/IssueCard.jsx` (Catch Up Story rows) and `eng/EpicBlock.jsx` (Epic headers) | A small `IconButton` (`icon-button--sm` plus the existing `planning-review-column-action`, `TruckGlyph` delivery-truck glyph exported beside the control, not a link glyph because the row key already has a copy-link icon, no tint or count) named `Related <DELIVERY entity word>` on a Legacy item and `Related Legacy <Legacy entity word>` on a DELIVERY item (configured names); it opens the existing `PlanningPopover` (same label) listing each related key as a `task-key-link` anchor with its summary in a `planning-review-guidance` line, plus one neutral line for an ambiguous Legacy item. `task-lineage-slot` is a layout wrapper only (`styles/eng/issues.css`, no hook suffix, not a registry hook): a fixed 24px slot reserved on every card and Epic header while the workspace has a Legacy and a DELIVERY configuration, empty when the item has no visible link; on cards it sits immediately left of the ✕ lane, centred on the title line, and the header reserves its width; on Epic headers it is the first child of `.epic-meta` | Unframed tinted circle of `planning-review-column-action`; works by tap; read-only inspection of the server-reduced `lineage`, no Jira write and no write-contract entry | Reuse for any other read-only related-item list |
| Pinned alert row, Back and dismiss | `eng/AlertPinBar.jsx` with `ui/IconButton.jsx`; state and helpers in `eng/alertPin.js` | `alert-story--pinned` (`styles/eng/alerts.css`), a row-layout modifier of `.alert-story` that sets a fixed 40px single-line grid and draws it as a card like the filter bar card (the existing 10px radius and `1px solid var(--border)`, page-background corners); Back is an `IconButton` (`icon-button--sm` plus the existing `planning-review-column-action`); dismiss is the existing `task-remove alert-remove`. The modifier is deliberately not a registry hook (it is not a pill, chip or button kind) | Back reuses the unframed tinted circle of `planning-review-column-action` (its border is transparent); dismiss keeps `alert-remove` feedback; both visible without hover, 24px hit areas, tap works. The modifier styles its category tone by `[data-tone]` (`missing`, `empty`, `blocked`, `following`, `done`, from `ALERT_CATEGORY_STYLE` in `eng/alertPin.js`): a 3px inset left accent and the matching `alerts-panel-summary-pill` tint over `--bg-primary`, the tone colour on the label only (a darker `--alert-pin-label` for the orange and red tones, for 4.5:1), and the card header's icon before the label. The title (`alert-story-main`, `role="button"` as in the list rows) goes to the alert's Story or Epic (or Story requirement) through the list row's own handlers; a Missing info pin goes to the Story but does not open the Story Points editor that its list row hosts in place (#311). No Jira write and no status pill | Reuse for any other pinned single-line alert row |
| Alert-row Story Points editor and feedback lane (#311) | `issues/StoryPointsEditor.jsx` with `lane` and `laneActions` from `issues/storyPointsLane.jsx`, hosted by `eng/EngAlertsPanel.jsx` (Missing info rows) and `myTeam/MyTeamAttention.jsx` (Missing Story Points rows) | the editor keeps `story-points-editor-wrap` and `triggerClassName="task-inline-sp"`; the lane is `story-points-editor-feedback story-points-editor-feedback--lane` (`styles/eng/status-transitions.css`), a visible modifier of the existing sr-only feedback class, placed by `styles/eng/alerts.css` on the `.alert-story` second grid line (`grid-column: 1 / -1; grid-row: 2`). The lane has its own id (`story-points-lane-<key>`) and its message is `story-points-editor-feedback-text` (one line, ellipsized, so the actions keep their width). The modifier is deliberately not a registry hook (it is not a pill, chip or button kind); lane actions are the existing `alert-action`. The alert-row rules (a retained draft is never re-seeded; `holdOnBlur` keeps the editor open after a failed, stale or unknown write) apply only to these lane hosts: Catch Up cards, Planning and Board keep the shared behaviour (a conflict reload re-seeds Jira's value, blur closes) | The lane is reserved on every editable row (fixed 1.35rem), so an error, its actions and their removal move nothing; `role="alert"` turns it red. Actions only on a deliberate click: Retry, Discard (My Team drafts), Reload, Check Jira; no Save/Cancel buttons; Enter saves, Escape cancels, 23px minimum input, inherited typography. The row title still reveals the Story and never opens the card editor | Reuse for any other in-place alert-row editor |
| My Team Team strip (#311 Task 3) | `myTeam/MyTeamStrip.jsx` (model `myTeam/myTeamPeople.js`, read `myTeam/useMyTeamRoster.js`) inside the `my-team-view` section, styles `styles/eng/my-team.css` | Declared new kinds approved at the My Team mock gate (spec section 6): `my-team-person` (avatar, bold name `my-team-person-name`, muted role line) with modifier `my-team-person--lead` (48px avatar; the delivery owner and a lead who is also the delivery owner keep one chip with both role labels); `my-team-avatar` slots (34px chip, 48px lead, 30px stack; initials on one of five pastel tints, `PersonAvatar` `size` photo when allowlisted; `is-unset` dashed "?" for a missing lead or delivery owner); `my-team-avatar-stack` (every member as an overlapping 30px avatar, the viewer first, each with the member's name as its title; each avatar is a native button `my-team-avatar-jump` that scrolls to that person's People row below the sticky stack and highlights it for two seconds with the inset hover ring, `is-highlighted`); `my-team-role-label` (plain muted text: Lead, Delivery owner, Member; not a pill); `my-team-ticket-link` (the capacity-ticket link, co-applied with the existing `alert-action`, as a `TrackedExternalLink` with `jira_issue_browse` metadata, `issueKind: unknown`, `sourceSurface: my_team`); `my-team-duplicate-select` (the duplicate-ticket sentence plus the existing `sprint-dropdown` `sprint-dropdown-compact` toggle and panel, options are the server's candidate keys). Layout-only wrappers `my-team-strip`, `my-team-strip-head`, `my-team-strip-period`, `my-team-strip-note`, `my-team-strip-people`, `my-team-strip-separator`, `my-team-strip-others`, `my-team-strip-members`, `my-team-strip-loading` (`LoadingRows`); `my-team-strip-people` is the strip's one row (the people, or the duplicate, no-ticket or unreadable state) and `my-team-strip-head` (ticket link, Sprint, held note and Retry) closes it at its right end without shrinking, so the strip keeps the loading skeleton's 48px height (operator, 2026-12-11). Ratchet: no suffix hook is registered (`my-team-avatar-jump` is a transparent native button around an avatar, with no pill, chip or badge styling); every font size (0.62rem, 0.7rem, 0.75rem, 0.78rem, 0.85rem, 0.9rem), radius (50%, 999px) and font family (`"IBM Plex Mono", monospace`) is already baselined, so no typography allowance is added | Passive: the lead and delivery owner avatars, names and role labels have no hover and are not click targets, and nothing here writes (a member avatar only scrolls and highlights) (native `title` carries names, as the spec asks); the ticket link keeps the `alert-action` underline hover; the duplicate toggle and options keep the `sprint-dropdown-*` hover; the pick is session-only client state sent as `ticket=` on the roster read, no write | Reuse for the People block (Task 4) and the Join control lane (Task 7) |
| My Team Capacity and People (#311 Task 4) | `myTeam/MyTeamCapacityPanel.jsx`, `myTeam/MyTeamPeople.jsx`, `myTeam/StoredCapacityEditor.jsx` (models `myTeam/capacityBars.js`, `myTeam/myTeamCapacity.js`; reads `myTeam/useMyTeamTasks.js`, `myTeam/useMyTeamStoredCapacity.js`) below the strip, styles `styles/eng/my-team.css` | Multi-segment bar: the existing `story-subtasks-progress` track and its `story-subtasks-progress-done` and `-in-progress` segments, co-applied with `my-team-capacity-bar` (0.5rem default, 16px with worklogs) and `my-team-capacity-bar--team` (1rem team bar with external totals); `story-subtasks-progress-left` is the new remaining segment (grey), a future Sprint draws taken work as `-in-progress` and the rest as `-left`; the capacity marker reuses `microbar-marker`. Buckets project the #262 Board columns (`resolveBoardColumnOwner`, default `deriveDefaultBoardColumns`): the first column is Left, the last is Done, the columns between are In progress (a one-column board puts all work in Left, a two-column board has no In progress), a status no column holds lands in Left, and with the default columns `Incomplete` counts as Done; Killed is excluded by status name only (no lineage check); a completed or the current Sprint (phase `previous` or `current`, `showsOutcomes`; a future Sprint keeps its two segments) instead splits two outcomes out of the bars: `Incomplete` status work (taken out of its board bucket, so the total is unchanged) as `story-subtasks-progress-incomplete` (amber `#fa8c16`, the Incomplete card's colour) and Killed work (drawn but never part of the total or the capacity delta, it only widens the scale) as `story-subtasks-progress-killed` (grey `#8c8c8c`, the Killed card's colour), both My Team scoped in `my-team.css`, named with their SP in the hover readout; a missing Story Points value counts as 0 SP. People row: `my-team-people-row` (avatar `my-team-avatar` 30px or `is-unset`, `my-team-people-name` with the Task 3 `my-team-role-label` line, which also reads "from work" or "Not in current roster", the bar, and fixed assigned and logged values in `team-stat-value`, `is-zero` for a quiet 0), modifiers `is-unassigned` (always last) and `my-team-people-row--team` (the Team total row, `my-team-people-team-label`, total `my-team-capacity-total` with `is-over` and the delta in `small`); the column header is `my-team-people-header` and the expanded issues are `my-team-person-issues` / `my-team-person-issue` with the passive `StatusPill` (`getIssueStatusClassName`). Sort dropdown: the existing `sprint-dropdown sprint-dropdown-compact` toggle and listbox options, co-applied with the layout hook `my-team-people-sort` (Name, Assigned SP, Done, In progress, Left, Logged SP). Stored-number editor: the Planning `team-capacity-editor` form, `team-capacity-input` (number) and `team-capacity-editor-action` icon buttons, co-applied with `my-team-capacity-editor`; the pencil is the existing `team-capacity-action team-capacity-edit-action` icon button plus `my-team-capacity-pencil`; the inline status line is `my-team-capacity-error` (`is-quiet` while saving or checking). Hover readouts reuse `stacked-bar-readout` with `my-team-readout` (pointer-positioned through `resolveFloatingHoverPosition`, never a native title). Layout-only wrappers `my-team-capacity`, `my-team-capacity-head`, `my-team-capacity-label`, `my-team-capacity-note`, `my-team-capacity-notice`, `my-team-capacity-loading`; block states reuse `my-team-message` and `alert-action`. Ratchet: no new suffix hook; every font size, radius and font family used is already baselined | People rows are `role="button"` rows whose click expands the person's issues; each key is a `task-key-link` that opens the issue in Jira (no write); each assigned or unassigned ticket (only when OAuth editing is on) carries a drag grip `my-team-drag-grip` (a static `draggable` glyph left of the key; a drop on another person's row, painted `is-drop-target` with `--hover-ring-inset`, assigns it) and an Unassigned ticket the shared `IssuePersonEditor` (`emptyLabel="Assign"`), both opening the scoped `assignee` editor under host `my_team_people` for that ticket's own key only (`myTeamAssign` contract below; a drop shows `my-team-assign-note` with its deliberate actions (Assign anyway, Check Jira, Reload, Retry, Discard, Review) while saving, on review or on error); as in the approved mock they have no hover fill and keep the global focus outline; segments, totals and role labels are passive; the sort and editor controls keep their reused classes' hover and focus; the editor writes only the selected Team's stored number through the `storedCapacity` contract below, never Jira | Reuse for the Task 5 work list and Task 6 Story Points edits |
| My Team attention list (#311 Task 5) | `myTeam/MyTeamAttention.jsx` (pure layers `myTeam/attentionItems.js`, `myTeam/attentionView.js`, `myTeam/attentionActions.js`; held readiness `myTeam/useHeldReadiness.js`) between the strip and the Capacity block, styles `styles/eng/my-team.css` | Reuses the Catch Up alert composition unchanged: `alerts-panel-shell` (co-applied with the layout hook `my-team-attention`), `alerts-panel-toolbar` with the `alerts-panel-summary-pill total` count, `alert-panels`, `alert-section-title` (the heading carries the verb: Decide, Coordinate, Fill info; rows carry none), plain `alert-story` rows (`alert-story-main` with `alert-story-link` and the `epic-key`, optional `alert-story-note`, one `alert-action`, dismiss `task-remove alert-remove`) and the `sprint-dropdown sprint-dropdown-compact` + `sprint-dropdown-toggle` (the Sort People control's markup) for Show N more / Show less after the fourth row. No My Team rule matches a shared alert class (MRT021; `tests/ui/eng_my_team_attention.spec.js` walks the stylesheets to prove it), so rows keep the shared row height and the shared `alert-story-main` block. Row avatars are 20px `my-team-avatar` slots. Layout-only hooks: `my-team-attention-body` (the list's inset inside the frame, around the shared `alert-panels`), `my-team-attention-section` (one block per category: a left accent bar, a gap above and a darker heading colour, colour only on the shared title; a saved Missing Story Points row stays listed with its new value until dismissed, and the in-place editor sizes like the row's other actions, the empty feedback lane takes no line, and clicking the SP text opens the editor like the number), `my-team-attention-heading` (inside `alert-story-main`: the ellipsized title link followed by the avatar), `my-team-attention-title` (names the Sprint), `my-team-attention-held` (Last updated time plus Retry), `my-team-attention-note` (a per-category unavailable, loading or access note with its Retry or Request access action), `my-team-attention-more`, `my-team-attention-loading` (`LoadingRows`); the not-available, unavailable and empty states are `my-team-message` lines. Ratchet: no new suffix hook; font sizes 0.58rem, 0.75rem, 0.78rem and 0.9rem are already baselined | Rows and headings are passive; a Story Catch Up cannot show (the saved Teams leave the Team out, or Catch Up's loaded scope for the Sprint does not hold it) gets a plain `Open in Jira →` link instead of the reveal; the title link, `alert-action` and `sprint-dropdown-toggle` keep their shared hover (settled, stationary, no transform, no animated `transition: all`, asserted in `tests/ui/eng_my_team_attention.spec.js`). No Jira write: the Create in Jira link (`eng/jiraCreateLink.js`, shared with Planning) prefills the title and Epic Name as `[Team mnemonic] <Initiative title without "Request:">` (`teamMnemonic`: acronym words whole, other words their first letter, e.g. DS, BSWUI), the reporter (the signed-in account from the roster read), the Department's Components resolved to ids by name in the DELIVERY scope (`useJiraCreateTargets` `components` option; a name that does not resolve is left out) and the parent Initiative (the system `parent` select by key, else id; Parent Link is retired on the live screen and no longer sent; the select's prefill is unverified until the operator confirms it), and nothing is written from here; Create in Jira and Open Initiative are browse/create links, Blocked and Missing Story Points open the Story in Catch Up (facet-only clear, ruling R1; Missing Story Points focuses the existing inline Story Points input), Set capacity focuses the My Team stored-number editor (the `storedCapacity` contract below); dismiss writes only the existing in-memory dismissal lists | Task 6 adds the in-place Story Points editor |
| My Team worklogs | `MyTeamPeople.jsx`, `MyTeamLogWork.jsx`, `useMyTeamWorklogs.js` | `MyTeamCapacityPanel.jsx` keeps the capacity summary and `my-team-people-header` together in `[data-capacity-summary]` at `--compact-header-offset` within the card. `my-team-workload` pairs the 16px `my-team-capacity-bar--worklogs` status track with a 4px `my-team-logged-strip` after 2px. Scoped `--my-team-logged-assigned` (#11837c) and `--my-team-logged-contributed` (#9462bd) supply the corresponding segment hooks `my-team-logged-assigned` and `my-team-logged-contributed`. Keep `my-team-logged-value` regular weight and aligned with Logged SP across sorts. Use plain numbers. The sticky status uses LoadingMark for worklog progress and shows the verification interval. Render only verified values, including all-zero rosters. Show a dash for unknowns and hide unverified assignment splits. Narrow panels share flexible name and numeric widths. The pending strip uses `board-loading-shimmer`. Show nonzero segments of the hovered track with `stacked-bar-readout-swatch` and show both tracks on keyboard focus. `my-team-ticket-details` groups ticket details and Log work ahead of the fixed numeric columns. The headers supply units for both ticket values. Use `my-team-contributor-heading` below assigned rows. Log work uses PlanningPopover and planning-action-button. |
| My Team Join team (#311 Task 7) | `myTeam/MyTeamJoinButton.jsx` in the `my-team-strip-head` of `myTeam/MyTeamStrip.jsx`, styles `styles/eng/my-team.css`; write `myTeamJoin` (below) | The existing `alerts-panel-toggle` button with its `alerts-panel-toggle-label`, over the layout hook `my-team-join` (inline column, right aligned) and its text lane `my-team-join-lane` (0.78rem secondary text, absolutely placed under the button in 2.6rem of reserved strip padding so it takes no row width and eligible, pending and refused never move the people, the ticket link or the blocks below; `is-error` for the error tone; the two button labels share one grid cell so the button keeps one width). The inline Recheck is the existing `alert-action`. Not registry hooks (a layout wrapper and a text lane, not a pill, chip or button kind) | Hover is the unchanged `alerts-panel-toggle` hover (settled `--hover-overlay` plus ring, `:disabled` excluded); the pending and waiting states are `:disabled` at 0.55 opacity with no hover feedback; no transform, no transition | Reuse for any other compact action in the Team strip |
| Default on drop | `settings/GroupBoardSettings.jsx` | Native settings select with `component-selector-label` | Updates the column draft only. Card drops use the existing boardDrop binding. |
| Draggable cards | `eng/EngBoardEpicCard.jsx`, `eng/EngBoardView.jsx` | `ecard`, `ecard-open`, `is-dragging`, `is-rejected` (`styles/eng/board.css`) | Whole-card column border/soft shadow; inner `ecard-open` stays transparent without its own ring. Drop writes dragged Epic key only | No child or selected-task propagation |
| Non-interactive cards / rows | Existing surface components | Passive containers | No new hover or write | None |
| Board detail panel Sprint and Story Points | `eng/EngBoardEpicPanel.jsx`, `issues/IssueTeamEditor.jsx`, `issues/StoryPointsEditor.jsx` | Reuse the searchable inline options picker for Sprint and the numeric field editor for SP. Sprint, SP and Updated are the last three desktop columns. Compact rows label Sprint and SP inline. | Each editable child uses its own `task.key`. Sprint options come from the configured Jira board after checking issue membership. The Legacy Epic header is a passive Sprint readout. | The Catch Up subtask grid keeps its four columns |

Selected controls retain meaningful fills, ink, borders and selection shadows; hover adds a ring without an overlay. Separate existing-hook pseudo rings preserve the shared segmented selection shadow, Settings selected swatch stroke and Stats selected graph-card elevation. Pending controls retain their locks and settlement; disabled controls gain no hover delta. Existing focus-visible outlines, native-field focus treatments and keyboard behavior remain; this migration does not unify every historical focus color. Consumed tokens are `--hover-ring`, `--hover-ring-inset`, `--hover-overlay`, `--overlay-pct`, and `--motion-hover`. Sticky tiers, dropdown layers, touch fallbacks and hover-reveal behavior remain. Tooltip placement and hover z-index lifts are distinct from movement effects; MRT009 documents their constraints.

Share destination contract (verified 2026-10-15): `dashboard.jsx::renderEpicShareControl` is the explicit optional callback passed to `EpicBlock` and `PlanningReviewTable`. It renders only in Catch Up/Planning; synthetic rows have no action, and a Planning table Story row takes the same control with `issueKind="story"` (a `story=` link target, Planning only). Header confirmation names the View; Epic and Story confirmations name their key locally. Scope, surface and target changes invalidate pending clipboard feedback; the hook-owned transient copy owner coordinates newer attempts across separate controls. Apply notices remain on the active header only. Ordinary success uses only the existing two-second checkmark, copied tooltip and destination-specific accessible status, with no visible panel or Dismiss. Genuine warnings reuse the compact `.jira-export-toast`; selectable manual URLs reuse the neutral `.jira-export-menu`, with an existing `secondary compact` Dismiss. Epic warnings/manual fields sit at the viewport bottom so Table/header layers cannot cover them; header feedback stays under the active header. Shared export CSS owns warning font family (the existing main-header IBM Plex Mono) and menu body typography using existing menu-item scales and feedback text defaults; attribute-scoped rules handle placement and margins only; recovery banners remain for recovery. No new class, font, radius, issue write or analytics parameter is introduced. Geometry, touch, layering and headed glyph contracts: `tests/ui/share_view_control.spec.js`; source and callback contracts: `tests/test_share_view_control.js`, `tests/test_eng_controls.js`.

## Measured CSS inventory

The Part 3 migration inventory recorded 49 CSS source files, 225 actual `:hover` selector occurrences across 40 files, 7 font-family values, 52 font sizes, 27 border radii and 41 full suffix-matching element class hooks. Current bundle inspection after the explicit Share amendment (2026-10-15) measures 49 files, 228 hover selector occurrences across 40 files and 18 offender identities. The Share amendment reuses the existing scales and class set; its discovery selectors only reveal paint/pointer interaction. The EPM fonts alignment (2026-10-29, #319) moved the EPM project name, update text and owner avatar onto the app font and removed the system sans stack, leaving six font-family values in the baseline.

Raw sources contain 12 exact `transform: none` declarations and 45 unrelated `text-transform: none` declarations. Hover/active blocks contain two right-edge tooltip placement resets and four non-none placement/reveal transforms. No declaration uses `transition: all`. The final generated baseline had 18 offender identities (eight transform identities and ten shadow identities), down from Part 1's 122 and Part 2's 106. All 87 removed Part 3 allowances are stale entries; the 2026-10-15 browser-layout repair removes one further allowance by making the Initiative tooltip end-aligned with an opacity-only reveal. No allowance has been added or changed. On 2026-11-09 the priority icon `::after` readout moved to the portaled readout (sticky tiers painted over it), removing its transform allowance: the baseline now has 17 offender identities (seven transform, ten shadow). Duplicate tooltip selectors retain distinct source/context/occurrence identities. Ratchets reject stale entries, additions and changed values.

The retained offender identities have concrete purposes (their exact source/context/occurrence values remain unchanged):

| Owner / hook | Identities | Purpose |
| --- | ---: | --- |
| `eng/board.css` — `.eng-board .ecard:hover` | 1 | Approved outer-card soft shadow |
| `epm/project-board.css` — progress tooltip, desktop/narrow contexts | 2 | Reveal and position progress readout |
| `planning/capacity.css` — marker tooltip | 2 | Readout shadow and horizontal placement |
| `planning/capacity.css` — fill tooltip, both duplicate occurrences | 3 | Readout shadow/centering and right-edge reset |
| `planning/capacity.css` — stuck-panel fill tooltip duplicate | 1 | Right-edge placement reset under sticky panel |
| `planning/capacity.css` — variance tooltip | 1 | Readout shadow |
| `planning/capacity.css` — excluded-note tooltip | 1 | Readout shadow |
| `planning/stat-cards.css` — project fill tooltip | 2 | Readout shadow and centering |
| `planning/stat-cards.css` — Team card tooltip | 1 | Readout shadow |
| `planning/stat-cards.css` — variance-gauge tooltip | 1 | Readout shadow |
| `planning/stats.css` — statistic-label tooltip | 1 | Readout shadow |
| `stats/project-track.css` — `.stacked-bar-strip:hover` | 1 | Existing chart-strip inspection feedback |

## Implemented hover vocabulary and retained exceptions

Ordinary buttons, including existing action anchors styled as buttons, use the 8% currentColor overlay plus ring inside `(hover: hover)`. Native and ARIA-disabled eligibility uses zero-specificity guards. Interactive semantic pills retain their original brightness and tints; clipped Table/dependency controls use the inset ring. Unframed icons use a tinted circle and their original readable or semantic hover ink; framed non-circular icons, including header, Planning actions, capacity rails, issue remove/refresh and EPM collapse, use the 8% overlay and ring within their existing border shape; links and inline text actions underline; Settings section tabs use a neutral bottom hover underline and retain the selected accent underline without button shading/rings; Planning table sort headings (`planning-review-heading`) are a recorded exception: hovering one tints its whole header cell with the 8% overlay colour, with no ring or overlay on the heading; actual menu options tint their row. Passive issue/alert rows and wrappers gain no clickable feedback. Existing action-reveal and tap paths remain available.

Every migration is measured on actual mounted consumers, including shared CSS used outside its owning directory. Checks pin settled control boxes, text ranges, fonts/spacing, actual descendant ink and composed fills, preserved border radius/width/style, circle paint matching any visible frame, positive ring/circle/underline/tint, clipped ring pixels, selected-state treatment and disabled no-delta. General ordinary text requires 4.5:1 and ring/card contrast 3:1; glyph-only icons require 3:1. Tests: [`design_system_hover_eng.spec.js`](../tests/ui/design_system_hover_eng.spec.js), [`design_system_hover_surfaces.spec.js`](../tests/ui/design_system_hover_surfaces.spec.js), [`test_design_system_hover_foundation.js`](../tests/test_design_system_hover_foundation.js).

Retained presentation exceptions are explicit:

- Folded Board `.col-strip` draws the shared 8% overlay and inset ring on its pseudo-element above the chart fill. Its ordinary outset button hover shadow is suppressed so all four edges stay inside the clipped control; breach shadows remain separate. Native tooltip, focus behavior, chart fill, and Board geometry are unchanged.
- Board `.ecard` owns its column-border/soft-shadow feedback; `.ecard-open` stays transparent without an inner ring and retains its focus outline and Enter activation.
- The operator-approved Skip onboarding hover keeps the original darker red `#d9363e`, white ink and token ring only. Resting red and pending/disabled colors stay unchanged; measured hover text is 4.61785:1.
- Scenario native lane labels retain their operator-approved original blue hover tint and semantic child ink, with the inset ring and no overlay. Green status text retains its existing 3.1621:1 hover contrast instead of degrading under the ordinary overlay; gray metadata remains 5.2434:1. Existing focus paint stays separate.
- Chart segments, legends, isolation/dimming and contained pointer readouts retain their chart grammar. The Excluded Capacity legend keeps its exact original tint/glow; Project Track's strip keeps its intentional hover shadow. Tooltip/readout shadows, positional transforms, responsive placement resets and layer lifts are retained for their actual purposes, rather than deleted to force a zero baseline.
- Planning Product/Tech summary segments use locally approved pale tints with dark labels; Ad Hoc keeps its striped Product treatment. The dashed target remains above hovered segments. This presentation correction does not change the app-wide semantic palette.
- Existing semantic contrast debt remains deferred: white-on-blue statuses, amber metadata, orange Missing pills, selected gold glyphs and expanded Add status preserve their recorded palettes. New circle fills can change a glyph's composition; exact ink/fill/ratio checks record that result rather than claiming identical contrast. Existing muted chart details retain their opacity and palette; principal chart readout text remains separately measured.

The own-issue write registry, API effects and host/call-site bindings below remain unchanged. Spec #3, palette correction and keyboard-only enhancements remain deferred; no new event or persistence contract is introduced.

## Write ownership and effect inventory

All four mutation hooks are called once in `App` in `frontend/src/dashboard.jsx`. Presentational menus and editors receive handlers and never import Jira writers or write hooks. The queue, captured auth context, per-issue optimistic state and confirmed/rejected/unconfirmed settlement stay inside those existing owners. The API can accept arrays for status and priority, but UI writers construct singleton arrays; this document grants no bulk-write authority.

The six status JSX sites are Story and subtask in IssueCard, Epic in EpicBlock, Story and Epic in EngBoardEpicPanel, and the Planning table cell in App. Shared IssueCard/EpicBlock sites serve Catch Up and Planning list. The menu forwards its exact `issue` prop; App forwards `issue.key`. Board drop uses the same handler with the dragged Epic key. Priority derives its key from its own issue; Project Track receives the displayed Epic’s `epicKey`. Four editor components use `openEditor` descriptors at the recorded sites and submit through the controller's frozen `activeEditor.issueKey`. Capacity cards exclude editors and concurrent pushes by the pending push's captured issue key, even when several Teams resolve to that ticket. The capacity card submits its capacity issue (`candidate.issueKey`), through App's `updateCapacity` adapter. The card's one-click push (`capacityReconcilePush`) writes a mismatched Team's stored number to that Team's own matched ticket (`row.candidate.issueKey`) through the same adapter, on an explicit click on the card's → rail icon only: never automatic, never batched, never another Team's ticket.

My Team's stored Team capacity number (#311, `storedCapacity`) is application storage, never a Jira write. `useMyTeamStoredCapacity.js` is its one call site: it reads the selected Team's number once with `readPlannedNumbers` (body `{teamIds: [team]}`) and saves it once with `saveAssigneeCapacity`, sending only the planned number for the Team's own id (set `{teamId, changes: [], planned: {value: "5", source: "user"}}`, clear `{teamId, changes: [], planned: {value: null}}`) under the signed-in user's own session and CSRF. It never hosts Planning's assignee-capacity controller, never calls the Jira capacity adapter, its mirror or reconcile push, the previous-Sprint prefill or the per-person document read. `StoredCapacityEditor.jsx` is presentational and imports no API.

My Team's Join team write (#311, `myTeamJoin`) is the one new Jira write of the feature: the signed-in user's own watcher entry on the one capacity ticket the server itself resolves for the selected Team. `MyTeamJoinButton.jsx` is its only call site: it dispatches `joinMyTeam` exactly once (pinned `joinMyTeam(backendUrl, { groupId, teamId, sprintValue },`) and `api/myTeamApi.js` owns the single `POST /api/my-team/join` with the body exactly `{group, team, sprint}`, a fresh single-use CSRF token, `X-Requested-With`, and `featureName: 'my_team_join'`. No ticket key, issue key or account id is ever sent or accepted (the server rebuilds the active-Sprint candidate set live and writes only the viewer's own account id); the write is OAuth Jira REST only, never a service credential, Home/Townsquare or the capacity adapter. The button renders only when the selected Team's `roster` response carries `joinEligible: true`; the server decides, the browser never does. `tests/test_design_system_write_contract.js` pins the call site, the body and the absence of any other reference to the route.

My Team's capacity and person-row writes (`docs/plans/DONE-my-team-edit-actions.md`, registered before they are wired). `myTeamCapacityWrite` is the one place My Team may call the Jira capacity PATCH: `useMyTeamCapacityWrite.js` imports exactly `updateCapacity` (named, no alias) from `api/capacityApi.js`, dispatches it once directly (pinned `updateCapacity(backendUrl, frozen.issueKey,`) for the ticket frozen when the editor opened, only for the selected Team's single exact ticket, under `featureName: 'my_team'`; it never reads the capacity routes, never uses Planning's controller, mirror, reconcile push or previous-Sprint prefill, and never settles the stored number. No other My Team file may import `capacityApi`, `updateCapacity` or name `/api/capacity`. `myTeamPersonStoryPoints` registers the People Story Points editor (host `my_team_people`, field `storyPoints`, component `StoryPointsEditor`, `task-inline-sp`): each `openEditor` call in `MyTeamPeople.jsx` must be one registered pin (`myTeamAssign.pins` plus `myTeamPersonStoryPoints.pins`) with its own issue key, field and host, and a drop writes only the dragged ticket's own assignee. `tests/test_design_system_write_contract.js` pins both and fails on an unregistered import, alias, second dispatch, field or host.

`fetchIssueTransitionOptions` and `searchIssueFieldUsers` use POST for option reads. HTTP method alone does not classify a mutation. Every export of `jiraIssueApi.js` and `capacityApi.js` is listed by effect below. Application-storage writes have reasoned exemptions and retain their separate backend ownership, CSRF and permissions. Scenario Jira publication stays blocked; storage exemptions cannot authorize it. The controller's `updateField` dependency is a test seam, not a production option or a writer override.

### Quarterly configuration stamp on own-key writes

After a workspace is promoted to quarterly work configurations, every adapted write kind below sends the configuration it was rendered under, so the server can reject a stale or wrong-model write before any Jira call. The registry above is unchanged: the stamp is added inside the registered builders in `api/jiraIssueApi.js` and `api/sprintReviewApi.js`, never at a call site, so no write gains a call site or a target. Unpromoted workspaces send byte-identical requests (no stamp). The stamp is `{id, revision (integer), quarter, digest (32 lowercase hex, null when the summary carries none)}` in the JSON body, or `configurationId`, `configurationRevision`, `quarter`, `configurationDigest` by query for GET routes. A `409 configuration_scope_changed` keeps the user's draft, asks the dashboard to re-read the configuration summaries and is never replayed; `issue_not_parent` (409) shows user-safe copy. Capacity `PATCH /api/capacity/<issue_key>` and the site-wide priority catalog (no `issueKey`) carry no stamp.

| Write kind (builder, route) | Stamp placement | Own-key target in the combined model | Call-site pin |
| --- | --- | --- | --- |
| `createMyTeamWorklog` POST /api/my-team/worklogs/<issue_key> | body `configuration` when promoted, viewer-bound writeContext | Only the opened ticket and current OAuth author, including contributor copies. No estimate or assignment change. | `MyTeamLogWork.jsx` freezes draft.issueKey and the row’s immutable draft.issueId before CSRF and rechecks scope after it. |
| `updateIssueField` `POST /api/issues/<key>/field`; options `fetchEditableIssueField` (query), `searchIssueFieldUsers` (body) | body `configuration`; GET query | The edited cell's own issue key: Sprint and Story Points on the Board child row, Story Points on the Planning Epic row, Summary/Team/Assignee on the row's own issue. A child control never writes its parent | `useEngIssueFieldEdits.js` controller dispatches `updateField` once with `editor.issueKey`; Planning table `renderPlanningReviewFieldEditor` passes `row.key`. Alert-row Story Points hosts (#311, pinned before wiring in `alertRowEditors`): the Catch Up alert row (`EngAlertsPanel.jsx`, host `catch_up_alert`) opens `task.key` and the My Team attention row (`MyTeamAttention.jsx`, host `my_team_attention`) opens `item.key`, each with `field: 'storyPoints'` and its explicit `host`; a My Team editor also carries its frozen admitted scope, so the metadata read and the save send that scope's stamp explicitly (`fetchEditableIssueField`/`updateIssueField` `{ stamp }`) and `updateIssueField` re-checks the scope fence (`shouldSend`) after the CSRF await, before any request |
| `transitionIssues` `POST /api/issues/transitions`; options `fetchIssueTransitionOptions` | body `configuration` | Every status pill writes only its own issue key, in every view, never the Planning selection | `useEngStatusTransitions.js` single-issue and bulk paths pass the pill's `issueKey`; status call sites unchanged |
| `updateIssuePriorities` `POST /api/issues/priorities`; options `fetchIssuePriorityOptions` | body `configuration`; query only with `issueKey` | The priority control's own issue key | `useEngPriorityTransitions.js` single-issue path |
| `updateIssueProjectTrack` `POST /api/issues/project-track`; options `fetchIssueProjectTrackOptions` | body `configuration`; GET query (required `issueKey`) | The header control's own key: the Initiative in the combined model (Project Track and Delivery owner live on the Initiative), the Epic in Legacy | `useEngProjectTrackTransitions.js` submit passes `issueKey` from the opened header target |
| `saveSprintReview` `PATCH`, `readSprintReviewValues` `POST`, `fetchSprintReview` `GET` on `/api/eng/sprints/<id>/review` | body `configuration`; GET query with `groupId` | Application storage only (no Jira write). Native `initiative`/`epic` kinds select the configuration's own namespace; derived cells are read-only and never a write target | `usePlanningSprintReview.js` is the one caller and translates table roles to native kinds at that boundary |

The single JSON block is the machine-readable source for paths, symbols, imports, hosts, bindings and class names. Class hooks are the actual bundled suffix-matching selectors; they are an inventory, not permission to duplicate an existing kind. No new class, writer, call site or hook host is implicit.

```json
{
  "version": 1,
  "verifiedOn": "2026-10-13",
  "classHooks": [
    "alert-chip",
    "alert-pill",
    "alerts-panel-summary-pill",
    "cohort-open-jira-button",
    "cohort-selected-chip",
    "component-chip",
    "dependency-pill",
    "eng-filter-status-pill",
    "epic-refresh-button",
    "epic-status-pill",
    "epm-duplicates-fix-button",
    "epm-duplicates-project-chip",
    "epm-project-collapse-all-button",
    "epm-scope-chip",
    "group-gear-button",
    "group-star-button",
    "header-icon-button",
    "issue-type-chip",
    "jira-export-icon-button",
    "mapping-delivery-owner-chip",
    "mapping-parent-chip",
    "mapping-sp-chip",
    "mapping-team-chip",
    "planning-action-button",
    "planning-button",
    "planning-icon-button",
    "planning-review-text-button",
    "product-chip",
    "project-type-btn",
    "remove-btn",
    "scenario-badge",
    "scenario-date-badge",
    "segmented-control-button",
    "selected-team-chip",
    "status-pill",
    "story-requirement-pill",
    "tech-chip",
    "uncheck-button"
  ],
  "hooks": [
    {
      "path": "frontend/src/eng/useEngStatusTransitions.js",
      "symbol": "useEngStatusTransitions",
      "host": "frontend/src/dashboard.jsx",
      "hostSymbol": "App",
      "calls": 1,
      "api": "transitionIssues"
    },
    {
      "path": "frontend/src/eng/useEngPriorityTransitions.js",
      "symbol": "useEngPriorityTransitions",
      "host": "frontend/src/dashboard.jsx",
      "hostSymbol": "App",
      "calls": 1,
      "api": "updateIssuePriorities"
    },
    {
      "path": "frontend/src/eng/useEngProjectTrackTransitions.js",
      "symbol": "useEngProjectTrackTransitions",
      "host": "frontend/src/dashboard.jsx",
      "hostSymbol": "App",
      "calls": 1,
      "api": "updateIssueProjectTrack"
    },
    {
      "path": "frontend/src/eng/useEngIssueFieldEdits.js",
      "symbol": "useEngIssueFieldEdits",
      "host": "frontend/src/dashboard.jsx",
      "hostSymbol": "App",
      "calls": 1,
      "api": "updateIssueField"
    }
  ],
  "apiEffects": [
    {
      "path": "frontend/src/api/jiraIssueApi.js",
      "symbol": "fetchEditableIssueField",
      "effect": "read",
      "owners": [
        "frontend/src/eng/useEngIssueFieldEdits.js"
      ]
    },
    {
      "path": "frontend/src/api/jiraIssueApi.js",
      "symbol": "searchIssueFieldUsers",
      "effect": "read",
      "owners": [
        "frontend/src/eng/useEngIssueFieldEdits.js"
      ]
    },
    {
      "path": "frontend/src/api/jiraIssueApi.js",
      "symbol": "updateIssueField",
      "effect": "jira-write",
      "owners": [
        "frontend/src/eng/useEngIssueFieldEdits.js"
      ]
    },
    {
      "path": "frontend/src/api/jiraIssueApi.js",
      "symbol": "fetchIssueTransitionOptions",
      "effect": "read",
      "owners": [
        "frontend/src/eng/useEngStatusTransitions.js"
      ]
    },
    {
      "path": "frontend/src/api/jiraIssueApi.js",
      "symbol": "transitionIssues",
      "effect": "jira-write",
      "owners": [
        "frontend/src/eng/useEngStatusTransitions.js"
      ]
    },
    {
      "path": "frontend/src/api/jiraIssueApi.js",
      "symbol": "fetchIssuePriorityOptions",
      "effect": "read",
      "owners": [
        "frontend/src/eng/useEngPriorityTransitions.js"
      ]
    },
    {
      "path": "frontend/src/api/jiraIssueApi.js",
      "symbol": "updateIssuePriorities",
      "effect": "jira-write",
      "owners": [
        "frontend/src/eng/useEngPriorityTransitions.js"
      ]
    },
    {
      "path": "frontend/src/api/jiraIssueApi.js",
      "symbol": "fetchIssueProjectTrackOptions",
      "effect": "read",
      "owners": [
        "frontend/src/eng/useEngProjectTrackTransitions.js"
      ]
    },
    {
      "path": "frontend/src/api/jiraIssueApi.js",
      "symbol": "updateIssueProjectTrack",
      "effect": "jira-write",
      "owners": [
        "frontend/src/eng/useEngProjectTrackTransitions.js"
      ]
    },
    {
      "path": "frontend/src/api/jiraIssueApi.js",
      "symbol": "fetchIssueStatusCatalog",
      "effect": "read",
      "owners": [
        "frontend/src/eng/EngBoardView.jsx"
      ]
    },
    {
      "path": "frontend/src/api/capacityApi.js",
      "symbol": "fetchCapacity",
      "effect": "read",
      "owners": [
        "frontend/src/eng/useEngCapacity.js"
      ],
      "aliases": {
        "frontend/src/eng/useEngCapacity.js": "requestCapacity"
      }
    },
    {
      "path": "frontend/src/api/capacityApi.js",
      "symbol": "updateCapacity",
      "effect": "jira-write",
      "owners": [
        "frontend/src/dashboard.jsx",
        "frontend/src/myTeam/useMyTeamCapacityWrite.js"
      ]
    }
  ],
  "components": [
    {
      "path": "frontend/src/issues/StatusTransitionMenu.jsx",
      "symbol": "StatusTransitionMenu"
    },
    {
      "path": "frontend/src/issues/PriorityTransitionMenu.jsx",
      "symbol": "PriorityTransitionMenu"
    },
    {
      "path": "frontend/src/issues/ProjectTrackTransitionMenu.jsx",
      "symbol": "ProjectTrackTransitionMenu"
    },
    {
      "path": "frontend/src/issues/IssuePersonEditor.jsx",
      "symbol": "IssuePersonEditor"
    },
    {
      "path": "frontend/src/issues/IssueSummaryEditor.jsx",
      "symbol": "IssueSummaryEditor"
    },
    {
      "path": "frontend/src/issues/IssueTeamEditor.jsx",
      "symbol": "IssueTeamEditor"
    },
    {
      "path": "frontend/src/issues/StoryPointsEditor.jsx",
      "symbol": "StoryPointsEditor"
    }
  ],
  "status": {
    "component": "frontend/src/issues/StatusTransitionMenu.jsx",
    "handlerProp": "onSubmit",
    "forward": "onSubmit?.(targetStatus, issue)",
    "keyBinding": "issue.key",
    "callSites": [
      {
        "path": "frontend/src/issues/IssueCard.jsx",
        "issues": [
          "task",
          "subtask"
        ],
        "handler": "onSubmitStatusTransition"
      },
      {
        "path": "frontend/src/eng/EpicBlock.jsx",
        "issues": [
          "{ key: epicGroup.key, status: epicStatus, summary: epicTitle }"
        ],
        "handler": "handleSubmitStatusTransition"
      },
      {
        "path": "frontend/src/eng/EngBoardEpicPanel.jsx",
        "issues": [
          "task",
          "{ key: epicKey, summary, status: epic.status }"
        ],
        "handler": "onSubmitStatusTransition"
      },
      {
        "path": "frontend/src/dashboard.jsx",
        "issues": [
          "{ key: row.key, status: row.status, summary: row.summary, storyPoints: row.issue?.fields?.customfield_10004 }"
        ],
        "handler": "handleSubmitStatusTransition"
      }
    ],
    "handlerPath": "frontend/src/dashboard.jsx",
    "handler": "handleSubmitStatusTransition",
    "hook": "useEngStatusTransitions",
    "api": "transitionIssues",
    "hookHost": "frontend/src/dashboard.jsx"
  },
  "bindings": [
    {
      "component": "frontend/src/issues/PriorityTransitionMenu.jsx",
      "symbol": "PriorityTransitionMenu",
      "handler": "onSubmit",
      "hook": "useEngPriorityTransitions",
      "api": "updateIssuePriorities",
      "keyBinding": "issue.key",
      "forward": "onSubmit?.(option.id, issueKey)",
      "callSites": [
        {
          "path": "frontend/src/issues/IssueCard.jsx",
          "issue": "task",
          "handler": "onSubmitPriorityTransition"
        },
        {
          "path": "frontend/src/eng/EpicBlock.jsx",
          "issue": "{ key: epicGroup.key, priority: epicOwnPriority, summary: epicTitle }",
          "handler": "submitPriorityChange"
        },
        {
          "path": "frontend/src/eng/EngBoardEpicPanel.jsx",
          "issue": "issue",
          "handler": "priorityTransitions.submitPriorityChange"
        },
        {
          "path": "frontend/src/dashboard.jsx",
          "issue": "{ key: row.key, priority: row.priority, summary: row.summary }",
          "handler": "submitPriorityChange"
        }
      ],
      "hookHost": "frontend/src/dashboard.jsx"
    },
    {
      "component": "frontend/src/issues/ProjectTrackTransitionMenu.jsx",
      "symbol": "ProjectTrackTransitionMenu",
      "handler": "onSubmit",
      "hook": "useEngProjectTrackTransitions",
      "api": "updateIssueProjectTrack",
      "keyBinding": "epicKey",
      "forward": "onSubmit?.(option.value, epicKey)",
      "callSites": [
        {
          "path": "frontend/src/eng/EpicBlock.jsx",
          "key": "epicGroup.key",
          "handler": "submitProjectTrackChange"
        },
        {
          "path": "frontend/src/eng/EngBoardEpicPanel.jsx",
          "key": "epicKey",
          "handler": "projectTrackTransitions.submitProjectTrackChange"
        },
        {
          "path": "frontend/src/dashboard.jsx",
          "key": "row.key",
          "handler": "submitProjectTrackChange"
        }
      ],
      "hookHost": "frontend/src/dashboard.jsx"
    }
  ],
  "editors": {
    "components": [
      "IssuePersonEditor",
      "IssueSummaryEditor",
      "IssueTeamEditor",
      "StoryPointsEditor"
    ],
    "hook": "useEngIssueFieldEdits",
    "api": "updateIssueField",
    "keyBinding": "activeEditor.issueKey",
    "planningDeliveryOwner": {
      "control": "IssuePersonEditor",
      "path": "frontend/src/dashboard.jsx",
      "handler": "planningEditorProps",
      "key": "row.key",
      "field": "deliveryOwner",
      "rowKind": "epic",
      "writer": "updateIssueField",
      "allowedKeys": ["activeEditor.issueKey"],
      "requiresEditorId": true
    },
    "planningStoryPoints": {
      "control": "StoryPointsEditor",
      "path": "frontend/src/dashboard.jsx",
      "handler": "planningEditorProps",
      "key": "row.key",
      "writer": "updateIssueField",
      "allowedKeys": ["activeEditor.issueKey"],
      "requiresEditorId": true
    },
    "ordinaryAssignee": {
      "control": "IssuePersonEditor",
      "handler": "assigneeProps",
      "writer": "updateIssueField",
      "allowedKeys": ["activeEditor.issueKey"],
      "requiresEditorId": true
    },
    "openSites": [
      {
        "path": "frontend/src/eng/EngBoardEpicCard.jsx",
        "key": "key"
      },
      {
        "path": "frontend/src/issues/IssueCard.jsx",
        "key": "task.key"
      },
      {
        "path": "frontend/src/eng/EpicBlock.jsx",
        "key": "epicGroup.key"
      },
      {
        "path": "frontend/src/eng/EngBoardEpicPanel.jsx",
        "key": "issue.key"
      },
      {
        "path": "frontend/src/eng/EngBoardEpicPanel.jsx",
        "key": "task.key"
      },
      {
        "path": "frontend/src/dashboard.jsx",
        "key": "row.key"
      }
    ],
    "hookHost": "frontend/src/dashboard.jsx",
    "handler": "openEditor/submit"
  },
  "boardDrop": {
    "statusSelection": "resolveBoardDrop uses the destination defaultDropStatus only when mapped and offered by Jira for epicKey",
    "path": "frontend/src/eng/EngBoardView.jsx",
    "symbol": "EngBoardView",
    "handler": "onSubmitStatusTransition",
    "keyBinding": "epicKey",
    "forward": "onSubmitStatusTransition?.(status, { key: epicKey })",
    "hook": "useEngStatusTransitions",
    "hookHost": "frontend/src/dashboard.jsx",
    "api": "transitionIssues",
    "callSites": [
      {
        "path": "frontend/src/eng/EngBoardView.jsx",
        "key": "epicKey",
        "handler": "onSubmitStatusTransition"
      }
    ]
  },
  "capacity": {
    "path": "frontend/src/eng/PlanningTeamCapacityCards.jsx",
    "symbol": "PlanningTeamCapacityCards",
    "host": "frontend/src/dashboard.jsx",
    "handler": "updateCapacityRequest",
    "api": "updateCapacity",
    "keyBinding": "candidate.issueKey",
    "callSites": [
      {
        "path": "frontend/src/eng/PlanningTeamCapacityCards.jsx",
        "handler": "updateCapacityRequest",
        "key": "candidate.issueKey"
      }
    ]
  },
  "capacityReconcilePush": {
    "path": "frontend/src/eng/PlanningTeamCapacityCards.jsx",
    "symbol": "PlanningTeamCapacityCards",
    "host": "frontend/src/dashboard.jsx",
    "handler": "updateCapacityRequest",
    "api": "updateCapacity",
    "keyBinding": "row.candidate.issueKey",
    "pin": "updateCapacityRequest(row.candidate.issueKey,"
  },
  "storedCapacity": {
    "path": "frontend/src/myTeam/useMyTeamStoredCapacity.js",
    "api": "frontend/src/api/assigneeCapacityApi.js",
    "symbols": [
      "readPlannedNumbers",
      "saveAssigneeCapacity"
    ],
    "readPin": "readPlannedNumbers(backendUrl, scope.sprintId, [scope.teamId],",
    "savePin": "saveAssigneeCapacity(backendUrl, scope.sprintId, body,",
    "editor": "frontend/src/myTeam/StoredCapacityEditor.jsx"
  },
  "myTeamLogWork": {
    "path": "frontend/src/myTeam/MyTeamLogWork.jsx",
    "api": "frontend/src/api/myTeamApi.js",
    "symbol": "createMyTeamWorklog",
    "host": "my_team_log_work",
    "featureName": "my_team_log_work",
    "control": "[data-log-work]",
    "allowedKeys": ["draft.issueKey"],
    "body": ["timeSpentSeconds", "started", "issueId", "writeContext", "configuration"],
    "issueIdBinding": "draft.issueId",
    "callPin": "createMyTeamWorklog(draft.backendUrl, draft.issueKey, draft, entry, shouldSend, onDispatch)"
  },
  "myTeamJoin": {
    "path": "frontend/src/myTeam/MyTeamJoinButton.jsx",
    "api": "frontend/src/api/myTeamApi.js",
    "symbol": "joinMyTeam",
    "host": "my_team_join",
    "featureName": "my_team_join",
    "body": [
      "group",
      "team",
      "sprint"
    ],
    "callPin": "joinMyTeam(backendUrl, { groupId, teamId, sprintValue })"
  },
  "myTeamAssign": {
    "path": "frontend/src/myTeam/MyTeamPeople.jsx",
    "hook": "useEngIssueFieldEdits",
    "api": "updateIssueField",
    "field": "assignee",
    "component": "IssuePersonEditor",
    "host": "my_team_people",
    "pins": [
      "issueKey:key,field:\"assignee\",host:ASSIGN_HOST"
    ]
  },
  "myTeamCapacityWrite": {
    "path": "frontend/src/myTeam/useMyTeamCapacityWrite.js",
    "api": "frontend/src/api/capacityApi.js",
    "symbol": "updateCapacity",
    "host": "my_team_capacity",
    "featureName": "my_team",
    "keyBinding": "frozen.issueKey",
    "pin": "updateCapacity(backendUrl, frozen.issueKey,",
    "wired": true
  },
  "myTeamPersonStoryPoints": {
    "path": "frontend/src/myTeam/MyTeamPeople.jsx",
    "hook": "useEngIssueFieldEdits",
    "api": "updateIssueField",
    "field": "storyPoints",
    "component": "StoryPointsEditor",
    "triggerClassName": "task-inline-sp",
    "host": "my_team_people",
    "wired": true,
    "pins": [
      "issueKey:key,field:\"storyPoints\",host:ASSIGN_HOST"
    ]
  },
  "alertRowEditors": {
    "hook": "useEngIssueFieldEdits",
    "api": "updateIssueField",
    "field": "storyPoints",
    "component": "StoryPointsEditor",
    "triggerClassName": "task-inline-sp",
    "wired": true,
    "sites": [
      {
        "path": "frontend/src/eng/EngAlertsPanel.jsx",
        "host": "catch_up_alert",
        "key": "task.key"
      },
      {
        "path": "frontend/src/myTeam/MyTeamAttention.jsx",
        "host": "my_team_attention",
        "key": "item.key"
      }
    ]
  },
  "settingsDraftControls": [
    {
      "control": "[data-reclassify]",
      "path": "frontend/src/settings/AllocationTypeSelector.jsx",
      "callSite": "AllocationTypeSelector",
      "writer": "patch -> setGroupDraft",
      "allowedKeys": ["group.id", "item.value"],
      "field": "allocationTypes[].type",
      "persistence": "Existing shared Department save only"
    }
  ],
  "statusPill": {
    "path": "frontend/src/ui/StatusPill.jsx",
    "symbol": "StatusPill",
    "interactiveOwner": "frontend/src/issues/StatusTransitionMenu.jsx",
    "handlers": [
      "onClick",
      "onPointerEnter",
      "onPointerLeave",
      "onPointerDown"
    ]
  },
  "exemptions": [
    {
      "path": "frontend/src/api/sprintReviewApi.js",
      "reason": "Sprint review snapshots write application storage, not Jira issue fields."
    },
    {
      "path": "frontend/src/api/assigneeCapacityApi.js",
      "reason": "Per-Sprint assignee capacity documents write application storage, not Jira issue fields."
    },
    {
      "path": "frontend/src/api/configApi.js",
      "reason": "Workspace configuration and private preferences are storage writes; their ownership and edit gates remain independent."
    },
    {
      "path": "frontend/src/api/scenarioApi.js",
      "reason": "Draft save, rollback and reload affect application storage. Jira publication remains blocked and needs a separate write contract before enablement."
    },
    {
      "path": "frontend/src/settings/sharedExcludedCapacityToggle.js",
      "symbol": "saveSharedExcludedCapacityToggle",
      "reason": "Epic exclusion persists shared Department capacity configuration through saveGroupsConfig, never Jira status."
    }
  ],
  "classHookMap": [
    {
      "class": "alert-chip",
      "paths": [
        "frontend/src/styles/eng/alerts.css"
      ]
    },
    {
      "class": "alert-pill",
      "paths": [
        "frontend/src/styles/eng/alerts.css"
      ]
    },
    {
      "class": "alerts-panel-summary-pill",
      "paths": [
        "frontend/src/styles/eng/alerts.css"
      ]
    },
    {
      "class": "cohort-open-jira-button",
      "paths": [
        "frontend/src/styles/stats/cohort.css"
      ]
    },
    {
      "class": "cohort-selected-chip",
      "paths": [
        "frontend/src/styles/stats/cohort.css"
      ]
    },
    {
      "class": "component-chip",
      "paths": [
        "frontend/src/styles/settings/group-board.css",
        "frontend/src/styles/settings/group-editor.css",
        "frontend/src/styles/settings/team-groups.css"
      ]
    },
    {
      "class": "dependency-pill",
      "paths": [
        "frontend/src/styles/eng/dependencies.css"
      ]
    },
    {
      "class": "eng-filter-status-pill",
      "paths": [
        "frontend/src/styles/eng/filter-bar.css"
      ]
    },
    {
      "class": "epic-refresh-button",
      "paths": [
        "frontend/src/styles/eng/epics.css"
      ]
    },
    {
      "class": "epic-status-pill",
      "paths": [
        "frontend/src/styles/eng/epics.css"
      ]
    },
    {
      "class": "epm-duplicates-fix-button",
      "paths": [
        "frontend/src/styles/epm/duplicates.css"
      ]
    },
    {
      "class": "epm-duplicates-project-chip",
      "paths": [
        "frontend/src/styles/epm/duplicates.css"
      ]
    },
    {
      "class": "epm-project-collapse-all-button",
      "paths": [
        "frontend/src/styles/epm/project-board.css"
      ]
    },
    {
      "class": "epm-scope-chip",
      "paths": [
        "frontend/src/styles/settings/epm-settings.css",
        "frontend/src/styles/settings/team-groups.css"
      ]
    },
    {
      "class": "group-gear-button",
      "paths": [
        "frontend/src/styles/settings/modal-shell.css",
        "frontend/src/styles/shared/controls.css"
      ]
    },
    {
      "class": "group-star-button",
      "paths": [
        "frontend/src/styles/settings/team-groups.css"
      ]
    },
    {
      "class": "header-icon-button",
      "paths": [
        "frontend/src/styles/shared/controls.css"
      ]
    },
    {
      "class": "issue-type-chip",
      "paths": [
        "frontend/src/styles/settings/jira-fields.css",
        "frontend/src/styles/settings/mapping-preview.css"
      ]
    },
    {
      "class": "jira-export-icon-button",
      "paths": [
        "frontend/src/styles/eng/export.css"
      ]
    },
    {
      "class": "mapping-delivery-owner-chip",
      "paths": [
        "frontend/src/styles/settings/mapping-preview.css"
      ]
    },
    {
      "class": "mapping-parent-chip",
      "paths": [
        "frontend/src/styles/settings/mapping-preview.css"
      ]
    },
    {
      "class": "mapping-sp-chip",
      "paths": [
        "frontend/src/styles/settings/mapping-preview.css"
      ]
    },
    {
      "class": "mapping-team-chip",
      "paths": [
        "frontend/src/styles/settings/mapping-preview.css"
      ]
    },
    {
      "class": "planning-action-button",
      "paths": [
        "frontend/src/styles/eng/planning-review-table.css",
        "frontend/src/styles/planning/actions.css"
      ]
    },
    {
      "class": "planning-button",
      "paths": [
        "frontend/src/styles/stats/summary.css"
      ]
    },
    {
      "class": "planning-icon-button",
      "paths": [
        "frontend/src/styles/planning/actions.css"
      ]
    },
    {
      "class": "planning-review-text-button",
      "paths": [
        "frontend/src/styles/eng/planning-review-table.css"
      ]
    },
    {
      "class": "product-chip",
      "paths": [
        "frontend/src/styles/settings/jira-fields.css"
      ]
    },
    {
      "class": "project-type-btn",
      "paths": [
        "frontend/src/styles/settings/jira-fields.css"
      ]
    },
    {
      "class": "remove-btn",
      "paths": [
        "frontend/src/styles/settings/epm-settings.css",
        "frontend/src/styles/settings/group-board.css",
        "frontend/src/styles/settings/group-editor.css",
        "frontend/src/styles/settings/team-groups.css"
      ]
    },
    {
      "class": "scenario-badge",
      "paths": [
        "frontend/src/styles/scenario/timeline.css"
      ]
    },
    {
      "class": "scenario-date-badge",
      "paths": [
        "frontend/src/styles/scenario/timeline.css"
      ]
    },
    {
      "class": "segmented-control-button",
      "paths": [
        "frontend/src/styles/shared/controls.css",
        "frontend/src/styles/shared/header.css",
        "frontend/src/styles/stats/shell.css"
      ]
    },
    {
      "class": "selected-team-chip",
      "paths": [
        "frontend/src/styles/settings/group-editor.css",
        "frontend/src/styles/settings/jira-fields.css",
        "frontend/src/styles/settings/mapping-preview.css",
        "frontend/src/styles/settings/team-groups.css"
      ]
    },
    {
      "class": "status-pill",
      "paths": [
        "frontend/src/styles/eng/board.css",
        "frontend/src/styles/eng/planning-review-table.css",
        "frontend/src/styles/eng/status-transitions.css"
      ]
    },
    {
      "class": "story-requirement-pill",
      "paths": [
        "frontend/src/styles/eng/issues.css"
      ]
    },
    {
      "class": "tech-chip",
      "paths": [
        "frontend/src/styles/settings/jira-fields.css"
      ]
    },
    {
      "class": "uncheck-button",
      "paths": [
        "frontend/src/styles/planning/stat-cards.css"
      ]
    }
  ]
}
```

## Adding an element or write

1. Find its kind above and reuse its primitive, class and hover vocabulary. Stop for review before introducing another class for the same kind.
2. For a write, record the component, handler, owning hook/host, effect, call site and exact own-key binding in this registry; add a source pin and synthetic own-key test before connecting it.
3. Preserve selected, disabled, pending, touch and auth-expired behavior. Keep components presentational and production writers non-injectable.
4. Generate and inspect the CSS baseline with `node scripts/generate_design_system_baseline.cjs`. Font-family, font-size, radius and suffix-class changes need a reasoned review; the generator creates allowances only when no baseline exists and thereafter rejects additions or changed grandfathered values, allowing only stale removals. Duplicate selectors and nested contexts retain separate identities.
5. Run the write guards and CSS ratchets, rebuild, and use settled per-control Playwright geometry and screenshots for any visible hover or layout change. Existing mutation analytics stay unchanged; Parts 1 and 2 are covered by the No-Event Allowlist.

Checks: [write contract guards](../tests/test_design_system_write_contract.js), [CSS ratchets](../tests/test_design_system_ratchets.js), [status binding tests](../tests/test_design_system_status_binding.js), [runtime matrix](../tests/ui/design_system_status_contract.spec.js). CSS baselines preserve exact values and property identities (`text-transform` is not `transform`); existing option/queue iteration is valid and never widens mutation targets.
