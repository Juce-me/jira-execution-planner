const test = require('node:test');
const assert = require('node:assert/strict');

// My Team attention list, view layer (#311 Task 5d-2, spec sections 7 and 12): block state, category notes, the four-row split and
// the readiness inputs of the one `useStoryReadiness` call. Synthetic keys, Teams and Sprints only.
const loadView = () => import('../frontend/src/myTeam/attentionView.js');
const loadMode = () => import('../frontend/src/myTeam/myTeamModeState.js');

const GATE = { ok: true, block: 'shown', reason: null, sprintKind: 'current', epicsRequiredAvailable: true };
const row = (source, key, heading) => ({ source, key, identity: key, heading, summary: `Summary ${key}`, action: { type: 'open_in_jira', url: '' } });
const ER = 'Decide · Epics required';
const BL = 'Coordinate · Blocked';
const MS = 'Fill info · Missing Story Points';
const READY = { state: 'ready', lastUpdated: 1000, failed: false, refreshing: false, canRetry: false, error: null };
const COHORT = { status: 'ready', payload: { issues: [], meta: { complete: true, capped: false } }, updatedAt: 2000, stale: false };

test('test_four_rows_then_show_more_count_split_keeps_the_toggle_after_row_four', async () => {
    const { splitAttentionRows } = await loadView();
    const items = [row('epics_required', 'I-1', ER), row('epics_required', 'I-2', ER), row('blocked', 'E-1', BL), row('blocked', 'E-2', BL),
        row('blocked', 'E-3', BL), row('missing_story_points', 'E-4', MS)];
    const collapsed = splitAttentionRows(items, { expanded: false });
    assert.deepEqual(collapsed.before.map(section => [section.heading, section.items.map(item => item.key)]), [[ER, ['I-1', 'I-2']], [BL, ['E-1', 'E-2']]]);
    assert.deepEqual(collapsed.after, [], 'collapsed: nothing below the toggle');
    assert.equal(collapsed.hiddenCount, 2);
    const expanded = splitAttentionRows(items, { expanded: true });
    assert.deepEqual(expanded.before, collapsed.before, 'the first four rows do not move when expanded');
    assert.deepEqual(expanded.after.map(section => [section.heading, section.items.map(item => item.key)]), [[BL, ['E-3']], [MS, ['E-4']]],
        'a category continuing past row four repeats its plain heading below the toggle');
    assert.equal(expanded.hiddenCount, 2);
    const short = splitAttentionRows(items.slice(0, 4), { expanded: false });
    assert.equal(short.hiddenCount, 0, 'four rows or fewer: no toggle');
});

test('test_epics_required_note_per_state', async () => {
    const { epicsRequiredNote } = await loadView();
    assert.equal(epicsRequiredNote({ gate: GATE, held: READY }), null);
    assert.equal(epicsRequiredNote({ gate: GATE, held: { ...READY, state: 'held', failed: true } }), null, 'a held copy keeps its rows; the toolbar names it');
    assert.deepEqual(epicsRequiredNote({ gate: GATE, held: { state: 'idle' } }), { kind: 'loading', title: 'Checking Epics required…', text: '', action: null, recoveryUrl: '' },
        'idle (before the first request) is still checking, never checked and never unavailable');
    assert.deepEqual(epicsRequiredNote({ gate: { ...GATE, ok: false, epicsRequiredAvailable: false, reason: 'catalog_state' }, held: { state: 'off' } }),
        { kind: 'sprint', title: 'Unavailable for this Sprint', text: '', action: null, recoveryUrl: '' });
    assert.deepEqual(epicsRequiredNote({ gate: GATE, held: { state: 'loading' } }), { kind: 'loading', title: 'Checking Epics required…', text: '', action: null, recoveryUrl: '' });
    assert.deepEqual(epicsRequiredNote({ gate: GATE, held: { state: 'unavailable', canRetry: true } }),
        { kind: 'failed', title: 'Epics required unavailable', text: '', action: 'retry', recoveryUrl: '' });
    assert.deepEqual(epicsRequiredNote({ gate: GATE, held: { state: 'access_denied', error: { recoveryUrl: 'https://jira.example.invalid/access' } } }),
        { kind: 'access', title: 'Epics required unavailable', text: 'Jira project access could not be confirmed.', action: 'access', recoveryUrl: 'https://jira.example.invalid/access' });
    // Non-transient failures still lead to the next action (M2): Settings for a configuration gap, Refresh for a refused scope.
    for (const code of ['story_readiness_configuration_invalid', 'configuration_incomplete']) {
        assert.equal(epicsRequiredNote({ gate: GATE, held: { state: 'unavailable', canRetry: false, error: { code } } }).action, 'settings', code);
    }
    for (const code of ['story_readiness_scope_not_found', 'invalid_story_readiness_scope', 'story_readiness_scope_too_large']) {
        assert.equal(epicsRequiredNote({ gate: GATE, held: { state: 'unavailable', canRetry: false, error: { code } } }).action, 'refresh', code);
    }
    assert.equal(epicsRequiredNote({ gate: GATE, held: { state: 'loading' }, names: { childPlural: 'Stories' } }).title, 'Checking Stories required…');
});

