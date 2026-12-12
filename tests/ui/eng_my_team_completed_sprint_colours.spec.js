// #311: a completed Sprint's Capacity bars colour their segments by outcome (Done green, Incomplete amber, Killed grey);
// current and future Sprints keep their colours. Synthetic data only; every request is stubbed by the shared My Team fixture.
const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { appBaseUrl, installMyTeamFixture, rosterBody, rosterPerson, teamsBody, tasksBody } = require('./my_team_fixture');

const MY_TEAM_PREFS = { showMyTeam: true, showPlanning: false, showStats: false, showBoard: false };
const SHOTS = path.join(__dirname, '..', '..', 'tmp', 'my-team-completed-colours');
fs.mkdirSync(SHOTS, { recursive: true });
const panel = (page) => page.locator('.my-team-capacity');
const A = rosterPerson('a', 'Person A');
const issue = (key, status, sp, assignee) => ({ key, fields: { summary: `Summary ${key}`, status: { name: status }, customfield_10004: sp, assignee: assignee ? { accountId: assignee.accountId, displayName: assignee.displayName } : null } });
// Team: Done 5, Incomplete 3, In progress 2, Left 1, Killed 4 (Person A holds one of each outcome but Left).
const ISSUES = [
    issue('TA-1', 'Done', 5, A), issue('TA-2', 'Incomplete', 3, A), issue('TA-3', 'In Progress', 2, A), issue('TA-4', 'Killed', 4, A), issue('TA-5', 'To Do', 1, null),
];
const RGB = { done: 'rgb(82, 196, 26)', incomplete: 'rgb(250, 140, 22)', killed: 'rgb(140, 140, 140)', inProgress: 'rgb(47, 128, 237)', left: 'rgb(170, 180, 200)' };

async function open(page, activeSprint) {
    await installMyTeamFixture(page, {
        prefs: MY_TEAM_PREFS,
        tasks: () => ({ status: 200, body: tasksBody({ issues: ISSUES }) }),
        roster: (url) => ({ status: 200, body: rosterBody({ sprint: url.searchParams.get('sprint'), capacity: 20, watchers: [A] }) }),
        teams: () => ({ status: 200, body: teamsBody({ teamIds: ['team-a1', 'team-a2', 'team-a3'], activeSprint }) }),
    });
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'domcontentloaded' });
    await expect(panel(page).locator('.my-team-people-row--team .story-subtasks-progress-segment').first()).toBeVisible();
}
const colours = (locator) => locator.evaluateAll((nodes) => nodes.map((node) => getComputedStyle(node).backgroundColor));
const classes = (locator) => locator.evaluateAll((nodes) => nodes.map((node) => node.className.replace('story-subtasks-progress-segment', '').trim()));

test('a completed Sprint colours the team bar by outcome', async ({ page }) => {
    await open(page, '2027Q1');
    const segments = panel(page).locator('.my-team-people-row--team .story-subtasks-progress-segment');
    await expect(segments).toHaveText(['5', '3', '2', '', '4']);
    expect(await classes(segments)).toEqual(['story-subtasks-progress-done', 'story-subtasks-progress-incomplete', 'story-subtasks-progress-in-progress', 'story-subtasks-progress-left', 'story-subtasks-progress-killed']);
    expect(await colours(segments)).toEqual([RGB.done, RGB.incomplete, RGB.inProgress, RGB.left, RGB.killed]);
    // Killed is drawn but is not part of the capacity total: 11 assigned of 20.
    await expect(panel(page).locator('.my-team-people-row--team .my-team-capacity-total')).toHaveText(/^11 \/ 20\s*9 SP free$/);
});

test('a completed Sprint colours a person bar by outcome and the readout names each outcome', async ({ page }) => {
    await open(page, '2027Q1');
    const row = panel(page).locator('.my-team-people-row[data-account-id="acc-a"]');
    const segments = row.locator('.story-subtasks-progress-segment');
    expect(await colours(segments)).toEqual([RGB.done, RGB.incomplete, RGB.inProgress, RGB.killed]);
    // The right end of the last segment keeps its round cap and every later segment keeps its white 1px separator.
    const geometry = await segments.evaluateAll((nodes) => nodes.map((node) => { const style = getComputedStyle(node); return { cap: style.borderTopRightRadius, sep: style.borderLeftWidth + ' ' + style.borderLeftColor }; }));
    expect(geometry[geometry.length - 1].cap).not.toBe('0px');
    expect(geometry.slice(1).every((entry) => entry.sep === '1px rgb(255, 255, 255)')).toBe(true);
    await row.locator('.story-subtasks-progress').hover();
    const readout = page.locator('.my-team-readout');
    await expect(readout).toContainText('Done 5');
    await expect(readout).toContainText('Incomplete 3 · Killed 4');
    expect(await page.locator('.my-team-capacity-bar[title], .my-team-capacity-bar [title]').count()).toBe(0);
    await page.mouse.move(0, 0);
    await panel(page).locator('.my-team-people-row--team .story-subtasks-progress').hover();
    await expect(page.locator('.my-team-readout')).toContainText('Incomplete 3 · Killed 4');
    await page.mouse.move(0, 0);
    await page.addStyleTag({ content: '*{animation:none!important;transition:none!important}' });
    await panel(page).screenshot({ path: path.join(SHOTS, 'completed.png'), animations: 'disabled' });
});

test('current and future Sprints keep their colours and draw no outcome segments', async ({ page }) => {
    await open(page, '2026Q4');
    let team = panel(page).locator('.my-team-people-row--team .story-subtasks-progress-segment');
    expect(await classes(team)).toEqual(['story-subtasks-progress-done', 'story-subtasks-progress-in-progress', 'story-subtasks-progress-left']);
    expect(await colours(team)).toEqual([RGB.done, RGB.inProgress, RGB.left]);
    await expect(team).toHaveText(['8', '2', '']);
    await expect(panel(page).locator('.story-subtasks-progress-incomplete, .story-subtasks-progress-killed')).toHaveCount(0);
});

test('a future Sprint keeps the taken and rest colours', async ({ page }) => {
    await open(page, '2026Q3');
    const team = panel(page).locator('.my-team-people-row--team .story-subtasks-progress-segment');
    expect(await colours(team)).toEqual([RGB.inProgress, RGB.left]);
    await expect(panel(page).locator('.story-subtasks-progress-incomplete, .story-subtasks-progress-killed')).toHaveCount(0);
});
