const test = require('node:test');
const assert = require('node:assert/strict');

async function loadUtils() {
    return import('../frontend/src/eng/planningCapacityUtils.js');
}

test('getCapacityStatus preserves empty and in-band capacity states', async () => {
    const { getCapacityStatus } = await loadUtils();

    assert.deepEqual(getCapacityStatus(10, 0), { label: '', text: '', status: '', title: '' });
    assert.deepEqual(getCapacityStatus(10, 10), {
        label: '0% over',
        text: '10.0 selected | 10.0 capacity | 0% over',
        status: '',
        title: ''
    });
});

test('getCapacityStatus preserves under and over threshold copy', async () => {
    const { getCapacityStatus } = await loadUtils();

    assert.deepEqual(getCapacityStatus(8, 10), {
        label: '20% under',
        text: '8.0 selected | 10.0 capacity | 20% under',
        status: 'under',
        title: 'Please add at least 1.0 SP to reach 90%.'
    });
    assert.deepEqual(getCapacityStatus(13, 10), {
        label: '30% over',
        text: '13.0 selected | 10.0 capacity | 30% over',
        status: 'over',
        title: 'Please remove at least 1.0 SP to reach 120%.'
    });
});

test('getTeamCapacityMeta preserves remaining and over-capacity metadata', async () => {
    const { getTeamCapacityMeta } = await loadUtils();

    assert.deepEqual(getTeamCapacityMeta(0, 0), { text: '', status: '', title: '' });
    assert.deepEqual(getTeamCapacityMeta(7, 10), { text: '3.0 SP left', status: '', title: '' });
    assert.deepEqual(getTeamCapacityMeta(11, 10), {
        text: '↑ 1.0 SP · 10%',
        status: '',
        title: 'Please remove some story points or add capacity.'
    });
    assert.deepEqual(getTeamCapacityMeta(12, 10), {
        text: '↑ 2.0 SP · 20%',
        status: 'over',
        title: 'Please remove some story points or add capacity.'
    });
});

test('buildCapacityTotalsSummary subtracts excluded capacity before multiplier', async () => {
    const { buildCapacityTotalsSummary } = await loadUtils();
    const displayedTeamOptions = [{ id: 'team-a', name: 'Team A' }, { id: 'team-b', name: 'Team B' }];
    const getTeamCapacity = (name) => name === 'Team A' ? 10 : 20;

    assert.deepEqual(
        buildCapacityTotalsSummary({
            capacityEnabled: true,
            displayedTeamOptions,
            getTeamCapacity,
            excludedCapacityByTeamId: { 'team-a': 2, 'team-b': 3 },
            capacityMultiplier: 0.7
        }),
        {
            totalCapacityBase: 30,
            excludedCapacityTotal: 5,
            estimatedCapacityRaw: 25,
            totalCapacityAdjusted: 21,
            estimatedCapacityAdjusted: 17.5,
            excludedCapacityAdjusted: 3.5
        }
    );
});

test('buildProjectCapacity uses tech-heavy split and product/tech visibility gates', async () => {
    const { buildProjectCapacity } = await loadUtils();
    const displayedTeamOptions = [{ id: 'team-a', name: 'Team A' }, { id: 'team-b', name: 'Team B' }];
    const selectedTeamProjectStats = {
        'team-a': { product: 8, tech: 2 },
        'team-b': { product: 2, tech: 8 }
    };
    const getTeamNetCapacity = (team) => team.id === 'team-a' ? 10 : 20;

    assert.deepEqual(
        buildProjectCapacity({
            showPlanning: true,
            capacityEnabled: true,
            displayedTeamOptions,
            selectedTeamProjectStats,
            getTeamNetCapacity,
            capacitySplit: { product: 0.7, tech: 0.3 },
            showProduct: true,
            showTech: true
        }),
        {
            PRODUCT: 11,
            TECH: 19
        }
    );

    assert.deepEqual(
        buildProjectCapacity({
            showPlanning: true,
            capacityEnabled: true,
            displayedTeamOptions,
            selectedTeamProjectStats,
            getTeamNetCapacity,
            capacitySplit: { product: 0.7, tech: 0.3 },
            showProduct: true,
            showTech: false
        }),
        {
            PRODUCT: 11,
            TECH: 0
        }
    );
});

test('buildTeamCapacityStats groups status buckets by team and product type', async () => {
    const { buildTeamCapacityStats, buildTeamCapacityEntries } = await loadUtils();
    const normalizeStatus = value => String(value || '').trim().toLowerCase();
    const getTeamInfo = task => ({ id: task.fields.teamId, name: task.fields.teamName });
    const tasks = [
        { key: 'PROD-1', fields: { status: { name: 'To Do' }, customfield_10004: '3', teamId: 'team-a', teamName: 'Team A', projectKey: 'PROD' } },
        { key: 'TECH-1', fields: { status: { name: 'Accepted' }, customfield_10004: '5', teamId: 'team-a', teamName: 'Team A' } },
        { key: 'TECH-2', fields: { status: { name: 'Postponed' }, customfield_10004: 'bad', teamId: 'team-a', teamName: 'Team A' } },
        { key: 'PROD-2', fields: { status: { name: 'Pending' }, customfield_10004: '2', teamId: 'team-b', teamName: 'Team B', projectKey: 'PROD' } }
    ];

    const stats = buildTeamCapacityStats({
        showPlanning: true,
        capacityEnabled: true,
        capacityTasks: tasks,
        normalizeStatus,
        getTeamInfo,
        techProjectKeys: new Set(['TECH'])
    });

    assert.deepEqual(buildTeamCapacityEntries(stats), [
        {
            id: 'team-a',
            name: 'Team A',
            product: { todoPending: 3, accepted: 0, postponed: 0 },
            tech: { todoPending: 0, accepted: 5, postponed: 0 },
            total: { todoPending: 3, accepted: 5, postponed: 0 }
        },
        {
            id: 'team-b',
            name: 'Team B',
            product: { todoPending: 2, accepted: 0, postponed: 0 },
            tech: { todoPending: 0, accepted: 0, postponed: 0 },
            total: { todoPending: 2, accepted: 0, postponed: 0 }
        }
    ]);
});

test('buildTeamCapacityStats counts Ad Hoc Tech-project stories as Product capacity', async () => {
    const { buildTeamCapacityStats, buildTeamCapacityEntries } = await loadUtils();
    const normalizeStatus = value => String(value || '').trim().toLowerCase();
    const getTeamInfo = task => ({ id: task.fields.teamId, name: task.fields.teamName });
    const tasks = [
        // Tech-project story under an Ad Hoc epic -> reported as Product capacity.
        { key: 'TECH-1', fields: { status: { name: 'To Do' }, customfield_10004: '8', teamId: 'team-a', teamName: 'Team A', epicKey: 'adhoc-1' } },
        // Ordinary Tech story stays Tech.
        { key: 'TECH-2', fields: { status: { name: 'Accepted' }, customfield_10004: '5', teamId: 'team-a', teamName: 'Team A', epicKey: 'ep-9' } }
    ];

    const stats = buildTeamCapacityStats({
        showPlanning: true,
        capacityEnabled: true,
        capacityTasks: tasks,
        normalizeStatus,
        getTeamInfo,
        techProjectKeys: new Set(['TECH']),
        adHocEpicSet: new Set(['ADHOC-1'])
    });

    assert.deepEqual(buildTeamCapacityEntries(stats), [
        {
            id: 'team-a',
            name: 'Team A',
            product: { todoPending: 8, accepted: 0, postponed: 0 },
            tech: { todoPending: 0, accepted: 5, postponed: 0 },
            total: { todoPending: 8, accepted: 5, postponed: 0 }
        }
    ]);

    // Empty Ad Hoc set preserves the original Tech bucketing.
    const baseline = buildTeamCapacityStats({
        showPlanning: true,
        capacityEnabled: true,
        capacityTasks: tasks,
        normalizeStatus,
        getTeamInfo,
        techProjectKeys: new Set(['TECH'])
    });
    assert.deepEqual(buildTeamCapacityEntries(baseline), [
        {
            id: 'team-a',
            name: 'Team A',
            product: { todoPending: 0, accepted: 0, postponed: 0 },
            tech: { todoPending: 8, accepted: 5, postponed: 0 },
            total: { todoPending: 8, accepted: 5, postponed: 0 }
        }
    ]);
});

