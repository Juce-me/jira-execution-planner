const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { stubStaleThenRejected, expectSharedHostStoryPoints } = require('./story_points_shared_host_fixture');
const { installDashboardShell } = require('./epm_view_fixture');
const { createPlanningReviewMock } = require('./planning_review_mock');

const appBaseUrl = process.env.JEP_TEST_BASE_URL || 'http://127.0.0.1:5050';
const screenshotDir = path.join(__dirname, '..', '..', 'tmp', 'eng-alert-navigation');
const selectedSprintId = 34625;
const selectedSprintName = '2026Q2 Sprint 42';
const teamIds = ['team-alpha'];

test.beforeAll(() => fs.mkdirSync(screenshotDir, { recursive: true }));

function deferred() {
    let resolve;
    const promise = new Promise(next => { resolve = next; });
    return { promise, resolve };
}

function taskPayload(project, { alert = false, label = '' } = {}) {
    const prefix = project === 'tech' ? 'TECH' : 'PROD';
    const epicKey = `${prefix}-EPIC`;
    return {
        issues: [{
            // Planning plans real Jira issues by numeric id (#331).
            id: project === 'tech' ? '9101' : '9001',
            key: `${prefix}-1`,
            fields: {
                summary: `${label}${project} visible story`,
                status: { name: 'To Do' },
                priority: { name: 'High' },
                issuetype: { name: 'Story' },
                assignee: { displayName: 'Synthetic Owner' },
                updated: '2026-05-01T00:00:00.000+0000',
                customfield_10004: alert ? null : 3,
                epicKey,
                parentSummary: `${project} delivery epic`,
                projectKey: prefix,
                teamId: 'team-alpha',
                teamName: 'Alpha Team',
                sprint: [{ id: selectedSprintId, name: selectedSprintName, state: 'active' }],
            },
        }],
        epics: {
            [epicKey]: {
                key: epicKey,
                summary: `${project} delivery epic`,
                status: { name: 'In Progress' },
                teamId: 'team-alpha',
                teamName: 'Alpha Team',
                sprint: [{ id: selectedSprintId, name: selectedSprintName, state: 'active' }],
                ...(alert ? {
                    storyCount: 1,
                    totalStories: 1,
                    selectedStories: 1,
                    selectedActionableStories: 1,
                    futureOpenStories: 0,
                    storyStatusCounts: { 'To Do': 1 },
                } : {}),
            },
        },
        epicsInScope: [],
        names: {},
    };
}

function isAlertCall(call) {
    return call.pathname === '/api/missing-info'
        || call.pathname === '/api/backlog-epics'
        || (call.pathname === '/api/tasks-with-team-name'
            && (call.params.purpose === 'alerts' || call.params.purpose === 'ready-to-close'));
}

async function waitForCallCount(calls, predicate, count) {
    await expect.poll(() => calls.filter(predicate).length).toBe(count);
}

