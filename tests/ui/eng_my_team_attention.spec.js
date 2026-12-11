// #311 Task 5: the My Team attention list (spec sections 6, 7, 12 and 16; approved mock 04-attention). The DELIVERY fixture
// opens the attention gate; every request is stubbed and every value is synthetic. Screenshots go to gitignored tmp/.
const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { appBaseUrl, SPRINTS, installMyTeamFixture, engMode, readinessBody, rosterBody, tasksBody, settle, GROUPS } = require('./my_team_fixture');

const MY_TEAM_PREFS = { showMyTeam: true, showPlanning: false, showStats: false, showBoard: false };
const SPRINTS_WITH_FUTURE = [...SPRINTS, { id: 42, name: '2027Q1', state: 'future', startDate: '2027-01-01' }];
const SHOTS = path.join(__dirname, '..', '..', 'tmp', 'my-team-5');
fs.mkdirSync(SHOTS, { recursive: true });

const view = (page) => page.getByRole('region', { name: 'My Team' });
const block = (page) => page.locator('.my-team-attention');
const rows = (page) => block(page).locator('.alert-story');
const toggle = (page) => block(page).locator('.my-team-attention-more .alerts-panel-toggle');
const refresh = (page) => page.getByRole('button', { name: 'Refresh tasks and sprints from Jira' });
const readinessCalls = (calls) => calls.filter((call) => call.path === '/api/eng/story-readiness');
const shot = async (page, name) => { await settle(page); await block(page).screenshot({ path: path.join(SHOTS, `att-${name}.png`), animations: 'disabled' }); };

const sprintOf = (id) => SPRINTS_WITH_FUTURE.find((sprint) => sprint.id === id);
// A Team Alpha leaf in the given Sprint (fields shaped like the task route's, synthetic values only).
const leaf = (key, status, points, { sprintId = 41, teamId = 'team-a2', assignee = { accountId: 'acc-c', displayName: 'Person C' } } = {}) => ({
    id: key, key,
    fields: {
        summary: `Summary ${key}`, status: { name: status }, priority: { name: 'Major' }, issuetype: { name: 'Story' }, assignee,
        updated: '2026-11-01T00:00:00.000+0000', customfield_10004: points, epicKey: 'ALP-100', parentSummary: 'Synthetic epic', projectKey: 'ALP',
        teamId, teamName: teamId === 'team-a2' ? 'Team Alpha' : 'Team Beta', sprint: [{ id: sprintId, name: sprintOf(sprintId).name, state: sprintOf(sprintId).state }],
    },
});
// Blocked ALP-11 and ALP-12 (the latter also missing Story Points), Missing Story Points ALP-13 and ALP-14, ALP-15 needs nothing.
const CURRENT = [leaf('ALP-11', 'Blocked', 2), leaf('ALP-12', 'Blocked', null), leaf('ALP-13', 'To Do', null), leaf('ALP-14', 'In Progress', null), leaf('ALP-15', 'To Do', 3)];
const FUTURE = [leaf('ALP-21', 'Blocked', 1, { sprintId: 42 })];
// Two Initiatives that name Team Alpha as missing sprint-ready work (the Department snapshot; a Team switch re-filters it).
const initiative = (key, teamId = 'team-a2') => ({
    key, id: `9${key.replace(/\D/g, '')}`, summary: `Initiative ${key}`, projectKey: 'INI', assignee: { accountId: 'acc-a', displayName: 'Person A' },
    missingTeams: [{ id: teamId, name: teamId === 'team-a2' ? 'Team Alpha' : 'Team Beta', reason: 'no_stories' }],
});
const INITIATIVES = [initiative('INI-1'), initiative('INI-2')];

