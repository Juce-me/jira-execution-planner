# My Team

My Team is the fifth ENG mode, beside Catch Up, Planning, Board and Statistics. It shows one Team for one Sprint: who is on it, what needs its lead's attention, and how its Sprint capacity compares with the work assigned. Its user-initiated changes are listed under [Writes](#writes). Design and decisions: [My Team workspace design](../plans/SUPPORT-my-team-workspace-design-311.md); execution record: [My Team workspace plan](../plans/DONE-my-team-workspace-311.md).

## Who sees it and how it opens

- The mode is visible to every signed-in user of an ENG workspace. A person's role is personalization only, never authorization: every read returns only what the caller's own Jira token can read.
- The Department is the scope. My Team searches only the selected Department's Teams, for roles only the current Sprint's capacity tickets. A Department always has at least one configured Team.
- The header Sprint selector drives the whole page (the docs say Sprint, not quarter). There is no All work option and no My Team Sprint control.
- The header Teams control stays enabled and becomes a single-Team picker. Choosing a Team here never overwrites your saved multi-Team selection for the other modes; leaving My Team restores it.
- Which Team opens first: a Team where you hold a role in the current Sprint (the remembered Team if it is one of them, else the alphabetically first); with no role, the Department's remembered Team; else the alphabetically first Team. The role is read from the Team's Sprint capacity ticket: the reporter is the team lead, the assignee is the delivery owner, a watcher is a member.
- The remembered Team is a browser-local preference (key `jira_dashboard_my_team_v1`, one Team per workspace and Department). Only an explicit picker change writes it; a link, the default rule and any fallback never do. A remembered Team that left the Department is ignored.
- Opening My Team from another mode, restoring it, or following a `mode=my-team` link works as for the other modes. A Sprint that is not in your catalog opens on the current active Sprint with a notice. Share links: [Shareable view links](shareable-view-links.md).
- A first read issues no My Team request until the Department, the Sprint value and the Sprint catalog attempt have settled.

## Page states

State lines (bold title, one sentence, the next action) replace blocks that cannot be shown: Sprint state unavailable (pending catalog: Retry; no active Sprint: choose one in the header; ambiguous Sprint or no Sprint board: Open Settings, or ask a tool administrator), Capacity project not visible to you, Team capacity is not configured, Team capacity could not be read, Roles may be incomplete, Choose a Team. Every Team stays selectable in all of them. A rate-limited read says how long Jira asks you to wait. A header Refresh re-reads the My Team data from Jira; returning after an absence re-reads it through the cache.

## Team strip

The strip shows the lead (larger avatar), the delivery owner and one avatar for every Team Member, with the member count and the Sprint's capacity ticket as a link that opens it in Jira. A person with several roles appears once with all labels. Clicking a member avatar scrolls the page, with a short eased move, to that person's People row and highlights it. States: Members not set yet (a future ticket without watchers), Roster unavailable (the watcher list is restricted or the roster could not be read), Showing N of M members (a partial list, never presented as complete), and the duplicate-ticket choice when a Team has more than one capacity ticket for the Sprint. A previous Sprint's roster is the ticket's watchers as Jira lists them today, with no history label.

### Join team

A person with no role on any Team of the Department sees Join team on the selected Team in the current Sprint. It adds only your own account as a watcher of that Team's Sprint capacity ticket, with no approval. The server decides eligibility and refuses without writing when the Sprint is not the active one, the role search or candidate set is incomplete, you already hold a role anywhere in the Department, or the Team has no ticket, a duplicate or an unreadable one. Roster loading and the role read are live and uncached for this check. After a successful join you are a member and the button is replaced by "You joined this Team." The copy beside the button notes that Scenario Planner counts watchers as the Team's size in team lane mode. The browser never sends a ticket key or account id: the route takes only the group, the Team and the Sprint value.

The provisional Join constants (12 s dispatch gate, 3 reserved confirmation attempts, 8 s cooldown, 10-minute local evidence TTL) are not verified against Jira's search lag: only the write itself was measured live (add 204, repeated add 204, removal 204) and no live Join write has been performed from the app. Treat the evidence TTL as unverified.

## Needs your attention

A flat list of the Team's items, shown for a current or a future Sprint on the DELIVERY structure. A previous Sprint and a Legacy-structure Sprint show no block. Category headings carry the verb once; rows carry no verb.

