const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const dashboard = fs.readFileSync(path.join(root, 'frontend/src/dashboard.jsx'), 'utf8');

// Evaluate the real source lines that derive the flags, so the test fails if the ternary becomes an OR.
function deriveFlags(inputs) {
    const lines = ['const scenarioSurfaceActive', 'const scenarioActive'].map(prefix => {
        const line = dashboard.split('\n').find(candidate => candidate.trim().startsWith(prefix));
        assert.ok(line, `dashboard.jsx must declare ${prefix}`);
        return line.trim();
    });
    return new Function('selectedView', 'epmSurface', 'showScenario', `${lines.join('\n')}\nreturn { scenarioSurfaceActive, scenarioActive };`)(
        inputs.selectedView, inputs.epmSurface, inputs.showScenario);
}

test('scenarioActive is a ternary: a stale ENG showScenario never makes EPM Projects Scenario-active', () => {
    assert.deepEqual(deriveFlags({ selectedView: 'epm', epmSurface: 'projects', showScenario: true }), { scenarioSurfaceActive: false, scenarioActive: false });
    assert.deepEqual(deriveFlags({ selectedView: 'epm', epmSurface: 'scenario', showScenario: false }), { scenarioSurfaceActive: true, scenarioActive: true });
    assert.deepEqual(deriveFlags({ selectedView: 'eng', epmSurface: 'scenario', showScenario: false }), { scenarioSurfaceActive: false, scenarioActive: false });
    assert.deepEqual(deriveFlags({ selectedView: 'eng', epmSurface: 'projects', showScenario: true }), { scenarioSurfaceActive: false, scenarioActive: true });
    assert.match(dashboard, /const scenarioActive = selectedView === 'epm' \? scenarioSurfaceActive : showScenario;/);
    assert.doesNotMatch(dashboard, /const scenarioActive = [^;]*\|\|/);
});

test('epmSurface is declared next to showScenario, before every consumer, and is never persisted', () => {
    const surface = dashboard.indexOf("const [epmSurface, setEpmSurface] = useState('projects');");
    assert.ok(surface > dashboard.indexOf('const [selectedView, setSelectedView]'));
    assert.ok(surface > dashboard.indexOf('const [showScenario, setShowScenario]'));
    assert.ok(surface < dashboard.indexOf('useDashboardAnalytics(React,'));
    assert.ok(surface < dashboard.indexOf('} = useEpmViewData({'));
    assert.ok(!/savedPrefsRef\.current\.epmSurface/.test(dashboard), 'epmSurface must not be read from saved prefs');
    assert.ok(!fs.readFileSync(path.join(root, 'frontend/src/dashboardRuntime.js'), 'utf8').includes('epmSurface'), 'loadUiPrefs/saveUiPrefs must not store epmSurface');
});

test('epmSurface resets to projects on every exit from EPM through one effect, and a surface switch clears both searches', () => {
    assert.match(dashboard, /useEffect\(\(\) => \{\n\s+if \(selectedView !== 'epm'\) setEpmSurface\('projects'\);\n\s+\}, \[selectedView\]\);/);
    assert.equal((dashboard.match(/setEpmSurface\('projects'\)/g) || []).length >= 2, true);
    const start = dashboard.indexOf('const switchEpmSurface = React.useCallback(');
    const body = dashboard.slice(start, dashboard.indexOf('}, [epmSurface, trackSelectContent]);', start) + 1);
    const calls = [];
    const run = (current, next, hold = false) => new Function('epmSurface', 'setEpmSurface', 'setSearchInput', 'setSearchQuery', 'trackSelectContent', 'analyticsToken', 'epmAccessHoldRef', `${body.replace('const switchEpmSurface = React.useCallback(', 'return (').trim()})`)(
        current, value => calls.push(['surface', value]), value => calls.push(['input', value]), value => calls.push(['query', value]),
        (...args) => calls.push(['track', ...args]), value => String(value), { current: hold })(next);
    run('projects', 'projects');
    assert.deepEqual(calls, [], 'switching to the same surface is a no-op');
    run('projects', 'scenario');
    assert.deepEqual(calls, [['surface', 'scenario'], ['input', ''], ['query', ''], ['track', 'epm_surface', 'scenario', { from_mode: 'projects', dashboard_view: 'epm' }]]);
    calls.length = 0;
    run('scenario', 'projects', true);
    assert.deepEqual(calls, [], 'a switch away from Scenario during an access hold is a no-op (no search clear, no analytics)');
});

