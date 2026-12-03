import { quarterFromSprintName } from '../workStructure/configurationContext.js';
import { classifyCapacityIssue } from '../capacityClassification.mjs';
import { buildTeamDropdownOptions } from '../teamSelectionUtils.mjs';

export function normalizeCapacityTeamName(name) {
    if (!name) return '';
    return String(name)
        .replace(/\u00a0/g, ' ')
        .replace(/^\[archived\]\s*/i, '')
        .replace(/^r&d\s+/i, '')
        .replace(/^(product|tech)\s*-\s*/i, '')
        .replace(/\s+/g, ' ')
        .trim();
}

export function normalizeCapacityKey(name) {
    return normalizeCapacityTeamName(name).toLowerCase();
}

export function buildCapacityScopeSignature(sprintName, teamNames = []) {
    const teams = Array.from(new Set(
        (Array.isArray(teamNames) ? teamNames : [])
            .map(normalizeCapacityKey)
            .filter(Boolean),
    )).sort((left, right) => left.localeCompare(right));
    return JSON.stringify({ sprintName: String(sprintName || ''), teams });
}

// `exactOnly` (a zero-effort Team) skips the containment fallback; the fallback never takes a candidate whose key is a
// configured Team's own (`configuredTeamKeys`), so "Core" never borrows "Platform Core"'s ticket or stored number (#323).
function resolveUniqueCapacityCandidate(valuesByTeam, teamName, { exactOnly = false, configuredTeamKeys = null } = {}) {
    const key = normalizeCapacityKey(teamName);
    if (!key || !valuesByTeam || typeof valuesByTeam !== 'object') {
        return { matched: false, ambiguous: false, value: null };
    }

    const entries = Object.entries(valuesByTeam)
        .map(([candidateName, value]) => ({ key: normalizeCapacityKey(candidateName), value }))
        .filter(candidate => candidate.key);
    const exact = entries.filter(candidate => candidate.key === key);
    if (exact.length === 1) {
        return { matched: true, ambiguous: false, value: exact[0].value };
    }
    if (exact.length > 1) {
        return { matched: false, ambiguous: true, value: null };
    }

    if (exactOnly) return { matched: false, ambiguous: false, value: null };
    const candidates = entries.filter(candidate => !configuredTeamKeys?.has(candidate.key) && (candidate.key.includes(key) || key.includes(candidate.key)));
    if (candidates.length === 1) {
        return { matched: true, ambiguous: false, value: candidates[0].value };
    }
    return { matched: false, ambiguous: candidates.length > 1, value: null };
}

export function resolveUniqueCapacityValue(capacityByTeam, teamName, options) {
    const resolved = resolveUniqueCapacityCandidate(capacityByTeam, teamName, options);
    return resolved.matched
        ? { matched: true, value: resolved.value }
        : { matched: false, value: null };
}

export function resolveUniqueCapacityTarget(capacityTargetsByTeam, teamName, options) {
    const resolved = resolveUniqueCapacityCandidate(capacityTargetsByTeam, teamName, options);
    if (resolved.matched) return resolved.value;
    return { state: resolved.ambiguous ? 'ambiguous' : 'missing' };
}

export function buildCapacityReadState(payload = {}) {
    const capacityByTeam = {};
    for (const [teamName, capacity] of Object.entries(payload?.capacities || {})) {
        const key = normalizeCapacityKey(teamName);
        if (!key || typeof capacity !== 'number' || !Number.isFinite(capacity)) continue;
        capacityByTeam[key] = capacity;
    }

    const targetsByKey = new Map();
    for (const entry of Array.isArray(payload?.entries) ? payload.entries : []) {
        const teamName = normalizeCapacityTeamName(entry?.teamName);
        const issueKey = typeof entry?.issueKey === 'string' ? entry.issueKey.trim() : '';
        const key = normalizeCapacityKey(teamName);
        if (!key || !issueKey) continue;
        const capacity = typeof entry?.capacity === 'number' && Number.isFinite(entry.capacity)
            ? entry.capacity
            : null;
        if (!targetsByKey.has(key)) targetsByKey.set(key, new Map());
        const issues = targetsByKey.get(key);
        if (!issues.has(issueKey)) {
            issues.set(issueKey, { state: 'matched', issueKey, teamName, capacity });
        }
    }

    const capacityTargetsByTeam = {};
    let capacityIssueCount = 0;
    for (const [key, issues] of targetsByKey.entries()) {
        capacityIssueCount += issues.size;
        capacityTargetsByTeam[key] = issues.size === 1
            ? issues.values().next().value
            : { state: 'ambiguous' };
    }
    return {
        capacityByTeam,
        capacityTargetsByTeam,
        capacityIssueCount,
        mutationEnabled: payload?.mutationEnabled === true,
    };
}

