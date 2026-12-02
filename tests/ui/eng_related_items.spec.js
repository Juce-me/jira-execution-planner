// Catch Up related-item links (plan EXEC-stats-lineage-migration, Task 2, D-L6): a read-only link control in one fixed
// 24px slot on Legacy Story rows, DELIVERY Epic rows and both Epic headers. The slot is reserved on every card while the
// workspace has a Legacy and a DELIVERY configuration, so nothing shifts when links arrive. Synthetic values only.
const path = require('path');
const esbuild = require('./fixture_bundles');
const { test, expect } = require('@playwright/test');
const { installDashboardShell } = require('./epm_view_fixture');

const baseUrl = process.env.JEP_TEST_BASE_URL || 'http://localhost:5962';
let sourceDashboardJs;

test.beforeAll(() => {
    sourceDashboardJs = esbuild.buildSync({
        entryPoints: [path.join(__dirname, '..', '..', 'frontend', 'src', 'dashboard.jsx')],
        bundle: true, write: false, format: 'iife', loader: { '.css': 'empty' },
        define: { 'process.env.NODE_ENV': '"test"' },
    }).outputFiles[0].text;
});

const LEGACY_ROLE_TYPES = {
    planning: { id: '10101', name: 'Task', hierarchyLevel: 0 }, parent: { id: '10100', name: 'Feature', hierarchyLevel: 1 },
    ancestor: { id: '10099', name: 'Initiative', hierarchyLevel: 2 }, optionalAncestor: null,
};
const DELIVERY_ROLE_TYPES = {
    planning: { id: '10002', name: 'Deliverable', hierarchyLevel: 1 }, parent: { id: '10001', name: 'Theme', hierarchyLevel: 2 },
    ancestor: { id: '12723', name: 'Objective', hierarchyLevel: 3 }, optionalAncestor: null,
};
const LEGACY = { id: 'legacy', name: 'Legacy', revision: 3, model: 'legacy', fromQuarter: null, throughQuarter: '2026Q4', roleTypes: LEGACY_ROLE_TYPES };
const DELIVERY = { id: 'delivery', name: 'DELIVERY', revision: 2, model: 'rnd_2027', fromQuarter: '2027Q1', throughQuarter: null, roleTypes: DELIVERY_ROLE_TYPES };
const LEGACY_ONLY = { ...LEGACY, throughQuarter: null };
const WIDTHS = [1100, 1280, 1440];

const lineage = (own, related, { ambiguous = false, legacyRow = true } = {}) => {
    const members = [own, ...related].sort();
    const summaries = Object.fromEntries(related.map(key => [key, `Related summary ${key}`]));
    if (ambiguous) return { id: members.join(','), headKey: null, headStatus: null, memberKeys: members, sourceKeys: [own], state: 'ambiguous', headKeys: related, summaries };
    const head = legacyRow ? related[0] : own;
    return { id: members.join(','), headKey: head, headStatus: 'In Progress', memberKeys: members, sourceKeys: members.filter(key => key !== head), state: 'valid', summaries };
};

const issue = (key, summary, epicKey, { lineageValue, assignee = true, points = 3, subtasks = false, projectKey = key.split('-')[0] } = {}) => ({
    id: key, key, fields: {
        summary, status: { name: 'In Progress' }, priority: { name: 'Medium' }, issuetype: { name: 'Story' },
        customfield_10004: points, epicKey, parentSummary: `Parent ${epicKey}`, projectKey,
        teamId: 'team-platform', teamName: 'Platform Team', updated: '2026-11-12T12:00:00.000Z',
        ...(assignee ? { assignee: { displayName: 'Sam Example', accountId: 'acc-1' } } : {}),
        ...(subtasks ? { subtaskSummary: { total: 4, done: 1, inProgress: 2 } } : {}),
        ...(lineageValue ? { lineage: lineageValue } : {}),
    },
});