test('buildDisplayedTeamOptions before work is known keeps pointed Teams plus explicitly selected Teams (#323 D3)', async () => {
    const { buildDisplayedTeamOptions, buildTeamSpTotals } = await loadUtils();
    const getTeamInfo = task => ({ id: task.fields.teamId, name: task.fields.teamName });
    const teamOptions = [
        { id: 'all', name: 'All Teams' },
        { id: 'team-a', name: 'Team A' },
        { id: 'team-b', name: 'Team B' },
        { id: 'team-c', name: 'Team C' }
    ];
    const teamSpTotals = buildTeamSpTotals([
        { key: 'PROD-1', fields: { customfield_10004: '3', teamId: 'team-a', teamName: 'Team A' } },
        { key: 'PROD-2', fields: { customfield_10004: '0', teamId: 'team-b', teamName: 'Team B' } }
    ], getTeamInfo);

    assert.deepEqual(teamSpTotals, { 'team-a': 3 });
    assert.deepEqual(
        buildDisplayedTeamOptions({ teamOptions, isAllTeamsSelected: false, selectedTeamSet: new Set(['team-a', 'team-b']), teamSpTotals }),
        [{ id: 'team-a', name: 'Team A' }, { id: 'team-b', name: 'Team B' }],
        'a selected zero-effort Team keeps its card'
    );
    assert.deepEqual(
        buildDisplayedTeamOptions({ teamOptions, isAllTeamsSelected: true, selectedTeamSet: new Set(), teamSpTotals }),
        [{ id: 'team-a', name: 'Team A' }],
        'All Teams before work is known: the pointed Teams (today\'s set)'
    );
});

test('buildExcludedCapacityByTeamId sums normalized excluded epics', async () => {
    const { buildExcludedCapacityByTeamId } = await loadUtils();
    const getTeamInfo = task => ({ id: task.fields.teamId, name: task.fields.teamName });
    const normalizeEpicKey = value => String(value || '').trim().toUpperCase();

    assert.deepEqual(
        buildExcludedCapacityByTeamId({
            capacityEnabled: true,
            showPlanning: true,
            capacityTasks: [
                { key: 'PROD-1', fields: { epicKey: 'ep-1', customfield_10004: '3', teamId: 'team-a', teamName: 'Team A' } },
                { key: 'PROD-2', fields: { epicKey: 'ep-1', customfield_10004: 'bad', teamId: 'team-a', teamName: 'Team A' } },
                { key: 'PROD-3', fields: { epicKey: 'ep-2', customfield_10004: '5', teamId: 'team-a', teamName: 'Team A' } }
            ],
            excludedEpicSet: new Set(['EP-1']),
            normalizeEpicKey,
            getTeamInfo
        }),
        { 'team-a': 3 }
    );
});

test('buildExcludedCapacityByTeamId ignores Ad Hoc epics (excluded-only path unchanged)', async () => {
    const { buildExcludedCapacityByTeamId } = await loadUtils();
    const getTeamInfo = task => ({ id: task.fields.teamId, name: task.fields.teamName });
    const normalizeEpicKey = value => String(value || '').trim().toUpperCase();

    // ADHOC-1 is NOT in the excluded set, so its SP must not be subtracted as excluded capacity.
    assert.deepEqual(
        buildExcludedCapacityByTeamId({
            capacityEnabled: true,
            showPlanning: true,
            capacityTasks: [
                { key: 'TECH-1', fields: { epicKey: 'adhoc-1', customfield_10004: '8', teamId: 'team-a', teamName: 'Team A' } },
                { key: 'PROD-1', fields: { epicKey: 'ep-1', customfield_10004: '5', teamId: 'team-a', teamName: 'Team A' } }
            ],
            excludedEpicSet: new Set(['EP-1']),
            normalizeEpicKey,
            getTeamInfo
        }),
        { 'team-a': 5 }
    );
});

test('Ad Hoc-reclassified team project stats drive product/tech capacity split', async () => {
    const { buildProjectCapacity } = await loadUtils();
    const { buildSelectedTeamProjectStats } = await import('../frontend/src/eng/planningSelectionStats.js');
    const getTeamInfo = task => ({ id: task.fields.teamId, name: task.fields.teamName });
    const techProjectKeys = new Set(['TECH']);
    const adHocEpicSet = new Set(['ADHOC-1']);

    // Tech-project Ad Hoc story (8 SP) becomes Product, flipping the team from tech-heavy to product.
    const selectedTeamProjectStats = buildSelectedTeamProjectStats([
        { key: 'TECH-1', fields: { epicKey: 'adhoc-1', customfield_10004: '8', teamId: 'team-a', teamName: 'Team A' } },
        { key: 'TECH-2', fields: { customfield_10004: '2', teamId: 'team-a', teamName: 'Team A' } }
    ], getTeamInfo, techProjectKeys, adHocEpicSet);

    assert.deepEqual(selectedTeamProjectStats, { 'team-a': { product: 8, tech: 2 } });

    const capacity = buildProjectCapacity({
        showPlanning: true,
        capacityEnabled: true,
        displayedTeamOptions: [{ id: 'team-a', name: 'Team A' }],
        selectedTeamProjectStats,
        getTeamNetCapacity: () => 10,
        capacitySplit: { product: 0.7, tech: 0.3 },
        showProduct: true,
        showTech: true
    });

    assert.deepEqual(capacity, { PRODUCT: 7, TECH: 3 });
});

test('buildSelected entries and capacity totals preserve display ordering and zero states', async () => {
    const { buildCapacityTotals, buildSelectedProjectEntries, buildSelectedTeamEntries } = await loadUtils();

    assert.deepEqual(buildCapacityTotals({ showPlanning: false, capacityEnabled: true, displayedTeamCapacityEntries: [] }), {
        product: { todoPending: 0, accepted: 0, postponed: 0 },
        tech: { todoPending: 0, accepted: 0, postponed: 0 },
        total: { todoPending: 0, accepted: 0, postponed: 0 }
    });

    assert.deepEqual(
        buildCapacityTotals({
            showPlanning: true,
            capacityEnabled: true,
            displayedTeamCapacityEntries: [
                {
                    product: { todoPending: 1, accepted: 2, postponed: 3 },
                    tech: { todoPending: 4, accepted: 5, postponed: 6 },
                    total: { todoPending: 5, accepted: 7, postponed: 9 }
                }
            ]
        }),
        {
            product: { todoPending: 1, accepted: 2, postponed: 3 },
            tech: { todoPending: 4, accepted: 5, postponed: 6 },
            total: { todoPending: 5, accepted: 7, postponed: 9 }
        }
    );

    assert.deepEqual(
        buildSelectedProjectEntries({
            showPlanning: true,
            selectedProjectStats: { TECH: 5, PRODUCT: 3, OTHER: 1 },
            capacityEnabled: true,
            projectCapacity: { TECH: 10, PRODUCT: 8 }
        }).map(entry => entry.id),
        ['PRODUCT', 'TECH', 'OTHER']
    );

    assert.deepEqual(
        buildSelectedTeamEntries({
            showPlanning: true,
            displayedTeamOptions: [{ id: 'team-a', name: 'Team A' }],
            selectedTeamStats: { 'team-a': { storyPoints: 7 } },
            capacityEnabled: true,
            capacityByTeam: { 'team a': 10 },
            capacityTargetsByTeam: {
                'team a': { state: 'matched', issueKey: 'CAP-1', teamName: 'Team A', capacity: 10 }
            },
            getTeamCapacity: () => 10,
            getTeamNetCapacity: () => 8,
            capacityMultiplier: 0.7
        }),
        [{
            id: 'team-a',
            name: 'Team A',
            storyPoints: 7,
            teamCapacity: 7,
            planningCapacity: 5.6,
            rawCapacity: 10,
            hasCapacityValue: true,
            capacityMultiplier: 0.7,
            capacityIssueKey: 'CAP-1',
            capacityTargetTeamName: 'Team A',
            capacityTargetCapacity: 10,
            capacityTargetState: 'matched'
        }]
    );
});

test('buildCapacityReadState preserves zero and groups exact Jira targets without guessing duplicates', async () => {
    const { buildCapacityReadState } = await loadUtils();

    const state = buildCapacityReadState({
        mutationEnabled: true,
        capacities: { Alpha: 0, Beta: 5, Invalid: '7', Infinite: Infinity },
        entries: [
            { teamName: 'Alpha', issueKey: 'CAP-101', capacity: 0 },
            { teamName: 'Alpha', issueKey: 'CAP-101', capacity: 0 },
            { teamName: 'Beta', issueKey: 'CAP-102', capacity: 5 },
            { teamName: 'Beta', issueKey: 'CAP-103', capacity: 6 },
            { teamName: 'Gamma', issueKey: 'CAP-104', capacity: null },
            { teamName: '', issueKey: 'CAP-105', capacity: 9 },
            { teamName: 'Delta', issueKey: '', capacity: 9 },
        ],
    });

    assert.deepEqual(state.capacityByTeam, { alpha: 0, beta: 5 });
    assert.equal(state.capacityIssueCount, 4);
    assert.equal(state.mutationEnabled, true);
    assert.deepEqual(state.capacityTargetsByTeam.alpha, {
        state: 'matched',
        issueKey: 'CAP-101',
        teamName: 'Alpha',
        capacity: 0,
    });
    assert.deepEqual(state.capacityTargetsByTeam.beta, { state: 'ambiguous' });
    assert.deepEqual(state.capacityTargetsByTeam.gamma, {
        state: 'matched',
        issueKey: 'CAP-104',
        teamName: 'Gamma',
        capacity: null,
    });

    for (const mutationEnabled of [false, undefined, 1, 'true', null]) {
        assert.equal(buildCapacityReadState({ mutationEnabled }).mutationEnabled, false);
    }
});

