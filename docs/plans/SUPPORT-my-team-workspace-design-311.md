# My Team workspace design (#311)

> **Status:** Draft design, rev 2 (2026-12-04), revised after three independent reviews (section 18). Not an implementation plan: no `EXEC-*` plan exists until the open rules in section 13 are decided, the probes in section 15 slice 0 pass and the mock-first gate in section 17 passes. Branch: `feature/311-my-team-workspace-design`, cut from `origin/main` at `bd98628b`.

**Scope of this document.** It is the written design: structure, rules, data needs and open decisions, plus one wireframe. The brief's visual deliverable (current quarter, past and future emphasis, multi-team switch, member drill-down, attention item, update wall, time-log drawer, empty and unavailable states, with both variants of any open rule where the layout would differ) is the next artifact: a standalone HTML mock built from repository CSS, produced after the operator settles the section 13 decisions that change the layout (section 17). It is not claimed as done here.

Verification basis: every "today" statement was read from the repository at that commit (section 2). **(needs data)** marks capabilities the repository does not have. **(proposed)** marks a choice made by this design that is not a repository fact or an operator decision. **(convention)** marks an organizational convention taken from the brief that no code confirms.

## 1. Intent

A team lead opens the dashboard and, in one screen, learns: what needs their decision, who is on the team and what each person is doing, how planned work compares with capacity, what changed lately, and whether finished delivery work has sensible time logging. Quarter focus (the selected Sprint) is combined with an ongoing team pulse. This is a coordination view, not a productivity ranking.

Goals
- A sibling ENG mode, `My Team`, reusing the ENG scope controls, design system, alert rules and Planning capacity concepts.
- Team identity derived from the quarterly capacity ticket; personalization only, never authorization.
- Hand-offs into Catch Up, Planning, Board and Statistics preserving scope.

Non-goals
- No Jira writes, reassignment or remediation (read-only; no new write path).
- No individual productivity rankings, compliance scores or story-point-to-time conversion.
- No replacement of the capacity-ticket model by reference products' structures.
- No new quarter/Sprint selector.

Anti-goals (a failure even if it works)
- Silently mixing historical work, today's roster and future capacity.
- A zero shown where data is unavailable.
- Time-log "errors" judged by an unvalidated rule.
- Summary cards or charts pushing attention items below the fold.

## 2. Verified repository context

