// Group A to B to A restores per-group App state, and the saved-preferences object keeps its 62 keys (B0b, plus selectedQuarter and showMyTeam, minus planningLayout and showScenario).
// Mocked pages only: the host just scopes localStorage, and it must never be the live 5050 server.
process.env.JEP_TEST_BASE_URL ||= 'http://localhost:5051';
const { test, expect } = require('@playwright/test');
const { appBaseUrl, installPinFixture, settle, sprintId, sprintName } = require('./eng_alert_pin_fixture');

const PREFS_KEY = 'jira_dashboard_ui_prefs_v1';
const savedPrefs = page => page.evaluate(key => JSON.parse(localStorage.getItem(key)), PREFS_KEY);

// FROZEN copy of the object passed to saveUiPrefs({...}) in the ui-prefs save useEffect of dashboard.jsx
// (62 keys read from the source at the B0b baseline, plus `selectedQuarter` added deliberately by the quarterly
// work-structure migration: the quarter is private UI state in this same owner as `selectedSprint`, never shared
// configuration; see docs/plans/DONE-quarterly-work-structure-migration.md), minus `planningLayout`, removed deliberately when
// Planning List was retired (#323: Planning is the Table only), and `showScenario`, removed with the ENG Scenario mode (Scenario is the
// EPM Projects | Scenario surface and its flag is never saved), plus `showMyTeam` (#311: the My Team mode flag is a saved
// device preference like `showBoard`). saveUiPrefs replaces the whole stored object, so a
// dropped key silently loses that preference; an added key must be added here on purpose. Keys marked "group"
// are also part of the per-group snapshot; the rest (device or session preferences) are not.
const FROZEN_SAVED_PREF_KEYS = [
    'showMyTeam', 'selectedView', 'epmTab', 'epmSelectedProjectId', 'epmProjectSort', 'engEpicSort',
    'planningTeamsEffortExpanded', 'planningInheritedHintDismissals',
    'selectedSprint', 'selectedQuarter', 'sprintName', 'sprintCatalog', 'selectedTeams', 'activeGroupId',
    'showPlanning', 'showStats', 'showBoard', 'showDependencies', 'showTech', 'showProduct',
    'engStatusFilter', 'engPriorityFilter', 'groupByInitiativeChoice', 'searchQuery',
    'statsView', 'statsGraphMode', 'burnoutAssigneeFilter', 'burndownMetric',
    'cohortStartQuarter', 'cohortEndQuarter', 'cohortMode', 'cohortClosedStartQuarter', 'cohortClosedEndQuarter',
    'cohortLastN', 'cohortGroupBy', 'cohortProjectFilter', 'cohortExcludeAdHoc', 'cohortExcludeCapacity', 'cohortStatusToggles',
    'excludedCapacityStartSprintId', 'excludedCapacityEndSprintId', 'excludedCapacitySelectedEpicKeys',
    'excludedCapacityChartMode', 'excludedCapacityMetric',
    'projectTrackCapacitySide', 'projectTrackMode', 'projectTrackExcludeAdHoc', 'projectTrackExcludeExcludedCapacity',
    'scenarioLaneMode', 'hideExcludedStats',
    'showMissingAlert', 'showBlockedAlert', 'showPostponedAlert', 'showBacklogAlert', 'showMissingTeamAlert',
    'showMissingLabelsAlert', 'showNeedsStoriesAlert', 'showWaitingAlert', 'showEmptyEpicAlert', 'showDoneEpicAlert',
    'showAlertsPanel', 'groupVisibilityPreferences',
];
// Keys that are not part of the per-group state (device/session preferences, caches and the group preference itself).
const NON_GROUP_PREF_KEYS = [
    'epmTab', 'epmSelectedProjectId', 'epmProjectSort', 'engEpicSort',
    'planningTeamsEffortExpanded', 'planningInheritedHintDismissals', 'selectedView', 'sprintName', 'sprintCatalog',
    'searchQuery', 'scenarioLaneMode', 'groupVisibilityPreferences',
];

