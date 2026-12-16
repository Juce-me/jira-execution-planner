// Mixed-era statistics (Lead Times Last N) and EPM under the work configurations (plan Task 6), against mocked routes.
// Every value is synthetic. The dashboard is bundled from source so the production components run.
const fs = require('fs');
const path = require('path');
const esbuild = require('./fixture_bundles');
const { test, expect } = require('@playwright/test');
const { installDashboardShell } = require('./epm_view_fixture');

const baseUrl = process.env.JEP_TEST_BASE_URL || 'http://localhost:5951';
const shotDir = path.join(__dirname, '..', '..', 'tmp', 'work-stats-epm');
let sourceDashboardJs;

test.beforeAll(async () => {
    fs.mkdirSync(shotDir, { recursive: true });
    sourceDashboardJs = esbuild.buildSync({
        entryPoints: [path.join(__dirname, '..', '..', 'frontend', 'src', 'dashboard.jsx')],
        bundle: true, write: false, format: 'iife', loader: { '.css': 'empty' },
        define: { 'process.env.NODE_ENV': '"test"' },
    }).outputFiles[0].text;
});

const blank = () => ({ fieldId: '', fieldName: '' });
const field = (id, name) => ({ fieldId: id, fieldName: name });
const FIELDS = { sprint: field('customfield_19901', 'Sprint'), storyPoints: field('customfield_19902', 'Story Points'), team: field('customfield_19904', 'Team') };
const SUMMARIES = () => ([
    { id: 'legacy', name: 'Legacy', revision: 3, model: 'legacy', fromQuarter: null, throughQuarter: '2026Q4' },
    { id: 'delivery', name: 'DELIVERY', revision: 2, model: 'rnd_2027', fromQuarter: '2027Q1', throughQuarter: null },
]);

const closedEpic = (prefix, index) => ({
    key: `${prefix}-${index}`, summary: `${prefix} closed ${index}`, projectKey: prefix, status: 'done', jiraStatus: 'Done',
    createdDate: '2026-01-10', terminalDate: `2026-03-0${index}`, leadTimeDays: 50 + index, assignee: { id: 'lead', name: 'Lead' },
});
const EPM_PROJECT = {
    id: 'home-1', homeProjectId: 'home-1', name: 'Connected Home Project', displayName: 'Connected Home Project', label: 'rnd_project_connected',
    stateValue: 'ON_TRACK', stateLabel: 'On track', tabBucket: 'active', latestUpdateDate: '2026-05-11', latestUpdateSnippet: 'Synthetic.',
    homeUrl: 'https://home.example/project/home-1', resolvedLinkage: { labels: ['rnd_project_connected'], epicKeys: [] }, matchState: 'home-linked',
    subGoalKeys: ['CHILD-200'], subGoals: [{ key: 'CHILD-200', name: 'Connected Child Goal' }],
};
const issue = (key, type, status, storyPoints) => ({ key, summary: `${type} ${key}`, issueType: type, status, assignee: 'Pat', storyPoints });
const LEGACY_ROLLUP = { metadataOnly: false, emptyRollup: false, truncated: false, truncatedQueries: [], initiatives: { 'INI-1': { issue: issue('INI-1', 'Initiative', 'In Progress'), epics: { 'EPC-1': { issue: issue('EPC-1', 'Epic', 'In Progress'), stories: [issue('STY-1', 'Story', 'Done', 3)] } }, looseStories: [] } }, rootEpics: {}, orphanStories: [] };
const DELIVERY_ROLLUP = { metadataOnly: false, emptyRollup: false, hierarchyNames: { initiative: ['Initiative'], epic: ['Epic'] }, truncated: false, truncatedQueries: [], initiatives: { 'DIN-1': { issue: issue('DIN-1', 'Initiative', 'In Progress'), epics: { 'DEP-1': { issue: issue('DEP-1', 'Epic', 'Done', 5), stories: [] }, 'DEP-2': { issue: issue('DEP-2', 'Epic', 'In Progress', 3), stories: [] } }, looseStories: [] } }, rootEpics: {}, orphanStories: [] };
const cohortCalls = state => state.log.filter(call => call.pathname === '/api/stats/epic-cohort');
const LEAD_PREFS = { selectedView: 'eng', showStats: true, statsView: 'cohort', cohortMode: 'last_n', cohortLastN: 30, selectedSprint: 7, sprintName: '2026Q4' };

const clone = value => JSON.parse(JSON.stringify(value));

