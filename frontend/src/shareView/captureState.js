import { LEAD_TIMES_DEFAULT_STATUS_TOGGLES, LEAD_TIMES_STATUS_KEYS, resolveLeadTimesLastN, resolveLeadTimesMode } from '../cohort/cohortUtils.js';
import { SHARE_VIEW_ALERT_KEYS, SHARE_VIEW_MY_TEAM_MODE, SHARE_VIEW_VERSION } from './viewDefaults.js';

// The Statistics views that carry a range: a quarter pair (Lead Times) or a Sprint pair (the three source-only views).
export const STATS_RANGE_KIND = Object.freeze({ cohort: 'quarter', excludedCapacity: 'sprint', monoCrossShare: 'sprint', projectTrack: 'sprint' });

// Lead Times carries only its active mode's selection: Created its quarters, Closed `lead` and its own quarters,
// Last N `lead` and `n` with no quarters.
function leadTimesRange(snapshot) {
    const lead = resolveLeadTimesMode(snapshot.cohortMode);
    if (lead === 'closed') return { lead, from: snapshot.cohortClosedStartQuarter, to: snapshot.cohortClosedEndQuarter };
    if (lead === 'last_n') return { lead, n: resolveLeadTimesLastN(snapshot.cohortLastN) };
    return { from: snapshot.cohortStartQuarter, to: snapshot.cohortEndQuarter };
}

// The Lead Times filters as they stand: Project, the ticked Exclude boxes, the status toggles the active mode shows and Group By. A snapshot
// field that was never set reads as the model default; the encoder drops each key that equals its default.
function leadTimesFilters(snapshot) {
    const toggles = { ...LEAD_TIMES_DEFAULT_STATUS_TOGGLES, ...(snapshot.cohortStatusToggles || {}) };
    return {
        lproject: snapshot.cohortProjectFilter || 'all',
        lexclude: [snapshot.cohortExcludeAdHoc && 'adhoc', (snapshot.cohortExcludeCapacity ?? true) && 'capacity'].filter(Boolean),
        lstatus: LEAD_TIMES_STATUS_KEYS[resolveLeadTimesMode(snapshot.cohortMode)].filter((status) => toggles[status]),
        lgroupby: snapshot.cohortGroupBy === 'month' ? 'month' : 'quarter',
    };
}

// The Board's facet selection and explicitly focused column. A facet the selection leaves absent is neutral, and a single-option
// or both-ticked state is neutral too, so only a narrowing facet is carried.
// DELIVERY's Allocation is the one Board facet that can be explicitly empty ("No Allocation only").
function boardViewState(mode, snapshot, focusColumn, combinedWorkModel) {
    if (mode !== 'board') return {};
    const selection = snapshot.engBoardFilterSelection || {};
    const out = {};
    BOARD_FACET_KEYS.forEach(([facet, key]) => { if (Array.isArray(selection[facet]) && selection[facet].length) out[key] = [...selection[facet]]; });
    if (combinedWorkModel && Array.isArray(selection.projects) && !selection.projects.length) out.bprojects = [];
    if (Array.isArray(selection.assignee) && selection.assignee[0] === 'unassigned') out.bassignee = ['unassigned'];
    if (Array.isArray(selection.track) && selection.track.length < 2) out.btrack = [...selection.track];
    // An explicit Epic target names its own column; otherwise the column the sender explicitly focused.
    const column = focusColumn || snapshot.boardView?.focusedId;
    if (column) out.bcolumn = String(column);
    return out;
}

// Builds the ShareViewState for the Share control from committed state only: the committed search text
// (not the input), the raw facet state (not the derived selection) and Teams exactly as stored. The
// encoder drops keys equal to their defaults and keys that do not apply to the mode, layout or Statistics view.
const BOARD_FACET_KEYS = [['priority', 'bpriority'], ['projects', 'bprojects']];

