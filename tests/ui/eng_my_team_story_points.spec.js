// #311 Task 6: Story Points edited in place in the My Team attention row (spec sections 7 and 12). The DELIVERY fixture opens
// the attention gate; Jira is a stateful synthetic stub (no live Jira), every value is synthetic and screenshots go to the
// gitignored tmp/my-team-6/.
const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { appBaseUrl, SPRINTS, installMyTeamFixture, engMode, readinessBody, rosterBody, tasksBody, settle } = require('./my_team_fixture');

const MY_TEAM_PREFS = { showMyTeam: true, showPlanning: false, showStats: false, showBoard: false };
const SHOTS = path.join(__dirname, '..', '..', 'tmp', 'my-team-6');
fs.mkdirSync(SHOTS, { recursive: true });
const STAMP = { id: 'delivery', revision: 2, quarter: '2026Q4', digest: null };

const block = (page) => page.locator('.my-team-attention');
const rows = (page) => block(page).locator('.alert-story');
const row = (page, key) => rows(page).filter({ has: page.locator('.epic-key', { hasText: new RegExp(`^${key}$`) }) });
const input = (page, key) => row(page, key).getByRole('textbox', { name: 'Story Points' });
const lane = (page, key) => row(page, key).locator('.story-points-editor-feedback--lane');
const toggle = (page) => block(page).locator('.my-team-attention-more .sprint-dropdown-toggle');
const refresh = (page) => page.getByRole('button', { name: 'Refresh tasks and sprints from Jira' });
const shot = async (page, name) => { await settle(page); await block(page).screenshot({ path: path.join(SHOTS, `sp-${name}.png`), animations: 'disabled' }); };
const box = (locator) => locator.evaluate((node) => { const r = node.getBoundingClientRect(); return { left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) }; });
const pickTeam = async (page, name) => {
    await page.locator('.view-selector .team-dropdown-toggle').click();
    await page.locator('.view-selector .team-dropdown-panel label.team-dropdown-option', { hasText: name }).click();
    await expect(page.locator('.view-selector .team-dropdown-selection-label')).toHaveText(name);
};

// A leaf of `teamId` in the active Sprint (fields shaped like the task route's).
const leaf = (key, points, teamId = 'team-a2', status = 'To Do') => ({
    id: key, key,
    fields: {
        summary: `Summary ${key}`, status: { name: status }, priority: { name: 'Major' }, issuetype: { name: 'Story' },
        assignee: { accountId: 'acc-c', displayName: 'Person C' }, updated: '2026-11-01T00:00:00.000+0000', customfield_10004: points,
        epicKey: 'ALP-100', parentSummary: 'Synthetic epic', projectKey: 'ALP', teamId, teamName: teamId === 'team-a2' ? 'Team Alpha' : 'Team Beta',
        sprint: [{ id: 41, name: '2026Q4', state: 'active' }],
    },
});

// The stateful synthetic Jira: Story Points by issue key, an `updated` stamp per issue and a queue of POST answers (each
// `{ status, body }` or a Promise of one; an empty queue accepts the write). `teams` lists which Team holds which keys.
function createJira({ points = { 'ALP-13': null, 'ALP-14': null, 'ALP-15': 3 }, teams = { 'team-a2': ['ALP-13', 'ALP-14', 'ALP-15'], 'team-a1': ['ALP-13'] } } = {}) {
    const jira = { points: { ...points }, updated: {}, answers: [], posts: [], gets: [], teams };
    Object.keys(points).forEach((key) => { jira.updated[key] = '2026-11-01T00:00:00.000+0000'; });
    jira.status = {};
    jira.issuesOf = (teamId) => (teamId ? teams[teamId] || [] : [...new Set(Object.values(teams).flat())]).map((key) => leaf(key, jira.points[key], teamId || 'team-a2', jira.status[key] || 'To Do'));
    return jira;
}

