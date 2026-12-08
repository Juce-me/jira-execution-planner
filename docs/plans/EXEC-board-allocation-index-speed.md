# ENG Board Allocation Index Speed Implementation Plan

> **Status:** Proposed. Planned 2026-12-08 on `improvement/board-allocation-index-speed` from `origin/main` at `0eed790b`; nothing is implemented, and the requester has not yet accepted the plan or its decisions. No issue number was supplied (rename the branch to `improvement/<issue>-board-allocation-index-speed` if one exists). This plan is its own design record.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stop the DELIVERY Allocation Board load from slowing down as the Department's Allocation scope grows, and decide with measured numbers whether the shared per-page freshness check and the uncached pre-stream catalog reads are worth changing.

**Architecture:** The Allocation index (`iter_allocation_cohort_batches`, `backend/services/eng_board.py`) reads its leaf children with one search per 40-key batch, one after another. Run those independent batches through the existing bounded runner (`run_batches`, `backend/services/jira_batches.py`) with the Board's cap of four, keeping stages, yields and membership identical. Two further changes are gated on production numbers that the existing Board instrumentation already produces.

**Tech Stack:** Python 3.10+/Flask/`unittest`; the isolated PostgreSQL runner for application-importing tests; Playwright (Chromium) for the Board campaign spec.

**Spec:** this document's "Why", "Decisions", "Gates" and "Global Constraints".

## Why (evidence)

Aggregates from the production `load_performance` table, read-only, dumped by the requester on 2026-12-08 (numbers only: no group, sprint, revision or issue identifiers are recorded here). Every one of 40-plus Board loads in the window was `cache_state = miss` and none errored.

| Measure | Value |
|---|---|
| Board Allocation, weekly p50 (weeks of Nov 9, 23, 30, Dec 7) | 3.03, 2.98, 3.45, 4.28 s; p95 3.17, 3.47, 3.82, 4.37 s |
| Board Component, weekly p50 (Nov 9, 23, 30, Dec 7) | 7.42, 5.57, 5.95, 5.98 s; p95 18.6, 6.0, 6.6, 6.0 s |
| Catch Up (`eng_sprint`), weekly p50 (Nov 9, 16, 23, 30, Dec 7) | 7.2, 10.8, 8.2, 6.7, 3.6 s (improving; out of scope) |
| Allocation scope size, daily medians (Nov 24 to Dec 8) | 11, 23, 26, 29, 33, 37, 47 epics; 23 to 61 issues |
| Allocation `index_ms` p50 at 11, 33, 47 epics | about 1.4, 1.85, 2.5 s |
| Allocation Jira requests / pages p50 at those sizes | 6 / 3, 7 / 4, 9 / 6 |
| Component `index_ms` p50, Nov 24 to Dec 7 | 1.5 to 2.5 s with epics (144 to 148), issues, pages (11), requests (14) and retries (0) flat |
| Phase split (`board_phases`), Component, Dec 7 | wait 24%, index 41%, focused 26%, rest 9% of 6.0 s |
| Pre-stream `wait` (both scopes) | 1.3 to 1.9 s, flat across revisions |

Reading the code (this corrects the first chat summary, which listed four serial steps for Allocation): `iter_allocation_cohort_batches` has four stages, but for `scope=allocation` only the first two issue requests. Stage 1 searches the Initiatives whose Allocation matches (Allocation values batched by `split_component_batches`). Stage 2 reads every admitted Initiative's children with `parent in (...)`, `fields=('parent',)`, one search per 40-key batch (`split_epic_batches`, `MAX_BATCH_SIZE = 40`), sequentially. Stages 3 and 4 only look up parents that are not already admitted; children of admitted Initiatives always have an admitted parent, so those stages run only for All work with Team leaves. The column stage then fetches the same leaves again with full fields.

Hypotheses, each testable and none yet proven:

- **H1 (Allocation):** crossing 40 admitted Initiatives adds one serial stage-2 search, which matches the jump from 7 to 9 requests and 4 to 6 pages and about +0.65 s of `index_ms`.
- **H2 (both scopes):** the stream's `cancel_check` is `assert_current`, which resolves the browser-session auth context and reloads the full authority from the database (`_load_authority`) and hashes the scope. `iter_strict_search_pages` calls it twice per page, so an index with a few pages pays it several times. Commit `ba509620` added `freshness_checks` and `freshness_ms` to the stream log line so this could be judged; no production value has been read yet.
- **H3 (both scopes):** the pre-stream `wait` is `_capture_snapshot`: session, admission, authority, three catalog reads (`/rest/api/3/issuetype`, `/rest/api/3/field`, project search; concurrent but uncached in `_capture_shape`), then a second authority load (`recheck`). The response already carries these as `Server-Timing` segments; no production value has been read yet.
- **H4 (Component):** flat request and page counts with a 70% slower index point at slower individual Jira requests, not more of them; the Board cannot change that, and this plan only makes it visible.

## Decisions

My calls (the requester may override each; none is an agreement):

1. **Concurrency inside a stage, not a different algorithm.** Run stage 2's batches with `run_batches` (cap `ENG_BOARD_MAX_CHILD_SEARCHES = 4`, in-order results, process-wide helper slots, lowest-index failure wins, `cancel_check` before each admission). Stages stay serial and the generator's yields and the `LeafCohort` it fills stay identical. The alternative is to skip stage 2 for `scope=allocation` and let the column stage fetch children with `parent in (admitted keys)` as the Component path does: it removes one or two serial searches outright and one pass over the leaves, but it makes Allocation and All work diverge in how leaf membership is built and needs an equivalence proof. Recommendation: do the concurrency change first, measure it (G2), and take the alternative only if G2 fails.
2. **No schema, frame or payload change.** Index step timings extend the existing `ENG Board stream timings` log line only. Persisting them would change the diagnostics frame, `BOARD_KEYS`, `load_performance` and a migration; that is a separate decision.
3. **Tasks 3 and 4 are gated on G0 numbers** and each ends in a question to the requester before code, because Task 3 touches a stale-scope safeguard and Task 4 adds a cache with a staleness window.
4. **Stage 3 (parent lookups) is not changed.** It never issues a request for `scope=allocation`; All work keeps its serial behavior until a measurement says otherwise.

## Gates

- **G0 (existing instrumentation, no code):** the requester supplies, numbers only, (a) the production `ENG Board stream timings` log lines for Allocation and Component loads (`index_ms`, `focused_ms`, `duration_ms`, `child_searches`, `peak_child_searches`, `freshness_checks`, `freshness_ms`) and (b) the `Server-Timing` header of one production Board load (`session`, `admission`, `authority`, `catalog`, `recheck`, `preflight`, `capture`). Task 3 proceeds only if median `freshness_ms` is at least 150 ms per load; Task 4 only if `catalog` plus `recheck` is at least 300 ms per load. Both thresholds are my calls.
- **G1 (before Task 2):** the Task 1 benchmark records the baseline wall time and request count of the Allocation index with a fake Jira at 50 ms per call for 11, 33, 47 and 120 admitted Initiatives.
- **G2 (after Task 2):** the same benchmark at the same sizes. Passing means peak in-flight searches is at most four, request and page counts are unchanged, and the stage-2 portion of the wall time at 47 and 120 Initiatives is at most one search latency per four batches (rounded up), within 20 ms of scheduling overhead. If the real production `index_ms` at 47 epics does not fall by at least 0.4 s after deploy, take Decision 1's alternative to the requester.

## Global Constraints

- PostgreSQL only; no SQLite paths. No schema, migration, diagnostics-frame or `BOARD_KEYS` change.
- Jira credentials stay the signed-in user's OAuth context passed explicitly to every worker (`snapshot.context`); workers never rely on Flask request context.
- The stale-scope guarantee holds: no page validated against a scope or auth partition that rotated while Jira was responding is published (`iter_strict_search_pages` checks `cancel_check()` before and after each page).
- Concurrency never exceeds `ENG_BOARD_MAX_CHILD_SEARCHES = 4` per Board load, and the index finishes before the child scheduler starts, so the two never overlap.
- Pagination follows the strict `nextPageToken` / `isLast` contract unchanged; every search keeps `paged_search_bytes` accounting.
- Synthetic fixtures only; no real keys, ids or config-derived values in tests or docs.
- Analytics impact review: no user-visible feature, event, route or payload changes, so no event is needed (allowlist reason: internal Board index timing, no UI or contract change).
- Branch and publication follow `AGENTS.md` section 10; this plan is renamed to `DONE-*` in the commit that completes the work.