async function installFixture(page, {
    visibleGates = {},
    alertGate = null,
    alertCohorts = [],
    sprintState = 'active',
    sprintGate = null,
} = {}) {
    const calls = [];
    const review = createPlanningReviewMock();
    const alertSourceCounts = new Map();
    await installDashboardShell(page);
    page.on('requestfailed', request => {
        const call = [...calls].reverse().find(candidate => candidate.url === request.url() && !candidate.completed);
        if (call) call.aborted = true;
    });
    await page.route('**/api/**', async route => {
        const request = route.request();
        const url = new URL(request.url());
        const requestBody = request.method() === 'POST' ? request.postDataJSON() : null;
        const call = {
            method: request.method(),
            url: request.url(),
            pathname: url.pathname,
            params: Object.fromEntries(url.searchParams.entries()),
            body: requestBody,
        };
        const source = url.pathname === '/api/tasks-with-team-name'
            ? url.searchParams.get('purpose') || ''
            : url.pathname;
        if (source === 'alerts' || source === 'ready-to-close' || source === '/api/missing-info' || source === '/api/backlog-epics') {
            const sourceCount = alertSourceCounts.get(source) || 0;
            call.alertCohort = (source === '/api/missing-info') ? sourceCount : Math.floor(sourceCount / 2);
            alertSourceCounts.set(source, sourceCount + 1);
        }
        calls.push(call);
        const json = body => {
            call.completed = true;
            return route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify(body),
            });
        };
        const waitOnGate = async gate => {
            if (!gate) return false;
            await gate.promise;
            return call.aborted === true;
        };

        if (url.pathname === '/api/auth/refresh') return route.fulfill({ status: 204, body: '' });
        if (url.pathname === '/api/auth/status') return json({ authMode: 'atlassian_oauth', authenticated: true, email: 'profile@example.com' });
        if (url.pathname === '/api/issues/PROD-1/editable-fields') return json({
            issueKey: 'PROD-1', field: 'storyPoints', editable: true, currentValue: 3,
            baseUpdated: '2026-05-01T00:00:00.000+0000', mappingRevision: 'synthetic-story-points', me: null,
        });
        if (request.method() === 'POST' && url.pathname === '/api/issues/PROD-1/field') return json({ result: 'success', value: requestBody?.value, mappingRevision: 'synthetic-story-points' });
        if (url.pathname === '/api/config') {
            return json({
                jiraUrl: 'https://jira.example',
                authMode: 'atlassian_oauth',
                capacityProject: '',
                groupQueryTemplateEnabled: false,
                settingsAdminOnly: false,
                userCanEditSettings: true,
                projectsConfigured: true,
                epm: { version: 2, labelPrefix: '', scope: {}, projects: {} },
            });
        }
        if (url.pathname === '/api/version') return json({ enabled: false });
        if (url.pathname === '/api/groups-config') {
            return json({
                version: 1,
                groups: [{
                    id: 'grp-default',
                    name: 'Default',
                    teamIds,
                    teamLabels: { 'team-alpha': 'Alpha Team' },
                }],
                defaultGroupId: 'grp-default',
                source: 'test',
            });
        }
        if (url.pathname === '/api/projects/selected') return json({ selected: [] });
        if (url.pathname === '/api/sprints') {
            if (await waitOnGate(sprintGate)) return;
            return json({ sprints: [{ id: selectedSprintId, name: selectedSprintName, state: sprintState }] });
        }
        if (url.pathname === '/api/stats/priority-weights-config') return json({ weights: [], source: 'test' });
        if (url.pathname === '/api/eng/story-readiness') {
            return json({
                schemaVersion: 1,
                complete: true,
                scope: {
                    groupId: 'grp-default',
                    sprintId: String(selectedSprintId),
                    sprintName: selectedSprintName,
                    sprintState,
                },
                epics: [],
            });
        }
        if (url.pathname === '/api/tasks-with-team-name') {
            const project = url.searchParams.get('project');
            const purpose = url.searchParams.get('purpose') || '';
            if (!purpose && await waitOnGate(visibleGates[project])) return;
            const cohort = alertCohorts[call.alertCohort] || {};
            if (purpose && await waitOnGate(cohort.gate || alertGate)) return;
            if (purpose === 'ready-to-close') {
                if (cohort.label) {
                    const payload = taskPayload(project, { alert: true, label: cohort.label });
                    const epicKey = `${project === 'tech' ? 'TECH' : 'PROD'}-EPIC`;
                    payload.issues[0].fields.status = { name: 'Done' };
                    payload.epics[epicKey] = { ...payload.epics[epicKey], summary: `${cohort.label}${project} ready epic`, openChildCount: 0 };
                    payload.epicsInScope = [payload.epics[epicKey]];
                    return json(payload);
                }
                return json({ issues: [], epics: {}, epicsInScope: [], names: {} });
            }
            if (purpose === 'alerts' && cohort.label) {
                const payload = taskPayload(project, { alert: true, label: cohort.label });
                const emptyKey = `${project === 'tech' ? 'TECH' : 'PROD'}-${cohort.label.trim().toUpperCase()}-EMPTY`;
                payload.epicsInScope = [{
                    key: emptyKey,
                    summary: `${cohort.label}${project} empty epic`,
                    status: { name: 'Analysis' },
                    teamId: 'team-alpha',
                    teamName: 'Alpha Team',
                    totalStories: 0,
                    selectedStories: 0,
                    selectedActionableStories: 0,
                    futureOpenStories: 0,
                    storyStatusCounts: {},
                    sprint: [{ id: selectedSprintId, name: selectedSprintName, state: sprintState }],
                }];
                return json(payload);
            }
            return json(taskPayload(project, { alert: purpose === 'alerts' }));
        }
        if (url.pathname === '/api/missing-info') {
            const cohort = alertCohorts[call.alertCohort] || {};
            if (await waitOnGate(cohort.gate || alertGate)) return;
            const missingStory = taskPayload('product', { alert: true, label: cohort.label || '' }).issues[0];
            missingStory.fields.missingFields = ['Story Points'];
            return json({ issues: [missingStory], epics: [], count: 1, epicCount: 0 });
        }
        if (url.pathname === '/api/backlog-epics') {
            const cohort = alertCohorts[call.alertCohort] || {};
            if (await waitOnGate(cohort.gate || alertGate)) return;
            return json({ epics: cohort.backlogEpics || [] });
        }
        if (url.pathname === '/api/auth/csrf') return json({ csrfToken: 'csrf-token' });
        if (url.pathname === '/api/issues/transitions/options') {
            return json({
                issues: (requestBody?.issueKeys || ['PROD-1']).map(key => ({
                    key,
                    issueType: 'Story',
                    currentStatus: 'To Do',
                    transitions: [{ name: 'Start Progress', toStatus: 'In Progress' }],
                })),
                targetStatuses: [{ name: 'In Progress', availableCount: (requestBody?.issueKeys || ['PROD-1']).length, blockedCount: 0 }],
            });
        }
        if (url.pathname === '/api/issues/transitions') {
            const issueKeys = requestBody?.issueKeys || ['PROD-1'];
            return json({
                requested: issueKeys.length,
                succeeded: issueKeys.length,
                failed: 0,
                targetStatus: requestBody?.targetStatus || 'In Progress',
                results: issueKeys.map(key => ({ key, result: 'success', fromStatus: 'To Do', toStatus: requestBody?.targetStatus || 'In Progress' })),
            });
        }
        if (url.pathname === '/api/capacity') return json({ enabled: false, capacities: {} });
        if (url.pathname === '/api/dependencies') return json({ dependencies: {} });
        // The shared Planning review (#331): no saved plan yet.
        if (/^\/api\/eng\/sprints\/[^/]+\/review(?:\/values\/read)?$/.test(url.pathname)) return json(review.response(request, { capabilities: { canRead: true, canSave: true } }));
        if (/^\/api\/eng\/sprints\/[^/]+\/assignee-capacity\/planned\/read$/.test(url.pathname)) return json({ sprintId: url.pathname.split('/')[4], capabilities: { canRead: true, canSave: true }, teams: [] });
        return json({});
    });
    return calls;
}