// One responder for the cohort and Catch Up's own task read: the cohort carries one Team id; Catch Up reads product and tech.
function taskReplies(bySprint, { catchUpDelay = null } = {}) {
    return async (url) => {
        const issues = bySprint[url.searchParams.get('sprint')] || [];
        const teamIds = url.searchParams.get('teamIds') || '';
        if (teamIds && !teamIds.includes(',')) return { status: 200, body: tasksBody({ issues: issues.filter((issue) => issue.fields.teamId === teamIds) }) };
        if (catchUpDelay) await catchUpDelay;
        if (url.searchParams.get('project') === 'tech' || url.searchParams.get('purpose')) return { status: 200, body: tasksBody() };
        return { status: 200, body: { ...tasksBody({ issues }), epics: { 'ALP-100': { key: 'ALP-100', summary: 'Synthetic epic', status: { name: 'In Progress' } } } } };
    };
}

async function open(page, {
    issues = { 41: CURRENT, 42: FUTURE }, epics = INITIATIVES, readiness, capacity = 10, prefs = {}, delivery = true, catchUpDelay = null, ...rest
} = {}) {
    const calls = await installMyTeamFixture(page, {
        prefs: { ...MY_TEAM_PREFS, ...prefs }, delivery, sprints: SPRINTS_WITH_FUTURE, tasks: taskReplies(issues, { catchUpDelay }),
        readiness: readiness || ((url) => ({ status: 200, body: readinessBody(url, epics) })),
        roster: (url) => ({ status: 200, body: rosterBody({ sprint: url.searchParams.get('sprint'), capacity }) }),
        ...rest,
    });
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'domcontentloaded' });
    return calls;
}
async function pickSprint(page, name) {
    await page.locator('.view-selector .sprint-selector-control .sprint-dropdown-toggle').click();
    await page.locator('.view-selector .sprint-selector-control .sprint-dropdown-option', { hasText: name }).click();
}

test('the list leads with role headings, names the Sprint, shows four rows and a Show more toggle that expands and collapses', async ({ page }) => {
    await open(page);
    await expect(block(page)).toHaveAttribute('aria-label', 'Needs your attention · 2026Q4');
    await expect(block(page).locator('.alerts-panel-summary-pill.total')).toHaveText('6');
    await expect(block(page).locator('.my-team-attention-title')).toHaveText('items need attention in 2026Q4');
    await expect(rows(page)).toHaveCount(4);
    await expect(block(page).locator('.alert-section-title')).toHaveText(['Decide · Epics required', 'Coordinate · Blocked']);
    await expect(rows(page).locator('.alert-story-link .epic-key')).toHaveText(['INI-1', 'INI-2', 'ALP-11', 'ALP-12']);
    // Headings carry the verb; rows carry none (no "Fix", "Decide" or "Coordinate" inside a row title).
    for (const title of await rows(page).locator('.alert-story-link').allTextContents()) expect(title).not.toMatch(/^(Decide|Coordinate|Fill info|Fix)\b/);
    await expect(rows(page).nth(3).locator('.alert-story-note')).toHaveText('Also missing Story Points');
    await expect(toggle(page)).toHaveText('Show 2 more ▾');
    await expect(toggle(page)).toHaveAttribute('aria-expanded', 'false');
    await shot(page, 'collapsed');
    await toggle(page).click();
    await expect(toggle(page)).toHaveText('Show less ▴');
    await expect(rows(page)).toHaveCount(6);
    await expect(block(page).locator('.alert-section-title')).toHaveText(['Decide · Epics required', 'Coordinate · Blocked', 'Fill info · Missing Story Points']);
    await shot(page, 'expanded');
    await toggle(page).click();
    await expect(rows(page)).toHaveCount(4);
});