// `combinedWorkModel` (DELIVERY) carries the Allocation facet as `alloc`; Legacy carries `lanes`.
export function buildShareViewState({ mode, groupId, sprintId, snapshot, searchQuery, sort, rowsMode, planningSort, boardStrictScope, sprintRange, alertFlags, alertCounts, focus, combinedWorkModel = false }) {
    const rendered = SHARE_VIEW_ALERT_KEYS.filter(key => Number(alertCounts?.[key] || 0) > 0);
    // A link to one alert group opens only that group's card; every other card is folded.
    const targetKey = focus?.kind === 'alertTeam' ? (focus.anchor === 'followupEpics' ? 'followup' : focus.anchor) : null;
    const expanded = targetKey && rendered.includes(targetKey) ? [targetKey] : rendered.filter(key => alertFlags[key][0]);
    const statsView = snapshot.statsView;
    const rangeKind = Object.hasOwn(STATS_RANGE_KIND, statsView) ? STATS_RANGE_KIND[statsView] : null;
    const range = rangeKind === 'quarter' ? leadTimesRange(snapshot)
        : rangeKind === 'sprint' && sprintRange.start && sprintRange.end ? { from: String(sprintRange.start), to: String(sprintRange.end) }
            : {};
    const candidate = {
        version: SHARE_VIEW_VERSION, mode, group: String(groupId), sprint: String(sprintId),
        scope: boardStrictScope || undefined,
        teams: snapshot.selectedTeams.includes('all') ? ['all'] : [...snapshot.selectedTeams],
        find: searchQuery,
        status: snapshot.engStatusFilter, priority: snapshot.engPriorityFilter,
        track: Array.isArray(snapshot.engProjectTrackFilter) ? [...snapshot.engProjectTrackFilter] : undefined,
        lanes: combinedWorkModel ? undefined : { product: snapshot.showProduct, tech: snapshot.showTech },
        alloc: combinedWorkModel && Array.isArray(snapshot.engAllocationFilter) ? [...snapshot.engAllocationFilter] : undefined,
        initiatives: typeof snapshot.groupByInitiativeChoice === 'boolean' ? snapshot.groupByInitiativeChoice : undefined,
        sort, rows: rowsMode || undefined,
        psort: Array.isArray(planningSort) && planningSort.length ? planningSort.map(({ columnId, direction }) => ({ columnId, direction })) : undefined,
        ...boardViewState(mode, snapshot, focus?.column, combinedWorkModel),
        stats: statsView, ...range, ...(rangeKind === 'quarter' ? leadTimesFilters(snapshot) : {}),
        alerts: rendered.length ? (snapshot.showAlertsPanel || targetKey ? (expanded.length ? expanded : 'none') : 'off') : undefined,
        alertTeam: focus?.kind === 'alertTeam' ? { anchor: focus.anchor, id: focus.id } : undefined,
        focus: focus && focus.kind !== 'alertTeam' ? { kind: focus.kind, key: focus.key } : undefined,
    };
    return Object.fromEntries(Object.entries(candidate).filter(([, value]) => value !== undefined));
}

// My Team (#311): the Department, the Sprint value (the link grammar, not a numeric id) and the single My Team Team.
export function buildMyTeamShareViewState({ groupId, sprintValue, teamId }) {
    const state = { version: SHARE_VIEW_VERSION, mode: SHARE_VIEW_MY_TEAM_MODE, group: String(groupId), sprint: String(sprintValue) };
    return teamId ? { ...state, team: String(teamId) } : state;
}

// The four My Team hand-offs (spec section 4): Catch Up and Planning take the Team as `teams`, the Board ignores Team scope, and
// Statistics opens the Team-honouring Teams view. Each carries the admitted Sprint id.
export function buildMyTeamHandoffState({ destination, groupId, sprintId, teamId }) {
    const state = { version: SHARE_VIEW_VERSION, mode: destination, group: String(groupId), sprint: String(sprintId) };
    const teams = teamId ? [String(teamId)] : undefined;
    if (destination === 'board') return state;
    if (destination === 'statistics') return teams ? { ...state, stats: 'teams', teams } : { ...state, stats: 'teams' };
    return teams ? { ...state, teams } : state;
}
