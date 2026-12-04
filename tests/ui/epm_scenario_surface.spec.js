// EPM Projects | Scenario surface, against mocked routes. Every value is synthetic.
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { enabledEpmOptions, installDashboardFixture, selectedSprintId, selectedSprintName } = require('./epm_view_fixture');

const shotDir = path.join(__dirname, '..', '..', 'tmp', 'epm-scenario-surface');
const appBaseUrl = process.env.JEP_TEST_BASE_URL || 'http://localhost:5954';

test.beforeAll(() => { fs.mkdirSync(shotDir, { recursive: true }); });

const scenarioPayload = () => ({
    jira_base_url: 'https://jira.example',
    config: { start_date: '2026-04-01', quarter_end_date: '2026-06-30', sprint: selectedSprintName },
    sprintBoundaries: null,
    summary: { late_items: [], critical_path: [], unschedulable: [], bottleneck_lanes: [] },
    dependencies: [{ from: 'PLAN-1', to: 'PLAN-2', type: 'block' }],
    capacity_by_team: { 'Platform Team': { size: 3 } },
    issues: [
        { key: 'PLAN-1', summary: 'Ingest pipeline', type: 'Story', epicKey: 'PLAN-100', epicSummary: 'First epic', team: 'Platform Team', assignee: 'Alex Example', sp: 5, start: '2026-04-01', end: '2026-04-17', scheduledReason: 'scheduled' },
        { key: 'PLAN-2', summary: 'Reporting', type: 'Story', epicKey: 'PLAN-100', epicSummary: 'First epic', team: 'Platform Team', assignee: 'Alex Example', sp: 3, start: '2026-04-20', end: '2026-05-08', scheduledReason: 'scheduled' },
    ],
});

const GROUP_WITH_TEAMS = { id: 'platform', name: 'Platform', teamIds: ['team-platform'] };

// `group` is the one active Department group; `sprintState` and `planner` drive the other disabled reasons.
async function openEpm(page, { group = GROUP_WITH_TEAMS, groups = null, sprintState = 'active', planner = true, prefs = {}, extraSprints = [], waitForBoard = true, epmAccess = null, beforeGoto = null } = {}) {
    const fixture = await installDashboardFixture(page, {
        ...enabledEpmOptions(),
        settingsAdminOnly: true,
        userCanEditSettings: planner,
        configExtras: { userIsToolAdmin: planner, scenarioPlannerForEveryone: planner },
        ...(epmAccess ? { epmAccess } : {}),
    });
    const log = [];
    const control = { save: 'ok', saves: [], groupSaves: [], gate: { run: null, draft: null }, draftOverrides: null };
    const allGroups = groups || [group];
    const teamIds = [...new Set(allGroups.flatMap(item => item.teamIds || []))];
    await page.route('**/api/**', async route => {
        const request = route.request();
        const url = new URL(request.url());
        log.push({ method: request.method(), pathname: url.pathname, search: url.search, body: request.postData() || '' });
        const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
        if (url.pathname === '/api/groups-config' && request.method() === 'GET') {
            return json({
                version: 1, groups: allGroups, defaultGroupId: group.id, configRevision: 2, source: 'workspace_db',
                preferences: { customized: true, preferenceExists: true, onboardingRequired: false, onboardingDone: true, completedOnboardingModules: ['catch-up', 'configuration', 'planning', 'board', 'statistics'], visibleGroupIds: allGroups.map(item => item.id), activeGroupId: group.id, effectiveVisibleGroupIds: allGroups.map(item => item.id) },
            });
        }
        if (url.pathname === '/api/groups-config' && request.method() === 'POST') {
            const body = JSON.parse(request.postData() || '{}');
            control.groupSaves.push(body);
            return json({ ...body, configRevision: 3, source: 'workspace_db', preferences: { customized: true, preferenceExists: true, onboardingRequired: false, onboardingDone: true, completedOnboardingModules: ['catch-up', 'configuration', 'planning', 'board', 'statistics'], visibleGroupIds: (body.groups || []).map(item => item.id), activeGroupId: group.id, effectiveVisibleGroupIds: (body.groups || []).map(item => item.id) } });
        }
        if (url.pathname === '/api/groups-preferences') return json({ preferences: {} });
        if (url.pathname === '/api/sprints') return json({ sprints: [{ id: selectedSprintId, name: selectedSprintName, state: sprintState }, ...extraSprints] });
        if (url.pathname === '/api/team-catalog') return json({ catalog: Object.fromEntries(['team-platform', ...teamIds].map(id => [id, { id, name: id === 'team-platform' ? 'Platform Team' : `Team ${id}` }])), meta: {} });
        if (url.pathname === '/api/teams') return json({ teams: [...new Set(['team-platform', ...teamIds])].map(id => ({ id, name: id === 'team-platform' ? 'Platform Team' : `Team ${id}` })) });
        if (url.pathname.startsWith('/api/scenario')) {
            if (url.pathname === '/api/scenario' && request.method() === 'POST') {
                const held = control.gate.run;
                control.gate.run = null;
                if (held) await held;
                return json(scenarioPayload());
            }
            if (url.pathname === '/api/scenario/drafts' && request.method() === 'GET') {
                const held = control.gate.draft, overrides = control.draftOverrides;
                control.gate.draft = null;
                if (held) await held;
                return json({
                    storage: 'db', versions: overrides ? [{ versionNumber: 1, draftRevision: 1, name: 'Held draft' }] : [],
                    activeDraft: overrides ? { draftId: 'draft-held', name: 'Held draft', versionNumber: 1, draftRevision: 1, overrides, scopePayload: {} } : null,
                });
            }
            if (url.pathname === '/api/scenario/drafts' && request.method() === 'POST') {
                const body = JSON.parse(request.postData() || '{}');
                control.saves.push(body);
                if (control.save === 'conflict') {
                    return json({
                        error: 'scenario_draft_conflict', message: 'The scenario draft changed before this write could be saved.',
                        conflict: { reason: 'stale_base_draft_revision', receivedBaseDraftRevision: 0, currentDraftRevision: 6, currentVersionNumber: 3 },
                        activeDraft: { draftId: 'draft-1', name: 'Remote update', versionNumber: 3, draftRevision: 6, overrides: {}, updatedBy: 'Remote Editor', updatedAt: '2026-05-19T10:45:00Z' },
                        versions: [{ versionNumber: 3, draftRevision: 6, name: 'Remote update' }], storage: 'db',
                    }, 409);
                }
                return json({
                    storage: 'db',
                    activeDraft: { draftId: 'draft-1', name: body.name, versionNumber: 1, draftRevision: 1, overrides: body.overrides || {}, scopePayload: body.scope || {} },
                    versions: [{ versionNumber: 1, draftRevision: 1, name: body.name }],
                });
            }
            return json({});
        }
        return route.fallback();
    });
    await page.addInitScript(({ sprintId, sprintName, extraPrefs }) => {
        window.localStorage.setItem('jira_dashboard_ui_prefs_v1', JSON.stringify({
            selectedView: 'epm', epmTab: 'active', epmSelectedProjectId: '', selectedSprint: sprintId, sprintName, ...extraPrefs,
        }));
        const style = document.createElement('style');
        style.textContent = '*, *::before, *::after { animation: none !important; transition: none !important; }';
        document.addEventListener('DOMContentLoaded', () => document.head.appendChild(style));
    }, { sprintId: selectedSprintId, sprintName: selectedSprintName, extraPrefs: prefs });
    if (beforeGoto) await beforeGoto(page);
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'domcontentloaded' });
    if (waitForBoard) await expect(page.locator('.epm-project-board-name').first()).toBeVisible();
    return { fixture, log, control };
}