test('a lead reads "items need your attention"; the expansion is kept while a Refresh re-reads', async ({ page }) => {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    let hold = false;
    const calls = await open(page, {
        roster: (url) => ({ status: 200, body: rosterBody({ sprint: url.searchParams.get('sprint'), viewerAccountId: 'acc-a' }) }),
        readiness: async (url) => { if (hold) await gate; return { status: 200, body: readinessBody(url, INITIATIVES) }; },
    });
    await expect(block(page).locator('.my-team-attention-title')).toHaveText('items need your attention in 2026Q4');
    await toggle(page).click();
    await expect(rows(page)).toHaveCount(6);
    hold = true;
    const before = readinessCalls(calls).length;
    await refresh(page).click();
    // The forced re-read is actually in flight (held by the stub) while the rows and the expansion are checked.
    await expect.poll(() => readinessCalls(calls).length).toBe(before + 1);
    expect(readinessCalls(calls).at(-1).params.refresh).toBe('true');
    await expect(block(page).locator('.my-team-attention-held'), 'the held copy names its time while the re-read is pending').toContainText(/Last updated \d{2}:\d{2}/);
    await expect(rows(page), 'the held rows and the expansion stay while readiness re-reads').toHaveCount(6);
    await expect(toggle(page)).toHaveText('Show less ▴');
    release();
    await expect(rows(page)).toHaveCount(6);
});

test('nothing to do says so with the check time; a previous Sprint shows no block; the Legacy structure says not available', async ({ page }) => {
    const calls = await open(page, { issues: { 41: [leaf('ALP-15', 'To Do', 3)], 42: [] }, epics: [] });
    await expect(block(page)).toContainText(/^Nothing needs your attention in 2026Q4 Checked \d{2}:\d{2}\.$/);
    await shot(page, 'empty');
    await pickSprint(page, '2026Q3');
    await expect(view(page).locator('.my-team-capacity')).toBeVisible();
    await page.waitForTimeout(400);
    await expect(block(page)).toHaveCount(0);
    await view(page).screenshot({ path: path.join(SHOTS, 'att-previous.png'), animations: 'disabled' });
    expect(readinessCalls(calls)).toHaveLength(1);
});

test('the Legacy structure shows "Not available for this Sprint" and reads no readiness', async ({ page }) => {
    const calls = await open(page, { delivery: false });
    await expect(block(page)).toContainText('Not available for this Sprint');
    await shot(page, 'legacy');
    expect(readinessCalls(calls)).toEqual([]);
});

test('a cold readiness failure leaves Epics required unavailable with Retry beside the healthy Blocked rows, never a false empty', async ({ page }) => {
    let fail = true;
    await open(page, { readiness: (url) => (fail ? { status: 502, body: { error: 'upstream' } } : { status: 200, body: readinessBody(url, INITIATIVES) }) });
    const note = block(page).locator('.my-team-attention-note');
    await expect(note).toContainText('Epics required unavailable');
    await expect(rows(page).locator('.alert-story-link .epic-key')).toHaveText(['ALP-11', 'ALP-12', 'ALP-13', 'ALP-14']);
    await expect(block(page)).not.toContainText('Nothing needs your attention');
    await shot(page, 'failed');
    fail = false;
    await note.getByRole('button', { name: 'Retry' }).click();
    await expect(note).toHaveCount(0);
    await expect(rows(page).locator('.alert-story-link .epic-key').first()).toHaveText('INI-1');
});

test('a same-scope Refresh that fails keeps the held rows with "Last updated" and Retry', async ({ page }) => {
    let fail = false;
    await open(page, { readiness: (url) => (fail ? { status: 502, body: { error: 'upstream' } } : { status: 200, body: readinessBody(url, INITIATIVES) }) });
    await expect(rows(page).first().locator('.epic-key')).toHaveText('INI-1');
    fail = true;
    await refresh(page).click();
    const held = block(page).locator('.my-team-attention-held');
    await expect(held).toContainText(/Last updated \d{2}:\d{2}/);
    await expect(held.getByRole('button', { name: 'Retry' })).toBeVisible();
    await expect(rows(page).locator('.epic-key').first(), 'held rows stay').toHaveText('INI-1');
    await shot(page, 'held');
});

