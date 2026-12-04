const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const read = file => fs.readFileSync(path.resolve(file), 'utf8');
const loadTarget = async () => (await import(pathToFileURL(path.resolve('frontend/src/configSaveRefreshUtils.mjs')).href)).getConfigSaveRefreshTarget;

test('getConfigSaveRefreshTarget follows the derived Scenario flag', async () => {
    const target = await loadTarget();
    assert.equal(target({ selectedSprint: 's1', scenarioSurfaceActive: true }), 'scenario');
    assert.equal(target({ selectedSprint: 's1', scenarioSurfaceActive: false }), 'tasks');
    assert.equal(target({ selectedSprint: '', scenarioSurfaceActive: true }), 'none');
});

test('the dashboard feeds the config save the EPM Scenario surface flag and keeps no ENG Scenario flag', () => {
    const source = read('frontend/src/dashboard.jsx');
    const start = source.indexOf('useSharedConfigSave({');
    const call = source.slice(start, source.indexOf('});', start));
    assert.match(call, /^\s*scenarioSurfaceActive,$/m);
    assert.doesNotMatch(call, /showScenario/);
    assert.match(source, /const scenarioSurfaceActive = selectedView === 'epm' && epmSurface === 'scenario';/);
    assert.doesNotMatch(source, /scenarioActive\b/);
});

test('the config-save Scenario rerun runs on the EPM Scenario surface without ENG loader gates and consumes its nonce once', () => {
    const source = read('frontend/src/dashboard.jsx');
    const start = source.indexOf("if (!scenarioSurfaceActive) return;\n                if (!selectedSprint) return;");
    assert.ok(start > 0, 'rerun effect gate not found');
    const effect = source.slice(start, source.indexOf('}, [', start));
    assert.match(effect, /configRefreshTargetRef\.current !== 'scenario'/);
    assert.match(effect, /scenarioRefreshNonceRef\.current === configRefreshNonce\) return;/);
    assert.equal((effect.match(/scenarioRefreshNonceRef\.current = configRefreshNonce;/g) || []).length, 1);
    assert.equal((effect.match(/runScenario\(\)/g) || []).length, 1);
    // Negative: the surface never waits for the ENG loaders, which do not run under EPM.
    assert.doesNotMatch(effect, /tasksFetched|productTasksLoading|techTasksLoading/);
});

test('a scenario-target invalidation clears only run data, never the draft overrides', () => {
    const source = read('frontend/src/dashboard.jsx');
    const start = source.indexOf('if (clearScenario) {');
    const block = source.slice(start, source.indexOf('}', start));
    assert.match(block, /setScenarioData\(null\)/);
    assert.doesNotMatch(block, /Override|Draft/);
});
