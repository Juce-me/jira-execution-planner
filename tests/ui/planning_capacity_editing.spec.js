const path = require('node:path');
const fs = require('node:fs');
const esbuild = require('./fixture_bundles');
const { test, expect } = require('@playwright/test');
const { installDashboardShell } = require('./epm_view_fixture');
const { createPlanningReviewMock } = require('./planning_review_mock');

const repoRoot = path.join(__dirname, '..', '..');
const capacityArtifactDir = path.join(repoRoot, '.superpowers', 'sdd', 'EXEC-planning-capacity-editing', 'task-8-artifacts');
const appBaseUrl = process.env.JEP_TEST_BASE_URL || 'http://127.0.0.1:5050';
const sprintId = 3001;
const sprintName = '2026Q2';
const nextSprintId = 3002;
const nextSprintName = '2026Q3';
const deliverySummary = { id: 'delivery', name: 'DELIVERY', revision: 2, model: 'rnd_2027', fromQuarter: '2026Q1', throughQuarter: null, roleTypes: {
    planning: { id: '6', name: 'Epic', hierarchyLevel: 1 }, parent: { id: '11700', name: 'Initiative', hierarchyLevel: 2 },
    ancestor: { id: '12723', name: 'Objective', hierarchyLevel: 3 }, optionalAncestor: null } };
const planningScopeKey = `planning::${sprintId}::group-capacity`;
const selectedKeys = ['PLAN-ALPHA', 'PLAN-BETA', 'PLAN-GAMMA'];
let dashboardJs;
let dashboardCss;

test.beforeAll(() => {
    dashboardJs = esbuild.buildSync({
        entryPoints: [path.join(repoRoot, 'frontend', 'src', 'dashboard.jsx')],
        bundle: true,
        write: false,
        format: 'iife',
        loader: { '.css': 'empty' },
        define: { 'process.env.NODE_ENV': '"test"' },
    }).outputFiles[0].text;
    dashboardCss = esbuild.buildSync({
        entryPoints: [path.join(repoRoot, 'frontend', 'src', 'styles', 'dashboard.css')],
        bundle: true,
        write: false,
    }).outputFiles[0].text;
});

function json(route, body, status = 200) {
    return route.fulfill({
        status,
        contentType: 'application/json',
        body: JSON.stringify(body),
    });
}

function requestBody(request) {
    try {
        return request.postDataJSON();
    } catch (_error) {
        return null;
    }
}

function story(key, teamId, teamName, storyPoints, issueSprintId = sprintId, issueSprintName = sprintName) {
    return {
        id: key,
        key,
        fields: {
            summary: `${teamName} selected planning story`,
            status: { name: 'To Do' },
            priority: { name: 'Major' },
            issuetype: { name: 'Story' },
            assignee: { displayName: `${teamName} Owner` },
            customfield_10004: storyPoints,
            epicKey: 'PLAN-EPIC',
            parentSummary: 'Synthetic planning epic',
            projectKey: 'PLAN',
            teamId,
            teamName,
            sprint: [{ id: issueSprintId, name: issueSprintName, state: 'active' }],
            customfield_10101: [{ id: issueSprintId, name: issueSprintName, state: 'active' }],
        },
    };
}

const stories = [
    story('PLAN-ALPHA', 'team-alpha', 'Alpha', 8),
    story('PLAN-BETA', 'team-beta', 'Beta', 4),
    story('PLAN-GAMMA', 'team-gamma', 'Gamma', 2),
];

const nextStories = [
    story('PLAN-ALPHA', 'team-alpha', 'Alpha', 8, nextSprintId, nextSprintName),
    story('PLAN-BETA', 'team-beta', 'Beta', 4, nextSprintId, nextSprintName),
    story('PLAN-GAMMA', 'team-gamma', 'Gamma', 2, nextSprintId, nextSprintName),
];

function buildCapacityFixtureData(teamCount, longTeamLabel = false, actionlessLongTeam = false) {
    const teamNames = ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Zeta', 'Eta'].slice(0, teamCount);
    if (longTeamLabel) {
        teamNames[teamNames.length - 1] = 'Synthetic Capacity Reliability Enablement and Cross-Functional Delivery Operations Team';
    }
    const fixtureStory = (teamName, index, issueSprintId = sprintId, issueSprintName = sprintName) => {
        const isLongSyntheticTeam = teamName.startsWith('Synthetic Capacity');
        const fixture = story(
            isLongSyntheticTeam ? `PLAN-SYNTHETIC-${index + 1}` : `PLAN-${teamName.toUpperCase()}`,
            isLongSyntheticTeam ? `team-synthetic-${index + 1}` : `team-${teamName.toLowerCase()}`,
            teamName,
            Math.max(1, 8 - index),
            issueSprintId,
            issueSprintName,
        );
        if (isLongSyntheticTeam) {
            fixture.fields.summary = 'Synthetic selected planning story';
            fixture.fields.assignee = { displayName: 'Synthetic Owner' };
        }
        return fixture;
    };
    const fixtureStories = teamNames.map((teamName, index) => fixtureStory(teamName, index));
    const fixtureNextStories = teamNames.map((teamName, index) => fixtureStory(teamName, index, nextSprintId, nextSprintName));
    const capacities = Object.fromEntries(teamNames.map((teamName, index) => [
        teamName,
        index === 1 ? 0 : Math.max(0, 5.5 - index),
    ]));
    const entries = teamNames.map((teamName, index) => ({
        teamName,
        issueKey: `CAP-${101 + index}`,
        capacity: capacities[teamName],
    })).filter(entry => !actionlessLongTeam || entry.teamName !== teamNames.at(-1));
    return {
        teamNames,
        stories: fixtureStories,
        nextStories: fixtureNextStories,
        selectedKeys: fixtureStories.map(issue => issue.key),
        capacityPayload: {
            enabled: true,
            mutationEnabled: true,
            sprint: sprintName,
            capacities,
            entries,
        },
        nextCapacityPayload: {
            enabled: true,
            mutationEnabled: true,
            sprint: nextSprintName,
            capacities,
            entries,
        },
    };
}

const capacityPayload = {
    enabled: true,
    mutationEnabled: true,
    sprint: sprintName,
    capacities: { Alpha: 5.5, Beta: 0 },
    entries: [
        { teamName: 'Alpha', issueKey: 'CAP-101', capacity: 5.5 },
        { teamName: 'Beta', issueKey: 'CAP-102', capacity: 0 },
        { teamName: 'Gamma', issueKey: 'CAP-103', capacity: null },
    ],
};

const nextCapacityPayload = {
    enabled: true,
    mutationEnabled: true,
    sprint: nextSprintName,
    capacities: { Alpha: 6, Beta: 1, Gamma: 0 },
    entries: [
        { teamName: 'Alpha', issueKey: 'CAP-201', capacity: 6 },
        { teamName: 'Beta', issueKey: 'CAP-202', capacity: 1 },
        { teamName: 'Gamma', issueKey: 'CAP-203', capacity: 0 },
    ],
};

async function installCapacityFixture(page, options = {}) {
    const fixtureData = options.teamCount
        ? buildCapacityFixtureData(options.teamCount, options.longTeamLabel, options.actionlessLongTeam)
        : null;
    const calls = [];
    const state = {
        authMode: options.authMode || 'atlassian_oauth',
        jiraUrl: options.jiraUrl === undefined ? 'https://jira.example/' : options.jiraUrl,
        capacityProject: options.capacityProject === undefined ? 'CAP' : options.capacityProject,
        capacityConfigRequiresResolution: options.capacityConfigRequiresResolution === true,
        capacityPayload: structuredClone(options.capacityPayload || fixtureData?.capacityPayload || capacityPayload),
        nextCapacityPayload: structuredClone(options.nextCapacityPayload || fixtureData?.nextCapacityPayload || {
            enabled: true, mutationEnabled: true, sprint: nextSprintName, capacities: {}, entries: [],
        }),
        stories: fixtureData?.stories || stories,
        nextStories: fixtureData?.nextStories || nextStories,
        selectedKeys: fixtureData?.selectedKeys || selectedKeys,
        teamNames: fixtureData?.teamNames || ['Alpha', 'Beta', 'Gamma'],
        capacityGetStatus: options.capacityGetStatus || 200,
        capacityGetGate: null,
        patchResponse: options.patchResponse || ((body, issueKey) => ({
            issueKey,
            teamName: body.teamName,
            previousCapacity: body.expectedCapacity,
            capacity: body.capacity,
            result: 'success',
        })),
        patchStatus: options.patchStatus || 200,
        groups: options.groups === 2 ? 2 : 1,
    };

    if (options.controlCapacityPatches || options.controlCapacityReads) {
        await page.addInitScript(({ controlPatches, controlReads }) => {
            const nativeFetch = window.fetch.bind(window);
            const pendingPatches = [];
            const pendingReads = [];
            window.__capacityPatchTest = {
                requests: [],
                pending: pendingPatches,
                settle(index, body, status = 200) {
                    const request = pendingPatches[index];
                    if (!request || request.settled) throw new Error(`No unsettled capacity PATCH ${index}`);
                    request.settled = true;
                    request.resolve(new Response(JSON.stringify(body), {
                        status,
                        headers: { 'Content-Type': 'application/json' },
                    }));
                },
            };
            window.__capacityReadTest = {
                enabled: false,
                requests: [],
                pending: pendingReads,
                settle(index, body, status = 200) {
                    const request = pendingReads[index];
                    if (!request || request.settled) throw new Error(`No unsettled capacity GET ${index}`);
                    request.settled = true;
                    request.resolve(new Response(JSON.stringify(body), {
                        status,
                        headers: { 'Content-Type': 'application/json' },
                    }));
                },
            };
            window.fetch = (input, init = {}) => {
                const url = new URL(typeof input === 'string' ? input : input.url, window.location.href);
                const method = String(init.method || input?.method || 'GET').toUpperCase();
                if (controlPatches && method === 'PATCH' && url.pathname.startsWith('/api/capacity/')) {
                    const request = {
                        pathname: url.pathname,
                        body: JSON.parse(init.body || '{}'),
                        settled: false,
                    };
                    window.__capacityPatchTest.requests.push(request);
                    return new Promise(resolve => {
                        request.resolve = resolve;
                        pendingPatches.push(request);
                    });
                }
                if (
                    controlReads
                    && window.__capacityReadTest.enabled
                    && method === 'GET'
                    && url.pathname === '/api/capacity'
                ) {
                    const request = {
                        sprintName: url.searchParams.get('sprint'),
                        settled: false,
                    };
                    window.__capacityReadTest.requests.push(request);
                    return new Promise(resolve => {
                        request.resolve = resolve;
                        pendingReads.push(request);
                    });
                }
                return nativeFetch(input, init);
            };
        }, {
            controlPatches: Boolean(options.controlCapacityPatches),
            controlReads: Boolean(options.controlCapacityReads),
        });
    }

    await installDashboardShell(page);
    await page.route('**/frontend/dist/dashboard.js', route => route.fulfill({
        status: 200,
        contentType: 'application/javascript',
        body: dashboardJs,
    }));
    await page.route('**/frontend/dist/dashboard.css', route => route.fulfill({
        status: 200,
        contentType: 'text/css',
        body: dashboardCss,
    }));
    await page.route('**/api/**', async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        const body = requestBody(request);
        calls.push({
            method: request.method(),
            pathname: url.pathname,
            params: Object.fromEntries(url.searchParams.entries()),
            body,
            headers: request.headers(),
        });

        if (url.pathname === '/api/auth/refresh') return route.fulfill({ status: 204, body: '' });
        if (url.pathname === '/api/auth/csrf') return json(route, { csrfToken: 'csrf-capacity' });
        if (url.pathname === '/api/analytics/context') {
            return json(route, { enabled: true, measurementId: 'G-SYNTHETIC' });
        }
        if (url.pathname === '/api/config') {
            return json(route, {
                jiraUrl: state.jiraUrl,
                capacityProject: state.capacityProject,
                capacityConfigRequiresResolution: state.capacityConfigRequiresResolution,
                authMode: state.authMode,
                projectsConfigured: true,
                environmentConfigExists: true,
                settingsAdminOnly: true,
                userCanEditSettings: false,
                userCanEditEpmConfig: false,
                ...(options.delivery ? {
                    workConfigurationsEnabled: true, workConfigurationsPromoted: true,
                    workConfigurationSummaries: [deliverySummary], adminSettingsMissingByConfiguration: { delivery: [] },
                    sharedConfig: { version: 1, capacity: {}, statsPriorityWeights: [] }, sharedConfigRevision: 3,
                } : {}),
            });
        }
        if (url.pathname === '/api/work-structure/config' && options.delivery) return json(route, { workConfigurations: { version: 1, promotionRevision: 6, configurations: [] }, configRevision: 3, promoted: true, userCanEditSettings: false, featureEnabled: true });
        if (url.pathname === '/api/version') return json(route, { enabled: false });
        if (url.pathname === '/api/groups-config') {
            return json(route, {
                version: 1,
                configRevision: 1,
                source: 'workspace_db',
                defaultGroupId: 'group-capacity',
                groups: [{
                    id: 'group-capacity',
                    name: 'Capacity Department',
                    teamIds: state.stories.map(issue => issue.fields.teamId),
                    labels: ['capacity_test'],
                    excludedCapacityEpics: [],
                }, ...(state.groups === 2 ? [{
                    // `groups: 2` adds a second configured group so the header group control is usable; nothing is scoped to it.
                    id: 'group-capacity-b',
                    name: 'Second Capacity Department',
                    teamIds: ['team-second-only'],
                    labels: ['capacity_second'],
                    excludedCapacityEpics: [],
                }] : [])],
                preferences: {
                    onboardingRequired: false,
                    customized: true,
                    visibleGroupIds: state.groups === 2 ? ['group-capacity', 'group-capacity-b'] : ['group-capacity'],
                    effectiveVisibleGroupIds: state.groups === 2 ? ['group-capacity', 'group-capacity-b'] : ['group-capacity'],
                    activeGroupId: 'group-capacity',
                },
            });
        }
        if (url.pathname === '/api/projects/selected') return json(route, { selected: [] });
        if (url.pathname === '/api/board-config') return json(route, { boardId: '1', boardName: 'Synthetic' });
        if (url.pathname === '/api/stats/priority-weights-config') return json(route, { weights: [] });
        if (url.pathname === '/api/sprints') {
            const rows = [
                { id: sprintId, name: sprintName, state: 'active' },
                { id: nextSprintId, name: nextSprintName, state: 'future' },
            ];
            if (options.delivery) {
                const configurationId = url.searchParams.get('configurationId') || '';
                if (!configurationId) return json(route, { error: 'configuration_required' }, 409);
                return json(route, { sprints: rows.map(item => ({ ...item, configurationId })), context: { configurationId, configurationRevision: Number(url.searchParams.get('configurationRevision')) } });
            }
            return json(route, { sprints: rows });
        }
        if (url.pathname === '/api/tasks-with-team-name') {
            const purpose = url.searchParams.get('purpose');
            const project = url.searchParams.get('project');
            const requestedSprint = url.searchParams.get('sprint');
            const issuesBySprint = {
                [sprintId]: state.stories,
                [nextSprintId]: state.nextStories,
            };
            const issues = !purpose && (project === 'product' || (options.delivery && project === 'all'))
                ? (issuesBySprint[String(requestedSprint)] || [])
                : [];
            const epic = {
                key: 'PLAN-EPIC', summary: 'Synthetic planning epic', status: { name: 'In Progress' },
                teamId: 'team-alpha', teamName: 'Alpha', labels: ['capacity_test'],
            };
            return json(route, {
                issues,
                epics: issues.length ? { [epic.key]: epic } : {},
                epicsInScope: issues.length ? [epic] : [],
                names: {},
            });
        }
        if (url.pathname === '/api/missing-info') return json(route, { issues: [], epics: [], count: 0, epicCount: 0 });
        if (url.pathname === '/api/backlog-epics') return json(route, { epics: [] });
        if (url.pathname === '/api/dependencies') return json(route, { dependencies: {} });
        if (url.pathname === '/api/capacity' && request.method() === 'GET') {
            if (state.capacityGetGate) await state.capacityGetGate;
            const payload = String(url.searchParams.get('sprint')) === nextSprintName
                ? state.nextCapacityPayload
                : state.capacityPayload;
            return json(route, payload, state.capacityGetStatus);
        }
        if (url.pathname.startsWith('/api/capacity/') && request.method() === 'PATCH') {
            const issueKey = decodeURIComponent(url.pathname.split('/').pop());
            const response = await (typeof state.patchResponse === 'function'
                ? state.patchResponse(body, issueKey, calls)
                : state.patchResponse);
            return json(route, response, state.patchStatus);
        }
        return json(route, {});
    });

    await page.addInitScript(({ prefs, scopeKey, nextScopeKey, keys }) => {
        window.localStorage.setItem('jira_dashboard_ui_prefs_v1', JSON.stringify(prefs));
        window.localStorage.setItem('jira_dashboard_planning_state_v1', JSON.stringify({
            [scopeKey]: { selectedTaskKeys: keys, selectedTeams: ['all'], selectionMode: 'manual' },
            [nextScopeKey]: { selectedTaskKeys: keys, selectedTeams: ['all'], selectionMode: 'manual' },
        }));
    }, {
        prefs: {
            selectedView: 'eng', selectedSprint: sprintId, sprintName,
            activeGroupId: 'group-capacity', showPlanning: true, showScenario: false,
            showStats: false, showBoard: false, selectedTeams: ['all'],
            ...(options.delivery ? { selectedQuarter: sprintName } : {}),
            ...(options.prefs || {}),
        },
        scopeKey: planningScopeKey,
        nextScopeKey: `planning::${nextSprintId}::group-capacity`,
        keys: state.selectedKeys,
    });
    return { calls, state };
}

async function openPlanning(page, options = {}) {
    const fixture = await installCapacityFixture(page, options);
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });
    await expect(page.locator('.planning-panel.open')).toBeVisible();
    // Planning is the Table only (#323): its overview starts compact, so the capacity cards are behind Show capacity details.
    if (options.details !== false) await showCapacityDetails(page);
    await expect(page.locator('.planning-team-capacity-cards .team-stat-card')).toHaveCount(options.teamCount || 3);
    // The opened panel's padding transitions for 0.6s; idle geometry is read only after it settles (headed Firefox and
    // WebKit are still mid-transition here, which read as a hover width change).
    await page.evaluate(() => Promise.all(document.getAnimations().filter(item => item instanceof CSSTransition).map(item => item.finished)));
    return fixture;
}

// The overview starts compact; Show capacity details is a direct overview button (2026-11-06).
async function showCapacityDetails(page) {
    await page.getByRole('button', { name: 'Show capacity details', exact: true }).click();
}

// Group-scoped review stubs: the group comes from the GET query or the values-read/PATCH body, and each group has its own
// schema (none has columns by default). `derived: true` gives group-capacity a Story number sum column, which rolls up onto
// Epic rows; it stays off so the existing Epic-mode tests see no derived columns.
async function stubGroupReview(page, { derived = false } = {}) {
    const groupOf = request => request.method() === 'GET' ? new URL(request.url()).searchParams.get('groupId') : requestBody(request)?.groupId ?? null;
    const columnsFor = groupId => derived && groupId === 'group-capacity' ? [{ id: 'effort', rowKind: 'story', label: 'Effort', type: 'number', aggregation: 'sum', order: 0 }] : [];
    const reviewGroups = [];
    // The shared Planning review payload carries `plan` and `scopeProof` (#331); the mock adds them to each response.
    const planning = createPlanningReviewMock();
    const planned = (route, body) => json(route, planning.response(route.request(), body));
    await page.route(/\/api\/eng\/sprints\/[^/?]+\/review(?:\?.*)?$/, route => { const groupId = groupOf(route.request()); reviewGroups.push(groupId); return planned(route, { schemaRevision: 1, columns: columnsFor(groupId), layouts: {}, capabilities: { canRead: true, canSave: true } }); });
    await page.route(/\/api\/eng\/sprints\/[^/?]+\/review\/values\/read(?:\?.*)?$/, route => { reviewGroups.push(groupOf(route.request())); return planned(route, { cells: [], unavailableIssueIds: [] }); });
    return reviewGroups;
}

