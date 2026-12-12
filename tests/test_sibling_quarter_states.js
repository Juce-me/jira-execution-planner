const test = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../frontend/src/workStructure/useSiblingQuarterStates.js');
const LEGACY = { id: 'legacy', name: 'Legacy', revision: 3, digest: 'd3', model: 'legacy', fromQuarter: null, throughQuarter: '2026Q4' };
const DELIVERY = { id: 'delivery', name: 'DELIVERY', revision: 2, model: 'rnd_2027', fromQuarter: '2027Q1', throughQuarter: null };
const viewing = summary => ({ id: summary.id, revision: summary.revision, quarter: summary.fromQuarter || summary.throughQuarter });

test('siblings are the other configurations, each keyed by its own catalog identity', async () => {
    const { siblingCatalogs } = await load();
    const catalogs = siblingCatalogs([LEGACY, DELIVERY], viewing(DELIVERY));
    assert.deepEqual(catalogs.map(({ key, id }) => [key, id]), [['legacy|3|d3', 'legacy']]);
    assert.equal(catalogs[0].context.quarter, '2026Q4');
    assert.deepEqual(siblingCatalogs([LEGACY, DELIVERY], viewing(LEGACY)).map(({ id }) => id), ['delivery']);
});

test('a catalog answer gives each quarter its best state from the sibling\'s own rows; a non-catalog body is no observation', async () => {
    const { siblingStatesFromBody } = await load();
    const body = { sprints: [
        { id: 1, name: '2026Q3', state: 'future', configurationId: 'legacy' },
        { id: 2, name: '2026Q3', state: 'closed', configurationId: 'legacy' },
        { id: 3, name: '2026Q4', state: 'active', configurationId: 'legacy' },
        { id: 9, name: '2027Q1', state: 'future', configurationId: 'delivery' },
        { id: 4, name: 'Team sprint 7', state: 'active', configurationId: 'legacy' },
    ] };
    assert.deepEqual(siblingStatesFromBody(body, 'legacy'), { '2026Q3': 'closed', '2026Q4': 'active' });
    assert.deepEqual(siblingStatesFromBody({ sprints: [] }, 'legacy'), {}, 'a complete empty catalog observes nothing');
    assert.equal(siblingStatesFromBody({ error: 'jira_unavailable' }, 'legacy'), null);
});

test('only the current catalog identity is visible: a revision change or a context switch drops the old quarters', async () => {
    const { siblingCatalogs, visibleSiblingStates } = await load();
    const observations = { 'legacy|3|d3': { '2026Q4': 'active' }, 'legacy|2|d2': { '2026Q1': 'closed' }, 'delivery|2|': { '2027Q1': 'future' } };
    assert.deepEqual(visibleSiblingStates(observations, siblingCatalogs([LEGACY, DELIVERY], viewing(DELIVERY))), { '2026Q4': 'active' });
    assert.deepEqual(visibleSiblingStates(observations, siblingCatalogs([LEGACY, DELIVERY], viewing(LEGACY))), { '2027Q1': 'future' });
    const bumped = siblingCatalogs([{ ...LEGACY, revision: 4, digest: 'd4' }, DELIVERY], viewing(DELIVERY));
    assert.deepEqual(visibleSiblingStates(observations, bumped), {}, 'a new revision shows nothing until its own answer arrives');
});

test('My Team (#311): the hook returns {states, rows, settled}; rows are each current sibling\'s own catalog rows, settled once every sibling answered or failed', async () => {
    const path = require('node:path');
    const { mountBundledHook } = require('./react_hook_harness');
    const THIRD = { id: 'third', name: 'Third', revision: 1, digest: 'd1', model: 'rnd_2027', fromQuarter: '2028Q1', throughQuarter: null };
    const answers = new Map();
    const hook = mountBundledHook({
        entry: path.resolve('frontend/src/workStructure/useSiblingQuarterStates.js'), exportName: 'useSiblingQuarterStates',
        makeProps: () => ({
            summaries: [LEGACY, DELIVERY, THIRD], currentContext: viewing(DELIVERY),
            read: context => new Promise((resolve, reject) => answers.set(context.id, { resolve, reject })),
        }),
    });
    let result = hook.render();
    assert.deepEqual(result, { states: {}, rows: [], settled: false }, 'nothing observed and not settled before any sibling answered');
    answers.get('legacy').resolve({ ok: true, json: async () => ({ sprints: [
        { id: 11, name: '2026Q4', state: 'active', configurationId: 'legacy', extra: 'dropped' },
        { id: 12, name: '2026Q4', state: 'future', configurationId: 'other' },
    ] }) });
    await new Promise(resolve => setImmediate(resolve));
    result = hook.render();
    assert.deepEqual(result.rows, [{ id: 11, name: '2026Q4', state: 'active', configurationId: 'legacy' }]);
    assert.deepEqual(result.states, { '2026Q4': 'active' });
    assert.equal(result.settled, false, 'the third sibling has not answered yet');
    answers.get('third').reject(new Error('jira_unavailable'));
    await new Promise(resolve => setImmediate(resolve));
    result = hook.render();
    assert.equal(result.settled, true, 'a failed sibling read counts as answered');
    assert.deepEqual(result.rows.map(row => row.id), [11], 'a failed read contributes no rows');
    hook.unmount();
});