| Area | Today | Reference |
| --- | --- | --- |
| ENG modes | Four independent booleans (`showPlanning`, `showStats`, `showScenario`, `showBoard`); all false is Catch Up. Fixed precedence, mutual-exclusion effects. | `frontend/src/eng/engModeState.js:5-70`, `EngModeControl.jsx`, `frontend/src/dashboard.jsx:886-893,959-960` |
| Mode enumeration sites | Mode flags / `engMode` are enumerated at (dashboard.jsx): 893, 959-960, 1083 (analytics), 2344 (`deriveActiveEngMode`), 2659 (`engMode` ternary), 2754/2809/2925 (snapshots), 2865 (restore), 3028-3034 (auth resume), 3301 and 3360 (`saveUiPrefs`), 4107, 4128, 4416-4423, 4456 (reading scope), 4912 (status-transition surface), 5622, 5744, 5908 (`viewMode`), 6045 (freshness owners), 6279 (`sourceSurface`), 6447, 6886 (render gates). Elsewhere: `analytics/dashboardAnalytics.js:21,189`, `shareView/viewDefaults.js:122`, `applyController.js:23`, `resolver.js:16`. A site that misses the new mode silently falls back to Catch Up (2659, 5908, 6279). Line numbers are as read at `bd98628b`; re-grep before editing. | recon + review |
| Share links | `SHARE_VIEW_MODES = catch-up, planning, board, statistics`; Scenario and EPM excluded; unknown `mode` rejected. | `shareView/viewDefaults.js`, `codec.js:196,484`, `applyController.js` |
| Scenario gating | `scenarioAvailable`; locked Scenario has no entry; Planning and Scenario disabled for a closed or missing Sprint; effects at 3028 and 3137 knock modes out on closed Sprints. | `EngModeControl.jsx`, `dashboard.jsx:1765,3028,3137` |
| Scope controls | `SprintControl`, `GroupControl`, `TeamControl`, `useEngScope`. Compact sticky header: Sprint, Team, mode control; **no Group**. | `eng/EngControls.jsx`, `useEngScope.js`, `dashboard.jsx:6367-6393` |
| Sprint and quarter | A planning Sprint is a quarter named `YYYYQn`. `selectedSprint` is a nullable numeric Jira id; the selected quarter (`selectedQuarter`) is a separate private preference and works without a physical Sprint. States `active`/`closed`/`future`. | `backend/services/sprints.py:182-194`, `workStructure/configurationContext.js`, `dashboard.jsx:1764-1766` |
| Alerts | Ten categories derived in the browser by `useEngAlerts`, a pure derivation over about 30 App-owned inputs (`dashboard.jsx:5345-5357`) including Catch Up filters; feeding loads are gated on `isCatchUpMode` (3908, 3811, 4423). Dismissal is in-memory (`useState`, 1002), per group snapshot, not persisted. | `eng/useEngAlerts.js`, `docs/features/alerts.md` |
| Capacity ticket | Summary `Team info <Quarter> - <Team>` in `CAPACITY_PROJECT`, found by fuzzy `summary ~` JQL then an anchored regex post-filter, teams in chunks of 20. `fetch_capacity_team_sizes` reads `summary, watches, reporter`, keeps only the watcher count and reporter display name; assignee not fetched; duplicates last-wins; only caller is the Scenario build. Watcher identities need `GET /issue/{key}/watchers` (existing fallback `fetch_watchers_count`). | `backend/services/capacity.py:61-85,409-501`, `jira_server.py:4694` |
| Per-person capacity | App DB (`planning_team_sprint_capacity`), Story Points per workspace + Sprint + Team, inherited forward, keyed by `assigneeKey`; any signed-in workspace user reads and writes. | `backend/services/assignee_capacity.py`, `eng/usePlanningAssigneeCapacity.js`, `planningAssigneeCapacityModel.js`, `DONE-planning-assignee-capacity-table-323.md` |
| Identity | Backend `RequestAuthContext` has `atlassian_account_id`, `granted_scopes`, `granted_scopes_verified`. The browser gets neither account id nor name. | `backend/auth/context.py:13-31`, `auth_routes.py:40-70` |
| Scopes | `read:me read:jira-work write:jira-work read:jira-user read:board-scope:jira-software read:sprint:jira-software read:project:jira offline_access`; a new scope forces every user to re-authorize. | `backend/auth/jira_auth.py:38`, `docs/SUPPORT-atlassian-oauth-setup.md:36-52` |
| Worklogs / changelog | No `/worklog` call exists. `expand=changelog` is already used on search and single-issue reads (`jira_server.py:5541,5567,5675`). `timetracking.timeSpentSeconds` is read only in Scenario. `sp_to_weeks = 2.0` is a Scenario constant. | `jira_server.py:4520-4599`, `planning/models.py:31` |
| Avatars | `PersonAvatar` fills existing 14px slots; host allowlist `ui/avatarHosts.js` mirrored by `backend/security/avatar_urls.py`. | `ui/PersonAvatar.jsx`, `docs/design-system.md` |
| Analytics | Two-trigger dataLayer; no names, keys, teams or account ids; `eng_mode` tokens are underscore (`catch_up`). | `docs/README_ANALYTICS.md`, `dashboardAnalytics.js:189` |

Conventions from the brief not confirmed by code: reporter = lead, assignee = EPM, watchers = members. The code reads only the reporter display name.

Findings that change the brief's assumptions:
1. "Reuse existing alert rules" is not free: alerts derive from the Catch Up cohort and Catch Up state (section 7).
2. A Sprint is already the `YYYYQn` quarter; the open part is the quarter-without-Sprint case (section 13).
3. "Mode visibility for leads" and "default landing" both depend on a lead lookup that is not on the cold-load path today (section 4).

## 3. Approaches considered

A. **Frontend-only sibling mode** on existing endpoints. Fails: no identity, roster, assignee, worklog or changelog data exists.

B. **Dedicated My Team backend slice + frontend mode (recommended).** New read-only routes in one module compute lead resolution, roster, worklogs and updates server-side under the signed-in user's OAuth Jira context; the frontend composes them with existing scope, hierarchy and capacity hooks. Bounds Jira fan-out; keeps identity off the client.

C. **Extend the capacity service in place.** Fails: widens the Scenario-only `fetch_capacity_team_sizes` contract and mixes read-only personalization with capacity write routes.

Choice: B. Alert sourcing (section 7) and the landing rule (section 4) are the sub-decisions needing the operator.

## 4. Navigation and placement

