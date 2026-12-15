const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const esbuild = require('esbuild');

const SHARE_VIEW = path.join(__dirname, '..', 'frontend', 'src', 'shareView');
const ALERT_KEYS = ['missing', 'blocked', 'followup', 'backlog', 'missingTeam', 'missingLabels', 'needsStories', 'waiting', 'empty', 'done'];
const NOW = new Date();
const THIS_QUARTER = `${NOW.getFullYear()}Q${Math.floor(NOW.getMonth() / 3) + 1}`;

// The controller runs against the real store, codec, resolver and view defaults, so the test sees what the app sees. Only the
// DOM reveal is a double. One bundle serves every rig; each rig evaluates it afresh, so each rig owns its store.
const BUNDLE = esbuild.buildSync({
    stdin: {
        contents: "export * from './applyController.js'; export * as store from './store.js'; export { encodeShareView } from './codec.js'; export { resolveEngSprintSelectorState } from '../eng/engSprintSelectorState.js'; export { shareViewNoticeMessage } from './noticeCopy.js';",
        resolveDir: SHARE_VIEW, sourcefile: 'apply-controller-test-entry.js',
    },
    bundle: true, write: false, format: 'cjs', platform: 'browser', external: ['./focusReveal.js'],
}).outputFiles[0].text;

const SPRINTS = [
    { id: 41, name: 'Sprint 41', state: 'active', startDate: '2026-01-05' },
    { id: 42, name: 'Sprint 42', state: 'future', startDate: '2026-01-19' },
    { id: 40, name: 'Sprint 40', state: 'closed', startDate: '2025-12-22' },
];

const LEAD_FILTER_SETTERS = ['setCohortProjectFilter', 'setCohortExcludeAdHoc', 'setCohortExcludeCapacity', 'setCohortGroupBy', 'setCohortStatusToggles'];
// A Lead Times link with no filter keys writes the model defaults, so the recipient's saved choices never leak into it.
const DEFAULT_LEAD_FILTER_WRITES = [
    ['setCohortProjectFilter', 'all'], ['setCohortExcludeAdHoc', false], ['setCohortExcludeCapacity', true], ['setCohortGroupBy', 'quarter'],
    ['setCohortStatusToggles', { done: true, open: true, killed: false, incomplete: false, postponed: false }],
];

function createRig({ link, search, options = {} } = {}) {
    const revealLog = [];
    const reveal = {
        revealShareViewFocus: (target, revealOptions) => {
            let cancelled = false;
            let resolveDone;
            const done = new Promise((resolve) => { resolveDone = resolve; });
            const handle = { target, options: revealOptions, cancel: () => { cancelled = true; resolveDone('cancelled'); }, finish: result => resolveDone(result), get cancelled() { return cancelled; }, done };
            revealLog.push(handle);
            return handle;
        },
    };
    const loaded = { exports: {} };
    new Function('module', 'exports', 'require', BUNDLE)(loaded, loaded.exports, () => reveal);
    const { createApplyController, readFacetOptionIds, store, encodeShareView } = loaded.exports;
    const query = search ?? (link ? `?${encodeShareView(link).query}` : '');
    store.initShareViewFromLocation({ location: { search: query, pathname: '/', hash: '' }, history: { state: null, replaceState() {} } });
    // What the store went through, in the shapes the assertions read: stage starts, the hold release and the end.
    const storeLog = [];
    let seen = store.getShareViewSnapshot();
    store.subscribeShareView(() => {
        const next = store.getShareViewSnapshot();
        if (next.phase === 'running' && (seen.phase !== 'running' || next.stage !== seen.stage)) storeLog.push(['begin', next.stage]);
        if (seen.hold && !next.hold && !next.terminal) storeLog.push(['holdReleased']);
        if (next.terminal && !seen.terminal) storeLog.push(['finish', next.phase, next.notice ? [...next.notice.categories] : []]);
        seen = next;
    });
    const log = [];
    const spy = name => (...args) => log.push([name, ...args]);
    const o = {
        sharedConfigReady: true, groupsLoading: false, groupsFailed: false, onboardingRequired: false, adminSettingsGate: { status: 'clear' },
        sprintCatalogState: { authority: 'validated', status: 'ready', validatedSnapshot: {}, availableSprints: SPRINTS },
        epmHomeReadReady: true, savedViewIsEpm: false,
        visibleControlGroups: [{ id: 'grp-a', teamIds: ['t1', 't2'] }, { id: 'grp-b', teamIds: ['t3', ' t4 ', 't3'] }],
        pendingShellAuthResumeRef: { current: null }, pendingPlanningAuthResumeRef: { current: null }, pendingConnectionRecoveryRef: { current: null },
        tourRunning: false, planningReviewBusy: false,
        selectedView: 'eng', activeGroupId: 'grp-a', selectedSprint: 41, planningScopeKey: 'planning::41::grp-a', teamSelectionScopeKey: 'team-selection::41::grp-a',
        selectedTeams: ['all'], tasksFetched: false, tasksLoading: false, engLoadsTasks: true, activeEngMode: 'catch-up',
        activeGroupRef: { current: 'grp-a' }, planningHydratedScopeRef: { current: 'planning::41::grp-a' }, restoringGroupRef: { current: false },
        teamSelectionHydratedScopeRef: { current: '' }, lastLoadedSprintRef: { current: null }, loadEpochRef: { current: 0 },
        catchUpAlertLoadRef: { current: '' }, catchUpAlertScopeKey: 'alert-scope', alertCohortRef: { current: null },
        engSprintSelectorState: { componentReadiness: 'ready', allWorkReadiness: 'ready' },
        engCatchUpFacetModel: { facets: [
            { id: 'status', options: [{ id: 'In Progress' }, { id: 'To Do' }, { id: 'Done' }] },
            { id: 'priority', options: [{ id: 'Blocker' }, { id: 'Major' }] },
            { id: 'track', options: [{ id: 'Committed' }, { id: 'Flexible' }] },
        ] },
        restoredInitialEpmViewRef: { current: false },
        setSelectedView: spy('setSelectedView'), setActiveGroupId: spy('setActiveGroupId'),
        commitSprintSelection: spy('commitSprintSelection'), persistTeamSelection: spy('persistTeamSelection'),
        setShowPlanning: spy('setShowPlanning'), setShowStats: spy('setShowStats'), setShowBoard: spy('setShowBoard'), setShowMyTeam: spy('setShowMyTeam'),
        commitMyTeamScope: spy('commitMyTeamScope'), siblingSprints: [], siblingsSettled: true, myTeamSprintValue: null, myTeamTeamId: null, myTeamSettled: false,
        setSearchInput: spy('setSearchInput'), setSearchQuery: spy('setSearchQuery'), setShowProduct: spy('setShowProduct'), setShowTech: spy('setShowTech'),
        setGroupByInitiativeChoice: spy('setGroupByInitiativeChoice'), setEngEpicSort: spy('setEngEpicSort'),
        setStatsView: spy('setStatsView'), setCohortStartQuarter: spy('setCohortStartQuarter'), setCohortEndQuarter: spy('setCohortEndQuarter'),
        setCohortMode: spy('setCohortMode'), setCohortClosedStartQuarter: spy('setCohortClosedStartQuarter'), setCohortClosedEndQuarter: spy('setCohortClosedEndQuarter'), setCohortLastN: spy('setCohortLastN'),
        setCohortProjectFilter: spy('setCohortProjectFilter'), setCohortExcludeAdHoc: spy('setCohortExcludeAdHoc'), setCohortExcludeCapacity: spy('setCohortExcludeCapacity'),
        setCohortGroupBy: spy('setCohortGroupBy'), setCohortStatusToggles: spy('setCohortStatusToggles'),
        setExcludedCapacityStartSprintId: spy('setExcludedCapacityStartSprintId'), setExcludedCapacityEndSprintId: spy('setExcludedCapacityEndSprintId'),
        setShowAlertsPanel: spy('setShowAlertsPanel'), setBoardStrictScope: spy('setBoardStrictScope'), setSelectedTeams: spy('setSelectedTeams'),
        setEngStatusFilter: spy('setEngStatusFilter'), setEngPriorityFilter: spy('setEngPriorityFilter'), setEngProjectTrackFilter: spy('setEngProjectTrackFilter'), setEngAllocationFilter: spy('setEngAllocationFilter'), setEngBoardFilterSelection: spy('setEngBoardFilterSelection'), setBoardView: spy('setBoardView'),
        alertFlags: Object.fromEntries(ALERT_KEYS.map(key => [key, [true, spy(`flag:${key}`)]])),
        ...options,
    };
    // None of the App's navigation, reset or analytics-emitting helpers may be reachable from the apply.
    for (const name of ['applyEngMode', 'clearEngFilters', 'resetEngFilters', 'navigateToAlertStory', 'handleAlertStoryClick', 'saveGroupPreferences']) {
        Object.defineProperty(o, name, { get() { throw new Error(`${name} must never be read by the link apply`); }, enumerable: false });
    }
    const clock = { now: 0 };
    const controller = createApplyController({ readOptions: () => o, now: () => clock.now });
    const tick = (advance = 0, { commit = true } = {}) => {
        clock.now += advance;
        if (commit) controller.noteCommit();
        controller.evaluate();
    };
    const tracked = [];
    const flush = (analyticsReady = true) => controller.flushTrack(payload => tracked.push(payload), analyticsReady);
    const take = () => log.splice(0);
    return {
        o, log, take, controller, tick, flush, tracked, revealLog, readFacetOptionIds, resolveEngSprintSelectorState: loaded.exports.resolveEngSprintSelectorState,
        store: { log: storeLog, module: store, snapshot: () => store.getShareViewSnapshot(),
            replaceLink: nextLink => store.initShareViewFromLocation({ location: { search: `?${encodeShareView(nextLink).query}`, pathname: '/', hash: '' }, history: { state: null, replaceState() {} } }) },
    };
}

