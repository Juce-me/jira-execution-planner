# My Team edit actions design

> **Status:** Design rev 3, approved and implemented (see [the executed plan](DONE-my-team-edit-actions.md) for the divergences). Branch: `feature/my-team-drag-and-capacity-edit`.

Builds on [My Team](../features/my-team.md), [the My Team design (#311)](SUPPORT-my-team-workspace-design-311.md) and Planning's Team capacity ([Planning sprint review](../features/planning-sprint-review.md), "Team capacity"). Where this design reverses a #311 decision it says so.

## 1. Intent

A Team lead works the Sprint from My Team. Five changes make the page act on what it shows: move any ticket to any teammate, fix Story Points where the person's tickets are listed, edit Team capacity in the number itself, and see ticket priority on the Epics-required alerts. Every edit updates every dependent number on screen at once and reaches Jira in the background.

## 2. Changes

1. **Drag any ticket between people.** Today only an Unassigned ticket shows the drag grip. The grip appears on every ticket of every expanded person row; dropping on another person's row assigns that ticket to them. Dropping on the Unassigned row, or on the ticket's current assignee, does nothing. Each drop writes only that ticket's own assignee through the existing scoped `my_team_people` editor; both people's totals and the Team total move once Jira confirms (the existing behavior for the Unassigned drop).
2. **Edit Story Points in the person rows.** The Story Points number on each ticket in an expanded row becomes the existing inline `StoryPointsEditor` (Enter saves, Escape cancels, no buttons). Person and Team totals, the bars and the free/over text update immediately from the typed number; Jira is written in the background; a refusal restores the previous number and shows the error under the row. Reuses the confirmed-edit patch `patchMyTeamCohorts` and its numeric rollback guard (`cohortPatch.js`) that the attention rows already use. Every ticket status is editable (my call; the attention list excludes Done only because it asks for missing points).
3. **Capacity pencil edits Jira, like Planning.** The pencil follows Planning's rule: a single readable capacity ticket for the Team and Sprint means the edit writes the ticket in Jira (`PATCH /api/capacity/<issue_key>` with `sprintName`, `teamName`, `capacity` and `expectedCapacity`), even when the ticket's value is blank; with no ticket the edit writes the stored number (application database), as today. The number shows at once as pending; a refusal restores the value Jira holds; `409 capacity_conflict` shows Jira's current value and arms the next save with it. My Team does not settle the stored number (see 2a). Everything on screen that reads capacity follows the pending value: the bar, the free/over text, the Capacity alert and the number itself. Duplicate, unreadable or unavailable tickets, a missing mutation right or a failed config check disable the pencil with the reason (never a guess). The stored number stays a mirror; the page does not depend on the database when a ticket exists.
4. **Pencil moves onto the number.** No separate editor row. The pencil is an icon at the right of the Team row's capacity total (`my-team-capacity-total`), shown while the Team block is hovered, and edits that exact number in place with an input in its slot (Enter saves, Escape cancels). The empty state ("No capacity set") keeps its "Set team capacity →" action, which opens the same inline input. The "Set capacity" attention row focuses it.
5. **Priority icon on Epics-required rows.** The existing Jira priority icon (`renderPriorityIcon` in `dashboard.jsx`, the same icon Catch Up cards use; its Critical form is the shield) sits between the key and the Summary. The priority is `epic.priority` from the Department readiness snapshot, which the backend already returns (`backend/services/story_readiness.py`). No new glyph; no priority means the existing "none" circle.

## 2a. Revision 2: review dispositions

An independent review of rev 1 was checked against the code; each point below was reproduced by reading the cited lines. The execution plan is [DONE-my-team-edit-actions.md](DONE-my-team-edit-actions.md).

- **Blocker, accepted: bind reassignment to its own editor.** `assignTo` (`MyTeamPeople.jsx`) opens an editor and then calls `submit`, which reads whichever editor is active when it runs (`useEngIssueFieldEdits.js` `submit`), and `closeEditor()` closes whichever is open. A second drop, or a delayed success, therefore crosses editors. `onScopeStale` in `dashboard.jsx` also patches Story Points from any field's acknowledgement. Fix: submit and close are bound to the editor id, issue key, field, target account and scope the drop captured; acknowledgements apply to their own field.
- **P1, accepted: selected-Team capacity only.** The Jira pencil is enabled only for one readable ticket whose whole normalized Team suffix equals the selected Team (`wholeMatchKey`, as `scenarioSizeCounted` in `my_team.py` already does) and whose Sprint token equals the value the candidate read used. A combined "Alpha, Beta" ticket, duplicate, unreadable or unsettled results stay read-only; a complete read with no ticket uses the stored path. The PATCH's own OAuth grant and permission checks stay.
- **P1, accepted: People and editors stay reachable at zero.** People shows on renderable tickets, not on summed points; the editor stays mounted while the last positive estimate is saved as zero. Missing and zero stay distinct: an untouched Enter on a missing value does not write; typing 0 writes 0.
- **P1, accepted: read ordering and uncertain outcomes.** A pending or confirmed value is held against cohort reads until a read that began after the acknowledgement returns (the existing `holdPendingValue`, which My Team's optimistic hook currently skips because it returns no `true`). After a Jira capacity save My Team forces the same re-read the header Refresh does and holds the confirmed number until it lands, because the roster and candidate cache lasts five minutes. An uncertain reassignment offers Check Jira from the drop feedback and compares assignees by account id.
- **P1, accepted: stable editor, alerts, focus.** One capacity editor serves the pencil and both CTAs, including the blank state that has no Team row today. Pending capacity shows in the number and bars; the Set-capacity alert stays until acknowledgement. Focus returns to the pencil after save or Escape. Missing-Story-Points retention tracks Story Points writes only, so a reassigned, already estimated ticket cannot become a false alert.
- **P2, changed: no database settlement from My Team.** Rev 1 copied Planning's "settle the stored number to the Jira value". A value-conditional settlement needs a new backend guard (a source-only guard cannot protect a newer same-source value), and the stored number is only a mirror the operator said we must not rely on. My Team therefore writes Jira only when a ticket exists and leaves the stored number alone; Planning keeps its own settlement and mirror. `expectedCapacity` is the raw ticket value read (null for blank, 0 for zero); with a ticket a blank draft is invalid (as in Planning), and clearing exists only on the stored path.
- **P2, accepted:** "teammate" includes any displayed person row with an account id, including "Not in current roster" ones. Same-owner and Unassigned drops send nothing. A move inside the Team keeps the Team total. `epic.priority.name` goes to the shared renderer (Critical and absent are tested). The two Story Points editors for one ticket get distinct feedback ids. One My Team capacity dispatch and each People editor (by field and host) are pinned in the design system; the capacity call carries My Team analytics attribution.
- **P2, not taken: picker for assigned tickets and keyboard or touch reveal.** Keyboard-only accessibility and touch are deprioritized by operator decision (`docs/TODO.md` Deferred, 2026-12-02). Drag is pointer-only; the pencil reveals on hover and on `:focus-within` (one CSS rule, no new interaction). Parked in `docs/TODO.md`.

## 2b. Revision 3: second review dispositions

A second review of the execution plan was checked against the code; all points held except where noted. Each is now a plan task ([DONE-my-team-edit-actions.md](DONE-my-team-edit-actions.md)).

- **Register writes first.** The write-contract guard bars My Team from any capacity adapter and counts every People `openEditor` against the assignee pins, so the registry entries, the narrowed guard and its negative tests land before any write is wired (Task 0), and the guard runs in every task.
- **One reassignment at a time.** Opening a second editor cancels the first's metadata read or undispatched write, so two overlapping drops cannot both complete. A drop while another is open is refused with a visible busy note and sends nothing; feedback cleanup belongs to the originating drop (my call: simpler than queueing).
- **Assigned-ticket drop recovery.** Reload, deliberate Retry or Discard for a stale-assignee conflict, the note rebuilt from the scoped draft after collapse or Team return, and a review prompt when the fresh assignee differs from the owner seen at drag start. Uncertain delivery keeps Check Jira, compared by account id.
- **Owner-scoped Story Points overlay.** The global `holdPendingValue` is keyed by issue and field only and would show the pending value to every reader. My Team keeps its own overlay (write token, scope generation, read order) over its cohort payload: a read started before the acknowledgement keeps the value, the first later read replaces it even when the number is equal, and Team A → B → A or Catch Up never see it.
- **Two-host Story Points contract.** A positive-to-positive People edit never creates a Missing Story Points row (retention only for genuine attention rows). `StoryPointsEditor` gets opt-in `blankWhenMissing` (an untouched Enter on a missing value writes nothing; a typed 0 writes 0) and a per-instance `feedbackId`.
- **Selected-Team capacity inputs.** Neither roster nor teams response serializes `wholeMatchKey`; the roster candidates gain `wholeMatchKey` and `sprintToken`. The settled Team row proves exact match or confirmed absence; the roster read proves readability and raw capacity. Stored-only (confirmed missing, or the deliberately unconfigured project) is separate from blocked (failed or unresolved configuration). A display label such as "2026Q4 Sprint 3" may differ from the wire token "2026Q4"; a candidate whose token differs from the Sprint is blocked.
- **Capacity reconciliation.** The issue and expected capacity freeze at open and the target is revalidated immediately before sending (not again after the CSRF wait: the write is bound to the frozen key and the server's compare-and-set protects it); a same-scope remap marks the draft "target changed". The target follows the ticket strictly: no ticket (or an empty capacity project) edits the stored number; any ticket whose Jira write is blocked (combined, other-Sprint, duplicate, unreadable, writes not enabled, setup needing resolution) shows a disabled pencil with its reason and never the stored editor. A result settles the draft that sent it even after a Team switch. The acknowledged value is held until a forced roster read (past the server cache) returns the ticket, with an explicit "Check again" if it fails; a lost response is uncertain and nothing is sent again, whatever is typed, until a read shows what Jira holds. The acknowledged value is held until a successful matching post-save read, with an explicit recheck if it fails; an explicit `currentCapacity: null` is kept as the new baseline; a lost response after dispatch is uncertain and must be rechecked before retry.
- **Fixtures and analytics.** The shared Chromium fixture gains `capacityMutationEnabled`, explicit exact, blank, blocked and confirmed-missing capacity fixtures and fails on an unexpected write; the existing number-only editor test is updated because a blank ticket now takes the Jira path. Capacity attribution is `feature_name=my_team` (`trackedFetch` forwards only `featureName`); Planning's attribution is unchanged. Item 1's "Each drop writes only its own ticket" stands; the goal text now distinguishes confirmation-based reassignment from optimistic Story Points and capacity.

## 3. Goals, non-goals, anti-goals

Goals: Jira is the source of truth for ticket assignee, Story Points and capacity; every edit is optimistic, single-issue and revertible; Planning and My Team follow one set of capacity rules.

Non-goals: dragging to Unassigned (unassigning); dragging between Teams or Sprints; per-person capacity editing; editing the stored number separately when a ticket exists; touch or keyboard-only drag (decision 2026-12-02: pointer drag is acceptable).

Anti-goals: a second copy of Planning's capacity rules that can drift; any write that touches more than its own issue key; the database silently winning over a Jira value; a new class for something an existing kind covers.

## 4. Constraints

- A Jira write element writes only its own issue key, and every new write path needs a `docs/design-system.md` contract entry and a call-site pin before implementation. New entries: person-row Story Points, any-ticket assignee drag, My Team capacity Jira write (modelled on `capacityReconcilePush`).
- Jira writes use only the signed-in user's OAuth Jira context; the capacity route already requires `write:jira-work` and verified config (`mutationEnabled`).
- Totals follow Jira only through the confirmed-edit patch or the optimistic number; background refreshes keep drafts, selection and expansion (existing learning).
- Pencil and hover: no transform in `:hover`, no `transition: all`, settled element-level Playwright assertions for the pencil and the grips.
- User-visible changes need an analytics review (events, `docs/README_ANALYTICS.md`).
- The #311 rule "My Team never calls the Jira capacity PATCH" is reversed for the capacity pencil only. My Team still never creates a capacity ticket or Team, and never uses Planning's mirror, reconcile push, previous-Sprint prefill or per-person read.

## 5. Approaches considered

Capacity save rules (item 3):

- **Shared pure rules (chosen).** Extract the rules out of `PlanningTeamCapacityCards.jsx` into one module: choose the target (ticket or stored), build the PATCH body, and classify outcomes (success, `already_current`, conflict with current value, config and target failure codes, auth). Planning's settle-to-jira step stays in Planning. Planning's card keeps its UI and refs and imports them; My Team gets a small save hook with the optimistic update. One rule set, Planning's tests protect it.
- **Lift the whole flow into a hook.** Identical behavior by construction, but a large refactor of Planning's biggest file (pending, push, abort and focus handling) with budget and regression risk that My Team does not justify.
- **Copy the rules into My Team.** Quickest; the rules drift. Rejected.

Priority icon (item 5): reuse `renderPriorityIcon` passed down as a prop (as Planning and Board already do) rather than a new component or a copy of its SVG branches.

## 6. What is left to the builder

- Where My Team gets the capacity mutation right and config (`mutationEnabled`, field id, project) and the ticket key: from the existing `/api/capacity` read Planning uses, or the My Team routes' capacity state. Verify against the code; do not add a request that duplicates a loaded read (initial load is performance-critical).
- Which Planning symbols move (`parseCapacityDraft` in `planningCapacityUtils.js`, the failure-code sets, `conflictMessage`; not the settle step) and the shared module's name and location.
- Inline editor markup inside the total slot, reusing `team-capacity-input` and the editor icon buttons; exact geometry so the Team row height does not change.
- A drop between people while a Story Points draft or assignee edit is open for the same ticket: reuse the existing hold rules.
- The "Stored number N" note beside the pencil stays (My Team no longer settles the stored number, so it can differ from the ticket).
- Test updates: `tests/test_my_team_*`, Planning capacity tests, `tests/ui/eng_my_team_*.spec.js`; skip Scenario tests (cannot affect it). `make verify` before push.
- Documentation: `docs/features/my-team.md` (Writes, Capacity value, number-only editor, People), `docs/features/alerts.md`, `docs/design-system.md` (rows and contracts), `docs/README_ANALYTICS.md`, `docs/ontology.md`, and a current-accuracy note on the #311 design and plan where they say stored-only or Unassigned-only.

## 7. Acceptance

- Dragging a ticket from person A to person B writes only that key's assignee; A's total falls and B's rises after confirmation; a refusal leaves it with A and says why.
- Typing a new Story Points number in a person row changes that person's and the Team's total before Jira answers; a refused save restores the old number and shows the error.
- With one readable ticket and the mutation right, saving capacity sends the Planning PATCH body, the number and everything derived from it update immediately, and a refusal or conflict behaves as Planning's does. With no ticket, the stored number is written. With a blocked ticket the pencil is disabled with the reason.
- The pencil appears only on hover of the Team block, sits at the right of the total, and edits in place; the Team row keeps its height.
- Each Epics-required row shows the priority icon between key and Summary.
- Planning's capacity behavior and its existing tests are unchanged.
