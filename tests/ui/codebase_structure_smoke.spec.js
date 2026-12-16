const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('./fixture_bundles');
const { test, expect } = require('@playwright/test');
const { buildRuntimeProbeBundle, readAppRenderCount, buildEngScopeProbeBundle } = require('./runtime_probe_helpers');
const { installDashboardShell } = require('./epm_view_fixture');
const { captureDomParity } = require('./dom_parity_helpers');
const { createPlanningReviewMock } = require('./planning_review_mock');

const repoRoot = path.join(__dirname, '..', '..');
const screenshotDir = path.join(repoRoot, 'test-results', 'codebase-structure-smoke');
const capacityArtifactDir = path.join(repoRoot, '.superpowers', 'sdd', 'EXEC-planning-capacity-editing', 'task-8-artifacts');
const headerDropdownAfterDir = path.join(repoRoot, 'tmp', 'shared-header-dropdown-width-contract', 'after');
const appBaseUrl = process.env.JEP_TEST_BASE_URL || 'http://127.0.0.1:5050';
const selectedSprintId = 34625;
const selectedSprintName = '2026Q2 Sprint 42';
const longSprintId = 34626;
const longSprintName = '2026Q3 Sprint 43 — International Platform Reliability and Migration';
const headerLongSprintEastName = '2026Q3 Sprint 43 — International Platform Reliability and Migration — East';
const headerLongSprintWestName = '2026Q3 Sprint 44 — International Platform Reliability and Migration — West';
const groupTeamIds = ['team-alpha', 'team-beta'];
let dashboardJs;
let runtimeProbeBundle;
let statsUtils;

// Shape baselines compare populated GA4 fields; the dedicated analytics suite
// verifies raw undefined/null clearing entries and persistent DLV isolation.
function populatedAnalyticsEvent(entry) {
    return Object.fromEntries(Object.entries(entry).filter(([key, value]) =>
        value !== undefined && !(key === 'ga4_user_id' && value === null)));
}

// Reuse the app's single Project Track color source in assertions. statsUtils.js is ESM
// (and pulls in ESM deps), so bundle it to a self-contained CJS module with the same
// esbuild the shell bundle uses, then eval it — this proves the phase chart uses
// resolveProjectTrackColor's output rather than a hardcoded hex duplicated in the test.
function loadStatsUtils() {
    const result = esbuild.buildSync({
        entryPoints: [path.join(repoRoot, 'frontend', 'src', 'stats', 'statsUtils.js')],
        bundle: true,
        write: false,
        format: 'cjs',
    });
    const moduleShim = { exports: {} };
    new Function('module', 'exports', result.outputFiles[0].text)(moduleShim, moduleShim.exports);
    return moduleShim.exports;
}

function resolveProjectTrackColorFromSource(track) {
    return statsUtils.resolveProjectTrackColor(track);
}

const epmConfig = {
    version: 2,
    labelPrefix: 'rnd_project_',
    scope: { rootGoalKey: 'ROOT-100', subGoalKey: 'CHILD-200' },
    issueTypes: { initiative: ['Initiative'], epic: ['Epic'], leaf: ['Story', 'Task'] },
    projects: {
        'active-1': { id: 'active-1', homeProjectId: 'active-1', name: 'Active Project', label: 'rnd_project_active' },
        'backlog-1': { id: 'backlog-1', homeProjectId: 'backlog-1', name: 'Backlog Project', label: 'rnd_project_backlog' },
        'archived-1': { id: 'archived-1', homeProjectId: 'archived-1', name: 'Archived Project', label: 'rnd_project_archived' },
    },
};

test.beforeAll(() => {
    fs.mkdirSync(screenshotDir, { recursive: true });
    fs.mkdirSync(capacityArtifactDir, { recursive: true });
    const result = esbuild.buildSync({
        entryPoints: [path.join(repoRoot, 'frontend', 'src', 'dashboard.jsx')],
        bundle: true,
        write: false,
        format: 'iife',
        loader: { '.css': 'empty' },
        define: { 'process.env.NODE_ENV': '"test"' },
    });
    dashboardJs = result.outputFiles[0].text;
    statsUtils = loadStatsUtils();
    if (process.env.JEP_RUNTIME_PROBE === '1') runtimeProbeBundle = buildRuntimeProbeBundle();
});

function epmProject(tab, index = 1) {
    const suffix = index === 1 ? '' : ` ${index}`;
    return {
        id: `${tab}-${index}`,
        homeProjectId: `${tab}-${index}`,
        name: `${tab[0].toUpperCase()}${tab.slice(1)} Project${suffix}`,
        displayName: `${tab[0].toUpperCase()}${tab.slice(1)} Project${suffix}`,
        label: `rnd_project_${tab}_${index}`,
        stateValue: tab === 'archived' ? 'DONE' : tab === 'backlog' ? 'PAUSED' : 'ON_TRACK',
        stateLabel: tab === 'archived' ? 'Done' : tab === 'backlog' ? 'Paused' : 'On track',
        tabBucket: tab,
        latestUpdateDate: '2026-04-29',
        latestUpdateSnippet: `${tab} project${suffix} update`,
        homeUrl: `https://home.atlassian.com/project/${tab}-${index}`,
        resolvedLinkage: { labels: [`rnd_project_${tab}_${index}`], epicKeys: [] },
        matchState: 'home-linked',
    };
}

function makeEngTask(project, index) {
    const prefix = project === 'product' ? 'PROD' : 'TECH';
    const epicKey = `${prefix}-EPIC`;
    const teamId = index % 2 === 0 ? 'team-alpha' : 'team-beta';
    const teamName = teamId === 'team-alpha' ? 'Alpha Team' : 'Beta Team';
    return {
        id: `${prefix}-${index}`,
        key: `${prefix}-${index}`,
        fields: {
            summary: `${project} sprint story ${index}`,
            status: { name: index % 5 === 0 ? 'In Progress' : 'To Do' },
            priority: { name: index % 3 === 0 ? 'High' : 'Major' },
            issuetype: { name: 'Story' },
            assignee: { displayName: `${teamName} Owner` },
            customfield_10004: 1,
            epicKey,
            parentSummary: `${project} delivery epic`,
            projectKey: prefix,
            teamId,
            teamName,
            sprint: [{ id: selectedSprintId, name: selectedSprintName, state: 'active' }],
        },
    };
}

function makeEpic(project) {
    const prefix = project === 'product' ? 'PROD' : 'TECH';
    return {
        key: `${prefix}-EPIC`,
        summary: `${project} delivery epic`,
        status: { name: 'In Progress' },
        assignee: { displayName: `${project} lead` },
        teamId: project === 'product' ? 'team-alpha' : 'team-beta',
        teamName: project === 'product' ? 'Alpha Team' : 'Beta Team',
        labels: [project === 'product' ? 'alpha_label' : 'beta_label'],
        sprint: [{ id: selectedSprintId, name: selectedSprintName, state: 'active' }],
    };
}

function makeOpenCohortEpic(index) {
    const projectKey = index % 2 === 0 ? 'PROD' : 'TECH';
    const day = String((index % 28) + 1).padStart(2, '0');
    return {
        key: `${projectKey}-OPEN-${index + 1}`,
        summary: `Open cohort epic ${index + 1}`,
        projectKey,
        status: 'open',
        jiraStatus: 'In Progress',
        createdDate: `2026-01-${day}`,
        terminalDate: null,
        leadTimeDays: null,
        assignee: { id: `${projectKey.toLowerCase()}-lead`, name: `${projectKey} Lead` },
    };
}

// A closed Epic for the Closed and Last N modes: terminal day `index` days into 2026, created a year earlier.
function makeClosedCohortEpic(index, { status = 'done', project = index % 2 === 0 ? 'PROD' : 'TECH', created = '2025-01-15', terminal = new Date(Date.UTC(2026, 0, 1 + index)).toISOString().slice(0, 10) } = {}) {
    return {
        key: `${project}-CLOSED-${index + 1}`,
        summary: `Closed cohort epic ${index + 1}`,
        projectKey: project,
        status,
        jiraStatus: status === 'done' ? 'Done' : status === 'killed' ? 'Killed' : 'Incomplete',
        createdDate: created,
        terminalDate: terminal,
        leadTimeDays: 300 + index,
        assignee: { id: `${project.toLowerCase()}-lead`, name: `${project} Lead` },
    };
}

function makeCompletedCohortEpic(index) {
    const projectKey = index % 2 === 0 ? 'PROD' : 'TECH';
    const createdDay = String((index % 28) + 1).padStart(2, '0');
    const terminalDay = String((index % 28) + 1).padStart(2, '0');
    return {
        key: `${projectKey}-DONE-${index + 1}`,
        summary: `Completed cohort epic ${index + 1}`,
        projectKey,
        status: 'done',
        jiraStatus: 'Done',
        createdDate: `2026-01-${createdDay}`,
        terminalDate: `2026-04-${terminalDay}`,
        leadTimeDays: 90 + index,
        assignee: { id: `${projectKey.toLowerCase()}-lead`, name: `${projectKey} Lead` },
    };
}

function makeExcludedCapacityIssue({ key, epicKey, epicSummary, teamId, teamName, points, projectKey, epicProjectTrack, epicAssignee, epicStatus, status = 'To Do' }) {
    return {
        id: key,
        key,
        fields: {
            summary: `${key} excluded capacity source story`,
            status: { name: status },
            priority: { name: 'Major' },
            issuetype: { name: 'Story' },
            assignee: { displayName: `${teamName} Owner` },
            customfield_10004: points,
            epicKey,
            epicSummary,
            epicProjectTrack: epicProjectTrack || null,
            epicAssignee: epicAssignee ? { displayName: epicAssignee } : null,
            epicStatus: epicStatus || null,
            parentSummary: epicSummary,
            projectKey,
            teamId,
            teamName,
            customfield_10101: [{ id: selectedSprintId, name: selectedSprintName }],
        },
    };
}

const productTasks = Array.from({ length: 12 }, (_, index) => makeEngTask('product', index + 1));
const techTasks = Array.from({ length: 12 }, (_, index) => makeEngTask('tech', index + 1));
const expectedStatsIssueKeys = [...productTasks, ...techTasks].map(task => task.key).sort();
const productEpic = makeEpic('product');
const techEpic = makeEpic('tech');
const excludedCapacitySourceIssues = [
    makeExcludedCapacityIssue({
        key: 'BAU-1',
        epicKey: 'BAU-EPIC',
        epicSummary: 'BAU Intake',
        teamId: 'team-alpha',
        teamName: 'Alpha Team',
        points: 2,
        projectKey: 'PROD',
        epicProjectTrack: 'Flexible',
        epicAssignee: 'Sam BAU',
    }),
    makeExcludedCapacityIssue({
        key: 'TECH-SHARE-1',
        epicKey: 'TECH-EPIC',
        epicSummary: 'Tech delivery epic',
        teamId: 'team-alpha',
        teamName: 'Alpha Team',
        points: 3,
        projectKey: 'TECH',
        epicProjectTrack: 'Committed',
        epicAssignee: 'Tom Tech',
    }),
    makeExcludedCapacityIssue({
        key: 'PROD-SHARE-1',
        epicKey: 'PROD-EPIC',
        epicSummary: 'Product delivery epic',
        teamId: 'team-alpha',
        teamName: 'Alpha Team',
        points: 5,
        projectKey: 'PROD',
        epicProjectTrack: 'Committed',
        epicAssignee: 'Pat Product',
    }),
    makeExcludedCapacityIssue({
        key: 'BAU-2',
        epicKey: 'BAU-EPIC',
        epicSummary: 'BAU Intake',
        teamId: 'team-beta',
        teamName: 'Beta Team',
        points: 1,
        projectKey: 'PROD',
        epicProjectTrack: 'Flexible',
        epicAssignee: 'Sam BAU',
    }),
    makeExcludedCapacityIssue({
        key: 'TECH-SHARE-2',
        epicKey: 'TECH-EPIC',
        epicSummary: 'Tech delivery epic',
        teamId: 'team-beta',
        teamName: 'Beta Team',
        points: 1,
        projectKey: 'TECH',
        epicProjectTrack: 'Committed',
        epicAssignee: 'Tom Tech',
    }),
    makeExcludedCapacityIssue({
        key: 'PROD-SHARE-2',
        epicKey: 'PROD-EPIC',
        epicSummary: 'Product delivery epic',
        teamId: 'team-beta',
        teamName: 'Beta Team',
        points: 8,
        projectKey: 'PROD',
        epicProjectTrack: 'Committed',
        epicAssignee: 'Pat Product',
    }),
];
const scenarioTeams = Array.from({ length: 14 }, (_, index) => (
    index === 0 ? 'Alpha Team' : index === 1 ? 'Beta Team' : `Scenario Team ${index + 1}`
));

function makeEpmStory(tab, index, epicKey, projectIndex = 1) {
    const suffix = projectIndex === 1 ? '' : `-${projectIndex}`;
    return {
        key: `${tab.toUpperCase()}${suffix}-STORY-${index}`,
        summary: `${tab} portfolio story ${index}`,
        issueType: 'Story',
        status: index % 3 === 0 ? 'In Progress' : 'To Do',
        priority: 'Major',
        storyPoints: 1,
        assignee: 'Portfolio Owner',
        teamId: 'team-alpha',
        teamName: 'Alpha Team',
        parentKey: epicKey,
    };
}

function epmRollup(tab, projectIndex = 1) {
    if (tab === 'archived') {
        return { metadataOnly: true };
    }
    const suffix = projectIndex === 1 ? '' : `-${projectIndex}`;
    const epicKey = `${tab.toUpperCase()}${suffix}-EPIC`;
    return {
        metadataOnly: false,
        emptyRollup: false,
        truncated: false,
        truncatedQueries: [],
        initiatives: {},
        rootEpics: {
            [epicKey]: {
                issue: {
                    key: epicKey,
                    summary: `${tab} portfolio epic`,
                    issueType: 'Epic',
                    status: 'In Progress',
                    assignee: 'Portfolio Lead',
                    teamId: 'team-alpha',
                    teamName: 'Alpha Team',
                },
                stories: Array.from({ length: 10 }, (_, index) => makeEpmStory(tab, index + 1, epicKey, projectIndex)),
            },
        },
        orphanStories: [],
    };
}

function scenarioPayload() {
    return {
        jira_base_url: 'https://jira.example',
        config: {
            start_date: '2026-04-01',
            quarter_end_date: '2026-06-30',
        },
        sprintBoundaries: {
            previous: { startDate: '2026-03-18' },
            selected: { startDate: '2026-04-01', endDate: '2026-04-15' },
            next: { endDate: '2026-04-29' },
        },
        summary: {
            late_items: [],
            critical_path: ['PROD-1'],
            unschedulable: [],
            bottleneck_lanes: [],
        },
        dependencies: [],
        capacity_by_team: Object.fromEntries(scenarioTeams.map((team, index) => [
            team,
            { size: 2 + (index % 3), devLead: `${team} Lead` },
        ])),
        issues: [
            {
                key: 'PROD-1',
                summary: 'Build product scenario path',
                epicKey: 'PROD-EPIC',
                epicSummary: 'Product delivery epic',
                team: 'Alpha Team',
                assignee: 'Alpha Owner',
                sp: 3,
                start: '2026-04-02',
                end: '2026-04-07',
            },
            {
                key: 'TECH-1',
                summary: 'Build tech scenario path',
                epicKey: 'TECH-EPIC',
                epicSummary: 'Tech delivery epic',
                team: 'Beta Team',
                assignee: 'Beta Owner',
                sp: 2,
                start: '2026-04-08',
                end: '2026-04-11',
            },
            ...scenarioTeams.slice(2).map((team, index) => ({
                key: `SCEN-${index + 1}`,
                summary: `Build scenario smoke lane ${index + 1}`,
                epicKey: 'PROD-EPIC',
                epicSummary: 'Product delivery epic',
                team,
                assignee: `${team} Owner`,
                sp: 1,
                start: '2026-04-08',
                end: '2026-04-11',
            })),
        ],
    };
}

function summarizeCalls(calls) {
    return calls.reduce((acc, call) => {
        const key = `${call.method} ${call.pathname}`;
        acc[key] = (acc[key] || 0) + 1;
        return acc;
    }, {});
}

function createDeferred() {
    let resolve;
    const promise = new Promise((done) => {
        resolve = done;
    });
    return { promise, resolve };
}

function callsFor(calls, pathname, method = 'GET') {
    return calls.filter(call => call.method === method && call.pathname === pathname);
}

function isTaskListRequest(call) {
    return call.pathname === '/api/tasks-with-team-name' && !call.params.purpose;
}

function isTaskListOrAlertsRequest(call) {
    return call.pathname === '/api/tasks-with-team-name'
        && (!call.params.purpose || call.params.purpose === 'alerts');
}

// Independent ordinal check (not the app's own compareQuarterLabels) so the test does not
// share a bug with the implementation it is verifying.
function quarterLabelOrdinal(label) {
    const match = String(label || '').match(/^(\d{4})Q([1-4])$/);
    return match ? (Number(match[1]) * 4) + Number(match[2]) : null;
}

function requestBody(request) {
    const postData = request.postData();
    if (!postData) return null;
    try {
        return JSON.parse(postData);
    } catch (err) {
        return postData;
    }
}

async function waitForCallCount(calls, predicate, expected, timeout = 7000) {
    await expect.poll(
        () => calls.filter(predicate).length,
        { timeout }
    ).toBe(expected);
}

async function waitForVisualSettled(page) {
    await page.evaluate(async () => {
        await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
        const waitForAnimations = async () => {
            const animations = document.getAnimations({ subtree: true });
            if (animations.length === 0) return;
            await Promise.race([
                Promise.all(animations.map(animation => animation.finished.catch(() => undefined))),
                new Promise(resolve => window.setTimeout(resolve, 1200)),
            ]);
        };
        await waitForAnimations();
        await new Promise(requestAnimationFrame);
        await waitForAnimations();
    });
}

async function captureSmokeScreenshot(page, name) {
    await waitForVisualSettled(page);
    await page.screenshot({ path: `${screenshotDir}/${name}.png`, fullPage: true });
}

async function captureStatsParityScreenshots(page, name) {
    const dir = process.env.JEP_STATS_SCREENSHOT_DIR;
    if (!dir) return;
    fs.mkdirSync(dir, { recursive: true });
    const originalViewport = page.viewportSize();
    for (const width of [1280]) {
        const destination = path.join(dir, `${name}-${width}.png`);
        if (fs.existsSync(destination)) throw new Error(`Duplicate Statistics screenshot: ${destination}`);
        await page.setViewportSize({ width, height: 760 });
        await waitForVisualSettled(page);
        await page.screenshot({ path: destination, fullPage: true });
    }
    await page.setViewportSize(originalViewport);
    await waitForVisualSettled(page);
}

async function captureCapacitySmokeScreenshot(page, name) {
    await waitForVisualSettled(page);
    await page.screenshot({ path: `${capacityArtifactDir}/${name}.png`, fullPage: true });
}

async function readHeaderDropdownGeometry(dropdown, kind) {
    return dropdown.evaluate((root, dropdownKind) => {
        const toggle = root.querySelector(`.${dropdownKind}-dropdown-toggle`);
        const panel = root.querySelector(`.${dropdownKind}-dropdown-panel`);
        const input = toggle?.querySelector('input');
        const caret = toggle?.querySelector('svg');
        const rect = (node) => node?.getBoundingClientRect();
        const rootRect = rect(root);
        const toggleRect = rect(toggle);
        const panelRect = rect(panel);
        const inputRect = rect(input);
        const caretRect = rect(caret);
        const ownsPanelHit = (x, y) => {
            const hit = document.elementFromPoint(x, y);
            return Boolean(hit && panel?.contains(hit));
        };
        return {
            hasToggle: Boolean(toggle), hasPanel: Boolean(panel), hasInput: Boolean(input), hasCaret: Boolean(caret),
            rootWidth: rootRect?.width, rootLeft: rootRect?.left, rootRight: rootRect?.right,
            toggleWidth: toggleRect?.width, toggleLeft: toggleRect?.left, toggleRight: toggleRect?.right, toggleBottom: toggleRect?.bottom,
            panelWidth: panelRect?.width, panelLeft: panelRect?.left, panelRight: panelRect?.right, panelTop: panelRect?.top,
            inputWidth: inputRect?.width, inputLeft: inputRect?.left, inputRight: inputRect?.right,
            caretWidth: caretRect?.width, caretLeft: caretRect?.left, caretRight: caretRect?.right,
            inputCaretGap: inputRect && caretRect ? caretRect.left - inputRect.right : undefined,
            panelWithinViewport: Boolean(panelRect) && panelRect.left >= 0 && panelRect.right <= document.documentElement.clientWidth + 1,
            panelLeftHitOwned: Boolean(panelRect) && ownsPanelHit(panelRect.left + 2, panelRect.top + 2),
            panelRightHitOwned: Boolean(panelRect) && ownsPanelHit(panelRect.right - 2, panelRect.top + 2),
        };
    }, kind);
}

// `rightAnchored` is the compact sticky Teams panel: 16-18rem wide, right edge on the trigger's, so it extends left past it.
function expectOpenHeaderDropdownGeometry(geometry, closedWidth, { rightAnchored = false } = {}) {
    expect(geometry.hasToggle).toBe(true);
    expect(geometry.hasPanel).toBe(true);
    expect(geometry.hasInput).toBe(true);
    expect(geometry.hasCaret).toBe(true);
    expect(geometry.toggleWidth).toBeGreaterThan(0);
    expect(geometry.panelWidth).toBeGreaterThan(0);
    expect(geometry.inputWidth).toBeGreaterThan(0);
    expect(geometry.caretWidth).toBeGreaterThan(0);
    expect(Math.abs(geometry.rootWidth - closedWidth)).toBeLessThanOrEqual(1);
    expect(Math.abs(geometry.toggleWidth - geometry.rootWidth)).toBeLessThanOrEqual(1);
    if (rightAnchored) {
        expect(geometry.panelWidth).toBeGreaterThanOrEqual(256 - 1);
        expect(geometry.panelWidth).toBeLessThanOrEqual(288 + 1);
        expect(geometry.panelLeft).toBeLessThanOrEqual(geometry.rootLeft + 1);
    } else {
        expect(Math.abs(geometry.panelWidth - geometry.rootWidth)).toBeLessThanOrEqual(1);
        expect(Math.abs(geometry.panelLeft - geometry.rootLeft)).toBeLessThanOrEqual(1);
    }
    expect(Math.abs(geometry.toggleLeft - geometry.rootLeft)).toBeLessThanOrEqual(1);
    expect(Math.abs(geometry.toggleRight - geometry.rootRight)).toBeLessThanOrEqual(1);
    expect(Math.abs(geometry.panelRight - geometry.rootRight)).toBeLessThanOrEqual(1);
    expect(geometry.inputLeft).toBeGreaterThanOrEqual(geometry.toggleLeft - 1);
    expect(geometry.inputRight).toBeLessThanOrEqual(geometry.toggleRight + 1);
    expect(geometry.inputCaretGap).toBeGreaterThanOrEqual(0);
    expect(geometry.caretRight).toBeLessThanOrEqual(geometry.toggleRight + 1);
    expect(geometry.panelTop).toBeGreaterThanOrEqual(geometry.toggleBottom - 1);
    expect(geometry.panelWithinViewport).toBe(true);
    expect(geometry.panelLeftHitOwned).toBe(true);
    expect(geometry.panelRightHitOwned).toBe(true);
}

async function readHeaderRowGeometry(filters) {
    return filters.evaluate((row) => {
        const rowRect = row.getBoundingClientRect();
        const visibleChildren = [...row.children].filter((child) => {
            const rect = child.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0;
        });
        const childEdges = visibleChildren.map((child) => {
            const rect = child.getBoundingClientRect();
            return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
        });
        const childLineTops = childEdges.map(edge => edge.top);
        const childLineBottoms = childEdges.map(edge => edge.bottom);
        const rowCount = childLineBottoms.reduce((lines, bottom) => (
            lines.some(lineBottom => Math.abs(lineBottom - bottom) <= 2) ? lines : [...lines, bottom]
        ), []).length;
        const textOverflowingChildren = [...row.querySelectorAll('*')].filter((node) => {
            const style = getComputedStyle(node);
            const hasText = Boolean(node.textContent?.trim()) && node.children.length === 0;
            return hasText
                && !node.closest('.eng-mode-control')
                && node.scrollWidth > node.clientWidth + 1
                && style.overflowX === 'visible';
        }).length;
        return {
            rowLeft: rowRect.left, rowRight: rowRect.right, rowTop: rowRect.top, rowBottom: rowRect.bottom,
            flexWrap: getComputedStyle(row).flexWrap,
            rowScrollWidth: row.scrollWidth, rowClientWidth: row.clientWidth,
            viewportWidth: document.documentElement.clientWidth,
            documentScrollWidth: document.documentElement.scrollWidth,
            rowCount,
            childEdges,
            childLineTops,
            childLineBottoms,
            textOverflowingChildren,
        };
    });
}

async function expectJiraExportMenu(page) {
    const trigger = page.getByRole('button', { name: 'Open Jira issue menu' }).first();
    await expect(trigger).toBeVisible();
    const iconBox = await trigger.locator('.jira-export-icon').boundingBox();
    expect(iconBox).not.toBeNull();
    expect(iconBox.width).toBeGreaterThanOrEqual(18);
    expect(iconBox.height).toBeGreaterThanOrEqual(17.9);
    await trigger.click();
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    await expect(page.getByRole('menuitem', { name: /Open epics/ })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: /Open stories/ })).toBeVisible();
    const layerState = await menu.evaluate((menuNode) => {
        const rect = menuNode.getBoundingClientRect();
        const points = [
            { x: rect.left + rect.width / 2, y: rect.top + 16 },
            { x: rect.left + 24, y: rect.top + 24 },
            { x: rect.right - 24, y: rect.top + 24 },
        ];
        return points.map((point) => {
            const topNode = document.elementFromPoint(point.x, point.y);
            return {
                point,
                topClass: topNode?.className || '',
                topText: topNode?.textContent || '',
                topIsMenu: Boolean(topNode?.closest?.('.jira-export-menu')),
            };
        });
    });
    expect(layerState.every(point => point.topIsMenu), JSON.stringify(layerState, null, 2)).toBe(true);
    await page.mouse.click(8, 8);
    await expect(menu).toHaveCount(0);
}

async function expectTeamDropdownAboveStatsPanel(page) {
    const control = page.locator('.view-selector .team-dropdown').first();
    const toggle = control.locator('.team-dropdown-toggle');
    await expect(toggle).toBeVisible();
    await toggle.click();
    const panel = control.locator('.team-dropdown-panel');
    await expect(panel).toBeVisible();
    const layerState = await panel.evaluate((panelNode) => {
        const rect = panelNode.getBoundingClientRect();
        const points = [
            { x: rect.left + rect.width / 2, y: rect.top + 18 },
            { x: rect.left + 24, y: rect.top + 36 },
            { x: rect.right - 24, y: rect.top + 36 },
        ];
        return points.map((point) => {
            const topNode = document.elementFromPoint(point.x, point.y);
            return {
                point,
                topClass: topNode?.className || '',
                topText: topNode?.textContent || '',
                topIsPanel: Boolean(topNode?.closest?.('.team-dropdown-panel')),
            };
        });
    });
    expect(layerState.every(point => point.topIsPanel), JSON.stringify(layerState, null, 2)).toBe(true);
    const overlapState = await panel.evaluate((panelNode) => {
        const statsPanel = document.querySelector('.stats-panel.open');
        const panelRect = panelNode.getBoundingClientRect();
        const statsRect = statsPanel?.getBoundingClientRect();
        if (!statsRect) return [{ skipped: true, reason: 'stats panel missing' }];
        const top = Math.max(panelRect.top, statsRect.top + 8);
        const bottom = Math.min(panelRect.bottom, statsRect.bottom - 8);
        if (bottom <= top) return [{ skipped: true, reason: 'no overlap' }];
        const y = top + ((bottom - top) / 2);
        const points = [
            { x: panelRect.left + panelRect.width / 2, y },
            { x: panelRect.left + 24, y },
            { x: panelRect.right - 24, y },
        ];
        return points.map((point) => {
            const topNode = document.elementFromPoint(point.x, point.y);
            return {
                point,
                topClass: topNode?.className || '',
                topText: topNode?.textContent || '',
                topIsPanel: Boolean(topNode?.closest?.('.team-dropdown-panel')),
            };
        });
    });
    expect(
        overlapState.every(point => point.skipped || point.topIsPanel),
        JSON.stringify(overlapState, null, 2)
    ).toBe(true);
    await page.mouse.click(8, 8);
}

async function expectEffortSplitReadoutTracksPointer(page) {
    const segment = page.locator('.effort-type-split-row', { hasText: 'Alpha Team' })
        .locator('.effort-type-split-segment.product')
        .first();
    await expect(segment).toBeVisible();
    const segmentBox = await segment.boundingBox();
    expect(segmentBox).not.toBeNull();
    const pointer = {
        x: segmentBox.x + segmentBox.width * 0.75,
        y: segmentBox.y + segmentBox.height / 2,
    };
    await page.mouse.move(pointer.x, pointer.y);
    const readout = page.locator('.effort-type-split-readout');
    await expect(readout).toBeVisible();
    const layout = await readout.evaluate((node, anchor) => {
        const rect = node.getBoundingClientRect();
        return {
            top: rect.top,
            bottom: rect.bottom,
            centerY: rect.top + rect.height / 2,
            width: rect.width,
            viewportHeight: window.innerHeight,
            distanceFromPointer: Math.abs((rect.top + rect.height / 2) - anchor.y),
        };
    }, pointer);
    expect(layout.top).toBeGreaterThanOrEqual(0);
    expect(layout.bottom).toBeLessThanOrEqual(layout.viewportHeight);
    expect(layout.width).toBeLessThanOrEqual(220);
    expect(layout.distanceFromPointer).toBeLessThanOrEqual(60);
}

async function expectLineChartReadoutStaysInsideStatsPanel(page) {
    const capture = page.locator('.excluded-capacity-line-hover-capture').first();
    await expect(capture).toBeVisible();
    await capture.scrollIntoViewIfNeeded();
    const captureBox = await capture.boundingBox();
    expect(captureBox).not.toBeNull();
    await page.mouse.move(captureBox.x + captureBox.width - 4, captureBox.y + captureBox.height / 2);
    const bubble = page.locator('.excluded-capacity-line-hover-bubble');
    await expect(bubble).toBeVisible();
    const layout = await bubble.evaluate((node) => {
        const rect = node.getBoundingClientRect();
        const panelRect = document.querySelector('.stats-panel.open')?.getBoundingClientRect();
        const chartRect = document.querySelector('.stats-view.open .excluded-capacity-line-chart')?.getBoundingClientRect();
        const zIndex = Number.parseInt(getComputedStyle(node).zIndex || '0', 10);
        return {
            left: rect.left,
            right: rect.right,
            width: rect.width,
            panelLeft: panelRect?.left,
            panelRight: panelRect?.right,
            chartLeft: chartRect?.left,
            chartRight: chartRect?.right,
            zIndex,
            text: node.textContent || '',
        };
    });
    expect(layout.width).toBeGreaterThanOrEqual(200);
    expect(layout.left).toBeGreaterThanOrEqual(layout.panelLeft);
    expect(layout.right).toBeLessThanOrEqual(layout.panelRight);
    expect(layout.left).toBeGreaterThanOrEqual(layout.chartLeft);
    expect(layout.right).toBeLessThanOrEqual(layout.chartRight);
    expect(layout.zIndex).toBeGreaterThan(80);
    expect(layout.text).toContain('Team');
}

async function expectWindowSticky(page, selector) {
    const locator = page.locator(selector).first();
    await expect(locator).toBeVisible();
    const setup = await locator.evaluate((element) => {
        const style = getComputedStyle(element);
        const rect = element.getBoundingClientRect();
        return {
            position: style.position,
            scrollTarget: Math.max(0, window.scrollY + rect.top + 80),
        };
    });
    expect(setup.position).toBe('sticky');
    await page.evaluate((scrollTarget) => window.scrollTo(0, scrollTarget), setup.scrollTarget);
    await page.waitForTimeout(180);
    const result = await locator.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return {
            top: rect.top,
            expectedTop: parseFloat(style.top) || 0,
        };
    });
    expect(Math.abs(result.top - result.expectedTop)).toBeLessThanOrEqual(8);
}

// Planning is the Table only (#323): the Filters and overview share one sticky stack, and the table's
// column headings dock below it, so the stack stays above the docked header as the Epic header did in List.
async function expectPlanningAboveTableHeader(page) {
    await page.locator('.planning-review-table thead').first().evaluate((element) => {
        const stack = document.querySelector('.planning-review-sticky-stack');
        const stickyTop = Number.parseFloat(getComputedStyle(stack).top) || 0;
        const target = Math.max(0, window.scrollY + element.getBoundingClientRect().top - stickyTop - stack.offsetHeight + 80);
        window.scrollTo(0, target);
    });
    await page.waitForTimeout(180);
    await expect(page.locator('.planning-review-docked-header')).toBeVisible();
    const layout = await page.evaluate(() => {
        const stack = document.querySelector('.planning-review-sticky-stack');
        const header = document.querySelector('.planning-review-docked-header');
        const stackRect = stack.getBoundingClientRect();
        return {
            stackZ: Number.parseInt(getComputedStyle(stack).zIndex, 10),
            headerZ: Number.parseInt(getComputedStyle(header).zIndex, 10),
            stackBottom: stackRect.bottom,
            headerTop: header.getBoundingClientRect().top,
            stackTop: stackRect.top,
            stackStickyTop: Number.parseFloat(getComputedStyle(stack).top) || 0,
        };
    });
    expect(layout.stackZ).toBeGreaterThan(layout.headerZ);
    expect(Math.abs(layout.stackTop - layout.stackStickyTop)).toBeLessThanOrEqual(8);
    expect(layout.headerTop).toBeGreaterThanOrEqual(layout.stackBottom - 1);
}

async function expectContainerSticky(page, selector, containerSelector) {
    const locator = page.locator(selector).first();
    await expect(locator).toBeVisible();
    const setup = await locator.evaluate((element, scrollerSelector) => {
        const scroller = element.closest(scrollerSelector) || document.querySelector(scrollerSelector);
        const style = getComputedStyle(element);
        scroller.scrollTop = 0;
        return {
            position: style.position,
        };
    }, containerSelector);
    expect(setup.position).toBe('sticky');
    const scrollState = await locator.evaluate((element, scrollerSelector) => {
        const scroller = element.closest(scrollerSelector) || document.querySelector(scrollerSelector);
        scroller.scrollTop = 160;
        return {
            scrollTop: scroller.scrollTop,
            scrollHeight: scroller.scrollHeight,
            clientHeight: scroller.clientHeight,
        };
    }, containerSelector);
    expect(scrollState.scrollHeight).toBeGreaterThan(scrollState.clientHeight);
    expect(scrollState.scrollTop).toBeGreaterThan(0);
    await waitForVisualSettled(page);
    const result = await locator.evaluate((element, scrollerSelector) => {
        const scroller = element.closest(scrollerSelector) || document.querySelector(scrollerSelector);
        const rect = element.getBoundingClientRect();
        const scrollerRect = scroller.getBoundingClientRect();
        return {
            top: rect.top,
            containerTop: scrollerRect.top,
        };
    }, containerSelector);
    expect(result.top).toBeGreaterThanOrEqual(result.containerTop - 1);
    expect(result.top).toBeLessThanOrEqual(result.containerTop + 28);
}

async function expectArchivedMetadataOnlyStickyContract(page) {
    await expect(page.locator('.epm-portfolio-board .epic-header')).toHaveCount(0);
    const header = page.locator('.epm-project-board-header').first();
    await expect(header).toBeVisible();
    const position = await header.evaluate((element) => getComputedStyle(element).position);
    expect(position).not.toBe('sticky');
    await page.evaluate(() => window.scrollTo(0, 240));
    await page.waitForTimeout(180);
    await expect(page.locator('.epm-portfolio-board .epic-header')).toHaveCount(0);
}

// Keep repeated values in their original per-key order; singleton baseline values stay strings.
function captureQueryParams(searchParams) {
    return Object.fromEntries([...new Set(searchParams.keys())].map(key => {
        const values = searchParams.getAll(key);
        return [key, values.length === 1 ? values[0] : values];
    }));
}