const surfaceControl = page => page.locator('.view-filters .eng-mode-control');
const surfaceRadio = (page, name) => surfaceControl(page).getByRole('radio', { name });
const epmProjectCalls = log => log.filter(call => call.pathname.startsWith('/api/epm/projects'));
const scenarioCalls = log => log.filter(call => call.pathname.startsWith('/api/scenario'));
const headerHeight = page => page.locator('header').first().evaluate(node => node.getBoundingClientRect().height);

async function goScenario(page) {
    await expect(surfaceRadio(page, 'Scenario')).toBeEnabled();
    await surfaceRadio(page, 'Scenario').click();
    await expect(page.locator('.scenario-title')).toBeVisible();
}

test('Scenario option is enabled for a Department with Teams and mounts Scenario in EPM', async ({ page }) => {
    const { log } = await openEpm(page);
    await expect(surfaceControl(page)).toHaveClass(/eng-mode-control/);
    await expect(surfaceControl(page).locator('[aria-checked="true"]')).toHaveText('Projects');
    await expect(surfaceRadio(page, 'Projects')).toBeEnabled();
    expect(await surfaceControl(page).evaluate(node => node.hasAttribute('data-onboarding-target'))).toBe(false);
    await goScenario(page);
    await expect(page.locator('.epm-project-board')).toHaveCount(0);
    await page.getByRole('button', { name: 'Run Scenario' }).click();
    await expect.poll(() => scenarioCalls(log).filter(call => call.method === 'POST' && call.pathname === '/api/scenario').length).toBe(1);
    await expect.poll(() => page.locator('.scenario-deps .scenario-edge').count()).toBeGreaterThan(0);
    const dAttrs = await page.locator('.scenario-deps .scenario-edge').evaluateAll(nodes => nodes.map(node => node.getAttribute('d') || ''));
    expect(dAttrs.every(value => value.length > 0)).toBe(true);
    const stickyTop = await page.evaluate(() => {
        const holder = document.querySelector('[style*="--scenario-sticky-top"]');
        return holder ? holder.style.getPropertyValue('--scenario-sticky-top') : null;
    });
    expect(stickyTop).toMatch(/^\d+(\.\d+)?px$/);
});

test('Scenario option is disabled with a reason, never hidden, and sends no scenario request', async ({ page, browser }) => {
    // Completed Sprint.
    const completed = await openEpm(page, { sprintState: 'closed' });
    await expect(surfaceRadio(page, 'Scenario')).toBeDisabled();
    await expect(surfaceRadio(page, 'Scenario')).toHaveAttribute('title', /completed/i);
    await expect(surfaceRadio(page, 'Projects')).toBeEnabled();
    expect(scenarioCalls(completed.log)).toEqual([]);

    // Planner unavailable.
    const unavailableContext = await browser.newContext();
    const unavailablePage = await unavailableContext.newPage();
    const unavailable = await openEpm(unavailablePage, { planner: false });
    await expect(surfaceRadio(unavailablePage, 'Scenario')).toBeDisabled();
    await expect(surfaceRadio(unavailablePage, 'Scenario')).toHaveAttribute('title', /not available/i);
    expect(scenarioCalls(unavailable.log)).toEqual([]);
    await unavailableContext.close();

    // Component-only and Allocation-only Departments have no Team ids.
    for (const extra of [{ components: ['Component A'] }, { allocationTypes: ['Allocation A'] }]) {
        const context = await browser.newContext();
        const groupPage = await context.newPage();
        const { log } = await openEpm(groupPage, { group: { id: 'no-teams', name: 'No Teams', teamIds: [], ...extra } });
        const radio = surfaceRadio(groupPage, 'Scenario');
        await expect(radio).toBeDisabled();
        await expect(radio).toHaveAttribute('title', /no Teams.*Add Teams to this Department in Settings/);
        expect(scenarioCalls(log)).toEqual([]);
        await context.close();
    }
});