function capacityCalls(calls, method) {
    return calls.filter(call => call.method === method && (
        call.pathname === '/api/capacity'
        || (call.pathname.startsWith('/api/capacity/') && call.pathname !== '/api/capacity/config')
    ));
}

async function selectSprint(page, name) {
    const toggle = page.locator('.sprint-dropdown-toggle').first();
    await toggle.click();
    if (await page.locator('.sprint-dropdown-option').count() === 0) await toggle.click();
    await page.locator('.sprint-dropdown-option', { hasText: name }).click();
}

async function expectSolidAccentFocus(page, locator) {
    const focusStyle = await locator.evaluate(node => {
        const style = getComputedStyle(node);
        return {
            focusVisible: node.matches(':focus-visible'),
            outlineColor: style.outlineColor,
            outlineStyle: style.outlineStyle,
            outlineWidth: style.outlineWidth,
        };
    });
    const accentColor = await page.evaluate(() => {
        const probe = document.createElement('span');
        probe.style.color = 'var(--accent)';
        document.body.appendChild(probe);
        const color = getComputedStyle(probe).color;
        probe.remove();
        return color;
    });
    const diagnostic = JSON.stringify(focusStyle);
    expect(focusStyle.focusVisible, diagnostic).toBe(true);
    expect(focusStyle.outlineColor, diagnostic).toBe(accentColor);
    expect(focusStyle.outlineStyle, diagnostic).toBe('solid');
    expect(focusStyle.outlineWidth, diagnostic).toBe('2px');
}

async function captureCapacityScreenshot(page, testInfo, name, options = {}) {
    await page.evaluate(async () => {
        await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
        await Promise.race([
            Promise.all(document.getAnimations({ subtree: true })
                .map(animation => animation.finished.catch(() => undefined))),
            new Promise(resolve => window.setTimeout(resolve, 1200)),
        ]);
    });
    fs.mkdirSync(capacityArtifactDir, { recursive: true });
    await page.screenshot({ path: path.join(capacityArtifactDir, `${name}.png`), fullPage: Boolean(options.fullPage) });
}

test('planning team capacity cards stay alphabetical when selected story points change', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    // Changing the plan needs a saving-capable shared review; its routes must win over the fixture's catch-all.
    await installCapacityFixture(page, { teamCount: 7 });
    await stubGroupReview(page);
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });
    await showCapacityDetails(page);
    const teamLabels = page.locator('.planning-team-capacity-cards .team-stat-label');
    const alphabeticalOrder = ['Alpha', 'Beta', 'Delta', 'Epsilon', 'Eta', 'Gamma', 'Zeta'];

    await expect(teamLabels).toHaveText(alphabeticalOrder);
    // Planning is the Table only (#323): change the planned Story Points through the Story row's checkbox.
    await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    await page.getByRole('checkbox', { name: 'Select PLAN-ALPHA', exact: true }).click();
    await expect(teamLabels).toHaveText(alphabeticalOrder);
    await captureCapacityScreenshot(page, testInfo, 'capacity-cards-alphabetical');
});

test('capacity hover reveals safe Jira and edit controls without changing the idle cards', async ({ page }) => {
    await page.setViewportSize({ width: 1028, height: 720 });
    const fixture = await openPlanning(page);

    const card = page.locator('.team-stat-card', { hasText: 'Alpha' });
    const rail = card.locator('.team-capacity-action-rail');
    await expect(rail).toHaveCount(1);
    const idle = await rail.evaluate((node) => ({
        opacity: getComputedStyle(node).opacity,
        pointerEvents: getComputedStyle(node).pointerEvents,
    }));
    expect(idle).toEqual({ opacity: '0', pointerEvents: 'none' });

    const before = await card.boundingBox();
    await card.hover();
    await expect(rail).toHaveCSS('opacity', '1');
    await expect(rail).toHaveCSS('pointer-events', 'auto');
    await expect(rail.locator('a,button')).toHaveCount(2);

    const jira = card.getByRole('link', { name: 'Open Alpha capacity ticket in Jira' });
    const pencil = card.getByRole('button', { name: 'Edit Alpha capacity' });
    await expect(jira).toHaveAttribute('href', 'https://jira.example/browse/CAP-101');
    await expect(jira).toHaveAttribute('target', '_blank');
    await expect(jira).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(pencil).toBeEnabled();
    await expect(pencil).toHaveClass(/icon-button--sm/);
    const railActionGeometry = await Promise.all([jira, pencil].map(action => action.evaluate(node => {
        const rect = node.getBoundingClientRect();
        return { width: rect.width, height: rect.height };
    })));
    expect(railActionGeometry).toEqual([
        { width: 24, height: 24 },
        { width: 24, height: 24 },
    ]);

    const geometry = await card.evaluate((node) => {
        const railRect = node.querySelector('.team-capacity-action-rail').getBoundingClientRect();
        const barRect = node.querySelector('.microbar').getBoundingClientRect();
        return { gap: barRect.top - railRect.bottom };
    });
    expect(geometry.gap).toBeGreaterThan(0);
    expect(await card.boundingBox()).toEqual(before);

    await jira.evaluate((link) => {
        link.addEventListener('click', event => event.preventDefault(), { capture: true, once: true });
        link.click();
    });
    await expect.poll(() => page.evaluate(() => window.dataLayer?.some(entry => (
        entry.event_name === 'external_link_opened'
        && entry.link_type === 'jira_issue_browse'
        && entry.source_surface === 'planning'
    )))).toBe(true);
    const analyticsPayload = await page.evaluate(() => window.dataLayer.find(entry => (
        entry.event_name === 'external_link_opened'
        && entry.link_type === 'jira_issue_browse'
        && entry.source_surface === 'planning'
    )));
    expect(JSON.stringify(analyticsPayload)).not.toContain('CAP-101');
    expect(JSON.stringify(analyticsPayload)).not.toContain('Alpha');

    for (const invalidBase of ['', 'jira.example', '//jira.example', 'ftp://jira.example']) {
        fixture.state.jiraUrl = invalidBase;
        await page.reload({ waitUntil: 'networkidle' }); await showCapacityDetails(page);
        await expect(page.locator('.planning-team-capacity-cards .team-stat-card')).toHaveCount(3);
        const invalidCard = page.locator('.team-stat-card', { hasText: 'Alpha' });
        await expect(invalidCard.getByRole('link', { name: 'Open Alpha capacity ticket in Jira' })).toHaveCount(0);
        await expect(invalidCard.getByRole('button', { name: 'Edit Alpha capacity' })).toHaveCount(1);
    }
});

test('capacity Jira links discard configured query and fragment and reject credentials', async ({ page }) => {
    await page.setViewportSize({ width: 1028, height: 720 });
    const fixture = await openPlanning(page, {
        jiraUrl: 'https://jira.example/legacy/path?source=config#capacity',
    });
    const linkName = 'Open Alpha capacity ticket in Jira';
    const alphaCard = () => page.locator('.team-stat-card', { hasText: 'Alpha' });

    const sanitizedLink = alphaCard().getByRole('link', { name: linkName });
    await expect(sanitizedLink).toHaveAttribute('href', 'https://jira.example/browse/CAP-101');
    const sanitizedParts = await sanitizedLink.evaluate(node => {
        const url = new URL(node.href);
        return { pathname: url.pathname, search: url.search, hash: url.hash };
    });
    expect(sanitizedParts).toEqual({ pathname: '/browse/CAP-101', search: '', hash: '' });

    fixture.state.jiraUrl = 'https://jira.example?source=config#capacity';
    await page.reload({ waitUntil: 'networkidle' }); await showCapacityDetails(page);
    await expect(alphaCard().getByRole('link', { name: linkName }))
        .toHaveAttribute('href', 'https://jira.example/browse/CAP-101');

    for (const credentialBase of [
        'https://user@jira.example',
        'https://user:password@jira.example/path?source=config#capacity',
    ]) {
        fixture.state.jiraUrl = credentialBase;
        await page.reload({ waitUntil: 'networkidle' }); await showCapacityDetails(page);
        await expect(alphaCard().getByRole('link', { name: linkName })).toHaveCount(0);
    }
});

test('capacity Jira pencil Save and Cancel expose solid accent keyboard focus', async ({ page }) => {
    await page.setViewportSize({ width: 1028, height: 720 });
    await openPlanning(page);
    const card = page.locator('.team-stat-card', { hasText: 'Alpha' });
    const rail = card.locator('.team-capacity-action-rail');
    const jira = card.getByRole('link', { name: 'Open Alpha capacity ticket in Jira' });
    const pencil = card.getByRole('button', { name: 'Edit Alpha capacity' });

    await pencil.focus();
    await page.keyboard.press('Shift+Tab');
    await expect(jira).toBeFocused();
    await expectSolidAccentFocus(page, jira);
    await expect(rail).toHaveCSS('opacity', '1');
    await expect(rail).toHaveCSS('pointer-events', 'auto');
    const focusGeometry = await card.evaluate(node => {
        const railRect = node.querySelector('.team-capacity-action-rail').getBoundingClientRect();
        const barRect = node.querySelector('.microbar').getBoundingClientRect();
        return { gap: barRect.top - railRect.bottom, railHeight: railRect.height };
    });
    expect(focusGeometry.gap).toBeGreaterThan(0);
    expect(focusGeometry.railHeight).toBe(24);

    await page.keyboard.press('Tab');
    await expect(pencil).toBeFocused();
    await expectSolidAccentFocus(page, pencil);
    await page.keyboard.press('Enter');

    const input = card.getByRole('spinbutton', { name: 'Alpha Jira total planned capacity' });
    await expect(input).toBeFocused();
    await input.fill('6');
    await page.keyboard.press('Tab');
    const save = card.getByRole('button', { name: 'Save Alpha capacity' });
    await expect(save).toBeFocused();
    await expectSolidAccentFocus(page, save);
    await page.keyboard.press('Tab');
    const cancel = card.getByRole('button', { name: 'Cancel Alpha capacity edit' });
    await expect(cancel).toBeFocused();
    await expectSolidAccentFocus(page, cancel);

    const editorGeometry = await card.locator('.team-capacity-editor-row').evaluate(row => (
        [...row.querySelectorAll('button')].map(node => ({
            height: node.getBoundingClientRect().height,
            top: node.getBoundingClientRect().top,
        }))
    ));
    expect(editorGeometry.map(item => item.height)).toEqual([28, 28]);
    expect(Math.round(editorGeometry[0].top)).toBe(Math.round(editorGeometry[1].top));
});

// Team cards never grow (#323, operator rule): an open capacity editor keeps its card at the idle card's exact height.
test('a Team card keeps its idle height while its capacity editor is open, at rest and with the panel stuck', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openPlanning(page);
    const card = page.locator('.team-stat-card', { hasText: 'Alpha' });
    const settled = () => page.evaluate(() => Promise.all(document.getAnimations({ subtree: true }).map(animation => animation.finished.catch(() => undefined))));
    // The used height (computed `height`; padding and border are unchanged), exact in every engine. Firefox's DOMRect height of
    // the stuck card differs in the fifth decimal between two equal layouts (58.649994 vs 58.650009), so it is not the measure.
    const height = () => card.evaluate(node => getComputedStyle(node).height);
    for (const state of ['at rest', 'stuck']) {
        if (state === 'stuck') {
            // The short synthetic table cannot scroll the panel into its stuck state, so the page gets room to scroll.
            await page.addStyleTag({ content: 'body{min-height:2400px}' });
            await page.evaluate(() => window.scrollTo(0, 600));
            await expect(page.locator('.planning-panel.stuck')).toHaveCount(1);
        }
        await settled();
        const idle = await height();
        await card.hover();
        const pencil = card.getByRole('button', { name: 'Edit Alpha capacity' });
        const pencilBefore = await pencil.boundingBox();
        await pencil.click();
        await expect(card.locator('form.team-capacity-editor')).toHaveCount(1);
        await settled();
        expect(await height(), `editing card height, ${state}`).toBe(idle);
        // The overlay sits where the bar and meta were: below the label row, inside the card, and it takes the pointer.
        const overlay = await card.evaluate(node => {
            const rect = element => element.getBoundingClientRect().toJSON();
            const input = node.querySelector('.team-capacity-input'), inputBox = input.getBoundingClientRect();
            const hit = document.elementFromPoint(inputBox.left + inputBox.width / 2, inputBox.top + inputBox.height / 2);
            return { card: rect(node), label: rect(node.querySelector('.team-capacity-label-row')), row: rect(node.querySelector('.team-capacity-editor-row')),
                inputHeight: inputBox.height, hitIsInput: hit === input, controls: [...node.querySelectorAll('.team-capacity-editor-row > *')].map(rect) };
        });
        expect(overlay.inputHeight, `28px editor, ${state}`).toBe(28);
        expect(overlay.hitIsInput, `the input takes the pointer, ${state}`).toBe(true);
        expect(overlay.row.top, `below the label row, ${state}`).toBeGreaterThanOrEqual(overlay.label.bottom);
        for (const box of overlay.controls) {
            expect(box.left, `inside the card, ${state}`).toBeGreaterThanOrEqual(overlay.card.left);
            expect(box.right, `inside the card, ${state}`).toBeLessThanOrEqual(overlay.card.right);
            expect(box.bottom, `inside the card, ${state}`).toBeLessThanOrEqual(overlay.card.bottom);
        }
        if (state === 'at rest') {
            await page.mouse.move(5, 890);
            await page.locator('.planning-team-capacity-cards').screenshot({ path: 'tmp/planning-323-every-team/task8/r3-cards-editing-1440x900.png', animations: 'disabled' });
        }
        await card.getByRole('button', { name: 'Cancel Alpha capacity edit' }).click();
        await expect(card.locator('form.team-capacity-editor')).toHaveCount(0);
        await settled();
        expect(await height(), `card height after cancel, ${state}`).toBe(idle);
        await card.hover();
        await settled();
        expect(await pencil.boundingBox(), `the pencil keeps its position, ${state}`).toEqual(pencilBefore);
        if (state === 'at rest') {
            await page.mouse.move(5, 890);
            await page.waitForTimeout(150);
            await page.locator('.planning-team-capacity-cards').screenshot({ path: 'tmp/planning-323-every-team/task8/r3-cards-idle-1440x900.png', animations: 'disabled' });
        }
    }
});

test('a row of Teams with no capacity keeps its card and panel height idle, while editing and after the first save', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    // Every Team has a Jira capacity ticket with a blank value, so no card has a delta (meta) line of its own.
    await openPlanning(page, { capacityPayload: { enabled: true, mutationEnabled: true, sprint: sprintName, capacities: {}, entries: [
        { teamName: 'Alpha', issueKey: 'CAP-101', capacity: null },
        { teamName: 'Beta', issueKey: 'CAP-102', capacity: null },
        { teamName: 'Gamma', issueKey: 'CAP-103', capacity: null },
    ] } });
    const card = page.locator('.team-stat-card', { hasText: 'Alpha' });
    const settled = () => page.evaluate(() => Promise.all(document.getAnimations({ subtree: true }).map(animation => animation.finished.catch(() => undefined))));
    // Computed used heights, exact (see the case above for why not the DOMRect).
    const heights = () => page.evaluate(() => ({
        cards: [...document.querySelectorAll('.planning-team-capacity-cards .team-stat-card')].map(node => getComputedStyle(node).height),
        panel: getComputedStyle(document.querySelector('.planning-panel.open')).height,
    }));
    const capture = name => page.locator('.planning-team-capacity-cards').screenshot({ path: `tmp/planning-323-every-team/task8/r4-no-capacity-${name}-1440x900.png`, animations: 'disabled' });
    await settled();
    const idle = await heights();
    await page.mouse.move(5, 890);
    await capture('idle');
    // A card without a delta keeps an aria-hidden blank meta line, so every card has the same structure.
    for (const team of ['Alpha', 'Beta', 'Gamma']) {
        const meta = page.locator('.team-stat-card', { hasText: team }).locator('.microbar-meta');
        await expect(meta).toHaveCount(1);
        await expect(meta).toHaveAttribute('aria-hidden', 'true');
        await expect(meta).toHaveText(' ');
    }
    await card.hover();
    await card.getByRole('button', { name: 'Edit Alpha capacity' }).click();
    const input = card.getByRole('spinbutton', { name: 'Alpha Jira total planned capacity' });
    await expect(input).toBeFocused();
    await settled();
    expect(await heights(), 'while editing').toEqual(idle);
    await page.mouse.move(5, 890);
    await capture('editing');
    await input.fill('6');
    await input.press('Enter');
    await expect(card.locator('form.team-capacity-editor')).toHaveCount(0);
    await expect(card.locator('.microbar-meta')).toContainText('Cap 6.0');
    await settled();
    expect(await heights(), 'after the first save').toEqual(idle);
    await page.mouse.move(5, 890);
    await capture('saved');
});

test('a status shown while editing sits on the label row\'s one-line context slot and keeps the card height', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    // Product only, so the slot first holds the share note and the status replaces it.
    const fixture = await openPlanning(page, { prefs: { showProduct: true, showTech: false } });
    const card = page.locator('.team-stat-card', { hasText: 'Alpha' });
    const settled = () => page.evaluate(() => Promise.all(document.getAnimations({ subtree: true }).map(animation => animation.finished.catch(() => undefined))));
    const height = () => card.evaluate(node => getComputedStyle(node).height);
    await settled();
    const idle = await height();
    await card.hover();
    await card.getByRole('button', { name: 'Edit Alpha capacity' }).click();
    const input = card.getByRole('spinbutton', { name: 'Alpha Jira total planned capacity' });
    await input.fill('6.5');
    const note = await card.locator('.team-capacity-editor-context[role="note"]').elementHandle();
    fixture.state.patchStatus = 409;
    fixture.state.patchResponse = { error: 'capacity_conflict', currentCapacity: 7 };
    await input.press('Enter');
    const message = 'Capacity changed in Jira to 7.0. Review and save again, or cancel.';
    const status = card.getByRole('status');
    // The live region mounts as a new element; the note's node is gone, not re-roled in place.
    await expect(status).toHaveText(message);
    expect(await note.evaluate(node => node.isConnected), 'the note node left the document').toBe(false);
    expect(await status.evaluate((node, old) => node !== old, note), 'the status is a new element').toBe(true);
    // The accessible text is the whole message, though the line is ellipsized; no native title carries it.
    await expect(status).toHaveText(message);
    await expect(status).toHaveClass('team-capacity-editor-context');
    await expect(status).not.toHaveAttribute('title');
    await expect(input).toHaveAccessibleDescription(message);
    await settled();
    expect(await height(), 'card height while the status shows').toBe(idle);
    const geometry = await card.evaluate(node => {
        const statusNode = node.querySelector('[role="status"]'), style = getComputedStyle(statusNode);
        const range = document.createRange();
        range.setStart(statusNode.firstChild, 0); range.setEnd(statusNode.firstChild, 1);
        const glyph = range.getBoundingClientRect(), box = statusNode.getBoundingClientRect(), cardBox = node.getBoundingClientRect();
        const hit = document.elementFromPoint(glyph.left + glyph.width / 2, glyph.top + glyph.height / 2);
        const overlaps = [...node.querySelectorAll('.team-capacity-editor-row input, .team-capacity-editor-row button')].map(control => control.getBoundingClientRect())
            .some(rect => rect.left < box.right && rect.right > box.left && rect.top < box.bottom && rect.bottom > box.top);
        const label = node.querySelector('.team-stat-label');
        return { nameWhole: label.scrollWidth <= label.clientWidth, hitIsStatus: hit === statusNode, overlaps, visibility: style.visibility, whiteSpace: style.whiteSpace, textOverflow: style.textOverflow,
            truncated: statusNode.scrollWidth > statusNode.clientWidth, oneLine: box.height <= parseFloat(style.lineHeight) + 1, inside: box.left >= cardBox.left && box.right <= cardBox.right };
    });
    expect(geometry).toEqual({ nameWhole: true, hitIsStatus: true, overlaps: false, visibility: 'visible', whiteSpace: 'nowrap', textOverflow: 'ellipsis', truncated: true, oneLine: true, inside: true });
    await page.mouse.move(5, 890);
    await page.locator('.planning-team-capacity-cards').screenshot({ path: 'tmp/planning-323-every-team/task8/r5-long-status-1440x900.png', animations: 'disabled' });
});