const LONG = 'A deliberately long synthetic summary that keeps going until it has to be truncated in the row';
function legacyRows() {
    return [
        issue('LEG-1', LONG, 'LEG-E1', { lineageValue: lineage('LEG-1', ['DLV-10']) }),
        issue('LEG-2', 'Short', 'LEG-E1', { lineageValue: lineage('LEG-2', ['DLV-10', 'DLV-11'], { ambiguous: true }), assignee: false, points: null }),
        issue('LEG-3', 'Hidden link row with subtasks', 'LEG-E1', { subtasks: true }),
        issue('LEG-4', 'Row with dependency pills', 'LEG-E1', { lineageValue: lineage('LEG-4', ['DLV-12']) }),
        issue('LEG-5', `${LONG} without points`, 'LEG-E2', { points: null, assignee: false }),
        issue('LEG-6', 'Blocks another row', 'LEG-E2', { lineageValue: lineage('LEG-6', ['DLV-13']), points: 13 }),
    ];
}
function deliveryRows() {
    return [
        issue('DLV-10', LONG, 'DLV-I1', { lineageValue: lineage('DLV-10', ['LEG-1', 'LEG-7'], { legacyRow: false }) }),
        issue('DLV-11', 'Short', 'DLV-I1', { assignee: false, points: null }),
        issue('DLV-12', 'Delivery row with subtasks', 'DLV-I1', { subtasks: true, lineageValue: lineage('DLV-12', ['LEG-4'], { legacyRow: false }) }),
        issue('DLV-13', 'Delivery row with dependency pills', 'DLV-I2'),
        issue('DLV-14', `${LONG} two`, 'DLV-I2', { points: null }),
        issue('DLV-15', 'Blocks another delivery row', 'DLV-I2', { lineageValue: lineage('DLV-15', ['LEG-6'], { legacyRow: false }) }),
    ];
}
const epics = (legacyView) => (legacyView ? {
    'LEG-E1': { key: 'LEG-E1', summary: 'Legacy parent one', status: { name: 'In Progress' }, lineage: lineage('LEG-E1', ['DLV-I1']) },
    'LEG-E2': { key: 'LEG-E2', summary: 'Legacy parent two', status: { name: 'In Progress' } },
} : {
    'DLV-I1': { key: 'DLV-I1', summary: 'Delivery parent one', status: { name: 'In Progress' }, lineage: lineage('DLV-I1', ['LEG-E1'], { legacyRow: false }) },
    'DLV-I2': { key: 'DLV-I2', summary: 'Delivery parent two', status: { name: 'In Progress' } },
});
const dependency = (from, to, category) => ({ key: to, category, direction: 'outward', relation: category === 'block' ? 'blocks' : 'depends on', status: 'To Do', summary: `Linked ${to}`, teamName: 'Platform Team', prereqKey: from, dependentKey: to });
const dependencies = legacyView => (legacyView
    ? { 'LEG-6': [dependency('LEG-6', 'LEG-5', 'block')], 'LEG-4': [dependency('LEG-4', 'LEG-3', 'dependency')] }
    : { 'DLV-15': [dependency('DLV-15', 'DLV-14', 'block')], 'DLV-13': [dependency('DLV-13', 'DLV-12', 'dependency')] });

