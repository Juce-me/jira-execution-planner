// #311 Task 2b: the visible My Team shell. The entry is the first ENG mode, the Teams control becomes a single-Team picker
// listing every Team of the Department, the compact header shows the Department as read-only text, and the shell renders only
// its page states (loading, capacity project not visible, roles incomplete, Sprint state unavailable, capacity not configured,
// context unsupported). Synthetic data only; element screenshots go to gitignored tmp/my-team-2b/.
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { appBaseUrl, teamsBody, installMyTeamFixture, engMode, myTeamCalls, settle, modeHeaderFrame, GROUPS, REMEMBERED_KEY } = require('./my_team_fixture');

const shotDir = path.join(__dirname, '..', '..', 'tmp', 'my-team-2b');
const MY_TEAM_PREFS = { showMyTeam: true, showPlanning: false, showStats: false, showBoard: false };
const view = (page) => page.getByRole('region', { name: 'My Team' });
const teamsToggle = (page, surface = '.view-selector') => page.locator(`${surface} .team-dropdown-toggle`);
const selectionLabel = (page, surface = '.view-selector') => page.locator(`${surface} .team-dropdown-selection-label`);
// Retry, Sign in again and Open Settings are the mock's `alert-action` text actions on native buttons: the global button
// surface (filled background, padding, uppercase mono) is neutralised, so they read as the accent links of the mock.
const expectAlertAction = async (locator) => {
    await expect(locator).toHaveClass(/(^|\s)alert-action(\s|$)/);
    expect(await locator.evaluate((node) => {
        const style = getComputedStyle(node);
        return { tag: node.tagName, background: style.backgroundColor, border: style.borderTopWidth, padding: style.paddingLeft, transform: style.textTransform, margin: style.marginRight, weight: style.fontWeight };
    })).toEqual({ tag: 'BUTTON', background: 'rgba(0, 0, 0, 0)', border: '0px', padding: '0px', transform: 'none', margin: '0px', weight: '600' });
};
const held = () => { let release; const promise = new Promise((resolve) => { release = resolve; }); return { promise, release }; };

async function openMyTeam(page, options = {}) {
    const calls = await installMyTeamFixture(page, { prefs: MY_TEAM_PREFS, ...options });
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'domcontentloaded' });
    await expect(engMode(page, 'My Team')).toHaveAttribute('aria-checked', 'true');
    return calls;
}

test('the entry is the first ENG mode and is visible to a user with no role in the Department', async ({ page }) => {
    const calls = await installMyTeamFixture(page);
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'domcontentloaded' });
    await expect(engMode(page, 'Catch Up')).toHaveAttribute('aria-checked', 'true');
    const names = await page.locator('.view-selector .eng-mode-control [role="radio"]').allTextContents();
    expect(names).toEqual(['My Team', 'Catch Up', 'Planning', 'Board', 'Statistics']);
    await expect(engMode(page, 'My Team')).toBeEnabled();
    await engMode(page, 'My Team').click();
    await expect(view(page)).toBeVisible();
    await expect(selectionLabel(page)).toHaveText('Team Alpha', { timeout: 10000 });
    expect(myTeamCalls(calls, 'teams')).toHaveLength(1);
});

