import * as JepAnalytics from './analytics.js';

export const bucketCount = JepAnalytics.bucketCount;

const CAPACITY_WORKFLOW_ACTIONS = new Set([
    'capacity_edit_open',
    'capacity_change_submit',
    'capacity_change_result',
    'capacity_reconcile_push',
]);
const ISSUE_FIELD_EDIT_WORKFLOW_ACTIONS = new Set(['open', 'submit', 'result']);
const ISSUE_FIELD_EDIT_FIELDS = new Set(['assignee', 'delivery_owner', 'story_points', 'summary', 'team', 'sprint']);
const ISSUE_FIELD_EDIT_KINDS = new Set(['initiative', 'epic', 'story', 'objective']);
const ISSUE_FIELD_EDIT_SURFACES = new Set(['catch_up', 'planning', 'board', 'my_team']);
const ISSUE_FIELD_EDIT_RESULTS = new Set(['success', 'unchanged', 'conflict', 'failure', 'unknown']);
const BOARD_SMALL_SCREEN_REASONS = new Set(['short', 'narrow', 'touch']);
const SHARE_VIEW_RESULTS = new Map([
    ['copy_link', new Set(['success', 'failure'])],
    ['apply_link', new Set(['success', 'partial', 'rejected'])],
]);
const SHARE_VIEW_SURFACES = new Set(['catch_up', 'planning', 'board', 'statistics', 'my_team']);
const MY_TEAM_JOIN_RESULTS = new Set(['success', 'already_watching', 'refused', 'unknown']);
const STATS_PAGE_SUBVIEWS = new Map([
    ['teams', 'teams'],
    ['priority', 'priority'],
    ['burnout', 'burndown'],
    ['cohort', 'lead_times'],
    ['excludedCapacity', 'excluded_capacity'],
    ['monoCrossShare', 'mono_cross_share'],
    ['projectTrack', 'project_track'],
]);

export function analyticsToken(value, fallback = 'unknown') {
    return String(value || fallback).trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || fallback;
}

export function exposeAnalyticsForTests() {
    if (typeof window !== 'undefined') {
        window.JepAnalytics = JepAnalytics;
    }
}

function safeTrackEvent(eventName, params = {}) {
    try {
        JepAnalytics.trackEvent(eventName, params);
    } catch (err) {
        console.warn('Analytics event skipped:', err.message);
    }
}

function safeTrackApiResult(apiSurface, params = {}) {
    try {
        JepAnalytics.trackApiResult(apiSurface, params);
    } catch (err) {
        console.warn('Analytics API result skipped:', err.message);
    }
}

export function buildSortChangedParams(sortScope, sortKey, params = {}) {
    return {
        feature_name: params.feature_name || 'epm',
        sort_scope: sortScope,
        sort_key: analyticsToken(sortKey),
        source_surface: params.source_surface || 'epm',
        ...params,
    };
}

export function buildIssueFieldEditAnalyticsParams(workflowAction, {
    fieldName, issueKind, sourceSurface, result,
} = {}) {
    if (!ISSUE_FIELD_EDIT_WORKFLOW_ACTIONS.has(workflowAction)
        || !ISSUE_FIELD_EDIT_FIELDS.has(fieldName)
        || !ISSUE_FIELD_EDIT_KINDS.has(issueKind)
        || !ISSUE_FIELD_EDIT_SURFACES.has(sourceSurface)
        || (['summary', 'team'].includes(fieldName) && sourceSurface !== 'planning')
        || (fieldName === 'sprint' && sourceSurface !== 'board')
        || (sourceSurface === 'my_team' && !['story_points', 'assignee'].includes(fieldName))
        || (workflowAction === 'result' && !ISSUE_FIELD_EDIT_RESULTS.has(result))) {
        return null;
    }
    return {
        feature_name: ['summary', 'team'].includes(fieldName) ? 'planning_review' : 'eng_issue_field_edits',
        workflow_action: workflowAction,
        field_name: fieldName,
        issue_kind: issueKind,
        source_surface: sourceSurface,
        ...(workflowAction === 'result' ? { result } : {}),
    };
}

