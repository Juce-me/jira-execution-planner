// Shared #311 My Team browser fixture: the built-from-source dashboard bundle against a stubbed API (synthetic data only).
// Every /api request is recorded with its query so specs can count My Team, task, readiness and planned-number reads.
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('./fixture_bundles');
const { installDashboardShell } = require('./epm_view_fixture');

const repoRoot = path.join(__dirname, '..', '..');
const appBaseUrl = process.env.JEP_TEST_BASE_URL || 'http://127.0.0.1:5050';
const dashboardHtml = fs.readFileSync(path.join(repoRoot, 'jira-dashboard.html'), 'utf8');
const PREFS_KEY = 'jira_dashboard_ui_prefs_v1';
const AUTH_RESUME_KEY = 'jira_dashboard_auth_resume_v1';
const REMEMBERED_KEY = 'jira_dashboard_my_team_v1';
let dashboardJs = null;

async function buildDashboardBundle() {
    if (dashboardJs) return dashboardJs;
    dashboardJs = (await esbuild.build({
        entryPoints: [path.join(repoRoot, 'frontend', 'src', 'dashboard.jsx')],
        bundle: true, write: false, format: 'iife', loader: { '.css': 'empty' },
        define: { 'process.env.NODE_ENV': '"test"' },
    })).outputFiles[0].text;
    return dashboardJs;
}

const SPRINTS = [
    { id: 41, name: '2026Q4', state: 'active', startDate: '2026-10-01' },
    { id: 40, name: '2026Q3', state: 'closed', startDate: '2026-07-01' },
];
const GROUPS = [
    { id: 'grp-a', name: 'Department One', teamIds: ['team-a1', 'team-a2', 'team-a3'] },
    { id: 'grp-b', name: 'Department Two', teamIds: ['team-b1'] },
];
const CATALOG = { 'team-a1': { id: 'team-a1', name: 'Team Beta' }, 'team-a2': { id: 'team-a2', name: 'Team Alpha' }, 'team-b1': { id: 'team-b1', name: 'Team Gamma' } };

// A complete `teams` body for a group: every Team resolved by name except the ids in `unresolved`.
function teamsBody({ teamIds, names = {}, roles = {}, unresolved = [], joinEligibleIds = [], scenarioUncounted = [], ...over }) {
    return {
        status: 'ok', enabled: true, capacityMutationEnabled: false, capacityProjectVisible: true, sprintState: 'current', sprintStateReason: null, capacityState: 'ok',
        capacityConfigReason: null, activeSprint: '2026Q4', rolesComplete: true, rolesReason: null, ticketsComplete: true, truncated: false,
        teams: teamIds.map((id) => ({
            catalogTeamId: id, teamName: unresolved.includes(id) ? null : (names[id] || CATALOG[id]?.name || 'Team Omega'),
            nameResolved: !unresolved.includes(id), role: roles[id] || null, state: 'ok', joinEligible: joinEligibleIds.includes(id), joinRefusal: null,
            scenarioSizeCounted: !scenarioUncounted.includes(id), candidates: [],
        })),
        ...over,
    };
}

// A `roster` body shaped like the route's: the lead (reporter), the delivery owner (assignee) and the watchers merged into one
// `people` list by account id with their roles, sorted by name (backend `_roster_people`). Synthetic people only.
const rosterPerson = (id, name) => ({ accountId: `acc-${id}`, displayName: name, avatarUrl: null });
const ROSTER_LEAD = rosterPerson('a', 'Person A');
const ROSTER_OWNER = rosterPerson('b', 'Person B');
const rosterMembers = (count) => Array.from({ length: count }, (_, index) => rosterPerson(String.fromCharCode(99 + index), `Person ${String.fromCharCode(67 + index)}`));
function rosterBody({ rosterStatus = 'ok', lead = ROSTER_LEAD, deliveryOwner = ROSTER_OWNER, watchers = rosterMembers(3), watcherCount, ticketKey = 'TKT-101',
    candidates, sprint = '2026Q4', viewerAccountId = 'acc-viewer', candidatesReason = null, capacity = 10, joinEligible = false } = {}) {
    const people = new Map();
    const add = (person, role) => {
        if (!person) return;
        const entry = people.get(person.accountId) || { ...person, roles: [] };
        if (!entry.roles.includes(role)) entry.roles.push(role);
        people.set(person.accountId, entry);
    };
    add(lead, 'team_lead');
    add(deliveryOwner, 'delivery_owner');
    watchers.forEach((watcher) => add(watcher, 'member'));
    const unavailable = rosterStatus === 'unavailable' || rosterStatus === 'candidates_unavailable';
    const hasTicket = !['candidates_unavailable', 'missing_ticket', 'duplicate'].includes(rosterStatus);
    return {
        status: unavailable ? 'unavailable' : 'ok', rosterStatus, candidatesReason, joinEligible, joinRefusal: null,
        ticketKey: hasTicket ? ticketKey : null, candidates: candidates || (hasTicket ? [{ ticketKey, capacity }] : []), sprint,
        capacity: hasTicket ? capacity : null, lead: hasTicket ? lead : null, deliveryOwner: hasTicket ? deliveryOwner : null,
        people: hasTicket ? [...people.values()].sort((a, b) => (a.displayName || '').toLowerCase().localeCompare((b.displayName || '').toLowerCase()) || a.accountId.localeCompare(b.accountId)) : [],
        watcherCount: hasTicket ? (watcherCount ?? watchers.length) : null, viewerAccountId,
    };
}