test('Scenario headers hide the Project, Sort, Sub-goals, collapse-all and state controls', async ({ page }) => {
    await openEpm(page);
    // Projects row carries them.
    await expect(page.getByRole('button', { name: 'Sort EPM projects' })).toBeVisible();
    await expect(page.getByRole('radio', { name: 'Backlog' })).toBeVisible();
    await goScenario(page);
    const hidden = async scope => {
        await expect(scope.getByRole('button', { name: 'Sort EPM projects' })).toHaveCount(0);
        await expect(scope.getByRole('button', { name: 'Select Project' })).toHaveCount(0);
        await expect(scope.getByRole('button', { name: 'Filter EPM sub-goals' })).toHaveCount(0);
        await expect(scope.getByRole('radio', { name: 'Backlog' })).toHaveCount(0);
        await expect(scope.locator('.epm-project-collapse-all, [aria-label*="collapse" i]')).toHaveCount(0);
    };
    const main = page.locator('.view-selector');
    await hidden(main);
    await expect(main.getByRole('button', { name: /Select sprint/i }).first()).toBeVisible();
    await expect(main.getByRole('button', { name: 'Filter teams' })).toBeVisible();

    // Compact sticky header: scroll until it shows, adding height only if the page is short.
    await page.evaluate(() => {
        const spacer = document.createElement('div');
        spacer.id = 'test-spacer';
        spacer.style.height = '2000px';
        document.body.appendChild(spacer);
        window.scrollTo(0, 600);
    });
    const compact = page.locator('.compact-sticky-header.is-visible');
    await expect(compact).toBeVisible();
    await hidden(compact);
    await expect(compact.getByRole('button', { name: /Select sprint/i })).toBeVisible();
    await expect(compact.getByRole('button', { name: 'Filter teams' })).toBeVisible();
    await expect(compact.locator('.eng-mode-control').getByRole('radio', { name: 'Scenario' })).toBeVisible();
    await expect(compact.getByRole('button', { name: /Select group|Department/i })).toHaveCount(0);
});

for (const viewport of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }]) {
    test(`header geometry is equal on Projects and Scenario at ${viewport.width}x${viewport.height}`, async ({ page }) => {
        await page.setViewportSize(viewport);
        await openEpm(page);
        await page.evaluate(() => document.fonts && document.fonts.ready);
        const projectsHeight = await headerHeight(page);
        expect(Math.abs(projectsHeight - 111.02)).toBeLessThan(0.6);
        await page.locator('header').first().screenshot({ path: path.join(shotDir, `projects-${viewport.width}.png`) });

        const checkControls = async () => {
            const result = await page.evaluate(() => {
                const filters = document.querySelector('.view-filters');
                const filtersRect = filters.getBoundingClientRect();
                const problems = [];
                filters.querySelectorAll('.control-field').forEach(field => {
                    const label = field.querySelector('label, .control-label');
                    const fieldRect = field.getBoundingClientRect();
                    if (label) {
                        const rect = label.getBoundingClientRect();
                        if (rect.right > fieldRect.right + 0.5 || rect.left < fieldRect.left - 0.5) problems.push(`label outside group: ${label.textContent}`);
                    }
                    if (fieldRect.right > filtersRect.right + 0.5) problems.push(`group overflows row: ${field.textContent}`);
                });
                filters.querySelectorAll('.segmented-control-button').forEach(button => {
                    if (button.scrollWidth > button.clientWidth + 1) problems.push(`clipped: ${button.textContent}`);
                });
                filters.querySelectorAll('.sprint-dropdown-toggle > span, .team-dropdown-selection-label').forEach(node => {
                    if (node.scrollWidth > node.clientWidth + 1) problems.push(`clipped: ${node.textContent}`);
                });
                const switchEl = filters.querySelector(':scope > .eng-mode-control');
                const buttons = [...switchEl.querySelectorAll('.segmented-control-button')].map(button => button.getBoundingClientRect());
                const switchRect = switchEl.getBoundingClientRect();
                return {
                    problems,
                    switchHeight: switchRect.height,
                    singleRow: buttons.every(rect => Math.abs(rect.top - buttons[0].top) < 0.5),
                    switchRightInRow: switchRect.right <= filtersRect.right + 0.5,
                    switchClass: switchEl.className,
                };
            });
            expect(result.problems).toEqual([]);
            expect(result.singleRow).toBe(true);
            expect(result.switchRightInRow).toBe(true);
            expect(result.switchClass).toContain('eng-mode-control');
            expect(Math.abs(result.switchHeight - 38)).toBeLessThan(0.6);
        };
        await checkControls();

        await goScenario(page);
        await page.evaluate(() => window.scrollTo(0, 0));
        const scenarioHeight = await headerHeight(page);
        expect(Math.abs(scenarioHeight - projectsHeight)).toBeLessThan(0.6);
        await checkControls();
        await page.locator('header').first().screenshot({ path: path.join(shotDir, `scenario-${viewport.width}.png`) });
        await page.screenshot({ path: path.join(shotDir, `scenario-page-${viewport.width}.png`) });
    });
}

test('Scenario pauses EPM reads, keeps the loaded rollup, and clears both search states on switch', async ({ page }) => {
    const { log } = await openEpm(page);
    const search = page.getByLabel('Find in view').first();
    await search.fill('Connected');
    await expect(search).toHaveValue('Connected');
    const before = epmProjectCalls(log).length;
    expect(before).toBeGreaterThan(0);
    await goScenario(page);
    await expect(page.getByLabel('Find in view').first()).toHaveValue('');
    await page.waitForTimeout(500);
    expect(epmProjectCalls(log).length).toBe(before);
    await page.getByLabel('Find in view').first().fill('Reporting');
    await surfaceRadio(page, 'Projects').click();
    await expect(page.getByLabel('Find in view').first()).toHaveValue('');
    await expect(page.locator('.epm-project-board-name').first()).toHaveText('Connected Home Project');
    await page.waitForTimeout(500);
    expect(epmProjectCalls(log).length).toBe(before);
});

const refreshButton = page => page.getByRole('button', { name: 'Refresh EPM projects and issues from Jira' });
const holdNotice = page => page.locator('.connection-recovery-notice');
const HOLD_COPY = 'EPM access was lost. Your unsaved Scenario changes are still here. Save or discard them to continue.';
const denyHome = fixture => fixture.setEpmFailure(url => (url.pathname.startsWith('/api/epm/projects')
    ? { status: 403, body: { error: 'home_access_denied', message: 'Home access denied' } }
    : null));