async function installApiMocks(page, calls, options = {}) {
    await installDashboardShell(page);
    if (options.runtimeProbe) {
        await page.route('**/frontend/dist/dashboard.js', route => route.fulfill({
            status: 200, contentType: 'application/javascript', body: runtimeProbeBundle,
        }));
    } else if (!options.useCommittedDist) {
        await page.route('**/frontend/dist/dashboard.js', route => route.fulfill({
            status: 200,
            contentType: 'application/javascript',
            body: dashboardJs,
        }));
    }
    const configGate = options.delayConfig ? createDeferred() : null;
    const sprintGate = options.delaySprintsUntilEpmProjects ? createDeferred() : null;
    const epmProjectsGate = options.delaySprintsUntilEpmProjects ? createDeferred() : null;
    const capacityPatchGate = options.deferCapacityPatch ? createDeferred() : null;
    const epmProjectCount = options.epmProjectCount || 1;
    const unexpectedCalls = [];
    const planningReview = createPlanningReviewMock();
    const state = {
        configReleased: !configGate,
        rollupBeforeConfigRelease: false,
    };
    await page.route('**/api/**', async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        calls.push({
            method: request.method(),
            pathname: url.pathname,
            search: url.search,
            params: captureQueryParams(url.searchParams),
            headers: request.headers(),
            body: requestBody(request),
        });
        const json = (body, headers = {}) => route.fulfill({
            status: 200,
            contentType: 'application/json',
            headers,
            body: JSON.stringify(body),
        });

        if (url.pathname === '/api/auth/refresh') return route.fulfill({ status: 204, body: '' });
        if (url.pathname === '/api/admin/users') return json({ users: [{ id: 'synthetic-admin', externalSubject: 'synthetic-admin-account', displayName: 'Synthetic Admin', accountType: 'admin', status: 'active', authConnections: [], projectAccess: [] }] });
        if (url.pathname === '/api/auth/csrf') return json({ csrfToken: 'csrf-capacity-smoke' });
        if (url.pathname === '/api/eng/story-readiness') {
            return json({ schemaVersion: 1, complete: true, scope: {}, epics: [] });
        }
        if (url.pathname === '/api/epm/access') {
            return json(options.epmAccess || { state: 'available', epmHomeReadAvailable: true });
        }
        if (url.pathname === '/api/analytics/context') {
            return json(options.analyticsContext || { enabled: false });
        }
        if (url.pathname === '/api/config') {
            if (configGate) {
                await configGate.promise;
            }
            return json({
                jiraUrl: 'https://jira.example',
                capacityProject: options.capacityProject || '',
                authMode: options.authMode || 'atlassian_oauth',
                adminUserManagementAvailable: true,
                userIsToolAdmin: true,
                groupQueryTemplateEnabled: false,
                settingsAdminOnly: false,
                userCanEditSettings: true,
                userCanEditEpmConfig: true,
                projectsConfigured: true,
                epm: epmConfig,
                // EPM navigation needs the private checkbox, verified Home scopes and an `available` access decision.
                ...(options.epmEnabled ? { epmViewEnabled: true, epmHomeReadAvailable: true } : {}),
                ...(options.configExtras || {}),
                ...(options.sharedStartupSnapshot ? {
                    sharedConfigRevision: 1,
                    sharedConfig: {
                        version: 1,
                        projects: { selected: [] },
                        board: { boardId: '5494', boardName: 'Synthetic Board' },
                        capacity: {
                            project: options.capacityProject || '',
                            fieldId: options.capacityProject ? 'customfield_10050' : '',
                            fieldName: options.capacityProject ? 'Capacity' : '',
                        },
                        sprintField: { fieldId: 'customfield_10020', fieldName: 'Sprint' },
                        parentNameField: { fieldId: 'customfield_10021', fieldName: 'Parent Link' },
                        storyPointsField: { fieldId: 'customfield_10022', fieldName: 'Story points' },
                        teamField: { fieldId: 'customfield_10023', fieldName: 'Team' },
                        deliveryOwnerField: { fieldId: 'customfield_10024', fieldName: 'Delivery owner' },
                        statsPriorityWeights: [],
                        issueTypes: ['Story'],
                    },
                } : {}),
            });
        }
        if (url.pathname === '/api/version') return json({ enabled: false });
        if (url.pathname === '/api/groups-config') {
            return json({
                version: 1,
                groups: options.groups || [{
                    id: 'grp-default',
                    name: 'Default',
                    teamIds: groupTeamIds,
                    teamLabels: { 'team-alpha': 'alpha_label', 'team-beta': 'beta_label' },
                    excludedCapacityEpics: options.excludedCapacityEpics || [],
                }],
                defaultGroupId: 'grp-default',
                source: 'test',
                ...(options.sharedStartupSnapshot ? {
                    configRevision: 1,
                    preferences: {
                        customized: true,
                        preferenceExists: true,
                        onboardingRequired: false,
                        onboardingDone: true,
                        completedOnboardingModules: ['catch-up', 'configuration', 'planning', 'board', 'statistics'],
                        visibleGroupIds: ['grp-default'],
                        effectiveVisibleGroupIds: ['grp-default'],
                        activeGroupId: 'grp-default',
                    },
                } : {}),
            });
        }
        if (url.pathname === '/api/projects/selected') return json({ selected: [] });
        // The saved name directory warms at bootstrap; live membership remains Settings-only.
        if (url.pathname === '/api/team-catalog') return json({
            catalog: {
                'team-alpha': { id: 'team-alpha', name: 'Alpha Team' },
                'team-beta': { id: 'team-beta', name: 'Beta Team' },
            },
            meta: { updatedAt: '2026-09-02T09:00:00Z', sprintId: String(selectedSprintId), source: 'sprint' },
        });
        if (options.allowSettingsModalLookups) {
            if (url.pathname === '/api/projects') return json({ projects: [] });
            if (url.pathname === '/api/fields') return json({ fields: [] });
            // Settings open validates Sprint Team membership via GET /api/teams since #196 (11c18401).
            if (url.pathname === '/api/teams') return json({
                teams: [
                    { id: 'team-alpha', name: 'Alpha Team' },
                    { id: 'team-beta', name: 'Beta Team' },
                ],
            });
        }
        if (url.pathname === '/api/board-config') return json({ boardId: '5494', boardName: 'Synthetic Board', source: 'test' });
        if (url.pathname === '/api/stats/priority-weights-config') return json({ weights: [], source: 'test' });
        if (url.pathname === '/api/stats/burnout') {
            return json({
                data: {
                    range: { startDate: '2026-04-01', endDate: '2026-04-15' },
                    issuesMeta: [
                        {
                            issueKey: 'PROD-1',
                            createdDate: '2026-03-27',
                            teamAtStart: { id: 'team-beta', name: 'Beta Team' },
                            teamAtCreated: { id: 'team-beta', name: 'Beta Team' },
                            assignee: { id: 'beta-owner', name: 'Beta Team Owner' },
                        },
                        {
                            issueKey: 'PROD-2',
                            createdDate: '2026-04-03',
                            teamAtStart: { id: 'team-alpha', name: 'Alpha Team' },
                            teamAtCreated: { id: 'team-alpha', name: 'Alpha Team' },
                            assignee: { id: 'alpha-owner', name: 'Alpha Team Owner' },
                        },
                        {
                            issueKey: 'TECH-1',
                            createdDate: '2026-03-28',
                            teamAtStart: { id: 'team-beta', name: 'Beta Team' },
                            teamAtCreated: { id: 'team-beta', name: 'Beta Team' },
                            assignee: { id: 'beta-owner', name: 'Beta Team Owner' },
                        },
                        {
                            issueKey: 'TECH-2',
                            createdDate: '2026-04-04',
                            teamAtStart: { id: 'team-alpha', name: 'Alpha Team' },
                            teamAtCreated: { id: 'team-alpha', name: 'Alpha Team' },
                            assignee: { id: 'alpha-owner', name: 'Alpha Team Owner' },
                        },
                    ],
                    events: [
                        {
                            issueKey: 'PROD-1',
                            date: '2026-04-07',
                            bucket: 'done',
                            teamId: 'team-beta',
                            teamName: 'Beta Team',
                            assigneeName: 'Beta Team Owner',
                        },
                        {
                            issueKey: 'TECH-1',
                            date: '2026-04-09',
                            bucket: 'incomplete',
                            teamId: 'team-beta',
                            teamName: 'Beta Team',
                            assigneeName: 'Beta Team Owner',
                        },
                    ],
                    assignees: [
                        { id: 'alpha-owner', name: 'Alpha Team Owner', events: 1 },
                        { id: 'beta-owner', name: 'Beta Team Owner', events: 2 },
                    ],
                },
            });
        }
        if (url.pathname === '/api/stats/epic-cohort' && calls[calls.length - 1].body?.mode) {
            const mode = calls[calls.length - 1].body.mode;
            if (options.cohortHold?.[mode]) await options.cohortHold[mode].promise;
            return json({
                cached: false,
                data: {
                    range: mode === 'closed' ? { startDate: '2026-01-01', endDate: '2026-03-31' } : null,
                    issues: (mode === 'closed' ? options.cohortClosedIssues : options.cohortLastNIssues) || [],
                    meta: {
                        warnings: [], mode, scope: options.cohortScope || 'components',
                        windowCeiling: mode === 'last_n' ? (options.cohortCeiling || 200) : null,
                        windowFull: mode === 'last_n' ? Boolean(options.cohortWindowFull) : null,
                    },
                },
            });
        }
        if (url.pathname === '/api/stats/epic-cohort') {
            return json({
                data: {
                    range: { startDate: '2026-01-01', endDate: '2026-06-30' },
                    issues: options.cohortIssues || [
                        {
                            key: 'PROD-EPIC',
                            summary: 'Product delivery epic',
                            projectKey: 'PROD',
                            status: 'done',
                            createdDate: '2026-01-10',
                            terminalDate: '2026-04-10',
                            leadTimeDays: 90,
                            assignee: { id: 'alpha-lead', name: 'Alpha Lead' },
                        },
                        {
                            key: 'TECH-EPIC',
                            summary: 'Tech delivery epic',
                            projectKey: 'TECH',
                            status: 'open',
                            jiraStatus: 'In Progress',
                            createdDate: '2026-02-12',
                            terminalDate: null,
                            leadTimeDays: null,
                            assignee: { id: 'beta-lead', name: 'Beta Lead' },
                        },
                        {
                            key: 'VALIDATION-EPIC',
                            summary: 'Validation delivery epic',
                            projectKey: 'PROD',
                            status: 'open',
                            jiraStatus: 'Awaiting Validation',
                            createdDate: '2026-04-12',
                            terminalDate: null,
                            leadTimeDays: null,
                            assignee: { id: 'alpha-lead', name: 'Alpha Lead' },
                        },
                    ],
                    meta: { warnings: [] },
                },
            });
        }
        if (url.pathname === '/api/capacity/config') return json({ project: '', fieldId: '', fieldName: '' });
        if (url.pathname.endsWith('/config') && url.pathname.includes('-field')) return json({ fieldId: '', fieldName: '' });
        if (url.pathname === '/api/issue-types/config') return json({ issueTypes: ['Epic'] });
        if (url.pathname === '/api/issue-types') return json({ issueTypes: [{ name: 'Epic' }, { name: 'Story' }] });
        if (url.pathname === '/api/sprints') {
            if (sprintGate) {
                await sprintGate.promise;
                setTimeout(() => epmProjectsGate.resolve(), 50);
            }
            return json({
                sprints: options.sprints || [{ id: selectedSprintId, name: selectedSprintName, state: 'active' }],
            });
        }
        if (url.pathname === '/api/tasks-with-team-name') {
            const project = url.searchParams.get('project');
            const purpose = url.searchParams.get('purpose');
            const defaultTasksByProject = { product: productTasks, tech: techTasks };
            const defaultEpicsByProject = {
                product: { [productEpic.key]: productEpic },
                tech: { [techEpic.key]: techEpic },
            };
            const taskSource = options.tasksByProject?.[project] || defaultTasksByProject[project] || [];
            const epics = options.epicsByProject?.[project] || defaultEpicsByProject[project] || {};
            const issues = purpose === 'ready-to-close' ? [] : taskSource;
            return json({
                issues,
                epics,
                epicsInScope: Object.values(epics),
                names: {},
            });
        }
        if (url.pathname === '/api/missing-info') return json({ issues: [], epics: [], count: 0, epicCount: 0 });
        if (url.pathname === '/api/backlog-epics') return json({ epics: [] });
        if (url.pathname === '/api/capacity' && request.method() === 'GET') {
            return json(options.capacityPayload || { enabled: false, capacities: {}, entries: [] });
        }
        if (url.pathname.startsWith('/api/capacity/') && request.method() === 'PATCH') {
            if (capacityPatchGate) await capacityPatchGate.promise;
            return route.fulfill({
                status: options.capacityPatchStatus || 409,
                contentType: 'application/json',
                body: JSON.stringify(options.capacityPatchResponse || {
                    error: 'capacity_conflict', currentCapacity: 7,
                }),
            });
        }
        if (url.pathname === '/api/dependencies') return json({ dependencies: {} });
        if (url.pathname === '/api/scenario') return json(scenarioPayload());
        if (url.pathname === '/api/stats/excluded-capacity-source') {
            return json({
                data: {
                    issues: typeof options.excludedCapacitySourceIssues === 'function'
                        ? options.excludedCapacitySourceIssues(request.postDataJSON())
                        : options.excludedCapacitySourceIssues || excludedCapacitySourceIssues,
                    meta: {
                        warnings: [],
                        queryPages: 1,
                        loadedSprintCount: 1,
                        totalSprintCount: 1,
                    },
                },
            });
        }
        if (url.pathname === '/api/stats/project-track-phase-durations') {
            const body = request.postDataJSON() || {};
            const epicKeys = Array.isArray(body.epicKeys) ? body.epicKeys : [];
            return json({
                epics: epicKeys.map((key) => ({
                    key,
                    summary: `${key} summary`,
                    currentValue: 'Committed',
                    durations: { 'No track': 5, 'Committed': 20 },
                    created: '2026-01-01T00:00:00.000+0000',
                    transitions: [
                        { date: '2026-01-06T00:00:00.000+0000', from: null, to: 'Committed' },
                    ],
                })),
                meta: { truncated: false, processedEpicCount: epicKeys.length, warnings: [] },
            });
        }
        if (url.pathname === '/api/scenario/drafts') {
            return json({
                activeDraft: null,
                versions: [],
                storage: 'db',
            });
        }
        if (url.pathname === '/api/epm/projects') {
            if (sprintGate) {
                sprintGate.resolve();
                await epmProjectsGate.promise;
            }
            const tab = url.searchParams.get('tab') || 'active';
            return json({
                projects: Array.from({ length: epmProjectCount }, (_, index) => epmProject(tab, index + 1)),
            });
        }
        if (url.pathname === '/api/epm/goals') {
            return json({
                goals: [
                    { id: 'root', key: 'ROOT-100', name: 'Synthetic Root Goal' },
                    { id: 'child', key: 'CHILD-200', name: 'Synthetic Child Goal' },
                ],
                error: '',
            });
        }
        if (url.pathname === '/api/epm/projects/rollup/all') {
            if (!state.configReleased) {
                state.rollupBeforeConfigRelease = true;
            }
            const tab = url.searchParams.get('tab') || 'active';
            return json({
                projects: Array.from({ length: epmProjectCount }, (_, index) => {
                    const projectIndex = index + 1;
                    return {
                        project: epmProject(tab, projectIndex),
                        rollup: epmRollup(tab, projectIndex),
                    };
                }),
                duplicates: {},
                truncated: false,
                fallback: true,
            });
        }
        // Planning is the Table only and reads the shared plan (#331); no plan is saved and no Team holds a stored number.
        if (/^\/api\/eng\/sprints\/[^/]+\/review(?:\/values\/read)?$/.test(url.pathname)) {
            return json(planningReview.response(request, { capabilities: { canRead: true, canSave: true } }));
        }
        if (/^\/api\/eng\/sprints\/[^/]+\/assignee-capacity\/planned\/read$/.test(url.pathname)) {
            return json({ sprintId: url.pathname.split('/')[4], capabilities: { canRead: true, canSave: true }, teams: [] });
        }
        unexpectedCalls.push(`${request.method()} ${url.pathname}`);
        return route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: JSON.stringify({ error: `Unexpected API request in codebase structure smoke test: ${request.method()} ${url.pathname}` }),
        });
    });
    return {
        releaseConfig: () => {
            if (configGate) {
                state.configReleased = true;
                configGate.resolve();
            }
        },
        resolveCapacityPatch: () => capacityPatchGate?.resolve(),
        state,
        unexpectedCalls,
    };
}

test('ENG Catch Up and Planning render with scoped startup and sticky checks', async ({ page }) => {
    const calls = [];
    const apiMocks = await installApiMocks(page, calls, {
        authMode: 'atlassian_oauth',
        sharedStartupSnapshot: true,
        capacityProject: 'CAP',
        deferCapacityPatch: true,
        capacityPayload: {
            enabled: true,
            mutationEnabled: true,
            sprint: selectedSprintName,
            capacities: { 'Alpha Team': 5, 'Beta Team': 0 },
            entries: [
                { teamName: 'Alpha Team', issueKey: 'CAP-101', capacity: 5 },
                { teamName: 'Beta Team', issueKey: 'CAP-102', capacity: 0 },
            ],
        },
    });
    await page.setViewportSize({ width: 1028, height: 720 });
    await page.addInitScript((prefs) => {
        window.localStorage.setItem('jira_dashboard_ui_prefs_v1', JSON.stringify(prefs));
    }, {
        selectedView: 'eng',
        selectedSprint: selectedSprintId,
        sprintName: selectedSprintName,
        activeGroupId: 'grp-default',
        showPlanning: false,
        showScenario: false,
    });

    await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });
    await expect(page.getByText('Catch Up')).toBeVisible();
    await waitForCallCount(calls, isTaskListOrAlertsRequest, 4);
    await waitForCallCount(calls, call => call.pathname === '/api/missing-info', 1);
    await expect(page.locator('.epic-header').first()).toBeVisible();
    await expect(page.locator('.task-list > .epic-block').first().locator('.epic-status-pill')).toHaveText('In Progress');
    await waitForCallCount(
        calls,
        call => call.pathname === '/api/tasks-with-team-name' && call.params.purpose === 'ready-to-close',
        2
    );
    const initialReadyToCloseCalls = callsFor(calls, '/api/tasks-with-team-name')
        .filter(call => call.params.purpose === 'ready-to-close');
    await expectJiraExportMenu(page);
    await page.locator('.view-selector .eng-mode-control').getByRole('radio', { name: 'Statistics' }).click();
    await expect(page.locator('.stats-panel.open')).toBeVisible();
    await expectTeamDropdownAboveStatsPanel(page);
    await page.locator('.view-selector .eng-mode-control').getByRole('radio', { name: 'Catch Up' }).click();
    await expect(page.locator('.epic-header').first()).toBeVisible();
    await captureSmokeScreenshot(page, 'catch-up');
    await expectWindowSticky(page, '.epic-header');

    const startupCounts = summarizeCalls(calls);
    expect(startupCounts['GET /api/config']).toBe(1);
    expect(startupCounts['GET /api/version'] || 0).toBe(0);
    expect(startupCounts['GET /api/groups-config']).toBe(1);
    expect(startupCounts['GET /api/sprints']).toBe(1);
    expect(startupCounts['GET /api/issue-types'] || 0).toBe(0);
    [
        '/api/projects/selected',
        '/api/board-config',
        '/api/capacity/config',
        '/api/stats/priority-weights-config',
        '/api/sprint-field/config',
        '/api/story-points-field/config',
        '/api/parent-name-field/config',
        '/api/team-field/config',
        '/api/delivery-owner-field/config',
        '/api/issue-types/config',
    ].forEach(pathname => {
        expect(startupCounts[`GET ${pathname}`] || 0).toBe(0);
    });
    expect(startupCounts['POST /api/dependencies'] || 0).toBe(1);
    expect(startupCounts['POST /api/scenario'] || 0).toBe(0);
    expect(startupCounts['GET /api/teams'] || 0).toBe(0);
    expect(startupCounts['GET /api/teams/all'] || 0).toBe(0);
    expect(startupCounts['GET /api/backlog-epics'] || 0).toBe(0);

    const taskCalls = callsFor(calls, '/api/tasks-with-team-name');
    const visibleTaskCalls = taskCalls.filter(call => !call.params.purpose);
    expect(visibleTaskCalls).toHaveLength(2);
    expect(visibleTaskCalls.map(call => call.params.project).sort()).toEqual(['product', 'tech']);
    visibleTaskCalls.forEach(call => {
        expect(call.params.sprint).toBe(String(selectedSprintId));
        expect(call.params.teamIds).toBe(groupTeamIds.join(','));
    });

    expect(initialReadyToCloseCalls).toHaveLength(2);
    const readyToCloseByProject = Object.fromEntries(initialReadyToCloseCalls.map(call => [call.params.project, call]));
    expect(readyToCloseByProject.product.params.sprint).toBe('');
    expect(readyToCloseByProject.product.params.epicKeys).toBe('PROD-EPIC');
    expect(readyToCloseByProject.tech.params.sprint).toBe('');
    expect(readyToCloseByProject.tech.params.epicKeys).toBe('TECH-EPIC');

    const stickyEngModes = page.locator('.compact-sticky-header .eng-mode-control');
    await stickyEngModes.getByRole('radio', { name: 'Planning' }).click();
    await expect(page.locator('.planning-panel.open')).toBeVisible();
    // The overview starts compact (#323); the project split and Team cards are part of the capacity details.
    await page.getByRole('button', { name: 'Show capacity details', exact: true }).click();
    await expect(page.getByText('Planned SP by Project:')).toBeVisible();
    await expect(page.locator('.planning-team-capacity-cards .team-stat-card')).toHaveCount(2);
    const projectSplitBarVisible = await page.locator('.project-bar-graph').isVisible().catch(() => false);
    const projectSplitEmptyVisible = await page.getByText('No planned stories').isVisible().catch(() => false);
    expect(projectSplitBarVisible || projectSplitEmptyVisible).toBeTruthy();
    await captureSmokeScreenshot(page, 'planning');
    // The Story rows give the page the scroll height the List's Epic blocks gave it.
    await page.getByRole('radiogroup', { name: 'Planning review rows' }).getByRole('radio', { name: 'Stories', exact: true }).click();
    await expectWindowSticky(page, '.planning-review-sticky-stack');
    await expectPlanningAboveTableHeader(page);

    const alphaCapacityCard = page.locator('.planning-team-capacity-cards .team-stat-card', { hasText: 'Alpha Team' });
    await alphaCapacityCard.hover();
    await alphaCapacityCard.getByRole('button', { name: 'Edit Alpha Team capacity' }).click();
    const capacityInput = alphaCapacityCard.getByRole('spinbutton', { name: 'Alpha Team Jira total planned capacity' });
    await capacityInput.fill('6');
    await alphaCapacityCard.getByRole('button', { name: 'Save Alpha Team capacity' }).click();
    await expect(alphaCapacityCard.locator('form.team-capacity-editor')).toHaveAttribute('aria-busy', 'true');
    await captureCapacitySmokeScreenshot(page, 'planning-capacity-pending');
    await expectPlanningAboveTableHeader(page);
    apiMocks.resolveCapacityPatch();
    await expect(alphaCapacityCard.getByRole('status')).toContainText('Capacity changed in Jira to 7');
    await captureCapacitySmokeScreenshot(page, 'planning-capacity-conflict');
    await expectPlanningAboveTableHeader(page);

    expect(apiMocks.unexpectedCalls).toEqual([]);
});

// Catch Up is the all-false fallthrough of the ENG mode booleans, so every one of these
// assertions is about Board being a mode of its own rather than a Catch Up variant.
function seedEngPrefs(page, extraPrefs = {}) {
    return page.addInitScript((prefs) => {
        window.localStorage.setItem('jira_dashboard_ui_prefs_v1', JSON.stringify(prefs));
    }, {
        selectedView: 'eng',
        selectedSprint: selectedSprintId,
        sprintName: selectedSprintName,
        activeGroupId: 'grp-default',
        showPlanning: false,
        showScenario: false,
        ...extraPrefs,
    });
}

// One row, no per-button clipping — .eng-mode-control is the control MRT020 and MRT021 were
// both about, and it now carries five options. Below 760px the five options are wider than the
// controls row, so the control scrolls internally (controls.css); what must never happen is the
// control spilling past its row, which is what made the document scroll sideways.
async function readEngModeGeometry(page, selector) {
    return page.locator(selector).evaluate((node) => {
        const styles = window.getComputedStyle(node);
        const buttons = Array.from(node.querySelectorAll('.segmented-control-button'));
        const rect = node.getBoundingClientRect();
        const rowRect = node.parentElement.getBoundingClientRect();
        return {
            flexWrap: styles.flexWrap,
            overflowX: styles.overflowX,
            height: Math.round(rect.height),
            width: Math.round(rect.width),
            scrollWidth: node.scrollWidth,
            clientWidth: node.clientWidth,
            rowWidth: Math.round(rowRect.width),
            spillsRight: Math.round(rect.right - rowRect.right),
            spillsLeft: Math.round(rowRect.left - rect.left),
            docOverflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            buttonTops: buttons.map((button) => Math.round(button.getBoundingClientRect().top)),
            labels: buttons.map((button) => button.textContent),
            clipped: buttons.filter((button) => button.scrollWidth > button.clientWidth + 1).map((button) => button.textContent),
            buttonWidths: buttons.map((button) => Math.round(button.getBoundingClientRect().width)),
        };
    });
}

async function expectEngModeControlSingleRow(page, selector) {
    const geometry = await readEngModeGeometry(page, selector);
    expect(geometry.labels).toEqual(['My Team', 'Catch Up', 'Planning', 'Board', 'Statistics']);
    expect(geometry.flexWrap, `${selector} must stay a single-row segmented control`).toBe('nowrap');
    expect(new Set(geometry.buttonTops).size, `${selector} buttons must stay on one row`).toBe(1);
    expect(geometry.clipped, `${selector} buttons must not clip their labels`).toEqual([]);
    expect(geometry.width, `${selector} must stay no wider than its controls row`).toBeLessThanOrEqual(geometry.rowWidth + 1);
    expect(geometry.docOverflowX, `${selector} must not make the document scroll sideways`).toBeLessThanOrEqual(1);
    // When the five options do not fit, the control itself scrolls rather than the page.
    if (geometry.scrollWidth > geometry.clientWidth + 1) {
        expect(geometry.overflowX, `${selector} must scroll internally when its options overflow`).toBe('auto');
    }
    return geometry;
}

test('ENG Board is a mode of its own that replaces the Catch Up surface', async ({ page }) => {
    const calls = [];
    const apiMocks = await installApiMocks(page, calls, { analyticsContext: { enabled: false } });
    await page.setViewportSize({ width: 1280, height: 760 });
    await seedEngPrefs(page);

    await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });
    await waitForCallCount(calls, isTaskListOrAlertsRequest, 4);
    const mainModes = page.locator('.view-selector .eng-mode-control');
    await expect(mainModes.getByRole('radio', { name: 'Catch Up' })).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('.task-list .task-item').first()).toBeVisible();
    const catchUpTaskItems = await page.locator('.task-list .task-item').count();
    expect(catchUpTaskItems).toBeGreaterThan(0);
    const catchUpCalls = calls.length;

    await mainModes.getByRole('radio', { name: 'Board' }).click();
    await expect(mainModes.getByRole('radio', { name: 'Board' })).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('.eng-board')).toHaveCount(1);
    // The single most valuable assertion in this task: no Catch Up list under the board.
    await expect(page.locator('.task-list')).toHaveCount(0);
    await expect(page.locator('.task-list .task-item')).toHaveCount(0);
    await expect(page.locator('.capacity-panel')).toHaveCount(0);
    await expect(page.locator('.planning-panel')).toHaveCount(0);
    await expect(page.locator('.stats-panel')).toHaveCount(0);
    // Entering Board is a pure re-render: no new fetch.
    expect(calls.length).toBe(catchUpCalls);
    await captureSmokeScreenshot(page, 'board-mode');

    const desktopButtonWidths = (await readEngModeGeometry(page, '.view-selector .eng-mode-control')).buttonWidths;
    for (const width of [1280, 1028, 760]) {
        await page.setViewportSize({ width, height: 760 });
        const geometry = await expectEngModeControlSingleRow(page, '.view-selector .eng-mode-control');
        expect(geometry.height, 'the mode control keeps the shared control height at every width').toBe(38);
        // The narrow-width scroll belongs to the container: the buttons keep their own metrics.
        expect(geometry.buttonWidths, `button widths must not change at ${width}px`).toEqual(desktopButtonWidths);
        expect(geometry.spillsRight, `the mode control must not overhang its row at ${width}px`).toBeLessThanOrEqual(1);
        expect(geometry.spillsLeft, `the mode control must not overhang its row at ${width}px`).toBeLessThanOrEqual(1);
    }
    await page.setViewportSize({ width: 1280, height: 760 });

    // Board -> Statistics -> Board restores the board.
    await mainModes.getByRole('radio', { name: 'Statistics' }).click();
    await expect(page.locator('.stats-panel.open')).toBeVisible();
    await expect(page.locator('.eng-board')).toHaveCount(0);
    await mainModes.getByRole('radio', { name: 'Board' }).click();
    await expect(page.locator('.eng-board')).toHaveCount(1);
    await expect(page.locator('.task-list')).toHaveCount(0);

    // Back to Catch Up restores the task list the board replaced.
    await mainModes.getByRole('radio', { name: 'Catch Up' }).click();
    await expect(page.locator('.eng-board')).toHaveCount(0);
    await expect(page.locator('.task-list .task-item')).toHaveCount(catchUpTaskItems);

    // The compact sticky header carries the same control. Board is entered from Catch Up here
    // because the board container itself is short enough that the page stops scrolling.
    await expectWindowSticky(page, '.epic-header');
    const stickyModes = page.locator('.compact-sticky-header .eng-mode-control');
    await expect(stickyModes).toBeVisible();
    // Same sweep as above: the compact header seats the control in its own flex context
    // (header.css gives it flex: 0 0 auto and its buttons a tighter min-width), so the
    // narrow-viewport behaviour has to be proven here too, not inferred from .view-selector.
    const compactButtonWidths = (await readEngModeGeometry(page, '.compact-sticky-header .eng-mode-control')).buttonWidths;
    for (const width of [1280, 1028, 760]) {
        await page.setViewportSize({ width, height: 760 });
        await page.evaluate(() => window.scrollTo(0, 600));
        await expect(stickyModes).toBeVisible();
        const geometry = await expectEngModeControlSingleRow(page, '.compact-sticky-header .eng-mode-control');
        expect(geometry.height, 'the compact mode control keeps the shared control height').toBe(38);
        expect(geometry.buttonWidths, `compact button widths must not change at ${width}px`).toEqual(compactButtonWidths);
        // The compact row seats the control 11px in from its own left edge, and has done since
        // before the fifth mode; clamped to the row's width the control therefore ends that same
        // 11px past its right edge. Assert the clamp, which is the part this stylesheet owns:
        // before it the control was its full 347px in a 182px row, 176px past the edge.
        expect(geometry.spillsRight, `compact control must be clamped to its row at ${width}px`)
            .toBeLessThanOrEqual(Math.max(0, -geometry.spillsLeft) + 1);
    }
    await page.setViewportSize({ width: 1280, height: 760 });
    await page.evaluate(() => window.scrollTo(0, 600));
    await expect(stickyModes).toBeVisible();
    await stickyModes.getByRole('radio', { name: 'Board' }).click();
    await expect(mainModes.getByRole('radio', { name: 'Board' })).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('.eng-board')).toHaveCount(1);
    await expect(page.locator('.task-list')).toHaveCount(0);
    expect(apiMocks.unexpectedCalls).toEqual([]);
});

test('ENG Board persists in ui prefs and survives a group switch', async ({ page }) => {
    const calls = [];
    const apiMocks = await installApiMocks(page, calls, {
        authMode: 'atlassian_oauth',
        analyticsContext: { enabled: true },
        groups: [
            { id: 'grp-default', name: 'Default', teamIds: groupTeamIds, teamLabels: { 'team-alpha': 'alpha_label', 'team-beta': 'beta_label' }, excludedCapacityEpics: [] },
            { id: 'grp-second', name: 'Second', teamIds: groupTeamIds, teamLabels: { 'team-alpha': 'alpha_label', 'team-beta': 'beta_label' }, excludedCapacityEpics: [] },
        ],
    });
    await page.setViewportSize({ width: 1280, height: 760 });
    await seedEngPrefs(page, { showBoard: true });

    await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });
    const mainModes = page.locator('.view-selector .eng-mode-control');
    await expect(mainModes.getByRole('radio', { name: 'Board' })).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('.eng-board')).toHaveCount(1);
    await expect(page.locator('.task-list')).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => (
        window.dataLayer?.filter(entry => entry.event_name === 'page_view').at(-1)?.eng_mode || ''
    ))).toBe('board');

    // Board joins the per-group in-memory state: default -> second -> default stays in Board.
    const switchGroup = async (name) => {
        await page.locator('.view-selector .group-dropdown-toggle').click();
        await page.locator('.view-selector .group-dropdown-option', { hasText: name }).click();
    };
    await switchGroup('Second');
    await expect(page.locator('.view-selector .group-dropdown-toggle')).toContainText('Second');
    await expect(mainModes.getByRole('radio', { name: 'Board' })).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('.eng-board')).toHaveCount(1);
    await switchGroup('Default');
    await expect(page.locator('.view-selector .group-dropdown-toggle')).toContainText('Default');
    await expect(mainModes.getByRole('radio', { name: 'Board' })).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('.eng-board')).toHaveCount(1);

    expect(await page.evaluate(() => JSON.parse(window.localStorage.getItem('jira_dashboard_ui_prefs_v1')).showBoard)).toBe(true);
    expect(apiMocks.unexpectedCalls).toEqual([]);
});

test('ENG prefs without showBoard land in Catch Up', async ({ page }) => {
    const calls = [];
    const apiMocks = await installApiMocks(page, calls);
    await page.setViewportSize({ width: 1280, height: 760 });
    await seedEngPrefs(page);

    await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });
    await expect(page.locator('.view-selector .eng-mode-control').getByRole('radio', { name: 'Catch Up' }))
        .toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('.eng-board')).toHaveCount(0);
    await expect(page.locator('.task-list .task-item').first()).toBeVisible();
    expect(apiMocks.unexpectedCalls).toEqual([]);
});

test('ENG Board stays available on a closed sprint that disables Planning', async ({ page }) => {
    const calls = [];
    const closedSprintId = 34627;
    const apiMocks = await installApiMocks(page, calls, {
        sprints: [{ id: closedSprintId, name: '2026Q1 Sprint 41', state: 'closed' }],
    });
    await page.setViewportSize({ width: 1280, height: 760 });
    await seedEngPrefs(page, { selectedSprint: closedSprintId, sprintName: '2026Q1 Sprint 41' });

    await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });
    const mainModes = page.locator('.view-selector .eng-mode-control');
    await expect(mainModes.getByRole('radio', { name: 'Planning' })).toBeDisabled();
    await expect(mainModes.getByRole('radio', { name: 'Scenario' })).toHaveCount(0);
    await expect(mainModes.getByRole('radio', { name: 'Board' })).toBeEnabled();

    await mainModes.getByRole('radio', { name: 'Board' }).click();
    await expect(mainModes.getByRole('radio', { name: 'Board' })).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('.eng-board')).toHaveCount(1);
    await expect(page.locator('.task-list')).toHaveCount(0);
    expect(apiMocks.unexpectedCalls).toEqual([]);
});

test('Initiative and Epic search reveal loaded descendants', async ({ page }) => {
    const paymentsInitiative = { key: 'INIT-42', summary: 'Payments Initiative' };
    const paymentsApiEpic = {
        ...makeEpic('product'),
        key: 'PROD-PAY-EPIC-1',
        summary: 'Payments API Epic',
        initiative: paymentsInitiative,
    };
    const paymentsLedgerEpic = {
        ...makeEpic('product'),
        key: 'PROD-PAY-EPIC-2',
        summary: 'Payments Ledger Epic',
        initiative: paymentsInitiative,
    };
    const techEpicFixture = {
        ...makeEpic('tech'),
        key: 'TECH-PLATFORM-EPIC-1',
        summary: 'Tech Platform Epic',
    };
    const makeStory = (key, summary, epic, fieldOverrides = {}) => {
        const base = makeEngTask(epic.key.startsWith('TECH') ? 'tech' : 'product', 1);
        return {
            ...base,
            id: key,
            key,
            fields: {
                ...base.fields,
                summary,
                epicKey: epic.key,
                parentSummary: epic.summary,
                ...fieldOverrides,
            },
        };
    };
    const paymentsApiStories = [
        makeStory('PROD-PAY-1', 'Payments API Story 1', paymentsApiEpic, {
            teamId: 'team-alpha',
            teamName: 'Alpha Team',
            status: { name: 'To Do' },
        }),
        makeStory('PROD-PAY-2', 'Payments API Story 2', paymentsApiEpic, {
            teamId: 'team-alpha',
            teamName: 'Alpha Team',
            status: { name: 'Done' },
        }),
    ];
    const paymentsLedgerStories = [
        makeStory('PROD-PAY-3', 'Payments Ledger Story 1', paymentsLedgerEpic, {
            teamId: 'team-beta',
            teamName: 'Beta Team',
            status: { name: 'To Do' },
        }),
        makeStory('PROD-PAY-4', 'Payments Ledger Story 2', paymentsLedgerEpic, {
            teamId: 'team-alpha',
            teamName: 'Alpha Team',
            status: { name: 'In Progress' },
        }),
    ];
    const techStories = [
        makeStory('TECH-PLATFORM-1', 'Tech Platform Story', techEpicFixture),
    ];
    const calls = [];
    const apiMocks = await installApiMocks(page, calls, {
        tasksByProject: {
            product: [...paymentsApiStories, ...paymentsLedgerStories],
            tech: techStories,
        },
        epicsByProject: {
            product: {
                [paymentsApiEpic.key]: paymentsApiEpic,
                [paymentsLedgerEpic.key]: paymentsLedgerEpic,
            },
            tech: { [techEpicFixture.key]: techEpicFixture },
        },
        useCommittedDist: true,
        authMode: 'atlassian_oauth',
        analyticsContext: { enabled: true },
    });
    await page.setViewportSize({ width: 1028, height: 720 });
    await page.addInitScript((prefs) => {
        window.localStorage.setItem('jira_dashboard_ui_prefs_v1', JSON.stringify(prefs));
    }, {
        selectedView: 'eng',
        selectedSprint: selectedSprintId,
        sprintName: selectedSprintName,
        activeGroupId: 'grp-default',
        selectedTeams: ['all'],
        showPlanning: false,
        showScenario: false,
        showDone: true,
        showKilled: false,
    });

    await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });
    await expect(page.getByText('Catch Up')).toBeVisible();
    await waitForCallCount(calls, isTaskListOrAlertsRequest, 4);
    await expect(page.locator('.epic-block')).toHaveCount(3);
    await expect(page.locator('.task-item')).toHaveCount(5);
    // Grouping now lives in the compact filter bar as the shared icon-button control.
    const initiativeToggle = page.getByRole('button', { name: 'Group by Initiative' });
    await expect(initiativeToggle).toBeVisible();
    await expect(initiativeToggle).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.initiative-group')).toHaveCount(1);
    await expect.poll(() => page.evaluate(() => (
        window.dataLayer?.some(entry => entry.event_name === 'page_view') || false
    ))).toBe(true);
    await captureSmokeScreenshot(page, 'initiative-search-before');
    expect(apiMocks.unexpectedCalls).toEqual([]);

    const searchInput = page.getByRole('textbox', { name: 'Find in view' }).first();
    await searchInput.fill('Payments Initiative');
    await expect(page.locator('.epic-block', { hasText: 'Payments API Epic' })).toBeVisible();
    await expect(page.locator('.epic-block', { hasText: 'Payments Ledger Epic' })).toBeVisible();
    await expect(page.getByText('Payments API Story 1', { exact: true })).toBeVisible();
    await expect(page.getByText('Payments API Story 2', { exact: true })).toBeVisible();
    await expect(page.getByText('Payments Ledger Story 1', { exact: true })).toBeVisible();
    await expect(page.getByText('Payments Ledger Story 2', { exact: true })).toBeVisible();
    await expect(page.locator('.epic-block', { hasText: 'Tech Platform Epic' })).toHaveCount(0);
    await expect(page.getByText('Tech Platform Story', { exact: true })).toHaveCount(0);
    await expect(page.locator('.epic-block')).toHaveCount(2);
    await expect(page.locator('.task-item')).toHaveCount(4);
    await expect(initiativeToggle).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.initiative-group')).toHaveCount(1);
    await captureSmokeScreenshot(page, 'initiative-search-results');
    expect(apiMocks.unexpectedCalls).toEqual([]);

    await expect.poll(() => page.evaluate(() => (
        window.dataLayer?.filter(entry => entry.event_name === 'app_search').length || 0
    ))).toBeGreaterThan(0);
    const appSearchEvent = await page.evaluate(() => (
        window.dataLayer.filter(entry => entry.event_name === 'app_search').at(-1)
    ));
    const populatedSearchEvent = populatedAnalyticsEvent(appSearchEvent);
    expect(populatedSearchEvent).toEqual({
        event: 'userevent',
        trigger: 'userevent',
        event_type: 'event',
        event_name: 'app_search',
        feature_name: 'dashboard',
        search_scope: 'eng',
        source_surface: 'dashboard',
        query_length_bucket: '11_25',
        result_count_bucket: '1_5',
        auth_mode: 'atlassian_oauth',
    });
    expect(Object.keys(populatedSearchEvent).sort()).toEqual([
        'auth_mode',
        'event',
        'event_name',
        'event_type',
        'feature_name',
        'query_length_bucket',
        'result_count_bucket',
        'search_scope',
        'source_surface',
        'trigger',
    ]);
    const serializedSearchEvent = JSON.stringify(appSearchEvent).toLowerCase();
    [
        paymentsInitiative.key,
        paymentsInitiative.summary,
        paymentsApiEpic.key,
        paymentsApiEpic.summary,
        paymentsApiStories[0].key,
        paymentsApiStories[0].fields.summary,
    ].forEach(rawValue => {
        expect(serializedSearchEvent).not.toContain(String(rawValue).toLowerCase());
    });

    await searchInput.fill('No matching hierarchy');
    await expect(page.locator('.task-item')).toHaveCount(0);
    await expect(initiativeToggle).toBeVisible();
    await expect(initiativeToggle).toHaveAttribute('aria-pressed', 'true');

    await searchInput.fill('INIT-42');
    await expect(page.locator('.epic-block')).toHaveCount(2);
    await expect(page.locator('.task-item')).toHaveCount(4);
    await expect(initiativeToggle).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.initiative-group')).toHaveCount(1);

    await searchInput.fill(paymentsApiEpic.key);
    await expect(page.locator('.epic-block')).toHaveCount(1);
    await expect(page.locator('.task-item')).toHaveCount(2);
    await expect(page.getByText('Payments API Story 1', { exact: true })).toBeVisible();
    await expect(page.getByText('Payments API Story 2', { exact: true })).toBeVisible();

    await searchInput.fill('Payments Initiative');
    await initiativeToggle.click();
    await expect(initiativeToggle).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('.initiative-group')).toHaveCount(0);
    await expect(page.locator('.initiative-header')).toHaveCount(0);

    await searchInput.fill('No matching hierarchy');
    await expect(page.locator('.task-item')).toHaveCount(0);
    await expect(initiativeToggle).toBeVisible();
    await expect(initiativeToggle).toHaveAttribute('aria-pressed', 'false');

    await searchInput.fill('Payments Initiative');
    await expect(page.locator('.epic-block')).toHaveCount(2);
    await expect(page.locator('.task-item')).toHaveCount(4);
    await expect(initiativeToggle).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('.initiative-group')).toHaveCount(0);

    const teamControl = page.locator('.view-selector .team-dropdown').first();
    await teamControl.locator('.team-dropdown-toggle').click();
    await teamControl.locator('.team-dropdown-option', { hasText: 'Alpha Team' }).locator('input').check();
    await page.mouse.click(8, 8);
    await expect(teamControl.locator('.team-dropdown-selection-label')).toHaveText('Alpha Team');
    await expect(page.locator('.task-item')).toHaveCount(3);

    // The Done Display toggle is subsumed by the Status facet: hiding Done is unticking it.
    const doneOption = page.locator('.popover .pop-group[data-facet="status"] .pop-opt[data-option="Done"]');
    await page.getByRole('button', { name: 'Filters' }).click();
    await expect(doneOption).toHaveAttribute('aria-pressed', 'true');
    await doneOption.click();
    await expect(doneOption).toHaveAttribute('aria-pressed', 'false');
    await page.keyboard.press('Escape');
    await expect(page.locator('.epic-block')).toHaveCount(2);
    await expect(page.locator('.task-item')).toHaveCount(2);
    await expect(page.getByText('Payments API Story 1', { exact: true })).toBeVisible();
    await expect(page.getByText('Payments Ledger Story 2', { exact: true })).toBeVisible();
    await expect(page.getByText('Payments API Story 2', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Payments Ledger Story 1', { exact: true })).toHaveCount(0);
    await expect(initiativeToggle).toHaveAttribute('aria-pressed', 'false');
    await captureSmokeScreenshot(page, 'initiative-search-filtered-flat');
    expect(apiMocks.unexpectedCalls).toEqual([]);
});

