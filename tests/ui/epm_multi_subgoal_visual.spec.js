const { test, expect } = require('@playwright/test');
const { installDashboardShell } = require('./epm_view_fixture');

const baseUrl = process.env.JEP_TEST_BASE_URL || 'http://127.0.0.1:5050';
const screenshotDir = '/tmp/epm-multi-subgoal-qa';

function project(tab, key, label) {
    const stateByTab = {
        active: ['ON_TRACK', 'On track'],
        backlog: ['PAUSED', 'Paused'],
        archived: ['DONE', 'Done'],
    };
    const [stateValue, stateLabel] = stateByTab[tab] || stateByTab.active;
    const subGoalName = key === 'CHILD-A' ? '[EPM] BidSwitch' : '[EPM] AI Labs';
    return {
        id: `${tab}-${key.toLowerCase()}`,
        homeProjectId: `${tab}-${key.toLowerCase()}`,
        name: `${tab[0].toUpperCase()}${tab.slice(1)} ${label}`,
        displayName: `${tab[0].toUpperCase()}${tab.slice(1)} ${label}`,
        label: `rnd_project_${tab}_${key.toLowerCase()}`,
        stateValue,
        stateLabel,
        tabBucket: tab,
        latestUpdateDate: '2026-05-04',
        latestUpdateSnippet: `${label} update`,
        homeUrl: `https://home.example/${tab}-${key.toLowerCase()}`,
        resolvedLinkage: { labels: [`rnd_project_${tab}_${key.toLowerCase()}`], epicKeys: [] },
        matchState: 'home-linked',
        subGoalKeys: [key],
        subGoals: [{ key, name: subGoalName }],
    };
}

function projectsFor(url) {
    const tab = url.searchParams.get('tab') || 'active';
    const narrowed = (url.searchParams.get('subGoalKeys') || '').split(',').filter(Boolean);
    const keys = narrowed.length ? narrowed : ['CHILD-A', 'CHILD-B'];
    return keys.map((key) => project(tab, key, key === 'CHILD-A' ? 'Alpha' : 'Beta'));
}

function emptyRollup(project) {
    return {
        project,
        rollup: {
            metadataOnly: false,
            emptyRollup: true,
            truncated: false,
            truncatedQueries: [],
            initiatives: {},
            rootEpics: {},
            orphanStories: [],
        },
    };
}

function boxesOverlap(a, b) {
    return (
        a.x < b.x + b.width &&
        a.x + a.width > b.x &&
        a.y < b.y + b.height &&
        a.y + a.height > b.y
    );
}

async function box(locator) {
    const rect = await locator.boundingBox();
    expect(rect).not.toBeNull();
    return rect;
}

