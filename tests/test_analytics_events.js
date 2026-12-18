const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

async function loadAnalytics() {
    return import('../frontend/src/analytics/analytics.js');
}

async function loadEvents() {
    return import('../frontend/src/analytics/events.js');
}

async function loadExternalLinks() {
    return import('../frontend/src/analytics/externalLinks.js');
}

async function loadHttp() {
    return import('../frontend/src/api/http.js');
}

// Existing event-shape assertions inspect populated fields. Isolation regressions
// below retain raw pushes and model GTM's persistent DLV values.
function populatedEntry(entry) {
    return Object.fromEntries(Object.entries(entry).filter(([key, value]) =>
        value !== undefined && !(key === 'ga4_user_id' && value === null)));
}

// GTM's bootstrap message is the one push that is not an analytics occurrence.
function isGtmStart(entry) {
    return entry && entry.event === 'gtm.js' && typeof entry['gtm.start'] === 'number';
}

function capturingDataLayer(pushed) {
    return { push: entry => { if (!isGtmStart(entry)) pushed.push(populatedEntry(entry)); } };
}

function resetDom() {
    delete global.window;
    delete global.document;
    const appendedScripts = [];
    const head = {
        appendChild(node) {
            appendedScripts.push(node);
            return node;
        }
    };
    global.document = {
        head,
        createElement(tagName) {
            return {
                tagName: String(tagName || '').toUpperCase(),
                async: false,
                src: '',
                dataset: {}
            };
        },
        querySelector(selector) {
            return appendedScripts.find(script => script.dataset?.analyticsGtm === selector.match(/\[data-analytics-gtm="([^"]+)"\]/)?.[1]) || null;
        },
        location: { href: 'http://127.0.0.1:5050/' }
    };
    global.window = {
        dataLayer: undefined,
        location: { href: 'http://127.0.0.1:5050/' }
    };
    return { appendedScripts };
}

test('analytics initializes dataLayer without loading GTM before enabled context', async () => {
    const { initAnalytics } = await loadAnalytics();
    const { appendedScripts } = resetDom();
    const contextCalls = [];

    await initAnalytics({
        fetchContext: async () => {
            contextCalls.push('/api/analytics/context');
            return { enabled: false, gtmContainerId: 'GTM-NZJW2CFN', ga4UserId: 'user-1' };
        }
    });

    assert.deepEqual(contextCalls, ['/api/analytics/context']);
    assert.deepEqual(global.window.dataLayer, []);
    assert.equal(appendedScripts.length, 0);
});

test('analytics context request uses the dashboard X-Requested-With header', async () => {
    const { initAnalytics } = await loadAnalytics();
    resetDom();
    const requests = [];
    global.fetch = async (url, options = {}) => {
        requests.push({ url, options });
        return {
            ok: true,
            json: async () => ({ enabled: false })
        };
    };

    await initAnalytics();

    assert.equal(requests.length, 1);
    assert.equal(requests[0].url, '/api/analytics/context');
    assert.equal(requests[0].options.credentials, 'same-origin');
    assert.equal(requests[0].options.headers['X-Requested-With'], 'jira-execution-planner');
    delete global.fetch;
});

test('analytics seeds the GTM start message once, before gtm.js is appended', async () => {
    const { initAnalytics, refreshAnalyticsContext } = await loadAnalytics();
    const { appendedScripts } = resetDom();
    const pushes = [];
    global.window.dataLayer = { push: entry => pushes.push({ entry, scriptsAtPush: appendedScripts.length }) };
    const context = { enabled: true, gtmContainerId: 'GTM-NZJW2CFN', ga4UserId: 'pseudonymous-user' };

    await initAnalytics({ fetchContext: async () => context });
    await refreshAnalyticsContext({ fetchContext: async () => context });

    const starts = pushes.filter(({ entry }) => isGtmStart(entry));
    assert.equal(starts.length, 1);
    assert.equal(starts[0].scriptsAtPush, 0);
    assert.deepEqual(Object.keys(starts[0].entry).sort(), ['event', 'gtm.start']);
    assert.equal(appendedScripts.length, 1);
});

test('analytics lazy-loads GTM only from enabled context and pushes only through dataLayer', async () => {
    const { initAnalytics, setAnalyticsUser, trackPageview, trackEvent } = await loadAnalytics();
    const { appendedScripts } = resetDom();
    const pushed = [];
    global.window.dataLayer = capturingDataLayer(pushed);
    global.window.gtag = () => {
        throw new Error('app analytics must not call gtag');
    };

    await initAnalytics({
        fetchContext: async () => ({
            enabled: true,
            gtmContainerId: 'GTM-NZJW2CFN',
            ga4UserId: 'pseudonymous-user',
            debugMode: true
        })
    });
    setAnalyticsUser('updated-user');
    trackPageview('dashboard', { dashboard_view: 'eng', eng_mode: 'board', auth_mode: 'oauth', source_surface: 'dashboard' });
    trackEvent('scenario_action', { feature_name: 'scenario', workflow_action: 'compute', result: 'success', duration_bucket: '1_3s' });

    assert.equal(appendedScripts.length, 1);
    assert.equal(appendedScripts[0].src, 'https://www.googletagmanager.com/gtm.js?id=GTM-NZJW2CFN');
    assert.deepEqual(pushed, [
        {
            event: 'pageview',
            trigger: 'pageview',
            event_type: 'pageview',
            event_name: 'page_view',
            page_name: 'dashboard',
            page_title: 'Jira Delivery Planner',
            page_path: '/dashboard',
            page_location: 'http://127.0.0.1:5050/dashboard',
            dashboard_view: 'eng',
            eng_mode: 'board',
            auth_mode: 'oauth',
            source_surface: 'dashboard',
            ga4_user_id: 'updated-user',
            debug_mode: true
        },
        {
            event: 'userevent',
            trigger: 'userevent',
            event_type: 'event',
            event_name: 'scenario_action',
            feature_name: 'scenario',
            workflow_action: 'compute',
            result: 'success',
            duration_bucket: '1_3s',
            ga4_user_id: 'updated-user',
            debug_mode: true
        }
    ]);
});

test('auth-required analytics sends no populated user and debug context in its fixed event', async () => {
    const { initAnalytics, trackAuthRequiredLock } = await loadAnalytics();
    resetDom();
    const pushed = [];
    global.window.dataLayer = capturingDataLayer(pushed);

    await initAnalytics({
        fetchContext: async () => ({
            enabled: true,
            ga4UserId: 'pseudonymous-user',
            debugMode: true,
        }),
    });
    trackAuthRequiredLock();

    assert.deepEqual(pushed, [{
        event: 'userevent',
        trigger: 'userevent',
        event_type: 'event',
        event_name: 'app_error_shown',
        feature_name: 'auth',
        error_area: 'auth',
        error_code: 'auth_required',
        recoverable_state: 'reauth',
        source_surface: 'app',
    }]);
});

test('analytics guards drop sends while context is disabled or uninitialized', async () => {
    const { trackEvent, initAnalytics } = await loadAnalytics();
    resetDom();
    const pushed = [];
    global.window.dataLayer = capturingDataLayer(pushed);

    trackEvent('settings_action', { feature_name: 'settings', section: 'epm', workflow_action: 'open' });
    await initAnalytics({ fetchContext: async () => ({ enabled: false }) });
    trackEvent('settings_action', { feature_name: 'settings', section: 'epm', workflow_action: 'open' });

    assert.deepEqual(pushed, []);
});

test('analytics context refresh shuts off collection in an already-open tab', async () => {
    const { initAnalytics, refreshAnalyticsContext, trackEvent } = await loadAnalytics();
    resetDom();
    const pushed = [];
    const contexts = [
        {
            enabled: true,
            gtmContainerId: 'GTM-NZJW2CFN',
            measurementId: 'G-6QERX19WB0',
            ga4UserId: 'pseudonymous-user'
        },
        {
            enabled: false,
            gtmContainerId: null,
            measurementId: null,
            debugMode: false,
            ga4UserId: null
        }
    ];
    global.window.dataLayer = capturingDataLayer(pushed);

    await initAnalytics({ fetchContext: async () => contexts.shift() });
    trackEvent('settings_action', { feature_name: 'settings', section: 'epm', workflow_action: 'open' });
    await refreshAnalyticsContext();
    trackEvent('settings_action', { feature_name: 'settings', section: 'epm', workflow_action: 'save' });

    assert.equal(pushed.length, 1);
    assert.equal(pushed[0].workflow_action, 'open');
    assert.equal(global.window['ga-disable-G-6QERX19WB0'], true);
});

test('schema validates triggers, required context, event names, params, and event parameter count', async () => {
    const { sanitizeAnalyticsParams, validateAnalyticsPayload } = await loadEvents();
    assert.throws(
        () => validateAnalyticsPayload({ event: 'scenario_action', trigger: 'scenario_action', event_type: 'event', event_name: 'scenario_action', feature_name: 'scenario' }),
        /unsupported analytics trigger/
    );
    assert.throws(
        () => validateAnalyticsPayload({ event: 'pageview', trigger: 'pageview', event_type: 'pageview', event_name: 'page_view' }),
        /page_name is required/
    );
    assert.throws(
        () => validateAnalyticsPayload({ event: 'userevent', trigger: 'userevent', event_type: 'event', event_name: 'page_view', feature_name: 'dashboard' }),
        /unsupported analytics event_name/
    );
    assert.throws(
        () => sanitizeAnalyticsParams({ feature_name: 'settings', event_category: 'legacy' }, 'settings_action'),
        /unsupported analytics parameter/
    );
    assert.throws(
        () => sanitizeAnalyticsParams({ feature_name: 'settings', section: 'epm', workflow_action: 'save', source_surface: 'settings', auth_mode: 'oauth', result: 'success', dirty_state: 'dirty', validation_count_bucket: '1_5', visible_count_bucket: '1_5', selection_count_bucket: '1_5', team_count_bucket: '1_5', group_count_bucket: '1_5', project_count_bucket: '1_5', issue_count_bucket: '1_5', conflict_count_bucket: '1_5', selected_count_bucket: '1_5', selected_sp_bucket: '1_5', override_count_bucket: '1_5', result_count_bucket: '1_5', query_length_bucket: '1_5', duration_bucket: '1_3s', range_size_bucket: '1_5', point_bucket: '1_5', status_bucket: 'selected', value_state: 'selected', cache_state: 'warm' }, 'settings_action'),
        /at most 25/
    );
});

test('schema rejects unsafe values and keeps safe numeric, enum, and bucket values', async () => {
    const { bucketCount, bucketDuration, sanitizeAnalyticsParams } = await loadEvents();

    assert.equal(bucketCount(0), '0');
    assert.equal(bucketCount(3), '1_5');
    assert.equal(bucketCount(20), '11_25');
    assert.equal(bucketDuration(250), 'under_1s');
    assert.equal(bucketDuration(2400), '1_3s');
    assert.equal(bucketDuration(10000), 'over_10s');
    assert.deepEqual(
        sanitizeAnalyticsParams({
            feature_name: 'external_links',
            link_type: 'jira_issue_list',
            issue_kind: 'mixed',
            issue_count_bucket: '11_25',
            source_surface: 'scenario',
            result: 'success',
            visible_count: 3
        }, 'external_link_opened'),
        {
            feature_name: 'external_links',
            link_type: 'jira_issue_list',
            issue_kind: 'mixed',
            issue_count_bucket: '11_25',
            source_surface: 'scenario',
            result: 'success',
            visible_count: 3
        }
    );

    const unsafeValues = [
        'ABC-123',
        'https://jira.example.com/issues/?jql=project=ABC',
        'alice@example.com',
        'Team Platform',
        'Sprint 42',
        'rnd_project_alpha',
        'draft-123',
        'Bearer abc.def.ghi',
        '{"error":"bad"}',
        'Jira returned stack trace'
    ];
    for (const value of unsafeValues) {
        assert.throws(
            () => sanitizeAnalyticsParams({ feature_name: 'settings', section: value }, 'settings_action'),
            /unsafe analytics value/
        );
    }
    assert.throws(
        () => sanitizeAnalyticsParams({ feature_name: 'settings', section: { raw: 'object' } }, 'settings_action'),
        /unsupported analytics value/
    );
});

test('effort split series_type accepts the ad_hoc, excluded_capacity and no_allocation enum values', async () => {
    const { sanitizeAnalyticsParams } = await loadEvents();
    for (const seriesType of ['ad_hoc', 'excluded_capacity', 'product', 'tech', 'no_allocation']) {
        assert.deepEqual(
            sanitizeAnalyticsParams({
                feature_name: 'statistics',
                chart_id: 'effort_split',
                workflow_action: 'toggle_series',
                series_type: seriesType,
                value_state: 'on'
            }, 'chart_action'),
            {
                feature_name: 'statistics',
                chart_id: 'effort_split',
                workflow_action: 'toggle_series',
                series_type: seriesType,
                value_state: 'on'
            }
        );
    }
    // The Ad Hoc series must travel as the snake_case enum token, never a raw epic key or BAU display copy.
    assert.throws(
        () => sanitizeAnalyticsParams({ feature_name: 'statistics', chart_id: 'effort_split', series_type: 'TECH-9' }, 'chart_action'),
        /unsafe analytics value/
    );
});

test('project track mode and capacity_side accept only their enum values', async () => {
    const { sanitizeAnalyticsParams } = await loadEvents();
    for (const mode of ['epic', 'team']) {
        assert.deepEqual(
            sanitizeAnalyticsParams({
                feature_name: 'stats',
                chart_id: 'project_track',
                workflow_action: 'mode_change',
                mode
            }, 'stats_action'),
            {
                feature_name: 'stats',
                chart_id: 'project_track',
                workflow_action: 'mode_change',
                mode
            }
        );
    }
    for (const capacitySide of ['product', 'tech', 'both']) {
        assert.deepEqual(
            sanitizeAnalyticsParams({
                feature_name: 'stats',
                chart_id: 'project_track',
                workflow_action: 'capacity_side_change',
                capacity_side: capacitySide
            }, 'chart_action'),
            {
                feature_name: 'stats',
                chart_id: 'project_track',
                workflow_action: 'capacity_side_change',
                capacity_side: capacitySide
            }
        );
    }
    // Neither param may carry a raw team/assignee name or other free text.
    assert.throws(
        () => sanitizeAnalyticsParams({ feature_name: 'stats', chart_id: 'project_track', mode: 'Team Platform' }, 'stats_action'),
        /unsafe analytics value/
    );
    assert.throws(
        () => sanitizeAnalyticsParams({ feature_name: 'stats', chart_id: 'project_track', capacity_side: 'ABC-123' }, 'chart_action'),
        /unsafe analytics value/
    );
});

test('issue_status_action is a canonical userevent requiring feature_name', async () => {
    const { validateAnalyticsPayload } = await loadEvents();

    assert.throws(
        () => validateAnalyticsPayload({ event: 'userevent', trigger: 'userevent', event_type: 'event', event_name: 'issue_status_action' }),
        /feature_name is required/
    );

    const payload = validateAnalyticsPayload({
        event: 'userevent',
        trigger: 'userevent',
        event_type: 'event',
        event_name: 'issue_status_action',
        feature_name: 'eng_status_transitions',
        workflow_action: 'status_change_submit',
        source_surface: 'planning',
        result: 'success'
    });
    assert.equal(payload.event_name, 'issue_status_action');
});

test('issue_status_action accepts the eng status transition enum params and rejects unsafe issue_type_mix values', async () => {
    const { sanitizeAnalyticsParams } = await loadEvents();

    for (const workflowAction of ['status_options_open', 'status_change_submit', 'status_change_result']) {
        assert.deepEqual(
            sanitizeAnalyticsParams({
                feature_name: 'eng_status_transitions',
                workflow_action: workflowAction,
                source_surface: 'catch_up'
            }, 'issue_status_action'),
            {
                feature_name: 'eng_status_transitions',
                workflow_action: workflowAction,
                source_surface: 'catch_up'
            }
        );
    }

    for (const issueTypeMix of ['stories', 'epics', 'subtasks', 'initiatives', 'objectives', 'mixed']) {
        assert.deepEqual(
            sanitizeAnalyticsParams({
                feature_name: 'eng_status_transitions',
                workflow_action: 'status_change_submit',
                source_surface: 'planning',
                status_bucket: 'accepted',
                selected_count_bucket: '1_5',
                selected_sp_bucket: '1_5',
                issue_type_mix: issueTypeMix
            }, 'issue_status_action'),
            {
                feature_name: 'eng_status_transitions',
                workflow_action: 'status_change_submit',
                source_surface: 'planning',
                status_bucket: 'accepted',
                selected_count_bucket: '1_5',
                selected_sp_bucket: '1_5',
                issue_type_mix: issueTypeMix
            }
        );
    }

    for (const result of ['success', 'partial', 'failure', 'unknown']) {
        assert.deepEqual(
            sanitizeAnalyticsParams({
                feature_name: 'eng_status_transitions',
                workflow_action: 'status_change_result',
                source_surface: 'planning',
                result
            }, 'issue_status_action'),
            {
                feature_name: 'eng_status_transitions',
                workflow_action: 'status_change_result',
                source_surface: 'planning',
                result
            }
        );
    }

    // issue_type_mix must never carry a raw issue key or other free text.
    assert.throws(
        () => sanitizeAnalyticsParams({ feature_name: 'eng_status_transitions', issue_type_mix: 'PROD-1' }, 'issue_status_action'),
        /unsafe analytics value/
    );
    assert.throws(
        () => sanitizeAnalyticsParams({ feature_name: 'eng_status_transitions', issue_type_mix: 'Team Platform' }, 'issue_status_action'),
        /unsafe analytics value/
    );
});

test('issue_priority_action is a canonical userevent requiring feature_name', async () => {
    const { validateAnalyticsPayload } = await loadEvents();

    assert.throws(
        () => validateAnalyticsPayload({ event: 'userevent', trigger: 'userevent', event_type: 'event', event_name: 'issue_priority_action' }),
        /feature_name is required/
    );

    const payload = validateAnalyticsPayload({
        event: 'userevent',
        trigger: 'userevent',
        event_type: 'event',
        event_name: 'issue_priority_action',
        feature_name: 'eng_priority_changes',
        workflow_action: 'priority_change_submit',
        source_surface: 'planning',
        priority_bucket: 'high',
        result: 'success'
    });
    assert.equal(payload.event_name, 'issue_priority_action');
});

test('issue_priority_action accepts the eng priority transition enum params and rejects unsafe priority_bucket values', async () => {
    const { sanitizeAnalyticsParams } = await loadEvents();

    for (const workflowAction of ['priority_options_open', 'priority_change_submit', 'priority_change_result']) {
        assert.deepEqual(
            sanitizeAnalyticsParams({
                feature_name: 'eng_priority_changes',
                workflow_action: workflowAction,
                source_surface: 'catch_up'
            }, 'issue_priority_action'),
            {
                feature_name: 'eng_priority_changes',
                workflow_action: workflowAction,
                source_surface: 'catch_up'
            }
        );
    }

    for (const priorityBucket of ['highest', 'high', 'medium', 'low', 'lowest', 'other']) {
        assert.deepEqual(
            sanitizeAnalyticsParams({
                feature_name: 'eng_priority_changes',
                workflow_action: 'priority_change_submit',
                source_surface: 'planning',
                selected_count_bucket: '1_5',
                issue_type_mix: 'epics',
                priority_bucket: priorityBucket
            }, 'issue_priority_action'),
            {
                feature_name: 'eng_priority_changes',
                workflow_action: 'priority_change_submit',
                source_surface: 'planning',
                selected_count_bucket: '1_5',
                issue_type_mix: 'epics',
                priority_bucket: priorityBucket
            }
        );
    }

    for (const result of ['success', 'partial', 'failure', 'unknown']) {
        assert.deepEqual(
            sanitizeAnalyticsParams({
                feature_name: 'eng_priority_changes',
                workflow_action: 'priority_change_result',
                source_surface: 'planning',
                result
            }, 'issue_priority_action'),
            {
                feature_name: 'eng_priority_changes',
                workflow_action: 'priority_change_result',
                source_surface: 'planning',
                result
            }
        );
    }

    // priority_bucket must never carry a raw Jira priority id or name string.
    assert.throws(
        () => sanitizeAnalyticsParams({ feature_name: 'eng_priority_changes', priority_bucket: '3' }, 'issue_priority_action'),
        /unsafe analytics value/
    );
    assert.throws(
        () => sanitizeAnalyticsParams({ feature_name: 'eng_priority_changes', priority_bucket: 'Highest' }, 'issue_priority_action'),
        /unsafe analytics value/
    );
});

test('api_result accepts the jira_issue_priorities surface', async () => {
    const { initAnalytics, trackApiResult } = await loadAnalytics();
    resetDom();
    const pushed = [];
    global.window.dataLayer = capturingDataLayer(pushed);

    await initAnalytics({
        fetchContext: async () => ({ enabled: true, gtmContainerId: 'GTM-NZJW2CFN' })
    });
    trackApiResult('jira_issue_priorities', {
        featureName: 'eng_priority_changes',
        method: 'POST',
        status: 200,
        durationMs: 400
    });

    assert.equal(pushed.length, 1);
    assert.equal(pushed[0].api_surface, 'jira_issue_priorities');
    assert.equal(pushed[0].feature_name, 'eng_priority_changes');
});

test('api_result accepts jira_team_capacity with the existing bucketed API contract', async () => {
    const { initAnalytics, trackApiResult } = await loadAnalytics();
    resetDom();
    const pushed = [];
    global.window.dataLayer = capturingDataLayer(pushed);

    await initAnalytics({
        fetchContext: async () => ({ enabled: true, gtmContainerId: 'GTM-NZJW2CFN' })
    });
    trackApiResult('jira_team_capacity', {
        featureName: 'planning_capacity_edit',
        method: 'PATCH',
        status: 409,
        durationMs: 400,
    });

    assert.deepEqual(pushed, [{
        event: 'userevent',
        trigger: 'userevent',
        event_type: 'event',
        event_name: 'api_result',
        feature_name: 'planning_capacity_edit',
        api_surface: 'jira_team_capacity',
        method: 'PATCH',
        status_bucket: '4xx',
        result: 'failure',
        duration_bucket: 'under_1s',
        duration_ms: 400,
        cache_state: 'unknown',
    }]);
});

test('api_result attributes the My Team capacity write to my_team and keeps Planning\'s attribution (#311)', async () => {
    const { initAnalytics, trackApiResult } = await loadAnalytics();
    resetDom();
    const pushed = [];
    global.window.dataLayer = capturingDataLayer(pushed);
    await initAnalytics({ fetchContext: async () => ({ enabled: true, gtmContainerId: 'GTM-NZJW2CFN' }) });
    trackApiResult('jira_team_capacity', { featureName: 'my_team', method: 'PATCH', status: 200, durationMs: 400 });
    trackApiResult('jira_team_capacity', { featureName: 'planning_capacity_edit', method: 'PATCH', status: 200, durationMs: 400 });
    assert.deepEqual(pushed.map((item) => [item.event_name, item.feature_name, item.api_surface, item.result]), [
        ['api_result', 'my_team', 'jira_team_capacity', 'success'],
        ['api_result', 'planning_capacity_edit', 'jira_team_capacity', 'success'],
    ]);
    const hook = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'frontend', 'src', 'myTeam', 'useMyTeamCapacityWrite.js'), 'utf8');
    assert.match(hook, /\{ featureName: 'my_team' \}/);
});

