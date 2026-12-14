const test = require('node:test');
const assert = require('node:assert/strict');

// #311 Task 4: the effective-capacity table of spec section 8 and the stored-number store behind My Team's number-only editor.
// Synthetic data only; the transport is injected, so nothing here reaches a server.
const loadCapacity = () => import('../frontend/src/myTeam/myTeamCapacity.js');
const loadStore = () => import('../frontend/src/myTeam/useMyTeamStoredCapacity.js');

const own = (value, source = 'user', revision = 2) => ({ status: 'ready', canRead: true, document: { revision, planned: value === null ? null : { value: String(value), source }, inherited: null } });
const inherited = (value, fromSprintId = '40') => ({ status: 'ready', canRead: true, document: { revision: 0, planned: null, inherited: { fromSprintId, planned: { value: String(value), source: 'inherited' } } } });
const none = { status: 'ready', canRead: true, document: { revision: 0, planned: null, inherited: null } };
const one = (capacity) => [{ ticketKey: 'TKT-1', capacity }];
const ok = { rowState: 'ok', rosterStatus: 'ok' };
const SPRINTS = [{ id: 40, name: '2026Q3' }, { id: 41, name: '2026Q4' }];
const capacity = async (over) => (await loadCapacity()).myTeamCapacity({ candidates: one(60), rolesState: ok, stored: none, capacityConfigured: 'ok', sprints: SPRINTS, ...over });

test('row: one readable ticket with a value wins; a differing stored number shows beside it', async () => {
    assert.deepEqual(await capacity({ stored: own(48) }), { value: 60, source: 'ticket', storedLabel: 'Stored number 48', unavailableReason: null });
    assert.equal((await capacity({ stored: own(60) })).storedLabel, null, 'equal numbers add nothing');
});

test('row: a ticket value of 0 is a value', async () => {
    assert.deepEqual(await capacity({ candidates: one(0), stored: own(12) }), { value: 0, source: 'ticket', storedLabel: 'Stored number 12', unavailableReason: null });
});

test('row: a blank ticket uses the effective stored number, else no capacity', async () => {
    assert.deepEqual(await capacity({ candidates: one(null), stored: own(48) }), { value: 48, source: 'stored', storedLabel: null, unavailableReason: null });
    assert.deepEqual(await capacity({ candidates: one(null), stored: none }), { value: null, source: null, storedLabel: null, unavailableReason: null });
});

test('row: an inherited number is labelled', async () => {
    assert.deepEqual(await capacity({ candidates: one(null), stored: inherited(30) }), { value: 30, source: 'inherited', storedLabel: 'Inherited from 2026Q3', unavailableReason: null });
});

test('test_inherited_label_names_the_sprint_or_an_earlier_sprint', async () => {
    assert.equal((await capacity({ candidates: one(null), stored: inherited(30, '40') })).storedLabel, 'Inherited from 2026Q3');
    assert.equal((await capacity({ candidates: one(null), stored: inherited(30, '12') })).storedLabel, 'Inherited from an earlier Sprint');
});

test('row: no ticket (complete search) uses the stored number', async () => {
    assert.equal((await capacity({ candidates: [], rolesState: { rowState: 'missing_ticket', rosterStatus: 'missing_ticket' }, stored: own(20) })).value, 20);
    assert.equal((await capacity({ candidates: [], rolesState: { rowState: 'missing_ticket', rosterStatus: 'missing_ticket' } })).value, null);
});

test('test_not_configured_field_missing_unavailable_and_failed_rows', async () => {
    assert.deepEqual(await capacity({ capacityConfigured: 'not_configured', candidates: [], stored: own(20) }), { value: 20, source: 'stored', storedLabel: null, unavailableReason: null });
    // A field that is not configured keeps tickets: the ticket value is unavailable, so the stored number applies.
    assert.equal((await capacity({ capacityConfigured: 'field_missing', candidates: one(null), stored: own(20) })).value, 20);
    for (const state of ['capacity_unavailable', 'failed']) {
        const result = await capacity({ capacityConfigured: state, stored: own(20) });
        assert.equal(result.value, null, state);
        assert.equal(result.unavailableReason, state);
        assert.equal(result.storedLabel, 'Stored number 20', 'shown separately, not used');
    }
});

