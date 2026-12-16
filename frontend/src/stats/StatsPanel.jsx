import React, { useEffect, useRef, useState } from 'react';
import BurnoutChart from './BurnoutChart.jsx';
import CohortGrid from '../cohort/CohortGrid.jsx';
import LeadTimesEpicCharts from '../cohort/LeadTimesEpicCharts.jsx';
import LeadTimesWorkflowStatusCard from '../cohort/LeadTimesWorkflowStatusCard.jsx';
import SegmentedControl from '../ui/SegmentedControl.jsx';
import { LEAD_TIMES_LAST_N_OPTIONS, compareQuarterLabels, resolveLeadTimesLastN, resolveLeadTimesMode } from '../cohort/cohortUtils.js';
import { buildRadarPoints, computeRate, formatPercent, getRateClass, resolveProjectTrackColor } from './statsUtils.js';
import StatsDeliverySummary from './StatsDeliverySummary.jsx';
import StatsPriorityView from './StatsPriorityView.jsx';
import StatsTeamsView from './StatsTeamsView.jsx';
import ExcludedCapacityLineChart from './ExcludedCapacityLineChart.jsx';
import EffortTypeSplitChart from './EffortTypeSplitChart.jsx';
import ProjectTrackTotalsBar from './ProjectTrackTotalsBar.jsx';
import ProjectTrackSprintChart from './ProjectTrackSprintChart.jsx';
import ProjectTrackBreakdownChart from './ProjectTrackBreakdownChart.jsx';
import ProjectTrackPhaseChart from './ProjectTrackPhaseChart.jsx';
import StatsRangeControl from './StatsRangeControl.jsx';
import UnconfiguredWorkspaceNotice from '../settings/UnconfiguredWorkspaceNotice.jsx';
import { describeStatsScope, roleLabels, unavailablePeriodSpans } from './statsScope.js';
import StatsUnavailableNote from './StatsUnavailableNote.jsx';
import { lineageNoteText } from './statsLineage.js';
import { entityArticle, isCombinedWorkModel, lowerEntityWord, resolveEntityNames } from '../eng/engWorkModel.js';
import { useActiveWorkContext } from '../workStructure/useActiveWorkContext.js';
import { analyticsToken } from '../analytics/dashboardAnalytics.js';

const COHORT_SCOPE_NOTES = {
    components: 'Scope: Components',
    teams: 'Scope: Teams (no Components configured)',
    none: 'Scope: none configured (no Components or Teams)'
};

function cohortModeMeta(stats) {
    return stats.cohortData?.meta || null;
}