- Order: `My Team | Catch Up | Planning | Board | Statistics | Scenario`. Mode token `my-team`; analytics token `my_team` (via `analyticsToken`), page `eng/my_team`.
- **Fifth mode, mechanism.** Add `showMyTeam` and touch every site in section 2's enumeration row, plus a source-guard test that enumerates the mode flags and fails when a new mode misses a site (the silent Catch Up fallbacks are the risk). Alternative (proposed, bigger): replace the four booleans with one mode token first; rejected for v1 as a Catch Up/Planning/Board/Statistics regression surface unrelated to #311.
- **Visibility.** The entry is evaluated workspace-wide, not per selected quarter: shown when the lead lookup finds the user as reporter of a capacity ticket in the current calendar quarter **or** the selected quarter. It does not vanish when the user moves to a quarter with no ticket (the "Missing ticket" state then renders inside the mode). Non-leads have no entry; the reserved slot below keeps the header from moving. Always-shown versus leads-only is an open rule (section 13).
- **Non-lead arrival by link or restored preference:** renders the "No team matched" state and no team data. A recipient never sees another lead's roster, worklogs or contributor breakdown, even where their own Jira permissions would allow reading the issues; Catch Up and the other modes remain the place for that. (Consistent in sections 5, 9 and 12.)
- **Availability.** Unlike Planning and Scenario, My Team works for closed Sprints and quarters without a Sprint. The closed-Sprint knockouts at 3028 and 3137 stay for their modes; My Team needs no exemption because it is not in those lists, and the resume mapping (3028-3034) must add it explicitly. Scenario's rules are untouched.
- **Quarter without a Sprint.** My Team keys everything by the selected quarter label (`YYYYQn`). Sprint-bound reads (assignee capacity by Sprint id) show "Unavailable for this quarter" until a Sprint is admitted. The share-link key for the period is the existing `sprint` key plus the existing quarter token; the exact token is confirmed in the EXEC plan against `codec.js`.
- **Landing.** **Not in v1.** Making My Team the default for recognized leads needs (a) a new "mode explicitly chosen" private preference, because today "saved Catch Up" and "nothing saved" are indistinguishable (`saveUiPrefs` writes all four booleans false), (b) the lead lookup resolved before the first ENG load, which conflicts with the cache-first sprint startup and the cold-load budget, and (c) an auth-resume rule. Documented as an open rule; the v1 order stays: explicit share link, restored mode, Catch Up.
- **Share links.** Add to `SHARE_VIEW_MODES`, `SHARE_VIEW_KEYS_BY_MODE` (scope keys, active team handle, selected person handle), `SURFACE_BY_MODE`, `SHARE_VIEW_SURFACES`, `runStageB`, resolver, codec tests, `docs/features/shareable-view-links.md`. Adding the mode to the whitelist exposes it regardless of the entry gate, hence the No-team-matched rule above. Person and team handles are opaque (section 5).
- **Scope controls.** Sprint, Department group reused unchanged. The header **Team control is shown disabled in My Team**, as in Board (Board must not use the private Team selection); the overview's team switcher is the only team control and is My Team's own state. The `teams` share key is not written for this mode.
- **Header stability.** The new entry takes a reserved slot (like `.header-icon-reserve`) so the lead lookup resolving late or a non-lead layout never shifts the search box or the ENG/EPM switch; `eng_group_board_view.spec.js` gains a row comparing My Team idle versus focused search, with and without `epmEnabled`, and entry present versus absent.
- Hand-offs ("Open in Catch Up / Planning / Board / Statistics") set the mode through the existing share-view apply path with Sprint, group and the team's catalog Team ids.

## 5. Team identity

Source: the quarterly capacity ticket. Lead = reporter, EPM = assignee, members = watchers **(convention)**.

