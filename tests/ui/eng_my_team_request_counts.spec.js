// #311 request counts: `/api/my-team/*`, the ordinary task read, readiness and the planned-number read for each My Team
// arrival and action. Task 4 adds the id-bound Team cohort (`tasks-with-team-name` with `teamIds=[team]`), the stored-number
// `planned/read` and its CSRF token read, each once per admitted Team and Sprint id (spec section 16: an admitted Sprint sends
// teams, roster, cohort, worklogs, CSRF and planned/read; a Team switch sends roster, cohort, worklogs, CSRF and planned/read). Under the default
// (Legacy) fixture the attention gate is closed, so readiness stays at zero; Task 5's readiness table runs under DELIVERY below.
// These cases replace the 2a closed-entry smoke (a `mode=my-team` link, a capsule and a saved preference now open My Team).
const { test, expect } = require('@playwright/test');
const { appBaseUrl, AUTH_RESUME_KEY, SPRINTS, installMyTeamFixture, engMode, myTeamCalls, teamsBody, readinessBody, worklogsBody } = require('./my_team_fixture');
const { installLifecycleControl } = require('./eng_epic_refresh_fixture');

const MY_TEAM_PREFS = { showMyTeam: true, showPlanning: false, showStats: false, showBoard: false };
const ID_BOUND = ['/api/tasks-with-team-name', '/api/eng/story-readiness'];
const count = (calls, pathname) => calls.filter((call) => call.path === pathname).length;
const idBoundCalls = (calls) => calls.filter((call) => ID_BOUND.includes(call.path) || call.path.includes('/planned') || call.path === '/api/auth/csrf');
// The My Team cohort is the task read with exactly one Team id; Catch Up's task reads carry the whole selection or none.
const cohortCalls = (calls) => calls.filter((call) => call.path === '/api/tasks-with-team-name' && call.params.teamIds && !call.params.teamIds.includes(','));
const plannedCalls = (calls) => calls.filter((call) => /\/assignee-capacity\/planned\/read$/.test(call.path));
const csrfCalls = (calls) => calls.filter((call) => call.path === '/api/auth/csrf');
// One admitted Team and Sprint id: one cohort read, one CSRF token read and one planned/read; readiness none (Legacy fixture).
function expectIdBoundOnce(calls, team, { refresh } = {}) {
    const cohort = cohortCalls(calls);
    expect(cohort, 'one cohort read').toHaveLength(1);
    expect(cohort[0].params).toMatchObject({ sprint: '41', sprintName: '2026Q4', groupId: 'grp-a', teamIds: team });
    expect(cohort[0].params.purpose, 'the default purpose').toBeUndefined();
    expect(cohort[0].params.refresh).toBe(refresh);
    expect(csrfCalls(calls), 'one CSRF token read').toHaveLength(1);
    const planned = plannedCalls(calls);
    expect(planned, 'one planned/read').toHaveLength(1);
    expect(planned[0].path).toBe('/api/eng/sprints/41/assignee-capacity/planned/read');
    expect(planned[0].body).toEqual({ teamIds: [team] });
    expect(calls.filter((call) => call.path === '/api/eng/story-readiness'), 'no readiness under the Legacy structure').toEqual([]);
    expect(calls.filter((call) => call.method === 'PATCH'), 'no write').toEqual([]);
}
const selectionLabel = (page) => page.locator('.view-selector .team-dropdown-selection-label');
const view = (page) => page.getByRole('region', { name: 'My Team' });
const refresh = (page) => page.getByRole('button', { name: 'Refresh tasks and sprints from Jira' });

test('ordinary cold start in Catch Up sends zero My Team requests', async ({ page }) => {
    const calls = await installMyTeamFixture(page);
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'domcontentloaded' });
    await expect(engMode(page, 'Catch Up')).toHaveAttribute('aria-checked', 'true');
    await expect.poll(() => count(calls, '/api/tasks-with-team-name')).toBeGreaterThan(0);
    await page.waitForTimeout(400);
    expect(myTeamCalls(calls)).toEqual([]);
});

