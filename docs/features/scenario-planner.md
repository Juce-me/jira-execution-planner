# Scenario Planner

The Scenario Planner builds a quarter timeline from Jira data so users can inspect sequencing, capacity pressure, and dependency risk before changing plans.

Existing actions use the shared [hover vocabulary](../design-system.md): ordinary actions shade within their bounds and gain a ring, selected toggles keep their fill, clickable section headings and inline Exit underline. Lane labels retain their approved blue hover tint and an inset ring so existing green/red status text keeps its meaning and contrast. Resting typography, focus paint, bar/readout behavior, disabled locks and tap actions stay unchanged. This presentation migration adds no planning or Jira publication authority.

## Where It Lives

Scenario is a surface of the EPM view, not an ENG mode. In the EPM header a **Projects | Scenario** switch (`EpmSurfaceControl`, the shared `SegmentedControl` with its `eng-mode-control` class; state `epmSurface`) chooses the surface, and the header keeps the Sprint, Group and Team controls of the other views. The ENG mode control no longer has a Scenario segment, and a share link never opens Scenario (see [Shareable view links](shareable-view-links.md)).

The switch is enabled when the workspace is configured, the Sprint catalog has validated, a non-completed Sprint is selected and the active Department has Team ids; otherwise the Scenario option is disabled and its reason is shown (see Department Teams Requirement). On Scenario the Project picker, sub-goal controls, Sort, state tabs and collapse-all are hidden, and the header does not move when you switch surfaces. While Scenario is shown, EPM data reads (`/api/epm/projects*`) pause; Projects loads them again when you return. Header Refresh on Scenario reruns the Scenario with the same inputs, and a Department save from Settings reruns it once (a dirty draft keeps its overrides and refuses the rerun with the existing message). A saved EPM view that held Scenario reopens on Projects after a normal page load; only sign-in navigation and connection recovery restore Scenario, as below.

Page analytics report `epm/scenario` for the surface and one `select_content` event (`content_type=epm_surface`) per switch change; the Scenario freshness surface id is `epm_scenario` and it has no source checks, so no freshness readout shows there ([analytics taxonomy](../README_ANALYTICS.md)).

## When EPM Access Is Lost

Opening Scenario needs the EPM view to be visible to the user; this is a UI gate only. If Home access is lost while Scenario is open and the draft is clean, the app returns to ENG. If the draft is dirty it is held: Scenario stays mounted, a notice (kind `epm_access_hold`) says "EPM access was lost. Your unsaved Scenario changes are still here. Save or discard them to continue." with **Save** (offered only when the draft can be saved) and **Discard**, and the Projects segment is disabled meanwhile. The hold clears by itself when access returns, or after Save or Discard when the app leaves EPM. Nothing is dropped silently.

## Sign-in And Recovery

After a 401 the auth-resume capsule restores the view (EPM Scenario reopens) and a dirty draft is carried through sign-in: when a draft is dirty, the capture also writes it into the connection-recovery capsule, which bootstrap already consumes after sign-in (decision D8 of [the Scenario-in-EPM plan](../plans/DONE-scenario-planner-in-epm-view.md), executed 2026-12-07). If that write fails (storage blocked or the capsule too large) the capture reports failure and the sign-in gate does not leave the page silently. If EPM access is denied after sign-in the existing blocked-scope notice and recovery copy apply. The connection-recovery capsule (backend outage, expired perimeter session, and now sign-in) preserves dirty overrides and recomputes after exact Sprint and Group restoration. A capsule written by an older bundle with ENG mode `scenario` is mapped on restore: EPM access available opens EPM Scenario, unavailable opens ENG Catch Up with the blocked-scope notice, and a completed Sprint opens Catch Up.

## Who Can Use It

Every signed-in workspace user can use Scenario Planner; there is no access switch. The Scenario routes (`/api/scenario*`, including drafts and overrides) require the signed-in user's OAuth session and the existing CSRF headers (`POST /api/scenario` needs `X-Requested-With`; draft writes also need the single-use token). Reaching Scenario in the UI needs the EPM view, which is a UI gate only: the server does not check EPM access. Jira write-back stays blocked (`403 jira_writeback_gate_blocked`). The former workspace switch (`scenarioPlanner.enabledForEveryone`, `/api/scenario-access/config`, `scenarioPlannerForEveryone` in `/api/config`) is removed; a stale browser bundle that still posts the old path gets `501 route_not_oauth_ready`, and a legacy `scenarioPlanner` key left in a stored workspace configuration is never read or validated and disappears with the next administrator section save.

