# Fast Assignee changes and in-place Planning updates

> **Status:** Done. All three phases implemented on `improvement/389-fast-assignee-changes` for [#389](https://github.com/Juce-me/jira-execution-planner/issues/389) on 2026-12-17. Implementation checkpoint `70246ab9`, followed by verification fixes.

## Scope amendment on 2026-12-17

Include Planning Story Points on Legacy Stories and DELIVERY Epics. Allow immediate typing and Enter while metadata loads. Preserve the next draft through a previous save, reject a changed compare base and keep pending and recovery state on the original issue. Keep existing Jira validation and the shared mutation queue. Other Story Points hosts retain their existing behavior.

Prefill the DELIVERY Epic form opened from Planning with the parent's Priority and one Department component. Prefer a parent match in configuration order. Otherwise try the first configured component in the same project. Creation remains a user action in Jira.

## Outcome

Implemented with changes. Ordinary Assignee picks now close immediately and validate in the background. Planning supports a scoped Epic read and an in-place refresh of the current Department and Sprint. The existing reading anchor can keep a departed row read-only until navigation. Other departures receive brief feedback before removal. Confirmed access loss bypasses this retention.

The synthetic baseline reproduced a disabled input while metadata was pending. The updated input offered local matches during the wait. The tested Story row retained its bounds through confirmation while the next editor kept focus and typed text.

| Chromium viewport | Local matches, median / p95 | Selected name, median / p95 |
| --- | --- | --- |
| 1366 × 768 | 19.2 / 30.7 ms | 50.1 / 60.1 ms |
| 1920 × 1080 | 19.7 / 29.7 ms | 54.1 / 59.1 ms |

Both measures passed the 100 ms p95 budget over 20 samples per viewport after warmup. These are local frame timings. Jira completion and production latency remain unmeasured.

Before the scope amendments, focused checks on 2026-12-17 passed under Node 20 and the isolated PostgreSQL runner.

- `npm run build` succeeded. The two `node --test` batches passed 761 and 341 cases, including Stats, capacity and alert rules.
- The isolated backend modules below passed 174 tests in 46.1 seconds. Instruction and structure checks passed 21 tests.
- The seven-spec Chromium run including `planning_review_table.spec.js` passed 448 cases in 4.4 minutes. All three skipped cases passed separately with timing enabled or a headed browser. Five separate Add assignee cases passed.
- Synthetic follow-up checks confirmed that Excluded Capacity waited for Stats entry, and that confirmed effort and the Catch Up Empty Epic alert matched deliberate refreshes. The reverse Board to My Team lock was checked at controller level. The browser cases do not exhaust every combination of scope change and network stage.

After the scope amendments, the focused Node 20 run passed 837 tests. The isolated backend run passed 217 tests, followed by 44 passing readiness checks including an additional projection case. The live Epic form accepted numeric Priority and Component ids. No issue was submitted. Synthetic Planning links exercised both views, with parent matches, fallback, missing configuration and a component from another project.

The rebuilt Chromium suite passed 187 cases plus the two timing cases run separately. Local match and selection p95 were 30.1 and 62.7 ms at 1366 px, 29.5 and 62.2 ms at 1920 px. The next points draft survived success, refusal and an uncertain result. Early Enter retained its value through out-of-order saves. My Team kept Last updated and Retry during refresh after limiting snapshot retention to Planning.

### Publication verification

On 2026-12-17, `make verify-fast` passed 46 checks. After correcting the shared-view prop order, Jira fixtures and asynchronous assertions, `make verify ARGS="--backend-workers 3"` passed in 2,528.701 seconds under Node 20. The reduced worker count followed a cleanup deadline miss that passed in isolation. All timeouts and test selections were unchanged.

| Stage | Result | Seconds |
| --- | --- | ---: |
| Build | Passed | 1.390 |
| Isolated backend | Passed, 4,132 tests | 1,097.312 |
| Frontend unit | 4,389 passed | 19.386 |
| Desktop Chromium | 2,774 passed, 34 skipped | 1,410.491 |

Synthetic screenshots include [assignee-1366](../../assets/screenshots/planning-389-assignee-1366.png), [assignee-1920](../../assets/screenshots/planning-389-assignee-1920.png), [story-points](../../assets/screenshots/planning-389-story-points.png).

## Current Accuracy

The source analysis below describes the starting point at `c62ffc10`. See [ENG workflows](../features/eng-workflows.md) and [Planning Sprint review](../features/planning-sprint-review.md) for current behavior. A synthetic preview exercised delayed success, inline refusal, a one-Epic refresh and a same-scope refresh with a Cost draft. The operator requested verification and publication after the focused review. No live Jira write was performed.

## What the user should experience

Open Assignee in the Planning Table and start typing immediately. Pick someone already visible in the Department, then move straight to the next row. The menu closes, the new name appears in place, and the rest of the table stays usable. Jira can still be checking the first edit when the second one starts. Success needs no popup. If Jira refuses, the affected input shows the confirmed name and a way to correct the change.

Use the same behavior in Catch Up cards and headers and Board cards and panels. The faster picker applies to ordinary ENG inline Assignee controls. My Team shares only the same-issue write lock. Preserve its separate assignment, drag, draft and recovery flow, Planning capacity's Add assignee picker, Delivery Owner and every other field. No new dependencies, persistent queue, Jira routes, bulk edits or background directory preload.

In Planning, keep the same table and working position as data changes. Use a cell patch for a known edit, a scoped read for one Epic and its children, and a silent table refresh for the same Department and Sprint. These are three implementation phases and independent runtime paths. A successful edit must never trigger all three in sequence.

## Why the wait occurs

Source review at `c62ffc10`. The issue reports latency and a visual glitch. Production timings and the precise visible cause remain unmeasured.

| Stage | Current behavior | Decision |
| --- | --- | --- |
| Open | [IssuePersonEditor](../../frontend/src/issues/IssuePersonEditor.jsx) disables input and hides suggestions during metadata loading. [The controller](../../frontend/src/eng/useEngIssueFieldEdits.js) remembers Me and previous searches, leaving a cold picker empty. | Search already loaded people immediately while fresh permissions and the compare base arrive. |
| Select | The controller already serializes writes. Planning's `renderPlanningReviewFieldEditor` awaits submit and then closes whichever editor is active. The dashboard's optimistic callbacks cover Story Points only. | Separate a committed selection from the open popup. Show it as a temporary value attached to the issue. |
| Confirm | [Board integration](../../frontend/src/eng/useStrictEngBoardIntegration.js) already patches Assignee locally. In [dashboard.jsx](../../frontend/src/dashboard.jsx), `invalidateEngIssueFieldSources` also rearms all Catch Up alerts. That nonce reaches [useStoryReadiness](../../frontend/src/eng/useStoryReadiness.js), which clears its snapshot while loading, including in Planning. | Keep the local patch. Remove the broad refresh from this path and verify actual requests and row continuity. |

Caching edit permissions would leave a cold open slow and could authorize a choice against an obsolete base. Writing the tentative person through `applyLocalEngIssueField` would immediately affect filters, Board, readiness, My Team and derived calculations with different rollback rules. A display-only value keeps cancellation cheap and changes those consumers once, on confirmation.

## Interaction and safety contract

### Find a person

- On open, take one in-memory snapshot of the current view's admitted data. Use Product and Tech task `fields.assignee`, current Epic details and the active Board's flat Epic and child `assignee` objects as applicable. Never scan other cached groups. Require a real account ID and display name. Skip inactive records, synthetic rows and name-only values. Keep only ID, name and existing safe avatar for display. Discard on scope change. No fetch on dashboard mount or hover.
- Select the existing text once. Allow typing, arrows, Enter, click, Escape and outside dismissal while metadata loads. Filter with `matchesIssueUserQuery` before deduplicating by account ID and limiting to five. Keep Me first when matching and honor server ineligibility even if the same ID occurs locally. Local names are suggestions, never proof of permission.
- Show local and remembered matches immediately. Keep the three-character minimum and 300 ms debounce. Add the server’s 200-character upper limit to ordinary Assignee search, counting trimmed Unicode code points. Outside that range, continue local filtering without a Jira request or searching indicator. Within it, search even on partial hits. If metadata is pending when the timer expires, run only the latest still-open query once editable metadata arrives. Give matching issue-specific responses precedence over local fillers. Preserve the typed text and explicit highlight by ID through both responses. Cancel superseded searches. Replace the query-only hit flag for this flow with a bounded cache of up to 50 issue/query results in the current scope. Keep results independent of the 25-person suggestion cache. Refetch evicted queries. Keep email search data confined to the existing session search boundary.
- Treat `rememberPeople` records as unverified. The service filters unavailable candidates out of `user-options`. Absence from a limited response proves nothing. Merge the current issue’s explicit `metadata.me.eligibility` by account ID before ranking. An ineligible Me stays disabled even if a duplicate comes from local data. Reject an early selection of that ID before dispatch, and never carry a denial to another issue.
- Opening starts one fresh metadata GET. Escape before selection cancels transient work. Choosing before it resolves transfers that read to the selection. Only send after editable metadata, a valid mapping and an eligible or unverified target. Require explicit currentValue (null or a person with ID), editable status and a valid compare base before deciding. If Jira already shows the chosen ID, reconcile that observed person into stale local copies before removing the override. Emit unchanged without a POST or success refresh. If it differs from the original displayed ID, stop for review. Distinguish explicit unassigned from missing identity. For a name-only or ambiguous base, show the fresh current value and require confirmation before sending.

### Save and recover

The controller owns an in-memory operation map. Expose `getAssigneeOperation(issueKey)` on the existing hook, backed by an immutable snapshot published through the controller subscription on every transition. Hosts read this accessor even with the popup closed. Return null when idle, otherwise return the following view of the operation.

| Property | Meaning |
| --- | --- |
| `phase` | `validating`, `queued`, `saving`, `failed`, `conflict` or `unknown` |
| `person` | Tentative ID, display name and optional safe avatar during validation, queueing and saving. Otherwise null so the host shows confirmed data. |
| `errorCode`, `retryAfterSeconds` | Safe error code and optional rate-limit delay. Reuse existing messages. |
| `recovery` | `none`, `reselect`, `reload` or `check_jira` |
| `locked` | True while validating, queued, saving or uncertain. Recovery remains available. |

Keep tokens, stamps, compare bases and drafts private. Clear settled successes and cancellations. Retain actionable errors through remounts until dismissal, correction or authority change. An unknown outcome cannot be dismissed to release its lock. Across different work scopes expose only lock and recovery information, never another scope’s tentative person or draft.

- **Write ownership.** Capture the normalized key from the active editor synchronously in `submit`, after checking its editor ID and before awaiting metadata. Freeze the original identity, selected person, operation token and configuration. Keep a single lock per authenticated principal, workspace, site, issue and Assignee across surfaces through validation, dispatch and any unknown outcome. Recheck the token before every transition. Store the phase, compare base and safe error with the operation.
- **My Team.** Acquire the same controller lock before accepting any Assignee submission, including My Team picker, drop confirmation and retry. Keep `myTeamDraftKey` for draft ownership only. A second attempt in either direction sends nothing and points to the owning recovery flow. The existing per-issue queue still serializes dispatch. Release on cancellation before dispatch, known refusal, confirmation or verified Check Jira. An unknown result keeps the lock after the queue finishes.
- **View scope.** Use the dashboard's auth revision, principal refs, Jira site, `workContextKey`, selected view and `engMutationScopeKey` (Board scope, Sprint, group and surface). Advance a generation on each change so leaving and returning cannot revive a stale callback. Use this identity for suggestions, rendered state and response admission. Keep ordinary Assignee scope separate from the My Team `scope` descriptor, which creates a scoped draft. Clearing a popup must leave accepted operations intact.
- **Popup ownership.** Pass the originating host and editor ID through selection, dismissal and focus restoration. The card and panel for the same Epic share pending state, but only the opener renders an active listbox. Give one mounted control responsibility for announcing an error, transferring it if the original disappears. Never let a late response refocus the table.

In `useEngIssueFieldEdits`, split the current blanket `contextChanged({authChanged: true})` signal for Assignee into two cases. Changing group, Sprint, Board, surface, quarter, configuration or revision under the same verified principal, workspace and site invalidates transient searches and unsent work. Retain dispatched and unknown records with the original stamp, including My Team’s recovery owner. If that stamp is refused, keep the lock and show the Jira link and original scope. Never retry under a substituted stamp. Logout, authentication loss or a different principal, workspace or site clears sensitive records and invalidates callbacks. Require fresh authorized data before editing again. Preserve existing context cleanup for other fields.

| Transition | Required result |
| --- | --- |
| Selected → validating → queued → saving | Close only the originating popup. Show the tentative name and matching avatar or fallback, with existing pending styling and accessible busy text. Keep other rows interactive. A second click or Enter cannot enqueue a duplicate. |
| Switch editor | Opening B or closing its popup may cancel its own transient reads. Neither cancels A's accepted selection, including while queued. No late A callback may close, focus or populate B. |
| Confirmed | Validate response identity and use Jira's returned value, including null. Record it through `confirmMutation`, patch by key, then remove the display override without an intermediate old frame. A different returned ID wins and warrants inline review. No success toast. |
| Definite refusal or failed validation | Remove only this override. Reveal the latest confirmed value. Keep a short inline error and a keyboard-accessible way to reopen and choose again. Respect rate-limit delays. Failed directory search leaves local matches usable. |
| Stale value or changed mapping | Show the returned current value if present. Require Reload and a deliberate new selection against fresh metadata. Never silently adopt a changed base. |
| Timeout after dispatch, unclassified failure or unknown outcome | Mark uncertain, retain the keyed recovery record and block another write. Offer Check Jira on that input even after reopening. Read only the original issue with its stamp. Settle from the observed value under the same mapping. On read failure remain uncertain. On mapping mismatch keep the Jira link and block replay. |
| Scope change, logout or reload | Cancel unsent work on invalid context, including during CSRF acquisition. After dispatch, a late result under the same authority settles only its own record. Mark the originating data stale for its next read. Never patch a different view from the old callback. Preserve Check Jira for unresolved writes across view switches. Clear sensitive state on principal change and retain existing auth recovery. A newly loaded page reads Jira. Never replay from storage. |

Choose inline recovery over automatic write retries. A timeout can follow a successful Jira PUT. An extra write can overwrite another person's subsequent edit. Keep errors accessible on the closed control, associated via `aria-describedby` and announced once. Reopening offers recovery without stealing focus from another row. Remounting the row restores its state within the same scope.

### Existing API boundary

Keep [Jira client](../../frontend/src/api/jiraIssueApi.js), [ENG routes](../../backend/routes/eng_routes.py) and [field service](../../backend/services/jira_issue_field_edits.py) contracts. All paths below are under `/api/issues/<bound-key>/` with signed-in user OAuth, resolved site/workspace, configuration stamp when configured and `X-Requested-With: jira-execution-planner`. Both POSTs require token-bound CSRF. No service-account fallback.

| Method and suffix | Input | Result and checks |
| --- | --- | --- |
| GET `editable-fields` | field and query stamp | Editable flag, reason, currentValue, Me, baseUpdated and mappingRevision. Reject missing permission or mapping. |
| POST `user-options` | field, query, configuration | Issue-scoped options. Ignore stale results, handle rejection locally. |
| POST `field` | assignee, value and baseValue as account-ID objects (null base allowed), baseUpdated, mappingRevision, configuration | Success or unchanged with issueKey, field, value and updated. Preserve current-value comparison, editmeta, exact target validation, cache invalidation and readback. |

Use the existing per-issue queue. Pass the frozen stamp to the API builders for reads, search, save and recovery. Search currently falls back to the active configuration via `stampWriteBody`. Pass the opening stamp explicitly, including null for an unstamped context, so the CSRF wait cannot change it. Preserve unstamped legacy calls where no configuration exists. Check authority, generation and token at queue start and again in `shouldSend` after CSRF. Ordinary writes currently mark dispatch before the CSRF wait. For this flow mark it inside that final check. A false result means no POST and no unknown outcome. Keep one writer.

Validate the bound issue and field on all responses. Require a recognized success result and an explicit value (person with ID or null). A malformed or mismatched 200 after dispatch is uncertain. An invalid read cannot unlock an uncertain write. Treat authentication expiry as global recovery, known validation and permission errors as refusals, and conflicts by error code. Do not infer safety to retry from HTTP status alone. Jira's current-value check and PUT are separate operations. This design cannot guarantee atomic exclusion of external edits.

## Refresh contract for ordinary Assignee edits

Carry `issueKey`, field, hierarchy role, originating surface and outcome through `onConfirm` → `strictEngBoardMutationProps.onFieldConfirmed` → `applyLocalEngIssueField` → `invalidateEngIssueFieldSources`. Preserve the same context for Check Jira. The separate `markUnknown` invalidation already supplies key, field and unknown outcome. Mark dependent caches stale without triggering a fetch. Run the following effects once on a confirmed change or a recovery read showing a changed value. Skip them on cancellation, refusal, unchanged or tentative display. Handle late acknowledgements under the scope rules above. Preserve My Team’s existing confirmation and stale-cohort path, including the absence of a late Assignee patch in `staleAckAction`.

| Current effect | Decision |
| --- | --- |
| Reset Burnout, Cohort and Excluded Capacity cache refs | Keep all three invalidations. |
| Clear the corresponding three data values | Keep on settlement. Never clear displayed tasks or readiness. |
| Increment `issuePeopleStatsRevision` | Keep once. Inactive Stats readers wait until opened. |
| Increment `excludedCapacityRefreshNonce` | Keep once. Preserve the active-view checks in [useStatsData](../../frontend/src/stats/useStatsData.js). Verify no background Excluded Capacity request while Stats is closed. |
| Call `rearmCatchUpAlerts` unconditionally | Remove for ordinary Assignee. Use the inline routing below. Keep the Story Points alert policy unchanged. Phase 3 preserves explicit Refresh coverage while changing how Planning displays its results. |

## Implementation order and allowed files

Paths below are relative to `frontend/src/` unless qualified. Use the existing write contract in [design-system.md](../design-system.md) and pin changed bindings before implementation. Preserve the single `updateField` call and the active-editor key capture checked by `tests/test_design_system_write_contract.js`. Add negative cases for stale editor IDs and a changed selection after the metadata wait. Keep `dashboard.jsx` within its existing 7,627-line ceiling. Move the Assignee host-prop builder and operation bindings into the existing `eng/useEngIssueFieldEdits.js` owner. Replace repeated dashboard wiring with its returned bindings. Keep the existing hook call site and writer. Do not raise the ceiling or compress unrelated code.

### Phase 1 — Update the cell

Deliver the ordinary Assignee flow first. Keep the existing optimistic Epic status path in `eng/useEngStatusTransitions.js` and its confirmed patch through `applyLocalEngIssueField`. Both changes must leave the table mounted and the next editor usable. Reuse the existing Planning row hold and viewport guards. An acknowledgement must never pull focus back from a newer edit.

1. **Capture the baseline.** Extend `tests/ui/planning_review_integration.spec.js` with synthetic account IDs, delayed metadata, search and write responses. Record request counts, first usable input, selection-to-paint, confirmation time and row geometry. Capture the current glitch or document which part reproduces. Add failing cases for typing before metadata, editing B while A saves and readiness snapshot loss.
2. **Make local search usable.** In `eng/engIssueFieldEditUtils.js`, `eng/useEngIssueFieldEdits.js` and `issues/IssuePersonEditor.jsx`, require both `field === 'assignee'` and an explicit ordinary-inline opt-in in the controller and editor. The capacity picker defaults to Assignee and must remain opted out, as must My Team. Apply the issue-specific eligibility merge and bounded search rules above. Test cold open, duplicates, five-result replacement, disabled Me and stale responses in `tests/test_eng_issue_field_edits.js` and `tests/ui/eng_issue_field_edits.spec.js`.
3. **Detach accepted selections.** In the controller split transient editor cancellation from accepted work, including metadata ownership and keyed unknown recovery. Put lock, lookup and recovery bookkeeping in controller helpers outside `submit`. Retain its `const editor = state.activeEditor;` capture and editor-ID guard. Keep loops and collection iteration out of its body. Reuse `eng/engIssueMutationQueue.js` and [edit state](../../frontend/src/eng/engIssueEditState.js). Test delayed metadata, no-op, blocked queue, context switch during CSRF and out-of-order settlement with controllable promises. Preserve existing behavior for all other submitters.
4. **Wire display and recovery.** Use the shared accessor and host bindings in `dashboard.jsx`, `eng/PlanningReviewTable.jsx`, `issues/IssueCard.jsx`, `eng/EpicBlock.jsx`, `eng/EngBoardEpicCard.jsx` and `eng/EngBoardEpicPanel.jsx`. Remove the unguarded post-await close for Assignee. Keep avatar and name consistent across copies. Exercise rejection, conflict, Check Jira, keyboard focus and the actual outgoing key with unrelated selected rows. Preserve My Team's scoped drafts and capacity picker behavior.
5. **Limit refresh work.** Implement the refresh contract in `dashboard.jsx` and `eng/useStrictEngBoardIntegration.js`. Preserve `patchEngIssueList`, readiness and group patches. Test stale reads before and during the save in `tests/test_eng_issue_edit_state.js`. In `eng/useStoryReadiness.js`, `fenceReadinessEpics` currently protects only status and priority. Add a narrow confirmed Assignee overlay from `eng/engIssueEditState.js` for full and per-Epic reads started before confirmation. Keep partial readiness projections out of the general observation store. Cover late responses and subsequent authoritative reads in `tests/test_story_readiness.js`.
6. **Scope alert checks.** Route ordinary Assignee through `invalidateAlertsAfterEdit` in `dashboard.jsx`, `recheckAlertsForEdit` in `eng/useEpicRefresh.js` and `alertCallsForEdit` in `eng/epicRefreshAlerts.js`. Leave the separate Epic refresh function `alertCallsFor` unchanged. Carry the parent or child role from the configured hierarchy through confirmation and Check Jira into the scheduler. Dispatch by role even when native Jira types differ between models. In Catch Up, a child assignment needs only future-Sprint epic alerts. A parent needs epic alerts and, for future noncombined work, backlog. For a recognized Assignee edit with zero required calls, return `{handled: true, unresolved: []}` before resolving parents. Keep the existing fallback for unsupported fields. Preserve the existing scheduler's cohort ordering. For unresolved Assignee parents, Planning or Board, set `planningAlertsDirtyRef.current = true` and return without rearming. Consume once on Catch Up entry or normal full refresh. Check current/future and combined cases in `tests/test_epic_refresh_edit_recheck.js` and replace the old rearm-count expectation with an Assignee-specific guard in `tests/test_dashboard_alert_source_guards.js`. Preserve global Refresh and unrelated fields.
**Phase 1 exit.** Prove the latency and request limits below. Hold an Assignee save and an Epic status response separately while editing another row. Check confirmation, rejection and unknown outcomes without a group load or loss of the next draft.

### Phase 2 — Refresh one Epic

When the user requests fresh membership or calculated values for one parent, read that parent and its children only. A routine Assignee or status acknowledgement already supplies the changed field and needs no follow-up read.

1. In `eng/PlanningReviewTable.jsx`, expose the existing `ui/EpicRefreshButton.jsx` on real Epic rows beside the existing row actions, without changing row height. Use the configured parent name for accessible labels. Wire the row’s own key to `eng/useEpicRefresh.js` via the existing dashboard instance. Keep the action read-only. Exclude synthetic placeholders and prevent duplicate dispatch while busy. Preserve the existing automatic anchor refresh path.
2. Reuse `refreshEpic`, `eng/epicRefreshPatch.js` and the existing lane and scope guards. Merge accepted parent details, child additions, departures and field changes. Recompute affected displayed totals and status from accepted data. Keep unrelated rows and pending edits intact. Partial coverage cannot prove removal. Ignore stale responses after a newer edit, refresh or scope change. On transient failure keep the existing Epic and offer retry on its control. Never fall back to a Department load.
3. Reuse the existing `epic_refresh_action` contract for a manual result on the Planning surface. Preserve existing automatic read analytics. Check keyboard operation, hover, focus and settled geometry against the design system.

**Phase 2 exit.** In `tests/ui/planning_review_integration.spec.js`, update one parent and add, move or remove children while a sibling Epic remains expanded. Assert only the requested Epic is read, the sibling retains its DOM identity and draft, and totals match a subsequent deliberate full read. Cover capped, failed, stale and duplicate responses in `tests/test_epic_refresh_patch.js`, `tests/test_epic_refresh_controller.js` and `tests/ui/eng_epic_refresh.spec.js`.

### Phase 3 — Silent Planning Table refresh, row highlights and focus preservation

Apply to manual Refresh and existing automatic return refreshes in both Epics and Stories modes. No new polling. Reserve initial loading presentation for first load or a genuine scope change. A different principal, workspace, site, configuration, Department or Sprint must never briefly display old-scope data.

1. **Keep the current table mounted.** In `dashboard.jsx`, route same-scope Planning work from `refreshActiveViewFromJira` through the guarded collection and merge used by `dashboardFreshnessAdapters.js`, `eng/useEngSprintData.js` and `eng/useEpicRefresh.js`. Branch before deleting the active group snapshot or starting a foreground group load. Preserve manual forced reads, supersession, explicit refresh tracking and same-scope verification of uncertain status edits. Keep Sprint, readiness, review and capacity refresh coverage and their existing permission and draft checks. Stage same-scope replacements in `eng/useStoryReadiness.js` and `eng/usePlanningSprintReview.js` without clearing usable data. Respect existing automatic interaction blocks. Coalesce queued refreshes and discard results from older generations.
2. **Apply the accepted difference.** Reuse `collectGroupRefresh`, `mergeEngScopeSnapshot` and `applyScopeSnapshot`. Carry through removed keys currently omitted by the scope aggregator. Compare accepted visible values and membership before and after the merge by stable issue identity and row kind in `eng/planningReviewTableModel.js`. Treat a reparented issue as a move, avoid duplicate feedback across lanes and include parent rollups. Keep unchanged row keys stable. Never infer deletion from capped, incomplete or failed reads. Remove data immediately on confirmed loss of access, skipping any animation or deferred display. For transient failures keep usable rows with a nonblocking Retry action. No changes means no visible activity in the table.
3. **Show what changed.** In `eng/PlanningReviewTable.jsx`, `eng/usePlanningRowMotion.js`, `eng/planningConfirmedEdit.js` and `styles/eng/planning-review-table.css`, reuse existing motion and design tokens. Briefly tint changed cells amber and new rows green. Mark a departing row before collapsing it, then slide displaced rows into position using the existing 200 ms motion. Keep departing rows out of actions and totals. Give reduced-motion users static feedback without sliding, and announce a concise change count without relying on color. Trigger feedback once per accepted refresh, never for initial load, local sorting, filtering, expansion or a duplicate acknowledgement. Keep background changes separate from the local confirmed-edit reveal path so they never call `revealIfHidden`.
4. **Preserve the working position.** Reuse `eng/engReadingAnchor.js` and `eng/usePlanningIssueEdits.js`. Capture the current visible row and pixel offset at commit, including scroll since dispatch. Preserve horizontal scroll, sticky headers, sort, filters, expanded Epics, surviving selections, dirty review and capacity values. Keep the active DOM input, caret, text selection and open editor intact. Defer disruptive reorder or removal while editing, including removal of an enclosing Epic. Reconcile the latest accepted state once the hold ends. Never steal focus if the user moved elsewhere. If the focused row must disappear, focus the nearest surviving control in the same column with scroll suppressed, preferring the next row then the previous one. Fall back to the corresponding header or table control when empty.

**Phase 3 exit.** Extend `tests/ui/dashboard_data_freshness.spec.js` and `tests/ui/planning_review_integration.spec.js` with delayed manual and automatic reads. Exercise inserts above the viewport, an edited row moving or leaving, removal of the last row, unchanged and partial results, stale responses, access loss, transient failure and retry. Assert the same table and focused input nodes survive where applicable, selection range and draft text remain identical, and the surviving anchor stays within one CSS pixel after settling. Check highlight cleanup, reduced motion and keyboard fallback. Compare final rows, rollups and totals with a fresh load of the same synthetic snapshot. Cover ordering and merge rules in `tests/test_dashboard_freshness.js`, `tests/test_eng_reading_anchor.js` and `tests/test_planning_review_table_model.js`.

## Documentation and analytics across all three phases

Update [ENG workflows](../features/eng-workflows.md), [alerts](../features/alerts.md), [ontology](../ontology.md), design-system bindings and the [analytics allowlist](../README_ANALYTICS.md). Preserve `userevent` / `event` / `issue_field_edit_action`, `feature_name=eng_issue_field_edits`, and the existing enum parameters for workflow, field, issue kind, surface and result. Attribute one result to the original action even after closing. Rendering and reconciliation are internal work. No new GA4 events, names, IDs, queries or error text in telemetry.

## Required race and integration tests

- Hold A's metadata, select a person, then open B. Complete B first. Verify both POST bodies, correct targets, one result per selection and no focus loss. Repeat with A rejected, changed remotely, unchanged and unknown. Check Jira after closing and reopening A must issue a read only.
- Change Department, Sprint, Board scope, configuration or identity during metadata, queue, CSRF and response waits. Include leave-and-return. Assert zero stale dispatch, no suggestions or error crossing identities and no duplicate write while the old outcome remains uncertain. Cover stamps in `tests/test_work_structure_write_builders.js`.
- Use the Planning dashboard fixture for Catch Up and Planning and `tests/ui/eng_board_dashboard_fixture.js` for a real Board case in `tests/ui/eng_group_board_panel.spec.js`. Hold a card and panel for the same Epic open. Assert one listbox, one POST and one failure announcement. Include child sorting and the Unassigned filter. The confirmed change may move a row or remove it from a filter exactly once. Pending and rejected edits must leave membership and order unchanged.
- Verify a background directory search failure leaves the typed query and local choices intact. Confirm that read-only or expired authorization prevents dispatch. Exercise both name-only data and explicit null through the full dashboard.
- Exercise My Team → Planning and Board → My Team in `tests/test_my_team_people.js`, `tests/test_eng_issue_field_edits.js` and `tests/ui/eng_my_team_assign.spec.js`. Hold a dispatched assignment, then return an unknown result. Block the competing picker, drop and retry until the owner checks Jira. Verify another issue remains writable. Repeat after changing quarter and returning.
- Test 2, 3, 200 and 201 code points, a duplicate disabled Me on one issue and eligible Me on another, and a selection made before the denial arrives. Evict the first person with 26 distinct people and repeat the original query. Then evict the query with 51 distinct searches and verify a refetch. Hold CSRF during search and assert the outgoing configuration stays frozen or the request is cancelled.
- Run unchanged interaction cases for Delivery Owner, non-Planning Story Points, Summary, Team, Sprint, My Team drafts and capacity Add assignee. Assert no early typing or detached submit leaks into these controls.

## Acceptance checklist

| User-visible outcome | Required proof |
| --- | --- |
| Type and choose before Jira responds | Picker and Planning integration tests hold metadata and verify local keyboard and pointer selection. |
| Move immediately to the next row | Planning integration holds A’s write while B remains editable. Verify local paint timing below. |
| Keep the table stable | Dashboard and Board fixtures count requests, preserve readiness-only rows, selection and scroll, and compare settled geometry. Verify scoped alerts and Stats on next entry. |
| Correct a failure on the affected input | Reject A while B is open. Verify rollback, one announcement, recovery after remount and no automatic repeat. |
| Edit the same ticket safely across views | My Team and Board races verify one write and one recovery owner across scope changes. |
| Reconcile one Epic | Scoped request counts, sibling identity and correct child membership and rollups after phase 2. |
| Refresh without losing focus | Phase 3 manual and automatic cases prove in-place changes, caret retention, stable scroll, accessible fallback and silent no-op refresh. |

## Focused evidence before user validation

- For each step run the affected Node 20 tests and inspect the diff. Include `node --test tests/test_design_system_write_contract.js tests/test_my_team_people.js tests/test_eng_issue_field_edits.js tests/test_eng_issue_edit_state.js tests/test_story_readiness.js tests/test_work_structure_write_builders.js tests/test_epic_refresh_edit_recheck.js tests/test_dashboard_alert_source_guards.js tests/test_epic_refresh_patch.js tests/test_epic_refresh_controller.js tests/test_epic_refresh_source_guards.js tests/test_dashboard_freshness.js tests/test_eng_reading_anchor.js tests/test_planning_review_table_model.js`. Check OAuth and validation with `.venv/bin/python tests/run_isolated_runtime_tests.py tests.test_jira_issue_field_edits tests.test_jira_issue_field_routes tests.test_oauth_eng_routes`.
- Build with `npm run build`, then run `npm run test:frontend:ui -- eng_issue_field_edits.spec.js planning_review_integration.spec.js eng_group_board_panel.spec.js eng_my_team_assign.spec.js eng_epic_refresh.spec.js dashboard_data_freshness.spec.js`. Exercise the real Planning dashboard plus Catch Up and Board hosts, both hierarchy configurations, laptop and wide desktop. Compare before/after screenshots, settled row bounds, scroll, sticky headers, filters, selected rows, dirty edits and keyboard focus.
- Hold each network stage independently for two seconds. Local input and suggestions must work before metadata resolves. Selected text must paint before releasing the write. On the synthetic Planning fixture in desktop Chromium, record 20 identical runs per viewport after warmup. Measure from input event to first painted local matches and from selection event to first painted closed control showing the chosen name. Use browser frame timestamps after the expected DOM change. Report medians and nearest-rank p95 (19th sorted sample) separately from Jira completion. **Both p95 values must be at most 100 ms at each viewport to pass.** Assert zero extra startup requests, zero write before validation, zero field POSTs for no-op or canceled selections, one field POST per validated change, zero automatic repeats and no save-triggered group, Board, full alert or readiness reload. Verify confirmed capacity and alert values against a deliberate refresh.
- Run `.venv/bin/python -m unittest tests.test_agents_md_learnings tests.test_codebase_structure_budgets` and inspect the implementation diff. Capture baseline and final desktop screenshots with the same data and viewport.

## User validation required after phase 3

**Stop after all three phases and focused checks. Ask the user to validate the working build before running `make verify`.** Provide the local preview, focused results, measured timings and laptop and wide-screen screenshots. Demonstrate a delayed save and inline recovery, one-Epic refresh, and a same-scope refresh that adds, changes and removes rows while another cell is being edited.

Wait for explicit user approval of that behavior. Approval of this plan, a passing test run or silence does not count. Address requested corrections, rerun affected checks and ask again for changed behavior. Record the validation outcome in the plan.

After approval run `make verify-fast`, then `make verify` under Node 20. Record the stage verdicts, elapsed time and remaining limitations. Keep the plan open until implementation and verification are complete. Publication requires separate authorization.