test('the Teams control is a single-Team picker over every Team of the Department; leaving restores the saved multi-Team selection', async ({ page }) => {
    const calls = await openMyTeam(page, { prefs: { ...MY_TEAM_PREFS, selectedTeams: ['team-a1', 'team-a3'] },
        teams: () => ({ status: 200, body: teamsBody({ teamIds: GROUPS[0].teamIds, unresolved: ['team-a3'] }) }) });
    await expect(selectionLabel(page)).toHaveText('Team Alpha');
    await expect(teamsToggle(page)).toHaveAttribute('aria-disabled', 'false');
    await teamsToggle(page).click();
    const panel = page.locator('.view-selector .team-dropdown-panel');
    const rows = panel.locator('label.team-dropdown-option');
    // Resolved names alphabetical, the unresolved Team last; no "All" row; radios, not checkboxes.
    await expect(rows).toHaveText(['Team Alpha', 'Team Beta', 'Team name unavailable']);
    await expect(panel.locator('input[type="checkbox"]')).toHaveCount(0);
    await expect(panel.locator('input[type="radio"]')).toHaveCount(3);
    await expect(panel.locator('input[type="radio"]:checked')).toHaveCount(1);
    await expect(panel).not.toContainText('team-a3', { useInnerText: true });
    // The filter matches Team names only, never the placeholder text of an unresolved Team.
    const filter = page.locator('.view-selector .team-dropdown-toggle input');
    await filter.fill('unavailable');
    await expect(panel.getByRole('status')).toHaveText('No matching teams');
    await filter.fill('');
    await rows.filter({ hasText: 'Team Beta' }).click();
    await expect(selectionLabel(page)).toHaveText('Team Beta');
    await expect(panel).toHaveCount(0);
    const remembered = await page.evaluate((key) => JSON.parse(window.localStorage.getItem(key)), REMEMBERED_KEY);
    expect(remembered).toEqual({ v: 1, teams: { 'workspace-test|grp-a': 'team-a1' } });
    expect(myTeamCalls(calls, 'teams'), 'a Team switch reuses the Department read').toHaveLength(1);
    await engMode(page, 'Catch Up').click();
    await expect.poll(async () => (await page.evaluate(() => JSON.parse(window.localStorage.getItem('jira_dashboard_ui_prefs_v1')))).selectedTeams).toEqual(['team-a1', 'team-a3']);
    await expect(page.locator('.view-selector .team-dropdown-toggle')).toHaveAttribute('aria-label', 'Filter teams');
});

test('a Team whose name is pending shows "Loading name" until the teams read settles, then "Team name unavailable", never its id', async ({ page }) => {
    const gate = held();
    await openMyTeam(page, { teams: async () => { await gate.promise; return { status: 200, body: teamsBody({ teamIds: GROUPS[0].teamIds, unresolved: ['team-a3'] }) }; } });
    await teamsToggle(page).click();
    const rows = page.locator('.view-selector .team-dropdown-panel label.team-dropdown-option');
    await expect(rows).toHaveText(['Team Alpha', 'Team Beta', 'Loading name']);
    await page.locator('.view-selector .team-dropdown-panel').screenshot({ path: path.join(shotDir, 'picker-loading-name.png') });
    gate.release();
    await expect(rows).toHaveText(['Team Alpha', 'Team Beta', 'Team name unavailable']);
    await page.locator('.view-selector').screenshot({ path: path.join(shotDir, 'header-full-picker-open.png') });
});

test('test_context_unsupported_503_is_a_non_retryable_page_state_with_zero_further_requests', async ({ page }) => {
    const calls = await openMyTeam(page, { teams: () => ({ status: 503, body: { error: 'my_team_context_unsupported', status: 'error', message: 'My Team is not available for this sign-in.' } }) });
    await expect(view(page)).toContainText('My Team is not available for this sign-in');
    await expect(view(page).getByRole('button', { name: 'Sign in again' })).toBeVisible();
    await expectAlertAction(view(page).getByRole('button', { name: 'Sign in again' }));
    await expect(view(page)).toContainText('If this persists, ask a tool administrator.');
    await expect(view(page).getByRole('button', { name: 'Retry' })).toHaveCount(0);
    await expect(view(page).getByLabel('Loading My Team')).toHaveCount(0);
    await settle(page);
    await view(page).screenshot({ path: path.join(shotDir, 'state-context-unsupported.png') });
    await page.getByRole('button', { name: 'Refresh tasks and sprints from Jira' }).click();
    await page.waitForTimeout(600);
    expect(myTeamCalls(calls), 'no further My Team request after the refusal').toHaveLength(1);
    await expect(teamsToggle(page)).toHaveAttribute('aria-disabled', 'false');
});

test('a Department with no Teams shows a disabled picker and sends zero My Team requests', async ({ page }) => {
    const groups = [{ id: 'grp-a', name: 'Department One', teamIds: [] }];
    const calls = await openMyTeam(page, { groups });
    await expect(teamsToggle(page)).toHaveAttribute('aria-disabled', 'true');
    await page.waitForTimeout(500);
    expect(myTeamCalls(calls)).toEqual([]);
});

