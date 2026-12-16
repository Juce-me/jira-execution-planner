# Statistics Source Fixes and Legacy ↔ DELIVERY Range Compatibility Design

> **Status:** Draft design, operator decisions Q1–Q5 recorded 2026-12-16, written against `origin/main` `e729ee76` on `feature/statistics-fixes-and-delivery-compat`. No code changed. A separate `EXEC-*` plan provides the task-level steps. Postmortem: [MRT034](../postmortem/MRT034-stats-range-stamped-with-viewed-quarter.md). Validation 2026-12-16: one independent read-only review against source found no Blocker; its 5 P1, 7 P2 and 4 Minor findings are applied in this revision (gaps in every range builder and the shared chart, lineage meta rules, analytics and design-system impact, planning-level link probe, inputs for per-era requests, exact Sprint-name stamp, working recovery action, real commands). Related: [EXEC-stats-lineage-migration.md](EXEC-stats-lineage-migration.md) (lineage, in execution), [SUPPORT-statistics-consistency-bugfix-design.md](SUPPORT-statistics-consistency-bugfix-design.md), [docs/features/statistics.md](../features/statistics.md).

## Goal

1. Excluded Capacity (and Effort Split, Project Track) load every Sprint of the selected range.
2. Mono vs Cross loads the same range and never shows a failed period as zero work.
3. A Sprint range that crosses the Legacy → DELIVERY boundary produces one coherent, honestly labelled result in every Sprint-range view.
4. Lead Times follows a Legacy Epic into its related DELIVERY Initiative through the native Relates link, and the proof of that is explicit, not assumed.

## Findings

### F-A. Root cause of items 1 and 2: the viewed quarter is stamped on every Sprint request

Symptom: viewing 2026Q4 (Legacy) with the range 2026Q2–2026Q4, the 2026Q2 and 2026Q3 Sprints fail with `sprint_catalog_mismatch`; only the viewed quarter's Sprint loads. Excluded Capacity shows the raw failure text; Mono vs Cross shows those quarters as `0.0 cross / 0.0 total / 0.00%`.

Chain, each link read in source:

1. `frontend/src/stats/useStatsData.js` (`sprintScoped`) asks `sprintInContext(sprint, workContext)`. That is true for every Sprint whose quarter lies inside the viewed configuration's range, which for Legacy (open start, inner bound 2026Q4) is all earlier quarters.
2. `fetchExcludedCapacityStatsSource` (`frontend/src/api/engApi.js`) then calls `stampBody`, which adds `contextSelector(context)`: `configurationId`, `configurationRevision`, `configurationDigest` **and `quarter` = the viewed quarter**.
3. `admit_sprint_id_groups` → `admit_sprint_source` (`backend/routes/work_structure_routes.py`) treats `quarter` as a narrowing selector and, by documented contract, never replaces it: a Sprint row whose name differs from `quarter` raises `sprint_catalog_mismatch` (pinned by `tests/test_work_structure_catalogs.py`, `?sprint=201&quarter=2026Q4`).

A node reproduction of step 1–2 for a Legacy context at 2026Q4 gives `scoped = true` for 2026Q2, 2026Q3 and 2026Q4 and `false` for 2027Q1, and the body for a Q2 Sprint carries `quarter: "2026Q4"`. The same bug applies in the DELIVERY era (viewing 2027Q2, the 2027Q1 Sprint is stamped `quarter: 2027Q2`). A read-only count probe of the local app database showed the failing Sprints are present in the Legacy configuration's validated Sprint catalog and inside its quarter range, so the catalog and range checks are not the cause; the stamped quarter is.

Introduced by `ea574ed7` ("Resolve project configuration from the viewed quarter"). Why tests missed it: the only builder test sends one same-era Sprint (`tests/test_work_structure_write_builders.js`, "same-era requests are stamped"), and the server tests pin the strict mismatch but never combine it with the client's body.

Mono vs Cross and Project Track share this source (`statsView` in `excludedCapacity | monoCrossShare | projectTrack`, one effect in `useStatsData.js`), so all three are affected; Project Track phase durations are a separate request (see F-D5).

