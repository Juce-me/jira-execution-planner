const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const read = file => fs.readFileSync(path.resolve(file), 'utf8');
const loadTarget = async () => (await import(pathToFileURL(path.resolve('frontend/src/configSaveRefreshUtils.mjs')).href)).getConfigSaveRefreshTarget;

test('getConfigSaveRefreshTarget follows the derived Scenario flag', async () => {
    const target = await loadTarget();
    assert.equal(target({ selectedSprint: 's1', showScenario: true }), 'scenario');
    assert.equal(target({ selectedSprint: 's1', showScenario: false }), 'tasks');
    assert.equal(target({ selectedSprint: '', showScenario: true }), 'none');
});

test('the dashboard feeds the config save the derived scenarioActive, not the raw ENG flag', () => {
    const source = read('frontend/src/dashboard.jsx');
    const start = source.indexOf('useSharedConfigSave({');
    const call = source.slice(start, source.indexOf('});', start));
    assert.match(call, /showScenario: scenarioActive,/);
    assert.doesNotMatch(call, /^\s*showScenario,$/m);
    assert.match(source, /const scenarioActive = selectedView === 'epm' \? scenarioSurfaceActive : showScenario;/);
});

test('the config-save Scenario rerun waits for the ENG loaders only on ENG Scenario and consumes its nonce once', () => {
    const source = read('frontend/src/dashboard.jsx');
    const start = source.indexOf("if (!scenarioActive) return;\n                if (!selectedSprint) return;");
    assert.ok(start > 0, 'rerun effect gate not found');
    const effect = source.slice(start, source.indexOf('}, [', start));
    assert.match(effect, /if \(!scenarioSurfaceActive && \(!tasksFetched \|\| productTasksLoading \|\| techTasksLoading\)\) return;/);
    assert.match(effect, /configRefreshTargetRef\.current !== 'scenario'/);
    assert.match(effect, /scenarioRefreshNonceRef\.current === configRefreshNonce\) return;/);
    assert.equal((effect.match(/scenarioRefreshNonceRef\.current = configRefreshNonce;/g) || []).length, 1);
    assert.equal((effect.match(/runScenario\(\)/g) || []).length, 1);
    // Negative: the EPM path has no unconditional ENG-loader gate.
    assert.doesNotMatch(effect, /^\s*if \(!tasksFetched/m);
    assert.doesNotMatch(effect, /if \(!showScenario\) return;/);
});

test('a scenario-target invalidation clears only run data, never the draft overrides', () => {
    const source = read('frontend/src/dashboard.jsx');
    const start = source.indexOf('if (clearScenario) {');
    const block = source.slice(start, source.indexOf('}', start));
    assert.match(block, /setScenarioData\(null\)/);
    assert.doesNotMatch(block, /Override|Draft/);
});
