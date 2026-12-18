const test = require('node:test');
const assert = require('node:assert/strict');

// #311 Task 4: the capacity bars, the cohort buckets and the People rows (spec sections 6 and 8). Synthetic data only.
const load = () => import('../frontend/src/myTeam/capacityBars.js');
const loadPeople = () => import('../frontend/src/myTeam/myTeamPeople.js');

const BOARD = [
    { id: 'col-todo', name: 'To Do', statuses: ['To Do', 'Backlog'] },
    { id: 'col-review', name: 'Review', statuses: ['In Review'] },
    { id: 'col-progress', name: 'Doing', statuses: ['In Progress'] },
    { id: 'col-done', name: 'Done', statuses: ['Done', 'Closed'] },
];
const person = (id, name) => ({ accountId: `acc-${id}`, displayName: name });
const issue = (key, status, sp, assignee = null) => ({ key, fields: { summary: key, status: { name: status }, customfield_10004: sp, assignee } });

test('scale is the larger of total and capacity; the marker shows only when the total exceeds capacity', async () => {
    const { computeBars } = await load();
    const under = computeBars({ buckets: { done: 22, inProgress: 12, left: 22 }, people: [], unassigned: null, capacity: 60 });
    assert.equal(under.teamScale, 60);
    assert.equal(under.markerAt, null);
    assert.deepEqual(under.delta, { kind: 'free', sp: 4 });
    const over = computeBars({ buckets: { done: 30, inProgress: 20, left: 22 }, people: [], unassigned: null, capacity: 60 });
    assert.equal(over.teamScale, 72);
    assert.equal(over.markerAt, (60 / 72) * 100);
    assert.deepEqual(over.delta, { kind: 'over', sp: 12 });
});

test('equal, zero-capacity and no-capacity branches', async () => {
    const { computeBars } = await load();
    assert.deepEqual(computeBars({ buckets: { done: 10, inProgress: 0, left: 0 }, people: [], capacity: 10 }).delta, { kind: 'equal', sp: 0 });
    const zero = computeBars({ buckets: { done: 2, inProgress: 0, left: 3 }, people: [], capacity: 0 });
    assert.deepEqual(zero.delta, { kind: 'zero_capacity', sp: 5 });
    assert.equal(zero.teamScale, 5);
    assert.equal(computeBars({ buckets: { done: 2, inProgress: 0, left: 3 }, people: [], capacity: null }).delta, null);
});

test('test_zero_is_not_unavailable', async () => {
    const { computeBars } = await load();
    const bars = computeBars({ buckets: { done: 0, inProgress: 0, left: 0 }, people: [], capacity: 0 });
    assert.deepEqual(bars.delta, { kind: 'zero_capacity', sp: 0 });
    assert.equal(bars.segments.length, 0, 'a 0 SP segment draws nothing');
});

test('thin segments keep their values for hover', async () => {
    const { computeBars } = await load();
    const bars = computeBars({ buckets: { done: 1, inProgress: 0, left: 59 }, people: [], capacity: 60 });
    assert.deepEqual(bars.segments.map((segment) => segment.key), ['done', 'left'], 'a 0 SP segment draws nothing');
    const done = bars.segments[0];
    assert.equal(done.sp, 1);
    assert.equal(bars.segments[1].sp, 59);
});

test('future Sprint: taken (done + in progress) in blue and the rest in grey', async () => {
    const { computeBars } = await load();
    const bars = computeBars({ buckets: { done: 4, inProgress: 6, left: 20 }, people: [], capacity: 25, phase: 'future' });
    assert.deepEqual(bars.segments.map((segment) => [segment.key, segment.sp]), [['taken', 10], ['left', 20]]);
    assert.equal(bars.markerAt, (25 / 30) * 100);
});

test('dominant Unassigned sets the scale without clipping', async () => {
    const { computeBars } = await load();
    const people = [{ accountId: 'a', total: 8 }, { accountId: 'b', total: 2 }, { accountId: 'c', total: 0 }];
    const bars = computeBars({ buckets: { done: 0, inProgress: 0, left: 30 }, people, unassigned: { total: 20 }, capacity: 60 });
    assert.equal(bars.personScale, 20);
    assert.equal(bars.personWidth(8), 40);
    assert.equal(bars.personWidth(2), 10);
    assert.equal(bars.personWidth(20), 100);
    assert.equal(bars.personWidth(0), 0);
});

