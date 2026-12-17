const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('./fixture_bundles');
const { test, expect } = require('@playwright/test');
const { installDashboardShell } = require('./epm_view_fixture');

const repoRoot = path.join(__dirname, '..', '..');
const appBaseUrl = process.env.JEP_TEST_BASE_URL || 'http://127.0.0.1:5050';
const dashboardHtml = fs.readFileSync(path.join(repoRoot, 'jira-dashboard.html'), 'utf8');
const PREFS_KEY = 'jira_dashboard_ui_prefs_v1';
const TEAM_SELECTION_KEY = 'jira_dashboard_team_selection_state_v1';
let dashboardJs;

// The Share control is a later task, so the spec reads the hook result from the page through a build-time probe on the real module:
// the bundle publishes what `useShareViewApply` returns as `window.__shareViewProbe`. No production code carries a test seam.
const HOOK_DECLARATION = 'export function useShareViewApply(options) {';
const shareViewProbe = {
    name: 'share-view-probe',
    setup(build) {
        build.onLoad({ filter: /[\\/]dashboard\.jsx$/ }, async args => {
            const source = await fs.promises.readFile(args.path, 'utf8');
            const declaration = "const [boardStrictScope, setBoardStrictScope] = useState('');";
            if (!source.includes(declaration)) throw new Error('Update the manual strict-scope initial-state probe');
            return { contents: source.replace(declaration,
                "const [boardStrictScope, setBoardStrictScope] = useState(window.__shareManualStrictScope || '');"), loader: 'jsx' };
        });
        build.onLoad({ filter: /[\\/]stats[\\/]useStatsState\.js$/ }, async args => {
            const source = await fs.promises.readFile(args.path, 'utf8');
            const declaration = 'const excludedCapacityForceRefreshRef = useRef(false);';
            if (!source.includes(declaration)) throw new Error('Update the manual Project Track initial-state probe');
            return { contents: source.replace(declaration,
                'const excludedCapacityForceRefreshRef = useRef(Boolean(window.__shareManualStatsRefresh));'), loader: 'js' };
        });
        build.onLoad({ filter: /shareView[\\/]useShareViewApply\.js$/ }, async (args) => {
            const source = await fs.promises.readFile(args.path, 'utf8');
            if (!source.includes(HOOK_DECLARATION)) throw new Error('useShareViewApply is declared differently now: update the probe');
            return {
                contents: `${source.replace(HOOK_DECLARATION, 'function useShareViewApplyOriginal(options) {')}
export function useShareViewApply(options) {
    const result = useShareViewApplyOriginal(options);
    window.__shareViewProbe = result;
    window.__shareViewOptions = options;
    return result;
}
`,
                loader: 'js',
            };
        });
    },
};

test.beforeAll(async () => {
    dashboardJs = (await esbuild.build({
        entryPoints: [path.join(repoRoot, 'frontend', 'src', 'dashboard.jsx')],
        bundle: true, write: false, format: 'iife', loader: { '.css': 'empty' },
        define: { 'process.env.NODE_ENV': '"test"' },
        plugins: [shareViewProbe],
    })).outputFiles[0].text;
});

// Synthetic data: two Departments with their own Teams, and an active, a future and a closed Sprint.
const SPRINTS = [
    { id: 41, name: 'Sprint 41', state: 'active', startDate: '2026-05-01' },
    { id: 42, name: 'Sprint 42', state: 'future', startDate: '2026-05-15' },
    { id: 40, name: 'Sprint 40', state: 'closed', startDate: '2026-04-15' },
];
const GROUPS = [
    { id: 'grp-a', name: 'Alpha', teamIds: ['team-a1', 'team-a2'] },
    { id: 'grp-b', name: 'Beta', teamIds: ['team-b1', 'team-b2'] },
];
const TEAM_NAMES = { 'team-a1': 'Alpha One', 'team-a2': 'Alpha Two', 'team-b1': 'Beta One', 'team-b2': 'Beta Two' };
const STATUSES = ['To Do', 'In Progress', 'Blocked'];

function storiesFor(groupId, sprintId) {
    const prefix = groupId === 'grp-b' ? 'BET' : 'ALP';
    const teams = GROUPS.find(group => group.id === groupId)?.teamIds || [];
    return STATUSES.flatMap((status, index) => teams.map((teamId, teamIndex) => {
        const number = index * 10 + teamIndex + 1;
        return {
            id: `${prefix}-${number}`, key: `${prefix}-${number}`,
            fields: {
                summary: `${prefix} story ${number}`, status: { name: status }, priority: { name: index === 2 ? 'Blocker' : 'Major' },
                issuetype: { name: 'Story' }, assignee: { displayName: 'Synthetic Owner' }, updated: '2026-05-01T00:00:00.000+0000',
                customfield_10004: 2, epicKey: `${prefix}-100`, parentSummary: `${prefix} delivery epic`, projectKey: prefix,
                teamId, teamName: TEAM_NAMES[teamId], sprint: [{ id: sprintId, name: `Sprint ${sprintId}`, state: 'active' }],
            },
        };
    }));
}

function epicFor(groupId, sprintId) {
    const prefix = groupId === 'grp-b' ? 'BET' : 'ALP';
    return {
        key: `${prefix}-100`, summary: `${prefix} delivery epic`, status: { name: 'In Progress' }, teamId: GROUPS.find(group => group.id === groupId).teamIds[0],
        teamName: TEAM_NAMES[GROUPS.find(group => group.id === groupId).teamIds[0]], sprint: [{ id: sprintId, name: `Sprint ${sprintId}`, state: 'active' }],
    };
}

