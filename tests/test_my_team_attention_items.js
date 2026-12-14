const test = require('node:test');
const assert = require('node:assert/strict');

// My Team attention list, pure layer (#311 Task 5d-1, spec section 7). Synthetic keys, Teams and Sprints only.
const load = () => import('../frontend/src/myTeam/attentionItems.js');

const SCOPE = { groupId: 'g-1', sprintId: '7001', sprintName: '2026Q4', teamId: 't-a', teamName: 'Alpha' };
const JIRA = 'https://jira.example.invalid';
const issue = (key, { status = 'In Progress', sp = 3, teamId = 't-a', teamName = 'Alpha', sprint, assignee = 'acc-1', summary } = {}) => ({
    key,
    fields: {
        summary: summary || `Summary ${key}`, status: { name: status }, customfield_10004: sp,
        ...(teamId ? { teamId } : {}), ...(teamName ? { teamName } : {}),
        ...(sprint !== undefined ? { sprint } : {}),
        ...(assignee ? { assignee: { accountId: assignee, displayName: 'Person' } } : {}),
    },
});
const cohortOf = (...issues) => ({ issues, meta: { capped: false, complete: true, epicsInScopeComplete: true } });
const initiative = (key, missingTeams, extra = {}) => ({
    key, id: `9${key.replace(/\D/g, '')}`, summary: `Initiative ${key}`, projectKey: key.split('-')[0],
    status: { name: 'In Progress' }, assignee: { accountId: 'acc-lead' }, missingTeams, ...extra,
});
const readinessOf = (...epics) => ({
    schemaVersion: 1, complete: true,
    scope: { groupId: 'g-1', sprintId: '7001', sprintName: '2026Q4', sprintState: 'active' },
    epics,
});
const blankTicket = { complete: true, tickets: [{ ticketKey: 'CAP-1', capacity: null }] };
const blankCapacity = { value: null, source: null, storedLabel: null, unavailableReason: null };
const input = (overrides = {}) => ({
    cohort: cohortOf(), readiness: null, candidates: null, capacity: null, sprintKind: 'current', structure: 'delivery',
    scope: SCOPE, jiraUrl: JIRA, dismissedIssueKeys: [], dismissedCompositeIds: [], ...overrides,
});
const sources = items => items.map(item => `${item.source}:${item.key || item.identity}`);