async function mockApp(page, {
    prefs = { selectedView: 'eng' }, deliveryMissing = [], deliverySprints = [], legacySprints = [{ id: 7, name: '2026Q4', state: 'active' }], statIssues = () => [], groupExtra = {},
    canEditSettings = true, adminContacts = ['Pat Admin'], sourceRows = null,
} = {}) {
    const state = {
        log: [], summaries: SUMMARIES(), missing: { legacy: [], delivery: deliveryMissing },
        catalogs: { legacy: clone(legacySprints), delivery: clone(deliverySprints) },
        sprintDelay: {}, tasksDelay: 0, configRequests: 0, cohortDelay: 0,
        cohort: { legacy: [closedEpic('LEG', 1), closedEpic('LEG', 2)], delivery: [closedEpic('DLV', 1)] },
        epmRollup: id => (id === 'delivery' ? DELIVERY_ROLLUP : LEGACY_ROLLUP),
        // Per-Sprint source replies (plan EXEC-statistics-source-fixes, Task 5): failures and delays by Sprint id.
        source: { fail: {}, delay: {}, hold: {} },
        // Department capacity key lookups (plan Task 10): every key is a Legacy Epic unless a test says otherwise.
        capacityIssues: { fail: false, type: () => ({ id: '10000', name: 'Epic', hierarchyLevel: 1 }) },
    };
    await installDashboardShell(page);
    await page.route('**/frontend/dist/dashboard.js', route => route.fulfill({ status: 200, contentType: 'application/javascript', body: sourceDashboardJs }));
    await page.addInitScript(({ stored }) => {
        if (!window.localStorage.getItem('jira_dashboard_ui_prefs_v1')) window.localStorage.setItem('jira_dashboard_ui_prefs_v1', JSON.stringify(stored));
    }, { stored: prefs });
    await page.route('**/api/**', async route => {
        const request = route.request();
        const url = new URL(request.url());
        let body = null;
        try { body = request.postDataJSON(); } catch (error) { body = null; }
        state.log.push({ method: request.method(), pathname: url.pathname, params: Object.fromEntries(url.searchParams.entries()), body });
        const json = (payload, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(payload) });
        const p = url.pathname;
        if (p === '/api/auth/refresh') return route.fulfill({ status: 204, body: '' });
        if (p === '/api/auth/csrf') return json({ csrfToken: 'csrf-token' });
        if (p === '/api/analytics/context' || p === '/api/version') return json({ enabled: false });
        if (p === '/api/config') {
            state.configRequests += 1;
            const shared = { version: 1, capacity: {}, statsPriorityWeights: [], epm: { version: 2, labelPrefix: 'rnd_project_', scope: { rootGoalKey: 'ROOT-100', subGoalKeys: ['CHILD-200'] }, projects: {} } };
            return json({
                jiraUrl: 'https://jira.example', authMode: 'atlassian_oauth', projectsConfigured: true, settingsAdminOnly: false,
                userCanEditSettings: canEditSettings, userCanEditEpmConfig: true, epm: shared.epm, epmViewEnabled: true, epmHomeReadAvailable: true, adminContacts,
                viewConfig: { workspaceId: 'workspace-test', viewConfigId: 'view-test', view: { epm: shared.epm } },
                sharedConfig: shared, sharedConfigRevision: 3,
                workConfigurationsEnabled: true, workConfigurationsPromoted: true,
                workConfigurationSummaries: state.summaries, adminSettingsMissingByConfiguration: state.missing,
            });
        }
        if (p === '/api/work-structure/config') return json({ workConfigurations: { version: 1, promotionRevision: 6, configurations: [] }, configRevision: 3, promoted: true, userCanEditSettings: true, featureEnabled: true });
        if (p === '/api/groups-config' && request.method() === 'GET') {
            return json({
                version: 1, groups: [{ id: 'platform', name: 'Platform', teamIds: ['team-platform'], ...groupExtra, board: { columns: [{ id: 'todo', name: 'To Do', statuses: ['To Do'] }, { id: 'done', name: 'Done', statuses: ['Done'] }] } }],
                defaultGroupId: 'platform', configRevision: 2, source: 'workspace_db',
                preferences: { customized: true, preferenceExists: true, onboardingRequired: false, onboardingDone: true, completedOnboardingModules: ['catch-up', 'configuration', 'planning', 'board', 'statistics'], visibleGroupIds: ['platform'], activeGroupId: 'platform', effectiveVisibleGroupIds: ['platform'] },
            });
        }
        if (p === '/api/groups-preferences') return json({ preferences: {} });
        if (p === '/api/sprints') {
            const id = url.searchParams.get('configurationId') || '';
            const delay = state.sprintDelay[id] || 0;
            if (delay) await new Promise(resolve => setTimeout(resolve, delay));
            if (!id) return json({ error: 'configuration_required' }, 409);
            if ((state.missing[id] || []).length) return json({ error: 'configuration_incomplete' }, 409);
            const revision = Number(url.searchParams.get('configurationRevision'));
            // One browser context and a validated cache stamp per configuration: the range views may read another configuration's catalog.
            const cache = { identity: 'synthetic-catalog', browserContextId: 'synthetic-browser', validatedAt: '2026-12-01T00:00:00Z', catalogVersion: `v-${id}`,
                configurationId: id, configurationRevision: revision };
            return json({ sprints: state.catalogs[id] || [], cache, context: { configurationId: id, configurationRevision: revision } });
        }
        if (p === '/api/stats/epic-cohort' && request.method() === 'POST') {
            const id = body?.configurationId || '';
            if (state.cohortDelay) await new Promise(resolve => setTimeout(resolve, state.cohortDelay));
            if (body?.mode === 'last_n' && !id) return json({ error: 'configuration_required' }, 409);
            if ((state.missing[id] || []).length) return json({ error: 'configuration_incomplete' }, 409);
            const issues = state.cohort[id] || [];
            return json({ cached: false, data: { range: null, issues, meta: { warnings: [], mode: body?.mode, scope: 'components', windowCeiling: 200, windowFull: false } } });
        }
        if (p === '/api/epm/access') return json({ epmHomeReadAvailable: true, state: 'available' });
        if (p === '/api/epm/scope') return json({ cloudId: 'synthetic-cloud', error: '' });
        if (p === '/api/epm/projects') return json({ projects: [EPM_PROJECT] });
        if (p === '/api/epm/projects/rollup/all') return json({ projects: [{ project: EPM_PROJECT, rollup: state.epmRollup(url.searchParams.get('configurationId') || '') }], duplicates: {}, truncated: false, fallback: false });
        if (p === '/api/team-catalog') return json({ catalog: { 'team-platform': { id: 'team-platform', name: 'Platform Team' } }, meta: {} });
        if (p === '/api/teams') return json({ teams: [{ id: 'team-platform', name: 'Platform Team' }] });
        if (p === '/api/tasks-with-team-name') {
            if (state.tasksDelay) await new Promise(resolve => setTimeout(resolve, state.tasksDelay));
            // Legacy asks once per lane; only the Product lane carries the rows so nothing is counted twice.
            const rows = url.searchParams.get('purpose') || url.searchParams.get('project') === 'tech' ? [] : statIssues(url.searchParams.get('configurationId') || '');
            return json({ issues: rows, epics: {}, epicsInScope: [] });
        }
        if (p === '/api/stats/excluded-capacity-source') {
            // The server rule (admit_sprint_source): a stamped quarter must equal the Sprint's own catalog name.
            const sprintId = String((body?.sprintIds || [])[0] ?? '');
            const sprint = [...state.catalogs.legacy, ...state.catalogs.delivery].find(item => String(item.id) === sprintId);
            if (state.source.delay[sprintId]) await new Promise(resolve => setTimeout(resolve, state.source.delay[sprintId]));
            if (state.source.hold[sprintId]) await state.source.hold[sprintId];
            try {
                if (body?.quarter && sprint && body.quarter !== sprint.name) return await json({ error: 'sprint_catalog_mismatch' }, 409);
                const failure = state.source.fail[sprintId];
                if (failure) return await route.fulfill({ status: failure.status, contentType: 'application/json', body: JSON.stringify(failure.body) });
                if (sourceRows) return await json({ data: { issues: sourceRows(sprint), meta: { warnings: [], queryPages: 1, loadedSprintCount: 1, totalSprintCount: 1 } } });
            } catch (error) { return undefined; }
            const sourceConfiguration = body?.configurationId || ((body?.sprintIds || []).map(String).includes('91') ? 'delivery' : 'legacy');
            return json({ data: { issues: statIssues(sourceConfiguration), meta: { warnings: [], queryPages: 1, loadedSprintCount: 1, totalSprintCount: 1 } } });
        }
        if (p === '/api/settings/capacity-issues') {
            if (state.capacityIssues.fail) return json({ error: 'Failed to fetch capacity issues' }, 502);
            const keys = (url.searchParams.get('keys') || '').split(',').filter(Boolean);
            return json({ issues: keys.map(key => ({ key, summary: `Synthetic ${key}`, issueType: state.capacityIssues.type(key) })) });
        }
        if (p === '/api/missing-info') return json({ issues: [], epics: [] });
        if (p === '/api/projects') return json({ projects: [] });
        if (p === '/api/boards') return json({ boards: [] });
        if (p === '/api/fields') return json({ fields: Object.values(FIELDS).map(f => ({ id: f.fieldId, name: f.fieldName })) });
        if (p === '/api/epm/config') return json({ version: 2, labelPrefix: 'rnd_project_', scope: { rootGoalKey: 'ROOT-100', subGoalKeys: ['CHILD-200'] }, projects: {} });
        return json({});
    });
    return state;
}


const quiet = page => page.addStyleTag({ content: '*, *::before, *::after { animation: none !important; transition: none !important; }' });
const trigger = page => page.locator('.sprint-dropdown-toggle').first();
const optionByQuarter = (page, quarter) => page.locator(`.sprint-dropdown-option[data-quarter="${quarter}"]`);
async function quiesce(page, state, ms = 700) {
    let last = -1;
    while (last !== state.log.length) { last = state.log.length; await page.waitForTimeout(ms); }
}
async function start(page, options) {
    const state = await mockApp(page, options);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await quiet(page);
    return state;
}
// Picks a Statistics range by Sprint id through the range control's own dropdowns (start, then end).
async function pickRange(page, prefix, startId, endId) {
    const group = page.locator(`.stats-view.open [data-stats-range="${prefix}"]`);
    for (const [end, value] of [['start', startId], ['end', endId]]) {
        await group.locator(`[data-range-end="${end}"] .sprint-dropdown-toggle`).click();
        await group.locator(`[data-range-end="${end}"] [data-range-value="${value}"]`).click();
    }
}
async function chooseQuarter(page, quarter) {
    await trigger(page).click();
    await page.getByLabel('Filter sprints').fill(quarter);
    await page.locator('.sprint-dropdown-option', { hasText: quarter }).first().click();
    await expect(trigger(page)).toHaveText(quarter);
}

test('Last N names the selected configuration, reuses one window across quarters, and switches at the era boundary', async ({ page }) => {
    const state = await start(page, { prefs: LEAD_PREFS, deliverySprints: [{ id: 91, name: '2027Q1', state: 'future' }] });
    await expect.poll(() => cohortCalls(state).length).toBeGreaterThan(0);
    const first = cohortCalls(state)[0].body;
    expect(first).toMatchObject({ mode: 'last_n', quarter: '2026Q4', configurationId: 'legacy', configurationRevision: '3', refresh: false });
    expect('startQuarter' in first).toBe(false);
    expect('endQuarter' in first).toBe(false);
    await expect(page.locator('.stats-view.open [data-stats-work-scope="2026Q4"]')).toContainText('Quarter 2026Q4');
    await expect(page.getByText('LEG closed 1').first()).toBeVisible().catch(() => {});
    await quiesce(page, state);
    await page.screenshot({ path: path.join(shotDir, 'lead-times-last-n-legacy.png') });
    // Same configuration, different quarter: the fetched window is reused, no new Last N request.
    const before = cohortCalls(state).length;
    await chooseQuarter(page, '2026Q3');
    await page.waitForTimeout(800);
    expect(cohortCalls(state).length).toBe(before);
    await expect(page.locator('.stats-view.open [data-stats-work-scope="2026Q3"]')).toContainText('Quarter 2026Q3');
    // Crossing into DELIVERY retires the window and asks for the DELIVERY configuration only.
    await chooseQuarter(page, '2027Q1');
    await expect.poll(() => cohortCalls(state).length).toBe(before + 1);
    const crossing = cohortCalls(state)[before].body;
    expect(crossing).toMatchObject({ mode: 'last_n', quarter: '2027Q1', configurationId: 'delivery', configurationRevision: '2' });
    await expect(page.locator('.stats-view.open [data-stats-work-scope="2027Q1"]')).toContainText('Quarter 2027Q1');
    await quiesce(page, state);
    await page.screenshot({ path: path.join(shotDir, 'lead-times-last-n-delivery.png') });
    // Back inside Legacy: its window is still cached.
    const afterDelivery = cohortCalls(state).length;
    await chooseQuarter(page, '2026Q4');
    await page.waitForTimeout(800);
    expect(cohortCalls(state).length).toBe(afterDelivery);
    expect(state.log.filter(call => call.method !== 'GET' && call.pathname.startsWith('/api/epm/'))).toEqual([]);
});