test('a Refresh answered 403 shows the access note for Epics required alone; the other categories stay', async ({ page }) => {
    let deny = false;
    await open(page, {
        readiness: (url) => (deny ? { status: 403, body: { error: 'missing_project_access', recoveryUrl: 'https://jira.example/secure/RequestAccess' } } : { status: 200, body: readinessBody(url, INITIATIVES) }),
    });
    await expect(rows(page).first().locator('.epic-key')).toHaveText('INI-1');
    deny = true;
    await refresh(page).click();
    const note = block(page).locator('.my-team-attention-note');
    await expect(note).toContainText('Jira project access could not be confirmed.');
    await expect(rows(page).locator('.epic-key')).toHaveText(['ALP-11', 'ALP-12', 'ALP-13', 'ALP-14']);
});

test('current and future Sprints list disjoint cohorts; an item resolved in Jira disappears on Refresh', async ({ page }) => {
    const bySprint = { 41: CURRENT, 42: FUTURE };
    await open(page, { issues: bySprint, epics: [] });
    await expect(rows(page).locator('.epic-key')).toHaveText(['ALP-11', 'ALP-12', 'ALP-13', 'ALP-14']);
    await pickSprint(page, '2027Q1');
    await expect(block(page)).toHaveAttribute('aria-label', 'Needs your attention · 2027Q1');
    await expect(rows(page).locator('.epic-key')).toHaveText(['ALP-21']);
    await pickSprint(page, '2026Q4');
    await expect(rows(page).locator('.epic-key')).toHaveText(['ALP-11', 'ALP-12', 'ALP-13', 'ALP-14']);
    bySprint[41] = CURRENT.filter((issue) => issue.key !== 'ALP-11');
    await refresh(page).click();
    await expect(rows(page).locator('.epic-key')).toHaveText(['ALP-12', 'ALP-13', 'ALP-14']);
});

// Dismissal uses the existing in-memory lists: the issue-key list is part of the per-group snapshot a group switch restores;
// the composite list (Epics required, Set team capacity) clears on a scope change exactly as Catch Up's Stories required does.
test('a dismissal is shared with Catch Up and restored with the group snapshot; Epics required rows dismiss by their composite id', async ({ page }) => {
    await open(page);
    await rows(page).filter({ hasText: 'ALP-11' }).getByRole('button', { name: 'Dismiss ALP-11' }).click();
    await rows(page).filter({ hasText: 'INI-1' }).getByRole('button', { name: /^Dismiss INI-1/ }).click();
    await expect(rows(page).locator('.epic-key')).toHaveText(['INI-2', 'ALP-12', 'ALP-13', 'ALP-14']);
    await engMode(page, 'Catch Up').click();
    await expect(page.locator('.task-item[data-task-key="ALP-12"]').first()).toBeVisible({ timeout: 10000 });
    await expect(page.locator('.alert-story', { hasText: 'ALP-12' }).first(), 'Catch Up lists the other Blocked Story').toBeVisible();
    await expect(page.locator('.alert-story', { hasText: 'ALP-11' }), 'Catch Up shares the dismissal').toHaveCount(0);
    for (const name of ['Department Two', 'Department One']) {
        await page.locator('.view-selector .group-dropdown-toggle').click();
        await page.locator('.view-selector .group-dropdown-option', { hasText: name }).click();
        await expect(page.locator('.view-selector .group-dropdown-toggle')).toContainText(name);
    }
    await engMode(page, 'My Team').click();
    await expect(rows(page).first().locator('.epic-key')).toHaveText('INI-1');
    await expect(rows(page).filter({ hasText: 'ALP-11' }), 'the issue-key dismissal is restored with the group snapshot').toHaveCount(0);
});