test('api_result accepts planning_assignee_capacity with featureName planning_review (#323)', async () => {
    const { initAnalytics, trackApiResult } = await loadAnalytics();
    resetDom();
    const pushed = [];
    global.window.dataLayer = capturingDataLayer(pushed);

    await initAnalytics({
        fetchContext: async () => ({ enabled: true, gtmContainerId: 'GTM-NZJW2CFN' })
    });
    // Mirrors assigneeCapacityApi (document read/write and the Add assignee search). Guards the
    // allowlist entry: a missing API_SURFACES entry loses the event without any visible failure.
    trackApiResult('planning_assignee_capacity', {
        featureName: 'planning_review', method: 'PATCH', status: 200, durationMs: 400,
        teamId: 'private-team', sprintId: 'private-sprint', assigneeKey: 'private-account', query: 'private',
    });
    trackApiResult('planning_assignee_capacity', {
        featureName: 'planning_review', method: 'POST', status: 503, durationMs: 1250, cacheState: 'miss',
    });

    assert.deepEqual(pushed, [
        {
            event: 'userevent', trigger: 'userevent', event_type: 'event', event_name: 'api_result',
            feature_name: 'planning_review', api_surface: 'planning_assignee_capacity', method: 'PATCH',
            status_bucket: '2xx', result: 'success', duration_bucket: 'under_1s', duration_ms: 400, cache_state: 'unknown',
        },
        {
            event: 'userevent', trigger: 'userevent', event_type: 'event', event_name: 'api_result',
            feature_name: 'planning_review', api_surface: 'planning_assignee_capacity', method: 'POST',
            status_bucket: '5xx', result: 'failure', duration_bucket: '1_3s', duration_ms: 1250, cache_state: 'miss',
        },
    ]);
});