function worklogsBody(url, roster, tickets = [], issues = [], generation = 1, now = Date.now()) {
    const eligibleAccountIds = roster.people.filter(person => person.roles.some(role => role === 'team_lead' || role === 'member'))
        .map(person => person.accountId);
    const memberSeconds = Object.fromEntries(eligibleAccountIds.map(id => [id, 0]));
    for (const ticket of issues) for (const { accountId, seconds } of ticket.authors) memberSeconds[accountId] += seconds;
    return {
        version: 2, scopeDigest: 'test', scanGeneration: generation, step: 1, scanState: 'complete',
        continuation: null, rosterTicket: roster.ticketKey, viewerAccountId: roster.viewerAccountId,
        teamId: url.searchParams.get('team'), sprintId: Number(url.searchParams.get('sprintId')), eligibleAccountIds,
        inRoster: eligibleAccountIds.includes(roster.viewerAccountId), writeContext: null,
        startDate: '2026-10-01T00:00:00Z', endDate: '2027-01-01T00:00:00Z',
        snapshot: {
            complete: true, generation, startedAt: new Date(now - 1000).toISOString(),
            checkedAt: new Date(now).toISOString(), expiresAt: new Date(now + 300000).toISOString(),
            verifiedIssues: tickets.map(({ key, id }) => ({ key, issueId: id })), issues, memberSeconds,
            teamSeconds: Object.values(memberSeconds).reduce((sum, seconds) => sum + seconds, 0),
        },
    };
}

// Task 4: a cohort body with the additive completeness `meta`, and stored-number bodies shaped like the routes'.
const tasksBody = ({ issues = [], meta = { capped: false, complete: true, epicsInScopeComplete: true } } = {}) => ({ issues, epics: {}, epicsInScope: [], names: {}, total: null, meta });
const CAPABILITIES = { canRead: true, canSave: true, reason: null };
const plannedReadBody = (sprintId, teamIds = [], documents = {}, capabilities = CAPABILITIES) => ({
    sprintId: String(sprintId), capabilities,
    teams: teamIds.map((teamId) => ({ teamId, revision: 0, planned: null, inherited: null, ...(documents[teamId] || {}) })),
});
const plannedSaveBody = (sprintId, body) => ({
    teamId: body.teamId, sprintId: String(sprintId), revision: 1, rows: [], capabilities: CAPABILITIES,
    planned: body.planned?.value === null || body.planned?.value === undefined ? null : body.planned, inherited: null,
});

// Task 5: the DELIVERY work structure (rnd_2027) for every quarter of the fixture, so My Team's attention gate can open; the
// default fixture has no promoted configuration and reads as the Legacy structure. Readiness echoes the requested scope.
const DELIVERY_SUMMARIES = [{
    id: 'delivery', name: 'DELIVERY', revision: 2, model: 'rnd_2027', fromQuarter: '2026Q1', throughQuarter: null,
    roleTypes: { planning: { id: '6', name: 'Epic', hierarchyLevel: 1 }, parent: { id: '11700', name: 'Initiative', hierarchyLevel: 2 }, ancestor: null, optionalAncestor: null },
}];
const readinessBody = (url, epics = []) => ({
    schemaVersion: 1, complete: true, epics,
    scope: { groupId: url.searchParams.get('groupId'), groupRevision: 1, sprintId: url.searchParams.get('sprint'), sprintName: url.searchParams.get('sprintName'), sprintState: url.searchParams.get('sprintState') },
});

