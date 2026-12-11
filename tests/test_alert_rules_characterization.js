const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');
const React = require('react');
const { renderToString } = require('react-dom/server');

// Characterization (green on the current code) of the Catch Up alert rules that My Team (#311) will share: the blocked status,
// the Story Points present rule, the excluded statuses, the Missing Labels predicate, flat issue-key dismissal, the readiness
// replacement of Empty and Waiting, and the per-group snapshot of dismissals. The rules live inline in dashboard.jsx
// (normalizeStatus, hasStoryPoints, isExcludedStatus) and in useEngAlerts.js today; the pins hold across their later move to
// alertRules.js, so the real functions are read out of the source, never re-implemented here.
const root = path.join(__dirname, '..');
const dashboardSource = fs.readFileSync(path.join(root, 'frontend/src/dashboard.jsx'), 'utf8');
const hookPath = path.join(root, 'frontend/src/eng/useEngAlerts.js');

function inlineFunction(name) {
    const start = dashboardSource.indexOf(`const ${name} = `);
    assert.notEqual(start, -1, `dashboard.jsx no longer defines ${name} inline; point this pin at its new owner`);
    const end = dashboardSource.indexOf('\n            };', start);
    const oneLine = dashboardSource.indexOf(';\n', start);
    const stop = end !== -1 && end < dashboardSource.indexOf('\n            const ', start + 10) ? end + '\n            };'.length : oneLine + 1;
    const body = dashboardSource.slice(start, stop);
    return new Function(`${body}; return ${name};`)();
}
const normalizeStatus = inlineFunction('normalizeStatus');
const hasStoryPoints = inlineFunction('hasStoryPoints');
const isExcludedStatus = inlineFunction('isExcludedStatus');

function story(key, status = 'In Progress', epicKey = 'PROD-1', extra = {}) {
    return { key, fields: { summary: key, status: { name: status }, priority: { name: 'High' }, customfield_10004: 3, teamId: 'team-a', teamName: 'Alpha', epicKey, ...extra } };
}
function epic(key, status = 'Analysis', extra = {}) {
    return { key, summary: key, status: { name: status }, priority: { name: 'High' }, teamId: 'team-a', teamName: 'Alpha', sprint: '7', totalStories: 1, projectClass: 'product', ...extra };
}
function inputs(overrides = {}) {
    return {
        scope: { activeGroupId: 'group-a', selectedSprint: '7', selectedSprintInfo: { name: 'Sprint 7' }, isAllTeamsSelected: true, selectedTeamSet: new Set(['team-a']), teamNameById: new Map([['team-a', 'Alpha'], ['team-b', 'Beta']]), teamOptions: [], capacityTasks: [], techProjectKeys: new Set(['TECH']), excludedEpicSet: new Set(), adHocEpicSet: new Set(), adHocEpicSignature: '' },
        dismissedAlertKeys: [], visibleTasks: [], normalizeStatus, isExcludedStatus,
        getTeamInfo: task => ({ id: task.fields?.teamId || 'unknown', name: task.fields?.teamName || 'Unknown Team' }),
        missingPlanningInfoTasks: [], isTaskInSelectedSprint: task => task.fields?.inSprint !== false,
        hasStoryPoints,
        priorityOrder: { High: 1, Low: 2 }, activeGroupTeamLabels: { 'team-a': ['alpha'], 'team-b': ['beta'] }, resolveTeamName: () => 'Alpha',
        tasks: [], alertScopeTooLarge: false, epicsInScope: [], isFutureSprintSelected: false,
        backlogProductEpics: [], backlogTechEpics: [], selectedSprintState: 'active', dismissedStoryRequirementIds: [], engWorkHierarchy: { alertTargets: [] }, readyToCloseEpicsInScope: [], readyToCloseTasks: [], selectionTasks: [], visibleTasksForList: [], searchQuery: '', epicDetails: {},
        engCatchUpFilters: { admitsProject: () => true, admitsEpicProjectTrack: () => true, admitsStatus: () => true, admitsPriority: () => true }, burnoutTaskFilter: null,
        ...overrides,
    };
}
let useEngAlerts;
function render(overrides = {}) {
    if (!useEngAlerts) {
        const code = esbuild.buildSync({ entryPoints: [hookPath], bundle: true, write: false, platform: 'node', format: 'cjs', external: ['react'] }).outputFiles[0].text;
        const module = { exports: {} };
        new Function('module', 'exports', 'require', code)(module, module.exports, require);
        useEngAlerts = module.exports.useEngAlerts;
    }
    let result;
    function Probe() { result = useEngAlerts(inputs(overrides)); return null; }
    renderToString(React.createElement(Probe));
    return result;
}
// The Story list the caller (App) hands the hook is the one source for Story-level rules.
const withStories = (tasks, overrides = {}) => render({ tasks, visibleTasks: tasks, visibleTasksForList: tasks, readyToCloseTasks: tasks, ...overrides });
const keys = values => values.map(value => value.task?.key || value.epic?.key || value.key);