test('an unmatched link Sprint value opened cold with no Team catalog opens on the current Sprint and picks the Team once the teams read names it', async ({ page }) => {
    const calls = await installMyTeamFixture(page, { catalog: {}, prefs: { selectedSprint: null, sprintName: '' },
        teams: () => ({ status: 200, body: teamsBody({ teamIds: GROUPS[0].teamIds, names: { 'team-a1': 'Team Beta', 'team-a2': 'Team Alpha', 'team-a3': 'Team Delta' } }) }) });
    await page.goto(`${appBaseUrl}/?v=1&mode=my-team&group=grp-a&sprint=2027Q1`, { waitUntil: 'domcontentloaded' });
    await expect(engMode(page, 'My Team')).toHaveAttribute('aria-checked', 'true');
    await expect(selectionLabel(page)).toHaveText('Team Alpha');
    expect(myTeamCalls(calls, 'teams')[0].params, 'the current Sprint\'s value, not the linked one').toMatchObject({ group: 'grp-a', sprint: '2026Q4' });
    await expect(page.getByText('The requested Sprint was not found, so the current Sprint is shown.')).toBeVisible();
    await expect(view(page).getByRole('link', { name: 'Open in Catch Up' })).toBeVisible();
});

test('Catch Up alert, task and readiness requests do not fire in My Team', async ({ page }) => {
    const calls = await openMyTeam(page);
    await expect(selectionLabel(page)).toHaveText('Team Alpha');
    await page.waitForTimeout(500);
    const paths = calls.map((call) => call.path);
    for (const pathname of ['/api/missing-info', '/api/backlog-epics', '/api/eng/story-readiness']) {
        expect(paths.filter((value) => value === pathname), pathname).toEqual([]);
    }
    // Task 4: My Team's own cohort read is the one task search, scoped to the selected Team, never a Catch Up purpose read.
    const cohort = calls.filter((call) => call.path === '/api/tasks-with-team-name');
    expect(cohort).toHaveLength(1);
    expect(cohort[0].params.purpose).toBeUndefined();
    expect(GROUPS[0].teamIds).toContain(cohort[0].params.teamIds);
});

test('the compact header shows the Department as read-only text beside the single-Team picker', async ({ page }) => {
    await openMyTeam(page);
    await expect(selectionLabel(page)).toHaveText('Team Alpha');
    // The 2b shell has no Team content yet, so the test lengthens the page to scroll the full header away.
    await page.evaluate(() => { document.querySelector('.compact-sticky-header').parentElement.style.minHeight = '3000px'; window.scrollTo(0, 900); });
    const compact = page.locator('.compact-sticky-header.is-visible');
    await expect(compact).toBeVisible();
    await expect.poll(() => compact.evaluate((node) => Math.round(node.getBoundingClientRect().top)), 'the compact header is pinned on screen').toBeGreaterThanOrEqual(0);
    await expect(compact.getByLabel('Department')).toHaveText('Department One');
    expect(await compact.getByLabel('Department').evaluate((node) => node.scrollWidth > node.clientWidth), 'a short Department name is not clipped').toBe(false);
    await expect(selectionLabel(page, '.compact-sticky-header')).toHaveText('Team Alpha');
    await expect(engMode(page, 'My Team', '.compact-sticky-header')).toHaveAttribute('aria-checked', 'true');
    await settle(page);
    await page.waitForTimeout(400);
    const box = await compact.boundingBox();
    await page.screenshot({ path: path.join(shotDir, 'header-compact.png'), clip: { x: box.x, y: Math.max(0, box.y), width: box.width, height: box.height } });
});

test('the restored My Team with a rejected link Team settles the link on the new Department default, not on the stale earlier Team', async ({ page }) => {
    await installMyTeamFixture(page, { prefs: MY_TEAM_PREFS });
    await page.goto(`${appBaseUrl}/?v=1&mode=my-team&group=grp-b&sprint=2026Q4&team=team-a1`, { waitUntil: 'domcontentloaded' });
    await expect(selectionLabel(page)).toHaveText('Team Gamma');
    await expect(page.getByText(/not applied: Teams/)).toBeVisible();
    await expect(page.locator('.view-selector .group-dropdown-toggle')).toContainText('Department Two');
});