test('only-Unassigned and all-zero cohorts', async () => {
    const { computeBars } = await load();
    assert.equal(computeBars({ buckets: { done: 0, inProgress: 0, left: 9 }, people: [{ accountId: 'a', total: 0 }], unassigned: { total: 9 }, capacity: 10 }).personScale, 9);
    const empty = computeBars({ buckets: { done: 0, inProgress: 0, left: 0 }, people: [], unassigned: { total: 0 }, capacity: 10 });
    assert.equal(empty.personScale, 0);
    assert.equal(empty.total, 0);
    assert.equal(empty.personWidth(0), 0);
});

test('buckets follow the Department board mapping: first column Left, last Done, the rest In progress', async () => {
    const { aggregateCohort } = await load();
    const cohort = aggregateCohort([
        issue('S-1', 'Backlog', 3), issue('S-2', 'In Review', 2), issue('S-3', 'In Progress', 5), issue('S-4', 'Closed', 8), issue('S-5', 'Unknown', 1),
    ], { boardColumns: BOARD });
    assert.deepEqual(cohort.team, { done: 8, inProgress: 7, left: 4, total: 19 });
});

test('with no board configured the default To Do / In Progress / Done rule applies; missing Story Points are null, not 0', async () => {
    const { aggregateCohort, storyPointsOf } = await load();
    assert.equal(storyPointsOf(issue('S-1', 'To Do', null)), null);
    assert.equal(storyPointsOf(issue('S-1', 'To Do', '')), null);
    assert.equal(storyPointsOf(issue('S-1', 'To Do', 0)), 0);
    const cohort = aggregateCohort([issue('S-1', 'To Do', 3), issue('S-2', 'In Progress', 2), issue('S-3', 'Done', 5), issue('S-4', 'Done', null)], { boardColumns: [] });
    assert.deepEqual(cohort.team, { done: 5, inProgress: 2, left: 3, total: 10 });
    assert.equal(cohort.missingStoryPoints, 1);
    // Only Done statuses observed: still Done, never Left.
    assert.deepEqual(aggregateCohort([issue('S-1', 'Done', 4)], { boardColumns: [] }).team, { done: 4, inProgress: 0, left: 0, total: 4 });
});

test('test_person_numbers_plus_unassigned_equal_team_total', async () => {
    const { aggregateCohort, buildPeopleRows } = await load();
    const a = person('a', 'Person A'); const c = person('c', 'Person C'); const x = person('x', 'Person X');
    const cohort = aggregateCohort([
        issue('S-1', 'To Do', 3, a), issue('S-2', 'In Progress', 2, a), issue('S-3', 'Done', 5, c), issue('S-4', 'Done', 4, null), issue('S-5', 'To Do', 6, x),
    ], { boardColumns: [] });
    const rows = buildPeopleRows({ roster: { rosterStatus: 'ok', people: [{ ...a, roles: ['team_lead'] }, { ...c, roles: ['member'] }] }, cohort });
    const named = rows.filter((row) => !row.unassigned);
    const unassigned = rows.find((row) => row.unassigned);
    assert.equal(named.reduce((sum, row) => sum + row.total, 0) + unassigned.total, cohort.team.total);
    assert.equal(unassigned.total, 4);
});

