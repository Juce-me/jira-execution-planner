// The remembered My Team Team (#311, spec section 13): a browser-local UI default, one catalog Team id per workspace and
// Department group, under its own key. It never shares `jira_dashboard_ui_prefs_v1`, which the App's preference effect
// rewrites as a fresh object of known keys. Written only by an explicit picker change in My Team; arrival by link, the
// default selection and any fallback never write it. Read back validated against the Department's Teams: a Team that left
// is ignored and replaced on the next explicit pick (no eager deletion).
export const MY_TEAM_STORAGE_KEY = 'jira_dashboard_my_team_v1';
const VERSION = 1;
const MAX_ENTRIES = 200;

const defaultStorage = () => {
    try { return globalThis.window?.localStorage || null; } catch { return null; }
};
const entryKey = (workspaceId, groupId) => {
    const workspace = String(workspaceId ?? '').trim();
    const group = String(groupId ?? '').trim();
    return workspace && group ? `${workspace}|${group}` : '';
};

function readTeams(storage) {
    try {
        const parsed = JSON.parse(storage?.getItem(MY_TEAM_STORAGE_KEY) || 'null');
        if (parsed?.v !== VERSION || !parsed.teams || typeof parsed.teams !== 'object' || Array.isArray(parsed.teams)) return {};
        return Object.fromEntries(Object.entries(parsed.teams).filter(([, teamId]) => typeof teamId === 'string' && teamId));
    } catch {
        return {};
    }
}

export function readRememberedTeam({ workspaceId, groupId, teamIds }, storage = defaultStorage()) {
    const key = entryKey(workspaceId, groupId);
    if (!key) return null;
    const teamId = readTeams(storage)[key];
    return teamId && (teamIds || []).map(String).includes(teamId) ? teamId : null;
}

// The most recent pick moves to the end; the oldest entries leave once the store holds more than MAX_ENTRIES.
export function rememberExplicitTeamPick({ workspaceId, groupId, teamId }, storage = defaultStorage()) {
    const key = entryKey(workspaceId, groupId);
    const value = String(teamId ?? '').trim();
    if (!key || !value || !storage) return;
    const teams = readTeams(storage);
    delete teams[key];
    teams[key] = value;
    const kept = Object.entries(teams).slice(-MAX_ENTRIES);
    try {
        storage.setItem(MY_TEAM_STORAGE_KEY, JSON.stringify({ v: VERSION, teams: Object.fromEntries(kept) }));
    } catch {
        // Unavailable browser storage keeps the default rule only.
    }
}