const STATES = [
    ['roles-incomplete', teamsBody({ teamIds: GROUPS[0].teamIds, status: 'partial', rolesComplete: false, rolesReason: 'incomplete' }), 'Roles may be incomplete', true],
    ['capacity-not-visible', teamsBody({ teamIds: GROUPS[0].teamIds, status: 'unavailable', capacityState: 'capacity_unavailable', capacityProjectVisible: false }), 'Capacity project not visible to you', true],
    ['capacity-not-configured', teamsBody({ teamIds: GROUPS[0].teamIds, status: 'unavailable', capacityState: 'not_configured', enabled: false }), 'Team capacity is not configured', false],
];
for (const [name, body, copy, retry] of STATES) {
    test(`shell state: ${name}`, async ({ page }) => {
        const calls = await openMyTeam(page, { teams: () => ({ status: 200, body }) });
        await expect(view(page)).toContainText(copy);
        await expect(teamsToggle(page), 'Teams stay selectable').toHaveAttribute('aria-disabled', 'false');
        await expect(view(page).getByRole('button', { name: 'Retry' })).toHaveCount(retry ? 1 : 0);
        if (retry) await expectAlertAction(view(page).getByRole('button', { name: 'Retry' }));
        await settle(page);
        await view(page).screenshot({ path: path.join(shotDir, `state-${name}.png`) });
        if (retry) {
            await view(page).getByRole('button', { name: 'Retry' }).first().click();
            await expect.poll(() => myTeamCalls(calls, 'teams').length).toBe(2);
        }
    });
}

test('shell state: loading shows the loading state while the teams read is held', async ({ page }) => {
    const gate = held();
    await openMyTeam(page, { teams: async () => { await gate.promise; return { status: 200, body: teamsBody({ teamIds: GROUPS[0].teamIds }) }; } });
    await expect(view(page).getByLabel('Loading My Team')).toBeVisible();
    await settle(page);
    await view(page).screenshot({ path: path.join(shotDir, 'state-loading.png') });
    gate.release();
    await expect(view(page).getByLabel('Loading My Team')).toHaveCount(0);
});

test('a legacy Sprint name with no quarter value asks for a Sprint instead of loading', async ({ page }) => {
    const sprints = [{ id: 77, name: 'Sprint 77', state: 'active', startDate: '2026-10-01' }];
    const calls = await openMyTeam(page, { sprints, prefs: { ...MY_TEAM_PREFS, selectedSprint: 77, sprintName: 'Sprint 77' } });
    await expect(view(page)).toContainText('This Sprint has no quarter value. Choose a Sprint in the header.');
    await expect(view(page).getByLabel('Loading My Team')).toHaveCount(0);
    await expect(selectionLabel(page)).toHaveText('Team Alpha');
    expect(myTeamCalls(calls)).toEqual([]);
});