test('rows: duplicate, unreadable and incomplete are unavailable, never guessed', async () => {
    const cases = [
        [{ rowState: 'duplicate', rosterStatus: 'duplicate' }, 'duplicate'],
        [{ rowState: 'ok', rosterStatus: 'ticket_unreadable' }, 'ticket_unreadable'],
        [{ rowState: 'incomplete', rosterStatus: null }, 'incomplete'],
        [{ rowState: 'unresolved_name', rosterStatus: null }, 'unresolved_name'],
    ];
    for (const [rolesState, reason] of cases) {
        const result = await capacity({ rolesState, stored: own(20) });
        assert.equal(result.value, null, reason);
        assert.equal(result.unavailableReason, reason);
        assert.equal(result.storedLabel, 'Stored number 20');
    }
});

test('test_stored_number_used_when_capacity_disabled_or_stale_or_loading', async () => {
    // The cases resolvePlannedCapacity suppresses (capacity disabled, a loading or failed Jira capacity read, a stale one)
    // do not exist here: My Team keys by Team id and uses its own stored read, so the number is used whenever the ticket
    // gives no value.
    for (const capacityConfigured of ['not_configured', 'field_missing']) {
        assert.equal((await capacity({ capacityConfigured, candidates: one(null), stored: own(7) })).value, 7, capacityConfigured);
    }
    // A ticket value with a loading stored read still shows the ticket.
    assert.equal((await capacity({ stored: { status: 'loading', canRead: null, document: null } })).value, 60);
    // No ticket value and a loading stored read: no number yet, and not unavailable.
    assert.deepEqual(await capacity({ candidates: one(null), stored: { status: 'loading', canRead: null, document: null } }), { value: null, source: null, storedLabel: null, unavailableReason: 'loading' });
});

test('test_can_read_false_is_unavailable_not_no_stored_number', async () => {
    const result = await capacity({ candidates: one(null), stored: { status: 'ready', canRead: false, document: null } });
    assert.equal(result.value, null);
    assert.equal(result.unavailableReason, 'stored_unreadable');
});

test('test_name_collision_team_still_gets_stored_number_by_id', async () => {
    // An unresolved-name Team has no ticket, but the stored number is keyed by the Team id and still shows separately.
    const result = await capacity({ rolesState: { rowState: 'unresolved_name', rosterStatus: null }, candidates: [], stored: own(9) });
    assert.equal(result.storedLabel, 'Stored number 9');
    const { storedScopeKey } = await loadStore();
    assert.notEqual(storedScopeKey({ sprintId: '41', teamId: 'team-1' }), storedScopeKey({ sprintId: '41', teamId: 'team-2' }));
});

test('test_pencil_hidden_unless_can_save_and_sprint_has_id_with_server_reason', async () => {
    const { pencilState } = await loadCapacity();
    assert.deepEqual(pencilState({ sprintId: '41', capabilities: { canRead: true, canSave: true, reason: null } }), { visible: true, disabled: false, reason: null });
    assert.deepEqual(pencilState({ sprintId: '41', capabilities: { canRead: true, canSave: false, reason: 'Saving needs database-backed sign-in' } }), { visible: true, disabled: true, reason: 'Saving needs database-backed sign-in' });
    assert.deepEqual(pencilState({ sprintId: '41', capabilities: null }), { visible: false, disabled: true, reason: null }, 'unknown capabilities: unavailable, never "cannot save"');
    assert.deepEqual(pencilState({ sprintId: null, capabilities: { canRead: true, canSave: true } }), { visible: false, disabled: true, reason: null });
});

test('test_first_save_documented_materialization_copy', async () => {
    const { FIRST_SAVE_NOTE } = await loadCapacity();
    assert.match(FIRST_SAVE_NOTE, /earlier Sprint/);
    assert.match(FIRST_SAVE_NOTE, /people/);
});

// ---- the stored-number store -------------------------------------------------------------------------------------------