test('test_assignee_join_exact_id_preserves_unmatched_contributors', async () => {
    const { aggregateCohort, buildPeopleRows } = await load();
    const cohort = aggregateCohort([issue('S-1', 'To Do', 3, person('a', 'Person A')), issue('S-2', 'To Do', 2, { accountId: 'acc-A', displayName: 'Person A' })], { boardColumns: [] });
    const rows = buildPeopleRows({ roster: { rosterStatus: 'ok', people: [{ accountId: 'acc-a', displayName: 'Person A', roles: ['member'] }, { accountId: 'acc-b', displayName: 'Person B', roles: ['member'] }] }, cohort });
    const byId = Object.fromEntries(rows.filter((row) => !row.unassigned).map((row) => [row.accountId, row]));
    assert.equal(byId['acc-a'].total, 3);
    assert.equal(byId['acc-A'].total, 2, 'a different id is a different person, never merged by name');
    assert.equal(byId['acc-A'].notInRoster, true);
    assert.equal(byId['acc-b'].total, 0, 'a member with no work keeps a row');
});

test('test_people_fall_back_to_work_assignees_when_restricted', async () => {
    const { aggregateCohort, buildPeopleRows } = await load();
    const cohort = aggregateCohort([issue('S-1', 'To Do', 3, person('a', 'Person A'))], { boardColumns: [] });
    for (const roster of [{ rosterStatus: 'restricted', people: [], lead: { accountId: 'acc-l', displayName: 'Lead' } }, null]) {
        const rows = buildPeopleRows({ roster, cohort });
        const named = rows.filter((row) => !row.unassigned);
        assert.ok(named.some((row) => row.accountId === 'acc-a' && row.fromWork && !row.notInRoster));
    }
    // A restricted roster still keeps a readable lead row.
    const restricted = buildPeopleRows({ roster: { rosterStatus: 'restricted', people: [{ accountId: 'acc-l', displayName: 'Lead', roles: ['team_lead'] }] }, cohort });
    assert.ok(restricted.some((row) => row.accountId === 'acc-l' && !row.fromWork));
});

test('test_partial_cohort_labels_totals_at_least', async () => {
    const { cohortCompleteness } = await load();
    assert.equal(cohortCompleteness({ capped: false, complete: true }, 10).partial, false);
    assert.equal(cohortCompleteness({ capped: true, complete: false }, 250).partial, true);
    assert.equal(cohortCompleteness({ capped: false, complete: false }, 10).partial, true);
    assert.equal(cohortCompleteness(undefined, 10).partial, true, 'no evidence proves nothing');
});

test('test_capped_note_says_first_250_but_early_incomplete_note_never_claims_250', async () => {
    const { cohortCompleteness } = await load();
    const capped = cohortCompleteness({ capped: true, complete: false, epicsInScopeComplete: true }, 250);
    assert.equal(capped.kind, 'capped');
    assert.match(capped.note, /Showing the first 250 items/);
    assert.equal(capped.retry, false);
    const early = cohortCompleteness({ capped: false, complete: false, epicsInScopeComplete: true }, 150);
    assert.equal(early.kind, 'incomplete');
    assert.match(early.note, /Some items could not be loaded/);
    assert.match(early.note, /rendered: 150 items/);
    assert.doesNotMatch(early.note, /250/);
    assert.equal(early.retry, true);
});

test('sort by Total, Done, In progress and Left with ties; viewer first; Unassigned last', async () => {
    const { orderPeople } = await loadPeople();
    const rows = [
        { accountId: 'acc-z', displayName: 'Zed', total: 5, done: 1, inProgress: 4, left: 0 },
        { accountId: 'acc-a', displayName: 'Alice', total: 5, done: 5, inProgress: 0, left: 0 },
        { accountId: 'acc-viewer', displayName: 'Viewer', total: 1, done: 0, inProgress: 0, left: 1 },
        { unassigned: true, accountId: null, displayName: 'Unassigned', total: 9, done: 0, inProgress: 0, left: 9 },
    ];
    assert.deepEqual(orderPeople(rows, 'acc-viewer', 'total').map((row) => row.displayName), ['Viewer', 'Alice', 'Zed', 'Unassigned']);
    assert.deepEqual(orderPeople(rows, 'acc-viewer', 'inProgress').map((row) => row.displayName), ['Viewer', 'Zed', 'Alice', 'Unassigned']);
    assert.deepEqual(orderPeople(rows, 'acc-viewer', 'left').map((row) => row.displayName), ['Viewer', 'Alice', 'Zed', 'Unassigned']);
});