// Element-level header geometry with long Team and Department names at laptop and wide widths (spec section 4).
for (const width of [1060, 1280, 1680]) {
    test(`header geometry at ${width}px: mode segments, Sprint, Teams and search keep one row and unclipped labels`, async ({ page }) => {
        const groups = [{ id: 'grp-a', name: 'Department One for Platform and Regional Services', teamIds: ['team-a1', 'team-a2'] }];
        const catalog = { 'team-a1': { id: 'team-a1', name: 'Team Alpha for Regional Marketplace Integrations' }, 'team-a2': { id: 'team-a2', name: 'Team Beta' } };
        await openMyTeam(page, { groups, catalog, viewport: { width, height: 900 },
            teams: () => ({ status: 200, body: teamsBody({ teamIds: ['team-a1', 'team-a2'], names: { 'team-a1': catalog['team-a1'].name, 'team-a2': 'Team Beta' } }) }) });
        await expect(selectionLabel(page)).toHaveText('Team Alpha for Regional Marketplace Integrations');
        await settle(page);
        const measure = () => page.evaluate(() => {
            const box = (node) => { const rect = node.getBoundingClientRect(); return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, height: rect.height }; };
            const segments = [...document.querySelectorAll('.view-selector .eng-mode-control [role="radio"]')]
                .map((node) => ({ name: node.textContent.trim(), ...box(node), clipped: node.scrollWidth > node.clientWidth + 1 }));
            const label = document.querySelector('.view-selector .team-dropdown-selection-label');
            const teamsField = document.querySelector('.view-selector .team-dropdown').closest('.control-field');
            const fieldLabel = teamsField.querySelector('.control-label');
            return {
                segments,
                control: box(document.querySelector('.view-selector .eng-mode-control')),
                sprint: box(document.querySelector('.view-selector .sprint-dropdown-toggle')),
                teams: box(document.querySelector('.view-selector .team-dropdown-toggle')),
                // The fixed-width Teams trigger ellipsizes a long Team name inside its own box, like the multi-Team control.
                teamsLabelOverflows: label.scrollWidth > label.clientWidth,
                teamsLabelVisibleRight: Math.min(label.getBoundingClientRect().right, label.getBoundingClientRect().left + label.clientWidth),
                teamsToggleRight: document.querySelector('.view-selector .team-dropdown-toggle').getBoundingClientRect().right,
                fieldLabelClipped: fieldLabel.scrollWidth > fieldLabel.clientWidth + 1,
                search: box(document.querySelector('.header-actions-row .control-search')),
                header: box(document.querySelector('header')),
            };
        });
        const idle = await measure();
        expect(new Set(idle.segments.map((segment) => Math.round(segment.top))).size, 'one row of segments').toBe(1);
        for (const segment of idle.segments) expect(segment.clipped, `${segment.name} label is not clipped`).toBe(false);
        expect(idle.control.height).toBeCloseTo(38, 0);
        expect(idle.fieldLabelClipped, 'the Teams field label is not clipped').toBe(false);
        expect(idle.teamsLabelOverflows, 'the long Team name is longer than the fixed trigger (so it is ellipsized, not wrapped)').toBe(true);
        expect(idle.teamsLabelVisibleRight, 'the painted Team name stays inside the trigger').toBeLessThanOrEqual(idle.teamsToggleRight + 0.5);
        expect(Math.abs(idle.teams.bottom - idle.sprint.bottom), 'Teams and Sprint share a baseline').toBeLessThan(1.5);
        expect(idle.teams.height, 'the Teams trigger keeps the Sprint trigger height').toBe(idle.sprint.height);
        await page.getByRole('textbox', { name: 'Find in view' }).first().focus();
        await settle(page);
        await page.waitForTimeout(400);
        const focused = await measure();
        expect(focused.header, 'focusing search moves no header box').toEqual(idle.header);
        expect(focused.control, 'the mode control stays put').toEqual(idle.control);
        expect(focused.teams, 'the Teams control stays put').toEqual(idle.teams);
        await engMode(page, 'My Team').hover();
        await settle(page);
        const hovered = await measure();
        expect(hovered.control, 'hover changes no geometry').toEqual(idle.control);
        if (width === 1280) await page.locator('header').screenshot({ path: path.join(shotDir, 'header-full-long-names.png') });
    });
}


// I1: when every name is unresolved after the read settled, the page asks "Choose a Team" with the picker open, once.
test('every name unresolved: the page asks to choose a Team with the picker opened once, never an id', async ({ page }) => {
    await openMyTeam(page, { catalog: {}, teams: () => ({ status: 200, body: teamsBody({ teamIds: GROUPS[0].teamIds, unresolved: GROUPS[0].teamIds }) }) });
    const panel = page.locator('.view-selector .team-dropdown-panel');
    await expect(panel, 'the picker opens by itself').toBeVisible();
    // The open trigger reads "Choose a Team" (its filter field's placeholder) and does not take the focus from the user.
    const filter = page.locator('.view-selector .team-dropdown-toggle input');
    await expect(filter).toHaveAttribute('placeholder', 'Choose a Team');
    await expect(filter).not.toBeFocused();
    await expect(panel.locator('label.team-dropdown-option')).toHaveText(['Team name unavailable', 'Team name unavailable', 'Team name unavailable']);
    await expect(view(page)).toContainText('Choose a Team');
    await expect(page.locator('.view-selector')).not.toContainText('team-a');
    await settle(page);
    const selector = await page.locator('.view-selector').boundingBox();
    await page.screenshot({ path: path.join(shotDir, 'header-choose-team.png'), clip: { x: selector.x, y: selector.y, width: selector.width, height: selector.height + 140 } });
    await page.mouse.click(5, 5); // an outside click closes it
    await expect(panel).toHaveCount(0);
    await page.waitForTimeout(600);
    await expect(panel, 'closed by the user, it is not opened again').toHaveCount(0);
    await expect(selectionLabel(page)).toHaveText('Choose a Team');
});

