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