test('Statistics subviews render extracted panels and preserve stats API ownership', async ({ page }) => {
    const calls = [];
    const apiMocks = await installApiMocks(page, calls, {
        excludedCapacityEpics: ['BAU-EPIC'],
        useCommittedDist: true,
    });
    await page.setViewportSize({ width: 1280, height: 760 });
    await page.addInitScript((prefs) => {
        window.localStorage.setItem('jira_dashboard_ui_prefs_v1', JSON.stringify(prefs));
    }, {
        selectedView: 'eng',
        selectedSprint: selectedSprintId,
        sprintName: selectedSprintName,
        activeGroupId: 'grp-default',
        selectedTeams: ['all'],
        showPlanning: false,
        showScenario: false,
        showStats: true,
        statsView: 'teams',
        cohortStartQuarter: '2026Q1',
        cohortEndQuarter: '2026Q2',
        excludedCapacityStartSprintId: String(selectedSprintId),
        excludedCapacityEndSprintId: String(selectedSprintId),
    });

    await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });
    await waitForCallCount(calls, isTaskListRequest, 2);
    const statsPanel = page.locator('.stats-panel.open');
    const statsTabs = statsPanel.locator('.stats-view-toggle');
    const legendColors = async (selector) => page.locator(selector).evaluateAll((items) => Object.fromEntries(
        items.map((item) => [item.textContent.trim(), getComputedStyle(item.querySelector('i')).backgroundColor])
    ));
    await expect(statsPanel).toBeVisible();
    await expect(statsTabs.getByRole('radio', { name: 'Teams' })).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('.stats-view.open .stats-bars')).toBeVisible();
    await expect(page.locator('.stats-view.open .stats-table')).toContainText('Alpha Team');
    await captureDomParity(page, 'stats-teams', '.stats-panel');
    await captureStatsParityScreenshots(page, 'stats-teams');
    await captureSmokeScreenshot(page, 'statistics-teams');

    await statsTabs.getByRole('radio', { name: 'Priority' }).click();
    await expect(page.locator('.stats-view.open .priority-radar')).toBeVisible();
    await expect(page.locator('.stats-view.open .priority-legend')).toContainText('Alpha Team');
    await expect(page.locator('.stats-view.open .stats-table')).toContainText('Major');
    const priorityLegendColors = await legendColors('.stats-view.open .priority-legend > span');
    await captureDomParity(page, 'stats-priority', '.stats-panel');
    await captureSmokeScreenshot(page, 'statistics-priority');

    await statsTabs.getByRole('radio', { name: 'Burndown' }).click();
    await waitForCallCount(calls, call => call.pathname === '/api/stats/burnout', 1);
    await expect(page.locator('.stats-view.open .burnout-summary')).toContainText('Remaining');
    await expect(page.locator('.stats-view.open .burnout-chart')).toBeVisible();
    await expect(page.locator('.stats-view.open .burnout-legend')).toContainText('Alpha Team');
    const burnoutCall = callsFor(calls, '/api/stats/burnout', 'POST')[0];
    expect(burnoutCall.headers['x-requested-with']).toBe('jira-execution-planner');
    expect(burnoutCall.body).toMatchObject({
        sprint: selectedSprintName,
        teamIds: groupTeamIds,
        includePostSprintClosures: false,
    });
    expect([...burnoutCall.body.issueKeys].sort()).toEqual(expectedStatsIssueKeys);
    const burnoutLegendColors = await legendColors('.stats-view.open .burnout-legend > span');
    await captureDomParity(page, 'stats-burnout', '.stats-panel');
    await captureStatsParityScreenshots(page, 'stats-burnout');
    await captureSmokeScreenshot(page, 'statistics-burndown');

    await statsTabs.getByRole('radio', { name: 'Lead Times' }).click();
    await waitForCallCount(calls, call => call.pathname === '/api/stats/epic-cohort', 1);
    const cohortSummary = page.locator('.stats-view.open .cohort-summary');
    await expect(cohortSummary).toContainText('Epics Overview');
    await expect(cohortSummary.getByRole('heading', { name: 'Workflow Status', exact: true })).toBeVisible();
    await expect(cohortSummary).toContainText('1 in progress · 0 postponed · 1 awaiting validation');
    const statsSprintDropdowns = page.locator('[data-stats-range]:visible .sprint-dropdown');
    await expect(statsSprintDropdowns).not.toHaveCount(0);
    await expect(statsSprintDropdowns.first()).toBeVisible();
    await expect(page.locator('[data-stats-range] .sprint-dropdown.header-filter-dropdown')).toHaveCount(0);
    const leadTimesJiraLink = cohortSummary.getByRole('link', { name: 'Open in progress, postponed, and awaiting validation epics in Jira' });
    await expect(leadTimesJiraLink).toBeVisible();
    const leadTimesJql = decodeURIComponent(new URL(await leadTimesJiraLink.getAttribute('href')).searchParams.get('jql'));
    expect(leadTimesJql).toBe('issuetype = "Epic" AND created >= "2026-01-01" AND created < "2026-07-01" AND status in ("In Progress", "Postponed", "Awaiting Validation")');
    await expect(page.locator('.stats-view.open')).toContainText('Cohort Heatmap');
    await expect(page.locator('.stats-view.open')).toContainText('In Progress');
    await expect(page.locator('.stats-view.open')).toContainText('Awaiting Validation');
    await expect(page.locator('.stats-view.open')).toContainText('Created within the selected Lead Times quarter range and still non-terminal today.');
    await expect(page.locator('.stats-view.open')).toContainText('Created within the selected Lead Times quarter range and reached a terminal status, with lead time shown.');
    const openLeadTimesSection = page.locator('.cohort-section', { hasText: 'Open Epics (All Cohorts)' }).first();
    const openLeadTimesJiraLink = openLeadTimesSection.getByRole('link', { name: 'Open all open epics in Jira' });
    await expect(openLeadTimesJiraLink).toBeVisible();
    const openLeadTimesJql = decodeURIComponent(new URL(await openLeadTimesJiraLink.getAttribute('href')).searchParams.get('jql'));
    expect(openLeadTimesJql).toContain('issuetype = "Epic"');
    expect(openLeadTimesJql).toContain('created >= "2026-01-01"');
    expect(openLeadTimesJql).toContain('created < "2026-07-01"');
    expect(openLeadTimesJql).toContain('status in ("In Progress", "Awaiting Validation")');
    expect(openLeadTimesJql).toContain('"Team[Team]" in ("team-alpha", "team-beta")');
    expect(openLeadTimesJql).not.toContain('key in');
    const completedLeadTimesSection = page.locator('.cohort-section', { hasText: 'Completed Epics — Lead Time (All Cohorts)' }).first();
    const completedLeadTimesJiraLink = completedLeadTimesSection.getByRole('link', { name: 'Open all completed epics in Jira' });
    await expect(completedLeadTimesJiraLink).toBeVisible();
    const completedLeadTimesJql = decodeURIComponent(new URL(await completedLeadTimesJiraLink.getAttribute('href')).searchParams.get('jql'));
    expect(completedLeadTimesJql).toContain('created >= "2026-01-01"');
    expect(completedLeadTimesJql).toContain('created < "2026-07-01"');
    expect(completedLeadTimesJql).toContain('status in ("Done")');
    expect(completedLeadTimesJql).not.toContain('key in');
    const headingLayout = await openLeadTimesSection.locator('.cohort-open-heading').evaluate((heading) => {
        const title = heading.querySelector('.cohort-open-title')?.getBoundingClientRect();
        const description = heading.querySelector('.cohort-open-description')?.getBoundingClientRect();
        const button = heading.querySelector('.cohort-open-jira-button')?.getBoundingClientRect();
        return {
            sameLine: Boolean(title && description && Math.abs(title.top - description.top) < 4),
            buttonAfterText: Boolean(description && button && button.left >= description.left),
        };
    });
    expect(headingLayout.sameLine).toBeTruthy();
    expect(headingLayout.buttonAfterText).toBeTruthy();
    const cohortCall = callsFor(calls, '/api/stats/epic-cohort', 'POST')[0];
    expect(cohortCall.headers['x-requested-with']).toBe('jira-execution-planner');
    expect(cohortCall.body).toMatchObject({
        startQuarter: '2026Q1',
        endQuarter: '2026Q2',
        teamIds: groupTeamIds,
        components: [],
        refresh: false,
    });
    await captureDomParity(page, 'stats-cohort', '.stats-panel');
    await captureStatsParityScreenshots(page, 'stats-cohort');
    await captureSmokeScreenshot(page, 'statistics-lead-times');

    await page.setViewportSize({ width: 1964, height: 900 });
    const cohortControls = page.locator('.stats-view.open .cohort-controls');
    const desktopControlLayout = await cohortControls.evaluate((node) => {
        const groups = Array.from(node.querySelectorAll(':scope > .stats-control-group'));
        const headings = Array.from(node.querySelectorAll(':scope > .stats-control-group > .controls-label'));
        const checkboxes = Array.from(node.querySelectorAll('[data-stats-capacity-filters] .project-track-checkbox'));
        const controls = [
            ...node.querySelectorAll('[data-stats-range="lead-times-quarter"] .sprint-dropdown-toggle'),
            node.querySelector('.eng-mode-control'),
            ...node.querySelectorAll(':scope > .stats-control-group > .scenario-input'),
            node.querySelector('.cohort-exclusion-options'),
        ].filter(Boolean);
        return {
            groupTops: groups.map((group) => Math.round(group.getBoundingClientRect().top)),
            headingTops: headings.map((heading) => Math.round(heading.getBoundingClientRect().top)),
            checkboxTops: checkboxes.map((checkbox) => Math.round(checkbox.getBoundingClientRect().top)),
            controlTops: controls.map((control) => Math.round(control.getBoundingClientRect().top)),
        };
    });
    expect(desktopControlLayout.groupTops).toHaveLength(5);
    expect(new Set(desktopControlLayout.groupTops).size).toBe(1);
    expect(desktopControlLayout.headingTops).toHaveLength(5);
    expect(new Set(desktopControlLayout.headingTops).size).toBe(1);
    expect(desktopControlLayout.checkboxTops).toHaveLength(2);
    expect(new Set(desktopControlLayout.checkboxTops).size).toBe(1);
    expect(desktopControlLayout.controlTops).toHaveLength(6);
    expect(new Set(desktopControlLayout.controlTops).size).toBe(1);
    await captureSmokeScreenshot(page, 'statistics-lead-times-desktop');
    await page.setViewportSize({ width: 1280, height: 760 });

    // The merged quarter range group must lay Start/End out side by side (not stacked)
    // with no clipped toggle text, and get enough width for both (MRT020).
    const leadTimesQuarterRange = page.locator('[data-stats-range="lead-times-quarter"]');
    const leadTimesQuarterGeometry = await leadTimesQuarterRange.evaluate((group) => {
        const toggles = Array.from(group.querySelectorAll('.sprint-dropdown-toggle'));
        return {
            groupWidth: group.getBoundingClientRect().width,
            tops: toggles.map((toggle) => toggle.getBoundingClientRect().top),
            overflow: toggles.map((toggle) => {
                const label = toggle.querySelector('span');
                return { scrollWidth: label.scrollWidth, clientWidth: label.clientWidth };
            }),
        };
    });
    expect(leadTimesQuarterGeometry.tops).toHaveLength(2);
    expect(leadTimesQuarterGeometry.tops[0]).toBe(leadTimesQuarterGeometry.tops[1]);
    for (const { scrollWidth, clientWidth } of leadTimesQuarterGeometry.overflow) {
        expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
    }
    expect(leadTimesQuarterGeometry.groupWidth).toBeGreaterThanOrEqual(240);

    // End Quarter reconciliation: last-control-wins, one debounced request per change, and no
    // request is ever sent with an inverted (start > end) pair.
    const quarterRange = cohortControls.locator('[data-stats-range="lead-times-quarter"]');
    const quarterButton = (end) => quarterRange.getByRole('button', { name: `${end} created quarter` });
    const pickQuarter = async (end, quarter) => {
        const button = quarterButton(end);
        await button.click();
        await quarterRange.getByRole('listbox', { name: `${end} created quarter` })
            .getByRole('option', { name: quarter })
            .click();
    };
    const quarterValue = async (end) => (await quarterButton(end).locator('span').innerText()).trim();
    expect(await quarterValue('Start')).toBe('2026Q1');
    expect(await quarterValue('End')).toBe('2026Q2');

    await pickQuarter('Start', '2026Q3');
    await waitForCallCount(calls, call => call.pathname === '/api/stats/epic-cohort', 2);
    expect(await quarterValue('Start')).toBe('2026Q3');
    expect(await quarterValue('End')).toBe('2026Q3');
    expect(callsFor(calls, '/api/stats/epic-cohort', 'POST')[1].body).toMatchObject({
        startQuarter: '2026Q3',
        endQuarter: '2026Q3',
    });

    await pickQuarter('End', '2026Q1');
    await waitForCallCount(calls, call => call.pathname === '/api/stats/epic-cohort', 3);
    expect(await quarterValue('Start')).toBe('2026Q1');
    expect(await quarterValue('End')).toBe('2026Q1');
    expect(callsFor(calls, '/api/stats/epic-cohort', 'POST')[2].body).toMatchObject({
        startQuarter: '2026Q1',
        endQuarter: '2026Q1',
    });

    callsFor(calls, '/api/stats/epic-cohort', 'POST').forEach((call) => {
        expect(quarterLabelOrdinal(call.body.startQuarter)).toBeLessThanOrEqual(quarterLabelOrdinal(call.body.endQuarter));
    });

    // Keyboard support: ArrowDown opens the listbox on the selected option, arrows move focus,
    // Escape closes and returns focus to the toggle.
    const startQuarterButton = quarterButton('Start');
    await startQuarterButton.press('ArrowDown');
    const startListbox = quarterRange.getByRole('listbox', { name: 'Start created quarter' });
    await expect(startListbox).toBeVisible();
    const selectedOption = startListbox.locator('[role="option"][aria-selected="true"]');
    await expect(selectedOption).toBeFocused();
    await selectedOption.press('ArrowDown');
    await expect(startListbox.locator('[role="option"]:focus')).toHaveCount(1);
    await startListbox.locator('[role="option"]:focus').press('Escape');
    await expect(startQuarterButton).toHaveAttribute('aria-expanded', 'false');
    await expect(startQuarterButton).toBeFocused();

    // Laptop containment is asserted on the cohort controls row and its dropdowns.
    await page.setViewportSize({ width: 1028, height: 760 });
    const reflow = await quarterRange.evaluate((node) => {
        const controls = node.closest('.cohort-controls');
        const viewportWidth = document.documentElement.clientWidth;
        return {
            controlsOverflow: controls.scrollWidth > controls.clientWidth
                || Math.round(controls.getBoundingClientRect().right) > viewportWidth,
            controlsVisible: Array.from(node.querySelectorAll('.sprint-dropdown-toggle')).every((toggle) => {
                const rect = toggle.getBoundingClientRect();
                return rect.left >= 0 && rect.right <= viewportWidth;
            }),
        };
    });
    expect(reflow.controlsOverflow).toBeFalsy();
    expect(reflow.controlsVisible).toBeTruthy();
    await waitForVisualSettled(page);
    const endQuarterButton = quarterButton('End');
    await endQuarterButton.click();
    const endQuarterPanel = quarterRange.locator('[data-range-end="end"] .sprint-dropdown-panel');
    await expect(endQuarterPanel).toBeVisible();
    const quarterPanelBox = await endQuarterPanel.boundingBox();
    const quarterToggleBox = await endQuarterButton.boundingBox();
    expect(quarterPanelBox.width).toBeGreaterThanOrEqual(quarterToggleBox.width - 0.01);
    expect(quarterPanelBox.x).toBeGreaterThanOrEqual(16);
    expect(quarterPanelBox.x + quarterPanelBox.width).toBeLessThanOrEqual(page.viewportSize().width - 16);
    await endQuarterButton.click();
    await page.setViewportSize({ width: 1280, height: 760 });

    // 2026Q3 (not 2026Q2) so this lands on a range never fetched before: the debounced
    // cohort effect short-circuits on a cohortQueryKey cache hit (cohortCacheRef), and
    // 2026Q1/2026Q2 was already cached from the very first load above.
    await pickQuarter('End', '2026Q3');
    await waitForCallCount(calls, call => call.pathname === '/api/stats/epic-cohort', 4);
    expect(callsFor(calls, '/api/stats/epic-cohort', 'POST')[3].body).toMatchObject({
        startQuarter: '2026Q1',
        endQuarter: '2026Q3',
    });
    await captureSmokeScreenshot(page, 'statistics-lead-times-quarter-range');

    // Per-group persistence: the reconciled pair round-trips through jira_dashboard_ui_prefs_v1.
    await expect.poll(() => page.evaluate(() => {
        const stored = JSON.parse(window.localStorage.getItem('jira_dashboard_ui_prefs_v1') || '{}');
        return { start: stored.cohortStartQuarter, end: stored.cohortEndQuarter };
    })).toEqual({ start: '2026Q1', end: '2026Q3' });

    // Re-seed the init script with the state actually persisted mid-test (rather than the
    // original fixture values) so the reload below proves restoration of the user's
    // interaction, not just of the test's initial seed.
    const persistedPrefs = await page.evaluate(() => JSON.parse(window.localStorage.getItem('jira_dashboard_ui_prefs_v1') || '{}'));
    await page.addInitScript((prefs) => {
        window.localStorage.setItem('jira_dashboard_ui_prefs_v1', JSON.stringify(prefs));
    }, persistedPrefs);
    const cohortCallCountBeforeReload = callsFor(calls, '/api/stats/epic-cohort', 'POST').length;
    await page.reload({ waitUntil: 'networkidle' });
    await waitForCallCount(calls, call => call.pathname === '/api/stats/epic-cohort', cohortCallCountBeforeReload + 1);
    expect(await quarterValue('Start')).toBe('2026Q1');
    expect(await quarterValue('End')).toBe('2026Q3');
    expect(callsFor(calls, '/api/stats/epic-cohort', 'POST')[cohortCallCountBeforeReload].body).toMatchObject({
        startQuarter: '2026Q1',
        endQuarter: '2026Q3',
    });

    // Client-side Group By stays client-side: toggling it never re-fetches the cohort.
    const cohortRequestCountAfterReload = callsFor(calls, '/api/stats/epic-cohort', 'POST').length;
    const groupBy = cohortControls.locator('.stats-control-group', { hasText: 'Group By' }).getByRole('radiogroup');
    await expect(groupBy).toHaveClass(/eng-mode-control/);
    await expect(groupBy).not.toHaveClass(/stats-view-toggle/);
    await groupBy.getByRole('radio', { name: 'Month' }).click();
    await groupBy.getByRole('radio', { name: 'Quarter' }).click();
    await page.waitForTimeout(400);
    expect(callsFor(calls, '/api/stats/epic-cohort', 'POST').length).toBe(cohortRequestCountAfterReload);
    const groupByLayout = await groupBy.evaluate((node) => ({
        flexWrap: getComputedStyle(node).flexWrap,
        height: Math.round(node.getBoundingClientRect().height),
        buttonTops: Array.from(node.querySelectorAll('.segmented-control-button')).map((button) => Math.round(button.getBoundingClientRect().top)),
    }));
    expect(groupByLayout.flexWrap).toBe('nowrap');
    expect(groupByLayout.height).toBeLessThanOrEqual(42);
    expect(new Set(groupByLayout.buttonTops).size).toBe(1);

    await statsTabs.getByRole('radio', { name: 'Excluded Capacity' }).click();
    await waitForCallCount(calls, call => call.pathname === '/api/stats/excluded-capacity-source', 1);
    await expect(page.locator('.stats-view.open .effort-type-split-chart')).toBeVisible();
    await captureDomParity(page, 'stats-excludedCapacity', '.stats-panel');

    // Excluded Capacity shares the StatsRangeControl range group; no native Start/End select remains.
    const excludedRange = page.locator('[data-stats-range="excluded-capacity-sprint"]');
    await expect(excludedRange).toBeVisible();
    await expect(excludedRange.locator('select')).toHaveCount(0);
    const excludedEnd = excludedRange.getByRole('button', { name: 'End sprint' });
    await excludedEnd.click();
    await expect(excludedEnd).toHaveAttribute('aria-expanded', 'true');

    await statsTabs.getByRole('radio', { name: 'Mono vs Cross' }).click();
    await expect(page.locator('.stats-view.open')).toContainText('Team Cross Share');
    await expect(page.locator('.stats-view.open .excluded-capacity-line-chart')).toBeVisible();
    const monoCrossRange = page.locator('[data-stats-range="mono-cross-sprint"]');
    await expect(monoCrossRange).toBeVisible();
    await expect(monoCrossRange.locator('select')).toHaveCount(0);
    await captureDomParity(page, 'stats-monoCrossShare', '.stats-panel');
    await captureSmokeScreenshot(page, 'statistics-mono-cross');
    const monoCrossLegendColors = await legendColors('.stats-view.open .excluded-capacity-line-legend-item');

    // View-switch menu leak: returning to Excluded Capacity must not leave its End menu open.
    await statsTabs.getByRole('radio', { name: 'Excluded Capacity' }).click();
    await expect(excludedEnd).toHaveAttribute('aria-expanded', 'false');

    // Acceptance proof for the statistics color-consistency fix: Priority, Burndown, and
    // Mono vs Cross must resolve the same team to the same color via resolveStatsTeamColor.
    expect(burnoutLegendColors['Alpha Team']).toBe(priorityLegendColors['Alpha Team']);
    expect(monoCrossLegendColors['Alpha Team']).toBe(priorityLegendColors['Alpha Team']);
    expect(burnoutLegendColors['Beta Team']).toBe(priorityLegendColors['Beta Team']);
    expect(monoCrossLegendColors['Beta Team']).toBe(priorityLegendColors['Beta Team']);

    expect(apiMocks.unexpectedCalls).toEqual([]);
});

test('stats sprint range End panels keep long options inside the laptop viewport', async ({ page }) => {
    test.setTimeout(90000);
    const calls = [];
    const apiMocks = await installApiMocks(page, calls, {
        excludedCapacityEpics: ['BAU-EPIC'],
        sprints: [
            { id: selectedSprintId, name: selectedSprintName, state: 'active' },
            { id: longSprintId, name: longSprintName, state: 'future' },
        ],
    });
    await page.setViewportSize({ width: 1028, height: 760 });
    await page.addInitScript((prefs) => {
        window.localStorage.setItem('jira_dashboard_ui_prefs_v1', JSON.stringify(prefs));
    }, {
        selectedView: 'eng', selectedSprint: selectedSprintId, sprintName: selectedSprintName,
        activeGroupId: 'grp-default', selectedTeams: ['all'], showStats: true,
        statsView: 'excludedCapacity', excludedCapacityStartSprintId: String(selectedSprintId),
        excludedCapacityEndSprintId: String(selectedSprintId),
    });

    await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });
    await waitForCallCount(calls, call => call.pathname === '/api/stats/excluded-capacity-source', 1);
    const statsTabs = page.locator('.stats-panel.open .stats-view-toggle');
    const views = [
        { tab: 'Excluded Capacity', range: 'excluded-capacity-sprint', screenshot: 'statistics-excluded-capacity-range-laptop' },
        { tab: 'Mono vs Cross', range: 'mono-cross-sprint', screenshot: 'statistics-mono-cross-range-laptop' },
        { tab: 'Project Track', range: 'project-track-sprint', screenshot: 'statistics-project-track-range-laptop' },
    ];
    const panelResults = [];

    for (const view of views) {
        await page.setViewportSize({ width: 1280, height: 760 });
        await statsTabs.getByRole('radio', { name: view.tab, exact: true }).click();
        const range = page.locator(`.stats-view.open [data-stats-range="${view.range}"]`);
        await expect(range).toBeVisible();
        await page.setViewportSize({ width: 1028, height: 760 });
        await waitForVisualSettled(page);
        const endToggle = range.getByRole('button', { name: 'End sprint' });
        await endToggle.click();
        await waitForVisualSettled(page);
        const longOption = range.getByRole('listbox', { name: 'End sprint' })
            .getByRole('option', { name: longSprintName });
        await expect(longOption).toBeVisible();
        const panelBounds = await longOption.evaluate((node) => {
            const panel = node.closest('.sprint-dropdown-panel');
            const rect = panel.getBoundingClientRect();
            return {
                left: Math.round(rect.left), right: Math.round(rect.right),
                viewport: document.documentElement.clientWidth,
            };
        });
        await captureSmokeScreenshot(page, view.screenshot);
        await longOption.click();
        panelResults.push({ tab: view.tab, ...panelBounds });
        await expect(endToggle).toHaveAttribute('aria-expanded', 'false');
    }

    for (const panelBounds of panelResults) {
        expect(panelBounds.left).toBeGreaterThanOrEqual(16);
        expect(panelBounds.right).toBeLessThanOrEqual(panelBounds.viewport - 16);
    }

    expect(apiMocks.unexpectedCalls).toEqual([]);
});

test('Lead Times capacity exclusions re-slice locally and replace the legacy inclusive filter', async ({ page }) => {
    const calls = [];
    const issues = [
        { ...makeOpenCohortEpic(1), key: 'ADHOC-1', summary: 'Ad Hoc epic', capacityType: 'ad_hoc' },
        { ...makeOpenCohortEpic(2), key: 'BAU-EPIC', summary: 'Excluded capacity epic' },
        { ...makeOpenCohortEpic(3), key: 'PRODUCT-1', summary: 'Product epic', capacityType: 'product' },
    ];
    const apiMocks = await installApiMocks(page, calls, { cohortIssues: issues, excludedCapacityEpics: ['BAU-EPIC'] });
    await page.addInitScript((prefs) => {
        window.localStorage.setItem('jira_dashboard_ui_prefs_v1', JSON.stringify(prefs));
    }, {
        selectedView: 'eng', selectedSprint: selectedSprintId, sprintName: selectedSprintName,
        activeGroupId: 'grp-default', selectedTeams: ['all'], showStats: true, statsView: 'cohort',
        cohortStartQuarter: '2026Q1', cohortEndQuarter: '2026Q1', cohortCapacityFilter: 'ad_hoc',
    });
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });
    await waitForCallCount(calls, (call) => call.pathname === '/api/stats/epic-cohort', 1);
    const view = page.locator('.stats-view.open');
    await expect(view.getByText('Exclude', { exact: true })).toBeVisible();
    await expect(view.getByText('Ad Hoc', { exact: true })).toBeVisible();
    await expect(view.getByText('Excluded Capacity', { exact: true })).toBeVisible();
    await expect(view.getByText('Exclude Ad Hoc', { exact: true })).toHaveCount(0);
    await expect(view.getByText('Exclude Excluded Capacity', { exact: true })).toHaveCount(0);
    const excludeAdHoc = view.getByRole('checkbox', { name: 'Exclude Ad Hoc' });
    const excludeExcluded = view.getByRole('checkbox', { name: 'Exclude Excluded Capacity' });
    await expect(excludeAdHoc).not.toBeChecked();
    await expect(excludeExcluded).toBeChecked();
    await expect(view.getByText('ADHOC-1', { exact: true })).toBeVisible();
    await expect(view.getByText('BAU-EPIC', { exact: true })).toHaveCount(0);
    const requestCount = callsFor(calls, '/api/stats/epic-cohort', 'POST').length;
    await excludeAdHoc.check();
    await expect(view.getByText('ADHOC-1', { exact: true })).toHaveCount(0);
    await excludeExcluded.uncheck();
    await expect(view.getByText('BAU-EPIC', { exact: true })).toBeVisible();
    expect(callsFor(calls, '/api/stats/epic-cohort', 'POST').length).toBe(requestCount);
    await expect.poll(() => page.evaluate(() => {
        const stored = JSON.parse(window.localStorage.getItem('jira_dashboard_ui_prefs_v1') || '{}');
        return {
            excludeAdHoc: stored.cohortExcludeAdHoc,
            excludeCapacity: stored.cohortExcludeCapacity,
            hasLegacyKey: Object.prototype.hasOwnProperty.call(stored, 'cohortCapacityFilter'),
        };
    })).toEqual({ excludeAdHoc: true, excludeCapacity: false, hasLegacyKey: false });
    const saved = await page.evaluate(() => JSON.parse(window.localStorage.getItem('jira_dashboard_ui_prefs_v1') || '{}'));
    expect(saved).not.toHaveProperty('cohortCapacityFilter');
    await page.addInitScript((prefs) => {
        window.localStorage.setItem('jira_dashboard_ui_prefs_v1', JSON.stringify(prefs));
    }, saved);
    await page.reload({ waitUntil: 'networkidle' });
    // Scoped to the open Lead Times panel: other stats subviews (e.g. Project Track)
    // stay mounted in the DOM (hidden via opacity/max-height, not display:none) and
    // expose their own identically-labeled "Exclude Ad Hoc" checkbox.
    await expect(view.getByRole('checkbox', { name: 'Exclude Ad Hoc' })).toBeChecked();
    await expect(view.getByRole('checkbox', { name: 'Exclude Excluded Capacity' })).not.toBeChecked();
    expect(apiMocks.unexpectedCalls).toEqual([]);
});

const LEAD_TIMES_PREFS = {
    selectedView: 'eng', selectedSprint: selectedSprintId, sprintName: selectedSprintName,
    activeGroupId: 'grp-default', selectedTeams: ['all'], showPlanning: false, showScenario: false,
    showStats: true, statsView: 'cohort', cohortStartQuarter: '2026Q1', cohortEndQuarter: '2026Q1',
    cohortClosedStartQuarter: '2026Q1', cohortClosedEndQuarter: '2026Q1',
};

for (const dependency of ['groups-config', 'sprints']) {
    test(`Lead Times waits for ${dependency} and keeps one populated cohort after startup`, async ({ page }) => {
        const calls = [];
        const held = createDeferred();
        const release = createDeferred();
        const epic = makeOpenCohortEpic(1);
        await installApiMocks(page, calls, { cohortIssues: [epic], useCommittedDist: true });
        await page.route(`**/api/${dependency}*`, async route => {
            held.resolve();
            await release.promise;
            await route.fallback();
        }, { times: 1 });
        await page.addInitScript(prefs => {
            localStorage.setItem('jira_dashboard_ui_prefs_v1', JSON.stringify(prefs));
        }, LEAD_TIMES_PREFS);
        const reads = () => callsFor(calls, '/api/stats/epic-cohort', 'POST');
        try {
            await page.goto(appBaseUrl, { waitUntil: 'domcontentloaded' });
            await held.promise;
            await expect(page.locator('.stats-view.open .cohort-controls')).toBeVisible();
            // Keep the prerequisite pending beyond the 120 ms cohort debounce.
            await page.waitForTimeout(300);
            expect(reads()).toHaveLength(0);
        } finally {
            release.resolve();
        }
        await expect(page.locator('.stats-view.open').getByText(epic.key, { exact: true })).toBeVisible();
        expect(reads()).toHaveLength(1);
        expect(reads()[0].body.teamIds).toEqual(groupTeamIds);
    });
}

async function openLeadTimes(page, calls, options = {}, prefs = {}) {
    const apiMocks = await installApiMocks(page, calls, { useCommittedDist: true, ...options });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.addInitScript((value) => {
        window.localStorage.setItem('jira_dashboard_ui_prefs_v1', JSON.stringify(value));
    }, { ...LEAD_TIMES_PREFS, ...prefs });
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });
    return apiMocks;
}

// Element-level geometry of the Lead Times bar: row tops, group boxes, whether the painted label text
// stays inside its group (a text Range, because .controls-label is a block box), and control heights.
function leadTimesBarGeometry(page) {
    return page.locator('.stats-view.open .cohort-controls').evaluate((bar) => {
        const box = (node) => {
            const rect = node.getBoundingClientRect();
            return { left: Math.round(rect.left), top: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) };
        };
        const groups = [...bar.querySelectorAll(':scope > .stats-control-group')];
        const labels = groups.map((group) => {
            const label = group.querySelector(':scope > .controls-label');
            const range = document.createRange();
            range.selectNodeContents(label);
            const text = range.getBoundingClientRect();
            const groupBox = group.getBoundingClientRect();
            return { text: label.textContent, clipped: text.right > groupBox.right + 0.5 || text.left < groupBox.left - 0.5 };
        });
        const clipped = (node) => node.scrollWidth > node.clientWidth + 1;
        return {
            bar: box(bar),
            rowTops: [...new Set(groups.map((group) => box(group).top))],
            groups: groups.map(box),
            labels,
            selects: [...bar.querySelectorAll('select')].map((node) => ({ label: node.getAttribute('aria-label'), height: box(node).height, clipped: clipped(node) })),
            toggles: [...bar.querySelectorAll('.sprint-dropdown-toggle')].map((node) => ({ height: box(node).height, clipped: clipped(node) })),
            groupBy: bar.querySelector('.eng-mode-control') ? box(bar.querySelector('.eng-mode-control')) : null,
            exclusion: box(bar.querySelector('.cohort-exclusion-options')),
        };
    });
}

test('Lead Times mode switch swaps exactly one selection control and keeps the bar on one row', async ({ page }) => {
    const calls = [];
    const apiMocks = await openLeadTimes(page, calls, {
        cohortClosedIssues: Array.from({ length: 4 }, (_, index) => makeClosedCohortEpic(index)),
        cohortLastNIssues: Array.from({ length: 4 }, (_, index) => makeClosedCohortEpic(index)),
    });
    await waitForCallCount(calls, (call) => call.pathname === '/api/stats/epic-cohort', 1);
    const view = page.locator('.stats-view.open');
    const modeSelect = view.getByRole('combobox', { name: 'Lead Times mode' });
    await expect(view.getByRole('combobox', { name: 'Assignee' })).toHaveCount(0);

    const expectations = {
        created: { range: 'Created quarter', count: false },
        closed: { range: 'Closed quarter', count: false },
        last_n: { range: null, count: true },
    };
    const seen = {};
    for (const mode of ['created', 'closed', 'last_n']) {
        await modeSelect.selectOption(mode);
        await expect(modeSelect).toHaveValue(mode);
        if (mode !== 'created') await waitForCallCount(calls, (call) => call.pathname === '/api/stats/epic-cohort' && call.body?.mode === mode, 1);
        await expect(view.getByText('Loading lead time cohorts…')).toHaveCount(0);
        await waitForVisualSettled(page);
        const { range, count } = expectations[mode];
        await expect(view.locator('[data-stats-range="lead-times-quarter"]')).toHaveCount(range ? 1 : 0);
        if (range) await expect(view.locator('[data-stats-range="lead-times-quarter"] .controls-label')).toHaveText(range);
        await expect(view.getByRole('combobox', { name: 'Number of epics' })).toHaveCount(count ? 1 : 0);
        await expect(view.locator('.cohort-controls > .stats-control-group')).toHaveCount(5);
        await expect(view.locator('.cohort-controls .eng-mode-control')).toHaveCount(1);
        seen[mode] = await leadTimesBarGeometry(page);
        if (process.env.JEP_STATS_SCREENSHOT_DIR) {
            // Element captures (never fullPage) for the visual review of the swapped control and the heatmap.
            fs.mkdirSync(process.env.JEP_STATS_SCREENSHOT_DIR, { recursive: true });
            await view.locator('.cohort-controls').screenshot({ path: path.join(process.env.JEP_STATS_SCREENSHOT_DIR, `lead-times-bar-${mode}.png`) });
            await view.locator('.cohort-panel .cohort-section').first().screenshot({ path: path.join(process.env.JEP_STATS_SCREENSHOT_DIR, `lead-times-heatmap-${mode}.png`) });
        }
        // MRT021: every control keeps one row, a fixed height and a label that stays inside its group.
        expect(seen[mode].rowTops, `${mode} bar rows`).toHaveLength(1);
        expect(seen[mode].labels.filter((label) => label.clipped), `${mode} clipped labels`).toEqual([]);
        const projectSelect = seen[mode].selects.find((item) => item.label === 'Project');
        seen[mode].selects.forEach((item) => {
            expect(item.height, `${item.label} height`).toBe(projectSelect.height);
            expect(item.clipped, `${item.label} text clipped`).toBe(false);
        });
        seen[mode].toggles.forEach((item) => expect(item.clipped).toBe(false));
        if (seen[mode].toggles.length) expect(new Set(seen[mode].toggles.map((item) => item.height)).size).toBe(1);
    }
    // One row and one height in every mode; the stretchy selects may move the controls after them sideways.
    expect(seen.closed.bar.height).toBe(seen.created.bar.height);
    expect(seen.last_n.bar.height).toBe(seen.created.bar.height);
    expect(seen.closed.groupBy.height).toBe(seen.created.groupBy.height);
    expect(seen.last_n.groupBy.height).toBe(seen.created.groupBy.height);
    expect(seen.last_n.groups[0].left).toBe(seen.created.groups[0].left);

    await page.setViewportSize({ width: 1028, height: 812 });
    for (const mode of ['last_n', 'closed', 'created']) {
        await modeSelect.selectOption(mode);
        await waitForVisualSettled(page);
        const narrow = await leadTimesBarGeometry(page);
        expect(narrow.labels.filter((label) => label.clipped), `${mode} clipped labels at laptop width`).toEqual([]);
        narrow.selects.forEach((item) => expect(item.clipped, `${item.label} at laptop width`).toBe(false));
    }
    expect(apiMocks.unexpectedCalls).toEqual([]);
});

