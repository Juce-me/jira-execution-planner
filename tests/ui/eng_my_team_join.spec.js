// #311 Task 7: the My Team Join team action (spec sections 5, 13 and 16; approved mock 07-join). The write is stubbed by the shared
// My Team fixture (synthetic data only, no Jira call). Element screenshots go to the gitignored tmp/my-team-7/ and are compared by
// eye against tmp/my-team-mock/screenshots/join-*.png.
const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { appBaseUrl, teamsBody, rosterBody, installMyTeamFixture, engMode, myTeamCalls, settle, GROUPS } = require('./my_team_fixture');

const SHOTS = path.join(__dirname, '..', '..', 'tmp', 'my-team-7');
fs.mkdirSync(SHOTS, { recursive: true });
const MY_TEAM_PREFS = { showMyTeam: true, showPlanning: false, showStats: false, showBoard: false };
const SCENARIO = 'Joining adds you to this ticket’s watchers. Scenario Planner counts them as the Team’s size in team lane mode.';
const PLAIN = 'Joining adds you to this ticket’s watchers.';
const view = (page) => page.getByRole('region', { name: 'My Team' });
const strip = (page) => view(page).locator('.my-team-strip');
const joinButton = (page) => strip(page).locator('.my-team-join button.alerts-panel-toggle');
const shownLabel = (page) => joinButton(page).locator('.alerts-panel-toggle-label:not([aria-hidden="true"])');
const lane = (page) => strip(page).locator('.my-team-join-lane');
const held = () => { let release; const promise = new Promise((resolve) => { release = resolve; }); return { promise, release }; };
const writes = (calls) => calls.filter((call) => call.path === '/api/my-team/join');
const shot = (page, name) => strip(page).screenshot({ path: path.join(SHOTS, `join-${name}.png`), animations: 'disabled' });

// `state.eligible` drives both the `teams` row and the `roster` body, so a re-read after a write shows the new truth.
function installOptions(state, over = {}) {
    return {
        prefs: MY_TEAM_PREFS,
        teams: (url) => ({ status: 200, body: teamsBody({ teamIds: GROUPS.find((group) => group.id === url.searchParams.get('group')).teamIds, joinEligibleIds: state.eligible ? ['team-a1', 'team-a2'] : [], scenarioUncounted: state.combined ? ['team-a2'] : [] }) }),
        roster: (url) => ({ status: 200, body: rosterBody({ sprint: url.searchParams.get('sprint'), joinEligible: state.eligible }) }),
        ...over,
    };
}

async function open(page, state, over = {}) {
    const calls = await installMyTeamFixture(page, installOptions(state, over));
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'domcontentloaded' });
    await expect(engMode(page, 'My Team')).toHaveAttribute('aria-checked', 'true');
    return calls;
}

const frame = (page) => page.evaluate(() => {
    const tenth = (value) => Math.round(value * 10) / 10;
    const box = (node) => { if (!node) return null; const r = node.getBoundingClientRect(); return { left: tenth(r.left), right: tenth(r.right), top: tenth(r.top), bottom: tenth(r.bottom), width: tenth(r.width), height: tenth(r.height) }; };
    return {
        strip: box(document.querySelector('.my-team-strip')),
        people: [...document.querySelectorAll('.my-team-strip .my-team-person')].map(box),
        ticket: box(document.querySelector('.my-team-ticket-link')),
        period: box(document.querySelector('.my-team-strip-period')),
        button: box(document.querySelector('.my-team-join button')),
        lane: box(document.querySelector('.my-team-join-lane')),
        laneClipped: (() => { const node = document.querySelector('.my-team-join-lane'); return node ? node.scrollHeight > node.clientHeight + 1 || node.scrollWidth > node.clientWidth + 1 : null; })(),
        below: box(document.querySelector('.my-team-capacity')),
    };
});

test('Join shows only while the roster response carries joinEligible, with the Scenario sentence only where it holds', async ({ page }) => {
    const state = { eligible: true, combined: false };
    await open(page, state);
    await expect(shownLabel(page)).toHaveText('Join team');
    await expect(lane(page)).toHaveText(SCENARIO);
    await settle(page);
    await shot(page, 'eligible');
    const classes = await joinButton(page).getAttribute('class');
    expect(classes).toContain('alerts-panel-toggle');
});

