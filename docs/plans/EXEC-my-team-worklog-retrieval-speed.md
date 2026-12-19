# My Team · Faster verified Logged SP retrieval

> **Status:** Planned, revision 2 (2026-12-19), after an independent plan review. Not started. D1 is approved. D7 was decided on 2026-12-19. D2 was revised on 2026-12-19: the first scan is automatic and later scans are manual. Implementation starts with the local P0e baseline, then follows the [dependency table](#dependencies). Builds on [Verified My Team worklog snapshots](EXEC-my-team-worklog-snapshots.md) on `bugfix/my-team-partial-feedback`.

## Outcome and current accuracy

Not executed.

- **Baseline:** the snapshot implementation is committed at `5d92cff2` and `5d26cf8d`. Revision 1 called it uncommitted, which was wrong.
- **Request counts and latencies:** all are calculated estimates unless marked measured.
- **Checkpoint measurement:** measured once, synthetic, serialization only, not replicated.
- **No live data:** no live Jira or production database was used.

Revision 2 applies every verified review finding (see [Review disposition](#review-disposition)).

## Goal

Make every eligible member's Logged SP verifiable faster and with fewer Jira requests, without changing what is counted. The parent plan's business scope stays exactly as approved:

- Department and physical Sprint scope.
- Calendar-quarter boundaries in each log's supplied offset.
- Direct worklogs on eligible planning tickets, including contributions to other Teams' tickets.
- Credit by author account ID and the existing roster eligibility.
- Viewer-visible data under the viewer's own OAuth access.
- Integer-second sums before converting at 288,000 seconds per SP.
- No partial totals, estimates or unverified zeroes.
- Viewer-specific reuse for at most five minutes (30 seconds after an uncertain save).
- Immediate invalidation on known denial.
- Manual and background refresh with visible progress.

## Evidence summary

### Current request cost

For one Team batch:

- `N` is the number of eligible issues.
- `S = ⌈N/100⌉` is the number of search pages.
- `R` is the number of reconcile requests (`⌈N/50⌉` on a repeat scan with known IDs, otherwise 0).
- `L` is the number of route slices.
- `C` is candidate, authentication and other admission attempts.

The stable direct-read count is:

`N + 2S + R + 2L + 2 + C`

That count excludes overflow pages, omission checks, changed-issue rereads and deletion-feed pages. [The scan test](../../tests/test_my_team_scan.py) pins only the collector term, `N + 2S`, for stable single-page issues with a no-op checkpoint.

**Example: 1,000 issues at 300 ms** (arithmetic, ideal two-way concurrency, serial searches):

| Case | Requests | Ideal elapsed |
| --- | --- | --- |
| Cold, collector only | 1,020 | 156 s |
| Repeat, collector only | 1,040 | 162 s |
| Cold, with 14 slices and no other overhead | 1,050 | 165 s |
| Repeat, with 14 slices and no other overhead | 1,070 | 171 s |

Revision 1's 1,048 requests and 197 s came from:

- 14 slices × 2 roster calls on top of the 1,020 collector requests;
- an assumed 1.2× lockstep penalty on detail pairs (about 30 s);
- 0.8 s of overhead per slice (about 11 s).

Real slice counts and route time are unmeasured, and P0e records them.

### Checkpoint cost

Each checkpoint rewrites the whole `progress` JSON, which is the `read.checkpoint` function in [snapshot reads](../../backend/services/my_team_snapshot_reads.py). The column type is `json`, not `jsonb`, and `_locked` reads the full row back on every checkpoint.

Checkpoints run after every issue and every search page ([collector](../../backend/services/my_team_worklogs.py) `_details`, `advance`), and also on omission checks, cursor rewinds, deletion-feed pages, target invalidation and error flushes.

**Synthetic serialization-only measurement** (one run on 2026-12-19, not replicated):

- **Method:** the real `advance()` over synthetic single-page issues with 26 authors, 80-character summaries and `json.dumps` of the state at each checkpoint call.
- **1,000 issues:** about 1,025 checkpoints. The final state was 1.0–2.8 MB, 0.53–1.44 GB were serialized in total, and serialization took 1.8–4.3 s.
- **3,000 issues:** about 3,065 checkpoints. The final state was 3.1–8.4 MB, 4.8–12.9 GB were serialized in total, and serialization took 16–39 s.

PostgreSQL write, WAL, the locked read-back and row size are unmeasured. P0e turns this into a reproducible harness.

### Refresh load and D2

**Today, automatic scans start in four places:**
- When the read key opens. This is `useMyTeamReadTrigger` in [useMyTeamTasks.js](../../frontend/src/myTeam/useMyTeamTasks.js).
- When a Teams payload settles again (the trigger's "followed" path).
- When the tab becomes visible again.
- When the snapshot expires while the tab is visible ([read hook](../../frontend/src/myTeam/useMyTeamWorklogs.js) expiry effect).

A repeat visit to a snapshot older than one minute also starts a background scan (`refreshNeeded`). So an idle visible tab clears its values at expiry and rescans forever, completing a scan every `300 + D` seconds for a scan lasting `D` seconds.

**With D2 as revised on 2026-12-19:**
- One scan runs automatically when the view needs values and has no authorized snapshot.
- After that, a scan runs only when the user presses Refresh or saves work.

**Cost per tab at 1,000 issues** (1,048 requests per scan, D = 197 s):

| | Scans | Requests per hour |
| --- | --- | --- |
| Today, idle visible tab | one per 497 s | about 7,591 |
| Rejected option (a), proactive refresh | one per 270 s | about 13,973 |
| Revised D2 | one per view opening, Refresh or save | about 1,048 per user action, 0 when idle |

After expiry the values clear and stay cleared until the user refreshes. That follows the parent rule that the reuse limit is five minutes.

**Quota context:** [Atlassian rate limiting](https://developer.atlassian.com/cloud/jira/platform/rate-limiting/) gives OAuth 3LO apps a 65,000-point hourly pool shared across all tenants, unless a per-tenant tier was granted. Each request costs at least one point, and per-worklog object costs are unknown.

**Further reductions:**
- T6 removes duplicate scans from tabs on the same viewer and scope.
- G1, if it is ever approved, reduces the cost of each scan.

T7 tests assert the number of scans per user action.

### Accuracy and completion risks in the current code

- **Search order.** Enumeration uses the base JQL's `ORDER BY` (`scope.order`), such as Rank. Jira documents no page stability for `nextPageToken`. An issue that moves between pages in both the opening and closing passes can be skipped while the scan still succeeds.
- **Worklog `total` ambiguity.** Per-issue completion trusts `total`. The OpenAPI `PageOfWorklogs` schema literally describes it as the number of results on the page. Jira Cloud allows [10,000 worklogs per issue](https://support.atlassian.com/jira/kb/work-item-field-limits-in-jira-cloud/), more than the 5,000 requested per page.
- **Admission page cap.** Admission still has a fixed cap: `PAGE_LIMIT = 10` per candidate-search chunk in [my_team.py](../../backend/services/my_team.py). A valid candidate query that needs page 11 returns `503 roster_unavailable`, and the next request rebuilds from the start. This is the historical 40-page failure in another place.
- **Shared slice budget.** Candidate rebuild, roster admission, the scan and final roster verification share one 80-attempt, 20-second slice budget ([route](../../backend/routes/my_team_routes.py) `_worklog_read`). `retryCounts['details']` never resets during the details phase. Error responses also increment `step`.
- **Second tab.** A second tab receives `429 worklog_busy` from the admission lease every second. Its client gives up after three throttles in a row.
- **Concurrency and fencing.** Detail reads run in lockstep pairs on a process-wide pool of 4 workers. `_locked` checks only the lease and its expiry, not generation, step or target revisions. `run_bounded` cancels futures without proving that their sockets ended.
- **Misleading observation start.** The snapshot's `startedAt` comes from `observedAt`, which is set when the first detail read starts. It excludes admission and the opening enumeration. The revised D2 no longer needs a scan duration, but the displayed observation interval must keep this meaning.

### Jira capabilities

Verified against the [OpenAPI schema](https://dac-static.atlassian.com/cloud/jira/platform/swagger-v3.v3.json) and the endpoint pages.

**`GET /rest/api/3/search/jql`** ([issue search](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-search/)):
- Pagination uses `nextPageToken` and `isLast`. Tokens expire after 7 days. `isLast` is not guaranteed present, so a missing value is rejected.
- Requested fields can shrink the page size.
- Results are eventually consistent, with delays of seconds to minutes.
- `reconcileIssues` accepts at most 50 IDs, and the same list must be sent on every page ([search and reconcile](https://developer.atlassian.com/cloud/jira/platform/search-and-reconcile/)). Nothing documents that it makes embedded worklogs fresh, complete or permission-equivalent.

**`ORDER BY id`:**
- [JRACLOUD-79320](https://jira.atlassian.com/browse/JRACLOUD-79320) reports that it sorts by issue key rather than numeric ID.
- That report was closed as "Timed out" with no fix recorded.

**`GET /rest/api/3/issue/{id}/worklog`** ([issue worklogs](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-worklogs/)):
- Uses `startAt` paging. `maxResults` defaults to 5,000, which is a default, not a guaranteed page length.
- `startedAfter` and `startedBefore` take Unix milliseconds.
- Results are ordered by created time, which is not stable while logs are being edited.
- Restricted logs are silently omitted.
- `total` is ambiguous, as described above.

**`POST /rest/api/3/issue/bulkfetch`:**
- This is a read that uses POST.
- With `worklog` requested it returns at most 100 issues, in ascending ID order, with per-issue errors.
- Its consistency is undocumented.

**Worklog feeds** (`/worklog/updated` and `/worklog/deleted`):
- Site-wide, 1,000 items per page.
- Exclude the preceding minute.
- Return worklog ID and update time only, with no permission-change signal.

**Worklog JQL** (`worklogAuthor`, `worklogDate`):
- Jira Cloud indexes at most 1,000 worklogs per issue for JQL. [JRACLOUD-99587](https://jira.atlassian.com/browse/JRACLOUD-99587) is an open suggestion to warn about the partial results this causes. It is not a confirmed defect report.
- Vendors also reported an indexing regression in [community thread 102607](https://community.developer.atlassian.com/t/jira-cloud-regression-worklogdate-jql-returns-incorrect-results/102607). The Atlassian support statements quoted there are second-hand.
- These clauses are therefore never completeness evidence.

**Rate limiting:**
- Global, tenant and burst values of `RateLimit-Reason`.
- `Retry-After` is a minimum delay.
- `Beta-RateLimit-Policy` is a structured header, not a number.
- API-token (Basic) traffic is outside the points regime, so it cannot reveal the OAuth app's quota tier.

## Review disposition

Every finding from the 2026-12-19 review was checked against the code at `5d26cf8d` and is accepted.

| Finding | Verified evidence | Addressed in |
| --- | --- | --- |
| B1 T2 unsatisfiable | `_page` rejects `offset + rows > total`, and `_consume_page` rejects a changed total | T2 |
| B2 admission cap and budgets | `PAGE_LIMIT = 10`, a shared slice budget, `verify()` reusing that budget | T3a, T3b, D7 |
| B3 unsafe join | Admission key lacks the roster binding; hook fails without a continuation | T6 |
| B4 fencing and sockets | `_locked` checks only the lease; `run_bounded` cancels futures | T4, T5 |
| B5 G1 certifies stale lists | Acceptance shape matches truncated or stale responses | P0b, P0c, G1 |
| P1.1 order semantics | JRACLOUD-79320 confirmed | T1 |
| P1.2 counter classes | Error paths increment `step`; per-operation counters exist | T3c |
| P1.3 flush definition | Mandatory checkpoints outside detail rounds | T4 |
| P1.4 wrong duration | `observedAt` set in `_details`; 30 s uncertain expiry | T7 |
| P1.5 quota scope | Route-name-dependent 429 and redirect handling in transport | T8, G2, D8 |
| P1.6 / P1.7 G3 | Collector fields beyond entries; downgrade drops evidence | G3 |
| P1.8 probe safety | bulkfetch is a POST, P0c writes, Basic identity cannot reveal the quota | Phase 0 |
| P1.9 gates | Status, P0e and decision table disagreed | Dependencies |
| P2.1–P2.6 | As cited | Evidence summary, Verification, State matrix |
| M1 / M2 | Terminology and documentation steps | Throughout, Completion |

Revision 1 also stated that D2 kept a "five-minute cadence". That was wrong: option (a) cost about 84% more requests per tab. After seeing this, the operator replaced D2 on 2026-12-19 (see [Refresh load and D2](#refresh-load-and-d2)).

## Decisions

| ID | Decision | State |
| --- | --- | --- |
| D1 | Batch checkpoints under the T4 flush policy. A crash replays only reads that are safe to repeat. | **Approved 2026-12-19** |
| D2 | The first scan is automatic. After that, a scan runs only when the user requests it: no proactive, expiry, visibility, Teams-settle or aging-cache scans. | **Decided 2026-12-19 (revised).** This supersedes option (a), proactive refresh, which was approved earlier the same day. |
| D3 | Identity and environment for site probes. P0d needs an application-equivalent OAuth identity. | Open |
| D4 | Accept reconciled batched reads as fresh per-issue evidence. | Open, requires G1's evidence gates |
| D5 | Raise per-scan concurrency from 2 to 6 under the G2 limiter. | Open |
| D6 | Per-issue evidence storage and progress-format v2 (G3 migration). | Open |
| D7 | Admission budget and candidate discovery: selected-Team-only discovery with no page cap, reusing the Teams view's selection rules; one 20-second deadline per request with 2-attempt, 3-second roster and verification reserves (T3a, T3b). This amends the parent's 80-attempt / 20-second contract. Log work admission uses the same lookup. | **Decided 2026-12-19**, including the Log work lookup. Rejected: resumable full-Department discovery; keeping the cap with a distinct error; two separate budgets. |
| D8 | Persist quota pauses across application workers. This needs a small table or a row in the G3 migration. Without it, T8 enforces the pause only within one process. | Open |

## Dependencies

This table is the single authority on what may start when.

| Work | Gate |
| --- | --- |
| P0e local baseline | None. Runs first, with synthetic data only. |
| T1, T2 | P0e |
| T3a, T3b | P0e (D7 decided) |
| T3c | P0e |
| T4 | P0e, D1, and the T5 coordinator design (they land together) |
| T5 | P0e |
| T6 | T4 fencing |
| T7 | D2 and T6 |
| T8 | P0e. Cross-worker enforcement also needs D8. |
| P0a, P0b, P0d | D3 for the identity and environment used |
| P0c | D3 plus separate written operator authorization for the disposable write experiment |
| G3 | D6. This is the preferred order, not a technical prerequisite of G1 or G2. |
| G1 | P0a–P0c meet every G1 criterion, the freshness and completeness gap is resolved, and D4 is recorded |
| G2 | T5 verified, the P0d quota tier known, limiter acceptance tests passing, and D5 recorded |
| Release | The parent's independent reconciliation, both frozen-ledger and live, plus the publication checks in root `AGENTS.md` section 10 |

## Phase 0 · Investigation

### P0e · Local baseline (no site access)

Add a benchmark harness inside the isolated backend runner: `tests/test_my_team_worklog_benchmarks.py` (Create). It is excluded from the default selection and run by name.

**Fixture:**
- Generated from a fixed seed.
- 60, 300, 1,500 and 3,000 issues.
- Worklog counts per issue drawn from 0, 1–20, 21–100 and 5,001+.
- 10, 25, 50 and 100 members.
- Mocked Jira latency of 100, 400 and 1,000 ms on a controlled clock.
- One warm-up run, then 5 samples. Report median and p95 by nearest rank.

**Record, measured separately:**
- Collector serialization bytes and time.
- PostgreSQL write and locked read-back time, plus row size (`pg_column_size`).
- WAL bytes, where `pg_current_wal_lsn` is available.
- Checkpoint count by trigger.
- Requests by phase.
- Slices.
- Memory peak (`tracemalloc`).
- Route completion time.

**Browser paint** is not a backend metric. Measure first verified paint and previous-snapshot paint during refresh in Chromium, in [request counts](../../tests/ui/eng_my_team_request_counts.spec.js).

Keep revision 1's figures labeled synthetic and unreplicated until this harness reproduces them.

### Site probe (P0a–P0d)

**Script:** `scripts/probe_my_team_worklog_batches.py` (Create). The operator runs it against an authorized site. The agent never stores its output in the repository.

**Endpoint allowlist** in read mode, enforced in code. Any other method or path fails before sending:
- `GET /rest/api/3/search/jql`
- `GET /rest/api/3/issue/{id}/worklog`
- `POST /rest/api/3/issue/bulkfetch`

**Write mode** exists only for P0c. It is a separate flag that requires:
- a disposable immutable issue ID;
- a check that the target project is the configured non-production project;
- explicit confirmation at the prompt.

It never retries an ambiguous create, and it removes its own worklogs on exit or on resume after an interruption.

**Input and output:**
- The scoped JQL is read from a file passed by path, or from stdin, never from argv.
- Request traces, response bodies, URLs, exception text and identifiers are suppressed.
- Output is a fixed set of numeric counters and numeric classification codes only. Header names and `RateLimit-Reason` text are mapped to codes.

**Tests:** `tests/test_probe_my_team_worklog_batches.py` (Create) uses mocked HTTP. It fails on an unauthorized method, host or path, a credential source other than the one D3 selects, or any non-numeric output.

The probe parts:

**P0a · Distribution.**
- `N`, plus a histogram of visible worklog counts per issue (0, 1–20, 21–100, 101–4,999, 5,000–10,000) taken from **direct** reads, not from embedded totals.
- The share above any candidate embedded cap.

**P0b · Equivalence.** Every requested issue ID must be accounted for in every path. A missing field, a per-issue error or an incomparable response fails the probe.
- Compare normalized tuple sets (issue ID, worklog ID, author account ID, `started` string, seconds), counts and IDs between:
  - the reconciled `search/jql` batch with the production predicate, fields, paging and `reconcileIssues`;
  - `bulkfetch`;
  - complete direct paging.
- Classify each issue by its direct row count, including 0 and the values at and next to the cap.
- Run on fixtures with restricted logs, as an authorized identity and as an excluded identity, including after a visibility change.
- A count that equals the cap is never enough evidence on its own.

**P0c · Freshness** (separately authorized write mode, disposable issue):
- Make a same-count author replacement (delete one log, add one by another author), a seconds edit, a `started` edit across a quarter boundary, a deletion, a move between two disposable issues, and a visibility restriction.
- Each change is followed by immediate batched and direct reads.
- Run 20 repetitions.
- This informs D4 only. It cannot prove a general guarantee.

**P0d · Quota tier.**
- Under an application-equivalent OAuth identity, record numeric `X-RateLimit-Limit` and `X-RateLimit-Remaining`.
- Record the parsed numeric attributes of `Beta-RateLimit-Policy`.
- Record a `RateLimit-Reason` code if one is seen.
- Record "unknown" when the headers cannot establish the tier.

Record sanitized results in this plan's Outcome.

## Phase 1 · Fixes that keep every guarantee

### T1 · Deterministic enumeration (mitigation)

- **Change.** Enumerate the opening, closing and reconcile searches with `ORDER BY id ASC` instead of `scope.order`, and size requests with the same suffix.
  - The predicate, `proof()` and receipts are unchanged.
  - This mitigates Rank-driven movement only. It does not guarantee discovery of newly eligible issues that sort behind an already consumed cursor; the parent's eventual-consistency boundary stays.
- **Resume.** Progress gains `format: 2`. A scan whose cursors were created under the old ordering restarts its open search batch; committed detail evidence is kept.
- **Tests:**
  - The JQL sent ends with `ORDER BY id ASC` in all three phases.
  - Encoded-byte boundary cases for each phase: an escaped predicate, continuation headroom, and a repeated `reconcileIssues` parameter.
  - `proof()` and receipts are identical before and after the change.
  - An old-format cursor restarts.
- **Live check (P0b run).** On a cross-project fixture where key order and numeric-ID order conflict, verify the effective ordering. If the effective order is by key, record it here. Rank movement is still removed, but key changes and moves remain residual risks.
- **Update** the existing ordering assertion in [test_my_team_worklogs.py](../../tests/test_my_team_worklogs.py) (`test_group_disjunction_order_and_template`).

### T2 · Worklog pagination state machine

Per issue, persisted across slices in that issue's page state:

1. **Continue normally** while the validated end offset is below a consistent `total`, advancing by the rows actually returned.
2. **A page is "apparently terminal"** when the end offset equals `total`. If that page returned as many rows as it requested, or as many as a positive integer `maxResults` echoed by Jira (including a server-reduced value such as 1,000), send one **probe** request at the end offset:
   - **Empty with the same `total`:** a confirmed terminal.
   - **Empty with a different `total`, or a missing `total`:** contradiction. Restart this issue's traversal from offset 0.
   - **Populated:** the `total` contract is broken for this issue. Fail closed with `worklog_total_unreliable` and pause this issue's operation. Never consume those rows into the current pass.
3. **Malformed pagination.** A missing or non-integer echoed `maxResults` is treated as "full". A repeated offset, or a short page that is not terminal, is invalid evidence and restarts the issue from 0.
4. **Multiple pages.** An issue that needs more than one populated page requires two matching complete traversals, each including its terminal probe. The fingerprints cover issue ID, log ID, author, original `started` and seconds.
5. **A changed `total`** between pages of one pass restarts that issue from offset 0, up to the existing 3-attempt limit for that operation.

**Tests:** exact request sequences for 0, 999, 1,000, 1,001, 4,999, 5,000, 5,001 and 10,000 rows. Each runs:
- with an accurate `total`;
- with a page-relative `total`, which must fail closed with no publication;
- with server caps of 1,000 and 5,000, both echoed and not echoed;
- with an insertion, a deletion and a same-count replacement between the passes.

Single-page issues below a full page make no extra request.

### T3 · Admission and progress classes

**T3a · Selected-Team candidate discovery (D7, part 1).**
- **Reuse cached evidence.** In [`_worklog_read`](../../backend/routes/my_team_routes.py), reuse a cached Department candidate set when `team_complete(selected)` holds. Drop the requirement that the whole Department set is `complete`, so another Team's broken or missing ticket no longer blocks this Team's worklogs.
- **Query only the selected Team.** On a cache miss, run a worklog-only discovery for the selected Team. It sends `candidate_jql(project, sprint, [team.key])` with `candidate_fields(capacity field)`, and follows `nextPageToken` until `isLast` with **no page cap**.
  - Reject a repeated, missing or invalid token on a non-final page, and malformed pages, exactly as `search_chunk` does.
  - Usually this is one request.
- **Same selection rules as the Teams view.** Feed the result to `assemble_candidate_set` with a scope containing only the selected Team. Ticket choice (`args['ticket']`, or the first candidate when the state is `ok`) and the `unresolved_name`, `missing_ticket`, `duplicate` and `incomplete` states then match the Teams view exactly.
  - Map these states to their existing roster errors.
  - A Team name too long for one query stays `unresolved_name`.
- **Cache.** Publish the one-Team result in `CANDIDATE_CACHE` under its own key with the existing partition and generation fences.
- **Unchanged.** The Teams-route discovery, including its `PAGE_LIMIT`, and the Join flow.
- **Known bound.** Discovery has no page cap but must finish inside the admission share of one request, so it is time-bound only. At 200 hits per page and 300 ms it fits about 40 pages, roughly 8,000 fuzzy hits for one Team.
  - A discovery that cannot finish raises the specific `candidate_discovery_too_large` error, counted in T3c's admission class, never the generic `roster_unavailable`.
  - Resumable discovery cursors were the rejected option D7(b).
- **Log work uses the same lookup (decided 2026-12-19).** In `_preflight` of [my_team_log_work.py](../../backend/routes/my_team_log_work.py), replace the Department-wide `build_candidate_set` and its `complete` check with the same one-Team discovery.
  - Log work always reads live and never uses the cache.
  - It runs under the existing `log_work` budget and its reserve.
  - It still requires `team_complete(selected)` and an exact match for `args['ticket']`. A missing match stays `log.conflict()`, and an incomplete or failed discovery stays `log.unavailable()`.
  - Unchanged: the proof check, catalog authorization, the live roster check and its `MAX_AUTHORS` limit, `verify_target`, CSRF and `X-Requested-With`, the single dispatch, and never retrying an append.
  - The read and the write now share one discovery function, so they cannot disagree about which ticket is valid.

**T3b · One 20-second deadline with reserves (D7, part 2).**
- Each HTTP request has one outer deadline of 20 seconds and 80 physical attempts. Inside it:
  - Candidate discovery and the scan share what remains after the two reserves below.
  - **Roster reserve:** 2 attempts and 3 seconds for the initial roster reads (capacity ticket and watchers), protected from discovery.
  - **Verification reserve:** 2 attempts and 3 seconds held back from the scan for final roster verification. `verify()` draws only from this reserve.
- Implement this with sub-budgets of one `MyTeamBudget`, never independent budgets, so one request can never take 40 seconds.
- The transport behaviours tied to the literal route name `worklogs` must also cover every sub-budget:
  - redirect suppression;
  - raising `MyTeamRateLimited` with the full `Retry-After`;
  - no 30-second clamp.
- Amend the parent's 80-attempt / 20-second wording to describe these per-request totals and reserves.

**T3c · Progress classes.**
- Progress gains a durable `advanced` counter, which counts committed evidence and not response steps.
- Retry state is kept separately for four classes:
  - consecutive no-progress slices (reset only when `advanced` increases);
  - per-operation failures (`detail:<issue>:<offset>`, `cursor:…`, `departure:…`, reset only by that operation's success);
  - upstream throttling (a deadline, never counted as a failure);
  - admission failures.
- Pause only when a class is exhausted. Persist `paused` and its cause.
- Another tab may resume a paused scan only after an explicit Retry or Refresh.
- Keep `test_retry_backoff_is_bounded_even_as_other_pages_advance`.
- The client counts only real Jira throttle responses towards its throttle limit, never `waiting` progress.

**T3 tests:**
- A selected-Team candidate query needing page 11 and page 41, which completes or raises `candidate_discovery_too_large`. It never raises `roster_unavailable`.
- Another Team in the Department with a missing or duplicate ticket does not block the selected Team's worklogs.
- The one-Team selection equals the Teams view's selection for the same fixtures, including explicit-ticket, duplicate, missing and unresolved cases.
- Discovery that would use the whole budget leaves the roster reserve intact.
- No worklog request takes longer than 20 seconds.
- Log work succeeds while another Team has a broken ticket.
- Log work makes no cache read for discovery.
- A ticket missing from the selected Team's discovery returns conflict, and a failed discovery returns unavailable.
- The append is still dispatched exactly once and never retried.
- Assert in [test_my_team_log_work.py](../../tests/test_my_team_log_work.py) that the proof, CSRF and target checks still run, and that the read and the write select the same ticket for the same fixtures.
- A cold candidate cache on every worker.
- Slow enumeration.
- An OAuth refresh during admission.
- Budget exhaustion immediately before final verification, where the reserve must still verify.
- Four no-progress slices spaced apart, which finish.
- Four consecutive no-progress slices, which pause.
- Repeated throttles followed by recovery.
- A finite scan longer than ten minutes with cold workers.

### T4 · Checkpoint policy (D1) with fencing

**Flush triggers.** Using a monotonic clock, the coordinator flushes when state is dirty and either condition holds:
- 2 seconds have passed since the last durable flush;
- a mandatory boundary is reached. The mandatory boundaries are:
  - a phase change;
  - the end of a search page;
  - an omission result;
  - a cursor rewind;
  - a deletion-feed page;
  - a target recheck;
  - before an error is raised;
  - before the slice returns.

**Maximum replay** after a crash is the accepted evidence of the last 2 seconds plus the requests then in flight. Write frequency is at most one time-based flush every 2 seconds, plus one per mandatory boundary. Both figures are measured in P0e.

**Fencing.** Every flush and publication compares the owner lease, lease epoch, generation, expected `step` and the target revisions read at claim time, in one short transaction. `_locked(session, key, lease, generation, step)` replaces the lease-only check. A mismatch discards the in-memory batch and returns `worklog_superseded`.

**Lease.** Renewal is independent of flush frequency: a short renewal transaction at least every 20 seconds, with no lock held during Jira I/O.

**Failure handling.** Failure during serialization or during the PostgreSQL transaction leaves the previous durable state untouched. The batch is replayed.

**Tests:**
- Slow requests spanning several flush deadlines.
- Serialization failure and transaction failure.
- A crash before and after commit, replaying overflow fingerprints, excluded log IDs, receipt evidence, dirty rechecks and moved-log recovery without double counting.
- Same-generation takeover after lease expiry.
- A count of serialized bytes and full-row read-back bytes for every trigger.

### T5 · Pipelined coordinator and physical concurrency

**Single coordinator.**
- Each slice has one coordinator thread that owns every durable mutation.
- It keeps an in-memory set of in-flight issue reservations, separate from the durable queue, so no issue is submitted twice.
- Each issue cursor has at most one outstanding page.
- At most 2 reads per scan are in flight. The next issue starts as soon as either read finishes (`FIRST_COMPLETED`).

**Isolation.** Each completed read is validated into its own staging copy and joins the accepted batch only when valid. A failed peer never mutates the accepted batch.

**Denial precedence.**
- The slice ends only after every in-flight request has finished. Its futures are never cancelled.
- If any request returned 401 or 403, denial wins over a deadline or a throttle, even when the denial arrived after them.
- The accepted batch is discarded on denial and flushed otherwise.

**Socket lifetime.**
- Every request's connect and read timeouts are clamped to the remaining outer deadline.
- The lease is 60 seconds, more than 20 seconds plus the 5-second connect cap plus a margin, so a lease cannot expire while its owner can still hold a live socket.
- The same rule applies to candidate and roster calls: `run_bounded` must wait for completion within the outer deadline instead of cancelling and returning.

**Pool.** Size `POOL` for the per-scan limit times the expected concurrent scans per process (start at 8). Measure queue wait.

**Tests** (with real database workers and controlled delayed sockets):
- Peak **live** Jira requests across workers and processes is at most 2 per scan.
- Lease expiry while a socket is held.
- A 403 and a 429 arriving together, in both orders.
- A late save during a slice.
- Checkpoint failure.
- A crash before and after commit.
- One slow read does not block the next issue.
- Three concurrent scans in one process all advance, with bounded queue wait.

### T6 · Joining another tab's work

There are two distinct states, and a joining request never sends a Jira request.

| State | Behaviour |
| --- | --- |
| **Admission pending**: an admission lease is held and no verified roster binding exists for this request | `200` with `version: 2` and `scanState: "admitting"`. No snapshot, no write proof, no roster IDs, no continuation, `retryAfterSeconds: 1`. The hook polls without counting a throttle and validates this explicit shape. |
| **Verified scan running** | The joining request performs its own live admission: authentication context, identity epoch, grants, configuration stamp, capacity ticket ID and key, and the roster role map. It then requires an exact match with the scan row's key. Only then does it return the scan's monotonic progress, a continuation signed against the scan key, generation and step, and the prior snapshot if that is still authorized. |

- **Mismatch.** A mismatch (changed roster, a different ticket, a reconnect under the same connection ID, revoked access) ends the join with the matching existing error and invalidation.
- **Taking ownership.** The joiner takes over only after the owner's lease is released or expires.
- **Receipts.** Supplied receipts hide the snapshot, as today.
- **Denial.** Denial in either tab invalidates the viewer partition, and the other tab clears on its next response.

**Tests:**
- Replace the `worklog_busy` expectation in [test_my_team_worklogs.py](../../tests/test_my_team_worklogs.py) with the cases below.
- First admission.
- Changed roster.
- A different ticket.
- A reconnect under the same connection ID.
- Revoked access.
- A mismatched continuation.
- A pending receipt.
- Owner death.
- Completion between two polls.
- A trap that fails on any Jira call from the joining request.
- A two-browser Chromium test against the real backend and PostgreSQL. Independent mocks are not acceptable here.

### T7 · Automatic first scan, then manual refresh (D2)

**What may start a scan.**

| Trigger | Starts a scan? |
| --- | --- |
| The worklog read key opens: view entered, scope switched, roster reloaded, with no authorized snapshot | Yes, automatically |
| The existing **Refresh tasks and sprints from Jira** button (the forced read nonce) | Yes. No new control is added. |
| A successful Log work save (`finish` → `run(true)`) | Yes, as a consequence of the user's own write |
| The 30-second recheck after an uncertain save | Yes. It is a safety path tied to the user's write. |
| A cohort conflict needing one re-admission | Yes, once per scope, as today |
| Snapshot expiry, tab visibility return, a Teams payload settling again ("followed"), an aging cache hit (`refreshNeeded`) | **No** |

- **Continuing a scan.** Slices of a scan that has already started keep running automatically until the scan completes, waits or pauses. A continuation is not a new scan.
- **Joining.** A tab that opens while another tab's scan runs joins it (T6).

**Access recheck without a scan.**
- A visibility return or a Teams re-settle with a still-valid snapshot rechecks admission and serves the snapshot. It must never start a scan.
- Add a read selector `check=1` to GET `/api/my-team/worklogs`. It runs admission and roster checks and serves an authorized snapshot. If none exists it returns `scanState: "idle"` with no snapshot, and it never claims a generation.
- `check` is rejected together with `refresh` or `continuation`.
- Server-side expiry decides, so client clock skew cannot start a scan.

**Expiry.**
- Values clear on their own timer, independent of any scan state, including during waiting, paused, cooldown or a held response.
- After expiry the status area shows "Logged SP expired at [time]" in the existing status line and points to the existing Refresh button. No zero is shown, and no automatic scan starts.
- The 30-second uncertain-save expiry is unchanged.
- The observation interval keeps its current meaning. Admission time and opening-enumeration time are reported only in the P0e timings.

**Removed.**
- The client expiry rescan.
- The visibility rescan.
- The `refreshNeeded` background start, both client and server. `refreshNeeded` is removed from the response and the validator.
- Rescans on the "followed" path for worklogs. Other My Team reads keep their own triggers.

**Tests** (fake clock, at 1 ms before, exactly at, and 1 ms after expiry):
- The first open scans exactly once.
- Expiry clears the values and sends no request.
- A visibility return with a valid snapshot sends one `check` read and no Jira worklog request.
- After expiry, a visibility return sends no scan.
- A Teams re-settle sends no scan.
- Refresh starts exactly one scan, and a second click joins it.
- Log work and the uncertain recheck each start one scan.
- Two tabs.
- A scope switch.
- Denial while values are visible.
- Server-side `check` never claims a generation, including with a valid continuation present.

**Analytics.** The Refresh and Log work calls keep their existing tracked call sites, and no event is added. Record in [analytics](../README_ANALYTICS.md) that `check` reads are untracked, if the source guard requires it.

### T8 · Quota-aware throttling

**Pause keys.**
- App-global: `RateLimit-Reason: jira-quota-global-based`.
- Per tenant: `jira-quota-tenant-based`, keyed by cloud ID.
- Burst (`jira-burst-based`), per endpoint and tenant.
- An unknown or missing reason is treated as burst, using the parsed `Retry-After` (seconds or HTTP-date), with a 1-second minimum.

**Deadline merge.** Each key stores the **maximum** deadline seen. A shorter 429 never shortens a longer pause.

**Enforcement.**
- The pause is checked immediately before every physical dispatch in `CountingSession._prepare`, including retries, candidate calls and roster calls, not only at admission.
- Process-wide enforcement comes first. Cross-worker persistence needs D8.

**Request accounting.** Count requests per phase (search, detail, probe, reconcile, omission, roster, candidate, deletion). Log the counts as numbers only when a scan completes.

**Tests:**
- Two processes, each with D8 and without it.
- Three viewers on two tenants.
- Competing 429s.
- A reload and a manual refresh against a 120-second delay.
- Missing headers.
- HTTP-date parsing.
- A burst 429 on one endpoint does not pause another.
- Extend [transport tests](../../tests/test_my_team_transport.py).

## Phase 2 · Gated changes

### G1 · Batched worklog reads (D4)

Disabled until its gates pass.

**Read path.**
- After enumeration, read worklogs in batches of up to 50 IDs: `search/jql` with `(predicate) AND id in (batch)`, the same `reconcileIssues` list on every page, and the scope fields plus `worklog`.
- Every requested ID must be accounted for. A missing ID goes through the existing omission check.

**Acceptance.**
- The embedded list is accepted only under a rule that P0a–P0c justify. That rule must reject:
  - a cap-equal count as sufficient on its own;
  - any response whose shape is consistent with truncation;
  - any issue class P0b or P0c found unreliable.
- Everything else falls back to direct paging under T2.
- A partially successful batch keeps its valid issues and falls back for the rest.

**One shared evidence validator and aggregation path** for both read modes. It must preserve:
- immutable requested IDs;
- Team-batch membership and key uniqueness;
- conflicting-duplicate and warning rejection;
- moved-log detection;
- closing membership;
- the complete target-revision contract.

Every issue in `state['targets']` (reserved, pending, uncertain or revised) keeps unfiltered direct reads.

**Behaviour in other cases:**
- Closing additions and changed issues are read through the same batched path.
- A forced refresh may use batched reads only if D4 says so explicitly.
- Fresh batched reads do not replace reconciliation of known IDs; that reconciliation still runs.

**Estimate** (1,000 issues, 300 ms, collector only): about 90 requests and 19.5 s at 5% fallback, or about 540 requests and 87 s at 50% fallback.

**Tests:**
- Differential tests against **independent expected ledgers** computed by test code, never by the shared validator.
- Overflow at cap + 1.
- Malformed embedded data.
- A missing ID.
- A moved log.
- A restricted log.
- A same-count replacement.
- An identical reconcile list on every page.

### G2 · Concurrency 6 under a limiter (D5)

**Limiter.**
- Per tenant and endpoint family. Capacity 6, refill rate set from P0d (default 10 per second).
- First-in-first-out queue with a maximum wait of 5 seconds, after which the slice yields.
- Fairness: round-robin across scans, so no scan waits more than one full rotation.
- Queued requests are cancelled when their slice ends.
- Live sockets are counted separately from tokens.

**Backoff.** A burst 429 halves that scan's in-flight limit (minimum 1). The limit recovers by one for each 30 seconds without a 429.

**Tests:**
- Peak live sockets.
- Fairness with three viewers.
- Recovery after repeated halving.
- Integer rounding.

### G3 · Evidence storage and progress format v2 (D6)

**Field lifecycle.** Every collector field has a defined durable home:

| Field | v2 location |
| --- | --- |
| `entries`, `logIds`, issue-level `receipts` | One row per issue in `my_team_worklog_scan_issues`, replaced in place on recheck and deleted on departure |
| `pages` (offset, total, fingerprints, previous pass, attempts, partial entries) | A per-issue in-progress row, written once per page |
| `issues` / `membership` / `closing` | Per-issue membership rows with a phase tag |
| `queue` | Not stored. Derived from membership rows without evidence, plus a bounded cursor (the last ID claimed). |
| `batches` (token digests, rows), `reconcile`, `omissions`, `departed`, `dirty`, `targets`, `revisions`, `known`, `retryCounts`, `deletions`, counters, `scanStartedAt`, `observedAt` | A small progress JSON with bounded lists only. Search-batch rows go to membership rows. |

**Keys and fencing.**
- Primary key: `(scan_key, generation, issue_id, kind)`.
- Every write and delete compares the lease epoch, generation and expected revision through the parent row, in the same transaction.
- A same-generation takeover fences the old owner by its lease epoch.

**Publication** aggregates from the rows under the existing snapshot lock, then deletes the rows of that generation.

**Cleanup.** Rows of superseded, abandoned or invalidated generations are deleted in bounded batches, as part of the existing expired-row cleanup.

**Write-cost target.** Bytes written per scan, counting all persisted state, are at most `4 ×` the final evidence size on 300, 1,500 and 3,000 issues, and on one issue with 10 overflow pages. Measure before claiming the target.

**Rollout and downgrade.**
- The progress format is versioned.
- A v1 scan in progress restarts as a new generation. Completed v1 snapshots stay valid until they expire.
- Workers are drained before downgrade. Pending write targets are preserved.
- Downgrade first sets every active scan's progress to null (a restart), then drops the table.

**Migration** from `20261218_0025`. Update these head pins:
- [test_planning_inclusion.py:285](../../tests/test_planning_inclusion.py)
- [test_remove_user_api_token_migration.py:22](../../tests/test_remove_user_api_token_migration.py)
- [test_review_adoption_migration.py:34](../../tests/test_review_adoption_migration.py)
- [test_sprint_review_postgresql.py:38](../../tests/test_sprint_review_postgresql.py)
- [db_oauth_server.py:29](../../tests/fixtures/db_oauth_server.py)

Keep the historical assertion at [test_db_migrations.py:111](../../tests/test_db_migrations.py).

**Migration tests:**
- Populated upgrade, downgrade and re-upgrade.
- Metadata parity.
- Cascade.
- Rollback.
- An old worker writing after the upgrade.

## State-transition acceptance

Verify each transition with real database state and assertions on what the browser shows.

| Transition | Required assertion |
| --- | --- |
| Cold start → running | No provisional member, Team, ticket, bar or sort value |
| Running → next slice | Resumes from committed evidence with no duplicate counting |
| Running → waiting | The durable deadline holds across workers, refresh and reload |
| Waiting → paused | Only exhaustion of a failure class pauses, and a recovery action is shown |
| Paused → Retry | The outstanding operation resumes without losing verified pages |
| Complete → user Refresh | One new generation starts, and prior authorized values stay until expiry |
| Complete → expiry, idle | Values clear, and no scan or Jira request follows until the user acts |
| Refresh → expiry | Values clear regardless of network completion |
| Scope or roster change | Old work aborts, values clear, delayed responses are rejected, and A→B→A does not bring back the old scan |
| Access loss | Values clear immediately, and later progress responses cannot restore old evidence |
| Two tabs → owner exits | One coordinated continuation, with no overlapping sockets |
| Restart or token rotation | The admitted generation resumes. A reconnect or a grant change invalidates it. |
| Concurrent save → publication | Only affected targets are rechecked, and unresolved receipts are kept |

## Forbidden regressions

- No change to eligibility, the scope predicate, the quarter window, author attribution, roster rules or the conversion constant.
- No published total from an unverified scan, and no zero without a completed read.
- No sharing of evidence across viewers, connections, scopes or generations.
- None of the following counts as completeness evidence:
  - worklog JQL;
  - change feeds;
  - any embedded data, except under an accepted G1 rule.
- No Jira write in any read path. The probe writes only in P0c's separately authorized mode.
- No raw Jira payloads, comments, tokens or diagnostic identifiers stored in the database, logs, tests or this plan.
  - The parent's approved viewer-scoped display fields, including issue keys in snapshots, are allowed.
  - Committed fixtures use synthetic keys only.
- Sticky headings, sorting, expanded rows and Log work behaviour stay unchanged.

## Files in scope

**Backend:**
- [`my_team_worklogs.py`](../../backend/services/my_team_worklogs.py)
- [`my_team_snapshot_reads.py`](../../backend/services/my_team_snapshot_reads.py)
- [`my_team_snapshot_store.py`](../../backend/services/my_team_snapshot_store.py)
- [`my_team_transport.py`](../../backend/services/my_team_transport.py)
- [`my_team.py`](../../backend/services/my_team.py), for T3a only: a one-Team scope for `assemble_candidate_set`, and token pagination with no page cap for the worklog discovery only
- [`my_team_routes.py`](../../backend/routes/my_team_routes.py)
- [`my_team_log_work.py`](../../backend/routes/my_team_log_work.py), for the T3a discovery in `_preflight` only
- [`models.py`](../../backend/db/models.py) and a new revision, for G3 and D8 only

**Frontend:**
- [`useMyTeamWorklogs.js`](../../frontend/src/myTeam/useMyTeamWorklogs.js)
- [`myTeamWorklogs.js`](../../frontend/src/myTeam/myTeamWorklogs.js), for response validation of the T6 `admitting` and T7 `idle` states and removal of `refreshNeeded`
- [`myTeamApi.js`](../../frontend/src/api/myTeamApi.js), for the T7 `check` selector
- [`useMyTeamTasks.js`](../../frontend/src/myTeam/useMyTeamTasks.js), only to pass the trigger reason (open, forced or followed) to the worklog run. Other reads are unchanged.

**Tests:**
- `test_my_team_scan.py`
- `test_my_team_worklogs.py`
- `test_my_team_snapshot_store.py`
- `test_my_team_transport.py`
- `test_my_team_routes.py`
- `test_my_team_roles.py`
- `test_my_team_log_work.py`
- `test_my_team_worklogs.js`
- `test_my_team_capacity_bars.js`
- `test_analytics_source_guards.js`
- `ui/eng_my_team_worklogs.spec.js`
- `ui/eng_my_team_request_counts.spec.js`
- the head-pin modules listed under G3
- `test_db_migrations.py`
- New: `test_my_team_worklog_benchmarks.py`, `test_probe_my_team_worklog_batches.py`

**Scripts:** `scripts/probe_my_team_worklog_batches.py` (Create).

**Docs:**
- this plan;
- the parent plan;
- the [plan index](README.md);
- the [feature guide](../features/my-team.md);
- the [ontology](../ontology.md), touched section only, never line 3;
- [TODO](../TODO.md);
- [analytics](../README_ANALYTICS.md);
- the [design-system map](../design-system.md), if the `admitting` status or the refresh indicator changes.

**Ledger:** `scripts/extraction_lint/owner_budgets.json`, only if a registered file exceeds its ceiling.

## Verification

**Backend** (isolated runner):

```bash
.venv/bin/python tests/run_isolated_runtime_tests.py tests.test_my_team_scan tests.test_my_team_worklogs tests.test_my_team_snapshot_store tests.test_my_team_transport tests.test_my_team_log_work tests.test_my_team_routes tests.test_my_team_roles
```

For G3 and D8, add:

```bash
.venv/bin/python tests/run_isolated_runtime_tests.py tests.test_db_migrations tests.test_planning_inclusion tests.test_remove_user_api_token_migration tests.test_review_adoption_migration tests.test_sprint_review_postgresql
```

**Frontend** (Node 20):

```bash
npm run build
```

```bash
node --test tests/test_my_team_worklogs.js tests/test_my_team_capacity_bars.js tests/test_analytics_source_guards.js
```

```bash
npm run test:frontend:ui -- eng_my_team_worklogs.spec.js
```

```bash
npm run test:frontend:ui -- eng_my_team_request_counts.spec.js
```

**Documentation:**

```bash
.venv/bin/python tests/run_isolated_runtime_tests.py tests.test_agents_md_learnings tests.test_codebase_structure_budgets
```

**Negative assertions:**
- Trap `jira_server.current_jira_request` on reads.
- Require the admitted viewer context on `current_jira_get` and `current_jira_search`.
- Reject a missing authentication context and any service-credential fallback.
- Reject continuation reuse across workspaces and across scopes.

**Scenario exclusion.** Scenario-specific suites are excluded from focused checks: the read hook is consumed only by [useMyTeamShell.js](../../frontend/src/myTeam/useMyTeamShell.js), and nothing here touches Scenario or shared sticky geometry. This does not narrow the full publication suite, and it does not exempt shared transport or migration consumers.

**Benchmarks.** Repeat P0e after Phase 1 and after each Phase 2 item on identical fixtures. Report measured and estimated values separately, and recalculate the request formulas after T2 and T3.

## Order of work and completion

1. P0e.
2. T1, T2, T3c, T5.
3. T3a and T3b.
4. T4 together with the T5 coordinator.
5. T6, then T7.
6. T8.
7. P0a, P0b and P0d once D3 is recorded. P0c only with separate authorization.
8. G3, G1 and G2, each only once its gate passes.
9. Before finalizing:
   - update the parent plan's sections on retrieval, progress, PostgreSQL and the read contract for D1, D2, D7 and T3b budgets, T6 joining, T8 cooldowns, and D4, D5 and D6 if they are decided;
   - update the feature guide, the ontology's `Verified on` date, TODO, the analytics allowlist decision, the design-system map where applicable, and every link affected by renames;
   - record measured results here.
10. Rename to `DONE-*` only for the work actually delivered. If Phase 2 items remain deferred, move them to a `FUTURE-*` plan, or record them in the `DONE-*` status note and TODO. Never mark a gated capability as delivered.