// Team capacity (not in Jira), #323 B1 design A. The Jira read is trusted only when it settled for this scope (not
// loading, failed or stale, `capacityIssueCount` known; the caller has already checked the scope signature). For each
// displayed team: `noTicket` holds the "no ticket" predicate (no target, not ambiguous, no Jira number: the stored
// number is editable); `fallback` also covers a matched ticket with a blank value. A fallback team gets its stored number
// as a finite number under normalizeCapacityKey(team.name) in capacityByTeam only; targets, count and mutation stay Jira's.
// `matchOptions(teamName)` gives each team's resolver options (see resolveUniqueCapacityCandidate).
export function resolvePlannedCapacity({
    capacityState, teamNames = [], plannedCapacityByTeam = null, matchOptions = () => undefined,
    capacityEnabled = false, capacityLoading = false, capacityReadError = '', capacityDataStale = false,
}) {
    const noTicketKeys = new Set();
    const fallbackKeys = new Set();
    const capacityByTeam = {};
    if (!capacityEnabled || capacityLoading || capacityReadError || capacityDataStale || capacityState?.capacityIssueCount == null) {
        return { noTicketKeys, fallbackKeys, capacityByTeam };
    }
    const keyCounts = new Map();
    teamNames.forEach(name => { const key = normalizeCapacityKey(name); if (key) keyCounts.set(key, (keyCounts.get(key) || 0) + 1); });
    for (const teamName of teamNames) {
        const key = normalizeCapacityKey(teamName);
        // A dropped stored mapping is not proof that either of two Teams sharing this key has no ticket.
        if (!key || keyCounts.get(key) !== 1) continue;
        const target = resolveUniqueCapacityTarget(capacityState.capacityTargetsByTeam, teamName, matchOptions(teamName));
        const numeric = resolveUniqueCapacityValue(capacityState.capacityByTeam, teamName, matchOptions(teamName));
        if (numeric.matched) continue;
        const noTicket = target.state === 'missing';
        if (noTicket) noTicketKeys.add(key);
        const blankTicket = target.state === 'matched' && target.capacity == null;
        const stored = plannedCapacityByTeam?.[key];
        if ((noTicket || blankTicket) && typeof stored === 'number' && Number.isFinite(stored)) {
            fallbackKeys.add(key);
            capacityByTeam[key] = stored;
        }
    }
    return { noTicketKeys, fallbackKeys, capacityByTeam };
}

// A Team name that cannot be matched to a capacity ticket or stored number: the raw-id fallback, or a name with a comma
// (the Jira read joins names with commas). Such a Team keeps its card but gets no stored number and no Jira read (#323 D3).
export const isUnresolvedCapacityTeam = team => {
    const name = String(team?.name ?? '').trim();
    return !name || name === String(team?.id ?? '').trim() || name.includes(',');
};

