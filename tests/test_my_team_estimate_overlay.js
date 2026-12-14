const test = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../frontend/src/myTeam/estimateOverlay.js');
const payload = (value) => ({ issues: [{ key: 'ALP-1', fields: { customfield_10004: value } }] });
const valueOf = (p) => p.issues[0].fields.customfield_10004;

test('a read started before the write keeps the written value', async () => {
    const { createEstimateOverlay } = await load();
    const overlay = createEstimateOverlay();
    const readSeq = overlay.nextSeq();
    overlay.record('ALP-1', 5);
    assert.equal(valueOf(overlay.apply(payload(2), readSeq)), 5);
    assert.equal(valueOf(overlay.apply(payload(2), readSeq)), 5, 'still held while only older reads arrive');
});

test('a newer read with the same number still clears the entry', async () => {
    const { createEstimateOverlay } = await load();
    const overlay = createEstimateOverlay();
    overlay.record('ALP-1', 5);
    const newer = overlay.nextSeq();
    assert.equal(valueOf(overlay.apply(payload(5), newer)), 5);
    assert.equal(valueOf(overlay.apply(payload(8), overlay.nextSeq())), 8, 'spent: a later Jira value is shown');
});

test('a rollback removes the entry only while its value is still held', async () => {
    const { createEstimateOverlay } = await load();
    const overlay = createEstimateOverlay();
    const readSeq = overlay.nextSeq();
    overlay.record('ALP-1', 5);
    overlay.record('ALP-1', 7);
    overlay.revert('ALP-1', 5);
    assert.equal(valueOf(overlay.apply(payload(2), readSeq)), 7);
    overlay.revert('ALP-1', 7);
    assert.equal(valueOf(overlay.apply(payload(2), readSeq)), 2);
});

test('a separate overlay per scope never shows another scope\'s entry', async () => {
    const { createEstimateOverlay } = await load();
    const a = createEstimateOverlay();
    const b = createEstimateOverlay();
    a.record('ALP-1', 5);
    assert.equal(valueOf(b.apply(payload(2), b.nextSeq())), 2);
    const unchanged = payload(2);
    assert.equal(b.apply(unchanged, 0), unchanged);
});

test('a pending optimistic value survives a read dispatched after it; its confirmation is spent only by a later read', async () => {
    const { createEstimateOverlay } = await import('../frontend/src/myTeam/estimateOverlay.js');
    const overlay = createEstimateOverlay();
    const mk = (points) => ({ issues: [{ key: 'ALP-1', fields: { customfield_10004: points } }] });
    overlay.record('ALP-1', 5, { pending: true });
    const raced = overlay.nextSeq();
    assert.equal(overlay.apply(mk(2), raced).issues[0].fields.customfield_10004, 5, 'a read dispatched after the optimistic edit does not spend it');
    assert.equal(overlay.apply(mk(2), overlay.nextSeq()).issues[0].fields.customfield_10004, 5, 'nor does any later one while pending');
    overlay.record('ALP-1', 5);
    assert.equal(overlay.apply(mk(2), raced).issues[0].fields.customfield_10004, 5, 'the confirmation still covers the earlier read');
    assert.equal(overlay.apply(mk(5), overlay.nextSeq()).issues[0].fields.customfield_10004, 5);
    assert.equal(overlay.apply(mk(9), overlay.nextSeq()).issues[0].fields.customfield_10004, 9, 'spent by the later read');
});