const LINK = {
    version: 1, mode: 'catch-up', group: 'grp-b', sprint: '42', teams: ['t3'], find: 'login', lanes: { product: false, tech: true },
    initiatives: true, sort: 'status', alerts: ['blocked'], status: { only: ['in progress'] }, priority: { hidden: ['major'] }, track: [], alloc: [],
};

// What React would have committed after Stage A (the Department and Sprint are now the link's).
function commitScope(rig, { group = 'grp-b', sprint = 42 } = {}) {
    const { o } = rig;
    o.activeGroupId = group;
    o.selectedSprint = sprint;
    o.activeGroupRef.current = group;
    o.planningScopeKey = `planning::${sprint}::${group}`;
    o.planningHydratedScopeRef.current = o.planningScopeKey;
    o.teamSelectionScopeKey = `team-selection::${sprint}::${group}`;
}

function finishLoad(rig, { group = 'grp-b', sprint = 42 } = {}) {
    const { o } = rig;
    o.loadEpochRef.current += 1;
    o.tasksFetched = true;
    o.lastLoadedSprintRef.current = sprint;
    o.teamSelectionHydratedScopeRef.current = `team-selection::${sprint}::${group}`;
}

test('a scope-changing Catch Up link applies scope, fields, Teams and facets in four separate stages', () => {
    const rig = createRig({ link: LINK });
    rig.tick();
    assert.deepEqual(rig.take(), [
        ['setSelectedView', 'eng'],
        ['setActiveGroupId', 'grp-b'],
        ['commitSprintSelection', { id: 42, name: 'Sprint 42', state: 'future' }, { groupId: 'grp-b', teams: ['t3'], projectTrackRange: false }],
    ]);
    assert.equal(rig.o.restoredInitialEpmViewRef.current, true);
    assert.deepEqual(rig.store.log, [['begin', 'A']]);

    rig.tick();
    assert.deepEqual(rig.take(), [], 'Stage B waits for the scope to commit');
    commitScope(rig);
    rig.tick();
    assert.deepEqual(rig.take(), [
        ['setShowPlanning', false], ['setShowStats', false], ['setShowBoard', false], ['setShowMyTeam', false],
        ['setSearchInput', 'login'], ['setSearchQuery', 'login'], ['setShowProduct', false], ['setShowTech', true],
        ['setGroupByInitiativeChoice', true], ['setEngEpicSort', 'status'],
        ['setShowAlertsPanel', true],
        ...ALERT_KEYS.map(key => [`flag:${key}`, key === 'blocked']),
    ]);
    assert.deepEqual(rig.store.log, [['begin', 'A'], ['begin', 'B']]);

    rig.tick();
    assert.deepEqual(rig.store.log.at(-1), ['holdReleased'], 'the hold is released only after Stage B committed');

    finishLoad(rig);
    rig.o.selectedTeams = ['t3'];
    rig.tick();
    assert.deepEqual(rig.take(), [], 'the hydrate effect already applied the carried-forward Teams');
    rig.tick();
    assert.deepEqual(rig.take(), [
        ['setEngStatusFilter', { only: ['In Progress'] }], ['setEngPriorityFilter', { hidden: ['Major'] }], ['setEngProjectTrackFilter', []], ['setEngAllocationFilter', []],
    ]);
    rig.tick();
    assert.deepEqual(rig.store.log.slice(-1), [['finish', 'done', []]]);
});

test('Stage C corrects Teams only when the hydrate effect did not already set them', () => {
    const rig = createRig({ link: { ...LINK, teams: ['t3', 'zz'] } });
    rig.tick();
    commitScope(rig);
    rig.tick();
    rig.tick();
    rig.take();
    finishLoad(rig);
    rig.tick();
    assert.deepEqual(rig.take(), [['persistTeamSelection', ['t3']], ['setSelectedTeams', ['t3']]]);
    rig.tick();
    rig.tick();
    assert.deepEqual(rig.store.log.at(-1), ['finish', 'partial', ['teams']], 'the dropped Team id is named, never its value');
});

test('a same-scope link skips the scope write but still syncs the view and applies fields, Teams and facets', () => {
    const rig = createRig({ link: { ...LINK, group: 'grp-a', sprint: '41', teams: ['t1'] } });
    rig.tick();
    assert.deepEqual(rig.take(), [['setSelectedView', 'eng']]);
    assert.equal(rig.o.restoredInitialEpmViewRef.current, true);
    rig.tick();
    assert.equal(rig.log.some(([name]) => name === 'setShowPlanning'), true, 'Stage B runs next, without waiting for a commit');
    rig.take();
    rig.tick();
    finishLoad(rig, { group: 'grp-a', sprint: 41 });
    rig.tick();
    assert.deepEqual(rig.take(), [['persistTeamSelection', ['t1']], ['setSelectedTeams', ['t1']]]);
    rig.tick();
    rig.tick();
    assert.equal(rig.log.some(([name]) => name === 'setEngStatusFilter'), true);
    assert.deepEqual(rig.store.log.at(-1), ['finish', 'done', []]);
});

test('a consumed same-scope Planning recovery capsule applies Teams and facets without a second epoch', () => {
    const rig = createRig({ link: { ...LINK, mode: 'planning', group: 'grp-a', sprint: '41', teams: ['t1'] },
        options: { pendingPlanningAuthResumeRef: { current: { scopeKey: 'planning::41::grp-a' } } } });
    rig.tick();
    assert.deepEqual(rig.take(), []);
    finishLoad(rig, { group: 'grp-a', sprint: 41 });
    rig.o.pendingPlanningAuthResumeRef.current = null;
    for (let i = 0; i < 7; i += 1) rig.tick();
    assert.equal(rig.o.loadEpochRef.current, 1);
    assert.ok(rig.log.some(([name, teams]) => name === 'persistTeamSelection' && teams[0] === 't1'));
    assert.ok(rig.log.some(([name]) => name === 'setEngStatusFilter'));
    assert.deepEqual(rig.store.log.at(-1), ['finish', 'done', []]);
});