test('EPM multi sub-goal visual smoke', async ({ page }) => {
    await installDashboardShell(page);
    await page.addInitScript(() => {
        window.localStorage.setItem('jira_dashboard_ui_prefs_v1', JSON.stringify({
            selectedView: 'epm',
            epmTab: 'active',
            epmSelectedProjectId: '',
            selectedSprint: 42,
            sprintName: 'Sprint 42',
        }));
    });
    await page.route('**/api/**', route => {
        const url = new URL(route.request().url());
        const json = (body) => route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(body),
        });
        if (url.pathname === '/api/config') {
            return json({
                jiraUrl: 'https://jira.example',
                projectsConfigured: true,
                settingsAdminOnly: false,
                userCanEditSettings: true,
                authMode: 'atlassian_oauth',
                epmViewEnabled: true,
                epmHomeReadAvailable: true,
                epm: {
                    version: 2,
                    labelPrefix: 'rnd_project_',
                    scope: { rootGoalKey: 'ROOT-100', subGoalKeys: ['CHILD-A', 'CHILD-B'] },
                    issueTypes: { initiative: ['Initiative'], epic: ['Epic'], leaf: ['Story', 'Task'] },
                    projects: {},
                },
            });
        }
        if (url.pathname === '/api/auth/refresh') {
            return route.fulfill({ status: 204, body: '' });
        }
        if (url.pathname === '/api/epm/access') {
            return json({ state: 'available', epmHomeReadAvailable: true });
        }
        if (url.pathname === '/api/sprints') {
            return json({ sprints: [{ id: 42, name: 'Sprint 42', state: 'active' }] });
        }
        if (url.pathname === '/api/epm/projects') {
            return json({ projects: projectsFor(url) });
        }
        if (url.pathname === '/api/epm/projects/rollup/all') {
            return json({
                projects: projectsFor(url).map(emptyRollup),
                duplicates: {},
                truncated: false,
                fallback: true,
            });
        }
        return json({});
    });

    await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
    await expect(page.locator('.epm-project-board-name', { hasText: 'Active Alpha' })).toBeVisible();
    await expect(page.locator('.epm-project-board-name', { hasText: 'Active Beta' })).toBeVisible();
    await page.screenshot({ path: `${screenshotDir}/active-multiple-subgoals.png`, fullPage: true });

    await page.getByRole('button', { name: 'Filter EPM sub-goals' }).click();
    await expect(page.locator('.epm-subgoal-option-name', { hasText: 'BidSwitch' })).toBeVisible();
    await expect(page.locator('.epm-subgoal-option-key', { hasText: 'CHILD-A' })).toBeVisible();
    await expect(page.locator('.epm-subgoal-option-name', { hasText: '[EPM]' })).toHaveCount(0);
    await page.screenshot({ path: `${screenshotDir}/active-subgoal-dropdown-open.png`, fullPage: true });
    await page.locator('[data-sub-goal-key="CHILD-A"]').click();
    await expect(page.locator('.epm-project-board-name', { hasText: 'Active Alpha' })).toHaveCount(0);
    await expect(page.locator('.epm-project-board-name', { hasText: 'Active Beta' })).toBeVisible();
    await page.screenshot({ path: `${screenshotDir}/active-deselected-subgoal.png`, fullPage: true });

    await page.getByRole('radio', { name: 'Backlog' }).first().click();
    await expect(page.locator('.epm-project-board-name', { hasText: 'Backlog Beta' })).toBeVisible();
    await page.screenshot({ path: `${screenshotDir}/backlog-narrowed-subgoal.png`, fullPage: true });

    await page.getByRole('radio', { name: 'Archived' }).first().click();
    await expect(page.locator('.epm-project-board-name', { hasText: 'Archived Beta' })).toBeVisible();
    await page.screenshot({ path: `${screenshotDir}/archived-narrowed-subgoal.png`, fullPage: true });
});

test('EPM sub-goal filter resolves saved sibling names before narrowing', async ({ page }) => {
    await installDashboardShell(page);
    await page.addInitScript(() => {
        window.localStorage.setItem('jira_dashboard_ui_prefs_v1', JSON.stringify({
            selectedView: 'epm',
            epmTab: 'active',
            epmSelectedProjectId: '',
            selectedSprint: 42,
            sprintName: 'Sprint 42',
        }));
    });
    await page.route('**/api/**', route => {
        const url = new URL(route.request().url());
        const json = (body) => route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(body),
        });
        if (url.pathname === '/api/config') {
            return json({
                jiraUrl: 'https://jira.example',
                projectsConfigured: true,
                settingsAdminOnly: false,
                userCanEditSettings: true,
                authMode: 'atlassian_oauth',
                epmViewEnabled: true,
                epmHomeReadAvailable: true,
                epm: {
                    version: 2,
                    labelPrefix: 'rnd_project_',
                    scope: { rootGoalKey: 'ROOT-100', subGoalKeys: ['CHILD-A', 'CHILD-B'] },
                    issueTypes: { initiative: ['Initiative'], epic: ['Epic'], leaf: ['Story', 'Task'] },
                    projects: {},
                },
            });
        }
        if (url.pathname === '/api/auth/refresh') {
            return route.fulfill({ status: 204, body: '' });
        }
        if (url.pathname === '/api/epm/access') {
            return json({ state: 'available', epmHomeReadAvailable: true });
        }
        if (url.pathname === '/api/sprints') {
            return json({ sprints: [{ id: 42, name: 'Sprint 42', state: 'active' }] });
        }
        if (url.pathname === '/api/epm/goals' && url.searchParams.get('rootGoalKey') === 'ROOT-100') {
            return json({
                goals: [
                    { key: 'CHILD-A', name: '[EPM] BidSwitch' },
                    { key: 'CHILD-B', name: '[EPM] AI Labs' },
                ],
            });
        }
        if (url.pathname === '/api/epm/projects') {
            const narrowed = (url.searchParams.get('subGoalKeys') || '').split(',').filter(Boolean);
            return json({ projects: narrowed.length ? projectsFor(url) : [project('active', 'CHILD-A', 'Alpha')] });
        }
        if (url.pathname === '/api/epm/projects/rollup/all') {
            const narrowed = (url.searchParams.get('subGoalKeys') || '').split(',').filter(Boolean);
            const projects = narrowed.length ? projectsFor(url) : [project('active', 'CHILD-A', 'Alpha')];
            return json({
                projects: projects.map(emptyRollup),
                duplicates: {},
                truncated: false,
                fallback: true,
            });
        }
        return json({});
    });

    await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Filter EPM sub-goals' }).click();
    await expect(page.locator('[data-sub-goal-key="CHILD-B"] .epm-subgoal-option-name')).toHaveText('AI Labs');
    await expect(page.locator('[data-sub-goal-key="CHILD-B"] .epm-subgoal-option-key')).toHaveText('CHILD-B');
    await page.screenshot({ path: `${screenshotDir}/saved-sibling-subgoal-name.png`, fullPage: true });
});