### F-B. Mono vs Cross breaks the "unavailable, not zero" rule

`StatsPanel.jsx` renders the "Unavailable periods (not zero)" note and the warnings only for Excluded Capacity and Project Track. Mono vs Cross has neither, and its footprint rows and per-Team line series include the failed Sprints as 0. Excluded Capacity shows the raw server code (`sprint_catalog_mismatch`) and a monospace warning list, which tells the user what failed but not what to do (a recorded project rule: no warning without a next action).

### F-C. Lead Times lineage: verification result

A read-only trace (code and tests; no Jira call) of the Relates path, with a verdict per claim:

| Claim | Verdict |
|---|---|
| A Relates link between a Legacy Epic and a DELIVERY Initiative, either direction, forms a lineage (`backend/services/stats_lineage.py`) | Verified by code and test, **hand-made payloads** |
| Lead time runs from the earliest start across the pair to the DELIVERY item's terminal date (`lineage_summary`) | Verified by code and test |
| An open Initiative with a Done or Killed Legacy Epic shows open, lead time to today | Verified by code and test |
| Counterpart outside the selected range is found (Created mode, Closed mode, Last N with a DELIVERY selector) | Verified by code and test |
| One Legacy Epic related to several Initiatives never merges and is held back as open | Verified by code and test |
| `issuelinks` is requested in all three cohort modes; `STATS_LINEAGE_LINKS` defaults on | Requested: verified. Default on: code only (no test asserts the unset default) |
| The real Jira `issuelinks` shape (stub `id`, `issuetype.id`, link type name) matches the fixtures | **Link payload verified 2026-12-16** on one real pair (read-only issue read, nothing saved): `type` = `{id, name: "Relates", inward: "relates to", outward: "relates to"}`; the counterpart stub carries `id`, `key` and `fields.summary`, `fields.status` (with `statusCategory`), `fields.priority`, `fields.issuetype` (`id`, `name`, `hierarchyLevel`: Initiative 2, Legacy Epic 1). The link sat on the Initiative as `outwardIssue` pointing to the Legacy Epic. No fixture is yet a payload of this shape, and the cohort route end to end on real data is still unproven |
| The link type is named `Relates` on this Jira site | **Verified** on the same pair (type name `Relates`, matched case-insensitively by `_is_relates`). A future rename or localisation would still miss silently (section 4.3) |
| Initiative created in a quarter owned by the Legacy configuration | Code only, untested |
| Last N with a Legacy selector, lineage annotation | Untested |
| Latency of the extra reads (Task 6) | Not run; the temporary switch is still in the code |

Conclusion: the Legacy → DELIVERY Lead Times path exists and is unit-correct, and the real link type and link payload match what the matcher reads. Still unproven: the cohort route's lineage row on real data, and the fixtures do not use the real stub shape. A future link type rename would be silent. The observed pair also shows a case the fixtures lack: an Initiative with no child Epics yet whose related Legacy Epic is To Do (an open lineage with no DELIVERY work).

### F-D. Mixed-era ranges: what is already right and what is not

Already right: the UI requests one Sprint per call, so every response is single-era; the server admits each Sprint id through its own configuration and fetches under that configuration's field mapping; the Sprint catalog route returns both configurations' Sprints with original physical ids; the client merges chunks by issue key; lineage collapsing (`collapseRangeLineages`, `withLineageCountingFields`) already counts a related pair once in the range-once views (Effort Split, Project Track) and once per Sprint in the per-Sprint views.

Not right, each read in source (file references are anchors; re-read before editing):