test('eng_board terminal api_result accepts only bounded scope and omits high-cardinality input', async () => {
    const { initAnalytics, trackApiResult } = await loadAnalytics();
    resetDom();
    const pushed = [];
    global.window.dataLayer = capturingDataLayer(pushed);
    await initAnalytics({
        fetchContext: async () => ({ enabled: true, gtmContainerId: 'GTM-NZJW2CFN' })
    });

    trackApiResult('eng_board', {
        featureName: 'eng_board', method: 'GET', status: 200, durationMs: 725,
        cacheState: 'miss', scopeType: 'all_work',
        departmentId: 'department-secret', generationId: 'generation-secret',
        issueKeys: ['SECRET-1'], jql: 'project = SECRET',
    });
    assert.deepEqual(pushed, [{
        event: 'userevent', trigger: 'userevent', event_type: 'event',
        event_name: 'api_result', feature_name: 'eng_board', api_surface: 'eng_board',
        method: 'GET', status_bucket: '2xx', result: 'success',
        duration_bucket: 'under_1s', duration_ms: 725, cache_state: 'miss',
        scope_type: 'all_work',
    }]);
    trackApiResult('eng_board', {
        featureName: 'eng_board', method: 'GET', status: 200, scopeType: 'component',
    });
    assert.equal(pushed[1].scope_type, 'component');
    trackApiResult('eng_board', { featureName: 'eng_board', method: 'GET', status: 200, scopeType: 'allocation' });
    assert.equal(pushed[2].scope_type, 'allocation');
    assert.throws(
        () => trackApiResult('eng_board', {
            featureName: 'eng_board', status: 200, scopeType: 'department-secret',
        }),
        /unsupported ENG Board scope type/,
    );
});

test('issue_priority_action pushes the eng priority transition contract through the dataLayer', async () => {
    const { initAnalytics, trackEvent } = await loadAnalytics();
    resetDom();
    const pushed = [];
    global.window.dataLayer = capturingDataLayer(pushed);

    await initAnalytics({
        fetchContext: async () => ({ enabled: true, gtmContainerId: 'GTM-NZJW2CFN' })
    });
    trackEvent('issue_priority_action', {
        feature_name: 'eng_priority_changes',
        workflow_action: 'priority_change_result',
        source_surface: 'planning',
        selected_count_bucket: '1_5',
        issue_type_mix: 'stories',
        priority_bucket: 'medium',
        result: 'success'
    });

    assert.equal(pushed.length, 1);
    assert.deepEqual(pushed[0], {
        event: 'userevent',
        trigger: 'userevent',
        event_type: 'event',
        event_name: 'issue_priority_action',
        feature_name: 'eng_priority_changes',
        workflow_action: 'priority_change_result',
        source_surface: 'planning',
        selected_count_bucket: '1_5',
        issue_type_mix: 'stories',
        priority_bucket: 'medium',
        result: 'success'
    });
});

test('issue_project_track_action is a canonical userevent requiring feature_name', async () => {
    const { validateAnalyticsPayload } = await loadEvents();

    assert.throws(
        () => validateAnalyticsPayload({ event: 'userevent', trigger: 'userevent', event_type: 'event', event_name: 'issue_project_track_action' }),
        /feature_name is required/
    );

    const payload = validateAnalyticsPayload({
        event: 'userevent',
        trigger: 'userevent',
        event_type: 'event',
        event_name: 'issue_project_track_action',
        feature_name: 'eng_project_track_changes',
        workflow_action: 'project_track_change_submit',
        source_surface: 'planning',
        value_state: 'committed',
        result: 'success'
    });
    assert.equal(payload.event_name, 'issue_project_track_action');
});

test('issue_project_track_action accepts the eng project track enum params and rejects unsafe value_state values', async () => {
    const { sanitizeAnalyticsParams } = await loadEvents();

    for (const workflowAction of ['project_track_options_open', 'project_track_change_submit', 'project_track_change_result']) {
        assert.deepEqual(
            sanitizeAnalyticsParams({
                feature_name: 'eng_project_track_changes',
                workflow_action: workflowAction,
                source_surface: 'catch_up'
            }, 'issue_project_track_action'),
            {
                feature_name: 'eng_project_track_changes',
                workflow_action: workflowAction,
                source_surface: 'catch_up'
            }
        );
    }

    for (const valueState of ['flexible', 'committed']) {
        assert.deepEqual(
            sanitizeAnalyticsParams({
                feature_name: 'eng_project_track_changes',
                workflow_action: 'project_track_change_submit',
                source_surface: 'planning',
                selected_count_bucket: '1_5',
                issue_type_mix: 'epics',
                value_state: valueState
            }, 'issue_project_track_action'),
            {
                feature_name: 'eng_project_track_changes',
                workflow_action: 'project_track_change_submit',
                source_surface: 'planning',
                selected_count_bucket: '1_5',
                issue_type_mix: 'epics',
                value_state: valueState
            }
        );
    }

    for (const result of ['success', 'partial', 'failure']) {
        assert.deepEqual(
            sanitizeAnalyticsParams({
                feature_name: 'eng_project_track_changes',
                workflow_action: 'project_track_change_result',
                source_surface: 'planning',
                result
            }, 'issue_project_track_action'),
            {
                feature_name: 'eng_project_track_changes',
                workflow_action: 'project_track_change_result',
                source_surface: 'planning',
                result
            }
        );
    }

    // value_state must never carry a raw Jira track id or an un-normalized string.
    assert.throws(
        () => sanitizeAnalyticsParams({ feature_name: 'eng_project_track_changes', value_state: 'Committed' }, 'issue_project_track_action'),
        /unsafe analytics value/
    );
    assert.throws(
        () => sanitizeAnalyticsParams({ feature_name: 'eng_project_track_changes', value_state: 'PROD-1' }, 'issue_project_track_action'),
        /unsafe analytics value/
    );
});

test('api_result accepts the jira_issue_project_track surface', async () => {
    const { initAnalytics, trackApiResult } = await loadAnalytics();
    resetDom();
    const pushed = [];
    global.window.dataLayer = capturingDataLayer(pushed);

    await initAnalytics({
        fetchContext: async () => ({ enabled: true, gtmContainerId: 'GTM-NZJW2CFN' })
    });
    trackApiResult('jira_issue_project_track', {
        featureName: 'eng_project_track_changes',
        method: 'POST',
        status: 200,
        durationMs: 400
    });

    assert.equal(pushed.length, 1);
    assert.equal(pushed[0].api_surface, 'jira_issue_project_track');
    assert.equal(pushed[0].feature_name, 'eng_project_track_changes');
});

test('issue_project_track_action pushes the eng project track contract through the dataLayer', async () => {
    const { initAnalytics, trackEvent } = await loadAnalytics();
    resetDom();
    const pushed = [];
    global.window.dataLayer = capturingDataLayer(pushed);

    await initAnalytics({
        fetchContext: async () => ({ enabled: true, gtmContainerId: 'GTM-NZJW2CFN' })
    });
    trackEvent('issue_project_track_action', {
        feature_name: 'eng_project_track_changes',
        workflow_action: 'project_track_change_result',
        source_surface: 'planning',
        selected_count_bucket: '1_5',
        issue_type_mix: 'epics',
        value_state: 'committed',
        result: 'success'
    });

    assert.equal(pushed.length, 1);
    assert.deepEqual(pushed[0], {
        event: 'userevent',
        trigger: 'userevent',
        event_type: 'event',
        event_name: 'issue_project_track_action',
        feature_name: 'eng_project_track_changes',
        workflow_action: 'project_track_change_result',
        source_surface: 'planning',
        selected_count_bucket: '1_5',
        issue_type_mix: 'epics',
        value_state: 'committed',
        result: 'success'
    });
});

test('api_result accepts the jira_issue_transitions surface', async () => {
    const { initAnalytics, trackApiResult } = await loadAnalytics();
    resetDom();
    const pushed = [];
    global.window.dataLayer = capturingDataLayer(pushed);

    await initAnalytics({
        fetchContext: async () => ({ enabled: true, gtmContainerId: 'GTM-NZJW2CFN' })
    });
    trackApiResult('jira_issue_transitions', {
        featureName: 'eng_status_transitions',
        method: 'POST',
        status: 200,
        durationMs: 400
    });

    assert.equal(pushed.length, 1);
    assert.equal(pushed[0].api_surface, 'jira_issue_transitions');
    assert.equal(pushed[0].feature_name, 'eng_status_transitions');
});

test('issue_status_action pushes the eng status transition contract through the dataLayer', async () => {
    const { initAnalytics, trackEvent } = await loadAnalytics();
    resetDom();
    const pushed = [];
    global.window.dataLayer = capturingDataLayer(pushed);

    await initAnalytics({
        fetchContext: async () => ({ enabled: true, gtmContainerId: 'GTM-NZJW2CFN' })
    });
    trackEvent('issue_status_action', {
        feature_name: 'eng_status_transitions',
        workflow_action: 'status_change_result',
        source_surface: 'planning',
        status_bucket: 'accepted',
        selected_count_bucket: '1_5',
        selected_sp_bucket: '1_5',
        issue_type_mix: 'mixed',
        result: 'partial'
    });

    assert.equal(pushed.length, 1);
    assert.deepEqual(pushed[0], {
        event: 'userevent',
        trigger: 'userevent',
        event_type: 'event',
        event_name: 'issue_status_action',
        feature_name: 'eng_status_transitions',
        workflow_action: 'status_change_result',
        source_surface: 'planning',
        status_bucket: 'accepted',
        selected_count_bucket: '1_5',
        selected_sp_bucket: '1_5',
        issue_type_mix: 'mixed',
        result: 'partial'
    });
});

