import * as React from 'react';
import { sprintPhase } from './sprintContext.js';
import { readinessRevisionsFor } from './useHeldReadiness.js';

// My Team mode state (#311, spec sections 4 and 12): the pure default-Team rule, the one read gate, and the small App-level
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

// The Sprint catalog attempt as My Team reads it: a validated catalog (with or without Sprints), an unrecoverable error or
// exhausted attempt is `failed` (My Team shows the catalog-blocked state with Retry), anything still loading is `pending`.
export function myTeamCatalogAttempt(catalog = {}) {
    if (catalog.authority === 'auth_locked') return 'auth_locked';
    if (catalog.authority === 'validated') return 'validated';
    if (!catalog.validatedSnapshot && (catalog.status === 'error' || catalog.status === 'exhausted')) return 'failed';
    return 'pending';
}

// The one read gate (spec section 4 (f), reduced 2026-12-11): bootstrap settled, auth unlocked, group resolved, the Sprint value
// resolved and the App's existing `sprintCatalogReady` (a validated catalog that holds the selected Sprint id), passed in, never
// re-derived. Every My Team read waits for it; `roster` also needs a selected Team.
export function myTeamReadGate({ configSettled, authLocked, groupId, sprintValue, teamId = null, sprintCatalogReady = false } = {}, read = 'teams') {
    return Boolean(configSettled) && !authLocked && Boolean(String(groupId ?? '').trim())
        && SPRINT_VALUE.test(String(sprintValue ?? '')) && Boolean(sprintCatalogReady)
        && (read !== 'roster' || Boolean(teamId));
}

// The attention gate (spec section 7, rev 12): the one owner of whether My Team shows its attention block and sends the
// Department readiness read. `ok` (send readiness) needs the DELIVERY structure, a current or future Sprint by `YYYYQn` order
// against the active Sprint value, an admitted numeric Sprint id AND the catalog row's own state `active` or `future`. A previous
// Sprint and a Legacy structure hide the block (operator, 2026-12-11: no "not available" panel); no admitted id is "Unavailable for this
// Sprint" (no cohort either), derived from the id, never from the readiness hook's `idle`; a catalog state that is neither
// `active` nor `future` makes Epics Required alone unavailable (`epicsRequiredAvailable: false`) while the cohort categories stay.
const READINESS_CATALOG_STATES = new Set(['active', 'future']);
export function myTeamReadinessGate({ structure, sprintValue, activeSprintValue, sprintId, catalogState } = {}) {
    const sprintKind = sprintPhase(sprintValue, activeSprintValue);
    const closed = (block, reason) => ({ ok: false, block, reason, sprintKind, epicsRequiredAvailable: false });
    if (sprintKind === 'previous') return closed('hidden', 'previous_sprint');
    if (structure !== 'delivery') return closed('hidden', 'legacy_structure');
    if (!sprintKind) return closed('unavailable', 'sprint_unresolved');
    if (!/^[0-9]+$/.test(String(sprintId ?? '').trim())) return closed('unavailable', 'no_admitted_id');
    if (!READINESS_CATALOG_STATES.has(String(catalogState ?? '').trim().toLowerCase())) {
        return { ok: false, block: 'shown', reason: 'catalog_state', sprintKind, epicsRequiredAvailable: false };
    }
    return { ok: true, block: 'shown', reason: null, sprintKind, epicsRequiredAvailable: true };
}

// The active Sprint value from the client's Sprint catalog, by the server's rule (`resolve_active_sprint`): exactly one value
// among the rows whose state is `active` and whose trimmed name is a `YYYYQn` value; none or several is null.
export function myTeamActiveSprintValue(sprints = []) {
    const values = new Set((sprints || [])
        .filter((sprint) => String(sprint?.state ?? '').trim().toLowerCase() === 'active')
        .map((sprint) => String(sprint?.name ?? '').trim())
        .filter((name) => SPRINT_VALUE.test(name)));
    return values.size === 1 ? [...values][0] : null;
}

// The My Team inputs of the one `useStoryReadiness` call (spec section 7 readiness inputs): the attention gate, the
// scope-settled signal My Team passes as `primaryReady` (never `tasksFetched`, `loading` or `lastLoadedSprintRef`), whether
// My Team enables the read, and the composite revisions, so every held-key change is also a hook revision change.
export function myTeamReadinessInputs({
    active = false, structure, sprintValue, sprints, sprintId, catalogState, configSettled, authLocked, groupId, sprintCatalogReady,
    authority = {}, configuration = {}, serverActiveSprint = null,
} = {}) {
    // The server's active Sprint (the one the strip's phase uses) wins: the Delivery catalog can hold future quarters only.
    const gate = myTeamReadinessGate({ structure, sprintValue, activeSprintValue: serverActiveSprint || myTeamActiveSprintValue(sprints), sprintId, catalogState });
    const scopeReady = myTeamReadGate({ configSettled, authLocked, groupId, sprintValue, sprintCatalogReady });
    return { gate, scopeReady, enabled: Boolean(active && gate.ok), revisions: readinessRevisionsFor({ authority, configuration }), authority, configuration };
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
    const requestRead = React.useCallback(({ bypass = false, refresh } = {}) => setRead((previous) => ({ nonce: previous.nonce + 1, bypass, refresh })), []);
    // The freshness owner reads through `read` (set by useMyTeamTeams) and pauses while `interaction` is true (picker open).
    const freshnessRef = React.useRef({ interaction: false, read: null });
    return { ...selection, selectTeam, read, requestRead, freshnessRef };
}
