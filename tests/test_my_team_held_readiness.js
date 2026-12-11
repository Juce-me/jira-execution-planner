const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const esbuild = require('esbuild');
const { mountBundledHook } = require('./react_hook_harness');

// My Team's held Department readiness snapshot (#311 Task 5d-1, spec section 7 held-copy contract). The REAL hook runs on the
// minimal React runtime; the readiness input is a plain object shaped like `useStoryReadiness`'s result. Synthetic ids only.
const entry = path.resolve(__dirname, '../frontend/src/myTeam/useHeldReadiness.js');
const SCOPE_A = { groupId: 'g-1', sprintId: '7001', sprintName: '2026Q4', sprintState: 'active' };
const SCOPE_B = { groupId: 'g-1', sprintId: '7002', sprintName: '2027Q1', sprintState: 'future' };
const scopeKeyOf = scope => [scope.groupId, scope.sprintId, scope.sprintName, scope.sprintState].map(v => `${v.length}:${v}`).join('|');
const snapshotOf = (scope, ...keys) => ({
    schemaVersion: 1, complete: true, scope: { ...scope },
    epics: keys.map(key => ({ key, summary: key, projectKey: 'INIT', missingTeams: [{ id: 't-a', name: 'Alpha', reason: 'no_stories' }, ...(key.endsWith('2') ? [{ id: 't-b', name: 'Beta', reason: 'no_stories' }] : [])] })),
});
// The pure helpers, bundled once (React is not called by them).
const helpers = (() => {
    const code = esbuild.buildSync({ entryPoints: [entry], bundle: true, write: false, platform: 'node', format: 'cjs', external: ['react'] }).outputFiles[0].text;
    const module = { exports: {} };
    new Function('module', 'exports', 'require', code)(module, module.exports, require);
    return module.exports;
})();
// `readUnder` is what useStoryReadiness records for a READY read: the (scopeKey, authRevision, configRevision) it was read under.
// The dashboard passes `readinessRevisionsFor(...)` as the hook's revisions, so a matching read is provably for the current key.
const readUnderOf = (scope, authority = AUTH, configuration = CONFIG) => ({ scopeKey: scopeKeyOf(scope), ...helpers.readinessRevisionsFor({ authority, configuration }) });
const ready = (scope, snapshot, under = readUnderOf(scope)) => ({ status: 'ready', snapshot, error: null, canRetry: false, scope, scopeKey: scopeKeyOf(scope), readUnder: under });
const loading = scope => ({ status: 'loading', snapshot: null, error: null, canRetry: false, scope, scopeKey: scopeKeyOf(scope) });
const failed = (scope, status, httpStatus, extra = {}) => ({
    status, snapshot: null, error: { code: extra.code || 'story_readiness_unavailable', httpStatus, ...(extra.recoveryUrl ? { recoveryUrl: extra.recoveryUrl } : {}) },
    canRetry: status === 'unavailable', scope, scopeKey: scopeKeyOf(scope), retry: () => {},
});
const AUTH = { authRevision: '0', authMode: 'oauth', jiraUrl: 'https://jira.example.invalid', principal: 'p-1' };
const CONFIG = { configRevision: '3:0', groupConfigRevision: 12, teamIds: ['t-a', 't-b'] };

function mount(props = {}) {
    let clock = 1000;
    const hook = mountBundledHook({
        entry, exportName: 'useHeldReadiness',
        makeProps: () => ({ gateOk: true, groupResolved: true, authority: AUTH, configuration: CONFIG, teamId: 't-a', now: () => clock, ...props }),
    });
    return { hook, tick: (ms = 1000) => { clock += ms; } };
}
const keys = result => (result.snapshot?.epics || []).map(epic => epic.key);
const teamKeys = result => result.teamEntries.map(item => item.epic.key);

