const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { installDashboardShell } = require('./epm_view_fixture');

// The Boards sub-tab, mounted for real (unlike
// tests/ui/group_board_composer.spec.js, which renders the composer through a standalone harness
// because nothing mounted it yet). This spec exercises the real dashboard.jsx: the tab wiring,
// the Save gate (an empty column blocks Save, a Min/Max breach does not), and the round trip of
// `board` through POST /api/groups-config.

const baseUrl = process.env.JEP_TEST_BASE_URL || 'http://127.0.0.1:5050';
const screenshotDir = path.join(__dirname, '..', '..', 'test-results', 'eng-group-board-settings-tab');

let fixture;

test.beforeAll(async () => {
    fs.mkdirSync(screenshotDir, { recursive: true });
    fixture = await import('../fixtures/groupBoardReference.mjs');
});

function requestBody(request) {
    try {
        return request.postDataJSON();
    } catch (_) {
        return null;
    }
}

// Expands a { statusName: count } map into synthetic sprint-scoped epics, the same shape the
// dashboard buckets into `epicsByStatus` for the composer's Min/Max preview.
function epicsFromCounts(counts) {
    const epics = [];
    let n = 0;
    Object.entries(counts).forEach(([statusName, count]) => {
        for (let i = 0; i < count; i += 1) {
            n += 1;
            epics.push({ key: `EPC-${n}`, status: { name: statusName } });
        }
    });
    return epics;
}

function baseGroupsConfig() {
    return {
        version: 1,
        groups: [
            {
                id: 'northwind',
                name: 'Northwind',
                teamIds: ['team-a'],
                missingInfoComponents: [],
                excludedCapacityEpics: [],
                adHocCapacityEpics: [],
                teamLabels: {},
                board: fixture.referenceBoard(),
            },
            {
                id: 'southridge',
                name: 'Southridge',
                teamIds: ['team-b'],
                missingInfoComponents: [],
                excludedCapacityEpics: [],
                adHocCapacityEpics: [],
                teamLabels: {},
            },
        ],
        defaultGroupId: 'northwind',
        configRevision: 2,
        source: 'workspace_db',
        preferences: {
            customized: true,
            preferenceExists: true,
            onboardingRequired: false,
            onboardingDone: true,
            completedOnboardingModules: ['catch-up', 'configuration', 'planning', 'board', 'statistics'],
            visibleGroupIds: ['northwind', 'southridge'],
            activeGroupId: 'northwind',
            effectiveVisibleGroupIds: ['northwind', 'southridge'],
        },
    };
}

async function mockConfigSettings(page, { groupsConfig = baseGroupsConfig() } = {}) {
    const calls = [];
    const epicsInScope = epicsFromCounts(fixture.REFERENCE_EPICS_BY_STATUS);

    await installDashboardShell(page);
    await page.addInitScript(() => {
        window.localStorage.setItem('jira_dashboard_ui_prefs_v1', JSON.stringify({
            selectedView: 'eng',
            selectedSprint: 42,
        }));
    });
    await page.route('**/api/**', async route => {
        const request = route.request();
        const url = new URL(request.url());
        calls.push({
            method: request.method(),
            pathname: url.pathname,
            body: requestBody(request),
        });
        const json = (body, status = 200) => route.fulfill({
            status,
            contentType: 'application/json',
            body: JSON.stringify(body),
        });

        if (url.pathname === '/api/auth/refresh') return route.fulfill({ status: 204, body: '' });
        if (url.pathname === '/api/auth/csrf') return json({ csrfToken: 'csrf-token' });
        if (url.pathname === '/api/eng/story-readiness') {
            return json({ schemaVersion: 1, complete: true, scope: {}, epics: [] });
        }
        if (url.pathname === '/api/analytics/context') return json({ enabled: false });
        if (url.pathname === '/api/version') return json({ enabled: false });
        if (url.pathname === '/api/config') return json({
            jiraUrl: 'https://jira.example',
            projectsConfigured: true,
            settingsAdminOnly: false,
            userCanEditSettings: true,
            userCanEditEpmConfig: true,
            epm: { version: 2, labelPrefix: 'rnd_project_', scope: { rootGoalKey: '', subGoalKeys: [] }, projects: {} },
        });
        if (url.pathname === '/api/groups-config' && request.method() === 'GET') return json(groupsConfig);
        if (url.pathname === '/api/groups-config' && request.method() === 'POST') {
            // Stateful, so a reload's GET reflects what was just saved (the round-trip test).
            const savedBody = requestBody(request);
            groupsConfig.groups = savedBody.groups;
            groupsConfig.defaultGroupId = savedBody.defaultGroupId;
            groupsConfig.configRevision = (groupsConfig.configRevision || 0) + 1;
            return json({
                ...savedBody,
                configRevision: groupsConfig.configRevision,
                source: 'workspace_db',
                preferences: groupsConfig.preferences,
            });
        }
        if (url.pathname === '/api/groups-preferences') return json({ preferences: groupsConfig.preferences });
        if (url.pathname === '/api/epm/config' && request.method() === 'GET') return json({
            version: 2, labelPrefix: 'rnd_project_', scope: { rootGoalKey: '', subGoalKeys: [] }, projects: {},
        });
        if (url.pathname === '/api/epm/scope') return json({ cloudId: 'synthetic-cloud', error: '' });
        if (url.pathname === '/api/epm/goals') return json({ goals: [], error: '' });
        if (url.pathname === '/api/epm/projects/configuration') return json({ projects: [] });
        if (url.pathname === '/api/sprints') return json({ sprints: [{ id: 42, name: '2026Q2 Sprint 42', state: 'active' }] });
        if (url.pathname === '/api/tasks-with-team-name') return json({ issues: [], epics: {}, epicsInScope });
        if (url.pathname === '/api/missing-info') return json({ issues: [], epics: [] });
        if (url.pathname === '/api/team-catalog') return json({
            catalog: {
                'team-a': { id: 'team-a', name: 'Team A' },
                'team-b': { id: 'team-b', name: 'Team B' },
            },
            meta: { updatedAt: '2026-09-02T09:00:00Z', sprintId: '42', source: 'sprint' },
        });
        if (url.pathname === '/api/projects/selected') return json({ selected: [{ key: 'DEMO', type: 'product' }] });
        if (url.pathname === '/api/board-config' && request.method() === 'GET') return json({ boardId: fixture.REFERENCE_BOARD_ID, boardName: 'Delivery Board' });
        if (url.pathname === '/api/board-config/statuses') return json(fixture.referenceStatusesResponse());
        if (url.pathname === '/api/stats/priority-weights-config') return json({ weights: [] });
        if (url.pathname === '/api/capacity/config') return json({});
        if (url.pathname === '/api/sprint-field/config') return json({ fieldId: 'customfield_10020', fieldName: 'Sprint' });
        if (url.pathname === '/api/parent-name-field/config') return json({ fieldId: 'customfield_10021', fieldName: 'Parent Link' });
        if (url.pathname === '/api/story-points-field/config') return json({ fieldId: 'customfield_10022', fieldName: 'Story points' });
        if (url.pathname === '/api/team-field/config') return json({ fieldId: 'customfield_10023', fieldName: 'Team' });
        if (url.pathname === '/api/delivery-owner-field/config') return json({ fieldId: 'customfield_11147', fieldName: 'Delivery Owner' });
        if (url.pathname === '/api/issue-types/config') return json({ issueTypes: ['Story'] });
        return json({});
    });

    return calls;
}

