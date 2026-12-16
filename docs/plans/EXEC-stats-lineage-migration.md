# Legacy ↔ DELIVERY lineage in Catch Up and Statistics Implementation Plan

> **Status:** In execution (revision 3, 2026-12-01); Tasks 1-5, 7, 8 and 10 done on `feature/stats-lineage-catchup-links`, Task 6 and the Task 0 live probe awaiting the operator, Task 9 not built. See the execution status below. Revision 3 applies the operator's decisions of 2026-12-01: the related pair is created and linked by people (or a one-off script), never by the app; the plan reads only each issue's own native Relates links; a closed Legacy item's work continues in its related DELIVERY item; Catch Up shows the links on both sides. Revision 2 closed one independent review (5 P1, 9 P2). Written against `origin/main` `f85c3ce3`. It can execute from a freshly fetched `origin/main`; the only precondition is the Task 0 probe.

> **Execution status (2026-12-01):** Tasks 1 and 2 done on `feature/stats-lineage-catchup-links` (commits `27b99879`, `43897c4d`, `bcfa3e2b`); operator approved the Catch Up truck-icon placement. Task 0 (live probe) was skipped by ruling and the code uses the standard Jira `issuelinks` shape, so the first live check is still open. Divergence: the control uses a delivery-truck glyph (the row already has a link icon); `WorkRequest.entries` was added in `backend/services/planning_work.py`. Task 3 done (`af8297f8`, `bfdf2840`). Task 3 divergences: counterpart reads use their own cohort pager under the 6-page hard cap (not the request's 80-page ceiling); a bisected batch costs two pages, so 5 batches plus a bisection can lose the last half to the cap (that half is `incomplete`); each annotated row gains `lineage.head = {summary, team, assignee, jiraStatus}` (the head may be outside the fetched set); a group with a closed member lacking a terminal date is `incomplete`; a link stub without a Jira id is not requested and counts as `incomplete`; the cohort cache ignores `STATS_LINEAGE_LINKS`, so a switch flip needs `refresh` (Task 6). Team is always one shared field (`ALWAYS_SHARED_FIELD_NAMES`), so counterparts use the one Team field. Task 4 done (`66d18391`, `73081ee9`, `a4aa4b09`). Task 4 divergences: `describeStatsScope` also returns `legacyParent` and `deliveryRoles`; the note's first sentence counts only lineage rows displayed after placement and filters and names the DELIVERY heads' configured parent word; a Killed/Incomplete/Postponed head whose lineage ends Done shows Done; Created-mode Jira links list the displayed keys when lineage rows are on screen (link hidden above 250 rows without a note); Lead Times section titles are unchanged (a Legacy quarter can list DELIVERY heads under 'Epics'; operator decision open). `EpicBlock` owner budget re-synced for `relatedNames`; the other 51 extraction-lint problems and the `WorkConfigurationsEditor` handle-guard violation already exist on origin/main. Task 4 follow-up (`ef258441`, operator decision 2026-12-01): a closed Legacy Epic related to several DELIVERY Initiatives merges with none of them; the server marks it `lineage = {state: 'ambiguous', headKeys}` and the client holds it back as open (`status: 'open'`, no terminal date, lead time to today), keeping its own Jira status pill; the note's second sentence counts the held-back rows on display and `meta.lineage.ambiguous` is no longer shown; `useEngAlerts` owner budget re-synced (`a1a7395b`). Task 5 done (`642887f3`): the stats source adds `issuetype` and `issuelinks` and annotates each leaf `fields.lineage` (Legacy Story or DELIVERY Epic) and its parent `fields.epicLineage`, both from the item's own links, so the two sides of a pair carry different `id`s and clients dedupe on `headKey`; an ambiguous Legacy item carries `{state: 'ambiguous', headKeys}`; `meta.lineage` counts leaves only and `incomplete` is always 0; the source cache key changes only through the hashed field list (no digest segment, so a role-mapping change can show stale leaf lineage for up to 5 min without Refresh); the parent-summary cache gets the digest segment and a lineage-only `refresh` bypass; the test sites were aligned with the Jira site check and the dashboard ceiling re-synced (`46493114`). Task 7 done (`9d60b3a6`): data and grouping only in `statsLineage.js`, `excludedCapacityStats.js` and `projectTrackStats.js`; Project Track Epic mode takes the track and owner from the DELIVERY Initiative, while Team mode keeps the counted Story's own parent track (one-flag change if the head track is wanted there); the held-back rule applies in Project Track only (ambiguous rows keep counting, exempt from the Killed and closed-parent gates); the U1 dedupe key includes `parentGroupKey`, so a same-Sprint pair under unlinked parents counts twice; a lineage with no in-range member contributes nothing and a null Story Points value stays `0 SP`; time in phase is unchanged (Q7). Task 8 done (`20b6d883`): no production code changed; `tests/ui/stats_lineage.spec.js` (10 cases) and a shared `tests/ui/stats_panel_stub.js` (the Task 4 spec now mounts through it) cover Completed rows, each note sentence, the controls row on and off, Effort Split and Project Track; the operator has not yet signed off the note wording. Task 6 awaits the operator's live run (cold cache or Refresh, `/api/tasks`, the Lead Times cohort route and the Excluded Capacity stats-source route, three runs each with `STATS_LINEAGE_LINKS` true and false, restart between, durations only, stop above +15 % median), so the temporary switch and its test stay; `docs/features/statistics.md` and `.env.example` document it as temporary. Task 9 (unlinked-items note) was not built (Q11 default no-go). Task 10 done for docs and analytics: `docs/features/statistics.md` (Lead Time Definition and a Related Legacy and DELIVERY work section), `docs/features/eng-workflows.md`, `docs/ontology.md` (Legacy ↔ DELIVERY lineage), `docs/README_ANALYTICS.md` (two no-event allowlist rows), `docs/design-system.md` (Related-item links row, verified against the shipped truck glyph), `docs/TODO.md` and `.env.example`; `make verify` was not run and the file stays `EXEC-*` because the live Task 0 and Task 6 gates are open. Tasks 0, 6 and 9 are the only ones outstanding; this is a partial delivery. Data-accuracy fixes on `bugfix/stats-lineage-data-accuracy` (2026-12-02): the per-Sprint dedupe slot is the Sprint alone (it was parent group plus Sprint); the range-once status keeps a Done Legacy member Done under a Killed, Incomplete or Postponed head, as Lead Times does (D-L3.3); a stats-source parent read that fails is not cached, is retried on the next request and counts in `meta.lineage.incomplete`. Open decisions from the review: per-item or per-group ambiguity, member choice for Story Points and Team in the Sprint views, and time in phase ignoring lineage.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a Legacy item and a DELIVERY item are related by a native Relates link at matching levels, (1) Catch Up shows the relation on both rows, and (2) Statistics treats the pair as one piece of work (a **lineage**): Lead Times runs from the earliest start across the pair to the DELIVERY item's terminal date, and no view counts the pair twice where it would not count a rolled-over Story twice.

**Operator statements:** "for the epics in Delivery or legacy we need now ability to keep an eye on related to similar entities to calculate the lead time correctly" (2026-11-28); "we're not cloning, we're relating. so closed one continues in the other" (2026-12-01); "keep the delivery links in the legacy so there will be visibility of what was copied from legacy to delivery" (2026-12-01).

**Architecture:**

- **Source of lineage: the native Relates links on each issue, read where the app already reads the issue.** Catch Up's task search, its Epic details read, the Lead Times cohort search and the Statistics stats-source search add the standard `issuelinks` field, only when lineage applies to the request. A new pure module, `backend/services/stats_lineage.py`, keeps only Relates links that cross from a Legacy project to the DELIVERY project at the expected levels and returns one compact `lineage` object per member. No table, no route, no write, no stored state.
- **Lead Times needs the counterpart's dates.** A counterpart outside the fetched set is read with bounded `key in (...)` searches through the request's own pager, matched by immutable issue id, normalised by the existing `_normalize_cohort_issues`.
- **One scoped fetch, client-side regrouping.** The server annotates; the browser renders the Catch Up link icon and collapses lineages in the Statistics derived layers through `frontend/src/stats/statsLineage.js`. Filters never refetch.

**Tech Stack:** Flask (`jira_server.py`, `backend/services/`, `backend/routes/work_request.py`), React 19 + esbuild, `unittest` through the isolated runner, `node --test`, Playwright Chromium.

**Inputs:** [docs/features/statistics.md](../features/statistics.md), [docs/design-system.md](../design-system.md), [SUPPORT-lead-times-modes-design.md](SUPPORT-lead-times-modes-design.md), [DONE-lead-times-modes.md](DONE-lead-times-modes.md).

**Sequencing with [EXEC-jira-server-cohort-stats-extraction.md](EXEC-jira-server-cohort-stats-extraction.md).** That planned extraction moves the cohort, stats-source and Project Track code into `backend/services/epic_cohort.py`, `excluded_capacity_source.py`, `stats_fetch.py`, `stats_builders.py` and others behind patch-preserving `jira_server` wrappers. Do not run both plans at once. If the extraction lands first, apply this plan's `jira_server.py` changes to the moved bodies, keep its wrapper and injection rules, and re-key `MIGRATED_QUERY_SITES` as it prescribes; the behaviour and tests here are unchanged.

> **Task 0 live gates (2026-12-16):** the statistics source-fixes plan ([`DONE-statistics-source-fixes-and-era-compatibility.md`](DONE-statistics-source-fixes-and-era-compatibility.md), Task 14) defines Gate L1 (planning-level link shape) and Gate L2 (cohort route and collapsed row) as this plan's first live check. Both passed on 2026-12-16 (operator-run, read-only, pass flags only). The same work added the other-link-type count (`otherTypeLinked`, `linkTypesSeen`) to the Lead Times note.

## Evidence: how the app works today

Verified on `origin/main` `f85c3ce3`, 2026-12-01. Line numbers are anchors; re-read them before editing.

| Area | Where | Today | Lineage consequence |
|---|---|---|---|
| Catch Up tasks | `fetch_tasks` (`jira_server.py:3426`), admission `admit_work_request` (`:3419`, roles at `:3458`), field list (`:3581-3603`), slim issue (`:3800-3830`) | Explicit field list (`summary, status, priority, issuetype, assignee, updated, <SP>, parent, project, subtasks` + Sprint, Epic Link, Team); response is a slimmed copy | `issuelinks` must be added to the list and reduced into the slim issue |
| Catch Up tasks cache | `TASKS_CACHE`, key `build_tasks_cache_key` (`:2748`, includes `TASKS_CACHE_SCHEMA_VERSION` at `:225` and the configuration segment, **not** the field list), partitioned per user (`:3483-3489`), 5 min TTL | A field change does not change the key | The key needs a lineage segment when lineage applies |
| Epic details | `fetch_epic_details_bulk` (`:2838`), fields at about `:2866`, search without explicit context | Epic header data for Catch Up | `issuelinks` added there for Epic headers, with an explicit context |
| Story row | `frontend/src/issues/IssueCard.jsx` (`.task-header` at `:221`, `.task-remove` at `:224`, `.task-header-right` at `:273` holding `task-inline-meta` with `task-key-link` and SP) | `.task-header` reserves the ✕ lane with `padding-right: 2.2rem`; `.task-remove` is `position: absolute; top: 0.45rem; right: 0`, 1.5rem, hover-revealed (`frontend/src/styles/eng/issues.css:165-200`); `.task-header-right` is a column flex (`frontend/src/styles/eng/dependencies.css:102`) | The lane slot sits between `.task-header-right` and the ✕ lane |
| Epic header | `frontend/src/eng/EpicBlock.jsx` (`.epic-meta` at `:255`, first child the status readout) | — | The slot becomes the first child of `.epic-meta` |
| Existing kinds | `frontend/src/ui/IconButton.jsx` (`icon-button--sm`), `planning-review-column-action` (`frontend/src/styles/eng/planning-review-table.css:78`), `frontend/src/eng/PlanningPopover.jsx` (`PlanningPopover({open, onClose, label, trigger, children, error, anchorClassName})`), `task-key-link` (`issues.css:303`); `docs/design-system.md` rows "Icon buttons" and "Inherited-view hint and its dismiss" | Reusable without new classes | Only one layout wrapper is new |
| Lead Times unit | `fetch_epic_cohort_data`, `fetch_closed_epic_cohort_data` (`:5711`, `:5831`) | Parent role (Legacy Epics, DELIVERY Initiatives); the Created flat path calls `jira_search_request(payload)` without context (`:5769`) | Lineage reads pass `context=auth_context` |
| Lead time | `_normalize_cohort_issues` (`:5555`) | `terminal − created`, terminal from `resolutiondate` else changelog; ≤ `EPIC_COHORT_ENRICH_MAX_ISSUES=200` changelog reads per call (`:5573`) | A DELIVERY item's lead time starts at its own creation |
| Mixed-era ranges | `_cohort_range_fetch` (`:6609`), `admit_quarter_range` (`backend/routes/work_request.py:103`) | Each segment searches its own configuration's projects | A DELIVERY item created in a Legacy-configured quarter (for example while preparing next year) is never shown by Created mode today; lineage reaches it through its Legacy item |
| Last N | `admit_last_n_request` (`:3366`) | One configuration, 200-item closed window | A Legacy item closed after its work moved can enter the window |
| Cohort route | `get_epic_cohort_stats` (`:6653-6770`) | No `Server-Timing` | Latency by wall clock |
| Cohort cache | `EPIC_COHORT_CACHE`, gated by `jira_home_process_cache_enabled` → `False` (`backend/auth/cache_policy.py:18`) | Off | Nothing to migrate |
| Stats source | `fetch_excluded_capacity_stats_source` (`:6194`), `admit_sprint_id_groups` (`:6329`, `active_entries` at `:6341`), parent metadata `fetch_cached_excluded_capacity_epic_summaries` (`:6061`) | Planning leaves with `epicKey` | Leaves map Legacy Story ↔ DELIVERY Epic, parents Epic ↔ Initiative |
| Stats caches | source cache key hashes the field list (`:6169`), 300 s; parent-summary cache (`:6054`) 3,600 s, no `refresh` argument, emptied only by `clear_auth_sensitive_caches` (`:1953`) | — | Summary cache needs `refresh` and a digest segment |
| Client stats builders | `frontend/src/stats/excludedCapacityStats.js` (`buildEpicTeamModeBuckets` key `epicKey::sprint` at `:576`, `buildEffortTypeSplitRows` `:432`), `frontend/src/stats/projectTrackStats.js` (`inScope` `:35`, `CLOSED_EPIC_STATUSES` `:10`, `firstSprint`) | Per-Sprint views count a rollover in each Sprint; Effort Split and Project Track count it once | Rules U1/U2 below |
| Lead Times filters | `filterCohortIssues` (`frontend/src/cohort/cohortUtils.js:202`, exclusion `:212`), `deriveProjectOptions(cohortIssues)` (`frontend/src/stats/useStatsData.js:499`); rows rendered by `frontend/src/cohort/OpenEpicsChart.jsx` from `LeadTimesEpicCharts.jsx`, no entity-name prop | — | Exclusion, options and wording need lineage handling |
| Configuration | `normalize_work_configurations` (`backend/services/work_structure.py:455-480`): two entries, inner bounds required and contiguous, projects **not** required disjoint; `active_entries` (`backend/routes/work_request.py:81`) | — | Roles from admitted entries; an overlap rule |
| Source guards that read `jira_server.py` | `tests/test_issue_edit_cache_generation.py` (generation compare under `_cache_lock` for `TASKS_CACHE` and the stats caches), `tests/test_oauth_cache_isolation.py`, `tests/test_work_structure_negative_credentials.py`, `tests/test_jira_search_pagination_source_guard.py`, `tests/test_python39_runtime_source_guards.py`, `tests/test_work_structure_consumer_inventory.py` | — | Must stay green |

## Definitions

- **Lineage roles** (Legacy item ↔ DELIVERY item, one level up):

  | Where it counts | Legacy item | DELIVERY item |
  |---|---|---|
  | Catch Up Epic header; Lead Times row; stats-source parent (`epicKey`) | Epic (Legacy parent role) | Initiative (DELIVERY parent role) |
  | Catch Up Story row; stats-source leaf | planning Story/Task (Legacy planning role) | Epic (DELIVERY planning role) |

  Legacy Initiative ↔ DELIVERY Objective is not covered: no Catch Up row or Statistics view in this plan uses that level.
- **Lineage link:** a native issue link whose `type.name` is `Relates` (case-insensitive), from the `issuelinks` field, between an issue in a Legacy-only project and one in a DELIVERY-only project, at the same row above. No other link type is considered. A project in both configurations' scopes is overlapping; links touching it are skipped and counted (`overlapSkipped`). The linked issue's project is its key prefix. Direction does not matter. Roles come from the configuration only: parent through `WorkRoles.parent_term()`, Legacy planning through `WorkRoles.planning_type_id()` / `WorkRoles.legacy_planning_names` (`None` = mapped id, `[]` = unrestricted, which needs the stub's `issuetype.hierarchyLevel == 0` and `subtask == false`; if Task 0 finds those keys absent, Story-level lineage is off for an unrestricted Legacy configuration: `leafComputed=false`), DELIVERY roles through mapped type ids.
- **Meaning (operator, 2026-12-01):** the pair is related, not cloned; the Legacy item's work **continues** in the DELIVERY item. The DELIVERY item is the lineage **head**; Legacy items are its **sources**.
- **Lineage group:** the connected set formed by lineage links at one level among the issues whose links were read. One rule for every surface: **valid** when it has exactly one head (several sources are allowed: consolidation); **ambiguous** when a read Legacy item links to two or more DELIVERY items at that level (nothing merges; Catch Up shows the keys with a neutral note); **incomplete** when a needed read failed or was capped (nothing merges, Catch Up shows nothing). A loaded Legacy item exposes its full head set in its own links, so Catch Up and the stats source detect every ambiguity that affects loaded items; the cohort route also reads unloaded members (two hops).
- **Visible lineage:** Jira omits links and issues the requester cannot browse, so lineage is per user. Hidden or partial reads show nothing rather than a wrong state.

## Decisions

### D-L1 Resolution

As in Definitions. Roles are derived from the **stored entries the request was admitted with** (one snapshot read): `admit_work_request`, `admit_quarter_range`, `admit_sprint_id_groups` and `admit_last_n_request` expose their `entries`, and `LineageRoles.from_entries(entries)` builds the matchers. Unpromoted requests (`active_entries` is `None`) get `LineageRoles = None`: no `issuelinks` requested, no lineage keys, byte-identical responses and unchanged cache keys.

### D-L2 Lead time (Q1, confirmed by the operator 2026-12-01)

**R1:** start = the earliest `created` across the lineage's members; end = the DELIVERY head's terminal date (refined by D-L3); open head ⇒ `today − start`. Rejected: earliest first-In-Progress (changes the definition for every Epic, full changelogs per member); summed active intervals (administrative closures make "active" ill-defined); members kept separate (leaves the problem).

### D-L3 Status and end date

The Legacy item's closure (commonly Killed or Incomplete once its work moved) never ends a lineage, because the work continues in the head:

1. Head open → open.
2. Head Done → Done; end = the later of the head's terminal date and any Legacy source's Done date.
3. Head Killed, Incomplete or Postponed and a Legacy source Done → Done at the latest Legacy Done date (Q2, open edge).
4. Otherwise → the head's status and terminal date.

**Counting rule:** a Legacy item closed as Killed or Incomplete whose related DELIVERY item is live is **not** killed or incomplete work in Lead Times, Project Track (both modes) or the Team views; its counting status is the lineage head's status. Postponed stays terminal in Created mode and excluded from the closed modes.

### D-L4 Lead Times placement and filters

- **Placement (Q5):** Created mode places a lineage by its start (`startQuarter`/`startMonth` from `assign_to_period`), i.e. where the work began; Closed mode and Last N by the head's end date, after the collapse.
- Row identity (key, summary, Team, assignee, `jiraStatus`) is the head's; status, dates and lead time are the lineage's.
- **Project filter (Q10):** matches any member's project; options are derived from all members before the collapse; the head's project is displayed.
- **Exclusion (Q4):** Lead Times rows are excluded when **any** member key is in `excludedCapacityEpics` (Exclude Excluded Capacity) or any member is tagged Ad Hoc, so work hidden in Legacy stays hidden while it continues in DELIVERY. Per-leaf views keep the leaf's own parent key (D-L5).
- The closed-mode Jira link lists head keys.

### D-L5 Statistics stats-source views (Q9)

- **Parent grouping (one rule):** views grouping by `epicKey` (Mono vs Cross, Team Cross Share, Project Track Epic mode) group by `parentGroupKey = fields.epicLineage.headKey` when the parent lineage is valid, else `epicKey`. Excluded/Ad Hoc membership stays the leaf's own `epicKey`.
- **U1 per-Sprint views** (Excluded Capacity trend, Mono vs Cross, Team Cross Share): each member counts in its own Sprint bucket, like a rollover; two members of one valid leaf lineage in the same Sprint count once (as the head when loaded), whatever their parents (a pair under unlinked parents counts once; revised 2026-12-02 after the data-accuracy review). Team Cross Share uses one counter for the Team totals and the cross points, so cross never exceeds a Team's total.
- **U2 range-once views** (Effort Split, Project Track both modes): one count per range. Placement (Sprint, Team, Story Points) from the earliest in-range member; status from the head (`fields.lineage.headStatus`, read from the link stub, so known when the head is outside the range); closed-parent gate from `fields.epicLineage.headStatus`. View filters (Team-mode Killed drop, Epic-mode closed-parent drop, capacity side, exclusions) run **after** the dedupe on those values.

| View | Rule |
|---|---|
| Lead Times (all modes, cards, heatmap, lists, Workflow Status) | D-L2 to D-L4 |
| Excluded Capacity trend | U1 |
| Effort Split | U2 |
| Mono vs Cross, Team Cross Share | U1 + parent grouping |
| Project Track Team mode | U2; strip in the head's status column |
| Project Track Epic mode | U2 + parent grouping; track and closed gate from the parent head |
| Project Track time in phase | unchanged (Q7) |
| Teams, Priority, Burndown | D-L8 |

Story Points stay each member's own value; null stays null and shows `0 SP`.

### D-L6 Catch Up link visibility

- **Data:** `fetch_tasks` adds `issuelinks` to its field list and `fetch_epic_details_bulk` to its fields, only when `LineageRoles` is non-None; each issue's links are reduced server-side to `fields.lineage = {headKey, headStatus, memberKeys, sourceKeys, state}` (`state` `valid` or `ambiguous`; `incomplete` and overlap-skipped items carry no key), and `epic_details[key].lineage` likewise. Related keys come only from that issue's own links (no counterpart reads). Raw `issuelinks` never reach the client. The tasks cache key gains the segment `lineage:<legacy digest>:<delivery digest>` (from `effective_digest`) only when lineage applies; unpromoted keys are unchanged. Payload: at most about 120 bytes per related row, zero for others (tested).
- **Control (existing kinds only):** one muted `IconButton size="sm"` with the `planning-review-column-action` look and the link glyph, no tint, no count. On a Legacy row its accessible name is `Related <DELIVERY entity word>` (for example `Related Initiative`); on a DELIVERY row `Related Legacy <Legacy entity word>`; words come from the configured entity names, never literals. Activating it opens the existing `PlanningPopover` (`label` = the same name) listing each related key as a `task-key-link` anchor to Jira (new tab), with its summary when the stub carries it. An ambiguous Legacy row lists every key and one neutral line: `Linked to more than one <DELIVERY entity word>. Keep one Relates link in Jira.` The control renders only when the row has a valid or ambiguous lineage; the slot is reserved regardless.
- **Placement (one fixed slot):** Story card: a 24 px lane at the right end of `.task-header-right`, immediately left of the ✕ lane that `.task-header` already reserves, positioned against the header's right edge (`right` = the ✕ lane width) and vertically centred on the title's first line, reserved on every card of a lane whenever lineage applies to the view (a lane-level attribute set from bootstrap configuration, not from link data), so nothing shifts when links arrive. Epic header: the first child of `.epic-meta`, reserved at 24 px likewise. The only new class is one layout wrapper, `task-lineage-slot` (no `-pill/-chip/-badge/-btn/-button` suffix, so not a registry hook), documented in `docs/design-system.md` kinds prose; no new font-family, font-size or border-radius value, no transform in hover, no `transition: all`.
- **Not a write.** Read-only inspection; no Jira write path, so no write-contract entry.

### D-L7 Statistics UI (Q3)

No new control. Lead Times rows (`OpenEpicsChart.jsx`): the existing `cohort-open-meta` line gains `· from <Legacy key>` or `· from <n> Legacy <parents>`, with a new `legacyParentWord` prop passed from `LeadTimesEpicCharts.jsx`. One `stats-note` line from `meta.lineage`: `<n> <parents> include their earlier Legacy history.`; when non-zero, `<n> have more than one DELIVERY item related and are shown separately.` and `Couldn't read the Legacy history of <n> <parents>.` Effort Split, Mono vs Cross and Project Track change numbers only.

### D-L8 Single-Sprint views

Teams, Priority and Burndown read one Sprint under one configuration's project scope; a lineage always crosses configurations, so its members can share such a dataset only through an overlapping project, whose links are skipped. Task 2 Step 0 checks the stored entries for project overlap (and records whether `scope.boardId` is equal); any overlap is reported to the operator as a configuration finding. No code change.

### D-L9 Rejected alternatives

A stored lineage table (duplicates Jira, needs sync); other link types or a configurable link type (operator: Relates only); client-side Jira reads (forbidden); summary matching (the relation is the link).

## Global constraints

- **Read-only, OAuth only.** No Jira write, no new route, no DB table or migration, no persisted setting or `localStorage` key. Lineage reads use `jira_search_request(..., context=auth_context)` / `current_jira_get(..., context=auth_context)`. Forbidden: Basic/API-token helpers (`build_jira_headers`, `HTTPBasicAuth`), service integrations, local token-store helpers (`oauth_session_data`, `save_oauth_session`, `oauth_refresh_lock`).
- **Isolation guard.** `stats_lineage.py` imports only the standard library, `backend.services.planning_work` and `backend.services.work_structure`; `statsLineage.js` imports only from `frontend/src/stats/`, `frontend/src/cohort/` and `frontend/src/eng/engWorkModel.js`. Tested by AST/regex in Task 1.
- **Request contracts unchanged.** Request bodies, the Created byte-identical request and `buildCohortQueryKey` are unchanged; responses gain optional fields only.
- **Scope.** Lineage inherits the request's workspace, configuration and Department scope; counterpart reads never widen scope or add rows.
- **Temporary switch.** `STATS_LINEAGE_LINKS` (env, default `true`) exists only for Task 6's latency comparison and is removed there.
- **Catch Up initial load is performance-critical:** no extra Jira call; Task 6 measures it.
- **Postmortems:** MRT009 (sticky offsets unchanged), MRT010, MRT016, MRT017 (no readout over a control), MRT019, MRT020/MRT021 (reuse kinds without overriding layout), MRT028 (Epic header), MRT031 (`key in` batches via `key_batches`).
- **Budgets:** `tests.test_codebase_structure_budgets`; re-sync `scripts/extraction_lint/owner_budgets.json` only for registered frontend files that grow (it has no backend entries).
- **New Python modules:** `from __future__ import annotations` if using `X | None`.
- **Runner commands.** `RUN` = `export PATH=/opt/homebrew/opt/node@20/bin:$PATH && .venv/bin/python tests/run_isolated_runtime_tests.py --node "$(command -v node)"`; red commands `--include` new tests, green commands add new sources. Node: `node --test tests/<file>.js` on Node 20. Chromium: `npm run build && npm run test:frontend:ui -- <spec>.js`.
- **Fixtures.** Synthetic keys only (`LEG-*`, `DLV-*`).

## Performance and fan-out gates

- **Links:** zero extra Jira calls in Catch Up, the stats source and the cohort's own rows.
- **Counterpart reads (Lead Times only):** `key_batches` (`backend/services/epic_cohort_closed.py:141`) uses `eng_board.split_epic_batches` (`MAX_BATCH_SIZE = 40` keys, `MAX_ENCODED_REQUEST_BYTES = 7000`, page token budgeted at 1.5× JQL + 256 bytes, `backend/services/eng_board.py:28-35`, `:353`, `:693`); a batch of ≤ 40 keys is one page at `maxResults=100`. Caps: `LINEAGE_MAX_COUNTERPARTS = 200` keys, two hops, `LINEAGE_MAX_PAGES = 6` (five batches plus one bisection retry) through the request's `_make_cohort_pager`, inside its 80-page ceiling. Over a cap: affected groups are `incomplete`.
- **Failures:** `EpicCohortScopeError` in the lineage path is caught (`incomplete`, never a 400); a `400` batch (unreadable or deleted key, confirmed in Task 0) is retried once as two halves; results match links by id (moved issues still match); a missing id is `incomplete`.
- **Changelog fallback:** counterpart normalisation gets `enrich_limit = max(0, EPIC_COHORT_ENRICH_MAX_ISSUES − reads already made)` through a new optional keyword on `_normalize_cohort_issues` (default unchanged) that also reports its count.
- **Measured:** tests prove call/page counts and byte-identical responses without lineage; Task 6 compares wall-clock times with the switch on and off for `/api/tasks`, `/api/stats/epic-cohort` and `/api/stats/excluded-capacity-source`, stopping above +15 % median.

## Endpoint contract matrix (responses only)

| Route | Policy | Request | Added to the 200 response |
|---|---|---|---|
| `GET /api/tasks`, `GET /api/tasks-with-team-name` (`backend/routes/eng_routes.py:2014`, `:2023`) | existing | unchanged | per related issue `fields.lineage`; per related Epic `epicDetails[key].lineage`; `meta`-free |
| `POST /api/stats/epic-cohort` | existing | unchanged | per member `lineage` (cohort shape); `meta.lineage` |
| `POST /api/stats/excluded-capacity-source` | existing | unchanged | per member `fields.lineage`, `fields.epicLineage`; `meta.lineage` |
| other stats routes | existing | unchanged | none |

No policy row changes (`tests/test_endpoint_security_matrix.py`).

**Shared shape:** `{id, headKey, headStatus, memberKeys, sourceKeys}` (`id` = sorted joined `memberKeys`); Catch Up adds `state` and per-key `summary` when the stub has it; the cohort adds `{startDate, startQuarter, startMonth, endDate, status, leadTimeDays, terminalDateSource, members: [{key, projectKey, createdDate, terminalDate, status, capacityType?, inFetchedSet}]}`. **Absence:** keys omitted unless the item is in a valid group (or, for Catch Up only, an ambiguous one). **`meta.lineage`:** `{computed, leafComputed, valid, ambiguous, incomplete, overlapSkipped, counterpartPages}`; no `meta.warnings` strings. **Collapsed Lead Times row:** `{key: headKey, summary, team, assignee, jiraStatus, projectKey, memberProjectKeys, createdDate: startDate, createdQuarter: startQuarter, createdMonth: startMonth, terminalDate: endDate, status, leadTimeDays, terminalDateSource, capacityType: 'ad_hoc' if any member is, lineage}`.

## State and ownership

- No stored state; nothing added to `backend/security/CONFIGURATION_OWNERSHIP.md`.
- **Caches:** tasks cache gains the lineage segment; cohort cache and `stats_cache.json` are off; the stats-source key already hashes fields; the parent-summary fetch gains `refresh` (from `fetch_excluded_capacity_stats_source(refresh=...)`) and the digest segment. Client caches are per page session.
- **Freshness:** a link made in Jira shows after the tasks/stats-source TTLs (5 min) and the parent-summary TTL (1 h), or at once on the existing forced refresh.
- **Concurrency:** read-only, per user. **States:** loading (slot reserved, empty), related, ambiguous, nothing; existing 401 lock; scope switch refetch. No edit state.

## Analytics impact review

No new `userevent`: opening the popover is inspection, and `task-key-link` anchors are not instrumented today (`IssueCard.jsx:183-191`). Two No-Event Allowlist rows in `docs/README_ANALYTICS.md`: "Catch Up related-item links" (trigger none, `event_type=none`, `event_name=none`, `feature_name=catch_up`, typed params none) and "Statistics lineage collapse" (same, `feature_name=stats`); no keys or counts are sent; `api_result` unchanged; no GA4 runbook change. The optional unlinked list (Task 9) reuses `external_link_opened` with `link_type=jira_issue_list`, `source_surface=lead_times` and a bucketed count, as the closed-mode Jira link does.

## File Map

| Action | Path | Responsibility |
|---|---|---|
| Create | `backend/services/stats_lineage.py` | Pure lineage model |
| Create | `tests/test_stats_lineage.py`, `tests/test_stats_lineage_api.py` | Units, guard, route tests |
| Modify | `backend/routes/work_request.py` | Expose admitted entries |
| Modify | `jira_server.py` (`admit_work_request`, `fetch_tasks`, `build_tasks_cache_key`, `fetch_epic_details_bulk`, `admit_last_n_request`, `admit_sprint_id_groups`, `fetch_epic_cohort_data`, `fetch_closed_epic_cohort_data`, `_normalize_cohort_issues`, `_cohort_range_fetch`, `get_epic_cohort_stats`, `_build_excluded_capacity_stats_source_fields`, `build_excluded_capacity_issue_payload`, `fetch_cached_excluded_capacity_epic_summaries`, `excluded_capacity_epic_summary_cache_key`, `fetch_excluded_capacity_stats_source`) | Conditional `issuelinks`, annotation, counterpart reads, cache segments, temporary switch |
| Create | `frontend/src/eng/RelatedItemsControl.jsx` | The Catch Up control and popover content |
| Modify | `frontend/src/issues/IssueCard.jsx`, `frontend/src/eng/EpicBlock.jsx` | The fixed slot |
| Modify | `frontend/src/styles/eng/issues.css`, `frontend/src/styles/eng/epics.css` | `task-lineage-slot` layout and lane reservation |
| Modify | `docs/design-system.md` | Kinds row "Related-item links" |
| Create | `frontend/src/stats/statsLineage.js`, `tests/test_stats_lineage.js` | Client helpers and tests |
| Modify | `frontend/src/stats/useStatsData.js`, `frontend/src/cohort/cohortUtils.js`, `frontend/src/cohort/OpenEpicsChart.jsx`, `frontend/src/cohort/LeadTimesEpicCharts.jsx`, `frontend/src/stats/StatsPanel.jsx` | Lead Times collapse, filters, wording |
| Modify | `frontend/src/stats/excludedCapacityStats.js`, `frontend/src/stats/projectTrackStats.js` | U1/U2 and parent grouping |
| Modify | `tests/test_epic_cohort_api.py`, `tests/test_excluded_capacity_stats_api.py`, `tests/test_excluded_capacity_stats.js`, `tests/test_project_track_stats.js`, `tests/test_work_structure_stats.js`, `tests/test_use_stats_data.js`, `tests/test_stats_panel.js`, `tests/test_work_entity_literal_guard.js` (add `RelatedItemsControl.jsx` to `FILES`), `tests/test_design_system_ratchets.js` (must pass) | Regression |
| Create | `tests/ui/eng_related_items.spec.js`, `tests/ui/stats_lineage.spec.js` | Chromium |
| Modify | `docs/features/statistics.md`, `docs/features/eng-workflows.md`, `docs/ontology.md` (new entry; never line 3), `docs/README_ANALYTICS.md` | Docs |
| Modify | `scripts/extraction_lint/owner_budgets.json` | Only if needed |
| Modify | `docs/plans/EXEC-stats-lineage-migration.md`, `docs/plans/README.md` | Status; later `DONE-` |

All Modify paths exist on `origin/main` `f85c3ce3`; Create paths do not.

## Tasks

### Task 0: Live shape probe (operator gate, read-only)

Live-data handling: read-only, transient, numbers and booleans only, nothing saved, no screenshots; the operator signs in and runs it; the chosen key is typed into a prompt, stays in browser memory and is never written to a file, log, chat or this plan.

- [ ] **Step 1:** In a signed-in Jira tab of the workspace's site (the operator's own session), pick a Legacy Epic that has a Relates link to a DELIVERY Initiative and paste into that tab's developer console:

  ```js
  (async () => {
    const key = prompt('Legacy Epic key (kept in memory only)');
    const q = async (jql, fields) => {
      const r = await fetch(`/rest/api/3/search/jql?jql=${encodeURIComponent(jql)}&fields=${fields}&maxResults=5`, { headers: { Accept: 'application/json' } });
      return { status: r.status, body: r.status === 200 ? await r.json() : null };
    };
    const a = await q(`key = "${key}"`, 'issuelinks');
    const links = a.body?.issues?.[0]?.fields?.issuelinks || [];
    const ends = links.map((l) => l.inwardIssue || l.outwardIssue).filter(Boolean);
    console.log({
      status: a.status, links: links.length,
      relatesNamed: links.filter((l) => /^relates$/i.test(l.type?.name || '')).length,
      endHasId: ends.every((e) => !!e.id), endHasTypeId: ends.every((e) => !!e.fields?.issuetype?.id),
      endHasHierarchyLevel: ends.every((e) => typeof e.fields?.issuetype?.hierarchyLevel === 'number'),
      endHasSubtaskFlag: ends.every((e) => typeof e.fields?.issuetype?.subtask === 'boolean'),
      endHasStatusCategory: ends.every((e) => !!e.fields?.status?.statusCategory),
      endHasSummary: ends.every((e) => typeof e.fields?.summary === 'string'),
    });
    const project = key.split('-')[0];
    const b = await q(`key in ("${key}", "${project}-999999999")`, 'summary');
    console.log({ unreadableKeyStatus: b.status, returned: b.body?.issues?.length ?? 0 });
  })();
  ```

- [ ] **Step 2:** Record only the printed values in this task's status line. Stop and revise D-L1 if `relatesNamed` is 0 or `endHasId`/`endHasTypeId`/`endHasStatusCategory` is false. `endHasHierarchyLevel`/`endHasSubtaskFlag` false turns Story-level lineage off for an unrestricted Legacy planning configuration. `endHasSummary` false drops summaries from the popover. `unreadableKeyStatus` decides whether the bisection retry is needed.

### Task 1: Pure lineage model and isolation guard

Branch from freshly fetched `origin/main` and verify `git log --oneline origin/main..HEAD` is empty before the first edit.

**Files:** Create `backend/services/stats_lineage.py`, `tests/test_stats_lineage.py`.

**Produces:** `LineageRoles.from_entries(entries) -> LineageRoles | None`; `lineage_links(issue, *, level, side, roles) -> [LinkEnd(id, key, status, summary)]`; `group_lineages(read_issues, *, level, roles) -> {valid, ambiguous, incomplete, overlap_skipped}`; `lineage_summary(group, rows, *, today, period_of)` (D-L2/D-L3; `period_of` is `assign_to_period` injected); `compact_lineage(group, *, surface)`.

- [ ] **Step 1: Write the failing tests.**
  - Links: `test_relates_cross_configuration_same_level_is_lineage`; `test_other_link_types_same_project_or_other_level_ignored`; `test_overlapping_project_skipped_and_counted`; `test_parent_matched_by_name_in_compatibility_mode_and_by_id_otherwise`; `test_planning_names_mapped_id_and_unrestricted_with_and_without_hierarchy_level`.
  - Groups: `test_consolidation_two_sources_one_head_valid`; `test_legacy_item_with_two_heads_ambiguous_unmerged` (also via hop 2); `test_unread_member_incomplete`; `test_stray_relates_at_matching_levels_merges_and_exposes_source_keys`.
  - Lead time: `test_start_is_earliest_created`; `test_open_head_open_from_start`; `test_head_done_end_is_later_of_head_and_legacy_done`; `test_head_killed_legacy_done_is_done_at_legacy_date`; `test_legacy_killed_or_incomplete_continues_in_open_head`; `test_postponed_head_terminal_for_created_mode`; `test_start_quarter_and_month`.
  - `test_no_entries_returns_none`.
  - Guard: `test_lineage_modules_import_only_allowed_modules` (`ast` walk of `stats_lineage.py`; regex over `frontend/src/stats/statsLineage.js` and `frontend/src/eng/RelatedItemsControl.jsx` once they exist); `test_lineage_code_uses_no_basic_or_service_credentials` (the same files plus the source segments of the touched `jira_server.py` functions via `ast.get_source_segment` contain none of `build_jira_headers`, `HTTPBasicAuth`, `service_integration`, `oauth_session_data`, `save_oauth_session`, `oauth_refresh_lock`).
- [ ] **Step 2: Run (red)** `RUN --include tests/test_stats_lineage.py tests.test_stats_lineage`.
- [ ] **Step 3: Implement** (no Jira I/O, no Flask).
- [ ] **Step 4: Run (green)** `RUN --include tests/test_stats_lineage.py --include backend/services/stats_lineage.py tests.test_stats_lineage tests.test_python39_runtime_source_guards tests.test_codebase_structure_budgets`.
- [ ] **Step 5: Commit** `Add the Legacy and DELIVERY lineage model`.

### Task 2: Catch Up related-item links (Phase 1, before the Statistics views)

**Files:** Modify `backend/routes/work_request.py`, `jira_server.py` (`admit_work_request`, `fetch_tasks`, `build_tasks_cache_key`, `fetch_epic_details_bulk`), `frontend/src/issues/IssueCard.jsx`, `frontend/src/eng/EpicBlock.jsx`, `frontend/src/styles/eng/issues.css`, `frontend/src/styles/eng/epics.css`, `docs/design-system.md`, `tests/test_work_entity_literal_guard.js`; Create `frontend/src/eng/RelatedItemsControl.jsx`, `tests/ui/eng_related_items.spec.js`; extend `tests/test_stats_lineage_api.py`.

- [ ] **Step 0:** Read `_resolve`/`admit` in `backend/routes/work_request.py` and `admit_work_request`; record how each admission helper exposes its `entries`. From the stored entries record project overlap and `scope.boardId` equality (D-L8); report any overlap to the operator.
- [ ] **Step 1: Write the failing backend tests:** `test_tasks_lineage_both_sides_from_own_links`; `test_tasks_ambiguous_lists_keys_with_state`; `test_tasks_hidden_or_missing_stub_shows_nothing`; `test_tasks_no_extra_jira_calls`; `test_tasks_unpromoted_fields_cache_key_and_body_unchanged`; `test_tasks_cache_key_gains_lineage_segment_only_when_applicable`; `test_epic_details_lineage_with_explicit_context`; `test_tasks_raw_issuelinks_not_returned`; `test_task_cache_writes_still_compare_generation` (`tests.test_issue_edit_cache_generation` stays green).
- [ ] **Step 2: Write the failing Chromium spec** `tests/ui/eng_related_items.spec.js` (synthetic fixture, desktop Chromium at 1100, 1280 and 1440 px):
  - slot right edge identical within 0.5 px across at least six Stories with different meta: a Blocks chip, a subtask bar, dependency pills, long and short titles, with and without assignee, with and without Story Points;
  - slot vertical centre within 1 px of the title's first line centre;
  - card height identical with lineage on and off;
  - no rect intersection with the key link, Story Points, the status menu or the ✕ (with the card hovered so ✕ is revealed);
  - 24×24 target: `elementFromPoint` at the slot centre and at points 11 px from it returns the control;
  - tap works under `hover: none` (emulated) and opens the `PlanningPopover` listing `task-key-link` anchors;
  - no position change between first render and after the link data arrives (fixture delays the tasks response);
  - ambiguous fixture shows both keys and the neutral line; hidden/partial fixture shows no control and no state;
  - the same geometry checks on the Epic header (`.epic-meta` first child), plus the Epic header single-row rule at 1100 and 1280 px (MRT028);
  - accessible names use the fixture's configured entity names.
- [ ] **Step 3: Run (red)** `RUN --include tests/test_stats_lineage_api.py tests.test_stats_lineage_api` and `npm run build && npm run test:frontend:ui -- eng_related_items.spec.js`.
- [ ] **Step 4: Implement** D-L6; add the design-system kinds row "Related-item links" (`eng/RelatedItemsControl.jsx` with `ui/IconButton.jsx` and `eng/PlanningPopover.jsx`; `icon-button--sm` + `planning-review-column-action`; `task-lineage-slot` layout wrapper, not a hook; read-only, no write; works by tap).
- [ ] **Step 5: Run (green)** the commands from Step 3 plus `node --test tests/test_work_entity_literal_guard.js tests/test_design_system_ratchets.js tests/test_design_system_write_contract.js`, `RUN tests.test_issue_edit_cache_generation tests.test_oauth_cache_isolation tests.test_work_structure_negative_credentials tests.test_work_structure_consumer_inventory tests.test_endpoint_security_matrix tests.test_codebase_structure_budgets`, and `npm run test:frontend:ui -- eng_story_subtasks.spec.js work_structure_catchup_warnings.spec.js`.
- [ ] **Step 6:** Before/after screenshots (synthetic data, transitions settled) of a Legacy and a DELIVERY lane; describe the change; operator visual gate.
- [ ] **Step 7: Commit** `Show related Legacy and DELIVERY items in Catch Up`.

### Task 3: Lead Times backend annotation and counterpart reads

**Files:** Modify `jira_server.py` (cohort functions, `admit_last_n_request`), `backend/routes/work_request.py` (`admit_quarter_range`), `tests/test_epic_cohort_api.py`, `tests/test_stats_lineage_api.py`.

- [ ] **Step 1: Write the failing tests:** `test_created_mode_annotates_lineage_and_reads_out_of_range_head`; `test_closed_mode_reaches_legacy_source_of_delivery_head`; `test_last_n_annotates_without_changing_window_membership`; `test_mixed_era_segments_merged_before_lineage`; `test_counterpart_pages_capped_at_six_through_request_pager`; `test_counterpart_scope_error_marks_incomplete_not_400`; `test_counterpart_batch_400_bisected_once_then_incomplete`; `test_linked_id_missing_from_results_incomplete`; `test_moved_counterpart_matched_by_id`; `test_counterpart_changelog_reads_share_remaining_enrich_budget`; `test_counterpart_never_admitted_as_row_and_scope_not_widened`; `test_unpromoted_no_issuelinks_and_byte_identical`; `test_request_body_and_created_cache_key_unchanged`; `test_lineage_roles_single_snapshot_read` (count `work_structure_routes.workspace_snapshot` calls); `test_lineage_reads_without_request_context_reach_real_auth_wrapper` (explicit DB/OAuth context, only `jira_server.HTTP_SESSION` patched); `test_oauth_context_only` (patch `jira_server.build_jira_headers`, `jira_server.oauth_session_data`, `jira_server.save_oauth_session` to raise; both cohort modes answer 200 with lineage); `test_switch_off_requests_no_issuelinks` (removed in Task 6).
- [ ] **Step 2: Run (red)** `RUN --include tests/test_stats_lineage_api.py tests.test_stats_lineage_api tests.test_epic_cohort_api`.
- [ ] **Step 3: Implement** (annotate after segments merge; counterpart reads through the request pager with `context=auth_context`; strip raw links).
- [ ] **Step 4: Run (green)** `RUN --include tests/test_stats_lineage_api.py --include tests/test_stats_lineage.py tests.test_stats_lineage tests.test_stats_lineage_api tests.test_epic_cohort_api tests.test_epic_cohort_closed tests.test_work_structure_stats tests.test_oauth_stats_routes tests.test_jira_search_pagination_source_guard tests.test_codebase_structure_budgets`.
- [ ] **Step 5: Commit** `Annotate Lead Times rows with their Legacy lineage`.

### Task 4: Lead Times client collapse and wording

**Files:** Create `frontend/src/stats/statsLineage.js`, `tests/test_stats_lineage.js`; Modify `frontend/src/stats/useStatsData.js`, `frontend/src/cohort/cohortUtils.js`, `frontend/src/cohort/OpenEpicsChart.jsx`, `frontend/src/cohort/LeadTimesEpicCharts.jsx`, `frontend/src/stats/StatsPanel.jsx`, `tests/test_use_stats_data.js`, `tests/test_work_structure_stats.js`, `tests/test_stats_panel.js`.

- [ ] **Step 1: Write the failing Node tests:** one row per valid lineage with the collapsed-row shape; Created mode by start (a range holding only the DELIVERY item's creation drops it); Closed and Last N by head end; a Legacy Epic closed Killed or Incomplete with an open head is open, not killed; ambiguous/incomplete rows unchanged (same identity); project options include Legacy member projects and the filter matches any member; exclusion hides a lineage when any member key is listed or any member is Ad Hoc; the note counts from `meta.lineage`; the `from` text uses the Legacy parent word in DELIVERY scope; a filter change sends no request.
- [ ] **Step 2: Run (red)** `node --test tests/test_stats_lineage.js tests/test_use_stats_data.js tests/test_work_structure_stats.js tests/test_stats_panel.js`.
- [ ] **Step 3: Implement** D-L4 and D-L7.
- [ ] **Step 4: Run (green)** the same plus `node --test tests/test_work_entity_literal_guard.js tests/test_analytics_source_guards.js tests/test_stats_module_extraction_source_guards.js tests/test_cohort_grid_source_guards.js` and `RUN tests.test_codebase_structure_budgets`.
- [ ] **Step 5: Commit** `Show Lead Times per lineage`. **Phase 1 ends after Task 6's Catch Up and Lead Times measurements.**

### Task 5: Stats-source backend annotation

**Files:** Modify `jira_server.py` (stats-source functions), `tests/test_excluded_capacity_stats_api.py`, `tests/test_stats_lineage_api.py`.

- [ ] **Step 1: Write the failing tests:** `test_stats_source_leaf_lineage_with_head_status_from_stub`; `test_parent_lineage_from_summary_fetch`; `test_summary_cache_segment_has_both_digests_and_refresh_bypasses_it`; `test_stats_source_no_extra_jira_calls`; `test_stats_source_unpromoted_byte_identical`; `test_raw_issuelinks_not_returned`; `test_shared_shape_matches_cohort_and_tasks`.
- [ ] **Step 2: Run (red)** `RUN --include tests/test_stats_lineage_api.py tests.test_stats_lineage_api tests.test_excluded_capacity_stats_api`.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run (green)** `RUN --include tests/test_stats_lineage_api.py --include tests/test_stats_lineage.py tests.test_stats_lineage_api tests.test_excluded_capacity_stats_api tests.test_group_excluded_capacity_epics_api tests.test_issue_edit_cache_generation tests.test_work_structure_stats tests.test_codebase_structure_budgets`.
- [ ] **Step 5: Commit** `Annotate stats-source items with their lineage`.

### Task 6: Live latency gate and switch removal (operator)

- [ ] **Step 1:** On the operator's local instance (operator signs in), record wall-clock durations from the browser network panel with a forced refresh for one Catch Up Sprint (`/api/tasks`; also Catch Up time to first row), one Lead Times range and one Excluded Capacity range: three runs with `STATS_LINEAGE_LINKS=true`, three with `false`, server restart between. Durations only; no screenshot or payload. (The Catch Up and Lead Times halves run after Tasks 2–4 and close Phase 1; the stats-source half after Task 5.)
- [ ] **Step 2:** Above +15 % median on any route: stop and report.
- [ ] **Step 3:** Otherwise remove the switch and its test; `RUN tests.test_stats_lineage_api tests.test_epic_cohort_api tests.test_excluded_capacity_stats_api`.
- [ ] **Step 4: Commit** `Remove the temporary lineage switch`.

### Task 7: Stats-source double counting and grouping

**Files:** Modify `frontend/src/stats/excludedCapacityStats.js`, `frontend/src/stats/projectTrackStats.js`, `frontend/src/stats/statsLineage.js`, `tests/test_excluded_capacity_stats.js`, `tests/test_project_track_stats.js`, `tests/test_stats_lineage.js`.

- [ ] **Step 1: Write the failing tests** (Legacy Story in a Legacy Sprint, related DELIVERY Epic in a DELIVERY Sprint, 5 SP each, plus a rolled-over control Story): Effort Split counts the pair once (Legacy Team), equal to the control; **Legacy Killed + DELIVERY open** is counted in Team mode (Legacy Sprint, head status, strip in the head's column), in Epic mode (Legacy Epic Incomplete, Initiative open: one group under the Initiative with its track) and in Effort Split; **DELIVERY Killed + Legacy open** is dropped in Team mode; Excluded trend and Mono vs Cross count each member in its own Sprint, equal to the control; same-Sprint pair (`LEG-1` under `LEG-10`, `DLV-1` under `DLV-10`, `DLV-10` related to `LEG-10`) lands in one `parentGroupKey::sprint` bucket and counts once; Team Cross Share unchanged for different Sprints; no-lineage outputs deep-equal today's.
- [ ] **Step 2: Run (red)** `node --test tests/test_stats_lineage.js tests/test_excluded_capacity_stats.js tests/test_project_track_stats.js`.
- [ ] **Step 3: Implement** D-L5 (dedupe, then filters; chart shapes and Team Cross Share unchanged).
- [ ] **Step 4: Run (green)** the same plus `node --test tests/test_stats_utils.js tests/test_stats_no_allocation_views.js tests/test_excluded_capacity_stats_source_guards.js tests/test_eng_project_track.js`.
- [ ] **Step 5: Commit** `Count related work once in range Statistics`.

### Task 8: Statistics Chromium check

**Files:** Create `tests/ui/stats_lineage.spec.js` (fixture pattern of `tests/ui/work_structure_stats_epm.spec.js`).

- [ ] **Step 1:** Cases: one Completed row per pair with `from LEG-…` and the lineage lead time; each of the three note lines only with a non-zero count; a stray-link fixture shows its `from <key>`; Effort Split and Project Track totals equal the single count; the Lead Times controls row keeps its row count and height at 1280 px (geometry on text-bearing elements); no new control.
- [ ] **Step 2: Run** `npm run build && npm run test:frontend:ui -- stats_lineage.spec.js`.
- [ ] **Step 3:** Before/after screenshots (synthetic, settled); operator signs off the wording.
- [ ] **Step 4: Commit** `Cover Statistics lineage in Chromium`.

### Task 9 (optional, Phase 2): Unlinked items note

**Go/no-go:** the operator decides after Phase 1 whether people need help finding missing links. No-go leaves the plan complete without it.

- **What:** in Lead Times, one `stats-note` line `<n> <DELIVERY parents> in this range have no related Legacy <parent>; <m> open Legacy <parents> have no related <DELIVERY parent>.`, each count followed by the existing Jira list link (`buildJiraClosedEpicsSearchUrl`/`buildJiraIssueListLinkAnalytics`, `key in (...)` up to `DEFAULT_MAX_JQL_KEYS = 250`, `frontend/src/jiraExportUtils.mjs:1`; above that the link is omitted with the existing note). People add the links in Jira; the app writes nothing.
- **Data and budget:** DELIVERY rows already in the response carry their links (zero calls). Open Legacy parents: one strict-paged search per request, Legacy projects, the Legacy parent role, status category not Done, Department scope as the Created-mode search builds it, `issuelinks` field, capped at 200 rows (two pages of 100) through the same pager; over the cap the line says `200+`. Only the parent level (Epic ↔ Initiative) is covered.
- **Tests:** a route test for the cap and scope, a Node test for the counts, a Chromium case for the line and link. Analytics as in the review section.

### Task 10: Docs, analytics and final verification

**Files:** Modify `docs/features/statistics.md`, `docs/features/eng-workflows.md`, `docs/ontology.md`, `docs/README_ANALYTICS.md`, `scripts/extraction_lint/owner_budgets.json` (if needed), this plan, `docs/plans/README.md`.

- [ ] **Step 1:** Statistics: Lead Time Definition for lineages and a "Related Legacy and DELIVERY work" subsection with D-L5's table and the counting rule; ENG workflows: the Catch Up related-item control; ontology entry "Legacy ↔ DELIVERY lineage"; the two allowlist rows.
- [ ] **Step 2:** Record the measured gates here.
- [ ] **Step 3:** `RUN tests.test_agents_md_learnings tests.test_codebase_structure_budgets tests.test_stats_lineage`.
- [ ] **Step 4:** `make verify`; record verdicts and elapsed time.
- [ ] **Step 5:** Rename to `DONE-stats-lineage-migration.md` in the publishing commit, update the index line, then the AGENTS.md section 10 publication transaction after operator confirmation.

## Test strategy summary

Pure units (links, overlap, groups, D-L3 branches, U1/U2, filter order); backend routes (budgets, failure isolation, id matching, byte-identical unpromoted responses, single snapshot read, no-request-context auth, OAuth-only negative patches, cache segments and refresh, cache-generation guard); client layers (unchanged without lineage, corrected with it, no refetch); Chromium (Catch Up slot geometry and tap, Statistics collapse, notes, totals); isolation and credential guards.

## Review focus

1. A closed Legacy item never ends or hides work that continues in DELIVERY (Tasks 1, 4, 7).
2. Ambiguity never merges; Catch Up shows the keys with a neutral note (Tasks 1, 2).
3. Partial or hidden reads show nothing and never fail a route (Tasks 2, 3).
4. Exclusions keep hiding what they hid (Task 4).
5. The Catch Up slot never moves or overlaps (Task 2 geometry).
6. Unchanged behaviour and cache keys for unpromoted workspaces and unrelated items.

## Risks

- **R1 Stray Relates links** at matching levels relate unrelated items. Mitigation: cross-configuration, same-level and overlap rules, ambiguity detection, and visible related keys in Catch Up and Lead Times so people fix the link in Jira.
- **R2 Per-user visibility** gives different users different lineages; accepted, caches are per user.
- **R3 Latency and payload** on Catch Up's initial load and large stats ranges; Task 6 gate.
- **R4 Created-mode placement** moves a pair to where the work began; the note explains it.
- **R5 Calendar lead time** includes any idle gap between the Legacy work and the DELIVERY item.
- **R6 Parent grouping staleness** up to 1 h without a forced refresh.
- **R7 Concurrent extraction plan** touching the same functions; see Sequencing.

## Phases

1. **Phase 1:** Tasks 0–4 and the Catch Up and Lead Times halves of Task 6: links visible in Catch Up, correct Lead Times.
2. **Phase 2:** Tasks 5, 7, the stats-source half of Task 6, Task 8, and optional Task 9.
3. **Phase 3:** Task 10. Phase 1 may publish alone if the operator declares the PR partial; its doc changes then move into that publication.

## Operator decisions

| # | Decision | Default |
|---|---|---|
| Q1 | Lead-time rule | **Confirmed 2026-12-01:** earliest start across the pair → the DELIVERY item's terminal date |
| Q2 | DELIVERY item Killed/Incomplete/Postponed while a Legacy source is Done | Open edge: Done, ending at the latest Legacy Done date |
| Q3 | Lead Times toggle to show members separately | No control in Phase 1; the note explains |
| Q4 | Excluded Capacity / Ad Hoc across a lineage | Lead Times rows: excluded when any member is listed or Ad Hoc (hidden Legacy work stays hidden as it continues); per-leaf views: the leaf's own parent key |
| Q5 | Created-mode placement | By the lineage start, where the work began |
| Q7 | Project Track time in phase across the pair | Deferred |
| Q9 | Range-once views | Placement from the earliest in-range member; status and closed-parent gate from the DELIVERY head, so a closed Legacy item with a live DELIVERY item counts as live |
| Q10 | Project filter | Any member's project matches; options include Legacy projects; the head's project shown |
| Q11 | Run optional Task 9 (unlinked items note) | Decide after Phase 1; default no-go |

## Coverage and unknowns

Verified on `origin/main` `f85c3ce3`: every path, function, class and line anchor above, including the Catch Up field list and cache key, the ✕ lane geometry, the existing kinds and their design-system rows, the stats handlers, caches and batch constants, the client builders, the admission helpers and bundle validation, and the extraction plan's guards.

Not verified (no live Jira access): the link-stub shape, the Relates type name and how search answers an unreadable key (Task 0); project overlap and Board inheritance in stored configuration (Task 2 Step 0); how teams close Legacy items whose work moved; latency and payload (Task 6); counterpart changelog shapes (existing fallback reused).