| # | Where | Mixed-range effect |
|---|---|---|
| D1 | `excludedCapacityStats.js` `buildEffortTypeSplitRows` (`delivery = tasks.some(projectStamp)`) and `StatsPanel.jsx` `combinedScope` (viewed quarter's model) | The "No Allocation" segment and legend depend on the **viewed** quarter. Viewing a Legacy quarter with DELIVERY Sprints in range puts DELIVERY No Allocation SP in the total but hides its segment and legend, so percentages do not sum to 100. The era discriminator is the presence of `projectClassification`; rows carry no era marker. |
| D2 | `excludedEpicSet` / `adHocEpicSet` (one Department key list) matched on `epicKey` | Legacy `epicKey` is the Epic, DELIVERY `epicKey` is the Initiative. A Department that lists only Legacy Epic keys shows 0 excluded SP in every DELIVERY Sprint with no hint. This is a probable reason Excluded Capacity looks empty from 2027Q1. Decision Q3: Excluded stays a key list, so DELIVERY needs Initiative keys; section 3 makes the zero visible. |
| D3 | Mono vs Cross buckets | Legacy bucket = Epic × Sprint (children Stories); DELIVERY bucket = Initiative × Sprint (children Epics). The Cross-Share percentage crosses the boundary at different granularity with no label. Rows with no parent are dropped silently; the plan states them in the Mono vs Cross note with a count and "Set their parent in Jira." |
| D4 | `describeStatsScope`, `statWords`, `scopeLine` | One configuration's words label the whole range. `scopeLine` reads "Quarter 2026Q4 · Legacy · Epics grouped by Epic" (it prints the parent plural grouped by the parent; the intended text is the children grouped by the parent). Mono vs Cross has no scope line. |
| D5 | Project Track phase durations (`useStatsData.js`, `statsApi.js`) | One request with all in-scope parent keys, stamped with the viewed configuration; the server reads every key with that configuration's Project Track field. Keys of the other era are read with the wrong mapping or give `configuration_incomplete`. Untested. |
| D6 | `statsWorkCatalogKey` in the chunk cache keys | Built from the viewed configuration only; a revision change in the other era does not invalidate its cached chunks. |
| D7 | Client chunk merge | `meta.lineage` is dropped, so capacity views never show ambiguous, held-back or incomplete counts. |
| D8 | Tests | No test feeds the Effort Split, Project Track or Mono vs Cross builders a mixed set (unstamped Legacy rows plus stamped DELIVERY rows, no links), and no panel test renders labels for a range that crosses the boundary. |

Unverified, to settle in the plan's first task: whether Legacy and DELIVERY use the same Team custom field in production (Team rows would otherwise not merge across eras); whether DELIVERY Initiative statuses match the literal closed-status list in Project Track; whether the Sprint name matcher (`taskMatchesSprint`, id, equality or substring) can mis-assign between similarly named Sprints.

## Design

### 1. Fix the source requests (items 1 and 2)

Each Sprint request carries the configuration stamp (`configurationId`, revision, digest) but the **Sprint's own quarter**, never the viewed one. Preferred over the alternatives:

- **Chosen: client sets `quarter` to the Sprint's own quarter.** `fetchExcludedCapacityStatsSource` takes a per-Sprint selector (or the caller passes the Sprint's quarter) instead of the blanket `stampBody`, at both call sites in `useStatsData.js` (the automatic per-Sprint load and the second per-Sprint call in the same effect; re-locate both by symbol before editing). The value sent is the **exact catalog Sprint name**, and a Sprint whose name is not a canonical quarter is sent unstamped (it is never in a configuration's in-range catalog, and the server rejects a non-canonical `quarter` as `invalid_quarter`): the server compares `item.get('name') != quarter` literally (`admit_sprint_source`) and the catalog admits only canonical quarter names (`in_range_sprints`), while the client's `sprintInContext` also accepts names such as "2026Q4 S1" through `quarterFromSprintName`. The server contract stays strict and the request states the truth. Stale-context protection is client-side and unchanged: `runInWorkContext` (`requestContext.js`) aborts and discards a response when the viewed context changes mid-flight; this route does not check the revision or digest itself (`admit_sprint_id_groups` uses only the catalog selectors), so the fix neither adds nor removes server-side protection.
- Rejected: dropping `quarter` from these bodies. It works today but removes the cross-check that the id belongs to the quarter the browser thinks it does.
- Rejected: making the server ignore a mismatched `quarter` for `sprintIds`. It would turn the pinned strict contract into a silent widening and hides future client mistakes.

Add the regression that was missing: a client test that every Sprint of a same-era multi-quarter range sends its own exact catalog name as `quarter` (both eras, with a non-canonical name sent unstamped), that a mixed-era range stays unstamped, and that a viewed-quarter change mid-flight still aborts (a case through `fetchExcludedCapacityStatsSource` in `tests/test_work_structure_write_builders.js`); a backend test that an own-quarter stamped body is admitted for each era while a mismatched quarter still fails; a Chromium spec with a three-quarter same-era range that asserts no unavailable note and non-empty bars. No server code changes in this step, and the unpromoted request bodies pinned in `tests/test_frontend_api_source_guards.js` stay unchanged. The postmortem is [MRT034](../postmortem/MRT034-stats-range-stamped-with-viewed-quarter.md) (Q5); its status moves to Resolved with the fix.

### 2. Unavailable is never zero, in every range view

- Mono vs Cross gets the same unavailable-periods note, the scope line and the failure sentences as Excluded Capacity and Project Track, from one shared component instead of three copies. It reuses the existing `stats-note` class for the note and the sentences (the monospace `cohort-warnings` block no longer carries source failures), folding the per-view `excluded-capacity-unavailable` / `project-track-unavailable` hooks into one) and the existing, currently unused `classifyPeriods` (`statsScope.js`) for the loaded/failed split; any new class is registered in `docs/design-system.md`.
- A failed Sprint is **a gap, never zero**, in every view (per-Sprint series keep its position with a null value; totals and shares leave it out) built from the merged source, not only Mono vs Cross. Today every builder takes the full Sprint range including failed Sprints: `buildExcludedCapacityLineSeries`, `buildExcludedCapacityTimeSeries`, `buildProjectTrackSprintSeries`, `buildProjectTrackBreakdownRows`, `buildProjectTrackColumnSplit`, `buildEpicTeamModeSprintRows` (which creates a row per selected Sprint) and the Mono vs Cross footprint and per-Team series. Each filters on `meta.unavailableSprintIds`. The shared `ExcludedCapacityLineChart` (used by the Excluded trend and the Mono vs Cross line) gains nullable points: a null value breaks the path and has no circle or hover target (today `valueFor` returns `percent || 0`, so Excluded Capacity also plots failed Sprints as 0). The summary cards already leave failed Sprints out (failure chunks carry no issues); only the Range card changes, to "2 of 3 loaded".
- Recovery must actually work. A partial range result is no longer stored under the range key, so the next non-forced load of the same range fetches only the missing Sprints; the header button "Refresh tasks and sprints from Jira" keeps refetching every Sprint, as today (no new control). The failure chunk keeps a structured reason (`meta.unavailableReasons`: Sprint id → server code, `timeout` or `unknown`) instead of folding the code into the message string, and the panel maps codes to sentences rendered as `stats-note` lines (not the monospace warnings block). Sentences depend on the reader: an administrator sees the exact control path (Settings → Admin → Project config → configuration → Scope → "Refresh Sprint values"; Settings → Admin → Project config to complete setup); anyone else sees "ask an administrator (names) to …". The header refresh is the first action in both. The code stays in the hover title for diagnostics. Implementation plan: [EXEC-statistics-source-fixes-and-era-compatibility.md](EXEC-statistics-source-fixes-and-era-compatibility.md), which records these as deviations from the first revision.
- If every Sprint fails, the existing error state applies (unchanged).