async function open(page, { jira = createJira(), analytics = false, prefs = {}, rosterCapacity = 10 } = {}) {
    const calls = await installMyTeamFixture(page, {
        prefs: { ...MY_TEAM_PREFS, ...prefs }, delivery: true, sprints: SPRINTS, analytics,
        readiness: (url) => ({ status: 200, body: readinessBody(url, []) }),
        roster: (url) => ({ status: 200, body: rosterBody({ sprint: url.searchParams.get('sprint'), capacity: rosterCapacity }) }),
        tasks: (url) => {
            const teamIds = url.searchParams.get('teamIds') || '';
            if (teamIds && !teamIds.includes(',')) return { status: 200, body: tasksBody({ issues: jira.issuesOf(teamIds) }) };
            if (url.searchParams.get('project') === 'tech' || url.searchParams.get('purpose')) return { status: 200, body: tasksBody() };
            return { status: 200, body: { ...tasksBody({ issues: jira.issuesOf('') }), epics: { 'ALP-100': { key: 'ALP-100', summary: 'Synthetic epic', status: { name: 'In Progress' } } } } };
        },
    });
    // Catch Up's server missing-info feed: the Stories Jira still holds without Story Points (stale-reason source).
    await page.route('**/api/missing-info**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
        issues: jira.issuesOf('').filter((issue) => !(issue.fields.customfield_10004 > 0)).map((issue) => ({ ...issue, fields: { ...issue.fields, missingFields: ['Story Points'] } })),
        epics: [], count: 0, epicCount: 0,
    }) }));
    await page.route(/\/api\/issues\/[^/]+\/(editable-fields|field)(\?.*)?$/, async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        const key = decodeURIComponent(url.pathname.split('/')[3]);
        if (url.pathname.endsWith('/editable-fields')) {
            jira.gets.push({ key, params: Object.fromEntries(url.searchParams), headers: request.headers() });
            return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
                issueKey: key, field: 'storyPoints', editable: true, reason: null, currentValue: jira.points[key] ?? null,
                baseUpdated: jira.updated[key], mappingRevision: 'rev-1', me: null,
            }) });
        }
        const body = request.postDataJSON();
        jira.posts.push({ key, path: url.pathname, body, headers: request.headers() });
        const answer = await (jira.answers.shift() || { status: 200 });
        if (answer.accept || answer.status === 200) {
            jira.points[key] = body.value;
            jira.updated[key] = `2026-11-02T00:00:0${jira.posts.length}.000+0000`;
        }
        if (answer.abort) return route.abort('failed');
        return route.fulfill({ status: answer.status, contentType: 'application/json', body: JSON.stringify(answer.status === 200
            ? { issueKey: key, field: 'storyPoints', result: 'success', value: body.value, updated: jira.updated[key] } : answer.body) });
    });
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'domcontentloaded' });
    await expect(row(page, 'ALP-13')).toBeVisible();
    return { calls, jira };
}

async function edit(page, key, value, jira) {
    const before = jira.gets.length;
    await input(page, key).click();
    await expect.poll(() => jira.gets.length).toBe(before + 1);
    await expect(input(page, key)).toBeEditable();
    await input(page, key).fill(String(value));
}

