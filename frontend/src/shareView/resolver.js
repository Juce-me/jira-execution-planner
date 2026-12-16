// Pure resolution of a decoded share-view link against the recipient's own catalogs (design:
// docs/plans/SUPPORT-shareable-view-links-design-194.md, "Link contract" and "Apply machine").
// A link only selects among values the recipient already owns. A miss is reported as a notice
// category and its key is skipped; nothing here widens a miss into a value that changes the view.
import { LEAD_TIMES_LAST_N_OPTIONS, LEAD_TIMES_STATUS_KEYS, buildQuarterOptions, compareQuarterLabels, getCurrentQuarterLabel } from '../cohort/cohortUtils.js';
import { buildDefaultExcludedCapacityRange, compareSprintsChronologically } from '../stats/excludedCapacityStats.js';
import { PRIORITY_AXIS } from '../stats/statsConstants.js';
import { quarterFromSprintName } from '../workStructure/configurationContext.js';
import {
    SHARE_VIEW_ALERT_ANCHORS,
    SHARE_VIEW_ALERT_KEYS,
    SHARE_VIEW_DEFAULTS,
    SHARE_VIEW_LEAD_TIMES_STATUS_DEFAULTS,
    SHARE_VIEW_MODES,
    SHARE_VIEW_MY_TEAM_MODE,
    isShareViewMode,
} from './viewDefaults.js';

const MODES = new Set(SHARE_VIEW_MODES);
const ALERT_ANCHORS = new Set(SHARE_VIEW_ALERT_ANCHORS);
const BOARD_SCOPES = new Set(['component', 'allocation', 'all_work']);
// Statistics views that load tasks and so honor Teams; the other three read the stats source only.
const TEAM_STATS_VIEWS = new Set(['teams', 'priority', 'burnout', 'cohort']);
const SPRINT_RANGE_STATS_VIEWS = new Set(['excludedCapacity', 'monoCrossShare', 'projectTrack']);
const FOCUS_KINDS = new Set(['epic', 'story']);
const SPRINT_STATE_RANK = { active: 0, closed: 1, future: 2 };
// useStatsData.js builds cohortQuarterOptions as buildQuarterOptions(currentQuarter, 16).
const QUARTER_WINDOW = 16;

const linkValue = (state, key) => (state[key] === undefined ? SHARE_VIEW_DEFAULTS[key] : state[key]);
const unique = (values) => [...new Set(values)];
// Same fold as includesId in eng/engCatchUpFilters.js: trim, then lowercase.
const normalizeId = (value) => String(value ?? '').trim().toLowerCase();
// Same cleaning as activeGroupTeamIds in dashboard.jsx: trimmed, de-duplicated, non-empty.
const normalizeTeamIds = (ids) => unique((ids || []).map((id) => String(id || '').trim()).filter(Boolean));

// My Team (#311): the Sprint value's best catalog row (active, then closed, then future), searched in the viewed catalog, then in
// the sibling configurations' rows. No hit while a sibling is unanswered is `pending` (null); a settled miss does not exist for My
// Team (2026-12-11): it opens on the viewed catalog's current Sprint (active, else the latest row) with `fellBack`, and with an
// empty catalog there is none (undefined). A remembered value goes through the same function.
export function resolveMyTeamSprint(value, ctx) {
    const best = rows => rows.filter(row => quarterFromSprintName(row?.name) === value)
        .sort((a, b) => (SPRINT_STATE_RANK[String(a.state || '').toLowerCase()] ?? 3) - (SPRINT_STATE_RANK[String(b.state || '').toLowerCase()] ?? 3))[0];
    const row = best(ctx.sprints || []) || best(ctx.siblingSprints || []);
    if (row) return { id: row.id, name: row.name, state: row.state, value };
    if (!ctx.siblingsSettled) return null;
    const rows = ctx.sprints || [];
    const currentQuarter = ctx.currentQuarter || getCurrentQuarterLabel();
    // The same order as `defaultSprintId` (dashboardRuntime.js): active, else the Sprint named for the current quarter, else the latest row.
    const current = rows.find(entry => String(entry.state || '').toLowerCase() === 'active') || rows.find(entry => entry.name === currentQuarter) || rows[rows.length - 1];
    return current ? { id: current.id, name: current.name, state: current.state, value: quarterFromSprintName(current.name), fellBack: true } : undefined;
}