test('the Planning sort is seeded with the rows at Stage C, an empty seed when the link names none, and an abort clears both (#379)', () => {
    const psort = [{ columnId: 'summary', direction: 'desc' }, { columnId: 'storyPoints', direction: 'asc' }];
    const planning = { ...LINK, mode: 'planning', group: 'grp-a', sprint: '41', layout: 'table', rows: 'story' };
    const seededAtC = link => {
        const rig = createRig({ link });
        const { module: store } = rig.store;
        rig.tick(); rig.tick(); rig.tick();
        assert.equal(store.takeInitialPlanningSort(), null, 'nothing is seeded before Stage C');
        finishLoad(rig, { group: 'grp-a', sprint: 41 });
        rig.tick();
        return { rows: store.takeInitialPlanningRowMode(), sort: store.takeInitialPlanningSort(), again: store.takeInitialPlanningSort() };
    };
    const named = seededAtC({ ...planning, psort });
    assert.equal(named.rows, 'story');
    assert.deepEqual(JSON.parse(JSON.stringify(named.sort)), psort);
    assert.equal(named.again, null, 'the seed is consumed once');
    assert.deepEqual(JSON.parse(JSON.stringify(seededAtC(planning).sort)), [], 'a link without a sort seeds an empty one, which outranks the remembered sort');

    // The group disappears between Stage B and Stage C: the controller must not leave a seed for a later mount.
    const rig = createRig({ link: { ...planning, psort } });
    rig.tick(); rig.tick(); rig.tick();
    finishLoad(rig, { group: 'grp-a', sprint: 41 });
    rig.o.visibleControlGroups = rig.o.visibleControlGroups.filter(group => group.id !== 'grp-a');
    for (let step = 0; step < 3; step += 1) rig.tick();
    assert.equal(rig.store.module.takeInitialPlanningSort(), null);
    assert.equal(rig.store.module.takeInitialPlanningRowMode(), null);
});

test('a recipient whose saved view is EPM waits for the EPM Home read readiness, then lands in ENG without the one-shot restore', () => {
    const rig = createRig({ link: LINK, options: { savedViewIsEpm: true, epmHomeReadReady: false } });
    rig.tick();
    assert.deepEqual(rig.take(), []);
    rig.o.epmHomeReadReady = true;
    rig.tick();
    assert.deepEqual(rig.take().slice(0, 1), [['setSelectedView', 'eng']]);
    assert.equal(rig.o.restoredInitialEpmViewRef.current, true);
});

test('the link applies exactly the four mode booleans and has no Scenario setter', () => {
    const rig = createRig({ link: { ...LINK, mode: 'planning', group: 'grp-a', sprint: '41', layout: 'table', rows: 'story' } });
    rig.tick();
    rig.take();
    rig.tick();
    const names = rig.take().filter(([name]) => name.startsWith('setShow') && !name.startsWith('setShowAlerts') && name !== 'setShowProduct' && name !== 'setShowTech');
    assert.deepEqual(names, [['setShowPlanning', true], ['setShowStats', false], ['setShowBoard', false], ['setShowMyTeam', false]]);
});

test('the Planning rows are seeded once, when Stage C begins after the scope has loaded: the first load unmounts the table', () => {
    const rig = createRig({ link: { ...LINK, mode: 'planning', group: 'grp-a', sprint: '41', layout: 'table', rows: 'story' } });
    const { module: store } = rig.store;
    rig.tick();
    rig.tick();
    rig.tick();
    assert.deepEqual(rig.store.log.map(entry => entry[0]), ['begin', 'begin', 'holdReleased']);
    assert.equal(store.takeInitialPlanningRowMode(), null, 'nothing is seeded after Stage B: the table that mounts then is unmounted again by the load');
    finishLoad(rig, { group: 'grp-a', sprint: 41 });
    rig.tick();
    assert.equal(store.getShareViewSnapshot().stage, 'C');
    assert.equal(store.takeInitialPlanningRowMode(), 'story', 'the seed holds the link rows until the table remounts');
    rig.tick();
    rig.tick();
    assert.equal(store.takeInitialPlanningRowMode(), null, 'later Stage C parts and Stage D do not seed again');

    // Planning List is retired (#323): an old List link seeds the table rows of its focus kind and sets no layout.
    const list = createRig({ link: { ...LINK, mode: 'planning', group: 'grp-a', sprint: '41', layout: 'list', focus: { kind: 'story', key: 'PROJ-34' } } });
    let seeded = null;
    for (let step = 0; step < 4 && seeded === null; step += 1) { finishLoad(list, { group: 'grp-a', sprint: 41 }); list.tick(); seeded = list.store.module.takeInitialPlanningRowMode(); }
    assert.equal(seeded, 'story', 'an old List link opens the table on the rows of its focus');
    assert.equal(list.log.some(([name]) => /layout/i.test(name)), false, 'no layout setter is reached');

    const cancelled = createRig({ link: { ...LINK, mode: 'planning', group: 'grp-a', sprint: '41', layout: 'table', rows: 'story' } });
    cancelled.tick();
    cancelled.tick();
    cancelled.controller.noteInterrupt('deliberate');
    cancelled.tick();
    assert.deepEqual(cancelled.store.log.at(-1), ['finish', 'cancelled', []]);
    assert.equal(cancelled.store.module.takeInitialPlanningRowMode(), null, 'a cancelled link seeds nothing');
});

test('a pending auth or Planning recovery capsule holds the link until the capsule is consumed', () => {
    for (const ref of ['pendingShellAuthResumeRef', 'pendingPlanningAuthResumeRef']) {
        const rig = createRig({ link: LINK, options: { [ref]: { current: { scopeKey: 'x' } } } });
        rig.tick();
        rig.tick(2000);
        assert.deepEqual(rig.take(), [], ref);
        rig.o[ref].current = null;
        rig.tick();
        assert.equal(rig.log.some(([name]) => name === 'setActiveGroupId'), true, ref);
    }
});

test('a confirmed first-run switch cancels silently even before Sprint discovery', () => {
    const rig = createRig({ link: LINK, options: { onboardingRequired: true, catalogCurrent: false } });
    rig.tick();
    rig.tick(120000);
    assert.deepEqual(rig.store.log, []);
    rig.o.onboardingRequired = false;
    rig.o.firstRunChoice = 'grp-a';
    rig.tick();
    rig.o.catalogCurrent = true;
    rig.tick();
    assert.deepEqual(rig.take(), []);
    assert.deepEqual(rig.store.log, [['finish', 'cancelled', []]]);
    assert.equal(rig.store.snapshot().notice, null);
    rig.flush(true);
    rig.flush(true);
    assert.deepEqual(rig.tracked.map(event => event.result), ['rejected']);
});

test('a validated previous configuration cannot reject the first-run Sprint before the current catalog arrives', () => {
    const rig = createRig({ link: LINK, options: { firstRunChoice: LINK.group, catalogCurrent: false } });
    rig.o.sprintCatalogState.availableSprints = [SPRINTS[0]];
    rig.tick();
    rig.tick(6000);
    assert.deepEqual(rig.store.log, []);
    assert.deepEqual(rig.take(), []);
    rig.o.catalogCurrent = true;
    rig.o.sprintCatalogState.availableSprints = SPRINTS;
    rig.tick();
    assert.deepEqual(rig.store.log, [['begin', 'A']]);
    assert.equal(rig.log.filter(([name]) => name === 'setActiveGroupId').length, 1);
});

test('the first-run popup pauses the link; a group the recipient does not have drops it with the group category on the recipient surface', () => {
    const rig = createRig({ link: { ...LINK, group: 'grp-link' }, options: { onboardingRequired: true, visibleControlGroups: [] } });
    for (let step = 0; step < 5; step += 1) rig.tick(30000);
    assert.deepEqual(rig.take(), []);
    assert.equal(rig.controller.isPaused(), true);
    rig.o.onboardingRequired = false;
    rig.o.visibleControlGroups = [{ id: 'grp-picked', teamIds: ['t1'] }];
    rig.tick(100);
    assert.deepEqual(rig.take(), []);
    assert.deepEqual(rig.store.log, [['finish', 'dropped', ['group']]]);
    rig.flush(false);
    assert.deepEqual(rig.tracked, [], 'nothing is sent before analytics is ready');
    rig.flush(true);
    rig.flush(true);
    assert.deepEqual(rig.tracked, [{ workflowAction: 'apply_link', result: 'rejected', sourceSurface: 'catch_up' }], 'exactly one apply event');

    const planning = createRig({ link: { ...LINK, group: 'grp-link' }, options: { activeEngMode: 'planning' } });
    planning.tick();
    planning.flush(true);
    assert.deepEqual(planning.tracked.map(entry => entry.sourceSurface), ['planning'], 'a link that never resolved reports the recipient mode');
});

test('an unresolvable Sprint drops the link and applies nothing', () => {
    const rig = createRig({ link: { ...LINK, sprint: '999' } });
    rig.tick();
    assert.deepEqual(rig.take(), []);
    assert.deepEqual(rig.store.log, [['finish', 'dropped', ['sprint']]]);
});