test('EPM control dropdowns size to short labels and long options', async ({ page }) => {
    const viewportWidth = 900;
    await page.setViewportSize({ width: viewportWidth, height: 720 });
    await installDashboardShell(page);
    await page.addInitScript(() => {
        window.localStorage.setItem('jira_dashboard_ui_prefs_v1', JSON.stringify({
            selectedView: 'epm',
            epmTab: 'active',
            epmSelectedProjectId: '',
            selectedSprint: 42,
            sprintName: '2026Q2',
        }));
    });
    const projects = [
        project('active', 'CHILD-A', 'AI for RFP creation'),
        {
            ...project('active', 'CHILD-B', 'Data Partnership Support Revenue Share Fee Model'),
            name: 'Data Partnership: Support Revenue Share Fee Model',
            displayName: 'Data Partnership: Support Revenue Share Fee Model',
        },
    ];
    await page.route('**/api/**', route => {
        const url = new URL(route.request().url());
        const json = (body) => route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(body),
        });
        if (url.pathname === '/api/config') {
            return json({
                jiraUrl: 'https://jira.example',
                projectsConfigured: true,
                settingsAdminOnly: false,
                userCanEditSettings: true,
                authMode: 'atlassian_oauth',
                epmViewEnabled: true,
                epmHomeReadAvailable: true,
                epm: {
                    version: 2,
                    labelPrefix: 'rnd_project_',
                    scope: { rootGoalKey: 'ROOT-100', subGoalKeys: ['CHILD-A', 'CHILD-B'] },
                    issueTypes: { initiative: ['Initiative'], epic: ['Epic'], leaf: ['Story', 'Task'] },
                    projects: {},
                },
            });
        }
        if (url.pathname === '/api/auth/refresh') {
            return route.fulfill({ status: 204, body: '' });
        }
        if (url.pathname === '/api/epm/access') {
            return json({ state: 'available', epmHomeReadAvailable: true });
        }
        if (url.pathname === '/api/sprints') {
            return json({
                sprints: [
                    { id: 44, name: '2026Q4', state: 'future' },
                    { id: 43, name: '2026Q3', state: 'future' },
                    { id: 42, name: '2026Q2', state: 'active' },
                ],
            });
        }
        if (url.pathname === '/api/epm/goals' && url.searchParams.get('rootGoalKey') === 'ROOT-100') {
            return json({
                goals: [
                    { key: 'CHILD-A', name: '[EPM] BidSwitch' },
                    { key: 'CHILD-B', name: '[EPM] AI Labs' },
                ],
            });
        }
        if (url.pathname === '/api/epm/projects') {
            return json({ projects });
        }
        if (url.pathname === '/api/epm/projects/rollup/all') {
            return json({
                projects: projects.map(emptyRollup),
                duplicates: {},
                truncated: false,
                fallback: true,
            });
        }
        return json({});
    });

    await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
    const controls = page.locator('.view-filters').first();
    const mainSprint = controls.locator('.sprint-dropdown').first();
    const mainProject = controls.locator('.epm-project-dropdown');
    const mainSubGoal = controls.locator('.epm-subgoal-dropdown');
    const mainSort = controls.locator('.epm-sort-dropdown');
    await expect(mainSprint).toBeVisible();
    await expect(mainProject).toBeVisible();
    await expect(mainSubGoal).toBeVisible();
    await expect(mainSort).toBeVisible();
    await expect(mainSprint).not.toHaveClass(/header-filter-dropdown/);
    await expect(mainProject).not.toHaveClass(/header-filter-dropdown/);
    await expect(mainSubGoal).not.toHaveClass(/header-filter-dropdown/);
    await expect(mainSort).not.toHaveClass(/header-filter-dropdown/);
    await expect(controls.getByRole('button', { name: 'Select sprint' })).toBeVisible();

    const sprintToggle = controls.locator('.sprint-dropdown-toggle').first();
    await expect(controls.getByRole('button', { name: 'Select sprint' })).toBeVisible();
    await sprintToggle.click();
    const sprintPanel = controls.locator('.sprint-dropdown').first().locator('.sprint-dropdown-panel');
    await expect(sprintPanel).toBeVisible();
    const sprintToggleBox = await box(sprintToggle);
    const sprintPanelBox = await box(sprintPanel);
    expect(sprintToggleBox.width).toBeLessThan(200);
    expect(sprintPanelBox.width).toBeGreaterThanOrEqual(sprintToggleBox.width);
    expect(sprintPanelBox.width).toBeLessThanOrEqual(sprintToggleBox.width + 40);

    const subGoalToggle = controls.getByRole('button', { name: 'Filter EPM sub-goals' });
    await subGoalToggle.click();
    const subGoalPanel = controls.locator('.epm-subgoal-dropdown .sprint-dropdown-panel');
    await expect(subGoalPanel).toBeVisible();
    const subGoalToggleBox = await box(subGoalToggle);
    const subGoalPanelBox = await box(subGoalPanel);
    expect(subGoalPanelBox.width).toBeLessThanOrEqual(subGoalToggleBox.width + 2);

    const projectToggle = controls.getByRole('button', { name: 'Select Project' });
    await projectToggle.click();
    const projectPanel = controls.locator('.epm-project-dropdown .sprint-dropdown-panel');
    await expect(projectPanel).toBeVisible();
    const projectToggleBox = await box(projectToggle);
    const projectPanelBox = await box(projectPanel);
    expect(projectToggleBox.width).toBeLessThan(180);
    expect(projectPanelBox.width).toBeGreaterThan(projectToggleBox.width + 40);
    expect(projectPanelBox.x + projectPanelBox.width).toBeLessThanOrEqual(viewportWidth - 8);
    await page.screenshot({ path: `${screenshotDir}/control-dropdown-widths.png`, fullPage: false });
});