## Department Teams Requirement

Scenario runs on the Department's configured Team ids and never sends an empty Team list: with "All teams" it posts exactly the active Department's Team ids, and it never falls back to Teams derived from loaded tasks for a Department that has configured Teams. A Department with no configured Teams (a Component-only or Allocation-only Department, which still exists elsewhere in the app) cannot run Scenario in the EPM view: the Projects | Scenario control's Scenario option is disabled with the reason and the action "Add Teams to this Department in Settings", and no request is sent. Global enforcement of "a Department has at least one Team" is a separate, open operator decision (D7 of [the Scenario-in-EPM plan](../plans/DONE-scenario-planner-in-epm-view.md)).

## What It Uses

- sprint-scoped Jira work
- team capacity data
- dependency links
- story points
- optional saved overrides

## What It Shows

- per-issue start and end dates
- critical path
- slack
- bottleneck lanes
- late items
- unschedulable work

The planner can render lanes by:
- team
- parent (Epic in Legacy, Initiative in the new model)
- assignee

## Scheduling Model

The planner schedules work by:
- respecting dependency order first
- then prioritizing higher-priority work
- then preferring larger story-point items when multiple items are ready

Blocked relationships are treated as prerequisites, so blocked work does not run in parallel with its blockers.

Assignee lanes are single-threaded, which means one assignee can only execute one item at a time in that view.

Planner assumption:
- `1 SP = 2 working weeks`

## Editing

Edit mode is for interactive rescheduling.

Users can:
- drag bars to new date ranges
- undo and redo changes
- save and reload drafts
- discard overrides and return to computed dates

Behavior details:
- dragging snaps to day boundaries
- date-source badges show whether a bar comes from Jira data or a manual override
- dependency violations are highlighted in red
- assignee overlap conflicts update as bars move
- edit mode forces Assignee lane view

## Missing or Partial Data

The planner surfaces incomplete scheduling inputs instead of hiding them.

Examples:
- missing story points
- missing dependencies
- issues that cannot be scheduled safely

Dependency neighbors are also included as context items so cross-epic relationships stay visible even when the main focus is narrower.

## Drafts And Overrides

Scenario Planner saves manual planning experiments as draft history. In DB-backed mode, each scope has one active draft and an immutable version list. A save creates a new `versionNumber` and advances `draftRevision`; rollback creates another version from an older snapshot instead of mutating prior history.

API behavior in DB-backed mode:
- `GET /api/scenario/drafts?scope_key=<sprint_id>:<group_id>` returns the active draft, version list, and `storage: "db"`; a new-model draft uses `<configuration_id>:<sprint_id>:<group_id>` (see Quarterly project configurations)
- `POST /api/scenario/drafts` saves a draft for that scope; updates must send the current `baseDraftRevision`
- `GET /api/scenario/drafts/<draftId>/versions/<versionNumber>` returns one historical version
- `POST /api/scenario/drafts/<draftId>/rollback` creates a new active version from `targetVersionNumber` and requires `baseDraftRevision`
- conflict responses return `conflict.receivedBaseDraftRevision`, `conflict.currentDraftRevision`, `conflict.currentVersionNumber`, the current active draft, and the version list

Legacy alias behavior:
- `GET /api/scenario/overrides?scope_key=<sprint_id>:<group_id>` remains a read alias; in DB-backed mode it reads the active DB draft and includes `activeDraft`, `versions`, and `storage: "db"`
- `POST /api/scenario/overrides` remains the JSON fallback save endpoint only when DB-backed storage is disabled
- in DB-backed mode, `POST /api/scenario/overrides` does not write; callers must use `POST /api/scenario/drafts`

When DB-backed storage is disabled, the legacy JSON fallback still persists overrides in `scenario-overrides.json`.

This allows users to preserve manual planning experiments without changing Jira itself. Scenario drafts are local planner state only: they do not write to Jira, do not write to Home/Townsquare, and do not own group membership.

The #251 automatic-return integration checks ENG scope only. It does not run the Scenario, reload a draft from Jira, save or roll back history. Edit mode, dirty drafts, drag locks, pending history actions and conflicts defer the check. Collaboration events, presence and lock renewal retain their existing owners while the tab is blurred. This Task 9 checkpoint is still under verification; see [return behavior and remaining gates](eng-workflows.md#return-after-an-absence).

