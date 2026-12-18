// #311 Task 4: the My Team Capacity and People block and the number-only stored-capacity editor (spec sections 6, 8, 12 and
// 16; approved mock 03-capacity-people). Synthetic data only; every request is stubbed by the shared My Team fixture.
const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { appBaseUrl, installMyTeamFixture, rosterBody, rosterPerson, rosterMembers, teamsBody, tasksBody, plannedReadBody, settle } = require('./my_team_fixture');

const MY_TEAM_PREFS = { showMyTeam: true, showPlanning: false, showStats: false, showBoard: false };
const SHOTS = path.join(__dirname, '..', '..', 'tmp', 'my-team-4');
fs.mkdirSync(SHOTS, { recursive: true });
const view = (page) => page.getByRole('region', { name: 'My Team' });
const panel = (page) => page.locator('.my-team-capacity');
const refresh = (page) => page.getByRole('button', { name: 'Refresh tasks and sprints from Jira' });
const shot = (page, name) => panel(page).screenshot({ path: path.join(SHOTS, `cap-${name}.png`), animations: 'disabled' });

const A = rosterPerson('a', 'Person A');
const B = rosterPerson('b', 'Person B');
const [C, D, E] = rosterMembers(3);
const issue = (key, status, sp, assignee) => ({ key, fields: { summary: `Summary ${key}`, status: { name: status }, customfield_10004: sp, assignee: assignee ? { accountId: assignee.accountId, displayName: assignee.displayName } : null } });
// Team total 56: Done 22, In progress 12, Left 22. Person A 8, B 7, C 4, D 0, Person X (not on the roster) 5, Unassigned 32.
const ISSUES = [
    issue('TA-1', 'Done', 5, A), issue('TA-2', 'In Progress', 2, A), issue('TA-3', 'To Do', 1, A),
    issue('TA-4', 'Done', 3, B), issue('TA-5', 'In Progress', 2, B), issue('TA-6', 'To Do', 2, B),
    issue('TA-7', 'Done', 4, C),
    issue('TA-8', 'Done', 5, { accountId: 'acc-x', displayName: 'Person X' }),
    issue('TA-9', 'Done', 5, null), issue('TA-10', 'In Progress', 8, null), issue('TA-11', 'To Do', 19, null),
];
// Writes other than the app's own session refresh (`/api/auth/refresh`, not a My Team call) and the planned/read POST.
const nonReads = (calls) => calls.filter((call) => call.method && call.method !== 'GET' && !/planned\/read$/.test(call.path) && !['/api/analytics/context', '/api/auth/refresh'].includes(call.path));

async function open(page, options = {}) {
    const { issues = ISSUES, meta, roster, teams, planned, savePlanned, tasks, analytics = false } = options;
    const calls = await installMyTeamFixture(page, {
        prefs: MY_TEAM_PREFS, worklogs: options.worklogs || (url => ({ status: 200, body: {
            teamId: url.searchParams.get('team'), sprintId: Number(url.searchParams.get('sprintId')),
            rosterTicket: url.searchParams.get('ticket'), viewerAccountId: 'acc-viewer',
            complete: true, reasons: [], verifiedIssueKeys: issues.map(issue => issue.key), issues: [],
        } })),
        tasks: tasks || (() => ({ status: 200, body: tasksBody({ issues, ...(meta ? { meta } : {}) }) })),
        roster: roster || ((url) => ({ status: 200, body: rosterBody({ sprint: url.searchParams.get('sprint'), capacity: 60, watchers: [C, D] }) })),
        ...(teams ? { teams } : {}), ...(planned ? { planned } : {}), ...(savePlanned ? { savePlanned } : {}), analytics,
    });
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'domcontentloaded' });
    return calls;
}

// A Team with no capacity ticket (confirmed missing) is the only state that edits the stored number; a ticket, whatever blocks its
// Jira write, never does (the stored editor is the database fallback of "no ticket", exactly as in Planning).
const missingTeams = () => ({ status: 200, body: { ...teamsBody({ teamIds: ['team-a1', 'team-a2', 'team-a3'] }), teams: ['team-a1', 'team-a2', 'team-a3'].map((id) => ({ catalogTeamId: id, teamName: { 'team-a1': 'Team Beta', 'team-a2': 'Team Alpha' }[id] || 'Team Omega', nameResolved: true, role: null, state: id === 'team-a2' ? 'missing_ticket' : 'ok', joinEligible: false, joinRefusal: null, scenarioSizeCounted: true, candidates: [] })) } });
const openStored = (page, options = {}) => open(page, {
    teams: missingTeams,
    roster: (url) => ({ status: 200, body: rosterBody({ sprint: url.searchParams.get('sprint'), rosterStatus: 'missing_ticket' }) }),
    ...options,
});