Lead resolution (backend, user OAuth context, scoped to the OAuth connection's cloud id; the browser sends no project, site or ticket key): the existing capacity JQL builder (chunking, page limits, anchored regex post-filter, so fuzzy `summary ~` hits are discarded) plus `reporter = currentUser()`. Returns `{teamName, catalogTeamId?, ticketKey, quarter}` per led team. The account id never reaches the browser. Cases the EXEC plan must specify with tests: one ticket per team (normal); one ticket naming several teams; several tickets for one team (duplicate state); user is reporter of a ticket for a team they do not lead (reporter is the ticket creator, often a PM; this is why lead is a convention to confirm, section 13); user cannot browse `CAPACITY_PROJECT` (reads as "No team matched", labelled "Capacity project not visible to you").

Roster per ticket **(needs data)**: reporter and assignee from the issue read; members from `GET /rest/api/3/issue/{key}/watchers`, one call per ticket, which needs the "view voters and watchers" permission (403 handled as "Roster unavailable"). New function and routes; the Scenario `fetch_capacity_team_sizes` contract is pinned unchanged.

People model: one person per accountId with `roles`. Browser-facing person id is an **opaque handle** (HMAC of accountId with a server secret, per workspace), stable across sessions so share links work; it is used for the selected-member share key, drill-down and contributor rows. The server keeps the mapping. Avatar URLs pass the existing allowlist (`avatar_urls.py`); the browser loads Atlassian image URLs directly, as Planning already does.

Duplicate tickets never resolve as last-wins: both keys are listed and **none is used** for roster or capacity until a lead picks one; the pick is My Team view state (private, not a share key), and a non-lead recipient sees "No team matched". Missing reporter or assignee shows "Not set" with the ticket link. Ticket keys stay out of logs and PR text.

Historical membership: a ticket's watcher list is only the current list; see section 13.

## 6. Layout (desktop-first)

Hierarchy inside the existing ENG shell:

1. ENG navigation and scope controls (sticky compact header unchanged).
2. Team overview (compact band).
3. Needs your attention (capped list).
4. Work area (period-focused) with the update wall at its right (>=1280px) or directly below (<1280px).
5. Time-log summary strip; detail on demand.

```
[My Team|Catch Up|Planning|Board|Statistics|Scenario]   (full header) Sprint 2026Q4 ▾  Group ▾  Team ▾ (disabled)
──────────────────────────────────────────────────────────────────────────────────────────────────────────────
 Teams: [Payments][Search]   2026Q4 · Current    Lead A. Lead · EPM E. Pm · Ticket ↗ (CAP-…)
 (AL)(EP)(JD)(MK)(+3)  names   Work 14/32 done   Planned 46 SP / capacity 52 SP   Time: 9 completed · 2 none recorded
──────────────────────────────────────────────────────────────────────────────────────────────────────────────
 NEEDS YOUR ATTENTION (5)    top 5 shown · Show all
  Blocked  ABC-12 blocked by DEF-3 (other team) for 6d · Coordinate · Next: ask the owning team    [dismiss]
  Epic Ready to Close  ABC-4 all Stories done, Epic open · Decide · Next: close or extend             [dismiss]
──────────────────────────────────────────────────────────────────────────────────────────────────────────────
 WORK (2026Q4)  filters: Start 3 · In progress 6 · Blocked 2 · Finish 2 · Unassigned 4   │ UPDATES · Now
  Current | Planned | Queue lanes, per person, SP vs capacity                              │ 09:14 JD ABC-9 → Done
                                                                                           │ 08:02 MK ABC-12 blocked
──────────────────────────────────────────────────────────────────────────────────────────────────────────────
 TIME LOGGING (2026Q4)  Completed 9 · No time recorded 2 · Partial data 1 · Data unavailable 0   [Review ▸]
```

Rules
- Reuse primitives: `SegmentedControl`, `StatusPill`, `IssueCard`/epic header, the Show-only card grammar for the work filter chips (fixed size, one-line labels, inset value slot), `StackedBar` strip, `PersonAvatar`, `LoadingRows`, `EmptyState` (the last three are existing `ui/` components; the EXEC plan verifies each is reusable as-is). Design-system lookup is mandatory per element kind (`docs/design-system.md` element map).
- **Declared design-system review stops** (new kinds, each needs approval at the mock gate, a registered class and a ratchet allowlist entry): the team switcher (chips up to four, dropdown beyond, reusing the existing `sprint-dropdown-*` classes for the dropdown form); the "+N" overflow chip; the detail drawer (otherwise reuse an existing panel kind if one fits); the member bubble slot (reuse the existing assignee avatar slot unless the mock justifies a larger one). The attention row is **not** a new kind: it reuses the `.alert-story` title/note/dismiss composition (section 7).
- Hover/focus use the foundation tokens; no transform in `:hover`/`:active`, no `transition: all`; every new control kind gets a settled element-level Playwright hover assertion (member bubble, switcher chip, filter chip, overflow chip, drawer controls).
- A narrow secondary column may hold updates and the time summary; each also has a home in the main flow (overview band and time strip), so nothing lives only there. Between 1024 and 1280px the update wall stacks under the work area; below 1024px every section stacks and avatars collapse into the overflow chip. Mobile and touch are not supported (decision 2026-12-02).
- Attention list shows at most 5 rows with "Show all" so the work area stays within the first screenful.
- The overview is not sticky; no sticky offsets or z-index change (MRT009); sticky stacks re-verified in all five modes with the inherited-view hint row present and dismissed.
- The mock labels time scope per section ("2026Q4" or "Now").

## 7. Needs your attention

Each item: what and why; affected team, person (informational, the assignee) and issue; action class **Decide / Coordinate / Monitor (proposed)**; the next useful step; link. The row reuses the `.alert-story` composition: title with the category chip as the only Jira link, the note carrying the class and "Next:" text, and the existing dismiss control; no trailing link, no secondary row action.

Mapping to existing rules. Categories marked (proposed) have no existing alert rule and ship only after the operator approves the mapping; any category without an approved rule is dropped from v1, not invented.

| My Team category | Existing alert rule (`docs/features/alerts.md`) | Class (proposed) |
| --- | --- | --- |
| Unblock | Blocked; dependency alert | Coordinate |
| Finish | Epic Ready to Close; Postponed Work | Decide |
| Analyze | Missing Story Points; Missing Labels; Missing Team | Coordinate |
| Start | Stories Required (planned Epic without Stories) | Decide |
| Extend (proposed) | none: "may need extension into another quarter" has no existing rule; needs a trigger decision (for example an open Epic with unfinished Stories near the quarter end) | Decide |
| Plan / Queue (proposed) | Backlog Epics, Postponed Work and Stories Required are the existing candidate sources; whether they populate "Plan" or "Queue" is a decision | Decide / Coordinate |
| Review carryover (proposed) | none: needs a rule for incomplete work in a closed Sprint | Decide |
| Review time logging (proposed, gated) | none: needs the section 13 criteria; absent from v1 | Monitor |

Alerts for closed and future quarters: the existing alert sources are Sprint-scoped to the Catch Up cohort; how each category behaves for a closed or future quarter is specified per category in the EXEC plan (default: categories with no meaning outside an active Sprint are hidden for that period, never shown as zero).

Alert data sourcing (operator decision, section 13):
- **Option 1: My Team becomes a Catch Up cohort consumer.** Widens the `isCatchUpMode`-gated loads (3908, 3811, 4423) and their consumers, requires My Team's `visibleTasks` to match Catch Up's, and carries Catch Up's filters, search, status and priority state and the `alerts`/`alertTeam` share keys into My Team; loads the full cohort for a lead's first screen. Least new logic, largest coupling.
- **Option 2 (recommended): extract the pure rule derivation** from `useEngAlerts` so My Team supplies its own scoped inputs (team scope only, no Catch Up filters) and Catch Up supplies its own; fixed alert-source endpoints stay shared. Touches Catch Up code, so Catch Up alert tests are the regression gate. Cost is real; coupling stays contained.
- **Option 3: backend recompute.** Duplicates rules in Python; drift risk. Rejected.

Dedup: one row per issue; several categories merge into one row listing reasons. Order: Decide, Coordinate, Monitor, then severity. Dismissal is the existing in-memory, per-group-snapshot dismissal keyed by issue; it is session-only, and dismissing in My Team hides the same item in Catch Up (a decision to confirm, section 13). An item never appears in both the attention list and the update wall. No reassignment, remediation or Jira write.

## 8. People, workload and capacity

- Selecting a bubble filters the work area to that person (second click clears): current assignments with `StatusPill`, blockers and dependencies, assigned SP, planned SP, capacity and the load bar. Selected person is view state and a share key by opaque handle.
- Three labelled groups: **Current** (in-sprint assigned), **Planned** (future Sprint work), **Queue** (candidates; source is an open rule, section 13). **Unassigned** is its own always-visible lane.
- Per-person capacity reuses the Planning assignee-capacity store unchanged. Watchers define the roster only. A watcher without a capacity row shows "Capacity not set" and is excluded from the team sum with a visible note. Values inherited forward from an earlier Sprint carry the existing inherited marker, so a past or future quarter never presents inherited numbers as its own.
- Load versus capacity reuses `capacityCue` and `buildUnderbar`; units are Story Points. No time conversion.
- Roster versus Planning rows are keyed by different identifiers (`assigneeKey` versus accountId); the EXEC plan's first task traces whether `assigneeKey` is the accountId (recon did not). Mismatches show "Not in ticket roster" / "No capacity row".
- Accessible label per bubble: name, roles, and "Capacity set / not set"; no load verdict in the label.
- No ranking: default order alphabetical; no sort by load.
- Past quarter work-area content "planned versus delivered SP" is defined as: SP of Stories assigned to the person that were done by the quarter's end versus SP planned at the quarter's start per the existing planning data; if the start snapshot is not available the section shows "Planned at start: unavailable" (the existing repository has no sprint-start snapshot; proposed to drop this comparison in v1).

## 9. Update wall and time logging

### Update wall (needs data)
Events: started, completed, blocker raised/resolved, assignee changed, sprint/planning/carryover change. Server-side, user OAuth context. Source and bounds (**proposed**, verified by probe in slice 0): enhanced search for team-scope issues `updated >= -14d` (paged by `nextPageToken`/`isLast`) with `expand=changelog`; embedded histories are capped (about 100 entries per issue, general knowledge to be probed), so an issue whose history reaches the cap is flagged "History truncated" and not silently partial. Caps: at most 150 issues per team, concurrency 6, per-request timeout 8s, section wall-clock budget 20s; beyond any cap the wall says "Showing last N changes". Every paged GET is sized with `paged_search_bytes` (MRT031). Cache per workspace + team + window with short TTL; concurrent loads deduplicated; 429 honours `Retry-After` and surfaces as the section's Retry. Each entry: person (opaque handle plus display name), issue key link, timestamp as ISO 8601 UTC plus the original offset (displayed in the user's timezone), event label. Background refresh follows the existing rule (defer around interaction, keep held data on failure). The wall reads only issues the caller's token can browse.

