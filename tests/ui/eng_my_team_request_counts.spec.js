// #311 Task 2b request counts: `/api/my-team/*`, the ordinary task read, readiness and the planned-number read for each My Team
// arrival and action. Task 2b owns only `teams`; the id-bound reads (cohort `tasks-with-team-name`, readiness, `planned/read`
// and its CSRF) have no hook yet, so they are asserted at zero here and at the gate (`myTeamReadGates(...).idBound`) in node.
// These cases replace the 2a closed-entry smoke (a `mode=my-team` link, a capsule and a saved preference now open My Team).
const { test, expect } = require('@playwright/test');
const { appBaseUrl, AUTH_RESUME_KEY, SPRINTS, installMyTeamFixture, engMode, myTeamCalls } = require('./my_team_fixture');
const { installLifecycleControl } = require('./eng_epic_refresh_fixture');

const MY_TEAM_PREFS = { showMyTeam: true, showPlanning: false, showStats: false, showBoard: false };
const ID_BOUND = ['/api/tasks-with-team-name', '/api/eng/story-readiness'];
const count = (calls, pathname) => calls.filter((call) => call.path === pathname).length;
const idBoundCalls = (calls) => calls.filter((call) => ID_BOUND.includes(call.path) || call.path.includes('/planned'));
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

test('a restored My Team preference reads teams once after scope settles and sends no id-bound read', async ({ page }) => {
    const calls = await installMyTeamFixture(page, { prefs: MY_TEAM_PREFS });
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'domcontentloaded' });
    await expect(selectionLabel(page)).toHaveText('Team Alpha');
    await page.waitForTimeout(400);
    expect(myTeamCalls(calls).map((call) => call.path), 'teams, then the selected Team\'s roster (Task 3)').toEqual(['/api/my-team/teams', '/api/my-team/roster']);
    expect(myTeamCalls(calls, 'teams')[0].params).toEqual({ group: 'grp-a', sprint: '2026Q4' });
    expect(myTeamCalls(calls, 'roster')[0].params, 'roster under the name-keyed gate with the selected Team').toEqual({ group: 'grp-a', sprint: '2026Q4', team: 'team-a2' });
    expect(idBoundCalls(calls)).toEqual([]);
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

test('a share link applies the linked Team before role defaults and reads teams once', async ({ page }) => {
    const calls = await installMyTeamFixture(page);
    await page.goto(`${appBaseUrl}/?v=1&mode=my-team&group=grp-a&sprint=2026Q4&team=team-a1`, { waitUntil: 'domcontentloaded' });
    await expect(engMode(page, 'My Team')).toHaveAttribute('aria-checked', 'true');
    await expect(selectionLabel(page)).toHaveText('Team Beta', { timeout: 10000 });
    await page.waitForTimeout(400);
    expect(myTeamCalls(calls).map((call) => call.path)).toEqual(['/api/my-team/teams', '/api/my-team/roster']);
    expect(myTeamCalls(calls, 'roster')[0].params.team, 'the linked Team').toBe('team-a1');
    expect(idBoundCalls(calls)).toEqual([]);
    expect(page.url()).toBe(`${appBaseUrl}/`);
});