test('a restored My Team preference reads teams once after scope settles, then the cohort, CSRF and planned/read once each', async ({ page }) => {
    const calls = await installMyTeamFixture(page, { prefs: MY_TEAM_PREFS });
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'domcontentloaded' });
    await expect(selectionLabel(page)).toHaveText('Team Alpha');
    await page.waitForTimeout(400);
    expect(myTeamCalls(calls).map((call) => call.path), 'teams, roster and deferred worklogs').toEqual(['/api/my-team/teams', '/api/my-team/roster', '/api/my-team/worklogs']);
    expect(myTeamCalls(calls, 'teams')[0].params).toEqual({ group: 'grp-a', sprint: '2026Q4' });
    expect(myTeamCalls(calls, 'roster')[0].params, 'roster under the name-keyed gate with the selected Team').toEqual({ group: 'grp-a', sprint: '2026Q4', team: 'team-a2' });
    expectIdBoundOnce(calls, 'team-a2');
});

test('an auth-resume capsule whose engMode is my-team reopens My Team on the persisted Sprint value and the default-rule Team', async ({ page }) => {
    const calls = await installMyTeamFixture(page, {
        capsule: {
            version: 1, principal: { workspaceId: 'workspace-test', viewConfigId: 'view-test' },
            view: { selectedView: 'eng', activeGroupId: 'grp-a', selectedSprint: '41', engMode: 'my-team', settingsOpen: false, settingsTab: 'teams' },
            planning: { scopeKey: 'planning::41::grp-a', selectedTaskKeys: [], selectedTeams: ['all'], selectionMode: 'manual' },
        },
    });
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => page.evaluate((key) => window.sessionStorage.getItem(key), AUTH_RESUME_KEY)).toBe(null);
    await expect(engMode(page, 'My Team')).toHaveAttribute('aria-checked', 'true');
    await expect(selectionLabel(page)).toHaveText('Team Alpha');
    expect(myTeamCalls(calls, 'teams')).toHaveLength(1);
    expect(myTeamCalls(calls, 'teams')[0].params, 'the persisted Sprint 41 is read by its value').toMatchObject({ group: 'grp-a', sprint: '2026Q4' });
});

test('a share link applies the linked Team before role defaults and reads teams once, then the id-bound reads once', async ({ page }) => {
    const calls = await installMyTeamFixture(page);
    await page.goto(`${appBaseUrl}/?v=1&mode=my-team&group=grp-a&sprint=2026Q4&team=team-a1`, { waitUntil: 'domcontentloaded' });
    await expect(engMode(page, 'My Team')).toHaveAttribute('aria-checked', 'true');
    await expect(selectionLabel(page)).toHaveText('Team Beta', { timeout: 10000 });
    await page.waitForTimeout(400);
    expect(myTeamCalls(calls).map((call) => call.path)).toEqual(['/api/my-team/teams', '/api/my-team/roster', '/api/my-team/worklogs']);
    expect(myTeamCalls(calls, 'roster')[0].params.team, 'the linked Team').toBe('team-a1');
    expectIdBoundOnce(calls, 'team-a1');
    expect(page.url()).toBe(`${appBaseUrl}/`);
});