## Review Focus

1. Admitted Initiative counts at 40, 41, 80 and 81 (batch edges): the leaf map and `LeafCohort.signature()` equal the serial result.
2. Batches that finish out of order (batch 3 before batch 1): leaf map, yields and frame order are unchanged.
3. One batch fails (Jira 5xx or auth error) while others are in flight: the lowest-index error surfaces, nothing is published for the stage, and no new batch is admitted afterwards.
4. Scope or auth rotation during stage 2 (`cancel_check` raises): the stage aborts and no stale leaf reaches the cohort.
5. The unique-leaf ceiling (`MAX_CHILDREN`) and the page ceilings still fail with `board_scope_too_large` when concurrent batches cross them together.

## Task 0: Preflight

**Files:** none.

- [ ] **Step 1:** Confirm `git branch --show-current` is `improvement/board-allocation-index-speed` and `git rev-list --count origin/main..HEAD` equals the plan commit count only; read `docs/postmortem/README.md` for Board or Jira-concurrency postmortems and note any that apply in the execution record.
- [ ] **Step 2:** Create the environment this worktree lacks: `python3 -m venv .venv`, then `.venv/bin/python -m pip install -r requirements.txt && .venv/bin/python -m pip install -e .`. Expected: no error. Put the Node 20 toolchain first on `PATH` before any `make verify` (see `AGENTS.md` section 4).
- [ ] **Step 3 (G0):** Ask the requester for the G0 numbers above and record them in the Execution Record. Tasks 1 and 2 do not wait for them.

## Task 1: Index step timings and the latency benchmark

**Files:**
- Modify: `backend/services/eng_board.py` (`iter_allocation_cohort_batches`)
- Modify: `backend/routes/eng_board_routes.py` (the `ENG Board stream timings` log line in `_frame_stream`)
- Test: `tests/test_eng_board_service.py`, `tests/test_eng_board_progressive_loading.py`

