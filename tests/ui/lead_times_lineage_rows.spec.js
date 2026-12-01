// Lead Times rows of a collapsed Legacy <-> DELIVERY lineage (plan EXEC-stats-lineage-migration, Task 4, D-L7): the
// `· from <Legacy key>` text and the lineage note line stay inside their boxes. The real StatsPanel renders with the
// built stylesheet and bars computed by the real client pipeline from a synthetic payload (LEG-*/DLV-* keys only).
const path = require('node:path');
const fs = require('node:fs');
const esbuild = require('esbuild');
const { test, expect } = require('@playwright/test');

const repoRoot = path.join(__dirname, '..', '..');
const SHOT_DIR = process.env.LEAD_TIMES_LINEAGE_SHOT_DIR || '';
let bundle;
let css;

const ENTRY = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { StatsPanel } from './frontend/src/stats/StatsPanel.jsx';
import { collapseCohortLineages } from './frontend/src/stats/statsLineage.js';
import { aggregateCohortSummary, buildCohortGridModel, buildCompletedEpicsBars, buildOpenEpicsBars, filterCohortIssues } from './frontend/src/cohort/cohortUtils.js';

const team = name => ({ id: name, name });
const member = (key, created, terminal, status) => ({ key, projectKey: key.split('-')[0], createdDate: created, terminalDate: terminal, status, inFetchedSet: true });
const pairOpen = { id: 'DLV-20,LEG-10', headKey: 'DLV-20', headStatus: 'In Progress', memberKeys: ['DLV-20', 'LEG-10'], sourceKeys: ['LEG-10'],
    startDate: '2026-01-05', startQuarter: '2026Q1', startMonth: '2026-01', endDate: null, status: 'open', leadTimeDays: 200, terminalDateSource: null,
    members: [member('DLV-20', '2026-03-02', null, 'open'), member('LEG-10', '2026-01-05', '2026-03-01', 'Killed')],
    head: { summary: 'Synthetic platform migration continued from the Legacy work with a deliberately long summary', team: team('Synthetic Team Alpha'), assignee: team('Synthetic Person One'), jiraStatus: 'In Progress' } };
const pairDone = { id: 'DLV-40,LEG-30,LEG-31', headKey: 'DLV-40', headStatus: 'Done', memberKeys: ['DLV-40', 'LEG-30', 'LEG-31'], sourceKeys: ['LEG-30', 'LEG-31'],
    startDate: '2026-01-12', startQuarter: '2026Q1', startMonth: '2026-01', endDate: '2026-03-20', status: 'Done', leadTimeDays: 67, terminalDateSource: 'resolutiondate',
    members: [member('DLV-40', '2026-02-10', '2026-03-20', 'Done'), member('LEG-30', '2026-01-12', '2026-02-01', 'Done'), member('LEG-31', '2026-01-20', '2026-02-05', 'Done')],
    head: { summary: 'Synthetic consolidated reporting work', team: team('Synthetic Team Beta'), assignee: team('Synthetic Person Two'), jiraStatus: 'Done' } };
const row = (key, created, terminal, status, extra = {}) => ({ key, summary: 'Synthetic ' + key, projectKey: key.split('-')[0], team: team('Synthetic Team Gamma'),
    assignee: team('Synthetic Person Three'), createdDate: created, terminalDate: terminal, status, jiraStatus: status === 'open' ? 'In Progress' : status, leadTimeDays: 20, ...extra });