test('capacity edit and cancel keep one accessible 28px editor and restore focus', async ({ page }) => {
    await page.setViewportSize({ width: 1028, height: 720 });
    const { calls } = await openPlanning(page);
    const card = page.locator('.team-stat-card', { hasText: 'Alpha' });
    // The baseline is taken after Show capacity details has finished its transition (the cards' width animates for ~400 ms).
    await page.evaluate(() => Promise.all(document.getAnimations({ subtree: true }).map(animation => animation.finished.catch(() => undefined))));
    const originalBox = await card.boundingBox();

    await card.hover();
    await card.getByRole('button', { name: 'Edit Alpha capacity' }).click();
    await expect(page.locator('form.team-capacity-editor')).toHaveCount(1);
    await expect(page.locator('.team-capacity-action-rail')).toHaveCount(0);
    // The bar and meta line stay in the editing card only as invisible, aria-hidden sizers (#323 Task 8 R3, replacing "no
    // .microbar in the editing card"): none is visible, and neither reaches the accessibility tree.
    await expect(card.locator('.microbar:visible, .microbar-meta:visible')).toHaveCount(0);
    await expect(page.locator('.microbar:visible')).toHaveCount(2);
    for (const sizer of [card.locator('.microbar'), card.locator('.microbar-meta')]) {
        await expect(sizer).toHaveCount(1);
        await expect(sizer).toHaveAttribute('aria-hidden', 'true');
        await expect(sizer).toHaveCSS('visibility', 'hidden');
    }
    const editingTree = await card.ariaSnapshot();
    expect(editingTree, 'the sizers are absent from the accessibility tree').not.toMatch(/story points selected|SP ·|-5\.5/);

    const input = card.getByRole('spinbutton', { name: 'Alpha Jira total planned capacity' });
    await expect(input).toBeFocused();
    await expect(input).toHaveValue('5.5');
    const save = card.getByRole('button', { name: 'Save Alpha capacity' });
    const cancel = card.getByRole('button', { name: 'Cancel Alpha capacity edit' });
    await expect(save).toHaveClass(/icon-button--md/);
    await expect(cancel).toHaveClass(/icon-button--md/);
    await expect(save).toBeDisabled();
    await input.fill('');
    await expect(save).toBeDisabled();
    await input.fill('-1');
    await expect(save).toBeDisabled();
    await input.fill('6');
    await expect(save).toBeEnabled();

    const controls = await card.locator('.team-capacity-editor-row').evaluate((row) => {
        const nodes = [row.querySelector('input'), ...row.querySelectorAll('button')];
        const rects = nodes.map(node => node.getBoundingClientRect());
        return {
            heights: rects.map(rect => rect.height),
            tops: rects.map(rect => rect.top),
            inputWidth: rects[0].width,
            cardRight: row.closest('.team-stat-card').getBoundingClientRect().right,
            lastRight: rects[rects.length - 1].right,
        };
    });
    expect(controls.heights).toEqual([28, 28, 28]);
    expect(new Set(controls.tops.map(value => Math.round(value))).size).toBe(1);
    expect(controls.inputWidth).toBeLessThanOrEqual(84);
    expect(controls.lastRight).toBeLessThanOrEqual(controls.cardRight);

    await cancel.click();
    await expect(page.locator('form.team-capacity-editor')).toHaveCount(0);
    await expect(card.getByRole('button', { name: 'Edit Alpha capacity' })).toBeFocused();
    expect(capacityCalls(calls, 'PATCH')).toHaveLength(0);
    expect((await card.boundingBox()).width).toBe(originalBox.width);

    const gammaCard = page.locator('.team-stat-card', { hasText: 'Gamma' });
    await gammaCard.hover();
    await gammaCard.getByRole('button', { name: 'Edit Gamma capacity' }).click();
    const blankInput = gammaCard.getByRole('spinbutton', { name: 'Gamma Jira total planned capacity' });
    await expect(blankInput).toHaveValue('');
    await blankInput.press('Escape');
    await expect(gammaCard.getByRole('button', { name: 'Edit Gamma capacity' })).toBeFocused();
    expect(capacityCalls(calls, 'PATCH')).toHaveLength(0);

    await card.hover();
    await card.getByRole('button', { name: 'Edit Alpha capacity' }).click();
    await page.locator('.planning-team-capacity-heading').click();
    await expect(page.locator('form.team-capacity-editor')).toHaveCount(0);
    expect(capacityCalls(calls, 'PATCH')).toHaveLength(0);
});

test('capacity save and conflict use the canonical four-field request and retain the draft', async ({ page }) => {
    await page.setViewportSize({ width: 1028, height: 720 });
    const fixture = await openPlanning(page);
    const card = page.locator('.team-stat-card', { hasText: 'Alpha' });
    await card.hover();
    await card.getByRole('button', { name: 'Edit Alpha capacity' }).click();
    const input = card.getByRole('spinbutton', { name: 'Alpha Jira total planned capacity' });
    await input.fill('6.5');

    fixture.state.patchStatus = 409;
    fixture.state.patchResponse = { error: 'capacity_conflict', currentCapacity: 7 };
    await input.press('Enter');
    await expect(card.getByRole('status')).toContainText('Capacity changed in Jira to 7');
    await expect(input).toHaveValue('6.5');

    fixture.state.patchStatus = 200;
    fixture.state.patchResponse = (body, issueKey) => ({
        issueKey, teamName: body.teamName, previousCapacity: body.expectedCapacity,
        capacity: body.capacity, result: 'success',
    });
    await card.getByRole('button', { name: 'Save Alpha capacity' }).click();
    await expect(page.locator('form.team-capacity-editor')).toHaveCount(0);

    const patchCalls = capacityCalls(fixture.calls, 'PATCH');
    expect(patchCalls).toHaveLength(2);
    expect(patchCalls[0].body).toEqual({
        sprintName, teamName: 'Alpha', expectedCapacity: 5.5, capacity: 6.5,
    });
    expect(patchCalls[1].body).toEqual({
        sprintName, teamName: 'Alpha', expectedCapacity: 7, capacity: 6.5,
    });
    expect(capacityCalls(fixture.calls, 'GET')).toHaveLength(1);
    const savedCard = page.locator('.team-stat-card', { hasText: 'Alpha' });
    await expect(savedCard.locator('.microbar-meta')).toContainText('Cap 6.5');
    await expect(savedCard.getByRole('button', { name: 'Edit Alpha capacity' })).toBeFocused();
});

test('capacity save uses the canonical alias target and ambiguous aliases expose no actions', async ({ page }) => {
    await page.setViewportSize({ width: 1028, height: 720 });
    const aliasPayload = {
        enabled: true,
        mutationEnabled: true,
        sprint: sprintName,
        capacities: { 'Alpha Core': 5.5, Beta: 0 },
        entries: [
            { teamName: 'Alpha Core', issueKey: 'CAP-201', capacity: 5.5 },
            { teamName: 'Beta', issueKey: 'CAP-102', capacity: 0 },
            { teamName: 'Gamma', issueKey: 'CAP-103', capacity: null },
        ],
    };
    const fixture = await openPlanning(page, { capacityPayload: aliasPayload });
    const alphaCard = page.locator('.team-stat-card', { hasText: 'Alpha' });
    await alphaCard.hover();
    await alphaCard.getByRole('button', { name: 'Edit Alpha capacity' }).click();
    const input = alphaCard.getByRole('spinbutton', { name: 'Alpha Jira total planned capacity' });
    await expect(input).toHaveValue('5.5');
    await input.fill('6');
    await input.press('Enter');
    await expect(page.locator('form.team-capacity-editor')).toHaveCount(0);
    expect(capacityCalls(fixture.calls, 'PATCH').at(-1).body).toEqual({
        sprintName,
        teamName: 'Alpha Core',
        expectedCapacity: 5.5,
        capacity: 6,
    });

    fixture.state.capacityPayload = {
        ...aliasPayload,
        capacities: { 'Alpha Core': 5.5, 'Alpha Platform': 7, Beta: 0 },
        entries: [
            { teamName: 'Alpha Core', issueKey: 'CAP-201', capacity: 5.5 },
            { teamName: 'Alpha Platform', issueKey: 'CAP-202', capacity: 7 },
            { teamName: 'Beta', issueKey: 'CAP-102', capacity: 0 },
            { teamName: 'Gamma', issueKey: 'CAP-103', capacity: null },
        ],
    };
    await page.getByRole('button', { name: 'Refresh tasks and sprints from Jira' }).evaluate(button => button.click());
    await expect.poll(() => capacityCalls(fixture.calls, 'GET').length).toBeGreaterThan(1);
    const refreshedAlpha = page.locator('.team-stat-card', { hasText: 'Alpha' });
    await expect(refreshedAlpha.getByRole('link', { name: 'Open Alpha capacity ticket in Jira' })).toHaveCount(0);
    await expect(refreshedAlpha.getByRole('button', { name: 'Edit Alpha capacity' })).toHaveCount(0);
});

test('capacity save pending state prevents duplicate submit and cancellation', async ({ page }) => {
    await page.setViewportSize({ width: 1028, height: 720 });
    let resolvePatch;
    const patchGate = new Promise(resolve => { resolvePatch = resolve; });
    const fixture = await openPlanning(page, { patchResponse: () => patchGate });
    const card = page.locator('.team-stat-card', { hasText: 'Alpha' });
    await card.hover();
    await card.getByRole('button', { name: 'Edit Alpha capacity' }).click();
    const input = card.getByRole('spinbutton', { name: 'Alpha Jira total planned capacity' });
    await input.fill('9');
    await input.press('Enter');
    await expect(card.locator('form.team-capacity-editor')).toHaveAttribute('aria-busy', 'true');
    await expect(input).toBeDisabled();
    await expect(card.getByRole('button', { name: 'Saving Alpha capacity' })).toBeDisabled();
    await expect(card.getByRole('button', { name: 'Cancel Alpha capacity edit' })).toBeDisabled();
    await page.keyboard.press('Escape');
    await page.locator('.planning-team-capacity-heading').click();
    await expect(card.locator('form.team-capacity-editor')).toHaveCount(1);
    expect(capacityCalls(fixture.calls, 'PATCH')).toHaveLength(1);

    resolvePatch({
        issueKey: 'CAP-101', teamName: 'Alpha', previousCapacity: 5.5,
        capacity: 9, result: 'success',
    });
    await expect(page.locator('form.team-capacity-editor')).toHaveCount(0);
    expect(capacityCalls(fixture.calls, 'PATCH')).toHaveLength(1);
});

test('an aborted old PATCH cannot release the next scope editor pending lock', async ({ page }) => {
    await page.setViewportSize({ width: 1028, height: 720 });
    await openPlanning(page, {
        controlCapacityPatches: true,
        nextCapacityPayload,
    });

    const firstCard = page.locator('.team-stat-card', { hasText: 'Alpha' });
    await firstCard.hover();
    await firstCard.getByRole('button', { name: 'Edit Alpha capacity' }).click();
    const firstInput = firstCard.getByRole('spinbutton', { name: 'Alpha Jira total planned capacity' });
    await firstInput.fill('6');
    await firstInput.press('Enter');
    await expect.poll(() => page.evaluate(() => window.__capacityPatchTest.requests.length)).toBe(1);

    await selectSprint(page, nextSprintName);
    await expect(page.locator('.planning-team-capacity-cards .team-stat-card')).toHaveCount(3);
    const nextCard = page.locator('.team-stat-card', { hasText: 'Alpha' });
    await nextCard.hover();
    await nextCard.getByRole('button', { name: 'Edit Alpha capacity' }).click();
    const nextInput = nextCard.getByRole('spinbutton', { name: 'Alpha Jira total planned capacity' });
    await nextInput.fill('7');
    await nextInput.press('Enter');
    await expect.poll(() => page.evaluate(() => window.__capacityPatchTest.requests.length)).toBe(2);
    await expect(nextCard.locator('form.team-capacity-editor')).toHaveAttribute('aria-busy', 'true');

    await page.evaluate(() => window.__capacityPatchTest.settle(0, {
        issueKey: 'CAP-101', teamName: 'Alpha', previousCapacity: 5.5,
        capacity: 6, result: 'success',
    }));
    await expect(nextCard.locator('form.team-capacity-editor')).toHaveAttribute('aria-busy', 'true');
    await page.locator('.planning-team-capacity-heading').click();
    await page.keyboard.press('Escape');
    await expect(nextCard.locator('form.team-capacity-editor')).toHaveCount(1);
    await expect(nextInput).toBeDisabled();

    await page.evaluate(() => window.__capacityPatchTest.settle(1, {
        issueKey: 'CAP-201', teamName: 'Alpha', previousCapacity: 6,
        capacity: 7, result: 'success',
    }));
    await expect(page.locator('form.team-capacity-editor')).toHaveCount(0);
    await expect(page.locator('.team-stat-card', { hasText: 'Alpha' }).locator('.microbar-meta'))
        .toContainText('Cap 7.0');
});

test('old GET and PATCH settlements in the scope-switch turn cannot replace the new scope', async ({ page }) => {
    await page.setViewportSize({ width: 1028, height: 720 });
    await openPlanning(page, {
        controlCapacityPatches: true,
        controlCapacityReads: true,
        nextCapacityPayload,
    });
    const alphaCard = page.locator('.team-stat-card', { hasText: 'Alpha' });
    await alphaCard.hover();
    await alphaCard.getByRole('button', { name: 'Edit Alpha capacity' }).click();

    await page.evaluate(() => { window.__capacityReadTest.enabled = true; });
    await page.getByRole('button', { name: 'Refresh tasks and sprints from Jira' }).evaluate(button => button.click());
    await expect.poll(() => page.evaluate(() => window.__capacityReadTest.requests.length)).toBe(1);

    const input = alphaCard.getByRole('spinbutton', { name: 'Alpha Jira total planned capacity' });
    await input.fill('9');
    await input.press('Enter');
    await expect.poll(() => page.evaluate(() => window.__capacityPatchTest.requests.length)).toBe(1);

    const sprintToggle = page.locator('.sprint-dropdown-toggle').first();
    await sprintToggle.click();
    await page.evaluate(({ name, lateRead }) => {
        const option = [...document.querySelectorAll('.sprint-dropdown-option')]
            .find(node => node.textContent.includes(name));
        if (!option) throw new Error(`Missing sprint option ${name}`);
        option.click();
        window.__capacityReadTest.settle(0, lateRead);
        window.__capacityPatchTest.settle(0, {
            issueKey: 'CAP-101', teamName: 'Alpha', previousCapacity: 5.5,
            capacity: 9, result: 'success',
        });
    }, {
        name: nextSprintName,
        lateRead: {
            enabled: true,
            mutationEnabled: true,
            sprint: sprintName,
            capacities: { Alpha: 50 },
            entries: [{ teamName: 'Alpha', issueKey: 'CAP-999', capacity: 50 }],
        },
    });

    await expect.poll(() => page.evaluate(name => (
        window.__capacityReadTest.requests.some(request => request.sprintName === name)
    ), nextSprintName)).toBe(true);
    await page.evaluate(({ name, payload }) => {
        window.__capacityReadTest.enabled = false;
        window.__capacityReadTest.requests.forEach((request, index) => {
            if (request.sprintName === name && !request.settled) {
                window.__capacityReadTest.settle(index, payload);
            }
        });
    }, { name: nextSprintName, payload: nextCapacityPayload });
    await expect(sprintToggle).toContainText(nextSprintName);
    await expect(page.locator('form.team-capacity-editor')).toHaveCount(0);
    const nextAlpha = page.locator('.team-stat-card', { hasText: 'Alpha' });
    await expect(nextAlpha.locator('.microbar-meta')).toContainText('Cap 6.0');
    await nextAlpha.hover();
    await expect(nextAlpha.getByRole('link', { name: 'Open Alpha capacity ticket in Jira' }))
        .toHaveAttribute('href', 'https://jira.example/browse/CAP-201');
    await expect(page.getByText('Cap 50.0', { exact: false })).toHaveCount(0);
});

test('capacity auth expiry preserves the draft behind the global safe recovery gate', async ({ page }) => {
    await page.setViewportSize({ width: 1028, height: 720 });
    const fixture = await openPlanning(page);
    const card = page.locator('.team-stat-card', { hasText: 'Alpha' });
    await card.hover();
    await card.getByRole('button', { name: 'Edit Alpha capacity' }).click();
    const input = card.getByRole('spinbutton', { name: 'Alpha Jira total planned capacity' });
    await input.fill('8');

    fixture.state.patchStatus = 401;
    fixture.state.patchResponse = { error: 'auth_required', loginUrl: '/login?reason=session_expired' };
    await input.press('Enter');
    const gate = page.getByRole('alertdialog');
    await expect(gate).toBeVisible();
    await expect(gate.getByRole('link', { name: 'Sign in again' })).toHaveAttribute('href', '/login?reason=session_expired');
    await expect(card.locator('input.team-capacity-input')).toHaveValue('8');
    expect(new URL(page.url()).pathname).toBe('/');
});

test('capacity config errors preserve drafts without retry', async ({ page }) => {
    await page.setViewportSize({ width: 1028, height: 720 });
    const fixture = await openPlanning(page);
    const card = page.locator('.team-stat-card', { hasText: 'Alpha' });
    await card.hover();
    await card.getByRole('button', { name: 'Edit Alpha capacity' }).click();
    const input = card.getByRole('spinbutton', { name: 'Alpha Jira total planned capacity' });
    fixture.state.patchStatus = 409;
    fixture.state.patchResponse = { error: 'capacity_config_missing' };
    await input.fill('8.5');
    const save = card.getByRole('button', { name: 'Save Alpha capacity' });
    await expect(save).toBeEnabled();
    await save.click();
    await expect(card.getByRole('status')).toContainText('Capacity editing is no longer configured');
    const requestCount = capacityCalls(fixture.calls, 'PATCH').length;
    await input.press('Enter');
    await expect.poll(() => capacityCalls(fixture.calls, 'PATCH').length).toBe(requestCount);
    await expect(input).toHaveValue('8.5');
});

test('unresolved bootstrap config still loads Capacity and exposes retry recovery', async ({ page }) => {
    await page.setViewportSize({ width: 1028, height: 720 });
    const fixture = await openPlanning(page, {
        capacityProject: '',
        capacityConfigRequiresResolution: true,
        capacityGetStatus: 409,
        capacityPayload: { error: 'capacity_config_conflict' },
    });

    await expect(page.getByRole('button', { name: 'Refresh capacity' })).toBeVisible();
    expect(capacityCalls(fixture.calls, 'GET')).toHaveLength(1);
});