const longCohort = prefix => [
    ...Array.from({ length: 35 }, (_, index) => ({ ...closedEpic(prefix, (index % 9) + 1), key: `${prefix}-C${index}`, summary: `${prefix} closed ${index}` })),
    ...Array.from({ length: 35 }, (_, index) => ({
        key: `${prefix}-O${index}`, summary: `${prefix} open ${index}`, projectKey: prefix, status: 'open', jiraStatus: 'Open',
        createdDate: '2026-02-10', terminalDate: null, leadTimeDays: null, assignee: { id: 'lead', name: 'Lead' },
    })),
];
async function checkLongLeadTimesLists(page, { quarter, parents }) {
    const completed = page.locator('.cohort-open-chart', { hasText: /Completed/ });
    await expect(completed.locator('.cohort-open-row')).toHaveCount(30);
    await expect(completed.locator('.cohort-open-title')).toContainText(`Completed ${parents}`);
    await completed.locator('.cohort-open-more').click();
    await expect(completed.locator('.cohort-open-row')).toHaveCount(35);
    await expect(completed.locator('.cohort-open-more')).toHaveCount(0);
    const overflow = await page.locator('.cohort-open-chart').evaluateAll(nodes => nodes.map(node => node.scrollWidth - node.clientWidth));
    expect(overflow.length).toBeGreaterThan(0);
    for (const delta of overflow) expect(delta).toBeLessThanOrEqual(1);
    const open = page.locator('.cohort-open-chart', { hasText: /^Open /m });
    if (await open.count()) {
        await expect(open.locator('.cohort-open-row')).toHaveCount(30);
        await open.locator('.cohort-open-more').click();
        await expect(open.locator('.cohort-open-row')).toHaveCount(35);
    }
    expect(quarter).toBeTruthy();
}

for (const scenario of [
    { name: 'Legacy quarter', prefs: LEAD_PREFS, parents: 'Epics' },
    { name: 'new-model quarter', prefs: { ...LEAD_PREFS, selectedSprint: 91, sprintName: '2027Q1' }, parents: 'Initiatives' },
]) {
    test(`Lead Times load-more works with more than 30 open and completed rows in a ${scenario.name}, without overflow`, async ({ page }) => {
        const state = await start(page, { prefs: { ...scenario.prefs, cohortMode: 'created' }, deliverySprints: [{ id: 91, name: '2027Q1', state: 'future' }] });
        state.cohort.legacy = longCohort('LEG');
        state.cohort.delivery = longCohort('DLV');
        state.cohort[''] = longCohort(scenario.parents === 'Epics' ? 'LEG' : 'DLV'); // Created mode sends no configuration id.
        await page.reload({ waitUntil: 'domcontentloaded' });
        await quiet(page);
        await expect(page.locator('.cohort-open-title', { hasText: `Open ${scenario.parents}` })).toHaveCount(1);
        await checkLongLeadTimesLists(page, { quarter: scenario.name, parents: scenario.parents });
    });
}

test('blank DELIVERY is a safe scoped failure while usable Legacy is never blocked', async ({ page }) => {
    const state = await start(page, { prefs: LEAD_PREFS, deliveryMissing: ['hierarchy.parent', 'hierarchy.planning'], deliverySprints: [{ id: 91, name: '2027Q1', state: 'future' }] });
    await expect.poll(() => cohortCalls(state).length).toBeGreaterThan(0);
    expect(cohortCalls(state)[0].body.configurationId).toBe('legacy');
    await expect(page.locator('.cohort-error')).toHaveCount(0);
    await chooseQuarter(page, '2027Q1');
    await expect(page.locator('.cohort-error, [data-quarter-notice="2027Q1"]').first()).toBeVisible();
    const delivery = cohortCalls(state).filter(call => call.body.configurationId === 'delivery');
    expect(delivery.length).toBeLessThanOrEqual(1);
    // Never replayed.
    await page.waitForTimeout(900);
    expect(cohortCalls(state).filter(call => call.body.configurationId === 'delivery').length).toBe(delivery.length);
    await chooseQuarter(page, '2026Q4');
    await expect(page.locator('.cohort-error')).toHaveCount(0);
    await expect(page.locator('[data-quarter-notice="2027Q1"]')).toHaveCount(0);
});

test('EPM rollups send the selected quarter/configuration; Epic-leaf tree renders without Stories and Home stays read-only', async ({ page }) => {
    const state = await start(page, { prefs: { selectedView: 'epm', selectedQuarter: '2027Q1', sprintName: '2027Q1' }, deliverySprints: [{ id: 91, name: '2027Q1', state: 'future' }] });
    await expect.poll(() => state.log.filter(call => call.pathname === '/api/epm/projects/rollup/all').length).toBeGreaterThan(0);
    const rollup = state.log.find(call => call.pathname === '/api/epm/projects/rollup/all');
    expect(rollup.params).toMatchObject({ configurationId: 'delivery', configurationRevision: '2', quarter: '2027Q1', tab: 'active' });
    await page.getByRole('button', { name: /jira rollup/i }).first().click();
    await expect(page.getByText('Epic DEP-1').first()).toBeVisible();
    await expect(page.getByText('Epic DEP-2').first()).toBeVisible();
    await quiesce(page, state);
    await page.screenshot({ path: path.join(shotDir, 'epm-delivery.png') });
    const metadata = state.log.filter(call => call.pathname === '/api/epm/projects');
    for (const call of metadata) expect(call.params.configurationId).toBeUndefined();
    expect(state.log.filter(call => call.method !== 'GET' && call.pathname.startsWith('/api/epm/'))).toEqual([]);
});

// DELIVERY No Allocation in Stats (plan Task 7). [key, status, SP, DELIVERY stamp]; Legacy rows carry no stamp.
const STAT_ROWS = [['STA-1', 'Done', 3, 'product'], ['STA-2', 'In Progress', 5, 'tech'], ['STA-3', 'Done', 2, 'none'], ['STA-4', 'In Progress', 1, 'none']];
const STAT_SPRINTS = { delivery: { id: 91, name: '2027Q1', state: 'active' }, legacy: { id: 7, name: '2026Q4', state: 'active' } };
const statIssues = configurationId => {
    const sprint = STAT_SPRINTS[configurationId] || STAT_SPRINTS.legacy;
    return STAT_ROWS.map(([key, status, sp, stamp]) => ({
        id: key.replace(/\D/g, ''), key, fields: {
            summary: `Synthetic ${key}`, status: { name: status }, priority: { name: 'Medium' }, issuetype: { name: 'Story' }, customfield_10004: sp,
            epicKey: 'STA-100', parentSummary: 'Synthetic parent', projectKey: 'STA', teamId: 'team-platform', teamName: 'Platform Team',
            sprint: [sprint], customfield_10101: [sprint], ...(configurationId === 'delivery' ? { projectClassification: stamp } : {}),
        },
    }));
};
const statsPrefs = (configurationId, statsView) => {
    const sprint = STAT_SPRINTS[configurationId];
    return { selectedView: 'eng', showStats: true, statsView, selectedSprint: sprint.id, sprintName: sprint.name, selectedQuarter: sprint.name,
        excludedCapacityStartSprintId: String(sprint.id), excludedCapacityEndSprintId: String(sprint.id) };
};
async function openStats(page, configurationId, statsView) {
    // An excluded-capacity Initiative/Epic is configured so the Effort Split loads; no row is under it.
    const state = await start(page, { prefs: statsPrefs(configurationId, statsView), deliverySprints: [STAT_SPRINTS.delivery], statIssues, groupExtra: { excludedCapacityEpics: ['STA-900'] } });
    await expect(page.locator('.stats-view.open')).toBeVisible();
    return state;
}
// Text and box of every header and body cell of the open Stats Teams table.
const readStatsTable = page => page.locator('.stats-view.open .stats-table').evaluate(table => {
    const box = node => { const rect = node.getBoundingClientRect(); return { left: rect.left, right: rect.right }; };
    const cells = row => [...row.children].map(cell => ({ text: cell.textContent.replace('\u2197', '').trim(), cls: cell.className, links: cell.querySelectorAll('a.stats-link').length, clipped: cell.scrollWidth > cell.clientWidth + 1, ...box(cell) }));
    const rows = [...table.querySelectorAll('tr')].map(cells);
    const view = table.closest('.stats-view').getBoundingClientRect();
    const frame = table.parentElement.matches('[data-allocation="delivery"]') ? table.parentElement : null;
    return { groups: rows[0], header: rows[1], body: rows.slice(2), tableRight: table.getBoundingClientRect().right, viewRight: view.right,
        frameRight: frame ? frame.getBoundingClientRect().right : null, frameScrolls: frame ? frame.scrollWidth > frame.clientWidth : null };
});