// --- the rule functions themselves -------------------------------------------------------------------------------------

test('normalizeStatus lowercases, collapses inner whitespace and trims', () => {
    assert.equal(normalizeStatus('  In   PROGRESS '), 'in progress');
    assert.equal(normalizeStatus(null), '');
    assert.equal(normalizeStatus(undefined), '');
});

test('Story Points present: only a positive number counts, zero and non-numeric values are missing', () => {
    for (const missing of [null, undefined, '', 0, '0', '0.0', -1, 'abc', NaN]) {
        assert.equal(hasStoryPoints(story('PROD-1', 'To Do', 'E-1', { customfield_10004: missing })), false, `value ${String(missing)} is missing`);
    }
    for (const present of [1, 0.5, '3', '2.5', 13]) {
        assert.equal(hasStoryPoints(story('PROD-1', 'To Do', 'E-1', { customfield_10004: present })), true, `value ${String(present)} is present`);
    }
});

test('excluded statuses are exactly killed, postponed and done on the normalized status', () => {
    for (const status of ['killed', 'postponed', 'done']) assert.equal(isExcludedStatus(status), true, status);
    for (const status of ['incomplete', 'blocked', 'in progress', 'accepted', '', 'Done']) assert.equal(isExcludedStatus(status), false, status);
});

// --- Blocked -----------------------------------------------------------------------------------------------------------

test('Blocked: any normalized status containing "blocked" qualifies, an empty or excluded status never does', () => {
    const tasks = [
        story('PROD-1', 'Blocked'), story('PROD-2', '  BLOCKED   Review '), story('PROD-3', 'Unblocked'),
        story('PROD-4', 'In Progress'), story('PROD-5', ''), story('PROD-6', null),
        story('PROD-7', 'Done'),
    ];
    const result = withStories(tasks);
    // "Unblocked" qualifies: the rule is a substring test, not an exact status match. Pinned so a later move keeps it.
    assert.deepEqual(keys(result.visibleAlertCollections.blockedTasks), ['PROD-1', 'PROD-2', 'PROD-3']);
    assert.deepEqual([...result.blockedAlertKeySet].sort(), ['PROD-1', 'PROD-2', 'PROD-3']);
    assert.equal(result.alertCounts.blocked, 3);
});

test('Blocked is read from the visible Stories only and is not narrowed by the Team selection inside the hook', () => {
    const blocked = story('PROD-10', 'Blocked', 'PROD-1', { teamId: 'team-b', teamName: 'Beta' });
    const scope = { ...inputs().scope, isAllTeamsSelected: false };
    const other = render({ scope, tasks: [blocked], visibleTasks: [], visibleTasksForList: [blocked] });
    assert.equal(other.alertCounts.blocked, 0, 'a Story absent from visibleTasks is never Blocked');
    const included = render({ scope, tasks: [blocked], visibleTasks: [blocked], visibleTasksForList: [blocked] });
    assert.deepEqual(keys(included.visibleAlertCollections.blockedTasks), ['PROD-10']);
    assert.deepEqual(included.blockedAlertTeams.map(group => [group.id, group.name]), [['team-b', 'Beta']]);
});

