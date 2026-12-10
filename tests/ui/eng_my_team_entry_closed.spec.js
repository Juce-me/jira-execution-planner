// #311 Task 2a closure proof: the My Team mechanics ship with the entry closed (frontend/src/myTeam/myTeamEntry.js), so a
// `mode=my-team` link, an auth-resume capsule whose engMode is `my-team` and a saved preference holding the My Team mode each
// open Catch Up, render no My Team segment and send zero /api/my-team requests. Task 2b deletes this spec with the entry module.
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('./fixture_bundles');
const { test, expect } = require('@playwright/test');
const { installDashboardShell } = require('./epm_view_fixture');

const repoRoot = path.join(__dirname, '..', '..');
const appBaseUrl = process.env.JEP_TEST_BASE_URL || 'http://127.0.0.1:5050';
const dashboardHtml = fs.readFileSync(path.join(repoRoot, 'jira-dashboard.html'), 'utf8');
const PREFS_KEY = 'jira_dashboard_ui_prefs_v1';
const AUTH_RESUME_KEY = 'jira_dashboard_auth_resume_v1';
let dashboardJs;

test.beforeAll(async () => {
    dashboardJs = (await esbuild.build({
        entryPoints: [path.join(repoRoot, 'frontend', 'src', 'dashboard.jsx')],
        bundle: true, write: false, format: 'iife', loader: { '.css': 'empty' },
        define: { 'process.env.NODE_ENV': '"test"' },
    })).outputFiles[0].text;
});

// Synthetic data only: one Department with two Teams and one active Sprint.
const SPRINTS = [{ id: 41, name: '2026Q4', state: 'active', startDate: '2026-10-01' }];
const GROUPS = [{ id: 'grp-a', name: 'Alpha', teamIds: ['team-a1', 'team-a2'] }];

