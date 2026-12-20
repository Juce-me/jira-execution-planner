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

// Task 2b (#311) opened the entry: the 2a closure predicate and its test opener are gone, so a link, a capsule and a restored
// preference each reach My Team through the same mode flag as the segment.
test('test_entry_is_open_in_2b: a link, a capsule and a restored preference can open My Team', async () => {
    const { SHARE_VIEW_MODES, isShareViewMode } = await import('../frontend/src/shareView/viewDefaults.js');
    const { decodeShareView } = await import('../frontend/src/shareView/codec.js');
    assert.equal(fs.existsSync(path.join(SRC, 'myTeam', 'myTeamEntry.js')), false, 'the 2a entry module is deleted');
    assert.equal(SHARE_VIEW_MODES.includes('my-team'), false, 'SHARE_VIEW_MODES stays the four task modes');
    assert.equal(isShareViewMode('my-team'), true);
    const decoded = decodeShareView('?v=1&mode=my-team&group=g-1&sprint=2026Q4&team=t-1');
    assert.equal(decoded.state.mode, 'my-team');
    assert.equal(decoded.state.team, 't-1');
    const authResume = read('frontend/src/api/authResumeState.js');
    assert.match(authResume, /const ENG_MODES = new Set\(\['catch-up', 'planning', 'statistics', 'scenario', 'board', 'my-team'\]\);/);
    const source = dashboard();
    assert.match(source, /const \[showMyTeam, setShowMyTeam\] = useState\(savedPrefsRef\.current\.showMyTeam === true\);/);
    assert.match(source, /const nextMode = unavailableMode \? 'catch-up' : resume\.engMode;/);
});

test('no production or test module names the retired entry predicate or its test opener', () => {
    const offenders = [];
    const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) { if (entry.name !== 'node_modules') walk(full); }
        else if (/\.(js|jsx|mjs)$/.test(entry.name) && /isMyTeamEntryOpen|openMyTeamEntryForTests|myTeamEntry\.js/.test(fs.readFileSync(full, 'utf8'))) offenders.push(path.relative(ROOT, full));
    });
    walk(SRC);
    walk(path.join(ROOT, 'tests'));
    assert.deepEqual(offenders.filter((file) => file !== 'tests/test_my_team_mode_sites.js'), []);
});