test('EPM compact sticky controls show project picker without settings or state tabs', async ({ page }) => {
    const viewportWidth = 1180;
    await page.setViewportSize({ width: viewportWidth, height: 680 });
    await installDashboardShell(page);
    await page.addInitScript(() => {
        window.localStorage.setItem('jira_dashboard_ui_prefs_v1', JSON.stringify({
            selectedView: 'epm',
            epmTab: 'active',
            epmSelectedProjectId: '',
            selectedSprint: 42,
            sprintName: '2026Q2',
        }));
    });
    const projects = [
        project('active', 'CHILD-A', 'Alpha'),
        project('active', 'CHILD-B', 'Beta'),
        project('active', 'CHILD-A', 'Gamma'),
        project('active', 'CHILD-B', 'Delta'),
        project('active', 'CHILD-A', 'Epsilon'),
        project('active', 'CHILD-B', 'Zeta'),
    ].map((item, index) => ({
        ...item,
        id: `${item.id}-${index}`,
        homeProjectId: `${item.homeProjectId}-${index}`,
        displayName: `${item.displayName} Project ${index + 1}`,
        name: `${item.name} Project ${index + 1}`,
    }));
    await page.route('**/api/**', route => {
        const url = new URL(route.request().url());
        const json = (body) => route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(body),
        });
        if (url.pathname === '/api/config') {
            return json({
                jiraUrl: 'https://jira.example',
                projectsConfigured: true,
                settingsAdminOnly: false,
                userCanEditSettings: true,
                authMode: 'atlassian_oauth',
                epmViewEnabled: true,
                epmHomeReadAvailable: true,
                epm: {
                    version: 2,
                    labelPrefix: 'rnd_project_',
                    scope: { rootGoalKey: 'ROOT-100', subGoalKeys: ['CHILD-A', 'CHILD-B'] },
                    issueTypes: { initiative: ['Initiative'], epic: ['Epic'], leaf: ['Story', 'Task'] },
                    projects: {},
                },
            });
        }
        if (url.pathname === '/api/auth/refresh') {
            return route.fulfill({ status: 204, body: '' });
        }
        if (url.pathname === '/api/epm/access') {
            return json({ state: 'available', epmHomeReadAvailable: true });
        }
        if (url.pathname === '/api/sprints') {
            return json({
                sprints: [
                    { id: 43, name: '2026Q3', state: 'future' },
                    { id: 42, name: '2026Q2', state: 'active' },
                ],
            });
        }
        if (url.pathname === '/api/epm/goals' && url.searchParams.get('rootGoalKey') === 'ROOT-100') {
            return json({
                goals: [
                    { key: 'CHILD-A', name: '[EPM] BidSwitch' },
                    { key: 'CHILD-B', name: '[EPM] AI Labs' },
                ],
            });
        }
        if (url.pathname === '/api/epm/projects') {
            return json({ projects });
        }
        if (url.pathname === '/api/epm/projects/rollup/all') {
            return json({
                projects: projects.map(emptyRollup),
                duplicates: {},
                truncated: false,
                fallback: true,
            });
        }
        return json({});
    });

    await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
    await expect(page.locator('.epm-project-board')).toHaveCount(projects.length);
    await page.evaluate(() => window.scrollTo(0, 420));
    const sticky = page.locator('.compact-sticky-header.is-visible');
    await expect(sticky).toBeVisible();
    const compactSprint = sticky.locator('.sprint-dropdown').first();
    const compactProject = sticky.locator('.epm-project-dropdown');
    const compactSubGoal = sticky.locator('.epm-subgoal-dropdown');
    const compactSort = sticky.locator('.epm-sort-dropdown');
    await expect(compactSprint).toBeVisible();
    await expect(compactProject).toBeVisible();
    await expect(compactSubGoal).toBeVisible();
    await expect(compactSort).toBeVisible();
    await expect(compactSprint).not.toHaveClass(/header-filter-dropdown/);
    await expect(compactProject).not.toHaveClass(/header-filter-dropdown/);
    await expect(compactSubGoal).not.toHaveClass(/header-filter-dropdown/);
    await expect(compactSort).not.toHaveClass(/header-filter-dropdown/);
    await expect(sticky.getByRole('button', { name: 'Select sprint' })).toBeVisible();
    await expect(sticky.getByRole('button', { name: 'Filter EPM sub-goals' })).toBeVisible();
    await expect(sticky.getByRole('button', { name: 'Select Project' })).toBeVisible();
    await expect(sticky.getByRole('button', { name: 'Expand all projects' })).toBeVisible();
    await expect(sticky.getByRole('button', { name: 'Open EPM settings' })).toHaveCount(0);
    await expect(sticky.getByRole('radiogroup', { name: 'EPM project state' })).toHaveCount(0);
    await expect(sticky.locator('.epm-project-collapse-all-icon')).toBeVisible();
    await expect(sticky.locator('.epm-project-collapse-all-stack rect')).toHaveCount(3);
    await expect(sticky.locator('.epm-project-collapse-all-arrows path')).toHaveCount(4);

    const sprintBox = await box(sticky.getByRole('button', { name: 'Select sprint' }));
    const subGoalBox = await box(sticky.getByRole('button', { name: 'Filter EPM sub-goals' }));
    const projectToggle = sticky.getByRole('button', { name: 'Select Project' });
    const projectBox = await box(projectToggle);
    const collapseBox = await box(sticky.getByRole('button', { name: 'Expand all projects' }));
    expect(boxesOverlap(sprintBox, subGoalBox)).toBe(false);
    expect(boxesOverlap(subGoalBox, projectBox)).toBe(false);
    expect(boxesOverlap(projectBox, collapseBox)).toBe(false);

    await projectToggle.click();
    const projectPanel = sticky.locator('.epm-project-dropdown .sprint-dropdown-panel');
    await expect(projectPanel).toBeVisible();
    await expect(projectPanel.locator('[data-project-id=""]')).toHaveText('All projects');
    await expect(projectPanel.locator('[data-project-id]').first()).toBeVisible();
    const projectPanelBox = await box(projectPanel);
    expect(projectPanelBox.y).toBeGreaterThanOrEqual(projectBox.y + projectBox.height - 1);
    expect(projectPanelBox.x + projectPanelBox.width).toBeLessThanOrEqual(viewportWidth - 8);
    await page.screenshot({ path: `${screenshotDir}/compact-sticky-project-picker.png`, fullPage: false });
});

