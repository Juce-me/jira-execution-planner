# Legacy → DELIVERY copy flow: speed, state, slot and popup redesign

> **Status:** **Superseded, 2026-12-01.** The operator dropped the Legacy → DELIVERY copy tool (abandoned, never published; archived under tag `archive/legacy-delivery-migration-2026-12-01`). Changes 1–7, 9 and 11 below, the Strategy picker, the popup redesign and the failure policy no longer apply. Two parts survived and shipped: the fixed-slot rule (Layout rule, change 8) is implemented by the related-item links of `EXEC-stats-lineage-migration.md` Task 2, and the DELIVERY `Missing labels` alert recalibration (change 10, decision D6) is implemented in `frontend/src/eng/useEngAlerts.js` and `backend/services/alert_epics.py` (Initiative with neither a Department Component nor a Department Allocation Category, in the selected Sprint, discovered by Department Team ids or team labels). The migration plan and design documents referenced below exist only under tag `archive/legacy-delivery-migration-2026-12-01`. Kept for audit and for those two parts only.

## Outcome

One press on a row's copy control copies the whole selected tree, in a fast, predictable run, into the right existing DELIVERY structure, and the rows show the result without a page refresh. The control never moves, the popup is scoped to the one clicked item, and a Jira refusal says why.

## What was measured and what was not

No live copy path was measured for this proposal (the measuring subagent failed on an API spend limit before reporting). The facts below come from earlier reports and from reading the code; the live protocol is under Acceptance checks.

| Fact | Source |
|---|---|
| One live preview of one Epic: 7.95 s, 36 kB, before the parallel-read change | operator network panel, 2026-11-28 |
| Preview of a 10-Story Epic: 39 Jira calls, 6.18 s serial and 3.04 s concurrent at a simulated 150 ms per call | `b599bfb9`, `preview-speed-report.md` |
| `confirm` re-plans through the same planner as preview (a second full pass) | `delivery_migration_run.py` `confirm_run` |
| `run-item` re-plans the item (7–8 reads measured, budget 12) plus 2 writes plus a read-back, one HTTP request per item | Task 5 report; spec "Jira call budget" |
| The client waits 250 ms between items | `RUN_ITEM_GAP_MS`, `migrationState.js` |
| Synthetic mock, Catch Up first row: 333 ms and 15 requests flag off, 309 ms and 16 flag on | 9c report (mock, not live) |

Reading of the path: a 6-item copy is link-states (1+) → preview (about 40 calls) → confirm (about 40 calls again) → 6 × run-item (about 11 calls each) with 5 × 250 ms idle. At 150 ms per call and the speed-up already merged that is roughly 3 s + 3 s + 6 × 1.7 s + 1.25 s ≈ 17 s before any real Jira variance. The cost is repeated reads of the same tree in three phases, not the writes.

### Budget (targets to prove, not yet measured)

| Phase | Target (live, p50 / p95) | Minimum Jira calls |
|---|---|---|
| Preview of one tree | 1.5 s / 3 s | one batched pass: 1 source+ancestor bulkfetch per level, 1 position search per level, 1 createmeta per type, 1 link verdict read. Typically 10–15, concurrent |
| Confirm | 0.5 s / 1 s | no second full plan. Freshness check only: 1 bulkfetch of the tree's source and target keys (status, `updated`, links) plus the position searches that guard duplicates (1 per level). Digest comparison stays |
| Run, per item | 1 s / 2 s | guard reads that stop a duplicate or stale write stay: 1 bulkfetch (source, parent, recorded target) and 1 position search; then create POST, link POST, 1 read-back. 5 calls instead of about 11 |
| Whole run of 6 items | 8 s / 15 s | removed idle gap; items run level by level |
| Post-run state refresh | 1 request, ≤ 100 keys, 500 ms | see Data flow |

Reads that guard a duplicate create or a stale write are never dropped (spec "Claims and run-item"). The measurement task must list which of the current run-item reads are redundant with what confirm already read and prove each removal against the claim table tests.

## User flow

