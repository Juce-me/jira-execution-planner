const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');
const React = require('react');
const { renderToString } = require('react-dom/server');

const panelPath = path.join(__dirname, '../frontend/src/stats/StatsPanel.jsx');
const views = ['teams', 'priority', 'burnout', 'cohort', 'excludedCapacity', 'monoCrossShare', 'projectTrack'];
function loadPanel() {
    const code = esbuild.buildSync({ entryPoints: [panelPath], bundle: true, write: false,
        format: 'cjs', platform: 'node', external: ['react', 'react-dom'] }).outputFiles[0].text;
    const module = { exports: {} };
    new Function('module', 'exports', 'require', code)(module, module.exports, require);
    return module.exports.StatsPanel;
}
// Synthetic initial markup values, frozen from the existing panel's child contracts.
function panelProps(statsView) {
    const emptyCounts = { done: 0, incomplete: 0, killed: 0 };
    const stats = {
        statsView, canRenderStatsPanel: true, statsGraphMode: 'weighted', setStatsView() {}, setStatsGraphMode() {},
        statsTotals: { straight: emptyCounts, weighted: emptyCounts }, statsTeamRows: [], statsBarColumns: 1,
        priorityRadar: { series: [], maxValue: 1 }, priorityRows: [],
        burnoutData: null, burnoutAssigneeFilter: 'all', setBurnoutAssigneeFilter() {}, burnoutAssigneeOptions: [],
        burndownMetric: 'storyPoints', setBurndownMetric() {}, burndownMetricIsStoryPoints: true,
        burnoutTotals: { start: 0, added: 0, closed: 0, remaining: 0, closureBuckets: emptyCounts },
        burnoutLoading: false, burnoutError: '', burnoutChartModel: null, burnoutTaskFilter: null,
        formatBurndownValue: String, buildBurnoutTaskFilter() {},
        excludedCapacitySprintOptions: [], excludedCapacityStartSprintId: '', excludedCapacityEndSprintId: '',
        setExcludedCapacityStartSprintId() {}, setExcludedCapacityEndSprintId() {}, excludedCapacityEpicDropdownRef: { current: null },
        excludedCapacityEpicDropdownOpen: false, setExcludedCapacityEpicDropdownOpen() {}, excludedCapacityFilterLabel: 'All configured',
        excludedCapacityEpicCatalog: [], excludedCapacityEffectiveFilters: [], excludedCapacityChartMode: 'teams',
        excludedCapacityMetric: 'percent', excludedCapacityEpicOptions: [], excludedCapacityRows: [],
        excludedCapacityLoading: false, excludedCapacityError: '', excludedCapacityWarnings: [],
        excludedCapacityModeOverall: { totalPoints: 0, monoPoints: 0, crossPoints: 0, crossPercent: 0 },
        excludedCapacityModeSprintRows: [], excludedCapacityModeTeamLineSeries: { rows: [], teams: [] },
        excludedCapacityLineSeries: { rows: [], teams: [] }, excludedCapacitySprintRange: [],
        effortSplitTotals: { totalPoints: 0, excludedCapacityPoints: 0, excludedCapacityPercent: 0, adHocPercent: 0, productTotalPercent: 0, techPercent: 0 },
        effortSplitRows: [], effortSplitSprintLabel: '', effortSplitVisibleBuckets: {}, formatExcludedPoints: String,
        projectTrackCapacitySide: 'product', projectTrackMode: 'epic', projectTrackTotals: { byTrack: {} },
        projectTrackSeries: { tracks: [], sprints: [] }, projectTrackBreakdown: [], projectTrackRangeLabel: '',
        projectTrackPhaseLoading: false, projectTrackPhaseError: '', projectTrackPhaseSummary: { avgDaysToFirstTrack: 0 }, projectTrackPhaseEpics: [],
        cohortQuarterOptions: ['2026Q1'], cohortStartQuarter: '2026Q1', cohortEndQuarter: '2026Q1', cohortGroupBy: 'quarter',
        cohortProjectFilter: 'all', cohortProjectOptions: [{ value: 'all', label: 'All projects' }],
        cohortMode: 'created', setCohortMode() {}, cohortClosedStartQuarter: '2026Q1', setCohortClosedStartQuarter() {}, cohortClosedEndQuarter: '2026Q1', setCohortClosedEndQuarter() {},
        cohortLastN: 30, setCohortLastN() {}, cohortScope: null, cohortFetchedCount: 0, cohortAwaitingMode: false, cohortLastNShortfall: null,
        setCohortStartQuarter() {}, setCohortEndQuarter() {}, setCohortSelectedRow() {}, setCohortGroupBy() {}, setCohortProjectFilter() {},
        setCohortExcludeAdHoc() {}, setCohortExcludeCapacity() {}, setCohortStatusToggles() {},
        cohortExcludeAdHoc: false, cohortExcludeCapacity: true, cohortStatusControls: [], cohortStatusToggles: {},
        cohortSummary: { total: 0, done: 0, killed: 0, incomplete: 0, open: 0, inProgress: 0, postponed: 0, awaitingValidation: 0 },
        cohortWorkflowStatusTotal: 0, cohortAverageLeadDays: null, cohortMedianLeadDays: null,
        cohortLoading: false, cohortError: '', cohortWarnings: [], cohortSelectedRowLabel: '', cohortGridModel: null,
        cohortOpenBars: [], cohortCompletedBars: [], burnoutScopedTeamIds: [],
    };
    return { stats, links: { buildStatLink() {}, buildPriorityStatLink() {} },
        analytics: { trackStatsAction() {}, trackStatsAnalyticsAction() {} }, onSelectBurnoutTask() {},
        showStats: true, jiraUrl: 'https://synthetic.example', activeGroupMissingComponents: [], priorityAxis: [],
        resolveStatsTeamColor: () => '#123456' };
}
for (const view of views) test(`StatsPanel SSR preserves ${view} root and seven Statistics options`, () => {
    const html = renderToString(React.createElement(loadPanel(), panelProps(view)));
    assert.equal((html.match(/class="stats-panel open"/g) || []).length, 1);
    assert.equal((html.match(/class="stats-view open"/g) || []).length, 1);
    assert.match(html, /eng-mode-control stats-view-toggle/);
    const strip = html.match(/<div[^>]*aria-label="Statistics view"[\s\S]*?<\/div>/)?.[0];
    assert.ok(strip);
    assert.equal((strip.match(/role="radio"/g) || []).length, 7);
    for (const label of ['Teams', 'Priority', 'Burndown', 'Lead Times', 'Excluded Capacity', 'Mono vs Cross', 'Project Track']) assert.ok(strip.includes(label));
});
test('StatsPanel keeps the load-stats fallback inside its one root', () => {
    const props = panelProps('teams'); props.stats.canRenderStatsPanel = false;
    const html = renderToString(React.createElement(loadPanel(), props));
    assert.equal((html.match(/class="stats-panel open"/g) || []).length, 1);
    assert.ok(html.includes('Load stats for the selected sprint.'));
    assert.equal(html.includes('stats-view-toggle'), false);
});
test('StatsPanel owns chart state ref pointer and exactly two lifecycle effects', () => {
    const source = fs.readFileSync(panelPath, 'utf8');
    const signature = source.slice(source.indexOf('function StatsPanel('), source.indexOf('}) {') + 4);
    for (const name of ['priorityHoverIndex', 'burnoutHoverPoint', 'burnoutHoverTeamKey', 'burnoutChartRef', 'resolveBurnoutPointer', 'scope']) assert.equal(signature.includes(name), false, name);
    for (const name of ['priorityHoverIndex', 'burnoutHoverPoint', 'burnoutHoverTeamKey']) assert.ok(source.includes(`const [${name},`));
    assert.ok(source.includes('const burnoutChartRef = useRef(null)'));
    assert.ok(source.includes('const resolveBurnoutPointer = React.useCallback'));
    assert.equal((source.match(/useEffect\(\(\) =>/g) || []).length, 2);
    assert.ok(source.includes('[burnoutData, burnoutAssigneeFilter, statsView]'));
    assert.ok(source.includes('[burnoutChartModel, statsView]'));
    const app = fs.readFileSync(path.join(__dirname, '../frontend/src/dashboard.jsx'), 'utf8');
    assert.equal(app.includes('priorityHoverIndex'), false);
    assert.equal(app.includes('burnoutChartRef'), false);
    assert.equal(app.includes('resolveBurnoutPointer'), false);
});

// Every Statistics view is in the markup (the inactive ones are only closed), so slice out the Lead Times view.
function renderLeadTimes(overrides = {}, workScope) {
    const props = panelProps('cohort');
    Object.assign(props.stats, overrides);
    if (workScope !== undefined) props.workScope = workScope;
    const html = renderToString(React.createElement(loadPanel(), props));
    return html.slice(html.indexOf('stats-controls cohort-controls'));
}
const closedChips = [{ key: 'done', label: 'Done' }, { key: 'killed', label: 'Killed' }, { key: 'incomplete', label: 'Incomplete' }];
const gridModel = { groupBy: 'quarter', columns: [{ index: 0, key: 'Q+0', label: 'Q+0' }], maxCellCount: 1, totals: { created: 1, resolvedWithDate: 1 },
    rows: [{ key: '2026Q1', label: '2026Q1', totalCreated: 1, openCount: 0, cells: [{ index: 0, count: 1, samples: [], statusCounts: {} }] }] };

test('Lead Times shows one Mode select with the three modes and no Assignee filter', () => {
    const html = renderLeadTimes();
    assert.match(html, /<select[^>]*aria-label="Lead Times mode"[^>]*>/);
    for (const label of ['Created', 'Closed', 'Last N']) assert.match(html, new RegExp(`<option[^>]*>${label}</option>`));
    assert.match(html, /<option value="created" selected=""/);
    assert.equal(/Assignee/.test(html), false);
});

test('Lead Times shows exactly the selection control of its mode', () => {
    const created = renderLeadTimes();
    assert.match(created, /Created quarter/);
    assert.equal(/Closed quarter|Number of epics/.test(created), false);
    const closed = renderLeadTimes({ cohortMode: 'closed', cohortStatusControls: closedChips });
    assert.match(closed, /Closed quarter/);
    assert.equal(/Created quarter|Number of epics/.test(closed), false);
    const lastN = renderLeadTimes({ cohortMode: 'last_n', cohortLastN: 50, cohortStatusControls: closedChips });
    assert.match(lastN, /<select[^>]*aria-label="Number of epics"[^>]*>/);
    for (const count of ['30', '50', '60']) assert.match(lastN, new RegExp(`<option value="${count}"`));
    assert.match(lastN, /<option value="50" selected=""/);
    assert.equal(/Created quarter|Closed quarter/.test(lastN), false);
});

const NEW_MODEL_SCOPE = { quarter: '2027Q1', label: '2027Q1', model: 'rnd_2027', roles: { parent: 'Initiative', parents: 'Initiatives', child: 'Epic', children: 'Epics' } };
const LEGACY_SCOPE = { quarter: '2026Q4', label: '2026Q4', model: 'legacy', roles: { parent: 'Epic', parents: 'Epics', child: 'Story', children: 'Stories' } };
const barItem = { key: 'X-1', summary: 'Synthetic', status: 'Done', daysOpen: 3, projectKey: 'X', teamName: 'T', assigneeName: 'A' };

test('Lead Times titles, empty text and the Number aria label use the model role word', () => {
    const overrides = { cohortGridModel: gridModel, cohortOpenBars: [], cohortCompletedBars: [] };
    const created = renderLeadTimes(overrides, NEW_MODEL_SCOPE);
    assert.match(created, /Open Initiatives \(All Cohorts\)/);
    assert.match(created, /Completed Initiatives \u2014 Lead Time \(All Cohorts\)/);
    assert.match(created, /No completed initiatives in this scope\./);
    assert.equal(/Open Epics|Completed Epics/.test(created), false);
    const lastN = renderLeadTimes({ cohortMode: 'last_n', cohortLastN: 50, cohortStatusControls: closedChips, cohortCompletedBars: [barItem] }, NEW_MODEL_SCOPE);
    assert.match(lastN, /<select[^>]*aria-label="Number of initiatives"[^>]*>/);
    assert.match(lastN, /The most recently closed initiatives that pass/);
    assert.match(lastN, /Open all completed initiatives in Jira/);
    assert.match(lastN, /Most recently closed initiatives/);
    assert.match(lastN, /Middle lead time of the most recently closed initiatives/);
    const closed = renderLeadTimes({ cohortMode: 'closed', cohortStatusControls: closedChips }, NEW_MODEL_SCOPE);
    assert.match(closed, /Initiatives closed in the selected range/);
    assert.match(renderLeadTimes({}, NEW_MODEL_SCOPE), /Terminal initiatives with lead time/);
    assert.equal(/closed epics|epics closed|Terminal epics/.test(lastN + closed), false);
});

test('Lead Times Legacy output is unchanged by the role word wiring', () => {
    const overrides = { cohortGridModel: gridModel, cohortOpenBars: [], cohortCompletedBars: [] };
    for (const scope of [LEGACY_SCOPE, null, undefined]) {
        const created = renderLeadTimes(overrides, scope);
        assert.match(created, /Open Epics \(All Cohorts\)/);
        assert.match(created, /Completed Epics \u2014 Lead Time \(All Cohorts\)/);
        assert.match(created, /No completed epics in this scope\./);
        const lastN = renderLeadTimes({ cohortMode: 'last_n', cohortLastN: 50, cohortStatusControls: closedChips, cohortCompletedBars: [barItem] }, scope);
        assert.match(lastN, /<select[^>]*aria-label="Number of epics"[^>]*>/);
        assert.match(lastN, /The most recently closed epics that pass/);
        assert.match(lastN, /Open all completed epics in Jira/);
    }
});

test('Lead Times closed modes hide the open-work parts that Created shows', () => {
    const created = renderLeadTimes({ cohortGridModel: gridModel });
    assert.match(created, /Workflow Status/);
    assert.match(created, /Open Epics \(All Cohorts\)/);
    assert.match(created, /<th class="cohort-row-total">Open<\/th>/);
    for (const mode of ['closed', 'last_n']) {
        const html = renderLeadTimes({ cohortMode: mode, cohortGridModel: gridModel, cohortStatusControls: closedChips });
        assert.equal(/Workflow Status|Open Epics|In Progress|Postponed/.test(html), false, mode);
        assert.equal(/<th class="cohort-row-total">Open<\/th>/.test(html), false, mode);
        assert.match(html, /Completed Epics/);
        assert.match(html, /Epics Overview/);
    }
});

test('Lead Times names the mode in the card notes and the Completed Epics description', () => {
    assert.match(renderLeadTimes(), /Terminal epics with lead time/);
    assert.match(renderLeadTimes(), /Created within the selected Lead Times quarter range and reached a terminal status, with lead time shown\./);
    const closed = renderLeadTimes({ cohortMode: 'closed', cohortStatusControls: closedChips });
    assert.match(closed, /Epics closed in the selected range/);
    assert.match(closed, /Middle lead time of epics closed in the selected range/);
    assert.match(closed, /Closed within the selected Lead Times quarter range \(Done, Killed or Incomplete\), with lead time shown\./);
    const lastN = renderLeadTimes({ cohortMode: 'last_n', cohortStatusControls: closedChips });
    assert.match(lastN, /Most recently closed epics/);
    assert.match(lastN, /Middle lead time of the most recently closed epics/);
    assert.match(lastN, /The most recently closed epics that pass the current filters, with lead time shown\./);
});

test('Lead Times closed modes state their scope and any Last N shortfall outside the control bar', () => {
    const scopes = { components: 'Scope: Components', teams: 'Scope: Teams \\(no Components configured\\)', none: 'Scope: none configured \\(no Components or Teams\\)' };
    for (const [scope, text] of Object.entries(scopes)) {
        const html = renderLeadTimes({ cohortMode: 'closed', cohortScope: scope, cohortStatusControls: closedChips });
        assert.match(html, new RegExp(text));
        assert.ok(html.indexOf('Scope:') > html.indexOf('Excluded Capacity'), 'the note follows the control bar');
        assert.ok(html.indexOf('Scope:') < html.indexOf('cohort-status-actions'), 'the note sits above the status chips');
    }
    assert.equal(/Scope:/.test(renderLeadTimes()), false);
    const shortfall = renderLeadTimes({ cohortMode: 'last_n', cohortScope: 'components', cohortStatusControls: closedChips, cohortLastNShortfall: { shown: 20, requested: 30, ceiling: 120 } });
    assert.match(shortfall, /Showing 20 of 30: filters leave fewer than 30 Epics in the most recent 120 closed\./);
    assert.equal(/Showing \d+ of/.test(renderLeadTimes({ cohortMode: 'last_n', cohortStatusControls: closedChips })), false);
});

test('Lead Times shows loading while another mode data is awaited and never the empty message then', () => {
    const awaiting = renderLeadTimes({ cohortMode: 'closed', cohortAwaitingMode: true, cohortScope: null, cohortStatusControls: closedChips, cohortGridModel: { rows: [] } });
    assert.match(awaiting, /Loading lead time cohorts/);
    assert.equal(/cohort-empty|No closed epics/.test(awaiting), false);
    const loaded = renderLeadTimes({ cohortMode: 'closed', cohortScope: 'components', cohortFetchedCount: 0, cohortStatusControls: closedChips, cohortGridModel: { rows: [] } });
    assert.match(loaded, /No closed epics in this scope\./);
    const filtered = renderLeadTimes({ cohortMode: 'closed', cohortScope: 'components', cohortFetchedCount: 5, cohortStatusControls: closedChips, cohortGridModel: { rows: [] } });
    assert.match(filtered, /No cohort records for current filters\./);
    assert.match(renderLeadTimes({ cohortGridModel: { rows: [] } }), /No cohort records for current filters\./);
});

test('the Lead Times Mode and selection handlers clear the selected heatmap row', () => {
    const source = fs.readFileSync(panelPath, 'utf8');
    const modeSelect = source.slice(source.indexOf('aria-label="Lead Times mode"'), source.indexOf('</select>', source.indexOf('aria-label="Lead Times mode"')));
    assert.match(modeSelect, /setCohortMode\(/);
    assert.match(modeSelect, /setCohortSelectedRow\(null\)/);
    const lastNSelect = source.slice(source.indexOf('aria-label={`Number of '), source.indexOf('</select>', source.indexOf('aria-label={`Number of ')));
    assert.match(lastNSelect, /setCohortLastN\(/);
    assert.match(lastNSelect, /setCohortSelectedRow\(null\)/);
});

// Lead Times lineage wording (plan EXEC-stats-lineage-migration, Task 4, D-L7). Synthetic keys only.
test('Lead Times rows name their Legacy sources with the Legacy parent word in DELIVERY scope', () => {
    const scope = { ...NEW_MODEL_SCOPE, legacyParent: 'Feature' };
    const one = { ...barItem, key: 'DLV-20', lineageSourceKeys: ['LEG-10'] };
    const two = { ...barItem, key: 'DLV-40', lineageSourceKeys: ['LEG-30', 'LEG-31'] };
    const html = renderLeadTimes({ cohortGridModel: gridModel, cohortOpenBars: [one], cohortCompletedBars: [two] }, scope).replace(/<!-- -->/g, '');
    assert.match(html, /<div class="cohort-open-meta">X · T · A · from LEG-10<\/div>/);
    assert.match(html, /<div class="cohort-open-meta">X · T · A · from 2 Legacy Features<\/div>/);
    const legacy = renderLeadTimes({ cohortGridModel: gridModel, cohortCompletedBars: [two] }, LEGACY_SCOPE);
    assert.match(legacy, /from 2 Legacy Epics/);
    const plain = renderLeadTimes({ cohortGridModel: gridModel, cohortCompletedBars: [barItem] }, scope).replace(/<!-- -->/g, '');
    assert.match(plain, /<div class="cohort-open-meta">X · T · A<\/div>/);
});

test('Lead Times shows one lineage note: displayed lineage rows in the heads\' word, other counts from meta.lineage', () => {
    const counts = { computed: true, leafComputed: false, valid: 2, ambiguous: 1, incomplete: 3, overlapSkipped: 0, counterpartPages: 1 };
    const summary = { total: 3, done: 2, killed: 0, incomplete: 0, open: 1, inProgress: 0, postponed: 0, awaitingValidation: 0, lineages: 2, heldBack: 1 };
    const legacyScope = { ...LEGACY_SCOPE, legacyParent: 'Epic', deliveryRoles: { parent: 'Initiative', parents: 'Initiatives', child: 'Epic', children: 'Epics' } };
    const html = renderLeadTimes({ cohortData: { meta: { lineage: counts } }, cohortSummary: summary }, legacyScope);
    assert.match(html, /<div class="stats-note" data-stats-lineage-note="true">2 Initiatives include their earlier Legacy history\. 1 Legacy Epic is related to more than one DELIVERY Initiative and is counted as open until one is kept\. Couldn\u2019t read the Legacy history of 3 Epics\.<\/div>/);
    assert.equal((html.match(/data-stats-lineage-note/g) || []).length, 1);
    const filtered = renderLeadTimes({ cohortData: { meta: { lineage: { ...counts, ambiguous: 0, incomplete: 0 } } }, cohortSummary: { ...summary, lineages: 0, heldBack: 0 } }, legacyScope);
    assert.equal(/Legacy history/.test(filtered), false, 'lineages filtered out of view are not counted');
    for (const lineage of [null, undefined, { ...counts, valid: 0, ambiguous: 0, incomplete: 0 }]) {
        assert.equal(/data-stats-lineage-note|Legacy history/.test(renderLeadTimes({ cohortData: { meta: { lineage } }, cohortSummary: { ...summary, lineages: 0, heldBack: 0 } }, NEW_MODEL_SCOPE)), false);
    }
    assert.equal(/Legacy history/.test(renderLeadTimes({ cohortData: { meta: { lineage: counts } }, cohortSummary: summary, cohortAwaitingMode: true }, NEW_MODEL_SCOPE)), false, 'no note while another mode is awaited');
});

test('Created Lead Times links collapsed lineage rows to Jira by their displayed head keys', () => {
    const lineageBar = { ...barItem, key: 'DLV-20', lineageSourceKeys: ['LEG-10'] };
    const html = renderLeadTimes({ cohortGridModel: gridModel, cohortOpenBars: [lineageBar, { ...barItem, key: 'X-2' }], cohortCompletedBars: [{ ...barItem, key: 'DLV-40', lineageSourceKeys: ['LEG-30'] }] }, NEW_MODEL_SCOPE);
    const jiraHrefs = markup => [...markup.matchAll(/class="cohort-open-jira-button" href="([^"]+)"/g)].map(match => decodeURIComponent(match[1].replace(/&amp;/g, '&')));
    const hrefs = jiraHrefs(html);
    assert.equal(hrefs.length, 2);
    assert.match(hrefs[0], /key in \("DLV-20", ?"X-2"\)|key in \(DLV-20, ?X-2\)/);
    assert.match(hrefs[1], /key in \("DLV-40"\)|key in \(DLV-40\)/);
    assert.equal(hrefs.some(href => /created >=/.test(href)), false);
    const plain = renderLeadTimes({ cohortGridModel: gridModel, cohortOpenBars: [barItem], cohortCompletedBars: [barItem] }, NEW_MODEL_SCOPE);
    const plainHrefs = jiraHrefs(plain);
    assert.equal(plainHrefs.length, 2);
    plainHrefs.forEach(href => assert.match(href, /created >= "2026-01-01"/, 'without lineage rows the created-date JQL is unchanged'));
});

// Plan EXEC-statistics-source-fixes-and-era-compatibility, Task 3: unavailable Sprints are gaps in every chart.
function loadComponent(file) {
    const code = esbuild.buildSync({ entryPoints: [path.join(__dirname, '../frontend/src/stats', file)], bundle: true, write: false,
        format: 'cjs', platform: 'node', external: ['react', 'react-dom'] }).outputFiles[0].text;
    const module = { exports: {} };
    new Function('module', 'exports', 'require', code)(module, module.exports, require);
    return module.exports.default;
}
test('line chart: the path breaks at an unavailable Sprint, no circle there, and the axis ignores it', () => {
    const Chart = loadComponent('ExcludedCapacityLineChart.jsx');
    const sprints = ['A', 'B', 'C', 'D'].map(name => ({ sprintId: name, sprintName: name }));
    const point = (name, percent) => (percent === null ? { sprintId: name, sprintName: name, totalPoints: null, excludedPoints: null, percent: null, unavailable: true }
        : { sprintId: name, sprintName: name, totalPoints: 10, excludedPoints: percent * 10, percent });
    const html = renderToString(React.createElement(Chart, { series: [{ seriesId: 't', label: 'T', points: [point('A', 0.2), point('B', null), point('C', 0.4), point('D', 0)] }],
        sprints, metric: 'percent', mode: 'teams', formatPercent: value => `${Math.round(value * 100)}%`, formatExcludedPoints: String }));
    const d = html.match(/<path d="([^"]+)"/)[1];
    assert.equal((d.match(/M/g) || []).length, 2, 'two segments around the gap');
    assert.equal((d.match(/L/g) || []).length, 1, 'C to D only');
    assert.equal((html.match(/class="excluded-capacity-line-point"/g) || []).length, 3, 'no circle at the gap; the loaded zero keeps its circle');
    assert.ok(html.includes('>44%<'), 'axis max is 1.1 x the largest loaded value, never a null');
});
test('Project Track Sprint chart labels an unavailable Sprint and draws no bar for it', () => {
    const Chart = loadComponent('ProjectTrackSprintChart.jsx');
    const html = renderToString(React.createElement(Chart, { series: { sprints: ['1', '2', '3'], unavailable: ['2'], tracks: ['Committed'],
        cells: { 1: { Committed: 3 }, 3: { Committed: 5 } }, sprintLabels: { 1: '2026Q2', 2: '2026Q3', 3: '2026Q4' } }, resolveColor: () => '#000' }));
    assert.equal((html.match(/class="project-track-sprint-segment"/g) || []).length, 2);
    const gap = html.slice(html.indexOf('data-sprint-unavailable="true"'));
    assert.ok(gap.startsWith('data-sprint-unavailable="true"'));
    assert.ok(gap.slice(0, gap.indexOf('</g>')).includes('Unavailable'));
    assert.equal(gap.slice(0, gap.indexOf('</g>')).includes('project-track-sprint-segment'), false);
});
test('Mono vs Cross footprint draws an unavailable Sprint with no fill, title or numbers', () => {
    const props = panelProps('monoCrossShare');
    Object.assign(props.stats, {
        excludedCapacityModeOverall: { totalPoints: 10, monoPoints: 10, crossPoints: 0, sharedPoints: 10, crossPercent: 0 },
        excludedCapacityModeSprintRows: [
            { sprintId: '1', sprintName: '2026Q2', monoPoints: 10, crossPoints: 0, sharedPoints: 10, crossPercent: 0 },
            { sprintId: '2', sprintName: '2026Q3', monoPoints: null, crossPoints: null, sharedPoints: null, crossPercent: null, unavailable: true },
        ],
        excludedCapacityModeTeamLineSeries: { series: [], sprints: [] },
    });
    const html = renderToString(React.createElement(loadPanel(), props));
    const row = html.slice(html.indexOf('data-sprint-unavailable="true"'), html.indexOf('data-sprint-unavailable="true"') + 400);
    assert.ok(row.includes('2026Q3') && row.includes('Unavailable'));
    assert.equal(row.slice(0, row.indexOf('Unavailable')).includes('epic-mode-fill'), false);
    assert.equal(/0\.0 cross|NaN|null/.test(row.slice(0, row.indexOf('Unavailable') + 30)), false);
});

// Plan EXEC-statistics-source-fixes-and-era-compatibility, Task 4: one unavailable note with recovery sentences per audience.
const RANGE = [{ id: '11', name: '2026Q2' }, { id: '12', name: '2026Q3' }, { id: '13', name: '2026Q4' }];
function rangeProps(view, { loaded = ['11', '13'], reasons = { 12: 'sprint_catalog_mismatch' }, canEditSettings = false, adminContacts = [], loading = false } = {}) {
    const props = panelProps(view);
    Object.assign(props.stats, {
        excludedCapacitySprintOptions: RANGE, excludedCapacitySprintRange: RANGE, excludedCapacityLoading: loading,
        excludedCapacityData: { issues: [], meta: { loadedSprintIds: loaded, unavailableSprintIds: Object.keys(reasons), unavailableReasons: reasons,
            loadedSprintCount: loaded.length, totalSprintCount: RANGE.length, warnings: [] } },
        excludedCapacityModeOverall: { totalPoints: 10, monoPoints: 10, crossPoints: 0, sharedPoints: 10, crossPercent: 0, parentlessCount: 0 },
        effortSplitTotals: { ...props.stats.effortSplitTotals, totalPoints: 10 },
    });
    props.workScope = { quarter: '2026Q4', label: '2026Q4 · Legacy', roles: { parent: 'Epic', parents: 'Epics', child: 'Story', children: 'Stories' } };
    props.workSetupNotice = { canEditSettings, adminContacts, scope: null, onOpenSettings() {} };
    return props;
}
// Every view is rendered and only one carries "open"; assertions read the open view alone.
const render = (props) => {
    const html = renderToString(React.createElement(loadPanel(), props));
    const start = html.indexOf('class="stats-view open"');
    const next = html.indexOf('class="stats-view ', start + 1);
    return html.slice(start, next === -1 ? undefined : next);
};
const textOf = html => html.replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
for (const view of ['excludedCapacity', 'monoCrossShare', 'projectTrack']) {
    test(`${view} renders the shared unavailable note with one sentence per failed Sprint and the code only in the title`, () => {
        const html = render(rangeProps(view));
        assert.equal((html.match(/data-stats-unavailable-note="true"/g) || []).length, 1);
        assert.ok(textOf(html).includes('Unavailable periods (not zero): 2026Q3'));
        const sentences = html.match(/<div class="stats-note"[^>]*data-stats-unavailable-sprint="12"[^>]*>/g) || [];
        assert.equal(sentences.length, 1);
        assert.ok(sentences[0].includes('title="sprint_catalog_mismatch"'));
        assert.equal(textOf(html).includes('sprint_catalog_mismatch'), false, 'the raw code is never visible text');
        assert.equal(/excluded-capacity-unavailable|project-track-unavailable/.test(html), false, 'one shared note replaces the per-view hooks');
        assert.ok(textOf(html).includes('Quarter 2026Q4 · Legacy · Stories grouped by Epic'));
    });
}
test('a loaded range shows no unavailable note; pending Sprints get no failure sentence', () => {
    assert.equal(render(rangeProps('excludedCapacity', { loaded: ['11', '12', '13'], reasons: {} })).includes('data-stats-unavailable-note'), false);
    const html = render(rangeProps('excludedCapacity', { loaded: ['11'], reasons: {}, loading: true }));
    assert.equal(html.includes('data-stats-unavailable-sprint'), false);
    assert.equal(html.includes('data-stats-unavailable-note'), false, 'still-pending Sprints are progress, not failures');
});
test('failure sentences depend on the reader and always start with the header Refresh', () => {
    const admin = textOf(render(rangeProps('excludedCapacity', { canEditSettings: true })));
    assert.ok(admin.includes('2026Q3: Use "Refresh tasks and sprints from Jira" in the header.'));
    assert.ok(admin.includes('Settings → Admin → Project config → its configuration → Scope → "Refresh Sprint values"'));
    const named = textOf(render(rangeProps('excludedCapacity', { adminContacts: ['Ada Admin', 'Bo Boss'] })));
    assert.ok(named.includes('ask an administrator (Ada Admin, Bo Boss) to refresh Sprint values'));
    assert.equal(named.includes('→ Scope →'), false, 'non-administrators are not sent to a control they cannot use');
    assert.ok(textOf(render(rangeProps('excludedCapacity'))).includes('ask your administrator to refresh Sprint values'));
});
test('every failure code has its own next action and upstream text is never shown', () => {
    const sentenceFor = (reason, canEditSettings = false) => textOf(render(rangeProps('excludedCapacity', { reasons: { 12: reason }, canEditSettings })));
    assert.ok(sentenceFor('sprint_catalog_pending').includes('still being prepared'));
    assert.ok(sentenceFor('configuration_incomplete', true).includes('Finish its setup in Settings → Admin → Project config'));
    assert.ok(sentenceFor('configuration_incomplete').includes('ask your administrator to finish its setup'));
    assert.ok(sentenceFor('invalid_quarter').includes('Choose a range of quarter Sprints'));
    assert.ok(sentenceFor('timeout').includes('Narrow the range'));
    for (const reason of ['config_storage_unavailable', 'jira_unavailable', 'unknown']) assert.ok(sentenceFor(reason).includes('contact support'), reason);
    assert.equal(sentenceFor('<b>upstream</b>').includes('upstream'), false, 'an unmapped code reads as unknown');
});
test('Mono vs Cross Range card counts loaded Sprints; a parentless count gets its own sentence', () => {
    const props = rangeProps('monoCrossShare');
    props.stats.excludedCapacityModeOverall.parentlessCount = 4;
    const text = textOf(render(props));
    assert.ok(text.includes('2 of 3 loaded'));
    assert.ok(text.includes('4 items have no parent in Jira and are not counted. Set their parent in Jira.'));
    assert.equal(textOf(render(rangeProps('monoCrossShare'))).includes('no parent in Jira'), false);
});
test('when every Sprint failed the totals are hidden, never shown as zero, and the reasons stay', () => {
    for (const view of ['excludedCapacity', 'monoCrossShare']) {
        const props = rangeProps(view, { loaded: [], reasons: { 11: 'timeout', 12: 'timeout', 13: 'jira_unavailable' } });
        Object.assign(props.stats, { excludedCapacityModeOverall: { totalPoints: 0, monoPoints: 0, crossPoints: 0, sharedPoints: 0, crossPercent: 0, parentlessCount: 0 },
            effortSplitTotals: { ...props.stats.effortSplitTotals, totalPoints: 0 } });
        const html = render(props);
        assert.equal(html.includes('class="stat-value"') && /Excluded SP|Cross Share/.test(textOf(html)), false, `${view}: totals hidden`);
        assert.equal(html.includes('cohort-empty'), false, `${view}: no "nothing found" claim`);
        assert.equal((html.match(/data-stats-unavailable-sprint=/g) || []).length, 3);
    }
});

// Plan EXEC-statistics-source-fixes-and-era-compatibility, Task 10: the key-applicability statement in both capacity range views.
test('Excluded Capacity and Project Track state when a Department key list does not apply or could not be checked', () => {
    const notes = [
        { id: 'delivery:excluded', state: 'does_not_apply', text: 'No Excluded capacity key is an Initiative in DELIVERY, so nothing is excluded in its Sprints. To exclude its work, add Initiative keys in Settings → Departments → Excluded capacity.' },
        { id: 'delivery:adHoc', state: 'unchecked', text: 'The Ad Hoc capacity keys could not be checked against DELIVERY. Use "Refresh tasks and sprints from Jira" in the header to check again.' },
    ];
    for (const view of ['excludedCapacity', 'projectTrack']) {
        const props = rangeProps(view, { loaded: ['11', '12', '13'], reasons: {} });
        props.stats.capacityKeyNotes = notes;
        const html = render(props);
        assert.equal((html.match(/data-stats-key-applicability=/g) || []).length, 2, view);
        assert.ok(html.includes('data-stats-key-applicability="does_not_apply"'));
        assert.ok(textOf(html).includes(notes[0].text) && textOf(html).includes(notes[1].text));
        assert.equal((html.match(/<div class="stats-note" data-stats-key-applicability/g) || []).length, 2, 'existing stats-note class, no new one');
    }
    const mono = rangeProps('monoCrossShare', { loaded: ['11', '12', '13'], reasons: {} });
    mono.stats.capacityKeyNotes = notes;
    assert.equal(render(mono).includes('data-stats-key-applicability'), false, 'Mono vs Cross does not use the Department lists');
});

// Plan Task 8: the range Effort Split shows No Allocation whenever its rows include DELIVERY work, whatever quarter is viewed.
test('range Effort Split follows its rows: No Allocation copy, legend and share card in a Legacy-viewed range with DELIVERY rows', () => {
    const withDelivery = rangeProps('excludedCapacity', { loaded: ['11', '12', '13'], reasons: {} });
    Object.assign(withDelivery.stats, {
        effortSplitTotals: { ...withDelivery.stats.effortSplitTotals, totalPoints: 10, nonePoints: 2, nonePercent: 0.2, noAllocation: true },
        effortSplitRows: [{ teamId: 'a', teamName: 'A', totalPoints: 10, excludedCapacityPoints: 2, adHocPoints: 1, techPoints: 3, productPoints: 2, nonePoints: 2,
            segments: {} }],
    });
    const text = textOf(render(withDelivery));
    assert.ok(text.includes('Excluded Capacity, Ad Hoc, Product, Tech, and No Allocation'), 'subtitle names No Allocation');
    assert.ok(text.includes('No Allocation Share'), 'a share card so the cards sum to 100%');
    Object.assign(withDelivery.stats.effortSplitTotals, { nonePoints: 0, nonePercent: 0 });
    assert.equal(textOf(render(withDelivery)).includes('No Allocation Share'), false);
    const legacyOnly = rangeProps('excludedCapacity', { loaded: ['11', '12', '13'], reasons: {} });
    const legacyText = textOf(render(legacyOnly));
    assert.equal(legacyText.includes('No Allocation'), false, 'a Legacy-only range keeps its four buckets');
});

// Plan Task 10: range-aware labels, one boundary note and one non-interactive divider.
const CROSS_RANGE = [{ id: '7', name: '2026Q4' }, { id: '91', name: '2027Q1' }, { id: '92', name: '2027Q2' }];
const crossEra = {
    label: '2026Q4 · Legacy → 2027Q2 · DELIVERY', crossing: true, viewed: false, boundarySprintId: '91',
    note: '2026Q4 and earlier: Legacy, Stories · 2027Q1 and later: DELIVERY, Epics. Points are summed as recorded.',
    words: { parent: 'Epic / Initiative', parents: 'Epics / Initiatives', child: 'Story / Epic', children: 'Stories / Epics' },
};
function eraProps(view, era) {
    const props = rangeProps(view, { loaded: ['7', '91', '92'], reasons: {} });
    Object.assign(props.stats, { excludedCapacitySprintOptions: CROSS_RANGE, excludedCapacitySprintRange: CROSS_RANGE, statsRangeEra: era,
        excludedCapacityData: { issues: [], meta: { loadedSprintIds: ['7', '91', '92'], unavailableSprintIds: [], unavailableReasons: {}, loadedSprintCount: 3, totalSprintCount: 3, warnings: [] } } });
    return props;
}
test('mixed capacity views omit repeated range and key notes while Mono vs Cross keeps its explanation', () => {
    for (const view of ['excludedCapacity', 'projectTrack']) {
        const props = eraProps(view, crossEra);
        props.stats.capacityKeyNotes = [{ id: 'delivery:adHoc', state: 'does_not_apply', text: 'No Ad Hoc capacity key' }];
        assert.doesNotMatch(render(props), /data-stats-(work-scope|era-boundary|key-applicability)/);
    }
    const html = render(eraProps('monoCrossShare', crossEra));
    assert.equal((html.match(/data-stats-era-boundary="true"/g) || []).length, 1);
    assert.ok(textOf(html).includes('Range 2026Q4 · Legacy → 2027Q2 · DELIVERY · Stories / Epics grouped by Epic / Initiative'));
    assert.ok(textOf(html).includes(crossEra.note));
});
test('controls naming the parent use both words for a crossing range and the owner\'s for an opposite-era range', () => {
    assert.ok(textOf(render(eraProps('excludedCapacity', crossEra))).includes('Excluded Epics / Initiatives'));
    const deliveryOnly = { label: null, note: null, crossing: false, viewed: false, boundarySprintId: null, ownerLabel: 'DELIVERY', firstName: '2027Q1', lastName: '2027Q2',
        words: { parent: 'Initiative', parents: 'Initiatives', child: 'Epic', children: 'Epics' } };
    const text = textOf(render(eraProps('excludedCapacity', deliveryOnly)));
    assert.ok(text.includes('Excluded Initiatives'));
    assert.ok(text.includes('Range 2027Q1 – 2027Q2 · DELIVERY · Epics grouped by Initiative'));
    assert.equal(render(eraProps('excludedCapacity', deliveryOnly)).includes('data-stats-era-boundary'), false, 'a single-era range has no boundary note');
    const viewedOnly = { ...deliveryOnly, viewed: true, words: { parent: 'Epic', parents: 'Epics', child: 'Story', children: 'Stories' } };
    assert.ok(textOf(render(eraProps('excludedCapacity', viewedOnly))).includes('Quarter 2026Q4 · Legacy · Stories grouped by Epic'), 'a viewed-era range keeps the quarter line');
});
test('line and Project Track charts draw one non-interactive divider between the last Legacy and first DELIVERY Sprint', () => {
    const Line = loadComponent('ExcludedCapacityLineChart.jsx');
    const sprints = ['7', '91', '92'].map(id => ({ sprintId: id, sprintName: id }));
    const points = sprints.map(s => ({ ...s, totalPoints: 10, excludedPoints: 2, percent: 0.2 }));
    const line = renderToString(React.createElement(Line, { series: [{ seriesId: 't', label: 'T', points }], sprints, metric: 'percent', mode: 'teams',
        formatPercent: String, formatExcludedPoints: String, boundarySprintId: '91' }));
    assert.equal((line.match(/data-stats-era-divider="true"/g) || []).length, 1);
    assert.match(line, /class="stats-era-divider"[^>]*pointer-events="none"|pointer-events="none"[^>]*class="stats-era-divider"/);
    const x = Number(line.match(/data-stats-era-divider="true"[^>]*x1="([\d.]+)"|x1="([\d.]+)"[^>]*data-stats-era-divider="true"/).slice(1).find(Boolean));
    assert.ok(x > 56 && x < 760 / 2, 'between the first two of three points');
    const none = renderToString(React.createElement(Line, { series: [{ seriesId: 't', label: 'T', points }], sprints, metric: 'percent', mode: 'teams', formatPercent: String, formatExcludedPoints: String }));
    assert.equal(none.includes('stats-era-divider'), false);
    const Track = loadComponent('ProjectTrackSprintChart.jsx');
    const track = renderToString(React.createElement(Track, { series: { sprints: ['7', '91', '92'], tracks: ['Committed'], cells: { 7: { Committed: 1 }, 91: { Committed: 2 }, 92: { Committed: 3 } },
        sprintLabels: { 7: '2026Q4', 91: '2027Q1', 92: '2027Q2' } }, resolveColor: () => '#000', boundarySprintId: '91' }));
    assert.equal((track.match(/data-stats-era-divider="true"/g) || []).length, 1);
    assert.equal(renderToString(React.createElement(Track, { series: { sprints: ['91'], tracks: [], cells: {}, sprintLabels: {} }, resolveColor: () => '#000', boundarySprintId: '91' }))
        .includes('stats-era-divider'), false, 'no divider before the first Sprint');
});