test('test_attention_block_state_order_and_no_false_empty', async () => {
    const { attentionBlockState } = await loadView();
    const base = { gate: GATE, cohort: COHORT, held: READY, items: [] };
    assert.equal(attentionBlockState({ ...base, gate: { ...GATE, block: 'hidden', ok: false } }), 'hidden');
    assert.equal(attentionBlockState({ ...base, gate: { ...GATE, block: 'unavailable', ok: false } }), 'hidden', 'Sprint state unavailable: no attention block (spec section 12)');
    assert.equal(attentionBlockState(base), 'empty', 'every source checked and nothing qualifies');
    assert.equal(attentionBlockState({ ...base, held: { state: 'idle' } }), 'list', 'idle is not checked: no empty claim before Epics required is read');
    assert.equal(attentionBlockState({ ...base, cohort: { status: 'loading', payload: null } }), 'loading');
    assert.equal(attentionBlockState({ ...base, held: { state: 'loading' } }), 'list', 'Epics required still checking: no empty claim');
    assert.equal(attentionBlockState({ ...base, held: { state: 'unavailable' } }), 'list', 'a failed readiness read is never an empty list');
    assert.equal(attentionBlockState({ ...base, cohort: { status: 'error', payload: null } }), 'list', 'a failed cohort read is never an empty list');
    assert.equal(attentionBlockState({ ...base, cohort: { ...COHORT, payload: { issues: [], meta: { complete: false, capped: false } } } }), 'list', 'an incomplete cohort makes no completeness claim');
    assert.equal(attentionBlockState({ ...base, gate: { ...GATE, ok: false, epicsRequiredAvailable: false, reason: 'catalog_state' }, held: { state: 'off' } }), 'list',
        'Epics required unavailable for this Sprint: no empty claim');
    assert.equal(attentionBlockState({ ...base, items: [row('blocked', 'E-1', BL)] }), 'list');
});

test('test_cohort_note_for_failed_and_partial_cohorts', async () => {
    const { cohortNote } = await loadView();
    assert.equal(cohortNote(COHORT), null);
    assert.equal(cohortNote({ status: 'loading', payload: null }), null);
    assert.deepEqual(cohortNote({ status: 'error', payload: null }), { title: 'Blocked and Missing Story Points unavailable', text: 'The Team’s work could not be read.', retry: true });
    assert.deepEqual(cohortNote({ ...COHORT, payload: { issues: [], meta: { complete: true, capped: true } } }), { title: 'Showing the first 250 items', text: 'More of the Team’s work may need attention.', retry: false });
    assert.deepEqual(cohortNote({ ...COHORT, payload: { issues: [], meta: { complete: false, capped: false } } }), { title: 'Some items could not be loaded', text: '', retry: true });
});

test('test_heading_wording_by_role_and_scope_label_names_the_sprint', async () => {
    const { attentionTitle, attentionCheckedAt } = await loadView();
    const roster = { viewerAccountId: 'acc-v', lead: { accountId: 'acc-l' }, deliveryOwner: { accountId: 'acc-d' } };
    assert.equal(attentionTitle({ roster: { ...roster, viewerAccountId: 'acc-l' }, sprintValue: '2026Q4' }), 'items need your attention in 2026Q4', 'lead');
    assert.equal(attentionTitle({ roster: { ...roster, viewerAccountId: 'acc-d' }, sprintValue: '2026Q4' }), 'items need your attention in 2026Q4', 'delivery owner');
    assert.equal(attentionTitle({ roster, sprintValue: '2026Q4' }), 'items need attention in 2026Q4', 'a member or anyone else');
    assert.equal(attentionTitle({ roster: null, sprintValue: '2027Q1' }), 'items need attention in 2027Q1', 'roster not read yet');
    assert.equal(attentionCheckedAt({ cohort: COHORT, held: READY }), 2000, 'the later of the two reads');
    assert.equal(attentionCheckedAt({ cohort: COHORT, held: { state: 'idle', lastUpdated: null } }), 2000);
});