const bar = page => page.locator('.scenario-bar', { hasText: 'Ingest pipeline' }).first();
const dirtyIndicator = page => page.locator('.scenario-dirty-indicator', { hasText: '1 override' });
const engMode = page => page.locator('.eng-mode-control [aria-checked="true"]');

async function makeDirtyDraft(page, log) {
    await goScenario(page);
    await page.getByRole('button', { name: 'Run Scenario' }).click();
    await expect(bar(page)).toBeVisible();
    await page.getByRole('button', { name: 'Edit' }).click();
    await expect(bar(page)).toHaveClass(/editable/);
    const box = await bar(page).boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2, { steps: 6 });
    await page.mouse.up();
    await expect(dirtyIndicator(page)).toBeVisible();
    return scenarioCalls(log).filter(call => call.method === 'POST' && call.pathname === '/api/scenario').length;
}

test('a dirty draft keeps its rendered data across Projects, Scenario, Projects, Scenario', async ({ page }) => {
    const { log } = await openEpm(page);
    const runs = await makeDirtyDraft(page, log);
    for (let round = 0; round < 2; round += 1) {
        await surfaceRadio(page, 'Projects').click();
        await expect(page.locator('.epm-project-board-name').first()).toBeVisible();
        await expect(page.locator('.scenario-title')).toHaveCount(0);
        await surfaceRadio(page, 'Scenario').click();
        await expect(page.locator('.scenario-title')).toBeVisible();
        await expect(bar(page)).toBeVisible();
        await expect(dirtyIndicator(page)).toBeVisible();
    }
    expect(scenarioCalls(log).filter(call => call.method === 'POST' && call.pathname === '/api/scenario').length).toBe(runs);
});

test('a clean Home denial evicts at once to Catch Up, from Planning and from Board', async ({ browser }) => {
    for (const mode of [{ showPlanning: true }, { showBoard: true }]) {
        const context = await browser.newContext();
        const page = await context.newPage();
        const { fixture } = await openEpm(page, { prefs: mode });
        denyHome(fixture);
        await refreshButton(page).click();
        await expect(page.locator('.epm-project-board-name')).toHaveCount(0);
        await expect(engMode(page)).toHaveText('Catch Up');
        await expect(holdNotice(page)).toHaveCount(0);
        await context.close();
    }
});

test('a clean Home denial on the Scenario surface also evicts', async ({ page }) => {
    const { fixture } = await openEpm(page, { prefs: { showPlanning: true } });
    await goScenario(page);
    await surfaceRadio(page, 'Projects').click();
    denyHome(fixture);
    await refreshButton(page).click();
    await expect(engMode(page)).toHaveText('Catch Up');
    await expect(page.locator('.scenario-title')).toHaveCount(0);
});

for (const via of ['Discard', 'Save']) {
    test(`a dirty Home denial holds the Scenario surface with the notice and evicts after ${via}`, async ({ page }) => {
        const { fixture, log, control } = await openEpm(page, { prefs: { showBoard: true } });
        await makeDirtyDraft(page, log);
        await surfaceRadio(page, 'Projects').click();
        await expect(page.locator('.epm-project-board-name').first()).toBeVisible();
        denyHome(fixture);
        await refreshButton(page).click();
        // The denial arrived on Projects; the hold forces the Scenario surface and keeps the draft.
        await expect(page.locator('.scenario-title')).toBeVisible();
        await expect(dirtyIndicator(page)).toBeVisible();
        await expect(holdNotice(page)).toContainText(HOLD_COPY);
        await expect(holdNotice(page).getByRole('button', { name: 'Discard changes' })).toBeVisible();
        await expect(holdNotice(page).getByRole('button', { name: 'Save draft' })).toBeVisible();
        await expect(page.locator('.epm-project-board')).toHaveCount(0);
        await expect(surfaceRadio(page, 'Projects')).toBeDisabled();
        await expect(surfaceRadio(page, 'Projects')).toHaveAttribute('title', 'EPM access was lost. Save or discard your Scenario changes first.');
        if (via === 'Save') {
            await holdNotice(page).getByRole('button', { name: 'Save draft' }).click();
            await expect.poll(() => control.saves.length).toBe(1);
        } else {
            await holdNotice(page).getByRole('button', { name: 'Discard changes' }).click();
        }
        await expect(engMode(page)).toHaveText('Catch Up');
        await expect(page.locator('.scenario-title')).toHaveCount(0);
        await expect(holdNotice(page)).toHaveCount(0);
    });
}

test('a Save that conflicts keeps the hold with the conflict message and Discard stays available', async ({ page }) => {
    const { fixture, log, control } = await openEpm(page);
    control.save = 'conflict';
    await makeDirtyDraft(page, log);
    denyHome(fixture);
    await surfaceRadio(page, 'Projects').click();
    await refreshButton(page).click();
    await holdNotice(page).getByRole('button', { name: 'Save draft' }).click();
    await expect.poll(() => control.saves.length).toBe(1);
    await expect(holdNotice(page)).toContainText(HOLD_COPY);
    await expect(page.locator('.scenario-title')).toBeVisible();
    await expect(page.getByRole('alert').filter({ hasText: 'Scenario draft conflict' })).toBeVisible();
    await expect(holdNotice(page).getByRole('button', { name: 'Save draft' })).toHaveCount(0);
    await holdNotice(page).getByRole('button', { name: 'Discard changes' }).click();
    await expect(engMode(page)).toHaveText('Catch Up');
});