function json(route, body, status = 200) {
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

function deferred() {
    let resolve;
    const promise = new Promise((next) => { resolve = next; });
    return { promise, resolve };
}

// The shared fixture's `/` route only matches a bare origin, so the link URL gets its own route.
async function installDocumentRoutes(page) {
    await page.route(/https?:\/\/[^/]+\/\?v=[^#]*$/, route => route.fulfill({ status: 200, contentType: 'text/html', body: dashboardHtml }));
}

async function installLinkFixture(page, {
    groupsSource = 'workspace_db', preferences = {}, twoEpics = false, sprintGate = null, taskGate = null, taskAuthFailure = false, epmEnabled = false,
    prefs = {}, teamSelection = null, analytics = null, capsules = null, coldAlerts = null, matrix = false, backendCache = null, strictScope = '', statsRefresh = false, cohortIssues = null, configDelayMs = 0,
} = {}) {
    const calls = [];
    const requestCalls = new Map();
    page.on('request', request => {
        const url = new URL(request.url());
        if (!url.pathname.startsWith('/api/')) return;
        const call = { method: request.method(), url: request.url(), pathname: url.pathname,
            params: Object.fromEntries(url.searchParams.entries()), body: request.postData(), aborted: false };
        requestCalls.set(request, call);
        calls.push(call);
    });
    page.on('requestfailed', request => { const call = requestCalls.get(request); if (call) call.aborted = true; });
    // Only the Workspace DB owns personal Department preferences; the JSON source has none.
    const groupsConfig = {
        version: 1, configRevision: 1, source: groupsSource, defaultGroupId: 'grp-a', groups: matrix ? GROUPS.map(group => ({ ...group, missingInfoComponents: ['Platform'], board: { columns: [{ id: 'active', name: 'Active', color: '#597ef7', statusNames: ['In Progress'], terminal: false }] } })) : GROUPS,
        ...(groupsSource === 'workspace_db' ? {
            preferences: {
                onboardingRequired: false, onboardingDone: true, completedOnboardingModules: ['catch-up', 'configuration', 'planning', 'board', 'statistics'],
                customized: false, visibleGroupIds: [], effectiveVisibleGroupIds: GROUPS.map(group => group.id), activeGroupId: 'grp-a', ...preferences,
            },
        } : {}),
    };
    await installDashboardShell(page);
    await installDocumentRoutes(page);
    await page.addInitScript(({ prefsKey, teamKey, savedPrefs, savedTeams, savedCapsules, strictScope, statsRefresh }) => {
        window.__shareManualStatsRefresh = statsRefresh;
        window.__shareManualStrictScope = strictScope;
        if (window.sessionStorage.getItem('share_link_fixture_seeded')) return;
        window.sessionStorage.setItem('share_link_fixture_seeded', 'true');
        window.localStorage.setItem(prefsKey, JSON.stringify(savedPrefs));
        if (savedTeams) window.localStorage.setItem(teamKey, JSON.stringify(savedTeams));
        Object.entries(savedCapsules || {}).forEach(([key, value]) => window.sessionStorage.setItem(key, JSON.stringify(value)));
    }, { prefsKey: PREFS_KEY, teamKey: TEAM_SELECTION_KEY, savedPrefs: { selectedView: 'eng', selectedSprint: 41, sprintName: 'Sprint 41', activeGroupId: 'grp-a', ...prefs }, savedTeams: teamSelection, savedCapsules: capsules, strictScope, statsRefresh });
    await page.route('**/frontend/dist/dashboard.js', route => route.fulfill({ status: 200, contentType: 'application/javascript', body: dashboardJs }));
    await page.route('**/api/**', async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        const call = requestCalls.get(request);
        const cacheUrl = new URL(url);
        cacheUrl.searchParams.delete('t'); // Existing request nonce is not part of the backend data-cache scope.
        cacheUrl.searchParams.delete('refresh');
        const cacheBody = request.postData() ? JSON.parse(request.postData()) : null;
        const refresh = call.params.refresh === 'true' || cacheBody?.refresh === true;
        if (cacheBody) delete cacheBody.refresh;
        const cacheKey = `${request.method()} ${cacheUrl.pathname}${cacheUrl.search} ${JSON.stringify(cacheBody)}`;
        call.cacheBypassed = refresh;
        const reply = (body, status = 200) => { call.completed = true; return json(route, body, status); };
        const cachedReply = body => {
            call.cacheHit = !refresh && Boolean(backendCache?.has(cacheKey));
            if (backendCache) {
                if (refresh || !backendCache.has(cacheKey)) backendCache.set(cacheKey, body);
                body = backendCache.get(cacheKey);
            }
            return reply({ ...body, cached: call.cacheHit });
        };
        if (url.pathname === '/api/auth/refresh') return route.fulfill({ status: 204, body: '' });
        if (url.pathname === '/api/auth/csrf') return reply({ csrfToken: 'csrf-token' });
        if (url.pathname === '/api/auth/status') return reply({ authMode: 'atlassian_oauth', authenticated: true, email: 'profile@example.com' });
        if (url.pathname === '/api/epm/access') return reply({ state: epmEnabled ? 'available' : 'disabled', epmHomeReadAvailable: epmEnabled });
        if (url.pathname === '/api/analytics/context') return reply(analytics || { enabled: false });
        if (url.pathname === '/api/config') {
            if (configDelayMs) await new Promise(resolve => setTimeout(resolve, configDelayMs));
            return reply({
                jiraUrl: 'https://jira.example', capacityProject: '', authMode: 'atlassian_oauth', groupQueryTemplateEnabled: false,
                settingsAdminOnly: false, userCanEditSettings: true, projectsConfigured: true, environmentConfigExists: true,
                epmViewEnabled: epmEnabled, epmHomeReadAvailable: epmEnabled,
                ...(matrix ? { boardAllWorkAvailable: true, sharedConfig: { projects: { selected: ['SYN'] }, board: { boardId: '42' } }, sprintCatalogSource: MATRIX_SOURCE } : {}),
                epm: { version: 2, labelPrefix: '', scope: {}, projects: {} },
                viewConfig: { workspaceId: 'workspace-test', viewConfigId: 'view-test', view: { epm: { version: 2, labelPrefix: '', scope: {}, projects: {} } } },
            });
        }
        if (url.pathname === '/api/version') return reply({ enabled: false });
        if (url.pathname === '/api/groups-config') return reply(groupsConfig);
        if (url.pathname === '/api/projects/selected') return reply({ selected: matrix ? ['SYN'] : [] });
        if (url.pathname === '/api/sprints' && sprintGate) await sprintGate.promise;
        if (url.pathname === '/api/sprints') return matrix ? cachedReply({ sprints: SPRINTS, cache: {
            ...MATRIX_SOURCE, state: 'fresh', catalogVersion: '33333333-3333-4333-8333-333333333333',
            validatedAt: new Date().toISOString(), refreshStatus: 'idle', refreshAttemptId: null, refreshStarted: false, refreshFailed: false,
        } }) : reply({ sprints: SPRINTS });
        if (matrix && url.pathname === '/api/eng/board') {
            const scope = url.searchParams.get('scope');
            call.cacheHit = !refresh && Boolean(backendCache?.has(cacheKey));
            backendCache?.set(cacheKey, true);
            const base = (sequence, frame) => ({ protocolVersion: 1, generationId: 'synthetic-generation', sequence, ...frame });
            const frames = [
                base(0, { type: 'start', scope, scopeVersion: 'synthetic-scope', scopeCohortDigest: 'a'.repeat(64),
                    columns: [{ id: 'active', name: 'Active', color: '#597ef7', statusNames: ['In Progress'], terminal: false }] }),
                base(1, { type: 'index', epics: [], membership: scope === 'sprint' ? 'candidate' : 'authoritative' }),
                base(2, { type: 'column', columnId: 'active', epics: [], children: [], authoritative: true }),
                base(3, { type: 'complete', outcome: 'success', authoritative: true, epicCount: 0, childCount: 0,
                    diagnostics: { indexMs: 1, focusedCompleteMs: 2, durationMs: 3, jiraRequests: 1, jiraPages: 1, jiraRetries: 0,
                        peakChildSearches: 1, cacheState: call.cacheHit ? 'hit' : 'miss', completeness: 'complete' } }),
            ];
            call.completed = true;
            return route.fulfill({ status: 200, contentType: 'application/x-ndjson', body: frames.map(frame => JSON.stringify(frame)).join('\n') + '\n' });
        }
        if (matrix && /\/api\/eng\/sprints\/[^/]+\/review$/.test(url.pathname)) return cachedReply({ schemaVersion: 1,
            sprintId: url.pathname.split('/')[4], schemaRevision: 0, columns: [], capabilities: { canRead: true, canSave: false } });
        if (matrix && url.pathname.endsWith('/review/values/read')) return cachedReply({ cells: [], unavailableIssueIds: [] });
        if (matrix && url.pathname === '/api/stats/excluded-capacity-source') return cachedReply({ data: { issues: [], epics: {}, sprints: SPRINTS } });
        if (cohortIssues && url.pathname === '/api/stats/epic-cohort') {
            const mode = cacheBody?.mode;
            return reply({ data: { range: mode === 'last_n' ? null : { startDate: '2026-01-01', endDate: '2026-12-31' }, issues: cohortIssues,
                meta: { warnings: [], ...(mode ? { mode, scope: 'components', windowCeiling: mode === 'last_n' ? 200 : null, windowFull: mode === 'last_n' ? false : null } : {}) } } });
        }
        if (matrix && url.pathname === '/api/stats/epic-cohort') {
            const mode = cacheBody?.mode;
            return cachedReply({ data: { range: mode === 'last_n' ? null : { startDate: '2026-01-01', endDate: '2026-12-31' }, issues: [],
                meta: { warnings: [], ...(mode ? { mode, scope: 'components', windowCeiling: mode === 'last_n' ? 200 : null, windowFull: mode === 'last_n' ? false : null } : {}) } } });
        }
        if (url.pathname === '/api/stats/priority-weights-config') return reply({ weights: [], source: 'test' });
        if (url.pathname === '/api/eng/story-readiness') {
            const { groupId, sprint, sprintName, sprintState } = call.params;
            return reply({ schemaVersion: 1, complete: true, scope: { groupId, sprintId: sprint, sprintName, sprintState }, epics: [] });
        }
        if (url.pathname === '/api/tasks-with-team-name') {
            const project = url.searchParams.get('project');
            const purpose = url.searchParams.get('purpose') || '';
            const groupId = url.searchParams.get('groupId');
            const sprintId = Number(url.searchParams.get('sprint'));
            if (taskGate && !purpose) await taskGate.promise;
            if (taskAuthFailure && !purpose) return reply({ error: 'auth_required', loginUrl: '/login?reason=session_expired' }, 401);
            if (coldAlerts && project === 'product' && purpose === 'alerts') {
                await coldAlerts.alerts?.promise;
                const epic = { ...epicFor(groupId, sprintId), key: 'ALP-900', summary: 'Synthetic empty Epic', status: { name: 'Analysis' }, totalStories: 0, selectedStories: 0, selectedActionableStories: 0, futureOpenStories: 0, storyStatusCounts: {} };
                return reply({ issues: [], epics: { [epic.key]: epic }, epicsInScope: [epic], names: {} });
            }
            if (project !== 'product' || purpose) return matrix ? cachedReply({ issues: [], epics: {}, epicsInScope: [], names: {} }) : reply({ issues: [], epics: {}, epicsInScope: [], names: {} });
            const epic = epicFor(groupId, sprintId);
            if (twoEpics && groupId === 'grp-b') {
                const first = { ...epic, id: '9200', priority: { name: 'Blocker' } };
                const second = { ...epic, key: 'BET-200', id: '9300', priority: { name: 'Major' }, status: { name: 'Blocked' } };
                const issues = storiesFor(groupId, sprintId);
                for (const issue of issues) {
                    if (issue.fields.status.name === 'Blocked') issue.fields.epicKey = second.key;
                    issue.fields.summary += ' & notes';
                }
                return reply({ issues, epics: { [first.key]: first, [second.key]: second }, epicsInScope: [first, second], names: {} });
            }
            return (matrix ? cachedReply : reply)({ issues: storiesFor(groupId, sprintId), epics: { [epic.key]: { ...epic, id: groupId === 'grp-b' ? '9200' : '9100' } }, epicsInScope: [{ ...epic, id: groupId === 'grp-b' ? '9200' : '9100' }], names: {} });
        }
        if (url.pathname === '/api/missing-info') {
            if (!coldAlerts) return reply({ issues: [], epics: [], count: 0, epicCount: 0 });
            await coldAlerts.missing.promise;
            const issues = storiesFor('grp-a', 41).slice(0, 2).map(issue => ({ ...issue, fields: { ...issue.fields, customfield_10004: null, missingFields: ['Story Points'] } }));
            return reply({ issues, epics: [], count: issues.length, epicCount: 0 });
        }
        if (url.pathname === '/api/backlog-epics') return reply({ epics: [] });
        if (url.pathname === '/api/capacity') return reply({ enabled: false, capacity: [], teams: [], totalCapacity: 0 });
        if (url.pathname === '/api/dependencies') return reply({ dependencies: {} });
        if (url.pathname === '/api/issues/subtasks') return reply({ parentKey: '', sprint: '', cached: false, summary: null, subtasks: [] });
        return reply({});
    });
    return calls;
}

// Reads that use POST, plus the session refresh every load sends; none of them writes a view.
const READ_ONLY_POSTS = new Set(['/api/dependencies', '/api/performance/loads', '/api/auth/refresh']);
// The batch planned-number read (#323) is a read-only projection: one query, nothing written.
const isReadOnlyPost = call => READ_ONLY_POSTS.has(call.pathname) || call.pathname.startsWith('/api/stats/') || /\/values\/read$/.test(call.pathname)
    || /\/assignee-capacity\/planned\/read$/.test(call.pathname);
const mutatingCalls = calls => calls.filter(call => call.method !== 'GET' && !isReadOnlyPost(call));
const signature = call => `${call.method} ${call.pathname}?${[...new URL(call.url).searchParams.keys()].sort().join('&')}${call.aborted ? ' aborted' : ''}`;
const apiSignatures = calls => calls.map(signature).sort();
const taskCalls = calls => calls.filter(call => call.pathname === '/api/tasks-with-team-name' && !call.params.purpose);

const readPrefs = page => page.evaluate(key => JSON.parse(window.localStorage.getItem(key) || '{}'), PREFS_KEY);
const engMode = (page, name) => page.locator('.view-selector .eng-mode-control').getByRole('radio', { name });
const teamLabel = page => page.locator('.view-selector .team-dropdown').first().locator('.team-dropdown-selection-label');
// Lead Times quarters are validated against a window that ends at the current quarter, so the test derives its own.
const quarterLabel = (offset = 0) => {
    const now = new Date();
    const index = now.getFullYear() * 4 + Math.floor(now.getMonth() / 3) + offset;
    return `${Math.floor(index / 4)}Q${(index % 4) + 1}`;
};
const groupToggle = page => page.locator('.group-dropdown-toggle').first();
const sprintToggle = page => page.locator('.sprint-dropdown').first().locator('.sprint-dropdown-toggle');
const settled = (page, calls) => expect.poll(() => calls.some(call => call.pathname === '/api/missing-info')).toBe(true);

// A link keeps its own query out of analytics; the apply event is the only evidence of its terminal state.
// App-owned payloads use only these two triggers; vendor bookkeeping is outside this contract.
const analyticsEvents = page => page.evaluate(() => (window.dataLayer || []).filter(entry => entry && ['pageview', 'userevent'].includes(entry.event)));
const applyEvents = page => page.evaluate(() => (window.dataLayer || []).filter(entry => entry && entry.event_name === 'share_view_action'));
const ANALYTICS_ENABLED = { enabled: true, measurementId: 'G-SYNTHETIC', ga4UserId: 'synthetic-user', debugMode: false };

const FULL_LINK = '/?v=1&mode=catch-up&group=grp-b&sprint=42&teams=team-b1&find=story&status=only:In%20Progress,Blocked&lanes=product&sort=status&alerts=blocked';

test('a link for another Department and Sprint keeps its fields, Teams and filters through the group-state reset (V5)', async ({ page }) => {
    const calls = await installLinkFixture(page, {
        analytics: ANALYTICS_ENABLED,
        prefs: { searchQuery: 'saved search', showProduct: false, showTech: true, showMissingAlert: false, engEpicSort: 'priority', selectedTeams: ['team-a1'], engStatusFilter: { only: ['To Do'] } },
        teamSelection: { 'team-selection::42::grp-b': { selectedTeams: ['team-b2'], selectedTeamId: 'team-b2' } },
    });
    await page.goto(`${appBaseUrl}${FULL_LINK}`, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => applyEvents(page).then(events => events.length)).toBe(1);
    expect(page.url()).toBe(`${appBaseUrl}/`);
    await expect(page.getByRole('textbox', { name: 'Find in view' })).toHaveValue('story');
    await expect(teamLabel(page)).toHaveText('Beta One');
    await expect(engMode(page, 'Catch Up')).toHaveAttribute('aria-checked', 'true');
    const prefs = await readPrefs(page);
    expect(prefs).toMatchObject({
        activeGroupId: 'grp-b', selectedSprint: 42, sprintName: 'Sprint 42', searchQuery: 'story', selectedTeams: ['team-b1'],
        engStatusFilter: { only: ['In Progress', 'Blocked'] }, showProduct: true, showTech: false, engEpicSort: 'status',
        showBlockedAlert: true, showMissingAlert: false, showPlanning: false, showStats: false, showBoard: false,
    });
    expect(taskCalls(calls).every(call => call.params.groupId === 'grp-b' && call.params.sprint === '42')).toBe(true);
    expect((await applyEvents(page))[0]).toMatchObject({ workflow_action: 'apply_link', result: 'success', source_surface: 'catch_up' });
});


test('opening the link strips its keys from the URL before Tag Manager is requested (V3)', async ({ page }) => {
    await installLinkFixture(page, { analytics: { ...ANALYTICS_ENABLED, gtmContainerId: 'GTM-SYNTHETIC' } });
    await page.addInitScript(() => {
        window.__shareOrder = [];
        const replaceState = History.prototype.replaceState;
        History.prototype.replaceState = function patchedReplaceState(...args) {
            window.__shareOrder.push('replaceState');
            return replaceState.apply(this, args);
        };
        const appendChild = Node.prototype.appendChild;
        Node.prototype.appendChild = function patchedAppendChild(node) {
            if (node && node.tagName === 'SCRIPT' && node.dataset && node.dataset.analyticsGtm) window.__shareOrder.push('gtm');
            return appendChild.call(this, node);
        };
    });
    const gtmFrameUrls = [];
    await page.route('https://www.googletagmanager.com/gtm.js?id=GTM-SYNTHETIC', (route) => {
        gtmFrameUrls.push(route.request().frame().url());
        return route.fulfill({ status: 200, contentType: 'application/javascript', body: '' });
    });
    await page.goto(`${appBaseUrl}${FULL_LINK}`, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => gtmFrameUrls.length).toBe(1);
    const order = await page.evaluate(() => window.__shareOrder);
    expect(order.indexOf('replaceState')).toBeGreaterThanOrEqual(0);
    expect(order.indexOf('replaceState')).toBeLessThan(order.indexOf('gtm'));
    expect(new URL(gtmFrameUrls[0]).search).toBe('');
});

// A manual run starts from the link's resolved state. The Department comes from the groups config (the saved prefs alone do not move it);
// the Sprint, the mode flags and the fields come from the saved prefs.
const MANUAL_DEPARTMENT_B = { preferences: { activeGroupId: 'grp-b' } };
const MANUAL_SCOPE_B42 = { activeGroupId: 'grp-b', selectedSprint: 42, sprintName: 'Sprint 42' };
const reviewCalls = calls => calls.filter(call => /\/api\/eng\/sprints\/[^/]+\/review$/.test(call.pathname));

async function loadRun(browser, setup, entry) {
    const page = await browser.newPage();
    const calls = await installLinkFixture(page, setup);
    await page.goto(`${appBaseUrl}${entry}`, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => taskCalls(calls).length).toBeGreaterThan(0);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(500);
    return { page, calls };
}

test('a scope-changing link issues no default-scope load and the requests of a manual run pre-seeded to the same state (V6)', async ({ browser }) => {
    const link = await loadRun(browser, { prefs: { engEpicSort: 'priority' } }, FULL_LINK);
    const manual = await loadRun(browser, {
        ...MANUAL_DEPARTMENT_B,
        prefs: {
            ...MANUAL_SCOPE_B42, searchQuery: 'story', selectedTeams: ['team-b1'], showProduct: true, showTech: false,
            engEpicSort: 'status', engStatusFilter: { only: ['In Progress', 'Blocked'] }, showBlockedAlert: true,
        },
        teamSelection: { 'team-selection::42::grp-b': { selectedTeams: ['team-b1'], selectedTeamId: 'team-b1' } },
    }, '/');
    for (const run of [link, manual]) {
        expect(taskCalls(run.calls).length).toBeGreaterThan(0);
        expect(taskCalls(run.calls).every(call => call.params.groupId === 'grp-b' && call.params.sprint === '42')).toBe(true);
    }
    expect(link.calls.some(call => call.params.groupId === 'grp-a' || call.params.sprint === '41')).toBe(false);
    expect(apiSignatures(link.calls)).toEqual(apiSignatures(manual.calls));
    await link.page.close();
    await manual.page.close();
});

// The Planning review reads the review schema for the Sprint it is mounted on, so the hold covers it too: a recipient who saved a Planning
// table never reads the review of the saved Sprint, and a Catch Up link never reads one at all.
for (const [title, entry, manualFlags] of [
    ['a Planning link', '/?v=1&mode=planning&group=grp-b&sprint=42', { showPlanning: true }],
    ['a Catch Up link', '/?v=1&mode=catch-up&group=grp-b&sprint=42', { showPlanning: false }],
]) {
    test(`${title} for a recipient with a saved Planning table issues the requests of a manual run and never reads the review of the saved Sprint (V6)`, async ({ browser }) => {
        const saved = { showPlanning: true };
        const link = await loadRun(browser, { prefs: saved }, entry);
        const manual = await loadRun(browser, { ...MANUAL_DEPARTMENT_B, prefs: { ...MANUAL_SCOPE_B42, ...saved, ...manualFlags } }, '/');
        for (const run of [link, manual]) expect(taskCalls(run.calls).every(call => call.params.groupId === 'grp-b' && call.params.sprint === '42')).toBe(true);
        expect(link.calls.some(call => call.params.groupId === 'grp-a' || call.params.sprint === '41' || call.pathname.includes('/sprints/41/'))).toBe(false);
        expect(reviewCalls(link.calls).map(call => call.pathname)).toEqual(reviewCalls(manual.calls).map(call => call.pathname));
        expect(apiSignatures(link.calls)).toEqual(apiSignatures(manual.calls));
        await link.page.close();
        await manual.page.close();
    });
}

test('the link overrides the staged auth and connection recovery capsules (V7)', async ({ page }) => {
    const capturedAt = Date.now();
    const principal = { workspaceId: 'workspace-test', viewConfigId: 'view-test' };
    const calls = await installLinkFixture(page, {
        analytics: ANALYTICS_ENABLED,
        capsules: {
            jira_dashboard_auth_resume_v1: {
                version: 1, capturedAt, principal,
                view: { selectedView: 'eng', activeGroupId: 'grp-a', selectedSprint: '41', engMode: 'catch-up', settingsOpen: false, settingsTab: 'teams' },
                planning: { scopeKey: 'planning::41::grp-a', selectedTaskKeys: [], selectedTeams: ['all'], selectionMode: 'manual' },
            },
            jira_dashboard_connection_recovery_v1: {
                version: 1, capturedAt, principal, outage: { id: 'outage-1' }, droppedSettings: false, scenario: null,
                view: { selectedView: 'eng', activeGroupId: 'grp-a', selectedSprint: '41', engMode: 'catch-up', scrollX: 0, scrollY: 0 },
            },
        },
    });
    await page.goto(`${appBaseUrl}${FULL_LINK}`, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => applyEvents(page).then(events => events.length)).toBe(1);
    await expect(groupToggle(page)).toContainText('Beta');
    await expect(sprintToggle(page)).toContainText('Sprint 42');
    expect(await readPrefs(page)).toMatchObject({ activeGroupId: 'grp-b', selectedSprint: 42, searchQuery: 'story' });
    await expect.poll(() => page.evaluate(() => window.sessionStorage.getItem('jira_dashboard_auth_resume_v1'))).toBe(null);
    await expect.poll(() => page.evaluate(() => window.sessionStorage.getItem('jira_dashboard_connection_recovery_v1'))).toBe(null);
    expect((await applyEvents(page))[0].result).toBe('success');
    expect(taskCalls(calls).every(call => call.params.groupId === 'grp-b' && call.params.sprint === '42')).toBe(true);
});

test('a same-scope Planning recovery capsule reuses its completed load and applies Teams facets and rows (V7, RF3)', async ({ page }) => {
    const calls = await installLinkFixture(page, {
        analytics: ANALYTICS_ENABLED, prefs: { showPlanning: true, selectedTeams: ['team-a2'] },
        capsules: { jira_dashboard_auth_resume_v1: {
            version: 1, capturedAt: Date.now(), principal: { workspaceId: 'workspace-test', viewConfigId: 'view-test' },
            view: { selectedView: 'eng', activeGroupId: 'grp-a', selectedSprint: '41', engMode: 'planning', settingsOpen: false, settingsTab: 'teams' },
            planning: { scopeKey: 'planning::41::grp-a', selectedTaskKeys: [], selectedTeams: ['team-a2'], selectionMode: 'manual' },
        } },
    });
    await page.goto(`${appBaseUrl}/?v=1&mode=planning&group=grp-a&sprint=41&teams=team-a1&status=only:Blocked&rows=stories`, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => applyEvents(page).then(events => events.map(event => event.result)), { timeout: 25000 }).toEqual(['success']);
    await expect(teamLabel(page)).toHaveText('Alpha One');
    expect(await readPrefs(page)).toMatchObject({ selectedTeams: ['team-a1'], engStatusFilter: { only: ['Blocked'] } });
    await expect(page.locator('[aria-label="Planning review rows"]').getByRole('radio', { name: 'Stories' })).toHaveAttribute('aria-checked', 'true');
    await page.waitForLoadState('networkidle');
    expect(taskCalls(calls)).toHaveLength(2);
    expect(taskCalls(calls).every(call => call.params.groupId === 'grp-a' && call.params.sprint === '41')).toBe(true);
});

test('a recipient whose saved view is EPM ends in the link ENG view (V15, RF2)', async ({ page }) => {
    await installLinkFixture(page, { analytics: ANALYTICS_ENABLED, epmEnabled: true, prefs: { selectedView: 'epm', showScenario: false } });
    await page.goto(`${appBaseUrl}${FULL_LINK}`, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => applyEvents(page).then(events => events.length)).toBe(1);
    await expect(engMode(page, 'Catch Up')).toHaveAttribute('aria-checked', 'true');
    await expect(groupToggle(page)).toContainText('Beta');
    await page.waitForTimeout(1500);
    await expect(engMode(page, 'Catch Up')).toHaveAttribute('aria-checked', 'true');
    expect((await applyEvents(page))[0]).toMatchObject({ workflow_action: 'apply_link', result: 'success', source_surface: 'catch_up' });
    expect(await readPrefs(page)).toMatchObject({ selectedView: 'eng', showPlanning: false, showStats: false, showBoard: false, activeGroupId: 'grp-b' });
});

test('a recipient whose saved flags are Scenario ends in the link ENG view (RF2)', async ({ page }) => {
    await installLinkFixture(page, { analytics: ANALYTICS_ENABLED, prefs: { selectedView: 'eng', showScenario: true } });
    await page.goto(`${appBaseUrl}${FULL_LINK}`, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => applyEvents(page).then(events => events.length)).toBe(1);
    await expect(engMode(page, 'Catch Up')).toHaveAttribute('aria-checked', 'true');
    await expect(groupToggle(page)).toContainText('Beta');
    await page.waitForTimeout(1500);
    await expect(engMode(page, 'Catch Up')).toHaveAttribute('aria-checked', 'true');
    expect((await applyEvents(page))[0]).toMatchObject({ workflow_action: 'apply_link', result: 'success', source_surface: 'catch_up' });
    expect(await readPrefs(page)).toMatchObject({ selectedView: 'eng', showPlanning: false, showStats: false, showBoard: false, activeGroupId: 'grp-b' });
});

test('a same-scope link skips the scope write but still applies its fields, Teams and facets with one load (RF3)', async ({ page }) => {
    const calls = await installLinkFixture(page, { analytics: ANALYTICS_ENABLED, prefs: { selectedTeams: ['team-a2'], engStatusFilter: { only: ['To Do'] }, showTech: false } });
    await page.goto(`${appBaseUrl}/?v=1&mode=catch-up&group=grp-a&sprint=41&teams=team-a1&find=story&status=only:Blocked`, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => applyEvents(page).then(events => events.length)).toBe(1);
    await expect(teamLabel(page)).toHaveText('Alpha One');
    await expect(page.getByRole('textbox', { name: 'Find in view' })).toHaveValue('story');
    expect(await readPrefs(page)).toMatchObject({ activeGroupId: 'grp-a', selectedSprint: 41, selectedTeams: ['team-a1'], engStatusFilter: { only: ['Blocked'] }, showTech: true });
    expect(taskCalls(calls).filter(call => call.params.groupId === 'grp-a' && call.params.sprint === '41').length).toBe(2);
    expect(calls.filter(call => call.pathname === '/api/sprints')).toHaveLength(1);
    expect((await applyEvents(page))[0].result).toBe('success');
});

test('opening a link performs no mutating request outside the read-only allowlist, and reaches no preference or write route (V1)', async ({ page }) => {
    const calls = await installLinkFixture(page, { analytics: ANALYTICS_ENABLED });
    await page.goto(`${appBaseUrl}${FULL_LINK}`, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => applyEvents(page).then(events => events.length)).toBe(1);
    await settled(page, calls);
    await page.waitForLoadState('networkidle');
    expect(mutatingCalls(calls)).toEqual([]);
    expect(calls.filter(call => call.pathname === '/api/groups-preferences' || call.pathname.startsWith('/api/me/onboarding')
        || call.pathname.startsWith('/api/issues/') || (call.pathname === '/api/groups-config' && call.method !== 'GET'))).toEqual([]);
    const events = await analyticsEvents(page);
    expect(events.some(event => event.event === 'pageview')).toBe(true);
    expect(events.some(event => event.event === 'userevent')).toBe(true);
    expect((await applyEvents(page))[0]).toMatchObject({ workflow_action: 'apply_link', result: 'success', source_surface: 'catch_up' });
    // Fixed mode/surface enums are allowed; the link's scope, search and facet values are private.
    const serialized = JSON.stringify(events);
    expect(serialized).not.toMatch(/grp-b|team-b1|BET-|Beta|In Progress|Blocked/);
    expect(serialized).not.toContain(FULL_LINK);
    // A numeric duration can coincidentally equal the Sprint id; strings and every other field stay checked.
    const payloadValues = value => value && typeof value === 'object'
        ? Object.entries(value).flatMap(([key, entry]) => key === 'duration_ms' && typeof entry === 'number' ? [] : payloadValues(entry))
        : [value];
    const values = payloadValues(events);
    expect(values).not.toContain('story');
    expect(values).not.toContain(42);
    expect(values).not.toContain('42');
});

test('a shared link selects its Department without changing the private DB favorite (V19)', async ({ browser }) => {
    const page = await browser.newPage();
    const calls = await installLinkFixture(page, { groupsSource: 'workspace_db', analytics: ANALYTICS_ENABLED });
    await page.goto(`${appBaseUrl}${FULL_LINK}`, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => applyEvents(page).then(events => events.length)).toBe(1);
    await expect(groupToggle(page)).toContainText('Beta');
    await page.waitForLoadState('networkidle');
    expect(calls.filter(call => call.pathname === '/api/groups-preferences')).toEqual([]);
    expect((await readPrefs(page)).groupVisibilityPreferences?.activeGroupId).toBe('grp-a');
    await page.close();
});

for (const [mode, query, radio, flags] of [
    ['planning', 'mode=planning&group=grp-b&sprint=42&layout=table', 'Planning', { showPlanning: true }],
    ['board', 'mode=board&group=grp-a&sprint=41&find=story', 'Board', { showBoard: true, searchQuery: 'story' }],
    ['statistics', `mode=statistics&group=grp-a&sprint=41&stats=cohort&from=${quarterLabel(-1)}&to=${quarterLabel(0)}`, 'Statistics', { showStats: true, statsView: 'cohort', cohortMode: 'created', cohortStartQuarter: quarterLabel(-1), cohortEndQuarter: quarterLabel(0) }],
    ['statistics Lead Times Closed', `mode=statistics&group=grp-a&sprint=41&stats=cohort&lead=closed&from=${quarterLabel(-2)}&to=${quarterLabel(-1)}`, 'Statistics', { showStats: true, statsView: 'cohort', cohortMode: 'closed', cohortClosedStartQuarter: quarterLabel(-2), cohortClosedEndQuarter: quarterLabel(-1), cohortStartQuarter: quarterLabel(0), cohortEndQuarter: quarterLabel(0), cohortLastN: 30 }],
    ['statistics Lead Times Last N', 'mode=statistics&group=grp-a&sprint=41&stats=cohort&lead=last_n&n=50', 'Statistics', { showStats: true, statsView: 'cohort', cohortMode: 'last_n', cohortLastN: 50, cohortClosedStartQuarter: quarterLabel(0), cohortClosedEndQuarter: quarterLabel(0) }],
]) {
    test(`a ${mode} link applies its mode and fields whatever the recipient's saved mode`, async ({ page }) => {
        await installLinkFixture(page, { analytics: ANALYTICS_ENABLED, prefs: { showScenario: true } });
        await page.goto(`${appBaseUrl}/?v=1&${query}`, { waitUntil: 'domcontentloaded' });
        await expect.poll(() => applyEvents(page).then(events => events.length)).toBe(1);
        await expect(engMode(page, radio)).toHaveAttribute('aria-checked', 'true');
        expect(await readPrefs(page)).toMatchObject({ ...flags });
        expect((await applyEvents(page))[0]).toMatchObject({ result: 'success', source_surface: mode.split(' ')[0] });
    });
}

// The My Team `team` key belongs to My Team links only: on the four other modes the pair changes nothing and scopes no request.
const SCOPE_PREF_KEYS = ['activeGroupId', 'selectedSprint', 'showPlanning', 'showBoard', 'showStats', 'statsView', 'selectedTeams'];
for (const [mode, query] of [
    ['catch-up', 'mode=catch-up&group=grp-b&sprint=42'],
    ['planning', 'mode=planning&group=grp-b&sprint=42'],
    ['board', 'mode=board&group=grp-b&sprint=42'],
    ['statistics', 'mode=statistics&group=grp-b&sprint=42&stats=teams'],
]) {
    test(`a ${mode} link with a team pair opens the same scope as without it and sends no team-scoped request`, async ({ browser }) => {
        const open = async (entry) => {
            const page = await browser.newPage();
            const calls = await installLinkFixture(page, { analytics: ANALYTICS_ENABLED });
            await page.goto(`${appBaseUrl}/?v=1&${entry}`, { waitUntil: 'domcontentloaded' });
            await expect.poll(() => applyEvents(page).then(events => events.length)).toBe(1);
            await page.waitForLoadState('networkidle');
            const prefs = await readPrefs(page);
            const scope = Object.fromEntries(SCOPE_PREF_KEYS.map(key => [key, prefs[key] ?? null]));
            const event = (await applyEvents(page))[0];
            await page.close();
            return { calls, scope, event };
        };
        const withTeam = await open(`${query}&team=team-b1`);
        const without = await open(query);
        expect(withTeam.event).toMatchObject({ workflow_action: 'apply_link', result: 'success' });
        expect(withTeam.event.result).toBe(without.event.result);
        expect(withTeam.scope).toEqual(without.scope);
        expect(withTeam.scope).toMatchObject({ activeGroupId: 'grp-b', selectedSprint: 42 });
        // Existing ENG reads send their own `team=all`; the link's Team id must reach no request, and no My Team route is read.
        expect(withTeam.calls.filter(call => call.params.team === 'team-b1' || call.pathname.startsWith('/api/my-team'))).toEqual([]);
        const teamParams = calls => calls.filter(call => Object.hasOwn(call.params, 'team')).map(call => `${call.pathname} team=${call.params.team}`).sort();
        expect(teamParams(withTeam.calls)).toEqual(teamParams(without.calls));
    });
}

async function installMyTeamRoutes(page) {
    // My Team keys by the Sprint value, so this test's catalog holds a quarter-named active Sprint (a value no catalog holds opens on it).
    await page.route('**/api/sprints**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ sprints: [{ id: 41, name: '2026Q4', state: 'active', startDate: '2026-05-01' }, { id: 40, name: '2026Q3', state: 'closed', startDate: '2026-04-15' }] }) }));
    await page.route('**/api/my-team/teams**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
        status: 'ok', enabled: true, capacityProjectVisible: true, sprintState: 'current', sprintStateReason: null, capacityState: 'ok', rolesComplete: true, rolesReason: null,
        teams: ['team-b1', 'team-b2'].map(id => ({ catalogTeamId: id, teamName: TEAM_NAMES[id], nameResolved: true, role: null, state: 'ok', joinEligible: false, joinRefusal: null })),
    }) }));
    await page.route('**/api/my-team/roster**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
        status: 'ok', rosterStatus: 'ok', ticketKey: 'TKT-201', candidates: [], sprint: '2026Q4', lead: null, deliveryOwner: null, people: [], watcherCount: 0, viewerAccountId: 'acc-viewer',
    }) }));
}