async function openBoardsTab(page, dialog) {
    await dialog.getByRole('tab', { name: 'Board' }).click();
    await expect(page.locator('#department-settings-boards-panel')).toBeVisible();
}

test('a newly added column goes before Done and can move left after save and reload', async ({ page }) => {
    const calls = await mockConfigSettings(page);
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Manage Departments' }).click();
    let dialog = page.getByRole('dialog').first();
    await openBoardsTab(page, dialog);
    await dialog.getByRole('button', { name: '+ Add column', exact: true }).click();
    await dialog.locator('.board-columns').evaluate(node => { node.scrollLeft = node.scrollWidth; });
    await page.waitForTimeout(200);
    await dialog.locator('.group-board-composer').screenshot({
        path: path.join(screenshotDir, `new-column-${process.env.JEP_BOARD_COLUMN_BASE_REF ? 'before' : 'after'}.png`),
        animations: 'disabled',
    });
    const names = () => dialog.locator('.board-column-name').evaluateAll(nodes => nodes.map(node => node.value));
    await expect.poll(names).toEqual([
        'To do', 'Analysis', 'Ready to start', 'Accepted in Q', 'External block', 'In progress', 'New column', 'Done',
    ]);
    const added = dialog.locator('.board-column').nth(6);
    const id = await added.getAttribute('data-column-id');
    await added.locator('.board-column-name').fill('Review');
    await added.getByRole('button', { name: '+ Add status' }).click();
    await added.locator('.board-pick button[data-status="In Progress"]').click();
    const handle = dialog.locator(`[data-column-id="${id}"] .board-column-drag`);
    await handle.focus();
    await page.keyboard.press('Alt+ArrowLeft');
    await expect.poll(names).toEqual([
        'To do', 'Analysis', 'Ready to start', 'Accepted in Q', 'External block', 'Review', 'In progress', 'Done',
    ]);
    await dialog.getByRole('button', { name: /^Save$/ }).click();
    await expect(dialog).toHaveCount(0);
    const save = calls.find(call => call.method === 'POST' && call.pathname === '/api/groups-config');
    expect(save.body.groups.find(group => group.id === 'northwind').board.columns.map(column => column.name))
        .toEqual(['To do', 'Analysis', 'Ready to start', 'Accepted in Q', 'External block', 'Review', 'In progress', 'Done']);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Manage Departments' }).click();
    dialog = page.getByRole('dialog').first();
    await openBoardsTab(page, dialog);
    await expect.poll(names).toEqual([
        'To do', 'Analysis', 'Ready to start', 'Accepted in Q', 'External block', 'Review', 'In progress', 'Done',
    ]);
    await dialog.locator(`[data-column-id="${id}"] .board-column-drag`).focus();
    await page.keyboard.press('Alt+ArrowLeft');
    await expect.poll(names).toEqual([
        'To do', 'Analysis', 'Ready to start', 'Accepted in Q', 'Review', 'External block', 'In progress', 'Done',
    ]);
});

test('Boards is a leaf tab under Departments, distinct from the top-level tab bar', async ({ page }) => {
    await mockConfigSettings(page);
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Manage Departments' }).click();
    const dialog = page.getByRole('dialog').first();

    const boardsTab = dialog.getByRole('tab', { name: 'Board' });
    await expect(boardsTab).toHaveAttribute('id', 'department-settings-boards-tab');
    // Boards must not also appear as a top-level tab (Admin / Departments / Connections / EPM).
    await expect(dialog.getByRole('button', { name: 'Board', exact: true })).toHaveCount(0);

    await openBoardsTab(page, dialog);
    await expect(dialog.locator('.group-board-composer')).toBeVisible();
});

test('selecting a group in the Boards tab scopes the composer, and switching groups switches its columns', async ({ page }) => {
    await mockConfigSettings(page);
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Manage Departments' }).click();
    const dialog = page.getByRole('dialog').first();
    await openBoardsTab(page, dialog);

    await expect(dialog.locator('.group-pane-left .group-pane-title')).toHaveText('Departments');
    await expect(dialog.getByPlaceholder('Search Departments or Teams...')).toBeVisible();

    // Northwind (the default active group) has the 7-column reference board.
    await expect(dialog.locator('.board-column')).toHaveCount(7);

    await dialog.locator('.group-pane-list .group-list-item', { hasText: 'Southridge' }).click();
    // Southridge has no board: zero columns, and the composer's own empty-board message.
    await expect(dialog.locator('.board-column')).toHaveCount(0);
    await expect(dialog.getByText('This Department has no board configured. Add a column to compose one.')).toBeVisible();

    await dialog.locator('.group-pane-list .group-list-item', { hasText: 'Northwind' }).click();
    await expect(dialog.locator('.board-column')).toHaveCount(7);
});