test('Blocked opens in Catch Up after a delayed load, clears the facets to neutral and keeps the saved multi-Team selection', async ({ page }) => {
    let release;
    const catchUpDelay = new Promise((resolve) => { release = resolve; });
    await open(page, { catchUpDelay, prefs: { selectedTeams: ['team-a2', 'team-a1'], engStatusFilter: { only: ['To Do'] } } });
    await rows(page).filter({ hasText: 'ALP-11' }).getByRole('button', { name: 'Open in Catch Up →' }).click();
    await expect(engMode(page, 'Catch Up')).toHaveAttribute('aria-checked', 'true');
    await page.waitForTimeout(600);
    release();
    const card = page.locator('.task-item[data-task-key="ALP-11"]').first();
    await expect(card, 'the Blocked Story shows although the saved status filter was To Do').toBeVisible({ timeout: 10000 });
    await expect(page.locator('.view-selector .team-dropdown-selection-label')).toHaveText('2 Teams');
    const prefs = await page.evaluate(() => JSON.parse(window.localStorage.getItem('jira_dashboard_ui_prefs_v1')));
    expect(prefs.selectedTeams).toEqual(['team-a2', 'team-a1']);
    expect(prefs.engStatusFilter ?? null, 'a truly neutral status facet').toBeNull();
});

test('Missing Story Points opens the Story in Catch Up with its Story Points input focused', async ({ page }) => {
    await open(page);
    await toggle(page).click();
    await rows(page).filter({ hasText: 'ALP-13' }).getByRole('button', { name: 'Open in Catch Up →' }).click();
    await expect(engMode(page, 'Catch Up')).toHaveAttribute('aria-checked', 'true');
    const card = page.locator('.task-item[data-task-key="ALP-13"]').first();
    await expect(card).toBeVisible({ timeout: 10000 });
    await expect.poll(() => page.evaluate(() => Boolean(document.activeElement?.closest('.task-item[data-task-key="ALP-13"]')))).toBe(true);
});

test('Set team capacity focuses the My Team number editor; a typed number saves and the item clears on acknowledgement', async ({ page }) => {
    const calls = await open(page, { capacity: null, epics: [], issues: { 41: [leaf('ALP-15', 'To Do', 3)], 42: [] } });
    const item = rows(page).filter({ hasText: 'Team Alpha has no capacity for 2026Q4' });
    await expect(block(page).locator('.alert-section-title')).toHaveText(['Decide · Set team capacity']);
    await expect(item.locator('.alert-story-note')).toHaveText('TKT-101 has no capacity value');
    await item.getByRole('button', { name: 'Set capacity →' }).click();
    const input = page.locator('.my-team-capacity-editor .team-capacity-input');
    await expect(input).toBeFocused();
    // An editor that is already open (focus moved away) is focused again through its ref, not a page-wide selector.
    await item.getByRole('button', { name: 'Set capacity →' }).focus();
    await item.getByRole('button', { name: 'Set capacity →' }).click();
    await expect(input).toBeFocused();
    await input.fill('8');
    await input.press('Enter');
    await expect(block(page)).toContainText('Nothing needs your attention in 2026Q4');
    const saves = calls.filter((call) => /assignee-capacity$/.test(call.path) && call.method !== 'GET');
    expect(saves).toHaveLength(1);
    expect(saves[0].body).toMatchObject({ teamId: 'team-a2' });
});

