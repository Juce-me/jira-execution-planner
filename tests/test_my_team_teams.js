const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { mountBundledHook } = require('./react_hook_harness');

// Task 2b (#311): `useMyTeamTeams` owns the `teams` read. It runs only under the name-keyed gate, reads with `refresh=true`
// only for an explicit Refresh, discards a late response from another scope, and maps the non-retryable 503
// `my_team_context_unsupported` to its own held state instead of the generic transient-503 retry.
const ENTRY = path.join(__dirname, '..', 'frontend', 'src', 'myTeam', 'useMyTeamTeams.js');

const response = (status, body, headers = {}) => ({ ok: status >= 200 && status < 300, status, headers: { get: (name) => headers[String(name).toLowerCase()] ?? null }, json: async () => body });
const TEAMS_BODY = {
    status: 'ok', sprintState: 'current', sprintStateReason: null, capacityState: 'ok', rolesComplete: true, rolesReason: null,
    teams: [
        { catalogTeamId: 't-1', teamName: 'Alpha', nameResolved: true, role: 'member', state: 'ok', joinEligible: false, joinRefusal: null },
        { catalogTeamId: 't-2', teamName: null, nameResolved: false, role: null, state: 'unresolved_name', joinEligible: false, joinRefusal: 'unresolved_name' },
    ],
};

function rig() {
    const calls = [];
    const pending = [];
    const api = {
        fetchMyTeamTeams: (backendUrl, options) => {
            calls.push({ backendUrl, ...options });
            return new Promise((resolve, reject) => pending.push({ resolve, reject, options }));
        },
    };
    const freshnessRef = { current: { interaction: false, read: null } };
    const hook = mountBundledHook({
        entry: ENTRY, exportName: 'useMyTeamTeams', modules: { '../api/myTeamApi.js': api },
        makeProps: () => ({ backendUrl: 'http://x', enabled: true, groupId: 'g-1', sprintValue: '2026Q4', sessionKey: 'ws-1', read: { nonce: 0, bypass: false }, freshnessRef }),
    });
    const flush = () => new Promise((resolve) => setImmediate(resolve));
    return { hook, calls, pending, freshnessRef, flush };
}

test('a closed name-keyed gate sends no teams read', () => {
    const { hook, calls } = rig();
    const result = hook.render({ enabled: false });
    assert.equal(calls.length, 0);
    assert.equal(result.status, 'idle');
    assert.equal(result.settled, false);
});

test('an open gate reads teams once without bypass and exposes names, roles and the typed states', async () => {
    const { hook, calls, pending, flush } = rig();
    assert.equal(hook.render().status, 'loading');
    assert.deepEqual(calls.map(({ groupId, sprintValue, refresh }) => ({ groupId, sprintValue, refresh })), [{ groupId: 'g-1', sprintValue: '2026Q4', refresh: false }]);
    hook.render();
    assert.equal(calls.length, 1, 'a re-render with the same scope does not read again');
    pending[0].resolve(response(200, TEAMS_BODY));
    await flush();
    const result = hook.render();
    assert.equal(result.status, 'ready');
    assert.equal(result.settled, true);
    assert.deepEqual(result.names, { 't-1': 'Alpha' }, 'an unresolved name is never filled with its id');
    assert.deepEqual(result.roleTeamIds, ['t-1']);
    assert.equal(result.rolesComplete, true);
    assert.equal(result.sprintState, 'current');
    assert.equal(result.capacityState, 'ok');
    assert.deepEqual(result.joinVerdicts['t-2'], { eligible: false, refusal: 'unresolved_name' });
});

test('an explicit Refresh nonce reads with refresh=true once; a scope change reads the new scope without bypass', async () => {
    const { hook, calls, pending, flush } = rig();
    hook.render();
    pending[0].resolve(response(200, TEAMS_BODY));
    await flush();
    hook.render({ read: { nonce: 1, bypass: true } });
    hook.render({ read: { nonce: 1, bypass: true } });
    assert.deepEqual(calls.map((call) => call.refresh), [false, true]);
    pending[1].resolve(response(200, TEAMS_BODY));
    await flush();
    hook.render({ read: { nonce: 1, bypass: true }, sprintValue: '2027Q1' });
    assert.deepEqual(calls.map((call) => [call.sprintValue, call.refresh]), [['2026Q4', false], ['2026Q4', true], ['2027Q1', false]]);
});

test('a late response from another scope is discarded', async () => {
    const { hook, pending, flush } = rig();
    hook.render();
    hook.render({ groupId: 'g-2' });
    pending[1].resolve(response(200, { ...TEAMS_BODY, teams: [{ ...TEAMS_BODY.teams[0], catalogTeamId: 't-9', teamName: 'Nine' }] }));
    await flush();
    pending[0].resolve(response(200, TEAMS_BODY));
    await flush();
    const result = hook.render({ groupId: 'g-2' });
    assert.deepEqual(result.names, { 't-9': 'Nine' }, 'the older g-1 reply never lands on g-2');
});

test('test_context_unsupported_503_maps_to_a_held_state_never_the_transient_retry', async () => {
    const { hook, calls, pending, freshnessRef, flush } = rig();
    hook.render();
    pending[0].resolve(response(503, { error: 'my_team_context_unsupported', status: 'error', message: 'My Team is not available for this sign-in.' }));
    await flush();
    const result = hook.render();
    assert.equal(result.status, 'context_unsupported');
    assert.equal(result.settled, true);
    assert.equal(result.error, null, 'not the generic error state');
    hook.render({ read: { nonce: 1, bypass: true } });
    assert.deepEqual(await freshnessRef.current.read({ bypass: false }), { status: 'denied' }, 'an automatic refresh settles without a request');
    result.retry();
    hook.render({ read: { nonce: 1, bypass: true } });
    assert.equal(calls.length, 1, 'no manual, automatic or Retry re-read while held');
    hook.render({ read: { nonce: 1, bypass: true }, sessionKey: 'ws-2' });
    assert.equal(calls.length, 2, 'a new session clears the held state');
});