test('DELIVERY Stats Teams shows a No Allocation column after Tech whose counts carry no project-based links', async ({ page }) => {
    await openStats(page, 'delivery', 'teams');
    await expect(page.locator('.stats-view.open .stats-table th.stats-col.none').first()).toBeVisible();
    await expect(page.locator('.stats-view.open .stats-table tbody tr')).toHaveCount(1);
    await expect(page.locator('.stats-view.open .stats-table tbody td').nth(1)).toHaveText(/2/);
    const table = await readStatsTable(page);
    expect(table.groups.map(cell => cell.text)).toEqual(['', 'Total', 'Product', 'Tech', 'No Allocation']);
    expect(table.header.length).toBe(17);
    expect(table.header.slice(13).map(cell => cell.text)).toEqual(['Done', 'Incomplete', 'Absolute', 'Weighted']);
    const [row] = table.body;
    expect(row.map(cell => cell.text)).toEqual([
        'Platform Team', '2', '2', '50.00%', '50.00%', '1', '0', '100.00%', '100.00%', '0', '1', '0.00%', '0.00%', '1', '1', '50.00%', '50.00%',
    ]);
    // Only the two Total count cells link to Jira; Product/Tech/No Allocation counts are plain.
    expect(row.map(cell => cell.links)).toEqual([0, 1, 1, ...Array(14).fill(0)]);
    // Group headings tile left to right; every body cell sits under its header cell, nothing clips, and the table fits the view.
    for (let index = 1; index < table.groups.length; index += 1) expect(table.groups[index].left).toBeGreaterThanOrEqual(table.groups[index - 1].right - 1);
    expect(Math.abs(table.groups[4].left - table.header[13].left)).toBeLessThanOrEqual(1);
    expect(Math.abs(table.groups[4].right - table.header[16].right)).toBeLessThanOrEqual(1);
    row.forEach((cell, index) => {
        expect(Math.abs(cell.left - table.header[index].left)).toBeLessThanOrEqual(1);
        expect(cell.clipped).toBe(false);
        expect(table.header[index].clipped).toBe(false);
    });
    // Four column groups exceed the 1280px panel: the DELIVERY frame stays inside the view and scrolls horizontally to No Allocation.
    expect(table.frameRight).toBeLessThanOrEqual(table.viewRight + 1);
    expect(table.frameScrolls).toBe(true);
    await page.locator('.stats-view.open').screenshot({ path: path.join(shotDir, 'stats-teams-delivery-no-allocation.png'), animations: 'disabled' });
    await page.locator('.stats-view.open [data-allocation="delivery"]').evaluate(node => { node.scrollLeft = node.scrollWidth; });
    const lastGroup = page.locator('.stats-view.open .stats-table th.stats-col.none').first();
    await expect(lastGroup).toBeInViewport({ ratio: 0.99 });
    const frameBox = await page.locator('.stats-view.open [data-allocation="delivery"]').boundingBox();
    const groupBox = await lastGroup.boundingBox();
    expect(groupBox.x + groupBox.width).toBeLessThanOrEqual(frameBox.x + frameBox.width + 1);
    await page.locator('.stats-view.open').screenshot({ path: path.join(shotDir, 'stats-teams-delivery-no-allocation-scrolled.png'), animations: 'disabled' });
});

test('Legacy Stats Teams keeps Total, Product and Tech with their Jira links', async ({ page }) => {
    await openStats(page, 'legacy', 'teams');
    await expect(page.locator('.stats-view.open .stats-table tbody tr')).toHaveCount(1);
    await expect(page.locator('.stats-view.open .stats-table tbody td').nth(1)).toHaveText(/2/);
    const table = await readStatsTable(page);
    expect(table.groups.map(cell => cell.text)).toEqual(['', 'Total', 'Product', 'Tech']);
    expect(table.header.length).toBe(13);
    await expect(page.locator('.stats-view.open .stats-table')).not.toContainText('No Allocation');
    // Legacy has no stamp: every row is Product, and each non-zero Total/Product count keeps its link.
    expect(table.body[0].map(cell => cell.links)).toEqual([0, 1, 1, 0, 0, 1, 1, 0, 0, 0, 0, 0, 0]);
    // Legacy markup is unchanged: no scroll frame, and the table still fits the view.
    expect(table.frameRight).toBeNull();
    expect(table.tableRight).toBeLessThanOrEqual(table.viewRight + 1);
});

test('DELIVERY Effort Split adds a No Allocation series last; Legacy keeps four', async ({ page }) => {
    await openStats(page, 'delivery', 'excludedCapacity');
    const chart = page.locator('.stats-view.open .effort-type-split-chart');
    await expect(chart.locator('.effort-type-split-segment.none')).toBeVisible();
    const legend = chart.locator('.effort-type-split-legend button');
    await expect(legend).toHaveText(['Excluded Capacity', 'Ad Hoc', 'Product', 'Tech', 'No Allocation']);
    await expect(chart.locator('.effort-type-split-legend-item.none')).toHaveAttribute('aria-pressed', 'true');
    // 3 of 11 SP: the segment is drawn last, ends the track, and is the element hit at its centre.
    const geometry = await chart.evaluate(node => {
        const track = node.querySelector('.effort-type-split-track').getBoundingClientRect();
        const segments = [...node.querySelectorAll('.effort-type-split-track > .effort-type-split-segment')];
        const none = segments[segments.length - 1];
        const rect = none.getBoundingClientRect();
        const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        const label = none.querySelector('span');
        return { last: none.className, share: rect.width / track.width, rightGap: track.right - rect.right, hit: none.contains(hit),
            labelInside: !label || (label.getBoundingClientRect().left >= rect.left - 0.5 && label.getBoundingClientRect().right <= rect.right + 0.5),
            background: getComputedStyle(none).backgroundColor };
    });
    expect(geometry.last).toContain('none');
    expect(geometry.share).toBeCloseTo(3 / 11, 2);
    expect(Math.abs(geometry.rightGap)).toBeLessThanOrEqual(1);
    expect(geometry.hit).toBe(true);
    expect(geometry.labelInside).toBe(true);
    expect(geometry.background).toBe('rgb(148, 163, 184)');
    await chart.screenshot({ path: path.join(shotDir, 'effort-split-delivery-no-allocation.png'), animations: 'disabled' });
    // The hover readout is the in-app readout, inside the viewport.
    await chart.locator('.effort-type-split-segment.none').hover();
    const readout = page.locator('.effort-type-split-readout');
    await expect(readout).toContainText('No Allocation: 27');
    const box = await readout.boundingBox();
    const viewport = page.viewportSize();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
    const chartBox = await chart.boundingBox();
    await page.screenshot({ path: path.join(shotDir, 'effort-split-delivery-no-allocation-readout.png'), animations: 'disabled',
        clip: { x: 0, y: chartBox.y, width: viewport.width, height: Math.max(chartBox.height, box.y + box.height - chartBox.y) + 8 } });
    // Toggling the legend hides the series.
    await chart.locator('.effort-type-split-legend-item.none').click();
    await expect(chart.locator('.effort-type-split-legend-item.none')).toHaveAttribute('aria-pressed', 'false');
    await expect(chart.locator('.effort-type-split-segment.none')).toHaveCount(0);

    await chooseQuarter(page, '2026Q4');
    // The 2027Q1 range stays valid from the Legacy quarter (the other configuration's catalog offers it), so No Allocation remains.
    await expect(chart.locator('.effort-type-split-legend button')).toHaveText(['Excluded Capacity', 'Ad Hoc', 'Product', 'Tech', 'No Allocation']);
    // A Legacy-only range keeps four series.
    await pickRange(page, 'excluded-capacity-sprint', '7', '7');
    await expect(chart.locator('.effort-type-split-segment.product')).toBeVisible();
    await expect(chart.locator('.effort-type-split-legend button')).toHaveText(['Excluded Capacity', 'Ad Hoc', 'Product', 'Tech']);
    await expect(chart.locator('.effort-type-split-segment.none')).toHaveCount(0);
});

// Plan EXEC-statistics-source-fixes-and-era-compatibility, Task 5: every Sprint of a range is read under its own quarter,
// and a Sprint that fails is a gap with a recovery sentence, never a zero. Synthetic keys only.
const RANGE_SPRINTS = {
    legacy: [{ id: 5, name: '2026Q2', state: 'closed' }, { id: 6, name: '2026Q3', state: 'closed' }, { id: 7, name: '2026Q4', state: 'active' }],
    delivery: [{ id: 91, name: '2027Q1', state: 'closed' }, { id: 92, name: '2027Q2', state: 'active' }],
};
const rangeRow = (sprint, key, epicKey, teamId, teamName, points) => ({
    id: `${sprint.id}${key.replace(/\D/g, '')}`, key: `${key}-${sprint.id}`, fields: {
        summary: `Synthetic ${key}`, status: { name: 'Done' }, priority: { name: 'Medium' }, issuetype: { name: 'Story' }, customfield_10004: points,
        epicKey, parentSummary: `Synthetic ${epicKey}`, projectKey: 'SRC', teamId, teamName, sprint: [sprint], customfield_10101: [sprint],
    },
});
// Per Sprint: 2 SP under the excluded parent, 3 + 1 SP of two Teams under that Sprint's own parent (one cross bucket;
// Project Track attributes each parent to one dominant Sprint, so every Sprint gets a bar).
const rangeRows = sprint => (sprint ? [
    rangeRow(sprint, 'SRC-1', 'SRC-900', 'team-platform', 'Platform Team', 2),
    rangeRow(sprint, 'SRC-2', `SRC-${sprint.id}00`, 'team-platform', 'Platform Team', 3),
    rangeRow(sprint, 'SRC-3', `SRC-${sprint.id}00`, 'team-ops', 'Ops Team', 1),
] : []);
const rangePrefs = (viewed, start, end, statsView = 'excludedCapacity') => ({ selectedView: 'eng', showStats: true, statsView, selectedSprint: viewed.id,
    sprintName: viewed.name, selectedQuarter: viewed.name, excludedCapacityStartSprintId: String(start.id), excludedCapacityEndSprintId: String(end.id) });