// The stored numbers of the displayed Teams (`getPlannedNumbers()`), keyed like capacityByTeam, for the selected Sprint
// only. An unresolved Team or a key two displayed Teams share yields no entry; null when nothing is stored.
export function buildPlannedCapacityByTeam({ plannedCapacity, displayedTeamOptions = [], sprintId }) {
    if (!plannedCapacity?.byTeam || String(plannedCapacity.sprintId) !== String(sprintId ?? '')) return null;
    const keyCounts = new Map();
    displayedTeamOptions.forEach(team => { const key = normalizeCapacityKey(team.name); if (key) keyCounts.set(key, (keyCounts.get(key) || 0) + 1); });
    const result = {};
    for (const team of displayedTeamOptions) {
        const key = normalizeCapacityKey(team.name);
        const value = plannedCapacity.byTeam[String(team.id)]?.value;
        if (!key || keyCounts.get(key) !== 1 || isUnresolvedCapacityTeam(team) || typeof value !== 'number' || !Number.isFinite(value)) continue;
        result[key] = value;
    }
    return Object.keys(result).length ? result : null;
}

// The compact "Capacity:" total is shown only when every Team with effort or a capacity value has a value (#323 D2).
export function isCapacityTotalAvailable(entries = []) {
    const judged = entries.filter(entry => entry.hasEffort || entry.hasCapacityValue);
    return judged.length > 0 && judged.every(entry => entry.hasCapacityValue);
}

// Lays the saves still open (`{ issueKey, teamName, capacity }`) back on a fresh capacity read, so a read that resolves while a
// ticket write is open cannot show Jira's old number. Entries whose ticket the read does not carry are dropped.
export function overlayPendingCapacity(payload, pending = []) {
    if (!pending.length || payload?.enabled !== true || !Array.isArray(payload.entries)) return payload;
    const capacities = { ...(payload.capacities || {}) };
    const entries = payload.entries.map((entry) => {
        const open = pending.find(item => item.issueKey === entry?.issueKey);
        if (!open) return entry;
        capacities[entry.teamName] = open.capacity;
        return { ...entry, capacity: open.capacity };
    });
    return { ...payload, capacities, entries };
}

export function applyCapacitySaveResult(state, result) {
    if (!state || !result || typeof result.issueKey !== 'string' || typeof result.teamName !== 'string') {
        return state;
    }
    // A refused save of a blank ticket hands back "no value" (`reverted`, null); every other result carries a number.
    const blankAgain = result.result === 'reverted' && result.capacity === null;
    if (!blankAgain && (typeof result.capacity !== 'number' || !Number.isFinite(result.capacity) || result.capacity < 0)) {
        return state;
    }
    const key = normalizeCapacityKey(result.teamName);
    const target = state.capacityTargetsByTeam?.[key];
    if (
        !key || target?.state !== 'matched'
        || target.issueKey !== result.issueKey
        || normalizeCapacityKey(target.teamName) !== key
    ) {
        return state;
    }
    const capacityByTeam = { ...state.capacityByTeam, [key]: result.capacity };
    if (blankAgain) delete capacityByTeam[key];
    return {
        ...state,
        capacityByTeam,
        capacityTargetsByTeam: {
            ...state.capacityTargetsByTeam,
            [key]: { ...target, capacity: result.capacity },
        },
    };
}

export function applyCapacitySaveResultForScope(state, result, activeScopeSignature) {
    if (
        !state || !result
        || result.scopeSignature !== activeScopeSignature
        || state.scopeSignature !== result.scopeSignature
    ) {
        return state;
    }
    return applyCapacitySaveResult(state, result);
}

function emptyCapacityState(scopeSignature) {
    return {
        capacityByTeam: {},
        capacityTargetsByTeam: {},
        capacityIssueCount: null,
        mutationEnabled: false,
        scopeSignature,
    };
}