// Settled hover per control kind (spec section 16): the box and label do not move, nothing transforms, no `transition: all`,
// and the label is not clipped.
async function hoverFrame(control) {
    return control.evaluate((node) => {
        const box = node.getBoundingClientRect();
        const style = getComputedStyle(node);
        return { box: [box.x, box.y, box.width, box.height].map((value) => Math.round(value * 10) / 10), transform: style.transform, transition: style.transitionProperty.split(',').map((property, index) => [property.trim(), style.transitionDuration.split(',')[index]?.trim() || style.transitionDuration.split(',')[0].trim()]), clipped: node.scrollWidth > node.clientWidth + 1, hovered: node.matches(':hover') };
    });
}
test('dismiss, toggle, row link and Retry keep a settled, unclipped, stationary hover', async ({ page }) => {
    await open(page, { issues: { 41: [...CURRENT, leaf('ALP-16', 'To Do', null)], 42: [] }, readiness: () => ({ status: 502, body: { error: 'upstream' } }) });
    await expect(block(page).locator('.my-team-attention-note')).toBeVisible();
    const controls = {
        dismiss: rows(page).first().locator('.alert-remove'),
        toggle: toggle(page),
        link: rows(page).first().locator('.alert-story-link'),
        retry: block(page).locator('.my-team-attention-note').getByRole('button', { name: 'Retry' }),
    };
    await expect(controls.dismiss).toHaveClass(/task-remove alert-remove/);
    await expect(controls.toggle).toHaveClass(/alerts-panel-toggle/);
    await expect(controls.retry).toHaveClass(/alert-action/);
    for (const [name, control] of Object.entries(controls)) {
        await page.mouse.move(1, 1);
        await page.waitForTimeout(350);
        const rest = await hoverFrame(control);
        await control.hover();
        await page.waitForTimeout(350);
        await settle(page);
        const hover = await hoverFrame(control);
        expect(hover.hovered, `${name} hovered`).toBe(true);
        expect(hover.box, `${name} stationary`).toEqual(rest.box);
        // The shared `.task-remove` rests on an identity matrix; hover must add no transform of its own.
        expect(hover.transform, `${name} no hover transform`).toBe(rest.transform);
        expect(['none', 'matrix(1, 0, 0, 1, 0, 0)'], `${name} identity transform`).toContain(hover.transform);
        // The computed default is `all 0s` (no transition); an animated `all` is the forbidden case.
        expect(hover.transition.filter(([property, duration]) => property === 'all' && duration !== '0s'), `${name} no transition: all`).toEqual([]);
        expect(hover.clipped, `${name} label not clipped`).toBe(false);
    }
    // The toggle keeps the shared single-row control height (no local override).
    const toggleBox = await controls.toggle.boundingBox();
    expect(toggleBox.height).toBeLessThan(40);
});

// I1: the "Show N more" toggle sends one select_content event on expand (bucketed count only) and nothing on collapse.
test('Show more sends one select_content event with bucketed parameters only; Show less sends nothing', async ({ page }) => {
    await open(page, { analytics: true });
    const events = () => page.evaluate(() => (window.dataLayer || []).filter((entry) => entry?.event === 'userevent' && entry?.content_type === 'my_team_attention')
        .map(({ event_name, content_type, content_id, feature_name, source_surface, result_count_bucket }) => ({ event_name, content_type, content_id, feature_name, source_surface, result_count_bucket })));
    await expect(toggle(page)).toHaveText('Show 2 more ▾');
    await toggle(page).click();
    await expect.poll(events).toEqual([{ event_name: 'select_content', content_type: 'my_team_attention', content_id: 'show_more', feature_name: 'my_team', source_surface: 'my_team', result_count_bucket: '1_5' }]);
    const entry = await page.evaluate(() => (window.dataLayer || []).find((item) => item?.content_type === 'my_team_attention'));
    expect(JSON.stringify(entry)).not.toMatch(/ALP-|INI-|Team Alpha|team-a2|grp-a/);
    await toggle(page).click();
    await page.waitForTimeout(150);
    expect(await events()).toHaveLength(1);
});

// I2: a Story Catch Up cannot show gets a plain Jira link, decided up front: the saved Teams leave the My Team Team out (R1
// keeps them), or Catch Up's loaded scope for this Sprint does not hold the Story.
test('Blocked and Missing Story Points open in Jira when the saved Teams leave the Team out', async ({ page }) => {
    await open(page, { prefs: { selectedTeams: ['team-a1'] } });
    await toggle(page).click();
    for (const key of ['ALP-11', 'ALP-13']) {
        const row = rows(page).filter({ hasText: key });
        await expect(row.getByRole('button', { name: 'Open in Catch Up →' })).toHaveCount(0);
        await expect(row.getByRole('link', { name: 'Open in Jira →' })).toHaveAttribute('href', `https://jira.example/browse/${key}`);
    }
});

