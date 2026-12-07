# My Team workspace design (#311)

> **Status:** Draft design, rev 7 (2026-12-07), simplified to a first iteration after an operator interview and a block-layout mock review (section 18). Not an implementation plan: no `EXEC-*` plan exists until the open rules in section 13 are decided, the probes in section 15 slice 0 pass and the mock-first gate in section 17 passes. Branch: `feature/311-my-team-workspace-design`, cut from `origin/main` at `bd98628b` (`origin/main` has since moved to `2cbb5cf3`; rebase and re-grep section 2 before the EXEC plan).

**Scope of this document.** The written design: structure, rules, data needs and open decisions, plus one wireframe. Rev 3, 4 and 5 narrow v1 to three blocks (team strip, "Needs your attention", capacity and People); the update wall and time logging stay in the document as later slices (sections 9, 15). The visual direction was reviewed in a standalone HTML mock built from the repository's built CSS (synthetic data, not committed: it lives in the gitignored `tmp/`); section 17 lists what that mock still has to settle before code. Colours beyond the existing tokens are deferred.

Verification basis: every "today" statement was read from the repository at that commit (section 2). **(needs data)** marks capabilities the repository does not have. **(proposed)** marks a choice made by this design that is not a repository fact or an operator decision. **(convention)** marks an organizational convention taken from the brief that no code confirms. **(decided)** marks an operator decision of 2026-12-07.

## 0. First-iteration summary (decided)

- **Who sees what.** The My Team entry is visible to every signed-in user. A reporter of a quarterly capacity ticket (the team lead) sees that team; a watcher sees the team they watch, with the same view as the lead; a user who is both on one team is shown as Lead (reporter wins). A user with no role in the lookup window (section 5) sees "No team matched". The role is personalization, never authorization: anyone who can browse the capacity project can watch a ticket, so every route still returns only what the caller's own Jira token may read (section 14). An EPM (ticket assignee) department-level view is a later, different UI.
- **Team.** One team at a time. A switcher lists the user's reporter and watcher teams alphabetically with role labels. It opens on the last used team (when still in the user's team list), else the first led team, else the first watched team, alphabetically. A known team stays selectable in a quarter that has no ticket for it (section 12).
- **Scope.** The existing header Sprint selector (a Sprint is the `YYYYQn` quarter) drives everything on the page: the team strip roster, the attention list, the capacity block and the People block. Its default is the current quarter. "All work" (no Sprint) is a Board-style option on that same selector: it shows the current quarter's members, attention for the current and next quarter, and two side-by-side capacity panels. No new quarter selector.
- **Members are quarter-specific (decided).** Each quarter has its own capacity ticket and its own watchers. A future quarter may have more, fewer or no members yet; then the strip says "Members not set yet". All work uses the current quarter's ticket members.
- **Blocks, top to bottom.** (1) Team strip: team switcher, lead and EPM, members. (2) "Needs your attention". (3) Capacity and People for the selected Sprint, or the two capacity panels for All work.
- **Attention.** Existing alert rules only (Unblock, Finish, Analyze, Start incl. Epic required) plus one new item: set team capacity for a future quarter that has none. The list covers the selected Sprint only (current and next under All work). Alert rules are extracted into one pure derivation (Option 2, section 7).
- **Capacity model.** Capacity exists only at team level. A person's load is the sum of Story Points of the work assigned to them in the selected quarter. No per-person capacity value is read.
- **Parked for later.** EPM and department view, landing default, Extend / Review carryover / Queue alert categories, the "add members to the capacity ticket watchers" item, per-person effort spreading, update wall, time logging, in-app Epic creation.

## 1. Intent

A team lead opens the dashboard and, in one screen, learns: what needs their decision, who is on the team and what each person is doing, how planned work compares with capacity, what changed lately, and whether finished delivery work has sensible time logging. Quarter focus (the selected Sprint) is combined with an ongoing team pulse. This is a coordination view, not a productivity ranking.

Goals
- A sibling ENG mode, `My Team`, reusing the ENG scope controls, design system, alert rules and the Planning team-capacity number and the Board progress bar.
- Team identity derived from the quarterly capacity ticket; personalization only, never authorization.
- Hand-offs into Catch Up, Planning, Board and Statistics preserving scope.

Non-goals
- No automatic Jira writes, reassignment or remediation. The only user-initiated write in v1 is Story Points through the existing inline editor (section 7); it needs a design-system contract entry and a call-site pin before implementation, and writes only its own issue key (section 16).
- No composite scores, no good/bad judgement colouring, no compliance scores and no story-point-to-time conversion. Per-person numbers may be sorted (operator decision) but each is labelled with what it counts (Done SP, In progress SP, Left SP).
- No replacement of the capacity-ticket model by reference products' structures.
- No new quarter/Sprint selector: everything follows the existing header Sprint selector (section 7).

Anti-goals (a failure even if it works)
- Silently mixing historical work, today's roster and future capacity.
- A zero shown where data is unavailable.
- Time-log "errors" judged by an unvalidated rule.
- Summary cards or charts pushing attention items below the fold.

## 2. Verified repository context