const json = (route, body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

async function installClosedEntryFixture(page, { prefs = {}, capsule = null } = {}) {
    const calls = [];
    page.on('request', (request) => {
        const url = new URL(request.url());
        if (url.pathname.startsWith('/api/')) calls.push(url.pathname);
    });
    await installDashboardShell(page);
    await page.route(/https?:\/\/[^/]+\/\?v=[^#]*$/, route => route.fulfill({ status: 200, contentType: 'text/html', body: dashboardHtml }));
    await page.addInitScript(({ prefsKey, savedPrefs, resumeKey, savedCapsule }) => {
        if (window.sessionStorage.getItem('my_team_closed_fixture_seeded')) return;
        window.sessionStorage.setItem('my_team_closed_fixture_seeded', 'true');
        window.localStorage.setItem(prefsKey, JSON.stringify(savedPrefs));
        if (savedCapsule) window.sessionStorage.setItem(resumeKey, JSON.stringify({ ...savedCapsule, capturedAt: Date.now() }));
    }, {
        prefsKey: PREFS_KEY, resumeKey: AUTH_RESUME_KEY, savedCapsule: capsule,
        savedPrefs: { selectedView: 'eng', selectedSprint: 41, sprintName: '2026Q4', activeGroupId: 'grp-a', ...prefs },
    });
    await page.route('**/frontend/dist/dashboard.js', route => route.fulfill({ status: 200, contentType: 'application/javascript', body: dashboardJs }));
    await page.route('**/api/**', async (route) => {
        const url = new URL(route.request().url());
        if (url.pathname === '/api/auth/refresh') return route.fulfill({ status: 204, body: '' });
        if (url.pathname === '/api/auth/csrf') return json(route, { csrfToken: 'csrf-token' });
        if (url.pathname === '/api/auth/status') return json(route, { authMode: 'atlassian_oauth', authenticated: true, email: 'profile@example.com' });
        if (url.pathname === '/api/epm/access') return json(route, { state: 'disabled', epmHomeReadAvailable: false });
        if (url.pathname === '/api/analytics/context') return json(route, { enabled: false });
        if (url.pathname === '/api/config') {
            return json(route, {
                jiraUrl: 'https://jira.example', capacityProject: '', authMode: 'atlassian_oauth', groupQueryTemplateEnabled: false,
                settingsAdminOnly: false, userCanEditSettings: true, projectsConfigured: true, environmentConfigExists: true,
                epmViewEnabled: false, epmHomeReadAvailable: false, epm: { version: 2, labelPrefix: '', scope: {}, projects: {} },
                viewConfig: { workspaceId: 'workspace-test', viewConfigId: 'view-test', view: { epm: { version: 2, labelPrefix: '', scope: {}, projects: {} } } },
            });
        }
        if (url.pathname === '/api/version') return json(route, { enabled: false });
        if (url.pathname === '/api/groups-config') {
            return json(route, { version: 1, configRevision: 1, source: 'workspace_db', defaultGroupId: 'grp-a', groups: GROUPS,
                preferences: { onboardingRequired: false, onboardingDone: true, completedOnboardingModules: ['catch-up', 'configuration', 'planning', 'board', 'statistics'],
                    customized: false, visibleGroupIds: [], effectiveVisibleGroupIds: ['grp-a'], activeGroupId: 'grp-a' } });
        }
        if (url.pathname === '/api/projects/selected') return json(route, { selected: [] });
        if (url.pathname === '/api/sprints') return json(route, { sprints: SPRINTS });
        if (url.pathname === '/api/stats/priority-weights-config') return json(route, { weights: [], source: 'test' });
        if (url.pathname === '/api/eng/story-readiness') return json(route, { schemaVersion: 1, complete: true, scope: {}, epics: [] });
        if (url.pathname === '/api/tasks-with-team-name') return json(route, { issues: [], epics: {}, epicsInScope: [], names: {} });
        if (url.pathname === '/api/missing-info') return json(route, { issues: [], epics: [], count: 0, epicCount: 0 });
        if (url.pathname === '/api/backlog-epics') return json(route, { epics: [] });
        if (url.pathname === '/api/capacity') return json(route, { enabled: false, capacity: [], teams: [], totalCapacity: 0 });
        if (url.pathname === '/api/dependencies') return json(route, { dependencies: {} });
        return json(route, {});
    });
    return calls;
}

const engMode = (page, name) => page.locator('.view-selector .eng-mode-control').getByRole('radio', { name });
const myTeamCalls = calls => calls.filter(pathname => pathname.startsWith('/api/my-team'));

async function expectCatchUpWithoutMyTeam(page, calls) {
    await expect(engMode(page, 'Catch Up')).toHaveAttribute('aria-checked', 'true');
    // Catch Up's own Department load ran, so the page is settled on Catch Up and not merely still loading.
    await expect.poll(() => calls.includes('/api/tasks-with-team-name')).toBe(true);
    await expect(engMode(page, 'My Team')).toHaveCount(0);
    expect(myTeamCalls(calls)).toEqual([]);
}

test('test_seeded_mode_my_team_link_opens_catch_up_with_zero_my_team_requests', async ({ page }) => {
    const calls = await installClosedEntryFixture(page);
    await page.goto(`${appBaseUrl}/?v=1&mode=my-team&group=grp-a&sprint=2026Q4&team=team-a1`, { waitUntil: 'domcontentloaded' });
    await expectCatchUpWithoutMyTeam(page, calls);
    expect(page.url()).toBe(`${appBaseUrl}/`);
});

test('test_auth_resume_capsule_with_my_team_engmode_opens_catch_up_with_zero_my_team_requests', async ({ page }) => {
    const calls = await installClosedEntryFixture(page, {
        capsule: {
            version: 1, principal: { workspaceId: 'workspace-test', viewConfigId: 'view-test' },
            view: { selectedView: 'eng', activeGroupId: 'grp-a', selectedSprint: '41', engMode: 'my-team', settingsOpen: false, settingsTab: 'teams' },
            planning: { scopeKey: 'planning::41::grp-a', selectedTaskKeys: [], selectedTeams: ['all'], selectionMode: 'manual' },
        },
    });
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'domcontentloaded' });
    // The capsule is gone once it was refused or applied, so the mode read below is the resumed one, not the initial default.
    await expect.poll(() => page.evaluate(key => window.sessionStorage.getItem(key), AUTH_RESUME_KEY)).toBe(null);
    await expectCatchUpWithoutMyTeam(page, calls);
});

test('test_saved_my_team_preference_opens_catch_up_with_zero_my_team_requests', async ({ page }) => {
    const calls = await installClosedEntryFixture(page, { prefs: { showMyTeam: true, showPlanning: false, showStats: false, showBoard: false } });
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'domcontentloaded' });
    await expectCatchUpWithoutMyTeam(page, calls);
});