const json = (route, body, status = 200, headers = {}) => route.fulfill({ status, contentType: 'application/json', headers, body: JSON.stringify(body) });

// `teams(url, call)` answers /api/my-team/teams: an object `{ status, body, headers }` or a Promise of one (to hold a reply).
// `roster(url, calls)` answers /api/my-team/roster the same way (default: an `ok` roster for the requested Sprint).
async function installMyTeamFixture(page, {
    prefs = {}, capsule = null, remembered = null, groups = GROUPS, sprints = SPRINTS, sprintsStatus = 200, catalog = CATALOG,
    teams = (url) => ({ status: 200, body: teamsBody({ teamIds: (groups.find((group) => group.id === url.searchParams.get('group'))?.teamIds) || [] }) }),
    worklogs = (url, request, calls, roster) => ({ status: 200, body: worklogsBody(url, roster) }),
    roster = (url) => ({ status: 200, body: rosterBody({ sprint: url.searchParams.get('sprint') }) }),
    // Task 7: the Join team write (recorded in `calls` with its body); the default answers a confirmed join.
    join = () => ({ status: 200, body: { status: 'joined', role: 'member' } }),
    // Task 4: the Team cohort, the stored-number read and its planned-only save (bodies recorded in `calls[i].body`).
    tasks = () => ({ status: 200, body: tasksBody() }),
    planned = (sprintId, body) => ({ status: 200, body: plannedReadBody(sprintId, body.teamIds) }),
    savePlanned = (sprintId, body) => ({ status: 200, body: plannedSaveBody(sprintId, body) }),
    epmEnabled = false, viewport = { width: 1280, height: 900 }, userCanEditSettings = true, jiraUrl = 'https://jira.example',
    // Task 6: the Jira capacity PATCH (recorded in `calls`; an unstubbed write answers 500 so a spec that never expects one fails loudly).
    patchCapacity = () => ({ status: 500, body: { error: 'not_stubbed' } }),
    performanceDebugEnabled = false, analytics = false, delivery = false, readiness = (url) => ({ status: 200, body: readinessBody(url) }),
} = {}) {
    await buildDashboardBundle();
    await page.setViewportSize(viewport);
    const calls = [];
    page.on('request', (request) => {
        const url = new URL(request.url());
        if (url.pathname.startsWith('/api/')) {
            let body = null;
            try { body = request.postDataJSON(); } catch { body = null; }
            calls.push({ path: url.pathname, method: request.method(), search: url.search, params: Object.fromEntries(url.searchParams), body, at: Date.now() });
        }
    });
    await installDashboardShell(page);
    await page.route(/https?:\/\/[^/]+\/\?v=[^#]*$/, (route) => route.fulfill({ status: 200, contentType: 'text/html', body: dashboardHtml }));
    await page.addInitScript(({ prefsKey, savedPrefs, resumeKey, savedCapsule, rememberedKey, savedRemembered }) => {
        if (window.sessionStorage.getItem('my_team_fixture_seeded')) return;
        window.sessionStorage.setItem('my_team_fixture_seeded', 'true');
        window.localStorage.setItem(prefsKey, JSON.stringify(savedPrefs));
        if (savedRemembered) window.localStorage.setItem(rememberedKey, JSON.stringify(savedRemembered));
        if (savedCapsule) window.sessionStorage.setItem(resumeKey, JSON.stringify({ ...savedCapsule, capturedAt: Date.now() }));
    }, {
        prefsKey: PREFS_KEY, resumeKey: AUTH_RESUME_KEY, savedCapsule: capsule, rememberedKey: REMEMBERED_KEY, savedRemembered: remembered,
        savedPrefs: { selectedView: 'eng', selectedSprint: 41, sprintName: '2026Q4', activeGroupId: 'grp-a', selectedTeams: ['all'], ...(delivery ? { selectedQuarter: '2026Q4' } : {}), ...prefs },
    });
    await page.route('**/frontend/dist/dashboard.js', (route) => route.fulfill({ status: 200, contentType: 'application/javascript', body: dashboardJs }));
    const rosterByTeam = new Map();
    await page.route('**/api/**', async (route) => {
        const url = new URL(route.request().url());
        if (url.pathname === '/api/my-team/teams') {
            const answer = await teams(url, calls);
            return json(route, answer.body, answer.status, answer.headers || {});
        }
        if (url.pathname === '/api/my-team/roster') {
            const answer = await roster(url, calls);
            rosterByTeam.set(url.searchParams.get('team'), answer.body);
            return json(route, answer.body, answer.status, answer.headers || {});
        }
        if (url.pathname === '/api/my-team/worklogs' || url.pathname.startsWith('/api/my-team/worklogs/')) {
            const answer = await worklogs(url, route.request(), calls, rosterByTeam.get(url.searchParams.get('team')));
            if (answer.abort) return route.abort('failed');
            return json(route, answer.body, answer.status, answer.headers || {});
        }
        if (url.pathname === '/api/my-team/join') {
            const answer = await join(url, calls);
            if (answer.abort) return route.abort('failed');
            return json(route, answer.body, answer.status, answer.headers || {});
        }
        if (url.pathname.startsWith('/api/my-team/')) return json(route, { error: 'not_stubbed' }, 500);
        if (url.pathname === '/api/auth/refresh') return route.fulfill({ status: 204, body: '' });
        if (url.pathname === '/api/auth/csrf') return json(route, { csrfToken: 'csrf-token' });
        if (url.pathname === '/api/auth/status') return json(route, { authMode: 'atlassian_oauth', authenticated: true, email: 'profile@example.com' });
        if (url.pathname === '/api/epm/access') return json(route, epmEnabled ? { state: 'available', epmHomeReadAvailable: true } : { state: 'disabled', epmHomeReadAvailable: false });
        if (url.pathname === '/api/analytics/context') return json(route, analytics ? { enabled: true, measurementId: 'G-SYNTHETIC' } : { enabled: false });
        if (url.pathname === '/api/config') {
            return json(route, {
                performanceDebugEnabled, jiraUrl, capacityProject: '', authMode: 'atlassian_oauth', groupQueryTemplateEnabled: false,
                settingsAdminOnly: !userCanEditSettings, userCanEditSettings, projectsConfigured: true, environmentConfigExists: true,
                epmViewEnabled: epmEnabled, epmHomeReadAvailable: epmEnabled, epm: { version: 2, labelPrefix: '', scope: {}, projects: {} },
                viewConfig: { workspaceId: 'workspace-test', viewConfigId: 'view-test', view: { epm: { version: 2, labelPrefix: '', scope: {}, projects: {}, ...(epmEnabled ? { enabled: true } : {}) } } },
                ...(delivery ? { workConfigurationsEnabled: true, workConfigurationsPromoted: true, workConfigurationSummaries: DELIVERY_SUMMARIES, adminSettingsMissingByConfiguration: { delivery: [] } } : {}),
            });
        }
        if (delivery && url.pathname === '/api/work-structure/config') {
            return json(route, { workConfigurations: { version: 1, promotionRevision: 6, configurations: [] }, configRevision: 3, promoted: true, userCanEditSettings: true, featureEnabled: true });
        }
        if (url.pathname === '/api/version') return json(route, { enabled: false });
        if (url.pathname === '/api/groups-config') {
            return json(route, { version: 1, configRevision: 1, source: 'workspace_db', defaultGroupId: 'grp-a', groups,
                preferences: { onboardingRequired: false, onboardingDone: true, completedOnboardingModules: ['catch-up', 'configuration', 'planning', 'board', 'statistics'],
                    customized: false, visibleGroupIds: [], effectiveVisibleGroupIds: groups.map((group) => group.id), activeGroupId: 'grp-a' } });
        }
        if (url.pathname === '/api/team-catalog') return json(route, { catalog, meta: { updatedAt: '2026-10-02T09:00:00Z', source: 'sprint' } });
        if (url.pathname === '/api/projects/selected') return json(route, { selected: [] });
        if (url.pathname === '/api/sprints') {
            if (sprintsStatus !== 200) return json(route, { error: 'sprint_catalog_failed' }, sprintsStatus);
            const configurationId = url.searchParams.get('configurationId');
            return json(route, configurationId ? { sprints: sprints.map((sprint) => ({ ...sprint, configurationId })), context: { configurationId, configurationRevision: Number(url.searchParams.get('configurationRevision')) } } : { sprints });
        }
        if (url.pathname === '/api/stats/priority-weights-config') return json(route, { weights: [], source: 'test' });
        if (url.pathname === '/api/eng/story-readiness') {
            const answer = await readiness(url, calls);
            return json(route, answer.body, answer.status, answer.headers || {});
        }
        if (url.pathname === '/api/tasks-with-team-name') {
            const answer = await tasks(url, calls);
            return json(route, answer.body, answer.status, answer.headers || {});
        }
        const plannedMatch = url.pathname.match(/^\/api\/eng\/sprints\/([^/]+)\/assignee-capacity(\/planned\/read)?$/);
        if (plannedMatch) {
            const body = route.request().postDataJSON() || {};
            const answer = await (plannedMatch[2] ? planned(plannedMatch[1], body, calls) : savePlanned(plannedMatch[1], body, calls));
            if (answer.abort) return route.abort('failed');
            return json(route, answer.body, answer.status, answer.headers || {});
        }
        if (url.pathname === '/api/missing-info') return json(route, { issues: [], epics: [], count: 0, epicCount: 0 });
        if (url.pathname === '/api/backlog-epics') return json(route, { epics: [] });
        if (/^\/api\/capacity\/[^/]+$/.test(url.pathname) && url.pathname !== '/api/capacity/config' && route.request().method() === 'PATCH') {
            const answer = await patchCapacity(decodeURIComponent(url.pathname.split('/').pop()), route.request().postDataJSON(), calls);
            return json(route, answer.body, answer.status, answer.headers || {});
        }
        if (url.pathname === '/api/capacity') return json(route, { enabled: false, capacity: [], teams: [], totalCapacity: 0 });
        if (url.pathname === '/api/dependencies') return json(route, { dependencies: {} });
        return json(route, {});
    });
    return calls;
}

const engMode = (page, name, surface = '.view-selector') => page.locator(`${surface} .eng-mode-control`).getByRole('radio', { name });
const myTeamCalls = (calls, read = '') => calls.filter((call) => call.path.startsWith(`/api/my-team/${read}`));
const settle = (page) => page.evaluate(async () => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    await Promise.all(document.getAnimations({ subtree: true })
        .filter((animation) => animation.effect.getComputedTiming().iterations !== Infinity)
        .map((animation) => animation.finished.catch(() => undefined)));
});

// Element-level geometry of an ENG header's text-bearing controls (spec section 4 header stability matrix): the mode segments
// (box, clipped label, one row, hit target at the My Team centre), the Sprint and Teams triggers, and the search field.
const modeHeaderFrame = (page, surface = '.view-selector') => page.evaluate((root) => {
    const scope = document.querySelector(root);
    const tenth = (value) => Math.round(value * 10) / 10;
    const box = (node) => { if (!node) return null; const { left, right, top, bottom, height, width } = node.getBoundingClientRect(); return { left: tenth(left), right: tenth(right), top: tenth(top), bottom: tenth(bottom), height: tenth(height), width: tenth(width) }; };
    const segments = [...scope.querySelectorAll('.eng-mode-control [role="radio"]')].map((node) => ({ name: node.textContent.trim(), ...box(node), clipped: node.scrollWidth > node.clientWidth + 1 }));
    const myTeam = scope.querySelector('.eng-mode-control [role="radio"]');
    const centre = myTeam ? myTeam.getBoundingClientRect() : null;
    const sprintLabel = scope.querySelector('.sprint-dropdown-toggle > span');
    return {
        segments, control: box(scope.querySelector('.eng-mode-control')), oneRow: new Set(segments.map((segment) => segment.top)).size === 1,
        myTeamHit: Boolean(centre && myTeam.contains(document.elementFromPoint(centre.left + centre.width / 2, centre.top + centre.height / 2))),
        sprint: box(scope.querySelector('.sprint-dropdown-toggle')), sprintClipped: Boolean(sprintLabel && sprintLabel.scrollWidth > sprintLabel.clientWidth + 1),
        teams: box(scope.querySelector('.team-dropdown-toggle')),
    };
}, surface);

module.exports = { worklogsBody, readinessBody, DELIVERY_SUMMARIES, tasksBody, plannedReadBody, plannedSaveBody, CAPABILITIES, appBaseUrl, AUTH_RESUME_KEY, REMEMBERED_KEY, GROUPS, SPRINTS, CATALOG, teamsBody, rosterBody, rosterPerson, rosterMembers, installMyTeamFixture, engMode, myTeamCalls, settle, modeHeaderFrame };