### Time logging (needs data, highest risk)
- Source: Jira worklogs (`GET /issue/{key}/worklog`, paged by `startAt`/`maxResults`/`total`; this differs from enhanced search paging) for completed delivery items in the selected period. Whether `read:jira-work` covers worklogs is general knowledge: slice 0 probes it on a real local session and inspects `granted_scopes`. A new scope forces re-authorization of every user, an operator decision.
- Period assignment: a worklog belongs to the period of its `started` date evaluated in the author's offset; the quarter window comes from the Sprint's own dates (or the calendar quarter when no Sprint is admitted). Wire format ISO 8601 UTC plus original offset.
- Fan-out: lazy only; runs when the time strip or drawer opens, never on initial load. At most 150 completed issues per team, concurrency 6, 8s timeout, 20s budget, results marked Partial data beyond any cap.
- Double counting: totals are built from raw worklogs, each belonging to exactly the issue it is logged on, never from Jira aggregate fields. A container's "including children" = own + children, each worklog counted once; subtask, Story and Epic depth covered; an Epic reachable twice (Legacy/DELIVERY relation) counts once.
- Contributor breakdown is **lead-only** (403 `not_lead` otherwise) because it exposes individual effort; per-issue totals follow the caller's browse permission.
- Comparison basis: recorded time is compared with the issue's Jira original/remaining estimate (`timetracking`, already read in Scenario). "Relevant capacity" cannot enter the comparison in time units until the working-time convention and a capacity-to-time rule exist (both open, section 13); until then capacity appears beside recorded time, never combined with it.
- Units: seconds on the wire; hours only until a working-time convention is configured (section 13). Story points, available capacity (SP) and recorded time are separate columns; no SP-to-time conversion, no variance computed across them.
- Neutral findings in v1: **No time recorded**, **Partial data**, **Data unavailable**. **Review needed** and the "Review time logging" attention category are absent until the satisfactory-time-logging criteria are decided. Estimated-versus-recorded is shown as "Difference", never as an error.
- Drawer tabs: by issue, by contributor (alphabetical, no ranking).