test('Join on a combined-Team ticket shows only the watchers sentence', async ({ page }) => {
    await open(page, { eligible: true, combined: true });
    await expect(joinButton(page)).toBeVisible();
    await expect(lane(page)).toHaveText(PLAIN);
    await shot(page, 'eligible-plain');
});

test('Join is hidden when the roster is not joinEligible (a role, a past Sprint, no ticket, duplicates)', async ({ page }) => {
    await open(page, { eligible: false });
    await expect(strip(page).locator('.my-team-strip-members')).toBeVisible();
    await expect(strip(page).locator('.my-team-join')).toHaveCount(0);
});

test('one click sends one POST with exactly group, team and sprint; the button is disabled while pending; a confirmed join re-reads teams then roster with refresh=true', async ({ page }) => {
    const state = { eligible: true };
    const gate = held();
    const calls = await open(page, state, { join: async () => { await gate.promise; state.eligible = false; return { status: 200, body: { status: 'joined', role: 'member' } }; } });
    await expect(joinButton(page)).toBeEnabled();
    const before = { teams: myTeamCalls(calls, 'teams').length, roster: myTeamCalls(calls, 'roster').length };
    await joinButton(page).click();
    await expect(joinButton(page)).toBeDisabled();
    await expect(shownLabel(page)).toHaveText('Joining…');
    await expect(lane(page)).toHaveText('Waiting for Jira to confirm.');
    await joinButton(page).click({ force: true }).catch(() => {});
    await settle(page);
    await shot(page, 'pending');
    gate.release();
    await expect(strip(page).locator('.my-team-join')).toHaveCount(0);
    expect(writes(calls)).toHaveLength(1);
    expect(writes(calls)[0].method).toBe('POST');
    expect(writes(calls)[0].body).toEqual({ group: 'grp-a', team: 'team-a2', sprint: '2026Q4' });
    const reads = calls.slice(calls.indexOf(writes(calls)[0]) + 1).filter((call) => call.path.startsWith('/api/my-team/') && call.method === 'GET');
    expect(reads.map((call) => [call.path, call.params.refresh])).toEqual([['/api/my-team/teams', 'true'], ['/api/my-team/roster', 'true']]);
    expect(myTeamCalls(calls, 'teams').length).toBe(before.teams + 1);
    expect(myTeamCalls(calls, 'roster').length).toBe(before.roster + 1);
});

test('a refusal from Jira shows inline under the button, the button stays and nothing else moves', async ({ page }) => {
    const state = { eligible: true };
    const calls = await open(page, state, { join: () => ({ status: 403, body: { error: 'not_permitted_by_jira' } }) });
    await expect(joinButton(page)).toBeEnabled();
    await settle(page);
    const rest = await frame(page);
    await joinButton(page).click();
    await expect(lane(page)).toHaveText('Jira did not allow you to watch this ticket. Nothing was changed.');
    await expect(joinButton(page)).toBeEnabled();
    await expect(lane(page)).toHaveAttribute('role', 'alert');
    await settle(page);
    const after = await frame(page);
    expect(after.strip, 'the strip keeps its box').toEqual(rest.strip);
    expect(after.people, 'the people chips do not move').toEqual(rest.people);
    expect(after.ticket).toEqual(rest.ticket);
    expect(after.button).toEqual(rest.button);
    expect(after.lane.top).toBe(rest.lane.top);
    expect(after.below, 'the Capacity block below does not move').toEqual(rest.below);
    expect(after.laneClipped).toBe(false);
    for (const person of after.people) expect(after.lane.top >= person.bottom || after.lane.left >= person.right || after.lane.right <= person.left, 'the lane never overlaps a person chip').toBe(true);
    expect(await strip(page).locator('.my-team-person-name').evaluateAll((nodes) => nodes.map((node) => node.scrollWidth > node.clientWidth + 1)), 'no name is clipped by the Join slot').toEqual([false, false]);
    expect(await lane(page).evaluate((node) => getComputedStyle(node).color)).toBe('rgb(212, 56, 13)');
    await shot(page, 'refused');
    // A refusal wrote nothing and re-reads nothing.
    expect(writes(calls)).toHaveLength(1);
    expect(myTeamCalls(calls, 'teams')).toHaveLength(1);
});