// 2026-12-11: a Sprint that no catalog holds does not exist. A link opens on the current Sprint with a notice; a failed or
// validated-empty catalog has no current Sprint, so My Team shows the catalog-blocked state with Retry and loads nothing.
test('a saved My Team with a validated-empty catalog shows the blocked state with Retry and sends no My Team request; a Retry that admits the catalog loads it once', async ({ page }) => {
    let sprints = [];
    const calls = await installMyTeamFixture(page, { prefs: MY_TEAM_PREFS, sprints: [] });
    await page.route('**/api/sprints**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ sprints }) }));
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'domcontentloaded' });
    await expect(view(page)).toContainText('Sprint catalog unavailable', { timeout: 10000 });
    await expect(view(page).getByRole('button', { name: 'Retry' })).toBeVisible();
    await expect(selectionLabel(page), 'the picker is not stuck on Loading').toHaveText('Team');
    await page.waitForTimeout(500);
    expect(myTeamCalls(calls)).toEqual([]);
    expect(idBoundCalls(calls)).toEqual([]);
    sprints = SPRINTS;
    await view(page).getByRole('button', { name: 'Retry' }).click();
    await expect(selectionLabel(page)).toHaveText('Team Alpha', { timeout: 10000 });
    await expect(view(page).getByRole('link', { name: 'Open in Catch Up' })).toBeVisible();
    await expect(view(page).getByRole('link', { name: 'Open in Board' })).toHaveAttribute('href', /mode=board&group=grp-a&sprint=41$/);
    await expect(view(page).getByRole('link', { name: 'Open in Planning' })).toHaveAttribute('href', /teams=team-a2/);
    // Statistics opens its Teams view: `stats=teams` is the link default, so the encoder omits it.
    await expect(view(page).getByRole('link', { name: 'Open in Statistics' })).toHaveAttribute('href', /^\/\?v=1&mode=statistics&group=grp-a&sprint=41&teams=team-a2$/);
    // The approved mock's composition: an "Open in" label, then one arrow link per destination; Board says it drops the Team.
    const handoff = view(page).locator('.my-team-handoff');
    await expect(handoff.locator('> span').first()).toHaveText('Open in');
    await expect(handoff.getByRole('link')).toHaveText(['Catch Up →', 'Planning →', 'Board →', 'Statistics →']);
    await expect(handoff).toContainText('Board keeps the Sprint and Department, not the Team.');
    await expect.poll(() => plannedCalls(calls).length).toBe(1);
    await page.waitForTimeout(500);
    expect(myTeamCalls(calls, 'teams'), 'one teams read once the catalog validated').toHaveLength(1);
    expect(cohortCalls(calls), 'one cohort read').toHaveLength(1);
    expect(csrfCalls(calls), 'one CSRF token read').toHaveLength(1);
    expect(plannedCalls(calls)[0].body).toEqual({ teamIds: ['team-a2'] });
    expect(calls.filter((call) => call.path === '/api/eng/story-readiness')).toEqual([]);
});

test('a saved My Team with a failed Sprint catalog shows the blocked state with Retry and sends no My Team request', async ({ page }) => {
    const calls = await installMyTeamFixture(page, { prefs: MY_TEAM_PREFS, sprintsStatus: 500 });
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'domcontentloaded' });
    await expect(view(page)).toContainText('Sprint catalog unavailable', { timeout: 15000 });
    await expect(view(page).getByRole('button', { name: 'Retry' })).toBeVisible();
    await page.waitForTimeout(500);
    expect(myTeamCalls(calls)).toEqual([]);
    expect(idBoundCalls(calls)).toEqual([]);
    await expect(view(page).locator('.my-team-capacity')).toHaveCount(0);
});

test('a link whose Sprint value no catalog holds opens on the current Sprint with the not-found notice, reading teams and the id-bound blocks once', async ({ page }) => {
    const calls = await installMyTeamFixture(page);
    await page.goto(`${appBaseUrl}/?v=1&mode=my-team&group=grp-a&sprint=2030Q1&team=team-a2`, { waitUntil: 'domcontentloaded' });
    await expect(engMode(page, 'My Team')).toHaveAttribute('aria-checked', 'true', { timeout: 15000 });
    await expect(selectionLabel(page)).toHaveText('Team Alpha', { timeout: 15000 });
    await expect(page.getByText('The requested Sprint was not found, so the current Sprint is shown.')).toBeVisible();
    await expect.poll(() => plannedCalls(calls).length).toBe(1);
    expect(myTeamCalls(calls, 'teams')).toHaveLength(1);
    expect(myTeamCalls(calls, 'teams')[0].params, 'the current Sprint\'s value, not the linked one').toEqual({ group: 'grp-a', sprint: '2026Q4' });
    expectIdBoundOnce(calls, 'team-a2');
    await expect(view(page).getByRole('link', { name: 'Open in Board' })).toHaveAttribute('href', /sprint=41$/);
});

