const { test, expect } = require('@playwright/test');
const { appBaseUrl, installMyTeamFixture, rosterBody, rosterPerson, tasksBody, teamsBody, myTeamCalls } = require('./my_team_fixture');

const viewer = rosterPerson('a', 'Person A');
const contributor = rosterPerson('d', 'Person D');
const key = 'TA-107';
const receipt = 'b'.repeat(64);
const row = (page, id) => page.locator(`.my-team-people-row[data-account-id="acc-${id}"]`);
const value = (page, id) => row(page, id).locator('.my-team-logged-value');
const dialog = page => page.getByRole('dialog', { name: 'Log work on ' + key });
const trigger = page => page.locator('[data-log-work="TA-107"]').first();

async function open(page, { width = 1120, uncertain = false, delayed = false, capped = false } = {}) {
    let saved = false;
    const calls = await installMyTeamFixture(page, {
        prefs: { showMyTeam: true, showPlanning: false, showStats: false, showBoard: false },
        viewport: { width, height: 900 },
        roster: () => ({ status: 200, body: rosterBody({ viewerAccountId: viewer.accountId, watchers: [contributor] }) }),
        tasks: () => ({ status: 200, body: tasksBody({ issues: [
            { key, id: '107', fields: { summary: 'Improve suggestions', status: { name: 'In Progress' }, assignee: viewer, customfield_10004: 4 } },
        ] }) }),
        worklogs: (url, request) => {
            if (request.method() === 'POST') {
                saved = true;
                if (uncertain) return { abort: true };
                return { status: 201, body: { key, worklogId: '51', receipt, inRoster: true } };
            }
            const confirmed = saved && request.headers()['x-worklog-receipts'] === receipt;
            const lag = confirmed && delayed;
            if (lag) delayed = false;
            const authors = [{ accountId: contributor.accountId, seconds: 3 * 288000 }];
            if (capped) authors.push({ accountId: viewer.accountId, seconds: 230400 });
            if (confirmed && !lag) authors.push({ accountId: viewer.accountId, seconds: 57600 });
            return { status: 200, body: {
                teamId: url.searchParams.get('team'), sprintId: 41, viewerAccountId: viewer.accountId, inRoster: true,
                rosterTicket: 'TKT-101', writeContext: 'a'.repeat(64), complete: !lag, reasons: lag ? ['worklog_pending'] : [],
                startDate: '2026-10-01T00:00:00Z', endDate: '2027-01-01T00:00:00Z',
                verifiedIssueKeys: [key], issues: [{ key, issueId: '107', inSelectedTeam: true, authors }],
                ...(capped && { complete: false, reasons: ['issue_limit'] }),
            } };
        },
    });
    await page.goto(appBaseUrl + '/', { waitUntil: 'domcontentloaded' });
    await expect(value(page, 'd')).toHaveText('3');
    await row(page, 'd').click();
    await expect(page.getByText('Contributor Tickets', { exact: true })).toBeVisible();
    await expect(page.locator('.my-team-person-issues .my-team-drag-grip')).toHaveCount(0);
    return calls;
}

async function fill(page) {
    await trigger(page).click();
    const form = dialog(page);
    await expect(form).toContainText('Person A (you)');
    await form.getByLabel('Time spent').fill('2d');
    await form.getByLabel('Date').fill('2026-12-17');
    await expect(form.locator('output')).toHaveText('0.2 SP');
    return form;
}

