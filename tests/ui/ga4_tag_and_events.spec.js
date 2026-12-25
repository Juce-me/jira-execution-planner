const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { enabledEpmOptions, installDashboardFixture, selectedSprintId, selectedSprintName } = require('./epm_view_fixture');

const appBaseUrl = process.env.JEP_TEST_BASE_URL || 'http://127.0.0.1:5050';

const googleTagDomains = ['googletagmanager.com', 'google-analytics.com'];
function isGoogleTagRequest(url) {
    const { hostname } = new URL(url);
    return googleTagDomains.some(domain => hostname === domain || hostname.endsWith(`.${domain}`));
}

async function installAnalyticsRoutes(page, context) {
    await page.route('**/api/analytics/context', route => route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(typeof context === 'function' ? context() : context)
    }));
}

test('disabled analytics initializes dataLayer but does not request Google tags', async ({ page }) => {
    const googleRequests = [];
    const cspErrors = [];
    page.on('console', message => {
        if (/Executing inline script violates/.test(message.text())) cspErrors.push(message.text());
    });
    page.on('request', request => {
        const url = request.url();
        if (isGoogleTagRequest(url)) {
            googleRequests.push(url);
        }
    });
    await installDashboardFixture(page, { ...enabledEpmOptions() });
    await installAnalyticsRoutes(page, { enabled: false });
    await page.route(appBaseUrl, route => route.fulfill({
        contentType: 'text/html',
        headers: { 'Content-Security-Policy': "script-src 'self' https://*.googletagmanager.com" },
        body: fs.readFileSync(path.join(__dirname, '..', '..', 'jira-dashboard.html'), 'utf8')
    }));

    await page.goto(appBaseUrl, { waitUntil: 'domcontentloaded' });

    await expect.poll(() => page.evaluate(() => Array.isArray(window.dataLayer))).toBe(true);
    // The external early startup script runs under the same strict script policy and its two reads are adopted.
    await expect.poll(() => page.evaluate(() => ['config', 'groups'].map(key => {
        const entry = window.__JEP_EARLY_BOOTSTRAP__?.[key];
        return entry ? `${entry.state}:${entry.claimed}` : 'missing';
    }))).toEqual(['early:true', 'early:true']);
    expect(googleRequests).toEqual([]);
    expect(cspErrors).toEqual([]);
});