test('the manual Refresh sends teams with refresh=true once, after the Sprint catalog refresh, then roster, the cohort with refresh=true, CSRF and planned/read once each', async ({ page }) => {
    const calls = await installMyTeamFixture(page, { prefs: MY_TEAM_PREFS });
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'domcontentloaded' });
    await expect(selectionLabel(page)).toHaveText('Team Alpha');
    await expect.poll(() => myTeamCalls(calls, 'roster').length).toBe(1);
    await expect.poll(() => plannedCalls(calls).length).toBe(1);
    const before = calls.length;
    await refresh(page).click();
    await expect.poll(() => myTeamCalls(calls, 'teams').length).toBe(2);
    await page.waitForTimeout(400);
    const after = calls.slice(before);
    const teams = after.filter((call) => call.path === '/api/my-team/teams');
    expect(teams).toHaveLength(1);
    expect(teams[0].params.refresh).toBe('true');
    const sprintIndex = after.findIndex((call) => call.path === '/api/sprints');
    expect(sprintIndex, 'the catalog refresh goes first').toBeGreaterThanOrEqual(0);
    expect(after.indexOf(teams[0])).toBeGreaterThan(sprintIndex);
    // Task 3: one Refresh sends `teams?refresh=true` and then `roster?refresh=true` for the selected Team, each once.
    const roster = after.filter((call) => call.path === '/api/my-team/roster');
    expect(roster).toHaveLength(1);
    expect(roster[0].params).toEqual({ group: 'grp-a', sprint: '2026Q4', team: 'team-a2', refresh: 'true' });
    expect(after.indexOf(roster[0])).toBeGreaterThan(after.indexOf(teams[0]));
    expect(after.filter((call) => ['/api/missing-info', '/api/backlog-epics'].includes(call.path))).toEqual([]);
    expect(after.filter((call) => call.path === '/api/tasks-with-team-name' && !cohortCalls([call]).length), 'no Catch Up task read').toEqual([]);
    expectIdBoundOnce(after, 'team-a2', { refresh: 'true' });
});

test('a manual Refresh whose forced teams read fails sends the forced id-bound reads once and no extra follow-up read', async ({ page }) => {
    let failTeams = false;
    const calls = await installMyTeamFixture(page, {
        prefs: MY_TEAM_PREFS,
        teams: (url) => (failTeams ? { status: 502, body: { error: 'upstream' } } : { status: 200, body: teamsBody({ teamIds: ['team-a1', 'team-a2', 'team-a3'] }) }),
    });
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'domcontentloaded' });
    await expect(selectionLabel(page)).toHaveText('Team Alpha');
    await expect.poll(() => plannedCalls(calls).length).toBe(1);
    const before = calls.length;
    failTeams = true;
    await refresh(page).click();
    await expect.poll(() => myTeamCalls(calls, 'teams').length).toBe(2);
    await page.waitForTimeout(600);
    const after = calls.slice(before);
    // The held teams payload stays; its failed forced re-read is no idle return, so nothing follows it.
    expect(cohortCalls(after).map((call) => call.params.refresh)).toEqual(['true']);
    expect(plannedCalls(after)).toHaveLength(1);
});

test('switching into My Team reads teams once; switching back to Catch Up sends no further My Team request', async ({ page }) => {
    const calls = await installMyTeamFixture(page);
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => count(calls, '/api/tasks-with-team-name')).toBeGreaterThan(0);
    await engMode(page, 'My Team').click();
    await expect(selectionLabel(page)).toHaveText('Team Alpha');
    await page.waitForTimeout(400);
    expect(myTeamCalls(calls, 'teams')).toHaveLength(1);
    expect(myTeamCalls(calls, 'roster')).toHaveLength(1);
    await engMode(page, 'Catch Up').click();
    await expect(engMode(page, 'Catch Up')).toHaveAttribute('aria-checked', 'true');
    await page.waitForTimeout(600);
    expect(myTeamCalls(calls)).toHaveLength(3);
    await engMode(page, 'My Team').click();
    await page.waitForTimeout(400);
    expect(myTeamCalls(calls, 'teams'), 'each entry reads teams exactly once').toHaveLength(2);
    expect(myTeamCalls(calls, 'roster'), 'and the roster once after it').toHaveLength(2);
});

test('an idle return re-reads teams once without cache bypass, then the cohort, CSRF and planned/read once each', async ({ page }) => {
    const lifecycle = await installLifecycleControl(page);
    let serverTime = Date.now();
    const calls = await installMyTeamFixture(page, {
        prefs: MY_TEAM_PREFS,
        worklogs: (url, request, calls, roster) => ({ status: 200, body: worklogsBody(url, roster, [], [], 1, serverTime) }),
    });
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'domcontentloaded' });
    await expect(selectionLabel(page)).toHaveText('Team Alpha');
    await expect.poll(() => plannedCalls(calls).length).toBe(1);
    await page.waitForTimeout(400);
    expect(myTeamCalls(calls, 'teams')).toHaveLength(1);
    const before = calls.length;
    serverTime += 13 * 60 * 1000;
    await lifecycle.returnAfter(13 * 60 * 1000);
    await expect.poll(() => myTeamCalls(calls, 'teams').length).toBe(2);
    await page.waitForTimeout(800);
    const teams = myTeamCalls(calls, 'teams');
    expect(teams, 'counted once').toHaveLength(2);
    expect(teams[1].params.refresh, 'an automatic refresh never bypasses the cache').toBeUndefined();
    const roster = myTeamCalls(calls, 'roster');
    expect(roster, 'one roster per teams read, never doubled').toHaveLength(2);
    expect(roster[1].params.refresh, 'the background roster re-read never bypasses the cache').toBeUndefined();
    expectIdBoundOnce(calls.slice(before), 'team-a2');
    expect(calls.filter((call) => ['/api/missing-info', '/api/backlog-epics'].includes(call.path))).toEqual([]);
});

