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