// #311: a My Team link applies its mode, Department, Sprint and Team whatever the recipient's saved mode, reads `teams`
// then the linked Team's `roster` (Task 3 strip) among the My Team routes, and Share is enabled once it settles (Share covers My Team, docs/features/shareable-view-links.md).
test('a my-team link applies its mode and Team whatever the saved mode, and Share is enabled once it settles', async ({ page }) => {
    const calls = await installLinkFixture(page, { analytics: ANALYTICS_ENABLED, prefs: { showPlanning: true } });
    await installMyTeamRoutes(page);
    await page.goto(`${appBaseUrl}/?v=1&mode=my-team&group=grp-b&sprint=2026Q4&team=team-b2`, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => applyEvents(page).then(events => events.length)).toBe(1);
    await expect(engMode(page, 'My Team')).toHaveAttribute('aria-checked', 'true');
    await expect(teamLabel(page)).toHaveText('Beta Two');
    expect(await readPrefs(page)).toMatchObject({ activeGroupId: 'grp-b', showMyTeam: true, showPlanning: false });
    expect((await applyEvents(page))[0]).toMatchObject({ result: 'success' });
    await expect.poll(() => shareState(page)).toEqual({ disabled: false, terminal: true });
    const myTeamReads = calls.filter(call => call.pathname.startsWith('/api/my-team/'));
    expect(myTeamReads.map(call => [call.pathname, call.params.group, call.params.sprint])).toEqual([['/api/my-team/teams', 'grp-b', '2026Q4'], ['/api/my-team/roster', 'grp-b', '2026Q4']]);
    expect(myTeamReads[1].params.team).toBe('team-b2');
});