async function mockApp(page, { view = 'legacy', lineageOn = true, tasksDelayMs = 0, stripLinks = false } = {}) {
    const legacyView = view === 'legacy';
    const summaries = lineageOn ? [LEGACY, DELIVERY] : [LEGACY_ONLY];
    await installDashboardShell(page);
    await page.route('**/frontend/dist/dashboard.js', route => route.fulfill({ status: 200, contentType: 'application/javascript', body: sourceDashboardJs }));
    await page.addInitScript(prefs => {
        window.localStorage.setItem('jira_dashboard_ui_prefs_v1', JSON.stringify(prefs));
    }, legacyView ? { selectedView: 'eng', selectedSprint: 7, sprintName: '2026Q4', selectedQuarter: '2026Q4' }
        : { selectedView: 'eng', selectedSprint: 91, sprintName: '2027Q1', selectedQuarter: '2027Q1' });
    await page.route('**/api/**', async route => {
        const request = route.request();
        const url = new URL(request.url());
        const params = Object.fromEntries(url.searchParams.entries());
        const p = url.pathname;
        const json = (payload, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(payload) });
        if (p === '/api/auth/refresh') return route.fulfill({ status: 204, body: '' });
        if (p === '/api/auth/csrf') return json({ csrfToken: 'csrf-token' });
        if (p === '/api/analytics/context' || p === '/api/version') return json({ enabled: false });
        if (p === '/api/config') {
            const shared = { version: 1, capacity: {}, statsPriorityWeights: [], epm: { version: 2, labelPrefix: 'rnd_project_', scope: { rootGoalKey: 'ROOT-100', subGoalKeys: ['CHILD-200'] }, projects: {} } };
            return json({
                jiraUrl: 'https://jira.example', authMode: 'atlassian_oauth', projectsConfigured: true, settingsAdminOnly: false,
                userCanEditSettings: true, userCanEditEpmConfig: true, epm: shared.epm, adminContacts: ['Pat Admin'],
                viewConfig: { workspaceId: 'workspace-test', viewConfigId: 'view-test', view: { epm: shared.epm } },
                sharedConfig: shared, sharedConfigRevision: 3,
                workConfigurationsEnabled: true, workConfigurationsPromoted: true, workConfigurationSummaries: summaries,
                adminSettingsMissingByConfiguration: { legacy: [], delivery: [] },
            });
        }
        if (p === '/api/work-structure/config') return json({ workConfigurations: { version: 1, promotionRevision: 6, configurations: [] }, configRevision: 3, promoted: true, userCanEditSettings: true, featureEnabled: true });
        if (p === '/api/groups-config' && request.method() === 'GET') {
            return json({
                version: 1, groups: [{ id: 'platform', name: 'Platform', teamIds: ['team-platform'], teamLabels: { 'team-platform': ['alias_platform'] } }],
                defaultGroupId: 'platform', configRevision: 2, source: 'workspace_db',
                preferences: { customized: true, preferenceExists: true, onboardingRequired: false, onboardingDone: true, completedOnboardingModules: ['catch-up', 'configuration', 'planning', 'board', 'statistics'], visibleGroupIds: ['platform'], activeGroupId: 'platform', effectiveVisibleGroupIds: ['platform'] },
            });
        }
        if (p === '/api/groups-preferences') return json({ preferences: {} });
        if (p === '/api/sprints') {
            const id = params.configurationId || '';
            const rows = id === 'delivery' ? [{ id: 91, name: '2027Q1', state: 'active' }] : [{ id: 7, name: '2026Q4', state: 'active' }];
            return json({ sprints: rows.map(row => ({ ...row, configurationId: id })), context: { configurationId: id, configurationRevision: Number(params.configurationRevision) } });
        }
        if (p === '/api/team-catalog') return json({ catalog: { 'team-platform': { id: 'team-platform', name: 'Platform Team' } }, meta: {} });
        if (p === '/api/teams') return json({ teams: [{ id: 'team-platform', name: 'Platform Team' }] });
        if (p === '/api/tasks-with-team-name') {
            // Legacy reads its Product and Tech lanes separately; the rows live in the Product lane only.
            const visible = !params.purpose && params.project !== 'tech';
            if (visible && tasksDelayMs) await new Promise(resolve => setTimeout(resolve, tasksDelayMs));
            let rows = visible ? (legacyView ? legacyRows() : deliveryRows()) : [];
            let details = epics(legacyView);
            if (stripLinks || !lineageOn) {
                rows = rows.map(row => { const { lineage: _drop, ...fields } = row.fields; return { ...row, fields }; });
                details = Object.fromEntries(Object.entries(details).map(([key, { lineage: _drop, ...rest }]) => [key, rest]));
            }
            return json({ issues: rows, epics: details, epicsInScope: [], names: {} });
        }
        if (p === '/api/missing-info') return json({ issues: [], epics: [] });
        if (p === '/api/eng/story-readiness') return json({ schemaVersion: 1, complete: true, epics: [], scope: { groupId: params.groupId, sprintId: params.sprint } });
        if (p === '/api/dependencies') return json({ dependencies: dependencies(legacyView) });
        if (p === '/api/projects' || p === '/api/boards') return json({ projects: [], boards: [] });
        return json({});
    });
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.addStyleTag({ content: '*, *::before, *::after { animation: none !important; transition: none !important; }' });
}