for (const width of [820, 1120]) test('Log work from a contributor credits only the viewer at ' + width, async ({ page }) => {
    const calls = await open(page, { width });
    const panel = page.locator('.my-team-capacity');
    await expect(row(page, 'd').locator('.my-team-logged-contributed')).toHaveCSS('background-color', 'rgb(148, 98, 189)');
    await page.getByRole('button', { name: 'Sort People' }).click();
    await page.getByRole('option', { name: 'Logged SP' }).click();
    await expect(value(page, 'a')).toHaveText('0');
    await expect(panel.locator('.my-team-people-row[data-account-id]').first()).toHaveAttribute('data-account-id', 'acc-a');
    await row(page, 'a').click();
    const ticket = panel.locator('.my-team-person-issue').filter({ has: page.locator('.story-points-editor') }).first();
    await expect(ticket).toBeVisible();
    const columns = await panel.evaluate(root => [...root.querySelectorAll('.my-team-people-header > span')].map(el => el.getBoundingClientRect().right));
    const metrics = await ticket.evaluate(el => {
        const points = el.querySelector('.story-points-editor');
        const logged = el.querySelector('.my-team-logged-value');
        const font = node => ['fontFamily', 'fontSize', 'fontWeight'].map(k => getComputedStyle(node)[k]);
        return { edges: [points, logged].map(n => n.getBoundingClientRect().right), fonts: [font(points), font(logged)],
            fits: el.scrollWidth <= el.clientWidth && el.querySelector('[data-log-work]').getBoundingClientRect().right <= points.getBoundingClientRect().left };
    });
    expect(metrics.edges).toEqual(columns);
    expect(metrics.fonts[1]).toEqual([...metrics.fonts[0].slice(0, 2), '400']);
    await expect(value(page, 'a')).toHaveCSS('font-weight', '400');
    await expect(panel.locator('.my-team-people-row--team .my-team-logged-value')).toHaveCSS('font-weight', '400');
    expect(metrics.fits).toBe(true);
    await row(page, 'a').click();
    await panel.screenshot({ path: `tmp/worklogs/after-${width}.png`, animations: 'disabled' });
    const form = await fill(page);
    await expect(form).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: `tmp/worklogs/log-${width}.png`, animations: 'disabled' });
    await form.getByText('Cancel').click();
    expect(myTeamCalls(calls, 'worklogs')).toHaveLength(1);
    await fill(page);
    await form.getByLabel('Time spent').fill('1d 3SP');
    await form.getByText('Save').click();
    await expect(form.getByRole('alert')).toContainText('whole minutes');
    await form.getByLabel('Time spent').fill('2d');
    const readback = page.waitForRequest(r => r.headers()['x-worklog-receipts'] === receipt);
    await form.getByText('Save').click();
    await readback;
    await expect(value(page, 'a')).toHaveText('0.2');
    await expect(value(page, 'd')).toHaveText('3');
    await expect(row(page, 'a').locator('.my-team-logged-assigned')).toHaveCSS('background-color', 'rgb(17, 131, 124)');
    await expect(row(page, 'a')).toHaveAttribute('data-total', '4');
    const work = myTeamCalls(calls, 'worklogs');
    expect(work.map(c => c.method)).toEqual(['GET', 'POST', 'GET']);
    expect(work[1].path).toBe('/api/my-team/worklogs/' + key);
    expect(work[1].params).toEqual({ group: 'grp-a', team: 'team-a2', sprint: '2026Q4', sprintId: '41', ticket: 'TKT-101' });
    expect(work[1].body).toEqual({ issueId: '107', timeSpentSeconds: 57600, started: expect.any(String), writeContext: 'a'.repeat(64) });
});

for (const date of ['2026-10-01', '2026-12-31']) test('Log work accepts the quarter boundary ' + date, async ({ page }) => {
    const calls = await open(page);
    const form = await fill(page);
    for (const outside of ['2026-09-30', '2027-01-01']) {
        await form.getByLabel('Date').fill(outside);
        await form.getByText('Save').click();
        await expect(form.getByRole('alert')).toContainText('this quarter');
    }
    expect(myTeamCalls(calls, 'worklogs').map(c => c.method)).toEqual(['GET']);
    await form.getByLabel('Date').fill(date);
    await form.getByText('Save').click();
    await expect(value(page, 'a')).toHaveText('0.2');
    expect(myTeamCalls(calls, 'worklogs')[1].body.started.slice(0, 10)).toBe(date);
});

