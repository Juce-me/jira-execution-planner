# EPM View

Use the header `ENG | EPM` switch to move between team delivery and project delivery.

## Projects and Scenario surfaces

The EPM view has two surfaces chosen by the **Projects | Scenario** switch in the header: Projects is the project board described below, Scenario is the [Scenario Planner](scenario-planner.md), which no longer exists as an ENG mode. The switch is the shared segmented control and sits right-aligned beside the Sprint, Group and Team controls; the header keeps its height and position when you change surface. On Scenario the Project picker, sub-goal controls, Sort, state tabs and collapse-all are hidden, EPM project and rollup reads are paused (not cleared), and Projects loads them again on return. Scenario is disabled, with the reason shown, until the workspace is configured, the Sprint catalog has validated, a non-completed Sprint is selected and the Department has Team ids. EPM visibility gates only reaching Scenario in the UI; a dirty Scenario draft is kept when EPM access is lost (see [Scenario Planner](scenario-planner.md#when-epm-access-is-lost)). The surface is not saved: a page load starts on Projects.

When reopening a saved EPM view, the dashboard waits for the access check before starting ordinary ENG task and alert reads. If EPM is unavailable, ENG loads as usual. Pending Planning recovery still runs.

In Active and Backlog, **All projects** shows Home cards as soon as the current project list is available while Jira loads. Expand a card to see loading progress. It stays expanded when issues arrive. Priority sorting and issue search can change the order and matching cards once Jira supplies the issues. A saved single project requests its rollup once for the selected scope.

This loading state adds no analytics event. The existing expand and collapse actions still apply. The operational load measures still record project list arrival and the completed Jira paint separately.

The Jira rollup toggle uses the shared button overlay and blue ring. Collapse all
and the settings gear use tinted circles; project, update and duplicate-issue links
underline. Passive project status keeps its resting appearance. EPM project status reuses the ENG epic status pill; the project board header does not show the Jira label, and the duplicates callout shows it as Jira-key text. The project name, Home update text and owner avatar use the app font, like the rest of the dashboard.
Hover feedback is limited to enabled controls on hover-capable devices. Desktop
and narrow progress readouts retain their placement, reveal and focus behavior;
the [design-system map](../design-system.md) records the shared control owners.

Atlassian login requests the Jira permissions and the four Home read permissions together, independently of whether EPM is enabled. In `Settings -> Connections`, **Enable EPM view** only controls the user's private view visibility; it does not request additional permissions. Existing sessions with older grants must sign in again. Home access remains checked against the user's saved EPM scope, and disabling EPM preserves that scope and its project mappings. Jira and Home reads use the same OAuth session, with no personal API-token connection or fallback.

- `Active` uses both the selected project and the selected sprint, and includes pending, on-track, at-risk, and off-track Home projects.
- `Backlog` ignores sprint and shows paused project work.
- `Archived` ignores sprint and shows completed, cancelled, or archived project work.

If `Active` has no sprint selected, the dashboard keeps the EPM project selected but does not request Jira issues until you choose a sprint.

The EPM Epic assignee and the project owner circle show a profile photo in their existing slot when one is available (`ui/PersonAvatar.jsx`); otherwise the glyph or the initials stay. The Epic assignee photo comes from the optional `assigneeAvatarUrl` on the existing slim issue payload, taken from the 32x32 Jira avatar and kept only when it is on an Atlassian-hosted avatar host (`backend/security/avatar_urls.py`). Gravatar-hosted and generated-initials avatars are never loaded. The owner circle shows a photo only when the Home owner data already carries an allowlisted URL; the OAuth `public-read-v1` Home queries omit the owner, so OAuth-mode owners stay on initials. There is no new request.

The EPM settings panel auto-detects the Atlassian site from Jira, then lets operators choose a root goal and one or more of its child sub-goals. EPM project discovery includes projects linked directly to the selected sub-goals and projects linked to their nested child goals.

EPM Jira queries stay scoped to the Jira projects in `dashboard-config.json -> projects.selected`. If an Atlassian Home project maps to Jira work outside that set, add the Jira project in Settings first.

The EPM config v2 shape stores `epm.labelPrefix`, plus one Project row per rollup with `name`, exact Jira `label`, and optional `homeProjectId`. `labelPrefix` only filters label autocomplete in `Settings -> EPM`; rollup queries use the saved full label exactly, with no wildcard or fallback.

When Home metadata is uncached, EPM reads each goal’s children and linked projects at the same time. It finishes both reads before moving to the next goal, keeping at most two Home requests in flight per discovery. Projects retain their saved sub-goal order and breadth-first ordering within each sub-goal.

Project rollups use three Jira queries:

1. Q1 finds issues that carry the Project label directly.
2. Q2 finds children of labeled Initiatives or Epics.
3. Q3 finds grandchildren under Epics discovered from Q2.

The rollup response renders a three-level hierarchy: Initiative -> Epic -> Story/Task. Labeled Epics without a labeled Initiative render as root Epics, and directly labeled Stories without a labeled parent render as orphan Stories. On the `Active` tab, the selected sprint is applied inside each Q1/Q2/Q3 JQL query; `Backlog` and `Archived` ignore sprint.

`metadataOnly` and `emptyRollup` are separate states. `metadataOnly` means the Project has no saved label, so the dashboard shows the Atlassian Home card plus `Open Settings` instead of querying Jira. `emptyRollup` means a label is saved but no Jira issues match it in the current scope.

Custom Projects are created in `Settings -> EPM` with only a name and exact Jira label. They are not backed by Atlassian Home metadata, and the server assigns their UUID on first save.

The #251 automatic-return implementation reads Home metadata before one selected or aggregate Jira rollup, then accepts both together. Loaded projects and expanded work remain visible during acquisition and failure. A successful metadata removal clears that project's canonical Jira content and prevents a rollup read for it; the selected Project ID remains held. Once current-scope metadata is accepted, a missing selected Project shows "Project unavailable", including after a successful empty list. Loading or failed initial metadata does not establish absence and preserves the saved selection; until metadata is accepted, an unresolved selection displays "All projects". Metadata cache observations and unknown rollup coverage remain distinct. See [return behavior and remaining verification gates](eng-workflows.md#return-after-an-absence).

## Quarterly project configurations

After promotion the Active tab admits its selected Sprint id through that Sprint's source (id, quarter, configuration), and the Backlog and other tabs need an explicit `quarter` (`409 configuration_required` without one). Home metadata, project labels, scope, auth and caches are unchanged and private; nothing writes to Home. A Legacy period keeps the private `issueTypes` precedence. A new period reads the exact-label Initiatives of the project and, beneath them, the Epics of the selected Sprint (Backlog: Epics without a Sprint), with no Story query and no Epic Link; hierarchy roles come from the workspace's mapped type ids and the rollup returns `hierarchyNames` read-only, so the private `issueTypes` values stay stored but never classify a new period. The structural configuration digest is part of the rollup cache generation.