const scopeA = { sprintId: '41', teamId: 'team-a1' };
const scopeB = { sprintId: '41', teamId: 'team-a2' };
const readBody = (teamId, document, extra = {}) => ({ sprintId: '41', capabilities: { canRead: true, canSave: true, reason: null }, byTeam: { [teamId]: document }, failedTeamIds: [], ...extra });
function deferred() { let resolve; let reject; const promise = new Promise((res, rej) => { resolve = res; reject = rej; }); return { promise, resolve, reject }; }
const flush = () => new Promise((resolve) => setImmediate(resolve));

async function makeStore({ read, save } = {}) {
    const { createStoredCapacityStore } = await loadStore();
    const calls = { read: [], save: [] };
    const store = createStoredCapacityStore({
        backendUrl: '',
        transport: {
            read: (backendUrl, scope, options) => { calls.read.push(scope); return read ? read(scope, options) : Promise.resolve(readBody(scope.teamId, { revision: 0, planned: null, inherited: null })); },
            save: (backendUrl, scope, body) => { calls.save.push({ scope, body }); return save ? save(scope, body) : Promise.resolve({ teamId: scope.teamId, sprintId: scope.sprintId, revision: 1, planned: body.planned.value === null ? null : body.planned, inherited: null }); },
        },
    });
    return { store, calls };
}

test('the exact read and save bodies', async () => {
    const { store, calls } = await makeStore();
    await store.read(scopeA);
    assert.deepEqual(calls.read, [scopeA]);
    store.open(scopeA); store.change(scopeA, '5');
    await store.save(scopeA);
    store.open(scopeA); store.change(scopeA, '');
    await store.save(scopeA);
    assert.deepEqual(calls.save.map((call) => call.body), [
        { teamId: 'team-a1', changes: [], planned: { value: '5', source: 'user' } },
        { teamId: 'team-a1', changes: [], planned: { value: null } },
    ]);
});

test('invalid numbers are refused locally and never sent', async () => {
    const { store, calls } = await makeStore();
    for (const text of ['-1', '10001', '1.234', 'abc']) {
        store.open(scopeA); store.change(scopeA, text);
        await store.save(scopeA);
        assert.equal(store.getSnapshot().drafts[(await loadStore()).storedScopeKey(scopeA)].status, 'invalid', text);
    }
    assert.equal(calls.save.length, 0);
});

test('test_pending_or_failed_save_changes_nothing_until_ack', async () => {
    const pending = deferred();
    const { store } = await makeStore({ read: () => Promise.resolve(readBody('team-a1', { revision: 2, planned: { value: '10', source: 'user' }, inherited: null })), save: () => pending.promise });
    const { storedScopeKey } = await loadStore();
    const key = storedScopeKey(scopeA);
    await store.read(scopeA);
    store.open(scopeA); store.change(scopeA, '12');
    const saving = store.save(scopeA);
    assert.equal(store.getSnapshot().drafts[key].status, 'saving');
    assert.equal(store.getSnapshot().docs[key].document.planned.value, '10', 'the shown number waits for the acknowledgement');
    pending.reject(Object.assign(new Error('refused'), { status: 503, code: 'review_storage_unavailable' }));
    await saving;
    assert.equal(store.getSnapshot().drafts[key].status, 'failed');
    assert.equal(store.getSnapshot().drafts[key].text, '12', 'the draft is kept');
    assert.equal(store.getSnapshot().docs[key].document.planned.value, '10');
    store.discard(scopeA);
    assert.equal(store.getSnapshot().drafts[key], undefined);
});