test('a group with no board configured renders honestly in the Boards tab', async ({ page }) => {
    await mockConfigSettings(page);
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Manage Departments' }).click();
    const dialog = page.getByRole('dialog').first();

    await dialog.locator('.group-pane-list .group-list-item', { hasText: 'Southridge' }).click();
    await openBoardsTab(page, dialog);
    await expect(dialog.locator('.board-column')).toHaveCount(0);
    await expect(dialog.getByText('This Department has no board configured. Add a column to compose one.')).toBeVisible();
});

test('an empty column blocks Save with the validation banner; a Min/Max breach does not', async ({ page }) => {
    await mockConfigSettings(page);
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Manage Departments' }).click();
    const dialog = page.getByRole('dialog').first();
    await openBoardsTab(page, dialog);

    const saveButton = dialog.getByRole('button', { name: /^Save$/ });
    const validationBanner = dialog.locator('.group-modal-validation');
    // Positional, not hasText: the column name lives in an <input> value, which is invisible to
    // text-content matching — the reference fixture's first column is "To do" (statuses: ["To Do"]).
    const toDoColumn = dialog.locator('.board-column').first();

    // A harmless rename makes the draft dirty without touching any status, so the reference
    // config's two pre-existing breaches (Analysis under min, In progress over max) can be
    // observed not blocking Save on their own — Save starting disabled with "No changes to
    // save" would otherwise make this assertion vacuous.
    await toDoColumn.locator('.board-column-name').fill('To do!');
    await expect(dialog.locator('.board-column.is-breach')).toHaveCount(2);
    await expect(saveButton).toBeEnabled();
    await expect(validationBanner).toHaveCount(0);

    // Empty the same column by removing its only status.
    await toDoColumn.locator('.component-chip .remove-btn').first().click();
    await expect(toDoColumn).toHaveClass(/is-empty/);

    await expect(saveButton).toBeDisabled();
    await expect(validationBanner).toContainText('has no statuses');

    // Undo by putting the status back — Save must recover.
    await toDoColumn.getByRole('button', { name: '+ Add status' }).click();
    await toDoColumn.getByRole('button', { name: /To Do/ }).click();
    await expect(saveButton).toBeEnabled();
    await expect(validationBanner).toHaveCount(0);
});

test('a min above its max is a schema error that blocks Save, distinct from a Min/Max breach', async ({ page }) => {
    await mockConfigSettings(page);
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Manage Departments' }).click();
    const dialog = page.getByRole('dialog').first();
    await openBoardsTab(page, dialog);

    const saveButton = dialog.getByRole('button', { name: /^Save$/ });
    const validationBanner = dialog.locator('.group-modal-validation');
    const toDoColumn = dialog.locator('.board-column').first();
    const minInput = toDoColumn.locator('.board-column-limits input').first();
    const maxInput = toDoColumn.locator('.board-column-limits input').nth(1);

    // D24's other severity: unlike a Min/Max breach (asserted above never blocking Save), a
    // schema-invalid min > max is validateComposerBoard's own error and must block Save.
    await minInput.fill('10');
    await minInput.blur();
    await maxInput.fill('5');
    await maxInput.blur();

    await expect(saveButton).toBeDisabled();
    await expect(validationBanner).toContainText('has a min above its max');
});

