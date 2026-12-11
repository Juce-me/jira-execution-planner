const test = require('node:test');
const assert = require('node:assert/strict');

// #311 Task 3: the pure people helpers behind the Team strip (and, from Task 4, the People block). Synthetic data only.
const load = () => import('../frontend/src/myTeam/myTeamPeople.js');

const person = (accountId, displayName, roles = ['member'], extra = {}) => ({ accountId, displayName, avatarUrl: null, roles, ...extra });
const LEAD = person('acc-lead', 'Person A', ['team_lead']);
const OWNER = person('acc-owner', 'Person B', ['delivery_owner']);
const roster = (over = {}) => ({
    rosterStatus: 'ok', lead: LEAD, deliveryOwner: OWNER, watcherCount: 4, viewerAccountId: 'acc-viewer', ticketKey: 'TKT-1', candidates: [{ ticketKey: 'TKT-1', capacity: 10 }],
    people: [LEAD, OWNER, person('acc-d', 'Person D'), person('acc-c', 'Person C'), person('acc-e', 'person e')],
    ...over,
});

test('test_order_people_viewer_first_then_alpha', async () => {
    const { orderPeople } = await load();
    const people = [person('acc-z', 'Zed'), person('acc-viewer', 'Viewer'), person('acc-a', 'alice'), person('acc-b', 'Bob')];
    assert.deepEqual(orderPeople(people, 'acc-viewer').map((entry) => entry.accountId), ['acc-viewer', 'acc-a', 'acc-b', 'acc-z']);
    // Ties by name: a sort key orders the rest, equal values fall back to the casefolded name, then the account id.
    const loads = [person('acc-z', 'Zed', [], { total: 5 }), person('acc-a', 'Alice', [], { total: 5 }), person('acc-b', 'Bob', [], { total: 8 })];
    assert.deepEqual(orderPeople(loads, null, 'total').map((entry) => entry.accountId), ['acc-b', 'acc-a', 'acc-z']);
    assert.equal(orderPeople(people, 'acc-viewer').length, people.length, 'nothing dropped or duplicated');
});

test('test_viewer_listed_when_not_on_roster', async () => {
    const { orderPeople } = await load();
    // The viewer has work in the Team but holds no role on the ticket (a "from work" row): still listed first.
    const people = [person('acc-a', 'Alice'), person('acc-viewer', 'Viewer', [], { fromWork: true }), person('acc-b', 'Bob')];
    assert.equal(orderPeople(people, 'acc-viewer')[0].accountId, 'acc-viewer');
    // A viewer absent from the list adds no row.
    assert.deepEqual(orderPeople(people.filter((entry) => entry.accountId !== 'acc-viewer'), 'acc-viewer').map((entry) => entry.accountId), ['acc-a', 'acc-b']);
});

test('test_unassigned_last', async () => {
    const { orderPeople } = await load();
    const people = [{ accountId: null, displayName: 'Unassigned', unassigned: true, roles: [], total: 99 }, person('acc-b', 'Bob', [], { total: 1 }), person('acc-viewer', 'Viewer', [], { total: 0 })];
    for (const sort of ['name', 'total']) {
        const ordered = orderPeople(people, 'acc-viewer', sort);
        assert.equal(ordered[0].accountId, 'acc-viewer', `${sort}: viewer first`);
        assert.equal(ordered[ordered.length - 1].unassigned, true, `${sort}: Unassigned pinned last even with the largest load`);
    }
});

test('test_count_other_members_excludes_lead_and_delivery_owner', async () => {
    const { countOtherMembers } = await load();
    // The lead and the delivery owner also watch the ticket: they are shown separately and never counted again.
    const watchingLead = { ...LEAD, roles: ['team_lead', 'member'] };
    const watchingOwner = { ...OWNER, roles: ['delivery_owner', 'member'] };
    assert.equal(countOtherMembers(roster({ people: [watchingLead, watchingOwner, person('acc-c', 'C'), person('acc-d', 'D')] })), 2);
    assert.equal(countOtherMembers(roster()), 3);
    assert.equal(countOtherMembers(roster({ people: [LEAD, OWNER] })), 0);
    assert.equal(countOtherMembers(null), 0);
});

test('test_lead_and_delivery_owner_deduplicated_with_role_labels', async () => {
    const { buildStripModel } = await load();
    const both = person('acc-lead', 'Person A', ['team_lead', 'delivery_owner', 'member']);
    const model = buildStripModel(roster({ lead: both, deliveryOwner: both, people: [both, person('acc-c', 'Person C')] }));
    assert.equal(model.leads.length, 1, 'one person, shown once');
    assert.equal(model.leads[0].lead, true, 'with the lead (larger) avatar');
    assert.deepEqual(model.leads[0].labels, ['Lead', 'Delivery owner']);
    assert.deepEqual(model.others.map((entry) => entry.accountId), ['acc-c'], 'never repeated among the members');
    assert.equal(model.otherCount, 1);
    const separate = buildStripModel(roster());
    assert.deepEqual(separate.leads.map((entry) => [entry.person?.accountId, entry.labels, entry.lead]), [['acc-lead', ['Lead'], true], ['acc-owner', ['Delivery owner'], false]]);
    const unset = buildStripModel(roster({ lead: null, deliveryOwner: null, people: [person('acc-c', 'C')] }));
    assert.deepEqual(unset.leads.map((entry) => [entry.person, entry.labels]), [[null, ['Lead']], [null, ['Delivery owner']]], 'a missing role shows "Not set"');
});