| Area | Today | Reference |
| --- | --- | --- |
| ENG modes | Four independent booleans (`showPlanning`, `showStats`, `showScenario`, `showBoard`); all false is Catch Up. Fixed precedence, mutual-exclusion effects. | `frontend/src/eng/engModeState.js:5-70`, `EngModeControl.jsx`, `frontend/src/dashboard.jsx:886-893,959-960` |
| Mode enumeration sites | Mode flags / `engMode` are enumerated at (dashboard.jsx): 893, 959-960, 1083 (analytics), 2344 (`deriveActiveEngMode`), 2659 (`engMode` ternary), 2754/2809/2925 (snapshots), 2865 (restore), 3028-3034 (auth resume), 3301 and 3360 (`saveUiPrefs`), 4107, 4128, 4416-4423, 4456 (reading scope), 4912 (status-transition surface), 5622, 5744, 5908 (`viewMode`), 6045 (freshness owners), 6279 (`sourceSurface`), 6447, 6886 (render gates). Elsewhere: `analytics/dashboardAnalytics.js:21,189`, `shareView/viewDefaults.js:122`, `applyController.js:23`, `resolver.js:16`. A site that misses the new mode silently falls back to Catch Up (2659, 5908, 6279). Line numbers are as read at `bd98628b`; re-grep before editing. | recon + review | Also `eng/engModeState.js:5-70` (precedence function, four mutual-exclusion effects, `applyEngMode`) and the Board-only strict-scope state `boardStrictScope` (`dashboard.jsx:896,963`, reset whenever Board is not active).
| Share links | `SHARE_VIEW_MODES = catch-up, planning, board, statistics`; Scenario and EPM excluded; unknown `mode` rejected. | `shareView/viewDefaults.js`, `codec.js:196,484`, `applyController.js` |
| Scenario gating | `scenarioAvailable`; locked Scenario has no entry; Planning and Scenario disabled for a closed or missing Sprint; effects at 3028 and 3137 knock modes out on closed Sprints. | `EngModeControl.jsx`, `dashboard.jsx:1765,3028,3137` |
| Scope controls | `SprintControl`, `GroupControl`, `TeamControl`, `useEngScope`. Compact sticky header: Sprint, Team, mode control; **no Group**. | `eng/EngControls.jsx`, `useEngScope.js`, `dashboard.jsx:6367-6393` |
| Sprint and quarter | A planning Sprint is a quarter named `YYYYQn`. `selectedSprint` is a nullable numeric Jira id; the selected quarter (`selectedQuarter`) is a separate private preference and works without a physical Sprint. States `active`/`closed`/`future`. | `backend/services/sprints.py:182-194`, `workStructure/configurationContext.js`, `dashboard.jsx:1764-1766` |
| Alerts | Ten categories derived in the browser by `useEngAlerts`, a pure derivation over about 30 App-owned inputs (`dashboard.jsx:5345-5357`) including Catch Up filters; feeding loads are gated on `isCatchUpMode` (3908, 3811, 4423). Dismissal is in-memory (`useState`, 1002), per group snapshot (saved and restored with the group snapshots, 2773-2965), not persisted. **The Epic-required ("Stories Required") rows are not alert-panel output:** `useEngAlerts.js:243` computes `storyReadinessAlerts` but does not return it, `EngAlertsPanel.jsx` never renders `StoryRequirementCard`, which only `EpicBlock.jsx:334` hosts; its dismissal is the separate `dismissedStoryRequirementIds` and its loads come from `useStoryReadiness`, gated at 3811 on `isCatchUpMode` or `showPlanning`. | `eng/useEngAlerts.js`, `eng/EpicBlock.jsx`, `eng/StoryRequirementCard.jsx`, `docs/features/alerts.md` |
| Capacity ticket | Summary `Team info <Quarter> - <Team>` in `CAPACITY_PROJECT`, found by fuzzy `summary ~` JQL then an anchored regex post-filter, teams in chunks of 20. `fetch_capacity_team_sizes` reads `summary, watches, reporter`, keeps only the watcher count and reporter display name; assignee not fetched; duplicates last-wins; only caller is the Scenario build. Watcher identities need `GET /issue/{key}/watchers` (existing fallback `fetch_watchers_count`). | `backend/services/capacity.py:61-85,409-501`, `jira_server.py:4694` | Team capacity (the number Planning compares work against) is a separate read: `/api/capacity` (`backend/routes/capacity_routes.py`), keyed by Sprint name and team names; `PlanningTeamCapacityCards.jsx` draws it with `.microbar*`.
| Team capacity read | `/api/capacity` (GET, `sprint` Sprint name required, comma-separated `teams`) returns `capacities` (omits a team whose value is null) and `entries[{teamName, issueKey, capacity}]` (every ticket, duplicates included), both keyed by the short team name from `normalize_capacity_team_name`; `fetch_capacity_for_sprint` dedupes by issue key and the later duplicate wins in `capacities`. It returns `{enabled:false}` when no capacity project is configured and 409 `capacity_config_conflict` when resolution is required. | `backend/services/capacity.py:44,310-396`, `backend/routes/capacity_routes.py:58-70` |
| Structure budgets | `dashboard.jsx` is exactly at its ceiling (7509 lines, `scripts/extraction_lint/owner_budgets.json` `lineCeiling`; hook ceilings are exact counts in `tests/test_dashboard_regrowth_guard.js`). `showBoard` appears 36 times. A new `frontend/src/myTeam/` needs no owner registration; edits to `eng/useEngAlerts.js` are unregistered. | `tests/test_codebase_structure_budgets.py` |
| Per-person capacity | App DB (`planning_team_sprint_capacity`), Story Points per workspace + Sprint + Team, inherited forward, keyed by `assigneeKey`. **v1 does not read it.** | `backend/services/assignee_capacity.py`, `eng/usePlanningAssigneeCapacity.js`, `DONE-planning-assignee-capacity-table-323.md` |
| Identity | Backend `RequestAuthContext` has `atlassian_account_id`, `granted_scopes`, `granted_scopes_verified`. The browser gets neither account id nor name. | `backend/auth/context.py:13-31`, `auth_routes.py:40-70` |
| Scopes | `read:me read:jira-work write:jira-work read:jira-user read:board-scope:jira-software read:sprint:jira-software read:project:jira offline_access`; a new scope forces every user to re-authorize. | `backend/auth/jira_auth.py:38`, `docs/SUPPORT-atlassian-oauth-setup.md:36-52` |
| Worklogs / changelog | No `/worklog` call exists. `expand=changelog` is already used on search and single-issue reads (`jira_server.py:5541,5567,5675`). `timetracking.timeSpentSeconds` is read only in Scenario. `sp_to_weeks = 2.0` is a Scenario constant. | `jira_server.py:4520-4599`, `planning/models.py:31` |
| Avatars | `PersonAvatar` hard-codes 14px (`width/height="14"`) and `docs/design-system.md` restricts it to existing slots, so the strip and People rows are a new slot kind needing a size contract; host allowlist `ui/avatarHosts.js` mirrored by `backend/security/avatar_urls.py`. | `ui/PersonAvatar.jsx`, `docs/design-system.md` |
| Analytics | Two-trigger dataLayer; no names, keys, teams or account ids; `eng_mode` tokens are underscore (`catch_up`). | `docs/README_ANALYTICS.md`, `dashboardAnalytics.js:189` |

Conventions from the brief not confirmed by code: reporter = lead, assignee = EPM, watchers = members. The code reads only the reporter display name.

Findings that change the brief's assumptions:
1. "Reuse existing alert rules" is not free: alerts derive from the Catch Up cohort and Catch Up state (section 7).
2. A Sprint is already the `YYYYQn` quarter; the open part is the quarter-without-Sprint case (section 13).
3. "Default landing" depends on a role lookup that is not on the cold-load path today (section 4); entry visibility no longer does (shown to everyone).

## 3. Approaches considered

A. **Frontend-only sibling mode** on existing endpoints. Fails: no identity, roster, assignee, worklog or changelog data exists.

B. **Dedicated My Team backend slice + frontend mode (recommended).** New read-only routes in one module compute lead resolution, roster, worklogs and updates server-side under the signed-in user's OAuth Jira context; the frontend composes them with existing scope, hierarchy and capacity hooks. Bounds Jira fan-out; keeps identity off the client.

C. **Extend the capacity service in place.** Fails: widens the Scenario-only `fetch_capacity_team_sizes` contract and mixes read-only personalization with capacity write routes.

Choice: B. Rev 5 resolved the alert-sourcing and landing sub-decisions (sections 7 and 4).

## 4. Navigation and placement