test('Blocked rows are grouped by Team and sorted by priority then summary', () => {
    const tasks = [
        story('PROD-21', 'Blocked', 'PROD-1', { summary: 'Zeta', priority: { name: 'Low' } }),
        story('PROD-22', 'Blocked', 'PROD-1', { summary: 'Beta' }),
        story('PROD-23', 'Blocked', 'PROD-1', { summary: 'Alpha' }),
        story('PROD-24', 'Blocked', 'PROD-1', { teamId: 'team-b', teamName: 'Beta', summary: 'Other' }),
    ];
    const result = withStories(tasks);
    assert.deepEqual(result.blockedAlertTeams.map(group => [group.name, keys(group.items)]), [['Alpha', ['PROD-23', 'PROD-22', 'PROD-21']], ['Beta', ['PROD-24']]]);
});

// --- Story Points present (the Missing Info list) ----------------------------------------------------------------------

test('Missing Story Points: zero is missing, a positive number is not, every other status than the excluded three is read', () => {
    const tasks = [
        story('PROD-31', 'In Progress', 'PROD-1', { customfield_10004: 0 }),
        story('PROD-32', 'In Progress', 'PROD-1', { customfield_10004: 5 }),
        story('PROD-33', 'To Do', 'PROD-1', { customfield_10004: null }),
        story('PROD-34', 'Incomplete', 'PROD-1', { customfield_10004: null }),
        story('PROD-35', 'Blocked', 'PROD-1', { customfield_10004: null }),
    ];
    const result = withStories(tasks);
    assert.deepEqual([...result.missingAlertKeySet].sort(), ['PROD-31', 'PROD-33', 'PROD-34', 'PROD-35']);
    assert.deepEqual(result.visibleAlertCollections.consolidatedMissingStories.every(entry => entry.missingFields.join() === 'Story Points'), true);
});

test('Missing Story Points never reads a Killed, Done or Postponed Story, and a dismissed key is excluded', () => {
    const tasks = ['Killed', 'Done', 'Postponed'].map((status, index) => story(`PROD-4${index}`, status, 'PROD-1', { customfield_10004: 0 }));
    tasks.push(story('PROD-43', 'In Progress', 'PROD-1', { customfield_10004: 0 }));
    assert.deepEqual([...withStories(tasks).missingAlertKeySet], ['PROD-43']);
    assert.deepEqual([...withStories(tasks, { dismissedAlertKeys: ['PROD-43'] }).missingAlertKeySet], []);
});

test('Missing Story Points collects every missing field of one Story into one row, most missing first', () => {
    const tasks = [
        story('PROD-51', 'In Progress', '', { customfield_10004: 0, teamId: '', teamName: '' }),
        story('PROD-52', 'In Progress', '', { customfield_10004: 3 }),
        story('PROD-53', 'In Progress', 'PROD-1', { customfield_10004: 0 }),
    ];
    const result = withStories(tasks);
    assert.deepEqual(result.visibleAlertCollections.consolidatedMissingStories.map(entry => [entry.task.key, entry.missingFields]), [
        ['PROD-51', ['Story Points', 'Epic', 'Team']],
        ['PROD-52', ['Epic']],
        ['PROD-53', ['Story Points']],
    ]);
});

test('Missing Story Points under a Team selection keeps the selected Team and an unknown-Team Story, drops the other Team', () => {
    const scope = { ...inputs().scope, isAllTeamsSelected: false };
    const tasks = [
        story('PROD-61', 'In Progress', 'PROD-1', { customfield_10004: 0 }),
        story('PROD-62', 'In Progress', 'PROD-1', { customfield_10004: 0, teamId: 'team-b', teamName: 'Beta' }),
        story('PROD-63', 'In Progress', 'PROD-1', { customfield_10004: 0, teamId: '', teamName: '' }),
    ];
    assert.deepEqual([...withStories(tasks, { scope }).missingAlertKeySet].sort(), ['PROD-61', 'PROD-63']);
});

