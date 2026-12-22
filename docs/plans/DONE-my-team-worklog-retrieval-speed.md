# My Team · Faster verified Logged SP retrieval

> **Status:** Done, revision 4 (2026-12-21). T6 and T7 shipped in #394. Browser coverage followed in #401. Operator measurements and documentation for [#398](https://github.com/Juce-me/jira-execution-planner/issues/398) completed on `docs/398-my-team-scan-evidence`. Neither T2 nor D7 part 1 met its threshold. T1 and quota work remain [deferred](../TODO.md). P0e, T3, T4 fencing, G1 and G3 remain obsolete. Superseded on 2026-12-22 (operator): manual Refresh no longer reads every listed ticket (D9), and detail reads run 12 at a time instead of 6; [My Team](../features/my-team.md#routes-and-data) is current.

## Outcome and current accuracy

[Live measurements from #399](DONE-my-team-worklog-snapshots.md#live-observations-on-2026-12-20) cover seven first Team opens, three repeat loads and three exact refreshes. The [independent comparison](DONE-my-team-worklog-snapshots.md#independent-jira-reconciliation) found a maximum of 43 visible entries per ticket in one Department. The [#398 scale results](#scale-results-for-398) extend coverage to 383 tickets across all 13 Teams in both configured Departments for the measured Sprint.

**Post-T7 cold switch, 2026-12-21 (#398, operator-run on `be87f0f2`, first Department).** Firefox recorded one worklogs GET (200) in 4.28 s. The displayed checked interval was 3 s at whole-second precision. Server-Timing reported 4,254 ms total. Phase durations in ms were admit 79, scope 31, candidate 0, roster 266, claim 21, advance 3,377 and verify 347, each called once. Three checkpoint writes took 93 ms within the collection timing. The rounded candidate duration cannot establish chunk count.

| Same-Team diagnostic (10 members) | Listed | Read | Collector requests | Seconds |
| --- | ---: | ---: | ---: | ---: |
| Author discovery | 231 | 35 | 42 | 2.8 |
| Exact | 231 | 231 | 237 | 8.7 |

Both runs credited the same 35 tickets with no one-sided matches. Per-member and Team seconds matched. The narrowed diagnostic took 5.9 s less and used 195 fewer requests in this pair. Its 2.8 s in-memory run and the route’s 3.377 s advance were separate observations. The diagnostic excludes admission and durable checkpoint writes. No Jira request count was inferred for the browser scan.

The [snapshot contract](DONE-my-team-worklog-snapshots.md) reflects batching, author discovery, admission and manual Refresh. Earlier estimates and the revision 4 task review below describe the pre-closeout state. The measured decisions here supersede those task statuses.

**Measured on 2026-12-19** on the operator's local server against live Jira. The Firefox network panel recorded one cold Team switch for the same Team, with 230 eligible issues. Only request durations were recorded, no Jira data.

| | Before (2 reads in lockstep pairs) | After T5 (6 reads in flight) |
| --- | --- | --- |
| `worklogs` requests (slices) | 5: 0.46, 9.08, 8.39, 8.49, 2.23 s | 4: 4.31, 3.67, 3.58, 4.27 s |
| Sum of `worklogs` durations | 28.6 s | 15.8 s |
| Checked interval (first worklog read to completion) | 27.9 and 32.5 s (two scans, read from the snapshot table) | 14 s (shown in the UI) |
| Throttled responses | none | none (all 200) |

- **Result:** load time fell by about 45%, not by the estimated two thirds.
- **Remaining time:** a derived split, not a measured one. Each slice reads about 76 issues at an average of about 0.26 s per read with 6 in flight, which accounts for about 10 s for 230 issues. The other 4–6 s are serial search pages (3 opening and 3 closing) and the two roster reads that every slice repeats.
- **Evidence for B (skipping issues with no logged time), measured 2026-12-19.** These counts come from the last scan's own direct reads (`progress.logIds`, read-only, aggregates only) for 224 issues:
  - 71 issues had no worklogs inside the quarter window;
  - 149 had 1–20 worklogs, 4 had more than 20, and the largest had 43;
  - 35 had worklogs from roster members.
- **What that means for B.** A `timespent > 0` filter can skip at most those 71 issues (32% of reads, about 3 s), and fewer if they hold older logs. A read-only count of `timespent` was attempted with the Basic service account, which could see none of the issues, so that number was not obtained.

- **Baseline:** the snapshot implementation is committed at `5d92cff2` and `5d26cf8d`.
- **Verification for #398.** At `be87f0f24396689e31fa553a9aa2b92bb1c13195`, the Node 20 build succeeded and 174 isolated tests, 73 frontend tests and 45 Chromium cases passed. The browser cases covered concurrent admission, tab return and explicit exact Refresh. A separate synthetic test verified the temporary all-date probe. The probes were removed after measurement. No application or analytics behavior changed.

## Goal

Show every eligible member's verified Logged SP for the selected Team sooner, with fewer Jira requests, without changing what is counted.

**What stays as the parent plan approved it:**
- Department and physical Sprint scope.
- Calendar-quarter boundaries in each log's supplied offset.
- Direct worklogs on eligible planning tickets, including contributions to other Teams' tickets.
- Credit by author account ID and the existing roster eligibility.
- Counting the worklogs Jira returns to the signed-in viewer.
- Integer-second sums before converting at 288,000 seconds per SP.
- No partial totals, estimates or unverified zeroes.
- Viewer-specific reuse for at most five minutes (30 seconds after an uncertain save).
- Clearing values on known denial.

**One parent rule changes, by decision D2:** the background refresh after one minute and the expiry and tab-return rescans are removed. The first scan is automatic. After that, the user starts scans.

**Log work is unchanged.** It writes one worklog on one ticket with one POST, and this plan does not touch the write.

## Evidence summary

### Request cost per scan

For one Team batch, the stable direct-read count is `N + 2S + R + 2L + 2 + C`:

| Term | Meaning |
| --- | --- |
| `N` | Eligible issues, one worklog read each (single-page issues) |
| `2S` | Opening and closing search passes, `S = ⌈N/100⌉` pages each |
| `R` | Reconcile requests on a repeat scan with known IDs, `⌈N/50⌉`, otherwise 0 |
| `2L` | The two roster reads (capacity ticket and watchers) in each of `L` route slices |
| `2` | The final roster verification (`verify()` in [`_worklog_read`](../../backend/routes/my_team_routes.py)) |
| `C` | Candidate searches, authentication and other admission requests |

[The scan test](../../tests/test_my_team_scan.py) pins only the collector term, `N + 2S`. `N` dominates. The measured counts above distinguish exact and narrowed reads.

### Checkpoint cost (measured, synthetic)

Each checkpoint rewrites the whole `progress` JSON (`checkpoint` in [snapshot reads](../../backend/services/my_team_snapshot_reads.py)). The column type is `json`, and `_locked` reads the full row back under a lock. Checkpoints run after every issue and every search page (`_details` and `advance` in the [collector](../../backend/services/my_team_worklogs.py)). The total bytes written therefore grow with the square of the issue count.

One synthetic serialization-only run on 2026-12-19 drove the real `advance()` over single-page issues with 26 authors:

| Issues | Checkpoints | Final state | Serialized in total | Serialization time |
| --- | --- | --- | --- | --- |
| 1,000 | about 1,025 | 1.0–2.8 MB | 0.53–1.44 GB | 1.8–4.3 s |
| 3,000 | about 3,065 | 3.1–8.4 MB | 4.8–12.9 GB | 16–39 s |

These issue counts are test sizes, not the site's size. PostgreSQL write time, WAL and the read-back were not measured separately; live `Server-Timing` later measured checkpoint writes at 0.27 s per scan after batching.

### Refresh triggers before T7

T7 removed all of these; they are kept as the evidence for D2. Automatic scans started from four places:
- **The read key opening:** `useMyTeamReadTrigger` in [useMyTeamTasks.js](../../frontend/src/myTeam/useMyTeamTasks.js).
- **A Teams payload settling again:** the trigger's "followed" path.
- **The tab becoming visible again:** the `visibilitychange` handler in the [read hook](../../frontend/src/myTeam/useMyTeamWorklogs.js).
- **The snapshot expiring while the tab is visible:** the read hook's expiry effect.

A repeat visit to a snapshot older than one minute also starts a background scan (`refreshNeeded`, `REFRESH_AFTER` in snapshot reads). So an idle visible tab rescans for as long as it stays open: one scan every five minutes plus the scan's duration. D2 limits scans to the first open and to user actions.

### Code behaviour that slows or stalls a scan

| Behaviour | Evidence |
| --- | --- |
| Detail reads ran in lockstep pairs, so one slow read held the next issue (fixed by T5) | `_details` submitted two reads and waited for both. The process-wide `POOL` had 4 workers. |
| A second tab cannot follow a running scan | `admission()` returns `429 worklog_busy` with `retry_after=1`. The client stops on the fourth consecutive 429 (`++throttles > 3`). |
| One budget for everything in a slice | Candidate rebuild, roster reads, the scan and the final `verify()` share one `MyTeamBudget('worklogs')` of 80 attempts and 20 seconds (`ATTEMPT_LIMITS` in [transport](../../backend/services/my_team_transport.py)). |
| Phase-keyed failures accumulate | A budget failure without an operation is counted under the phase name. `retryCounts[phase]` is cleared only after a search page (`advance`). After three such failures in the details phase the scan pauses, even if many issues advanced in between. |
| Checkpoints are fenced by lease only | `_locked` compares the lease and its expiry, not the generation or step. This is safe with per-issue checkpoints, but not once D1 batches writes. |
| Search order follows the base JQL | Enumeration uses `scope.order` (such as Rank). An issue that changes rank between pages can move across a page boundary. This is a theoretical gap that has not been observed. |

### Jira facts this plan relies on

- **Issue search** (`GET /rest/api/3/search/jql`, [docs](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-search/)):
  - pages with `nextPageToken` and `isLast`;
  - results are eventually consistent;
  - `reconcileIssues` takes at most 50 IDs.
- **Issue worklogs** (`GET /rest/api/3/issue/{id}/worklog`, [docs](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-worklogs/)):
  - uses `startAt` paging;
  - `maxResults` defaults to 5,000;
  - takes `startedAfter` and `startedBefore`.
- **Worklog visibility:** Jira returns only the worklogs the viewer may see. The approved scope counts exactly those, so this is the defined behaviour, not a risk to plan for.
- **`ORDER BY id`:** [JRACLOUD-79320](https://jira.atlassian.com/browse/JRACLOUD-79320) reports that it sorts by issue key rather than numeric ID. The report was closed as "Timed out" and is unconfirmed either way.
- **Rate limiting:** the existing 429 and `Retry-After` handling in transport is kept. This plan adds no quota machinery (see [Deferred](#deferred-until-evidence-exists)).

## Revision 3 corrections

Revision 2 planned work for failure modes it had not shown to exist. Each item below was checked against the code on 2026-12-19.

| Revision 2 statement or work | Finding | Revision 3 |
| --- | --- | --- |
| A failed candidate search for **other** Teams blocks the selected Team's worklogs and Log work (T3a) | `assemble_candidate_set` puts up to 20 Team names in one request (`MAX_CHUNK_NAMES` in [my_team.py](../../backend/services/my_team.py)). In a Department with 20 or fewer Teams and short names, the selected Team is in the same request, so there is no separate "other Teams" search to fail. | D7 part 1 reopened. P0a counts the chunks per Department. |
| The candidate-search page cap is a live risk ("page 11", "page 41", "roughly 8,000 fuzzy hits", "the historical 40-page failure") | `candidate_jql` is an exact-phrase match on `"Team info <quarter>"` plus Team names. It returns about one ticket per Team. The cap is 10 pages of 200. The historical failure was the separate `DETAIL_PAGES = 40` detail limit. | Removed |
| Restricted worklogs and visibility changes need probes, excluded-identity fixtures and tests (P0b, P0c, G1) | The scope counts worklogs visible to the viewer. Nothing indicates that the site uses worklog visibility restrictions. | Removed |
| Requests-per-hour table at 1,000 issues, 300 ms latency and 197 s per scan | These were assumptions, and revision 2 itself attributed the 1,048 requests and 197 s to assumptions. | Removed. Formula only. |
| Quota pause keys (T8), cross-worker pauses (D8), a limiter with 6-way concurrency (G2, D5, "10 per second", "pool 8") | Built on the assumed scale. No 429 from this feature has been observed. | Deferred |
| A pagination state machine with tests up to 10,000 worklogs per issue (T2) | The schema wording about `total` is real, but planning tickets with thousands of worklogs have not been seen. | Reduced to a conditional item gated on P0a |
| Batched embedded reads, probes and an evidence-row migration (G1, G3, P0b–P0d, D3–D6) | Only worth having if the per-issue cost stays high after Phase 1 | Deferred |
| The Goal kept "manual and background refresh" | This contradicted D2. | Goal corrected |
| "JRACLOUD-79320 confirmed" | The ticket was closed as "Timed out". | Corrected |
| "Every finding is accepted" | Review findings were accepted wholesale, which brought in several of the items above. | Findings now stand only on code or measured evidence |

**Not changed by these corrections.** The roster watcher read really does need Jira's "View voters and watchers" permission, and the parent already handles it as `roster_restricted`.

## Revision 4 validation

Each open task was re-checked on 2026-12-19 against the current code and these measurements: the 230-ticket Team scans in one request of about 5 s, checkpoint writes take 0.27 s, and no slice came near its deadline.

| Task | Verdict | Reason |
| --- | --- | --- |
| T7 | Needed | Operator decision. It removes the automatic rescans and changes D9's accepted risk (see D9). |
| T6 | Needed, reduced | A second tab during a scan gets `429 worklog_busy` from the admission gate; the client retries each second and fails after four tries, while a slice still takes 3–5 s. |
| P0a | Needed, reduced | The only evidence for T2 and D7 part 1; so far one Team is measured. |
| Final documentation | Needed | The parent plan, feature guide and ontology do not describe batching, D9 or T7. |
| P0e | Obsolete | It was a baseline before the fixes; live `Server-Timing` replaced it. |
| T3 | Obsolete | `can_submit` already keeps two attempts, and the 15 s scan deadline inside the 20 s budget leaves at least 5 s for verify; no slice came near either limit and no stall loop was observed. |
| T4 fencing | Obsolete | Each slice holds a random lease and `_locked` refuses a superseded or expired one (`test_stale_worker_cannot_publish_after_invalidation`); each checkpoint is one transaction. |
| G1, G3 (deferred) | Obsolete | After D9 a scan makes about 35 reads, and checkpoints take 0.27 s; neither is a bottleneck. |
| T1 | Deferred | No missed or duplicate ticket was observed, and the closing listing with reconciliation would catch one. |
| T2, D7 part 1 | Conditional on P0a | The largest worklog list seen is 43; the candidate lookup costs 0–476 ms, only on a Team switch. |

## Decisions

| ID | Decision | State |
| --- | --- | --- |
| D1 | Batch checkpoints under the T4 flush policy. A crash replays only reads that are safe to repeat. | **Approved 2026-12-19; implemented** as at most one write per second (T4 fencing obsolete). |
| D2 | The first scan is automatic. After that, a scan runs only when the user requests it, by Refresh or a Log work save. No expiry, visibility, Teams-settle or aging-cache scans. | **Decided 2026-12-19; reaffirmed** over D9's automatic refresh (T7 as planned). |
| D7 part 1 | Selected-Team-only candidate discovery, also used by Log work. | **Closed 2026-12-21.** Both Departments fit one chunk. Retain the current lookup. |
| D7 part 2 | One 20-second deadline per request, with a 2-attempt, 3-second roster reserve and verification reserve (T3). | **Decided 2026-12-19; obsolete** in revision 4: the existing limits already cover it (see T3). |
| D9 | Author discovery chooses which listed tickets are read in automatic scans; manual Refresh stays exact. | **Approved and implemented 2026-12-19** (see D9 below). |

## Dependencies

| Work | Gate |
| --- | --- |
| T6 (reduced) | None. The existing lease checks already fence a superseded slice. |
| T7 | D2. Lands after T6, so a second Refresh click joins the running scan. |
| P0a (reduced) | An operator-approved read-only identity (see P0a) |
| T2, D7 part 1 | P0a results |
| Release | The parent's independent reconciliation plus the publication checks in root `AGENTS.md` section 10 |

## Phase 0 · Measure first

### P0e · Local baseline (no site access)

**Obsolete (revision 4).** It was the baseline to take before the fixes. Live `Server-Timing` on the operator's local server measured each phase instead (see [Outcome and current accuracy](#outcome-and-current-accuracy)), with real Jira latency rather than a mocked one.

### P0a · Real scale (numbers only)

**Reduced (revision 4).** Read-only counts on the operator's site, run by the operator. Only the sanitized numbers are recorded here.

- The largest number of visible worklogs on one eligible ticket, per Team. It decides T2 (1,000 or more).
- Candidate-search chunks per configured Department: the count planned by `candidate_tasks` before `assemble_candidate_set` consumes the results. It decides D7 part 1 (more than one).

This follows the live-data rule in root [`AGENTS.md`](../../AGENTS.md) section 11: read-only, transient and numbers-only. The operator chooses the identity. Nothing is written to Jira.

### Scale results for 398

On 2026-12-21 the operator ran the local diagnostic on `be87f0f2` with temporary instrumentation. Each Department used one selected roster for comparison. All three equality checks passed for both rosters. The direct pass omitted the date filters and counted distinct visible worklogs before author and calendar filtering. Timings from this modified diagnostic are excluded from the comparison above.

The [collector](../../backend/services/my_team_worklogs.py) enumerates all Teams in `scope.team_ids`. For each final ticket, the probe grouped the length of its `logIds` list by the owning Team from `_candidate`. Anonymous Team numbers follow scope order within each Department. They identify ticket ownership, not the roster whose members logged time. The probe counted chunks and over-budget names from [candidate_tasks](../../backend/services/my_team.py) without dispatching additional searches.

| Department | Configured Teams | Chunks | Over-budget names | Eligible tickets | Maximum visible worklogs per ticket |
| --- | ---: | ---: | ---: | ---: | ---: |
| D1 | 8 | 1 | 0 | 231 | 43 |
| D2 | 5 | 1 | 0 | 152 | 40 |

| Department | Team | Tickets | Maximum visible worklogs per ticket |
| --- | ---: | ---: | ---: |
| D1 | 1 | 49 | 43 |
| D1 | 2 | 39 | 3 |
| D1 | 3 | 9 | 5 |
| D1 | 4 | 11 | 12 |
| D1 | 5 | 37 | 26 |
| D1 | 6 | 29 | 6 |
| D1 | 7 | 49 | 23 |
| D1 | 8 | 8 | 5 |
| D2 | 1 | 22 | 25 |
| D2 | 2 | 30 | 40 |
| D2 | 3 | 32 | 17 |
| D2 | 4 | 38 | 12 |
| D2 | 5 | 30 | 13 |

Both ticket sums and both maxima reconcile with the Department totals.

**Decisions for this Sprint.** Leave pagination unchanged (T2). Both Department maxima bound every Team below 1,000. Keep existing candidate discovery (D7 part 1). Both Departments fit one planned chunk, so the condition for evaluating direct selected-ticket validation was absent.

D2 returned one successful worklogs GET with 3,540 ms server total. Phase durations in ms were admit 68, scope 45, candidate 0, roster 305, claim 17, advance 2,725 and verify 276, each called once. Two checkpoints took 47 ms within collection. The separate patched diagnostic listed 152 tickets in each pass. Author discovery read 23 in 28 requests and direct read 152 in 156 requests. Both credited the same 23 tickets for the four-member roster. The all-date probe timings are excluded from the unchanged-code comparison.

These results cover the operator’s visibility and the measured Sprint. They establish neither future scale nor Jira’s behavior on overflow pages.

## Phase 1 · Fixes

### T3 · One deadline with reserves, and progress classes (D7 part 2)

**Obsolete (revision 4).** The reserves already exist: `can_submit` starts a read only while two attempts stay free for the roster verification, and the scan stops at 15 s inside the 20 s request budget, leaving at least 5 s for `verify()`. Measured slices took 3–5 s and none came near either limit. No stall loop was observed, so progress classes would fix nothing seen. `test_retry_backoff_is_bounded_even_as_other_pages_advance` stays.

### T4 · Batched checkpoints with fencing (D1)

**Flush: implemented (2026-12-19).** `read()` writes progress at most once per `CHECKPOINT_EVERY` (1 s) and stores the last checkpointed state on every exit; see the measurement under the D9 experiment section.

**Fencing: obsolete (revision 4).** Each slice claims a random lease, and `_locked` refuses a write whose lease was replaced or expired, so a superseded worker cannot write (`test_stale_worker_cannot_publish_after_invalidation`). Each checkpoint is one transaction, so a failed write leaves the previous durable state.

### T5 · Pipelined detail reads (implemented 2026-12-19)

- **Concurrency.** `_details` keeps up to `DETAIL_CONCURRENCY = 6` worklog reads in flight. The next issue starts as soon as any read finishes (`FIRST_COMPLETED`). No issue is in flight twice.
- **Coordinator.** Only the calling thread validates responses and writes checkpoints. A failed read never changes accepted evidence.
- **Attempt reserve.** A read starts only while the attempts already used plus the reads in flight stay two below the slice limit, keeping the final roster verification's two attempts.
- **Ending a slice.** After any failure no new read starts, and the slice returns only after every in-flight read has finished. A 401 or 403 outranks any other failure.
- **Pool.** The process-wide `POOL` has 12 workers, enough for two concurrent scans.
- **Measured.** See [Outcome and current accuracy](#outcome-and-current-accuracy).

**Tests** (in [test_my_team_scan.py](../../tests/test_my_team_scan.py)):
- `test_detail_reads_pipeline_up_to_the_concurrency_limit`: six reads in flight at once, and a slow read does not block other issues. It fails against the lockstep code.
- `test_detail_reads_never_spend_the_verification_attempts`.
- The simulated-timing and retry-count tests updated for 6 reads in flight.

### T6 · Second tab joins the running scan

**Implemented 2026-12-19, as specified.** `admission()` raises `Admitting`; the route answers `200 {"version": 2, "scanState": "admitting", "retryAfterSeconds": 1}` without a Jira call, and the read hook waits and retries without counting a throttle. Tests: `test_concurrent_continuation…` in `test_my_team_worklogs.py` now expects the admitting body and no HTTP call; the Chromium spec "a second tab waits while another tab admits the scan" sees five admitting responses, then the result, with no Retry or busy message.

**Reduced (revision 4).** Today a second tab of the same viewer and scope, opened while a slice holds the admission lease, gets `429 worklog_busy` with `Retry-After: 1`. The client retries each second and fails after four throttles, while a slice can take 3–5 s.

- **Change:** the admission gate returns `200` with `scanState: "admitting"` and `retryAfterSeconds: 1` instead, and the hook polls without counting a throttle. When the lease is released the waiting tab continues the same scan through the normal claim.
- **Tests:** replace the `worklog_busy` expectation in [test_my_team_worklogs.py](../../tests/test_my_team_worklogs.py); a joining request makes no Jira call; a second tab in Chromium shows the result without an error.

### T7 · Automatic first scan, then manual refresh (D2)

**Implemented 2026-12-19, with these details beyond the spec.**
- `check=1` is accepted only as exactly `1` and is rejected (400) with `refresh`, `exact`, a continuation or a save receipt. It runs admission, the roster read and the roster binding, then only peeks at the stored row: it creates no row, applies no limiter and claims nothing.
- A check that finds no authorized snapshot (`idle`) clears the values and says "Logged SP needs a refresh. Use Refresh to update it." A check that meets a busy admission or a 429 does nothing.
- The tab-return and Teams re-settle checks are skipped while a scan is loading or a save confirmation is pending, so they never interrupt a scan or the Log work readback.
- Expiry shows "Logged SP expired at HH:MM. Use Refresh to update it."
- `refreshNeeded` existed only in the server response and the hook; the validator never read it.
- **Tests:** `test_check_read_serves_the_snapshot_or_idle_and_never_scans` (cold idle, served snapshot, idle after expiry on a shifted clock, no generation claimed), `test_check_read_rejects_scan_selectors_and_receipts`, `test_expiry_never_slides_on_a_hit` (no `refreshNeeded`); Chromium: a verified snapshot paints once and starts no background scan, expiry sends no request, a tab return sends one `check=1` read. The second Refresh click joining a scan is covered by T6's admitting path.

| Trigger | Starts a scan? |
| --- | --- |
| The worklog read key opens with no authorized snapshot | Yes |
| The existing **Refresh tasks and sprints from Jira** button | Yes. No new control is added. |
| A successful Log work save | Yes |
| The 30-second recheck after an uncertain save | Yes |
| One re-admission after a cohort conflict | Yes, once per scope, as today |
| Snapshot expiry, tab return, a Teams payload settling again, an aging snapshot (`refreshNeeded`) | **No** |

- **Continuations.** A scan that has started keeps its continuation slices running until it completes, waits or pauses.
- **Tab return or Teams re-settle with a valid snapshot.** Add a read selector `check=1` to GET `/api/my-team/worklogs`. It runs admission and roster checks and serves the authorized snapshot. With no snapshot it returns `scanState: "idle"`. It never claims a generation. `check` is rejected together with `refresh` or `continuation`.
- **Expiry.** Values clear on their own timer. The existing status line shows "Logged SP expired at [time]" and points to the Refresh button. No zero is shown and no scan starts.
- **Removed:**
  - the client expiry rescan;
  - the visibility rescan;
  - the worklog rescan on the "followed" path;
  - `refreshNeeded`, in the client, the server and the validator.

**Tests** (fake clock):
- The first open scans exactly once.
- Expiry clears the values and sends no request.
- A tab return sends one `check` read and no Jira worklog request.
- A Teams re-settle sends no scan.
- Refresh starts one scan, and a second click joins it.
- Log work starts one scan.
- `check` never claims a generation.

**Interaction with D9 (decided 2026-12-19).** T7 removes the automatic refresh that would have corrected a worklog Jira's index missed. Such a ticket stays at its narrowed value until the user clicks Refresh, which sends `exact=true` and reads every ticket. The status line for an aging snapshot must point to Refresh.

**Analytics.** No event is added. Refresh and Log work keep their tracked call sites. Record in [analytics](../README_ANALYTICS.md) that `check` reads are untracked if the source guard requires it.

### Experiment · Worklog-author discovery (adopted in D9)

**Question.** Can Jira's worklog search pick the tickets to read, instead of reading every eligible ticket? Today 35 of 224 tickets carry roster worklogs.

**Mode.** `author_discovery` narrows only the opening and closing enumeration, adding:

```
worklogAuthor in (roster) AND worklogDate >= start - 1 day AND worklogDate < end + 1 day
```

The scope predicate, the Log work proof, reconciliation of known and target IDs, and the direct worklog reads that supply the amounts are unchanged. Only the choice of tickets depends on Jira's worklog index.

**Product path.** Unchanged. The client requires every Team ticket in `verifiedIssues`, so a narrowed scan cannot be served there without a contract change.

**Diagnostic.** `GET /api/dev/my-team-worklog-discovery`, with the same selectors as `/api/my-team/worklogs`.
- Local only: it needs `ALLOW_DEV_DIAGNOSTIC_ENDPOINTS=1`, a local environment and a loopback request.
- It runs both modes in memory for the selected Team, author mode first. Nothing is stored, and no snapshot changes.
- It returns only timings, request and issue counts, and match flags: counted issues, member seconds and Team seconds.

**Run 1, 2026-12-19.** Operator's local server, live Jira, 8 roster members, one Team. Values are as returned.

| | Direct reads | Worklog-author discovery |
| --- | --- | --- |
| Tickets listed / read | 230 / 230 | 32 / 32 |
| Jira requests | 236 | 34 |
| Collection time (server, in memory) | 8.5 s | 1.6 s |
| Counted tickets, member seconds, Team seconds | baseline | identical (all flags true) |

- **Index lag not measured:** the operator skipped the fresh-worklog lag test on 2026-12-19. Lag after a new worklog remains unknown; Atlassian documents search as eventually consistent, from seconds to minutes.
- **Gap attributed (2026-12-19, `Server-Timing`, one cold Team switch, local):** the first request (0.55 s) returns the saved snapshot so old numbers paint at once; the scan then takes four slices, 15.4 s on the server and 15.9 s in the browser, so browser round trips cost about 0.1 s in total. Server time splits into Jira reads about 8.0 s (advance minus checkpoint, matching the 8.5 s in-memory run), per-issue checkpoint writes 5.4 s (246 writes, about 22 ms each, each rewriting the 64–71 KB progress JSON), fixed per-slice work 1.75 s (admit about 65 ms, scope about 25 ms, roster read 260–350 ms, claim about 20 ms, four times) and the closing verify 0.36 s.
- **Checkpoint batching (implemented, measured 2026-12-19):** `read()` writes progress at most once per `CHECKPOINT_EVERY` (1 s). Between writes it holds a JSON copy of the last checkpointed state, and every exit (running, waiting, paused, failure) stores that copy, so the database holds exactly what per-issue writes would have. A crash loses at most one second of reads, which the next slice repeats. Accuracy rules are unchanged. Measured on the four-slice scan: server time 15.8 s to 12.8 s (browser 15.9 s to 12.9 s); checkpoint writes 5.4 s to 0.27 s (8 writes). The saving is 3.0 s, not 5.1 s: advance minus checkpoint rose from 8.0 s to 10.1 s, so part of the old write time had overlapped reads in flight (or Jira varied between runs; one run each). What remains: Jira reads about 10 s at six in flight, fixed per-slice work about 1.8 s (roster read 280–400 ms per slice), verify 0.3 s, browser about 0.1 s.

**D9 · Author discovery for the read set: approved by the operator on 2026-12-19.** This replaces the 2026-12-18 direct-reads rule for automatic scans.
- **Listed:** every ticket matching the scope predicate, at opening and closing, as before. `verifiedIssues` still holds every listed ticket, so the client's cohort check is unchanged.
- **Read directly:** the union of tickets the member worklog search finds (`worklogAuthor` in the eligible roster plus the padded window, within the scope predicate), tickets with an app Log work receipt (targets), tickets with member time in the previous snapshot, and tickets that change or appear between opening and closing.
- **Every other listed ticket:** reported verified with zero, on the worklog index's evidence.
- **Manual Refresh:** sends `exact=true` and reads every listed ticket directly, as before. An exact request restarts a narrowed scan that is in progress.
- **Accepted risks:** a worklog entered in Jira itself within the index lag before a scan, or absent from Jira's worklog search for another reason, shows as missing until the user clicks Refresh (exact). Since T7, only Refresh corrects a lagging index (D2, reaffirmed 2026-12-19). Either case can only lower a total, never raise one.
- **Author batches:** the author list is split so each search fits the encoded-request budget; account IDs are never stored in progress, only slice bounds.
- **Implementation (2026-12-19):** a new scan records `narrow` and the previous snapshot's `counted` IDs in progress unless the request is exact. After opening, a `discovery` phase runs the author-batched searches (authors split before Teams), then zero-fills every listed ticket outside the read set. Closing, reconciliation, omission checks and aggregation are unchanged. The client sends `exact=true` only from the app-header Refresh. The local diagnostic now compares the exact scan with the narrowed one. Tests: narrowed read set, unnarrowed default, author batches within the budget with no account IDs in progress, exact flag validation and restart, counted IDs carried from the snapshot, and the header Refresh in Chromium.
- **Measured 2026-12-19 (operator's local server, live Jira, the 230-ticket Team, 10 roster members):** the diagnostic listed 230 tickets in both modes; the narrowed scan read 35 with 42 requests in 3.1 s, against 230 reads, 236 requests and 8.4 s exact. Counted tickets, member seconds and Team seconds were identical (all three flags true). On the page one narrowed scan completed in a single request of 5.0 s, against four requests and 12.9 s before; which Team that page scan was is not recorded. Scans the old code left in progress resume in their original mode, so each such Team runs one more full scan before narrowing.

**Earlier decision rule (superseded by D9).** Adopting the mode replaces the 2026-12-18 direct-reads rule. It needs:
- all three match flags true on repeated runs, including just after a fresh worklog is logged;
- the measured speed gain;
- an operator decision, plus a client contract for tickets that were not read.

### Conditional on P0a

- **T2 · Large worklog lists.** The largest list seen so far is 43 worklogs on one ticket. Only if P0a finds issues with 1,000 or more visible worklogs: add a terminal check for page-relative `total` and tests at the observed sizes. Otherwise the current `_page` and `_consume_page` validation stays.
- **D7 part 1 · Selected-Team discovery.** Only if P0a finds Departments with more than one candidate-search chunk. For Log work, first evaluate the smaller option: read the selected `args['ticket']` directly and check its project, summary pattern and Team, instead of running any search.

## Deferred until evidence exists

These are not planned. Each needs measured evidence after Phase 1 before it gets a plan.

- **Quota-aware pauses (former T8, D8) and a shared limiter (former G2, D5):** need observed 429s or a measured request rate near the quota.
- **Batched embedded worklog reads (former G1, D4) and their site probes (former P0b–P0d, D3): obsolete (revision 4).** After D9 a scan makes about 35 reads.
- **Per-issue evidence rows (former G3, D6): obsolete (revision 4).** Checkpoint writes take 0.27 s per scan after batching.
- **T1 · Stable enumeration order:** enumerate with `ORDER BY id ASC` instead of `scope.order`. Needs an observed missed or duplicated ticket; the closing listing and reconciliation would already catch one.

## Forbidden regressions

- No change to eligibility, the scope predicate, the quarter window, author attribution, roster rules or the conversion constant.
- No published total from an unverified scan. A zero needs a completed read, except a listed ticket that the member worklog search does not return in an automatic scan (D9).
- No sharing of evidence across viewers, connections, scopes or generations.
- Worklog JQL is completeness evidence only for D9's zero, and never for listing the Team's tickets; the worklog change feeds never are. Manual Refresh never uses it.
- No Jira write in any read path. Log work's single POST is unchanged.
- No raw Jira payloads, tokens or diagnostic identifiers in the database, logs, tests or this plan. Committed fixtures use synthetic keys.
- Sticky headings, sorting, expanded rows and Log work behaviour stay unchanged.

## Files in scope

- **Backend:**
  - [`my_team_worklogs.py`](../../backend/services/my_team_worklogs.py)
  - [`my_team_snapshot_reads.py`](../../backend/services/my_team_snapshot_reads.py)
  - [`my_team_snapshot_store.py`](../../backend/services/my_team_snapshot_store.py)
  - [`my_team_routes.py`](../../backend/routes/my_team_routes.py)
- **Frontend:**
  - [`useMyTeamWorklogs.js`](../../frontend/src/myTeam/useMyTeamWorklogs.js)
  - [`myTeamWorklogs.js`](../../frontend/src/myTeam/myTeamWorklogs.js), for the `admitting` and `idle` states and removing `refreshNeeded`
  - [`myTeamApi.js`](../../frontend/src/api/myTeamApi.js), for `check`
  - [`useMyTeamTasks.js`](../../frontend/src/myTeam/useMyTeamTasks.js), only to pass the trigger reason
- **Tests:**
  - `test_my_team_scan.py`, `test_my_team_worklogs.py`, `test_my_team_snapshot_store.py`, `test_my_team_transport.py`, `test_my_team_routes.py`
  - `test_my_team_worklogs.js`, `test_my_team_capacity_bars.js`, `test_analytics_source_guards.js`
  - `ui/eng_my_team_worklogs.spec.js`, `ui/eng_my_team_request_counts.spec.js`
  - new: `test_my_team_worklog_benchmarks.py`
- **Docs:**
  - this plan;
  - the parent plan;
  - the [plan index](README.md);
  - the [feature guide](../features/my-team.md);
  - the [ontology](../ontology.md), touched section only, never line 3;
  - [analytics](../README_ANALYTICS.md), if needed.

`my_team_log_work.py` and `my_team.py` are out of scope unless D7 part 1 is re-decided.

## Verification

**Backend** (isolated runner):

```bash
.venv/bin/python tests/run_isolated_runtime_tests.py tests.test_my_team_scan tests.test_my_team_worklogs tests.test_my_team_snapshot_store tests.test_my_team_transport tests.test_my_team_routes tests.test_my_team_log_work
```

**Frontend** (Node 26):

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

**Scenario exclusion.** The read hook is used only by [useMyTeamShell.js](../../frontend/src/myTeam/useMyTeamShell.js), and nothing here touches Scenario or shared sticky geometry. Scenario suites are therefore excluded from focused checks, but not from the full publication suite.

**Measurement.** The [cold switch and paired diagnostic](#outcome-and-current-accuracy) and [all-date counts](#scale-results-for-398) complete revision 4. The parent contract, feature guide, ontology and plan index reflect the shipped behavior.
