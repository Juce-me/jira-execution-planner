const test = require('node:test');
const assert = require('node:assert/strict');

async function loadUtils() {
    return import('../frontend/src/eng/engIssueFieldEditUtils.js');
}

async function loadController() {
    return import('../frontend/src/eng/useEngIssueFieldEdits.js');
}

function deferred() {
    let resolve;
    let reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
}

const metadata = (overrides = {}) => ({
    issueKey: 'DEMO-1', field: 'assignee', editable: true, reason: null,
    currentValue: { accountId: 'old', displayName: 'Old Owner' }, baseUpdated: 'base-1',
    mappingRevision: 'map-1', me: { accountId: 'me', displayName: 'Me', eligibility: 'eligible' },
    ...overrides,
});

test('story point lexical parsing accepts two decimals, rounds longer drafts half-up and rejects coercible invalid drafts', async () => {
    const { parseStoryPointsDraft, formatStoryPointsValue } = await loadUtils();
    for (const [draft, value] of [['0', 0], ['1.5', 1.5], ['2', 2], ['3', 3], ['2.0', 2], ['0.75', 0.75], ['1.25', 1.25],
        ['0.755', 0.76], ['0.754', 0.75], ['1.005', 1.01], ['0.999', 1], ['2.50', 2.5], ['99999999999999999999', 1e20]]) {
        assert.deepEqual(parseStoryPointsDraft(draft), { valid: true, value }, draft);
    }
    for (const draft of ['', ' ', '-1', '-0.01', 'NaN', 'Infinity', 'abc', '1,5', '1e2', '.5', '2.', '9'.repeat(400)]) {
        assert.deepEqual(parseStoryPointsDraft(draft), { valid: false, value: null }, draft);
    }
    assert.equal(formatStoryPointsValue(2.0), '2');
    assert.equal(formatStoryPointsValue(1.5), '1.5');
    assert.equal(formatStoryPointsValue(0.75), '0.75');
    assert.equal(formatStoryPointsValue(1), '1');
    assert.equal(formatStoryPointsValue(0.5), '0.5');
    assert.equal(formatStoryPointsValue(0.333), '0.33');
    assert.equal(formatStoryPointsValue(null), '');
});

test('Unicode threshold and people normalization pin Me, dedupe accountId, and cap at five', async () => {
    const { hasIssueUserSearchThreshold, normalizeIssueUserSuggestions } = await loadUtils();
    assert.equal(hasIssueUserSearchThreshold('å𐐷'), false);
    assert.equal(hasIssueUserSearchThreshold('å𐐷界'), true);
    const me = { accountId: 'me', displayName: 'Current Person', eligibility: 'eligible' };
    assert.deepEqual(normalizeIssueUserSuggestions(me, [
        { accountId: 'a', displayName: 'A' }, me, { accountId: 'a', displayName: 'Duplicate' },
        { accountId: 'b', displayName: 'B' }, { accountId: 'c', displayName: 'C' },
        { accountId: 'd', displayName: 'D' }, { accountId: 'e', displayName: 'E' },
    ]).map(person => person.accountId), ['me', 'a', 'b', 'c', 'd']);
});

test('one active editor drops stale metadata and stale debounced search results', async () => {
    const { createEngIssueFieldEditController } = await loadController();
    const reads = [];
    const searches = [];
    const controller = createEngIssueFieldEditController({
        backendUrl: '/root', debounceMs: 0,
        fetchEditableField: (...args) => { const d = deferred(); reads.push({ args, ...d }); return d.promise; },
        searchUsers: (...args) => { const d = deferred(); searches.push({ args, ...d }); return d.promise; },
        updateField: async () => ({}),
    });

    const first = controller.openEditor({ issueKey: 'DEMO-1', field: 'assignee', sourceSurface: 'catch_up' });
    const second = controller.openEditor({ issueKey: 'DEMO-2', field: 'assignee', sourceSurface: 'planning' });
    reads[0].resolve(metadata({ issueKey: 'DEMO-1' }));
    reads[1].resolve(metadata({ issueKey: 'DEMO-2' }));
    await Promise.all([first, second]);
    assert.equal(controller.getState().activeEditor.issueKey, 'DEMO-2');

    const oldSearch = controller.search('Ada');
    await new Promise(resolve => setTimeout(resolve, 0));
    const newSearch = controller.search('Grace');
    await new Promise(resolve => setTimeout(resolve, 0));
    searches[0].resolve({ options: [{ accountId: 'ada', displayName: 'Ada' }] });
    searches[1].resolve({ options: [{ accountId: 'grace', displayName: 'Grace' }] });
    await Promise.all([oldSearch, newSearch]);
    assert.deepEqual(controller.getState().suggestions.map(person => person.accountId), ['grace']);
});

test('below-threshold searches make no request and 300ms debounce dispatches only the latest query', async () => {
    const { createEngIssueFieldEditController } = await loadController();
    const calls = [];
    const controller = createEngIssueFieldEditController({
        backendUrl: '/root',
        fetchEditableField: async () => metadata(),
        searchUsers: async (_url, _key, payload) => { calls.push(payload.query); return { options: [] }; },
        updateField: async () => ({}),
    });
    await controller.openEditor({ issueKey: 'DEMO-1', field: 'assignee' });
    await controller.search('å𐐷');
    const first = controller.search('Ada');
    const second = controller.search('Grace');
    await new Promise(resolve => setTimeout(resolve, 320));
    await Promise.all([first, second]);
    assert.deepEqual(calls, ['Grace']);
});

test('mounted-session people cache restores discovered users and skips repeated Jira searches', async () => {
    const { createEngIssueFieldEditController } = await loadController();
    const searches = [];
    const writes = [];
    const controller = createEngIssueFieldEditController({
        backendUrl: '/root', debounceMs: 0,
        getContextKey: () => 'site-a|auth-1',
        fetchEditableField: async () => metadata(),
        searchUsers: async (_url, _key, payload) => {
            searches.push(payload.query);
            return { options: [{ accountId: 'grace', displayName: 'Grace Hopper' }] };
        },
        updateField: async (_url, issueKey, payload) => {
            writes.push([issueKey, payload.value]);
            return { result: 'success', value: { accountId: 'grace', displayName: 'Grace Hopper' }, mappingRevision: 'map-1' };
        },
        enqueueMutation: async (_keys, run) => run(),
    });

    await controller.openEditor({ issueKey: 'DEMO-1', field: 'assignee' });
    await controller.search('Grace');
    assert.deepEqual(controller.getState().suggestions.map(person => person.accountId), ['grace']);
    await controller.search('grace');
    assert.deepEqual(searches, ['Grace']);
    controller.closeEditor();

    await controller.openEditor({ issueKey: 'DEMO-2', field: 'assignee' });
    assert.deepEqual(controller.getState().suggestions.map(person => person.accountId), ['me', 'grace']);
    assert.equal(controller.getState().suggestions[1].eligibility, 'unverified');
    assert.deepEqual(searches, ['Grace']);
    await controller.submit({ accountId: 'grace' });
    assert.deepEqual(writes, [['DEMO-2', { accountId: 'grace' }]]);
});

test('authentication context changes clear mounted-session people searches', async () => {
    const { createEngIssueFieldEditController } = await loadController();
    let authGeneration = 1;
    let searches = 0;
    const controller = createEngIssueFieldEditController({
        backendUrl: '/root', debounceMs: 0,
        getContextKey: () => `site-a|auth-${authGeneration}`,
        fetchEditableField: async () => metadata(),
        searchUsers: async () => {
            searches += 1;
            return { options: [{ accountId: 'grace', displayName: 'Grace Hopper' }] };
        },
        updateField: async () => ({}),
    });

    await controller.openEditor({ issueKey: 'DEMO-1', field: 'assignee' });
    await controller.search('Grace');
    authGeneration += 1;
    controller.contextChanged({ authChanged: true });
    await controller.openEditor({ issueKey: 'DEMO-1', field: 'assignee' });
    await controller.search('Grace');
    assert.equal(searches, 2);
});

test('query matches are filtered before the people cache cap, including repeated searches', async () => {
    const { createEngIssueFieldEditController } = await loadController();
    const controller = createEngIssueFieldEditController({
        debounceMs: 0,
        fetchEditableField: async () => metadata(),
        searchUsers: async (_url, _key, { query }) => ({ options: query === 'Owner'
            ? Array.from({ length: 5 }, (_, index) => ({ accountId: `owner-${index}`, displayName: `Owner ${index}` }))
            : [{ accountId: 'grace', displayName: 'Grace Hopper', emailAddress: 'grace@example.test' }] }),
    });
    await controller.openEditor({ issueKey: 'DEMO-1', field: 'assignee' });
    await controller.search('Owner');
    await controller.search('Grace');
    assert.deepEqual(controller.getState().suggestions.map(person => person.accountId), ['grace']);
    await controller.search('GRACE');
    assert.deepEqual(controller.getState().suggestions.map(person => person.accountId), ['grace']);
    await controller.search('example.test');
    assert.deepEqual(controller.getState().suggestions.map(person => person.accountId), ['grace']);
    await controller.search('zzz');
    assert.deepEqual(controller.getState().suggestions.map(person => person.accountId), []);
});

test('submit freezes context, keeps dispatched writes alive after close, and confirms through Task 2 seams', async () => {
    const { createEngIssueFieldEditController } = await loadController();
    const write = deferred();
    const mutations = [];
    const confirmations = [];
    let context = 'site-a|auth-1|scope-a';
    const issueEditState = {
        beginMutation: (...args) => { const value = { args }; mutations.push(value); return value; },
        confirmMutation: (...args) => { confirmations.push(args); return true; },
        markUnknown() {},
    };
    const controller = createEngIssueFieldEditController({
        backendUrl: '/root', issueEditState, getContextKey: () => context,
        fetchEditableField: async () => metadata(),
        searchUsers: async () => ({ options: [] }),
        updateField: (...args) => {
            assert.equal(args[2].baseUpdated, 'base-1');
            assert.deepEqual(args[2].value, { accountId: 'new' });
            assert.deepEqual(args[2].baseValue, { accountId: 'old' });
            return write.promise;
        },
        enqueueMutation: async (_keys, run, options) => {
            assert.equal(options.shouldStart(), true);
            return run();
        },
    });
    await controller.openEditor({ issueKey: 'DEMO-1', field: 'assignee', sourceSurface: 'catch_up' });
    const saving = controller.submit({ accountId: 'new' });
    controller.closeEditor();
    assert.equal(controller.getState().pendingIssueKeys.has('DEMO-1'), true);
    write.resolve({ result: 'success', value: { accountId: 'new', displayName: 'New Owner' }, mappingRevision: 'map-1' });
    await saving;
    assert.equal(confirmations.length, 1);
    assert.equal(controller.getState().pendingIssueKeys.has('DEMO-1'), false);
    assert.equal(controller.getState().activeEditor, null);
    assert.equal(mutations.length, 1);
});

test('a rejected Jira person keeps the current value and never confirms a local change', async () => {
    const { createEngIssueFieldEditController } = await loadController();
    let confirmations = 0;
    const controller = createEngIssueFieldEditController({
        backendUrl: '/root',
        issueEditState: {
            beginMutation: () => ({}),
            confirmMutation: () => { confirmations += 1; },
            markUnknown() {},
        },
        fetchEditableField: async () => metadata(),
        searchUsers: async () => ({ options: [] }),
        updateField: async () => {
            throw Object.assign(new Error('synthetic rejection'), { code: 'target_unavailable' });
        },
        enqueueMutation: async (_keys, run) => run(),
    });

    await controller.openEditor({ issueKey: 'DEMO-1', field: 'assignee' });
    await controller.submit({ accountId: 'missing' });

    assert.equal(confirmations, 0);
    assert.deepEqual(controller.getState().metadata.currentValue, { accountId: 'old', displayName: 'Old Owner' });
    assert.equal(controller.getState().status, 'draft');
    assert.equal(controller.getState().errorMessage, 'That person is no longer available for this field.');
});

test('same-site auth generation change drops a stale dispatched confirmation', async () => {
    const { createEngIssueFieldEditController } = await loadController();
    const write = deferred();
    const confirmations = [];
    let authGeneration = 1;
    const controller = createEngIssueFieldEditController({
        backendUrl: '/root',
        getContextKey: () => `atlassian_oauth|https://jira.example.test|${authGeneration}`,
        issueEditState: {
            beginMutation: () => ({}),
            confirmMutation: (...args) => { confirmations.push(args); return true; },
            markUnknown() {},
        },
        fetchEditableField: async () => metadata(),
        searchUsers: async () => ({ options: [] }),
        updateField: async () => write.promise,
        enqueueMutation: async (_keys, run) => run(),
    });
    await controller.openEditor({ issueKey: 'DEMO-1', field: 'assignee' });
    const saving = controller.submit({ accountId: 'new' });
    authGeneration += 1;
    controller.contextChanged({ authChanged: true });
    write.resolve({ result: 'success', value: { accountId: 'new' }, mappingRevision: 'map-1' });
    await saving;
    assert.equal(confirmations.length, 0);
    assert.equal(controller.getState().pendingIssueKeys.size, 0);
    assert.equal(controller.getState().activeEditor, null);
});

test('same-site auth generation change drops a stale dispatched auth error without relocking', async () => {
    const { createEngIssueFieldEditController } = await loadController();
    const write = deferred();
    let authGeneration = 1;
    let authRecoveries = 0;
    const controller = createEngIssueFieldEditController({
        backendUrl: '/root',
        getContextKey: () => `atlassian_oauth|https://jira.example.test|${authGeneration}`,
        onAuthRecoveryRequired: () => { authRecoveries += 1; },
        issueEditState: { beginMutation: () => ({}), confirmMutation: () => true, markUnknown() {} },
        fetchEditableField: async () => metadata(), searchUsers: async () => ({ options: [] }),
        updateField: async () => write.promise,
        enqueueMutation: async (_keys, run) => run(),
    });
    await controller.openEditor({ issueKey: 'DEMO-1', field: 'assignee' });
    const saving = controller.submit({ accountId: 'new' });
    authGeneration += 1;
    controller.contextChanged({ authChanged: true });
    const error = new Error('old session');
    error.name = 'AuthenticationRequiredError';
    write.reject(error);
    await saving;
    assert.equal(authRecoveries, 0);
    assert.equal(controller.getState().status, 'closed');
});