test('a lead and delivery owner kept from a restricted roster carry their roles', async () => {
    const { buildPeopleRows } = await load();
    const rows = buildPeopleRows({
        roster: { rosterStatus: 'restricted', people: [], lead: { accountId: 'a', displayName: 'A' }, deliveryOwner: { accountId: 'b', displayName: 'B' } },
        cohort: { people: [], unassigned: null },
    });
    assert.deepEqual(rows.slice(0, 2).map((row) => row.roles), [['team_lead'], ['delivery_owner']]);
});

test('a pending roster labels no row: neither "from work" nor "Not in current roster" until it settles', async () => {
    const { aggregateCohort, buildPeopleRows } = await load();
    const cohort = aggregateCohort([issue('S-1', 'To Do', 3, person('a', 'Person A'))], { boardColumns: [] });
    const rows = buildPeopleRows({ roster: null, rosterPending: true, cohort });
    const row = rows.find((entry) => entry.accountId === 'acc-a');
    assert.ok(row && !row.fromWork && !row.notInRoster);
});

// Completed and current Sprint outcomes: Incomplete and Killed are split out for those phases only (a future Sprint has neither).
test('a completed Sprint splits Incomplete out of Done and counts Killed apart from the total', async () => {
    const { aggregateCohort, computeBars } = await load();
    const issues = [
        issue('K-1', 'Done', 5, person('a', 'A')), issue('K-2', 'Incomplete', 3, person('a', 'A')), issue('K-3', 'Killed', 2, person('a', 'A')),
        issue('K-4', 'In Progress', 4, person('b', 'B')), issue('K-5', 'To Do', 1, null), issue('K-6', 'Killed', 6, null),
    ];
    const completed = aggregateCohort(issues, { phase: 'previous' });
    assert.deepEqual({ done: completed.team.done, incomplete: completed.team.incomplete, inProgress: completed.team.inProgress, left: completed.team.left, killed: completed.team.killed, total: completed.team.total },
        { done: 5, incomplete: 3, inProgress: 4, left: 1, killed: 8, total: 13 });
    const a = completed.people.find((entry) => entry.accountId === 'acc-a');
    assert.deepEqual({ done: a.done, incomplete: a.incomplete, killed: a.killed, total: a.total, issues: a.issues.length }, { done: 5, incomplete: 3, killed: 2, total: 8, issues: 3 });
    assert.equal(completed.unassigned.killed, 6);
    assert.equal(completed.missingStoryPoints, 0);
    // Totals match the unsplit cohort: only Done lost the Incomplete points.
    const plain = aggregateCohort(issues, {});
    assert.equal(plain.team.total, completed.team.total);
    assert.equal(plain.team.done, 8);
    assert.equal(plain.team.incomplete, undefined);
    assert.equal(plain.team.killed, undefined);
    const bars = computeBars({ buckets: completed.team, people: [], capacity: 20, phase: 'previous' });
    assert.deepEqual(bars.segments.map((segment) => [segment.key, segment.sp]), [['done', 5], ['incomplete', 3], ['inProgress', 4], ['left', 1], ['killed', 8]]);
    assert.equal(bars.total, 13);
    assert.equal(bars.killed, 8);
    assert.equal(bars.teamScale, 21);
    assert.equal(bars.markerAt, null);
    assert.deepEqual(bars.delta, { kind: 'free', sp: 7 });
});

test('the current Sprint splits the outcomes like a completed one', async () => {
    const { aggregateCohort, computeBars } = await load();
    const issues = [issue('K-1', 'Done', 5), issue('K-2', 'Incomplete', 3), issue('K-3', 'Killed', 2), issue('K-4', 'In Progress', 4)];
    const cohort = aggregateCohort(issues, { phase: 'current' });
    assert.deepEqual([cohort.team.done, cohort.team.incomplete, cohort.team.killed, cohort.team.total], [5, 3, 2, 12]);
    const bars = computeBars({ buckets: cohort.team, people: [], capacity: null, phase: 'current' });
    assert.deepEqual(bars.segments.map((segment) => segment.key), ['done', 'incomplete', 'inProgress', 'killed']);
});