test('external link helper emits bucketed Jira link events without raw URLs', async () => {
    const { initAnalytics, trackExternalLinkOpened } = await loadAnalytics();
    resetDom();
    const pushed = [];
    global.window.dataLayer = capturingDataLayer(pushed);

    await initAnalytics({
        fetchContext: async () => ({ enabled: true, gtmContainerId: 'GTM-NZJW2CFN' })
    });
    trackExternalLinkOpened({
        linkType: 'jira_issue_list',
        issueKind: 'story',
        issueCount: 12,
        sourceSurface: 'planning',
        result: 'success'
    });

    assert.equal(pushed.length, 1);
    assert.equal(pushed[0].event_name, 'external_link_opened');
    assert.equal(pushed[0].issue_count_bucket, '11_25');
    assert.equal('url' in pushed[0], false);
});

test('external link metadata builders use explicit safe metadata without hrefs', async () => {
    const {
        buildJiraBrowseLinkAnalytics,
        buildJiraIssueListLinkAnalytics,
        buildJiraHomeLinkAnalytics,
        buildJiraCreateLinkAnalytics,
    } = await loadExternalLinks();

    assert.deepEqual(
        buildJiraIssueListLinkAnalytics({
            issueKind: 'story',
            issueCount: 18,
            sourceSurface: 'planning',
        }),
        {
            linkType: 'jira_issue_list',
            issueKind: 'story',
            issueCount: 18,
            sourceSurface: 'planning',
            result: 'success',
        }
    );
    assert.deepEqual(
        buildJiraBrowseLinkAnalytics({
            issueKind: 'epic',
            sourceSurface: 'catch_up',
        }),
        {
            linkType: 'jira_issue_browse',
            issueKind: 'epic',
            sourceSurface: 'catch_up',
            result: 'success',
        }
    );
    assert.deepEqual(
        buildJiraBrowseLinkAnalytics({
            issueKind: 'epic',
            sourceSurface: 'planning',
            epicKey: 'SENSITIVE-123',
            teamName: 'Sensitive Team',
            sprintName: 'Sprint 42',
            href: 'https://jira.example/browse/SENSITIVE-123',
            reason: 'no_stories',
        }),
        {
            linkType: 'jira_issue_browse',
            issueKind: 'epic',
            sourceSurface: 'planning',
            result: 'success',
        }
    );
    assert.deepEqual(
        buildJiraCreateLinkAnalytics({
            issueKind: 'epic',
            sourceSurface: 'planning',
            epicKey: 'SENSITIVE-123',
            teamName: 'Sensitive Team',
            sprintName: 'Sprint 42',
            href: 'https://jira.example/secure/CreateIssueDetails!init.jspa?summary=Sensitive',
            summary: 'Sensitive',
        }),
        {
            linkType: 'jira_issue_create',
            issueKind: 'epic',
            sourceSurface: 'planning',
            result: 'success',
        }
    );
    assert.equal(buildJiraCreateLinkAnalytics({ issueKind: 'bogus' }).issueKind, 'story');
    assert.deepEqual(
        buildJiraHomeLinkAnalytics({
            linkType: 'jira_home_update',
            sourceSurface: 'epm',
        }),
        {
            linkType: 'jira_home_update',
            sourceSurface: 'epm',
            result: 'success',
        }
    );
});

test('api result helper emits explicit allowlisted API surfaces only', async () => {
    const { initAnalytics, trackApiResult } = await loadAnalytics();
    resetDom();
    const pushed = [];
    global.window.dataLayer = capturingDataLayer(pushed);

    await initAnalytics({
        fetchContext: async () => ({ enabled: true, gtmContainerId: 'GTM-NZJW2CFN' })
    });
    trackApiResult('epm_rollup', {
        featureName: 'epm',
        method: 'GET',
        status: 200,
        durationMs: 1250,
        cacheState: 'warm',
        epmTab: 'active',
        projectScope: 'single',
        subgoalScope: 'single'
    });
    assert.throws(
        () => trackApiResult('/api/epm/projects/ABC-123?jql=bad', { method: 'GET', status: 200 }),
        /unsupported api surface/
    );

    assert.equal(pushed.length, 1);
    assert.deepEqual(pushed[0], {
        event: 'userevent',
        trigger: 'userevent',
        event_type: 'event',
        event_name: 'api_result',
        feature_name: 'epm',
        api_surface: 'epm_rollup',
        method: 'GET',
        status_bucket: '2xx',
        result: 'success',
        duration_bucket: '1_3s',
        duration_ms: 1250,
        cache_state: 'warm',
        epm_tab: 'active',
        project_scope: 'single',
        subgoal_scope: 'single'
    });
});

test('api result helper emits eng_subtasks surface for story subtask loads', async () => {
    const { initAnalytics, trackApiResult } = await loadAnalytics();
    resetDom();
    const pushed = [];
    global.window.dataLayer = capturingDataLayer(pushed);

    await initAnalytics({
        fetchContext: async () => ({ enabled: true, gtmContainerId: 'GTM-NZJW2CFN' })
    });
    // Mirrors engApi.fetchStorySubtasks -> trackedFetch('eng_subtasks', ..., { featureName: 'eng' }).
    // Guards the allowlist entry: trackApiResult throws on unknown surfaces and
    // safelyTrackApiResult swallows that throw in production, so a missing
    // API_SURFACES entry loses the event without any visible failure.
    trackApiResult('eng_subtasks', {
        featureName: 'eng',
        method: 'GET',
        status: 200,
        durationMs: 1250,
        cacheState: 'hit'
    });

    assert.equal(pushed.length, 1);
    assert.deepEqual(pushed[0], {
        event: 'userevent',
        trigger: 'userevent',
        event_type: 'event',
        event_name: 'api_result',
        feature_name: 'eng',
        api_surface: 'eng_subtasks',
        method: 'GET',
        status_bucket: '2xx',
        result: 'success',
        duration_bucket: '1_3s',
        duration_ms: 1250,
        cache_state: 'hit'
    });
});

test('api result helper emits only bounded Story readiness success and failure metadata', async () => {
    const { initAnalytics, trackApiResult } = await loadAnalytics();
    resetDom();
    const pushed = [];
    global.window.dataLayer = capturingDataLayer(pushed);

    await initAnalytics({
        fetchContext: async () => ({ enabled: true, gtmContainerId: 'GTM-NZJW2CFN' })
    });
    trackApiResult('eng_story_readiness', {
        featureName: 'eng', method: 'GET', status: 200, durationMs: 1250, cacheState: 'hit',
        groupId: 'private-group', sprintName: 'Private Sprint', epicKey: 'PRIVATE-1',
        jiraUrl: 'https://private.invalid', jql: 'project = PRIVATE', reason: 'no_stories',
    });
    trackApiResult('eng_story_readiness', {
        featureName: 'eng', method: 'GET', status: 502, durationMs: 400, cacheState: 'miss',
        teamName: 'Private Team', labels: ['private-label'],
    });

    assert.deepEqual(pushed, [
        {
            event: 'userevent', trigger: 'userevent', event_type: 'event', event_name: 'api_result',
            feature_name: 'eng', api_surface: 'eng_story_readiness', method: 'GET',
            status_bucket: '2xx', result: 'success', duration_bucket: '1_3s', duration_ms: 1250, cache_state: 'hit',
        },
        {
            event: 'userevent', trigger: 'userevent', event_type: 'event', event_name: 'api_result',
            feature_name: 'eng', api_surface: 'eng_story_readiness', method: 'GET',
            status_bucket: '5xx', result: 'failure', duration_bucket: 'under_1s', duration_ms: 400, cache_state: 'miss',
        },
    ]);
});

test('api result helper emits eng_issue_description and board_config_statuses surfaces', async () => {
    const { initAnalytics, trackApiResult } = await loadAnalytics();
    resetDom();
    const pushed = [];
    global.window.dataLayer = capturingDataLayer(pushed);

    await initAnalytics({
        fetchContext: async () => ({ enabled: true, gtmContainerId: 'GTM-NZJW2CFN' })
    });
    // Mirrors boardConfigApi.fetchEpicDescription/fetchBoardStatuses. Guards the
    // allowlist entries the same way the eng_subtasks case above does: a missing
    // API_SURFACES entry loses the event without any visible failure.
    trackApiResult('eng_issue_description', {
        featureName: 'eng_epic_description',
        method: 'GET',
        status: 200,
        durationMs: 400,
        cacheState: 'miss'
    });
    trackApiResult('board_config_statuses', {
        featureName: 'group_board_composer',
        method: 'GET',
        status: 200,
        durationMs: 150,
        cacheState: 'miss'
    });

    assert.equal(pushed.length, 2);
    assert.equal(pushed[0].api_surface, 'eng_issue_description');
    assert.equal(pushed[0].feature_name, 'eng_epic_description');
    assert.equal(pushed[1].api_surface, 'board_config_statuses');
    assert.equal(pushed[1].feature_name, 'group_board_composer');
});

test('tracked fetch does not let analytics validation failures affect API fetch', async () => {
    const { trackedFetch } = await loadHttp();
    resetDom();
    global.fetch = async () => ({
        ok: true,
        status: 200,
        headers: { get: () => '' },
        json: async () => ({ ok: true })
    });

    const response = await trackedFetch('/api/raw', '/api/test');

    assert.equal(response.status, 200);
    delete global.fetch;
});

test('tracked fetch suppresses intended abort telemetry but retains network failures', async () => {
    const { trackedFetch } = await loadHttp();
    const analytics = await loadAnalytics();
    const { initAnalytics } = analytics;
    resetDom();
    globalThis.JepAnalytics = analytics;
    const pushed = [];
    global.window.dataLayer = capturingDataLayer(pushed);
    await initAnalytics({
        fetchContext: async () => ({ enabled: true, gtmContainerId: 'GTM-NZJW2CFN' })
    });

    global.fetch = async () => {
        const error = new Error('scope cancelled');
        error.name = 'AbortError';
        throw error;
    };
    await assert.rejects(
        () => trackedFetch('jira_team_capacity', '/api/capacity', {}, {
            featureName: 'planning_capacity_edit',
            suppressAbortResult: true,
        }),
        { name: 'AbortError' },
    );
    assert.deepEqual(pushed, []);

    global.fetch = async () => { throw new Error('network unavailable'); };
    await assert.rejects(
        () => trackedFetch('jira_team_capacity', '/api/capacity', {}, {
            featureName: 'planning_capacity_edit',
            suppressAbortResult: true,
        }),
        /network unavailable/,
    );
    assert.equal(pushed.length, 1);
    assert.equal(pushed[0].event_name, 'api_result');
    assert.equal(pushed[0].status_bucket, '0');
    assert.equal(pushed[0].result, 'failure');
    delete global.fetch;
    delete globalThis.JepAnalytics;
});

async function loadDashboardAnalytics() {
    return import('../frontend/src/analytics/dashboardAnalytics.js');
}