// A month heatmap with many columns used to widen its grid cell (min-width: auto on a grid item) past the
// Statistics panel, so the table was never scaled down and spilled out of the page. It must shrink into the panel.
for (const mode of ['last_n', 'created']) test(`Lead Times ${mode} heatmap with many month columns scales into its panel`, async ({ page }) => {
    const calls = [];
    const months = Array.from({ length: 24 }, (_, index) => `${2024 + Math.floor((index + 10) / 12)}-${String(((index + 10) % 12) + 1).padStart(2, '0')}-15`);
    const closedIssues = months.map((created, index) => makeClosedCohortEpic(index, { created, terminal: '2026-09-20' }));
    await openLeadTimes(page, calls, { cohortIssues: closedIssues, cohortLastNIssues: closedIssues, cohortWindowFull: false },
        { cohortMode: mode, cohortGroupBy: 'month', cohortStartQuarter: '2024Q1', cohortEndQuarter: '2026Q4' });
    await waitForCallCount(calls, (call) => call.pathname === '/api/stats/epic-cohort', 1);
    await page.setViewportSize({ width: 1000, height: 900 });
    const view = page.locator('.stats-view.open');
    await expect(view.locator('.cohort-grid thead th').nth(20)).toBeAttached();
    await waitForVisualSettled(page);
    const layout = await view.evaluate((node) => {
        const section = node.querySelector('.cohort-section-fullbleed').getBoundingClientRect();
        const frame = node.querySelector('.cohort-grid-scale-frame');
        return {
            viewRight: Math.round(node.getBoundingClientRect().right),
            sectionRight: Math.round(section.right),
            scaled: frame.classList.contains('is-scaled'),
            pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            columns: node.querySelectorAll('.cohort-grid thead th').length,
        };
    });
    if (process.env.JEP_STATS_SCREENSHOT_DIR) {
        fs.mkdirSync(process.env.JEP_STATS_SCREENSHOT_DIR, { recursive: true });
        await view.locator('.cohort-panel .cohort-section').first().screenshot({ path: path.join(process.env.JEP_STATS_SCREENSHOT_DIR, `lead-times-wide-heatmap-${mode}.png`) });
    }
    expect(layout.columns).toBeGreaterThan(20);
    expect(layout.sectionRight, 'the heatmap card stays inside the Statistics panel').toBeLessThanOrEqual(layout.viewRight + 1);
    expect(layout.scaled, 'a table wider than its card is scaled down').toBe(true);
    expect(layout.pageOverflow, 'the page must not scroll sideways').toBeLessThanOrEqual(0);
});

// MRT018 for the closed modes: Epics created years before they closed fall in the trailing overflow column instead of
// vanishing, and a long heatmap and a long Completed list stay inside the Statistics panel at desktop width.
for (const mode of ['closed', 'last_n']) for (const [width, height] of [[1280, 900]]) {
    test(`Lead Times ${mode} keeps long-lived Epics and long lists inside the panel at ${width}px`, async ({ page }) => {
        const calls = [];
        const epics = Array.from({ length: 40 }, (_, index) => makeClosedCohortEpic(index, {
            created: `${2021 + Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}-15`, terminal: '2026-09-20',
        }));
        const issues = { closed: 'cohortClosedIssues', last_n: 'cohortLastNIssues' }[mode];
        await openLeadTimes(page, calls, { [issues]: epics, cohortWindowFull: false },
            { cohortMode: mode, cohortLastN: 60, cohortGroupBy: 'month', cohortClosedStartQuarter: '2026Q3', cohortClosedEndQuarter: '2026Q3', cohortExcludeCapacity: false });
        await waitForCallCount(calls, (call) => call.body?.mode === mode, 1);
        await page.setViewportSize({ width, height });
        const view = page.locator('.stats-view.open');
        const grid = view.locator('.cohort-grid');
        await expect(grid.locator('thead th', { hasText: 'M+24+' })).toHaveCount(1);
        const rows = grid.locator('tbody tr');
        expect(await rows.count()).toBeGreaterThan(30);
        // Every Epic is in the overflow column: its cells sum to the 40 Epics, none lost past the 24-month budget.
        const overflowIndex = await grid.locator('thead th').evaluateAll((cells) => cells.findIndex((cell) => cell.textContent.includes('M+24+')));
        const overflowTotal = await rows.evaluateAll((trs, index) => trs.reduce((sum, row) => sum + (Number(row.children[index]?.textContent.trim()) || 0), 0), overflowIndex);
        expect(overflowTotal).toBe(40);

        const completed = view.locator('.cohort-section', { hasText: 'Completed Epics' });
        await expect(completed.locator('.cohort-open-row')).toHaveCount(30);
        await expect(completed.getByRole('button', { name: /Load 10 more from 40/ })).toBeVisible();
        await waitForVisualSettled(page);
        const layout = await completed.locator('.cohort-open-row').last().evaluate((lastRow) => {
            const statsPanel = document.querySelector('.stats-panel.open');
            const statsView = document.querySelector('.stats-view.open');
            const section = statsView.querySelector('.cohort-section-fullbleed').getBoundingClientRect();
            return {
                statsViewOverflow: getComputedStyle(statsView).overflow,
                statsViewMaxHeight: getComputedStyle(statsView).maxHeight,
                panelBottom: statsPanel.getBoundingClientRect().bottom + window.scrollY,
                lastRowBottom: lastRow.getBoundingClientRect().bottom + window.scrollY,
                documentHeight: document.documentElement.scrollHeight,
                sectionRight: Math.round(section.right),
                viewRight: Math.round(statsView.getBoundingClientRect().right),
            };
        });
        expect(layout.statsViewOverflow).toBe('visible');
        expect(layout.statsViewMaxHeight).toBe('none');
        expect(layout.panelBottom).toBeGreaterThanOrEqual(layout.lastRowBottom);
        expect(layout.documentHeight).toBeGreaterThanOrEqual(layout.lastRowBottom);
        expect(layout.sectionRight, 'the heatmap card stays inside the Statistics panel').toBeLessThanOrEqual(layout.viewRight + 1);
    });
}

test('Lead Times closed modes hide the open-work parts that Created shows', async ({ page }) => {
    const calls = [];
    await openLeadTimes(page, calls, {
        cohortIssues: [makeOpenCohortEpic(1), makeCompletedCohortEpic(1)],
        cohortClosedIssues: [makeClosedCohortEpic(1), makeClosedCohortEpic(2, { status: 'killed' })],
        cohortLastNIssues: [makeClosedCohortEpic(1), makeClosedCohortEpic(2, { status: 'killed' })],
    });
    await waitForCallCount(calls, (call) => call.pathname === '/api/stats/epic-cohort', 1);
    const view = page.locator('.stats-view.open');
    const modeSelect = view.getByRole('combobox', { name: 'Lead Times mode' });
    const chips = view.locator('.cohort-status-actions .stats-toggle');
    await expect(chips).toHaveText(['Done', 'In Progress', 'Killed', 'Incomplete', 'Postponed']);
    await expect(view.getByRole('heading', { name: 'Workflow Status', exact: true })).toBeVisible();
    await expect(view.locator('.cohort-section', { hasText: 'Open Epics (All Cohorts)' })).toHaveCount(1);
    await expect(view.locator('.cohort-grid th', { hasText: /^Open$/ })).toHaveCount(1);
    for (const mode of ['closed', 'last_n']) {
        await modeSelect.selectOption(mode);
        await waitForCallCount(calls, (call) => call.body?.mode === mode, 1);
        await expect(chips).toHaveText(['Done', 'Killed', 'Incomplete']);
        await expect(view.getByRole('heading', { name: 'Workflow Status', exact: true })).toHaveCount(0);
        await expect(view.locator('.cohort-section', { hasText: 'Open Epics' })).toHaveCount(0);
        await expect(view.locator('.cohort-grid th', { hasText: /^Open$/ })).toHaveCount(0);
        await expect(view.locator('.cohort-section', { hasText: 'Completed Epics' })).toHaveCount(1);
    }
});

test('Lead Times Postponed Epics never appear in the closed modes even with a saved Postponed toggle', async ({ page }) => {
    const calls = [];
    await openLeadTimes(page, calls, {
        cohortLastNIssues: [makeClosedCohortEpic(1), { ...makeClosedCohortEpic(2), key: 'PROD-POSTPONED-1', status: 'postponed', jiraStatus: 'Postponed' }],
    }, { cohortMode: 'last_n', cohortStatusToggles: { done: true, open: true, killed: true, incomplete: true, postponed: true } });
    await waitForCallCount(calls, (call) => call.body?.mode === 'last_n', 1);
    const view = page.locator('.stats-view.open');
    await expect(view.locator('.cohort-summary .stats-card').first().locator('.stat-value')).toHaveText('1');
    await expect(view.getByText('PROD-POSTPONED-1')).toHaveCount(0);
    await expect(view.locator('.cohort-status-actions .stats-toggle', { hasText: 'Postponed' })).toHaveCount(0);
});

test('Lead Times Last N counts after the filters and never refetches for N or a filter', async ({ page }) => {
    const calls = [];
    const done = Array.from({ length: 60 }, (_, index) => makeClosedCohortEpic(index));
    const killed = Array.from({ length: 10 }, (_, index) => makeClosedCohortEpic(100 + index, { status: 'killed' }));
    await openLeadTimes(page, calls, { cohortLastNIssues: [...done, ...killed], cohortWindowFull: true, cohortCeiling: 120 }, { cohortMode: 'last_n', cohortExcludeCapacity: false });
    await waitForCallCount(calls, (call) => call.body?.mode === 'last_n', 1);
    const view = page.locator('.stats-view.open');
    const total = view.locator('.cohort-summary .stats-card').first().locator('.stat-value');
    const lastN = view.getByRole('combobox', { name: 'Number of epics' });
    await expect(lastN).toHaveValue('30');
    await expect(total).toHaveText('30');
    await lastN.selectOption('60');
    await expect(total).toHaveText('60');
    await view.locator('.cohort-status-actions .stats-toggle', { hasText: 'Killed' }).click();
    await expect(total).toHaveText('60');
    await lastN.selectOption('30');
    await expect(view.getByText('KILLED', { exact: false }).first()).toBeAttached();
    await expect(total).toHaveText('30');
    expect(calls.filter((call) => call.pathname === '/api/stats/epic-cohort')).toHaveLength(1);

    // Fewer than N pass the filters inside a full window: say so, with the window's own ceiling.
    await view.locator('.cohort-status-actions .stats-toggle', { hasText: 'Done' }).click();
    await view.locator('.cohort-status-actions .stats-toggle', { hasText: 'Killed' }).click();
    await expect(total).toHaveText('0');
    await expect(view.getByText('Showing 0 of 30: filters leave fewer than 30 Epics in the most recent 120 closed.')).toBeVisible();
    expect(calls.filter((call) => call.pathname === '/api/stats/epic-cohort')).toHaveLength(1);
});

test('Lead Times never shows another mode data while a mode loads, and Project survives the round trip', async ({ page }) => {
    const calls = [];
    const hold = createDeferred();
    await openLeadTimes(page, calls, {
        cohortIssues: [makeOpenCohortEpic(1), makeOpenCohortEpic(2), makeCompletedCohortEpic(1), makeCompletedCohortEpic(2)],
        cohortClosedIssues: [makeClosedCohortEpic(1, { project: 'PROD' }), makeClosedCohortEpic(2, { project: 'TECH' })],
        cohortHold: { closed: hold },
    });
    await waitForCallCount(calls, (call) => call.pathname === '/api/stats/epic-cohort', 1);
    const view = page.locator('.stats-view.open');
    const modeSelect = view.getByRole('combobox', { name: 'Lead Times mode' });
    const project = view.getByRole('combobox', { name: 'Project' });
    await project.selectOption('TECH');
    await expect(view.getByText('TECH-DONE-2', { exact: true })).toBeVisible();
    await modeSelect.selectOption('closed');
    await waitForCallCount(calls, (call) => call.body?.mode === 'closed', 1);
    // The closed response is held: Created data, Created warnings and the empty message must not render.
    await expect(view.getByText('Loading lead time cohorts…')).toBeVisible();
    await expect(view.getByText('TECH-DONE-2', { exact: true })).toHaveCount(0);
    await expect(view.locator('.cohort-empty')).toHaveCount(0);
    hold.resolve();
    await expect(view.getByText('Loading lead time cohorts…')).toHaveCount(0);
    await expect(view.getByText('TECH-CLOSED-3', { exact: true })).toBeVisible();
    await modeSelect.selectOption('created');
    await expect(view.getByText('TECH-DONE-2', { exact: true })).toBeVisible();
    await expect(project).toHaveValue('TECH');
});

test('Lead Times states its scope and the closed empty message, outside the control bar', async ({ page }) => {
    const calls = [];
    await openLeadTimes(page, calls, { cohortClosedIssues: [], cohortScope: 'none' }, { cohortMode: 'closed' });
    await waitForCallCount(calls, (call) => call.body?.mode === 'closed', 1);
    const view = page.locator('.stats-view.open');
    const note = view.getByText('Scope: none configured (no Components or Teams)', { exact: true });
    await expect(note).toBeVisible();
    expect(await note.evaluate((node) => Boolean(node.closest('.cohort-controls')))).toBe(false);
    // The Completed Epics chart keeps its own empty message; the heatmap carries the closed-mode wording.
    await expect(view.locator('.cohort-section', { hasText: 'Cohort Heatmap' }).locator('.cohort-empty')).toHaveText('No closed epics in this scope.');
});

test('Lead Times sends one request shape per mode and does not refetch for a mode it has seen', async ({ page }) => {
    const calls = [];
    await openLeadTimes(page, calls, {
        cohortClosedIssues: [makeClosedCohortEpic(1)], cohortLastNIssues: [makeClosedCohortEpic(1)],
    });
    await waitForCallCount(calls, (call) => call.pathname === '/api/stats/epic-cohort', 1);
    const view = page.locator('.stats-view.open');
    const modeSelect = view.getByRole('combobox', { name: 'Lead Times mode' });
    const cohortBodies = () => callsFor(calls, '/api/stats/epic-cohort', 'POST').map((call) => call.body);
    await modeSelect.selectOption('closed');
    await waitForCallCount(calls, (call) => call.body?.mode === 'closed', 1);
    await modeSelect.selectOption('last_n');
    await waitForCallCount(calls, (call) => call.body?.mode === 'last_n', 1);
    await modeSelect.selectOption('created');
    await modeSelect.selectOption('closed');
    await modeSelect.selectOption('last_n');
    await page.waitForTimeout(400);
    const bodies = cohortBodies();
    expect(bodies).toHaveLength(3);
    expect(bodies[0]).not.toHaveProperty('mode');
    expect(bodies[0]).toMatchObject({ startQuarter: '2026Q1', endQuarter: '2026Q1', refresh: false });
    expect(bodies[1]).toMatchObject({ mode: 'closed', startQuarter: '2026Q1', endQuarter: '2026Q1', refresh: false });
    expect(bodies[2]).toMatchObject({ mode: 'last_n', refresh: false });
    expect(bodies[2]).not.toHaveProperty('startQuarter');
    expect(bodies[2]).not.toHaveProperty('endQuarter');
});

for (const mode of ['closed', 'last_n']) test(`Lead Times ${mode} Completed Epics link opens exactly the listed Epics, and no link above 250`, async ({ page }) => {
    const calls = [];
    const epics = (count) => Array.from({ length: count }, (_, index) => makeClosedCohortEpic(index));
    const issues = { closed: 'cohortClosedIssues', last_n: 'cohortLastNIssues' }[mode];
    await openLeadTimes(page, calls, { [issues]: epics(40), cohortWindowFull: false }, { cohortMode: mode, cohortLastN: 60 });
    await waitForCallCount(calls, (call) => call.body?.mode === mode, 1);
    const view = page.locator('.stats-view.open');
    const link = view.getByRole('link', { name: 'Open all completed epics in Jira' });
    await expect(link).toBeVisible();
    // 40 listed Epics, 30 visible rows: the link carries all 40, not only the visible page.
    await expect(view.locator('.cohort-section', { hasText: 'Completed Epics' }).locator('.cohort-open-row')).toHaveCount(30);
    const jql = decodeURIComponent(new URL(await link.getAttribute('href')).searchParams.get('jql'));
    const expected = epics(40).map((epic) => epic.key).sort();
    expect(jql).toBe(`key in (${expected.join(', ')})`);
    await expect(view.getByText('Too many epics to open in Jira as one list')).toHaveCount(0);

    // A Project filter narrows the chart and the link with it.
    await view.getByRole('combobox', { name: 'Project' }).selectOption('TECH');
    const narrowed = decodeURIComponent(new URL(await link.getAttribute('href')).searchParams.get('jql'));
    expect(narrowed).toBe(`key in (${expected.filter((key) => key.startsWith('TECH-')).join(', ')})`);
});

test('Lead Times closed modes drop the Completed Epics Jira link above 250 Epics and say why', async ({ page }) => {
    const calls = [];
    const epics = Array.from({ length: 251 }, (_, index) => makeClosedCohortEpic(index, { project: 'PROD' }));
    await openLeadTimes(page, calls, { cohortClosedIssues: epics }, { cohortMode: 'closed', cohortExcludeCapacity: false });
    await waitForCallCount(calls, (call) => call.body?.mode === 'closed', 1);
    const view = page.locator('.stats-view.open');
    await expect(view.locator('.cohort-summary .stats-card').first().locator('.stat-value')).toHaveText('251');
    await expect(view.getByRole('link', { name: 'Open all completed epics in Jira' })).toHaveCount(0);
    await expect(view.getByText('Too many epics to open in Jira as one list (limit 250).')).toBeVisible();
});

test('Statistics sprint range lists Sprints newest first, in the header Sprint selector order', async ({ page }) => {
    const calls = [];
    const sprints = [
        { id: 34627, name: '2026Q4', state: 'future', startDate: '2026-10-01', endDate: '2026-12-31' },
        { id: selectedSprintId, name: selectedSprintName, state: 'active', startDate: '2026-04-01', endDate: '2026-06-30' },
        { id: 34600, name: '2026Q1 Sprint 41', state: 'closed', startDate: '2026-01-01', endDate: '2026-03-31' },
        { id: 34500, name: '2025Q4 Sprint 40', state: 'closed', startDate: '2025-10-01', endDate: '2025-12-31' },
    ];
    await installApiMocks(page, calls, { excludedCapacityEpics: ['BAU-EPIC'], sprints });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.addInitScript((prefs) => {
        window.localStorage.setItem('jira_dashboard_ui_prefs_v1', JSON.stringify(prefs));
    }, {
        selectedView: 'eng',
        selectedSprint: selectedSprintId,
        sprintName: selectedSprintName,
        activeGroupId: 'grp-default',
        selectedTeams: ['all'],
        showStats: true,
        statsView: 'projectTrack',
        excludedCapacityStartSprintId: String(selectedSprintId),
        excludedCapacityEndSprintId: String(selectedSprintId),
    });
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });
    await waitForCallCount(calls, call => call.pathname === '/api/stats/excluded-capacity-source', 1);

    await page.locator('.view-selector .sprint-selector-control .sprint-dropdown-toggle').click();
    const headerNames = (await page.locator('.view-selector .sprint-selector-control .sprint-dropdown-option').allTextContents())
        .map(text => text.replace(/^\[[ACF]\]\s*/, ''));
    expect(headerNames).toEqual(['2026Q4', selectedSprintName, '2026Q1 Sprint 41', '2025Q4 Sprint 40']);
    await page.keyboard.press('Escape');

    const rangeGroup = page.locator('.stats-view.open [data-stats-range="project-track-sprint"]');
    for (const end of ['Start sprint', 'End sprint']) {
        const toggle = rangeGroup.getByRole('button', { name: end });
        await toggle.click();
        await expect(toggle).toHaveAttribute('aria-expanded', 'true');
        const rangeNames = await rangeGroup.getByRole('listbox', { name: end }).getByRole('option').allTextContents();
        expect(rangeNames).toEqual(headerNames);
        await toggle.press('Escape');
        await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    }
});

test('Project Track tab renders filter bar, totals, per-sprint and breakdown charts', async ({ page }) => {
    const calls = [];
    const apiMocks = await installApiMocks(page, calls, {
        excludedCapacityEpics: ['BAU-EPIC'],
    });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.addInitScript((prefs) => {
        window.localStorage.setItem('jira_dashboard_ui_prefs_v1', JSON.stringify(prefs));
    }, {
        selectedView: 'eng',
        selectedSprint: selectedSprintId,
        sprintName: selectedSprintName,
        activeGroupId: 'grp-default',
        selectedTeams: ['all'],
        showStats: true,
        statsView: 'projectTrack',
        excludedCapacityStartSprintId: String(selectedSprintId),
        excludedCapacityEndSprintId: String(selectedSprintId),
    });

    await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });
    await waitForCallCount(calls, call => call.pathname === '/api/stats/excluded-capacity-source', 1);

    const statsView = page.locator('.stats-view.open');
    await expect(statsView).toBeVisible();

    // Filter bar: shared sprint range control + capacity-side / mode segmented controls + exclusion toggles.
    const controls = statsView.locator('.project-track-controls');
    await expect(controls).toBeVisible();
    const rangeGroup = controls.locator('[data-stats-range="project-track-sprint"]');
    await expect(rangeGroup).toHaveAttribute('aria-label', 'Sprint range');
    await expect(rangeGroup.locator('.controls-label')).toHaveText('Sprint');
    const startToggle = rangeGroup.getByRole('button', { name: 'Start sprint' });
    await expect(startToggle).toHaveAttribute('aria-haspopup', 'listbox');
    await expect(startToggle).toHaveAttribute('aria-expanded', 'false');
    await startToggle.click();
    await expect(startToggle).toHaveAttribute('aria-expanded', 'true');
    const listbox = rangeGroup.getByRole('listbox', { name: 'Start sprint' });
    const option = listbox.getByRole('option', { name: selectedSprintName });
    const geometry = await option.evaluate((node) => {
        const panel = node.closest('.sprint-dropdown-panel').getBoundingClientRect();
        const toggle = node.closest('.sprint-dropdown').querySelector('.sprint-dropdown-toggle').getBoundingClientRect();
        const point = { x: panel.left + Math.min(12, panel.width / 2), y: panel.top + Math.min(12, panel.height / 2) };
        return {
            opensBelow: panel.top >= toggle.bottom,
            topHitIsPanel: node.closest('.sprint-dropdown-panel').contains(document.elementFromPoint(point.x, point.y)),
        };
    });
    expect(geometry.opensBelow).toBeTruthy();
    expect(geometry.topHitIsPanel).toBeTruthy();
    await option.click(); // normal, never force
    await expect(startToggle).toHaveAttribute('aria-expanded', 'false');
    await expect(startToggle).toBeFocused();
    await startToggle.click();
    await controls.getByRole('radio', { name: 'Epic' }).focus();
    await expect(startToggle).toHaveAttribute('aria-expanded', 'false');
    await startToggle.click();
    await controls.getByRole('radio', { name: 'Epic' }).click();
    await expect(startToggle).toHaveAttribute('aria-expanded', 'false');
    await startToggle.press('Enter');
    await expect(listbox).toBeVisible();
    await listbox.getByRole('option', { name: selectedSprintName }).press('Escape');
    await expect(startToggle).toHaveAttribute('aria-expanded', 'false');
    await expect(startToggle).toBeFocused();
    // Filter-bar groups never overlap: each control group's layout box stays clear of neighbours.
    const controlBoxes = await controls.evaluate((node) => {
        return Array.from(node.querySelectorAll(':scope > .stats-control-group')).map((group) => {
            const rect = group.getBoundingClientRect();
            return { top: Math.round(rect.top), left: Math.round(rect.left), right: Math.round(rect.right) };
        });
    });
    controlBoxes.forEach((box, index) => {
        const sameRowNeighbour = controlBoxes[index + 1];
        if (sameRowNeighbour && sameRowNeighbour.top === box.top) {
            expect(sameRowNeighbour.left).toBeGreaterThanOrEqual(box.right);
        }
    });
    // Real-rendering assertions: exclusion labels within their group and not overlapping the
    // MODE control — these catch overflowing nowrap text that getBoundingClientRect misses.
    // NOTE: a heading.scrollWidth > heading.clientWidth check was removed: a display:block
    // label with no overflow:hidden ancestor always has scrollWidth === clientWidth regardless
    // of the group width, so the check is tautologically false and cannot catch the
    // min-width:210px regression (with that regression groupClientWidth=210 > headingScrollWidth=71).
    // The two label assertions below are sufficient: they do fail on the broken layout.
    const renderChecks = await controls.evaluate((node) => {
        const exclusionGroup = node.querySelector('.project-track-exclusions');
        const modeGroup = Array.from(node.querySelectorAll(':scope > .stats-control-group')).find(
            (g) => g.querySelector('[aria-label="Mode"]')
        );
        const checkboxLabels = exclusionGroup
            ? Array.from(exclusionGroup.querySelectorAll('label.project-track-checkbox'))
            : [];
        const groupRight = exclusionGroup ? exclusionGroup.getBoundingClientRect().right : 0;
        const modeLeft = modeGroup ? modeGroup.getBoundingClientRect().left : Infinity;
        return {
            labelOverflows: checkboxLabels.map((lbl) => {
                const r = lbl.getBoundingClientRect().right;
                return { right: Math.round(r), groupRight: Math.round(groupRight), modeLeft: Math.round(modeLeft) };
            }),
        };
    });
    for (const lbl of renderChecks.labelOverflows) {
        expect(lbl.right, 'checkbox label must not overflow its group').toBeLessThanOrEqual(lbl.groupRight + 1);
        expect(lbl.right, 'checkbox label must not overlap MODE control').toBeLessThan(lbl.modeLeft);
    }
    const capacityControl = controls.getByRole('radiogroup', { name: 'Capacity side' });
    await expect(capacityControl).toHaveClass(/eng-mode-control/);
    await expect(capacityControl).not.toHaveClass(/stats-view-toggle/);
    await expect(capacityControl.getByRole('radio', { name: 'Product', exact: true })).toHaveAttribute('aria-checked', 'true');
    const modeControl = controls.getByRole('radiogroup', { name: 'Mode' });
    await expect(modeControl).toHaveClass(/eng-mode-control/);
    await expect(modeControl).not.toHaveClass(/stats-view-toggle/);
    await expect(modeControl.getByRole('radio', { name: 'Epic' })).toHaveAttribute('aria-checked', 'true');
    const segmentedChecks = await controls.evaluate((node) => {
        return Array.from(node.querySelectorAll('[role="radiogroup"]')).map((group) => {
            const groupRect = group.getBoundingClientRect();
            const buttonRects = Array.from(group.querySelectorAll('.segmented-control-button')).map((button) => button.getBoundingClientRect());
            const styles = window.getComputedStyle(group);
            return {
                ariaLabel: group.getAttribute('aria-label'),
                flexWrap: styles.flexWrap,
                height: Math.round(groupRect.height),
                buttonTops: buttonRects.map((rect) => Math.round(rect.top)),
            };
        });
    });
    for (const check of segmentedChecks.filter(item => item.ariaLabel === 'Capacity side' || item.ariaLabel === 'Mode')) {
        expect(check.flexWrap, `${check.ariaLabel} must use the shared single-row segmented control`).toBe('nowrap');
        expect(check.height, `${check.ariaLabel} must keep the shared segmented control height`).toBeLessThanOrEqual(42);
        expect(new Set(check.buttonTops).size, `${check.ariaLabel} buttons must stay on one row`).toBe(1);
    }
    // Scope lock: .eng-mode-control is the shared SegmentedControl hook, not the ENG mode
    // switch's private class. controls.css scrolls that switch internally below 760px, scoped to
    // .view-selector and .compact-sticky-header; these two controls sit outside both and must
    // keep the default overflow at the same width. (The Statistics view toggle is not a witness
    // here — stats/shell.css already gives it overflow-x: auto at every width.)
    await page.setViewportSize({ width: 1028, height: 900 });
    for (const label of ['Capacity side', 'Mode']) {
        expect(
            await controls.getByRole('radiogroup', { name: label }).evaluate(node => window.getComputedStyle(node).overflowX),
            `${label} must not inherit the ENG mode control narrow-viewport scroll rule`
        ).toBe('visible');
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    await expect(controls.getByText('Exclude Ad Hoc')).toBeVisible();
    await expect(controls.getByText('Exclude Excluded Capacity')).toBeVisible();
    // Mode label is "Mode", never "Metric".
    await expect(statsView).not.toContainText('Metric');

    await expect(statsView.locator('.project-track-mode-title')).toHaveCount(0);

    // Totals bar: product side, Epic mode => Committed 13 SP, Flexible 3 SP, total 16 SP.
    const totalsBar = statsView.locator('.project-track-totals .stacked-bar');
    await expect(totalsBar).toBeVisible();
    const totalsSegments = totalsBar.locator('.stacked-bar-segment span');
    await expect(totalsSegments.filter({ hasText: 'Committed 13 SP' })).toBeVisible();
    await expect(totalsSegments.filter({ hasText: 'Flexible 3 SP' })).toBeVisible();
    await expect(statsView.locator('.project-track-totals .stacked-bar-row-total')).toHaveText('16 SP');
    // No separate track legend: the bars carry the track names (#173).
    await expect(statsView.locator('.project-track-legend')).toHaveCount(0);

    // Per-sprint chart is HIDDEN when only one sprint is selected (single-sprint fixture):
    // it would be redundant with the range totals bar above.
    await expect(statsView.locator('.project-track-sprint-chart')).toHaveCount(0);
    await expect(statsView.getByText('Story points per sprint')).toHaveCount(0);

    // Breakdown chart under "By assignee" heading (Epic mode), rows by assignee.
    await expect(statsView.getByText('By assignee')).toBeVisible();
    const breakdownRows = statsView.locator('.project-track-card', { hasText: 'By assignee' }).locator('.stacked-bar-row');
    await expect(breakdownRows).toHaveCount(2);
    await expect(statsView.locator('.project-track-card', { hasText: 'By assignee' })).toContainText('Pat Product');
    await expect(statsView.locator('.project-track-card', { hasText: 'By assignee' })).toContainText('Sam BAU');

    // Time-in-phase section: present in Epic mode, has heading and stacked-bar rows.
    await waitForCallCount(calls, call => call.pathname === '/api/stats/project-track-phase-durations', 1);
    const phaseSection = statsView.locator('.project-track-phase-section');
    await expect(phaseSection).toBeVisible();
    await expect(phaseSection.getByRole('heading', { name: 'Time in Project Track phase' })).toBeVisible();
    // The stacked-bar container must exist and have rows (mock returns one row per epic key).
    await expect(phaseSection.locator('.stacked-bar')).toBeVisible();
    // Summary stats (avg days) are shown.
    await expect(phaseSection.locator('.project-track-phase-summary')).toBeVisible();

    // Item 3: each epic row label is a clickable Jira link (anchor, new tab, /browse/).
    const phaseEpicLink = phaseSection.locator('.stacked-bar-row .stacked-bar-row-label').first();
    await expect(phaseEpicLink).toBeVisible();
    const phaseEpicTag = await phaseEpicLink.evaluate(node => node.tagName);
    expect(phaseEpicTag).toBe('A');
    const phaseEpicHref = await phaseEpicLink.getAttribute('href');
    expect(phaseEpicHref).toContain('/browse/');
    expect(await phaseEpicLink.getAttribute('target')).toBe('_blank');
    expect(await phaseEpicLink.getAttribute('rel')).toContain('noopener');

    // Item 2: the phase "No track" segment reads "No track" (not "NULL (NO VALUE)") and is
    // painted with the SAME color resolveProjectTrackColor returns for the SP "No track"
    // segment. The single color source is asserted, not a magenta hash color. The util is
    // ESM; transpile it to CJS with the same esbuild the shell bundle uses, then require it
    // so the test reuses the real color source instead of a hardcoded hex.
    const noTrackColor = resolveProjectTrackColorFromSource('No track');
    const noTrackSegment = phaseSection
        .locator('.stacked-bar-segment', { hasText: 'No track' })
        .first();
    await expect(noTrackSegment).toBeVisible();
    await expect(phaseSection).not.toContainText('NULL (NO VALUE)');
    const segmentColor = await noTrackSegment.evaluate((node, expectedHex) => {
        const toRgb = (hex) => {
            const value = hex.replace('#', '');
            const int = parseInt(value, 16);
            return `rgb(${(int >> 16) & 255}, ${(int >> 8) & 255}, ${int & 255})`;
        };
        const declared = getComputedStyle(node).getPropertyValue('--stacked-bar-color').trim();
        return {
            declaredColor: declared,
            expectedRgb: toRgb(expectedHex),
            backgroundColor: getComputedStyle(node).backgroundColor,
        };
    }, noTrackColor);
    expect(segmentColor.declaredColor).toBe(noTrackColor);
    expect(segmentColor.backgroundColor).toBe(segmentColor.expectedRgb);

    await captureDomParity(page, 'stats-projectTrack', '.stats-panel');
    await captureStatsParityScreenshots(page, 'stats-projectTrack');
    await captureSmokeScreenshot(page, 'statistics-project-track-epic');

    // Toggle Capacity side -> Tech (only TECH-EPIC, Committed 4 SP, no Flexible).
    await capacityControl.getByRole('radio', { name: 'Tech', exact: true }).click();
    await expect(statsView.locator('.project-track-totals .stacked-bar-row-total')).toHaveText('4 SP');
    await expect(totalsSegments.filter({ hasText: 'Flexible' })).toHaveCount(0);

    // Toggle Capacity side -> Tech + Product (Committed 17, Flexible 3, total 20).
    await capacityControl.getByRole('radio', { name: 'Tech + Product' }).click();
    await expect(statsView.locator('.project-track-totals .stacked-bar-row-total')).toHaveText('20 SP');
    await expect(totalsSegments.filter({ hasText: 'Committed 17 SP' })).toBeVisible();

    // Switch Mode -> Team: heading switches to By team, rows now per team.
    await modeControl.getByRole('radio', { name: 'Team' }).click();
    await expect(statsView.getByRole('radiogroup', { name: 'Mode' }).getByRole('radio', { name: 'Team' })).toBeChecked();
    await expect(statsView.getByText('By team')).toBeVisible();
    await expect(statsView.getByText('By assignee')).toHaveCount(0);
    const teamRows = statsView.locator('.project-track-card', { hasText: 'By team' }).locator('.stacked-bar-row');
    await expect(teamRows).toHaveCount(2);
    // Item 4: team rows are labelled by the story's real team NAME, not the group teamLabels id.
    const byTeamCard = statsView.locator('.project-track-card', { hasText: 'By team' });
    await expect(byTeamCard).toContainText('Alpha Team');
    await expect(byTeamCard).toContainText('Beta Team');
    await expect(byTeamCard).not.toContainText('alpha_label');
    await expect(byTeamCard).not.toContainText('beta_label');

    // Time-in-phase section: ABSENT in Team mode.
    await expect(statsView.locator('.project-track-phase-section')).toHaveCount(0);

    await captureSmokeScreenshot(page, 'statistics-project-track-team');
    expect(apiMocks.unexpectedCalls).toEqual([]);
});

test('Project Track excludes closed epics and links No track assignee segments to Jira epics', async ({ page }) => {
    const calls = [];
    const sourceIssues = [
        makeExcludedCapacityIssue({
            key: 'OPEN-STORY', epicKey: 'OPEN-EPIC', epicSummary: 'Open epic', teamId: 'team-alpha',
            teamName: 'Alpha Team', points: 3, projectKey: 'PROD', epicProjectTrack: null,
            epicAssignee: 'Dana Owner', epicStatus: 'In Progress',
        }),
        ...['Done', 'Killed', 'Incomplete'].map((epicStatus, index) => makeExcludedCapacityIssue({
            key: `CLOSED-STORY-${index + 1}`, epicKey: `CLOSED-EPIC-${index + 1}`,
            epicSummary: `${epicStatus} epic`, teamId: 'team-alpha', teamName: 'Alpha Team',
            points: 5 + index, projectKey: 'PROD', epicProjectTrack: null,
            epicAssignee: 'Dana Owner', epicStatus,
        })),
    ];
    const apiMocks = await installApiMocks(page, calls, {
        excludedCapacitySourceIssues: sourceIssues,
        useCommittedDist: true,
    });
    await page.addInitScript((prefs) => {
        window.localStorage.setItem('jira_dashboard_ui_prefs_v1', JSON.stringify(prefs));
    }, {
        selectedView: 'eng', selectedSprint: selectedSprintId, sprintName: selectedSprintName,
        activeGroupId: 'grp-default', selectedTeams: ['all'], showStats: true,
        statsView: 'projectTrack', excludedCapacityStartSprintId: String(selectedSprintId),
        excludedCapacityEndSprintId: String(selectedSprintId),
    });

    await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });
    await waitForCallCount(calls, call => call.pathname === '/api/stats/excluded-capacity-source', 1);

    const statsView = page.locator('.stats-view.open');
    await expect(statsView.locator('.project-track-totals .stacked-bar-row-total')).toHaveText('3 SP');
    const noTrackLink = statsView.getByRole('link', { name: "Open Dana Owner's no-track epics in Jira" });
    await expect(noTrackLink).toBeVisible();
    await expect(noTrackLink).toHaveAttribute('target', '_blank');
    const noTrackJql = decodeURIComponent(new URL(await noTrackLink.getAttribute('href')).searchParams.get('jql'));
    expect(noTrackJql).toBe('key in (OPEN-EPIC)');
    expect(noTrackJql).not.toContain('CLOSED-EPIC');
    expect(apiMocks.unexpectedCalls).toEqual([]);
});