test('test_each_category_source_fixture', async (t) => {
    const { buildAttentionItems } = await load();

    await t.test('Epics Required: the selected Team entry qualifies; another Sprint, another Team and an incomplete snapshot do not', () => {
        const qualifying = readinessOf(initiative('INIT-1', [{ id: 't-a', name: 'Alpha', reason: 'no_stories' }]));
        assert.deepEqual(sources(buildAttentionItems(input({ readiness: qualifying }))), ['epics_required:INIT-1']);
        const otherSprint = { ...qualifying, scope: { ...qualifying.scope, sprintId: '7002' } };
        assert.deepEqual(buildAttentionItems(input({ readiness: otherSprint })), [], 'other Sprint');
        const otherGroup = { ...qualifying, scope: { ...qualifying.scope, groupId: 'g-2' } };
        assert.deepEqual(buildAttentionItems(input({ readiness: otherGroup })), [], 'other Department');
        const otherTeam = readinessOf(initiative('INIT-2', [{ id: 't-b', name: 'Beta', reason: 'no_stories' }]));
        assert.deepEqual(buildAttentionItems(input({ readiness: otherTeam })), [], 'other Team');
        assert.deepEqual(buildAttentionItems(input({ readiness: { ...qualifying, complete: false } })), [], 'incomplete snapshot');
        assert.deepEqual(buildAttentionItems(input({ readiness: { ...qualifying, epics: null } })), [], 'malformed snapshot');
    });

    await t.test('Blocked: a Blocked leaf qualifies; another Sprint, another Team, Done and an incomplete input do not', () => {
        assert.deepEqual(sources(buildAttentionItems(input({ cohort: cohortOf(issue('ENG-1', { status: 'Blocked' })) }))), ['blocked:ENG-1']);
        const otherSprint = issue('ENG-2', { status: 'Blocked', sprint: [{ id: '7002', name: '2027Q1' }] });
        assert.deepEqual(buildAttentionItems(input({ cohort: cohortOf(otherSprint) })), [], 'other Sprint');
        const sameSprint = issue('ENG-3', { status: 'Blocked', sprint: [{ id: '7001', name: '2026Q4' }] });
        assert.deepEqual(sources(buildAttentionItems(input({ cohort: cohortOf(sameSprint) }))), ['blocked:ENG-3'], 'a matching Sprint stays');
        assert.deepEqual(buildAttentionItems(input({ cohort: cohortOf(issue('ENG-4', { status: 'Blocked', teamId: 't-b', teamName: 'Beta' })) })), [], 'other Team');
        assert.deepEqual(buildAttentionItems(input({ cohort: cohortOf(issue('ENG-5', { status: 'Done' })) })), [], 'Done never qualifies');
        assert.deepEqual(buildAttentionItems(input({ cohort: { issues: null } })), [], 'incomplete input');
        assert.deepEqual(buildAttentionItems(input({ cohort: null })), [], 'no cohort');
    });

    await t.test('Missing Story Points: a zero-point leaf qualifies; another Sprint, another Team, Done and an incomplete input do not', () => {
        assert.deepEqual(sources(buildAttentionItems(input({ cohort: cohortOf(issue('ENG-10', { sp: 0 })) }))), ['missing_story_points:ENG-10']);
        assert.deepEqual(buildAttentionItems(input({ cohort: cohortOf(issue('ENG-11', { sp: 0, sprint: '2027Q1' })) })), [], 'other Sprint');
        assert.deepEqual(buildAttentionItems(input({ cohort: cohortOf(issue('ENG-12', { sp: 0, teamId: 't-b', teamName: 'Beta' })) })), [], 'other Team');
        for (const status of ['Done', 'Killed', 'Postponed']) {
            assert.deepEqual(buildAttentionItems(input({ cohort: cohortOf(issue('ENG-13', { sp: 0, status })) })), [], status);
        }
        assert.deepEqual(buildAttentionItems(input({ cohort: { issues: 'nope' } })), [], 'incomplete input');
    });

    await t.test('Set team capacity: a unique readable blank ticket qualifies; another Sprint kind, another Team and an incomplete input do not', () => {
        const qualifying = buildAttentionItems(input({ candidates: blankTicket, capacity: blankCapacity }));
        assert.deepEqual(qualifying.map(item => item.source), ['set_team_capacity']);
        assert.equal(qualifying[0].identity, 'team-capacity::g-1::7001::t-a');
        assert.deepEqual(buildAttentionItems(input({ sprintKind: 'previous', candidates: blankTicket, capacity: blankCapacity })), [], 'previous Sprint: no block');
        assert.deepEqual(buildAttentionItems(input({ scope: { ...SCOPE, teamId: '' }, candidates: blankTicket, capacity: blankCapacity })), [], 'no Team');
        assert.deepEqual(buildAttentionItems(input({ candidates: { ...blankTicket, complete: false }, capacity: blankCapacity })), [], 'incomplete candidate set');
        assert.deepEqual(buildAttentionItems(input({ cohort: { ...cohortOf(), meta: { complete: false, capped: false } }, candidates: blankTicket, capacity: blankCapacity })), [],
            'a partial cohort raises no Set team capacity');
    });
});

