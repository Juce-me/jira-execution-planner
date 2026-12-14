# My Team edit actions Implementation Plan

## Outcome

Implemented with changes. The implementation is now the source of truth: the per-task divergences are recorded in the execution-status table. Behavior is documented in [My Team](../features/my-team.md) and [alerts](../features/alerts.md); the writes are registered in [design system](../design-system.md).

## Current Accuracy

Partially accurate: the goal, the write contracts and the verification still apply. The Jira capacity write is enabled by the My Team `teams` body (`capacityMutationEnabled`), not by Planning's capacity read; the editor lives on the capacity total; the stored number is never settled after a Jira save and there is no post-CSRF pre-send revalidation (both recorded in `docs/TODO.md`). A review pass (after Task 7) made the capacity target strict by ticket (a ticket never edits the stored number), forced the read-back past the server cache, settled drafts by their own scope, hardened the drop gate and the Missing Story Points rows, and made optimistic estimates survive racing reads.

> **Status:** Done. Executed in branch `feature/my-team-drag-and-capacity-edit` (all seven tasks; the PR is added after it exists). Kept for audit context only.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reassign any ticket by drag (confirmation-based), edit Story Points in the person rows and Team capacity in place (both optimistic, capacity written to Jira like Planning when a ticket matches), and show priority on Epics-required alerts.

**Architecture:** Register each write in the design-system contract and its guard first; bind each field edit to the editor and drop that opened it; keep optimistic Story Points in an owner-scoped My Team overlay (never the global pending hold); extract Planning's pure capacity rules into one module used by Planning and a new My Team save hook.

**Tech Stack:** React 19, esbuild, `node --test` units (`tests/test_*.js`), Playwright Chromium (`tests/ui`), Flask services, `unittest`.

**Spec:** [SUPPORT-my-team-edit-actions-design.md](SUPPORT-my-team-edit-actions-design.md) (rev 3; section 2a and 2b hold the review dispositions). Shipped behavior: [My Team](../features/my-team.md).

## Execution status