## 10. Periods

The selected Sprint (quarter) sets the period. State: Sprint `state` when a Sprint is admitted, else the calendar-quarter comparison of the selected label with today (section 13). Sprint-bound reads are marked unavailable, not empty, when no Sprint exists.

| | Past (closed) | Current (active) | Future (future) |
| --- | --- | --- | --- |
| Work area leads with | Unfinished commitments; carryover and closure | Start, analyze, unblock, advance, finish; risks and dependencies; extension candidates | Candidates and queue; analysis readiness, estimates, dependencies |
| Attention emphasis | Review carryover (proposed), finish | Unblock, finish, start | Analyze, planning readiness, capacity |
| Capacity view | Inherited-marked planned capacity; delivered SP | Load vs capacity now | Planned vs capacity, readiness |
| Time logging | Expanded by default (completed work in period) | Summary | "No completed work yet" |

These change ordering, default filter chips and default expansion; they never hide relevant work.

## 11. Time scope labelling

Every block states its scope: **Selected period (2026Q4)** or **Now**. Assignment (proposed, subject to the pulse rule): overview identity band = selected period for the ticket, **Now** for the roster; overview time summary = selected period; attention list = selected period, except items whose cause is current-state (for example a blocker that is open today) which carry **Now**; work area, planned SP and time logs = selected period; update wall = **Now**. When the selected period is the current quarter the Now label is omitted as redundant. Whether the pulse follows the period or stays live is an open rule; labels ship either way.

## 12. States

| State | Behavior |
| --- | --- |
| No team matched | Shows quarter and capacity project searched; non-lead link recipients land here (section 4); link to Catch Up. |
| Multiple teams led | Overview team switcher; last active team stored as a private preference; no "All my teams" in v1. |
| Missing ticket | "No capacity ticket for 2026Q4" with the searched summary pattern; work still shown through Team labels; reachable for a lead because visibility is workspace-wide. |
| Duplicate tickets | Section 5. |
| Missing reporter / assignee | "Not set" plus ticket link. |
| Watchers unavailable / restricted | Roster "Unavailable"; fallback to assignees in the work, labelled "from work". |
| Capacity missing | "Capacity not set"; excluded from sums with a note. |
| Worklogs restricted/incomplete | Partial data / Data unavailable. |
| Loading | `LoadingRows` per section; sections load independently. |
| Partial failure | Per-section inline error with Retry; other sections keep their data. |
| Stale | Held data with "Last updated"; background refresh does not flash loading. |
| Auth expired | Existing terminal 401 recovery, no local UI. |
| Empty queue / no attention | Two separate states: "Nothing needs your attention" (with check time) and, in the work area, "No work in this period for this team" per lane; both distinct from Unavailable. |
| Period change | Switching quarter keeps the active team when the user leads it in that quarter; otherwise the first led team opens with a visible notice naming the previous team (resolution rule open, section 13). |
| Multi-team attention | The team switcher shows a per-team attention count badge (proposed) so a lead sees where decisions wait without switching. |
| Stale data Retry | Stale held data shows "Last updated" with a Retry action, not only on partial failure. |
| Zero vs unavailable | Typed in the response (`status: ok | unavailable | partial`) and rendered differently: `0` versus an em dash plus "Unavailable". |