- Order: `My Team | Catch Up | Planning | Board | Statistics | Scenario`. Mode token `my-team`; analytics token `my_team` (via `analyticsToken`), page `eng/my_team`.
- **Fifth mode, mechanism.** Add `showMyTeam` and touch every site in section 2's enumeration row. Required specifics: (a) `engModeState.js` has four hard-coded mutual-exclusion effects and an `applyEngMode` that sets four flags; each must also clear `showMyTeam`, and a fifth effect is needed; (b) precedence in `deriveActiveEngMode` (scenario, statistics, planning, board, catch-up) gets `my-team` explicitly, decided in the EXEC plan; (c) `isCatchUpMode` (959) must add `&& !showMyTeam`, otherwise Catch Up alert loads silently run in My Team; (d) `SHARE_VIEW_SURFACES` (`dashboardAnalytics.js:21`) and `SHARE_VIEW_MODES` are separate sets; (e) a source-guard test that greps the mode flag names and fails when a new mode misses a site (the silent Catch Up fallbacks are the risk); (f) the structure-budget task (section 16). Alternative (proposed, bigger): replace the four booleans with one mode token first; rejected for v1 as a Catch Up/Planning/Board/Statistics regression surface unrelated to #311.
- **Visibility (decided).** The entry is shown to every signed-in user, in a reserved slot. A user with no reporter or watcher role gets the "No team matched" state inside the mode. Roles are resolved server-side against the capacity tickets (section 5); the entry does not depend on the selected quarter.
- **Arrival by link or restored preference (decided).** The resolved role decides: a reporter or watcher sees that team (the same view), anyone else sees "No team matched" and no team data. A link carries the team's catalog Team id (or ticket-independent team name) and never a roster or person identity.
- **Availability.** Unlike Planning and Scenario, My Team works for closed Sprints and quarters without a Sprint. The closed-Sprint knockouts at 3028 and 3137 stay for their modes; My Team needs no exemption because it is not in those lists, and the resume mapping (3028-3034) must add it explicitly. Scenario's rules are untouched.
- **Quarter without a Sprint.** My Team keys everything by the selected quarter label (`YYYYQn`). Sprint-bound reads (team capacity by Sprint id) show "Unavailable for this quarter" until a Sprint is admitted. The share-link key for the period is the existing `sprint` key plus the existing quarter token; the exact token is confirmed in the EXEC plan against `codec.js`.
- **Landing.** **Not in v1.** Making My Team the default for recognized leads needs (a) a new "mode explicitly chosen" private preference, because today "saved Catch Up" and "nothing saved" are indistinguishable (`saveUiPrefs` writes all four booleans false), (b) the lead lookup resolved before the first ENG load, which conflicts with the cache-first sprint startup and the cold-load budget, and (c) an auth-resume rule. Documented as an open rule; the v1 order stays: explicit share link, restored mode, Catch Up.
- **Share links.** Add to `SHARE_VIEW_MODES`, `SHARE_VIEW_KEYS_BY_MODE` (scope keys and the active team; the selected person is view state, not a share key in v1). **Key contract:** one new key `team`, value the catalog Team id (digits) or, when none, the ticket-summary team name, at most 80 characters, printable text only; the value is untrusted input that reaches a JQL summary search, so the backend escapes backslashes and double quotes and regex-escapes it for the anchored post-filter, with tests for quotes, backslashes, regex metacharacters and over-length input. The period token reuses the existing `sprint` key plus the quarter token confirmed against `codec.js` in the EXEC plan, `SURFACE_BY_MODE`, `SHARE_VIEW_SURFACES`, `runStageB`, resolver, codec tests, `docs/features/shareable-view-links.md`. Adding the mode to the whitelist exposes it regardless of the entry gate, hence the No-team-matched rule above. Person and team handles are opaque (section 5).
- **Scope controls.** Sprint and Department group are reused unchanged for the header; the work scope of My Team is the team's own catalog Team ids, ignoring the header Department (a team not in the catalog shows "Team not in catalog" as Unavailable in every block). The header **Team control is shown disabled in My Team**, as in Board; the strip's switcher is My Team's only team control and its own state; the `teams` share key is not written. **All work.** Board's "All work" is not a `selectedSprint = null` path: it is `boardStrictScope`, a Board-only state feeding a Board-only loader. My Team therefore needs its own All work scope token (the EXEC plan decides between a new token and generalizing `boardStrictScope`, `dashboard.jsx:963`, `EngControls.jsx:98-105,1535-1637`); it resolves the team against the current quarter and loads two quarters (current and next).
- **Header stability.** The entry is visible to everyone, so no reserved slot is needed for a late role lookup; the real risk is the sixth, first-position option widening the intrinsic-width `.eng-mode-control` and moving the search box or the ENG/EPM switch (#309). The matrix covers widths 1060-1280px, onboarding target `eng-mode-control`, and Catch Up no longer being the first option; `eng_group_board_view.spec.js` gains a row comparing My Team idle versus focused search, with and without `epmEnabled`, and entry present versus absent.
- Hand-offs ("Open in Catch Up / Planning / Board / Statistics") set the mode through the existing share-view apply path with Sprint, group and the team's catalog Team ids.

## 5. Team identity

Source: the quarterly capacity ticket. Lead = reporter, EPM = assignee, members = watchers **(convention)**.

**Fallback if the `currentUser()` probe fails (slice 0):** resolve `atlassian_account_id` server-side (already on `RequestAuthContext`) and search `reporter = "<accountId>" OR watcher = "<accountId>"`; if watcher-by-accountId is also unsupported, enumerate the window's capacity tickets and read watchers per ticket (one call per ticket, up to the page-limit bound of 2000 tickets), which is a different cost the Performance section must then re-gate. The design is not committed to the first form.

Role resolution (backend, user OAuth context, scoped to the OAuth connection's cloud id; the browser sends no project, site or ticket key). `build_capacity_jql` (`capacity.py:61-75`) takes only a Sprint name and team names and `fetch_capacity_team_sizes` fixes its fields to `summary, watches, reporter`, so role resolution needs a **new builder** (an extra-clause parameter) and an added `assignee` field: one query `(reporter = currentUser() OR watcher = currentUser())` over capacity tickets, then the existing anchored regex post-filter (fuzzy `summary ~` hits discarded), `reporter` and `assignee` read with accountIds, role decided by comparing `reporter.accountId`, results deduplicated by ticket and team. Page size 200, page limit 10 (`capacity.py:25-26`), `nextPageToken`/`isLast` paging sized with `paged_search_bytes` (MRT031: the continuation token scales with the JQL); exhausting the limit returns a `truncated` state, never "No team matched". **Lookup window (decided, 2026-12-07):** the team list is the union of roles found for the current quarter and the next quarter (two searches), plus the selected quarter when it is outside those, so a team stays selectable in a quarter whose ticket does not exist yet; "No team matched" applies only when no role is found in the window. Returns `{teamName, catalogTeamId?, ticketKey?, quarter, role: reporter|watcher}`; the account id never reaches the browser. Cases the EXEC plan must specify with tests: one ticket per team; one ticket naming several teams; several tickets for one team (duplicate state); user is reporter of a ticket for a team they do not lead (the operator decided reporter = lead for v1); user cannot browse `CAPACITY_PROJECT` ("No team matched", labelled "Capacity project not visible to you"). The lookup runs only when the mode opens (never at page load, so a restored My Team mode or a link pays it once) and is cached per user + workspace + quarter with request dedupe; the user is part of the key so one user's roles never reach another.

Roster per ticket **(needs data)**: reporter and assignee from the issue read; members from `GET /rest/api/3/issue/{key}/watchers`, one call per ticket, which needs the "view voters and watchers" permission (general knowledge, probed in slice 0). A 403, or a 200 with `watchCount > 0` and an empty `watchers` list, is `rosterStatus = restricted` and renders "Roster unavailable", never "Members not set yet" (which means a readable list with no watchers). Jira auto-watches the reporter (and may the assignee), so People rows are the union of watchers, lead and EPM, deduplicated with role labels; the "N members" count excludes lead and EPM. New function and routes in a new module; the Scenario `fetch_capacity_team_sizes` contract and the `capacity_routes.py` Jira capacity write stay untouched (a source guard keeps My Team out of that module).

People model: one person per accountId with `roles`. **No opaque person handle in v1 (rev 5):** the browser already holds accountIds and `assigneeKey` from issue data, so a handle could not be joined client-side without returning accountIds anyway, and a stateless HMAC cannot be reversed by the server. The roster returns accountId, display name and an allow-listed avatar URL; the selected person is view state only. Avatar URLs pass the existing allowlist (`avatar_urls.py`); the browser loads Atlassian image URLs directly, as Planning does. This is safe because the roster is not a new disclosure: assignees and watchers are already visible to a signed-in user in Catch Up and Planning; the time-logging slice re-confirms this per issue. Team identity in routes and links is the catalog Team id when present, else the team name from the ticket summary.

**Capacity join (rev 7).** Team capacity comes from `/api/capacity` called once per quarter for the selected team names; the join key is `normalize_capacity_team_name` of the ticket summary. "No ticket", "ticket with a null capacity value" and "duplicate tickets" are separated by reading `entries` (`capacities` hides all three); the capacity bar uses `entries`, never `capacities`. A quarter has no Sprint name only when no Sprint is admitted, in which case the read is Unavailable (section 12).

Duplicate tickets never resolve as last-wins (detected from `entries`): both keys are listed and **none is used** for roster or capacity until a lead picks one; the pick is session-only view state (not stored, not a share key), available to a lead or a watcher alike; until picked, capacity and roster are Unavailable and attention is unaffected. Missing reporter or assignee shows "Not set" with the ticket link. Ticket keys stay out of logs and PR text.

**Members count (rev 7).** Jira auto-watches the reporter and may auto-watch the assignee, so the lead and EPM can appear among the watchers; "N members" is the watcher set minus the lead and the EPM, People rows are the union of watchers, lead and EPM (each once), so with 13 members, a lead and an EPM there are 15 person rows plus Unassigned.

Membership is quarter-specific (decided): each quarter's members are the watchers of that quarter's ticket, so the roster follows the selected Sprint and All work uses the current quarter's ticket. A future ticket may list more, fewer or no watchers; an empty list renders "Members not set yet", never zero people. Jira keeps only a ticket's current watcher list, so a past quarter's roster is "as of today" (section 13).

## 6. Layout (desktop-first, v1)

Hierarchy inside the existing ENG shell. Only existing ENG controls are in the header; everything else is three light blocks. Compact and minimal: few words per row, one focal block, one number per person.

```
[My Team|Catch Up|Planning|Board|Statistics|Scenario]   Sprint 2026Q4 ▾   Department ▾   Team (disabled)
──────────────────────────────────────────────────────────────────────────────────────────────
[Team Atlas ▾]   Ticket ↗ · 2026Q4 · roster as of today
(AR) A. Rivera  Lead   (JO) J. Okafor  EPM  │  (BL)(CN)(DP)(EK)(FM)(+8)  13 members
──────────────────────────────────────────────────────────────────────────────────────────────
(55) need you   [lead; a watcher sees "need attention"]
 CREATE EPIC  INI-12 Payments revamp  2027Q1                       Create in Jira →   ×
 CREATE EPIC  INI-15 Self-serve onboarding  2027Q1                 Create in Jira →   ×
 CREATE EPIC  INI-18 Audit and compliance  2027Q1                  Create in Jira →   ×
 CREATE EPIC  INI-21 Partner API v2  2027Q1                        Create in Jira →   ×
 [Show 51 more ▾]    (expanded: flat, plain section headers, no per-group hide; "Show less ▴")
──────────────────────────────────────────────────────────────────────────────────────────────
 Quarter selected:   CAPACITY · 2026Q4  [Done|In progress|Left ........ | capacity]   56 / 60
                      (AR) A. Rivera   [bar]   14
                      ...              (BL) (CN) (DP)   (?) Unassigned
 All work selected:  [ 2026Q4 · now  [Done|In progress|Left] ]   [ 2027Q1 · next  [taken|rest ... | capacity] ]
                      (two sections on the same level, now left, next right; no People list;
                       members = the current quarter's ticket)
```

Rules
- **Team strip (decided).** The roster is the selected quarter's ticket watchers (the current quarter's under All work; "Members not set yet" when a future ticket has none). Every person is one design: avatar, bold name, muted role line (Lead, EPM, Member). The lead's avatar is larger (48px against 34px) and nothing else differs. A person with several roles appears once with their role labels. With many members the strip shows the lead, the EPM and a stack of five small overlapping avatars plus a "+N" chip and "N members"; hover titles carry names; the full named list is the People block. Avatars use the existing `PersonAvatar` and host allowlist in the real build (the mock's initials are placeholders). The strip also carries the period and the source capacity-ticket link ("Ticket ↗ · 2026Q4"), and "Not set" plus the ticket link for a missing lead or EPM. The count "N members" excludes the lead and the EPM, who are shown separately; a person with work who is not on the ticket is not hidden (section 8). **Order (decided):** when the signed-in user is a member or contributor on the team, that person is listed first in the strip and in the People list; everyone else is alphabetical.
- **Needs your attention (decided).** A flat list of the four highest-priority items, then one "Show N more" button that reveals everything else flat, under plain category headers, all unfolded; the same button becomes "Show less". Epic required (create an Epic for an initiative) always sorts first, because the team is waiting on the lead for it. No grouped or aggregated rows: showing individual items keeps the focus. The badge counts items, not rows. Details in section 7.
- **Capacity bar (decided, rev 7).** The bar is the rounded progress bar the Board epic card already uses (`story-subtasks-progress`, `-track`, `-segment`, `-done`, `-in-progress`; `styles/eng/issues.css`), not the 4px `.microbar`: Done, In progress and Left map directly onto its segments. Adaptations, each declared: the track fills its cell (team bar 0.8rem, person bar 0.5rem), the in-progress segment is flat blue with the shimmer animation disabled (an infinite animation across 17 rows is not acceptable), and Left is an explicit grey segment (`story-subtasks-progress-left`, new modifier) so free capacity stays distinguishable from remaining work. The dashed capacity marker reuses the `.microbar-marker` rule and the over-capacity number the `.microbar-meta.over` colour (`#d4380d`). Numbers use `.team-stat-value`. The capacity value is the existing `/api/capacity` read, not the per-person store. Segments reuse the existing progress colours: Done green, In progress blue, Left grey. Future quarters use the same bar: work already taken (Accepted or In progress) in the existing in-progress blue, the rest of the epics' Story Points in grey, with the capacity marker; no purple or other new colours. **Same form in every view (decided, 2026-12-07):** the current quarter (2026Q4) is the reference. A future quarter and All work use the identical form: the same rounded bar markup and thickness, the same row layout, the same hover readout and number style (the single-quarter panels are the same width; the two All work panels are the same grammar at half width); only the colours (taken blue, rest grey, the existing Done and In progress colours) and the names change. The All work panels use the same rounded bars, side by side. **One scale in every view (rev 7):** the bar scale S is the larger of the team total and the capacity; person bars use the same S (a person's Story Points divided by S), so person bars add up to the team bar in every view, Left and Unassigned work are painted grey and never left blank. The capacity marker is drawn on the team bar only, and only when the total exceeds capacity (S is then the total and the marker sits at capacity divided by S); a bar that fits inside capacity has no marker and its free part is the unpainted track. A current quarter over capacity looks exactly like the over-capacity future quarter.
- **Layout width (decided).** The main blocks stack under each other at every width; the layout does not rearrange by screen width. The two All work panels are the one exception by design: they stay two columns on the same level (now left, next right), not stacked or joined. Desktop, laptop and wide screens only (mobile and touch are not supported, decision 2026-12-02).
- **Declared design-system review stops** (new kinds, each needs approval at the mock gate, a registered class and a ratchet allowlist entry): the person chip with a larger lead avatar; the overlapping avatar stack with the "+N" chip; the attention row's "Show more" toggle and category headers inside the list; the People row (avatar, name, bar, number); the multi-segment fill of the Board progress bar for Done / In progress / Left and for taken / rest (flat blue, grey Left); the Sprint-selector "All work" option on My Team and its two-column capacity panels. The attention row reuses the real `.alerts-panel-shell` frame and the `.alert-story` composition (`alert-story-main`, `alert-story-note`, `alert-action`, `alert-remove`), the verb as an `alert-pill` at the start of `alert-story-main`, the count as `alerts-panel-summary-pill`, the category headers as `.alert-section-title`, the Story Points input as `StoryPointsEditor` with `task-inline-sp`: not new kinds (section 7). The person avatar (34/48/30px) is a new slot kind because `PersonAvatar` is fixed at 14px. `SegmentedControl` via `eng-mode-control`, `StatusPill`, `PersonAvatar`, `EmptyState` and `LoadingRows` are reused as they are. Also declared: the role label and the "Not in current roster" label, the "now" / "next" tags, the Unassigned "?" avatar and the People sort control (each pill, chip or badge class needs a ratchet allowlist entry with a reason); the team switcher reuses the shared `sprint-dropdown-*` toggle at its shared height with no size override. Plain text (not a pill, chip or badge class) for the role label and the now/next tags avoids new registrations; register them only if they become classed pills.
- The mock shows the page body only (team strip, attention, capacity and People); the header controls (mode control, Sprint, Department, disabled Team) are the existing ones and are not mocked. Supported widths: laptop and wide only.
- Hover and focus use the foundation tokens; no transform in `:hover`/`:active`, no `transition: all`; every new control kind gets a settled element-level Playwright hover assertion. The bar hover readout (Done, In progress, Left, and Free or "Over by N" when work exceeds capacity) is a pointer-positioned in-app readout, never a native `title`.
- The overview is not sticky; no sticky offsets or z-index change (MRT009); sticky stacks re-verified in all five modes with the inherited-view hint row present and dismissed.
- Each block states its time scope (section 11).