| Task | State |
| --- | --- |
| 0 Register writes, narrow guard | Done (commit "Register My Team capacity and person-row Story Points writes before wiring") |
| 1 Bind edits to editor and drop | Done. Divergence: `openEditor` keeps returning the metadata promise; the drop reads its editor from `getState().activeEditor` right after the call. The late-acknowledgement action is computed inside the hook (`staleAckAction`) so `dashboard.jsx` gains no import line (its ceiling is exact). `submit`'s signature is pinned in the write-contract guard. |
| 2 Reassign any ticket by drag | Done. Divergences: the grip, drop targets and notes work on every ticket (`assign` goes to every row already; `useMyTeamShell.js` needed no change); the picker and a drop share one pinned `openAssign(key)` call (`myTeamAssign.pins` has one pin). A refused drop now offers Retry and Discard (scoped draft), not Dismiss. `assignee` `checkJira` equality by `accountId` and the collapse / Team A→B→A note rebuild are covered by the existing draft path and `getDraft`; no Chromium spec for the stale-conflict and busy notes yet (unit-tested only). |
| 3 Story Points in person rows | Done. Divergences: the overlay (`estimateOverlay.js`) is fed by `useMyTeamTasks`' existing cohort patcher (optimistic, confirmed and rollback already flow through it), so `dashboard.jsx` is unchanged and there is no `markUncertain` / `settle`; an unconfirmed edit is held by the controller's scoped draft, and an acknowledged value is held until a read dispatched after it arrives. `useMyTeamShell.js`, `MyTeamAttention.jsx`, `attentionItems.js` and `cohortPatch.js` needed no change. Not covered by a test: the alert editor's `feedbackId` is left to its default. |
| 4 Priority icon on Epics-required rows | Done. The icon sits inside the single tracked link between the key and the Summary; `renderPriorityIcon` reaches the model through the existing `attention` object (same dashboard line, so the line ceiling is unchanged). Not verified: a screenshot of a long Summary's ellipsis next to the icon. |
| 5 Shared capacity rules and target | Done. `teamCapacityRules.js` holds the moved symbols (Planning imports them; `planningCapacityUtils.js` re-exports `parseCapacityDraft`) plus `buildCapacityPatch` and `classifyCapacityFailure` (a response with no error code is `isUnconfirmed`). Roster `candidates[]` gain `wholeMatchKey` and `sprintToken` (the summary pattern now has named groups `token` and `suffix`; `my_team_join.py` reads `suffix`). `jiraCapacityTarget` also takes `teamName`, `sprintValue` (compared with `sprintToken`) and `ticketsComplete`, and normalizes the selected Team like the server (`normalizeCapacityTeamName`). It is exposed as `capacityModel.jiraTarget`; `capacityMutationEnabled` reaches the shell through the existing `attention` object (same dashboard line). `useMyTeamRoster.js` needed no change. |
| 6 Inline capacity editor on the total, Jira write | Done. Divergences: the pencil and input sit in the total's slot (one editor model `edit` for the Jira, stored and blocked branches; the head pencil and the form row are gone); the column holding the total is 9.5rem so the editor fits without moving the Team row's height; `mutationEnabled` comes from the My Team `teams` body (`capacityMutationEnabled`, from the route's already loaded capacity config) because Planning's `/api/capacity` read does not run in My Team mode; the target is strictly by kind (review fix): a ticket never reaches the stored editor, whatever blocks its Jira write (`mutation_disabled`, a capacity setup that needs resolving, combined, Sprint-mismatched, duplicate, unreadable), so the pencil is disabled with an actionable reason, hidden while loading or after a failed read, and only a confirmed-missing ticket or an empty capacity project edits the stored number; a result settles the draft that sent it even after a Team switch, an acknowledged number is spent only by a forced read past the server cache (failed read: Check again), an uncertain write is never resent before Check Jira; no post-CSRF pre-send revalidation (the write is bound to the frozen ticket key and expected capacity, and the server's compare-and-set protects it). |
| 7 Docs, analytics, verification | Done. Docs updated (`my-team.md`, `alerts.md`, `README_ANALYTICS.md` with the `feature_name=my_team` capacity `api_result` row and the allowlist reason, `ontology.md`, `TODO.md`, `design-system.md`); added a backend test for `capacityMutationEnabled`, an analytics attribution test and the busy-drop spec. |

## Global Constraints

- A Jira write element writes only its own issue key; each write path is registered in `docs/design-system.md` with a call-site pin, and the guard (`tests/test_design_system_write_contract.js`) passes, **before** the path is wired (Task 0). Run that guard, `tests.test_codebase_structure_budgets` and the dashboard budget check in every task before its commit.
- Writes use the signed-in user's OAuth; the capacity PATCH keeps its `write:jira-work` and `mutationEnabled` checks. My Team never creates a capacity ticket, never uses Planning's mirror, reconcile push, previous-Sprint prefill or per-person read, and never settles the stored number.
- Reassignment is confirmation-based (totals move after Jira confirms). Story Points and capacity are optimistic (totals move on a valid Enter) with rollback.
- One reassignment at a time: a drop while another drop's write is open is refused with a visible busy note and sends nothing (my call: smaller than queueing, and the shared hook keeps one active editor).
- Reuse existing classes and components (`StoryPointsEditor`, `IssuePersonEditor`, `team-capacity-input`, `renderPriorityIcon`); a new class for an existing kind is a review-stop. No transform in `:hover`/`:active`, no `transition: all`; hover and geometry changes ship with settled element-level Playwright assertions.
- Background reads preserve drafts, selection, expansion and focus; held values are scoped to their write token and fence.
- Pointer drag only; keyboard-only and touch items go to `docs/TODO.md` Deferred (decision 2026-12-02), except `:focus-within` pencil reveal and focus restore.
- Focused runs skip Scenario-specific tests; the full publication gate (`make verify`) is not narrowed. Run `npm run build` before Chromium; use `.venv/bin/python`; no push without operator confirmation.

## Review Focus

- A drop while another drop is open: refused with a note; the first completes; a late success never clears the newer note.
- A Team switch after dispatch: the late assignee acknowledgement never changes local Story Points and never patches the current Team's cohort.
- An intervening reassignment between drag start and the write: review prompt, no silent overwrite.
- A read started before an acknowledgement, a newer Jira read with the same number, Team A → B → A and Catch Up during a save: the pending or confirmed estimate shows only in its own scope and only until a later read replaces it.
- A positive-to-positive People edit never creates a Missing Story Points row; an untouched Enter on a missing value writes nothing, an explicit 0 writes 0.
- A combined "Alpha, Beta" ticket, a candidate whose Sprint token differs from the wire token, a remote clear (`currentCapacity: null`), a write that landed before its response was lost.

---

## File map

- Modify `frontend/src/eng/useEngIssueFieldEdits.js`, `frontend/src/eng/engIssueFieldEditUtils.js`, `frontend/src/dashboard.jsx` (`issueFieldEdits` call: `onScopeStale`, `onOptimistic`, `onRevert`; `capacityMutationEnabled` into My Team), `frontend/src/issues/StoryPointsEditor.jsx`, `frontend/src/api/capacityApi.js` (analytics forward).
- Modify `frontend/src/myTeam/MyTeamPeople.jsx`, `MyTeamCapacityPanel.jsx`, `MyTeamAttention.jsx`, `StoredCapacityEditor.jsx`, `myTeamPeople.js`, `myTeamCapacity.js`, `useMyTeamShell.js`, `useMyTeamTasks.js`, `useMyTeamRoster.js`, `attentionItems.js`, `cohortPatch.js`, `styles/eng/my-team.css`.
- Create `frontend/src/eng/teamCapacityRules.js`, `frontend/src/myTeam/estimateOverlay.js`, `frontend/src/myTeam/useMyTeamCapacityWrite.js`.
- Modify `frontend/src/eng/PlanningTeamCapacityCards.jsx`, `planningCapacityUtils.js` (import shared rules; behavior unchanged); `backend/routes/my_team_routes.py` (`_roster_body` candidate fields).
- Docs and guards: `docs/design-system.md`, `tests/test_design_system_write_contract.js`, `docs/features/my-team.md`, `docs/features/alerts.md`, `docs/README_ANALYTICS.md`, `docs/ontology.md` (touched sections only; never line 3), `docs/TODO.md`, `docs/plans/README.md`, the #311 design and plan (current-accuracy notes).
- Tests: `tests/test_eng_issue_field_edits.js`, `test_my_team_people.js`, `test_my_team_capacity_state.js`, `test_my_team_attention_items.js`, `test_my_team_cohort_patch.js`, `test_my_team_routes.py`; create `tests/test_team_capacity_rules.js`, `test_my_team_estimate_overlay.js`, `test_my_team_capacity_write.js`, `tests/ui/eng_my_team_edit_actions.spec.js`; update `tests/ui/my_team_fixture.js` and `tests/ui/eng_my_team_capacity.spec.js`.

Before each task confirm every modified file exists and re-read the symbols named; line numbers are from base commit `847c4170`. All new UI spec titles start with `edit actions:` so one `--grep "edit actions"` runs them all.

---

### Task 0: Register the writes and narrow the guard

**Files:** Modify `docs/design-system.md` (write-ownership inventory and the My Team Capacity and People row), `tests/test_design_system_write_contract.js` (lines 519-540 `storedCapacityPolicy`, 643-658 `myTeamAssignPolicy`).

**Interfaces:** Produces registry entries `myTeamCapacityWrite` (one adapter file `frontend/src/myTeam/useMyTeamCapacityWrite.js`, the one named import `updateCapacity` from `api/capacityApi.js`, one pinned dispatch), `myTeamPersonStoryPoints` (host `my_team_people`, field `storyPoints`), and an updated `myTeamAssign` pin list (the drop site and the Unassigned picker).

- [ ] **Step 1: Write failing guard tests** in `tests/test_design_system_write_contract.js`: `My Team capacity: only useMyTeamCapacityWrite.js imports updateCapacity, named, one dispatch`; `My Team capacity: any other myTeam file importing capacityApi, updateCapacity or /api/capacity fails`; `People: openEditor sites equal the registered pins by field and host`; `People: an unregistered field or host fails`. Negative cases patch a synthetic source map with the forbidden import or an extra `openEditor(` call and expect the policy to throw.
- [ ] **Step 2:** Run `node --test tests/test_design_system_write_contract.js`; expect FAIL.
- [ ] **Step 3: Implement** the registry entries in `docs/design-system.md` and narrow the two policies: allow exactly the registered adapter path and symbol, keep every other My Team file barred from `capacityApi`/`jiraIssueApi`, and count `openEditor` calls per registered pin (field and host), not by total.
- [ ] **Step 4:** Run the guard; expect PASS (the adapter file does not exist yet, so the policy tolerates its absence until Task 6 and fails if it exists unregistered).
- [ ] **Step 5: Commit** `test: register My Team write paths before wiring them`.

### Task 1: Bind a field edit to its editor and drop

**Files:** Modify `frontend/src/eng/useEngIssueFieldEdits.js`, `frontend/src/eng/engIssueFieldEditUtils.js`, `frontend/src/dashboard.jsx` (`onScopeStale`), `frontend/src/myTeam/MyTeamPeople.jsx`; Test `tests/test_eng_issue_field_edits.js`, `tests/test_my_team_people.js`.

**Interfaces:**
- Produces: `submit(value, { editorId } = {})` sends nothing and returns `null` when `state.activeEditor?.id !== editorId`; `openEditor(descriptor)` resolves to the opened editor (`{ id, issueKey, field, host, scope }`); pure `staleAckAction(ack): { kind: 'patch', issueKey, jiraField, value } | { kind: 'none' }` in `engIssueFieldEditUtils.js` (only `field === 'storyPoints'` yields a patch); `dashboard.jsx` `onScopeStale` calls it and still marks the stale cohort for that scope.
- Produces in `MyTeamPeople.jsx`: a drop record `{ token, issueKey, editorId, targetAccountId, ownerAtDragStart }`; busy refusal when a drop record is open; feedback cleanup (`setDropKey`, `closeEditor`) only when `record.token` is still the open drop.

- [ ] **Step 1: Write failing tests** (each must fail on base): in `test_my_team_people.js` with a fake `edits` object, `the drop callback submits and closes only the editor it opened`; `a second drop while one is open is refused with a busy note and sends nothing`; `a late success of drop 1 never clears drop 2's note` (drop 2 only after drop 1 settles); in `test_eng_issue_field_edits.js`, `submit with a stale editorId sends nothing`; `staleAckAction: an assignee acknowledgement is kind none, a storyPoints one is a patch`; `after a Team switch an assignee acknowledgement changes no local Story Points and patches no current cohort` (drive `onScopeStale` through the extracted function and the cohort patch registry).
- [ ] **Step 2:** Run `node --test tests/test_eng_issue_field_edits.js tests/test_my_team_people.js`; expect FAIL.
- [ ] **Step 3: Implement** the signatures above. The drop callback captures the editor returned by `openEditor`, and uses it for `submit(person, { editorId })` and `closeEditor(undefined, editor.id)`.
- [ ] **Step 4:** Run the same command (PASS), the write-contract guard (PASS) and `tests.test_codebase_structure_budgets`.
- [ ] **Step 5: Commit** `fix: bind My Team field edits and drops to their own editor`.

### Task 2: Reassign any ticket by drag, with recovery

**Files:** Modify `MyTeamPeople.jsx`, `myTeamPeople.js`, `useMyTeamShell.js` (offer `assign` for every person row), `useEngIssueFieldEdits.js` (assignee `checkJira` equality by `accountId`); Test `tests/test_my_team_people.js`, `tests/test_eng_issue_field_edits.js`, `tests/ui/eng_my_team_edit_actions.spec.js`.

**Interfaces:**
- Produces `dropTargetFor(row, dragSource): boolean` (true only for a row with an `accountId` that is not Unassigned and not the ticket's current assignee; non-roster people with an account id included); `dropNoteState(editsStatus, record): { text, actions: Array<'checkJira'|'reload'|'retry'|'discard'|'confirm'|'dismiss'> }`.
- Behavior: after metadata loads, if the fresh assignee `accountId` differs from `ownerAtDragStart`, hold in a review state (`confirm` or `discard`) and send nothing until `confirm`; `conflict` offers Reload then Retry or Discard (the scoped draft is cleared only by Discard or a confirmed save); `unknown` offers Check Jira; the note is rebuilt from the scoped draft after the row collapses or the Team is left and re-entered.

- [ ] **Step 1: Write failing tests:** `dropTargetFor` cases (Unassigned, current owner, no account id, non-roster person); `a drop on the current owner or Unassigned makes zero requests`; `a within-Team move keeps the Team total`; `an intervening reassignment prompts review and sends nothing until confirmed`; `a stale-assignee conflict offers Reload, then Retry or Discard, and a draft no longer blocks the next submit after Discard`; `the note returns from the scoped draft after collapse and after Team A → B → A`; `assignee Check Jira compares by accountId`; Chromium `edit actions: a drag moves the totals after confirmation`, `edit actions: a refused drop keeps the ticket and says why`, `edit actions: a second drop while one saves is refused with a busy note`, `edit actions: a stale-assignee conflict is recoverable`.
- [ ] **Step 2:** Run the two unit files; expect FAIL.
- [ ] **Step 3: Implement** as above using only the existing hook methods (`openEditor`, `submit`, `reload`, `checkJira`, `discardDraft`, `closeEditor`). The grip appears on every ticket (existing `.my-team-drag-grip`); the Assign picker stays Unassigned-only.
- [ ] **Step 4:** Unit (PASS), guard (PASS), `npm run build && npm run test:frontend:ui -- eng_my_team_edit_actions.spec.js --grep "edit actions: a (drag|refused|second|stale)"` (PASS).
- [ ] **Step 5: Commit** `feat: drag any My Team ticket to another person`.

### Task 3: Owner-scoped Story Points overlay and person-row editing

**Files:** Create `frontend/src/myTeam/estimateOverlay.js`; Modify `frontend/src/issues/StoryPointsEditor.jsx`, `MyTeamPeople.jsx`, `MyTeamCapacityPanel.jsx` (`hasWork`), `MyTeamAttention.jsx`, `useMyTeamShell.js`, `useMyTeamTasks.js`, `cohortPatch.js`, `attentionItems.js`, `frontend/src/dashboard.jsx` (`onOptimistic` and `onRevert` for `my_team` go to the overlay; neither returns `true`, so the global hold is never taken); Test `tests/test_my_team_estimate_overlay.js`, `test_my_team_people.js`, `test_my_team_attention_items.js`, `test_my_team_cohort_patch.js`, UI spec.

**Interfaces:**
- Produces `createEstimateOverlay()`: `begin({ scopeKey, issueKey, value, base }): token`, `acknowledge(token)`, `refuse(token)`, `markUncertain(token)`, `settle(token)`, `apply(payload, { scopeKey, readStartedSeq }): payload`, `nextSeq(): number`. Rules: an entry applies only to payloads of its own `scopeKey` (group, Sprint, Team and fence generation, so A → B → A starts clean); pending and uncertain entries always apply; an acknowledged entry applies to reads that started before its acknowledgement and is removed by the first successful read that started after it, even when the number is equal (token-based, never numeric comparison); `refuse` restores `base` only while the token's value still shows. `useMyTeamTasks` stamps each read with `nextSeq()` at dispatch and runs `apply` on its payload; Catch Up and other readers never see the overlay.
- `StoryPointsEditor` gains opt-in props `blankWhenMissing` (a missing value opens an empty input; Enter on an empty untouched input closes unchanged and writes nothing; typed `0` writes `0`) and `feedbackId` (default unchanged), and My Team passes `people:<key>` and `attention:<key>`.
- `hasRenderableTickets(rows): boolean` in `myTeamPeople.js` drives People visibility. `savedKeys` retention takes only edits whose host is `my_team_attention` and field `storyPoints`.

- [ ] **Step 1: Write failing tests:** overlay unit cases `a read started before acknowledgement keeps the confirmed value`, `a newer read with the same number still clears the entry`, `refusal restores base only where the value still shows`, `Team A → B → A and a Catch Up read never show another scope's entry`, `uncertain stays until settled`; `People shows when the Team's tickets sum to zero`; `the editor stays mounted while the last positive estimate is saved as 0`; `untouched Enter on a missing value sends nothing and typed 0 sends 0`; `a positive-to-positive People edit creates no Missing Story Points row`; `two editors for one ticket have distinct feedback ids`; Chromium `edit actions: Story Points in a person row move the totals before Jira answers`, `edit actions: a refused estimate restores the number and shows the error`.
- [ ] **Step 2:** Run `node --test tests/test_my_team_*.js`; expect FAIL.
- [ ] **Step 3: Implement** the overlay and wire it; render `StoryPointsEditor` (`task-inline-sp`) for the number in `PersonIssues` under the registered host and field; bind submit, discard and delayed close to the editor id for both hosts.
- [ ] **Step 4:** Unit (PASS), guard and budgets (PASS), UI `--grep "edit actions: (Story|a refused estimate)"` (PASS).
- [ ] **Step 5: Commit** `feat: edit Story Points in My Team person rows`.

### Task 4: Priority icon on Epics-required rows

**Files:** Modify `MyTeamAttention.jsx`, `attentionItems.js`, `useMyTeamShell.js`, `dashboard.jsx` (hand `renderPriorityIcon` down), `styles/eng/my-team.css` only if the heading needs a slot; Test `tests/test_my_team_attention_items.js`, UI spec.

**Interfaces:** each Epics-required row gets `priority: epic.priority?.name || ''`; `MyTeamAttention` passes `renderPriorityIcon(item.priority, item.key)` between the key and the Summary inside `my-team-attention-heading`, leaving the single tracked key-and-summary link and its ellipsis unchanged.

- [ ] **Step 1: Write failing tests:** `a row carries epic.priority.name`; `an absent priority is ''`; Chromium `edit actions: Critical shows the shield between key and Summary, the Summary keeps one link and its ellipsis`, `edit actions: an absent priority shows the "None" label`.
- [ ] **Step 2:** Run `node --test tests/test_my_team_attention_items.js`; expect FAIL.
- [ ] **Step 3: Implement** as above.
- [ ] **Step 4:** Unit, guard and budgets (PASS); UI `--grep "edit actions: (Critical|an absent)"` (PASS).
- [ ] **Step 5: Commit** `feat: show priority on My Team Epics-required rows`.

### Task 5: Shared capacity rules and the selected-Team target

**Files:** Create `frontend/src/eng/teamCapacityRules.js`, `tests/test_team_capacity_rules.js`; Modify `PlanningTeamCapacityCards.jsx`, `planningCapacityUtils.js`, `myTeamCapacity.js`, `useMyTeamShell.js`, `useMyTeamRoster.js`, `backend/routes/my_team_routes.py` (`_roster_body`), `dashboard.jsx` (`capacityMutationEnabled` into My Team); Test `tests/test_my_team_capacity_state.js`, `tests/test_my_team_routes.py`, `tests/test_planning_capacity_utils.js`.

**Interfaces:**
- Produces in `teamCapacityRules.js` (moved from Planning, text unchanged): `parseCapacityDraft(text)`, `TARGET_FAILURE_CODES`, `CONFIG_FAILURE_CODES`, `conflictMessage(currentCapacity)`, `fixedErrorMessage(error)`; new `buildCapacityPatch({ sprintName, teamName, expectedCapacity, capacity })` and `classifyCapacityFailure(error): { code, isConflict, isAuth, isUnconfirmed, currentCapacity /* number | null | undefined */, configSuppress, invalidTarget }` (an explicit `currentCapacity: null` is preserved).
- Backend: each roster `candidates[]` entry gains `wholeMatchKey` and `sprintToken` (the token its summary matched, `my_team.py:454-465`); exact payload tests in `test_my_team_routes.py` (existing shape at `:89-105` updated).
- Produces `jiraCapacityTarget({ teamRow, roster, selectedTeamKey, mutationEnabled, capacityConfigured }): { kind: 'jira', issueKey, expectedCapacity /* raw ticket value: number or null */, sprintName /* the candidate's sprintToken */, teamName } | { kind: 'stored', reason: 'confirmed_missing' | 'unconfigured' } | { kind: 'blocked', reason }`. `jira` only when the settled Team row proves exactly one ticket, the roster read shows it readable, its `wholeMatchKey` equals the selected Team (casefolded) and mutation is enabled; `stored` only for a confirmed missing ticket on a complete read, or the deliberately unconfigured capacity project (distinct from failed or unresolved configuration, which is `blocked`); duplicate, unreadable, combined, token-mismatched and unsettled results are `blocked` with the reason the pencil shows.

- [ ] **Step 1: Write failing tests:** rules (Planning's exact strings, explicit-null conflict kept); `a combined "Alpha, Beta" ticket is blocked for Alpha`; `a blank exact ticket is jira with expectedCapacity null`; `a zero ticket gives expectedCapacity 0`; `a display label "2026Q4 Sprint 3" with wire token "2026Q4" is valid`; `a candidate sprintToken that differs from the Sprint is blocked`; `confirmed-missing and unconfigured are stored, failed and unresolved configuration are blocked`; `a selected duplicate does not collapse to a single editable ticket`; route payload tests for `wholeMatchKey` and `sprintToken`.
- [ ] **Step 2:** Run `node --test tests/test_team_capacity_rules.js tests/test_my_team_capacity_state.js tests/test_planning_capacity_utils.js` and `.venv/bin/python tests/run_isolated_runtime_tests.py tests.test_my_team_routes`; expect FAIL.
- [ ] **Step 3: Implement** by moving the named symbols out of Planning (Planning imports them) and adding the new functions and payload fields.
- [ ] **Step 4:** Same commands (PASS); guard and budgets (PASS); Planning's Chromium capacity specs after `npm run build` (unchanged).
- [ ] **Step 5: Commit** `refactor: share Planning capacity rules and resolve My Team's Jira target`.

### Task 6: Inline capacity editor on the total, Jira write

**Files:** Create `frontend/src/myTeam/useMyTeamCapacityWrite.js`, `tests/test_my_team_capacity_write.js`; Modify `MyTeamCapacityPanel.jsx`, `StoredCapacityEditor.jsx`, `useMyTeamShell.js`, `useMyTeamRoster.js`, `frontend/src/api/capacityApi.js` (forward `featureName: 'my_team'` through `trackedFetch`, which forwards only `featureName` today), `styles/eng/my-team.css`; update `tests/ui/my_team_fixture.js` and `tests/ui/eng_my_team_capacity.spec.js`.

**Interfaces:**
- Produces `useMyTeamCapacityWrite({ target, scopeGeneration, backendUrl }): { editor, pending, held, status, error, open(), save(text), discard(), recheck() }`. `open()` freezes `{ issueKey, branch: 'jira'|'stored', scopeGeneration, expectedCapacity }`; `save` revalidates the frozen target and generation immediately before sending and again after the CSRF wait (via the client's pre-send hook), and a same-scope remap (different key or branch) marks the draft "target changed" and requires reopening. Success sets `held = value` until a successful roster read that matches the issue key and started after the acknowledgement; if that read fails, `held` stays visible with an explicit `recheck()` ("Check Jira") path. A conflict re-arms with `currentCapacity`, including `null`. A lost response after dispatch is `uncertain`: no retry until `recheck()` reads Jira. The stored branch delegates to the existing stored-capacity store and is unchanged.
- UI: pencil at the right of `.my-team-capacity-total`, revealed on Team-block hover and `:focus-within`, input in the total's slot (Team row height unchanged), focus returns to the pencil after save or Escape; the blank state renders the total slot with `—` so the pencil, "Set team capacity →" and the "Set capacity" attention row share one editor; the pending number drives the number, bars and free/over text while the capacity alert stays until acknowledgement; a blank draft is invalid on the Jira branch and clears only on the stored branch.
- Fixtures: `my_team_fixture.js` adds `capacityMutationEnabled`, explicit exact, blank, blocked (combined) and confirmed-missing capacity fixtures, handles `PATCH /api/capacity/<key>` explicitly and fails the test on any unexpected write; `eng_my_team_capacity.spec.js` (the number-only editor test, `:339-363`) is updated so the blank-ticket Team now takes the Jira path and the stored path is covered by the confirmed-missing fixture.

- [ ] **Step 1: Write failing tests:** hook units `save sends buildCapacityPatch with the raw ticket value as expectedCapacity`; `a remap of the ticket or branch marks the draft target changed`; `Team A → B → A never sends the old draft`; `a conflict with currentCapacity null becomes the new baseline`; `a write that landed before its response was lost is uncertain until rechecked`; `a failed post-save read keeps the held value and offers recheck`; `a stale result for another scope is dropped`; Chromium `edit actions: capacity pencil sits on the total, shows on hover and keeps the Team row height`, `edit actions: Escape and save return focus to the pencil`, `edit actions: the blank ticket edits Jira with expectedCapacity null and writes no database number`, `edit actions: the blank state, its CTA and the Set-capacity row share one editor`, `edit actions: a combined ticket shows a disabled pencil with its reason`, `edit actions: a confirmed-missing ticket saves the stored number`, `edit actions: a refused capacity save restores Jira's value`.
- [ ] **Step 2:** Run `node --test tests/test_my_team_capacity_write.js`; expect FAIL.
- [ ] **Step 3: Implement** the hook, the editor and CSS on existing icon-button classes, the analytics forward, and the fixtures; remove the old editor row only after the inline editor covers its states (draft kept across Retry, Discard, unconfirmed).
- [ ] **Step 4:** Unit (PASS), the write-contract guard (PASS, adapter now registered), budgets (PASS), `npm run build && npm run test:frontend:ui -- eng_my_team_edit_actions.spec.js eng_my_team_capacity.spec.js` (PASS). Capture settled before and after screenshots of the capacity block and describe the difference.
- [ ] **Step 5: Commit** `feat: edit My Team capacity in place and write the Jira ticket`.

### Task 7: Docs, analytics, verification

**Files:** Modify `docs/design-system.md` (row text: pencil on the total, grips on every ticket, editor inventory), `docs/features/my-team.md` (Writes, Capacity value, editor, People), `docs/features/alerts.md`, `docs/README_ANALYTICS.md` (the My Team capacity call is attributed `feature_name=my_team` and is pinned; Planning's attribution is unchanged; the new My Team actions or the allowlist reason), `docs/ontology.md`, `docs/TODO.md` (keyboard and touch items), the #311 design and plan current-accuracy notes.

- [ ] **Step 1:** Update the docs above; pin the My Team capacity event and Planning's unchanged attribution in a unit test next to the analytics tests.
- [ ] **Step 2:** Run `.venv/bin/python -m unittest tests.test_agents_md_learnings tests.test_codebase_structure_budgets` and `node --test tests/test_design_system_write_contract.js`; fix ceilings or digests only for touched hooks per the project learning.
- [ ] **Step 3:** Run `PATH=/opt/homebrew/opt/node@20/bin:$PATH make verify`; expect every required stage to pass; record elapsed time and verdicts.
- [ ] **Step 4:** Rename this plan to `DONE-my-team-edit-actions.md` with a status note naming the branch and head commit, an Outcome and Current Accuracy; update all links, the design's status and the README entry; commit.
- [ ] **Step 5:** Wait for operator confirmation, then run the publication transaction (AGENTS.md section 10).

---

## Self-review

- Spec coverage: items 1 to 5 map to Tasks 2, 3, 6, 6, 4; review 1 blocker and P1 items to Tasks 1, 3, 5 and 6; review 2 blockers (guard first, overlapping drops) to Tasks 0 and 1; recovery, overlay, two-host contract, capacity inputs, reconciliation and fixtures to Tasks 2, 3, 5, 6; the P2 items to Tasks 4, 6 and 7.
- Open verification items for the executor (read before editing): where `capacityMutationEnabled` and the candidate Sprint token reach My Team without a new request; how `capacityConfigured` distinguishes unconfigured from failed; that `closeEditor(reason, editorId)` honors a stale id (confirmed) and `submit` does not (Task 1 adds it).
- Names used across tasks: `submit(value, { editorId })`, `staleAckAction`, `dropTargetFor`, `dropNoteState`, `createEstimateOverlay`, `hasRenderableTickets`, `jiraCapacityTarget`, `buildCapacityPatch`, `classifyCapacityFailure`, `useMyTeamCapacityWrite`.