test('the eligible, pending and refused states keep the strip height', async ({ page }) => {
    const gate = held();
    await open(page, { eligible: true }, { join: async () => { await gate.promise; return { status: 429, body: { error: 'join_rate_limited' }, headers: { 'Retry-After': '8' } }; } });
    await expect(joinButton(page)).toBeEnabled();
    await settle(page);
    const eligible = await frame(page);
    await joinButton(page).click();
    await expect(joinButton(page)).toBeDisabled();
    expect((await frame(page)).strip.height).toBe(eligible.strip.height);
    gate.release();
    await expect(lane(page)).toContainText('Too many requests. Jira asks you to wait 8 s.');
    expect((await frame(page)).strip.height).toBe(eligible.strip.height);
});

test('an eligibility refusal hides the button and Recheck re-reads teams then roster with refresh=true', async ({ page }) => {
    const state = { eligible: true };
    const calls = await open(page, state, { join: () => { state.eligible = false; return { status: 409, body: { error: 'stale_ticket' } }; } });
    await joinButton(page).click();
    await expect(joinButton(page)).toHaveCount(0);
    await expect(lane(page)).toContainText('This ticket changed.');
    await settle(page);
    await shot(page, 'refused-stale');
    const base = calls.length;
    await lane(page).getByRole('button', { name: 'Recheck' }).click();
    await expect(strip(page).locator('.my-team-join')).toHaveCount(0);
    const reads = calls.slice(base).filter((call) => call.path.startsWith('/api/my-team/') && call.method === 'GET');
    expect(reads.map((call) => [call.path, call.params.refresh])).toEqual([['/api/my-team/teams', 'true'], ['/api/my-team/roster', 'true']]);
    expect(writes(calls)).toHaveLength(1);
});

test('an unknown outcome disables Join until the roles are re-read, then offers it again when still eligible', async ({ page }) => {
    const state = { eligible: true };
    const reread = held();
    let wrote = false;
    const calls = await open(page, state, {
        join: () => { wrote = true; return { status: 503, body: { error: 'join_outcome_unknown' } }; },
        roster: async (url) => { if (wrote) await reread.promise; return { status: 200, body: rosterBody({ sprint: url.searchParams.get('sprint'), joinEligible: state.eligible }) }; },
    });
    await joinButton(page).click();
    await expect(lane(page)).toContainText('Jira did not confirm the change. Checking your role before Join is offered again.');
    await expect(joinButton(page)).toBeDisabled();
    await settle(page);
    await shot(page, 'unknown');
    // The post-write re-read replaces the roster the click was made on; the roster still says eligible, so Join returns.
    reread.release();
    await expect(lane(page)).toHaveText(SCENARIO);
    await expect(joinButton(page)).toBeEnabled();
    const reads = calls.slice(calls.indexOf(writes(calls)[0]) + 1).filter((call) => call.path.startsWith('/api/my-team/') && call.method === 'GET');
    expect(reads.map((call) => [call.path, call.params.refresh])).toEqual([['/api/my-team/teams', 'true'], ['/api/my-team/roster', 'true']]);
    expect(writes(calls)).toHaveLength(1);
});

test('a dropped connection on the write is an unknown outcome, never a refusal', async ({ page }) => {
    const state = { eligible: true };
    const calls = await open(page, state, { join: () => ({ abort: true }) });
    await joinButton(page).click();
    await expect.poll(() => myTeamCalls(calls, 'roster').length).toBeGreaterThan(1);
    await expect(lane(page)).toHaveText(SCENARIO);
    expect(writes(calls)).toHaveLength(1);
});

test('a terminal 401 locks the app and the write is not replayed', async ({ page }) => {
    const calls = await open(page, { eligible: true }, { join: () => ({ status: 401, body: { error: 'auth_required' } }) });
    await joinButton(page).click();
    await expect.poll(() => page.evaluate(() => window.__JEP_AUTH_REQUIRED__?.locked)).toBe(true);
    await page.waitForTimeout(150);
    expect(writes(calls)).toHaveLength(1);
});