const card = (page, key) => page.locator(`.task-item[data-task-key="${key}"]`);
const settle = async page => {
    await expect(page.locator('.task-item')).toHaveCount(6);
    await expect(page.locator('.task-item button[data-dep-chip]').first()).toBeVisible();
    await page.waitForTimeout(300);
};

const boxIntersects = (a, b) => a && b && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

async function storyGeometry(page) {
    return page.evaluate(() => [...document.querySelectorAll('.task-item')].map(item => {
        const rect = element => { const box = element?.getBoundingClientRect(); return box ? { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width, height: box.height } : null; };
        const slot = item.querySelector('.task-lineage-slot');
        const title = item.querySelector('.task-title');
        return {
            key: item.dataset.taskKey, item: rect(item), slot: rect(slot), title: rect(title), titleLine: parseFloat(getComputedStyle(title).lineHeight),
            keyLink: rect(item.querySelector('.task-key-link')), points: rect(item.querySelector('.task-inline-sp')),
            status: rect(item.querySelector('.task-meta .status-pill, .task-meta .status-transition')),
            remove: rect(item.querySelector('.task-remove')), control: !!slot?.querySelector('button'),
        };
    }));
}

async function expectStorySlots(page, label) {
    const rows = await storyGeometry(page);
    expect(rows.length, label).toBeGreaterThanOrEqual(6);
    const rights = rows.map(row => row.slot.right);
    for (const row of rows) {
        expect(row.slot.width, `${label} ${row.key}`).toBe(24);
        expect(row.slot.height, `${label} ${row.key}`).toBe(24);
        expect(Math.abs(row.slot.right - rights[0]), `${label} ${row.key} slot right edge`).toBeLessThanOrEqual(0.5);
        const firstLineCentre = row.title.top + Math.min(row.titleLine, row.title.height) / 2;
        expect(Math.abs((row.slot.top + row.slot.bottom) / 2 - firstLineCentre), `${label} ${row.key} vertical centre`).toBeLessThanOrEqual(1);
        for (const other of ['keyLink', 'points', 'status']) expect(boxIntersects(row.slot, row[other]), `${label} ${row.key} vs ${other}`).toBeFalsy();
    }
    return rows;
}