async function seedMode(page, mode) {
    const modePrefs = {
        catchUp: {},
        board: { showBoard: true },
        planning: { showPlanning: true },
        statistics: { showStats: true },
    }[mode];
    await page.addInitScript((prefs) => {
        window.localStorage.setItem('jira_dashboard_ui_prefs_v1', JSON.stringify(prefs));
    }, {
        selectedView: 'eng',
        selectedSprint: selectedSprintId,
        sprintName: selectedSprintName,
        activeGroupId: 'grp-default',
        showPlanning: false,
        showStats: false,
        showScenario: false,
        showBoard: false,
        ...modePrefs,
    });
}

async function selectEngMode(page, name) {
    await page.locator('.view-selector .eng-mode-control').getByRole('radio', { name }).click();
    await expect(page.locator('.view-selector .eng-mode-control').getByRole('radio', { name }))
        .toHaveAttribute('aria-checked', 'true');
}

test('Catch Up paints visible tasks before starting progressive alert requests', async ({ page }) => {
    const productGate = deferred();
    const techGate = deferred();
    const alertGate = deferred();
    const calls = await installFixture(page, {
        visibleGates: { product: productGate, tech: techGate },
        alertGate,
    });
    await seedMode(page, 'catchUp');

    await page.goto(`${appBaseUrl}/`, { waitUntil: 'domcontentloaded' });
    await waitForCallCount(calls, call => call.pathname === '/api/tasks-with-team-name' && !call.params.purpose, 2);
    expect(calls.filter(isAlertCall)).toEqual([]);

    productGate.resolve();
    await expect(page.getByText('product visible story')).toBeVisible();
    expect(calls.filter(isAlertCall)).toEqual([]);

    techGate.resolve();
    await expect(page.getByText('tech visible story')).toBeVisible();
    await waitForCallCount(calls, isAlertCall, 5);
    await expect(page.locator('.alerts-panel-toolbar')).toHaveCount(0);
    expect(calls.filter(isAlertCall).map(call => (
        call.pathname === '/api/tasks-with-team-name' ? call.params.purpose : call.pathname
    )).sort()).toEqual([
        '/api/missing-info',
        'alerts',
        'alerts',
        'ready-to-close',
        'ready-to-close',
    ]);

    alertGate.resolve();
    await expect(page.locator('.alerts-panel-toolbar')).toBeVisible();
});