test('issue field edit analytics builder emits only the fixed bounded contract', async () => {
    const { buildIssueFieldEditAnalyticsParams } = await loadDashboardAnalytics();

    assert.deepEqual(
        buildIssueFieldEditAnalyticsParams('open', {
            fieldName: 'assignee', issueKind: 'story', sourceSurface: 'catch_up',
            query: 'Ada', accountId: 'secret-account', issueKey: 'DEMO-1',
        }),
        {
            feature_name: 'eng_issue_field_edits', workflow_action: 'open',
            field_name: 'assignee', issue_kind: 'story', source_surface: 'catch_up',
        },
    );
    assert.deepEqual(
        buildIssueFieldEditAnalyticsParams('result', {
            fieldName: 'delivery_owner', issueKind: 'epic', sourceSurface: 'board', result: 'unknown',
            displayName: 'Private Name', email: 'private@example.test', fieldId: 'customfield_123',
            storyPoints: 8, error: 'raw Jira error',
        }),
        {
            feature_name: 'eng_issue_field_edits', workflow_action: 'result',
            field_name: 'delivery_owner', issue_kind: 'epic', source_surface: 'board', result: 'unknown',
        },
    );
    assert.equal(buildIssueFieldEditAnalyticsParams('open', {
        fieldName: 'assignee', issueKind: 'objective', sourceSurface: 'catch_up',
    }).issue_kind, 'objective');
    assert.equal(Object.keys(buildIssueFieldEditAnalyticsParams('submit', {
        fieldName: 'story_points', issueKind: 'story', sourceSurface: 'planning', result: 'failure',
    })).length, 5);

    // #311: the My Team attention row edits Story Points in place (surface `my_team`); nothing else is edited there.
    assert.deepEqual(buildIssueFieldEditAnalyticsParams('result', {
        fieldName: 'story_points', issueKind: 'epic', sourceSurface: 'my_team', result: 'success', issueKey: 'DEMO-1', teamName: 'Private Team', storyPoints: 5,
    }), {
        feature_name: 'eng_issue_field_edits', workflow_action: 'result', field_name: 'story_points', issue_kind: 'epic', source_surface: 'my_team', result: 'success',
    });
    // The Unassigned People ticket is assigned in place (surface `my_team`, field assignee); no other field is edited there.
    assert.deepEqual(buildIssueFieldEditAnalyticsParams('open', { fieldName: 'assignee', issueKind: 'epic', sourceSurface: 'my_team', issueKey: 'DEMO-1' }), {
        feature_name: 'eng_issue_field_edits', workflow_action: 'open', field_name: 'assignee', issue_kind: 'epic', source_surface: 'my_team',
    });
    for (const invalid of [
        ['open', { fieldName: 'team', issueKind: 'epic', sourceSurface: 'my_team' }],
        ['cancel', { fieldName: 'assignee', issueKind: 'story', sourceSurface: 'catch_up' }],
        ['open', { fieldName: 'raw_field', issueKind: 'story', sourceSurface: 'catch_up' }],
        ['open', { fieldName: 'assignee', issueKind: 'subtask', sourceSurface: 'catch_up' }],
        ['open', { fieldName: 'assignee', issueKind: 'deliverable', sourceSurface: 'board' }],
        ['open', { fieldName: 'assignee', issueKind: 'story', sourceSurface: 'scenario' }],
        ['result', { fieldName: 'assignee', issueKind: 'story', sourceSurface: 'board', result: 'partial' }],
        ['result', { fieldName: 'assignee', issueKind: 'story', sourceSurface: 'board' }],
    ]) {
        assert.equal(buildIssueFieldEditAnalyticsParams(invalid[0], invalid[1]), null);
    }
});

test('Sprint field analytics use the Board surface and omit the Sprint value', async () => {
    const { buildIssueFieldEditAnalyticsParams } = await loadDashboardAnalytics();
    const edit = { fieldName: 'sprint', issueKind: 'story', sourceSurface: 'board', result: 'success', sprintId: 123 };
    assert.deepEqual(buildIssueFieldEditAnalyticsParams('result', edit), {
        feature_name: 'eng_issue_field_edits', workflow_action: 'result', field_name: 'sprint',
        issue_kind: 'story', source_surface: 'board', result: 'success',
    });
    assert.equal(buildIssueFieldEditAnalyticsParams('open', { ...edit, sourceSurface: 'planning' }), null);
});

test('issue field edit action is a canonical userevent with an allowlisted field_name', async () => {
    const { sanitizeAnalyticsParams, validateAnalyticsPayload } = await loadEvents();
    const clean = sanitizeAnalyticsParams({
        feature_name: 'eng_issue_field_edits', workflow_action: 'result',
        field_name: 'story_points', issue_kind: 'story', source_surface: 'planning', result: 'unchanged',
    }, 'issue_field_edit_action');
    assert.deepEqual(clean, {
        feature_name: 'eng_issue_field_edits', workflow_action: 'result',
        field_name: 'story_points', issue_kind: 'story', source_surface: 'planning', result: 'unchanged',
    });
    assert.equal(validateAnalyticsPayload({
        event: 'userevent', trigger: 'userevent', event_type: 'event',
        event_name: 'issue_field_edit_action', ...clean,
    }).event_name, 'issue_field_edit_action');
});

test('epic_refresh_action validates and carries only allowlisted params', async () => {
    const { validateAnalyticsPayload } = await loadEvents();
    const payload = {
        event: 'userevent', trigger: 'userevent', event_type: 'event', event_name: 'epic_refresh_action',
        feature_name: 'epic_refresh', workflow_action: 'refresh_result', source_surface: 'catch_up',
        result: 'changed', issue_count_bucket: '1_5',
    };
    assert.doesNotThrow(() => validateAnalyticsPayload(payload));
    assert.throws(() => validateAnalyticsPayload({ ...payload, epic_key: 'EPIC-1' }), /unsupported analytics parameter/);
});

test('buildEpicRefreshAnalyticsParams buckets counts and never includes keys', async () => {
    const { buildEpicRefreshAnalyticsParams } = await loadDashboardAnalytics();
    assert.deepEqual(
        buildEpicRefreshAnalyticsParams({ result: 'changed', sourceSurface: 'planning', changedCount: 7 }),
        { feature_name: 'epic_refresh', workflow_action: 'refresh_result', source_surface: 'planning', result: 'changed', issue_count_bucket: '6_10' },
    );
    assert.equal(buildEpicRefreshAnalyticsParams({ result: 'unchanged', sourceSurface: 'catch_up', changedCount: 0 }).issue_count_bucket, '0');
});

test('epic refresh workflow helper emits only the fixed bounded payload', async () => {
    const events = [];
    const { trackEpicRefreshAction } = await loadDashboardAnalyticsWithRecorder(events);

    trackEpicRefreshAction({ result: 'changed', sourceSurface: 'catch_up', changedCount: 3, epicKey: 'EPIC-1', issueKeys: ['A-1'] });

    assert.deepEqual(events, [
        { eventName: 'epic_refresh_action', payload: {
            feature_name: 'epic_refresh', workflow_action: 'refresh_result', source_surface: 'catch_up',
            result: 'changed', issue_count_bucket: '3',
        } },
    ]);
});

test('api_result accepts jira_issue_field_edits without raw field-edit data', async () => {
    const { initAnalytics, trackApiResult } = await loadAnalytics();
    resetDom();
    const pushed = [];
    global.window.dataLayer = capturingDataLayer(pushed);
    await initAnalytics({ fetchContext: async () => ({ enabled: true }) });

    trackApiResult('jira_issue_field_edits', {
        featureName: 'eng_issue_field_edits', method: 'POST', status: 409, durationMs: 420,
        query: 'Private Person', accountId: 'secret', issueKey: 'DEMO-1',
        fieldId: 'customfield_123', storyPoints: 8, error: 'raw Jira error',
    });

    assert.deepEqual(pushed[0], {
        event: 'userevent', trigger: 'userevent', event_type: 'event', event_name: 'api_result',
        feature_name: 'eng_issue_field_edits', api_surface: 'jira_issue_field_edits', method: 'POST',
        status_bucket: '4xx', result: 'failure', duration_bucket: 'under_1s', duration_ms: 420,
        cache_state: 'unknown',
    });
    assert.ok(Object.keys(pushed[0]).length <= 25);
});

test('board small-screen support builder emits only the fixed bounded contract', async () => {
    const { buildBoardSmallScreenSupportParams } = await loadDashboardAnalytics();

    for (const reason of ['short', 'narrow', 'touch']) {
        assert.deepEqual(buildBoardSmallScreenSupportParams(reason), {
            feature_name: 'eng_board',
            workflow_action: 'small_screen_support_request',
            reason,
            source_surface: 'board',
        });
    }
    for (const invalid of ['wide', '760', 760, '', null, undefined, 'short screen']) {
        assert.equal(buildBoardSmallScreenSupportParams(invalid), null);
    }
});

test('board_action is a canonical userevent whose reason accepts only its enum', async () => {
    const { sanitizeAnalyticsParams, validateAnalyticsPayload } = await loadEvents();
    const params = {
        feature_name: 'eng_board', workflow_action: 'small_screen_support_request',
        reason: 'touch', source_surface: 'board',
    };
    assert.deepEqual(sanitizeAnalyticsParams(params, 'board_action'), params);
    assert.equal(validateAnalyticsPayload({
        event: 'userevent', trigger: 'userevent', event_type: 'event', event_name: 'board_action', ...params,
    }).event_name, 'board_action');
    for (const reason of ['wide', 'viewport_1280', 'short_screen']) {
        assert.throws(() => sanitizeAnalyticsParams({ ...params, reason }, 'board_action'), /reason/);
    }
});

test('board small-screen support request pushes one fixed userevent through the dataLayer', async () => {
    const { initAnalytics } = await loadAnalytics();
    const { trackBoardSmallScreenSupportRequest } = await loadDashboardAnalytics();
    resetDom();
    const pushed = [];
    global.window.dataLayer = capturingDataLayer(pushed);
    await initAnalytics({ fetchContext: async () => ({ enabled: true }) });

    trackBoardSmallScreenSupportRequest('narrow');
    trackBoardSmallScreenSupportRequest('wide');

    assert.deepEqual(pushed, [{
        event: 'userevent', trigger: 'userevent', event_type: 'event', event_name: 'board_action',
        feature_name: 'eng_board', workflow_action: 'small_screen_support_request',
        reason: 'narrow', source_surface: 'board',
    }]);
});

async function loadDashboardAnalyticsWithRecorder(events) {
    const sourcePath = path.join(__dirname, '..', 'frontend', 'src', 'analytics', 'dashboardAnalytics.js');
    const source = fs.readFileSync(sourcePath, 'utf8')
        .replace("import * as JepAnalytics from './analytics.js';", '')
        .replace('export const bucketCount = JepAnalytics.bucketCount;', 'const bucketCount = JepAnalytics.bucketCount;')
        .replaceAll('export function ', 'function ');
    const module = new Function('JepAnalytics', `${source}; return { useDashboardAnalytics };`)({
        bucketCount: (value) => String(value),
        initAnalytics: async () => ({ enabled: false }),
        trackEvent: (eventName, payload) => events.push({ eventName, payload }),
        trackApiResult: () => {},
        trackPageview: () => {},
    });
    const React = {
        useCallback: (callback) => callback,
        useEffect: () => {},
        useRef: (current) => ({ current }),
        useState: (initial) => [initial, () => {}],
    };
    return module.useDashboardAnalytics(React, {
        authMode: 'oauth', selectedView: 'eng', showPlanning: true,
        showStats: false, scenarioSurfaceActive: false, showBoard: false, serverConnectionError: '',
    });
}