test('the My Team segment is the first ENG mode option and is always offered', () => {
    const control = read('frontend/src/eng/EngModeControl.jsx');
    const values = [...control.matchAll(/value: '([a-z-]+)'/g)].map((match) => match[1]);
    assert.deepEqual(values, ['my-team', 'catch-up', 'planning', 'board', 'statistics']);
    assert.match(control, /\{ value: 'my-team', label: 'My Team', title: '[^']+' \}/, 'never disabled: My Team works for closed Sprints');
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

// Runs the real branch source: the My Team reads (refresh=true) start only after the forced Sprint catalog refresh settles; the
// shared readiness read is forced through its refresh nonce alone (Task 5), once, after the My Team read request, and only
// when the attention gate reads readiness here (a closed gate would leave the forced read outstanding for Catch Up).
test('mode sites: the My Team Refresh reads with bypass only after the Sprint catalog refresh settles, resolved or rejected', async () => {
    const branch = block(block(dashboard(), 'const refreshActiveViewFromJira = ', 'const manualRefreshDisabled'), 'if (showMyTeam) {', 'return;');
    const run = new Function('showMyTeam', 'loadSprints', 'myTeamScope', 'setCatchUpAlertRefreshNonce', 'myTeamReadiness', 'myTeamShell', `${branch} }`);
    for (const gateOk of [true, false]) {
        for (const outcome of ['resolve', 'reject']) {
            const events = [];
            let settle;
            const loadSprints = (force, options) => {
                events.push(['loadSprints', force, options]);
                return new Promise((resolve, reject) => { settle = outcome === 'resolve' ? resolve : reject; });
            };
            run(true, loadSprints, { requestRead: (options) => events.push(['requestRead', options]) }, (update) => events.push(['readinessNonce', update(1)]), { gate: { ok: gateOk } }, { startRefresh: () => events.length });
            await new Promise((resolve) => setImmediate(resolve));
            assert.deepEqual(events, [['loadSprints', true, { queueIfBusy: true }]], `${outcome}: no My Team read while the catalog refresh is in flight`);
            settle(new Error('synthetic catalog failure'));
            await new Promise((resolve) => setImmediate(resolve));
            assert.deepEqual(events.slice(1), gateOk ? [['requestRead', { bypass: true, refresh: 0 }], ['readinessNonce', 2]] : [['requestRead', { bypass: true, refresh: 0 }]],
                `${outcome}, gate ${gateOk ? 'open' : 'closed'}: one bypass read${gateOk ? ' and one forced readiness' : ' and no forced readiness'} after the catalog settles`);
        }
    }
});

// I3 (review of 5d-2): the one useStoryReadiness call takes the composite held-key revisions from `readinessRevisionsFor`
// (through myTeamReadinessInputs), never the raw auth and configuration revisions, and useHeldReadiness is mounted right after
// it with the very same authority and configuration objects, so the held key and the hook's revisions cannot drift apart.
test('mode sites: the dashboard passes readinessRevisionsFor revisions to useStoryReadiness and mounts useHeldReadiness beside it', async () => {
    const source = dashboard();
    assert.equal(source.split('useStoryReadiness({').length - 1, 1, 'one useStoryReadiness instance');
    assert.equal(source.split('useHeldReadiness({').length - 1, 1, 'one useHeldReadiness instance');
    const inputs = statement(source, 'const myTeamReadiness = myTeamReadinessInputs({');
    assert.match(inputs, /authority: \{ authRevision: authResumeStagedRevision,/);
    assert.match(inputs, /configuration: \{ configRevision: `\$\{sharedConfigRevision\}:\$\{configRefreshNonce\}`, groupConfigRevision: groupsConfig\?\.configRevision, teamIds: activeGroupTeamIds \}/);
    const hook = block(source, 'const storyReadiness = useStoryReadiness({', '});');
    assert.match(hook, /\n\s*\.\.\.myTeamReadiness\.revisions,\n/, 'the composite revisions');
    assert.doesNotMatch(hook, /\bauthRevision:|\bconfigRevision:/, 'no raw revision beside the composite ones');
    assert.match(hook, /primaryReady: showMyTeam \? myTeamReadiness\.scopeReady : sprintWorkLoaded,/);
    const after = source.slice(source.indexOf(hook) + hook.length).trimStart();
    assert.ok(after.startsWith('const myTeamHeldReadiness = useHeldReadiness({'), 'useHeldReadiness is mounted right after the hook');
    const held = statement(after, 'const myTeamHeldReadiness = useHeldReadiness({');
    assert.match(held, /readiness: storyReadiness,/);
    assert.match(held, /gateOk: myTeamReadiness\.gate\.ok,/);
    assert.match(held, /authority: myTeamReadiness\.authority, configuration: myTeamReadiness\.configuration,/, 'the same objects the revisions came from');
    const { myTeamReadinessInputs } = await import('../frontend/src/myTeam/myTeamModeState.js');
    const { readinessRevisionsFor } = await import('../frontend/src/myTeam/useHeldReadiness.js');
    const authority = { authRevision: 3, authMode: 'atlassian_oauth', jiraUrl: 'https://jira.example.invalid', principal: 'p' };
    const configuration = { configRevision: '4:1', groupConfigRevision: 2, teamIds: ['t-1'] };
    assert.deepEqual(myTeamReadinessInputs({ authority, configuration }).revisions, readinessRevisionsFor({ authority, configuration }));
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
    freshness.ownersRef.current = createDashboardFreshnessOwners(freshness, {});
    const adapter = freshness.ownersRef.current.readAdapter('my_team');
    assert.deepEqual(adapter.sources(), ['my_team']);
    assert.deepEqual(await adapter.refreshScope({ shouldApply: () => false }), []);
    assert.deepEqual(requests, [], 'a superseded job requests nothing');
    // No mounted reader (My Team not shown yet): the check stays resumable, never a settled success.
    assert.deepEqual(await adapter.refreshScope({ shouldApply: () => true }), [{ source: 'my_team', status: 'ignored' }]);
    // The mounted `teams` reader settles the check with its own outcome and never bypasses the cache.
    const reader = { interaction: false, read: async (options) => { requests.push(options); return { status: 'ok' }; } };
    freshness.ownersRef.current = createDashboardFreshnessOwners(freshness, { myTeamFreshnessRef: { current: reader } });
    const checks = await freshness.ownersRef.current.readAdapter('my_team').refreshScope({ shouldApply: () => true, signal: null });
    assert.deepEqual(requests, [{ bypass: false, signal: null }], 'an automatic refresh re-runs the My Team reads without cache bypass');
    assert.equal(checks.length, 1);
    assert.equal(checks[0].source, 'my_team');
    assert.equal(checks[0].status, 'ok');
    reader.read = async () => ({ status: 'denied' });
    assert.equal((await freshness.ownersRef.current.readAdapter('my_team').refreshScope({ shouldApply: () => true }))[0].status, 'denied', 'a held context_unsupported state settles without a retry loop');
    // A 429 arms the controller's one retry from Retry-After.
    reader.read = async () => ({ status: 'rate_limited', retryAfter: '8' });
    const [limited] = await freshness.ownersRef.current.readAdapter('my_team').refreshScope({ shouldApply: () => true });
    assert.equal(limited.status, 'rate_limited');
    assert.ok(Number.isFinite(limited.retryAtMs) && limited.retryAtMs - limited.requestStartedAtMs >= 7000, 'retryAtMs comes from Retry-After');
});

test('mode sites: the 2a fixes stay pinned (quarter-mode-only link intent, no stale closed-entry comment)', () => {
    const dashboard = read('frontend/src/dashboard.jsx');
    const start = dashboard.indexOf('const commitMyTeamSprint = (');
    const body = dashboard.slice(start, dashboard.indexOf('const shareViewOptions', start));
    assert.match(body, /if \(quarterMode && sprintValue\) \{ quarterIntentRef\.current = \{ quarter: sprintValue, explicit: true \}/, 'the link intent is set only in quarter mode');
    assert.match(body, /myTeamScope\.selectTeam\(teamId, 'link'\)/);
    assert.doesNotMatch(dashboard, /while the My Team entry is closed/, 'the 2a closed-entry comment describes removed behaviour');
});

test('the My Team shell: a blocked catalog settles names with the plain Team label, and the remembered fallback never returns silently for a legacy-named Sprint', () => {
    const shell = read('frontend/src/myTeam/useMyTeamShell.js');
    assert.match(shell, /const namesSettled = teams\.settled \|\| readBlocked \|\| catalogBlocked;/);
    assert.match(shell, /catalogBlocked \? 'Team' : 'Loading…'/);
    assert.match(shell, /if \(!found\?\.fellBack\) return;/, 'no value guard: the notice and the no-quarter-value state show');
    assert.match(shell, /siblingSprints = NO_SPRINTS/);
});

test('the My Team adapter joins the refreshDueSprintCatalog follow-up and its interaction ref blocks automatic refresh', async () => {
    const { createDashboardFreshnessOwners, readFreshnessScopeGuards } = await import('../frontend/src/dashboardFreshnessAdapters.js');
    const due = [];
    const freshness = { automaticRefreshRef: {}, ownersRef: { current: null }, acceptChecks: () => {} };
    freshness.ownersRef.current = createDashboardFreshnessOwners(freshness, { refreshDueSprintCatalog: (job) => due.push(job) });
    const job = { shouldApply: () => true };
    await freshness.ownersRef.current.readAdapter('my_team').followUp(job);
    assert.deepEqual(due, [job], 'a My Team check also refreshes a due Sprint catalog');
    const guards = (interaction) => readFreshnessScopeGuards({ loadEpochRef: { current: 0 }, groupLoadVersionRef: { current: 0 }, myTeamFreshnessRef: { current: { interaction } } });
    assert.equal(guards(false).blocked, false);
    assert.equal(guards(true).blocked, true, 'an open or dirty My Team draft defers the automatic refresh');
});

test('the My Team picker change emits one filter_changed event with fixed My Team params and no Team value', () => {
    const shell = read('frontend/src/myTeam/useMyTeamShell.js');
    const start = shell.indexOf('const onPick = React.useCallback(');
    const onPick = shell.slice(start, shell.indexOf('}, [', start));
    assert.match(onPick, /trackFilterChanged\?\.\('team', \{ feature_name: 'my_team', source_surface: 'my_team', selection_count_bucket: '1' \}\);/);
    assert.equal((shell.match(/trackFilterChanged\?\.\(/g) || []).length, 1, 'only the explicit pick tracks; arrival and default rule do not');
    assert.doesNotMatch(onPick, /trackFilterChanged\?\.\([^)]*\bid\b/, 'no Team id in the event');
});
