# Statistics Source Fixes and Legacy ↔ DELIVERY Range Compatibility Design

> **Status:** Draft design for operator review (2026-12-16), written against `origin/main` `e729ee76` on `feature/statistics-fixes-and-delivery-compat`. No code changed. After the decisions in "Decisions for the operator" are made, a separate `EXEC-*` plan provides the task-level steps. Related: [EXEC-stats-lineage-migration.md](EXEC-stats-lineage-migration.md) (lineage, in execution), [SUPPORT-statistics-consistency-bugfix-design.md](SUPPORT-statistics-consistency-bugfix-design.md), [docs/features/statistics.md](../features/statistics.md).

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
| The real Jira `issuelinks` shape (stub `id`, `issuetype.id`, link type name) matches the fixtures | **Not verified.** Plan Task 0 (live probe) was skipped; no fixture is a captured Jira payload |
| The link type is named `Relates` on this Jira site | Code only. A renamed or localised type finds no lineage and says nothing |
| Initiative created in a quarter owned by the Legacy configuration | Code only, untested |
| Last N with a Legacy selector, lineage annotation | Untested |
| Latency of the extra reads (Task 6) | Not run; the temporary switch is still in the code |

Conclusion: the Legacy → DELIVERY Lead Times path exists and is unit-correct. It is not proven against a real Jira response, and one failure mode (a link type that is not literally named `Relates`) is silent.

### F-D. Mixed-era ranges: what is already right and what is not

Already right: the UI requests one Sprint per call, so every response is single-era; the server admits each Sprint id through its own configuration and fetches under that configuration's field mapping; the Sprint catalog route returns both configurations' Sprints with original physical ids; the client merges chunks by issue key; lineage collapsing (`collapseRangeLineages`, `withLineageCountingFields`) already counts a related pair once in the range-once views (Effort Split, Project Track) and once per Sprint in the per-Sprint views.

Not right, each read in source (file references are anchors; re-read before editing):

| # | Where | Mixed-range effect |
|---|---|---|
| D1 | `excludedCapacityStats.js` `buildEffortTypeSplitRows` (`delivery = tasks.some(projectStamp)`) and `StatsPanel.jsx` `combinedScope` (viewed quarter's model) | The "No Allocation" segment and legend depend on the **viewed** quarter. Viewing a Legacy quarter with DELIVERY Sprints in range puts DELIVERY No Allocation SP in the total but hides its segment and legend, so percentages do not sum to 100. The era discriminator is the presence of `projectClassification`; rows carry no era marker. |
| D2 | `excludedEpicSet` / `adHocEpicSet` (one Department key list) matched on `epicKey` | Legacy `epicKey` is the Epic, DELIVERY `epicKey` is the Initiative. A Department that lists only Legacy Epic keys shows 0 excluded SP in every DELIVERY Sprint with no hint. This is a probable reason Excluded Capacity looks empty from 2027Q1. Whether Excluded Capacity in DELIVERY is meant to be key-based at all, or Allocation-based, is Decision Q3. |
| D3 | Mono vs Cross buckets | Legacy bucket = Epic × Sprint (children Stories); DELIVERY bucket = Initiative × Sprint (children Epics). The Cross-Share percentage crosses the boundary at different granularity with no label. Rows with no parent are dropped silently. |
| D4 | `describeStatsScope`, `statWords`, `scopeLine` | One configuration's words label the whole range. `scopeLine` reads "Quarter 2026Q4 · Legacy · Epics grouped by Epic" (it prints the parent plural grouped by the parent; the intended text is the children grouped by the parent). Mono vs Cross has no scope line. |
| D5 | Project Track phase durations (`useStatsData.js`, `statsApi.js`) | One request with all in-scope parent keys, stamped with the viewed configuration; the server reads every key with that configuration's Project Track field. Keys of the other era are read with the wrong mapping or give `configuration_incomplete`. Untested. |
| D6 | `statsWorkCatalogKey` in the chunk cache keys | Built from the viewed configuration only; a revision change in the other era does not invalidate its cached chunks. |
| D7 | Client chunk merge | `meta.lineage` is dropped, so capacity views never show ambiguous, held-back or incomplete counts. |
| D8 | Tests | No test feeds the Effort Split, Project Track or Mono vs Cross builders a mixed set (unstamped Legacy rows plus stamped DELIVERY rows, no links), and no panel test renders labels for a range that crosses the boundary. |

Unverified, to settle in the plan's first task: whether Legacy and DELIVERY use the same Team custom field in production (Team rows would otherwise not merge across eras); whether DELIVERY Initiative statuses match the literal closed-status list in Project Track; whether the Sprint name matcher (`taskMatchesSprint`, id, equality or substring) can mis-assign between similarly named Sprints.

## Design

### 1. Fix the source requests (items 1 and 2)

Each Sprint request carries the configuration stamp (`configurationId`, revision, digest) but the **Sprint's own quarter**, never the viewed one. Preferred over the alternatives:

- **Chosen: client sets `quarter` to the Sprint's own quarter.** `fetchExcludedCapacityStatsSource` takes a per-Sprint selector (or the caller passes the Sprint's quarter) instead of the blanket `stampBody`. The stale-revision protection stays, the server contract stays strict, and the request states the truth.
- Rejected: dropping `quarter` from these bodies. It works today but removes the cross-check that the id belongs to the quarter the browser thinks it does.
- Rejected: making the server ignore a mismatched `quarter` for `sprintIds`. It would turn the pinned strict contract into a silent widening and hides future client mistakes.