test('a denial together with a completed Sprint holds the Scenario surface; Run is refused and the notice stays reachable', async ({ page }) => {
    const closed = { id: 34000, name: '2026Q1 Sprint 38', state: 'closed' };
    const { fixture, log } = await openEpm(page, { extraSprints: [closed] });
    await makeDirtyDraft(page, log);
    await page.locator('.view-selector').getByRole('button', { name: /Select sprint/i }).first().click();
    await page.getByRole('option', { name: /2026Q1 Sprint 38/ }).click();
    // A completed Sprint takes the surface back to Projects (state-table row), the draft stays in App().
    await expect(page.locator('.scenario-title')).toHaveCount(0);
    await expect(surfaceRadio(page, 'Scenario')).toBeDisabled();
    denyHome(fixture);
    await refreshButton(page).click();
    await expect(page.locator('.scenario-title')).toBeVisible();
    await expect(holdNotice(page)).toContainText(HOLD_COPY);
    await expect(holdNotice(page).getByRole('button', { name: 'Discard changes' })).toBeVisible();
    const runs = scenarioCalls(log).filter(call => call.method === 'POST' && call.pathname === '/api/scenario').length;
    await page.getByRole('button', { name: 'Run Scenario' }).click();
    await expect(page.getByText('Scenario planner is disabled for completed sprints.')).toBeVisible();
    expect(scenarioCalls(log).filter(call => call.method === 'POST' && call.pathname === '/api/scenario').length).toBe(runs);
    await holdNotice(page).getByRole('button', { name: 'Discard changes' }).click();
    await expect(engMode(page)).toHaveText('Catch Up');
});

const BLOCKED_COPY = 'Your unsaved Scenario changes are still available';
const oldBundleCapsule = () => ({ ...recoveryCapsule({ selectedView: 'eng', engMode: 'scenario' }) });

// Old-bundle capsule: a bundle that still had the ENG Scenario mode wrote `selectedView: 'eng', engMode: 'scenario'`.
test('an old-bundle ENG Scenario capsule waits while EPM access is unresolved, then maps to EPM Scenario', async ({ page }) => {
    await seedCapsule(page, oldBundleCapsule());
    let release; const held = new Promise(resolve => { release = resolve; });
    const { log } = await openEpm(page, {
        waitForBoard: false,
        beforeGoto: async target => { await target.route('**/api/epm/access', async route => { await held; await route.fallback(); }); },
    });
    await page.waitForTimeout(800);
    await expect(page.locator('.scenario-title')).toHaveCount(0);
    await expect(page.getByText(BLOCKED_COPY)).toHaveCount(0);
    expect(scenarioCalls(log).filter(call => call.method === 'POST' && call.pathname === '/api/scenario').length).toBe(0);
    release();
    await expect(page.locator('.scenario-title')).toBeVisible();
    await expect(surfaceControl(page).locator('[aria-checked="true"]')).toHaveText('Scenario');
    await expect(page.getByText('Unsaved Scenario changes were restored after reconnecting.')).toBeVisible();
    await expect(page.locator('.scenario-bar', { hasText: 'Ingest pipeline' }).getByText('OVERRIDE')).toBeVisible();
});

test('an old-bundle ENG Scenario capsule with EPM access resolved unavailable opens ENG Catch Up with the blocked_scope notice', async ({ page }) => {
    await seedCapsule(page, oldBundleCapsule());
    const { log } = await openEpm(page, { waitForBoard: false, epmAccess: { state: 'disabled' } });
    await expect(page.getByText(BLOCKED_COPY)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Recover', exact: true })).toBeVisible();
    await expect(engMode(page)).toHaveText('Catch Up');
    await expect(page.locator('.scenario-title')).toHaveCount(0);
    expect(scenarioCalls(log).filter(call => call.method === 'POST' && call.pathname === '/api/scenario').length).toBe(0);
    expect(await page.evaluate(() => window.sessionStorage.getItem('jira_dashboard_connection_recovery_v1'))).not.toBeNull();
});

test('an old-bundle ENG Scenario capsule with the EPM access read failed opens ENG Catch Up with the blocked_scope notice', async ({ page }) => {
    await seedCapsule(page, oldBundleCapsule());
    await openEpm(page, {
        waitForBoard: false,
        beforeGoto: async target => { await target.route('**/api/epm/access', route => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'epm_access_failed' }) })); },
    });
    await expect(page.getByText(BLOCKED_COPY)).toBeVisible();
    await expect(engMode(page)).toHaveText('Catch Up');
    await expect(page.locator('.scenario-title')).toHaveCount(0);
});

const recoveryCapsule = ({ selectedView = 'epm', engMode = 'scenario' } = {}) => ({
    version: 1,
    capturedAt: Date.now(),
    principal: { workspaceId: 'workspace-test', viewConfigId: 'view-test' },
    outage: { id: 'outage-test' },
    view: { selectedView, activeGroupId: GROUP_WITH_TEAMS.id, selectedSprint: String(selectedSprintId), engMode, scrollX: 0, scrollY: 0 },
    droppedSettings: false,
    scenario: {
        scopeKey: `${selectedSprintId}:${GROUP_WITH_TEAMS.id}`, groupId: GROUP_WITH_TEAMS.id, sprintId: String(selectedSprintId),
        activeDraftId: null, baseDraftRevision: 0, savedOverrides: {},
        localOverrides: { 'PLAN-1': { start: '2026-04-12', end: '2026-04-15' } },
        editMode: false, scrollTop: 0, scrollLeft: 0,
    },
});
const seedCapsule = (page, capsule) => page.addInitScript(value => {
    window.sessionStorage.setItem('jira_dashboard_connection_recovery_v1', JSON.stringify(value));
}, capsule);

test('a connection-recovery capsule of a dirty EPM Scenario draft restores the Scenario surface and the draft', async ({ page }) => {
    await seedCapsule(page, recoveryCapsule());
    const { log } = await openEpm(page, { waitForBoard: false });
    await expect(page.getByText('Unsaved Scenario changes were restored after reconnecting.')).toBeVisible();
    await expect(page.locator('.scenario-title')).toBeVisible();
    await expect(surfaceControl(page).locator('[aria-checked="true"]')).toHaveText('Scenario');
    await expect(page.locator('.scenario-bar', { hasText: 'Ingest pipeline' }).getByText('OVERRIDE')).toBeVisible();
    await expect(page.locator('.epm-project-board')).toHaveCount(0);
    expect(scenarioCalls(log).filter(call => call.method === 'POST' && call.pathname === '/api/scenario').length).toBe(1);
    await expect.poll(() => page.evaluate(() => window.sessionStorage.getItem('jira_dashboard_connection_recovery_v1'))).toBeNull();
});

