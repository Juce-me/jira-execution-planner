// #311 edit actions: any ticket can be dragged between people. A reassignment that finds a different owner than the drag started
// from asks for confirmation before writing. Jira is a synthetic stateful stub (no live Jira).
const { test, expect } = require('@playwright/test');
const { appBaseUrl, SPRINTS, installMyTeamFixture, teamsBody, readinessBody, rosterBody, tasksBody, settle } = require('./my_team_fixture');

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

async function open(page, { fail = false, holder = null, hold = null } = {}) {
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
        if (hold) await hold;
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

test('edit actions: a drop while another write is open is refused with a note and sends nothing', async ({ page }) => {
    let release;
    const hold = new Promise((resolve) => { release = resolve; });
    const jira = await open(page, { hold });
    await drag(page, 'ALP-21', personRow(page, 0));
    await expect.poll(() => jira.posts.length).toBe(1);
    await drag(page, 'ALP-22', personRow(page, 1));
    await expect(page.locator('.my-team-assign-note').filter({ hasText: 'Drop again when it finishes' })).toHaveText('Saving ALP-21. Drop again when it finishes.');
    expect(jira.posts.length).toBe(1);
    release();
    await expect.poll(() => jira.assignee['ALP-21']?.accountId).toBeTruthy();
    expect(jira.posts.length).toBe(1);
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


// Task 6: the capacity pencil on the total writes the Jira ticket. `ticket` shapes the roster's candidate (the way the route sends it).
async function openCapacity(page, { ticket = {}, rosterStatus = 'ok', rowState = 'ok', patch = null, mutation = true, combined = false, issues = null } = {}) {
    const candidate = { ticketKey: 'CAP-1', capacity: 10, wholeMatchKey: 'Team Alpha', sprintToken: '2026Q4', ...ticket };
    const jira = { capacity: candidate.capacity };
    const calls = await installMyTeamFixture(page, {
        prefs: MY_TEAM_PREFS, delivery: true, sprints: SPRINTS,
        readiness: (url) => ({ status: 200, body: readinessBody(url, []) }),
        teams: (url) => ({ status: 200, body: { ...teamsBody({ teamIds: ['team-a1', 'team-a2', 'team-a3'], capacityMutationEnabled: mutation }), teams: ['team-a1', 'team-a2', 'team-a3'].map((id) => ({ catalogTeamId: id, teamName: id === 'team-a2' ? 'Team Alpha' : id, nameResolved: true, role: null, state: id === 'team-a2' ? rowState : 'ok', joinEligible: false, joinRefusal: null, scenarioSizeCounted: !(combined && id === 'team-a2'), candidates: [] })) } }),
        roster: (url) => ({ status: 200, body: { ...rosterBody({ sprint: url.searchParams.get('sprint'), rosterStatus, ticketKey: candidate.ticketKey, capacity: jira.capacity }), candidates: rosterStatus === 'missing_ticket' ? [] : [{ ...candidate, capacity: jira.capacity }] } }),
        tasks: () => ({ status: 200, body: tasksBody({ issues: issues || [leaf('ALP-21', 3, null), leaf('ALP-22', 2, null)] }) }),
        patchCapacity: (key, body) => {
            if (patch) return patch(key, body, jira);
            jira.capacity = body.capacity;
            return { status: 200, body: { issueKey: key, capacity: body.capacity } };
        },
    });
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('.my-team-capacity-total')).toBeVisible();
    return { calls, jira };
}
const capPencil = (page) => page.locator('.my-team-capacity').getByRole('button', { name: 'Edit team capacity' });
const patches = (calls) => calls.filter((call) => call.method === 'PATCH' && /^\/api\/capacity\/[^/]+$/.test(call.path));

test('edit actions: the capacity pencil sits on the total, shows on hover, keeps the Team row height and returns focus', async ({ page }) => {
    const { calls } = await openCapacity(page);
    const row = page.locator('.my-team-people-row--team');
    const total = page.locator('.my-team-capacity-total');
    await expect(total).toContainText('/ 10');
    await settle(page);
    await expect(capPencil(page)).toHaveCSS('opacity', '0');
    const before = await row.boundingBox();
    await row.hover();
    await expect(capPencil(page)).toHaveCSS('opacity', '1');
    const geometry = await page.evaluate(() => {
        const pencil = document.querySelector('.my-team-capacity-pencil').getBoundingClientRect();
        const figure = document.querySelector('.my-team-capacity-figure').getBoundingClientRect();
        return { insideTotal: pencil.right <= document.querySelector('.my-team-capacity-total').getBoundingClientRect().right + 1, rightOfNumber: pencil.left >= figure.left };
    });
    expect(geometry).toEqual({ insideTotal: true, rightOfNumber: true });
    await capPencil(page).click();
    const input = page.getByRole('spinbutton', { name: 'Team Alpha team capacity' });
    await expect(input).toHaveValue('10');
    await settle(page);
    const during = await row.boundingBox();
    expect(Math.round(during.height)).toBe(Math.round(before.height));
    // The input and both icons stay inside the capacity block and the input is not clipped.
    const inside = await page.evaluate(() => {
        const edge = document.querySelector('.my-team-capacity').getBoundingClientRect().right;
        return [...document.querySelectorAll('.my-team-capacity-editor input, .my-team-capacity-editor button')].every((node) => node.getBoundingClientRect().right <= edge);
    });
    expect(inside).toBe(true);
    await input.press('Escape');
    await expect(capPencil(page)).toBeFocused();
    await capPencil(page).click();
    await input.fill('12');
    await input.press('Enter');
    await expect(total).toContainText('/ 12');
    await expect(capPencil(page)).toBeFocused();
    expect(patches(calls).map((call) => [call.path, call.body])).toEqual([['/api/capacity/CAP-1', { sprintName: '2026Q4', teamName: 'Team Alpha', expectedCapacity: 10, capacity: 12 }]]);
    expect(calls.filter((call) => call.path.includes('assignee-capacity') && call.method !== 'POST')).toEqual([]);
});

test('edit actions: a blank ticket edits Jira with a null expected value and writes no database number', async ({ page }) => {
    const { calls } = await openCapacity(page, { ticket: { capacity: null } });
    await expect(page.locator('.my-team-capacity-total')).toContainText('—');
    await capPencil(page).click();
    const input = page.getByRole('spinbutton', { name: 'Team Alpha team capacity' });
    await expect(input).toHaveValue('');
    await input.fill('7');
    await input.press('Enter');
    await expect(page.locator('.my-team-capacity-total')).toContainText('/ 7');
    expect(patches(calls).map((call) => call.body)).toEqual([{ sprintName: '2026Q4', teamName: 'Team Alpha', expectedCapacity: null, capacity: 7 }]);
    expect(calls.filter((call) => /assignee-capacity$/.test(call.path) && call.method === 'PATCH')).toEqual([]);
});

test('edit actions: the blank state, its call to action and the Set capacity row share one editor', async ({ page }) => {
    await openCapacity(page, { ticket: { capacity: null } });
    await expect(page.locator('.my-team-capacity')).toContainText('No capacity set for 2026Q4');
    await page.locator('.my-team-capacity').getByRole('button', { name: 'Set team capacity →' }).click();
    await expect(page.getByRole('spinbutton', { name: 'Team Alpha team capacity' })).toBeFocused();
    await expect(page.getByRole('spinbutton')).toHaveCount(1);
});

test('edit actions: a combined ticket shows a disabled pencil with its reason', async ({ page }) => {
    const { calls } = await openCapacity(page, { combined: true });
    await expect(capPencil(page)).toBeDisabled();
    await expect(capPencil(page)).toHaveAttribute('title', /more than one Team/);
    expect(patches(calls)).toEqual([]);
});

test('edit actions: a confirmed-missing ticket saves the stored number, never a Jira ticket', async ({ page }) => {
    const { calls } = await openCapacity(page, { rosterStatus: 'missing_ticket', rowState: 'missing_ticket' });
    await capPencil(page).click();
    const input = page.getByRole('spinbutton', { name: /team capacity \(not in Jira\)/ });
    await input.fill('9');
    await input.press('Enter');
    await expect(page.locator('.my-team-capacity-total')).toContainText('/ 9');
    expect(patches(calls)).toEqual([]);
});

test('edit actions: a refused capacity save keeps the draft and restores Jira\'s value on Discard', async ({ page }) => {
    const { calls } = await openCapacity(page, { patch: () => ({ status: 500, body: { error: 'jira_capacity_update_failed' } }) });
    await capPencil(page).click();
    const input = page.getByRole('spinbutton', { name: 'Team Alpha team capacity' });
    await input.fill('12');
    await input.press('Enter');
    await expect(page.locator('.my-team-capacity-error[role="alert"]')).toBeVisible();
    await expect(input).toHaveValue('12');
    await page.locator('.my-team-capacity-error').getByRole('button', { name: 'Discard' }).click();
    await expect(page.locator('.my-team-capacity-total')).toContainText('/ 10');
    expect(patches(calls)).toHaveLength(1);
});

test('edit actions: a save is read back past the server cache and a Team with a ticket never saves the stored number', async ({ page }) => {
    const { calls } = await openCapacity(page);
    await capPencil(page).click();
    const input = page.getByRole('spinbutton', { name: 'Team Alpha team capacity' });
    await input.fill('12');
    await input.press('Enter');
    await expect(page.locator('.my-team-capacity-total')).toContainText('/ 12');
    await expect.poll(() => calls.filter((call) => call.path === '/api/my-team/roster' && call.params.refresh === 'true').length).toBe(1);
    expect(calls.filter((call) => /assignee-capacity$/.test(call.path) && call.method === 'PATCH')).toEqual([]);
});

test('edit actions: Retry after a conflict on a blank ticket sends the blank baseline', async ({ page }) => {
    let attempt = 0;
    const { calls } = await openCapacity(page, {
        ticket: { capacity: 10 },
        patch: (key, body, jira) => {
            attempt += 1;
            if (attempt === 1) { jira.capacity = null; return { status: 409, body: { error: 'capacity_conflict', currentCapacity: null } }; }
            jira.capacity = body.capacity;
            return { status: 200, body: { issueKey: key, capacity: body.capacity } };
        },
    });
    await capPencil(page).click();
    const input = page.getByRole('spinbutton', { name: 'Team Alpha team capacity' });
    await input.fill('7');
    await input.press('Enter');
    await page.locator('.my-team-capacity-error').getByRole('button', { name: 'Retry' }).click();
    await expect(page.locator('.my-team-capacity-total')).toContainText('/ 7');
    expect(patches(calls).map((call) => call.body.expectedCapacity)).toEqual([10, null]);
});

test('edit actions: writes off with a ticket disables the pencil with its reason and sends nothing', async ({ page }) => {
    const { calls } = await openCapacity(page, { mutation: false });
    await expect(capPencil(page)).toBeDisabled();
    await expect(capPencil(page)).toHaveAttribute('title', /not enabled/);
    expect([...patches(calls), ...calls.filter((call) => /assignee-capacity$/.test(call.path) && call.method === 'PATCH')]).toEqual([]);
});

test('edit actions: a clipped attention summary shows its full text on hover; a short one shows nothing', async ({ page }) => {
    const long = `${'Long synthetic summary that cannot fit one row '.repeat(8)}END`;
    const clipped = leaf('ALP-31', null, null);
    clipped.fields.summary = long;
    await openCapacity(page, { issues: [clipped, leaf('ALP-32', null, null)] });
    const rows = page.locator('.alert-story[data-attention-source="missing_story_points"]');
    await rows.filter({ hasText: 'ALP-32' }).locator('.alert-story-link').hover();
    await expect(page.locator('.epic-full-value-readout')).toHaveCount(0);
    await rows.filter({ hasText: 'ALP-31' }).locator('.alert-story-link').hover();
    await expect(page.locator('.epic-full-value-readout')).toContainText(/^ALP-31 Long synthetic summary.*END$/);
});