test('an in-place save sends exactly one own-key POST with the frozen configuration, CSRF and X-Requested-With; a confirmed positive leaves both views', async ({ page }) => {
    const { jira } = await open(page);
    await expect(lane(page, 'ALP-13')).toHaveText('');
    // Idle rows are compact: the empty lane takes no line, so the row keeps the shared 32px alert row height.
    const idle = await row(page, 'ALP-13').evaluate((node) => ({ row: node.getBoundingClientRect().height, lane: node.querySelector('.story-points-editor-feedback--lane').getBoundingClientRect().height }));
    expect(idle.lane).toBe(0);
    expect(idle.row).toBeLessThanOrEqual(36);
    await shot(page, 'idle');
    await edit(page, 'ALP-13', '5', jira);
    expect(jira.gets.at(-1).params).toMatchObject({ field: 'storyPoints', configurationId: 'delivery', configurationRevision: '2', quarter: '2026Q4' });
    expect(jira.gets.at(-1).headers['x-requested-with']).toBe('jira-execution-planner');
    await input(page, 'ALP-13').press('Enter');
    await expect.poll(() => jira.posts.length).toBe(1);
    const [post] = jira.posts;
    expect(post.path).toBe('/api/issues/ALP-13/field');
    expect(post.body).toEqual({ field: 'storyPoints', value: 5, baseValue: null, baseUpdated: '2026-11-01T00:00:00.000+0000', mappingRevision: 'rev-1', configuration: STAMP });
    expect(post.headers['x-csrf-token']).toBe('csrf-token');
    expect(post.headers['x-requested-with']).toBe('jira-execution-planner');
    await expect(row(page, 'ALP-13'), 'a saved row stays listed with the new value until the user dismisses it').toBeVisible();
    await expect(input(page, 'ALP-13')).toHaveValue('5');
    await row(page, 'ALP-13').getByRole('button', { name: 'Dismiss ALP-13' }).click();
    await expect(row(page, 'ALP-13')).toHaveCount(0);
    await expect(row(page, 'ALP-14')).toBeVisible();
    await engMode(page, 'Catch Up').click();
    const missing = page.locator('#eng-alert-missing .alert-story');
    await expect(missing.filter({ hasText: 'ALP-14' })).toBeVisible();
    await expect(missing.filter({ hasText: 'ALP-13' }), 'and the Catch Up item with its server reason').toHaveCount(0);
    expect(jira.posts).toHaveLength(1);
});

test('a definite rejection keeps the editor and the typed value with a visible inline error in the fixed lane; nothing else moves; the optimistic value rolls back', async ({ page }) => {
    let release;
    const jira = createJira();
    jira.answers.push(new Promise((resolve) => { release = () => resolve({ status: 409, body: { error: 'jira_field_rejected', message: 'synthetic' } }); }));
    await open(page, { jira });
    const total = page.locator('.my-team-capacity-total');
    await expect(total).toContainText('3');
    const geometry = async () => ({
        input: await box(input(page, 'ALP-13')), lane: await box(lane(page, 'ALP-13')), next: await box(row(page, 'ALP-14')),
        nextInput: await box(input(page, 'ALP-14')), toolbar: await box(block(page).locator('.alerts-panel-toolbar')),
    });
    await edit(page, 'ALP-13', '5', jira);
    const before = await geometry();
    await input(page, 'ALP-13').press('Enter');
    await expect.poll(() => jira.posts.length).toBe(1);
    await expect(total, 'the cohort shows the optimistic value while the write is open').toContainText('8');
    release();
    await expect(lane(page, 'ALP-13')).toHaveAttribute('role', 'alert');
    await expect(lane(page, 'ALP-13')).toContainText('Jira rejected this field value');
    await expect(lane(page, 'ALP-13').getByRole('button', { name: 'Retry' })).toBeVisible();
    await expect(lane(page, 'ALP-13').getByRole('button', { name: 'Discard' })).toBeVisible();
    await expect(input(page, 'ALP-13')).toHaveValue('5');
    await expect(input(page, 'ALP-13')).toBeEditable();
    await expect(total, 'the definite rejection rolls the optimistic value back').not.toContainText('8');
    await settle(page);
    const after = await geometry();
    expect(after.input).toEqual(before.input);
    // The lane takes its line only while it holds the message: the rows below move down by exactly that line, nothing else moves.
    expect(before.lane.height).toBe(0);
    expect(after.lane.height).toBeGreaterThan(15);
    expect(Math.abs(after.next.top - before.next.top - after.lane.height)).toBeLessThanOrEqual(1);
    expect(Math.abs(after.nextInput.top - before.nextInput.top - after.lane.height)).toBeLessThanOrEqual(1);
    expect(after.toolbar).toEqual(before.toolbar);
    // The dismiss control stays on the row's first line, level with the editor, above the lane.
    const dismissBox = await box(row(page, 'ALP-13').getByRole('button', { name: 'Dismiss ALP-13' }));
    expect(dismissBox.top + dismissBox.height).toBeLessThanOrEqual(after.lane.top);
    expect(Math.abs((dismissBox.top + dismissBox.height / 2) - (after.input.top + after.input.height / 2))).toBeLessThanOrEqual(4);
    const laneAction = await box(lane(page, 'ALP-13').getByRole('button', { name: 'Retry' }));
    expect(laneAction.top).toBeGreaterThanOrEqual(after.lane.top);
    expect(laneAction.top + laneAction.height).toBeLessThanOrEqual(after.lane.top + after.lane.height + 1);
    // Blur does not discard a failed draft.
    await page.locator('.my-team-attention-title').click();
    await expect(input(page, 'ALP-13')).toHaveValue('5');
    await shot(page, 'failed');
    expect(jira.posts).toHaveLength(1);
});