**Interfaces:**
- Produces: `iter_allocation_cohort_batches(..., step_ms: dict | None = None)`; when given, it is filled with `{'allocation_ms': float, 'leaves_ms': float, 'parents_ms': float, 'lookup_ms': float}` (milliseconds, each stage's elapsed span, zero for a stage that issued no request). The route passes a dict and appends `index_steps=%s` to the existing log line.

- [ ] **Step 1: Write the failing tests.** In `tests/test_eng_board_service.py`: `test_allocation_step_timings_cover_every_stage` runs the generator with a fake search that sleeps 20 ms per call over 3 admitted Initiatives and asserts the four keys exist, `allocation_ms >= 20`, `leaves_ms >= 20`, `parents_ms == 0`, `lookup_ms == 0`; `test_allocation_without_step_dict_is_unchanged` asserts the yields equal those of the existing tests when `step_ms` is omitted. In `tests/test_eng_board_progressive_loading.py`: `test_stream_log_line_reports_index_steps` asserts the captured log line contains `index_steps=` with the four keys.
- [ ] **Step 2:** Run `.venv/bin/python tests/run_isolated_runtime_tests.py tests.test_eng_board_service tests.test_eng_board_progressive_loading`. Expected: the three new tests FAIL.
- [ ] **Step 3: Implement** the timing around the four stages with `time.monotonic()`, filling `step_ms` only when it is not `None`, and extend the log line. No other behavior changes.
- [ ] **Step 4:** Rerun the command. Expected: all PASS.
- [ ] **Step 5 (G1):** Add `tests/test_eng_board_index_latency.py` with `test_allocation_index_search_shape` (a fake search sleeping 50 ms that records the in-flight maximum, call count and `counters.pages`) for 11, 33, 47 and 120 Initiatives with two children each. It asserts only counts and the in-flight maximum (never wall time, which is flaky under load) and prints the wall time and `step_ms` for the execution record. Run it and copy the numbers into the Execution Record (baseline: in-flight maximum 1, calls `1 + ceil(N / 40)`).
- [ ] **Step 6: Commit** (`Log Board Allocation index step timings`).

## Task 2: Concurrent leaf batches in the Allocation index

**Files:**
- Modify: `backend/services/eng_board.py` (`iter_allocation_cohort_batches`, stage 2)
- Modify: `backend/routes/eng_board_routes.py` (pass `cancel_check`; no other change)
- Test: `tests/test_eng_board_service.py`, `tests/test_eng_board_index_latency.py`, `tests/test_eng_board_progressive_loading.py`

**Interfaces:**
- Consumes: `run_batches(batches, fetch_batch, *, max_concurrency, deadline=None, cancel_check=None) -> BatchOutcome` (`backend/services/jira_batches.py`; `outcome.results` in batch order, `outcome.raise_if_failed()`); `ENG_BOARD_MAX_CHILD_SEARCHES = 4` (`backend/services/eng_board_stream.py`); `strict_search(search, jql, fields, *, counters, cancel_check, max_unique_keys, key_budget) -> list[row]`.
- Produces: no new public name. `MAX_INDEX_SEARCHES = 4` is a module constant in `eng_board.py`, pinned equal to `ENG_BOARD_MAX_CHILD_SEARCHES` by a test. `eng_board_stream` does not import `eng_board` (verified), so there is no cycle; the constant is still duplicated on purpose, because importing `eng_board_stream` would pull `jira_client`, `request_performance`, Flask and the database models into the otherwise pure `eng_board` module.

- [ ] **Step 1: Write the failing tests** in `tests/test_eng_board_service.py` (synthetic issues, a fake search recording in-flight maxima with a lock):
  - `test_leaf_batches_run_concurrently_up_to_four`: 200 admitted Initiatives (5 batches) assert in-flight maximum is between 2 and 4.
  - `test_leaf_map_and_signature_match_serial_at_batch_edges`: for 40, 41, 80 and 81 Initiatives, `cohort.leaf_parent` and `cohort.signature()` equal the values of a reference built directly from the fixture.
  - `test_leaf_batches_finishing_out_of_order_keep_membership_and_yields`: later batches sleep less; the yield list equals the serial run's.
  - `test_leaf_batch_failure_raises_lowest_index_error`: batches 2 and 3 raise different errors; batch 2's surfaces, and the call count shows no batch started after the failure.
  - `test_leaf_cancel_check_abort_publishes_no_stale_leaf`: a `cancel_check` that raises on its third call aborts and leaves `cohort.leaf_parent` empty.
  - `test_leaf_unique_key_ceiling_still_applies_to_concurrent_batches`: with `eng_board.MAX_CHILDREN` patched to 5 and 3 batches of 3 children, `board_scope_too_large` is raised.
  - `test_index_concurrency_equals_board_child_concurrency`: `eng_board.MAX_INDEX_SEARCHES == eng_board_stream.ENG_BOARD_MAX_CHILD_SEARCHES`.
  - In `tests/test_eng_board_index_latency.py`, `test_allocation_index_search_shape` changes its expectation to in-flight maximum `min(4, ceil(N / 40))` and the same call and page counts.
  - In `tests/test_eng_board_progressive_loading.py`, `test_allocation_index_workers_use_the_captured_auth_context_without_request_context`: follow the pattern of `test_one_column_runs_its_child_batches_side_by_side` (added in `ba509620`), but drive `_frame_stream` for `scope=allocation` outside a Flask request context so the workers reach the real `current_jira_search` auth wrapper (route mocks alone are not sufficient proof).
- [ ] **Step 2:** Run `.venv/bin/python tests/run_isolated_runtime_tests.py tests.test_eng_board_service tests.test_eng_board_index_latency tests.test_eng_board_progressive_loading`. Expected: the new tests FAIL (in-flight maximum is 1).
- [ ] **Step 3: Implement** stage 2 as `run_batches(split_epic_batches(sorted(admitted), children_jql, leaf_fields), fetch_batch, max_concurrency=MAX_INDEX_SEARCHES, cancel_check=cancel_check)` where `fetch_batch` is `strict_search` of that batch's `children_jql` with the shared `counters`, `leaf_budget` and `cancel_check`; call `outcome.raise_if_failed()`, then `cohort.add_leaf(...)` for every row of every batch on the calling thread in batch order. The All work Team-discovery query stays a separate serial search after the batches (it has its own paging and fields). Keep the stage's absence of yields. Leave stages 1, 3 and 4 untouched.
- [ ] **Step 4:** Rerun the command. Expected: all PASS.
- [ ] **Step 5 (G2):** Run the latency test at 11, 33, 47 and 120 and record the numbers beside the baseline.
- [ ] **Step 6:** Run the unchanged Board suites that cover the stream: `.venv/bin/python tests/run_isolated_runtime_tests.py tests.test_eng_board_routes tests.test_work_reader_routes tests.test_load_performance`. Expected: PASS.
- [ ] **Step 7:** `npm ci && npm run build`, then `npm run test:frontend:ui -- eng_board_progressive_loading.spec.js` (the campaign spec named in `docs/ontology.md` for covered Board sources). Expected: PASS; a loaded-machine startup timeout is rerun alone, never accepted unexplained.
- [ ] **Step 8: Commit** (`Run Board Allocation leaf batches concurrently`).

## Task 3 (gated on G0): Duplicate per-page freshness check

Proceeds only if G0 shows median `freshness_ms` of at least 150 ms per load. Before any code, ask the requester, because this touches a stale-scope safeguard. The proposal to put to them: `iter_strict_search_pages` calls `cancel_check()` at the top of each loop iteration and again right before yielding; for the second and later pages these two calls can be adjacent with no Jira response between them. Dropping only that adjacent duplicate keeps the guarantee that a rotated scope never publishes a page, and the first page still checks before its request. Throttling by elapsed time is rejected because it weakens the guarantee. If approved: failing tests first (`cancel_check` call counts per page, and a rotation injected between pages still aborts before the next request), then the change in `backend/services/eng_board.py`, with `tests/test_eng_board_service.py` and the progressive-loading suite green. If the requester declines or G0 is under the threshold, record the numbers and close this task.

## Task 4 (gated on G0): Pre-stream catalog reads

Proceeds only if G0 shows `catalog` plus `recheck` of at least 300 ms per load. Before any code, ask the requester for the staleness window, because a cached issue-type or field catalog delays a new Jira issue type or field in Board validation. The model is the Epic Link field cache from `ba509620` (`EPIC_LINK_FIELD_PARTITION_CACHE` in `jira_server.py`: one hour per OAuth partition, read outside the process cache lock, never kept after a failed read, cleared by auth and work-configuration retirement). Proposal: cache the `/rest/api/3/issuetype` and `/rest/api/3/field` results the same way, keyed by the Board's `_auth_partition`, with a shorter window than an hour if the requester prefers; the project search stays uncached because it carries the access check. Failing tests first (second load within the window makes no catalog request; a different partition does; a failed read is not kept; retirement clears it), then the change in `backend/routes/eng_board_routes.py` (`_capture_shape`) and `jira_server.py`, with `tests/test_cache_partitioning.py` and `tests/test_eng_board_routes.py` green.

## Task 5: Documentation, plan record and verification

**Files:**
- Modify: `docs/features/eng-workflows.md` (Board section: one sentence that the Allocation index reads leaf batches concurrently under the Board's four-search limit)
- Modify: `docs/ontology.md` (the Board cross-sprint loading and measurement entries: new stage-2 concurrency and `index_steps` log field; update only the touched section's `Verified on`, never the Coverage line)
- Modify: this plan (Execution Record, Outcome, Current Accuracy, status), `docs/plans/README.md` entry, and `docs/TODO.md` if Task 3 or 4 is deferred

- [ ] **Step 1:** Update the documents above. Expected: every named path exists and every symbol named in the ontology entry resolves (`rg` each).
- [ ] **Step 2:** `.venv/bin/python tests/run_isolated_runtime_tests.py tests.test_agents_md_learnings tests.test_codebase_structure_budgets`. Expected: PASS (no duplicate plan link, no budget breach).
- [ ] **Step 3:** `PATH=/opt/homebrew/opt/node@20/bin:$PATH make verify`. Expected: every stage passes; record elapsed time and stage verdicts from `tmp/verification/result.json`.
- [ ] **Step 4:** Inspect `git diff origin/main...HEAD`; every changed line must trace to this plan. Then rename the plan to `DONE-*`, set its status to done naming the branch or head commit, and update the README entry and every link in the same commit.
- [ ] **Step 5:** Wait for the requester's confirmation before any push; follow the publication transaction in `AGENTS.md` section 10.

## Execution Record

Empty until execution. Record here: the G0 numbers, the G1 baseline and G2 results, the Task 3 and 4 decisions, each task's commit, and the `make verify` verdicts.