export function reduceCapacityReadLifecycle(model, event) {
    if (!model || !event || typeof event.scopeSignature !== 'string') return model;
    const { scopeSignature } = event;
    if (event.type === 'gate') {
        return {
            ...model,
            capacityState: emptyCapacityState(scopeSignature),
            capacityLoading: false,
            capacityReadError: '',
            capacityDataStale: false,
        };
    }
    if (event.type === 'start') {
        const scopeChanged = model.capacityState?.scopeSignature !== scopeSignature;
        return {
            ...model,
            capacityState: scopeChanged ? emptyCapacityState(scopeSignature) : model.capacityState,
            capacityLoading: true,
            capacityReadError: scopeChanged ? '' : model.capacityReadError,
            capacityDataStale: scopeChanged ? false : model.capacityDataStale,
        };
    }
    if (event.type === 'success') {
        const readState = event.payload?.enabled === true
            ? buildCapacityReadState(event.payload)
            : { ...buildCapacityReadState({ mutationEnabled: false }), capacityIssueCount: null };
        return {
            ...model,
            capacityState: { ...readState, scopeSignature },
            capacityLoading: false,
            capacityReadRevision: model.capacityReadRevision + 1,
            capacityReadError: '',
            capacityDataStale: false,
        };
    }
    if (event.type === 'failure') {
        const previousState = model.capacityState?.scopeSignature === scopeSignature
            ? model.capacityState
            : emptyCapacityState(scopeSignature);
        const capacityByTeam = previousState.capacityByTeam || {};
        return {
            ...model,
            capacityState: {
                capacityByTeam,
                capacityTargetsByTeam: {},
                capacityIssueCount: previousState.capacityIssueCount ?? null,
                mutationEnabled: false,
                scopeSignature,
            },
            capacityLoading: false,
            capacityReadError: 'Capacity could not be refreshed.',
            capacityDataStale: Object.keys(capacityByTeam).length > 0,
        };
    }
    return model;
}

export function beginCapacityReadOwnership({
    generationRef,
    abortRef,
    activeScopeRef,
    scopeSignature,
    capacityEnabled,
    showPlanning,
    sprintName,
    teams,
    createAbortController = () => new AbortController(),
}) {
    const generation = ++generationRef.current;
    abortRef.current?.abort();
    abortRef.current = null;
    const shouldFetch = Boolean(
        capacityEnabled && showPlanning && sprintName && Array.isArray(teams) && teams.length > 0,
    );
    const controller = shouldFetch ? createAbortController() : null;
    if (controller) abortRef.current = controller;
    const isCurrent = () => (
        generation === generationRef.current
        && scopeSignature === activeScopeRef.current
    );
    const cleanup = () => {
        controller?.abort();
        if (abortRef.current === controller) abortRef.current = null;
        if (generationRef.current === generation) generationRef.current += 1;
    };
    return { controller, generation, shouldFetch, isCurrent, cleanup };
}

export function parseCapacityDraft(text) {
    if (typeof text !== 'string' || text.trim() === '') {
        return { valid: false, value: null };
    }
    const parsedValue = Number(text);
    const value = parsedValue === 0 ? 0 : parsedValue;
    return Number.isFinite(value) && value >= 0
        ? { valid: true, value }
        : { valid: false, value: null };
}

export function getCapacityShareLabel({ showProduct, showTech, capacitySplit }) {
    if (showProduct && !showTech) {
        return `Planning Product share ${Math.round(capacitySplit.product * 100)}%`;
    }
    if (showTech && !showProduct) {
        return `Planning Tech share ${Math.round(capacitySplit.tech * 100)}%`;
    }
    return '';
}

export function getCapacityStatus(selected, capacity) {
    if (!capacity) {
        return { label: '', text: '', status: '', title: '' };
    }
    const ratio = capacity > 0 ? selected / capacity : 0;
    const overPercent = Math.max(0, (ratio - 1) * 100);
    const underPercent = Math.max(0, (1 - ratio) * 100);
    const status = ratio > 1.2 ? 'over' : ratio < 0.9 ? 'under' : '';
    const suffix = ratio >= 1
        ? `${overPercent.toFixed(0)}% over`
        : `${underPercent.toFixed(0)}% under`;
    const shortLabel = ratio >= 1
        ? `${overPercent.toFixed(0)}% over`
        : `${underPercent.toFixed(0)}% under`;
    const minToRemove = ratio > 1.2 ? (ratio - 1.2) * capacity : 0;
    const minToAdd = ratio < 0.9 ? (0.9 - ratio) * capacity : 0;
    const title = ratio > 1.2
        ? `Please remove at least ${minToRemove.toFixed(1)} SP to reach 120%.`
        : ratio < 0.9
            ? `Please add at least ${minToAdd.toFixed(1)} SP to reach 90%.`
            : '';
    return {
        label: shortLabel,
        text: `${selected.toFixed(1)} selected | ${capacity.toFixed(1)} capacity | ${suffix}`,
        status,
        title
    };
}