## 7. Needs your attention

Each item shows its category verb, the issue or initiative, its quarter (only under All work), the person (avatar) when one applies, the existing alert note as a short reason line when the verb alone is not enough, and one action. The verb implies who acts: Decide (Create Epic or Add Story, Set team capacity, Fill info), Coordinate (Unblock), Monitor (Finish). The row reuses the `.alert-story` title / note / dismiss composition and styles; native button semantics neutralize the global button surface; no secondary row action is added. The block heading is the count badge plus "need you" for a lead and "need attention" for a watcher (one wording in the wireframe, the mock and here).

**v1 categories (decided; rev 7 maps every existing category).** `docs/features/alerts.md` lists ten categories; each is included or dropped here, nothing is invented (there is no "dependency alert").

| Existing category | My Team | Verb and action | Source |
| --- | --- | --- | --- |
| Stories Required | included | Create Epic / Add Story (Start), Jira link; the verb follows `childWord` | **new source** (not in the alert panel): the readiness model plus `useStoryReadiness` per quarter, new row host |
| Blocked | included | Unblock, link into Catch Up | `useEngAlerts` |
| Epic Ready to Close | included | Finish, link into Catch Up | `useEngAlerts` |
| Postponed Work | included (proposed, operator to confirm) | Finish, link into Catch Up | `useEngAlerts` |
| Missing Story Points | included | Fill info, Story Points edited in place | `useEngAlerts` |
| Missing Labels | included | Fill info, link out | `useEngAlerts` |
| Missing Epic | dropped in v1 (hygiene, stays in Catch Up; proposed) | none | none |
| Empty Epic | dropped in v1 (hygiene, stays in Catch Up; proposed) | none | none |
| Backlog | dropped (retired under the combined work model, `useEngAlerts.js` header; verify in the EXEC plan) | none | none |
| Missing Team | dropped (retired under the combined work model) | none | none |
| Set team capacity (new) | included | Set team capacity, link into Planning | none: a future quarter with no capacity value or no ticket (read from `entries`) |

Deferred, not in v1: Extend, Review carryover, Plan / Queue, Review time logging, and the "add members to the capacity ticket watchers" and per-person effort spreading items. Any category without an approved rule is dropped, never invented.

**Order and size (decided).** Epic required first, then Unblock, Finish, Fill info. The collapsed list shows four items; one "Show N more" button reveals all remaining items flat under plain category headers (no per-group fold buttons), and "Show less" collapses back. No aggregation by initiative: individual items keep the focus. A big count (for example 11 Epic-required initiatives and 44 not-ready Epics for one team in a future quarter) is therefore four rows plus the toggle. Within a category: items of the current quarter first, then by key. "Set team capacity" sorts second, directly after Create Epic. The badge counts undismissed items in scope (two quarters under All work).

