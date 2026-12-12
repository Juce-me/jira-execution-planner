const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const vm = require('node:vm');
const esbuild = require('esbuild');

const ENTRY = path.join(__dirname, '..', 'frontend', 'src', 'api', 'jiraIssueApi.js');

function bundle() {
    return esbuild.buildSync({
        entryPoints: [ENTRY], bundle: true, write: false, format: 'cjs', platform: 'browser',
    }).outputFiles[0].text;
}

function harness(fetchImpl) {
    const calls = [];
    const sandbox = {
        module: { exports: {} }, exports: {}, console, URL, URLSearchParams, Headers, Request, Response,
        performance: { now: () => 1 },
        fetch: async (...args) => { calls.push(args); return fetchImpl(...args); },
    };
    vm.runInContext(bundle(), vm.createContext(sandbox));
    return { api: sandbox.module.exports, calls };
}

function jsonResponse(body, status = 200, headers = {}) {
    return new Response(JSON.stringify(body), {
        status, headers: { 'Content-Type': 'application/json', ...headers },
    });
}

test('editable field metadata uses encoded issue and logical field with tracked auth-aware fetch', async () => {
    const h = harness(async () => jsonResponse({ editable: true }));
    assert.deepEqual(
        JSON.parse(JSON.stringify(await h.api.fetchEditableIssueField('/root', 'DEMO /1', 'deliveryOwner'))),
        { editable: true },
    );
    assert.equal(h.calls[0][0], '/root/api/issues/DEMO%20%2F1/editable-fields?field=deliveryOwner');
    assert.equal(h.calls[0][1].method, 'GET');
    assert.equal(h.calls[0][1].headers['X-Requested-With'], 'jira-execution-planner');
});

test('search and update each fetch their own single-use CSRF token and send exact POST bodies', async () => {
    let issued = 0;
    const h = harness(async (url) => {
        if (url.endsWith('/api/auth/csrf')) return jsonResponse({ csrfToken: `csrf-${++issued}` });
        return jsonResponse(url.endsWith('/user-options') ? { options: [] } : { result: 'success', value: 2 });
    });
    await Promise.all([
        h.api.searchIssueFieldUsers('/root', 'DEMO-1', { field: 'assignee', query: 'Ada' }),
        h.api.updateIssueField('/root', 'DEMO-2', {
            field: 'storyPoints', value: 2, baseValue: 1.5, baseUpdated: 'base', mappingRevision: 'rev',
        }),
    ]);
    assert.equal(h.calls.filter(([url]) => url.endsWith('/api/auth/csrf')).length, 2);

    const posts = h.calls.filter(([url]) => !url.endsWith('/api/auth/csrf'));
    assert.deepEqual(posts.map(([url]) => url), [
        '/root/api/issues/DEMO-1/user-options', '/root/api/issues/DEMO-2/field',
    ]);
    assert.deepEqual(posts.map(([, options]) => JSON.parse(options.body)), [
        { field: 'assignee', query: 'Ada' },
        { field: 'storyPoints', value: 2, baseValue: 1.5, baseUpdated: 'base', mappingRevision: 'rev' },
    ]);
    assert.deepEqual(posts.map(([, options]) => options.headers['X-CSRF-Token']).sort(), ['csrf-1', 'csrf-2']);
    posts.forEach(([, options]) => assert.equal(options.headers['X-Requested-With'], 'jira-execution-planner'));
});

test('field errors retain only approved typed conflict and retry details', async () => {
    const bodies = [
        jsonResponse({
            error: 'stale_issue', issueKey: 'DEMO-1', field: 'assignee', currentValue: { accountId: 'new' },
            baseUpdated: 'later', mappingRevision: 'rev-2', message: 'private upstream detail', arbitrary: 'secret',
        }, 409),
        jsonResponse({ error: 'jira_rate_limited', retryAfterSeconds: 600, message: 'raw rate text' }, 429),
    ];
    const h = harness(async (url) => url.endsWith('/api/auth/csrf')
        ? jsonResponse({ csrfToken: 'csrf' })
        : bodies.shift());

    await assert.rejects(
        h.api.updateIssueField('/root', 'DEMO-1', {}),
        error => error.code === 'stale_issue'
            && error.issueKey === 'DEMO-1'
            && error.field === 'assignee'
            && error.currentValue.accountId === 'new'
            && error.baseUpdated === 'later'
            && error.mappingRevision === 'rev-2'
            && error.message === 'stale_issue'
            && !('arbitrary' in error),
    );
    await assert.rejects(
        h.api.searchIssueFieldUsers('/root', 'DEMO-1', { field: 'assignee', query: 'Ada' }),
        error => error.code === 'jira_rate_limited'
            && error.retryAfterSeconds === 60
            && error.message === 'jira_rate_limited',
    );
});

// #311 Task 6: a My Team editor sends its frozen stamp explicitly, never the module-global active context, and the save is
// fenced after the CSRF await and before any request (spec section 7, pre-network fence).
const FROZEN = Object.freeze({ id: 'cfg-a', revision: 7, quarter: '2026Q4', digest: 'dig-a' });