### 3. Legacy ↔ DELIVERY compatibility for a range that crosses the boundary (item 3.1)

Principle, taken from the existing statistics design and `statsScope.js`: **no view claims that Story Points of different configurations are equivalent.** A Legacy leaf is a Story, a DELIVERY leaf is an Epic; each is summed as recorded, and the view says so. Three rules make a mixed range work:

1. **Every source row names its era.** Chosen: the **client tags rows at merge time**. Each chunk is one Sprint and therefore one configuration, and the client already knows which configuration it resolved for that Sprint, so the merge writes `fields.workConfigurationId` and `fields.workModel` (`legacy` | `rnd_2027`) on every row of that chunk. No `jira_server.py` payload change, and the server's 5-minute source cache cannot serve rows of an old shape after a deploy. Rejected: a server-side row stamp (one more field per row, a response-shape change, and a stale-cache window). The client stops inferring the era from `projectClassification` or from the viewed quarter. This removes D1 and makes D3, D5 and D6 implementable.
2. **Each view states its unit per era and marks the boundary.**
   - Effort Split and Excluded Capacity trend: the No Allocation segment appears whenever any in-range row is DELIVERY; a one-line note under the range names the boundary ("2026Q4 and earlier: Legacy, Stories · 2027Q1 and later: DELIVERY, Epics. Points are summed as recorded.") and the per-Sprint charts draw a boundary divider.
   - Mono vs Cross: the semantics stay "a parent has leaves from more than one Team in the same Sprint", with the parent being the Epic in Legacy Sprints and the Initiative in DELIVERY Sprints. Footprint rows carry the era tag; the per-Team line draws the boundary. No attempt to make the two percentages numerically identical in meaning.
   - Project Track: unchanged unit rules per era, with the phase-duration request split per era (keys partitioned by the row's `configurationId`, one request per era under that era's stamp).
