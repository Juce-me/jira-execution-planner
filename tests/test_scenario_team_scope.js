const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const esbuild = require('esbuild');
const { createRuntime } = require('./react_hook_harness');

// The REAL useScenarioDraft is bundled; only its network, analytics and recovery neighbours are stubbed.
const STUBBED = ['../api/scenarioApi.js', '../api/authApi.js', '../api/useConnectionRecovery.js', '../analytics/dashboardAnalytics.js', './connectionScenarioRecovery.js'];
async function mountScenarioDraft(makeProps) {
    const runtime = createRuntime();
    const stubs = { runs: [], drafts: [] };
    const result = await esbuild.build({
        entryPoints: [path.resolve('frontend/src/scenario/useScenarioDraft.js')], bundle: true, write: false, platform: 'node', format: 'cjs', external: ['react'],
        plugins: [{ name: 'stubs', setup(build) {
            build.onResolve({ filter: /.*/ }, args => (STUBBED.includes(args.path) ? { path: args.path, namespace: 'stub' } : undefined));
            build.onLoad({ filter: /.*/, namespace: 'stub' }, args => ({ loader: 'js', contents: {
                '../api/scenarioApi.js': `const s = globalThis.__scenarioStubs; export const fetchScenarioRun = (...a) => s.run(...a); export const fetchScenarioDraft = (...a) => s.draft(...a);
                    export const fetchScenarioDraftVersion = () => {}; export const pollScenarioDraftEvents = () => {}; export const postScenarioRealtimeJson = () => {}; export const reloadScenarioDraftFromJira = () => {};
                    export const rollbackScenarioDraft = () => {}; export const saveScenarioDraftVersion = () => {};`,
                '../api/authApi.js': 'export const fetchCsrfToken = async () => ({ csrfToken: "t" });',
                '../api/useConnectionRecovery.js': 'export const settingsDiscardedRecoveryNotice = () => ({});',
                '../analytics/dashboardAnalytics.js': 'export const analyticsToken = v => String(v); export const bucketCount = v => v;',
                './connectionScenarioRecovery.js': 'export const applyScenarioConnectionRecovery = () => {}; export const useConnectionScenarioRecovery = () => {};',
            }[args.path] }));
        } }],
    });
    const module = { exports: {} };
    new Function('module', 'exports', 'require', 'globalThis', result.outputFiles[0].text)(module, module.exports, name => runtime.react && name === 'react' ? runtime.react : require(name), Object.assign(Object.create(globalThis), { __scenarioStubs: stubs }));
    let hook;
    return { stubs, render(overrides = {}) { runtime.begin(); hook = module.exports.useScenarioDraft({ ...makeProps(), ...overrides }); runtime.commit(); return hook; }, get result() { return hook; } };
}

function harnessProps(log) {
    const spy = name => (...args) => log.push([name, ...args]);
    const scenarioState = {
        setScenarioLoading: spy('loading'), setScenarioError: spy('error'), scenarioData: null, setScenarioData: spy('data'), scenarioLaneMode: 'team',
        scenarioTimelineRef: { current: null }, scenarioOverrides: {}, setScenarioOverrides: spy('overrides'), scenarioActiveDraftIdRef: { current: '' }, scenarioScopeKeyRef: { current: '' },
        scenarioDraftMeta: { savedOverrides: {} }, setScenarioDraftMeta: spy('meta'), setScenarioDraftEvents() {}, setScenarioDraftPresence() {}, setScenarioDraftLocks() {},
        setScenarioDraftRealtimeStatus() {}, setScenarioDraftLastEventNumber() {}, setScenarioEditMode() {}, scenarioUndoStackRef: { current: [] }, setScenarioUndoVersion() {},
    };
    return () => ({
        scenarioState, BACKEND_URL: 'https://synthetic.invalid', pendingConnectionRecoveryRef: { current: null }, releaseConnectionRecoveryOwnership() {},
        connectionRecoveryScenarioStartedRef: { current: false }, setConnectionRecoveryNotice() {}, setConnectionRecoveryStatus() {}, connectionRecoveryStagedRevision: 0,
        selectedSprint: '17', availableSprints: [{ id: '17' }], sprintsLoading: false, groupsLoading: false, activeGroupId: 'dept-a', showScenario: true, epmScenarioUnavailable: false,
        pendingShellAuthResumeRef: { current: null }, selectedSprintInfo: { name: 'Sprint 17' }, trackScenarioAction() {}, visibleControlGroups: [], selectedSprintState: 'future',
        isCompletedSprintSelected: false, registerSprintFetch: () => new AbortController(), cleanupSprintFetch() {}, activeGroup: { name: 'A' },
        activeGroupTeamIds: ['team-b', 'team-a'], teamOptions: [{ id: 'all' }, { id: 'team-b' }, { id: 'team-a' }], selectedTeamSet: new Set(), isAllTeamsSelected: true,
        excludedEpicSet: new Set(), workModel: 'legacy', workConfigurationId: '',
    });
}
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const tick = () => new Promise(resolve => setImmediate(resolve));
const installed = log => log.filter(([name]) => name === 'data' || name === 'overrides').length;