test('Scenario work is read through the derived flag; ENG-only gates keep the ENG flag', () => {
    assert.match(dashboard, /showScenario: scenarioActive,\n\s+epmScenarioUnavailable,\n\s+searchQuery,/, 'useScenarioPlanner input carries the derived flag');
    assert.match(dashboard, /createDashboardFreshnessOwners\(freshness, \{ selectedView, showPlanning, showStats, showScenario: scenarioActive,/);
    assert.match(dashboard, /enabled: !scenarioSurfaceActive,/, 'useEpmViewData pauses on the Scenario surface only');
    assert.match(dashboard, /selectedView === 'eng' && !showPlanning && !showStats && !showScenario && !showBoard/, 'ENG-only gating keeps the ENG flag');
    assert.match(dashboard, /JSON\.stringify\(\[selectedView, epmSurface, showBoard, showStats, scenarioActive,/, 'reading scope separates Projects and Scenario');
    assert.match(dashboard, /selectedView: showEpmNavigation \? selectedView : 'eng',/, 'the hook must never receive an overridden selectedView for the pause');
});

test('EPM modules keep no Scenario coupling', () => {
    const epmDir = path.join(root, 'frontend/src/epm');
    for (const name of fs.readdirSync(epmDir)) {
        const source = fs.readFileSync(path.join(epmDir, name), 'utf8');
        assert.ok(!/showScenario|scenarioActive|scenarioSurfaceActive/.test(source), `${name} must not read Scenario flags`);
        assert.ok(!/from '\.\.\/scenario\//.test(source), `${name} must not import Scenario modules`);
        assert.ok(!source.includes('/api/scenario'), `${name} must not call /api/scenario`);
    }
});

function mountEpmData() {
    const { mountBundledHook } = require('./react_hook_harness');
    const calls = { projects: [], rollups: [] };
    const deferred = [];
    const defer = (bucket, signal) => new Promise((resolve) => { bucket.push(signal); deferred.push(resolve); });
    const modules = {
        '../api/epmApi.js': {
            fetchEpmProjects: (_url, options) => defer(calls.projects, options.signal).then(() => ({ projects: [] })),
            fetchEpmProjectRollup: (_url, _id, options) => defer(calls.rollups, options.signal).then(() => ({})),
            fetchEpmAllProjectsRollup: (_url, options) => defer(calls.rollups, options.signal).then(() => ({ projects: [] })),
        },
        '../api/authRequired.js': { isAuthenticationRequiredError: () => false },
        '../dashboardRuntime.js': { classifyEpmReadError: () => ({ outcome: 'failed' }), describeEpmReadError: () => 'failed' },
        '../workStructure/useActiveWorkContext.js': { useActiveWorkContext: () => null },
        '../workStructure/configurationContext.js': { contextKey: () => 'ctx' },
        './epmLoadMeasurement.js': { createEpmLoadReporter: () => ({ start: () => null }) },
    };
    const noSubGoals = [];
    const mounted = mountBundledHook({
        entry: path.resolve(root, 'frontend/src/epm/useEpmViewData.js'),
        exportName: 'useEpmViewData',
        modules,
        makeProps: () => ({ backendUrl: 'https://synthetic.invalid', selectedView: 'epm', enabled: true, epmConfigLoaded: true, hasSavedEpmScope: true,
            savedEpmSubGoalKeys: noSubGoals, selectedSprint: 's1', workContext: null, epmProjectSearch: '', epmProjectSort: 'name', searchQuery: '' }),
    });
    const settle = async () => {
        while (deferred.length) deferred.splice(0).forEach(resolve => resolve());
        await new Promise(resolve => setImmediate(resolve));
        mounted.render();
    };
    // Drain until no read is pending and a render starts nothing new, so a pause finds no in-flight read.
    const settleAll = async () => {
        let previous = -1;
        for (let round = 0; round < 10 && (previous !== calls.projects.length + calls.rollups.length || deferred.length); round += 1) {
            previous = calls.projects.length + calls.rollups.length;
            await settle();
        }
    };
    return { mounted, calls, settle, settleAll };
}

test('useEpmViewData pause aborts in-flight reads and resume refetches exactly once for an aborted read', async () => {
    const h = mountEpmData();
    h.mounted.render();
    assert.equal(h.calls.projects.length, 1, 'the first EPM view load starts one projects read');
    const inFlight = [...h.calls.projects, ...h.calls.rollups];
    h.mounted.render({ enabled: false });
    assert.ok(inFlight.every(signal => signal.aborted), 'pausing aborts every in-flight EPM read');
    h.mounted.render({ enabled: false });
    assert.equal(h.mounted.result.epmProjectsLoading, false, 'aborted reads leave no loading state');
    await h.settle();
    const started = h.calls.projects.length;
    h.mounted.render({ enabled: false });
    assert.equal(h.calls.projects.length, started, 'no new read starts while paused');
    h.mounted.render({ enabled: true });
    assert.equal(h.calls.projects.length, started + 1, 'resume refetches once because a read was aborted');
});

test('useEpmViewData pause aborts an in-flight archived project rollup read, lands no /api/epm/projects* result, and resume refetches once', async () => {
    const h = mountEpmData();
    h.mounted.render({ initialEpmTab: 'archived' });
    await h.settleAll();
    const before = h.calls.rollups.length;
    void h.mounted.result.loadArchivedEpmProjectRollup({ id: 'synthetic-project', label: 'synthetic_label' });
    assert.equal(h.calls.rollups.length, before + 1, 'the archived expand starts one project rollup read');
    const archivedSignal = h.calls.rollups[before];
    assert.ok(archivedSignal && !archivedSignal.aborted);
    h.mounted.render({ enabled: false });
    assert.ok(archivedSignal.aborted, 'pausing aborts the archived rollup read');
    h.mounted.render({ enabled: false });
    const started = h.calls.projects.length + h.calls.rollups.length;
    h.mounted.render({ enabled: false });
    assert.equal(h.calls.projects.length + h.calls.rollups.length, started, 'nothing new lands or starts while paused');
    const resumedFrom = h.calls.projects.length + h.calls.rollups.length;
    h.mounted.render({ enabled: true });
    assert.ok(h.calls.projects.length + h.calls.rollups.length > resumedFrom, 'resume refetches because the archived read was aborted');
});

test('useEpmViewData resume does not refetch when nothing changed or aborted, and refetches once when the Sprint changed during the pause', async () => {
    const h = mountEpmData();
    h.mounted.render();
    await h.settleAll();
    const loaded = { projects: h.calls.projects.length, rollups: h.calls.rollups.length };
    h.mounted.render({ enabled: false });
    h.mounted.render({ enabled: false });
    h.mounted.render({ enabled: true });
    assert.deepEqual({ projects: h.calls.projects.length, rollups: h.calls.rollups.length }, loaded, 'an unchanged round trip starts no EPM read');

    h.mounted.render({ enabled: false });
    h.mounted.render({ enabled: false, selectedSprint: 's2' });
    assert.deepEqual({ projects: h.calls.projects.length, rollups: h.calls.rollups.length }, loaded, 'a scope change while paused starts nothing');
    h.mounted.render({ enabled: true, selectedSprint: 's2' });
    assert.equal(h.calls.projects.length, loaded.projects + 1, 'resume refetches exactly once for a changed Sprint');
    h.mounted.render({ enabled: true, selectedSprint: 's2' });
    assert.equal(h.calls.projects.length, loaded.projects + 1);
});

test('useEpmViewData defers a project refresh requested while paused (EPM Settings save) and runs it once on resume', async () => {
    const h = mountEpmData();
    h.mounted.render();
    await h.settleAll();
    const loaded = h.calls.projects.length;
    h.mounted.render({ enabled: false });
    const result = await h.mounted.result.refreshEpmProjects();
    assert.deepEqual(result, []);
    assert.equal(h.calls.projects.length, loaded, 'the settings refresh does not read while paused');
    h.mounted.render({ enabled: true });
    assert.equal(h.calls.projects.length, loaded + 1, 'the deferred refresh runs once on resume');
});

test('useEpmViewData pause is its own input: the source keeps the selectedView clear path and the pause guards', () => {
    const source = fs.readFileSync(path.join(root, 'frontend/src/epm/useEpmViewData.js'), 'utf8');
    assert.match(source, /\n    enabled = true,\n/);
    assert.ok(source.includes("if (selectedView !== 'epm') {\n            invalidateEpmRollupRequest();"), 'leaving EPM still clears the rollup');
    assert.ok(!/useEffect\([^]*?\[[^\]]*\benabled\b[^\]]*\]\);\s*useEffect\(\(\) => \{\s*if \(automaticProjectsRef/.test(source), 'enabled must not be a dependency of the load effects');
});

test('the Home-loss eviction decides after useScenarioPlanner, holds a dirty draft and resets ENG modes on a clean eviction (D1a)', () => {
    const planner = dashboard.indexOf('const scenario = useScenarioPlanner({');
    const decision = dashboard.indexOf('const epmAccessDecision = decideEpmAccessEviction({');
    const effect = dashboard.indexOf('if (epmAccessDecision.action === \'hold\') {');
    assert.ok(planner > 0 && planner < decision && decision < effect, 'the decision reads the Scenario draft state, so it follows useScenarioPlanner');
    assert.match(dashboard, /dirty: scenarioHasUnsavedChanges, canSave: scenarioCanSaveDraft,/);
    assert.match(dashboard, /setEpmSurface\('scenario'\);\n\s+\} else if \(epmAccessDecision\.action === 'evict'\) \{\n\s+setShowPlanning\(false\);\n\s+setShowStats\(false\);\n\s+setShowBoard\(false\);\n\s+setShowScenario\(false\);\n\s+setSelectedView\('eng'\);/);
    assert.match(dashboard, /\}, \[epmHomeReadReady, showEpmNavigation, selectedView, epmSurface, epmAccessDecision\.action\]\);/);
    assert.ok(dashboard.includes('restoredInitialEpmViewRef.current = true;') && dashboard.indexOf('restoredInitialEpmViewRef.current = true;') > planner, 'the restore branch moved with the effect');
    // The completed-Sprint, unavailable-planner and no-selected-Sprint reset must not fire during a hold.
    assert.match(dashboard, /if \(!scenarioSurfaceActive \|\| epmAccessHold\) return;\n\s+if \(isCompletedSprintSelected \|\| scenarioPlannerAvailable === false \|\| !selectedSprint\) setEpmSurface\('projects'\);/);
    assert.match(dashboard, /\}, \[scenarioSurfaceActive, epmAccessHold, isCompletedSprintSelected, scenarioPlannerAvailable, selectedSprint\]\);/);
    // The hold makes the Projects segment unclickable and a switch away from Scenario a no-op.
    assert.match(dashboard, /const epmAccessHoldRef = React\.useRef\(false\);/);
    assert.match(dashboard, /if \(epmAccessHoldRef\.current && epmSurface === 'scenario'\) return;/);
    assert.match(dashboard, /accessHold=\{epmAccessHold\}/);
    // The hold notice is derived and rendered beside, not through, the single recovery notice state.
    assert.match(dashboard, /\{epmAccessHold && \(\n\s+<ConnectionRecoveryNotice\n\s+notice=\{\{ kind: EPM_ACCESS_HOLD_KIND, message: EPM_ACCESS_HOLD_MESSAGE \}\}\n\s+onSaveDraft=\{epmAccessDecision\.offerSave \? scenario\.saveScenarioDraft : undefined\}\n\s+onDiscardDraft=\{scenario\.discardScenarioOverrides\}/);
    assert.ok(!/setConnectionRecoveryNotice\([^)]*EPM_ACCESS_HOLD/.test(dashboard));
});

test('the Scenario surface never silently falls back to Projects: an unmountable surface shows a placeholder', () => {
    assert.match(dashboard, /scenarioSlot=\{scenarioSurfaceActive \? \(engWorkspaceConfigured && scenarioPlannerAvailable === true \? \(/);
    assert.ok(dashboard.includes('<div className="stats-note">Scenario is not available right now.</div>'));
});

test('returning to the EPM Scenario surface in the scope it was left in keeps the rendered data; ENG Scenario clears as before', () => {
    assert.match(dashboard, /const scenarioSelectedTeamsKey = scenarioSelectedTeamKey\(selectedTeams\);\n\s+const scenarioScopeSignature = JSON\.stringify\(\[activeGroupId, selectedSprint, workContext\?\.id \|\| '', scenarioSelectedTeamsKey\]\);/, 'team ids compare by value');
    assert.match(dashboard, /const scopeUnchanged = scenarioSurfaceActive && scenarioLastLeftScopeRef\.current === scenarioScopeSignature;\n\s+if \(!restoringGroupRef\.current && !scopeUnchanged\) \{\n\s+setScenarioData\(null\);/);
    assert.match(dashboard, /\} else if \(scenarioWasSurfaceActiveRef\.current\) \{\n\s+scenarioLastLeftScopeRef\.current = scenarioScopeSignature;/, 'only a leave from the EPM surface records the scope');
});

test('an EPM Scenario capsule never opens ENG Scenario when EPM navigation is unavailable', () => {
    assert.match(dashboard, /\|\| \(resume\.engMode === 'scenario' && resume\.selectedView === 'epm' && nextView !== 'epm'\);/);
    assert.match(dashboard, /setShowScenario\(nextView === 'eng' && nextMode === 'scenario'\);\n\s+setEpmSurface\(nextView === 'epm' && nextMode === 'scenario' \? 'scenario' : 'projects'\);/);
    assert.match(dashboard, /engMode: showPlanning \? 'planning' : showStats \? 'statistics' : scenarioActive \? 'scenario'/, 'the auth capsule encodes EPM Scenario through the derived flag');
    assert.match(dashboard, /viewMode: showPlanning \? 'planning' : showStats \? 'statistics' : scenarioActive \? 'scenario'/, 'the connection-recovery capsule too');
});

function refreshBody() {
    const start = dashboard.indexOf('const refreshActiveViewFromJira = ({ operator = false } = {}) => {');
    assert.ok(start > 0, 'refreshActiveViewFromJira must exist');
    return dashboard.slice(start, dashboard.indexOf('const manualRefreshDisabled =', start));
}

test('header Refresh on the EPM Scenario surface runs only the Scenario compute, before the EPM branch', () => {
    const body = refreshBody();
    const scenarioBranch = body.indexOf('if (scenarioSurfaceActive) {');
    assert.ok(scenarioBranch > 0 && scenarioBranch < body.indexOf("if (selectedView === 'epm') {"), 'the Scenario test precedes the EPM test');
    const branch = body.slice(scenarioBranch, body.indexOf('return;', scenarioBranch));
    assert.match(branch, /void recordExplicitRefresh\(runScenario\(\)\);/, 'runScenario with no arguments, inside recordExplicitRefresh');
    assert.ok(!/refreshEpmView|loadSprints|loadMeasuredGroupTasks|runScenarioReloadFromJira|refreshCapacity/.test(branch), 'no EPM, Sprint, ENG or reload-from-Jira call');
    assert.match(body, /if \(selectedView === 'epm'\) \{\n\s+void recordExplicitRefresh\(refreshEpmView\(\)\);/, 'plain EPM Refresh is unchanged');
});

test('header Refresh disabled, loading, title and aria-label follow Scenario on its surface', () => {
    assert.match(dashboard, /: scenarioSurfaceActive \? \(scenarioState\.scenarioLoading \|\| !selectedSprint\)\n\s+: \(epmProjectsLoading \|\| epmRollupLoading\)\);/);
    assert.match(dashboard, /isLoading=\{scenarioSurfaceActive \? scenarioState\.scenarioLoading : selectedView === 'epm' && epmProjectsLoading\}/);
    assert.equal((dashboard.match(/scenarioSurfaceActive \? 'Run the scenario from Jira' : selectedView === 'eng'/g) || []).length, 2, 'title and aria-label');
});

test('Jira Export keys come from Scenario before the EPM branch, and EPM Scenario owns its freshness surface', () => {
    for (const kind of ['Epic', 'Story']) {
        const start = dashboard.indexOf(`const activeJiraExport${kind}Keys = React.useMemo(() => {`);
        const body = dashboard.slice(start, dashboard.indexOf('}, [', start));
        assert.ok(body.indexOf(`if (scenarioActive) return scenarioJira${kind}Keys;`) > 0);
        assert.ok(body.indexOf(`if (scenarioActive) return scenarioJira${kind}Keys;`) < body.indexOf("selectedView === 'epm'"), `${kind} keys: Scenario first`);
    }
    assert.match(dashboard, /createDashboardFreshnessOwners\(freshness, \{ selectedView, showPlanning, showStats, showScenario: scenarioActive,/);
    const adapters = fs.readFileSync(path.join(root, 'frontend/src/dashboardFreshnessAdapters.js'), 'utf8');
    assert.match(adapters, /if \(input\.selectedView === 'epm'\) return input\.showScenario \? 'epm_scenario' : 'epm';/);
    assert.match(adapters, /for \(const owner of \[adapter, planning, scenario, board, strict, stats, epm\]\)/, 'epm_scenario does not join the sprint-catalog follow-up loop');
});

test('the Scenario Team selection is reconciled by a view-independent effect, not the tasksFetched-gated hydration', () => {
    const start = dashboard.indexOf('if (!scenarioSurfaceActive || groupsLoading || !activeGroupId) return;');
    assert.ok(start > 0);
    const body = dashboard.slice(start, dashboard.indexOf(']);', start));
    assert.match(body, /reconcileScenarioTeamSelection\(selectedTeams, activeGroupTeamIds\)/);
    assert.ok(!/tasksFetched/.test(body), 'no tasksFetched gate');
    assert.match(body, /activeGroupTeamIds\.join\('\|'\)/, 'runs on every Department Team-id change');
});
