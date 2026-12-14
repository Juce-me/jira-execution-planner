// #311 edit actions: any ticket can be dragged between people. A reassignment that finds a different owner than the drag started
// from asks for confirmation before writing. Jira is a synthetic stateful stub (no live Jira).
const { test, expect } = require('@playwright/test');
const { appBaseUrl, SPRINTS, installMyTeamFixture, readinessBody, rosterBody, tasksBody, settle } = require('./my_team_fixture');

const MY_TEAM_PREFS = { showMyTeam: true, showPlanning: false, showStats: false, showBoard: false };
const STAMP = { id: 'delivery', revision: 2, quarter: '2026Q4', digest: null };

const leaf = (key, points, assignee) => ({
    id: key, key,
    fields: {
        summary: `Summary ${key}`, status: { name: 'To Do' }, priority: { name: 'Major' }, issuetype: { name: 'Story' },
        assignee, updated: '2026-11-01T00:00:00.000+0000', customfield_10004: points,
        epicKey: 'ALP-100', parentSummary: 'Synthetic epic', projectKey: 'ALP', teamId: 'team-a2', teamName: 'Team Alpha',
        sprint: [{ id: 41, name: '2026Q4', state: 'active' }],
    },
});

async function open(page, { fail = false, holder = null } = {}) {
    const jira = { assignee: { 'ALP-21': null, 'ALP-22': null }, points: { 'ALP-21': 3, 'ALP-22': 2 }, posts: [], gets: [] };
    const issues = () => Object.entries(jira.assignee).map(([key, who]) => leaf(key, jira.points[key], who));
    await installMyTeamFixture(page, {
        prefs: MY_TEAM_PREFS, delivery: true, sprints: SPRINTS,
        readiness: (url) => ({ status: 200, body: readinessBody(url, []) }),
        roster: (url) => ({ status: 200, body: rosterBody({ sprint: url.searchParams.get('sprint'), capacity: 10 }) }),
        tasks: (url) => {
            const teamIds = url.searchParams.get('teamIds') || '';
            if (teamIds && !teamIds.includes(',')) return { status: 200, body: tasksBody({ issues: issues() }) };
            if (url.searchParams.get('project') === 'tech' || url.searchParams.get('purpose')) return { status: 200, body: tasksBody() };
            return { status: 200, body: { ...tasksBody({ issues: issues() }), epics: {} } };
        },
    });
    await page.route(/\/api\/issues\/[^/]+\/(editable-fields|field)(\?.*)?$/, async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        const key = decodeURIComponent(url.pathname.split('/')[3]);
        if (url.pathname.endsWith('/editable-fields')) {
            jira.gets.push({ key, params: Object.fromEntries(url.searchParams) });
            const field = url.searchParams.get('field') || 'assignee';
            return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
                issueKey: key, field, editable: true, reason: null, currentValue: field === 'storyPoints' ? jira.points[key] : (holder || jira.assignee[key]),
                baseUpdated: '2026-11-01T00:00:00.000+0000', mappingRevision: 'rev-1', me: { accountId: 'acc-viewer', displayName: 'Viewer Person' },
            }) });
        }
        const body = request.postDataJSON();
        jira.posts.push({ key, path: url.pathname, body, headers: request.headers() });
        if (fail) return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: 'jira_field_rejected', message: 'synthetic' }) });
        if (body.field === 'storyPoints') {
            jira.points[key] = body.value;
            return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ issueKey: key, field: 'storyPoints', result: 'success', value: body.value, updated: '2026-11-02T00:00:01.000+0000' }) });
        }
        jira.assignee[key] = { accountId: body.value.accountId, displayName: body.value.displayName };
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
            issueKey: key, field: 'assignee', result: 'success', value: { accountId: body.value.accountId, displayName: body.value.displayName }, updated: '2026-11-02T00:00:01.000+0000',
        }) });
    });
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'domcontentloaded' });
    const unassigned = page.locator('.my-team-people-row.is-unassigned');
    await expect(unassigned).toBeVisible();
    await unassigned.click();
    await expect(page.locator('.my-team-person-issue').filter({ hasText: 'ALP-21' })).toBeVisible();
    return jira;
}

const issueRow = (page, key) => page.locator('.my-team-person-issue').filter({ hasText: key });
const personRow = (page, nth) => page.locator('.my-team-people-row[data-account-id]:not(.is-unassigned):not([data-account-id=""])').nth(nth);


const drag = async (page, key, row) => {
    const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
    await issueRow(page, key).locator('.my-team-drag-grip').dispatchEvent('dragstart', { dataTransfer });
    await row.dispatchEvent('dragover', { dataTransfer });
    await row.dispatchEvent('drop', { dataTransfer });
};

test('edit actions: an assigned ticket can be dragged to another person and totals follow', async ({ page }) => {
    const jira = await open(page);
    const first = personRow(page, 0);
    const second = personRow(page, 1);
    const firstId = await first.getAttribute('data-account-id');
    const secondId = await second.getAttribute('data-account-id');
    await drag(page, 'ALP-21', first);
    await expect.poll(() => jira.posts.length).toBe(1);
    await first.click();
    await expect(issueRow(page, 'ALP-21')).toBeVisible();
    await drag(page, 'ALP-21', second);
    await expect.poll(() => jira.posts.length).toBe(2);
    expect(jira.posts[1].path).toBe('/api/issues/ALP-21/field');
    expect(jira.posts[1].body.value.accountId).toBe(secondId);
    await settle(page);
    await expect(page.locator(`.my-team-people-row[data-account-id="${secondId}"]`)).toHaveAttribute('data-total', '3');
    await expect(page.locator(`.my-team-people-row[data-account-id="${firstId}"]`)).toHaveAttribute('data-total', '0');
});

test('edit actions: a ticket reassigned in Jira since the drag asks before writing', async ({ page }) => {
    const jira = await open(page, { holder: { accountId: 'acc-other', displayName: 'Other Person' } });
    await drag(page, 'ALP-21', personRow(page, 0));
    const note = page.locator('.my-team-assign-note');
    await expect(note).toContainText('Now assigned to Other Person');
    expect(jira.posts.length).toBe(0);
    await note.getByRole('button', { name: 'Discard' }).click();
    await expect(note).toHaveCount(0);
    expect(jira.posts.length).toBe(0);
});

test('edit actions: Story Points in a person row write only that ticket and move the totals', async ({ page }) => {
    const jira = await open(page);
    const first = personRow(page, 0);
    await drag(page, 'ALP-21', first);
    await expect.poll(() => jira.posts.length).toBe(1);
    await first.click();
    const editor = issueRow(page, 'ALP-21').getByLabel('Story Points');
    await editor.click();
    await editor.fill('8');
    await editor.press('Enter');
    await expect.poll(() => jira.posts.length).toBe(2);
    expect(jira.posts[1].path).toBe('/api/issues/ALP-21/field');
    expect(jira.posts[1].body).toMatchObject({ field: 'storyPoints', value: 8 });
    await settle(page);
    await expect(first).toHaveAttribute('data-total', '8');
});

test('edit actions: a refused estimate restores the number and shows the error', async ({ page }) => {
    const jira = await open(page, { fail: true });
    const unassigned = page.locator('.my-team-people-row.is-unassigned');
    const editor = issueRow(page, 'ALP-21').getByLabel('Story Points');
    await editor.click();
    await editor.fill('9');
    await editor.press('Enter');
    await expect.poll(() => jira.posts.length).toBe(1);
    await expect(issueRow(page, 'ALP-21').locator('[role="alert"]')).toBeVisible();
    await expect(unassigned).toHaveAttribute('data-total', '5');
});
