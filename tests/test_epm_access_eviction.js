const test = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../frontend/src/epm/epmAccessEviction.mjs');
const denied = { epmReadReady: true, epmNavigationVisible: false, inEpmView: true, dirty: false, canSave: false };

test('a clean draft is evicted at once when EPM access is lost', async () => {
    const { decideEpmAccessEviction } = await load();
    assert.deepEqual(decideEpmAccessEviction(denied), { action: 'evict', offerSave: false });
});

test('a dirty draft holds; Save is offered only when the draft can be saved', async () => {
    const { decideEpmAccessEviction } = await load();
    assert.deepEqual(decideEpmAccessEviction({ ...denied, dirty: true, canSave: true }), { action: 'hold', offerSave: true });
    assert.deepEqual(decideEpmAccessEviction({ ...denied, dirty: true, canSave: false }), { action: 'hold', offerSave: false });
});

test('the hold ends when access returns, and saving or discarding turns it into an eviction', async () => {
    const { decideEpmAccessEviction } = await load();
    assert.equal(decideEpmAccessEviction({ ...denied, dirty: true, epmNavigationVisible: true }).action, 'none');
    assert.equal(decideEpmAccessEviction({ ...denied, dirty: false }).action, 'evict', 'after Save or Discard the draft is clean');
});

test('a cold null access never evicts or holds, and neither does leaving EPM', async () => {
    const { decideEpmAccessEviction } = await load();
    assert.equal(decideEpmAccessEviction({ ...denied, epmReadReady: false }).action, 'none');
    assert.equal(decideEpmAccessEviction({ ...denied, epmReadReady: false, dirty: true }).action, 'none');
    assert.equal(decideEpmAccessEviction({ ...denied, inEpmView: false, dirty: true }).action, 'none');
});

test('a denial together with a completed Sprint still holds a dirty draft', async () => {
    const { decideEpmAccessEviction } = await load();
    // The completed-Sprint reset is a separate effect that skips while the hold is active; the decision ignores the Sprint.
    assert.equal(decideEpmAccessEviction({ ...denied, dirty: true, canSave: false }).action, 'hold');
});