## 13. Unresolved rules (not decided here)

The brief asks for these to be identified, not answered. The "proposed default" column is a recommendation only; the layout must not depend on it, and the mock shows both variants wherever they differ visibly (pulse live versus period-following; historical roster representation; period state without a Sprint). Candidate options are listed so the operator can pick.

| Rule | What exists | Candidate options (proposed default first) |
| --- | --- | --- |
| Sprint vs quarter | A Sprint is the `YYYYQn` quarter; quarter selectable without a Sprint | (a) period state from Sprint state, else calendar quarter; (b) require a Sprint for any period state; (c) treat no-Sprint quarters as unavailable |
| Source of individual capacity | App DB per Sprint + Team (SP), the Planning store | (a) Planning store unchanged; (b) a Jira capacity-ticket field per person; (c) a new roster-owned store. Watchers never supply it |
| Story-point-to-time conversion | None | (a) none, never shown; (b) an organization-supplied rule, once one exists |
| Satisfactory time-logging criteria | None | (a) factual states only; (b) a defined rule such as minimum logged ratio, approved first |
| Pulse live or period-following | n/a | (a) live roster and updates labelled Now; (b) follow the selected period; (c) a toggle |
| Historical membership | Only the current watcher list | (a) current list labelled "as of <date>" for past quarters; (b) current list plus people seen on that quarter's issues; (c) a membership snapshot taken per quarter (needs storage); (d) Jira history of the watcher list if obtainable |
| Team on quarter change | Last-active-team preference is per user, not per quarter | (a) keep the team if led in the new quarter, else the first led team with a notice; (b) remember a team per quarter; (c) always ask |
| Multi-team lead attention | No "All my teams" view | (a) per-team attention count badge in the switcher; (b) a combined list in v1.1; (c) none |
| Queue source | none | (a) Backlog Epics; (b) Postponed Work and Stories Required items; (c) Planning candidates |
| Who counts as lead | Ticket reporter (convention) | Reporter only; reporter may be a PM or admin, confirm |
| Working-time convention | None | Hours only until configured |
| Entry for non-leads | n/a | Hidden |
| Default landing for leads | none | Out of v1 (section 4) |
| Alert sourcing | Section 7 | Option 2 |
| Cross-mode dismissal | In-memory, per group | Shared with Catch Up |
| New alert categories (Review carryover) | none | Dropped from v1 unless a rule is approved |
| Contributor visibility | none | Lead-only |
| Past-quarter "planned vs delivered" | No sprint-start snapshot | Dropped from v1 |

## 14. Data capabilities and endpoint contract matrix (proposed)

All routes are GET, read-only, OAuth-user context only (no Basic, no service token, no Home/Townsquare), workspace and site from the auth context (never from the browser), token-bound session and `X-Requested-With` as every existing `/api` read. Reads that carry a body would count as `user_write` for CSRF per `CONFIGURATION_OWNERSHIP.md`, so inputs go in the query string. Fan-out threads receive a captured `RequestAuthContext` and workspace; the no-request-context path is tested through the real Jira auth wrapper and config getters fall back to defaults on `ConfigStorageError`.

| Route | Query | Success body | Errors |
| --- | --- | --- | --- |
| `/api/my-team/teams` | `quarter` | `{status, teams:[{teamName, catalogTeamId?, ticketKey, quarter, state:'ok'|'duplicate'|'missing_reporter'|'missing_assignee', duplicateKeys?}], currentQuarterLead:boolean}` | 401 terminal; 403 `capacity_project_not_visible`; 409 `capacity_config_conflict`; 502 `jira_my_team_failed`; 429 retry |
| `/api/my-team/roster` | `quarter, teamHandle` | `{status, people:[{handle, displayName, avatarUrl, roles}], rosterStatus:'ok'|'unavailable'|'restricted'}` | 401; 403 `not_lead`; 404 `ticket_not_found`; 502; 429 |
| `/api/my-team/updates` | `quarter, teamHandle, windowDays` | `{status:'ok'|'partial', events:[...], cappedAt?, truncatedIssues?}` | 401; 403 `not_lead`; 502; 429 |
| `/api/my-team/time-logs` | `quarter, teamHandle, view=issue|contributor` | `{status:'ok'|'partial'|'unavailable', unavailableReason?, rows:[...], cappedAt?}` | 401; 403 `not_lead` or `scope_missing`; 502; 429 |