test('capacity scope reread blocks a remapped open editor and shows stale retry state', async ({ page }) => {
    await page.setViewportSize({ width: 1028, height: 720 });
    const fixture = await openPlanning(page);
    const card = page.locator('.team-stat-card', { hasText: 'Alpha' });
    await card.hover();
    await card.getByRole('button', { name: 'Edit Alpha capacity' }).click();
    const input = card.getByRole('spinbutton', { name: 'Alpha Jira total planned capacity' });
    await input.fill('8');

    fixture.state.capacityPayload.entries[0] = { teamName: 'Alpha', issueKey: 'CAP-999', capacity: 5.5 };
    await page.getByRole('button', { name: 'Refresh tasks and sprints from Jira' }).evaluate(button => button.click());
    await expect(card.getByRole('status')).toContainText('different Jira capacity ticket');
    await expect(card.getByRole('button', { name: 'Save Alpha capacity' })).toBeDisabled();
    await input.press('Enter');
    expect(capacityCalls(fixture.calls, 'PATCH')).toHaveLength(0);

    await card.getByRole('button', { name: 'Cancel Alpha capacity edit' }).click();
    fixture.state.capacityGetStatus = 500;
    await page.getByRole('button', { name: 'Refresh tasks and sprints from Jira' }).evaluate(button => button.click());
    await expect(page.locator('.planning-panel-capacity-status')).toContainText('Capacity stale');
    await expect(page.getByRole('button', { name: 'Refresh capacity' })).toBeEnabled();
    await expect(page.locator('.team-capacity-action-rail')).toHaveCount(0);
    await expect(page.locator('.team-stat-card', { hasText: 'Alpha' }).locator('.microbar-meta')).toContainText('Cap 5.5');
});

test('capacity edit explains adjusted Product-only capacity as Jira total capacity', async ({ page }) => {
    await page.setViewportSize({ width: 1028, height: 720 });
    await openPlanning(page, { prefs: { showProduct: true, showTech: false } });
    const card = page.locator('.team-stat-card', { hasText: 'Alpha' });
    await card.hover();
    await card.getByRole('button', { name: 'Edit Alpha capacity' }).click();
    const capacityInput = card.getByRole('spinbutton', { name: 'Alpha Jira total planned capacity' });
    await expect(capacityInput).toHaveValue('5.5');
    await expect(capacityInput).toHaveAttribute('aria-label', 'Alpha Jira total planned capacity');
    await expect(card.locator('.team-capacity-editor-context')).toContainText('Product 70%');
    await expect(capacityInput).toHaveAccessibleDescription('Planning Product share 70%');
});

for (const { name, prefs, shareLabel } of [
    { name: 'Product-only', prefs: { showProduct: true, showTech: false }, shareLabel: 'Planning Product share 70%' },
    { name: 'Tech-only', prefs: { showProduct: false, showTech: true }, shareLabel: 'Planning Tech share 30%' },
]) {
    test(`adjusted ${name} editor context stays inside the Task 0 card baseline while submitting`, async ({ page }, testInfo) => {
        await page.setViewportSize({ width: 1028, height: 720 });
        const fixture = await openPlanning(page, {
            prefs,
            patchResponse: () => new Promise(() => {}),
        });
        const card = page.locator('.team-stat-card', { hasText: 'Alpha' });
        const baseline = await card.evaluate(node => node.getBoundingClientRect().height);
        await card.hover();
        await card.getByRole('button', { name: 'Edit Alpha capacity' }).click();
        const input = card.getByRole('spinbutton', { name: 'Alpha Jira total planned capacity' });
        const context = card.locator('.team-capacity-editor-context');
        await expect(context).toHaveAttribute('role', 'note');
        await expect(input).toHaveAttribute('aria-describedby', await context.getAttribute('id'));
        await expect(input).toHaveAccessibleDescription(shareLabel);
        const editorGeometry = await card.evaluate(node => {
            const cardRect = node.getBoundingClientRect();
            const context = node.querySelector('.team-capacity-editor-context');
            const controls = [...node.querySelectorAll('.team-capacity-editor-row input, .team-capacity-editor-row button')]
                .map(control => control.getBoundingClientRect());
            return {
                card: cardRect,
                context: context.getBoundingClientRect(),
                contextScrollWidth: context.scrollWidth,
                contextClientWidth: context.clientWidth,
                contextScrollHeight: context.scrollHeight,
                contextClientHeight: context.clientHeight,
                controls,
            };
        });
        expect(Math.abs(editorGeometry.card.height - baseline), `${name} editor keeps Task 0 baseline`).toBeLessThanOrEqual(1);
        expect(editorGeometry.context.left).toBeGreaterThanOrEqual(editorGeometry.card.left);
        expect(editorGeometry.context.right).toBeLessThanOrEqual(editorGeometry.card.right);
        expect(editorGeometry.context.top).toBeGreaterThanOrEqual(editorGeometry.card.top);
        expect(editorGeometry.context.bottom).toBeLessThanOrEqual(editorGeometry.card.bottom);
        expect(editorGeometry.contextScrollWidth).toBeLessThanOrEqual(editorGeometry.contextClientWidth);
        expect(editorGeometry.contextScrollHeight).toBeLessThanOrEqual(editorGeometry.contextClientHeight);
        expect(editorGeometry.controls.map(rect => rect.height)).toEqual([28, 28, 28]);
        expect(new Set(editorGeometry.controls.map(rect => Math.round(rect.top))).size).toBe(1);
        await captureCapacityScreenshot(page, testInfo, `capacity-${name.toLowerCase()}-share-editor`);

        await input.fill('6');
        await input.press('Enter');
        await expect(card.locator('form.team-capacity-editor')).toHaveAttribute('aria-busy', 'true');
        const submittingHeight = await card.evaluate(node => node.getBoundingClientRect().height);
        expect(Math.abs(submittingHeight - baseline), `${name} submitting keeps Task 0 baseline`).toBeLessThanOrEqual(1);
        await expect.poll(() => capacityCalls(fixture.calls, 'PATCH').length).toBe(1);
    });
}

test('long actionless capacity labels never reserve the action rail footprint on hover', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openPlanning(page, { teamCount: 1, longTeamLabel: true, actionlessLongTeam: true });
    const desktopCard = page.locator('.planning-team-capacity-cards .team-stat-card');
    await expect(desktopCard.locator('.team-capacity-action-rail')).toHaveCount(0);
    const desktopLabelRow = desktopCard.locator('.team-capacity-label-row');
    await desktopCard.hover();
    const desktopGeometry = await desktopLabelRow.evaluate(row => ({
        paddingRight: Number.parseFloat(getComputedStyle(row).paddingRight),
        label: row.querySelector('.team-stat-label').getBoundingClientRect(),
        row: row.getBoundingClientRect(),
        scrollWidth: row.querySelector('.team-stat-label').scrollWidth,
        clientWidth: row.querySelector('.team-stat-label').clientWidth,
    }));
    expect(desktopGeometry.paddingRight, 'actionless desktop label rail padding').toBe(0);
    expect(desktopGeometry.label.right).toBeLessThanOrEqual(desktopGeometry.row.right);
    expect(desktopGeometry.scrollWidth).toBeLessThanOrEqual(desktopGeometry.clientWidth);


});

test('hoverless touch keeps the capacity Jira and pencil controls visible and operable', async ({ browser }, testInfo) => {
    const context = await browser.newContext({ hasTouch: true, viewport: { width: 1280, height: 520 } });
    const touchPage = await context.newPage();
    try {
        await openPlanning(touchPage, { teamCount: 7 });
        expect(await touchPage.evaluate(() => matchMedia('(hover: none)').matches)).toBe(true);
        const card = touchPage.locator('.team-stat-card', { hasText: 'Alpha' });
        const rail = card.locator('.team-capacity-action-rail');
        await expect(rail).toHaveCSS('opacity', '1');
        await expect(rail).toHaveCSS('pointer-events', 'auto');
        await expect(card.getByRole('link', { name: 'Open Alpha capacity ticket in Jira' })).toBeVisible();
        const touchGeometry = await card.evaluate(node => {
            const cardRect = node.getBoundingClientRect();
            const actionRects = [...node.querySelectorAll('.team-capacity-action')]
                .map(action => action.getBoundingClientRect());
            return { cardRect, actionRects };
        });
        touchGeometry.actionRects.forEach(rect => {
            expect(rect.left).toBeGreaterThanOrEqual(touchGeometry.cardRect.left);
            expect(rect.right).toBeLessThanOrEqual(touchGeometry.cardRect.right);
            expect(rect.bottom).toBeLessThanOrEqual(touchGeometry.cardRect.bottom);
        });
        await touchPage.screenshot({ path: path.join(capacityArtifactDir, 'capacity-hoverless-touch.png'), fullPage: true, timeout: 5000 });
        await card.evaluate(node => {
            const headerBottom = document.querySelector('header').getBoundingClientRect().bottom + window.scrollY;
            window.scrollTo(0, Math.max(headerBottom + 1, window.scrollY + node.getBoundingClientRect().top - 160));
        });
        await expect(touchPage.locator('.compact-sticky-header')).toHaveClass(/is-visible/);
        await card.getByRole('button', { name: 'Edit Alpha capacity' }).evaluate(node => new Promise(resolve => {
            let previous = '';
            let stableFrames = 0;
            const sample = () => {
                const rect = node.getBoundingClientRect();
                const current = JSON.stringify([rect.x, rect.y, rect.width, rect.height, window.scrollY]);
                stableFrames = current === previous ? stableFrames + 1 : 0;
                previous = current;
                if (stableFrames >= 3) resolve(); else requestAnimationFrame(sample);
            };
            requestAnimationFrame(sample);
        }));
        await card.getByRole('button', { name: 'Edit Alpha capacity' }).tap({ timeout: 5000 });
        await expect(card.getByRole('spinbutton', { name: 'Alpha Jira total planned capacity' })).toBeFocused();
        await expect(touchPage.locator('.team-capacity-action-rail')).toHaveCount(0);
    } finally {
        await touchPage.close();
    }
});

test('a successful reread that disables mutation locks the open draft but keeps the safe Jira link', async ({ page }) => {
    await page.setViewportSize({ width: 1028, height: 720 });
    const fixture = await openPlanning(page);
    const card = page.locator('.team-stat-card', { hasText: 'Alpha' });
    await card.hover();
    await card.getByRole('button', { name: 'Edit Alpha capacity' }).click();
    const input = card.getByRole('spinbutton', { name: 'Alpha Jira total planned capacity' });
    await input.fill('8');

    fixture.state.capacityPayload.mutationEnabled = false;
    await page.getByRole('button', { name: 'Refresh tasks and sprints from Jira' }).evaluate(button => button.click());
    await expect(card.getByRole('status')).toContainText('Capacity editing is unavailable');
    await expect(input).toHaveValue('8');
    await expect(card.getByRole('button', { name: 'Save Alpha capacity' })).toBeDisabled();
    await input.press('Enter');
    expect(capacityCalls(fixture.calls, 'PATCH')).toHaveLength(0);

    await card.getByRole('button', { name: 'Cancel Alpha capacity edit' }).click();
    await card.hover();
    await expect(card.getByRole('link', { name: 'Open Alpha capacity ticket in Jira' })).toBeVisible();
    await expect(card.getByRole('button', { name: 'Edit Alpha capacity' })).toHaveCount(0);
});

test('capacity Retry is busy and duplicate-safe until its one GET settles', async ({ page }) => {
    await page.setViewportSize({ width: 1028, height: 720 });
    const fixture = await openPlanning(page);
    fixture.state.capacityGetStatus = 500;
    await page.getByRole('button', { name: 'Refresh tasks and sprints from Jira' }).evaluate(button => button.click());
    const retry = page.getByRole('button', { name: 'Refresh capacity' });
    await expect(retry).toBeEnabled();

    let resolveGet;
    fixture.state.capacityGetStatus = 200;
    fixture.state.capacityGetGate = new Promise(resolve => { resolveGet = resolve; });
    const beforeRetry = capacityCalls(fixture.calls, 'GET').length;
    await retry.click();
    const busyRetry = page.getByRole('button', { name: 'Refreshing capacity' });
    await expect(busyRetry).toBeDisabled();
    await expect(busyRetry).toHaveAttribute('aria-busy', 'true');
    await busyRetry.evaluate(button => {
        button.click();
        button.click();
    });
    expect(capacityCalls(fixture.calls, 'GET')).toHaveLength(beforeRetry + 1);

    fixture.state.capacityGetGate = null;
    resolveGet();
    await expect(page.locator('.planning-panel-capacity-status')).toHaveCount(0);
    expect(capacityCalls(fixture.calls, 'GET')).toHaveLength(beforeRetry + 1);
});

// The guard is synchronous: two activations from the idle state, before React re-renders the busy label, send one read.
for (const [name, activate] of [
    ['same turn', button => { button.click(); button.click(); }],
    ['consecutive tasks', button => new Promise(resolve => { button.click(); setTimeout(() => { button.click(); resolve(); }, 0); })],
]) test(`capacity Refresh activated twice in the ${name} from idle sends one GET`, async ({ page }) => {
    await page.setViewportSize({ width: 1028, height: 720 });
    const fixture = await openPlanning(page);
    const refresh = page.locator('.planning-panel').getByRole('button', { name: 'Refresh capacity' });
    await expect(refresh).toBeEnabled();
    let resolveGet;
    fixture.state.capacityGetGate = new Promise(resolve => { resolveGet = resolve; });
    const beforeRefresh = capacityCalls(fixture.calls, 'GET').length;
    await refresh.evaluate(activate);
    await expect(page.locator('.planning-panel').getByRole('button', { name: 'Refreshing capacity' })).toHaveAttribute('aria-busy', 'true');
    await expect.poll(() => capacityCalls(fixture.calls, 'GET').length).toBe(beforeRefresh + 1);
    await page.waitForTimeout(150);
    expect(capacityCalls(fixture.calls, 'GET')).toHaveLength(beforeRefresh + 1);

    fixture.state.capacityGetGate = null;
    resolveGet();
    await expect(page.locator('.planning-panel').getByRole('button', { name: 'Refresh capacity' })).toBeEnabled();
    await refresh.click();
    await expect.poll(() => capacityCalls(fixture.calls, 'GET').length, 'the guard releases once the read settles').toBe(beforeRefresh + 2);
});
// A gated Refresh (no Team names or no Sprint name: the read never starts, so capacityLoading never turns true) must not
// keep the synchronous guard: the next click asks again. Mounted panel; the parent starts its "read" in an effect after the
// request, as useEngCapacity does, unless it is gated.
test('capacity Refresh: a gated click releases the guard, so the recovery click reads; same-turn clicks still ask once', async ({ page }) => {
    const bundle = esbuild.buildSync({
        stdin: { resolveDir: repoRoot, loader: 'jsx', contents: `
            import React from 'react';
            import { createRoot } from 'react-dom/client';
            import PlanningOverviewPanel from './frontend/src/eng/PlanningOverviewPanel.jsx';
            window.__requests = 0; window.__gated = true;
            const Actions = ({ panelControl }) => <div className="planning-actions">{panelControl}</div>;
            function Harness() {
                const [nonce, setNonce] = React.useState(0);
                const [loading, setLoading] = React.useState(false);
                window.__settle = () => setLoading(false);
                React.useEffect(() => { if (nonce && !window.__gated) setLoading(true); }, [nonce]);
                return <PlanningOverviewPanel compact={false} onToggleDetails={() => {}} capacityLoading={loading} actions={<Actions />}
                    onRefreshCapacity={() => { window.__requests += 1; setNonce(value => value + 1); }} />;
            }
            createRoot(document.getElementById('root')).render(<Harness />);
        ` },
        bundle: true, write: false, format: 'iife', loader: { '.css': 'empty' }, define: { 'process.env.NODE_ENV': '"test"' },
    }).outputFiles[0].text;
    await page.setContent('<!doctype html><html><head><meta charset="utf-8"></head><body><div id="root" style="width: 760px; margin: 40px;"></div></body></html>');
    await page.addStyleTag({ content: fs.readFileSync(path.join(repoRoot, 'frontend', 'dist', 'dashboard.css'), 'utf8') });
    await page.addScriptTag({ content: bundle });
    const refresh = page.getByRole('button', { name: 'Refresh capacity' });
    await refresh.click();
    await page.waitForTimeout(150);
    expect(await page.evaluate(() => window.__requests)).toBe(1);
    await expect(refresh).not.toHaveAttribute('aria-busy', 'true');
    await page.evaluate(() => { window.__gated = false; });
    await refresh.click();
    await expect(page.getByRole('button', { name: 'Refreshing capacity' })).toHaveAttribute('aria-busy', 'true');
    expect(await page.evaluate(() => window.__requests), 'the recovery click after a gated one asks again').toBe(2);
    await page.evaluate(() => window.__settle());
    await expect(refresh).not.toHaveAttribute('aria-busy', 'true');
    await refresh.evaluate(button => { button.click(); button.click(); });
    await expect(page.getByRole('button', { name: 'Refreshing capacity' })).toHaveAttribute('aria-busy', 'true');
    expect(await page.evaluate(() => window.__requests), 'same-turn clicks ask once').toBe(3);
    await page.evaluate(() => window.__settle());
    await page.evaluate(() => { window.__gated = true; });
    await refresh.evaluate(button => { button.click(); button.click(); });
    await page.waitForTimeout(150);
    expect(await page.evaluate(() => window.__requests), 'same-turn gated clicks ask once too').toBe(4);
});


