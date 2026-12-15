# User Onboarding

In authenticated workspace-database mode, ordinary first run can include four phases:

1. Choose an eligible existing Department, or choose **Add Department** to create, duplicate, or repair one.
2. Configure the draft in the real Settings → Departments → Department setup editor.
3. Complete a verified **Save and continue**.
4. Start the onboarding module for the screen the user is currently using, when that module is still incomplete and the dashboard is on a desktop-sized viewport.

The configuration guide and dashboard tour never run together. Completed users are not replayed automatically. See [ENG Workflows](eng-workflows.md) for the full operational behavior and Jira discovery rules.

## Phase 1: choose or add a Department

Mandatory Department selection applies on ordinary first visits. Choose a Department with at least one Team and press **Continue**. Search is always visible and long names wrap. A [shared link](shareable-view-links.md) automatically saves its eligible Department as your first favorite and opens the view directly. If the save fails, choose **Open shared view** to retry or select another Department and choose **Continue without link**.

**Add Department** opens the choice between a clean Department and a source-explicit duplicate. An existing Department without Teams offers **Configure** instead; the guide's Teams step cannot be passed without a Team. Create, duplicate, and repair prepare the edited Department as the user's pending favorite and visible Department, then open the Department setup editor; they do not write preferences while the user is still choosing.

JSON, file, and environment configuration modes keep their shared-default behavior. Those modes and Basic-auth mode do not automatically run or replay the tour and do not write onboarding state. The personal selection and tour flow is available only with Atlassian OAuth and workspace-database Department configuration.

## Phase 2: guided configuration

The guide points at the real Settings controls for Department name, Teams, optional Components, favorite, and visibility. The Department name is edited only in the left list; a narrow window exposes it through the **Departments** button. At least one Team is required. Components can be skipped with **Continue without components**.

Cancelling before any shared save restores the captured Settings draft and returns to the chooser. Once a shared section has been saved, the guide stays in recovery so committed shared work is not presented as cancelled or rolled back.

## Phase 3: verified save

**Save and continue** saves shared Department configuration first, then private preferences. The private preference stores the one favorite Department and the visible Department set for the signed-in user; it never changes the workspace's shared default.

Each successful shared save is verified against the returned workspace configuration. If a later shared section fails, retry continues with only the work that remains. If shared Department configuration succeeds but the private preference fails, the shared change remains saved and the user receives a preference-only retry. The dashboard does not load Department-scoped data until the verified personal selection succeeds.

## Phase 4: screen-scoped onboarding

If you arrived through a shared link during first run, the dashboard defers automatic modules for this visit, including on mode changes and Settings entry. Manual replay remains available. Deferral leaves completion unchanged.

Onboarding has five independent modules: Catch Up, Configuration, Planning, Board, and Statistics. Catch Up starts automatically only when Catch Up is the current screen. Configuration starts on the first real Settings open; Planning, Board, and Statistics start after the user selects each tool through the normal ENG mode control. Scenario has no onboarding module. Completing one module never launches or navigates to another.

Catch Up covers its dashboard controls, hierarchy, Jira handoff, and read-only Priority, Project Track, and Status menu previews. After the field previews, its final header-control sequence is **Switch tools**, **Search**, **Open in Jira**, **Refresh data**, **Settings**, then **Tour complete**. These steps return the page to the header controls, point out that Settings can add or manage Departments, do not click Settings, do not select another tool, and do not programmatically navigate to another surface. **Next** remains enabled throughout onboarding. On a field-preview step, clicking **Next** or the highlighted field opens the preview; once it is open, clicking a preview choice, the preview surface, the same field again, or **Next** closes it and advances exactly once. Escape closes the preview without advancing. No preview chooses a value or mutates Jira. Missing or unavailable targets are omitted or use explanatory fallback steps only where the catalog defines one, so no coachmark points at an absent control.