test('a deliberate interaction while the scope loads cancels the link and keeps what was applied (V16)', async ({ page }) => {
    const taskGate = deferred();
    const calls = await installLinkFixture(page, { analytics: ANALYTICS_ENABLED, taskGate, prefs: { engStatusFilter: { only: ['To Do'] } } });
    await page.goto(`${appBaseUrl}${FULL_LINK}`, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => taskCalls(calls).length).toBeGreaterThan(0);
    await expect.poll(async () => (await readPrefs(page)).searchQuery).toBe('story');
    await page.mouse.click(2, 2);
    await expect.poll(() => applyEvents(page).then(events => events.map(event => event.result))).toEqual(['rejected']);
    taskGate.resolve();
    await settled(page, calls);
    await page.waitForLoadState('networkidle');
    expect(await readPrefs(page)).toMatchObject({ activeGroupId: 'grp-b', selectedSprint: 42, engStatusFilter: { only: ['To Do'] } });
    expect(await applyEvents(page)).toHaveLength(1);
});

test('a terminal auth lock drops the pending link and leaves the lock unchanged (V16)', async ({ page }) => {
    await installLinkFixture(page, { analytics: ANALYTICS_ENABLED, taskAuthFailure: true });
    await page.goto(`${appBaseUrl}${FULL_LINK}`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('alertdialog', { name: 'Sign in required' })).toBeVisible();
    await expect.poll(() => applyEvents(page).then(events => events.map(event => event.result))).toEqual(['rejected']);
    await expect(page.getByRole('alertdialog', { name: 'Sign in required' })).toBeVisible();
});

async function firstVisit(page, url, { preferenceExists = false, preferenceGate, myTeam, ...options } = {}) {
    const preferences = { preferenceExists, onboardingRequired: true, onboardingDone: false, completedOnboardingModules: [], effectiveVisibleGroupIds: [], activeGroupId: null };
    const calls = await installLinkFixture(page, { analytics: ANALYTICS_ENABLED, preferences, ...options });
    await page.route('**/api/me/onboarding', route => json(route, { completedOnboardingModules: [], onboardingDone: false }));
    await page.route('**/api/groups-preferences', async route => {
        const body = route.request().postDataJSON();
        if (preferenceGate) await preferenceGate.promise;
        Object.assign(preferences, body, { customized: true, preferenceExists: true, onboardingRequired: false, effectiveVisibleGroupIds: body.visibleGroupIds });
        return json(route, { preferences, groupsConfigSnapshot: {
            version: 1, configRevision: 1, source: 'workspace_db', defaultGroupId: 'grp-a', groups: GROUPS, preferences,
        } });
    });
    if (myTeam) await installMyTeamRoutes(page);
    await page.addInitScript(() => {
        window.pickerShown = false;
        new MutationObserver(() => {
            if (document.getElementById('department-first-run-title')) window.pickerShown = true;
        }).observe(document, { childList: true, subtree: true });
    });
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    const picker = page.getByRole('dialog', { name: 'Choose your Department' });
    if (!preferenceExists) {
        await expect.poll(() => calls.filter(c => c.pathname === '/api/groups-preferences').length).toBe(1);
        await expect(picker).toHaveCount(0);
        expect(await page.evaluate(() => window.pickerShown)).toBe(false);
    }
    return { calls, picker };
}

const epicOrder = page => page.locator('.epic-block[data-epic-key]').evaluateAll(nodes => nodes.map(node => node.dataset.epicKey));
const sortBy = async (page, label) => {
    await page.locator('.eng-epic-sort-dropdown .sprint-dropdown-toggle').click();
    await page.locator('.eng-epic-sort-dropdown').getByRole('button', { name: label, exact: true }).click();
};

test('first-run link from another user restores the copied view after Sprint discovery', async ({ browser, page }, testInfo) => {
    const sender = await browser.newPage();
    const preferenceGate = deferred();
    const sprintGate = deferred();
    try {
        await sender.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { value: { writeText: async url => { window.copiedView = url; } } }));
        const senderCalls = await installLinkFixture(sender, { twoEpics: true });
        await sender.goto(appBaseUrl + FULL_LINK, { waitUntil: 'domcontentloaded' });
        await expect(teamLabel(sender)).toHaveText('Beta One');
        await expect.poll(() => epicOrder(sender)).toEqual(['BET-200', 'BET-100']);
        await sortBy(sender, 'Priority');
        await expect.poll(() => epicOrder(sender)).toEqual(['BET-100', 'BET-200']);
        await sortBy(sender, 'Status');
        await expect.poll(() => epicOrder(sender)).toEqual(['BET-200', 'BET-100']);
        const find = sender.getByRole('textbox', { name: 'Find in view' });
        await find.fill('& notes');
        await expect.poll(async () => (await readPrefs(sender)).searchQuery).toBe('& notes');
        await sender.getByRole('button', { name: 'Copy view link', exact: true }).click();
        const url = await sender.evaluate(() => window.copiedView);
        expect(Object.fromEntries(new URL(url).searchParams)).toMatchObject({
            group: 'grp-b', sprint: '42', teams: 'team-b1', mode: 'catch-up', sort: 'status', find: '& notes',
        });
        const { calls } = await firstVisit(page, url, { twoEpics: true, preferenceGate, sprintGate });
        await expect(page.getByText('Opening shared view…')).toBeVisible();
        expect(calls.some(c => c.pathname === '/api/sprints')).toBe(false);
        expect(taskCalls(calls)).toEqual([]);
        preferenceGate.resolve();
        await expect.poll(() => calls.some(c => c.pathname === '/api/sprints')).toBe(true);
        await expect(page.getByText('Opening shared view…')).toBeVisible();
        expect(taskCalls(calls)).toEqual([]);
        sprintGate.resolve();
        await expect.poll(() => applyEvents(page).then(events => events.map(event => event.result))).toEqual(['success']);
        await expect(teamLabel(page)).toHaveText('Beta One');
        await expect(sprintToggle(page)).toContainText('42');
        const department = page.locator('.view-selector [aria-label="Department"]');
        await expect(department).toHaveText('Beta');
        const groupLabel = await department.locator('..').locator('.control-label').boundingBox();
        const teamBox = await teamLabel(page).locator('..').locator('..').boundingBox();
        expect(groupLabel.x + groupLabel.width).toBeLessThan(teamBox.x);
        await expect(groupToggle(page)).toHaveCount(0);
        await expect(page.getByRole('textbox', { name: 'Find in view' })).toHaveValue('& notes');
        await expect.poll(() => epicOrder(page)).toEqual(['BET-200', 'BET-100']);
        expect(await readPrefs(page)).toMatchObject({ engEpicSort: 'status', showTech: false, engStatusFilter: { only: ['In Progress', 'Blocked'] } });
        expect(taskCalls(calls).length).toBeGreaterThan(0);
        expect(taskCalls(calls).every(call => call.params.groupId === 'grp-b' && call.params.sprint === '42')).toBe(true);
        expect(calls.filter(call => call.pathname === '/api/groups-preferences').map(call => JSON.parse(call.body))).toEqual([{ visibleGroupIds: ['grp-b'], activeGroupId: 'grp-b' }]);
        expect(senderCalls.some(call => call.pathname === '/api/groups-preferences')).toBe(false);
        await expect(page.getByRole('dialog')).toHaveCount(0);
        await page.screenshot({ path: testInfo.outputPath('landing.png'), animations: 'disabled' });
        await engMode(page, 'Planning').click();
        await expect(engMode(page, 'Planning')).toHaveAttribute('aria-checked', 'true');
        await page.getByRole('button', { name: 'Manage Departments' }).click();
        await expect(page.locator('.group-modal')).toBeVisible();
        await expect(page.locator('.onboarding-tour-card')).toHaveCount(0);
        expect(calls.some(call => call.pathname === '/api/me/onboarding')).toBe(false);
        await page.getByRole('button', { name: 'Run onboarding again' }).click();
        await expect(page.getByRole('dialog', { name: 'Choose a sprint' })).toBeVisible();
        expect(calls.filter(call => call.pathname === '/api/me/onboarding')).toHaveLength(1);
    } finally {
        preferenceGate.resolve();
        sprintGate.resolve();
        await sender.close();
    }
});

for (const switchBack of [false, true]) {
    test(`first-run link with existing preferences ${switchBack ? 'can be selected again' : 'is quietly skipped on a different choice'}`, async ({ page }) => {
        const { calls, picker } = await firstVisit(page, appBaseUrl + FULL_LINK, { preferenceExists: true });
        const beta = picker.getByRole('radio', { name: /Beta/ });
        const confirm = picker.getByRole('button', { name: /^(Open shared view|Continue without link)$/ });
        await expect(beta).toBeChecked();
        expect(calls.some(c => c.pathname === '/api/groups-preferences')).toBe(false);
        await picker.getByRole('radio', { name: /Alpha/ }).check();
        await expect(confirm).toHaveText('Continue without link');
        if (switchBack) await beta.check();
        await confirm.click();
        await expect.poll(() => applyEvents(page).then(events => events.map(event => event.result))).toEqual([switchBack ? 'success' : 'rejected']);
        await expect.poll(() => taskCalls(calls).length).toBeGreaterThan(0);
        expect(taskCalls(calls).every(call => call.params.groupId === (switchBack ? 'grp-b' : 'grp-a'))).toBe(true);
        await expect(page.locator('.jira-export-toast')).toHaveCount(0);
        await expect(page.getByRole('dialog')).toHaveCount(0);
        await expect(page.getByRole('textbox', { name: 'Find in view' })).toHaveValue(switchBack ? 'story' : '');
    });
}