test('EPM Scenario surface hides the Project picker, Sort, Sub-goals, state tabs and collapse-all in the main and compact headers', async ({ page }) => {
    await page.setViewportSize({ width: 1180, height: 680 });
    await installDashboardShell(page);
    await page.addInitScript(() => {
        window.localStorage.setItem('jira_dashboard_ui_prefs_v1', JSON.stringify({
            selectedView: 'epm', epmTab: 'active', epmSelectedProjectId: '', selectedSprint: 42, sprintName: '2026Q2',
        }));
    });
    const projects = ['Alpha', 'Beta', 'Gamma', 'Delta'].map((label, index) => ({
        ...project('active', index % 2 ? 'CHILD-B' : 'CHILD-A', label),
        id: `active-${index}`, homeProjectId: `active-${index}`, displayName: `Active ${label}`, name: `Active ${label}`,
    }));
    const group = { id: 'platform', name: 'Platform', teamIds: ['team-platform'] };
    await page.route('**/api/**', route => {
        const url = new URL(route.request().url());
        const json = (body) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
        if (url.pathname === '/api/config') {
            return json({
                jiraUrl: 'https://jira.example', projectsConfigured: true, settingsAdminOnly: false, userCanEditSettings: true,
                authMode: 'atlassian_oauth', epmViewEnabled: true, epmHomeReadAvailable: true,
                epm: {
                    version: 2, labelPrefix: 'rnd_project_',
                    scope: { rootGoalKey: 'ROOT-100', subGoalKeys: ['CHILD-A', 'CHILD-B'] },
                    issueTypes: { initiative: ['Initiative'], epic: ['Epic'], leaf: ['Story', 'Task'] }, projects: {},
                },
            });
        }
        if (url.pathname === '/api/auth/refresh') return route.fulfill({ status: 204, body: '' });
        if (url.pathname === '/api/epm/access') return json({ state: 'available', epmHomeReadAvailable: true });
        if (url.pathname === '/api/groups-config') {
            return json({
                version: 1, groups: [group], defaultGroupId: group.id, configRevision: 2, source: 'workspace_db',
                preferences: { customized: true, preferenceExists: true, onboardingRequired: false, onboardingDone: true, completedOnboardingModules: ['catch-up', 'configuration', 'planning', 'board', 'statistics'], visibleGroupIds: [group.id], activeGroupId: group.id, effectiveVisibleGroupIds: [group.id] },
            });
        }
        if (url.pathname === '/api/team-catalog') return json({ catalog: { 'team-platform': { id: 'team-platform', name: 'Platform Team' } }, meta: {} });
        if (url.pathname === '/api/teams') return json({ teams: [{ id: 'team-platform', name: 'Platform Team' }] });
        if (url.pathname === '/api/sprints') return json({ sprints: [{ id: 43, name: '2026Q3', state: 'future' }, { id: 42, name: '2026Q2', state: 'active' }] });
        if (url.pathname === '/api/epm/goals') return json({ goals: [{ key: 'CHILD-A', name: '[EPM] BidSwitch' }, { key: 'CHILD-B', name: '[EPM] AI Labs' }] });
        if (url.pathname === '/api/epm/projects') return json({ projects });
        if (url.pathname === '/api/epm/projects/rollup/all') {
            return json({ projects: projects.map(emptyRollup), duplicates: {}, truncated: false, fallback: true });
        }
        return json({});
    });
    await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
    const surface = page.locator('.view-filters .eng-mode-control');
    await expect(page.locator('.epm-project-board')).toHaveCount(projects.length);

    // Projects carries every control, in the main header and in the compact sticky header.
    const main = page.locator('.view-filters').first();
    for (const name of ['Select Project', 'Filter EPM sub-goals', 'Sort EPM projects']) {
        await expect(main.getByRole('button', { name })).toBeVisible();
    }
    await expect(main.getByRole('radio', { name: 'Backlog' })).toBeVisible();
    // Positive counts for every selector the absence check uses, so a zero count later cannot pass vacuously.
    await expect(page.getByRole('radiogroup', { name: 'EPM project state' })).toHaveCount(1);
    for (const selector of ['.epm-project-dropdown', '.epm-subgoal-dropdown', '.epm-sort-dropdown']) {
        await expect(main.locator(selector)).toHaveCount(1);
    }
    await expect(main.getByRole('button', { name: /^(Expand|Collapse) all projects$/ })).toHaveCount(1);
    await expect(main.locator('.epm-project-collapse-all-icon')).toHaveCount(1);

    await surface.getByRole('radio', { name: 'Scenario' }).click();
    await expect(page.locator('.scenario-title')).toBeVisible();
    const gone = async scope => {
        for (const name of ['Select Project', 'Filter EPM sub-goals', 'Sort EPM projects', /^(Expand|Collapse) all projects$/]) {
            await expect(scope.getByRole('button', { name })).toHaveCount(0);
        }
        await expect(scope.getByRole('radiogroup', { name: 'EPM project state' })).toHaveCount(0);
        await expect(scope.locator('.epm-project-dropdown, .epm-subgoal-dropdown, .epm-sort-dropdown, .epm-project-collapse-all-icon')).toHaveCount(0);
    };
    await gone(main);
    await expect(main.getByRole('button', { name: 'Select sprint' })).toBeVisible();
    await expect(main.getByRole('button', { name: 'Filter teams' })).toBeVisible();
    await expect(surface.getByRole('radio', { name: 'Scenario' })).toBeChecked();

    // The shared Sprint and Team controls and the surface switch stay clear of each other in the compact header.
    await page.evaluate(() => {
        const spacer = document.createElement('div');
        spacer.style.height = '2500px';
        document.querySelector('.container').appendChild(spacer);
        window.scrollTo(0, 420);
    });
    const sticky = page.locator('.compact-sticky-header.is-visible');
    await expect(sticky).toBeVisible();
    await gone(sticky);
    const sprint = await box(sticky.getByRole('button', { name: 'Select sprint' }));
    const teams = await box(sticky.getByRole('button', { name: 'Filter teams' }));
    const compactSwitch = await box(sticky.locator('.eng-mode-control'));
    expect(boxesOverlap(sprint, teams)).toBe(false);
    expect(boxesOverlap(teams, compactSwitch)).toBe(false);
    expect(boxesOverlap(sprint, compactSwitch)).toBe(false);

    // Back on Projects every control returns, in both headers.
    await sticky.locator('.eng-mode-control').getByRole('radio', { name: 'Projects' }).click();
    for (const name of ['Select Project', 'Filter EPM sub-goals', 'Sort EPM projects']) {
        await expect(sticky.getByRole('button', { name })).toBeVisible();
    }
    await expect(sticky.getByRole('button', { name: 'Expand all projects' })).toBeVisible();
});