test('current Sprint: label-free bars, fixed columns, delta and Unassigned scale', async ({ page }) => {
    const calls = await open(page);
    await expect(panel(page)).toContainText('Capacity · 2026Q4');
    const team = panel(page).locator('.my-team-people-row--team');
    await expect(team.locator('.story-subtasks-progress-segment')).toHaveText(['', '', '']);
    await expect(team.locator('.my-team-capacity-total')).toHaveText(/^56 \/ 60\s*4 SP free$/);
    await expect(team.locator('.microbar-marker')).toHaveCount(0);
    const geometry = await team.evaluate((row) => {
        const bar = row.querySelector('.my-team-capacity-bar').getBoundingClientRect();
        const total = row.querySelector('.my-team-capacity-total').getBoundingClientRect();
        const delta = row.querySelector('.my-team-capacity-total small').getBoundingClientRect();
        return { barRight: bar.right, totalLeft: total.left, deltaLeft: delta.left, deltaTop: delta.top, totalTop: total.top };
    });
    expect(geometry.totalLeft, 'the total sits right of the bar').toBeGreaterThan(geometry.barRight);
    expect(geometry.deltaLeft).toBeGreaterThanOrEqual(geometry.totalLeft - 1);
    await expect(panel(page).locator('.my-team-people-header > span')).toHaveText(['Assigned SP', 'Logged SP']);
    // The header shares the row grid: its text ends where the row numbers end (no reserved magic width).
    const edges = await panel(page).evaluate((root) => ({
        header: root.querySelector('.my-team-people-header > span').getBoundingClientRect().right,
        values: [...root.querySelectorAll('.my-team-people-row:not(.my-team-people-row--team) .team-stat-value:not(.my-team-logged-value)')].map((node) => node.getBoundingClientRect().right),
    }));
    for (const right of edges.values) expect(Math.abs(right - edges.header)).toBeLessThan(1.5);
    const rows = panel(page).locator('.my-team-people-row:not(.my-team-people-row--team)');
    await expect(rows.locator('.my-team-people-name')).toHaveText([/^Person A\s*Lead/, /^Person C\s*Member/, /^Person D\s*Member/, /^Person X\s*Not in current roster/, /^Unassigned/]);
    await expect(rows.locator('.team-stat-value:not(.my-team-logged-value)')).toHaveText(['8', '4', '0', '5', '32']);
    // The 32 Unassigned SP set the common scale.
    const widths = await rows.evaluateAll((nodes) => nodes.map((row) => {
        const track = row.querySelector('.story-subtasks-progress-track');
        if (!track) return null;
        const filled = [...track.children].reduce((sum, node) => sum + node.getBoundingClientRect().width, 0);
        return Math.round((filled / track.getBoundingClientRect().width) * 100);
    }));
    expect(Math.abs(widths[0] - 25)).toBeLessThanOrEqual(1);
    expect(Math.abs(widths[1] - 12.5)).toBeLessThanOrEqual(2);
    expect(widths[2]).toBeNull();
    expect(widths[4]).toBeGreaterThanOrEqual(99);
    await expect(rows.nth(2).locator('.team-stat-value:not(.my-team-logged-value)')).toHaveClass(/is-zero/);
    const sum = await rows.evaluateAll((nodes) => nodes.reduce((total, row) => total + Number(row.dataset.total), 0));
    expect(sum, 'rows plus the delivery owner\'s 7 SP (no row, still in the Team total) equal the Team total').toBe(56 - 7);
    expect(nonReads(calls), 'no write').toEqual([]);
    await settle(page);
    await shot(page, 'current');
});

test('an over-capacity team bar ends in the track\'s rounded cap: segments are separated on their left edge, never a white right border', async ({ page }) => {
    await open(page, { roster: (url) => ({ status: 200, body: rosterBody({ sprint: url.searchParams.get('sprint'), capacity: 40, watchers: [C, D] }) }) });
    const team = panel(page).locator('.my-team-people-row--team');
    await expect(team.locator('.my-team-capacity-total')).toContainText('over');
    const result = await team.evaluate((row) => {
        const track = row.querySelector('.story-subtasks-progress-track');
        const segments = [...track.querySelectorAll('.story-subtasks-progress-segment')];
        const last = segments[segments.length - 1].getBoundingClientRect();
        return {
            rights: segments.map((node) => getComputedStyle(node).borderRightWidth),
            lefts: segments.map((node) => getComputedStyle(node).borderLeftWidth),
            radius: getComputedStyle(track).borderTopRightRadius,
            lastRight: last.right, trackRight: track.getBoundingClientRect().right,
        };
    });
    expect(result.rights.every((width) => width === '0px'), 'no segment paints a right border over the rounded cap').toBe(true);
    expect(result.lefts[0], 'the first segment has no separator').toBe('0px');
    expect(result.lefts.slice(1).every((width) => width === '1px'), 'later segments carry the separator on their left edge').toBe(true);
    expect(parseFloat(result.radius)).toBeGreaterThan(0);
    expect(Math.abs(result.lastRight - result.trackRight)).toBeLessThanOrEqual(1);
    await shot(page, 'over');
});