test('a stale conflict keeps the draft and says what Jira holds; Retry sends against the newly confirmed base, never on its own', async ({ page }) => {
    const jira = createJira();
    jira.answers.push({ status: 409, body: { error: 'stale_issue', issueKey: 'ALP-13', field: 'storyPoints', currentValue: 2, baseUpdated: '2026-11-03T00:00:00.000+0000', mappingRevision: 'rev-1' } });
    await open(page, { jira });
    await edit(page, 'ALP-13', '5', jira);
    await input(page, 'ALP-13').press('Enter');
    await expect(lane(page, 'ALP-13')).toContainText('Changed in Jira to 2.');
    await expect(input(page, 'ALP-13'), 'the conflict reload does not re-seed the typed value').toHaveValue('5');
    await shot(page, 'conflict');
    await page.waitForTimeout(600);
    expect(jira.posts, 'no automatic retry').toHaveLength(1);
    await lane(page, 'ALP-13').getByRole('button', { name: 'Retry' }).click();
    await expect.poll(() => jira.posts.length).toBe(2);
    expect(jira.posts[1].body).toMatchObject({ value: 5, baseValue: 2, baseUpdated: '2026-11-03T00:00:00.000+0000', mappingRevision: 'rev-1', configuration: STAMP });
    await expect(row(page, 'ALP-13')).toBeVisible();
});

test('clicking the SP text opens the same editor as clicking the number', async ({ page }) => {
    const { jira } = await open(page);
    const before = jira.gets.length;
    await row(page, 'ALP-13').locator('.story-points-editor-unit').click();
    await expect.poll(() => jira.gets.length).toBe(before + 1);
    await expect(input(page, 'ALP-13')).toBeEditable();
    await expect(input(page, 'ALP-13')).toBeFocused();
});

test('an uncertain outcome offers Check Jira and never retries; Check Jira settles it with a frozen-stamp read', async ({ page }) => {
    const jira = createJira();
    jira.answers.push({ status: 503, body: { error: 'write_outcome_unknown', issueKey: 'ALP-13', field: 'storyPoints' }, accept: true });
    await open(page, { jira });
    await edit(page, 'ALP-13', '5', jira);
    await input(page, 'ALP-13').press('Enter');
    await expect(lane(page, 'ALP-13').getByRole('button', { name: 'Check Jira' })).toBeVisible();
    await expect(lane(page, 'ALP-13')).toContainText('Jira may have received the change');
    await shot(page, 'unknown');
    await page.waitForTimeout(800);
    expect(jira.posts, 'no automatic retry').toHaveLength(1);
    const gets = jira.gets.length;
    await lane(page, 'ALP-13').getByRole('button', { name: 'Check Jira' }).click();
    await expect.poll(() => jira.gets.length).toBe(gets + 1);
    expect(jira.gets.at(-1).params).toMatchObject({ configurationId: 'delivery', configurationRevision: '2', quarter: '2026Q4' });
    await expect(lane(page, 'ALP-13').getByRole('button', { name: 'Check Jira' })).toHaveCount(0);
    expect(jira.posts).toHaveLength(1);
});

