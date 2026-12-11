const test = require('node:test');
const assert = require('node:assert/strict');

// #311 Task 4: the immutable Sprint context admitted once per rendered My Team scope. Synthetic data only.
const load = () => import('../frontend/src/myTeam/sprintContext.js');

const LEGACY = { id: 'cfg-legacy', revision: 3, quarter: '2026Q3', digest: null };
const DELIVERY = { id: 'cfg-delivery', revision: 1, quarter: '2026Q4', digest: 'a'.repeat(32) };

test('the admitted context is frozen and carries the five fields', async () => {
    const { admitSprintContext } = await load();
    const context = admitSprintContext({ sprintValue: '2026Q4', sprintId: 41, workConfiguration: DELIVERY, teamId: 'team-a1', generation: 2 });
    assert.deepEqual({ ...context }, { sprintValue: '2026Q4', sprintId: '41', workConfiguration: DELIVERY, teamId: 'team-a1', generation: 2 });
    assert.ok(Object.isFrozen(context));
    assert.throws(() => { 'use strict'; context.teamId = 'other'; });
});

test('mixed Legacy and DELIVERY Sprints key apart even with the same Team and Sprint id', async () => {
    const { admitSprintContext, sprintContextKey } = await load();
    const legacy = admitSprintContext({ sprintValue: '2026Q3', sprintId: 40, workConfiguration: LEGACY, teamId: 'team-a1' });
    const delivery = admitSprintContext({ sprintValue: '2026Q3', sprintId: 40, workConfiguration: { ...LEGACY, id: 'cfg-delivery' }, teamId: 'team-a1' });
    assert.notEqual(sprintContextKey(legacy), sprintContextKey(delivery));
    // An unpromoted workspace has no work configuration: still a valid context.
    assert.equal(admitSprintContext({ sprintValue: '2026Q3', sprintId: 40, workConfiguration: null, teamId: 'team-a1' }).workConfiguration, null);
});

test('a closed or missing Sprint and a value-only Sprint have no admitted id', async () => {
    const { admitSprintContext } = await load();
    // A closed Sprint is admitted like any other (any Sprint, closed ones included).
    assert.equal(admitSprintContext({ sprintValue: '2026Q1', sprintId: '7', teamId: 't' }).sprintId, '7');
    for (const sprintId of [null, undefined, '', 'abc', '2026Q4', -1, 1.5]) {
        assert.equal(admitSprintContext({ sprintValue: '2026Q4', sprintId, teamId: 't' }).sprintId, null, String(sprintId));
    }
    const { idBoundState } = await load();
    assert.equal(idBoundState(admitSprintContext({ sprintValue: '2026Q4', sprintId: null, teamId: 't' })), 'unavailable_for_sprint');
    assert.equal(idBoundState(admitSprintContext({ sprintValue: '2026Q4', sprintId: 41, teamId: 't' })), 'admitted');
    assert.equal(idBoundState(admitSprintContext({ sprintValue: '2026Q4', sprintId: 41, teamId: null })), 'no_team');
});

test('the Sprint phase follows the value order, never the Jira state', async () => {
    const { sprintPhase } = await load();
    assert.equal(sprintPhase('2026Q4', '2026Q4'), 'current');
    assert.equal(sprintPhase('2026Q3', '2026Q4'), 'previous');
    assert.equal(sprintPhase('2027Q1', '2026Q4'), 'future');
    assert.equal(sprintPhase('2025Q4', '2026Q1'), 'previous', 'year order wins over the quarter digit');
    // No active Sprint: the phase is unknown ("Sprint state unavailable" is the page state's job).
    assert.equal(sprintPhase('2026Q4', null), null);
    assert.equal(sprintPhase('legacy name', '2026Q4'), null);
});

test('a late response after a scope change is discarded', async () => {
    const { admitSprintContext, isCurrentContext } = await load();
    const first = admitSprintContext({ sprintValue: '2026Q4', sprintId: 41, teamId: 'team-a1', generation: 1 });
    const same = admitSprintContext({ sprintValue: '2026Q4', sprintId: 41, teamId: 'team-a1', generation: 1 });
    const otherTeam = admitSprintContext({ sprintValue: '2026Q4', sprintId: 41, teamId: 'team-a2', generation: 1 });
    const otherSprint = admitSprintContext({ sprintValue: '2026Q3', sprintId: 40, teamId: 'team-a1', generation: 1 });
    assert.ok(isCurrentContext(first, same));
    assert.ok(!isCurrentContext(first, otherTeam));
    assert.ok(!isCurrentContext(first, otherSprint));
    assert.ok(!isCurrentContext(first, null));
});