test('a transient 503 or 502 is a retryable error, kept apart from context_unsupported', async () => {
    const { hook, calls, pending, flush } = rig();
    hook.render();
    pending[0].resolve(response(503, { error: 'config_storage_unavailable', status: 'error' }));
    await flush();
    const result = hook.render();
    assert.equal(result.status, 'error');
    assert.equal(result.error.code, 'config_storage_unavailable');
    assert.equal(result.settled, true);
    result.retry();
    hook.render();
    assert.equal(calls.length, 2, 'Retry re-reads');
});

test('the freshness reader re-runs the read without bypass and reports ok', async () => {
    const { hook, calls, pending, freshnessRef, flush } = rig();
    hook.render();
    pending[0].resolve(response(200, TEAMS_BODY));
    await flush();
    hook.render();
    const outcome = freshnessRef.current.read({ bypass: false });
    await flush();
    pending[1].resolve(response(200, TEAMS_BODY));
    assert.deepEqual(await outcome, { status: 'ok' });
    assert.deepEqual(calls.map((call) => call.refresh), [false, false]);
});

test('a failed refresh keeps the held payload and reports failed', async () => {
    const { hook, pending, freshnessRef, flush } = rig();
    hook.render();
    pending[0].resolve(response(200, TEAMS_BODY));
    await flush();
    hook.render();
    const outcome = freshnessRef.current.read({ bypass: false });
    pending[1].resolve(response(500, { error: 'jira_unavailable' }));
    assert.deepEqual(await outcome, { status: 'failed' });
    const result = hook.render();
    assert.equal(result.status, 'ready', 'loaded content survives a failed background refresh');
    assert.deepEqual(result.names, { 't-1': 'Alpha' });
});

test('a 429 maps to rate_limited with the Retry-After wait on the error and the freshness outcome', async () => {
    const { hook, pending, freshnessRef, flush } = rig();
    hook.render();
    pending[0].resolve(response(429, { error: 'rate_limited' }, { 'retry-after': '8' }));
    await flush();
    const result = hook.render();
    assert.equal(result.status, 'error');
    assert.equal(result.error.status, 429);
    assert.equal(result.error.retryAfterSeconds, 8, 'the page shows the wait Jira asked for');
    const outcome = freshnessRef.current.read({ bypass: false });
    pending[1].resolve(response(429, { error: 'rate_limited' }, { 'retry-after': '5' }));
    assert.deepEqual(await outcome, { status: 'rate_limited', retryAfter: '5' });
});

test('an authentication error is rethrown to the sign-in lock, never mapped to a page error', async () => {
    const { AuthenticationRequiredError } = await import('../frontend/src/api/authRequired.js');
    const { hook, pending, freshnessRef, flush } = rig();
    hook.render();
    pending[0].resolve(response(200, TEAMS_BODY));
    await flush();
    hook.render();
    const outcome = freshnessRef.current.read({ bypass: false });
    pending[1].reject(new AuthenticationRequiredError());
    await assert.rejects(outcome, (error) => error.name === 'AuthenticationRequiredError');
    assert.equal(hook.render().status, 'ready');
});

test('a Department or Sprint change clears the context_unsupported hold', async () => {
    const { hook, calls, pending, flush } = rig();
    hook.render();
    pending[0].resolve(response(503, { error: 'my_team_context_unsupported' }));
    await flush();
    assert.equal(hook.render().status, 'context_unsupported');
    hook.render({ groupId: 'g-2' });
    assert.equal(calls.length, 2, 'another Department reads again');
    pending[1].resolve(response(503, { error: 'my_team_context_unsupported' }));
    await flush();
    hook.render({ groupId: 'g-2' });
    hook.render({ groupId: 'g-2', sprintValue: '2027Q1' });
    assert.equal(calls.length, 3, 'another Sprint value reads again');
});

test('the freshness job signal reaches the teams fetch', async () => {
    const { hook, calls, pending, freshnessRef, flush } = rig();
    hook.render();
    pending[0].resolve(response(200, TEAMS_BODY));
    await flush();
    hook.render();
    const signal = new AbortController().signal;
    const outcome = freshnessRef.current.read({ bypass: false, signal });
    assert.equal(calls[1].signal, signal, 'a cancelled check can abort its fetch');
    pending[1].resolve(response(200, TEAMS_BODY));
    await outcome;
});

test('the gate closing and reopening on the same scope sends no second read; a Refresh asked while closed reads on reopen', async () => {
    const { hook, calls, pending, flush } = rig();
    hook.render();
    pending[0].resolve(response(200, TEAMS_BODY));
    await flush();
    hook.render();
    hook.render({ enabled: false });
    assert.equal(hook.render().status, 'ready', 'the loaded payload is kept for the same scope');
    assert.equal(calls.length, 1, 'a Sprint catalog reload that briefly closes the gate is not a new scope');
    hook.render({ enabled: false, read: { nonce: 1, bypass: true } });
    hook.render({ read: { nonce: 1, bypass: true } });
    assert.deepEqual(calls.map((call) => call.refresh), [false, true], 'the Refresh is not lost while the gate was closed');
    pending[1].resolve(response(200, TEAMS_BODY));
    await flush();
    hook.render({ read: { nonce: 1, bypass: true }, enabled: false, entry: 1 });
    hook.render({ read: { nonce: 1, bypass: true }, entry: 1 });
    assert.deepEqual(calls.map((call) => call.refresh), [false, true, false], 'a new entry into My Team reads once, without bypass');
});