const techStory = (index) => ({
    id: `TECH-${index}`, key: `TECH-${index}`,
    fields: {
        summary: `Synthetic tech story ${index}`, status: { name: 'To Do' }, priority: { name: 'Major' },
        issuetype: { name: 'Story' }, assignee: { displayName: 'Synthetic Owner' }, updated: '2026-05-01T00:00:00.000+0000',
        customfield_10004: 2, epicKey: 'TECH-EPIC', parentSummary: 'Synthetic tech epic', projectKey: 'TECH',
        teamId: 'team-alpha', teamName: 'Alpha Team', sprint: [{ id: sprintId, name: sprintName, state: 'active' }],
    },
});
const techEpic = {
    key: 'TECH-EPIC', summary: 'Synthetic tech epic', status: { name: 'In Progress' }, priority: { name: 'High' },
    assignee: { displayName: 'Epic Owner' }, projectKey: 'TECH', projectClass: 'tech', teamId: 'team-alpha', teamName: 'Alpha Team',
    sprint: [{ id: sprintId, name: sprintName, state: 'active' }],
};
const burnoutPayload = {
    data: {
        range: { startDate: '2026-04-01', endDate: '2026-04-15' },
        issuesMeta: [
            { issueKey: 'PIN-1', createdDate: '2026-03-27', teamAtStart: { id: 'team-alpha', name: 'Alpha Team' }, teamAtCreated: { id: 'team-alpha', name: 'Alpha Team' }, assignee: { id: 'alpha-owner', name: 'Alpha Owner' } },
            { issueKey: 'PIN-2', createdDate: '2026-04-03', teamAtStart: { id: 'team-alpha', name: 'Alpha Team' }, teamAtCreated: { id: 'team-alpha', name: 'Alpha Team' }, assignee: { id: 'beta-owner', name: 'Beta Owner' } },
        ],
        events: [{ issueKey: 'PIN-1', date: '2026-04-07', bucket: 'done', teamId: 'team-alpha', teamName: 'Alpha Team', assigneeName: 'Alpha Owner' }],
        assignees: [{ id: 'alpha-owner', name: 'Alpha Owner', events: 1 }, { id: 'beta-owner', name: 'Beta Owner', events: 1 }],
    },
};

// The pin fixture (Default and Second groups, one Product Sprint of PIN-* alerts) plus a Tech project and one dependency.
async function openDashboard(page, { prefs = {}, tech = false, burnout = false } = {}) {
    await installPinFixture(page, { prefs });
    const json = (route, body) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    await page.route('**/api/dependencies', route => json(route, { dependencies: {
        'PIN-8': [{ key: 'PIN-9', category: 'block', direction: 'inward', dependentKey: 'PIN-8', prereqKey: 'PIN-9', status: 'To Do' }],
    } }));
    if (tech) {
        await page.route('**/api/tasks-with-team-name**', (route) => {
            const url = new URL(route.request().url());
            if (url.searchParams.get('project') !== 'tech' || url.searchParams.get('purpose')
                || (url.searchParams.get('groupId') || 'grp-default') !== 'grp-default') return route.fallback();
            return json(route, { issues: [techStory(1), techStory(2)], epics: { 'TECH-EPIC': techEpic }, epicsInScope: [techEpic], names: {} });
        });
    }
    if (burnout) await page.route('**/api/stats/burnout', route => json(route, burnoutPayload));
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });
    await settle(page);
}

async function switchGroup(page, name, id) {
    await page.evaluate(() => window.scrollTo(0, 0));
    await settle(page);
    await page.locator('.view-selector .group-dropdown-toggle').click();
    await page.locator('.view-selector .group-dropdown-option', { hasText: name }).click();
    await settle(page);
    await expect(page.locator('.view-selector .group-dropdown-toggle')).toContainText(name);
    await expect.poll(async () => (await savedPrefs(page)).activeGroupId).toBe(id);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(350);
    await settle(page);
}
const toA = page => switchGroup(page, 'Default', 'grp-default');
const toB = page => switchGroup(page, 'Second', 'grp-second');

async function openFilters(page) {
    const trigger = page.locator('.fb-trigger', { hasText: 'Filters' });
    await trigger.click();
    await expect(page.locator('.pop-host .popover[aria-label="Filters"]')).toBeVisible();
    await settle(page);
}
async function closeFilters(page) {
    await page.keyboard.press('Escape');
    await expect(page.locator('.pop-host .popover')).toHaveCount(0);
}
const facetOption = (page, facet, option) => page.locator(`.pop-group[data-facet="${facet}"] [data-option="${option}"]`);