test('enabled analytics lazy-loads GTM from context and emits only app-owned triggers', async ({ page }) => {
    const googleRequests = [];
    await installDashboardFixture(page, { ...enabledEpmOptions() });
    await installAnalyticsRoutes(page, {
        enabled: true,
        gtmContainerId: 'GTM-NZJW2CFN',
        ga4UserId: 'user-analytics-id',
        debugMode: true
    });
    await page.route('https://www.googletagmanager.com/gtm.js?id=GTM-NZJW2CFN', route => {
        googleRequests.push(route.request().url());
        return route.fulfill({
            status: 200,
            contentType: 'application/javascript',
            body: ''
        });
    });
    await page.route('https://www.google-analytics.com/**', route => {
        googleRequests.push(route.request().url());
        return route.fulfill({ status: 204, body: '' });
    });

    await page.goto(appBaseUrl, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => page.evaluate(() => typeof window.JepAnalytics?.trackEvent)).toBe('function');
    await expect.poll(() => googleRequests.includes('https://www.googletagmanager.com/gtm.js?id=GTM-NZJW2CFN')).toBe(true);
    await page.evaluate(() => {
        window.JepAnalytics.trackPageview('dashboard', {
            dashboard_view: 'eng',
            eng_mode: 'board',
            auth_mode: 'oauth',
            source_surface: 'dashboard'
        });
        window.JepAnalytics.trackEvent('app_search', {
            feature_name: 'search',
            search_scope: 'dashboard',
            query_length_bucket: '1_5',
            result_count_bucket: '6_10',
            source_surface: 'dashboard'
        });
        window.JepAnalytics.trackEvent('filter_changed', {
            feature_name: 'filters',
            filter_type: 'sprint',
            selection_count_bucket: '1_5',
            source_surface: 'dashboard'
        });
        window.JepAnalytics.trackEvent('settings_action', {
            feature_name: 'settings',
            section: 'connections',
            workflow_action: 'open',
            result: 'success'
        });
        window.JepAnalytics.trackEvent('login', {
            feature_name: 'auth',
            method: 'atlassian_oauth',
            auth_mode: 'oauth',
            result: 'success',
            source_surface: 'dashboard'
        });
        window.JepAnalytics.trackEvent('planning_action', {
            feature_name: 'planning',
            workflow_action: 'select_all_visible',
            status_bucket: 'selected',
            selected_count_bucket: '1_5',
            selected_sp_bucket: '6_10',
            selected_count: 3,
            selected_story_points: 8,
            source_surface: 'planning'
        });
        window.JepAnalytics.trackEvent('scenario_action', {
            feature_name: 'scenario',
            workflow_action: 'compute',
            lane_mode: 'team',
            result: 'success',
            duration_bucket: '1_3s'
        });
        window.JepAnalytics.trackEvent('api_result', {
            feature_name: 'epm',
            api_surface: 'epm_rollup',
            method: 'GET',
            status_bucket: '2xx',
            result: 'success',
            duration_bucket: 'under_1s',
            cache_state: 'warm'
        });
        window.JepAnalytics.trackEvent('app_error_shown', {
            feature_name: 'auth',
            error_area: 'auth',
            error_code: 'auth_required',
            recoverable_state: 'reauth',
            source_surface: 'dashboard'
        });
        window.JepAnalytics.trackExternalLinkOpened({
            linkType: 'jira_issue_list',
            issueKind: 'mixed',
            issueCount: 7,
            sourceSurface: 'scenario',
            result: 'success'
        });
        window.JepAnalytics.trackExternalLinkOpened({
            linkType: 'jira_issue_browse',
            issueKind: 'epic',
            sourceSurface: 'epm',
            result: 'success'
        });
        window.JepAnalytics.trackExternalLinkOpened({
            linkType: 'jira_home_project',
            epmTab: 'active',
            projectScope: 'single',
            sourceSurface: 'epm',
            result: 'success'
        });
    });

    const pushes = await page.evaluate(() => window.dataLayer.filter(entry => entry && entry.trigger));
    expect(googleRequests).toContain('https://www.googletagmanager.com/gtm.js?id=GTM-NZJW2CFN');
    const gtmStarts = await page.evaluate(() => window.dataLayer.filter(entry => entry && entry['gtm.start'] !== undefined));
    expect(gtmStarts).toHaveLength(1);
    expect(gtmStarts[0]).toMatchObject({ event: 'gtm.js', 'gtm.start': expect.any(Number) });
    expect(pushes.length).toBeGreaterThanOrEqual(10);
    for (const push of pushes) {
        expect(['pageview', 'userevent']).toContain(push.event);
        expect(push.trigger).toBe(push.event);
        expect(Object.entries(push).filter(([key, value]) => value !== undefined && value !== null && !['event', 'trigger', 'event_type', 'event_name', 'ga4_user_id'].includes(key)).length).toBeLessThanOrEqual(25);
        const { page_location: pageLocation, ...privateSafeParams } = push;
        expect(JSON.stringify(privateSafeParams)).not.toMatch(/https?:|jql=|ABC-\d+|@|Bearer|token|raw/i);
        if (pageLocation) expect(pageLocation).toBe(`${new URL(appBaseUrl).origin}/${push.page_name}`);
        if (push.event === 'pageview') {
            expect(push.page_name).toBeTruthy();
            expect(push.event_name).toBe('page_view');
        } else {
            expect(push.feature_name).toBeTruthy();
            expect(push.event_name).not.toBe('page_view');
        }
    }
});

