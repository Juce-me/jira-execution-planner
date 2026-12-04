const test = require('node:test');
const assert = require('node:assert/strict');

const loadModule = () => import('../frontend/src/epm/epmSurfaceAvailability.mjs');
const ready = {
    engWorkspaceConfigured: true,
    scenarioPlannerAvailable: true,
    sprintCatalogReady: true,
    selectedSprint: 42,
    isCompletedSprintSelected: false,
    activeGroupTeamIds: ['team-a'],
};

test('Scenario surface is enabled when every precondition holds', async () => {
    const { getScenarioSurfaceAvailability } = await loadModule();
    assert.deepEqual(getScenarioSurfaceAvailability(ready), { disabled: false, reason: '' });
});

test('each missing precondition disables Scenario with its own reason', async () => {
    const { getScenarioSurfaceAvailability } = await loadModule();
    const cases = [
        [{ engWorkspaceConfigured: false }, /workspace configured/],
        [{ scenarioPlannerAvailable: false }, /not available/],
        [{ scenarioPlannerAvailable: null }, /not available/],
        [{ sprintCatalogReady: false }, /Sprint catalog/],
        [{ selectedSprint: '' }, /Select a Sprint/],
        [{ isCompletedSprintSelected: true }, /completed/],
        [{ activeGroupTeamIds: [] }, /no Teams\. Add Teams to this Department in Settings/],
        [{ activeGroupTeamIds: undefined }, /Add Teams to this Department in Settings/],
    ];
    for (const [override, reason] of cases) {
        const result = getScenarioSurfaceAvailability({ ...ready, ...override });
        assert.equal(result.disabled, true, JSON.stringify(override));
        assert.match(result.reason, reason, JSON.stringify(override));
    }
});

test('EPM Scenario recovery is blocked when access resolved unavailable or the control is disabled', async () => {
    const { isEpmScenarioUnavailable, getScenarioSurfaceAvailability } = await loadModule();
    const enabled = getScenarioSurfaceAvailability(ready);
    const disabled = getScenarioSurfaceAvailability({ ...ready, isCompletedSprintSelected: true });
    assert.equal(isEpmScenarioUnavailable({ epmReadReady: true, epmNavigationVisible: true, scenarioAvailability: enabled }), false);
    assert.equal(isEpmScenarioUnavailable({ epmReadReady: false, epmNavigationVisible: false, scenarioAvailability: enabled }), false, 'a cold null access is not unavailable');
    assert.equal(isEpmScenarioUnavailable({ epmReadReady: true, epmNavigationVisible: false, scenarioAvailability: enabled }), true);
    assert.equal(isEpmScenarioUnavailable({ epmReadReady: true, epmNavigationVisible: true, scenarioAvailability: disabled }), true);
    for (const reason of [{ engWorkspaceConfigured: false }, { isCompletedSprintSelected: true }]) {
        const availability = getScenarioSurfaceAvailability({ ...ready, ...reason });
        assert.equal(isEpmScenarioUnavailable({ epmReadReady: true, epmNavigationVisible: true, scenarioAvailability: availability }), true);
    }
});
