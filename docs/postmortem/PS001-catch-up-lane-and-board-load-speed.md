# PS001: Catch Up Lane, Board Load and Planning Edit Speed

Status: Reviewed
Type: success analysis (what went well, kept so it is repeated)
Created: 2026-12-04
Next review: 2026-12-11 (re-read the local `load_performance` table with a week more data and append the numbers under Measured)
Scope: [PR #363](https://github.com/Juce-me/jira-execution-planner/pull/363) (merged 2026-12-03, 9 commits, 24 files) and `4a9500a9` (Planning edits shown before Jira answers). Lineage: [PR #308](https://github.com/Juce-me/jira-execution-planner/pull/308) (cold load) and [`DONE-catch-up-weekly-load-performance.md`](../plans/DONE-catch-up-weekly-load-performance.md).

## Outcome

The operator reported the result as fast. For the Catch Up lanes the measurements agree, locally and in production (product lane about 36% lower, tech lane about 31-46% lower). For the Board they do not: the local database showed about 17% lower, and production shows no gain for the same-size Component load and a rise for Allocation that follows its data growth (see Measured). The limits are listed under Measured. #308 is the earlier measured reference: first lane rendered 3.02 s to 1.59 s, total 11.03 s to 3.80 s, cold entry transfer 1,479,935 B to 415,583 B (numbers from its PR body, Performance panel and synthetic browser harness).

## Measured (local database, numbers only)

Read-only aggregates from the local app's `load_performance` rows. "Before" is every successful row recorded up to 2026-12-02 (before `d78e8729`); "after" is 2026-12-03 08:19 onward (`d78e8729` and later revisions; Board batch overlap `ba509620` is in four of the five after-Board loads). Only cache-miss lanes and the same Board scope with the same issue count are compared.

| Reading | Before | After |
|---|---|---|
| Catch Up product lane, cache miss, 86-92 issues: median (range), n | 1,828 ms (1,581-3,820), n=20 | 1,265 ms (968-1,547), n=5 |
| Catch Up tech lane, cache miss, 122-133 issues: median (range), n | 2,572 ms (2,081-3,517), n=20 | 1,681 ms (1,285-2,149), n=5 |
| Board Component scope, 359-387 issues, same 14 requests and 11 pages: total median (range), n | 5,353 ms (4,414-7,707), n=7 | 4,434 ms (3,858-5,084), n=5 |
| Same Board loads: first content median | 4,497 ms | 3,880 ms |

That is about 31% (product lane), 35% (tech lane) and 17% (Board total) lower medians. Not measured here: the alerts and ready-to-close lanes (no stage rows in the table), the quick DELIVERY `all` lane (n=3 cache-miss loads at 75 issues, median 866 ms, no "before" because those samples were rejected until `45f6f265`), and the Planning edit change (it removes a wait; it records no load sample).

### Production readings (operator-run query, numbers only, second read 2026-12-10)

Cache-miss loads matched by issue-count band, cells with fewer than five loads hidden; the cutover and window used in the query were set by the operator and are not recorded here. The "before" cells are identical to the first read (2026-12-04), which is how this paste was identified as the same production query.

| Reading | Before: n, p50 / p90 | After: n, p50 / p90 | p50 change |
|---|---|---|---|
| Catch Up product lane, 51-100 issues | 19, 3,266 / 4,151 ms | 13, 2,078 / 2,357 ms | about 36% lower |
| Catch Up tech lane, 101-200 issues | 19, 5,100 / 5,453 ms | 12, 2,758 / 3,825 ms | about 46% lower |
| DELIVERY `all` lane, 51-100 issues | none (samples were rejected before `45f6f265`) | 8, 1,904 / 1,961 ms | no baseline |
| Board Allocation, 1-100 issues, total | 25, 3,290 / 3,678 ms | 7, 4,058 / 4,364 ms | about 23% higher |
| Board Allocation, first content | 3,232 ms | 4,014 ms | about 24% higher |
| Board Component, 251-400 issues, total | 10, 5,650 / 6,513 ms | 5, 5,981 / 6,035 ms | about 6% higher |
| Board Component, first content | 5,409 ms | 5,468 ms | about 1% higher |

The first read (2026-12-04) had six and seven after loads and showed product 2,077 ms and tech 2,490 ms. With about twice the loads the product lane holds (2,078 ms) and the tech lane gain shrinks from about 51% to about 46%, with its p90 rising from 2,992 ms to 3,825 ms. Treat the lane gain as real and the tech figure as still settling.

**Board drill-down (production, 2026-12-10, cache-miss loads, 2026-11-24 onward):**

| Scope | Work per load | Before: p50 range per day-cell | After: p50 range per day-cell |
|---|---|---|---|
| Component | 377-385 issues, 14 requests, 11 pages, peak 4 child searches (identical before and after) | 5,460-6,545 ms (12 loads) | 5,950-5,981 ms (5 loads) |
| Allocation | grew from 23-35 issues (6-7 requests, 3-4 pages) to 41-78 issues (7-10 requests, 4-7 pages) | 2,493-3,609 ms (23 loads) | 3,395-4,365 ms (7 loads) |

- **Component: no gain, same work.** The load is the same size before and after, so this is a like-for-like comparison, and the after medians (about 5,950 ms) sit inside the before range, near its upper half. The Board column batch overlap did not make the large Component load faster. The scheduler's peak was already 4 child searches before the change, the four-search ceiling, so overlapping batches inside a column had no unused search capacity to use. That is an inference from the peak counter, not a measurement of where the time goes.
- **Allocation: not a regression, not a gain.** The after loads do more work: issues rose from 35 to 61-78 and requests from 7 to 9-10, so the 23% higher median follows the data growth. The one load at 41 issues (3,395 ms) is no slower than the 33-35 issue loads before (about 3,100-3,600 ms). Per-issue speed cannot be judged from these cells.
- **Deploy boundary confirmed from the bundle fingerprint.** Production rows carry no Git revision (every one starts with `unknown-u`, because `git describe` has no repository there), but the 12-character served-bundle fingerprint at the end of the revision string changes per build. The first new fingerprint after the #363 merge was first seen at 2026-12-04 08:56 UTC. Rerunning the query with that derived cutover (2026-12-10) returned exactly the same cells and medians as the earlier run with a hand-set cutover of 2026-12-04 00:00 UTC, so the "after" cells hold no pre-deploy loads and the readings above stand. The query now derives its own cutover.

Limits: one machine, one user and one Jira site; small samples; the before window spans other revisions (Statistics lineage, sticky filters) that do not touch these lanes but are not isolated; cache-hit loads and different sprints are excluded, not matched; production load and the Postgres pool under lane concurrency are unmeasured.

## What it was before

| Area | Before | Source |
|---|---|---|
| Catch Up lane (OAuth) | 2.4-4.7 s server time; story search pages, two Epic-detail batches and the `epicsInScope` query ran strictly one after another because worker threads had no Flask request to resolve auth from; about 1 s per lane sat outside every stage timer | `d78e8729` message (production readings) |
| Alerts lane | 1.8-4.4 s reading Epic child counts, Story distribution and Epics by key one query after another | `50eccfca` message |
| Ready-to-close lane | 1.5-5.5 s, same serial pattern | `50eccfca` message |
| Epic Link field id | every lane re-read `/rest/api/3/field` (about 0.23 s locally); the only cache sat behind a retired unpartitioned gate | `ba509620` message |
| Board column | 40-key child batches searched one after another: one round trip per batch for a large focused column | `ba509620` message |
| Quarter switch (Legacy Component to DELIVERY Allocation) | the strict Board owner started a request on a stale catalog, aborted it a render later and loaded again: Jira and the server did the work twice | `21a6ca91` message |
| Planning Story Points / capacity edit | overview (planned effort, capacity bars, Team cards, Product/Tech split) waited for the Jira write and the reload after it | `4a9500a9` message |

## What was done

1. **Overlap independent Jira reads** ([`start_beside`, `run_batches`](../../backend/services/jira_batches.py)). `epicsInScope` starts beside the Story search; Epic-detail, alert child and ready-to-close child batches run through `run_batches` at `JIRA_BATCH_CONCURRENCY`. Results fold on the caller thread in query order, so output is deterministic. Without a free process-wide slot (`JIRA_BATCH_GLOBAL_SLOTS = 6`) or during a rate-limit cooldown `start_beside` returns `None` and the caller runs the read inline: the optimisation degrades to the old behaviour instead of queueing.
2. **Workers carry only the captured auth context and observer**, never the Flask request. After review, reads leave the request thread only with a browser-bound context; a legacy context proves itself with the signed cookie, which only the request thread can read, so its reads stay inline. Workers also carry the diagnostic transport.
3. **Cache stable metadata with a safe lifetime.** The Epic Link id (or its absence) is kept for an hour per OAuth partition ([`resolve_epic_link_field_id`](../../jira_server.py)), read outside the process cache lock, never kept after a failed read, cleared by auth and work-configuration retirement. Concurrent lanes share one in-flight read per partition; after a failed read one waiter retries.
4. **Overlap Board column batches** ([`eng_board_routes.py`](../../backend/routes/eng_board_routes.py)): each batch is its own scheduler search under the existing four-search limit, focused columns first; progress is enqueued under the column's lock so the child count never moves backward.
5. **Time the untimed work first.** `Server-Timing` now reports auth-context, admission, build-jql, field-ids, work-types, serialize and metrics-serialize for lanes and the Board's pre-stream stages. A pin test ([`test_load_performance.js`](../../tests/test_load_performance.js), [`test_load_performance.py`](../../tests/test_load_performance.py)) keeps the browser's stage list inside the server's whitelist, because one unknown stage would have dropped the whole sample.
6. **Remove duplicated work at its source.** The quarter counts as settled only when the held catalog belongs to the current configuration, so the strict Board owner never starts the doomed first request ([`work_structure_transition.spec.js`](../../tests/ui/work_structure_transition.spec.js)).
7. **Show the user's value at once, reconcile later** ([`engIssueEditState.js`](../../frontend/src/eng/engIssueEditState.js) `holdPendingValue`). The shown value is held while the write is open; every raw read and the Planning overlay re-apply it. The hold ends on confirmation, a known refusal (revert to the value Jira holds), abort or scope change; an unknown outcome keeps the value until the Jira check settles it.
8. **Keep measurement honest.** DELIVERY `all`-lane load samples were being rejected with 400, so the Performance view could not see the new model; a sample's lanes must now be exactly product+tech or one `all` lane ([`load_performance.py`](../../backend/services/load_performance.py)).

## Why it went well

- **Measured, then cut.** Each change cites a production reading or a timer gap. The cold-load plan (#308) went further and corrected two premises of the request before building ([`DONE-catch-up-cold-load-speed.md`](../plans/DONE-catch-up-cold-load-speed.md): dist files were not `no-store`; dependencies and readiness were not serial on the client).
- **Every speedup has a bounded, degrading fallback.** Shared slots, cooldown, deadline and inline fallback mean a rate-limited or saturated process behaves as before, not worse.
- **Correctness was designed in, not bolted on.** Results stay in query order; incomplete data is flagged, never cached (#308); failed reads are never cached; the cache is cleared on retirement.
- **The bundle was reviewed adversarially before merge.** The review found six defects in the new concurrency (legacy-context workers, dropped diagnostic transport, leaked beside read on early return, duplicate Epic Link read registration, out-of-order Board progress, non-string lane project returning 500). Each fix has a test that was confirmed to fail without it (`31453d86`).
- **Tests pin the mechanism, not the happy path.** Overlap is asserted through the real Jira wrapper and fails when reads run serially; inline reads for a legacy context go through the real auth wrapper ([`test_oauth_eng_routes.py`](../../tests/test_oauth_eng_routes.py), [`test_cache_partitioning.py`](../../tests/test_cache_partitioning.py), [`test_eng_board_progressive_loading.py`](../../tests/test_eng_board_progressive_loading.py)).
- **A risky idea was dropped on evidence.** A bootstrap warm-up of the Epic Link id was removed because its detached thread read the OAuth token after the request ended (13 fixture-cleanup errors). The single-flight cache replaced it.
- **Honest verification record.** One full `make verify` at the PR head; the single Chromium failure (`planning_shared_plan_http.spec.js:14`, fixture startup timeout at load average 166 on 8 CPUs) was explained, rerun alone (2/2) and disclosed in the PR; the operator chose to publish with that rerun.
- **Perceived speed counts.** `4a9500a9` removed the wait without weakening write safety: explicit release rules, stale-issue and capacity-conflict reverts, and a digest re-stamp for the one reviewed module it touched.

## What did not go well or is unproven

- No before/after numbers were captured with the PR; they were reconstructed afterwards from the local database, on small samples (see Measured). Production lane numbers are in Measured; the production Component Board shows no gain and Allocation is not comparable.
- The database pool (5 connections) is smaller than the lane's helper concurrency plus the request thread, so parallel workers may open fresh Postgres connections. Unmeasured in production.
- Lane step 3 (render before enrichment finishes) needs a contract decision and was left out.
- The bundle departed from one-issue-per-branch (one PR, one `make verify`) because each full run takes 40-60 minutes and the shared slot serializes runs; this was an operator decision for that PR only.

## Practices to repeat

1. Read the app's own timings (Performance panel, `Server-Timing`, HAR) before choosing a target; add timers for any stage that is outside them first.
2. Overlap independent Jira reads through the shared bounded runner; never create a private thread pool. Keep results in query order.
3. Every overlap must fall back to inline execution when no slot is free or a cooldown is active.
4. Cross a thread boundary only with a captured, browser-bound auth context and the performance observer and transport; never the Flask request. Never start a detached thread that holds a database connection or token past its request; join every helper before responding.
5. Cache stable Jira metadata per OAuth partition with a TTL, never cache failures, clear on retirement, read outside the cache lock and share one in-flight read.
6. Fix duplicate requests at the state that causes them (settled-catalog checks), not by aborting the second copy.
7. For user edits, show the intended value immediately, hold it across reads, and define release rules for confirmed, refused, aborted and unknown outcomes.
8. Write the test that fails when the optimisation is removed (serial execution, missing cache, early return), and confirm it fails without the fix.
9. Have the concurrency diff reviewed adversarially before merge, and record the review's defects with their tests.
10. Record before and after numbers in the PR (numbers only; the local `load_performance` table is the source when production is out of reach), name what was not measured, and disclose accepted flaky failures with cause and rerun.

## Action items

- [ ] Record the deployed build in production load rows: `_bundle_revision` ([`performance_routes.py`](../../backend/routes/performance_routes.py)) depends on Git metadata that production does not have. The bundle fingerprint is enough to split before and after (see Measured), but only for frontend changes; a backend-only deploy leaves it unchanged. Decide whether to pass a build id into the image. Owner: operator decision; agent can draft.
- [ ] Decide whether the Board overlap (`ba509620`) is worth keeping: with the fingerprint-derived cutover the Component load shows no gain at a saturated peak of 4 child searches. Look at where a Component load spends its time (`Server-Timing`, freshness checks) before changing it.
- [ ] Re-run the production lane query on 2026-12-11 for larger after cells; add alerts and ready-to-close once they have stage timers.
- [ ] Add stage timers to alerts and ready-to-close samples so their gain can be measured, not inferred.
- [ ] Measure Postgres connection use under the lane's helper concurrency against the pool size of 5 (open follow-up of #363).
- [ ] Decide the contract for lane step 3 (render before enrichment) before planning it.

## References

[PR #363](https://github.com/Juce-me/jira-execution-planner/pull/363); commits `d78e8729`, `ba509620`, `50eccfca`, `45f6f265`, `21a6ca91`, `31453d86`, `4a9500a9`; [PR #308](https://github.com/Juce-me/jira-execution-planner/pull/308); [MRT010](./MRT010-startup-api-load-fanout-and-overscoped-payloads.md), [MRT015](./MRT015-epm-first-load-home-fanout-overfetch.md), [MRT023](./MRT023-alert-enrichment-blocked-first-screen.md) and [MRT031](./MRT031-board-discovery-page-token-budget.md) for the failure-side lessons these practices answer. Ontology: [Performance practices](../ontology.md#performance-practices-what-went-well).