// #262: Team mode strips split each track segment by Story status using Board columns.
const stripBoardColumns = Array.from({ length: 12 }, (_, index) => ({
    id: `col-${String(index + 1).padStart(8, '0')}`,
    name: index === 11 ? 'Done' : `Stage ${index + 1}`,
    colour: ['#8c8c8c', '#b37feb', '#597ef7', '#13c2c2', '#52c41a', '#e8a11d', '#ff4d4f'][index % 7],
    star: false, min: null, max: null,
    statuses: index === 11 ? ['Done'] : [`Stage ${index + 1}`],
}));

function makeStripTeamIssues() {
    const issues = [];
    for (let team = 1; team <= 12; team += 1) {
        const teamId = `team-${String(team).padStart(2, '0')}`;
        const teamName = team === 3 ? 'Platform Reliability and Developer Experience Engineering Team' : `Team ${String(team).padStart(2, '0')}`;
        const base = { teamId, teamName, projectKey: 'PROD', epicAssignee: 'Dana Owner' };
        const add = (suffix, points, epicProjectTrack, epicStatus, extra = {}) => issues.push(makeExcludedCapacityIssue({
            ...base, key: `S${team}-${suffix}`, epicKey: extra.noEpic ? null : `E${team}-${suffix}`,
            epicSummary: `Epic ${team}-${suffix}`, points, epicProjectTrack, epicStatus, status: extra.status || epicStatus,
        }));
        add('C1', 3 + team * 1.5, 'Committed', `Stage ${(team % 11) + 1}`);
        add('C2', 2.5, 'Committed', 'Done', { status: 'Stage 2' });
        if (team !== 5) add('F1', team === 1 ? 0.5 : 1 + team / 4, 'Flexible', 'Stage 2');
        if (team % 4 === 0) add('N1', 2, null, 'Stage 3');
    }
    const alpha = { teamId: 'team-01', teamName: 'Team 01', projectKey: 'PROD', epicAssignee: 'Dana Owner' };
    issues.push(
        makeExcludedCapacityIssue({ ...alpha, key: 'S1-KILLED', epicKey: 'E1-C1', epicSummary: 'Epic 1-C1', points: 50, epicProjectTrack: 'Committed', epicStatus: 'Stage 2', status: 'Killed' }),
        makeExcludedCapacityIssue({ ...alpha, key: 'S1-KILLED-EPIC', epicKey: 'E1-K', epicSummary: 'Killed epic', points: 40, epicProjectTrack: 'Committed', epicStatus: 'Killed' }),
        makeExcludedCapacityIssue({ ...alpha, key: 'S1-UNLISTED', epicKey: 'E1-U', epicSummary: 'Unlisted status epic', points: 1, epicProjectTrack: 'Committed', epicStatus: 'Done', status: 'Parked' }),
        makeExcludedCapacityIssue({ ...alpha, key: 'S1-NOEPIC', epicKey: null, epicSummary: '', points: 2, epicProjectTrack: null, status: 'Done' }),
    );
    return issues;
}

async function openProjectTrackStrips(page, calls, { board = stripBoardColumns, width = 1280,
    issues = makeStripTeamIssues(), teamIds = groupTeamIds, selectedTeams = ['all'], analyticsContext, authMode, sprints } = {}) {
    const apiMocks = await installApiMocks(page, calls, {
        excludedCapacitySourceIssues: issues,
        analyticsContext,
        authMode,
        sprints,
        groups: [{
            id: 'grp-default', name: 'Default', teamIds, teamLabels: {}, excludedCapacityEpics: [],
            ...(board ? { board: { columns: board } } : {}),
        }],
    });
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript((prefs) => {
        window.localStorage.setItem('jira_dashboard_ui_prefs_v1', JSON.stringify(prefs));
    }, {
        selectedView: 'eng', selectedSprint: selectedSprintId, sprintName: selectedSprintName,
        activeGroupId: 'grp-default', selectedTeams, showStats: true, statsView: 'projectTrack',
        projectTrackMode: 'team',
        excludedCapacityStartSprintId: String(selectedSprintId), excludedCapacityEndSprintId: String(selectedSprintId),
    });
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });
    await waitForCallCount(calls, call => call.pathname === '/api/stats/excluded-capacity-source', 1);
    const statsView = page.locator('.stats-view.open');
    await expect(statsView.getByRole('radiogroup', { name: 'Mode' }).getByRole('radio', { name: 'Team' })).toBeChecked();
    return { apiMocks, statsView };
}

async function readStripGeometry(card) {
    return card.locator('.stacked-bar-row').evaluateAll((rows) => rows.map((row) => {
        const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, height: r.height }; };
        return {
            label: row.querySelector('.stacked-bar-row-label')?.textContent || '',
            segments: [...row.querySelectorAll('.stacked-bar-track .stacked-bar-segment')].map(box),
            strips: [...row.querySelectorAll('.stacked-bar-strips .stacked-bar-strip')].map((strip) => ({
                ...box(strip),
                parts: [...strip.querySelectorAll('.stacked-bar-strip-part')].map((part) => part.getBoundingClientRect().width),
                contentWidth: strip.clientWidth,
            })),
        };
    }));
}

test('Project Track Team mode strips split each track by Board column with a hover-only readout', async ({ page }) => {
    const calls = [];
    const { apiMocks, statsView } = await openProjectTrackStrips(page, calls);
    const totalsCard = statsView.locator('.project-track-totals');
    const byTeamCard = statsView.locator('.project-track-card', { hasText: 'By team' });
    await expect(byTeamCard.locator('.stacked-bar-row')).toHaveCount(12);

    // Killed stories and stories under Killed Epics are excluded; Done Epics count in Team mode.
    const teamOne = byTeamCard.locator('.stacked-bar-row', { hasText: 'Team 01' });
    await expect(teamOne.locator('.stacked-bar-row-total')).toHaveText('10.5 SP');
    await expect(statsView.locator('.project-track-legend')).toHaveCount(0);
    await expect(statsView.locator('.project-track-card').filter({ hasText: /\bleft\b/i })).toHaveCount(0);

    // Every strip matches its segment's edges, is 7px high, and its parts follow SP shares.
    for (const card of [totalsCard, byTeamCard]) {
        const rows = await readStripGeometry(card);
        for (const row of rows) {
            expect(row.strips.length, row.label).toBe(row.segments.length);
            row.segments.forEach((segment, index) => {
                const strip = row.strips[index];
                expect(Math.abs(strip.left - segment.left), `${row.label} left ${index}`).toBeLessThanOrEqual(1);
                expect(Math.abs(strip.right - segment.right), `${row.label} right ${index}`).toBeLessThanOrEqual(1);
                expect(strip.height).toBeCloseTo(7, 0);
                const drawn = strip.parts.reduce((sum, width) => sum + width, 0);
                expect(Math.abs(drawn - strip.contentWidth), `${row.label} parts ${index}`).toBeLessThanOrEqual(1);
            });
        }
    }
    // Team 01 Committed = 4.5 + 2.5 (Story Stage 2, despite its Done Epic) + 1 (Parked → first column).
    const teamOneCommitted = teamOne.locator('.stacked-bar-strip').first();
    const partWidths = await teamOneCommitted.locator('.stacked-bar-strip-part').evaluateAll((parts) => parts.map((part) => part.getBoundingClientRect().width));
    const contentWidth = await teamOneCommitted.evaluate((node) => node.clientWidth);
    expect(partWidths.map((width) => Math.round((width / contentWidth) * 100))).toEqual([13, 88]);

    // Hover: title, track line, then one line per Board column (0 SP included).
    await teamOneCommitted.hover();
    const readout = page.locator('.stacked-bar-readout');
    await expect(readout).toBeVisible();
    await expect(readout.locator('strong')).toHaveText('Team 01');
    const lines = await readout.locator('span').allTextContents();
    expect(lines[0]).toBe('Committed: 8 SP');
    expect(lines.slice(1)).toEqual([
        'Stage 1 1 SP', 'Stage 2 7 SP', ...Array.from({ length: 9 }, (_, i) => `Stage ${i + 3} 0 SP`), 'Done 0 SP',
    ]);
    const readoutClip = await readout.evaluate((node) => [...node.children].every((child) => child.scrollWidth <= child.clientWidth + 1));
    expect(readoutClip).toBeTruthy();

    // A readout near the bottom-right edge stays inside the viewport.
    const lastRowStrip = byTeamCard.locator('.stacked-bar-row').last().locator('.stacked-bar-strip').last();
    await lastRowStrip.scrollIntoViewIfNeeded();
    const lastBox = await lastRowStrip.boundingBox();
    await page.mouse.move(lastBox.x + lastBox.width - 2, lastBox.y + 3);
    const bounds = await readout.evaluate((node) => {
        const r = node.getBoundingClientRect();
        return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: window.innerWidth, height: window.innerHeight };
    });
    expect(bounds.left).toBeGreaterThanOrEqual(0);
    expect(bounds.top).toBeGreaterThanOrEqual(0);
    expect(bounds.right).toBeLessThanOrEqual(bounds.width);
    expect(bounds.bottom).toBeLessThanOrEqual(bounds.height);

    // Keyboard focus shows the same readout; clicking does nothing and fires no request.
    await page.mouse.move(0, 0);
    await teamOneCommitted.focus();
    await expect(readout.locator('strong')).toHaveText('Team 01');
    const callCount = calls.length;
    const urlBefore = page.url();
    await teamOneCommitted.click();
    expect(page.url()).toBe(urlBefore);

    // Segments keep their colour on hover and do not lift.
    const segment = teamOne.locator('.stacked-bar-segment').first();
    await segment.hover();
    await expect.poll(() => segment.evaluate((node) => getComputedStyle(node).transform)).toBe('none');

    await page.mouse.move(0, 0);
    await waitForVisualSettled(page);
    await statsView.screenshot({ path: `${screenshotDir}/statistics-project-track-strips-1280.png` });
    await teamOneCommitted.hover();
    await waitForVisualSettled(page);
    await page.screenshot({ path: `${screenshotDir}/statistics-project-track-strips-readout.png` });

    // Epic mode: no strips, closed Epics excluded again; switching back adds no request beyond the phase fetch.
    const modeControl = statsView.locator('.project-track-controls').getByRole('radiogroup', { name: 'Mode' });
    await modeControl.getByRole('radio', { name: 'Epic' }).click();
    await expect(statsView.getByRole('radiogroup', { name: 'Mode' }).getByRole('radio', { name: 'Epic' })).toBeChecked();
    await expect(statsView.locator('.stacked-bar-strip')).toHaveCount(0);
    await waitForCallCount(calls, call => call.pathname === '/api/stats/project-track-phase-durations', 1);
    await expect(statsView.locator('.project-track-phase-section .project-track-phase-summary')).toBeVisible();
    await expect(statsView.locator('.project-track-phase-section .stacked-bar-row').first()).toBeVisible();
    const phasePath = (call) => call.pathname !== '/api/stats/excluded-capacity-source' && call.pathname.startsWith('/api/stats/');
    await page.waitForLoadState('networkidle');
    const afterEpic = calls.length;
    await modeControl.getByRole('radio', { name: 'Team' }).click();
    await modeControl.getByRole('radio', { name: 'Epic' }).click();
    await modeControl.getByRole('radio', { name: 'Team' }).click();
    await expect(byTeamCard.locator('.stacked-bar-strip').first()).toBeVisible();
    await byTeamCard.locator('.stacked-bar-strip').first().hover();
    await page.waitForLoadState('networkidle');
    expect(calls.slice(afterEpic)).toEqual([]);
    expect(calls.slice(callCount, afterEpic).every(phasePath)).toBeTruthy();
    expect(apiMocks.unexpectedCalls).toEqual([]);
});

test('Project Track strips fall back to the default board and stay aligned at laptop width', async ({ page }) => {
    const calls = [];
    const { apiMocks, statsView } = await openProjectTrackStrips(page, calls, { board: null, width: 1028 });
    const byTeamCard = statsView.locator('.project-track-card', { hasText: 'By team' });
    await expect(byTeamCard.locator('.stacked-bar-row')).toHaveCount(12);

    const teamOneCommitted = byTeamCard.locator('.stacked-bar-row', { hasText: 'Team 01' }).locator('.stacked-bar-strip').first();
    await teamOneCommitted.hover();
    const lines = await page.locator('.stacked-bar-readout span').allTextContents();
    // Stage/Parked Story statuses → To Do; the orphan Story makes Done observable.
    expect(lines).toEqual(['Committed: 8 SP', 'To Do 8 SP', 'Done 0 SP']);
    const orphanStrip = byTeamCard.locator('.stacked-bar-row', { hasText: 'Team 01' }).locator('.stacked-bar-strip').last();
    await orphanStrip.hover();
    await expect(page.locator('.stacked-bar-readout')).toContainText('No track: 2 SP');
    await expect(page.locator('.stacked-bar-readout')).toContainText('Done 2 SP');

    const rows = await readStripGeometry(byTeamCard);
    for (const row of rows) {
        row.segments.forEach((segment, index) => {
            expect(Math.abs(row.strips[index].left - segment.left), row.label).toBeLessThanOrEqual(1);
            expect(Math.abs(row.strips[index].right - segment.right), row.label).toBeLessThanOrEqual(1);
        });
    }
    const pageOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(pageOverflow).toBeLessThanOrEqual(0);

    await page.mouse.move(0, 0);
    await waitForVisualSettled(page);
    await statsView.screenshot({ path: `${screenshotDir}/statistics-project-track-strips-laptop.png` });
    expect(apiMocks.unexpectedCalls).toEqual([]);
});

for (const width of [1280]) test(`Project Track hides duplicate totals for one selected team at ${width}px`, async ({ page }) => {
    const calls = [];
    const sourceIssues = [
        makeExcludedCapacityIssue({ key: 'DEMO-1', epicKey: 'DEMO-E1', epicSummary: 'Shared Epic', teamId: 'team-alpha', teamName: 'Alpha Team',
            points: 3, projectKey: 'PROD', epicProjectTrack: 'Committed', epicStatus: 'In Progress', status: 'Done' }),
        makeExcludedCapacityIssue({ key: 'DEMO-2', epicKey: 'DEMO-E1', epicSummary: 'Shared Epic', teamId: 'team-alpha', teamName: 'Alpha Team',
            points: 2, projectKey: 'PROD', epicProjectTrack: 'Committed', epicStatus: 'In Progress', status: 'In Progress' }),
    ];
    const laterStory = makeExcludedCapacityIssue({ key: 'DEMO-3', epicKey: 'DEMO-E2', epicSummary: 'Later Epic', teamId: 'team-alpha', teamName: 'Alpha Team',
        points: 3, projectKey: 'PROD', epicProjectTrack: 'Flexible', epicStatus: 'To Do', status: 'To Do' });
    laterStory.fields.customfield_10101 = [{ id: longSprintId, name: longSprintName }];
    sourceIssues.push(laterStory);
    const { apiMocks, statsView } = await openProjectTrackStrips(page, calls, {
        board: null, width, selectedTeams: ['team-alpha'],
        issues: scope => sourceIssues.filter(issue => scope.sprintIds.map(String).includes(String(issue.fields.customfield_10101[0].id))
            && scope.teamIds.includes(issue.fields.teamId)),
        analyticsContext: { enabled: true }, authMode: 'atlassian_oauth',
        sprints: [
            { id: selectedSprintId, name: selectedSprintName, state: 'active' },
            { id: longSprintId, name: longSprintName, state: 'future' },
        ],
    });
    const byTeamCard = statsView.locator('.project-track-card', { hasText: 'By team' });
    await expect(byTeamCard.locator('.stacked-bar-row-total')).toHaveText('5 SP');
    await page.mouse.move(0, 0);
    await waitForVisualSettled(page);
    await statsView.screenshot({ path: `${screenshotDir}/statistics-project-track-single-team-${width}.png` });
    await expect(statsView.locator('.project-track-totals')).toHaveCount(0);
    const events = () => page.evaluate(() => window.dataLayer.filter(entry => entry.event === 'userevent'));
    const beforeHover = await events();
    await byTeamCard.locator('.stacked-bar-strip').first().hover();
    await expect(page.locator('.stacked-bar-readout span')).toHaveText(['Committed: 5 SP', 'In Progress 2 SP', 'Done 3 SP']);
    expect(await events()).toEqual(beforeHover);

    // Hiding the duplicate total must preserve a useful multi-sprint chart.
    const range = statsView.locator('[data-stats-range="project-track-sprint"]');
    await range.getByRole('button', { name: 'End sprint', exact: true }).click();
    await range.getByRole('option', { name: longSprintName, exact: true }).click();
    await expect(statsView.locator('.project-track-sprint-chart')).toBeVisible();
    await expect(byTeamCard.locator('.stacked-bar-row-total')).toHaveText('8 SP');
    await expect(statsView.locator('.project-track-totals')).toHaveCount(0);
    await range.getByRole('button', { name: 'End sprint', exact: true }).click();
    await range.getByRole('option', { name: selectedSprintName, exact: true }).click();
    await expect(byTeamCard.locator('.stacked-bar-row-total')).toHaveText('5 SP');

    // Two selected teams still need a summary, even when only one has Story Points.
    const teams = page.locator('.view-selector .team-dropdown').first();
    await teams.locator('.team-dropdown-toggle').click();
    await teams.getByRole('checkbox', { name: 'Beta Team', exact: true }).check();
    await teams.locator('.team-dropdown-toggle').click();
    await expect(statsView.locator('.project-track-totals .stacked-bar-row-total')).toHaveText('5 SP');
    await expect(byTeamCard.locator('.stacked-bar-row')).toHaveCount(1);
    await teams.locator('.team-dropdown-toggle').click();
    await teams.getByRole('checkbox', { name: 'Beta Team', exact: true }).uncheck();
    await teams.locator('.team-dropdown-toggle').click();
    await expect(statsView.locator('.project-track-totals')).toHaveCount(0);

    const mode = statsView.getByRole('radiogroup', { name: 'Mode' });
    await mode.getByRole('radio', { name: 'Epic', exact: true }).click();
    await expect(statsView.locator('.project-track-totals')).toHaveCount(1);
    await expect(statsView.locator('.stacked-bar-strip')).toHaveCount(0);
    expect((await events()).some(entry => entry.event_name === 'stats_action' && entry.workflow_action === 'mode_change')).toBeTruthy();
    expect(apiMocks.unexpectedCalls).toEqual([]);
});

test('Lead Times caps long epic lists with load more and keeps overflow scrollable', async ({ page }) => {
    const calls = [];
    const apiMocks = await installApiMocks(page, calls, {
        cohortIssues: [
            ...Array.from({ length: 45 }, (_, index) => makeOpenCohortEpic(index)),
            ...Array.from({ length: 45 }, (_, index) => makeCompletedCohortEpic(index)),
        ],
        useCommittedDist: true,
    });
    await page.setViewportSize({ width: 1280, height: 760 });
    await page.addInitScript((prefs) => {
        window.localStorage.setItem('jira_dashboard_ui_prefs_v1', JSON.stringify(prefs));
    }, {
        selectedView: 'eng',
        selectedSprint: selectedSprintId,
        sprintName: selectedSprintName,
        activeGroupId: 'grp-default',
        selectedTeams: ['all'],
        showPlanning: false,
        showScenario: false,
        showStats: true,
        statsView: 'cohort',
        cohortStartQuarter: '2026Q1',
        cohortEndQuarter: '2026Q1',
    });

    await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });
    await waitForCallCount(calls, call => call.pathname === '/api/stats/epic-cohort', 1);

    const openSection = page.locator('.cohort-section', { hasText: 'Open Epics (All Cohorts)' }).first();
    const openRows = openSection.locator('.cohort-open-row');
    await expect(openRows).toHaveCount(30);
    const loadMoreButton = openSection.getByRole('button', { name: /Load 15 more from 45 open epics/ });
    await expect(loadMoreButton).toBeVisible();

    const layout = await openRows.last().evaluate((lastRow) => {
        const statsPanel = document.querySelector('.stats-panel.open');
        const statsView = document.querySelector('.stats-view.open');
        const statsRect = statsPanel?.getBoundingClientRect();
        const rowRect = lastRow.getBoundingClientRect();
        return {
            statsMaxHeight: statsPanel ? getComputedStyle(statsPanel).maxHeight : '',
            statsViewMaxHeight: statsView ? getComputedStyle(statsView).maxHeight : '',
            statsViewOverflow: statsView ? getComputedStyle(statsView).overflow : '',
            documentHeight: document.documentElement.scrollHeight,
            viewportHeight: window.innerHeight,
            statsPanelHeight: statsRect?.height || 0,
            statsPanelBottom: statsRect ? statsRect.bottom + window.scrollY : 0,
            lastRowBottom: rowRect.bottom + window.scrollY,
        };
    });
    expect(layout.statsMaxHeight).toBe('none');
    expect(layout.statsViewMaxHeight).toBe('none');
    expect(layout.statsViewOverflow).toBe('visible');
    expect(layout.documentHeight).toBeGreaterThan(layout.viewportHeight);
    expect(layout.documentHeight).toBeGreaterThanOrEqual(layout.lastRowBottom);
    expect(layout.statsPanelBottom).toBeGreaterThanOrEqual(layout.lastRowBottom);

    await loadMoreButton.click();
    await expect(openRows).toHaveCount(45);

    const completedSection = page.locator('.cohort-section', { hasText: 'Completed Epics — Lead Time (All Cohorts)' }).first();
    const completedRows = completedSection.locator('.cohort-open-row');
    await expect(completedRows).toHaveCount(30);
    const completedLoadMoreButton = completedSection.getByRole('button', { name: /Load 15 more from 45 completed epics/ });
    await expect(completedLoadMoreButton).toBeVisible();
    await completedLoadMoreButton.click();
    await expect(completedRows).toHaveCount(45);

    await openRows.last().scrollIntoViewIfNeeded();
    await expect(openRows.last()).toBeVisible();
    await captureSmokeScreenshot(page, 'statistics-lead-times-open-scroll');

    expect(apiMocks.unexpectedCalls).toEqual([]);
});

test('Excluded Capacity summary shows product and tech shares instead of source copy', async ({ page }) => {
    const calls = [];
    const apiMocks = await installApiMocks(page, calls, { excludedCapacityEpics: ['BAU-EPIC'] });
    await page.setViewportSize({ width: 2048, height: 760 });
    await page.addInitScript((prefs) => {
        window.localStorage.setItem('jira_dashboard_ui_prefs_v1', JSON.stringify(prefs));
    }, {
        selectedView: 'eng',
        selectedSprint: selectedSprintId,
        sprintName: selectedSprintName,
        activeGroupId: 'grp-default',
        selectedTeams: ['all'],
        showStats: true,
        statsView: 'excludedCapacity',
        excludedCapacityStartSprintId: String(selectedSprintId),
        excludedCapacityEndSprintId: String(selectedSprintId),
    });

    await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });
    await waitForCallCount(calls, call => call.pathname === '/api/stats/excluded-capacity-source', 1);

    // Excluded Capacity renders exactly one StatsRangeControl range group with Start/End
    // buttons and no leftover native Start/End select.
    const rangeGroup = page.locator('[data-stats-range="excluded-capacity-sprint"]');
    await expect(rangeGroup).toHaveCount(1);
    await expect(rangeGroup.locator('select')).toHaveCount(0);
    await expect(rangeGroup.getByRole('button', { name: 'Start sprint' })).toBeVisible();
    await expect(rangeGroup.getByRole('button', { name: 'End sprint' })).toBeVisible();
    const excludedCapacityEpicDropdown = page.locator('.excluded-capacity-epic-dropdown');
    await expect(excludedCapacityEpicDropdown).toBeVisible();
    await expect(excludedCapacityEpicDropdown).not.toHaveClass(/header-filter-dropdown/);

    // The merged range group must lay Start/End out side by side (not stacked)
    // with no clipped toggle text, and get enough width for both (MRT020).
    const rangeGeometry = await rangeGroup.evaluate((group) => {
        const toggles = Array.from(group.querySelectorAll('.sprint-dropdown-toggle'));
        return {
            groupWidth: group.getBoundingClientRect().width,
            tops: toggles.map((toggle) => toggle.getBoundingClientRect().top),
            overflow: toggles.map((toggle) => {
                const label = toggle.querySelector('span');
                return { scrollWidth: label.scrollWidth, clientWidth: label.clientWidth };
            }),
        };
    });
    expect(rangeGeometry.tops).toHaveLength(2);
    expect(rangeGeometry.tops[0]).toBe(rangeGeometry.tops[1]);
    for (const { scrollWidth, clientWidth } of rangeGeometry.overflow) {
        expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
    }
    expect(rangeGeometry.groupWidth).toBeGreaterThanOrEqual(240);

    const controlRowGeometry = await page.locator('.excluded-capacity-filter-controls').evaluate((row) => {
        const range = row.querySelector(':scope > [data-stats-range="excluded-capacity-sprint"]')?.getBoundingClientRect();
        const epic = row.querySelector(':scope > .excluded-capacity-epic-filter')?.getBoundingClientRect();
        const actions = row.querySelector(':scope > .excluded-capacity-actions')?.getBoundingClientRect();
        const segmentedControls = Array.from(row.querySelectorAll(':scope > .excluded-capacity-actions .segmented-control'));
        const rangeToggle = row.querySelector(':scope > [data-stats-range="excluded-capacity-sprint"] .sprint-dropdown-toggle')?.getBoundingClientRect();
        const epicToggle = row.querySelector(':scope > .excluded-capacity-epic-filter .team-dropdown-toggle')?.getBoundingClientRect();
        return {
            rowRight: row.getBoundingClientRect().right,
            lefts: [range?.left, epic?.left, actions?.left],
            actionsRight: actions?.right,
            controlTops: [rangeToggle?.top, epicToggle?.top, ...segmentedControls.map((control) => control.getBoundingClientRect().top)],
            clippedLabels: segmentedControls.flatMap((control) => Array.from(control.querySelectorAll('button')).map((button) => ({
                scrollWidth: button.scrollWidth,
                clientWidth: button.clientWidth,
            }))),
        };
    });
    expect(controlRowGeometry.lefts.every(Number.isFinite)).toBeTruthy();
    expect(controlRowGeometry.lefts[0]).toBeLessThan(controlRowGeometry.lefts[1]);
    expect(controlRowGeometry.lefts[1]).toBeLessThan(controlRowGeometry.lefts[2]);
    // Firefox can report a shared grid edge a few floating-point units apart.
    expect(controlRowGeometry.actionsRight).toBeLessThanOrEqual(controlRowGeometry.rowRight + 0.01);
    expect(controlRowGeometry.controlTops).toHaveLength(4);
    expect(controlRowGeometry.controlTops.every(Number.isFinite)).toBeTruthy();
    expect(Math.max(...controlRowGeometry.controlTops) - Math.min(...controlRowGeometry.controlTops)).toBeLessThan(4);
    for (const { scrollWidth, clientWidth } of controlRowGeometry.clippedLabels) {
        expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
    }

    const summary = page.locator('.stats-view.open .excluded-capacity-summary');
    await expect(summary).toBeVisible();
    await expect(summary.locator('.stats-card', { hasText: 'Excluded Share' })).toContainText('15.00%');
    await expect(summary.locator('.stats-card', { hasText: 'Ad Hoc Share' })).toContainText('0.00%');
    await expect(summary.locator('.stats-card', { hasText: 'Product total' })).toContainText('65.00%');
    await expect(summary.locator('.stats-card', { hasText: 'Tech Share' })).toContainText('20.00%');
    // Excluded SP, Excluded Share, Ad Hoc Share, Product total, Tech Share; Range card removed.
    await expect(summary.locator('.stats-card')).toHaveCount(5);
    await expect(summary.locator('.stats-card', { hasText: 'Range' })).toHaveCount(0);
    await expect(summary.getByText('Source')).toHaveCount(0);
    await expect(summary.getByText('Planning config')).toHaveCount(0);
    await expect(summary.getByText('Excluded epic keys from team group settings')).toHaveCount(0);
    await expectTeamDropdownAboveStatsPanel(page);
    await expectEffortSplitReadoutTracksPointer(page);
    await expectLineChartReadoutStaysInsideStatsPanel(page);
    await captureSmokeScreenshot(page, 'excluded-capacity-share-summary');
    expect(apiMocks.unexpectedCalls).toEqual([]);
});

test('open header dropdown toggles filter groups teams and sprints', async ({ page }) => {
    const calls = [];
    const apiMocks = await installApiMocks(page, calls, {
        groups: [
            { id: 'grp-default', name: 'Default', teamIds: ['team-alpha', 'team-beta'] },
            { id: 'grp-platform', name: 'Platform Delivery', teamIds: ['team-beta'] },
        ],
        sprints: [
            { id: selectedSprintId, name: selectedSprintName, state: 'active' },
            { id: 34624, name: '2026Q2 Sprint 41', state: 'closed' },
            { id: 34627, name: headerLongSprintEastName, state: 'future' },
            { id: 34628, name: headerLongSprintWestName, state: 'future' },
        ],
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });
    const controls = page.locator('.view-selector').first();
    const dropdownCases = [
        { kind: 'sprint', inputName: 'Filter sprints', query: 'International Platform Reliability and Migration', expectedMainWidth: 136 },
        { kind: 'group', inputName: 'Filter groups', query: 'platform delivery '.repeat(6), expectedMainWidth: 200 },
        { kind: 'team', inputName: 'Filter teams', query: 'alpha team '.repeat(8), expectedMainWidth: 200 },
    ];
    const readClosedWidth = async (dropdown, kind) => {
        const geometry = await dropdown.evaluate((root, dropdownKind) => {
            const toggle = root.querySelector(`.${dropdownKind}-dropdown-toggle`)?.getBoundingClientRect();
            const rect = root.getBoundingClientRect();
            return { rootWidth: rect.width, rootLeft: rect.left, rootRight: rect.right, toggleWidth: toggle?.width, toggleLeft: toggle?.left, toggleRight: toggle?.right };
        }, kind);
        expect(Math.abs(geometry.rootWidth - geometry.toggleWidth)).toBeLessThanOrEqual(1);
        expect(Math.abs(geometry.rootLeft - geometry.toggleLeft)).toBeLessThanOrEqual(1);
        expect(Math.abs(geometry.rootRight - geometry.toggleRight)).toBeLessThanOrEqual(1);
        return geometry.rootWidth;
    };
    const assertLongSprintOptions = async (dropdown, compact = false) => {
        const options = dropdown.locator('.sprint-dropdown-option');
        await expect(options).toHaveCount(2);
        expect(await options.allTextContents()).toEqual([expect.stringContaining('East'), expect.stringContaining('West')]);
        const metrics = await options.evaluateAll((nodes) => nodes.map((option) => {
            const panel = option.closest('.sprint-dropdown-panel').getBoundingClientRect();
            const rect = option.getBoundingClientRect();
            const range = document.createRange();
            range.selectNodeContents(option);
            const lines = new Set([...range.getClientRects()].filter(item => item.width > 0).map(item => Math.round(item.top))).size;
            range.detach();
            return { whiteSpace: getComputedStyle(option).whiteSpace, overflow: option.scrollWidth - option.clientWidth, left: rect.left, right: rect.right, panelLeft: panel.left, panelRight: panel.right, lines };
        }));
        metrics.forEach(metric => {
            // The compact sticky header keeps every option on one ellipsised line; the main header wraps.
            expect(metric.whiteSpace).toBe(compact ? 'nowrap' : 'normal');
            if (!compact) expect(metric.overflow).toBeLessThanOrEqual(1);
            expect(metric.left).toBeGreaterThanOrEqual(metric.panelLeft - 1);
            expect(metric.right).toBeLessThanOrEqual(metric.panelRight + 1);
        });
        expect(metrics.some(metric => metric.lines > 1)).toBe(!compact);
    };
    const exerciseOpenStates = async (dropdown, { kind, inputName, query }, closedWidth, screenshotPrefix, compact = false) => {
        const toggle = dropdown.locator(`.${kind}-dropdown-toggle`);
        const input = dropdown.getByRole(kind === 'sprint' ? 'combobox' : 'textbox', { name: inputName });
        const options = { rightAnchored: compact && kind === 'team' };
        await toggle.focus();
        await page.keyboard.press('Enter');
        await expect(input).toBeFocused();
        expectOpenHeaderDropdownGeometry(await readHeaderDropdownGeometry(dropdown, kind), closedWidth, options);
        await input.fill(query);
        expectOpenHeaderDropdownGeometry(await readHeaderDropdownGeometry(dropdown, kind), closedWidth, options);
        if (kind === 'sprint') {
            await assertLongSprintOptions(dropdown, compact);
            await waitForVisualSettled(page);
            await page.screenshot({ path: path.join(headerDropdownAfterDir, `${screenshotPrefix}-typed-open.png`), fullPage: false });
        }
        await page.keyboard.press('Escape');
        await expect(input).toHaveCount(0);
        await toggle.focus();
        await page.keyboard.press('Enter');
        await expect(input).toBeFocused();
        await expect(input).toHaveValue('');
        expectOpenHeaderDropdownGeometry(await readHeaderDropdownGeometry(dropdown, kind), closedWidth, options);
        if (kind === 'sprint') {
            await waitForVisualSettled(page);
            await page.screenshot({ path: path.join(headerDropdownAfterDir, `${screenshotPrefix}-reopened.png`), fullPage: false });
        }
        await page.keyboard.press('Escape');
    };

    const epicSort = page.locator('.eng-epic-sort-dropdown');
    await expect(epicSort).toBeVisible();
    await expect(epicSort).not.toHaveClass(/header-filter-dropdown/);

    for (const dropdownCase of dropdownCases) {
        const dropdown = controls.locator(`.${dropdownCase.kind}-dropdown.header-filter-dropdown`);
        await expect(dropdown).toHaveClass(new RegExp(`header-filter-dropdown--${dropdownCase.kind}`));
        const closedWidth = await readClosedWidth(dropdown, dropdownCase.kind);
        expect(closedWidth).toBeCloseTo(dropdownCase.expectedMainWidth, 0);
        await exerciseOpenStates(dropdown, dropdownCase, closedWidth, 'stable-header-dropdown');
    }

    const selectedSprint = controls.locator('.sprint-dropdown.header-filter-dropdown');
    await selectedSprint.locator('.sprint-dropdown-toggle').focus();
    await page.keyboard.press('Enter');
    await selectedSprint.getByRole('combobox', { name: 'Filter sprints' }).fill('International Platform Reliability and Migration');
    await selectedSprint.locator('.sprint-dropdown-option', { hasText: headerLongSprintEastName }).click();
    await expect(selectedSprint.getByRole('combobox', { name: 'Filter sprints' })).toHaveCount(0);

    // Preserve sibling reset, selection, checkbox, and outside-click paths after the geometry contracts.
    const group = controls.locator('.group-dropdown.header-filter-dropdown');
    const teams = controls.locator('.team-dropdown.header-filter-dropdown');
    await group.locator('.group-dropdown-toggle').click();
    const groupInput = group.getByRole('textbox', { name: 'Filter groups' });
    await groupInput.fill('platform');
    await expect(group.locator('.group-dropdown-option')).toHaveCount(1);
    await teams.locator('.team-dropdown-toggle').click();
    await expect(groupInput).toHaveCount(0);
    await group.locator('.group-dropdown-toggle').click();
    await expect(groupInput).toHaveValue('');
    await expect(group.locator('.group-dropdown-option')).toHaveCount(2);
    await page.keyboard.press('Escape');

    await teams.locator('.team-dropdown-toggle').click();
    const teamInput = teams.getByRole('textbox', { name: 'Filter teams' });
    await teamInput.fill('beta');
    const filteredTeamCheckbox = teams.locator('label.team-dropdown-option').getByRole('checkbox');
    await expect(filteredTeamCheckbox).not.toBeChecked();
    await filteredTeamCheckbox.check();
    await expect(filteredTeamCheckbox).toBeChecked();
    const outsidePoint = await page.evaluate(() => ({ x: window.innerWidth - 8, y: window.innerHeight - 8 }));
    await page.mouse.click(outsidePoint.x, outsidePoint.y);
    await expect(teamInput).toHaveCount(0);
    await teams.locator('.team-dropdown-toggle').click();
    await expect(teamInput).toHaveValue('');
    await expect(teams.locator('label.team-dropdown-option')).toHaveCount(3);
    await page.keyboard.press('Escape');

    for (const viewportWidth of [1440, 1028]) {
        await page.setViewportSize({ width: viewportWidth, height: 900 });
        await page.evaluate(() => window.scrollTo(0, 600));
        const compactHeader = page.locator('.compact-sticky-header.is-visible');
        await expect(compactHeader).toBeVisible();
        const compactShare = compactHeader.getByRole('button', { name: 'Copy view link' });
        await expect(compactShare).toHaveCount(1);
        await expect(compactShare).toBeVisible();
        const compactShareBox = await compactShare.boundingBox();
        expect(compactShareBox.width).toBeCloseTo(38, 1);
        expect(compactShareBox.height).toBeCloseTo(38, 1);
        expect(compactShareBox.x).toBeGreaterThanOrEqual(0);
        expect(compactShareBox.x + compactShareBox.width).toBeLessThanOrEqual(viewportWidth + 1);
        await expect(compactHeader.locator('.group-dropdown')).toHaveCount(0);   // Group lives only in the main header
        for (const dropdownCase of dropdownCases.filter(item => item.kind !== 'group')) {
            const dropdown = compactHeader.locator(`.${dropdownCase.kind}-dropdown.header-filter-dropdown`);
            await expect(dropdown).toHaveClass(new RegExp(`header-filter-dropdown--${dropdownCase.kind}`));
            const closedWidth = await readClosedWidth(dropdown, dropdownCase.kind);
            expect(closedWidth).toBeGreaterThanOrEqual(24);
            expect(closedWidth).toBeLessThanOrEqual(dropdownCase.kind === 'team' ? 216 : 170);
            const compactBounds = await dropdown.evaluate((root) => {
                const rect = root.getBoundingClientRect();
                return { left: rect.left, right: rect.right };
            });
            expect(compactBounds.left).toBeGreaterThanOrEqual(0);
            expect(compactBounds.right).toBeLessThanOrEqual(viewportWidth + 1);
            await exerciseOpenStates(dropdown, dropdownCase, closedWidth, 'stable-compact-header-dropdown', true);
        }
        if (viewportWidth === 1440) {
            const sprint = compactHeader.locator('.sprint-dropdown.header-filter-dropdown');
            await sprint.locator('.sprint-dropdown-toggle').click();
            await waitForVisualSettled(page);
            await page.screenshot({ path: path.join(headerDropdownAfterDir, 'stable-compact-header-dropdown-open.png'), fullPage: false });
            await page.keyboard.press('Escape');
        }
    }

    for (const width of [760]) {
        await page.setViewportSize({ width, height: 900 });
        await page.evaluate(() => window.scrollTo(0, 600));
        await waitForVisualSettled(page);
        const compactHeader = page.locator('.compact-sticky-header.is-visible');
        await expect(compactHeader).toBeVisible();
        const narrowShareBox = await compactHeader.getByRole('button', { name: 'Copy view link' }).boundingBox();
        expect(narrowShareBox.x).toBeGreaterThanOrEqual(0);
        expect(narrowShareBox.x + narrowShareBox.width).toBeLessThanOrEqual(width + 1);
        const documentOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(documentOverflow).toBeLessThanOrEqual(1);
        await compactHeader.screenshot({ path: path.join(headerDropdownAfterDir, `stable-compact-header-${width}-after.png`) });

        await page.keyboard.press('Escape');
        await page.evaluate(() => window.scrollTo(0, 0));
        await waitForVisualSettled(page);
        const inactiveCompact = page.locator('.compact-sticky-header');
        await expect(inactiveCompact).not.toHaveClass(/is-visible/);
        await expect(inactiveCompact).toHaveAttribute('aria-hidden', 'true');
        const mainSprint = controls.locator('.sprint-dropdown.header-filter-dropdown');
        await expect(mainSprint).toBeVisible();
        const closedWidth = await readClosedWidth(mainSprint, 'sprint');
        expect(closedWidth).toBeCloseTo(136, 0);
        await exerciseOpenStates(mainSprint, dropdownCases[0], closedWidth, `stable-main-header-sprint-${width}-open`);
        await mainSprint.locator('.sprint-dropdown-toggle').focus();
        await page.keyboard.press('Enter');
        await waitForVisualSettled(page);
        await page.screenshot({ path: path.join(headerDropdownAfterDir, `stable-main-header-sprint-${width}-open.png`), fullPage: false });
        await page.keyboard.press('Escape');
        // Escape queues focus restoration; finish it before the next resize/scroll.
        await waitForVisualSettled(page);
    }

    expect(apiMocks.unexpectedCalls).toEqual([]);
});

