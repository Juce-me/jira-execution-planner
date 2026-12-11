const test = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../frontend/src/myTeam/myTeamModeState.js');

// Synthetic Department: ids are opaque catalog Team ids, names come from the Team catalog or the `teams` read.
const TEAMS = ['t-3', 't-1', 't-2'];
const NAMES = { 't-1': 'beta', 't-2': 'Alpha', 't-3': 'gamma' };
const base = (overrides = {}) => ({ teamIds: TEAMS, names: NAMES, namesSettled: true, roleTeamIds: [], rolesUsable: true, rememberedTeamId: null, ...overrides });

test('default Team: a role beats the remembered Team when the remembered Team has no role', async () => {
    const { chooseDefaultMyTeam } = await load();
    assert.deepEqual(chooseDefaultMyTeam(base({ roleTeamIds: ['t-3'], rememberedTeamId: 't-1' })), { teamId: 't-3', status: 'chosen' });
});

test('default Team: the remembered Team wins among the role Teams', async () => {
    const { chooseDefaultMyTeam } = await load();
    assert.equal(chooseDefaultMyTeam(base({ roleTeamIds: ['t-2', 't-3'], rememberedTeamId: 't-3' })).teamId, 't-3');
});

test('default Team: two role Teams and no remembered Team open the alphabetically first by casefolded name', async () => {
    const { chooseDefaultMyTeam } = await load();
    assert.equal(chooseDefaultMyTeam(base({ roleTeamIds: ['t-1', 't-2'] })).teamId, 't-2', 'Alpha sorts before beta, case-insensitively');
});

test('default Team: a lowercase name sorts by its letters, not before or after capitals by code point', async () => {
    const { chooseDefaultMyTeam } = await load();
    const names = { 't-5': 'Beta', 't-6': 'alpha' };
    assert.equal(chooseDefaultMyTeam(base({ teamIds: ['t-5', 't-6'], names, roleTeamIds: [] })).teamId, 't-6', 'alpha before Beta');
});

test('default Team: two Teams with the same name are ordered by id', async () => {
    const { chooseDefaultMyTeam } = await load();
    const names = { 't-9': 'Same', 't-4': 'same' };
    assert.equal(chooseDefaultMyTeam(base({ teamIds: ['t-9', 't-4'], names, roleTeamIds: ['t-9', 't-4'] })).teamId, 't-4');
    assert.equal(chooseDefaultMyTeam(base({ teamIds: ['t-9', 't-4'], names, roleTeamIds: [] })).teamId, 't-4');
});

test('default Team: with no role the Department remembered Team opens', async () => {
    const { chooseDefaultMyTeam } = await load();
    assert.equal(chooseDefaultMyTeam(base({ rememberedTeamId: 't-3' })).teamId, 't-3');
});

test('default Team: a remembered Team that left the Department falls back to the alphabetical first', async () => {
    const { chooseDefaultMyTeam } = await load();
    assert.equal(chooseDefaultMyTeam(base({ rememberedTeamId: 't-gone' })).teamId, 't-2');
});

test('default Team: a remembered id of another Department is never applied here (per-Department independence)', async () => {
    const { chooseDefaultMyTeam } = await load();
    const other = chooseDefaultMyTeam(base({ teamIds: ['o-1', 'o-2'], names: { 'o-1': 'Zed', 'o-2': 'Yak' }, rememberedTeamId: 't-3' }));
    assert.equal(other.teamId, 'o-2');
    assert.equal(chooseDefaultMyTeam(base({ rememberedTeamId: 't-3' })).teamId, 't-3');
});

test('default Team: incomplete roles or an unavailable Sprint state are unknown roles, so rule 2 or 3 applies', async () => {
    const { chooseDefaultMyTeam } = await load();
    assert.equal(chooseDefaultMyTeam(base({ roleTeamIds: ['t-3'], rolesUsable: false, rememberedTeamId: 't-1' })).teamId, 't-1', 'rule 2');
    assert.equal(chooseDefaultMyTeam(base({ roleTeamIds: ['t-3'], rolesUsable: false })).teamId, 't-2', 'rule 3');
});