test('scenarioTeamScope: reconcile keeps only this Department, resolve posts only its ids in its order', async () => {
    const { reconcileScenarioTeamSelection, resolveScenarioTeamIds } = await import('../frontend/src/scenario/scenarioTeamScope.mjs');
    assert.deepEqual(reconcileScenarioTeamSelection(['all'], ['a', 'b']), ['all']);
    assert.deepEqual(reconcileScenarioTeamSelection(['b'], ['a', 'b']), ['b']);
    assert.deepEqual(reconcileScenarioTeamSelection(['old-1', 'old-2'], ['a', 'b']), ['all'], 'a previous Department subset never survives');
    assert.deepEqual(reconcileScenarioTeamSelection(['old-1', 'b'], ['a', 'b']), ['b']);
    assert.deepEqual(reconcileScenarioTeamSelection(['b'], []), ['all']);
    assert.deepEqual(resolveScenarioTeamIds({ isAllTeamsSelected: true, selectedTeamSet: new Set(), activeGroupTeamIds: ['b', 'a'] }), ['b', 'a']);
    assert.deepEqual(resolveScenarioTeamIds({ isAllTeamsSelected: false, selectedTeamSet: new Set(['a', 'old']), activeGroupTeamIds: ['b', 'a'] }), ['a']);
    assert.deepEqual(resolveScenarioTeamIds({ isAllTeamsSelected: false, selectedTeamSet: new Set(['old']), activeGroupTeamIds: ['b', 'a'] }), []);
    assert.deepEqual(resolveScenarioTeamIds({ isAllTeamsSelected: true, selectedTeamSet: new Set(), activeGroupTeamIds: [] }), []);
});

test('runScenario never posts an empty or previous-Department team list; all-teams equals the ids the ENG tasks request uses', async () => {
    const log = [], hook = await mountScenarioDraft(harnessProps(log));
    const posted = [];
    hook.stubs.run = async (_url, payload) => { posted.push(payload.filters.teams); return { issues: [] }; };
    hook.stubs.draft = async () => ({ activeDraft: null, versions: [] });
    hook.render();
    await hook.result.runScenario();
    // MRT008: `/api/tasks-with-team-name` receives `teamIds: activeGroupTeamIds`; all-teams posts the same list in the same order.
    assert.deepEqual(posted, [['team-b', 'team-a']]);
    for (const overrides of [
        { isAllTeamsSelected: false, selectedTeamSet: new Set(['team-from-previous-department']) },
        { activeGroupTeamIds: [], teamOptions: [{ id: 'all' }] },
    ]) {
        log.length = 0;
        hook.render(overrides);
        await hook.result.runScenario();
        assert.equal(posted.length, 1, 'no request is sent');
        assert.ok(log.some(([name, message]) => name === 'error' && /at least one Team of this Department/.test(message)));
    }
    hook.render({ isAllTeamsSelected: false, selectedTeamSet: new Set(['team-a', 'team-from-previous-department']) });
    await hook.result.runScenario();
    assert.deepEqual(posted[1], ['team-a']);
    assert.ok(posted.every(teams => teams.length > 0));
});

