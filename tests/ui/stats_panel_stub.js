// Shared StatsPanel mount for the Statistics lineage Chromium specs (plan EXEC-stats-lineage-migration). The real
// StatsPanel renders with inert defaults for every view a spec does not look at; a spec passes only the view data it
// computes from the real client pipeline. Bundled by esbuild from the spec's entry; synthetic data only.
import React from 'react';
import { createRoot } from 'react-dom/client';
import { StatsPanel } from '../../frontend/src/stats/StatsPanel.jsx';
import { collapseCohortLineages } from '../../frontend/src/stats/statsLineage.js';
import {
    aggregateCohortSummary, buildCohortGridModel, buildCompletedEpicsBars, buildOpenEpicsBars, deriveProjectOptions, filterCohortIssues,
} from '../../frontend/src/cohort/cohortUtils.js';

const empty = { done: 0, incomplete: 0, killed: 0 };

export function baseStats(overrides = {}) {
    return {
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
        cohortFetchedCount: 0, cohortAwaitingMode: false, cohortLastNShortfall: null, setCohortStartQuarter() {}, setCohortEndQuarter() {},
        setCohortSelectedRow() {}, setCohortGroupBy() {}, setCohortProjectFilter() {}, setCohortExcludeAdHoc() {}, setCohortExcludeCapacity() {}, setCohortStatusToggles() {},
        cohortExcludeAdHoc: false, cohortExcludeCapacity: true, cohortStatusControls: [{ key: 'done', label: 'Done' }, { key: 'open', label: 'In Progress' }],
        cohortStatusToggles: { done: true, open: true }, cohortSummary: aggregateCohortSummary([]), cohortWorkflowStatusTotal: 0,
        cohortAverageLeadDays: null, cohortMedianLeadDays: null, cohortLoading: false, cohortError: '', cohortWarnings: [], cohortSelectedRowLabel: '',
        cohortGridModel: buildCohortGridModel([], { groupBy: 'quarter', maxColumns: 12 }), cohortOpenBars: [], cohortCompletedBars: [],
        burnoutScopedTeamIds: [], cohortData: null,
        ...overrides,
    };
}

// Lead Times (Created mode) fields from a cohort payload, through the same layers useStatsData runs: project options
// from the raw rows, then the lineage collapse, the filters, the summary, the grid and the bars.
export function cohortStats({ issues, meta, range, today, statusToggles = { done: true, open: true } }) {
    const now = new Date(`${today}T00:00:00`);
    const shown = filterCohortIssues(collapseCohortLineages(issues, { mode: 'created', range, today: now }), { statusToggles });
    return {
        statsView: 'cohort', cohortFetchedCount: issues.length, cohortStatusToggles: statusToggles,
        cohortProjectOptions: deriveProjectOptions(issues), cohortSummary: aggregateCohortSummary(shown),
        cohortGridModel: buildCohortGridModel(shown, { groupBy: 'quarter', maxColumns: 12, rangeStartDate: range.startDate, rangeEndDate: range.endDate }),
        cohortOpenBars: buildOpenEpicsBars(shown, { today: now }), cohortCompletedBars: buildCompletedEpicsBars(shown),
        cohortData: { range, issues, meta },
    };
}

let root = null;
export function mountStatsPanel(stats, workScope) {
    root = root || createRoot(document.getElementById('root'));
    root.render(React.createElement(StatsPanel, {
        stats, workScope, links: { buildStatLink() {}, buildPriorityStatLink() {} }, analytics: { trackStatsAction() {}, trackStatsAnalyticsAction() {} },
        onSelectBurnoutTask() {}, showStats: true, jiraUrl: 'https://synthetic.example', activeGroupMissingComponents: [], priorityAxis: [], resolveStatsTeamColor: () => '#123456',
    }));
}