test('test_epics_required_is_selected_team_entry_only', async () => {
    const { buildAttentionItems } = await load();
    const readiness = readinessOf(
        initiative('INIT-1', [{ id: 't-b', name: 'Beta', reason: 'no_stories' }, { id: 't-a', name: 'Alpha', reason: 'stories_outside_sprint' }]),
        initiative('INIT-2', [{ id: 't-b', name: 'Beta', reason: 'team_uncovered' }]),
        initiative('INIT-3', [{ id: '', name: 'Unknown', reason: 'no_stories' }]),
    );
    const items = buildAttentionItems(input({ readiness }));
    assert.deepEqual(sources(items), ['epics_required:INIT-1']);
    assert.equal(items[0].identity, 'story-required::g-1::7001::INIT-1::t-a', 'the Catch Up composite id, so dismissal is shared');
    assert.equal(items[0].reasonLine, 'Epics exist, but not in the selected sprint.', "this Team's own reason, never Beta's");
    assert.equal(items[0].assigneeAccountId, 'acc-lead');
});

test('test_empty_and_waiting_are_not_included', async () => {
    const { buildAttentionItems, ATTENTION_SOURCES } = await load();
    assert.deepEqual([...ATTENTION_SOURCES], ['epics_required', 'set_team_capacity', 'blocked', 'missing_story_points']);
    // An Initiative with no readiness entry for the Team (Empty or Waiting in Catch Up) and a readiness entry naming no Team.
    const readiness = readinessOf(initiative('INIT-9', []));
    assert.deepEqual(buildAttentionItems(input({ readiness, cohort: cohortOf(issue('ENG-1')) })), []);
});

test('test_epics_required_create_link_decoded_and_fallback_to_open_initiative', async () => {
    const { buildAttentionItems } = await load();
    const readiness = readinessOf(initiative('INIT-12', [{ id: 't-a', name: 'Alpha', reason: 'no_stories' }]));
    const createTargetFor = projectKey => (projectKey === 'INIT' ? { projectId: '10001', issueTypeId: '10002', componentIds: ['50772'] } : null);
    const [item] = buildAttentionItems(input({ readiness, createTargetFor, scope: { ...SCOPE, viewerAccountId: 'acc-viewer' } }));
    assert.equal(item.action.type, 'create_in_jira');
    const url = new URL(item.action.url);
    assert.equal(url.origin + url.pathname, `${JIRA}/secure/CreateIssueDetails!init.jspa`);
    const params = Object.fromEntries(url.searchParams);
    assert.equal(params.pid, '10001');
    assert.equal(params.issuetype, '10002');
    assert.equal(params.summary, '[A] Initiative INIT-12', 'the Team mnemonic starts the title');
    assert.equal(params.reporter, 'acc-viewer', 'the signed-in account is the reporter');
    assert.equal(new URL(item.action.url).searchParams.get('components'), '50772', 'the Department component');
    assert.deepEqual([params.parent, params.parentIssueId, params.customfield_30102], ['INIT-12', undefined, undefined], 'the parent Initiative by key in the system Parent field');
    assert.equal(params.customfield_30101, 't-a', 'Team prefilled');
    assert.equal(params.customfield_10101, '7001', 'Sprint prefilled by its admitted id');
    assert.match(params.description, /^Part of INIT-12: Initiative INIT-12\nTeam: Alpha\nSprint: 2026Q4/, 'the parent key travels in the description');
    assert.equal(item.action.fallbackUrl, `${JIRA}/browse/INIT-12`);

    // Unresolved project or issue type, or an unknown site: the row opens the Initiative.
    for (const extra of [{ createTargetFor: () => null }, { createTargetFor, jiraUrl: '' }]) {
        const [fallback] = buildAttentionItems(input({ readiness, ...extra }));
        assert.equal(fallback.action.type, 'open_initiative');
        assert.equal(fallback.action.url, extra.jiraUrl === '' ? '' : `${JIRA}/browse/INIT-12`);
    }
});