test('the server missing-info list only counts for the selected Sprint and never adds a Story with nothing missing', () => {
    const fine = story('PROD-71', 'In Progress', 'PROD-1', { missingFields: [] });
    const outside = story('PROD-72', 'In Progress', 'PROD-1', { missingFields: ['Assignee'], inSprint: false });
    const inside = story('PROD-73', 'In Progress', 'PROD-1', { missingFields: ['Assignee'] });
    const result = render({ missingPlanningInfoTasks: [fine, outside, inside], visibleTasksForList: [fine, outside, inside] });
    assert.deepEqual([...result.missingAlertKeySet], ['PROD-73']);
    assert.deepEqual(result.visibleAlertCollections.consolidatedMissingStories[0].missingFields, ['Assignee']);
});

// --- Dismissal is flat by issue key -------------------------------------------------------------------------------------

test('dismissing one issue key hides it in every category it appears in, and nothing else', () => {
    const tasks = [
        story('PROD-81', 'Blocked', 'PROD-1', { customfield_10004: 0 }),
        story('PROD-82', 'Blocked', 'PROD-1', { customfield_10004: 0 }),
    ];
    const before = withStories(tasks);
    assert.deepEqual([...before.blockedAlertKeySet].sort(), ['PROD-81', 'PROD-82']);
    assert.deepEqual([...before.missingAlertKeySet].sort(), ['PROD-81', 'PROD-82']);
    const after = withStories(tasks, { dismissedAlertKeys: ['PROD-81'] });
    assert.deepEqual([...after.blockedAlertKeySet], ['PROD-82']);
    assert.deepEqual([...after.missingAlertKeySet], ['PROD-82']);
    assert.equal(after.alertItemCount, before.alertItemCount - 2);
});

test('an Epic key dismissed in one Epic category is hidden in the others (Empty, Waiting, Ready to close, follow-up)', () => {
    const empty = epic('PROD-91', 'Analysis', { totalStories: 0 });
    const waiting = epic('PROD-92');
    const ready = epic('PROD-93', 'Accepted', { openChildCount: 0 });
    const doneStories = [story('PROD-94', 'Done', 'PROD-92'), story('PROD-95', 'Done', 'PROD-93')];
    const base = { tasks: doneStories, readyToCloseTasks: doneStories, epicsInScope: [empty, waiting], readyToCloseEpicsInScope: [ready, waiting] };
    const all = render(base);
    assert.deepEqual([...all.emptyAlertKeySet], ['PROD-91']);
    assert.deepEqual([...all.waitingAlertKeySet], ['PROD-92']);
    assert.deepEqual([...all.doneAlertKeySet], ['PROD-93']);
    const none = render({ ...base, dismissedAlertKeys: ['PROD-91', 'PROD-92', 'PROD-93'] });
    assert.equal(none.alertItemCount, 0);
    assert.deepEqual([...none.emptyAlertKeySet, ...none.waitingAlertKeySet, ...none.doneAlertKeySet], []);
});

test('a dismissed issue key does not dismiss a Story readiness requirement; only its composite id does', () => {
    const entry = { id: 'req-1', epic: epic('PROD-96'), team: { id: 'team-a', name: 'Alpha' } };
    const base = { engWorkHierarchy: { alertTargets: [entry] } };
    assert.deepEqual(keys(render({ ...base, dismissedAlertKeys: ['PROD-96'] }).visibleAlertCollections.needsStoriesEntries), ['PROD-96']);
    assert.deepEqual(render({ ...base, dismissedStoryRequirementIds: ['req-1'] }).visibleAlertCollections.needsStoriesEntries, []);
});

// --- Excluded statuses on the Epic categories --------------------------------------------------------------------------

test('Empty Epics never include a Killed, Done, Incomplete or In Progress Epic, nor one that has Stories', () => {
    const epics = [
        epic('PROD-101', 'Analysis', { totalStories: 0 }), epic('PROD-102', 'Killed', { totalStories: 0 }), epic('PROD-103', 'Done', { totalStories: 0 }),
        epic('PROD-104', 'Incomplete', { totalStories: 0 }), epic('PROD-105', 'In Progress', { totalStories: 0 }), epic('PROD-106', 'Analysis', { totalStories: 2 }),
        epic('PROD-107', 'Analysis', { totalStories: undefined }),
    ];
    assert.deepEqual([...render({ epicsInScope: epics }).emptyAlertKeySet], ['PROD-101']);
});