// #311 Task 6: a Missing info row edits Story Points in place (host `catch_up_alert`); its title still reveals the Story, but no
// longer opens the card's editor, and the row's editor and the card's never both edit one issue.
test('missing Story Points alert title reveals the dashboard story without opening its card editor', async ({ page }) => {
    const calls = await installFixture(page);
    await seedMode(page, 'catchUp');
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });
    await waitForCallCount(calls, isAlertCall, 5);

    const story = page.locator('.task-item[data-issue-key="PROD-1"]');
    const alertLink = page.locator('#eng-alert-missing .alert-story-link').filter({ hasText: 'PROD-1' });
    await expect(alertLink).toBeVisible();
    // Search now filters alerts too (#192, adccdae7), so it cannot hide the Story while keeping its alert.
    await page.getByRole('textbox', { name: 'Find in view' }).fill('PROD-1');
    await expect(alertLink).toBeVisible();
    await expect(story).toBeVisible();
    await expect(story).not.toHaveClass(/task-highlight/);

    await alertLink.click();
    await expect(story).toBeVisible();
    await expect(story).toHaveClass(/task-highlight/);
    const pointsInput = story.getByRole('textbox', { name: 'Story Points' });
    await expect(pointsInput).not.toBeFocused();
    await page.waitForTimeout(300);
    expect(calls.filter(call => call.pathname === '/api/issues/PROD-1/editable-fields')).toEqual([]);
    await page.screenshot({ path: path.join(screenshotDir, 'missing-story-points-title-reveal.png') });
});