test('a Team switch sends roster, cohort, worklogs, CSRF and planned/read once each for the new Team and no teams read', async ({ page }) => {
    const calls = await installMyTeamFixture(page, { prefs: MY_TEAM_PREFS });
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'domcontentloaded' });
    await expect(selectionLabel(page)).toHaveText('Team Alpha');
    await expect.poll(() => myTeamCalls(calls, 'roster').length).toBe(1);
    await expect.poll(() => plannedCalls(calls).length).toBe(1);
    await page.waitForTimeout(300);
    const before = calls.length;
    await page.locator('.view-selector .team-dropdown-toggle').click();
    await page.locator('.view-selector .team-dropdown-panel label.team-dropdown-option', { hasText: 'Team Beta' }).click();
    await expect(selectionLabel(page)).toHaveText('Team Beta');
    await page.waitForTimeout(500);
    expect(myTeamCalls(calls, 'teams')).toHaveLength(1);
    const roster = myTeamCalls(calls, 'roster');
    expect(roster).toHaveLength(2);
    expect(roster[1].params).toEqual({ group: 'grp-a', sprint: '2026Q4', team: 'team-a1' });
    const after = calls.slice(before);
    expect(after.map((call) => call.path).filter((path) => path !== '/api/analytics/context').sort(), 'five requests including worklogs').toEqual([
        '/api/auth/csrf', '/api/eng/sprints/41/assignee-capacity/planned/read', '/api/my-team/roster', '/api/my-team/worklogs', '/api/tasks-with-team-name',
    ]);
    expectIdBoundOnce(after, 'team-a1');
});

// Task 5 readiness request counts (spec section 16): the one shared `useStoryReadiness` instance under the DELIVERY structure.
// My Team passes its scope-settled signal as `primaryReady`, never `tasksFetched`, so My Team alone (no Catch Up task read) reads
// readiness exactly once per admitted Sprint id; a Team switch, a previous Sprint, the Legacy structure and an unresolved active
// Sprint read none; a manual Refresh forces exactly one; a forced read that failed is never replayed as forced.
const DELIVERY_SPRINTS = [...SPRINTS, { id: 42, name: '2027Q1', state: 'future', startDate: '2027-01-01' }];
const readinessCalls = (calls) => calls.filter((call) => call.path === '/api/eng/story-readiness');
const catchUpTaskReads = (calls) => calls.filter((call) => call.path === '/api/tasks-with-team-name' && !cohortCalls([call]).length);
const attention = (page) => page.locator('.my-team-attention');
async function pickSprint(page, name) {
    await page.locator('.view-selector .sprint-selector-control .sprint-dropdown-toggle').click();
    await page.locator('.view-selector .sprint-selector-control .sprint-dropdown-option', { hasText: name }).click();
}
async function openDeliveryMyTeam(page, options = {}) {
    const calls = await installMyTeamFixture(page, { prefs: MY_TEAM_PREFS, delivery: true, sprints: DELIVERY_SPRINTS, ...options });
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'domcontentloaded' });
    await expect(selectionLabel(page)).toHaveText('Team Alpha');
    await expect.poll(() => plannedCalls(calls).length).toBe(1);
    return calls;
}

test('readiness: a restored My Team cold start reads readiness once, with no Catch Up task read (tasksFetched stays false)', async ({ page }) => {
    const calls = await openDeliveryMyTeam(page);
    await expect(view(page)).toContainText('Nothing needs your attention in 2026Q4');
    await page.waitForTimeout(500);
    const readiness = readinessCalls(calls);
    expect(readiness).toHaveLength(1);
    expect(readiness[0].params).toMatchObject({ sprint: '41', sprintName: '2026Q4', sprintState: 'active', groupId: 'grp-a' });
    expect(readiness[0].params.refresh).toBeUndefined();
    expect(catchUpTaskReads(calls), 'Catch Up never loaded its tasks').toEqual([]);
});