test('Ready to close requires Accepted or In Progress and a numeric zero of open children', () => {
    const candidates = [epic('PROD-111', 'Accepted', { openChildCount: 0 }), epic('PROD-112', 'In Progress', { openChildCount: 0 }), epic('PROD-113', 'Analysis', { openChildCount: 0 }), epic('PROD-114', 'Done', { openChildCount: 0 }), epic('PROD-115', 'Accepted', { openChildCount: 2 })];
    const tasks = candidates.map((value, index) => story(`PROD-12${index}`, 'Done', value.key));
    assert.deepEqual([...render({ tasks, readyToCloseTasks: tasks, readyToCloseEpicsInScope: candidates }).doneAlertKeySet].sort(), ['PROD-111', 'PROD-112']);
});

// --- Story readiness replaces Empty and Waiting -------------------------------------------------------------------------

test('a readiness row hides the same Epic from Empty and Waiting; a dismissed or postponed readiness row never falls back to them', () => {
    const empty = epic('PROD-131', 'Analysis', { totalStories: 0 });
    const waiting = epic('PROD-132');
    const tasks = [story('PROD-133', 'Done', 'PROD-132')];
    const base = { tasks, readyToCloseTasks: tasks, epicsInScope: [empty, waiting] };
    const fallback = render(base);
    assert.deepEqual([...fallback.emptyAlertKeySet], ['PROD-131'], 'with no readiness answer Empty stays');
    assert.deepEqual([...fallback.waitingAlertKeySet], ['PROD-132'], 'with no readiness answer Waiting stays');

    const targets = [
        { id: 'req-131', epic: empty, team: { id: 'team-a', name: 'Alpha' } },
        { id: 'req-132', epic: waiting, team: { id: 'team-a', name: 'Alpha' } },
    ];
    const replaced = render({ ...base, engWorkHierarchy: { alertTargets: targets } });
    assert.deepEqual([...replaced.needsStoriesAlertKeySet].sort(), ['PROD-131', 'PROD-132']);
    assert.deepEqual([...replaced.emptyAlertKeySet, ...replaced.waitingAlertKeySet], []);

    const dismissed = render({ ...base, engWorkHierarchy: { alertTargets: targets }, dismissedStoryRequirementIds: ['req-131', 'req-132'] });
    assert.deepEqual([...dismissed.needsStoriesAlertKeySet], [], 'dismissed rows leave Stories Required');
    assert.deepEqual([...dismissed.emptyAlertKeySet, ...dismissed.waitingAlertKeySet], [], 'and never reappear as Empty or Waiting');
    assert.equal(dismissed.alertItemCount, 0);

    const postponed = render({ ...base, engWorkHierarchy: { alertTargets: [{ id: 'req-p', epic: epic('PROD-131', 'Postponed', { totalStories: 0 }), team: { id: 'team-a', name: 'Alpha' } }] } });
    assert.deepEqual([...postponed.emptyAlertKeySet], [], 'a postponed readiness row is not shown but still owns its Epic');
});

test('a Sprint state with no readiness (closed) shows no readiness row but its targets still own their Epics', () => {
    const empty = epic('PROD-141', 'Analysis', { totalStories: 0 });
    const result = render({ selectedSprintState: 'closed', epicsInScope: [empty], engWorkHierarchy: { alertTargets: [{ id: 'req-141', epic: empty, team: { id: 'team-a', name: 'Alpha' } }] } });
    assert.deepEqual(result.visibleAlertCollections.needsStoriesEntries, []);
    assert.deepEqual([...result.emptyAlertKeySet], []);
});

// --- Failed or incomplete sources never remove or empty an existing alert ---------------------------------------------