// The panel refresh icon and its recovery line, at the supported desktop sizes, expanded and compact: the line shows the
// icon's own glyph, and the icon stays unclipped inside the panel and viewport, just before the details button.
const settleAnimations = page => page.evaluate(async () => {
    await new Promise(requestAnimationFrame);
    await Promise.all(document.getAnimations({ subtree: true }).map(animation => animation.finished.catch(() => undefined)));
    await new Promise(requestAnimationFrame);
});
for (const viewport of [{ width: 1280, height: 800 }, { width: 1920, height: 1080 }]) for (const compact of [false, true]) {
    const mode = compact ? 'compact' : 'expanded';
    test(`capacity refresh icon and recovery glyph stay settled and bounded at ${viewport.width}px ${mode}`, async ({ page }, testInfo) => {
        await page.setViewportSize(viewport);
        const fixture = await openPlanning(page);
        if (compact) await page.getByRole('button', { name: 'Hide capacity details', exact: true }).click();
        const panel = page.locator('.planning-panel');
        await expect(panel).toHaveClass(compact ? /planning-panel-compact/ : /^(?!.*planning-panel-compact)/);
        const refresh = panel.locator('.planning-panel-refresh');
        await expect(refresh).toHaveAccessibleName('Refresh capacity');
        await expect(refresh).toHaveClass(/planning-action-button planning-icon-button planning-panel-refresh/);

        for (const [state, getStatus, copy] of [['stale', 500, 'Capacity stale — retry with'], ['unavailable', 500, 'Capacity unavailable — retry with']]) {
            if (state === 'unavailable') await selectSprint(page, nextSprintName);
            fixture.state.capacityGetStatus = getStatus;
            if (state === 'stale') await page.getByRole('button', { name: 'Refresh tasks and sprints from Jira' }).evaluate(button => button.click());
            const status = panel.locator('.planning-panel-capacity-status');
            await expect(status).toContainText(copy);
            await expect(status.getByRole('img', { name: 'Refresh capacity' })).toBeVisible();
            await expect(refresh).toBeEnabled();
            await page.mouse.move(0, 0);
            await settleAnimations(page);
            if (viewport.width === 1280) await captureCapacityScreenshot(page, testInfo, `refresh-${mode}-${state}`);
            const geometry = await refresh.evaluate(button => {
                const rect = node => node.getBoundingClientRect();
                const panelNode = button.closest('.planning-panel'), statusNode = panelNode.querySelector('.planning-panel-capacity-status');
                const collapse = button.parentElement.querySelector('.planning-panel-collapse');
                const glyph = statusNode.querySelector('svg');
                const range = document.createRange(); range.selectNodeContents(statusNode.firstChild);
                const textLine = [...range.getClientRects()].filter(line => line.width > 0);
                return {
                    button: rect(button), panel: rect(panelNode), collapse: rect(collapse), status: rect(statusNode), glyph: rect(glyph),
                    textTops: [...new Set(textLine.map(line => Math.round(line.top)))], textLine: textLine[0],
                    nextIsCollapse: button.nextElementSibling === collapse,
                    clip: { sw: button.scrollWidth, cw: button.clientWidth, sh: button.scrollHeight, ch: button.clientHeight,
                        ssw: statusNode.scrollWidth, scw: statusNode.clientWidth, ssh: statusNode.scrollHeight, sch: statusNode.clientHeight },
                    viewport: { width: window.innerWidth, height: window.innerHeight },
                };
            });
            const label = `${viewport.width}px ${mode} ${state}`;
            expect(geometry.clip.sw, `${label} icon horizontal clip`).toBeLessThanOrEqual(geometry.clip.cw);
            expect(geometry.clip.sh, `${label} icon vertical clip`).toBeLessThanOrEqual(geometry.clip.ch);
            expect(geometry.clip.ssw, `${label} status horizontal clip`).toBeLessThanOrEqual(geometry.clip.scw);
            expect(geometry.clip.ssh, `${label} status vertical clip`).toBeLessThanOrEqual(geometry.clip.sch);
            expect(geometry.nextIsCollapse, `${label} icon directly before details`).toBe(true);
            expect(geometry.button.right, `${label} icon left of details`).toBeLessThanOrEqual(geometry.collapse.left);
            for (const box of ['button', 'status']) {
                expect(geometry[box].left, `${label} ${box} inside panel left`).toBeGreaterThanOrEqual(geometry.panel.left);
                expect(geometry[box].right, `${label} ${box} inside panel right`).toBeLessThanOrEqual(geometry.panel.right);
                expect(geometry[box].top, `${label} ${box} inside panel top`).toBeGreaterThanOrEqual(geometry.panel.top);
                expect(geometry[box].bottom, `${label} ${box} inside panel bottom`).toBeLessThanOrEqual(geometry.panel.bottom);
                expect(geometry[box].left, `${label} ${box} inside viewport left`).toBeGreaterThanOrEqual(0);
                expect(geometry[box].right, `${label} ${box} inside viewport right`).toBeLessThanOrEqual(geometry.viewport.width);
                expect(geometry[box].top, `${label} ${box} inside viewport top`).toBeGreaterThanOrEqual(0);
                expect(geometry[box].bottom, `${label} ${box} inside viewport bottom`).toBeLessThanOrEqual(geometry.viewport.height);
            }
            // The copy and its glyph are one line: the glyph follows the text and sits within the text line's box.
            expect(geometry.textTops, `${label} status text one line`).toHaveLength(1);
            expect(geometry.glyph.left, `${label} glyph after text`).toBeGreaterThanOrEqual(geometry.textLine.right);
            expect(geometry.glyph.right, `${label} glyph inside status`).toBeLessThanOrEqual(geometry.status.right);
            expect(geometry.glyph.top, `${label} glyph within text line top`).toBeGreaterThanOrEqual(geometry.textLine.top - 1);
            expect(geometry.glyph.bottom, `${label} glyph within text line bottom`).toBeLessThanOrEqual(geometry.textLine.bottom + 1);
        }

        // Hover and keyboard focus paint the icon in place (shared foundation ring; no geometry change).
        const paint = () => refresh.evaluate(button => {
            const style = getComputedStyle(button), rect = button.getBoundingClientRect();
            return { boxShadow: style.boxShadow, outlineStyle: style.outlineStyle, rect: { x: rect.x, y: rect.y, w: rect.width, h: rect.height } };
        });
        const idle = await paint();
        await refresh.hover();
        await settleAnimations(page);
        const hovered = await paint();
        expect(hovered.boxShadow, `${viewport.width}px ${mode} hover paint`).not.toBe(idle.boxShadow);
        expect(hovered.rect, `${viewport.width}px ${mode} hover keeps geometry`).toEqual(idle.rect);
        await page.mouse.move(0, 0);
        await panel.locator('.planning-panel-collapse').focus();
        await page.keyboard.press('Shift+Tab');
        await expect(refresh).toBeFocused();
        await settleAnimations(page);
        const focused = await paint();
        expect(focused.outlineStyle, `${viewport.width}px ${mode} focus paint`).not.toBe('none');
        expect(focused.rect, `${viewport.width}px ${mode} focus keeps geometry`).toEqual(idle.rect);
    });
}

test('without capacity the panel shows no refresh icon and keeps the details button right-aligned, expanded and compact', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await installCapacityFixture(page, { capacityProject: '' });
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });
    const panel = page.locator('.planning-panel.open');
    await expect(panel).toBeVisible();
    for (const mode of ['compact', 'expanded']) {
        if (mode === 'expanded') await showCapacityDetails(page);
        await settleAnimations(page);
        await expect(panel.locator('.planning-panel-refresh')).toHaveCount(0);
        await expect(panel.locator('.planning-panel-capacity-status')).toHaveCount(0);
        const geometry = await panel.locator('.planning-actions').first().evaluate(row => {
            const collapse = row.querySelector(':scope > .planning-panel-collapse').getBoundingClientRect();
            const style = getComputedStyle(row);
            return { collapseRight: collapse.right, rowContentRight: row.getBoundingClientRect().right - Number.parseFloat(style.paddingRight), panelRight: row.closest('.planning-panel').getBoundingClientRect().right };
        });
        expect(Math.abs(geometry.collapseRight - geometry.rowContentRight), `${mode} details right-aligned`).toBeLessThanOrEqual(1);
        expect(geometry.collapseRight, `${mode} details inside panel`).toBeLessThanOrEqual(geometry.panelRight);
    }
});

test('already-current saves reconcile numeric values and null conflicts keep the explicit baseline', async ({ page }) => {
    await page.setViewportSize({ width: 1028, height: 720 });
    const fixture = await openPlanning(page);
    const alphaCard = page.locator('.team-stat-card', { hasText: 'Alpha' });
    await alphaCard.hover();
    await alphaCard.getByRole('button', { name: 'Edit Alpha capacity' }).click();
    const alphaInput = alphaCard.getByRole('spinbutton', { name: 'Alpha Jira total planned capacity' });
    await alphaInput.fill('6');
    fixture.state.patchResponse = {
        issueKey: 'CAP-101', teamName: 'Alpha', previousCapacity: 6,
        capacity: 6, result: 'already_current',
    };
    await alphaInput.press('Enter');
    await expect(page.locator('form.team-capacity-editor')).toHaveCount(0);
    await expect(page.locator('.team-stat-card', { hasText: 'Alpha' }).locator('.microbar-meta'))
        .toContainText('Cap 6.0');

    const gammaCard = page.locator('.team-stat-card', { hasText: 'Gamma' });
    await gammaCard.hover();
    await gammaCard.getByRole('button', { name: 'Edit Gamma capacity' }).click();
    const gammaInput = gammaCard.getByRole('spinbutton', { name: 'Gamma Jira total planned capacity' });
    await expect(gammaInput).toHaveValue('');
    await gammaInput.fill('3');
    fixture.state.patchResponse = {
        issueKey: 'CAP-103', teamName: 'Gamma', previousCapacity: 3,
        capacity: 3, result: 'already_current',
    };
    await gammaInput.press('Enter');
    await expect(page.locator('form.team-capacity-editor')).toHaveCount(0);
    await expect(page.locator('.team-stat-card', { hasText: 'Gamma' }).locator('.microbar-meta'))
        .toContainText('Cap 3.0');

    await gammaCard.hover();
    await gammaCard.getByRole('button', { name: 'Edit Gamma capacity' }).click();
    const changedInput = gammaCard.getByRole('spinbutton', { name: 'Gamma Jira total planned capacity' });
    await changedInput.fill('4');
    fixture.state.patchStatus = 409;
    fixture.state.patchResponse = { error: 'capacity_conflict', currentCapacity: null };
    await changedInput.press('Enter');
    await expect(gammaCard.getByRole('status')).toContainText('Capacity is now blank in Jira');
    await expect(changedInput).toHaveValue('4');

    fixture.state.patchStatus = 200;
    fixture.state.patchResponse = {
        issueKey: 'CAP-103', teamName: 'Gamma', previousCapacity: 4,
        capacity: 4, result: 'already_current',
    };
    await gammaCard.getByRole('button', { name: 'Save Gamma capacity' }).click();
    await expect.poll(() => capacityCalls(fixture.calls, 'PATCH').length).toBe(4);
    const patchCalls = capacityCalls(fixture.calls, 'PATCH');
    expect(patchCalls.at(-1).body).toEqual({
        sprintName, teamName: 'Gamma', expectedCapacity: null, capacity: 4,
    });
    await expect(page.locator('form.team-capacity-editor')).toHaveCount(0);
    await expect(page.locator('.team-stat-card', { hasText: 'Gamma' }).locator('.microbar-meta'))
        .toContainText('Cap 4.0');
});

test('capacity scope and read-only gates detach editors and keep unsafe actions unavailable', async ({ page }) => {
    await page.setViewportSize({ width: 1028, height: 720 });
    const fixture = await openPlanning(page);
    const card = page.locator('.team-stat-card', { hasText: 'Beta' });
    await card.hover();
    await card.getByRole('button', { name: 'Edit Beta capacity' }).click();
    const input = card.getByRole('spinbutton', { name: 'Beta Jira total planned capacity' });
    await expect(input).toHaveValue('0');
    const responsive = await card.locator('.team-capacity-editor-row').evaluate((row) => {
        const inputRect = row.querySelector('input').getBoundingClientRect();
        const buttonRects = [...row.querySelectorAll('button')].map(node => node.getBoundingClientRect());
        return {
            inputWidth: inputRect.width,
            heights: [inputRect.height, ...buttonRects.map(rect => rect.height)],
            lastRight: buttonRects.at(-1).right,
            cardRight: row.closest('.team-stat-card').getBoundingClientRect().right,
        };
    });

    expect(responsive.heights).toEqual([28, 28, 28]);
    expect(responsive.lastRight).toBeLessThanOrEqual(responsive.cardRight);

    const sprintToggle = page.locator('.sprint-dropdown-toggle').first();
    await sprintToggle.click();
    await expect(page.locator('form.team-capacity-editor')).toHaveCount(0);
    if (await page.locator('.sprint-dropdown-option').count() === 0) {
        await sprintToggle.click();
    }
    await page.locator('.sprint-dropdown-option', { hasText: nextSprintName }).click();
    await expect(page.locator('form.team-capacity-editor')).toHaveCount(0);
    expect(capacityCalls(fixture.calls, 'PATCH')).toHaveLength(0);

    fixture.state.capacityPayload.mutationEnabled = false;
    await page.evaluate(({ id, name }) => {
        const prefs = JSON.parse(window.localStorage.getItem('jira_dashboard_ui_prefs_v1') || '{}');
        window.localStorage.setItem('jira_dashboard_ui_prefs_v1', JSON.stringify({
            ...prefs,
            selectedSprint: id,
            sprintName: name,
        }));
    }, { id: sprintId, name: sprintName });
    await page.reload({ waitUntil: 'networkidle' }); await showCapacityDetails(page);
    await expect(page.locator('.planning-team-capacity-cards .team-stat-card')).toHaveCount(3);
    await expect(page.locator('form.team-capacity-editor')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Edit .+ capacity$/ })).toHaveCount(0);
    await page.locator('.team-stat-card', { hasText: 'Alpha' }).hover();
    await expect(page.getByRole('link', { name: 'Open Alpha capacity ticket in Jira' })).toBeVisible();
    expect(capacityCalls(fixture.calls, 'PATCH')).toHaveLength(0);
});

test('an empty future sprint explains missing issues and refreshes only Capacity', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1028, height: 720 });
    const fixture = await openPlanning(page, {
        nextCapacityPayload: {
            enabled: true,
            mutationEnabled: true,
            sprint: nextSprintName,
            capacities: {},
            entries: [],
        },
    });

    await selectSprint(page, nextSprintName);
    await expect(page.locator('.team-capacity-read-status')).toHaveCount(0);
    const refreshButton = page.locator('.planning-panel').getByRole('button', { name: 'Refresh capacity' });
    await expect(refreshButton).toBeEnabled();
    await expect(refreshButton).toHaveAttribute('title', /Jira capacity tickets/);
    await captureCapacityScreenshot(page, testInfo, 'capacity-future-sprint-no-issues');


    const capacityGetsBefore = capacityCalls(fixture.calls, 'GET').length;
    const taskGetsBefore = fixture.calls.filter(call => call.method === 'GET'
        && call.pathname === '/api/tasks-with-team-name').length;
    const sprintGetsBefore = fixture.calls.filter(call => call.method === 'GET'
        && call.pathname === '/api/sprints').length;
    let finishRefresh;
    fixture.state.capacityGetGate = new Promise(resolve => { finishRefresh = resolve; });
    fixture.state.nextCapacityPayload = structuredClone(nextCapacityPayload);

    await refreshButton.click();
    const refreshingButton = page.locator('.planning-panel').getByRole('button', { name: 'Refreshing capacity' });
    await expect(refreshingButton).toBeDisabled();
    await expect.poll(() => capacityCalls(fixture.calls, 'GET').length).toBe(capacityGetsBefore + 1);
    expect(fixture.calls.filter(call => call.method === 'GET'
        && call.pathname === '/api/tasks-with-team-name')).toHaveLength(taskGetsBefore);
    expect(fixture.calls.filter(call => call.method === 'GET'
        && call.pathname === '/api/sprints')).toHaveLength(sprintGetsBefore);

    finishRefresh();
    fixture.state.capacityGetGate = null;
    await expect(page.locator('.planning-panel').getByRole('button', { name: 'Refresh capacity' })).toBeEnabled();
    const alpha = page.locator('.team-stat-card', { hasText: 'Alpha' });
    await alpha.hover();
    await expect(alpha.getByRole('button', { name: 'Edit Alpha capacity' })).toBeVisible();
});

test('capacity reference states remain settled, bounded, and visible in Planning', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const fixture = await openPlanning(page);
    const alpha = page.locator('.team-stat-card', { hasText: 'Alpha' });
    const beta = page.locator('.team-stat-card', { hasText: 'Beta' });
    // The panel's refresh icon sits before the details button, unclipped, inside the panel and the viewport.
    const expectReadStatusBounds = async (stateName) => {
        const geometry = await page.locator('.planning-panel-refresh').evaluate(button => {
            const collapse = button.parentElement.querySelector('.planning-panel-collapse').getBoundingClientRect();
            return {
                rect: button.getBoundingClientRect(),
                collapse,
                scrollWidth: button.scrollWidth,
                clientWidth: button.clientWidth,
                planning: button.closest('.planning-panel').getBoundingClientRect(),
                viewport: { width: window.innerWidth, height: window.innerHeight },
            };
        });
        expect(geometry.scrollWidth, `${stateName} horizontal clip`).toBeLessThanOrEqual(geometry.clientWidth);
        expect(geometry.rect.right, `${stateName} before details button`).toBeLessThanOrEqual(geometry.collapse.left);
        expect(geometry.rect.left, `${stateName} inside Planning left`).toBeGreaterThanOrEqual(geometry.planning.left);
        expect(geometry.rect.top, `${stateName} inside Planning top`).toBeGreaterThanOrEqual(geometry.planning.top);
        expect(geometry.rect.bottom, `${stateName} inside Planning bottom`).toBeLessThanOrEqual(geometry.planning.bottom);
        expect(geometry.rect.left, `${stateName} inside viewport left`).toBeGreaterThanOrEqual(0);
        expect(geometry.rect.right, `${stateName} inside viewport right`).toBeLessThanOrEqual(geometry.viewport.width);
        expect(geometry.rect.bottom, `${stateName} inside viewport bottom`).toBeLessThanOrEqual(geometry.viewport.height);
    };

    await captureCapacityScreenshot(page, testInfo, 'capacity-default-idle');
    await alpha.hover();
    await captureCapacityScreenshot(page, testInfo, 'capacity-alpha-hovered');
    await beta.hover();
    await captureCapacityScreenshot(page, testInfo, 'capacity-beta-zero');

    await alpha.hover();
    await alpha.getByRole('button', { name: 'Edit Alpha capacity' }).click();
    await captureCapacityScreenshot(page, testInfo, 'capacity-alpha-editing');
    const input = alpha.getByRole('spinbutton', { name: 'Alpha Jira total planned capacity' });
    await input.fill('6');
    fixture.state.patchStatus = 409;
    fixture.state.patchResponse = { error: 'capacity_conflict', currentCapacity: 7 };
    await alpha.getByRole('button', { name: 'Save Alpha capacity' }).click();
    await expect(alpha.getByRole('status')).toContainText('Capacity changed in Jira to 7');
    const conflictGeometry = await alpha.getByRole('status').evaluate(status => ({
        scrollWidth: status.scrollWidth,
        clientWidth: status.clientWidth,
        scrollHeight: status.scrollHeight,
        clientHeight: status.clientHeight,
        textOverflow: getComputedStyle(status).textOverflow,
        whiteSpace: getComputedStyle(status).whiteSpace,
        status: status.getBoundingClientRect(),
        card: status.closest('.team-stat-card').getBoundingClientRect(),
    }));
    // The conflict is one ellipsized line in the editing card's context slot (#323 Task 8 R5, replacing "the whole message
    // fits"); the node keeps the whole message as its text.
    await expect(alpha.getByRole('status')).toHaveText('Capacity changed in Jira to 7.0. Review and save again, or cancel.');
    if (conflictGeometry.scrollWidth > conflictGeometry.clientWidth) {
        expect(conflictGeometry.textOverflow).toBe('ellipsis');
        expect(conflictGeometry.whiteSpace).toBe('nowrap');
    }
    expect(conflictGeometry.scrollHeight).toBeLessThanOrEqual(conflictGeometry.clientHeight);
    expect(conflictGeometry.status.left).toBeGreaterThanOrEqual(conflictGeometry.card.left);
    expect(conflictGeometry.status.right).toBeLessThanOrEqual(conflictGeometry.card.right);
    await captureCapacityScreenshot(page, testInfo, 'capacity-conflict');

    await page.locator('.planning-review-table tbody tr').first().evaluate(element => {
        window.scrollTo(0, window.scrollY + element.getBoundingClientRect().top + 120);
    });
    await captureCapacityScreenshot(page, testInfo, 'capacity-planning-stuck-error');

    await alpha.getByRole('button', { name: 'Cancel Alpha capacity edit' }).click();
    fixture.state.capacityGetStatus = 500;
    await page.getByRole('button', { name: 'Refresh tasks and sprints from Jira' }).evaluate(button => button.click());
    await expect(page.getByRole('button', { name: 'Refresh capacity' })).toBeVisible();
    await page.locator('.planning-panel-refresh').scrollIntoViewIfNeeded();
    await expectReadStatusBounds('desktop Retry');
    await captureCapacityScreenshot(page, testInfo, 'capacity-stale-retry');

    await page.locator('.planning-panel.open').evaluate(element => {
        const rect = element.getBoundingClientRect();
        const stickyTop = Number.parseFloat(getComputedStyle(element).top) || 0;
        window.scrollTo(0, Math.max(0, window.scrollY + rect.top - stickyTop + 80));
    });
    await page.waitForTimeout(180);
    await expectReadStatusBounds('sticky Planning Retry');


    await page.setViewportSize({ width: 1440, height: 900 });
    await page.locator('.planning-panel-refresh').scrollIntoViewIfNeeded();
    let resolveRetry;
    fixture.state.capacityGetStatus = 200;
    fixture.state.capacityGetGate = new Promise(resolve => { resolveRetry = resolve; });
    await page.getByRole('button', { name: 'Refresh capacity' }).click();
    const retrying = page.getByRole('button', { name: 'Refreshing capacity' });
    await expect(retrying).toBeDisabled();
    await expectReadStatusBounds('desktop Retrying');
    await page.locator('.planning-panel.open').evaluate(element => {
        const rect = element.getBoundingClientRect();
        const stickyTop = Number.parseFloat(getComputedStyle(element).top) || 0;
        window.scrollTo(0, Math.max(0, window.scrollY + rect.top - stickyTop + 80));
    });
    await page.waitForTimeout(180);
    await expectReadStatusBounds('sticky Planning Retrying');

    fixture.state.capacityGetGate = null;
    resolveRetry();
});