// One scale for the pinned amber capacity bar and the team-card microbar (#323 D8): the largest drawn value (capacity,
// selected, and the assignee underbar's total, the sum of each person's max(capacity, effort) plus Unassigned) times
// the caller's headroom, so the strip never clips and the Team Cap marker stays on the same axis.
export const CAPACITY_BAR_HEADROOM = 1.15;
export const TEAM_CARD_HEADROOM = 1.3;
export function capacityAxis({ capacity = 0, selected = 0, stacked = 0 }, headroom) {
    return Math.max(capacity || 0, selected || 0, stacked || 0) * headroom;
}

export function getTeamCapacityMeta(selected, capacity) {
    if (!capacity) return { text: '', status: '', title: '' };
    const delta = selected - capacity;
    if (delta <= 0) {
        return {
            text: `${Math.abs(delta).toFixed(1)} SP left`,
            status: '',
            title: ''
        };
    }
    const pct = capacity > 0 ? (delta / capacity) * 100 : 0;
    const status = pct >= 20 ? 'over' : '';
    return {
        text: `↑ ${delta.toFixed(1)} SP · ${pct.toFixed(0)}%`,
        status,
        title: 'Please remove some story points or add capacity.'
    };
}

export function buildCapacityTotalsSummary({
    capacityEnabled,
    displayedTeamOptions,
    getTeamCapacity,
    excludedCapacityByTeamId,
    capacityMultiplier
}) {
    const totalCapacityBase = capacityEnabled
        ? displayedTeamOptions.reduce((sum, team) => sum + getTeamCapacity(team.name), 0)
        : 0;
    const excludedCapacityTotal = capacityEnabled
        ? displayedTeamOptions.reduce((sum, team) => sum + (excludedCapacityByTeamId[team.id] || 0), 0)
        : 0;
    const estimatedCapacityRaw = Math.max(0, totalCapacityBase - excludedCapacityTotal);
    return {
        totalCapacityBase,
        excludedCapacityTotal,
        estimatedCapacityRaw,
        totalCapacityAdjusted: totalCapacityBase * capacityMultiplier,
        estimatedCapacityAdjusted: estimatedCapacityRaw * capacityMultiplier,
        excludedCapacityAdjusted: excludedCapacityTotal * capacityMultiplier
    };
}

export function buildProjectCapacity({
    showPlanning,
    capacityEnabled,
    displayedTeamOptions,
    selectedTeamProjectStats,
    getTeamNetCapacity,
    capacitySplit,
    showProduct,
    showTech
}) {
    if (!showPlanning || !capacityEnabled) {
        return { PRODUCT: 0, TECH: 0 };
    }
    const totals = displayedTeamOptions.reduce((acc, team) => {
        const teamPlanningCapacity = getTeamNetCapacity(team);
        if (!teamPlanningCapacity) return acc;
        const stats = selectedTeamProjectStats[team.id] || { product: 0, tech: 0 };
        const totalSelected = stats.product + stats.tech;
        const techHeavy = totalSelected > 0 ? stats.tech >= stats.product : false;
        const split = techHeavy ? { product: 0.2, tech: 0.8 } : capacitySplit;
        acc.PRODUCT += teamPlanningCapacity * split.product;
        acc.TECH += teamPlanningCapacity * split.tech;
        return acc;
    }, {
        PRODUCT: 0,
        TECH: 0
    });
    if (!showProduct) totals.PRODUCT = 0;
    if (!showTech) totals.TECH = 0;
    return totals;
}

function emptyCapacityBreakdown() {
    return { todoPending: 0, accepted: 0, postponed: 0 };
}

function emptyCapacityTotals() {
    return {
        product: emptyCapacityBreakdown(),
        tech: emptyCapacityBreakdown(),
        total: emptyCapacityBreakdown()
    };
}