test('an absent readiness answer (failed, loading or not ready) adds nothing and removes no existing alert', () => {
    const tasks = [story('PROD-151', 'Blocked', 'PROD-1', { customfield_10004: 0 })];
    const empty = epic('PROD-152', 'Analysis', { totalStories: 0 });
    const withoutAnswer = withStories(tasks, { epicsInScope: [empty], engWorkHierarchy: { alertTargets: [] } });
    const withoutHierarchy = withStories(tasks, { epicsInScope: [empty], engWorkHierarchy: {} });
    for (const result of [withoutAnswer, withoutHierarchy]) {
        assert.deepEqual([...result.blockedAlertKeySet], ['PROD-151']);
        assert.deepEqual([...result.missingAlertKeySet], ['PROD-151']);
        assert.deepEqual([...result.emptyAlertKeySet], ['PROD-152']);
        assert.equal(result.alertCounts.needsStories, 0);
    }
});

test('an oversized Epic scope empties only the Epic producers; Story and readiness sources stay', () => {
    const tasks = [story('PROD-161', 'Blocked', 'PROD-1', { customfield_10004: 0 })];
    const empty = epic('PROD-162', 'Analysis', { totalStories: 0 });
    const entry = { id: 'req-163', epic: epic('PROD-163'), team: { id: 'team-a', name: 'Alpha' } };
    const result = withStories(tasks, { alertScopeTooLarge: true, epicsInScope: [empty], engWorkHierarchy: { alertTargets: [entry] } });
    assert.deepEqual([...result.emptyAlertKeySet], []);
    assert.deepEqual([...result.blockedAlertKeySet], ['PROD-161']);
    assert.deepEqual([...result.missingAlertKeySet], ['PROD-161']);
    assert.deepEqual([...result.needsStoriesAlertKeySet], ['PROD-163']);
});

test('combined model: an Initiative whose child data the server marked incomplete is never read as empty, waiting or ready to close', () => {
    const incomplete = { workModel: 'rnd_2027' };
    const emptyEpic = epic('PROD-171', 'Analysis', { totalStories: 0, childDataComplete: false });
    const completeEmpty = epic('PROD-172', 'Analysis', { totalStories: 0, childDataComplete: true });
    const absentFlag = epic('PROD-173', 'Analysis', { totalStories: 0 });
    const waiting = epic('PROD-174', 'Analysis', { childDataComplete: false });
    const ready = epic('PROD-175', 'Accepted', { openChildCount: 0, childDataComplete: false });
    const tasks = [story('PROD-176', 'Done', 'PROD-174'), story('PROD-177', 'Done', 'PROD-175')];
    const result = render({ ...incomplete, tasks, readyToCloseTasks: tasks, epicsInScope: [emptyEpic, completeEmpty, absentFlag, waiting], readyToCloseEpicsInScope: [ready] });
    assert.deepEqual([...result.emptyAlertKeySet].sort(), ['PROD-172', 'PROD-173']);
    assert.deepEqual([...result.waitingAlertKeySet], []);
    assert.deepEqual([...result.doneAlertKeySet], []);
    // Legacy ignores the flag entirely.
    const legacy = render({ tasks, readyToCloseTasks: tasks, epicsInScope: [emptyEpic, waiting], readyToCloseEpicsInScope: [ready] });
    assert.deepEqual([...legacy.emptyAlertKeySet], ['PROD-171']);
    assert.deepEqual([...legacy.waitingAlertKeySet], ['PROD-174']);
    assert.deepEqual([...legacy.doneAlertKeySet], ['PROD-175']);
});

test('an unknown ready-to-close child count fails closed, so a partial page never reads as all done', () => {
    const unknown = epic('PROD-181', 'Accepted');
    const tasks = [story('PROD-182', 'Done', 'PROD-181')];
    assert.deepEqual([...render({ tasks, readyToCloseTasks: tasks, readyToCloseEpicsInScope: [unknown] }).doneAlertKeySet], []);
});

// --- Missing Labels predicate ------------------------------------------------------------------------------------------

const futureLegacy = (epics, extra = {}) => render({ isFutureSprintSelected: true, selectedSprintState: 'future', epicsInScope: epics, ...extra });
const labelKeys = result => keys(result.visibleAlertCollections.missingLabelEpics);