test('multiple groups keep the main controls on one row and settings beside refresh', async ({ page }) => {
    const calls = [];
    const apiMocks = await installApiMocks(page, calls, {
        allowSettingsModalLookups: true,
        epmEnabled: true,
        groups: [
            { id: 'grp-default', name: 'Default', teamIds: ['team-alpha', 'team-beta'] },
            { id: 'grp-platform', name: 'Platform Delivery', teamIds: ['team-beta'] },
        ],
    });
    await page.setViewportSize({ width: 1091, height: 800 });
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });

    const filters = page.locator('.view-selector .view-filters');
    await expect(filters.locator('.group-dropdown')).toBeVisible();
    await expect(filters.locator('.group-gear-button')).toHaveCount(0);
    const geometry = await filters.evaluate((row) => {
        const visible = [...row.children]
            .map((node) => ({ node, rect: node.getBoundingClientRect() }))
            .filter(({ rect }) => rect.width > 0 && rect.height > 0);
        const bottoms = visible.map(({ rect }) => rect.bottom);
        const teamRect = row.querySelector('.team-dropdown').closest('.control-field').getBoundingClientRect();
        const mode = row.querySelector('.eng-mode-control');
        const modeRect = mode.getBoundingClientRect();
        const rowStyle = getComputedStyle(row);
        return {
            rowCount: bottoms.reduce((rows, bottom) => (
                rows.some(existing => Math.abs(existing - bottom) <= 2) ? rows : [...rows, bottom]
            ), []).length,
            clipped: visible.some(({ node }) => node.scrollWidth > node.clientWidth + 1),
            modeWidth: modeRect.width,
            modeRightInset: row.getBoundingClientRect().right - modeRect.right,
            modeBottomDelta: Math.abs(row.getBoundingClientRect().bottom - modeRect.bottom),
            teamToModeGap: modeRect.left - teamRect.right,
            modeMarginLeft: Number.parseFloat(getComputedStyle(mode).marginLeft),
            columnGap: Number.parseFloat(rowStyle.columnGap),
        };
    });
    expect(geometry.rowCount).toBe(1);
    expect(geometry.clipped).toBe(false);
    expect(Math.abs(geometry.modeRightInset)).toBeLessThanOrEqual(1);
    expect(geometry.modeBottomDelta).toBeLessThanOrEqual(1);
    expect(geometry.teamToModeGap).toBeGreaterThanOrEqual(8);
    expect(geometry.modeMarginLeft).toBeGreaterThan(0);
    expect(Math.abs(geometry.teamToModeGap - geometry.columnGap - geometry.modeMarginLeft)).toBeLessThanOrEqual(1);

    const headerActions = page.locator('.header-actions-row');
    const jiraExport = headerActions.getByRole('button', { name: 'Open Jira issue menu' });
    const refresh = headerActions.getByRole('button', { name: 'Refresh tasks and sprints from Jira' });
    const settings = headerActions.getByRole('button', { name: 'Manage Departments' });
    const share = headerActions.getByRole('button', { name: 'Copy view link' });
    await expect(jiraExport).toBeVisible();
    await expect(refresh).toBeVisible();
    await expect(settings).toBeVisible();
    await expect(share).toBeVisible();
    await expect(headerActions.locator('.refresh-icon + .group-gear-button')).toHaveCount(1);
    await expect(headerActions.locator('.control-search + [data-share-view] + .jira-export')).toHaveCount(1);
    await expect(headerActions.locator('.dashboard-freshness-slot')).toHaveCount(0);
    await expect(page.locator('.subtitle-main .subtitle-detail .dashboard-freshness-slot')).toHaveCount(1);
    const iconButtonGeometry = await headerActions.evaluate((row) => {
        const rowRect = row.getBoundingClientRect();
        const headerRect = row.closest('.subtitle').getBoundingClientRect();
        const controlHeight = Number.parseFloat(
            getComputedStyle(document.documentElement).getPropertyValue('--control-height')
        );
        const buttons = [
            row.querySelector('.jira-export-icon-button'),
            row.querySelector('.refresh-icon'),
            row.querySelector('.group-gear-button'),
            row.querySelector('[data-share-view-control]'),
        ];
        // The freshness readout lives in the title block, so the controls line is the whole actions row.
        const controlsBottom = rowRect.bottom;
        return {
            controlHeight,
            rightOverflow: rowRect.right - headerRect.right,
            bottomDeltas: [
                row.querySelector('.view-mode-control'),
                row.querySelector('.search-input'),
                row.querySelector('.jira-export-icon-button'),
                row.querySelector('.refresh-icon'),
                row.querySelector('.group-gear-button'),
                row.querySelector('[data-share-view-control]'),
            ].map((control) => Math.abs(controlsBottom - control.getBoundingClientRect().bottom)),
            buttons: buttons.map((button) => {
            const rect = button.getBoundingClientRect();
            const iconRect = button.querySelector('svg').getBoundingClientRect();
            const style = getComputedStyle(button);
            return {
                width: rect.width,
                height: rect.height,
                iconWidth: iconRect.width,
                iconHeight: iconRect.height,
                borderRadius: style.borderRadius,
                backgroundColor: style.backgroundColor,
                borderColor: style.borderColor,
            };
            }),
        };
    });
    expect(iconButtonGeometry.rightOverflow).toBeLessThanOrEqual(1);
    iconButtonGeometry.bottomDeltas.forEach((delta) => expect(delta).toBeLessThanOrEqual(1));
    const [jiraGeometry, refreshGeometry, settingsGeometry, shareGeometry] = iconButtonGeometry.buttons;
    for (const geometry of [jiraGeometry, refreshGeometry, settingsGeometry, shareGeometry]) {
        expect(geometry.width).toBe(iconButtonGeometry.controlHeight);
        expect(geometry.height).toBe(iconButtonGeometry.controlHeight);
        expect(geometry.iconWidth).toBeCloseTo(18, 3);
        expect(geometry.iconHeight).toBeCloseTo(18, 3);
        expect(geometry.borderRadius).toBe(refreshGeometry.borderRadius);
        expect(geometry.backgroundColor).toBe(refreshGeometry.backgroundColor);
        expect(geometry.borderColor).toBe(refreshGeometry.borderColor);
    }

    await captureSmokeScreenshot(page, 'stable-multi-group-header-controls');
    await page.setViewportSize({ width: 1440, height: 900 });
    const wideGeometry = await filters.evaluate((row) => {
        const visible = [...row.children]
            .map((node) => ({ node, rect: node.getBoundingClientRect() }))
            .filter(({ rect }) => rect.width > 0 && rect.height > 0);
        const bottoms = visible.map(({ rect }) => rect.bottom);
        const teamRect = row.querySelector('.team-dropdown').closest('.control-field').getBoundingClientRect();
        const mode = row.querySelector('.eng-mode-control');
        const modeRect = mode.getBoundingClientRect();
        const rowStyle = getComputedStyle(row);
        return {
            rowCount: bottoms.reduce((rows, bottom) => (
                rows.some(existing => Math.abs(existing - bottom) <= 2) ? rows : [...rows, bottom]
            ), []).length,
            clipped: visible.some(({ node }) => node.scrollWidth > node.clientWidth + 1),
            modeWidth: modeRect.width,
            modeRightInset: row.getBoundingClientRect().right - modeRect.right,
            modeBottomDelta: Math.abs(row.getBoundingClientRect().bottom - modeRect.bottom),
            teamToModeGap: modeRect.left - teamRect.right,
            modeMarginLeft: Number.parseFloat(getComputedStyle(mode).marginLeft),
            columnGap: Number.parseFloat(rowStyle.columnGap),
        };
    });
    expect(wideGeometry.rowCount).toBe(1);
    expect(wideGeometry.clipped).toBe(false);
    expect(Math.abs(wideGeometry.modeRightInset)).toBeLessThanOrEqual(1);
    expect(wideGeometry.modeBottomDelta).toBeLessThanOrEqual(1);
    expect(Math.abs(wideGeometry.modeWidth - geometry.modeWidth)).toBeLessThanOrEqual(1);
    expect(wideGeometry.modeMarginLeft).toBeGreaterThan(0);
    expect(Math.abs(wideGeometry.teamToModeGap - wideGeometry.columnGap - wideGeometry.modeMarginLeft)).toBeLessThanOrEqual(1);
    await captureSmokeScreenshot(page, 'stable-multi-group-header-controls-wide');

    for (const viewport of [{ width: 1440, height: 900 }, { width: 1091, height: 800 }, { width: 1028, height: 800 }, { width: 768, height: 800 }, { width: 761, height: 800 }, { width: 760, height: 800 }]) {
        await page.setViewportSize(viewport);
        await waitForVisualSettled(page);
        const responsiveGeometry = await readHeaderRowGeometry(filters);
        expect(responsiveGeometry.flexWrap).toBe('wrap');
        expect(responsiveGeometry.textOverflowingChildren).toBe(0);
        expect(responsiveGeometry.rowScrollWidth - responsiveGeometry.rowClientWidth).toBeLessThanOrEqual(1);
        expect(responsiveGeometry.documentScrollWidth - responsiveGeometry.viewportWidth).toBeLessThanOrEqual(1);
        responsiveGeometry.childEdges.forEach((edge) => {
            expect(edge.left).toBeGreaterThanOrEqual(responsiveGeometry.rowLeft - 1);
            expect(edge.right).toBeLessThanOrEqual(responsiveGeometry.rowRight + 1);
            expect(edge.left).toBeGreaterThanOrEqual(-1);
            expect(edge.right).toBeLessThanOrEqual(responsiveGeometry.viewportWidth + 1);
        });
        if ([1440, 1091].includes(viewport.width)) expect(responsiveGeometry.rowCount).toBe(1);
        if ([760].includes(viewport.width)) expect(responsiveGeometry.rowCount).toBeGreaterThan(1);
        if ([1440, 1091, 760].includes(viewport.width)) {
            await page.screenshot({ path: path.join(headerDropdownAfterDir, `stable-main-header-${viewport.width}.png`), fullPage: false });
        }
    }

    // The reported regression was captured at 2418 physical pixels on a 2x display.
    await page.setViewportSize({ width: 1209, height: 800 });
    await waitForVisualSettled(page);
    const reportedViewportGeometry = await headerActions.evaluate((row) => {
        const rowRect = row.getBoundingClientRect();
        const headerRect = row.closest('.subtitle').getBoundingClientRect();
        return {
            rightOverflow: rowRect.right - headerRect.right,
            buttonSizes: [...row.querySelectorAll('.header-icon-button')].map((button) => {
                const rect = button.getBoundingClientRect();
                return { width: rect.width, height: rect.height };
            }),
        };
    });
    expect(reportedViewportGeometry.rightOverflow).toBeLessThanOrEqual(1);
    expect(reportedViewportGeometry.buttonSizes).toEqual([
        { width: 38, height: 38 },
        { width: 38, height: 38 },
        { width: 38, height: 38 },
        { width: 38, height: 38 },
    ]);
    await captureSmokeScreenshot(page, 'header-actions-reported-viewport');

    await settings.click();
    await expect(page.locator('.group-modal-backdrop')).toBeVisible();
    expect(apiMocks.unexpectedCalls).toEqual([]);
});

test('Settings-only lookup mocks require opt-in while the Team directory is available at startup', async ({ page }) => {
    const calls = [];
    const apiMocks = await installApiMocks(page, calls);
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });

    const statuses = await page.evaluate(async () => {
        const statuses = [];
        for (const path of ['/api/projects', '/api/team-catalog', '/api/fields']) {
            const response = await fetch(path);
            statuses.push(response.status);
        }
        return statuses;
    });

    expect(statuses).toEqual([500, 200, 500]);
    expect(apiMocks.unexpectedCalls).toEqual([
        'GET /api/projects',
        'GET /api/fields',
    ]);
});

test('team dropdown restores scoped team selection after page refresh', async ({ page }) => {
    const calls = [];
    const apiMocks = await installApiMocks(page, calls);
    await page.addInitScript(({ prefs, teamSelection }) => {
        window.localStorage.setItem('jira_dashboard_ui_prefs_v1', JSON.stringify(prefs));
        window.localStorage.setItem('jira_dashboard_team_selection_state_v1', JSON.stringify(teamSelection));
    }, {
        prefs: {
            selectedView: 'eng',
            selectedSprint: selectedSprintId,
            activeGroupId: 'grp-default',
            selectedTeams: ['all'],
            searchQuery: 'PROD-2',
            showPlanning: false,
            showScenario: false,
        },
        teamSelection: {
            [`team-selection::${selectedSprintId}::grp-default`]: {
                selectedTeams: ['team-alpha'],
                selectedTeamId: 'team-alpha',
            },
        },
    });

    await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });
    await waitForCallCount(calls, isTaskListOrAlertsRequest, 4);
    const teamToggle = page.locator('.team-dropdown-toggle').first();
    await expect(teamToggle.locator('.team-dropdown-selection-label')).toHaveText('Alpha Team');
    await expect(teamToggle).toBeVisible();
    await expect(teamToggle).toHaveClass(/active-filter/);
    await expect(page.locator('.control-search').first()).toHaveClass(/active-filter/);
    await captureSmokeScreenshot(page, 'team-search-active-filters');
    await expect.poll(() => page.evaluate(() => {
        const raw = window.localStorage.getItem('jira_dashboard_team_selection_state_v1');
        const stored = JSON.parse(raw || '{}');
        return stored['team-selection::34625::grp-default']?.selectedTeams || [];
    })).toEqual(['team-alpha']);

    await page.reload({ waitUntil: 'networkidle' });
    await expect(teamToggle.locator('.team-dropdown-selection-label')).toHaveText('Alpha Team');
    await expect(teamToggle).toBeVisible();
    await expect(teamToggle).toHaveClass(/active-filter/);
    await expect(page.locator('.control-search').first()).toHaveClass(/active-filter/);
    expect(apiMocks.unexpectedCalls).toEqual([]);
});

test('EPM lifecycle tabs load after config with scoped rollup requests and sticky checks', async ({ page }) => {
    const calls = [];
    const apiMocks = await installApiMocks(page, calls, { delayConfig: true, epmEnabled: true });
    await page.setViewportSize({ width: 1028, height: 720 });
    await page.addInitScript((prefs) => {
        window.localStorage.setItem('jira_dashboard_ui_prefs_v1', JSON.stringify(prefs));
    }, {
        selectedView: 'epm',
        epmTab: 'active',
        epmSelectedProjectId: '',
        selectedSprint: selectedSprintId,
        sprintName: selectedSprintName,
    });

    await page.goto(`${appBaseUrl}/`, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => callsFor(calls, '/api/config').length).toBe(1);
    expect(callsFor(calls, '/api/epm/projects/rollup/all')).toHaveLength(0);
    apiMocks.releaseConfig();
    await page.waitForLoadState('networkidle');
    expect(apiMocks.state.rollupBeforeConfigRelease).toBe(false);

    const headerActions = page.locator('.header-actions-row');
    await expect(headerActions.getByRole('button', { name: 'Open EPM settings' })).toHaveCount(1);
    await expect(headerActions.locator('.refresh-icon + .group-gear-button')).toHaveCount(1);
    await expect(page.locator('.view-selector .view-filters .group-gear-button')).toHaveCount(0);

    await expect(page.locator('.epm-project-board-name', { hasText: 'Active Project' })).toBeVisible();
    await page.getByRole('button', { name: 'Show Jira rollup for Active Project' }).first().click();
    await expect(page.locator('.epm-portfolio-board .epic-header').first()).toBeVisible();
    await expectJiraExportMenu(page);
    await page.screenshot({ path: `${screenshotDir}/epm-active.png`, fullPage: true });
    await expectWindowSticky(page, '.epm-portfolio-board .epic-header');

    await page.evaluate(() => window.scrollTo(0, 0));
    await page.getByRole('radio', { name: 'Backlog' }).first().click();
    await expect(page.locator('.epm-project-board-name', { hasText: 'Backlog Project' })).toBeVisible();
    await page.getByRole('button', { name: 'Show Jira rollup for Backlog Project' }).first().click();
    await expect(page.locator('.epm-portfolio-board .epic-header').first()).toBeVisible();
    await page.screenshot({ path: `${screenshotDir}/epm-backlog.png`, fullPage: true });
    await expectWindowSticky(page, '.epm-portfolio-board .epic-header');

    await page.evaluate(() => window.scrollTo(0, 0));
    await page.getByRole('radio', { name: 'Archived' }).first().click();
    await expect(page.locator('.epm-project-board-name', { hasText: 'Archived Project' })).toBeVisible();
    await expectArchivedMetadataOnlyStickyContract(page);
    await page.screenshot({ path: `${screenshotDir}/epm-archived.png`, fullPage: true });

    const configIndex = calls.findIndex(call => call.method === 'GET' && call.pathname === '/api/config');
    const firstRollupIndex = calls.findIndex(call => call.method === 'GET' && call.pathname === '/api/epm/projects/rollup/all');
    expect(configIndex).toBeGreaterThanOrEqual(0);
    expect(firstRollupIndex).toBeGreaterThan(configIndex);

    const rollupCalls = callsFor(calls, '/api/epm/projects/rollup/all');
    const rollupByTab = Object.fromEntries(rollupCalls.map(call => [call.params.tab || 'active', call]));
    expect(rollupByTab.active.params.sprint).toBe(String(selectedSprintId));
    expect(rollupByTab.backlog.params.sprint).toBeUndefined();
    expect(rollupByTab.archived.params.sprint).toBeUndefined();

    ['active', 'backlog', 'archived'].forEach(tab => {
        const metadataCalls = callsFor(calls, '/api/epm/projects')
            .filter(call => (call.params.tab || 'active') === tab);
        const tabRollups = rollupCalls.filter(call => (call.params.tab || 'active') === tab);
        expect(metadataCalls.length).toBeLessThanOrEqual(1);
        expect(tabRollups).toHaveLength(1);
    });
    expect(apiMocks.unexpectedCalls).toEqual([]);
});

test('EPM Sprint selector native options keep readable stable shared styling', async ({ page }) => {
    const calls = [];
    const apiMocks = await installApiMocks(page, calls, { epmEnabled: true });
    await page.addInitScript((prefs) => {
        window.localStorage.setItem('jira_dashboard_ui_prefs_v1', JSON.stringify(prefs));
    }, {
        selectedView: 'epm',
        epmTab: 'active',
        epmSelectedProjectId: '',
        selectedSprint: selectedSprintId,
        sprintName: selectedSprintName,
    });

    await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Select sprint', exact: true }).first().click();
    const option = page.getByRole('option').first();
    await expect(option).toBeVisible();

    const readOptionStyle = locator => locator.evaluate(node => {
        const style = getComputedStyle(node);
        const rect = node.getBoundingClientRect();
        const panelBackground = getComputedStyle(node.closest('.sprint-dropdown-panel')).backgroundColor;
        const parseRgb = value => (value.match(/[\d.]+/g) || []).slice(0, 3).map(Number);
        const luminance = value => {
            const channels = parseRgb(value).map(channel => {
                const normalized = channel / 255;
                return normalized <= 0.03928
                    ? normalized / 12.92
                    : ((normalized + 0.055) / 1.055) ** 2.4;
            });
            return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
        };
        const background = style.backgroundColor === 'rgba(0, 0, 0, 0)'
            ? panelBackground
            : style.backgroundColor;
        const foregroundLuminance = luminance(style.color);
        const backgroundLuminance = luminance(background);
        const contrast = (Math.max(foregroundLuminance, backgroundLuminance) + 0.05)
            / (Math.min(foregroundLuminance, backgroundLuminance) + 0.05);
        return {
            contrast,
            marginRight: style.marginRight,
            transform: style.transform,
            left: rect.left,
            top: rect.top,
            width: rect.width,
            height: rect.height,
        };
    });
    const beforeHover = await readOptionStyle(option);
    expect(beforeHover.contrast).toBeGreaterThanOrEqual(4.5);
    expect(beforeHover.marginRight).toBe('0px');
    expect(beforeHover.transform).toBe('none');

    await option.hover();
    const afterHover = await readOptionStyle(option);
    expect(afterHover.contrast).toBeGreaterThanOrEqual(4.5);
    expect(afterHover.marginRight).toBe('0px');
    expect(afterHover.transform).toBe('none');
    expect(afterHover.left).toBeCloseTo(beforeHover.left, 1);
    expect(afterHover.top).toBeCloseTo(beforeHover.top, 1);
    expect(afterHover.width).toBeCloseTo(beforeHover.width, 1);
    expect(afterHover.height).toBeCloseTo(beforeHover.height, 1);
    await page.screenshot({ path: `${screenshotDir}/epm-sprint-selector-native-options.png`, animations: 'disabled' });
    expect(apiMocks.unexpectedCalls).toEqual([]);
});

test('EPM all-project rollup retries after sprint selection arrives during project load', async ({ page }) => {
    const calls = [];
    const apiMocks = await installApiMocks(page, calls, { delaySprintsUntilEpmProjects: true, epmEnabled: true });
    await page.addInitScript((prefs) => {
        window.localStorage.setItem('jira_dashboard_ui_prefs_v1', JSON.stringify(prefs));
    }, {
        selectedView: 'epm',
        epmTab: 'active',
        epmSelectedProjectId: '',
    });

    await page.goto(`${appBaseUrl}/`, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('.epm-project-board-name', { hasText: 'Active Project' })).toBeVisible();
    await expect(page.locator('.epm-project-board.is-collapsed')).toHaveCount(1);
    await expect(page.locator('.epm-portfolio-board .epic-header').first()).toBeHidden();

    const activeRollups = callsFor(calls, '/api/epm/projects/rollup/all')
        .filter(call => (call.params.tab || 'active') === 'active');
    expect(activeRollups).toHaveLength(1);
    expect(activeRollups[0].params.sprint).toBe(String(selectedSprintId));
    expect(apiMocks.unexpectedCalls).toEqual([]);
});

test('EPM all-project board can collapse and expand all visible projects', async ({ page }) => {
    const calls = [];
    const apiMocks = await installApiMocks(page, calls, { epmProjectCount: 3, epmEnabled: true });
    await page.addInitScript((prefs) => {
        window.localStorage.setItem('jira_dashboard_ui_prefs_v1', JSON.stringify(prefs));
    }, {
        selectedView: 'epm',
        epmTab: 'active',
        epmSelectedProjectId: '',
        selectedSprint: selectedSprintId,
        sprintName: selectedSprintName,
    });

    await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });
    await expect(page.locator('.epm-project-board')).toHaveCount(3);
    await expect(page.locator('.epm-project-board.is-collapsed')).toHaveCount(3);
    const collapseAllButton = page.getByRole('button', { name: 'Collapse all projects' }).first();
    const expandAllButton = page.getByRole('button', { name: 'Expand all projects' }).first();
    await expect(expandAllButton).toBeVisible();
    await page.screenshot({ path: `${screenshotDir}/epm-collapse-all-projects.png`, fullPage: true });

    const project2Board = page.locator('.epm-project-board', {
        has: page.locator('.epm-project-board-name', { hasText: 'Active Project 2' }),
    });
    await expect(project2Board).toHaveClass(/is-collapsed/);
    await page.evaluate(() => {
        window.__epmProjectScrollCalls = [];
        const originalScrollIntoView = Element.prototype.scrollIntoView;
        Element.prototype.scrollIntoView = function scrollIntoViewRecorder(options) {
            window.__epmProjectScrollCalls.push({
                className: this.getAttribute('class') || String(this.className || ''),
                text: String(this.textContent || '').slice(0, 120),
                behavior: options?.behavior,
                block: options?.block,
                inline: options?.inline,
            });
            if (typeof originalScrollIntoView === 'function') {
                const nextOptions = options && typeof options === 'object'
                    ? { ...options, behavior: 'auto' }
                    : options;
                originalScrollIntoView.call(this, nextOptions);
            }
        };
    });
    await project2Board.evaluate((node) => {
        window.scrollTo(0, document.body.scrollHeight);
        node.querySelector('.epm-project-board-toggle')?.dispatchEvent(new MouseEvent('click', {
            bubbles: true,
            cancelable: true,
        }));
    });
    await expect(page.locator('.epm-project-board.is-collapsed')).toHaveCount(2);
    await expect.poll(() => page.evaluate(() => (
        window.__epmProjectScrollCalls || []
    ).some(call => (
        call.className.includes('epm-project-board') &&
        call.text.includes('Active Project 2') &&
        call.behavior === 'smooth' &&
        call.block === 'start' &&
        call.inline === 'nearest'
    )))).toBe(true);

    await collapseAllButton.click();
    await expect(page.locator('.epm-project-board.is-collapsed')).toHaveCount(3);

    await expandAllButton.click();
    await expect(page.locator('.epm-project-board.is-collapsed')).toHaveCount(0);
    await expect(page.locator('.epm-project-board:not(.is-collapsed) .epic-header')).toHaveCount(3);

    await page.getByRole('button', { name: 'Active Project 2' }).click();
    await expect(page.locator('.epm-project-board.is-collapsed')).toHaveCount(1);
    await expect(collapseAllButton).toBeVisible();
    expect(apiMocks.unexpectedCalls).toEqual([]);
});

test('Stats chart hover does not re-render App', async ({ page }, testInfo) => {
    test.skip(process.env.JEP_RUNTIME_PROBE !== '1', 'opt-in runtime probe');
    const calls = [];
    await installApiMocks(page, calls, { excludedCapacityEpics: ['BAU-EPIC'], runtimeProbe: true });
    await page.setViewportSize({ width: 1280, height: 1100 });
    await page.addInitScript((prefs) => {
        window.localStorage.setItem('jira_dashboard_ui_prefs_v1', JSON.stringify(prefs));
    }, { selectedView: 'eng', selectedSprint: selectedSprintId, sprintName: selectedSprintName,
         activeGroupId: 'grp-default', selectedTeams: ['all'], showPlanning: false, showScenario: false,
         showStats: true, statsView: 'priority' });
    await page.addInitScript(() => window.history.replaceState(null, '', '/?perf=1'));
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });
    await waitForCallCount(calls, isTaskListRequest, 2);
    const tabs = page.locator('.stats-panel.open .stats-view-toggle');

    const radarPolygons = page.locator('.stats-view.open .priority-radar polygon[fill-opacity]');
    const radarSeries = radarPolygons.last();
    await expect(radarSeries).toBeVisible();
    // Keep the polygon and legend in view: Playwright auto-scroll otherwise activates
    // the App-owned compact header, which is separate from chart hover ownership.
    const priorityGeometry = await page.locator('.stats-view.open .priority-legend').evaluate((node) => ({
        top: node.getBoundingClientRect().top, bottom: node.getBoundingClientRect().bottom,
        viewportHeight: innerHeight, scrollY,
    }));
    expect(priorityGeometry.top).toBeGreaterThanOrEqual(0);
    expect(priorityGeometry.bottom).toBeLessThanOrEqual(priorityGeometry.viewportHeight);
    const radarGeometry = await radarSeries.boundingBox();
    expect(radarGeometry.y).toBeGreaterThanOrEqual(0);
    expect(radarGeometry.y + radarGeometry.height).toBeLessThanOrEqual(priorityGeometry.viewportHeight);
    const beforePriority = await readAppRenderCount(page);
    await radarSeries.hover();
    // Prove both handlers still produce the visible active/dimmed series state.
    await expect(radarSeries).toHaveAttribute('fill-opacity', '0.18');
    await expect(radarPolygons.first()).toHaveAttribute('fill-opacity', '0.04');
    await page.locator('.stats-view.open .priority-legend > span').first().hover();
    await expect(radarPolygons.first()).toHaveAttribute('fill-opacity', '0.18');
    await expect(radarSeries).toHaveAttribute('fill-opacity', '0.04');
    const afterPriority = await readAppRenderCount(page);
    expect(await page.evaluate(() => scrollY)).toBe(priorityGeometry.scrollY);
    console.log('Priority hover measurement', JSON.stringify({ priorityGeometry, beforePriority, afterPriority, afterScrollY: await page.evaluate(() => scrollY) }));
    expect(afterPriority).toBe(beforePriority);

    await tabs.getByRole('radio', { name: 'Burndown' }).click();
    await waitForCallCount(calls, call => call.pathname === '/api/stats/burnout', 1);
    const capture = page.locator('.stats-view.open .burnout-hover-capture');
    await expect(capture).toBeVisible();
    const box = await capture.boundingBox();
    const beforeBurnout = await readAppRenderCount(page);
    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.5);
    await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.5);
    await expect(page.locator('.burnout-hover-bubble')).toBeVisible();
    const afterBurnout = await readAppRenderCount(page);
    expect(afterBurnout).toBe(beforeBurnout);
    console.log('Stats hover render counts', JSON.stringify({ priorityGeometry, priority: { before: beforePriority, after: afterPriority }, burnout: { before: beforeBurnout, after: afterBurnout } }));
    await testInfo.attach('stats-hover-render-counts', { contentType: 'application/json',
        body: JSON.stringify({ priorityGeometry, priority: { before: beforePriority, after: afterPriority },
            burnout: { before: beforeBurnout, after: afterBurnout } }, null, 2) });
});

// Contract exclusions: query t/_ts are timestamp cache busters. Credentials are never
// serialized; requested-with and CSRF presence retain the browser transport contract.
function canonicalContract(value) {
    if (Array.isArray(value)) return value.map(canonicalContract);
    if (value && typeof value === 'object') return Object.fromEntries(
        Object.keys(value).sort().map(key => [key, canonicalContract(value[key])])
    );
    return value;
}
function requestContract(call) {
    const params = { ...call.params };
    delete params.t;
    delete params._ts;
    return canonicalContract({ method: call.method, pathname: call.pathname, params,
        body: call.body, requestedWith: call.headers['x-requested-with'] || null,
        csrf: call.headers['x-csrf-token'] ? 'present' : 'absent' });
}
const requestMultiset = calls => calls.map(call => JSON.stringify(requestContract(call))).sort();
async function seedStatsContractPrefs(page, overrides = {}) {
    await seedEngPrefs(page, { showStats: true, statsView: 'teams',
        cohortStartQuarter: '2026Q1', cohortEndQuarter: '2026Q2',
        excludedCapacityStartSprintId: String(selectedSprintId),
        excludedCapacityEndSprintId: String(selectedSprintId), ...overrides });
}
async function settleContract(page) {
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(350);
}

test('App render counts for common interactions', async ({ page }, testInfo) => {
    test.skip(process.env.JEP_RUNTIME_PROBE !== '1', 'opt-in runtime probe');
    const calls = [];
    await installApiMocks(page, calls, { runtimeProbe: true, excludedCapacityEpics: ['BAU-EPIC'] });
    await seedStatsContractPrefs(page);
    await page.addInitScript(() => window.history.replaceState(null, '', '/?perf=1'));
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });
    await expect(page.locator('.stats-view.open .stats-bars')).toBeVisible();
    await settleContract(page);
    const beforeFilter = await readAppRenderCount(page);
    const teams = page.locator('.view-selector .team-dropdown').first();
    await teams.locator('.team-dropdown-toggle').click();
    await teams.locator('.team-dropdown-option', { hasText: 'Alpha Team' }).locator('input').check();
    await page.mouse.click(8, 8);
    await settleContract(page);
    const filterChange = await readAppRenderCount(page) - beforeFilter;
    const beforeSwitch = await readAppRenderCount(page);
    await page.locator('.stats-panel.open .stats-view-toggle').getByRole('radio', { name: 'Priority' }).click();
    await expect(page.locator('.stats-view.open .priority-radar')).toBeVisible();
    await settleContract(page);
    const statsViewSwitch = await readAppRenderCount(page) - beforeSwitch;
    testInfo.annotations.push({ type: 'app-renders', description: JSON.stringify({ filterChange, statsViewSwitch }) });
    console.log('APP_RENDER_MEASUREMENT', JSON.stringify({ filterChange, statsViewSwitch }));
});

test('Statistics preserves per-mode cold-load request contracts and cached reopen', async ({ browser }) => {
    test.setTimeout(60000);
    const repeatedQueryContract = query => requestContract({ method: 'GET', pathname: '/api/tasks',
        params: captureQueryParams(new URLSearchParams(query)), body: null, headers: {} });
    expect(repeatedQueryContract('team=alpha&team=beta&scope=sprint').params).toEqual({
        scope: 'sprint', team: ['alpha', 'beta'],
    });
    expect(repeatedQueryContract('team=alpha&team=beta&scope=sprint')).not.toEqual(
        repeatedQueryContract('team=beta&scope=sprint'));
    expect(repeatedQueryContract('team=alpha&team=beta&scope=sprint')).not.toEqual(
        repeatedQueryContract('team=beta&team=alpha&scope=sprint'));
    for (const mode of ['catch-up', 'planning', 'teams', 'priority', 'burnout', 'cohort', 'excludedCapacity', 'monoCrossShare', 'projectTrack']) {
        const context = await browser.newContext();
        const page = await context.newPage();
        const calls = [];
        await installApiMocks(page, calls, { excludedCapacityEpics: ['BAU-EPIC'], useCommittedDist: true,
            authMode: 'atlassian_oauth' });
        await seedStatsContractPrefs(page, { showStats: !['catch-up', 'planning'].includes(mode),
            showPlanning: mode === 'planning', statsView: ['catch-up', 'planning'].includes(mode) ? 'teams' : mode });
        await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });
        if (!['excludedCapacity', 'monoCrossShare', 'projectTrack'].includes(mode)) await waitForCallCount(calls, isTaskListRequest, 2);
        await settleContract(page);
        // The original empty-auth ledger predates the supported OAuth fixture. This
        // deliberately incomplete config snapshot owes eight section reads; OAuth
        // initialization also reads analytics context once, even when transport is off.
        // Keep these exact additions in every mode, alongside the cached name directory.
        // Planning is the Table only (#323): its cold load reads the shared plan once and every displayed
        // Team's stored number through one batch POST (with its CSRF read); Statistics modes read neither.
        const expectedRequests = [...coldModeRequestContracts[mode], ...[
            '/api/team-catalog', '/api/board-config', '/api/capacity/config',
            '/api/sprint-field/config', '/api/parent-name-field/config',
            '/api/story-points-field/config', '/api/team-field/config',
            '/api/delivery-owner-field/config', '/api/issue-types/config',
        ].map(pathname => canonicalContract({
            body: null, csrf: 'absent', method: 'GET', params: {}, pathname, requestedWith: null,
        })), canonicalContract({
            body: null, csrf: 'absent', method: 'GET', params: {},
            pathname: '/api/analytics/context', requestedWith: 'jira-execution-planner',
        })];
        expect(requestMultiset(calls), mode).toEqual(expectedRequests.map(call => JSON.stringify(call)).sort());
        const statsBeforeReopen = requestMultiset(calls.filter(call => call.pathname.startsWith('/api/stats/')));
        if (mode === 'burnout') {
            const tabs = page.locator('.view-selector .eng-mode-control');
            await tabs.getByRole('radio', { name: 'Catch Up', exact: true }).click();
            await tabs.getByRole('radio', { name: 'Statistics', exact: true }).click();
            await expect(page.locator('.stats-panel.open .stats-view-toggle').getByRole('radio', { name: 'Burndown' })).toHaveAttribute('aria-checked', 'true');
            await settleContract(page);
            expect(callsFor(calls, '/api/stats/burnout', 'POST')).toHaveLength(1);
            expect(requestMultiset(calls.filter(call => call.pathname.startsWith('/api/stats/')))).toEqual(statsBeforeReopen);
        }
        await context.close();
    }
});


test('Statistics preserves analytics event contracts', async ({ page }) => {
    // Only this synthetic context fixes the API measurement clock. Preserve the literal
    // duration_bucket contract without depending on browser/host scheduling delays.
    await page.addInitScript(() => Object.defineProperty(performance, 'now', { value: () => 100 }));
    const calls = [];
    await installApiMocks(page, calls, { useCommittedDist: true, authMode: 'atlassian_oauth', analyticsContext: { enabled: true }, excludedCapacityEpics: ['BAU-EPIC'] });
    await seedStatsContractPrefs(page);
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });
    await settleContract(page);
    // duration_ms is the only excluded wall-clock measurement. Keep its typed bucket.
    const events = () => page.evaluate(() => window.dataLayer.filter(entry => ['userevent', 'pageview'].includes(entry.event)).map(({ duration_ms, ...entry }) => entry));
    const sortedEvents = rows => rows.map(row => JSON.stringify(canonicalContract(populatedAnalyticsEvent(row)))).sort();
    expect(sortedEvents(await events())).toEqual(sortedEvents(statsAnalyticsBaseline.start));
    const beforeGraphMode = await events();
    await page.getByRole('button', { name: /Weighted Rate/ }).click();
    await settleContract(page);
    expect(await events()).toEqual(beforeGraphMode);
    const tabs = page.locator('.stats-panel.open .stats-view-toggle');
    await tabs.getByRole('radio', { name: 'Mono vs Cross', exact: true }).click();
    await settleContract(page);
    await page.locator('.stats-view.open .excluded-capacity-line-legend-item').first().click();
    await tabs.getByRole('radio', { name: 'Project Track', exact: true }).click();
    await settleContract(page);
    await page.locator('.stats-view.open').getByRole('radiogroup', { name: 'Capacity side', exact: true }).getByRole('radio', { name: 'Tech', exact: true }).click();
    await page.locator('.stats-view.open').getByText('Exclude Ad Hoc', { exact: true }).click();
    await settleContract(page);
    expect(sortedEvents(await events())).toEqual(sortedEvents(statsAnalyticsBaseline.actions));
    await tabs.getByRole('radio', { name: 'Lead Times', exact: true }).click();
    await settleContract(page);
    const before = await events();
    await page.locator('.stats-view.open').getByRole('checkbox', { name: 'Exclude Ad Hoc', exact: true }).check();
    await settleContract(page);
    expect(await events()).toEqual(before);

    // Mode and N are untracked controls: a switch to a never-fetched mode adds only the stats_source read's own api_result,
    // an N change and a return to a cached mode add nothing.
    const view = page.locator('.stats-view.open');
    const modeSelect = view.getByRole('combobox', { name: 'Lead Times mode' });
    const untracked = ['stats_action', 'filter_changed', 'chart_action', 'select_content'];
    const delta = async (action) => {
        const start = (await events()).length;
        await action();
        await settleContract(page);
        return (await events()).slice(start);
    };
    for (const mode of ['closed', 'last_n']) {
        const added = await delta(() => modeSelect.selectOption(mode));
        expect(added.length, `${mode} read`).toBeGreaterThan(0);
        expect(added.filter(event => event.event_name !== 'api_result' || event.api_surface !== 'stats_source'), `${mode} extra events`).toEqual([]);
        expect(added.map(event => event.event_name).filter(name => untracked.includes(name))).toEqual([]);
    }
    expect(await delta(() => view.getByRole('combobox', { name: 'Number of epics' }).selectOption('60'))).toEqual([]);
    expect(await delta(() => modeSelect.selectOption('created'))).toEqual([]);
    expect(await delta(() => modeSelect.selectOption('closed'))).toEqual([]);
});