test('planning capacity workflow helper emits only fixed allowlisted payloads', async () => {
    const events = [];
    const { trackPlanningCapacityAction } = await loadDashboardAnalyticsWithRecorder(events);

    trackPlanningCapacityAction('capacity_edit_open', { result: 'failure', issueKey: 'CAP-1' });
    trackPlanningCapacityAction('capacity_change_submit', { teamName: 'Team Alpha' });
    trackPlanningCapacityAction('capacity_change_result', { result: 'success', sprintName: 'Sprint Alpha' });
    trackPlanningCapacityAction('capacity_change_result', { result: 'failure', jiraUrl: 'https://example.invalid/browse/CAP-1' });
    trackPlanningCapacityAction('capacity_change_result', { result: 'conflict', expectedCapacity: 8 });
    trackPlanningCapacityAction('capacity_change_result', { result: 'invalid' });
    trackPlanningCapacityAction('capacity_reconcile_push', { result: 'success', issueKey: 'CAP-1', capacity: 14 });
    trackPlanningCapacityAction('capacity_reconcile_push', { result: 'failure', teamName: 'Team Alpha' });
    trackPlanningCapacityAction('capacity_reconcile_push', { result: 'conflict', currentCapacity: 20 });
    trackPlanningCapacityAction('capacity_reconcile_push', { result: 'already_current' });
    trackPlanningCapacityAction('unknown_action', { result: 'failure' });

    assert.deepEqual(events, [
        { eventName: 'planning_action', payload: { feature_name: 'planning_capacity_edit', workflow_action: 'capacity_edit_open', source_surface: 'planning' } },
        { eventName: 'planning_action', payload: { feature_name: 'planning_capacity_edit', workflow_action: 'capacity_change_submit', source_surface: 'planning' } },
        { eventName: 'planning_action', payload: { feature_name: 'planning_capacity_edit', workflow_action: 'capacity_change_result', source_surface: 'planning', result: 'success' } },
        { eventName: 'planning_action', payload: { feature_name: 'planning_capacity_edit', workflow_action: 'capacity_change_result', source_surface: 'planning', result: 'failure' } },
        { eventName: 'planning_action', payload: { feature_name: 'planning_capacity_edit', workflow_action: 'capacity_change_result', source_surface: 'planning', result: 'conflict' } },
        { eventName: 'planning_action', payload: { feature_name: 'planning_capacity_edit', workflow_action: 'capacity_change_result', source_surface: 'planning' } },
        { eventName: 'planning_action', payload: { feature_name: 'planning_capacity_edit', workflow_action: 'capacity_reconcile_push', source_surface: 'planning', result: 'success' } },
        { eventName: 'planning_action', payload: { feature_name: 'planning_capacity_edit', workflow_action: 'capacity_reconcile_push', source_surface: 'planning', result: 'failure' } },
        { eventName: 'planning_action', payload: { feature_name: 'planning_capacity_edit', workflow_action: 'capacity_reconcile_push', source_surface: 'planning', result: 'conflict' } },
        { eventName: 'planning_action', payload: { feature_name: 'planning_capacity_edit', workflow_action: 'capacity_reconcile_push', source_surface: 'planning' } },
    ]);
});

test('issue field edit workflow helper drops invalid enums and raw incidental state', async () => {
    const events = [];
    const { trackIssueFieldEditAction } = await loadDashboardAnalyticsWithRecorder(events);

    trackIssueFieldEditAction('open', {
        fieldName: 'assignee', issueKind: 'story', sourceSurface: 'catch_up', query: 'Ada', issueKey: 'DEMO-1',
    });
    trackIssueFieldEditAction('submit', {
        fieldName: 'story_points', issueKind: 'story', sourceSurface: 'planning', result: 'failure', storyPoints: 8,
    });
    trackIssueFieldEditAction('result', {
        fieldName: 'delivery_owner', issueKind: 'epic', sourceSurface: 'board', result: 'conflict',
        accountId: 'secret', displayName: 'Private Name', email: 'private@example.test', fieldId: 'customfield_123', error: 'raw',
    });
    trackIssueFieldEditAction('cancel', { fieldName: 'assignee', issueKind: 'story', sourceSurface: 'catch_up' });
    trackIssueFieldEditAction('result', { fieldName: 'assignee', issueKind: 'story', sourceSurface: 'board', result: 'partial' });

    assert.deepEqual(events, [
        { eventName: 'issue_field_edit_action', payload: {
            feature_name: 'eng_issue_field_edits', workflow_action: 'open', field_name: 'assignee',
            issue_kind: 'story', source_surface: 'catch_up',
        } },
        { eventName: 'issue_field_edit_action', payload: {
            feature_name: 'eng_issue_field_edits', workflow_action: 'submit', field_name: 'story_points',
            issue_kind: 'story', source_surface: 'planning',
        } },
        { eventName: 'issue_field_edit_action', payload: {
            feature_name: 'eng_issue_field_edits', workflow_action: 'result', field_name: 'delivery_owner',
            issue_kind: 'epic', source_surface: 'board', result: 'conflict',
        } },
    ]);
});

test('buildSortChangedParams produces correct ENG sort payload with source_surface=eng', async () => {
    const { buildSortChangedParams } = await loadDashboardAnalytics();
    const { sanitizeAnalyticsParams } = await loadEvents();

    // ENG call site: trackSortChanged('eng_epics', value, { feature_name: 'eng', source_surface: 'eng' })
    const payload = buildSortChangedParams('eng_epics', 'track-committed', { feature_name: 'eng', source_surface: 'eng' });
    assert.deepEqual(payload, {
        feature_name: 'eng',
        sort_scope: 'eng_epics',
        sort_key: 'track_committed',
        source_surface: 'eng',
    });

    // sanitize must keep all ENG values and strip no required fields
    assert.deepEqual(
        sanitizeAnalyticsParams(payload, 'sort_changed'),
        {
            feature_name: 'eng',
            sort_scope: 'eng_epics',
            sort_key: 'track_committed',
            source_surface: 'eng',
        }
    );
});

test('buildSortChangedParams defaults to epm surface for EPM callers', async () => {
    const { buildSortChangedParams } = await loadDashboardAnalytics();

    const payload = buildSortChangedParams('projects', 'updated-desc');
    assert.deepEqual(payload, {
        feature_name: 'epm',
        sort_scope: 'projects',
        sort_key: 'updated_desc',
        source_surface: 'epm',
    });
});

test('sort_changed rejects raw hyphenated sort keys that bypass analyticsToken', async () => {
    const { sanitizeAnalyticsParams } = await loadEvents();

    // Raw hyphenated sort values (pre-analyticsToken) are rejected as unsafe
    assert.throws(
        () => sanitizeAnalyticsParams({ feature_name: 'eng', sort_scope: 'eng_epics', sort_key: 'track-committed', source_surface: 'eng' }, 'sort_changed'),
        /unsafe analytics value/
    );
});

test('Planning review analytics excludes every custom column and issue value', async () => {
    const { buildPlanningReviewAnalyticsParams, buildIssueFieldEditAnalyticsParams } = await loadDashboardAnalytics();
    const params = buildPlanningReviewAnalyticsParams('column_add', { columnId: 'private-id', label: 'Private review label', value: '50', issueKey: 'DEMO-1' });
    assert.deepEqual(params, { feature_name: 'planning_review', source_surface: 'planning', workflow_action: 'column_add' });
    assert.equal(buildPlanningReviewAnalyticsParams('Private label'), null);
    for(const action of ['review_options_opened','refresh_review','layout_table','layout_list']) assert.equal(buildPlanningReviewAnalyticsParams(action), null, `${action} was retired with its control`);
    for(const action of ['panel_expanded','panel_collapsed']) assert.deepEqual(buildPlanningReviewAnalyticsParams(action,{teamName:'Private team'}), {feature_name:'planning_review',source_surface:'planning',workflow_action:action});
    assert.deepEqual(buildPlanningReviewAnalyticsParams('save_result', { result: 'conflict' }), { feature_name: 'planning_review', source_surface: 'planning', workflow_action: 'save_result', result: 'conflict' });
    for (const result of ['success', 'failure', 'conflict', 'unknown']) {
        const saved = buildPlanningReviewAnalyticsParams('save_review', { result, operationId: 'private-operation', issueId: 'private-issue', value: 'private-value' });
        assert.deepEqual(saved, { feature_name: 'planning_review', source_surface: 'planning', workflow_action: 'save_review', result });
    }
    assert.deepEqual(buildPlanningReviewAnalyticsParams('save_review', { result: 'private-error-message' }), { feature_name: 'planning_review', source_surface: 'planning', workflow_action: 'save_review' });
    for (const fieldName of ['summary', 'team']) {
        assert.equal(buildIssueFieldEditAnalyticsParams('open', { fieldName, issueKind: 'story', sourceSurface: 'catch_up' }), null);
        assert.equal(buildIssueFieldEditAnalyticsParams('open', { fieldName, issueKind: 'epic', sourceSurface: 'planning' }).feature_name, 'planning_review');
    }
});

test('share_view_action is a canonical userevent whose params accept only their fixed tokens', async () => {
    const { sanitizeAnalyticsParams, validateAnalyticsPayload } = await loadEvents();
    for (const [workflowAction, results] of [['copy_link', ['success', 'failure']], ['apply_link', ['success', 'partial', 'rejected']]]) {
        for (const result of results) {
            for (const sourceSurface of ['catch_up', 'planning', 'board', 'statistics']) {
                const params = { feature_name: 'share_view', workflow_action: workflowAction, result, source_surface: sourceSurface };
                assert.deepEqual(sanitizeAnalyticsParams(params, 'share_view_action'), params);
                assert.equal(validateAnalyticsPayload({
                    event: 'userevent', trigger: 'userevent', event_type: 'event', event_name: 'share_view_action', ...params,
                }).event_name, 'share_view_action');
            }
        }
    }
    assert.throws(
        () => validateAnalyticsPayload({ event: 'userevent', trigger: 'userevent', event_type: 'event', event_name: 'share_view_action' }),
        /feature_name is required/
    );
    // A link, id, key or name can never ride in any of the three free-valued params.
    const base = { feature_name: 'share_view', workflow_action: 'copy_link', result: 'success', source_surface: 'catch_up' };
    for (const value of ['http://localhost:5050/?v=1&mode=catch-up', '?v=1&group=dept%2Fa', 'v=1&sprint=4182', 'PROJ-123', 'Team Alpha', 'dept/a']) {
        for (const name of ['workflow_action', 'result', 'source_surface']) {
            assert.throws(
                () => sanitizeAnalyticsParams({ ...base, [name]: value }, 'share_view_action'),
                /unsafe analytics value/,
                `${name} must reject ${value}`
            );
        }
    }
    for (const forbiddenKey of ['url', 'group', 'sprint', 'teams', 'find', 'query', 'link_url', 'page_location']) {
        assert.throws(() => sanitizeAnalyticsParams({ ...base, [forbiddenKey]: 'catch_up' }, 'share_view_action'), /unsupported analytics parameter/);
    }
});

test('share view analytics builder emits only the fixed bounded contract', async () => {
    const { buildShareViewActionParams } = await loadDashboardAnalytics();
    const hostile = {
        url: 'https://example.invalid/?v=1&group=dept%2Fa&find=secret', groupId: 'dept/a', sprintId: '4182',
        teamNames: ['Alpha Team'], find: 'secret', issueKey: 'PROJ-1', categories: ['teams', 'filters'], dropped: ['find'],
    };
    assert.deepEqual(buildShareViewActionParams({ workflowAction: 'copy_link', result: 'success', sourceSurface: 'catch_up', ...hostile }), {
        feature_name: 'share_view', workflow_action: 'copy_link', result: 'success', source_surface: 'catch_up',
    });
    assert.deepEqual(buildShareViewActionParams({ workflowAction: 'apply_link', result: 'partial', sourceSurface: 'statistics', ...hostile }), {
        feature_name: 'share_view', workflow_action: 'apply_link', result: 'partial', source_surface: 'statistics',
    });
    for (const [workflowAction, results] of [['copy_link', ['success', 'failure']], ['apply_link', ['success', 'partial', 'rejected']]]) {
        for (const result of results) {
            for (const sourceSurface of ['catch_up', 'planning', 'board', 'statistics']) {
                assert.equal(buildShareViewActionParams({ workflowAction, result, sourceSurface })?.result, result);
            }
        }
    }
    for (const invalid of [
        { workflowAction: 'copy_link', result: 'partial', sourceSurface: 'board' },
        { workflowAction: 'copy_link', result: 'rejected', sourceSurface: 'board' },
        { workflowAction: 'apply_link', result: 'failure', sourceSurface: 'board' },
        { workflowAction: 'share', result: 'success', sourceSurface: 'board' },
        { workflowAction: '__proto__', result: 'success', sourceSurface: 'board' },
        { workflowAction: 'copy_link', result: 'success', sourceSurface: 'epm' },
        { workflowAction: 'copy_link', result: 'success', sourceSurface: 'scenario' },
        { workflowAction: 'copy_link', result: 'success', sourceSurface: 'stats' },
        { workflowAction: 'copy_link', result: 'success', sourceSurface: 'https://example.invalid/' },
        { workflowAction: 'copy_link', result: 'success' },
        { result: 'success', sourceSurface: 'board' },
        {},
        undefined,
    ]) {
        assert.equal(buildShareViewActionParams(invalid), null, JSON.stringify(invalid));
    }
});