test('Missing Labels (Legacy) flags a future-Sprint Epic lacking the Sprint label or the Team label, only in a future Sprint', () => {
    const complete = epic('PROD-201', 'Analysis', { labels: ['Sprint 7', 'alpha'] });
    const noSprintLabel = epic('PROD-202', 'Analysis', { labels: ['alpha'] });
    const noTeamLabel = epic('PROD-203', 'Analysis', { labels: ['Sprint 7'] });
    const noLabels = epic('PROD-204');
    const epics = [complete, noSprintLabel, noTeamLabel, noLabels];
    assert.deepEqual(labelKeys(futureLegacy(epics)), ['PROD-202', 'PROD-203', 'PROD-204']);
    assert.deepEqual(labelKeys(render({ isFutureSprintSelected: false, epicsInScope: epics })), [], 'never in a current Sprint');
});

test('Missing Labels (Legacy) skips Backlog and Missing Team Epics, other-Sprint Epics, terminal and dismissed Epics', () => {
    const backlog = epic('PROD-211', 'Analysis', { sprint: '' });
    const noTeam = epic('PROD-212', 'Analysis', { teamId: '', teamName: '' });
    const otherSprint = epic('PROD-213', 'Analysis', { sprint: '8' });
    const killed = epic('PROD-214', 'Killed');
    const done = epic('PROD-215', 'Done');
    const dismissed = epic('PROD-216');
    const flagged = epic('PROD-217');
    const result = futureLegacy([backlog, noTeam, otherSprint, killed, done, dismissed, flagged], { backlogProductEpics: [backlog], dismissedAlertKeys: ['PROD-216'] });
    assert.deepEqual(labelKeys(result), ['PROD-217']);
});

test('Missing Labels is unavailable, not flagged, while the Epic scope is too large to read', () => {
    assert.deepEqual(labelKeys(futureLegacy([epic('PROD-221')], { alertScopeTooLarge: true })), []);
    assert.deepEqual(labelKeys(futureLegacy([epic('PROD-221')])), ['PROD-221'], 'control: the same Epic is flagged when the scope is readable');
});

const delivery = (epics, extra = {}) => futureLegacy(epics, { workModel: 'rnd_2027', activeGroupMissingInfoComponents: ['Alpha Component'], activeGroupAllocationTypes: [{ value: 'Run', type: 'product' }], ...extra });

test('Missing Labels (DELIVERY) is flagged only with neither a Department Component nor an Allocation Category', () => {
    const result = delivery([
        epic('PROD-231', 'Analysis', { components: ['alpha component'], allocation: 'Other' }),
        epic('PROD-232', 'Analysis', { components: ['Elsewhere'], allocation: ' Run ' }),
        epic('PROD-233', 'Analysis', { components: ['Elsewhere'], allocation: 'Other' }),
        epic('PROD-234', 'Analysis', {}),
        epic('PROD-235', 'Analysis', { components: ['  ALPHA Component  '] }),
    ]);
    assert.deepEqual(labelKeys(result), ['PROD-233', 'PROD-234']);
});

test('Missing Labels (DELIVERY) is silent with no configured Component and no Allocation, and uses either one alone', () => {
    const epics = [epic('PROD-241', 'Analysis', { components: ['Elsewhere'] })];
    assert.deepEqual(labelKeys(delivery(epics, { activeGroupMissingInfoComponents: [], activeGroupAllocationTypes: [] })), [], 'unconfigured is silent');
    assert.deepEqual(labelKeys(delivery(epics, { activeGroupAllocationTypes: [] })), ['PROD-241'], 'Components alone configure the check');
    assert.deepEqual(labelKeys(delivery(epics, { activeGroupMissingInfoComponents: [] })), ['PROD-241'], 'Allocation alone configures the check');
    assert.deepEqual(labelKeys(delivery([epic('PROD-242', 'Analysis', { components: ['Alpha Component'] })], { activeGroupAllocationTypes: [] })), []);
});

test('Missing Labels (DELIVERY) is future-Sprint only and reads only Epics carrying the selected Sprint value', () => {
    const inSprint = epic('PROD-251', 'Analysis', {});
    const otherSprint = epic('PROD-252', 'Analysis', { sprint: '8', fields: { customfield_10101: [{ id: 8, name: 'Sprint 8' }] } });
    assert.deepEqual(labelKeys(delivery([inSprint, otherSprint])), ['PROD-251']);
    assert.deepEqual(labelKeys(delivery([inSprint, otherSprint], { isFutureSprintSelected: false, selectedSprintState: 'active' })), []);
});

