const test = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../frontend/src/eng/teamCapacityRules.js');

test('Planning\'s exact strings and codes are kept', async () => {
    const rules = await load();
    assert.equal(rules.conflictMessage(null), 'Capacity is now blank in Jira. Review and save again, or cancel.');
    assert.equal(rules.conflictMessage(12), 'Capacity changed in Jira to 12.0. Review and save again, or cancel.');
    assert.equal(rules.fixedErrorMessage({ code: 'capacity_forbidden' }), 'Jira did not allow this capacity change.');
    assert.equal(rules.fixedErrorMessage({}), 'Capacity could not be updated in Jira. Try again.');
    assert.deepEqual([...rules.TARGET_FAILURE_CODES], ['invalid_issue_key', 'capacity_issue_not_found', 'capacity_issue_mismatch', 'capacity_field_not_editable']);
    assert.deepEqual([...rules.CONFIG_FAILURE_CODES], ['capacity_config_missing', 'capacity_config_unverified', 'capacity_config_conflict']);
    assert.deepEqual(rules.parseCapacityDraft('0'), { valid: true, value: 0 });
    assert.deepEqual(rules.parseCapacityDraft(' '), { valid: false, value: null });
});

test('buildCapacityPatch carries exactly the four PATCH keys', async () => {
    const { buildCapacityPatch } = await load();
    assert.deepEqual(buildCapacityPatch({ sprintName: '2026Q4', teamName: 'Alpha', expectedCapacity: null, capacity: 8, extra: 1 }),
        { sprintName: '2026Q4', teamName: 'Alpha', expectedCapacity: null, capacity: 8 });
});

test('classifyCapacityFailure keeps an explicit null conflict value and flags target, config, auth and lost responses', async () => {
    const { classifyCapacityFailure } = await load();
    assert.deepEqual(classifyCapacityFailure({ code: 'capacity_conflict', currentCapacity: null }), { code: 'capacity_conflict', isConflict: true, isAuth: false, isUnconfirmed: false, currentCapacity: null, configSuppress: false, invalidTarget: false });
    assert.equal(classifyCapacityFailure({ code: 'capacity_conflict', currentCapacity: 6 }).currentCapacity, 6);
    assert.equal(classifyCapacityFailure({ code: 'capacity_conflict' }).currentCapacity, undefined);
    assert.equal(classifyCapacityFailure({ code: 'capacity_issue_mismatch' }).invalidTarget, true);
    assert.equal(classifyCapacityFailure({ code: 'capacity_config_missing' }).configSuppress, true);
    assert.equal(classifyCapacityFailure({ name: 'AuthenticationRequiredError' }).isAuth, true);
    assert.equal(classifyCapacityFailure(new Error('network')).isUnconfirmed, true);
    assert.equal(classifyCapacityFailure({ code: 'capacity_forbidden' }).isUnconfirmed, false);
});