test('test_gate_uses_the_server_active_sprint_when_the_catalog_has_no_active_row', async () => {
    // The Delivery catalog holds future quarters only; the active quarter lives in another catalog the server also reads.
    const { myTeamReadinessInputs } = await loadMode();
    const base = { active: true, structure: 'delivery', sprintValue: '2027Q1', sprintId: '53447', catalogState: 'future', sprints: [{ name: '2027Q1', state: 'future' }, { name: '2027Q2', state: 'future' }] };
    assert.equal(myTeamReadinessInputs(base).gate.reason, 'sprint_unresolved', 'before the server answers');
    const withServer = myTeamReadinessInputs({ ...base, serverActiveSprint: '2026Q4' });
    assert.equal(withServer.gate.ok, true);
    assert.equal(withServer.gate.sprintKind, 'future');
    assert.equal(withServer.enabled, true);
    assert.equal(myTeamReadinessInputs({ ...base, serverActiveSprint: '2027Q2' }).gate.reason, 'previous_sprint', 'the server value decides the phase');
});

test('test_active_sprint_value_mirrors_the_server_rule', async () => {
    const { myTeamActiveSprintValue } = await loadMode();
    assert.equal(myTeamActiveSprintValue([{ name: '2026Q4', state: 'active' }, { name: '2026Q3', state: 'closed' }]), '2026Q4');
    assert.equal(myTeamActiveSprintValue([{ name: ' 2026Q4 ', state: 'ACTIVE' }]), '2026Q4', 'trimmed, case-insensitive state');
    assert.equal(myTeamActiveSprintValue([{ name: '2026Q4', state: 'active' }, { name: '2027Q1', state: 'active' }]), null, 'ambiguous');
    assert.equal(myTeamActiveSprintValue([{ name: 'Sprint 12', state: 'active' }]), null, 'a legacy name is no value');
    assert.equal(myTeamActiveSprintValue([]), null);
    assert.equal(myTeamActiveSprintValue([{ name: '2026Q4', state: 'active' }, { name: '2026Q4', state: 'active' }]), '2026Q4', 'one value in two rows');
});

test('test_readiness_inputs_gate_scope_ready_and_composite_revisions', async () => {
    const { myTeamReadinessInputs } = await loadMode();
    const { readinessRevisionsFor } = await import('../frontend/src/myTeam/useHeldReadiness.js');
    const base = {
        active: true, structure: 'delivery', sprintValue: '2026Q4', sprints: [{ id: 41, name: '2026Q4', state: 'active' }], sprintId: '41', catalogState: 'active',
        configSettled: true, authLocked: false, groupId: 'grp-a', sprintCatalogReady: true,
        authority: { authRevision: 0, authMode: 'atlassian_oauth', jiraUrl: 'https://jira.example.invalid', principal: 'p' },
        configuration: { configRevision: '3:0', groupConfigRevision: 1, teamIds: ['t-2', 't-1'] },
    };
    const inputs = myTeamReadinessInputs(base);
    assert.equal(inputs.enabled, true);
    assert.equal(inputs.scopeReady, true);
    assert.equal(inputs.gate.ok, true);
    assert.deepEqual(inputs.revisions, readinessRevisionsFor({ authority: base.authority, configuration: base.configuration }), 'the hook gets the held-key revisions');
    assert.equal(myTeamReadinessInputs({ ...base, active: false }).enabled, false, 'outside My Team the gate never enables the read');
    assert.equal(myTeamReadinessInputs({ ...base, structure: 'legacy' }).enabled, false);
    assert.equal(myTeamReadinessInputs({ ...base, structure: 'legacy' }).gate.block, 'hidden');
    assert.equal(myTeamReadinessInputs({ ...base, sprintValue: '2026Q3', catalogState: 'closed' }).gate.block, 'hidden', 'previous Sprint');
    assert.equal(myTeamReadinessInputs({ ...base, sprintValue: '2027Q1', catalogState: 'future' }).gate.sprintKind, 'future');
    assert.equal(myTeamReadinessInputs({ ...base, catalogState: 'closed' }).enabled, false, 'catalog state disagrees');
    for (const key of ['configSettled', 'sprintCatalogReady']) assert.equal(myTeamReadinessInputs({ ...base, [key]: false }).scopeReady, false, key);
    assert.equal(myTeamReadinessInputs({ ...base, authLocked: true }).scopeReady, false, 'auth locked');
    assert.equal(myTeamReadinessInputs({ ...base, groupId: '' }).scopeReady, false, 'group unresolved');
    assert.equal(myTeamReadinessInputs({ ...base, sprints: [] }).gate.reason, 'sprint_unresolved', 'no active Sprint value');
});