test('Statistics preserves group state across A B A', async ({ page }) => {
    test.setTimeout(60000);
    const calls = [];
    await installApiMocks(page, calls, { excludedCapacityEpics: ['BAU-EPIC'], groups: [
        { id: 'grp-default', name: 'Group A', teamIds: ['team-alpha'], teamLabels: { 'team-alpha': 'alpha_label' }, excludedCapacityEpics: ['BAU-EPIC'] },
        { id: 'grp-second', name: 'Group B', teamIds: ['team-beta'], teamLabels: { 'team-beta': 'beta_label' }, excludedCapacityEpics: ['BAU-EPIC'] },
    ] });
    await seedStatsContractPrefs(page, { statsView: 'burnout' });
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });
    const tabs = page.locator('.stats-panel.open .stats-view-toggle');
    const metric = () => page.locator('.stats-view.open .stats-control-group', { hasText: 'Metric' }).locator('select');
    const assignee = () => page.locator('.stats-view.open .stats-control-group', { hasText: 'Assignee' }).locator('select');
    const switchGroup = async name => {
        await page.evaluate(() => window.scrollTo(0, 0));
        await settleContract(page);
        await page.locator('.view-selector .group-dropdown-toggle').click();
        await page.locator('.view-selector .group-dropdown-option', { hasText: name }).click();
        await settleContract(page);
        await expect(page.locator('.view-selector .group-dropdown-toggle')).toContainText(name);
        await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('jira_dashboard_ui_prefs_v1')).activeGroupId)).toBe(name === 'Group A' ? 'grp-default' : 'grp-second');
    };
    const quarterRange = () => page.locator('.stats-view.open [data-stats-range="lead-times-quarter"]');
    const configureCohort = async (start, end, grouping) => {
        await tabs.getByRole('radio', { name: 'Lead Times' }).click();
        await settleContract(page);
        for (const [endpoint, quarter] of [['End', end], ['Start', start]]) {
            await quarterRange().getByRole('button', { name: `${endpoint} created quarter`, exact: true }).click();
            await quarterRange().getByRole('listbox', { name: `${endpoint} created quarter`, exact: true }).getByRole('option', { name: quarter, exact: true }).click();
            await settleContract(page);
        }
        await page.locator('.stats-view.open .stats-control-group', { hasText: 'Group By' }).getByRole('radio', { name: grouping, exact: true }).click();
        await settleContract(page);
    };
    const assertCohort = async (start, end, grouping) => {
        await tabs.getByRole('radio', { name: 'Lead Times' }).click();
        await settleContract(page);
        await expect(quarterRange().getByRole('button', { name: 'Start created quarter', exact: true })).toContainText(start);
        await expect(quarterRange().getByRole('button', { name: 'End created quarter', exact: true })).toContainText(end);
        await expect(page.locator('.stats-view.open .stats-control-group', { hasText: 'Group By' }).getByRole('radio', { name: grouping, exact: true })).toHaveAttribute('aria-checked', 'true');
        await tabs.getByRole('radio', { name: 'Burndown' }).click();
        await settleContract(page);
    };
    await expect(metric()).toBeVisible();
    await metric().selectOption('issueCount');
    await assignee().selectOption('alpha-owner');
    await expect(assignee()).toHaveValue('alpha-owner');
    await configureCohort('2026Q1', '2026Q3', 'Month');
    await tabs.getByRole('radio', { name: 'Burndown' }).click();
    await settleContract(page);
    await expect(assignee()).toHaveValue('alpha-owner');
    await switchGroup('Group B');
    await tabs.getByRole('radio', { name: 'Burndown' }).click();
    await settleContract(page);
    await metric().selectOption('storyPoints');
    await assignee().selectOption('beta-owner');
    await expect(assignee()).toHaveValue('beta-owner');
    await configureCohort('2026Q2', '2026Q4', 'Quarter');
    await tabs.getByRole('radio', { name: 'Burndown' }).click();
    await settleContract(page);
    await expect(assignee()).toHaveValue('beta-owner');
    await switchGroup('Group A');
    await expect(tabs.getByRole('radio', { name: 'Burndown' })).toHaveAttribute('aria-checked', 'true');
    await expect(metric()).toHaveValue('issueCount');
    // Original App at d0f8bc79 resets a valid saved assignee while scoped data reloads.
    // Preserve this explicitly approved baseline quirk, rather than fixing it during extraction.
    await expect(assignee()).toHaveValue('all');
    await assertCohort('2026Q1', '2026Q3', 'Month');
    const taskKeys = () => page.locator('.task-item').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-task-key')).sort());
    const beforeTasks = await taskKeys();
    expect(beforeTasks.length).toBeGreaterThan(2);
    const capture = page.locator('.stats-view.open .burnout-hover-capture');
    const bounds = await capture.boundingBox();
    // The fixture spans April 1–15. Its midpoint is April 8, after both Alpha
    // stories were created; the bottom of the stacked area selects Alpha. Offset
    // from the row's exact x so its hover line does not intercept the click.
    await capture.click({ position: { x: bounds.width / 2 + 6, y: bounds.height - 2 } });
    await expect(page.locator('.stats-view.open')).toContainText('Task list filter: Alpha Team open on 2026-04-08 (2)');
    await expect.poll(taskKeys).toEqual(['PROD-2', 'TECH-2']);
    await page.locator('.stats-view.open').getByRole('button', { name: 'Clear', exact: true }).click();
    await expect(page.locator('.stats-view.open')).not.toContainText('Task list filter:');
    await expect.poll(taskKeys).toEqual(beforeTasks);
    await switchGroup('Group B');
    await expect(tabs.getByRole('radio', { name: 'Burndown' })).toHaveAttribute('aria-checked', 'true');
    await expect(metric()).toHaveValue('storyPoints');
    await expect(assignee()).toHaveValue('all');
    await assertCohort('2026Q2', '2026Q4', 'Quarter');
    const statsBeforeReopen = requestMultiset(calls.filter(call => call.pathname.startsWith('/api/stats/')));
    await page.locator('.view-selector .eng-mode-control').getByRole('radio', { name: 'Catch Up', exact: true }).click();
    await page.locator('.view-selector .eng-mode-control').getByRole('radio', { name: 'Statistics', exact: true }).click();
    await settleContract(page);
    await expect(tabs.getByRole('radio', { name: 'Burndown' })).toHaveAttribute('aria-checked', 'true');
    expect(requestMultiset(calls.filter(call => call.pathname.startsWith('/api/stats/')))).toEqual(statsBeforeReopen);
    expect(requestMultiset(calls.filter(call => call.pathname.startsWith('/api/stats/')))).toEqual(groupReturnRequestContract.map(call => JSON.stringify(call)).sort());

    // Lead Times Mode, its Closed range and the Last N count are per-Department state too (after the frozen request contract above).
    const leadTimes = () => page.locator('.stats-view.open');
    const modeSelect = () => leadTimes().getByRole('combobox', { name: 'Lead Times mode' });
    const closedRange = () => leadTimes().locator('[data-stats-range="lead-times-quarter"]');
    const openLeadTimesTab = async () => {
        await tabs.getByRole('radio', { name: 'Lead Times' }).click();
        await settleContract(page);
    };
    await openLeadTimesTab();
    await expect(modeSelect()).toHaveValue('created');
    await modeSelect().selectOption('last_n');
    await leadTimes().getByRole('combobox', { name: 'Number of epics' }).selectOption('60');
    await settleContract(page);
    await switchGroup('Group A');
    await openLeadTimesTab();
    await expect(modeSelect()).toHaveValue('created');
    await modeSelect().selectOption('closed');
    for (const [endpoint, quarter] of [['End', '2026Q2'], ['Start', '2025Q4']]) {
        await closedRange().getByRole('button', { name: `${endpoint} closed quarter`, exact: true }).click();
        await closedRange().getByRole('listbox', { name: `${endpoint} closed quarter`, exact: true }).getByRole('option', { name: quarter, exact: true }).click();
        await settleContract(page);
    }
    await switchGroup('Group B');
    await openLeadTimesTab();
    await expect(modeSelect()).toHaveValue('last_n');
    await expect(leadTimes().getByRole('combobox', { name: 'Number of epics' })).toHaveValue('60');
    await switchGroup('Group A');
    await openLeadTimesTab();
    await expect(modeSelect()).toHaveValue('closed');
    await expect(closedRange().getByRole('button', { name: 'Start closed quarter', exact: true })).toContainText('2025Q4');
    await expect(closedRange().getByRole('button', { name: 'End closed quarter', exact: true })).toContainText('2026Q2');
    await modeSelect().selectOption('created');
    await expect(closedRange().getByRole('button', { name: 'Start created quarter', exact: true })).toContainText('2026Q1');
    await expect(closedRange().getByRole('button', { name: 'End created quarter', exact: true })).toContainText('2026Q3');
});

// Frozen from original App at d0f8bc79 before extraction; each mode has its own ledger.
const coldModeRequestContracts = {
    "catch-up": [
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {
                "epicKeys": "PROD-EPIC",
                "groupId": "grp-default",
                "project": "product",
                "purpose": "ready-to-close",
                "sprint": "",
                "sprintName": "2026Q2 Sprint 42",
                "team": "all",
                "teamIds": "team-alpha,team-beta",
                "teamLabels": "alpha_label,beta_label"
            },
            "pathname": "/api/tasks-with-team-name",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {
                "epicKeys": "TECH-EPIC",
                "groupId": "grp-default",
                "project": "tech",
                "purpose": "ready-to-close",
                "sprint": "",
                "sprintName": "2026Q2 Sprint 42",
                "team": "all",
                "teamIds": "team-alpha,team-beta",
                "teamLabels": "alpha_label,beta_label"
            },
            "pathname": "/api/tasks-with-team-name",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {
                "groupId": "grp-default",
                "project": "product",
                "purpose": "alerts",
                "sprint": "34625",
                "sprintName": "2026Q2 Sprint 42",
                "team": "all",
                "teamIds": "team-alpha,team-beta",
                "teamLabels": "alpha_label,beta_label"
            },
            "pathname": "/api/tasks-with-team-name",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {
                "groupId": "grp-default",
                "project": "product",
                "sprint": "34625",
                "sprintName": "2026Q2 Sprint 42",
                "team": "all",
                "teamIds": "team-alpha,team-beta",
                "teamLabels": "alpha_label,beta_label"
            },
            "pathname": "/api/tasks-with-team-name",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {
                "groupId": "grp-default",
                "project": "tech",
                "purpose": "alerts",
                "sprint": "34625",
                "sprintName": "2026Q2 Sprint 42",
                "team": "all",
                "teamIds": "team-alpha,team-beta",
                "teamLabels": "alpha_label,beta_label"
            },
            "pathname": "/api/tasks-with-team-name",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {
                "groupId": "grp-default",
                "project": "tech",
                "sprint": "34625",
                "sprintName": "2026Q2 Sprint 42",
                "team": "all",
                "teamIds": "team-alpha,team-beta",
                "teamLabels": "alpha_label,beta_label"
            },
            "pathname": "/api/tasks-with-team-name",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {
                "groupId": "grp-default",
                "sprint": "34625",
                "sprintName": "2026Q2 Sprint 42",
                "sprintState": "active"
            },
            "pathname": "/api/eng/story-readiness",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {
                "includeViewConfig": "true"
            },
            "pathname": "/api/config",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {
                "sprint": "34625",
                "teamIds": "team-alpha,team-beta"
            },
            "pathname": "/api/missing-info",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {},
            "pathname": "/api/groups-config",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {},
            "pathname": "/api/projects/selected",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {},
            "pathname": "/api/sprints",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {},
            "pathname": "/api/stats/priority-weights-config",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "POST",
            "params": {},
            "pathname": "/api/auth/refresh",
            "requestedWith": "jira-execution-planner"
        },
        {
            "body": {
                "keys": [
                    "PROD-1",
                    "PROD-10",
                    "PROD-11",
                    "PROD-12",
                    "PROD-2",
                    "PROD-3",
                    "PROD-4",
                    "PROD-5",
                    "PROD-6",
                    "PROD-7",
                    "PROD-8",
                    "PROD-9",
                    "TECH-1",
                    "TECH-10",
                    "TECH-11",
                    "TECH-12",
                    "TECH-2",
                    "TECH-3",
                    "TECH-4",
                    "TECH-5",
                    "TECH-6",
                    "TECH-7",
                    "TECH-8",
                    "TECH-9"
                ]
            },
            "csrf": "absent",
            "method": "POST",
            "params": {},
            "pathname": "/api/dependencies",
            "requestedWith": "jira-execution-planner"
        }
    ],
    "planning": [
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {
                "groupId": "grp-default",
                "project": "product",
                "sprint": "34625",
                "sprintName": "2026Q2 Sprint 42",
                "team": "all",
                "teamIds": "team-alpha,team-beta",
                "teamLabels": "alpha_label,beta_label"
            },
            "pathname": "/api/tasks-with-team-name",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {
                "groupId": "grp-default",
                "project": "tech",
                "sprint": "34625",
                "sprintName": "2026Q2 Sprint 42",
                "team": "all",
                "teamIds": "team-alpha,team-beta",
                "teamLabels": "alpha_label,beta_label"
            },
            "pathname": "/api/tasks-with-team-name",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {
                "groupId": "grp-default",
                "sprint": "34625",
                "sprintName": "2026Q2 Sprint 42",
                "sprintState": "active"
            },
            "pathname": "/api/eng/story-readiness",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {
                "includeViewConfig": "true"
            },
            "pathname": "/api/config",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {},
            "pathname": "/api/groups-config",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {},
            "pathname": "/api/projects/selected",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {},
            "pathname": "/api/sprints",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {},
            "pathname": "/api/stats/priority-weights-config",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "POST",
            "params": {},
            "pathname": "/api/auth/refresh",
            "requestedWith": "jira-execution-planner"
        },
        {
            "body": {
                "keys": [
                    "PROD-1",
                    "PROD-10",
                    "PROD-11",
                    "PROD-12",
                    "PROD-2",
                    "PROD-3",
                    "PROD-4",
                    "PROD-5",
                    "PROD-6",
                    "PROD-7",
                    "PROD-8",
                    "PROD-9",
                    "TECH-1",
                    "TECH-10",
                    "TECH-11",
                    "TECH-12",
                    "TECH-2",
                    "TECH-3",
                    "TECH-4",
                    "TECH-5",
                    "TECH-6",
                    "TECH-7",
                    "TECH-8",
                    "TECH-9"
                ]
            },
            "csrf": "absent",
            "method": "POST",
            "params": {},
            "pathname": "/api/dependencies",
            "requestedWith": "jira-execution-planner"
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": { "groupId": "grp-default" },
            "pathname": "/api/eng/sprints/34625/review",
            "requestedWith": "jira-execution-planner"
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {},
            "pathname": "/api/auth/csrf",
            "requestedWith": "jira-execution-planner"
        },
        {
            "body": { "teamIds": ["team-alpha", "team-beta"] },
            "csrf": "present",
            "method": "POST",
            "params": {},
            "pathname": "/api/eng/sprints/34625/assignee-capacity/planned/read",
            "requestedWith": "jira-execution-planner"
        }
    ],
    "teams": [
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {
                "groupId": "grp-default",
                "project": "product",
                "sprint": "34625",
                "sprintName": "2026Q2 Sprint 42",
                "team": "all",
                "teamIds": "team-alpha,team-beta",
                "teamLabels": "alpha_label,beta_label"
            },
            "pathname": "/api/tasks-with-team-name",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {
                "groupId": "grp-default",
                "project": "tech",
                "sprint": "34625",
                "sprintName": "2026Q2 Sprint 42",
                "team": "all",
                "teamIds": "team-alpha,team-beta",
                "teamLabels": "alpha_label,beta_label"
            },
            "pathname": "/api/tasks-with-team-name",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {
                "includeViewConfig": "true"
            },
            "pathname": "/api/config",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {},
            "pathname": "/api/groups-config",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {},
            "pathname": "/api/projects/selected",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {},
            "pathname": "/api/sprints",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {},
            "pathname": "/api/stats/priority-weights-config",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "POST",
            "params": {},
            "pathname": "/api/auth/refresh",
            "requestedWith": "jira-execution-planner"
        },
        {
            "body": {
                "keys": [
                    "PROD-1",
                    "PROD-10",
                    "PROD-11",
                    "PROD-12",
                    "PROD-2",
                    "PROD-3",
                    "PROD-4",
                    "PROD-5",
                    "PROD-6",
                    "PROD-7",
                    "PROD-8",
                    "PROD-9",
                    "TECH-1",
                    "TECH-10",
                    "TECH-11",
                    "TECH-12",
                    "TECH-2",
                    "TECH-3",
                    "TECH-4",
                    "TECH-5",
                    "TECH-6",
                    "TECH-7",
                    "TECH-8",
                    "TECH-9"
                ]
            },
            "csrf": "absent",
            "method": "POST",
            "params": {},
            "pathname": "/api/dependencies",
            "requestedWith": "jira-execution-planner"
        }
    ],
    "priority": [
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {
                "groupId": "grp-default",
                "project": "product",
                "sprint": "34625",
                "sprintName": "2026Q2 Sprint 42",
                "team": "all",
                "teamIds": "team-alpha,team-beta",
                "teamLabels": "alpha_label,beta_label"
            },
            "pathname": "/api/tasks-with-team-name",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {
                "groupId": "grp-default",
                "project": "tech",
                "sprint": "34625",
                "sprintName": "2026Q2 Sprint 42",
                "team": "all",
                "teamIds": "team-alpha,team-beta",
                "teamLabels": "alpha_label,beta_label"
            },
            "pathname": "/api/tasks-with-team-name",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {
                "includeViewConfig": "true"
            },
            "pathname": "/api/config",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {},
            "pathname": "/api/groups-config",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {},
            "pathname": "/api/projects/selected",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {},
            "pathname": "/api/sprints",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {},
            "pathname": "/api/stats/priority-weights-config",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "POST",
            "params": {},
            "pathname": "/api/auth/refresh",
            "requestedWith": "jira-execution-planner"
        },
        {
            "body": {
                "keys": [
                    "PROD-1",
                    "PROD-10",
                    "PROD-11",
                    "PROD-12",
                    "PROD-2",
                    "PROD-3",
                    "PROD-4",
                    "PROD-5",
                    "PROD-6",
                    "PROD-7",
                    "PROD-8",
                    "PROD-9",
                    "TECH-1",
                    "TECH-10",
                    "TECH-11",
                    "TECH-12",
                    "TECH-2",
                    "TECH-3",
                    "TECH-4",
                    "TECH-5",
                    "TECH-6",
                    "TECH-7",
                    "TECH-8",
                    "TECH-9"
                ]
            },
            "csrf": "absent",
            "method": "POST",
            "params": {},
            "pathname": "/api/dependencies",
            "requestedWith": "jira-execution-planner"
        }
    ],
    "burnout": [
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {
                "groupId": "grp-default",
                "project": "product",
                "sprint": "34625",
                "sprintName": "2026Q2 Sprint 42",
                "team": "all",
                "teamIds": "team-alpha,team-beta",
                "teamLabels": "alpha_label,beta_label"
            },
            "pathname": "/api/tasks-with-team-name",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {
                "groupId": "grp-default",
                "project": "tech",
                "sprint": "34625",
                "sprintName": "2026Q2 Sprint 42",
                "team": "all",
                "teamIds": "team-alpha,team-beta",
                "teamLabels": "alpha_label,beta_label"
            },
            "pathname": "/api/tasks-with-team-name",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {
                "includeViewConfig": "true"
            },
            "pathname": "/api/config",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {},
            "pathname": "/api/groups-config",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {},
            "pathname": "/api/projects/selected",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {},
            "pathname": "/api/sprints",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {},
            "pathname": "/api/stats/priority-weights-config",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "POST",
            "params": {},
            "pathname": "/api/auth/refresh",
            "requestedWith": "jira-execution-planner"
        },
        {
            "body": {
                "includePostSprintClosures": false,
                "issueKeys": [
                    "PROD-3",
                    "PROD-6",
                    "PROD-9",
                    "PROD-12",
                    "PROD-1",
                    "PROD-2",
                    "PROD-4",
                    "PROD-5",
                    "PROD-7",
                    "PROD-8",
                    "PROD-10",
                    "PROD-11",
                    "TECH-3",
                    "TECH-6",
                    "TECH-9",
                    "TECH-12",
                    "TECH-1",
                    "TECH-2",
                    "TECH-4",
                    "TECH-5",
                    "TECH-7",
                    "TECH-8",
                    "TECH-10",
                    "TECH-11"
                ],
                "sprint": "2026Q2 Sprint 42",
                "teamIds": [
                    "team-alpha",
                    "team-beta"
                ]
            },
            "csrf": "absent",
            "method": "POST",
            "params": {},
            "pathname": "/api/stats/burnout",
            "requestedWith": "jira-execution-planner"
        },
        {
            "body": {
                "keys": [
                    "PROD-1",
                    "PROD-10",
                    "PROD-11",
                    "PROD-12",
                    "PROD-2",
                    "PROD-3",
                    "PROD-4",
                    "PROD-5",
                    "PROD-6",
                    "PROD-7",
                    "PROD-8",
                    "PROD-9",
                    "TECH-1",
                    "TECH-10",
                    "TECH-11",
                    "TECH-12",
                    "TECH-2",
                    "TECH-3",
                    "TECH-4",
                    "TECH-5",
                    "TECH-6",
                    "TECH-7",
                    "TECH-8",
                    "TECH-9"
                ]
            },
            "csrf": "absent",
            "method": "POST",
            "params": {},
            "pathname": "/api/dependencies",
            "requestedWith": "jira-execution-planner"
        }
    ],
    "cohort": [
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {
                "groupId": "grp-default",
                "project": "product",
                "sprint": "34625",
                "sprintName": "2026Q2 Sprint 42",
                "team": "all",
                "teamIds": "team-alpha,team-beta",
                "teamLabels": "alpha_label,beta_label"
            },
            "pathname": "/api/tasks-with-team-name",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {
                "groupId": "grp-default",
                "project": "tech",
                "sprint": "34625",
                "sprintName": "2026Q2 Sprint 42",
                "team": "all",
                "teamIds": "team-alpha,team-beta",
                "teamLabels": "alpha_label,beta_label"
            },
            "pathname": "/api/tasks-with-team-name",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {
                "includeViewConfig": "true"
            },
            "pathname": "/api/config",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {},
            "pathname": "/api/groups-config",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {},
            "pathname": "/api/projects/selected",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {},
            "pathname": "/api/sprints",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {},
            "pathname": "/api/stats/priority-weights-config",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "POST",
            "params": {},
            "pathname": "/api/auth/refresh",
            "requestedWith": "jira-execution-planner"
        },
        {
            "body": {
                "adHocCapacityEpics": [],
                "components": [],
                "endQuarter": "2026Q2",
                "refresh": false,
                "startQuarter": "2026Q1",
                "teamIds": [
                    "team-alpha",
                    "team-beta"
                ]
            },
            "csrf": "absent",
            "method": "POST",
            "params": {},
            "pathname": "/api/stats/epic-cohort",
            "requestedWith": "jira-execution-planner"
        },
        {
            "body": {
                "keys": [
                    "PROD-1",
                    "PROD-10",
                    "PROD-11",
                    "PROD-12",
                    "PROD-2",
                    "PROD-3",
                    "PROD-4",
                    "PROD-5",
                    "PROD-6",
                    "PROD-7",
                    "PROD-8",
                    "PROD-9",
                    "TECH-1",
                    "TECH-10",
                    "TECH-11",
                    "TECH-12",
                    "TECH-2",
                    "TECH-3",
                    "TECH-4",
                    "TECH-5",
                    "TECH-6",
                    "TECH-7",
                    "TECH-8",
                    "TECH-9"
                ]
            },
            "csrf": "absent",
            "method": "POST",
            "params": {},
            "pathname": "/api/dependencies",
            "requestedWith": "jira-execution-planner"
        }
    ],
    "excludedCapacity": [
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {
                "includeViewConfig": "true"
            },
            "pathname": "/api/config",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {},
            "pathname": "/api/groups-config",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {},
            "pathname": "/api/projects/selected",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {},
            "pathname": "/api/sprints",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {},
            "pathname": "/api/stats/priority-weights-config",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "POST",
            "params": {},
            "pathname": "/api/auth/refresh",
            "requestedWith": "jira-execution-planner"
        },
        {
            "body": {
                "groupId": "grp-default",
                "sprintIds": [
                    "34625"
                ],
                "teamIds": [
                    "team-alpha",
                    "team-beta"
                ]
            },
            "csrf": "absent",
            "method": "POST",
            "params": {},
            "pathname": "/api/stats/excluded-capacity-source",
            "requestedWith": "jira-execution-planner"
        }
    ],
    "monoCrossShare": [
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {
                "includeViewConfig": "true"
            },
            "pathname": "/api/config",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {},
            "pathname": "/api/groups-config",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {},
            "pathname": "/api/projects/selected",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {},
            "pathname": "/api/sprints",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {},
            "pathname": "/api/stats/priority-weights-config",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "POST",
            "params": {},
            "pathname": "/api/auth/refresh",
            "requestedWith": "jira-execution-planner"
        },
        {
            "body": {
                "groupId": "grp-default",
                "sprintIds": [
                    "34625"
                ],
                "teamIds": [
                    "team-alpha",
                    "team-beta"
                ]
            },
            "csrf": "absent",
            "method": "POST",
            "params": {},
            "pathname": "/api/stats/excluded-capacity-source",
            "requestedWith": "jira-execution-planner"
        }
    ],
    "projectTrack": [
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {
                "includeViewConfig": "true"
            },
            "pathname": "/api/config",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {},
            "pathname": "/api/groups-config",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {},
            "pathname": "/api/projects/selected",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {},
            "pathname": "/api/sprints",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "GET",
            "params": {},
            "pathname": "/api/stats/priority-weights-config",
            "requestedWith": null
        },
        {
            "body": null,
            "csrf": "absent",
            "method": "POST",
            "params": {},
            "pathname": "/api/auth/refresh",
            "requestedWith": "jira-execution-planner"
        },
        {
            "body": {
                "epicKeys": [
                    "BAU-EPIC",
                    "PROD-EPIC"
                ]
            },
            "csrf": "absent",
            "method": "POST",
            "params": {},
            "pathname": "/api/stats/project-track-phase-durations",
            "requestedWith": "jira-execution-planner"
        },
        {
            "body": {
                "groupId": "grp-default",
                "sprintIds": [
                    "34625"
                ],
                "teamIds": [
                    "team-alpha",
                    "team-beta"
                ]
            },
            "csrf": "absent",
            "method": "POST",
            "params": {},
            "pathname": "/api/stats/excluded-capacity-source",
            "requestedWith": "jira-execution-planner"
        }
    ]
};

// Positive app-owned dataLayer records captured before source moves;
// pageviews updated for the ENG mode/subview hierarchy.
const statsAnalyticsBaseline = {
    "start": [
        {
            "event": "userevent", "trigger": "userevent", "event_type": "event",
            "event_name": "login", "feature_name": "auth", "method": "atlassian_oauth",
            "result": "success", "source_surface": "dashboard", "auth_mode": "atlassian_oauth"
        },
        {
            "event": "pageview",
            "trigger": "pageview",
            "event_type": "pageview",
            "event_name": "page_view",
            "dashboard_view": "eng",
            "auth_mode": "atlassian_oauth",
            "source_surface": "dashboard",
            "eng_mode": "statistics",
            "page_name": "eng/statistics/teams",
            "page_title": "ENG / Statistics / Teams",
            "page_path": "/eng/statistics/teams",
            "page_location": `${new URL(appBaseUrl).origin}/eng/statistics/teams`
        },
        {
            "event": "userevent",
            "trigger": "userevent",
            "event_type": "event",
            "event_name": "api_result",
            "feature_name": "eng",
            "api_surface": "eng_tasks",
            "method": "GET",
            "status_bucket": "2xx",
            "result": "success",
            "duration_bucket": "under_1s",
            "cache_state": "unknown"
        },
        {
            "event": "userevent",
            "trigger": "userevent",
            "event_type": "event",
            "event_name": "api_result",
            "feature_name": "eng",
            "api_surface": "eng_tasks",
            "method": "GET",
            "status_bucket": "2xx",
            "result": "success",
            "duration_bucket": "under_1s",
            "cache_state": "unknown"
        }
    ],
    "actions": [
        {
            "event": "userevent", "trigger": "userevent", "event_type": "event",
            "event_name": "login", "feature_name": "auth", "method": "atlassian_oauth",
            "result": "success", "source_surface": "dashboard", "auth_mode": "atlassian_oauth"
        },
        {
            "event": "pageview",
            "trigger": "pageview",
            "event_type": "pageview",
            "event_name": "page_view",
            "dashboard_view": "eng",
            "auth_mode": "atlassian_oauth",
            "source_surface": "dashboard",
            "eng_mode": "statistics",
            "page_name": "eng/statistics/teams",
            "page_title": "ENG / Statistics / Teams",
            "page_path": "/eng/statistics/teams",
            "page_location": `${new URL(appBaseUrl).origin}/eng/statistics/teams`
        },
        {
            "event": "userevent",
            "trigger": "userevent",
            "event_type": "event",
            "event_name": "api_result",
            "feature_name": "eng",
            "api_surface": "eng_tasks",
            "method": "GET",
            "status_bucket": "2xx",
            "result": "success",
            "duration_bucket": "under_1s",
            "cache_state": "unknown"
        },
        {
            "event": "userevent",
            "trigger": "userevent",
            "event_type": "event",
            "event_name": "api_result",
            "feature_name": "eng",
            "api_surface": "eng_tasks",
            "method": "GET",
            "status_bucket": "2xx",
            "result": "success",
            "duration_bucket": "under_1s",
            "cache_state": "unknown"
        },
        {
            "event": "userevent",
            "trigger": "userevent",
            "event_type": "event",
            "event_name": "stats_action",
            "feature_name": "stats",
            "stats_view": "monocrossshare",
            "source_surface": "stats",
            "workflow_action": "view_change"
        },
        {
            "event": "pageview",
            "trigger": "pageview",
            "event_type": "pageview",
            "event_name": "page_view",
            "dashboard_view": "eng",
            "auth_mode": "atlassian_oauth",
            "source_surface": "dashboard",
            "eng_mode": "statistics",
            "page_name": "eng/statistics/mono_cross_share",
            "page_title": "ENG / Statistics / Mono vs Cross",
            "page_path": "/eng/statistics/mono_cross_share",
            "page_location": `${new URL(appBaseUrl).origin}/eng/statistics/mono_cross_share`
        },
        {
            "event": "userevent",
            "trigger": "userevent",
            "event_type": "event",
            "event_name": "api_result",
            "feature_name": "stats",
            "api_surface": "stats_source",
            "method": "POST",
            "status_bucket": "2xx",
            "result": "success",
            "duration_bucket": "under_1s",
            "cache_state": "unknown"
        },
        {
            "event": "userevent",
            "trigger": "userevent",
            "event_type": "event",
            "event_name": "chart_action",
            "feature_name": "stats",
            "stats_view": "monocrossshare",
            "source_surface": "stats",
            "workflow_action": "isolate_series",
            "chart_id": "excluded_capacity",
            "series_type": "team"
        },
        {
            "event": "userevent",
            "trigger": "userevent",
            "event_type": "event",
            "event_name": "stats_action",
            "feature_name": "stats",
            "stats_view": "projecttrack",
            "source_surface": "stats",
            "workflow_action": "view_change"
        },
        {
            "event": "pageview",
            "trigger": "pageview",
            "event_type": "pageview",
            "event_name": "page_view",
            "dashboard_view": "eng",
            "auth_mode": "atlassian_oauth",
            "source_surface": "dashboard",
            "eng_mode": "statistics",
            "page_name": "eng/statistics/project_track",
            "page_title": "ENG / Statistics / Project Track",
            "page_path": "/eng/statistics/project_track",
            "page_location": `${new URL(appBaseUrl).origin}/eng/statistics/project_track`
        },
        {
            "event": "userevent",
            "trigger": "userevent",
            "event_type": "event",
            "event_name": "api_result",
            "feature_name": "stats",
            "api_surface": "stats_source",
            "method": "POST",
            "status_bucket": "2xx",
            "result": "success",
            "duration_bucket": "under_1s",
            "cache_state": "unknown"
        },
        {
            "event": "userevent",
            "trigger": "userevent",
            "event_type": "event",
            "event_name": "chart_action",
            "feature_name": "stats",
            "stats_view": "projecttrack",
            "source_surface": "stats",
            "workflow_action": "capacity_side_change",
            "chart_id": "project_track",
            "capacity_side": "tech"
        },
        {
            "event": "userevent",
            "trigger": "userevent",
            "event_type": "event",
            "event_name": "filter_changed",
            "feature_name": "stats",
            "stats_view": "projecttrack",
            "source_surface": "stats",
            "filter_type": "exclude_ad_hoc",
            "chart_id": "project_track",
            "value_state": "on"
        },
        {
            "event": "userevent",
            "trigger": "userevent",
            "event_type": "event",
            "event_name": "api_result",
            "feature_name": "stats",
            "api_surface": "stats_source",
            "method": "POST",
            "status_bucket": "2xx",
            "result": "success",
            "duration_bucket": "under_1s",
            "cache_state": "unknown"
        }
    ]
};

// Frozen from original App at d0f8bc79: complete A → B → A → B flow, including
// both quarter endpoints, chart filtering/Clear and warmed same-scope reopen.
const groupReturnRequestContract = [
    {
        "body": null,
        "csrf": "absent",
        "method": "GET",
        "params": {},
        "pathname": "/api/stats/priority-weights-config",
        "requestedWith": null
    },
    {
        "body": {
            "includePostSprintClosures": false,
            "issueKeys": [
                "PROD-6",
                "PROD-12",
                "PROD-2",
                "PROD-4",
                "PROD-8",
                "PROD-10",
                "TECH-6",
                "TECH-12",
                "TECH-2",
                "TECH-4",
                "TECH-8",
                "TECH-10"
            ],
            "sprint": "2026Q2 Sprint 42",
            "teamIds": [
                "team-alpha"
            ]
        },
        "csrf": "absent",
        "method": "POST",
        "params": {},
        "pathname": "/api/stats/burnout",
        "requestedWith": "jira-execution-planner"
    },
    {
        "body": {
            "adHocCapacityEpics": [],
            "components": [],
            "endQuarter": "2026Q2",
            "refresh": false,
            "startQuarter": "2026Q1",
            "teamIds": [
                "team-alpha"
            ]
        },
        "csrf": "absent",
        "method": "POST",
        "params": {},
        "pathname": "/api/stats/epic-cohort",
        "requestedWith": "jira-execution-planner"
    },
    {
        "body": {
            "adHocCapacityEpics": [],
            "components": [],
            "endQuarter": "2026Q3",
            "refresh": false,
            "startQuarter": "2026Q1",
            "teamIds": [
                "team-alpha"
            ]
        },
        "csrf": "absent",
        "method": "POST",
        "params": {},
        "pathname": "/api/stats/epic-cohort",
        "requestedWith": "jira-execution-planner"
    },
    {
        "body": {
            "includePostSprintClosures": false,
            "issueKeys": [
                "PROD-3",
                "PROD-9",
                "PROD-1",
                "PROD-5",
                "PROD-7",
                "PROD-11",
                "TECH-3",
                "TECH-9",
                "TECH-1",
                "TECH-5",
                "TECH-7",
                "TECH-11"
            ],
            "sprint": "2026Q2 Sprint 42",
            "teamIds": [
                "team-beta"
            ]
        },
        "csrf": "absent",
        "method": "POST",
        "params": {},
        "pathname": "/api/stats/burnout",
        "requestedWith": "jira-execution-planner"
    },
    {
        "body": {
            "adHocCapacityEpics": [],
            "components": [],
            "endQuarter": "2026Q2",
            "refresh": false,
            "startQuarter": "2026Q1",
            "teamIds": [
                "team-beta"
            ]
        },
        "csrf": "absent",
        "method": "POST",
        "params": {},
        "pathname": "/api/stats/epic-cohort",
        "requestedWith": "jira-execution-planner"
    },
    {
        "body": {
            "adHocCapacityEpics": [],
            "components": [],
            "endQuarter": "2026Q4",
            "refresh": false,
            "startQuarter": "2026Q1",
            "teamIds": [
                "team-beta"
            ]
        },
        "csrf": "absent",
        "method": "POST",
        "params": {},
        "pathname": "/api/stats/epic-cohort",
        "requestedWith": "jira-execution-planner"
    },
    {
        "body": {
            "adHocCapacityEpics": [],
            "components": [],
            "endQuarter": "2026Q4",
            "refresh": false,
            "startQuarter": "2026Q2",
            "teamIds": [
                "team-beta"
            ]
        },
        "csrf": "absent",
        "method": "POST",
        "params": {},
        "pathname": "/api/stats/epic-cohort",
        "requestedWith": "jira-execution-planner"
    }
];


