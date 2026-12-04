const test = require('node:test');
const assert = require('node:assert/strict');
const load = () => import('../frontend/src/eng/planningRowDetailsModel.js');

test('related category contains every deduplicated target including visible rows', async () => {
    const { planningRelatedKeys } = await load();
    const data = { 'SYN-1': [{ key: 'SYN-2', category: 'dependency', direction: 'outward' }, { key: 'SYN-2', category: 'dependency', direction: 'outward' }, { key: 'SYN-3', category: 'dependency', direction: 'inward' }, { key: 'SYN-4', category: 'block', prereqKey: 'SYN-4', dependentKey: 'SYN-1' }] };
    assert.deepEqual(planningRelatedKeys(data, 'SYN-1', 'depends-on'), ['SYN-2']);
    assert.deepEqual(planningRelatedKeys(data, 'SYN-1', 'dependents'), ['SYN-3']);
    assert.deepEqual(planningRelatedKeys(data, 'SYN-1', 'blocked-by'), ['SYN-4']);
    assert.deepEqual(planningRelatedKeys(data, 'SYN-1', 'invalid'), []);
});