## Technical Rules

This section captures the implementation-level invariants behind the planner.

### Data Flow

```
User Selection → /api/scenario → Scheduler → Timeline Rendering
```

1. **User** selects sprint + teams in UI
2. **Frontend** calls `POST /api/scenario` with:
   - `config.anchor_date`: TODAY (if Active Sprint), else null
   - `config.lane_mode`: "team" | "assignee" | "epic"
   - `filters.sprint`: Sprint label
   - `filters.teams`: Team IDs
3. **Backend** scheduler (`planning/scheduler.py`) computes:
   - `start_date` and `end_date` for each issue (ISO date strings)
   - Respects `anchor_date` for non-done tasks
   - Respects dependencies (dependents start after prerequisites)
4. **Frontend** renders timeline using scheduled dates

### Scheduling Rules

#### Anchor Date (Active Sprint)

For Active Sprint, non-done tasks (`Accepted`, `To Do`, `Blocked`, and similar states) must start on or after today.

Implementation reference in `planning/scheduler.py`:

```python
status = normalize_status(issue.status)
min_start_week = anchor_week if status not in DONE_STATUSES and status not in IN_PROGRESS_STATUSES else 0.0
start_week = max(dep_end, assignee_ready, min_start_week)
```

Status behavior:
- **Done**: `{"done", "killed", "incomplete"}` stay anchored at sprint start
- **In Progress**: `{"in progress", "in review", "in dev"}` can center around today while still respecting dependencies
- **Todo-like**: `"accepted"`, `"to do"`, `"blocked"` and other non-terminal/non-in-progress states anchor to today or later

`"accepted"` is intentionally treated as TODO, not as done.

#### Dependencies

Dependent tasks must start after prerequisite tasks end.

Implementation reference in `planning/scheduler.py`:

```python
dep_end = 0.0
for dep in dependency_keys.get(key, []):
    dep_issue = scheduled.get(dep)
    if dep_issue and dep_issue.duration_weeks is not None:
        dep_end = max(dep_end, dep_issue.duration_weeks + (dep_issue.start_date - config.start_date).days / 7.0)

start_week = max(dep_end, slot_ready, min_start_week)
```

This is what creates the left-to-right “water flow” dependency behavior in the timeline.

#### Unscheduled Issues

Issues without story points or with missing dependencies cannot be safely scheduled.

Typical handling:
- `scheduled_reason = "missing_story_points"`
- `scheduled_reason = "missing_dependency"`
- `start_date = None`, `end_date = None`

The frontend renders these as unscheduled items rather than hiding them.

### Timeline Rendering Rules

#### Date Parsing

Backend dates (`YYYY-MM-DD`) must parse as local dates without timezone shifting.

Implementation reference in `frontend/src/dashboard.jsx`:

```javascript
const parseScenarioDate = (value) => {
    if (!value) return null;
    return new Date(`${value}T00:00:00`);
};
```

Using local midnight avoids day-shift bugs.

#### Bar Positioning

Timeline bars must use scheduled `start` and `end` values from the scenario API response, not raw Jira dates.

Implementation reference in `frontend/src/dashboard.jsx`:

```javascript
const start = parseScenarioDate(issue.start);
const end = parseScenarioDate(issue.end);

const startRatio = Math.max(0, (start - scenarioViewStart) / totalMs);
const endRatio = Math.min(1, (end - scenarioViewStart) / totalMs);
const xStart = startRatio * scenarioLayout.width;
const xEnd = Math.max(xStart + 6, endRatio * scenarioLayout.width);
```

Changing the view range during focus mode is fine because positions are still derived from scheduled dates.

#### Dependency Edges

Edges should render only when endpoints are available in the visible or fallback geometry.

Implementation reference in `frontend/src/dashboard.jsx`:

```javascript
const fromVisible = visibleKeys.has(edge.from);
const toVisible = visibleKeys.has(edge.to);
if (!fromVisible && !toVisible) return;

const fromRect = visibleRects.get(edge.from) || getFallbackRect(edge.from);
const toRect = visibleRects.get(edge.to) || getFallbackRect(edge.to);
if (!fromRect || !toRect) return;
```