test('test_transient_502_429_or_network_failure_keeps_held_copy_with_last_updated_under_the_same_key', () => {
    const { hook, tick } = mount();
    const snap = snapshotOf(SCOPE_A, 'INIT-1');
    let result = hook.render({ readiness: ready(SCOPE_A, snap) });
    assert.equal(result.state, 'ready');
    assert.equal(result.lastUpdated, 1000);
    tick();
    result = hook.render({ readiness: loading(SCOPE_A) });
    assert.deepEqual([result.state, result.refreshing, keys(result), result.lastUpdated], ['held', true, ['INIT-1'], 1000], 'in-flight replacement');
    for (const httpStatus of [502, 503, 429, 0]) {
        result = hook.render({ readiness: failed(SCOPE_A, 'unavailable', httpStatus) });
        assert.deepEqual([result.state, result.failed, keys(result), result.lastUpdated], ['held', true, ['INIT-1'], 1000], String(httpStatus));
        assert.equal(typeof result.retry, 'function');
    }
    tick();
    const fresh = snapshotOf(SCOPE_A, 'INIT-3');
    result = hook.render({ readiness: ready(SCOPE_A, fresh) });
    assert.deepEqual([result.state, keys(result), result.lastUpdated], ['ready', ['INIT-3'], 3000]);
});

test('test_403_missing_project_access_clears_held_copy_and_shows_access_denied', () => {
    const { hook } = mount();
    hook.render({ readiness: ready(SCOPE_A, snapshotOf(SCOPE_A, 'INIT-1')) });
    let result = hook.render({ readiness: failed(SCOPE_A, 'access_denied', 403, { code: 'missing_project_access', recoveryUrl: '/recover' }) });
    assert.deepEqual([result.state, result.snapshot, result.teamEntries], ['access_denied', null, []]);
    assert.equal(result.error.recoveryUrl, '/recover');
    result = hook.render({ readiness: failed(SCOPE_A, 'unavailable', 502) });
    assert.deepEqual([result.state, result.snapshot], ['unavailable', null], 'a later transient failure shows unavailable, not the cleared rows');
});

test('test_401_or_pending_auth_lock_clears_held_copy', () => {
    const { hook } = mount();
    hook.render({ readiness: ready(SCOPE_A, snapshotOf(SCOPE_A, 'INIT-1')) });
    // The hook classifies a 401 as retryable `unavailable`; the held layer reads the status and clears.
    let result = hook.render({ readiness: failed(SCOPE_A, 'unavailable', 401) });
    assert.deepEqual([result.state, result.snapshot], ['unavailable', null]);
    result = hook.render({ readiness: loading(SCOPE_A) });
    assert.deepEqual([result.state, result.snapshot], ['loading', null], 'never restored after the clear');
    // A pending auth lock closes the gate (myTeamReadGate is false while auth is locked).
    const second = mount();
    second.hook.render({ readiness: ready(SCOPE_A, snapshotOf(SCOPE_A, 'INIT-1')) });
    assert.equal(second.hook.render({ readiness: loading(SCOPE_A), gateOk: false }).state, 'off');
    assert.equal(second.hook.render({ readiness: loading(SCOPE_A) }).state, 'loading');
});

test('test_other_4xx_clears_held_copy', () => {
    for (const [status, httpStatus] of [['unavailable', 418], ['invalid_scope', 400], ['scope_not_found', 404], ['scope_too_large', 422], ['invalid_configuration', 409], ['work_configuration_incomplete', 409]]) {
        const { hook } = mount();
        hook.render({ readiness: ready(SCOPE_A, snapshotOf(SCOPE_A, 'INIT-1')) });
        const result = hook.render({ readiness: failed(SCOPE_A, status, httpStatus) });
        assert.deepEqual([result.state, result.snapshot], ['unavailable', null], `${status} ${httpStatus}`);
        assert.equal(hook.render({ readiness: loading(SCOPE_A) }).snapshot, null);
    }
});