for (const view of ['legacy', 'delivery']) {
    test(`${view} rows and headers keep one fixed related-item slot at every desktop width`, async ({ page }) => {
        const keys = view === 'legacy' ? ['LEG-1', 'LEG-2', 'LEG-4', 'LEG-6'] : ['DLV-10', 'DLV-12', 'DLV-15'];
        await page.setViewportSize({ width: 1280, height: 1000 });
        await mockApp(page, { view });
        await settle(page);
        for (const width of WIDTHS) {
            await page.setViewportSize({ width, height: 1000 });
            await page.waitForTimeout(150);
            const rows = await expectStorySlots(page, `${view}@${width}`);
            expect(rows.filter(row => row.control).map(row => row.key).sort()).toEqual(keys);
            // The ✕ is revealed on hover and never meets the slot.
            for (const row of rows) {
                await card(page, row.key).hover();
                const box = await card(page, row.key).evaluate(item => {
                    const r = element => { const b = element.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom }; };
                    return { slot: r(item.querySelector('.task-lineage-slot')), remove: r(item.querySelector('.task-remove')), opacity: getComputedStyle(item.querySelector('.task-remove')).opacity };
                });
                expect(box.opacity).toBe('1');
                expect(boxIntersects(box.slot, box.remove), `${row.key} vs ✕`).toBeFalsy();
            }
            // 24x24 target: the centre and points 11px from it resolve to the control.
            for (const key of keys) {
                const hits = await card(page, key).evaluate(item => {
                    const button = item.querySelector('.task-lineage-slot button');
                    const b = button.getBoundingClientRect();
                    const [x, y] = [(b.left + b.right) / 2, (b.top + b.bottom) / 2];
                    return [[0, 0], [11, 0], [-11, 0], [0, 11], [0, -11]].map(([dx, dy]) => document.elementFromPoint(x + dx, y + dy)?.closest('button') === button);
                });
                expect(hits, `${view}@${width} ${key} hit area`).toEqual([true, true, true, true, true]);
            }
            // Epic headers: the slot is the first child of .epic-meta, at one right edge, on the title line, one row.
            const headers = await page.evaluate(() => [...document.querySelectorAll('.epic-block > .epic-header')].map(header => {
                const r = element => { const b = element?.getBoundingClientRect(); return b ? { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height } : null; };
                const meta = header.querySelector('.epic-meta');
                const row = [...header.querySelectorAll('.epic-title-row > *, .epic-meta > *')].filter(node => getComputedStyle(node).display !== 'none').map(node => node.getBoundingClientRect());
                return {
                    first: meta.firstElementChild.className, slot: r(meta.querySelector('.task-lineage-slot')), name: r(header.querySelector('.epic-name')),
                    status: r(meta.querySelector('.status-pill')), points: r(meta.querySelector('.epic-story-points')), control: !!meta.querySelector('.task-lineage-slot button'),
                    overflow: header.scrollWidth - header.clientWidth, topSpread: Math.max(...row.map(box => box.top)) - Math.min(...row.map(box => box.top)),
                };
            }));
            expect(headers.length).toBe(2);
            expect(headers.map(header => header.control)).toEqual([true, false]);
            for (const header of headers) {
                expect(header.first).toBe('task-lineage-slot');
                expect([header.slot.width, header.slot.height]).toEqual([24, 24]);
                // `.epic-meta` is right-aligned and its SP and assignee widths vary, so the header slot is pinned by order
                // (first child), size and line, not by a shared right edge.
                expect(header.slot.right).toBeLessThanOrEqual(header.status.left);
                expect(Math.abs((header.slot.top + header.slot.bottom) / 2 - (header.name.top + header.name.bottom) / 2)).toBeLessThanOrEqual(1);
                expect(boxIntersects(header.slot, header.status)).toBeFalsy();
                expect(boxIntersects(header.slot, header.points)).toBeFalsy();
                if (width <= 1280) {
                    expect(header.overflow, `MRT028 overflow @${width}`).toBeLessThanOrEqual(1);
                    expect(header.topSpread, `MRT028 one row @${width}`).toBeLessThanOrEqual(8);
                }
            }
        }
    });
}

test('card heights are identical with lineage on and off', async ({ browser }) => {
    const heights = {};
    for (const lineageOn of [true, false]) {
        const page = await browser.newPage();
        await mockApp(page, { lineageOn });
        await settle(page);
        if (!lineageOn) await expect(page.locator('.task-lineage-slot')).toHaveCount(0);
        heights[lineageOn] = {};
        for (const width of WIDTHS) {
            await page.setViewportSize({ width, height: 1000 });
            await page.waitForTimeout(150);
            heights[lineageOn][width] = await page.evaluate(() => [...document.querySelectorAll('.task-item, .epic-header')].map(node => node.getBoundingClientRect().height));
        }
        await page.close();
    }
    expect(heights.true).toEqual(heights.false);
});

test('the slot is reserved before link data and nothing moves when it arrives', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 1000 });
    await mockApp(page, { tasksDelayMs: 800 });
    await expect(page.locator('.task-item').first()).toBeVisible();
    const relative = () => page.evaluate(() => [...document.querySelectorAll('.task-item')].map(item => {
        const base = item.getBoundingClientRect();
        const slot = item.querySelector('.task-lineage-slot').getBoundingClientRect();
        const title = item.querySelector('.task-title').getBoundingClientRect();
        // Header-relative: dependency pills load later and may grow the detail row below, never the header.
        return [slot.left - base.left, slot.top - base.top, title.right - base.left];
    }));
    const first = await relative();
    await settle(page);
    expect(await relative()).toEqual(first);
});