test('a link that cannot start names no category, so the notice stays neutral', () => {
    const rig = createRig({ link: LINK, options: { groupsFailed: true } });
    rig.tick();
    assert.deepEqual(rig.take(), []);
    assert.deepEqual(rig.store.log, [['finish', 'dropped', []]]);
});

test('a Planning link for a closed Sprint is applied as Catch Up and reports the mode', () => {
    const rig = createRig({ link: { ...LINK, mode: 'planning', group: 'grp-a', sprint: '40' } });
    rig.tick();
    commitScope(rig, { group: 'grp-a', sprint: 40 });
    rig.tick();
    rig.tick();
    const modeWrites = rig.take().filter(([name]) => name === 'setShowPlanning' || name === 'setShowBoard');
    assert.deepEqual(modeWrites, [['setShowPlanning', false], ['setShowBoard', false]]);
    for (let step = 0; step < 6; step += 1) { finishLoad(rig, { group: 'grp-a', sprint: 40 }); rig.tick(); }
    assert.equal(rig.store.log.at(-1)[1], 'partial');
    assert.ok(rig.store.log.at(-1)[2].includes('mode'));
});

test('a future Sprint Statistics link retains Statistics: Teams follow its view and Catch Up facets are absent', () => {
    for (const stats of ['projectTrack', 'teams']) {
        const rig = createRig({ link: { version: 1, mode: 'statistics', group: 'grp-a', sprint: '42', stats, teams: ['t1'] } });
        rig.tick();
        assert.deepEqual(rig.take().pop(), ['commitSprintSelection', { id: 42, name: 'Sprint 42', state: 'future' }, {
            groupId: 'grp-a', teams: stats === 'teams' ? ['t1'] : undefined, projectTrackRange: stats === 'projectTrack',
        }]);
        commitScope(rig, { group: 'grp-a', sprint: 42 });
        rig.tick();
        rig.tick();
        const fields = rig.take();
        assert.ok(fields.some(([name, value]) => name === 'setShowStats' && value === true));
        assert.ok(fields.some(([name, value]) => name === 'setStatsView' && value === stats));
        if (stats === 'projectTrack') {
            assert.deepEqual(fields.filter(([name]) => name.startsWith('setExcludedCapacity')), [
                ['setExcludedCapacityStartSprintId', '42'], ['setExcludedCapacityEndSprintId', '42'],
            ]);
        }
        finishLoad(rig, { group: 'grp-a', sprint: 42 });
        const writes = [];
        for (let step = 0; step < 8; step += 1) { rig.tick(); writes.push(...rig.take()); }
        assert.deepEqual(writes.filter(([name]) => /^setEng/.test(name)), []);
        assert.deepEqual(writes.filter(([name]) => name === 'setSelectedTeams'), stats === 'teams' ? [['setSelectedTeams', ['t1']]] : []);
        assert.deepEqual(rig.store.log.at(-1), ['finish', 'done', []]);
        rig.flush(true);
        assert.deepEqual(rig.tracked, [{ workflowAction: 'apply_link', result: 'success', sourceSurface: 'statistics' }]);
    }
});

test('decode-time reports reach the notice and the result is partial', () => {
    const rig = createRig({ search: '?v=1&mode=catch-up&group=grp-a&sprint=41&status=bogus' });
    for (let step = 0; step < 8; step += 1) { finishLoad(rig, { group: 'grp-a', sprint: 41 }); rig.tick(); }
    assert.deepEqual(rig.store.log.at(-1), ['finish', 'partial', ['filters']]);
});

test('every raw write goes through the options bag: the throwing helpers are never read', () => {
    const rig = createRig({ link: { ...LINK, focus: { kind: 'epic', key: 'PROJ-1' } } });
    for (let step = 0; step < 12; step += 1) {
        if (step === 1) commitScope(rig);
        if (step === 4) finishLoad(rig);
        if (step === 8) { rig.o.catchUpAlertLoadRef.current = rig.o.catchUpAlertScopeKey; }
        rig.tick(50);
    }
    assert.equal(rig.revealLog.length, 1, 'Stage D ran without touching a forbidden helper');
});

test('issue focus uses own task readiness while alert targets retain the full cohort gate', async () => {
    for (const alert of [false, true]) {
        const rig = createRig({ link: { ...LINK, ...(alert ? { alertTeam: { anchor: 'blocked', id: 't3' } } : { focus: { kind: 'epic', key: 'PROJ-1' } }) } });
        rig.tick(); commitScope(rig); rig.tick(); rig.tick(); finishLoad(rig);
        rig.o.selectedTeams = ['t3'];
        rig.tick(); rig.tick(); rig.tick();
        assert.equal(rig.revealLog.length, alert ? 0 : 1, 'only alert targets wait for the full cohort');
        if (!alert) assert.equal(rig.revealLog[0].options.isLayoutSettled(), false, 'null before cohort starts is insufficient');
        rig.o.catchUpAlertLoadRef.current = rig.o.catchUpAlertScopeKey;
        rig.tick();
        assert.equal(rig.revealLog.length, 1);
        assert.deepEqual(rig.revealLog[0].target, alert ? { kind: 'alertTeam', anchor: 'blocked', id: 't3' } : { kind: 'epic', key: 'PROJ-1' });
        assert.equal(rig.revealLog[0].options.mode, 'catch-up');
        assert.equal(rig.revealLog[0].options.isCancelled(), false);
        rig.revealLog[0].finish('revealed');
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.deepEqual(rig.store.log.at(-1), ['finish', 'done', []]);
    }
});

test('a missing focus target is reported as focus', async () => {
    const rig = createRig({ link: { ...LINK, alertTeam: { anchor: 'blocked', id: 't3' } } });
    rig.o.catchUpAlertLoadRef.current = rig.o.catchUpAlertScopeKey;
    rig.tick();
    commitScope(rig);
    rig.tick();
    rig.tick();
    finishLoad(rig);
    rig.o.selectedTeams = ['t3'];
    rig.tick();
    rig.tick();
    rig.tick();
    assert.deepEqual(rig.revealLog[0].target, { kind: 'alertTeam', anchor: 'blocked', id: 't3' });
    rig.revealLog[0].finish('missing');
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.deepEqual(rig.store.log.at(-1), ['finish', 'partial', ['focus']]);
    rig.flush(true);
    assert.deepEqual(rig.tracked, [{ workflowAction: 'apply_link', result: 'partial', sourceSurface: 'catch_up' }]);
});

test('a deliberate interaction before the reveal cancels the link without a notice; scrolling alone does not', () => {
    const rig = createRig({ link: LINK });
    rig.tick();
    rig.controller.noteInterrupt('scroll');
    rig.tick();
    assert.equal(rig.store.log.some(([name]) => name === 'finish'), false);
    rig.controller.noteInterrupt('deliberate');
    rig.tick();
    assert.deepEqual(rig.store.log.at(-1), ['finish', 'cancelled', []]);
    assert.equal(rig.store.snapshot().notice, null);
    rig.flush(true);
    assert.deepEqual(rig.tracked.map(entry => entry.result), ['rejected']);
});

test('an interaction during the reveal cancels only the reveal and keeps the applied stages', async () => {
    const rig = createRig({ link: { ...LINK, focus: { kind: 'story', key: 'PROJ-9' } } });
    rig.tick();
    commitScope(rig);
    rig.tick();
    rig.tick();
    finishLoad(rig);
    rig.o.selectedTeams = ['t3'];
    rig.o.catchUpAlertLoadRef.current = rig.o.catchUpAlertScopeKey;
    rig.tick();
    rig.tick();
    rig.tick();
    assert.equal(rig.revealLog.length, 1);
    rig.controller.noteInterrupt('deliberate');
    rig.tick();
    assert.equal(rig.revealLog[0].cancelled, true);
    assert.equal(rig.revealLog[0].options.isCancelled(), true);
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.deepEqual(rig.store.log.at(-1), ['finish', 'done', []], 'the user scrolled on their own, so focus is not reported');
});

