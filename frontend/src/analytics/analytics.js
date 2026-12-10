import {
    bucketCount,
    bucketDuration,
    buildPageviewMetadata,
    sanitizeAnalyticsParams,
    isolateAnalyticsPayload
} from './events.js';
import { fetchAnalyticsContext as defaultFetchContext } from '../api/analyticsApi.js';
import { isAuthenticationRequiredError } from '../api/authRequired.js';

let initialized = false;
let enabled = false;
let currentWindow = null;
let analyticsUserId = null;
let measurementId = null;
let debugMode = false;
let authContextCleared = false;
let contextFetcher = null;
let contextRefreshTimer = null;

const DEFAULT_CONTEXT_REFRESH_INTERVAL_MS = 60000;

const API_SURFACES = new Set([
    'config_bootstrap',
    'my_team',
    'auth_status',
    'eng_tasks',
    'epic_refresh',
    'eng_story_readiness',
    'eng_subtasks',
    'jira_team_capacity',
    'jira_issue_transitions',
    'jira_issue_priorities',
    'jira_issue_project_track',
    'jira_issue_field_edits',
    'planning_review',
    'planning_assignee_capacity',
    'eng_issue_description',
    'board_config_statuses',
    'eng_board',
    'stats_source',
    'scenario',
    'scenario_drafts',
    'epm_projects',
    'epm_rollup',
    'settings_save'
]);

function getWindow() {
    if (typeof window === 'undefined') return null;
    if (currentWindow && currentWindow !== window) {
        stopContextRefreshTimer();
        initialized = false;
        enabled = false;
        analyticsUserId = null;
        measurementId = null;
        debugMode = false;
        authContextCleared = false;
        contextFetcher = null;
    }
    currentWindow = window;
    return window;
}

function ensureDataLayer() {
    const win = getWindow();
    if (!win) return null;
    if (!win.dataLayer) {
        win.dataLayer = [];
    }
    return win.dataLayer;
}

function pushDataLayer(payload) {
    const dataLayer = ensureDataLayer();
    if (!dataLayer || !enabled || !initialized) return;
    const entry = isolateAnalyticsPayload(payload);
    dataLayer.push(entry);
}