test('test_blocked_reveals_exact_issue_with_hidden_status_option_in_scope', async () => {
    const { buildAttentionItems, clearFacetsForReveal } = await load();
    const [item] = buildAttentionItems(input({ cohort: cohortOf(issue('ENG-7', { status: 'Blocked' })), catchUpIssueKeys: new Set(['ENG-7']) }));
    assert.deepEqual(item.action, { type: 'reveal_in_catch_up', issueKey: 'ENG-7', clear: 'facets', fallbackUrl: `${JIRA}/browse/ENG-7` });
    // Ruling R1: the clear is facet-only and truly neutral (status to null, so a hidden status option shows); Teams, search,
    // grouping and the burnout filter are never touched (never the broad clearEngFilters).
    const calls = [];
    const record = name => value => calls.push([name, value]);
    clearFacetsForReveal({
        setEngStatusFilter: record('status'), setEngPriorityFilter: record('priority'), setEngProjectTrackFilter: record('track'),
        setEngAllocationFilter: record('allocation'), setShowTech: record('tech'), setShowProduct: record('product'),
        setSelectedTeams: record('teams'), setSearchQuery: record('search'), setSearchInput: record('searchInput'),
        setGroupByInitiativeChoice: record('group'), setBurnoutTaskFilter: record('burnout'),
    });
    assert.deepEqual(calls, [['status', null], ['priority', null], ['track', undefined], ['allocation', undefined], ['tech', true], ['product', true]]);
});

test('test_blocked_unavailable_target_falls_back_to_jira', async () => {
    const { buildAttentionItems } = await load();
    const [item] = buildAttentionItems(input({ cohort: cohortOf(issue('ENG-8', { status: 'Blocked' })), catchUpIssueKeys: new Set(['ENG-1']) }));
    assert.deepEqual(item.action, { type: 'open_in_jira', url: `${JIRA}/browse/ENG-8` });
    const [unknown] = buildAttentionItems(input({ cohort: cohortOf(issue('ENG-8', { status: 'Blocked' })) }));
    assert.equal(unknown.action.type, 'reveal_in_catch_up', 'an unknown Catch Up scope still offers the reveal with its Jira fallback');
});

test('test_missing_story_points_uses_cohort_not_missing_info_feed', async () => {
    const { buildAttentionItems } = await load();
    // A server missing-info style row (missingFields) with positive points is not flagged; the cohort rule alone decides.
    const fed = issue('ENG-20', { sp: 5 });
    fed.fields.missingFields = ['Story Points'];
    const items = buildAttentionItems(input({ cohort: cohortOf(fed, issue('ENG-21', { sp: null })), missingPlanningInfoTasks: [issue('ENG-22', { sp: 0 })] }));
    assert.deepEqual(sources(items), ['missing_story_points:ENG-21']);
    assert.deepEqual(items[0].action, { type: 'edit_story_points', issueKey: 'ENG-21' });
});

test('test_unknown_team_item_never_appears', async () => {
    const { buildAttentionItems } = await load();
    const unknown = [
        issue('ENG-30', { status: 'Blocked', teamId: null, teamName: null }),
        issue('ENG-31', { sp: 0, teamId: null, teamName: null }),
        issue('ENG-32', { sp: 0, teamId: null, teamName: 'Alpha' }),
    ];
    assert.deepEqual(buildAttentionItems(input({ cohort: cohortOf(...unknown) })), []);
});

test('test_zero_is_missing_positive_is_not', async () => {
    const { buildAttentionItems } = await load();
    const cohort = cohortOf(
        issue('ENG-40', { sp: 0 }), issue('ENG-41', { sp: '0' }), issue('ENG-42', { sp: -1 }), issue('ENG-43', { sp: '' }),
        issue('ENG-44', { sp: null }), issue('ENG-45', { sp: 1 }), issue('ENG-46', { sp: '2.5' }), issue('ENG-47', { sp: 0.5 }),
    );
    assert.deepEqual(buildAttentionItems(input({ cohort })).map(item => item.key), ['ENG-40', 'ENG-41', 'ENG-42', 'ENG-43', 'ENG-44']);
});