const REVIEW_ACTIONS = new Set(['panel_expanded', 'panel_collapsed', 'mode_epic', 'mode_story', 'column_add', 'column_rename', 'column_archive', 'column_reorder', 'column_aggregation', 'columns_open', 'column_visibility', 'save_submit', 'save_result', 'refresh', 'discard', 'load_current', 'reapply', 'scope_stay', 'row_mode_changed', 'add_column_opened', 'column_added', 'columns_opened', 'columns_reordered', 'column_resized', 'column_archived', 'column_renamed', 'column_aggregation_changed', 'column_visibility_changed', 'save_review', 'discard_review', 'load_current_review', 'reapply_review']);
export function buildPlanningReviewAnalyticsParams(action, { result } = {}) {
    if (!REVIEW_ACTIONS.has(action)) return null;
    return {
        feature_name: 'planning_review', source_surface: 'planning', workflow_action: action,
        ...(['save_review', 'save_result'].includes(action) && ['success', 'failure', 'conflict', 'unknown'].includes(result) ? { result } : {}),
    };
}

export function buildEpicRefreshAnalyticsParams({ result, sourceSurface, changedCount = 0 } = {}) {
    return {
        feature_name: 'epic_refresh',
        workflow_action: 'refresh_result',
        source_surface: sourceSurface,
        result,
        issue_count_bucket: bucketCount(changedCount),
    };
}

export function buildBoardSmallScreenSupportParams(reason) {
    if (!BOARD_SMALL_SCREEN_REASONS.has(reason)) return null;
    return {
        feature_name: 'eng_board',
        workflow_action: 'small_screen_support_request',
        reason,
        source_surface: 'board',
    };
}

// The Board's small-screen alert button; the fixed builder drops any unknown reason.
export function trackBoardSmallScreenSupportRequest(reason) {
    const payload = buildBoardSmallScreenSupportParams(reason);
    if (payload) safeTrackEvent('board_action', payload);
}

// Share control: one copy event per click and one apply event per opened link. The fixed builder
// carries enum tokens only and returns null, so nothing is sent, for any other value.
export function buildShareViewActionParams({ workflowAction, result, sourceSurface } = {}) {
    if (!SHARE_VIEW_RESULTS.get(workflowAction)?.has(result) || !SHARE_VIEW_SURFACES.has(sourceSurface)) return null;
    return {
        feature_name: 'share_view',
        workflow_action: workflowAction,
        result,
        source_surface: sourceSurface,
    };
}

export function trackShareViewAction(params) {
    const payload = buildShareViewActionParams(params);
    if (payload) safeTrackEvent('share_view_action', payload);
}

// My Team Join (#311): one event per terminal outcome. The fixed builder carries enum tokens only (no key, name, Team or
// account id) and returns null, so nothing is sent, for any other result.
export function buildMyTeamJoinActionParams({ result } = {}) {
    if (!MY_TEAM_JOIN_RESULTS.has(result)) return null;
    return { feature_name: 'my_team', workflow_action: 'join', result };
}

export function trackMyTeamJoinAction(params) {
    const payload = buildMyTeamJoinActionParams(params);
    if (payload) safeTrackEvent('my_team_action', payload);
}

export function planningAnalyticsPayload(nextSelectedTasks, selectionTasks) {
    const selectedKeySet = new Set(Object.keys(nextSelectedTasks || {}).filter(key => nextSelectedTasks[key]));
    let storyPoints = 0;
    (selectionTasks || []).forEach(task => {
        if (!selectedKeySet.has(task.key)) return;
        storyPoints += Number(task.fields.customfield_10004) || 0;
    });
    return {
        feature_name: 'planning',
        status_bucket: selectedKeySet.size > 0 ? 'selected' : '0',
        selected_count: selectedKeySet.size,
        selected_count_bucket: bucketCount(selectedKeySet.size),
        selected_story_points: Math.round(storyPoints * 10) / 10,
        selected_sp_bucket: bucketCount(storyPoints),
        source_surface: 'planning'
    };
}

