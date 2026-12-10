const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');
const { createRuntime } = require('./react_hook_harness');

// Task 2a (#311): the fifth ENG mode's mechanics with the entry closed. The sites are enumerated from the
// source at execution time (line numbers drift); each semantic fallback is checked, not a flag count.
const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'frontend', 'src');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const dashboard = () => read('frontend/src/dashboard.jsx');
const FLAGS = ['showStats', 'showPlanning', 'showBoard', 'showMyTeam'];
const MODE_OF = { showStats: 'statistics', showPlanning: 'planning', showBoard: 'board', showMyTeam: 'my-team' };

function bundle(contents) {
    const code = esbuild.buildSync({ stdin: { contents, resolveDir: SRC }, bundle: true, write: false, format: 'cjs', platform: 'node', external: ['react'] }).outputFiles[0].text;
    return code;
}

function loadWithRuntime(contents, runtime) {
    const loaded = { exports: {} };
    new Function('module', 'exports', 'require', bundle(contents))(loaded, loaded.exports, (name) => (name === 'react' ? runtime.react : require(name)));
    return loaded.exports;
}

function statement(source, start) {
    const index = source.indexOf(start);
    assert.ok(index >= 0, `missing: ${start}`);
    return source.slice(index, source.indexOf(';', index) + 1);
}

function block(source, start, end) {
    const index = source.indexOf(start);
    assert.ok(index >= 0, `missing: ${start}`);
    return source.slice(index, source.indexOf(end, index + start.length) + end.length);
}

test('deriveActiveEngMode: the 4x4 mutual-exclusion matrix pins statistics > planning > board > my-team > catch-up', async () => {
    const { deriveActiveEngMode } = await import('../frontend/src/eng/engModeState.js');
    assert.equal(deriveActiveEngMode({}), 'catch-up');
    for (const row of FLAGS) {
        for (const column of FLAGS) {
            const flags = { [row]: true, [column]: true };
            const winner = FLAGS.find((flag) => flags[flag]);
            assert.equal(deriveActiveEngMode(flags), MODE_OF[winner], `${row} + ${column}`);
        }
    }
    assert.equal(deriveActiveEngMode({ showMyTeam: true }), 'my-team');
});

test('useEngModeState: entering My Team clears the other three flags, and each other mode clears My Team', () => {
    const runtime = createRuntime();
    const { useEngModeState } = loadWithRuntime("export { useEngModeState } from './eng/engModeState.js';", runtime);
    const calls = [];
    const props = (flags) => ({
        showPlanning: false, showStats: false, showBoard: false, showMyTeam: false, ...flags,
        setShowPlanning: (value) => calls.push(['planning', value]), setShowStats: (value) => calls.push(['stats', value]),
        setShowBoard: (value) => calls.push(['board', value]), setShowMyTeam: (value) => calls.push(['myTeam', value]),
        trackSelectContent: () => {},
    });
    const render = (flags) => { runtime.begin(); const result = useEngModeState(props(flags)); runtime.commit(); return result; };
    render({});
    calls.length = 0;
    assert.equal(render({ showMyTeam: true }).activeEngMode, 'my-team');
    assert.deepEqual(calls, [['planning', false], ['stats', false], ['board', false]]);
    for (const flag of ['showPlanning', 'showStats', 'showBoard']) {
        render({});
        calls.length = 0;
        render({ [flag]: true });
        assert.ok(calls.some(([name, value]) => name === 'myTeam' && value === false), `${flag} clears My Team`);
    }
    calls.length = 0;
    const { applyEngMode } = render({});
    applyEngMode('my-team');
    assert.deepEqual(calls, [['planning', false], ['stats', false], ['board', false], ['myTeam', true]]);
    calls.length = 0;
    applyEngMode('board');
    assert.deepEqual(calls.find(([name]) => name === 'myTeam'), ['myTeam', false]);
});