test('a long synthetic capacity team label truncates only within its label slot', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openPlanning(page, { teamCount: 6, longTeamLabel: true });
    const label = page.locator('.planning-team-capacity-cards .team-stat-label').last();
    const labelGeometry = await label.evaluate(node => ({
        scrollWidth: node.scrollWidth,
        clientWidth: node.clientWidth,
        textOverflow: getComputedStyle(node).textOverflow,
        whiteSpace: getComputedStyle(node).whiteSpace,
    }));
    expect(labelGeometry.scrollWidth).toBeGreaterThan(labelGeometry.clientWidth);
    expect(labelGeometry.textOverflow).toBe('ellipsis');
    expect(labelGeometry.whiteSpace).toBe('nowrap');
});

test('a long team name in the Planned Teams Effort table is ellipsized and revealed in the shared readout', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const fixture = await openPlanning(page, { teamCount: 6, longTeamLabel: true });
    const fullName = fixture.state.teamNames.at(-1);
    // In the Table the Planned Teams Effort panel is a collapsed strip until its header is clicked.
    await page.locator('.capacity-panel.open .capacity-header-toggle').click();
    const table = page.locator('.capacity-panel.open .capacity-grid');
    const longCell = table.locator('.capacity-team', { hasText: fullName });
    const shortCell = table.locator('.capacity-team', { hasText: 'Alpha' });
    await expect(longCell).toHaveCount(1);
    await expect(shortCell).toHaveCount(1);
    await page.evaluate(() => document.fonts.ready);

    const measure = node => {
        const style = getComputedStyle(node);
        const next = node.nextElementSibling.getBoundingClientRect();
        const box = node.getBoundingClientRect();
        return {
            scrollWidth: node.scrollWidth,
            clientWidth: node.clientWidth,
            height: box.height,
            right: box.right,
            nextLeft: next.left,
            textOverflow: style.textOverflow,
            whiteSpace: style.whiteSpace,
        };
    };
    const longGeometry = await longCell.evaluate(measure);
    const shortGeometry = await shortCell.evaluate(measure);
    expect(longGeometry.whiteSpace).toBe('nowrap');
    expect(longGeometry.textOverflow).toBe('ellipsis');
    expect(longGeometry.scrollWidth).toBeGreaterThan(longGeometry.clientWidth);
    expect(longGeometry.height).toBeLessThanOrEqual(shortGeometry.height + 1);
    expect(longGeometry.right).toBeLessThanOrEqual(longGeometry.nextLeft + 1);
    expect(shortGeometry.scrollWidth).toBeLessThanOrEqual(shortGeometry.clientWidth);

    await expect(longCell).not.toHaveAttribute('title');
    await expect(longCell).toHaveAttribute('aria-describedby', /.+/);
    await expect(shortCell).not.toHaveAttribute('aria-describedby');
    await expect(shortCell).not.toHaveAttribute('tabindex');

    const readout = page.locator('.epic-full-value-readout:not([hidden])');
    await shortCell.hover();
    await expect(readout).toHaveCount(0);
    await longCell.hover();
    await expect(readout).toHaveRole('tooltip');
    await expect(readout).toHaveText(fullName);
    const viewport = page.viewportSize();
    const readoutBox = await readout.boundingBox();
    expect(readoutBox.x).toBeGreaterThanOrEqual(7);
    expect(readoutBox.y).toBeGreaterThanOrEqual(7);
    expect(readoutBox.x + readoutBox.width).toBeLessThanOrEqual(viewport.width - 7);
    expect(readoutBox.y + readoutBox.height).toBeLessThanOrEqual(viewport.height - 7);
    await page.keyboard.press('Escape');
    await expect(readout).toHaveCount(0);

    await page.mouse.move(1, 1);
    await longCell.focus();
    await expect(readout).toHaveText(fullName);
    await page.keyboard.press('Escape');
    await expect(readout).toHaveCount(0);
});

for (const teamCount of [1, 6, 7]) {
    test(`capacity cards keep labels and action rails inside ${teamCount}-team grid cells`, async ({ page }, testInfo) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        let resolvePendingPatch;
        const fixture = await openPlanning(page, {
            teamCount,
            longTeamLabel: true,
            patchResponse: () => new Promise(resolve => { resolvePendingPatch = resolve; }),
        });

        const cards = page.locator('.planning-team-capacity-cards .team-stat-card');
        await expect(cards).toHaveCount(teamCount);
        const firstCard = teamCount === 1
            ? cards.first()
            : cards.filter({ hasText: 'Alpha' }).first();
        const firstTeamName = (await firstCard.locator('.team-stat-label').textContent()).trim();

        const measureGrid = () => cards.evaluateAll(nodes => {
            const grid = nodes[0]?.parentElement;
            const gridStyle = getComputedStyle(grid);
            const gridRect = grid.getBoundingClientRect();
            const columns = gridStyle.gridTemplateColumns.split(' ').map(Number.parseFloat);
            const rows = gridStyle.gridTemplateRows.split(' ').map(Number.parseFloat);
            const columnGap = Number.parseFloat(gridStyle.columnGap) || 0;
            const rowGap = Number.parseFloat(gridStyle.rowGap) || 0;
            const cellFor = (index) => {
                const column = index % columns.length;
                const row = Math.floor(index / columns.length);
                const left = gridRect.left + columns.slice(0, column).reduce((total, width) => total + width, 0) + (column * columnGap);
                const top = gridRect.top + rows.slice(0, row).reduce((total, height) => total + height, 0) + (row * rowGap);
                return { row, column, left, top, right: left + columns[column], bottom: top + rows[row] };
            };
            return nodes.map((card, index) => {
                const rect = card.getBoundingClientRect();
                const label = card.querySelector('.team-stat-label');
                const rail = card.querySelector('.team-capacity-action-rail');
                const microbar = card.querySelector('.microbar');
                const texts = [...card.querySelectorAll('.microbar-meta, .team-capacity-editor-context, [role="status"]')]
                    .map(node => ({ text: node.textContent.trim(), status: node.getAttribute('role') === 'status', textOverflow: getComputedStyle(node).textOverflow, whiteSpace: getComputedStyle(node).whiteSpace, scrollWidth: node.scrollWidth, clientWidth: node.clientWidth, scrollHeight: node.scrollHeight, clientHeight: node.clientHeight }));
                return {
                    rect,
                    cell: cellFor(index),
                    scrollWidth: card.scrollWidth,
                    clientWidth: card.clientWidth,
                    scrollHeight: card.scrollHeight,
                    clientHeight: card.clientHeight,
                    label: {
                        text: label.textContent.trim(),
                        rect: label.getBoundingClientRect(),
                        scrollWidth: label.scrollWidth,
                        clientWidth: label.clientWidth,
                        textOverflow: getComputedStyle(label).textOverflow,
                        whiteSpace: getComputedStyle(label).whiteSpace,
                    },
                    rail: rail ? {
                        rect: rail.getBoundingClientRect(),
                        opacity: Number.parseFloat(getComputedStyle(rail).opacity),
                    } : null,
                    microbar: microbar ? microbar.getBoundingClientRect() : null,
                    actions: [...card.querySelectorAll('.team-capacity-action')].map(action => action.getBoundingClientRect()),
                    texts,
                };
            });
        });
        const expectGridGeometry = (stateName, geometry, railState) => {
            const rows = new Map();
            geometry.forEach(card => {
                expect(card.rect.left, `${stateName} card left`).toBeGreaterThanOrEqual(card.cell.left - 1);
                expect(card.rect.right, `${stateName} card right`).toBeLessThanOrEqual(card.cell.right + 1);
                expect(card.rect.top, `${stateName} card top`).toBeGreaterThanOrEqual(card.cell.top - 1);
                expect(card.rect.bottom, `${stateName} card bottom`).toBeLessThanOrEqual(card.cell.bottom + 1);
                expect(card.scrollWidth, `${stateName} card horizontal overflow`).toBeLessThanOrEqual(card.clientWidth);
                expect(card.scrollHeight, `${stateName} card vertical overflow`).toBeLessThanOrEqual(card.clientHeight);
                rows.set(card.cell.row, [...(rows.get(card.cell.row) || []), card.rect.height]);
                card.texts.forEach(text => {
                    // A status while editing is one ellipsized line in the context slot (#323 Task 8 R5); its node keeps the whole text.
                    if (text.status && text.scrollWidth > text.clientWidth) {
                        expect(text.textOverflow, `${stateName} ${text.text} ellipsis`).toBe('ellipsis');
                        expect(text.whiteSpace, `${stateName} ${text.text} one line`).toBe('nowrap');
                    } else expect(text.scrollWidth, `${stateName} ${text.text} horizontal overflow`).toBeLessThanOrEqual(text.clientWidth);
                    expect(text.scrollHeight, `${stateName} ${text.text} vertical overflow`).toBeLessThanOrEqual(text.clientHeight);
                });
                if (card.label.scrollWidth > card.label.clientWidth) {
                    expect(card.label.textOverflow).toBe('ellipsis');
                    expect(card.label.whiteSpace).toBe('nowrap');
                } else {
                    expect(card.label.scrollWidth).toBeLessThanOrEqual(card.label.clientWidth);
                }
                if (railState === 'visible') {
                    expect(card.rail, `${stateName} action rail`).not.toBeNull();
                    if (card.rail.opacity > 0) {
                        expect(card.label.rect.right, `${stateName} label clears visible rail`).toBeLessThan(card.rail.rect.left);
                        expect(card.rail.rect.left - card.label.rect.right, `${stateName} label-to-rail gap`).toBeGreaterThan(0);
                        expect(card.microbar.top - card.rail.rect.bottom, `${stateName} rail-to-microbar gap`).toBeGreaterThan(0);
                    } else {
                        expect(card.rail.opacity, `${stateName} non-hovered rail opacity`).toBe(0);
                    }
                    card.actions.forEach(action => {
                        expect(action.left).toBeGreaterThanOrEqual(card.rect.left);
                        expect(action.right).toBeLessThanOrEqual(card.rect.right);
                        expect(action.top).toBeGreaterThanOrEqual(card.rect.top);
                        expect(action.bottom).toBeLessThanOrEqual(card.rect.bottom);
                    });
                } else if (railState === 'hidden') {
                    expect(card.rail, `${stateName} hidden rail`).not.toBeNull();
                    expect(card.rail.opacity, `${stateName} hidden rail opacity`).toBe(0);
                } else {
                    expect(card.rail, `${stateName} rail absent`).toBeNull();
                }
            });
            rows.forEach(heights => expect(Math.max(...heights) - Math.min(...heights), `${stateName} grid row alignment`).toBeLessThanOrEqual(1));
        };

        const defaultGeometry = await measureGrid();
        expectGridGeometry('default', defaultGeometry, 'hidden');
        // The Task 0 idle card is the label/microbar/meta stack with a one-line label. Measure it in this engine by giving the
        // first card a short label for one layout, so every engine compares against its own idle height, exactly.
        const taskZeroIdleRowHeight = await cards.first().evaluate(card => {
            const label = card.querySelector('.team-stat-label');
            const nodes = [...label.childNodes];
            label.replaceChildren(document.createTextNode('A'));
            const height = card.getBoundingClientRect().height;
            label.replaceChildren(...nodes);
            return height;
        });
        const rowHeights = geometry => Object.fromEntries([...new Set(geometry.map(card => card.cell.row))]
            .map(row => [row, Math.max(...geometry.filter(card => card.cell.row === row).map(card => card.rect.height))]));
        Object.values(rowHeights(defaultGeometry)).forEach((height, row) => {
            // Compared in layout units (1/60 px in Firefox, 1/64 px in WebKit and Chromium; 3840 is a multiple of both): Firefox
            // reports one layout at two offsets with float noise in the fifth decimal (see the stuck-card note above).
            expect(Math.round(height * 3840), `default row ${row} matches the Task 0 idle-card baseline`).toBe(Math.round(taskZeroIdleRowHeight * 3840));
        });
        const compareToDefault = (stateName, geometry, { rowGrowth = 1 } = {}) => {
            const defaultByTeam = new Map(defaultGeometry.map(card => [card.label.text, card]));
            geometry.forEach(card => {
                const baseline = defaultByTeam.get(card.label.text);
                expect(Math.abs(card.rect.width - baseline.rect.width), `${stateName} ${card.label.text} card width`).toBeLessThanOrEqual(1);
            });
            const baselineRows = rowHeights(defaultGeometry);
            const currentRows = rowHeights(geometry);
            Object.entries(baselineRows).forEach(([row, height]) => {
                expect(currentRows[row], `${stateName} row ${row} shrink`).toBeGreaterThanOrEqual(height - 1);
                expect(currentRows[row] - height, `${stateName} row ${row} growth`).toBeLessThanOrEqual(rowGrowth);
            });
        };

        await firstCard.hover();
        await expect(firstCard.locator('.team-capacity-action-rail')).toHaveCSS('opacity', '1');
        const hoverGeometry = await measureGrid();
        expectGridGeometry('hover', hoverGeometry, 'visible');
        compareToDefault('hover', hoverGeometry);
        const hoveredCard = hoverGeometry.find(card => card.label.text === firstTeamName);
        expect(hoveredCard.rail.opacity, 'hovered action rail opacity').toBeGreaterThan(0);

        await firstCard.getByRole('button', { name: `Edit ${firstTeamName} capacity` }).click();
        const desktopEditor = await firstCard.locator('.team-capacity-editor-row').evaluate(row => {
            const card = row.closest('.team-stat-card').getBoundingClientRect();
            const wrapper = row.getBoundingClientRect();
            const controls = [row.querySelector('input'), ...row.querySelectorAll('button')].map(node => node.getBoundingClientRect());
            return { card, wrapper, controls };
        });
        expect(desktopEditor.controls[0].width).toBeLessThanOrEqual(84);
        expect(desktopEditor.controls.map(rect => rect.height)).toEqual([28, 28, 28]);
        expect(new Set(desktopEditor.controls.map(rect => Math.round(rect.top))).size).toBe(1);
        expect(desktopEditor.wrapper.left).toBeGreaterThanOrEqual(desktopEditor.card.left);
        expect(desktopEditor.wrapper.right).toBeLessThanOrEqual(desktopEditor.card.right);
        const editingGeometry = await measureGrid();
        expectGridGeometry('editing', editingGeometry, 'absent');
        compareToDefault('editing', editingGeometry);

        const input = firstCard.getByRole('spinbutton', { name: `${firstTeamName} Jira total planned capacity` });
        await input.fill('6');
        await input.press('Enter');
        await expect(firstCard.locator('form.team-capacity-editor')).toHaveAttribute('aria-busy', 'true');
        const pendingGeometry = await measureGrid();
        expectGridGeometry('submitting', pendingGeometry, 'absent');
        compareToDefault('submitting', pendingGeometry);
        await expect.poll(() => typeof resolvePendingPatch).toBe('function');
        resolvePendingPatch({ issueKey: 'CAP-101', teamName: firstTeamName, previousCapacity: 5.5, capacity: 6, result: 'success' });
        await expect(firstCard.locator('form.team-capacity-editor')).toHaveCount(0);
        const successGeometry = await measureGrid();
        expectGridGeometry('success', successGeometry, 'visible');
        compareToDefault('success', successGeometry);

        const idleHeight = await firstCard.evaluate(node => getComputedStyle(node).height);
        await firstCard.hover();
        fixture.state.patchStatus = 409;
        fixture.state.patchResponse = { error: 'capacity_conflict', currentCapacity: 7 };
        await firstCard.getByRole('button', { name: `Edit ${firstTeamName} capacity` }).click();
        await firstCard.getByRole('spinbutton', { name: `${firstTeamName} Jira total planned capacity` }).fill('8');
        await firstCard.getByRole('button', { name: `Save ${firstTeamName} capacity` }).click();
        await expect(firstCard.getByRole('status')).toContainText('Capacity changed in Jira to 7');
        const conflictGeometry = await measureGrid();
        expectGridGeometry('conflict', conflictGeometry, 'absent');
        compareToDefault('conflict', conflictGeometry);
        // The conflict sits in the context slot (#323 Task 8 R5): the card keeps its exact idle height.
        expect(await firstCard.evaluate(node => getComputedStyle(node).height), 'conflict card height').toBe(idleHeight);
        await captureCapacityScreenshot(page, testInfo, `capacity-geometry-${teamCount}-desktop-conflict`);


    });
}

test('automatic Planning capacity editor defers primary work and cancels a late guarded capacity read', async ({ page }) => {
    const { installLifecycleControl, deferred } = require('./eng_epic_refresh_fixture'); const lifecycle = await installLifecycleControl(page);
    const { calls, state } = await openPlanning(page, { details: false });
    await stubGroupReview(page);
    await page.waitForLoadState('networkidle');
    await showCapacityDetails(page);
    const card = page.locator('.planning-team-capacity-cards .team-stat-card').filter({ hasText: 'Alpha' });
    await card.hover();
    await card.getByRole('button', { name: 'Edit Alpha capacity', exact: true }).click(); const input = card.getByRole('spinbutton', { name: 'Alpha Jira total planned capacity' }); await input.fill('37');
    await page.screenshot({ path: 'tmp/freshness-251/task-7-capacity-editor-before.png', animations: 'disabled' });
    const since = calls.length; await lifecycle.returnAfter(13 * 60000); await page.waitForTimeout(200);
    expect(calls.slice(since).filter(call => call.pathname === '/api/tasks-with-team-name')).toHaveLength(0); await expect(input).toHaveValue('37'); await expect(input).toBeFocused();
    await page.screenshot({ path: 'tmp/freshness-251/task-7-capacity-editor-held-after.png', animations: 'disabled' });
    const gate = deferred(); state.capacityGetGate = gate.promise;
    await card.getByRole('button', { name: 'Cancel Alpha capacity edit', exact: true }).click();
    await expect.poll(() => capacityCalls(calls.slice(since), 'GET').length).toBe(1);
    state.capacityPayload.capacities.Alpha = 999; await lifecycle.setState('hidden'); gate.resolve(); await page.waitForTimeout(200);
    await expect(card).not.toContainText('999'); await expect(card.getByRole('button', { name: 'Edit Alpha capacity', exact: true })).toBeEnabled();
    expect(capacityCalls(calls.slice(since), 'PATCH')).toHaveLength(0);
});