test('an explicit stamp names the four flat query stamp names on the metadata read', async () => {
    const h = harness(async () => jsonResponse({ editable: true }));
    await h.api.fetchEditableIssueField('/root', 'DEMO-1', 'storyPoints', { stamp: FROZEN });
    const url = new URL(h.calls[0][0], 'http://local.test');
    assert.equal(url.pathname, '/root/api/issues/DEMO-1/editable-fields');
    assert.deepEqual(Object.fromEntries(url.searchParams), {
        field: 'storyPoints', configurationId: 'cfg-a', configurationRevision: '7', quarter: '2026Q4', configurationDigest: 'dig-a',
    });
    assert.equal(h.calls[0][1].headers['X-Requested-With'], 'jira-execution-planner');
    assert.equal(h.calls[0][1].headers['X-CSRF-Token'], undefined, 'the metadata GET carries no CSRF token');
});

test('an explicit stamp without a digest omits only the digest name, and an explicit null stamp sends none', async () => {
    const h = harness(async () => jsonResponse({ editable: true }));
    await h.api.fetchEditableIssueField('/root', 'DEMO-1', 'storyPoints', { stamp: { ...FROZEN, digest: null } });
    await h.api.fetchEditableIssueField('/root', 'DEMO-1', 'storyPoints', { stamp: null });
    assert.equal(h.calls[0][0], '/root/api/issues/DEMO-1/editable-fields?field=storyPoints&configurationId=cfg-a&configurationRevision=7&quarter=2026Q4');
    assert.equal(h.calls[1][0], '/root/api/issues/DEMO-1/editable-fields?field=storyPoints');
});

test('the save body nests the explicit stamp, digest included, beside exactly the five field keys', async () => {
    const h = harness(async (url) => url.endsWith('/api/auth/csrf')
        ? jsonResponse({ csrfToken: 'token-1' })
        : jsonResponse({ issueKey: 'DEMO-1', field: 'storyPoints', result: 'success', value: 3, updated: 'u-2' }));
    const response = await h.api.updateIssueField('/root', 'DEMO-1', {
        field: 'storyPoints', value: 3, baseValue: null, baseUpdated: 'u-1', mappingRevision: 'map-1',
    }, { stamp: FROZEN, shouldSend: () => true });
    assert.equal(response.result, 'success');
    const [url, options] = h.calls[1];
    assert.equal(url, '/root/api/issues/DEMO-1/field');
    assert.equal(options.method, 'POST');
    assert.deepEqual(JSON.parse(options.body), {
        field: 'storyPoints', value: 3, baseValue: null, baseUpdated: 'u-1', mappingRevision: 'map-1',
        configuration: { id: 'cfg-a', revision: 7, quarter: '2026Q4', digest: 'dig-a' },
    });
    assert.equal(options.headers['X-CSRF-Token'], 'token-1');
    assert.equal(options.headers['X-Requested-With'], 'jira-execution-planner');
    const csrf = h.calls[0];
    assert.equal(csrf[0], '/root/api/auth/csrf');
    assert.equal(csrf[1].headers['X-Requested-With'], 'jira-execution-planner');
});

test('a stamp without a digest still sends digest null in the nested body', async () => {
    const h = harness(async (url) => url.endsWith('/api/auth/csrf') ? jsonResponse({ csrfToken: 't' }) : jsonResponse({ result: 'success' }));
    await h.api.updateIssueField('/root', 'DEMO-1', { field: 'storyPoints', value: 1, baseValue: 0, baseUpdated: 'u', mappingRevision: 'm' }, { stamp: { ...FROZEN, digest: null } });
    assert.deepEqual(JSON.parse(h.calls[1][1].body).configuration, { id: 'cfg-a', revision: 7, quarter: '2026Q4', digest: null });
});

test('shouldSend is evaluated after the CSRF await and a false result sends nothing and resolves not sent', async () => {
    let releaseCsrf;
    const csrfGate = new Promise(resolve => { releaseCsrf = resolve; });
    const h = harness(async (url) => {
        if (url.endsWith('/api/auth/csrf')) { await csrfGate; return jsonResponse({ csrfToken: 'late' }); }
        return jsonResponse({ result: 'success' });
    });
    let current = 'team-a';
    const order = [];
    const saving = h.api.updateIssueField('/root', 'DEMO-1', {
        field: 'storyPoints', value: 3, baseValue: 1, baseUpdated: 'u', mappingRevision: 'm',
    }, { stamp: FROZEN, shouldSend: () => { order.push('fence'); return current === 'team-a'; } });
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.deepEqual(order, [], 'the fence is not consulted before the CSRF token arrives');
    current = 'team-b';
    releaseCsrf();
    const result = await saving;
    assert.deepEqual(order, ['fence']);
    assert.deepEqual(JSON.parse(JSON.stringify(result)), { sent: false, result: 'not_sent' });
    assert.equal(h.calls.filter(([url]) => url.endsWith('/field')).length, 0, 'zero POSTs');
});

test('without an explicit stamp the other writers keep the global stamp path unchanged', async () => {
    const h = harness(async (url) => url.endsWith('/api/auth/csrf') ? jsonResponse({ csrfToken: 't' }) : jsonResponse({ result: 'success' }));
    await h.api.updateIssueField('/root', 'DEMO-1', { field: 'storyPoints', value: 1, baseValue: 0, baseUpdated: 'u', mappingRevision: 'm' });
    assert.equal('configuration' in JSON.parse(h.calls[1][1].body), false, 'no active context: the unpromoted body is untouched');
});
