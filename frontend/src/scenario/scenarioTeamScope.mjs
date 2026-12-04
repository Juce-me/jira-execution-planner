import { sanitizeSelectedTeamsForScope } from '../teamSelectionUtils.mjs';

// The persisted Team selection narrowed to the current Department: a subset from another Department never survives,
// and a selection with nothing left in this Department becomes All Teams.
export function reconcileScenarioTeamSelection(selectedTeams, activeGroupTeamIds) {
    return sanitizeSelectedTeamsForScope(selectedTeams, { activeGroupTeamIds, availableTeamIds: activeGroupTeamIds });
}

// The Team ids a Scenario request may post: only ids of the current Department, in the Department's order (the order
// ENG tasks request receives as `teamIds`). Empty means the request must not be sent.
export function resolveScenarioTeamIds({ isAllTeamsSelected, selectedTeamSet, activeGroupTeamIds }) {
    const groupIds = Array.isArray(activeGroupTeamIds) ? activeGroupTeamIds : [];
    if (isAllTeamsSelected) return [...groupIds];
    return groupIds.filter(id => selectedTeamSet.has(id));
}

export const SCENARIO_TEAMS_REQUIRED_MESSAGE = 'Scenario needs at least one Team of this Department. Select a Team, or add Teams to this Department in Settings.';

// Team selection by value: a reconciliation that returns the same ids in a new array is not a Team change.
export const scenarioSelectedTeamKey = selectedTeams => JSON.stringify((selectedTeams || []).filter(id => id !== 'all').map(String).sort());