function resolveMyTeamScope(state, ctx, group) {
    const sprint = state.sprint === undefined ? undefined : resolveMyTeamSprint(state.sprint, ctx);
    const reported = [...(group ? [] : ['group']), ...(sprint === undefined ? ['sprint'] : [])];
    if (reported.length) return { ok: false, reason: group ? 'sprint_unresolved' : 'group_unresolved', reported };
    if (sprint === null) return { ok: false, pending: true, reason: 'sprint_pending', reported: [] };
    return { ok: true, group: { id: group.id, teamIds: normalizeTeamIds(group.teamIds) }, sprint, mode: SHARE_VIEW_MY_TEAM_MODE, reported: sprint.fellBack ? ['sprintNotFound'] : [] };
}

// The link's one Team, when it is a Team of the group; a foreign or unknown Team is reported and never requested.
export function resolveShareViewMyTeam(state, group) {
    if (state.team === undefined) return { team: null, reported: [] };
    return normalizeTeamIds(group.teamIds).includes(state.team) ? { team: state.team, reported: [] } : { team: null, reported: ['teams'] };
}

// ctx = { visibleGroups: [{ id, teamIds }], sprints: [{ id, name, state, ... }],
//         boardScopeReady?: (groupId, scope) => boolean, currentQuarter?: 'YYYYQn',
//         siblingSprints?, siblingsSettled? (My Team only) }
export function resolveShareViewScope(state, ctx) {
    if (state.mode === SHARE_VIEW_MY_TEAM_MODE && isShareViewMode(state.mode)) {
        return resolveMyTeamScope(state, ctx, (ctx.visibleGroups || []).find((entry) => String(entry.id) === state.group));
    }
    const group = (ctx.visibleGroups || []).find((entry) => String(entry.id) === state.group);
    const sprint = (ctx.sprints || []).find((entry) => String(entry.id) === state.sprint);
    const reported = [];
    if (!group) reported.push('group');
    if (!sprint) reported.push('sprint');
    if (!group || !sprint) {
        return { ok: false, reason: group ? 'sprint_unresolved' : 'group_unresolved', reported };
    }
    // EngModeControl disables Planning only for closed Sprints; Board and Statistics are always available.
    const sprintState = String(sprint.state || '').toLowerCase();
    const available = MODES.has(state.mode)
        && !(state.mode === 'planning' && sprintState === 'closed');
    if (!available) reported.push('mode');
    return {
        ok: true,
        group: { id: group.id, teamIds: normalizeTeamIds(group.teamIds) },
        sprint: { id: sprint.id, name: sprint.name, state: sprint.state },
        mode: available ? state.mode : 'catch-up',
        reported,
    };
}

function teamsApply(state, mode) {
    if (mode === 'catch-up' || mode === 'planning') return true;
    return mode === 'statistics' && TEAM_STATS_VIEWS.has(linkValue(state, 'stats'));
}

// `mode` is the resolved mode; it differs from state.mode after a fall-back to Catch Up.
export function resolveShareViewTeams(state, group, mode = state.mode) {
    if (!teamsApply(state, mode)) return { teams: null, reported: [] };
    const requested = unique(linkValue(state, 'teams'));
    if (requested.includes('all')) return { teams: ['all'], reported: [] };
    const inGroup = new Set(normalizeTeamIds(group.teamIds));
    const kept = requested.filter((id) => inGroup.has(id));
    // No match skips the key: sanitizeSelectedTeamsForScope would widen it to ['all'].
    if (!kept.length) return { teams: null, reported: ['teams'] };
    return { teams: kept, reported: kept.length < requested.length ? ['teams'] : [] };
}

// Atoms matched case-insensitively against the option ids present now, each returned as the
// option's own id; an atom with no option is dropped.
function matchOptionIds(atoms, optionIds) {
    const byId = new Map((optionIds || []).map((id) => [normalizeId(id), id]));
    const matched = atoms.filter((atom) => byId.has(normalizeId(atom)));
    return { ids: unique(matched.map((atom) => byId.get(normalizeId(atom)))), dropped: matched.length < atoms.length };
}

// null = neutral, { only } or { hidden }. Returns { value } or null when the key is skipped.
function resolveMultiFacet(link, fallback, optionIds, reported) {
    if (link === undefined) return { value: fallback };
    if (link === null) return { value: null };
    const form = Array.isArray(link.only) ? 'only' : 'hidden';
    const { ids, dropped } = matchOptionIds(link[form], optionIds);
    if (dropped) reported.push('filters');
    return ids.length ? { value: { [form]: ids } } : null;
}

// undefined = neutral, [] = only Epics without a Project Track, else the listed option ids.
function resolveTrackFacet(link, optionIds, reported) {
    if (link === undefined) return { value: SHARE_VIEW_DEFAULTS.track };
    if (!link.length) return { value: [] };
    const { ids, dropped } = matchOptionIds(link, optionIds);
    if (dropped) reported.push('filters');
    return ids.length ? { value: ids } : null;
}