test('test_entry_stays_closed_until_2b: no link, capsule or restored preference can open My Team', async () => {
    const { isMyTeamEntryOpen } = await import('../frontend/src/myTeam/myTeamEntry.js');
    const { SHARE_VIEW_MODES, isShareViewMode } = await import('../frontend/src/shareView/viewDefaults.js');
    const { decodeShareView } = await import('../frontend/src/shareView/codec.js');
    assert.equal(isMyTeamEntryOpen(), false);
    assert.equal(SHARE_VIEW_MODES.includes('my-team'), false);
    assert.equal(isShareViewMode('my-team'), false);
    const decoded = decodeShareView('?v=1&mode=my-team&group=g-1&sprint=2026Q4&team=t-1');
    assert.equal(decoded.state.mode, 'catch-up', 'an unknown mode while closed');
    assert.equal(Object.hasOwn(decoded.state, 'team'), false);
    assert.ok(decoded.reported.includes('mode'));
    const authResume = read('frontend/src/api/authResumeState.js');
    assert.match(authResume, /const ENG_MODES = new Set\(\['catch-up', 'planning', 'statistics', 'scenario', 'board'\]\);/);
    assert.equal((authResume.match(/!isEngMode\(/g) || []).length, 2, 'both validators consult the closed-entry predicate');
    assert.match(authResume, /const isEngMode = mode => ENG_MODES\.has\(mode\) \|\| \(mode === 'my-team' && isMyTeamEntryOpen\(\)\);/);
    const source = dashboard();
    assert.match(source, /const \[showMyTeam, setShowMyTeam\] = useState\(savedPrefsRef\.current\.showMyTeam === true && isMyTeamEntryOpen\(\)\);/);
    assert.match(source, /\(resume\.engMode === 'my-team' && !isMyTeamEntryOpen\(\)\)/);
});

test('openMyTeamEntryForTests is confined to tests/: no production module references it', () => {
    const offenders = [];
    const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(js|jsx|mjs)$/.test(entry.name) && fs.readFileSync(full, 'utf8').includes('openMyTeamEntryForTests')) offenders.push(path.relative(ROOT, full));
    });
    walk(SRC);
    assert.deepEqual(offenders, ['frontend/src/myTeam/myTeamEntry.js'], 'only the defining module names it');
    const entry = read('frontend/src/myTeam/myTeamEntry.js');
    assert.equal((entry.match(/openMyTeamEntryForTests/g) || []).length, 1, 'defined once, never called in production');
});