test('test_auth_revision_change_clears_held_copy_and_a_failed_read_shows_unavailable_not_stale_rows', () => {
    for (const authority of [{ ...AUTH, authRevision: '1' }, { ...AUTH, principal: 'p-2' }, { ...AUTH, jiraUrl: 'https://other.example.invalid' }, { ...AUTH, authMode: 'basic' }]) {
        const { hook } = mount();
        const snap = snapshotOf(SCOPE_A, 'INIT-1');
        hook.render({ readiness: ready(SCOPE_A, snap) });
        // The first render after the change still carries the old snapshot (the hook reloads in an effect): never adopted.
        let result = hook.render({ readiness: ready(SCOPE_A, snap), authority });
        assert.deepEqual([result.state, result.snapshot], ['loading', null], JSON.stringify(authority));
        result = hook.render({ readiness: failed(SCOPE_A, 'unavailable', 502), authority });
        assert.deepEqual([result.state, result.snapshot, result.teamEntries], ['unavailable', null, []]);
    }
});

test('test_config_revision_or_group_config_or_team_ids_change_clears_held_copy', () => {
    for (const configuration of [{ ...CONFIG, configRevision: '4:0' }, { ...CONFIG, configRevision: '3:1' }, { ...CONFIG, groupConfigRevision: 13 }, { ...CONFIG, teamIds: ['t-a'] }]) {
        const { hook } = mount();
        const snap = snapshotOf(SCOPE_A, 'INIT-1');
        hook.render({ readiness: ready(SCOPE_A, snap) });
        assert.equal(hook.render({ readiness: ready(SCOPE_A, snap), configuration }).snapshot, null, JSON.stringify(configuration));
        assert.equal(hook.render({ readiness: failed(SCOPE_A, 'unavailable', 502), configuration }).state, 'unavailable');
    }
    const { hook } = mount();
    const snap = snapshotOf(SCOPE_A, 'INIT-1');
    hook.render({ readiness: ready(SCOPE_A, snap) });
    assert.equal(hook.render({ readiness: ready(SCOPE_A, snap), configuration: { ...CONFIG, teamIds: ['t-b', 't-a'] } }).state, 'ready', 'Team id order is not a change');
});

test('test_group_removed_or_unresolved_clears_held_copy', () => {
    const { hook } = mount();
    const snap = snapshotOf(SCOPE_A, 'INIT-1');
    hook.render({ readiness: ready(SCOPE_A, snap) });
    assert.deepEqual([hook.render({ readiness: loading(SCOPE_A), groupResolved: false }).state, hook.result.snapshot], ['off', null]);
    assert.equal(hook.render({ readiness: loading(SCOPE_A) }).snapshot, null, 'the group coming back does not restore it');
});

test('test_gate_false_clears_held_copy', () => {
    const { hook } = mount();
    const snap = snapshotOf(SCOPE_A, 'INIT-1');
    hook.render({ readiness: ready(SCOPE_A, snap) });
    // Legacy, previous Sprint or a catalog-state mismatch: the gate is false; the hook goes idle.
    let result = hook.render({ readiness: { ...ready(SCOPE_A, snap), status: 'idle', snapshot: null }, gateOk: false });
    assert.deepEqual([result.state, result.snapshot], ['off', null]);
    result = hook.render({ readiness: failed(SCOPE_A, 'unavailable', 502) });
    assert.deepEqual([result.state, result.snapshot], ['unavailable', null]);
});

test('test_scope_change_then_return_never_restores_a_cleared_copy', () => {
    const { hook } = mount();
    const snapA = snapshotOf(SCOPE_A, 'INIT-1');
    hook.render({ readiness: ready(SCOPE_A, snapA) });
    assert.equal(hook.render({ readiness: loading(SCOPE_B) }).state, 'loading', 'B has no copy');
    hook.render({ readiness: ready(SCOPE_B, snapshotOf(SCOPE_B, 'INIT-5')) });
    let result = hook.render({ readiness: loading(SCOPE_A) });
    assert.deepEqual([result.state, result.snapshot], ['loading', null], 'A to B to A reads again');
    result = hook.render({ readiness: failed(SCOPE_A, 'unavailable', 502) });
    assert.deepEqual([result.state, result.snapshot], ['unavailable', null]);
    // A snapshot for another scope is never adopted under this key.
    assert.equal(hook.render({ readiness: { ...ready(SCOPE_A, snapA), snapshot: snapshotOf(SCOPE_B, 'INIT-5') } }).snapshot, null);
});