test('keyboard Save validates the focused Board limit and preserves invalid input across tabs', async ({ page }) => {
    const calls = await mockConfigSettings(page);
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Manage Departments' }).click();
    const dialog = page.getByRole('dialog').first();
    await openBoardsTab(page, dialog);
    const column = dialog.locator('.board-column').first();
    await column.locator('.board-column-name').fill('Backlog');
    const min = column.locator('.board-column-limits input').first();
    await min.fill('-2');
    await min.press('Control+s');
    await expect(dialog.locator('.group-modal-validation')).toContainText('whole number');
    await dialog.getByRole('tab', { name: 'Setup' }).click();
    await expect(dialog.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
    await openBoardsTab(page, dialog);
    await expect(min).toHaveValue('-2');
    const writes = () => calls.filter(call => call.method === 'POST' && call.pathname === '/api/groups-config');
    expect(writes()).toHaveLength(0);
    await min.fill('3');
    await min.press('Control+s');
    await expect(dialog).toHaveCount(0);
    expect(writes()).toHaveLength(1);
    expect(writes()[0].body.groups.find(group => group.id === 'northwind').board.columns[0].min).toBe(3);
});

test('editing columns round-trips through POST /api/groups-config and survives a reload', async ({ page }) => {
    const groupsConfig = baseGroupsConfig();
    groupsConfig.groups[0].board.doneEpicRetentionDays = 90;
    const calls = await mockConfigSettings(page, { groupsConfig });
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Manage Departments' }).click();
    let dialog = page.getByRole('dialog').first();
    await openBoardsTab(page, dialog);

    await dialog.locator('.board-column').first().locator('.board-column-name').fill('Backlog');
    await dialog.getByLabel('Default on drop for In progress').selectOption('In Progress');
    await dialog.getByLabel('Default on drop for Done').selectOption('Done');
    await dialog.getByRole('button', { name: /^Save$/ }).click();
    await expect(dialog).toHaveCount(0);

    const save = calls.find(call => call.method === 'POST' && call.pathname === '/api/groups-config');
    expect(save).toBeTruthy();
    const savedGroup = save.body.groups.find(g => g.id === 'northwind');
    expect(savedGroup.board).toBeTruthy();
    expect(savedGroup.board.columns.find(c => c.name === 'Backlog')).toBeTruthy();
    expect(savedGroup.board.doneEpicRetentionDays).toBe(90);

    // Survives a reload: the next GET returns the same saved shape, and the composer reflects it.
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Manage Departments' }).click();
    dialog = page.getByRole('dialog').first();
    await openBoardsTab(page, dialog);
    await expect(dialog.getByLabel('Default on drop for In progress')).toHaveValue('In Progress');
    await expect(dialog.getByLabel('Default on drop for Done')).toHaveValue('Done');
    await dialog.getByLabel('Default on drop for Done').scrollIntoViewIfNeeded();
    await dialog.locator('.board-columns').screenshot({ path: `${screenshotDir}/drop-defaults.png`, animations: 'disabled' });
    await expect(dialog.locator('.board-column').first().locator('.board-column-name')).toHaveValue('Backlog');
});

test('Department actions stay compact with contextual help and confirm deletion before editing', async ({ page }) => {
    await mockConfigSettings(page);
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Manage Departments' }).click();
    const dialog = page.getByRole('dialog').first();
    await dialog.getByRole('button', { name: 'Field help' }).click();
    const more = dialog.locator('[data-department-heading] summary');
    await more.click();
    const menu = dialog.getByRole('group', { name: 'Department actions' });
    const buttons = menu.getByRole('button');
    await expect(buttons).toHaveText(['Duplicate', 'Export JSON', 'Import JSON', 'Delete Department']);
    const box = await menu.boundingBox();
    expect(box.width).toBeLessThan(260);
    expect(box.height).toBeLessThan(190);
    for (const [index, hint] of [/including Teams/, /saved settings/, /Save to apply/, /Sprint reviews/].entries()) {
        const action = buttons.nth(index);
        await expect(action).toHaveAccessibleDescription(hint);
        await action.hover();
        await expect(dialog.locator('[data-field-help-row]')).toContainText(hint);
        expect(await menu.boundingBox()).toEqual(box);
    }
    await buttons.first().focus();
    await expect(dialog.locator('[data-field-help-row]')).toContainText('including Teams');
    let warning;
    page.once('dialog', async prompt => { warning = prompt.message(); await prompt.dismiss(); });
    await buttons.last().click();
    expect(warning).toMatch(/when you save.*Sprint review data.*Archive/s);
    await page.keyboard.press('Escape');
    await expect(more).toBeFocused();
    await expect(menu).toBeHidden();
    await more.click();
    await dialog.locator('[data-department-heading] strong').click();
    await expect(menu).toBeHidden();
});

test('Export JSON downloads only the selected saved group instead of the unsaved draft', async ({ page }) => {
    const calls = await mockConfigSettings(page);
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Manage Departments' }).click();
    const dialog = page.getByRole('dialog').first();

    await dialog.locator('.group-pane-list .group-list-item', { hasText: 'Southridge' }).click();
    await dialog.getByRole('textbox', { name: 'Department name' }).fill('Unsaved draft name');
    const initialGetCount = calls.filter(call => call.method === 'GET' && call.pathname === '/api/groups-config').length;
    const downloadPromise = page.waitForEvent('download', { timeout: 5000 });
    await dialog.locator('[data-department-heading] summary').click();
    await dialog.getByRole('button', { name: 'Export JSON' }).click();
    const download = await downloadPromise;

    await expect.poll(() => calls.filter(call => call.method === 'GET' && call.pathname === '/api/groups-config').length)
        .toBe(initialGetCount + 1);
    expect(download.suggestedFilename()).toBe('group-southridge.json');
    const exported = JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
    expect(exported).toEqual({
        version: 2,
        group: {
            id: 'southridge',
            name: 'Southridge',
            teamIds: ['team-b'],
            missingInfoComponents: [],
            allocationTypes: [],
            excludedCapacityEpics: [],
            adHocCapacityEpics: [],
            teamLabels: {},
        },
    });
});

test('Import JSON updates only a newly created selected group and preserves sibling groups', async ({ page }) => {
    const calls = await mockConfigSettings(page);
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Manage Departments' }).click();
    let dialog = page.getByRole('dialog').first();

    await dialog.getByRole('button', { name: '+ Add Department' }).click();
    await expect(dialog.getByRole('textbox', { name: 'Department name' })).toHaveValue('New Department');
    await dialog.locator('[data-department-heading] summary').click();
    await dialog.getByRole('button', { name: 'Import JSON' }).click();
    await dialog.locator('textarea').fill(JSON.stringify({
        version: 1,
        group: {
            id: 'source-group',
            name: 'Source group',
            teamIds: ['team-c'],
            missingInfoComponents: ['Needs refinement'],
            excludedCapacityEpics: ['DEMO-1'],
            adHocCapacityEpics: ['DEMO-2'],
            teamLabels: { 'team-c': 'team-c-label' },
        },
    }));
    page.once('dialog', prompt => prompt.accept());
    await dialog.getByRole('button', { name: 'Apply Import' }).click();

    await page.waitForTimeout(200);
    // Modal-open Team hydration POSTs /api/team-catalog on the legacy backend since #196 (11c18401); Import itself writes nothing.
    expect(calls.filter(call => call.method === 'POST' && !['/api/auth/refresh', '/api/team-catalog'].includes(call.pathname))).toHaveLength(0);
    await expect(dialog.locator('.group-pane-list .group-list-item')).toHaveCount(3);
    await expect(dialog.locator('.group-pane-list .group-list-item', { hasText: 'Northwind' })).toBeVisible();
    await expect(dialog.locator('.group-pane-list .group-list-item', { hasText: 'Southridge' })).toBeVisible();
    await expect(dialog.getByRole('textbox', { name: 'Department name' })).toHaveValue('New Department');
    await expect(dialog.getByRole('button', { name: /^Save$/ })).toBeEnabled();
    await dialog.getByRole('button', { name: /^Save$/ }).click();
    await expect(dialog).toHaveCount(0);

    const save = calls.find(call => call.method === 'POST' && call.pathname === '/api/groups-config');
    // A version-1 scalar Team label in the imported JSON is saved as a version-2 alias array.
    expect(save.body).toEqual({
        version: 2,
        baseRevision: 2,
        groups: [
            {
                id: 'northwind',
                name: 'Northwind',
                teamIds: ['team-a'],
                missingInfoComponents: [],
                allocationTypes: [],
                excludedCapacityEpics: [],
                adHocCapacityEpics: [],
                teamLabels: {},
                // Stored boards always carry the default Done Epic retention since #176 (e9a1c480).
                board: { ...fixture.referenceBoard(), doneEpicRetentionDays: 28 },
            },
            {
                id: 'southridge',
                name: 'Southridge',
                teamIds: ['team-b'],
                missingInfoComponents: [],
                allocationTypes: [],
                excludedCapacityEpics: [],
                adHocCapacityEpics: [],
                teamLabels: {},
            },
            {
                id: 'new-department',
                name: 'New Department',
                teamIds: ['team-c'],
                missingInfoComponents: ['Needs refinement'],
                allocationTypes: [],
                excludedCapacityEpics: ['DEMO-1'],
                adHocCapacityEpics: ['DEMO-2'],
                teamLabels: { 'team-c': ['team-c-label'] },
            },
        ],
        defaultGroupId: 'northwind',
    });

    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Manage Departments' }).click();
    dialog = page.getByRole('dialog').first();
    await expect(dialog.locator('.group-pane-list .group-list-item')).toHaveCount(3);
    await expect(dialog.locator('.group-pane-list .group-list-item', { hasText: 'New Department' })).toBeVisible();
});

test('deleting every column preserves an explicit empty board and blocks Save', async ({ page }) => {
    const calls = await mockConfigSettings(page);
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Manage Departments' }).click();
    const dialog = page.getByRole('dialog').first();
    await openBoardsTab(page, dialog);

    for (let i = 0; i < 7; i += 1) {
        await dialog.locator('.board-column .remove-btn[title="Delete column"]').first().click();
    }
    await expect(dialog.locator('.board-column')).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: /^Save$/ })).toBeDisabled();
    await expect(dialog.locator('.group-modal-validation')).toContainText('A board needs at least one column.');
    expect(calls.some(call => call.method === 'POST' && call.pathname === '/api/groups-config')).toBe(false);
});

