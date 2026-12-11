// A status pill's text must sit inside the pill's own border box on every surface that renders the shared StatusPill,
// including a long Jira status with a Department Board column colour (inline background from StatusColourContext).
process.env.JEP_TEST_BASE_URL ||= 'http://localhost:5051';
const { test, expect } = require('@playwright/test');
const { installDashboardShell } = require('./epm_view_fixture');
const { createPlanningReviewMock } = require('./planning_review_mock');
const appBaseUrl = process.env.JEP_TEST_BASE_URL;
// The reported status, and a longer one so the check does not depend on which fallback font the headless browser uses.
const STATUSES = ['Awaiting Validation', 'Awaiting Customer Validation'];
const sprint = { id: 3001, name: 'Synthetic sprint', state: 'future' };
const columns = LONG => [{ id: 'await', name: 'Await', star: true, statuses: [LONG], colour: '#e8a11d' }, { id: 'done', name: 'Done', statuses: ['Release'], colour: '#13c2c2' }];
const storyId = key => String(8100 + Number(key.split('-').pop()));

async function fixture(page, surface, LONG) {
    const review = createPlanningReviewMock();
    await installDashboardShell(page);
    await page.addInitScript(prefs => localStorage.setItem('jira_dashboard_ui_prefs_v1', JSON.stringify(prefs)), { selectedView: 'eng', selectedSprint: sprint.id, sprintName: sprint.name, activeGroupId: 'synthetic', showBoard: surface === 'board', showPlanning: surface === 'table', showAlertsPanel: false });
    await page.route('**/api/**', async route => {
        const request = route.request();
        const url = new URL(request.url());
        const json = payload => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(payload) });
        if (url.pathname === '/api/auth/refresh') return route.fulfill({ status: 204, body: '' });
        if (url.pathname === '/api/auth/csrf') return json({ csrfToken: 'synthetic' });
        if (url.pathname === '/api/config') return json({ jiraUrl: 'https://jira.example.test', authMode: 'atlassian_oauth', userCanEditSettings: true, environmentConfigExists: true, projectsConfigured: true });
        if (url.pathname === '/api/groups-config') return json({ version: 1, configRevision: 1, defaultGroupId: 'synthetic', source: 'workspace_db', groups: [{ id: 'synthetic', name: 'Synthetic department', teamIds: ['synthetic-team'], labels: ['synthetic'], board: { columns: columns(LONG), inheritColumnColours: true } }], preferences: { onboardingDone: true, onboardingRequired: false, completedOnboardingModules: ['catch-up', 'configuration', 'planning', 'board', 'statistics'], activeGroupId: 'synthetic', effectiveVisibleGroupIds: ['synthetic'] } });
        if (url.pathname === '/api/sprints') return json({ sprints: [sprint] });
        if (url.pathname === '/api/projects/selected') return json({ selected: [] });
        if (url.pathname === '/api/tasks-with-team-name') {
            const assignee = { displayName: 'Synthetic Person', accountId: 'acc-1' };
            const epic = { key: 'SYNTH-EPIC', summary: 'Synthetic epic', status: LONG, assignee, teamId: 'synthetic-team', teamName: 'Synthetic team', sprint: [sprint] };
            const issues = ['SYNTH-1', 'SYNTH-2'].map(key => ({ id: storyId(key), key, fields: { summary: `${key} synthetic story`, status: { name: LONG }, assignee, priority: { name: 'Major' }, issuetype: { name: 'Story' }, customfield_10004: 1, epicKey: epic.key, parentSummary: epic.summary, projectKey: 'SYNTH', teamId: 'synthetic-team', teamName: 'Synthetic team', sprint: [sprint], subtaskSummary: key === 'SYNTH-1' ? { total: 1, done: 0, inProgress: 0, waiting: 1, statusCounts: { [LONG]: 1 } } : null } }));
            return json(url.searchParams.get('project') === 'tech' || url.searchParams.get('purpose') ? { issues: [], epics: {}, epicsInScope: [], names: {} } : { issues, epics: { [epic.key]: epic }, epicsInScope: [epic], names: {} });
        }
        if (url.pathname === '/api/issues/subtasks') return json({ parentKey: 'SYNTH-1', subtasks: [{ key: 'SYNTH-1-A', summary: 'Synthetic subtask', status: { name: LONG }, assignee: { displayName: 'Dasha Synthetic' }, issueType: 'Sub-task' }], summary: { total: 1, done: 0, waiting: 1, statusCounts: { [LONG]: 1 } } });
        if (url.pathname === '/api/issues/transitions/options') return json({ issues: [], targetStatuses: [] });
        if (url.pathname === '/api/issues/description') return json({ key: 'SYNTH-EPIC', html: '<p>Synthetic description</p>', isEmpty: false });
        if (url.pathname === '/api/issues/statuses/catalog') return json({ statuses: [LONG, 'Release'].map(name => ({ name, statusCategoryKey: 'indeterminate' })) });
        if (/^\/api\/eng\/sprints\/[^/]+\/review(?:\/values\/read)?$/.test(url.pathname)) return json(review.response(request, { capabilities: { canRead: true, canSave: true } }));
        if (/^\/api\/eng\/sprints\/[^/]+\/assignee-capacity\/planned\/read$/.test(url.pathname)) return json({ sprintId: url.pathname.split('/')[4], capabilities: { canRead: true, canSave: true }, teams: [] });
        if (url.pathname === '/api/dependencies') return json({ dependencies: {} });
        if (url.pathname === '/api/missing-info') return json({ issues: [], epics: [], count: 0, epicCount: 0 });
        if (url.pathname === '/api/backlog-epics') return json({ epics: [] });
        return json({ enabled: false, connected: false, weights: [], capacity: [], teams: [], totalCapacity: 0 });
    });
}

