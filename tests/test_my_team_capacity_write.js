const test = require('node:test');
const assert = require('node:assert/strict');

// The My Team Jira capacity write store (#311 edit actions, Task 6). `fetch` is stubbed; nothing here reaches a server.
const load = () => import('../frontend/src/myTeam/useMyTeamCapacityWrite.js');
const TARGET = { kind: 'jira', issueKey: 'CAP-1', expectedCapacity: 8, sprintName: '2026Q4', teamName: 'Alpha' };
const json = (status, body) => ({ ok: status >= 200 && status < 300, status, headers: { get: () => null }, clone() { return this; }, json: async () => body, text: async () => JSON.stringify(body), type: 'basic' });

function stubFetch(patchReply) {
    const calls = [];
    globalThis.fetch = async (url, init = {}) => {
        const path = String(url).replace(/^https?:\/\/[^/]+/, '').split('?')[0];
        if (path === '/api/auth/csrf') return json(200, { csrfToken: 't' });
        calls.push({ path, method: init.method, body: init.body ? JSON.parse(init.body) : null });
        return patchReply(calls.at(-1));
    };
    return calls;
}

async function fresh(target = TARGET, scope = 'g|41|team-a') {
    const { createCapacityWriteStore } = await load();
    const store = createCapacityWriteStore({ backendUrl: 'http://app.test' });
    store.bind(scope, target);
    return store;
}
const draftOf = (store, scope = 'g|41|team-a') => store.getSnapshot().drafts[scope];

test('save sends the four-key patch with the raw ticket value as expectedCapacity, and holds the acknowledged number', async () => {
    const calls = stubFetch(() => json(200, { capacity: 6, result: 'success' }));
    const store = await fresh();
    store.open();
    await store.save('6');
    assert.deepEqual(calls.map((call) => [call.path, call.method, call.body]), [['/api/capacity/CAP-1', 'PATCH', { sprintName: '2026Q4', teamName: 'Alpha', expectedCapacity: 8, capacity: 6 }]]);
    assert.equal(draftOf(store), undefined);
    assert.equal(store.getSnapshot().held.value, 6);
});

test('a blank ticket sends expectedCapacity null and a blank draft is invalid on the Jira branch', async () => {
    const calls = stubFetch(() => json(200, { capacity: 4 }));
    const store = await fresh({ ...TARGET, expectedCapacity: null });
    store.open();
    await store.save('');
    assert.equal(calls.length, 0);
    assert.equal(draftOf(store).status, 'invalid');
    await store.save('4');
    assert.equal(calls[0].body.expectedCapacity, null);
});

test('a remap of the ticket marks the draft target changed and sends nothing', async () => {
    const calls = stubFetch(() => json(200, {}));
    const store = await fresh();
    store.open();
    store.bind('g|41|team-a', { ...TARGET, issueKey: 'CAP-2' });
    await store.save('6');
    assert.equal(calls.length, 0);
    assert.equal(draftOf(store).status, 'targetChanged');
    store.bind('g|41|team-a', { kind: 'blocked', reason: 'duplicate' });
    await store.save('6');
    assert.equal(calls.length, 0);
});

test('Team A -> B -> A never sends the old draft for B and keeps it for A', async () => {
    const calls = stubFetch(() => json(200, { capacity: 3 }));
    const store = await fresh();
    store.open();
    store.bind('g|41|team-b', { ...TARGET, issueKey: 'CAP-9' });
    assert.equal(draftOf(store, 'g|41|team-b'), undefined, 'B has no draft');
    await store.save('3');
    assert.equal(calls.length, 0);
    store.bind('g|41|team-a', TARGET);
    assert.equal(draftOf(store).text, '8', 'A keeps its draft');
});

test('a conflict with currentCapacity null becomes the new baseline and keeps the typed number', async () => {
    stubFetch(() => json(409, { error: 'capacity_conflict', currentCapacity: null }));
    const store = await fresh();
    store.open();
    await store.save('6');
    const draft = draftOf(store);
    assert.equal(draft.status, 'conflict');
    assert.equal(draft.frozen.expectedCapacity, null);
    assert.equal(draft.text, '6');
    assert.match(draft.error, /now blank in Jira/);
});

test('a refused save keeps the draft with the fixed message; a lost response is uncertain until rechecked', async () => {
    stubFetch(() => json(403, { error: 'capacity_forbidden' }));
    let store = await fresh();
    store.open();
    await store.save('6');
    assert.equal(draftOf(store).status, 'failed');
    assert.equal(draftOf(store).error, 'Jira did not allow this capacity change.');

    const calls = stubFetch(() => { throw new Error('network'); });
    store = await fresh();
    store.open();
    await store.save('6');
    assert.equal(draftOf(store).status, 'uncertain');
    await store.save('6');
    assert.equal(calls.length, 1, 'nothing is sent again before the recheck');
    let refreshed = 0;
    store.startRecheck(() => { refreshed += 1; });
    assert.equal(refreshed, 1);
    assert.equal(draftOf(store).status, 'checking');
    store.settle({ issueKey: 'CAP-1', readAfter: 99, value: 6 });
    assert.equal(draftOf(store), undefined, 'the typed number landed');
});

test('a held number is spent only by a read after its acknowledgement; a failed read leaves it', async () => {
    stubFetch(() => json(200, { capacity: 6 }));
    const store = await fresh();
    store.open();
    await store.save('6');
    const ack = store.getSnapshot().held.ackSeq;
    store.settle({ issueKey: 'CAP-1', readAfter: ack - 1, value: 8 });
    assert.equal(store.getSnapshot().held.value, 6, 'an older read keeps the held value');
    store.settle({ issueKey: 'CAP-1', readAfter: ack + 1, value: 6 });
    assert.equal(store.getSnapshot().held, null);
});

test('a result for another scope is dropped', async () => {
    let release;
    stubFetch(() => new Promise((resolve) => { release = () => resolve(json(200, { capacity: 6 })); }));
    const store = await fresh();
    store.open();
    const pending = store.save('6');
    await new Promise((resolve) => setTimeout(resolve, 5));
    store.bind('g|41|team-b', TARGET);
    release();
    await pending;
    assert.equal(store.getSnapshot().held, null);
});