test('a contribution search limit leaves checked ticket values exact', async ({ page }) => {
    await open(page, { capped: true });
    await page.locator('[data-capacity-summary]').getByRole('button', { name: 'Partial' }).click();
    await page.locator('[data-capacity-summary]').screenshot({ path: 'tmp/worklogs/partial.png' });
    const details = page.locator('[data-capacity-summary] [data-worklog-notice]');
    await expect(details).toBeInViewport({ timeout: 1500 });
    await expect(details).toContainText('reached its ticket or page limit');
    await page.getByRole('button', { name: 'Partial', expanded: true }).press('Enter');
    await expect(details).toHaveCount(0);
    const logged = page.locator('.my-team-person-issue .my-team-logged-value');
    await expect(logged).toHaveText('3');
    await row(page, 'd').click();
    await row(page, 'a').click();
    await expect(logged).toHaveText('0.8');
    await expect(value(page, 'a')).toHaveText('0.8');
    await expect(page.locator('[data-worklog-notice]')).toContainText('reached its ticket or page limit');
    await page.locator('.my-team-capacity').screenshot({ path: 'tmp/worklogs/verified-ticket.png' });
});

test('readback delay offers GET retry without a second append', async ({ page }) => {
    const calls = await open(page, { delayed: true });
    const receipts = [];
    page.on('request', request => {
        if (request.method() === 'GET' && request.url().includes('/api/my-team/worklogs?')) {
            receipts.push(request.headers()['x-worklog-receipts']);
        }
    });
    const form = await fill(page);
    await form.getByText('Save').click();
    await page.getByRole('button', { name: 'Retry worklogs' }).click();
    await expect(value(page, 'a')).toHaveText('0.2');
    expect(receipts).toEqual([receipt, receipt]);
    expect(myTeamCalls(calls, 'worklogs').map(c => c.method)).toEqual(['GET', 'POST', 'GET', 'GET']);
});

test('a lost append response is never automatically repeated', async ({ page }) => {
    const calls = await open(page, { uncertain: true });
    const form = await fill(page);
    await form.getByText('Save').click();
    await expect(page.getByText(/Check Jira before logging again/).first()).toBeVisible();
    await expect(trigger(page)).toBeDisabled();
    await page.getByRole('button', { name: 'Retry worklogs' }).click();
    await expect(page.locator('.my-team-capacity')).toHaveAttribute('data-worklogs', 'ready');
    await expect(value(page, 'a')).toHaveText('0');
    await expect(page.getByText(/Check Jira before logging again/).first()).toBeVisible();
    await expect(trigger(page)).toBeDisabled();
    await page.getByRole('button', { name: 'I checked Jira' }).click();
    await expect(trigger(page)).toBeEnabled();
    expect(myTeamCalls(calls, 'worklogs').map(c => c.method)).toEqual(['GET', 'POST', 'GET']);
});

test('a restricted roster refresh invalidates a complete lead-only result on the same ticket', async ({ page }) => {
    let capacity = 10;
    const calls = await installMyTeamFixture(page, {
        prefs: { showMyTeam: true, showPlanning: false, showStats: false, showBoard: false },
        teams: () => ({ status: 200, body: teamsBody({ teamIds: ['team-a1', 'team-a2', 'team-a3'], capacityMutationEnabled: true }) }),
        roster: () => ({ status: 200, body: {
            ...rosterBody({ watchers: [], rosterStatus: capacity === 10 ? 'empty' : 'restricted', capacity }),
            candidates: [{ ticketKey: 'TKT-101', capacity, wholeMatchKey: 'Team Alpha', sprintToken: '2026Q4' }],
        } }),
        patchCapacity: (key, body) => {
            capacity = body.capacity;
            return { status: 200, body: { issueKey: key, capacity } };
        },
    });
    await page.goto(appBaseUrl + '/', { waitUntil: 'domcontentloaded' });
    const total = page.locator('.my-team-people-row--team .my-team-logged-value');
    await expect(total).toHaveText('0');
    await page.getByRole('button', { name: 'Edit team capacity' }).click();
    const input = page.getByRole('spinbutton', { name: 'Team Alpha team capacity' });
    await input.fill('12');
    await input.press('Enter');
    await expect(page.locator('[data-worklog-notice]')).toContainText('roster is incomplete');
    await expect(total).toHaveText('—');
    await expect(page.getByRole('button', { name: 'Retry worklogs' })).toBeVisible();
    expect(myTeamCalls(calls, 'worklogs')).toHaveLength(2);
});