**Window (decided, 2026-12-07).** The attention list follows the header Sprint and nothing else: with 2026Q4 selected it holds only 2026Q4 items, with 2027Q1 selected only 2027Q1 items (including the "Set team capacity" item for a quarter with none). With All work selected it covers the current and the next quarter, and each item carries its quarter label (in a single-quarter view the label is omitted as redundant). There is no focus filter and no previous-quarter carry-in; to review an earlier quarter, select it. This keeps the fan-out to one quarter (two under All work) and the attention list in the same time scope as the rest of the page.

**In-place Story Points edit (decided).** On a Fill info row the Story Points slot is the Story Points input: Enter saves, Escape cancels, 23px minimum width, no Save/Cancel buttons or popup, inherited typography. **This is new wiring, not reuse as is:** the shared `StoryPointsEditor` (`frontend/src/issues/StoryPointsEditor.jsx`) is hosted today only by `IssueCard`, the Planning table and `EngBoardEpicPanel`; Catch Up alert rows render only a "Fix fields →" link that focuses the card's input (`alertStoryNavigation.js`). The EXEC plan passes `issueFieldEdits` and the editor props into both alert panels and adds the `my_team` value to the `ISSUE_FIELD_EDIT_SURFACES` allowlist (`dashboardAnalytics.js:14,74`, otherwise the surface is silently dropped, with tests). Because `issueFieldEdits.activeEditor` is global, one issue key has one open editor at a time (an alert row and a task card never both edit). State machine: the row leaves only after Jira confirms the write; on failure the editor stays open with the typed value and an inline error (visible even when the row sits in the "Show more" part); on a stale value (changed in Jira) the value reloads and the item stays; an item that a background refresh removes mid-edit keeps its editor until settled; a saved `0` does not resolve the alert (the rule is "has Story Points greater than 0"; the existing editor accepts 0, so the row stays and shows "0 SP"); an expired session mid-edit follows the terminal 401 lock (the dirty editor is abandoned, not replayed); a Sprint or team switch mid-edit abandons the editor; dismissing a row while editing it is blocked until the editor settles; the write goes through the existing field-edit route with the configuration stamp of the rendered quarter and writes only its own issue key. The same change applies to the Catch Up alert row.

**Dismissal and resolution (decided).** Dismissal is session-only (in memory) and shared between My Team and Catch Up, which requires **one dismissal owner** in App state: today `dismissedAlertKeys` is keyed by issue key only and the Epic-required items use a separate `dismissedStoryRequirementIds` that clears on scope change; both fold into one set keyed by category + issue key (the group snapshot save and restore at 2773-2965 are in scope: Catch Up must keep restoring dismissals per group), and by team + quarter + category for items without an issue (Set team capacity). Items resolved by data changes (Story Points set above 0, an Epic created or a Story added) disappear from both views because the alerts are derived from the loaded data; the saved edit updates the loaded data at once so both views drop the item together. An item never appears twice.