test('reference configuration screenshot with element-level text-clip assertions', async ({ page }) => {
    await mockConfigSettings(page);
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Manage Departments' }).click();
    const dialog = page.getByRole('dialog').first();
    await openBoardsTab(page, dialog);
    await expect(dialog.locator('.board-column')).toHaveCount(7);

    // Let CSS transitions settle before capturing.
    await page.waitForTimeout(300);

    const clipped = await dialog.locator(
        '.group-modal-meta, .group-modal-warning, .board-add-status, .board-column-limits label, .component-name, .board-add-column'
    ).evaluateAll((nodes) => nodes
        .filter((node) => node.offsetParent !== null)
        .filter((node) => node.scrollWidth > node.clientWidth + 1)
        .map((node) => `${node.className}@${Math.round(node.getBoundingClientRect().width)}px`));
    expect(clipped).toEqual([]);

    await dialog.screenshot({ path: `${screenshotDir}/boards-tab-reference-configuration.png`, animations: 'disabled' });
});

test('the Boards split uses the shared Department panes, and the composer pane scrolls to reach its full content', async ({ page }) => {
    // A short viewport guarantees the reference board's stacked sections (columns, unmapped pool,
    // preview, messages) overflow the fixed-height modal, regardless of how much content the
    // reference fixture happens to carry.
    await page.setViewportSize({ width: 1280, height: 480 });
    await mockConfigSettings(page);
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Manage Departments' }).click();
    const dialog = page.getByRole('dialog').first();
    await openBoardsTab(page, dialog);
    await expect(dialog.locator('.board-column')).toHaveCount(7);
    await page.waitForTimeout(300);

    // The 24/76 split Department setup uses (.group-pane-left / .group-pane-right), not an accidental
    // near-even split from two classes with no stylesheet rule.
    const leftPane = dialog.locator('.group-pane-left');
    const rightPane = dialog.locator('.group-pane-right');
    const [leftBox, rightBox] = await Promise.all([leftPane.boundingBox(), rightPane.boundingBox()]);
    const totalWidth = leftBox.width + rightBox.width;
    expect(leftBox.width / totalWidth).toBeGreaterThan(0.22);
    expect(leftBox.width / totalWidth).toBeLessThan(0.26);
    expect(rightBox.width / totalWidth).toBeGreaterThan(0.74);
    expect(rightBox.width / totalWidth).toBeLessThan(0.78);

    // The composer pane itself must be the scrolling container (overflow-y: auto), not the
    // overflow: hidden modal body above it — otherwise content past the fold is unreachable.
    const [scrollHeight, clientHeight] = await rightPane.evaluate((node) => [node.scrollHeight, node.clientHeight]);
    expect(scrollHeight).toBeGreaterThan(clientHeight);

    // Reachability, proven by interaction, not just geometry: scroll to and click + Add column.
    const addColumnButton = dialog.locator('.board-add-column');
    await addColumnButton.scrollIntoViewIfNeeded();
    await addColumnButton.click();
    await expect(dialog.locator('.board-column')).toHaveCount(8);
});