test('capacity resolvers use exact normalized matches and only one containment fallback', async () => {
    const {
        resolveUniqueCapacityTarget,
        resolveUniqueCapacityValue,
    } = await loadUtils();
    const values = { alpha: 3, 'alpha core': 5 };
    const targets = {
        alpha: { state: 'matched', issueKey: 'CAP-1', teamName: 'Alpha', capacity: null },
        'alpha core': { state: 'matched', issueKey: 'CAP-2', teamName: 'Alpha Core', capacity: 5 },
    };

    assert.deepEqual(resolveUniqueCapacityValue(values, 'R&D Alpha'), { matched: true, value: 3 });
    assert.deepEqual(resolveUniqueCapacityValue(values, 'Core'), { matched: true, value: 5 });
    assert.deepEqual(resolveUniqueCapacityValue(values, 'Alpha Core Platform'), { matched: false, value: null });
    assert.deepEqual(resolveUniqueCapacityValue({ 'alpha core': 0 }, 'Alpha'), { matched: true, value: 0 });
    assert.deepEqual(resolveUniqueCapacityTarget(targets, 'Product - Alpha'), targets.alpha);
    assert.deepEqual(resolveUniqueCapacityTarget(targets, 'Alpha Core Platform'), { state: 'ambiguous' });
    assert.deepEqual(resolveUniqueCapacityTarget({}, 'Alpha'), { state: 'missing' });
});

test('buildSelectedTeamEntries separates numeric display capacity from exact mutation targets', async () => {
    const { buildSelectedTeamEntries, resolveUniqueCapacityValue } = await loadUtils();
    const capacityByTeam = { 'alpha core': 5, beta: 0 };
    const capacityTargetsByTeam = {
        alpha: { state: 'matched', issueKey: 'CAP-1', teamName: 'Alpha', capacity: null },
        beta: { state: 'ambiguous' },
    };
    const getTeamCapacity = (name) => {
        const resolved = resolveUniqueCapacityValue(capacityByTeam, name);
        return resolved.matched ? resolved.value : 0;
    };

    assert.deepEqual(buildSelectedTeamEntries({
        showPlanning: true,
        displayedTeamOptions: [
            { id: 'alpha', name: 'Alpha' },
            { id: 'beta', name: 'Beta' },
            { id: 'missing', name: 'Missing' },
        ],
        selectedTeamStats: {},
        capacityEnabled: true,
        capacityByTeam,
        capacityTargetsByTeam,
        getTeamCapacity,
        getTeamNetCapacity: team => getTeamCapacity(team.name),
        capacityMultiplier: 0.7,
    }), [
        {
            id: 'alpha', name: 'Alpha', storyPoints: 0,
            teamCapacity: 3.5, planningCapacity: 3.5,
            rawCapacity: 5, hasCapacityValue: true, capacityMultiplier: 0.7,
            capacityIssueKey: 'CAP-1', capacityTargetTeamName: 'Alpha',
            capacityTargetCapacity: null, capacityTargetState: 'matched',
        },
        {
            id: 'beta', name: 'Beta', storyPoints: 0,
            teamCapacity: 0, planningCapacity: 0,
            rawCapacity: 0, hasCapacityValue: true, capacityMultiplier: 0.7,
            capacityIssueKey: '', capacityTargetTeamName: '',
            capacityTargetCapacity: null, capacityTargetState: 'ambiguous',
        },
        {
            id: 'missing', name: 'Missing', storyPoints: 0,
            teamCapacity: 0, planningCapacity: 0,
            rawCapacity: null, hasCapacityValue: false, capacityMultiplier: 0.7,
            capacityIssueKey: '', capacityTargetTeamName: '',
            capacityTargetCapacity: null, capacityTargetState: 'missing',
        },
    ]);
});

test('applyCapacitySaveResult immutably updates only an exact canonical issue target', async () => {
    const { applyCapacitySaveResult } = await loadUtils();
    const state = {
        capacityByTeam: { alpha: 5, beta: 8 },
        capacityTargetsByTeam: {
            alpha: { state: 'matched', issueKey: 'CAP-1', teamName: 'Alpha', capacity: 5 },
            beta: { state: 'matched', issueKey: 'CAP-2', teamName: 'Beta', capacity: 8 },
        },
        mutationEnabled: true,
        scopeSignature: 'scope-a',
    };

    const updated = applyCapacitySaveResult(state, { issueKey: 'CAP-1', teamName: 'R&D Alpha', capacity: 0 });
    assert.notEqual(updated, state);
    assert.notEqual(updated.capacityByTeam, state.capacityByTeam);
    assert.notEqual(updated.capacityTargetsByTeam, state.capacityTargetsByTeam);
    assert.deepEqual(updated.capacityByTeam, { alpha: 0, beta: 8 });
    assert.deepEqual(updated.capacityTargetsByTeam.alpha, {
        state: 'matched', issueKey: 'CAP-1', teamName: 'Alpha', capacity: 0,
    });
    assert.equal(updated.mutationEnabled, true);
    assert.equal(updated.scopeSignature, 'scope-a');
    assert.equal(state.capacityByTeam.alpha, 5);
    assert.equal(applyCapacitySaveResult(state, { issueKey: 'CAP-X', teamName: 'Alpha', capacity: 9 }), state);
    assert.equal(applyCapacitySaveResult(state, { issueKey: 'CAP-1', teamName: 'Alpha Core', capacity: 9 }), state);
    assert.equal(applyCapacitySaveResult(state, { issueKey: 'CAP-1', teamName: 'Alpha', capacity: Infinity }), state);
});

test('parseCapacityDraft accepts finite non-negative numbers without coercing blank input to zero', async () => {
    const { parseCapacityDraft } = await loadUtils();
    const cases = [
        ['', false, null], ['-', false, null], ['-1', false, null],
        ['Infinity', false, null], ['abc', false, null],
        ['0', true, 0], ['-0', true, 0], ['5.5', true, 5.5], ['1e2', true, 100],
    ];
    for (const [text, valid, value] of cases) {
        assert.deepEqual(parseCapacityDraft(text), { valid, value });
    }
});

test('capacity share labels describe only one-sided planning filters', async () => {
    const { getCapacityShareLabel } = await loadUtils();
    const split = { product: 0.7, tech: 0.3 };

    assert.equal(getCapacityShareLabel({ showProduct: true, showTech: false, capacitySplit: split }), 'Planning Product share 70%');
    assert.equal(getCapacityShareLabel({ showProduct: false, showTech: true, capacitySplit: split }), 'Planning Tech share 30%');
    assert.equal(getCapacityShareLabel({ showProduct: true, showTech: true, capacitySplit: split }), '');
    assert.equal(getCapacityShareLabel({ showProduct: false, showTech: false, capacitySplit: split }), '');
});

function createDeferred() {
    let resolve;
    let reject;
    const promise = new Promise((resolvePromise, rejectPromise) => {
        resolve = resolvePromise;
        reject = rejectPromise;
    });
    return { promise, resolve, reject };
}

function createFakeAbortController() {
    return {
        signal: { aborted: false },
        abort() {
            this.signal.aborted = true;
        },
    };
}

function createCapacityReadModel(scopeSignature = '') {
    return {
        capacityState: {
            capacityByTeam: {},
            capacityTargetsByTeam: {},
            capacityIssueCount: null,
            mutationEnabled: false,
            scopeSignature,
        },
        capacityLoading: false,
        capacityReadRevision: 0,
        capacityReadError: '',
        capacityDataStale: false,
    };
}

async function startDeferredCapacityRead({
    utils,
    ownershipRefs,
    modelRef,
    deferred,
    scopeSignature,
    sprintName = 'Sprint 1',
    teams = ['Alpha'],
    capacityEnabled = true,
    showPlanning = true,
}) {
    const ownership = utils.beginCapacityReadOwnership({
        ...ownershipRefs,
        scopeSignature,
        sprintName,
        teams,
        capacityEnabled,
        showPlanning,
        createAbortController: createFakeAbortController,
    });
    modelRef.current = utils.reduceCapacityReadLifecycle(modelRef.current, {
        type: ownership.shouldFetch ? 'start' : 'gate',
        scopeSignature,
    });
    const settled = ownership.shouldFetch
        ? deferred.promise.then(
            payload => {
                if (!ownership.isCurrent()) return;
                modelRef.current = utils.reduceCapacityReadLifecycle(modelRef.current, {
                    type: 'success',
                    scopeSignature,
                    payload,
                });
            },
            error => {
                if (error?.name === 'AbortError' || !ownership.isCurrent()) return;
                modelRef.current = utils.reduceCapacityReadLifecycle(modelRef.current, {
                    type: 'failure',
                    scopeSignature,
                });
            },
        )
        : Promise.resolve();
    return { ownership, settled };
}