function appendGtmScript(containerId) {
    if (!containerId || typeof document === 'undefined' || !document.head) return;
    if (document.querySelector?.(`[data-analytics-gtm="${containerId}"]`)) return;
    // GTM only starts its tags after this message is in dataLayer, so it precedes the script.
    ensureDataLayer()?.push({ 'gtm.start': Date.now(), event: 'gtm.js' });
    const script = document.createElement('script');
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(containerId)}`;
    script.dataset.analyticsGtm = containerId;
    document.head.appendChild(script);
}

function setGoogleAnalyticsDisabled(id, disabled) {
    const win = getWindow();
    if (!win || !id) return;
    win[`ga-disable-${id}`] = Boolean(disabled);
}

function stopContextRefreshTimer() {
    if (!contextRefreshTimer) return;
    clearInterval(contextRefreshTimer);
    contextRefreshTimer = null;
}

function startContextRefreshTimer(intervalMs) {
    stopContextRefreshTimer();
    const refreshMs = Number(intervalMs);
    if (!enabled || !Number.isFinite(refreshMs) || refreshMs <= 0) return;
    contextRefreshTimer = setInterval(() => {
        refreshAnalyticsContext().catch(() => {});
    }, refreshMs);
    contextRefreshTimer.unref?.();
}

function applyAnalyticsContext(context = {}) {
    initialized = true;
    const nextEnabled = Boolean(context?.enabled);
    const nextMeasurementId = context?.measurementId || measurementId;
    if (!nextEnabled) {
        setGoogleAnalyticsDisabled(nextMeasurementId, true);
        enabled = false;
        analyticsUserId = null;
        debugMode = false;
        stopContextRefreshTimer();
        return { enabled, ga4UserId: analyticsUserId };
    }

    enabled = true;
    measurementId = context?.measurementId || null;
    analyticsUserId = authContextCleared ? null : context?.ga4UserId || null;
    debugMode = !authContextCleared && Boolean(context?.debugMode);
    setGoogleAnalyticsDisabled(measurementId, false);
    appendGtmScript(context?.gtmContainerId);
    return { enabled, ga4UserId: analyticsUserId };
}

async function fetchAnalyticsContext(fetchContext) {
    try {
        return await fetchContext();
    } catch (err) {
        if (initialized && isAuthenticationRequiredError(err)) throw err;
        return { enabled: false };
    }
}

export async function initAnalytics(options = {}) {
    ensureDataLayer();
    contextFetcher = options.fetchContext || defaultFetchContext;
    const context = await fetchAnalyticsContext(contextFetcher);
    const result = applyAnalyticsContext(context);
    startContextRefreshTimer(options.contextRefreshIntervalMs ?? DEFAULT_CONTEXT_REFRESH_INTERVAL_MS);
    return result;
}

export async function refreshAnalyticsContext() {
    if (!contextFetcher) {
        return { enabled: false, ga4UserId: null };
    }
    const context = await fetchAnalyticsContext(contextFetcher);
    return applyAnalyticsContext(context);
}

export function setAnalyticsUser(userId) {
    analyticsUserId = userId || null;
    authContextCleared = !userId;
}

function withContext(params) {
    return {
        ...params,
        ga4_user_id: analyticsUserId,
        debug_mode: debugMode ? true : undefined
    };
}

export function trackPageview(pageName, params = {}) {
    const clean = sanitizeAnalyticsParams({
        ...params,
        page_name: pageName,
        ...buildPageviewMetadata(pageName, getWindow()?.location?.href),
    }, 'page_view');
    pushDataLayer(withContext({
        event: 'pageview',
        trigger: 'pageview',
        event_type: 'pageview',
        event_name: 'page_view',
        ...clean
    }));
}

export function trackEvent(eventName, params = {}) {
    const clean = sanitizeAnalyticsParams(params, eventName);
    if (eventName === 'logout') clearAuthContext();
    pushDataLayer(withContext({
        event: 'userevent',
        trigger: 'userevent',
        event_type: 'event',
        event_name: eventName,
        ...clean
    }));
}

function clearAuthContext() {
    analyticsUserId = null;
    debugMode = false;
    authContextCleared = true;
}

export function trackAuthRequiredLock() {
    clearAuthContext();
    const clean = sanitizeAnalyticsParams({
        feature_name: 'auth',
        error_area: 'auth',
        error_code: 'auth_required',
        recoverable_state: 'reauth',
        source_surface: 'app',
    }, 'app_error_shown');
    pushDataLayer({
        event: 'userevent',
        trigger: 'userevent',
        event_type: 'event',
        event_name: 'app_error_shown',
        ...clean,
    });
}

export function trackExternalLinkOpened({
    linkType,
    issueKind,
    issueCount,
    epmTab,
    projectScope,
    sourceSurface,
    result
} = {}) {
    trackEvent('external_link_opened', {
        feature_name: 'external_links',
        link_type: linkType,
        ...(issueKind ? { issue_kind: issueKind } : {}),
        ...(issueCount === undefined ? {} : { issue_count_bucket: bucketCount(issueCount) }),
        ...(epmTab ? { epm_tab: epmTab } : {}),
        ...(projectScope ? { project_scope: projectScope } : {}),
        source_surface: sourceSurface,
        result
    });
}

function statusBucket(status) {
    const value = Number(status) || 0;
    if (value >= 200 && value < 300) return '2xx';
    if (value >= 300 && value < 400) return '3xx';
    if (value >= 400 && value < 500) return '4xx';
    if (value >= 500 && value < 600) return '5xx';
    return '0';
}

export function trackApiResult(apiSurface, {
    featureName = 'api',
    method = 'GET',
    status = 0,
    durationMs = 0,
    cacheState = 'unknown',
    epmTab,
    projectScope,
    subgoalScope,
    scopeType,
} = {}) {
    if (!API_SURFACES.has(apiSurface)) {
        throw new Error(`unsupported api surface: ${apiSurface}`);
    }
    if (apiSurface === 'eng_board' && !['all_work', 'component', 'allocation', 'sprint'].includes(scopeType)) {
        throw new Error(`unsupported ENG Board scope type: ${scopeType}`);
    }
    const normalizedStatus = Number(status) || 0;
    trackEvent('api_result', {
        feature_name: featureName,
        api_surface: apiSurface,
        method: String(method || 'GET').toUpperCase(),
        status_bucket: statusBucket(normalizedStatus),
        result: normalizedStatus >= 200 && normalizedStatus < 400 ? 'success' : 'failure',
        duration_bucket: bucketDuration(durationMs),
        duration_ms: Math.max(0, Number(durationMs) || 0),
        cache_state: cacheState || 'unknown',
        ...(epmTab ? { epm_tab: epmTab } : {}),
        ...(projectScope ? { project_scope: projectScope } : {}),
        ...(subgoalScope ? { subgoal_scope: subgoalScope } : {}),
        ...(scopeType ? { scope_type: scopeType } : {})
    });
}

export {
    bucketCount,
    bucketDuration,
    sanitizeAnalyticsParams
};