**Alert data sourcing (decided: Option 2, with its real cost, rev 7).**
- **Option 1: My Team becomes a Catch Up cohort consumer.** Widens the `isCatchUpMode`-gated loads (3908, 3811, 4423) and their consumers, requires My Team's `visibleTasks` to match Catch Up's, and carries Catch Up's filters, search, status and priority state and the `alerts`/`alertTeam` share keys into My Team; loads the full cohort for a lead's first screen. Least new logic, largest coupling. Rejected.
- **Option 2 (chosen): extract the pure rule derivation** from `useEngAlerts` so My Team supplies its own scoped inputs (team scope only, no Catch Up filters) and Catch Up supplies its own; fixed alert-source endpoints stay shared. Touches Catch Up code, so the Catch Up alert tests are the regression gate; it carries a numeric before/after load gate measured with the existing load measurement. This also makes shared dismissal and resolution simple, because both views run the same rules over the same loaded data. **Understated cost (rev 5):** the derivation is not separable from App state today. `useEngAlerts` takes about 30 App-owned inputs (`useEngAlerts.js:20-30`) including `engCatchUpFilters`, `visibleTasksForList` and `searchQuery`; the feeding loads are gated on `isCatchUpMode` (`dashboard.jsx:959,3811,3908`) and return when `selectedSprint === null` (`:3910`). The EXEC plan must re-gate those sources for My Team, define a "no-filter" input contract for `engCatchUpFilters`, feed team-scoped cohorts per quarter (my team's own loader, not the private Team selection), and name the single dismissal owner.
- **What Option 2 really is (rev 7).** Not an extraction: `useEngAlerts` is already a hook of memos, and the Catch Up filter coupling is small (an identity filter object, `useEngAlertFilters.js:48-62`). The real coupling is the data feed: the App effect at `dashboard.jsx:3902-3967` (gated on `isCatchUpMode`, `selectedSprint`, `lastLoadedSprintRef`, `tasksFetched`) runs five loaders and writes App state (`missingPlanningInfoTasks`, `backlogProductEpics`, `epicDetails`). My Team needs a second, team-scoped cohort pipeline plus a refactor of that effect. Under All work two quarters need two instances; hooks cannot loop, so each quarter is a child component with its own hook call, not App state. `useEngAlerts` returns team-grouped collections, so My Team needs a flattening adapter. The Epic-required rows need the separate source above.
- **Option 3: backend recompute.** Duplicates rules in Python; drift risk. Rejected.

## 8. Capacity and People

**Roster (decided).** The People rows are the selected quarter's ticket watchers, lead and EPM (deduplicated) plus an Unassigned row; work assigned to someone not on that ticket is still shown under that person labelled "Not in current roster", so no work is hidden. A future quarter with no watchers shows "Members not set yet" and only the assigned and Unassigned rows; a restricted watcher list shows "Roster unavailable" (section 5).

**Data sources per scope (rev 5).** My Team needs its own team-scoped task loads: the existing task loader is keyed on one `selectedSprint`, returns early when none is selected, and filters by the private Team selection, which My Team disables. For a selected quarter: tasks for the team's catalog Team ids in that quarter, plus the capacity read and the roster for that quarter. Under All work: the same for the current and the next quarter (two bounded loads, numeric cap in the EXEC plan). A quarter without a Sprint: capacity and roster only, shown as "Unavailable for this quarter"; no attention, no People, and no "Set team capacity" item (which links into Planning, itself unavailable without a Sprint). "No capacity set" means a null capacity value, not zero.

**Capacity model (decided).** Capacity exists only at team level (the existing Planning team capacity, read as it is). A person's load is the sum of Story Points of the work assigned to them in the selected quarter; there is no per-person capacity value, so v1 does not read the optional per-assignee capacity store (`backend/services/assignee_capacity.py`). Watchers define the roster only. Buckets follow the Department's board status mapping, not hard-coded status names: Done, In progress, Left (= total minus Done minus In progress, that is To Do or Accepted).

**When a quarter is selected.** The Capacity block shows the team bar for that quarter and the People block lists one row per member (alphabetical by default) plus an Unassigned row.
- *Current or past quarter:* the team bar shows Done, In progress and Left on the shared scale (section 6), with one number "total / capacity"; the marker appears only when the total exceeds capacity. Each person's row has one workload bar (the Board progress-bar markup) and one number, the person's total Story Points; a hover readout shows Total, Done, In progress and Left.
- *Future quarter:* the team bar shows the total Story Points of the quarter's Epics against the capacity marker (for example 81 against 46, "35 SP over capacity" in the existing `over` state), with the part already taken (Accepted or In progress) in the in-progress blue and the rest in grey. Each person's bar is their assigned Story Points on the same scale as the team bar (a scale, not a personal capacity: no marker on person bars; only the team bar carries the capacity marker); the Unassigned row shows work nobody owns. No Story Points are split automatically and no per-person capacity is entered; spreading effort means assigning work in Planning or Jira (operator decision).
- A click on a row expands that member's issues inline (issue, read-only status pill, Story Points; the rows reuse the shared ENG issue-card structure and `StatusPill`, no write). Active sort shows the sorted column's value in the row; the signed-in user (when a member or contributor on the team) is listed first, then members alphabetically (sorting by a column overrides this order, with that user's row staying first); Unassigned is always last and pinned; non-roster rows sort with members. Rows are sortable by Total, Done, In progress and Left (operator accepted ranking as a team-lead tool); there is no "Share of team" column, no composite score and no good/bad colouring.
- With no capacity set, the bar is replaced by "No capacity set for <quarter>" and the attention item "Set team capacity" (section 7).

**When All work is selected (decided).** The People block is not shown. Two sections on the same level, now on the left and next on the right (not stacked, not joined), each with horizontal bars in the same bar grammar: "<quarter> · now" (what is happening: Done, In progress, Left against capacity) and "<quarter> · next" (what is planned and awaiting the team: the total Story Points of the quarter's Epics against the team capacity, with the part already taken in blue). The pair tells the lead whether next quarter's work fits the team's capacity. The team strip shows the current quarter's ticket members.

- Roster versus assigned-work identity: members come from the ticket (accountId); issue assignees must be matched to them. `shape_jira_person` carries `accountId` (`jira_server.py:1429`) but the EPM slim issue carries only a display name; the slice-0 probe names which payload (the Catch Up task payload) is joined. Mismatches show "Not in current roster".
- Accessible label per avatar: name and roles; no load verdict in the label. Keyboard-only accessibility is deprioritized (decision recorded in `AGENTS.md`).

## 9. Update wall and time logging (later slices, not v1)

Both stay in the design so it remains complete, but v1 ships without them. They are ordered last in section 15 and the time block starts with a probe. The v1 layout leaves no empty placeholder for them.

### Update wall (needs data)
Events: started, completed, blocker raised/resolved, assignee changed, sprint/planning/carryover change. Server-side, user OAuth context. Source and bounds (**proposed**, verified by probe in slice 0): enhanced search for team-scope issues `updated >= -14d` (paged by `nextPageToken`/`isLast`) with `expand=changelog`; embedded histories are capped (about 100 entries per issue, general knowledge to be probed), so an issue whose history reaches the cap is flagged "History truncated" and not silently partial. Caps: at most 150 issues per team, concurrency 6, per-request timeout 8s, section wall-clock budget 20s; beyond any cap the wall says "Showing last N changes". Every paged GET is sized with `paged_search_bytes` (MRT031). Cache per workspace + team + window with short TTL; concurrent loads deduplicated; 429 honours `Retry-After` and surfaces as the section's Retry. Each entry: person (accountId plus display name), issue key link, timestamp as ISO 8601 UTC plus the original offset (displayed in the user's timezone), event label. Background refresh follows the existing rule (defer around interaction, keep held data on failure). The wall reads only issues the caller's token can browse. An item never appears in both the attention list and the update wall.

### Time logging (needs data, highest risk)
- **Facts only (decided), hours.** Three neutral states: No time recorded, Partial data, Data unavailable. A breakdown by issue and by contributor. Logged time sits beside the estimate as a plain "Difference", never an error. No days or weeks, no verdict, no "Review needed", no "Review time logging" attention category, and no SP-to-time conversion.
- Source: Jira worklogs (`GET /issue/{key}/worklog`, paged by `startAt`/`maxResults`/`total`; this differs from enhanced search paging) for completed delivery items in the selected period. Whether `read:jira-work` covers worklogs is general knowledge: the slice starts with a probe on a real local session inspecting `granted_scopes`. A new scope forces re-authorization of every user, which is the operator's call.
- Period assignment: a worklog belongs to the period of its `started` date evaluated in the author's offset; the quarter window comes from the Sprint's own dates (or the calendar quarter when no Sprint is admitted). Wire format ISO 8601 UTC plus original offset.
- Fan-out: lazy only; runs when the time strip or drawer opens, never on initial load. At most 150 completed issues per team, concurrency 6, 8s timeout, 20s budget, results marked Partial data beyond any cap.
- Double counting: totals are built from raw worklogs, each belonging to exactly the issue it is logged on, never from Jira aggregate fields. A container's "including children" = own + children, each worklog counted once; subtask, Story and Epic depth covered; an Epic reachable twice (Legacy/DELIVERY relation) counts once.
- Contributor breakdown: the operator decided that watchers see everything the lead sees. Because it exposes individual effort, this is flagged as a privacy risk to re-confirm before this slice; per-issue totals follow the caller's browse permission.
- Comparison basis: recorded time is compared with the issue's Jira original/remaining estimate (`timetracking`, already read in Scenario). Story points, team capacity (SP) and recorded time stay separate columns; no variance is computed across them.
- Drawer tabs: by issue, by contributor (alphabetical).

## 10. Periods

One layout for every period (decided). The header Sprint (quarter) sets the period for the capacity and People blocks; the attention list and the team strip roster follow the same Sprint (section 7). Period state: Sprint `state` when a Sprint is admitted, else the calendar-quarter comparison of the selected label with today (section 13). Sprint-bound reads are marked unavailable, not empty, when no Sprint exists.

| Selected | Capacity block | People block |
| --- | --- | --- |
| Current quarter | Done / In progress / Left against capacity | per-person bars and totals |
| Past quarter | the same, as delivered (roster labelled "as of today") | the same |
| Future quarter | epics' Story Points against capacity, taken part in blue; "No capacity set" when none | per-person assigned Story Points against team capacity, plus Unassigned |
| All work | two side-by-side panels: now (left) and next (right) | not shown |

Nothing is hidden by period; the periods change what the bars compare, not which work is reachable.

## 11. Time scope labelling

Every block states its scope. Team strip: the roster is the selected quarter's ticket watchers (the current quarter's under All work), **as of today**, labelled so when a past quarter is selected. Capacity and People: the **selected Sprint (quarter)** in the block label ("Capacity · 2026Q4"). Attention: the selected Sprint (current and next under All work, each item labelled with its quarter). Under All work the two sections each carry their quarter and "now" / "next". The update wall and time logging (later) will carry **Now** and the selected period respectively. Whether the pulse follows the period or stays live is open (section 13); labels ship either way.

## 12. States

| State | Behavior |
| --- | --- |
| No team matched | The user is neither reporter nor watcher of any capacity ticket (decided); shows the quarter and capacity project searched; link to Catch Up. |
| Several teams | Team switcher, alphabetical, with role labels; one team at a time; no "All my teams" in v1. Opens on the last used team if the user still has a role on it in the selected quarter, else the first led team, else the first watched team, alphabetically. The last used team is a private preference. |
| Quarter change | The same team stays selected when the user has a role on it in the new quarter (decided). Otherwise the team stays selected and the page shows "No capacity ticket for <team> in <quarter>" with the switcher available; no silent jump to another team. With no role on any team in that quarter: No team matched. |
| Members not set yet | The selected quarter's ticket has no watchers (typical for a future quarter): the strip says "Members not set yet" and People shows only assigned and Unassigned rows; never rendered as zero people. |
| Missing ticket | Returned as a normal 200 with a typed state, never a 404. A known team in a quarter with no ticket: "No capacity ticket for <quarter>" with the searched summary pattern; the team stays selectable (lookup window, section 5) and a future quarter raises the "Set team capacity" item. |
| Quarter without a Sprint | Capacity and roster are "Unavailable for this quarter" (not "No capacity set"); no attention and no People; no "Set team capacity" item. |
| Capacity project not configured | `/api/capacity` returns `enabled:false` or 409 `capacity_config_conflict`: the page shows "Team capacity is not configured" (distinct from "No team matched" and "No capacity set"); both v1 routes handle it. |
| Team not in catalog | The ticket's team has no catalog Team id: all three blocks show "Team not in catalog" as Unavailable, never an empty list or zero. |
| Lookup truncated or restricted | A role search that exhausts its page limit shows "Teams may be incomplete" with Retry (never "No team matched"); a restricted watcher list shows "Roster unavailable". |
| All work, no current ticket | The team resolves against the current quarter; a team without a current ticket shows the strip's missing-ticket state and the "next" panel still renders. |
| Duplicate tickets | Section 5. |
| Missing reporter / assignee | "Not set" plus ticket link. |
| Watchers unavailable / restricted | Roster "Unavailable"; People falls back to assignees in the work, labelled "from work". |
| Capacity missing | "No capacity set for <quarter>" replaces the bar. |
| Loading | `LoadingRows` per block; blocks load independently. |
| Partial failure | Per-block inline error with Retry; other blocks keep their data (for example attention unavailable while People stays loaded). |
| Stale | Held data with "Last updated"; background refresh does not flash loading and keeps drafts, expansion and focus. |
| Auth expired | Existing terminal 401 recovery, no local UI. |
| No attention | "Nothing needs your attention in <quarter>" with the check time, distinct from Unavailable. |
| Zero vs unavailable | Typed in the response (`status: ok | unavailable | partial`) and rendered differently: `0` versus an em dash plus "Unavailable". |

## 13. Decisions and unresolved rules

The brief asks for unresolved rules to be identified, not answered. Decisions below are the operator's; the open rules keep candidate options and must not be silently resolved by implementation.

### Decided (operator, 2026-12-07)

| Rule | Decision |
| --- | --- |
| Who counts as lead | Ticket reporter only for v1 |
| Roles and access | Reporter and watcher see their team with the same view; EPM department view is later; no role = No team matched |
| Entry for everyone | Entry visible to all signed-in users |
| Team selection | One team, alphabetical, role labels; last used team first |
| Team on quarter change | Keep the same team; explicit empty state when no ticket |
| Scope | Header Sprint drives capacity and People; All work option; default current quarter |
| Attention rules | Existing alert rules only; plus the "Set team capacity" item |
| Attention window | Follows the selected Sprint only; All work shows current and next; no focus filter |
| Attention presentation | Four items, "Show more" flat list, Epic required first, no aggregation |
| Members | Quarter-specific: each quarter's ticket watchers; All work uses the current quarter's |
| All work layout | Two sections side by side (now left, next right); no People list |
| Alert sourcing | Option 2 (pure derivation extracted) |
| Dismissal | Session-only, shared with Catch Up; resolved work disappears from both |
| Story Points | Edited in place in the attention row and in the Catch Up alert row |
| Capacity model | Team-level only; person load = sum of assigned Story Points |
| People | Sortable, alphabetical by default, ranking allowed, no composite score |
| Time logging | Facts only, hours, later slice, probe first |
| Landing for leads | Out of v1 |
| Role overlap | Reporter wins; one switcher entry labelled Lead |
| Role lookup window | Roles searched for the current and next quarter plus the selected one |
| Member order | The signed-in user first when a member or contributor, the rest alphabetical |
| Same form in every view | The current quarter is the reference; future quarter and All work differ only in colours and names |
| Role is not authorization | Roles personalize only; every route returns what the caller's Jira token may read (rev 5) |
| No opaque person handles in v1 | Team id or name in links; the selected person is view state |

### Still open

| Rule | What exists | Candidate options (proposed default first) |
| --- | --- | --- |
| Sprint vs quarter without a Sprint | A Sprint is the `YYYYQn` quarter; the quarter is selectable without a Sprint. **v1 behavior in sections 4, 8, 10 and 12 already assumes (a), so confirm it.** "Current quarter" is the quarter of the active Sprint, else the calendar quarter; "next" is the following quarter label | (a) period state from Sprint state, else calendar quarter; (b) require a Sprint; (c) treat no-Sprint quarters as unavailable |
| Story-point-to-time conversion | None | (a) none, never shown; (b) an organization-supplied rule, once one exists |
| Satisfactory time-logging criteria | None | (a) factual states only; (b) a defined rule, approved first |
| Pulse live or period-following | n/a | (a) live roster and updates labelled Now; (b) follow the selected period; (c) a toggle |
| Past-quarter membership | Each quarter has its own ticket, but Jira keeps only the ticket's current watcher list | (a) label the roster "as of <date>" for past quarters; (b) add people seen on that quarter's issues (already shown as "Not in ticket roster"); (c) a per-quarter snapshot (needs storage) |
| Working-time convention | None | Hours only until configured |
| Contributor visibility to watchers | Operator: same view as the lead | Re-confirm for the time-logging slice (privacy) |
| Queue source, Extend, Review carryover | none | Deferred; a rule must be approved before any returns |
| In-app Epic creation | Jira link in v1 | A new write path with its own contract and fields; a later decision |
| Add members to ticket watchers, per-person spread | none | Later; the second capacity action after "Set team capacity" |
| EPM department view | n/a | A later, higher-level UI |
| Default landing for leads | none | Out of v1 (section 4) |
| Past-quarter "planned vs delivered" | No sprint-start snapshot | Dropped from v1 |

## 14. Data capabilities and endpoint contract matrix (proposed)

All routes are GET, read-only, OAuth-user context only (no Basic, no service token, no Home/Townsquare), workspace and site from the auth context (never from the browser), token-bound session; `backend/security/guards.py:310,328` enforces `X-Requested-With` on unsafe methods only and token-bound CSRF only for `CSRF_POLICY_CLASSES`, so the GET routes need the session and OAuth only; the existing Story Points write keeps its current CSRF and `X-Requested-With` (its route is named in the EXEC plan; `PATCH /api/capacity/<issue_key>` is a different write). **Every new route is registered in `backend/security/policy.py` as `authenticated_read`** (like `capacity-read`), and `tests/test_endpoint_policy_inventory.py` and `tests/test_backend_route_source_guards.py` are gates. Reads that carry a body would count as `user_write` for CSRF per `CONFIGURATION_OWNERSHIP.md`, so inputs go in the query string. Fan-out threads receive a captured `RequestAuthContext` and workspace; the no-request-context path is tested through the real Jira auth wrapper and config getters fall back to defaults on `ConfigStorageError`.

| Route | Query | Success body | Errors |
| --- | --- | --- | --- |
| `/api/my-team/teams` | `quarter` (omitted under All work: resolved against the current quarter) | `{status:'ok'|'unavailable'|'partial', truncated:boolean, teams:[{teamName, role:'reporter'|'watcher', catalogTeamId?, ticketKey?, quarter, state:'ok'|'duplicate'|'missing_ticket'|'missing_reporter'|'missing_assignee', duplicateKeys?}]}` | 401 terminal; 403 `capacity_project_not_visible`; 409 `capacity_config_conflict`; 502 `jira_my_team_failed`; 429 retry |
| `/api/my-team/roster` | `quarter, team` (catalog Team id or team name) | `{status, ticketKey?, lead?:{accountId, displayName}, epm?:{...}, capacity?:{value:number|null, entries:[{issueKey, capacity}]}, people:[{accountId, displayName, avatarUrl, roles}], rosterStatus:'ok'|'empty'|'unavailable'|'restricted'|'missing_ticket'}` | 401; 409 `capacity_config_conflict`; 502; 429 (a missing ticket is a 200 with `rosterStatus:'missing_ticket'`) |
| `/api/my-team/updates` | `quarter, team, windowDays` | `{status:'ok'|'partial', events:[...], cappedAt?, truncatedIssues?}` | 401; 403 `not_authorized_for_issue`; 502; 429 |
| `/api/my-team/time-logs` | `quarter, team, view=issue|contributor` | `{status:'ok'|'partial'|'unavailable', unavailableReason?, rows:[...], cappedAt?}` | 401; 403 `not_authorized_for_issue` or `scope_missing`; 502; 429 |

Roles personalize and never authorize: any user who can browse the capacity project can watch a ticket, so there is no role-based 403 and the real boundary is Jira's own permissions on every read. Both routes return only data the caller's token can already browse (assignees and watchers are visible to any signed-in user in Catch Up and Planning). Cache key: user + workspace + quarter (roster: + team), TTL 5 minutes, invalidated on a Story Points save and on the header Refresh, with request dedupe, so one user's roles never reach another. `/api/my-team/updates` and `/api/my-team/time-logs` belong to the later slices; v1 needs only `teams` and `roster`.

| Capability | Status |
| --- | --- |
| Role resolution (reporter and watcher) | New builder and fields; `currentUser()` is not used elsewhere in the repo, probe `reporter = currentUser() OR watcher = currentUser()` first |
| Roster incl. watchers | New; watcher permission probe |
| Duplicate/missing detection | New |
| Worklog aggregation | New; scope and pagination probe |
| Changelog updates | New; history cap probe |
| Alerts | Reuse via the extracted pure derivation (Option 2) |
| Team capacity (Planning store and ticket) | Reuse unchanged |
| Story Points write | Reuse the existing inline editor and write path; contract entry and call-site pin first |
| Mode, share link, analytics wiring | Extend (sections 4, 16) |

## 15. Slices (for the later EXEC plan, not executed here)

0. Gate: mock-first (section 17); probes on a real local session: `currentUser()` under OAuth for `reporter` and `watcher`, watchers permission and result shape, `assigneeKey` versus accountId; and, for the later slices, worklog scope and `startAt` pagination and the changelog embedded cap; operator decisions in section 13.
1. Backend: `my-team` `teams` and `roster` routes (new module; the Jira capacity write module stays untouched), the role-search builder with the page-limit `truncated` state, caps and per-user cache, concrete-symbol source guards (patch `jira_basic`, the service-token helpers and every Jira write method to fail, with the Story Points field-edit route the only allowed write), no-request-context tests.
2. Mode shell: fifth mode across every enumerated site, guard test, reserved header slot, share link, analytics, No-team-matched state. The All work option on the My Team Sprint selector.
3. Team strip, capacity block and People (current, past, future quarter and All work views).
4. Attention: extract the pure rule derivation (Catch Up alert tests are the regression gate, numeric load gate), the My Team list with "Show more", scoped to the selected Sprint (current and next under All work), shared dismissal, the "Set team capacity" item, and in-place Story Points in both views (contract entry and call-site pin first). Includes the new wiring of the inline editor into both alert panels (single-editor rule, `my_team` analytics surface, configuration stamp) and the single dismissal owner.
5. Update wall (later).
6. Time logging, summary then drawer (later; probe first).

## 16. Cross-cutting

- Ownership: add a row to `backend/security/CONFIGURATION_OWNERSHIP.md` (read it before any storage change): derived per-user read-only view; the only stored state is the private last-used-team preference, named by its exact private-view key in the EXEC plan. Existing permissions stay authoritative: every row returned is one the caller's token can browse.
- Credentials: user OAuth only, enforced by negative tests against named symbols.
- Jira write (Story Points): the one user-initiated write. It is the existing Jira write element: it writes only its own issue key, through the signed-in user's OAuth, with a `docs/design-system.md` contract entry and a call-site pin for each place that writes (Planning, Catch Up card, Catch Up alert row, My Team alert row) before implementation; the two alert rows are new call sites. No automatic writes.
- Performance: the role lookup runs only when the mode opens (never at page load), is cached per user + workspace + quarter and is bounded by the search page limit; the attention fan-out is one quarter (two under All work) and the roster is one ticket read per quarter; Option 2 alert sourcing and any new request carry a numeric before/after gate measured with the existing load measurement; updates and worklogs (later) never load on initial load.
- Analytics (each row needs `trigger`, `event_type`, canonical `event_name`, `feature_name` or `page_name` and typed params per `docs/README_ANALYTICS.md`): exact-set guards to update are `ISSUE_FIELD_EDIT_SURFACES` (`dashboardAnalytics.js:14`), `SHARE_VIEW_SURFACES` (:21, only if My Team offers Share), the `eng_mode` ternary (:189) and the three `dashboard.jsx` ternaries, `tests/test_analytics_source_guards.js` (`scope_type` at 73 when a new All work token is chosen; the surface sets at 125 and 693) and the README rows for `eng_mode`, `source_surface` and page names. `eng_mode=my_team`, page `eng/my_team`; typed `userevent` rows for team switch, row expand, attention "Show more" and the in-place edit, with bucketed counts only (no team index, person handle, issue key, or role flag); `docs/README_ANALYTICS.md` taxonomy and no-event allowlist updated.
- Structure budgets: edit only `dashboard.lineCeiling` and the touched `hookCeilings` in the same commit as the growth (the only dashboard growth is the 36-site flag wiring; My Team state and container live in new `frontend/src/myTeam/` modules), re-stamp the `sourceDigest` of any registered hook whose source changes, run `tests.test_codebase_structure_budgets` and `tests/test_dashboard_regrowth_guard.js`.
- Write-contract hosts: add the two alert-row hosts to the `docs/design-system.md` Jira-write JSON and `tests/test_design_system_write_contract.js`; add element-map rows for the person chip, the avatar stack, the multi-segment bar and the flat attention list.
- Last-used team: a private per-user, per-workspace value stored in the user's private view (exact key named in the EXEC plan), cleared when the team is no longer in the user's list; the stored value is a catalog Team id when present, never a bare name that a later team could reuse.
- Docs at execution: new `docs/features/my-team.md`, `docs/ontology.md` entries and verification dates, `docs/design-system.md` (new kinds and the write contract), `shareable-view-links.md`, `docs/plans/README.md`.
- Reference products (Leantime landing/updates, Worklenz workload, Plane scoped views, Kimai time records) informed patterns only.

## 17. Mock-first gate and verification

- The first-iteration block mock (rev 4 layout; rebuilt in rev 7 from the real alert, progress-bar and Story Points classes, with the strip count, ticket link and period, per-view attention lists, one scale for every bar and the signed-in lead first: team strip with the larger lead avatar and avatar stack, flat attention list with "Show more" for the selected quarter, capacity bar and People for a current quarter, the future-quarter view and the two-column All work view) was built and reviewed by the operator on 2026-12-07 as a standalone HTML file from the repository's built CSS with synthetic data, and accepted as the first iteration. It is a local artifact (gitignored `tmp/`); rebuild it from the repository CSS if needed.
- Still to settle before code, as declared review stops (section 6): the person chip and avatar stack, the attention "Show more" and category headers, the People row, the multi-segment `microbar`, and the All work option; then the mock additions for the later slices (update wall, time drawer) and the empty and unavailable states of section 12.
- Acceptance: element-level Playwright geometry for every reused control kind (single row, fixed height, label unclipped) and settled hover assertions for every new kind; header stability matrix; sticky checks in all five modes; screenshots of each reachable state (quarter selected current and future, All work, Show more expanded, Members not set yet, empty and error states); backend tests for role resolution, roster, duplicate, missing, restricted, `not_authorized_for_issue`, caps; Catch Up alert regression tests after the extraction; source guards; share-link codec tests; mode-site guard test; `make verify`. Numeric gates: Option 2 and any new request carry a before/after load measurement with a numeric threshold fixed in the EXEC plan before the first measurement (no threshold, no gate). Mode-site guard: a test that greps the four flag names plus `showMyTeam` across the enumerated files. A user who cannot browse the capacity project (403) renders "Capacity project not visible to you" (named test). Named backend tests for rev 5: a watcher-only user gets only what their own token can read (Jira denial, not the role, is authoritative); a two-user test proving user B never receives user A's cached roles; workspace isolation; a restricted watcher response (200 with `watchCount > 0`, empty list) renders restricted; a truncated capacity search; the no-write guarantee beyond the one Story Points route. Frontend: an alert-row and card never both open an editor; save failure inside "Show more"; stale revision; save of 0; dismissal shared across the two views including Epic-required; pointer-edge assertions for every bar hover readout (project learning).

## 18. Review record

Rev 1 was reviewed by three fresh subagents (repository feasibility; requirements/UX; data/security/performance) and a coverage pass against the brief. Rev 2 addressed the unworkable landing default, the alert-reuse coupling, the visibility and non-lead contradictions, incomplete mode-site enumeration, the header/team-control conflict, the missing contract matrix, lead-resolution ambiguity, unbounded fan-out, identity leakage through share keys, worklog privacy, time zones, double counting, wrong cross-references and the `.alert-story` composition.

Rev 3 (2026-12-07) records an operator interview, one question at a time, plus a visual review of a block mock. It replaced the lead-only rule with reporter/watcher access, the per-person capacity and "share of team" material with the team-level model, and the capped attention list with the four-item list plus "Show more". It added the capacity action, the focus filter, the All work view and shared dismissal, and moved the update wall and time logging to later slices. It was not re-reviewed by independent reviewers; run the plan review prompt in `docs/plans/AGENTS.md` before writing the EXEC plan.

Rev 4 (2026-12-07, same day) amends rev 3 after the operator reviewed the layout: members are quarter-specific; the attention list follows the selected Sprint (current and next under All work) and the in-block focus filter and previous-quarter carry-in are removed; All work panels return to two side-by-side sections.

Rev 5 (2026-12-07) applies three independent reviews (repository feasibility; requirements, consistency and UX; data, security and performance). It fixed: the missing-ticket case that could never raise "Set team capacity" (lookup window), the undefined team-capacity source, the Story Points editor being new wiring rather than reuse, the missing assigned-work data source per scope and the Board-only All work state, the unworkable opaque-handle scheme (dropped for v1), role as authorization (stated as personalization), reporter and EPM versus watchers, restricted watcher lists, the role-search builder and truncation, role-lookup caching and critical path, dismissal ownership and keys, the Story Points state machine, strip identity items, sort and badge rules and named tests. The lookup window, role overlap and dropping opaque person handles were then decided by the operator (section 13).

Rev 6 (2026-12-07) records the operator's decisions on the three rev 5 proposals, the rule that the future quarter and All work use the current quarter's form (colours and names differ only), and the member ordering rule (signed-in member first).

Rev 7 (2026-12-07) applies three independent reviews run against rev 6 and the mock (design doc against the repository; doc-against-mock parity; design-system reuse and budgets). It fixed: the ten-category alert mapping and the Epic-required source, the role-search fallback, policy registration, the capacity join and `entries` reading, the capacity-not-configured state, the fifth-mode specifics and budgets, the share-key contract, route shapes, analytics and write-contract lists, the Option 2 cost, and the doc-versus-mock contradictions (attention scope per view, one bar form and scale, All work width, strip content, heading wording, People list size). The mock was rebuilt from real classes and the header bar removed.

## Outcome

Not executed. Design only.

## Current Accuracy

Accurate as of `origin/main` `bd98628b` (2026-12-04) for the repository facts in section 2; the design itself was revised on 2026-12-07 (rev 7). Re-verify section 2 (line numbers especially) before executing.