test('missing Story Points alert row edits in place with one own-key POST and never opens the card editor', async ({ page }) => {
    const calls = await installFixture(page);
    await seedMode(page, 'catchUp');
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });
    await waitForCallCount(calls, isAlertCall, 5);

    const row = page.locator('#eng-alert-missing .alert-story').filter({ hasText: 'PROD-1' });
    const rowInput = row.getByRole('textbox', { name: 'Story Points' });
    const cardInput = page.locator('.task-item[data-issue-key="PROD-1"]').getByRole('textbox', { name: 'Story Points' });
    await expect(row.getByRole('link', { name: 'Fix fields →' })).toHaveCount(0);
    await expect(row.locator('.story-points-editor-feedback--lane')).toHaveCount(1);
    // The always-present lane makes this row taller than the 32px alert row minimum (measured 53.56px at 1280px).
    expect(await row.evaluate(node => node.getBoundingClientRect().height)).toBeLessThanOrEqual(56);
    await rowInput.focus();
    await expect(rowInput).toBeEditable();
    await expect.poll(() => calls.filter(call => call.pathname === '/api/issues/PROD-1/editable-fields' && call.params.field === 'storyPoints').length).toBe(1);
    // One issue key, one editor: the card stays closed (read-only) while the row edits.
    await expect(cardInput).not.toBeEditable();
    const width = await rowInput.evaluate(node => node.getBoundingClientRect().width);
    expect(width).toBeGreaterThanOrEqual(23);
    await rowInput.fill('5');
    await rowInput.press('Enter');
    await waitForCallCount(calls, call => call.pathname === '/api/issues/PROD-1/field' && call.method === 'POST', 1);
    const posts = calls.filter(call => call.pathname.endsWith('/field') && call.method === 'POST');
    expect(posts.map(call => call.pathname)).toEqual(['/api/issues/PROD-1/field']);
    expect(posts[0].body).toMatchObject({ field: 'storyPoints', value: 5, baseValue: 3, mappingRevision: 'synthetic-story-points' });
    await page.screenshot({ path: path.join(screenshotDir, 'missing-story-points-in-place.png') });
});

test('a pending alert-row Story Points write never duplicates the card feedback id', async ({ page }) => {
    // #311 Task 6 review M3: the card shows its own feedback for the pending key while the row's lane is present.
    const calls = await installFixture(page);
    let release;
    let posted = 0;
    await page.route(/\/api\/issues\/PROD-1\/field$/, async route => {
        posted += 1;
        await new Promise(resolve => { release = resolve; });
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ result: 'success', value: 5, mappingRevision: 'synthetic-story-points' }) });
    });
    await seedMode(page, 'catchUp');
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });
    await waitForCallCount(calls, isAlertCall, 5);
    const row = page.locator('#eng-alert-missing .alert-story').filter({ hasText: 'PROD-1' });
    const rowInput = row.getByRole('textbox', { name: 'Story Points' });
    await rowInput.focus();
    await expect(rowInput).toBeEditable();
    await rowInput.fill('5');
    await rowInput.press('Enter');
    await expect.poll(() => posted).toBe(1);
    await expect(page.locator('.task-item[data-issue-key="PROD-1"] .story-points-editor-feedback')).toHaveCount(1);
    const ids = await page.evaluate(() => [...document.querySelectorAll('[id]')].map(node => node.id));
    expect(ids.length, 'no duplicate DOM ids').toBe(new Set(ids).size);
    release();
});

test('Catch Up card Story Points keep the shared behaviour: a stale reload re-seeds and blur after an error closes', async ({ page }) => {
    await installFixture(page);
    const state = await stubStaleThenRejected(page, 'PROD-1', { before: 3, after: 7, mappingRevision: 'synthetic-story-points' });
    await seedMode(page, 'catchUp');
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });
    await expectSharedHostStoryPoints(page.locator('.task-item[data-issue-key="PROD-1"]').getByRole('textbox', { name: 'Story Points' }), state, { after: 7 });
});

test('Catch Up issue card Story Points round a third decimal half-up before the single POST', async ({ page }) => {
    const calls = await installFixture(page);
    await seedMode(page, 'catchUp');
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });
    await waitForCallCount(calls, isAlertCall, 5);
    const pointsInput = page.locator('.task-item[data-issue-key="PROD-1"]').getByRole('textbox', { name: 'Story Points' });
    await pointsInput.focus();
    await expect(pointsInput).toBeEditable();
    await pointsInput.fill('0.755');
    await pointsInput.press('Enter');
    await waitForCallCount(calls, call => call.pathname === '/api/issues/PROD-1/field' && call.method === 'POST', 1);
    const posts = calls.filter(call => call.pathname === '/api/issues/PROD-1/field' && call.method === 'POST');
    expect(posts).toHaveLength(1);
    expect(posts[0].body.value).toBe(0.76);
    await expect(pointsInput).toHaveValue('0.76');
    await expect(pointsInput).toHaveAttribute('aria-invalid', 'false');
});

