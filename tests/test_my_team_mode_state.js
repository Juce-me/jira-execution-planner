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

test('myTeamReadGates: nameKeyed is true for a validated-empty and for a failed catalog, false while the attempt is pending', async () => {
    const { myTeamReadGates } = await load();
    const ready = { configSettled: true, authLocked: false, groupId: 'g-1', sprintValue: '2026Q4', teamId: 't-1', sprintCatalogReady: false };
    assert.equal(myTeamReadGates({ ...ready, catalogAttempt: 'validated' }).nameKeyed, true);
    assert.equal(myTeamReadGates({ ...ready, catalogAttempt: 'failed' }).nameKeyed, true);
    assert.equal(myTeamReadGates({ ...ready, catalogAttempt: 'pending' }).nameKeyed, false);
});

test('myTeamReadGates: auth locked, bootstrap unsettled, no group or an unresolved Sprint value close both gates; roster also needs a Team', async () => {
    const { myTeamReadGates } = await load();
    const ready = { configSettled: true, authLocked: false, groupId: 'g-1', sprintValue: '2026Q4', teamId: 't-1', catalogAttempt: 'validated', sprintCatalogReady: true };
    assert.deepEqual(myTeamReadGates(ready), { nameKeyed: true, idBound: true });
    for (const closed of [{ authLocked: true }, { configSettled: false }, { groupId: '' }, { sprintValue: '' }, { sprintValue: '2026Q5' }]) {
        assert.deepEqual(myTeamReadGates({ ...ready, ...closed }), { nameKeyed: false, idBound: false }, JSON.stringify(closed));
    }
    assert.equal(myTeamReadGates({ ...ready, teamId: null }).nameKeyed, true, '`teams` needs no Team');
    assert.equal(myTeamReadGates({ ...ready, teamId: null }, 'roster').nameKeyed, false, '`roster` needs a selected Team');
});

test('myTeamReadGates: idBound is nameKeyed plus sprintCatalogReady only', async () => {
    const { myTeamReadGates } = await load();
    const ready = { configSettled: true, authLocked: false, groupId: 'g-1', sprintValue: '2026Q4', teamId: 't-1', catalogAttempt: 'failed' };
    assert.equal(myTeamReadGates({ ...ready, sprintCatalogReady: false }).idBound, false);
    assert.equal(myTeamReadGates({ ...ready, sprintCatalogReady: true }).idBound, true);
    assert.equal(myTeamReadGates({ ...ready, catalogAttempt: 'pending', sprintCatalogReady: true }).idBound, false);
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