test('analytics kill switch stops app-owned sends in an open tab', async ({ page }) => {
    let analyticsContext = {
        enabled: true,
        gtmContainerId: 'GTM-NZJW2CFN',
        measurementId: 'G-6QERX19WB0',
        ga4UserId: 'user-analytics-id'
    };
    await installDashboardFixture(page, { ...enabledEpmOptions() });
    await installAnalyticsRoutes(page, () => analyticsContext);
    await page.route('https://www.googletagmanager.com/gtm.js?id=GTM-NZJW2CFN', route => route.fulfill({
        status: 200,
        contentType: 'application/javascript',
        body: ''
    }));

    await page.goto(appBaseUrl, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => page.evaluate(() => (window.dataLayer || []).some(entry => entry && entry.trigger))).toBe(true);
    await page.evaluate(() => {
        window.dataLayer.length = 0;
    });
    await page.evaluate(() => {
        window.JepAnalytics.trackEvent('settings_action', {
            feature_name: 'settings',
            section: 'epm',
            workflow_action: 'open',
            result: 'success'
        });
    });

    analyticsContext = {
        enabled: false,
        gtmContainerId: null,
        measurementId: null,
        debugMode: false,
        ga4UserId: null
    };
    await page.evaluate(async () => {
        await window.JepAnalytics.refreshAnalyticsContext();
        window.JepAnalytics.trackEvent('settings_action', {
            feature_name: 'settings',
            section: 'epm',
            workflow_action: 'save',
            result: 'success'
        });
    });

    const state = await page.evaluate(() => ({
        pushes: window.dataLayer.filter(entry => entry?.event_name === 'settings_action'),
        disabled: window['ga-disable-G-6QERX19WB0']
    }));
    expect(state.pushes).toHaveLength(1);
    expect(state.pushes[0].workflow_action).toBe('open');
    expect(state.disabled).toBe(true);
});

test('browser DLV sequence clears sparse fields, logout identity and debug context', async ({ page }) => {
    let context = { enabled: true, ga4UserId: 'synthetic-user', debugMode: true };
    await installDashboardFixture(page, { ...enabledEpmOptions() });
    await installAnalyticsRoutes(page, () => context);
    await page.goto(appBaseUrl, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => page.evaluate(() => typeof window.JepAnalytics?.trackEvent)).toBe('function');
    await expect.poll(() => page.evaluate(() => window.dataLayer.some(entry => entry?.event_name === 'page_view'))).toBe(true);
    const before = await page.evaluate(() => {
        const model = {};
        window.__analyticsSnapshots = [];
        const originalPush = window.dataLayer.push.bind(window.dataLayer);
        window.dataLayer.push = entry => {
            Object.assign(model, entry);
            if (['app_search', 'sort_changed', 'external_link_opened', 'settings_action', 'logout'].includes(entry.event_name)) {
                window.__analyticsSnapshots.push({ ...model });
            }
            return originalPush(entry);
        };
        window.JepAnalytics.trackEvent('app_search', { feature_name: 'search', query_length_bucket: '1_5', result_count_bucket: '6_10' });
        window.JepAnalytics.trackEvent('sort_changed', { feature_name: 'sorting', sort_key: 'priority', sort_direction: 'asc' });
        window.JepAnalytics.trackEvent('external_link_opened', { feature_name: 'external_links', issue_count_bucket: '6_10', link_type: 'jira_issue_list' });
        return window.__analyticsSnapshots;
    });
    expect(before).toHaveLength(3);
    expect(before[0].ga4_user_id).toBe('synthetic-user');
    expect(before[0].debug_mode).toBe(true);
    expect(before[1].query_length_bucket).toBeUndefined();
    expect(before[1].result_count_bucket).toBeUndefined();
    expect(before[2].sort_key).toBeUndefined();
    expect(before[2].issue_count_bucket).toBe('6_10');
    context = { enabled: true, ga4UserId: null, debugMode: false };
    await page.evaluate(async () => {
        await window.JepAnalytics.refreshAnalyticsContext();
        window.JepAnalytics.trackEvent('settings_action', { feature_name: 'settings', section: 'onboarding', module_id: 'planning', workflow_action: 'started' });
        window.JepAnalytics.trackEvent('logout', { feature_name: 'auth', method: 'oauth' });
    });
    const after = await page.evaluate(() => window.__analyticsSnapshots);
    expect(after).toHaveLength(5);
    for (const entry of after.slice(3)) {
        expect(entry.ga4_user_id).toBeNull();
        expect(entry.debug_mode).toBeUndefined();
        expect(entry.issue_count_bucket).toBeUndefined();
    }
    expect(after[4].module_id).toBeUndefined();
    expect(after[4].section).toBeUndefined();
});