test('future Sprints and an unknown phase ignore the outcome split', async () => {
    const { aggregateCohort, computeBars } = await load();
    const issues = [issue('K-1', 'Done', 5), issue('K-2', 'Incomplete', 3), issue('K-3', 'Killed', 2)];
    for (const phase of ['future', null]) {
        const cohort = aggregateCohort(issues, { phase });
        assert.deepEqual([cohort.team.done, cohort.team.incomplete, cohort.team.killed, cohort.team.total], [8, undefined, undefined, 8]);
        const bars = computeBars({ buckets: { ...cohort.team, incomplete: 0, killed: 0 }, people: [], capacity: null, phase });
        assert.ok(!bars.segments.some((segment) => segment.key === 'incomplete' || segment.key === 'killed'));
    }
});

test('person bars scale on work plus Killed in a completed Sprint', async () => {
    const { computeBars } = await load();
    const bars = computeBars({ buckets: { done: 4, inProgress: 0, left: 0 }, people: [{ total: 4, killed: 4 }, { total: 2, killed: 0 }], capacity: null, phase: 'previous' });
    assert.equal(bars.personScale, 8);
    assert.equal(bars.personWidth(4), 50);
});

const members = ['Ari', 'Dina', 'Eli', 'Lara', 'Noah'].map((name) => ({ ...person(name, name), roles: ['member'] }));
const [ari, dina, eli, lara, noah] = members;
const entry = (key, ...hours) => ({
    key, inSelectedTeam: true,
    authors: hours.map((amount, index) => ({ accountId: members[index].accountId, seconds: amount * 3600 })).filter(({ seconds }) => seconds),
});

async function workload(issues, entries, complete = true, partial = false, people = members) {
    const { aggregateCohort, buildPeopleRows, computeBars, mergeWorklogs, loggedText } = await load();
    const cohort = aggregateCohort(issues);
    const base = buildPeopleRows({ roster: { people }, cohort });
    const { rows, team } = mergeWorklogs(base, { issues: entries, complete, verifiedIssueKeys: complete ? issues.map(ticket => ticket.key) : [] }, partial);
    const bars = computeBars({ people: rows, capacity: 24, buckets: { ...cohort.team, ...team } });
    return { rows, bars, base, values: [...rows, bars].map((row) => [row.total, loggedText(row.logged, row.loggedPartial)]) };
}

test('Q4 sums seconds before rounding, separates assigned and contributed tickets and never adds estimates twice', async () => {
    const { rows, bars, base, values } = await workload([
        issue('T-1', 'In Progress', 3, ari), issue('T-2', 'Done', 1, ari), issue('T-3', 'To Do', 1, ari),
        issue('T-4', 'In Progress', 4, dina), issue('T-5', 'Done', 3, lara), issue('T-6', 'To Do', 1),
        issue('T-7', 'In Progress', 5, lara), issue('T-8', 'To Do', 2, ari), issue('T-9', 'Done', 2, ari),
    ], [
        entry('T-1', 136, 40), entry('T-2', 12.5), entry('T-4', 16, 320, 8), entry('T-5', 8, 0, 72),
        entry('T-6', 0, 0, 0, 6), entry('T-7', 0, 0, 16, 96), entry('T-9', 0, 200),
    ]);
    assert.deepEqual(values, [[9, '2.16'], [4, '7'], [0, '1.2'], [8, '1.28'], [0, '0'], [1, '—'], [22, '11.63']]);
    assert.deepEqual([bars.teamScale, bars.personScale, rows[0].done, rows[0].inProgress, rows[0].left], [24, 9, 3, 3, 3]);
    assert.equal(rows[1].assignedSeconds, 320 * 3600);
    assert.equal(rows[1].contributedSeconds, 240 * 3600);
    assert.deepEqual(rows[2].contributions.map((ticket) => ticket.key), ['T-4', 'T-5', 'T-7']);
    assert.equal(base[0].issues[0].logged, undefined);
    assert.equal(rows[0].issues[2].logged, 0);
    assert.equal((await loadPeople()).orderPeople(rows, null, 'logged')[0].accountId, dina.accountId);
});

