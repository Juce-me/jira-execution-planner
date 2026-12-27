# Alerts

The dashboard uses alert panels to highlight work that needs attention in the currently selected sprint or planning view.

## General Behavior

- Alerts are scoped to the currently selected sprint and active team group.
- Alert panels load only in Catch Up. Board, Planning, Statistics, and Scenario do not request or render the panels.
- Catch Up renders Product and Tech tasks first. After both visible task requests finish, alert enrichment, missing-info, ready-to-close, and future-backlog sources load progressively in the background without blocking the task list.
- In Legacy quarters, missing-info reads every Jira page of the Sprint's Epics and of their Stories. When either search fails partway or ends before its last page, missing-info answers with `complete: false`; a failed first Epic page is an error. In `rnd_2027` quarters a failed discovery of the Sprint's Epics is an error, and a later failed read answers with `complete: false`. An error or an incomplete answer is not cached. After an incomplete answer, a first load shows the alerts that were found; a refresh keeps the alerts already held until a complete answer arrives.
- Story readiness is a separate progressive read used by both Catch Up and Planning after Product and Tech Stories render. Planning does not start the unrelated Catch Up alert sources.
- Every Catch Up filter also filters every alert category. Story alerts use the exact visible Story set after Team, Status, Priority, Product/Tech, Project Track, search, and focused-stat filtering. Epic alerts, including Stories Required, apply the equivalent Epic fields and facet rules. Alert rows, category summary chips, and the total count all reflect the filtered result.
- Task refreshes invalidate any pending alert cohort in every ENG mode; stale responses are ignored, and the alerts reload after returning to Catch Up. A status change in Catch Up re-checks only the server-backed alerts of its own epic (a priority change re-checks none and patches a Stories Required epic's priority in the held snapshot locally; an edit whose results were all already in that status or priority changed nothing in Jira and re-checks and reloads nothing); outside Catch Up, and in Catch Up when the edited issue cannot be mapped to an epic, status and priority changes invalidate the whole cohort the same way. Story Points edits and global Refresh still reload the whole cohort.
- An ordinary Assignee confirmation in Catch Up checks Epic alerts for a parent and adds Backlog for future Legacy Sprints. A child needs only Epic alerts in a future Sprint. These roles follow the configured hierarchy. Unresolved parents and changes in Planning or Board mark the cohort stale for the next Catch Up visit. A failed, cancelled or unchanged selection starts no alert request.
- Each panel can be collapsed.
- Dismissed alert items stay hidden in the browser until the local alert state is reset.
- Postponed work is routed separately so it does not also appear in ordinary hygiene panels.

Analytics allowlist reason: no analytics event is added for automatic request scheduling or Epic classification guidance; neither is a new user action. Existing alert and filter events retain their current contract.
Search-driven alert filtering is covered by the existing privacy-bounded `app_search` event. Other filter changes retain the existing `filter_changed` contract. Alert filtering adds no event and never sends query or alert contents.

## Layout

The alerts toolbar (Hide/Show Alerts and the count chips) and every alert card sit in one bordered frame, so the block reads as its own area above the task list. Each category is a single header row: chevron, title, a one-line truncated hint, and a dark count chip that opens exactly the issues listed under it in Jira. Under it, each Team is a small team pill plus its count text, then flat rows that read as a table sharing one set of columns: Issue (small grey key, then summary) | what to fix (the note, where a category has one) | status pill | action | dismiss. On narrow screens each row stacks. The count text copies a link to that group (see [Shareable View Links](shareable-view-links.md)); the per-Team Jira link was removed, and the category chip is the Jira link.

Analytics allowlist reason: no analytics event is added; copying an alert group link reports through the existing `share_view_action` event (`workflow_action=copy_link`).

## Pinned Alert

Clicking an alert in Catch Up pins it: one sticky row directly under the filter bar (`alert-story alert-story--pinned`, `data-alert-pin`), fixed at 40px and a single line at every width. It reads Back button | issue key and summary (ellipsized) | category label | `×`. The pin is a static snapshot: it shows no status pill and no action column, so it never goes stale against an edit. The Back button is the shared `IconButton` (`icon-button--sm` with `planning-review-column-action`); the `×` is `task-remove alert-remove`. Both have at least a 24 by 24 hit area and neither is hover-gated, so both work by tap.

The pin is a rounded card like the filter bar card directly above it: the app's 10px radius and `1px solid var(--border)` border, inside the 40px box, on the filter bar card's left and right edges. The square behind its rounded corners is painted with the page background, so content scrolling under the stuck pin never shows there.

The pin carries its category's tone, the same one as that category's summary pill: a 3px left accent (an inset shadow, so the 40px box does not change; it follows the rounded corners) and the pill's light tint over the opaque page background. The category label takes the tone colour; Missing info and Empty epic (`#ad4e00`) and Blocked (`#b02a05`) use a darker label shade (`--alert-pin-label`) so every label reads at 4.5:1 or better on its tint, while the accent keeps the tone colour. Key and summary stay in their usual text colours. Missing info and Empty epic are orange, Blocked is red, Ready to close is green and the other categories are indigo. The label is preceded by the category's own icon, the one its card header shows; both read it from `ALERT_CATEGORY_STYLE` in `eng/alertPin.js`.

Clicking (or tapping, or Enter/Space on) the pin's title (`alert-story-main`) goes to the alert's target through the alert row's own handlers: the Story or Epic in the Catch Up list (`handleAlertStoryClick`), or for Stories required the Story requirement (`handleStoryRequirementClick`). One difference: a Missing info pin goes to the Story but does not open the Story Points editor that its row title opens when Story Points are missing (the pin calls `handleAlertStoryClick(key, false)`). A target hidden by the filters is revealed by clearing them, as from the row. When the alert has no target in the list (for example an Empty epic), the same fallback as the row's applies (the issue opens in Jira when a Jira URL is configured; a Story requirement shows its navigation error). The pin stays and nothing is dismissed.

What pins: every alert row's primary click and every action link, including the links that open Jira in a new tab (the link still opens). Only one alert is pinned at a time and a new click replaces the pin, whether or not the first alert was resolved. The `×` buttons in the alert list do not pin. Pin state lives in `dashboard.jsx` and renders outside the alerts panel, so it survives the panel returning nothing, loading states and task refreshes.

Back: opens the alerts panel if hidden, expands the pinned category and scrolls the alert list to just below the sticky stack. The pin stays and nothing is dismissed.

Pinned `×`: dismisses the alert if it is still live in its category (an alert already resolved by editing records no dismissal), clears the pin and scrolls to that category's block, expanding it first. If the category has no alerts left, it instead fires exactly one confetti burst (the pinned category only) and scrolls to the top; under reduced motion the scroll to the top is instant and there is no confetti. While the alert cohort is loading it never celebrates and never skips a dismissal, so a transient empty set cannot misfire. By design, while the cohort is loading `×` records the dismissal even for an identity that no longer appears, so a later reappearance in the same session stays hidden and a transient empty list never skips a real dismissal.

Pin lifetime: cleared on leaving Catch Up and on a user change of Sprint or Department group. It survives task refreshes, alert rechecks and reloads, filter clearing (including the clearing done by the alert click itself), Team changes and hiding the alerts panel. Board, Planning, Statistics and Scenario render no pin and their sticky offsets are unchanged.

Scrolling: both scrolls land below the sticky stack using the dashboard's own offsets (the compact header if it is visible at the landing position, the filter bar, and the pin if it still exists), not DOM measurement. The sticky Epic header sits directly under the pin.

Analytics allowlist reason: no analytics event is added; the pin controls are internal navigation and the pinned `×` is the same action as the list `×`. See `docs/README_ANALYTICS.md`.

## Current Alert Panels

### Missing Story Points

Shows stories that still need estimation.

Typical cases:
- story points are missing
- story points are empty
- story points are `0`

Done, killed, and postponed stories are excluded.

With OAuth editing, a row whose Story Points are missing edits them in place: click the "SP" text or number to open the input, Enter saves and Escape cancels (no Save or Cancel buttons). The same editor is used in the My Team attention list ([My Team](my-team.md)); one issue has one open editor at a time, so a row and the Story's card never edit together. The write is the existing own-key Story Points write. A fixed error lane under the row shows a failure, a stale conflict ("Changed in Jira to N") or an unconfirmed result and keeps your draft. A confirmed positive value clears the row's Story Points reason in both views; in My Team the saved row stays listed with its new value until you dismiss it or the Team or Sprint changes. Without OAuth editing the row keeps its "Fix fields" link to the card.

### Blocked

Shows stories whose current status looks blocked.

This is based on the normalized status text, so it catches blocked-style statuses even if the Jira wording varies slightly.

### Missing Epic

Shows stories that do not have a parent epic linked.

This helps catch work that is hard to track in planning, alerts, and rollups because it is not attached to an epic.

### Empty Epic

Shows epics that effectively have no actionable child work for the selected sprint.

This is a hygiene alert, not a future-planning alert. In future-planning mode, other epic alerts take precedence instead.

### Epic Ready to Close

Shows epics that are still open even though all child work items are terminal.

In practice, this means the epic looks administratively open but the work underneath it is already done, killed, or incomplete. The check uses an authoritative, fully paginated count of every non-terminal child across all sprints, so an epic with any open work — including work planned for a future sprint or quarter — will not appear here.

### Postponed Work

Shows work that belongs to a future sprint instead of the currently selected one.

This includes:
- stories already marked `Postponed`
- future-routed empty epics
- certain analysis epics in first-future-sprint planning mode

## Future-Planning Epic Alerts

When a future sprint is selected, the dashboard also uses epic-level planning alerts.

Team grouping for these alerts is driven by configured team-label mappings, and each Team may have one to three configured label aliases. An epic carrying any one of a Team's aliases matches that Team; an epic carrying two aliases for the same Team still produces exactly one match for that Team (one alert group, one Story requirement), never a duplicate. If an epic's labels match more than one Team's alias sets, it can still appear under each matching Team. The raw Jira Team field is used only when no configured team label alias matches.

### Oversized Department notice

Alert Epic discovery (Missing Team, Missing Labels, and empty-Epic alerts) is bounded to 2,000 unique open Epics and 101 Jira search pages per request. Widening a Team's label aliases widens that discovery scope; a Department whose Product or Tech scope now exceeds the ceiling gets a status notice at the top of the Alerts panel instead of a silently empty or partial Epic-alert list: "This Department is too large for Epic alerts: more than 2,000 open Epics match its Teams and labels in Product or Tech. Epic alerts are hidden; Story alerts are still shown. Narrow the Department's Teams or labels." Story alerts (Stories Required, Missing Story Points, Blocked, Missing Epic, Epic Ready to Close) keep loading and rendering normally; only the categories built from the oversized alert-scope discovery are affected.

The notice is scoped to the current Department and sprint. It clears on a Department or sprint scope change, on an explicit **Refresh**, or on the next alert load that succeeds; it never leaks into a different scope, and a delayed response from a previous scope cannot show it in the new one. Saving new aliases by itself does not re-trigger the alert load.

Terminal Epics never count toward either 2,000-Epic ceiling: alert Epic discovery excludes Killed, Done, and Incomplete Epics of any age, and Story readiness discovery additionally excludes Postponed Epics, regardless of how long ago they closed.

Analytics allowlist reason: the oversized-Department notice is an automatic status derived from an existing request outcome, not a user action, so it adds no analytics event. See `docs/README_ANALYTICS.md`.

### Backlog

Shows epics whose epic-level sprint field is explicitly empty and that have neither the selected sprint-name label nor its `_candidate` form.

Important:
- either accepted selected-sprint label form is treated as future-planning scope, so labeled epics continue to Missing Labels or Stories Required
- an epic with a concrete sprint value must not appear here, even if that sprint is not the selected future sprint
- backlog is reserved for true unsprinted epic backlog, not for “wrong sprint” or “needs story follow-up” cases

### Missing Team

Shows epics that still do not have usable team information.

If the team is missing, unknown, or cannot be matched, the epic stops here and does not continue into the label-based planning alerts.

### Missing Labels

Shows epics that match the selected future sprint by Jira Sprint value or either accepted sprint label but are missing either the accepted sprint label forms or every one of the Team's configured label aliases. A Jira Sprint value alone does not satisfy the label requirement, and an epic carrying only one of a Team's several aliases still satisfies the Team-label half of the check (it does not land here on that basis alone).

This also covers the case where the active group has no label mapping configured for that team yet.

### Stories Required

Shows one requirement per expected Team on an in-scope Epic that does not have a qualifying child Story in the selected active or future sprint. Expected Teams come only from an exact match against one of a Team's configured label aliases; an epic carrying two of the same Team's aliases still yields at most one requirement for that Team. A raw Jira Team value does not create a requirement.

The same complete Story-readiness snapshot drives the Catch Up alert and the synthetic `Story required` rows in the Catch Up and Planning hierarchies. `Done` Stories satisfy readiness for their own Team in the selected sprint, just like open actionable Stories; completed work in another sprint does not. `Blocked`, `Killed`, and `Incomplete` Stories do not satisfy readiness. A failed, partial, or stale snapshot never produces a requirement.

The alert title is local navigation to the exact `(Department, sprint, Epic, Team)` requirement and reuses the established alert-row title style. Team groups display the configured Team-catalog name, never the internal Team id. Activation clears only target-hiding list state to a truly neutral reveal state, then scrolls, focuses, and highlights the exact ghost. The scroll lands the ghost's Epic header 12px below the sticky stack when the whole Epic fits below it, and otherwise centres the ghost below the stack; at the end of the page it stops at the document end with the Epic header still in view. Known limitation: no spacing is added after the last Epic, so when the target is the last Epic only the remaining scroll is available. Its header can then sit several hundred pixels below the stack, with the previous Epic's content and its sticky header above it; the header, the ghost and their highlight are fully visible and uncovered. The Epic reveal stops re-aiming as soon as another scroll (a script, a scrollbar drag, another handler) moves the page away from its aim, so it never fights a later scroll. The hierarchy ghost is the Jira-opening action. Dismissing the alert entry does not hide the hierarchy row. The panel's headline count remains a unique-Epic count even when one Epic has requirements for multiple Teams.

## Quarterly work configuration (combined model)

After a workspace is promoted to quarterly work configurations, a quarter handled by the combined (`rnd_2027`) model reads Epics as the planning leaves and Initiatives as their parents; Legacy quarters are unchanged. The Backlog, Missing Team and Missing Labels parent-hygiene panels are retired for these quarters (no lists and no requests), because an Initiative legitimately has no Sprint and an optional Team. Missing Story Points and Missing Sprint/Team checks run on the Epic leaves, discovered from the selected-Sprint Epics and checked across every Epic under their Initiatives. Empty and Epic Ready to Close are derived in the client from each Initiative's Epic children and appear only when that child read is complete (`childDataComplete`); a partial or failed read never produces a missing-child or closure requirement (`derive_parent_alert_state` in `backend/services/planning_work.py` pins the intended Empty/Ready/Postponed/waiting rules in tests but is not yet called by a route). Stories Required shifts to expected Team Epics under the Initiative whose labels match the Team aliases. Terminal discovery exclusions and the 2,000-Initiative/101-page ceiling apply as above. Verification: `tests/test_planning_work_profiles.py`, `tests/test_work_structure_classification.js`.

Alert titles, summary pills, reasons, pin notes and the `<child> required` requirement card name each level by the Jira issue type the administrator selected for its role in Settings -> Project config -> Field mapping (captured on every Save; in the new model a full Catch Up read also refreshes the planning and parent names Jira returned; Legacy reads report no `workTypes`, so Legacy names change only on Save), falling back to the model defaults (Legacy Story/Epic/Initiative, new model Epic/Initiative/Objective) when nothing is captured. Counts are singular at 1 in every configuration ("1 Epic required", "1 Story required"), and running text lowercases a name unless it is an acronym. The requirement card draws the child level's dashed placeholder glyph (bookmark at level 0, bolt at level 1). Verification: `tests/test_catch_up_entity_names.js`, `tests/ui/work_structure_catchup_warnings.spec.js`.

Story readiness and dependency reads carry the viewed quarter's configuration selectors (`quarter`, `configurationId`, `configurationRevision`, `configurationDigest`) in the query string; the `/api/dependencies` body is exactly `{keys, refresh}` and any other field is `400 invalid_dependencies_request`. A readiness answer reports a configuration gap only as `story_readiness_configuration_invalid` with a `reason` (`team_labels_missing` with the unlabeled Teams' names, `team_labels_shared`, `teams_missing`, `teams_duplicate`, `projects_missing`, `fields_missing`), shown in the viewed model's names ("Epics Required needs a Team label ..."); Department gaps say "Open Settings", work-configuration gaps say an administrator can fix them. A failure to load the Department or configuration is `story_readiness_unavailable` (Retry), never "incomplete". `configuration_scope_changed` re-reads the configuration silently, and `configuration_required` or a Sprint the configuration does not admit shows no readiness notice because the quarter notice names it. Verification: `tests/test_quarterly_catchup_routes.py`, `tests/test_quarterly_catchup_warnings.js`, `tests/ui/work_structure_catchup_warnings.spec.js`.