export function buildTeamCapacityStats({
    showPlanning,
    capacityEnabled,
    capacityTasks,
    normalizeStatus,
    getTeamInfo,
    techProjectKeys,
    adHocEpicSet = new Set()
}) {
    if (!showPlanning || !capacityEnabled) return {};
    return capacityTasks.reduce((acc, task) => {
        const status = normalizeStatus(task.fields.status?.name);
        const sp = parseFloat(task.fields.customfield_10004 || 0);
        if (!sp) {
            return acc;
        }

        const teamInfo = getTeamInfo(task);
        if (!acc[teamInfo.id]) {
            acc[teamInfo.id] = {
                name: teamInfo.name,
                product: emptyCapacityBreakdown(),
                tech: emptyCapacityBreakdown()
            };
        }

        const bucket = classifyCapacityIssue(task, { techProjectKeys, adHocEpicSet }).projectType;
        if (!acc[teamInfo.id][bucket]) acc[teamInfo.id][bucket] = emptyCapacityBreakdown(); // 'none' (No Allocation) only in DELIVERY
        if (status === 'to do' || status === 'pending') {
            acc[teamInfo.id][bucket].todoPending += sp;
        }
        if (status === 'accepted') {
            acc[teamInfo.id][bucket].accepted += sp;
        }
        if (status === 'postponed') {
            acc[teamInfo.id][bucket].postponed += sp;
        }

        return acc;
    }, {});
}

export function buildTeamCapacityEntries(teamCapacityStats) {
    return Object.entries(teamCapacityStats)
        .map(([id, info]) => {
            const none = info.none || emptyCapacityBreakdown();
            return {
                id,
                name: info.name,
                product: info.product,
                tech: info.tech,
                ...(info.none ? { none: info.none } : {}),
                total: {
                    todoPending: info.product.todoPending + info.tech.todoPending + none.todoPending,
                    accepted: info.product.accepted + info.tech.accepted + none.accepted,
                    postponed: info.product.postponed + info.tech.postponed + none.postponed
                }
            };
        })
        .sort((a, b) => a.name.localeCompare(b.name));
}

export function buildTeamSpTotals(capacityTasks, getTeamInfo) {
    const totals = {};
    for (const task of capacityTasks) {
        const sp = parseFloat(task.fields?.customfield_10004 || 0);
        if (!sp) continue;
        const tid = getTeamInfo(task).id;
        totals[tid] = (totals[tid] || 0) + sp;
    }
    return totals;
}

// The Teams that get capacity cards (#323 D3). Once work is known, `cardTeamIds` (buildPlanningCardTeamIds) decides;
// without it, the pointed Teams plus the explicitly selected ones.
export function buildDisplayedTeamOptions({
    teamOptions,
    isAllTeamsSelected,
    selectedTeamSet,
    teamSpTotals,
    cardTeamIds = null
}) {
    const base = !isAllTeamsSelected
        ? teamOptions.filter(team => team.id !== 'all' && selectedTeamSet.has(team.id))
        : teamOptions.filter(team => team.id !== 'all');
    if (cardTeamIds) {
        const cards = new Set([...cardTeamIds].map(String));
        return base.filter(team => cards.has(String(team.id)));
    }
    return base.filter(team => (teamSpTotals[team.id] || 0) > 0 || selectedTeamSet.has(team.id));
}

// The card Teams (#323 D3): the Teams selector's set for the current selection, before any search text. Before work is
// known (the selector then lists every configured Team) it is today's set: the pointed Teams, or the selected Teams.
export function buildPlanningCardTeamIds({ teamOptions = [], tasks = [], getTeamInfo, readinessEpics = [], workKnown = false, selectedTeamIds = [], isAllTeamsSelected = true }) {
    const selected = new Set([...selectedTeamIds].map(String).filter(id => id !== 'all'));
    const teams = teamOptions.filter(team => team.id !== 'all');
    if (!workKnown) {
        const spTotals = buildTeamSpTotals(tasks, getTeamInfo);
        return teams.filter(team => (isAllTeamsSelected ? (spTotals[team.id] || 0) > 0 : selected.has(String(team.id)))).map(team => String(team.id));
    }
    const shown = new Set(buildTeamDropdownOptions({ teamOptions, tasks, getTeamInfo, readinessEpics, workKnown, selectedTeamIds }).map(team => String(team.id)));
    return teams.filter(team => shown.has(String(team.id)) && (isAllTeamsSelected || selected.has(String(team.id)))).map(team => String(team.id));
}