export function useDashboardAnalytics(React, {
    authMode,
    selectedView,
    showPlanning,
    showStats,
    scenarioSurfaceActive,
    showBoard,
    showMyTeam,
    statsView,
    serverConnectionError,
}) {
    const { useCallback, useEffect, useRef, useState } = React;
    const [analyticsReady, setAnalyticsReady] = useState(false);
    const analyticsInitializedRef = useRef(false);
    const analyticsPageviewRef = useRef('');
    const analyticsLoginRef = useRef(false);
    const analyticsServerErrorRef = useRef('');
    const analyticsSearchRef = useRef('');
    const currentDashboardView = useCallback(() => (selectedView === 'epm' ? 'epm' : 'eng'), [selectedView]);

    useEffect(() => {
        if (!authMode || analyticsInitializedRef.current) return;
        analyticsInitializedRef.current = true;
        JepAnalytics.initAnalytics()
            .then(() => setAnalyticsReady(true))
            .catch(() => setAnalyticsReady(false));
    }, [authMode]);

    useEffect(() => {
        if (!analyticsReady || !authMode) return;
        const engMode = showStats ? 'statistics' : showPlanning ? 'planning' : showBoard ? 'board' : showMyTeam ? 'my_team' : 'catch_up';
        const subview = engMode === 'statistics' ? STATS_PAGE_SUBVIEWS.get(statsView) || 'teams'
            : engMode === 'planning' ? 'table' : '';
        const pageName = scenarioSurfaceActive ? 'epm/scenario' : selectedView === 'eng' ? `eng/${engMode}${subview ? `/${subview}` : ''}` : 'epm';
        const pageParams = {
            page_name: pageName,
            dashboard_view: currentDashboardView(),
            auth_mode: analyticsToken(authMode),
            source_surface: 'dashboard',
            ...(selectedView === 'eng' ? { eng_mode: engMode } : {})
        };
        const signature = JSON.stringify(pageParams);
        if (analyticsPageviewRef.current === signature) return;
        analyticsPageviewRef.current = signature;
        JepAnalytics.trackPageview(pageName, pageParams);
    }, [analyticsReady, authMode, selectedView, showPlanning, showStats, scenarioSurfaceActive, showBoard, showMyTeam, statsView, currentDashboardView]);

    const trackProductEvent = useCallback(safeTrackEvent, []);
    const trackApiResult = useCallback(safeTrackApiResult, []);
    const trackAppError = useCallback((errorArea, errorCode, recoverableState, params = {}) => {
        trackProductEvent('app_error_shown', {
            feature_name: errorArea === 'auth' ? 'auth' : 'reliability',
            error_area: errorArea,
            error_code: errorCode,
            recoverable_state: recoverableState,
            source_surface: 'dashboard',
            ...params
        });
    }, [trackProductEvent]);

    useEffect(() => {
        if (!analyticsReady || !authMode || analyticsLoginRef.current) return;
        const mode = analyticsToken(authMode);
        if (mode === 'basic' || mode === 'local_basic') return;
        const sessionKey = `jep.analytics.login.${mode}`;
        try {
            if (window.sessionStorage?.getItem(sessionKey) === '1') return;
            window.sessionStorage?.setItem(sessionKey, '1');
        } catch (err) {
            // Session storage can be unavailable; keep analytics non-blocking.
        }
        analyticsLoginRef.current = true;
        trackProductEvent('login', {
            feature_name: 'auth',
            method: mode,
            auth_mode: mode,
            result: 'success',
            source_surface: 'dashboard'
        });
    }, [analyticsReady, authMode, trackProductEvent]);

    useEffect(() => {
        if (!serverConnectionError) {
            analyticsServerErrorRef.current = '';
            return;
        }
        if (analyticsServerErrorRef.current === serverConnectionError) return;
        analyticsServerErrorRef.current = serverConnectionError;
        trackAppError('server', 'server_unavailable', 'retryable');
    }, [serverConnectionError, trackAppError]);

    const trackSettingsAction = useCallback((section, workflowAction, params = {}) => {
        trackProductEvent('settings_action', {
            feature_name: 'settings',
            section: analyticsToken(section),
            workflow_action: workflowAction,
            source_surface: 'settings',
            ...params
        });
    }, [trackProductEvent]);

    const trackScenarioAction = useCallback((workflowAction, params = {}) => {
        trackProductEvent('scenario_action', {
            feature_name: 'scenario',
            workflow_action: workflowAction,
            source_surface: 'scenario',
            ...params
        });
    }, [trackProductEvent]);

    const trackStatsAction = useCallback((eventName, statsView, params = {}) => {
        trackProductEvent(eventName, {
            feature_name: 'stats',
            stats_view: analyticsToken(statsView),
            source_surface: 'stats',
            ...params
        });
    }, [trackProductEvent]);

    const trackEpmAction = useCallback((workflowAction, params = {}) => {
        trackProductEvent('epm_action', {
            feature_name: 'epm',
            workflow_action: workflowAction,
            source_surface: 'epm',
            ...params
        });
    }, [trackProductEvent]);

    const trackIssueStatusAction = useCallback((workflowAction, params = {}) => {
        trackProductEvent('issue_status_action', {
            feature_name: 'eng_status_transitions',
            workflow_action: workflowAction,
            ...params
        });
    }, [trackProductEvent]);

    const trackIssuePriorityAction = useCallback((workflowAction, params = {}) => {
        trackProductEvent('issue_priority_action', {
            feature_name: 'eng_priority_changes',
            workflow_action: workflowAction,
            ...params
        });
    }, [trackProductEvent]);

    const trackIssueProjectTrackAction = useCallback((workflowAction, params = {}) => {
        trackProductEvent('issue_project_track_action', {
            feature_name: 'eng_project_track_changes',
            workflow_action: workflowAction,
            ...params
        });
    }, [trackProductEvent]);

    const trackIssueFieldEditAction = useCallback((workflowAction, params = {}) => {
        const payload = buildIssueFieldEditAnalyticsParams(workflowAction, params);
        if (payload) trackProductEvent('issue_field_edit_action', payload);
    }, [trackProductEvent]);

    const trackEpicRefreshAction = useCallback((params = {}) => {
        trackProductEvent('epic_refresh_action', buildEpicRefreshAnalyticsParams(params));
    }, [trackProductEvent]);

    const trackSelectContent = useCallback((contentType, contentId, params = {}) => {
        trackProductEvent('select_content', {
            feature_name: 'dashboard',
            content_type: contentType,
            content_id: analyticsToken(contentId),
            source_surface: 'dashboard',
            ...params
        });
    }, [trackProductEvent]);

    const trackFilterChanged = useCallback((filterType, params = {}) => {
        trackProductEvent('filter_changed', {
            feature_name: params.feature_name || 'dashboard',
            filter_type: filterType,
            source_surface: params.source_surface || 'dashboard',
            scope_type: params.scope_type || currentDashboardView(),
            ...params
        });
    }, [currentDashboardView, trackProductEvent]);

    const trackSortChanged = useCallback((sortScope, sortKey, params = {}) => {
        trackProductEvent('sort_changed', buildSortChangedParams(sortScope, sortKey, params));
    }, [trackProductEvent]);

    const trackPlanningSelection = useCallback((workflowAction, nextSelectedTasks, selectionTasks) => {
        trackProductEvent('planning_action', {
            workflow_action: workflowAction,
            ...planningAnalyticsPayload(nextSelectedTasks, selectionTasks)
        });
    }, [trackProductEvent]);

    const trackPlanningCapacityAction = useCallback((workflowAction, { result } = {}) => {
        if (!CAPACITY_WORKFLOW_ACTIONS.has(workflowAction)) return;
        const payload = {
            feature_name: 'planning_capacity_edit',
            workflow_action: workflowAction,
            source_surface: 'planning',
        };
        if ((workflowAction === 'capacity_change_result' || workflowAction === 'capacity_reconcile_push') && ['success', 'failure', 'conflict'].includes(result)) {
            payload.result = result;
        }
        trackProductEvent('planning_action', payload);
    }, [trackProductEvent]);

    const trackSearch = useCallback((searchQuery, resultCount) => {
        const trimmed = String(searchQuery || '').trim();
        if (!trimmed) return;
        const scope = currentDashboardView();
        const signature = `${scope}:${trimmed.length}:${resultCount}`;
        if (analyticsSearchRef.current === signature) return;
        analyticsSearchRef.current = signature;
        trackProductEvent('app_search', {
            feature_name: 'dashboard',
            search_scope: scope,
            source_surface: 'dashboard',
            query_length_bucket: bucketCount(trimmed.length),
            result_count_bucket: bucketCount(resultCount),
            auth_mode: analyticsToken(authMode)
        });
    }, [authMode, currentDashboardView, trackProductEvent]);

    return {
        analyticsReady,
        bucketCount,
        currentDashboardView,
        trackAppError,
        trackApiResult,
        trackEpicRefreshAction,
        trackEpmAction,
        trackFilterChanged,
        trackIssuePriorityAction,
        trackIssueFieldEditAction,
        trackIssueProjectTrackAction,
        trackIssueStatusAction,
        trackPlanningCapacityAction,
        trackPlanningSelection,
        trackProductEvent,
        trackScenarioAction,
        trackSearch,
        trackSelectContent,
        trackSettingsAction,
        trackShareViewAction,
        trackSortChanged,
        trackStatsAction,
    };
}