test('the reveal is cancelled by an interaction the guard reported since the last tick and by the terminal auth lock', () => {
    const drive = () => {
        const rig = createRig({ link: { ...LINK, focus: { kind: 'story', key: 'PROJ-9' } } });
        rig.tick();
        commitScope(rig);
        rig.tick();
        rig.tick();
        finishLoad(rig);
        rig.o.selectedTeams = ['t3'];
        rig.o.catchUpAlertLoadRef.current = rig.o.catchUpAlertScopeKey;
        rig.tick();
        rig.tick();
        rig.tick();
        assert.equal(rig.revealLog.length, 1);
        return rig;
    };
    const interacted = drive();
    const { isCancelled } = interacted.revealLog[0].options;
    assert.equal(isCancelled(), false);
    interacted.controller.noteInterrupt('scroll');
    assert.equal(isCancelled(), true, 'the reveal stops at its next frame, without waiting for the next tick');
    interacted.tick();
    assert.equal(isCancelled(), true, 'and stays cancelled after the tick consumed the interaction');

    const locked = drive();
    assert.equal(locked.revealLog[0].options.isCancelled(), false);
    globalThis.window = { __JEP_AUTH_REQUIRED__: { locked: true } };
    try { assert.equal(locked.revealLog[0].options.isCancelled(), true, 'a terminal auth lock stops the reveal'); } finally { delete globalThis.window; }
});

test('a dirty Planning review, a terminal auth lock and a vanished group each end the link', () => {
    const review = createRig({ link: LINK, options: { planningReviewBusy: true } });
    review.tick();
    assert.deepEqual(review.store.log, [['finish', 'cancelled', []]]);

    const locked = createRig({ link: LINK });
    globalThis.window = { __JEP_AUTH_REQUIRED__: { locked: true } };
    try { locked.tick(); } finally { delete globalThis.window; }
    assert.deepEqual(locked.store.log, [['finish', 'dropped', []]]);

    const vanished = createRig({ link: LINK });
    vanished.tick();
    commitScope(vanished);
    vanished.o.visibleControlGroups = [{ id: 'grp-a', teamIds: ['t1'] }];
    vanished.tick();
    assert.deepEqual(vanished.store.log.at(-1), ['finish', 'partial', ['group']], 'the re-check before Stage B stops a link whose group disappeared');
    assert.deepEqual(vanished.log.filter(([name]) => name === 'setShowPlanning'), [], 'Stage B wrote nothing');
});

test('a throwing writer ends the link and keeps the dashboard alive', () => {
    const originalError = console.error;
    const errors = [];
    console.error = (...args) => errors.push(args);
    try {
        const early = createRig({ link: LINK, options: { setSelectedView: () => { throw new Error('writer failed'); } } });
        early.tick();
        assert.deepEqual(early.store.log.at(-1), ['finish', 'partial', ['group', 'sprint', 'mode', 'filters', 'teams']], 'the scope write failed, everything it owed is named');
        early.tick();
        assert.equal(early.store.log.filter(([name]) => name === 'finish').length, 1, 'the failed link stays finished');

        const late = createRig({ link: LINK });
        late.tick();
        commitScope(late);
        late.o.setShowPlanning = () => { throw new Error('writer failed'); };
        late.tick();
        assert.deepEqual(late.store.log.at(-1), ['finish', 'partial', ['mode', 'filters', 'teams']], 'the failing Stage B and the stages after it are named');

        const unresolved = createRig({ link: LINK, options: { sprintCatalogState: { get availableSprints() { throw new Error('catalog failed'); }, authority: 'validated', status: 'ready', validatedSnapshot: {} } } });
        unresolved.tick();
        assert.deepEqual(unresolved.store.log.at(-1), ['finish', 'dropped', []], 'a fault before Stage A leaves the view as it was and names nothing');
        assert.equal(errors.length, 3);
    } finally {
        console.error = originalError;
    }
});

test('Board scope is applied only when ready, and a Board link has no Teams or facets stage', () => {
    const ready = createRig({ link: { version: 1, mode: 'board', group: 'grp-a', sprint: '41', scope: 'component', find: 'x' } });
    ready.tick();
    ready.take();
    ready.tick();
    const writes = ready.take();
    assert.deepEqual(writes.filter(([name]) => name === 'setShowBoard' || name === 'setBoardStrictScope'), [['setShowBoard', true], ['setBoardStrictScope', 'component']]);
    ready.tick();
    ready.tick();
    assert.deepEqual(ready.store.log.at(-1), ['finish', 'done', []]);

    const pending = createRig({ link: { version: 1, mode: 'board', group: 'grp-a', sprint: '41', scope: 'all_work' }, options: { engSprintSelectorState: { componentReadiness: 'catalog_pending', allWorkReadiness: 'catalog_pending' } } });
    pending.tick();
    pending.tick(1000);
    assert.equal(pending.log.some(([name]) => name === 'setShowBoard'), false, 'Stage B waits for the readiness');
    pending.o.engSprintSelectorState = { componentReadiness: 'ready', allWorkReadiness: 'components_required' };
    pending.tick(100);
    assert.deepEqual(pending.log.filter(([name]) => name === 'setBoardStrictScope'), [], 'an unavailable scope is skipped');
    for (let step = 0; step < 4; step += 1) pending.tick(100);
    assert.deepEqual(pending.store.log.at(-1), ['finish', 'partial', ['mode']]);
});

test('a Board link writes its facet selection and a link-seeded focused column', () => {
    const rig = createRig({ link: { version: 1, mode: 'board', group: 'grp-a', sprint: '41', bpriority: ['Major'], bcolumn: 'col-2' } });
    rig.tick();
    rig.take();
    rig.tick();
    const writes = rig.take();
    assert.deepEqual(writes.filter(([name]) => name === 'setEngBoardFilterSelection' || name === 'setBoardView'), [
        ['setEngBoardFilterSelection', { priority: ['Major'] }], ['setBoardView', { fromLink: true, focusedId: 'col-2' }],
    ]);
});

test('Statistics writes its view and range, and a source-only view skips Stage C silently', () => {
    const cohort = createRig({ link: { version: 1, mode: 'statistics', group: 'grp-a', sprint: '41', stats: 'cohort', from: THIS_QUARTER, to: THIS_QUARTER, teams: ['t1'] } });
    cohort.tick();
    cohort.take();
    cohort.tick();
    assert.deepEqual(cohort.take().filter(([name]) => /^set(Stats|Cohort|Excluded)/.test(name)), [
        ['setStatsView', 'cohort'], ['setCohortMode', 'created'], ['setCohortStartQuarter', THIS_QUARTER], ['setCohortEndQuarter', THIS_QUARTER],
        ['setCohortClosedStartQuarter', THIS_QUARTER], ['setCohortClosedEndQuarter', THIS_QUARTER], ['setCohortLastN', 30],
        ...DEFAULT_LEAD_FILTER_WRITES,
    ]);

    const sourceOnly = createRig({ link: { version: 1, mode: 'statistics', group: 'grp-b', sprint: '41', stats: 'projectTrack', from: '40', to: '41' }, options: { engLoadsTasks: false } });
    sourceOnly.tick();
    assert.deepEqual(sourceOnly.take().pop(), ['commitSprintSelection', { id: 41, name: 'Sprint 41', state: 'active' }, { groupId: 'grp-b', teams: undefined, projectTrackRange: true }]);
    commitScope(sourceOnly, { group: 'grp-b', sprint: 41 });
    sourceOnly.tick();
    assert.deepEqual(sourceOnly.take().filter(([name]) => /^setExcluded/.test(name)), [['setExcludedCapacityStartSprintId', '40'], ['setExcludedCapacityEndSprintId', '41']]);
    sourceOnly.tick();
    sourceOnly.tick();
    sourceOnly.tick();
    assert.deepEqual(sourceOnly.take(), [], 'no Teams or facets where no task list loads');
    assert.deepEqual(sourceOnly.store.log.at(-1), ['finish', 'done', []]);
});

test('a Lead Times link writes its own mode selection and resets the others to their defaults', () => {
    const written = (link) => {
        const rig = createRig({ link: { version: 1, mode: 'statistics', group: 'grp-a', sprint: '41', stats: 'cohort', teams: ['t1'], ...link } });
        rig.tick();
        rig.take();
        rig.tick();
        return rig.take().filter(([name]) => /^setCohort/.test(name) && !LEAD_FILTER_SETTERS.includes(name));
    };
    assert.deepEqual(written({ lead: 'closed', from: '2025Q4', to: THIS_QUARTER }), [
        ['setCohortMode', 'closed'], ['setCohortStartQuarter', THIS_QUARTER], ['setCohortEndQuarter', THIS_QUARTER],
        ['setCohortClosedStartQuarter', '2025Q4'], ['setCohortClosedEndQuarter', THIS_QUARTER], ['setCohortLastN', 30],
    ]);
    assert.deepEqual(written({ lead: 'last_n', n: 50 }), [
        ['setCohortMode', 'last_n'], ['setCohortStartQuarter', THIS_QUARTER], ['setCohortEndQuarter', THIS_QUARTER],
        ['setCohortClosedStartQuarter', THIS_QUARTER], ['setCohortClosedEndQuarter', THIS_QUARTER], ['setCohortLastN', 50],
    ]);
});