Each module persists independently across logins. **Finish**, **Skip onboarding**, and Escape complete only the active module after the server confirms the canonical completed-module list. A failed write keeps that module open with a retryable error; an expired session uses the app-wide sign-in recovery. Closing or leaving a module before completion writes nothing, and that module restarts at its first step on its next real open. A stale completion from an older screen may update the canonical completed list, but it cannot close a newer screen's tour. The legacy `onboardingDone` value is derived as true only when all five modules are complete.

Configuration points to the real Department Team editor. It never adds, removes, or saves a Team automatically. The other modules likewise never change the active sprint, Department scope, Teams, favorite, Priority, Project Track, Jira Status, or selected tool except through the user's own normal interaction.

Board guidance focuses the real Board canvas across its collapsed workflow rails and expanded Epic lane, keeping the full-width spotlight to the rails' 340-pixel height instead of extending down the full Epic list. Its copy identifies Board as the Department Epic view and points to Settings for group Board configuration. Statistics guidance focuses the real statistics view selector and explains that its views cover delivery, planning, and collaboration.

Screen-scoped onboarding is desktop only. At viewport widths of 760px or less it stays closed, while the first-run Department chooser, configuration, and ordinary Settings routing continue to work. An incomplete module remains eligible and starts at its first step when that screen is next opened at desktop width. Mobile dashboard-tour work is deferred in GitHub issue #151.

Existing boolean preferences migrate without replaying completed users: legacy `onboardingDone: true` becomes all five modules complete, while legacy `onboardingDone: false` becomes no modules complete.

## Replay from Settings

In Atlassian OAuth workspace-database mode, **Run onboarding again** remains at the right of the Settings header across tabs. It is disabled while any Settings section is dirty or saving. Starting replay resets all five completed modules. Only after that reset succeeds does Settings close, ENG Catch Up become active, and the Catch Up module start on desktop. A failed write keeps Settings open and leaves the previous state unchanged.

On a mobile-width dashboard, choosing **Run onboarding again** still resets all modules, closes Settings, and returns to Catch Up, but no tour is shown. Catch Up begins at its first eligible step when the dashboard is next opened at desktop width. Mobile dashboard-tour work remains deferred in GitHub issue #151.

Replay does not alter Department visibility, the saved favorite, dashboard scope, sprint, or Team selection. Users who have already completed onboarding are not replayed automatically.

## Analytics and privacy

Onboarding reuses `settings_action` with fixed `started`, `completed`, and `skipped` workflow actions. Every event includes the canonical `module_id`: `catch-up`, `configuration`, `planning`, `board`, or `statistics`. The source is only `first_run` or `settings`; successful completion and skip are emitted only after persistence succeeds. Individual step views, target activation, and Next/Back navigation add no onboarding-specific event. The normal Priority, Project Track, and Status menus retain their existing safe options-open analytics. Privacy is unchanged: events never include step text or ids, Department/Team/sprint names, issue keys or summaries, URLs, search values, or user/workspace identity.

## A Department without Teams is fixed in place

Outside first run, a Department in use with no Team (a stored legacy one, or one just created) opens Settings straight to Departments → Department setup with that Department selected, once per page load. The existing configuration coachmark (`first-run-configuration-guide`) is anchored on that Department's Teams picker with the copy "This Department needs at least one Team"; in this mode it shows no step counter or buttons and does not trap focus or inert the dialog, so Settings can still be closed. The Teams search stays visible. The bubble clears as soon as a Team is added. Save stays blocked with the message `Department "X" must include at least one Team.` while the Department in use has none. The dashboard tour module is deliberately not used for this prompt: the tour persists completion and skips completed modules, which a required fix must not. Jira is not called on this path and no analytics event is emitted (allowlist row in `docs/README_ANALYTICS.md`). Verified by the Chromium case "a Department in use without Teams opens Settings on it..." in `tests/ui/shared_department_groups.spec.js`, which also asserts the bubble sits on the picker and takes a screenshot.