Add the regression that was missing: a client test that every Sprint of a same-era multi-quarter range sends its own quarter; a backend test that an own-quarter stamped body is admitted for each era; a Chromium spec with a three-quarter same-era range that asserts no unavailable note and non-empty bars. Add a postmortem (`docs/postmortem/`) for this regression; the project rules require one for a significant miss.

### 2. Unavailable is never zero, in every range view

- Mono vs Cross gets the same unavailable-periods note, the scope line and the warnings block as Excluded Capacity and Project Track, from one shared component instead of three copies.
- A failed Sprint is **omitted** from the footprint rows and the per-Team line (a gap, not a 0 point), excluded from the summary cards' denominators, and the Range count says "2 of 3 loaded".
- Raw server codes become sentences with the next action: `sprint_catalog_mismatch` → "Sprint not found in this configuration's catalog. Refresh Sprints, then reload." (the action is the existing header Sprint refresh), `configuration_incomplete` → "Setup is incomplete for this period. Complete it in Settings → Projects." The code stays in the hover title for diagnostics.
- If every Sprint fails, the existing error state applies (unchanged).

### 3. Legacy ↔ DELIVERY compatibility for a range that crosses the boundary (item 3.1)

Principle, taken from the existing statistics design and `statsScope.js`: **no view claims that Story Points of different configurations are equivalent.** A Legacy leaf is a Story, a DELIVERY leaf is an Epic; each is summed as recorded, and the view says so. Three rules make a mixed range work:

1. **Every source row names its era.** The server stamps each row with `configurationId` (and the model) next to the canonical fields it already emits. The client stops inferring the era from `projectClassification` or from the viewed quarter. This removes D1 and makes D3, D5 and D6 implementable.
2. **Each view states its unit per era and marks the boundary.**
   - Effort Split and Excluded Capacity trend: the No Allocation segment appears whenever any in-range row is DELIVERY; a one-line note under the range names the boundary ("2026Q4 and earlier: Legacy, Stories · 2027Q1 and later: DELIVERY, Epics. Points are summed as recorded.") and the per-Sprint charts draw a boundary divider.
   - Mono vs Cross: the semantics stay "a parent has leaves from more than one Team in the same Sprint", with the parent being the Epic in Legacy Sprints and the Initiative in DELIVERY Sprints. Footprint rows carry the era tag; the per-Team line draws the boundary. No attempt to make the two percentages numerically identical in meaning.
   - Project Track: unchanged unit rules per era, with the phase-duration request split per era (keys partitioned by the row's `configurationId`, one request per era under that era's stamp).
3. **Lineage keeps pairs from double counting at the boundary.** The collapsing rules already shipped stay as they are. The chunk merge keeps and sums `meta.lineage` so capacity views can show the same held-back and incomplete counts Lead Times shows; the cache key includes the stamp of every configuration touched by the range.

Labels become range-aware: "2026Q4 · Legacy → 2027Q2 · DELIVERY" instead of the viewed quarter alone, and control labels that name the parent ("Excluded Epics") use the viewed era's word only when the range is single-era, otherwise "Excluded Epics / Initiatives". The malformed scope sentence is fixed everywhere it renders.

Excluded Capacity and Ad Hoc keys: the Department list keeps keys of both eras (already the model). The range view reports, per era in range, how many listed keys apply ("DELIVERY: 0 of 5 listed keys apply, so no excluded work is counted for 2027Q1+. Edit the list in Department settings."). That turns the silent zero of D2 into a visible, actionable statement without changing any calculation.

### 4. Lead Times Legacy → DELIVERY, explicit verification (item 3.2)

