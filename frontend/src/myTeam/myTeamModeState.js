import * as React from 'react';

// My Team mode state (#311, spec sections 4 and 12): the pure default-Team rule, the two read gates, and the small App-level
// selection state that keeps the single My Team Team apart from the saved multi-Team selection.

const SPRINT_VALUE = /^[0-9]{4}Q[1-4]$/;
const cleanIds = (ids) => [...new Set((ids || []).map((id) => String(id ?? '').trim()).filter(Boolean))];
const nameOf = (names, id) => {
    const name = names?.[id];
    return typeof name === 'string' && name.trim() ? name.trim() : null;
};

// Resolved names first by (casefolded name, id), unresolved Teams last by id.
export function orderTeams(teamIds, names) {
    return [...teamIds].sort((a, b) => {
        const nameA = nameOf(names, a);
        const nameB = nameOf(names, b);
        if (nameA === null || nameB === null) {
            if (nameA !== nameB) return nameA === null ? 1 : -1;
            return a < b ? -1 : a > b ? 1 : 0;
        }
        const foldA = nameA.toLowerCase();
        const foldB = nameB.toLowerCase();
        if (foldA !== foldB) return foldA < foldB ? -1 : 1;
        return a < b ? -1 : a > b ? 1 : 0;
    });
}

// The alphabetically first Team among `candidates`, never chosen by id while a resolved name exists; waits for names until the
// `teams` read has settled, and asks to choose when it settled with no resolved name.
function firstByName(candidates, names, namesSettled) {
    const resolved = candidates.filter((id) => nameOf(names, id) !== null);
    if (resolved.length < candidates.length && !namesSettled) return { teamId: null, status: 'waiting' };
    if (!resolved.length) return { teamId: null, status: 'choose' };
    return { teamId: orderTeams(resolved, names)[0], status: 'chosen' };
}

// Default Team rule: (0) a manual pick or an admitted link Team of the Department; (1) with a role on one or more Teams in the
// active Sprint, the remembered Team if among them, else the alphabetically first of them; (2) with no role, the Department's
// remembered Team when it is still a Team of the Department; (3) else the alphabetically first Team. Incomplete roles or an
// unavailable Sprint state (`rolesUsable` false) make the roles unknown, so rule 2 or 3 applies.
export function chooseDefaultMyTeam({ teamIds, names = {}, namesSettled = false, roleTeamIds = [], rolesUsable = false, rememberedTeamId = null, pickedTeamId = null } = {}) {
    const department = cleanIds(teamIds);
    if (!department.length) return { teamId: null, status: 'choose' };
    const inDepartment = (id) => id !== null && id !== undefined && department.includes(String(id));
    if (inDepartment(pickedTeamId)) return { teamId: String(pickedTeamId), status: 'picked' };
    const remembered = inDepartment(rememberedTeamId) ? String(rememberedTeamId) : null;
    const roleTeams = rolesUsable ? cleanIds(roleTeamIds).filter((id) => department.includes(id)) : [];
    if (roleTeams.length) {
        if (remembered && roleTeams.includes(remembered)) return { teamId: remembered, status: 'chosen' };
        return firstByName(roleTeams, names, namesSettled);
    }
    if (remembered) return { teamId: remembered, status: 'chosen' };
    return firstByName(department, names, namesSettled);
}

// The Sprint catalog attempt as My Team reads it: a validated catalog passes with or without Sprints, an unrecoverable
// error or exhausted attempt is `failed` (the name-keyed reads still run), anything still loading is `pending`.
export function myTeamCatalogAttempt(catalog = {}) {
    if (catalog.authority === 'auth_locked') return 'auth_locked';
    if (catalog.authority === 'validated') return 'validated';
    if (!catalog.validatedSnapshot && (catalog.status === 'error' || catalog.status === 'exhausted')) return 'failed';
    return 'pending';
}

// Two read gates (spec section 4 (f)). `nameKeyed` (`teams`, `roster`): bootstrap settled, auth unlocked, group resolved, the
// Sprint value resolved and the catalog attempt settled; `roster` also needs a selected Team. `idBound` (the cohort, readiness,
// the stored number and its CSRF) is `nameKeyed` plus the App's existing `sprintCatalogReady`, passed in, never re-derived.
export function myTeamReadGates({ configSettled, authLocked, groupId, sprintValue, catalogAttempt, teamId = null, sprintCatalogReady = false } = {}, read = 'teams') {
    const nameKeyed = Boolean(configSettled) && !authLocked && Boolean(String(groupId ?? '').trim())
        && SPRINT_VALUE.test(String(sprintValue ?? '')) && (catalogAttempt === 'validated' || catalogAttempt === 'failed')
        && (read !== 'roster' || Boolean(teamId));
    return { nameKeyed, idBound: nameKeyed && Boolean(sprintCatalogReady) };
}

// The single My Team Team (never the saved multi-Team selection) and the My Team read request. `settled` turns true when a
// Team is selected (pick, admitted link Team or default rule) or the default rule completed without one ("Choose a Team").
export function useMyTeamScopeState() {
    const [selection, setSelection] = React.useState({ teamId: null, source: null, settled: false });
    const [read, setRead] = React.useState({ nonce: 0, bypass: false });
    const selectTeam = React.useCallback((teamId, source) => {
        // A link with no admitted Team keeps `source: 'link'` until the default rule settles it, so the shell runs during the apply.
        setSelection(teamId ? { teamId: String(teamId), source, settled: true } : { teamId: null, source: source === 'link' ? 'link' : null, settled: source === 'default' });
    }, []);
    const requestRead = React.useCallback(({ bypass = false } = {}) => setRead((previous) => ({ nonce: previous.nonce + 1, bypass })), []);
    // The freshness owner reads through `read` (set by useMyTeamTeams) and pauses while `interaction` is true (picker open).
    const freshnessRef = React.useRef({ interaction: false, read: null });
    return { ...selection, selectTeam, read, requestRead, freshnessRef };
}