for (const [mode, query, expected] of [
    ['Planning', 'mode=planning&sprint=42&rows=stories', { showPlanning: true, selectedSprint: 42 }],
    ['Board', 'mode=board&sprint=41&find=story', { showBoard: true, searchQuery: 'story' }],
    ['Statistics', 'mode=statistics&sprint=41&stats=projectTrack&from=41&to=41', { showStats: true, statsView: 'projectTrack' }],
    ['My Team', 'mode=my-team&sprint=2026Q4&team=team-b2', { showMyTeam: true }],
]) {
    test(`first-run link opens ${mode} without a tour or default-scope reads`, async ({ page }) => {
        const { calls } = await firstVisit(page, `${appBaseUrl}/?v=1&group=grp-b&${query}`, { myTeam: mode === 'My Team' });
        await expect.poll(() => applyEvents(page).then(events => events.map(event => event.result))).toEqual(['success']);
        await expect(engMode(page, mode)).toHaveAttribute('aria-checked', 'true');
        await expect(page.locator('.view-selector [aria-label="Department"]')).toHaveText('Beta');
        if (mode === 'My Team') await expect(teamLabel(page)).toHaveText('Beta Two');
        if (mode === 'Planning') await expect(page.locator('[aria-label="Planning review rows"]').getByRole('radio', { name: 'Stories' })).toHaveAttribute('aria-checked', 'true');
        if (mode === 'Board') await expect(page.getByRole('textbox', { name: 'Find in view' })).toHaveValue('story');
        if (mode === 'Statistics') expect(taskCalls(calls)).toEqual([]);
        expect(await readPrefs(page)).toMatchObject({ activeGroupId: 'grp-b', ...expected });
        expect(taskCalls(calls).filter(call => call.params.groupId !== 'grp-b')).toEqual([]);
        await expect(page.locator('.onboarding-tour-card')).toHaveCount(0);
    });
}

test('first-run link with a deleted Department explains once and uses the confirmed fallback', async ({ page }) => {
    const calls = await installLinkFixture(page, { analytics: ANALYTICS_ENABLED, preferences: {
        onboardingRequired: true, onboardingDone: false, completedOnboardingModules: [], effectiveVisibleGroupIds: [], activeGroupId: null,
    } });
    await page.route('**/api/groups-preferences', route => {
        const preferences = { onboardingRequired: false, customized: true, activeGroupId: 'grp-a', visibleGroupIds: ['grp-a'], effectiveVisibleGroupIds: ['grp-a'] };
        return json(route, { preferences, groupsConfigSnapshot: { source: 'workspace_db', groups: GROUPS, preferences } });
    });
    await page.goto(appBaseUrl + FULL_LINK.replace('grp-b', 'removed-group'));
    const picker = page.getByRole('dialog', { name: 'Choose your Department' });
    await expect(picker).toContainText('Shared Department unavailable');
    await expect(picker).not.toContainText('removed-group');
    await expect(picker.getByRole('radio', { checked: true })).toHaveCount(0);
    await picker.getByRole('radio', { name: /Alpha/ }).check();
    await picker.getByRole('button', { name: 'Continue' }).click();
    await expect.poll(() => applyEvents(page).then(events => events.map(event => event.result))).toEqual(['rejected']);
    await expect.poll(() => taskCalls(calls).length).toBeGreaterThan(0);
    await expect(page.locator('.jira-export-toast')).toHaveCount(0);
    expect(taskCalls(calls).every(call => call.params.groupId === 'grp-a')).toBe(true);
});

test('the Catch Up tour does not auto-start while the link is still applying (RF1)', async ({ page }) => {
    const taskGate = deferred();
    const calls = await installLinkFixture(page, {
        analytics: ANALYTICS_ENABLED, taskGate,
        preferences: { onboardingDone: false, completedOnboardingModules: [] },
    });
    await page.goto(`${appBaseUrl}${FULL_LINK}`, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => taskCalls(calls).length).toBeGreaterThan(0);
    await page.waitForTimeout(1000);
    expect(await applyEvents(page)).toEqual([]);
    await expect(page.getByRole('dialog', { name: 'Choose a sprint' })).toHaveCount(0);
    taskGate.resolve();
    await expect.poll(() => applyEvents(page).then(events => events.length)).toBe(1);
    await expect(page.getByRole('dialog', { name: 'Choose a sprint' })).toBeVisible();
});

test('a focus target that exists is revealed and one that does not is reported as partial (Stage D)', async ({ browser }) => {
    const found = await browser.newPage();
    await installLinkFixture(found, { analytics: ANALYTICS_ENABLED });
    await found.goto(`${appBaseUrl}/?v=1&mode=catch-up&group=grp-b&sprint=42&epic=BET-100`, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => applyEvents(found).then(events => events.map(event => event.result))).toEqual(['success']);
    await expect(found.locator('.epic-block[data-epic-key="BET-100"]')).toBeVisible();

    const missing = await browser.newPage();
    await installLinkFixture(missing, { analytics: ANALYTICS_ENABLED });
    await missing.goto(`${appBaseUrl}/?v=1&mode=catch-up&group=grp-b&sprint=42&teams=team-b1&epic=BET-999`, { waitUntil: 'domcontentloaded' });
    // The reveal polls for a mounted target for up to eight seconds before it reports a miss.
    await expect.poll(() => applyEvents(missing).then(events => events.map(event => event.result)), { timeout: 20000 }).toEqual(['partial']);
    expect(await readPrefs(missing)).toMatchObject({ activeGroupId: 'grp-b', selectedSprint: 42, selectedTeams: ['team-b1'] });
    await expect(teamLabel(missing)).toHaveText('Beta One');
    // A miss never opens Jira and never clears a filter: no filter event is emitted and the Teams stay as the link set them (V4).
    expect(await missing.evaluate(() => (window.dataLayer || []).filter(entry => entry && entry.event_name === 'filter_changed'))).toEqual([]);
    await found.close();
    await missing.close();
});

test('a Planning link switches a Planning table that is already open to the rows of the link', async ({ page }) => {
    await installLinkFixture(page, { analytics: ANALYTICS_ENABLED, prefs: { showPlanning: true } });
    await page.goto(`${appBaseUrl}/?v=1&mode=planning&group=grp-a&sprint=41&rows=stories`, { waitUntil: 'domcontentloaded' });
    const rows = page.locator('[aria-label="Planning review rows"]');
    await expect(rows).toBeVisible();
    await expect.poll(() => applyEvents(page).then(events => events.map(event => event.result))).toEqual(['success']);
    await expect(rows.getByRole('radio', { name: 'Stories' })).toHaveAttribute('aria-checked', 'true');
    await expect(rows.getByRole('radio', { name: 'Epics' })).toHaveAttribute('aria-checked', 'false');
});

test('a Planning link with a column sort opens the table sorted by it and reports no skipped part (#379)', async ({ page }) => {
    await installLinkFixture(page, { analytics: ANALYTICS_ENABLED, prefs: { showPlanning: true } });
    await page.goto(`${appBaseUrl}/?v=1&mode=planning&group=grp-a&sprint=41&rows=stories&psort=summary:desc`, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => applyEvents(page).then(events => events.map(event => event.result))).toEqual(['success']);
    await expect(page.locator('[aria-label="Planning review rows"]').getByRole('radio', { name: 'Stories' })).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('button.planning-review-heading', { hasText: 'Summary' }).first()).toContainText('↓');
    expect(await page.evaluate(() => window.__shareViewProbe.notice)).toBe(null);
});

test('a Planning link sort orders the rows, and the opposite direction reverses them (#379)', async ({ page }) => {
    await installLinkFixture(page, { analytics: ANALYTICS_ENABLED, prefs: { showPlanning: true } });
    const keys = async direction => {
        await page.goto(`${appBaseUrl}/?v=1&mode=planning&group=grp-a&sprint=41&rows=stories&psort=summary:${direction}`, { waitUntil: 'domcontentloaded' });
        await expect(page.locator('button.planning-review-heading', { hasText: 'Summary' }).first()).toContainText(direction === 'asc' ? '↑' : '↓');
        return page.locator('tr[data-row-kind="story"][data-issue-key]').evaluateAll(rows => rows.map(row => row.getAttribute('data-issue-key')));
    };
    const ascending = await keys('asc');
    const descending = await keys('desc');
    expect(ascending.length).toBeGreaterThan(1);
    expect(descending).toEqual([...ascending].reverse());
});

test('Copy view link in Planning carries the table sort the sender chose (#379)', async ({ page }) => {
    await page.addInitScript(() => { window.__viewCopy = null; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async url => { window.__viewCopy = url; } } }); });
    await installLinkFixture(page, { analytics: ANALYTICS_ENABLED, prefs: { showPlanning: true } });
    await page.goto(appBaseUrl, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => page.evaluate(() => window.__shareViewProbe?.shareDisabled)).toBe(false);
    const heading = page.locator('button.planning-review-heading', { hasText: 'Summary' }).first();
    await heading.click();
    await heading.click();
    await expect(heading).toContainText('↓');
    await page.getByRole('button', { name: 'Copy view link' }).first().click();
    const url = await page.evaluate(() => window.__viewCopy);
    expect(url).toContain('&psort=summary:desc');
});

test('the table sort survives a data reload and still reaches Copy view link (#379)', async ({ page }) => {
    await page.addInitScript(() => { window.__viewCopy = null; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async url => { window.__viewCopy = url; } } }); });
    await installLinkFixture(page, { analytics: ANALYTICS_ENABLED, prefs: { showPlanning: true } });
    await page.goto(appBaseUrl, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => page.evaluate(() => window.__shareViewProbe?.shareDisabled)).toBe(false);
    const heading = () => page.locator('button.planning-review-heading', { hasText: 'Summary' }).first();
    await heading().click();
    await expect(heading()).toContainText('↑');
    await heading().evaluate(node => { node.dataset.beforeReload = '1'; });
    await page.route('**/api/tasks-with-team-name*', route => {
        const params = new URL(route.request().url()).searchParams;
        if (params.get('purpose')) return route.fallback();
        const product = params.get('project') === 'product';
        const group = params.get('groupId'), sprint = Number(params.get('sprint'));
        const epic = { ...epicFor(group, sprint), id: '9100', summary: 'Updated delivery epic' };
        return json(route, {
            issues: product ? storiesFor(group, sprint) : [],
            epics: product ? { [epic.key]: epic } : {}, epicsInScope: product ? [epic] : [],
            names: {}, meta: { complete: true, epicsInScopeComplete: true, capped: false },
        });
    });
    await page.getByRole('button', { name: 'Refresh tasks and sprints from Jira' }).click();
    // Wait for the new data before checking the sort on the same mounted heading.
    await expect(page.locator('tbody .planning-review-summary').first()).toContainText('Updated delivery epic');
    await expect(heading()).toHaveAttribute('data-before-reload', '1');
    await expect(heading()).toContainText('↑');
    await page.getByRole('button', { name: 'Copy view link' }).first().click();
    expect(await page.evaluate(() => window.__viewCopy)).toContain('&psort=summary:asc');
});

test('a Planning link copied from a sorted table opens, for a recipient, with the same sort and the same row order (#379)', async ({ browser }) => {
    const source = await browser.newPage();
    const recipient = await browser.newPage();
    try {
        await source.addInitScript(() => { window.__viewCopy = null; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async url => { window.__viewCopy = url; } } }); });
        await installLinkFixture(source, { analytics: ANALYTICS_ENABLED, prefs: { showPlanning: true } });
        await installLinkFixture(recipient, { analytics: ANALYTICS_ENABLED, prefs: { showPlanning: true } });
        await source.goto(`${appBaseUrl}/?v=1&mode=planning&group=grp-a&sprint=41&rows=stories`, { waitUntil: 'domcontentloaded' });
        const heading = page => page.locator('button.planning-review-heading', { hasText: 'Summary' }).first();
        await expect(heading(source)).toBeVisible();
        await heading(source).click();
        await heading(source).click();
        await expect(heading(source)).toContainText('↓');
        const keys = page => page.locator('tr[data-row-kind="story"][data-issue-key]').evaluateAll(rows => rows.map(row => row.getAttribute('data-issue-key')));
        const senderOrder = await keys(source);
        await expect.poll(() => source.evaluate(() => window.__shareViewProbe?.shareDisabled)).toBe(false);
        await source.getByRole('button', { name: 'Copy view link' }).first().click();
        const url = await source.evaluate(() => window.__viewCopy);
        expect(url).toContain('rows=stories');
        expect(url).toContain('psort=summary:desc');
        await recipient.goto(url, { waitUntil: 'domcontentloaded' });
        await expect.poll(() => applyEvents(recipient).then(events => events.map(event => event.result))).toEqual(['success']);
        await expect(heading(recipient)).toContainText('↓');
        expect(senderOrder.length).toBeGreaterThan(1);
        expect(await keys(recipient)).toEqual(senderOrder);
    } finally {
        await source.close();
        await recipient.close();
    }
});

