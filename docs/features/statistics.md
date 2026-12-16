# Statistics

The Statistics panel summarizes sprint execution and epic flow for the currently selected scope.

It is available for future, active, and completed sprints. Teams and Priority show the data available for the selected sprint; range-backed views retain their own Start Sprint and End Sprint selectors. Changing the header Sprint to a future sprint keeps Statistics open. Sign-in recovery preserves Statistics for future sprints too.

Hover uses the shared [design-system vocabulary](../design-system.md): ordinary actions use the overlay and ring; selected cohort and graph controls keep their selected colors and meaningful elevation with a separate ring; icons use circles and text links underline. Graph headings and notes remain readable on the composed hover fill without changing resting typography. Chart segment fills, legend isolation/dimming, strip feedback and contained pointer readouts retain their existing behavior. The existing muted-detail and excluded-Epic dimming contrast debt remains separate palette scope.

Use the current UI names when translating older meeting language: **Burndown** is the remaining-work chart; **Lead Times** contains the cohort heatmap and open/completed Epic views; **Excluded Capacity** reports configured excluded work; **Mono vs Cross** reports whether Epic work spans teams; and **Project Track** contains the Epic-mode assignee view and Team-mode team view.

## Views

### Teams

Shows delivery split by team, including product vs tech work.

Use it when you want to see how much work each team delivered and how that delivery is distributed.

### Priority

Shows done vs incomplete work grouped by priority instead of by team.

Use it when you want to understand delivery mix and whether high-priority work is closing as expected.

### Burndown

Shows the remaining open work across the sprint as a team-stacked area chart.

Behavior:
- opening Burndown triggers an on-demand changelog fetch
- start = stories already present on sprint start day
- added = stories created after sprint start
- closed = stories that reach `Done`, `Killed`, or `Incomplete`
- remaining = open stories still left on each day

It also supports:
- assignee filtering
- weekly split lines
- a today marker
- a shaded future region after today

### Lead Times

Shows epic cohorts and lead times for a selected set of Epics. A **Mode** dropdown (first control) chooses which Epics the view is built from; exactly one selection control follows it, then the shared filters (Group By, Project, Exclude, status chips). There is no Assignee filter.

| Mode | Selection control | Epics |
| --- | --- | --- |
| **Created** (default) | **Created quarter** start and end | Epics created within the quarter range, open or closed, matching the Department's Teams or Components |
| **Closed** | **Closed quarter** start and end | Epics whose terminal date falls within the quarter range |
| **Last N** | **Number of epics** (30, 50 or 60) | The newest N closed Epics, counted after the filters |

Created mode is unchanged: its request, its data, its cache and its parts behave as before this change; the **Quarter** label is now **Created quarter**.

Main parts:
- cohort heatmap by created period and elapsed period; its hover detail renders above the graph panel
- longest-open epics view (Created mode only)
- Completed Epics list with load more, and a Jira link
- filters for project, grouping mode, and status

`Postponed` is treated as terminal rather than open in Created mode.

#### Closed and Last N