## My Team attention (#311)

My Team shows one flat "Needs your attention" list for the selected Team, built from the same rules as Catch Up (`eng/alertRules.js`, `myTeam/attentionItems.js`) and drawn with the Catch Up alert composition (`myTeam/MyTeamAttention.jsx`). It has four categories in this order, each under a heading that carries the verb: Decide · Epics required (from the shared Department readiness snapshot, narrowed to the Team; each row shows the Epic's priority icon between the key and the Summary; the action is Create in Jira, or Open Initiative when no create target resolves), Decide · Set team capacity (one readable capacity ticket with no value and no stored number; Set capacity opens the capacity editor on the Team total), Coordinate · Blocked and Fill info · Missing Story Points (both from the Team cohort; their action opens the Story in Catch Up after clearing facet filters only, ruling R1, so the saved Teams selection stays, and Missing Story Points focuses the Story's inline Story Points input; when Catch Up cannot show the Story, because the saved Teams leave the Team out or Catch Up's loaded scope for the Sprint does not hold it, the row offers a plain Open in Jira link instead, decided before the click). Missing Labels, Empty and Waiting stay Catch Up only. Four rows show, then Show N more / Show less (the expand sends `select_content` with bucketed counts only). The toolbar names the Sprint ("items need your attention in <Sprint>" for the Team's lead or delivery owner).