test('a link arriving after a validated-empty catalog loads teams, sends no id-bound read and offers no hand-off; a Refresh that admits an id enables them', async ({ page }) => {
    let sprints = [];
    const calls = await installMyTeamFixture(page, { sprints: [] });
    await page.route('**/api/sprints**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ sprints }) }));
    await page.goto(`${appBaseUrl}/?v=1&mode=my-team&group=grp-a&sprint=2026Q4&team=team-a2`, { waitUntil: 'domcontentloaded' });
    await expect(selectionLabel(page)).toHaveText('Team Alpha', { timeout: 10000 });
    await expect(view(page)).toContainText('Open in Catch Up, Planning, Board and Statistics need a Sprint from your catalog');
    await expect(view(page).getByRole('link', { name: 'Open in Catch Up' })).toHaveCount(0);
    expect(myTeamCalls(calls, 'teams')).toHaveLength(1);
    expect(idBoundCalls(calls)).toEqual([]);
    sprints = SPRINTS;
    await refresh(page).click();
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
    const teams = myTeamCalls(calls, 'teams');
    expect(teams).toHaveLength(2);
    expect(teams[1].params.refresh).toBe('true');
    expect(idBoundCalls(calls), 'the id-bound hooks arrive in Tasks 4 and 5').toEqual([]);
});

test('a link arriving after a failed catalog applies by value, loads teams and sends no id-bound read', async ({ page }) => {
    const calls = await installMyTeamFixture(page, { sprintsStatus: 500 });
    await page.goto(`${appBaseUrl}/?v=1&mode=my-team&group=grp-a&sprint=2026Q4`, { waitUntil: 'domcontentloaded' });
    await expect(engMode(page, 'My Team')).toHaveAttribute('aria-checked', 'true', { timeout: 15000 });
    await expect(selectionLabel(page)).toHaveText('Team Alpha', { timeout: 15000 });
    await expect(page.getByText('Opened by Sprint value: this Sprint is not in your catalog.')).toBeVisible();
    expect(myTeamCalls(calls, 'teams')).toHaveLength(1);
    expect(idBoundCalls(calls)).toEqual([]);
});

test('the manual Refresh sends teams with refresh=true once, after the Sprint catalog refresh, then roster with refresh=true once', async ({ page }) => {
    const calls = await installMyTeamFixture(page, { prefs: MY_TEAM_PREFS });
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'domcontentloaded' });
    await expect(selectionLabel(page)).toHaveText('Team Alpha');
    await expect.poll(() => myTeamCalls(calls, 'roster').length).toBe(1);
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
    expect(after.filter((call) => ['/api/missing-info', '/api/backlog-epics', '/api/tasks-with-team-name'].includes(call.path))).toEqual([]);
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
    expect(myTeamCalls(calls)).toHaveLength(2);
    await engMode(page, 'My Team').click();
    await page.waitForTimeout(400);
    expect(myTeamCalls(calls, 'teams'), 'each entry reads teams exactly once').toHaveLength(2);
    expect(myTeamCalls(calls, 'roster'), 'and the roster once after it').toHaveLength(2);
});

test('an idle return re-reads teams once without cache bypass and no id-bound read', async ({ page }) => {
    const lifecycle = await installLifecycleControl(page);
    const calls = await installMyTeamFixture(page, { prefs: MY_TEAM_PREFS });
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'domcontentloaded' });
    await expect(selectionLabel(page)).toHaveText('Team Alpha');
    await page.waitForTimeout(400);
    expect(myTeamCalls(calls, 'teams')).toHaveLength(1);
    await lifecycle.returnAfter(13 * 60 * 1000);
    await expect.poll(() => myTeamCalls(calls, 'teams').length).toBe(2);
    await page.waitForTimeout(800);
    const teams = myTeamCalls(calls, 'teams');
    expect(teams, 'counted once').toHaveLength(2);
    expect(teams[1].params.refresh, 'an automatic refresh never bypasses the cache').toBeUndefined();
    const roster = myTeamCalls(calls, 'roster');
    expect(roster, 'one roster per teams read, never doubled').toHaveLength(2);
    expect(roster[1].params.refresh, 'the background roster re-read never bypasses the cache').toBeUndefined();
    expect(idBoundCalls(calls)).toEqual([]);
    expect(calls.filter((call) => ['/api/missing-info', '/api/backlog-epics'].includes(call.path))).toEqual([]);
});

test('a Team switch sends one roster for the new Team and no teams read', async ({ page }) => {
    const calls = await installMyTeamFixture(page, { prefs: MY_TEAM_PREFS });
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'domcontentloaded' });
    await expect(selectionLabel(page)).toHaveText('Team Alpha');
    await expect.poll(() => myTeamCalls(calls, 'roster').length).toBe(1);
    await page.locator('.view-selector .team-dropdown-toggle').click();
    await page.locator('.view-selector .team-dropdown-panel label.team-dropdown-option', { hasText: 'Team Beta' }).click();
    await expect(selectionLabel(page)).toHaveText('Team Beta');
    await page.waitForTimeout(500);
    expect(myTeamCalls(calls, 'teams')).toHaveLength(1);
    const roster = myTeamCalls(calls, 'roster');
    expect(roster).toHaveLength(2);
    expect(roster[1].params).toEqual({ group: 'grp-a', sprint: '2026Q4', team: 'team-a1' });
    expect(idBoundCalls(calls)).toEqual([]);
});