test('queued scope changes cancel before dispatch while dispatched transport loss becomes unknown', async () => {
    const { createEngIssueFieldEditController } = await loadController();
    let context = 'site-a|auth-1|scope-a';
    let dispatches = 0;
    let markUnknownCount = 0;
    let queuedOptions;
    const queued = deferred();
    const issueEditState = { beginMutation: () => ({}), confirmMutation: () => true, markUnknown: () => { markUnknownCount += 1; } };
    const controller = createEngIssueFieldEditController({
        backendUrl: '/root', issueEditState, getContextKey: () => context,
        fetchEditableField: async () => metadata(), searchUsers: async () => ({ options: [] }),
        updateField: async () => { dispatches += 1; throw new TypeError('private transport text'); },
        enqueueMutation: (_keys, run, options) => { queuedOptions = options; return queued.promise.then(run); },
    });
    await controller.openEditor({ issueKey: 'DEMO-1', field: 'assignee' });
    const canceled = controller.submit({ accountId: 'new' });
    context = 'site-a|auth-1|scope-b';
    controller.contextChanged();
    queued.resolve();
    await canceled;
    assert.equal(queuedOptions.shouldStart(), false);
    assert.equal(dispatches, 0);

    context = 'site-a|auth-1|scope-b';
    await controller.openEditor({ issueKey: 'DEMO-1', field: 'assignee' });
    controller.configureQueue(async (_keys, run) => run());
    await controller.submit({ accountId: 'new' });
    assert.equal(markUnknownCount, 1);
    assert.equal(controller.getState().outcome?.status, 'unknown');
    assert.equal(controller.getState().errorMessage.includes('private transport text'), false);
});

test('an old rejected request cannot clear the current same-issue pending token', async () => {
    const { createEngIssueFieldEditController } = await loadController();
    const first = deferred();
    const second = deferred();
    const writes = [first, second];
    const controller = createEngIssueFieldEditController({
        backendUrl: '/root', fetchEditableField: async () => metadata(), searchUsers: async () => ({ options: [] }),
        updateField: async () => writes.shift().promise,
        enqueueMutation: async (_keys, run) => run(),
    });
    await controller.openEditor({ issueKey: 'DEMO-1', field: 'assignee' });
    const oldSave = controller.submit({ accountId: 'one' });
    await controller.openEditor({ issueKey: 'DEMO-1', field: 'assignee' });
    const currentSave = controller.submit({ accountId: 'two' });
    first.reject(Object.assign(new Error('raw'), { code: 'jira_field_rejected' }));
    await oldSave;
    assert.equal(controller.getState().pendingIssueKeys.has('DEMO-1'), true);
    second.resolve({ result: 'success', value: { accountId: 'two' }, mappingRevision: 'map-1' });
    await currentSave;
    assert.equal(controller.getState().pendingIssueKeys.has('DEMO-1'), false);
});

test('Check Jira reconciles unknown only for the frozen non-null mapping revision', async () => {
    const { createEngIssueFieldEditController } = await loadController();
    let loaded = metadata();
    const confirmations = [];
    const issueEditState = {
        beginMutation: () => ({}), markUnknown() {},
        confirmMutation: (...args) => { confirmations.push(args); return true; },
    };
    const controller = createEngIssueFieldEditController({
        backendUrl: '/root', issueEditState,
        fetchEditableField: async () => loaded, searchUsers: async () => ({ options: [] }),
        updateField: async () => { throw Object.assign(new Error('unknown'), { code: 'write_outcome_unknown' }); },
        enqueueMutation: async (_keys, run) => run(),
    });
    await controller.openEditor({ issueKey: 'DEMO-1', field: 'assignee' });
    await controller.submit({ accountId: 'new' });
    loaded = metadata({ currentValue: { accountId: 'observed' }, mappingRevision: 'map-2' });
    await controller.checkJira();
    assert.equal(confirmations.length, 0);
    assert.equal(controller.getState().outcome.status, 'unknown');
    loaded = metadata({ currentValue: { accountId: 'observed' }, mappingRevision: 'map-1' });
    await controller.checkJira();
    assert.equal(confirmations.length, 1);
    assert.equal(controller.getState().outcome.status, 'observed');
});

test('Check Jira drops a response that resolves after the auth generation changes', async () => {
    const { createEngIssueFieldEditController } = await loadController();
    const reconciliation = deferred();
    let authGeneration = 1;
    let readCount = 0;
    let confirmations = 0;
    const controller = createEngIssueFieldEditController({
        backendUrl: '/root',
        getContextKey: () => `site-a|${authGeneration}`,
        issueEditState: {
            beginMutation: () => ({}), markUnknown() {},
            confirmMutation: () => { confirmations += 1; return true; },
        },
        fetchEditableField: async () => {
            readCount += 1;
            return readCount === 1 ? metadata() : reconciliation.promise;
        },
        searchUsers: async () => ({ options: [] }),
        updateField: async () => { throw Object.assign(new Error('unknown'), { code: 'write_outcome_unknown' }); },
        enqueueMutation: async (_keys, run) => run(),
    });
    await controller.openEditor({ issueKey: 'DEMO-1', field: 'assignee' });
    await controller.submit({ accountId: 'new' });
    const checking = controller.checkJira();
    authGeneration += 1;
    controller.contextChanged({ authChanged: true });
    reconciliation.resolve(metadata({ currentValue: { accountId: 'stale-observation' } }));
    await checking;
    assert.equal(confirmations, 0);
    assert.equal(controller.getState().status, 'closed');
});

test('two different-issue unknown writes can each be checked independently', async () => {
    const { createEngIssueFieldEditController } = await loadController();
    const writes = new Map([['DEMO-1', deferred()], ['DEMO-2', deferred()]]);
    const observed = new Map([['DEMO-1', 'observed-one'], ['DEMO-2', 'observed-two']]);
    const confirmations = [];
    const controller = createEngIssueFieldEditController({
        backendUrl: '/root',
        issueEditState: {
            beginMutation: issueKey => ({ issueKey }), markUnknown() {},
            confirmMutation: (mutation, value) => { confirmations.push([mutation.issueKey, value.accountId]); return true; },
        },
        fetchEditableField: async (_url, issueKey) => metadata({
            issueKey,
            currentValue: { accountId: observed.get(issueKey), displayName: issueKey },
        }),
        searchUsers: async () => ({ options: [] }),
        updateField: async (_url, issueKey) => writes.get(issueKey).promise,
        enqueueMutation: async (_keys, run) => run(),
    });

    await controller.openEditor({ issueKey: 'DEMO-1', field: 'assignee' });
    const first = controller.submit({ accountId: 'new-one' });
    await controller.openEditor({ issueKey: 'DEMO-2', field: 'assignee' });
    const second = controller.submit({ accountId: 'new-two' });
    for (const write of writes.values()) write.reject(Object.assign(new Error('unknown'), { code: 'write_outcome_unknown' }));
    await Promise.all([first, second]);

    await controller.openEditor({ issueKey: 'DEMO-1', field: 'assignee' });
    await controller.checkJira();
    await controller.openEditor({ issueKey: 'DEMO-2', field: 'assignee' });
    await controller.checkJira();
    assert.deepEqual(confirmations, [['DEMO-1', 'observed-one'], ['DEMO-2', 'observed-two']]);
});

test('scope closure preserves dispatched unknown recovery while auth change clears it', async () => {
    const { createEngIssueFieldEditController } = await loadController();
    let write = deferred();
    let authGeneration = 1;
    let observedValue = 'old';
    let confirmations = 0;
    const controller = createEngIssueFieldEditController({
        backendUrl: '/root',
        getContextKey: () => `site-a|${authGeneration}`,
        issueEditState: {
            beginMutation: () => ({}), markUnknown() {},
            confirmMutation: () => { confirmations += 1; return true; },
        },
        fetchEditableField: async () => metadata({ currentValue: { accountId: observedValue } }),
        searchUsers: async () => ({ options: [] }),
        updateField: async () => {
            if (write) return write.promise;
            throw Object.assign(new Error('unknown'), { code: 'write_outcome_unknown' });
        },
        enqueueMutation: async (_keys, run) => run(),
    });
    await controller.openEditor({ issueKey: 'DEMO-1', field: 'assignee' });
    const saving = controller.submit({ accountId: 'new' });
    controller.contextChanged();
    write.reject(Object.assign(new Error('unknown'), { code: 'write_outcome_unknown' }));
    await saving;
    observedValue = 'observed';
    await controller.openEditor({ issueKey: 'DEMO-1', field: 'assignee' });
    await controller.checkJira();
    assert.equal(confirmations, 1);

    write = null;
    await controller.submit({ accountId: 'newer' });
    authGeneration += 1;
    controller.contextChanged({ authChanged: true });
    await controller.openEditor({ issueKey: 'DEMO-1', field: 'assignee' });
    await controller.checkJira();
    assert.equal(confirmations, 1);
});

test('conflict Reload replaces the baseline and returns the editor to ready', async () => {
    const { createEngIssueFieldEditController } = await loadController();
    let loaded = metadata();
    let writes = 0;
    const controller = createEngIssueFieldEditController({
        backendUrl: '/root', fetchEditableField: async () => loaded, searchUsers: async () => ({ options: [] }),
        updateField: async () => { writes += 1; throw Object.assign(new Error('raw conflict'), { code: 'stale_issue' }); },
        enqueueMutation: async (_keys, run) => run(),
    });
    await controller.openEditor({ issueKey: 'DEMO-1', field: 'assignee' });
    await controller.submit({ accountId: 'new' });
    assert.equal(controller.getState().status, 'conflict');
    await controller.submit({ accountId: 'blocked-before-reload' });
    assert.equal(writes, 1);
    loaded = metadata({ currentValue: { accountId: 'latest', displayName: 'Latest' }, baseUpdated: 'base-2' });
    await controller.reload();
    assert.equal(controller.getState().status, 'ready');
    assert.equal(controller.getState().metadata.currentValue.accountId, 'latest');
    await controller.submit({ accountId: 'allowed-after-reload' });
    assert.equal(writes, 2);
});

test('failed conflict Reload preserves actionable conflict state and announces the read error', async () => {
    const { createEngIssueFieldEditController, issueFieldErrorMessage } = await loadController();
    let reads = 0;
    const controller = createEngIssueFieldEditController({
        backendUrl: '/root',
        fetchEditableField: async () => {
            reads += 1;
            if (reads === 1) return metadata();
            throw Object.assign(new Error('private read text'), { code: 'jira_read_failed' });
        },
        searchUsers: async () => ({ options: [] }),
        updateField: async () => { throw Object.assign(new Error('conflict'), { code: 'stale_issue' }); },
        enqueueMutation: async (_keys, run) => run(),
    });
    await controller.openEditor({ issueKey: 'DEMO-1', field: 'assignee' });
    await controller.submit({ accountId: 'new' });
    await controller.reload();
    assert.equal(controller.getState().status, 'conflict');
    assert.equal(controller.getState().outcome.status, 'conflict');
    assert.equal(controller.getState().errorCode, 'jira_read_failed');
    assert.equal(controller.getState().errorMessage, issueFieldErrorMessage('jira_read_failed'));
    assert.equal(controller.getState().errorMessage.includes('private read text'), false);
});

test('unknown submit is blocked until matching Check Jira succeeds', async () => {
    const { createEngIssueFieldEditController } = await loadController();
    let writes = 0;
    let rejectWrite = true;
    const controller = createEngIssueFieldEditController({
        backendUrl: '/root',
        issueEditState: { beginMutation: () => ({}), markUnknown() {}, confirmMutation: () => true },
        fetchEditableField: async () => metadata({ currentValue: { accountId: 'observed' } }),
        searchUsers: async () => ({ options: [] }),
        updateField: async () => {
            writes += 1;
            if (rejectWrite) throw Object.assign(new Error('unknown'), { code: 'write_outcome_unknown' });
            return { result: 'success', value: { accountId: 'after-check' }, mappingRevision: 'map-1' };
        },
        enqueueMutation: async (_keys, run) => run(),
    });
    await controller.openEditor({ issueKey: 'DEMO-1', field: 'assignee' });
    await controller.submit({ accountId: 'new' });
    await controller.submit({ accountId: 'blocked' });
    assert.equal(writes, 1);
    await controller.checkJira();
    rejectWrite = false;
    await controller.submit({ accountId: 'after-check' });
    assert.equal(writes, 2);
});

test('an unrelated issue unknown does not block the active editor', async () => {
    const { createEngIssueFieldEditController } = await loadController();
    const writes = [];
    const controller = createEngIssueFieldEditController({
        backendUrl: '/root',
        issueEditState: { beginMutation: issueKey => ({ issueKey }), markUnknown() {}, confirmMutation: () => true },
        fetchEditableField: async (_url, issueKey) => metadata({ issueKey }),
        searchUsers: async () => ({ options: [] }),
        updateField: async (_url, issueKey) => {
            writes.push(issueKey);
            if (issueKey === 'DEMO-1') throw Object.assign(new Error('unknown'), { code: 'write_outcome_unknown' });
            return { result: 'success', value: { accountId: 'new-two' }, mappingRevision: 'map-1' };
        },
        enqueueMutation: async (_keys, run) => run(),
    });
    await controller.openEditor({ issueKey: 'DEMO-1', field: 'assignee' });
    await controller.submit({ accountId: 'new-one' });
    await controller.openEditor({ issueKey: 'DEMO-2', field: 'assignee' });
    await controller.submit({ accountId: 'new-two' });
    assert.deepEqual(writes, ['DEMO-1', 'DEMO-2']);
});