// options = { status, priority, track }: the facet option ids present when the scope has loaded.
// `apply.track` and `apply.alloc` are own properties holding undefined when the link leaves them
// neutral; a skipped key is absent, so callers test Object.hasOwn(apply, key). `alloc` (DELIVERY
// Allocation) names a closed vocabulary the codec already checked, so it applies as decoded.
export function resolveShareViewFacets(state, options, mode = state.mode) {
    const apply = {};
    const reported = [];
    if (mode !== 'catch-up' && mode !== 'planning') return { apply, reported };
    // Priority is limited to the six canonical labels the facet is built from.
    const priorityIds = (options.priority || []).filter((id) => PRIORITY_AXIS.includes(id));
    const resolved = {
        status: resolveMultiFacet(state.status, SHARE_VIEW_DEFAULTS.status, options.status, reported),
        priority: resolveMultiFacet(state.priority, SHARE_VIEW_DEFAULTS.priority, priorityIds, reported),
        track: resolveTrackFacet(state.track, options.track, reported),
        alloc: { value: linkValue(state, 'alloc') },
    };
    for (const [key, facet] of Object.entries(resolved)) {
        if (facet) apply[key] = facet.value;
    }
    return { apply, reported: unique(reported) };
}

// Omitted means the default constant: panel shown, every category expanded. `off` hides only the
// panel; `none` collapses all. A category the sprint state does not render is not an error.
function resolveAlerts(value) {
    const keys = [...SHARE_VIEW_ALERT_KEYS];
    const open = new Set(Array.isArray(value) ? value : value === 'none' ? [] : keys);
    return { panel: value !== 'off', expanded: Object.fromEntries(keys.map((key) => [key, open.has(key)])) };
}

// The default (no strict scope) needs no readiness; a strict scope applies only once the Board is
// ready for the link's group. Returns undefined to skip the key.
function resolveBoardScope(state, scope, ctx, reported) {
    const requested = linkValue(state, 'scope');
    if (requested === SHARE_VIEW_DEFAULTS.scope) return requested;
    if (BOARD_SCOPES.has(requested) && ctx.boardScopeReady?.(scope.group.id, requested) === true) return requested;
    reported.push('mode');
    return undefined;
}

function quarterRange(from, to, currentQuarter) {
    const quarters = buildQuarterOptions(currentQuarter, QUARTER_WINDOW);
    return quarters.includes(from) && quarters.includes(to) && compareQuarterLabels(from, to) <= 0 ? { from, to } : null;
}

function sprintRange(from, to, sprints) {
    const ordered = [...sprints].sort(compareSprintsChronologically);
    const start = ordered.findIndex((entry) => String(entry.id) === from);
    const end = ordered.findIndex((entry) => String(entry.id) === to);
    return start >= 0 && end >= start ? { from: String(ordered[start].id), to: String(ordered[end].id) } : null;
}

// Both bounds or neither, from <= to, quarters inside the 16-quarter window, Sprint ids in the
// catalog. Anything else falls back to the default range and reports `mode`.
function resolveStatsRange(state, view, scope, ctx, reported) {
    const quarterBased = view === 'cohort';
    if (!quarterBased && !SPRINT_RANGE_STATS_VIEWS.has(view)) return null;
    // A Last N link names no quarters: whatever it carries is ignored and the default pair stands.
    if (quarterBased && linkValue(state, 'lead') === 'last_n') {
        const currentQuarter = ctx.currentQuarter || getCurrentQuarterLabel();
        return { from: currentQuarter, to: currentQuarter };
    }
    const currentQuarter = ctx.currentQuarter || getCurrentQuarterLabel();
    let fallback = { from: currentQuarter, to: currentQuarter };
    if (!quarterBased) {
        const { startSprintId, endSprintId } = buildDefaultExcludedCapacityRange(ctx.sprints, scope.sprint.id);
        fallback = { from: startSprintId, to: endSprintId };
    }
    const { from, to } = state;
    if (from === undefined && to === undefined) return fallback;
    // A lone bound matches nothing in either validator, so only complete pairs survive.
    const range = quarterBased ? quarterRange(from, to, currentQuarter) : sprintRange(from, to, ctx.sprints);
    if (!range) reported.push('mode');
    return range || fallback;
}

// Lead Times: the link's mode and, for Last N only, its count; a Last N link without a valid count falls back to
// the first option and reports `mode`.
function resolveLeadTimesMode(state, apply, reported) {
    apply.lead = linkValue(state, 'lead');
    const [fallback] = LEAD_TIMES_LAST_N_OPTIONS;
    apply.n = apply.lead === 'last_n' && state.n !== undefined ? state.n : fallback;
    if (apply.lead === 'last_n' && state.n === undefined) reported.push('mode');
}