test('the saved-preferences object keeps exactly its frozen 62 keys', async ({ page }) => {
    // The frozen list itself: 62 distinct keys, at least 8 of them outside the per-group state.
    expect(FROZEN_SAVED_PREF_KEYS).toHaveLength(62);
    expect(new Set(FROZEN_SAVED_PREF_KEYS).size).toBe(62);
    expect(NON_GROUP_PREF_KEYS.length).toBeGreaterThanOrEqual(8);
    for (const key of NON_GROUP_PREF_KEYS) expect(FROZEN_SAVED_PREF_KEYS, key).toContain(key);

    await openDashboard(page, { tech: true });
    // One interaction makes the app save its whole object after load; read it through the app's own save effect.
    await page.locator('.alerts-panel-toggle').click();
    await settle(page);
    await expect(page.locator('.alerts-panel-toggle')).toHaveAttribute('aria-expanded', 'false');
    const prefs = await savedPrefs(page);
    const stored = Object.keys(prefs);
    // JSON drops undefined values, so a key the fixture leaves undefined cannot be seen; none may be missing.
    expect(FROZEN_SAVED_PREF_KEYS.filter(key => !stored.includes(key)), 'frozen keys missing from the saved object').toEqual([]);
    expect(stored.filter(key => !FROZEN_SAVED_PREF_KEYS.includes(key)), 'keys added to the saved object').toEqual([]);
    expect([...stored].sort()).toEqual([...FROZEN_SAVED_PREF_KEYS].sort());
    // Key by key: a present key keeps a typed (non-undefined) value after the seeded fixture state.
    for (const key of FROZEN_SAVED_PREF_KEYS) expect(Object.prototype.hasOwnProperty.call(prefs, key), key).toBe(true);
    expect(prefs.showAlertsPanel).toBe(false);
    expect(prefs.activeGroupId).toBe('grp-default');
    expect(prefs.groupVisibilityPreferences).toHaveProperty('visibleGroupIds');
});

test('A to B to A restores alert toggles, dismissed alerts, ENG filters, Tech/Product and dependency focus', async ({ page }) => {
    test.setTimeout(90000);
    await openDashboard(page, { tech: true });
    const card = id => page.locator(`#eng-alert-${id}`);
    await expect(card('blocked')).not.toHaveClass(/collapsed/);
    await expect(card('followup')).not.toHaveClass(/collapsed/);

    // Alert toggles (two categories) and a dismissed alert.
    await card('blocked').locator('.alert-toggle').click();
    await card('followup').locator('.alert-toggle').click();
    await settle(page);
    await expect(card('blocked')).toHaveClass(/collapsed/);
    await expect(card('followup')).toHaveClass(/collapsed/);
    await expect(card('missing')).not.toHaveClass(/collapsed/);
    await page.locator('#eng-alert-missing .alert-story').first().locator('.alert-remove').click();
    await settle(page);
    await expect(page.locator('#eng-alert-missing .alert-story')).toHaveCount(1);

    // ENG filters: a Status option off, and the Tech/Product Projects facet with Product off.
    await openFilters(page);
    await facetOption(page, 'status', 'Done').click();
    await expect(facetOption(page, 'status', 'Done')).toHaveAttribute('aria-pressed', 'false');
    await expect(facetOption(page, 'projects', 'tech')).toBeVisible();
    await facetOption(page, 'projects', 'product').click();
    await expect(facetOption(page, 'projects', 'product')).toHaveAttribute('aria-pressed', 'false');
    await closeFilters(page);
    await settle(page);
    // Product off leaves only Tech stories; turn Product back on so the dependency chip (Product stories) is visible.
    await openFilters(page);
    await facetOption(page, 'projects', 'product').click();
    await facetOption(page, 'projects', 'tech').click();
    await expect(facetOption(page, 'projects', 'product')).toHaveAttribute('aria-pressed', 'true');
    await expect(facetOption(page, 'projects', 'tech')).toHaveAttribute('aria-pressed', 'false');
    await closeFilters(page);
    await settle(page);

    // Dependency focus: the chip on a Story focuses its dependency chain.
    const chip = page.locator('[data-dep-chip]').first();
    const focusedKey = await chip.getAttribute('data-task-key');
    await chip.click();
    await settle(page);
    await expect(page.locator('.task-item.is-focused')).toHaveCount(1);
    await expect(page.locator('.task-item.is-focused')).toHaveAttribute('data-task-key', focusedKey);

    const before = await savedPrefs(page);
    expect(before.showBlockedAlert).toBe(false);
    expect(before.showPostponedAlert).toBe(false);
    expect(before.showMissingAlert).toBe(true);
    expect(before.showTech).toBe(false);
    expect(before.showProduct).toBe(true);

    await toB(page);
    await expect(page.locator('.task-item.is-focused')).toHaveCount(0);
    await toA(page);

    // Restored in A.
    await expect(card('blocked')).toHaveClass(/collapsed/);
    await expect(card('followup')).toHaveClass(/collapsed/);
    await expect(card('missing')).not.toHaveClass(/collapsed/);
    await expect(page.locator('#eng-alert-missing .alert-story')).toHaveCount(1);
    await expect(page.locator('.task-item.is-focused')).toHaveCount(1);
    await expect(page.locator('.task-item.is-focused')).toHaveAttribute('data-task-key', focusedKey);
    await openFilters(page);
    await expect(facetOption(page, 'status', 'Done')).toHaveAttribute('aria-pressed', 'false');
    await expect(facetOption(page, 'projects', 'product')).toHaveAttribute('aria-pressed', 'true');
    await expect(facetOption(page, 'projects', 'tech')).toHaveAttribute('aria-pressed', 'false');
    await closeFilters(page);
    const after = await savedPrefs(page);
    for (const key of ['showBlockedAlert', 'showPostponedAlert', 'showMissingAlert', 'showTech', 'showProduct', 'engStatusFilter']) {
        expect(after[key], key).toEqual(before[key]);
    }
});