`teamHandle` is an opaque id; every route re-derives lead status server-side and rejects a handle that is not one of the caller's teams.

| Capability | Status |
| --- | --- |
| Lead resolution | New; `currentUser()` is not used elsewhere in the repo, probe first |
| Roster incl. watchers | New; watcher permission probe |
| Duplicate/missing detection | New |
| Worklog aggregation | New; scope and pagination probe |
| Changelog updates | New; history cap probe |
| Alerts | Reuse (section 7 decision) |
| Assignee capacity | Reuse unchanged |
| Mode, share link, analytics wiring | Extend (sections 4, 16) |

## 15. Slices (for the later EXEC plan, not executed here)

0. Gate: mock-first (section 17); probes on a real local session: `currentUser()` under OAuth, watchers permission and result shape, worklog scope and `startAt` pagination, changelog embedded cap; trace `assigneeKey` to accountId; operator decisions in section 13.
1. Backend: `my-team` routes, opaque handles, caps and cache, concrete-symbol source guards (patch the Basic/service-credential helpers and any write method to fail), no-request-context tests.
2. Mode shell: fifth mode across every enumerated site, guard test, reserved header slot, share link, analytics, empty states. The entry stays hidden until slice 3 lands (implemented as the lead-lookup gate, so a link arrival still shows No team matched).
3. Overview and people/workload.
4. Attention list (per the section 7 decision).
5. Update wall.
6. Time logging (summary then drawer).

## 16. Cross-cutting

- Ownership: add a row to `backend/security/CONFIGURATION_OWNERSHIP.md` (read it before any storage change): derived per-user read-only view; the only stored state is the private last-active-team preference, named by its exact private-view key in the EXEC plan. Existing permissions stay authoritative: every row returned is one the caller's token can browse.
- Credentials: user OAuth only, enforced by negative tests against named symbols.
- Performance: the lead lookup is one bounded request that must not sit on the cold-load critical path (entry appears when it resolves into its reserved slot); updates and worklogs never load on initial load; Option 2 alert sourcing and any new request carry a numeric before/after gate measured with the existing load measurement.
- Analytics: `eng_mode=my_team`, page `eng/my_team`; typed `userevent` rows for team switch, person select, hand-off and time drawer, with bucketed counts only (no team index, person handle, issue key, or "is lead" flag); `docs/README_ANALYTICS.md` taxonomy and no-event allowlist updated.
- Docs at execution: new `docs/features/my-team.md`, `docs/ontology.md` entries and verification dates, `docs/design-system.md` (new kinds), `shareable-view-links.md`, `docs/plans/README.md`.
- Reference products (Leantime landing/updates, Worklenz workload, Plane scoped views, Kimai time records) informed patterns only.

## 17. Mock-first gate and verification

- Before code: a standalone HTML mockup built from verbatim repository CSS and existing DOM classes with synthetic data, showing: a current-quarter example; past and future emphasis; multiple-team switch; member drill-down; one actionable attention item; the update wall; the completed-work time-log drawer; the empty and unavailable states of section 12. The operator rules on the member bubble slot, the team switcher, the drawer and the Now/period labels.
- Acceptance: element-level Playwright geometry for every reused control kind (single row, fixed height, label unclipped) and settled hover assertions for every new kind; header stability matrix; sticky checks in all five modes; screenshots of each reachable state; backend tests for lead, roster, duplicate, missing, restricted, `not_lead`, caps; source guards; share-link codec tests; mode-site guard test; `make verify`.

## 18. Review record

Rev 1 was reviewed by three fresh subagents (repository feasibility; requirements/UX; data/security/performance) and a coverage pass against the brief. Rev 2 addresses: the unworkable landing default (moved out of v1), the alert-reuse coupling (Option 1 restated, Option 2 recommended), the visibility and non-lead contradictions, incomplete mode-site enumeration, header/team-control conflict, missing contract matrix, lead-resolution ambiguity, unbounded fan-out, identity leakage through share keys, worklog privacy, time zones, double counting, wrong cross-references, the mock contradicting the time-logging rule, and the `.alert-story` composition. Findings that remain open are in section 13.

## Outcome

Not executed. Design only.

## Current Accuracy

Accurate as of `origin/main` `bd98628b` (2026-12-04). Re-verify section 2 (line numbers especially) before executing.