test('a filtered three-criteria Planning sort reaches a recipient with the same order and numbered headings (#379)', async ({ browser }) => {
    const source = await browser.newPage();
    const recipient = await browser.newPage();
    try {
        await source.addInitScript(() => { window.__viewCopy = null; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async url => { window.__viewCopy = url; } } }); });
        await installLinkFixture(source, { analytics: ANALYTICS_ENABLED, prefs: { showPlanning: true } });
        await installLinkFixture(recipient, { analytics: ANALYTICS_ENABLED, prefs: { showPlanning: true } });
        await source.goto(`${appBaseUrl}/?v=1&mode=planning&group=grp-a&sprint=41&rows=stories&status=only:In%20Progress,Blocked`, { waitUntil: 'domcontentloaded' });
        const heading = (page, name) => page.locator('button.planning-review-heading', { hasText: name }).first();
        const keys = page => page.locator('tr[data-row-kind="story"][data-issue-key]').evaluateAll(rows => rows.map(row => row.getAttribute('data-issue-key')));
        await expect(heading(source, 'Priority')).toBeVisible();
        // Priority descending first, Status ascending next, Summary descending last: the second and third criteria only matter for ties.
        await heading(source, 'Priority').click();
        await heading(source, 'Priority').click();
        await heading(source, 'Status').click({ modifiers: ['Shift'] });
        await heading(source, 'Summary').click({ modifiers: ['Shift'] });
        await heading(source, 'Summary').click({ modifiers: ['Shift'] });
        const indicators = page => Promise.all(['Priority', 'Status', 'Summary'].map(name => heading(page, name).innerText().then(text => text.replace(/\s+/g, '').toLowerCase())));
        expect(await indicators(source)).toEqual(['priority1↓', 'status2↑', 'summary3↓']);
        const senderOrder = await keys(source);
        expect(senderOrder.length).toBeGreaterThan(2);
        await expect.poll(() => source.evaluate(() => window.__shareViewProbe?.shareDisabled)).toBe(false);
        await source.getByRole('button', { name: 'Copy view link' }).first().click();
        const url = await source.evaluate(() => window.__viewCopy);
        expect(url).toContain('psort=priority:desc,status:asc,summary:desc');
        expect(url).toContain('status=only');
        await recipient.goto(url, { waitUntil: 'domcontentloaded' });
        await expect.poll(() => applyEvents(recipient).then(events => events.map(event => event.result))).toEqual(['success']);
        await expect(heading(recipient, 'Priority')).toContainText('↓');
        expect(await indicators(recipient)).toEqual(['priority1↓', 'status2↑', 'summary3↓']);
        expect(await keys(recipient)).toEqual(senderOrder);
        // Ties on Priority are broken by Status, then by Summary descending: the two stories of one status come out highest first.
        expect(senderOrder).toEqual(expect.arrayContaining(['ALP-21', 'ALP-22']));
        expect(senderOrder.indexOf('ALP-22')).toBeLessThan(senderOrder.indexOf('ALP-21'));
    } finally {
        await source.close();
        await recipient.close();
    }
});

test('Copy view link keeps the Stories rows and the sort when the filters leave the table empty (#379)', async ({ page }) => {
    await page.addInitScript(() => { window.__viewCopy = null; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async url => { window.__viewCopy = url; } } }); });
    await installLinkFixture(page, { analytics: ANALYTICS_ENABLED, prefs: { showPlanning: true } });
    await page.goto(`${appBaseUrl}/?v=1&mode=planning&group=grp-a&sprint=41&rows=stories&psort=summary:desc&find=zzzznomatch`, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => applyEvents(page).then(events => events.map(event => event.result))).toEqual(['success']);
    await expect(page.locator('tr[data-row-kind="story"][data-issue-key]')).toHaveCount(0);
    await page.getByRole('button', { name: 'Copy view link' }).first().click();
    const url = await page.evaluate(() => window.__viewCopy);
    expect(url).toContain('rows=stories');
    expect(url).toContain('psort=summary:desc');
});

// Planning List is retired (#323, G2 2026-11-06): an old List link opens the table on the rows of its focus and reveals that focus.
test('an old Planning List link with Sprint, Team and Story focus opens Table on Story rows and reveals the Story', async ({ page }) => {
    await installLinkFixture(page, { analytics: ANALYTICS_ENABLED });
    await page.goto(`${appBaseUrl}/?v=1&mode=planning&group=grp-a&sprint=42&teams=team-a1&initiatives=0&sort=status&layout=list&story=ALP-11`, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => applyEvents(page).then(events => events.map(event => event.result)), { timeout: 25000 }).toEqual(['success']);
    await expect(engMode(page, 'Planning')).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('.task-list')).toHaveCount(0);
    await expect(page.locator('[aria-label="Planning review rows"]').getByRole('radio', { name: 'Stories' })).toHaveAttribute('aria-checked', 'true');
    const target = page.locator('tr[data-row-kind="story"][data-issue-key="ALP-11"]');
    await expect(target).toBeInViewport();
    await expect(teamLabel(page)).toHaveText('Alpha One');
    expect(await readPrefs(page)).toMatchObject({ activeGroupId: 'grp-a', selectedSprint: 42, selectedTeams: ['team-a1'], showPlanning: true });
    expect(await page.evaluate(() => window.__shareViewProbe.notice)).toBe(null);
});

test('a source-only Statistics link for another Department loads no Catch Up tasks for any scope', async ({ page }) => {
    const calls = await installLinkFixture(page, { analytics: ANALYTICS_ENABLED });
    await page.goto(`${appBaseUrl}/?v=1&mode=statistics&group=grp-b&sprint=41&stats=projectTrack&from=41&to=41`, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => applyEvents(page).then(events => events.map(event => event.result))).toEqual(['success']);
    await expect(engMode(page, 'Statistics')).toHaveAttribute('aria-checked', 'true');
    await page.waitForLoadState('networkidle');
    expect(taskCalls(calls)).toEqual([]);
    expect(await readPrefs(page)).toMatchObject({ activeGroupId: 'grp-b', selectedSprint: 41, showStats: true, statsView: 'projectTrack', excludedCapacityStartSprintId: '41', excludedCapacityEndSprintId: '41' });
});

test('a link equal to the recipient current view writes nothing new and still completes with one load', async ({ page }) => {
    const calls = await installLinkFixture(page, { analytics: ANALYTICS_ENABLED });
    await page.goto(`${appBaseUrl}/?v=1&mode=catch-up&group=grp-a&sprint=41`, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => applyEvents(page).then(events => events.map(event => event.result))).toEqual(['success']);
    await settled(page, calls);
    expect(taskCalls(calls).filter(call => call.params.groupId === 'grp-a' && call.params.sprint === '41')).toHaveLength(2);
    expect(await readPrefs(page)).toMatchObject({ activeGroupId: 'grp-a', selectedSprint: 41, searchQuery: '', showPlanning: false });
});

const shareState = page => page.evaluate(() => (window.__shareViewProbe ? { disabled: window.__shareViewProbe.shareDisabled, terminal: window.__shareViewProbe.applyTerminal } : null));

test('Share stays disabled while a link applies and is enabled once the view has settled', async ({ page }) => {
    const taskGate = deferred();
    const calls = await installLinkFixture(page, { analytics: ANALYTICS_ENABLED, taskGate });
    await page.goto(`${appBaseUrl}${FULL_LINK}`, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => taskCalls(calls).length).toBeGreaterThan(0);
    expect(await shareState(page)).toEqual({ disabled: true, terminal: false });
    taskGate.resolve();
    await expect.poll(() => applyEvents(page).then(events => events.length)).toBe(1);
    await expect.poll(() => shareState(page)).toEqual({ disabled: false, terminal: true });
});

test('Share is enabled in a source-only Statistics view, which loads no task list and so never hydrates the Team selection', async ({ browser }) => {
    const saved = await browser.newPage();
    const savedCalls = await installLinkFixture(saved, { prefs: { showStats: true, statsView: 'projectTrack', excludedCapacityStartSprintId: '41', excludedCapacityEndSprintId: '41' } });
    await saved.goto(`${appBaseUrl}/`, { waitUntil: 'domcontentloaded' });
    await expect(engMode(saved, 'Statistics')).toHaveAttribute('aria-checked', 'true');
    await expect.poll(() => shareState(saved)).toEqual({ disabled: false, terminal: true });
    expect(taskCalls(savedCalls)).toEqual([]);

    const linked = await browser.newPage();
    const linkedCalls = await installLinkFixture(linked, { analytics: ANALYTICS_ENABLED });
    await linked.goto(`${appBaseUrl}/?v=1&mode=statistics&group=grp-b&sprint=41&stats=projectTrack&from=41&to=41`, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => applyEvents(linked).then(events => events.map(event => event.result))).toEqual(['success']);
    await expect.poll(() => shareState(linked)).toEqual({ disabled: false, terminal: true });
    expect(taskCalls(linkedCalls)).toEqual([]);
    await saved.close();
    await linked.close();
});

// Test-only initial-state probes above preseed the same state written by the real manual controls:
// selectBoardScope -> setBoardStrictScope(scope), and commitSprintSelection's projectTrackRange ->
// excludedCapacityForceRefreshRef.current = true. They change no effect, request or cache implementation.
// AC4: explicit backend cache priming and persisted display-cache seeding, while the existing
// catalog controller still validates its source before either manual navigation or a link can load.
const MATRIX_SOURCE = { backend: 'postgresql', identity: 'sc1:synthetic-share', boardId: '42', browserContextId: 'bc1:synthetic-share' };
const MATRIX_CASES = [
    { name: 'Catch Up', mode: 'catch-up', flags: {}, endpoint: '/api/tasks-with-team-name' },
    { name: 'Planning', mode: 'planning', flags: { showPlanning: true }, endpoint: '/api/tasks-with-team-name' },
    { name: 'ordinary Board', mode: 'board', flags: { showBoard: true }, endpoint: '/api/tasks-with-team-name' },
    ...['component', 'all_work'].map(scope => ({ name: `strict Board ${scope}`, mode: 'board', query: `&scope=${scope}`,
        flags: { showBoard: true }, endpoint: '/api/eng/board', strict: scope })),
    { name: 'task-loading Statistics', mode: 'statistics', flags: { showStats: true, statsView: 'teams' }, endpoint: '/api/tasks-with-team-name' },
    { name: 'Lead Times Created', mode: 'statistics', query: '&stats=cohort', flags: { showStats: true, statsView: 'cohort', cohortMode: 'created' }, endpoint: '/api/stats/epic-cohort', requestModes: [undefined] },
    { name: 'Lead Times Closed', mode: 'statistics', query: `&stats=cohort&lead=closed&from=${quarterLabel(-2)}&to=${quarterLabel(-1)}`,
        flags: { showStats: true, statsView: 'cohort', cohortMode: 'closed', cohortClosedStartQuarter: quarterLabel(-2), cohortClosedEndQuarter: quarterLabel(-1) }, endpoint: '/api/stats/epic-cohort', requestModes: ['closed'] },
    { name: 'Lead Times Last N', mode: 'statistics', query: '&stats=cohort&lead=last_n&n=50', flags: { showStats: true, statsView: 'cohort', cohortMode: 'last_n', cohortLastN: 50 }, endpoint: '/api/stats/epic-cohort', requestModes: ['last_n'] },
    // The recipient already sits in Lead Times Closed on another Department and Sprint: the link must not let that saved view read first.
    { name: 'Lead Times Last N over a saved Closed view', mode: 'statistics', configDelayMs: 140, query: '&stats=cohort&lead=last_n&n=50',
        recipientPrefs: { showStats: true, statsView: 'cohort', cohortMode: 'closed', cohortClosedStartQuarter: quarterLabel(-2), cohortClosedEndQuarter: quarterLabel(-1) },
        flags: { showStats: true, statsView: 'cohort', cohortMode: 'last_n', cohortLastN: 50 }, endpoint: '/api/stats/epic-cohort', requestModes: ['last_n'] },
    { name: 'source-only Statistics Project Track', mode: 'statistics', query: '&stats=projectTrack&from=42&to=42',
        flags: { showStats: true, statsView: 'projectTrack', excludedCapacityStartSprintId: '42', excludedCapacityEndSprintId: '42' }, endpoint: '/api/stats/excluded-capacity-source', sourceOnly: true },
];
const normalizedBody = body => {
    if (Array.isArray(body)) return body.map(normalizedBody).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    if (body && typeof body === 'object') return Object.fromEntries(Object.keys(body).sort().map(key => [key, normalizedBody(body[key])]));
    return body;
};
const scopedPostBodies = calls => calls.filter(call => call.method === 'POST' && call.pathname !== '/api/performance/loads')
    .map(call => `${call.pathname} ${JSON.stringify(normalizedBody(call.body ? JSON.parse(call.body) : null))}`).sort();

async function matrixRun(browser, scenario, { linked = false, backendCache = new Map(), sprintCatalog } = {}) {
    const page = await browser.newPage();
    const manualPrefs = { ...MANUAL_SCOPE_B42, ...scenario.flags };
    // Match the raw session state the real selectBoardScope/commitSprintSelection controls write;
    // it has no persisted preference key. Only the initial value changes in the synthetic bundle.
    const calls = await installLinkFixture(page, { matrix: true, backendCache, analytics: ANALYTICS_ENABLED, configDelayMs: scenario.configDelayMs,
        ...(linked ? {} : MANUAL_DEPARTMENT_B), strictScope: linked ? '' : scenario.strict || '', statsRefresh: !linked && Boolean(scenario.sourceOnly),
        prefs: { ...(linked ? { selectedSprint: 40, sprintName: 'Sprint 40', ...scenario.recipientPrefs } : manualPrefs), ...(sprintCatalog ? { sprintCatalog } : {}) },
    });
    await page.goto(`${appBaseUrl}${linked ? `/?v=1&mode=${scenario.mode}&group=grp-b&sprint=42${scenario.query || ''}` : '/'}`, { waitUntil: 'domcontentloaded' });
    if (linked) await expect.poll(() => applyEvents(page).then(events => events.map(event => event.result))).toEqual(['success']);
    await expect(engMode(page, scenario.mode === 'catch-up' ? 'Catch Up' : scenario.mode === 'statistics' ? 'Statistics' : scenario.mode === 'board' ? 'Board' : 'Planning')).toHaveAttribute('aria-checked', 'true');
    await expect.poll(() => calls.some(call => call.pathname === scenario.endpoint && call.completed)).toBe(true);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(500);
    return { page, calls, linked };
}