const issues = [
    row('LEG-10', '2026-01-05', '2026-03-01', 'Killed', { lineage: pairOpen }), row('DLV-20', '2026-03-02', null, 'open', { ...pairOpen.head, lineage: pairOpen }),
    row('DLV-40', '2026-02-10', '2026-03-20', 'Done', { ...pairDone.head, lineage: pairDone }),
    row('LEG-55', '2026-02-01', null, 'open'), row('DLV-56', '2026-02-03', '2026-03-03', 'Done'),
    row('LEG-57', '2026-01-25', '2026-03-10', 'Done', { lineage: { state: 'ambiguous', headKeys: ['DLV-58', 'DLV-59'] } }),
];
const range = { startDate: '2026-01-01', endDate: '2026-03-31' };
const meta = { warnings: [], lineage: { computed: true, leafComputed: false, valid: 2, ambiguous: 1, incomplete: 1, overlapSkipped: 0, counterpartPages: 1 } };
const shown = filterCohortIssues(collapseCohortLineages(issues, { mode: 'created', range, today: new Date('2026-07-24T00:00:00') }), { statusToggles: { done: true, open: true } });
const empty = { done: 0, incomplete: 0, killed: 0 };
const stats = {
    statsView: 'cohort', canRenderStatsPanel: true, statsGraphMode: 'weighted', setStatsView() {}, setStatsGraphMode() {},
    statsTotals: { straight: empty, weighted: empty }, statsTeamRows: [], statsBarColumns: 1, priorityRadar: { series: [], maxValue: 1 }, priorityRows: [],
    burnoutData: null, burnoutAssigneeFilter: 'all', setBurnoutAssigneeFilter() {}, burnoutAssigneeOptions: [], burndownMetric: 'storyPoints',
    setBurndownMetric() {}, burndownMetricIsStoryPoints: true, burnoutTotals: { start: 0, added: 0, closed: 0, remaining: 0, closureBuckets: empty },
    burnoutLoading: false, burnoutError: '', burnoutChartModel: null, burnoutTaskFilter: null, formatBurndownValue: String, buildBurnoutTaskFilter() {},
    excludedCapacitySprintOptions: [], excludedCapacityStartSprintId: '', excludedCapacityEndSprintId: '', setExcludedCapacityStartSprintId() {},
    setExcludedCapacityEndSprintId() {}, excludedCapacityEpicDropdownRef: { current: null }, excludedCapacityEpicDropdownOpen: false,
    setExcludedCapacityEpicDropdownOpen() {}, excludedCapacityFilterLabel: 'All configured', excludedCapacityEpicCatalog: [], excludedCapacityEffectiveFilters: [],
    excludedCapacityChartMode: 'teams', excludedCapacityMetric: 'percent', excludedCapacityEpicOptions: [], excludedCapacityRows: [], excludedCapacityLoading: false,
    excludedCapacityError: '', excludedCapacityWarnings: [], excludedCapacityModeOverall: { totalPoints: 0, monoPoints: 0, crossPoints: 0, crossPercent: 0 },
    excludedCapacityModeSprintRows: [], excludedCapacityModeTeamLineSeries: { rows: [], teams: [] }, excludedCapacityLineSeries: { rows: [], teams: [] },
    excludedCapacitySprintRange: [], effortSplitTotals: { totalPoints: 0, excludedCapacityPoints: 0, excludedCapacityPercent: 0, adHocPercent: 0, productTotalPercent: 0, techPercent: 0 },
    effortSplitRows: [], effortSplitSprintLabel: '', effortSplitVisibleBuckets: {}, formatExcludedPoints: String, projectTrackCapacitySide: 'product',
    projectTrackMode: 'epic', projectTrackTotals: { byTrack: {} }, projectTrackSeries: { tracks: [], sprints: [] }, projectTrackBreakdown: [], projectTrackRangeLabel: '',
    projectTrackPhaseLoading: false, projectTrackPhaseError: '', projectTrackPhaseSummary: { avgDaysToFirstTrack: 0 }, projectTrackPhaseEpics: [],
    cohortQuarterOptions: ['2026Q1'], cohortStartQuarter: '2026Q1', cohortEndQuarter: '2026Q1', cohortGroupBy: 'quarter', cohortProjectFilter: 'all',
    cohortProjectOptions: [{ value: 'all', label: 'All projects' }], cohortMode: 'created', setCohortMode() {}, cohortClosedStartQuarter: '2026Q1',
    setCohortClosedStartQuarter() {}, cohortClosedEndQuarter: '2026Q1', setCohortClosedEndQuarter() {}, cohortLastN: 30, setCohortLastN() {}, cohortScope: null,
    cohortFetchedCount: issues.length, cohortAwaitingMode: false, cohortLastNShortfall: null, setCohortStartQuarter() {}, setCohortEndQuarter() {},
    setCohortSelectedRow() {}, setCohortGroupBy() {}, setCohortProjectFilter() {}, setCohortExcludeAdHoc() {}, setCohortExcludeCapacity() {}, setCohortStatusToggles() {},
    cohortExcludeAdHoc: false, cohortExcludeCapacity: true, cohortStatusControls: [{ key: 'done', label: 'Done' }, { key: 'open', label: 'In Progress' }],
    cohortStatusToggles: { done: true, open: true }, cohortSummary: aggregateCohortSummary(shown), cohortWorkflowStatusTotal: 0,
    cohortAverageLeadDays: null, cohortMedianLeadDays: null, cohortLoading: false, cohortError: '', cohortWarnings: [], cohortSelectedRowLabel: '',
    cohortGridModel: buildCohortGridModel(shown, { groupBy: 'quarter', maxColumns: 12, rangeStartDate: range.startDate, rangeEndDate: range.endDate }),
    cohortOpenBars: buildOpenEpicsBars(shown, { today: new Date('2026-07-24T00:00:00') }), cohortCompletedBars: buildCompletedEpicsBars(shown),
    burnoutScopedTeamIds: [], cohortData: { range, issues, meta },
};
const workScope = { quarter: '2026Q1', label: '2026Q1 · DELIVERY', model: 'rnd_2027', parentTypeId: null, legacyParent: 'Epic',
    roles: { parent: 'Initiative', parents: 'Initiatives', child: 'Epic', children: 'Epics' } };