test('Catch Up waits for sprint metadata and sends its name with alert enrichment', async ({ page }) => {
    const sprintGate = deferred();
    const calls = await installFixture(page, { sprintGate });
    await seedMode(page, 'catchUp');
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'domcontentloaded' });

    // ENG Jira work waits for a validated Sprint catalog (#196, 11c18401), so no tasks or alerts load before it.
    await expect.poll(() => calls.some(call => call.pathname === '/api/sprints')).toBe(true);
    expect(calls.filter(call => call.pathname === '/api/tasks-with-team-name')).toEqual([]);
    expect(calls.filter(isAlertCall)).toEqual([]);
    sprintGate.resolve();
    await waitForCallCount(calls, call => call.pathname === '/api/tasks-with-team-name' && !call.params.purpose, 2);
    await waitForCallCount(calls, isAlertCall, 5);

    const enrichmentCalls = calls.filter(call => call.pathname === '/api/tasks-with-team-name' && call.params.purpose === 'alerts');
    expect(enrichmentCalls).toHaveLength(2);
    expect(enrichmentCalls.map(call => call.params.sprintName)).toEqual([selectedSprintName, selectedSprintName]);
});

for (const mode of ['board', 'planning', 'statistics']) {
    test(`${mode} initial mode neither requests nor renders Catch Up alerts`, async ({ page }) => {
        const calls = await installFixture(page);
        await seedMode(page, mode);

        await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });
        await waitForCallCount(calls, call => call.pathname === '/api/tasks-with-team-name' && !call.params.purpose, 2);
        expect(calls.filter(isAlertCall)).toEqual([]);
        await expect(page.locator('.alerts-panel-toolbar')).toHaveCount(0);
        await expect(page.locator('#eng-alert-panels')).toHaveCount(0);
    });
}

test('Board refresh re-arms deferred alerts for the next Catch Up entry', async ({ page }) => {
    const calls = await installFixture(page);
    await seedMode(page, 'catchUp');
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });
    await waitForCallCount(calls, isAlertCall, 5);

    await selectEngMode(page, 'Board');
    await page.getByRole('button', { name: 'Refresh tasks and sprints from Jira' }).click();
    await waitForCallCount(calls, call => call.pathname === '/api/tasks-with-team-name' && !call.params.purpose, 4);
    expect(calls.filter(isAlertCall)).toHaveLength(5);

    await selectEngMode(page, 'Catch Up');
    await waitForCallCount(calls, isAlertCall, 10);
});

test('Planning mutation re-arms deferred alerts for the next Catch Up entry', async ({ page }) => {
    const calls = await installFixture(page);
    await seedMode(page, 'catchUp');
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });
    await waitForCallCount(calls, isAlertCall, 5);

    await selectEngMode(page, 'Planning');
    await page.getByRole('button', { name: 'Select All' }).click();
    // Planning is the Table only (#323): its Story rows carry the pill.
    await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    const statusTrigger = page.locator('[data-status-transition-trigger][data-issue-kind="story"][data-issue-key="PROD-1"]');
    await statusTrigger.click();
    await page.locator('.status-transition-menu[data-issue-key="PROD-1"]')
        .getByRole('menuitem', { name: 'In Progress' }).click();
    await waitForCallCount(calls, call => call.pathname === '/api/issues/transitions' && call.method === 'POST', 1);
    // A Story pill changes only its own issue: the local patch replaces any task-list refetch.
    await expect(statusTrigger).toHaveText(/In Progress/);
    expect(calls.filter(call => call.pathname === '/api/tasks-with-team-name' && !call.params.purpose)).toHaveLength(2);
    expect(calls.filter(isAlertCall)).toHaveLength(5);

    await selectEngMode(page, 'Catch Up');
    await waitForCallCount(calls, isAlertCall, 10);
});