test('a Lead Times link writes its Project, exclusions, statuses and Group By; a status the mode hides keeps its default', () => {
    const filterWrites = (link) => {
        const rig = createRig({ link: { version: 1, mode: 'statistics', group: 'grp-a', sprint: '41', stats: 'cohort', teams: ['t1'], ...link } });
        rig.tick();
        rig.take();
        rig.tick();
        return rig.take().filter(([name]) => LEAD_FILTER_SETTERS.includes(name));
    };
    assert.deepEqual(filterWrites({ lead: 'closed', from: '2025Q4', to: THIS_QUARTER, lproject: 'PROJ_A', lexclude: ['adhoc'], lstatus: ['killed', 'incomplete'], lgroupby: 'month' }), [
        ['setCohortProjectFilter', 'PROJ_A'], ['setCohortExcludeAdHoc', true], ['setCohortExcludeCapacity', false], ['setCohortGroupBy', 'month'],
        ['setCohortStatusToggles', { done: false, open: true, killed: true, incomplete: true, postponed: false }],
    ]);
    assert.deepEqual(filterWrites({ from: THIS_QUARTER, to: THIS_QUARTER, lexclude: [], lstatus: ['done', 'postponed'] }), [
        ['setCohortProjectFilter', 'all'], ['setCohortExcludeAdHoc', false], ['setCohortExcludeCapacity', false], ['setCohortGroupBy', 'quarter'],
        ['setCohortStatusToggles', { done: true, open: false, killed: false, incomplete: false, postponed: true }],
    ]);
    assert.deepEqual(filterWrites({ lead: 'last_n', n: 30 }), DEFAULT_LEAD_FILTER_WRITES);
});

test('a link for another Statistics view writes no Lead Times filters', () => {
    const rig = createRig({ link: { version: 1, mode: 'statistics', group: 'grp-a', sprint: '41', stats: 'teams', teams: ['t1'] } });
    rig.tick();
    rig.take();
    rig.tick();
    assert.deepEqual(rig.take().filter(([name]) => LEAD_FILTER_SETTERS.includes(name)), []);
});

test('a Sprint range is ordered by the catalog start dates, not by the Sprint names', () => {
    const sprints = [
        { id: 61, name: 'Sprint 9', state: 'closed', startDate: '2026-01-05' },
        { id: 62, name: 'Sprint 10', state: 'closed', startDate: '2026-02-02' },
        { id: 63, name: 'Sprint 11', state: 'active', startDate: '2026-03-02' },
    ];
    const rig = createRig({
        link: { version: 1, mode: 'statistics', group: 'grp-a', sprint: '63', stats: 'excludedCapacity', from: '61', to: '62' },
        options: { selectedSprint: 63, sprintCatalogState: { authority: 'validated', status: 'ready', validatedSnapshot: {}, availableSprints: sprints }, engLoadsTasks: false },
    });
    rig.tick();
    rig.take();
    rig.tick();
    assert.deepEqual(rig.take().filter(([name]) => /^setExcluded/.test(name)), [['setExcludedCapacityStartSprintId', '61'], ['setExcludedCapacityEndSprintId', '62']]);
    rig.tick();
    rig.tick();
    assert.deepEqual(rig.store.log.at(-1), ['finish', 'done', []], 'alphabetical order would have made the range invalid and reported the mode');
});

test('an invalid or newer link that never became pending reports one rejected apply event on the recipient surface', () => {
    for (const [search, activeEngMode, sourceSurface] of [['?v=2&mode=board', 'planning', 'planning'], ['?v=01&mode=board', 'catch-up', 'catch_up'], ['?v=2', 'board', 'board']]) {
        const rig = createRig({ search, options: { activeEngMode } });
        assert.equal(rig.store.snapshot().entry, null);
        rig.tick();
        rig.flush(true);
        rig.tick();
        rig.flush(true);
        assert.deepEqual(rig.tracked, [{ workflowAction: 'apply_link', result: 'rejected', sourceSurface }], search);
    }
    const absent = createRig({});
    absent.tick();
    absent.flush(true);
    assert.deepEqual(absent.tracked, [], 'no link, no event');
});

test('an apply that the store already ended reports no apply event', () => {
    const rig = createRig({ link: LINK });
    Object.defineProperty(rig.o, 'planningReviewBusy', { get() { rig.store.module.finishShareView('dropped', ['sprint']); return true; }, configurable: true });
    rig.tick();
    rig.flush(true);
    assert.deepEqual(rig.store.log, [['finish', 'dropped', ['sprint']]], 'the first ending stands');
    assert.deepEqual(rig.tracked, [], 'only the call that ended the apply reports it');
});

test('the facet option ids are read from the facet model', () => {
    const rig = createRig({ link: LINK });
    assert.deepEqual(rig.readFacetOptionIds(rig.o.engCatchUpFacetModel), {
        status: ['In Progress', 'To Do', 'Done'], priority: ['Blocker', 'Major'], track: ['Committed', 'Flexible'],
    });
    assert.deepEqual(rig.readFacetOptionIds(undefined), { status: [], priority: [], track: [] });
});


test('cold focus reached before the running bound succeeds and never scrolls after cleanup', () => {
    const rig = createRig({ link: { ...LINK, focus: { kind: 'epic', key: 'PROJ-1' } } });
    rig.tick(); commitScope(rig); rig.tick(); rig.tick(); finishLoad(rig);
    rig.tick(); rig.tick(); rig.tick();
    const handle = rig.revealLog[0];
    assert.ok(handle, 'own data starts the reveal');
    handle.options.onReached();
    rig.tick(19999);
    assert.equal(handle.cancelled, false);
    rig.tick(1);
    assert.equal(handle.cancelled, true);
    assert.deepEqual(rig.store.log.at(-1), ['finish', 'done', []]);
    rig.flush(); rig.flush();
    assert.deepEqual(rig.tracked.map(event => event.result), ['success']);
});

test('cold alignment stops on trusted input or a changed scope', () => {
    for (const change of [o => { o.selectedSprint = 41; }, o => { o.activeGroupId = 'grp-a'; }, o => { o.activeEngMode = 'planning'; }, o => { o.selectedView = 'epm'; }, o => { o.pendingConnectionRecoveryRef.current = {}; }]) {
        const rig = createRig({ link: { ...LINK, focus: { kind: 'epic', key: 'PROJ-1' } } });
        rig.tick(); commitScope(rig); rig.tick(); rig.tick(); finishLoad(rig);
        rig.tick(); rig.tick(); rig.tick();
        const handle = rig.revealLog[0];
        assert.ok(handle);
        const previous = rig.o;
        // Replace the actual options fields between controller ticks: the live predicate must see them.
        change(previous);
        assert.equal(handle.options.isCancelled(), true);
    }
});

function deferredPlanningGuard() {
    const requests = [];
    return { requests, guard: callback => new Promise(resolve => requests.push({ respond(allowed) { if (allowed) callback(); resolve(allowed); } })) };
}
const settlePlanningGuard = async () => { await Promise.resolve(); await Promise.resolve(); };

test('a scope-changing link waits for Planning permission without starting stages or timing out', async () => {
    const guard = deferredPlanningGuard();
    const rig = createRig({ link: LINK, options: { guardPlanningScopeChange: guard.guard } });
    rig.tick();
    assert.equal(guard.requests.length, 1);
    assert.deepEqual(rig.take(), []);
    assert.deepEqual(rig.store.log, []);
    assert.equal(rig.controller.isPaused(), true);
    rig.o.planningReviewBusy = true; // Save chosen inside the scope dialog is still pending.
    rig.tick(120000);
    assert.deepEqual(rig.take(), []);
    assert.equal(rig.store.snapshot().phase, 'pending');
    guard.requests[0].respond(true);
    await settlePlanningGuard();
    assert.deepEqual(rig.take(), [], 'the permission result waits for pending Save state to settle');
    assert.equal(rig.controller.isPaused(), true, 'dialog/save settlement is still protected from interaction cancellation');
    rig.o.planningReviewBusy = false;
    rig.tick();
    assert.deepEqual(rig.take().map(([name]) => name), ['setSelectedView', 'setActiveGroupId', 'commitSprintSelection']);
    assert.equal(rig.controller.isPaused(), false);
    rig.tick();
    assert.equal(guard.requests.length, 1);
    assert.deepEqual(rig.take(), [], 'scope is committed once');
});