test('duplicate direct submit calls enqueue only one write', async () => {
    const { createEngIssueFieldEditController } = await loadController();
    const write = deferred();
    let writes = 0;
    const controller = createEngIssueFieldEditController({
        backendUrl: '/root',
        fetchEditableField: async () => metadata(), searchUsers: async () => ({ options: [] }),
        updateField: async () => { writes += 1; return write.promise; },
        enqueueMutation: async (_keys, run) => run(),
    });
    await controller.openEditor({ issueKey: 'DEMO-1', field: 'assignee' });
    const first = controller.submit({ accountId: 'new' });
    const duplicate = controller.submit({ accountId: 'duplicate' });
    assert.equal(await duplicate, null);
    assert.equal(writes, 1);
    write.resolve({ result: 'success', value: { accountId: 'new' }, mappingRevision: 'map-1' });
    await first;
    assert.equal(writes, 1);
});

test('auth lock prevents queued dispatch and an API auth failure terminally closes the editor', async () => {
    const { createEngIssueFieldEditController } = await loadController();
    let locked = false;
    let dispatches = 0;
    const controller = createEngIssueFieldEditController({
        backendUrl: '/root', isAuthLocked: () => locked,
        fetchEditableField: async () => metadata(), searchUsers: async () => ({ options: [] }),
        updateField: async () => { dispatches += 1; },
        enqueueMutation: async (_keys, run, options) => {
            if (!options.shouldStart()) {
                const error = new Error('cancel'); error.name = 'AbortError'; throw error;
            }
            return run();
        },
    });
    await controller.openEditor({ issueKey: 'DEMO-1', field: 'assignee' });
    locked = true;
    await controller.submit({ accountId: 'new' });
    assert.equal(dispatches, 0);

    // Use a second controller for the typed auth response path.
    const authController = createEngIssueFieldEditController({
        backendUrl: '/root', fetchEditableField: async () => metadata(), searchUsers: async () => ({ options: [] }),
        updateField: async () => { const error = new Error('private'); error.name = 'AuthenticationRequiredError'; throw error; },
        enqueueMutation: async (_keys, run) => run(),
    });
    await authController.openEditor({ issueKey: 'DEMO-1', field: 'assignee' });
    await authController.submit({ accountId: 'new' });
    assert.equal(authController.getState().status, 'auth-required');
    assert.equal(authController.getState().activeEditor, null);
    assert.equal(authController.getState().errorMessage.includes('private'), false);
});

test('unchanged activation emits bounded submit and result analytics without a Jira write', async () => {
    const { createEngIssueFieldEditController } = await loadController();
    const actions = [];
    let writes = 0;
    const controller = createEngIssueFieldEditController({
        backendUrl: '/root',
        fetchEditableField: async () => metadata(),
        searchUsers: async () => ({ options: [] }),
        updateField: async () => { writes += 1; },
        onAction: (workflowAction, editor, result) => actions.push({ workflowAction, field: editor.field, issueKind: editor.issueKind, sourceSurface: editor.sourceSurface, result }),
    });
    await controller.openEditor({ issueKey: 'DEMO-1', field: 'assignee', issueKind: 'story', sourceSurface: 'catch_up' });
    controller.closeEditor('unchanged');
    assert.equal(writes, 0);
    assert.deepEqual(actions, [
        { workflowAction: 'open', field: 'assignee', issueKind: 'story', sourceSurface: 'catch_up', result: undefined },
        { workflowAction: 'submit', field: 'assignee', issueKind: 'story', sourceSurface: 'catch_up', result: undefined },
        { workflowAction: 'result', field: 'assignee', issueKind: 'story', sourceSurface: 'catch_up', result: 'unchanged' },
    ]);
});

test('same-issue field submit waits behind a status reservation in the shared mutation queue', async () => {
    const { createEngIssueFieldEditController } = await loadController();
    const { enqueueEngIssueMutations } = await import('../frontend/src/eng/engIssueMutationQueue.js');
    const statusGate = deferred();
    const events = [];
    const controller = createEngIssueFieldEditController({
        backendUrl: '/root',
        fetchEditableField: async () => metadata(),
        searchUsers: async () => ({ options: [] }),
        updateField: async () => {
            events.push('field-start');
            return { result: 'success', value: { accountId: 'new', displayName: 'New Owner' }, mappingRevision: 'map-1' };
        },
    });
    await controller.openEditor({ issueKey: 'DEMO-1', field: 'assignee', issueKind: 'story', sourceSurface: 'catch_up' });
    const statusWrite = enqueueEngIssueMutations(['DEMO-1'], async () => {
        events.push('status-start');
        await statusGate.promise;
        events.push('status-end');
    });
    await new Promise(resolve => setTimeout(resolve, 0));
    const fieldWrite = controller.submit({ accountId: 'new' });
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.deepEqual(events, ['status-start']);
    statusGate.resolve();
    await Promise.all([statusWrite, fieldWrite]);
    assert.deepEqual(events, ['status-start', 'status-end', 'field-start']);
});

test('Planning summary and Team serialize typed values and reconcile confirmed fields', async () => {
    const { createEngIssueFieldEditController } = await loadController();
    for (const [field, currentValue, desired, expected] of [
        ['summary', 'Before', 'After', 'After'],
        ['team', { id: 'team-1', name: 'Before' }, { id: 'team-2', name: 'After' }, { id: 'team-2' }],
    ]) {
        let payload;
        const confirmations = [];
        const controller = createEngIssueFieldEditController({
            fetchEditableField: async () => metadata({ field, currentValue, options: [{ id: 'team-2', name: 'After' }] }),
            updateField: async (_url, _key, body) => { payload = body; return { value: desired, result: 'success' }; },
            enqueueMutation: (_keys, run) => run(),
            onConfirm: value => confirmations.push(value),
        });
        await controller.openEditor({ issueKey: 'DEMO-1', field, issueKind: 'story', sourceSurface: 'planning' });
        await controller.submit(desired);
        assert.deepEqual(payload.value, expected);
        assert.deepEqual(payload.baseValue, field === 'team' ? { id: 'team-1' } : 'Before');
        assert.deepEqual(confirmations[0].value, desired);
        assert.equal(controller.getState().status, 'confirmed');
    }
});

test('confirmed Team updates actual Team scope metadata in every loaded snapshot', async () => {
    const { patchEngLoadedState } = await import('../frontend/src/eng/engIssueEditState.js');
    const issue = { id: '1', key: 'DEMO-1', fields: { team: { id: 'old', name: 'Old' }, teamId: 'old', teamName: 'Old' } };
    const { state, groups } = patchEngLoadedState({ productTasks: [issue] }, new Map([['group-1', { productTasks: [issue] }]]),
        'DEMO-1', 'team', { id: 'new', name: 'New' });
    for (const snapshot of [state, groups.get('group-1')]) {
        assert.equal(snapshot.productTasks[0].fields.teamId, 'new');
        assert.equal(snapshot.productTasks[0].fields.teamName, 'New');
        assert.deepEqual(snapshot.productTasks[0].fields.team, { id: 'new', name: 'New' });
        assert.equal(snapshot.productTasks[0].id, '1');
    }
});

test('ordinary summary and Team reads preserve endpoint projections while confirmed edits fence stale reads', async () => {
    const { createEngIssueEditState } = await import('../frontend/src/eng/engIssueEditState.js');
    const state = createEngIssueEditState();
    const older = state.beginRead();
    const newer = state.beginRead();
    state.reconcileIssues([{key:'DEMO-1',summary:'Delivery epic',team:{id:'own-team'}}], newer);
    const projected = {key:'DEMO-1',summary:'Ready epic',team:{id:'projected-team'}};
    assert.deepEqual(state.reconcileIssues([projected], older), [projected]);
    state.confirmMutation(state.beginMutation('DEMO-1','summary','map-1'), 'Confirmed summary');
    state.confirmMutation(state.beginMutation('DEMO-1','team','map-1'), {id:'confirmed-team',name:'Confirmed Team'});
    const reconciled = state.reconcileIssues([projected], older)[0];
    assert.equal(reconciled.summary, 'Confirmed summary');
    assert.equal(reconciled.team.id, 'confirmed-team');
});


test('readiness-only Epic summary and own Team reconcile without changing child requirements', async () => {
    const { applyStoryReadinessIssueField } = await import('../frontend/src/eng/useStoryReadiness.js');
    const snapshot = { complete: true, epics: [{ id: '1', key: 'DEMO-1', summary: 'Before',
        missingTeams: [{ id: 'child-team', name: 'Child Team' }], team: null }] };
    const changed = applyStoryReadinessIssueField(snapshot, 'DEMO-1', 'summary', 'After');
    const teamChanged = applyStoryReadinessIssueField(changed, 'DEMO-1', 'team', { id: 'own-team', name: 'Own Team' });
    assert.equal(teamChanged.epics[0].summary, 'After');
    assert.equal(teamChanged.epics[0].id, '1');
    assert.equal(teamChanged.complete, true);
    assert.deepEqual(teamChanged.epics[0].missingTeams, snapshot.epics[0].missingTeams);
    assert.equal(teamChanged.epics[0].team.id, 'own-team');
    assert.equal(applyStoryReadinessIssueField(snapshot, 'DEMO-2', 'team', null), snapshot);
});

function optimisticController(updateField, { context = () => 'site-a|auth-1|scope-a', current = 8, enqueueMutation = async (_keys, run) => run() } = {}) {
    const { createEngIssueFieldEditController } = loadControllerSync();
    const events = [];
    const controller = createEngIssueFieldEditController({
        backendUrl: '/root', getContextKey: context,
        issueEditState: {
            beginMutation: () => ({}), confirmMutation: () => { events.push(['confirm']); return true; }, markUnknown() {},
            holdPendingValue: (key, field, value) => { events.push(['hold', key, field, value]); return { key }; },
            releasePendingValue: () => events.push(['release']),
        },
        fetchEditableField: async () => metadata({ field: 'storyPoints', currentValue: current }),
        searchUsers: async () => ({ options: [] }), updateField, enqueueMutation,
        onOptimistic: edit => { events.push(['optimistic', edit.issueKey, edit.field, edit.value]); return true; },
        onRevert: edit => events.push(['revert', edit.issueKey, edit.field, edit.value]),
        onConfirm: edit => events.push(['onConfirm', edit.value]),
    });
    return { controller, events };
}
let loadedController;
function loadControllerSync() { return loadedController; }

test('a Story Points submit shows its value at once and keeps it through the confirmation', async () => {
    loadedController = await loadController();
    const write = deferred();
    const { controller, events } = optimisticController(() => write.promise);
    await controller.openEditor({ issueKey: 'DEMO-1', field: 'storyPoints', sourceSurface: 'planning' });
    const saving = controller.submit(2);
    assert.deepEqual(events, [['optimistic', 'DEMO-1', 'storyPoints', 2], ['hold', 'DEMO-1', 'storyPoints', 2]], 'applied and held before the write settles');
    write.resolve({ result: 'updated', value: 2, mappingRevision: 'map-1' });
    await saving;
    assert.deepEqual(events.map(event => event[0]), ['optimistic', 'hold', 'confirm', 'release', 'onConfirm']);
});

test('a rejected Story Points write reverts to the value read when the editor opened', async () => {
    loadedController = await loadController();
    const { controller, events } = optimisticController(async () => { throw Object.assign(new Error('rejected'), { code: 'jira_field_rejected' }); });
    await controller.openEditor({ issueKey: 'DEMO-1', field: 'storyPoints', sourceSurface: 'planning' });
    await controller.submit(2);
    assert.deepEqual(events, [['optimistic', 'DEMO-1', 'storyPoints', 2], ['hold', 'DEMO-1', 'storyPoints', 2], ['revert', 'DEMO-1', 'storyPoints', 8], ['release']]);
});

test('a stale Story Points write reverts to the value Jira now holds', async () => {
    loadedController = await loadController();
    const { controller, events } = optimisticController(async () => { throw Object.assign(new Error('stale'), { code: 'stale_issue', currentValue: 5, baseUpdated: 'base-2', mappingRevision: 'map-1' }); });
    await controller.openEditor({ issueKey: 'DEMO-1', field: 'storyPoints', sourceSurface: 'planning' });
    await controller.submit(2);
    assert.deepEqual(events, [['optimistic', 'DEMO-1', 'storyPoints', 2], ['hold', 'DEMO-1', 'storyPoints', 2], ['revert', 'DEMO-1', 'storyPoints', 5], ['release']]);
});

test('an unknown Story Points outcome keeps the shown value until Check Jira settles it', async () => {
    loadedController = await loadController();
    const { controller, events } = optimisticController(async () => { throw Object.assign(new Error('lost'), { code: 'write_outcome_unknown' }); });
    await controller.openEditor({ issueKey: 'DEMO-1', field: 'storyPoints', sourceSurface: 'planning' });
    await controller.submit(2);
    assert.deepEqual(events, [['optimistic', 'DEMO-1', 'storyPoints', 2], ['hold', 'DEMO-1', 'storyPoints', 2]], 'still held: Check Jira releases it');
});

