# My Team · Jira worklogs
Status: executed
Type: feature

## Design and scope

Can a lead see who actually worked on a ticket without losing the assignment picture? Keep the [Capacity panel](../../../frontend/src/myTeam/MyTeamCapacityPanel.jsx) and [People](../../../frontend/src/myTeam/MyTeamPeople.jsx) interaction in My Team. Use the existing Team and Sprint. The [inline prototype](../../../assets/mockups/my-team-worklogs.html) uses synthetic data and simulates saves locally.

## Selected compact design

Use My Team’s [SegmentBar](../../../frontend/src/myTeam/MyTeamPeople.jsx) with the compact worklog variant specified in the [implementation plan](../../plans/DONE-my-team-worklogs.md). Project Track is a visual reference only. The assigned bar is 16px tall with a 2px gap above the 4px logged strip. Split the main bar by assigned SP in the original [My Team](../../../frontend/src/myTeam/MyTeamPeople.jsx) order and colors. Done is green, In Progress blue and To Do blue-gray. Use the same classes for the legend and hover readout. Right-align Assigned SP then Logged SP outside the bars. The team shows assigned versus capacity and a separate logged total. Each person’s logged total combines teal work on assigned tickets and purple contributions. Show 0 for confirmed zeroes and an em dash for Unassigned logged SP. Use regular-weight numbers without comparison symbols. Show a grey loading strip while worklogs are pending. Hover for the breakdown of that track or focus for both.

Show the team workload separately against capacity. Include unassigned work in the team total and identify it in the caption. Within a quarter use the largest assigned or logged total across people and Unassigned as the shared scale. Hide the axis and gridlines. Compare the synthetic Q3 and Q4 cohorts using the quarter selector. Start with all rows collapsed. A person with no assigned points can still have contributions. Only people with tickets expand. Keep the name, role and chevron on one line. Opening the row turns the chevron down and connects the avatar to a tinted ticket region labelled by the person’s name. Show the Contributor Tickets heading whenever the person has contributions, including when there are no assigned tickets. Empty rows remain drop targets. Flat ticket rows show the person's logged SP, with the assigned estimate in the adjacent column for owned tickets. Unassigned tickets show their estimate.

Convert durations to SP once on ingestion, using the operator-approved 80 hours per point. Sum before rounding and display only SP. Preserve Jira estimates.

## Request validation and acceptance

| Request | Observable check |
| --- | --- |
| Keep My Team | Retain team strip, Sprint, status and points. Sort and expand people independently. |
| Show time per person | Sum only the selected author's entries. Show team total and a split by assignment. A zero-log person remains visible. |
| See time on assigned tickets | Use compact rows with key, summary, status and logged SP, including zeroes. Sum all entries by this person on one flat row. Omit other names and all-author totals. |
| See other contributions | List assigned tickets first, then contributed tickets including unassigned work. Omit product and category headings. Never allocate their points to the contributor. |
| Reconcile the Jira example | With 5 days/week and 8 hours/day, 8 + 5 + 2 + 2 days gives 136h assigned. Another author's 5 days gives 40h contributed. The issue total is 176h. Check both perspectives, including the same issue appearing only once per person. |

## Log work

Place **Log work** at the right edge of every ticket, including unassigned and contributor copies. Open a small anchored form showing the issue key and signed-in author. Time spent accepts positive minutes, Jira durations such as `1w 2d 4h 30m`, or a standalone SP amount such as `0.5SP`. Preview the SP credit. Date defaults to local today. Require a date in the selected Sprint so a saved entry appears in the totals. The demo uses calendar quarters. Cancel or Escape discards the draft.

Save appends one entry as Ari Bennett, the demo viewer. Open DEMO-107 under Eli, enter 2d and select a Q4 date. Ari gains 0.2 SP under Contributor Tickets, Eli and the assignee keep their credit, and the team gains 0.2 SP. Repeated saves on the same issue aggregate into one row. No change to estimates, remaining time or owner. The prototype saves in memory only.

In production, show the signed-in author and lock Save across copies of that ticket while submitting. If the account, workspace or Sprint changes before submission, close the draft and require a fresh action. Keep correctable input errors in the form. If Jira may have received the entry, show “Check Jira before logging again” and never resubmit automatically.

After confirmation, show “Work logged. Updating totals…” until the new entry appears in the readback. Keep the last totals marked stale if the read fails or Jira search lags. Retry refreshes totals only. When the viewer is outside the roster, confirm the save and explain why it will not appear in team totals.

## Prototype write contracts

```json
{"control":"[data-log-work]","callSite":"workForm.onsubmit","writer":"saveWork","allowedKeys":["boundTicket.key"],"field":"logs","author":"viewer","storage":"memory"}
```

```json
{"control":".my-team-drag-grip","callSite":"view.ondrop","writer":"moveTicket","allowedKeys":["draggedTicket.key"],"field":"owner","storage":"memory"}
```

Only assigned and unassigned source rows expose a grip. Drop on a different roster member. Keep worklogs with their authors and recalculate both people. Contributed copies allow only Log work. Reject foreign drags and drops onto Unassigned. Reload resets the fixture.

## Production design for review

The [implementation contract](../../plans/DONE-my-team-worklogs.md) owns discovery, authorization, formatting, caching and verification limits. Use the calendar quarter named by the selected Sprint and eligible member and lead account IDs. Compare the worklog start date in its supplied offset. Keep both columns fixed for every sort. Preserve one decimal for estimates and up to two for logged SP. Show visible-worklog coverage and partial states separately from confirmed zeroes.

## Outcome

Implemented as a synthetic compact prototype. The Q4 team has 22 SP of 24 assigned and 11.63 SP logged. Dina illustrates excess logged work, Eli contributions only and Noah an empty row. Q3 demonstrates a different scope. The prototype simulates reassignment and work logging locally and resets on reload. The review copy lives under `assets/mockups/` outside production sources.

## Current Accuracy

Updated 2026-12-18 for the compact prototype and [implementation plan](../../plans/DONE-my-team-worklogs.md). The application now uses scoped Jira reads and signed-in saves. The prototype remains independent of Jira.