test('test_held_edit_keeps_its_missing_story_points_row_until_settled', async () => {
    const { buildAttentionItems } = await load();
    // #311 Task 6: an optimistic or drafted positive value must not remove the row being edited; only that key is held.
    const cohort = cohortOf(issue('ENG-50', { sp: 5 }), issue('ENG-51', { sp: 3 }), issue('ENG-52', { sp: null }));
    assert.deepEqual(buildAttentionItems(input({ cohort, holdKeys: new Set(['ENG-50']) })).map(item => item.key), ['ENG-50', 'ENG-52']);
    assert.deepEqual(buildAttentionItems(input({ cohort })).map(item => item.key), ['ENG-52']);
    // A held key outside the cohort adds nothing.
    assert.deepEqual(buildAttentionItems(input({ cohort, holdKeys: new Set(['ENG-99']) })).map(item => item.key), ['ENG-52']);
});

test('test_saved_story_points_row_stays_listed_unless_dismissed', async () => {
    const { buildAttentionItems } = await load();
    const cohort = cohortOf(issue('ENG-50', { sp: 5 }), issue('ENG-51', { sp: 3 }), issue('ENG-52', { sp: null }));
    assert.deepEqual(buildAttentionItems(input({ cohort, savedKeys: new Set(['ENG-50']) })).map(item => item.key), ['ENG-50', 'ENG-52']);
    assert.deepEqual(buildAttentionItems(input({ cohort, savedKeys: new Set(['ENG-50']), dismissedIssueKeys: ['ENG-50'] })).map(item => item.key), ['ENG-52']);
});

test('test_held_edit_keeps_its_editor_row_when_a_refresh_would_remove_it', async () => {
    const { buildAttentionItems } = await load();
    // #311 Task 6 review I4: an item a refresh removes keeps its editor until settled: a held key that became Blocked, an
    // excluded status or dismissed (the shared Catch Up namespace) stays a Missing Story Points row while its draft lives.
    const cohort = cohortOf(issue('ENG-60', { status: 'Blocked', sp: 5 }), issue('ENG-61', { status: 'Killed', sp: null }), issue('ENG-62', { sp: null }));
    const holdKeys = new Set(['ENG-60', 'ENG-61', 'ENG-62']);
    const held = buildAttentionItems(input({ cohort, holdKeys, dismissedIssueKeys: ['ENG-62'] }));
    assert.deepEqual(sources(held), ['missing_story_points:ENG-60', 'missing_story_points:ENG-61', 'missing_story_points:ENG-62']);
    // Without the hold the usual rules apply.
    assert.deepEqual(sources(buildAttentionItems(input({ cohort, dismissedIssueKeys: ['ENG-62'] }))), ['blocked:ENG-60']);
});

test('test_set_team_capacity_only_unique_readable_blank_ticket_and_no_stored_number', async () => {
    const { buildAttentionItems } = await load();
    const raised = candidates => buildAttentionItems(input({ candidates, capacity: blankCapacity })).length;
    assert.equal(raised(blankTicket), 1);
    assert.equal(raised({ complete: true, tickets: [] }), 0, 'no ticket raises nothing');
    assert.equal(raised({ complete: true, tickets: [{ ticketKey: 'CAP-1', capacity: null }, { ticketKey: 'CAP-2', capacity: null }] }), 0, 'duplicate');
    assert.equal(raised({ complete: true, tickets: [{ ticketKey: 'CAP-1', capacity: 12 }] }), 0, 'the ticket has a value');
    const stored = { value: 40, source: 'stored', storedLabel: null, unavailableReason: null };
    assert.equal(buildAttentionItems(input({ candidates: blankTicket, capacity: stored })).length, 0, 'a stored number');
    const inherited = { value: 40, source: 'inherited', storedLabel: 'Inherited from 2026Q3', unavailableReason: null };
    assert.equal(buildAttentionItems(input({ candidates: blankTicket, capacity: inherited })).length, 0, 'an inherited (effective) stored number');
    const [item] = buildAttentionItems(input({ candidates: blankTicket, capacity: blankCapacity }));
    assert.deepEqual(item.action, { type: 'focus_capacity_editor', teamId: 't-a' });
    assert.equal(item.key, undefined, 'a composite id, never an issue key');
});