test('a complete response still needs ticket-level verification for zero', async () => {
    const { aggregateCohort, buildPeopleRows, mergeWorklogs } = await load();
    const cohort = aggregateCohort([issue('T-1', 'Done', 1, ari), issue('T-2', 'Done', 1, ari)]);
    const base = buildPeopleRows({ roster: { people: members }, cohort });
    const { rows, team } = mergeWorklogs(base, { complete: true, verifiedIssueKeys: ['T-2'], issues: [] });
    assert.equal(team.loggedPartial, true);
    assert.equal(team.logged, null);
    assert.deepEqual(rows[0].issues.map(ticket => ticket.logged), [null, 0]);
});

test('a reused key does not bind logged time to the replacement issue', async () => {
    const { aggregateCohort, buildPeopleRows, mergeWorklogs } = await load();
    const cohort = aggregateCohort([{ ...issue('T-1', 'Done', 1, ari), id: '101' }]);
    const base = buildPeopleRows({ roster: { people: members }, cohort });
    const { rows, team } = mergeWorklogs(base, { complete: true, verifiedIssueKeys: ['T-1'],
        issues: [{ ...entry('T-1', 1, 2), issueId: '102' }] });
    assert.equal(team.loggedPartial, true);
    assert.equal(team.logged, 10800);
    assert.equal(rows[0].issues[0].logged, null);
    assert.equal(rows[1].contributions.length, 0);
});

test('verified ticket values stay exact under a department cap, including zero and contribution credit', async () => {
    const { aggregateCohort, buildPeopleRows, mergeWorklogs, loggedText } = await load();
    const cohort = aggregateCohort([1, 2, 3].map(id => issue('T-' + id, 'Done', 0.8, ari)));
    const base = buildPeopleRows({ roster: { people: members }, cohort });
    const { rows, team } = mergeWorklogs(base, { complete: false, reasons: ['issue_limit'],
        verifiedIssueKeys: ['T-1', 'T-2'], issues: [entry('T-1', 64, 3)] });
    const label = item => loggedText(item.logged, item.loggedPartial);
    assert.deepEqual(rows[0].issues.map(label), ['0.8', '0', '—']);
    assert.deepEqual(rows[1].contributions.map(label), ['0.04']);
    assert.equal(label(team), '0.84');
    assert.equal(label(rows[0]), '0.8');
});

test('Q3 all assigned and small contributions', async () => {
    const { rows, bars, values } = await workload(members.map((owner, index) => issue('T-' + index, 'Done', [2, 3, 5, 4, 4][index], owner)), [
        entry('T-0', 96, 0, 8), entry('T-1', 0, 176), entry('T-2', 0, 32, 290), entry('T-3', 0, 0, 0, 256), entry('T-4', 0, 0, 0, 0, 160),
    ]);
    assert.deepEqual(values, [[2, '1.2'], [3, '2.6'], [5, '3.73'], [4, '3.2'], [4, '2'], [18, '12.73']]);
    assert.equal(bars.personScale, 5);
    assert.equal(rows[1].contributedSeconds, 32 * 3600);
    assert.equal(rows[2].contributedSeconds, 8 * 3600);
});

test('only roster members and lead receive credit, missing selected keys stay unclassified, outside work is contribution only', async () => {
    const external = person('external', 'External');
    const people = [{ ...ari, roles: ['team_lead'] }, { ...dina, roles: ['delivery_owner'] }, eli];
    const { rows, bars, values } = await workload([issue('T-1', 'Done', 80, dina), issue('T-2', 'Done', 1, external)], [
        entry('T-1', 80, 120), entry('T-3', 240), { ...entry('T-4', 40), inSelectedTeam: false, assigneeAccountId: ari.accountId },
    ], true, true, people);
    assert.deepEqual(values, [[0, '4.5'], [80, '—'], [0, '—'], [1, '—'], [81, '4.5']]);
    assert.equal(bars.personScale, 4.5);
    assert.equal(bars.loggedPartial, true);
    assert.equal(bars.contributedSeconds, 120 * 3600);
    assert.equal(bars.assignedSeconds, undefined);
    assert.equal(rows[3].issues[0].logged, undefined);
    assert.deepEqual(rows[0].contributions.map((ticket) => ticket.key), ['T-1', 'T-4']);
    assert.equal((await workload([], [entry('T-3', 10)], false)).values[0][1], '0.13');
});