- **Closed Epic** means status Done, Killed or Incomplete. Postponed Epics are excluded entirely from both closed modes, including a saved Postponed status toggle; the status chips show only Done, Killed and Incomplete there. The terminal date is Jira `resolutiondate`, falling back to the changelog for a closed Epic without one (the closed modes read the full changelog for that fallback).
- **Scope** is the Board's exact-Component scope, with no Team matching. A Department with no Components falls back to its Teams; one with neither shows `Scope: none configured (no Components or Teams)` and sends no Jira search. The scope is stated above the chart (`Scope: Components` or `Scope: Teams (no Components configured)`). A scope too large for one Jira search is a 400 that the panel shows as an error, never a silent shortfall.
- **Last N** asks the server for a bounded window of the most recently closed Epics (200 by default, set with `EPIC_COHORT_LAST_N_WINDOW`, never below 60), then applies the Project, Exclude and status filters in the browser and keeps the newest N by closing day, then Epic key. Changing N or a filter never refetches. When the server window was full and the filters leave fewer than N Epics in it, the panel says `Showing X of N` and names the window; when the window was not full, fewer than N simply means fewer closed Epics exist in scope, and no note is shown.
- **Hidden parts:** the closed modes show no Open Epics list, no Workflow Status card and no Open column in the heatmap.
- **Overflow column:** an Epic that took longer to close than the grid's column budget lands in a trailing `Q+12+` (Quarter grouping) or `M+24+` (Month grouping) column instead of vanishing.
- **Jira link:** the Completed Epics link in the closed modes lists exactly the Epics the chart lists (`key in (...)`, up to 250 keys); above 250 the link is omitted and a note says why.
- Mode, each mode's own selection and the Last N count are saved per Department group and can be shared in a link (see [Shareable view links](shareable-view-links.md)). The link also carries the Project, the Exclude boxes, the status chips that are on and Group By, so the recipient lands on the same filtered chart.
- A saved or shared Project is kept until the Epics for the current Mode and range have loaded; it falls back to All Projects only when those Epics contain no such Project.
- **After promotion to quarterly project configurations**, every dated read resolves its configuration from the viewed quarter, never from a global default. A Sprint-name period (`/api/stats`, burnout) uses that quarter name; `sprintIds` are admitted through their own configuration's source and fetched per era; Created and Closed ranges are split at configuration boundaries and merged, and a period whose configuration is incomplete is reported in `meta.unavailablePeriods` (or `409 configuration_incomplete` when nothing is available), never as zero work. **Last N** sends `{mode:"last_n", quarter, configurationId, configurationRevision, ...}` with no `startQuarter`/`endQuarter`: the quarter only selects the one configuration (Legacy Epics or DELIVERY Initiatives) and is not a date or Sprint filter, so choosing another quarter inside the same configuration reuses the fetched window and crossing an era or revision starts a new one. In the new model Components and Teams are matched on the Epic leaves and the Initiatives that own a matching Epic are ranked by their own close dates. Project Track phase durations by key need the selected quarter/configuration. Errors: `400 invalid_quarter` / `invalid_configuration_id`, `409 configuration_required`, `configuration_scope_changed`, `configuration_incomplete`, `sprint_catalog_mismatch`.

### Excluded Capacity

Shows story-point-based Excluded Capacity analytics for the selected ENG scope.

Main parts:
- **Effort Split**: selected sprint-range horizontal bars by team, split into Excluded Capacity, Tech, and Product story points
- Excluded Capacity trend: selected sprint-range line chart by team or group
- Excluded Epics filter: controls which configured excluded epics count as Excluded Capacity

The Effort Split chart and Excluded Capacity trend both use the Start Sprint and End Sprint controls inside the Statistics panel.