test('429 names the wait and retries only on a deliberate click', async ({ page }) => {
    const jira = createJira();
    jira.answers.push({ status: 429, body: { error: 'jira_rate_limited', retryAfterSeconds: 7 } });
    await open(page, { jira });
    await edit(page, 'ALP-13', '4', jira);
    await input(page, 'ALP-13').press('Enter');
    await expect(lane(page, 'ALP-13')).toContainText('Wait 7 s, then Retry.');
    await page.waitForTimeout(800);
    expect(jira.posts).toHaveLength(1);
    await lane(page, 'ALP-13').getByRole('button', { name: 'Retry' }).click();
    await expect.poll(() => jira.posts.length).toBe(2);
    expect(jira.posts[1].body).toMatchObject({ value: 4, baseValue: null });
    await expect(row(page, 'ALP-13')).toBeVisible();
});

test('a saved 0 keeps the row; Escape cancels and Enter saves with a 23px minimum, inherited-typography input', async ({ page }) => {
    const { jira } = await open(page);
    const style = await input(page, 'ALP-13').evaluate((node) => {
        const own = getComputedStyle(node);
        const host = getComputedStyle(node.closest('.alert-story'));
        return { width: node.getBoundingClientRect().width, family: own.fontFamily === host.fontFamily };
    });
    expect(style.width).toBeGreaterThanOrEqual(23);
    expect(style.family).toBe(true);
    await expect(row(page, 'ALP-13').getByRole('button', { name: /^(Save|Cancel)$/ })).toHaveCount(0);
    await edit(page, 'ALP-13', '9', jira);
    await input(page, 'ALP-13').press('Escape');
    await expect(input(page, 'ALP-13')).toHaveValue('0');
    await expect(lane(page, 'ALP-13')).toHaveText('');
    expect(jira.posts).toHaveLength(0);
    await edit(page, 'ALP-13', '0', jira);
    await input(page, 'ALP-13').press('Enter');
    await expect.poll(() => jira.posts.length).toBe(1);
    expect(jira.posts[0].body).toMatchObject({ value: 0 });
    await page.waitForTimeout(400);
    await expect(row(page, 'ALP-13'), 'a saved 0 is still missing Story Points').toBeVisible();
    await expect(input(page, 'ALP-13')).toHaveValue('0');
});

test('a dirty draft survives a background-safe Refresh, an attempted dismissal and leaving My Team, and keeps its compare base', async ({ page }) => {
    const jira = createJira();
    jira.answers.push({ status: 409, body: { error: 'jira_field_rejected' } });
    const { calls } = await open(page, { jira });
    await edit(page, 'ALP-13', '5', jira);
    await input(page, 'ALP-13').press('Enter');
    await expect(lane(page, 'ALP-13')).toHaveAttribute('role', 'alert');
    // Jira changes behind the failed draft; the manual header Refresh shows new data but never moves the draft's base.
    jira.points['ALP-13'] = null;
    jira.updated['ALP-13'] = '2026-11-05T00:00:00.000+0000';
    const cohortReads = calls.filter((call) => call.path === '/api/tasks-with-team-name' && call.params.teamIds === 'team-a2').length;
    await refresh(page).click();
    await expect.poll(() => calls.filter((call) => call.path === '/api/tasks-with-team-name' && call.params.teamIds === 'team-a2').length).toBeGreaterThan(cohortReads);
    await expect(input(page, 'ALP-13')).toHaveValue('5');
    // An attempted dismissal keeps the row and its draft.
    // `aria-disabled` keeps the control focusable and clickable; Playwright treats it as disabled, so the click is forced.
    const dismiss = row(page, 'ALP-13').getByRole('button', { name: 'Dismiss ALP-13' });
    await expect(dismiss).toHaveAttribute('aria-disabled', 'true');
    await dismiss.click({ force: true });
    await expect(row(page, 'ALP-13')).toBeVisible();
    await expect(input(page, 'ALP-13')).toHaveValue('5');
    // Leaving My Team and returning keeps the draft for this scope.
    await engMode(page, 'Catch Up').click();
    await expect(page.locator('#eng-alert-missing')).toBeVisible();
    await engMode(page, 'My Team').click();
    await expect(input(page, 'ALP-13')).toHaveValue('5');
    await expect(lane(page, 'ALP-13')).toContainText('Story Points not saved.');
    await input(page, 'ALP-13').click();
    await expect(input(page, 'ALP-13')).toBeEditable();
    await expect(input(page, 'ALP-13')).toHaveValue('5');
    await input(page, 'ALP-13').press('Enter');
    await expect.poll(() => jira.posts.length).toBe(2);
    expect(jira.posts[1].body, 'the Refresh never moved the compare base').toMatchObject({ value: 5, baseValue: null, baseUpdated: '2026-11-01T00:00:00.000+0000' });
});