for (const status of [429, 500, 401]) test(`automatic Planning capacity ${status} holds clean values and never replays`, async ({ page }) => {
    const { installLifecycleControl } = require('./eng_epic_refresh_fixture'); const lifecycle = await installLifecycleControl(page);
    const { calls, state } = await openPlanning(page, { details: false });
    await stubGroupReview(page);
    await showCapacityDetails(page);
    const card = page.locator('.planning-team-capacity-cards .team-stat-card').filter({ hasText: 'Alpha' }); await card.hover();
    await expect(card.getByRole('button', { name: 'Edit Alpha capacity', exact: true })).toBeEnabled(); await page.waitForLoadState('networkidle');
    state.capacityGetStatus = status; const since = calls.length; await lifecycle.returnAfter(13 * 60000); await expect.poll(() => capacityCalls(calls.slice(since), 'GET').length).toBe(1);
    if (status === 401) { await expect(page.getByRole('alertdialog').getByRole('link', { name: 'Sign in again', exact: true })).toBeVisible(); await lifecycle.returnAfter(24 * 60 * 60000); await page.waitForTimeout(150); expect(capacityCalls(calls.slice(since), 'GET')).toHaveLength(1); }
    else { await page.waitForTimeout(150); await expect(card.getByRole('button', { name: 'Edit Alpha capacity', exact: true })).toBeEnabled(); await expect(page.getByText('Capacity could not be refreshed. Retry before editing.', { exact: true })).toHaveCount(0); }
    expect(capacityCalls(calls.slice(since), 'PATCH')).toHaveLength(0);
});

// ---- #323 Task 6: the mismatch push icon (→) in the card's hover rail writes that Team's stored number to its own matched
// ticket in one click (operator design 2026-11-09: no reconcile rows; pending, conflict and error states live on the →) ----

let pushHarness;
function buildPushHarness() {
    if (pushHarness) return pushHarness;
    pushHarness = esbuild.buildSync({
        stdin: {
            contents: `
                import React from 'react';
                import { createRoot } from 'react-dom/client';
                import PlanningTeamCapacityCards from './frontend/src/eng/PlanningTeamCapacityCards.jsx';
                import { PlanningAssigneeCapacityContext } from './frontend/src/eng/PlanningAssigneeCapacity.jsx';
                const numbers = Object.freeze({ sprintId: '3001', byTeam: Object.freeze({ 'team-a': Object.freeze({ value: '14', source: 'user' }), 'team-b': Object.freeze({ value: '30', source: 'jira' }), 'team-c': Object.freeze({ value: '5', source: 'user' }) }) });
                const status = Object.freeze({ load: 'ready', readError: '', save: 'idle', error: '', canSave: true });
                const noop = () => {};
                window.__commits = []; window.__requests = []; window.__events = []; window.__holds = []; window.__saved = [];
                const controller = { subscribe: () => noop, getPlannedNumbers: () => numbers, subscribeTeam: () => noop, getTeamStatus: () => status,
                    ensureTeamDocument: noop, mirrorTeamPlanned: () => false, commitTeamPlanned: (...args) => { window.__commits.push(args); return true; }, retryTeam: noop, discardTeamPlanned: noop };
                const context = { oneTeam: false, teamId: '', state: { plannedSave: '' }, controller, getTeamStatus: controller.getTeamStatus, subscribeTeam: controller.subscribeTeam };
                const entry = (id, name, key, ticket, sp) => ({ id, name, storyPoints: sp, capacityTargetState: 'matched', capacityIssueKey: key, capacityTargetTeamName: name,
                    capacityTargetCapacity: ticket, hasCapacityValue: true, teamCapacity: ticket, rawCapacity: ticket, capacitySource: 'jira', plannedEditable: false });
                // Each request waits until the test settles it: window.__requests[i].resolve(body) or .reject({ status, code, currentCapacity, name }).
                const request = (issueKey, payload, options) => new Promise((resolve, reject) => {
                    const call = { issueKey, payload, get aborted() { return options.signal.aborted; }, resolve,
                        reject: fields => reject(Object.assign(new Error(fields.code || 'error'), fields)) };
                    options.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
                    window.__requests.push(call);
                });
                function Harness() {
                    const [props, setProps] = React.useState(() => ({ canEditCapacity: true, scopeSignature: 'scope', withRequest: window.__withRequest !== false }));
                    const [entries, setEntries] = React.useState(() => [entry('team-a', 'Alpha Team', 'CAP-1', 20, 12), entry('team-b', 'Beta Team', 'CAP-2', 30, 8), entry('team-c', 'Gamma Team', 'CAP-3', 7, 4)]);
                    window.__setProps = patch => setProps(previous => ({ ...previous, ...patch }));
                    window.__patchEntry = (id, patch) => setEntries(list => list.map(item => (item.id === id ? { ...item, ...patch } : item)));
                    return (
                        <PlanningAssigneeCapacityContext.Provider value={context}>
                            <PlanningTeamCapacityCards entries={entries} capacityEnabled canOpenCapacityJira canEditCapacity={props.canEditCapacity} jiraUrl="https://jira.example"
                                sprintName="2026Q3" scopeSignature={props.scopeSignature} resolveTeamColor={() => '#7a8bc4'} getTeamCapacityMeta={() => ({ status: '' })}
                                updateCapacityRequest={props.withRequest ? request : undefined}
                                onAnalyticsAction={(action, params) => window.__events.push([action, params?.result])}
                                onInteractionChange={value => window.__holds.push(value)}
                                onCapacitySaved={result => { window.__saved.push(result); setEntries(list => list.map(item => (item.capacityIssueKey === result.issueKey ? { ...item, capacityTargetCapacity: result.capacity, teamCapacity: result.capacity } : item))); }} />
                        </PlanningAssigneeCapacityContext.Provider>
                    );
                }
                const root = createRoot(document.getElementById('root'));
                window.__unmount = () => root.unmount();
                root.render(<Harness />);
            `,
            resolveDir: repoRoot,
            loader: 'jsx',
        },
        bundle: true,
        write: false,
        format: 'iife',
        loader: { '.css': 'empty' },
        define: { 'process.env.NODE_ENV': '"test"' },
    }).outputFiles[0].text;
    return pushHarness;
}

async function mountPushHarness(page, withRequest = true) {
    await page.setViewportSize({ width: 1280, height: 720 });
    // setContent keeps the window, so a previous mount's React root would keep rendering its portalled readout into the
    // new body (two readouts in Firefox); unmount it first.
    await page.evaluate(() => window.__unmount?.());
    await page.setContent('<!doctype html><html><head><meta charset="utf-8"></head><body><div id="root" style="width: 760px; margin: 40px;"></div></body></html>');
    await page.addStyleTag({ content: `${fs.readFileSync(path.join(repoRoot, 'frontend', 'dist', 'dashboard.css'), 'utf8')}\n*,*::before,*::after{animation:none!important;transition:none!important}` });
    await page.evaluate(value => { window.__withRequest = value; }, withRequest);
    await page.addScriptTag({ content: buildPushHarness() });
    await expect(page.locator('.team-stat-card')).toHaveCount(3);
}

const pushCard = (page, teamId) => page.locator(`.team-stat-card[data-capacity-team="${teamId}"]`);
const pushButton = (page, teamId = 'team-a', name = 'Alpha Team') => pushCard(page, teamId).getByRole('button', { name: `Apply ${name} team capacity to Jira` });
const pushReadout = page => page.locator('.epic-full-value-readout');
const pushRequests = page => page.evaluate(() => window.__requests.map(call => ({ issueKey: call.issueKey, payload: call.payload, aborted: call.aborted })));
const settlePush = (page, index, how, value) => page.evaluate(([i, kind, body]) => window.__requests[i][kind](body), [index, how, value]);
async function hoverPush(page, teamId = 'team-a', name = 'Alpha Team') {
    await page.mouse.move(5, 700);
    await pushCard(page, teamId).hover();
    const button = pushButton(page, teamId, name);
    await expect(button).toBeVisible();
    await button.hover();
    return button;
}
// Settled hover (box unchanged, painted only when available) and the card controls' solid keyboard focus outline.
async function expectSettledPush(page, button, { ring }) {
    const box = await button.boundingBox();
    expect(box.width).toBeCloseTo(24, 0); expect(box.height).toBeCloseTo(24, 0);
    await button.hover();
    await page.waitForTimeout(150);
    expect(await button.boundingBox()).toEqual(box);
    expect(await button.evaluate(node => getComputedStyle(node).boxShadow) !== 'none', 'hover paint').toBe(ring);
    // macOS WebKit reaches buttons with Option+Tab only.
    const tab = page.context().browser().browserType().name() === 'webkit' ? 'Alt+Tab' : 'Tab';
    await button.focus();
    await page.keyboard.press(`Shift+${tab}`); await page.keyboard.press(tab);
    await expect(button).toBeFocused();
    expect(await button.evaluate(node => { const style = getComputedStyle(node); return [style.outlineStyle, style.outlineWidth]; })).toEqual(['solid', '2px']);
    await page.evaluate(() => document.activeElement?.blur());
}
// A real pointer click at the control's centre (Playwright's click() waits on aria-disabled controls).
async function pointerClick(page, locator) {
    const box = await locator.boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}
const knownCopy = {
    capacity_issue_mismatch: 'This card no longer matches its Jira capacity ticket. Refresh Planning.',
    capacity_forbidden: 'Jira did not allow this capacity change.',
    capacity_issue_not_found: 'This capacity ticket is no longer available. Refresh Planning.',
    jira_capacity_update_conflict: 'Jira could not apply the capacity change yet. Review and try again.',
    jira_capacity_update_failed: 'Capacity could not be updated in Jira. Try again.',
};

test('the mismatch → is absent without a Jira capacity writer: the rail keeps only Jira and the pencil', async ({ page }) => {
    await mountPushHarness(page, false);
    await expect(pushCard(page, 'team-a')).toHaveAttribute('data-capacity-attention', 'mismatch');
    await pushCard(page, 'team-a').hover();
    await expect(pushCard(page, 'team-a').getByRole('button', { name: 'Edit Alpha Team capacity' })).toBeVisible();
    await expect(pushCard(page, 'team-a').getByRole('button', { name: /^Apply / })).toHaveCount(0);
});

test('the mismatch → sits left of the pencil in the hover rail, with the pencil\'s geometry, hover, focus and readout; one click sends one PATCH to that Team\'s own ticket', async ({ page }) => {
    await mountPushHarness(page);
    const card = pushCard(page, 'team-a');
    await page.mouse.move(5, 700);
    const idle = await card.boundingBox();
    expect(await card.locator('.team-capacity-action-rail').evaluate(node => getComputedStyle(node).opacity), 'idle: hidden with the pencil').toBe('0');
    expect(await card.locator('.team-stat-label').evaluate(node => node.scrollWidth <= node.clientWidth), 'idle title whole').toBe(true);
    await card.hover();
    const button = pushButton(page);
    await expect(button).toBeVisible();
    expect(await card.locator('.team-capacity-action-rail').evaluate(node => [...node.children].map(child => child.getAttribute('aria-label'))))
        .toEqual(['Open Alpha Team capacity ticket in Jira', 'Apply Alpha Team team capacity to Jira', 'Edit Alpha Team capacity']);
    const pencil = card.getByRole('button', { name: 'Edit Alpha Team capacity' });
    const [box, pencilBox, cardBox] = [await button.boundingBox(), await pencil.boundingBox(), await card.boundingBox()];
    expect(box.width).toBeCloseTo(pencilBox.width, 1); expect(box.height).toBeCloseTo(pencilBox.height, 1);
    expect(Math.abs(box.y - pencilBox.y)).toBeLessThanOrEqual(0.5);
    expect(box.x + box.width).toBeLessThanOrEqual(pencilBox.x + 0.5);
    expect(box.x).toBeGreaterThanOrEqual(cardBox.x); expect(box.x + box.width).toBeLessThanOrEqual(cardBox.x + cardBox.width);
    expect(cardBox.height, 'the rail never grows the card').toBeCloseTo(idle.height, 2);
    expect(await card.evaluate(node => node.querySelector('.team-stat-label').getBoundingClientRect().right <= node.querySelector('.team-capacity-action-rail').getBoundingClientRect().left + 0.5), 'three icons stay clear of the title').toBe(true);
    await button.hover();
    await expect(pushReadout(page)).toHaveText('Apply 14 SP to Jira (ticket 20 SP)');
    await expectSettledPush(page, button, { ring: true });
    expect(await pushRequests(page), 'hover and focus write nothing').toEqual([]);
    await button.click();
    expect(await pushRequests(page)).toEqual([{ issueKey: 'CAP-1', payload: { sprintName: '2026Q3', teamName: 'Alpha Team', expectedCapacity: 20, capacity: 14 }, aborted: false }]);
    expect(typeof (await pushRequests(page))[0].payload.capacity, 'capacity is a JSON number').toBe('number');
    await pushCard(page, 'team-b').hover();
    await expect(pushCard(page, 'team-b').getByRole('button', { name: /^Apply / }), 'equal numbers: no push').toHaveCount(0);
});

test('a push in flight: the → is unavailable with "Applying…", a second click and that Team\'s pencil send nothing, and the card keeps its idle height', async ({ page }) => {
    await mountPushHarness(page);
    const card = pushCard(page, 'team-a');
    await page.mouse.move(5, 700);
    const idle = await card.boundingBox();
    const button = await hoverPush(page);
    await button.click();
    await expect(button).toHaveAttribute('aria-disabled', 'true');
    await expect(button).toHaveAttribute('data-push-state', 'pending');
    await button.hover();
    await expect(pushReadout(page)).toHaveText('Applying…');
    await expectSettledPush(page, button, { ring: false });
    await pointerClick(page, button);
    await expect(card.getByRole('button', { name: 'Edit Alpha Team capacity' })).toBeDisabled();
    await card.getByRole('button', { name: 'Edit Alpha Team capacity' }).click({ force: true });
    await expect(card.locator('.team-capacity-editor')).toHaveCount(0);
    expect((await pushRequests(page)).length, 'one PATCH').toBe(1);
    await page.mouse.move(5, 700);
    expect((await card.boundingBox()).height).toBeCloseTo(idle.height, 2);
    await card.hover();
    expect((await card.boundingBox()).height).toBeCloseTo(idle.height, 2);
});

test.describe('capacity push readouts on a hoverless touch screen', () => {
    test.use({ hasTouch: true });

    // Tap the real hit area: locator.tap() waits for aria-disabled controls to become enabled.
    async function tapPush(page, button) {
        const box = await button.boundingBox();
        await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    }

    test('an explicit tap writes once; pending taps reveal and dismiss Applying without another write', async ({ page }) => {
        await mountPushHarness(page);
        expect(await page.evaluate(() => matchMedia('(hover: none)').matches)).toBe(true);
        const button = pushButton(page);
        await expect(button).toBeVisible();
        await tapPush(page, button);
        await expect(button).toHaveAttribute('aria-disabled', 'true');
        expect(await pushRequests(page)).toEqual([{ issueKey: 'CAP-1', payload: { sprintName: '2026Q3', teamName: 'Alpha Team', expectedCapacity: 20, capacity: 14 }, aborted: false }]);
        // Dismiss the initial tap's readout, then reopen it from the unavailable icon.
        await page.touchscreen.tap(5, 700);
        await expect(pushReadout(page)).toHaveCount(0);
        await page.screenshot({ path: 'tmp/capacity-review/touch-pending-before-tap.png', animations: 'disabled' });
        await tapPush(page, button);
        await expect(pushReadout(page)).toHaveText('Applying…');
        await page.screenshot({ path: 'tmp/capacity-review/touch-pending-readout.png', animations: 'disabled' });
        await tapPush(page, button);
        await expect(pushReadout(page)).toHaveCount(0);
        await tapPush(page, button);
        await expect(pushReadout(page)).toHaveText('Applying…');
        await page.touchscreen.tap(5, 700);
        await expect(pushReadout(page)).toHaveCount(0);
        expect((await pushRequests(page)).length, 'unavailable taps never retry').toBe(1);
    });

    for (const [code, status, copy] of [
        ['capacity_issue_mismatch', 409, knownCopy.capacity_issue_mismatch],
        ['capacity_config_missing', 409, 'Capacity editing is no longer configured. Refresh Planning.'],
        ['capacity_config_unverified', 409, 'Capacity editing needs an Admin to verify the Jira Capacity field. Refresh after it is saved.'],
        ['capacity_config_conflict', 409, 'Capacity configuration needs Admin resolution. Refresh after it is resolved.'],
    ]) {
        test(`${code}: tapping the unavailable push exposes its reason without retry`, async ({ page }) => {
            await mountPushHarness(page);
            const button = pushButton(page);
            await tapPush(page, button);
            await settlePush(page, 0, 'reject', { code, status });
            await expect(button).toHaveAttribute('aria-disabled', 'true');
            await page.touchscreen.tap(5, 700);
            await expect(pushReadout(page)).toHaveCount(0);
            await tapPush(page, button);
            await expect(pushReadout(page)).toHaveText(copy);
            await page.touchscreen.tap(5, 700);
            await expect(pushReadout(page)).toHaveCount(0);
            expect((await pushRequests(page)).length, 'the reason readout writes nothing').toBe(1);
        });
    }

    test('a failed push keeps its reason visible until outside tap; an explicit retry tap writes once', async ({ page }) => {
        await mountPushHarness(page);
        const button = pushButton(page);
        await tapPush(page, button);
        await settlePush(page, 0, 'reject', { code: 'jira_capacity_update_failed', status: 502 });
        await expect(pushReadout(page)).toHaveText(knownCopy.jira_capacity_update_failed);
        expect((await pushRequests(page)).length).toBe(1);
        await page.touchscreen.tap(5, 700);
        await expect(pushReadout(page)).toHaveCount(0);
        await tapPush(page, button);
        await expect(pushReadout(page)).toHaveText('Applying…');
        expect((await pushRequests(page)).map(call => call.issueKey)).toEqual(['CAP-1', 'CAP-1']);
    });
});

test('two Team cards sharing one ticket exclude a second push and Jira editor until the first push settles', async ({ page }) => {
    await mountPushHarness(page);
    await page.evaluate(() => window.__patchEntry('team-c', { capacityIssueKey: 'CAP-1', capacityTargetTeamName: 'Alpha Team', capacityTargetCapacity: 20, rawCapacity: 20, teamCapacity: 20 }));
    const sibling = pushCard(page, 'team-c');
    await sibling.hover();
    const push = pushButton(page, 'team-c', 'Gamma Team');
    const pencil = sibling.getByRole('button', { name: 'Edit Gamma Team capacity' });
    const idle = [await push.boundingBox(), await pencil.boundingBox()];
    await (await hoverPush(page)).click();
    await sibling.hover();
    await expect(push).toHaveAttribute('aria-disabled', 'true');
    await push.hover();
    await expect(pushReadout(page)).toHaveCount(1);
    await expect(pushReadout(page)).toHaveText('Applying this ticket…');
    expect([await push.boundingBox(), await pencil.boundingBox()], 'unavailable controls keep their settled boxes').toEqual(idle);
    await page.screenshot({ path: 'tmp/capacity-review/shared-ticket-unavailable.png', animations: 'disabled' });
    await pointerClick(page, push);
    await expect(pencil).toBeDisabled();
    await pencil.click({ force: true });
    await expect(sibling.locator('.team-capacity-editor')).toHaveCount(0);
    expect((await pushRequests(page)).map(call => call.issueKey)).toEqual(['CAP-1']);
    await settlePush(page, 0, 'resolve', { issueKey: 'CAP-1', capacity: 14, result: 'success' });
    await expect(push).not.toHaveAttribute('aria-disabled', 'true');
    await expect(pencil).toBeEnabled();
    await pencil.click();
    await expect(sibling.locator('.team-capacity-editor')).toHaveCount(1);
    await sibling.getByRole('button', { name: 'Cancel Gamma Team capacity edit' }).click();
    await (await hoverPush(page, 'team-c', 'Gamma Team')).click();
    expect((await pushRequests(page)).map(call => [call.issueKey, call.payload.expectedCapacity])).toEqual([['CAP-1', 20], ['CAP-1', 14]]);
});

