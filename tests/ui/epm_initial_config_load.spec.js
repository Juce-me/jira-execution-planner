const { test, expect } = require('@playwright/test');
const { appBaseUrl, installDashboardShell } = require('./epm_view_fixture');

const epmConfig = {
    version: 2,
    labelPrefix: 'rnd_project_',
    scope: { rootGoalKey: 'ROOT-100', subGoalKey: 'CHILD-200' },
    issueTypes: {
        initiative: ['Initiative'],
        epic: ['Epic'],
        leaf: ['Story', 'Task', 'Sub-task', 'Subtask', 'Bug'],
    },
    projects: {
        'home-1': {
            id: 'home-1',
            homeProjectId: 'home-1',
            name: 'AI for RFP creation',
            label: 'rnd_project_rfp_ai',
        },
    },
};

const epmProject = {
    id: 'home-1',
    homeProjectId: 'home-1',
    name: 'AI for RFP creation',
    displayName: 'AI for RFP creation',
    label: 'rnd_project_rfp_ai',
    stateValue: 'ON_TRACK',
    stateLabel: 'On track',
    tabBucket: 'active',
    latestUpdateDate: '2026-04-29',
    latestUpdateSnippet: 'Project is ready for sprint review.',
    homeUrl: 'https://home.atlassian.com/project/home-1',
    resolvedLinkage: { labels: ['rnd_project_rfp_ai'], epicKeys: [] },
    matchState: 'home-linked',
};

async function mockDashboardLoad(page, projectId = '') {
    const calls = [];
    await installDashboardShell(page);
    await page.addInitScript(selectedId => {
        window.localStorage.setItem('jira_dashboard_ui_prefs_v1', JSON.stringify({
            selectedView: 'epm',
            epmTab: 'active',
            epmSelectedProjectId: selectedId,
            selectedSprint: 34625,
        }));
    }, projectId);
    await page.route('**/api/**', route => {
        const url = new URL(route.request().url());
        calls.push(`${route.request().method()} ${url.pathname}`);
        const json = (body) => route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(body),
        });
        if (url.pathname === '/api/config') {
            return json({
                jiraUrl: 'https://jira.example',
                capacityProject: '',
                groupQueryTemplateEnabled: false,
                settingsAdminOnly: false,
                userCanEditSettings: true,
                projectsConfigured: true,
                authMode: 'atlassian_oauth',
                epmViewEnabled: true,
                epmHomeReadAvailable: true,
                epm: epmConfig,
            });
        }
        if (url.pathname === '/api/epm/access') {
            return json({ state: 'available', epmHomeReadAvailable: true });
        }
        if (url.pathname === '/api/auth/refresh') {
            return route.fulfill({ status: 204, body: '' });
        }
        if (url.pathname === '/api/sprints') {
            return json({ sprints: [{ id: 34625, name: '2026Q2', state: 'active' }] });
        }
        if (url.pathname === '/api/epm/projects/rollup/all') {
            return json({
                projects: [{ project: epmProject, rollup: { emptyRollup: true } }],
                duplicates: {},
                truncated: false,
                fallback: true,
            });
        }
        if (url.pathname === '/api/epm/projects/home-1/rollup') return json({ emptyRollup: true });
        if (url.pathname === '/api/epm/projects') {
            return json({ projects: [epmProject] });
        }
        return json({});
    });
    return calls;
}

test('EPM view loads saved config from initial user config without opening Settings', async ({ page }) => {
    const calls = await mockDashboardLoad(page);

    await page.goto(appBaseUrl);

    await expect(page.locator('.epm-project-board-name', { hasText: 'AI for RFP creation' })).toBeVisible();
    await page.getByRole('button', { name: 'Show Jira rollup for AI for RFP creation' }).click();
    await expect(page.getByText('No issues in this scope.')).toBeVisible();
    expect(calls).toContain('GET /api/config');
    expect(calls).toContain('GET /api/epm/projects/rollup/all');
    expect(calls).not.toContain('POST /api/epm/projects/configuration');
    // Reads are gated by the private checkbox + Home scopes + one access decision, never by a Home token connection.
    expect(calls.filter(call => call === 'GET /api/epm/access')).toHaveLength(1);
    expect(calls).not.toContain('GET /api/me/connections/home-token');
    await page.screenshot({ path: 'tmp/h4c/epm-initial-load-from-user-config.png', fullPage: true, animations: 'disabled' });
});

test('Home cards are usable while the single aggregate Jira request is pending', async ({ page }) => {
    const calls = await mockDashboardLoad(page);
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    await page.route('**/api/epm/projects/rollup/all*', async route => {
        await pending;
        await route.fallback();
    });
    const requested = page.waitForRequest('**/api/epm/projects/rollup/all*');
    await page.goto(appBaseUrl);
    await requested;
    const board = page.locator('.epm-project-board');
    try {
        await page.screenshot({ path: 'tmp/h4c/epm-pending.png', animations: 'disabled' });
        await expect(board.getByText(epmProject.name)).toBeVisible();
        const toggle = board.getByRole('button', { name: /Show Jira rollup/ });
        await toggle.click();
        await expect(board.getByText('Loading Jira issues')).toBeVisible();
        await expect(board.getByText('No issues in this scope.')).toHaveCount(0);
    } finally {
        release();
    }
    await expect(board.getByText('No issues in this scope.')).toBeVisible();
    expect(calls.filter(call => call === 'GET /api/epm/projects/rollup/all')).toHaveLength(1);
});

test('saved single project fetches Jira once when Home metadata arrives', async ({ page }) => {
    const calls = await mockDashboardLoad(page, 'home-1');
    const sprintReady = page.waitForResponse('**/api/sprints*');
    await page.route('**/api/epm/access*', async route => {
        await sprintReady;
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        await route.fallback();
    });
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    await page.route('**/api/epm/projects/home-1/rollup*', async route => {
        await pending;
        await route.fallback();
    });
    const requested = page.waitForRequest('**/api/epm/projects/home-1/rollup*');
    await page.goto(appBaseUrl);
    await requested;
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    release();
    await expect(page.getByText('No Jira work found')).toBeVisible();
    expect(calls.filter(call => call.endsWith('/rollup'))).toHaveLength(1);
});

for (const available of [true, false]) {
    test(`saved EPM waits for access before starting ENG work (available=${available})`, async ({ page }) => {
        const calls = await mockDashboardLoad(page);
        const group = { id: 'platform', name: 'Platform', teamIds: ['team-platform'] };
        await page.route('**/api/groups-config*', route => route.fulfill({ json: {
            version: 1, groups: [group], defaultGroupId: group.id, source: 'workspace_db',
            preferences: { customized: true, preferenceExists: true, onboardingRequired: false, onboardingDone: true,
                visibleGroupIds: [group.id], activeGroupId: group.id, effectiveVisibleGroupIds: [group.id] },
        } }));
        let release;
        const pending = new Promise(resolve => { release = resolve; });
        await page.route('**/api/epm/access*', async route => {
            await pending;
            await route.fulfill({ json: { state: available ? 'available' : 'disabled', epmHomeReadAvailable: available } });
        });
        const engReads = () => calls.filter(call => /tasks-with-team-name|missing-info/.test(call));
        await page.goto(appBaseUrl);
        try {
            await expect.poll(() => calls.includes('GET /api/sprints')).toBe(true);
            await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
            expect(engReads()).toEqual([]);
        } finally {
            release();
        }
        if (available) {
            await expect(page.locator('.epm-project-board-name')).toBeVisible();
            expect(engReads()).toEqual([]);
        } else {
            await expect.poll(engReads).not.toEqual([]);
        }
    });
}