test('test_unconfirmed_patch_rereads_and_resends_only_if_different', async () => {
    const { storedScopeKey } = await loadStore();
    const key = storedScopeKey(scopeA);
    const unconfirmed = () => Promise.reject(Object.assign(new Error('no status'), { unconfirmed: true }));
    // (a) the re-read shows the own number equal to the draft: acknowledged, no resend.
    let reads = [readBody('team-a1', { revision: 1, planned: null, inherited: null }), readBody('team-a1', { revision: 2, planned: { value: '5', source: 'user' }, inherited: null })];
    let made = await makeStore({ read: () => Promise.resolve(reads.shift()), save: unconfirmed });
    await made.store.read(scopeA);
    made.store.open(scopeA); made.store.change(scopeA, '5');
    await made.store.save(scopeA);
    assert.equal(made.store.getSnapshot().drafts[key], undefined);
    assert.equal(made.store.getSnapshot().docs[key].document.planned.value, '5');
    assert.equal(made.calls.save.length, 1);
    // (b) an equal inherited value proves nothing: uncertain, resend offered.
    reads = [readBody('team-a1', { revision: 0, planned: null, inherited: null }), readBody('team-a1', { revision: 0, planned: null, inherited: { fromSprintId: '40', planned: { value: '5', source: 'inherited' } } })];
    made = await makeStore({ read: () => Promise.resolve(reads.shift()), save: unconfirmed });
    await made.store.read(scopeA);
    made.store.open(scopeA); made.store.change(scopeA, '5');
    await made.store.save(scopeA);
    assert.equal(made.store.getSnapshot().drafts[key].status, 'uncertain');
    assert.equal(made.store.getSnapshot().drafts[key].resend, true);
    // (c) the Team in failedTeamIds proves nothing either.
    reads = [readBody('team-a1', { revision: 0, planned: null, inherited: null }), { sprintId: '41', capabilities: null, byTeam: {}, failedTeamIds: ['team-a1'] }];
    made = await makeStore({ read: () => Promise.resolve(reads.shift()), save: unconfirmed });
    await made.store.read(scopeA);
    made.store.open(scopeA); made.store.change(scopeA, '5');
    await made.store.save(scopeA);
    assert.equal(made.store.getSnapshot().drafts[key].status, 'uncertain');
    // (d) a different own number: uncertain with resend; Retry sends again.
    reads = [readBody('team-a1', { revision: 0, planned: null, inherited: null }), readBody('team-a1', { revision: 3, planned: { value: '7', source: 'user' }, inherited: null })];
    made = await makeStore({ read: () => Promise.resolve(reads.shift()), save: unconfirmed });
    await made.store.read(scopeA);
    made.store.open(scopeA); made.store.change(scopeA, '5');
    await made.store.save(scopeA);
    assert.equal(made.store.getSnapshot().drafts[key].resend, true);
    assert.equal(made.calls.save.length, 1, 'no automatic resend');
});

test('test_draft_survives_leaving_mode_team_switch_and_manual_refresh', async () => {
    const { store, calls } = await makeStore();
    const { storedScopeKey } = await loadStore();
    await store.read(scopeA);
    store.open(scopeA); store.change(scopeA, '44');
    // Switching to Team B and back, and a manual Refresh (a forced re-read), keep A's draft and never save it.
    await store.read(scopeB);
    await store.read(scopeA, { force: true });
    assert.equal(store.getSnapshot().drafts[storedScopeKey(scopeA)].text, '44');
    assert.equal(store.getSnapshot().drafts[storedScopeKey(scopeB)], undefined);
    assert.equal(calls.save.length, 0);
});

test('a late acknowledgement for another scope updates only that scope', async () => {
    const pending = deferred();
    const { store } = await makeStore({ save: (scope) => (scope.teamId === 'team-a1' ? pending.promise : Promise.resolve(null)) });
    const { storedScopeKey } = await loadStore();
    await store.read(scopeA); await store.read(scopeB);
    store.open(scopeA); store.change(scopeA, '9');
    const saving = store.save(scopeA);
    store.open(scopeB); store.change(scopeB, '3');
    pending.resolve({ teamId: 'team-a1', sprintId: '41', revision: 1, planned: { value: '9', source: 'user' }, inherited: null });
    await saving; await flush();
    assert.equal(store.getSnapshot().docs[storedScopeKey(scopeA)].document.planned.value, '9');
    assert.equal(store.getSnapshot().docs[storedScopeKey(scopeB)].document.planned, null);
    assert.equal(store.getSnapshot().drafts[storedScopeKey(scopeB)].text, '3', "B's draft is untouched");
});

test('a stale read never overwrites a newer revision', async () => {
    const slow = deferred();
    let first = true;
    const { store } = await makeStore({ read: () => { if (first) { first = false; return slow.promise; } return Promise.resolve(readBody('team-a1', { revision: 4, planned: { value: '8', source: 'user' }, inherited: null })); } });
    const { storedScopeKey } = await loadStore();
    const late = store.read(scopeA);
    await store.read(scopeA, { force: true });
    slow.resolve(readBody('team-a1', { revision: 2, planned: { value: '1', source: 'user' }, inherited: null }));
    await late;
    assert.equal(store.getSnapshot().docs[storedScopeKey(scopeA)].document.revision, 4);
});