export function buildExcludedCapacityByTeamId({
    capacityEnabled,
    showPlanning,
    capacityTasks,
    excludedEpicSet,
    normalizeEpicKey,
    getTeamInfo
}) {
    if (!capacityEnabled || !showPlanning) return {};
    return capacityTasks.reduce((acc, task) => {
        const epicKey = normalizeEpicKey(task.fields?.epicKey || 'NO_EPIC');
        if (!excludedEpicSet.has(epicKey)) return acc;
        const teamInfo = getTeamInfo(task);
        const sp = parseFloat(task.fields.customfield_10004 || 0);
        if (Number.isNaN(sp)) return acc;
        acc[teamInfo.id] = (acc[teamInfo.id] || 0) + sp;
        return acc;
    }, {});
}

export function buildSelectedProjectEntries({
    showPlanning,
    selectedProjectStats,
    capacityEnabled,
    projectCapacity
}) {
    if (!showPlanning) return [];
    return Object.entries(selectedProjectStats)
        .map(([id, storyPoints]) => ({
            id,
            name: id,
            storyPoints,
            capacity: capacityEnabled ? (projectCapacity[id] || 0) : null
        }))
        .sort((a, b) => {
            const order = (key) => {
                if (key === 'PRODUCT') return 0;
                if (key === 'TECH') return 1;
                return 99;
            };
            const diff = order(a.id) - order(b.id);
            if (diff !== 0) return diff;
            return a.name.localeCompare(b.name);
        });
}

export function buildSelectedTeamEntries({
    showPlanning,
    displayedTeamOptions,
    selectedTeamStats,
    capacityEnabled,
    capacityByTeam,
    capacityTargetsByTeam,
    getTeamCapacity,
    getTeamNetCapacity,
    capacityMultiplier,
    matchOptions = () => undefined
}) {
    if (!showPlanning) return [];
    return displayedTeamOptions.map((team) => {
        const target = resolveUniqueCapacityTarget(capacityTargetsByTeam, team.name, matchOptions(team.name));
        const numeric = resolveUniqueCapacityValue(capacityByTeam, team.name, matchOptions(team.name));
        const rawCapacity = numeric.matched ? numeric.value : null;
        return {
            id: team.id,
            name: team.name,
            storyPoints: selectedTeamStats[team.id]?.storyPoints || 0,
            teamCapacity: capacityEnabled ? getTeamCapacity(team.name) * capacityMultiplier : null,
            planningCapacity: capacityEnabled ? getTeamNetCapacity(team) * capacityMultiplier : null,
            rawCapacity,
            hasCapacityValue: numeric.matched,
            // The factor between a Jira ticket value and the card's Cap (a Product-only share), for values the card shows.
            capacityMultiplier,
            capacityIssueKey: target.state === 'matched' ? target.issueKey : '',
            capacityTargetTeamName: target.state === 'matched' ? target.teamName : '',
            capacityTargetCapacity: target.state === 'matched' ? target.capacity : null,
            capacityTargetState: target.state,
        };
    });
}

export function buildCapacityTotals({
    showPlanning,
    capacityEnabled,
    displayedTeamCapacityEntries
}) {
    if (!showPlanning || !capacityEnabled) {
        return emptyCapacityTotals();
    }
    return displayedTeamCapacityEntries.reduce((acc, info) => {
        acc.product.todoPending += info.product.todoPending;
        acc.product.accepted += info.product.accepted;
        acc.product.postponed += info.product.postponed;
        acc.tech.todoPending += info.tech.todoPending;
        acc.tech.accepted += info.tech.accepted;
        acc.tech.postponed += info.tech.postponed;
        if (info.none) {
            if (!acc.none) acc.none = emptyCapacityBreakdown();
            acc.none.todoPending += info.none.todoPending;
            acc.none.accepted += info.none.accepted;
            acc.none.postponed += info.none.postponed;
        }
        acc.total.todoPending += info.total.todoPending;
        acc.total.accepted += info.total.accepted;
        acc.total.postponed += info.total.postponed;
        return acc;
    }, emptyCapacityTotals());
}