for (const [name, change] of [
    ['a Team change', { isAllTeamsSelected: false, selectedTeamSet: new Set(['team-a']) }],
    ['a Department change', { activeGroupId: 'dept-b', activeGroup: { name: 'B' }, activeGroupTeamIds: ['team-c'], teamOptions: [{ id: 'all' }, { id: 'team-c' }] }],
]) {
    test(`a compute resolved after ${name} installs nothing and is aborted`, async () => {
        const log = [], hook = await mountScenarioDraft(harnessProps(log)), pending = deferred();
        let signal;
        hook.stubs.run = async (_url, _payload, options) => { signal = options.signal; return pending.promise; };
        hook.stubs.draft = async () => ({ activeDraft: null, versions: [] });
        hook.render();
        const run = hook.result.runScenario();
        hook.render(change);
        assert.equal(signal.aborted, true, 'the controller is aborted on the scope change');
        pending.resolve({ issues: [{ key: 'SAMPLE-1' }] });
        await run;
        assert.equal(installed(log), 0);
        assert.equal(log.filter(([n, v]) => n === 'loading' && v === true).length, 1);
    });

    test(`a draft read resolved after ${name} installs nothing`, async () => {
        const log = [], hook = await mountScenarioDraft(harnessProps(log)), pending = deferred();
        hook.stubs.run = async () => ({ issues: [] });
        hook.stubs.draft = async () => pending.promise;
        hook.render();
        const run = hook.result.runScenario();
        await tick();
        assert.equal(log.some(([n]) => n === 'data'), true, 'the run result itself was current');
        const before = log.length;
        hook.render(change);
        pending.resolve({ activeDraft: { draftId: 'draft-1', overrides: {}, versionNumber: 1, draftRevision: 1 }, versions: [{}] });
        await run;
        assert.equal(log.slice(before).filter(([n]) => n === 'overrides' || n === 'meta').length, 0, 'the stale draft is not installed');
    });
}

test('an ENG-fallback Department (no configured Teams) keeps its in-flight compute while task-derived Team options load', async () => {
    const log = [], hook = await mountScenarioDraft(harnessProps(log)), pending = deferred();
    let signal;
    hook.stubs.run = async (_url, _payload, options) => { signal = options.signal; return pending.promise; };
    hook.stubs.draft = async () => ({ activeDraft: null, versions: [] });
    const fallback = { activeGroupTeamIds: [], teamOptions: [{ id: 'all' }, { id: 'team-x' }] };
    hook.render(fallback);
    const run = hook.result.runScenario();
    hook.render({ activeGroupTeamIds: [], teamOptions: [{ id: 'all' }, { id: 'team-x' }, { id: 'team-y' }] });
    assert.equal(signal.aborted, false, 'task-derived Team ids are not part of the scope signature');
    pending.resolve({ issues: [{ key: 'SAMPLE-1' }] });
    await run;
    assert.ok(installed(log) > 0, 'the compute result installs');
});

test('scenarioSelectedTeamKey compares Team ids by value, so a same-ids reconciliation is not a Team change', async () => {
    const { scenarioSelectedTeamKey } = await import('../frontend/src/scenario/scenarioTeamScope.mjs');
    assert.equal(scenarioSelectedTeamKey(['b', 'a']), scenarioSelectedTeamKey(['a', 'b']));
    assert.equal(scenarioSelectedTeamKey(['a']), scenarioSelectedTeamKey(['a']), 'a new array with the same ids');
    assert.equal(scenarioSelectedTeamKey(['all']), scenarioSelectedTeamKey([]));
    assert.notEqual(scenarioSelectedTeamKey(['a']), scenarioSelectedTeamKey(['b']));
    assert.notEqual(scenarioSelectedTeamKey(['all']), scenarioSelectedTeamKey(['a']));
});

test('the Sprint/Team stale-data clear is keyed on the Team ids by value and not on the view', () => {
    const source = require('node:fs').readFileSync(path.resolve('frontend/src/dashboard.jsx'), 'utf8');
    assert.match(source, /setScenarioData\(null\);\s*setScenarioError\(''\);\s*\}, \[selectedSprint, scenarioSelectedTeamsKey\]\);/);
    assert.doesNotMatch(source, /\}, \[selectedSprint, selectedTeams\]\);/);
});

test('a Scenario bar click no longer looks up an ENG list row by data-task-key', () => {
    const source = require('node:fs').readFileSync(path.resolve('frontend/src/scenario/ScenarioView.jsx'), 'utf8');
    assert.doesNotMatch(source, /data-task-key/);
    assert.match(source, /scenarioWasDraggedRef\.current = false; return;/);
});