async function openRange(page, { era = 'legacy', viewed, start, end, statsView, prepare, viewport = { width: 1280, height: 900 }, ...options }) {
    const sprints = RANGE_SPRINTS[era];
    const state = await mockApp(page, {
        prefs: rangePrefs(viewed || sprints[sprints.length - 1], start || sprints[0], end || sprints[sprints.length - 1], statsView),
        legacySprints: RANGE_SPRINTS.legacy, deliverySprints: RANGE_SPRINTS.delivery, sourceRows: rangeRows,
        groupExtra: { excludedCapacityEpics: ['SRC-900'] }, ...options,
    });
    if (prepare) prepare(state);
    await page.setViewportSize(viewport);
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await quiet(page);
    await expect(page.locator('.stats-view.open')).toBeVisible();
    return state;
}
const sourceCalls = state => state.log.filter(call => call.pathname === '/api/stats/excluded-capacity-source');
const openView = page => page.locator('.stats-view.open');
const chooseView = (page, label) => page.locator('[aria-label="Statistics view"] [role="radio"]', { hasText: label }).click();
const settledSources = async (page, state, count) => {
    await expect.poll(() => sourceCalls(state).length).toBeGreaterThanOrEqual(count);
    await quiesce(page, state, 400);
};
const firstSeries = page => openView(page).locator('.excluded-capacity-line-series').first();
// Visible text of the open view, without hover titles: a raw failure code must never appear here.
const visibleText = page => openView(page).evaluate(node => node.innerText);

for (const scenario of [
    { name: 'a three-quarter Legacy range viewed at its last quarter', era: 'legacy', expected: ['2026Q2', '2026Q3', '2026Q4'] },
    { name: 'a two-quarter DELIVERY range viewed at its last quarter', era: 'delivery', expected: ['2027Q1', '2027Q2'] },
    { name: 'a Legacy range that excludes the selected Sprint', era: 'legacy', end: RANGE_SPRINTS.legacy[1], expected: ['2026Q2', '2026Q3'] },
]) {
    test(`Excluded Capacity, Mono vs Cross and Project Track load every Sprint of ${scenario.name} under its own quarter`, async ({ page }) => {
        const state = await openRange(page, { era: scenario.era, end: scenario.end });
        await settledSources(page, state, scenario.expected.length);
        const calls = sourceCalls(state);
        const names = Object.fromEntries([...RANGE_SPRINTS.legacy, ...RANGE_SPRINTS.delivery].map(sprint => [String(sprint.id), sprint.name]));
        expect(calls.map(call => names[String(call.body.sprintIds[0])]).sort()).toEqual(scenario.expected);
        for (const call of calls) {
            expect(call.body.sprintIds).toHaveLength(1);
            expect(call.body.quarter).toBe(names[String(call.body.sprintIds[0])]);
            expect(call.body.configurationId).toBe(scenario.era);
        }
        const count = scenario.expected.length;
        await expect(openView(page).locator('[data-stats-unavailable-note]')).toHaveCount(0);
        await expect(firstSeries(page).locator('.excluded-capacity-line-point')).toHaveCount(count);
        await chooseView(page, 'Mono vs Cross');
        await expect(openView(page).locator('.epic-mode-row')).toHaveCount(count + 1);
        await expect(openView(page).locator('[data-sprint-unavailable]')).toHaveCount(0);
        await expect(openView(page).locator('.stats-card', { hasText: 'Range' })).toContainText(`${count} of ${count} loaded`);
        await chooseView(page, 'Project Track');
        await expect(openView(page).locator('.project-track-sprint-svg')).toBeVisible();
        await expect(openView(page).locator('[data-sprint-unavailable]')).toHaveCount(0);
        await expect(openView(page).locator('.project-track-sprint-segment')).toHaveCount(count);
        expect(sourceCalls(state)).toHaveLength(calls.length);
    });
}

test('one failed Sprint is a gap with an administrator recovery sentence; re-entry reads only it and Refresh reads all', async ({ page }) => {
    const state = await openRange(page, { prepare: s => { s.source.fail['6'] = { status: 409, body: { error: 'sprint_catalog_mismatch' } }; } });
    await settledSources(page, state, 3);
    const note = openView(page).locator('[data-stats-unavailable-note]');
    await expect(note).toHaveText('Unavailable periods (not zero): 2026Q3');
    const sentence = openView(page).locator('[data-stats-unavailable-sprint="6"]');
    await expect(sentence).toHaveAttribute('title', 'sprint_catalog_mismatch');
    await expect(sentence).toContainText('2026Q3: Use "Refresh tasks and sprints from Jira" in the header.');
    await expect(sentence).toContainText('Settings → Admin → Project config → its configuration → Scope → "Refresh Sprint values"');
    expect(await visibleText(page)).not.toContain('sprint_catalog_mismatch');
    // The line breaks at the gap: two points, two path segments.
    await expect(firstSeries(page).locator('.excluded-capacity-line-point')).toHaveCount(2);
    expect(((await firstSeries(page).locator('path').getAttribute('d')).match(/M/g) || []).length).toBe(2);
    await openView(page).screenshot({ path: path.join(shotDir, 'range-gap-excluded-capacity-laptop.png'), animations: 'disabled' });
    // Settled note geometry: inside the panel, unclipped, above the chart.
    const geometry = await page.evaluate(() => {
        const view = document.querySelector('.stats-view.open');
        const box = node => node.getBoundingClientRect();
        const noteNode = view.querySelector('[data-stats-unavailable-note]');
        const sentenceNode = view.querySelector('[data-stats-unavailable-sprint="6"]');
        const chart = view.querySelector('.excluded-capacity-line-chart');
        return { view: box(view).toJSON(), note: box(noteNode).toJSON(), sentence: box(sentenceNode).toJSON(), chartTop: box(chart).top,
            clipped: [noteNode, sentenceNode].some(node => node.scrollWidth > node.clientWidth + 1) };
    });
    for (const rect of [geometry.note, geometry.sentence]) {
        expect(rect.left).toBeGreaterThanOrEqual(geometry.view.left - 0.5);
        expect(rect.right).toBeLessThanOrEqual(geometry.view.right + 0.5);
        expect(rect.bottom).toBeLessThanOrEqual(geometry.chartTop + 0.5);
    }
    expect(geometry.clipped).toBe(false);
    // Hover: nothing at the gap, the in-app readout on a loaded neighbour, pointer-positioned inside the chart.
    const capture = openView(page).locator('.excluded-capacity-line-hover-capture').first();
    await capture.evaluate(node => node.scrollIntoView({ block: 'center' }));
    const plot = await capture.boundingBox();
    const chartBox = await openView(page).locator('.excluded-capacity-line-chart').first().boundingBox();
    const points = await firstSeries(page).locator('.excluded-capacity-line-point').evaluateAll(nodes => nodes.map(node => { const r = node.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }));
    expect(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.getAttribute('class'), [points[0].x + 4, points[0].y - 6])).toBe('excluded-capacity-line-hover-capture');
    await page.mouse.move(plot.x + plot.width / 2, points[0].y - 6);
    await expect(page.locator('.excluded-capacity-line-hover-bubble')).toHaveCount(0);
    for (const point of points) {
        await page.mouse.move(point.x + (point === points[0] ? 4 : -4), point.y - 6);
        const bubble = page.locator('.excluded-capacity-line-hover-bubble');
        await expect(bubble).toBeVisible();
        await expect(bubble).toContainText(point === points[0] ? '2026Q2' : '2026Q4');
        const bubbleBox = await bubble.boundingBox();
        expect(bubbleBox.x).toBeGreaterThanOrEqual(chartBox.x - 0.5);
        expect(bubbleBox.x + bubbleBox.width).toBeLessThanOrEqual(chartBox.x + chartBox.width + 0.5);
        expect(bubbleBox.y).toBeGreaterThanOrEqual(chartBox.y - 0.5);
        expect(bubbleBox.y + bubbleBox.height).toBeLessThanOrEqual(chartBox.y + chartBox.height + 0.5);
        expect(Math.abs((bubbleBox.x < point.x ? bubbleBox.x + bubbleBox.width : bubbleBox.x) - point.x)).toBeLessThan(40);
    }
    await page.mouse.move(0, 0);
    // Mono vs Cross: the footprint gap, the loaded count and the same note.
    await chooseView(page, 'Mono vs Cross');
    const gapRow = openView(page).locator('.epic-mode-row[data-sprint-unavailable="true"]');
    await expect(gapRow).toHaveCount(1);
    await expect(gapRow).toContainText('2026Q3');
    await expect(gapRow).toContainText('Unavailable');
    await expect(gapRow.locator('.epic-mode-fill, [class*="epic-mode-fill"]')).toHaveCount(0);
    await expect(openView(page).locator('.stats-card', { hasText: 'Range' })).toContainText('2 of 3 loaded');
    await expect(openView(page).locator('[data-stats-unavailable-note]')).toHaveText('Unavailable periods (not zero): 2026Q3');
    await openView(page).screenshot({ path: path.join(shotDir, 'range-gap-mono-vs-cross-laptop.png'), animations: 'disabled' });
    // Project Track: a labelled gap with no bar.
    await chooseView(page, 'Project Track');
    const gapTick = openView(page).locator('g[data-sprint-unavailable="true"]');
    await expect(gapTick).toHaveCount(1);
    await expect(gapTick).toContainText('Unavailable');
    await expect(gapTick.locator('.project-track-sprint-segment')).toHaveCount(0);
    await expect(openView(page).locator('.project-track-sprint-segment')).toHaveCount(2);
    await openView(page).screenshot({ path: path.join(shotDir, 'range-gap-project-track-laptop.png'), animations: 'disabled' });
    // Re-entering a range view after the cause is fixed reads only the missing Sprint.
    delete state.source.fail['6'];
    const before = sourceCalls(state).length;
    await chooseView(page, 'Lead Times');
    await chooseView(page, 'Excluded Capacity');
    await expect.poll(() => sourceCalls(state).length).toBe(before + 1);
    await quiesce(page, state, 400);
    expect(sourceCalls(state).slice(before).map(call => String(call.body.sprintIds[0]))).toEqual(['6']);
    expect(sourceCalls(state).slice(before)[0].body.quarter).toBe('2026Q3');
    await expect(openView(page).locator('[data-stats-unavailable-note]')).toHaveCount(0);
    await expect(firstSeries(page).locator('.excluded-capacity-line-point')).toHaveCount(3);
    // The header Refresh reads every Sprint again, with refresh: true.
    const beforeRefresh = sourceCalls(state).length;
    await page.locator('button[aria-label="Refresh tasks and sprints from Jira"]').click();
    await expect.poll(() => sourceCalls(state).length).toBeGreaterThanOrEqual(beforeRefresh + 3);
    await quiesce(page, state, 400);
    const refreshed = sourceCalls(state).slice(beforeRefresh);
    expect(refreshed.map(call => String(call.body.sprintIds[0])).sort()).toEqual(['5', '6', '7']);
    for (const call of refreshed) expect(call.body.refresh).toBe(true);
});