// The painted right cap of every bar's last visible segment is round (computed radii and a corner pixel that differs from the
// segment's own colour), the left cap stays the track's pill, and the 1px white separator sits on the left of later segments.
async function expectRoundedCaps(page, scope, label) {
    const bars = scope.locator('.my-team-capacity-bar');
    const count = await bars.count();
    expect(count, `${label}: at least one bar`).toBeGreaterThan(0);
    for (let index = 0; index < count; index += 1) {
        const bar = bars.nth(index);
        await bar.evaluate((node) => node.scrollIntoView({ block: 'center' }));
        await settle(page);
        const info = await bar.evaluate((node) => {
            const track = node.querySelector('.story-subtasks-progress-track');
            const segments = [...track.querySelectorAll('.story-subtasks-progress-segment')].filter((segment) => segment.getBoundingClientRect().width > 0);
            const last = segments[segments.length - 1];
            const box = last.getBoundingClientRect();
            const lastStyle = getComputedStyle(last);
            return {
                count: segments.length,
                topRight: parseFloat(lastStyle.borderTopRightRadius), bottomRight: parseFloat(lastStyle.borderBottomRightRadius),
                topLeft: parseFloat(lastStyle.borderTopLeftRadius), height: box.height, width: box.width,
                trackLeft: parseFloat(getComputedStyle(track).borderTopLeftRadius),
                lefts: segments.map((segment) => getComputedStyle(segment).borderLeftWidth),
            };
        });
        const where = `${label} bar ${index}`;
        expect(info.topRight, `${where}: top-right cap rounded`).toBeGreaterThanOrEqual(info.height / 2 - 0.6);
        expect(info.bottomRight, `${where}: bottom-right cap rounded`).toBeGreaterThanOrEqual(info.height / 2 - 0.6);
        expect(info.topLeft, `${where}: the segment keeps no left rounding of its own`).toBe(0);
        expect(info.trackLeft, `${where}: the track keeps the left pill cap`).toBeGreaterThan(0);
        expect(info.lefts[0], `${where}: first segment has no separator`).toBe('0px');
        expect(info.lefts.slice(1).every((width) => width === '1px'), `${where}: separators unchanged`).toBe(true);
        if (info.width < info.height) continue;
        const png = await bar.locator('.story-subtasks-progress-segment').filter({ visible: true }).last().screenshot({ animations: 'disabled' });
        const pixels = await page.evaluate(async (base64) => {
            const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${base64}`)).blob());
            const canvas = document.createElement('canvas');
            canvas.width = image.width; canvas.height = image.height;
            const context = canvas.getContext('2d');
            context.drawImage(image, 0, 0);
            const at = (x, y) => [...context.getImageData(x, y, 1, 1).data];
            return { corner: at(image.width - 1, 0), edge: at(image.width - 1, Math.floor(image.height / 2)), inner: at(image.width - 3, Math.floor(image.height / 2)), bottom: at(image.width - 1, image.height - 1) };
        }, png.toString('base64'));
        const differs = (a, b) => a.some((value, i) => Math.abs(value - b[i]) > 12);
        expect(differs(pixels.corner, pixels.inner), `${where}: top-right corner pixel is not the segment colour (round cap)`).toBe(true);
        expect(differs(pixels.bottom, pixels.inner), `${where}: bottom-right corner pixel is not the segment colour (round cap)`).toBe(true);
    }
}

test('every person bar and the team bar end in a rounded right cap in the current Sprint (partial fills, one segment, full width)', async ({ page }) => {
    await open(page);
    await expect(panel(page).locator('.my-team-people-row--team')).toBeVisible();
    await expectRoundedCaps(page, panel(page), 'current');
    await shot(page, 'caps-current');
});

test('person and team bars end in a rounded right cap when over capacity', async ({ page }) => {
    await open(page, { roster: (url) => ({ status: 200, body: rosterBody({ sprint: url.searchParams.get('sprint'), capacity: 40, watchers: [C, D] }) }) });
    await expect(panel(page).locator('.my-team-capacity-total').first()).toContainText('over');
    await expectRoundedCaps(page, panel(page), 'over');
});

test('person and team bars end in a rounded right cap in a future Sprint (taken, then left)', async ({ page }) => {
    await open(page, { teams: (url) => ({ status: 200, body: teamsBody({ teamIds: ['team-a1', 'team-a2', 'team-a3'], activeSprint: '2026Q3' }) }) });
    await expect(panel(page).locator('.my-team-people-row--team .story-subtasks-progress-segment')).toHaveText(['', '']);
    await expectRoundedCaps(page, panel(page), 'future');
});

test('team capacity and column headings stay below compact controls while tickets scroll', async ({ page }) => {
    await page.setViewportSize({ width: 1120, height: 600 });
    await open(page, { issues: Array.from({ length: 35 }, (_, i) => issue(`TA-${i + 1}`, 'Done', 1, A)) });
    const root = panel(page);
    await root.locator('.my-team-people-row[data-account-id="acc-a"]').click();
    const ticket = root.locator('.my-team-person-issue').nth(12);
    await expect(ticket).toBeVisible();
    for (const width of [1120, 820]) {
        await page.setViewportSize({ width, height: 600 });
        await ticket.evaluate(node => node.scrollIntoView({ block: 'center' }));
        await expect(page.locator('.compact-sticky-header.is-visible')).toBeVisible();
        await settle(page);
        await page.screenshot({ path: path.join(SHOTS, `sticky-${width}.png`) });
        const compact = await page.locator('.compact-sticky-header').boundingBox();
        const head = await root.locator('.my-team-capacity-head').boundingBox();
        const team = await root.locator('.my-team-people-row--team').boundingBox();
        const labels = await root.locator('.my-team-people-header').boundingBox();
        expect(Math.abs(head.y - compact.y - compact.height)).toBeLessThan(2);
        expect(team.y).toBeGreaterThanOrEqual(head.y + head.height - 1);
        expect(labels.y).toBeGreaterThanOrEqual(team.y + team.height - 1);
        expect((await ticket.boundingBox()).y).toBeGreaterThan(labels.y + labels.height);
        await page.evaluate(() => window.scrollBy(0, 90));
        await settle(page);
        expect((await root.locator('.my-team-people-header').boundingBox()).y).toBeCloseTo(labels.y, 0);
    }
});

test('a member avatar in the strip scrolls to the person row in People below the sticky stack and highlights it', async ({ page }) => {
    await open(page, { roster: (url) => ({ status: 200, body: rosterBody({ sprint: url.searchParams.get('sprint'), capacity: 60, watchers: [C, D] }) }) });
    await expect(panel(page)).toContainText('Capacity · 2026Q4');
    await settle(page);
    const jump = page.locator('.my-team-strip .my-team-avatar-jump').filter({ has: page.locator(`[aria-label="${C.displayName}"]`) });
    await expect(jump).toHaveCount(1);
    await page.evaluate(() => { const style = document.createElement('style'); style.textContent = '.my-team-capacity { margin-top: 1200px !important; } body { padding-bottom: 1500px; }'; document.head.appendChild(style); window.__scrollSeen = []; window.addEventListener('scroll', () => {
        window.__scrollSeen.push(window.scrollY);
        // Simulate rows moving above the target during a deferred Logged SP sort.
        if (window.__scrollSeen.length === 2) document.querySelector('.my-team-people').style.paddingTop = '160px';
    }); });
    await jump.click();
    const row = page.locator(`.my-team-people-row[data-account-id="${C.accountId}"]`);
    await expect(row).toHaveClass(/is-highlighted/);
    // The eased move runs for a few hundred ms: wait for it to land before measuring.
    await expect.poll(() => row.evaluate((node) => node.getBoundingClientRect().top), { timeout: 5000 }).toBeLessThan(400);
    await settle(page);
    const top = await row.evaluate((node) => node.getBoundingClientRect().top);
    const seen = await page.evaluate(() => window.__scrollSeen);
    expect(new Set(seen).size, 'an eased move through several offsets, not one instant jump').toBeGreaterThan(3);
    expect(seen.at(-1)).toBeGreaterThan(0);
    const labels = await panel(page).locator('.my-team-people-header').boundingBox();
    expect(top - labels.y - labels.height).toBeLessThan(16);
    expect(top, 'the row clears the sticky capacity block').toBeGreaterThanOrEqual(labels.y + labels.height);
    expect(await row.evaluate((node) => node.getBoundingClientRect().bottom)).toBeLessThanOrEqual(await page.evaluate(() => window.innerHeight));
    expect(await row.evaluate((node) => getComputedStyle(node).boxShadow)).not.toBe('none');
    await expect(row).not.toHaveClass(/is-highlighted/, { timeout: 4000 });
});

test('the sort dropdown reuses sprint-dropdown and orders by the key with both columns fixed; viewer first, Unassigned last', async ({ page }) => {
    await open(page, { roster: (url) => ({ status: 200, body: rosterBody({ sprint: url.searchParams.get('sprint'), capacity: 60, watchers: [C, D], viewerAccountId: C.accountId }) }) });
    const rows = panel(page).locator('.my-team-people-row:not(.my-team-people-row--team) .my-team-people-name');
    await expect(rows.first()).toContainText('Person C');
    const toggle = panel(page).getByRole('button', { name: 'Sort People' });
    await expect(toggle).toHaveClass(/sprint-dropdown-toggle/);
    await toggle.click();
    await expect(panel(page).locator('.sprint-dropdown-option')).toHaveText(['Name', 'Assigned SP', 'Done', 'In progress', 'Left', 'Logged SP']);
    await panel(page).locator('.sprint-dropdown-option', { hasText: 'Done' }).click();
    await expect(toggle).toContainText('Sort: Done');
    await expect(panel(page).locator('.my-team-people-header > span')).toHaveText(['Assigned SP', 'Logged SP']);
    await expect(rows).toHaveText([/^Person C/, /^Person A/, /^Person X/, /^Person D/, /^Unassigned/]);
    await expect(panel(page).locator('.my-team-people-row:not(.my-team-people-row--team) .team-stat-value:not(.my-team-logged-value)')).toHaveText(['4', '8', '5', '0', '32']);
});

test('bar hover readouts are pointer-positioned in-app readouts inside every viewport edge', async ({ page }) => {
    await open(page);
    const team = panel(page).locator('.my-team-people-row--team .my-team-capacity-bar');
    const box = await team.boundingBox();
    const viewport = page.viewportSize();
    for (const x of [box.x + 2, box.x + box.width - 2]) {
        await page.mouse.move(x, box.y + box.height / 2);
        const readout = page.locator('.my-team-readout');
        await expect(readout).toBeVisible();
        await expect(readout.locator('div')).toHaveText(['Done 22 SP', 'In progress 12 SP', 'To do 22 SP']);
        await expect(readout.locator('i')).toHaveCount(3);
        const rect = await readout.boundingBox();
        expect(rect.x).toBeGreaterThanOrEqual(0);
        expect(rect.y).toBeGreaterThanOrEqual(0);
        expect(rect.x + rect.width).toBeLessThanOrEqual(viewport.width);
        expect(rect.y + rect.height).toBeLessThanOrEqual(viewport.height);
    }
    await expect(team).not.toHaveAttribute('title', /.+/);
    const person = panel(page).locator('.my-team-people-row').nth(1).locator('.my-team-capacity-bar');
    const personBox = await person.boundingBox();
    await page.mouse.move(personBox.x + 3, personBox.y + 2);
    await expect(page.locator('.my-team-readout')).toContainText('Done 5 SP');
    await page.mouse.move(0, 0);
    await expect(page.locator('.my-team-readout')).toHaveCount(0);
});

test('a row click expands read-only issues; expansion, focus and scroll hold through a same-scope Refresh; zero writes', async ({ page }) => {
    const calls = await open(page);
    const row = panel(page).locator('.my-team-people-row', { hasText: 'Person A' });
    await row.click();
    await expect(row).toHaveAttribute('aria-expanded', 'true');
    const issues = panel(page).locator('.my-team-person-issues .my-team-person-issue');
    await expect(issues.locator('.epic-key')).toHaveText(['TA-1', 'TA-2', 'TA-3']);
    await expect(issues.locator('.status-pill')).toHaveText(['Done', 'In Progress', 'To Do']);
    for (const [index, points] of ['5', '2', '1'].entries()) await expect(issues.nth(index).getByLabel('Story Points')).toHaveValue(points);
    await expect(issues.locator('button.status-pill')).toHaveCount(0);
    await settle(page);
    await shot(page, 'expanded');
    await row.focus();
    const scrollBefore = await page.evaluate(() => window.scrollY);
    await refresh(page).click();
    await expect.poll(() => calls.filter((call) => call.path === '/api/tasks-with-team-name' && call.params.refresh === 'true').length).toBe(1);
    await page.waitForTimeout(300);
    await expect(row).toHaveAttribute('aria-expanded', 'true');
    await expect(issues).toHaveCount(3);
    expect(await page.evaluate(() => window.scrollY)).toBe(scrollBefore);
    expect(nonReads(calls), 'expanding writes nothing').toEqual([]);
});

test('a restricted roster falls back to the work assignees labelled "from work"', async ({ page }) => {
    await open(page, { roster: (url) => ({ status: 200, body: { ...rosterBody({ sprint: url.searchParams.get('sprint'), capacity: 60, watchers: [] }), rosterStatus: 'restricted', people: [] } }) });
    const names = panel(page).locator('.my-team-people-row:not(.my-team-people-row--team) .my-team-people-name');
    // The readable lead and delivery owner keep their rows; the other assignees come from the work.
    await expect(names.filter({ hasText: 'from work' })).toHaveText([/^Person C/, /^Person X/]);
    await expect(names.filter({ hasText: 'Lead' })).toHaveText([/^Person A/]);
    await expect(names.filter({ hasText: 'Not in current roster' })).toHaveCount(0);
    await settle(page);
    await shot(page, 'restricted');
});

test('a failed cohort shows Retry inside the block beside a healthy strip, and Retry recovers', async ({ page }) => {
    let fail = true;
    await open(page, { tasks: () => (fail ? { status: 502, body: { error: 'upstream' } } : { status: 200, body: tasksBody({ issues: ISSUES }) }) });
    await expect(panel(page)).toContainText('Capacity and People could not be loaded');
    await expect(view(page).locator('.my-team-strip')).toContainText('Person A');
    await settle(page);
    await shot(page, 'error');
    fail = false;
    await panel(page).getByRole('button', { name: 'Retry', exact: true }).click();
    await expect(panel(page).locator('.my-team-capacity-total')).toContainText('56 / 60');
});

test('partial cohorts: a capped result says the first 250, an early incomplete one says what rendered and never 250', async ({ page }) => {
    await open(page, { meta: { capped: true, complete: false, epicsInScopeComplete: true } });
    await expect(panel(page).locator('.my-team-capacity-notice:not([data-worklog-notice])')).toContainText('Showing the first 250 items. Totals are “at least”.');
    // The note below the Team row carries "at least"; the total keeps the plain number and fits its column (mock cap-partial-capped).
    await expect(panel(page).locator('.my-team-capacity-total')).toContainText('56 / 60');
    const fit = await panel(page).locator('.my-team-capacity-total').evaluate((node) => node.scrollWidth <= node.clientWidth);
    expect(fit).toBe(true);
    const order = await panel(page).evaluate((root) => {
        const team = root.querySelector('.my-team-people-row--team').getBoundingClientRect();
        const notice = root.querySelector('.my-team-capacity-notice:not([data-worklog-notice])').getBoundingClientRect();
        return notice.top >= team.bottom;
    });
    expect(order).toBe(true);
    await settle(page);
    await shot(page, 'partial');
});

test('an early incomplete cohort names the rendered count with Retry', async ({ page }) => {
    await open(page, { meta: { capped: false, complete: false, epicsInScopeComplete: false } });
    const notice = panel(page).locator('.my-team-capacity-notice:not([data-worklog-notice])');
    await expect(notice).toContainText(`Some items could not be loaded. Totals are “at least” (rendered: ${ISSUES.length} items).`);
    await expect(notice).not.toContainText('250');
    await expect(notice.getByRole('button', { name: 'Retry' })).toBeVisible();
});

test('no work and no capacity: the empty states keep the pencil', async ({ page }) => {
    await openStored(page, { issues: [] });
    await expect(panel(page)).toContainText('No capacity set for 2026Q4');
    await expect(panel(page)).toContainText('No work assigned in 2026Q4');
    await expect(panel(page).getByRole('button', { name: 'Edit team capacity' })).toBeEnabled();
    await settle(page);
    await shot(page, 'empty');
});

test('previous and future Sprints use the same form; the future bar shows taken and the rest', async ({ page }) => {
    await open(page, { teams: (url) => ({ status: 200, body: teamsBody({ teamIds: ['team-a1', 'team-a2', 'team-a3'], activeSprint: '2027Q1' }) }) });
    await expect(panel(page).locator('.my-team-people-row--team .story-subtasks-progress-segment')).toHaveText(['', '', '']);
    await settle(page);
    await shot(page, 'previous');
});

test('a future Sprint draws taken work in blue and the rest in grey', async ({ page }) => {
    await open(page, { teams: (url) => ({ status: 200, body: teamsBody({ teamIds: ['team-a1', 'team-a2', 'team-a3'], activeSprint: '2026Q3' }) }) });
    const segments = panel(page).locator('.my-team-people-row--team .story-subtasks-progress-segment');
    await expect(segments).toHaveText(['', '']);
    await expect(segments.nth(0)).toHaveClass(/story-subtasks-progress-in-progress/);
    await expect(segments.nth(1)).toHaveClass(/story-subtasks-progress-left/);
    await settle(page);
    await shot(page, 'future');
});

test('the number-only editor: Enter saves the exact set body, Escape cancels, an empty value clears; never a Jira capacity call', async ({ page }) => {
    const calls = await openStored(page);
    const pencil = panel(page).getByRole('button', { name: 'Edit team capacity' });
    await pencil.click();
    const input = panel(page).getByRole('spinbutton', { name: /team capacity \(not in Jira\)/ });
    await input.fill('7');
    await input.press('Escape');
    await expect(input).toHaveCount(0);
    expect(calls.filter((call) => call.method === 'PATCH')).toEqual([]);
    await pencil.click();
    await input.fill('5');
    await input.press('Enter');
    await expect(panel(page).locator('.my-team-capacity-total')).toContainText('56 / 5');
    const patches = calls.filter((call) => call.method === 'PATCH');
    expect(patches.map((call) => [call.path, call.body])).toEqual([['/api/eng/sprints/41/assignee-capacity', { teamId: 'team-a2', changes: [], planned: { value: '5', source: 'user' } }]]);
    await pencil.click();
    await input.fill('');
    await input.press('Enter');
    await expect(panel(page)).toContainText('No capacity set for 2026Q4');
    expect(calls.filter((call) => call.method === 'PATCH').map((call) => call.body)[1]).toEqual({ teamId: 'team-a2', changes: [], planned: { value: null } });
    // Negative calls: no Jira capacity PATCH, no mirror or reconcile, no previous-Sprint prefill and no per-person document read.
    expect(calls.filter((call) => /^\/api\/capacity\/[^/]+$/.test(call.path) && call.path !== '/api/capacity/config'), 'no Jira capacity PATCH, mirror or reconcile').toEqual([]);
    expect(calls.filter((call) => call.path === '/api/capacity' && call.params.sprint), 'no previous-Sprint prefill read').toEqual([]);
    expect(calls.filter((call) => call.path === '/api/eng/sprints/41/assignee-capacity' && call.method === 'GET')).toEqual([]);
    expect(calls.filter((call) => /\/api\/issues\//.test(call.path))).toEqual([]);
});

test('a failed save keeps the draft with Retry and Discard; a Team switch keeps each draft per scope and never saves it', async ({ page }) => {
    let refuse = true;
    const calls = await openStored(page, {
        savePlanned: (sprintId, body) => (refuse ? { status: 503, body: { error: 'review_storage_unavailable' } }
            : { status: 200, body: { teamId: body.teamId, sprintId, revision: 1, rows: [], planned: body.planned, inherited: null, capabilities: { canRead: true, canSave: true, reason: null } } }),
    });
    await panel(page).getByRole('button', { name: 'Edit team capacity' }).click();
    const input = panel(page).getByRole('spinbutton');
    await input.fill('64');
    await input.press('Enter');
    const error = panel(page).locator('.my-team-capacity-error[role="alert"]');
    await expect(error).toContainText('Could not save: the database refused the change. Your number 64 is kept.');
    await expect(input).toHaveValue('64');
    await expect(panel(page)).toContainText('No capacity set for 2026Q4');
    await settle(page);
    await shot(page, 'editor-failed');
    // Switch Team: the draft stays with Team Alpha and nothing is sent.
    const patchesBefore = calls.filter((call) => call.method === 'PATCH').length;
    await page.locator('.view-selector .team-dropdown-toggle').click();
    await page.locator('.view-selector .team-dropdown-panel label.team-dropdown-option', { hasText: 'Team Beta' }).click();
    await expect(page.locator('.view-selector .team-dropdown-selection-label')).toHaveText('Team Beta');
    await expect(panel(page).getByRole('spinbutton')).toHaveCount(0);
    await page.locator('.view-selector .team-dropdown-toggle').click();
    await page.locator('.view-selector .team-dropdown-panel label.team-dropdown-option', { hasText: 'Team Alpha' }).click();
    await expect(panel(page).getByRole('spinbutton')).toHaveValue('64');
    expect(calls.filter((call) => call.method === 'PATCH').length, 'a switch never saves').toBe(patchesBefore);
    refuse = false;
    await error.getByRole('button', { name: 'Retry' }).click();
    await expect(panel(page).locator('.my-team-capacity-total')).toContainText('/ 64');
    await expect(panel(page).getByRole('spinbutton')).toHaveCount(0);
});

test('an unconfirmed save re-reads and compares the own number: an equal inherited value is no acknowledgement', async ({ page }) => {
    let reads = 0;
    const calls = await openStored(page, {
        planned: (sprintId, body) => {
            reads += 1;
            // The first read shows an inherited 5; the re-read an inherited 6: equal to the saved 6, but not the Team's own number.
            // (Saving the shown 5 unchanged is a no-op close, so the test types a different number.)
            const value = reads === 1 ? '5' : '6';
            return { status: 200, body: plannedReadBody(sprintId, body.teamIds, { 'team-a2': { inherited: { fromSprintId: '40', planned: { value, source: 'inherited' } } } }) };
        },
        savePlanned: () => ({ abort: true }),
    });
    await expect(panel(page).locator('.my-team-capacity-note')).toHaveText('Inherited from 2026Q3');
    await panel(page).getByRole('button', { name: 'Edit team capacity' }).click();
    await panel(page).getByRole('spinbutton').fill('6');
    await panel(page).getByRole('spinbutton').press('Enter');
    await expect(panel(page).locator('.my-team-capacity-error[role="alert"]')).toContainText('The save may not have reached the database.');
    await expect(panel(page).getByRole('button', { name: 'Check again' })).toBeVisible();
    expect(reads, 'the number was read back once after the unconfirmed save').toBe(2);
    expect(calls.filter((call) => call.method === 'PATCH'), 'no automatic resend').toHaveLength(1);
});

test('the pencil is disabled with the server reason when saving is not allowed', async ({ page }) => {
    await openStored(page, { planned: (sprintId, body) => ({ status: 200, body: plannedReadBody(sprintId, body.teamIds, {}, { canRead: true, canSave: false, reason: 'Saving needs database-backed sign-in' }) }) });
    const pencil = panel(page).getByRole('button', { name: 'Edit team capacity' });
    await expect(pencil).toBeDisabled();
    await expect(pencil).toHaveAttribute('title', 'Saving needs database-backed sign-in');
});

test('a stored number that differs from the ticket shows beside the pencil; the ticket value wins', async ({ page }) => {
    await open(page, { planned: (sprintId, body) => ({ status: 200, body: plannedReadBody(sprintId, body.teamIds, { 'team-a2': { revision: 2, planned: { value: '48', source: 'user' } } }) }) });
    await expect(panel(page).locator('.my-team-capacity-note')).toHaveText('Stored number 48');
    await expect(panel(page).locator('.my-team-capacity-total')).toContainText('56 / 60');
});

test('a terminal 401 on the stored-number read locks the app', async ({ page }) => {
    await open(page, { planned: () => ({ status: 401, body: { error: 'auth_required' } }) });
    await expect.poll(() => page.evaluate(() => window.__JEP_AUTH_REQUIRED__?.locked)).toBe(true);
});

test('a terminal 401 on the save locks the app', async ({ page }) => {
    await openStored(page, { savePlanned: () => ({ status: 401, body: { error: 'auth_required' } }) });
    await panel(page).getByRole('button', { name: 'Edit team capacity' }).click();
    await panel(page).getByRole('spinbutton').fill('5');
    await panel(page).getByRole('spinbutton').press('Enter');
    await expect.poll(() => page.evaluate(() => window.__JEP_AUTH_REQUIRED__?.locked)).toBe(true);
});

test('the People sort and a row expand send their pinned user events and nothing else from the block', async ({ page }) => {
    await open(page, { analytics: true });
    const events = () => page.evaluate(() => (window.dataLayer || [])
        .filter((entry) => entry?.source_surface === 'my_team' && entry?.event === 'userevent')
        .map(({ event_name, sort_scope, sort_key, content_type, content_id, feature_name }) => ({ event_name, sort_scope, sort_key, content_type, content_id, feature_name })));
    await panel(page).getByRole('button', { name: 'Sort People' }).click();
    await panel(page).getByRole('option', { name: 'Done' }).click();
    await panel(page).locator('.my-team-people-row:not(.my-team-people-row--team)').first().click();
    await expect.poll(events).toEqual([
        { event_name: 'sort_changed', sort_scope: 'my_team_people', sort_key: 'done', content_type: undefined, content_id: undefined, feature_name: 'my_team' },
        { event_name: 'select_content', sort_scope: undefined, sort_key: undefined, content_type: 'my_team_person_issues', content_id: 'expand', feature_name: 'my_team' },
    ]);
    // Collapsing the row is not an expand and sends nothing.
    await panel(page).locator('.my-team-people-row:not(.my-team-people-row--team)').first().click();
    await page.waitForTimeout(100);
    expect(await events()).toHaveLength(2);
});

// ---- fix round 1 (task-4-review.md) -------------------------------------------------------------------------------------

test('Retry on an incomplete cohort bypasses the cache (refresh=true) and renders the complete result', async ({ page }) => {
    let replies = 0;
    const calls = await open(page, {
        tasks: () => {
            replies += 1;
            return { status: 200, body: tasksBody({ issues: ISSUES, meta: replies === 1 ? { capped: false, complete: false, epicsInScopeComplete: false } : undefined }) };
        },
    });
    const notice = panel(page).locator('.my-team-capacity-notice:not([data-worklog-notice])');
    await expect(notice).toContainText('Some items could not be loaded');
    await notice.getByRole('button', { name: 'Retry' }).click();
    await expect(notice).toHaveCount(0);
    const cohort = calls.filter((call) => call.path === '/api/tasks-with-team-name');
    expect(cohort).toHaveLength(2);
    expect(cohort[0].params.refresh).toBeUndefined();
    expect(cohort[1].params.refresh).toBe('true');
});

test('a candidates_unavailable roster makes capacity unavailable, never the stored number or "No capacity set"', async ({ page }) => {
    await open(page, {
        roster: (url) => ({ status: 200, body: rosterBody({ sprint: url.searchParams.get('sprint'), rosterStatus: 'candidates_unavailable', candidatesReason: 'search_failed' }) }),
        planned: (sprintId, body) => ({ status: 200, body: plannedReadBody(sprintId, body.teamIds, { 'team-a2': { revision: 2, planned: { value: '48', source: 'user' } } }) }),
    });
    const total = panel(page).locator('.my-team-capacity-total');
    await expect(total).toContainText('56 / —');
    await expect(total).toContainText('Capacity ticket could not be checked');
    await expect(panel(page)).not.toContainText('No capacity set');
    await expect(total).not.toContainText('48');
});

test('the editor opens pre-filled with the inherited number; Enter unchanged sends nothing and keeps the inheritance', async ({ page }) => {
    const calls = await openStored(page, {
        planned: (sprintId, body) => ({ status: 200, body: plannedReadBody(sprintId, body.teamIds, { 'team-a2': { revision: 0, planned: null, inherited: { fromSprintId: '40', planned: { value: '60', source: 'inherited' } } } }) }),
    });
    await expect(panel(page).locator('.my-team-capacity-total')).toContainText('56 / 60');
    await panel(page).getByRole('button', { name: 'Edit team capacity' }).click();
    const input = panel(page).getByRole('spinbutton', { name: /team capacity \(not in Jira\)/ });
    await expect(input).toHaveValue('60');
    await input.press('Enter');
    await expect(input).toHaveCount(0);
    await expect(panel(page).locator('.my-team-capacity-total')).toContainText('56 / 60');
    expect(calls.filter((call) => call.method === 'PATCH')).toEqual([]);
});

test('a Team with a capacity ticket never edits the stored number: with Jira writes off the pencil is disabled with its reason', async ({ page }) => {
    const calls = await open(page);
    const pencil = panel(page).getByRole('button', { name: 'Edit team capacity' });
    await expect(pencil).toBeDisabled();
    await expect(pencil).toHaveAttribute('title', /not enabled/);
    expect(calls.filter((call) => call.method === 'PATCH')).toEqual([]);
});

test('over capacity: the marker sits at the capacity on the team scale and the total reads over', async ({ page }) => {
    await open(page, { roster: (url) => ({ status: 200, body: rosterBody({ sprint: url.searchParams.get('sprint'), capacity: 40, watchers: [C, D] }) }) });
    const team = panel(page).locator('.my-team-people-row--team');
    const total = team.locator('.my-team-capacity-total');
    await expect(total).toHaveClass(/is-over/);
    await expect(total).toHaveText(/^56 \/ 40\s*16 SP over$/);
    const geometry = await team.evaluate((row) => {
        const track = row.querySelector('.story-subtasks-progress-track').getBoundingClientRect();
        const marker = row.querySelector('.microbar-marker').getBoundingClientRect();
        return { at: (marker.left + marker.width / 2 - track.left) / track.width };
    });
    expect(Math.abs(geometry.at - 40 / 56)).toBeLessThan(0.02);
});

test('a terminal 401 on the cohort read locks the app', async ({ page }) => {
    await open(page, { tasks: () => ({ status: 401, body: { error: 'auth_required' } }) });
    await expect.poll(() => page.evaluate(() => window.__JEP_AUTH_REQUIRED__?.locked)).toBe(true);
});

for (const width of [520, 820, 1120]) {
    test(`paired bars and numeric columns stay aligned at ${width}px`, async ({ page }) => {
        await open(page);
        await page.setViewportSize({ width, height: 900 });
        const team = panel(page).locator('.my-team-people-row--team');
        const zero = panel(page).locator('[data-account-id="acc-d"]');
        await expect(team.locator('.my-team-logged-value')).toHaveText('0');
        await expect(zero.locator('.my-team-logged-value')).toHaveText('0');
        await expect(zero.locator('.my-team-people-name svg')).toHaveCount(0);
        await expect(zero).not.toHaveAttribute('aria-expanded', /.+/);
        await settle(page);
        const geometry = await panel(page).evaluate((root) => {
            const edges = (row, selector) => [...row.querySelectorAll(selector)].map((node) => node.getBoundingClientRect().right);
            return {
                width: root.getBoundingClientRect().width,
                headers: edges(root, '.my-team-people-header > span'),
                rows: [...root.querySelectorAll('.my-team-people-row')].map((row) => {
                    const bar = row.querySelector('.story-subtasks-progress-track')?.getBoundingClientRect();
                    const strip = row.querySelector('.my-team-logged-strip')?.getBoundingClientRect();
                    return {
                        values: edges(row, '.team-stat-value'),
                        size: strip && [bar.height, strip.top - bar.bottom, strip.height, strip.width - bar.width],
                        overflow: row.scrollWidth > row.clientWidth,
                    };
                }),
            };
        });
        expect(geometry.width).toBeLessThanOrEqual(width);
        expect(geometry.headers[1]).toBeLessThanOrEqual(width);
        expect(geometry.rows.filter((row) => row.size)).toHaveLength(4);
        for (const row of geometry.rows) {
            expect(row.values).toEqual(geometry.headers);
            if (row.size) expect(row.size).toEqual([16, 2, 4, 0]);
            expect(row.overflow).toBe(false);
        }
        await shot(page, 'paired-' + width);
    });
}

test('keyboard focus and hover expose the same live Team and person breakdown', async ({ page }) => {
    await open(page, { worklogs: (url) => ({ status: 200, body: {
        teamId: url.searchParams.get('team'), sprintId: Number(url.searchParams.get('sprintId')),
        rosterTicket: url.searchParams.get('ticket'), viewerAccountId: 'acc-viewer',
        complete: true, reasons: [], verifiedIssueKeys: ISSUES.map(issue => issue.key), writeContext: null, inRoster: false,
        issues: ['TA-1', 'TA-7'].map((key, index) => ({
            key, inSelectedTeam: true, authors: [{ accountId: A.accountId, seconds: (index + 1) * 288000 }],
        })),
    } }) });
    const tooltip = page.getByRole('tooltip');
    const team = panel(page).locator('.my-team-people-row--team .my-team-workload');
    const person = panel(page).locator('[data-account-id="acc-a"]');
    await expect(team).toHaveAccessibleDescription(/On assigned tickets 1 SP.*Contributed 2 SP/);
    await page.keyboard.press('Tab');
    for (const target of [team, person]) {
        await target.focus();
        await expect(target).toHaveAccessibleDescription(/On assigned tickets 1 SP.*Contributed 2 SP/);
        await expect(tooltip).toContainText('On assigned tickets 1');
        await expect(tooltip).toContainText('Contributed 2');
        await expect(tooltip).toContainText('Done');
        await page.keyboard.press('Escape');
        await expect(tooltip).toHaveCount(0);
        await expect(target).toBeFocused();
        await target.locator('.story-subtasks-progress').hover();
        await expect(tooltip).toContainText('Done');
        await expect(tooltip).not.toContainText('Contributed');
        await target.locator('.my-team-logged-strip').hover();
        await expect(tooltip.locator('div')).toHaveText(['On assigned tickets 1 SP', 'Contributed 2 SP']);
        await expect(tooltip.locator('div').first()).toHaveCSS('font-weight', '400');
        await page.screenshot({ path: 'tmp/worklogs/hover-logged.png' });
        await page.mouse.move(0, 0);
        await page.keyboard.press('Tab');
    }
    await person.focus();
    await expect(tooltip).toBeVisible();
    await panel(page).getByRole('button', { name: 'Sort People' }).focus();
    await expect(tooltip).toHaveCount(0);
});

test('logged strips show loading independently of assigned bars and settle into zero', async ({ page }) => {
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    await open(page, { worklogs: async url => {
        await pending;
        return { status: 200, body: {
            teamId: url.searchParams.get('team'), sprintId: Number(url.searchParams.get('sprintId')),
            rosterTicket: url.searchParams.get('ticket'), viewerAccountId: 'acc-viewer',
            complete: true, reasons: [], verifiedIssueKeys: ISSUES.map(issue => issue.key), issues: [],
        } };
    } });
    const team = panel(page).locator('.my-team-people-row--team');
    const strip = team.locator('.my-team-logged-strip');
    await expect(panel(page)).toHaveAttribute('data-worklogs', 'loading');
    await expect(strip).toHaveCSS('animation-name', 'board-loading-shimmer');
    await expect(team.locator('.my-team-logged-value')).toHaveText('—');
    await expect(team.locator('.story-subtasks-progress-done')).toBeVisible();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(strip).toHaveCSS('animation-name', 'none');
    await expect(strip).not.toHaveCSS('background-image', 'none');
    await panel(page).screenshot({ path: 'tmp/worklogs/loading.png' });
    release();
    await expect(team.locator('.my-team-logged-value')).toHaveText('0');
    await expect(strip).toHaveCSS('background-image', 'none');
});