// I2: Sprint-state recovery per reason (spec section 12 Recovery actions).
test('Sprint state: catalog pending offers Retry through the header Refresh (catalog, then teams with refresh=true)', async ({ page }) => {
    const calls = await openMyTeam(page, { teams: () => ({ status: 200, body: teamsBody({ teamIds: GROUPS[0].teamIds, sprintState: 'unavailable', sprintStateReason: 'catalog_pending', rolesComplete: false, rolesReason: 'incomplete' }) }) });
    await expect(view(page)).toContainText('Sprint state unavailable');
    const retry = view(page).getByRole('button', { name: 'Retry' });
    await expect(retry).toHaveCount(1);
    await expectAlertAction(retry);
    await settle(page);
    await view(page).screenshot({ path: path.join(shotDir, 'state-sprint-catalog-pending.png') });
    const sprintReads = calls.filter((call) => call.path === '/api/sprints').length;
    await retry.click();
    await expect.poll(() => calls.filter((call) => call.path === '/api/sprints').length, 'the Sprint catalog is refreshed').toBeGreaterThan(sprintReads);
    await expect.poll(() => myTeamCalls(calls, 'teams').map((call) => call.params.refresh || 'false')).toEqual(['false', 'true']);
});

test('Sprint state: no active Sprint asks for a Sprint in the header and offers no Retry', async ({ page }) => {
    await openMyTeam(page, { teams: () => ({ status: 200, body: teamsBody({ teamIds: GROUPS[0].teamIds, sprintState: 'unavailable', sprintStateReason: 'no_active_sprint', rolesComplete: false }) }) });
    await expect(view(page)).toContainText('No active Sprint was found');
    await expect(view(page)).toContainText('Choose a Sprint in the header.');
    await expect(view(page).getByRole('button', { name: 'Retry' })).toHaveCount(0);
    await settle(page);
    await view(page).screenshot({ path: path.join(shotDir, 'state-sprint-no-active.png') });
});

for (const [reason, copy] of [['ambiguous_active_sprint', 'More than one Sprint is active.'], ['board_not_configured', 'No Sprint board is configured for this Department.']]) {
    for (const admin of [true, false]) {
        test(`Sprint state: ${reason} names the reason with ${admin ? 'a Settings link for an administrator' : 'no Settings link for a non-administrator'}`, async ({ page }) => {
            await openMyTeam(page, { userCanEditSettings: admin, teams: () => ({ status: 200, body: teamsBody({ teamIds: GROUPS[0].teamIds, sprintState: 'unavailable', sprintStateReason: reason, rolesComplete: false }) }) });
            await expect(view(page)).toContainText(copy);
            await expect(view(page).getByRole('button', { name: 'Retry' })).toHaveCount(0);
            const settings = view(page).getByRole('button', { name: 'Open Settings' });
            if (!admin) {
                await expect(settings).toHaveCount(0);
                await expect(view(page)).toContainText('Ask a tool administrator');
                return;
            }
            await expectAlertAction(settings);
            await settle(page);
            await view(page).screenshot({ path: path.join(shotDir, `state-sprint-${reason}.png`) });
            await settings.click();
            await expect(page.locator('.group-modal')).toBeVisible();
        });
    }
}