export function StatsPanel({ stats, links, analytics, onSelectBurnoutTask,
    showStats, jiraUrl, activeGroupMissingComponents, priorityAxis, resolveStatsTeamColor,
    workScope: workScopeProp, workSetupNotice = null, entityNames = null
}) {
    // The dashboard may pass the model-aware scope; otherwise the viewed quarter alone is still named.
    const activeWorkContext = useActiveWorkContext();
    const workScope = workScopeProp !== undefined ? workScopeProp : describeStatsScope(activeWorkContext, null);
    // Role words for the copy below: the App's EntityNames (configured Jira type names), else the scope's captured names,
    // else Legacy Epic/Story.
    const statWords = entityNames ? roleLabels(entityNames) : (workScope?.roles || roleLabels(null));
    // New-model Jira links name the parent by its configured type id (else its name) and its analytics kind; Legacy keeps Epic.
    const combinedScope = isCombinedWorkModel(workScope?.model);
    const parentLink = combinedScope ? { issueType: statWords.parent, issueTypeId: workScope.parentTypeId } : {};
    const parentKind = combinedScope ? (entityNames || resolveEntityNames(workScope.model)).parentKind : 'epic';
    const {
        canRenderStatsPanel,
        statsView,
        setStatsView,
        statsGraphMode,
        setStatsGraphMode,
        statsTotals,
        statsTeamRows,
        statsBarColumns,
        priorityRadar,
        priorityRows,
        burnoutAssigneeFilter,
        setBurnoutAssigneeFilter,
        burnoutAssigneeOptions,
        burndownMetric,
        setBurndownMetric,
        burndownMetricIsStoryPoints,
        burnoutTotals,
        burnoutLoading,
        burnoutError,
        burnoutChartModel,
        burnoutTaskFilter,
        formatBurndownValue,
        buildBurnoutTaskFilter,
        excludedCapacitySprintOptions,
        excludedCapacityStartSprintId,
        excludedCapacityEndSprintId,
        setExcludedCapacityStartSprintId,
        setExcludedCapacityEndSprintId,
        excludedCapacityEpicDropdownRef,
        excludedCapacityEpicDropdownOpen,
        setExcludedCapacityEpicDropdownOpen,
        excludedCapacityFilterLabel,
        selectAllExcludedCapacityEpics,
        clearExcludedCapacityEpicSelection,
        excludedCapacityEpicCatalog,
        excludedCapacityEffectiveFilters,
        toggleExcludedCapacityEpicKey,
        excludedCapacityChartMode,
        setExcludedCapacityChartMode,
        excludedCapacityMetric,
        setExcludedCapacityMetric,
        formatExcludedPoints,
        effortSplitTotals,
        excludedCapacityLoading,
        excludedCapacityData,
        excludedCapacityError,
        excludedCapacityWarnings,
        effortSplitSprintLabel,
        effortSplitRows,
        effortSplitVisibleBuckets,
        toggleEffortSplitBucket,
        excludedCapacityEpicOptions,
        excludedCapacityRows,
        excludedCapacityLineSeries,
        excludedCapacityIsolatedTeam,
        setExcludedCapacityIsolatedTeam,
        excludedCapacitySprintRange,
        excludedCapacityModeOverall,
        excludedCapacityModeSprintRows,
        excludedCapacityModeTeamLineSeries,
        projectTrackCapacitySide,
        setProjectTrackCapacitySide,
        projectTrackExcludeAdHoc,
        setProjectTrackExcludeAdHoc,
        projectTrackExcludeExcludedCapacity,
        setProjectTrackExcludeExcludedCapacity,
        projectTrackMode,
        setProjectTrackMode,
        projectTrackTotals,
        projectTrackSeries,
        projectTrackRangeLabel,
        projectTrackColumnSplit,
        projectTrackSingleTeam,
        projectTrackBreakdown,
        projectTrackPhaseLoading,
        projectTrackPhaseError,
        projectTrackPhaseData,
        projectTrackPhaseSummary,
        projectTrackPhaseEpics,
        cohortQuarterOptions,
        cohortStartQuarter,
        cohortEndQuarter,
        setCohortStartQuarter,
        setCohortEndQuarter,
        cohortMode,
        setCohortMode,
        cohortClosedStartQuarter,
        setCohortClosedStartQuarter,
        cohortClosedEndQuarter,
        setCohortClosedEndQuarter,
        cohortLastN,
        setCohortLastN,
        setCohortSelectedRow,
        cohortGroupBy,
        setCohortGroupBy,
        cohortProjectFilter,
        setCohortProjectFilter,
        cohortProjectOptions,
        cohortExcludeAdHoc,
        setCohortExcludeAdHoc,
        cohortExcludeCapacity,
        setCohortExcludeCapacity,
        cohortStatusControls,
        cohortStatusToggles,
        setCohortStatusToggles,
        cohortSummary,
        cohortWorkflowStatusTotal,
        cohortAverageLeadDays,
        cohortMedianLeadDays,
        cohortLoading,
        cohortError,
        cohortWarnings,
        cohortSelectedRowLabel,
        cohortGridModel,
        cohortSelectedRow,
        cohortOpenBars,
        cohortCompletedBars,
        cohortScope,
        cohortFetchedCount,
        cohortAwaitingMode,
        cohortLastNShortfall,
        burnoutScopedTeamIds,
        burnoutData,
        cohortSetupBlocked = false,
    } = stats;
    // Names the quarter and configuration a scoped view answers for; absent before promotion.
    const scopeLine = workScope ? (
        <div className="stats-note" data-stats-work-scope={workScope.quarter}>
            Quarter {workScope.label}{workScope.roles ? ` \u00b7 ${workScope.roles.children} grouped by ${workScope.roles.parent}` : ''}
        </div>
    ) : null;
    // Range views describe their own range (plan Task 10): the owner's role words, or both for a range crossing configurations,
    // independent of the header quarter; a range inside the viewed configuration keeps the quarter line.
    const rangeEra = stats.statsRangeEra || null;
    const rangeWords = rangeEra?.words || statWords;
    const rangeSpan = rangeEra && (rangeEra.crossing ? rangeEra.label
        : `${rangeEra.firstName === rangeEra.lastName ? rangeEra.firstName : `${rangeEra.firstName} \u2013 ${rangeEra.lastName}`} \u00b7 ${rangeEra.ownerLabel}`);
    const rangeScopeLine = !rangeEra || rangeEra.viewed ? scopeLine : (
        <>
            <div className="stats-note" data-stats-work-scope="range">{`Range ${rangeSpan} \u00b7 ${rangeWords.children} grouped by ${rangeWords.parent}`}</div>
            {rangeEra.note && <div className="stats-note" data-stats-era-boundary="true">{rangeEra.note}</div>}
        </>
    );
    const unavailableCohortQuarters = unavailablePeriodSpans(cohortModeMeta(stats)).map(span => span.label);
    const capacityMeta = stats.excludedCapacityData?.meta;
    // Every Sprint of the range failed: totals are hidden rather than shown as zero; the reasons stay.
    const capacityAllFailed = !stats.excludedCapacityLoading && Array.isArray(capacityMeta?.loadedSprintIds) && !capacityMeta.loadedSprintIds.length && (capacityMeta.unavailableSprintIds || []).length > 0;
    // Department key lists that do not apply to, or could not be checked against, a configuration in the range (Task 10).
    const capacityKeyNotes = (stats.capacityKeyNotes || []).map(note => <div className="stats-note" data-stats-key-applicability={note.state} key={note.id}>{note.text}</div>);
    const capacityNote = <StatsUnavailableNote sprints={stats.excludedCapacitySprintRange} meta={capacityMeta} loading={stats.excludedCapacityLoading} audience={workSetupNotice} />;
    // Created and Closed share one quarter control; Last N swaps it for a count.
    const closedQuarterMode = cohortMode === 'closed';
    const quarterStart = closedQuarterMode ? cohortClosedStartQuarter : cohortStartQuarter;
    const quarterEnd = closedQuarterMode ? cohortClosedEndQuarter : cohortEndQuarter;
    const setQuarterStart = closedQuarterMode ? setCohortClosedStartQuarter : setCohortStartQuarter;
    const setQuarterEnd = closedQuarterMode ? setCohortClosedEndQuarter : setCohortEndQuarter;
    const cohortBusy = cohortLoading || cohortAwaitingMode;
    const cohortScopeNote = cohortMode === 'created' ? '' : COHORT_SCOPE_NOTES[cohortScope] || '';
    const cohortShortfallNote = cohortLastNShortfall
        ? `Showing ${cohortLastNShortfall.shown} of ${cohortLastNShortfall.requested}: filters leave fewer than ${cohortLastNShortfall.requested} ${statWords.parents} in ${cohortLastNShortfall.ceiling != null ? `the most recent ${cohortLastNShortfall.ceiling} closed` : 'the recent closed window'}.`
        : '';
    const cohortLineageNote = cohortAwaitingMode ? '' : lineageNoteText(cohortModeMeta(stats)?.lineage, { shown: cohortSummary.lineages, heldBack: cohortSummary.heldBack, words: statWords, headWords: workScope?.deliveryRoles, legacyParentWord: workScope?.legacyParent });
    const { buildStatLink, buildPriorityStatLink } = links;
    const { trackStatsAction, trackStatsAnalyticsAction } = analytics;
    const setBurnoutTaskFilter = onSelectBurnoutTask;
    const [priorityHoverIndex, setPriorityHoverIndex] = useState(null);
    const [burnoutHoverPoint, setBurnoutHoverPoint] = useState(null);
    const [burnoutHoverTeamKey, setBurnoutHoverTeamKey] = useState(null);
    const burnoutChartRef = useRef(null);
    useEffect(() => {
        setBurnoutHoverPoint(null);
        setBurnoutHoverTeamKey(null);
    }, [burnoutData, burnoutAssigneeFilter, statsView]);
    const resolveBurnoutPointer = React.useCallback((event) => {
        if (!burnoutChartModel) return null;
        const chart = burnoutChartRef.current;
        const rect = chart?.getBoundingClientRect();
        if (!rect) return null;
        const viewportX = event.clientX - rect.left;
        const viewportY = event.clientY - rect.top;
        const contentWidth = Math.max(chart.scrollWidth || rect.width, 1);
        const ratioX = burnoutChartModel.width / contentWidth;
        const localX = (viewportX + (chart.scrollLeft || 0)) * ratioX;
        const localY = viewportY * (burnoutChartModel.height / rect.height);
        const clampedX = Math.max(
            burnoutChartModel.padding.left,
            Math.min(burnoutChartModel.width - burnoutChartModel.padding.right, localX)
        );
        const relative = clampedX - burnoutChartModel.padding.left;
        const rawIndex = burnoutChartModel.rows.length <= 1
            ? 0
            : Math.round(relative / Math.max(1, burnoutChartModel.xStep));
        const index = Math.max(0, Math.min(burnoutChartModel.rows.length - 1, rawIndex));
        const row = burnoutChartModel.rows[index];
        if (!row) return null;
        let hoveredTeamKey = null;
        for (let i = burnoutChartModel.teams.length - 1; i >= 0; i -= 1) {
            const team = burnoutChartModel.teams[i];
            const stack = row.stacks?.[team.key];
            if (!stack) continue;
            if ((stack.value || 0) <= 0) continue;
            if (localY >= stack.yTop && localY <= stack.yBottom) {
                hoveredTeamKey = team.key;
                break;
            }
        }
        return {
            row,
            hoveredTeamKey,
            viewportX,
            bubbleX: Math.max(180, Math.min(rect.width - 180, viewportX))
        };
    }, [burnoutChartModel]);
    useEffect(() => {
        if (!burnoutChartModel || statsView !== 'burnout') return;
        const chart = burnoutChartRef.current;
        if (!chart) return;
        if ((chart.scrollWidth || 0) <= (chart.clientWidth || 0) + 2) {
            chart.scrollLeft = 0;
            return;
        }
        const todayX = Number(burnoutChartModel.todayX);
        if (!Number.isFinite(todayX)) {
            chart.scrollLeft = 0;
            return;
        }
        const target = Math.max(0, todayX - (chart.clientWidth * 0.6));
        chart.scrollLeft = target;
    }, [burnoutChartModel, statsView]);
    return (
        <div className={`stats-panel ${showStats ? 'open' : ''}`}>
            {showStats && !canRenderStatsPanel && (
                <div className="stats-note">Load stats for the selected sprint.</div>
            )}
            {canRenderStatsPanel && (
                <>
                    <SegmentedControl
                        className="eng-mode-control stats-view-toggle"
                        ariaLabel="Statistics view" containerProps={{ 'data-onboarding-target': 'statistics-overview', tabIndex: -1 }}
                        value={statsView}
                        onChange={(nextView) => {
                            trackStatsAction('stats_action', nextView, { workflow_action: 'view_change' });
                            setStatsView(nextView);
                        }}
                        options={[
                            { value: 'teams', label: 'Teams' },
                            { value: 'priority', label: 'Priority' },
                            { value: 'burnout', label: 'Burndown' },
                            { value: 'cohort', label: 'Lead Times' },
                            { value: 'excludedCapacity', label: 'Excluded Capacity' },
                            { value: 'monoCrossShare', label: 'Mono vs Cross' },
                            { value: 'projectTrack', label: 'Project Track' }
                        ]}
                    />

                    {statsView !== 'cohort' && statsView !== 'excludedCapacity' && statsView !== 'monoCrossShare' && statsView !== 'projectTrack' && (
                        <StatsDeliverySummary
                            statsGraphMode={statsGraphMode}
                            setStatsGraphMode={setStatsGraphMode}
                            statsTotals={statsTotals}
                            computeRate={computeRate}
                            formatPercent={formatPercent}
                        />
                    )}

                    <StatsTeamsView
                        open={statsView === 'teams'}
                        statsTeamRows={statsTeamRows}
                        statsBarColumns={statsBarColumns}
                        statsGraphMode={statsGraphMode}
                        buildStatLink={buildStatLink}
                        computeRate={computeRate}
                        formatPercent={formatPercent}
                        getRateClass={getRateClass}
                        words={statWords}
                        noAllocation={combinedScope}
                    />

                    <StatsPriorityView
                        words={statWords}
                        open={statsView === 'priority'}
                        priorityAxis={priorityAxis}
                        priorityHoverIndex={priorityHoverIndex}
                        setPriorityHoverIndex={setPriorityHoverIndex}
                        priorityRadar={priorityRadar}
                        priorityRows={priorityRows}
                        buildRadarPoints={buildRadarPoints}
                        buildPriorityStatLink={buildPriorityStatLink}
                        formatPercent={formatPercent}
                        resolveTeamColor={resolveStatsTeamColor}
                    />

                    <BurnoutChart
                        open={statsView === 'burnout'}
                        burnoutAssigneeFilter={burnoutAssigneeFilter}
                        setBurnoutAssigneeFilter={setBurnoutAssigneeFilter}
                        burnoutAssigneeOptions={burnoutAssigneeOptions}
                        burndownMetric={burndownMetric}
                        setBurndownMetric={setBurndownMetric}
                        burndownMetricIsStoryPoints={burndownMetricIsStoryPoints}
                        burnoutTotals={burnoutTotals}
                        burnoutLoading={burnoutLoading}
                        burnoutError={burnoutError}
                        burnoutChartModel={burnoutChartModel}
                        burnoutChartRef={burnoutChartRef}
                        burnoutHoverPoint={burnoutHoverPoint}
                        setBurnoutHoverPoint={setBurnoutHoverPoint}
                        burnoutHoverTeamKey={burnoutHoverTeamKey}
                        setBurnoutHoverTeamKey={setBurnoutHoverTeamKey}
                        burnoutTaskFilter={burnoutTaskFilter}
                        setBurnoutTaskFilter={setBurnoutTaskFilter}
                        formatBurndownValue={formatBurndownValue}
                        resolveBurnoutPointer={resolveBurnoutPointer}
                        buildBurnoutTaskFilter={buildBurnoutTaskFilter}
                        onAnalyticsAction={trackStatsAnalyticsAction}
                        words={statWords}
                    />
                    <div className={`stats-view ${statsView === 'excludedCapacity' ? 'open' : ''}`}>
                        <div className="stats-controls excluded-capacity-controls excluded-capacity-filter-controls">
                            <StatsRangeControl
                                idPrefix="excluded-capacity-sprint"
                                kindLabel="Sprint"
                                options={excludedCapacitySprintOptions.map((sprint) => ({ value: String(sprint.id), label: sprint.name || String(sprint.id) }))}
                                startValue={excludedCapacityStartSprintId}
                                endValue={excludedCapacityEndSprintId}
                                onStartChange={setExcludedCapacityStartSprintId}
                                onEndChange={setExcludedCapacityEndSprintId}
                                active={statsView === 'excludedCapacity'}
                            />
                            <div className="stats-control-group excluded-capacity-epic-filter" ref={excludedCapacityEpicDropdownRef}>
                                <label>Excluded {rangeWords.parents}</label>
                                <div className="team-dropdown excluded-capacity-epic-dropdown">
                                    <button
                                        type="button"
                                        className={`team-dropdown-toggle ${excludedCapacityEpicDropdownOpen ? 'open' : ''}`}
                                        onClick={() => setExcludedCapacityEpicDropdownOpen(prev => !prev)}
                                        aria-haspopup="listbox"
                                        aria-expanded={excludedCapacityEpicDropdownOpen}
                                    >
                                        <span>{excludedCapacityFilterLabel}</span>
                                        <svg viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
                                            <path d="M6 9L1 4h10z" />
                                        </svg>
                                    </button>
                                    {excludedCapacityEpicDropdownOpen && (
                                        <div className="team-dropdown-panel excluded-capacity-epic-panel" role="listbox" aria-multiselectable="true">
                                            <div className="sprint-dropdown-list">
                                                <div
                                                    className="sprint-dropdown-option"
                                                    role="button"
                                                    tabIndex={0}
                                                    onClick={selectAllExcludedCapacityEpics}
                                                >
                                                    All configured
                                                </div>
                                                <div
                                                    className="sprint-dropdown-option"
                                                    role="button"
                                                    tabIndex={0}
                                                    onClick={clearExcludedCapacityEpicSelection}
                                                >
                                                    Clear
                                                </div>
                                            </div>
                                            {excludedCapacityEpicCatalog.length === 0 ? (
                                                <div className="sprint-dropdown-option">No excluded {lowerEntityWord(rangeWords.parents)} configured.</div>
                                            ) : (
                                                excludedCapacityEpicCatalog.map((entry) => {
                                                    const checked = excludedCapacityEffectiveFilters.includes(entry.key);
                                                    const primary = entry.summary || entry.key;
                                                    return (
                                                        <label
                                                            key={entry.key}
                                                            className="team-dropdown-option"
                                                            role="option"
                                                            aria-selected={checked}
                                                        >
                                                            <input
                                                                type="checkbox"
                                                                checked={checked}
                                                                onChange={() => toggleExcludedCapacityEpicKey(entry.key)}
                                                            />
                                                            <span>
                                                                {primary}
                                                                <span className="component-result-meta"> · {entry.key}</span>
                                                            </span>
                                                        </label>
                                                    );
                                                })
                                            )}
                                        </div>
                                    )}
                                </div>
                            </div>
                            <div className="excluded-capacity-actions">
                                <SegmentedControl
                                    ariaLabel="Series mode"
                                    value={excludedCapacityChartMode}
                                    onChange={(nextMode) => {
                                        trackStatsAnalyticsAction('chart_action', {
                                            workflow_action: 'mode_change',
                                            chart_id: 'excluded_capacity',
                                            series_type: analyticsToken(nextMode)
                                        });
                                        setExcludedCapacityChartMode(nextMode);
                                    }}
                                    options={[
                                        { value: 'teams', label: 'Teams' },
                                        { value: 'group', label: 'Group' }
                                    ]}
                                />
                                <SegmentedControl
                                    ariaLabel="Metric"
                                    value={excludedCapacityMetric}
                                    onChange={(nextMetric) => {
                                        trackStatsAnalyticsAction('stats_action', {
                                            workflow_action: 'metric_change',
                                            metric: nextMetric === 'storyPoints' ? 'story_points' : 'percent'
                                        });
                                        setExcludedCapacityMetric(nextMetric);
                                    }}
                                    options={[
                                        { value: 'percent', label: 'Percentage' },
                                        { value: 'storyPoints', label: 'Story Points' }
                                    ]}
                                />
                            </div>
                        </div>

                        {!capacityAllFailed && <div className="stats-summary excluded-capacity-summary">
                            <div className="stats-card">
                                <h4>Excluded SP</h4>
                                <div className="stat-value">{formatExcludedPoints(effortSplitTotals.excludedCapacityPoints)}</div>
                                <div className="stats-note">Out of {formatExcludedPoints(effortSplitTotals.totalPoints)} scoped SP</div>
                            </div>
                            <div className="stats-card">
                                <h4>Excluded Share</h4>
                                <div className="stat-value">{formatPercent(effortSplitTotals.excludedCapacityPercent)}</div>
                                <div className="stats-note">Approximate, story-point based</div>
                            </div>
                            <div className="stats-card">
                                <h4>Ad Hoc Share</h4>
                                <div className="stat-value">{formatPercent(effortSplitTotals.adHocPercent)}</div>
                                <div className="stats-note">Included in Product capacity</div>
                            </div>
                            <div className="stats-card">
                                <h4>Product total</h4>
                                <div className="stat-value">{formatPercent(effortSplitTotals.productTotalPercent)}</div>
                                <div className="stats-note">Product including Ad Hoc</div>
                            </div>
                            <div className="stats-card">
                                <h4>Tech Share</h4>
                                <div className="stat-value">{formatPercent(effortSplitTotals.techPercent)}</div>
                                <div className="stats-note">Approximate, story-point based</div>
                            </div>
                            {effortSplitTotals.noAllocation && <div className="stats-card">
                                <h4>No Allocation Share</h4>
                                <div className="stat-value">{formatPercent(effortSplitTotals.nonePercent)}</div>
                                <div className="stats-note">Approximate, story-point based</div>
                            </div>}
                        </div>}

                        {excludedCapacityLoading && (
                            <div className="stats-note">
                                Loading excluded capacity analytics{excludedCapacityData?.meta?.totalSprintCount ? ` (${excludedCapacityData?.meta?.loadedSprintCount || 0}/${excludedCapacityData.meta.totalSprintCount} sprints)` : '...'}
                            </div>
                        )}
                        {excludedCapacityError && effortSplitTotals.totalPoints === 0 && (
                            <div className="stats-note cohort-error">{excludedCapacityError}</div>
                        )}
                        {rangeScopeLine}
                        {capacityNote}
                        {capacityKeyNotes}
                        {!excludedCapacityError && excludedCapacityWarnings.length > 0 && (
                            <div className="cohort-warnings">
                                {excludedCapacityWarnings.map((warning, index) => (
                                    <div key={`${warning}-${index}`}>- {warning}</div>
                                ))}
                            </div>
                        )}
                        {!excludedCapacityLoading && !excludedCapacityError && !capacityAllFailed && effortSplitTotals.totalPoints === 0 && (
                            <div className="cohort-empty">No capacity-mix {lowerEntityWord(rangeWords.children)} found in the selected sprint range.</div>
                        )}
                        {!excludedCapacityError && effortSplitTotals.totalPoints > 0 && (
                            <div className="excluded-capacity-panel">
                                <div className="cohort-section cohort-section-fullbleed">
                                    <div className="cohort-section-title">Effort Split</div>
                                    <div className="cohort-section-subtitle">
                                        Selected sprint-range story points by Excluded Capacity, Ad Hoc, Product, {effortSplitTotals.noAllocation ? 'Tech, and No Allocation' : 'and Tech'}.
                                    </div>
                                    <div className="cohort-section-subtitle">
                                        Sprint range: {effortSplitSprintLabel}
                                    </div>
                                    <EffortTypeSplitChart
                                        rows={effortSplitRows}
                                        metric={excludedCapacityMetric}
                                        visibleBuckets={effortSplitVisibleBuckets}
                                        onToggleBucket={toggleEffortSplitBucket}
                                        onAnalyticsAction={trackStatsAnalyticsAction}
                                        formatExcludedPoints={formatExcludedPoints}
                                        formatPercent={formatPercent}
                                        noAllocation={Boolean(effortSplitTotals.noAllocation)}
                                    />
                                </div>
                                <div className="cohort-section cohort-section-fullbleed">
                                    <div className="cohort-section-title">Excluded Capacity by Team and Sprint</div>
                                    {excludedCapacityEpicOptions.length === 0 ? (
                                        <div className="cohort-empty excluded-capacity-line-empty">
                                            No excluded capacity {lowerEntityWord(rangeWords.parents)} are configured for this team group. This chart tracks excluded capacity only; Ad Hoc is reported in the Effort Split above.
                                        </div>
                                    ) : excludedCapacityRows.length === 0 ? (
                                        <div className="cohort-empty excluded-capacity-line-empty">
                                            No excluded capacity {lowerEntityWord(rangeWords.children)} found in the selected sprint range.
                                        </div>
                                    ) : (
                                        <ExcludedCapacityLineChart
                                            series={excludedCapacityLineSeries.series}
                                            sprints={excludedCapacityLineSeries.sprints}
                                            boundarySprintId={rangeEra?.boundarySprintId}
                                            metric={excludedCapacityMetric}
                                            mode={excludedCapacityLineSeries.mode}
                                            isolatedSeriesId={excludedCapacityIsolatedTeam}
                                            onSelectSeries={setExcludedCapacityIsolatedTeam}
                                            onAnalyticsAction={trackStatsAnalyticsAction}
                                            resolveTeamColor={resolveStatsTeamColor}
                                            formatExcludedPoints={formatExcludedPoints}
                                            formatPercent={formatPercent}
                                        />
                                    )}
                                </div>
                            </div>
                        )}
                    </div>

                    <div className={`stats-view ${statsView === 'monoCrossShare' ? 'open' : ''}`}>
                        <div className="stats-controls excluded-capacity-controls">
                            <StatsRangeControl
                                idPrefix="mono-cross-sprint"
                                kindLabel="Sprint"
                                options={excludedCapacitySprintOptions.map((sprint) => ({ value: String(sprint.id), label: sprint.name || String(sprint.id) }))}
                                startValue={excludedCapacityStartSprintId}
                                endValue={excludedCapacityEndSprintId}
                                onStartChange={setExcludedCapacityStartSprintId}
                                onEndChange={setExcludedCapacityEndSprintId}
                                active={statsView === 'monoCrossShare'}
                            />
                        </div>

                        <div className="stats-summary excluded-capacity-summary">
                            <div className="stats-card">
                                <h4>Range</h4>
                                <div className="stat-value">{excludedCapacitySprintRange.length}</div>
                                <div className="stats-note">{Array.isArray(capacityMeta?.loadedSprintIds) ? `${capacityMeta.loadedSprintIds.length} of ${excludedCapacitySprintRange.length} loaded` : 'Selected Jira sprints'}</div>
                            </div>
                            {!capacityAllFailed && <>
                            <div className="stats-card">
                                <h4>Cross {rangeWords.parent} SP</h4>
                                <div className="stat-value">{formatExcludedPoints(excludedCapacityModeOverall.crossPoints)}</div>
                                <div className="stats-note">In multi-team {lowerEntityWord(rangeWords.parent)}/sprint buckets</div>
                            </div>
                            <div className="stats-card">
                                <h4>Total SP</h4>
                                <div className="stat-value">{formatExcludedPoints(excludedCapacityModeOverall.sharedPoints)}</div>
                                <div className="stats-note">Total scoped {lowerEntityWord(rangeWords.parent)}/sprint SP</div>
                            </div>
                            <div className="stats-card">
                                <h4>Cross Share</h4>
                                <div className="stat-value">{formatPercent(excludedCapacityModeOverall.crossPercent)}</div>
                                <div className="stats-note">Cross SP / total SP</div>
                            </div>
                            </>}
                        </div>

                        {excludedCapacityLoading && (
                            <div className="stats-note">
                                Loading mono vs cross share{excludedCapacityData?.meta?.totalSprintCount ? ` (${excludedCapacityData?.meta?.loadedSprintCount || 0}/${excludedCapacityData.meta.totalSprintCount} sprints)` : '...'}
                            </div>
                        )}
                        {excludedCapacityError && excludedCapacityModeOverall.totalPoints === 0 && (
                            <div className="stats-note cohort-error">{excludedCapacityError}</div>
                        )}
                        {rangeScopeLine}
                        <StatsUnavailableNote sprints={excludedCapacitySprintRange} meta={capacityMeta} loading={excludedCapacityLoading} audience={workSetupNotice} parentlessCount={excludedCapacityModeOverall.parentlessCount || 0} />
                        {!excludedCapacityLoading && !excludedCapacityError && !capacityAllFailed && excludedCapacityModeOverall.totalPoints === 0 && (
                            <div className="cohort-empty">No {lowerEntityWord(rangeWords.parent)} share available for the current selection.</div>
                        )}
                        {!excludedCapacityError && excludedCapacityModeOverall.totalPoints > 0 && (
                            <div className="excluded-capacity-panel">
                                <div className="cohort-section">
                                    <div className="cohort-section-title">Cross-Team {rangeWords.parent} Footprint</div>
                                    <div className="cohort-section-subtitle">
                                        Cross = {entityArticle(rangeWords.parent)} {lowerEntityWord(rangeWords.parent)} has {lowerEntityWord(rangeWords.children)} from more than one team in the same sprint.
                                    </div>
                                    <div className="epic-mode-bars" role="img" aria-label={`Cross-team ${lowerEntityWord(rangeWords.parent)} share by sprint`}>
                                        {[
                                            { ...excludedCapacityModeOverall, sprintName: 'Total', sprintId: 'overall' },
                                            ...excludedCapacityModeSprintRows
                                        ].map(row => row.unavailable ? (
                                            <div className="epic-mode-row" key={row.sprintId || row.sprintName} data-sprint-unavailable="true">
                                                <div className="epic-mode-label">{row.sprintName}</div>
                                                <div className="epic-mode-track" />
                                                <div className="epic-mode-values"><span>Unavailable</span></div>
                                            </div>
                                        ) : (
                                            <div className="epic-mode-row" key={row.sprintId || row.sprintName}>
                                                <div className="epic-mode-label">{row.sprintName}</div>
                                                <div className="epic-mode-track">
                                                    <div
                                                        className="epic-mode-fill cross"
                                                        style={{ width: `${Math.max(0, Math.min(100, row.crossPercent * 100))}%` }}
                                                        title={`${row.sprintName}: ${formatExcludedPoints(row.crossPoints)} cross SP of ${formatExcludedPoints(row.sharedPoints)} total SP`}
                                                    />
                                                </div>
                                                <div className="epic-mode-values">
                                                    <span>{formatExcludedPoints(row.crossPoints)} cross</span>
                                                    <span>{formatExcludedPoints(row.sharedPoints)} total</span>
                                                    <span>{formatPercent(row.crossPercent)}</span>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </div>

                                <div className="cohort-section">
                                    <div className="cohort-section-title">Team Cross Share</div>
                                    <div className="cohort-section-subtitle">
                                        Percentage = team cross SP / total team story points in each sprint.
                                    </div>
                                    <ExcludedCapacityLineChart
                                        series={excludedCapacityModeTeamLineSeries.series}
                                        sprints={excludedCapacityModeTeamLineSeries.sprints}
                                        boundarySprintId={rangeEra?.boundarySprintId}
                                        metric="percent"
                                        mode="teams"
                                        isolatedSeriesId={excludedCapacityIsolatedTeam}
                                        onSelectSeries={setExcludedCapacityIsolatedTeam}
                                        onAnalyticsAction={trackStatsAnalyticsAction}
                                        resolveTeamColor={resolveStatsTeamColor}
                                        formatExcludedPoints={formatExcludedPoints}
                                        formatPercent={formatPercent}
                                        ariaLabel="Team cross share per sprint"
                                    />
                                </div>
                            </div>
                        )}
                    </div>

                    <div className={`stats-view ${statsView === 'projectTrack' ? 'open' : ''}`}>
                        <div className="stats-controls project-track-controls">
                            <StatsRangeControl
                                idPrefix="project-track-sprint"
                                kindLabel="Sprint"
                                options={excludedCapacitySprintOptions.map((sprint) => ({ value: String(sprint.id), label: sprint.name || String(sprint.id) }))}
                                startValue={excludedCapacityStartSprintId}
                                endValue={excludedCapacityEndSprintId}
                                onStartChange={setExcludedCapacityStartSprintId}
                                onEndChange={setExcludedCapacityEndSprintId}
                                active={statsView === 'projectTrack'}
                            />
                            <div className="stats-control-group">
                                <label>Capacity side</label>
                                <SegmentedControl
                                    className="eng-mode-control"
                                    ariaLabel="Capacity side"
                                    value={projectTrackCapacitySide}
                                    onChange={(nextSide) => {
                                        trackStatsAnalyticsAction('chart_action', {
                                            workflow_action: 'capacity_side_change',
                                            chart_id: 'project_track',
                                            capacity_side: analyticsToken(nextSide)
                                        });
                                        setProjectTrackCapacitySide(nextSide);
                                    }}
                                    options={[
                                        { value: 'product', label: 'Product' },
                                        { value: 'tech', label: 'Tech' },
                                        { value: 'both', label: 'Tech + Product' }
                                    ]}
                                />
                            </div>
                            <div className="stats-control-group project-track-exclusions">
                                <label>Exclusions</label>
                                <label className="project-track-checkbox">
                                    <input
                                        type="checkbox"
                                        checked={projectTrackExcludeAdHoc}
                                        onChange={(event) => {
                                            const checked = event.target.checked;
                                            trackStatsAnalyticsAction('filter_changed', {
                                                filter_type: 'exclude_ad_hoc',
                                                chart_id: 'project_track',
                                                value_state: checked ? 'on' : 'off'
                                            });
                                            setProjectTrackExcludeAdHoc(checked);
                                        }}
                                    />
                                    <span>Exclude Ad Hoc</span>
                                </label>
                                <label className="project-track-checkbox">
                                    <input
                                        type="checkbox"
                                        checked={projectTrackExcludeExcludedCapacity}
                                        onChange={(event) => {
                                            const checked = event.target.checked;
                                            trackStatsAnalyticsAction('filter_changed', {
                                                filter_type: 'exclude_excluded_capacity',
                                                chart_id: 'project_track',
                                                value_state: checked ? 'on' : 'off'
                                            });
                                            setProjectTrackExcludeExcludedCapacity(checked);
                                        }}
                                    />
                                    <span>Exclude Excluded Capacity</span>
                                </label>
                            </div>
                            <div className="stats-control-group">
                                <label>Mode</label>
                                <SegmentedControl
                                    className="eng-mode-control"
                                    ariaLabel="Mode"
                                    value={projectTrackMode}
                                    onChange={(nextMode) => {
                                        trackStatsAnalyticsAction('stats_action', {
                                            workflow_action: 'mode_change',
                                            chart_id: 'project_track',
                                            mode: analyticsToken(nextMode)
                                        });
                                        setProjectTrackMode(nextMode);
                                    }}
                                    options={[
                                        { value: 'epic', label: rangeWords.parent },
                                        { value: 'team', label: 'Team' }
                                    ]}
                                />
                            </div>
                        </div>

                        <div className="project-track-mode-title">
                            {projectTrackMode === 'team' ? 'TEAM MODE' : `${rangeWords.parent.toUpperCase()} MODE`}
                        </div>
                        {rangeScopeLine}
                        {capacityNote}
                        {capacityKeyNotes}

                        {(projectTrackMode !== 'team' || !projectTrackSingleTeam) && (
                            <div className="stats-card project-track-card">
                                <ProjectTrackTotalsBar
                                    byTrack={projectTrackTotals.byTrack}
                                    tracks={projectTrackSeries.tracks}
                                    resolveColor={resolveProjectTrackColor}
                                    rangeLabel={projectTrackRangeLabel}
                                    columnSplit={projectTrackColumnSplit}
                                />
                            </div>
                        )}

                        {projectTrackSeries.sprints.length > 1 && (
                            <div className="stats-card project-track-card">
                                <h4>Story points per sprint</h4>
                                <ProjectTrackSprintChart
                                    series={projectTrackSeries}
                                    boundarySprintId={rangeEra?.boundarySprintId}
                                    resolveColor={resolveProjectTrackColor}
                                    caption={projectTrackMode === 'epic'
                                        ? `Each ${lowerEntityWord(rangeWords.parent)} is attributed to its dominant sprint; all of its story points land in that sprint.`
                                        : ''}
                                />
                            </div>
                        )}

                        <div className="stats-card project-track-card">
                            <h4>{projectTrackMode === 'team' ? 'By team' : 'By assignee'}</h4>
                            <ProjectTrackBreakdownChart
                                issueKind={parentKind}
                                words={rangeWords}
                                data={projectTrackBreakdown}
                                resolveColor={resolveProjectTrackColor}
                                jiraUrl={jiraUrl}
                                columnSplit={projectTrackColumnSplit}
                            />
                        </div>

                        {projectTrackMode === 'epic' && (
                            <div className="stats-card project-track-card project-track-phase-section">
                                <h4>Time in Project Track phase</h4>
                                {projectTrackPhaseLoading && (
                                    <div className="project-track-phase-loading">Loading phase data…</div>
                                )}
                                {!projectTrackPhaseLoading && projectTrackPhaseError && (
                                    <div className="project-track-phase-error">{projectTrackPhaseError}</div>
                                )}
                                {!projectTrackPhaseLoading && !projectTrackPhaseError && (
                                    <>
                                        {projectTrackPhaseData?.meta?.truncated && (
                                            <div className="project-track-phase-truncated">
                                                Showing first {projectTrackPhaseData.meta.processedEpicCount} {lowerEntityWord(rangeWords.parents)} (truncated).
                                            </div>
                                        )}
                                        <div className="project-track-phase-summary">
                                            {projectTrackPhaseSummary.avgDaysToFirstTrack > 0 && (
                                                <span>Avg days to first track: <strong>{projectTrackPhaseSummary.avgDaysToFirstTrack}d</strong></span>
                                            )}
                                            {projectTrackPhaseSummary.avgDaysToCommitted != null && (
                                                <span>Avg days to Committed: <strong>{projectTrackPhaseSummary.avgDaysToCommitted}d</strong></span>
                                            )}
                                        </div>
                                        <ProjectTrackPhaseChart
                                            words={rangeWords}
                                            rows={projectTrackPhaseEpics}
                                            resolveColor={resolveProjectTrackColor}
                                            jiraUrl={jiraUrl}
                                        />
                                    </>
                                )}
                            </div>
                        )}
                    </div>

                    <div className={`stats-view ${statsView === 'cohort' ? 'open' : ''}`}>
                        <div className="stats-controls cohort-controls">
                            <div className="stats-control-group">
                                <div className="controls-label">Mode</div>
                                <select
                                    className="scenario-input"
                                    aria-label="Lead Times mode"
                                    value={cohortMode}
                                    onChange={(event) => {
                                        setCohortMode(resolveLeadTimesMode(event.target.value));
                                        setCohortSelectedRow(null);
                                    }}
                                >
                                    <option value="created">Created</option>
                                    <option value="closed">Closed</option>
                                    <option value="last_n">Last N</option>
                                </select>
                            </div>
                            {cohortMode === 'last_n' ? (
                                <div className="stats-control-group">
                                    <div className="controls-label">{`Number of ${lowerEntityWord(statWords.parents)}`}</div>
                                    <select
                                        className="scenario-input"
                                        aria-label={`Number of ${lowerEntityWord(statWords.parents)}`}
                                        value={cohortLastN}
                                        onChange={(event) => {
                                            setCohortLastN(resolveLeadTimesLastN(event.target.value));
                                            setCohortSelectedRow(null);
                                        }}
                                    >
                                        {LEAD_TIMES_LAST_N_OPTIONS.map((count) => (
                                            <option key={count} value={count}>{count}</option>
                                        ))}
                                    </select>
                                </div>
                            ) : (
                                <StatsRangeControl
                                    idPrefix="lead-times-quarter"
                                    kindLabel={closedQuarterMode ? 'Closed quarter' : 'Created quarter'}
                                    options={cohortQuarterOptions.map((quarter) => ({ value: quarter, label: quarter }))}
                                    startValue={quarterStart}
                                    endValue={quarterEnd}
                                    onStartChange={(nextStart) => {
                                        setQuarterStart(nextStart);
                                        if (compareQuarterLabels(nextStart, quarterEnd) > 0) setQuarterEnd(nextStart);
                                        setCohortSelectedRow(null);
                                    }}
                                    onEndChange={(nextEnd) => {
                                        setQuarterEnd(nextEnd);
                                        if (compareQuarterLabels(quarterStart, nextEnd) > 0) setQuarterStart(nextEnd);
                                        setCohortSelectedRow(null);
                                    }}
                                    active={statsView === 'cohort'}
                                />
                            )}
                            <div className="stats-control-group">
                                <div className="controls-label">Group By</div>
                                <SegmentedControl
                                    className="eng-mode-control"
                                    ariaLabel="Group by"
                                    value={cohortGroupBy}
                                    onChange={(next) => { setCohortGroupBy(next === 'month' ? 'month' : 'quarter'); setCohortSelectedRow(null); }}
                                    options={[{ value: 'quarter', label: 'Quarter' }, { value: 'month', label: 'Month' }]}
                                />
                            </div>
                            <div className="stats-control-group">
                                <div className="controls-label">Project</div>
                                <select
                                    className="scenario-input"
                                    aria-label="Project"
                                    value={cohortProjectFilter}
                                    onChange={(event) => {
                                        setCohortProjectFilter(event.target.value);
                                        setCohortSelectedRow(null);
                                    }}
                                >
                                    {cohortProjectOptions.map((item) => (
                                        <option key={item.value} value={item.value}>{item.label}</option>
                                    ))}
                                </select>
                            </div>
                            <div className="stats-control-group project-track-exclusions" data-stats-capacity-filters>
                                <div className="controls-label">Exclude</div>
                                <div className="cohort-exclusion-options">
                                    <label className="project-track-checkbox">
                                        <input
                                            type="checkbox"
                                            aria-label="Exclude Ad Hoc"
                                            checked={cohortExcludeAdHoc}
                                            onChange={(e) => { setCohortExcludeAdHoc(e.target.checked); setCohortSelectedRow(null); }}
                                        />
                                        <span>Ad Hoc</span>
                                    </label>
                                    <label className="project-track-checkbox">
                                        <input
                                            type="checkbox"
                                            aria-label="Exclude Excluded Capacity"
                                            checked={cohortExcludeCapacity}
                                            onChange={(e) => { setCohortExcludeCapacity(e.target.checked); setCohortSelectedRow(null); }}
                                        />
                                        <span>Excluded Capacity</span>
                                    </label>
                                </div>
                            </div>
                        </div>

                        {scopeLine}
                        {cohortScopeNote && <div className="stats-note">{cohortScopeNote}</div>}
                        {unavailableCohortQuarters.length > 0 && (
                            <div className="stats-note cohort-unavailable">Unavailable periods (not zero): {unavailableCohortQuarters.join(', ')}</div>
                        )}
                        {cohortSetupBlocked && workSetupNotice && (
                            <UnconfiguredWorkspaceNotice
                                canEditSettings={workSetupNotice.canEditSettings}
                                adminContacts={workSetupNotice.adminContacts || []}
                                onOpenSettings={workSetupNotice.onOpenSettings}
                                scope={workSetupNotice.scope}
                            />
                        )}
                        {cohortShortfallNote && <div className="stats-note">{cohortShortfallNote}</div>}
                        {cohortLineageNote && <div className="stats-note" data-stats-lineage-note="true">{cohortLineageNote}</div>}

                        <div className="stats-actions cohort-status-actions">
                            {cohortStatusControls.map((item) => (
                                <button
                                    key={item.key}
                                    className={`stats-toggle ${cohortStatusToggles[item.key] ? 'active' : ''}`}
                                    onClick={() => {
                                        setCohortStatusToggles((prev) => ({
                                            ...prev,
                                            [item.key]: !prev[item.key]
                                        }));
                                        setCohortSelectedRow(null);
                                    }}
                                    type="button"
                                >
                                    {item.label}
                                </button>
                            ))}
                        </div>

                        <div className="stats-summary cohort-summary">
                            <div className="stats-card">
                                <h4>{`${statWords.parents} Overview`}</h4>
                                <div className="stat-value">{cohortSummary.total}</div>
                                <div className="stats-note">
                                    {cohortSummary.done} done · {cohortSummary.killed} killed · {cohortSummary.incomplete} incomplete
                                </div>
                            </div>
                            {cohortMode === 'created' && (
                                <LeadTimesWorkflowStatusCard
                                    {...parentLink}
                                    words={statWords}
                                    jiraUrl={jiraUrl}
                                    cohortStartQuarter={cohortStartQuarter}
                                    cohortEndQuarter={cohortEndQuarter}
                                    cohortSummary={cohortSummary}
                                    cohortWorkflowStatusTotal={cohortWorkflowStatusTotal}
                                />
                            )}
                            <div className="stats-card">
                                <h4>Avg Lead Time</h4>
                                <div className="stat-value">
                                    {cohortAverageLeadDays === null ? '—' : `${cohortAverageLeadDays.toFixed(1)}d`}
                                </div>
                                <div className="stats-note">
                                    {cohortMode === 'closed' ? `${statWords.parents} closed in the selected range`
                                        : cohortMode === 'last_n' ? `Most recently closed ${lowerEntityWord(statWords.parents)}`
                                            : `Terminal ${lowerEntityWord(statWords.parents)} with lead time`}
                                </div>
                            </div>
                            <div className="stats-card">
                                <h4>Median Lead Time</h4>
                                <div className="stat-value">
                                    {cohortMedianLeadDays === null ? '—' : `${cohortMedianLeadDays.toFixed(1)}d`}
                                </div>
                                <div className="stats-note">
                                    {cohortMode === 'closed' ? `Middle lead time of ${lowerEntityWord(statWords.parents)} closed in the selected range`
                                        : cohortMode === 'last_n' ? `Middle lead time of the most recently closed ${lowerEntityWord(statWords.parents)}`
                                            : 'Middle terminal lead time'}
                                </div>
                            </div>
                        </div>

                        {!cohortSetupBlocked && cohortBusy && <div className="stats-note">Loading lead time cohorts…</div>}
                        {!cohortSetupBlocked && !cohortBusy && cohortError && <div className="stats-note cohort-error">{cohortError}</div>}
                        {!cohortSetupBlocked && !cohortBusy && !cohortError && cohortWarnings.length > 0 && (
                            <div className="cohort-warnings">
                                {cohortWarnings.map((warning, index) => (
                                    <div key={`${warning}-${index}`}>• {warning}</div>
                                ))}
                            </div>
                        )}

                        {!cohortSetupBlocked && !cohortBusy && !cohortError && (
                            <div className="cohort-panel">
                                <div className="cohort-section cohort-section-fullbleed">
                                    <div className="cohort-section-title">
                                        Cohort Heatmap
                                        {cohortSelectedRowLabel && (
                                            <span className="cohort-selected-chip">
                                                Row: {cohortSelectedRowLabel}
                                                <button
                                                    type="button"
                                                    className="cohort-clear-row"
                                                    onClick={() => setCohortSelectedRow(null)}
                                                >
                                                    Clear
                                                </button>
                                            </span>
                                        )}
                                    </div>
                                    <CohortGrid
                                        words={statWords}
                                        model={cohortGridModel}
                                        showOpen={cohortMode === 'created'}
                                        emptyMessage={cohortMode !== 'created' && cohortScope !== null && cohortFetchedCount === 0 ? `No closed ${lowerEntityWord(statWords.parents)} in this scope.` : undefined}
                                        selectedRowKey={cohortSelectedRow}
                                        onSelectRow={(rowKey) => {
                                            setCohortSelectedRow((prev) => (prev === rowKey ? null : rowKey));
                                        }}
                                    />
                                </div>
                                <LeadTimesEpicCharts
                                    cohortMode={cohortMode}
                                    roles={statWords}
                                    legacyParentWord={workScope?.legacyParent || roleLabels(null).parent}
                                    {...parentLink}
                                    cohortOpenBars={cohortOpenBars}
                                    cohortCompletedBars={cohortCompletedBars}
                                    cohortSelectedRowLabel={cohortSelectedRowLabel}
                                    jiraUrl={jiraUrl}
                                    cohortStartQuarter={cohortStartQuarter}
                                    cohortEndQuarter={cohortEndQuarter}
                                    cohortGroupBy={cohortGroupBy}
                                    cohortSelectedRow={cohortSelectedRow}
                                    cohortProjectFilter={cohortProjectFilter}
                                    activeGroupMissingComponents={activeGroupMissingComponents}
                                    burnoutScopedTeamIds={burnoutScopedTeamIds}
                                />
                            </div>
                        )}
                    </div>
                </>
            )}
        </div>
    );
}

export default StatsPanel;