test('tap under hover: none opens the popover with Jira links; ambiguous shows both keys and one neutral line; hidden shows nothing', async ({ browser }) => {
    const context = await browser.newContext({ hasTouch: true, viewport: { width: 1280, height: 1000 } });
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'hover', value: 'none' }, { name: 'pointer', value: 'coarse' }] });
    await mockApp(page);
    await settle(page);
    expect(await page.evaluate(() => matchMedia('(hover: none)').matches)).toBe(true);
    const control = card(page, 'LEG-1').getByRole('button', { name: 'Related Deliverable' });
    await control.tap();
    const dialog = page.getByRole('dialog', { name: 'Related Deliverable' });
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('a.task-key-link')).toHaveText(['DLV-10']);
    await expect(dialog.locator('a.task-key-link')).toHaveAttribute('href', 'https://jira.example/browse/DLV-10');
    await expect(dialog.locator('a.task-key-link')).toHaveAttribute('target', '_blank');
    await expect(dialog).toContainText('Related summary DLV-10');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);

    await card(page, 'LEG-2').getByRole('button', { name: 'Related Deliverable' }).tap();
    const ambiguous = page.getByRole('dialog', { name: 'Related Deliverable' });
    await expect(ambiguous.locator('a.task-key-link')).toHaveText(['DLV-10', 'DLV-11']);
    await expect(ambiguous.locator('.planning-review-guidance', { hasText: 'Linked to more than one' })).toHaveText(
        'Linked to more than one Deliverable. Keep one Relates link in Jira.');
    await page.keyboard.press('Escape');

    // Hidden or partial links: the slot stays reserved and empty, with no state text.
    for (const key of ['LEG-3', 'LEG-5']) {
        await expect(card(page, key).locator('.task-lineage-slot')).toHaveCount(1);
        await expect(card(page, key).locator('.task-lineage-slot > *')).toHaveCount(0);
        await expect(card(page, key).locator('.task-lineage-slot')).toHaveText('');
    }
    await page.locator('.epic-header').first().getByRole('button', { name: 'Related Theme' }).tap();
    await expect(page.getByRole('dialog', { name: 'Related Theme' }).locator('a.task-key-link')).toHaveText(['DLV-I1']);
    await context.close();
});

test('accessible names come from the configured entity names on both sides', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 1000 });
    await mockApp(page, { view: 'delivery' });
    await settle(page);
    await expect(card(page, 'DLV-10').locator('.task-lineage-slot button')).toHaveAttribute('aria-label', 'Related Legacy Task');
    await expect(page.locator('.epic-header .task-lineage-slot button')).toHaveAttribute('aria-label', 'Related Legacy Feature');
    // The glyph is the delivery truck (box, cab, two wheels), never a second link icon beside the key's copy-link icon.
    const glyph = await card(page, 'DLV-10').locator('.task-lineage-slot button svg').evaluate(svg => ({
        paths: svg.querySelectorAll('path').length, wheels: svg.querySelectorAll('circle').length,
        size: [svg.getBoundingClientRect().width, svg.getBoundingClientRect().height], viewBox: svg.getAttribute('viewBox'),
    }));
    expect(glyph).toEqual({ paths: 2, wheels: 2, size: [14, 14], viewBox: '0 0 24 24' });
    await card(page, 'DLV-10').locator('.task-lineage-slot button').click();
    await expect(page.getByRole('dialog', { name: 'Related Legacy Task' }).locator('a.task-key-link')).toHaveText(['LEG-1', 'LEG-7']);
    await expect(page.getByRole('dialog', { name: 'Related Legacy Task' })).not.toContainText('Linked to more than one');
});

test('a workspace without links keeps every slot empty', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 1000 });
    await mockApp(page, { stripLinks: true });
    await settle(page);
    await expect(page.locator('.task-lineage-slot')).toHaveCount(8);
    await expect(page.locator('.task-lineage-slot button')).toHaveCount(0);
});