The behaviour is implemented (F-C). What is missing is proof on real data and one silent failure mode:

1. **Live shape probe (operator-run, numbers only, no saved screenshots).** For one known pair, check in the browser network response of the cohort route: the pair appears as one lineage row, `meta.lineage` reports it, the row's start is the Legacy Epic's creation date and its end the Initiative's resolution. Record only counts and the link type name. This is the skipped Task 0 of the lineage plan; the new plan adopts it as a gate for its Lead Times task.
2. **Real-shape fixtures.** Replace or extend the hand-made `issuelinks` fixtures with the full documented Jira shape (link type `id`, `name`, `inward`, `outward`; stub `self`, `status.statusCategory`, `issuetype.id`, `hierarchyLevel`) so the matcher is exercised against what Jira returns; add the untested cases: Initiative created in a Legacy-owned quarter, Last N with a Legacy selector, a counterpart returned without its back-link, the unset-default `STATS_LINEAGE_LINKS`.
3. **No silent miss.** When requested links exist but none matches the configured link type, the cohort response reports `meta.lineage.linkTypesSeen` (type names only) and the Lead Times note says "N related items use a link type other than Relates: not combined." That makes a renamed or localised type visible instead of invisible. Making the type configurable is deferred unless the probe shows the type is not `Relates` (Decision Q4).
4. The temporary `STATS_LINEAGE_LINKS` switch and the Task 6 latency run stay owned by the lineage plan; this design does not remove them.

## Phasing

1. **Phase 1, shippable alone:** design sections 1 and 2 (the two reported breakages, plus the regression tests and the postmortem). Touches `frontend/src/api/engApi.js`, `frontend/src/stats/useStatsData.js`, `frontend/src/stats/StatsPanel.jsx` and tests; no backend contract change.
2. **Phase 2:** section 3 (row era stamp, era-aware builders, labels, boundary note, merged lineage meta, per-era phase request, cache key). Touches `jira_server.py` row payload (one new field), the stats builders and panels.
3. **Phase 3:** section 4 (fixtures, silent-miss note, live probe gate).

Each phase is verified at its own gate; Scenario-specific suites are excluded where Scenario behaviour and shared contracts it consumes are unaffected (project rule), with the exclusion recorded.

## Verification

- Phase 1: new node test (per-Sprint own-quarter body, both eras); backend test (own-quarter body admitted per Sprint, mismatched quarter still 409); Chromium spec with a three-quarter same-era range for Excluded Capacity, Mono vs Cross and Project Track asserting no unavailable note, per-Sprint bars present, and a forced one-Sprint failure that shows the unavailable note and a gap in Mono vs Cross, never a zero. Replay the user's case (viewed 2026Q4 Legacy, range 2026Q2–2026Q4) in the already-open local dashboard before reporting done.
- Phase 2: builder tests with a mixed set without links (stamped DELIVERY rows plus Legacy rows) for Effort Split, Mono vs Cross and Project Track; panel test for the boundary note and labels in a Legacy-viewed range that contains DELIVERY Sprints and the reverse; element-level geometry assertions for the new note and divider (settled, in Chromium).
- Phase 3: backend tests on real-shape fixtures; the operator's probe result recorded in the plan.

## Decisions for the operator

- **Q1 (summing across the boundary).** Recommended: sum Story Points as recorded, label the boundary, never convert. Alternative: split every Sprint-range chart into two era panels. The split is cleaner semantically but breaks the continuous trend lines that make Statistics useful across a migration.
- **Q2 (Phase order).** Recommended: ship Phase 1 first as its own PR, because it fixes the two reported breakages with no contract change. Alternative: one PR for Phases 1–2.
- **Q3 (Excluded Capacity in DELIVERY).** Is excluded capacity in DELIVERY defined by listed Initiative keys, or by Allocation? The code today matches the Department's key list against the Initiative key and classifies Product/Tech/No Allocation by Allocation; the two never mix. The key-applicability statement in section 3 is written for the key-based reading.
- **Q4 (link type).** Confirm the Jira link type between a Legacy Epic and a DELIVERY Initiative is named `Relates` on this site. If it is not, the Lead Times design changes (configurable type) before anything else in section 4.
- **Q5 (postmortem).** Confirm a postmortem for the stamped-quarter regression is wanted on this branch (project rule: yes for significant misses).

## Out of scope

Time-in-phase ignoring lineage, Last N window semantics, the Lead Times section titles that still say "Epics" in a Legacy quarter, and the Jira-link row cap above 250 lineage rows are recorded as open in the lineage plan and `docs/TODO.md`; this design does not change them.