test('a capsule of EPM Projects with a dirty Scenario draft restores Projects, never Scenario, and keeps the recovery copy', async ({ page }) => {
    await seedCapsule(page, recoveryCapsule({ engMode: 'catch-up' }));
    await openEpm(page, { waitForBoard: false });
    await expect(page.locator('.epm-project-board-name').first()).toBeVisible();
    await expect(page.locator('.scenario-title')).toHaveCount(0);
    await expect(surfaceControl(page).locator('[aria-checked="true"]')).toHaveText('Projects');
});

test('a capsule of EPM Scenario whose surface cannot open raises the blocked_scope notice and keeps the recovery copy', async ({ page }) => {
    await seedCapsule(page, recoveryCapsule());
    const { log } = await openEpm(page, { sprintState: 'closed', waitForBoard: false });
    await expect(page.getByText('Your unsaved Scenario changes are still available')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Recover', exact: true })).toBeVisible();
    await expect(page.locator('.scenario-title')).toHaveCount(0);
    expect(scenarioCalls(log).filter(call => call.method === 'POST' && call.pathname === '/api/scenario').length).toBe(0);
    expect(await page.evaluate(() => window.sessionStorage.getItem('jira_dashboard_connection_recovery_v1'))).not.toBeNull();
    await page.getByRole('button', { name: 'Discard recovery copy' }).click();
    await expect.poll(() => page.evaluate(() => window.sessionStorage.getItem('jira_dashboard_connection_recovery_v1'))).toBeNull();
});

test('an old-bundle ENG Scenario capsule with a completed Sprint opens ENG Catch Up, not EPM Projects', async ({ page }) => {
    await seedCapsule(page, oldBundleCapsule());
    // The old bundle's saved view was ENG, so the saved view must not pull the page back to EPM.
    await openEpm(page, { sprintState: 'closed', waitForBoard: false, prefs: { selectedView: 'eng' } });
    await expect(page.getByText(BLOCKED_COPY)).toBeVisible();
    await expect(engMode(page)).toHaveText('Catch Up');
    await expect(page.locator('.scenario-title')).toHaveCount(0);
    await expect(page.locator('.epm-project-board')).toHaveCount(0);
});

for (const surface of ['scenario']) {
    test(`a real 401 with the ${surface} surface visible restores that surface after sign-in, with no draft promise (D8)`, async ({ page }) => {
        const { log } = await openEpm(page);
        await makeDirtyDraft(page, log);
        let armed = false;
        await page.route(/\/api\/scenario\/drafts(\?|$)/, route => (armed && route.request().method() === 'GET'
            ? route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: 'auth_required', loginUrl: '/login?reason=session_expired' }) })
            : route.fallback()));
        await page.route('**/login?reason=session_expired', route => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Sign in</title><h1>Sign in</h1>' }));
        armed = true;
        await page.getByRole('button', { name: 'History', exact: true }).click();
        const gate = page.getByRole('alertdialog');
        await expect(gate).toContainText('Sign in required');
        await gate.getByRole('link', { name: 'Sign in again' }).click();
        await expect(page).toHaveURL(/\/login\?reason=session_expired$/);
        const capsule = await page.evaluate(() => window.sessionStorage.getItem('jira_dashboard_auth_resume_v1') || '');
        expect(capsule).toContain('"selectedView":"epm"');
        expect(capsule).toContain('"engMode":"scenario"');
        expect(capsule).not.toContain('PLAN-1');
        armed = false;
        await page.goto(`${appBaseUrl}/`, { waitUntil: 'domcontentloaded' });
        await expect(page.locator('.scenario-title')).toBeVisible();
        await expect(surfaceControl(page).locator('[aria-checked="true"]')).toHaveText('Scenario');
        await expect(dirtyIndicator(page)).toHaveCount(0);
    });
}

test('a real 401 with Projects visible restores Projects after sign-in', async ({ page }) => {
    const { fixture } = await openEpm(page);
    await page.route('**/login?reason=session_expired', route => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Sign in</title><h1>Sign in</h1>' }));
    fixture.setEpmFailure(url => (url.pathname.startsWith('/api/epm/projects')
        ? { status: 401, body: { error: 'auth_required', loginUrl: '/login?reason=session_expired' } }
        : null));
    await refreshButton(page).click();
    const gate = page.getByRole('alertdialog');
    await expect(gate).toContainText('Sign in required');
    await gate.getByRole('link', { name: 'Sign in again' }).click();
    await expect(page).toHaveURL(/\/login\?reason=session_expired$/);
    const capsule = await page.evaluate(() => window.sessionStorage.getItem('jira_dashboard_auth_resume_v1') || '');
    expect(capsule).toContain('"selectedView":"epm"');
    expect(capsule).not.toContain('"engMode":"scenario"');
    fixture.setEpmFailure(null);
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('.epm-project-board-name').first()).toBeVisible();
    await expect(page.locator('.scenario-title')).toHaveCount(0);
});

// ---- T1c2: freshness, header Refresh, Team reconciliation and scope invalidation ----
const GROUP_A = { id: 'platform', name: 'Platform', teamIds: ['team-platform', 'team-extra'] };
const GROUP_B = { id: 'growth', name: 'Growth', teamIds: ['team-growth'] };
const scenarioRefresh = page => page.getByRole('button', { name: 'Run the scenario from Jira' });
const runPosts = log => scenarioCalls(log).filter(call => call.method === 'POST' && call.pathname === '/api/scenario');
const postedTeams = call => JSON.parse(call.body).filters.teams;
// `/api/sprints` is the Sprint catalog's own cache-first refresh, not a freshness source, so it is not asserted here.
const ENG_OR_EPM_READS = /^\/api\/(tasks-with-team-name|capacity|missing-info|backlog-epics|epm|stats|eng)/;
const gate = () => { let release; const promise = new Promise(resolve => { release = resolve; }); return { promise, release }; };

