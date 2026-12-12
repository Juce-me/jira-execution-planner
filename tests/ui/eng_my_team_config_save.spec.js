// #311: saving the Settings configuration while My Team is open must leave My Team on its loaded state (never an endless
// "Loading My Team"), both from idle and while a readiness read is in flight. Synthetic data only.
const { test, expect } = require('@playwright/test');
const { appBaseUrl, readinessBody, DELIVERY_SUMMARIES, installMyTeamFixture, GROUPS } = require('./my_team_fixture');

const MY_TEAM_PREFS = { showMyTeam: true, showPlanning: false, showStats: false, showBoard: false };
const view = (page) => page.getByRole('region', { name: 'My Team' });
const readinessCalls = (calls) => calls.filter((call) => call.path === '/api/eng/story-readiness');

// Every config save bumps the shared and work-configuration revisions, as the real server does.
async function openAndInstallGroups(page, options, { sourceByRevision = null } = {}) {
    const calls = await installMyTeamFixture(page, { prefs: MY_TEAM_PREFS, delivery: true, ...options });
    let revision = 2;
    await page.route('**/api/config?**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
        jiraUrl: 'https://jira.example', capacityProject: '', authMode: 'atlassian_oauth', groupQueryTemplateEnabled: false, settingsAdminOnly: false, userCanEditSettings: true,
        projectsConfigured: true, environmentConfigExists: true, epmViewEnabled: false, epmHomeReadAvailable: false, sharedConfigRevision: revision,
        ...(sourceByRevision ? { sprintCatalogSource: sourceByRevision(revision) } : {}),
        epm: { version: 2, labelPrefix: '', scope: {}, projects: {} },
        viewConfig: { workspaceId: 'workspace-test', viewConfigId: 'view-test', view: { epm: { version: 2, labelPrefix: '', scope: {}, projects: {} } } },
        workConfigurationsEnabled: true, workConfigurationsPromoted: true, adminSettingsMissingByConfiguration: { delivery: [] },
        workConfigurationSummaries: DELIVERY_SUMMARIES.map((summary) => ({ ...summary, revision })),
    }) }));

    const groups = { version: 1, configRevision: 1, source: 'workspace_db', defaultGroupId: 'grp-a', groups: GROUPS.map((group) => ({ ...group, teamIds: [...group.teamIds] })) };
    await page.route('**/api/groups-config**', async (route) => {
        const request = route.request();
        if (request.method() === 'POST') {
            const body = request.postDataJSON() || {};
            groups.groups = body.groups || groups.groups;
            groups.configRevision += 1;
            revision += 1;
            return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...groups, preferences: undefined }) });
        }
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...groups, preferences: { onboardingRequired: false, onboardingDone: true,
            completedOnboardingModules: ['catch-up', 'configuration', 'planning', 'board', 'statistics'], customized: false, visibleGroupIds: [], effectiveVisibleGroupIds: groups.groups.map((group) => group.id), activeGroupId: 'grp-a' } }) });
    });
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'domcontentloaded' });
    await expect(view(page).locator('.my-team-strip')).toBeVisible({ timeout: 15000 });
    return calls;
}

async function saveSettings(page) {
    await page.getByRole('button', { name: 'Manage Departments' }).click();
    const dialog = page.getByRole('dialog').first();
    await dialog.locator('.remove-btn').nth(2).click();
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog).toHaveCount(0, { timeout: 10000 });
}

test('saving Settings from an idle My Team keeps it loaded', async ({ page }) => {
    const calls = await openAndInstallGroups(page, {});
    await expect.poll(() => readinessCalls(calls).length).toBeGreaterThan(0);
    await saveSettings(page);
    await page.waitForTimeout(1500);
    await expect(page.getByLabel('Loading My Team')).toHaveCount(0);
    await expect(view(page).locator('.my-team-strip')).toBeVisible();
});

test('saving Settings while a readiness read is in flight recovers to the loaded My Team', async ({ page }) => {
    let hold = false;
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const calls = await openAndInstallGroups(page, {
        readiness: async (url) => {
            if (hold) { await gate; }
            return { status: 200, body: readinessBody(url, []) };
        },
    });
    await expect.poll(() => readinessCalls(calls).length).toBeGreaterThan(0);
    hold = true;
    page.once('dialog', () => {});
    await page.getByRole('button', { name: 'Refresh tasks and sprints from Jira' }).click();
    await expect.poll(() => readinessCalls(calls).length).toBeGreaterThan(1);
    await saveSettings(page);
    await page.waitForTimeout(500);
    release();
    await page.waitForTimeout(1500);
    await expect(page.getByLabel('Loading My Team')).toHaveCount(0);
    await expect(view(page).locator('.my-team-strip')).toBeVisible();
    await expect.poll(() => readinessCalls(calls).length).toBeGreaterThan(2);
});

test('saving Settings while the Sprint catalog and every read are slow recovers', async ({ page }) => {
    const calls = await openAndInstallGroups(page, {});
    await page.route('**/api/**', async (route) => {
        const path = new URL(route.request().url()).pathname;
        if (['/api/sprints', '/api/my-team/teams', '/api/eng/story-readiness', '/api/config'].includes(path) && calls.length) await new Promise((resolve) => setTimeout(resolve, 700));
        return route.fallback();
    });
    await saveSettings(page);
    await page.waitForTimeout(6000);
    await expect(page.getByLabel('Loading My Team')).toHaveCount(0);
    await expect(view(page).locator('.my-team-strip')).toBeVisible();
});

// A save that changes the Sprint catalog source (identity) retires the held catalog; the app must read it again under the new source.
test('saving Settings that changes the Sprint catalog source reads the catalog again and recovers', async ({ page }) => {
    const source = (revision) => ({ identity: `sc1:source-${revision}`, browserContextId: 'browser-test' });
    const calls = await openAndInstallGroups(page, {}, { sourceByRevision: source });
    await page.route('**/api/sprints**', (route) => {
        const url = new URL(route.request().url());
        const revision = Number(url.searchParams.get('configurationRevision'));
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
            sprints: [{ id: 41, name: '2026Q4', state: 'active', startDate: '2026-10-01' }, { id: 40, name: '2026Q3', state: 'closed', startDate: '2026-07-01' }],
            context: { configurationId: url.searchParams.get('configurationId'), configurationRevision: revision },
            cache: { backend: 'postgresql', identity: source(revision).identity, browserContextId: 'browser-test', validatedAt: '2026-12-01T00:00:00Z', catalogVersion: 'v1', state: 'fresh' },
        }) });
    });
    await saveSettings(page);
    await page.waitForTimeout(4000);
    await expect(page.getByLabel('Loading My Team')).toHaveCount(0);
    await expect(view(page).locator('.my-team-strip')).toBeVisible();
});