// M8: a 429 shows the wait Jira asked for, then a deliberate Retry.
test('a 429 shows the Retry-After wait and a Retry', async ({ page }) => {
    const calls = await openMyTeam(page, { teams: () => ({ status: 429, body: { error: 'jira_rate_limited', retryAfterSeconds: 8 }, headers: { 'Retry-After': '8' } }) });
    await expect(view(page)).toContainText('Too many requests.');
    await expect(view(page)).toContainText('Jira asks you to wait 8 s.');
    const retry = view(page).getByRole('button', { name: 'Retry' });
    await expectAlertAction(retry);
    await settle(page);
    await view(page).screenshot({ path: path.join(shotDir, 'state-429.png') });
    await retry.click();
    await expect.poll(() => myTeamCalls(calls, 'teams').length).toBe(2);
});

// I5: the default rule wired end to end (spec 17 "default-Team order (role, remembered Team per Department, alphabetical)").
const ROLE_NAMES = { 'team-a1': 'Team Beta', 'team-a2': 'Team Alpha', 'team-a3': 'Team Able' };
const ROLE_CATALOG = { 'team-a1': { id: 'team-a1', name: 'Team Beta' }, 'team-a2': { id: 'team-a2', name: 'Team Alpha' }, 'team-a3': { id: 'team-a3', name: 'Team Able' } };
for (const [title, roles, remembered, expected] of [
    ['one role Team opens that Team, not the alphabetical first', { 'team-a1': 'member' }, null, 'Team Beta'],
    ['two role Teams open the alphabetically first of them', { 'team-a1': 'member', 'team-a2': 'lead' }, null, 'Team Alpha'],
    ['with no role the remembered Team of this Department opens', {}, 'team-a1', 'Team Beta'],
    ['a role Team beats a remembered Team that has no role', { 'team-a1': 'member' }, 'team-a2', 'Team Beta'],
    ['the remembered Team wins among two role Teams', { 'team-a1': 'member', 'team-a3': 'member' }, 'team-a1', 'Team Beta'],
]) {
    test(`default Team: ${title}`, async ({ page }) => {
        const calls = await openMyTeam(page, { catalog: ROLE_CATALOG,
            remembered: remembered ? { v: 1, teams: { 'workspace-test|grp-a': remembered } } : null,
            teams: () => ({ status: 200, body: teamsBody({ teamIds: GROUPS[0].teamIds, names: ROLE_NAMES, roles }) }) });
        await expect(selectionLabel(page)).toHaveText(expected);
        await page.waitForTimeout(300);
        await expect(selectionLabel(page), 'the default does not flip later').toHaveText(expected);
        expect(myTeamCalls(calls, 'teams')).toHaveLength(1);
        const stored = await page.evaluate((key) => window.localStorage.getItem(key), REMEMBERED_KEY);
        expect(stored ? JSON.parse(stored) : null, 'arrival never writes the preference').toEqual(remembered ? { v: 1, teams: { 'workspace-test|grp-a': remembered } } : null);
    });
}

