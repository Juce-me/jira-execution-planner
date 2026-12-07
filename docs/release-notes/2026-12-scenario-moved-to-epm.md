# Scenario Planner moves to the EPM view

Scenario Planner is no longer an ENG mode. It is a surface inside the EPM view, next to Projects, switched with the **Projects | Scenario** control.

What changes for users:

- Open **EPM**, then choose **Scenario**. The ENG mode control no longer lists Scenario.
- The Scenario header shows Sprint, Department group and Team, so the scope is visible in the view.
- The admin "everyone can use Scenario" switch is gone. Anyone who can see the EPM view can use Scenario. Users without the EPM view (Enable EPM, Home read scopes, Home access) do not see it.
- A Department needs at least one Team. A Department without Teams cannot be saved. If the Department you use has none, Settings opens on it and asks you to add a Team.
- Drafts, history, collaboration and the blocked Jira write-back behave as before. Drafts stay shared per workspace and scope.
- A dirty draft now survives a sign-in after a session expiry (it is restored with the Scenario view).

Action for administrators: add Teams to any Department that has none before this release; saves of such a Department are refused afterwards.