test('capacity scope signatures distinguish normalized team arrays containing delimiters', async () => {
    const { beginCapacityReadOwnership, buildCapacityScopeSignature } = await loadUtils();

    const left = buildCapacityScopeSignature('Sprint 1', ['A', 'B|C']);
    const right = buildCapacityScopeSignature('Sprint 1', ['A|B', 'C']);

    assert.notEqual(left, right);
    assert.equal(left, buildCapacityScopeSignature('Sprint 1', [' b|c ', 'R&D A', 'A']));

    const ownershipRefs = {
        generationRef: { current: 0 },
        abortRef: { current: null },
        activeScopeRef: { current: left },
    };
    const first = beginCapacityReadOwnership({
        ...ownershipRefs,
        scopeSignature: left,
        sprintName: 'Sprint 1',
        teams: ['A', 'B|C'],
        capacityEnabled: true,
        showPlanning: true,
        createAbortController: createFakeAbortController,
    });
    ownershipRefs.activeScopeRef.current = right;
    const second = beginCapacityReadOwnership({
        ...ownershipRefs,
        scopeSignature: right,
        sprintName: 'Sprint 1',
        teams: ['A|B', 'C'],
        capacityEnabled: true,
        showPlanning: true,
        createAbortController: createFakeAbortController,
    });

    assert.equal(first.controller.signal.aborted, true);
    assert.equal(first.isCurrent(), false);
    assert.equal(second.isCurrent(), true);
    second.cleanup();
});

test('deferred capacity save updater rejects an old scope even when issue and team identities match', async () => {
    const { applyCapacitySaveResultForScope } = await loadUtils();
    const activeScopeRef = { current: 'scope-a' };
    const result = { scopeSignature: 'scope-a', issueKey: 'CAP-1', teamName: 'Alpha', capacity: 9 };
    const deferredUpdater = previous => applyCapacitySaveResultForScope(
        previous,
        result,
        activeScopeRef.current,
    );
    const newScopeStateWithMatchingIdentity = {
        capacityByTeam: { alpha: 5 },
        capacityTargetsByTeam: {
            alpha: { state: 'matched', issueKey: 'CAP-1', teamName: 'Alpha', capacity: 5 },
        },
        mutationEnabled: true,
        scopeSignature: 'scope-b',
    };

    activeScopeRef.current = 'scope-b';
    assert.equal(deferredUpdater(newScopeStateWithMatchingIdentity), newScopeStateWithMatchingIdentity);

    activeScopeRef.current = 'scope-a';
    const currentScopeState = { ...newScopeStateWithMatchingIdentity, scopeSignature: 'scope-a' };
    assert.equal(deferredUpdater(currentScopeState).capacityByTeam.alpha, 9);
});

test('capacity read ownership rejects stale completions after changed scope and unmount invalidation', async () => {
    const utils = await loadUtils();
    const ownershipRefs = {
        generationRef: { current: 0 },
        abortRef: { current: null },
        activeScopeRef: { current: 'scope-a' },
    };
    const modelRef = { current: createCapacityReadModel() };
    const firstDeferred = createDeferred();
    const first = await startDeferredCapacityRead({
        utils, ownershipRefs, modelRef, deferred: firstDeferred, scopeSignature: 'scope-a',
    });
    assert.equal(modelRef.current.capacityLoading, true);

    ownershipRefs.activeScopeRef.current = 'scope-b';
    const secondDeferred = createDeferred();
    const second = await startDeferredCapacityRead({
        utils, ownershipRefs, modelRef, deferred: secondDeferred, scopeSignature: 'scope-b',
    });
    assert.equal(first.ownership.controller.signal.aborted, true);
    firstDeferred.resolve({ enabled: true, capacities: { Alpha: 99 } });
    await first.settled;
    assert.equal(modelRef.current.capacityState.scopeSignature, 'scope-b');
    assert.equal(modelRef.current.capacityReadRevision, 0);

    second.ownership.cleanup();
    secondDeferred.resolve({ enabled: true, capacities: { Alpha: 7 } });
    await second.settled;
    assert.equal(modelRef.current.capacityReadRevision, 0);
    assert.equal(modelRef.current.capacityLoading, true);
});

test('Planning-off, capacity-disabled, and sprint-cleared gates abort and clear lifecycle state', async () => {
    const utils = await loadUtils();
    for (const gate of [
        { showPlanning: false, capacityEnabled: true, sprintName: 'Sprint 1', teams: ['Alpha'] },
        { showPlanning: true, capacityEnabled: false, sprintName: 'Sprint 1', teams: ['Alpha'] },
        { showPlanning: true, capacityEnabled: true, sprintName: '', teams: ['Alpha'] },
    ]) {
        const ownershipRefs = {
            generationRef: { current: 0 },
            abortRef: { current: null },
            activeScopeRef: { current: 'scope-a' },
        };
        const modelRef = { current: createCapacityReadModel('scope-a') };
        const pendingDeferred = createDeferred();
        modelRef.current = utils.reduceCapacityReadLifecycle(modelRef.current, {
            type: 'success', scopeSignature: 'scope-a',
            payload: { enabled: true, capacities: { Alpha: 5 }, mutationEnabled: true },
        });
        const pending = await startDeferredCapacityRead({
            utils, ownershipRefs, modelRef, deferred: pendingDeferred, scopeSignature: 'scope-a',
        });
        const gateDeferred = createDeferred();
        const gated = await startDeferredCapacityRead({
            utils, ownershipRefs, modelRef, deferred: gateDeferred, scopeSignature: 'scope-a', ...gate,
        });

        assert.equal(gated.ownership.shouldFetch, false);
        assert.equal(pending.ownership.controller.signal.aborted, true);
        assert.deepEqual(modelRef.current, {
            ...createCapacityReadModel('scope-a'),
            capacityReadRevision: 1,
        });
        pendingDeferred.resolve({ enabled: true, capacities: { Alpha: 99 } });
        await pending.settled;
        assert.deepEqual(modelRef.current, {
            ...createCapacityReadModel('scope-a'),
            capacityReadRevision: 1,
        });
    }
});

test('capacity failures preserve only same-scope numbers and retry success alone advances revision', async () => {
    const utils = await loadUtils();
    const scopeSignature = 'scope-a';
    let model = createCapacityReadModel(scopeSignature);
    model = utils.reduceCapacityReadLifecycle(model, {
        type: 'success', scopeSignature,
        payload: {
            enabled: true,
            capacities: { Alpha: 0, Beta: 5 },
            entries: [{ teamName: 'Beta', issueKey: 'CAP-2', capacity: 5 }],
            mutationEnabled: true,
        },
    });
    assert.equal(model.capacityReadRevision, 1);

    model = {
        ...model,
        capacityState: utils.applyCapacitySaveResultForScope(model.capacityState, {
            scopeSignature,
            issueKey: 'CAP-2',
            teamName: 'Beta',
            capacity: 7,
        }, scopeSignature),
    };
    assert.equal(model.capacityState.capacityByTeam.beta, 7);
    assert.equal(model.capacityReadRevision, 1);

    model = utils.reduceCapacityReadLifecycle(model, { type: 'start', scopeSignature });
    model = utils.reduceCapacityReadLifecycle(model, { type: 'failure', scopeSignature });
    assert.deepEqual(model.capacityState.capacityByTeam, { alpha: 0, beta: 7 });
    assert.deepEqual(model.capacityState.capacityTargetsByTeam, {});
    assert.equal(model.capacityState.mutationEnabled, false);
    assert.equal(model.capacityDataStale, true);
    assert.equal(model.capacityReadError, 'Capacity could not be refreshed.');
    assert.equal(model.capacityReadRevision, 1);

    model = utils.reduceCapacityReadLifecycle(model, { type: 'start', scopeSignature });
    assert.equal(model.capacityLoading, true);
    model = utils.reduceCapacityReadLifecycle(model, {
        type: 'success', scopeSignature,
        payload: { enabled: true, capacities: { Alpha: 3 }, mutationEnabled: true },
    });
    assert.equal(model.capacityReadRevision, 2);
    assert.equal(model.capacityReadError, '');
    assert.equal(model.capacityDataStale, false);
    assert.equal(model.capacityLoading, false);

    const newScopeFailure = utils.reduceCapacityReadLifecycle(model, {
        type: 'failure', scopeSignature: 'scope-b',
    });
    assert.deepEqual(newScopeFailure.capacityState.capacityByTeam, {});
    assert.equal(newScopeFailure.capacityDataStale, false);
    assert.equal(newScopeFailure.capacityReadRevision, 2);
});