// ---- fix round 1 (task-4-review.md) -------------------------------------------------------------------------------------

test('a candidates_unavailable roster makes capacity unavailable: never the stored number, never "No capacity set"', async () => {
    const rolesState = { rowState: 'ok', rosterStatus: 'candidates_unavailable' };
    assert.deepEqual(await capacity({ candidates: [], rolesState, stored: own(48) }), { value: null, source: null, storedLabel: 'Stored number 48', unavailableReason: 'candidates_unavailable' });
    assert.deepEqual(await capacity({ candidates: [], rolesState, stored: none }), { value: null, source: null, storedLabel: null, unavailableReason: 'candidates_unavailable' });
});

test('the editor opens pre-filled with the own, else the inherited, else the given ticket-only number', async () => {
    const { storedScopeKey } = await loadStore();
    const key = storedScopeKey(scopeA);
    const ownStore = await makeStore({ read: () => Promise.resolve(readBody('team-a1', own(12).document)) });
    await ownStore.store.read(scopeA); ownStore.store.open(scopeA, 60);
    assert.equal(ownStore.store.getSnapshot().drafts[key].text, '12');
    const inheritedStore = await makeStore({ read: () => Promise.resolve(readBody('team-a1', inherited(60).document)) });
    await inheritedStore.store.read(scopeA); inheritedStore.store.open(scopeA);
    assert.equal(inheritedStore.store.getSnapshot().drafts[key].text, '60');
    const ticketStore = await makeStore();
    await ticketStore.store.read(scopeA); ticketStore.store.open(scopeA, 45);
    assert.equal(ticketStore.store.getSnapshot().drafts[key].text, '45');
});

test('Enter without a change closes the editor and sends nothing; a clear with no own number sends nothing', async () => {
    const { storedScopeKey } = await loadStore();
    const key = storedScopeKey(scopeA);
    const { store, calls } = await makeStore({ read: () => Promise.resolve(readBody('team-a1', inherited(60).document)) });
    await store.read(scopeA);
    store.open(scopeA);
    await store.save(scopeA);
    assert.equal(store.getSnapshot().drafts[key], undefined, 'unchanged inherited number: no-op close');
    store.open(scopeA); store.change(scopeA, '60.0');
    await store.save(scopeA);
    assert.equal(store.getSnapshot().drafts[key], undefined, 'numerically equal: no-op close');
    store.open(scopeA); store.change(scopeA, '');
    await store.save(scopeA);
    assert.equal(store.getSnapshot().drafts[key], undefined, 'nothing own to clear: no-op close');
    assert.deepEqual(calls.save, []);
    store.open(scopeA); store.change(scopeA, '61');
    await store.save(scopeA);
    assert.deepEqual(calls.save.map((call) => call.body.planned), [{ value: '61', source: 'user' }], 'a real change still saves');
});

test('a save answered without a document re-reads the number instead of showing the old one as saved', async () => {
    let reads = 0;
    const { store, calls } = await makeStore({
        read: () => { reads += 1; return Promise.resolve(readBody('team-a1', reads === 1 ? own(10).document : own(11, 'user', 3).document)); },
        save: () => Promise.resolve(null),
    });
    await store.read(scopeA);
    store.open(scopeA); store.change(scopeA, '11');
    await store.save(scopeA);
    assert.equal(calls.read.length, 2);
    const { storedScopeKey } = await loadStore();
    assert.equal(store.getSnapshot().docs[storedScopeKey(scopeA)].document.planned.value, '11');
});

test('a terminal 401 (the real AuthenticationRequiredError) is rethrown from read and save', async () => {
    const { AuthenticationRequiredError } = await import('../frontend/src/api/authRequired.js');
    const authError = new AuthenticationRequiredError();
    const { store } = await makeStore({ read: () => Promise.reject(authError), save: () => Promise.reject(authError) });
    await assert.rejects(store.read(scopeA), AuthenticationRequiredError);
    store.open(scopeA); store.change(scopeA, '5');
    await assert.rejects(store.save(scopeA), AuthenticationRequiredError);
});