test('a Story Points submit cancelled before dispatch reverts, and a scope change drops the revert with the scope', async () => {
    loadedController = await loadController();
    const aborted = optimisticController(async () => { throw new Error('never dispatched'); }, {
        enqueueMutation: async () => { throw Object.assign(new Error('aborted'), { name: 'AbortError' }); },
    });
    await aborted.controller.openEditor({ issueKey: 'DEMO-1', field: 'storyPoints', sourceSurface: 'planning' });
    await aborted.controller.submit(2);
    assert.deepEqual(aborted.events, [['optimistic', 'DEMO-1', 'storyPoints', 2], ['hold', 'DEMO-1', 'storyPoints', 2], ['revert', 'DEMO-1', 'storyPoints', 8], ['release']]);

    let context = 'site-a|auth-1|scope-a';
    const moved = optimisticController(async () => { context = 'site-a|auth-1|scope-b'; throw Object.assign(new Error('rejected'), { code: 'jira_field_rejected' }); }, { context: () => context });
    await moved.controller.openEditor({ issueKey: 'DEMO-1', field: 'storyPoints', sourceSurface: 'planning' });
    await moved.controller.submit(2);
    assert.deepEqual(moved.events, [['optimistic', 'DEMO-1', 'storyPoints', 2], ['hold', 'DEMO-1', 'storyPoints', 2], ['release']], 'the new scope loaded its own values');
});

// ---------------------------------------------------------------------------------------------------------------------
// #311 Task 6: Story Points in place in the alert rows. A scoped editor (opened with a My Team admitted `scope`) freezes
// its scope at open, sends that scope's stamp explicitly, is fenced before the network (after the CSRF await) and when its
// outcome arrives, and owns a draft under the My Team draft key (spec section 7).
// ---------------------------------------------------------------------------------------------------------------------
const CFG_A = Object.freeze({ id: 'cfg-a', revision: 3, quarter: '2026Q4', digest: 'dig-a', fromQuarter: null, throughQuarter: null });
const CFG_B = Object.freeze({ id: 'cfg-b', revision: 1, quarter: '2027Q1', digest: null, fromQuarter: '2027Q1', throughQuarter: null });
const scopeA = (overrides = {}) => ({
    principal: 'acct-1', site: 'https://jira.example.test', workspace: 'ws-1', group: 'grp-1',
    sprintValue: '2026Q4', sprintId: '41', teamId: 'team-a', configuration: CFG_A, generation: 1, ...overrides,
});
const spMetadata = (overrides = {}) => ({
    issueKey: 'DEMO-1', field: 'storyPoints', editable: true, reason: null, currentValue: null,
    baseUpdated: 'u-1', mappingRevision: 'map-1', me: null, ...overrides,
});
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const authError = () => Object.assign(new Error('private session text'), { name: 'AuthenticationRequiredError' });
const fieldError = (code, extra = {}) => Object.assign(new Error(code), { code, ...extra });

// A transport that honours the real `updateIssueField` contract: the CSRF await, then `shouldSend()`, then one POST.
function scopedHarness({ deferCsrf = false, deferPost = false, metadataFor = () => spMetadata() } = {}) {
    const record = { posts: [], reads: [], csrf: [], stale: [], confirms: [], reverts: [], auth: 0, actions: [] };
    let admitted = scopeA();
    let globalKey = 'atlassian_oauth|https://jira.example.test|1|cfg-a';
    let locked = false;
    const postReplies = [];
    const harness = {
        record,
        get admitted() { return admitted; }, set admitted(value) { admitted = value; },
        set globalKey(value) { globalKey = value; },
        set locked(value) { locked = value; },
        csrfGates: [],
        postReplies,
    };
    harness.controller = loadedController.createEngIssueFieldEditController({
        backendUrl: '/root',
        getContextKey: () => globalKey,
        getAdmittedScope: () => admitted,
        isAuthLocked: () => locked,
        issueEditState: { beginMutation: () => ({}), confirmMutation: () => true, markUnknown() {}, releasePendingValue() {} },
        enqueueMutation: async (_keys, run, options) => {
            if (!options.shouldStart()) throw Object.assign(new Error('cancel'), { name: 'AbortError' });
            return run();
        },
        fetchEditableField: async (_url, issueKey, field, options) => {
            record.reads.push({ issueKey, field, options });
            return metadataFor(record.reads.length);
        },
        updateField: async (_url, issueKey, payload, options) => {
            if (harness.post) return harness.post(_url, issueKey, payload, options);
            const gate = deferCsrf ? deferred() : null;
            record.csrf.push(issueKey);
            if (gate) { harness.csrfGates.push(gate); await gate.promise; }
            if (options?.shouldSend && !options.shouldSend()) return { sent: false, result: 'not_sent' };
            record.posts.push({ issueKey, payload, stamp: options?.stamp });
            if (deferPost) { const reply = deferred(); postReplies.push(reply); return reply.promise; }
            return { issueKey, field: payload.field, result: 'success', value: payload.value, updated: 'u-9' };
        },
        onScopeStale: (scope, action) => { record.stale.push(scope); (record.staleActions ||= []).push(action); },
        onConfirm: edit => record.confirms.push(edit),
        onRevert: edit => record.reverts.push(edit),
        onAuthRecoveryRequired: () => { record.auth += 1; },
        onAction: (action, editor, result) => record.actions.push([action, editor.sourceSurface, result]),
    });
    harness.open = (scope = harness.admitted, issueKey = 'DEMO-1') => harness.controller.openEditor({
        issueKey, field: 'storyPoints', host: 'my_team_attention', sourceSurface: 'my_team', issueKind: 'epic', scope,
    });
    return harness;
}

async function draftAndSubmit(h, value = 3) {
    await h.open();
    h.controller.setDraft(String(value));
    const saving = h.controller.submit(value);
    await tick();
    return saving;
}

test('scoped editor freezes host, scope, stamp and the My Team draft key at open', async () => {
    loadedController = await loadController();
    const h = scopedHarness();
    await h.open();
    const editor = h.controller.getState().activeEditor;
    assert.equal(editor.host, 'my_team_attention');
    assert.equal(Object.isFrozen(editor.scope), true);
    assert.deepEqual(editor.stamp, { id: 'cfg-a', revision: 3, quarter: '2026Q4', digest: 'dig-a' });
    assert.equal(editor.draftKey, loadedController.myTeamDraftKey(scopeA(), 'demo-1', 'storyPoints'));
    assert.deepEqual(h.record.reads[0].options.stamp, { id: 'cfg-a', revision: 3, quarter: '2026Q4', digest: 'dig-a' }, 'the metadata read sends the frozen stamp');
    // Unscoped editors (Catch Up, Planning, Board) keep their unchanged read call: no explicit stamp.
    await h.controller.openEditor({ issueKey: 'DEMO-2', field: 'storyPoints', sourceSurface: 'planning' });
    assert.equal('stamp' in h.record.reads[1].options, false);
    assert.equal(h.controller.getState().activeEditor.draftKey, undefined);
});

// (A) Pre-dispatch: the pre-network fence after the CSRF await. Zero POSTs and the draft survives.
for (const [name, move] of [
    ['test_team_switch_inside_one_configuration_during_a_deferred_csrf_sends_no_post', h => { h.admitted = scopeA({ teamId: 'team-b', generation: 2 }); }],
    ['test_sprint_switch_during_a_deferred_csrf_sends_no_post', h => {
        h.admitted = scopeA({ sprintValue: '2027Q1', sprintId: '42', configuration: CFG_B, generation: 2 });
        h.globalKey = 'atlassian_oauth|https://jira.example.test|1|cfg-b';
    }],
    ['test_a_to_b_to_a_during_a_deferred_csrf_sends_no_post_for_the_old_intent', h => {
        h.admitted = scopeA({ teamId: 'team-b', generation: 2 });
        h.admitted = scopeA({ generation: 3 });
    }],
    ['test_401_lock_before_dispatch_sends_no_post', h => { h.locked = true; }],
]) {
    test(name, async () => {
        loadedController = await loadController();
        const h = scopedHarness({ deferCsrf: true });
        const saving = draftAndSubmit(h, 3);
        await tick();
        assert.equal(h.csrfGates.length, 1, 'the write is waiting on its CSRF token');
        move(h);
        h.csrfGates[0].resolve();
        assert.equal(await saving, null);
        assert.equal(h.record.posts.length, 0, 'zero POSTs');
        const draft = h.controller.getDraft(scopeA(), 'DEMO-1', 'storyPoints');
        assert.equal(draft?.text, '3', 'the draft survives');
        assert.equal(draft.status, 'dirty');
        assert.deepEqual(draft.base, { currentValue: null, baseUpdated: 'u-1', mappingRevision: 'map-1' });
        if (name.includes('401')) {
            assert.equal(h.controller.getState().status, 'auth-required');
            assert.equal(h.record.auth, 1);
        }
    });
}

test('test_unmounted_row_with_a_retained_draft_is_not_a_dispatch', async () => {
    loadedController = await loadController();
    const h = scopedHarness();
    const queue = deferred();
    h.controller.configureQueue((_keys, run, options) => queue.promise.then(() => {
        if (!options.shouldStart()) throw Object.assign(new Error('cancel'), { name: 'AbortError' });
        return run();
    }));
    await h.open();
    h.controller.setDraft('3');
    h.controller.closeEditor('detach'); // the row unmounts: editor detachment, not draft loss and not a dispatch
    assert.equal(h.controller.getDraft(scopeA(), 'DEMO-1', 'storyPoints').text, '3');
    await h.open();
    h.controller.setDraft('4');
    const saving = h.controller.submit(4);
    h.controller.closeEditor('detach'); // unmounted while queued
    queue.resolve();
    assert.equal(await saving, null);
    assert.equal(h.record.csrf.length + h.record.posts.length, 0, 'no CSRF read and zero POSTs');
    const draft = h.controller.getDraft(scopeA(), 'DEMO-1', 'storyPoints');
    assert.equal(draft.text, '4');
    assert.equal(draft.status, 'dirty');
});

// (B) Already dispatched: the write finishes under its own fence. Exactly one POST is ever sent.
test('test_late_acknowledgement_for_a_is_discarded_after_returning_to_a', async () => {
    loadedController = await loadController();
    const h = scopedHarness({ deferPost: true });
    const saving = draftAndSubmit(h, 3);
    await tick();
    assert.equal(h.record.posts.length, 1);
    h.admitted = scopeA({ teamId: 'team-b', generation: 2 });
    h.admitted = scopeA({ generation: 3 });
    await h.open(h.admitted);
    h.postReplies[0].resolve({ issueKey: 'DEMO-1', field: 'storyPoints', result: 'success', value: 3, updated: 'u-9' });
    assert.equal(await saving, null);
    assert.equal(h.record.confirms.length, 0, 'the acknowledgement is not applied to the returned-to scope');
    assert.notEqual(h.controller.getState().status, 'confirmed');
    assert.deepEqual(h.record.stale.map(scope => scope.generation), [1], 'the old scope is marked stale for its next read');
    assert.equal(h.controller.getDraft(scopeA(), 'DEMO-1', 'storyPoints'), null, 'the landed write settles its own draft');
    await tick();
    assert.equal(h.record.posts.length, 1);
});

test('test_late_error_for_another_fence_is_discarded_and_marks_that_scope_stale', async () => {
    loadedController = await loadController();
    const h = scopedHarness({ deferPost: true });
    const saving = draftAndSubmit(h, 3);
    await tick();
    h.admitted = scopeA({ teamId: 'team-b', generation: 2 });
    await h.open(h.admitted);
    h.postReplies[0].reject(fieldError('jira_field_rejected'));
    assert.equal(await saving, null);
    assert.equal(h.controller.getState().errorCode, '', 'the current row shows no error from another fence');
    // A definite rejection rolls back its own optimistic patch, on its own issue key, whichever row is on screen (I-2).
    assert.deepEqual(h.record.reverts.map(edit => [edit.issueKey, edit.field, edit.value, edit.scope.teamId]), [['DEMO-1', 'storyPoints', null, 'team-a']]);
    assert.equal(h.record.stale.length, 1);
    assert.equal(h.record.stale[0].teamId, 'team-a');
    assert.equal(h.controller.getDraft(scopeA(), 'DEMO-1', 'storyPoints').status, 'failed', 'the draft keeps the outcome in its own scope');
    assert.equal(h.record.posts.length, 1);
});

test('test_team_switch_inside_the_same_configuration_rejects_the_acknowledgement_for_the_wrong_row', async () => {
    loadedController = await loadController();
    const h = scopedHarness({ deferPost: true });
    const saving = draftAndSubmit(h, 3);
    await tick();
    h.admitted = scopeA({ teamId: 'team-b', generation: 2 }); // the global stamp does not change inside one configuration
    await h.open(h.admitted);
    h.controller.setDraft('8');
    h.postReplies[0].resolve({ issueKey: 'DEMO-1', field: 'storyPoints', result: 'success', value: 3, updated: 'u-9' });
    await saving;
    assert.equal(h.record.confirms.length, 0);
    assert.equal(h.controller.getState().status, 'ready', 'the Team B row is not confirmed by the Team A write');
    assert.equal(h.controller.getState().draft.text, '8', 'the Team B draft is untouched');
    assert.equal(h.record.posts.length, 1);
});