test('Statistics shared scope preserves identity across mounted renders', async ({ page }) => {
    const bundle = buildEngScopeProbeBundle();
    await page.route('https://eng-scope.synthetic.invalid/**', route => route.fulfill({
        contentType: 'text/html', body: '<!doctype html><html><body><div id="root"></div><script>' + bundle + '</script></body></html>',
    }));
    await page.goto('https://eng-scope.synthetic.invalid/');
    await expect(page.getByRole('button', { name: 'Unrelated 0', exact: true })).toBeVisible();
    const initial = await page.evaluateHandle(() => window.__ENG_SCOPE_PROBE__);
    const names = ['activeGroupId', 'selectedSprint', 'selectedSprintInfo', 'isAllTeamsSelected', 'selectedTeamSet', 'teamNameById', 'teamOptions', 'capacityTasks', 'techProjectKeys', 'excludedEpicSet', 'adHocEpicSet', 'adHocEpicSignature'];
    expect(await initial.evaluate(scope => Object.keys(scope))).toEqual(names);
    await page.getByRole('button', { name: 'Unrelated 0', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Unrelated 1', exact: true })).toBeVisible();
    expect(await initial.evaluate(scope => window.__ENG_SCOPE_PROBE__ === scope)).toBe(true);
    await page.getByRole('button', { name: 'Change sprint', exact: true }).click();
    await expect(page.getByText('sprint-b', { exact: true })).toBeVisible();
    expect(await initial.evaluate(scope => window.__ENG_SCOPE_PROBE__ !== scope)).toBe(true);
    expect(await page.evaluate(() => window.__ENG_SCOPE_PROBE__.selectedSprint)).toBe('sprint-b');
    expect(await page.evaluate(() => Object.keys(window.__ENG_SCOPE_PROBE__))).toEqual(names);
    expect(await initial.evaluate(scope => Object.keys(scope).filter(name => name !== 'selectedSprint').every(name => window.__ENG_SCOPE_PROBE__[name] === scope[name]))).toBe(true);
    await initial.dispose();
});

function lazyManifest() {
    const dist = path.join(repoRoot, 'frontend/dist');
    const files = fs.readdirSync(dist).filter(name => /^lazy-views-[a-f0-9]{64}\.json$/.test(name));
    expect(files).toHaveLength(1);
    return JSON.parse(fs.readFileSync(path.join(dist, files[0]), 'utf8'));
}
// The static import graph esbuild wrote into the committed dist: `import{...}from"./x.js"` and `export{...}from"./x.js"`,
// never the dynamic `import("./x.js")` that makes a lazy view.
function staticDistImports(file) {
    const source = fs.readFileSync(path.join(repoRoot, 'frontend/dist', file), 'utf8');
    return [...source.matchAll(/(?:^|[;}\s])(?:import|export)(?:[^"'`;()]*?from\s*)?["']\.\/([^"']+\.js)["']/g)]
        .map(match => path.posix.join(path.posix.dirname(file), match[1]));
}
function staticDistClosure(file, seen = new Set()) {
    if (seen.has(file)) return seen;
    seen.add(file);
    for (const dependency of staticDistImports(file)) staticDistClosure(dependency, seen);
    return seen;
}
// Chunks the Admin tab needs that the entry does not already import and that Settings does not load with its own chunk:
// the Admin chunk and any chunk only it (and its dependencies) reaches. These are what a first open may request.
function adminExclusiveChunks(manifest) {
    const entry = staticDistClosure('dashboard.js');
    const settings = staticDistClosure(manifest.views.settings.path);
    return [...staticDistClosure(manifest.views.adminSettings.path)].filter(file => !entry.has(file) && !settings.has(file)).sort();
}
function watchDistChunkRequests(page) {
    const requested = [];
    page.on('request', request => {
        const { pathname, searchParams } = new URL(request.url());
        if (pathname.startsWith('/frontend/dist/chunks/')) requested.push({ file: pathname.slice('/frontend/dist/'.length), retry: searchParams.get('jep_retry') });
    });
    return requested;
}
const requestsFor = (requested, file) => requested.filter(entry => entry.file === file);
// Records whether a node containing `text` is ever added; a later reopen must not suspend again.
async function watchLazyFallback(page, text) {
    await page.evaluate(text => {
        window.__lazyFallbackSeen = false;
        new MutationObserver(records => {
            if (records.some(record => [...record.addedNodes].some(node => (node.textContent || '').includes(text)))) window.__lazyFallbackSeen = true;
        }).observe(document.body, { childList: true, subtree: true });
    }, text);
}
const lazyFallbackSeen = page => page.evaluate(() => window.__lazyFallbackSeen);
async function installLazyStatsProbe(page, { abortRetry = false, mutateManifest, missingChunk = false, missingManifest = false } = {}) {
    const manifest = lazyManifest();
    const requests = { chunks: [], manifests: [], documents: [] };
    page.on('request', request => {
        const url = new URL(request.url());
        if (request.isNavigationRequest() && request.frame() === page.mainFrame()) requests.documents.push(url.pathname);
    });
    await page.route(`**/frontend/dist/${manifest.views.stats.path}*`, async route => {
        const url = new URL(route.request().url()); requests.chunks.push(url.href);
        if (missingChunk) return requests.documents.length > 1 ? route.fallback() : route.fulfill({ status: 404, contentType: 'text/html', body: 'Not found' });
        if (!url.searchParams.has('jep_retry') || abortRetry) return route.abort('failed');
        return route.fallback();
    });
    await page.route('**/frontend/dist/lazy-views-*.json', async route => {
        requests.manifests.push(route.request().url());
        if (missingManifest) return route.fulfill({ status: 404, contentType: 'text/html', body: 'Not found' });
        if (!mutateManifest) return route.fallback();
        const changed = JSON.parse(JSON.stringify(manifest)); mutateManifest(changed);
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(changed) });
    });
    return { manifest, requests };
}

test('Statistics lazy Retry refetches its chunk after one abort', async ({ page }, testInfo) => {
    const calls = [];
    await installApiMocks(page, calls, { useCommittedDist: true });
    await seedStatsContractPrefs(page, { showStats: false });
    const { requests, manifest } = await installLazyStatsProbe(page);
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Filter teams', exact: true }).click();
    await page.locator('.team-dropdown-panel').getByLabel('Alpha Team', { exact: true }).check();
    await page.getByRole('textbox', { name: 'Filter teams', exact: true }).press('Escape');
    await expect(page.locator('.team-dropdown-selection-label').first()).toHaveText('Alpha Team');
    await page.locator('.view-selector .eng-mode-control').getByRole('radio', { name: 'Statistics', exact: true }).click();
    await page.addStyleTag({ content: '* { transition: none !important; animation: none !important; }' });
    const retry = page.getByRole('button', { name: 'Retry', exact: true });
    await retry.hover();
    const hover = await retry.evaluate(node => {
        const style = getComputedStyle(node);
        return { color: style.color, background: style.backgroundColor };
    });
    expect(hover.color).not.toBe(hover.background);
    await testInfo.attach('lazy-retry-before', { body: await page.screenshot({ path: `${screenshotDir}/lazy-retry-before.png` }), contentType: 'image/png' });
    await retry.click();
    await expect(page.locator('.stats-panel.open .stats-view-toggle')).toBeVisible();
    await testInfo.attach('lazy-retry-after', { body: await page.screenshot({ path: `${screenshotDir}/lazy-retry-after.png` }), contentType: 'image/png' });
    expect(requests.chunks).toHaveLength(2);
    expect(new URL(requests.chunks[0]).search).toBe('');
    expect(new URL(requests.chunks[1]).searchParams.get('jep_retry')).toBe('1');
    expect(requests.manifests).toEqual([`${appBaseUrl}/frontend/dist/lazy-views-${manifest.buildId}.json`]);
    await expect(page.locator('.team-dropdown-selection-label').first()).toHaveText('Alpha Team');
    const modes = page.locator('.view-selector .eng-mode-control');
    await modes.getByRole('radio', { name: 'Catch Up', exact: true }).click();
    await watchLazyFallback(page, 'Loading Statistics…');
    await modes.getByRole('radio', { name: 'Statistics', exact: true }).click();
    await expect(page.locator('.stats-panel.open')).toBeVisible();
    expect(await lazyFallbackSeen(page)).toBe(false);
    expect(requests.chunks).toHaveLength(2);
    await page.getByRole('button', { name: 'Filter teams', exact: true }).click();
    await expect(page.locator('.team-dropdown-panel').getByLabel('Alpha Team', { exact: true })).toBeChecked();
});

test('Statistics lazy failure twice offers reload guidance', async ({ page }) => {
    await installApiMocks(page, [], { useCommittedDist: true });
    await seedStatsContractPrefs(page);
    const { requests } = await installLazyStatsProbe(page, { abortRetry: true });
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Retry', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('Reload the page to get the latest version');
    await expect(page.getByRole('button', { name: 'Reload page', exact: true })).toBeVisible();
    await settleContract(page);
    expect(requests.chunks).toHaveLength(2);
    expect(requests.manifests).toHaveLength(1);
    expect(requests.documents).toEqual(['/']);
    await expect(page.getByRole('button', { name: 'Retry', exact: true })).toHaveCount(0);
});

test('Statistics missing deployed assets offer a working page reload', async ({ page }, testInfo) => {
    await installApiMocks(page, [], { useCommittedDist: true, authMode: 'atlassian_oauth', analyticsContext: { enabled: true } });
    await seedStatsContractPrefs(page);
    const { requests } = await installLazyStatsProbe(page, { missingChunk: true, missingManifest: true });
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });
    await page.addStyleTag({ content: '* { transition: none !important; animation: none !important; }' });
    const productEvents = () => page.evaluate(() => window.dataLayer.filter(entry => ['userevent', 'pageview'].includes(entry.event)).map(({ duration_ms, ...entry }) => entry));
    const eventsBeforeRecovery = await productEvents();
    await page.getByRole('button', { name: 'Retry', exact: true }).click();
    const notice = page.getByRole('alert');
    await expect(notice).toContainText('Reload the page to get the latest version');
    await expect(notice).toContainText('Unsaved changes will be lost');
    await expect(page.getByText('Loading Statistics…', { exact: true })).toHaveCount(0);
    await settleContract(page);
    expect(requests.chunks).toHaveLength(1);
    expect(requests.manifests).toHaveLength(1);
    expect(requests.documents).toEqual(['/']);
    expect(await productEvents()).toEqual(eventsBeforeRecovery);
    const reload = notice.getByRole('button', { name: 'Reload page', exact: true });
    await reload.hover();
    const hover = await reload.evaluate(node => {
        const style = getComputedStyle(node);
        return { color: style.color, background: style.backgroundColor, width: node.getBoundingClientRect().width };
    });
    expect(hover.color).not.toBe(hover.background);
    expect(hover.width).toBeGreaterThan(44);
    await testInfo.attach('lazy-reload-recovery', { body: await page.screenshot({ path: `${screenshotDir}/lazy-reload-recovery.png` }), contentType: 'image/png' });
    await page.evaluate(() => {
        window.addEventListener('beforeunload', () => {
            sessionStorage.setItem('lazy-recovery-events', JSON.stringify(window.dataLayer.filter(entry => ['userevent', 'pageview'].includes(entry.event)).map(({ duration_ms, ...entry }) => entry)));
        });
    });
    await reload.click();
    await expect(page.locator('.stats-panel.open .stats-view-toggle')).toBeVisible();
    await page.addStyleTag({ content: '* { transition: none !important; animation: none !important; }' });
    await settleContract(page);
    expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem('lazy-recovery-events')))).toEqual(eventsBeforeRecovery);
    expect(requests.documents).toEqual(['/', '/']);
    expect(requests.chunks).toHaveLength(2);
    await testInfo.attach('lazy-reload-restored', { body: await page.screenshot({ path: `${screenshotDir}/lazy-reload-restored.png`, animations: 'disabled' }), contentType: 'image/png' });
});

for (const [name, mutateManifest] of [
    ['rejects a different build manifest', manifest => { manifest.buildId = 'b'.repeat(64); manifest.views.stats.path = 'chunks/StatsPanel-NEWBUILD.js'; }],
    ['rejects a malformed manifest', manifest => { manifest.schemaVersion = 2; }],
    ['rejects a path traversal manifest', manifest => { manifest.views.stats.path = 'chunks/../StatsPanel-NEWBUILD.js'; }],
]) test(`Statistics lazy recovery ${name}`, async ({ page }) => {
    await installApiMocks(page, [], { useCommittedDist: true });
    await seedStatsContractPrefs(page);
    const { requests } = await installLazyStatsProbe(page, { mutateManifest });
    const graphs = [];
    page.on('request', request => { if (/StatsPanel.*\.js/.test(request.url())) graphs.push(request.url()); });
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Retry', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('Reload the page to get the latest version');
    expect(graphs).toHaveLength(1);
    expect(requests.manifests).toHaveLength(1);
    expect(requests.documents).toEqual(['/']);
});

test('Statistics lazy failure preserves terminal root auth lock', async ({ page }) => {
    await installApiMocks(page, [], { useCommittedDist: true, authMode: 'atlassian_oauth' });
    await seedStatsContractPrefs(page);
    const { requests } = await installLazyStatsProbe(page);
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });
    await expect(page.getByRole('button', { name: 'Retry', exact: true })).toBeVisible();
    await page.route('**/api/analytics/context', route => route.fulfill({ status: 401,
        contentType: 'application/json', body: JSON.stringify({ error: 'auth_required', loginUrl: '/login?reason=session_expired' }) }));
    await page.evaluate(() => window.JepAnalytics.refreshAnalyticsContext().catch(() => null));
    await expect(page.getByRole('alertdialog')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Sign in again' })).toBeVisible();
    expect(await page.getByRole('button', { name: 'Retry', exact: true }).count()).toBe(0);
    expect(requests.chunks).toHaveLength(1);
    expect(requests.manifests).toHaveLength(0);
});

test('Statistics lazy Burndown mounts after data and scrolls to today', async ({ page }) => {
    const calls = [];
    await page.clock.setFixedTime(new Date('2026-04-10T12:00:00Z'));
    await installApiMocks(page, calls, { useCommittedDist: true });
    await seedStatsContractPrefs(page, { statsView: 'burnout' });
    await page.addInitScript(() => {
        const install = () => {
            const style = document.createElement('style');
            style.textContent = '.burnout-chart { width: 300px !important; overflow-x: auto !important; } .burnout-chart .burnout-area-chart { width: 1600px !important; min-width: 1600px !important; }';
            document.head.append(style);
        };
        if (document.head) install(); else document.addEventListener('DOMContentLoaded', install, { once: true });
    });
    const gate = createDeferred();
    const manifest = lazyManifest();
    await page.route(`**/frontend/dist/${manifest.views.stats.path}`, async route => { await gate.promise; await route.fallback(); });
    const response = page.waitForResponse(response => response.url().includes('/api/stats/burnout') && response.status() === 200);
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'domcontentloaded' });
    await (await response).finished();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await expect(page.locator('.burnout-chart')).toHaveCount(0);
    await expect(page.getByText('Loading Statistics…', { exact: true })).toBeVisible();
    gate.resolve();
    const chart = page.locator('.stats-view.open .burnout-chart');
    await expect(chart).toBeVisible();
    await expect.poll(() => chart.evaluate(node => node.scrollLeft)).toBeGreaterThan(0);
    const geometry = await chart.evaluate(node => {
        const todayX = Number(node.querySelector('.burnout-today-line').getAttribute('x1'));
        return { scroll: node.scrollLeft, width: node.clientWidth, total: node.scrollWidth,
            target: Math.min(node.scrollWidth - node.clientWidth, Math.max(0, todayX - node.clientWidth * 0.6)) };
    });
    expect(geometry.total).toBeGreaterThan(geometry.width + 2);
    expect(geometry.target).toBeGreaterThan(0);
    expect(Math.abs(geometry.scroll - geometry.target)).toBeLessThanOrEqual(1);
});

test('Statistics lazy sibling Scenario and Settings retain named and default exports', async ({ page }) => {
    await installApiMocks(page, [], { useCommittedDist: true, epmEnabled: true });
    await seedStatsContractPrefs(page, { showStats: false, selectedView: 'epm' });
    const manifest = lazyManifest();
    const requested = [];
    page.on('request', request => { const pathname = new URL(request.url()).pathname; if (pathname.includes('/chunks/')) requested.push(pathname); });
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });
    for (const view of Object.values(manifest.views)) expect(requested).not.toContain(`/frontend/dist/${view.path}`);
    await page.locator('.view-filters .eng-mode-control').getByRole('radio', { name: 'Scenario', exact: true }).click();
    await expect(page.locator('.scenario-title', { hasText: 'Scenario Planner' })).toBeVisible();
    expect(requested).toContain(`/frontend/dist/${manifest.views.scenario.path}`);
    await page.getByRole('button', { name: 'Open EPM settings', exact: true }).click();
    await expect(page.locator('.group-modal')).toBeVisible();
    expect(requested).toContain(`/frontend/dist/${manifest.views.settings.path}`);
    expect(requested).not.toContain(`/frontend/dist/${manifest.views.stats.path}`);
});

test('Admin settings lazy first open requests only its own chunks once and reopen requests nothing', async ({ page }) => {
    const calls = [];
    const apiMocks = await installApiMocks(page, calls, { useCommittedDist: true, allowSettingsModalLookups: true });
    await seedStatsContractPrefs(page, { showStats: false });
    const manifest = lazyManifest();
    expect(manifest.views.adminSettings.exportName).toBe('default');
    expect(Object.keys(manifest.views)).toEqual(['stats', 'scenario', 'settings', 'adminSettings']);
    const exclusive = adminExclusiveChunks(manifest);
    expect(exclusive).toContain(manifest.views.adminSettings.path);
    expect(staticDistClosure('dashboard.js').has(manifest.views.adminSettings.path)).toBe(false);
    const requested = watchDistChunkRequests(page);
    const gate = createDeferred();
    await page.route(`**/frontend/dist/${manifest.views.adminSettings.path}`, async route => { await gate.promise; await route.fallback(); });
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });
    for (const file of exclusive) expect(requestsFor(requested, file)).toHaveLength(0);
    await page.getByRole('button', { name: 'Manage Departments', exact: true }).click();
    const dialog = page.getByRole('dialog').first();
    await expect(dialog.getByRole('button', { name: 'Departments', exact: true })).toBeVisible();
    expect(requestsFor(requested, manifest.views.settings.path)).toHaveLength(1);
    // Opening Settings (Departments tab) must not pull anything only the Admin tab needs.
    for (const file of exclusive) expect(requestsFor(requested, file)).toHaveLength(0);

    await page.addStyleTag({ content: '* { transition: none !important; animation: none !important; }' });
    await dialog.getByRole('button', { name: 'Admin', exact: true }).click();
    const loading = dialog.getByText('Loading Admin settings…', { exact: true });
    await expect(loading).toBeVisible();
    expect(await loading.evaluate(node => ({ tag: node.tagName, classes: [...node.classList] }))).toEqual({ tag: 'DIV', classes: ['stats-note'] });
    await expect(dialog.getByRole('tablist', { name: 'Admin settings sections' })).toHaveCount(0);
    expect(requestsFor(requested, manifest.views.adminSettings.path)).toHaveLength(1);
    fs.mkdirSync(path.join(repoRoot, 'tmp/lazy-admin-settings'), { recursive: true });
    await dialog.screenshot({ path: path.join(repoRoot, 'tmp/lazy-admin-settings/admin-loading.png'), animations: 'disabled' });

    gate.resolve();
    const tabs = dialog.getByRole('tablist', { name: 'Admin settings sections' });
    await expect(tabs).toBeVisible();
    await expect(loading).toHaveCount(0);
    await expect(tabs.getByRole('tab', { name: 'Scope projects', exact: true })).toHaveAttribute('aria-selected', 'true');
    await dialog.screenshot({ path: path.join(repoRoot, 'tmp/lazy-admin-settings/admin-loaded.png'), animations: 'disabled' });
    await settleContract(page);
    for (const file of exclusive) expect(requestsFor(requested, file), file).toHaveLength(1);
    const chunkRequestsAfterFirstOpen = requested.length;
    expect(requested.filter(entry => entry.retry !== null)).toEqual([]);

    // Close and reopen: the module is cached, so no request and no fallback.
    await dialog.getByRole('button', { name: 'Departments', exact: true }).click();
    await dialog.getByRole('button', { name: 'Admin', exact: true }).click();
    await watchLazyFallback(page, 'Loading Admin settings…');
    await dialog.getByRole('button', { name: 'Departments', exact: true }).click();
    await dialog.getByRole('button', { name: 'Admin', exact: true }).click();
    await expect(tabs).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await page.getByRole('button', { name: 'Manage Departments', exact: true }).click();
    const reopened = page.getByRole('dialog').first();
    await reopened.getByRole('button', { name: 'Admin', exact: true }).click();
    await expect(reopened.getByRole('tablist', { name: 'Admin settings sections' })).toBeVisible();
    expect(await lazyFallbackSeen(page)).toBe(false);
    await settleContract(page);
    expect(requested).toHaveLength(chunkRequestsAfterFirstOpen);
    expect(apiMocks.unexpectedCalls).toEqual([]);
});

test('Admin settings lazy Retry refetches the chunk after one abort and keeps the Settings draft', async ({ page }) => {
    const calls = [];
    const apiMocks = await installApiMocks(page, calls, { useCommittedDist: true, allowSettingsModalLookups: true, configExtras: { performanceAdminAvailable: true } });
    await seedStatsContractPrefs(page, { showStats: false });
    await page.route('**/api/admin/performance?**', route => route.fulfill({ json: { enabled: true, summary: { sampleCount: 0, eligibleCount: 0 }, samples: [], trend: [] } }));
    const manifest = lazyManifest();
    const exclusive = adminExclusiveChunks(manifest);
    const requested = watchDistChunkRequests(page);
    const manifestRequests = [];
    await page.route('**/frontend/dist/lazy-views-*.json', route => { manifestRequests.push(route.request().url()); return route.fallback(); });
    await page.route(`**/frontend/dist/${manifest.views.adminSettings.path}*`, route => (
        new URL(route.request().url()).searchParams.has('jep_retry') ? route.fallback() : route.abort('failed')));
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Manage Departments', exact: true }).click();
    const dialog = page.getByRole('dialog').first();
    await dialog.getByRole('button', { name: 'Departments', exact: true }).click();
    await dialog.getByPlaceholder('Department name').fill('Draft Department Name');
    await page.addStyleTag({ content: '* { transition: none !important; animation: none !important; }' });
    await dialog.getByRole('button', { name: 'Admin', exact: true }).click();
    // The modal also carries its own validation alert, so the lazy notice is addressed by its shared class.
    const notice = dialog.locator('.stats-note[role="alert"]');
    await expect(notice).toContainText('This view could not be loaded.');
    expect(await notice.evaluate(node => [...node.classList])).toEqual(['stats-note']);
    await expect(dialog.getByText('Loading Admin settings…', { exact: true })).toHaveCount(0);
    expect(requestsFor(requested, manifest.views.adminSettings.path)).toHaveLength(1);
    expect(manifestRequests).toEqual([]);
    fs.mkdirSync(path.join(repoRoot, 'tmp/lazy-admin-settings'), { recursive: true });
    await dialog.screenshot({ path: path.join(repoRoot, 'tmp/lazy-admin-settings/admin-retry.png'), animations: 'disabled' });
    // The rest of Settings is unaffected while Admin is failed.
    await dialog.getByRole('button', { name: 'Departments', exact: true }).click();
    await expect(dialog.getByPlaceholder('Department name')).toHaveValue('Draft Department Name');
    await dialog.getByRole('button', { name: 'Admin', exact: true }).click();
    await expect(notice).toContainText('This view could not be loaded.');
    expect(requestsFor(requested, manifest.views.adminSettings.path)).toHaveLength(1);

    await notice.getByRole('button', { name: 'Retry', exact: true }).click();
    const tabs = dialog.getByRole('tablist', { name: 'Admin settings sections' });
    await expect(tabs).toBeVisible();
    await settleContract(page);
    const adminRequests = requestsFor(requested, manifest.views.adminSettings.path);
    expect(adminRequests.map(entry => entry.retry)).toEqual([null, '1']);
    expect(manifestRequests).toEqual([`${appBaseUrl}/frontend/dist/lazy-views-${manifest.buildId}.json`]);
    for (const file of exclusive.filter(file => file !== manifest.views.adminSettings.path)) expect(requestsFor(requested, file), file).toHaveLength(1);

    await tabs.getByRole('tab', { name: 'Jira source', exact: true }).click();
    await expect(dialog.getByText('Jira Source', { exact: true })).toBeVisible();
    await tabs.getByRole('tab', { name: 'Access', exact: true }).click();
    await expect(dialog.getByRole('heading', { name: 'App administrators' })).toBeVisible();
    await expect(dialog.getByText('Basic authentication gives every user administrator access.')).toHaveCount(0);
    await tabs.getByRole('tab', { name: 'Performance', exact: true }).click();
    await expect(dialog.getByRole('status')).toContainText('No loads recorded in this selection yet.');
    await dialog.getByRole('button', { name: 'Departments', exact: true }).click();
    await expect(dialog.getByPlaceholder('Department name')).toHaveValue('Draft Department Name');
    expect(apiMocks.unexpectedCalls).toEqual([]);
});

test('Admin settings lazy failure twice offers reload guidance and leaves the other Settings tabs working', async ({ page }) => {
    await installApiMocks(page, [], { useCommittedDist: true, allowSettingsModalLookups: true });
    await seedStatsContractPrefs(page, { showStats: false });
    const manifest = lazyManifest();
    const requested = watchDistChunkRequests(page);
    await page.route(`**/frontend/dist/${manifest.views.adminSettings.path}*`, route => route.abort('failed'));
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Manage Departments', exact: true }).click();
    const dialog = page.getByRole('dialog').first();
    await dialog.getByPlaceholder('Department name').fill('Draft Department Name');
    await dialog.getByRole('button', { name: 'Admin', exact: true }).click();
    await dialog.getByRole('button', { name: 'Retry', exact: true }).click();
    await expect(dialog.locator('.stats-note[role="alert"]')).toContainText('Reload the page to get the latest version');
    await expect(dialog.getByRole('button', { name: 'Reload page', exact: true })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Retry', exact: true })).toHaveCount(0);
    expect(requestsFor(requested, manifest.views.adminSettings.path).map(entry => entry.retry)).toEqual([null, '1']);
    await dialog.getByRole('button', { name: 'Departments', exact: true }).click();
    await expect(dialog.getByPlaceholder('Department name')).toHaveValue('Draft Department Name');
});

test('Admin settings lazy load survives closing Settings while the chunk is in flight', async ({ page }) => {
    await installApiMocks(page, [], { useCommittedDist: true, allowSettingsModalLookups: true });
    await seedStatsContractPrefs(page, { showStats: false });
    const manifest = lazyManifest();
    const requested = watchDistChunkRequests(page);
    const gate = createDeferred();
    await page.route(`**/frontend/dist/${manifest.views.adminSettings.path}`, async route => { await gate.promise; await route.fallback(); });
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Manage Departments', exact: true }).click();
    const dialog = page.getByRole('dialog').first();
    await dialog.getByRole('button', { name: 'Admin', exact: true }).click();
    await expect(dialog.getByText('Loading Admin settings…', { exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    gate.resolve();
    await settleContract(page);
    const count = requested.length;
    await page.getByRole('button', { name: 'Manage Departments', exact: true }).click();
    await watchLazyFallback(page, 'Loading Admin settings…');
    const reopened = page.getByRole('dialog').first();
    await reopened.getByRole('button', { name: 'Admin', exact: true }).click();
    await expect(reopened.getByRole('tablist', { name: 'Admin settings sections' })).toBeVisible();
    expect(await lazyFallbackSeen(page)).toBe(false);
    expect(requested).toHaveLength(count);
});

test('Statistics lazy cached reopen never shows the loading fallback', async ({ page }) => {
    await installApiMocks(page, [], { useCommittedDist: true });
    await seedStatsContractPrefs(page, { showStats: false });
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });
    const modes = page.locator('.view-selector .eng-mode-control');
    await modes.getByRole('radio', { name: 'Statistics', exact: true }).click();
    await expect(page.locator('.stats-panel.open')).toBeVisible();
    await modes.getByRole('radio', { name: 'Catch Up', exact: true }).click();
    await watchLazyFallback(page, 'Loading Statistics…');
    await modes.getByRole('radio', { name: 'Statistics', exact: true }).click();
    await expect(page.locator('.stats-panel.open')).toBeVisible();
    expect(await lazyFallbackSeen(page)).toBe(false);
});

test('Statistics lazy render exception is not reported as a chunk load failure', async ({ page }) => {
    await installApiMocks(page, [], { useCommittedDist: true });
    await seedStatsContractPrefs(page);
    const manifest = lazyManifest();
    await page.route(`**/frontend/dist/${manifest.views.stats.path}`, route => route.fulfill({
        status: 200, contentType: 'application/javascript',
        body: 'export default function BrokenStats() { throw new Error("synthetic render failure"); }',
    }));
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'networkidle' });
    await expect.poll(() => errors.join('\n')).toContain('synthetic render failure');
    await expect(page.getByRole('button', { name: 'Retry', exact: true })).toHaveCount(0);
    await expect(page.getByText('This view could not be loaded.')).toHaveCount(0);
    await expect(page.getByText('Reload the page to get the latest version')).toHaveCount(0);
});

for (const connected of [false, true]) test(`Task9 freshness reserved copy preserves responsive header geometry ${connected ? 'with ENG EPM switch' : 'ENG only'}`, async ({ page }, testInfo) => {
    const { mockDashboard, openCatchUp, installLifecycleControl, taskPayload } = require('./eng_epic_refresh_fixture');
    test.setTimeout(120000);
    const lifecycle = await installLifecycleControl(page), ctx = await mockDashboard(page);
    if (connected) {
        // EPM navigation needs the private checkbox, verified Home scopes and an `available` access decision.
        ctx.respond('/api/config', ({json}) => json({ jiraUrl: 'https://jira.example', capacityProject: '', authMode: 'atlassian_oauth', projectsConfigured: true, userCanEditSettings: true, environmentConfigExists: true, epmViewEnabled: true, epmHomeReadAvailable: true }));
        ctx.respond('/api/epm/access', ({json}) => json({ state: 'available', epmHomeReadAvailable: true }));
    }
    await page.route('**/frontend/dist/dashboard.js', route => route.fulfill({ status: 200, contentType: 'application/javascript', body: dashboardJs }));
    await openCatchUp(page, ctx, { prefs: { groupByInitiativeChoice: false } });
    await page.addStyleTag({ content: '*,*::before,*::after{animation:none!important;transition:none!important}' });
    const viewports = [698,755,768,999,1000,1010,1023,1400].map(width => ({width,height:900}));
    const states = ['rest', 'focused', 'applied'];
    const setSearchState = async state => { const search = page.locator('.header-actions-row .search-input'); await search.fill(state === 'applied' ? 'synthetic' : ''); if (state === 'focused') await search.focus(); else await search.blur(); await waitForVisualSettled(page); };
    const measure = () => page.locator('.header-actions-row').evaluate(row => {
        const header = row.closest('.subtitle'), status = header.querySelector('[data-dashboard-freshness-status]'), style = getComputedStyle(row.closest('.container'));
        const documentScroll = document.documentElement.scrollWidth;
        return { headerHeight: header.getBoundingClientRect().height, title: (()=>{const node=header.querySelector('.subtitle-main'),range=document.createRange();range.selectNodeContents(node);const box=node.getBoundingClientRect();return {width:box.width,height:box.height,textBoxes:[...range.getClientRects()].map(rect=>({left:rect.left,right:rect.right,top:rect.top,bottom:rect.bottom})),scroll:node.scrollWidth,client:node.clientWidth};})(), searchWidth:row.querySelector('.search-input').getBoundingClientRect().width, rowHeight: row.getBoundingClientRect().height,
            sticky: ['--compact-header-offset','--planning-offset','--planning-sticky-top','--filterbar-sticky-top','--epic-sticky-top','--scenario-sticky-top'].map(key => style.getPropertyValue(key)),
            buttons: [...row.querySelectorAll('.header-icon-button')].map(node => { const box=node.getBoundingClientRect();return {width:box.width,height:box.height}; }),
            slotHeight: header.querySelector('.dashboard-freshness-slot').getBoundingClientRect().height, slotInTitle: header.querySelector('.subtitle-main').contains(header.querySelector('.dashboard-freshness-slot')), urlInSlot: (() => { const url = header.querySelector('.subtitle-secondary'), slot = header.querySelector('.dashboard-freshness-slot'); return url ? { inSlot: slot.contains(url), height: url.getBoundingClientRect().height, slotHeight: slot.getBoundingClientRect().height } : null; })(), controlsBounds: [...header.querySelectorAll('.search-input,.header-icon-button,.view-mode-control,[data-dashboard-freshness-status]')].map(node => {const r=node.getBoundingClientRect();return {left:r.left,right:r.right};}),
            status: status ? { scroll:status.scrollWidth,client:status.clientWidth,whiteSpace:getComputedStyle(status).whiteSpace,minWidth:getComputedStyle(status).minWidth,height:status.getBoundingClientRect().height } : null,
            blocks: (() => { const box = selector => { const r = header.querySelector(selector).getBoundingClientRect(); return { top: r.top, bottom: r.bottom, right: r.right, height: r.height }; }; return { main: box('.subtitle-main'), logo: box('.subtitle-logo'), slot: box('.dashboard-freshness-slot'), rowLeft: row.getBoundingClientRect().left }; })(),
            documentScroll, viewport: document.documentElement.clientWidth };
    });
    const before = {};
    const dir = path.join(repoRoot,'tmp/freshness-251/task-9-screenshots'); fs.mkdirSync(dir,{recursive:true});
    const initiativeControl = page.locator('.initiative-grouping-control');
    const initiativeTooltip = initiativeControl.locator('.initiative-grouping-tooltip');
    for (const viewport of viewports) {
        await page.setViewportSize(viewport);
        await setSearchState('rest');
        await page.mouse.move(0, 0);
        await waitForVisualSettled(page);
        await expect(initiativeTooltip).toBeHidden();
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
        await initiativeControl.hover();
        await expect(initiativeTooltip).toBeVisible();
        const tooltipBox = await initiativeTooltip.boundingBox();
        expect(tooltipBox.x).toBeGreaterThanOrEqual(0);
        expect(tooltipBox.x + tooltipBox.width).toBeLessThanOrEqual(viewport.width);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
        await page.screenshot({ path: path.join(dir, `initiative-tooltip-${connected}-${viewport.width}.png`), fullPage: false });
        await page.mouse.move(0, 0);
        for (const state of states) {
            await setSearchState(state);
            const key = `${viewport.width}-${state}`;
            before[key] = await measure();
            expect(before[key].documentScroll).toBeLessThanOrEqual(viewport.width);
            await page.screenshot({path:path.join(dir,`header-reserved-before-${connected}-${key}.png`),fullPage:false});
        }
    }
    await setSearchState('rest');
    ctx.respond(call => call.pathname === '/api/tasks-with-team-name' && !call.params.purpose, ({call,json}) => json({ ...taskPayload(call.params,ctx.scenario), ...(call.params.project==='product'?{capped:true}:{}) }));
    await lifecycle.returnAfter(13*60000);
    const status = page.locator('[data-dashboard-freshness-status]'); await expect(status).toHaveText(/Checked .* ago; partial results; coverage unknown/);
    const geometry = {};
    for (const viewport of viewports) { await page.setViewportSize(viewport); for (const state of states) {
        await setSearchState(state); const key = `${viewport.width}-${state}`, after=await measure(); geometry[key]={before:before[key],after};
        console.log(`task9-geometry-${connected}-${key}: ${JSON.stringify(geometry[key])}`);await page.screenshot({path:path.join(dir,`header-reserved-after-${connected}-${key}.png`),fullPage:false});
        expect.soft(after.headerHeight).toBe(before[key].headerHeight);expect.soft(after.rowHeight).toBe(before[key].rowHeight);expect.soft(after.sticky).toEqual(before[key].sticky);
        expect.soft(after.buttons).toEqual(before[key].buttons);expect.soft(after.buttons.every(box=>box.width===38&&box.height===38)).toBe(true);
        expect.soft(after.status.scroll).toBeLessThanOrEqual(after.status.client);expect.soft(after.status.whiteSpace).not.toBe('nowrap');expect.soft(after.status.minWidth).toBe('0px');
        expect.soft(after.searchWidth).toBe(before[key].searchWidth); expect.soft(after.slotHeight).toBe(before[key].slotHeight); expect.soft(after.slotInTitle).toBe(true); if (after.urlInSlot) { expect.soft(after.urlInSlot.inSlot).toBe(true); expect.soft(after.urlInSlot.height).toBeLessThanOrEqual(after.urlInSlot.slotHeight); } expect.soft(after.controlsBounds.every(box => box.left >= 0 && box.right <= after.viewport + 1)).toBe(true);
        for (const copy of ['Updates pending', 'Could not check; showing previous data', 'Cached data; check unavailable', 'Checked 24h ago; freshness unconfirmed', 'Checked 24h ago; partial results; coverage unknown']) {
            const height = await status.evaluate((node, text) => { const previous=node.textContent; node.textContent=text; const height=node.closest('.subtitle').getBoundingClientRect().height; node.textContent=previous; return height; }, copy);
            expect.soft(height).toBe(after.headerHeight);
        }
        const { main, logo, slot, rowLeft } = after.blocks;
        expect.soft(logo.height, `${key}: the logo is the large mark`).toBeGreaterThanOrEqual(32);
        expect.soft(logo.top < slot.top && logo.bottom > slot.top, `${key}: the logo spans the title row and the slot row`).toBe(true);
        // A two-line reserved readout (the slot at 755-768px, where the controls now fit beside the title) makes the block taller than the controls by design.
        if (rowLeft >= main.right && slot.height < 20) expect.soft(main.height, `${key}: beside the controls the title block is no taller than they are`).toBeLessThanOrEqual(after.rowHeight);
        expect.soft(after.documentScroll).toBeLessThanOrEqual(after.viewport);
        await expect(page.locator('.refresh-icon + .group-gear-button')).toHaveCount(1);
        await expect(page.locator('.compact-sticky-header [data-dashboard-freshness-status], .compact-sticky-header .refresh-icon')).toHaveCount(0);
        await page.screenshot({path:path.join(dir,`header-reserved-after-${connected}-${key}.png`),fullPage:false});
        await page.locator('.header-actions-row .search-input').blur(); await waitForVisualSettled(page);
        const exportButton = page.getByRole('button',{name:'Open Jira issue menu'}); await exportButton.click();
        const menu = page.locator('.jira-export-menu'); await expect(menu).toBeVisible();
        expect.soft(await menu.evaluate(node => {const box=node.getBoundingClientRect();return node.contains(document.elementFromPoint(box.left+box.width/2,box.top+Math.min(15,box.height/2)));})).toBe(true);
        await exportButton.click();
    }}
    await page.setViewportSize({width:1400,height:900});await page.getByRole('button',{name:'Open Jira issue menu'}).click();await expect(page.locator('.jira-export-menu')).toBeVisible();
    const layered=await page.locator('.jira-export-menu').evaluate(menu=>{const box=menu.getBoundingClientRect();return menu.contains(document.elementFromPoint(box.left+box.width/2,box.top+Math.min(15,box.height/2)));});expect.soft(layered).toBe(true);
    await page.screenshot({path:path.join(dir,'header-menu-layer.png'),fullPage:false});
    await testInfo.attach('task9-header-geometry',{body:JSON.stringify(geometry,null,2),contentType:'application/json'});console.log(`task9-header-geometry: ${JSON.stringify(geometry)}`);
});