test('future-sprint backlog is Catch Up-only and waits for both visible task responses', async ({ page }) => {
    const productGate = deferred();
    const techGate = deferred();
    const calls = await installFixture(page, {
        visibleGates: { product: productGate, tech: techGate },
        sprintState: 'future',
    });
    await seedMode(page, 'planning');
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'domcontentloaded' });
    await waitForCallCount(calls, call => call.pathname === '/api/tasks-with-team-name' && !call.params.purpose, 2);
    expect(calls.filter(call => call.pathname === '/api/backlog-epics')).toEqual([]);

    await selectEngMode(page, 'Catch Up');
    productGate.resolve();
    await expect(page.getByText('product visible story')).toBeVisible();
    expect(calls.filter(call => call.pathname === '/api/backlog-epics')).toEqual([]);

    techGate.resolve();
    await expect(page.getByText('tech visible story')).toBeVisible();
    await waitForCallCount(calls, call => call.pathname === '/api/backlog-epics', 2);
    await waitForCallCount(calls, isAlertCall, 7);
});

test('older overlapping alert cohort cannot overwrite newer Catch Up results', async ({ page }) => {
    const staleGate = deferred();
    const calls = await installFixture(page, {
        alertCohorts: [
            { gate: staleGate, label: 'Stale ' },
            { label: 'Fresh ' },
        ],
    });
    await seedMode(page, 'catchUp');
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'domcontentloaded' });
    await waitForCallCount(calls, isAlertCall, 5);

    await selectEngMode(page, 'Board');
    await page.getByRole('button', { name: 'Refresh tasks and sprints from Jira' }).click();
    await waitForCallCount(calls, call => isAlertCall(call) && call.alertCohort === 0 && call.aborted, 5);
    await waitForCallCount(calls, call => call.pathname === '/api/tasks-with-team-name' && !call.params.purpose, 4);
    await selectEngMode(page, 'Catch Up');
    await waitForCallCount(calls, isAlertCall, 10);

    await expect(page.locator('#eng-alert-missing').getByRole('button', { name: /Fresh product visible story/ })).toBeVisible();
    await expect(page.locator('#eng-alert-empty').getByRole('button', { name: /Fresh product empty epic/ })).toBeVisible();
    await expect(page.locator('#eng-alert-done').getByRole('button', { name: /Fresh product ready epic/ })).toBeVisible();
    staleGate.resolve();
    await expect(page.getByText('Stale product visible story')).toHaveCount(0);
    await expect(page.getByText('Stale product empty epic')).toHaveCount(0);
    await expect(page.getByText('Stale product ready epic')).toHaveCount(0);
    await expect(page.locator('#eng-alert-missing').getByRole('button', { name: /Fresh product visible story/ })).toBeVisible();
    await expect(page.locator('#eng-alert-empty').getByRole('button', { name: /Fresh product empty epic/ })).toBeVisible();
    await expect(page.locator('#eng-alert-done').getByRole('button', { name: /Fresh product ready epic/ })).toBeVisible();
});

test('leaving Catch Up during alert loading starts a replacement cohort on re-entry', async ({ page }) => {
    const abandonedGate = deferred();
    const calls = await installFixture(page, {
        alertCohorts: [
            { gate: abandonedGate, label: 'Abandoned ' },
            { label: 'Resumed ' },
        ],
    });
    await seedMode(page, 'catchUp');
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'domcontentloaded' });
    await waitForCallCount(calls, isAlertCall, 5);

    await selectEngMode(page, 'Board');
    await waitForCallCount(calls, call => isAlertCall(call) && call.alertCohort === 0 && call.aborted, 5);
    expect(calls.filter(isAlertCall)).toHaveLength(5);
    await selectEngMode(page, 'Catch Up');
    await waitForCallCount(calls, isAlertCall, 10);

    await expect(page.locator('#eng-alert-missing').getByRole('button', { name: /Resumed product visible story/ })).toBeVisible();
    abandonedGate.resolve();
    await expect(page.getByText('Abandoned product visible story')).toHaveCount(0);
    await expect(page.locator('#eng-alert-missing').getByRole('button', { name: /Resumed product visible story/ })).toBeVisible();
});