test('logical navigation emits one page_view occurrence for each accepted view change', async ({ page }) => {
    await installDashboardFixture(page, { ...enabledEpmOptions() });
    await page.addInitScript(() => localStorage.setItem('jira_dashboard_ui_prefs_v1', JSON.stringify({ activeGroupId: 'analytics-group', selectedTeams: ['all'] })));
    await page.route('**/api/groups-config', route => route.fulfill({ json: {
        version: 1, groups: [{ id: 'analytics-group', name: 'Synthetic Department', teamIds: ['analytics-team'], teamLabels: {} }], defaultGroupId: 'analytics-group', source: 'test',
    } }));
    await page.route('**/api/tasks-with-team-name**', route => route.fulfill({ json: {
        issues: [{ id: '1001', key: 'TEST-1', fields: {
            summary: 'Synthetic analytics story', status: { name: 'To Do' }, priority: { name: 'Major' }, issuetype: { name: 'Story' },
            customfield_10004: 3, epicKey: 'TEST-100', parentSummary: 'Synthetic analytics epic', projectKey: 'TEST', teamId: 'analytics-team', teamName: 'Synthetic Team',
            sprint: [{ id: selectedSprintId, name: selectedSprintName, state: 'active' }],
        } }],
        epics: { 'TEST-100': { key: 'TEST-100', summary: 'Synthetic analytics epic', status: { name: 'In Progress' }, teamId: 'analytics-team', teamName: 'Synthetic Team' } }, names: {},
    } }));
    await installAnalyticsRoutes(page, { enabled: true });
    await page.goto(appBaseUrl, { waitUntil: 'domcontentloaded' });
    const views = () => page.evaluate(() => (window.dataLayer || []).filter(entry => entry.event === 'pageview'));
    await expect.poll(async () => (await views()).length).toBe(1);
    await page.getByRole('radio', { name: 'EPM', exact: true }).first().click();
    await expect.poll(async () => (await views()).length).toBe(2);
    await page.getByRole('radio', { name: 'ENG', exact: true }).first().click();
    await expect.poll(async () => (await views()).length).toBe(3);
    await page.getByRole('radio', { name: 'Planning', exact: true }).first().click();
    await expect.poll(async () => (await views()).length).toBe(4);
    await page.getByRole('radio', { name: 'Statistics', exact: true }).first().click();
    await expect.poll(async () => (await views()).length).toBe(5);
    const occurrences = await views();
    expect(occurrences.map(entry => entry.dashboard_view)).toEqual(['eng', 'epm', 'eng', 'eng', 'eng']);
    expect(occurrences.map(entry => entry.eng_mode)).toEqual(['catch_up', undefined, 'catch_up', 'planning', 'statistics']);
    expect(occurrences.map(entry => entry.page_name)).toEqual(['eng/catch_up', 'epm', 'eng/catch_up', 'eng/planning/table', 'eng/statistics/teams']);

    const statsViews = page.getByRole('radiogroup', { name: 'Statistics view', exact: true });
    for (const [label, subview] of [['Priority', 'priority'], ['Burndown', 'burndown'], ['Lead Times', 'lead_times'], ['Excluded Capacity', 'excluded_capacity'], ['Mono vs Cross', 'mono_cross_share'], ['Project Track', 'project_track']]) {
        const previousNames = (await views()).map(entry => entry.page_name);
        await statsViews.getByRole('radio', { name: label, exact: true }).click();
        await expect.poll(async () => (await views()).map(entry => entry.page_name)).toEqual([
            ...previousNames, `eng/statistics/${subview}`,
        ]);
    }
    await page.getByRole('radio', { name: 'Planning', exact: true }).first().click();
    await expect.poll(async () => (await views()).at(-1).page_name).toBe('eng/planning/table');
    // Planning has no List toggle (2026-11-06), so no layout change can emit another page view.
    await expect(page.getByRole('button', { name: /Show Planning (list|table)/ })).toHaveCount(0);
    for (const entry of await views()) {
        expect(entry.page_path).toBe(`/${entry.page_name}`);
        expect(entry.page_location).toBe(`${new URL(appBaseUrl).origin}/${entry.page_name}`);
        expect(entry.page_title).toBeTruthy();
    }
    expect((await views()).at(-1).page_title).toBe('ENG / Planning / Table');
});