test('switching Team while a join is pending discards its state for the new Team and still re-reads', async ({ page }) => {
    const state = { eligible: true };
    const gate = held();
    const calls = await open(page, state, { join: async () => { await gate.promise; return { status: 200, body: { status: 'joined', role: 'member' } }; } });
    await joinButton(page).click();
    await expect(joinButton(page)).toBeDisabled();
    await page.locator('.view-selector .team-dropdown-toggle').click();
    await page.locator('.view-selector .team-dropdown-panel label.team-dropdown-option', { hasText: 'Team Beta' }).click();
    await expect(joinButton(page)).toBeEnabled();
    await expect(shownLabel(page)).toHaveText('Join team');
    expect(writes(calls)).toHaveLength(1);
    const base = myTeamCalls(calls, 'teams').length;
    gate.release();
    await expect.poll(() => myTeamCalls(calls, 'teams').length).toBeGreaterThan(base);
    expect(writes(calls)).toHaveLength(1);
});

test('settled hover on Join draws the shared feedback without moving it; disabled shows none', async ({ page }) => {
    const gate = held();
    await open(page, { eligible: true }, { join: async () => { await gate.promise; return { status: 403, body: { error: 'not_permitted_by_jira' } }; } });
    const look = () => joinButton(page).evaluate((node) => { const style = getComputedStyle(node); const r = node.getBoundingClientRect(); return { shadow: style.boxShadow, transform: style.transform, left: r.left, top: r.top, width: r.width, height: r.height, opacity: style.opacity }; });
    await page.mouse.move(2, 2);
    await settle(page);
    const rest = await look();
    await joinButton(page).hover();
    await settle(page);
    const hovered = await look();
    expect(hovered.shadow).not.toBe(rest.shadow);
    expect(hovered.transform).toBe(rest.transform);
    expect([hovered.left, hovered.top, hovered.width, hovered.height]).toEqual([rest.left, rest.top, rest.width, rest.height]);
    await joinButton(page).click();
    await expect(joinButton(page)).toBeDisabled();
    await page.mouse.move(2, 2);
    await joinButton(page).hover({ force: true });
    await settle(page);
    const disabled = await look();
    expect(disabled.opacity).toBe('0.55');
    expect(disabled.shadow).not.toBe(hovered.shadow);
    gate.release();
});

test('Join sends one my_team_action event per terminal outcome with enum tokens only', async ({ page }) => {
    const state = { eligible: true };
    await open(page, state, { analytics: true, join: () => ({ status: 403, body: { error: 'not_permitted_by_jira' } }) });
    // Every pushed parameter that holds a value (the DLV clearing keys are undefined): exactly the fixed builder's tokens.
    const events = () => page.evaluate(() => (window.dataLayer || []).filter((entry) => entry?.event_name === 'my_team_action')
        .map((entry) => Object.fromEntries(Object.entries(entry).filter(([key, value]) => value !== undefined && value !== null && !['gtm.uniqueEventId'].includes(key)))));
    await joinButton(page).click();
    await expect.poll(events).toEqual([{ event: 'userevent', trigger: 'userevent', event_type: 'event', event_name: 'my_team_action', feature_name: 'my_team', workflow_action: 'join', result: 'refused' }]);
});

test('a confirmed join says so until the re-read shows the new role, then the Join slot is gone', async ({ page }) => {
    const state = { eligible: true };
    const reread = held();
    let wrote = false;
    await open(page, state, {
        join: () => { wrote = true; state.eligible = false; return { status: 200, body: { status: 'joined', role: 'member' } }; },
        roster: async (url) => { if (wrote) await reread.promise; return { status: 200, body: rosterBody({ sprint: url.searchParams.get('sprint'), joinEligible: state.eligible }) }; },
    });
    await joinButton(page).click();
    await expect(lane(page)).toHaveText('You joined this Team.');
    await expect(joinButton(page)).toHaveCount(0);
    await settle(page);
    await shot(page, 'joined');
    reread.release();
    await expect(strip(page).locator('.my-team-join')).toHaveCount(0);
});