test('Show less is refused while an expanded row holds a draft', async ({ page }) => {
    const keys = ['ALP-31', 'ALP-32', 'ALP-33', 'ALP-34', 'ALP-35', 'ALP-36'];
    const jira = createJira({ points: { 'ALP-13': null, ...Object.fromEntries(keys.map((key) => [key, null])) }, teams: { 'team-a2': ['ALP-13', ...keys] } });
    await open(page, { jira });
    await toggle(page).click();
    await expect(rows(page)).toHaveCount(7);
    await edit(page, 'ALP-36', '2', jira);
    await page.locator('.my-team-attention-title').click();
    await expect(toggle(page)).toHaveAttribute('aria-disabled', 'true');
    await toggle(page).click({ force: true }); // aria-disabled: a real click that the row refuses
    await expect(rows(page)).toHaveCount(7);
    await expect(input(page, 'ALP-36')).toHaveValue('2');
});

test('two drafts in one Team and one issue in two Teams never collide', async ({ page }) => {
    const { jira } = await open(page);
    await edit(page, 'ALP-13', '4', jira);
    await edit(page, 'ALP-14', '6', jira);
    await expect(input(page, 'ALP-13')).toHaveValue('4');
    await pickTeam(page, 'Team Beta');
    await expect(input(page, 'ALP-13'), 'Team Beta holds its own (empty) ALP-13 draft slot').toHaveValue('0');
    await edit(page, 'ALP-13', '9', jira);
    await pickTeam(page, 'Team Alpha');
    await expect(input(page, 'ALP-13')).toHaveValue('4');
    await expect(input(page, 'ALP-14')).toHaveValue('6');
    await pickTeam(page, 'Team Beta');
    await expect(input(page, 'ALP-13')).toHaveValue('9');
    expect(jira.posts).toHaveLength(0);
});

test('a terminal 401 on the save locks the app and replays nothing', async ({ page }) => {
    const jira = createJira();
    jira.answers.push({ status: 401, body: { error: 'auth_required' } });
    await open(page, { jira });
    await edit(page, 'ALP-13', '5', jira);
    await input(page, 'ALP-13').press('Enter');
    await expect.poll(() => page.evaluate(() => window.__JEP_AUTH_REQUIRED__?.locked)).toBe(true);
    await page.waitForTimeout(600);
    expect(jira.posts).toHaveLength(1);
});

test('a 401 after Jira accepted the write, then sign-in, shows the reloaded value with no editor, no Check Jira and zero POSTs', async ({ page }) => {
    const jira = createJira();
    jira.answers.push({ status: 401, body: { error: 'auth_required' }, accept: true });
    await open(page, { jira });
    await edit(page, 'ALP-13', '5', jira);
    await input(page, 'ALP-13').press('Enter');
    await expect.poll(() => page.evaluate(() => window.__JEP_AUTH_REQUIRED__?.locked)).toBe(true);
    expect(jira.points['ALP-13']).toBe(5);
    // The sign-in navigates the tab away and back: a fresh document with no draft, optimistic value or reconciliation.
    const posts = jira.posts.length;
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(row(page, 'ALP-14')).toBeVisible();
    await expect(row(page, 'ALP-13'), 'Jira holds 5: the reloaded cohort has no Missing Story Points item').toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Check Jira' })).toHaveCount(0);
    await page.waitForTimeout(600);
    expect(jira.posts.length - posts).toBe(0);
});