for (const scenario of MATRIX_CASES) {
    for (const cache of ['cold', 'warm']) {
        test(`AC4 ${scenario.name} ${cache}: link and manual API request multisets match`, async ({ browser }) => {
            const backendCache = new Map();
            let sprintCatalog;
            if (cache === 'warm') {
                const primed = await matrixRun(browser, scenario, { backendCache });
                sprintCatalog = (await readPrefs(primed.page)).sprintCatalog;
                expect(sprintCatalog).toMatchObject({ version: 2, identity: MATRIX_SOURCE.identity, catalogVersion: '33333333-3333-4333-8333-333333333333' });
                expect(sprintCatalog.validatedAt).toBeTruthy();
                await primed.page.close();
            }
            // Identical warmed snapshots; neither measured run can warm the other.
            const link = await matrixRun(browser, scenario, { linked: true, backendCache: new Map(backendCache), sprintCatalog });
            const manual = await matrixRun(browser, scenario, { backendCache: new Map(backendCache), sprintCatalog });
            for (const run of [link, manual]) {
                expect(mutatingCalls(run.calls)).toEqual([]);
                expect(run.calls.filter(call => call.params.groupId === 'grp-a' || call.params.departmentId === 'grp-a'
                    || call.params.sprint === '40' || call.params.sprintId === '40' || call.pathname.includes('/sprints/40/'))).toEqual([]);
                for (const call of run.calls) {
                    if (call.params.sprint) expect(call.params.sprint).toBe('42');
                    if (call.params.sprintId) expect(call.params.sprintId).toBe('42');
                    if (call.params.teamIds) expect(call.params.teamIds.split(',').every(id => ['team-b1', 'team-b2'].includes(id))).toBe(true);
                }
                const scoped = run.calls.filter(call => call.pathname === scenario.endpoint);
                expect(scoped.every(call => call.cacheHit === (cache === 'warm' && !call.cacheBypassed)), JSON.stringify(scoped.map(({ body, cacheHit }) => ({ body, cacheHit })))).toBe(true);
                // Warm source-only initial navigation deliberately bypasses its data cache on both paths.
                // The warmed catalog is still consumed and validated; never relabel a forced source miss as a hit.
                const catalog = run.calls.find(call => call.pathname === '/api/sprints');
                expect(catalog.cacheHit).toBe(cache === 'warm');
                expect((await readPrefs(run.page)).sprintCatalog.identity).toBe(MATRIX_SOURCE.identity);
                expect(await readPrefs(run.page)).toMatchObject({ activeGroupId: 'grp-b', selectedSprint: 42, ...scenario.flags });
                if (scenario.strict) {
                    expect(scoped).toHaveLength(1);
                    expect(scoped[0].params).toMatchObject({ departmentId: 'grp-b', scope: scenario.strict });
                    expect(scoped[0].params.sprintId).toBeUndefined();
                    expect(taskCalls(run.calls)).toEqual([]);
                    await expect(run.page.locator('.eng-board')).toHaveCount(1);
                } else if (scenario.sourceOnly) {
                    expect(taskCalls(run.calls)).toEqual([]);
                    expect(scoped.every(call => call.cacheBypassed && !call.cacheHit)).toBe(true);
                    expect(scoped.map(call => JSON.parse(call.body))).toEqual([{ sprintIds: ['42'], teamIds: ['team-b1', 'team-b2'], groupId: 'grp-b', refresh: true }]);
                    await expect(run.page.getByText('Excluded capacity fetch failed', { exact: false })).toHaveCount(0);
                } else {
                    expect(taskCalls(run.calls).every(call => call.params.groupId === 'grp-b' && call.params.sprint === '42')).toBe(true);
                }
                // Lead Times: exactly one read, in the link's mode, scoped to the link's Department Teams (never the recipient's saved view).
                if (scenario.requestModes) {
                    const bodies = scoped.map(call => JSON.parse(call.body));
                    expect(bodies.map(body => body.mode)).toEqual(scenario.requestModes);
                    expect(bodies.every(body => body.teamIds.every(id => ['team-b1', 'team-b2'].includes(id)))).toBe(true);
                }
                for (const call of run.calls.filter(call => call.pathname === '/api/dependencies')) {
                    expect(JSON.parse(call.body).keys.every(key => key.startsWith('BET-'))).toBe(true);
                }
                if (scenario.mode === 'planning') {
                    expect(reviewCalls(run.calls)).toHaveLength(1);
                    // The link applies its Department before the review read, so the one review GET is scoped to the link group.
                    expect(reviewCalls(run.calls)[0].params.groupId).toBe('grp-b');
                    const values = run.calls.filter(call => call.pathname === '/api/eng/sprints/42/review/values/read');
                    expect(values.length).toBeGreaterThan(0);
                    expect(values.every(call => JSON.parse(call.body).issueIds.every(id => id === '9200' || id.startsWith('BET-')))).toBe(true);
                }
            }
            expect(apiSignatures(link.calls)).toEqual(apiSignatures(manual.calls));
            expect(scopedPostBodies(link.calls)).toEqual(scopedPostBodies(manual.calls));
            await link.page.close();
            await manual.page.close();
        });
    }
}

test('AC4 request normalization preserves duplicate query names and aborted request entries', () => {
    const call = { method: 'GET', pathname: '/api/synthetic-read', url: `${appBaseUrl}/api/synthetic-read?team=one&team=two&sprint=42`, aborted: true };
    expect(apiSignatures([call, call])).toEqual(['GET /api/synthetic-read?sprint&team&team aborted', 'GET /api/synthetic-read?sprint&team&team aborted']);
});

test('AC4 logger counts two real aborted requests to the same URL separately', async ({ page }) => {
    const calls = await installLinkFixture(page);
    await page.goto(`${appBaseUrl}/`, { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle');
    await page.route('**/api/synthetic-read?*', route => route.abort());
    await page.evaluate(async () => {
        const url = '/api/synthetic-read?team=one&team=two&sprint=42';
        await Promise.all([fetch(url).catch(() => {}), fetch(url).catch(() => {})]);
    });
    const aborted = () => calls.filter(call => call.pathname === '/api/synthetic-read');
    await expect.poll(() => aborted().filter(call => call.aborted).length).toBe(2);
    expect(apiSignatures(aborted())).toEqual(['GET /api/synthetic-read?sprint&team&team aborted', 'GET /api/synthetic-read?sprint&team&team aborted']);
});


for (const [name, prefs, firstRun] of [
    ['Catch Up', {}], ['Planning Table', { showPlanning: true }], ['Catch Up on first visit', {}, true],
]) {
    test(`an explicit Epic copy opens and reveals the same Epic in ${name}`, async ({ browser }) => {
        const source = await browser.newPage();
        const recipient = await browser.newPage();
        try {
            await source.addInitScript(() => { window.__explicitCopy = null; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async url => { window.__explicitCopy = url; } } }); });
            await installLinkFixture(source, { analytics: ANALYTICS_ENABLED, prefs });
            await source.goto(appBaseUrl, { waitUntil: 'domcontentloaded' });
            await expect.poll(() => source.evaluate(() => window.__shareViewProbe?.shareDisabled)).toBe(false);
            const action = source.getByRole('button', { name: 'Copy link to Epic ALP-100', exact: true });
            await action.scrollIntoViewIfNeeded(); await action.focus(); await action.click();
            const url = await source.evaluate(() => window.__explicitCopy);
            expect(url).toContain('&epic=ALP-100');
            const copies = await applyEvents(source);
            expect(copies).toHaveLength(1);
            expect(copies[0]).toMatchObject({ trigger: 'userevent', event_type: 'event', event_name: 'share_view_action', feature_name: 'share_view', workflow_action: 'copy_link', result: 'success', source_surface: prefs.showPlanning ? 'planning' : 'catch_up' });
            expect(JSON.stringify(await analyticsEvents(source))).not.toContain('ALP-100');
            if (firstRun) {
                await firstVisit(recipient, url);
            } else {
                await installLinkFixture(recipient, { analytics: ANALYTICS_ENABLED });
                await recipient.goto(url, { waitUntil: 'domcontentloaded' });
            }
            await expect.poll(() => applyEvents(recipient).then(events => events.map(event => event.result))).toEqual(['success']);
            const target = prefs.showPlanning ? recipient.locator('tr[data-row-kind="epic"][data-issue-key="ALP-100"]') : recipient.locator('.epic-block[data-epic-key="ALP-100"]');
            await expect(target).toBeInViewport();
            await expect(recipient.getByRole('dialog')).toHaveCount(0);
            expect(await recipient.evaluate(() => window.__shareViewProbe.notice)).toBe(null);
        } finally { await source.close(); await recipient.close(); }
    });
}

// A Lead Times link carries only the mode the sender is in; the recipient lands in that mode with that selection.
const LEAD_TIMES_SENDER = { showStats: true, statsView: 'cohort', cohortStartQuarter: quarterLabel(-1), cohortEndQuarter: quarterLabel(-1), cohortClosedStartQuarter: quarterLabel(-3), cohortClosedEndQuarter: quarterLabel(-2), cohortLastN: 60 };
for (const [name, mode, carried, absent, landed] of [
    ['Created', 'created', [`from=${quarterLabel(-1)}`, `to=${quarterLabel(-1)}`], ['lead=', 'n='], { cohortMode: 'created', cohortStartQuarter: quarterLabel(-1), cohortEndQuarter: quarterLabel(-1) }],
    ['Closed', 'closed', ['lead=closed', `from=${quarterLabel(-3)}`, `to=${quarterLabel(-2)}`], ['n='], { cohortMode: 'closed', cohortClosedStartQuarter: quarterLabel(-3), cohortClosedEndQuarter: quarterLabel(-2), cohortStartQuarter: quarterLabel(0) }],
    ['Last N', 'last_n', ['lead=last_n', 'n=60'], ['from=', 'to='], { cohortMode: 'last_n', cohortLastN: 60, cohortClosedStartQuarter: quarterLabel(0) }],
]) {
    test(`a Lead Times ${name} link copied by the sender opens in that mode for the recipient`, async ({ browser }) => {
        const source = await browser.newPage();
        const recipient = await browser.newPage();
        try {
            await installLinkFixture(source, { analytics: ANALYTICS_ENABLED, prefs: { ...LEAD_TIMES_SENDER, cohortMode: mode } });
            await source.goto(appBaseUrl, { waitUntil: 'domcontentloaded' });
            await expect.poll(() => source.evaluate(() => window.__shareViewProbe?.shareDisabled)).toBe(false);
            const { ok, url } = await source.evaluate(() => window.__shareViewProbe.captureShareUrl());
            expect(ok).toBe(true);
            const query = new URL(url).search;
            carried.forEach(part => expect(query).toContain(part));
            absent.forEach(part => expect(query).not.toContain(part));
            await installLinkFixture(recipient, { analytics: ANALYTICS_ENABLED, prefs: { cohortMode: mode === 'closed' ? 'last_n' : 'closed', cohortLastN: 30 } });
            await recipient.goto(url, { waitUntil: 'domcontentloaded' });
            await expect.poll(() => applyEvents(recipient).then(events => events.map(event => event.result))).toEqual(['success']);
            await expect(engMode(recipient, 'Statistics')).toHaveAttribute('aria-checked', 'true');
            expect(await readPrefs(recipient)).toMatchObject({ statsView: 'cohort', ...landed });
            expect(await recipient.evaluate(() => window.__shareViewProbe.notice)).toBe(null);
        } finally { await source.close(); await recipient.close(); }
    });
}

// Lead Times filters ride in the link. The Epics hold both Projects, so the one the link names must still be chosen once they have loaded.
const cohortEpic = (key, projectKey, status = 'Done') => ({ key, projectKey, createdDate: '2026-01-10', terminalDate: '2026-02-10', status, jiraStatus: status, leadTimeDays: 30 });
const LEAD_TIMES_EPICS = [cohortEpic('PRA-1', 'PROJ_A'), cohortEpic('PRA-2', 'PROJ_A', 'Killed'), cohortEpic('PRB-1', 'PROJ_B')];
const leadTimesControls = page => page.locator('.cohort-controls');
const projectSelect = page => leadTimesControls(page).getByRole('combobox', { name: 'Project', exact: true });

test('a Lead Times link carries Project, Exclude boxes, status chips and Group By, and the Project survives the first load', async ({ browser }) => {
    const source = await browser.newPage();
    const recipient = await browser.newPage();
    try {
        await installLinkFixture(source, { analytics: ANALYTICS_ENABLED, prefs: {
            ...LEAD_TIMES_SENDER, cohortMode: 'closed', cohortProjectFilter: 'PROJ_A', cohortExcludeAdHoc: true, cohortExcludeCapacity: false,
            cohortStatusToggles: { done: true, open: true, killed: true, incomplete: false, postponed: false }, cohortGroupBy: 'month',
        } });
        await source.goto(appBaseUrl, { waitUntil: 'domcontentloaded' });
        await expect.poll(() => source.evaluate(() => window.__shareViewProbe?.shareDisabled)).toBe(false);
        const { ok, url } = await source.evaluate(() => window.__shareViewProbe.captureShareUrl());
        expect(ok).toBe(true);
        const query = new URL(url).search;
        ['lproject=PROJ_A', 'lexclude=adhoc', 'lstatus=done,killed', 'lgroupby=month'].forEach(part => expect(query).toContain(part));
        await installLinkFixture(recipient, { analytics: ANALYTICS_ENABLED, cohortIssues: LEAD_TIMES_EPICS, prefs: {
            cohortProjectFilter: 'PROJ_B', cohortExcludeAdHoc: false, cohortExcludeCapacity: true, cohortGroupBy: 'quarter',
            cohortStatusToggles: { done: false, open: true, killed: false, incomplete: true, postponed: false },
        } });
        await recipient.goto(url, { waitUntil: 'domcontentloaded' });
        await expect.poll(() => applyEvents(recipient).then(events => events.map(event => event.result))).toEqual(['success']);
        await expect(projectSelect(recipient)).toHaveValue('PROJ_A');
        await expect(leadTimesControls(recipient).getByRole('checkbox', { name: 'Exclude Ad Hoc' })).toBeChecked();
        await expect(leadTimesControls(recipient).getByRole('checkbox', { name: 'Exclude Excluded Capacity' })).not.toBeChecked();
        await expect(recipient.locator('.cohort-status-actions .stats-toggle.active')).toHaveText(['Done', 'Killed']);
        await expect(leadTimesControls(recipient).getByRole('radio', { name: 'Month' })).toHaveAttribute('aria-checked', 'true');
        expect(await readPrefs(recipient)).toMatchObject({
            cohortMode: 'closed', cohortProjectFilter: 'PROJ_A', cohortExcludeAdHoc: true, cohortExcludeCapacity: false, cohortGroupBy: 'month',
            cohortStatusToggles: { done: true, open: true, killed: true, incomplete: false, postponed: false },
        });
        expect(await recipient.evaluate(() => window.__shareViewProbe.notice)).toBe(null);
    } finally { await source.close(); await recipient.close(); }
});