This prevents edges from pointing at invalid coordinates when issues are filtered out or unavailable.

### Focus Mode Rules

When focusing on an epic, the planner should show:
1. Issues in that epic
2. Direct upstream/downstream dependency neighbors of those issues
3. Edges between the still-visible issues only

Focus mode changes visibility and highlighting, but it does not change the underlying scheduled bar positions.

### Test Coverage

Key regression coverage lives in:
- `tests/test_scenario_drafts_db.py`
- `tests/test_scenario_draft_routes.py`
- `tests/test_scenario_draft_security_source_guards.py`
- `tests/test_scheduler_active_sprint_anchor.py`
- `tests/test_date_parsing.py`
- `tests/test_scenario_access_removal.py`
- `tests/test_epm_surface_availability.js`
- `tests/test_dashboard_epm_surface_flags.js`
- `tests/ui/epm_scenario_surface.spec.js` (surface, header geometry, hold, capsules, paused EPM reads)
- `tests/ui/scenario_initiative_lane.spec.js`

These tests cover DB draft migrations and persistence, draft route auth, removal of the access switch and legacy alias behavior, the EPM surface control and its availability reasons, source guards against Jira/Home write paths, active-sprint anchoring, dependency ordering, valid scheduled dates, and timezone-safe parsing.

### Common Pitfalls

Do not use raw Jira dates for timeline positioning:

```javascript
const start = new Date(issue.fields.created); // wrong
```

Use scheduled dates from `/api/scenario`:

```javascript
const start = parseScenarioDate(issue.start); // correct
```

Do not assume every issue has a scheduled range:

```javascript
const xStart = (issue.start - viewStart) / totalMs * width; // wrong if null
```

Guard null dates and render unscheduled items explicitly:

```javascript
if (!issue.start || !issue.end) {
    return;
}
const start = parseScenarioDate(issue.start);
```

Do not render dependency edges if endpoint geometry is missing:

```javascript
const fromRect = visibleRects.get(edge.from);
const toRect = visibleRects.get(edge.to);
```

Use guarded fallback rectangles instead:

```javascript
const fromRect = visibleRects.get(edge.from) || getFallbackRect(edge.from);
const toRect = visibleRects.get(edge.to) || getFallbackRect(edge.to);
if (!fromRect || !toRect) return;
```

## Quarterly project configurations

Scenario history, save, reload and rollback are not rebuilt for the quarterly work structure. After promotion `POST /api/scenario` and a draft reload admit `filters.sprint` through its saved source and run for a complete configuration of either model, using its captured fields and scope; an unknown or unresolved source answers `409 scenario_not_supported` and an incomplete one its own `409` (`configuration_incomplete`, `sprint_catalog_mismatch` and the other work-request codes) before the planner or any Jira query.

In the new model (`rnd_2027`) Epics are the scheduled items and Initiatives their grouping parents: the source JQL uses the configuration's projects, its planning issue type id, and its mapped Sprint and Team fields (`cf[N]`); no Epic Link field is requested. Story Points come from the configured Story Points field, the Team from the configured Team field, dependencies are the Epics' own block/depend issue links, and `excluded_capacity_epics` matches the parent key, so exclusion applies at Initiative level. `sp_to_weeks` stays `2.0`. The parent lane toggle and the no-parent lane read `Initiative`/`No Initiative` (Legacy keeps `Epic`/`No Epic`), and the tooltip formats the Story Points value without a field id.

Drafts are namespaced by configuration. Legacy drafts keep `<sprint_id>:<group_id>` and their stored scope unchanged. A new-model draft uses `<configuration_id>:<sprint_id>:<group_id>` and its stored scope carries `configurationId`; `POST /api/scenario/drafts` re-resolves that claim through the scope's Sprint and refuses a claim the source does not resolve to, a key outside the configuration's namespace, or a save that would change an existing draft's configuration, with `409 scenario_configuration_mismatch`. A reload resolves the stored Sprint (`sprintId` for new-model drafts) and refuses with the same code when it now belongs to another configuration than the draft's, before the planner runs. No migration is needed (`scope_key` is `String(255)`).

A request that names a `quarter`/`configurationId` is checked by the same gate on the stored-draft routes; stored Legacy drafts, presence, locks and preview keep their current rights, actual writeback stays blocked and the legacy override POST stays unreachable in DB/OAuth.