test('test_set_team_capacity_never_from_unknown_read', async () => {
    const { buildAttentionItems } = await load();
    for (const unavailableReason of ['loading', 'stored_failed', 'stored_unreadable', 'duplicate', 'ticket_unreadable', 'candidates_unavailable', 'incomplete', 'capacity_unavailable']) {
        const capacity = { ...blankCapacity, unavailableReason };
        assert.equal(buildAttentionItems(input({ candidates: blankTicket, capacity })).length, 0, unavailableReason);
    }
    assert.equal(buildAttentionItems(input({ candidates: blankTicket, capacity: null })).length, 0, 'no capacity verdict yet');
    assert.equal(buildAttentionItems(input({ candidates: null, capacity: blankCapacity })).length, 0, 'no candidate set yet');
});

test('test_set_team_capacity_clears_only_on_acknowledged_save_or_ticket_value', async () => {
    const { buildAttentionItems } = await load();
    // The capacity verdict comes from myTeamCapacity over the ACKNOWLEDGED stored document: a pending or failed save leaves it.
    const { myTeamCapacity } = await import('../frontend/src/myTeam/myTeamCapacity.js');
    const candidates = blankTicket.tickets;
    const verdict = stored => myTeamCapacity({ candidates, rolesState: { rowState: 'ok', rosterStatus: 'ok' }, stored });
    const raised = capacity => buildAttentionItems(input({ candidates: blankTicket, capacity })).length;
    const settledEmpty = { status: 'ready', canRead: true, document: { revision: 0, planned: null, inherited: null } };
    assert.equal(raised(verdict(settledEmpty)), 1, 'settled with no number: raised');
    assert.equal(raised(verdict({ ...settledEmpty, refreshing: true })), 1, 'a pending save does not clear it');
    assert.equal(raised(verdict({ ...settledEmpty, error: { code: 'network' } })), 1, 'a failed save does not clear it');
    const acknowledged = { status: 'ready', canRead: true, document: { revision: 1, planned: { value: 30, source: 'user' } } };
    assert.equal(raised(verdict(acknowledged)), 0, 'an acknowledged stored number clears it');
    const ticketValue = myTeamCapacity({ candidates: [{ ticketKey: 'CAP-1', capacity: 25 }], rolesState: {}, stored: settledEmpty });
    assert.equal(buildAttentionItems(input({ candidates: { complete: true, tickets: [{ ticketKey: 'CAP-1', capacity: 25 }] }, capacity: ticketValue })).length, 0,
        'a ticket value clears it');
});

test('test_one_issue_several_reasons_one_row_and_issue_key_dismissal_hides_it_in_every_category', async () => {
    const { buildAttentionItems } = await load();
    const both = issue('ENG-50', { status: 'Blocked', sp: 0 });
    const items = buildAttentionItems(input({ cohort: cohortOf(both) }));
    assert.deepEqual(sources(items), ['blocked:ENG-50'], 'Blocked wins over Missing Story Points, one row');
    assert.equal(items[0].reasonLine, 'Also missing Story Points');
    assert.deepEqual(buildAttentionItems(input({ cohort: cohortOf(both, issue('ENG-51', { sp: 0 })), dismissedIssueKeys: ['ENG-50'] })).map(item => item.key), ['ENG-51'],
        'a dismissed issue surfaces in no other category');
    // The composite-id list hides Epics Required and Set team capacity rows; the issue-key list does not reach them (unchanged).
    const readiness = readinessOf(initiative('INIT-1', [{ id: 't-a', name: 'Alpha', reason: 'no_stories' }]));
    const base = input({ readiness, candidates: blankTicket, capacity: blankCapacity });
    assert.deepEqual(buildAttentionItems({ ...base, dismissedIssueKeys: ['INIT-1'] }).map(item => item.source), ['epics_required', 'set_team_capacity']);
    assert.deepEqual(buildAttentionItems({ ...base, dismissedCompositeIds: ['story-required::g-1::7001::INIT-1::t-a', 'team-capacity::g-1::7001::t-a'] }), []);
});