test('only an enabled successful read records that zero Capacity issues were fetched', async () => {
    const utils = await loadUtils();
    const enabledEmpty = utils.reduceCapacityReadLifecycle(createCapacityReadModel('scope-a'), {
        type: 'success',
        scopeSignature: 'scope-a',
        payload: { enabled: true, capacities: {}, entries: [], mutationEnabled: true },
    });
    assert.equal(enabledEmpty.capacityState.capacityIssueCount, 0);

    const disabled = utils.reduceCapacityReadLifecycle(createCapacityReadModel('scope-a'), {
        type: 'success',
        scopeSignature: 'scope-a',
        payload: { enabled: false, capacities: {}, entries: [], mutationEnabled: false },
    });
    assert.equal(disabled.capacityState.capacityIssueCount, null);
});

test('capacityAxis is one scale for the amber bar (1.15) and the team card (1.3): the largest drawn value times headroom', async () => {
    const { capacityAxis, CAPACITY_BAR_HEADROOM, TEAM_CARD_HEADROOM } = await loadUtils();
    assert.equal(CAPACITY_BAR_HEADROOM, 1.15);
    assert.equal(TEAM_CARD_HEADROOM, 1.3);
    // max(capacity, selected, stacked) x 1.15; the assignee strip's total (each person's max(capacity, effort) plus
    // Unassigned) is the stacked term again (#323 round 3), so the strip never clips.
    assert.equal(capacityAxis({ capacity: 20, selected: 12 }, CAPACITY_BAR_HEADROOM), 20 * 1.15);
    assert.equal(capacityAxis({ capacity: 20, selected: 30 }, CAPACITY_BAR_HEADROOM), 30 * 1.15);
    assert.equal(capacityAxis({ capacity: 20, selected: 12, stacked: 26 }, CAPACITY_BAR_HEADROOM), 26 * 1.15, 'the strip total widens the axis');
    assert.equal(capacityAxis({ capacity: 20, selected: 12, stacked: 18 }, CAPACITY_BAR_HEADROOM), 20 * 1.15, 'a smaller strip total does not');
    // Card: over capacity no longer saturates; the fill ends at 1/1.3 of the bar and the marker moves left of it.
    const axis = capacityAxis({ capacity: 10, selected: 15 }, TEAM_CARD_HEADROOM);
    assert.ok(15 / axis < 1);
    assert.ok(Math.abs(15 / axis - 1 / 1.3) < 1e-9);
    assert.ok(10 / axis < 15 / axis);
    // Card without capacity keeps its old selected x 1.3 scale.
    assert.equal(capacityAxis({ capacity: 0, selected: 8 }, TEAM_CARD_HEADROOM), 8 * 1.3);
    assert.equal(capacityAxis({}, TEAM_CARD_HEADROOM), 0);
});

test('#323 resolvePlannedCapacity: the no-ticket predicate and the stored-number fallback entries', async () => {
    const { resolvePlannedCapacity } = await import('../frontend/src/eng/planningCapacityUtils.js');
    const settled = { capacityByTeam: { gamma: 5 }, capacityIssueCount: 2, capacityTargetsByTeam: {
        beta: { state: 'matched', issueKey: 'CAP-2', teamName: 'Beta', capacity: null },
        gamma: { state: 'matched', issueKey: 'CAP-3', teamName: 'Gamma', capacity: 5 },
    } };
    const ready = { capacityEnabled: true, capacityLoading: false, capacityReadError: '', capacityDataStale: false };
    const planned = { alpha: 14, beta: 9, gamma: 7 };
    const result = resolvePlannedCapacity({ ...ready, capacityState: settled, teamNames: ['Alpha', 'Beta', 'Gamma'], plannedCapacityByTeam: planned });
    assert.deepEqual([...result.noTicketKeys], ['alpha'], 'only a team with no ticket and no Jira number is editable');
    assert.deepEqual(result.capacityByTeam, { alpha: 14, beta: 9 }, 'no ticket and a blank ticket fall back; a Jira number wins');
    const ambiguous = { ...settled, capacityTargetsByTeam: { alpha: { state: 'ambiguous' } } };
    assert.deepEqual(resolvePlannedCapacity({ ...ready, capacityState: ambiguous, teamNames: ['Alpha'], plannedCapacityByTeam: planned }).capacityByTeam, {}, 'never for an ambiguous target');
    for (const gate of [{ capacityEnabled: false }, { capacityLoading: true }, { capacityReadError: 'x' }, { capacityDataStale: true }]) {
        const gated = resolvePlannedCapacity({ ...ready, ...gate, capacityState: settled, teamNames: ['Alpha'], plannedCapacityByTeam: planned });
        assert.deepEqual([gated.capacityByTeam, gated.noTicketKeys.size], [{}, 0], JSON.stringify(gate));
    }
    const unknownCount = resolvePlannedCapacity({ ...ready, capacityState: { ...settled, capacityIssueCount: null }, teamNames: ['Alpha'], plannedCapacityByTeam: planned });
    assert.equal(unknownCount.noTicketKeys.size, 0, 'an unknown issue count (failed or other-scope read) is not "no ticket"');
    const none = resolvePlannedCapacity({ ...ready, capacityState: settled, teamNames: ['Alpha'], plannedCapacityByTeam: null });
    assert.deepEqual([[...none.noTicketKeys], none.capacityByTeam], [['alpha'], {}], 'editable even before any number is stored');
});

// ---- #323 Task 4: numbers and cards for every displayed Team ------------------------------------------------------

const numbersOf = (sprintId, byTeam) => ({ sprintId, byTeam: Object.fromEntries(Object.entries(byTeam).map(([teamId, value]) => [teamId, { value, source: value == null ? null : 'user' }])) });

test('#323 buildPlannedCapacityByTeam maps every displayed Team, drops ambiguous and unresolved keys, and ignores another Sprint', async () => {
    const { buildPlannedCapacityByTeam } = await loadUtils();
    const displayedTeamOptions = [{ id: 't-a', name: 'Alpha' }, { id: 't-b', name: 'R&D Beta' }];
    const plannedCapacity = numbersOf('100', { 't-a': 14, 't-b': 0, 't-x': 9 });
    assert.deepEqual(buildPlannedCapacityByTeam({ plannedCapacity, displayedTeamOptions, sprintId: '100' }), { alpha: 14, beta: 0 }, 'zero is a value; an undisplayed Team adds nothing');
    assert.deepEqual(buildPlannedCapacityByTeam({ plannedCapacity, displayedTeamOptions, sprintId: 100 }), { alpha: 14, beta: 0 }, 'Sprint ids compare as strings');
    assert.equal(buildPlannedCapacityByTeam({ plannedCapacity, displayedTeamOptions, sprintId: '101' }), null, 'another Sprint\'s map is ignored');
    assert.equal(buildPlannedCapacityByTeam({ plannedCapacity: null, displayedTeamOptions, sprintId: '100' }), null);
    assert.equal(buildPlannedCapacityByTeam({ plannedCapacity: numbersOf('100', { 't-a': null }), displayedTeamOptions, sprintId: '100' }), null, 'an absent number yields no entry');
    // Two displayed Teams with one capacity key: neither gets a stored number.
    const ambiguous = [{ id: 't-a', name: 'Alpha' }, { id: 't-a2', name: 'Product - Alpha' }, { id: 't-b', name: 'Beta' }];
    assert.deepEqual(buildPlannedCapacityByTeam({ plannedCapacity: numbersOf('100', { 't-a': 1, 't-a2': 2, 't-b': 3 }), displayedTeamOptions: ambiguous, sprintId: '100' }), { beta: 3 });
    // An unresolved name (the raw-id fallback) or a name with a comma gets no stored number.
    const unresolved = [{ id: 'team-raw', name: 'team-raw' }, { id: 't-c', name: 'Core, Platform' }, { id: 't-b', name: 'Beta' }];
    assert.deepEqual(buildPlannedCapacityByTeam({ plannedCapacity: numbersOf('100', { 'team-raw': 4, 't-c': 5, 't-b': 6 }), displayedTeamOptions: unresolved, sprintId: '100' }), { beta: 6 });
});