const sprintStateOf = sprint => String(sprint?.state || '').toLowerCase();

// Planning Sprints are quarters: the nearest earlier quarter, never the selected or a later Sprint.
// The earlier Sprint of several validated catalogs (one per configuration), and whether the choice is ambiguous. A Sprint
// repeated across catalogs counts once; the same id with another name, state or start date fails the whole lookup closed.
export function rankPreviousCapacitySprint(catalogs, sprintName) {
    const quarter = quarterFromSprintName(sprintName);
    if (!quarter) return { sprint: null, ambiguous: false };
    const byId = new Map();
    for (const sprint of (catalogs || []).flatMap(catalog => (Array.isArray(catalog) ? catalog : []))) {
        if (!sprint || sprint.id === null || sprint.id === undefined) continue;
        const seen = byId.get(String(sprint.id));
        if (!seen) { byId.set(String(sprint.id), sprint); continue; }
        if (String(seen.name ?? '') !== String(sprint.name ?? '') || sprintStateOf(seen) !== sprintStateOf(sprint)
            || String(seen.startDate || '') !== String(sprint.startDate || '')) return { sprint: null, ambiguous: true };
    }
    const earlier = [...byId.values()].filter(sprint => {
        const candidate = quarterFromSprintName(sprint.name);
        return candidate && candidate < quarter;
    }).sort((a, b) => quarterFromSprintName(b.name).localeCompare(quarterFromSprintName(a.name))
        || String(b.startDate || '').localeCompare(String(a.startDate || '')));
    // The one active earlier Sprint is the source; none or several active ones fall back to the nearest earlier quarter.
    const active = earlier.filter(sprint => sprintStateOf(sprint) === 'active');
    if (active.length === 1) return { sprint: active[0], ambiguous: false };
    const [top] = earlier;
    if (!top) return { sprint: null, ambiguous: false };
    // Equally ranked (same quarter and start date), however many: no Sprint is chosen.
    const tied = earlier.filter(sprint => quarterFromSprintName(sprint.name) === quarterFromSprintName(top.name)
        && String(sprint.startDate || '') === String(top.startDate || ''));
    return tied.length > 1 ? { sprint: null, ambiguous: true } : { sprint: top, ambiguous: false };
}

// Use the same raw Jira number as Planning (before Product/Tech share), retaining stored inheritance if Jira is blank.
// `members` is the complete `{ id, name }` Team membership of the active Department, displayed or not. Repeated ids count
// once; an id without a real name (empty, or the raw id) or a comma-joined name fails closed, as do distinct ids whose
// normalized names collide with the target.
export function previousPlanningCapacityValue(payload, teamName, members = [], stored = null) {
    const key = normalizeCapacityKey(teamName);
    const ids = new Map();
    for (const member of Array.isArray(members) ? members : []) {
        const id = String(member?.id ?? '').trim();
        const name = typeof member?.name === 'string' ? member.name.trim() : '';
        if (!id || !name || name === id || name.includes(',')) return stored;
        if (!ids.has(id)) ids.set(id, normalizeCapacityKey(name));
    }
    if (!key || [...ids.values()].filter(memberKey => memberKey === key).length !== 1) return stored;
    const state = buildCapacityReadState(payload);
    const options = { exactOnly: true };
    const target = resolveUniqueCapacityTarget(state.capacityTargetsByTeam, teamName, options);
    const value = resolveUniqueCapacityValue(state.capacityByTeam, teamName, options);
    return target.state === 'matched' && value.matched ? value.value : stored;
}