test('deterministic order: Epics Required, Set team capacity, Blocked, Missing Story Points; by key within a category', async () => {
    const { buildAttentionItems } = await load();
    const readiness = readinessOf(
        initiative('INIT-10', [{ id: 't-a', name: 'Alpha', reason: 'no_stories' }]),
        initiative('INIT-2', [{ id: 't-a', name: 'Alpha', reason: 'no_stories' }]),
    );
    const cohort = cohortOf(issue('ENG-10', { sp: 0 }), issue('ENG-9', { status: 'Blocked' }), issue('ENG-2', { sp: 0 }), issue('ENG-100', { status: 'blocked' }));
    const items = buildAttentionItems(input({ readiness, cohort, candidates: blankTicket, capacity: blankCapacity }));
    assert.deepEqual(sources(items), [
        'epics_required:INIT-2', 'epics_required:INIT-10', 'set_team_capacity:team-capacity::g-1::7001::t-a',
        'blocked:ENG-9', 'blocked:ENG-100', 'missing_story_points:ENG-2', 'missing_story_points:ENG-10',
    ]);
    assert.deepEqual(buildAttentionItems(input({ readiness, cohort: { ...cohort, issues: [...cohort.issues].reverse() }, candidates: blankTicket, capacity: blankCapacity })), items);
    assert.deepEqual([...new Set(items.map(item => item.heading))], ['Decide · Epics required', 'Decide · Set team capacity', 'Coordinate · Blocked', 'Fill info · Missing Story Points']);
});

test('a previous Sprint or a Legacy structure builds no attention item', async () => {
    const { buildAttentionItems } = await load();
    const readiness = readinessOf(initiative('INIT-1', [{ id: 't-a', name: 'Alpha', reason: 'no_stories' }]));
    const full = { readiness, cohort: cohortOf(issue('ENG-1', { status: 'Blocked' })), candidates: blankTicket, capacity: blankCapacity };
    assert.equal(buildAttentionItems(input(full)).length, 3);
    assert.deepEqual(buildAttentionItems(input({ ...full, sprintKind: 'previous' })), []);
    assert.deepEqual(buildAttentionItems(input({ ...full, structure: 'legacy' })), []);
});

test('filterReadinessForTeam narrows the Department snapshot to one Team entry per Initiative', async () => {
    const { filterReadinessForTeam } = await load();
    const snapshot = readinessOf(
        initiative('INIT-1', [{ id: 't-a', name: 'Alpha', reason: 'no_stories' }, { id: 't-b', name: 'Beta', reason: 'team_uncovered' }]),
        initiative('INIT-2', [{ id: 't-b', name: 'Beta', reason: 'no_stories' }]),
    );
    assert.deepEqual(filterReadinessForTeam(snapshot, 't-a').map(entry => [entry.epic.key, entry.team.id, entry.team.reason]), [['INIT-1', 't-a', 'no_stories']]);
    assert.deepEqual(filterReadinessForTeam(snapshot, 't-b').map(entry => entry.epic.key), ['INIT-1', 'INIT-2']);
    assert.deepEqual(filterReadinessForTeam(snapshot, ''), []);
    assert.deepEqual(filterReadinessForTeam(null, 't-a'), []);
});

test('an Epics-required row carries the epic priority name, "" when absent', async () => {
    const { buildAttentionItems } = await load();
    const missing = [{ id: 't-a', name: 'Alpha', reason: 'no_stories' }];
    const readiness = readinessOf(
        initiative('INIT-1', missing, { priority: { name: 'Critical' } }),
        initiative('INIT-2', missing),
    );
    const items = buildAttentionItems(input({ readiness }));
    assert.deepEqual(items.map((item) => [item.key, item.priority]), [['INIT-1', 'Critical'], ['INIT-2', '']]);
});
