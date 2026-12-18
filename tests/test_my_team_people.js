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

test('stack: every member avatar, the viewer first, "N Team Members"', async () => {
    const { buildStripModel } = await load();
    const members = 'CDEFGHIJKLMN'.split('').map((letter) => person(`acc-${letter}`, `Person ${letter}`));
    const model = buildStripModel(roster({ people: [LEAD, OWNER, ...members, person('acc-viewer', 'Zz Viewer')], watcherCount: 15 }));
    assert.equal(model.otherCount, 13);
    assert.equal(model.membersText, '13 Team Members');
    assert.equal(model.stack.length, 13, 'no cap and no "+N" chip: every member shows');
    assert.deepEqual(model.stack.slice(0, 3).map((entry) => entry.displayName), ['Zz Viewer', 'Person C', 'Person D']);
    assert.equal('more' in model, false);
    assert.equal(buildStripModel(roster({ people: [LEAD, OWNER, person('acc-c', 'C')] })).membersText, '1 Team Member');
    assert.equal(buildStripModel(roster({ people: [LEAD, OWNER] })).membersText, 'No Team Members');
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

// DONE-my-team-edit-actions Task 1: a drop is bound to the editor it opened; one drop at a time.
function fakeEdits() {
    let sequence = 0;
    let active = null;
    const calls = { submit: [], close: [] };
    const metadataWaits = [];
    const submitWaits = [];
    const edits = {
        calls,
        getState: () => ({ activeEditor: active }),
        openEditor: (descriptor) => {
            const editor = { id: ++sequence, issueKey: descriptor.issueKey, field: descriptor.field };
            active = editor;
            return new Promise((resolve) => metadataWaits.push({ editor, resolve: (value) => resolve(active?.id === editor.id ? value : null) }));
        },
        submit: (value, options = {}) => {
            calls.submit.push({ value, editorId: options.editorId, active: active?.id });
            if (options.editorId !== undefined && active?.id !== options.editorId) return Promise.resolve(null);
            return new Promise((resolve) => submitWaits.push(resolve));
        },
        closeEditor: (reason, editorId) => {
            calls.close.push({ editorId, active: active?.id });
            if (editorId !== undefined && active?.id !== editorId) return;
            active = null;
        },
    };
    return { edits, metadataWaits, submitWaits, supersede: (issueKey) => edits.openEditor({ issueKey, field: 'assignee' }), activeId: () => active?.id };
}
const PERSON = { accountId: 'acc-b', displayName: 'Person B', avatarUrl: null };

test('the drop submits and closes only the editor it opened', async () => {
    const { createDropGate, runAssignDrop } = await load();
    const fake = fakeEdits();
    const gate = createDropGate();
    const running = runAssignDrop({ gate, edits: fake.edits, issueKey: 'DEMO-1', person: PERSON, open: () => fake.edits.openEditor({ issueKey: 'DEMO-1', field: 'assignee' }) });
    fake.supersede('DEMO-9'); // another opener replaces the drop's editor before its metadata lands
    fake.metadataWaits[0].resolve({ editable: true });
    const result = await running;
    assert.equal(result.status, 'superseded');
    assert.deepEqual(fake.edits.calls.submit, [], 'a superseded drop sends nothing');
    assert.equal(fake.activeId(), 2, "the other opener's editor stays open");
    assert.equal(gate.current(), null, 'the gate is free again');
});

test('a delayed success closes only the editor of its own drop', async () => {
    const { createDropGate, runAssignDrop } = await load();
    const fake = fakeEdits();
    const gate = createDropGate();
    const running = runAssignDrop({ gate, edits: fake.edits, issueKey: 'DEMO-1', person: PERSON, open: () => fake.edits.openEditor({ issueKey: 'DEMO-1', field: 'assignee' }) });
    fake.metadataWaits[0].resolve({ editable: true });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(fake.edits.calls.submit[0].editorId, 1);
    fake.supersede('DEMO-9'); // the write is already dispatched when another editor opens
    fake.submitWaits[0]({ result: 'success' });
    const result = await running;
    assert.equal(result.status, 'confirmed');
    assert.deepEqual(fake.edits.calls.close, [{ editorId: 1, active: 2 }], 'close names its own editor');
    assert.equal(fake.activeId(), 2, "the newer editor is not closed by the late success");
});

test('a second drop while one is open is refused and sends nothing', async () => {
    const { createDropGate, runAssignDrop } = await load();
    const fake = fakeEdits();
    const gate = createDropGate();
    const first = runAssignDrop({ gate, edits: fake.edits, issueKey: 'DEMO-1', person: PERSON, open: () => fake.edits.openEditor({ issueKey: 'DEMO-1', field: 'assignee' }) });
    const second = await runAssignDrop({ gate, edits: fake.edits, issueKey: 'DEMO-2', person: PERSON, open: () => fake.edits.openEditor({ issueKey: 'DEMO-2', field: 'assignee' }) });
    assert.deepEqual(second, { status: 'busy', busyKey: 'DEMO-1' });
    assert.equal(fake.metadataWaits.length, 1, 'no second editor was opened');
    fake.metadataWaits[0].resolve({ editable: true });
    await new Promise((resolve) => setImmediate(resolve));
    fake.submitWaits[0]({ result: 'success' });
    assert.equal((await first).status, 'confirmed');
    const third = runAssignDrop({ gate, edits: fake.edits, issueKey: 'DEMO-2', person: PERSON, open: () => fake.edits.openEditor({ issueKey: 'DEMO-2', field: 'assignee' }) });
    assert.equal(fake.metadataWaits.length, 2, 'the gate accepts the next drop once the first settled');
    fake.metadataWaits[1].resolve(null);
    assert.equal((await third).status, 'superseded');
});

test('a late result of drop 1 never frees the gate of drop 2', async () => {
    const { createDropGate } = await load();
    const gate = createDropGate();
    const one = gate.begin('DEMO-1');
    gate.end(one.token);
    const two = gate.begin('DEMO-2');
    gate.end(one.token); // a late settle of drop 1
    assert.equal(gate.current().token, two.token);
    assert.equal(gate.isCurrent(one.token), false);
});

// DONE-my-team-edit-actions Task 2: any ticket can move to another person; recovery and review are deliberate.
test('dropTargetFor: a person with an account id who is not the current owner, never Unassigned', async () => {
    const { dropTargetFor } = await load();
    const source = { issueKey: 'DEMO-1', ownerAccountId: 'acc-a' };
    assert.equal(dropTargetFor({ accountId: 'acc-b' }, source), true);
    assert.equal(dropTargetFor({ accountId: 'acc-x', notInRoster: true }, source), true, 'a displayed non-roster person is a teammate');
    assert.equal(dropTargetFor({ accountId: 'acc-a' }, source), false, 'the current owner');
    assert.equal(dropTargetFor({ unassigned: true, accountId: '' }, source), false, 'Unassigned');
    assert.equal(dropTargetFor({ displayName: 'No id' }, source), false);
    assert.equal(dropTargetFor({ accountId: 'acc-b' }, null), false, 'nothing is being dragged');
    assert.equal(dropTargetFor({ accountId: 'acc-b' }, { issueKey: 'DEMO-2', ownerAccountId: '' }), true, 'an Unassigned ticket moves to a person');
});

test('an intervening reassignment asks for review and sends nothing until confirmed', async () => {
    const { createDropGate, runAssignDrop, confirmAssignDrop } = await load();
    const fake = fakeEdits();
    const gate = createDropGate();
    const running = runAssignDrop({ gate, edits: fake.edits, issueKey: 'DEMO-1', person: PERSON, ownerAtDragStart: 'acc-a', open: () => fake.edits.openEditor({ issueKey: 'DEMO-1', field: 'assignee' }) });
    fake.metadataWaits[0].resolve({ editable: true, currentValue: { accountId: 'acc-c', displayName: 'Person C' } });
    const result = await running;
    assert.equal(result.status, 'review');
    assert.equal(result.current.displayName, 'Person C');
    assert.deepEqual(fake.edits.calls.submit, [], 'no write before the review is confirmed');
    assert.equal(fake.activeId(), 1, 'the editor stays open for the review');
    assert.equal(gate.current(), null);
    const other = gate.begin('DEMO-9');
    assert.equal(await confirmAssignDrop({ edits: fake.edits, gate, issueKey: 'DEMO-1', editorId: result.editor.id, person: PERSON }), 'busy', 'another live drop holds the gate');
    gate.end(other.token);
    assert.equal(await confirmAssignDrop({ edits: fake.edits, gate, issueKey: 'DEMO-1', editorId: 99, person: PERSON }), 'superseded', 'only the reviewed editor is confirmed');
    assert.deepEqual(fake.edits.calls.submit, []);
    const confirming = confirmAssignDrop({ edits: fake.edits, gate, issueKey: 'DEMO-1', editorId: result.editor.id, person: PERSON });
    fake.submitWaits[0]({ result: 'success' });
    assert.equal(await confirming, 'confirmed');
    assert.deepEqual(fake.edits.calls.close, [{ editorId: 1, active: 1 }]);
});

test('Jira already holding the target as owner closes the editor and sends nothing', async () => {
    const { createDropGate, runAssignDrop } = await load();
    const fake = fakeEdits();
    const running = runAssignDrop({ gate: createDropGate(), edits: fake.edits, issueKey: 'DEMO-1', person: PERSON, ownerAtDragStart: 'acc-a', open: () => fake.edits.openEditor({ issueKey: 'DEMO-1', field: 'assignee' }) });
    fake.metadataWaits[0].resolve({ editable: true, currentValue: { accountId: 'acc-b' } });
    assert.equal((await running).status, 'noop');
    assert.deepEqual(fake.edits.calls.submit, []);
    assert.equal(fake.activeId(), undefined, 'the editor is closed');
});

test('dropNoteState offers only deliberate actions', async () => {
    const { dropNoteState } = await load();
    assert.deepEqual(dropNoteState({ saving: true }), { role: 'status', text: 'Saving Assignee.', actions: [] });
    assert.deepEqual(dropNoteState({ review: { currentName: 'Person C', targetName: 'Person B' } }), { role: 'status', text: 'Now assigned to Person C. Assign to Person B anyway?', actions: ['confirm', 'discard'] });
    assert.deepEqual(dropNoteState({ status: 'unknown', errorMessage: '' }).actions, ['checkJira']);
    assert.deepEqual(dropNoteState({ status: 'conflict', draft: { conflict: { currentValue: { displayName: 'Person C' } } } }), { role: 'alert', text: 'Changed in Jira to Person C.', actions: ['retry', 'discard'] });
    assert.deepEqual(dropNoteState({ status: 'conflict', draft: { conflict: null }, errorMessage: 'Changed in Jira.' }).actions, ['reload', 'discard']);
    assert.deepEqual(dropNoteState({ status: 'draft', draft: { status: 'failed' }, errorMessage: 'Jira refused.' }).actions, ['retry', 'discard']);
    assert.deepEqual(dropNoteState({ status: 'rejected', errorMessage: 'Not editable.' }).actions, ['dismiss']);
    // A closed row keeps its draft (collapse, Team return); one deliberate way back in.
    assert.deepEqual(dropNoteState({ closedDraft: { status: 'conflict', conflict: null } }), { role: 'alert', text: 'Assignee changed in Jira.', actions: ['review'] });
    assert.equal(dropNoteState({ closedDraft: { status: 'dirty' } }), null);
    assert.equal(dropNoteState({}), null);
});

test('People stays mounted while the Team lists tickets even when they sum to zero', async () => {
    const { hasRenderableTickets } = await import('../frontend/src/myTeam/myTeamPeople.js');
    assert.equal(hasRenderableTickets([{ issues: [] }, { issues: [{ key: 'A-1' }] }]), true);
    assert.equal(hasRenderableTickets([{ issues: [] }, {}]), false);
    assert.equal(hasRenderableTickets(undefined), false);
});

test('My Team drop, confirmation and retry cannot replace a Board assignment with unknown outcome', async () => {
    const { runAssignDrop, confirmAssignDrop, createDropGate } = await load();
    const { createEngIssueFieldEditController } = await import('../frontend/src/eng/useEngIssueFieldEdits.js');
    const scope = { principal: 'one', workspace: 'space', site: 'site', group: 'group', sprintValue: '2027Q1', teamId: 'team' };
    const issueKey = 'DEMO-1', field = 'assignee';
    let sends = 0;
    const edits = createEngIssueFieldEditController({
        getAdmittedScope: () => scope, isAuthLocked: () => false,
        fetchEditableField: async () => ({ issueKey, field, editable: true, baseUpdated: 'one', mappingRevision: 'rev', currentValue: null }),
        updateField: async (_, key, body, { shouldSend }) => {
            if (shouldSend()) sends++;
            throw new Error('timeout');
        },
    });
    await edits.openEditor({ issueKey, field, sourceSurface: 'board', ordinaryInline: true, currentValue: null });
    await edits.submit(OWNER);
    edits.contextChanged();
    const gate = createDropGate();
    const open = () => edits.openEditor({ issueKey, field, sourceSurface: 'my_team', scope });
    const drop = await runAssignDrop({ edits, gate, issueKey, person: LEAD, open });
    assert.equal(drop.status, 'unconfirmed');
    assert.match(edits.getState().errorMessage, /Board/);
    const review = await runAssignDrop({ edits, gate, issueKey, person: LEAD, open, ownerAtDragStart: OWNER.accountId });
    assert.equal(review.status, 'review');
    assert.equal(await confirmAssignDrop({ edits, gate, issueKey, editorId: review.editor.id, person: LEAD }), 'unconfirmed');
    edits.setDraft('proposed');
    assert.equal(await edits.retryDraft(LEAD), null);
    assert.equal(edits.getAssigneeOperation(issueKey).owner, 'inline');
    assert.equal(sends, 1);
});

test('logged seconds order before rounding with known zero before unknown and viewer pinned', async () => {
    const { orderPeople, hasRenderableTickets } = await load();
    const rows = [null, 0, 1, 2, 2].map((logged, index) => ({ accountId: String(index), displayName: 'Member', logged }));
    rows.push({ unassigned: true, accountId: null });
    assert.deepEqual(orderPeople(rows, '2', 'logged').map((row) => row.accountId), ['2', '3', '4', '1', '0', null]);
    assert.equal(hasRenderableTickets([{ issues: [], contributions: [{ key: 'T-1' }] }]), true);
});
