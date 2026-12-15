// Defaults and closed vocabularies for shareable view links (design: "Link contract" and
// "Semantics"). An omitted link key means the constant kept here, never the recipient's saved
// preference, so the encoder and the apply read the same values. A constant that already has an
// owner module is imported from it; the few owner literals that are not exported are pinned by
// tests/test_share_view_codec.js, so a change at the owner fails a test instead of drifting.
import { DEFAULT_ENG_STATUS_FILTER } from '../eng/engCatchUpFilters.js';
import { DEFAULT_ENG_EPIC_SORT, ENG_EPIC_SORT_OPTIONS } from '../eng/engTaskUtils.js';
import { PROJECT_TRACK_COMMITTED, PROJECT_TRACK_FLEXIBLE } from '../eng/engProjectTrack.js';
import { PRIORITY_AXIS } from '../stats/statsConstants.js';
import {
    LEAD_TIMES_DEFAULT_STATUS_TOGGLES, LEAD_TIMES_LAST_N_OPTIONS, LEAD_TIMES_MODES, LEAD_TIMES_STATUS_KEYS, getCurrentQuarterLabel,
} from '../cohort/cohortUtils.js';
import { buildDefaultExcludedCapacityRange } from '../stats/excludedCapacityStats.js';

export const SHARE_VIEW_VERSION = 1;

// ENG modes a link can carry. Scenario and EPM are out of v1 (design: Non-goals).
export const SHARE_VIEW_MODES = Object.freeze(['catch-up', 'planning', 'board', 'statistics']);

// My Team (#311) carries the Sprint value (`YYYYQn`) in `sprint` and one catalog Team id in `team`.
export const SHARE_VIEW_MY_TEAM_MODE = 'my-team';
export const SHARE_VIEW_MAX_TEAM_ID = 80;
export const isShareViewMode = (mode) => SHARE_VIEW_MODES.includes(mode) || mode === SHARE_VIEW_MY_TEAM_MODE;

// Board scope tokens; the empty string is the ordinary sprint scope (dashboard.jsx boardStrictScope).
export const SHARE_VIEW_BOARD_SCOPES = Object.freeze(['component', 'allocation', 'all_work']);

// Board facet option ids the link may name (the Board's own facets, eng/engBoardFilters.js); priority uses SHARE_VIEW_PRIORITY_IDS.
export const SHARE_VIEW_BOARD_PROJECT_IDS = Object.freeze(['tech', 'product', 'other']);
// DELIVERY Allocation option ids (`alloc`, eng/engCatchUpFilters.js). `none` in `alloc` and `bprojects` is the explicit empty list: No Allocation only.
export const SHARE_VIEW_ALLOCATION_IDS = Object.freeze(['product', 'tech']);
export const SHARE_VIEW_BOARD_ASSIGNEE_IDS = Object.freeze(['unassigned']);

// Planning is the table only (#323): `list` still parses so an old Planning List link opens, as the table (resolver.js).
export const SHARE_VIEW_PLANNING_LAYOUTS = Object.freeze(['list', 'table']);

// The Planning table's own row modes; the link spells them `epics` and `stories`.
export const SHARE_VIEW_PLANNING_ROWS = Object.freeze(['epic', 'story']);

// The Planning table's own column sort (`psort`): up to five ordered criteria, each a column id and a direction.
export const SHARE_VIEW_PLANNING_SORT_MAX = 5;
export const SHARE_VIEW_PLANNING_SORT_DIRECTIONS = Object.freeze(['asc', 'desc']);

export const SHARE_VIEW_SORTS = Object.freeze(ENG_EPIC_SORT_OPTIONS.map((option) => option.value));

// Project Track facet option ids (the Epic's recognized values).
export const SHARE_VIEW_TRACK_IDS = Object.freeze([PROJECT_TRACK_COMMITTED, PROJECT_TRACK_FLEXIBLE]);

// The six canonical priority labels; the only ids a `priority` facet atom may resolve to.
export const SHARE_VIEW_PRIORITY_IDS = Object.freeze([...PRIORITY_AXIS]);

// Statistics views and the optional keys each one honors: `teams` for the four task-loading
// views, `from` and `to` for Lead Times quarters (`cohort`) and the three source-only sprint views,
// `lead` and `n` for the Lead Times mode (`cohort`), and `lproject`, `lexclude`, `lstatus` and `lgroupby` for its filters.
export const SHARE_VIEW_STATS_KEYS_BY_VIEW = Object.freeze({
    teams: Object.freeze(['teams']),
    priority: Object.freeze(['teams']),
    burnout: Object.freeze(['teams']),
    cohort: Object.freeze(['teams', 'from', 'to', 'lead', 'n', 'lproject', 'lexclude', 'lstatus', 'lgroupby']),
    excludedCapacity: Object.freeze(['from', 'to']),
    monoCrossShare: Object.freeze(['from', 'to']),
    projectTrack: Object.freeze(['from', 'to']),
});
export const SHARE_VIEW_STATS_VIEWS = Object.freeze(Object.keys(SHARE_VIEW_STATS_KEYS_BY_VIEW));

// Lead Times modes a link can name with `lead` (Created is the default, so it is never written) and the
// counts `n` can take with `lead=last_n`; both are owned by the cohort model.
export const SHARE_VIEW_LEAD_TIMES_LEADS = Object.freeze(LEAD_TIMES_MODES.filter((mode) => mode !== 'created'));
export const SHARE_VIEW_LEAD_TIMES_COUNTS = LEAD_TIMES_LAST_N_OPTIONS;