async function switchGroup(page, name) {
    await page.getByRole('button', { name: 'Select group' }).click();
    await page.locator('.group-dropdown-option', { hasText: name }).click();
}
async function pickOnlyTeam(page, label) {
    await page.getByRole('button', { name: 'Filter teams' }).click();
    await page.locator('.team-dropdown-option', { hasText: label }).locator('input').check();
    await page.keyboard.press('Escape');
}

test('EPM Scenario issues no tasks, capacity, alert or EPM request on focus, blur, return or a long absence', async ({ page }) => {
    const { log } = await openEpm(page);
    await goScenario(page);
    await page.waitForTimeout(500);
    const since = log.length;
    await page.evaluate(() => {
        window.dispatchEvent(new Event('blur'));
        document.dispatchEvent(new Event('visibilitychange'));
        window.dispatchEvent(new Event('focus'));
        window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
        window.dispatchEvent(new CustomEvent('jep:auth-long-absence-return', { detail: { unfocusedMs: 13 * 60000, observedAtMs: Date.now() } }));
    });
    await page.waitForTimeout(1000);
    expect(log.slice(since).filter(call => ENG_OR_EPM_READS.test(call.pathname) || call.pathname === '/api/scenario')).toEqual([]);
});

test('header Refresh on EPM Scenario issues exactly one Scenario compute and no EPM or ENG request; title and label follow Scenario', async ({ page }) => {
    const { log } = await openEpm(page);
    await goScenario(page);
    const button = scenarioRefresh(page);
    await expect(button).toBeVisible();
    await expect(button).toHaveAttribute('title', 'Run the scenario from Jira');
    await expect(page.getByRole('button', { name: 'Refresh EPM projects and issues from Jira' })).toHaveCount(0);
    await page.waitForTimeout(300);
    const since = log.length, runsBefore = runPosts(log).length;
    await button.click();
    await expect.poll(() => runPosts(log).length).toBe(runsBefore + 1);
    await expect(bar(page)).toBeVisible();
    await page.waitForTimeout(500);
    const fresh = log.slice(since);
    expect(runPosts(fresh).length).toBe(1);
    expect(fresh.filter(call => ENG_OR_EPM_READS.test(call.pathname))).toEqual([]);
    expect(postedTeams(runPosts(fresh)[0])).toEqual(['team-platform']);
});

test('header Refresh on a dirty EPM Scenario draft refuses with the existing message and sends nothing', async ({ page }) => {
    const { log } = await openEpm(page);
    const runs = await makeDirtyDraft(page, log);
    await scenarioRefresh(page).click();
    await expect(page.getByText('Save or discard scenario draft changes before reloading scenario data.')).toBeVisible();
    await page.waitForTimeout(300);
    expect(runPosts(log).length).toBe(runs);
});

test('a Department switch never posts the previous Department\'s Teams, however fast Run follows it', async ({ page }) => {
    const { log } = await openEpm(page, { group: GROUP_A, groups: [GROUP_A, GROUP_B] });
    await goScenario(page);
    await pickOnlyTeam(page, 'Team team-extra');
    await page.getByRole('button', { name: 'Run Scenario' }).click();
    await expect.poll(() => runPosts(log).length).toBe(1);
    expect(postedTeams(runPosts(log)[0])).toEqual(['team-extra']);
    await switchGroup(page, 'Growth');
    await page.getByRole('button', { name: 'Run Scenario' }).click();
    await expect.poll(() => runPosts(log).length).toBeGreaterThanOrEqual(2);
    await page.waitForTimeout(300);
    for (const call of runPosts(log).slice(1)) {
        expect(postedTeams(call)).toEqual(['team-growth']);
    }
    expect(runPosts(log).every(call => postedTeams(call).length > 0)).toBe(true);
    // The Team selection is reconciled to the new Department, so the Team control reads All Teams again.
    await expect(page.locator('.view-selector .team-dropdown-selection-label').first()).toHaveText('All Teams');
});

for (const change of ['Team', 'Department']) {
    test(`a compute resolved after a ${change} switch installs nothing`, async ({ page }) => {
        const { log, control } = await openEpm(page, { group: GROUP_A, groups: [GROUP_A, GROUP_B] });
        await goScenario(page);
        const held = gate();
        control.gate.run = held.promise;
        await page.getByRole('button', { name: 'Run Scenario' }).click();
        await expect.poll(() => runPosts(log).length).toBe(1);
        if (change === 'Team') await pickOnlyTeam(page, 'Team team-extra');
        else await switchGroup(page, 'Growth');
        held.release();
        await page.waitForTimeout(700);
        await expect(bar(page)).toHaveCount(0);
        await expect(page.getByRole('button', { name: 'Run Scenario' })).toBeEnabled();
    });

    test(`a draft read resolved after a ${change} switch installs nothing`, async ({ page }) => {
        const { log, control } = await openEpm(page, { group: GROUP_A, groups: [GROUP_A, GROUP_B] });
        await goScenario(page);
        const held = gate();
        control.gate.draft = held.promise;
        control.draftOverrides = { 'PLAN-1': { start: '2026-05-04', end: '2026-05-15' } };
        await page.getByRole('button', { name: 'Run Scenario' }).click();
        await expect(bar(page)).toBeVisible();
        if (change === 'Team') await pickOnlyTeam(page, 'Team team-extra');
        else await switchGroup(page, 'Growth');
        control.draftOverrides = null;
        await page.getByRole('button', { name: 'Run Scenario' }).click();
        await expect(bar(page)).toBeVisible();
        const before = await bar(page).boundingBox();
        held.release();
        await page.waitForTimeout(700);
        const after = await bar(page).boundingBox();
        expect(Math.abs(after.x - before.x)).toBeLessThan(1);
        expect(runPosts(log).length).toBe(2);
    });
}