test('Missing Labels (DELIVERY) leaves Backlog and Missing Team parent hygiene retired and excludes terminal and dismissed Initiatives', () => {
    const result = delivery([epic('PROD-261', 'Killed'), epic('PROD-262', 'Done'), epic('PROD-263'), epic('PROD-264'), epic('PROD-265', 'Analysis', { teamId: '', teamName: '' })], { dismissedAlertKeys: ['PROD-263'] });
    assert.deepEqual(labelKeys(result), ['PROD-264', 'PROD-265']);
    assert.deepEqual(result.visibleAlertCollections.backlogEpics, []);
    assert.deepEqual(result.visibleAlertCollections.missingTeamEpics, []);
});

// --- Snapshot save and restore per group -------------------------------------------------------------------------------

function sliceBetween(source, startNeedle, endNeedle) {
    const start = source.indexOf(startNeedle);
    assert.notEqual(start, -1, `missing ${startNeedle}`);
    const end = source.indexOf(endNeedle, start);
    assert.notEqual(end, -1, `missing ${endNeedle}`);
    return source.slice(start, end);
}

test('dismissed issue keys are saved in the per-group snapshot and restored (or reset to empty) when that group becomes active', () => {
    const defaults = sliceBetween(dashboardSource, 'const buildDefaultGroupState', 'const buildGroupStateSnapshot');
    const save = sliceBetween(dashboardSource, 'const buildGroupStateSnapshot', 'const applyGroupState');
    const restore = sliceBetween(dashboardSource, 'const applyGroupState', 'const groupStateSnapshot = React.useMemo');
    const deps = sliceBetween(dashboardSource, 'const groupStateSnapshot = React.useMemo', 'useEffect(() => {\n                if (!activeGroupId) return;');
    assert.match(defaults, /dismissedAlertKeys: \[\],/, 'a group with no snapshot starts with no dismissal');
    assert.match(save, /dismissedAlertKeys,/, 'the snapshot carries the dismissed keys');
    assert.match(restore, /setDismissedAlertKeys\(nextState\.dismissedAlertKeys \|\| \[\]\);/, 'restoring a snapshot (or its default) replaces the keys');
    assert.match(deps, /dismissedAlertKeys,/, 'a dismissal re-saves the snapshot');
    assert.match(restore, /alertDismissedRef\.current = false;/, 'a restore clears the "just dismissed" marker');
    // Composite requirement ids are not part of the snapshot: they reset when the group or Sprint scope changes.
    assert.doesNotMatch(save, /dismissedStoryRequirementIds/);
    assert.doesNotMatch(restore, /DismissedStoryRequirementIds/);
    assert.match(dashboardSource, /setDismissedStoryRequirementIds\(\[\]\);\s*setStoryRequirementNavigationError\(''\);\s*clearAlertPin\(\);/);
});

test('the snapshot is stored under the active group id only, behind the planning hydration and active-group guards', () => {
    const effect = sliceBetween(dashboardSource, 'useEffect(() => {\n                if (!activeGroupId) return;\n                if (activeGroupRef.current !== activeGroupId) return;', '}, [activeGroupId, groupStateSnapshot, planningScopeKey]);');
    assert.match(effect, /groupStateRef\.current\.set\(activeGroupId, /);
    assert.match(effect, /if \(planningScopeKey && planningHydratedScopeRef\.current !== planningScopeKey\) return;/);
});

test('dismissing an issue sets the dismissed marker and appends its key once', () => {
    const dismiss = sliceBetween(dashboardSource, 'const dismissAlertItem = (taskKey', 'const handleDependencyFocusClick');
    assert.match(dismiss, /alertDismissedRef\.current = true;/);
    assert.match(dismiss, /setDismissedAlertKeys\(prev => \(prev\.includes\(taskKey\) \? prev : \[\.\.\.prev, taskKey\]\)\);/);
});