test('a Story outside Catch Up\'s loaded scope opens in Jira; a Story Catch Up holds keeps the reveal', async ({ page }) => {
    // Catch Up loads first (all Teams) without ALP-12; My Team then knows Catch Up cannot show it.
    const catchUpIssues = CURRENT.filter((issue) => issue.key !== 'ALP-12');
    await installMyTeamFixture(page, {
        delivery: true, sprints: SPRINTS_WITH_FUTURE, readiness: (url) => ({ status: 200, body: readinessBody(url, []) }),
        tasks: async (url) => {
            const teamIds = url.searchParams.get('teamIds') || '';
            if (teamIds && !teamIds.includes(',')) return { status: 200, body: tasksBody({ issues: CURRENT }) };
            if (url.searchParams.get('project') === 'tech' || url.searchParams.get('purpose')) return { status: 200, body: tasksBody() };
            return { status: 200, body: { ...tasksBody({ issues: catchUpIssues }), epics: { 'ALP-100': { key: 'ALP-100', summary: 'Synthetic epic', status: { name: 'In Progress' } } } } };
        },
    });
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('.task-item[data-task-key="ALP-11"]').first()).toBeVisible({ timeout: 10000 });
    await engMode(page, 'My Team').click();
    await expect(rows(page).filter({ hasText: 'ALP-12' }).getByRole('link', { name: 'Open in Jira →' })).toBeVisible();
    await expect(rows(page).filter({ hasText: 'ALP-11' }).getByRole('button', { name: 'Open in Catch Up →' })).toBeVisible();
});

// I4: a Settings change of the Department's Teams changes the held key; the next readiness read fails 502, so no pre-change
// row renders and Epics required alone says it is unavailable, with Retry; the cohort rows stay.
test('a Settings Teams change followed by a failed readiness read shows only "Epics required unavailable" with Retry, no pre-change rows', async ({ page }) => {
    let fail = false;
    const calls = await open(page, { readiness: (url) => (fail ? { status: 502, body: { error: 'upstream' } } : { status: 200, body: readinessBody(url, INITIATIVES) }) });
    const groups = { version: 1, configRevision: 1, source: 'workspace_db', defaultGroupId: 'grp-a', groups: GROUPS.map((group) => ({ ...group, teamIds: [...group.teamIds] })) };
    await page.route('**/api/groups-config**', async (route) => {
        const request = route.request();
        if (request.method() === 'POST') {
            const body = request.postDataJSON() || {};
            groups.groups = body.groups || groups.groups;
            groups.configRevision += 1;
            return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...groups, preferences: undefined }) });
        }
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...groups, preferences: { onboardingRequired: false, onboardingDone: true,
            completedOnboardingModules: ['catch-up', 'configuration', 'planning', 'board', 'statistics'], customized: false, visibleGroupIds: [], effectiveVisibleGroupIds: groups.groups.map((group) => group.id), activeGroupId: 'grp-a' } }) });
    });
    await expect(rows(page).first().locator('.epic-key')).toHaveText('INI-1');
    const before = readinessCalls(calls).length;
    fail = true;
    await page.getByRole('button', { name: 'Manage Departments' }).click();
    const dialog = page.getByRole('dialog').first();
    await dialog.locator('.remove-btn').nth(2).click();
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog).toHaveCount(0, { timeout: 10000 });
    expect(calls.some((call) => call.path === '/api/groups-config' && call.method === 'POST'), 'the Teams change was saved').toBe(true);
    await expect.poll(() => readinessCalls(calls).length, { timeout: 10000 }).toBeGreaterThan(before);
    const note = block(page).locator('.my-team-attention-note');
    await expect(note).toContainText('Epics required unavailable');
    await expect(note.getByRole('button', { name: /^Retry/ })).toBeVisible();
    await expect(rows(page).locator('.epic-key'), 'no pre-change Epics required row').toHaveText(['ALP-11', 'ALP-12', 'ALP-13', 'ALP-14']);
    await expect(block(page).locator('.my-team-attention-held')).toHaveCount(0);
});