test('every dashboard.jsx line naming showBoard either names My Team or is a Board-only site', () => {
    const lines = dashboard().split('\n');
    // Board-only sites: their behavior belongs to the Board and must not widen to My Team.
    const BOARD_ONLY = [
        [/const \[showBoard, setShowBoard\] = useState\(/, 'the Board flag itself'],
        [/const boardScopeRequested = selectedView === 'eng' && showBoard/, 'Board strict scope request'],
        [/if \(selectedView !== 'eng' \|\| !showBoard\) setBoardStrictScope\(''\)/, 'Board strict scope reset'],
        [/boardMode: selectedView === 'eng' && showBoard,/, 'Board Sprint selector state'],
        [/^\s*selectedView, showBoard, sprintCatalogReady,/, 'Board Sprint selector memo deps'],
        [/const query = showBoard \? '' :/, 'Board runs its own Epic-level search'],
        [/useStrictEngBoardPresentation\(/, 'Board presentation'],
        [/if \(showBoard\) return boardJira(?:Epic|Story)Keys;/, 'Board export keys (the My Team line precedes it)'],
        [/showBoard=\{showBoard\}/, 'EngModeControl prop (the My Team segment is Task 2b)'],
        [/\{selectedView === 'eng' && showBoard && engWorkspaceConfigured && \(/, 'Board render gate'],
        [/readingScopeKey: JSON\.stringify\(\[selectedView, epmSurface, showBoard, showStats,/, 'reading position of the ENG task list, which My Team never renders'],
    ];
    const offenders = [];
    let bareDeps = 0;
    lines.forEach((line, index) => {
        if (!/\bshowBoard\b|setShowBoard\b/.test(line)) return;
        // A setter clears My Team within the next two lines (the EPM eviction clears it after setSelectedView, whose order is pinned).
        if (/showMyTeam|setShowMyTeam/.test(line) || /setShowMyTeam/.test(lines.slice(index + 1, index + 3).join('\n'))) return;
        if (BOARD_ONLY.some(([pattern]) => pattern.test(line))) return;
        if (/^\s*showBoard,$/.test(line) && /^\s*showPlanning,$/.test(lines[index + 1] || '')) { bareDeps += 1; return; }
        offenders.push(`${index + 1}: ${line.trim()}`);
    });
    assert.deepEqual(offenders, []);
    assert.equal(bareDeps, 1, 'only the visibleTasks memo deps keep a bare showBoard (Board search)');
});

test('mode sites: Catch Up fall-throughs exclude My Team', () => {
    const source = dashboard();
    assert.match(source, /const isCatchUpMode = selectedView === 'eng' && !showPlanning && !showStats && !showBoard && !showMyTeam;/);
    assert.match(source, /const isEpicRefreshMode = selectedView === 'eng' && !showStats && !showBoard && !showMyTeam;/);
    assert.match(statement(source, 'const shouldRenderEngTaskList ='), /!showBoard && !showMyTeam && /);
    assert.match(statement(source, 'const quarterNoticeScope ='), /selectedView === 'eng' && !showStats && !showMyTeam && !\(showBoard && boardStrictScope\)/);
    assert.match(source, /\{selectedView === 'eng' && !showBoard && !showMyTeam && !isCompletedSprintSelected && engWorkspaceConfigured && \(/, 'the capacity panel gate');
    assert.match(source, /if \(!recoveringPlan && \(selectedView !== 'eng' \|\| isStatsSourceOnlyStatsView \|\| boardScopeRequested \|\| showMyTeam\)\) return;/, 'the ordinary Department task load');
    assert.match(source, /engLoadsTasks: selectedView === 'eng' && !isStatsSourceOnlyStatsView && !boardScopeRequested && !showMyTeam,/);
    assert.match(source, /if \(showMyTeam\) return \[\];\n\s*if \(showBoard\) return boardJiraEpicKeys;/);
    assert.match(source, /if \(showMyTeam\) return \[\];\n\s*if \(showBoard\) return boardJiraStoryKeys;/);
});

test('mode sites: every token ternary names my-team before its Catch Up default', () => {
    const source = dashboard();
    assert.match(source, /engMode: showPlanning \? 'planning' : showStats \? 'statistics' : scenarioSurfaceActive \? 'scenario' : showBoard \? 'board' : showMyTeam \? 'my-team' : 'catch-up',/, 'auth resume capsule');
    assert.match(source, /viewMode: showPlanning \? 'planning' : showStats \? 'statistics' : scenarioSurfaceActive \? 'scenario' : showBoard \? 'board' : showMyTeam \? 'my-team' : 'catch-up',/, 'connection recovery');
    assert.match(source, /const statusTransitionSourceSurface = showPlanning \? 'planning' : showBoard \? 'board' : showMyTeam \? 'my_team' : 'catch_up';/);
    assert.match(source, /sourceSurface=\{[^\n]*showBoard \? 'board' : showMyTeam \? 'my_team' : 'catch_up'\)\}/);
    assert.match(source, /deriveActiveEngMode\(\{ showStats, showPlanning, showBoard, showMyTeam \}\)/, 'onboarding surface');
    assert.match(read('frontend/src/analytics/dashboardAnalytics.js'), /const engMode = showStats \? 'statistics' : showPlanning \? 'planning' : showBoard \? 'board' : showMyTeam \? 'my_team' : 'catch_up';/);
});

test('mode sites: preferences, snapshots, resume and onboarding carry or clear the flag', () => {
    const source = dashboard();
    const prefs = block(source, 'saveUiPrefs({\n', ']);');
    assert.equal((prefs.match(/\bshowMyTeam\b/g) || []).length, 2, 'written and a dependency');
    assert.equal((source.match(/^\s*showBoard, showMyTeam,$/gm) || []).length, 5, 'default, live and saved group snapshots, plus the preference write and its dependency');
    assert.match(source, /setShowBoard\(nextState\.showBoard \?\? false\);\n\s*setShowMyTeam\(nextState\.showMyTeam \?\? false\);/);
    const resume = block(source, 'const legacyEngScenario', 'const settingsTabPermitted');
    assert.match(resume, /setShowMyTeam\(nextMode === 'my-team'\)/);
    const unavailable = statement(resume, 'const unavailableMode');
    assert.doesNotMatch(unavailable, /my-team/, 'a closed Sprint never knocks My Team out');
    const prepare = block(source, 'prepareCatchUp: () => {', '},');
    assert.match(prepare, /setShowMyTeam\(false\);/);
    const evict = block(source, "} else if (epmAccessDecision.action === 'evict') {", '}, [epmHomeReadReady, showEpmNavigation');
    assert.match(evict, /setShowMyTeam\(false\);/);
});

test('mode sites: the manual Refresh has an explicit My Team branch before the Catch Up loaders', () => {
    const refresh = block(dashboard(), 'const refreshActiveViewFromJira = ', 'const manualRefreshDisabled');
    const branch = block(refresh, 'if (showMyTeam) {', 'return;');
    assert.ok(refresh.indexOf('if (showMyTeam) {') < refresh.indexOf('if (!sprintCatalogReady)'), 'before the catalog-only fall-through');
    assert.doesNotMatch(branch, /rearmCatchUpAlerts|loadMeasuredGroupTasks/);
});

// Runs the real branch source: the My Team reads (refresh=true) start only after the forced Sprint catalog refresh settles.
test('mode sites: the My Team Refresh reads with bypass only after the Sprint catalog refresh settles, resolved or rejected', async () => {
    const branch = block(block(dashboard(), 'const refreshActiveViewFromJira = ', 'const manualRefreshDisabled'), 'if (showMyTeam) {', 'return;');
    const run = new Function('showMyTeam', 'loadSprints', 'myTeamScope', `${branch} }`);
    for (const outcome of ['resolve', 'reject']) {
        const events = [];
        let settle;
        const loadSprints = (force, options) => {
            events.push(['loadSprints', force, options]);
            return new Promise((resolve, reject) => { settle = outcome === 'resolve' ? resolve : reject; });
        };
        run(true, loadSprints, { requestRead: (options) => events.push(['requestRead', options]) });
        await new Promise((resolve) => setImmediate(resolve));
        assert.deepEqual(events, [['loadSprints', true, { queueIfBusy: true }]], `${outcome}: no My Team read while the catalog refresh is in flight`);
        settle(new Error('synthetic catalog failure'));
        await new Promise((resolve) => setImmediate(resolve));
        assert.deepEqual(events.slice(1), [['requestRead', { bypass: true }]], `${outcome}: one bypass read after the catalog settles`);
    }
});

test('mode sites: onboarding never starts a Catch Up tour in My Team', async () => {
    const { isEngOnboardingModuleSurface } = await import('../frontend/src/onboarding/onboardingModules.js');
    assert.equal(isEngOnboardingModuleSurface('my-team'), false);
    assert.equal(isEngOnboardingModuleSurface('catch-up'), true);
});

test('mode sites: the freshness surface resolver gives My Team its own surface and adapter', async () => {
    const { resolveFreshnessSurface, createDashboardFreshnessOwners } = await import('../frontend/src/dashboardFreshnessAdapters.js');
    assert.equal(resolveFreshnessSurface({ selectedView: 'eng', showMyTeam: true }), 'my_team');
    assert.equal(resolveFreshnessSurface({ selectedView: 'epm', showMyTeam: true }), 'epm');
    const requests = [];
    const freshness = { automaticRefreshRef: {}, ownersRef: { current: null }, acceptChecks: () => {} };
    freshness.ownersRef.current = createDashboardFreshnessOwners(freshness, { requestMyTeamRead: (options) => requests.push(options) });
    const adapter = freshness.ownersRef.current.readAdapter('my_team');
    assert.deepEqual(adapter.sources(), ['my_team']);
    assert.deepEqual(await adapter.refreshScope({ shouldApply: () => false }), []);
    assert.deepEqual(requests, [], 'a superseded job requests nothing');
    // 2a only requests the read (no reader is mounted while the entry is closed), so the check is resumable, never a settled success.
    assert.deepEqual(await adapter.refreshScope({ shouldApply: () => true }), [{ source: 'my_team', status: 'ignored' }]);
    assert.deepEqual(requests, [{ bypass: false }], 'an automatic refresh re-runs the My Team reads without cache bypass');
});