test('Stay cancels a scope-changing link without changing the mounted Planning scope', async () => {
    const guard = deferredPlanningGuard();
    const rig = createRig({ link: LINK, options: { guardPlanningScopeChange: guard.guard } });
    rig.tick();
    guard.requests[0].respond(false);
    await settlePlanningGuard();
    assert.deepEqual(rig.take(), []);
    assert.equal(rig.store.snapshot().phase, 'cancelled');
    assert.equal(rig.o.activeGroupId, 'grp-a');
    assert.equal(rig.o.selectedSprint, 41);
    assert.equal(rig.controller.isPaused(), false);
});

test('same-scope mode and filter changes do not prompt for the Planning draft', () => {
    let guards = 0;
    const rig = createRig({ link: { ...LINK, group: 'grp-a', sprint: '41' }, options: { guardPlanningScopeChange() { guards++; throw new Error('same-scope guard'); } } });
    rig.tick(); rig.take(); rig.tick();
    assert.equal(guards, 0);
    assert.ok(rig.take().some(([name, value]) => name === 'setSearchQuery' && value === 'login'));
});

test('a superseded link or terminal auth lock cannot use a late Planning permission', async () => {
    for (const supersede of [true, false]) {
        const guard = deferredPlanningGuard();
        const rig = createRig({ link: LINK, options: { guardPlanningScopeChange: guard.guard } });
        rig.tick();
        const priorWindow = globalThis.window;
        try {
            if (supersede) rig.store.module.finishShareView('cancelled');
            else { globalThis.window = { __JEP_AUTH_REQUIRED__: { locked: true } }; rig.tick(); }
            guard.requests[0].respond(true);
            await settlePlanningGuard();
            assert.deepEqual(rig.take(), []);
            assert.equal(rig.store.snapshot().phase, supersede ? 'cancelled' : 'dropped');
        } finally { globalThis.window = priorWindow; }
    }
});

test('permission for a replaced link never authorizes its replacement', async () => {
    const guard = deferredPlanningGuard();
    const rig = createRig({ link: LINK, options: { guardPlanningScopeChange: guard.guard } });
    rig.tick();
    rig.store.replaceLink({ ...LINK, group: 'grp-b', sprint: '41' });
    guard.requests[0].respond(true);
    await settlePlanningGuard();
    assert.deepEqual(rig.take(), []);
    rig.tick();
    assert.equal(guard.requests.length, 2, 'the new entry obtains its own scope decision');
    assert.deepEqual(rig.take(), []);
    guard.requests[1].respond(false);
    await settlePlanningGuard();
    assert.equal(rig.store.snapshot().phase, 'cancelled');
    assert.deepEqual(rig.take(), []);
});

test('a scope guard rejection or exception fails closed without scope writes', async () => {
    for (const guardPlanningScopeChange of [() => { throw new Error('guard unavailable'); }, () => Promise.reject(new Error('guard unavailable'))]) {
        const rig = createRig({ link: LINK, options: { guardPlanningScopeChange } });
        rig.tick(); await settlePlanningGuard();
        assert.deepEqual(rig.take(), []);
        assert.equal(rig.store.snapshot().phase, 'cancelled');
    }
});

test('wrong-era Board links clear the prior strict scope and report the unavailable mode', () => {
    for (const [scope, readiness] of [['component', { componentReadiness: 'scope_model_mismatch', allocationReadiness: 'ready', allWorkReadiness: 'ready' }], ['allocation', { componentReadiness: 'ready', allocationReadiness: 'scope_model_mismatch', allWorkReadiness: 'ready' }]]) {
        const rig = createRig({ link: { version: 1, mode: 'board', group: 'grp-a', sprint: '41', scope }, options: { engSprintSelectorState: readiness } });
        rig.tick(); rig.take(); rig.tick();
        assert.deepEqual(rig.take().filter(([name]) => name === 'setBoardStrictScope'), [['setBoardStrictScope', '']]);
        for (let step = 0; step < 4; step++) rig.tick();
        assert.deepEqual(rig.store.log.at(-1), ['finish', 'partial', ['mode']]);
    }
});

test('real Board readiness clears a prior All work scope for wrong-era links with incomplete setup', () => {
    for (const [workModel, scope] of [['rnd_2027', 'component'], ['legacy', 'allocation']]) {
        for (const setup of [
            { group: { board: { columns: [] }, teamIds: ['t1'] }, savedProjects: ['PROJECT'] },
            { group: { board: { columns: [{ id: 'todo' }] }, teamIds: ['t1'] }, savedProjects: [] },
        ]) {
            const rig = createRig({ link: { version: 1, mode: 'board', group: 'grp-a', sprint: '41', scope } });
            let strictScope = 'all_work';
            rig.o.setBoardStrictScope = value => { strictScope = value; rig.log.push(['setBoardStrictScope', value]); };
            rig.o.engSprintSelectorState = rig.resolveEngSprintSelectorState({
                boardMode: true, catalogReady: true, bootstrapStatus: 'ready', capability: true,
                groupsLoading: false, groupsFailed: false, savedBoardId: '', workModel, ...setup,
            });
            rig.tick(); rig.take(); rig.tick();
            assert.equal(strictScope, '', `${workModel}: wrong-era link falls back to Sprint despite incomplete setup`);
            assert.deepEqual(rig.take().filter(([name]) => name === 'setBoardStrictScope'), [['setBoardStrictScope', '']]);
            for (let step = 0; step < 4; step++) rig.tick();
            assert.deepEqual(rig.store.log.at(-1), ['finish', 'partial', ['mode']]);
        }
    }
});

test('real Board readiness holds wrong-era links until catalog and configuration metadata settle', () => {
    for (const [workModel, scope] of [['rnd_2027', 'component'], ['legacy', 'allocation']]) {
        for (const pending of [{ catalogReady: false }, { bootstrapStatus: 'loading' }, { groupsLoading: true }]) {
            const rig = createRig({ link: { version: 1, mode: 'board', group: 'grp-a', sprint: '41', scope } });
            const input = {
                boardMode: true, catalogReady: true, bootstrapStatus: 'ready', capability: true,
                groupsLoading: false, groupsFailed: false, savedBoardId: '', savedProjects: ['PROJECT'],
                group: { board: { columns: [] }, teamIds: ['t1'] }, workModel,
            };
            rig.o.engSprintSelectorState = rig.resolveEngSprintSelectorState({ ...input, ...pending });
            rig.tick(); rig.take(); rig.tick();
            assert.deepEqual(rig.take(), [], 'unresolved metadata cannot apply or drop the link scope');
            assert.equal(rig.store.snapshot().phase, 'running');
            rig.o.engSprintSelectorState = rig.resolveEngSprintSelectorState(input);
            rig.tick();
            assert.deepEqual(rig.take().filter(([name]) => name === 'setBoardStrictScope'), [['setBoardStrictScope', '']]);
            for (let step = 0; step < 4; step++) rig.tick();
            assert.deepEqual(rig.store.log.at(-1), ['finish', 'partial', ['mode']]);
        }
    }
});

// ---- My Team (#311) -------------------------------------------------------------------------

const MY_TEAM_LINK = { version: 1, mode: 'my-team', group: 'grp-b', sprint: '2026Q4', team: 't3' };
const VALUE_SPRINTS = [{ id: 51, name: '2026Q4', state: 'active' }, { id: 50, name: '2026Q3', state: 'closed' }];

// What React would have committed after the My Team scope callback.
function commitMyTeam(rig, { group = 'grp-b', sprint = 51, value = '2026Q4', team = 't3', settled = true } = {}) {
    const { o } = rig;
    o.activeGroupId = group;
    o.selectedSprint = sprint;
    o.activeGroupRef.current = group;
    o.myTeamSprintValue = value;
    o.myTeamTeamId = team;
    o.myTeamSettled = settled;
    o.activeEngMode = 'my-team';
}