test('the lane action and the editor keep a settled, unclipped, stationary hover', async ({ page }) => {
    const jira = createJira();
    jira.answers.push({ status: 409, body: { error: 'jira_field_rejected' } });
    await open(page, { jira });
    await edit(page, 'ALP-13', '5', jira);
    await input(page, 'ALP-13').press('Enter');
    const action = lane(page, 'ALP-13').getByRole('button', { name: 'Discard' });
    await expect(action).toBeVisible();
    const rest = await box(action);
    await action.hover();
    await settle(page);
    const hovered = await action.evaluate((node) => {
        const r = node.getBoundingClientRect();
        const style = getComputedStyle(node);
        return { box: { left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) }, transform: style.transform, clipped: node.scrollWidth > node.clientWidth + 1, decoration: style.textDecorationLine };
    });
    expect(hovered.box).toEqual(rest);
    expect(['none', 'matrix(1, 0, 0, 1, 0, 0)']).toContain(hovered.transform);
    expect(hovered.clipped).toBe(false);
    const laneBox = await box(lane(page, 'ALP-13'));
    expect(await lane(page, 'ALP-13').evaluate((node) => node.scrollHeight <= node.clientHeight + 1)).toBe(true);
    expect(laneBox.height).toBeGreaterThan(0);
    await action.click();
    await expect(input(page, 'ALP-13')).toHaveValue('0');
    await expect(lane(page, 'ALP-13')).toHaveText('');
});

test('the in-place edit sends issue_field_edit_action on the my_team surface with no keys, names or values', async ({ page }) => {
    const { jira } = await open(page, { analytics: true });
    await edit(page, 'ALP-13', '5', jira);
    await input(page, 'ALP-13').press('Enter');
    await expect(input(page, 'ALP-13')).toHaveValue('5');
    const readEvents = () => page.evaluate(() => (window.dataLayer || []).filter((entry) => entry?.event_name === 'issue_field_edit_action'));
    await expect.poll(async () => (await readEvents()).map((entry) => entry.workflow_action)).toEqual(['open', 'submit', 'result']);
    const events = await readEvents();
    for (const entry of events) {
        expect(entry).toMatchObject({ source_surface: 'my_team', field_name: 'story_points', feature_name: 'eng_issue_field_edits' });
        expect(JSON.stringify(entry)).not.toMatch(/ALP-|team-a|Team Alpha|"5"|:5[,}]/);
    }
});

// Task 6 review fix round 1 (I3, I4, I5, M3, M9).
test('an Enter that returns to the shown value keeps no draft: the row is free again', async ({ page }) => {
    // Rows whose Jira value is 0 (null would make a typed 0 a real change, saved like any other value).
    const { jira } = await open(page, { jira: createJira({ points: { 'ALP-13': 0, 'ALP-14': 0, 'ALP-15': 3 } }) });
    await edit(page, 'ALP-13', '5', jira);
    await input(page, 'ALP-13').fill('0');
    await input(page, 'ALP-13').press('Enter');
    await expect(input(page, 'ALP-13')).not.toBeEditable();
    await expect(lane(page, 'ALP-13')).toHaveText('');
    await expect(row(page, 'ALP-13').getByRole('button', { name: 'Dismiss ALP-13' })).not.toHaveAttribute('aria-disabled', 'true');
    // Typing back to the shown value without Enter leaves no draft either.
    await edit(page, 'ALP-14', '4', jira);
    await input(page, 'ALP-14').fill('0');
    await page.locator('.my-team-attention-title').click();
    await expect(lane(page, 'ALP-14')).toHaveText('');
    await expect(row(page, 'ALP-14').getByRole('button', { name: 'Dismiss ALP-14' })).not.toHaveAttribute('aria-disabled', 'true');
    expect(jira.posts).toHaveLength(0);
});