test('#323 D3: cards for every displayed Team; selected zero-effort Teams are kept and All Teams follows the Team-selector set', async () => {
    const { buildDisplayedTeamOptions } = await loadUtils();
    const teamOptions = [{ id: 'all', name: 'All Teams' }, { id: 't-a', name: 'Alpha' }, { id: 't-b', name: 'Beta' }, { id: 't-c', name: 'Gamma' }];
    const teamSpTotals = { 't-a': 5 };
    assert.deepEqual(
        buildDisplayedTeamOptions({ teamOptions, isAllTeamsSelected: false, selectedTeamSet: new Set(['t-b']), teamSpTotals, cardTeamIds: ['t-b'] }).map(team => team.id),
        ['t-b'], 'an explicitly selected zero-effort Team keeps its card');
    assert.deepEqual(
        buildDisplayedTeamOptions({ teamOptions, isAllTeamsSelected: true, selectedTeamSet: new Set(), teamSpTotals, cardTeamIds: ['t-a', 't-b'] }).map(team => team.id),
        ['t-a', 't-b'], 'All Teams: the Team-selector set (Sprint work or awaited Stories), not only pointed Teams');
    assert.deepEqual(
        buildDisplayedTeamOptions({ teamOptions, isAllTeamsSelected: false, selectedTeamSet: new Set(['t-a']), teamSpTotals, cardTeamIds: ['t-a', 't-c'] }).map(team => team.id),
        ['t-a'], 'a specific selection never shows an unselected Team');
});

test('#323 buildPlanningCardTeamIds: today\'s set before work is known, the Team-selector set after it', async () => {
    const { buildPlanningCardTeamIds } = await loadUtils();
    const getTeamInfo = task => ({ id: task.fields.teamId, name: task.fields.teamName });
    const teamOptions = [{ id: 'all', name: 'All Teams' }, { id: 't-a', name: 'Alpha' }, { id: 't-b', name: 'Beta' }, { id: 't-c', name: 'Gamma' }, { id: 't-d', name: 'Delta' }];
    const tasks = [
        { key: 'S-1', fields: { customfield_10004: 3, teamId: 't-a', teamName: 'Alpha' } },
        { key: 'S-2', fields: { customfield_10004: 0, teamId: 't-b', teamName: 'Beta' } },
    ];
    const readinessEpics = [{ missingTeams: [{ id: 't-c' }] }];
    const base = { teamOptions, tasks, getTeamInfo, readinessEpics };
    assert.deepEqual(buildPlanningCardTeamIds({ ...base, workKnown: false, selectedTeamIds: ['all'], isAllTeamsSelected: true }), ['t-a'], 'All Teams before work is known: pointed Teams');
    assert.deepEqual(buildPlanningCardTeamIds({ ...base, workKnown: true, selectedTeamIds: ['all'], isAllTeamsSelected: true }), ['t-a', 't-b', 't-c'], 'after: Sprint work or awaited Stories; Delta has neither');
    assert.deepEqual(buildPlanningCardTeamIds({ ...base, workKnown: false, selectedTeamIds: ['t-d', 't-a'], isAllTeamsSelected: false }), ['t-a', 't-d'], 'explicitly selected Teams, before work is known');
    assert.deepEqual(buildPlanningCardTeamIds({ ...base, workKnown: true, selectedTeamIds: ['t-d', 't-a'], isAllTeamsSelected: false }), ['t-a', 't-d'], 'explicitly selected Teams are always kept and never widened');
});

test('#323 substring guard: "Core" never borrows the "Platform Core" ticket or a stored key, displayed or not', async () => {
    const { resolveUniqueCapacityValue, resolveUniqueCapacityTarget, resolvePlannedCapacity } = await loadUtils();
    const capacityByTeam = { 'platform core': 8 };
    const capacityTargetsByTeam = { 'platform core': { state: 'matched', issueKey: 'CAP-9', teamName: 'Platform Core', capacity: 8 } };
    for (const configuredTeamKeys of [new Set(['core', 'platform core']), new Set(['core', 'platform core', 'beta'])]) {
        const options = { configuredTeamKeys };
        assert.deepEqual(resolveUniqueCapacityValue(capacityByTeam, 'Core', options), { matched: false, value: null });
        assert.deepEqual(resolveUniqueCapacityTarget(capacityTargetsByTeam, 'Core', options), { state: 'missing' });
        assert.deepEqual(resolveUniqueCapacityValue(capacityByTeam, 'Platform Core', options), { matched: true, value: 8 }, 'Platform Core still matches its own');
        assert.deepEqual(resolveUniqueCapacityTarget(capacityTargetsByTeam, 'Platform Core', options), capacityTargetsByTeam['platform core']);
    }
    // A zero-effort Team matches exactly only, even when the other key is not a configured Team.
    assert.deepEqual(resolveUniqueCapacityValue(capacityByTeam, 'Core', { exactOnly: true }), { matched: false, value: null });
    assert.deepEqual(resolveUniqueCapacityTarget(capacityTargetsByTeam, 'Core', { exactOnly: true }), { state: 'missing' });
    // Without options the existing containment fallback is unchanged.
    assert.deepEqual(resolveUniqueCapacityValue(capacityByTeam, 'Core'), { matched: true, value: 8 });
    // A stored number merged under "core" is never a substring candidate for another configured Team.
    const merged = { core: 5 };
    assert.deepEqual(resolveUniqueCapacityValue(merged, 'Alpha Core', { configuredTeamKeys: new Set(['core', 'alpha core']) }), { matched: false, value: null });
    // resolvePlannedCapacity: Core has no ticket (editable, its own stored number); Platform Core keeps its Jira number.
    const settled = { capacityByTeam, capacityTargetsByTeam, capacityIssueCount: 1 };
    const configuredTeamKeys = new Set(['core', 'platform core']);
    for (const teamNames of [['Core', 'Platform Core'], ['Core']]) {
        const result = resolvePlannedCapacity({
            capacityEnabled: true, capacityState: settled, teamNames, plannedCapacityByTeam: { core: 3, 'platform core': 4 },
            matchOptions: () => ({ configuredTeamKeys }),
        });
        assert.deepEqual([...result.noTicketKeys], ['core'], JSON.stringify(teamNames));
        assert.deepEqual(result.capacityByTeam, { core: 3 }, JSON.stringify(teamNames));
    }
});

test('#323 D2: zero-effort Teams with capacity count in totals, multiplier and project split; availability ignores Teams with neither', async () => {
    const { buildCapacityTotalsSummary, buildProjectCapacity, buildDisplayedTeamOptions, isCapacityTotalAvailable } = await loadUtils();
    const { buildTeamOptionsForScope } = await import('../frontend/src/teamSelectionUtils.mjs');
    const getTeamInfo = task => ({ id: task.fields.teamId, name: task.fields.teamName });
    // Team A comes from both the catalog and the tasks; it appears (and counts) once.
    const tasks = [{ key: 'S-1', fields: { customfield_10004: 5, teamId: 't-a', teamName: 'Alpha' } }, { key: 'S-2', fields: { customfield_10004: 0, teamId: 't-z', teamName: 'Zero' } }];
    const teamOptions = buildTeamOptionsForScope({ capacityTasks: tasks, activeGroupTeamIds: ['t-a', 't-z', 't-a'], teamNameLookup: { 't-a': 'Alpha' }, getTeamInfo });
    const displayed = buildDisplayedTeamOptions({ teamOptions, isAllTeamsSelected: true, selectedTeamSet: new Set(), teamSpTotals: { 't-a': 5 }, cardTeamIds: ['t-a', 't-z'] });
    assert.deepEqual(displayed, [{ id: 't-a', name: 'Alpha' }, { id: 't-z', name: 'Zero' }]);
    const capacity = { Alpha: 10, Zero: 6 };
    const summary = buildCapacityTotalsSummary({ capacityEnabled: true, displayedTeamOptions: displayed, getTeamCapacity: name => capacity[name] || 0, excludedCapacityByTeamId: {}, capacityMultiplier: 0.7 });
    assert.equal(summary.totalCapacityBase, 16, 'the zero-effort Team\'s capacity counts');
    assert.ok(Math.abs(summary.totalCapacityAdjusted - 11.2) < 1e-9, 'the multiplier applies to it');
    const split = buildProjectCapacity({ showPlanning: true, capacityEnabled: true, displayedTeamOptions: displayed, selectedTeamProjectStats: { 't-a': { product: 5, tech: 0 } },
        getTeamNetCapacity: team => capacity[team.name] || 0, capacitySplit: { product: 0.7, tech: 0.3 }, showProduct: true, showTech: true });
    assert.ok(Math.abs(split.PRODUCT - 11.2) < 1e-9 && Math.abs(split.TECH - 4.8) < 1e-9, JSON.stringify(split));
    // Jira-only totals over pointed Teams are unchanged by D3.
    const pointed = buildDisplayedTeamOptions({ teamOptions, isAllTeamsSelected: true, selectedTeamSet: new Set(), teamSpTotals: { 't-a': 5 } });
    assert.equal(buildCapacityTotalsSummary({ capacityEnabled: true, displayedTeamOptions: pointed, getTeamCapacity: name => capacity[name] || 0, excludedCapacityByTeamId: {}, capacityMultiplier: 1 }).totalCapacityBase, 10);
    // "Capacity:" availability: only Teams with effort or a capacity value are judged.
    const entry = (hasEffort, hasCapacityValue) => ({ hasEffort, hasCapacityValue });
    assert.equal(isCapacityTotalAvailable([entry(true, true), entry(false, false)]), true, 'a zero-effort Team with no number does not make it unavailable');
    assert.equal(isCapacityTotalAvailable([entry(true, true), entry(false, true)]), true);
    assert.equal(isCapacityTotalAvailable([entry(true, true), entry(true, false)]), false, 'a pointed Team with no number does');
    assert.equal(isCapacityTotalAvailable([entry(false, false)]), false, 'nothing to judge');
    assert.equal(isCapacityTotalAvailable([]), false);
});


