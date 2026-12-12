import { fetchCsrfToken } from './authApi.js';
import { trackedFetch } from './http.js';

function myTeamParams({ groupId, sprintValue, teamId, ticket, refresh }) {
    const params = new URLSearchParams({ group: groupId, sprint: sprintValue });
    if (teamId) params.append('team', teamId);
    if (ticket) params.append('ticket', ticket);
    if (refresh) params.append('refresh', 'true');
    return params.toString();
}

export function fetchMyTeamTeams(backendUrl, { groupId, sprintValue, refresh = false, signal } = {}) {
    return trackedFetch('my_team', `${backendUrl}/api/my-team/teams?${myTeamParams({ groupId, sprintValue, refresh })}`, {
        method: 'GET',
        cache: 'no-cache',
        signal,
    }, { featureName: 'my_team_teams' });
}

export function fetchMyTeamRoster(backendUrl, { groupId, sprintValue, teamId, ticket, refresh = false, signal } = {}) {
    return trackedFetch('my_team', `${backendUrl}/api/my-team/roster?${myTeamParams({ groupId, sprintValue, teamId, ticket, refresh })}`, {
        method: 'GET',
        cache: 'no-cache',
        signal,
    }, { featureName: 'my_team_roster' });
}

// Join team (#311 Task 7): the signed-in user's own watcher entry on the one ticket the server resolves. The body is exactly
// group, team and sprint, never a ticket key or an account id; every write fetches its own single-use CSRF token.
export async function joinMyTeam(backendUrl, { groupId, teamId, sprintValue }, { signal } = {}) {
    const { csrfToken } = await fetchCsrfToken(backendUrl);
    return trackedFetch('my_team', `${backendUrl}/api/my-team/join`, {
        method: 'POST',
        signal,
        cache: 'no-cache',
        headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'jira-execution-planner',
            'X-CSRF-Token': csrfToken,
        },
        body: JSON.stringify({ group: groupId, team: teamId, sprint: sprintValue }),
    }, { featureName: 'my_team_join' });
}