test('readiness: a Sprint switch reads once for the new id; a Team switch and a previous Sprint read none', async ({ page }) => {
    const calls = await openDeliveryMyTeam(page);
    await expect.poll(() => readinessCalls(calls).length).toBe(1);
    await pickSprint(page, '2027Q1');
    await expect.poll(() => readinessCalls(calls).length).toBe(2);
    await page.waitForTimeout(500);
    expect(readinessCalls(calls)).toHaveLength(2);
    expect(readinessCalls(calls)[1].params).toMatchObject({ sprint: '42', sprintName: '2027Q1', sprintState: 'future' });
    expect(readinessCalls(calls)[1].params.refresh).toBeUndefined();
    await expect.poll(() => plannedCalls(calls).length).toBe(2);
    await page.locator('.view-selector .team-dropdown-toggle').click();
    await page.locator('.view-selector .team-dropdown-panel label.team-dropdown-option', { hasText: 'Team Beta' }).click();
    await expect(selectionLabel(page)).toHaveText('Team Beta');
    await expect.poll(() => plannedCalls(calls).length).toBe(3);
    await page.waitForTimeout(500);
    expect(readinessCalls(calls), 'a Team switch reads no readiness').toHaveLength(2);
    await pickSprint(page, '2026Q3');
    await expect.poll(() => plannedCalls(calls).length).toBe(4);
    await page.waitForTimeout(500);
    expect(readinessCalls(calls), 'a previous Sprint reads no readiness').toHaveLength(2);
    await expect(attention(page)).toHaveCount(0);
});

test('readiness: the Legacy structure reads none and shows no attention block', async ({ page }) => {
    const calls = await installMyTeamFixture(page, { prefs: MY_TEAM_PREFS });
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'domcontentloaded' });
    await expect(selectionLabel(page)).toHaveText('Team Alpha');
    await expect(view(page).locator('.my-team-attention')).toHaveCount(0);
    await page.waitForTimeout(500);
    expect(readinessCalls(calls)).toEqual([]);
});

test('readiness: a catalog row that is not active or future reads no readiness (the server names the Sprint current); the cohort block stays', async ({ page }) => {
    const sprints = DELIVERY_SPRINTS.map((sprint) => (sprint.id === 41 ? { ...sprint, state: 'closed' } : sprint));
    const calls = await installMyTeamFixture(page, { prefs: MY_TEAM_PREFS, delivery: true, sprints });
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'domcontentloaded' });
    await expect(selectionLabel(page)).toHaveText('Team Alpha');
    await expect.poll(() => plannedCalls(calls).length).toBe(1);
    await page.waitForTimeout(600);
    expect(readinessCalls(calls)).toEqual([]);
    // Spec section 7: a catalog state that is neither active nor future makes Epics Required alone unavailable; the server's active
    // Sprint (the teams payload) decides current vs previous, so the cohort categories keep their block.
    await expect(attention(page)).toHaveCount(1);
});

for (const delivery of [false, true]) {
    test(`readiness: an ordinary Catch Up cold start still reads readiness exactly once (${delivery ? 'DELIVERY' : 'Legacy'})`, async ({ page }) => {
        const calls = await installMyTeamFixture(page, { delivery, sprints: DELIVERY_SPRINTS });
        await page.goto(`${appBaseUrl}/`, { waitUntil: 'domcontentloaded' });
        await expect(engMode(page, 'Catch Up')).toHaveAttribute('aria-checked', 'true');
        await expect.poll(() => readinessCalls(calls).length).toBe(1);
        await page.waitForTimeout(800);
        expect(readinessCalls(calls)).toHaveLength(1);
        expect(myTeamCalls(calls)).toEqual([]);
    });
}

test('readiness: Catch Up to My Team on the same scope reads no second readiness', async ({ page }) => {
    const calls = await installMyTeamFixture(page, { delivery: true, sprints: DELIVERY_SPRINTS });
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'domcontentloaded' });
    await expect(engMode(page, 'Catch Up')).toHaveAttribute('aria-checked', 'true');
    await expect.poll(() => readinessCalls(calls).length).toBe(1);
    await page.waitForTimeout(400);
    await engMode(page, 'My Team').click();
    await expect(selectionLabel(page)).toHaveText('Team Alpha');
    await expect.poll(() => plannedCalls(calls).length).toBe(1);
    await page.waitForTimeout(600);
    expect(readinessCalls(calls)).toHaveLength(1);
});