test('EPM Projects to Scenario emits one epm/scenario page_view and one epm_surface select_content, with no ENG mode', async ({ page }) => {
    await installDashboardFixture(page, { ...enabledEpmOptions() });
    await page.addInitScript(() => localStorage.setItem('jira_dashboard_ui_prefs_v1', JSON.stringify({ activeGroupId: 'analytics-group', selectedTeams: ['all'], selectedView: 'epm', epmTab: 'active', selectedSprint: 34625, sprintName: '2026Q2 Sprint 42' })));
    await page.route('**/api/groups-config', route => route.fulfill({ json: {
        version: 1, groups: [{ id: 'analytics-group', name: 'Synthetic Department', teamIds: ['analytics-team'], teamLabels: {} }], defaultGroupId: 'analytics-group', source: 'test',
    } }));
    await page.route('**/api/scenario/drafts**', route => route.fulfill({ json: { storage: 'db', versions: [], activeDraft: null } }));
    await installAnalyticsRoutes(page, { enabled: true });
    await page.goto(appBaseUrl, { waitUntil: 'domcontentloaded' });
    const views = () => page.evaluate(() => (window.dataLayer || []).filter(entry => entry.event === 'pageview'));
    const surfaceEvents = () => page.evaluate(() => (window.dataLayer || []).filter(entry => entry.event_name === 'select_content' && entry.content_type === 'epm_surface'));
    const surface = page.locator('.view-filters .eng-mode-control');
    // A saved EPM view first reports the ENG default and then the resolved EPM view, whatever the Scenario surface does.
    await expect.poll(async () => (await views()).at(-1)?.page_name).toBe('epm');
    const start = (await views()).length;
    expect(await surfaceEvents()).toEqual([]);

    await expect(surface.getByRole('radio', { name: 'Scenario' })).toBeEnabled();
    await surface.getByRole('radio', { name: 'Scenario' }).click();
    await expect.poll(async () => (await views()).length).toBe(start + 1);
    await surface.getByRole('radio', { name: 'Projects' }).click();
    await expect.poll(async () => (await views()).length).toBe(start + 2);
    await page.waitForTimeout(300);
    expect((await views()).length, 'no further pageview arrives after the sequence settles').toBe(start + 2);
    const occurrences = (await views()).slice(start - 1);
    expect(occurrences.map(entry => entry.page_name)).toEqual(['epm', 'epm/scenario', 'epm']);
    expect(occurrences.map(entry => entry.dashboard_view)).toEqual(['epm', 'epm', 'epm']);
    expect(occurrences.map(entry => entry.eng_mode)).toEqual([undefined, undefined, undefined]);
    expect(occurrences[1].page_title).toBe('EPM / Scenario');
    expect(occurrences[1].page_path).toBe('/epm/scenario');
    expect(occurrences[1].page_location).toBe(`${new URL(appBaseUrl).origin}/epm/scenario`);
    expect(occurrences[1].trigger).toBe('pageview');
    expect(occurrences[1].event_type).toBe('pageview');
    expect(occurrences[1].event_name).toBe('page_view');

    const events = (await surfaceEvents()).map(entry => Object.fromEntries(Object.entries(entry).filter(([, value]) => value !== undefined && value !== null)));
    expect(events).toHaveLength(2);
    expect(events.map(entry => [entry.content_id, entry.from_mode])).toEqual([['scenario', 'projects'], ['projects', 'scenario']]);
    for (const entry of events) {
        expect(entry).toMatchObject({ event: 'userevent', trigger: 'userevent', event_type: 'event', event_name: 'select_content', feature_name: 'dashboard', content_type: 'epm_surface', dashboard_view: 'epm', source_surface: 'dashboard' });
        expect(Object.keys(entry).filter(key => /^(event_group|ga4_event_name|eng_mode|page_name)$|^has_/.test(key))).toEqual([]);
    }
});