test('stack: five avatars, a "+N" chip naming the rest, the viewer first, "N other members"', async () => {
    const { buildStripModel } = await load();
    const members = 'CDEFGHIJKLMN'.split('').map((letter) => person(`acc-${letter}`, `Person ${letter}`));
    const model = buildStripModel(roster({ people: [LEAD, OWNER, ...members, person('acc-viewer', 'Zz Viewer')], watcherCount: 15 }));
    assert.equal(model.otherCount, 13);
    assert.equal(model.membersText, '13 other members');
    assert.deepEqual(model.stack.map((entry) => entry.displayName), ['Zz Viewer', 'Person C', 'Person D', 'Person E', 'Person F']);
    assert.equal(model.more.count, 8);
    assert.equal(model.more.title, 'Person G, Person H, Person I, Person J, Person K, Person L, Person M, Person N');
    const few = buildStripModel(roster());
    assert.equal(few.more, null, 'no "+N" chip at five or fewer');
    assert.equal(buildStripModel(roster({ people: [LEAD, OWNER, person('acc-c', 'C')] })).membersText, '1 other member');
});

test('test_readable_empty_roster_keeps_lead_and_owner_rows', async () => {
    const { buildStripModel } = await load();
    const model = buildStripModel(roster({ rosterStatus: 'empty', people: [LEAD, OWNER], watcherCount: 0 }));
    assert.deepEqual(model.leads.map((entry) => entry.person?.accountId), ['acc-lead', 'acc-owner']);
    assert.equal(model.membersText, 'Members not set yet', 'never rendered as zero people');
    assert.deepEqual(model.stack, []);
    const restricted = buildStripModel(roster({ rosterStatus: 'restricted', people: [LEAD, OWNER], watcherCount: 6 }));
    assert.equal(restricted.membersText, 'Roster unavailable', 'a restricted list is never "Members not set yet"');
    assert.equal(restricted.leads.length, 2);
});

test('test_partial_roster_never_counts_as_complete', async () => {
    const { buildStripModel } = await load();
    const model = buildStripModel(roster({ rosterStatus: 'partial', watcherCount: 8 }));
    assert.equal(model.complete, false);
    assert.equal(model.membersText, 'Showing 3 of 8 members');
    assert.equal(model.stack.length, 3, 'the named members are shown');
    assert.equal(buildStripModel(roster()).complete, true);
    assert.equal(buildStripModel(roster({ rosterStatus: 'restricted' })).complete, false);
});

test('test_duplicate_pick_uses_server_candidate', async () => {
    const { duplicatePick } = await load();
    const candidates = [{ ticketKey: 'TKT-101', capacity: 10 }, { ticketKey: 'TKT-187', capacity: null }];
    assert.equal(duplicatePick(candidates, 'TKT-187'), 'TKT-187');
    assert.equal(duplicatePick(candidates, 'TKT-999'), null, 'a key the server did not list is never sent');
    assert.equal(duplicatePick(candidates, null), null);
    assert.equal(duplicatePick([], 'TKT-101'), null);
});

test('role labels are the UI words, in lead, delivery owner, member order', async () => {
    const { roleLabels } = await load();
    assert.deepEqual(roleLabels(['member', 'delivery_owner', 'team_lead']), ['Lead', 'Delivery owner', 'Member']);
    assert.deepEqual(roleLabels([]), []);
});

test('a delivery owner has no People row unless they are also a watcher or the lead', async () => {
    const { showsPersonRow } = await load();
    assert.equal(showsPersonRow({ roles: ['delivery_owner'], total: 0 }), false);
    assert.equal(showsPersonRow({ roles: ['delivery_owner'], total: 3 }), false, 'work assigned to the owner is not a row; it stays in the Team totals');
    assert.equal(showsPersonRow({ roles: ['delivery_owner', 'member'], total: 0 }), true, 'a watcher keeps the row');
    assert.equal(showsPersonRow({ roles: ['team_lead', 'delivery_owner'], total: 0 }), true);
    assert.equal(showsPersonRow({ roles: ['team_lead'], total: 0 }), true);
    assert.equal(showsPersonRow({ roles: ['member'], total: 0 }), true);
    assert.equal(showsPersonRow({ unassigned: true, total: 0 }), true);
});