createRoot(document.getElementById('root')).render(React.createElement(StatsPanel, {
    stats, workScope, links: { buildStatLink() {}, buildPriorityStatLink() {} }, analytics: { trackStatsAction() {}, trackStatsAnalyticsAction() {} },
    onSelectBurnoutTask() {}, showStats: true, jiraUrl: 'https://synthetic.example', activeGroupMissingComponents: [], priorityAxis: [], resolveStatsTeamColor: () => '#123456',
}));
`;

test.beforeAll(() => {
    bundle = esbuild.buildSync({
        stdin: { contents: ENTRY, resolveDir: repoRoot, loader: 'jsx' },
        bundle: true, write: false, format: 'iife', define: { 'process.env.NODE_ENV': '"test"' },
    }).outputFiles[0].text;
    css = fs.readFileSync(path.join(repoRoot, 'frontend', 'dist', 'dashboard.css'), 'utf8');
});

async function render(page, width) {
    await page.setViewportSize({ width, height: 1400 });
    await page.setContent('<!doctype html><html><head><meta charset="utf-8"></head><body><div class="container"><div id="root"></div></div></body></html>');
    await page.addStyleTag({ content: `${css}\n*, *::before, *::after { animation: none !important; transition: none !important; }` });
    await page.addScriptTag({ content: bundle });
    await expect(page.locator('[data-stats-lineage-note]')).toBeVisible();
}

// Text-bearing geometry: the painted text (a Range over the element's text) must sit inside the element, the element
// must not clip (scrollWidth), and it must stay inside its row and clear of the key/summary/status link.
async function textBox(locator) {
    return locator.evaluate((node) => {
        const range = document.createRange();
        range.selectNodeContents(node);
        const text = range.getBoundingClientRect();
        const box = node.getBoundingClientRect();
        const row = node.closest('.cohort-open-row-head, .cohort-panel, .stats-panel')?.getBoundingClientRect() || box;
        const link = node.parentElement?.querySelector('.cohort-open-link')?.getBoundingClientRect() || null;
        return { text: { left: text.left, right: text.right, top: text.top, bottom: text.bottom }, box: { left: box.left, right: box.right, top: box.top, bottom: box.bottom },
            row: { left: row.left, right: row.right }, link: link && { right: link.right, top: link.top, bottom: link.bottom },
            scrollWidth: node.scrollWidth, clientWidth: node.clientWidth, content: node.textContent };
    });
}

for (const width of [1100, 1280, 1440]) test(`Lead Times lineage rows and note stay inside their boxes at ${width}px`, async ({ page }) => {
    await render(page, width);
    const metas = page.locator('.cohort-open-meta');
    const contents = await metas.allTextContents();
    expect(contents).toContain('DLV · Synthetic Team Alpha · Synthetic Person One · from LEG-10');
    expect(contents).toContain('DLV · Synthetic Team Beta · Synthetic Person Two · from 2 Legacy Epics');
    expect(contents.filter(text => text.includes('from'))).toHaveLength(2);
    expect(contents.some(text => text.includes('LEG-55') || text.startsWith('LEG ·'))).toBe(true);
    // The ambiguous Done Legacy row is held back: listed once with the open work, not with the completed work.
    const openKeys = await page.locator('.cohort-open-chart').first().locator('.cohort-open-key').allTextContents();
    const completedKeys = await page.locator('.cohort-open-chart').nth(1).locator('.cohort-open-key').allTextContents();
    expect(openKeys).toContain('LEG-57');
    expect(completedKeys).not.toContain('LEG-57');
    const keys = await page.locator('.cohort-open-key').allTextContents();
    expect(keys).not.toContain('LEG-10');
    expect(keys.filter(key => key === 'DLV-20')).toHaveLength(1);
    for (let index = 0; index < await metas.count(); index += 1) {
        const m = await textBox(metas.nth(index));
        expect(m.scrollWidth, m.content).toBeLessThanOrEqual(m.clientWidth + 0.5);
        expect(m.text.left, m.content).toBeGreaterThanOrEqual(m.box.left - 0.5);
        expect(m.text.right, m.content).toBeLessThanOrEqual(m.box.right + 0.5);
        expect(m.box.right, m.content).toBeLessThanOrEqual(m.row.right + 0.5);
        expect(m.box.left, m.content).toBeGreaterThanOrEqual(m.row.left - 0.5);
        if (m.link && m.link.bottom > m.box.top && m.link.top < m.box.bottom) expect(m.link.right, m.content).toBeLessThanOrEqual(m.box.left + 0.5);
    }
    const summaries = page.locator('.cohort-open-summary');
    for (let index = 0; index < await summaries.count(); index += 1) {
        const box = await summaries.nth(index).evaluate(node => ({ right: node.getBoundingClientRect().right, linkRight: node.closest('.cohort-open-link').getBoundingClientRect().right }));
        expect(box.right).toBeLessThanOrEqual(box.linkRight + 0.5);
    }
    const note = page.locator('[data-stats-lineage-note]');
    await expect(note).toHaveText('2 Initiatives include their earlier Legacy history. 1 Legacy Epic is related to more than one DELIVERY Initiative and is counted as open until one is kept. Couldn’t read the Legacy history of 1 Initiative.');
    await expect(note).toHaveCount(1);
    const n = await textBox(note);
    expect(n.scrollWidth).toBeLessThanOrEqual(n.clientWidth + 0.5);
    expect(n.text.left).toBeGreaterThanOrEqual(n.box.left - 0.5);
    expect(n.text.right).toBeLessThanOrEqual(n.box.right + 0.5);
    expect(n.box.right).toBeLessThanOrEqual(n.row.right + 0.5);
    if (SHOT_DIR) {
        fs.mkdirSync(SHOT_DIR, { recursive: true });
        await page.locator('.cohort-panel').evaluate(node => node.scrollIntoView());
        await page.screenshot({ path: path.join(SHOT_DIR, `lead-times-lineage-after-${width}.png`), fullPage: true });
    }
});