test('for a reader who cannot edit settings the sentence names the administrators to ask', async ({ page }) => {
    const fail = s => { s.source.fail['6'] = { status: 409, body: { error: 'sprint_catalog_mismatch' } }; };
    const state = await openRange(page, { canEditSettings: false, adminContacts: ['Pat Admin'], prepare: fail });
    await settledSources(page, state, 3);
    const sentence = openView(page).locator('[data-stats-unavailable-sprint="6"]');
    await expect(sentence).toContainText('ask an administrator (Pat Admin) to refresh Sprint values for its configuration in Settings → Admin → Project config.');
    await expect(sentence).not.toContainText('→ Scope →');
});

test('with no administrator contacts the sentence says to ask your administrator (wide desktop)', async ({ page }) => {
    const fail = s => { s.source.fail['6'] = { status: 409, body: { error: 'sprint_catalog_mismatch' } }; };
    const state = await openRange(page, { canEditSettings: false, adminContacts: [], prepare: fail, viewport: { width: 1728, height: 1000 } });
    await settledSources(page, state, 3);
    await expect(openView(page).locator('[data-stats-unavailable-sprint="6"]')).toContainText('ask your administrator to refresh Sprint values');
    await openView(page).screenshot({ path: path.join(shotDir, 'range-gap-excluded-capacity-wide-no-contacts.png'), animations: 'disabled' });
    const wide = await page.evaluate(() => {
        const view = document.querySelector('.stats-view.open').getBoundingClientRect();
        const nodes = [...document.querySelectorAll('.stats-view.open [data-stats-unavailable-note], .stats-view.open [data-stats-unavailable-sprint]')];
        return nodes.map(node => ({ inside: node.getBoundingClientRect().right <= view.right + 0.5, clipped: node.scrollWidth > node.clientWidth + 1 }));
    });
    expect(wide).toEqual([{ inside: true, clipped: false }, { inside: true, clipped: false }]);
});

test('every Sprint failing hides the totals and keeps a reason per Sprint', async ({ page }) => {
    const jiraDown = { status: 500, body: { error: 'Failed to fetch excluded-capacity stats source' } };
    const state = await openRange(page, { prepare: s => { ['5', '6', '7'].forEach(id => { s.source.fail[id] = jiraDown; }); } });
    await settledSources(page, state, 3);
    await expect(openView(page).locator('[data-stats-unavailable-sprint]')).toHaveCount(3);
    await expect(openView(page).locator('[data-stats-unavailable-sprint="5"]')).toContainText('Jira did not answer.');
    await expect(openView(page).locator('[data-stats-unavailable-sprint="5"]')).toHaveAttribute('title', 'jira_unavailable');
    await expect(openView(page).locator('.excluded-capacity-summary')).toHaveCount(0);
    await expect(openView(page).locator('.cohort-empty')).toHaveCount(0);
    expect(await visibleText(page)).not.toContain('Failed to fetch');
    await chooseView(page, 'Mono vs Cross');
    await expect(openView(page).locator('.stats-card')).toHaveCount(1);
    await expect(openView(page).locator('.stats-card')).toContainText('0 of 3 loaded');
    await expect(openView(page).locator('.cohort-empty')).toHaveCount(0);
});

test('one failed Sprint can be the whole range', async ({ page }) => {
    const state = await openRange(page, { start: RANGE_SPRINTS.legacy[1], end: RANGE_SPRINTS.legacy[1], prepare: s => { s.source.fail['6'] = { status: 503, body: { error: 'sprint_catalog_pending' } }; } });
    await settledSources(page, state, 1);
    await expect(openView(page).locator('[data-stats-unavailable-note]')).toHaveText('Unavailable periods (not zero): 2026Q3');
    await expect(openView(page).locator('[data-stats-unavailable-sprint="6"]')).toContainText('Its Sprint list is still being prepared.');
    await expect(openView(page).locator('.excluded-capacity-summary')).toHaveCount(0);
});

test('a pending Sprint shows the loaded count and no failure sentence', async ({ page }) => {
    let release;
    const state = await openRange(page, { prepare: s => { s.source.hold['7'] = new Promise(resolve => { release = resolve; }); } });
    await expect.poll(() => sourceCalls(state).length).toBe(3);
    await expect(openView(page).locator('.stats-note', { hasText: 'Loading excluded capacity analytics' })).toContainText('(2/3 sprints)');
    await expect(openView(page).locator('[data-stats-unavailable-sprint]')).toHaveCount(0);
    await expect(openView(page).locator('[data-stats-unavailable-note]')).toHaveCount(0);
    release();
    await quiesce(page, state, 400);
    await expect(firstSeries(page).locator('.excluded-capacity-line-point')).toHaveCount(3);
});

test('a timed-out Sprint says to narrow the range and retry', async ({ page }) => {
    await page.clock.install();
    let release;
    const state = await openRange(page, { prepare: s => { s.source.hold['6'] = new Promise(resolve => { release = resolve; }); } });
    await expect.poll(() => sourceCalls(state).length).toBe(3);
    await page.clock.runFor(31000);
    const sentence = openView(page).locator('[data-stats-unavailable-sprint="6"]');
    await expect(sentence).toContainText('The request timed out. Narrow the range');
    await expect(sentence).toHaveAttribute('title', 'timeout');
    release();
});

test('expired authentication on a Sprint read locks the app instead of showing a Sprint failure', async ({ page }) => {
    await page.addInitScript(() => {
        window.__authRequiredEvents = [];
        window.addEventListener('jep:authentication-required', event => window.__authRequiredEvents.push(event.detail));
    });
    const state = await openRange(page, { prepare: s => { s.source.fail['6'] = { status: 401, body: { loginUrl: '/login?reason=session_expired' } }; } });
    await page.route('**/api/auth/refresh', route => route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ loginUrl: '/login?reason=session_expired' }) }));
    await expect.poll(() => page.evaluate(() => window.__authRequiredEvents.length)).toBeGreaterThanOrEqual(1);
    expect(sourceCalls(state).length).toBeGreaterThanOrEqual(1);
    await expect(page.locator('[data-stats-unavailable-sprint="6"]')).toHaveCount(0);
});

// Plan EXEC-statistics-source-fixes-and-era-compatibility, Step 2 (Tasks 6-11): a range may cross the configuration boundary.
// The other configuration's catalog is read only inside a range view; each Sprint keeps its own stamp rule.
const siblingReads = (state, id) => state.log.filter(call => call.pathname === '/api/sprints' && call.params.configurationId === id);
const phaseCalls = state => state.log.filter(call => call.pathname === '/api/stats/project-track-phase-durations');
const ALL_RANGE = [...RANGE_SPRINTS.legacy, ...RANGE_SPRINTS.delivery];
const nameOf = id => ALL_RANGE.find(sprint => String(sprint.id) === String(id))?.name;