test('test_team_switch_refilters_the_held_department_snapshot_with_zero_requests', () => {
    const { hook } = mount();
    const snap = snapshotOf(SCOPE_A, 'INIT-1', 'INIT-2');
    let result = hook.render({ readiness: ready(SCOPE_A, snap) });
    assert.deepEqual(teamKeys(result), ['INIT-1', 'INIT-2']);
    result = hook.render({ readiness: ready(SCOPE_A, snap), teamId: 't-b' });
    assert.deepEqual([result.state, teamKeys(result), result.lastUpdated], ['ready', ['INIT-2'], 1000], 'the same Department copy, re-filtered');
    assert.equal(result.snapshot, snap, 'one Department copy, never a per-Team copy');
    // The hook is a pure filter: the module imports no request helper.
    const source = require('node:fs').readFileSync(entry, 'utf8');
    assert.doesNotMatch(source, /from '\.\.\/api\//);
    assert.doesNotMatch(source, /fetch\(/);
});

test('heldReadinessKey: empty without a scope key; every authority and configuration part is part of the key', async () => {
    const { heldReadinessKey, isTransientReadinessStatus } = await import('../frontend/src/myTeam/useHeldReadiness.js');
    const base = { authority: AUTH, configuration: CONFIG, scopeKey: scopeKeyOf(SCOPE_A) };
    assert.equal(heldReadinessKey({ ...base, scopeKey: '' }), '');
    const all = new Set([
        heldReadinessKey(base),
        heldReadinessKey({ ...base, scopeKey: scopeKeyOf(SCOPE_B) }),
        ...Object.keys(AUTH).map(name => heldReadinessKey({ ...base, authority: { ...AUTH, [name]: 'x' } })),
        ...['configRevision', 'groupConfigRevision'].map(name => heldReadinessKey({ ...base, configuration: { ...CONFIG, [name]: 'x' } })),
        heldReadinessKey({ ...base, configuration: { ...CONFIG, teamIds: ['t-c'] } }),
    ]);
    assert.equal(all.size, 2 + Object.keys(AUTH).length + 3);
    assert.deepEqual([0, 429, 500, 502, 503, 400, 401, 403, 404, 409, 422].map(isTransientReadinessStatus),
        [true, true, true, true, true, false, false, false, false, false, false]);
});

test('an idle hook under an open gate (quarter notice) shows no rows and never the unavailable state', () => {
    const { hook } = mount();
    hook.render({ readiness: ready(SCOPE_A, snapshotOf(SCOPE_A, 'INIT-1')) });
    const result = hook.render({ readiness: { ...loading(SCOPE_A), status: 'idle', error: { code: 'sprint_catalog_pending', httpStatus: 503 } } });
    assert.deepEqual([result.state, result.snapshot], ['idle', null]);
});

test('repro: a READY hook kept loaded by Catch Up is adopted when the gate opens (\'\' to a real key), never stuck at loading', () => {
    const { hook } = mount();
    const snap = snapshotOf(SCOPE_A, 'INIT-1');
    assert.equal(hook.render({ readiness: ready(SCOPE_A, snap), gateOk: false }).state, 'off');
    let result = hook.render({ readiness: ready(SCOPE_A, snap), gateOk: true });
    assert.deepEqual([result.state, keys(result)], ['ready', ['INIT-1']]);
    result = hook.render({ readiness: ready(SCOPE_A, snap) });
    assert.equal(result.state, 'ready');
    const group = mount();
    assert.equal(group.hook.render({ readiness: ready(SCOPE_A, snap), groupResolved: false }).state, 'off');
    assert.equal(group.hook.render({ readiness: ready(SCOPE_A, snap) }).state, 'ready', 'the group resolving later adopts the same read');
});

test('each authority and configuration part: the old read is never served, the re-read under the new revisions is adopted', () => {
    const changes = {
        authMode: { authority: { ...AUTH, authMode: 'basic' } },
        jiraUrl: { authority: { ...AUTH, jiraUrl: 'https://other.example.invalid' } },
        principal: { authority: { ...AUTH, principal: 'p-2' } },
        groupConfigRevision: { configuration: { ...CONFIG, groupConfigRevision: 13 } },
        teamIds: { configuration: { ...CONFIG, teamIds: ['t-a', 't-c'] } },
    };
    for (const [part, change] of Object.entries(changes)) {
        const { hook } = mount();
        const old = snapshotOf(SCOPE_A, 'INIT-1');
        hook.render({ readiness: ready(SCOPE_A, old) });
        const nextUnder = readUnderOf(SCOPE_A, change.authority || AUTH, change.configuration || CONFIG);
        assert.notDeepEqual(nextUnder, readUnderOf(SCOPE_A), `${part} moves the hook revisions, so the hook re-reads`);
        let result = hook.render({ readiness: ready(SCOPE_A, old), ...change });
        assert.deepEqual([result.state, result.snapshot], ['loading', null], `${part}: the read under the old revisions is not served`);
        result = hook.render({ readiness: loading(SCOPE_A), ...change });
        assert.equal(result.state, 'loading', part);
        const fresh = snapshotOf(SCOPE_A, 'INIT-7');
        result = hook.render({ readiness: ready(SCOPE_A, fresh, nextUnder), ...change });
        assert.deepEqual([result.state, keys(result)], ['ready', ['INIT-7']], `${part}: the re-read is adopted`);
    }
});

test('a read that moved through loading after the key change is adopted even without recorded revisions', () => {
    const { hook } = mount();
    const authority = { ...AUTH, principal: 'p-2' };
    hook.render({ readiness: ready(SCOPE_A, snapshotOf(SCOPE_A, 'INIT-1')) });
    assert.equal(hook.render({ readiness: ready(SCOPE_A, snapshotOf(SCOPE_A, 'INIT-1'), null), authority }).state, 'loading');
    hook.render({ readiness: loading(SCOPE_A), authority });
    const result = hook.render({ readiness: ready(SCOPE_A, snapshotOf(SCOPE_A, 'INIT-8'), null), authority });
    assert.deepEqual([result.state, keys(result)], ['ready', ['INIT-8']]);
});

test('unavailable with no httpStatus (no response, or no error object) keeps the held copy', () => {
    const { hook } = mount();
    hook.render({ readiness: ready(SCOPE_A, snapshotOf(SCOPE_A, 'INIT-1')) });
    for (const error of [null, { code: 'story_readiness_unavailable' }]) {
        const result = hook.render({ readiness: { ...failed(SCOPE_A, 'unavailable', 0), error } });
        assert.deepEqual([result.state, result.failed, keys(result)], ['held', true, ['INIT-1']], JSON.stringify(error));
    }
});

test('readinessRevisionsFor folds every held-key part into the two hook revisions', () => {
    const base = helpers.readinessRevisionsFor({ authority: AUTH, configuration: CONFIG });
    assert.equal(typeof base.authRevision, 'string');
    assert.equal(typeof base.configRevision, 'string');
    for (const name of Object.keys(AUTH)) {
        const next = helpers.readinessRevisionsFor({ authority: { ...AUTH, [name]: 'x' }, configuration: CONFIG });
        assert.notEqual(next.authRevision, base.authRevision, name);
        assert.equal(next.configRevision, base.configRevision, name);
    }
    for (const configuration of [{ ...CONFIG, configRevision: 'x' }, { ...CONFIG, groupConfigRevision: 'x' }, { ...CONFIG, teamIds: ['t-c'] }]) {
        const next = helpers.readinessRevisionsFor({ authority: AUTH, configuration });
        assert.notEqual(next.configRevision, base.configRevision, JSON.stringify(configuration));
        assert.equal(next.authRevision, base.authRevision);
    }
    assert.deepEqual(helpers.readinessRevisionsFor({ authority: AUTH, configuration: { ...CONFIG, teamIds: ['t-b', 't-a'] } }), base, 'Team id order is not a change');
});