test('test_cross_configuration_sprint_switch_keeps_the_original_configuration_in_the_body', async () => {
    loadedController = await loadController();
    const { setActiveWorkContext } = await import('../frontend/src/workStructure/requestContext.js');
    const sent = [];
    const savedFetch = globalThis.fetch;
    const csrf = deferred();
    const post = deferred();
    globalThis.fetch = async (url, init) => {
        sent.push({ url, init });
        if (url.endsWith('/api/auth/csrf')) { await csrf.promise; return new Response(JSON.stringify({ csrfToken: 'tok-1' }), { status: 200, headers: { 'Content-Type': 'application/json' } }); }
        if (url.includes('/editable-fields')) return new Response(JSON.stringify(spMetadata()), { status: 200, headers: { 'Content-Type': 'application/json' } });
        await post.promise;
        return new Response(JSON.stringify({ issueKey: 'DEMO-1', field: 'storyPoints', result: 'success', value: 3, updated: 'u-9' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    let admitted = scopeA();
    let globalKey = 'k|cfg-a';
    try {
        setActiveWorkContext(CFG_B); // the module-global context already names another configuration
        const controller = loadedController.createEngIssueFieldEditController({
            backendUrl: '/root', getContextKey: () => globalKey, getAdmittedScope: () => admitted, isAuthLocked: () => false,
            enqueueMutation: async (_keys, run) => run(),
        });
        await controller.openEditor({ issueKey: 'DEMO-1', field: 'storyPoints', host: 'my_team_attention', sourceSurface: 'my_team', scope: scopeA() });
        const read = new URL(sent[0].url, 'http://local.test');
        assert.equal(read.searchParams.get('configurationId'), 'cfg-a', 'the metadata read names the frozen configuration');
        assert.equal(read.searchParams.get('configurationDigest'), 'dig-a');
        controller.setDraft('3');
        const saving = controller.submit(3);
        await tick();
        csrf.resolve();
        await tick(); await tick();
        const posts = sent.filter(entry => entry.url.endsWith('/field'));
        assert.equal(posts.length, 1);
        // Already dispatched: the Sprint switch to another configuration happens now, while the POST is in flight.
        admitted = scopeA({ sprintValue: '2027Q1', sprintId: '42', configuration: CFG_B, generation: 2 });
        globalKey = 'k|cfg-b';
        post.resolve();
        await saving;
        assert.equal(posts[0].url, '/root/api/issues/DEMO-1/field', 'exact own-key URL');
        assert.deepEqual(JSON.parse(posts[0].init.body), {
            field: 'storyPoints', value: 3, baseValue: null, baseUpdated: 'u-1', mappingRevision: 'map-1',
            configuration: { id: 'cfg-a', revision: 3, quarter: '2026Q4', digest: 'dig-a' },
        });
        assert.equal(posts[0].init.headers['X-CSRF-Token'], 'tok-1');
        assert.equal(posts[0].init.headers['X-Requested-With'], 'jira-execution-planner');
        assert.equal(sent.filter(entry => entry.url.endsWith('/field')).length, 1);
    } finally {
        setActiveWorkContext(null);
        globalThis.fetch = savedFetch;
    }
});

test('the real transport sends zero POSTs when the Team switches inside one configuration during the CSRF await', async () => {
    loadedController = await loadController();
    const sent = [];
    const savedFetch = globalThis.fetch;
    const csrf = deferred();
    globalThis.fetch = async (url, init) => {
        sent.push({ url, init });
        if (url.endsWith('/api/auth/csrf')) { await csrf.promise; return new Response(JSON.stringify({ csrfToken: 't' }), { status: 200, headers: { 'Content-Type': 'application/json' } }); }
        if (url.includes('/editable-fields')) return new Response(JSON.stringify(spMetadata()), { status: 200, headers: { 'Content-Type': 'application/json' } });
        return new Response(JSON.stringify({ result: 'success', value: 3 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    let admitted = scopeA();
    try {
        const controller = loadedController.createEngIssueFieldEditController({
            backendUrl: '/root', getContextKey: () => 'k', getAdmittedScope: () => admitted, isAuthLocked: () => false,
            enqueueMutation: async (_keys, run) => run(),
        });
        await controller.openEditor({ issueKey: 'DEMO-1', field: 'storyPoints', host: 'my_team_attention', sourceSurface: 'my_team', scope: scopeA() });
        controller.setDraft('3');
        const saving = controller.submit(3);
        await tick();
        admitted = scopeA({ teamId: 'team-b', generation: 2 });
        csrf.resolve();
        assert.equal(await saving, null);
        assert.equal(sent.filter(entry => entry.url.endsWith('/field')).length, 0, 'zero POSTs through the real API');
        assert.equal(controller.getDraft(scopeA(), 'DEMO-1', 'storyPoints').text, '3');
    } finally {
        globalThis.fetch = savedFetch;
    }
});

test('test_late_401_after_dispatch_locks_the_document_and_replays_nothing', async () => {
    loadedController = await loadController();
    const h = scopedHarness({ deferPost: true });
    const saving = draftAndSubmit(h, 3);
    await tick();
    h.admitted = scopeA({ teamId: 'team-b', generation: 2 });
    h.postReplies[0].reject(authError());
    assert.equal(await saving, null);
    assert.equal(h.controller.getState().status, 'auth-required', 'a late 401 still locks, whatever the fence');
    assert.equal(h.record.auth, 1);
    await tick();
    assert.equal(h.record.posts.length, 1, 'nothing replays');
});

// (C) Sign-in after an interrupted write: no same-write reconciliation (spec section 7).
test('test_401_after_dispatch_records_no_unknown_submission_and_the_capsule_carries_no_field_edit', async () => {
    loadedController = await loadController();
    const h = scopedHarness({ deferPost: true });
    const saving = draftAndSubmit(h, 3);
    await tick();
    h.postReplies[0].reject(authError());
    await saving;
    assert.deepEqual(h.controller.getUnknownSubmissionKeys(), []);
    assert.equal(h.controller.getDraft(scopeA(), 'DEMO-1', 'storyPoints'), null, 'a dispatched write interrupted by 401 keeps no draft');
    assert.equal(h.controller.getState().activeEditor, null);
    const { writeAuthResumeState, AUTH_RESUME_STORAGE_KEY } = await import('../frontend/src/api/authResumeState.js');
    const store = new Map();
    const storage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value), removeItem: key => store.delete(key) };
    const snapshot = {
        version: 2, principal: { workspaceId: 'ws-1', viewConfigId: 'view-1' },
        view: { selectedView: 'eng', activeGroupId: '', selectedSprint: '', engMode: 'my-team', settingsOpen: false, settingsTab: 'teams' },
        planning: null,
    };
    assert.equal(writeAuthResumeState(storage, { ...snapshot, fieldEdit: { issueKey: 'DEMO-1', field: 'storyPoints', value: 3 } }, 1000), false, 'the closed schema refuses a field-edit record');
    assert.equal(writeAuthResumeState(storage, { ...snapshot, view: { ...snapshot.view, storyPointsDraft: '3' } }, 1000), false);
    assert.equal(writeAuthResumeState(storage, snapshot, 1000), true);
    const written = store.get(AUTH_RESUME_STORAGE_KEY);
    for (const forbidden of ['DEMO-1', 'storyPoints', 'cfg-a', 'dig-a', 'map-1', 'u-1', 'team-a']) assert.equal(written.includes(forbidden), false, forbidden);
});

test('a_different_principal_signing_in_sees_no_draft_of_the_previous_one', async () => {
    loadedController = await loadController();
    const h = scopedHarness();
    await h.open();
    h.controller.setDraft('3');
    const other = scopeA({ principal: 'acct-2' });
    h.admitted = other;
    await h.open(other);
    assert.equal(h.controller.getState().draft, null);
    assert.equal(h.controller.getDraft(other, 'DEMO-1', 'storyPoints'), null);
    assert.equal(h.controller.getDraft(scopeA(), 'DEMO-1', 'storyPoints').text, '3');
});

test('two Story Points drafts in one Team and one issue in two Teams never collide', async () => {
    loadedController = await loadController();
    const h = scopedHarness();
    await h.open(scopeA(), 'DEMO-1');
    h.controller.setDraft('1');
    await h.open(scopeA(), 'DEMO-2');
    h.controller.setDraft('2');
    await h.open(scopeA({ teamId: 'team-b' }), 'DEMO-1');
    h.controller.setDraft('5');
    assert.equal(h.controller.getDraft(scopeA(), 'DEMO-1', 'storyPoints').text, '1');
    assert.equal(h.controller.getDraft(scopeA(), 'DEMO-2', 'storyPoints').text, '2');
    assert.equal(h.controller.getDraft(scopeA({ teamId: 'team-b' }), 'DEMO-1', 'storyPoints').text, '5');
    assert.equal(h.controller.listDrafts().length, 3);
    assert.equal(new Set(h.controller.listDrafts().map(draft => draft.draftKey)).size, 3);
});

test('leaving My Team keeps the draft per scope', async () => {
    loadedController = await loadController();
    const h = scopedHarness();
    await h.open();
    h.controller.setDraft('3');
    h.controller.closeEditor('outside');
    h.controller.contextChanged(); // switching mode, Team or Sprint
    h.controller.contextChanged({ authChanged: true }); // the hook's context-key change (it also fires on a configuration change)
    await h.open();
    assert.equal(h.controller.getState().draft.text, '3');
    assert.equal(h.record.posts.length, 0);
});

test('manual Refresh with a dirty draft keeps the draft and its observed compare base', async () => {
    loadedController = await loadController();
    const h = scopedHarness({ metadataFor: count => (count === 1 ? spMetadata() : spMetadata({ currentValue: 5, baseUpdated: 'u-2' })) });
    await h.open();
    h.controller.setDraft('3');
    await h.open(); // the header Refresh re-reads the row
    assert.equal(h.controller.getState().metadata.currentValue, 5, 'the displayed value updates');
    assert.deepEqual(h.controller.getState().draft.base, { currentValue: null, baseUpdated: 'u-1', mappingRevision: 'map-1' });
    await h.controller.submit(3);
    assert.deepEqual(h.record.posts[0].payload, { field: 'storyPoints', value: 3, baseValue: null, baseUpdated: 'u-1', mappingRevision: 'map-1' },
        'a refresh never turns the draft into an overwrite: it is sent against the base it observed');
    assert.deepEqual(h.record.posts[0].stamp, { id: 'cfg-a', revision: 3, quarter: '2026Q4', digest: 'dig-a' });
});

test('manual Refresh with a stale draft keeps the conflict and sends nothing until a deliberate action', async () => {
    loadedController = await loadController();
    let posts = 0;
    const controller = loadedController.createEngIssueFieldEditController({
        backendUrl: '/root', getContextKey: () => 'k', getAdmittedScope: () => scopeA(), isAuthLocked: () => false,
        enqueueMutation: async (_keys, run) => run(),
        fetchEditableField: async () => spMetadata({ currentValue: 5, baseUpdated: 'u-2' }),
        updateField: async (_url, _key, _payload, options) => {
            if (!options.shouldSend()) return { sent: false, result: 'not_sent' };
            posts += 1;
            throw fieldError('stale_issue', { currentValue: 5, baseUpdated: 'u-2', mappingRevision: 'map-1' });
        },
    });
    await controller.openEditor({ issueKey: 'DEMO-1', field: 'storyPoints', host: 'my_team_attention', sourceSurface: 'my_team', scope: scopeA() });
    controller.setDraft('3');
    await controller.submit(3);
    assert.equal(controller.getState().status, 'conflict');
    await controller.openEditor({ issueKey: 'DEMO-1', field: 'storyPoints', host: 'my_team_attention', sourceSurface: 'my_team', scope: scopeA() });
    assert.equal(controller.getState().status, 'conflict', 'a refresh does not clear the conflict');
    assert.equal(controller.getState().draft.text, '3');
    assert.equal(await controller.submit(3), null);
    assert.equal(posts, 1, 'no overwrite after the refresh');
});

test('stale 409 with no details: Retry needs a Reload, which re-reads through the metadata GET and adopts the base', async () => {
    loadedController = await loadController();
    const replies = [fieldError('stale_issue'), { issueKey: 'DEMO-1', field: 'storyPoints', result: 'success', value: 3, updated: 'u-9' }];
    const posts = [];
    const reads = [];
    const controller = loadedController.createEngIssueFieldEditController({
        backendUrl: '/root', getContextKey: () => 'k', getAdmittedScope: () => scopeA(), isAuthLocked: () => false,
        enqueueMutation: async (_keys, run) => run(),
        fetchEditableField: async (_url, _key, _field, options) => {
            reads.push(options);
            return reads.length === 1 ? spMetadata() : spMetadata({ currentValue: 2, baseUpdated: 'u-3' });
        },
        updateField: async (_url, _key, payload, options) => {
            if (!options.shouldSend()) return { sent: false, result: 'not_sent' };
            posts.push(payload);
            const reply = replies.shift();
            if (reply instanceof Error) throw reply;
            return reply;
        },
    });
    await controller.openEditor({ issueKey: 'DEMO-1', field: 'storyPoints', host: 'my_team_attention', sourceSurface: 'my_team', scope: scopeA() });
    controller.setDraft('3');
    await controller.submit(3);
    assert.equal(controller.getState().status, 'conflict');
    assert.equal(controller.getState().draft.conflict, null, 'the bare 409 carries no current value');
    assert.equal(await controller.retryDraft(), null, 'Retry without a confirmed base sends nothing');
    assert.equal(posts.length, 1);
    await controller.reload();
    assert.equal(reads.length, 2, 'Reload re-reads through the metadata GET');
    assert.deepEqual(reads[1].stamp, { id: 'cfg-a', revision: 3, quarter: '2026Q4', digest: 'dig-a' }, 'with the frozen stamp');
    assert.deepEqual(controller.getState().draft.base, { currentValue: 2, baseUpdated: 'u-3', mappingRevision: 'map-1' });
    assert.equal(controller.getState().draft.text, '3', 'the typed value survives the Reload');
    await controller.retryDraft();
    assert.deepEqual(posts[1], { field: 'storyPoints', value: 3, baseValue: 2, baseUpdated: 'u-3', mappingRevision: 'map-1' });
    assert.equal(controller.getState().draft, null);
});

test('stale 409 with details: Retry sends against the newly confirmed base; Discard drops the draft', async () => {
    loadedController = await loadController();
    const posts = [];
    let reply = () => { throw fieldError('stale_issue', { issueKey: 'DEMO-1', field: 'storyPoints', currentValue: 5, baseUpdated: 'u-2', mappingRevision: 'map-1' }); };
    const controller = loadedController.createEngIssueFieldEditController({
        backendUrl: '/root', getContextKey: () => 'k', getAdmittedScope: () => scopeA(), isAuthLocked: () => false,
        enqueueMutation: async (_keys, run) => run(),
        fetchEditableField: async () => spMetadata(),
        updateField: async (_url, _key, payload, options) => {
            if (!options.shouldSend()) return { sent: false, result: 'not_sent' };
            posts.push(payload);
            return reply();
        },
    });
    const open = () => controller.openEditor({ issueKey: 'DEMO-1', field: 'storyPoints', host: 'my_team_attention', sourceSurface: 'my_team', scope: scopeA() });
    await open();
    controller.setDraft('3');
    await controller.submit(3);
    assert.deepEqual(controller.getState().draft.conflict, { currentValue: 5, baseUpdated: 'u-2', mappingRevision: 'map-1' });
    reply = () => ({ result: 'success', value: 3 });
    await controller.retryDraft();
    assert.deepEqual(posts[1], { field: 'storyPoints', value: 3, baseValue: 5, baseUpdated: 'u-2', mappingRevision: 'map-1' });

    reply = () => { throw fieldError('stale_issue', { currentValue: 6, baseUpdated: 'u-4', mappingRevision: 'map-1' }); };
    await open();
    controller.setDraft('7');
    await controller.submit(7);
    assert.equal(controller.discardDraft(), true);
    assert.equal(controller.getDraft(scopeA(), 'DEMO-1', 'storyPoints'), null);
    assert.equal(controller.getState().draft, null);
    assert.equal(posts.length, 3);
});

test('Check Jira within one page lifetime after a 503 reads with the frozen stamp and never retries on its own', async () => {
    loadedController = await loadController();
    const h = scopedHarness({ deferPost: true, metadataFor: count => (count === 1 ? spMetadata() : spMetadata({ currentValue: 3, baseUpdated: 'u-9' })) });
    const saving = draftAndSubmit(h, 3);
    await tick();
    h.postReplies[0].reject(fieldError('write_outcome_unknown', { status: 503, issueKey: 'DEMO-1', field: 'storyPoints' }));
    await saving;
    assert.equal(h.controller.getState().status, 'unknown');
    assert.equal(h.controller.getState().draft.status, 'unknown');
    assert.deepEqual(h.controller.getUnknownSubmissionKeys(), [loadedController.myTeamDraftKey(scopeA(), 'DEMO-1', 'storyPoints')]);
    assert.equal(await h.controller.submit(3), null, 'no new write while the outcome is unknown');
    await tick();
    assert.equal(h.record.posts.length, 1, 'no automatic retry');
    await h.controller.checkJira();
    assert.deepEqual(h.record.reads.at(-1).options.stamp, { id: 'cfg-a', revision: 3, quarter: '2026Q4', digest: 'dig-a' }, 'Check Jira is a frozen-stamp read');
    assert.equal(h.controller.getState().outcome.status, 'observed');
    assert.equal(h.controller.getState().draft, null, 'Jira holds the typed value: the draft is settled');
    assert.equal(h.record.posts.length, 1);
});

test('429 names the wait and retries only on a deliberate click', async () => {
    loadedController = await loadController();
    const h = scopedHarness({ deferPost: true });
    const saving = draftAndSubmit(h, 3);
    await tick();
    h.postReplies[0].reject(fieldError('jira_rate_limited', { status: 429, retryAfterSeconds: 5 }));
    await saving;
    assert.equal(h.controller.getState().errorCode, 'jira_rate_limited');
    assert.equal(h.controller.getState().retryAfterSeconds, 5);
    assert.equal(h.controller.getState().draft.status, 'failed');
    assert.equal(h.controller.getState().draft.text, '3', 'the typed value is kept');
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(h.record.posts.length, 1, 'no automatic retry');
    const retrying = h.controller.retryDraft();
    await tick();
    assert.equal(h.record.posts.length, 2, 'one deliberate retry');
    h.postReplies[1].resolve({ result: 'success', value: 3 });
    await retrying;
    assert.equal(h.controller.getState().status, 'confirmed');
});

// #311 Task 6 Step 0: the recorded bodies of the editable-fields GET and the field POST, from code and existing tests only
// (no live Jira, no server). Sources: backend/routes/eng_routes.py (get_editable_issue_field, _ISSUE_FIELD_ERROR_DETAIL_KEYS,
// _issue_field_service_error_response), backend/services/work_write_scope.py (QUERY_STAMP_KEYS, stamp_from_args,
// split_body_stamp, resolve_scope), backend/services/jira_issue_field_edits.py (_validate_number_baseline,
// _validate_mutation_payload, the Jira 403/404 -> issue_not_found mapping) and tests/test_jira_issue_field_routes.py.
const RECORDED = Object.freeze({
    metadataQueryNames: ['field', 'configurationId', 'configurationRevision', 'quarter', 'configurationDigest'],
    metadataHeaders: { 'X-Requested-With': 'jira-execution-planner' },
    metadataWithoutRequestedWith: { status: 403, body: { error: 'csrf_required', message: 'OAuth metadata requests require X-Requested-With: jira-execution-planner' } },
    metadataUnknownQueryName: { status: 400, body: { error: 'invalid_field' } },
    editable: { status: 200, body: { issueKey: 'DEMO-1', field: 'storyPoints', editable: true, reason: null, currentValue: null, baseUpdated: 'u-1', mappingRevision: 'map-1', me: null } },
    notEditable: [
        { status: 200, body: { issueKey: 'DEMO-1', field: 'storyPoints', editable: false, reason: 'field_mapping_missing', currentValue: null, baseUpdated: null, mappingRevision: null, me: null } },
        { status: 200, body: { issueKey: 'DEMO-1', field: 'storyPoints', editable: false, reason: 'issue_type_not_supported', currentValue: 2, baseUpdated: 'u-1', mappingRevision: 'map-1', me: null } },
        { status: 200, body: { issueKey: 'DEMO-1', field: 'storyPoints', editable: false, reason: 'field_not_editable', currentValue: 2, baseUpdated: 'u-1', mappingRevision: 'map-1', me: null } },
    ],
    postBodyKeys: ['field', 'value', 'baseValue', 'baseUpdated', 'mappingRevision'],
    postStampKeys: ['id', 'revision', 'quarter', 'digest'],
    postSuccess: { status: 200, body: { issueKey: 'DEMO-1', field: 'storyPoints', result: 'success', value: 3, updated: 'u-9' } },
    staleWithDetails: { status: 409, body: { error: 'stale_issue', issueKey: 'DEMO-1', field: 'storyPoints', currentValue: 5, baseUpdated: 'u-2', mappingRevision: 'map-1' } },
    staleBare: { status: 409, body: { error: 'stale_issue' } },
    unknownOutcome: { status: 503, body: { error: 'write_outcome_unknown', issueKey: 'DEMO-1', field: 'storyPoints' } },
    rateLimited: { status: 429, body: { error: 'jira_rate_limited', retryAfterSeconds: 5 } },
    // An unreadable issue: Jira's 403 and 404 both become the app's 404 `issue_not_found`; the app body is `{error}` only.
    unreadable: { status: 404, body: { error: 'issue_not_found' } },
    editForbidden: { status: 403, body: { error: 'jira_edit_forbidden' } },
    // `baseValue` for a blank Story Points value: only JSON null; 0 is a value, '' / false / strings are 400 invalid_value.
    blankBaseAccepted: [null],
    blankBaseRejected: ['', false, 'null'],
});

test('Step 0 recorder: the editable-fields GET and field POST bodies match the backend code', async () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
    const routes = read('backend/routes/eng_routes.py');
    const scope = read('backend/services/work_write_scope.py');
    const service = read('backend/services/jira_issue_field_edits.py');
    // Query names: `field` plus the four flat stamp names (digest optional on the GET).
    assert.match(scope, /QUERY_STAMP_KEYS = \('configurationId', 'configurationRevision', 'quarter', 'configurationDigest'\)/);
    assert.deepEqual(RECORDED.metadataQueryNames.slice(1), ['configurationId', 'configurationRevision', 'quarter', 'configurationDigest']);
    assert.match(routes, /set\(request\.args\) - \{'field'\} - set\(work_write_scope\.QUERY_STAMP_KEYS\) or 'field' not in request\.args:\s*\n\s*return jsonify\(\{'error': 'invalid_field'\}\), 400/);
    assert.match(routes, /request\.headers\.get\('X-Requested-With'\) != 'jira-execution-planner'[\s\S]{0,160}'error': 'csrf_required'[\s\S]{0,140}\}\), 403/);
    assert.match(routes, /_write_scope_or_failure\(auth_context, raw_stamp, digest_required=False\)/, 'GET digest is optional');
    // No stamp names at all: `stamp_from_args` returns None; unpromoted keeps the flat path, promoted refuses `configuration_required`.
    assert.match(scope, /if not any\(name in args for name in QUERY_STAMP_KEYS\):\s*\n\s*return None/);
    assert.match(scope, /if stamp is None:\s*\n\s*raise ws\.WorkConfigError\('configuration_required'\)/);
    // POST: the nested `configuration` is split off before validation; the exact five keys remain; the digest is required.
    assert.match(scope, /stamp = body\.pop\('configuration'\)/);
    assert.match(service, /"field", "value", "baseValue", "baseUpdated", "mappingRevision",/);
    // Error detail keys: stale_issue (all optional), write_outcome_unknown, jira_rate_limited; every other code is `{error}` only.
    assert.match(routes, /'stale_issue': frozenset\(\{\s*'issueKey', 'field', 'currentValue', 'baseUpdated', 'mappingRevision',\s*\}\)/);
    assert.match(routes, /'write_outcome_unknown': frozenset\(\{'issueKey', 'field'\}\)/);
    assert.match(routes, /'jira_rate_limited': frozenset\(\{'retryAfterSeconds'\}\)/);
    assert.match(routes, /payload = \{'error': error\.code\}\s*\n\s*allowed = _ISSUE_FIELD_ERROR_DETAIL_KEYS\.get\(error\.code, \(\)\)\s*\n\s*for key in allowed:\s*\n\s*if key in error\.details:/, 'details are added only when present: a bare stale_issue is possible');
    // Blank compare base: None passes, bool and non-numbers are invalid_value.
    assert.match(service, /def _validate_number_baseline\(value\):\s*\n\s*if value is None:\s*\n\s*return None\s*\n\s*if isinstance\(value, bool\) or not isinstance\(value, \(int, float\)\):\s*\n\s*raise FieldEditInputError\("invalid_value"\)/);
    // Noneditable 200s (`load_editable_field`): only a missing mapping sends null values; the other two carry the issue's
    // value, updated time and the mapping revision (`_metadata_payload` passes `revision`).
    assert.match(service, /current_value=None, updated=None, revision=None,\s*\n\s*editable=False, reason="field_mapping_missing"/);
    for (const reason of ['issue_type_not_supported', 'field_not_editable']) {
        assert.match(service, new RegExp(`updated=snapshot\\["updated"\\], revision=revision,\\s*\\n\\s*editable=False, reason="${reason}"`));
    }
    assert.match(service, /"mappingRevision": revision,/);
    assert.match(routes, /'error': 'csrf_required',\s*\n?\s*'message': 'OAuth metadata requests require X-Requested-With: jira-execution-planner'/);
    // Unreadable issue: Jira 403 and 404 both map to the app's 404 issue_not_found.
    assert.match(service, /if response\.status_code in \(403, 404\):\s*\n\s*raise FieldEditServiceError\("issue_not_found", 404\)/);
    assert.match(service, /if status == 403:\s*\n\s*raise FieldEditServiceError\("jira_edit_forbidden", 403\)/);

    // The client sends no stamp names with no active configuration (an unpromoted workspace).
    const { stampWriteParams, stampWriteBody } = await import('../frontend/src/workStructure/requestContext.js');
    assert.equal(stampWriteParams(new URLSearchParams({ field: 'storyPoints' })).toString(), 'field=storyPoints');
    assert.equal('configuration' in stampWriteBody({ field: 'storyPoints' }), false);
    const explicitBody = stampWriteBody({ field: 'storyPoints' }, { id: 'cfg-a', revision: 3, quarter: '2026Q4', digest: null });
    assert.deepEqual(Object.keys(explicitBody.configuration), RECORDED.postStampKeys, 'the nested stamp always carries all four keys');
});

test('Step 0 recorder: the client parses every recorded body and the controller maps each to its state', async () => {
    loadedController = await loadController();
    const savedFetch = globalThis.fetch;
    const replies = [];
    globalThis.fetch = async (url) => {
        if (url.endsWith('/api/auth/csrf')) return new Response(JSON.stringify({ csrfToken: 't' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        const { status, body } = replies.shift();
        return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    };
    try {
        const { updateIssueField, fetchEditableIssueField } = await import('../frontend/src/api/jiraIssueApi.js');
        const payload = { field: 'storyPoints', value: 3, baseValue: null, baseUpdated: 'u-1', mappingRevision: 'map-1' };
        replies.push(RECORDED.postSuccess);
        assert.deepEqual(await updateIssueField('/root', 'DEMO-1', payload), RECORDED.postSuccess.body);
        replies.push(RECORDED.staleWithDetails);
        await assert.rejects(updateIssueField('/root', 'DEMO-1', payload), error => error.code === 'stale_issue' && error.currentValue === 5
            && error.baseUpdated === 'u-2' && error.mappingRevision === 'map-1');
        replies.push(RECORDED.staleBare);
        await assert.rejects(updateIssueField('/root', 'DEMO-1', payload), error => error.code === 'stale_issue' && error.status === 409
            && !Object.prototype.hasOwnProperty.call(error, 'currentValue'));
        replies.push(RECORDED.unknownOutcome);
        await assert.rejects(updateIssueField('/root', 'DEMO-1', payload), error => error.code === 'write_outcome_unknown' && error.status === 503);
        replies.push(RECORDED.rateLimited);
        await assert.rejects(updateIssueField('/root', 'DEMO-1', payload), error => error.code === 'jira_rate_limited' && error.retryAfterSeconds === 5);
        replies.push(RECORDED.unreadable);
        await assert.rejects(fetchEditableIssueField('/root', 'DEMO-1', 'storyPoints'), error => error.code === 'issue_not_found' && error.status === 404);
        for (const notEditable of RECORDED.notEditable) {
            replies.push(notEditable);
            assert.deepEqual(await fetchEditableIssueField('/root', 'DEMO-1', 'storyPoints'), notEditable.body);
        }
    } finally {
        globalThis.fetch = savedFetch;
    }
    // A noneditable 200 opens the scoped editor as rejected with the server's reason, never as a failure to read.
    for (const notEditable of RECORDED.notEditable) {
        const h = scopedHarness({ metadataFor: () => notEditable.body });
        await h.open();
        assert.equal(h.controller.getState().status, 'rejected');
        assert.equal(h.controller.getState().errorCode, notEditable.body.reason);
        assert.equal(h.controller.setDraft('3'), null, 'no draft on a field Jira will not take');
    }
});

// Fix round 1 (review I-1, I-2, M-1, M-2, M-4, M-5): an unknown outcome is keyed by its own frozen scope, so a
// work-context change that is not a sign-in never strands it; only a real principal change drops it, and then the draft
// is demoted to a conflict that Reload or Discard resolves.
const unknownCheckRead = () => spMetadata({ currentValue: 3, baseUpdated: 'u-9' });

for (const [name, move] of [
    ['a Team switch', h => { h.admitted = scopeA({ teamId: 'team-b', generation: 2 }); }],
    ['a Sprint switch to another configuration', h => {
        h.admitted = scopeA({ sprintValue: '2027Q1', sprintId: '42', configuration: CFG_B, generation: 2 });
        h.globalKey = 'atlassian_oauth|https://jira.example.test|1|cfg-b';
    }],
]) {
    test(`an unknown draft survives ${name} and Check Jira settles it with the frozen stamp`, async () => {
        loadedController = await loadController();
        const h = scopedHarness({ metadataFor: n => (n >= 3 ? unknownCheckRead() : spMetadata()) });
        await h.open();
        h.controller.setDraft('3');
        assert.equal(await submitWith(h, fieldError('write_outcome_unknown', { status: 503 })), null);
        const key = loadedController.myTeamDraftKey(scopeA(), 'DEMO-1', 'storyPoints');
        assert.equal(h.controller.getDraft(scopeA(), 'DEMO-1', 'storyPoints').status, 'unknown');
        move(h);
        h.controller.contextChanged({ authChanged: true }); // what the dashboard hook sends for every context-key change
        assert.deepEqual(h.controller.getUnknownSubmissionKeys(), [key], 'the unknown submission survives a non-auth change');
        h.admitted = scopeA({ generation: 3 });
        await h.open(h.admitted);
        assert.equal(h.controller.getState().status, 'unknown');
        assert.equal(h.controller.discardDraft(), false, 'an unknown backed by its submission is settled by Check Jira, not dropped blind');
        const observed = await h.controller.checkJira();
        assert.equal(observed?.currentValue, 3);
        assert.deepEqual(h.record.reads.at(-1).options.stamp, { id: 'cfg-a', revision: 3, quarter: '2026Q4', digest: 'dig-a' });
        assert.equal(h.controller.getDraft(scopeA(), 'DEMO-1', 'storyPoints'), null, 'Jira holds the typed value: the draft settles');
        assert.deepEqual(h.controller.getUnknownSubmissionKeys(), []);
        assert.equal(h.record.posts.length, 1, 'never retried on its own');
    });
}

// Submits through a POST that fails with `error` after it was sent (the dispatch boundary was crossed).
async function submitWith(h, error, beforeReply = () => {}) {
    const reply = deferred();
    h.post = async (_url, issueKey, payload, options) => {
        if (options?.shouldSend && !options.shouldSend()) return { sent: false, result: 'not_sent' };
        h.record.posts.push({ issueKey, payload, stamp: options?.stamp });
        return reply.promise;
    };
    const saving = h.controller.submit(3);
    await tick();
    beforeReply(h);
    reply.reject(error);
    return saving;
}

test('a late unknown outcome after the global context moved registers its submission, and Check Jira settles it', async () => {
    loadedController = await loadController();
    const h = scopedHarness({ metadataFor: n => (n >= 2 ? unknownCheckRead() : spMetadata()) });
    await h.open();
    h.controller.setDraft('3');
    const result = await submitWith(h, fieldError('write_outcome_unknown', { status: 503 }), harness => {
        harness.admitted = scopeA({ sprintValue: '2027Q1', sprintId: '42', configuration: CFG_B, generation: 2 });
        harness.globalKey = 'atlassian_oauth|https://jira.example.test|1|cfg-b';
    });
    assert.equal(result, null);
    const key = loadedController.myTeamDraftKey(scopeA(), 'DEMO-1', 'storyPoints');
    assert.equal(h.controller.getDraft(scopeA(), 'DEMO-1', 'storyPoints').status, 'unknown');
    assert.deepEqual(h.controller.getUnknownSubmissionKeys(), [key], 'the late unknown is registered, not stranded');
    h.admitted = scopeA({ generation: 3 });
    await h.open(h.admitted);
    assert.equal((await h.controller.checkJira())?.currentValue, 3);
    assert.equal(h.controller.getDraft(scopeA(), 'DEMO-1', 'storyPoints'), null);
});

test('a late definite rejection after the global context moved rolls back its own optimistic value', async () => {
    loadedController = await loadController();
    const h = scopedHarness();
    await h.open();
    h.controller.setDraft('3');
    await submitWith(h, fieldError('jira_field_rejected'), harness => {
        harness.globalKey = 'atlassian_oauth|https://jira.example.test|1|cfg-b';
    });
    assert.deepEqual(h.record.reverts.map(edit => [edit.issueKey, edit.value]), [['DEMO-1', null]]);
    assert.equal(h.controller.getDraft(scopeA(), 'DEMO-1', 'storyPoints').status, 'failed', 'the draft keeps the error');
});

test('a late 401 after the global context moved still locks the document and keeps no draft', async () => {
    loadedController = await loadController();
    const h = scopedHarness();
    await h.open();
    h.controller.setDraft('3');
    await submitWith(h, authError(), harness => { harness.globalKey = 'atlassian_oauth|https://jira.example.test|2|cfg-a'; });
    assert.equal(h.controller.getState().status, 'auth-required');
    assert.equal(h.record.auth, 1);
    assert.equal(h.controller.getDraft(scopeA(), 'DEMO-1', 'storyPoints'), null);
});

for (const [name, change] of [
    ['an explicit principal change', h => h.controller.contextChanged({ authChanged: true, principalChanged: true })],
    ['an admitted scope naming another principal', h => {
        h.admitted = scopeA({ principal: 'acct-2', generation: 2 });
        h.controller.contextChanged({ authChanged: true });
    }],
]) {
    test(`after ${name} the unknown submission is dropped and its draft stays discardable`, async () => {
        loadedController = await loadController();
        const h = scopedHarness();
        await h.open();
        h.controller.setDraft('3');
        await submitWith(h, fieldError('write_outcome_unknown', { status: 503 }));
        change(h);
        assert.deepEqual(h.controller.getUnknownSubmissionKeys(), [], 'no reconciliation after sign-in');
        const draft = h.controller.getDraft(scopeA(), 'DEMO-1', 'storyPoints');
        assert.equal(draft.status, 'conflict', 'demoted: only Reload or Discard proceed');
        assert.equal(draft.conflict, null);
        h.admitted = scopeA({ generation: 3 });
        await h.open(scopeA({ generation: 3 }));
        assert.equal(h.controller.discardDraft(), true);
        assert.equal(h.controller.getDraft(scopeA(), 'DEMO-1', 'storyPoints'), null);
    });
}

test('an unknown draft with no submission behind it is still discardable', async () => {
    loadedController = await loadController();
    const h = scopedHarness();
    await h.open();
    h.controller.setDraft('3');
    await submitWith(h, fieldError('write_outcome_unknown', { status: 503 }));
    h.controller.contextChanged({ authChanged: true, principalChanged: true });
    await h.open(scopeA({ generation: 2 }));
    assert.notEqual(h.controller.getDraft(scopeA(), 'DEMO-1', 'storyPoints').status, 'saving');
    assert.equal(h.controller.discardDraft(), true);
});

test('unscoped (Planning, Board) unknown submissions are still cleared by every context change', async () => {
    loadedController = await loadController();
    const h = scopedHarness();
    await h.controller.openEditor({ issueKey: 'DEMO-2', field: 'storyPoints', sourceSurface: 'planning' });
    await submitWith(h, fieldError('write_outcome_unknown', { status: 503 }));
    assert.equal(h.controller.getUnknownSubmissionKeys().length, 1);
    h.controller.contextChanged({ authChanged: true });
    assert.deepEqual(h.controller.getUnknownSubmissionKeys(), []);
});

test('Retry after a failure sends the value the user typed since (M-1)', async () => {
    loadedController = await loadController();
    const h = scopedHarness();
    await h.open();
    h.controller.setDraft('3');
    await submitWith(h, fieldError('jira_field_rejected'));
    h.controller.setDraft('5');
    h.post = async (_u, issueKey, payload, options) => {
        if (options?.shouldSend && !options.shouldSend()) return { sent: false, result: 'not_sent' };
        h.record.posts.push({ issueKey, payload });
        return { issueKey, field: 'storyPoints', result: 'success', value: payload.value, updated: 'u-9' };
    };
    await h.controller.retryDraft(5);
    assert.equal(h.record.posts.at(-1).payload.value, 5);
});

test('a stale 409 with a current value but no baseUpdated or mappingRevision keeps the draft base for those (M-2)', async () => {
    loadedController = await loadController();
    const h = scopedHarness();
    await h.open();
    h.controller.setDraft('3');
    await submitWith(h, fieldError('stale_issue', { status: 409, currentValue: 5 }));
    const draft = h.controller.getDraft(scopeA(), 'DEMO-1', 'storyPoints');
    assert.deepEqual(draft.conflict, { currentValue: 5, baseUpdated: 'u-1', mappingRevision: 'map-1' });
});

test('listDrafts(principal) lists only that principal\'s drafts (M-5)', async () => {
    loadedController = await loadController();
    const h = scopedHarness();
    await h.open();
    h.controller.setDraft('3');
    await h.open(scopeA({ principal: 'acct-2' }));
    h.controller.setDraft('4');
    assert.deepEqual(h.controller.listDrafts('acct-1').map(draft => draft.text), ['3']);
    assert.equal(h.controller.listDrafts().length, 2);
});

// DONE-my-team-edit-actions Task 1: a submit belongs to the editor that opened it.
test('submit with a stale editorId sends nothing and leaves the newer editor open', async () => {
    const { createEngIssueFieldEditController } = await loadController();
    const sent = [];
    const controller = createEngIssueFieldEditController({
        backendUrl: '/root', issueEditState: { beginMutation: () => ({}), confirmMutation: () => true, markUnknown() {} },
        getContextKey: () => 'site-a|auth-1|scope-a',
        fetchEditableField: async (_url, key) => metadata({ issueKey: key }),
        searchUsers: async () => ({ options: [] }),
        updateField: async (...args) => { sent.push(args[1]); return { result: 'success', value: { accountId: 'new' }, mappingRevision: 'map-1' }; },
        enqueueMutation: async (_keys, run) => run(),
    });
    await controller.openEditor({ issueKey: 'DEMO-1', field: 'assignee' });
    const first = controller.getState().activeEditor.id;
    await controller.openEditor({ issueKey: 'DEMO-2', field: 'assignee' });
    const second = controller.getState().activeEditor.id;
    assert.notEqual(first, second);
    assert.equal(await controller.submit({ accountId: 'new' }, { editorId: first }), null);
    assert.deepEqual(sent, []);
    assert.equal(controller.getState().activeEditor.id, second, 'the newer editor stays open');
    assert.ok(await controller.submit({ accountId: 'new' }, { editorId: second }));
    assert.deepEqual(sent, ['DEMO-2']);
});

test('staleAckAction: only a Story Points acknowledgement patches, and never the cohort', async () => {
    const { staleAckAction } = await loadUtils();
    assert.deepEqual(staleAckAction({ issueKey: 'DEMO-1', field: 'assignee', value: { accountId: 'x' } }), { kind: 'none' });
    assert.deepEqual(staleAckAction({ issueKey: 'DEMO-1', field: 'team', value: { id: 't' } }), { kind: 'none' });
    assert.deepEqual(staleAckAction(null), { kind: 'none' });
    assert.deepEqual(staleAckAction({ issueKey: 'DEMO-1', field: 'storyPoints', value: 5 }), { kind: 'patch', issueKey: 'DEMO-1', jiraField: 'customfield_10004', value: 5, cohort: false });
});

test('a late assignee acknowledgement after a Team switch reaches the host as no patch; a Story Points one as an own-key patch', async () => {
    loadedController = await loadController();
    for (const [field, value, expected] of [
        ['assignee', { accountId: 'new', displayName: 'New' }, { kind: 'none' }],
        ['storyPoints', 3, { kind: 'patch', issueKey: 'DEMO-1', jiraField: 'customfield_10004', value: 3, cohort: false }],
    ]) {
        const h = scopedHarness({ deferPost: true, metadataFor: () => spMetadata({ field, currentValue: field === 'assignee' ? { accountId: 'old' } : null }) });
        await h.controller.openEditor({ issueKey: 'DEMO-1', field, host: 'my_team_people', sourceSurface: 'my_team', issueKind: 'epic', scope: h.admitted });
        h.controller.setDraft?.(field === 'storyPoints' ? '3' : '');
        const saving = h.controller.submit(value);
        await tick();
        assert.equal(h.record.posts.length, 1, field);
        h.admitted = scopeA({ teamId: 'team-b', generation: 2 }); // the Team switches after dispatch
        h.postReplies[0].resolve({ issueKey: 'DEMO-1', field, result: 'success', value, updated: 'u-9' });
        assert.equal(await saving, null);
        assert.deepEqual(h.record.staleActions, [expected], field);
        assert.equal(h.record.confirms.length, 0, `${field}: never applied to the current Team`);
    }
});

test('dashboard patches a late acknowledgement only from the action it is given', () => {
    const source = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'frontend/src/dashboard.jsx'), 'utf8');
    assert.match(source, /onScopeStale: \(scope, action\) => \{ if \(action\?\.kind === 'patch'\) applyLocalEngIssueField\(action\.issueKey, action\.jiraField, action\.value, \{ cohort: action\.cohort \}\); markMyTeamCohortStale\(scope\); \}/);
    assert.doesNotMatch(source, /applyLocalEngIssueField\(ack\.issueKey, 'customfield_10004', ack\.value/);
});

const inlinePerson = (id, name = id) => ({ accountId: id, displayName: name });
const inlineDescriptor = (key = 'DEMO-1', currentValue = inlinePerson('old')) => ({
    issueKey: key, currentValue, host: 'planning', issueKind: 'story', role: 'child', sourceSurface: 'planning',
});

async function inlineHarness(options = {}) {
    const { createEngIssueFieldEditController } = await loadController();
    const posts = [], results = [], confirmed = [], observed = [], stale = [];
    const controller = createEngIssueFieldEditController({
        debounceMs: 0, isAuthLocked: () => false,
        getAssigneePeople: () => ({ productTasks: [
            inlinePerson('ignored'), { synthetic: true, assignee: inlinePerson('fake') },
            { fields: { assignee: { ...inlinePerson('gone'), active: false } } },
            { fields: { assignee: { ...inlinePerson('new', 'New owner'), emailAddress: 'secret' } } },
            { fields: { assignee: inlinePerson('me', 'Local alias') } },
        ] }),
        fetchEditableField: async (_, issueKey) => metadata({ issueKey }),
        enqueueMutation: async (_, run) => run(),
        updateField: async (_, issueKey, payload, { shouldSend }) => {
            if (!shouldSend()) return { result: 'not_sent' };
            posts.push({ issueKey, payload });
            return { issueKey, field: payload.field, result: 'success', value: payload.value };
        },
        onAction: (action, editor, result) => { if (action === 'result') results.push([editor.issueKey, result]); },
        onConfirm: edit => confirmed.push(edit), onAssigneeObserved: edit => observed.push(edit), onAssigneeStale: edit => stale.push(edit),
        ...options,
    });
    const props = (...args) => controller.assigneeProps(inlineDescriptor(...args));
    return { controller, props, posts, results, confirmed, observed, stale };
}

test('ordinary Assignee detaches the first GET and binds each choice to its own host and issue', async () => {
    const wait = deferred();
    const { controller, props, posts, results } = await inlineHarness({
        fetchEditableField: async (_, issueKey) => issueKey === 'DEMO-1' ? wait.promise : metadata({ issueKey }),
    });
    const initial = props().onOpen();
    assert.deepEqual(props().suggestions.map(p => p.accountId), ['new', 'me']);
    assert.equal(props().suggestions[0].emailAddress, undefined);
    const first = props();
    const person = inlinePerson('new');
    const saving = first.onSelect(person);
    person.accountId = 'changed-after-selection';
    assert.equal(props().operation.phase, 'validating');
    assert.equal(props().isOpen, false);
    await props('DEMO-2').onOpen();
    assert.equal(await first.onSelect(person), null);
    first.onClose('outside');
    assert.ok(props('DEMO-2').isOpen);
    assert.equal(controller.assigneeProps({ ...inlineDescriptor('DEMO-2'), host: 'panel' }).isOpen, false);
    await props('DEMO-2').onSelect(inlinePerson('other'));
    assert.equal(posts.length, 1);
    await props('DEMO-3').onOpen();
    wait.resolve(metadata());
    await Promise.all([saving, initial]);
    assert.deepEqual(posts.map(p => [p.issueKey, p.payload.value.accountId]), [['DEMO-2', 'other'], ['DEMO-1', 'new']]);
    assert.deepEqual(results, [['DEMO-2', 'success'], ['DEMO-1', 'success']]);
    assert.equal(props().operation, null);
    assert.equal(props('DEMO-3').isOpen, true);
});

test('early Assignee validation rejects denial, ambiguous base, stale identity and invalid metadata without sending', async () => {
    for (const [overrides, current, expected, reads] of [
        [{ me: { ...inlinePerson('new'), eligibility: 'ineligible' } }, inlinePerson('old'), 'failure', 0],
        [{}, { displayName: 'Old' }, 'conflict', 1],
        [{ currentValue: null }, inlinePerson('old'), 'conflict', 1],
        [{ currentValue: inlinePerson('new') }, inlinePerson('old'), 'unchanged', 1],
        [{ currentValue: undefined }, null, 'failure', 0],
        [{ mappingRevision: '' }, null, 'failure', 0],
        [{ issueKey: 'OTHER-9' }, null, 'failure', 0],
        [{ editable: false }, null, 'failure', 0],
    ]) {
        const { props, posts, results, observed } = await inlineHarness({ fetchEditableField: async () => metadata(overrides) });
        props('DEMO-1', current).onOpen();
        await props().onSelect(inlinePerson('new'));
        assert.equal(posts.length, 0);
        assert.equal(observed.length, reads);
        assert.deepEqual(results, [['DEMO-1', expected]]);
    }
    const { props, posts } = await inlineHarness({ fetchEditableField: async () => metadata({ currentValue: null }) });
    await props('DEMO-1', null).onOpen();
    await props().onSelect(inlinePerson('new'));
    assert.equal(posts[0].payload.baseValue, null);
});

test('Assignee search waits for editable metadata, merges Me by id and keeps independent issue/query results', async () => {
    const wait = deferred(), calls = [];
    const { props, controller } = await inlineHarness({
        fetchEditableField: async (_, key) => key === 'DEMO-1' ? wait.promise : metadata({ issueKey: key }),
        searchUsers: async (_, issueKey, { query, field }) => {
            calls.push(query);
            return { issueKey, field, options: [inlinePerson('id-' + query, query)] };
        },
    });
    props().onOpen();
    await controller.search('😀😀');
    const pending = controller.search('abc');
    await new Promise(resolve => setTimeout(resolve, 5));
    const latest = controller.search('new ');
    wait.resolve(metadata({ me: { ...inlinePerson('me', 'Another'), eligibility: 'ineligible' } }));
    await Promise.all([pending, latest]);
    assert.deepEqual(calls, ['new']);
    assert.equal(props().query, 'new ');
    assert.deepEqual(props().suggestions.map(p => p.accountId), ['id-new', 'new']);
    await controller.search('local');
    assert.equal(props().suggestions.find(p => p.accountId === 'me').eligibility, 'ineligible');
    await controller.search(' ' + '😀'.repeat(200));
    await controller.search('😀'.repeat(201));
    assert.equal(calls.length, 3);
    assert.equal(props().searching, false);
    for (let i = 0; i < 26; i++) await controller.search('person' + i);
    await controller.search('new');
    assert.equal(calls.length, 29);
    assert.equal(props().suggestions[0].accountId, 'id-new');
    for (let i = 26; i < 51; i++) await controller.search('person' + i);
    await controller.search('new');
    assert.equal(calls.length, 55);
    await props('DEMO-2').onOpen();
    assert.equal(props('DEMO-2').suggestions[0].eligibility, 'eligible');
});

test('a view change during CSRF cancels and a dispatched unknown stays locked through leave and return', async () => {
    for (const before of [true, false]) {
        let view = 'one', sent = 0, checks = 0;
        const csrf = deferred(), reply = deferred();
        const { props, controller } = await inlineHarness({
            getAssigneeScope: () => view,
            fetchEditableField: async () => metadata({ mappingRevision: ++checks === 2 ? 'different' : 'map-1' }),
            updateField: async (_, key, payload, { shouldSend }) => {
                await csrf.promise;
                if (!shouldSend()) return null;
                sent++;
                return reply.promise;
            },
        });
        await props().onOpen();
        const saving = props().onSelect(inlinePerson('new'));
        if (!before) csrf.resolve();
        await tick();
        view = 'two';
        controller.contextChanged({ authChanged: true });
        assert.equal(props().operation?.person ?? null, null);
        view = 'one';
        controller.contextChanged({ authChanged: true });
        csrf.resolve();
        reply.resolve({ issueKey: 'OTHER-2', field: 'assignee', value: null, result: 'success' });
        await saving;
        assert.equal(sent, before ? 0 : 1);
        if (!before) {
            assert.equal(props().operation.phase, 'unknown');
            await props().onOpen();
            await props().onCheckJira();
            assert.ok(props().operation.locked);
            await props().onCheckJira();
            assert.equal(sent, 1);
        }
        assert.equal(props().operation, null);
    }
});

test('My Team and inline Assignee share a single lock before and after unknown, only the owner can settle', async () => {
    for (const myTeamFirst of [true, false]) {
        const admitted = scopeA();
        const gate = deferred(), writes = [];
        const { props, controller } = await inlineHarness({
            getAdmittedScope: () => admitted,
            updateField: async (_, issueKey, payload, { shouldSend }) => {
                if (!shouldSend()) return null;
                writes.push(issueKey);
                if (issueKey === 'DEMO-1') return gate.promise;
                return { issueKey, field: 'assignee', result: 'success', value: payload.value };
            },
        });
        const myTeam = () => controller.openEditor({ issueKey: 'DEMO-1', field: 'assignee', sourceSurface: 'my_team', scope: admitted });
        const open = inline => inline ? props().onOpen() : myTeam();
        await open(!myTeamFirst);
        const saving = controller.submit(inlinePerson('new'));
        await tick();
        controller.contextChanged();
        assert.equal(props().operation.phase, 'saving');
        await open(myTeamFirst);
        assert.equal(await controller.submit(inlinePerson('second')), null);
        gate.reject(new Error('timeout'));
        await saving;
        assert.equal(props().operation.phase, 'unknown');
        controller.contextChanged({ authChanged: true });
        await open(myTeamFirst);
        assert.equal(await controller.submit(inlinePerson('second')), null);
        await controller.retryDraft(inlinePerson('second'));
        await controller.checkJira();
        assert.ok(props().operation.locked);
        await props('DEMO-2').onOpen();
        await props('DEMO-2').onSelect(inlinePerson('other'));
        await open(!myTeamFirst);
        if (myTeamFirst) await controller.checkJira();
        else await props().onCheckJira();
        assert.equal(props().operation, null);
        assert.deepEqual(writes, ['DEMO-1', 'DEMO-2']);
    }
});

test('Assignee keeps stale or canceled queued work from dispatching and clears sensitive state on authority changes', async () => {
    const queue = deferred();
    let principal = 'one';
    const { props, controller, posts } = await inlineHarness({
        getAuthorityKey: () => principal, enqueueMutation: async (_, run) => { await queue.promise; return run(); },
    });
    await props().onOpen();
    const saving = props().onSelect(inlinePerson('new'));
    await tick();
    assert.equal(props().operation.phase, 'queued');
    await props('DEMO-2').onOpen();
    controller.closeEditor();
    assert.equal(props().operation.phase, 'queued');
    principal = 'two';
    controller.contextChanged({ principalChanged: true });
    assert.equal(props().operation, null);
    queue.resolve();
    await saving;
    assert.equal(posts.length, 0);
});

test('Assignee searches leave local matches available on failure and ignore superseded replies', async () => {
    const stale = deferred();
    const { props, controller } = await inlineHarness({
        searchUsers: async (_, issueKey, { query }) => {
            if (query === 'abc') return stale.promise;
            throw new Error('offline');
        },
    });
    await props().onOpen();
    const first = controller.search('abc');
    await tick();
    await controller.search('new');
    stale.resolve({ issueKey: 'DEMO-1', field: 'assignee', options: [inlinePerson('abc')] });
    await first;
    assert.equal(props().query, 'new');
    assert.equal(props().suggestions[0].accountId, 'new');
    assert.equal(props().searching, false);
});

test('early Planning points submission respects fresh metadata and cannot affect the next editor', async () => {
    const { createEngIssueFieldEditController } = await loadController();
    const descriptor = issueKey => ({ issueKey, field: 'storyPoints', sourceSurface: 'planning', planningPoints: true });
    const first = descriptor('DEMO-1'), next = descriptor('DEMO-2');
    for (const [overrides, outcome] of [
        [{ editable: false }, 'refused'], [{ currentValue: 5 }, 'stale'],
        [{ currentValue: 8 }, 'unchanged'], [{}, 'context changed'],
    ]) {
        const read = deferred(), writes = [];
        const controller = createEngIssueFieldEditController({
            fetchEditableField: (url, issueKey) => issueKey === first.issueKey ? read.promise
                : Promise.resolve(metadata({ issueKey, field: 'storyPoints', currentValue: 1 })),
            updateField: async (...args) => { writes.push(args); },
        });
        const opening = controller.openEditor(first);
        const props = controller.planningEditorProps(first);
        const saving = props.onSubmit(8, 1);
        assert.equal(controller.planningEditorProps(first).pending, true);
        if (outcome === 'context changed') controller.contextChanged();
        await controller.openEditor(next);
        await props.onSubmit(9, 1);
        props.onClose('saved');
        read.resolve(metadata({ field: 'storyPoints', currentValue: 1, ...overrides }));
        await Promise.all([opening, saving]);
        assert.deepEqual(writes, [], outcome);
        assert.equal(controller.planningEditorProps(next).isOpen, true, outcome);
        assert.equal(controller.planningEditorProps(first).pending, false, outcome);
        assert.equal(Boolean(controller.planningEditorProps(first).error), ['refused', 'stale'].includes(outcome), outcome);
    }
});