test('readiness: a manual Refresh forces exactly one readiness read', async ({ page }) => {
    const calls = await openDeliveryMyTeam(page);
    await expect.poll(() => readinessCalls(calls).length).toBe(1);
    await page.waitForTimeout(300);
    const before = calls.length;
    await refresh(page).click();
    await expect.poll(() => readinessCalls(calls.slice(before)).length).toBe(1);
    await page.waitForTimeout(600);
    const after = readinessCalls(calls.slice(before));
    expect(after).toHaveLength(1);
    expect(after[0].params).toMatchObject({ sprint: '41', refresh: 'true' });
});

test('readiness: a forced read that fails with 502, then a Sprint switch, reads once for the new id without refresh=true', async ({ page }) => {
    const calls = await openDeliveryMyTeam(page, {
        readiness: (url) => (url.searchParams.get('refresh') === 'true' ? { status: 502, body: { error: 'upstream' } } : { status: 200, body: readinessBody(url) }),
    });
    await expect.poll(() => readinessCalls(calls).length).toBe(1);
    await page.waitForTimeout(300);
    await refresh(page).click();
    await expect.poll(() => readinessCalls(calls).length).toBe(2);
    expect(readinessCalls(calls)[1].params.refresh).toBe('true');
    await page.waitForTimeout(500);
    const before = calls.length;
    await pickSprint(page, '2027Q1');
    await expect.poll(() => readinessCalls(calls.slice(before)).length).toBe(1);
    await page.waitForTimeout(600);
    const after = readinessCalls(calls.slice(before));
    expect(after).toHaveLength(1);
    expect(after[0].params.sprint).toBe('42');
    expect(after[0].params.refresh, 'the failed forced read is not replayed as forced').toBeUndefined();
});

test('readiness: a Refresh that admits the Sprint id after a validated-empty catalog reads readiness exactly once', async ({ page }) => {
    let sprints = [];
    const calls = await installMyTeamFixture(page, { prefs: MY_TEAM_PREFS, delivery: true, sprints: [] });
    await page.route('**/api/sprints**', (route) => {
        const configurationId = new URL(route.request().url()).searchParams.get('configurationId');
        const rows = configurationId ? sprints.map((sprint) => ({ ...sprint, configurationId })) : sprints;
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(configurationId ? { sprints: rows, context: { configurationId, configurationRevision: 2 } } : { sprints: rows }) });
    });
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'domcontentloaded' });
    await expect(view(page)).toContainText('Sprint catalog unavailable', { timeout: 10000 });
    await page.waitForTimeout(400);
    expect(readinessCalls(calls)).toEqual([]);
    sprints = DELIVERY_SPRINTS;
    await refresh(page).click();
    await expect(selectionLabel(page)).toHaveText('Team Alpha', { timeout: 10000 });
    await expect.poll(() => readinessCalls(calls).length).toBe(1);
    await page.waitForTimeout(800);
    expect(readinessCalls(calls)).toHaveLength(1);
});

async function measuredTeam(page, options) {
    const calls = await installMyTeamFixture(page, { prefs: MY_TEAM_PREFS, performanceDebugEnabled: true, ...options });
    await page.route('**/api/performance/loads', route => route.fulfill({ json: { recorded: true } }));
    await page.goto(appBaseUrl + '/', { waitUntil: 'domcontentloaded' });
    const samples = () => calls.filter(c => c.body?.surface === 'my_team').map(c => c.body);
    return { calls, samples, metrics: () => samples().map(s => s.metric) };
}