// Text ink (Range over the contents) versus the pill's border box, per visible pill.
const misfits = page => page.evaluate(() => [...document.querySelectorAll('.status-pill')].filter(el => el.getClientRects().length && el.textContent.trim()).map(el => {
    const box = el.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(el);
    const ink = range.getBoundingClientRect();
    return { tag: el.tagName, cls: el.className, text: el.textContent.trim(), left: ink.left - box.left, right: box.right - ink.right, scroll: el.scrollWidth - el.clientWidth };
}).filter(m => m.left < -0.5 || m.right < -0.5 || m.scroll > 0.5));
const visible = page => page.evaluate(() => [...document.querySelectorAll('.status-pill')].filter(el => el.getClientRects().length && el.textContent.trim()).length);

const cases = [
    ['Catch Up Story and Epic pills', 'catch_up', async () => {}],
    ['Catch Up subtask pill', 'catch_up', async page => { await page.locator('.task-item[data-task-key="SYNTH-1"] .story-subtasks-toggle').click(); await expect(page.locator('.story-subtask-row .status-pill')).toBeVisible(); }],
    ['Planning table Epic pill', 'table', async page => { await expect(page.locator('.planning-review-table .status-pill').first()).toBeVisible(); }],
    ['Planning table Story pill', 'table', async page => { await page.getByRole('radio', { name: 'Stories', exact: true }).click(); await expect(page.locator('.planning-review-table .status-pill').first()).toBeVisible(); }],
    ['Board card and open panel pills', 'board', async page => { await expect(page.locator('.ecard .status-pill')).toBeVisible(); await page.locator('.ecard[data-epic-key="SYNTH-EPIC"]').click(); await expect(page.locator('.m-head .status-pill, [role="dialog"] .status-pill').first()).toBeVisible(); }],
];
for (const status of STATUSES) for (const [label, surface, prepare] of cases) {
    test(`${label} keep "${status}" inside the pill`, async ({ page }) => {
        await page.setViewportSize({ width: 1280, height: 900 });
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await fixture(page, surface, status);
        await page.goto(appBaseUrl, { waitUntil: 'networkidle' });
        await prepare(page);
        await page.addStyleTag({ content: '* { animation: none !important; transition: none !important; }' });
        await page.evaluate(() => document.fonts.ready);
        expect(await visible(page)).toBeGreaterThan(0);
        expect(await misfits(page)).toEqual([]);
    });
}

// The reported text only just fits in the headless fallback font, so widen every pill's glyphs to stand in for the real web fonts: the Board panel Story rows (a fixed 5.8rem status track before the fix) must size to their status, and Catch Up must keep doing so.
test('Board panel Story rows size the status track to a wide status', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await fixture(page, 'board', 'Awaiting Validation');
    await page.goto(appBaseUrl, { waitUntil: 'networkidle' });
    await page.locator('.ecard[data-epic-key="SYNTH-EPIC"]').click();
    await expect(page.locator('.story-subtask-row .status-pill')).toHaveCount(2);
    await page.addStyleTag({ content: '* { animation: none !important; transition: none !important; } .story-subtask-row .status-pill { letter-spacing: 0.25em !important; }' });
    await page.evaluate(() => document.fonts.ready);
    expect(await misfits(page)).toEqual([]);
});