test('share view action pushes one fixed userevent through the dataLayer and drops anything off-enum', async () => {
    const { initAnalytics } = await loadAnalytics();
    const { trackShareViewAction } = await loadDashboardAnalytics();
    resetDom();
    const pushed = [];
    global.window.dataLayer = { push: entry => pushed.push(entry) };
    await initAnalytics({ fetchContext: async () => ({ enabled: true }) });

    trackShareViewAction({ workflowAction: 'copy_link', result: 'failure', sourceSurface: 'board', url: 'https://example.invalid/?v=1&find=secret' });
    trackShareViewAction({ workflowAction: 'apply_link', result: 'failure', sourceSurface: 'board' });
    trackShareViewAction({ workflowAction: 'apply_link', result: 'partial', sourceSurface: 'epm' });

    // Sparse parameters are cleared explicitly (undefined or null), so compare the keys that carry a value.
    const defined = entry => Object.fromEntries(Object.entries(entry).filter(([, value]) => value !== undefined && value !== null));
    assert.deepEqual(pushed.map(defined), [{
        event: 'userevent', trigger: 'userevent', event_type: 'event', event_name: 'share_view_action',
        feature_name: 'share_view', workflow_action: 'copy_link', result: 'failure', source_surface: 'board',
    }]);
});

test('useDashboardAnalytics exposes analyticsReady and trackShareViewAction; events sent before it flips are dropped', async () => {
    const { createRuntime } = require('./react_hook_harness');
    const { useDashboardAnalytics } = await loadDashboardAnalytics();
    for (const enabled of [true, false]) {
        resetDom();
        const pushed = [];
        global.window.dataLayer = { push: entry => pushed.push(entry) };
        let releaseContext;
        global.fetch = () => new Promise((resolve) => {
            releaseContext = () => resolve({ ok: true, json: async () => ({ enabled }) });
        });
        const runtime = createRuntime();
        const props = { authMode: 'oauth', selectedView: 'eng', showPlanning: false, showStats: false, scenarioSurfaceActive: false, showBoard: false, serverConnectionError: '' };
        const render = () => {
            runtime.begin();
            const result = useDashboardAnalytics(runtime.react, props);
            runtime.commit();
            return result;
        };
        const shareEvents = () => pushed.filter(entry => entry.event_name === 'share_view_action');
        const outcome = { workflowAction: 'apply_link', result: 'success', sourceSurface: 'catch_up' };

        let hook = render();
        assert.equal(hook.analyticsReady, false);
        assert.equal(typeof hook.trackShareViewAction, 'function');
        hook.trackShareViewAction(outcome);
        assert.equal(shareEvents().length, 0, 'before the analytics context resolves the dataLayer drops the event');

        releaseContext();
        await new Promise(resolve => setTimeout(resolve, 0));
        hook = render();
        assert.equal(hook.analyticsReady, true, 'ready flips once initAnalytics has settled');
        hook.trackShareViewAction(outcome);
        // Ready is not enabled: GA4_ENABLED=false still drops by design.
        assert.equal(shareEvents().length, enabled ? 1 : 0);
        runtime.unmount();
        delete global.fetch;
    }
});

test('dashboard pageviews name each visible ENG mode and subview once', async () => {
    const { createRuntime } = require('./react_hook_harness');
    const { useDashboardAnalytics } = await loadDashboardAnalytics();
    resetDom();
    const pushed = [];
    global.window.dataLayer = capturingDataLayer(pushed);
    global.fetch = async () => ({ ok: true, json: async () => ({ enabled: true }) });
    const runtime = createRuntime();
    let props = { authMode: 'basic', selectedView: 'eng', showPlanning: false, showStats: false, showBoard: false, statsView: 'teams', serverConnectionError: '' };
    const render = (changes = {}) => {
        props = { ...props, ...changes };
        runtime.begin();
        useDashboardAnalytics(runtime.react, props);
        runtime.commit();
    };
    const views = () => pushed.filter(entry => entry.event === 'pageview');
    try {
        render();
        assert.equal(views().length, 0, 'initialization must finish before the first view');
        await new Promise(resolve => setTimeout(resolve, 0));
        render();
        render();
        render({ statsView: 'cohort' });
        assert.deepEqual(views().map(entry => entry.page_name), ['eng/catch_up'], 'hidden subviews and rerenders do not count');

        // Planning is the table only (#323): a stale saved List layout is not an input and has no page.
        render({ showPlanning: true, planningLayout: 'list' });
        render({ showPlanning: false, showBoard: true });
        render({ showBoard: false, showStats: true });
        for (const statsView of ['teams', 'priority', 'burnout', 'excludedCapacity', 'monoCrossShare', 'projectTrack']) render({ statsView });
        render({ selectedView: 'epm' });
        render({ selectedView: 'epm', scenarioSurfaceActive: true });
        render({ selectedView: 'epm', scenarioSurfaceActive: false });
        render({ statsView: 'teams' });
        render({ selectedView: 'eng' });
        render({ showStats: false });

        assert.deepEqual(views().map(entry => entry.page_name), [
            'eng/catch_up', 'eng/planning/table', 'eng/board',
            'eng/statistics/lead_times', 'eng/statistics/teams', 'eng/statistics/priority',
            'eng/statistics/burndown', 'eng/statistics/excluded_capacity',
            'eng/statistics/mono_cross_share', 'eng/statistics/project_track',
            'epm', 'epm/scenario', 'epm', 'eng/statistics/teams', 'eng/catch_up',
        ]);
        assert.equal(views()[10].eng_mode, undefined, 'EPM does not carry hidden ENG state');
        assert.equal(views()[11].eng_mode, undefined, 'EPM Scenario carries no ENG mode');
        assert.equal(views()[12].page_name, 'epm', 'leaving the Scenario surface restores the EPM Projects page name');
        for (const entry of views()) {
            assert.equal(entry.trigger, 'pageview');
            assert.equal(entry.event_type, 'pageview');
            assert.equal(entry.event_name, 'page_view');
            assert.equal(entry.source_surface, 'dashboard');
            assert.equal(entry.page_path, `/${entry.page_name}`);
            assert.equal(entry.page_location, `http://127.0.0.1:5050/${entry.page_name}`);
            assert.ok(entry.page_title);
        }
    } finally {
        runtime.unmount();
        delete global.fetch;
    }
});

test('the EPM Projects | Scenario switch sends one select_content with fixed typed params, and nothing else', async () => {
    const { createRuntime } = require('./react_hook_harness');
    const { useDashboardAnalytics } = await loadDashboardAnalytics();
    resetDom();
    const pushed = [];
    global.window.dataLayer = capturingDataLayer(pushed);
    global.fetch = async () => ({ ok: true, json: async () => ({ enabled: true }) });
    const runtime = createRuntime();
    const props = { authMode: 'oauth', selectedView: 'epm', showPlanning: false, showStats: false, scenarioSurfaceActive: false, showBoard: false, serverConnectionError: '' };
    const render = () => {
        runtime.begin();
        const result = useDashboardAnalytics(runtime.react, props);
        runtime.commit();
        return result;
    };
    try {
        render();
        await new Promise(resolve => setTimeout(resolve, 0));
        const hook = render();
        const before = pushed.length;
        // The call the switch makes (dashboard.jsx switchEpmSurface), in both directions.
        hook.trackSelectContent('epm_surface', 'scenario', { from_mode: 'projects', dashboard_view: 'epm' });
        hook.trackSelectContent('epm_surface', 'projects', { from_mode: 'scenario', dashboard_view: 'epm' });
        const defined = entry => Object.fromEntries(Object.entries(entry).filter(([, value]) => value !== undefined && value !== null));
        const entries = pushed.slice(before).map(defined);
        const common = { event: 'userevent', trigger: 'userevent', event_type: 'event', event_name: 'select_content', feature_name: 'dashboard', content_type: 'epm_surface', source_surface: 'dashboard', dashboard_view: 'epm' };
        assert.deepEqual(entries, [
            { ...common, content_id: 'scenario', from_mode: 'projects' },
            { ...common, content_id: 'projects', from_mode: 'scenario' },
        ]);
        for (const entry of entries) {
            for (const forbidden of ['event_group', 'ga4_event_name', 'eng_mode', 'page_name']) assert.equal(forbidden in entry, false, `${forbidden} is not sent`);
            assert.equal(Object.keys(entry).some(key => key.startsWith('has_')), false, 'no boolean presence dimension');
        }
    } finally {
        runtime.unmount();
        delete global.fetch;
    }
});

test('Scenario compute refusals accept the missing_teams reason through the existing blocking_reason parameter', async () => {
    const { sanitizeAnalyticsParams } = await loadEvents();
    assert.deepEqual(
        sanitizeAnalyticsParams({ feature_name: 'scenario', workflow_action: 'compute_result', result: 'failure', blocking_reason: 'missing_teams' }, 'scenario_action'),
        { feature_name: 'scenario', workflow_action: 'compute_result', result: 'failure', blocking_reason: 'missing_teams' },
    );
});

test('hierarchical page names allow only the fixed product taxonomy', async () => {
    const { sanitizeAnalyticsParams } = await loadEvents();
    for (const pageName of ['eng/catch_up', 'eng/planning/table', 'eng/statistics/lead_times', 'epm', 'epm/scenario', 'dashboard']) {
        assert.deepEqual(sanitizeAnalyticsParams({ page_name: pageName }, 'page_view'), { page_name: pageName });
    }
    for (const pageName of ['eng/scenario', 'eng/statistics/secret', 'eng/planning/list', 'eng/planning/table/TEST-123', 'eng/catch_up?find=secret', 'https://example.invalid/eng', '/Users/local/path', 'eng/board/free text']) {
        assert.throws(() => sanitizeAnalyticsParams({ page_name: pageName }, 'page_view'), /analytics value/);
    }
    assert.throws(() => sanitizeAnalyticsParams({ source_surface: 'eng/planning/table' }, 'page_view'), /unsafe analytics value/);
});

// GTM DLV v2 keeps a model across pushes; omitted keys retain their old value.
function installPersistentDataLayer() {
    const model = {};
    const snapshots = [];
    global.window.dataLayer = { push(entry) {
        Object.assign(model, entry);
        snapshots.push({ ...model });
    } };
    return { model, snapshots };
}

test('sequential analytics events clear omitted DLV parameters in the same occurrence', async () => {
    const { initAnalytics, trackEvent, trackPageview } = await loadAnalytics();
    resetDom();
    const { snapshots } = installPersistentDataLayer();
    await initAnalytics({ fetchContext: async () => ({ enabled: true }), contextRefreshIntervalMs: 0 });
    trackEvent('app_search', { feature_name: 'search', query_length_bucket: '1_5', result_count_bucket: '6_10' });
    trackEvent('sort_changed', { feature_name: 'sorting', sort_key: 'priority', sort_direction: 'asc' });
    trackEvent('settings_action', { feature_name: 'settings', section: 'connections', workflow_action: 'open' });
    trackPageview('dashboard', { dashboard_view: 'epm', auth_mode: 'oauth', source_surface: 'dashboard' });
    assert.equal(snapshots.length, 4, 'one push per occurrence, no reset event');
    assert.equal(snapshots[0].query_length_bucket, '1_5');
    assert.equal(snapshots[1].query_length_bucket, undefined);
    assert.equal(snapshots[1].result_count_bucket, undefined);
    assert.equal(snapshots[2].sort_key, undefined);
    assert.equal(snapshots[2].sort_direction, undefined);
    assert.equal(snapshots[3].section, undefined);
    assert.equal(snapshots[3].feature_name, undefined);
});