test('success and already_current update the ticket value, settle the stored number to jira and remove the →; analytics says success', async ({ page }) => {
    await mountPushHarness(page);
    await (await hoverPush(page)).click();
    await settlePush(page, 0, 'resolve', { issueKey: 'CAP-1', capacity: 14, result: 'success' });
    await expect(pushCard(page, 'team-a')).not.toHaveAttribute('data-capacity-attention', 'mismatch');
    await pushCard(page, 'team-a').hover();
    await expect(pushCard(page, 'team-a').getByRole('button', { name: /^Apply / })).toHaveCount(0);
    expect(await page.evaluate(() => window.__commits)).toEqual([['team-a', '14', 'jira']]);
    await (await hoverPush(page, 'team-c', 'Gamma Team')).click();
    await settlePush(page, 1, 'resolve', { issueKey: 'CAP-3', capacity: 5, result: 'already_current' });
    await expect(pushCard(page, 'team-c').getByRole('button', { name: /^Apply / })).toHaveCount(0);
    expect(await page.evaluate(() => window.__saved.map(result => [result.issueKey, result.capacity, result.result]))).toEqual([['CAP-1', 14, 'success'], ['CAP-3', 5, 'already_current']]);
    expect(await page.evaluate(() => window.__events)).toEqual([['capacity_reconcile_push', 'success'], ['capacity_reconcile_push', 'success']]);
});

test('a 409 capacity_conflict shows Jira\'s current value without saying nothing was written; the next click expects that value', async ({ page }) => {
    await mountPushHarness(page);
    const card = pushCard(page, 'team-a');
    await page.mouse.move(5, 700);
    const idle = await card.boundingBox();
    await (await hoverPush(page)).click();
    await settlePush(page, 0, 'reject', { status: 409, code: 'capacity_conflict', currentCapacity: 22 });
    const button = await hoverPush(page);
    await expect(button).toHaveAttribute('data-push-state', 'conflict');
    await expect(button).not.toHaveAttribute('aria-disabled', 'true');
    await expect(pushReadout(page)).toHaveText('Capacity changed in Jira to 22.0. Apply 14 SP again to replace it.');
    await expect(pushReadout(page)).not.toHaveText(/nothing|not written|prevented/i);
    await expectSettledPush(page, button, { ring: true });
    expect((await card.boundingBox()).height).toBeCloseTo(idle.height, 2);
    await button.click();
    expect((await pushRequests(page))[1].payload).toEqual({ sprintName: '2026Q3', teamName: 'Alpha Team', expectedCapacity: 22, capacity: 14 });
    expect(await page.evaluate(() => window.__events)).toEqual([['capacity_reconcile_push', 'conflict']]);
    await settlePush(page, 1, 'reject', { status: 409, code: 'capacity_conflict', currentCapacity: null });
    await hoverPush(page);
    await expect(pushReadout(page)).toHaveText('Capacity is now blank in Jira. Apply 14 SP again to replace it.');
    // Jira already holds the stored number: nothing is left to push.
    await (await hoverPush(page, 'team-c', 'Gamma Team')).click();
    await settlePush(page, 2, 'reject', { status: 409, code: 'capacity_conflict', currentCapacity: 5 });
    await expect(pushCard(page, 'team-c').getByRole('button', { name: /^Apply / })).toHaveCount(0);
});

test('other errors show the existing editor copy on the → readout; a target error leaves the → unavailable, and analytics says failure', async ({ page }) => {
    let index = 0;
    for (const [code, status] of [['capacity_forbidden', 403], ['jira_capacity_update_conflict', 502], ['jira_capacity_update_failed', 502], ['capacity_issue_mismatch', 409], ['capacity_issue_not_found', 404]]) {
        await mountPushHarness(page);
        index = 0;
        await (await hoverPush(page)).click();
        await settlePush(page, index, 'reject', { status, code });
        const button = await hoverPush(page);
        await expect(button, code).toHaveAttribute('data-push-state', 'failed');
        await expect(pushReadout(page), code).toHaveText(knownCopy[code]);
        const target = code === 'capacity_issue_mismatch' || code === 'capacity_issue_not_found';
        if (target) await expect(button, `${code}: no push to a blocked target`).toHaveAttribute('aria-disabled', 'true');
        else await expect(button, code).not.toHaveAttribute('aria-disabled', 'true');
        await pointerClick(page, button);
        expect((await pushRequests(page)).length, `${code}: retry only when the target is still writable`).toBe(target ? 1 : 2);
        expect(await page.evaluate(() => window.__events), code).toEqual([['capacity_reconcile_push', 'failure']]);
    }
});

test('a 401 sends no further request, keeps no failed state and emits no push event', async ({ page }) => {
    await mountPushHarness(page);
    await (await hoverPush(page)).click();
    await settlePush(page, 0, 'reject', { status: 401, code: 'auth_required', name: 'AuthenticationRequiredError' });
    const button = await hoverPush(page);
    await expect(button).not.toHaveAttribute('data-push-state', /.+/);
    await expect(pushReadout(page)).toHaveText('Apply 14 SP to Jira (ticket 20 SP)');
    await page.waitForTimeout(200);
    expect((await pushRequests(page)).length, 'no replay').toBe(1);
    expect(await page.evaluate(() => window.__events)).toEqual([]);
});

test('editor invalid targets, config suppression and a missing mutation right offer no push; an open editor hides it', async ({ page }) => {
    for (const code of ['capacity_issue_mismatch', 'capacity_config_missing']) {
        await mountPushHarness(page);
        const card = pushCard(page, 'team-a');
        await card.hover();
        await card.getByRole('button', { name: 'Edit Alpha Team capacity' }).click();
        await expect(card.getByRole('button', { name: /^Apply / }), 'an open editor hides the push').toHaveCount(0);
        await card.getByRole('spinbutton', { name: 'Alpha Team Jira total planned capacity' }).fill('21');
        await card.getByRole('spinbutton', { name: 'Alpha Team Jira total planned capacity' }).press('Enter');
        await settlePush(page, 0, 'reject', { status: 409, code });
        await card.getByRole('button', { name: 'Cancel Alpha Team capacity edit' }).click();
        await page.mouse.move(5, 700);
        await card.hover();
        await expect(card.getByRole('button', { name: /^Apply / }), code).toHaveCount(0);
        if (code === 'capacity_config_missing') await expect(pushCard(page, 'team-c').getByRole('button', { name: /^Apply / }), `${code} suppresses every Team`).toHaveCount(0);
    }
    await mountPushHarness(page);
    await page.evaluate(() => window.__setProps({ canEditCapacity: false }));
    await pushCard(page, 'team-a').hover();
    await expect(pushCard(page, 'team-a').getByRole('button', { name: /^Apply / }), 'no mutation right').toHaveCount(0);
    expect(await pushRequests(page)).toEqual([]);
});

test('one abort controller per Team: two pushes overlap, closing another editor keeps the freshness hold, and a scope change aborts both without retargeting', async ({ page }) => {
    await mountPushHarness(page);
    await (await hoverPush(page)).click();
    await (await hoverPush(page, 'team-c', 'Gamma Team')).click();
    expect((await pushRequests(page)).map(call => call.issueKey)).toEqual(['CAP-1', 'CAP-3']);
    expect(await page.evaluate(() => window.__holds.at(-1))).toBe(true);
    // Beta's editor opens and closes while both pushes are in flight: the hold stays.
    await pushCard(page, 'team-b').hover();
    await pushCard(page, 'team-b').getByRole('button', { name: 'Edit Beta Team capacity' }).click();
    await pushCard(page, 'team-b').getByRole('button', { name: 'Cancel Beta Team capacity edit' }).click();
    expect(await page.evaluate(() => window.__holds.at(-1)), 'closing an editor mid-push keeps the hold').toBe(true);
    await settlePush(page, 0, 'resolve', { issueKey: 'CAP-1', capacity: 14, result: 'success' });
    await expect(pushCard(page, 'team-a')).not.toHaveAttribute('data-capacity-attention', 'mismatch');
    expect(await page.evaluate(() => window.__holds.at(-1)), 'one push still open').toBe(true);
    await page.evaluate(() => window.__setProps({ scopeSignature: 'scope-2' }));
    await expect.poll(async () => (await pushRequests(page))[1].aborted).toBe(true);
    expect(await page.evaluate(() => window.__holds.at(-1)), 'released once nothing is open').toBe(false);
    expect((await pushRequests(page)).length, 'never retargeted').toBe(2);
});

test('unmounting with a push in flight and another Team\'s editor open leaves the freshness hold released', async ({ page }) => {
    await mountPushHarness(page);
    await (await hoverPush(page)).click();
    await pushCard(page, 'team-b').hover();
    await pushCard(page, 'team-b').getByRole('button', { name: 'Edit Beta Team capacity' }).click();
    await expect(pushCard(page, 'team-b').locator('.team-capacity-editor')).toHaveCount(1);
    expect(await page.evaluate(() => window.__holds.at(-1))).toBe(true);
    await page.evaluate(() => window.__unmount());
    await page.waitForTimeout(100);
    expect(await page.evaluate(() => window.__holds.at(-1)), 'the last hold after unmount').toBe(false);
});

test('with → hovered only its readout shows: the card\'s own value tooltip is suppressed for every rail control', async ({ page }) => {
    await mountPushHarness(page);
    const card = pushCard(page, 'team-a');
    const cardTooltip = () => card.evaluate(node => getComputedStyle(node, '::after').content);
    await page.mouse.move(5, 700);
    await card.locator('.microbar').hover();
    expect(await cardTooltip(), 'the card tooltip still shows on the card itself').not.toBe('none');
    await hoverPush(page);
    await expect(pushReadout(page)).toHaveCount(1);
    expect(await cardTooltip()).toBe('none');
    for (const name of ['Edit Alpha Team capacity', 'Open Alpha Team capacity ticket in Jira']) {
        await card.getByRole(name.startsWith('Open') ? 'link' : 'button', { name }).hover();
        expect(await cardTooltip(), name).toBe('none');
    }
});

test('after a conflict the card scales Jira\'s value by the card\'s capacity multiplier, also when the read ticket was 0', async ({ page }) => {
    await mountPushHarness(page);
    await page.evaluate(() => window.__patchEntry('team-c', { capacityTargetCapacity: 0, rawCapacity: 0, teamCapacity: 0, capacityMultiplier: 0.5 }));
    await expect(pushCard(page, 'team-c').locator('.microbar-meta')).toContainText('Cap 0.0');
    await (await hoverPush(page, 'team-c', 'Gamma Team')).click();
    expect((await pushRequests(page))[0].payload).toMatchObject({ expectedCapacity: 0, capacity: 5 });
    await settlePush(page, 0, 'reject', { status: 409, code: 'capacity_conflict', currentCapacity: 10 });
    await expect(pushCard(page, 'team-c').locator('.microbar-meta')).toContainText('Cap 5.0');
    // A changed read value (any other path) drops the display override at once.
    await page.evaluate(() => window.__patchEntry('team-c', { capacityTargetCapacity: 12, rawCapacity: 12, teamCapacity: 6 }));
    await expect(pushCard(page, 'team-c').locator('.microbar-meta')).toContainText('Cap 6.0');
    await hoverPush(page, 'team-c', 'Gamma Team');
    await expect(pushReadout(page)).toHaveText('Apply 5 SP to Jira (ticket 12 SP)');
});

// A Story Points edit moves the planned effort, the Team cards and the Project split when it is typed; the Jira write settles
// afterwards, and a refusal puts the base value back.
for (const delivery of [false, true]) test(`${delivery ? 'DELIVERY' : 'Legacy'}: a Planning Story Points edit updates the overview before Jira answers and reverts when Jira refuses`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const fixture = await installCapacityFixture(page, { delivery });
    fixture.state.stories = fixture.state.stories.map((item, index) => ({ ...item, id: String(9001 + index) }));
    fixture.state.nextStories = fixture.state.nextStories.map((item, index) => ({ ...item, id: String(9001 + index) }));
    await stubGroupReview(page);
    let answer;
    const gates = [];
    await page.route('**/api/issues/PLAN-ALPHA/editable-fields?*', route => json(route, { editable: true, currentValue: 8, mappingRevision: 'synthetic', baseUpdated: 'synthetic' }));
    await page.route('**/api/issues/PLAN-ALPHA/field', route => new Promise(resolve => gates.push(() => resolve(answer(route)))));
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });
    await showCapacityDetails(page);
    await page.getByRole('radio', { name: delivery ? 'Epics' : 'Stories', exact: true }).click();
    for (const key of ['PLAN-ALPHA', 'PLAN-BETA', 'PLAN-GAMMA']) await page.getByRole('checkbox', { name: `Select ${key}`, exact: true }).click();
    const panel = page.locator('.planning-panel');
    const alpha = page.locator('.team-stat-card', { hasText: 'Alpha' });
    await expect(panel).toContainText(/3 planned (stories|epics) · 14\.0 SP/);
    await expect(alpha).toContainText('8.0 SP');
    await expect(panel.locator('.project-bar-graph')).toContainText('14.0 SP');

    const points = page.locator('tbody tr[data-issue-key="PLAN-ALPHA"]').getByRole('textbox', { name: 'Story Points', exact: true });
    await points.click();
    await points.fill('2');
    await points.press('Enter');
    // Jira has not answered: the write is still open.
    await expect.poll(() => gates.length).toBe(1);
    await expect(panel).toContainText(/3 planned (stories|epics) · 8\.0 SP/);
    await expect(alpha).toContainText('2.0 SP');
    await expect(panel.locator('.project-bar-graph')).toContainText('8.0 SP');
    await expect(panel.locator('.capacity-bar-graph .capacity-bar-fill-label')).toContainText('8.0 SP');
    // A reload that resolves while the write is open reads Jira's old 8 and must not take the typed 2 away.
    const reads = () => fixture.calls.filter(call => call.pathname === '/api/tasks-with-team-name').length;
    const readsBefore = reads();
    await page.getByRole('button', { name: 'Refresh tasks and sprints from Jira' }).click();
    await expect.poll(reads).toBeGreaterThan(readsBefore);
    await page.waitForLoadState('networkidle');
    await expect(panel).toContainText(/3 planned (stories|epics) · 8\.0 SP/);
    await expect(alpha).toContainText('2.0 SP');
    answer = route => json(route, { value: 2, result: 'updated', mappingRevision: 'synthetic' });
    gates[0]();
    await expect(points).toHaveValue('2');
    await expect(panel).toContainText(/3 planned (stories|epics) · 8\.0 SP/);

    // A refused second edit shows 5 until Jira answers, then returns to the value Jira holds.
    await page.route('**/api/issues/PLAN-ALPHA/editable-fields?*', route => json(route, { editable: true, currentValue: 2, mappingRevision: 'synthetic', baseUpdated: 'synthetic' }));
    await points.click();
    await points.fill('5');
    await points.press('Enter');
    await expect.poll(() => gates.length).toBe(2);
    await expect(panel).toContainText(/3 planned (stories|epics) · 11\.0 SP/);
    answer = route => json(route, { error: 'jira_field_rejected' }, 422);
    gates[1]();
    await expect(panel).toContainText(/3 planned (stories|epics) · 8\.0 SP/);
    await expect(alpha).toContainText('2.0 SP');
});

// A Jira capacity save moves the Team card and the total when it is submitted; the write settles afterwards, and a refusal
// puts back the value Jira holds (the conflict's current value, or the value the ticket was read with).
for (const delivery of [false, true]) test(`${delivery ? 'DELIVERY' : 'Legacy'}: a Team capacity save updates the overview before Jira answers and reverts when Jira refuses`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const fixture = await installCapacityFixture(page, { delivery, patchResponse: () => gate });
    fixture.state.stories = fixture.state.stories.map((item, index) => ({ ...item, id: String(9001 + index) }));
    fixture.state.nextStories = fixture.state.nextStories.map((item, index) => ({ ...item, id: String(9001 + index) }));
    await stubGroupReview(page);
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });
    await showCapacityDetails(page);
    await page.getByRole('radio', { name: delivery ? 'Epics' : 'Stories', exact: true }).click();
    for (const key of ['PLAN-ALPHA', 'PLAN-BETA', 'PLAN-GAMMA']) await page.getByRole('checkbox', { name: `Select ${key}`, exact: true }).click();
    const panel = page.locator('.planning-panel');
    const alpha = page.locator('.team-stat-card', { hasText: 'Alpha' });
    const total = panel.locator('.capacity-bar-marker.teamcap .capacity-bar-marker-label');
    await expect(total).toContainText('Capacity5.5 SP');

    await alpha.hover();
    await alpha.getByRole('button', { name: 'Edit Alpha capacity' }).click();
    const input = alpha.getByRole('spinbutton', { name: 'Alpha Jira total planned capacity' });
    await input.fill('10.5');
    await input.press('Enter');
    // Jira has not answered: the PATCH is still open.
    await expect.poll(() => capacityCalls(fixture.calls, 'PATCH').length).toBe(1);
    await expect(alpha.locator('.microbar-meta')).toContainText('Cap 10.5');
    await expect(total).toContainText('Capacity10.5 SP');
    await expect(panel.locator('.capacity-bar-fill-label').first()).toContainText('14.0 SP');

    // A capacity read that resolves while the PATCH is open still reads Jira's old 5.5 and must not take the typed number away.
    const capacityReads = () => capacityCalls(fixture.calls, 'GET').length;
    const readsBefore = capacityReads();
    await panel.getByRole('button', { name: 'Refresh capacity' }).click();
    await expect.poll(capacityReads).toBeGreaterThan(readsBefore);
    await page.waitForLoadState('networkidle');
    await expect(alpha.locator('.microbar-meta')).toContainText('Cap 10.5');
    await expect(total).toContainText('Capacity10.5 SP');

    // Jira refuses with a newer value: the total returns to what Jira holds, and the draft stays.
    fixture.state.patchStatus = 409;
    fixture.state.patchResponse = { error: 'capacity_conflict', currentCapacity: 7 };
    release({ error: 'capacity_conflict', currentCapacity: 7 });
    await expect(alpha.getByRole('status')).toContainText('Capacity changed in Jira to 7');
    await expect(alpha.locator('.microbar-meta')).toContainText('Cap 7.0');
    await expect(total).toContainText('Capacity7.0 SP');
    await expect(input).toHaveValue('10.5');
});

test('a refused save on a blank Jira ticket removes the shown capacity again', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const fixture = await installCapacityFixture(page, { patchResponse: () => gate });
    fixture.state.stories = fixture.state.stories.map((item, index) => ({ ...item, id: String(9001 + index) }));
    fixture.state.nextStories = fixture.state.nextStories.map((item, index) => ({ ...item, id: String(9001 + index) }));
    await stubGroupReview(page);
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });
    await showCapacityDetails(page);
    await page.getByRole('radio', { name: 'Stories', exact: true }).click();
    for (const key of ['PLAN-ALPHA', 'PLAN-BETA', 'PLAN-GAMMA']) await page.getByRole('checkbox', { name: `Select ${key}`, exact: true }).click();
    const panel = page.locator('.planning-panel');
    const gamma = page.locator('.team-stat-card', { hasText: 'Gamma' });
    const total = panel.locator('.capacity-bar-marker.teamcap .capacity-bar-marker-label');
    await expect(total).toContainText('Capacity5.5 SP');
    await expect(gamma.locator('.microbar-meta')).not.toContainText('Cap ');

    await gamma.hover();
    await gamma.getByRole('button', { name: 'Edit Gamma capacity' }).click();
    const input = gamma.getByRole('spinbutton', { name: 'Gamma Jira total planned capacity' });
    await input.fill('4');
    await input.press('Enter');
    await expect.poll(() => capacityCalls(fixture.calls, 'PATCH').length).toBe(1);
    await expect(gamma.locator('.microbar-meta')).toContainText('Cap 4.0');
    await expect(total).toContainText('Capacity9.5 SP');

    fixture.state.patchStatus = 500;
    release({ error: 'jira_capacity_update_failed' });
    await expect(total).toContainText('Capacity5.5 SP');
    await expect(gamma.locator('.microbar-meta')).not.toContainText('Cap 4.0');
});
