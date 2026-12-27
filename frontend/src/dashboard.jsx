import './shareView/entry.js';
import { useEngScope } from './eng/useEngScope.js';
import { SearchControl, ViewSwitch, SprintControl, GroupControl, TeamControl } from './eng/EngControls.jsx';
import { EpicBlock } from './eng/EpicBlock.jsx';
import LazyViewBoundary from './components/LazyViewBoundary.jsx';
import { createLazyViewLoader } from './components/lazyViewLoaders.js';
import { useStatsDerivedA, useStatsDerivedB, useStatsDerivedC } from './stats/useStatsData.js';
import { useStatsState } from './stats/useStatsState.js';
import { buildDefaultStatsGroupState, snapshotStatsGroupState, applyStatsGroupState, resetStatsTransientRefs } from './stats/statsGroupState.js';
import { useScenarioPlanner } from './scenario/useScenarioPlanner.js';
import { useScenarioState } from './scenario/useScenarioState.js';
import { buildDefaultScenarioGroupState, applyScenarioGroupState, resetScenarioTransientRefs } from './scenario/scenarioGroupState.js';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import './styles/dashboard.css';
import { normalizeScenarioDraftOverrides } from './scenario/scenarioDraftOverrides.js';


import IconButton from './ui/IconButton.jsx';
import EmptyState from './ui/EmptyState.jsx';
import LoadingState from './ui/LoadingState.jsx';
import JiraExportButton from './components/JiraExportButton.jsx';
import ShareViewButton from './shareView/ShareViewButton.jsx';
import ServerUnavailableBanner from './components/ServerUnavailableBanner.jsx';
import { createSprintCatalogController, createSprintCatalogState, getCookie, getCurrentQuarter, getLocalStorage, loadCachedSprintCatalog, loadUiPrefs, saveUiPrefs, selectSprintForScope, setCookie, shouldReconcileSprintCatalogSource, sprintCatalogSourcesEqual, sprintCatalogValidationKey, sprintScopeOf } from './dashboardRuntime.js';
import { useSiblingQuarterStates } from './workStructure/useSiblingQuarterStates.js';
import { boardScopeQuarter, buildConfigurationContext, calendarQuarter, canonicalQuarter, catalogContextKey, configurationForQuarter, contextKey, quarterFromSprintName, quarterOptionRows, resolveQuarterAdmission, sortSprintOptionRows } from './workStructure/configurationContext.js';
import { onWorkContextStale, reportWorkContextStale, setActiveWorkContext } from './workStructure/requestContext.js';
import { WORK_MODEL_LEGACY, isCombinedWorkModel, normalizeWorkModel, resolveEntityNames } from './eng/engWorkModel.js';
import { describeStatsScope } from './stats/statsScope.js';
import OnboardingTour, { isDashboardMobileViewport } from './onboarding/OnboardingTour.jsx';
import { isEngOnboardingModuleSurface } from './onboarding/onboardingModules.js';
import { deriveOnboardingEngReadiness, isOnboardingAvailable } from './onboarding/onboardingSteps.js';
import { useOnboardingController } from './onboarding/useOnboardingTour.js';
import AuthRequiredGate from './components/AuthRequiredGate.jsx';
import ConnectionRecoveryNotice, { EPM_ACCESS_HOLD_KIND, EPM_ACCESS_HOLD_MESSAGE } from './components/ConnectionRecoveryNotice.jsx';
import { AUTH_REQUIRED_EVENT, AUTHENTICATION_REQUIRED_CODE, isAuthenticationRequiredError, readPendingAuthenticationRequired } from './api/authRequired.js';
import { completeAuthRecovery, getAuthRecoveryStores, registerAuthResumeCapture } from './api/authRecoveryCoordinator.js';
import { getAuthResumeStorage, readAuthResumeState, writeAuthResumeState } from './api/authResumeState.js';
import { connectionRecoveryPrincipalFromConfig, getConnectionRecoveryStorage, writeConnectionRecoveryState } from './api/connectionRecoveryState.js';
import { buildConnectionRecoverySnapshot, useConnectionRecovery } from './api/useConnectionRecovery.js';
import { IssueCardContext } from './issues/IssueCard.jsx';
import { buildDependencyFocusPayload, buildDependencyFocusWithScreenState, buildDependencyKeySignature, buildIssueByKey } from './issues/dependencyFocusUtils.js';
import { formatPriorityShort, getIssueStatusClassName } from './issues/issueViewUtils.js';
import { useStorySubtasks } from './issues/useStorySubtasks.js';
import EngView from './eng/EngView.jsx';
import EngFilterControls from './eng/EngFilterControls.jsx';
import EngBoardView from './eng/EngBoardView.jsx';
import EngAlertsPanel from './eng/EngAlertsPanel.jsx';
import EngModeControl from './eng/EngModeControl.jsx';
import { resolveEngSprintSelectorState } from './eng/engSprintSelectorState.js';
import EpicHeaderValueReadout from './eng/EpicHeaderValueReadout.jsx';
import { useEpicRefresh } from './eng/useEpicRefresh.js';
import { createDashboardFreshnessOwners, readFreshnessScopeGuards } from './dashboardFreshnessAdapters.js';
import { mergeEpicStories } from './eng/epicRefreshPatch.js';
import { createDependencySkip } from './eng/epicRefreshDependencySkip.js';
import PlanningActionBar from './eng/PlanningActionBar.jsx';
import PlanningOverviewPanel, { PlanningOverviewSummary } from './eng/PlanningOverviewPanel.jsx';
import PlanningAssigneeCapacity, { getAssigneeCapacityController } from './eng/PlanningAssigneeCapacity.jsx';
import PlanningReviewTable, { PlanningReviewScopeDialog } from './eng/PlanningReviewTable.jsx';
import { buildPlanningReviewRows, planningReviewScopeCounts } from './eng/planningReviewTableModel.js';
import { reviewRowIssueKind } from './eng/planningReviewKinds.js';
import { createPlanningSprintReviewController, usePlanningSprintReview } from './eng/usePlanningSprintReview.js';
import { usePlanningAuthResumeRecovery } from './eng/usePlanningAuthResumeRecovery.js';
import { usePlanningGroupScope } from './eng/usePlanningGroupScope.js';
import PlanningCapacityBar from './eng/PlanningCapacityBar.jsx';
import PlanningProjectSplitBar from './eng/PlanningProjectSplitBar.jsx';
import CapacityNoAllocationCells from './eng/CapacityNoAllocationCells.jsx';
import PlanningTeamCapacityCards from './eng/PlanningTeamCapacityCards.jsx';
import { isTechIssue } from './capacityClassification.mjs';
import { ENG_TASK_LOAD_OUTCOME, useEngSprintData } from './eng/useEngSprintData.js';
import { useWorkEntityNames } from './eng/useWorkEntityNames.js';
import { relatedItemNames } from './eng/RelatedItemsControl.jsx';
import { storyReadinessAnswersAwaited, useStoryReadiness } from './eng/useStoryReadiness.js';
import { storyReadinessStatusMessage, useEngWorkHierarchy } from './eng/useEngWorkHierarchy.js';
import { strictEngBoardMutationProps, strictEngBoardViewProps, useStrictEngBoardOwner, useStrictEngBoardPresentation } from './eng/useStrictEngBoardIntegration.js';
import { useEngStatusTransitions } from './eng/useEngStatusTransitions.js';
import { useEngPriorityTransitions } from './eng/useEngPriorityTransitions.js';
import { useEngProjectTrackTransitions } from './eng/useEngProjectTrackTransitions.js';
import { useEngIssueFieldEdits } from './eng/useEngIssueFieldEdits.js';
import { applyLocalEpicDetailsFieldUpdate } from './eng/engIssueLocalUpdates.js';
import { buildMutationScopeKey, createEngIssueEditState, overlaySnapshot, patchEngIssueList, patchEngLoadedState, projectPlanningOriginals, reorderSettledSnapshot, restorePlanningDisplay, sortLaneForSettledKey, stripPendingOverlays } from './eng/engIssueEditState.js';
import { usePlanningIssueEdits } from './eng/usePlanningIssueEdits.js';
import { navigateToAlertStory } from './eng/alertStoryNavigation.js';
import { STICKY_STACK_SELECTORS, measureStickyBottom, navigateToStoryRequirement } from './eng/alertEpicNavigation.js';
import { PIN_HEIGHT, alertLandingTop, clearCenteredTarget, pinScopeKey } from './eng/alertPin.js';
import { createAlertPanelProps, createAlertPinActions, useAlertPinState } from './eng/useAlertPin.js';
import { useEngAlerts } from './eng/useEngAlerts.js';
import { isStatusTransitionSurfaceEnabled, resolveSubtaskParentStoryKeys } from './eng/engStatusTransitionUtils.js';
import { deriveActiveEngMode, useEngModeState } from './eng/engModeState.js';
import { myTeamReadinessInputs, useMyTeamScopeState } from './myTeam/myTeamModeState.js';
import { useMyTeamShell } from './myTeam/useMyTeamShell.js';
import MyTeamMode from './myTeam/MyTeamMode.jsx';
import { useHeldReadiness } from './myTeam/useHeldReadiness.js';
import { catchUpIssueKeysFor, revealInCatchUp } from './myTeam/attentionActions.js';
import { markMyTeamCohortStale, patchMyTeamCohorts } from './myTeam/cohortPatch.js';
import StatusTransitionMenu from './issues/StatusTransitionMenu.jsx';
import { StatusColourProvider } from './issues/StatusColourContext.jsx';
import PriorityTransitionMenu from './issues/PriorityTransitionMenu.jsx';
import PriorityIcon from './issues/PriorityIcon.jsx';
import ProjectTrackTransitionMenu from './issues/ProjectTrackTransitionMenu.jsx';
import IssuePersonEditor from './issues/IssuePersonEditor.jsx';
import IssueSummaryEditor from './issues/IssueSummaryEditor.jsx';
import IssueTeamEditor from './issues/IssueTeamEditor.jsx';
import StoryPointsEditor from './issues/StoryPointsEditor.jsx';
import { DEFAULT_ENG_STATUS_FILTER, buildEngCatchUpFacetModel, isEngClosedWorkStatus, migrateEngCatchUpFilters, readEngCatchUpFilterState, resolveEngCatchUpFilters } from './eng/engCatchUpFilters.js';
import { PRIORITY_ORDER, getTaskTeamInfo, groupTasksByTeam, matchesEngTaskSearch, resetEngFacetFilters, resetEngFilters, normalizeEngEpicSort, DEFAULT_ENG_EPIC_SORT, sortEpicGroups } from './eng/engTaskUtils.js';
import { createPlanningSelectionHandlers } from './eng/planningSelectionActions.js';
import { readPlanningCapacity, useEngCapacityState, useEngCapacity } from './eng/useEngCapacity.js';
import { usePreviousCapacityCatalogs } from './eng/usePreviousCapacityCatalogs.js';
import { buildPlanningCardTeamIds, getTeamCapacityMeta, isCapacityTotalAvailable } from './eng/planningCapacityUtils.js';
import { buildPlanningSelectionSummary, buildSelectedPlanningTasksList, sumPlanningStoryPoints } from './eng/planningSelectionStats.js';
import { getSprintQuarterLabel } from './stats/excludedCapacityStats.js';
import { PRIORITY_AXIS } from './stats/statsConstants.js';
import { buildPriorityWeightMap } from './stats/priorityWeights.js';
import { buildTeamColorMap, resolveTeamColor } from './stats/statsUtils.js';
import { epicHasExplicitlyEmptySprintValue, issueMatchesSelectedSprint } from './backlogAlertSprintUtils.mjs';
import { getNextExclusiveDropdownState } from './controlDropdownUtils.mjs';
import { getFuturePlanningNeedsStoriesReasonText } from './futurePlanningNeedsStories.mjs';
import { fetchMissingPlanningInfo as requestMissingPlanningInfo, fetchSprints as requestSprints, fetchDependencies as requestDependencies } from './api/engApi.js';
import { updateCapacity } from './api/capacityApi.js';
import { resolveBackendUrl } from './api/backendUrl.js';
import {
    fetchBootstrapConfig,
    completeOnboardingModule as requestCompleteOnboardingModule,
    resetOnboardingModules as requestResetOnboardingModules,
} from './api/configApi.js';
import FirstRunConfigurationContainer from './settings/FirstRunConfigurationContainer.jsx';
import { useSharedConfigSave, useSharedConfigSaveState } from './settings/useSharedConfigSave.js';
import {
    useSettingsAutoOpenEffect,
    useSettingsHotkeyEffect,
    useSettingsModal,
    useSettingsModalState,
    useSettingsTabGuardEffects,
} from './settings/useSettingsModalState.js';
import UnconfiguredWorkspaceNotice from './settings/UnconfiguredWorkspaceNotice.jsx';
import { firstMissingAdminSettingsTab, resolveAdminSettingsGate, useAdminSettingsGate } from './settings/adminSettingsGate.js';
import { buildPendingFirstRunGroupPreferencesDraft } from './settings/firstRunGroupConfiguration.js';
import { useFirstRunConfiguration, useFirstRunConfigurationState } from './settings/useFirstRunConfiguration.js';
import {
    normalizeGroupsConfig,
    resolveInitialGroupId
} from './settings/groupConfigUtils.js';
import { saveSharedExcludedCapacityToggle } from './settings/sharedExcludedCapacityToggle.js';
import {
    useTeamGroupLabelEffects,
    useTeamGroupSearchEffects,
    useTeamGroupSelectionEffect,
    useTeamGroupSettings,
} from './settings/useTeamGroupSettings.js';
import useTeamCatalogLifecycle from './settings/useTeamCatalogLifecycle.js';
import { buildSharedGroupsPayload } from './settings/groupVisibilityUtils.js';
import { ADMIN_SETTINGS_TAB_IDS, DEPARTMENT_SETTINGS_TAB_IDS, effectiveAdminTab } from './settings/settingsTabIds.js';

import { fetchIssuesLookup as requestIssuesLookup } from './api/issuesApi.js';
import { EpmControls } from './epm/EpmControls.jsx';
import { EpmSurfaceControl } from './epm/EpmSurfaceControl.jsx';
import { getScenarioSurfaceAvailability, isEpmScenarioUnavailable } from './epm/epmSurfaceAvailability.mjs';
import { reconcileScenarioTeamSelection, scenarioSelectedTeamKey } from './scenario/scenarioTeamScope.mjs';
import { decideEpmAccessEviction } from './epm/epmAccessEviction.mjs';
import EpmProjectCollapseAllButton from './epm/EpmProjectCollapseAllButton.jsx';
import { EpmView } from './epm/EpmView.jsx';
import EpmSettingsTab from './epm/EpmSettingsTab.jsx';
import DepartmentsSettingsTab from './settings/DepartmentsSettingsTab.jsx';
import { createSettingsDraftReadGuard, useSettingsConfigBaselineRevision } from './settings/settingsConfigReadState.js';
import { useSettingsPermissions } from './settings/useSettingsPermissions.js';
import { createEmptyEpmConfigDraft } from './settings/epmConfigDraft.js';
import { createPerformanceGate } from './eng/loadPerformance.js';
import { normalizeStatus } from './eng/alertRules.js';
import { useJiraFieldPickers } from './settings/useJiraFieldPickers.js';
import { readWorkConfigBootstrap, useWorkConfigurationSettings } from './settings/useWorkConfigurationSettings.js';
import { usePriorityWeightsSettings } from './settings/usePriorityWeightsSettings.js';
import { useJiraProjectCatalogEffects, useJiraProjectSearchEffects, useJiraProjectSettings } from './settings/useJiraProjectSettings.js';
import { useCapacityMappingEffects, useCapacityMappingSettings } from './settings/useCapacityMappingSettings.js';
import {
    useEpmLabelMenuEffects,
    useEpmSavedSubGoalsEffect,
    useEpmSettings,
    useEpmSettingsLoadEffect,
    useEpmSettingsProjectsEffects,
} from './settings/useEpmSettings.js';
import UserConnectionsSettings from './settings/UserConnectionsSettings.jsx';
import { useEpmNavigationState } from './epm/useEpmNavigationState.js';
import { useEpmViewPreference } from './settings/useEpmViewPreference.js';
import { useDashboardFreshness } from './useDashboardFreshness.js';
import DashboardFreshnessStatus from './components/DashboardFreshnessStatus.jsx';
import { analyticsToken, buildPlanningReviewAnalyticsParams, bucketCount, exposeAnalyticsForTests, useDashboardAnalytics } from './analytics/dashboardAnalytics.js';
import { useFirstRunShareGroup, useShareViewApply, useShareViewApplyTerminal, useShareViewHold, useShareViewPlanningTableKey } from './shareView/useShareViewApply.js';
import { useEpmViewData } from './epm/useEpmViewData.js';
import {
    DEFAULT_EPM_PROJECT_SORT,
    flattenEpmRollupBoardsForDependencies,
    getEpmProjectDisplayName,
    getEpmProjectIdentity,
    isEpmProjectsConfigReady,
    normalizeEpmProjectSort,
    shouldUseEpmSprint,
    extractEpmHierarchyNames
} from './epm/epmProjectUtils.mjs';
import {
    PLANNING_SELECTION_MODE_MANUAL,
    buildPlanningScopeKey
} from './planningSelectionState.mjs';
import { buildTeamSelectionScopeKey, loadTeamSelectionState, reconcileTeamSelectionState, resolveTeamSelectionHydrationState, saveTeamSelectionState } from './teamSelectionPersistence.mjs';
import {
    buildTeamDropdownOptions,
    buildTeamOptionsForScope,
    sanitizeSelectedTeamsForScope,
    selectedTeamSelectionsEqual
} from './teamSelectionUtils.mjs';
import { collectJiraExportKeysFromEpmRollupBoards, collectJiraExportKeysFromTasks, normalizeJiraExportKeys, openJiraIssueSearch } from './jiraExportUtils.mjs';

const loadStatsView = createLazyViewLoader({ viewId: 'stats',
    initialLoad: () => import('./stats/StatsPanel.jsx') });
const loadScenarioView = createLazyViewLoader({ viewId: 'scenario',
    initialLoad: () => import('./scenario/ScenarioView.jsx').then(
        module => ({ default: module.ScenarioView })) });
const loadSettingsView = createLazyViewLoader({ viewId: 'settings',
    initialLoad: () => import('./settings/SettingsModalContainer.jsx') });
const loadAdminSettingsView = createLazyViewLoader({ viewId: 'adminSettings',
    initialLoad: () => import('./settings/AdminSettingsContainer.jsx') });
const statsLoadingFallback = <div className="stats-note">Loading Statistics…</div>;
const scenarioLoadingFallback = <div className="stats-note">Loading Scenario…</div>;
const settingsLoadingFallback = <div className="stats-note">Loading Settings…</div>;
const adminSettingsLoadingFallback = <div className="stats-note">Loading Admin settings…</div>;

        const { useState, useEffect, useRef } = React;
        const EMPTY_ARRAY = Object.freeze([]);
        exposeAnalyticsForTests();
        const EMPTY_OBJECT = Object.freeze({});
        const EXCLUDED_CAPACITY_STATS_SOURCE_CONCURRENCY = 3;
        const stableAcceptedConfigValue = (value) => {
            if (Array.isArray(value)) return value.map(stableAcceptedConfigValue);
            if (!value || typeof value !== 'object') return value;
            return Object.fromEntries(Object.keys(value).sort().map(key => [key, stableAcceptedConfigValue(value[key])]));
        };

        // Backend server URL
        const BACKEND_URL = resolveBackendUrl(window);

        function InitiativeIcon({ className = '', size = 14, title = resolveEntityNames(WORK_MODEL_LEGACY).ancestor.toUpperCase() }) {
            const classes = ['initiative-icon', className].filter(Boolean).join(' ');

            return (
                <span className={classes} aria-hidden="true" title={title || undefined}>
                    <svg width={size} height={size} viewBox="0 0 16 16" fill="none">
                        <path
                            d="M8 1.75c-2.35 0-4.25 1.91-4.25 4.25 0 1.51.79 2.89 2.08 3.66.39.23.67.66.67 1.14v.45c0 .41.34.75.75.75h1.5c.41 0 .75-.34.75-.75v-.45c0-.48.28-.91.67-1.14A4.25 4.25 0 0 0 12.25 6c0-2.34-1.9-4.25-4.25-4.25Z"
                            stroke="currentColor"
                            strokeWidth="1.5"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                        />
                        <path
                            d="M6.9 12.7h2.2"
                            stroke="currentColor"
                            strokeWidth="1.5"
                            strokeLinecap="round"
                        />
                        <path
                            d="M7.2 14.25h1.6"
                            stroke="currentColor"
                            strokeWidth="1.5"
                            strokeLinecap="round"
                        />
                    </svg>
                </span>
            );
        }

        function App() {
            const savedPrefsRef = useRef(loadUiPrefs() || {}), sprintCatalogCacheRef = useRef(loadCachedSprintCatalog(savedPrefsRef.current));
            const sprintCatalogInitialStateRef = useRef(createSprintCatalogState({
                displaySnapshot: sprintCatalogCacheRef.current.cachedAt ? sprintCatalogCacheRef.current : null,
                savedSprintId: savedPrefsRef.current.selectedSprint ?? null,
                savedSprintName: savedPrefsRef.current.sprintName || '',
            }));
            const perfEnabled = React.useMemo(
                () => new URLSearchParams(window.location.search).has('perf'),
                []
            );
            const perfCountersRef = useRef({
                renders: 0,
                edgeRequests: 0,
                edgeFrames: 0,
                edgeComputes: 0,
                layoutReads: 0,
                scrollReads: 0,
                laneStacking: 0,
                statsBuild: 0
            });
            const perfLastRef = useRef({ ...perfCountersRef.current });
            const perfStateRef = useRef(null);
            const perfStateCountsRef = useRef({});
            const perfStateLastRef = useRef({});
            if (perfEnabled) {
                perfCountersRef.current.renders += 1;
            }
            const [productTasks, setProductTasks] = useState([]);
            const [techTasks, setTechTasks] = useState([]);
            const [loadedProductTasks, setLoadedProductTasks] = useState([]);
            const [loadedTechTasks, setLoadedTechTasks] = useState([]);
            const [tasksFetched, setTasksFetched] = useState(false);
            const [productTasksLoading, setProductTasksLoading] = useState(false);
            const [techTasksLoading, setTechTasksLoading] = useState(false);
            const [readyToCloseProductTasks, setReadyToCloseProductTasks] = useState([]);
            const [readyToCloseTechTasks, setReadyToCloseTechTasks] = useState([]);
            const [missingPlanningInfoTasks, setMissingPlanningInfoTasks] = useState([]);
            const [productEpicsInScope, setProductEpicsInScope] = useState([]);
            const [techEpicsInScope, setTechEpicsInScope] = useState([]);
            const [readyToCloseProductEpicsInScope, setReadyToCloseProductEpicsInScope] = useState([]);
            const [readyToCloseTechEpicsInScope, setReadyToCloseTechEpicsInScope] = useState([]);
            const [alertScopeTooLargeKey, setAlertScopeTooLargeKey] = useState('');
            const [techLoaded, setTechLoaded] = useState(false);
            const [loading, setLoading] = useState(false);
            const [error, setError] = useState('');
            const [sprintError, setSprintError] = useState('');
            const [serverConnectionError, setServerConnectionError] = useState('');
            const authResumePrincipalRef = useRef(null);
            const connectionRecoveryPrincipalRef = useRef(null);
            const connectionRecoverySnapshotRef = useRef(null);
            const {
                blocksManualRefresh: connectionRecoveryBlocksRefresh,
                clearServerConnectionError,
                consume: consumeConnectionRecovery,
                discardRecovery: discardConnectionRecovery,
                markBootstrapHealthy: markConnectionBootstrapHealthy,
                notice: connectionRecoveryNotice,
                pendingRef: pendingConnectionRecoveryRef,
                perimeterExpired: connectionPerimeterExpired,
                recover: recoverServerConnection,
                releaseOwnership: releaseConnectionRecoveryOwnership,
                reportServerConnectionError,
                scenarioStartedRef: connectionRecoveryScenarioStartedRef,
                setNotice: setConnectionRecoveryNotice,
                setStagedRevision: setConnectionRecoveryStagedRevision,
                setStatus: setConnectionRecoveryStatus,
                stagedRevision: connectionRecoveryStagedRevision,
                status: connectionRecoveryStatus,
                unavailableRef: connectionUnavailableRef,
            } = useConnectionRecovery({
                backendUrl: BACKEND_URL,
                principalRef: connectionRecoveryPrincipalRef,
                snapshotRef: connectionRecoverySnapshotRef,
                setServerConnectionError,
            });
            // The Status and Priority facets replaced the single statusFilter plus the Done and
            // Killed Display toggles; a payload saved before that still has to land somewhere
            // sensible, so the old keys are read once through the §7.4 mapping table.
            const initialEngFilters = savedPrefsRef.current.engStatusFilter !== undefined
                    || savedPrefsRef.current.engPriorityFilter !== undefined
                ? {
                    status: savedPrefsRef.current.engStatusFilter ?? null,
                    priority: savedPrefsRef.current.engPriorityFilter ?? null
                }
                : migrateEngCatchUpFilters(savedPrefsRef.current);
            const [engStatusFilter, setEngStatusFilter] = useState(initialEngFilters.status); const [engPriorityFilter, setEngPriorityFilter] = useState(initialEngFilters.priority); const [engProjectTrackFilter, setEngProjectTrackFilter] = useState(undefined); const savedEngAllocationFilter = Array.isArray(savedPrefsRef.current.engAllocationFilter) ? savedPrefsRef.current.engAllocationFilter : undefined; const [engAllocationFilter, setEngAllocationFilter] = useState(savedEngAllocationFilter);
            const [showTech, setShowTech] = useState(savedPrefsRef.current.showTech ?? true);
            const [showProduct, setShowProduct] = useState(savedPrefsRef.current.showProduct ?? true);
            const savedInitialViewRef = useRef(savedPrefsRef.current.selectedView ?? 'eng');
            const restoredInitialEpmViewRef = useRef(false);
            const [selectedView, setSelectedView] = useState(savedInitialViewRef.current === 'epm' ? 'eng' : savedInitialViewRef.current);
            const [authMode, setAuthMode] = useState('');
            const scenarioState = useScenarioState({ initialLaneMode: savedPrefsRef.current.scenarioLaneMode ?? 'team' });
            const {
                setScenarioLoading,
                setScenarioError,
                setScenarioData,
                scenarioLaneMode,
                setScenarioLaneMode,
                scenarioTimelineRef,
                setScenarioLayout,
                setScenarioCollapsedLanes,
                setScenarioHoverKey,
                setScenarioFlashKey,
                setScenarioScrollTop,
                setScenarioScrollLeft,
                setScenarioViewportHeight,
                setScenarioEpicFocus,
                setScenarioRangeOverride,
                scenarioFocusRestoreRef,
                scenarioSkipAutoCollapseRef,
                scenarioTeamCollapseInitRef,
                scenarioOverrides,
                scenarioDraftMeta,
                scenarioEditMode,
                scenarioEdgeUpdatePendingRef,
                scenarioEdgeFrameRef,
                scenarioScrollFrameRef,
                scenarioResizeFrameRef,
                scenarioPendingScrollRef,
                setScenarioTooltip,
                scenarioTooltipAnchorRef,
                scenarioIssueRefMap,
                setScenarioEdgeRender,
                scenarioRefreshNonceRef,
                scenarioGroupValues,
            } = scenarioState;
            const {
                applyEpmCapabilityConfig, epmAccess, epmCapabilities, epmReadReady: epmHomeReadReady,
                invalidateHomeAvailability: invalidateEpmHomeAvailability, refreshEpmAccess, showEpmNavigation,
            } = useEpmNavigationState({ backendUrl: BACKEND_URL });
            const [sprintName, setSprintName] = useState(savedPrefsRef.current.sprintName || '');
            const selectedSprintRef = useRef(null);
            const planningReviewGuardRef = useRef(null), planningInteractionRef = useRef(false), capacityInteractionRef = useRef(false), planningAutomaticReadRef = useRef(0);
            const [, notifyPlanningInteraction] = useState(0);
            const planningReviewBrowserContextRef = useRef('');
            const [selectedSprint, setSelectedSprint] = useState(null);
            selectedSprintRef.current = selectedSprint; // Server-validated Sprint ID; null when the viewed quarter has no admitted Sprint
            // After promotion the private UI state owns a canonical quarter independent of the nullable physical
            // Sprint; a catalog response may clear the admission but never replaces this intent.
            const [quarterIntent, setQuarterIntentState] = useState(() => {
                const saved = canonicalQuarter(savedPrefsRef.current.selectedQuarter);
                return { quarter: saved, explicit: Boolean(saved) };
            });
            const quarterIntentRef = useRef(quarterIntent);
            quarterIntentRef.current = quarterIntent;
            const setSelectedQuarter = (quarter, { explicit = true } = {}) => {
                const canonical = canonicalQuarter(quarter);
                if (!canonical) return;
                const commit = () => {
                    quarterIntentRef.current = { quarter: canonical, explicit };
                    setQuarterIntentState(quarterIntentRef.current);
                };
                if (canonical !== quarterIntentRef.current.quarter && planningReviewGuardRef.current && !pendingShellAuthResumeRef.current) void planningReviewGuardRef.current(commit);
                else commit();
            };
            const [workBootstrap, setWorkBootstrap] = useState(() => readWorkConfigBootstrap(null));
            const applyWorkBootstrap = next => {
                if (JSON.stringify(workBootstrap) === JSON.stringify(next)) return;
                const quarter = quarterIntentRef.current.quarter || quarterFromSprintName(savedPrefsRef.current.sprintName) || calendarQuarter();
                const namespace = bootstrap => {
                    const summary = bootstrap.promoted ? configurationForQuarter(bootstrap.summaries, quarter) : null;
                    return summary && normalizeWorkModel(summary.model) !== 'legacy' ? summary.id : null;
                };
                const commit = () => setWorkBootstrap(next);
                if (namespace(next) !== namespace(workBootstrap) && planningReviewGuardRef.current && !pendingShellAuthResumeRef.current) void planningReviewGuardRef.current(commit);
                else commit();
            };
            const [observedQuarters, setObservedQuarters] = useState({});
            // Numbers-only per-source read diagnostics from the last catalog answer, by configuration id.
            const [catalogDiagnostics, setCatalogDiagnostics] = useState({});
            const [epmProjectSearch, setEpmProjectSearch] = useState('');
            const [epmProjectSort, setEpmProjectSort] = useState(normalizeEpmProjectSort(savedPrefsRef.current.epmProjectSort || DEFAULT_EPM_PROJECT_SORT));
            const [engEpicSort, setEngEpicSort] = useState(
                normalizeEngEpicSort(savedPrefsRef.current.engEpicSort || DEFAULT_ENG_EPIC_SORT)
            );
            const handleEngEpicSortChange = (value) => {
                setEngEpicSort(value);
                trackSortChanged('eng_epics', value, { feature_name: 'eng', source_surface: 'eng' });
            };
            const [showEpmProjectDropdown, setShowEpmProjectDropdown] = useState(false);
            const epmProjectDropdownRefs = useRef({ main: null, compact: null });
            const [showEpmSubGoalFilterDropdown, setShowEpmSubGoalFilterDropdown] = useState(false);
            const epmSubGoalFilterDropdownRefs = useRef({ main: null, compact: null });
            const [showEpmSortDropdown, setShowEpmSortDropdown] = useState(false);
            const epmSortDropdownRefs = useRef({ main: null, compact: null });
            const {
                adminSettingsTab,
                departmentSettingsTab,
                groupManageButtonRef,
                groupManageTab,
                groupTestMessage,
                groupTesting,
                setAdminSettingsTab,
                setDepartmentSettingsTab,
                setGroupManageTab,
                setGroupTestMessage,
                setGroupTesting,
                setShowGroupDiscardConfirm,
                setShowGroupListMobile,
                setShowGroupManage,
                showGroupDiscardConfirm,
                showGroupListMobile,
                showGroupManage,
            } = useSettingsModalState();
            const [sprintCatalogState, setSprintCatalogState] = useState(sprintCatalogInitialStateRef.current);
            const sprintCatalogControllerRef = useRef(null);
            const sprintCatalogPersistedValidationRef = useRef('');
            const staleCatalogReportedRef = useRef('');
            if (!sprintCatalogControllerRef.current) {
                sprintCatalogControllerRef.current = createSprintCatalogController({
                    initialState: sprintCatalogInitialStateRef.current,
                    read: async ({ context, forceRefresh, completionAttemptId, catalogIdentity, signal, automatic }) => {
                        const response = await requestSprints(BACKEND_URL, {
                            context,
                            forceRefresh,
                            completionAttemptId,
                            catalogIdentity,
                            signal,
                        }).catch(err => {
                            if (!automatic) reportServerConnectionError(err);
                            throw err;
                        });
                        markConnectionBootstrapHealthy('sprints');
                        // An abort that lands mid-body is a timed-out read, not an empty catalog.
                        const body = await response.json().catch(error => { if (signal?.aborted) throw error; return {}; });
                        if (Array.isArray(body.sources)) {
                            const next = Object.fromEntries(body.sources.filter(item => item?.configurationId && item.diagnostics).map(item => [item.configurationId, item.diagnostics]));
                            setCatalogDiagnostics(previous => ({ ...previous, ...next }));
                        }
                        return { httpStatus: response.status, ...body };
                    },
                    onState: nextState => {
                        setSprintCatalogState(nextState);
                        const applyCatalogSelection = () => {
                            const current = sprintCatalogControllerRef.current.getState();
                            if (current.authority === 'auth_locked') return;
                            const sprints = current.authority === 'validated' ? current.validatedSnapshot?.sprints || [] : [];
                            if (current.selectionPreserved) { const held = sprints.find(sprint => String(sprint.id) === String(selectedSprintRef.current)); if (held) setSprintName(held.name); return; }
                            const scope = sprintScopeOf(current);
                            const chosenId = scope ? selectSprintForScope(sprints, selectedSprintRef.current ?? current.selectedSprintId, scope) : null;
                            const selected = scope
                                ? sprints.find(sprint => String(sprint.id) === String(chosenId))
                                : sprints.find(sprint => String(sprint.id) === String(selectedSprintRef.current))
                                    || sprints.find(sprint => String(sprint.id) === String(current.selectedSprintId));
                            setSelectedSprint(selected?.id ?? null);
                            if (selected) {
                                setSprintName(selected.name);
                                // An unprompted default follows the Sprint it admitted; an explicit quarter never does.
                                const admittedQuarter = quarterFromSprintName(selected.name);
                                if (scope && !scope.explicit && admittedQuarter && admittedQuarter !== quarterIntentRef.current.quarter && admittedQuarter !== scope.quarter) setSelectedQuarter(admittedQuarter, { explicit: false });
                            } else if (scope) setSprintName(quarterIntentRef.current.quarter || scope.quarter);
                        };
                        const snapshot = nextState.validatedSnapshot;
                        if (nextState.authority === 'validated' && snapshot) {
                            const selected = snapshot.sprints.find(sprint => String(sprint.id) === String(selectedSprintRef.current))
                                || snapshot.sprints.find(sprint => String(sprint.id) === String(nextState.selectedSprintId));
                            const nextId = nextState.context
                                ? selectSprintForScope(snapshot.sprints, selectedSprintRef.current ?? nextState.selectedSprintId, sprintScopeOf(nextState))
                                : selected?.id ?? null;
                            if (nextState.context) {
                                const observedKey = catalogContextKey(nextState.context);
                                const observed = [...new Set(snapshot.sprints.map(sprint => quarterFromSprintName(sprint.name)).filter(Boolean))].sort();
                                setObservedQuarters(previous => (JSON.stringify(previous[observedKey]) === JSON.stringify(observed) ? previous : { ...previous, [observedKey]: observed }));
                            }
                            if (nextState.selectionPreserved) applyCatalogSelection();
                            else if (String(selectedSprintRef.current) !== String(nextId) && planningReviewGuardRef.current) void planningReviewGuardRef.current(applyCatalogSelection);
                            else applyCatalogSelection();
                            const validationKey = sprintCatalogValidationKey(snapshot);
                            if (validationKey && validationKey !== sprintCatalogPersistedValidationRef.current) {
                                sprintCatalogPersistedValidationRef.current = validationKey;
                                sprintCatalogCacheRef.current = {
                                    version: 2,
                                    identity: snapshot.identity,
                                    cachedAt: Date.now(),
                                    validatedAt: snapshot.validatedAt,
                                    catalogVersion: snapshot.catalogVersion,
                                    sprints: snapshot.sprints,
                                };
                                savedPrefsRef.current = { ...(loadUiPrefs() || {}), sprintCatalog: sprintCatalogCacheRef.current };
                                saveUiPrefs(savedPrefsRef.current);
                            }
                        } else if (nextState.authority !== 'auth_locked') {
                            if (nextState.selectionPreserved) applyCatalogSelection();
                            else if (selectedSprintRef.current !== null && planningReviewGuardRef.current) void planningReviewGuardRef.current(applyCatalogSelection);
                            else applyCatalogSelection();
                        }
                        if (['configuration_required', 'configuration_incomplete'].includes(nextState.errorReason)) {
                            setSprintError(''); // the scoped quarter notice names the missing setup
                        } else if (nextState.errorReason === 'sprint_catalog_mismatch' || nextState.errorReason === 'configuration_scope_changed') {
                            setSprintError('Sprint catalog is unavailable. Retry.');
                            // The catalog answered for a newer revision than the held summaries: re-read the app configuration once
                            // per held context, which re-reads the catalog under the new revision.
                            const heldKey = contextKey(nextState.context);
                            if (nextState.errorReason === 'configuration_scope_changed' && staleCatalogReportedRef.current !== heldKey) {
                                staleCatalogReportedRef.current = heldKey;
                                reportWorkContextStale();
                            }
                        } else if (nextState.errorReason === 'sprint_board_required') {
                            setSprintError('Choose a Jira source Board in Settings.');
                        } else if (nextState.errorReason === 'catalog_identity_changed') {
                            setSprintError('Sprint catalog is unavailable. Retry.');
                        } else if (nextState.status === 'exhausted') {
                            setSprintError('Sprint refresh is taking longer than expected. Retry.');
                        } else if (nextState.status === 'error') {
                            setSprintError(nextState.validatedSnapshot
                                ? 'Sprint refresh failed. Retry.'
                                : 'Sprint catalog is unavailable. Retry.');
                        } else {
                            setSprintError('');
                        }
                    },
                });
            }
            const availableSprints = sprintCatalogState.availableSprints;
            const catalogAcquiring = sprintCatalogState.status === 'loading'
                || (sprintCatalogState.status === 'unknown' && sprintCatalogState.authority !== 'validated');
            const sprintsLoading = catalogAcquiring && !sprintCatalogState.selectionPreserved;
            // Quarter-first selection (after promotion only): quarter -> configuration -> optional physical Sprint.
            const quarterMode = workBootstrap.promoted && workBootstrap.summaries.length > 0;
            const defaultQuarterRef = useRef(quarterFromSprintName(savedPrefsRef.current.sprintName) || calendarQuarter());
            const selectedQuarter = quarterIntent.quarter;
            const activeQuarter = quarterMode ? (selectedQuarter || defaultQuarterRef.current) : null;
            const myTeamSprintValue = activeQuarter ?? quarterFromSprintName(sprintName); // My Team (#311): null for a legacy name
            const activeConfiguration = quarterMode ? configurationForQuarter(workBootstrap.summaries, activeQuarter) : null;
            const workContextCandidate = quarterMode ? buildConfigurationContext(activeConfiguration, activeQuarter) : null;
            const workContextKey = contextKey(workContextCandidate);
            const workContext = React.useMemo(() => workContextCandidate, [workContextKey]);
            const { states: siblingQuarterStates, rows: siblingSprints, settled: siblingsSettled } = useSiblingQuarterStates({ summaries: workBootstrap.summaries, currentContext: workContext, read: context => requestSprints(BACKEND_URL, { context }) });
            const resolvePreviousCapacitySprint = usePreviousCapacityCatalogs({ backendUrl: BACKEND_URL, summaries: workBootstrap.summaries, currentContext: workContext, currentSprints: availableSprints, browserContextId: sprintCatalogState.browserContextId });
            // The model comes from the viewed quarter's configuration summary. Unpromoted, flag-off and Legacy-era quarters
            // are `legacy`: every consumer below then behaves exactly as before the quarterly configurations existed.
            const workModel = quarterMode ? normalizeWorkModel(activeConfiguration?.model) : normalizeWorkModel(null);
            const combinedWorkModel = isCombinedWorkModel(workModel);
            // A Sprint committed outside the selector (shareable link apply) carries its own quarter.
            const selectedSprintQuarter = quarterMode && selectedSprint !== null
                ? quarterFromSprintName((availableSprints || []).find(sprint => String(sprint.id) === String(selectedSprint))?.name) : null;
            React.useEffect(() => {
                if (selectedSprintQuarter && selectedSprintQuarter !== activeQuarter) setSelectedQuarter(selectedSprintQuarter);
            }, [selectedSprintQuarter, activeQuarter]);
            React.useEffect(() => {
                setActiveWorkContext(workContext);
                sprintCatalogControllerRef.current.setContext(workContext, { explicit: quarterIntent.explicit, selectedSprintId: selectedSprintRef.current });
            }, [workContextKey, quarterIntent.explicit]);
            // The combined model has no Tech request, so nothing is ever "waiting" for it.
            React.useEffect(() => { if (combinedWorkModel) setTechLoaded(true); }, [combinedWorkModel, selectedSprint]);
            // A write rejected as `configuration_scope_changed` re-reads the configuration summaries. The rejected draft stays
            // where it is; nothing replays the write, and no Settings navigation happens.
            const [workContextStaleNonce, setWorkContextStaleNonce] = useState(0);
            React.useEffect(() => onWorkContextStale(() => setWorkContextStaleNonce(value => value + 1)), []);
            React.useEffect(() => {
                if (workContextStaleNonce === 0) return;
                void Promise.resolve(loadConfig({ preserveEpmDraft: true })).catch(() => {});
            }, [workContextStaleNonce]);
            const [boardView, setBoardView] = useState(null);
            // Session-scoped, separate from Catch Up's engStatusFilter/engPriorityFilter (D19).
            const [engBoardFilterSelection, setEngBoardFilterSelection] = useState({});
            const [activeGroupId, setActiveGroupId] = useState(savedPrefsRef.current.activeGroupId ?? null);
            const [showGroupDropdown, setShowGroupDropdown] = useState(false);
            const [groupDropdownQuery, setGroupDropdownQuery] = useState('');
            const groupDropdownRefs = useRef({ main: null, compact: null });
            const [groupDraftError, setGroupDraftError] = useState('');
            const [settingsSaveError, setSettingsSaveError] = useState('');
            const {
                dispatchFirstRunConfigurationSession,
                firstRunConfigurationActive,
                firstRunConfigurationSession,
                firstRunConfigurationTargetGroupId,
                firstRunSetupChoice,
                pendingFirstRunConfigurationRef,
                pendingFirstRunGroupPreferencesRef,
                setFirstRunConfigurationTargetGroupId,
                setFirstRunSetupChoice,
            } = useFirstRunConfigurationState();
            const {
                acceptedBoardConfigRef,
                boardConfigReadGenerationRef,
                boardConfigSaveReadFenceRef,
                commitSharedConfigRevision,
                setSharedConfigReady,
                setSharedConfigRevision,
                setWorkspaceConfigConflict,
                settingsDraftSnapshotRef,
                sharedConfigReady,
                sharedConfigRevision,
                sharedConfigRevisionRef,
                workspaceConfigConflict,
            } = useSharedConfigSaveState();
            const [groupSaving, setGroupSaving] = useState(false);
            const [showTechnicalFieldIds, setShowTechnicalFieldIds] = useState(false);
            const [mappingHoverKey, setMappingHoverKey] = useState(null);
            const {
                adminAccess,
                adminAccessAvailable,
                adminUserManagementAvailable,
                applyBootstrapPermissions,
                applySavePermissions,
                canEditEpmConfiguration,
                canEditSharedConfiguration,
                performanceAdminAvailable,
                preferredSettingsTab,
                setPerformanceAdminAvailable,
                userCanEditSettings,
            } = useSettingsPermissions({
                BACKEND_URL,
                groupManageTab,
                showGroupManage,
            });
            const performanceGate = React.useMemo(createPerformanceGate, []);
            const activePerformanceLoadRef = useRef(null);
            const [performanceLoadRevision, setPerformanceLoadRevision] = useState(0);
            const [adminSettingsGate, applyAdminSettingsGateConfig, setAdminSettingsGate] = useAdminSettingsGate({ canEditSettings: canEditSharedConfiguration, openSettings: tab => openGroupManage(tab) });
            const {
                baselineRevision: settingsConfigBaselineRevision,
                acceptBaseline: acceptSettingsConfigBaseline,
            } = useSettingsConfigBaselineRevision();
            const {
                priorityWeightsDraft,
                setPriorityWeightsDraft,
                priorityWeightsSource,
                effectivePriorityWeightsRows,
                isPriorityWeightsDirty,
                priorityWeightsValidationError,
                priorityWeightsSum,
                loadPriorityWeightsConfig,
                savePriorityWeightsConfig,
                updatePriorityWeightDraft,
                resetPriorityWeightsDraft,
                applyLoaded: applyPriorityWeightsLoaded,
                draftSnapshot: priorityWeightsDraftSnapshot,
            } = usePriorityWeightsSettings({
                BACKEND_URL,
                acceptSettingsConfigBaseline,
                clearServerConnectionError,
                commitSharedConfigRevision,
                reportServerConnectionError,
                settingsConfigBaselineRevision,
                settingsDraftSnapshotRef,
                sharedConfigRevisionRef,
            });
            const {
                jiraProjects,
                loadingProjects,
                projectSearchQuery,
                setProjectSearchQuery,
                setProjectSearchRemoteResults,
                projectSearchRemoteLoading,
                setProjectSearchRemoteLoading,
                projectSearchOpen,
                setProjectSearchOpen,
                projectSearchIndex,
                setProjectSearchIndex,
                selectedProjectsDraft,
                setSelectedProjectsDraft,
                savedSelectedProjects,
                projectSearchInputRef,
                setBoardSearchRemoteResults,
                boardSearchRemoteLoading,
                setBoardSearchRemoteLoading,
                boardIdDraft,
                setBoardIdDraft,
                savedBoardId,
                boardNameDraft,
                setBoardNameDraft,
                boardSearchQuery,
                setBoardSearchQuery,
                boardSearchOpen,
                setBoardSearchOpen,
                boardSearchIndex,
                setBoardSearchIndex,
                boardSearchInputRef,
                jiraFields,
                loadingFields,
                issueTypesDraft,
                setIssueTypesDraft,
                issueTypeSearchQuery,
                setIssueTypeSearchQuery,
                issueTypeSearchOpen,
                setIssueTypeSearchOpen,
                issueTypeSearchIndex,
                setIssueTypeSearchIndex,
                issueTypeSearchInputRef,
                isProjectsDraftDirty,
                isBoardConfigDirty,
                isIssueTypesDraftDirty,
                boardSearchResults,
                projectSearchResults,
                issueTypeSearchResults,
                fetchJiraProjects,
                loadSelectedProjects,
                loadBoardConfig,
                saveBoardConfig,
                addProjectSelection,
                clearBoardSelection,
                removeProjectSelection,
                handleProjectSearchKeyDown,
                handleBoardSearchKeyDown,
                resolveProjectName,
                saveProjectSelection,
                loadIssueTypesConfig,
                saveIssueTypesConfig,
                fetchAvailableIssueTypes,
                addIssueType,
                removeIssueType,
                handleIssueTypeSearchKeyDown,
                fetchJiraFields,
                applyProjectsAndBoardLoaded: applyJiraProjectsAndBoardLoaded,
                applyIssueTypesLoaded: applyJiraIssueTypesLoaded,
                draftSnapshot: jiraProjectsDraftSnapshot,
            } = useJiraProjectSettings({
                BACKEND_URL,
                acceptSettingsConfigBaseline,
                boardConfigReadGenerationRef,
                boardConfigSaveReadFenceRef,
                clearServerConnectionError,
                commitSharedConfigRevision,
                reportServerConnectionError,
                setGroupDraftError,
                setGroupSaving,
                settingsConfigBaselineRevision,
                settingsDraftSnapshotRef,
                sharedConfigRevisionRef,
            });
            const [missingInfoEpics, setMissingInfoEpics] = useState([]);
            const [backlogProductEpics, setBacklogProductEpics] = useState([]);
            const [backlogTechEpics, setBacklogTechEpics] = useState([]);
            const techProjectKeys = React.useMemo(() => {
                const keys = new Set();
                for (const p of savedSelectedProjects) {
                    if (p.type === 'tech') keys.add(String(p.key).trim().toUpperCase());
                }
                // Fallback: if no config, use TECH prefix heuristic
                if (keys.size === 0) keys.add('TECH');
                return keys;
            }, [savedSelectedProjects]);
            const {
                capacityProjectDraft,
                setCapacityProjectDraft,
                capacityFieldIdDraft,
                setCapacityFieldIdDraft,
                capacityFieldNameDraft,
                setCapacityFieldNameDraft,
                capacityProjectSearchQuery,
                setCapacityProjectSearchQuery,
                capacityProjectSearchOpen,
                setCapacityProjectSearchOpen,
                capacityProjectSearchIndex,
                setCapacityProjectSearchIndex,
                capacityProjectSearchInputRef,
                capacityFieldSearchQuery,
                setCapacityFieldSearchQuery,
                capacityFieldSearchOpen,
                setCapacityFieldSearchOpen,
                capacityFieldSearchIndex,
                setCapacityFieldSearchIndex,
                capacityFieldSearchInputRef,
                isCapacityDraftDirty,
                loadCapacityConfig,
                saveCapacityConfig,
                resolveCapacityProjectName,
                capacityProjectSearchResults,
                handleCapacityProjectSearchKeyDown,
                capacityFieldSearchResults,
                capacityFieldSearchHidden,
                handleCapacityFieldSearchKeyDown,
                applyLoaded: applyCapacityLoaded,
                draftSnapshot: capacityDraftSnapshot,
            } = useCapacityMappingSettings({
                BACKEND_URL,
                acceptSettingsConfigBaseline,
                authMode,
                commitSharedConfigRevision,
                jiraFields,
                jiraProjects,
                settingsConfigBaselineRevision,
                settingsDraftSnapshotRef,
                sharedConfigRevisionRef,
            });
            const {
                sprintFieldIdDraft, setSprintFieldIdDraft, sprintFieldNameDraft, setSprintFieldNameDraft,
                sprintFieldSearchQuery, setSprintFieldSearchQuery, sprintFieldSearchOpen, setSprintFieldSearchOpen,
                sprintFieldSearchIndex, setSprintFieldSearchIndex, sprintFieldSearchInputRef, sprintFieldSearchResults, sprintFieldSearchHidden,
                handleSprintFieldSearchKeyDown, isSprintFieldDirty, saveSprintFieldConfig,
                parentNameFieldIdDraft, setParentNameFieldIdDraft, parentNameFieldNameDraft, setParentNameFieldNameDraft,
                parentNameFieldSearchQuery, setParentNameFieldSearchQuery, parentNameFieldSearchOpen, setParentNameFieldSearchOpen,
                parentNameFieldSearchIndex, setParentNameFieldSearchIndex, parentNameFieldSearchInputRef, parentNameFieldSearchResults, parentNameFieldSearchHidden,
                handleParentNameFieldSearchKeyDown, isParentNameFieldDirty, saveParentNameFieldConfig,
                storyPointsFieldIdDraft, setStoryPointsFieldIdDraft, storyPointsFieldNameDraft, setStoryPointsFieldNameDraft,
                storyPointsFieldSearchQuery, setStoryPointsFieldSearchQuery, storyPointsFieldSearchOpen, setStoryPointsFieldSearchOpen,
                storyPointsFieldSearchIndex, setStoryPointsFieldSearchIndex, storyPointsFieldSearchInputRef, storyPointsFieldSearchResults, storyPointsFieldSearchHidden,
                handleStoryPointsFieldSearchKeyDown, isStoryPointsFieldDirty, saveStoryPointsFieldConfig,
                teamFieldIdDraft, setTeamFieldIdDraft, teamFieldNameDraft, setTeamFieldNameDraft,
                teamFieldSearchQuery, setTeamFieldSearchQuery, teamFieldSearchOpen, setTeamFieldSearchOpen,
                teamFieldSearchIndex, setTeamFieldSearchIndex, teamFieldSearchInputRef, teamFieldSearchResults, teamFieldSearchHidden,
                handleTeamFieldSearchKeyDown, isTeamFieldDirty, saveTeamFieldConfig,
                deliveryOwnerFieldIdDraft, setDeliveryOwnerFieldIdDraft, deliveryOwnerFieldNameDraft, setDeliveryOwnerFieldNameDraft,
                deliveryOwnerFieldSearchQuery, setDeliveryOwnerFieldSearchQuery, deliveryOwnerFieldSearchOpen, setDeliveryOwnerFieldSearchOpen,
                deliveryOwnerFieldSearchIndex, setDeliveryOwnerFieldSearchIndex, deliveryOwnerFieldSearchInputRef, deliveryOwnerFieldSearchResults, deliveryOwnerFieldSearchHidden,
                handleDeliveryOwnerFieldSearchKeyDown, isDeliveryOwnerFieldDirty, saveDeliveryOwnerFieldConfig,
                loadAllFieldConfigs, seedSharedFieldConfigs, anyFieldConfigDirty, dirtyFieldConfigCount,
            } = useJiraFieldPickers({ backendUrl: BACKEND_URL, jiraFields });
            settingsDraftSnapshotRef.current = {
                projects: jiraProjectsDraftSnapshot.projects,
                board: jiraProjectsDraftSnapshot.board,
                capacity: capacityDraftSnapshot,
                priorityWeights: priorityWeightsDraftSnapshot,
                issueTypes: jiraProjectsDraftSnapshot.issueTypes,
                sprintField: JSON.stringify({ fieldId: sprintFieldIdDraft, fieldName: sprintFieldNameDraft }),
                parentNameField: JSON.stringify({ fieldId: parentNameFieldIdDraft, fieldName: parentNameFieldNameDraft }),
                storyPointsField: JSON.stringify({ fieldId: storyPointsFieldIdDraft, fieldName: storyPointsFieldNameDraft }),
                teamField: JSON.stringify({ fieldId: teamFieldIdDraft, fieldName: teamFieldNameDraft }),
                deliveryOwnerField: JSON.stringify({ fieldId: deliveryOwnerFieldIdDraft, fieldName: deliveryOwnerFieldNameDraft }),
            };
            const pageLoadRefreshRef = useRef(false);
            const [jiraUrl, setJiraUrl] = useState('');
            const planningReviewActionRef = useRef(null);
            const planningReviewController = React.useMemo(() => createPlanningSprintReviewController({
                backendUrl: BACKEND_URL, onReviewAction: (action, params) => planningReviewActionRef.current?.(action, params),
            }), []);
            const planningReviewState = React.useSyncExternalStore(planningReviewController.subscribe, planningReviewController.getState, planningReviewController.getState);
            const selectedTasks = planningReviewController.getSelectedTasks();
            const planningSelectionMode = PLANNING_SELECTION_MODE_MANUAL;
            const canUndoPlanningSelection = Boolean(planningReviewState.canUndoInclusion);
            const [showPlanning, setShowPlanning] = useState(savedPrefsRef.current.showPlanning ?? false);
            const [planningToolbarHost, setPlanningToolbarHost] = useState(null);
            const [planningPanelExpanded, setPlanningPanelExpanded] = useState(null);
            // Planned Teams Effort is a one-line strip in Planning Table view until the user expands it (List always shows the full panel).
            const [teamsEffortExpanded, setTeamsEffortExpanded] = useState(savedPrefsRef.current.planningTeamsEffortExpanded === true);
            const [showStats, setShowStats] = useState(savedPrefsRef.current.showStats ?? false);
            // EPM Projects/Scenario surface: never persisted, so a reload opens Projects.
            const [epmSurface, setEpmSurface] = useState('projects');
            const scenarioSurfaceActive = selectedView === 'epm' && epmSurface === 'scenario';
            const [showBoard, setShowBoard] = useState(savedPrefsRef.current.showBoard ?? false);
            const [showMyTeam, setShowMyTeam] = useState(savedPrefsRef.current.showMyTeam === true);
            const myTeamScope = useMyTeamScopeState();
            const [boardAllWorkAvailable, setBoardAllWorkAvailable] = useState(null);
            const [boardBootstrapStatus, setBoardBootstrapStatus] = useState('loading');
            const [boardStrictScope, setBoardStrictScope] = useState('');
            const [showDependencies, setShowDependencies] = useState(true);
            const [searchQuery, setSearchQuery] = useState(savedPrefsRef.current.searchQuery ?? '');
            const [searchInput, setSearchInput] = useState(savedPrefsRef.current.searchQuery ?? ''); const [searchFocused, setSearchFocused] = useState(false);
            const normalizeSelectedTeams = (value) => {
                if (Array.isArray(value)) {
                    return value.length ? value : ['all'];
                }
                if (typeof value === 'string' && value.trim()) {
                    return [value];
                }
                return ['all'];
            };
            const [selectedTeams, setSelectedTeams] = useState(
                normalizeSelectedTeams(savedPrefsRef.current.selectedTeams ?? savedPrefsRef.current.selectedTeam ?? 'all')
            );
            const [epicDetails, setEpicDetails] = useState({});
            const [groupByInitiativeChoice, setGroupByInitiativeChoice] = useState(
                savedPrefsRef.current.groupByInitiativeChoice ?? null
            );
            const headerRef = useRef(null);
            const alertStackRef = useRef({});
            const compactHeaderRef = useRef(null);
            const [compactHeaderOffset, setCompactHeaderOffset] = useState(0);
            const [compactStickyVisible, setCompactStickyVisible] = useState(false);
            const [planningOffset, setPlanningOffset] = useState(0);
            const [filterBarHeight, setFilterBarHeight] = useState(0);
            const [isPlanningStuck, setIsPlanningStuck] = useState(false);
            const planningPanelRef = useRef(null);
            const planningHydratedScopeRef = useRef('');
            const authResumeSnapshotRef = useRef(null);
            const authResumeTeamsRef = useRef([]), authResumeCapturedRef = useRef(false);
            const {
                pendingShellAuthResumeRef, pendingPlanningAuthResumeRef, planningRecoveryRestoringRef,
                authResumeShellSettledRef, planningAuthResumeLoadRef,
                planningRecoveryError, setPlanningRecoveryError, authResumeStagedRevision, setAuthResumeStagedRevision,
                planningAuthResumeLoadRevision, setPlanningAuthResumeLoadRevision,
                clearAuthResumeWhenSettled, stageAuthResume, restorePlanningRecovery,
            } = usePlanningAuthResumeRecovery();
            const teamSelectionHydratedScopeRef = useRef('');
            const teamSelectionHydratedSelectionRef = useRef(null); const teamSelectionCarryForwardRef = useRef(null);
            const teamSelectionSkipPersistScopeRef = useRef('');
            const freshness = useDashboardFreshness({ bootstrapReady: sharedConfigReady && acceptedBoardConfigRef.current, terminalAuth: Boolean(readPendingAuthenticationRequired()), connectionOwned: connectionRecoveryBlocksRefresh || connectionUnavailableRef.current });
            const resolveStatsView = (value) => (value === 'teams' || value === 'priority' || value === 'burnout' || value === 'cohort' || value === 'excludedCapacity' || value === 'monoCrossShare' || value === 'projectTrack') ? value : 'teams';
            const resolveStatsGraphMode = (value) => (value === 'weighted' || value === 'absolute') ? value : 'weighted';
            const resolveBurndownMetric = (value) => (value === 'issueCount' || value === 'storyPoints') ? value : 'storyPoints';
            const resolveCohortGroupBy = (value) => (value === 'month' || value === 'quarter') ? value : 'quarter';
            const stats = useStatsState({ savedPrefsRef, resolveStatsView, resolveStatsGraphMode, resolveBurndownMetric, resolveCohortGroupBy });
            const {
                statsView, setStatsView, statsGraphMode, setStatsGraphMode, burnoutData, setBurnoutData, burnoutLoading, setBurnoutLoading,
                burnoutError, setBurnoutError, burnoutAssigneeFilter, setBurnoutAssigneeFilter, burndownMetric, setBurndownMetric, cohortData,
                setCohortData, cohortLoading, setCohortLoading, cohortError, setCohortError, cohortStartQuarter, setCohortStartQuarter,
                cohortEndQuarter, setCohortEndQuarter, cohortMode, setCohortMode, cohortClosedStartQuarter, setCohortClosedStartQuarter,
                cohortClosedEndQuarter, setCohortClosedEndQuarter, cohortLastN, setCohortLastN, cohortGroupBy, setCohortGroupBy, cohortProjectFilter,
                setCohortProjectFilter, cohortExcludeAdHoc, setCohortExcludeAdHoc, cohortExcludeCapacity, setCohortExcludeCapacity,
                cohortStatusToggles, setCohortStatusToggles, cohortSelectedRow, setCohortSelectedRow, setExcludedCapacityData,
                excludedCapacityLoading, setExcludedCapacityLoading, setExcludedCapacityError, excludedCapacityStartSprintId,
                setExcludedCapacityStartSprintId, excludedCapacityEndSprintId, setExcludedCapacityEndSprintId, excludedCapacitySelectedEpicKeys,
                excludedCapacityChartMode, excludedCapacityMetric, setExcludedCapacityRefreshNonce, setIssuePeopleStatsRevision,
                projectTrackCapacitySide, projectTrackMode, projectTrackExcludeAdHoc, projectTrackExcludeExcludedCapacity, burnoutTaskFilter,
                setBurnoutTaskFilter, burnoutCacheRef, cohortCacheRef, excludedCapacityCacheRef, excludedCapacityForceRefreshRef
            } = stats;
            const isStatsSourceOnlyStatsView = showStats && (statsView === 'excludedCapacity' || statsView === 'monoCrossShare' || statsView === 'projectTrack');
            const isCatchUpMode = selectedView === 'eng' && !showPlanning && !showStats && !showBoard && !showMyTeam;
            const isEpicRefreshMode = selectedView === 'eng' && !showStats && !showBoard && !showMyTeam;
            const boardScopeRequested = selectedView === 'eng' && showBoard && ['component', 'allocation', 'all_work'].includes(boardStrictScope)
                && adminSettingsGate.status !== 'missing';
            useEffect(() => { if (selectedView !== 'eng' || !showBoard) setBoardStrictScope(''); else if ((boardStrictScope === 'component' && combinedWorkModel) || (boardStrictScope === 'allocation' && !combinedWorkModel)) { setBoardStrictScope(''); setSprintError('This Board scope is unavailable for the viewed quarter. Choose a Sprint or the available Board scope.'); } }, [selectedView, showBoard, combinedWorkModel, boardStrictScope]);
            const [showTeamDropdown, setShowTeamDropdown] = useState(false);
            const [teamDropdownQuery, setTeamDropdownQuery] = useState('');
            const teamDropdownRefs = useRef({ main: null, compact: null });
            const [sprintSearch, setSprintSearch] = useState('');
            const [showSprintDropdown, setShowSprintDropdown] = useState(false);
            const [sprintActiveOptionIndex, setSprintActiveOptionIndex] = useState(0);
            const sprintDropdownRefs = useRef({ main: null, compact: null });
            const sprintTriggerRefs = useRef({ main: null, compact: null });
            const sprintSelectorOriginRef = useRef(null);
            const boardScopeRetryRef = useRef(null);
            const [capacityEnabled, setCapacityEnabled] = useState(false);
            const {
                capacityState, setCapacityState, capacityStateRef, capacityLoading,
                setCapacityLoading, capacityReadRevision, setCapacityReadRevision, capacityReadError,
                setCapacityReadError, capacityDataStale, setCapacityDataStale, capacityReadModelRef,
                capacityRefreshNonce, setCapacityRefreshNonce, capacityReadGenerationRef, capacityReadAbortRef,
                activeCapacityScopeRef, capacityScopeHoldRef, capacityScopePinRef, capacityScopeKeyRef, capacityReadGuardRef, activeCapacityTeamsRef,
            } = useEngCapacityState();
            const searchInputRef = useRef(null);


            const [dependencyData, setDependencyData] = useState({}), [dependencyRefreshNonce, setDependencyRefreshNonce] = useState(0), [dependencyIncomplete, setDependencyIncomplete] = useState(false);
            const [dependencyFocus, setDependencyFocus] = useState(null);
            const [dependencyHover, setDependencyHover] = useState(null);
            const [dependencyLookupCache, setDependencyLookupCache] = useState({});
            const [dependencyLookupLoading, setDependencyLookupLoading] = useState(false);
            const [hideExcludedStats, setHideExcludedStats] = useState(savedPrefsRef.current.hideExcludedStats ?? true);
            const [showMissingAlert, setShowMissingAlert] = useState(savedPrefsRef.current.showMissingAlert ?? true);
            const [showBlockedAlert, setShowBlockedAlert] = useState(savedPrefsRef.current.showBlockedAlert ?? true);
            const [showPostponedAlert, setShowPostponedAlert] = useState(savedPrefsRef.current.showPostponedAlert ?? true);
            const [showBacklogAlert, setShowBacklogAlert] = useState(savedPrefsRef.current.showBacklogAlert ?? true);
            const [showMissingTeamAlert, setShowMissingTeamAlert] = useState(savedPrefsRef.current.showMissingTeamAlert ?? true);
            const [showMissingLabelsAlert, setShowMissingLabelsAlert] = useState(savedPrefsRef.current.showMissingLabelsAlert ?? true);
            const [showNeedsStoriesAlert, setShowNeedsStoriesAlert] = useState(savedPrefsRef.current.showNeedsStoriesAlert ?? savedPrefsRef.current.showCreateStoriesAlert ?? savedPrefsRef.current.showWaitingAlert ?? true);
            const [showWaitingAlert, setShowWaitingAlert] = useState(savedPrefsRef.current.showWaitingAlert ?? true);
            const [showEmptyEpicAlert, setShowEmptyEpicAlert] = useState(savedPrefsRef.current.showEmptyEpicAlert ?? true);
            const [showDoneEpicAlert, setShowDoneEpicAlert] = useState(savedPrefsRef.current.showDoneEpicAlert ?? true);
            const [showAlertsPanel, setShowAlertsPanel] = useState(savedPrefsRef.current.showAlertsPanel ?? true);
            const [dismissedAlertKeys, setDismissedAlertKeys] = useState([]);
            const [dismissedStoryRequirementIds, setDismissedStoryRequirementIds] = useState([]);
            const [storyRequirementNavigationError, setStoryRequirementNavigationError] = useState('');
            const [alertCelebrationPieces, setAlertCelebrationPieces] = useState([]);
            const alertPinState = useAlertPinState();
            const { alertPin, clearAlertPin } = alertPinState;
            const [alertCohortSettled, setAlertCohortSettled] = useState(false);
            const [configRefreshNonce, setConfigRefreshNonce] = useState(0);
            const alertDismissedRef = useRef(false);
            const alertCelebrationTimeoutRef = useRef(null);
            const alertStabilizeFrameRef = useRef(null);
            const alertHighlightRef = useRef(null);
            const alertHighlightTimeoutRef = useRef(null);
            const [showBackToTop, setShowBackToTop] = useState(false);
            const [stickyEpicFocusKey, setStickyEpicFocusKey] = useState(null);
            const epicRefMap = useRef(new Map());
            const stickyEpicFrameRef = useRef(null);
            const renderedLayoutRef = useRef({ stickyEpicFocusKey: null, planningOffset: 0 }); // the last requested sticky-focus key and Planning offset (written only where one is requested): a same-value setState is skipped (#323 DoD 9)
            const groupStateRef = useRef(new Map()), issueEditStateRef = useRef(createEngIssueEditState()), mutationScopeRef = useRef('');
            const { planningOriginals, holdEditor, deferReorder, isHeld, confirmedEdit, noteEditStart, noteConfirmed, ackConfirmed } = usePlanningIssueEdits({ issueEditState: issueEditStateRef.current, onReorderReleased: key => reorderLanesFor(key) });
            const restoringGroupRef = useRef(false);
            const activeGroupRef = useRef(null);
            const sprintFetchControllersRef = useRef(new Set());
            const lastLoadedSprintRef = useRef(null);
            const sprintLoadRef = useRef({ sprintId: null, product: false, tech: false });
            const [catchUpAlertRefreshNonce, setCatchUpAlertRefreshNonce] = useState(0);
            const catchUpAlertLoadRef = useRef('');
            const catchUpAlertForceRefreshRef = useRef(false);
            const operatorRefreshIdRef = useRef(0); // the latest explicit Refresh-button load; an older one no longer applies
            const planningAlertsDirtyRef = useRef(false); // a Planning status edit left Catch Up alerts/readiness stale; consumed once on entering Catch Up
            const catchUpAlertVersionRef = useRef(0);
            const loadEpochRef = useRef(0); const alertCohortRef = useRef(null); const dependencySkipRef = useRef(createDependencySkip()); const recentEditKeysRef = useRef(new Map());
            const groupLoadVersionRef = useRef(0);
            const rearmCatchUpAlerts = () => { planningAlertsDirtyRef.current = false; catchUpAlertLoadRef.current = ''; catchUpAlertForceRefreshRef.current = true; catchUpAlertVersionRef.current += 1; setCatchUpAlertRefreshNonce(value => value + 1); };
            const alertCohortListenersRef = useRef(new Set()); const notifyAlertCohortSettle = outcome => [...alertCohortListenersRef.current].forEach(listener => listener(outcome));
            const subscribeAlertCohortSettle = listener => { alertCohortListenersRef.current.add(listener); return () => { alertCohortListenersRef.current.delete(listener); }; };
            const storyRequirementScopeRef = useRef('');
            const pendingConfigRefreshRef = useRef(0);
            const configRefreshTargetRef = useRef('none');
            const abortSprintFetches = React.useCallback(() => {
                sprintFetchControllersRef.current.forEach(controller => {
                    try {
                        controller.abort();
                    } catch (err) {
                        // ignore abort errors
                    }
                });
                sprintFetchControllersRef.current.clear();
            }, []);
            const selectedSprintInfo = React.useMemo(() => {
                if (!selectedSprint) return null;
                return (availableSprints || []).find(sprint => String(sprint.id) === String(selectedSprint)) || null;
            }, [availableSprints, selectedSprint]);
            const workConfig = useWorkConfigurationSettings({
                BACKEND_URL, jiraFields, onDraftReplaced: () => { setSettingsSaveError(''); setGroupDraftError(''); }, onBootstrap: applyWorkBootstrap, selectedSprintName: selectedSprintInfo?.name, setGroupTestMessage, setGroupTesting, visible: showGroupManage,
            });
            const { mode: workConfigMode, typeNamesNote: workConfigTypeNamesNote } = workConfig;
            const workCatalogScope = workConfig.promoted ? workConfig.scopeForQuarter(workConfig.quarterHint) : null;
            const {
                teamCatalogState,
                loadingTeams,
                teamCatalogReady,
                teamMembershipState,
                fetchAllTeamsFromJira,
                invalidateTeamMembership,
            } = useTeamCatalogLifecycle({
                backendUrl: BACKEND_URL,
                showSettings: showGroupManage,
                selectedSprintInfo,
                sprintCatalogIdentity: sprintCatalogState.identity,
                sprintCatalogGeneration: sprintCatalogState.generation,
                sprintBrowserContextId: sprintCatalogState.browserContextId,
                workContext,
                sharedConfigRevision,
                authResumeStagedRevision,
                setGroupDraftError,
            });
            const {
                currentDashboardView, trackAppError, trackApiResult, trackEpmAction, trackFilterChanged,
                trackIssueStatusAction, trackIssuePriorityAction, trackIssueProjectTrackAction, trackIssueFieldEditAction, trackEpicRefreshAction, trackPlanningCapacityAction, trackPlanningSelection, trackScenarioAction, trackSearch, trackSelectContent,
                trackSettingsAction, trackSortChanged, trackStatsAction, trackProductEvent, trackShareViewAction, analyticsReady,
            } = useDashboardAnalytics(React, { authMode, selectedView, showPlanning, showStats, scenarioSurfaceActive, showBoard, showMyTeam, statsView, serverConnectionError });
            const epmViewPreference = useEpmViewPreference({ BACKEND_URL, savedViewEnabled: epmCapabilities?.viewEnabled, trackSettingsAction });
            const epmViewPreferenceDirty = epmViewPreference.isDirty;
            const {
                groupsConfig,
                setGroupsConfig,
                groupsLoading,
                setGroupsLoading,
                groupsError,
                setGroupsError,
                boardGroupsReadFailed,
                setBoardGroupsReadFailed,
                acceptedGroupsConfigRef,
                groupsReadGenerationRef,
                groupsSaveReadFenceRef,
                groupWarnings,
                groupConfigSource,
                groupDraft,
                setGroupDraft,
                groupsConfigConflict,
                setGroupsConfigConflict,
                groupImportText,
                setGroupImportText,
                showGroupImport,
                setShowGroupImport,
                setTeamNameInputs,
                setTeamSearchQuery,
                teamSearchOpen,
                setTeamSearchOpen,
                setTeamSearchIndex,
                teamSearchFeedback,
                setTeamSearchFeedback,
                teamSearchInputRefs,
                teamChipLastRef,
                labelSearchQuery,
                setLabelSearchQuery,
                labelSearchOpen,
                setLabelSearchOpen,
                labelSearchResults,
                setLabelSearchResults,
                labelSearchLoading,
                setLabelSearchLoading,
                labelSearchIndex,
                setLabelSearchIndex,
                labelAddOpen,
                setLabelAddOpen,
                labelAddButtonRefs,
                labelSearchRequestIdRef,
                labelSearchDebounceRef,
                groupSearchQuery,
                setGroupSearchQuery,
                activeGroupDraftId,
                setActiveGroupDraftId,
                groupDraftBaselineRef,
                componentSearchQuery,
                setComponentSearchQuery,
                setComponentSearchResults,
                componentSearchOpen,
                setComponentSearchOpen,
                componentSearchIndex,
                setComponentSearchIndex,
                componentSearchLoading,
                setComponentSearchLoading,
                excludedEpicSearchQuery,
                setExcludedEpicSearchQuery,
                setExcludedEpicSearchResults,
                excludedEpicSearchOpen,
                setExcludedEpicSearchOpen,
                excludedEpicSearchIndex,
                setExcludedEpicSearchIndex,
                excludedEpicSearchLoading,
                setExcludedEpicSearchLoading,
                excludedEpicSearchInputRef,
                excludedEpicChipLastRef,
                adHocEpicSearchQuery,
                setAdHocEpicSearchResults,
                adHocEpicSearchOpen,
                adHocEpicSearchIndex,
                setAdHocEpicSearchIndex,
                adHocEpicSearchLoading,
                setAdHocEpicSearchLoading,
                adHocEpicSearchInputRef,
                adHocEpicChipLastRef,
                personalGroupPreferencesEnabled,
                groupPreferences,
                setGroupPreferences,
                visibleGroupDraftIds,
                setVisibleGroupDraftIds,
                favoriteGroupDraftId,
                setFavoriteGroupDraftId,
                setFavoriteGroupDraft,
                favoriteGroupValidationError,
                setGroupPreferencesSaving,
                groupVisibilitySaving,
                isGroupVisibilityDraftDirty,
                visibleControlGroups,
                initializeGroupPreferencesDraft,
                isGroupVisibleInControls,
                toggleGroupVisibleInControls,
                firstRunFavoriteGroupId,
                selectFirstRunFavoriteGroup,
                saveFirstRunGroupPreferences,
                firstRunSaving,
                firstRunError,
                persistGroupPreferences,
                loadGroupsConfig,
                loadTeamsFromCurrentView,
                groupDraftSignature,
                isGroupBoardDraftDirty,
                closeAllTeamSearchDropdowns,
                addGroupDraftRow,
                updateGroupDraftName,
                duplicateGroupDraft,
                updateGroupDraftBoard,
                addTeamToGroup,
                removeTeamFromGroup,
                removeTeamLabelFromGroup,
                handleTeamSearchChange,
                handleTeamSearchFocus,
                handleTeamSearchBlur,
                handleTeamSearchKeyDown,
                removeGroupDraft,
                toggleDefaultGroupDraft,
                applySavedGroupsConfig,
                filteredComponentSearchResults,
                filteredExcludedEpicSearchResults,
                filteredAdHocEpicSearchResults,
                handleComponentSearchKeyDown,
                addGroupMissingInfoComponent,
                removeGroupMissingInfoComponent,
                addGroupExcludedCapacityEpic,
                removeGroupExcludedCapacityEpic,
                addGroupAdHocCapacityEpic,
                removeGroupAdHocCapacityEpic,
                handleExcludedEpicSearchKeyDown,
                handleAdHocEpicSearchKeyDown,
                handleExcludedEpicSearchChange,
                handleExcludedEpicSearchFocus,
                handleExcludedEpicSearchBlur,
                handleAdHocEpicSearchChange,
                handleAdHocEpicSearchFocus,
                handleAdHocEpicSearchBlur,
                exportGroupsConfig,
                importGroupsConfig,
                availableTeams,
                teamNameLookup,
                resolveTeamName,
                activeGroupDraft,
                filteredGroupDrafts,
                teamCacheLabel,
                teamCatalogCanRefresh,
                activeTeamQuery,
                activeTeamResultsLimited,
                activeTeamResultCount,
                sprintGated,
                activeTeamAvailabilityKey,
                activeTeamIndex,
                getLabelSearchResults,
                closeTeamLabelSearch,
                selectTeamLabel,
                handleLabelSearchKeyDown,
                scheduleJiraLabelSearch,
            } = useTeamGroupSettings({
                BACKEND_URL,
                workModel,
                activeGroupId,
                clearServerConnectionError,
                firstRunConfigurationActive,
                getTeamOptions: () => teamOptions,
                groupChangeGuardRef: planningReviewGuardRef,
                markConnectionBootstrapHealthy,
                reportServerConnectionError,
                savedPrefsRef,
                selectedSprintInfo,
                setActiveGroupId,
                setGroupDraftError,
                setShowGroupListMobile,
                showGroupManage,
                teamCatalogState,
                teamMembershipState,
                trackSettingsAction,
            });
            const {
                epmConfigDraft,
                epmConfigDraftRef,
                epmConfigDraftGenerationRef,
                setEpmConfigDraft,
                epmConfigLoading,
                setEpmConfigLoading,
                epmConfigSaving,
                epmConfigLoaded,
                epmSettingsProjects,
                epmSettingsProjectsLoading,
                epmSettingsProjectsError,
                epmSettingsProjectsLoaded,
                setEpmSettingsProjectsLoaded,
                epmSettingsProjectsLoadedAt,
                setEpmSettingsProjectsLoadedAt,
                epmSettingsProjectsFetchMeta,
                setEpmSettingsProjectsFetchMeta,
                epmSettingsProjectsRefreshing,
                removedEpmProjectIds,
                setRemovedEpmProjectIds,
                epmSettingsProjectSort,
                epmSettingsProjectView,
                setEpmSettingsProjectView,
                epmSettingsTab,
                setEpmSettingsTab,
                epmLabelShowAll,
                setEpmLabelShowAll,
                epmLabelChanging,
                setEpmLabelChanging,
                epmLabelMenuAnchor,
                setEpmLabelMenuAnchor,
                epmLabelMenuInputRef,
                epmConfigBaselineRef,
                epmScopeMeta,
                setEpmScopeMeta,
                setEpmRootGoals,
                epmSubGoals,
                epmRootGoalsLoading,
                setEpmRootGoalsLoading,
                epmSubGoalsLoading,
                epmRootGoalsError,
                setEpmRootGoalsError,
                epmSubGoalsError,
                epmRootGoalQuery,
                setEpmRootGoalQuery,
                epmSubGoalQuery,
                setEpmSubGoalQuery,
                setEpmRootGoalOpen,
                setEpmSubGoalOpen,
                setEpmRootGoalIndex,
                setEpmSubGoalIndex,
                epmSettingsProjectsCacheRef,
                loadEpmConfig,
                loadEpmScopeMeta,
                loadEpmGoals,
                ensureEpmSettingsProjectsLoaded,
                saveEpmConfig,
                updateEpmLabelPrefixDraft,
                updateEpmProjectDraft,
                getEpmLabelRowKey,
                getEpmLabelSearchResults,
                addCustomEpmProjectDraft,
                removeEpmProjectDraft,
                deleteEpmProjectRow,
                loadEpmProjectLabels,
                requestEpmLabelFocus,
                registerEpmLabelInput,
                selectEpmProjectLabel,
                openEpmLabelMenu,
                handleEpmLabelSearchKeyDown,
                loadEpmSubGoalsForRoot,
                selectEpmRootGoal,
                clearEpmRootGoal,
                clearEpmSubGoal,
                selectEpmSubGoal,
                normalizeEpmConfigDraft,
                applySavedEpmConfig,
                filteredEpmRootGoals,
                filteredEpmSubGoals,
                selectedEpmRootGoal,
                selectedEpmSubGoals,
                visibleEpmRootGoals,
                visibleEpmSubGoals,
                activeEpmRootGoalIndex,
                activeEpmSubGoalIndex,
                showEpmRootGoalResults,
                showEpmSubGoalResults,
                handleEpmRootGoalSearchKeyDown,
                handleEpmSubGoalSearchKeyDown,
                isEpmConfigDirty,
                hasSavedEpmScope,
                savedEpmSubGoalKeys,
                savedEpmRootGoalKey,
                epmProjectPrerequisites,
                canLoadEpmProjects,
                epmSettingsProjectsCacheKey,
                epmSettingsProjectRows,
                openEpmSettingsTab,
                focusEpmScopeField,
                handleEpmSettingsTabKeyDown,
                setTrackedEpmSettingsProjectSort,
            } = useEpmSettings({
                BACKEND_URL,
                canEditEpmConfiguration,
                getEpmViewActions: () => ({ refreshEpmProjects, setEpmProjects, setEpmProjectsError }),
                labelSearchIndex,
                labelSearchOpen,
                labelSearchQuery,
                labelSearchRequestIdRef,
                labelSearchResults,
                setGroupDraftError,
                setGroupManageTab,
                setLabelSearchIndex,
                setLabelSearchLoading,
                setLabelSearchOpen,
                setLabelSearchQuery,
                setLabelSearchResults,
                setShowGroupManage,
                trackSettingsAction,
                trackSortChanged,
            });
            const onboardingAvailable = isOnboardingAvailable(authMode, groupsConfig.source);
            const {
                advanceFirstRunConfigurationGuide,
                backFirstRunConfigurationGuide,
                cancelFirstRunConfiguration,
                closeFirstRunSetupChoice,
                configureFirstRunGroup,
                continueFirstRunSetupChoice,
                firstRunConfigurationGuideVisible,
                firstRunHasCommittedSection,
                openFirstRunSetupChoice,
                retryFirstRunConfiguration,
            } = useFirstRunConfiguration({
                activeGroupDraft,
                activeGroupId,
                adminAccess,
                boardIdDraft,
                boardNameDraft,
                capacityFieldIdDraft,
                capacityFieldNameDraft,
                capacityProjectDraft,
                deliveryOwnerFieldIdDraft,
                deliveryOwnerFieldNameDraft,
                dispatchFirstRunConfigurationSession,
                epmConfigDraft,
                firstRunConfigurationActive,
                firstRunConfigurationSession,
                firstRunSetupChoice,
                getCloseGroupManage: () => closeGroupManage,
                getSaveAllSettings: () => saveAllSettings,
                groupDraftBaselineRef,
                groupPreferences,
                groupsConfig,
                groupsConfigConflict,
                issueTypesDraft,
                parentNameFieldIdDraft,
                parentNameFieldNameDraft,
                pendingFirstRunConfigurationRef,
                pendingFirstRunGroupPreferencesRef,
                priorityWeightsDraft,
                saveFirstRunGroupPreferences,
                selectedProjectsDraft,
                setActiveGroupId,
                setDepartmentSettingsTab,
                setFirstRunConfigurationTargetGroupId,
                setFirstRunSetupChoice,
                setGroupDraft,
                setGroupManageTab,
                setGroupPreferences,
                setGroupsConfig,
                setSharedConfigRevision,
                setShowGroupListMobile,
                setShowGroupManage,
                setWorkspaceConfigConflict,
                sharedConfigRevisionRef,
                showGroupManage,
                sprintFieldIdDraft,
                sprintFieldNameDraft,
                storyPointsFieldIdDraft,
                storyPointsFieldNameDraft,
                teamFieldIdDraft,
                teamFieldNameDraft,
                workConfigDraft: workConfig.bundle,
                workspaceConfigConflict,
            });
            // Every exit from EPM (view switch, auth resume, share link, onboarding, eviction) lands on Projects.
            useEffect(() => {
                if (selectedView !== 'epm') setEpmSurface('projects');
            }, [selectedView]);
            const epmAccessHoldRef = React.useRef(false);
            const switchEpmSurface = React.useCallback((next) => {
                if (next === epmSurface) return;
                if (epmAccessHoldRef.current && epmSurface === 'scenario') return;
                setEpmSurface(next);
                setSearchInput('');
                setSearchQuery('');
                trackSelectContent('epm_surface', next, { from_mode: analyticsToken(epmSurface), dashboard_view: 'epm' });
            }, [epmSurface, trackSelectContent]);
            useEpmLabelMenuEffects({
                epmLabelMenuAnchor,
                epmLabelMenuInputRef,
                epmSettingsTab,
                groupManageTab,
                setEpmLabelMenuAnchor,
                setRemovedEpmProjectIds,
                showGroupManage,
            });
            const filteredSprints = React.useMemo(() => {
                if (!sprintSearch.trim()) return availableSprints;
                const query = sprintSearch.trim().toLowerCase();
                return (availableSprints || []).filter(sprint => {
                    const nameMatch = String(sprint.name || '').toLowerCase().includes(query);
                    const state = (sprint.state || '').toLowerCase();
                    const stateLabel = state === 'closed' ? 'c' : state === 'active' ? 'a' : state === 'future' ? 'f' : '';
                    return nameMatch || stateLabel === query;
                });
            }, [availableSprints, sprintSearch]);

            const sprintOptionDomId = (surface, option) => {
                const suffix = option.kind === 'sprint'
                    ? `sprint-${String(option.sprint.id).replace(/[^a-zA-Z0-9_-]/g, '-')}`
                    : option.kind === 'quarter' ? `quarter-${option.quarter}`
                    : option.scope.replace(/_/g, '-');
                return `sprint-${surface}-option-${suffix}`;
            };

            const getSprintSelectorOptions = (boardScopeControl) => {
                const normalizedSearch = sprintSearch.trim().toLowerCase();
                const options = [];
                if (boardScopeControl && (!normalizedSearch || 'all work'.includes(normalizedSearch))) {
                    options.push({
                        kind: 'scope', scope: 'all_work', label: 'All work',
                        readiness: engSprintSelectorState.allWorkReadiness,
                    });
                }
                // Each cross-quarter scope can select its own configured work model.
                [['component', 'Component', engSprintSelectorState.componentReadiness], ['allocation', 'Allocation', engSprintSelectorState.allocationReadiness]]
                    .forEach(([scope, label, readiness]) => {
                        if (boardScopeControl && (!normalizedSearch || label.toLowerCase().includes(normalizedSearch))) {
                            options.push({ kind: 'scope', scope, label, readiness,
                                quarter: quarterMode ? boardScopeQuarter(workBootstrap.summaries, activeQuarter, scope) : null });
                        }
                    });
                filteredSprints.forEach(sprint => options.push({
                    kind: 'sprint', sprint, label: String(sprint.name || 'Sprint'),
                }));
                if (quarterMode) {
                    quarterOptionRows({
                        search: normalizedSearch, rawSearch: sprintSearch, activeQuarter, selectedSprint, sprints: availableSprints || [],
                        summaries: workBootstrap.summaries, missingByConfiguration: workBootstrap.missingByConfiguration, observedByCatalog: observedQuarters,
                        currentContext: workContext, currentCatalogSettled: sprintCatalogState.authority === 'validated', quarterStates: siblingQuarterStates, includeUnobserved: canEditSharedConfiguration,
                    }).forEach(row => options.push(row));
                }
                return quarterMode ? sortSprintOptionRows(options) : options;
            };

            const closeSprintSelector = ({ restoreFocus = false } = {}) => {
                const origin = sprintSelectorOriginRef.current;
                setShowSprintDropdown(false);
                setSprintActiveOptionIndex(0);
                sprintSelectorOriginRef.current = null;
                if (!restoreFocus || !origin) return;
                window.requestAnimationFrame(() => sprintTriggerRefs.current[origin]?.focus?.());
            };

            const selectBoardScope = (scope) => {
                if (!engSprintSelectorState.boardSelectable) return;
                if (boardStrictScope !== scope) {
                    trackFilterChanged('sprint', {
                        sprint_selection_state: scope,
                        source_surface: 'board',
                        scope_type: scope,
                    });
                    setBoardStrictScope(scope);
                }
                closeSprintSelector({ restoreFocus: true });
            };

            const selectOrdinarySprint = (sprint, boardScopeControl) => {
                const commitSelection = () => {
                    const quarter = quarterMode ? quarterFromSprintName(sprint.name) : null;
                    if (quarter) setSelectedQuarter(quarter);
                    applyOrdinarySprint(sprint, boardScopeControl);
                };
                if (String(selectedSprint) !== String(sprint.id) && planningReviewGuardRef.current) {
                    void planningReviewGuardRef.current(commitSelection);
                } else commitSelection();
            };
            // Raw half of applyOrdinarySprint: no analytics, no guard, no selector side effects. The
            // shareable-link apply calls it with the link's Department, Team list and Sprint.
            const commitSprintSelection = (sprint, { groupId = activeGroupId, teams = selectedTeams, sprintChanged = true, projectTrackRange = false } = {}) => {
                if (sprintChanged) {
                    teamSelectionCarryForwardRef.current = groupId ? {
                        scopeKey: buildTeamSelectionScopeKey({ sprintId: sprint.id, groupId }),
                        selectedTeams: normalizeSelectedTeams(teams),
                    } : null;
                    setSelectedSprint(sprint.id);
                    setSprintName(sprint.name);
                }
                if (projectTrackRange) {
                    excludedCapacityForceRefreshRef.current = true;
                    setExcludedCapacityStartSprintId(String(sprint.id));
                    setExcludedCapacityEndSprintId(String(sprint.id));
                    setExcludedCapacityRefreshNonce(previous => previous + 1);
                }
            };
            const applyOrdinarySprint = (sprint, boardScopeControl) => {
                const sameOrdinarySelection = !boardStrictScope
                    && String(selectedSprint) === String(sprint.id);
                const projectTrackSprintId = showStats && statsView === 'projectTrack'
                    ? String(sprint.id)
                    : '';
                const projectTrackRangeMatches = projectTrackSprintId
                    && String(excludedCapacityStartSprintId) === projectTrackSprintId
                    && String(excludedCapacityEndSprintId) === projectTrackSprintId;
                if (!sameOrdinarySelection) {
                    const state = (sprint.state || '').toLowerCase();
                    trackFilterChanged('sprint', {
                        sprint_selection_state: analyticsToken(state || 'unknown'),
                        source_surface: currentDashboardView(),
                        scope_type: boardScopeControl ? 'sprint' : currentDashboardView(),
                    });
                }
                commitSprintSelection(sprint, {
                    sprintChanged: !sameOrdinarySelection,
                    projectTrackRange: Boolean(projectTrackSprintId) && (!sameOrdinarySelection || !projectTrackRangeMatches),
                });
                if (boardScopeControl) setBoardStrictScope('');
                closeSprintSelector({ restoreFocus: true });
            };

            // Selecting a quarter without a Sprint keeps that quarter visible and clears only the physical
            // admission; the catalog re-admits a real source record for it if one ever appears.
            const selectQuarterOption = (option) => {
                const commit = () => {
                    setSelectedQuarter(option.quarter);
                    setSelectedSprint(null);
                    setSprintName(option.quarter);
                    if (boardStrictScope) setBoardStrictScope('');
                    closeSprintSelector({ restoreFocus: true });
                };
                if (selectedSprint !== null && planningReviewGuardRef.current) void planningReviewGuardRef.current(commit);
                else commit();
            };

            const commitSprintSelectorOption = (option, boardScopeControl) => {
                if (!option) return;
                if (option.kind === 'quarter') {
                    selectQuarterOption(option);
                    return;
                }
                if (option.kind === 'scope') {
                    if (option.readiness === 'scope_model_mismatch' && !option.quarter) return;
                    if (option.quarter && option.quarter !== activeQuarter) {
                        setSelectedQuarter(option.quarter);
                        setSelectedSprint(null);
                        setSprintName(option.quarter);
                    }
                    selectBoardScope(option.scope);
                    return;
                }
                selectOrdinarySprint(option.sprint, boardScopeControl);
            };

            const openSprintSelector = (surface, options) => {
                sprintSelectorOriginRef.current = surface;
                const selectedIndex = options.findIndex(option => option.kind === 'scope'
                    ? option.scope === boardStrictScope
                    : option.kind === 'quarter' ? !boardStrictScope && option.selected
                    : !boardStrictScope && String(option.sprint.id) === String(selectedSprint));
                setSprintActiveOptionIndex(Math.max(0, selectedIndex));
                applyExclusiveDropdownState('sprint', false);
            };

            const filteredControlGroups = React.useMemo(() => {
                const query = groupDropdownQuery.trim().toLowerCase();
                if (!query) return visibleControlGroups || [];
                return (visibleControlGroups || []).filter(group =>
                    String(group?.name || '').toLowerCase().includes(query)
                );
            }, [visibleControlGroups, groupDropdownQuery]);

            useEffect(() => {
                if (!showGroupDropdown) setGroupDropdownQuery('');
            }, [showGroupDropdown]);

            useEffect(() => {
                if (!showTeamDropdown) setTeamDropdownQuery('');
            }, [showTeamDropdown]);

            useEffect(() => {
                if (!showSprintDropdown) {
                    setSprintSearch('');
                    setSprintActiveOptionIndex(0);
                }
            }, [showSprintDropdown]);

            const getActiveControlSurfaceName = () => (compactStickyVisible ? 'compact' : 'main');

            const getActiveDropdownNode = (dropdownRefs) => {
                const surface = getActiveControlSurfaceName();
                return dropdownRefs.current[surface] || null;
            };

            const applyExclusiveDropdownState = (kind, isOpen) => {
                const next = getNextExclusiveDropdownState(kind, isOpen);
                setShowSprintDropdown(next.sprint);
                setShowGroupDropdown(next.group);
                setShowTeamDropdown(next.team);
                setShowEpmProjectDropdown(next.project);
                setShowEpmSubGoalFilterDropdown(next.subGoal);
                setShowEpmSortDropdown(next.sort);
            };

            const clearEngGroupScopeData = React.useCallback(({ clearScenario = true } = {}) => {
                abortSprintFetches();
                groupLoadVersionRef.current += 1;
                groupStateRef.current.clear();
                setTasksFetched(false);
                setProductTasks([]);
                setTechTasks([]);
                setLoadedProductTasks([]);
                setLoadedTechTasks([]);
                setTechLoaded(false);
                setEpicDetails({});
                setProductEpicsInScope([]);
                setTechEpicsInScope([]);
                setReadyToCloseProductTasks([]);
                setReadyToCloseTechTasks([]);
                setReadyToCloseProductEpicsInScope([]);
                setReadyToCloseTechEpicsInScope([]);
                setMissingPlanningInfoTasks([]);
                setMissingInfoEpics([]);
                setBacklogProductEpics([]);
                setBacklogTechEpics([]);
                setDependencyData({}); setDependencyIncomplete(false);
                clearStorySubtasks();
                resetStatsTransientRefs({ burnoutCacheRef, cohortCacheRef, excludedCapacityCacheRef });
                setBurnoutData(null);
                setBurnoutError('');
                setBurnoutLoading(false);
                setBurnoutTaskFilter(null);
                setCohortData(null);
                setCohortError('');
                setCohortLoading(false);
                setCohortSelectedRow(null);
                setExcludedCapacityData(null);
                setExcludedCapacityError('');
                setExcludedCapacityLoading(false);
                setCapacityState({ capacityByTeam: {}, capacityTargetsByTeam: {}, capacityIssueCount: null, mutationEnabled: false, scopeSignature: '' });
                setCapacityLoading(false);
                setCapacityReadError('');
                setCapacityDataStale(false);
                if (clearScenario) {
                    setScenarioData(null);
                    setScenarioError('');
                    setScenarioLoading(false);
                }
                setLoading(false);
                setError('');
                setProductTasksLoading(false);
                setTechTasksLoading(false);
                sprintLoadRef.current = { sprintId: selectedSprint, product: false, tech: false };
                lastLoadedSprintRef.current = null;
                catchUpAlertLoadRef.current = '';
                catchUpAlertForceRefreshRef.current = false;
                catchUpAlertVersionRef.current += 1;
            }, [abortSprintFetches, selectedSprint]);

            const invalidateSprintDataForConfigSave = (refreshTarget) => {
                if (!selectedSprint) return;
                clearEngGroupScopeData({ clearScenario: refreshTarget === 'scenario' });
            };

            const queueConfigSaveRefresh = (refreshTarget) => {
                if (!selectedSprint) return;
                configRefreshTargetRef.current = refreshTarget;
                setConfigRefreshNonce((prev) => {
                    const next = prev + 1;
                    pendingConfigRefreshRef.current = next;
                    return next;
                });
            };
            const firstFutureSprintId = React.useMemo(() => {
                const future = (availableSprints || []).filter(sprint => (sprint.state || '').toLowerCase() === 'future');
                if (!future.length) return null;
                const ordered = [...future].sort((a, b) => {
                    const aTime = Date.parse(a.startDate || '');
                    const bTime = Date.parse(b.startDate || '');
                    if (!Number.isNaN(aTime) && !Number.isNaN(bTime)) {
                        return aTime - bTime;
                    }
                    return String(a.name || '').localeCompare(String(b.name || ''));
                });
                return ordered[0]?.id ?? null;
            }, [availableSprints]);
            const selectedSprintState = (selectedSprintInfo?.state || '').toLowerCase();
            const isCompletedSprintSelected = selectedSprintState === 'closed';
            const isFutureSprintSelected = selectedSprintState === 'future';
            const isFirstFutureSprintSelected = firstFutureSprintId
                && selectedSprint !== null
                && String(firstFutureSprintId) === String(selectedSprint);

            useEffect(() => {
                // Load configuration on mount. Sprint discovery waits for department onboarding
                // below so a first-time user does not start Jira work before choosing a scope.
                loadConfig();
                loadGroupsConfig();
            }, []);

            useEffect(() => {
                // Sprint discovery also waits for the config bootstrap: an unconfigured workspace fetches nothing.
                if (groupsLoading || groupPreferences.onboardingRequired || adminSettingsGate.status !== 'clear') return;
                loadSprints();
            }, [groupsLoading, groupPreferences.onboardingRequired, adminSettingsGate.status]);

            useEffect(() => {
                return () => {
                    abortSprintFetches();
                };
            }, [abortSprintFetches]);

            useSettingsAutoOpenEffect({
                groupConfigSource,
                groupsLoading,
                setShowGroupManage,
            });

            useEffect(() => {
                if (!showGroupManage) return;
                const normalized = normalizeGroupsConfig(groupsConfig);
                const pendingFirstRunConfiguration = pendingFirstRunConfigurationRef.current;
                pendingFirstRunConfigurationRef.current = null;
                const pendingDraft = pendingFirstRunConfiguration?.draft || null;
                const nextGroupDraft = pendingDraft ? {
                    ...normalized,
                    groups: [...(normalized.groups || []), pendingDraft],
                } : normalized;
                const targetGroupId = pendingDraft?.id || pendingFirstRunConfiguration?.sourceGroupId || firstRunConfigurationTargetGroupId || resolveInitialGroupId(normalized);
                setGroupDraft(nextGroupDraft);
                groupDraftBaselineRef.current = JSON.stringify(buildSharedGroupsPayload(normalized));
                initializeGroupPreferencesDraft(normalized, activeGroupId);
                if (pendingFirstRunConfiguration && targetGroupId) {
                    const initialVisibleGroupIds = groupPreferences.customized
                        ? (groupPreferences.visibleGroupIds || [])
                        : (normalized.groups || []).map(group => group.id);
                    pendingFirstRunGroupPreferencesRef.current = buildPendingFirstRunGroupPreferencesDraft(
                        initialVisibleGroupIds,
                        targetGroupId
                    );
                    setVisibleGroupDraftIds(pendingFirstRunGroupPreferencesRef.current.visibleGroupIds);
                    setFavoriteGroupDraftId(targetGroupId);
                }
                setGroupDraftError('');
                setGroupImportText('');
                setShowGroupImport(false);
                setGroupSearchQuery('');
                setTeamSearchQuery({});
                setTeamSearchOpen({});
                setTeamSearchIndex({});
                setTeamSearchFeedback({});
                setShowGroupDiscardConfirm(false);
                setShowGroupListMobile(Boolean(pendingFirstRunConfiguration));
                setProjectSearchQuery('');
                setActiveGroupDraftId(targetGroupId);
                if (authMode !== 'atlassian_oauth') {
                    loadSelectedProjects();
                    loadPriorityWeightsConfig();
                    loadBoardConfig();
                    loadCapacityConfig();
                    loadAllFieldConfigs();
                    loadIssueTypesConfig();
                }
                fetchAvailableIssueTypes();
                if (!jiraProjects.length) fetchJiraProjects();
                setTeamNameInputs(loadTeamsFromCurrentView());
            }, [showGroupManage]);

            useEpmSettingsLoadEffect({
                applySavedEpmConfig,
                epmConfigDraft,
                epmConfigDraftGenerationRef,
                epmConfigDraftRef,
                groupManageTab,
                isEpmConfigDirty,
                loadEpmConfig,
                loadEpmGoals,
                loadEpmScopeMeta,
                loadEpmSubGoalsForRoot,
                setEpmConfigLoading,
                setEpmRootGoalIndex,
                setEpmRootGoalOpen,
                setEpmRootGoalQuery,
                setEpmRootGoals,
                setEpmRootGoalsError,
                setEpmRootGoalsLoading,
                setEpmScopeMeta,
                setEpmSubGoalIndex,
                setEpmSubGoalOpen,
                setEpmSubGoalQuery,
                setGroupDraftError,
                showGroupManage,
            });

            useTeamGroupSelectionEffect({
                activeGroupDraftId,
                activeGroupId,
                firstRunConfigurationActive,
                firstRunConfigurationTargetGroupId,
                groupDraft,
                setActiveGroupDraftId,
                showGroupManage,
            });

            useEffect(() => {
                if (!perfEnabled) return;
                const interval = window.setInterval(() => {
                    const current = perfCountersRef.current;
                    const last = perfLastRef.current;
                    const snapshot = {
                        renders: current.renders - last.renders,
                        edgeRequests: current.edgeRequests - last.edgeRequests,
                        edgeFrames: current.edgeFrames - last.edgeFrames,
                        edgeComputes: current.edgeComputes - last.edgeComputes,
                        layoutReads: current.layoutReads - last.layoutReads,
                        scrollReads: current.scrollReads - last.scrollReads,
                        laneStacking: current.laneStacking - last.laneStacking,
                        statsBuild: (current.statsBuild || 0) - (last.statsBuild || 0)
                    };
                    perfLastRef.current = { ...current };
                    const stateChanges = perfStateCountsRef.current || {};
                    const lastStateChanges = perfStateLastRef.current || {};
                    const stateDiff = {};
                    Object.keys(stateChanges).forEach((key) => {
                        const diff = (stateChanges[key] || 0) - (lastStateChanges[key] || 0);
                        if (diff > 0) {
                            stateDiff[key] = diff;
                        }
                    });
                    perfStateLastRef.current = { ...stateChanges };
                    console.log('[perf] 5s delta', snapshot);
                    if (Object.keys(stateDiff).length) {
                        console.log('[perf] state changes', stateDiff);
                    }
                }, 5000);
                return () => window.clearInterval(interval);
            }, [perfEnabled]);

            useEffect(() => {
                if (!perfEnabled) return;
                const snapshot = {
                    activeGroupId,
                    selectedSprint,
                    selectedTeams: (selectedTeams || []).join('|'),
                    selectedTasksCount: Object.keys(selectedTasks || {}).length,
                    searchQuery,
                    searchInput,
                    showPlanning,
                    showStats,
                    scenarioSurfaceActive,
                    showDependencies: true,
                    engStatusFilter,
                    loading,
                    sprintsLoading,
                    groupsLoading,
                    tasksFetched,
                    techLoaded,
                    showBackToTop,
                    planningOffset,
                    showGroupDropdown,
                    showTeamDropdown,
                    showSprintDropdown,
                    showGroupManage,
                    groupSaving,
                    sprintSearch,
                };
                const prev = perfStateRef.current || {};
                const counts = perfStateCountsRef.current || {};
                Object.keys(snapshot).forEach((key) => {
                    if (prev[key] !== snapshot[key]) {
                        counts[key] = (counts[key] || 0) + 1;
                    }
                });
                perfStateCountsRef.current = counts;
                perfStateRef.current = snapshot;
            }, [
                perfEnabled,
                activeGroupId,
                selectedSprint,
                selectedTeams,
                selectedTasks,
                searchQuery,
                searchInput,
                showPlanning,
                showStats,
                scenarioSurfaceActive,
                showDependencies,
                engStatusFilter,
                loading,
                sprintsLoading,
                groupsLoading,
                tasksFetched,
                techLoaded,
                showBackToTop,
                planningOffset,
                showGroupDropdown,
                showTeamDropdown,
                showSprintDropdown,
                showGroupManage,
                groupSaving,
                sprintSearch,
            ]);

            const normalizeEpicKey = (value) => {
                const normalized = String(value || '').trim().toUpperCase();
                return normalized || 'NO_EPIC';
            };
            const isBurnoutClosedStatus = React.useCallback((status) => {
                const normalized = (status || '').toLowerCase().replace(/\s+/g, ' ').trim();
                return normalized === 'done' || normalized === 'killed' || normalized === 'incomplete';
            }, []);


            useEpmSavedSubGoalsEffect({
                epmConfigLoaded,
                loadEpmSubGoalsForRoot,
                savedEpmRootGoalKey,
                savedEpmSubGoalKeys,
                selectedView,
                showEpmNavigation,
            });
            // A changed saved EPM root goal (after the first load) is a new scope: recheck access once.
            const epmAccessScopeRef = useRef(null);
            useEffect(() => {
                if (!epmConfigLoaded) return;
                const previous = epmAccessScopeRef.current;
                epmAccessScopeRef.current = savedEpmRootGoalKey || '';
                if (previous !== null && previous !== epmAccessScopeRef.current) refreshEpmAccess();
            }, [epmConfigLoaded, savedEpmRootGoalKey, refreshEpmAccess]);
            const {
                epmTab,
                setEpmTab,
                setEpmProjects,
                epmProjectsLoading,
                epmProjectsLoaded,
                setEpmProjectsError,
                epmSelectedProjectId,
                setEpmSelectedProjectId,
                visibleEpmProjects,
                selectedEpmProject,
                filteredEpmProjects,
                visibleEpmRollupBoards,
                epmRollupTree,
                epmRollupBoards,
                epmDuplicates,
                epmAggregateTruncated,
                epmRollupLoading,
                epmProjectRollupLoadingIds,
                epmSelectedSubGoalKeys,
                setEpmSelectedSubGoalKeys,
                runtimeEpmSubGoalKeys,
                refreshEpmProjects,
                refreshEpmView,
                loadArchivedEpmProjectRollup,
            } = useEpmViewData({
                workContext,
                backendUrl: BACKEND_URL,
                initialEpmTab: savedPrefsRef.current.epmTab ?? 'active',
                initialEpmSelectedProjectId: savedPrefsRef.current.epmSelectedProjectId ?? '',
                selectedView: showEpmNavigation ? selectedView : 'eng',
                enabled: !scenarioSurfaceActive,
                epmConfigLoaded,
                hasSavedEpmScope,
                savedEpmSubGoalKeys,
                selectedSprint,
                epmProjectSearch,
                epmProjectSort,
                searchQuery,
                onHomeAccessDenied: invalidateEpmHomeAvailability,
                onServerConnectionFailure: reportServerConnectionError,
                performanceGate,
            });
            const epmSeenProjectKeysRef = useRef(new Set());
            const [epmCollapsedProjectIds, setEpmCollapsedProjectIds] = useState(() => new Set());
            const epmVisibleProjectKeys = React.useMemo(() => {
                if (selectedView !== 'epm' || epmSelectedProjectId) return [];
                const boards = Array.isArray(visibleEpmRollupBoards) ? visibleEpmRollupBoards : [];
                return boards
                    .map(({ project }) => project?.id || getEpmProjectDisplayName(project) || '')
                    .filter(Boolean);
            }, [selectedView, epmSelectedProjectId, visibleEpmRollupBoards]);
            const epmVisibleProjectKeysSignature = epmVisibleProjectKeys.join('|');
            const showEpmProjectCollapseAllButton = selectedView === 'epm' && !epmSelectedProjectId && epmVisibleProjectKeys.length > 1;
            const allVisibleEpmProjectsCollapsed = epmVisibleProjectKeys.length > 0 && epmVisibleProjectKeys.every((key) => epmCollapsedProjectIds.has(key));
            const epmProjectCollapseAllLabel = allVisibleEpmProjectsCollapsed ? 'Expand all projects' : 'Collapse all projects';

            useEffect(() => {
                if (selectedView !== 'epm' || epmSelectedProjectId || !Array.isArray(visibleEpmRollupBoards)) return;
                setEpmCollapsedProjectIds((prev) => {
                    const next = new Set(prev);
                    epmVisibleProjectKeys.forEach((key) => { if (!epmSeenProjectKeysRef.current.has(key)) next.add(key); epmSeenProjectKeysRef.current.add(key); });
                    return next;
                });
            }, [selectedView, epmSelectedProjectId, epmTab, epmVisibleProjectKeysSignature]);

            const toggleAllVisibleEpmProjectsCollapsed = () => {
                if (!showEpmProjectCollapseAllButton) return;
                if (allVisibleEpmProjectsCollapsed) {
                    setEpmCollapsedProjectIds((prev) => {
                        const next = new Set(prev);
                        epmVisibleProjectKeys.forEach((key) => next.delete(key));
                        return next;
                    });
                    if (epmTab === 'archived') {
                        (visibleEpmRollupBoards || []).forEach(({ project }) => loadArchivedEpmProjectRollup(project));
                    }
                    return;
                }
                setEpmCollapsedProjectIds((prev) => {
                    const next = new Set(prev);
                    epmVisibleProjectKeys.forEach((key) => next.add(key));
                    return next;
                });
            };

            useEpmSettingsProjectsEffects({
                canLoadEpmProjects,
                ensureEpmSettingsProjectsLoaded,
                epmConfigDraft,
                epmSettingsProjectsCacheKey,
                epmSettingsProjectsCacheRef,
                epmSettingsTab,
                groupManageTab,
                normalizeEpmConfigDraft,
                setEpmSettingsProjectsFetchMeta,
                setEpmSettingsProjectsLoaded,
                setEpmSettingsProjectsLoadedAt,
                showGroupManage,
            });

            const {
                applySharedConfigBootstrap,
                discardMineOnGroupsConfigConflict,
                settingsValidationMessages: groupConfigValidationErrors,
                isGroupDraftDirty,
                keepMineOnGroupsConfigConflict,
                keepMineOnWorkspaceConfigConflict,
                returnFromFirstRunConfigurationRecovery,
                saveAllSettings,
                saveBlockedReason,
                unsavedSectionsCount,
                useLatestWorkspaceConfig,
            } = useSharedConfigSave({
                BACKEND_URL,
                acceptedBoardConfigRef,
                acceptedGroupsConfigRef,
                activeGroupId,
                adminAccess,
                anyFieldConfigDirty,
                applyAdminSettingsGateConfig,
                applyCapacityLoaded,
                applyJiraIssueTypesLoaded,
                applyJiraProjectsAndBoardLoaded,
                applyEpmCapabilityConfig,
                applyPriorityWeightsLoaded,
                applySavePermissions,
                applySavedEpmConfig,
                applySavedGroupsConfig,
                authMode,
                boardConfigReadGenerationRef,
                boardConfigSaveReadFenceRef,
                canEditEpmConfiguration,
                canEditSharedConfiguration,
                capacityFieldIdDraft,
                capacityProjectDraft,
                commitSharedConfigRevision,
                dirtyFieldConfigCount,
                dispatchFirstRunConfigurationSession,
                epmConfigLoading,
                epmConfigSaving,
                epmViewPreferenceDirty,
                favoriteGroupValidationError,
                firstRunConfigurationActive,
                firstRunConfigurationSession,
                getActiveDepartmentSettingsTab: () => activeDepartmentSettingsTab,
                getCloseGroupManage: () => closeGroupManage,
                getLoadConfig: () => loadConfig,
                getLoadSprints: () => loadSprints,
                groupDraft,
                groupDraftBaselineRef,
                groupDraftSignature,
                groupManageTab,
                groupSaving,
                groupStateRef,
                groupsConfig,
                groupsConfigConflict,
                groupsReadGenerationRef,
                groupsSaveReadFenceRef,
                invalidateSprintDataForConfigSave,
                invalidateTeamMembership,
                isBoardConfigDirty,
                isCapacityDraftDirty,
                isDeliveryOwnerFieldDirty,
                isEpmConfigDirty,
                isGroupVisibilityDraftDirty,
                isIssueTypesDraftDirty,
                isParentNameFieldDirty,
                isPriorityWeightsDirty,
                isProjectsDraftDirty,
                isSprintFieldDirty,
                isStoryPointsFieldDirty,
                isTeamFieldDirty,
                parentNameFieldIdDraft,
                persistGroupPreferences,
                priorityWeightsValidationError,
                queueConfigSaveRefresh,
                refreshEpmAccess,
                saveBoardConfig,
                saveCapacityConfig,
                saveDeliveryOwnerFieldConfig,
                saveEpmConfig,
                saveEpmViewPreference: epmViewPreference.save,
                saveFirstRunGroupPreferences,
                saveIssueTypesConfig,
                saveParentNameFieldConfig,
                savePriorityWeightsConfig,
                saveProjectSelection,
                saveSprintFieldConfig,
                saveStoryPointsFieldConfig,
                saveTeamFieldConfig,
                seedSharedFieldConfigs,
                selectedProjectsDraft,
                selectedSprint,
                setActiveGroupDraftId,
                setAuthMode,
                setBoardAllWorkAvailable,
                setBoardBootstrapStatus,
                setBoardGroupsReadFailed,
                setBoardIdDraft,
                setBoardNameDraft,
                setCapacityEnabled,
                setCapacityFieldIdDraft,
                setCapacityFieldNameDraft,
                setCapacityProjectDraft,
                setDeliveryOwnerFieldIdDraft,
                setDeliveryOwnerFieldNameDraft,
                setEpmConfigDraft,
                setGroupDraft,
                setGroupDraftError,
                setGroupManageTab,
                setGroupPreferences,
                setGroupPreferencesSaving,
                setGroupSaving,
                setGroupsConfigConflict,
                setGroupsError,
                setGroupsLoading,
                setIssueTypesDraft,
                setParentNameFieldIdDraft,
                setParentNameFieldNameDraft,
                setPriorityWeightsDraft,
                setSelectedProjectsDraft,
                setSettingsSaveError,
                setSharedConfigReady,
                setSharedConfigRevision,
                setSprintFieldIdDraft,
                setSprintFieldNameDraft,
                setStoryPointsFieldIdDraft,
                setStoryPointsFieldNameDraft,
                setTeamFieldIdDraft,
                setTeamFieldNameDraft,
                setWorkspaceConfigConflict,
                sharedConfigReady,
                sharedConfigRevisionRef,
                scenarioSurfaceActive,
                sprintCatalogControllerRef,
                sprintFieldIdDraft,
                storyPointsFieldIdDraft,
                teamFieldIdDraft,
                trackSettingsAction,
                workConfig,
                workspaceConfigConflict,
            });
            const {
                activeDepartmentSettingsTab,
                activeSettingsModalTab,
                closeGroupManage,
                discardGroupDraftChanges,
                handleAdminSettingsTabKeyDown,
                handleDepartmentSettingsTabKeyDown,
                labelsTabEnabled,
                openBoardAdminScopeSettings,
                openBoardDepartmentSettings,
                openGroupManage,
                requestCloseGroupManage,
                selectAdminSettingsTab,
                selectDepartmentSettingsTab,
                settingsModalTabs,
                settingsSaveDisabled,
                settingsSaveHandler,
                settingsSaveLabel,
                settingsSaveTitle,
                settingsShowsSave,
                testGroupsConfigConnection: testFlatConfigConnection,
            } = useSettingsModal({
                BACKEND_URL,
                adminAccessAvailable,
                adminSettingsTab,
                canEditEpmConfiguration,
                canEditSharedConfiguration,
                departmentSettingsTab,
                discardEpmViewPreference: epmViewPreference.discard,
                discardWorkConfigDraft: workConfig.discard,
                epmConfigBaselineRef,
                epmConfigSaving,
                epmViewPreferenceDirty,
                epmViewPreferenceSaving: epmViewPreference.saving,
                firstRunConfigurationActive,
                firstRunConfigurationSession,
                groupDraft,
                groupManageTab,
                groupPreferences,
                groupSaving,
                groupsConfig,
                isEpmConfigDirty,
                isGroupDraftDirty,
                openEpmSettingsTab,
                performanceAdminAvailable,
                preferredSettingsTab,
                saveAllSettings,
                saveBlockedReason,
                setAdminSettingsTab,
                setBoardSearchIndex,
                setBoardSearchOpen,
                setBoardSearchQuery,
                setCapacityFieldSearchOpen,
                setCapacityFieldSearchQuery,
                setCapacityProjectSearchOpen,
                setCapacityProjectSearchQuery,
                setComponentSearchIndex,
                setComponentSearchOpen,
                setComponentSearchQuery,
                setDepartmentSettingsTab,
                setEpmConfigDraft,
                setExcludedEpicSearchIndex,
                setExcludedEpicSearchOpen,
                setExcludedEpicSearchQuery,
                setGroupDraftError,
                setGroupImportText,
                setGroupManageTab,
                setGroupTestMessage,
                setGroupTesting,
                setGroupsConfigConflict,
                setProjectSearchIndex,
                setProjectSearchOpen,
                setProjectSearchQuery,
                setSettingsSaveError,
                setShowGroupDiscardConfirm,
                setShowGroupImport,
                setShowGroupListMobile,
                setShowGroupManage,
                trackSettingsAction,
                userCanEditSettings,
                workConfigMode,
            });
            // Project config tests the saved configuration; every other tab keeps the connection test.
            const testGroupsConfigConnection = effectiveAdminTab(workConfigMode, groupManageTab) === 'project' ? workConfig.testSaved : testFlatConfigConnection;
            const shareViewHold = useShareViewHold();
            const shareViewTerminal = useShareViewApplyTerminal();
            const shareViewPlanningTableKey = useShareViewPlanningTableKey();
            const { linkedGroupId, autoSave: savingLinkedGroup } = useFirstRunShareGroup({
                groupPreferences, groupsConfig, saveFirstRunGroupPreferences, groupsLoading, groupsError, boardGroupsReadFailed,
            });
            const onboardingActiveSurface = showGroupManage ? 'settings' : selectedView === 'eng'
                ? deriveActiveEngMode({ showStats, showPlanning, showBoard, showMyTeam }) : selectedView;
            const onboardingBootstrapReady = groupsLoading === false && !groupsError && !serverConnectionError && onboardingAvailable && groupPreferences.onboardingRequired === false;
            const automaticTourReady = onboardingBootstrapReady && !linkedGroupId;
            const canStartOnboardingModule = React.useCallback(
                () => onboardingBootstrapReady && !isDashboardMobileViewport(),
                [onboardingBootstrapReady],
            );
            const onboarding = useOnboardingController({
                bootstrapReady: automaticTourReady,
                applyTerminal: shareViewTerminal,
                activeSurface: onboardingActiveSurface,
                completedModules: groupPreferences.completedOnboardingModules,
                setCompletedModules: (settlement) => setGroupPreferences((current) => ({
                    ...current,
                    completedOnboardingModules: settlement.completedModules,
                    onboardingDone: settlement.onboardingDone,
                })),
                completeModule: (moduleId) => requestCompleteOnboardingModule(BACKEND_URL, moduleId),
                resetModules: () => requestResetOnboardingModules(BACKEND_URL),
                prepareCatchUp: () => {
                    setSelectedView('eng');
                    setShowPlanning(false);
                    setShowStats(false);
                    setShowBoard(false);
                    setShowMyTeam(false);
                },
                closeSettings: closeGroupManage,
                trackSettingsAction,
                canStartModule: canStartOnboardingModule,
            });
            const onboardingReplayDisabled = Boolean(
                isGroupDraftDirty
                || groupSaving
                || epmConfigSaving
                || groupVisibilitySaving
                || onboarding.pending
            );



            useSettingsHotkeyEffect({
                closeAllTeamSearchDropdowns,
                epmConfigSaving,
                epmViewPreferenceDirty,
                epmViewPreferenceSaving: epmViewPreference.saving,
                firstRunConfigurationActive,
                firstRunConfigurationSession,
                groupManageTab,
                groupSaving,
                requestCloseGroupManage,
                saveAllSettings,
                setShowGroupDiscardConfirm,
                showGroupDiscardConfirm,
                showGroupManage,
                teamSearchOpen,
            });

            useJiraProjectSearchEffects({
                BACKEND_URL,
                boardIdDraft,
                boardSearchQuery,
                groupManageTab,
                projectSearchQuery,
                setBoardSearchRemoteLoading,
                setBoardSearchRemoteResults,
                setProjectSearchRemoteLoading,
                setProjectSearchRemoteResults,
                showGroupManage,
            });

            useTeamGroupSearchEffects({
                BACKEND_URL,
                adHocEpicSearchIndex,
                adHocEpicSearchQuery,
                componentSearchIndex,
                componentSearchQuery,
                excludedEpicSearchIndex,
                excludedEpicSearchQuery,
                filteredAdHocEpicSearchResults,
                filteredComponentSearchResults,
                filteredExcludedEpicSearchResults,
                groupManageTab,
                setAdHocEpicSearchIndex,
                setAdHocEpicSearchLoading,
                setAdHocEpicSearchResults,
                setComponentSearchIndex,
                setComponentSearchLoading,
                setComponentSearchResults,
                setExcludedEpicSearchIndex,
                setExcludedEpicSearchLoading,
                setExcludedEpicSearchResults,
                showGroupManage,
                workCatalogScope,
            });

            useJiraProjectCatalogEffects({
                boardSearchIndex,
                boardSearchResults,
                fetchJiraFields,
                issueTypeSearchIndex,
                issueTypeSearchResults,
                projectSearchIndex,
                projectSearchResults,
                setBoardSearchIndex,
                setIssueTypeSearchIndex,
                setProjectSearchIndex,
                showGroupManage,
            });

            useCapacityMappingEffects({
                capacityFieldSearchIndex,
                capacityFieldSearchResults,
                capacityProjectSearchIndex,
                capacityProjectSearchResults,
                setCapacityFieldSearchIndex,
                setCapacityProjectSearchIndex,
            });

            useSettingsTabGuardEffects({
                adminAccessAvailable, performanceAdminAvailable,
                canEditEpmConfiguration,
                canEditSharedConfiguration,
                groupManageTab,
                setAdminSettingsTab,
                setDepartmentSettingsTab,
                setGroupManageTab,
                showGroupManage,
            });

            useTeamGroupLabelEffects({
                activeGroupDraft,
                activeTeamAvailabilityKey,
                activeTeamResultsLimited,
                labelSearchDebounceRef,
                setTeamSearchIndex,
            });



            const registerSprintFetch = () => {
                const controller = new AbortController();
                sprintFetchControllersRef.current.add(controller);
                return controller;
            };

            const cleanupSprintFetch = (controller) => {
                if (!controller) return;
                sprintFetchControllersRef.current.delete(controller);
            };

            const activeGroup = React.useMemo(() => {
                return (visibleControlGroups || []).find(group => group.id === activeGroupId) || null;
            }, [visibleControlGroups, activeGroupId]);
            const { reviewGroupId, reviewGroupReady, guardedSetActiveGroupId, inheritedHintDismissals, dismissInheritedHint } = usePlanningGroupScope({ planningReviewGuardRef, activeGroup, groupsLoading, activeGroupId, setActiveGroupId, savedPrefs: savedPrefsRef.current });
            const activeGroupTeamLabels = React.useMemo(() => {
                return activeGroup?.teamLabels || {};
            }, [activeGroup]);

            const activeGroupAllocationSignature = JSON.stringify(activeGroup?.allocationTypes || []);
            const loadedAllocationSignatureRef = useRef(null);
            const activeGroupTeamIds = React.useMemo(() => {
                const seen = new Set();
                const ids = [];
                (activeGroup?.teamIds || []).forEach(teamId => {
                    const value = String(teamId || '').trim();
                    if (!value || seen.has(value)) return;
                    seen.add(value);
                    ids.push(value);
                });
                return ids;
            }, [activeGroup]);
            const sprintCatalogReady = sprintCatalogState.authority === 'validated'
                && availableSprints.length > 0
                && availableSprints.some(sprint => String(sprint.id) === String(selectedSprint));
            // The viewed quarter's own state, independent of a physical Sprint (quarter mode only); a catalog still held for the previous configuration (it adopts a new one in an effect) is not settled, or a Board scope starts and is cancelled.
            const quarterCatalogSettled = quarterMode && catalogContextKey(sprintCatalogState.context) === catalogContextKey(workContext)
                && sprintCatalogState.status !== 'unknown' && sprintCatalogState.status !== 'loading' && !sprintsLoading;
            const quarterAdmission = quarterMode ? resolveQuarterAdmission({
                quarter: activeQuarter, summaries: workBootstrap.summaries, missingByConfiguration: workBootstrap.missingByConfiguration,
                sprints: availableSprints, catalogSettled: quarterCatalogSettled, retainedSprintId: selectedSprint,
            }) : null;
            const quarterConfigurationReady = Boolean(quarterAdmission?.configuration) && quarterAdmission.status !== 'setup_required' && quarterCatalogSettled;
            const quarterUnavailable = Boolean(quarterAdmission) && selectedSprint === null && quarterCatalogSettled
                && ['setup_required', 'not_observed', 'no_configuration'].includes(quarterAdmission.status);
            const engSprintSelectorState = React.useMemo(() => resolveEngSprintSelectorState({
                boardMode: selectedView === 'eng' && showBoard,
                quarterMode, quarterConfigurationReady, workModel,
                catalogReady: sprintCatalogReady,
                bootstrapStatus: boardBootstrapStatus,
                capability: boardAllWorkAvailable,
                groupsLoading,
                groupsFailed: boardGroupsReadFailed,
                group: activeGroup,
                savedProjects: savedSelectedProjects,
                savedBoardId,
            }), [
                selectedView, showBoard, sprintCatalogReady, boardBootstrapStatus, quarterMode, quarterConfigurationReady, workModel,
                boardAllWorkAvailable, groupsLoading, boardGroupsReadFailed, activeGroup,
                savedSelectedProjects, savedBoardId,
            ]);
            const selectedScopeReadiness = boardStrictScope === 'allocation' ? engSprintSelectorState.allocationReadiness : boardStrictScope === 'component'
                ? engSprintSelectorState.componentReadiness
                : boardStrictScope === 'all_work'
                    ? engSprintSelectorState.allWorkReadiness
                    : 'ready';
            const strictBoardActive = boardScopeRequested && selectedScopeReadiness === 'ready';
            const acceptedEngSprintSelectorState = React.useMemo(() => resolveEngSprintSelectorState({
                boardMode: selectedView === 'eng' && showBoard,
                quarterMode, quarterConfigurationReady, workModel,
                catalogReady: sprintCatalogReady || ((sprintCatalogState.authority === 'auth_locked' || sprintCatalogState.selectionPreserved) && [...availableSprints, ...(sprintCatalogState.displaySnapshot?.sprints || [])].some(sprint => String(sprint.id) === String(selectedSprint))),
                bootstrapStatus: acceptedBoardConfigRef.current ? 'ready' : boardBootstrapStatus,
                capability: boardAllWorkAvailable,
                groupsLoading: acceptedGroupsConfigRef.current ? false : groupsLoading,
                groupsFailed: acceptedGroupsConfigRef.current ? false : boardGroupsReadFailed,
                group: activeGroup,
                savedProjects: savedSelectedProjects,
                savedBoardId,
            }), [
                selectedView, showBoard, sprintCatalogReady, sprintCatalogState.authority, sprintCatalogState.selectionPreserved, sprintCatalogState.displaySnapshot, availableSprints, selectedSprint, boardBootstrapStatus, quarterMode, quarterConfigurationReady, workModel,
                boardAllWorkAvailable, groupsLoading, boardGroupsReadFailed, activeGroup,
                savedSelectedProjects, savedBoardId,
            ]);
            const acceptedSelectedScopeReadiness = boardStrictScope === 'allocation' ? acceptedEngSprintSelectorState.allocationReadiness : boardStrictScope === 'component'
                ? acceptedEngSprintSelectorState.componentReadiness
                : boardStrictScope === 'all_work'
                    ? acceptedEngSprintSelectorState.allWorkReadiness
                    : 'ready';
            const strictBoardOwnerActive = boardScopeRequested && acceptedSelectedScopeReadiness === 'ready';
            const acceptedStrictBoardRevision = React.useMemo(() => JSON.stringify(stableAcceptedConfigValue({
                workspaceConfigRevision: sharedConfigRevision,
                departmentConfigRevision: groupsConfig.configRevision,
                department: activeGroup ? {
                    id: String(activeGroup.id || ''),
                    boardColumns: activeGroup.board?.columns || [],
                    components: [...new Set((activeGroup.missingInfoComponents || [])
                        .map(value => String(value || '').trim()).filter(Boolean))].sort(),
                    teams: [...activeGroupTeamIds].sort(), allocationTypes: activeGroup.allocationTypes || [],
                } : null,
                jiraAuthority: {
                    projects: (savedSelectedProjects || [])
                        .map(project => ({
                            key: String(project?.key || '').trim().toUpperCase(),
                            type: String(project?.type || '').trim(),
                        }))
                        .filter(project => project.key)
                        .sort((left, right) => left.key.localeCompare(right.key) || left.type.localeCompare(right.type)),
                    sourceBoardId: String(savedBoardId || '').trim(),
                },
                // A promoted workspace answers each viewed quarter with that configuration: a new id, revision or digest
                // restarts the Board stream. Unpromoted and Legacy-only boards keep their existing key.
                ...(workContext ? { workConfiguration: { id: workContext.id, revision: workContext.revision, digest: workContext.digest || null } } : {}),
            })), [
                sharedConfigRevision, groupsConfig.configRevision, activeGroup, activeGroupTeamIds,
                savedSelectedProjects, savedBoardId, workContextKey,
            ]);
            const statsTeamColorMap = React.useMemo(() => buildTeamColorMap(
                activeGroupTeamIds.map((teamId) => ({ id: teamId, name: resolveTeamName(teamId) }))
            ), [activeGroupTeamIds, teamNameLookup]);
            const resolveStatsTeamColor = React.useCallback(
                (teamId) => resolveTeamColor(teamId, statsTeamColorMap),
                [statsTeamColorMap]
            );
            const activeGroupMissingComponents = React.useMemo(() => {
                const seen = new Set();
                const names = [];
                (activeGroup?.missingInfoComponents || []).forEach((componentName) => {
                    const value = String(componentName || '').trim();
                    if (!value || seen.has(value)) return;
                    seen.add(value);
                    names.push(value);
                });
                return names;
            }, [activeGroup]);
            const activeGroupExcludedCapacityEpics = React.useMemo(() => {
                const seen = new Set();
                const keys = [];
                (activeGroup?.excludedCapacityEpics || []).forEach((epicKey) => {
                    const value = String(epicKey || '').trim().toUpperCase();
                    if (!value || seen.has(value)) return;
                    seen.add(value);
                    keys.push(value);
                });
                return keys;
            }, [activeGroup]);
            const activeGroupAdHocCapacityEpics = React.useMemo(() => {
                const seen = new Set();
                const keys = [];
                (activeGroup?.adHocCapacityEpics || []).forEach((epicKey) => {
                    const value = String(epicKey || '').trim().toUpperCase();
                    if (!value || seen.has(value)) return;
                    seen.add(value);
                    keys.push(value);
                });
                return keys;
            }, [activeGroup]);

            const activeGroupTeamSet = React.useMemo(() => new Set(activeGroupTeamIds), [activeGroupTeamIds]);
            const planningScopeKey = React.useMemo(() => {
                if (selectedSprint === null || !activeGroupId) return '';
                return buildPlanningScopeKey({ sprintId: selectedSprint, groupId: activeGroupId });
            }, [selectedSprint, activeGroupId]);
            const teamSelectionScopeKey = React.useMemo(() => {
                if (selectedSprint === null || !activeGroupId) return '';
                return buildTeamSelectionScopeKey({ sprintId: selectedSprint, groupId: activeGroupId });
            }, [selectedSprint, activeGroupId]);
            authResumeSnapshotRef.current = {
                version: 2,
                principal: authResumePrincipalRef.current,
                view: {
                    selectedView,
                    activeGroupId,
                    selectedSprint: selectedSprint === null ? '' : String(selectedSprint),
                    engMode: showPlanning ? 'planning' : showStats ? 'statistics' : scenarioSurfaceActive ? 'scenario' : showBoard ? 'board' : showMyTeam ? 'my-team' : 'catch-up',
                    settingsOpen: showGroupManage,
                    settingsTab: groupManageTab,
                },
                planning: null,
            };
            authResumeTeamsRef.current = normalizeSelectedTeams(selectedTeams);
            useEffect(() => {
                const captureAuthResume = () => {
                    if (authResumeCapturedRef.current) return true;
                    // A dirty Scenario draft rides the connection-recovery capsule, which bootstrap already consumes.
                    let scenarioSnapshot = null;
                    try { const snapshot = connectionRecoverySnapshotRef.current?.(); scenarioSnapshot = snapshot?.scenario ? snapshot : null; } catch (error) { scenarioSnapshot = null; }
                    const scenarioPreserved = !scenarioSnapshot || writeConnectionRecoveryState(getConnectionRecoveryStorage(window), { ...scenarioSnapshot, outage: { id: `auth-${Date.now().toString(36)}` } });
                    if (!scenarioPreserved) return false;
                    const current = planningReviewController.getState();
                    const pendingRecovery = pendingPlanningAuthResumeRef.current;
                    const required = Boolean(pendingRecovery || current.dirty || current.saving || current.unconfirmed || current.pendingOperation);
                    const principal = authResumePrincipalRef.current;
                    const tabStorage = getAuthResumeStorage(window);
                    if (!tabStorage || !principal?.workspaceId || !principal?.viewConfigId) return !required;
                    const planning = pendingRecovery || (required ? planningReviewController.capturePlanRecovery() : null);
                    if (required && !planning) return false;
                    const existing = pendingRecovery ? readAuthResumeState(tabStorage, principal) : null;
                    if (existing?.version === 2 && JSON.stringify(existing.planning) === JSON.stringify(pendingRecovery)) {
                        authResumeCapturedRef.current = true;
                        return true;
                    }
                    const retained = writeAuthResumeState(tabStorage, {
                        ...authResumeSnapshotRef.current,
                        ...(planning ? { view: { ...authResumeSnapshotRef.current.view, activeGroupId: planning.scope.groupId, selectedSprint: planning.scope.sprintId } } : {}),
                        planning: planning ? { ...planning, selectedTeams: pendingRecovery?.selectedTeams || authResumeTeamsRef.current } : null,
                    });
                    if (retained) authResumeCapturedRef.current = true;
                    return retained || !required;
                };
                const unregister = registerAuthResumeCapture(captureAuthResume);
                window.addEventListener(AUTH_REQUIRED_EVENT, captureAuthResume);
                if (readPendingAuthenticationRequired()) captureAuthResume();
                return () => { unregister(); window.removeEventListener(AUTH_REQUIRED_EVENT, captureAuthResume); };
            }, []);
            useEffect(() => {
                const resume = pendingShellAuthResumeRef.current;
                const settled = authResumeShellSettledRef.current;
                if (!resume || !settled || settled.has('group') || groupsLoading) return;
                const requestedGroup = String(resume.activeGroupId || '');
                const groupAvailable = requestedGroup && visibleControlGroups.some(group => String(group.id) === requestedGroup);
                if (groupAvailable) setActiveGroupId(requestedGroup);
                settled.add('group');
            }, [groupsLoading, visibleControlGroups, activeGroupId, authResumeStagedRevision]);
            useEffect(() => {
                const resume = pendingShellAuthResumeRef.current;
                const settled = authResumeShellSettledRef.current;
                if (!resume || !settled || settled.has('sprint') || sprintsLoading) return;
                const requestedSprint = availableSprints.find(sprint => String(sprint.id) === resume.selectedSprint);
                if (requestedSprint) {
                    setSelectedSprint(requestedSprint.id);
                    setSprintName(requestedSprint.name);
                }
                settled.add('sprint');
            }, [sprintsLoading, availableSprints, selectedSprint, authResumeStagedRevision]);
            const buildDefaultGroupState = (groupId) => {
                const storedTeamSelectionState = teamSelectionScopeKey
                    ? loadTeamSelectionState(getLocalStorage(), teamSelectionScopeKey)
                    : null;
                const liveTeamSelection = storedTeamSelectionState
                    ? resolveTeamSelectionHydrationState({
                        storedState: storedTeamSelectionState,
                        savedPrefsSelectedTeams: savedPrefsRef.current.selectedTeams,
                        savedPrefsSelectedTeam: savedPrefsRef.current.selectedTeam
                    }).selectedTeams
                    : selectedTeams;
                return {
                    sprintId: selectedSprint,
                    planningScopeKey,
                    teamIdsSignature: activeGroupTeamIds.join('|'), allocationSignature: activeGroupAllocationSignature,
                    productTasks: [],
                    techTasks: [],
                    loadedProductTasks: [],
                    loadedTechTasks: [],
                    tasksFetched: false,
                    readyToCloseProductTasks: [],
                    readyToCloseTechTasks: [],
                    missingPlanningInfoTasks: [],
                    missingInfoEpics: [], backlogProductEpics: [], backlogTechEpics: [],
                    productEpicsInScope: [],
                    techEpicsInScope: [],
                    readyToCloseProductEpicsInScope: [],
                    readyToCloseTechEpicsInScope: [],
                    techLoaded: false,
                    error: '',
                    engStatusFilter: initialEngFilters.status,
                    engPriorityFilter: initialEngFilters.priority, engProjectTrackFilter: undefined, engAllocationFilter: savedEngAllocationFilter,
                    showTech: savedPrefsRef.current.showTech ?? true,
                    showProduct: savedPrefsRef.current.showProduct ?? true,
                    groupByInitiativeChoice: savedPrefsRef.current.groupByInitiativeChoice ?? null,
                    selectedTeams: liveTeamSelection,
                    showPlanning,
                    showStats,
                    showBoard, showMyTeam,
                    boardView: null,
                    engBoardFilterSelection: {},
                    showDependencies: true,
                    epicDetails: {},
                    ...buildDefaultStatsGroupState(savedPrefsRef.current, { resolveStatsView, resolveStatsGraphMode, resolveBurndownMetric, resolveCohortGroupBy }),
                    ...buildDefaultScenarioGroupState(savedPrefsRef.current.scenarioLaneMode),
                    hideExcludedStats: savedPrefsRef.current.hideExcludedStats ?? true,
                    showMissingAlert: savedPrefsRef.current.showMissingAlert ?? true,
                    showBlockedAlert: savedPrefsRef.current.showBlockedAlert ?? true,
                    showPostponedAlert: savedPrefsRef.current.showPostponedAlert ?? true,
                    showBacklogAlert: savedPrefsRef.current.showBacklogAlert ?? true,
                    showMissingTeamAlert: savedPrefsRef.current.showMissingTeamAlert ?? true,
                    showMissingLabelsAlert: savedPrefsRef.current.showMissingLabelsAlert ?? true,
                    showNeedsStoriesAlert: savedPrefsRef.current.showNeedsStoriesAlert ?? savedPrefsRef.current.showCreateStoriesAlert ?? savedPrefsRef.current.showWaitingAlert ?? true,
                    showWaitingAlert: savedPrefsRef.current.showWaitingAlert ?? true,
                    showEmptyEpicAlert: savedPrefsRef.current.showEmptyEpicAlert ?? true,
                    showDoneEpicAlert: savedPrefsRef.current.showDoneEpicAlert ?? true,
                    showAlertsPanel: savedPrefsRef.current.showAlertsPanel ?? true,
                    dismissedAlertKeys: [],
                    dependencyData: {},
                    dependencyFocus: null,
                    dependencyLookupCache: {},
                    dependencyLookupLoading: false
                };
            };

            const buildGroupStateSnapshot = () => ({
                sprintId: selectedSprint,
                planningScopeKey,
                teamIdsSignature: activeGroupTeamIds.join('|'), allocationSignature: activeGroupAllocationSignature,
                productTasks,
                techTasks,
                loadedProductTasks,
                loadedTechTasks,
                tasksFetched,
                readyToCloseProductTasks,
                readyToCloseTechTasks,
                missingPlanningInfoTasks,
                missingInfoEpics, backlogProductEpics, backlogTechEpics,
                productEpicsInScope,
                techEpicsInScope,
                readyToCloseProductEpicsInScope,
                readyToCloseTechEpicsInScope,
                techLoaded,
                error,
                engStatusFilter,
                engPriorityFilter, engProjectTrackFilter, engAllocationFilter,
                showTech,
                showProduct,
                groupByInitiativeChoice,
                selectedTeams,
                showPlanning,
                showStats,
                showBoard, showMyTeam,
                boardView,
                engBoardFilterSelection,
                showDependencies,
                epicDetails,
                ...snapshotStatsGroupState({ statsView, statsGraphMode, burnoutData, burnoutLoading, burnoutError, burnoutAssigneeFilter, burndownMetric, cohortData, cohortLoading, cohortError, cohortStartQuarter, cohortEndQuarter, cohortMode, cohortClosedStartQuarter, cohortClosedEndQuarter, cohortLastN, cohortGroupBy, cohortProjectFilter, cohortExcludeAdHoc, cohortExcludeCapacity, cohortStatusToggles, cohortSelectedRow }),
                ...scenarioGroupValues,
                hideExcludedStats,
                showMissingAlert,
                showBlockedAlert,
                showPostponedAlert,
                showBacklogAlert,
                showMissingTeamAlert,
                showMissingLabelsAlert,
                showNeedsStoriesAlert,
                showWaitingAlert,
                showEmptyEpicAlert,
                showDoneEpicAlert,
                showAlertsPanel,
                dismissedAlertKeys,
                dependencyData,
                dependencyFocus,
                dependencyLookupCache,
                dependencyLookupLoading
            });

            const applyGroupState = (state) => {
                const nextState = state || buildDefaultGroupState(activeGroupId);
                restoringGroupRef.current = true;
                resetScenarioTransientRefs({ scenarioIssueRefMap, scenarioEdgeUpdatePendingRef, scenarioFocusRestoreRef, scenarioSkipAutoCollapseRef, scenarioTeamCollapseInitRef, scenarioEdgeFrameRef, scenarioScrollFrameRef, scenarioResizeFrameRef, scenarioPendingScrollRef });
                alertDismissedRef.current = false;
                epicRefMap.current = new Map();
                setProductTasks(nextState.productTasks || []);
                setTechTasks(nextState.techTasks || []);
                setLoadedProductTasks(nextState.loadedProductTasks || []);
                setLoadedTechTasks(nextState.loadedTechTasks || []);
                setTasksFetched(Boolean(nextState.tasksFetched));
                setReadyToCloseProductTasks(nextState.readyToCloseProductTasks || []);
                setReadyToCloseTechTasks(nextState.readyToCloseTechTasks || []);
                setMissingPlanningInfoTasks(nextState.missingPlanningInfoTasks || []);
                setMissingInfoEpics(nextState.missingInfoEpics || []); setBacklogProductEpics(nextState.backlogProductEpics || []); setBacklogTechEpics(nextState.backlogTechEpics || []);
                setProductEpicsInScope(nextState.productEpicsInScope || []);
                setTechEpicsInScope(nextState.techEpicsInScope || []);
                setReadyToCloseProductEpicsInScope(nextState.readyToCloseProductEpicsInScope || []);
                setReadyToCloseTechEpicsInScope(nextState.readyToCloseTechEpicsInScope || []);
                setTechLoaded(Boolean(nextState.techLoaded));
                setError(nextState.error || '');
                setEngStatusFilter(nextState.engStatusFilter ?? null);
                setEngPriorityFilter(nextState.engPriorityFilter ?? null); setEngProjectTrackFilter(Array.isArray(nextState.engProjectTrackFilter) ? nextState.engProjectTrackFilter : undefined); setEngAllocationFilter(Array.isArray(nextState.engAllocationFilter) ? nextState.engAllocationFilter : undefined);
                setShowTech(nextState.showTech ?? true);
                setShowProduct(nextState.showProduct ?? true);
                setGroupByInitiativeChoice(nextState.groupByInitiativeChoice ?? null);
                setSelectedTeams(normalizeSelectedTeams(nextState.selectedTeams));
                setShowPlanning(nextState.showPlanning ?? false);
                setShowStats(nextState.showStats ?? false);
                setShowBoard(nextState.showBoard ?? false);
                setShowMyTeam(nextState.showMyTeam ?? false);
                setBoardView(nextState.boardView ?? null);
                setEngBoardFilterSelection(nextState.engBoardFilterSelection ?? {});
                setShowDependencies(true);
                setEpicDetails(nextState.epicDetails || {});
                applyStatsGroupState(nextState, { setStatsView, setStatsGraphMode, setBurnoutData, setBurnoutLoading, setBurnoutError, setBurnoutAssigneeFilter, setBurndownMetric, setCohortData, setCohortLoading, setCohortError, setCohortStartQuarter, setCohortEndQuarter, setCohortMode, setCohortClosedStartQuarter, setCohortClosedEndQuarter, setCohortLastN, setCohortGroupBy, setCohortProjectFilter, setCohortExcludeAdHoc, setCohortExcludeCapacity, setCohortStatusToggles, setCohortSelectedRow }, { resolveStatsView, resolveStatsGraphMode, resolveBurndownMetric, resolveCohortGroupBy });
                applyScenarioGroupState({ setScenarioData, setScenarioError, setScenarioLaneMode, setScenarioCollapsedLanes, setScenarioEpicFocus, setScenarioRangeOverride, setScenarioScrollTop, setScenarioScrollLeft, setScenarioViewportHeight, setScenarioHoverKey, setScenarioFlashKey, setScenarioLayout, setScenarioEdgeRender, setScenarioTooltip, setScenarioLoading }, nextState);
                setHideExcludedStats(nextState.hideExcludedStats ?? true);
                setShowMissingAlert(nextState.showMissingAlert ?? true);
                setShowBlockedAlert(nextState.showBlockedAlert ?? true);
                setShowPostponedAlert(nextState.showPostponedAlert ?? true);
                setShowBacklogAlert(nextState.showBacklogAlert ?? true);
                setShowMissingTeamAlert(nextState.showMissingTeamAlert ?? true);
                setShowMissingLabelsAlert(nextState.showMissingLabelsAlert ?? true);
                setShowNeedsStoriesAlert(nextState.showNeedsStoriesAlert ?? nextState.showCreateStoriesAlert ?? nextState.showWaitingAlert ?? true);
                setShowWaitingAlert(nextState.showWaitingAlert ?? true);
                setShowEmptyEpicAlert(nextState.showEmptyEpicAlert ?? true);
                setShowDoneEpicAlert(nextState.showDoneEpicAlert ?? true);
                setShowAlertsPanel(nextState.showAlertsPanel ?? true);
                setDismissedAlertKeys(nextState.dismissedAlertKeys || []);
                setAlertCelebrationPieces([]);
                setDependencyData(nextState.dependencyData || {}); setDependencyIncomplete(false);
                setDependencyFocus(nextState.dependencyFocus || null);
                setDependencyLookupCache(nextState.dependencyLookupCache || {});
                setDependencyLookupLoading(false);
                setLoading(false);
                window.setTimeout(() => {
                    restoringGroupRef.current = false;
                }, 0);
            };

            const groupStateSnapshot = React.useMemo(() => buildGroupStateSnapshot(), [
                selectedSprint, missingInfoEpics, backlogProductEpics, backlogTechEpics,
                planningScopeKey,
                activeGroupTeamIds.join('|'), activeGroupAllocationSignature,
                productTasks,
                techTasks,
                loadedProductTasks,
                loadedTechTasks,
                tasksFetched,
                readyToCloseProductTasks,
                readyToCloseTechTasks,
                missingPlanningInfoTasks,
                productEpicsInScope,
                techEpicsInScope,
                readyToCloseProductEpicsInScope,
                readyToCloseTechEpicsInScope,
                techLoaded,
                error,
                engStatusFilter,
                engPriorityFilter, engProjectTrackFilter, engAllocationFilter,
                showTech,
                showProduct,
                groupByInitiativeChoice,
                selectedTeams,
                selectedTasks,
                planningSelectionMode,
                showPlanning,
                showStats,
                showBoard, showMyTeam,
                boardView,
                engBoardFilterSelection,
                showDependencies,
                epicDetails,
                statsView,
                statsGraphMode,
                burnoutData,
                burnoutLoading,
                burnoutError,
                burnoutAssigneeFilter,
                burndownMetric,
                cohortData,
                cohortLoading,
                cohortError,
                cohortStartQuarter,
                cohortEndQuarter,
                cohortMode,
                cohortClosedStartQuarter,
                cohortClosedEndQuarter,
                cohortLastN,
                cohortGroupBy,
                cohortProjectFilter,
                cohortExcludeAdHoc,
                cohortExcludeCapacity,
                cohortStatusToggles,
                cohortSelectedRow,
                scenarioGroupValues,
                hideExcludedStats,
                showMissingAlert,
                showBlockedAlert,
                showPostponedAlert,
                showBacklogAlert,
                showMissingTeamAlert,
                showMissingLabelsAlert,
                showNeedsStoriesAlert,
                showWaitingAlert,
                showEmptyEpicAlert,
                showDoneEpicAlert,
                showAlertsPanel,
                dismissedAlertKeys,
                dependencyData,
                dependencyFocus,
                dependencyLookupCache,
                dependencyLookupLoading
            ]);

            useEffect(() => {
                if (!activeGroupId) return;
                if (activeGroupRef.current !== activeGroupId) return;
                if (planningScopeKey && planningHydratedScopeRef.current !== planningScopeKey) return;
                groupStateRef.current.set(activeGroupId, stripPendingOverlays(issueEditStateRef.current.reconcileSnapshot(groupStateSnapshot), issueEditStateRef.current.planningEntries()));
            }, [activeGroupId, groupStateSnapshot, planningScopeKey]);

            useEffect(() => {
                if (!activeGroupId) return;
                if (activeGroupRef.current === activeGroupId) return;
                activeGroupRef.current = activeGroupId;
                const cached = groupStateRef.current.get(activeGroupId);
                const matchesScope = cached &&
                    cached.planningScopeKey === planningScopeKey &&
                    cached.sprintId === selectedSprint &&
                    cached.teamIdsSignature === activeGroupTeamIds.join('|') && cached.allocationSignature === activeGroupAllocationSignature;
                if (matchesScope) {
                    applyGroupState(overlaySnapshot(issueEditStateRef.current.reconcileSnapshot(cached), issueEditStateRef.current.planningEntries()));
                } else {
                    const fallback = buildDefaultGroupState(activeGroupId);
                    groupStateRef.current.set(activeGroupId, fallback);
                    applyGroupState(fallback);
                }
                setShowGroupDropdown(false);
            }, [activeGroupId]);

            useEffect(() => {
                if (!planningScopeKey || !activeGroupId || selectedSprint === null) return;
                if (planningHydratedScopeRef.current === planningScopeKey) return;
                const cached = activeGroupId ? groupStateRef.current.get(activeGroupId) : null;
                if (cached &&
                    cached.planningScopeKey === planningScopeKey &&
                    cached.sprintId === selectedSprint &&
                    cached.teamIdsSignature === activeGroupTeamIds.join('|') && cached.allocationSignature === activeGroupAllocationSignature) {
                    planningHydratedScopeRef.current = planningScopeKey;
                    return;
                }
                const fallback = buildDefaultGroupState(activeGroupId);
                groupStateRef.current.set(activeGroupId, fallback);
                applyGroupState(fallback);
                planningHydratedScopeRef.current = planningScopeKey;
            }, [planningScopeKey, activeGroupId, selectedSprint, activeGroupTeamIds.join('|')]);

            useEffect(() => {
                const resume = pendingShellAuthResumeRef.current;
                const settled = authResumeShellSettledRef.current;
                if (!resume || !settled?.has('group') || !settled.has('sprint')) return;
                const requestedGroupAvailable = resume.activeGroupId
                    && visibleControlGroups.some(group => String(group.id) === resume.activeGroupId);
                if (requestedGroupAvailable && String(activeGroupId) !== resume.activeGroupId) return;
                const requestedSprint = availableSprints.find(sprint => String(sprint.id) === resume.selectedSprint);
                if (requestedSprint && String(selectedSprint) !== resume.selectedSprint) return;
                if (planningScopeKey && planningHydratedScopeRef.current !== planningScopeKey) return;
                if (!sharedConfigReady || !epmHomeReadReady) return;

                // An old-bundle capsule (ENG Scenario no longer exists) maps to EPM Scenario once EPM access has resolved as available
                // (the epmHomeReadReady wait above covers a null access) and to ENG Catch Up otherwise.
                const legacyEngScenario = resume.selectedView === 'eng' && resume.engMode === 'scenario';
                const nextView = (resume.selectedView === 'epm' || (legacyEngScenario && !isCompletedSprintSelected)) && showEpmNavigation ? 'epm' : 'eng';
                const unavailableMode = (resume.engMode === 'planning' && isCompletedSprintSelected)
                    || (resume.engMode === 'scenario' && isCompletedSprintSelected)
                    // An EPM Scenario capsule never becomes ENG Scenario when EPM navigation is unavailable.
                    || (resume.engMode === 'scenario' && nextView !== 'epm');
                const nextMode = unavailableMode ? 'catch-up' : resume.engMode;
                setSelectedView(nextView);
                setShowPlanning(nextMode === 'planning');
                setShowStats(nextMode === 'statistics');
                setEpmSurface(nextView === 'epm' && nextMode === 'scenario' ? 'scenario' : 'projects');
                setShowBoard(nextMode === 'board');
                setShowMyTeam(nextMode === 'my-team');

                const settingsTabPermitted = resume.settingsTab === 'connections'
                    || DEPARTMENT_SETTINGS_TAB_IDS.has(resume.settingsTab)
                    || (resume.settingsTab === 'epm' && canEditEpmConfiguration)
                    || (ADMIN_SETTINGS_TAB_IDS.has(resume.settingsTab) && canEditSharedConfiguration);
                if (resume.settingsOpen && settingsTabPermitted) {
                    setGroupManageTab(resume.settingsTab);
                    setShowGroupManage(true);
                } else {
                    setShowGroupManage(false);
                }
                pendingShellAuthResumeRef.current = null;
                authResumeShellSettledRef.current = null;
                clearAuthResumeWhenSettled();
            }, [
                activeGroupId, selectedSprint, selectedSprintState, planningScopeKey, visibleControlGroups, availableSprints,
                sharedConfigReady, epmHomeReadReady, showEpmNavigation,
                canEditEpmConfiguration, canEditSharedConfiguration, clearAuthResumeWhenSettled,
                authResumeStagedRevision,
            ]);

            useEffect(() => {
                if (!showPlanning) {
                    renderedLayoutRef.current.planningOffset = 0; setPlanningOffset(0);
                }
            }, [showPlanning]);

            useEffect(() => {
                if (showPlanning && isCompletedSprintSelected) {
                    setShowPlanning(false);
                }
            }, [showPlanning, isCompletedSprintSelected]);


            useEffect(() => {
                if (!showSprintDropdown) return;
                const dropdownNode = getActiveDropdownNode(sprintDropdownRefs);
                const optionEl = dropdownNode?.querySelector('.sprint-dropdown-option.is-active');
                const listEl = dropdownNode?.querySelector('.sprint-dropdown-list');
                if (!optionEl) return;
                if (!listEl) return;

                const optionTop = optionEl.offsetTop;
                const optionBottom = optionTop + optionEl.offsetHeight;
                const viewportTop = listEl.scrollTop;
                const viewportBottom = viewportTop + listEl.clientHeight;
                const padding = 8;

                if (optionTop < viewportTop) {
                    listEl.scrollTop = Math.max(0, optionTop - padding);
                } else if (optionBottom > viewportBottom) {
                    listEl.scrollTop = Math.max(0, optionBottom - listEl.clientHeight + padding);
                }
            }, [showSprintDropdown, sprintActiveOptionIndex, sprintSearch, filteredSprints?.length, compactStickyVisible]);

            const resetSprintScopedState = React.useCallback(() => {
                abortSprintFetches();
                setDependencyData({}); setDependencyIncomplete(false);
                setDependencyFocus(null);
                setDependencyLookupCache({});
                setDependencyLookupLoading(false);
                setMissingPlanningInfoTasks([]);
                setBacklogProductEpics([]);
                setBacklogTechEpics([]);
                setScenarioData(null);
                setScenarioError('');
                setScenarioRangeOverride(null);
                setScenarioEpicFocus(null);
                scenarioIssueRefMap.current.clear();
                scenarioPendingScrollRef.current = null;
                scenarioEdgeUpdatePendingRef.current = false;
                scenarioTooltipAnchorRef.current = null;
                if (scenarioEdgeFrameRef.current) {
                    window.cancelAnimationFrame(scenarioEdgeFrameRef.current);
                    scenarioEdgeFrameRef.current = null;
                }
                setScenarioEdgeRender({ width: 0, height: 0, paths: [] });
                setScenarioHoverKey(null);
                setScenarioFlashKey(null);
                setScenarioTooltip(prev => (prev.visible ? { ...prev, visible: false } : prev));
            }, [abortSprintFetches]);

            useEffect(() => {
                if (!selectedSprint) return;
                resetSprintScopedState();
            }, [selectedSprint, resetSprintScopedState]);

            useEffect(() => {
                if (!selectedSprint) return;
                setTasksFetched(false);
                setProductTasks([]);
                setTechTasks([]);
                setLoadedProductTasks([]);
                setLoadedTechTasks([]);
                setTechLoaded(false);
                sprintLoadRef.current = { sprintId: selectedSprint, product: false, tech: false };
                lastLoadedSprintRef.current = null;
            }, [selectedSprint]);

            // Scope as the Scenario run sees it; team ids compare by value, not array identity.
            const scenarioSelectedTeamsKey = scenarioSelectedTeamKey(selectedTeams);
            const scenarioScopeSignature = JSON.stringify([activeGroupId, selectedSprint, workContext?.id || '', scenarioSelectedTeamsKey]);
            const scenarioLastLeftScopeRef = useRef(null), scenarioWasSurfaceActiveRef = useRef(false);
            useEffect(() => {
                if (scenarioSurfaceActive) {
                    // Returning to the EPM surface in the scope it was left in keeps the rendered data (a dirty draft stays on screen).
                    const scopeUnchanged = scenarioLastLeftScopeRef.current === scenarioScopeSignature;
                    if (!restoringGroupRef.current && !scopeUnchanged) {
                        setScenarioData(null);
                        setScenarioError('');
                    }
                    scenarioLastLeftScopeRef.current = null;
                } else if (scenarioWasSurfaceActiveRef.current) {
                    scenarioLastLeftScopeRef.current = scenarioScopeSignature;
                }
                scenarioWasSurfaceActiveRef.current = scenarioSurfaceActive;
            }, [scenarioSurfaceActive]);

            useEffect(() => {
                if (scenarioSurfaceActive) return;
                scenarioIssueRefMap.current.clear();
                scenarioEdgeUpdatePendingRef.current = false;
                if (scenarioEdgeFrameRef.current) {
                    window.cancelAnimationFrame(scenarioEdgeFrameRef.current);
                    scenarioEdgeFrameRef.current = null;
                }
                if (scenarioScrollFrameRef.current) {
                    window.cancelAnimationFrame(scenarioScrollFrameRef.current);
                    scenarioScrollFrameRef.current = null;
                }
                if (scenarioResizeFrameRef.current) {
                    window.cancelAnimationFrame(scenarioResizeFrameRef.current);
                    scenarioResizeFrameRef.current = null;
                }
                scenarioPendingScrollRef.current = null;
                setScenarioEdgeRender({ width: 0, height: 0, paths: [] });
                setScenarioHoverKey(null);
                setScenarioFlashKey(null);
                setScenarioTooltip(prev => (prev.visible ? { ...prev, visible: false } : prev));
                setScenarioLayout({ width: 0, height: 0 });
            }, [scenarioSurfaceActive]);

            useEffect(() => {
                const handleClickOutside = (event) => {
                    const node = getActiveDropdownNode(teamDropdownRefs);
                    if (!node) return;
                    if (!node.contains(event.target)) {
                        setShowTeamDropdown(false);
                    }
                };
                document.addEventListener('mousedown', handleClickOutside);
                return () => document.removeEventListener('mousedown', handleClickOutside);
            }, [compactStickyVisible]);

            useEffect(() => {
                const handleClickOutside = (event) => {
                    const node = getActiveDropdownNode(sprintDropdownRefs);
                    if (!node) return;
                    if (!node.contains(event.target)) {
                        setShowSprintDropdown(false);
                        setSprintActiveOptionIndex(0);
                        sprintSelectorOriginRef.current = null;
                    }
                };
                document.addEventListener('mousedown', handleClickOutside);
                return () => document.removeEventListener('mousedown', handleClickOutside);
            }, [compactStickyVisible]);

            useEffect(() => {
                const handleClickOutside = (event) => {
                    const node = getActiveDropdownNode(groupDropdownRefs);
                    if (!node) return;
                    if (!node.contains(event.target)) {
                        setShowGroupDropdown(false);
                    }
                };
                document.addEventListener('mousedown', handleClickOutside);
                return () => document.removeEventListener('mousedown', handleClickOutside);
            }, [compactStickyVisible]);

            useEffect(() => {
                const handleClickOutside = (event) => {
                    const node = getActiveDropdownNode(epmProjectDropdownRefs);
                    if (!node) return;
                    if (!node.contains(event.target)) {
                        setShowEpmProjectDropdown(false);
                    }
                };
                document.addEventListener('mousedown', handleClickOutside);
                return () => document.removeEventListener('mousedown', handleClickOutside);
            }, [compactStickyVisible]);

            useEffect(() => {
                const handleClickOutside = (event) => {
                    const node = getActiveDropdownNode(epmSubGoalFilterDropdownRefs);
                    if (!node) return;
                    if (!node.contains(event.target)) {
                        setShowEpmSubGoalFilterDropdown(false);
                    }
                };
                document.addEventListener('mousedown', handleClickOutside);
                return () => document.removeEventListener('mousedown', handleClickOutside);
            }, [compactStickyVisible]);

            useEffect(() => {
                const handleClickOutside = (event) => {
                    const node = getActiveDropdownNode(epmSortDropdownRefs);
                    if (!node) return;
                    if (!node.contains(event.target)) {
                        setShowEpmSortDropdown(false);
                    }
                };
                document.addEventListener('mousedown', handleClickOutside);
                return () => document.removeEventListener('mousedown', handleClickOutside);
            }, [compactStickyVisible]);

            useEffect(() => {
                const handle = window.setTimeout(() => {
                    setSearchQuery(searchInput);
                }, 200);
                return () => window.clearTimeout(handle);
            }, [searchInput]);

            useEffect(() => {
                const handleKey = (event) => {
                    if (readPendingAuthenticationRequired()) return;
                    if (event.key !== '/') return;
                    const target = event.target;
                    if (target) {
                        const tag = target.tagName?.toLowerCase();
                        if (tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable) {
                            return;
                        }
                    }
                    event.preventDefault();
                    searchInputRef.current?.focus();
                };
                window.addEventListener('keydown', handleKey);
                return () => window.removeEventListener('keydown', handleKey);
            }, []);

            useEffect(() => {
                if (searchInput !== searchQuery) {
                    setSearchInput(searchQuery || '');
                }
            }, [searchQuery]);

            useEffect(() => {
                const handleScroll = () => {
                    setShowBackToTop(window.scrollY > 120);
                };
                handleScroll();
                window.addEventListener('scroll', handleScroll, { passive: true });
                return () => window.removeEventListener('scroll', handleScroll);
            }, []);

            useEffect(() => {
                saveUiPrefs({
                    selectedView,
                    epmTab,
                    epmSelectedProjectId,
                    epmProjectSort,
                    engEpicSort, planningTeamsEffortExpanded: teamsEffortExpanded, planningInheritedHintDismissals: inheritedHintDismissals,
                    selectedSprint, sprintName, sprintCatalog: sprintCatalogCacheRef.current,
                    selectedQuarter: quarterIntent.quarter,
                    selectedTeams,
                    activeGroupId,
                    showPlanning,
                    showStats,
                    showBoard, showMyTeam,
                    showDependencies,
                    showTech,
                    showProduct,
                    engStatusFilter,
                    engPriorityFilter, engAllocationFilter,
                    groupByInitiativeChoice,
                    searchQuery,
                    statsView,
                    statsGraphMode,
                    burnoutAssigneeFilter,
                    burndownMetric,
                    cohortStartQuarter,
                    cohortEndQuarter,
                    cohortMode,
                    cohortClosedStartQuarter,
                    cohortClosedEndQuarter,
                    cohortLastN,
                    cohortGroupBy,
                    cohortProjectFilter,
                    cohortExcludeAdHoc,
                    cohortExcludeCapacity,
                    cohortStatusToggles,
                    excludedCapacityStartSprintId,
                    excludedCapacityEndSprintId,
                    excludedCapacitySelectedEpicKeys,
                    excludedCapacityChartMode,
                    excludedCapacityMetric,
                    projectTrackCapacitySide,
                    projectTrackMode,
                    projectTrackExcludeAdHoc,
                    projectTrackExcludeExcludedCapacity,
                    scenarioLaneMode,
                    hideExcludedStats,
                    showMissingAlert,
                    showBlockedAlert,
                    showPostponedAlert,
                    showBacklogAlert,
                    showMissingTeamAlert,
                    showMissingLabelsAlert,
                    showNeedsStoriesAlert,
                    showWaitingAlert,
                    showEmptyEpicAlert,
                    showDoneEpicAlert,
                    showAlertsPanel,
                    groupVisibilityPreferences: { visibleGroupIds: groupPreferences.visibleGroupIds || [], activeGroupId: groupPreferences.activeGroupId || activeGroupId }
                });
            }, [
                selectedView,
                epmTab,
                epmSelectedProjectId,
                epmProjectSort,
                engEpicSort, teamsEffortExpanded, inheritedHintDismissals,
                selectedSprint, sprintName, quarterIntent.quarter,
                selectedTeams,
                activeGroupId,
                showPlanning,
                showStats,
                showBoard, showMyTeam,
                showDependencies,
                showTech,
                showProduct,
                engStatusFilter,
                engPriorityFilter, engAllocationFilter,
                groupByInitiativeChoice,
                searchQuery,
                statsView,
                statsGraphMode,
                burnoutAssigneeFilter,
                burndownMetric,
                cohortStartQuarter,
                cohortEndQuarter,
                cohortMode,
                cohortClosedStartQuarter,
                cohortClosedEndQuarter,
                cohortLastN,
                cohortGroupBy,
                cohortProjectFilter,
                cohortExcludeAdHoc,
                cohortExcludeCapacity,
                cohortStatusToggles,
                excludedCapacityStartSprintId,
                excludedCapacityEndSprintId,
                excludedCapacitySelectedEpicKeys,
                excludedCapacityChartMode,
                excludedCapacityMetric,
                projectTrackCapacitySide,
                projectTrackMode,
                projectTrackExcludeAdHoc,
                projectTrackExcludeExcludedCapacity,
                scenarioLaneMode,
                hideExcludedStats,
                showMissingAlert,
                showBlockedAlert,
                showPostponedAlert,
                showBacklogAlert,
                showMissingTeamAlert,
                showMissingLabelsAlert,
                showNeedsStoriesAlert,
                showWaitingAlert,
                showEmptyEpicAlert,
                showDoneEpicAlert,
                showAlertsPanel,
                groupPreferences.visibleGroupIds, groupPreferences.activeGroupId
            ]);

            const loadConfig = async ({ preserveEpmDraft = false, replaceWorkspaceDrafts = false } = {}) => {
                const saveReadFence = boardConfigSaveReadFenceRef.current;
                const readGeneration = saveReadFence
                    ? boardConfigReadGenerationRef.current
                    : boardConfigReadGenerationRef.current + 1;
                if (!saveReadFence) boardConfigReadGenerationRef.current = readGeneration;
                const shouldApplyResult = () => saveReadFence === 0
                    && boardConfigSaveReadFenceRef.current === 0
                    && boardConfigReadGenerationRef.current === readGeneration;
                const epmRequestGeneration = epmConfigDraftGenerationRef.current;
                const shouldPreserveEpmDraft = () => preserveEpmDraft
                    || epmConfigDraftGenerationRef.current !== epmRequestGeneration;
                const draftReadGuard = createSettingsDraftReadGuard(() => settingsDraftSnapshotRef.current);
                const initiallyDirtyDrafts = {
                    projects: isProjectsDraftDirty,
                    board: isBoardConfigDirty,
                    capacity: isCapacityDraftDirty,
                    priorityWeights: isPriorityWeightsDirty,
                    issueTypes: isIssueTypesDraftDirty,
                    sprintField: isSprintFieldDirty,
                    parentNameField: isParentNameFieldDirty,
                    storyPointsField: isStoryPointsFieldDirty,
                    teamField: isTeamFieldDirty,
                    deliveryOwnerField: isDeliveryOwnerFieldDirty,
                };
                const shouldPreserveSettingsDraft = section => !replaceWorkspaceDrafts && (
                    initiallyDirtyDrafts[section] || draftReadGuard.draftChanged(section)
                );
                const shouldPreserveFallbackDraft = section => initiallyDirtyDrafts[section]
                    || draftReadGuard.draftChanged(section);
                const sprintCatalogGenerationAtStart = sprintCatalogControllerRef.current.getState().generation;
                setSharedConfigReady(false);
                setBoardBootstrapStatus('loading');
                try {
                    let config = await fetchBootstrapConfig(BACKEND_URL);
                    if (!shouldApplyResult()) return false;
                    const currentSprintCatalogState = sprintCatalogControllerRef.current.getState();
                    if (shouldReconcileSprintCatalogSource(
                        sprintCatalogGenerationAtStart,
                        currentSprintCatalogState,
                        config.sprintCatalogSource || null,
                    )) {
                        try {
                            config = await fetchBootstrapConfig(BACKEND_URL);
                        } catch (error) {
                            sprintCatalogControllerRef.current.invalidate('catalog_identity_changed');
                            throw error;
                        }
                        if (!shouldApplyResult()) return false;
                        if (!sprintCatalogSourcesEqual(
                            sprintCatalogControllerRef.current.getState(),
                            config.sprintCatalogSource || null,
                        )) {
                            sprintCatalogControllerRef.current.invalidate('catalog_identity_changed');
                        }
                    } else {
                        sprintCatalogControllerRef.current.acceptSource(config.sprintCatalogSource || null);
                    }
                    performanceGate.resolve(config.performanceDebugEnabled === true);
                    setPerformanceAdminAvailable(config.performanceAdminAvailable === true);
                    const resumePrincipal = {
                        workspaceId: String(config.viewConfig?.workspaceId || ''),
                        viewConfigId: String(config.viewConfig?.viewConfigId || ''),
                    };
                    if (resumePrincipal.workspaceId && resumePrincipal.viewConfigId) {
                        const recoveryStores = getAuthRecoveryStores(window);
                        if (recoveryStores) {
                            await completeAuthRecovery(
                                recoveryStores.sharedStorage,
                                recoveryStores.tabStorage,
                                {
                                    canComplete: () => !readPendingAuthenticationRequired(),
                                },
                            );
                        }
                    }
                    if (!shouldApplyResult()) return false;
                    authResumePrincipalRef.current = resumePrincipal;
                    connectionRecoveryPrincipalRef.current = connectionRecoveryPrincipalFromConfig(config);
                    const resumeStorage = getAuthResumeStorage(window);
                    const resume = resumeStorage
                        ? readAuthResumeState(resumeStorage, resumePrincipal)
                        : null;
                    const connectionResume = consumeConnectionRecovery(connectionRecoveryPrincipalRef.current);
                    stageAuthResume(resume, connectionResume);
                    markConnectionBootstrapHealthy('config');
                    clearServerConnectionError();
                    setJiraUrl(config.jiraUrl || '');
                    setAuthMode(config.authMode || '');
                    applyEpmCapabilityConfig(config);
                    setCapacityEnabled(Boolean(config.capacityProject || config.capacityConfigRequiresResolution));
                    applyBootstrapPermissions(config);
                    applyAdminSettingsGateConfig(config);
                    workConfig.applyBootstrap(config);
                    const sharedConfig = config.sharedConfig;
                    if (sharedConfig && Number.isInteger(config.sharedConfigRevision)) {
                        applySharedConfigBootstrap(config, shouldPreserveSettingsDraft, shouldPreserveEpmDraft);
                        setBoardAllWorkAvailable(config.boardAllWorkAvailable);
                        acceptedBoardConfigRef.current = true;
                        setBoardBootstrapStatus('ready');
                    } else {
                        if (!shouldPreserveEpmDraft()) applySavedEpmConfig(config.viewConfig?.view?.epm || config.epm);
                        const authorityLoads = [loadSelectedProjects({ readGeneration, preserveDraft: shouldPreserveFallbackDraft('projects') })];
                        const fallbackConfigLoads = [];
                        if (!shouldPreserveSettingsDraft('priorityWeights')) fallbackConfigLoads.push(loadPriorityWeightsConfig({
                            shouldApplyDraft: () => shouldApplyResult() && !shouldPreserveSettingsDraft('priorityWeights'),
                        }));
                        if (config.authMode === 'atlassian_oauth') {
                            authorityLoads.push(loadBoardConfig({ readGeneration, preserveDraft: shouldPreserveFallbackDraft('board') }));
                            if (!shouldPreserveSettingsDraft('capacity')) fallbackConfigLoads.push(loadCapacityConfig({
                                authMode: config.authMode,
                                shouldApplyDraft: () => shouldApplyResult() && !shouldPreserveSettingsDraft('capacity'),
                            }));
                            fallbackConfigLoads.push(loadAllFieldConfigs({
                                shouldApplyResult,
                                readOptionsForField: section => draftReadGuard.fieldReadOptions(section, {
                                    preserveDraft: initiallyDirtyDrafts[section],
                                }),
                            }));
                            if (!shouldPreserveSettingsDraft('issueTypes')) fallbackConfigLoads.push(loadIssueTypesConfig({
                                shouldApplyDraft: () => shouldApplyResult() && !shouldPreserveSettingsDraft('issueTypes'),
                            }));
                        }
                        const [authorityResults] = await Promise.all([
                            Promise.all(authorityLoads),
                            Promise.all(fallbackConfigLoads),
                        ]);
                        if (!shouldApplyResult()) return false;
                        setBoardAllWorkAvailable(config.boardAllWorkAvailable);
                        const authorityReady = authorityResults.every(Boolean);
                        acceptedBoardConfigRef.current = authorityReady;
                        setBoardBootstrapStatus(authorityReady ? 'ready' : 'error');
                    }
                    return true;
                } catch (err) {
                    if (!shouldApplyResult()) return false;
                    acceptedBoardConfigRef.current = false;
                    performanceGate.resolve(false);
                    setBoardBootstrapStatus('error');
                    if (isAuthenticationRequiredError(err)) return false;
                    setAdminSettingsGate(gate => (gate.status === 'pending' ? resolveAdminSettingsGate(null) : gate));
                    if (!reportServerConnectionError(err, { bootstrapPart: 'config' })) {
                        console.error('Failed to load config:', err);
                    }
                    if (!shouldPreserveEpmDraft()) applySavedEpmConfig(createEmptyEpmConfigDraft());
                    return false;
                } finally {
                    if (shouldApplyResult()) setSharedConfigReady(true);
                }
            };

            // ENG is provisional until the saved EPM view is admitted or falls back to ENG.
            const restoringEpm = savedInitialViewRef.current === 'epm' && !restoredInitialEpmViewRef.current
                && (!epmHomeReadReady || showEpmNavigation);
            useEffect(() => {
                const recoveringPlan = Boolean(pendingPlanningAuthResumeRef.current);
                if (!recoveringPlan && (selectedView !== 'eng' || isStatsSourceOnlyStatsView || boardScopeRequested || showMyTeam)) return;
                if (!recoveringPlan && restoringEpm) return;
                if (!sprintCatalogReady || sprintsLoading || !selectedSprintInfo) return;
                // Load tasks when sprint changes (team is filtered client-side)
                if (selectedSprint === null) return;
                if (groupsLoading) {
                    return;
                }
                if (groupPreferences.onboardingRequired) {
                    return;
                }
                // A pending shareable link holds the default-scope load. A pending Planning recovery capsule is the exception:
                // only its own load can clear it, and the link waits for the capsule.
                if (shareViewHold && !pendingPlanningAuthResumeRef.current) {
                    return;
                }

                const pendingPlanningResume = pendingPlanningAuthResumeRef.current;
                const recoveryScopeKey = pendingPlanningResume?.scope?.groupId === String(activeGroupId)
                    && pendingPlanningResume.scope.sprintId === String(selectedSprint)
                    ? planningScopeKey
                    : '';
                const forceConfigRefresh =
                    configRefreshNonce !== 0 &&
                    pendingConfigRefreshRef.current === configRefreshNonce;

                // Only skip loading if we have actual cached data
                const shouldSkipLoad = loadedAllocationSignatureRef.current === activeGroupAllocationSignature && !recoveryScopeKey && !forceConfigRefresh && activeGroupId && (() => {
                    const cached = groupStateRef.current.get(activeGroupId);
                    return cached &&
                        cached.sprintId === selectedSprint &&
                        cached.teamIdsSignature === activeGroupTeamIds.join('|') && cached.allocationSignature === activeGroupAllocationSignature &&
                        cached.tasksFetched &&
                        lastLoadedSprintRef.current === selectedSprint;
                })();

                if (shouldSkipLoad) {
                    return;
                }

                const groupLoadVersion = ++groupLoadVersionRef.current;
                const shouldApplyGroupLoadResult = () => groupLoadVersionRef.current === groupLoadVersion;
                if (recoveryScopeKey) {
                    planningAuthResumeLoadRef.current = {
                        scopeKey: recoveryScopeKey,
                        loadVersion: groupLoadVersion,
                        outcome: 'pending',
                    };
                }

                if (forceConfigRefresh) {
                    pendingConfigRefreshRef.current = 0;
                }

                setEpicDetails({});
                setProductEpicsInScope([]);
                setTechEpicsInScope([]);
                setMissingPlanningInfoTasks([]);
                setMissingInfoEpics([]);
                loadedAllocationSignatureRef.current = activeGroupAllocationSignature; setTasksFetched(false);
                const measuredLoad = loadMeasuredGroupTasks({ shouldApplyResult: shouldApplyGroupLoadResult });
                const productLoadResult = measuredLoad.product;
                const techLoadResult = measuredLoad.tech;
                if (recoveryScopeKey) {
                    void Promise.all([productLoadResult, techLoadResult]).then((outcomes) => {
                        const pendingLoad = planningAuthResumeLoadRef.current;
                        if (
                            !shouldApplyGroupLoadResult()
                            || pendingLoad?.scopeKey !== recoveryScopeKey
                            || pendingLoad?.loadVersion !== groupLoadVersion
                        ) return;
                        if (
                            outcomes.includes(ENG_TASK_LOAD_OUTCOME.IGNORED)
                            || outcomes.includes(ENG_TASK_LOAD_OUTCOME.AUTH_REQUIRED)
                        ) return;
                        pendingLoad.outcome = outcomes.includes(ENG_TASK_LOAD_OUTCOME.NON_AUTH_FAILURE)
                            ? ENG_TASK_LOAD_OUTCOME.NON_AUTH_FAILURE
                            : ENG_TASK_LOAD_OUTCOME.APPLIED;
                        setPlanningAuthResumeLoadRevision(revision => revision + 1);
                    });
                }
                return () => {
                    measuredLoad.cancel();
                    activePerformanceLoadRef.current?.cancel();
                    activePerformanceLoadRef.current = null;
                    groupLoadVersionRef.current += 1;
                    abortSprintFetches();
                };
            }, [selectedView, isStatsSourceOnlyStatsView, boardScopeRequested, showMyTeam, sprintCatalogReady || (sprintCatalogState.selectionPreserved && Boolean(selectedSprintInfo)), sprintsLoading, selectedSprint, selectedSprintInfo?.id, activeGroupId, activeGroupTeamIds.join('|'), activeGroupAllocationSignature, restoringEpm, groupsLoading, groupPreferences.onboardingRequired, configRefreshNonce, authResumeStagedRevision, shareViewHold]);

            useEffect(() => {
                if (groupsLoading || !groupPreferences.onboardingRequired) return;
                if (pendingPlanningAuthResumeRef.current || planningReviewController.getState().dirty || planningReviewController.getState().unconfirmed) {
                    setPlanningRecoveryError('The Department is unavailable. Your unsaved plan is preserved.');
                    return;
                }
                clearEngGroupScopeData();
                setActiveGroupId(null);
                markConnectionBootstrapHealthy('sprints');
                const hasPendingRecovery = pendingShellAuthResumeRef.current || pendingPlanningAuthResumeRef.current;
                const principal = authResumePrincipalRef.current;
                if (
                    !hasPendingRecovery
                    || !sharedConfigReady
                    || !principal?.workspaceId
                    || !principal?.viewConfigId
                    || !epmHomeReadReady
                ) return;
                if (!readPendingAuthenticationRequired()) {
                    pendingShellAuthResumeRef.current = null;
                    authResumeShellSettledRef.current = null;
                    pendingPlanningAuthResumeRef.current = null;
                    planningAuthResumeLoadRef.current = null;
                    clearAuthResumeWhenSettled();
                }
            }, [
                groupsLoading, groupPreferences.onboardingRequired, sharedConfigReady, epmHomeReadReady,
                clearEngGroupScopeData, clearAuthResumeWhenSettled, authResumeStagedRevision,
                markConnectionBootstrapHealthy,
            ]);

            useEffect(() => {
                if (!isStatsSourceOnlyStatsView) return;
                abortSprintFetches();
            }, [isStatsSourceOnlyStatsView, abortSprintFetches]);

            const fetchMissingPlanningInfo = async (sprintId, { shouldApplyResult, signal } = {}) => {
                const controller = registerSprintFetch(), requestSignal = signal ? AbortSignal.any([controller.signal, signal]) : controller.signal, readToken = issueEditStateRef.current.beginRead();
                try {
                    if (!sprintId) return;
                    if (activeGroupId && activeGroupTeamIds.length === 0) {
                        setMissingPlanningInfoTasks([]);
                        return;
                    }
                    const groupComponents = activeGroup?.missingInfoComponents || [];
                    const response = await requestMissingPlanningInfo(BACKEND_URL, {
                        sprintId,
                        teamIds: activeGroupTeamIds,
                        components: groupComponents,
                        signal: requestSignal
                    });
	                    if (!response.ok) return;
	                    const data = await response.json();
	                    if (shouldApplyResult?.() === false) return;
	                    const [issues, epics] = [data.issues, data.epics].map(list => issueEditStateRef.current.reconcileIssues(list || [], readToken)), apply = next => held => (data.complete === false && held.length ? held : next); // an incomplete answer never replaces held alerts
	                    setMissingPlanningInfoTasks(apply(issues)); setMissingInfoEpics(apply(epics));
	                } catch (e) {
                        if (isAuthenticationRequiredError(e)) throw e;
                        if (e.name === 'AbortError') return;
	                    // ignore (alerts are best-effort)
                } finally {
                        issueEditStateRef.current.finishRead(readToken); cleanupSprintFetch(controller);
                    }
	            };
            useEffect(() => {
                setTechLoaded(false);
            }, [selectedSprint]);
            useEffect(() => {
                setScenarioData(null);
                setScenarioError('');
            }, [selectedSprint, scenarioSelectedTeamsKey]);

            const loadSprints = (forceRefresh = false, _options = {}) => (
                forceRefresh
                    ? sprintCatalogControllerRef.current.refresh()
                    : sprintCatalogControllerRef.current.readCurrent()
            );

            useEffect(() => {
                const handlePageHide = () => sprintCatalogControllerRef.current.invalidate('pagehide', { preserveSelection: true });
                const handleAuthenticationRequired = () => sprintCatalogControllerRef.current.authLock();
                const handlePageShow = event => {
                    if (!event.persisted) return;
                    sprintCatalogControllerRef.current.invalidate('pageshow', { preserveSelection: true });
                    void sprintCatalogControllerRef.current.readCurrent({ preserveSelection: true, selectedSprintId: selectedSprintRef.current });
                };
                window.addEventListener('pagehide', handlePageHide);
                window.addEventListener('pageshow', handlePageShow);
                window.addEventListener(AUTH_REQUIRED_EVENT, handleAuthenticationRequired);
                return () => {
                    window.removeEventListener('pagehide', handlePageHide);
                    window.removeEventListener('pageshow', handlePageShow);
                    window.removeEventListener(AUTH_REQUIRED_EVENT, handleAuthenticationRequired);
                    sprintCatalogControllerRef.current.dispose();
                };
            }, []);

            const priorityOrder = PRIORITY_ORDER;

            const priorityAxis = PRIORITY_AXIS;

            const getTeamInfo = getTaskTeamInfo;
            const {
                fetchTasks,
                fetchBacklogEpics,
                loadGroupTasks,
                loadAlertEpics,
                loadReadyToCloseProductTasks,
                loadReadyToCloseTechTasks,
                loadEpicRefresh, loadEpicAlerts, collectGroupRefresh, workTypes,
            } = useEngSprintData({
                workModel, workContextKey,
                backendUrl: BACKEND_URL,
                performanceGate, issueEditState: issueEditStateRef.current,
                selectedSprint,
                selectedSprintName: selectedSprintInfo?.name || '',
                activeGroupId,
                activeGroupTeamIds,
                activeGroupTeamSet, activeGroupTeamLabels, activeGroupMissingInfoComponents: activeGroup?.missingInfoComponents || [],
                pageLoadRefreshRef,
                sprintLoadRef,
                lastLoadedSprintRef,
                registerSprintFetch,
                cleanupSprintFetch,
                isFutureSprintSelected,
                priorityOrder,
                loadedProductTasks,
                loadedTechTasks,
                setLoading,
                setError,
                setEpicDetails,
                setProductTasks,
                setTechTasks,
                setLoadedProductTasks,
                setLoadedTechTasks,
                setTasksFetched,
                setTechLoaded,
                setProductTasksLoading,
                setTechTasksLoading,
                setProductEpicsInScope,
                setTechEpicsInScope,
                setReadyToCloseProductTasks,
                setReadyToCloseTechTasks,
                setReadyToCloseProductEpicsInScope,
                setReadyToCloseTechEpicsInScope,
                onServerConnectionFailure: reportServerConnectionError,
                onAuthRecoveryRequired: () => trackAppError('auth', 'session_recovery', 'reauth'),
                strictBoardActive: boardScopeRequested,
            });
            const entityNames = useWorkEntityNames({ workModel, activeSummary: activeConfiguration, observed: workTypes && { digest: workTypes.digest, ...workTypes.observed } });
            const sprintWorkLoaded = tasksFetched
                && !loading
                && !productTasksLoading
                && !techTasksLoading
                && String(lastLoadedSprintRef.current ?? '') === String(selectedSprint ?? '');
            // My Team (#311 Task 5): the attention gate, its scope-settled primaryReady and the held-key revisions, which every reader of this one hook shares.
            const [myTeamServerActiveSprint, setMyTeamServerActiveSprint] = React.useState(null);
            const myTeamReadiness = myTeamReadinessInputs({ serverActiveSprint: myTeamServerActiveSprint, active: selectedView === 'eng' && showMyTeam, structure: combinedWorkModel ? 'delivery' : 'legacy', sprintValue: myTeamSprintValue, sprints: availableSprints, sprintId: selectedSprint, catalogState: selectedSprintInfo?.state, configSettled: sharedConfigReady, authLocked: Boolean(readPendingAuthenticationRequired()), groupId: activeGroup?.id, sprintCatalogReady,
                authority: { authRevision: authResumeStagedRevision, authMode, jiraUrl, principal: JSON.stringify([authResumePrincipalRef.current, connectionRecoveryPrincipalRef.current]) }, configuration: { configRevision: `${sharedConfigRevision}:${configRefreshNonce}`, groupConfigRevision: groupsConfig?.configRevision, teamIds: activeGroupTeamIds } });
            const storyReadiness = useStoryReadiness({
                backendUrl: BACKEND_URL,
                enabled: selectedView === 'eng' && (isCatchUpMode || showPlanning || myTeamReadiness.enabled),
                primaryReady: showMyTeam ? myTeamReadiness.scopeReady : sprintWorkLoaded,
                groupId: activeGroupId,
                sprintId: selectedSprint,
                sprintName: selectedSprintInfo?.name || '',
                sprintState: selectedSprintState,
                ...myTeamReadiness.revisions,
                refreshRevision: catchUpAlertRefreshNonce,
                retainSnapshot: showPlanning,
                issueEditState: issueEditStateRef.current,
            });
            const myTeamHeldReadiness = useHeldReadiness({ readiness: storyReadiness, gateOk: myTeamReadiness.gate.ok, groupResolved: Boolean(activeGroup?.id), authority: myTeamReadiness.authority, configuration: myTeamReadiness.configuration, teamId: myTeamScope.teamId });
            const boardFreshnessRef = useRef({ interaction: false }); const onBoardInteractionChange = React.useCallback(active => { if (boardFreshnessRef.current.interaction === Boolean(active)) return; boardFreshnessRef.current.interaction = Boolean(active); notifyPlanningInteraction(previous => previous + 1); }, []);
            const strictBoard = useStrictEngBoardOwner({ active: strictBoardOwnerActive, backendUrl: BACKEND_URL, departmentId: activeGroupId, sprintId: selectedSprint, groupRevision: acceptedStrictBoardRevision, resolvedFocusColumnId: boardView?.focusedId || null, performanceGate, strictScope: boardStrictScope, freshnessBridge: boardFreshnessRef, trackApiResult, onAuthRequired: () => trackAppError('auth', 'session_recovery', 'reauth'), workContext });
            const strictBoardData = strictBoard.data; const refreshAfterStrictBoardMutation = strictBoard.refresh; const refreshLegacyBoardTasks = () => loadMeasuredGroupTasks({ forceRefresh: true });
            const loadMeasuredGroupTasks = (options = {}) => {
                loadEpochRef.current += 1;
                activePerformanceLoadRef.current?.cancel();
                const load = loadGroupTasks({ ...options, waitForDependencies: showDependencies || showBlockedAlert,
                    onPrimaryReady: () => setPerformanceLoadRevision(value => value + 1) });
                activePerformanceLoadRef.current = load;
                return load;
            };

            const {
                storySubtasksByKey,
                clearStorySubtasks,
                toggleStorySubtasks,
                retryStorySubtasks,
                applyLocalSubtaskField,
                invalidateStorySubtasks,
            } = useStorySubtasks({
                backendUrl: BACKEND_URL,
                selectedSprint,
                onAuthRecoveryRequired: () => trackAppError('auth', 'session_recovery', 'reauth'),
                issueEditState: issueEditStateRef.current, getMutationScope: () => mutationScopeRef.current,
            });

            const fetchDependencies = async (keys) => {
                if (!keys.length) {
                    setDependencyData({});
                    return;
                }
                if (dependencySkipRef.current.consume(keys.join('|'), loadEpochRef.current)) return ENG_TASK_LOAD_OUTCOME.APPLIED;
                const controller = registerSprintFetch(), readToken = issueEditStateRef.current.beginRead({ aggregate: true });
                setDependencyIncomplete(false);
                try {
                    const response = await requestDependencies(BACKEND_URL, keys, { signal: controller.signal });
                    if (!response.ok) {
                        console.error('Dependencies fetch failed:', response.status); setDependencyIncomplete(true);
                        return ENG_TASK_LOAD_OUTCOME.NON_AUTH_FAILURE;
                    }
                    const data = await response.json();
                    if (!issueEditStateRef.current.isCurrentAggregateRead(readToken)) { setDependencyRefreshNonce(value => value + 1); return ENG_TASK_LOAD_OUTCOME.IGNORED; }
                    setDependencyData(data.dependencies || {}); setDependencyIncomplete(data.incomplete === true);
                    return ENG_TASK_LOAD_OUTCOME.APPLIED;
                } catch (err) {
                    if (err.name === 'AbortError') return ENG_TASK_LOAD_OUTCOME.IGNORED;
                    if (isAuthenticationRequiredError(err)) return ENG_TASK_LOAD_OUTCOME.AUTH_REQUIRED;
                    console.error('Dependencies fetch error:', err); setDependencyIncomplete(true);
                    return ENG_TASK_LOAD_OUTCOME.NON_AUTH_FAILURE;
                } finally {
                    issueEditStateRef.current.finishRead(readToken); cleanupSprintFetch(controller);
                }
            };

            // Per-epic refresh: re-read only this epic's stories and replace just those keys; never bumps the department-wide refetch nonce.
            const refreshEpicDependencies = async (keys) => {
                if ((!showDependencies && !showBlockedAlert) || !keys.length) return;
                const controller = registerSprintFetch(), readToken = issueEditStateRef.current.beginRead({ aggregate: true });
                try {
                    const response = await requestDependencies(BACKEND_URL, keys, { signal: controller.signal, refresh: true });
                    if (!response.ok) return;
                    const data = await response.json();
                    if (!issueEditStateRef.current.isCurrentAggregateRead(readToken)) return;
                    const fetched = data.dependencies || {};
                    setDependencyData(prev => keys.reduce((next, key) => (key in fetched ? { ...next, [key]: fetched[key] } : next), prev));
                } catch (err) {
                    if (err.name !== 'AbortError') console.error('Epic dependencies refresh error:', err);
                } finally {
                    issueEditStateRef.current.finishRead(readToken); cleanupSprintFetch(controller);
                }
            };
            const markDependencySignature = (next, epoch) => {
                if ((showDependencies || showBlockedAlert) && next !== dependencyKeySignature) dependencySkipRef.current.arm(next, epoch);
            };



            // Catch Up alert scope; an oversized-Department result only applies to the scope that produced it.
            const catchUpAlertScopeKey = `${activeGroupId}::${activeGroupTeamIds.join('|')}::${selectedSprint}::${selectedSprintInfo?.name || ''}::${selectedSprintInfo?.state || ''}`;
            const alertScopeTooLarge = Boolean(alertScopeTooLargeKey) && alertScopeTooLargeKey === catchUpAlertScopeKey;
            useEffect(() => {
                setAlertScopeTooLargeKey(key => (key && key !== catchUpAlertScopeKey ? '' : key));
            }, [catchUpAlertScopeKey]);

            useEffect(() => {
                if (selectedView !== 'eng') return;
                if (!isCatchUpMode) return;
                if (!activeGroupId) return;
                if (selectedSprint === null) return;
                if (!selectedSprintInfo) return;
                if (groupsLoading) return;
                if (groupPreferences.onboardingRequired) return;
                if (lastLoadedSprintRef.current !== selectedSprint) return;
                if (!tasksFetched) return;
                if (productTasksLoading || techTasksLoading) return;
                const alertLoadSignature = catchUpAlertScopeKey;
                if (catchUpAlertLoadRef.current === alertLoadSignature) return;
                catchUpAlertLoadRef.current = alertLoadSignature;
                const forceAlertRefresh = catchUpAlertForceRefreshRef.current;
                catchUpAlertForceRefreshRef.current = false;
                const alertController = new AbortController(), alertCohortVersion = ++catchUpAlertVersionRef.current;
                const shouldApplyAlertResult = () => catchUpAlertVersionRef.current === alertCohortVersion;
                const alertCohortToken = {};
                alertCohortRef.current = alertCohortToken;
                setAlertCohortSettled(false);
                const alertEpicsLoad = loadAlertEpics({ forceRefresh: forceAlertRefresh, shouldApplyResult: shouldApplyAlertResult, signal: alertController.signal }).then((alertOutcomes) => {
                    if (!shouldApplyAlertResult()) return;
                    const outcomes = [alertOutcomes?.product, alertOutcomes?.tech];
                    if (outcomes.includes(ENG_TASK_LOAD_OUTCOME.ALERT_SCOPE_TOO_LARGE)) setAlertScopeTooLargeKey(alertLoadSignature);
                    else if (outcomes.every(outcome => outcome === ENG_TASK_LOAD_OUTCOME.APPLIED)) setAlertScopeTooLargeKey('');
                });
                const missingInfoLoad = fetchMissingPlanningInfo(selectedSprint, { shouldApplyResult: shouldApplyAlertResult, signal: alertController.signal });
                const readyToCloseProductLoad = loadReadyToCloseProductTasks({ forceRefresh: forceAlertRefresh, shouldApplyResult: shouldApplyAlertResult, signal: alertController.signal });
                // The combined model has one lane and retires the Backlog hygiene alert: no second ready-to-close load, no Backlog requests.
                const readyToCloseTechLoad = combinedWorkModel ? Promise.resolve() : loadReadyToCloseTechTasks({ forceRefresh: forceAlertRefresh, shouldApplyResult: shouldApplyAlertResult, signal: alertController.signal });
                let cancelled = false, backlogLoad = Promise.resolve();
                if (!isFutureSprintSelected || combinedWorkModel) {
                    setBacklogProductEpics([]);
                    setBacklogTechEpics([]);
                } else if (activeGroupId && activeGroupTeamIds.length === 0) {
                    setBacklogProductEpics([]);
                    setBacklogTechEpics([]);
                } else {
                    const loadBacklog = async () => {
                        const readToken = issueEditStateRef.current.beginRead();
                        try {
                            const [product, tech] = await Promise.all([
                                fetchBacklogEpics('product', { signal: alertController.signal }),
                                fetchBacklogEpics('tech', { signal: alertController.signal })
                            ]);
                            if (cancelled || !shouldApplyAlertResult()) return;
                            setBacklogProductEpics(issueEditStateRef.current.reconcileIssues(product, readToken));
                            setBacklogTechEpics(issueEditStateRef.current.reconcileIssues(tech, readToken));
                        } catch (err) {
                            if (cancelled || !shouldApplyAlertResult()) return;
                            if (isAuthenticationRequiredError(err)) return;
                            setBacklogProductEpics([]);
                            setBacklogTechEpics([]);
                        } finally { issueEditStateRef.current.finishRead(readToken); }
                    };
                    backlogLoad = loadBacklog();
                }
                Promise.allSettled([alertEpicsLoad, missingInfoLoad, readyToCloseProductLoad, readyToCloseTechLoad, backlogLoad])
                    .finally(() => { if (alertCohortRef.current === alertCohortToken) setAlertCohortSettled(true); if (alertCohortRef.current === alertCohortToken) alertCohortRef.current = null; notifyAlertCohortSettle({ aborted: false }); });
                return () => { cancelled = true; setAlertCohortSettled(false); alertController.abort(); if (alertCohortRef.current === alertCohortToken) alertCohortRef.current = null; notifyAlertCohortSettle({ aborted: true }); if (catchUpAlertVersionRef.current === alertCohortVersion) { catchUpAlertVersionRef.current += 1; if (catchUpAlertLoadRef.current === alertLoadSignature) catchUpAlertLoadRef.current = ''; } };
            }, [isCatchUpMode, activeGroupId, activeGroupTeamIds.join('|'), selectedSprint, selectedSprintInfo?.name, selectedSprintInfo?.state, groupsLoading, groupPreferences.onboardingRequired, tasksFetched, productTasksLoading, techTasksLoading, isFutureSprintSelected, configRefreshNonce, catchUpAlertRefreshNonce, combinedWorkModel]);

            useEffect(() => {
                if (!scenarioSurfaceActive) return;
                if (!selectedSprint) return;
                if (groupsLoading) return;
                if (groupPreferences.onboardingRequired) return;
                if (configRefreshTargetRef.current !== 'scenario') return;
                if (scenarioRefreshNonceRef.current === configRefreshNonce) return;
                if (configRefreshNonce === 0) return;
                scenarioRefreshNonceRef.current = configRefreshNonce;
                runScenario();
            }, [
                scenarioSurfaceActive,
                selectedSprint,
                groupsLoading,
                configRefreshNonce,
                activeGroupId,
                activeGroupTeamIds.join('|'),
                groupPreferences.onboardingRequired
            ]);

            const effectivePriorityWeightMap = React.useMemo(
                () => buildPriorityWeightMap(effectivePriorityWeightsRows),
                [effectivePriorityWeightsRows]
            );

	            const tasks = React.useMemo(
	                () => showTech ? [...productTasks, ...techTasks] : [...productTasks],
	                [showTech, productTasks, techTasks]
	            );
	            const capacityTasks = React.useMemo(
	                () => [...productTasks, ...techTasks],
	                [productTasks, techTasks]
	            );
                const planningCandidateTasks = React.useMemo(() => [...new Map(capacityTasks
                    .filter(task => /^[1-9][0-9]*$/.test(String(task.id || '')))
                    .map(task => [String(task.id), task])).values()], [capacityTasks]);
	            const readyToCloseTasks = React.useMemo(
	                () => [...readyToCloseProductTasks, ...readyToCloseTechTasks],
	                [readyToCloseProductTasks, readyToCloseTechTasks]
	            );
	            const epicsInScope = React.useMemo(() => {
	                const seen = new Set();
	                const merged = [...productEpicsInScope, ...techEpicsInScope].filter(epic => {
	                    if (!epic?.key) return false;
	                    if (seen.has(epic.key)) return false;
	                    seen.add(epic.key);
	                    return true;
	                });
	                return merged;
	            }, [productEpicsInScope, techEpicsInScope]);
	            // Sprint-scoped epic counts per Jira status name, for the Group Board composer's Min/Max
	            // preview (§5.4/§5.5). Bucketed from the epics already loaded for the active ENG group and
	            // sprint rather than fetched by the composer itself (it must not fetch, per the plan).
	            const epicsByStatus = React.useMemo(() => {
	                const counts = {};
	                epicsInScope.forEach(epic => {
	                    const statusName = String(epic?.status?.name || '').trim();
	                    if (!statusName) return;
	                    counts[statusName] = (counts[statusName] || 0) + 1;
	                });
	                return counts;
	            }, [epicsInScope]);
	            const readyToCloseEpicsInScope = React.useMemo(() => {
	                const seen = new Set();
	                const merged = [...readyToCloseProductEpicsInScope, ...readyToCloseTechEpicsInScope].filter(epic => {
	                    if (!epic?.key) return false;
	                    if (seen.has(epic.key)) return false;
	                    seen.add(epic.key);
	                    return true;
	                });
	                return merged;
	            }, [readyToCloseProductEpicsInScope, readyToCloseTechEpicsInScope]);

            // Retain each team's last known task-derived display name for the session so a
            // configured team keeps its name when a refresh drops its issues; the warmed team
            // catalog lookup still wins when present.
            const lastKnownTeamNamesRef = React.useRef({});
            const teamOptions = React.useMemo(() => {
                const taskNames = {};
                (capacityTasks || []).forEach((task) => {
                    const team = getTeamInfo(task) || {};
                    const id = String(team.id || '').trim();
                    const name = String(team.name || '').trim();
                    if (id && name) taskNames[id] = name;
                });
                lastKnownTeamNamesRef.current = { ...lastKnownTeamNamesRef.current, ...taskNames };
                return buildTeamOptionsForScope({
                    capacityTasks,
                    activeGroupTeamIds,
                    teamNameLookup: { ...lastKnownTeamNamesRef.current, ...teamNameLookup },
                    getTeamInfo
                });
            }, [capacityTasks, activeGroupTeamIds, teamNameLookup]);
            // The dropdown alone drops a team with no Story or awaited Story in the Sprint; `teamOptions` stays whole for the stored selection.
            const teamWorkKnown = sprintWorkLoaded && storyReadinessAnswersAwaited(storyReadiness);
            const filteredTeamOptions = React.useMemo(() => {
                const dropdownOptions = buildTeamDropdownOptions({
                    teamOptions, tasks: capacityTasks, getTeamInfo, readinessEpics: storyReadiness.snapshot?.epics || [],
                    workKnown: teamWorkKnown, selectedTeamIds: selectedTeams
                });
                const query = teamDropdownQuery.trim().toLowerCase();
                if (!query) return dropdownOptions;
                return dropdownOptions.filter(team =>
                    String(team?.name || '').toLowerCase().includes(query)
                );
            }, [teamOptions, capacityTasks, storyReadiness.snapshot, teamWorkKnown, selectedTeams, teamDropdownQuery]);
            const teamNameById = React.useMemo(() => {
                const map = new Map();
                teamOptions.forEach(team => {
                    if (team.id && team.id !== 'all') {
                        map.set(team.id, team.name);
                    }
                });
                return map;
            }, [teamOptions]);

            const selectedTeamSet = React.useMemo(() => new Set(selectedTeams.filter(id => id !== 'all')), [selectedTeams]);
            const isAllTeamsSelected = selectedTeams.includes('all') || selectedTeamSet.size === 0;
            // #323 D3: the Teams with capacity cards, which also get stored numbers (the provider's projection).
            const planningCardTeamIds = React.useMemo(() => buildPlanningCardTeamIds({ teamOptions, tasks: capacityTasks, getTeamInfo, readinessEpics: storyReadiness.snapshot?.epics || [], workKnown: teamWorkKnown, selectedTeamIds: selectedTeams, isAllTeamsSelected }), [teamOptions, capacityTasks, storyReadiness.snapshot, teamWorkKnown, selectedTeams, isAllTeamsSelected]);
            const isTechTask = React.useCallback(
                (task) => isTechIssue(task, techProjectKeys),
                [techProjectKeys]
            );
            // Search and team scope only, over the ungated product+tech merge: `tasks` already
            // drops tech when showTech is off, and counting the facets over that would drop the
            // Tech option to zero, let D20 hide it, and leave it impossible to tick again. The
            // Projects facet does the narrowing below instead.
            const engFilterScopeTasks = React.useMemo(() => {
                // Board matches epics directly, including Delivery Owner — a field
                // matchesEngTaskSearch never checks (§8) — so Board's own search (engBoardSearch.js)
                // runs at the epic level on `epicGroups` below; this scope skips the story-level
                // predicate for it, rather than losing every story under a delivery-owner-only match
                // upstream, before groupTasksByEpic ever sees that epic.
                const query = showBoard ? '' : searchQuery.trim().toLowerCase();
                // While a Planning status/priority edit is pending the issue is counted, filtered and selected by its ORIGINAL value, so it
                // neither leaves the list nor drops out of the selection before Jira confirms; `visibleTasks` maps back to the display issue.
                return (showPlanning ? projectPlanningOriginals(capacityTasks, planningOriginals) : capacityTasks).filter(task => {
                    if (!matchesEngTaskSearch(task, query, epicDetails)) {
                        return false;
                    }
                    if (!isAllTeamsSelected) {
                        const teamInfo = getTeamInfo(task);
                        if (!selectedTeamSet.has(teamInfo.id)) {
                            return false;
                        }
                    }
                    return true;
                });
            }, [
                capacityTasks,
                searchQuery,
                epicDetails,
                isAllTeamsSelected,
                selectedTeamSet,
                showBoard,
                showPlanning,
                planningOriginals
            ]);
            // O6: counts recompute on scope change only, never on a facet tick.
            const engCatchUpFacetModel = React.useMemo(
                () => buildEngCatchUpFacetModel({ tasks: engFilterScopeTasks, isTechTask, epicDetails, workModel, names: entityNames }),
                [engFilterScopeTasks, isTechTask, epicDetails, workModel, entityNames]
            );
            const engCatchUpFilters = React.useMemo(() => resolveEngCatchUpFilters({
                model: engCatchUpFacetModel,
                status: engStatusFilter,
                priority: engPriorityFilter, track: engProjectTrackFilter, allocation: engAllocationFilter,
                showTech,
                showProduct
            }), [engCatchUpFacetModel, engStatusFilter, engPriorityFilter, engProjectTrackFilter, engAllocationFilter, showTech, showProduct]);
            // The stored values go in as well as out: a facet edit only speaks for the options
            // the bar can show, so an exclusion for an option absent from this scope has to be
            // carried forward rather than recomputed away.
            const handleEngFacetChange = React.useCallback((nextSelection) => {
                const next = readEngCatchUpFilterState(nextSelection, engCatchUpFilters.facetViews, {
                    status: engStatusFilter,
                    priority: engPriorityFilter
                }, { allocation: combinedWorkModel });
                setEngStatusFilter(next.status);
                setEngPriorityFilter(next.priority);
                setEngProjectTrackFilter(next.track);
                if (combinedWorkModel) setEngAllocationFilter(next.allocation);
                else { setShowTech(next.showTech); setShowProduct(next.showProduct); }
            }, [engCatchUpFilters, engStatusFilter, engPriorityFilter, combinedWorkModel]);
            const scopedTasks = React.useMemo( // DELIVERY admits by the Initiative's Allocation class (`none` included); Legacy by Product/Tech project
                () => engFilterScopeTasks.filter(task => (combinedWorkModel ? engCatchUpFilters.admitsAllocation(engCatchUpFilters.allocationClassOf(task)) : engCatchUpFilters.admitsProject(isTechTask(task))) && engCatchUpFilters.admitsProjectTrack(task)),
                [engFilterScopeTasks, engCatchUpFilters, isTechTask, combinedWorkModel]
            );

            useEffect(() => {
                if (!teamSelectionScopeKey || !activeGroupId || selectedSprint === null) return;
                if (groupsLoading || !tasksFetched) return;
                if (epicRefresh.shouldPreserveAutomaticSelection()) return;

                const validTeamIds = teamOptions
                    .map(team => String(team?.id || '').trim())
                    .filter(id => id && id !== 'all');
                const storedState = loadTeamSelectionState(getLocalStorage(), teamSelectionScopeKey);
                const baseState = resolveTeamSelectionHydrationState({
                    storedState, liveSelectedTeams: teamSelectionCarryForwardRef.current?.scopeKey === teamSelectionScopeKey ? teamSelectionCarryForwardRef.current.selectedTeams : undefined,
                    savedPrefsSelectedTeams: savedPrefsRef.current.selectedTeams,
                    savedPrefsSelectedTeam: savedPrefsRef.current.selectedTeam
                });
                const reconciled = reconcileTeamSelectionState(baseState, {
                    validTeamIds: new Set(validTeamIds)
                });
                const nextSelectedTeams = sanitizeSelectedTeamsForScope(reconciled.selectedTeams, {
                    activeGroupTeamIds,
                    availableTeamIds: validTeamIds
                });

                const hydrationWillUpdateSelection = !selectedTeamSelectionsEqual(selectedTeams, nextSelectedTeams);
                teamSelectionHydratedScopeRef.current = teamSelectionScopeKey;
                teamSelectionHydratedSelectionRef.current = { scopeKey: teamSelectionScopeKey, selectedTeams: nextSelectedTeams };
                teamSelectionSkipPersistScopeRef.current = hydrationWillUpdateSelection ? teamSelectionScopeKey : '';
                const sameTeams = (value) => { const normalized = normalizeSelectedTeams(value); return normalized.length === nextSelectedTeams.length && normalized.every((id, index) => id === nextSelectedTeams[index]); };
                // Skips a same-value setState: it would still queue an update that costs App a render later (#323 DoD 9). Not while a
                // group restore is applying: its queued cached selection would render first, so the updater must run after it.
                if (restoringGroupRef.current || !sameTeams(selectedTeams)) setSelectedTeams(prev => (sameTeams(prev) ? prev : nextSelectedTeams));
                saveTeamSelectionState(getLocalStorage(), teamSelectionScopeKey, { selectedTeams: nextSelectedTeams });
                if (teamSelectionCarryForwardRef.current?.scopeKey === teamSelectionScopeKey) teamSelectionCarryForwardRef.current = null;
            }, [
                teamSelectionScopeKey,
                activeGroupId,
                selectedSprint,
                groupsLoading,
                tasksFetched,
                teamOptions,
                activeGroupTeamIds.join('|')
            ]);

            // D2: the EPM Scenario surface never loads ENG tasks, so the `tasksFetched`-gated hydration above never runs there; this view-independent
            // pass keeps the Team selection inside the current Department on every Department switch.
            useEffect(() => {
                if (!scenarioSurfaceActive || groupsLoading || !activeGroupId) return;
                const reconciled = reconcileScenarioTeamSelection(selectedTeams, activeGroupTeamIds);
                if (!selectedTeamSelectionsEqual(selectedTeams, reconciled)) setSelectedTeams(reconciled);
            }, [scenarioSurfaceActive, groupsLoading, activeGroupId, selectedTeams, activeGroupTeamIds.join('|')]);

            useEffect(() => {
                if (!teamSelectionScopeKey) return;
                if (teamSelectionHydratedScopeRef.current !== teamSelectionScopeKey) return;
                if (teamSelectionSkipPersistScopeRef.current === teamSelectionScopeKey) {
                    teamSelectionSkipPersistScopeRef.current = '';
                    return;
                }
                saveTeamSelectionState(getLocalStorage(), teamSelectionScopeKey, {
                    selectedTeams
                });
            }, [teamSelectionScopeKey, selectedTeams]);

            const selectedTeamsLabel = React.useMemo(() => {
                if (isAllTeamsSelected) return 'All Teams';
                if (selectedTeamSet.size === 1) {
                    const id = Array.from(selectedTeamSet)[0];
                    return teamNameById.get(id) || '1 Team';
                }
                return `${selectedTeamSet.size} Teams`;
            }, [isAllTeamsSelected, selectedTeamSet, teamNameById]);

            const longestTeamOptionLabel = React.useMemo(() => {
                return teamOptions.reduce((longest, t) => t.name.length > longest.length ? t.name : longest, 'All Teams');
            }, [teamOptions]);



            // Persistence half of a Team selection (the scope's stored selection and the hydrated-selection marker),
            // shared with the shareable-link apply. Callers set the React state themselves.
            const persistTeamSelection = (nextSelectedTeams) => {
                if (!teamSelectionScopeKey) return;
                saveTeamSelectionState(getLocalStorage(), teamSelectionScopeKey, { selectedTeams: nextSelectedTeams });
                teamSelectionHydratedSelectionRef.current = { scopeKey: teamSelectionScopeKey, selectedTeams: nextSelectedTeams };
            };
            const toggleTeamSelection = (teamId) => {
                if (teamId === 'all') {
                    persistTeamSelection(['all']);
                    setSelectedTeams(['all']);
                    trackFilterChanged('team', { selection_count_bucket: '0' });
                    return;
                }
                setSelectedTeams((prev) => {
                    const next = new Set((prev || []).filter(id => id !== 'all'));
                    if (next.has(teamId)) {
                        next.delete(teamId);
                    } else {
                        next.add(teamId);
                    }
                    trackFilterChanged('team', { selection_count_bucket: bucketCount(next.size) });
                    const nextSelectedTeams = next.size ? Array.from(next) : ['all'];
                    persistTeamSelection(nextSelectedTeams);
                    return nextSelectedTeams;
                });
            };

            const excludedEpicSet = React.useMemo(() => {
                const set = new Set();
                (activeGroupExcludedCapacityEpics || []).forEach((key) => {
                    const normalized = String(key || '').trim().toUpperCase();
                    if (normalized) set.add(normalized);
                });
                return set;
            }, [activeGroupExcludedCapacityEpics]);
            // Ad Hoc capacity is INCLUDED Product capacity reported separately. It is
            // kept distinct from excludedEpicSet (which subtracts capacity / hides
            // stories) and is passed only to classification/reporting helpers.
            const adHocEpicSet = React.useMemo(() => {
                const set = new Set();
                (activeGroupAdHocCapacityEpics || []).forEach((key) => {
                    const normalized = String(key || '').trim().toUpperCase();
                    if (normalized) set.add(normalized);
                });
                return set;
            }, [activeGroupAdHocCapacityEpics]);
            // Stable signature for memo/cache dependency arrays so Ad Hoc config
            // changes invalidate downstream reporting memos.
            const adHocEpicSignature = React.useMemo(
                () => Array.from(adHocEpicSet).sort().join('|'),
                [adHocEpicSet]
            );
            const scope = useEngScope({
                activeGroupId, selectedSprint, selectedSprintInfo, isAllTeamsSelected, selectedTeamSet, teamNameById, teamOptions, capacityTasks, techProjectKeys, excludedEpicSet, adHocEpicSet, adHocEpicSignature
            });
            // The quarter's setup state for Statistics, computed whether or not the Statistics view is open; null while admitted or pending.
            const epmHierarchyNames = extractEpmHierarchyNames(epmRollupBoards?.length ? epmRollupBoards : epmRollupTree);
            const workSetupScope = adminSettingsGate.status !== 'missing' && quarterUnavailable ? {
                quarter: quarterAdmission.quarter, status: quarterAdmission.status,
                configurationName: quarterAdmission.configuration?.name || '',
                missing: workBootstrap.missingByConfiguration?.[quarterAdmission.configuration?.id] || [],
                diagnostics: catalogDiagnostics[quarterAdmission.configuration?.id] || null,
            } : null;
            const statsA = useStatsDerivedA({
                workContext, workSetupScope,
                ...stats, scope, automaticRefreshRef: freshness.automaticRefreshRef, BACKEND_URL, activeGroupMissingComponents, activeGroupTeamIds,
                activeGroupTeamSet, getTeamInfo, groupPreferences, isCompletedSprintSelected, issueEditStateRef, normalizeEpicKey,
                normalizeStatus, perfCountersRef, perfEnabled, showStats: showStats && !shareViewHold, tasksFetched
            });
            const { burnoutScopedTeamSignature } = statsA;

            // Initial Sprint hydration restores group defaults and would erase an earlier Lead Times result.
            const cohortScopePending = statsView === 'cohort' && (groupsLoading || (selectedSprint === null && sprintsLoading));
            const statsB = useStatsDerivedB({
                ...stats, ...statsA, scope, automaticRefreshRef: freshness.automaticRefreshRef, BACKEND_URL, EMPTY_ARRAY, EXCLUDED_CAPACITY_STATS_SOURCE_CONCURRENCY,
                activeGroup, activeGroupAdHocCapacityEpics, activeGroupMissingComponents, activeGroupTeamIds,
                adminSettingsGate, availableSprints, groupPreferences, issueEditStateRef, showStats: showStats && !shareViewHold && !cohortScopePending, trackApiResult, workSummaries: workBootstrap.summaries, sprintBrowserContextId: sprintCatalogState.browserContextId
            });

            const engWorkspaceConfigured = adminSettingsGate.status !== 'missing';
            const scenarioSurfaceAvailability = getScenarioSurfaceAvailability({ engWorkspaceConfigured, sprintCatalogReady, selectedSprint, isCompletedSprintSelected, activeGroupTeamIds });
            const epmScenarioUnavailable = isEpmScenarioUnavailable({ epmReadReady: epmHomeReadReady, epmNavigationVisible: showEpmNavigation, scenarioAvailability: scenarioSurfaceAvailability });
            const scenario = useScenarioPlanner({
                scenarioState,
                BACKEND_URL,
                EMPTY_ARRAY,
                EMPTY_OBJECT,
                perfEnabled,
                perfCountersRef,
                pendingConnectionRecoveryRef,
                releaseConnectionRecoveryOwnership,
                connectionRecoveryScenarioStartedRef,
                setConnectionRecoveryNotice,
                setConnectionRecoveryStatus,
                connectionRecoveryStagedRevision,
                selectedSprint,
                availableSprints,
                sprintsLoading,
                groupsLoading,
                activeGroupId,
                jiraUrl,
                scenarioSurfaceActive,
                epmScenarioUnavailable,
                searchQuery,
                pendingShellAuthResumeRef,
                selectedSprintInfo,
                trackScenarioAction,
                visibleControlGroups,
                selectedSprintState,
                isCompletedSprintSelected,
                normalizeEpicKey,
                registerSprintFetch,
                cleanupSprintFetch,
                activeGroup,
                activeGroupTeamIds,
                selectedTeamSet,
                isAllTeamsSelected,
                excludedEpicSet,
                workModel, entityNames,
                workConfigurationId: workContext?.id || '',
            });
            const {
                runScenario,
                scenarioHasUnsavedChanges,
                scenarioCanSaveDraft,
                scenarioJiraEpicKeys,
                scenarioJiraStoryKeys,
            } = scenario;
            // D1a: losing EPM access evicts a clean view to Catch Up but holds a dirty Scenario draft on the Scenario surface.
            const epmAccessDecision = decideEpmAccessEviction({
                epmReadReady: epmHomeReadReady, epmNavigationVisible: showEpmNavigation,
                inEpmView: selectedView === 'epm', dirty: scenarioHasUnsavedChanges, canSave: scenarioCanSaveDraft,
            });
            const epmAccessHold = epmAccessDecision.action === 'hold';
            epmAccessHoldRef.current = epmAccessHold;
            useEffect(() => {
                if (!epmHomeReadReady) return;
                if (showEpmNavigation) {
                    if (!restoredInitialEpmViewRef.current && savedInitialViewRef.current === 'epm') {
                        restoredInitialEpmViewRef.current = true;
                        setSelectedView('epm');
                    }
                    return;
                }
                if (epmAccessDecision.action === 'hold') {
                    setEpmSurface('scenario');
                } else if (epmAccessDecision.action === 'evict') {
                    setShowPlanning(false);
                    setShowStats(false);
                    setShowBoard(false);
                    setSelectedView('eng');
                    setShowMyTeam(false);
                }
            }, [epmHomeReadReady, showEpmNavigation, selectedView, epmSurface, epmAccessDecision.action]);
            // A completed Sprint or a missing Sprint takes the EPM surface back to Projects; a hold wins and keeps Scenario.
            useEffect(() => {
                if (!scenarioSurfaceActive || epmAccessHold) return;
                if (isCompletedSprintSelected || !selectedSprint) setEpmSurface('projects');
            }, [scenarioSurfaceActive, epmAccessHold, isCompletedSprintSelected, selectedSprint]);

            // Planning selects from this set, so it stays no narrower than the Done and Killed
            // Display toggles were: closed work leaves when the Status facet *excludes* it, and no
            // other status narrowing touches it. Narrowing Catch Up to, say, In Progress must not
            // prune the user's persisted planning selection, which today's statusFilter never did
            // — hence admitsStatusForPlanning, which ignores the `only` form. Under `only` the pool
            // is strictly wider than the old toggles', which can only restore keys, never lose them.
            const baseFilteredTasks = React.useMemo(() => scopedTasks.filter(task => {
                const status = task.fields.status?.name;
                return !isEngClosedWorkStatus(status) || engCatchUpFilters.admitsStatusForPlanning(status);
            }), [scopedTasks, engCatchUpFilters]);

            const selectionTasks = baseFilteredTasks;

            const visibleTasks = React.useMemo(() => restorePlanningDisplay(baseFilteredTasks.filter(task => (
                engCatchUpFilters.admitsStatus(task.fields.status?.name)
                && engCatchUpFilters.admitsPriority(task.fields.priority?.name)
            )), capacityTasks, showPlanning ? planningOriginals : null), [baseFilteredTasks, engCatchUpFilters, capacityTasks, showPlanning, planningOriginals]);
            // trackSearch's result count is reported after epicGroups below: Board's subject is
            // epics, not stories (§7.1), and reporting visibleTasks.length while Board is showing
            // would make every search on that surface report the same unsearched story total —
            // the story-level predicate is bypassed for Board (§8) — leaving zero-result and
            // low-yield detection, the entire point of result_count_bucket, dead on that surface.
            const visibleTasksForList = React.useMemo(() => {
                if (!burnoutTaskFilter || !Array.isArray(burnoutTaskFilter.issueKeys)) {
                    return visibleTasks;
                }
                const scopedKeys = new Set(
                    burnoutTaskFilter.issueKeys
                        .map((key) => String(key || '').trim().toUpperCase())
                        .filter(Boolean)
                );
                return visibleTasks.filter((task) => scopedKeys.has(String(task?.key || '').trim().toUpperCase()));
            }, [visibleTasks, burnoutTaskFilter]);
            const visibleTaskJiraEpicKeys = React.useMemo(
                () => collectJiraExportKeysFromTasks(visibleTasksForList, 'epics'),
                [visibleTasksForList]
            );
            const visibleTaskJiraStoryKeys = React.useMemo(
                () => collectJiraExportKeysFromTasks(visibleTasksForList, 'stories'),
                [visibleTasksForList]
            );
            const visibleTaskKeySet = React.useMemo(() => {
                const keys = new Set();
                visibleTasks.forEach(task => {
                    if (task?.key) {
                        keys.add(task.key);
                    }
                });
                return keys;
            }, [visibleTasks]);
            const statsC = useStatsDerivedC({
                ...stats, ...statsA, scope, effectivePriorityWeightMap, isBurnoutClosedStatus, isCompletedSprintSelected,
                priorityAxis, priorityOrder, resolveStatsTeamColor, showStats
            });
            const { priorityTeamIds, isLeadTimesFocusMode } = statsC;
            // Catch Up is the all-false fallthrough of the ENG mode booleans, so Board has to opt
            // out here explicitly or the whole task list renders underneath the board.
            const quarterNoticeScope = engWorkspaceConfigured && quarterUnavailable
                && (selectedView === 'epm' || (selectedView === 'eng' && !showStats && !showMyTeam && !(showBoard && boardStrictScope)))
                ? {
                    quarter: quarterAdmission.quarter, status: quarterAdmission.status,
                    configurationName: quarterAdmission.configuration?.name || '',
                    missing: workBootstrap.missingByConfiguration?.[quarterAdmission.configuration?.id] || [],
                    diagnostics: catalogDiagnostics[quarterAdmission.configuration?.id] || null,
                } : null;
            const shouldRenderEngTaskList = selectedView === 'eng' && !showBoard && !showMyTeam && !isStatsSourceOnlyStatsView && engWorkspaceConfigured && !(quarterUnavailable && !showStats);
            const sprintCatalogWarning = sprintError && sprintCatalogState.validatedSnapshot
                ? sprintError
                : sprintCatalogState.selectionPreserved && !selectedSprintInfo ? 'Selected Sprint is unavailable. Choose a Sprint or refresh the catalog.' : '';
            const displayedEngError = sprintCatalogWarning ? error : (sprintError || error);
            const storyReadinessMessage = storyReadinessStatusMessage(storyReadiness.status, storyRequirementNavigationError, { error: storyReadiness.error, names: entityNames });
            const onboardingEngReadiness = deriveOnboardingEngReadiness({
                tasksFetched,
                loading,
                productTasksLoading,
                techTasksLoading,
                displayedEngError
            });
            const retryEngLoad = sprintError ? () => loadSprints(true) : fetchTasks;
            const {
                hierarchy: engWorkHierarchy,
                epicGroups,
                initiativeGroups,
                hasInitiativeData,
                groupByInitiative,
                groupTasksByEpic,
            } = useEngWorkHierarchy({
                workModel,
                visibleTasksForList, epicDetails, capacityTasks,
                readinessSnapshot: storyReadiness.snapshot,
                readinessStatus: storyReadiness.status,
                showPlanning, selectedSprint,
                selectedSprintName: selectedSprintInfo?.name || '',
                selectedSprintState, activeGroupId, selectedTeams, isAllTeamsSelected,
                showTech, showProduct, searchQuery,
                statusNeutral: showPlanning ? true : engCatchUpFilters.facetViews?.[0]?.isNeutral && !burnoutTaskFilter,
                priorityNeutral: showPlanning ? true : engCatchUpFilters.facetViews?.[1]?.isNeutral && !burnoutTaskFilter,
                admitsEpicProjectTrack: engCatchUpFilters.admitsEpicProjectTrack, admitsAllocation: engCatchUpFilters.admitsAllocation,
                engEpicSort, groupByInitiativeChoice, readingScopeKey: JSON.stringify([selectedView, epmSurface, showBoard, showStats, scenarioSurfaceActive, authResumeStagedRevision, loadEpochRef.current, authResumePrincipalRef.current, connectionRecoveryPrincipalRef.current, sharedConfigRevision, groupsConfig?.configRevision, jiraUrl, engStatusFilter, engPriorityFilter, engProjectTrackFilter, engAllocationFilter]),
                planningOriginals: showPlanning ? planningOriginals : null,
            });
            const planningReviewRows = React.useMemo(() => [
                ...buildPlanningReviewRows({ epicGroups, visibleTasks: visibleTasksForList, mode: 'epic', getTeamInfo, workModel }),
                ...buildPlanningReviewRows({ epicGroups, visibleTasks: visibleTasksForList, mode: 'story', getTeamInfo, workModel }),
            ], [epicGroups, visibleTasksForList, getTeamInfo, workModel]);
            const trackPlanningReviewAction = React.useCallback((action, params = {}) => {
                if (action === 'sort_changed') {
                    trackSortChanged('planning_review', params.sortKey === 'custom' ? 'custom' : ['key', 'summary', 'status', 'priority', 'storyPoints', 'team', 'project', 'assignee', 'epic', 'components', 'capacity', 'projectTrack'].includes(params.sortKey) ? analyticsToken(params.sortKey) : 'custom', { feature_name: 'planning_review', source_surface: 'planning' });
                    return;
                }
                const payload = buildPlanningReviewAnalyticsParams(action, params);
                if (payload) trackProductEvent('planning_action', payload);
            }, [trackProductEvent, trackSortChanged]);
            planningReviewActionRef.current = trackPlanningReviewAction;
            if (sprintCatalogState.browserContextId) planningReviewBrowserContextRef.current = sprintCatalogState.browserContextId;
            const planningReviewOwner = usePlanningSprintReview({
                controller: planningReviewController,
                sprintId: selectedSprint, active: (selectedView === 'eng' && showPlanning || Boolean(pendingPlanningAuthResumeRef.current)) && engWorkspaceConfigured && (!shareViewHold || Boolean(pendingPlanningAuthResumeRef.current)) && reviewGroupReady, groupId: reviewGroupId,
                // The review namespace is the configuration (id + model), not its revision or the viewed quarter: an era switch
                // loads the other namespace; a revision refresh after a stale write keeps the draft in place.
                contextKey: `${authMode}|${jiraUrl}|${planningReviewBrowserContextRef.current}|${authResumeStagedRevision}|${workContext ? `${workContext.id}:${workModel}` : ''}`,
                workModel,
                planScope: { workspaceId: authResumePrincipalRef.current?.workspaceId || '', groupId: reviewGroupId, sprintId: String(selectedSprint || ''), namespaceId: workModel === 'legacy' ? null : workContext?.id || null },
                candidateRows: planningCandidateTasks.map(task => ({ issueId: String(task.id), key: task.key, rowKind: 'story', synthetic: false })),
                backendUrl: BACKEND_URL, rows: planningReviewRows, automaticHoldRef: planningAutomaticReadRef, onReviewAction: trackPlanningReviewAction,
            });
            const planningSourceReady = tasksFetched && !productTasksLoading && !techTasksLoading && !error;
            const planningReview = { ...planningReviewOwner, capabilities: {
                ...planningReviewOwner.capabilities,
                canSave: Boolean(planningReviewOwner.capabilities.canSave && planningSourceReady && reviewGroupReady && !groupsLoading && !pendingPlanningAuthResumeRef.current),
            } };
            planningReviewGuardRef.current = callback => {
                if (pendingPlanningAuthResumeRef.current) {
                    setPlanningRecoveryError('Restore or discard the recovered plan before changing its scope.');
                    return Promise.resolve(false);
                }
                return planningReview.guardScopeChange(callback);
            };
            useEffect(() => {
                void restorePlanningRecovery({
                    planningReview, groupsLoading, sprintsLoading, tasksFetched, productTasksLoading, techTasksLoading,
                    pendingConnectionRecoveryRef, releaseConnectionRecoveryOwnership,
                    restoreSelectedTeams: teams => setSelectedTeams(normalizeSelectedTeams(teams)),
                });
            }, [authResumeStagedRevision, planningAuthResumeLoadRevision, tasksFetched, productTasksLoading, techTasksLoading, groupsLoading, sprintsLoading, planningReview.planReady, planningReview.loading, planningReview.contextKey, planningReview.groupId, planningReview.sprintId, clearAuthResumeWhenSettled]);
            const matchingPlanningTasks = React.useMemo(() => {
                const authorized = new Set((planningReview.planEntries || []).map(entry => entry.issueId));
                return visibleTasksForList.filter(task => authorized.has(String(task.id || '')));
            }, [visibleTasksForList, planningReview.planEntries]);
            const planningReviewAdmittedCounts = React.useMemo(() => planningReviewScopeCounts({
                tasks: capacityTasks, selectedTeamIds: selectedTeamSet, allTeams: isAllTeamsSelected,
                groupTeamIds: activeGroupTeamIds, projects: savedSelectedProjects,
                readinessEpics: storyReadiness.snapshot?.epics || [], getTeamInfo,
            }), [capacityTasks, selectedTeamSet, isAllTeamsSelected, activeGroupTeamIds, savedSelectedProjects, storyReadiness.snapshot, getTeamInfo]);
            // Board's own epic-level filter pipeline (§7.1, D19, O6) — sprint/group/team scope
            // only, gated by neither surface's facets (the leak Task 11 flagged).
            const strictBoardPresentation = useStrictEngBoardPresentation({ workModel, entityNames, active: boardScopeRequested, owner: strictBoard, savedBoard: activeGroup?.board || null, searchQuery, showBoard, visibleTaskCount: visibleTasks.length, trackSearch, legacyFilterInput: { scopeTasks: engFilterScopeTasks, epicsInScope, epicDetails, isTechTask, searchQuery, groupTasksByEpic, selection: engBoardFilterSelection } });
            const { boardEpicGroups, boardFilters, boardEpicGroupsFiltered, model: strictBoardModel, workItemKeys: activeJiraExportWorkItemKeys } = strictBoardPresentation;
            const boardJiraEpicKeys = React.useMemo(
                () => normalizeJiraExportKeys(boardEpicGroupsFiltered.filter(group => group.key !== 'NO_EPIC').map(group => group.key)),
                [boardEpicGroupsFiltered]
            );
            const boardJiraStoryKeys = React.useMemo(
                () => collectJiraExportKeysFromTasks(boardEpicGroupsFiltered.flatMap(group => group.tasks || []), 'stories'),
                [boardEpicGroupsFiltered]
            );
            const compactPlanningPanel = showPlanning && !planningPanelExpanded;
            React.useEffect(() => { if (!showPlanning && confirmedEdit) ackConfirmed(confirmedEdit.keys); }, [showPlanning, confirmedEdit, ackConfirmed]); // an edit confirmed after leaving Planning must not blink on the next visit
            const compactStickyTop = compactStickyVisible ? compactHeaderOffset : 0;
            const planningStickyHeight = showPlanning ? planningOffset : 0;
            const pinHeight = isCatchUpMode && alertPin ? PIN_HEIGHT : 0;
            const filterBarStickyTop = compactStickyTop; const epicStickyTop = compactStickyTop + planningStickyHeight + filterBarHeight + pinHeight;
            alertStackRef.current = { compactHeight: compactHeaderOffset, filterBarHeight, pinHeight }; // read after two frames, so the pinned × sees the pin cleared
            useEffect(() => {
                const computeStickyEpicFocus = () => {
                    stickyEpicFrameRef.current = null;
                    const stickyTop = Math.max(0, Number(epicStickyTop) || 0);
                    let nextStickyKey = null;
                    let closestTop = -Infinity;
                    epicRefMap.current.forEach((node, epicKey) => {
                        if (!node || !node.isConnected) return;
                        const header = node.querySelector('.epic-header');
                        if (!header) return;
                        const blockRect = node.getBoundingClientRect();
                        const headerRect = header.getBoundingClientRect();
                        const headerHeight = headerRect.height || 0;
                        const isHeaderPinned = blockRect.top <= stickyTop
                            && blockRect.bottom > (stickyTop + headerHeight + 8);
                        if (!isHeaderPinned) return;
                        if (blockRect.top > closestTop) {
                            closestTop = blockRect.top;
                            nextStickyKey = epicKey;
                        }
                    });
                    // A same-value setState still queues an update that costs App a render later (#323 DoD 9), so skip it.
                    if (renderedLayoutRef.current.stickyEpicFocusKey !== nextStickyKey) { renderedLayoutRef.current.stickyEpicFocusKey = nextStickyKey; setStickyEpicFocusKey(nextStickyKey); }
                };

                const scheduleStickyEpicFocus = () => {
                    if (stickyEpicFrameRef.current != null) return;
                    stickyEpicFrameRef.current = window.requestAnimationFrame(computeStickyEpicFocus);
                };

                scheduleStickyEpicFocus();
                window.addEventListener('scroll', scheduleStickyEpicFocus, { passive: true });
                window.addEventListener('resize', scheduleStickyEpicFocus);
                return () => {
                    window.removeEventListener('scroll', scheduleStickyEpicFocus);
                    window.removeEventListener('resize', scheduleStickyEpicFocus);
                    if (stickyEpicFrameRef.current != null) {
                        window.cancelAnimationFrame(stickyEpicFrameRef.current);
                        stickyEpicFrameRef.current = null;
                    }
                };
            }, [epicGroups, epicStickyTop]);

            const epmRollupExportBoards = React.useMemo(() => {
                const boards = Array.isArray(visibleEpmRollupBoards)
                    ? visibleEpmRollupBoards
                    : (epmRollupTree ? [{ project: selectedEpmProject, tree: epmRollupTree }] : []);
                return boards;
            }, [visibleEpmRollupBoards, epmRollupTree, selectedEpmProject]);
            const epmJiraEpicKeys = React.useMemo(
                () => collectJiraExportKeysFromEpmRollupBoards(epmRollupExportBoards, 'epics'),
                [epmRollupExportBoards]
            );
            const epmJiraStoryKeys = React.useMemo(
                () => collectJiraExportKeysFromEpmRollupBoards(epmRollupExportBoards, 'stories'),
                [epmRollupExportBoards]
            );
            const activeJiraExportEpicKeys = React.useMemo(() => {
                if (scenarioSurfaceActive) return scenarioJiraEpicKeys;
                if (selectedView === 'epm') return epmJiraEpicKeys;
                // Board shows one card per epic, so it exports its own epic set rather than the
                // epics implied by the Catch Up story list.
                if (showMyTeam) return [];
                if (showBoard) return boardJiraEpicKeys;
                return visibleTaskJiraEpicKeys;
            }, [selectedView, scenarioSurfaceActive, showBoard, showMyTeam, epmJiraEpicKeys, scenarioJiraEpicKeys, boardJiraEpicKeys, visibleTaskJiraEpicKeys]);
            const activeJiraExportStoryKeys = React.useMemo(() => {
                if (scenarioSurfaceActive) return scenarioJiraStoryKeys;
                if (selectedView === 'epm') return epmJiraStoryKeys;
                if (showMyTeam) return [];
                if (showBoard) return boardJiraStoryKeys;
                return visibleTaskJiraStoryKeys;
            }, [selectedView, scenarioSurfaceActive, showBoard, showMyTeam, epmJiraStoryKeys, scenarioJiraStoryKeys, boardJiraStoryKeys, visibleTaskJiraStoryKeys]);
            const epmDependencyTasks = React.useMemo(() => {
                const boards = epmRollupExportBoards;
                return flattenEpmRollupBoardsForDependencies(boards);
            }, [epmRollupExportBoards]);

            const dependencyTasks = React.useMemo(
                () => selectedView === 'epm' ? epmDependencyTasks : [...loadedProductTasks, ...loadedTechTasks],
                [selectedView, epmDependencyTasks, loadedProductTasks, loadedTechTasks]
            );
            const dependencyKeySignature = React.useMemo(
                () => buildDependencyKeySignature(dependencyTasks),
                [dependencyTasks]
            );

            useEffect(() => {
                if (boardScopeRequested) { setDependencyData({}); return; }
                if (!showDependencies && !showBlockedAlert) {
                    setDependencyData({});
                    if (selectedView === 'eng') activePerformanceLoadRef.current?.dependenciesFinished();
                    return;
                }
                if (selectedView === 'eng') {
                    if (activePerformanceLoadRef.current && !activePerformanceLoadRef.current.primaryReady) return;
                    if (selectedSprint !== null && lastLoadedSprintRef.current !== selectedSprint) return;
                    if (!tasksFetched || productTasksLoading || techTasksLoading) return;
                }
                if (selectedView === 'epm' && epmRollupLoading) {
                    return;
                }
                if (!dependencyKeySignature) {
                    setDependencyData({});
                    if (selectedView === 'eng') activePerformanceLoadRef.current?.dependenciesFinished();
                    return;
                }
                const keys = dependencyKeySignature.split('|').filter(Boolean);
                const measuredLoad = selectedView === 'eng' ? activePerformanceLoadRef.current : null;
                const started = performance.now();
                void fetchDependencies(keys).then(outcome => measuredLoad?.dependenciesFinished(outcome, performance.now() - started));
            }, [selectedView, boardScopeRequested, showDependencies, showBlockedAlert, dependencyKeySignature, selectedSprint, tasksFetched, productTasksLoading, techTasksLoading, epmRollupLoading, performanceLoadRevision, dependencyRefreshNonce]);
            useEffect(() => { dependencySkipRef.current.disarm(); }, [dependencyKeySignature]);

            useEffect(() => {
                if (!showDependencies) {
                    setDependencyFocus(null);
                }
            }, [showDependencies]);

            const issueByKey = React.useMemo(
                () => buildIssueByKey(dependencyTasks),
                [dependencyTasks]
            );

            const activeDependencyFocus = dependencyFocus || dependencyHover;
            const focusRelatedSet = React.useMemo(() => {
                return new Set(activeDependencyFocus?.relatedKeys || []);
            }, [activeDependencyFocus]);

            const selectedEpmProjectUpdateLine = [selectedEpmProject?.latestUpdateDate, selectedEpmProject?.latestUpdateSnippet || 'No updates yet']
                .filter(Boolean)
                .join(' · ');

            const removeTask = (task) => {
                const taskKey = task?.key;
                if (!taskKey) return;
                setProductTasks(prev => prev.filter(t => t.key !== taskKey));
                setTechTasks(prev => prev.filter(t => t.key !== taskKey));
            };

            const prefersReducedMotion = () => (
                window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
            );
            const afterTwoFrames = callback => window.requestAnimationFrame(() => window.requestAnimationFrame(callback));
            const scrollToTop = () => window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
            // Lands an alert target just below the sticky stack it will have at landing (alertLandingTop); false when there is no target.
            const scrollToAlertTarget = (element) => {
                if (!element) return false;
                const top = alertLandingTop({ ...alertStackRef.current, elementDocTop: element.getBoundingClientRect().top + window.scrollY, headerBottom: (headerRef.current?.getBoundingClientRect().bottom ?? 0) + window.scrollY });
                window.scrollTo({ top, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
                return true;
            };

            const highlightTaskItem = (element) => {
                if (!element) return;
                if (alertHighlightRef.current && alertHighlightRef.current !== element) {
                    alertHighlightRef.current.classList.remove('task-highlight');
                }
                alertHighlightRef.current = element;
                element.classList.add('task-highlight');
                if (alertHighlightTimeoutRef.current) {
                    window.clearTimeout(alertHighlightTimeoutRef.current);
                }
                alertHighlightTimeoutRef.current = window.setTimeout(() => {
                    element.classList.remove('task-highlight');
                }, 2200);
            };

            const scrollToTaskItem = (taskKey) => {
                if (!taskKey) return false;
                const element = document.querySelector(`[data-issue-key="${taskKey}"]`);
                if (!element) return false;
                element.scrollIntoView({
                    behavior: prefersReducedMotion() ? 'auto' : 'smooth',
                    block: 'center'
                });
                // The pin mounts in the same click, so check its clearance once it has laid out.
                afterTwoFrames(() => {
                    if (!document.querySelector('[data-alert-pin]')) return;
                    const rect = element.getBoundingClientRect();
                    const top = clearCenteredTarget({ elementTop: rect.top, elementHeight: rect.height, scrollY: window.scrollY, viewportHeight: window.innerHeight, stickyBottom: measureStickyBottom([...STICKY_STACK_SELECTORS, '.filterbar-wrap']) });
                    if (top !== null) window.scrollTo({ top, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
                });
                highlightTaskItem(element);
                return true;
            };

            const handleAlertStoryClick = (taskKey, editStoryPoints = false) => navigateToAlertStory({
                taskKey, editStoryPoints, revealStory: scrollToTaskItem, clearFilters: clearEngFilters,
                onMissing: key => jiraUrl && window.open(`${jiraUrl}/browse/${key}`, '_blank', 'noopener,noreferrer')
            });

            const dismissAlertItem = (taskKey, { suppressCelebration = false } = {}) => {
                if (!taskKey) return;
                const resolvedTypes = [];
                if (missingAlertKeySet.has(taskKey) && missingAlertKeySet.size === 1) resolvedTypes.push('missing');
                if (blockedAlertKeySet.has(taskKey) && blockedAlertKeySet.size === 1) resolvedTypes.push('blocked');
                if (postponedAlertKeySet.has(taskKey) && postponedAlertKeySet.size === 1) resolvedTypes.push('followup');
                if (needsStoriesAlertKeySet.has(taskKey) && needsStoriesAlertKeySet.size === 1) resolvedTypes.push('waiting');
                if (waitingAlertKeySet.has(taskKey) && waitingAlertKeySet.size === 1) resolvedTypes.push('waiting');
                if (emptyAlertKeySet.has(taskKey) && emptyAlertKeySet.size === 1) resolvedTypes.push('empty');
                if (doneAlertKeySet.has(taskKey) && doneAlertKeySet.size === 1) resolvedTypes.push('done');
                if (resolvedTypes.length && !suppressCelebration) {
                    triggerAlertCelebration({ types: resolvedTypes });
                }
                alertDismissedRef.current = true;
                setDismissedAlertKeys(prev => (prev.includes(taskKey) ? prev : [...prev, taskKey]));
            };

            const handleDependencyFocusClick = (event) => {
                const button = event.target.closest('button[data-dep-chip]');
                if (button) {
                    event.preventDefault();
                    const taskKey = button.getAttribute('data-task-key');
                    const action = button.getAttribute('data-dep-chip');
                    if (!taskKey || !action) return;
                    if (dependencyFocus && dependencyFocus.taskKey === taskKey && dependencyFocus.action === action) {
                        setDependencyFocus(null);
                        return;
                    }
                    const nextFocus = buildDependencyFocusWithScreenState(buildDependencyFocusPayload({
                        taskKey,
                        action,
                        dependencyData,
                        issueByKey
                    }));
                    setDependencyFocus(nextFocus);
                    return;
                }
                if (dependencyFocus && !event.target.closest('.task-item')) {
                    setDependencyFocus(null);
                }
            };

            const handleDependencyHoverEnter = (taskKey, action) => {
                if (!taskKey || !action) return;
                if (dependencyFocus) return;
                setDependencyHover(buildDependencyFocusPayload({
                    taskKey,
                    action,
                    dependencyData,
                    issueByKey
                }));
            };

            const handleDependencyHoverLeave = (taskKey, action) => {
                if (dependencyFocus) return;
                setDependencyHover((prev) => {
                    if (!prev) return prev;
                    if (prev.taskKey !== taskKey || prev.action !== action) return prev;
                    return null;
                });
            };

            useEffect(() => {
                if (dependencyFocus) {
                    setDependencyHover(null);
                }
            }, [dependencyFocus]);

            useEffect(() => {
                if (!dependencyFocus) return;
                const handleKey = (event) => {
                    if (readPendingAuthenticationRequired()) return;
                    if (event.key === 'Escape') {
                        setDependencyFocus(null);
                    }
                };
                window.addEventListener('keydown', handleKey);
                return () => window.removeEventListener('keydown', handleKey);
            }, [dependencyFocus]);

            useEffect(() => {
                if (!dependencyFocus) return;
                const missingKeys = (dependencyFocus.missingKeys || []).filter(key => !dependencyLookupCache[key]);
                if (!missingKeys.length) return;
                let isCancelled = false;
                const controller = registerSprintFetch(), readToken = issueEditStateRef.current.beginRead();
                const fetchLookup = async () => {
                    setDependencyLookupLoading(true);
                    try {
                        const response = await requestIssuesLookup(BACKEND_URL, missingKeys, { signal: controller.signal });
                        if (!response.ok) {
                            console.error('Dependency lookup failed:', response.status);
                            return;
                        }
                        const data = await response.json();
                        if (isCancelled) return;
                        const issues = issueEditStateRef.current.reconcileIssues(data.issues || [], readToken);
                        setDependencyLookupCache(prev => {
                            const next = { ...prev };
                            issues.forEach(issue => {
                                if (issue.key) {
                                    next[issue.key] = issue;
                                }
                            });
                            return next;
                        });
                    } catch (err) {
                        if (err.name === 'AbortError') return;
                        console.error('Dependency lookup error:', err);
                    } finally {
                        issueEditStateRef.current.finishRead(readToken); if (!isCancelled) {
                            setDependencyLookupLoading(false);
                        }
                        cleanupSprintFetch(controller);
                    }
                };
                fetchLookup();
                return () => {
                    isCancelled = true;
                    try {
                        controller.abort();
                    } catch (err) {
                        // ignore
                    }
                };
            }, [dependencyFocus, dependencyLookupCache]);

            const {
                toggleTaskSelection,
                clearSelectedTasks,
                selectAllVisiblePlanningTasks,
                selectPlanningReviewStories,
                includePlanningTasksByStatus,
                removePlanningTasksByStatus,
                undoPlanningSelectionChange
            } = createPlanningSelectionHandlers({
                controller: planningReviewController,
                selectionTasks: planningCandidateTasks,
                visibleTasksForList: matchingPlanningTasks,
                normalizeStatus,
                trackPlanningSelection,
            });

            const canToggleSharedGroupExcludedCapacity = canEditSharedConfiguration && !(showGroupManage && isGroupDraftDirty);

            const toggleSharedGroupExcludedCapacityEpic = (epicKey) => saveSharedExcludedCapacityToggle({
                backendUrl: BACKEND_URL,
                epicKey,
                activeGroupId,
                canEditSharedConfiguration,
                showGroupManage,
                isGroupDraftDirty,
                showPlanning,
                groupsConfig,
                applySavedGroupsConfig,
                setGroupDraftError,
                trackSettingsAction,
                groupStateRef,
                excludedCapacityCacheRef
            });

            // Calculate sum of Story Points for selected tasks
            const calculateSelectedSP = () => {
                let sum = 0;
                selectionTasks.forEach(task => {
                    if (selectedTasks[task.key]) {
                        const sp = task.fields.customfield_10004;
                        if (sp) {
                            sum += parseFloat(sp);
                        }
                    }
                });
                return sum;
            };

            const planningSelectionSummary = React.useMemo(() => buildPlanningSelectionSummary({
                tasks: projectPlanningOriginals(planningCandidateTasks, planningOriginals), shownTasks: visibleTasksForList,
                selectedTasks, selectedTeamIds: selectedTeamSet, allTeams: isAllTeamsSelected, getTeamInfo,
            }), [planningCandidateTasks, planningOriginals, visibleTasksForList, selectedTasks, selectedTeamSet, isAllTeamsSelected, getTeamInfo]);
            const selectedTasksList = showPlanning ? planningSelectionSummary.selectedTasks : [];
            const areAllVisiblePlanningTasksSelected = showPlanning &&
                matchingPlanningTasks.length > 0 &&
                matchingPlanningTasks.every(task => selectedTasks[task.key]);

            const selectedPlanningTasksList = React.useMemo(() => {
                if (!showPlanning) return [];
                return buildSelectedPlanningTasksList(selectedTasksList, excludedEpicSet, normalizeEpicKey);
            }, [showPlanning, selectedTasksList, excludedEpicSet]);
            const selectedSP = React.useMemo(() => showPlanning ? sumPlanningStoryPoints(selectedTasksList) : 0, [showPlanning, selectedTasksList]);
            const selectedCount = showPlanning ? selectedTasksList.length : 0;
            const statusTransitionSourceSurface = showPlanning ? 'planning' : showBoard ? 'board' : showMyTeam ? 'my_team' : 'catch_up';
            const statusTransitionEnabled = isStatusTransitionSurfaceEnabled({
                selectedView, showPlanning, showStats,
            }) && !showGroupManage;
            const [onboardingPreviewSession, setOnboardingPreviewSession] = useState(null);
            const onboardingPreviewDescriptorMatches = React.useCallback((left, right) => Boolean(left && right
                && left.sessionId === right.sessionId
                && left.stepId === right.stepId
                && left.fieldKind === right.fieldKind
                && left.issueKey === right.issueKey
                && left.targetIdentity === right.targetIdentity), []);
            const handleOnboardingPreviewTargetChange = React.useCallback((descriptor) => {
                setOnboardingPreviewSession(descriptor ? { ...descriptor, state: 'closed', reason: '' } : null);
            }, []);
            const handleOnboardingPreviewLifecycleChange = React.useCallback((descriptor, lifecycle) => {
                setOnboardingPreviewSession((current) => (
                    !onboardingPreviewDescriptorMatches(current, descriptor)
                        || (current.state === 'closed' && !['loading', AUTHENTICATION_REQUIRED_CODE].includes(lifecycle?.state))
                        ? current
                        : { ...current, state: lifecycle?.state || current.state, reason: lifecycle?.reason || '' }
                ));
            }, [onboardingPreviewDescriptorMatches]);
            const invalidateEngIssueFieldSources = ({ field, issueKey, role, sourceSurface, outcome }) => {
                if (field === 'assignee') {
                    resetStatsTransientRefs({ burnoutCacheRef, cohortCacheRef, excludedCapacityCacheRef }); setBurnoutData(null); setCohortData(null); setExcludedCapacityData(null); setIssuePeopleStatsRevision(value => value + 1); setExcludedCapacityRefreshNonce(value => value + 1);
                    if (sourceSurface === 'my_team') rearmCatchUpAlerts();
                    else if (outcome !== 'unknown') invalidateAlertsAfterEdit({ keys: [issueKey], field, role });
                } else if (field === 'customfield_10004' || field === 'storyPoints') {
                    excludedCapacityCacheRef.current = {}; setExcludedCapacityData(null); setDependencyData({}); setDependencyLookupCache({}); setDependencyRefreshNonce(value => value + 1); setExcludedCapacityRefreshNonce(value => value + 1); rearmCatchUpAlerts();
                }
            };
            const invalidateAlertsAfterEdit = ({ keys, field, role }) => {
                if (!keys?.length) return;
                if (field === 'assignee') {
                    if (!isCatchUpMode || !epicRefresh.recheckAlertsForEdit({ keys, field, role }).handled) planningAlertsDirtyRef.current = true;
                    return;
                }
                if (statusTransitionSourceSurface === 'planning') { if (field === 'status') planningAlertsDirtyRef.current = true; return; }
                if (!epicRefresh.recheckAlertsForEdit({ keys, field }).handled) rearmCatchUpAlerts();
            };
            issueEditStateRef.current.setInvalidationHandler(invalidateEngIssueFieldSources);
            // `meta` (status/priority edits only): `phase` optimistic/provisional never reaches the group caches, which hold
            // authoritative values; `expected` guards a rollback so it applies only where the optimistic value still shows.
            // Re-sorts the Product and Tech lanes (and every cached Department snapshot) holding `issueKey` as a reload would; other pending Stories stay put.
            const reorderLanesFor = React.useCallback((issueKey) => {
                const originals = issueEditStateRef.current.planningOriginals();
                [setProductTasks, setTechTasks].forEach(setter => setter(lane => sortLaneForSettledKey(lane, issueKey, originals, PRIORITY_ORDER)));
                groupStateRef.current = new Map([...groupStateRef.current].map(([id, snapshot]) => [id, reorderSettledSnapshot(snapshot, issueKey, originals, PRIORITY_ORDER)]));
            }, []);
            const applyLocalEngIssueField = React.useCallback((issueKey, fieldName, fieldValue, meta) => {
                recentEditKeysRef.current.set(issueKey, Date.now());
                strictBoard.applyIssueField(issueKey, fieldName, fieldValue);
                storyReadiness.applyIssueField?.(issueKey, fieldName, fieldValue);
                const patchList = prev => patchEngIssueList(prev, issueKey, fieldName, fieldValue, meta?.expected, meta?.phase);
                [setProductTasks, setTechTasks, setLoadedProductTasks, setLoadedTechTasks, setReadyToCloseProductTasks, setReadyToCloseTechTasks,
                    setProductEpicsInScope, setTechEpicsInScope, setReadyToCloseProductEpicsInScope, setReadyToCloseTechEpicsInScope,
                    setMissingPlanningInfoTasks, setMissingInfoEpics, setBacklogProductEpics, setBacklogTechEpics].forEach(setter => setter(patchList));

                setEpicDetails(prev => applyLocalEpicDetailsFieldUpdate(prev, issueKey, fieldName, fieldValue, meta?.expected));
                if (meta?.phase !== 'optimistic' && meta?.phase !== 'provisional') groupStateRef.current = patchEngLoadedState({}, groupStateRef.current, issueKey, fieldName, fieldValue, meta?.expected).groups;
                // A confirmed Planning priority edit moves its Story to where a reload would place it, unless an open editor holds the order.
                if (meta?.reorder && !deferReorder(issueKey)) reorderLanesFor(issueKey);
                if (meta?.reveal) { if (meta.phase === 'optimistic') noteEditStart(issueKey); else if (meta.phase === 'confirmed') noteConfirmed(issueKey); }
                if (!meta?.observed && meta?.phase !== 'optimistic' && meta?.phase !== 'rejected') invalidateEngIssueFieldSources({ ...meta, issueKey, field: fieldName });
                applyLocalSubtaskField(issueKey, fieldName, fieldValue, meta?.expected);
                if (meta?.cohort !== false) patchMyTeamCohorts(issueKey, fieldName, fieldValue, meta?.expected); // one patch: Catch Up's lists and the My Team cohort
            }, [applyLocalSubtaskField, strictBoard, storyReadiness.applyIssueField, deferReorder, reorderLanesFor, noteEditStart, noteConfirmed]);
            const strictBoardMutationProps = strictEngBoardMutationProps({ active: boardScopeRequested, scopeType: strictBoardData.scope?.type, coordinator: strictBoard.mutationCoordinator, refresh: refreshAfterStrictBoardMutation, sourceSurface: statusTransitionSourceSurface, loadLegacy: refreshLegacyBoardTasks, retrySubtasks: retryStorySubtasks });
            const issueFieldEditsEnabled = authMode === 'atlassian_oauth' && statusTransitionEnabled;
            const engMutationScopeKey = buildMutationScopeKey({ boardScopeType: strictBoardData.scope?.type, boardScopeSprintId: strictBoardData.scope?.sprintId, selectedSprint, activeGroupId, sourceSurface: statusTransitionSourceSurface });
            const issueFieldEdits = useEngIssueFieldEdits({ backendUrl: BACKEND_URL, issueEditState: issueEditStateRef.current, getContextKey: () => `${authMode}|${jiraUrl}|${authResumeStagedRevision}|${workContextKey}`,
                onAuthRecoveryRequired: () => trackAppError('auth', 'session_recovery', 'reauth'), onActiveEditorChange: editor => holdEditor('fields', editor?.issueKey), onAction: (workflowAction, editor, result) => trackIssueFieldEditAction(workflowAction, { fieldName: editor.field === 'deliveryOwner' ? 'delivery_owner' : editor.field === 'storyPoints' ? 'story_points' : editor.field, issueKind: editor.issueKind, sourceSurface: editor.sourceSurface, result }), onConfirm: edit => strictBoardMutationProps.onFieldConfirmed(edit, applyLocalEngIssueField), onOptimistic: edit => edit.field === 'storyPoints' && (edit.sourceSurface === 'my_team' ? void patchMyTeamCohorts(edit.issueKey, 'customfield_10004', edit.value, undefined, 'optimistic') : edit.sourceSurface === 'planning' && (applyLocalEngIssueField(edit.issueKey, 'customfield_10004', edit.value, { phase: 'optimistic' }), true)), onRevert: edit => edit.field === 'storyPoints' && (edit.sourceSurface === 'my_team' ? patchMyTeamCohorts(edit.issueKey, 'customfield_10004', edit.value, edit.expected) : edit.sourceSurface === 'planning' && applyLocalEngIssueField(edit.issueKey, 'customfield_10004', edit.value, { phase: 'rejected' })),
                getAuthorityKey: () => authMode === 'atlassian_oauth' && !readPendingAuthenticationRequired() ? JSON.stringify([authResumePrincipalRef.current, connectionRecoveryPrincipalRef.current, jiraUrl]) : '',
                workContext, getAssigneeScope: () => JSON.stringify([selectedView, showStats, engMutationScopeKey, workContextKey, authResumeStagedRevision, sharedConfigRevision, groupsConfig?.configRevision, issueFieldEditsEnabled]),
                getAssigneePeople: () => strictBoardActive ? { board: strictBoardData } : { productTasks, techTasks, epicDetails },
                onAssigneeObserved: edit => applyLocalEngIssueField(edit.issueKey, 'assignee', edit.value, { observed: true }),
                onAssigneeStale: () => { groupStateRef.current.delete(activeGroupId); planningAlertsDirtyRef.current = true; },
                getAdmittedScope: () => (selectedView === 'eng' && showMyTeam ? myTeamShell.editScope : null), onScopeStale: (scope, action) => { if (action?.kind === 'patch') applyLocalEngIssueField(action.issueKey, action.jiraField, action.value, { cohort: action.cohort }); markMyTeamCohortStale(scope); } }); // #311: the My Team row's admitted scope (real principal), read at dispatch; a late acknowledgement for another fence patches Catch Up by key and marks that cohort stale, never the current row
            mutationScopeRef.current = engMutationScopeKey;
            const statusTransitions = useEngStatusTransitions({
                backendUrl: BACKEND_URL,
                storySubtasksByKey,
                selectedSprint,
                sourceSurface: statusTransitionSourceSurface,
                ...strictBoardMutationProps.status,
                mutationScopeKey: engMutationScopeKey,
                trackIssueStatusAction, leafKind: entityNames.childKind,
                onAuthRecoveryRequired: () => trackAppError('auth', 'session_recovery', 'reauth'),
                issueEditState: issueEditStateRef.current,
                onApplyLocalStatus: (issueKey, statusName, meta) => {
                    applyLocalEngIssueField(issueKey, 'status', { name: statusName }, meta);
                    storyReadiness.patchEpic(issueKey, 'status', { name: statusName }); // readiness-only epics: no-op for any other key
                },
                onAlertDataInvalidated: ({ keys } = {}) => invalidateAlertsAfterEdit({ keys, field: 'status' }),
            });
            const { closeSingleIssueStatusControl, submitStatusTransition } = statusTransitions;

            const statusTransitionActiveKey = statusTransitions.activeSingleIssueTarget?.key || null;

            const priorityTransitionEnabled = statusTransitionEnabled;
            const priorityTransitions = useEngPriorityTransitions({
                backendUrl: BACKEND_URL,
                selectedSprint,
                sourceSurface: statusTransitionSourceSurface,
                ...strictBoardMutationProps.priority,
                mutationScopeKey: engMutationScopeKey,
                trackIssuePriorityAction,
                onAuthRecoveryRequired: () => trackAppError('auth', 'session_recovery', 'reauth'),
                issueEditState: issueEditStateRef.current,
                onApplyLocalPriority: (issueKey, priorityPatch, meta) => {
                    applyLocalEngIssueField(issueKey, 'priority', priorityPatch, meta);
                    storyReadiness.patchEpic(issueKey, 'priority', priorityPatch); // readiness-only epics: no-op for any other key
                },
                onAlertDataInvalidated: ({ keys } = {}) => invalidateAlertsAfterEdit({ keys, field: 'priority' }),
            });
            const { closePriorityControl, submitPriorityChange } = priorityTransitions;
            const priorityTransitionActiveKey = priorityTransitions.activePriorityTarget?.key || null;

            const projectTrackTransitionEnabled = priorityTransitionEnabled;
            const projectTrackTransitions = useEngProjectTrackTransitions({
                backendUrl: BACKEND_URL,
                selectedSprint,
                sourceSurface: statusTransitionSourceSurface,
                ...strictBoardMutationProps.projectTrack,
                mutationScopeKey: engMutationScopeKey,
                trackIssueProjectTrackAction, issueKind: entityNames.parentKind,
                onAuthRecoveryRequired: () => trackAppError('auth', 'session_recovery', 'reauth'),
                onApplyLocalProjectTrack: (issueKey, value) => applyLocalEngIssueField(issueKey, 'projectTrack', value),
            });
            const { closeProjectTrackControl, submitProjectTrackChange } = projectTrackTransitions;
            const projectTrackTransitionActiveKey = projectTrackTransitions.activeProjectTrackTarget?.key || null;
            const handleOnboardingPreviewCloseRequest = React.useCallback((descriptor, reason) => {
                if (!onboardingPreviewDescriptorMatches(onboardingPreviewSession, descriptor)) return;
                if (descriptor.fieldKind === 'priority') closePriorityControl();
                else if (descriptor.fieldKind === 'track') closeProjectTrackControl();
                else if (descriptor.fieldKind === 'status') closeSingleIssueStatusControl();
                setOnboardingPreviewSession((current) => (
                    onboardingPreviewDescriptorMatches(current, descriptor)
                        ? { ...current, state: 'closed', reason }
                        : current
                ));
            }, [closePriorityControl, closeProjectTrackControl, closeSingleIssueStatusControl, onboardingPreviewDescriptorMatches, onboardingPreviewSession]);

            // The hook clears status options on sprint change but not on group change; close
            // the open menus here so a group switch never carries a stale one.
            React.useEffect(() => {
                closeSingleIssueStatusControl();
                closePriorityControl();
                closeProjectTrackControl();
            }, [activeGroupId, closeSingleIssueStatusControl, closePriorityControl, closeProjectTrackControl]);

            // Every status pill acts on its own issue: a key is required, and the Planning
            // selection never widens the write.
            const handleSubmitStatusTransition = React.useCallback(async (targetStatus, issue, options) => {
                if (!issue?.key) return null;
                return submitStatusTransition(targetStatus, issue.key, options);
            }, [submitStatusTransition]);

            const plannedCapacity = React.useSyncExternalStore(getAssigneeCapacityController(BACKEND_URL).subscribe, getAssigneeCapacityController(BACKEND_URL).getPlannedNumbers); // #323: App re-renders only when a displayed Team's stored number changes
            const {
                selectedAdHocProductSP, selectedAdHocStats, excludedProjectStats, capacityShareLabel, teamCapacityEntries,
                displayedTeamCapacityEntries, capacityScopeSignature, effectiveCapacityState, capacityMutationEnabled,
                handleCapacitySaved, retryCapacity, refreshCapacity, capacityTeamIds, totalCapacityAdjusted,
                estimatedCapacityAdjusted, excludedCapacityAdjusted, capacitySummary, selectedProjectEntries,
                selectedTeamEntries, capacityTotals, showTotalsRow, formatCapacityValue,
            } = useEngCapacity({
                scope: { ...scope, cardTeamIds: planningCardTeamIds },
                showPlanning, capacityEnabled, showProduct: combinedWorkModel || showProduct, showTech: combinedWorkModel || showTech, // DELIVERY's Allocation facet, like Project Track, does not scale capacity
                selectedTasksList, selectedPlanningTasksList, selectedSP, getTeamInfo,
                normalizeStatus, normalizeEpicKey, BACKEND_URL, loadEpochRef,
                epicGroups, epicRefMap, capacityState, capacityStateRef,
                setCapacityState, setCapacityLoading, setCapacityReadRevision, setCapacityReadError,
                setCapacityDataStale, capacityReadModelRef, capacityRefreshNonce, setCapacityRefreshNonce,
                capacityReadGenerationRef, capacityReadAbortRef, activeCapacityScopeRef, capacityScopeHoldRef,
                capacityScopePinRef, capacityScopeKeyRef, capacityReadGuardRef, activeCapacityTeamsRef, plannedCapacity, capacityLoading, capacityReadError, capacityDataStale,
            });

            // Always returns a PriorityIcon element: the menu trigger copies its props and withoutReadout clones it.
            const renderPriorityIcon = (priority, idSeed) => {
                const name = String(priority || '').toLowerCase();
                const label = priority || 'None';
                const shortLabel = formatPriorityShort(priority);
                const priorityAttrs = { 'data-priority': label, 'data-priority-short': shortLabel, 'aria-label': label };
                const iconClass = name.replace(/\s+/g, '-') || 'none';
                const safeId = String(idSeed || 'priority').replace(/[^a-z0-9_-]/gi, '') || 'priority';
                const gradientId = `priority-grad-${safeId}`;
                if (!name) {
                    return (
                        <PriorityIcon className="task-priority-icon none" {...priorityAttrs}>
                            <svg viewBox="0 0 16 16">
                                <circle cx="8" cy="8" r="5" fill="none" stroke="#7a8699" strokeWidth="2"/>
                            </svg>
                        </PriorityIcon>
                    );
                }
                if (name.includes('blocker')) {
                    return (
                        <PriorityIcon className={`task-priority-icon ${iconClass}`} {...priorityAttrs}>
                            <svg viewBox="0 0 16 16">
                                <path d="M8 15c-3.9 0-7-3.1-7-7s3.1-7 7-7 7 3.1 7 7-3.1 7-7 7zM4 7c-.6 0-1 .4-1 1s.4 1 1 1h8c.6 0 1-.4 1-1s-.4-1-1-1H4z" fill="#ff5630"/>
                            </svg>
                        </PriorityIcon>
                    );
                }
                if (name.includes('critical')) {
                    return (
                        <PriorityIcon className={`task-priority-icon ${iconClass}`} {...priorityAttrs}>
                            <svg viewBox="0 0 16 16">
                                <defs>
                                    <linearGradient id={gradientId} gradientUnits="userSpaceOnUse" x1="-46.25" y1="65.1105" x2="-46.25" y2="64.1105" gradientTransform="matrix(12 0 0 -13.1121 563 854.7415)">
                                        <stop offset="0" stopColor="#ff5630"/>
                                        <stop offset="1" stopColor="#ff8f73"/>
                                    </linearGradient>
                                </defs>
                                <path d="M2.5 4l5-2.9c.3-.2.7-.2 1 0l5 2.9c.3.2.5.5.5.9v8.2c0 .6-.4 1-1 1-.2 0-.4 0-.5-.1L8 11.4 3.5 14c-.5.3-1.1.1-1.4-.4-.1-.1-.1-.3-.1-.5V4.9c0-.4.2-.7.5-.9z" fill={`url(#${gradientId})`}/>
                            </svg>
                        </PriorityIcon>
                    );
                }
                if (name.includes('highest') || name.includes('high') || name.includes('major')) {
                    return (
                        <PriorityIcon className={`task-priority-icon ${iconClass}`} {...priorityAttrs}>
                            <svg viewBox="0 0 16 16">
                                <path d="M7.984436 3.200867l-4.5 2.7c-.5.3-1.1.1-1.3-.4s-.2-1.1.3-1.3l5-3c.3-.2.7-.2 1 0l5 3c.5.3.6.9.3 1.4-.3.5-.9.6-1.4.3l-4.4-2.7z" fill="#ff5630"/>
                                <path d="M3.484436 10.200867c-.5.3-1.1.1-1.3-.3s-.2-1.1.3-1.4l5-3c.3-.2.7-.2 1 0l5 3c.5.3.6.9.3 1.4-.3.5-.9.6-1.4.3l-4.4-2.7-4.5 2.7z" fill="#ff7452"/>
                                <path d="M3.484436 14.500867c-.5.3-1.1.2-1.3-.3s-.2-1.1.3-1.4l5-3c.3-.2.7-.2 1 0l5 3c.5.3.6.9.3 1.4-.3.5-.9.6-1.4.3l-4.4-2.7-4.5 2.7z" fill="#ff8f73"/>
                            </svg>
                        </PriorityIcon>
                    );
                }
                if (name.includes('medium')) {
                    return (
                        <PriorityIcon className={`task-priority-icon ${iconClass}`} {...priorityAttrs}>
                            <svg viewBox="0 0 16 16">
                                <circle cx="8" cy="8" r="5" fill="none" stroke="#7a8699" strokeWidth="2"/>
                            </svg>
                        </PriorityIcon>
                    );
                }
                if (name.includes('minor') || name.includes('lowest')) {
                    return (
                        <PriorityIcon className={`task-priority-icon ${iconClass}`} {...priorityAttrs}>
                            <svg viewBox="0 0 16 16">
                                <path d="M8.045319 12.806152l4.5-2.7c.5-.3 1.1-.1 1.3.4s.2 1.1-.3 1.3l-5 3c-.3.2-.7.2-1 0l-5-3c-.5-.3-.6-.9-.3-1.4.3-.5.9-.6 1.4-.3l4.4 2.7z" fill="#0065ff"/>
                                <path d="M12.545319 5.806152c.5-.3 1.1-.1 1.3.3s.2 1.1-.3 1.4l-5 3c-.3.2-.7.2-1 0l-5-3c-.5-.3-.6-.9-.3-1.4.3-.5.9-.6 1.4-.3l4.4 2.7 4.5-2.7z" fill="#2684ff"/>
                                <path d="M12.545319 1.506152c.5-.3 1.1-.2 1.3.3s.2 1.1-.3 1.4l-5 3c-.3.2-.7.2-1 0l-5-3c-.5-.3-.6-.9-.3-1.4.3-.5.9-.6 1.4-.3l4.4 2.7 4.5-2.7z" fill="#4c9aff"/>
                            </svg>
                        </PriorityIcon>
                    );
                }
                if (name.includes('low')) {
                    return (
                        <PriorityIcon className={`task-priority-icon ${iconClass}`} {...priorityAttrs}>
                            <svg viewBox="0 0 16 16">
                                <path d="M12.5 6.1c.5-.3 1.1-.1 1.4.4.3.5.1 1.1-.3 1.3l-5 3c-.3.2-.7.2-1 0l-5-3c-.6-.2-.7-.9-.4-1.3.2-.5.9-.7 1.3-.4L8 8.8l4.5-2.7z" fill="#0065ff"/>
                            </svg>
                        </PriorityIcon>
                    );
                }
                return (
                    <PriorityIcon className={`task-priority-icon ${iconClass}`} {...priorityAttrs}>
                        <svg viewBox="0 0 16 16">
                            <circle cx="8" cy="8" r="5" fill="none" stroke="#7a8699" strokeWidth="2"/>
                        </svg>
                    </PriorityIcon>
                );
            };

            const getMetricClass = (value, type, acceptedValue) => {
                const num = Number(value || 0);
                if (num === 0) {
                    return 'metric-value metric-muted';
                }
                if (type === 'accepted') {
                    return 'metric-value metric-accepted';
                }
                if (type === 'todo' && acceptedValue !== undefined && acceptedValue < num) {
                    return 'metric-value metric-warn';
                }
                return 'metric-value';
            };

            // Stories under configured Ad Hoc epics count as Product even when they
            // live under a Tech project. Reuse the established epic-children pattern
            // ("Epic Link" OR parent) so Product links INCLUDE Ad Hoc stories and Tech
            // links EXCLUDE them. Ad Hoc handling only activates when capacityType is
            // passed and Ad Hoc epics are configured; all other callers are unchanged.
            const adHocEpicChildrenClause = () => {
                const keys = Array.from(adHocEpicSet);
                if (!keys.length) return '';
                const quoted = keys.map(k => `"${k}"`).join(', ');
                return `("Epic Link" in (${quoted}) OR parent in (${quoted}))`;
            };
            const planningTypeClause = !isCombinedWorkModel(workModel) ? null : /^\d+$/.test(String(activeConfiguration?.roleTypes?.planning?.id ?? '')) ? `issuetype = ${activeConfiguration.roleTypes.planning.id}` : `issuetype = "${String(entityNames.child).replace(/["\\]/g, '\\$&')}"`; // `issueType: 'Story'` = the planning leaf: by id in the new model, else its name
            const buildTeamStatusLink = ({ teamId, teamIds, projectName, projectNames, statuses, excludeStatuses, priorityName, issueType, capacityType }) => {
                const ids = teamIds || (teamId ? [teamId] : []);
                if (!jiraUrl || !ids.length) return '';
                const clauses = [];
                const projects = projectNames || (projectName ? [projectName] : []);
                const adHocClause = capacityType ? adHocEpicChildrenClause() : '';
                let projectClause = '';
                if (projects.length === 1) {
                    projectClause = `project = "${projects[0]}"`;
                } else if (projects.length > 1) {
                    const quoted = projects.map(p => `"${p}"`).join(', ');
                    projectClause = `project in (${quoted})`;
                }
                if (capacityType === 'product' && projectClause && adHocClause) {
                    // Product link: include Ad Hoc stories even when under a Tech project.
                    clauses.push(`(${projectClause} OR ${adHocClause})`);
                } else if (capacityType === 'tech' && adHocClause) {
                    // Tech link: exclude Ad Hoc stories that would otherwise match Tech.
                    if (projectClause) clauses.push(projectClause);
                    clauses.push(`NOT ${adHocClause}`);
                } else if (projectClause) {
                    clauses.push(projectClause);
                }
                if (ids.length === 1) {
                    clauses.push(`"Team[Team]" = "${ids[0]}"`);
                } else {
                    const quotedTeams = ids.map(id => `"${id}"`).join(', ');
                    clauses.push(`"Team[Team]" in (${quotedTeams})`);
                }
                if (selectedSprint) {
                    clauses.push(`Sprint = ${selectedSprint}`);
                }
                if (statuses && statuses.length) {
                    if (statuses.length === 1) {
                        clauses.push(`status = "${statuses[0]}"`);
                    } else {
                        const quoted = statuses.map(s => `"${s}"`).join(', ');
                        clauses.push(`status in (${quoted})`);
                    }
                } else if (excludeStatuses && excludeStatuses.length) {
                    const quoted = excludeStatuses.map(s => `"${s}"`).join(', ');
                    clauses.push(`status not in (${quoted})`);
                }
                if (priorityName) {
                    clauses.push(`priority = "${priorityName}"`);
                }
                if (issueType) {
                    clauses.push(issueType === 'Story' && planningTypeClause ? planningTypeClause : `issuetype = "${issueType}"`);
                }
                const jql = encodeURIComponent(clauses.join(' AND '));
                return `${jiraUrl}/issues/?jql=${jql}`;
            };

            const buildStatLink = (value, options) => {
                const count = Number(value || 0);
                if (!count) return '';
                return buildTeamStatusLink(options);
            };

            const buildPriorityStatusLink = ({ priorityName, statuses, excludeStatuses }) => {
                return buildTeamStatusLink({
                    teamIds: priorityTeamIds,
                    statuses,
                    excludeStatuses,
                    priorityName,
                    issueType: 'Story'
                });
            };

            const buildPriorityStatLink = (value, options) => {
                const count = Number(value || 0);
                if (!count) return '';
                return buildPriorityStatusLink(options);
            };

            // Planning capacity table rows are Product or Tech by their single roadmap
            // project; infer capacityType so Product links INCLUDE Ad Hoc stories and
            // Tech links EXCLUDE them. Total rows pass both projects -> no Ad Hoc shift.
            const inferRoadmapCapacityType = ({ projectName, projectNames, capacityType }) => {
                if (capacityType) return capacityType;
                if (projectNames && projectNames.length !== 1) return undefined;
                const single = projectName || (projectNames && projectNames[0]);
                if (single === 'PRODUCT ROADMAPS') return 'product';
                if (single === 'TECHNICAL ROADMAP') return 'tech';
                return undefined;
            };

            const buildPostponedLink = ({ teamId, teamIds, projectName, projectNames, capacityType }) => {
                return buildTeamStatusLink({ teamId, teamIds, projectName, projectNames, statuses: ['Postponed'], issueType: 'Story', capacityType: inferRoadmapCapacityType({ projectName, projectNames, capacityType }) });
            };

            const buildTodoPendingLink = ({ teamId, teamIds, projectName, projectNames, capacityType }) => {
                return buildTeamStatusLink({ teamId, teamIds, projectName, projectNames, statuses: ['To Do', 'Pending'], issueType: 'Story', capacityType: inferRoadmapCapacityType({ projectName, projectNames, capacityType }) });
            };

            const buildAcceptedLink = ({ teamId, teamIds, projectName, projectNames, capacityType }) => {
                return buildTeamStatusLink({ teamId, teamIds, projectName, projectNames, statuses: ['Accepted'], issueType: 'Story', capacityType: inferRoadmapCapacityType({ projectName, projectNames, capacityType }) });
            };

            const buildKeyListLink = (keys, { addSprint } = {}) => {
                if (!jiraUrl) return '';
                const list = (keys || []).filter(Boolean);
                if (!list.length) return '';
                const clauses = [`key in (${list.join(', ')})`];
                if (addSprint && selectedSprint) {
                    clauses.push(`Sprint = ${selectedSprint}`);
                }
                const jql = encodeURIComponent(clauses.join(' AND '));
                return `${jiraUrl}/issues/?jql=${jql}`;
            };

            const isTaskInSelectedSprint = (task) => {
                if (!selectedSprint) return false;
                return issueMatchesSelectedSprint(task, {
                    selectedSprint,
                    selectedSprintName: selectedSprintInfo?.name || ''
                });
            };
            const resolveDependencyStatus = (dep) => {
                if (!dep?.key) return '';
                const issue = issueByKey.get(dep.key);
                const lookup = dependencyLookupCache[dep.key];
                return normalizeStatus(
                    issue?.fields?.status?.name ||
                    issue?.status?.name ||
                    issue?.status ||
                    lookup?.status ||
                    dep.status
                );
            };
            const getBlockedAlertStatusLabel = (task) => {
                const baseLabel = task.fields.status?.name || 'Blocked';
                const entries = (dependencyData[task.key] || [])
                    .filter(dep => dep.category === 'block' && dep.dependentKey === task.key);
                if (!entries.length) return baseLabel;
                const blockersDone = entries.every(dep => resolveDependencyStatus(dep) === 'done');
                return blockersDone ? 'Unblocked' : baseLabel;
            };
            const alerts = useEngAlerts({
                scope, workModel, entityNames,
                dismissedAlertKeys, visibleTasks, getTeamInfo,
                missingPlanningInfoTasks, isTaskInSelectedSprint, priorityOrder,
                activeGroupTeamLabels, resolveTeamName, tasks, alertScopeTooLarge, epicsInScope,
                isFutureSprintSelected, backlogProductEpics, backlogTechEpics, selectedSprintState,
                dismissedStoryRequirementIds, engWorkHierarchy, readyToCloseEpicsInScope, readyToCloseTasks,
                selectionTasks, visibleTasksForList, searchQuery, epicDetails, engCatchUpFilters,
                burnoutTaskFilter, activeGroupMissingInfoComponents: activeGroup?.missingInfoComponents || [],
                activeGroupAllocationTypes: activeGroup?.allocationTypes || []
            });
            const {
                missingAlertKeySet, blockedAlertKeySet, postponedAlertKeySet, needsStoriesAlertKeySet, waitingAlertKeySet, emptyAlertKeySet, doneAlertKeySet, alertCounts
            } = alerts;

            const triggerAlertCelebration = React.useCallback((options = {}) => {
                if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
                    return;
                }
                const palettes = {
                    missing: ['#f97316', '#f59e0b', '#fbbf24', '#fb923c'],
                    blocked: ['#ef4444', '#f43f5e', '#f97316', '#f59e0b'],
                    followup: ['#6366f1', '#60a5fa', '#38bdf8', '#a855f7'],
                    waiting: ['#6366f1', '#60a5fa', '#38bdf8', '#a855f7'],
                    empty: ['#f59e0b', '#fbbf24', '#fde047', '#facc15'],
                    done: ['#22c55e', '#10b981', '#14b8a6', '#0ea5e9']
                };
                const types = options.types && options.types.length ? options.types : ['missing', 'blocked', 'followup', 'waiting', 'empty', 'done'];
                const palette = types.flatMap(type => palettes[type] || []).filter(Boolean);
                const colors = palette.length ? palette : ['#f97316', '#f59e0b', '#22c55e', '#0ea5e9', '#a855f7', '#14b8a6'];
                const count = options.count || (28 + Math.floor(Math.random() * 14));
                const shapes = ['square', 'round', 'triangle'];
                const now = Date.now();
                const pieces = Array.from({ length: count }).map((_, index) => {
                    const size = 6 + Math.random() * 8;
                    const height = size * (0.6 + Math.random() * 0.9);
                    const shape = shapes[Math.floor(Math.random() * shapes.length)];
                    return {
                        id: `${now}-${index}`,
                        left: Math.random() * 100,
                        size,
                        height,
                        delay: Math.random() * 0.35,
                        duration: 2.2 + Math.random() * 1.2,
                        drift: (Math.random() * 2 - 1) * 140,
                        rotate: (Math.random() * 2 - 1) * 540,
                        color: colors[index % colors.length],
                        shape
                    };
                });
                setAlertCelebrationPieces(pieces);
                if (alertCelebrationTimeoutRef.current) {
                    window.clearTimeout(alertCelebrationTimeoutRef.current);
                }
                const maxDuration = pieces.reduce((max, piece) => Math.max(max, piece.duration + piece.delay), 0);
                const timeoutMs = Math.max(2400, Math.ceil((maxDuration + 0.4) * 1000));
                alertCelebrationTimeoutRef.current = window.setTimeout(() => {
                    setAlertCelebrationPieces([]);
                }, timeoutMs);
            }, []);

            useEffect(() => {
                if (alertCelebrationTimeoutRef.current) {
                    window.clearTimeout(alertCelebrationTimeoutRef.current);
                }
                setAlertCelebrationPieces([]);
            }, [selectedSprint, activeGroupId, selectedTeams]);

            useEffect(() => {
                return () => {
                    if (alertCelebrationTimeoutRef.current) {
                        window.clearTimeout(alertCelebrationTimeoutRef.current);
                    }
                    if (alertHighlightTimeoutRef.current) {
                        window.clearTimeout(alertHighlightTimeoutRef.current);
                    }
                    if (alertStabilizeFrameRef.current) {
                        window.cancelAnimationFrame(alertStabilizeFrameRef.current);
                    }
                };
            }, []);

            useEffect(() => {
                const node = headerRef.current;
                if (!node) return;
                const updateVisibility = (rect) => {
                    if (!rect) return;
                    setCompactStickyVisible(rect.bottom <= 0);
                };
                const syncFromNode = () => updateVisibility(node.getBoundingClientRect());
                syncFromNode();
                if (typeof IntersectionObserver !== 'undefined') {
                    const observer = new IntersectionObserver((entries) => {
                        updateVisibility(entries[0]?.boundingClientRect);
                    }, {
                        threshold: [0, 1]
                    });
                    observer.observe(node);
                    window.addEventListener('resize', syncFromNode);
                    return () => {
                        observer.disconnect();
                        window.removeEventListener('resize', syncFromNode);
                    };
                }
                window.addEventListener('scroll', syncFromNode, { passive: true });
                window.addEventListener('resize', syncFromNode);
                return () => {
                    window.removeEventListener('scroll', syncFromNode);
                    window.removeEventListener('resize', syncFromNode);
                };
            }, []);

            useEffect(() => {
                if (!compactStickyVisible) {
                    setCompactHeaderOffset(0);
                    return;
                }
                const node = compactHeaderRef.current;
                if (!node) return;
                const updateOffset = () => {
                    const height = node.getBoundingClientRect().height || 0;
                    setCompactHeaderOffset(height);
                };
                updateOffset();
                let ro;
                if (typeof ResizeObserver !== 'undefined') {
                    ro = new ResizeObserver(updateOffset);
                    ro.observe(node);
                }
                window.addEventListener('resize', updateOffset);
                return () => {
                    window.removeEventListener('resize', updateOffset);
                    if (ro) ro.disconnect();
                };
            }, [compactStickyVisible]);

            useEffect(() => {
                setShowTeamDropdown(false);
                setShowSprintDropdown(false);
                setSprintActiveOptionIndex(0);
                sprintSelectorOriginRef.current = null;
                setShowGroupDropdown(false);
                setShowEpmProjectDropdown(false);
                setShowEpmSubGoalFilterDropdown(false);
                setShowEpmSortDropdown(false);
            }, [compactStickyVisible]);

            useEffect(() => {
                if (!showPlanning) {
                    renderedLayoutRef.current.planningOffset = 0; setPlanningOffset(0);
                    return;
                }
                const node = planningPanelRef.current;
                if (!node) return;
                const updateOffset = () => {
                    const height = node.getBoundingClientRect().height || 0;
                    if (renderedLayoutRef.current.planningOffset !== height) { renderedLayoutRef.current.planningOffset = height; setPlanningOffset(height); }
                };
                updateOffset();
                // ResizeObserver catches content changes and CSS transitions
                let ro;
                if (typeof ResizeObserver !== 'undefined') {
                    ro = new ResizeObserver(updateOffset);
                    ro.observe(node);
                }
                window.addEventListener('resize', updateOffset);
                return () => {
                    window.removeEventListener('resize', updateOffset);
                    if (ro) ro.disconnect();
                };
            }, [showPlanning, selectedCount, selectedSP, teamCapacityEntries.length, capacityEnabled, totalCapacityAdjusted, selectedTeamEntries.length]);

            // Detect when planning panel is sticky (stuck to viewport top)
            useEffect(() => {
                if (!showPlanning) { setIsPlanningStuck(false); return; }
                const node = planningPanelRef.current;
                if (!node) return;
                const check = () => {
                    const rect = node.getBoundingClientRect();
                    const stickyTop = (compactStickyVisible ? compactHeaderOffset : 0) + filterBarHeight;
                    setIsPlanningStuck(rect.top <= stickyTop);
                };
                check();
                window.addEventListener('scroll', check, { passive: true });
                return () => window.removeEventListener('scroll', check);
            }, [compactHeaderOffset, compactStickyVisible, showPlanning, filterBarHeight]);

            const selectedVisiblePlanningJiraKeys = React.useMemo(() => visibleTasksForList
                .filter(task => selectedTasks[task.key])
                .map(task => task.key), [visibleTasksForList, selectedTasks]);
            const openSelectedInJira = () => {
                openJiraIssueSearch({ jiraUrl, keys: selectedVisiblePlanningJiraKeys });
            };

            const activeControlSurface = compactStickyVisible ? 'compact' : 'main';
            const handleFilterBarHeightChange = React.useCallback(setFilterBarHeight, []);
            const containerStyle = {
                '--compact-header-offset': `${compactStickyTop}px`,
                '--planning-offset': `${planningStickyHeight}px`,
                '--planning-sticky-top': `${compactStickyTop + filterBarHeight}px`,
                '--filterbar-sticky-top': `${filterBarStickyTop}px`,
                '--epic-sticky-top': `${epicStickyTop}px`,
                '--scenario-sticky-top': `${epicStickyTop}px`
            };
            const showGroupControl = (visibleControlGroups || []).length > 1; const searchActive = Boolean(String(searchInput || searchQuery || '').trim()); const searchPanelActive = searchActive || searchFocused;
            const clearEngFacetFilters = React.useCallback(() => resetEngFacetFilters({ setEngStatusFilter, setEngPriorityFilter, setEngProjectTrackFilter, setEngAllocationFilter, defaultEngStatusFilter: DEFAULT_ENG_STATUS_FILTER, setShowTech, setShowProduct }), []);
            const clearStoryRequirementHidingFilters = React.useCallback(() => {
                setSearchInput('');
                setSearchQuery('');
                setBurnoutTaskFilter(null);
                resetEngFacetFilters({
                    setEngStatusFilter,
                    setEngPriorityFilter,
                    setEngProjectTrackFilter, setEngAllocationFilter,
                    defaultEngStatusFilter: null,
                    setShowTech,
                    setShowProduct,
                });
            }, []);
            const handleStoryRequirementClick = React.useCallback((entry) => {
                if (!entry?.id) return;
                setStoryRequirementNavigationError('');
                navigateToStoryRequirement({
                    requirementId: entry.id,
                    clearHidingFilters: clearStoryRequirementHidingFilters,
                    prefersReducedMotion,
                    onMissing: () => setStoryRequirementNavigationError(`The ${entityNames.child} requirement could not be revealed. Retry ${entityNames.child} readiness or adjust the selected Department.`),
                });
            }, [clearStoryRequirementHidingFilters, entityNames.child]);
            const dismissStoryRequirement = React.useCallback((entry) => {
                if (!entry?.id) return;
                setDismissedStoryRequirementIds(previous => previous.includes(entry.id) ? previous : [...previous, entry.id]);
            }, []);
            // The pinned alert shares this scope effect so Stories required and the pin cannot drift; Team and filter changes keep it.
            useEffect(() => {
                const scopeKey = pinScopeKey({ groupId: activeGroupId, sprintId: selectedSprint });
                if (storyRequirementScopeRef.current && storyRequirementScopeRef.current !== scopeKey) {
                    setDismissedStoryRequirementIds([]);
                    setStoryRequirementNavigationError('');
                    clearAlertPin();
                }
                storyRequirementScopeRef.current = scopeKey;
                if (!isCatchUpMode) clearAlertPin();
            }, [activeGroupId, selectedSprint, isCatchUpMode]);
            const { scrollBackToAlerts, openAlertPinTarget, closeAlertPin } = createAlertPinActions({
                alertPin, clearAlertPin, getAlertFlags: () => shareViewOptions.alertFlags, setShowAlertsPanel, afterTwoFrames, scrollToAlertTarget, scrollToTop,
                handleStoryRequirementClick, handleAlertStoryClick, dismissStoryRequirement, dismissAlertItem, triggerAlertCelebration,
                visibleAlertCollections: alerts.visibleAlertCollections, alertCohortSettled
            });
            const clearEngFilters = React.useCallback(() => resetEngFilters({ setSearchInput, setSearchQuery, setSelectedTeams, setEngStatusFilter, setEngPriorityFilter, setEngProjectTrackFilter, setEngAllocationFilter, defaultEngStatusFilter: DEFAULT_ENG_STATUS_FILTER, setShowTech, setShowProduct, setGroupByInitiativeChoice, setBurnoutTaskFilter, setShowTeamDropdown, setShowGroupDropdown, setShowSprintDropdown, trackFilterChanged, visibleCountBucket: bucketCount(visibleTasksForList.length) }), [trackFilterChanged, visibleTasksForList.length]);
            const trackStatsAnalyticsAction = (eventName, params = {}) => trackStatsAction(eventName, statsView, params);
            const renderSearchControl = (surface, extraClassName = '') => (
                <SearchControl
                    surface={surface}
                    extraClassName={extraClassName}
                    searchActive={searchActive}
                    searchInput={searchInput}
                    setSearchInput={setSearchInput}
                    setSearchFocused={setSearchFocused}
                    searchInputRef={searchInputRef}
                />
            );

            const renderViewSwitch = () => (
                <ViewSwitch
                    showEpmNavigation={showEpmNavigation}
                    selectedView={selectedView}
                    trackSelectContent={trackSelectContent}
                    currentDashboardView={currentDashboardView}
                    setSelectedView={setSelectedView}
                />
            );

            const { activeEngMode, applyEngMode } = useEngModeState({
                showPlanning, setShowPlanning,
                showStats, setShowStats,
                showBoard, setShowBoard,
                showMyTeam, setShowMyTeam,
                trackSelectContent,
                onEnterCatchUp: () => { if (planningAlertsDirtyRef.current) rearmCatchUpAlerts(); },
            });
            // My Team (#311): the Sprint value, id and name of a link (the apply already asked the Planning guard) or of a remembered value that fell back to the current Sprint. Outside quarter mode the intent is unused, and flipping `explicit` there resets a null-context catalog that nothing re-reads.
            const commitMyTeamSprint = ({ sprintValue, sprintId, sprintName: name }) => {
                if (quarterMode && sprintValue) { quarterIntentRef.current = { quarter: sprintValue, explicit: true }; setQuarterIntentState(quarterIntentRef.current); }
                setSelectedSprint(sprintId);
                setSprintName(name);
            };
            const commitMyTeamScope = ({ teamId, ...sprint }) => { commitMyTeamSprint(sprint); myTeamScope.selectTeam(teamId, 'link'); };
            const shareViewOptions = {
                firstRunChoice: linkedGroupId && !groupPreferences.onboardingRequired ? groupPreferences.activeGroupId : null,
                catalogCurrent: !quarterMode || catalogContextKey(sprintCatalogState.context) === catalogContextKey(workContext),
                sharedConfigReady, groupsLoading, groupsFailed: Boolean(groupsError || boardGroupsReadFailed), onboardingRequired: groupPreferences.onboardingRequired,
                adminSettingsGate, sprintCatalogState, epmHomeReadReady, savedViewIsEpm: savedInitialViewRef.current === 'epm', visibleControlGroups,
                pendingShellAuthResumeRef, pendingPlanningAuthResumeRef, pendingConnectionRecoveryRef, tourRunning: onboarding.run,
                planningReviewBusy: Boolean(planningReview.saving || planningReview.discarding),
                guardPlanningScopeChange: callback => planningReviewGuardRef.current(callback),
                activeGroupId, selectedSprint, planningScopeKey, teamSelectionScopeKey, selectedView, selectedTeams, tasksFetched,
                tasksLoading: productTasksLoading || techTasksLoading, engLoadsTasks: selectedView === 'eng' && !isStatsSourceOnlyStatsView && !boardScopeRequested && !showMyTeam,
                activeGroupRef, planningHydratedScopeRef, restoringGroupRef, teamSelectionHydratedScopeRef, lastLoadedSprintRef, loadEpochRef,
                catchUpAlertLoadRef, catchUpAlertScopeKey, alertCohortRef, engSprintSelectorState, engCatchUpFacetModel,
                restoredInitialEpmViewRef, setSelectedView, setActiveGroupId, commitSprintSelection, persistTeamSelection,
                setShowPlanning, setShowStats, setShowBoard, setShowMyTeam, commitMyTeamScope, siblingSprints, siblingsSettled,
                myTeamSprintValue, myTeamTeamId: myTeamScope.teamId, myTeamSettled: myTeamScope.settled, setSearchInput, setSearchQuery, setShowProduct, setShowTech,
                setGroupByInitiativeChoice, setEngEpicSort, setStatsView, setCohortStartQuarter, setCohortEndQuarter,
                setCohortMode, setCohortClosedStartQuarter, setCohortClosedEndQuarter, setCohortLastN, setCohortProjectFilter, setCohortExcludeAdHoc, setCohortExcludeCapacity, setCohortGroupBy, setCohortStatusToggles, setExcludedCapacityStartSprintId, setExcludedCapacityEndSprintId, setShowAlertsPanel, setBoardStrictScope, setSelectedTeams,
                setEngStatusFilter, setEngPriorityFilter, setEngProjectTrackFilter, setEngAllocationFilter, setEngBoardFilterSelection, setBoardView, combinedWorkModel,
                alertFlags: {
                    missing: [showMissingAlert, setShowMissingAlert], blocked: [showBlockedAlert, setShowBlockedAlert], followup: [showPostponedAlert, setShowPostponedAlert],
                    backlog: [showBacklogAlert, setShowBacklogAlert], missingTeam: [showMissingTeamAlert, setShowMissingTeamAlert], missingLabels: [showMissingLabelsAlert, setShowMissingLabelsAlert],
                    needsStories: [showNeedsStoriesAlert, setShowNeedsStoriesAlert], waiting: [showWaitingAlert, setShowWaitingAlert], empty: [showEmptyEpicAlert, setShowEmptyEpicAlert], done: [showDoneEpicAlert, setShowDoneEpicAlert],
                },
                activeEngMode, buildGroupStateSnapshot, searchQuery, engEpicSort, boardStrictScope,
                excludedCapacityStartSprintId, excludedCapacityEndSprintId, alertCounts, trackShareViewAction, analyticsReady,
            };
            const shareView = useShareViewApply(shareViewOptions);
            const myTeamShell = useMyTeamShell({ performanceGate, active: selectedView === 'eng' && showMyTeam, linkApplying: !shareView.applyTerminal, backendUrl: BACKEND_URL, scope: myTeamScope, groupId: activeGroup?.id || null, teamIds: activeGroupTeamIds, catalogNames: teamNameLookup, configSettled: sharedConfigReady,
                sprintValue: myTeamSprintValue, sprintLabel: sprintName, sprintCatalogState, sprintCatalogReady, selectedSprint, workspaceId: authResumePrincipalRef.current?.workspaceId || '', sessionKey: `${authResumePrincipalRef.current?.workspaceId || ''}|${authResumePrincipalRef.current?.viewConfigId || ''}`,
                pickerOpen: showTeamDropdown, openPicker: () => applyExclusiveDropdownState('team', false), closePicker: () => setShowTeamDropdown(false), trackFilterChanged,
                onRefresh: () => refreshActiveViewFromJira({ operator: true }), openSettings: canEditSharedConfiguration ? () => openGroupManage('project') : null, jiraUrl, workContext, departmentComponents: activeGroup?.missingInfoComponents, boardColumns: activeGroup?.board?.columns,
                siblingSprints, siblingsSettled, sprintsLoading, onFallbackSprint: sprint => commitMyTeamSprint({ sprintValue: sprint.value, sprintId: sprint.id, sprintName: sprint.name }),
                attention: { renderPriorityIcon, gate: myTeamReadiness.gate, held: myTeamHeldReadiness, structure: combinedWorkModel ? 'delivery' : 'legacy', names: entityNames, dismissedIssueKeys: dismissedAlertKeys, dismissedCompositeIds: dismissedStoryRequirementIds,
                    fieldEdits: issueFieldEditsEnabled ? issueFieldEdits : null, principal: authResumePrincipalRef.current?.viewConfigId || '', site: jiraUrl,
                    catchUpIssueKeys: catchUpIssueKeysFor({ selectedTeams, teamId: myTeamScope.teamId, loadedKeys: sprintWorkLoaded ? new Set([...productTasks, ...techTasks].map(task => task.key)) : null }), onDismissIssue: key => dismissAlertItem(key, { suppressCelebration: true }), onDismissComposite: id => dismissStoryRequirement({ id }),
                    onReveal: (issueKey, options) => revealInCatchUp({ issueKey, ...options, facetSetters: { setEngStatusFilter, setEngPriorityFilter, setEngProjectTrackFilter, setEngAllocationFilter, setShowTech, setShowProduct }, openCatchUp: () => applyEngMode('catch-up') }) } });
            const myTeamServerActive = myTeamShell.teams?.payload?.activeSprint || null;
            React.useEffect(() => { setMyTeamServerActiveSprint(myTeamServerActive); }, [myTeamServerActive]);
            const renderEngModeControl = () => (
                <EngModeControl
                    activeMode={activeEngMode}
                    isCompletedSprintSelected={isCompletedSprintSelected}
                    onChange={(nextMode) => {
                        applyEngMode(nextMode);
                        if (nextMode === 'board' && activeEngMode !== 'board' && (combinedWorkModel ? engSprintSelectorState.allocationReadiness : engSprintSelectorState.componentReadiness) === 'ready') {
                            setBoardStrictScope(combinedWorkModel ? 'allocation' : 'component');
                        }
                        if (automaticTourReady && isEngOnboardingModuleSurface(nextMode)) {
                            onboarding.requestModule(nextMode);
                        }
                    }}
                    selectedSprint={selectedSprint}
                />
            );

            const shareScopeKey = JSON.stringify([selectedView, activeEngMode, activeGroupId, selectedSprint]);
            const renderEpicShareControl = (epicKey, issueKind = 'epic') => selectedView === 'eng' && ['catch-up', 'planning'].includes(activeEngMode) && (
                <ShareViewButton surface="epic" entityNames={entityNames} epicKey={epicKey} issueKind={issueKind} scopeKey={shareScopeKey} share={shareView} sourceSurface={analyticsToken(activeEngMode)} activeControlSurface="epic" />
            );
            // A group named only by its display name has no stable id to share; the placeholders are the only name-ids a link may carry.
            const renderAlertShareControl = (anchor, group, labelText) => selectedView === 'eng' && activeEngMode === 'catch-up'
                && (group.id !== group.name || ['unknown', 'Unknown Team'].includes(group.id)) && (
                <ShareViewButton surface="epic" alertTarget={{ anchor, id: String(group.id) }} labelText={labelText} scopeKey={shareScopeKey} share={shareView} sourceSurface={analyticsToken(activeEngMode)} activeControlSurface="epic" />
            );
            const renderBoardEpicShareControl = (epicKey, columnId) => selectedView === 'eng' && activeEngMode === 'board' && (
                <ShareViewButton surface="epic" entityNames={entityNames} epicKey={epicKey} boardColumnId={columnId} scopeKey={shareScopeKey} share={shareView} sourceSurface={analyticsToken(activeEngMode)} activeControlSurface="epic" />
            );
            const renderShareViewControl = (surface) => selectedView === 'eng' && (
                <ShareViewButton surface={surface} scopeKey={shareScopeKey} share={shareView} sourceSurface={analyticsToken(activeEngMode)} activeControlSurface={activeControlSurface} />
            );

            const renderEpmControls = (surface, { showProjectPicker = true, showStateControl = true } = {}) => (
                <EpmControls
                    selectedView={selectedView}
                    epmTab={epmTab}
                    setEpmTab={(nextTab) => {
                        trackEpmAction('tab_change', { epm_tab: analyticsToken(nextTab) });
                        setEpmTab(nextTab);
                    }}
                    surface={surface}
                    showProjectPicker={showProjectPicker}
                    showStateControl={showStateControl}
                    epmProjectsLoading={epmProjectsLoading}
                    epmProjectsLoaded={epmProjectsLoaded}
                    visibleEpmProjects={visibleEpmProjects}
                    selectedEpmProject={selectedEpmProject}
                    epmSelectedProjectId={epmSelectedProjectId}
                    filteredEpmProjects={filteredEpmProjects}
                    showEpmProjectDropdown={showEpmProjectDropdown}
                    activeControlSurface={activeControlSurface}
                    applyExclusiveDropdownState={applyExclusiveDropdownState}
                    epmProjectDropdownRefs={epmProjectDropdownRefs}
                    epmProjectSearch={epmProjectSearch}
                    setEpmProjectSearch={setEpmProjectSearch}
                    epmProjectSort={epmProjectSort}
                    setEpmProjectSort={(nextSort) => {
                        trackSortChanged('projects', nextSort);
                        setEpmProjectSort(nextSort);
                    }}
                    showEpmSortDropdown={showEpmSortDropdown}
                    setShowEpmSortDropdown={setShowEpmSortDropdown}
                    epmSortDropdownRefs={epmSortDropdownRefs}
                    setEpmSelectedProjectId={(projectId) => {
                        trackFilterChanged('project', { feature_name: 'epm', project_scope: projectId ? 'single' : 'all', source_surface: 'epm' });
                        setEpmSelectedProjectId(projectId);
                    }}
                    setShowEpmProjectDropdown={setShowEpmProjectDropdown}
                    savedEpmSubGoalKeys={savedEpmSubGoalKeys}
                    epmSubGoalOptions={epmSubGoals}
                    selectedEpmSubGoalKeys={epmSelectedSubGoalKeys}
                    setEpmSelectedSubGoalKeys={(nextKeys) => {
                        const count = Array.isArray(nextKeys) ? nextKeys.length : 0;
                        trackFilterChanged('subgoal', { feature_name: 'epm', subgoal_scope: count > 1 ? 'multiple' : (count === 1 ? 'single' : 'all'), selection_count_bucket: bucketCount(count), source_surface: 'epm' });
                        setEpmSelectedSubGoalKeys(nextKeys);
                    }}
                    showEpmSubGoalDropdown={showEpmSubGoalFilterDropdown}
                    setShowEpmSubGoalDropdown={setShowEpmSubGoalFilterDropdown}
                    epmSubGoalFilterDropdownRefs={epmSubGoalFilterDropdownRefs}
                    renderEpmProjectCollapseAllButton={renderEpmProjectCollapseAllButton}
                />
            );

            const renderEpmSurfaceControl = () => (
                <EpmSurfaceControl activeSurface={epmSurface} onChange={switchEpmSurface} scenarioAvailability={scenarioSurfaceAvailability} accessHold={epmAccessHold} />
            );

            const renderEpmProjectCollapseAllButton = (_surface) => showEpmProjectCollapseAllButton ? (
                <EpmProjectCollapseAllButton label={epmProjectCollapseAllLabel} onClick={toggleAllVisibleEpmProjectsCollapsed} pressed={allVisibleEpmProjectsCollapsed} />
            ) : null;

            const renderSprintControl = (surface) => (
                <SprintControl
                    surface={surface}
                    selectedView={selectedView}
                    showBoard={showBoard}
                    engSprintSelectorState={engSprintSelectorState}
                    boardStrictScope={boardStrictScope}
                    sprintName={sprintName}
                    selectedSprint={selectedSprint}
                    sprintsLoading={sprintsLoading}
                    engWorkspaceConfigured={engWorkspaceConfigured}
                    getSprintSelectorOptions={getSprintSelectorOptions}
                    sprintActiveOptionIndex={sprintActiveOptionIndex}
                    showSprintDropdown={showSprintDropdown}
                    activeControlSurface={activeControlSurface}
                    closeSprintSelector={closeSprintSelector}
                    setShowSprintDropdown={setShowSprintDropdown}
                    setSprintActiveOptionIndex={setSprintActiveOptionIndex}
                    sprintSelectorOriginRef={sprintSelectorOriginRef}
                    commitSprintSelectorOption={commitSprintSelectorOption}
                    sprintDropdownRefs={sprintDropdownRefs}
                    sprintSearch={sprintSearch}
                    setSprintSearch={setSprintSearch}
                    sprintOptionDomId={sprintOptionDomId}
                    sprintTriggerRefs={sprintTriggerRefs}
                    openSprintSelector={openSprintSelector}
                    availableSprints={availableSprints}
                />
            );

            const renderGroupControl = (surface) => (
                <GroupControl
                    surface={surface}
                    showGroupControl={showGroupControl}
                    groupDropdownRefs={groupDropdownRefs}
                    showGroupDropdown={showGroupDropdown}
                    groupsLoading={groupsLoading}
                    applyExclusiveDropdownState={applyExclusiveDropdownState}
                    groupDropdownQuery={groupDropdownQuery}
                    setGroupDropdownQuery={setGroupDropdownQuery}
                    setShowGroupDropdown={setShowGroupDropdown}
                    activeGroup={activeGroup}
                    activeControlSurface={activeControlSurface}
                    visibleControlGroups={visibleControlGroups}
                    filteredControlGroups={filteredControlGroups}
                    trackFilterChanged={trackFilterChanged}
                    currentDashboardView={currentDashboardView}
                    setActiveGroupId={guardedSetActiveGroupId}
                    groupsConfig={groupsConfig}
                    groupPreferences={groupPreferences}
                />
            );

            const renderTeamControl = (surface) => (
                <TeamControl
                    surface={surface}
                    teamDropdownRefs={teamDropdownRefs}
                    showTeamDropdown={showTeamDropdown}
                    isAllTeamsSelected={isAllTeamsSelected}
                    tasks={tasks}
                    loading={loading && !scenarioSurfaceActive}
                    applyExclusiveDropdownState={applyExclusiveDropdownState}
                    teamDropdownQuery={teamDropdownQuery}
                    setTeamDropdownQuery={setTeamDropdownQuery}
                    setShowTeamDropdown={setShowTeamDropdown}
                    selectedTeamsLabel={selectedTeamsLabel}
                    activeControlSurface={activeControlSurface}
                    longestTeamOptionLabel={longestTeamOptionLabel}
                    filteredTeamOptions={filteredTeamOptions}
                    selectedTeamSet={selectedTeamSet}
                    toggleTeamSelection={toggleTeamSelection}
                    myTeam={selectedView === 'eng' && showMyTeam ? myTeamShell.picker : null}
                    departmentName={selectedView === 'eng' && ((showMyTeam && surface === 'compact') || (linkedGroupId && !showGroupControl)) ? activeGroup?.name : null}
                />
            );

            const shouldRenderIssueDependencies = (selectedView === 'eng' || selectedView === 'epm') && showDependencies;
            const issueDependencyContext = {
                dependencyData,
                dependencyFocus,
                dependencyHover,
                activeDependencyFocus,
                focusRelatedSet,
                issueByKey,
                visibleTaskKeySet,
                dependencyLookupCache,
                dependencyLookupLoading,
                normalizeStatus,
                getTeamInfo,
                onHoverEnter: handleDependencyHoverEnter,
                onHoverLeave: handleDependencyHoverLeave,
            };
            const renderPlanningReviewFieldEditor = ({ row, field, value }) => {
                if (row.synthetic || !row.key) return null;
                const capacityEpicKey = row.rowKind === 'epic' ? row.key : row.epicKey;
                if (field === 'inclusion' && capacityEpicKey) return <button type="button" className={`epic-stat-toggle ${excludedEpicSet.has(normalizeEpicKey(capacityEpicKey)) ? '' : 'active'}`} disabled={!canToggleSharedGroupExcludedCapacity}
                    onClick={() => toggleSharedGroupExcludedCapacityEpic(capacityEpicKey)}>{excludedEpicSet.has(normalizeEpicKey(capacityEpicKey)) ? 'Excluded' : 'Included'}</button>;
                if (field === 'projectTrack' && row.rowKind === 'epic' && projectTrackTransitionEnabled) return <ProjectTrackTransitionMenu epicKey={row.key} currentTrack={row.projectTrack}
                    isOpen={projectTrackTransitionActiveKey === row.key} options={projectTrackTransitions.projectTrackOptions} optionsLoading={projectTrackTransitions.projectTrackOptionsLoading}
                    submitting={projectTrackTransitions.projectTrackSubmitting || projectTrackTransitions.pendingProjectTrackIssueKeys.has(row.key)} error={projectTrackTransitions.projectTrackError} result={projectTrackTransitions.projectTrackResult}
                    portalTarget={document.body} onOpen={projectTrackTransitions.openProjectTrackControl} onClose={closeProjectTrackControl} onSubmit={submitProjectTrackChange} />;
                if (!issueFieldEditsEnabled) return null;
                if (field === 'status') return <StatusTransitionMenu
                    issue={{ key: row.key, status: row.status, summary: row.summary, storyPoints: row.issue?.fields?.customfield_10004 }} fallbackIssueType={row.rowKind === 'epic' ? 'Epic' : 'Story'} issueKind={reviewRowIssueKind(row.rowKind, entityNames)}
                    statusLabel={row.status} statusClassName={getIssueStatusClassName(row.status)} sourceSurface="planning" isOpen={statusTransitionActiveKey === row.key}
                    options={statusTransitions.transitionOptions} optionsLoading={statusTransitions.transitionOptionsLoading} submitting={statusTransitions.pendingIssueKeys.has(row.key)}
                    error={statusTransitions.transitionError} errorCode={statusTransitions.transitionErrorCode} result={statusTransitions.transitionResult}
                    portalTarget={document.body} onOpen={statusTransitions.openSingleIssueStatusControl} onPrefetch={statusTransitions.prefetchSingleIssueStatusOptions} onClose={closeSingleIssueStatusControl} onSubmit={handleSubmitStatusTransition} />;
                if (field === 'priority') return <PriorityTransitionMenu
                    issue={{ key: row.key, priority: row.priority, summary: row.summary }} fallbackIssueType={row.rowKind === 'epic' ? 'Epic' : 'Story'} issueKind={reviewRowIssueKind(row.rowKind, entityNames)}
                    priorityLabel={row.priority} currentPriorityLabel={row.priority} renderPriorityIcon={renderPriorityIcon}
                    isOpen={priorityTransitionActiveKey === row.key} options={priorityTransitions.priorityOptions} optionsLoading={priorityTransitions.priorityOptionsLoading}
                    submitting={priorityTransitions.prioritySubmitting || priorityTransitions.pendingIssueKeys.has(row.key)} error={priorityTransitions.priorityError} result={priorityTransitions.priorityResult}
                    portalTarget={document.body} onOpen={priorityTransitions.openPriorityControl} onClose={closePriorityControl} onSubmit={submitPriorityChange} />;
                if (!['summary', 'team', 'assignee', 'deliveryOwner', 'storyPoints'].includes(field) || (field === 'storyPoints' && row.rowKind !== 'story')) return null;
                const common = {
                    ...issueFieldEdits.planningEditorProps({ issueKey: row.key, field, currentValue: field === 'team' ? row.team : value }),
                    onOpen: () => issueFieldEdits.openEditor({ issueKey: row.key, field, planningPoints: field === 'storyPoints', issueKind: reviewRowIssueKind(row.rowKind, entityNames), sourceSurface: 'planning' }),
                };
                if (field === 'summary') return <IssueSummaryEditor {...common} />;
                if (field === 'team') return <IssueTeamEditor {...common} />;
                if (field === 'storyPoints') return <StoryPointsEditor {...common} currentValue={row.issue?.fields?.customfield_10004 ?? null} />;
                if (field === 'deliveryOwner') return <IssuePersonEditor {...common} field="deliveryOwner" fieldLabel="Delivery Owner" currentValue={row.issue.deliveryOwner} jiraUrl={jiraUrl} />;
                return <IssuePersonEditor {...issueFieldEdits.assigneeProps({ issueKey: row.key, currentValue: (row.issue?.fields || row.issue)?.assignee,
                    issueKind: reviewRowIssueKind(row.rowKind, entityNames), sourceSurface: 'planning', host: 'planning', role: row.rowKind === 'epic' ? 'parent' : 'child' })} fieldLabel="Assignee" jiraUrl={jiraUrl} />;
            };

            const issueCardContext = {
                jiraUrl,
                renderPriorityIcon,
                allowSelection: showPlanning,
                selectedTasks,
                onToggleSelection: toggleTaskSelection,
                onRemove: removeTask,
                shouldRenderIssueDependencies,
                dependencyContext: issueDependencyContext,
                onDependencyFocusClick: handleDependencyFocusClick,
            };

            connectionRecoverySnapshotRef.current = () => {
                const dirtyScenario = scenarioHasUnsavedChanges;
                const planState = planningReviewController.getState();
                const pendingRecovery = pendingPlanningAuthResumeRef.current;
                const planRequired = Boolean(pendingRecovery || planState.dirty || planState.saving || planState.unconfirmed || planState.pendingOperation);
                const planning = pendingRecovery || (planRequired ? planningReviewController.capturePlanRecovery() : null);
                if (planRequired && !planning) throw new Error('planning_preservation_unavailable');
                return buildConnectionRecoverySnapshot({
                    activeGroupId, dirtySettings: showGroupManage && isGroupDraftDirty,
                    principal: connectionRecoveryPrincipalRef.current,
                    planning: planning ? { ...planning, selectedTeams: pendingRecovery?.selectedTeams || normalizeSelectedTeams(selectedTeams) } : null,
                    selectedSprint, selectedView,
                    scenario: dirtyScenario ? {
                        scopeKey: scenarioDraftMeta.scopeKey,
                        groupId: String(scenarioDraftMeta.scopePayload?.groupId || ''),
                        sprintId: String(scenarioDraftMeta.scopePayload?.sprintId || ''),
                        activeDraftId: scenarioDraftMeta.activeDraft?.draftId || null,
                        baseDraftRevision: Number(scenarioDraftMeta.baseDraftRevision || 0),
                        savedOverrides: normalizeScenarioDraftOverrides(scenarioDraftMeta.savedOverrides),
                        localOverrides: normalizeScenarioDraftOverrides(scenarioOverrides),
                        editMode: scenarioEditMode,
                        scrollTop: Math.max(0, scenarioTimelineRef.current?.scrollTop || 0),
                        scrollLeft: Math.max(0, scenarioTimelineRef.current?.scrollLeft || 0),
                    } : null,
                    viewMode: showPlanning ? 'planning' : showStats ? 'statistics' : scenarioSurfaceActive ? 'scenario' : showBoard ? 'board' : showMyTeam ? 'my-team' : 'catch-up',
                });
            };

            const renderEpicBlock = (epicGroup) => (
                <EpicBlock key={epicGroup.key} epicGroup={epicGroup} {...epicBlockProps} />
            );

            const settingsHeaderAction = onboardingAvailable
                && groupPreferences.onboardingRequired === false
                && !firstRunConfigurationActive ? (
                    <div className="settings-onboarding-replay">
                        <button
                            type="button"
                            className="secondary compact"
                            onClick={() => { void onboarding.replay(); }}
                            disabled={onboardingReplayDisabled}
                            aria-describedby={onboardingReplayDisabled ? 'settings-onboarding-replay-disabled' : undefined}
                        >
                            {onboarding.pending ? 'Starting onboarding...' : 'Run onboarding again'}
                        </button>
                        {onboardingReplayDisabled && (
                            <span id="settings-onboarding-replay-disabled" className="group-modal-meta">
                                Save or discard changes before replaying onboarding.
                            </span>
                        )}
                        {!onboarding.run && onboarding.error && <span className="group-modal-meta" role="alert">{onboarding.error}</span>}
                    </div>
                ) : null;

            const retryBoardScopeConfiguration = () => {
                if (boardScopeRetryRef.current) return boardScopeRetryRef.current;
                const retry = Promise.all([loadConfig(), loadGroupsConfig()]).finally(() => {
                    if (boardScopeRetryRef.current === retry) boardScopeRetryRef.current = null;
                });
                boardScopeRetryRef.current = retry;
                return retry;
            };
            // Explicit Refresh supersedes the return scheduler before dispatching its existing owners.
            const refreshActiveViewFromJira = ({ operator = false } = {}) => {
                if (operator) freshness.supersedeManual({ scope: 'all' });
                const recordExplicitRefresh = promise => { if (operator) freshness.ownersRef.current?.recordExplicitRefresh?.(freshness.ownersRef.current?.resolveFreshnessSurface?.(), promise); return promise; };
                // The EPM Scenario surface refreshes Scenario only (a compute, refused while dirty); never EPM reads, Sprint or ENG loaders.
                if (scenarioSurfaceActive) {
                    void recordExplicitRefresh(runScenario());
                    return;
                }
                if (selectedView === 'epm') {
                    void recordExplicitRefresh(refreshEpmView());
                    return;
                }
                if (strictBoardActive) { void recordExplicitRefresh(strictBoard.refresh()); return; }
                if (boardScopeRequested) {
                    if (selectedScopeReadiness !== 'unsupported') void recordExplicitRefresh(retryBoardScopeConfiguration());
                    return;
                }
                // My Team refreshes the Sprint catalog, then its own reads with refresh=true; never the Catch Up loaders.
                if (showMyTeam) {
                    const refresh = myTeamShell.startRefresh();
                    // Force readiness only for an open gate so a pending read cannot leak into Catch Up.
                    const readMyTeam = () => { myTeamScope.requestRead({ bypass: true, refresh }); if (myTeamReadiness.gate.ok) setCatchUpAlertRefreshNonce(value => value + 1); };
                    void loadSprints(true, { queueIfBusy: true }).then(readMyTeam, readMyTeam);
                    return;
                }
                if (!sprintCatalogReady) {
                    void recordExplicitRefresh(loadSprints(true, { queueIfBusy: true }));
                    return;
                }
                resetStatsTransientRefs({ burnoutCacheRef, cohortCacheRef, excludedCapacityCacheRef });
                loadSprints(true, { queueIfBusy: true });
                if (selectedView === 'eng' && showPlanning && planningSourceReady && String(lastLoadedSprintRef.current) === String(selectedSprint)) {
                    rearmCatchUpAlerts();
                    return freshness.ownersRef.current.refreshPlanning(engMutationScopeKey, recordExplicitRefresh);
                }
                if (activeGroupId) groupStateRef.current.delete(activeGroupId);
                if (isStatsSourceOnlyStatsView) {
                    recordExplicitRefresh({ statsSource: true });
                    excludedCapacityForceRefreshRef.current = true;
                    setExcludedCapacityData(null);
                    setExcludedCapacityError('');
                    setExcludedCapacityRefreshNonce(prev => prev + 1);
                    return;
                }
                rearmCatchUpAlerts();
                const refreshId = operator ? ++operatorRefreshIdRef.current : 0;
                recordExplicitRefresh(loadMeasuredGroupTasks({ forceRefresh: true, ...(operator ? { operatorRefresh: { scope: engMutationScopeKey }, shouldApplyResult: () => operatorRefreshIdRef.current === refreshId } : {}) }));
            };
            const manualRefreshDisabled = connectionRecoveryBlocksRefresh || (selectedView === 'eng' ? !engWorkspaceConfigured || (strictBoardActive ? strictBoardData.status === 'loading' || strictBoardData.scope?.type === 'uninitialized'
                : boardScopeRequested ? ['loading', 'catalog_pending', 'unsupported'].includes(selectedScopeReadiness)
                : loading || groupsLoading || groupPreferences.onboardingRequired)
                : scenarioSurfaceActive ? (scenarioState.scenarioLoading || !selectedSprint)
                : (epmProjectsLoading || epmRollupLoading));
            const epicInteractionActiveFor = (epicKey) => statusTransitionActiveKey === epicKey || priorityTransitionActiveKey === epicKey
                || projectTrackTransitionActiveKey === epicKey || issueFieldEdits.activeEditor?.issueKey === epicKey;
            // The merge's flushSync commit runs the dependencies effect before afterApply, so the one-shot skip is armed here, from the
            // signature the merge is about to produce; a mismatch only means the normal department refetch runs.
            // The skip is bound to the department load epoch the held lists came from, so a department load that lands first rejects it.
            const loadEpicRefreshWithDependencySkip = async (args) => {
                const armEpoch = loadEpochRef.current;
                const lanes = await loadEpicRefresh(args);
                const nextKeys = new Set();
                [['product', loadedProductTasks], ['tech', loadedTechTasks]].forEach(([lane, held]) => {
                    const result = lanes?.[lane];
                    const merged = result?.status === 'ok' ? mergeEpicStories({
                        held, fetched: result.items || [], epicKey: args.epicKey, capped: result.meta?.capped === true,
                        detailsMissing: (result.meta?.epicKeysMissing || []).includes(args.epicKey),
                    }).items : held;
                    merged.forEach(task => nextKeys.add(task.key));
                });
                markDependencySignature([...nextKeys].filter(Boolean).sort().join('|'), armEpoch);
                return lanes;
            };
            const refreshScope = JSON.stringify([activeGroupId, selectedSprint, workContextKey, authResumeStagedRevision, sharedConfigRevision, groupsConfig?.configRevision, statusTransitionSourceSurface]);
            const epicRefresh = useEpicRefresh({ refreshScope,
                workModel, entityNames,
                getSelectionState: () => ({ selectedTasks, selectedTeams, planningSelectionMode, engStatusFilter, engPriorityFilter, engProjectTrackFilter, engAllocationFilter, showTech, showProduct, activeGroupTeamIds, isFutureSprintSelected }),
                loadEpicRefresh: loadEpicRefreshWithDependencySkip,
                getState: () => ({ productTasks, techTasks, loadedProductTasks, loadedTechTasks, epicDetails, readyToCloseProductTasks, readyToCloseTechTasks, missingPlanningInfoTasks, missingInfoEpics, backlogProductEpics, backlogTechEpics,
                    productEpicsInScope, techEpicsInScope, readyToCloseProductEpicsInScope, readyToCloseTechEpicsInScope, readinessSnapshot: storyReadiness.snapshot }),
                setters: { setProductTasks, setTechTasks, setLoadedProductTasks, setLoadedTechTasks, setEpicDetails, setReadyToCloseProductTasks, setReadyToCloseTechTasks,
                    setProductEpicsInScope, setTechEpicsInScope, setReadyToCloseProductEpicsInScope, setReadyToCloseTechEpicsInScope, setMissingPlanningInfoTasks, setMissingInfoEpics, setBacklogProductEpics, setBacklogTechEpics },
                getPlanningOriginals: issueEditStateRef.current.planningOriginals, overlayPlanningIssues: issueEditStateRef.current.overlayPlanningIssues, recordManualEpicRefresh: result => freshness.ownersRef.current.recordManualEpicRefresh(result),
                readScopeGuards: () => readFreshnessScopeGuards(freshness.ownersRef.current.inputs), supersedeManual: freshness.supersedeManual, markDependencySignature,
                readGuards: (epicKey) => ({
                    blocked: loading || productTasksLoading || techTasksLoading || manualRefreshDisabled || !tasksFetched
                        || String(lastLoadedSprintRef.current ?? '') !== String(selectedSprint ?? '')
                        || alertCohortRef.current !== null || boardScopeRequested || !isEpicRefreshMode || epicInteractionActiveFor(epicKey),
                    reason: '', epoch: loadEpochRef.current, version: groupLoadVersionRef.current, scopeKey: refreshScope,
                }),
                getProtectedKeys: () => new Set([...statusTransitions.pendingIssueKeys, ...priorityTransitions.pendingIssueKeys, ...projectTrackTransitions.pendingProjectTrackIssueKeys, ...issueFieldEdits.pendingIssueKeys,
                    statusTransitionActiveKey, priorityTransitionActiveKey, projectTrackTransitionActiveKey, !showPlanning && issueFieldEdits.activeEditor?.issueKey].filter(Boolean)),
                getRecentEditKeys: () => new Set([...recentEditKeysRef.current].filter(([, at]) => Date.now() - at < 10000).map(([key]) => key)),
                getViewport: () => ({ top: epicStickyTop + (document.querySelector('.epic-block .epic-header')?.offsetHeight || 0), bottom: window.innerHeight }),
                priorityOrder,
                clearAggregateSources: () => {
                    resetStatsTransientRefs({ burnoutCacheRef, cohortCacheRef, excludedCapacityCacheRef });
                    setBurnoutData(null); setCohortData(null); setExcludedCapacityData(null);
                },
                afterApply: (update) => {
                    const keys = [...loadedProductTasks, ...loadedTechTasks].filter(task => String(task.fields?.epicKey ?? '') === String(update.epicKey)).map(task => task.key);
                    void refreshEpicDependencies(keys);
                    invalidateStorySubtasks([...update.changedKeys, ...update.addedKeys, ...update.silentKeys]);
                },
                getAlertVersion: () => catchUpAlertVersionRef.current, getSubtaskParentStoryKeys: keys => resolveSubtaskParentStoryKeys(keys, storySubtasksByKey),
                alertCohortInFlight: () => alertCohortRef.current !== null, subscribeAlertCohortSettle, loadEpicAlerts, loadEpicReadiness: storyReadiness.loadEpic, mergeReadinessEpic: storyReadiness.mergeEpic, isFutureSprint: isFutureSprintSelected, track: trackEpicRefreshAction, sourceSurface: isCatchUpMode ? 'catch_up' : 'planning', active: isEpicRefreshMode, capacityScopeHoldRef,
            });

            boardFreshnessRef.current.getViewport = epicRefresh.getViewport;
            boardFreshnessRef.current.pendingKeys = () => new Set([...statusTransitions.pendingIssueKeys, ...priorityTransitions.pendingIssueKeys, ...projectTrackTransitions.pendingProjectTrackIssueKeys, ...issueFieldEdits.pendingIssueKeys]);
            freshness.ownersRef.current = createDashboardFreshnessOwners(freshness, { selectedView, showPlanning, showStats, scenarioSurfaceActive, showBoard, showMyTeam, myTeamSprintValue, myTeamTeamId: myTeamScope.teamId, myTeamFreshnessRef: myTeamScope.freshnessRef, strictBoardActive: strictBoardOwnerActive, strictBoard, boardFreshnessRef, planningReview, planningInteractionRef, capacityInteractionRef, capacityScopeHoldRef, planningAutomaticReadRef, refreshCapacity, capacityLoading, sourceScope: boardStrictScope, surfaceBusy: strictBoardData.status === 'loading' || (selectedView === 'eng' && !sprintCatalogReady),
                scenarioHasUnsavedChanges, scenarioEditMode, scenarioDraftMeta, scenarioDragState: scenarioState.scenarioDragState, scenarioDragStateRef: scenarioState.scenarioDragStateRef, scenarioLoading: scenarioState.scenarioLoading,
                showGroupManage, isGroupDraftDirty, groupSaving, epmConfigSaving, groupVisibilitySaving, workspaceConfigConflict, groupsConfigConflict, onboardingActive: onboarding.run || onboarding.pending,
                sharedConfigReady, acceptedBoardConfigRef, engWorkspaceConfigured, connectionRecoveryBlocksRefresh, connectionUnavailableRef, terminalAuth: readPendingAuthenticationRequired(),
                authResumePrincipalRef, connectionRecoveryPrincipalRef, jiraUrl, authResumeStagedRevision, sharedConfigRevision, groupsConfig, activeGroupId, selectedSprint, activeGroupTeamIds,
                loadEpochRef, groupLoadVersionRef, alertCohortRef, loading, productTasksLoading, techTasksLoading, groupsLoading, catalogLoading: catalogAcquiring, isSprintCatalogValidated: () => sprintCatalogControllerRef.current.getState().authority === 'validated', onboardingRequired: groupPreferences.onboardingRequired,
                statusTransitionActiveKey, priorityTransitionActiveKey, projectTrackTransitionActiveKey, pendingStatusIssueKeys: statusTransitions.pendingIssueKeys, pendingPriorityIssueKeys: priorityTransitions.pendingIssueKeys, pendingProjectTrackIssueKeys: projectTrackTransitions.pendingProjectTrackIssueKeys, issueFieldEdits,
                issueEditState: issueEditStateRef.current, isHeld, epicRefresh, workContextKey, collectGroupRefresh, loadAlertEpics, fetchMissingPlanningInfo, loadReadyToCloseProductTasks, loadReadyToCloseTechTasks,
                refreshDueSprintCatalog: job => sprintCatalogControllerRef.current.readDue({ selectedSprintId: selectedSprintRef.current, signal: job.signal, shouldApply: job.shouldApply }),
                statsView, statsQueryScope: [burnoutScopedTeamSignature, cohortMode, cohortMode === 'closed' ? cohortClosedStartQuarter : cohortMode === 'last_n' ? '' : cohortStartQuarter, cohortMode === 'closed' ? cohortClosedEndQuarter : cohortMode === 'last_n' ? '' : cohortEndQuarter, excludedCapacityStartSprintId, excludedCapacityEndSprintId], statsLoading: burnoutLoading || cohortLoading || excludedCapacityLoading,
                automaticRefreshRef: freshness.automaticRefreshRef, startStatsRefresh: source => source === 'stats_excluded_capacity' ? setExcludedCapacityRefreshNonce(value => value + 1) : setIssuePeopleStatsRevision(value => value + 1),
                epmTab, epmSelectedProjectId, savedEpmRootGoalKey, savedEpmSubGoalKeys, runtimeEpmSubGoalKeys, refreshEpmView, epmLoading: epmProjectsLoading || epmRollupLoading,
                beforeEpmCommit: boards => markDependencySignature(buildDependencyKeySignature(flattenEpmRollupBoardsForDependencies(boards)), loadEpochRef.current),
                captureEpmAnchor: () => {
                    const nodes = Array.from(document.querySelectorAll('.epm-project-board'));
                    const index = nodes.findIndex(node => node.getBoundingClientRect().bottom > epicRefresh.getViewport().top);
                    return index < 0 ? null : { id: getEpmProjectIdentity(visibleEpmRollupBoards?.[index]?.project || selectedEpmProject), node: nodes[index], top: nodes[index].getBoundingClientRect().top, scrollY: window.scrollY };
                },
                restoreEpmAnchor: async (job, anchor) => {
                    if (!anchor) return;
                    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                    if (!job.shouldApply() || !anchor.node.isConnected || Math.abs(window.scrollY - anchor.scrollY) > 2) return;
                    const delta = anchor.node.getBoundingClientRect().top - anchor.top;
                    if (Math.abs(delta) > 0.5) window.scrollBy(0, delta);
                },
                storyReadiness, showDependencies, showBlockedAlert, setDependencyData, invalidateStorySubtasks, backendUrl: BACKEND_URL, getViewport: epicRefresh.getViewport });

            boardFreshnessRef.current.contextKey = freshness.ownersRef.current.readEnvironment().contextKey;
            const engBoardDataProps = strictEngBoardViewProps({ active: boardScopeRequested, owner: strictBoard, model: strictBoardModel, legacyLoading: sprintsLoading || loading, legacyError: displayedEngError, legacyRetry: retryEngLoad });
            if (strictBoardActive && strictBoardData.error?.code === 'board_config_invalid') {
                engBoardDataProps.error = 'Board configuration could not be used. Review Board setup and retry.';
            }
            const renderBlockedBoardScope = () => {
                if (!boardScopeRequested || strictBoardActive) return null;
                const readiness = selectedScopeReadiness === 'catalog_pending'
                    ? 'loading'
                    : selectedScopeReadiness;
                if (readiness === 'loading') {
                    return (
                        <LoadingState
                            className="board-scope-status"
                            title="Loading Board configuration…"
                            ariaLabel="Board scope status"
                        />
                    );
                }
                let content;
                if (readiness === 'error') {
                    content = (
                        <EmptyState title="Board configuration could not be loaded.">
                            <button type="button" onClick={() => void retryBoardScopeConfiguration()}>Retry configuration</button>
                        </EmptyState>
                    );
                } else if (readiness === 'unsupported') {
                    content = <EmptyState title="Cross-sprint Board is unavailable in this environment. Choose a Sprint to continue." />;
                } else if (readiness === 'department_required') {
                    content = (
                        <EmptyState title="Choose a Department to use this Board scope.">
                            <button type="button" onClick={() => openBoardDepartmentSettings('teams')}>Choose a Department</button>
                        </EmptyState>
                    );
                } else if (readiness === 'columns_required') {
                    content = (
                        <EmptyState title="Configure Board columns for this Department.">
                            <button type="button" onClick={() => openBoardDepartmentSettings('boards')}>Configure Board columns</button>
                        </EmptyState>
                    );
                } else if (readiness === 'projects_required') {
                    content = (
                        <EmptyState title="Select Jira projects or a Jira source Board before loading this scope.">
                            {userCanEditSettings === true ? (
                                <button type="button" onClick={openBoardAdminScopeSettings}>Select Jira projects</button>
                            ) : (
                                <p>Ask a workspace tool administrator to configure Jira scope.</p>
                            )}
                        </EmptyState>
                    );
                } else if (readiness === 'allocations_required') {
                    content = <EmptyState title="Add Allocation values to this Department to use Allocation scope."><button type="button" onClick={() => openBoardDepartmentSettings('teams')}>Add Allocation values</button></EmptyState>;
                } else if (readiness === 'components_required') {
                    content = (
                        <EmptyState title="Add Components to this Department to use Component scope.">
                            <button type="button" onClick={() => openBoardDepartmentSettings('teams')}>Add Components</button>
                        </EmptyState>
                    );
                } else {
                    content = (
                        <EmptyState title={combinedWorkModel ? 'Add Teams or Allocation values to this Department to use All work.' : 'Add Teams or Components to this Department to use All work.'}>
                            <button type="button" onClick={() => openBoardDepartmentSettings('teams')}>Configure Department membership</button>
                        </EmptyState>
                    );
                }
                return (
                    <section className="board-scope-status" role="status" aria-label="Board scope status" aria-live="polite">
                        {content}
                    </section>
                );
            };

            const planningOverview = selectedView === 'eng' && showPlanning && engWorkspaceConfigured && (
                <PlanningAssigneeCapacity enabled={!shareViewHold && reviewGroupReady} selectedTeamIds={selectedTeamSet} teamIds={planningCardTeamIds} allTeams={isAllTeamsSelected} sprintId={selectedSprint} sprintClosed={isCompletedSprintSelected} sprints={availableSprints} backendUrl={BACKEND_URL} tasks={capacityTasks} originals={planningOriginals} selectedTasks={selectedTasksList} selectedKeys={selectedTasks} getTeamInfo={getTeamInfo} normalizeStatus={normalizeStatus} rawCapacity={capacityEnabled && selectedTeamEntries.length === 1 ? selectedTeamEntries[0].rawCapacity : null} capacitySource={capacityEnabled && selectedTeamEntries.length === 1 ? selectedTeamEntries[0].capacitySource : ''} automaticRefreshRef={freshness.automaticRefreshRef} entityNames={entityNames}>
                    <PlanningOverviewPanel data-onboarding-target="planning-overview" panelRef={planningPanelRef} compact={compactPlanningPanel} isStuck={isPlanningStuck} capacityStatus={capacityDataStale ? 'Capacity stale — retry with' : capacityReadError ? 'Capacity unavailable — retry with' : ''} onRefreshCapacity={capacityEnabled ? retryCapacity : null} capacityLoading={capacityLoading}
                        onToggleDetails={() => { setPlanningPanelExpanded(compactPlanningPanel); trackPlanningReviewAction(compactPlanningPanel ? 'panel_expanded' : 'panel_collapsed'); }}
                        planReady={planningSourceReady && planningReview.planReady && !pendingPlanningAuthResumeRef.current}
                        summary={planningSourceReady && planningReview.planReady && !pendingPlanningAuthResumeRef.current && <PlanningOverviewSummary childSingular={entityNames.child.toLowerCase()} childPlural={entityNames.childPlural.toLowerCase()} planned={Boolean(planningReview.plan?.exists || planningReview.dirty)} count={selectedCount} sp={selectedSP}
                                capacity={capacityEnabled && !capacityDataStale && !capacityReadError && isCapacityTotalAvailable(selectedTeamEntries) ? totalCapacityAdjusted : null}
                                unestimated={planningSelectionSummary.missingEstimateCount} hidden={planningSelectionSummary.hiddenCount} />}
                        notice={<span className="planning-review-state-note" role="status">
                            {epicRefresh.refreshFailed && <button type="button" className="planning-action-button" onClick={() => refreshActiveViewFromJira({ operator: true })}>Refresh failed. Retry</button>}
                            {pendingPlanningAuthResumeRef.current ? 'Restoring plan…' : !planningSourceReady || !planningReview.planReady ? planningReview.error || error ? <>Plan could not be loaded. <button type="button" className="planning-action-button" onClick={() => { if (!planningSourceReady) void retryEngLoad(); else void planningReview.refresh(); }}>Retry</button></> : 'Loading plan…'
                                : planningReview.dirty ? ''
                                : !planningReview.plan?.exists ? 'No saved plan yet. Include stories to preview capacity, then save your plan.'
                                : planningReview.planEntries.every(entry => !entry.included) ? `${planningReview.confirmedOperationId ? 'Plan saved. ' : ''}No stories in this plan.`
                                : planningReview.confirmedOperationId ? 'Plan saved' : ''}
                        </span>}
                        actions={<PlanningActionBar
                            enabled={planningReview.planReady && planningReview.capabilities.canSave && !planningReview.loading && !planningReview.discarding && !planningReview.unconfirmed && tasksFetched && !productTasksLoading && !techTasksLoading && !error}
                            areAllVisiblePlanningTasksSelected={areAllVisiblePlanningTasksSelected}
                            hasVisiblePlanningTasks={matchingPlanningTasks.length > 0}
                            matchingIncludedCount={matchingPlanningTasks.filter(task => selectedTasks[task.key]).length}
                            selectedVisibleCount={selectedVisiblePlanningJiraKeys.length} entityNames={entityNames}
                            jiraUrl={jiraUrl}
                            statusGroups={[
                                ['Accepted + In Progress', ['Accepted', 'In Progress']], ['To Do / Pending', ['To Do', 'Pending']],
                                ['Postponed', ['Postponed']], ['Awaiting validation', ['Awaiting Validation']],
                            ].map(([label, statuses]) => {
                                const allowed = new Set(statuses.map(normalizeStatus));
                                const matching = matchingPlanningTasks.filter(task => allowed.has(normalizeStatus(task.fields?.status?.name)));
                                return { label, statuses, included: matching.filter(task => selectedTasks[task.key]).length, total: matching.length };
                            })}
                            onIncludeStatus={includePlanningTasksByStatus} onRemoveStatus={removePlanningTasksByStatus}
                            onSelectAllVisible={selectAllVisiblePlanningTasks}
                            canUndoPlanningSelection={canUndoPlanningSelection}
                            onUndoPlanningSelection={undoPlanningSelectionChange}
                            onClearSelected={clearSelectedTasks}
                            onOpenSelectedInJira={openSelectedInJira}
                            statusTransitionError={statusTransitions.transitionError}
                            statusTransitionErrorCode={statusTransitions.transitionErrorCode}
                            statusTransitionResult={statusTransitions.transitionResult}
                        />}
                        capacity={<PlanningCapacityBar childPlural={entityNames.childPlural} compact={compactPlanningPanel} capacityEnabled={capacityEnabled} totalCapacityAdjusted={totalCapacityAdjusted} estimatedCapacityAdjusted={estimatedCapacityAdjusted} excludedCapacityAdjusted={excludedCapacityAdjusted}
                            selectedCount={selectedCount} selectedSP={selectedSP} capacitySummary={capacitySummary} />}
                        teams={<PlanningTeamCapacityCards
                            sprints={availableSprints}
                            resolvePreviousCapacitySprint={resolvePreviousCapacitySprint}
                            readPreviousCapacity={(sprint, team, options) => readPlanningCapacity(BACKEND_URL, sprint, team, options)}
                            entries={selectedTeamEntries}
                            teamMembers={teamOptions.filter(team => team.id !== 'all')}
                            capacityEnabled={capacityEnabled}
                            canOpenCapacityJira={authMode === 'atlassian_oauth'}
                            canEditCapacity={authMode === 'atlassian_oauth' && capacityMutationEnabled === true}
                            jiraUrl={jiraUrl}
                            sprintName={selectedSprintInfo?.name || ''}
                            scopeSignature={capacityScopeSignature}
                            capacityReadRevision={capacityReadRevision}
                            capacityLoading={capacityLoading}
                            capacityReadError={capacityReadError}
                            capacityDataStale={capacityDataStale}
                            capacityShareLabel={capacityShareLabel}
                            updateCapacityRequest={(issueKey, payload, options) =>
                                updateCapacity(BACKEND_URL, issueKey, payload, options)}
                            onInteractionChange={value => { if (capacityInteractionRef.current === Boolean(value)) return; capacityInteractionRef.current = Boolean(value); notifyPlanningInteraction(previous => previous + 1); }}
                            onCapacitySaved={handleCapacitySaved} onCapacityPending={handleCapacitySaved} onCapacityRevert={handleCapacitySaved}
                            onAnalyticsAction={trackPlanningCapacityAction}
                            resolveTeamColor={resolveTeamColor}
                            getTeamCapacityMeta={getTeamCapacityMeta}
                        />}
                        projects={<PlanningProjectSplitBar childPlural={entityNames.childPlural} compact={compactPlanningPanel}
                            selectedProjectEntries={selectedProjectEntries}
                            excludedProjectStats={excludedProjectStats}
                            adHocProductSP={selectedAdHocProductSP} adHocStats={selectedAdHocStats}
                        />}
                    />
                </PlanningAssigneeCapacity>
            );
            const epicBlockProps = {
                renderEpicShareControl, entityNames, InitiativeIcon, relatedNames: quarterMode ? relatedItemNames(workBootstrap.summaries, workModel) : null,
                statusTransitions,
                priorityTransitions,
                projectTrackTransitions,
                issueFieldEdits,
                issueFieldEditsEnabled,
                jiraUrl,
                statusTransitionSourceSurface,
                excludedEpicSet,
                normalizeEpicKey,
                stickyEpicFocusKey,
                epicRefMap,
                renderPriorityIcon,
                onboardingPreviewSession,
                handleOnboardingPreviewLifecycleChange,
                showStats,
                toggleSharedGroupExcludedCapacityEpic,
                canToggleSharedGroupExcludedCapacity,
                canEditSharedConfiguration,
                showGroupManage,
                isGroupDraftDirty,
                statusTransitionEnabled,
                handleSubmitStatusTransition,
                isEpicRefreshMode,
                epicRefresh,
                getTeamInfo,
                removeTask,
                shouldRenderIssueDependencies,
                issueDependencyContext,
                storySubtasksByKey,
                toggleStorySubtasks,
                retryStorySubtasks
            };
            return (
                <StatusColourProvider columns={activeGroup?.board?.columns} enabled={selectedView === 'eng' && activeGroup?.board?.inheritColumnColours === true}>
                <div className="container" style={containerStyle}>
                    {(savingLinkedGroup || (linkedGroupId && shareViewHold && !groupPreferences.onboardingRequired && linkedGroupId === groupPreferences.activeGroupId)) && (
                        <div className="department-first-run-backdrop" role="status"><div className="department-first-run-modal department-first-run-header">Opening shared view…</div></div>
                    )}
                    <PlanningReviewScopeDialog review={planningReview} entityNames={entityNames} />
                    <header ref={headerRef}>
                        <div className="subtitle">
                            <span className="subtitle-main">
                                <img src="epm-burst.svg" alt="" className="subtitle-logo" aria-hidden="true" />
                                Jira Delivery Planner
                                <span className="subtitle-detail">
                                    <DashboardFreshnessStatus freshness={freshness} jiraUrl={jiraUrl} />
                                </span>
                            </span>
                            <div className="header-actions">
                                <div className="header-actions-row">
                                    {renderViewSwitch()}
                                    {renderSearchControl('main')}
                                    {renderShareViewControl('main')}
                                    {!(boardScopeRequested && !strictBoardActive) && (
                                        <JiraExportButton
                                            onboardingTarget="jira-export" entityNames={entityNames}
                                            jiraUrl={jiraUrl}
                                            epicKeys={activeJiraExportEpicKeys}
                                            storyKeys={activeJiraExportStoryKeys}
                                            workItemKeys={strictBoardActive ? activeJiraExportWorkItemKeys : undefined}
                                            className="jira-export-header"
                                            sourceSurface={scenarioSurfaceActive ? 'scenario' : selectedView === 'epm' ? 'epm' : (showStats ? 'stats' : showPlanning ? 'planning' : showBoard ? 'board' : showMyTeam ? 'my_team' : 'catch_up')}
                                        />
                                    )}
                                    <IconButton
                                        variant="secondary compact"
                                        className="header-icon-button refresh-icon"
                                        isLoading={scenarioSurfaceActive ? scenarioState.scenarioLoading : selectedView === 'epm' && epmProjectsLoading}
                                        onClick={() => refreshActiveViewFromJira({ operator: true })}
                                        disabled={manualRefreshDisabled}
                                        title={scenarioSurfaceActive ? 'Run the scenario from Jira' : selectedView === 'eng' ? 'Refresh tasks and sprints from Jira' : 'Refresh EPM projects and issues from Jira'}
                                        aria-label={scenarioSurfaceActive ? 'Run the scenario from Jira' : selectedView === 'eng' ? 'Refresh tasks and sprints from Jira' : 'Refresh EPM projects and issues from Jira'}
                                        data-onboarding-target="refresh"
                                        data-onboarding-surface="main"
                                    >
                                        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                                            <path d="M19 7.5a7.5 7.5 0 1 0 2 5.1" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"/>
                                            <path d="M19 3v4h-4" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"/>
                                        </svg>
                                    </IconButton>
                                    {selectedView === 'eng' && (
                                        <button
                                            ref={groupManageButtonRef}
                                            className="header-icon-button group-gear-button"
                                            onClick={(event) => {
                                                event.stopPropagation();
                                                trackSettingsAction('teams', 'open', { source_surface: 'dashboard' });
                                                const configurationTourRequested = automaticTourReady
                                                    && !isDashboardMobileViewport()
                                                    && onboarding.requestModule('configuration');
                                                openGroupManage(configurationTourRequested ? 'teams' : preferredSettingsTab);
                                            }}
                                            disabled={groupsLoading}
                                            title="Manage Departments"
                                            aria-label="Manage Departments"
                                            type="button"
                                            data-onboarding-target="settings-launcher"
                                        >
                                            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                                                <path d="M12 8.2a3.8 3.8 0 1 0 0 7.6 3.8 3.8 0 0 0 0-7.6z" stroke="currentColor" strokeWidth="1.6"/>
                                                <path d="M19.4 12a7.5 7.5 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7.4 7.4 0 0 0-2.1-1.2l-.4-2.6H9.6l-.4 2.6a7.4 7.4 0 0 0-2.1 1.2l-2.4-1-2 3.4 2 1.6a7.5 7.5 0 0 0-.1 1.2c0 .4 0 .8.1 1.2l-2 1.6 2 3.4 2.4-1c.6.5 1.3.9 2.1 1.2l.4 2.6h4.8l.4-2.6c.8-.3 1.5-.7 2.1-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2z" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/>
                                            </svg>
                                        </button>
                                    )}
                                    {selectedView === 'epm' && canEditEpmConfiguration && (
                                        <button
                                            className="header-icon-button group-gear-button"
                                            onClick={openEpmSettingsTab}
                                            title="Open EPM settings"
                                            aria-label="Open EPM settings"
                                            type="button"
                                        >
                                            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                                                <path d="M12 8.2a3.8 3.8 0 1 0 0 7.6 3.8 3.8 0 0 0 0-7.6z" stroke="currentColor" strokeWidth="1.6"/>
                                                <path d="M19.4 12a7.5 7.5 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7.4 7.4 0 0 0-2.1-1.2l-.4-2.6H9.6l-.4 2.6a7.4 7.4 0 0 0-2.1 1.2l-2.4-1-2 3.4 2 1.6a7.5 7.5 0 0 0-.1 1.2c0 .4 0 .8.1 1.2l-2 1.6 2 3.4 2.4-1c.6.5 1.3.9 2.1 1.2l.4 2.6h4.8l.4-2.6c.8-.3 1.5-.7 2.1-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2z" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/>
                                            </svg>
                                        </button>
                                    )}
                                </div>
                            </div>
                        </div>
                    <div className="view-selector">
                        <div className="controls-label">Controls</div>
                        <div className="view-filters">
                                {selectedView === 'eng' && (
                                    <>
                                        {renderSprintControl('main')}
                                        {renderGroupControl('main')}
                                        {renderTeamControl('main')}
                                        {renderEngModeControl()}
                                    </>
                                )}
                                {selectedView === 'epm' && (
                                    scenarioSurfaceActive ? (
                                        <>
                                            {renderSprintControl('main')}
                                            {renderGroupControl('main')}
                                            {renderTeamControl('main')}
                                            {renderEpmSurfaceControl()}
                                        </>
                                    ) : (
                                        <>
                                            {shouldUseEpmSprint(epmTab) && renderSprintControl('main')}
                                            {renderEpmControls('main')}
                                            {renderEpmSurfaceControl()}
                                        </>
                                    )
                                )}
                            </div>
                        </div>
                    </header>

                    {selectedView === 'eng' && sprintCatalogWarning && (
                        <section className="board-scope-status" role="status" aria-label="Sprint catalog status" aria-live="polite">
                            <span>{sprintCatalogWarning}</span>
                            <button type="button" onClick={() => void loadSprints(true)}>Retry</button>
                        </section>
                    )}

                    <div
                        ref={compactHeaderRef}
                        className={`compact-sticky-header ${compactStickyVisible ? 'is-visible' : ''}`}
                        aria-hidden={!compactStickyVisible}
                    >
                        {compactStickyVisible && (
                            <>
                                <div className="compact-sticky-header-controls">
                                    {selectedView === 'eng' ? (
                                        <>
                                            {renderSprintControl('compact')}
                                            {renderTeamControl('compact')}
                                            {renderEngModeControl()}
                                        </>
                                    ) : scenarioSurfaceActive ? (
                                        <>
                                            {renderSprintControl('compact')}
                                            {renderTeamControl('compact')}
                                            {renderEpmSurfaceControl()}
                                        </>
                                    ) : (
                                        <>
                                            {shouldUseEpmSprint(epmTab) && renderSprintControl('compact')}
                                            {renderEpmControls('compact', { showProjectPicker: true, showStateControl: false })}
                                            {renderEpmSurfaceControl()}
                                        </>
                                    )}
                                </div>
                                <div className="compact-sticky-header-search">
                                    {renderSearchControl('compact', 'compact-sticky-header-search-field')}
                                </div>
                                {renderShareViewControl('compact')}
                            </>
                        )}
                    </div>

                    {shouldRenderEngTaskList && !sprintsLoading && <EngFilterControls planningToolbarRef={setPlanningToolbarHost}
                        engFilters={engCatchUpFilters} boardColumns={activeGroup?.board?.columns || []} renderPriorityIcon={renderPriorityIcon} onFacetChange={handleEngFacetChange} onClearFacets={clearEngFacetFilters} onFilterBarHeightChange={handleFilterBarHeightChange}
                        hasInitiativeData={hasInitiativeData} groupByInitiative={groupByInitiative} setGroupByInitiative={setGroupByInitiativeChoice} InitiativeIcon={InitiativeIcon} entityNames={entityNames}
                        engEpicSort={engEpicSort} setEngEpicSort={handleEngEpicSortChange} hierarchyCounts={engWorkHierarchy.counts} visibleTasksForList={visibleTasksForList}
                        planningTable={showPlanning} planningOverview={planningOverview} compactHeaderRef={compactHeaderRef} onActivatePlanningSticky={() => setCompactStickyVisible(true)} />}

                    <ServerUnavailableBanner
                        message={serverConnectionError}
                        status={connectionRecoveryStatus}
                        perimeterExpired={connectionPerimeterExpired}
                        onRetry={() => recoverServerConnection({ manual: true })}
                    />

                    <ConnectionRecoveryNotice
                        notice={connectionRecoveryNotice}
                        onRecover={() => setConnectionRecoveryStagedRevision(revision => revision + 1)}
                        onDiscard={discardConnectionRecovery}
                        onDismiss={() => setConnectionRecoveryNotice(null)}
                        onReloadDiscard={() => recoverServerConnection({ manual: true, discardUnsaved: true })}
                    />
                    {epmAccessHold && (
                        <ConnectionRecoveryNotice
                            notice={{ kind: EPM_ACCESS_HOLD_KIND, message: EPM_ACCESS_HOLD_MESSAGE }}
                            onSaveDraft={epmAccessDecision.offerSave ? scenario.saveScenarioDraft : undefined}
                            onDiscardDraft={scenario.discardScenarioOverrides}
                        />
                    )}
                    {planningRecoveryError && <div className="planning-review-guidance" role="alert">
                        {planningRecoveryError}
                        <button type="button" className="planning-action-button" onClick={() => {
                            setPlanningRecoveryError('');
                            void Promise.resolve(retryEngLoad()).finally(() => {
                                void planningReview.refresh();
                                setPlanningAuthResumeLoadRevision(revision => revision + 1);
                            });
                        }}>Retry recovery</button>
                        <button type="button" className="planning-action-button" disabled={planningRecoveryRestoringRef.current || planningReview.saving || planningReview.discarding} onClick={async () => {
                            const recovered = pendingPlanningAuthResumeRef.current;
                            if (recovered && !planningReview.dirty && !await planningReview.restorePlanRecovery(recovered)) return;
                            if (!await planningReview.discard()) return;
                            pendingPlanningAuthResumeRef.current = null;
                            planningAuthResumeLoadRef.current = null;
                            setPlanningRecoveryError('');
                            clearAuthResumeWhenSettled();
                            setPlanningAuthResumeLoadRevision(revision => revision + 1);
                        }}>Discard changes</button>
                    </div>}

                    {((selectedView === 'eng' && !engWorkspaceConfigured) || quarterNoticeScope) && (
                        <UnconfiguredWorkspaceNotice
                            canEditSettings={canEditSharedConfiguration}
                            adminContacts={adminSettingsGate.contacts}
                            onOpenSettings={() => openGroupManage(quarterNoticeScope ? 'project' : firstMissingAdminSettingsTab(adminSettingsGate.missing))}
                            scope={quarterNoticeScope}
                        />
                    )}

                    <div id="planning-assignee-capacity-host" />
                    {selectedView === 'eng' && !showBoard && !showMyTeam && !isCompletedSprintSelected && engWorkspaceConfigured && (
                        <div className={`capacity-panel ${showPlanning ? 'open' : ''}${showPlanning && !teamsEffortExpanded ? ' capacity-panel-collapsed' : ''}`}>
                            {showPlanning ? (
                                <button type="button" className="capacity-header capacity-header-toggle" aria-expanded={teamsEffortExpanded} onClick={() => setTeamsEffortExpanded(expanded => !expanded)}>
                                    <span className="capacity-title">Planned Teams Effort (Story Points)<span className="capacity-panel-caret" aria-hidden="true">▸</span></span>
                                    <span className="capacity-subtitle">1 SP ≈ 2 days of work</span>
                                </button>
                            ) : (
                                <div className="capacity-header">
                                    <div className="capacity-title">Planned Teams Effort (Story Points)</div>
                                    <div className="capacity-subtitle">1 SP ≈ 2 days of work</div>
                                </div>
                            )}
                            <div className="capacity-grid-wrapper">
                                <div className="capacity-grid" data-allocation={isCombinedWorkModel(workModel) ? 'delivery' : undefined}>
                                    <div className="capacity-row capacity-group-row">
                                        <div className="capacity-cell"></div>
                                        <div className="capacity-group-cell product">Product</div>
                                        <div className="capacity-group-cell tech">Tech</div>
                                        {isCombinedWorkModel(workModel) && <div className="capacity-group-cell">No Allocation</div>}
                                        <div className="capacity-group-cell total">Total</div>
                                    </div>
                                    <div className="capacity-row capacity-header-row">
                                        <div className="capacity-cell">Team</div>
                                        <div className="capacity-cell metric product-col">To Do / Pending</div>
                                        <div className="capacity-cell metric product-col">Postponed</div>
                                        <div className="capacity-cell metric product-col divider-right">Accepted</div>
                                        <div className="capacity-cell metric tech-col">To Do / Pending</div>
                                        <div className="capacity-cell metric tech-col">Postponed</div>
                                        <div className="capacity-cell metric tech-col divider-right">Accepted</div>
                                        {isCombinedWorkModel(workModel) && <CapacityNoAllocationCells header />}
                                        <div className="capacity-cell metric total-col">To Do / Pending</div>
                                        <div className="capacity-cell metric total-col">Postponed</div>
                                        <div className="capacity-cell metric total-col divider-right">Accepted</div>
                                    </div>
                                    {displayedTeamCapacityEntries.map((info) => (
                                        <div key={info.id} className="capacity-row capacity-divider">
                                            <EpicHeaderValueReadout value={info.name}>
                                                {({ discoveryProps }) => (
                                                    <div {...discoveryProps} className="capacity-cell capacity-team epic-full-value-trigger">{info.name}</div>
                                                )}
                                            </EpicHeaderValueReadout>
                                            <div className="capacity-cell metric product-col">
                                                <div className="postponed-cell">
                                                    <span className={getMetricClass(info.product.todoPending, 'todo', info.product.accepted)}>
                                                        {formatCapacityValue(info.product.todoPending)}
                                                    </span>
                                                    {buildTodoPendingLink({ teamId: info.id, projectName: 'PRODUCT ROADMAPS' }) && (
                                                        <a
                                                            className="todo-link"
                                                            href={buildTodoPendingLink({ teamId: info.id, projectName: 'PRODUCT ROADMAPS' })}
                                                            target="_blank"
                                                            rel="noopener noreferrer"
                                                            title="View To Do / Pending tasks for this team in Jira"
                                                            aria-label="Open To Do / Pending tasks in Jira"
                                                        >
                                                            ↗
                                                        </a>
                                                    )}
                                                </div>
                                            </div>
                                            <div className="capacity-cell metric product-col">
                                                <div className="postponed-cell">
                                                    <span className="metric-value">
                                                        {formatCapacityValue(info.product.postponed)}
                                                    </span>
                                                    {buildPostponedLink({ teamId: info.id, projectName: 'PRODUCT ROADMAPS' }) && (
                                                        <a
                                                            className="postponed-link"
                                                            href={buildPostponedLink({ teamId: info.id, projectName: 'PRODUCT ROADMAPS' })}
                                                            target="_blank"
                                                            rel="noopener noreferrer"
                                                            title="View postponed tasks for this team in Jira"
                                                            aria-label="Open postponed tasks in Jira"
                                                        >
                                                            ↗
                                                        </a>
                                                    )}
                                                </div>
                                            </div>
                                            <div className="capacity-cell metric product-col divider-right">
                                                <div className="postponed-cell">
                                                    <span className={getMetricClass(info.product.accepted, 'accepted')}>
                                                        {formatCapacityValue(info.product.accepted)}
                                                    </span>
                                                    {buildAcceptedLink({ teamId: info.id, projectName: 'PRODUCT ROADMAPS' }) && (
                                                        <a
                                                            className="accepted-link"
                                                            href={buildAcceptedLink({ teamId: info.id, projectName: 'PRODUCT ROADMAPS' })}
                                                            target="_blank"
                                                            rel="noopener noreferrer"
                                                            title="View accepted tasks for this team in Jira"
                                                            aria-label="Open accepted tasks in Jira"
                                                        >
                                                            ↗
                                                        </a>
                                                    )}
                                                </div>
                                            </div>

                                            <div className="capacity-cell metric tech-col">
                                                <div className="postponed-cell">
                                                    <span className={getMetricClass(info.tech.todoPending, 'todo', info.tech.accepted)}>
                                                        {formatCapacityValue(info.tech.todoPending)}
                                                    </span>
                                                    {buildTodoPendingLink({ teamId: info.id, projectName: 'TECHNICAL ROADMAP' }) && (
                                                        <a
                                                            className="todo-link"
                                                            href={buildTodoPendingLink({ teamId: info.id, projectName: 'TECHNICAL ROADMAP' })}
                                                            target="_blank"
                                                            rel="noopener noreferrer"
                                                            title="View To Do / Pending tasks for this team in Jira"
                                                            aria-label="Open To Do / Pending tasks in Jira"
                                                        >
                                                            ↗
                                                        </a>
                                                    )}
                                                </div>
                                            </div>
                                            <div className="capacity-cell metric tech-col">
                                                <div className="postponed-cell">
                                                    <span className="metric-value">
                                                        {formatCapacityValue(info.tech.postponed)}
                                                    </span>
                                                    {buildPostponedLink({ teamId: info.id, projectName: 'TECHNICAL ROADMAP' }) && (
                                                        <a
                                                            className="postponed-link"
                                                            href={buildPostponedLink({ teamId: info.id, projectName: 'TECHNICAL ROADMAP' })}
                                                            target="_blank"
                                                            rel="noopener noreferrer"
                                                            title="View postponed tasks for this team in Jira"
                                                            aria-label="Open postponed tasks in Jira"
                                                        >
                                                            ↗
                                                        </a>
                                                    )}
                                                </div>
                                            </div>
                                            <div className="capacity-cell metric tech-col divider-right">
                                                <div className="postponed-cell">
                                                    <span className={getMetricClass(info.tech.accepted, 'accepted')}>
                                                        {formatCapacityValue(info.tech.accepted)}
                                                    </span>
                                                    {buildAcceptedLink({ teamId: info.id, projectName: 'TECHNICAL ROADMAP' }) && (
                                                        <a
                                                            className="accepted-link"
                                                            href={buildAcceptedLink({ teamId: info.id, projectName: 'TECHNICAL ROADMAP' })}
                                                            target="_blank"
                                                            rel="noopener noreferrer"
                                                            title="View accepted tasks for this team in Jira"
                                                            aria-label="Open accepted tasks in Jira"
                                                        >
                                                            ↗
                                                        </a>
                                                    )}
                                                </div>
                                            </div>

                                            {isCombinedWorkModel(workModel) && <CapacityNoAllocationCells breakdown={info.none} formatValue={formatCapacityValue} getMetricClass={getMetricClass} />}
                                            <div className="capacity-cell metric total-col">
                                                <div className="postponed-cell">
                                                    <span className={getMetricClass(info.total.todoPending, 'todo', info.total.accepted)}>
                                                        {formatCapacityValue(info.total.todoPending)}
                                                    </span>
                                                    {buildTodoPendingLink({ teamId: info.id, projectNames: ['PRODUCT ROADMAPS', 'TECHNICAL ROADMAP'] }) && (
                                                        <a
                                                            className="todo-link"
                                                            href={buildTodoPendingLink({ teamId: info.id, projectNames: ['PRODUCT ROADMAPS', 'TECHNICAL ROADMAP'] })}
                                                            target="_blank"
                                                            rel="noopener noreferrer"
                                                            title="View To Do / Pending tasks for this team in Jira"
                                                            aria-label="Open To Do / Pending tasks in Jira"
                                                        >
                                                            ↗
                                                        </a>
                                                    )}
                                                </div>
                                            </div>
                                            <div className="capacity-cell metric total-col">
                                                <div className="postponed-cell">
                                                    <span className="metric-value">
                                                        {formatCapacityValue(info.total.postponed)}
                                                    </span>
                                                    {buildPostponedLink({ teamId: info.id, projectNames: ['PRODUCT ROADMAPS', 'TECHNICAL ROADMAP'] }) && (
                                                        <a
                                                            className="postponed-link"
                                                            href={buildPostponedLink({ teamId: info.id, projectNames: ['PRODUCT ROADMAPS', 'TECHNICAL ROADMAP'] })}
                                                            target="_blank"
                                                            rel="noopener noreferrer"
                                                            title="View postponed tasks for this team in Jira"
                                                            aria-label="Open postponed tasks in Jira"
                                                        >
                                                            ↗
                                                        </a>
                                                    )}
                                                </div>
                                            </div>
                                            <div className="capacity-cell metric total-col divider-right">
                                                <div className="postponed-cell">
                                                    <span className={getMetricClass(info.total.accepted, 'accepted')}>
                                                        {formatCapacityValue(info.total.accepted)}
                                                    </span>
                                                    {buildAcceptedLink({ teamId: info.id, projectNames: ['PRODUCT ROADMAPS', 'TECHNICAL ROADMAP'] }) && (
                                                        <a
                                                            className="accepted-link"
                                                            href={buildAcceptedLink({ teamId: info.id, projectNames: ['PRODUCT ROADMAPS', 'TECHNICAL ROADMAP'] })}
                                                            target="_blank"
                                                            rel="noopener noreferrer"
                                                            title="View accepted tasks for this team in Jira"
                                                            aria-label="Open accepted tasks in Jira"
                                                        >
                                                            ↗
                                                        </a>
                                                    )}
                                                </div>
                                            </div>
                                        </div>
                                    ))}
                                    {showTotalsRow && displayedTeamCapacityEntries.length > 0 && (
                                        <div className="capacity-row capacity-divider">
                                            <div className="capacity-cell capacity-team capacity-total">Total</div>
                                        <div className="capacity-cell metric product-col capacity-total">
                                            <div className="postponed-cell">
                                                <span className={getMetricClass(capacityTotals.product.todoPending, 'todo', capacityTotals.product.accepted)}>
                                                    {formatCapacityValue(capacityTotals.product.todoPending)}
                                                </span>
                                                {buildTodoPendingLink({ teamIds: capacityTeamIds, projectName: 'PRODUCT ROADMAPS' }) && (
                                                    <a
                                                        className="todo-link"
                                                        href={buildTodoPendingLink({ teamIds: capacityTeamIds, projectName: 'PRODUCT ROADMAPS' })}
                                                        target="_blank"
                                                        rel="noopener noreferrer"
                                                        title="View To Do / Pending tasks for selected teams in Jira"
                                                        aria-label="Open To Do / Pending tasks in Jira"
                                                    >
                                                        ↗
                                                    </a>
                                                )}
                                            </div>
                                        </div>
                                        <div className="capacity-cell metric product-col capacity-total">
                                            <div className="postponed-cell">
                                                <span className="metric-value">
                                                    {formatCapacityValue(capacityTotals.product.postponed)}
                                                </span>
                                                {buildPostponedLink({ teamIds: capacityTeamIds, projectName: 'PRODUCT ROADMAPS' }) && (
                                                    <a
                                                        className="postponed-link"
                                                        href={buildPostponedLink({ teamIds: capacityTeamIds, projectName: 'PRODUCT ROADMAPS' })}
                                                        target="_blank"
                                                        rel="noopener noreferrer"
                                                        title="View postponed tasks for selected teams in Jira"
                                                        aria-label="Open postponed tasks in Jira"
                                                    >
                                                        ↗
                                                    </a>
                                                )}
                                            </div>
                                        </div>
                                        <div className="capacity-cell metric product-col divider-right capacity-total">
                                            <div className="postponed-cell">
                                                <span className={getMetricClass(capacityTotals.product.accepted, 'accepted')}>
                                                    {formatCapacityValue(capacityTotals.product.accepted)}
                                                </span>
                                                {buildAcceptedLink({ teamIds: capacityTeamIds, projectName: 'PRODUCT ROADMAPS' }) && (
                                                    <a
                                                        className="accepted-link"
                                                        href={buildAcceptedLink({ teamIds: capacityTeamIds, projectName: 'PRODUCT ROADMAPS' })}
                                                        target="_blank"
                                                        rel="noopener noreferrer"
                                                        title="View accepted tasks for selected teams in Jira"
                                                        aria-label="Open accepted tasks in Jira"
                                                    >
                                                        ↗
                                                    </a>
                                                )}
                                            </div>
                                            </div>

                                        <div className="capacity-cell metric tech-col capacity-total">
                                            <div className="postponed-cell">
                                                <span className={getMetricClass(capacityTotals.tech.todoPending, 'todo', capacityTotals.tech.accepted)}>
                                                    {formatCapacityValue(capacityTotals.tech.todoPending)}
                                                </span>
                                                {buildTodoPendingLink({ teamIds: capacityTeamIds, projectName: 'TECHNICAL ROADMAP' }) && (
                                                    <a
                                                        className="todo-link"
                                                        href={buildTodoPendingLink({ teamIds: capacityTeamIds, projectName: 'TECHNICAL ROADMAP' })}
                                                        target="_blank"
                                                        rel="noopener noreferrer"
                                                        title="View To Do / Pending tasks for selected teams in Jira"
                                                        aria-label="Open To Do / Pending tasks in Jira"
                                                    >
                                                        ↗
                                                    </a>
                                                )}
                                            </div>
                                        </div>
                                        <div className="capacity-cell metric tech-col capacity-total">
                                            <div className="postponed-cell">
                                                <span className="metric-value">
                                                    {formatCapacityValue(capacityTotals.tech.postponed)}
                                                </span>
                                                {buildPostponedLink({ teamIds: capacityTeamIds, projectName: 'TECHNICAL ROADMAP' }) && (
                                                    <a
                                                        className="postponed-link"
                                                        href={buildPostponedLink({ teamIds: capacityTeamIds, projectName: 'TECHNICAL ROADMAP' })}
                                                        target="_blank"
                                                        rel="noopener noreferrer"
                                                        title="View postponed tasks for selected teams in Jira"
                                                        aria-label="Open postponed tasks in Jira"
                                                    >
                                                        ↗
                                                    </a>
                                                )}
                                            </div>
                                        </div>
                                        <div className="capacity-cell metric tech-col divider-right capacity-total">
                                            <div className="postponed-cell">
                                                <span className={getMetricClass(capacityTotals.tech.accepted, 'accepted')}>
                                                    {formatCapacityValue(capacityTotals.tech.accepted)}
                                                </span>
                                                {buildAcceptedLink({ teamIds: capacityTeamIds, projectName: 'TECHNICAL ROADMAP' }) && (
                                                    <a
                                                        className="accepted-link"
                                                        href={buildAcceptedLink({ teamIds: capacityTeamIds, projectName: 'TECHNICAL ROADMAP' })}
                                                        target="_blank"
                                                        rel="noopener noreferrer"
                                                        title="View accepted tasks for selected teams in Jira"
                                                        aria-label="Open accepted tasks in Jira"
                                                    >
                                                        ↗
                                                    </a>
                                                )}
                                            </div>
                                            </div>

                                        {isCombinedWorkModel(workModel) && <CapacityNoAllocationCells total breakdown={capacityTotals.none} formatValue={formatCapacityValue} getMetricClass={getMetricClass} />}
                                        <div className="capacity-cell metric total-col capacity-total">
                                            <div className="postponed-cell">
                                                <span className={getMetricClass(capacityTotals.total.todoPending, 'todo', capacityTotals.total.accepted)}>
                                                    {formatCapacityValue(capacityTotals.total.todoPending)}
                                                </span>
                                                {buildTodoPendingLink({ teamIds: capacityTeamIds, projectNames: ['PRODUCT ROADMAPS', 'TECHNICAL ROADMAP'] }) && (
                                                    <a
                                                        className="todo-link"
                                                        href={buildTodoPendingLink({ teamIds: capacityTeamIds, projectNames: ['PRODUCT ROADMAPS', 'TECHNICAL ROADMAP'] })}
                                                        target="_blank"
                                                        rel="noopener noreferrer"
                                                        title="View To Do / Pending tasks for selected teams in Jira"
                                                        aria-label="Open To Do / Pending tasks in Jira"
                                                    >
                                                        ↗
                                                    </a>
                                                )}
                                            </div>
                                        </div>
                                        <div className="capacity-cell metric total-col capacity-total">
                                            <div className="postponed-cell">
                                                <span className="metric-value">
                                                    {formatCapacityValue(capacityTotals.total.postponed)}
                                                </span>
                                                {buildPostponedLink({ teamIds: capacityTeamIds, projectNames: ['PRODUCT ROADMAPS', 'TECHNICAL ROADMAP'] }) && (
                                                    <a
                                                        className="postponed-link"
                                                        href={buildPostponedLink({ teamIds: capacityTeamIds, projectNames: ['PRODUCT ROADMAPS', 'TECHNICAL ROADMAP'] })}
                                                        target="_blank"
                                                        rel="noopener noreferrer"
                                                        title="View postponed tasks for selected teams in Jira"
                                                        aria-label="Open postponed tasks in Jira"
                                                    >
                                                        ↗
                                                    </a>
                                                )}
                                            </div>
                                        </div>
                                            <div className="capacity-cell metric total-col divider-right capacity-total">
                                                <div className="postponed-cell">
                                                    <span className={getMetricClass(capacityTotals.total.accepted, 'accepted')}>
                                                        {formatCapacityValue(capacityTotals.total.accepted)}
                                                    </span>
                                                    {buildAcceptedLink({ teamIds: capacityTeamIds, projectNames: ['PRODUCT ROADMAPS', 'TECHNICAL ROADMAP'] }) && (
                                                        <a
                                                            className="accepted-link"
                                                            href={buildAcceptedLink({ teamIds: capacityTeamIds, projectNames: ['PRODUCT ROADMAPS', 'TECHNICAL ROADMAP'] })}
                                                            target="_blank"
                                                            rel="noopener noreferrer"
                                                            title="View accepted tasks for selected teams in Jira"
                                                            aria-label="Open accepted tasks in Jira"
                                                        >
                                                            ↗
                                                        </a>
                                                    )}
                                                </div>
                                            </div>
                                        </div>
                                    )}
                                    {displayedTeamCapacityEntries.length === 0 && (
                                        <div className="capacity-empty">No capacity data for current filters.</div>
                                    )}
                                </div>
                                {displayedTeamCapacityEntries.length > 5 && (
                                    <div className="capacity-scroll-hint">Scroll for more teams</div>
                                )}
                            </div>
                        </div>
                    )}

                    {selectedView === 'eng' && showStats && engWorkspaceConfigured && (
                    <LazyViewBoundary load={loadStatsView} fallback={statsLoadingFallback}>
                    {StatsPanel => <StatsPanel
                        workScope={describeStatsScope(workContext, workBootstrap.summaries)}
                        workSetupNotice={{ scope: workSetupScope, canEditSettings: canEditSharedConfiguration, adminContacts: adminSettingsGate.contacts, onOpenSettings: () => openGroupManage('project') }}
                        stats={{ ...stats, ...statsA, ...statsB, ...statsC }}
                        links={{ buildStatLink, buildPriorityStatLink }}
                        analytics={{ trackStatsAction, trackStatsAnalyticsAction }}
                        onSelectBurnoutTask={setBurnoutTaskFilter}
                        showStats={showStats}
                        jiraUrl={jiraUrl}
                        activeGroupMissingComponents={activeGroupMissingComponents}
                        priorityAxis={priorityAxis}
                        resolveStatsTeamColor={resolveStatsTeamColor} entityNames={entityNames}
                    />}
                    </LazyViewBoundary>
                    )}

                    {selectedView === 'eng' && showMyTeam && engWorkspaceConfigured && <MyTeamMode shell={myTeamShell} />}
                    {selectedView === 'eng' && showBoard && engWorkspaceConfigured && (
                        boardScopeRequested && !strictBoardActive && !((readPendingAuthenticationRequired() || sprintCatalogState.selectionPreserved) && strictBoardOwnerActive) ? renderBlockedBoardScope() : (
                            <EngBoardView
                                workModel={workModel} workContext={workContext} entityNames={entityNames}
                                sprints={availableSprints}
                                board={activeGroup?.board || null}
                                epicGroups={boardEpicGroupsFiltered}
                                {...engBoardDataProps}
                                freshnessBridge={boardFreshnessRef} onInteractionChange={onBoardInteractionChange}
                                view={boardView}
                                onViewChange={setBoardView}
                                renderPriorityIcon={renderPriorityIcon}
                                engFilters={boardFilters}
                                onFacetChange={setEngBoardFilterSelection}
                                renderEpicShareControl={renderBoardEpicShareControl}
                                onFilterBarHeightChange={handleFilterBarHeightChange}
                                jiraUrl={jiraUrl}
                                backendUrl={BACKEND_URL}
                                transitionsEnabled={statusTransitionEnabled
                                    && (!boardScopeRequested || strictBoardModel.childrenAuthoritative)}
                                statusTransitions={statusTransitions}
                                priorityTransitions={priorityTransitions}
                                projectTrackTransitions={projectTrackTransitions}
                                onSubmitStatusTransition={handleSubmitStatusTransition}
                                issueFieldEdits={issueFieldEditsEnabled ? issueFieldEdits : null}
                                onConfigure={() => {
                                    trackSettingsAction('boards', 'open', { source_surface: 'board' });
                                    setShowGroupManage(true);
                                    selectDepartmentSettingsTab('boards');
                                }}
                            />
                        )
                    )}
                    {!isLeadTimesFocusMode && (
                        <>
                            {shouldRenderEngTaskList && showBackToTop && (
                                <button className="back-to-top" onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}>
                                    Back to top
                                </button>
                            )}
                            {isEpicRefreshMode && <div className="epic-refresh-status" role="status" data-epic-refresh-status>{epicRefresh.announcement}</div>}

                            {shouldRenderEngTaskList && (
                                <EngView
                                    isCatchUpMode={isCatchUpMode}
                                    selectedView={selectedView} sprintCatalogLoading={sprintsLoading} InitiativeIcon={InitiativeIcon}
                                    planningTable={showPlanning ? <PlanningReviewTable key={shareViewPlanningTableKey} toolbarHost={planningToolbarHost} epicRefresh={epicRefresh} workContext={workContext} departmentComponents={activeGroup?.missingInfoComponents} refreshRevision={epicRefresh.refreshRevision} refreshScope={JSON.stringify([refreshScope, authResumePrincipalRef.current, connectionRecoveryPrincipalRef.current, jiraUrl, epicRefresh.accessRevision])} workModel={workModel} entityNames={entityNames} onInteractionChange={value => { if (planningInteractionRef.current === Boolean(value)) return; planningInteractionRef.current = Boolean(value); notifyPlanningInteraction(previous => previous + 1); }}
                                        epicGroups={epicGroups} visibleTasks={visibleTasksForList}
                                        selectedStoryKeys={new Set(Object.keys(selectedTasks).filter(key => selectedTasks[key]))}
                                        onToggleStory={task => toggleTaskSelection(task.key)} onSelectStories={selectPlanningReviewStories}
                                        jiraUrl={jiraUrl} sprintId={selectedSprint} review={planningReview} getTeamInfo={getTeamInfo} excludedEpicSet={excludedEpicSet}
                                        rowDetailsContext={{ dependencyData, dependencyIncomplete }}
                                        admittedTeamCount={planningReviewAdmittedCounts.teams} admittedProjectCount={planningReviewAdmittedCounts.projects}
                                        renderPriorityIcon={renderPriorityIcon} renderEpicShareControl={renderEpicShareControl} renderFieldEditor={renderPlanningReviewFieldEditor} onReviewAction={trackPlanningReviewAction}
                                        pendingOriginals={planningOriginals} onHoldRow={key => holdEditor('table', key)}
                                        confirmedEdit={confirmedEdit} onConfirmedEditHandled={ackConfirmed} isRowHeld={isHeld}
                                        groupName={activeGroup?.name} resolveSprintName={id => availableSprints.find(sprint => String(sprint.id) === String(id))?.name} inheritedHintDismissals={inheritedHintDismissals} onDismissInheritedHint={dismissInheritedHint}
                                    /> : null}
                                    productTasksLoading={productTasksLoading}
                                    techTasksLoading={techTasksLoading}
                                    loading={loading}
                                    error={displayedEngError}
                                    onRetry={retryEngLoad}
                                    alertCelebrationPieces={alertCelebrationPieces}
                                    alertPin={isCatchUpMode ? alertPin : null}
                                    alertPinStyle={{ '--alert-pin-top': `${compactStickyTop + filterBarHeight}px`, '--alert-pin-height': `${PIN_HEIGHT}px` }}
                                    onPinBack={scrollBackToAlerts}
                                    onPinClose={closeAlertPin}
                                    onPinOpen={openAlertPinTarget}
                                    alertsPanel={isCatchUpMode ? (
                                        <EngAlertsPanel
                                            workModel={workModel} entityNames={entityNames}
                                            selectedView={selectedView}
                                            alertItemCount={alerts.alertItemCount}
                                            alertCounts={alertCounts}
                                            alertScopeTooLarge={alertScopeTooLarge}
                                            showAlertsPanel={showAlertsPanel}
                                            setShowAlertsPanel={setShowAlertsPanel}
                                            renderAlertShareControl={renderAlertShareControl}
                                            collapsed={!showMissingAlert && !showBlockedAlert && !showPostponedAlert && !showBacklogAlert && !showMissingTeamAlert && !showMissingLabelsAlert && !showNeedsStoriesAlert && !showWaitingAlert && !showEmptyEpicAlert && !showDoneEpicAlert}
                                            alertProps={createAlertPanelProps({
                                                alerts, alertFlags: shareViewOptions.alertFlags, buildKeyListLink, dismissAlertItem, getBlockedAlertStatusLabel, getFuturePlanningNeedsStoriesReasonText,
                                                handleAlertStoryClick, handleStoryRequirementClick, dismissStoryRequirement, isFutureSprintSelected, selectedSprintState, jiraUrl,
                                                pinAlert: alertPinState.pinAlert, issueFieldEdits: issueFieldEditsEnabled ? issueFieldEdits : null
                                            })}
                                        />
                                    ) : null}
                                    visibleTasksForList={visibleTasksForList}
                                    hierarchyCounts={engWorkHierarchy.counts}
                                    readinessStatus={storyReadiness.status}
                                    readinessError={storyReadinessMessage}
                                    onRetryReadiness={storyReadiness.retry}
                                    dependenciesIncomplete={dependencyIncomplete && Boolean(dependencyKeySignature)}
                                    onRetryDependencies={() => setDependencyRefreshNonce(value => value + 1)}
                                    workTypes={workTypes} entityNames={entityNames}
                                    activeDependencyFocus={activeDependencyFocus}
                                    handleDependencyFocusClick={handleDependencyFocusClick}
                                    initiativeGroups={initiativeGroups}
                                    epicGroups={engWorkHierarchy.epicGroups}
                                    renderEpicBlock={renderEpicBlock}
                                    jiraUrl={jiraUrl}
                                    onClearFilters={clearEngFilters}
                                    setEngEpicSort={handleEngEpicSortChange}
                                />
                            )}

                            <IssueCardContext.Provider value={issueCardContext}>
                                <EpmView
                                    selectedView={selectedView}
                                    epmConfigLoaded={epmConfigLoaded}
                                    epmProjectsLoading={epmProjectsLoading}
                                    epmProjectsLoaded={epmProjectsLoaded}
                                    epmRollupBoards={epmRollupBoards}
                                    epmRollupTree={epmRollupTree}
                                    epmSelectedProjectId={epmSelectedProjectId}
                                    selectedEpmProject={selectedEpmProject}
                                    selectedEpmProjectUpdateLine={selectedEpmProjectUpdateLine}
                                    epmTab={epmTab}
                                    selectedSprint={selectedSprint}
                                    epmRollupLoading={epmRollupLoading}
                                    visibleEpmRollupBoards={visibleEpmRollupBoards}
                                    epmDuplicates={epmDuplicates}
                                    epmAggregateTruncated={epmAggregateTruncated}
                                    epmProjectRollupLoadingIds={epmProjectRollupLoadingIds}
                                    collapsedProjectIds={epmCollapsedProjectIds}
                                    setCollapsedProjectIds={setEpmCollapsedProjectIds}
                                    searchQuery={searchQuery}
                                    loadArchivedEpmProjectRollup={loadArchivedEpmProjectRollup}
                                    openEpmSettingsTab={openEpmSettingsTab}
                                    jiraUrl={jiraUrl}
                                    InitiativeIcon={InitiativeIcon}
                                    scenarioSlot={scenarioSurfaceActive ? (engWorkspaceConfigured ? (
                                        <LazyViewBoundary load={loadScenarioView} fallback={scenarioLoadingFallback}>
                                        {ScenarioView => <ScenarioView
                                            scenario={scenario}
                                            scenarioState={scenarioState}
                                            selectedSprint={selectedSprint}
                                            normalizeEpicKey={normalizeEpicKey}
                                            excludedEpicSet={excludedEpicSet}
                                            workModel={workModel} entityNames={entityNames}
                                        />}
                                        </LazyViewBoundary>
                                    ) : <div className="stats-note">Scenario lives in the EPM view and needs the workspace configured in Admin settings.</div>) : null}
                                />
                            </IssueCardContext.Provider>
                        </>
                    )}

                    {showGroupManage && (
                        <LazyViewBoundary load={loadSettingsView} fallback={settingsLoadingFallback}>
                        {SettingsModalContainer => <SettingsModalContainer
                            activeSettingsModalTab={activeSettingsModalTab}
                            canEditEpmConfiguration={canEditEpmConfiguration}
                            cancelFirstRunConfiguration={cancelFirstRunConfiguration}
                            discardGroupDraftChanges={discardGroupDraftChanges}
                            discardMineOnGroupsConfigConflict={discardMineOnGroupsConfigConflict}
                            epmViewPreferenceDirty={epmViewPreferenceDirty}
                            firstRunConfigurationActive={firstRunConfigurationActive}
                            firstRunHasCommittedSection={firstRunHasCommittedSection}
                            groupConfigValidationErrors={groupConfigValidationErrors}
                            groupDraftError={groupDraftError}
                            groupManageTab={groupManageTab}
                            groupTestMessage={groupTestMessage}
                            groupTesting={groupTesting}
                            groupsConfigConflict={groupsConfigConflict}
                            isEpmConfigDirty={isEpmConfigDirty}
                            isGroupBoardDraftDirty={isGroupBoardDraftDirty}
                            isGroupDraftDirty={isGroupDraftDirty}
                            isGroupVisibilityDraftDirty={isGroupVisibilityDraftDirty}
                            keepMineOnGroupsConfigConflict={keepMineOnGroupsConfigConflict}
                            keepMineOnWorkspaceConfigConflict={keepMineOnWorkspaceConfigConflict}
                            requestCloseGroupManage={requestCloseGroupManage}
                            setShowGroupDiscardConfirm={setShowGroupDiscardConfirm}
                            settingsHeaderAction={settingsHeaderAction}
                            settingsModalTabs={settingsModalTabs}
                            settingsSaveDisabled={settingsSaveDisabled}
                            settingsSaveError={settingsSaveError}
                            settingsSaveHandler={settingsSaveHandler}
                            settingsSaveLabel={settingsSaveLabel}
                            settingsSaveTitle={settingsSaveTitle}
                            settingsShowsSave={settingsShowsSave}
                            showGroupDiscardConfirm={showGroupDiscardConfirm}
                            testGroupsConfigConnection={testGroupsConfigConnection}
                            workConfigMode={workConfigMode}
                            workConfigTypeNamesNote={workConfigTypeNamesNote}
                            unsavedSectionsCount={unsavedSectionsCount}
                            useLatestWorkspaceConfig={useLatestWorkspaceConfig}
                            workspaceConfigConflict={workspaceConfigConflict}
                        >
                                {groupManageTab === 'connections' && (
                                <UserConnectionsSettings
                                    onRetry={refreshEpmAccess}
                                    onOpenScope={canEditEpmConfiguration ? () => {
                                        trackSettingsAction('epm', 'tab_change');
                                        setEpmSettingsTab('scope');
                                        setGroupManageTab('epm');
                                    } : null}
                                    epmViewPreference={{ ...epmViewPreference, onChange: epmViewPreference.setChecked,
                                        access: epmAccess, loginUrl: epmCapabilities?.loginUrl || '',
                                        missingScope: epmCapabilities?.viewEnabled && !epmCapabilities?.homeReadAvailable }}
                                />
                                )}
                                {ADMIN_SETTINGS_TAB_IDS.has(groupManageTab) && (
                                <LazyViewBoundary load={loadAdminSettingsView} fallback={adminSettingsLoadingFallback}>
                                {AdminSettingsContainer => <AdminSettingsContainer
                                    onOpenDepartmentSetup={() => { trackSettingsAction('departments', 'tab_change'); selectDepartmentSettingsTab('teams'); }}
                                    BACKEND_URL={BACKEND_URL}
                                    workConfig={workConfig}
                                    workConfigMode={workConfigMode}
                                    addIssueType={addIssueType}
                                    addProjectSelection={addProjectSelection}
                                    adminAccess={adminAccess}
                                    adminAccessAvailable={adminAccessAvailable}
                                    adminUserManagementAvailable={adminUserManagementAvailable}
                                    authMode={authMode}
                                    boardIdDraft={boardIdDraft}
                                    boardNameDraft={boardNameDraft}
                                    boardSearchIndex={boardSearchIndex}
                                    boardSearchInputRef={boardSearchInputRef}
                                    boardSearchOpen={boardSearchOpen}
                                    boardSearchQuery={boardSearchQuery}
                                    boardSearchRemoteLoading={boardSearchRemoteLoading}
                                    boardSearchResults={boardSearchResults}
                                    capacityFieldIdDraft={capacityFieldIdDraft}
                                    capacityFieldNameDraft={capacityFieldNameDraft}
                                    capacityFieldSearchHidden={capacityFieldSearchHidden}
                                    capacityFieldSearchIndex={capacityFieldSearchIndex}
                                    capacityFieldSearchInputRef={capacityFieldSearchInputRef}
                                    capacityFieldSearchOpen={capacityFieldSearchOpen}
                                    capacityFieldSearchQuery={capacityFieldSearchQuery}
                                    capacityFieldSearchResults={capacityFieldSearchResults}
                                    capacityProjectDraft={capacityProjectDraft}
                                    capacityProjectSearchIndex={capacityProjectSearchIndex}
                                    capacityProjectSearchInputRef={capacityProjectSearchInputRef}
                                    capacityProjectSearchOpen={capacityProjectSearchOpen}
                                    capacityProjectSearchQuery={capacityProjectSearchQuery}
                                    capacityProjectSearchResults={capacityProjectSearchResults}
                                    clearBoardSelection={clearBoardSelection}
                                    deliveryOwnerFieldIdDraft={deliveryOwnerFieldIdDraft}
                                    deliveryOwnerFieldNameDraft={deliveryOwnerFieldNameDraft}
                                    deliveryOwnerFieldSearchHidden={deliveryOwnerFieldSearchHidden}
                                    deliveryOwnerFieldSearchIndex={deliveryOwnerFieldSearchIndex}
                                    deliveryOwnerFieldSearchInputRef={deliveryOwnerFieldSearchInputRef}
                                    deliveryOwnerFieldSearchOpen={deliveryOwnerFieldSearchOpen}
                                    deliveryOwnerFieldSearchQuery={deliveryOwnerFieldSearchQuery}
                                    deliveryOwnerFieldSearchResults={deliveryOwnerFieldSearchResults}
                                    groupManageTab={groupManageTab}
                                    handleAdminSettingsTabKeyDown={handleAdminSettingsTabKeyDown}
                                    handleBoardSearchKeyDown={handleBoardSearchKeyDown}
                                    handleCapacityFieldSearchKeyDown={handleCapacityFieldSearchKeyDown}
                                    handleCapacityProjectSearchKeyDown={handleCapacityProjectSearchKeyDown}
                                    handleDeliveryOwnerFieldSearchKeyDown={handleDeliveryOwnerFieldSearchKeyDown}
                                    handleIssueTypeSearchKeyDown={handleIssueTypeSearchKeyDown}
                                    handleParentNameFieldSearchKeyDown={handleParentNameFieldSearchKeyDown}
                                    handleProjectSearchKeyDown={handleProjectSearchKeyDown}
                                    handleSprintFieldSearchKeyDown={handleSprintFieldSearchKeyDown}
                                    handleStoryPointsFieldSearchKeyDown={handleStoryPointsFieldSearchKeyDown}
                                    handleTeamFieldSearchKeyDown={handleTeamFieldSearchKeyDown}
                                    issueTypeSearchIndex={issueTypeSearchIndex}
                                    issueTypeSearchInputRef={issueTypeSearchInputRef}
                                    issueTypeSearchOpen={issueTypeSearchOpen}
                                    issueTypeSearchQuery={issueTypeSearchQuery}
                                    issueTypeSearchResults={issueTypeSearchResults}
                                    issueTypesDraft={issueTypesDraft}
                                    jiraFields={jiraFields}
                                    jiraProjects={jiraProjects}
                                    loadingFields={loadingFields}
                                    loadingProjects={loadingProjects}
                                    mappingHoverKey={mappingHoverKey}
                                    parentNameFieldIdDraft={parentNameFieldIdDraft}
                                    parentNameFieldNameDraft={parentNameFieldNameDraft}
                                    parentNameFieldSearchHidden={parentNameFieldSearchHidden}
                                    parentNameFieldSearchIndex={parentNameFieldSearchIndex}
                                    parentNameFieldSearchInputRef={parentNameFieldSearchInputRef}
                                    parentNameFieldSearchOpen={parentNameFieldSearchOpen}
                                    parentNameFieldSearchQuery={parentNameFieldSearchQuery}
                                    parentNameFieldSearchResults={parentNameFieldSearchResults}
                                    performanceAdminAvailable={performanceAdminAvailable}
                                    priorityWeightsDraft={priorityWeightsDraft}
                                    priorityWeightsSource={priorityWeightsSource}
                                    priorityWeightsSum={priorityWeightsSum}
                                    priorityWeightsValidationError={priorityWeightsValidationError}
                                    projectSearchIndex={projectSearchIndex}
                                    projectSearchInputRef={projectSearchInputRef}
                                    projectSearchOpen={projectSearchOpen}
                                    projectSearchQuery={projectSearchQuery}
                                    projectSearchRemoteLoading={projectSearchRemoteLoading}
                                    projectSearchResults={projectSearchResults}
                                    removeIssueType={removeIssueType}
                                    removeProjectSelection={removeProjectSelection}
                                    resetPriorityWeightsDraft={resetPriorityWeightsDraft}
                                    resolveCapacityProjectName={resolveCapacityProjectName}
                                    resolveProjectName={resolveProjectName}
                                    selectAdminSettingsTab={selectAdminSettingsTab}
                                    selectedProjectsDraft={selectedProjectsDraft}
                                    setBoardIdDraft={setBoardIdDraft}
                                    setBoardNameDraft={setBoardNameDraft}
                                    setBoardSearchIndex={setBoardSearchIndex}
                                    setBoardSearchOpen={setBoardSearchOpen}
                                    setBoardSearchQuery={setBoardSearchQuery}
                                    setCapacityFieldIdDraft={setCapacityFieldIdDraft}
                                    setCapacityFieldNameDraft={setCapacityFieldNameDraft}
                                    setCapacityFieldSearchIndex={setCapacityFieldSearchIndex}
                                    setCapacityFieldSearchOpen={setCapacityFieldSearchOpen}
                                    setCapacityFieldSearchQuery={setCapacityFieldSearchQuery}
                                    setCapacityProjectDraft={setCapacityProjectDraft}
                                    setCapacityProjectSearchIndex={setCapacityProjectSearchIndex}
                                    setCapacityProjectSearchOpen={setCapacityProjectSearchOpen}
                                    setCapacityProjectSearchQuery={setCapacityProjectSearchQuery}
                                    setDeliveryOwnerFieldIdDraft={setDeliveryOwnerFieldIdDraft}
                                    setDeliveryOwnerFieldNameDraft={setDeliveryOwnerFieldNameDraft}
                                    setDeliveryOwnerFieldSearchIndex={setDeliveryOwnerFieldSearchIndex}
                                    setDeliveryOwnerFieldSearchOpen={setDeliveryOwnerFieldSearchOpen}
                                    setDeliveryOwnerFieldSearchQuery={setDeliveryOwnerFieldSearchQuery}
                                    setIssueTypeSearchIndex={setIssueTypeSearchIndex}
                                    setIssueTypeSearchOpen={setIssueTypeSearchOpen}
                                    setIssueTypeSearchQuery={setIssueTypeSearchQuery}
                                    setMappingHoverKey={setMappingHoverKey}
                                    setParentNameFieldIdDraft={setParentNameFieldIdDraft}
                                    setParentNameFieldNameDraft={setParentNameFieldNameDraft}
                                    setParentNameFieldSearchIndex={setParentNameFieldSearchIndex}
                                    setParentNameFieldSearchOpen={setParentNameFieldSearchOpen}
                                    setParentNameFieldSearchQuery={setParentNameFieldSearchQuery}
                                    setProjectSearchIndex={setProjectSearchIndex}
                                    setProjectSearchOpen={setProjectSearchOpen}
                                    setProjectSearchQuery={setProjectSearchQuery}
                                    setShowTechnicalFieldIds={setShowTechnicalFieldIds}
                                    setSprintFieldIdDraft={setSprintFieldIdDraft}
                                    setSprintFieldNameDraft={setSprintFieldNameDraft}
                                    setSprintFieldSearchIndex={setSprintFieldSearchIndex}
                                    setSprintFieldSearchOpen={setSprintFieldSearchOpen}
                                    setSprintFieldSearchQuery={setSprintFieldSearchQuery}
                                    setStoryPointsFieldIdDraft={setStoryPointsFieldIdDraft}
                                    setStoryPointsFieldNameDraft={setStoryPointsFieldNameDraft}
                                    setStoryPointsFieldSearchIndex={setStoryPointsFieldSearchIndex}
                                    setStoryPointsFieldSearchOpen={setStoryPointsFieldSearchOpen}
                                    setStoryPointsFieldSearchQuery={setStoryPointsFieldSearchQuery}
                                    setTeamFieldIdDraft={setTeamFieldIdDraft}
                                    setTeamFieldNameDraft={setTeamFieldNameDraft}
                                    setTeamFieldSearchIndex={setTeamFieldSearchIndex}
                                    setTeamFieldSearchOpen={setTeamFieldSearchOpen}
                                    setTeamFieldSearchQuery={setTeamFieldSearchQuery}
                                    showTechnicalFieldIds={showTechnicalFieldIds}
                                    sprintFieldIdDraft={sprintFieldIdDraft}
                                    sprintFieldNameDraft={sprintFieldNameDraft}
                                    sprintFieldSearchHidden={sprintFieldSearchHidden}
                                    sprintFieldSearchIndex={sprintFieldSearchIndex}
                                    sprintFieldSearchInputRef={sprintFieldSearchInputRef}
                                    sprintFieldSearchOpen={sprintFieldSearchOpen}
                                    sprintFieldSearchQuery={sprintFieldSearchQuery}
                                    sprintFieldSearchResults={sprintFieldSearchResults}
                                    storyPointsFieldIdDraft={storyPointsFieldIdDraft}
                                    storyPointsFieldNameDraft={storyPointsFieldNameDraft}
                                    storyPointsFieldSearchHidden={storyPointsFieldSearchHidden}
                                    storyPointsFieldSearchIndex={storyPointsFieldSearchIndex}
                                    storyPointsFieldSearchInputRef={storyPointsFieldSearchInputRef}
                                    storyPointsFieldSearchOpen={storyPointsFieldSearchOpen}
                                    storyPointsFieldSearchQuery={storyPointsFieldSearchQuery}
                                    storyPointsFieldSearchResults={storyPointsFieldSearchResults}
                                    teamFieldIdDraft={teamFieldIdDraft}
                                    teamFieldNameDraft={teamFieldNameDraft}
                                    teamFieldSearchHidden={teamFieldSearchHidden}
                                    teamFieldSearchIndex={teamFieldSearchIndex}
                                    teamFieldSearchInputRef={teamFieldSearchInputRef}
                                    teamFieldSearchOpen={teamFieldSearchOpen}
                                    teamFieldSearchQuery={teamFieldSearchQuery}
                                    teamFieldSearchResults={teamFieldSearchResults}
                                    updatePriorityWeightDraft={updatePriorityWeightDraft}
                                />}
                                </LazyViewBoundary>
                                )}
                                {groupManageTab === 'epm' && (
                                <EpmSettingsTab
                                    workHierarchy={epmHierarchyNames && workContext ? { quarter: workContext.quarter, configurationName: activeConfiguration?.name || '', initiativeName: epmHierarchyNames.initiative.join(', '), epicName: epmHierarchyNames.epic.join(', ') } : null}
                                    activeEpmRootGoalIndex={activeEpmRootGoalIndex}
                                    activeEpmSubGoalIndex={activeEpmSubGoalIndex}
                                    addCustomEpmProjectDraft={addCustomEpmProjectDraft}
                                    canLoadEpmProjects={canLoadEpmProjects}
                                    clearEpmRootGoal={clearEpmRootGoal}
                                    clearEpmSubGoal={clearEpmSubGoal}
                                    deleteEpmProjectRow={deleteEpmProjectRow}
                                    ensureEpmSettingsProjectsLoaded={ensureEpmSettingsProjectsLoaded}
                                    epmConfigDraft={epmConfigDraft}
                                    epmConfigLoading={epmConfigLoading}
                                    epmConfigSaving={epmConfigSaving}
                                    epmLabelChanging={epmLabelChanging}
                                    epmLabelMenuAnchor={epmLabelMenuAnchor}
                                    epmLabelMenuInputRef={epmLabelMenuInputRef}
                                    epmLabelShowAll={epmLabelShowAll}
                                    epmProjectPrerequisites={epmProjectPrerequisites}
                                    epmRootGoalQuery={epmRootGoalQuery}
                                    epmRootGoalsError={epmRootGoalsError}
                                    epmRootGoalsLoading={epmRootGoalsLoading}
                                    epmScopeMeta={epmScopeMeta}
                                    epmSettingsProjectRows={epmSettingsProjectRows}
                                    epmSettingsProjectSort={epmSettingsProjectSort}
                                    epmSettingsProjectView={epmSettingsProjectView}
                                    epmSettingsProjects={epmSettingsProjects}
                                    epmSettingsProjectsError={epmSettingsProjectsError}
                                    epmSettingsProjectsFetchMeta={epmSettingsProjectsFetchMeta}
                                    epmSettingsProjectsLoaded={epmSettingsProjectsLoaded}
                                    epmSettingsProjectsLoadedAt={epmSettingsProjectsLoadedAt}
                                    epmSettingsProjectsLoading={epmSettingsProjectsLoading}
                                    epmSettingsProjectsRefreshing={epmSettingsProjectsRefreshing}
                                    epmSettingsTab={epmSettingsTab}
                                    epmSubGoalQuery={epmSubGoalQuery}
                                    epmSubGoalsError={epmSubGoalsError}
                                    epmSubGoalsLoading={epmSubGoalsLoading}
                                    filteredEpmRootGoals={filteredEpmRootGoals}
                                    filteredEpmSubGoals={filteredEpmSubGoals}
                                    focusEpmScopeField={focusEpmScopeField}
                                    getEpmLabelRowKey={getEpmLabelRowKey}
                                    getEpmLabelSearchResults={getEpmLabelSearchResults}
                                    handleEpmLabelSearchKeyDown={handleEpmLabelSearchKeyDown}
                                    handleEpmRootGoalSearchKeyDown={handleEpmRootGoalSearchKeyDown}
                                    handleEpmSettingsTabKeyDown={handleEpmSettingsTabKeyDown}
                                    handleEpmSubGoalSearchKeyDown={handleEpmSubGoalSearchKeyDown}
                                    labelSearchIndex={labelSearchIndex}
                                    labelSearchLoading={labelSearchLoading}
                                    labelSearchOpen={labelSearchOpen}
                                    labelSearchQuery={labelSearchQuery}
                                    loadEpmProjectLabels={loadEpmProjectLabels}
                                    loadEpmSubGoalsForRoot={loadEpmSubGoalsForRoot}
                                    openEpmLabelMenu={openEpmLabelMenu}
                                    registerEpmLabelInput={registerEpmLabelInput}
                                    removeEpmProjectDraft={removeEpmProjectDraft}
                                    removedEpmProjectIds={removedEpmProjectIds}
                                    requestEpmLabelFocus={requestEpmLabelFocus}
                                    selectEpmProjectLabel={selectEpmProjectLabel}
                                    selectEpmRootGoal={selectEpmRootGoal}
                                    selectEpmSubGoal={selectEpmSubGoal}
                                    selectedEpmRootGoal={selectedEpmRootGoal}
                                    selectedEpmSubGoals={selectedEpmSubGoals}
                                    setEpmLabelChanging={setEpmLabelChanging}
                                    setEpmLabelMenuAnchor={setEpmLabelMenuAnchor}
                                    setEpmLabelShowAll={setEpmLabelShowAll}
                                    setEpmRootGoalIndex={setEpmRootGoalIndex}
                                    setEpmRootGoalOpen={setEpmRootGoalOpen}
                                    setEpmRootGoalQuery={setEpmRootGoalQuery}
                                    setEpmSettingsProjectView={setEpmSettingsProjectView}
                                    setEpmSettingsTab={setEpmSettingsTab}
                                    setEpmSubGoalIndex={setEpmSubGoalIndex}
                                    setEpmSubGoalOpen={setEpmSubGoalOpen}
                                    setEpmSubGoalQuery={setEpmSubGoalQuery}
                                    setLabelSearchIndex={setLabelSearchIndex}
                                    setLabelSearchOpen={setLabelSearchOpen}
                                    setLabelSearchQuery={setLabelSearchQuery}
                                    setTrackedEpmSettingsProjectSort={setTrackedEpmSettingsProjectSort}
                                    showEpmRootGoalResults={showEpmRootGoalResults}
                                    showEpmSubGoalResults={showEpmSubGoalResults}
                                    updateEpmLabelPrefixDraft={updateEpmLabelPrefixDraft}
                                    updateEpmProjectDraft={updateEpmProjectDraft}
                                    visibleEpmRootGoals={visibleEpmRootGoals}
                                    visibleEpmSubGoals={visibleEpmSubGoals}
                                />
                                )}
                                {DEPARTMENT_SETTINGS_TAB_IDS.has(groupManageTab) && (
                                <DepartmentsSettingsTab
                                    entityNames={entityNames}
                                    savedWorkConfigurations={workConfig.baseline}
                                    setGroupDraft={setGroupDraft}
                                    BACKEND_URL={BACKEND_URL}
                                    activeGroupDraft={activeGroupDraft}
                                    activeTeamIndex={activeTeamIndex}
                                    activeTeamQuery={activeTeamQuery}
                                    activeTeamResultCount={activeTeamResultCount}
                                    activeTeamResultsLimited={activeTeamResultsLimited}
                                    adHocEpicChipLastRef={adHocEpicChipLastRef}
                                    adHocEpicSearchIndex={adHocEpicSearchIndex}
                                    adHocEpicSearchInputRef={adHocEpicSearchInputRef}
                                    adHocEpicSearchLoading={adHocEpicSearchLoading}
                                    adHocEpicSearchOpen={adHocEpicSearchOpen}
                                    adHocEpicSearchQuery={adHocEpicSearchQuery}
                                    addGroupAdHocCapacityEpic={addGroupAdHocCapacityEpic}
                                    addGroupDraftRow={addGroupDraftRow}
                                    addGroupExcludedCapacityEpic={addGroupExcludedCapacityEpic}
                                    addGroupMissingInfoComponent={addGroupMissingInfoComponent}
                                    addTeamToGroup={addTeamToGroup}
                                    advanceFirstRunConfigurationGuide={advanceFirstRunConfigurationGuide}
                                    availableTeams={availableTeams}
                                    backFirstRunConfigurationGuide={backFirstRunConfigurationGuide}
                                    cancelFirstRunConfiguration={cancelFirstRunConfiguration}
                                    closeTeamLabelSearch={closeTeamLabelSearch}
                                    componentSearchIndex={componentSearchIndex}
                                    componentSearchLoading={componentSearchLoading}
                                    componentSearchOpen={componentSearchOpen}
                                    componentSearchQuery={componentSearchQuery}
                                    duplicateGroupDraft={duplicateGroupDraft}
                                    epicsByStatus={epicsByStatus}
                                    excludedEpicChipLastRef={excludedEpicChipLastRef}
                                    excludedEpicSearchIndex={excludedEpicSearchIndex}
                                    excludedEpicSearchInputRef={excludedEpicSearchInputRef}
                                    excludedEpicSearchLoading={excludedEpicSearchLoading}
                                    excludedEpicSearchOpen={excludedEpicSearchOpen}
                                    excludedEpicSearchQuery={excludedEpicSearchQuery}
                                    exportGroupsConfig={exportGroupsConfig}
                                    favoriteGroupDraftId={favoriteGroupDraftId}
                                    fetchAllTeamsFromJira={fetchAllTeamsFromJira}
                                    filteredAdHocEpicSearchResults={filteredAdHocEpicSearchResults}
                                    filteredComponentSearchResults={filteredComponentSearchResults}
                                    filteredExcludedEpicSearchResults={filteredExcludedEpicSearchResults}
                                    filteredGroupDrafts={filteredGroupDrafts}
                                    firstRunConfigurationActive={firstRunConfigurationActive}
                                    firstRunConfigurationGuideVisible={firstRunConfigurationGuideVisible}
                                    firstRunConfigurationSession={firstRunConfigurationSession}
                                    getLabelSearchResults={getLabelSearchResults}
                                    groupDraft={groupDraft}
                                    groupDraftError={groupDraftError}
                                    groupImportText={groupImportText}
                                    groupManageTab={groupManageTab}
                                    groupSearchQuery={groupSearchQuery}
                                    groupVisibilitySaving={groupVisibilitySaving}
                                    groupWarnings={groupWarnings}
                                    groupsError={groupsError}
                                    handleAdHocEpicSearchBlur={handleAdHocEpicSearchBlur}
                                    handleAdHocEpicSearchChange={handleAdHocEpicSearchChange}
                                    handleAdHocEpicSearchFocus={handleAdHocEpicSearchFocus}
                                    handleAdHocEpicSearchKeyDown={handleAdHocEpicSearchKeyDown}
                                    handleComponentSearchKeyDown={handleComponentSearchKeyDown}
                                    handleDepartmentSettingsTabKeyDown={handleDepartmentSettingsTabKeyDown}
                                    handleExcludedEpicSearchBlur={handleExcludedEpicSearchBlur}
                                    handleExcludedEpicSearchChange={handleExcludedEpicSearchChange}
                                    handleExcludedEpicSearchFocus={handleExcludedEpicSearchFocus}
                                    handleExcludedEpicSearchKeyDown={handleExcludedEpicSearchKeyDown}
                                    handleLabelSearchKeyDown={handleLabelSearchKeyDown}
                                    handleTeamSearchBlur={handleTeamSearchBlur}
                                    handleTeamSearchChange={handleTeamSearchChange}
                                    handleTeamSearchFocus={handleTeamSearchFocus}
                                    handleTeamSearchKeyDown={handleTeamSearchKeyDown}
                                    importGroupsConfig={importGroupsConfig}
                                    isGroupVisibleInControls={isGroupVisibleInControls}
                                    labelAddButtonRefs={labelAddButtonRefs}
                                    labelAddOpen={labelAddOpen}
                                    labelSearchIndex={labelSearchIndex}
                                    labelSearchLoading={labelSearchLoading}
                                    labelSearchOpen={labelSearchOpen}
                                    labelSearchQuery={labelSearchQuery}
                                    labelsTabEnabled={labelsTabEnabled}
                                    loadingTeams={loadingTeams}
                                    personalGroupPreferencesEnabled={personalGroupPreferencesEnabled}
                                    promoted={workBootstrap.promoted || workConfig.promoted}
                                    bundleLoading={workConfig.active && workConfig.baseline == null && (workConfig.loadState === 'idle' || workConfig.loadState === 'loading')}
                                    removeGroupAdHocCapacityEpic={removeGroupAdHocCapacityEpic}
                                    removeGroupDraft={removeGroupDraft}
                                    removeGroupExcludedCapacityEpic={removeGroupExcludedCapacityEpic}
                                    removeGroupMissingInfoComponent={removeGroupMissingInfoComponent}
                                    removeTeamFromGroup={removeTeamFromGroup}
                                    removeTeamLabelFromGroup={removeTeamLabelFromGroup}
                                    resolveTeamName={resolveTeamName}
                                    retryFirstRunConfiguration={retryFirstRunConfiguration}
                                    returnFromFirstRunConfigurationRecovery={returnFromFirstRunConfigurationRecovery}
                                    savedBoardId={savedBoardId}
                                    savedSelectedProjects={savedSelectedProjects}
                                    workCatalogScope={workCatalogScope}
                                    scheduleJiraLabelSearch={scheduleJiraLabelSearch}
                                    selectDepartmentSettingsTab={selectDepartmentSettingsTab}
                                    selectTeamLabel={selectTeamLabel}
                                    setActiveGroupDraftId={setActiveGroupDraftId}
                                    setComponentSearchOpen={setComponentSearchOpen}
                                    setComponentSearchQuery={setComponentSearchQuery}
                                    setFavoriteGroupDraft={setFavoriteGroupDraft}
                                    setGroupImportText={setGroupImportText}
                                    setGroupSearchQuery={setGroupSearchQuery}
                                    setLabelAddOpen={setLabelAddOpen}
                                    setLabelSearchIndex={setLabelSearchIndex}
                                    setLabelSearchOpen={setLabelSearchOpen}
                                    setLabelSearchQuery={setLabelSearchQuery}
                                    setShowGroupImport={setShowGroupImport}
                                    setShowGroupListMobile={setShowGroupListMobile}
                                    showGroupImport={showGroupImport}
                                    showGroupListMobile={showGroupListMobile}
                                    sprintGated={sprintGated}
                                    teamCacheLabel={teamCacheLabel}
                                    teamCatalogCanRefresh={teamCatalogCanRefresh}
                                    teamCatalogReady={teamCatalogReady}
                                    teamChipLastRef={teamChipLastRef}
                                    teamSearchFeedback={teamSearchFeedback}
                                    teamSearchInputRefs={teamSearchInputRefs}
                                    teamSearchOpen={teamSearchOpen}
                                    toggleDefaultGroupDraft={toggleDefaultGroupDraft}
                                    toggleGroupVisibleInControls={toggleGroupVisibleInControls}
                                    updateGroupDraftBoard={updateGroupDraftBoard}
                                    updateGroupDraftName={updateGroupDraftName}
                                    visibleGroupDraftIds={visibleGroupDraftIds}
                                />
                                )}
                        </SettingsModalContainer>}
                        </LazyViewBoundary>
                    )}
                    {groupPreferences.onboardingRequired && !showGroupManage && !savingLinkedGroup && (
                        <FirstRunConfigurationContainer
                            closeFirstRunSetupChoice={closeFirstRunSetupChoice}
                            configureFirstRunGroup={configureFirstRunGroup}
                            continueFirstRunSetupChoice={continueFirstRunSetupChoice}
                            firstRunError={firstRunError}
                            firstRunFavoriteGroupId={firstRunFavoriteGroupId}
                            firstRunSaving={firstRunSaving}
                            firstRunSetupChoice={firstRunSetupChoice}
                            groupsConfig={groupsConfig}
                            linkedGroupId={linkedGroupId}
                            openFirstRunSetupChoice={openFirstRunSetupChoice}
                            saveFirstRunGroupPreferences={saveFirstRunGroupPreferences}
                            selectFirstRunFavoriteGroup={selectFirstRunFavoriteGroup}
                            setFirstRunSetupChoice={setFirstRunSetupChoice}
                        />
                    )}
                    <OnboardingTour
                        run={onboarding.run} entityNames={entityNames}
                        completedModules={groupPreferences.completedOnboardingModules}
                        engReadiness={onboardingEngReadiness}
                        onSkip={onboarding.skip}
                        onFinish={onboarding.finish}
                        actionPending={onboarding.pending}
                        actionError={onboarding.error}
                        returnFocusRef={onboarding.sourceSurface === 'settings' ? groupManageButtonRef : null}
                        previewSession={onboardingPreviewSession}
                        onPreviewTargetChange={handleOnboardingPreviewTargetChange}
                        onRequestPreviewClose={handleOnboardingPreviewCloseRequest}
                        activeSurface={onboardingActiveSurface}
                        moduleRequest={onboarding.moduleRequest}
                        onModuleRequestConsumed={onboarding.clearModuleRequest}
                        onModuleInterrupted={onboarding.interrupt}
                    />
                </div>
                </StatusColourProvider>
            );
        }

        const rootElement = document.getElementById('root');
        if (rootElement) {
            const root = createRoot(rootElement);
            root.render(<AuthRequiredGate><App /></AuthRequiredGate>);
        }