test('a save confirmed on a different Jira date requires checking Jira', async ({ page }) => {
    await open(page);
    await page.route('**/api/my-team/worklogs/TA-107?*', route => route.fulfill({
        status: 502, json: { status: 'error', error: 'worklog_date_changed' },
    }));
    const form = await fill(page);
    await form.getByText('Save').click();
    await expect(page.locator('[data-worklog-notice]')).toContainText('on another date');
    await expect(trigger(page)).toBeDisabled();
});

test('a known preflight refusal preserves the draft for correction', async ({ page }) => {
    await open(page);
    await page.route('**/api/my-team/worklogs/TA-107?*', route => route.fulfill({
        status: 503, json: { status: 'error', error: 'worklog_unavailable' },
    }));
    const form = await fill(page);
    await form.getByText('Save').click();
    await expect(form.getByRole('alert')).toContainText('Work was not sent');
    await expect(form.getByLabel('Time spent')).toHaveValue('2d');
    await expect(form.getByLabel('Date')).toHaveValue('2026-12-17');
    await expect(form.getByText('Save')).toBeEnabled();
});

test('dismissal during CSRF prevents an append', async ({ page }) => {
    const calls = await open(page);
    const form = await fill(page);
    let release;
    const held = new Promise(resolve => { release = resolve; });
    await page.route('**/api/auth/csrf', async route => {
        await held;
        await route.fulfill({ json: { csrfToken: 'csrf-token' } });
    });
    const csrf = page.waitForRequest('**/api/auth/csrf');
    await form.getByText('Save').click();
    await csrf;
    await page.keyboard.press('Escape');
    await expect(form).toBeHidden();
    release();
    await expect(trigger(page)).toBeEnabled();
    expect(myTeamCalls(calls, 'worklogs').map(c => c.method)).toEqual(['GET']);
});

async function pick(page, team) {
    await page.locator('.view-selector .team-dropdown-toggle').click();
    await page.locator('.view-selector .team-dropdown-panel label.team-dropdown-option', { hasText: team }).click();
}

test('returning from a missing roster restores worklogs and any unresolved append warning', async ({ page }) => {
    const calls = await open(page);
    await page.route('**/api/my-team/roster?*team=team-a1*', route => route.fulfill({
        json: rosterBody({ rosterStatus: 'missing_ticket' }),
    }));
    let release;
    const held = new Promise(resolve => { release = resolve; });
    await page.route('**/api/my-team/worklogs/TA-107?*', async route => {
        await held;
        await route.abort('failed');
    });
    const form = await fill(page);
    const post = page.waitForRequest(r => r.method() === 'POST' && r.url().includes('/worklogs/'));
    await form.getByText('Save').click();
    await post;
    await pick(page, 'Team Beta');
    await expect(page.getByText('Worklogs unavailable.', { exact: false }).first()).toBeVisible();
    release();
    await pick(page, 'Team Alpha');
    await expect(value(page, 'd')).toHaveText('3');
    await expect(page.getByText(/Check Jira before logging again/).first()).toBeVisible();
    expect(myTeamCalls(calls, 'worklogs').filter(c => c.method === 'POST')).toHaveLength(1);
});