The list exists only for the DELIVERY structure and the current or a future Sprint: a previous Sprint and an unavailable Sprint state (an unresolved active Sprint or a missing Sprint id) show no block, the Legacy structure shows no block either (no "not available" panel), and a catalog state other than active or future makes only Epics required unavailable. Readiness is the one shared `useStoryReadiness` read (no second request; My Team keeps only a held copy of its answer): My Team enables it with its scope-settled signal, so a restored My Team reads it once per admitted Sprint id, a Team switch, a previous Sprint, the Legacy structure and Catch Up to My Team on the same scope read none, and the manual Refresh forces exactly one read through the alert refresh nonce (only while the gate is open, so a Legacy Refresh leaves no forced read behind for Catch Up). `useHeldReadiness` keeps the last good snapshot for the same scope: a failed re-read keeps the rows with "Last updated" and Retry, a 403 shows the access note for Epics required alone with Request access, a cold failure shows "Epics required unavailable" with Retry beside the other categories, a Department or work-configuration gap offers Open Settings (or says an administrator can fix it) and any other refused scope offers Refresh; "Nothing needs your attention in <Sprint>" with the check time appears only when every category was read completely, Epics required included (before its first read it says it is checking). Dismissal uses the existing lists (issue keys shared with Catch Up and restored with the group snapshot; composite ids for Epics required and Set team capacity). Verification: `tests/test_my_team_attention_view.js`, `tests/test_my_team_attention_items.js`, `tests/ui/eng_my_team_attention.spec.js`, `tests/ui/eng_my_team_request_counts.spec.js`.

## Alert Precedence

An epic is routed to the first matching planning alert:

1. Postponed Work
2. Backlog
3. Missing Team
4. Missing Labels
5. Stories Required

This avoids the same epic showing up in multiple planning panels at once. In practice, an epic with a filled sprint or either accepted selected-sprint label should bypass Backlog and continue into the later planning checks.

For an active sprint, Story-readiness failures on Epics with either accepted sprint label route to Stories Required after Postponed work; unrelated analysis-waiting candidates remain Waiting, and only remaining empty candidates reach Empty Epic.