test('overflowing Board columns expose controls and route wheel input by scroll boundary', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 480 });
    await mockConfigSettings(page);
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Manage Departments' }).click();
    const dialog = page.getByRole('dialog').first();
    await openBoardsTab(page, dialog);
    await expect(dialog.locator('.board-column')).toHaveCount(7);

    const rail = dialog.locator('.board-columns');
    const pane = dialog.locator('.group-pane-right');
    const left = dialog.getByRole('button', { name: 'Scroll board columns left' });
    const right = dialog.getByRole('button', { name: 'Scroll board columns right' });
    const movePointerOverVisibleRail = async (requestedX = 180, requestedY = 100) => {
        const [currentRailBox, currentPaneBox] = await Promise.all([rail.boundingBox(), pane.boundingBox()]);
        await page.mouse.move(
            currentRailBox.x + Math.min(requestedX, currentRailBox.width - 3),
            Math.min(currentRailBox.y + requestedY, currentPaneBox.y + currentPaneBox.height - 3),
        );
    };
    await expect(left).toBeVisible();
    await expect(left).toBeDisabled();
    await expect(right).toBeEnabled();
    await expect(left).toHaveAttribute('aria-controls', await rail.getAttribute('id'));
    await expect(left).toHaveClass(/icon-button--md/);
    await expect(right).toHaveClass(/icon-button--md/);
    for (const control of [left, right]) {
        const box = await control.boundingBox();
        expect(Math.round(box.width)).toBe(28);
        expect(Math.round(box.height)).toBe(28);
        expect(await control.evaluate((node) => getComputedStyle(node).marginRight)).toBe('0px');
    }
    const desktopGeometry = await dialog.evaluate((node) => {
        const paneNode = node.querySelector('.group-pane-right');
        const toolbar = node.querySelector('.board-columns-toolbar');
        const railNode = node.querySelector('.board-columns');
        const controls = [...node.querySelectorAll('.board-columns-scroll-controls button')];
        const paneBox = paneNode.getBoundingClientRect();
        const toolbarBox = toolbar.getBoundingClientRect();
        const railRect = railNode.getBoundingClientRect();
        return {
            toolbarInsidePane: toolbarBox.left >= paneBox.left - 1 && toolbarBox.right <= paneBox.right + 1,
            railInsidePane: railRect.left >= paneBox.left - 1 && railRect.right <= paneBox.right + 1,
            controlsInsideToolbar: controls.every((control) => {
                const box = control.getBoundingClientRect();
                return box.left >= toolbarBox.left - 1 && box.right <= toolbarBox.right + 1;
            }),
            controlsSeparated: controls[0].getBoundingClientRect().right <= controls[1].getBoundingClientRect().left,
            dialogFits: node.scrollWidth <= node.clientWidth + 1,
            documentFits: document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
        };
    });
    expect(desktopGeometry).toEqual({
        toolbarInsidePane: true,
        railInsidePane: true,
        controlsInsideToolbar: true,
        controlsSeparated: true,
        dialogFits: true,
        documentFits: true,
    });

    const restingLeft = await rail.evaluate((node) => node.scrollLeft);
    const expectedStep = await rail.evaluate((node) => {
        const column = node.querySelector('.board-column');
        return column.getBoundingClientRect().width + (parseFloat(getComputedStyle(node).columnGap) || 0);
    });
    const railBox = await rail.boundingBox();
    await movePointerOverVisibleRail(railBox.width - 3);
    await page.waitForTimeout(100);
    await expect(rail).toHaveJSProperty('scrollLeft', restingLeft);

    await right.focus();
    await page.keyboard.press('Enter');
    await expect.poll(async () => Math.abs(
        (await rail.evaluate((node) => node.scrollLeft)) - expectedStep,
    )).toBeLessThanOrEqual(1);
    await expect(left).toBeEnabled();
    await expect(pane).toHaveJSProperty('scrollTop', 0);

    await left.click();
    await expect.poll(() => rail.evaluate((node) => node.scrollLeft)).toBeLessThanOrEqual(1);

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await right.click();
    expect(Math.abs((await rail.evaluate((node) => node.scrollLeft)) - expectedStep)).toBeLessThanOrEqual(1);
    await page.emulateMedia({ reducedMotion: 'no-preference' });

    await rail.evaluate((node) => { node.scrollLeft = 0; });
    await movePointerOverVisibleRail();
    await page.mouse.wheel(120, 0);
    await expect.poll(() => rail.evaluate((node) => node.scrollLeft)).toBeGreaterThan(0);
    expect(await rail.evaluate((node) => node.scrollLeft)).toBeLessThanOrEqual(140);
    await expect(pane).toHaveJSProperty('scrollTop', 0);

    const wheelUnits = await rail.evaluate((node) => {
        const dispatch = (deltaY, deltaMode, extra = {}) => {
            node.scrollLeft = 0;
            const event = new WheelEvent('wheel', {
                bubbles: true,
                cancelable: true,
                deltaY,
                deltaMode,
                ...extra,
            });
            const allowed = node.dispatchEvent(event);
            return { cancelled: !allowed, left: node.scrollLeft };
        };
        return {
            line: dispatch(3, WheelEvent.DOM_DELTA_LINE),
            page: dispatch(1, WheelEvent.DOM_DELTA_PAGE),
            zoom: dispatch(120, WheelEvent.DOM_DELTA_PIXEL, { ctrlKey: true }),
            pageExpected: Math.min(node.clientWidth, node.scrollWidth - node.clientWidth),
        };
    });
    expect(wheelUnits.line.cancelled).toBe(true);
    expect(wheelUnits.line.left).toBeGreaterThanOrEqual(40);
    expect(wheelUnits.page.cancelled).toBe(true);
    expect(Math.abs(wheelUnits.page.left - wheelUnits.pageExpected)).toBeLessThanOrEqual(1);
    expect(wheelUnits.zoom).toEqual({ cancelled: false, left: 0 });

    await rail.evaluate((node) => { node.scrollLeft = 0; });
    await expect(left).toBeDisabled();
    await movePointerOverVisibleRail();
    await page.mouse.wheel(0, 260);
    await expect.poll(() => rail.evaluate((node) => node.scrollLeft)).toBeGreaterThan(0);
    await expect(pane).toHaveJSProperty('scrollTop', 0);

    const beforeReverse = await rail.evaluate((node) => node.scrollLeft);
    await page.mouse.wheel(0, -120);
    await expect.poll(() => rail.evaluate((node) => node.scrollLeft)).toBeLessThan(beforeReverse);
    await expect(pane).toHaveJSProperty('scrollTop', 0);

    await pane.evaluate((node) => { node.scrollTop = 200; });
    await rail.evaluate((node) => { node.scrollLeft = 0; });
    await page.mouse.wheel(0, -120);
    await expect.poll(() => pane.evaluate((node) => node.scrollTop)).toBeLessThan(200);

    await pane.evaluate((node) => { node.scrollTop = 0; });
    await rail.evaluate((node) => { node.scrollLeft = node.scrollWidth; });
    await expect(right).toBeDisabled();
    await movePointerOverVisibleRail();
    await page.mouse.wheel(0, 260);
    await expect.poll(() => pane.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);

    await pane.evaluate((node) => { node.scrollTop = 0; });
    await rail.evaluate((node) => { node.scrollLeft = 0; });
    await dialog.locator('.board-column').first().locator('.board-add-status').click();
    const picker = dialog.locator('.board-column').first().locator('.board-pick');
    expect(await picker.evaluate((node) => node.scrollHeight)).toBeGreaterThan(
        await picker.evaluate((node) => node.clientHeight),
    );
    await picker.hover();
    const pickerPaneTop = await pane.evaluate((node) => node.scrollTop);
    await page.mouse.wheel(0, 120);
    await expect.poll(() => picker.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
    await expect(rail).toHaveJSProperty('scrollLeft', 0);
    await expect(pane).toHaveJSProperty('scrollTop', pickerPaneTop);

    await picker.locator('xpath=..').locator('.board-add-status').click();
    await pane.evaluate((node) => { node.scrollTop = 0; });
    await page.waitForTimeout(300);
    await dialog.screenshot({
        path: `${screenshotDir}/boards-tab-horizontal-scroll-controls.png`,
        animations: 'disabled',
    });

    await dialog.locator('.group-pane-list .group-list-item', { hasText: 'Southridge' }).click();
    await expect(dialog.locator('.board-columns-scroll-controls')).toHaveCount(0);

    // The full rail fits three default columns. Constrain it to exercise the exact 2→3 overflow boundary.
    await pane.evaluate(node => { node.style.maxWidth = '540px'; });
    await dialog.getByRole('button', { name: 'Reset to default columns' }).click();
    await expect(dialog.locator('.board-columns-scroll-controls')).toBeVisible();
    await dialog.locator('.board-column .remove-btn[title="Delete column"]').first().click();
    await expect(dialog.locator('.board-columns-scroll-controls')).toHaveCount(0);

    await page.setViewportSize({ width: 1028, height: 760 });
    // Exercise a constrained composer pane inside a supported desktop viewport.
    await pane.evaluate((node) => { node.style.maxWidth = '420px'; });
    await expect(dialog.locator('.board-columns-scroll-controls')).toBeVisible();
    const narrowGeometry = await dialog.evaluate((node) => {
        const paneNode = node.querySelector('.group-pane-right');
        const toolbar = node.querySelector('.board-columns-toolbar');
        const controls = [...node.querySelectorAll('.board-columns-scroll-controls button')];
        const paneBox = paneNode.getBoundingClientRect();
        const toolbarBox = toolbar.getBoundingClientRect();
        return {
            toolbarInsidePane: toolbarBox.left >= paneBox.left - 1 && toolbarBox.right <= paneBox.right + 1,
            controlsInsideToolbar: controls.every((control) => {
                const box = control.getBoundingClientRect();
                return box.left >= toolbarBox.left - 1 && box.right <= toolbarBox.right + 1;
            }),
            dialogFits: node.scrollWidth <= node.clientWidth + 1,
            documentFits: document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
        };
    });
    expect(narrowGeometry).toEqual({
        toolbarInsidePane: true,
        controlsInsideToolbar: true,
        dialogFits: true,
        documentFits: true,
    });
    await page.waitForTimeout(300);
    await dialog.screenshot({
        path: `${screenshotDir}/boards-tab-horizontal-scroll-controls-narrow.png`,
        animations: 'disabled',
    });
    await right.focus();
    await pane.evaluate((node) => { node.style.removeProperty('max-width'); });
    await page.setViewportSize({ width: 1280, height: 480 });
    await expect(dialog.locator('.board-columns-scroll-controls')).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: 'Reset to default columns' })).toBeFocused();

    await pane.evaluate((node) => { node.scrollTop = 0; });
    await movePointerOverVisibleRail();
    await page.mouse.wheel(0, 120);
    await expect(rail).toHaveJSProperty('scrollLeft', 0);
    await expect.poll(() => pane.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);

    await pane.evaluate(node => { node.style.maxWidth = '540px'; });
    await dialog.getByRole('button', { name: '+ Add column' }).click();
    await expect(dialog.locator('.board-columns-scroll-controls')).toBeVisible();
});