test('default Team: a manual pick beats a late default', async () => {
    const { chooseDefaultMyTeam } = await load();
    assert.deepEqual(chooseDefaultMyTeam(base({ pickedTeamId: 't-1', roleTeamIds: ['t-3'], rememberedTeamId: 't-3' })), { teamId: 't-1', status: 'picked' });
    assert.equal(chooseDefaultMyTeam(base({ pickedTeamId: 't-gone', roleTeamIds: ['t-3'] })).teamId, 't-3', 'a pick outside the Department is ignored');
});

test('default Team: the rule waits for names, never picks by id while a resolved Team exists, and asks to choose when none resolved', async () => {
    const { chooseDefaultMyTeam } = await load();
    assert.deepEqual(chooseDefaultMyTeam(base({ names: { 't-1': 'beta' }, namesSettled: false })), { teamId: null, status: 'waiting' });
    assert.equal(chooseDefaultMyTeam(base({ names: { 't-1': 'beta' }, namesSettled: true })).teamId, 't-1', 'unresolved Teams sort last');
    assert.deepEqual(chooseDefaultMyTeam(base({ names: {}, namesSettled: true })), { teamId: null, status: 'choose' });
    assert.deepEqual(chooseDefaultMyTeam(base({ teamIds: [] })), { teamId: null, status: 'choose' }, 'defensive guard: no Teams');
});

test('myTeamReadGate: one gate, open only with the App\'s sprintCatalogReady; a failed, validated-empty or pending catalog opens nothing', async () => {
    const { myTeamReadGate } = await load();
    const ready = { configSettled: true, authLocked: false, groupId: 'g-1', sprintValue: '2026Q4', teamId: 't-1', sprintCatalogReady: true };
    assert.equal(myTeamReadGate(ready), true);
    // `teams` no longer runs on a failed or validated-empty catalog (the 2026-12-10 name-keyed exception was removed on 2026-12-11).
    assert.equal(myTeamReadGate({ ...ready, sprintCatalogReady: false }), false);
    assert.equal(myTeamReadGate({ ...ready, sprintCatalogReady: false }, 'roster'), false);
});

test('myTeamReadGate: auth locked, bootstrap unsettled, no group or an unresolved Sprint value close it; roster also needs a Team', async () => {
    const { myTeamReadGate } = await load();
    const ready = { configSettled: true, authLocked: false, groupId: 'g-1', sprintValue: '2026Q4', teamId: 't-1', sprintCatalogReady: true };
    for (const closed of [{ authLocked: true }, { configSettled: false }, { groupId: '' }, { sprintValue: '' }, { sprintValue: '2026Q5' }]) {
        assert.equal(myTeamReadGate({ ...ready, ...closed }), false, JSON.stringify(closed));
    }
    assert.equal(myTeamReadGate({ ...ready, teamId: null }), true, '`teams` needs no Team');
    assert.equal(myTeamReadGate({ ...ready, teamId: null }, 'roster'), false, '`roster` needs a selected Team');
});

test('the name-keyed gate is gone', async () => {
    const state = await load();
    assert.equal(state.myTeamReadGates, undefined);
});

test('myTeamCatalogAttempt: validated with or without Sprints, failed or exhausted without a snapshot, else pending', async () => {
    const { myTeamCatalogAttempt } = await load();
    assert.equal(myTeamCatalogAttempt({ authority: 'validated', availableSprints: [] }), 'validated');
    assert.equal(myTeamCatalogAttempt({ authority: 'validated', availableSprints: [{ id: 1 }] }), 'validated');
    assert.equal(myTeamCatalogAttempt({ authority: 'cached', status: 'error', validatedSnapshot: null }), 'failed');
    assert.equal(myTeamCatalogAttempt({ authority: 'cached', status: 'exhausted', validatedSnapshot: null }), 'failed');
    assert.equal(myTeamCatalogAttempt({ authority: 'auth_locked' }), 'auth_locked');
    assert.equal(myTeamCatalogAttempt({ authority: 'cached', status: 'loading' }), 'pending');
});

