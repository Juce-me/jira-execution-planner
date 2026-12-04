// Why the EPM Scenario option is unavailable. The first matching reason wins; `disabled` is false only when none applies.
export function getScenarioSurfaceAvailability({
    engWorkspaceConfigured,
    scenarioPlannerAvailable,
    sprintCatalogReady,
    selectedSprint,
    isCompletedSprintSelected,
    activeGroupTeamIds,
}) {
    let reason = '';
    if (!engWorkspaceConfigured) reason = 'Scenario needs the workspace configured in Admin settings.';
    else if (scenarioPlannerAvailable !== true) reason = 'The Scenario planner is not available for this workspace.';
    else if (!sprintCatalogReady) reason = 'Scenario is available once the Sprint catalog has loaded.';
    else if (!selectedSprint) reason = 'Select a Sprint to plan a Scenario.';
    else if (isCompletedSprintSelected) reason = 'Scenario plans an active or future Sprint; the selected Sprint is completed.';
    else if (!Array.isArray(activeGroupTeamIds) || activeGroupTeamIds.length === 0) {
        reason = 'This Department has no Teams. Add Teams to this Department in Settings.';
    }
    return { disabled: Boolean(reason), reason };
}

// Connection recovery of an EPM Scenario capsule cannot open its surface when EPM access has resolved as unavailable
// or the Scenario control is disabled (workspace not configured, completed Sprint, no Teams, planner unavailable).
export function isEpmScenarioUnavailable({ epmReadReady, epmNavigationVisible, scenarioAvailability }) {
    return Boolean(epmReadReady && !epmNavigationVisible) || Boolean(scenarioAvailability?.disabled);
}