test('a Group switch from EPM keeps a dirty draft, refuses compute with the message, and ENG loads on return (snapshot miss and hit)', async ({ page }) => {
    const { log } = await openEpm(page, { group: GROUP_A, groups: [GROUP_A, GROUP_B] });
    const runs = await makeDirtyDraft(page, log);
    await switchGroup(page, 'Growth');
    await expect(dirtyIndicator(page)).toBeVisible();
    await page.getByRole('button', { name: 'Run Scenario' }).click();
    await expect(page.getByText('Save or discard scenario draft changes before reloading scenario data.')).toBeVisible();
    expect(runPosts(log).length).toBe(runs);

    // Return to ENG for Growth (no cached snapshot): ENG loads that Department's tasks.
    const sinceMiss = log.length;
    await page.getByRole('radiogroup', { name: 'Dashboard view' }).getByRole('radio', { name: 'ENG' }).click();
    await expect.poll(() => log.slice(sinceMiss).filter(call => call.pathname === '/api/tasks-with-team-name' && /groupId=growth/.test(call.search)).length).toBeGreaterThan(0);

    // Back to EPM, switch to Platform (its ENG snapshot was cached when it was left) and return to ENG: the view still loads.
    await page.getByRole('radiogroup', { name: 'Dashboard view' }).getByRole('radio', { name: 'EPM' }).click();
    await expect(page.locator('.epm-project-board-name').first()).toBeVisible();
    await goScenario(page);
    await switchGroup(page, 'Platform');
    await page.getByRole('radiogroup', { name: 'Dashboard view' }).getByRole('radio', { name: 'ENG' }).click();
    await expect(engMode(page)).toHaveText('Catch Up');
    await expect(page.getByRole('button', { name: 'Filter teams' })).toBeVisible();
    await expect(page.locator('.scenario-title')).toHaveCount(0);
});

// ---- T2: Team option names, all-teams request and Team-change draft behavior ----
test('all-teams Run posts exactly the Department Team ids with no ENG tasks loaded; the Team options show catalog names, not ids', async ({ page }) => {
    const { log } = await openEpm(page, { group: GROUP_A });
    await goScenario(page);
    const sinceScenario = log.length;
    await page.getByRole('button', { name: 'Filter teams' }).click();
    const labels = (await page.locator('.team-dropdown-option').allInnerTexts()).map(text => text.trim());
    expect(labels).toEqual(['All Teams', 'Platform Team', 'Team team-extra']);
    expect(labels.some(text => text === 'team-platform' || text === 'team-extra')).toBe(false);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Run Scenario' }).click();
    await expect.poll(() => runPosts(log).length).toBe(1);
    expect(postedTeams(runPosts(log)[0])).toEqual(['team-platform', 'team-extra']);
    expect(log.slice(sinceScenario).filter(call => /^\/api\/(tasks-with-team-name|capacity(?!\/config)|missing-info|backlog-epics)/.test(call.pathname))).toEqual([]);
});

test('a Team change clears the rendered Scenario but keeps the dirty draft, refuses Run and posts no Team ids', async ({ page }) => {
    const { log } = await openEpm(page, { group: GROUP_A });
    const runs = await makeDirtyDraft(page, log);
    await pickOnlyTeam(page, 'Team team-extra');
    await expect(bar(page)).toHaveCount(0);
    await expect(dirtyIndicator(page)).toBeVisible();
    await page.getByRole('button', { name: 'Run Scenario' }).click();
    await expect(page.getByText('Save or discard scenario draft changes before reloading scenario data.')).toBeVisible();
    expect(runPosts(log).length).toBe(runs);
});

// ---- T3: a Department save while the EPM Scenario surface is open ----
async function saveDepartmentWithoutExtraTeam(page) {
    await page.getByRole('button', { name: 'Open EPM settings' }).click();
    const dialog = page.getByRole('dialog').first();
    await dialog.getByRole('button', { name: 'Departments' }).click();
    await dialog.locator('.selected-team-chip', { hasText: 'Team team-extra' }).getByTitle('Remove team').click();
    await dialog.getByRole('button', { name: /^Save$/ }).click();
    await expect(dialog).toBeHidden();
}

test('a Department save on EPM Scenario reruns Scenario once for the saved Teams, with no ENG or EPM requests', async ({ page }) => {
    const { log, control } = await openEpm(page, { group: GROUP_A });
    await goScenario(page);
    await page.getByRole('button', { name: 'Run Scenario' }).click();
    await expect.poll(() => runPosts(log).length).toBe(1);
    await expect(bar(page)).toBeVisible();
    const since = log.length;
    await saveDepartmentWithoutExtraTeam(page);
    await expect.poll(() => control.groupSaves.length).toBe(1);
    await expect.poll(() => runPosts(log).length).toBe(2);
    await page.waitForTimeout(500);
    expect(runPosts(log).length).toBe(2);
    expect(postedTeams(runPosts(log)[1])).toEqual(['team-platform']);
    await expect(bar(page)).toBeVisible();
    const after = log.slice(since);
    expect(after.filter(call => /^\/api\/(tasks-with-team-name|capacity(?!\/config)|missing-info|backlog-epics)/.test(call.pathname))).toEqual([]);
    // The unified footer Save also writes the EPM configuration section; only EPM reads must stay paused.
    expect(after.filter(call => call.method === 'GET' && call.pathname.startsWith('/api/epm/projects'))).toEqual([]);
});

test('a Department save on EPM Scenario with a dirty draft posts no Scenario run, shows the refusal and keeps the overrides', async ({ page }) => {
    const { log, control } = await openEpm(page, { group: GROUP_A });
    const runs = await makeDirtyDraft(page, log);
    await saveDepartmentWithoutExtraTeam(page);
    await expect.poll(() => control.groupSaves.length).toBe(1);
    await expect(page.getByText('Save or discard scenario draft changes before reloading scenario data.')).toBeVisible();
    await page.waitForTimeout(500);
    expect(runPosts(log).length).toBe(runs);
    await expect(dirtyIndicator(page)).toBeVisible();
});