Range loading (shared by Excluded Capacity, Mono vs Cross and Project Track): each Sprint is read with its own quarter, so every quarter of a multi-quarter range in one configuration loads. A Sprint that does not load is a gap in every chart and table, never a zero; one note lists the unavailable periods and gives one sentence per Sprint with the next step for the viewer (first `Refresh tasks and sprints from Jira` in the header, then an administrator's Refresh Sprint values for that configuration, finishing its setup, narrowing the range, or contacting support). A partially loaded range is not cached, so returning to it reads the missing Sprints again. When the Department's Excluded capacity (or Ad Hoc) keys are not of the parent type a configuration groups by (Legacy Epics, DELIVERY Initiatives), a sentence says that nothing is excluded in its Sprints and how to add the right keys; if the keys could not be checked it says so.

Ranges across configurations (after promotion): the Start Sprint and End Sprint pickers also offer the other configurations' Sprints. Their catalogs are read once when a range view first opens (not at startup and not in Lead Times) and kept until the header Refresh; while that read is pending a saved or shared range Sprint of another configuration is kept, not reset. A Sprint of the viewed configuration is read with its own quarter; a Sprint of another configuration is read with no configuration selector, and the server admits it by id. Story Points are summed as recorded: a Legacy leaf is a Story, a DELIVERY leaf is an Epic. A crossing range names both eras in its scope line (for example `Range 2026Q4 · Legacy → 2027Q2 · DELIVERY · Stories / Epics grouped by Epic / Initiative`), adds one note naming where each configuration's Sprints start and end, and draws a dashed divider at the boundary in the Excluded Capacity, Mono vs Cross Team Cross Share and Project Track per-Sprint charts; a range wholly inside another configuration uses that configuration's words, without note or divider. Effort Split shows No Allocation, and the No Allocation Share card, whenever the range holds DELIVERY work, whichever quarter the header shows. Project Track asks each configuration for its own phase durations. The same range gives the same numbers from either header quarter.

### Mono vs Cross

Shows how much scoped Epic work stays within one Team versus spanning multiple Teams over the selected sprint range. An Epic/sprint bucket is **Cross** when that Epic has Stories from more than one Team in the same sprint; otherwise it is mono-team.

Summary cards:
- **Cross Epic SP**: Story points in multi-Team Epic/sprint buckets
- **Total SP**: all scoped Story points attached to Epic/sprint buckets
- **Cross Share**: Cross Epic SP divided by Total SP

Main parts:
- **Cross-Team Epic Footprint** shows the overall and per-sprint Cross SP, Total SP, and percentage.
- **Team Cross Share** is a per-sprint, per-Team line graph. Its percentage is team cross SP / total team story points in that sprint.

This view uses the same Start Sprint and End Sprint range as Excluded Capacity and Project Track. It describes aggregate Epic/Team allocation; it does not claim per-task hover details. A scope line names what is grouped (`<children> grouped by <parent>`), a Range card shows how many Sprints of the range loaded, unloaded Sprints read `Unavailable`, and a sentence counts Stories without a parent in the loaded Sprints when they are included.

### Project Track

Shows story points by Project Track (the Jira `Project Track[Dropdown]` custom field, e.g. `Flexible`/`Committed`) for the selected sprint range. Stories with no track on their parent epic fall into a `No track` bucket. In Epic mode, Epics in `Done`, `Killed`, or `Incomplete` are excluded from every section. In Team mode, every Epic in the range counts whatever its status, so totals do not shrink as Epics close; only Killed work is excluded (stories whose own status is `Killed` and stories under a `Killed` Epic).

Filter bar (drives every section, no separate fetch):
- **Start Sprint** / **End Sprint** — same sprint-range state as Excluded Capacity
- **Capacity side** — `Product` (default), `Tech`, or `Tech + Product`
- **Exclude Ad Hoc** / **Exclude Excluded Capacity** — checkboxes, both off (included) by default
- **Mode** — `Epic` (default) or `Team`

A mode title (`EPIC MODE` / `TEAM MODE`) renders under the filter bar. Mode switches both the aggregation unit and the breakdown dimension:
- **Epic mode**: SP aggregated per epic (each epic's full SP lands in its dominant sprint — the in-range sprint holding the largest share of that epic's points); breakdown is **by assignee**.
- **Team mode**: SP aggregated per story (each story counts in its own sprint); breakdown is **by team**. The totals bar, per-sprint chart, and By team rows share the Team-mode scope above.

Main parts:
- **Totals bar**: one horizontal stacked bar of SP by track, aggregated over the whole selected sprint range, with a value label on each segment. Hidden in Team mode when the header Teams scope contains exactly one team (including a one-team Department's All Teams scope), because its By team row already shows the same total. Multiple selected teams retain the summary even if only one has Story Points. The bars carry the track names, so there is no separate track legend.
- **Per-sprint chart**: one vertical stacked bar per sprint in range, split by track (hidden when the range is a single sprint).
- **By assignee / By team breakdown**: one horizontal stacked bar per assignee (Epic mode) or team (Team mode), split by track, each segment value-labelled. In Epic mode, selecting an assignee's `No track` segment opens those epics in Jira.
- **Story-status strips** (Team mode only, #262): a thin 7px strip under every track segment of the visible totals bar and each By team row, aligned to that segment. It splits the track's SP by each Story's own status, weighted by its Story Points; Project Track remains inherited from the parent Epic. The Department's ENG Board supplies column order, colours, and status ownership (exact Story status match; the first column wins a status listed twice; an unlisted or missing status lands in the first column). A Department without a configured Board uses the Board composer's default To Do / In Progress / Done columns built from observed Story statuses. Stories without a parent Epic use their own status column too, within `No track`. Strips have no labels and no click action: hovering or focusing one shows the team, the track total, and every column's SP (including `0 SP` columns). Every strip sums to its track segment's SP.
- **Time in Project Track phase** (Epic mode only): for each in-scope epic, days spent in each track state (`No track` → `Flexible` → `Committed`, derived from Jira changelog), each phase segment value-labelled in days, plus an aggregate summary (avg days to first track, avg days to Committed). Epic names link to Jira. If the epic set is capped server-side, a truncation notice is shown instead of silently dropping epics.

## Lead Time Definition

The definition below applies to every mode; the closed modes list only closed Epics.

Each epic gets a `leadTimeDays` value.

- terminal epic: `terminal date - created date`
- open epic: `today - created date`

Terminal date source:
- first choice: Jira `resolutiondate`
- fallback: first terminal transition found in changelog history when the epic is already terminal but `resolutiondate` is missing

The dashboard shows:
- **Avg Lead Time**: arithmetic mean of terminal epics with numeric lead time
- **Median Lead Time**: middle terminal lead time after sorting, or the average of the two middle values when there is an even count

Open epics are useful for cohort/open-epic displays, but they are excluded from the Avg and Median Lead Time summary cards.

In a promoted workspace with Legacy and DELIVERY configurations, an Epic and an Initiative joined by a native Jira `Relates` link form one **lineage** and count as one piece of work (see [Related Legacy and DELIVERY work](#related-legacy-and-delivery-work)): the lead time runs from the earliest created date across the pair to the DELIVERY item's terminal date, or to today while it is open. If the DELIVERY item is Killed, Incomplete or Postponed while a Legacy member is Done, the pair counts as Done, ending at the latest Legacy Done date.

## Related Legacy and DELIVERY work

A related pair is made in Jira by people; the app never creates or edits the link. Only `Relates` links at matching levels count (Legacy Epic with DELIVERY Initiative for Lead Times and parent grouping; Legacy Story with DELIVERY Epic for the Sprint views), and a project that sits in both configurations is skipped. A Legacy item whose work moved is never counted as closed work while its related DELIVERY item is open.

| View | Counting rule |
| --- | --- |
| Lead Times (Created, Closed, Last N) | One row per lineage, shown as the DELIVERY item with ` · from <Legacy key>` (or `from <n> Legacy <Epics>`). Created mode places it by the earliest created date, Closed and Last N by the DELIVERY terminal date. The Project filter matches any member's project; Exclude and Ad Hoc hide the row when any member is excluded or Ad Hoc. |
| One note under the scope line | `<n> Initiatives include their earlier Legacy history.` for rows on display; `<n> Legacy Epics are related to more than one DELIVERY Initiative and are counted as open until one is kept.` for held-back rows; `Couldn't read the Legacy history of <n> Initiatives.` when a related item could not be read. Each sentence appears only when its count is non-zero. |
| Held-back rule | A closed Legacy Epic related to several DELIVERY Initiatives merges with none of them and counts as open (open bar, no terminal date) until one Relates link is kept in Jira. |
| Per-Sprint views (Excluded Capacity trend, Mono vs Cross, Team Cross Share) | Each member counts in its own Sprint, as a rolled-over Story does; two members of one lineage in the same Sprint count once, even when their parents are not linked. Mono vs Cross groups Epics by the DELIVERY Initiative. |
| Range-once views (Effort Split, Project Track Sprint series, Breakdown and column split) | One member per lineage, placed by the earliest in-range member, with its own Story Points (a missing value stays `0 SP`). The closed-parent gate uses the DELIVERY head, so a closed Legacy parent with a live DELIVERY head counts. Project Track Epic mode takes the track and owner from the DELIVERY Initiative; Team mode keeps the counted Story's own parent track. Time in phase is unchanged. |

In Lead Times, a Legacy–DELIVERY pair joined by a link type other than Relates is not combined; the note counts such pairs and asks for a Relates link in Jira if the work continues in DELIVERY.

Related items the viewer cannot read, or whose Jira lookup fails, show nothing and never fail the view. In the Statistics views a parent whose read fails is not remembered: the next request reads it again, and the note counts it as unread. Without a Legacy and a DELIVERY configuration every response and view is unchanged.

The temporary server switch `STATS_LINEAGE_LINKS` (default `true`; `false`, `0`, `no` or `off` disables lineage reads for Catch Up and Statistics) exists only for the pre-release latency comparison and is removed afterwards. After flipping it, restart the server and use Refresh, because the Lead Times cache key ignores the switch. The operator comparison (plan Task 6): sign in locally, force a refresh, and record only wall-clock durations from the browser network panel for `/api/tasks` (one Catch Up Sprint, plus time to first row), one Lead Times range (the cohort route) and one Excluded Capacity range (the stats-source route), three runs with the switch `true` and three with `false`, restarting between. A median more than 15 % above the `false` runs on any route stops the release.

## Scope and Filtering

Statistics use the currently selected sprint and active team scope.

Important behavior:
- Teams and Priority derive from the already loaded sprint task data
- Burndown uses a separate on-demand API call
- On startup, Lead Times waits for the Department list and initial Sprint selection to settle before requesting Epics for the selected Teams.
- Lead Times uses a separate on-demand cohort API call per mode; the request for Created mode carries no `mode` and is unchanged, and a mode already fetched is not requested again when you return to it
- Excluded Capacity uses cached progressive stats-source requests for the Start Sprint / End Sprint range
- Mono vs Cross reuses the cached progressive stats-source data and the same sprint range
- Project Track reuses that same cached stats-source data and sprint range (no second fetch); only its time-in-phase section makes a separate, bounded, client-cached changelog request per distinct in-scope epic set
- changing UI-only controls such as row selection or view grouping does not refetch the lead-time dataset; neither does a Last N count or a filter change

## Implementation ownership

The #251 automatic-return implementation refreshes only the active source. Teams/Priority use ENG scope reads; Burndown adds one changelog-source read; Lead Times uses one cohort read. Range-backed views replace the selected Sprint's included chunk and retain the other range chunks. Automatic acquisition keeps charts and user filters visible, without phase-duration or offscreen-source reads. If the header Sprint is outside the displayed range, the automatic attempt settles quietly without a read, check timestamp, pending intent or retry. A later eligible return can check an included Sprint. Cached or unknown coverage is qualified in the header rather than described as fully fresh. See [return behavior and remaining verification gates](eng-workflows.md#return-after-an-absence).

Verified on 2026-10-08 against App decomposition Task 8 and post-review corrections `055d8bbf`. [`App`](../../frontend/src/dashboard.jsx) keeps [`useStatsState`](../../frontend/src/stats/useStatsState.js), the per-group [`statsGroupState`](../../frontend/src/stats/statsGroupState.js) seam and the three [`useStatsData`](../../frontend/src/stats/useStatsData.js) layers mounted, consuming the memoized [`useEngScope`](../../frontend/src/eng/useEngScope.js). Caches and selections survive closing Statistics. [`StatsPanel`](../../frontend/src/stats/StatsPanel.jsx) owns chart hover state, pointer handling and chart DOM effects, including scroll-to-today when Burndown mounts.

The panel loads through [`LazyViewBoundary`](../../frontend/src/components/LazyViewBoundary.jsx). Once loaded, reopening the panel renders without suspending or showing the loading fallback. Failed lazy components also stay cached across parent renders and reopening: only explicit Retry starts a new attempt, preventing repeated imports and a stuck loading message when an older open tab requests a removed chunk. Retry uses [`createLazyViewLoader`](../../frontend/src/components/lazyViewLoaders.js) and only the mounted build's validated versioned manifest. The boundary handles only tagged load failures; view render errors propagate to the app as before. A second failure or stale/malformed manifest shows a **Reload page** button with an unsaved-changes warning. Reload is user-initiated; selections stay mounted until then and terminal authentication recovery takes precedence. The dashboard is served by Flask using the split ESM output from [`build_dashboard.mjs`](../../scripts/build_dashboard.mjs); direct file-scheme opening is unsupported. [Ownership and verification contracts](../ontology.md#remaining-app-responsibilities) include committed-asset recovery and concurrent-parent-render coverage, reverified on 2026-10-13.

Analytics impact: the prior module extraction keeps canonical events and typed parameters unchanged; static chunk or manifest retries need no new event. The #251 automatic-return acquisition and age readout use the [No-Event Allowlist](../README_ANALYTICS.md); existing `api_result` records continue to describe actual source reads.