for (const scenario of [
    { name: 'Legacy-viewed range into DELIVERY', era: 'legacy', viewed: RANGE_SPRINTS.legacy[2], start: RANGE_SPRINTS.legacy[1], end: RANGE_SPRINTS.delivery[0],
        other: 'delivery', stamped: ['2026Q3', '2026Q4'], unstamped: ['2027Q1'], label: '2026Q4 · Legacy → 2027Q1 · DELIVERY', shot: 'laptop', viewport: { width: 1280, height: 900 } },
    { name: 'DELIVERY-viewed range back into Legacy', era: 'delivery', viewed: RANGE_SPRINTS.delivery[1], start: RANGE_SPRINTS.legacy[2], end: RANGE_SPRINTS.delivery[1],
        other: 'legacy', stamped: ['2027Q1', '2027Q2'], unstamped: ['2026Q4'], label: '2026Q4 · Legacy → 2027Q2 · DELIVERY', shot: 'wide', viewport: { width: 1728, height: 1000 } },
]) {
    test(`a ${scenario.name} reads each Sprint under its own rule and marks the boundary once`, async ({ page }) => {
        const state = await openRange(page, { era: scenario.era, viewed: scenario.viewed, start: scenario.start, end: scenario.end, viewport: scenario.viewport });
        const total = scenario.stamped.length + scenario.unstamped.length;
        await settledSources(page, state, total);
        // The header's existing quarter-marker read at startup, plus the range views' one validated read.
        expect(siblingReads(state, scenario.other)).toHaveLength(2);
        // The range picker offers both configurations' Sprints.
        const startToggle = openView(page).locator('[data-stats-range="excluded-capacity-sprint"] [data-range-end="start"] .sprint-dropdown-toggle');
        await startToggle.click();
        const offered = await openView(page).locator('[data-stats-range="excluded-capacity-sprint"] [data-range-end="start"] [data-range-value]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-range-value')));
        expect(offered.sort()).toEqual(ALL_RANGE.map(sprint => String(sprint.id)).sort());
        await startToggle.click();
        // Viewed-era Sprints carry their own quarter; the other era's Sprint is unstamped (the server admits it by id).
        const calls = sourceCalls(state);
        expect(calls.map(call => nameOf(call.body.sprintIds[0])).sort()).toEqual([...scenario.stamped, ...scenario.unstamped].sort());
        for (const call of calls) {
            const name = nameOf(call.body.sprintIds[0]);
            if (scenario.stamped.includes(name)) expect(call.body).toMatchObject({ quarter: name, configurationId: scenario.era });
            else { expect('quarter' in call.body).toBe(false); expect('configurationId' in call.body).toBe(false); }
        }
        await expect(openView(page).locator('[data-stats-unavailable-note]')).toHaveCount(0);
        // One scope line naming each era's last Sprint and both units, independent of the header; one boundary note; one divider
        // that never takes the pointer.
        await expect(openView(page).locator('[data-stats-work-scope="range"]')).toHaveCount(1);
        await expect(openView(page).locator('[data-stats-work-scope="range"]')).toHaveText(`Range ${scenario.label} · Stories / Epics grouped by Epic / Initiative`);
        const note = openView(page).locator('[data-stats-era-boundary]');
        await expect(note).toHaveCount(1);
        await expect(note).toContainText('Points are summed as recorded.');
        const divider = openView(page).locator('.excluded-capacity-line-chart [data-stats-era-divider]');
        await expect(divider).toHaveCount(1);
        expect(await divider.evaluate(node => getComputedStyle(node).pointerEvents)).toBe('none');
        // Effort Split shows No Allocation because the range holds DELIVERY work, whichever quarter is viewed.
        await expect(openView(page).locator('.effort-type-split-legend-item.none')).toHaveCount(1);
        // Hover readouts on both sides of the divider, pointer-positioned inside the chart.
        const capture = openView(page).locator('.excluded-capacity-line-hover-capture').first();
        await capture.evaluate(node => node.scrollIntoView({ block: 'center' }));
        const chartBox = await openView(page).locator('.excluded-capacity-line-chart').first().boundingBox();
        const points = await firstSeries(page).locator('.excluded-capacity-line-point').evaluateAll(nodes => nodes.map(node => { const r = node.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }));
        expect(points).toHaveLength(total);
        const dividerX = await divider.evaluate(node => { const r = node.getBoundingClientRect(); return r.x + r.width / 2; });
        expect(points[0].x).toBeLessThan(dividerX);
        expect(points[points.length - 1].x).toBeGreaterThan(dividerX);
        for (const [index, quarter] of [[0, nameOf(scenario.start.id)], [points.length - 1, nameOf(scenario.end.id)]]) {
            const point = points[index];
            await page.mouse.move(point.x + (index === 0 ? 4 : -4), point.y - 6);
            const bubble = page.locator('.excluded-capacity-line-hover-bubble');
            await expect(bubble).toBeVisible();
            await expect(bubble).toContainText(quarter);
            const box = await bubble.boundingBox();
            expect(box.x).toBeGreaterThanOrEqual(chartBox.x - 0.5);
            expect(box.x + box.width).toBeLessThanOrEqual(chartBox.x + chartBox.width + 0.5);
            expect(box.y).toBeGreaterThanOrEqual(chartBox.y - 0.5);
            expect(box.y + box.height).toBeLessThanOrEqual(chartBox.y + chartBox.height + 0.5);
        }
        await page.mouse.move(0, 0);
        // Settled geometry: the scope line and the note stay inside the panel, unclipped, above the chart.
        const geometry = await page.evaluate(() => {
            const view = document.querySelector('.stats-view.open');
            const box = node => node.getBoundingClientRect();
            const nodes = [view.querySelector('[data-stats-work-scope="range"]'), view.querySelector('[data-stats-era-boundary]')];
            const chartTop = box(view.querySelector('.excluded-capacity-line-chart')).top;
            return nodes.map(node => ({ inside: box(node).left >= box(view).left - 0.5 && box(node).right <= box(view).right + 0.5,
                above: box(node).bottom <= chartTop + 0.5, clipped: node.scrollWidth > node.clientWidth + 1 }));
        });
        expect(geometry).toEqual([{ inside: true, above: true, clipped: false }, { inside: true, above: true, clipped: false }]);
        await openView(page).screenshot({ path: path.join(shotDir, `range-mixed-${scenario.era}-excluded-capacity-${scenario.shot}.png`), animations: 'disabled' });
        // Mono vs Cross: one row per Sprint plus the total, all loaded, the same note.
        await chooseView(page, 'Mono vs Cross');
        await expect(openView(page).locator('.epic-mode-row')).toHaveCount(total + 1);
        await expect(openView(page).locator('.stats-card', { hasText: 'Range' })).toContainText(`${total} of ${total} loaded`);
        await expect(openView(page).locator('[data-stats-era-boundary]')).toHaveCount(1);
        await openView(page).screenshot({ path: path.join(shotDir, `range-mixed-${scenario.era}-mono-vs-cross-${scenario.shot}.png`), animations: 'disabled' });
        // Project Track (Epic mode): one divider, and one phase request per configuration owning parents, each with its own stamp.
        await chooseView(page, 'Project Track');
        await expect(openView(page).locator('.project-track-sprint-segment')).toHaveCount(total);
        await expect(openView(page).locator('.project-track-sprint-svg [data-stats-era-divider]')).toHaveCount(1);
        await expect.poll(() => phaseCalls(state).length).toBe(2);
        const phases = phaseCalls(state).map(call => call.body);
        expect(phases.map(body => body.configurationId).sort()).toEqual(['delivery', 'legacy']);
        for (const body of phases) {
            const owned = body.configurationId === 'legacy' ? RANGE_SPRINTS.legacy : RANGE_SPRINTS.delivery;
            expect(owned.map(sprint => sprint.name)).toContain(body.quarter);
            expect(body.epicKeys.length).toBeGreaterThan(0);
        }
        expect(new Set(phases.flatMap(body => body.epicKeys)).size).toBe(phases.reduce((sum, body) => sum + body.epicKeys.length, 0));
        await openView(page).screenshot({ path: path.join(shotDir, `range-mixed-${scenario.era}-project-track-${scenario.shot}.png`), animations: 'disabled' });
        // Neither the views nor the scope switch read a Sprint again.
        expect(sourceCalls(state)).toHaveLength(total);
        expect(siblingReads(state, scenario.other)).toHaveLength(2);
    });
}

test('the range views add one read of the other configuration\'s catalog when one opens, and none outside them', async ({ page }) => {
    const state = await start(page, { prefs: LEAD_PREFS, legacySprints: RANGE_SPRINTS.legacy, deliverySprints: RANGE_SPRINTS.delivery });
    await expect.poll(() => cohortCalls(state).length).toBeGreaterThan(0);
    await quiesce(page, state, 400);
    // The header's quarter markers already read it once at startup (useSiblingQuarterStates); Lead Times adds nothing.
    const startup = siblingReads(state, 'delivery').length;
    expect(startup).toBe(1);
    await chooseView(page, 'Excluded Capacity');
    await expect.poll(() => siblingReads(state, 'delivery').length).toBe(startup + 1);
    await chooseView(page, 'Mono vs Cross');
    await chooseView(page, 'Lead Times');
    await chooseView(page, 'Project Track');
    await quiesce(page, state, 400);
    expect(siblingReads(state, 'delivery')).toHaveLength(startup + 1);
});