// normalizeGroupsConfig (groupConfigUtils.js) shallow-copies an imported board's columns without
// normalizing members, so any element shape valid JSON allows can reach
// fromStoredBoard/validateComposerBoard as-is. These two rows are the ones that actually throw
// pre-fix: `column` itself null (fromStoredBoard's own `column.id`), and — the row below this
// table — a well-formed column whose `statuses` array holds a non-string entry, which survives
// unfiltered into <StatusPill label={status}> and crashes React on render. (A string/number/
// boolean/array column, or a well-formed object with wrong-typed scalar fields, was already safe
// before this fix — JS property access on a non-null object or an autoboxed primitive never
// throws — so those shapes are covered as contract/totality assertions in
// tests/test_group_board_model.js rather than padded into this table as if they reproduced a
// crash here.)
const malformedImportedColumnShapes = [
    ['an object missing statuses', { name: 'A' }],
    ['a null column', null],
];

malformedImportedColumnShapes.forEach(([label, columnShape]) => {
    test(`a malformed imported board (${label}) shows a validation message instead of crashing the app`, async ({ page }) => {
        await mockConfigSettings(page);
        await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
        await page.getByRole('button', { name: 'Manage Departments' }).click();
        const dialog = page.getByRole('dialog').first();

        await dialog.locator('[data-department-heading] summary').click();
        await dialog.getByRole('button', { name: 'Import JSON' }).click();
        const malformed = JSON.stringify({
            groups: [{ id: 'x', name: 'Imported group', board: { columns: [columnShape] } }],
        });
        await dialog.locator('textarea').fill(malformed);
        page.once('dialog', prompt => prompt.accept());
        await dialog.getByRole('button', { name: 'Apply Import' }).click();

        // Must not white-screen: the dialog and its Save gate stay present and responsive, with a
        // validation message rather than a silent crash.
        await expect(dialog).toBeVisible();
        await expect(dialog.getByRole('button', { name: /^Save$/ })).toBeDisabled();
        // A lone column is the terminal column, which may be empty since #176 (e9a1c480).
        await expect(dialog.locator('.group-modal-validation')).toContainText('needs a valid column id');
    });
});