// Lead Times filters: each the link's value or the model default of the resolved mode, never the recipient's saved choice. A status the
// mode has no toggle for (a Closed link naming In Progress) is dropped and reported under filters. The Project is judged against the
// loaded Epics by the Stats panel itself, which falls back to All Projects when none has it.
function resolveLeadTimesFilters(state, apply, reported) {
    apply.lproject = linkValue(state, 'lproject');
    apply.lexclude = [...linkValue(state, 'lexclude')];
    apply.lgroupby = linkValue(state, 'lgroupby');
    const requested = state.lstatus === undefined ? SHARE_VIEW_LEAD_TIMES_STATUS_DEFAULTS[apply.lead] : state.lstatus;
    apply.lstatus = requested.filter((status) => LEAD_TIMES_STATUS_KEYS[apply.lead].includes(status));
    if (apply.lstatus.length < requested.length) reported.push('filters');
}

function focusApplies(candidate, state, mode) {
    if (candidate.kind === 'alertTeam') {
        return mode === 'catch-up' && state.alerts !== 'off' && ALERT_ANCHORS.has(candidate.anchor);
    }
    // The Board reveals Epic cards only; its Epics are the cards of the focused column.
    if (mode === 'board') return candidate.kind === 'epic';
    if (!FOCUS_KINDS.has(candidate.kind) || (mode !== 'catch-up' && mode !== 'planning')) return false;
    // The Planning table never switches its Epics/Stories rows: the target must be in the link's rows.
    if (mode === 'planning') return candidate.kind === planningRows(state);
    return true;
}

// Planning is the table only (#323): an old List link (`layout=list`) carries no rows, so it opens the rows of its Epic or Story focus.
function planningRows(state) {
    if (linkValue(state, 'layout') === 'list' && FOCUS_KINDS.has(state.focus?.kind)) return state.focus.kind;
    return linkValue(state, 'rows') === 'story' ? 'story' : 'epic';
}

// At most one target; alertTeam outranks epic and story. `dropped` is true when the link carried
// a target that was not chosen, so the notice names `focus`.
function selectFocus(state, mode) {
    const candidates = [];
    if (state.alertTeam) candidates.push({ kind: 'alertTeam', anchor: state.alertTeam.anchor, id: state.alertTeam.id });
    if (state.focus) candidates.push({ kind: state.focus.kind, key: state.focus.key });
    const target = candidates.find((candidate) => focusApplies(candidate, state, mode)) || null;
    return { target, dropped: candidates.length > (target ? 1 : 0) };
}

export function resolveShareViewFocus(state, mode) {
    return selectFocus(state, mode).target;
}

// Only the keys that apply to the resolved mode, each the link value or its default constant.
// Teams, facets and focus are resolved by their own functions once their data has loaded.
export function buildShareViewFieldPlan(state, scope, ctx = {}) {
    const apply = {};
    const reported = [];
    const take = (...keys) => keys.forEach((key) => { apply[key] = linkValue(state, key); });
    if (scope.mode === 'board') {
        take('find');
        // The Board's own facet selection (an absent facet is neutral) and the focused column; an unknown column id is ignored by the Board.
        const facets = { priority: state.bpriority, projects: state.bprojects, assignee: state.bassignee, track: state.btrack };
        apply.boardFilters = Object.fromEntries(Object.entries(facets).filter(([, ids]) => ids !== undefined));
        apply.boardColumn = state.bcolumn ?? null;
        const boardScope = resolveBoardScope(state, scope, ctx, reported);
        if (boardScope !== undefined) apply.scope = boardScope;
    } else if (scope.mode === SHARE_VIEW_MY_TEAM_MODE) {
        // My Team carries only its scope and Team, both applied in Stage A.
    } else if (scope.mode === 'statistics') {
        take('stats');
        apply.range = resolveStatsRange(state, apply.stats, scope, ctx, reported);
        if (apply.stats === 'cohort') {
            resolveLeadTimesMode(state, apply, reported);
            resolveLeadTimesFilters(state, apply, reported);
        }
    } else {
        take('find', 'lanes');
        if (scope.mode === 'planning') {
            apply.rows = planningRows(state);
            // A link always seeds the sort: its own, or none (absent key = default, never the recipient's remembered sort).
            // An old List link (layout=list) never carried one and the encoder omits it there too.
            apply.psort = state.psort !== undefined && linkValue(state, 'layout') !== 'list' ? state.psort : [];
        } else {
            take('initiatives', 'sort');
            apply.alerts = resolveAlerts(state.alerts);
        }
    }
    if (selectFocus(state, scope.mode).dropped) reported.push('focus');
    return { apply, reported: unique(reported) };
}