test('#323 duplicate normalized Team names cannot regain stored capacity or pencil eligibility after mapping', async () => {
    const { buildPlannedCapacityByTeam, resolvePlannedCapacity, normalizeCapacityKey } = await loadUtils();
    const displayedTeamOptions = [
        { id: 't-a', name: 'Alpha' }, { id: 't-b', name: 'Product - Alpha' },
        { id: 't-c', name: 'Beta' }, { id: 't-d', name: 'Gamma' },
    ];
    for (const duplicateValues of [[14, 6], [null, null]]) {
        const plannedCapacityByTeam = buildPlannedCapacityByTeam({
            sprintId: 'q1', displayedTeamOptions,
            plannedCapacity: { sprintId: 'q1', byTeam: {
                't-a': { value: duplicateValues[0] }, 't-b': { value: duplicateValues[1] },
                't-c': { value: 0 }, 't-d': { value: 9 },
            } },
        });
        assert.deepEqual(plannedCapacityByTeam, { beta: 0, gamma: 9 });
        for (const alphaTarget of [{}, { alpha: { state: 'matched', issueKey: 'CAP-1', teamName: 'Alpha', capacity: null } }]) {
            const result = resolvePlannedCapacity({
                capacityEnabled: true, plannedCapacityByTeam,
                teamNames: displayedTeamOptions.map(team => team.name),
                capacityState: { capacityByTeam: { gamma: 20 }, capacityTargetsByTeam: {
                    ...alphaTarget, gamma: { state: 'matched', issueKey: 'CAP-2', teamName: 'Gamma', capacity: 20 },
                }, capacityIssueCount: Object.keys(alphaTarget).length + 1 },
            });
            assert.deepEqual(displayedTeamOptions.map(team => result.noTicketKeys.has(normalizeCapacityKey(team.name))),
                [false, false, true, false], 'both colliding names stay ineligible; the valid no-ticket Team remains editable');
            assert.deepEqual([...result.fallbackKeys], ['beta']);
            assert.deepEqual(result.capacityByTeam, { beta: 0 }, 'zero survives and Jira takes precedence over the stored Gamma number');
        }
    }
});

test('previous Planning capacity uses the nearest earlier quarter, dates within a quarter, and refuses ambiguous catalogs', async () => {
    const { rankPreviousCapacitySprint } = await loadUtils();
    const earlier = { id: '90', name: '2026Q2', startDate: '2026-04-01' };
    const previous = { id: '2', name: '2026Q3', startDate: '2026-07-01' };
    const current = { id: '1', name: '2026Q4', startDate: '2026-10-01' };
    assert.equal(rankPreviousCapacitySprint([[current, earlier, previous]], current.name).sprint, previous);
    assert.equal(rankPreviousCapacitySprint([[current, previous]], '2027Q1').sprint, current);
    assert.equal(rankPreviousCapacitySprint([[current]], current.name).sprint, null);
    assert.equal(rankPreviousCapacitySprint([[previous]], 'Unscheduled').sprint, null);
    assert.equal(rankPreviousCapacitySprint([[previous, { ...previous, id: '3' }]], current.name).sprint, null);
    assert.equal(rankPreviousCapacitySprint([[previous, { ...previous, id: '3', startDate: '2026-08-01' }]], current.name).sprint?.id, '3');
    const active = { ...earlier, state: 'active' };
    assert.equal(rankPreviousCapacitySprint([[current, active, previous]], current.name).sprint, active, 'the one active earlier Sprint wins over a nearer quarter');
    assert.equal(rankPreviousCapacitySprint([[current, active, { ...previous, state: 'active' }]], current.name).sprint?.id, previous.id, 'several active Sprints fall back to the nearest quarter');
    assert.equal(rankPreviousCapacitySprint([[{ ...current, state: 'active' }, previous]], current.name).sprint, previous, 'the selected Sprint itself is never the source');
});

test('previous Planning capacity keeps raw Jira precision and zero, falls back to stored values and never copies another Team or ambiguous ticket', async () => {
    const { previousPlanningCapacityValue } = await loadUtils();
    const payload = { capacities: { 'R&D Alpha': 20.5 }, entries: [{ teamName: 'R&D Alpha', issueKey: 'CAP-1', capacity: 20.5 }] };
    assert.equal(previousPlanningCapacityValue(payload, 'Alpha', [{ id: 'id-Alpha', name: 'Alpha' }, { id: 'id-Beta', name: 'Beta' }], 12), 20.5);
    assert.equal(previousPlanningCapacityValue({ capacities: { Alpha: 0 }, entries: [{ teamName: 'Alpha', issueKey: 'CAP-1', capacity: 0 }] }, 'Alpha', [{ id: 'id-Alpha', name: 'Alpha' }], 12), 0);
    assert.equal(previousPlanningCapacityValue(payload, 'Beta', [{ id: 'id-Alpha', name: 'Alpha' }, { id: 'id-Beta', name: 'Beta' }]), null);
    assert.equal(previousPlanningCapacityValue({ capacities: {}, entries: [] }, 'Alpha', [{ id: 'id-Alpha', name: 'Alpha' }], 12), 12);
    assert.equal(previousPlanningCapacityValue({ capacities: {}, entries: [{ teamName: 'Alpha', issueKey: 'CAP-1', capacity: null }] }, 'Alpha', [{ id: 'id-Alpha', name: 'Alpha' }], 12), 12);
    assert.equal(previousPlanningCapacityValue({ ...payload, entries: [...payload.entries, { teamName: 'Alpha', issueKey: 'CAP-2', capacity: 8 }] }, 'Alpha', [{ id: 'id-Alpha', name: 'Alpha' }], 12), 12);
    assert.equal(previousPlanningCapacityValue(payload, 'Alpha', [{ id: 'id-Alpha', name: 'Alpha' }, { id: 'id-RDAlpha', name: 'R&D Alpha' }], 12), 12);
});