1. The user presses the copy control on a Legacy Epic header or Story row.
2. The popup opens already scoped to that item and shows what will be created and what already exists. If nothing needs a decision the primary button reads `Copy N issues`.
3. One press runs the whole selected tree: new parents first, then the item, then its checked children. Progress is one line (`Copying 2 of 4…`) and each row updates in place.
4. When the run ends (done, or stopped) the popup shows the results and the rows underneath already show their new link state.
5. Closing the popup never loses state: the run continues server-side for the in-flight item and the next open re-previews.

## States (unchanged server states; display rules)

Row and popup states stay as in the spec (Ready, In DELIVERY, Copy not linked, Checking Jira, Wrong link, Link missing, Verify copy, Can't copy yet, Possible copy). New display rules:
- **Result groups** stay four (Created, Already in DELIVERY, Failed, Needs attention). The in-flight item reads `Creating…`, never `Not started`.
- **A rejected item** shows Jira's reason (see Change 2 below), not only the HTTP status.
- **Pending items** get a heading (`Not started`) so they do not read as part of Created.

## Layout rule: one fixed slot

Today the Story control is the last child of the wrapping `.task-meta` flex row (`IssueCard.jsx` ~l.346, `issues.css` `.task-meta { flex-wrap: wrap }`). Assignee, Last Update, the subtask bar and dependency pills decide whether it wraps or moves, and `epics.css` ~l.427 changes the meta spans' behaviour per layout. The Epic control is already first in `.epic-meta`.

Rule: the Story control lives in the **card header's right lane**, never in the wrapping meta row.
- It is a 24 px lane at the right end of `.task-header-right`, immediately left of the ✕ lane that `.task-header` already reserves (`padding-right: 2.2rem`, `.task-remove` absolutely placed at `right: 0`). Position is anchored to the header's right edge and the title's first line, so no meta-row content can move it.
- The lane is reserved on every Legacy Story card while the feature is available, so title and key/SP positions do not depend on whether a control shows. Zero height contribution (as today); the control is centred on the title's first line.
- Narrow widths (the supported 1100 px laptop floor and wider): the title shrinks and ellipsizes (`min-width: 0`), the key and SP clusters keep their size, the lane never wraps, never hides and never overlaps the key, SP, status menu or ✕. Below 1100 px is out of scope (desktop, laptop and wide only).
- Epic header: unchanged (first child of `.epic-meta`), asserted by the same tests.
- The Ready control stays hover-revealed inside the reserved lane; exception states stay persistent.

## Popup redesign

Scope: one popup per clicked item, listing only that item, its missing parents, and its own children. Simpler than today: no `Review details` disclosure, no `Show all fields` in the default view, no pending list at the top.

Structure (all inside the existing `planning-review-dialog` shell, widened as today):
1. **Header**: level badge, key, title, status. One outcome line: `Creates 3 issues in DELIVERY and links each to its Legacy source.`
2. **Tree card** ("What will be created"): rows for new parents, the item and checked children, drawn with the blueprint's dashed rail and level badges; existing DELIVERY parents show an `Existing` badge with their key. Children carry a checkbox (Select all / Clear stay).
3. **Decisions** only when needed: Strategy picker (see Change 3), Allocation/Component choices, one checkbox per warning.
4. **Cause callout** (coral) when blocked, once, with Check again.
5. **Footer**: primary `Copy N issues`, Cancel. In run: progress line then results in the same card.

### Visual language (from `bidswitch_2027_delivery_blueprint.html`, stylesheet and structure only)

| Element | Blueprint token |
|---|---|
| Text, muted, line | `#142b3b`, `#5d6e79`, `#dbe3e8` |
| Accent / hover tint | `#0b66e4` / `#e9f2ff` |
| Success, warning, danger | `#216e39` on `#dcfff1`; `#974f0c` on `#fff1d6`; `#c9372c` on `#ffeceb` |
| Card | white, 1 px line, radius 8 px, shadow `0 1px 3px rgba(9,30,66,.08), 0 0 1px rgba(9,30,66,.2)`, head `#fafbfc` |
| Level badge | 10 px, 700, uppercase, 0.3 px tracking, radius 4 px, 3 px left accent (Strategy `#749939` on `#edf3e4`, Objective `#b368eb` on `#f2e7fb`, Initiative `#ac882c` on `#faf1d9`, Epic `#b368eb` on `#f2e7fb`) |
| Tree | dashed 1 px left rail, 20 px indent, 6×8 px rows, radius 6 px hover `#f1f6fa` |
| Callout | tinted background, 4 px left border, radius `0 6px 6px 0` |
| Type | 13 px / 1.55 system sans; keys in 10.5 px monospace |

The app's current type is IBM Plex (serif body, mono uppercase buttons) and its ratchets reject a new font-family, font-size or radius without an allowlist entry and reason. Taking the blueprint's type would need those entries and operator approval (see Decision D3).

## Data flow

### After a run ends: which state updates, and when

Today `loadLinkStates` runs on scope change, on a new `refreshToken`, after an admin action and after Check again. A finished run only patches each item's own row from its run-item result (`migrationState.js` run loop, `rowFromResult`). Parent rows, other rows touched by the tree, the Relates link shown on the DELIVERY side and server-confirmed target keys therefore stay stale until a page refresh.

Specification:
- **Per item (immediately)**: keep the optimistic row patch from each run-item result so the list moves while the run goes.
- **Per run end (once)**: when the run reaches `result`, `paused` or a stop, and again on dialog close if a run finished since the last read, call link-states with `refresh: true` for exactly the run's source keys plus the clicked row's parent Epic key and its loaded sibling keys that share a parent in the run (≤ 100 keys, one request; the server already drops its link-state cache after every successful run-item, `invalidate_workspace`). Merge the response over the optimistic patches; the authoritative state wins.
- **Whole scope**: never re-read the whole scope after a run (up to 2000 keys, 4 requests). A later Refresh does that as today.
- **DELIVERY side**: link-states for the DELIVERY quarter are requested when the user switches to it (scope change); no extra read from the Legacy view.
- **Ordering**: the end-of-run read waits for any held refresh (existing `heldRefresh`) and cancels if the scope changes.

### Minimum Jira calls and where they go

See the Budget table. Mechanics proposed: (a) confirm validates freshness against a snapshot of the preview (stored with the run record) with one bulkfetch plus the per-level position searches, instead of re-planning; (b) run-item carries the verified parent ids and createmeta in the run record and re-reads only the guard set; (c) the 250 ms client gap is removed when items go through one server-driven batch (Decision D4).

### Technical strategy: attach to an existing Strategy

Today a Tech copy whose Legacy chain has no DELIVERY counterpart creates new parents, including a Strategy named from a prefix (`choicesNeeded.strategyPrefix`). The 2027 structure already exists for the target period (the blueprint maps Legacy Objective → DELIVERY Strategy, Initiative → Objective, Epic → Initiative, Story → Epic; 7 Strategies, 14 Objectives, 16 Initiatives, 19 Epics, one Objective already created, all items on one Allocation Category, Strategies carry Sprint `Parent Context`). Creating a parallel dummy structure is wrong.

Behaviour: for Tech-allocated copies the Strategy level offers existing DELIVERY Strategies as a choice. The chosen Strategy becomes a `reuse` item and the new Objective/Initiative/Epic attach under it. The choice is remembered (Decision D5) and preselected next time.
- Candidates: one search, `project = DELIVERY AND issuetype = Strategy AND status not in (Done, Killed)` scoped by the Department's Allocation values for Tech, capped at 50, with a type-ahead filter (`summary ~`, existing pattern), through the migration adapter and `strict_pages`. Open question for the probe: whether Strategies carry the Allocation field and which year/quarter marker identifies "created for the next sprint or year".
- The preview's `choicesNeeded` gains `strategy: {options:[{issueId,key,summary}], defaultId}`; confirm binds the chosen id into the item fingerprint like the existing parent choice; the Product path is unchanged unless the operator extends it.

### Why the copy failed with HTTP 400

The failure line (`Jira refused the copy of … (HTTP 400). Nothing was created.`) drops Jira's body: `write_failed` in `delivery_migration_run.py` formats only the status although `Rejected` carries `body` (`delivery_migration_jira.py`), and the spec promised Jira's reason with the body sanitised. Jira's 400 names the offending field ids and messages; without them the cause is unknowable from here. Likely candidates, to be confirmed from the body: an Allocation or Team value shape that createmeta did not validate (the plan said live acceptance confirms these keys), a required field on the DELIVERY create screen the planner does not fill, or an inherited parent field. Fix order: show the reason first, then add a preview-time required-field check so a known-bad copy is blocked before any write.

### Alert: missing labels in DELIVERY (label stays `Missing labels`, D6)

In the combined (DELIVERY) lane the Missing labels alert is retired (`EngAlertsPanel.jsx` `RETIRED_COMBINED_SECTIONS`; `useEngAlerts.js` `missingLabelEpics` returns `[]` when `combinedLane`). Recalibrate it for DELIVERY as a tag check on the Initiatives in scope (the parents, `epicsInScope`): an Initiative is fine when its **Component is in the Department's Component list OR its Allocation Category is in the Department's Allocation values** (`allocationTypes`); it is flagged only when neither holds. Backend `_missing_info_for_new_model` already hydrates parents with `components`; it must also request `delivery.allocation_field_id` and return both on the `epics` summary. The client rule replaces the retired branch for the combined lane.

## Decisions needed

| # | Decision | Options | Recommendation |
|---|---|---|---|
| D1 | Failure policy | (a) stop at the first failure (current spec); (b) continue past an explicit Jira rejection (400/403/404, nothing created) for independent siblings, never past a rejected parent for its own subtree, list failures at the end | **(b)**: one press covers the whole selected tree, a bad sibling does not strand the rest. Keep the stop for every uncertain outcome (checking, not linked, wrong link, unknown) because continuing there risks a duplicate or an unlinked copy |
| D2 | Stop on stale or busy | keep / remove | **Keep.** Stale means the confirmed plan no longer matches Jira (a candidate appeared or changed); continuing would write from an outdated confirmation and break the digest binding. Busy means another operation holds the single per-workspace lease; continuing would break at-most-once. Both need a fresh preview. Auth expiry and 429 also stop |
| D3 | Popup visual language | (A) take blueprint tokens and type, add allowlist entries for new font-family/size/radius; (B) take colours, badges, card, tree rail and callout, keep the app's type and radius values; (C) keep today's look | **(B)**: semantic colours and structure give the blueprint's readability without ratchet debt. (A) only if the operator accepts the allowlist entries |
| D4 | Run transport | (a) keep one HTTP request per item with a 250 ms client gap; (b) one server-driven batch request that runs the ready items level by level under the existing lease within a 60 s window and returns per-item results, the client resumes if the window ends | **(b)**: removes the gap and the round trips; stop reasons and receipts stay per item |
| D5 | Where the chosen Strategy is remembered | session only; the user's private saved view (per workspace, Department group, allocation type); Department-shared setting | **Private saved view**: it is a personal default, and shared Department configuration is admin-owned (CONFIGURATION_OWNERSHIP) |
| D6 | Missing-tags alert label and scope | keep `Missing labels`; rename `Missing tags`; apply to Initiatives only or to all open parents | **Decided 2026-12-01 (operator): keep the label `Missing labels`.** Scope: Initiatives in scope only (default, unchanged) |
| D7 | Product path Strategy choice | extend the same picker to Product copies; leave Product creating Strategy by prefix | extend later; Product is out of this change |

## Change list: what changes, where, why

| # | Change | Files (expected) | Why |
|---|---|---|---|
| 1 | Link states refresh when a run ends, scoped to the run's keys and parents | `frontend/src/deliveryMigration/migrationState.js` (run loop `finally`, close), `useDeliveryMigration.js` | Rows go stale until a page refresh today |
| 2 | Surface Jira's sanitised reason on a rejected write (field names and messages, never values) | `backend/services/delivery_migration_run.py` `write_failed`; sanitiser in `delivery_migration_jira.py`; tests | The 400 cause is hidden |
| 3 | Preview-time required-field check from createmeta; block with a named field | `backend/services/delivery_migration_plan.py` (`item_fields`, blockers), tests | Do not attempt writes known to fail |
| 4 | Tech Strategy picker with remembered default; reuse chosen Strategy | `delivery_migration_plan.py` (`choicesNeeded.strategy`, fingerprint), `delivery_migration_links.py` (candidate search), routes, `migrationState.js`, `MigrationDialog.jsx`; private view preference in the saved-view code | Follow the existing 2027 structure instead of creating dummy parents |
| 5 | Cut repeated reads: confirm by snapshot freshness, run-item guard-only reads, shared createmeta | `delivery_migration_run.py`, `delivery_migration_plan.py`, store (snapshot on the run record), tests | Preview, confirm and each item re-read the same tree |
| 6 | Server-driven batch run (D4) and removal of the 250 ms gap | `delivery_migration_routes.py`, `delivery_migration_run.py`, `deliveryMigrationApi.js`, `migrationState.js` | Speed and one-press semantics |
| 7 | Failure policy (D1) with failures listed at the end | `migrationState.js`, `MigrationDialog.jsx`, server stop rules in `delivery_migration_run.py` | One press covers the whole tree |
| 8 | Fixed Story slot in the header's right lane | `frontend/src/issues/IssueCard.jsx`, `frontend/src/eng/EpicBlock.jsx` (prop only), `frontend/src/styles/eng/delivery-migration.css` | The control jumps with the meta row |
| 9 | Popup restructure and visual language (D3) | `MigrationDialog.jsx`, `delivery-migration.css`, `docs/design-system.md` (kinds prose), ratchet entries only if D3 = A | Simpler, scoped, readable |
| 10 | DELIVERY `Missing labels` alert (Component OR Allocation; label unchanged per D6) | `backend/routes/eng_routes.py` `_missing_info_for_new_model`, `frontend/src/eng/useEngAlerts.js`, `EngAlertsPanel.jsx`, alert tests | The retired alert never validated DELIVERY tags |
| 11 | Server-Timing on confirm and run | routes | Make the live budget readable |
| 12 | Docs and follow-ups | `docs/plans/EXEC-legacy-delivery-migration.md` task notes, `docs/TODO.md` | Keep the record aligned |

Order: 2 and 3 first (they unblock the live 400), then 1 and 8 (small, visible), then 4, 5, 6, 7, 9, 10. Changes 5–7 alter the spec (confirm re-plan, one request per item, stop-on-failure) and need the operator's decisions before any code.

## Acceptance checks

Live protocol (operator, disposable projects, nothing saved): for one Story and one Epic-with-parents copy record request count, time to first row, preview, confirm and run durations from `Server-Timing`, and time to finished; compare with the Budget table; report numbers only.

Playwright, element level (settled, animations off, desktop 1100/1280/1440 px, plus `hover: none`):
- **Slot**: for at least six fixture Stories (with Blocks chip, subtask bar, dependency pills, long and short titles, with and without assignee, with and without SP) the slot's `getBoundingClientRect().right` is identical across cards within 0.5 px and its vertical centre sits on the title's first line within 1 px; the card height is identical with the slot on and off; the slot does not intersect the key link, SP, status menu, ✕ or title text; no position change after link-state fill-in and after dependency lookup resolves; 24×24 target proven with `elementFromPoint` and a tap under `hover: none`; the Epic header slot passes the same checks.
- **Popup**: header, outcome line and footer each fit (`scrollWidth <= clientWidth`) with the longest configured names; tree rows align level badge, key, title and state columns across parents and children; footer stays visible with a scrolling body (real scroll, `elementFromPoint`); one geometry assertion per control kind (checkbox, radio, Strategy picker, text buttons, primary and secondary buttons); focus returns to the trigger; hover paint inside each control; tokens computed from the chosen option (D3).
- **State**: after a mocked run ends a single link-states request is sent with only the run's keys and parent, rows and the DELIVERY-side icon reflect the server response, and no whole-scope request is sent; a failed run still refreshes; closing the popup mid-run refreshes once on finish.
- **Failure**: a mocked 400 shows Jira's field message; with D1 = (b) siblings continue, a rejected parent skips its subtree, failures list at the end, and `checking`/`not_linked`/stale/busy still stop.
- **Strategy**: a Tech copy shows existing Strategies, the remembered choice is preselected, the chosen Strategy appears as `Existing` and no new Strategy is created; fingerprint binds the id.
- **Alert**: an Initiative with neither a listed Component nor a listed Allocation is flagged, with either one it is not, and the Legacy lane is unchanged.
- Backend isolated-runner tests for changes 2–7 and 10 with `RecordingJira`, golden preview JSON unchanged except where a decision changes it, call counts at or below the Budget table, claim-table tests green.