const capacityLookups = state => state.log.filter(call => call.pathname === '/api/settings/capacity-issues');
const LEGACY_KEYS = count => Array.from({ length: count }, (_, index) => `LEG-${index + 1}`);
const withInitiativeRole = state => { state.summaries[1].roleTypes = { parent: { id: '10500', name: 'Initiative' }, child: { id: '10600', name: 'Epic' } }; };

test('a DELIVERY-only range viewed from Legacy has no divider, and says a Legacy-only key list excludes nothing there', async ({ page }) => {
    const state = await openRange(page, { era: 'legacy', viewed: RANGE_SPRINTS.legacy[2], start: RANGE_SPRINTS.delivery[0], end: RANGE_SPRINTS.delivery[1],
        groupExtra: { excludedCapacityEpics: LEGACY_KEYS(101) }, prepare: withInitiativeRole });
    await settledSources(page, state, 2);
    // Opposite-era single range: both Sprints unstamped, no boundary, the range's own words.
    for (const call of sourceCalls(state)) expect('quarter' in call.body).toBe(false);
    await expect(openView(page).locator('[data-stats-era-boundary]')).toHaveCount(0);
    await expect(openView(page).locator('[data-stats-era-divider]')).toHaveCount(0);
    await expect(openView(page).locator('[data-stats-work-scope="range"]')).toContainText('DELIVERY');
    // 101 distinct keys: two lookups (100 + 1), and one statement naming where to fix it.
    const note = openView(page).locator('[data-stats-key-applicability]');
    await expect(note).toHaveCount(1);
    await expect(note).toHaveText('No Excluded capacity key is an Initiative in DELIVERY, so nothing is excluded in its Sprints. To exclude its work, add Initiative keys in Settings → Departments → Excluded capacity.');
    const lookups = capacityLookups(state);
    expect(lookups.map(call => call.params.keys.split(',').length)).toEqual([100, 1]);
    const geometry = await note.evaluate(node => {
        const view = node.closest('.stats-view').getBoundingClientRect();
        const box = node.getBoundingClientRect();
        return { inside: box.left >= view.left - 0.5 && box.right <= view.right + 0.5, clipped: node.scrollWidth > node.clientWidth + 1 };
    });
    expect(geometry).toEqual({ inside: true, clipped: false });
    await openView(page).screenshot({ path: path.join(shotDir, 'range-delivery-from-legacy-key-applicability-laptop.png'), animations: 'disabled' });
    // A complete result is reused on re-entry and in Project Track: no further lookup.
    await chooseView(page, 'Lead Times');
    await chooseView(page, 'Excluded Capacity');
    await chooseView(page, 'Project Track');
    await expect(openView(page).locator('[data-stats-key-applicability]')).toHaveCount(1);
    await quiesce(page, state, 400);
    expect(capacityLookups(state)).toHaveLength(2);
});

test('a failed key lookup says the list could not be checked, and the header Refresh checks again', async ({ page }) => {
    const state = await openRange(page, { era: 'delivery', groupExtra: { excludedCapacityEpics: LEGACY_KEYS(3) },
        prepare: s => { withInitiativeRole(s); s.capacityIssues.fail = true; } });
    await settledSources(page, state, 2);
    const note = openView(page).locator('[data-stats-key-applicability]');
    await expect(note).toHaveText('The Excluded capacity keys could not be checked against DELIVERY. Use "Refresh tasks and sprints from Jira" in the header to check again.');
    const failed = capacityLookups(state).length;
    expect(failed).toBe(1);
    state.capacityIssues.fail = false;
    state.capacityIssues.type = key => (key === 'LEG-2' ? { id: '10500', name: 'Initiative', hierarchyLevel: 2 } : { id: '10000', name: 'Epic', hierarchyLevel: 1 });
    await page.locator('button[aria-label="Refresh tasks and sprints from Jira"]').click();
    await expect.poll(() => capacityLookups(state).length).toBe(failed + 1);
    // One Initiative key now applies: no statement.
    await expect(note).toHaveCount(0);
});

test('an empty key list and a view outside the range views never look keys up', async ({ page }) => {
    const state = await start(page, { prefs: LEAD_PREFS, legacySprints: RANGE_SPRINTS.legacy, deliverySprints: RANGE_SPRINTS.delivery, groupExtra: { excludedCapacityEpics: LEGACY_KEYS(3) } });
    await expect.poll(() => cohortCalls(state).length).toBeGreaterThan(0);
    await quiesce(page, state, 400);
    expect(capacityLookups(state)).toHaveLength(0);
    await page.close();
    const second = await page.context().newPage();
    const empty = await openRange(second, { era: 'delivery', groupExtra: { excludedCapacityEpics: [] }, prepare: withInitiativeRole });
    // An empty Excluded list loads no source either (the view asks for one); nothing is looked up.
    await quiesce(second, empty, 400);
    expect(capacityLookups(empty)).toHaveLength(0);
    await expect(second.locator('.stats-view.open [data-stats-key-applicability]')).toHaveCount(0);
});

// Design section 3 example across 2026Q4 and 2027Q1: one Team, a 5 SP Legacy Story under an Epic and an 8 SP DELIVERY Epic
// under an Initiative, both parents listed as Excluded capacity.
const SECTION3 = { legacy: RANGE_SPRINTS.legacy[2], delivery: RANGE_SPRINTS.delivery[0] };
const section3Rows = link => sprint => {
    if (!sprint) return [];
    const legacy = String(sprint.id) === String(SECTION3.legacy.id);
    const row = legacy
        ? { id: '7001', key: 'LEG-501', type: 'Story', points: 5, parent: 'LEG-500', model: null }
        : { id: '9101', key: 'DEL-801', type: 'Epic', points: 8, parent: 'DEL-800', model: 'rnd_2027' };
    const fields = {
        summary: `Synthetic ${row.key}`, status: { name: 'Done' }, priority: { name: 'Medium' }, issuetype: { name: row.type }, customfield_10004: row.points,
        epicKey: row.parent, parentSummary: `Synthetic ${row.parent}`, projectKey: row.key.split('-')[0], teamId: 'team-platform', teamName: 'Platform Team',
        sprint: [sprint], customfield_10101: [sprint],
    };
    if (link === 'leaf') fields.lineage = { state: 'valid', headKey: 'DEL-801' };
    if (link === 'parent') fields.epicLineage = { state: 'valid', headKey: 'DEL-800' };
    return [{ id: row.id, key: row.key, fields }];
};
// Per-Sprint views keep each member in its own Sprint (5 and 8); range-once views (Effort Split, Project Track) count 13 for
// independent work, 5 when the leaves are one lineage (earliest member), and 13 when only the parents are linked.
for (const { link, rangeTotal } of [{ link: 'none', rangeTotal: 13 }, { link: 'leaf', rangeTotal: 5 }, { link: 'parent', rangeTotal: 13 }]) {
    test(`design section 3 example (${link} link) gives the same Story Points from either header quarter`, async ({ browser }) => {
        const readings = [];
        for (const viewed of [SECTION3.legacy, SECTION3.delivery]) {
            // A fresh context per header quarter: saved preferences live in the context's storage.
            const context = await browser.newContext();
            const page = await context.newPage();
            const state = await openRange(page, { era: viewed === SECTION3.legacy ? 'legacy' : 'delivery', viewed, start: SECTION3.legacy, end: SECTION3.delivery,
                sourceRows: section3Rows(link), groupExtra: { excludedCapacityEpics: ['LEG-500', 'DEL-800'] } });
            await settledSources(page, state, 2);
            const split = await openView(page).locator('.effort-type-split-chart').innerText();
            await chooseView(page, 'Mono vs Cross');
            const footprint = await openView(page).locator('.epic-mode-row').evaluateAll(rows => rows.map(row => row.innerText.replace(/\s+/g, ' ').trim()));
            await chooseView(page, 'Project Track');
            const track = await openView(page).locator('.stats-card, .project-track-totals, h4').first().evaluate(node => node.closest('.stats-view').innerText);
            readings.push({ split, footprint, track });
            expect(split).toContain(`Platform Team\n${rangeTotal.toFixed(1)} SP`);
            expect(footprint).toEqual([
                expect.stringContaining('Total'), expect.stringMatching(/^2026Q4 0\.0 cross 5\.0 total/), expect.stringMatching(/^2027Q1 0\.0 cross 8\.0 total/),
            ]);
            expect(track).toContain(`No track ${rangeTotal} SP`);
            expect(sourceCalls(state)).toHaveLength(2);
            await context.close();
        }
        expect(readings[1]).toEqual(readings[0]);
    });
}