test('confirmed cohort ownership supersedes the older worklog owner without changing credit', async () => {
    const entries = [{ ...entry('T-1', 80, 40), assigneeAccountId: ari.accountId }];
    const before = await workload([issue('T-1', 'Done', 1, ari)], entries);
    const after = await workload([issue('T-1', 'Done', 1, dina)], entries);
    assert.equal(before.rows[0].assignedSeconds, after.rows[0].contributedSeconds);
    assert.equal(before.rows[1].contributedSeconds, after.rows[1].assignedSeconds);
    assert.equal(before.bars.logged, after.bars.logged);
    assert.equal(after.rows[1].issues[0].logged, 40 * 3600);
});

test('scale expands for logs, preserves the capacity marker and uses distinct estimate and worklog precision', async () => {
    const { computeBars, formatPoints, loggedText } = await load();
    const bars = computeBars({ buckets: { done: 4, killed: 1, logged: 2880000 }, capacity: 3, people: [{ total: 4, logged: 2880000 }] });
    assert.deepEqual([bars.personScale, bars.teamScale, bars.markerAt, bars.segments[0].width], [10, 10, 30, 40]);
    assert.deepEqual([formatPoints(1.275), loggedText(367200), loggedText(288000), loggedText(1), loggedText(0), loggedText(null)], ['1.3', '1.28', '1', '0.000003', '0', '—']);
});

test('worklog coverage requires the same eligible authors even when the changed watcher has no entries', async () => {
    const { aggregateCohort, buildPeopleRows, mergeWorklogs } = await load();
    const cohort = aggregateCohort([issue('T-1', 'Done', 1, ari), issue('T-2', 'Done', 1, dina)]);
    const base = buildPeopleRows({ roster: { people: [ari, dina] }, cohort });
    const data = { complete: true, issues: [entry('T-1', 80)] };
    const exact = mergeWorklogs(base, { ...data, verifiedIssueKeys: ['T-1', 'T-2'], eligibleAccountIds: [dina.accountId, ari.accountId] });
    assert.equal(exact.team.loggedPartial, false);
    assert.equal(exact.rows[1].logged, 0);
    for (const drift of [
        { eligibleAccountIds: [ari.accountId] },
        { eligibleAccountIds: [ari.accountId, eli.accountId] },
        { eligibleAccountIds: [ari.accountId, dina.accountId, eli.accountId] },
        { issues: [entry('T-1', 80, 0, 40)] },
    ]) {
        const { rows, team } = mergeWorklogs(base, { ...data, ...drift });
        assert.equal(team.loggedPartial, true);
        assert.equal(team.logged, 80 * 3600);
        assert.equal(rows[1].logged, null);
        assert.equal(rows[1].issues[0].logged, null);
    }
});

test('newly eligible watchers retain team credit before their roster rows arrive', async () => {
    const { aggregateCohort, buildPeopleRows, mergeWorklogs } = await load();
    const cohort = aggregateCohort([issue('T-1', 'Done', 1, ari), issue('T-2', 'Done', 1, eli)]);
    const base = buildPeopleRows({ roster: { people: [ari] }, cohort });
    const { rows, team } = mergeWorklogs(base, {
        complete: true, eligibleAccountIds: [ari.accountId, eli.accountId, dina.accountId],
        issues: [entry('T-1', 80, 20), entry('T-2', 0, 0, 40)],
    });
    assert.equal(team.loggedPartial, true);
    assert.equal(team.logged, 140 * 3600);
    assert.equal(team.assignedSeconds, 120 * 3600);
    assert.equal(team.contributedSeconds, 20 * 3600);
    assert.equal(rows[1].logged, undefined);
    assert.equal(rows[1].issues[0].logged, undefined);
});