test('logout clears persistent identity before the existing logout event', async () => {
    const { initAnalytics, trackEvent } = await loadAnalytics();
    resetDom();
    const { snapshots } = installPersistentDataLayer();
    await initAnalytics({ fetchContext: async () => ({ enabled: true, ga4UserId: 'synthetic-user' }), contextRefreshIntervalMs: 0 });
    trackEvent('login', { feature_name: 'auth', method: 'oauth' });
    trackEvent('logout', { feature_name: 'auth', method: 'oauth' });
    trackEvent('settings_action', { feature_name: 'settings', workflow_action: 'open' });
    assert.equal(snapshots.length, 3);
    assert.equal(snapshots[0].ga4_user_id, 'synthetic-user');
    assert.equal(snapshots[1].ga4_user_id, null);
    assert.equal(snapshots[2].ga4_user_id, null);
});

test('auth expiry clears persistent identity and debug for the lock and later events', async () => {
    const { initAnalytics, trackEvent, trackAuthRequiredLock } = await loadAnalytics();
    resetDom();
    const { snapshots } = installPersistentDataLayer();
    await initAnalytics({ fetchContext: async () => ({ enabled: true, ga4UserId: 'synthetic-user', debugMode: true }), contextRefreshIntervalMs: 0 });
    trackEvent('login', { feature_name: 'auth', method: 'oauth' });
    trackAuthRequiredLock();
    trackEvent('settings_action', { feature_name: 'settings', workflow_action: 'open' });
    assert.equal(snapshots.length, 3);
    for (const entry of snapshots.slice(1)) {
        assert.equal(entry.ga4_user_id, null);
        assert.equal(entry.debug_mode, undefined);
    }
});

test('context refresh clears debug and identity without retaining prior DLV values', async () => {
    const { initAnalytics, refreshAnalyticsContext, trackEvent } = await loadAnalytics();
    resetDom();
    const { snapshots } = installPersistentDataLayer();
    let context = { enabled: true, ga4UserId: 'synthetic-user', debugMode: true };
    await initAnalytics({ fetchContext: async () => context, contextRefreshIntervalMs: 0 });
    trackEvent('login', { feature_name: 'auth', method: 'oauth' });
    context = { enabled: true, ga4UserId: null, debugMode: false };
    await refreshAnalyticsContext();
    trackEvent('settings_action', { feature_name: 'settings', workflow_action: 'open' });
    assert.equal(snapshots.length, 2);
    assert.equal(snapshots[1].ga4_user_id, null);
    assert.equal(snapshots[1].debug_mode, undefined);
});

test('parameter cap counts populated GA4 params, not DLV clearing keys or routing fields', async () => {
    const { isolateAnalyticsPayload } = await loadEvents();
    const source = fs.readFileSync(path.join(__dirname, '../frontend/src/analytics/events.js'), 'utf8');
    const keys = [...source.match(/const EVENT_PARAMS = new Set\(\[([\s\S]*?)\]\)/)[1].matchAll(/'([^']+)'/g)].map(match => match[1]);
    const params = Object.fromEntries(keys.filter(key => !['module_id', 'reason', 'scope_type'].includes(key)).slice(0, 24).map(key => [key, 'safe']));
    const base = { event: 'userevent', trigger: 'userevent', event_type: 'event', event_name: 'settings_action', ...params, feature_name: 'settings', ga4_user_id: null };
    const isolated = isolateAnalyticsPayload(base);
    assert.equal(keys.filter(key => isolated[key] !== undefined).length, 24);
    assert.equal(Object.keys(isolated).length, keys.length + 6);
    const nextKey = keys.find(key => !Object.hasOwn(params, key) && !['module_id', 'reason', 'scope_type'].includes(key));
    assert.doesNotThrow(() => isolateAnalyticsPayload({ ...base, [nextKey]: 'safe' }));
    assert.throws(() => isolateAnalyticsPayload({ ...base, [nextKey]: 'safe', debug_mode: true }), /at most 25/);
});

test('a late analytics refresh cannot restore identity after auth expiry', async () => {
    const { initAnalytics, refreshAnalyticsContext, trackAuthRequiredLock, trackEvent } = await loadAnalytics();
    resetDom();
    const { snapshots } = installPersistentDataLayer();
    let resolve;
    let first = true;
    await initAnalytics({ fetchContext: () => {
        if (first) { first = false; return Promise.resolve({ enabled: true, ga4UserId: 'synthetic-user', debugMode: true }); }
        return new Promise(done => { resolve = done; });
    }, contextRefreshIntervalMs: 0 });
    const pending = refreshAnalyticsContext();
    trackAuthRequiredLock();
    resolve({ enabled: true, ga4UserId: 'synthetic-user', debugMode: true });
    await pending;
    trackEvent('settings_action', { feature_name: 'settings', workflow_action: 'open' });
    assert.equal(snapshots.at(-1).ga4_user_id, null);
    assert.equal(snapshots.at(-1).debug_mode, undefined);
});

test('caller parameters cannot enable debug or restore a cleared identity', async () => {
    const { initAnalytics, trackEvent } = await loadAnalytics();
    resetDom();
    const { snapshots } = installPersistentDataLayer();
    await initAnalytics({ fetchContext: async () => ({ enabled: true }), contextRefreshIntervalMs: 0 });
    trackEvent('settings_action', { feature_name: 'settings', ga4_user_id: 'caller-user', debug_mode: true });
    assert.equal(snapshots[0].ga4_user_id, null);
    assert.equal(snapshots[0].debug_mode, undefined);
});


test('virtual page metadata strips real URL context and rejects unapproved values', async () => {
    const { initAnalytics, trackPageview } = await loadAnalytics();
    resetDom();
    global.window.location.href = 'https://example.invalid/real?find=private#secret';
    await initAnalytics({ fetchContext: async () => ({ enabled: true }) });
    trackPageview('eng/planning/table', {
        page_title: 'Private project title', page_path: '/browse/TEST-123',
        page_location: 'https://external.invalid/private',
    });
    const occurrence = global.window.dataLayer.at(-1);
    assert.equal(occurrence.page_title, 'ENG / Planning / Table');
    assert.equal(occurrence.page_path, '/eng/planning/table');
    assert.equal(occurrence.page_location, 'https://example.invalid/eng/planning/table');
    const { buildPageviewMetadata, sanitizeAnalyticsParams, isolateAnalyticsPayload } = await loadEvents();
    assert.deepEqual(buildPageviewMetadata('eng/planning/table', 'https://example.invalid/real?find=private#secret'), {
        page_title: 'ENG / Planning / Table', page_path: '/eng/planning/table',
        page_location: 'https://example.invalid/eng/planning/table',
    });
    for (const params of [
        { page_title: 'Private project title' }, { page_path: '/browse/TEST-123' },
        { page_location: 'https://example.invalid/eng/board?find=private' },
        { page_location: 'https://example.invalid/eng/board#private' },
        { page_location: 'https://user:secret@example.invalid/eng/board' },
        { page_location: 'https://example.invalid/browse/TEST-123' },
        { page_location: 'file:///eng/board' },
    ]) assert.throws(() => sanitizeAnalyticsParams(params, 'page_view'), /analytics value/);
    assert.throws(() => buildPageviewMetadata('eng/private', 'https://example.invalid'), /analytics value/);
    assert.throws(() => buildPageviewMetadata('epm', 'file:///private'), /page origin/);
    assert.throws(() => sanitizeAnalyticsParams({ page_location: 'https://example.invalid/epm' }, 'settings_action'), /unsupported analytics parameter/);
    const next = isolateAnalyticsPayload({ event: 'userevent', trigger: 'userevent', event_type: 'event', event_name: 'settings_action', feature_name: 'settings' });
    for (const key of ['page_title', 'page_path', 'page_location']) {
        assert.ok(Object.hasOwn(next, key));
        assert.equal(next[key], undefined, `${key} must clear the previous pageview DLV`);
    }
});

test('My Team (#311): an api_result for each My Team read is pushed with its feature_name and the standard reliability params only', async () => {
    const { initAnalytics, trackApiResult } = await loadAnalytics();
    resetDom();
    const pushed = [];
    global.window.dataLayer = capturingDataLayer(pushed);
    await initAnalytics({ fetchContext: async () => ({ enabled: true, gtmContainerId: 'GTM-NZJW2CFN' }) });
    for (const [featureName, method] of [['my_team_teams', 'GET'], ['my_team_roster', 'GET'], ['my_team_join', 'POST'], ['my_team_worklogs', 'GET'], ['my_team_log_work', 'POST']]) {
        trackApiResult('my_team', { featureName, method, status: 200, durationMs: 400 });
    }
    assert.deepEqual(pushed, [['my_team_teams', 'GET'], ['my_team_roster', 'GET'], ['my_team_join', 'POST'], ['my_team_worklogs', 'GET'], ['my_team_log_work', 'POST']].map(([featureName, method]) => ({
        event: 'userevent', trigger: 'userevent', event_type: 'event', event_name: 'api_result',
        feature_name: featureName, api_surface: 'my_team', method, status_bucket: '2xx', result: 'success',
        duration_bucket: 'under_1s', duration_ms: 400, cache_state: 'unknown',
    })), 'no Team, group, Sprint or ticket value travels');
});

test('My Team (#311): the eng/my_team pageview is named for a My Team view', async () => {
    const { createRuntime } = require('./react_hook_harness');
    const { useDashboardAnalytics } = await loadDashboardAnalytics();
    resetDom();
    const pushed = [];
    global.window.dataLayer = capturingDataLayer(pushed);
    global.fetch = async () => ({ ok: true, json: async () => ({ enabled: true }) });
    const runtime = createRuntime();
    let props = { authMode: 'basic', selectedView: 'eng', showPlanning: false, showStats: false, showBoard: false, showMyTeam: true, statsView: 'teams', serverConnectionError: '' };
    const render = (changes = {}) => { props = { ...props, ...changes }; runtime.begin(); useDashboardAnalytics(runtime.react, props); runtime.commit(); };
    try {
        render();
        await new Promise(resolve => setTimeout(resolve, 0));
        render();
        render({ showMyTeam: false });
        const views = pushed.filter(entry => entry.event === 'pageview');
        assert.deepEqual(views.map(entry => [entry.page_name, entry.eng_mode, entry.page_title]),
            [['eng/my_team', 'my_team', 'ENG / My Team'], ['eng/catch_up', 'catch_up', 'ENG / Catch Up']]);
    } finally {
        runtime.unmount();
        delete global.fetch;
    }
});

test('My Team Join (#311): the my_team_action builder carries enum tokens only and nothing else is sent', async () => {
    const { buildMyTeamJoinActionParams } = await loadDashboardAnalytics();
    for (const result of ['success', 'already_watching', 'refused', 'unknown']) {
        assert.deepEqual(buildMyTeamJoinActionParams({ result, ticketKey: 'DEMO-1', accountId: 'acc', teamId: '7', groupId: 'g', teamName: 'Private Team' }),
            { feature_name: 'my_team', workflow_action: 'join', result }, `${result}: no key, name or id travels`);
    }
    for (const invalid of [{ result: 'pending' }, { result: 'DEMO-1' }, { result: '' }, {}, undefined]) {
        assert.equal(buildMyTeamJoinActionParams(invalid), null, JSON.stringify(invalid));
    }
    const events = fs.readFileSync(path.join(__dirname, '..', 'frontend/src/analytics/events.js'), 'utf8');
    assert.match(events, /'my_team_action'/);
});