// Planning selection is the group's shared plan (#331): A's saved plan comes back after B, and B never shows it.
test('A to B to A restores selected Planning tasks', async ({ page }) => {
    test.setTimeout(60000);
    await openDashboard(page, { prefs: { showPlanning: true } });
    const showStories = () => page.getByRole('radio', { name: 'Stories', exact: true }).click();
    const box = key => page.getByRole('checkbox', { name: `Select ${key}`, exact: true });
    const planned = page.locator('.planning-review-table tbody input[type=checkbox]:checked');
    await showStories();
    await box('PIN-1').check();
    await box('PIN-3').check();
    await page.getByRole('button', { name: 'Save plan', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Save plan', exact: true })).toHaveCount(0);
    await settle(page);
    await expect(planned).toHaveCount(2);
    await toB(page);
    await showStories();
    await expect(planned).toHaveCount(0);
    await toA(page);
    await showStories();
    await expect(planned).toHaveCount(2);
    await expect(box('PIN-1')).toBeChecked();
    await expect(box('PIN-3')).toBeChecked();
    await expect(box('PIN-2')).not.toBeChecked();
});

test('a lone showAlertsPanel toggle survives A to B to A and reaches the saved preferences', async ({ page }) => {
    await openDashboard(page);
    const toggle = page.locator('.alerts-panel-toggle');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await toggle.click();
    await settle(page);
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect.poll(async () => (await savedPrefs(page)).showAlertsPanel).toBe(false);
    await toB(page);
    await toA(page);
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect((await savedPrefs(page)).showAlertsPanel).toBe(false);
});

test('A to B to A keeps the deliberate quirk: the Burndown assignee resets to all', async ({ page }) => {
    test.setTimeout(60000);
    await openDashboard(page, { burnout: true, prefs: { showStats: true, statsView: 'burnout', burnoutAssigneeFilter: 'all' } });
    const assignee = () => page.locator('.stats-view.open .stats-control-group', { hasText: 'Assignee' }).locator('select');
    await expect(assignee()).toBeVisible();
    await assignee().selectOption('alpha-owner');
    await expect(assignee()).toHaveValue('alpha-owner');
    await expect.poll(async () => (await savedPrefs(page)).burnoutAssigneeFilter).toBe('alpha-owner');
    await toB(page);
    await toA(page);
    await expect(page.locator('.stats-panel.open .stats-view-toggle').getByRole('radio', { name: 'Burndown' })).toHaveAttribute('aria-checked', 'true');
    // Original App at d0f8bc79 resets a valid saved assignee while scoped data reloads; the refactor preserves it.
    await expect(assignee()).toHaveValue('all');
});

test('a group switch keeps the stored Team selection when it differs from the cached group state (#323)', async ({ page }) => {
    test.setTimeout(60000);
    await openDashboard(page);
    const teamControl = page.locator('.view-selector .team-dropdown').first();
    await teamControl.locator('.team-dropdown-toggle').click();
    await teamControl.locator('.team-dropdown-option', { hasText: 'team-beta' }).locator('input').check();
    await page.mouse.click(8, 8);
    await expect(teamControl.locator('.team-dropdown-selection-label')).toHaveText('team-beta');
    await expect.poll(async () => (await savedPrefs(page)).selectedTeams).toEqual(['team-beta']);
    await toB(page);
    const secondTeams = (await savedPrefs(page)).selectedTeams;
    // Second shows All Teams, so on the way back the hydration guard's render-closure selection equals the stored
    // target and its first run skips, while applyGroupState queues Default's cached Beta in the same flush.
    expect(secondTeams).toEqual(['all']);
    // Another tab stores the Default scope's selection as this group's current one while Default's cached state keeps Beta.
    await page.evaluate(({ scopeKey, selectedTeams }) => {
        const key = 'jira_dashboard_team_selection_state_v1';
        const map = JSON.parse(localStorage.getItem(key) || '{}');
        map[scopeKey] = { selectedTeams, selectedTeamId: selectedTeams[0] || 'all' };
        localStorage.setItem(key, JSON.stringify(map));
    }, { scopeKey: `team-selection::${sprintId}::grp-default`, selectedTeams: secondTeams });
    // Record every Team label the switch renders, every saved Team selection and every request URL from here on.
    await page.evaluate(() => {
        const seen = window.__teamSwitchTrace = { labels: [], saves: [] };
        const read = () => document.querySelectorAll('.view-selector .team-dropdown-selection-label').forEach(node => seen.labels.push(node.textContent));
        (seen.observer = new MutationObserver(read)).observe(document.body, { subtree: true, childList: true, characterData: true });
        const setItem = seen.setItem = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key, value) {
            if (key === 'jira_dashboard_team_selection_state_v1' || key === 'jira_dashboard_ui_prefs_v1') seen.saves.push(String(value));
            return setItem.call(this, key, value);
        };
    });
    const requests = [];
    const onRequest = request => requests.push(request.url());
    page.on('request', onRequest);
    await toA(page);
    // The measured window ends here: the storage patch, the observer and the request listener are removed.
    page.off('request', onRequest);
    const trace = await page.evaluate(() => {
        const seen = window.__teamSwitchTrace;
        Storage.prototype.setItem = seen.setItem;
        seen.observer.disconnect();
        return { labels: seen.labels, saves: seen.saves };
    });
    // No render, saved selection or request in between uses Default's cached Beta: the stored selection wins at once (#323 R5).
    expect(trace.labels.filter(text => text.includes('team-beta')), 'labels rendered during the switch').toEqual([]);
    expect(trace.saves.filter(value => value.includes('team-beta') && !value.includes('"team-selection::')), 'UI preferences saved with the cached selection').toEqual([]);
    expect(trace.saves.filter(value => JSON.parse(value)[`team-selection::${sprintId}::grp-default`]?.selectedTeams?.includes('team-beta')), 'Default scope saved with the cached selection').toEqual([]);
    // The selection travels as `team`; `teamIds` is the group's own Team list.
    expect(requests.filter(url => (new URL(url).searchParams.get('team') || '').includes('team-beta')), 'requests scoped to the cached selection').toEqual([]);
    // The pre-guard App (06bb74d0) let the stored selection win over the cached group state.
    await expect.poll(async () => (await savedPrefs(page)).selectedTeams).toEqual(secondTeams);
    await expect(teamControl.locator('.team-dropdown-selection-label')).not.toHaveText('team-beta');
});