// I6: the compact (scrolled) header, element by element, with a long Department name, idle and with search focused.
for (const width of [1060, 1280, 1680]) {
    test(`compact header geometry at ${width}px: segments, Sprint, Teams and the read-only Department stay one row, unclipped and hittable`, async ({ page }) => {
        const groups = [{ id: 'grp-a', name: 'Department One for Platform and Regional Services', teamIds: ['team-a1', 'team-a2'] }];
        await openMyTeam(page, { groups, viewport: { width, height: 900 } });
        await expect(selectionLabel(page)).toHaveText('Team Alpha');
        await page.evaluate(() => { document.querySelector('.compact-sticky-header').parentElement.style.minHeight = '3000px'; window.scrollTo(0, 900); });
        const compact = page.locator('.compact-sticky-header.is-visible');
        await expect(compact).toBeVisible();
        await expect.poll(() => compact.evaluate((node) => Math.round(node.getBoundingClientRect().top))).toBe(0);
        await settle(page);
        await page.waitForTimeout(300);
        const frame = await modeHeaderFrame(page, '.compact-sticky-header');
        expect(frame.segments.map((segment) => segment.name)).toEqual(['My Team', 'Catch Up', 'Planning', 'Board', 'Statistics']);
        expect(frame.oneRow, 'one row of segments').toBe(true);
        for (const segment of frame.segments) expect(segment.clipped, `${segment.name} is not clipped`).toBe(false);
        expect(frame.myTeamHit, 'the My Team segment is what sits at its own centre').toBe(true);
        expect(frame.sprintClipped).toBe(false);
        expect(Math.abs(frame.teams.bottom - frame.sprint.bottom), 'Teams and Sprint share a baseline').toBeLessThan(1.5);
        expect(frame.teams.height, 'the Teams trigger keeps the Sprint trigger height').toBe(frame.sprint.height);
        const department = await compact.getByLabel('Department').evaluate((node) => {
            const rect = node.getBoundingClientRect(), row = document.querySelector('.compact-sticky-header-controls').getBoundingClientRect();
            return { ellipsized: node.scrollWidth > node.clientWidth, inside: rect.left >= row.left - 0.5 && rect.right <= row.right + 0.5, oneLine: rect.height <= 40 };
        });
        expect(department, 'the long Department name ellipsizes on one line inside the row').toEqual({ ellipsized: true, inside: true, oneLine: true });
        await compact.locator('.compact-sticky-header-search input').focus();
        await settle(page);
        await page.waitForTimeout(300);
        const focused = await modeHeaderFrame(page, '.compact-sticky-header');
        expect(focused.control, 'focusing search moves no mode segment').toEqual(frame.control);
        expect(focused.teams, 'focusing search moves no Teams trigger').toEqual(frame.teams);
        expect(focused.sprint, 'focusing search moves no Sprint trigger').toEqual(frame.sprint);
        if (width === 1280) {
            const box = await compact.boundingBox();
            await page.screenshot({ path: path.join(shotDir, 'header-compact-long-department.png'), clip: { x: box.x, y: 0, width: box.width, height: box.height } });
        }
    });
}

// I6: EPM Scenario. The fifth ENG segment must not move the title, search or ENG/EPM switch: My Team's header boxes are Catch
// Up's, and going to EPM Scenario from My Team lands on the same EPM header as going there from Catch Up. (The ENG and EPM
// title blocks differ in width already on main; that difference is not My Team's and is pinned here as equal from both modes.)
test('My Team keeps Catch Up header boxes and lands on the same EPM Scenario header as Catch Up', async ({ page }) => {
    await openMyTeam(page, { epmEnabled: true });
    await expect(selectionLabel(page)).toHaveText('Team Alpha');
    await expect(page.locator('.header-actions-row .view-mode-control')).toBeVisible();
    const frame = async () => {
        await settle(page);
        await page.waitForTimeout(300);
        return page.evaluate(() => {
            const tenth = (value) => Math.round(value * 10) / 10;
            const box = (selector) => { const { left, top, width, height } = document.querySelector(selector).getBoundingClientRect(); return { left: tenth(left), top: tenth(top), width: tenth(width), height: tenth(height) }; };
            return { header: box('header'), title: box('.subtitle-main'), search: box('.header-actions-row .control-search'), viewSwitch: box('.header-actions-row .view-mode-control') };
        });
    };
    const switchView = (name) => page.locator('.header-actions-row .view-mode-control').getByRole('radio', { name }).click();
    const scenario = async () => {
        await switchView('EPM');
        await page.locator('.view-filters > .eng-mode-control').getByRole('radio', { name: 'Scenario' }).click();
        await expect(page.locator('.view-filters > .eng-mode-control').getByRole('radio', { name: 'Scenario' })).toHaveAttribute('aria-checked', 'true');
        return frame();
    };
    const myTeam = await frame();
    const fromMyTeam = await scenario();
    await switchView('ENG');
    await engMode(page, 'Catch Up').click();
    await expect(engMode(page, 'Catch Up')).toHaveAttribute('aria-checked', 'true');
    expect(await frame(), 'My Team keeps every Catch Up header box').toEqual(myTeam);
    expect(await scenario(), 'EPM Scenario is the same whichever ENG mode it was reached from').toEqual(fromMyTeam);
});