for (const first of ['sp', 'logged']) test('My Team timing counts a verified zero first for ' + first, async ({ page }) => {
    let release;
    const held = new Promise(resolve => { release = resolve; });
    const { calls, samples, metrics } = await measuredTeam(page, {
        tasks: async () => {
            if (first === 'logged') await held;
            return { status: 200, body: { issues: [], meta: { complete: true } } };
        },
        worklogs: async (url, request, calls, roster) => {
            if (first === 'sp') await held;
            return { status: 200, body: worklogsBody(url, roster) };
        },
    });
    await expect.poll(metrics).toEqual([first]);
    release();
    await expect.poll(metrics).toEqual([first, first === 'sp' ? 'logged' : 'sp']);
    expect(samples()[1].durationMs).toBeGreaterThan(samples()[0].durationMs);
    for (const sample of samples()) expect(sample).toEqual({
        surface: 'my_team', scopeType: 'initial', groupId: 'grp-a', sprintId: '41', metric: expect.any(String),
        outcome: 'success', durationMs: expect.any(Number), loadId: expect.any(String),
    });
    expect(cohortCalls(calls)).toHaveLength(1);
    expect(myTeamCalls(calls, 'worklogs')).toHaveLength(1);
});

test('My Team timing preserves SP on scan failure and ignores an obsolete Team response', async ({ page }) => {
    let release;
    const held = new Promise(resolve => { release = resolve; });
    const { calls, metrics } = await measuredTeam(page, {
        worklogs: async (url, request, calls, roster) => {
            if (url.searchParams.get('team') === 'team-a1') return { status: 503, body: {} };
            await held;
            return { status: 200, body: worklogsBody(url, roster) };
        },
    });
    await expect.poll(metrics).toEqual(['sp']);
    await expect.poll(() => myTeamCalls(calls, 'worklogs').length).toBe(1);
    await page.locator('.view-selector .team-dropdown-toggle').click();
    await page.locator('.view-selector .team-dropdown-panel label.team-dropdown-option', { hasText: 'Team Beta' }).click();
    await expect.poll(metrics).toEqual(['sp', 'sp']);
    release();
    await expect(page.locator('.my-team-capacity')).toHaveAttribute('data-worklogs', 'error');
    expect(metrics()).toEqual(['sp', 'sp']);
});

test('My Team timing waits through refresh polling with retained totals and failed assignments', async ({ page }) => {
    let release;
    const held = new Promise(resolve => { release = resolve; });
    const { calls, samples } = await measuredTeam(page, {
        tasks: url => url.searchParams.has('refresh') ? { status: 503, body: {} } : { status: 200, body: { issues: [], meta: { complete: true } } },
        worklogs: async (url, request, calls, roster) => {
            const body = worklogsBody(url, roster);
            if (url.searchParams.has('continuation')) {
                await held;
                return { status: 200, body: worklogsBody(url, roster, [], [], 2) };
            }
            if (url.searchParams.get('refresh') === 'true') Object.assign(body, { scanState: 'running', scanGeneration: 2, step: 0, continuation: 'next' });
            return { status: 200, body };
        },
    });
    await expect.poll(() => samples().length).toBe(2);
    await refresh(page).click();
    await expect.poll(() => myTeamCalls(calls, 'worklogs').length).toBe(3);
    await expect(page.locator('.my-team-capacity')).toHaveAttribute('data-worklogs', 'refreshing');
    expect(samples()).toHaveLength(2);
    release();
    await expect.poll(() => samples().length).toBe(3);
    expect(samples()[2]).toMatchObject({ scopeType: 'refresh', metric: 'logged' });
    expect(cohortCalls(calls)).toHaveLength(2);
    expect(myTeamCalls(calls, 'worklogs')).toHaveLength(3);
});

test('My Team timing counts a reused verified snapshot once per open and skips partial SP', async ({ page }) => {
    let snapshot;
    const { metrics, calls } = await measuredTeam(page, {
        tasks: () => ({ status: 200, body: { issues: [], meta: { complete: false } } }),
        worklogs: (url, request, calls, roster) => {
            snapshot ??= worklogsBody(url, roster);
            return { status: 200, body: snapshot };
        },
    });
    await expect.poll(metrics).toEqual(['logged']);
    await engMode(page, 'Catch Up').click();
    await expect(page.locator('.my-team-capacity')).toHaveCount(0);
    await engMode(page, 'My Team').click();
    await expect.poll(metrics).toEqual(['logged', 'logged']);
    // A Teams re-settle may also issue a read-only access check. It cannot start a scan.
    const reads = myTeamCalls(calls, 'worklogs');
    expect(reads.filter(call => !call.params.check)).toHaveLength(2);
    expect(reads.filter(call => call.params.check === '1')).toHaveLength(reads.length - 2);
    expect(reads.some(call => call.params.refresh || call.params.continuation)).toBe(false);
});