test('useMyTeamScopeState: a link with no admitted Team keeps source link unsettled; the default rule settles it', () => {
    const path = require('node:path');
    const { mountBundledHook } = require('./react_hook_harness');
    const hook = mountBundledHook({ entry: path.join(__dirname, '..', 'frontend', 'src', 'myTeam', 'myTeamModeState.js'), exportName: 'useMyTeamScopeState', makeProps: () => ({}) });
    hook.render().selectTeam(null, 'link');
    let scope = hook.render();
    assert.deepEqual({ teamId: scope.teamId, source: scope.source, settled: scope.settled }, { teamId: null, source: 'link', settled: false });
    scope.selectTeam(null, 'default');
    scope = hook.render();
    assert.deepEqual({ teamId: scope.teamId, source: scope.source, settled: scope.settled }, { teamId: null, source: null, settled: true });
    scope.selectTeam('t-1', 'pick');
    scope = hook.render();
    assert.deepEqual({ teamId: scope.teamId, source: scope.source, settled: scope.settled }, { teamId: 't-1', source: 'pick', settled: true });
});

// Task 5d-1: the attention gate (spec section 7, rev 12). Synthetic Sprint values and ids.
const GATE = { structure: 'delivery', sprintValue: '2026Q4', activeSprintValue: '2026Q4', sprintId: '7001', catalogState: 'active' };

test('test_readiness_gate_requires_delivery_current_or_future_admitted_id_and_catalog_state', async () => {
    const { myTeamReadinessGate } = await load();
    assert.deepEqual(myTeamReadinessGate(GATE), { ok: true, block: 'shown', reason: null, sprintKind: 'current', epicsRequiredAvailable: true });
    const future = myTeamReadinessGate({ ...GATE, sprintValue: '2027Q1', catalogState: 'future' });
    assert.equal(future.ok, true);
    assert.equal(future.sprintKind, 'future');
    assert.equal(myTeamReadinessGate({ ...GATE, catalogState: 'FUTURE' }).ok, true, 'the catalog state is compared case-insensitively');
    // Previous Sprint: no block at all (hidden), before any attention read.
    assert.deepEqual(myTeamReadinessGate({ ...GATE, sprintValue: '2026Q3', catalogState: 'closed' }),
        { ok: false, block: 'hidden', reason: 'previous_sprint', sprintKind: 'previous', epicsRequiredAvailable: false });
    // Legacy structure: "Not available for this Sprint", before any attention read.
    const legacy = myTeamReadinessGate({ ...GATE, structure: 'legacy' });
    assert.deepEqual([legacy.ok, legacy.block, legacy.reason], [false, 'not_available', 'legacy_structure']);
    // No admitted numeric id: unavailable, derived from the id (no readiness status is an input).
    for (const sprintId of [null, '', '2026Q4', 'abc', ' ']) {
        const gate = myTeamReadinessGate({ ...GATE, sprintId });
        assert.deepEqual([gate.ok, gate.block, gate.reason], [false, 'unavailable', 'no_admitted_id'], String(sprintId));
    }
    // No active Sprint value (the order cannot be decided): unavailable, never "current".
    const unresolved = myTeamReadinessGate({ ...GATE, activeSprintValue: null });
    assert.deepEqual([unresolved.ok, unresolved.block, unresolved.reason], [false, 'unavailable', 'sprint_unresolved']);
});

test('test_catalog_state_mismatch_makes_epics_required_alone_unavailable', async () => {
    const { myTeamReadinessGate } = await load();
    for (const catalogState of ['closed', '', null, 'unknown']) {
        const gate = myTeamReadinessGate({ ...GATE, catalogState });
        assert.equal(gate.ok, false, `${catalogState}: no readiness read`);
        assert.equal(gate.block, 'shown', `${catalogState}: the cohort categories still render`);
        assert.equal(gate.epicsRequiredAvailable, false);
        assert.equal(gate.reason, 'catalog_state');
    }
});

test('the readiness gate never reads a readiness status: idle is not an input', async () => {
    const { myTeamReadinessGate } = await load();
    assert.equal(myTeamReadinessGate({ ...GATE, readinessStatus: 'idle' }).ok, true);
    assert.equal(myTeamReadinessGate({ ...GATE, sprintId: null, readinessStatus: 'ready' }).block, 'unavailable');
});