// I4 (test_pin_reveal_counts_callers_unchanged): Catch Up's own alert pin and reveal behave as before beside My Team: a click
// on a Blocked alert row pins it and reveals the Story with no request, and switching through My Team sends no extra readiness.
test('test_pin_reveal_counts_callers_unchanged: a Catch Up alert pin and reveal send no request and My Team adds no readiness read', async ({ page }) => {
    const calls = await open(page, { prefs: { showMyTeam: false } });
    await expect(page.locator('.task-item[data-task-key="ALP-11"]').first()).toBeVisible({ timeout: 10000 });
    await expect.poll(() => readinessCalls(calls).length).toBe(1);
    await page.waitForTimeout(400);
    const before = calls.length;
    const alertRow = page.locator('.alert-story', { hasText: 'ALP-11' }).first();
    await alertRow.locator('.alert-story-main').click();
    await expect(page.locator('.alert-story--pinned')).toContainText('ALP-11');
    await page.waitForTimeout(600);
    expect(calls.slice(before).filter((call) => call.path !== '/api/analytics/context'), 'pin and reveal send nothing').toEqual([]);
    await engMode(page, 'My Team').click();
    await expect(rows(page).first()).toBeVisible();
    await engMode(page, 'Catch Up').click();
    await page.waitForTimeout(400);
    expect(readinessCalls(calls), 'the same scope reads readiness once across both modes').toHaveLength(1);
});

// I5: the shared alert composition is reused unchanged. No stylesheet rule scoped to My Team matches a shared alert class, the
// shared title cell keeps its block display, and a My Team row is as tall as the shared row composition draws it.
test('the attention rows reuse the shared alert classes with no My Team override', async ({ page }) => {
    await open(page);
    await expect(rows(page)).toHaveCount(4);
    const report = await block(page).evaluate((root) => {
        const shared = ['.alerts-panel-shell', '.alerts-panel-toolbar', '.alert-panels', '.alert-section-title', '.alert-stories', '.alert-story', '.alert-story-main', '.alert-story-link', '.alert-story-note', '.alert-action', '.alert-remove', '.alerts-panel-toggle'];
        const nodes = shared.flatMap((selector) => [root.matches(selector) ? root : null, ...root.querySelectorAll(selector)].filter(Boolean));
        const overrides = [];
        const walk = (rules) => { for (const rule of rules) { if (rule.cssRules) walk(rule.cssRules); else if (rule.selectorText && /my-team/.test(rule.selectorText)) { for (const node of nodes) { try { if (node.matches(rule.selectorText)) overrides.push(rule.selectorText); } catch { /* ignore */ } } } } };
        for (const sheet of document.styleSheets) { try { walk(sheet.cssRules); } catch { /* cross-origin */ } }
        const main = root.querySelector('.alert-story-main');
        const rowsHeights = [...root.querySelectorAll('.alert-story')].map((row) => Math.round(row.getBoundingClientRect().height));
        return { overrides: [...new Set(overrides)], mainDisplay: getComputedStyle(main).display, storyDisplay: getComputedStyle(root.querySelector('.alert-story')).display, minHeight: getComputedStyle(root.querySelector('.alert-story')).minHeight, rowsHeights };
    });
    expect(report.overrides, 'no My Team rule restyles a shared alert class').toEqual([]);
    expect(report.mainDisplay).toBe('block');
    expect(report.storyDisplay).toBe('grid');
    expect(report.minHeight).not.toBe('38px');
    expect(new Set(report.rowsHeights).size, 'every row has the one shared height').toBe(1);
});