test('jiraCapacityTarget: one whole-match ticket is jira; every other state is stored or blocked with its reason', async () => {
    const { jiraCapacityTarget } = await import('../frontend/src/myTeam/myTeamCapacity.js');
    const base = {
        teamRow: { state: 'ok', scenarioSizeCounted: true }, roster: { rosterStatus: 'ok', candidates: [{ ticketKey: 'CAP-1', capacity: 8, wholeMatchKey: 'alpha', sprintToken: '2026Q4' }] },
        teamName: 'Alpha', sprintValue: '2026Q4', mutationEnabled: true, capacityConfigured: 'ok', ticketsComplete: true,
    };
    const withTicket = (patch) => ({ ...base, roster: { ...base.roster, candidates: [{ ...base.roster.candidates[0], ...patch }] } });
    assert.deepEqual(jiraCapacityTarget(base), { kind: 'jira', issueKey: 'CAP-1', expectedCapacity: 8, sprintName: '2026Q4', teamName: 'Alpha' });
    assert.equal(jiraCapacityTarget(withTicket({ capacity: null })).expectedCapacity, null, 'a blank exact ticket is jira');
    assert.equal(jiraCapacityTarget(withTicket({ capacity: 0 })).expectedCapacity, 0, 'a zero ticket keeps 0');
    assert.deepEqual(jiraCapacityTarget({ ...base, teamRow: { state: 'ok', scenarioSizeCounted: false } }), { kind: 'blocked', reason: 'combined_ticket' });
    assert.deepEqual(jiraCapacityTarget(withTicket({ sprintToken: '2026Q3' })), { kind: 'blocked', reason: 'sprint_mismatch' });
    assert.equal(jiraCapacityTarget({ ...withTicket({ sprintToken: '2026q4' }), sprintValue: '2026Q4' }).kind, 'jira', 'the wire token, not a display label, is compared');
    assert.deepEqual(jiraCapacityTarget({ ...base, mutationEnabled: false }), { kind: 'blocked', reason: 'mutation_disabled' });
    const missing = { ...base, teamRow: { state: 'missing_ticket' }, roster: { rosterStatus: 'missing_ticket', candidates: [] } };
    assert.deepEqual(jiraCapacityTarget(missing), { kind: 'stored', reason: 'confirmed_missing' });
    assert.equal(jiraCapacityTarget({ ...missing, ticketsComplete: false }).kind, 'blocked', 'an incomplete read proves nothing');
    assert.deepEqual(jiraCapacityTarget({ ...base, capacityConfigured: 'not_configured' }), { kind: 'blocked', reason: 'requires_resolution' }, 'only an empty project is stored');
    assert.deepEqual(jiraCapacityTarget({ ...base, capacityConfigured: 'not_configured', capacityConfigReason: 'empty_project' }), { kind: 'stored', reason: 'unconfigured' });
    assert.deepEqual(jiraCapacityTarget({ ...base, capacityConfigured: 'failed' }), { kind: 'blocked', reason: 'failed' });
    assert.deepEqual(jiraCapacityTarget({ ...base, roster: { rosterStatus: 'duplicate', candidates: [] } }), { kind: 'blocked', reason: 'duplicate' });
    const two = { ...base, roster: { rosterStatus: 'ok', candidates: [base.roster.candidates[0], { ...base.roster.candidates[0], ticketKey: 'CAP-2' }] } };
    assert.deepEqual(jiraCapacityTarget(two), { kind: 'blocked', reason: 'duplicate' }, 'a selected duplicate never collapses to one editable ticket');
    assert.equal(jiraCapacityTarget(withTicket({ capacityReadable: false })).reason, 'capacity_unreadable');
    assert.equal(jiraCapacityTarget({ ...base, roster: { ...base.roster, ticketKey: 'CAP-1', capacity: 5, capacityReadable: true } }).expectedCapacity, 5, 'a fresh roster read wins over the search-time value');
    assert.deepEqual(jiraCapacityTarget({ ...base, teamRow: { state: 'unresolved_name' } }), { kind: 'blocked', reason: 'unresolved_name' });
});