test('a non-string status entry in an imported column shows the board instead of crashing composer render', async ({ page }) => {
    // Distinct from the table above: this column is otherwise well-formed (has a name), so it
    // never trips the validation-memo crash — the crash this closes is one hop further, inside
    // GroupBoardSettings actually rendering the column's statuses as <StatusPill> children.
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await mockConfigSettings(page);
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Manage Departments' }).click();
    const dialog = page.getByRole('dialog').first();

    await dialog.locator('[data-department-heading] summary').click();
    await dialog.getByRole('button', { name: 'Import JSON' }).click();
    const malformed = JSON.stringify({
        group: { id: 'x', name: 'Imported group', board: { columns: [{ name: 'A', statuses: [{}] }] } },
    });
    await dialog.locator('textarea').fill(malformed);
    page.once('dialog', prompt => prompt.accept());
    await dialog.getByRole('button', { name: 'Apply Import' }).click();
    await expect(dialog).toBeVisible();

    await dialog.getByRole('tab', { name: 'Board' }).click();
    await expect(dialog.locator('#department-settings-boards-panel')).toBeVisible();
    // The malformed status was dropped, not coerced into a fake string status: one empty column.
    await expect(dialog.locator('.board-column')).toHaveCount(1);
    await expect(dialog.locator('.board-column').first()).toHaveClass(/is-empty/);
    expect(pageErrors).toEqual([]);
});

/* ── Use column colours for statuses (#244) ─────────────────────────────────────────────────── */

const inheritCheckbox = (dialog) => dialog.getByRole('checkbox', { name: 'Use column colours for statuses' });

// The active Department's name renders as an input, so only an inactive one matches by text.
async function selectDepartment(dialog, name) {
    const item = dialog.locator('.group-pane-list .group-list-item', { hasText: name });
    if (await item.count()) await item.click();
}

// Northwind's saved board carries the flag; Southridge has no board at all.
function flaggedGroupsConfig() {
    const config = baseGroupsConfig();
    config.groups[0].board = { ...fixture.referenceBoard(), doneEpicRetentionDays: 28, inheritColumnColours: true };
    return config;
}

test('the colour flag follows the selected Department: switching groups isolates it and a no-board Department shows it disabled', async ({ page }) => {
    await mockConfigSettings(page, { groupsConfig: flaggedGroupsConfig() });
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Manage Departments' }).click();
    const dialog = page.getByRole('dialog').first();
    await openBoardsTab(page, dialog);
    await expect(inheritCheckbox(dialog)).toBeChecked();
    await expect(inheritCheckbox(dialog)).toBeEnabled();

    await selectDepartment(dialog, 'Southridge');
    await expect(dialog.locator('.board-column')).toHaveCount(0);
    await expect(inheritCheckbox(dialog)).not.toBeChecked();
    await expect(inheritCheckbox(dialog)).toBeDisabled();
    await expect(dialog.locator('.group-visible-helper', { hasText: 'Add a column first.' })).toBeVisible();

    await selectDepartment(dialog, 'Northwind');
    await expect(inheritCheckbox(dialog)).toBeChecked();
});

test('Export JSON carries the flag for the selected Department only', async ({ page }) => {
    await mockConfigSettings(page, { groupsConfig: flaggedGroupsConfig() });
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Manage Departments' }).click();
    const dialog = page.getByRole('dialog').first();

    const exportGroup = async (name, filename) => {
        await selectDepartment(dialog, name);
        const download = page.waitForEvent('download', { timeout: 5000 });
        await dialog.locator('[data-department-heading] summary').click();
        await dialog.getByRole('button', { name: 'Export JSON' }).click();
        const file = await download;
        expect(file.suggestedFilename()).toBe(filename);
        return JSON.parse(fs.readFileSync(await file.path(), 'utf8')).group;
    };
    const northwind = await exportGroup('Northwind', 'group-northwind.json');
    expect(northwind.board.inheritColumnColours).toBe(true);
    const southridge = await exportGroup('Southridge', 'group-southridge.json');
    expect(Object.hasOwn(southridge, 'board')).toBe(false);
});

test('Import JSON replaces only the selected Department board, flag included, and leaves siblings alone', async ({ page }) => {
    await mockConfigSettings(page, { groupsConfig: flaggedGroupsConfig() });
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Manage Departments' }).click();
    const dialog = page.getByRole('dialog').first();
    const importInto = async (name, group) => {
        await dialog.getByRole('tab', { name: 'Setup' }).click();
        await selectDepartment(dialog, name);
        await dialog.locator('[data-department-heading] summary').click();
        await dialog.getByRole('button', { name: 'Import JSON' }).click();
        await dialog.locator('textarea').fill(JSON.stringify({ version: 1, group }));
        page.once('dialog', prompt => prompt.accept());
        await dialog.getByRole('button', { name: 'Apply Import' }).click();
    };

    // A flagged board into Southridge (which had none).
    await importInto('Southridge', {
        id: 'source', name: 'Source', teamIds: ['team-b'],
        board: { ...fixture.referenceBoard(), doneEpicRetentionDays: 28, inheritColumnColours: true },
    });
    await openBoardsTab(page, dialog);
    await selectDepartment(dialog, 'Southridge');
    await expect(inheritCheckbox(dialog)).toBeChecked();
    await selectDepartment(dialog, 'Northwind');
    await expect(inheritCheckbox(dialog)).toBeChecked();

    // An import without a board drops the whole board, flag included, from the selected Department only.
    await importInto('Northwind', { id: 'source', name: 'Source', teamIds: ['team-a'] });
    await openBoardsTab(page, dialog);
    await selectDepartment(dialog, 'Northwind');
    await expect(dialog.locator('.board-column')).toHaveCount(0);
    await expect(inheritCheckbox(dialog)).not.toBeChecked();
    await selectDepartment(dialog, 'Southridge');
    await expect(inheritCheckbox(dialog)).toBeChecked();
});