// Task 13b: a Catch Up status edit no longer rearms the department cohort. An in-flight cohort completes untouched and the edited epic's
// server-backed alerts are re-checked once it has settled (an older cohort answer can therefore never overwrite the re-check).
test('Catch Up status mutation keeps its in-flight alert cohort and re-checks only the edited epic after it settles', async ({ page }) => {
    const preMutationGate = deferred();
    const calls = await installFixture(page, {
        alertCohorts: [
            { gate: preMutationGate, label: 'Pre-mutation ' },
        ],
    });
    await seedMode(page, 'catchUp');
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'domcontentloaded' });
    await waitForCallCount(calls, isAlertCall, 5);

    const sinceEdit = calls.length;
    const statusTrigger = page.locator('[data-status-transition-trigger][data-issue-kind="story"][data-issue-key="PROD-1"]');
    await statusTrigger.click();
    await page.locator('.status-transition-menu[data-issue-key="PROD-1"]')
        .getByRole('menuitem', { name: 'In Progress' }).click();
    await waitForCallCount(calls, call => call.pathname === '/api/issues/transitions' && call.method === 'POST', 1);
    await page.waitForTimeout(800);
    expect(calls.filter(isAlertCall), 'the held cohort is neither replaced nor followed by a re-check while it is in flight').toHaveLength(5);
    expect(calls.filter(call => isAlertCall(call) && call.aborted)).toEqual([]);

    preMutationGate.resolve();
    await expect(page.locator('#eng-alert-missing').getByRole('button', { name: /Pre-mutation product visible story/ })).toBeVisible();
    await expect.poll(() => calls.slice(sinceEdit).filter(call => call.params.epicKeys && call.params.purpose === 'ready-to-close').length).toBe(2);
    await page.waitForTimeout(500);
    const scoped = calls.slice(sinceEdit).filter(call => call.params.epicKeys);
    expect(scoped.length).toBeGreaterThan(0);
    scoped.forEach(call => expect(call.params.epicKeys).toBe('PROD-EPIC'));
    expect(calls.slice(sinceEdit).filter(call => isAlertCall(call) && !call.params.epicKeys), 'no second department cohort').toEqual([]);
    expect(calls.filter(call => call.pathname === '/api/tasks-with-team-name' && !call.params.purpose)).toHaveLength(2);
});

// Story Points and assignee edits keep the department rearm (status and priority edits re-check only their epic; see the test above).
test('Catch Up Story Points edit aborts and replaces its in-flight alert cohort without refetching visible tasks', async ({ page }) => {
    const preMutationGate = deferred();
    const calls = await installFixture(page, {
        alertCohorts: [
            { gate: preMutationGate, label: 'Pre-mutation ' },
            { label: 'Post-mutation ' },
        ],
    });
    await seedMode(page, 'catchUp');
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'domcontentloaded' });
    await waitForCallCount(calls, isAlertCall, 5);

    const pointsInput = page.locator('.task-item[data-issue-key="PROD-1"]').getByRole('textbox', { name: 'Story Points' });
    await pointsInput.focus();
    await expect(pointsInput).toBeEditable();
    await pointsInput.fill('5');
    await pointsInput.press('Enter');
    await waitForCallCount(calls, call => call.pathname === '/api/issues/PROD-1/field' && call.method === 'POST', 1);
    await waitForCallCount(calls, call => isAlertCall(call) && call.alertCohort === 0 && call.aborted, 5);
    await waitForCallCount(calls, isAlertCall, 10);

    expect(calls.filter(call => call.pathname === '/api/tasks-with-team-name' && !call.params.purpose)).toHaveLength(2);
    expect(calls.filter(call => call.params.purpose === 'epic-alerts'), 'the department rearm makes no epic-scoped re-check').toEqual([]);
    await expect(page.locator('#eng-alert-missing').getByRole('button', { name: /Post-mutation product visible story/ })).toBeVisible();
    preMutationGate.resolve();
    await expect(page.getByText('Pre-mutation product visible story')).toHaveCount(0);
});