// I1 (review of 5d-2): the "Show N more" event is select_content with exactly these parameters, bucketed only (no keys,
// names or ids), and every parameter survives the global analytics allowlist.
test('test_show_more_event_is_select_content_with_bucketed_params_only', async () => {
    const { trackAttentionShowMore } = await import('../frontend/src/myTeam/attentionActions.js');
    const { sanitizeAnalyticsParams } = await import('../frontend/src/analytics/events.js');
    const sent = [];
    trackAttentionShowMore(7, (name, params) => sent.push([name, params]));
    trackAttentionShowMore(0, (name, params) => sent.push([name, params]));
    const expected = (bucket) => ({ content_type: 'my_team_attention', content_id: 'show_more', feature_name: 'my_team', source_surface: 'my_team', result_count_bucket: bucket });
    assert.deepEqual(sent, [['select_content', expected('6_10')], ['select_content', expected('0')]]);
    assert.deepEqual(sanitizeAnalyticsParams(sent[0][1], 'select_content'), expected('6_10'), 'every parameter is allowlisted');
    assert.doesNotThrow(() => trackAttentionShowMore(3, () => { throw new Error('transport down'); }), 'analytics is best-effort');
});

// I2: Catch Up can show a Story only when the saved Teams cover the Team (R1 keeps them) and, once Catch Up has loaded this
// Sprint, its loaded keys hold the Story; an empty Set makes every row a plain Jira link, null leaves the reveal on.
test('test_catch_up_issue_keys_follow_saved_teams_and_loaded_scope', async () => {
    const { catchUpIssueKeysFor } = await import('../frontend/src/myTeam/attentionActions.js');
    const loaded = new Set(['E-1']);
    assert.equal(catchUpIssueKeysFor({ selectedTeams: ['all'], teamId: 't-a', loadedKeys: null }), null, 'all Teams, Catch Up not loaded yet');
    assert.equal(catchUpIssueKeysFor({ selectedTeams: ['t-b', 't-a'], teamId: 't-a', loadedKeys: loaded }), loaded);
    assert.deepEqual([...catchUpIssueKeysFor({ selectedTeams: ['t-b'], teamId: 't-a', loadedKeys: null })], [], 'the saved Teams leave the Team out');
    assert.deepEqual([...catchUpIssueKeysFor({ selectedTeams: [], teamId: 't-a' })], []);
});

test('test_reveal_in_catch_up_clears_facets_opens_catch_up_and_never_opens_a_window', async () => {
    const { revealInCatchUp } = await import('../frontend/src/myTeam/attentionActions.js');
    for (const result of ['revealed', 'missing']) {
        const events = [];
        const setters = Object.fromEntries(['setEngStatusFilter', 'setEngPriorityFilter', 'setEngProjectTrackFilter', 'setEngAllocationFilter', 'setShowTech', 'setShowProduct']
            .map(name => [name, value => events.push([name, value])]));
        const opened = [];
        const original = globalThis.window;
        globalThis.window = { open: (...args) => opened.push(args) };
        try {
            const run = revealInCatchUp({
                issueKey: 'E-9', editStoryPoints: true, facetSetters: setters, openCatchUp: () => events.push(['openCatchUp']),
                reveal: (target, options) => { events.push(['reveal', target, options]); return { done: Promise.resolve(result) }; },
                activate: key => events.push(['activate', key]),
            });
            await run.done; await new Promise(resolve => setImmediate(resolve));
        } finally { globalThis.window = original; }
        assert.deepEqual(events.find(event => event[0] === 'setEngStatusFilter'), ['setEngStatusFilter', null], 'a truly neutral status');
        assert.deepEqual(events.filter(event => event[0] !== 'activate' && !event[0].startsWith('set')), [['openCatchUp'], ['reveal', { kind: 'story', key: 'E-9' }, { mode: 'catch-up' }]]);
        assert.deepEqual(events.filter(event => event[0] === 'activate'), result === 'revealed' ? [['activate', 'E-9']] : []);
        assert.deepEqual(opened, [], `${result}: no window opens after the click`);
    }
});
