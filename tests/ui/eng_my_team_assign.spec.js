// #311: My Team People rows. A ticket key opens its Jira issue, and an Unassigned ticket is assigned in place, either through
// the shared assignee picker or by dragging its grip onto a person's row. Jira is a synthetic stateful stub (no live Jira).
const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { appBaseUrl, SPRINTS, engMode, installMyTeamFixture, readinessBody, rosterBody, tasksBody, settle } = require('./my_team_fixture');

const MY_TEAM_PREFS = { showMyTeam: true, showPlanning: false, showStats: false, showBoard: false };
const SHOTS = path.join(__dirname, '..', '..', 'tmp', 'my-team-assign');
fs.mkdirSync(SHOTS, { recursive: true });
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

async function open(page, { fail = false, uncertain = null } = {}) {
    const jira = { assignee: { 'ALP-21': null, 'ALP-22': null }, posts: [], gets: [] };
    const issues = () => Object.entries(jira.assignee).map(([key, who]) => leaf(key, key === 'ALP-21' ? 3 : 2, who));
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
            return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
                issueKey: key, field: 'assignee', editable: true, reason: null, currentValue: null,
                baseUpdated: '2026-11-01T00:00:00.000+0000', mappingRevision: 'rev-1', me: { accountId: 'acc-viewer', displayName: 'Viewer Person' },
            }) });
        }
        const body = request.postDataJSON();
        jira.posts.push({ key, path: url.pathname, body, headers: request.headers() });
        if (uncertain && key === 'ALP-21') {
            await uncertain;
            return route.fulfill({ status: 503, json: { error: 'write_outcome_unknown', issueKey: key, field: 'assignee' } });
        }
        if (fail) return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: 'jira_field_rejected', message: 'synthetic' }) });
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

test('a ticket key under a person links to its Jira issue', async ({ page }) => {
    await open(page);
    const link = issueRow(page, 'ALP-21').locator('a.task-key-link');
    await expect(link).toHaveAttribute('href', 'https://jira.example/browse/ALP-21');
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', /noopener/);
    await settle(page);
    await page.locator('.my-team-people').screenshot({ path: path.join(SHOTS, 'unassigned-expanded.png'), animations: 'disabled' });
    // The summary is not a link and the row does not toggle when the key is the click target's neighbour.
    await expect(issueRow(page, 'ALP-21')).toBeVisible();
});

test('the Assign picker writes only that ticket\'s own assignee and moves it to the person', async ({ page }) => {
    const jira = await open(page);
    await issueRow(page, 'ALP-21').getByRole('combobox', { name: /Assignee/ }).click();
    await expect.poll(() => jira.gets.length).toBe(1);
    expect(jira.gets[0].params).toMatchObject({ field: 'assignee', configurationId: 'delivery' });
    await page.getByRole('option', { name: /Viewer Person/ }).click();
    await expect.poll(() => jira.posts.length).toBe(1);
    expect(jira.posts[0].path).toBe('/api/issues/ALP-21/field');
    expect(jira.posts[0].body).toMatchObject({ field: 'assignee', value: { accountId: 'acc-viewer' }, configuration: STAMP });
    expect(jira.posts[0].headers['x-csrf-token']).toBe('csrf-token');
    await expect(issueRow(page, 'ALP-21'), 'the ticket left Unassigned').toHaveCount(0);
    await expect(issueRow(page, 'ALP-22')).toBeVisible();
    await settle(page);
    await expect(page.locator('.my-team-people-row[data-account-id="acc-viewer"]')).toHaveAttribute('data-total', '3');
});

test('dragging the grip onto a person row assigns that ticket and highlights the drop row', async ({ page }) => {
    const jira = await open(page);
    const target = personRow(page, 0);
    const accountId = await target.getAttribute('data-account-id');
    const grip = issueRow(page, 'ALP-22').locator('.my-team-drag-grip');
    const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
    await grip.dispatchEvent('dragstart', { dataTransfer });
    await target.dispatchEvent('dragover', { dataTransfer });
    await expect(target).toHaveClass(/is-drop-target/);
    await target.dispatchEvent('drop', { dataTransfer });
    await expect.poll(() => jira.posts.length).toBe(1);
    expect(jira.posts[0].path).toBe('/api/issues/ALP-22/field');
    expect(jira.posts[0].body.value.accountId).toBe(accountId);
    await expect(issueRow(page, 'ALP-22')).toHaveCount(0);
    await expect(target).not.toHaveClass(/is-drop-target/);
    await expect(page.locator('.my-team-people-row.is-unassigned')).toHaveAttribute('data-total', '3');
});

test('a refused drop keeps the ticket Unassigned and says why with a Discard action', async ({ page }) => {
    const jira = await open(page, { fail: true });
    const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
    await issueRow(page, 'ALP-22').locator('.my-team-drag-grip').dispatchEvent('dragstart', { dataTransfer });
    await personRow(page, 0).dispatchEvent('drop', { dataTransfer });
    await expect.poll(() => jira.posts.length).toBe(1);
    const note = page.locator('.my-team-assign-note');
    await expect(note).toHaveAttribute('role', 'alert');
    await expect(issueRow(page, 'ALP-22')).toBeVisible();
    await note.getByRole('button', { name: 'Discard' }).click();
    await expect(note).toHaveCount(0);
});

test('My Team keeps ownership of an uncertain assignment across a Planning visit', async ({ page }) => {
    let release;
    const uncertain = new Promise(resolve => { release = resolve; });
    const jira = await open(page, { uncertain });
    await issueRow(page, 'ALP-21').getByRole('combobox', { name: /Assignee/ }).click();
    await page.getByRole('option', { name: /Viewer Person/ }).click();
    await expect.poll(() => jira.posts.length).toBe(1);
    await engMode(page, 'Planning').click();
    await page.getByRole('radio', { name: 'Epics', exact: true }).click();
    release();
    const table = page.locator('.planning-review-table tbody');
    const control = key => table.locator(`[data-issue-key="${key}"]`).getByRole('combobox', { name: /Assignee/ });
    await expect(control('ALP-21')).toHaveAttribute('title', /My Team/);
    await control('ALP-21').click();
    await expect(page.getByRole('option', { name: /Viewer Person/ })).toHaveCount(0);
    await expect(page.locator('.issue-person-editor-menu')).toContainText('My Team');
    await control('ALP-21').press('Escape');
    await control('ALP-22').click();
    await page.getByRole('option', { name: /Viewer Person/ }).click();
    await expect.poll(() => jira.posts.map(post => post.key)).toEqual(['ALP-21', 'ALP-22']);
    await engMode(page, 'My Team').click();
    await page.locator('.my-team-people-row.is-unassigned').click();
    await page.getByRole('button', { name: 'Review', exact: true }).click();
    await page.getByRole('button', { name: 'Check Jira', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Check Jira', exact: true })).toHaveCount(0);
    expect(jira.posts).toHaveLength(2);
});