| Heading | Source | Row action |
| --- | --- | --- |
| Decide · Epics required | the Department readiness snapshot narrowed to this Team (shared with Catch Up); each row shows the Epic's priority icon between the key and the Summary | Create in Jira, or Open Initiative when no create target resolves |
| Decide · Set team capacity | a single readable capacity ticket with no value and no stored number | Set capacity, which opens the capacity editor on the Team total and focuses its input |
| Coordinate · Blocked | the Team's work in the Sprint, status contains Blocked | opens the Story in Catch Up after clearing facet filters only, or Open in Jira when Catch Up cannot show it |
| Fill info · Missing Story Points | the Team's work with no Story Points (null or 0), excluding Killed, Postponed and Done | the Story Points slot is the editor |

Four rows show at once; Show N more reveals the rest under the same headings and Show less collapses them. The badge counts undismissed items, not visible rows. Dismiss uses the same lists as Catch Up: an issue key dismissed in one category or view is hidden everywhere, Epics required and Set team capacity dismiss by their own composite id. Missing Labels, Empty and Waiting stay in Catch Up. Held and failed reads keep the last good rows with "Last updated" and Retry; a capped cohort says "Showing the first 250 items" rather than claiming completeness. Full rules and request counts: [Alerts](alerts.md#my-team-attention-311).

**Create in Jira.** The link opens Jira's own create screen and writes nothing from here. It prefills the title as `[<Team mnemonic>] <Initiative title>` (a leading "Request:" removed), the reporter as the signed-in user, the Department Components resolved to Jira components by name, the Team and Sprint, and the parent Initiative by key in the system Parent field. The retired Parent Link field is no longer sent. The description names the parent, Team and Sprint.

**Long summaries.** A row title cut off with an ellipsis shows its key and full summary in the shared in-app readout on hover; a title that fits shows nothing.

**Story Points in place.** In a Missing Story Points row, click the "SP" text or the number to open the input: Enter saves, Escape cancels, there are no Save or Cancel buttons. The same editor appears in the Catch Up alert rows for Missing Story Points. A saved row stays listed with its new value until you dismiss it or the Team or Sprint changes; a failed or conflicting save keeps your draft with the error in a fixed line under the row. It writes only that issue's key.

## Capacity and People

The capacity summary, sort control, legend and Assigned SP and Logged SP headings stay together below the compact controls while you scroll through people and tickets. Selecting an avatar brings the person into view below those headings.

**Capacity bar.** One bar for the Team: Done, In progress and Left (Left is grey) with Assigned SP and Logged SP on the right, the total against the capacity, and "N SP free", "At capacity" or "N SP over". For a Sprint that is current or completed, Incomplete (orange) and Killed (gray) have their own segments; Killed work is not counted in the total. A future Sprint shows the total against the capacity with the already-taken part in blue and the rest grey, and no Killed or outcome split. Hovering a segment shows an in-app readout. Status buckets follow the Department's board status mapping.

**Capacity value.** The ticket's value (0 included) wins; otherwise the effective stored number: the Team's own number for the Sprint, else the number inherited from an earlier Sprint (labelled with its Sprint). The stored number is the same database value Planning's Team capacity uses, so a number set in either place shows in the other. When the ticket differs from a stored number, "Stored number N" is shown beside the pencil. A duplicate, unreadable or unavailable ticket makes the capacity unavailable (a dash and the reason), never a guess.

**Capacity editor.** The pencil sits to the right of the capacity total and shows on hover over the Team row; the input takes the number's slot with Save and Cancel icons, so the row keeps its height. Enter saves, Escape cancels, and focus returns to the pencil. Which number it edits follows the capacity ticket: with one exact ticket for the Team and Sprint (a blank ticket included) it writes that Jira ticket with the same mechanics as Planning's pencil (the old value is sent so a change made in Jira since is reported as a conflict with Retry), and the total, bars and "N SP free" move at once; an unconfirmed save says so and offers Check again. The target follows the ticket strictly, as in Planning: when the ticket is confirmed missing, or the capacity project has no tickets at all, it edits the stored number (0 to 10000, at most two decimals; clearing removes your own number; last write wins); whenever a ticket exists it never edits the stored number. A ticket whose Jira write is blocked (combined, other-Sprint, duplicate or unreadable, Jira writes not enabled, a capacity setup that needs resolving) shows a disabled pencil with the reason, and while the Team's tickets are still loading or failed to read the pencil stays hidden. An acknowledged number stays shown until a read past the server cache confirms it, and a failed read-back offers Check again. A refused save keeps the draft with Retry and Discard. Set team capacity in the list and the blank-state link open this same editor.

**People.** One row per person: the roster (watchers, lead, delivery owner), everyone assigned work in the Team's cohort, and an Unassigned row when needed. The two bars share a scale across people and unassigned work. A person with work who is not on the ticket is labelled "Not in current roster"; with a restricted roster the rows fall back to assignees labelled "from work". Sort (Name, Assigned SP, Done, In progress, Left, Logged SP) is a dropdown in the panel header; you are listed first, Unassigned last. A click expands the person's issues: key (a link that opens the issue in Jira), status pill and Story Points. Each assigned or unassigned ticket can be reassigned in place, either with the Assign picker (the shared assignee editor) or by dragging the grip left of the key onto another person's row; either writes only that ticket's own assignee, and the ticket and its capacity move to that person once Jira confirms (a refused drop keeps it where it was and says why; a ticket reassigned in Jira since you picked it up asks before it is overwritten; one reassignment runs at a time). The Story Points of these tickets edit in place (Enter saves, Escape cancels); the person's and the Team's totals move at once and revert if Jira refuses. A partial cohort says so rather than showing totals as complete.

### Logged SP and Log work

The thin strip under each status bar shows time on assigned tickets in teal and contributions in purple. While Jira loads, a grey strip marks pending worklogs. Hover the upper bar for statuses or the lower strip for logged work. Keyboard focus shows both. The app converts Jira time to Logged SP at 80 hours per point and rounds only after summing. Logged SP includes visible Jira worklogs by the lead and members on Department planning tickets in the selected Sprint. The Sprint name defines the calendar quarter for totals and Log work. For example, 2026Q4 includes October 1 through December 31 even if Jira activated the Sprint later. Each entry counts in full on its started date using the offset Jira supplies. Only direct planning-ticket logs count. Sub-task time is excluded. Members without assignments still appear. Zero means the completed scan found no matching entries for that account. A dash means unknown or ineligible.

On first open, My Team uses Jira’s worklog index to find tickets with entries by eligible people. It also checks tickets counted last time, Log work targets and changes found during verification. A new entry can be missing while Jira updates its index, even when a row shows zero. Use **Refresh tasks and sprints from Jira** to check every listed planning ticket directly. A large Department may take several minutes. Progress appears while the scan runs and a retry resumes from saved pages. If the roster is restricted, request **View voters and watchers** access in Jira. Incomplete scans never supply new totals.

After verification, My Team can show your dated results for five minutes. After that the values clear and the status line says when they expired; nothing rescans on its own. Returning to the tab only re-checks your access and shows the stored result. Use **Refresh tasks and sprints from Jira** to request a fresh scan; it reads every ticket directly. A second tab waits for a running scan and shows its result. The spinner appears while the previous verified result remains valid. A known access denial or expiry clears it. Jira changes during a scan may appear on the next refresh. Expand a person for assigned tickets followed by **Contributor Tickets**. Moving a ticket keeps credit with its authors.

Choose **Log work** on a ticket, enter minutes, a duration like `1d 4h` or `0.5SP`, check the date and save. This appends work as you, even on another person’s row. It leaves estimates unchanged. A viewer outside the roster can save without adding to roster totals. If confirmation is uncertain, check the ticket’s work log and date in Jira, then select **I checked Jira**. **Retry worklogs** only reads and cannot dismiss this warning. A save invalidates affected totals until Jira confirms the readback.

## Writes

- Log work uses `POST /api/my-team/worklogs/<issue_key>` for one ticket with the signed-in viewer’s OAuth. The server verifies the displayed key and immutable issue ID and sends the selected date as noon in Jira’s timezone. Contributor copies have no other write action.

- Story Points (Jira): `POST /api/issues/<issue_key>/field`, the signed-in user's OAuth, its own issue key only.
- Join team (Jira): `POST /api/my-team/join`, the signed-in user's own watcher entry on the one ticket the server resolves.
- Assignee (Jira): the same field route, one ticket's own key, from the picker or a drag.
- Team capacity (Jira): `PATCH /api/capacity/<issue_key>` on the one exact capacity ticket, the signed-in user's OAuth, attributed `feature_name=my_team`.
- Stored Team capacity (application database only): the existing `assignee-capacity` routes, only for a confirmed-missing ticket or an unconfigured capacity project.

My Team never creates a capacity ticket or a Team in Jira and never calls Planning's mirror or reconcile, the previous-Sprint prefill or the per-person capacity read, and it does not write the stored number after a Jira save. Contract entries: [design system](../design-system.md#write-ownership-and-effect-inventory).

## Routes and data

- `GET /api/my-team/worklogs` loads after roster admission for a current or previous Sprint. Version 2 returns progress and a nullable complete snapshot. A second tab waits during admission. Continuations resume per-viewer PostgreSQL checkpoints written in one-second batches and flushed at slice exit. Tab return uses `check=1`. Manual Refresh uses `restart=true`, which starts a new scan instead of resuming one. Every scan reads only the tickets named by worklog-author discovery, the previous snapshot, app saves and closing changes, 12 at a time; time just logged directly in Jira on any other ticket appears once Jira’s worklog index includes it. Migration `20261218_0025` adds snapshots, per-ticket save revisions and an OAuth identity epoch. See the [verification plan](../plans/DONE-my-team-worklog-snapshots.md).

- `GET /api/my-team/teams`: the Department's Teams with names, the active Sprint state, capacity state and the viewer's roles. `GET /api/my-team/roster`: the selected Team's roster. `POST /api/my-team/join`. All three are no-store, OAuth-only and per user; there is no role-based 403.
- The Team cohort (Capacity, People and the attention rows) is one read of `GET /api/tasks-with-team-name` for the selected Team and Sprint, up to 250 items; a capped or incomplete read is labelled partial.
- Readiness for Epics required is the one shared `useStoryReadiness` read, not a second request.
- Sources: `backend/routes/my_team_routes.py`, `backend/services/my_team.py`, `backend/services/my_team_join.py`, `backend/services/my_team_transport.py`, `frontend/src/api/myTeamApi.js`, `frontend/src/myTeam/`.

## Load performance

In **Settings → Admin → Performance**, select **My Team**. The charts show elapsed seconds from opening the view or changing Department, Sprint or Team. Choose **initial** or **refresh** under Scope to separate these loads from manual refreshes. Refresh starts at the click, including the Sprint catalog wait.

- **SP** ends when the Team row first paints complete Assigned SP. Partial “at least” counts are excluded.
- **Time Logged** ends when the row first paints verified Logged SP. An authorized snapshot can satisfy a new open. Refresh waits for the new scan even while the old totals remain visible.

The timers overlap. A verified zero counts, and a failure on one side leaves the other measurement intact. Polls and background checks add no samples or Jira reads. Each Monday UTC week in the 30-day window shows independent counts, averages, medians and p95s. A gap means there was no successful measurement for that side.

The existing CSRF-protected performance endpoint accepts one UUID per successful paint. The `my_team` surface stores the metric enum (`sp` or `logged`) in the existing lane JSON and duration in milliseconds. The admin report returns `myTeamWeekly`. See [storage and access tests](../../tests/test_load_performance.py), [request counts](../../tests/ui/eng_my_team_request_counts.spec.js) and [weekly chart tests](../../tests/ui/load_performance.spec.js).

## Analytics

`eng/my_team` pageview, the Team picker, row expand, Show more, People sort, Story Points edits (`source_surface=my_team`) and Join (`my_team_action`) are documented in [Analytics](../README_ANALYTICS.md#my-team). No event carries a Team, person, key or account id. Pinning the summary is passive layout behavior. **I checked Jira** dismisses a local guard. These actions have no separate analytics event and send no ticket data.

## Verification

Backend: `tests/test_my_team_roles.py`, `test_my_team_routes.py`, `test_my_team_transport.py`, `test_my_team_join.py`, `test_my_team_cohort_meta.py`, `test_my_team_stored_capacity_contract.py`. Frontend unit: `tests/test_my_team_*.js`. Chromium: `tests/ui/eng_my_team_*.spec.js` (shell, strip, capacity, completed-Sprint colours, attention, Story Points, Join, request counts, config save).

## Known gaps

Deferred work is in [TODO](../TODO.md): All work, the update wall, a landing default, a Delivery-owner Department view, adding other people to watchers, per-person spread, in-app Epic creation. Keyboard-only access and touch are not supported by decision.