3. **Lineage keeps pairs from double counting at the boundary.** The collapsing rules already shipped stay as they are. Capacity views do not display `meta.lineage` today, so the chunk merge does not recompute it in this change (if a later view shows it, it must be recomputed from the merged rows' `fields.lineage`, never summed, because `valid` counts distinct heads; recorded in `docs/TODO.md`). The cache key includes the stamp of every configuration touched by the range.
4. **Inputs.** The per-era phase request, the per-era cache key and the row tag need every configuration's summary (id, revision, digest, quarter range), not only the viewed `workContext` that `useStatsDerivedB` receives today. The dashboard already holds them (`workBootstrap.summaries`); they are passed into the stats hooks as one read-only list, and each era's request context uses an in-range quarter of that era (the Sprint's own name for per-Sprint calls, the latest in-range Sprint of that era for the key-based phase request).

Labels become range-aware: "2026Q4 · Legacy → 2027Q2 · DELIVERY" instead of the viewed quarter alone, and control labels that name the parent ("Excluded Epics") use the viewed era's word only when the range is single-era, otherwise "Excluded Epics / Initiatives". The malformed scope sentence is fixed everywhere it renders.

Excluded Capacity and Ad Hoc keys (Q3: a key list, Epic keys in Legacy and Initiative keys in DELIVERY, held today in the same Department list): the range view reports, per era in range, how many listed keys apply ("DELIVERY: 0 of 5 listed keys apply, so no excluded work is counted for 2027Q1+. Edit the list in Department settings."). That turns the silent zero of D2 into a visible, actionable statement without changing any calculation. "Applies" means the listed key's issue type is that configuration's parent type (Epic in Legacy, Initiative in DELIVERY), resolved through the existing capacity-issue lookup that the Excluded picker uses; it never means "has rows in range", which would flag an Initiative with no work yet as misconfigured. The plan's first task confirms the lookup and its fan-out bound. The statement stays valid when the list moves to one list per configuration (planned in [SUPPORT-department-settings-and-capacity-rules-design.md](SUPPORT-department-settings-and-capacity-rules-design.md)); only the "Edit the list in …" target changes.

### 4. Lead Times Legacy → DELIVERY, explicit verification (item 3.2)

The behaviour is implemented (F-C). What is missing is proof on real data and one silent failure mode:

1. **Live route probe (operator-run, numbers only, no saved screenshots).** The link type and payload were confirmed on 2026-12-16 (F-C) at the parent level only. Two things remain. First, the planning level, which the capacity views' lineage uses (section 3 rule 3): read one Legacy Story ↔ DELIVERY Epic Relates link and record that the stub carries `issuetype.hierarchyLevel` 0 and `issuetype.subtask` false, because an unrestricted Legacy planning match requires both (`stats_lineage.py`). Second, the route: for one known pair that has DELIVERY work, check in the browser network response of the cohort route that the pair appears as one lineage row, `meta.lineage` reports it, the row's start is the earliest start of the pair and its end the Initiative's terminal date (or today while open). Record only counts. This is the remainder of the skipped Task 0 of the lineage plan; the new plan adopts it as a gate for its Lead Times task.
2. **Real-shape fixtures.** Replace or extend the hand-made `issuelinks` fixtures with the shape observed in F-C (link type `id`, `name`, `inward`, `outward`; stub `id`, `key`, `fields.summary`, `fields.status.statusCategory`, `fields.priority`, `fields.issuetype.id/name/hierarchyLevel`), plus `issuetype.subtask` at planning level, with the link on the Initiative as `outwardIssue` (observed) and the reverse on the Epic as `inwardIssue` (inferred from Jira's link model, not observed), and terminal states expressed through `status.name`, which is what the matcher reads (not `statusCategory`), so the matcher is exercised against what Jira returns; add the untested cases: Initiative created in a Legacy-owned quarter, Last N with a Legacy selector, a counterpart returned without its back-link, an Initiative with no child Epics whose Legacy Epic is open, the unset-default `STATS_LINEAGE_LINKS`.
3. **No silent miss.** Only links that would otherwise qualify count: ends on opposite sides of the boundary and issue types of the right level, the same test the overlap check applies (`stats_lineage.py`); Blocks, Clones and any link between items of one era never count. When such a link exists but its type is not `Relates`, the cohort response reports `meta.lineage.otherTypeLinked` (number of such pairs) and `meta.lineage.linkTypesSeen` (type names only), and the Lead Times note says "N Legacy–DELIVERY pairs are linked with a type other than Relates, so they are not combined. Link them with Relates in Jira." (today the matcher drops non-`Relates` links before the side test, so this needs a second scan) The type is `Relates` today (Q4), so this only guards a future rename or localisation; a configurable type is not built.
4. The temporary `STATS_LINEAGE_LINKS` switch and the Task 6 latency run stay owned by the lineage plan; this design does not remove them.

## Delivery

One PR (Q2), built in this commit order so each step is reviewable and testable on its own:

1. **Source fix and unavailable-never-zero:** design sections 1 and 2, with their regression tests. Touches `frontend/src/api/engApi.js`, `frontend/src/stats/useStatsData.js`, `frontend/src/stats/StatsPanel.jsx` and tests; no backend contract change.
2. **Mixed-era compatibility:** section 3 (client row era tag, era-aware builders, labels, boundary note, per-era phase request, cache key, configuration summaries passed in). Touches the stats builders, panels and hooks and `dashboard.jsx` (passing the summaries); no server change.
3. **Lead Times proof:** section 4 (real-shape fixtures, silent-miss note, the live route probe as a gate before the PR is published).

Full verification runs once for the PR (`make verify`); focused checks run after each step. Scenario-specific suites are excluded where Scenario behaviour and shared contracts it consumes are unaffected (project rule), with the exclusion recorded.

## Analytics, design system and documentation impact

- **Analytics.** New user-visible states: the Mono vs Cross unavailable note, "N of M loaded", the boundary note and divider, the key-applicability statement and the Lead Times link-type note. All are passive readouts with no new control, so the proposal is no new event: each gets a `docs/README_ANALYTICS.md` no-event allowlist row with its reason (trigger none, `event_type=none`, `event_name=none`, `feature_name=statistics`; the Lead Times sentence extends the existing Statistics lineage row). The existing partial-load result (`trackApiResult` with status 200 and `partial`) stays as is; the plan confirms it still fires once per range after partial results stop being range-cached. No GA4 runbook change.
- **Design system.** Reuse `stats-note` for the shared note and failure sentences; the boundary divider reuses the chart's existing axis/gridline styling (the plan names the class after reading the chart CSS). Any new class hook is registered in `docs/design-system.md` with its ratchet allowance; settled element-level Chromium assertions cover the note and divider.
- **Documentation to update with the code.** `docs/features/statistics.md` (it says reads resolve "from the viewed quarter"; add the per-Sprint quarter, unavailable-never-zero in every range view, mixed-era labels and the Lead Times link note), the `docs/ontology.md` Statistics source entry (touched section's `Verified on` only), `docs/README_ANALYTICS.md`, `docs/design-system.md`, MRT034's status, and the lineage plan's Task 0 record.

## Verification

Commands are the repository's own: `.venv/bin/python tests/run_isolated_runtime_tests.py <module>` for backend modules (for example `tests.test_work_structure_stats`, `tests.test_work_structure_catalogs`), `node --test <file>` for frontend unit tests (for example `tests/test_work_structure_write_builders.js`, `tests/test_excluded_capacity_stats.js`), `npm run build` then `npm run test:frontend:ui -- <spec>` for Chromium (extending the stats stub `tests/ui/stats_panel_stub.js` and the existing stats specs), and one `make verify` with Node 20 first on `PATH` before publication.

- Step 1: new node test (per-Sprint own-quarter body, both eras); backend test (own-quarter body admitted per Sprint, mismatched quarter still 409); Chromium spec with a three-quarter same-era range for Excluded Capacity, Mono vs Cross and Project Track asserting no unavailable note, per-Sprint bars present, and a forced one-Sprint failure that shows the unavailable note and a gap, never a zero, in the Excluded trend, Project Track and Mono vs Cross; a test that a partial result is never range-cached (re-entering the range fetches only the missing Sprint; the header refresh refetches all); a DELIVERY-viewed range that contains Legacy Sprints. Replay the user's case (viewed 2026Q4 Legacy, range 2026Q2–2026Q4) in the already-open local dashboard before reporting done.
- Step 2: builder tests with a mixed set without links (stamped DELIVERY rows plus Legacy rows) for Effort Split, Mono vs Cross and Project Track; panel test for the boundary note and labels in a Legacy-viewed range that contains DELIVERY Sprints and the reverse; element-level geometry assertions for the new note and divider (settled, in Chromium).
- Step 3: backend tests on real-shape fixtures; the operator's route probe result recorded in the plan.

## Decisions

Recorded 2026-12-16 unless marked open.

- **Q1 (summing across the boundary): sum.** Story Points are summed as recorded across the boundary, which is labelled; nothing is converted, and charts are not split into era panels.
- **Q2 (delivery): one PR** for all three steps (see "Delivery").
- **Q3 (what counts as Excluded in DELIVERY): listed Initiative keys** (operator, 2026-12-16, after first answering "by Allocation" and then reading the tradeoff). This keeps the 2026-12-03 decision ([SUPPORT-department-settings-and-capacity-rules-design.md](SUPPORT-department-settings-and-capacity-rules-design.md); `docs/ontology.md`, Excluded capacity): the Excluded list names specific Initiatives in DELIVERY and Epics in Legacy, and never matches by Allocation value. Statistics, Planning capacity, Board and Scenario keep reading one rule, and no Allocation-based Excluded rule is built. Why it was asked: finding D2. Excluded capacity is the quarter's mandatory work (performance reviews, interrupts, operational and dev-lead-management work) taken out of a Team's capacity before the rest is split between Product and Tech; Statistics shows how many Story Points went to it per Sprint and Team. A list holding only Legacy Epic keys yields 0 excluded points in every DELIVERY Sprint with no message, a likely reason Excluded Capacity looks empty from 2027Q1. This design fixes that with the key-applicability statement (section 3), which tells the user to list the Initiative keys.
- **Q4 (link type): `Relates`.** Confirmed from the operator's screenshot ("relates to") and a read-only issue read of the same pair (type name `Relates`, F-C). No configurable type; the silent-miss note stays as a guard.
- **Q5 (postmortem): yes.** [MRT034](../postmortem/MRT034-stats-range-stamped-with-viewed-quarter.md), on this branch.

## Out of scope

Time-in-phase ignoring lineage, Last N window semantics, the Lead Times section titles that still say "Epics" in a Legacy quarter, and the Jira-link row cap above 250 lineage rows are recorded as open in the lineage plan and `docs/TODO.md`; this design does not change them.