test('previous-Sprint prefill reads Jira with the normalized Team name the Sprint read sends', async () => {
    const { build } = require('esbuild');
    const bundle = await build({ entryPoints: ['frontend/src/eng/useEngCapacity.js'], bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'error', jsx: 'automatic' });
    const realFetch = globalThis.fetch;
    let requested = '';
    globalThis.fetch = async (url) => { requested = String(url); return { ok: true, json: async () => ({ enabled: true, capacities: {}, entries: [] }) }; };
    try {
        const { readPlanningCapacity } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`);
        await readPlanningCapacity('http://backend.test', '2026Q4', 'R&D Data Science');
    } finally {
        globalThis.fetch = realFetch;
    }
    const params = new URL(requested).searchParams;
    assert.equal(params.get('sprint'), '2026Q4');
    assert.equal(params.get('teams'), 'Data Science', 'Jira phrase-searches "Team info <Sprint> - <name>"; the raw "R&D …" name misses tickets titled without it');
});

// Cross-configuration prefill (docs/plans/DONE-planning-capacity-prefill-cross-configuration.md, T1). Expected RED until
// T2/T3 add `rankPreviousCapacitySprint(catalogs, sprintName)` (catalogs: one validated Sprint array per
// configuration) and make `previousPlanningCapacityValue(payload, teamName, members, stored)` take the complete `{ id, name }`
// membership of the active Department group instead of the displayed names.
test('combined-catalog lookup: the one active earlier Sprint wins over a nearer closed quarter', async () => {
    const { rankPreviousCapacitySprint } = await loadUtils();
    const active = { id: '10', name: '2026Q2', state: 'active', startDate: '2026-04-01' };
    const nearer = { id: '11', name: '2026Q4', state: 'closed', startDate: '2026-10-01' };
    const current = { id: '20', name: '2027Q1', state: 'future', startDate: '2027-01-04' };
    assert.equal(rankPreviousCapacitySprint([[active, nearer], [current]], '2027Q1').sprint?.id, '10');
    assert.equal(rankPreviousCapacitySprint([[nearer], [current]], '2027Q1').sprint?.id, '11', 'no active Sprint: the nearest earlier quarter');
});

test('combined-catalog lookup: several active earlier Sprints fall back to the nearest quarter', async () => {
    const { rankPreviousCapacitySprint } = await loadUtils();
    const catalogs = [
        [{ id: '10', name: '2026Q2', state: 'active', startDate: '2026-04-01' }, { id: '12', name: '2026Q3', state: 'active', startDate: '2026-07-01' }],
        [{ id: '11', name: '2026Q4', state: 'closed', startDate: '2026-10-01' }],
    ];
    assert.equal(rankPreviousCapacitySprint(catalogs, '2027Q1').sprint?.id, '11');
});

test('combined-catalog lookup fails closed on equally ranked candidates, including a three-way tie', async () => {
    const { rankPreviousCapacitySprint } = await loadUtils();
    const tied = id => ({ id, name: '2026Q4', state: 'closed', startDate: '2026-10-01' });
    assert.equal(rankPreviousCapacitySprint([[tied('1')], [tied('2')]], '2027Q1').sprint, null);
    assert.equal(rankPreviousCapacitySprint([[tied('1')], [tied('2')], [tied('3')]], '2027Q1').sprint, null);
    assert.equal(rankPreviousCapacitySprint([[tied('1')], [tied('2')], [{ ...tied('3'), startDate: '2026-10-08' }]], '2027Q1').sprint?.id, '3', 'a later start date within the quarter breaks the tie');
});

test('combined-catalog lookup counts a Sprint repeated across catalogs once and fails closed on an identity conflict', async () => {
    const { rankPreviousCapacitySprint } = await loadUtils();
    const earlier = { id: '11', name: '2026Q4', state: 'closed', startDate: '2026-10-01' };
    assert.equal(rankPreviousCapacitySprint([[earlier], [{ ...earlier, id: 11 }]], '2027Q1').sprint?.id, '11');
    for (const conflict of [{ name: '2026Q3' }, { state: 'active' }, { startDate: '2026-10-02' }]) {
        assert.equal(rankPreviousCapacitySprint([[earlier], [{ ...earlier, ...conflict }]], '2027Q1').sprint, null, JSON.stringify(conflict));
    }
});

test('combined-catalog lookup never selects the current or a later quarter', async () => {
    const { rankPreviousCapacitySprint } = await loadUtils();
    const catalogs = [[{ id: '11', name: '2026Q4', state: 'active', startDate: '2026-10-01' }], [{ id: '20', name: '2027Q1', state: 'future', startDate: '2027-01-04' }, { id: '21', name: '2027Q2', state: 'future', startDate: '2027-04-05' }]];
    assert.equal(rankPreviousCapacitySprint(catalogs, '2026Q4').sprint, null);
    assert.equal(rankPreviousCapacitySprint(catalogs, '2027Q1').sprint?.id, '11');
    assert.equal(rankPreviousCapacitySprint([[{ id: '21', name: '2027Q2', state: 'future', startDate: '2027-04-05' }]], '2027Q1').sprint, null);
    assert.equal(rankPreviousCapacitySprint([], '2027Q1').sprint, null);
    assert.equal(rankPreviousCapacitySprint(catalogs, 'Unscheduled').sprint, null);
});

test('previous capacity value takes the complete {id, name} membership: configured hidden Teams, duplicate ids and colliding names', async () => {
    const { previousPlanningCapacityValue } = await loadUtils();
    const payload = { capacities: { Alpha: 20.5 }, entries: [{ teamName: 'Alpha', issueKey: 'CAP-1', capacity: 20.5 }] };
    const alpha = { id: 'team-alpha', name: 'Alpha' };
    const beta = { id: 'team-beta', name: 'Beta' };
    assert.equal(previousPlanningCapacityValue(payload, 'Alpha', [alpha, beta], 12), 20.5);
    assert.equal(previousPlanningCapacityValue(payload, 'Alpha', [alpha, { ...alpha }, beta], 12), 20.5, 'repeated references to the same id count once');
    assert.equal(previousPlanningCapacityValue(payload, 'Alpha', [alpha, { id: 'team-hidden', name: 'R&D Alpha' }], 12), 12, 'a configured Team that is not displayed still collides');
    assert.equal(previousPlanningCapacityValue(payload, 'Alpha', [alpha, { id: 'team-other', name: 'Tech - Alpha' }], 12), 12, 'distinct ids normalizing alike: no prefill');
    assert.equal(previousPlanningCapacityValue(payload, 'Alpha', [beta], 12), 12, 'a Team outside the membership is never prefilled');
});

test('previous capacity value fails closed on an unresolved membership name and keeps zero and full precision', async () => {
    const { previousPlanningCapacityValue } = await loadUtils();
    const payload = { capacities: { Alpha: 20.5 }, entries: [{ teamName: 'Alpha', issueKey: 'CAP-1', capacity: 20.5 }] };
    const alpha = { id: 'team-alpha', name: 'Alpha' };
    for (const unresolved of [{ id: 'team-x', name: 'team-x' }, { id: 'team-y', name: '' }, { id: 'team-z', name: null }, { id: 'team-c', name: 'A, B' }]) {
        assert.equal(previousPlanningCapacityValue(payload, 'Alpha', [alpha, unresolved], 12), 12, JSON.stringify(unresolved));
    }
    assert.equal(previousPlanningCapacityValue(payload, 'Alpha', [{ id: 'team-alpha', name: 'team-alpha' }], 12), 12, 'a raw-id name is not a name');
    const zero = { capacities: { Alpha: 0 }, entries: [{ teamName: 'Alpha', issueKey: 'CAP-1', capacity: 0 }] };
    assert.equal(previousPlanningCapacityValue(zero, 'Alpha', [alpha], 12), 0);
    const fractional = { capacities: { Alpha: 20.555 }, entries: [{ teamName: 'Alpha', issueKey: 'CAP-1', capacity: 20.555 }] };
    assert.equal(previousPlanningCapacityValue(fractional, 'Alpha', [alpha], 12), 20.555);
    const duplicated = { ...payload, entries: [...payload.entries, { teamName: 'Alpha', issueKey: 'CAP-2', capacity: 8 }] };
    assert.equal(previousPlanningCapacityValue(duplicated, 'Alpha', [alpha], 12), 12, 'two tickets for one Team: no prefill');
});

test('a reverted save of a blank ticket removes its number; any other null capacity is still refused', async () => {
    const { applyCapacitySaveResult } = await loadUtils();
    const state = {
        capacityByTeam: { alpha: 4 },
        capacityTargetsByTeam: { alpha: { state: 'matched', issueKey: 'CAP-1', teamName: 'Alpha', capacity: 4 } },
        capacityIssueCount: 1, mutationEnabled: true, scopeSignature: 'scope',
    };
    const reverted = applyCapacitySaveResult(state, { issueKey: 'CAP-1', teamName: 'Alpha', capacity: null, result: 'reverted' });
    assert.deepEqual(reverted.capacityByTeam, {});
    assert.equal(reverted.capacityTargetsByTeam.alpha.capacity, null);
    assert.equal(reverted.capacityTargetsByTeam.alpha.state, 'matched');
    assert.deepEqual(state.capacityByTeam, { alpha: 4 }, 'immutable');
    assert.equal(applyCapacitySaveResult(state, { issueKey: 'CAP-1', teamName: 'Alpha', capacity: null, result: 'success' }), state);
    assert.equal(applyCapacitySaveResult(state, { issueKey: 'CAP-1', teamName: 'Alpha', capacity: null }), state);
});

test('overlayPendingCapacity lays an open save back on a fresh read and leaves everything else as read', async () => {
    const { overlayPendingCapacity } = await loadUtils();
    const payload = {
        enabled: true, mutationEnabled: true, sprint: '2026Q2',
        capacities: { Alpha: 5.5, Beta: 0 },
        entries: [
            { teamName: 'Alpha', issueKey: 'CAP-1', capacity: 5.5 },
            { teamName: 'Beta', issueKey: 'CAP-2', capacity: 0 },
            { teamName: 'Gamma', issueKey: 'CAP-3', capacity: null },
        ],
    };
    const overlaid = overlayPendingCapacity(payload, [
        { issueKey: 'CAP-1', teamName: 'Alpha', capacity: 10.5 },
        { issueKey: 'CAP-3', teamName: 'Gamma', capacity: 4 },
        { issueKey: 'CAP-9', teamName: 'Missing', capacity: 1 },
    ]);
    assert.deepEqual(overlaid.capacities, { Alpha: 10.5, Beta: 0, Gamma: 4 });
    assert.deepEqual(overlaid.entries.map(entry => entry.capacity), [10.5, 0, 4]);
    assert.equal(payload.capacities.Alpha, 5.5, 'the read is not mutated');
    assert.equal(overlayPendingCapacity(payload, []), payload);
    const disabled = { enabled: false };
    assert.equal(overlayPendingCapacity(disabled, [{ issueKey: 'CAP-1', teamName: 'Alpha', capacity: 1 }]), disabled);
});