test('a write acknowledged after a Team switch never patches the current row; Catch Up takes Jira\'s value and the old Team re-reads', async ({ page }) => {
    let release;
    const jira = createJira();
    jira.answers.push(new Promise((resolve) => { release = () => resolve({ status: 200 }); }));
    const { calls } = await open(page, { jira });
    await edit(page, 'ALP-13', '5', jira);
    await input(page, 'ALP-13').press('Enter');
    await expect.poll(() => jira.posts.length).toBe(1);
    await pickTeam(page, 'Team Beta');
    await expect(input(page, 'ALP-13')).toHaveValue('0');
    release();
    await expect.poll(() => jira.points['ALP-13']).toBe(5);
    await page.waitForTimeout(300);
    await expect(row(page, 'ALP-13'), 'the current (Team Beta) row is not patched by the late acknowledgement').toBeVisible();
    await expect(input(page, 'ALP-13')).toHaveValue('0');
    const alphaReads = () => calls.filter((call) => call.path === '/api/tasks-with-team-name' && call.params.teamIds === 'team-a2');
    const before = alphaReads().length;
    await pickTeam(page, 'Team Alpha');
    await expect.poll(() => alphaReads().length).toBeGreaterThan(before);
    expect(alphaReads().at(-1).params.refresh, 'the stale Team Alpha cohort re-reads past the cache').toBe('true');
    await expect(row(page, 'ALP-13')).toHaveCount(0);
    await engMode(page, 'Catch Up').click();
    await expect(page.locator('#eng-alert-missing .alert-story').filter({ hasText: 'ALP-14' })).toBeVisible();
    await expect(page.locator('#eng-alert-missing .alert-story').filter({ hasText: 'ALP-13' }), 'Catch Up takes Jira\'s confirmed value').toHaveCount(0);
    expect(jira.posts).toHaveLength(1);
});

test('a held row that a Refresh turns Blocked keeps its editor and draft until settled', async ({ page }) => {
    const jira = createJira();
    jira.answers.push({ status: 409, body: { error: 'jira_field_rejected' } });
    await open(page, { jira });
    await edit(page, 'ALP-13', '5', jira);
    await input(page, 'ALP-13').press('Enter');
    await expect(lane(page, 'ALP-13')).toHaveAttribute('role', 'alert');
    jira.status = { 'ALP-13': 'Blocked' };
    await refresh(page).click();
    await expect(row(page, 'ALP-13').locator('.alert-story-note')).toHaveCount(0);
    await expect(input(page, 'ALP-13')).toHaveValue('5');
    await lane(page, 'ALP-13').getByRole('button', { name: 'Discard' }).click();
    await expect(block(page).locator('.alert-story[data-attention-source="blocked"]').filter({ hasText: 'ALP-13' }), 'once settled the usual rules apply').toBeVisible();
});

test('the lane has its own id and keeps its actions visible beside the longest message at laptop width', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 800 });
    const jira = createJira();
    jira.answers.push({ status: 409, body: { error: 'field_mapping_changed' } });
    await open(page, { jira });
    await page.setViewportSize({ width: 1024, height: 800 });
    await edit(page, 'ALP-13', '5', jira);
    await input(page, 'ALP-13').press('Enter');
    await expect(lane(page, 'ALP-13')).toContainText('The Jira field configuration changed');
    const ids = await page.evaluate(() => [...document.querySelectorAll('[id]')].map((node) => node.id));
    expect(ids.length, 'no duplicate DOM ids').toBe(new Set(ids).size);
    await expect(input(page, 'ALP-13')).toHaveAttribute('aria-describedby', await lane(page, 'ALP-13').getAttribute('id'));
    const laneBox = await box(lane(page, 'ALP-13'));
    for (const name of ['Reload', 'Discard']) {
        const action = await box(lane(page, 'ALP-13').getByRole('button', { name }));
        expect(action.left + action.width, `${name} stays inside the lane`).toBeLessThanOrEqual(laneBox.left + laneBox.width + 1);
        expect(action.width).toBeGreaterThan(20);
    }
    await shot(page, 'long-message-1024');
});