// Lead Times filters. `lexclude` lists the Exclude boxes that are ticked, `lstatus` the status toggles that are on (the vocabulary and
// the starting set depend on the mode), `lgroupby` the Group By choice; all four are owned by the cohort model and the Stats panel.
export const SHARE_VIEW_LEAD_TIMES_EXCLUDES = Object.freeze(['adhoc', 'capacity']);
export const SHARE_VIEW_LEAD_TIMES_GROUPS = Object.freeze(['quarter', 'month']);
export const SHARE_VIEW_LEAD_TIMES_STATUS_KEYS = LEAD_TIMES_STATUS_KEYS;
// Every status a link can name: the Created set, which holds the other modes' toggles.
export const SHARE_VIEW_LEAD_TIMES_STATUSES = LEAD_TIMES_STATUS_KEYS.created;
export const SHARE_VIEW_LEAD_TIMES_STATUS_DEFAULTS = Object.freeze(Object.fromEntries(
    Object.entries(LEAD_TIMES_STATUS_KEYS).map(([mode, keys]) => [mode, Object.freeze(keys.filter((key) => LEAD_TIMES_DEFAULT_STATUS_TOGGLES[key]))]),
));

// Catch Up alert categories; the keys name the ten expand flags, in the panel's order.
export const SHARE_VIEW_ALERT_KEYS = Object.freeze([
    'missing', 'blocked', 'followup', 'backlog', 'missingTeam',
    'missingLabels', 'needsStories', 'waiting', 'empty', 'done',
]);
// `followupEpics` is the second list inside the `followup` card.
export const SHARE_VIEW_ALERT_ANCHORS = Object.freeze([...SHARE_VIEW_ALERT_KEYS, 'followupEpics']);

// Defaults of every optional key. Absent state key = this value. `from` and `to` depend on today
// (Lead Times) or on the link's own Sprint (source-only views), so those two are the owner functions.
// The encoder never relies on `quarterRange`: a Lead Times link always carries its range, so it keeps
// its meaning whatever the date. Only the apply uses it, for a link that has no range.
export const SHARE_VIEW_DEFAULTS = Object.freeze({
    mode: 'catch-up',
    scope: '',
    teams: Object.freeze(['all']),
    find: '',
    status: DEFAULT_ENG_STATUS_FILTER,
    priority: null,
    track: undefined,
    lanes: Object.freeze({ product: true, tech: true }),
    alloc: undefined,
    initiatives: null,
    sort: DEFAULT_ENG_EPIC_SORT,
    layout: 'table',
    rows: 'epic',
    stats: 'teams',
    lead: 'created',
    n: LEAD_TIMES_LAST_N_OPTIONS[0],
    // `all` is every Project; Excluded Capacity is ticked and Ad Hoc is not.
    lproject: 'all',
    lexclude: Object.freeze(['capacity']),
    lgroupby: 'quarter',
    // Panel shown with every category expanded.
    alerts: SHARE_VIEW_ALERT_KEYS,
    quarterRange: () => {
        const quarter = getCurrentQuarterLabel();
        return { from: quarter, to: quarter };
    },
    sprintRange: (sprintId) => {
        const range = buildDefaultExcludedCapacityRange([{ id: sprintId }], sprintId);
        return { from: range.startSprintId, to: range.endSprintId };
    },
});

// Optional ShareViewState keys that apply to each mode. `version`, `mode`, `group` and `sprint`
// apply to every mode and are always written, so they are not listed. Two narrowings follow the
// design's per-view columns: Planning `rows` and `psort` apply to the table and `initiatives` and `sort` to
// the retired list, which the app no longer writes; Statistics keys follow SHARE_VIEW_STATS_KEYS_BY_VIEW.
export const SHARE_VIEW_KEYS_BY_MODE = Object.freeze({
    'catch-up': Object.freeze(['teams', 'find', 'status', 'priority', 'track', 'lanes', 'alloc', 'initiatives', 'sort', 'alerts', 'alertTeam', 'focus']),
    planning: Object.freeze(['teams', 'find', 'status', 'priority', 'track', 'lanes', 'alloc', 'layout', 'rows', 'psort', 'initiatives', 'sort', 'focus']),
    board: Object.freeze(['scope', 'find', 'bpriority', 'bprojects', 'bassignee', 'btrack', 'bcolumn', 'focus']),
    statistics: Object.freeze(['teams', 'stats', 'from', 'to', 'lead', 'n', 'lproject', 'lexclude', 'lstatus', 'lgroupby']),
    [SHARE_VIEW_MY_TEAM_MODE]: Object.freeze(['team']),
});
export const SHARE_VIEW_PLANNING_KEYS_BY_LAYOUT = Object.freeze({
    table: Object.freeze(['rows', 'psort']),
    list: Object.freeze(['initiatives', 'sort']),
});

// Query key -> notice category (design: Notice). `epic` and `story` fill the one `focus` slot.
export const SHARE_VIEW_CATEGORY_BY_KEY = Object.freeze({
    group: 'group',
    sprint: 'sprint',
    mode: 'mode',
    scope: 'mode',
    layout: 'mode',
    rows: 'mode',
    stats: 'mode',
    from: 'mode',
    to: 'mode',
    lead: 'mode',
    n: 'mode',
    lproject: 'filters',
    lexclude: 'filters',
    lstatus: 'filters',
    lgroupby: 'filters',
    teams: 'teams',
    team: 'teams',
    find: 'filters',
    status: 'filters',
    priority: 'filters',
    track: 'filters',
    lanes: 'filters',
    alloc: 'filters',
    initiatives: 'filters',
    sort: 'filters',
    psort: 'filters',
    bpriority: 'filters',
    bprojects: 'filters',
    bassignee: 'filters',
    btrack: 'filters',
    bcolumn: 'filters',
    alerts: 'focus',
    alertTeam: 'focus',
    epic: 'focus',
    story: 'focus',
});