test('My Team: an admitted Sprint value commits group, value, id and Team in one callback, then sets the mode without Planning hydration', () => {
    const rig = createRig({ link: MY_TEAM_LINK, options: { sprintCatalogState: { authority: 'validated', status: 'ready', validatedSnapshot: {}, availableSprints: VALUE_SPRINTS } } });
    rig.tick();
    assert.deepEqual(rig.take(), [
        ['setSelectedView', 'eng'], ['setActiveGroupId', 'grp-b'],
        ['commitMyTeamScope', { sprintValue: '2026Q4', sprintId: 51, sprintName: '2026Q4', teamId: 't3' }],
    ]);
    commitMyTeam(rig);
    rig.o.planningHydratedScopeRef.current = 'never';
    rig.tick();
    assert.deepEqual(rig.take(), [['setShowPlanning', false], ['setShowStats', false], ['setShowBoard', false], ['setShowMyTeam', true]]);
    rig.tick();
    rig.tick();
    assert.deepEqual(rig.store.log.at(-1), ['finish', 'done', []]);
    rig.flush();
    assert.equal(rig.tracked[0].sourceSurface, 'my_team');
});

test('My Team: an unmatched Sprint value (a settled sibling miss too) commits the current active Sprint and finishes partial with the not-found notice', () => {
    const sprintCatalogState = { authority: 'validated', status: 'ready', validatedSnapshot: {}, availableSprints: [{ id: 60, name: '2027Q1', state: 'active' }, { id: 50, name: '2026Q3', state: 'closed' }] };
    const rig = createRig({ link: MY_TEAM_LINK, options: { sprintCatalogState } });
    rig.tick();
    assert.deepEqual(rig.take().at(-1), ['commitMyTeamScope', { sprintValue: '2027Q1', sprintId: 60, sprintName: '2027Q1', teamId: 't3' }]);
    commitMyTeam(rig, { sprint: 60, value: '2027Q1' });
    rig.tick();
    rig.tick();
    rig.tick();
    assert.deepEqual(rig.store.log.at(-1), ['finish', 'partial', ['sprintNotFound']]);
    const { shareViewNoticeMessage } = (() => { const loaded = { exports: {} }; new Function('module', 'exports', 'require', BUNDLE)(loaded, loaded.exports, () => ({})); return loaded.exports; })();
    assert.equal(shareViewNoticeMessage({ kind: 'partial', categories: ['sprintNotFound'] }), 'The requested Sprint was not found, so the current Sprint is shown.');
    assert.equal(shareViewNoticeMessage({ kind: 'partial', categories: ['sprintNotFound', 'teams'] }), 'The requested Sprint was not found, so the current Sprint is shown. Part of this link was not applied: Teams.');
});

test('My Team: a validated-empty catalog drops the link (no current Sprint to open on), as in every other ENG mode', () => {
    const rig = createRig({ link: MY_TEAM_LINK, options: { sprintCatalogState: { authority: 'validated', status: 'ready', validatedSnapshot: {}, availableSprints: [] } } });
    rig.tick();
    assert.equal(rig.log.some(([name]) => name === 'commitMyTeamScope'), false);
    assert.equal(rig.store.snapshot().phase, 'dropped');
});

test('My Team: a value held only by a sibling waits for the sibling, then maps to its id', () => {
    const rig = createRig({ link: MY_TEAM_LINK, options: { sprintCatalogState: { authority: 'validated', status: 'ready', validatedSnapshot: {}, availableSprints: [{ id: 50, name: '2026Q3', state: 'active' }] }, siblingsSettled: false } });
    rig.tick();
    assert.deepEqual(rig.take(), [], 'a sibling is still unanswered');
    rig.o.siblingSprints = [{ id: 77, name: '2026Q4', state: 'active', configurationId: 'legacy' }];
    rig.o.siblingsSettled = true;
    rig.tick(100);
    assert.deepEqual(rig.take().at(-1), ['commitMyTeamScope', { sprintValue: '2026Q4', sprintId: 77, sprintName: '2026Q4', teamId: 't3' }]);
});

test('My Team: a failed catalog drops the link and commits no scope', () => {
    const rig = createRig({ link: MY_TEAM_LINK, options: { sprintCatalogState: { authority: 'unknown', status: 'error', validatedSnapshot: null, availableSprints: VALUE_SPRINTS } } });
    rig.tick();
    assert.equal(rig.log.some(([name]) => name === 'commitMyTeamScope'), false);
    assert.equal(rig.store.snapshot().phase, 'dropped');
});

test('My Team: a rejected link Team is never requested; Stage B settles on the default-rule Team and the apply terminates', () => {
    const rig = createRig({ link: { ...MY_TEAM_LINK, team: 'foreign' }, options: { sprintCatalogState: { authority: 'validated', status: 'ready', validatedSnapshot: {}, availableSprints: VALUE_SPRINTS } } });
    rig.tick();
    assert.deepEqual(rig.take().at(-1), ['commitMyTeamScope', { sprintValue: '2026Q4', sprintId: 51, sprintName: '2026Q4', teamId: null }]);
    commitMyTeam(rig, { team: null, settled: false });
    rig.tick(100);
    assert.deepEqual(rig.take(), [], 'Stage B waits for the default-Team rule');
    commitMyTeam(rig, { team: 't4', settled: true });
    rig.tick(100);
    assert.deepEqual(rig.take().at(-1), ['setShowMyTeam', true]);
    rig.tick();
    rig.tick();
    assert.deepEqual(rig.store.log.at(-1), ['finish', 'partial', ['teams']]);
});

// ---- My Team (#311) Task 2b carry-overs: signed-out return, dirty Planning guard, explicit link Team over a late default ----

test('My Team: a signed-out return holds the link until the auth capsule is consumed, then resumes the same apply', () => {
    const rig = createRig({ link: MY_TEAM_LINK, options: { sprintCatalogState: { authority: 'validated', status: 'ready', validatedSnapshot: {}, availableSprints: VALUE_SPRINTS }, pendingShellAuthResumeRef: { current: { scopeKey: 'x' } } } });
    rig.tick();
    rig.tick(2000);
    assert.deepEqual(rig.take(), [], 'nothing applies while the capsule is pending');
    rig.o.pendingShellAuthResumeRef.current = null;
    rig.tick();
    assert.deepEqual(rig.take().at(-1), ['commitMyTeamScope', { sprintValue: '2026Q4', sprintId: 51, sprintName: '2026Q4', teamId: 't3' }]);
    commitMyTeam(rig);
    rig.tick(); rig.tick(); rig.tick();
    assert.deepEqual(rig.store.log.at(-1), ['finish', 'done', []]);
});

test('My Team: a dirty Planning review cancels the link and a refused Planning guard commits no My Team scope', async () => {
    const busy = createRig({ link: MY_TEAM_LINK, options: { planningReviewBusy: true } });
    busy.tick();
    assert.deepEqual(busy.store.log, [['finish', 'cancelled', []]]);
    assert.equal(busy.log.some(([name]) => name === 'commitMyTeamScope'), false);
    const guard = deferredPlanningGuard();
    const refused = createRig({ link: MY_TEAM_LINK, options: { guardPlanningScopeChange: guard.guard, sprintCatalogState: { authority: 'validated', status: 'ready', validatedSnapshot: {}, availableSprints: VALUE_SPRINTS } } });
    refused.tick();
    guard.requests[0].respond(false);
    await settlePlanningGuard();
    refused.tick();
    assert.equal(refused.log.some(([name]) => name === 'commitMyTeamScope' || name === 'setShowMyTeam'), false);
    assert.equal(refused.store.snapshot().phase, 'cancelled');
});

test('My Team: an explicit link Team wins over a late default; Stage B never settles on the default Team', () => {
    const rig = createRig({ link: MY_TEAM_LINK, options: { sprintCatalogState: { authority: 'validated', status: 'ready', validatedSnapshot: {}, availableSprints: VALUE_SPRINTS } } });
    rig.tick();
    rig.take();
    commitMyTeam(rig, { team: 't4', settled: true });
    rig.tick(100);
    assert.deepEqual(rig.take(), [], 'a late default Team t4 does not settle the link Team t3');
    commitMyTeam(rig, { team: 't3', settled: true });
    rig.tick(100);
    assert.deepEqual(rig.take().at(-1), ['setShowMyTeam', true]);
});