test('a Lead Times link without filters opens the starting filters, not the recipient\'s saved ones', async ({ page }) => {
    await installLinkFixture(page, { analytics: ANALYTICS_ENABLED, cohortIssues: [cohortEpic('PRB-1', 'PROJ_B')], prefs: {
        cohortProjectFilter: 'PROJ_B', cohortExcludeAdHoc: true, cohortExcludeCapacity: false, cohortGroupBy: 'month',
        cohortStatusToggles: { done: false, open: false, killed: true, incomplete: true, postponed: true },
    } });
    await page.goto(`${appBaseUrl}/?v=1&mode=statistics&group=grp-a&sprint=41&stats=cohort&lead=last_n&n=30`, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => applyEvents(page).then(events => events.map(event => event.result))).toEqual(['success']);
    await expect(projectSelect(page)).toHaveValue('all');
    await expect(leadTimesControls(page).getByRole('checkbox', { name: 'Exclude Ad Hoc' })).not.toBeChecked();
    await expect(leadTimesControls(page).getByRole('checkbox', { name: 'Exclude Excluded Capacity' })).toBeChecked();
    await expect(page.locator('.cohort-status-actions .stats-toggle.active')).toHaveText(['Done']);
    expect(await readPrefs(page)).toMatchObject({ cohortGroupBy: 'quarter', cohortStatusToggles: { done: true, open: true, killed: false, incomplete: false, postponed: false } });
});

test('a Lead Times link naming a Project the Epics do not have falls back to All Projects without a notice', async ({ page }) => {
    await installLinkFixture(page, { analytics: ANALYTICS_ENABLED, cohortIssues: [cohortEpic('PRB-1', 'PROJ_B')] });
    await page.goto(`${appBaseUrl}/?v=1&mode=statistics&group=grp-a&sprint=41&stats=cohort&lead=last_n&n=30&lproject=PROJ_A`, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => applyEvents(page).then(events => events.map(event => event.result))).toEqual(['success']);
    await expect(projectSelect(page)).toHaveValue('all');
    expect(await page.evaluate(() => window.__shareViewProbe.notice)).toBe(null);
});

// Real dashboard cold-focus regression. Only synthetic API members are held; the controller/reveal run unchanged.
async function coldFocus(page, { alerts = null, epmEnabled } = {}) {
    const missing = deferred();
    const tasks = deferred();
    const calls = await installLinkFixture(page, { analytics: ANALYTICS_ENABLED, taskGate: tasks, coldAlerts: { missing, alerts }, epmEnabled });
    await page.addInitScript(() => {
        if (window.__coldScrolls) return;
        const scrollTo = window.scrollTo.bind(window);
        window.__coldScrolls = [];
        window.__coldHighlights = [];
        document.addEventListener('animationstart', event => {
            if (event.animationName === 'shareViewReveal' && event.target.matches?.('.epic-block[data-epic-key="ALP-100"]')) window.__coldHighlights.push(performance.now());
        }, true);
        window.scrollTo = (...args) => { window.__coldScrolls.push(args); return scrollTo(...args); };
    });
    await page.goto(`${appBaseUrl}/?v=1&mode=catch-up&group=grp-a&sprint=41&epic=ALP-100`, { waitUntil: 'domcontentloaded' });
    await page.addStyleTag({ content: '.epic-block { margin-top: 1200px !important; } body { padding-bottom: 1200px !important; }' });
    tasks.resolve();
    const target = page.locator('.epic-block[data-epic-key="ALP-100"]');
    await expect(target).toBeVisible();
    return { missing, alerts, calls, target };
}
async function coldLanding(page) {
    return page.evaluate(() => {
        const target = document.querySelector('.epic-block[data-epic-key="ALP-100"]');
        const filter = document.querySelector('.filterbar-wrap');
        const bottom = filter?.getBoundingClientRect().bottom || 0;
        return { top: target.getBoundingClientRect().top, bottom, scrollY: scrollY, scrolls: window.__coldScrolls.length };
    });
}
async function expectColdLanding(page) {
    await expect.poll(async () => { const value = await coldLanding(page); return Math.abs(value.top - value.bottom - 12); }).toBeLessThanOrEqual(1);
}

// Run every 50 ms controller tick and animation frame through the unchanged 20 s
// cleanup window. Record the actual analytics emission on the same virtual clock,
// so an early finish still fails the original elapsed-time assertion.
async function runColdFocusCleanupWindow(page) {
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 100);
    const reachedAt = await page.evaluate(() => {
        window.__coldApplyFinishedAt = null;
        const push = window.dataLayer.push;
        window.dataLayer.push = function (...entries) {
            if (entries.some(entry => entry?.event_name === 'share_view_action')) window.__coldApplyFinishedAt = performance.now();
            return push.apply(this, entries);
        };
        return performance.now();
    });
    expect(await applyEvents(page), 'the held alert keeps cleanup pending before the clock advances').toEqual([]);
    await page.clock.runFor(20000);
    await page.clock.resume();
    await expect.poll(() => applyEvents(page).then(events => events.map(event => event.result))).toEqual(['success']);
    const endedAt = await page.evaluate(() => window.__coldApplyFinishedAt);
    expect(endedAt, 'the completion event was observed during the cleanup window').not.toBeNull();
    return { reachedAt, endedAt };
}

test('cold issue focus starts before unrelated alerts and aligns each partial result once', async ({ page }, testInfo) => {
    const alerts = deferred();
    const { missing, calls } = await coldFocus(page, { alerts });
    // Before the correction this remains at the top for the whole pre-start Stage D budget.
    await expect.poll(() => page.evaluate(() => scrollY), { timeout: 3000 }).toBeGreaterThan(500);
    await expect.poll(() => page.evaluate(() => window.__coldHighlights.length)).toBe(1);
    await expectColdLanding(page);
    expect(await applyEvents(page)).toEqual([]);
    const prefs = await readPrefs(page);
    const initial = await coldLanding(page);
    alerts.resolve();
    await expect.poll(() => calls.filter(call => call.params.purpose === 'alerts' && call.completed).length).toBe(2);
    await expectColdLanding(page);
    await expect.poll(async () => (await coldLanding(page)).scrollY).toBeGreaterThan(initial.scrollY + 20);
    const partial = await coldLanding(page);
    missing.resolve();
    await expect.poll(() => applyEvents(page).then(events => events.map(event => event.result))).toEqual(['success']);
    await expectColdLanding(page);
    expect((await coldLanding(page)).scrollY).toBeGreaterThan(partial.scrollY + 20);
    expect(await page.evaluate(() => window.__coldHighlights.length)).toBe(1);
    expect(await readPrefs(page)).toEqual(prefs);
    expect(mutatingCalls(calls)).toEqual([]);
    await page.screenshot({ path: path.join(repoRoot, 'tmp/share-view-tasks/cold-focus-after-' + testInfo.project.name + '.png') });
});


test('cold focus reached before the running bound succeeds and never scrolls after cleanup', async ({ page }) => {
    test.setTimeout(35000);
    await page.clock.install();
    const { missing, calls } = await coldFocus(page);
    await expect.poll(() => page.evaluate(() => scrollY), { timeout: 3000 }).toBeGreaterThan(500);
    await expectColdLanding(page);
    const { reachedAt, endedAt } = await runColdFocusCleanupWindow(page);
    expect(endedAt - reachedAt).toBeLessThan(21000);
    expect(endedAt - reachedAt).toBeGreaterThan(17000);
    expect(await page.evaluate(() => window.__shareViewProbe.notice)).toBe(null);
    const scrolls = (await coldLanding(page)).scrolls;
    missing.resolve();
    await expect.poll(() => calls.filter(call => call.pathname === '/api/missing-info' && call.completed).length).toBe(1);
    await page.waitForTimeout(600);
    expect((await coldLanding(page)).scrolls).toBe(scrolls);
    expect((await applyEvents(page)).map(event => event.result)).toEqual(['success']);
});

for (const interruption of ['wheel', 'pointer', 'key', 'sprint', 'group', 'mode', 'surface', 'recovery', 'auth']) {
    test(`cold alignment stops on trusted input or a changed scope (${interruption})`, async ({ page }) => {
        // A surface departure needs an available destination; unavailable EPM is restored to ENG by the App.
        const epmEnabled = interruption === 'surface' ? true : undefined;
        const { missing, calls } = await coldFocus(page, { epmEnabled });
        await expect.poll(() => page.evaluate(() => scrollY), { timeout: 3000 }).toBeGreaterThan(500);
        await expectColdLanding(page);
        await expect.poll(() => calls.some(call => call.pathname === '/api/missing-info')).toBe(true);
        const readAppliedState = () => page.evaluate(() => {
            const { selectedView, activeEngMode, activeGroupId, selectedSprint, selectedTeams, searchQuery, engEpicSort } = window.__shareViewOptions;
            return { selectedView, activeEngMode, activeGroupId, selectedSprint, selectedTeams, searchQuery, engEpicSort };
        });
        const applied = await readAppliedState();
        expect(await shareState(page)).toMatchObject({ terminal: false });
        if (interruption === 'surface') await expect(page.getByRole('radiogroup', { name: 'Dashboard view' }).getByRole('radio', { name: 'EPM', exact: true })).toHaveAttribute('aria-checked', 'false');
        if (interruption === 'wheel') { await page.mouse.move(900, 600); await page.mouse.wheel(0, 400); }
        else if (interruption === 'pointer') await page.mouse.click(1000, 600);
        else if (interruption === 'key') await page.keyboard.press('ArrowDown');
        else await page.evaluate(kind => {
            const o = window.__shareViewOptions;
            if (kind === 'sprint') o.commitSprintSelection({ id: 42, name: 'Sprint 42' });
            if (kind === 'group') o.setActiveGroupId('grp-b');
            if (kind === 'mode') o.setShowPlanning(true);
            if (kind === 'surface') o.setSelectedView('epm');
            if (kind === 'recovery') o.pendingConnectionRecoveryRef.current = { scope: 'synthetic-other' };
            if (kind === 'auth') {
                window.__JEP_AUTH_REQUIRED__ = { locked: true, loginUrl: '/login?reason=session_expired' };
                window.dispatchEvent(new CustomEvent('jep:authentication-required', { detail: window.__JEP_AUTH_REQUIRED__ }));
            }
        }, interruption);
        if (interruption === 'surface') await expect(page.getByRole('radiogroup', { name: 'Dashboard view' }).getByRole('radio', { name: 'EPM', exact: true })).toHaveAttribute('aria-checked', 'true');
        await expect.poll(() => shareState(page).then(value => value?.terminal)).toBe(true);
        const expected = { ...applied,
            ...(interruption === 'sprint' ? { selectedSprint: 42 } : {}),
            ...(interruption === 'group' ? { activeGroupId: 'grp-b' } : {}),
            ...(interruption === 'mode' ? { activeEngMode: 'planning' } : {}),
            ...(interruption === 'surface' ? { selectedView: 'epm' } : {}),
        };
        expect(await readAppliedState()).toEqual(expected);
        const prefs = await readPrefs(page);
        await page.waitForTimeout(100);
        const scrolls = await page.evaluate(() => window.__coldScrolls.length);
        missing.resolve();
        await expect.poll(() => calls.some(call => call.pathname === '/api/missing-info' && call.completed)).toBe(true);
        await page.waitForTimeout(600);
        expect(await page.evaluate(() => window.__coldScrolls.length), interruption).toBe(scrolls);
        expect(await shareState(page)).toMatchObject({ terminal: true });
        expect(await readAppliedState()).toEqual(expected);
        expect(await readPrefs(page)).toEqual(prefs);
        expect(mutatingCalls(calls), interruption).toEqual([]);
        expect((await applyEvents(page)).map(event => event.result)).toEqual([interruption === 'auth' ? 'rejected' : 'success']);
        if (interruption === 'auth') {
            expect(await page.evaluate(() => window.__JEP_AUTH_REQUIRED__.locked)).toBe(true);
        }
    });
}

test('cold content beyond cleanup records native anchoring without scripted correction', async ({ page }, testInfo) => {
    test.setTimeout(35000);
    await page.clock.install();
    const { missing, calls } = await coldFocus(page);
    await expect.poll(() => page.evaluate(() => scrollY), { timeout: 3000 }).toBeGreaterThan(500);
    await expectColdLanding(page);
    await runColdFocusCleanupWindow(page);
    await expectColdLanding(page);
    const before = await coldLanding(page);
    missing.resolve();
    await expect.poll(() => calls.filter(call => call.pathname === '/api/missing-info' && call.completed).length).toBe(1);
    await page.waitForTimeout(700);
    const after = await coldLanding(page);
    expect(after.scrolls).toBe(before.scrolls);
    await testInfo.attach('native anchoring beyond bounded cleanup', { body: JSON.stringify({ browser: testInfo.project.name, before, after, displacement: after.top - before.top }), contentType: 'application/json' });
    fs.writeFileSync(path.join(repoRoot, 'tmp/share-view-tasks/cold-focus-native-' + testInfo.project.name + '.json'), JSON.stringify({ before, after, displacement: after.top - before.top }));
});
