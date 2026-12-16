// Lead Times client collapse of Legacy <-> DELIVERY lineages (plan EXEC-stats-lineage-migration, Task 4: D-L4, D-L7).
// Synthetic keys only (LEG-*, DLV-*).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const esbuild = require('esbuild');

function load(file) {
    const code = esbuild.buildSync({ entryPoints: [path.join(__dirname, '..', 'frontend', 'src', ...file)], bundle: true, write: false,
        format: 'cjs', platform: 'node' }).outputFiles[0].text;
    const module = { exports: {} };
    new Function('module', 'exports', 'require', code)(module, module.exports, require);
    return module.exports;
}
const lineageModule = load(['stats', 'statsLineage.js']);
const cohort = load(['cohort', 'cohortUtils.js']);

const row = (key, overrides = {}) => ({
    key, summary: `Summary ${key}`, projectKey: key.split('-')[0], team: { id: `t-${key}`, name: `Team ${key}` },
    assignee: { id: `a-${key}`, name: `Person ${key}` }, createdDate: '2026-05-01', terminalDate: null, status: 'open',
    jiraStatus: 'In Progress', leadTimeDays: 10, createdQuarter: '2026Q2', createdMonth: '2026-05', terminalDateSource: null, ...overrides,
});
const member = (key, overrides = {}) => ({ key, projectKey: key.split('-')[0], createdDate: '2026-05-01', terminalDate: null, status: 'open', inFetchedSet: true, ...overrides });

// LEG-10 (created 2026-05-01, Killed 2026-11-01) continues in DLV-20 (created 2027-01-05, still open).
function openPair({ headInSet = true, legacyInSet = true } = {}) {
    const lineage = {
        id: 'DLV-20,LEG-10', headKey: 'DLV-20', headStatus: 'In Progress', memberKeys: ['DLV-20', 'LEG-10'], sourceKeys: ['LEG-10'],
        startDate: '2026-05-01', startQuarter: '2026Q2', startMonth: '2026-05', endDate: null, status: 'open', leadTimeDays: 250,
        terminalDateSource: null,
        members: [member('DLV-20', { createdDate: '2027-01-05', inFetchedSet: headInSet }),
            member('LEG-10', { terminalDate: '2026-11-01', status: 'Killed', inFetchedSet: legacyInSet })],
        head: { summary: 'Summary DLV-20', team: { id: 't-head', name: 'Head Team' }, assignee: { id: 'a-head', name: 'Head Person' }, jiraStatus: 'In Progress' },
    };
    const legacy = row('LEG-10', { terminalDate: '2026-11-01', status: 'Killed', jiraStatus: 'Killed', leadTimeDays: 184, lineage });
    const head = row('DLV-20', { createdDate: '2027-01-05', createdQuarter: '2027Q1', createdMonth: '2027-01', team: lineage.head.team,
        assignee: lineage.head.assignee, leadTimeDays: 30, lineage });
    return { lineage, legacy, head };
}

// LEG-30 (Done 2026-12-01) and LEG-31 (Done 2026-10-01) consolidate into DLV-40 (Done 2027-02-01).
function donePair() {
    const lineage = {
        id: 'DLV-40,LEG-30,LEG-31', headKey: 'DLV-40', headStatus: 'Done', memberKeys: ['DLV-40', 'LEG-30', 'LEG-31'], sourceKeys: ['LEG-30', 'LEG-31'],
        startDate: '2026-04-02', startQuarter: '2026Q2', startMonth: '2026-04', endDate: '2027-02-01', status: 'Done', leadTimeDays: 305,
        terminalDateSource: 'resolutiondate',
        members: [member('DLV-40', { createdDate: '2027-01-02', terminalDate: '2027-02-01', status: 'Done' }),
            member('LEG-30', { createdDate: '2026-04-02', terminalDate: '2026-12-01', status: 'Done', capacityType: 'ad_hoc', inFetchedSet: false }),
            member('LEG-31', { projectKey: 'LEGB', createdDate: '2026-06-01', terminalDate: '2026-10-01', status: 'Done', inFetchedSet: false })],
        head: { summary: 'Summary DLV-40', team: null, assignee: null, jiraStatus: 'Done' },
    };
    return { lineage, head: row('DLV-40', { createdDate: '2027-01-02', terminalDate: '2027-02-01', status: 'Done', jiraStatus: 'Done', leadTimeDays: 30, lineage }) };
}

test('a valid lineage collapses into one row with the collapsed-row shape (head identity, lineage dates and status)', () => {
    const { lineage, legacy, head } = openPair();
    const plain = row('DLV-99');
    const rows = lineageModule.collapseCohortLineages([legacy, plain, head], { mode: 'created', range: { startDate: '2026-04-01', endDate: '2027-03-31' } });
    assert.equal(rows.length, 2);
    assert.equal(rows[1], plain, 'a row without lineage keeps its identity');
    assert.deepEqual(rows[0], {
        key: 'DLV-20', summary: 'Summary DLV-20', team: lineage.head.team, assignee: lineage.head.assignee, jiraStatus: 'In Progress',
        projectKey: 'DLV', memberProjectKeys: ['DLV', 'LEG'], createdDate: '2026-05-01', createdQuarter: '2026Q2', createdMonth: '2026-05',
        terminalDate: null, status: 'open', leadTimeDays: 250, terminalDateSource: null, lineage,
    });
});

test('a head outside the fetched set takes its identity from lineage.head, and capacityType is ad_hoc when any member is', () => {
    const { lineage, legacy } = openPair({ headInSet: false });
    const [collapsed] = lineageModule.collapseCohortLineages([legacy], { mode: 'created', range: { startDate: '2026-04-01', endDate: '2026-06-30' } });
    assert.equal(collapsed.key, 'DLV-20');
    assert.equal(collapsed.summary, 'Summary DLV-20');
    assert.equal(collapsed.team, lineage.head.team);
    assert.equal(collapsed.assignee, lineage.head.assignee);
    assert.equal(collapsed.jiraStatus, 'In Progress');
    assert.equal('capacityType' in collapsed, false);
    const done = donePair();
    const [consolidated] = lineageModule.collapseCohortLineages([done.head], { mode: 'closed', range: { startDate: '2027-01-01', endDate: '2027-03-31' } });
    assert.equal(consolidated.capacityType, 'ad_hoc');
    assert.deepEqual(consolidated.memberProjectKeys, ['DLV', 'LEG', 'LEGB']);
    assert.equal(consolidated.terminalDate, '2027-02-01');
    assert.equal(consolidated.leadTimeDays, 305);
});

test('Created mode places a lineage by its start: a range holding only the DELIVERY creation drops it', () => {
    const { legacy, head } = openPair();
    assert.deepEqual(lineageModule.collapseCohortLineages([head], { mode: 'created', range: { startDate: '2027-01-01', endDate: '2027-03-31' } }), []);
    const [kept] = lineageModule.collapseCohortLineages([legacy], { mode: 'created', range: { startDate: '2026-04-01', endDate: '2026-06-30' } });
    assert.equal(kept.key, 'DLV-20');
    assert.equal(kept.createdQuarter, '2026Q2');
});

test('Closed and Last N place a lineage by the head end', () => {
    const done = donePair();
    // The Legacy source closed in 2026Q4, the lineage ends with its head in 2027Q1.
    const legacyRow = row('LEG-30', { createdDate: '2026-04-02', terminalDate: '2026-12-01', status: 'Done', jiraStatus: 'Done', lineage: done.lineage });
    assert.deepEqual(lineageModule.collapseCohortLineages([legacyRow], { mode: 'closed', range: { startDate: '2026-10-01', endDate: '2026-12-31' } }), []);
    const [closed] = lineageModule.collapseCohortLineages([legacyRow], { mode: 'closed', range: { startDate: '2027-01-01', endDate: '2027-03-31' } });
    assert.equal(closed.key, 'DLV-40');
    const lastN = lineageModule.collapseCohortLineages([legacyRow, row('LEG-77', { terminalDate: '2027-01-15', status: 'Done' })], { mode: 'last_n', range: null });
    assert.deepEqual(cohort.selectLastClosedEpics(lastN, 1).map(item => item.key), ['DLV-40'], 'Last N ranks the lineage by the head end');
});

// The server already resolved status and end (D-L3); each fixture is built with the status it would send, never mutated.
function legacyClosedOpenHead(status) {
    const { lineage } = openPair({ headInSet: false });
    const closed = { ...lineage, members: [lineage.members[0], { ...lineage.members[1], status }] };
    return row('LEG-10', { terminalDate: '2026-11-01', status, jiraStatus: status, lineage: closed });
}

test('a Legacy Epic closed Done, Killed or Incomplete with an open head is open and never counted as closed work', () => {
    for (const status of ['Done', 'Killed', 'Incomplete']) {
        const legacy = legacyClosedOpenHead(status);
        const rows = lineageModule.collapseCohortLineages([legacy], { mode: 'created', range: { startDate: '2026-04-01', endDate: '2026-06-30' } });
        assert.equal(cohort.normalizeCohortStatus(rows[0].status), 'open', status);
        assert.equal(rows[0].jiraStatus, 'In Progress', status);
        const summary = cohort.aggregateCohortSummary(rows);
        assert.equal(summary.done + summary.killed + summary.incomplete, 0, status);
        assert.equal(summary.open, 1, status);
        const closedRows = lineageModule.collapseCohortLineages([legacy], { mode: 'closed', range: { startDate: '2026-10-01', endDate: '2026-12-31' } });
        assert.deepEqual(cohort.filterCohortIssues(closedRows, { closedOnly: true, statusToggles: { done: true, killed: true, incomplete: true } }), [], status);
    }
});

// D-L3 rule 3: a Killed, Incomplete or Postponed head with a Done Legacy source is Done at the Legacy Done date.
test('a terminal head with a Done Legacy source shows and counts as Done', () => {
    for (const headStatus of ['Killed', 'Incomplete', 'Postponed']) {
        const lineage = {
            id: 'DLV-60,LEG-50', headKey: 'DLV-60', headStatus, memberKeys: ['DLV-60', 'LEG-50'], sourceKeys: ['LEG-50'],
            startDate: '2026-04-01', startQuarter: '2026Q2', startMonth: '2026-04', endDate: '2026-12-15', status: 'Done', leadTimeDays: 258,
            terminalDateSource: 'resolutiondate',
            members: [member('DLV-60', { createdDate: '2027-01-03', terminalDate: '2027-01-20', status: headStatus }),
                member('LEG-50', { createdDate: '2026-04-01', terminalDate: '2026-12-15', status: 'Done' })],
            head: { summary: 'Summary DLV-60', team: null, assignee: null, jiraStatus: headStatus },
        };
        const head = row('DLV-60', { createdDate: '2027-01-03', terminalDate: '2027-01-20', status: headStatus, jiraStatus: headStatus, lineage });
        const legacy = row('LEG-50', { createdDate: '2026-04-01', terminalDate: '2026-12-15', status: 'Done', jiraStatus: 'Done', lineage });
        const rows = lineageModule.collapseCohortLineages([legacy, head], { mode: 'created', range: { startDate: '2026-04-01', endDate: '2027-03-31' } });
        assert.equal(rows.length, 1, headStatus);
        assert.equal(rows[0].status, 'Done', headStatus);
        assert.equal(rows[0].jiraStatus, 'Done', `${headStatus}: the pill agrees with the count`);
        const summary = cohort.aggregateCohortSummary(rows);
        assert.deepEqual([summary.done, summary.killed, summary.incomplete, summary.postponed], [1, 0, 0, 0], headStatus);
        const completed = cohort.buildCompletedEpicsBars(rows);
        assert.deepEqual(completed.map(bar => [bar.key, bar.status, bar.daysOpen]), [['DLV-60', 'Done', 258]], headStatus);
        assert.deepEqual(cohort.filterCohortIssues(rows, { statusToggles: { done: true, killed: false, incomplete: false, postponed: false } }).map(item => item.key), ['DLV-60'], headStatus);
    }
    // A head whose own Jira status is non-terminal keeps it (workflow card counts stay as Jira reports them).
    const { legacy } = openPair({ headInSet: false });
    assert.equal(lineageModule.collapseCohortLineages([legacy], { mode: 'created', range: { startDate: '2026-04-01', endDate: '2026-06-30' } })[0].jiraStatus, 'In Progress');
});

test('a lineage without an id is still collapsed once, by its head key', () => {
    const { lineage, legacy, head } = openPair();
    const noId = { ...lineage, id: undefined };
    const rows = lineageModule.collapseCohortLineages([{ ...legacy, lineage: noId }, { ...head, lineage: noId }], { mode: 'created', range: { startDate: '2026-04-01', endDate: '2027-03-31' } });
    assert.deepEqual(rows.map(item => item.key), ['DLV-20']);
});

test('rows without a lineage (absent, ambiguous or incomplete) are unchanged and keep their identity', () => {
    const rows = [row('LEG-1'), row('DLV-2', { status: 'Done', terminalDate: '2027-01-02' }), row('LEG-3', { capacityType: 'ad_hoc' })];
    const out = lineageModule.collapseCohortLineages(rows, { mode: 'created', range: { startDate: '2026-01-01', endDate: '2027-12-31' } });
    assert.equal(out.length, 3);
    out.forEach((item, index) => assert.equal(item, rows[index]));
    assert.deepEqual(lineageModule.collapseCohortLineages(null, {}), []);
});

test('project options include Legacy member projects and the project filter matches any member', () => {
    const { legacy, head } = openPair();
    const done = donePair();
    const raw = [head, done.head, row('X-1')];
    assert.deepEqual(cohort.deriveProjectOptions(raw).map(option => option.value), ['all', 'DLV', 'LEG', 'LEGB', 'X']);
    const collapsed = lineageModule.collapseCohortLineages([legacy, head, done.head], { mode: 'created', range: { startDate: '2026-01-01', endDate: '2027-12-31' } });
    const keys = project => cohort.filterCohortIssues(collapsed, { projectKey: project }).map(item => item.key);
    assert.deepEqual(keys('LEG'), ['DLV-20', 'DLV-40']);
    assert.deepEqual(keys('LEGB'), ['DLV-40']);
    assert.deepEqual(keys('DLV'), ['DLV-20', 'DLV-40']);
    assert.equal(collapsed[0].projectKey, 'DLV', 'the head project is the one shown');
});

test('exclusion hides a lineage when any member key is listed or any member is Ad Hoc', () => {
    const { legacy, head } = openPair();
    const done = donePair();
    const collapsed = lineageModule.collapseCohortLineages([legacy, head, done.head], { mode: 'created', range: { startDate: '2026-01-01', endDate: '2027-12-31' } });
    const keys = filters => cohort.filterCohortIssues(collapsed, filters).map(item => item.key);
    assert.deepEqual(keys({ excludeEpicKeys: new Set(['LEG-10']) }), ['DLV-40'], 'a listed Legacy source hides its lineage');
    assert.deepEqual(keys({ excludeEpicKeys: ['DLV-40'] }), ['DLV-20']);
    assert.deepEqual(keys({ excludeAdHoc: true }), ['DLV-20'], 'an Ad Hoc Legacy source hides its lineage');
    assert.deepEqual(keys({}), ['DLV-20', 'DLV-40']);
});

test('the note counts the displayed lineage rows in the heads\' word and the other counts from meta.lineage', () => {
    const words = { parent: 'Epic', parents: 'Epics' };
    const headWords = { parent: 'Initiative', parents: 'Initiatives' };
    const note = (meta, shown) => lineageModule.lineageNoteText(meta, { shown, words, headWords });
    assert.equal(note(null, 3), '');
    assert.equal(note({ computed: true, valid: 0, ambiguous: 0, incomplete: 0 }, 0), '');
    assert.equal(note({ computed: true, valid: 5, ambiguous: 0, incomplete: 0 }, 3), '3 Initiatives include their earlier Legacy history.');
    assert.equal(note({ computed: true, valid: 5, ambiguous: 0, incomplete: 0 }, 0), '', 'lineages placed outside the range or filtered out are not counted');
    assert.equal(note({ computed: true, valid: 2, ambiguous: 4, incomplete: 5 }, 2),
        '2 Initiatives include their earlier Legacy history. Couldn\u2019t read the Legacy history of 5 Epics.', 'meta.ambiguous alone adds no sentence: held-back rows on display do');
    assert.equal(note({ computed: true, valid: 1, ambiguous: 1, incomplete: 1 }, 1),
        '1 Initiative includes its earlier Legacy history. Couldn\u2019t read the Legacy history of 1 Epic.');
    assert.equal(lineageModule.lineageNoteText({ computed: true, valid: 2 }, { shown: 2, words }), '2 Epics include their earlier Legacy history.', 'no head words: the viewed words');
});

test('the summary counts the displayed lineage rows after placement and filters', () => {
    const { legacy, head } = openPair();
    const done = donePair();
    const placed = lineageModule.collapseCohortLineages([legacy, head, done.head, row('X-1')], { mode: 'created', range: { startDate: '2026-01-01', endDate: '2027-12-31' } });
    assert.equal(cohort.aggregateCohortSummary(placed).lineages, 2);
    assert.equal(cohort.aggregateCohortSummary(cohort.filterCohortIssues(placed, { excludeAdHoc: true })).lineages, 1, 'a filtered-out lineage is not counted');
    const outside = lineageModule.collapseCohortLineages([head, row('X-1')], { mode: 'created', range: { startDate: '2027-01-01', endDate: '2027-03-31' } });
    assert.equal(cohort.aggregateCohortSummary(outside).lineages, 0, 'a lineage placed outside the range is not counted');
});

test('the from text names one Legacy key or counts the Legacy parents with the Legacy parent word', () => {
    assert.equal(lineageModule.lineageFromText(null, 'Epic'), '');
    assert.equal(lineageModule.lineageFromText([], 'Epic'), '');
    assert.equal(lineageModule.lineageFromText(['LEG-10'], 'Epic'), ' · from LEG-10');
    assert.equal(lineageModule.lineageFromText(['LEG-30', 'LEG-31'], 'Epic'), ' · from 2 Legacy Epics');
    assert.equal(lineageModule.lineageFromText(['LEG-30', 'LEG-31'], 'Feature'), ' · from 2 Legacy Features');
});

test('bars carry the lineage sources only for collapsed rows', () => {
    const done = donePair();
    const collapsed = lineageModule.collapseCohortLineages([done.head, row('X-1', { status: 'Done', terminalDate: '2027-01-10' })], { mode: 'closed', range: { startDate: '2027-01-01', endDate: '2027-03-31' } });
    const bars = cohort.buildCompletedEpicsBars(collapsed);
    assert.deepEqual(bars.find(bar => bar.key === 'DLV-40').lineageSourceKeys, ['LEG-30', 'LEG-31']);
    assert.equal('lineageSourceKeys' in bars.find(bar => bar.key === 'X-1'), false);
    const { legacy } = openPair({ headInSet: false });
    const open = cohort.buildOpenEpicsBars(lineageModule.collapseCohortLineages([legacy], { mode: 'created', range: { startDate: '2026-04-01', endDate: '2026-06-30' } }));
    assert.deepEqual(open[0].lineageSourceKeys, ['LEG-10']);
    assert.equal(open[0].teamName, 'Head Team');
});

// Operator 2026-12-01 ("hold back"): a Legacy row related to two or more DELIVERY items (ambiguous) never merges; while
// its own status is Done, Killed or Incomplete it counts as open work with no end and lead time to today.
const heldBack = (status, overrides = {}) => row('LEG-70', { createdDate: '2026-04-01', terminalDate: '2026-05-01', status, jiraStatus: status,
    leadTimeDays: 61, terminalDateSource: 'resolutiondate', lineage: { state: 'ambiguous', headKeys: ['DLV-71', 'DLV-72'] }, ...overrides });
const TODAY = new Date('2026-06-30T00:00:00');

test('an ambiguous Legacy row closed Done, Killed or Incomplete is held back as open work with its own identity', () => {
    for (const status of ['Done', 'Killed', 'Incomplete']) {
        const source = heldBack(status);
        const [held] = lineageModule.collapseCohortLineages([source], { mode: 'created', range: { startDate: '2026-04-01', endDate: '2026-06-30' }, today: TODAY });
        assert.notEqual(held, source, status);
        assert.deepEqual({ ...held }, { ...source, status: 'open', terminalDate: null, leadTimeDays: 90, terminalDateSource: null }, status);
        const summary = cohort.aggregateCohortSummary([held]);
        assert.deepEqual([summary.open, summary.done, summary.killed, summary.incomplete, summary.resolvedWithDate, summary.heldBack, summary.lineages], [1, 0, 0, 0, 0, 1, 0], status);
        assert.deepEqual(cohort.buildOpenEpicsBars([held], { today: TODAY }).map(bar => [bar.key, bar.daysOpen]), [['LEG-70', 90]], status);
        assert.deepEqual(cohort.buildCompletedEpicsBars([held]), [], status);
        assert.equal(cohort.buildCohortGridModel([held]).rows[0].openCount, 1, status);
    }
});

test('a held-back row is absent from the closed modes and from Last N', () => {
    for (const status of ['Done', 'Killed', 'Incomplete']) {
        const toggles = { done: true, killed: true, incomplete: true };
        const closed = lineageModule.collapseCohortLineages([heldBack(status, { terminalDate: '2026-05-01' })], { mode: 'closed', range: { startDate: '2026-04-01', endDate: '2026-06-30' }, today: TODAY });
        assert.deepEqual(cohort.filterCohortIssues(closed, { closedOnly: true, statusToggles: toggles }), [], status);
        const lastN = lineageModule.collapseCohortLineages([heldBack(status), row('X-9', { status: 'Done', terminalDate: '2026-04-01' })], { mode: 'last_n', range: null, today: TODAY });
        assert.deepEqual(cohort.selectLastClosedEpics(cohort.filterCohortIssues(lastN, { closedOnly: true, statusToggles: toggles }), 30).map(item => item.key), ['X-9'], status);
    }
});

test('the held-back lead time counts whole days across a daylight-saving change', () => {
    const [held] = lineageModule.collapseCohortLineages([heldBack('Done', { createdDate: '2026-03-01' })], { mode: 'created', range: null, today: TODAY });
    assert.equal(held.leadTimeDays, 121);
});

test('an ambiguous row that is open or Postponed, and rows without a marker, are unchanged', () => {
    const open = heldBack('open', { terminalDate: null, leadTimeDays: 10, terminalDateSource: null });
    const postponed = heldBack('Postponed');
    const plain = row('LEG-80', { status: 'Done', terminalDate: '2026-05-01' });
    const out = lineageModule.collapseCohortLineages([open, postponed, plain], { mode: 'created', range: { startDate: '2026-01-01', endDate: '2026-12-31' }, today: TODAY });
    out.forEach((item, index) => assert.equal(item, [open, postponed, plain][index]));
    assert.equal(cohort.aggregateCohortSummary(out).heldBack, 2, 'every ambiguous Legacy row on display is counted for the note');
});

test('the note says how many Legacy rows are held back, in the configured words', () => {
    const words = { parent: 'Initiative', parents: 'Initiatives' };
    const meta = { computed: true, valid: 0, ambiguous: 3, incomplete: 0 };
    assert.equal(lineageModule.lineageNoteText(meta, { heldBack: 2, words, headWords: words, legacyParentWord: 'Feature' }),
        '2 Legacy Features are related to more than one DELIVERY Initiative and are counted as open until one is kept.');
    assert.equal(lineageModule.lineageNoteText(meta, { heldBack: 1, words, headWords: words, legacyParentWord: 'Epic' }),
        '1 Legacy Epic is related to more than one DELIVERY Initiative and is counted as open until one is kept.');
    assert.equal(lineageModule.lineageNoteText(meta, { heldBack: 0, words, headWords: words, legacyParentWord: 'Epic' }), '', 'none on display: no sentence');
});

// Task 12 (EXEC-statistics-source-fixes-and-era-compatibility): a parent-only link whose Legacy Epic closed Done while
// the DELIVERY head is still open, as the server annotates both fetched rows.
test('a parent-only link collapses into one row with the earliest creation and the open head after the Legacy Epic closes', () => {
    const { lineage, legacy, head } = openPair();
    const doneLegacy = { ...legacy, status: 'Done', jiraStatus: 'Done' };
    const doneLineage = { ...lineage, members: lineage.members.map(item => (item.key === 'LEG-10' ? { ...item, status: 'Done' } : item)) };
    const rows = lineageModule.collapseCohortLineages([{ ...doneLegacy, lineage: doneLineage }, { ...head, lineage: doneLineage }],
        { mode: 'created', range: { startDate: '2026-04-01', endDate: '2027-03-31' } });
    assert.equal(rows.length, 1);
    assert.deepEqual([rows[0].key, rows[0].createdDate, rows[0].status, rows[0].terminalDate, rows[0].jiraStatus],
        ['DLV-20', '2026-05-01', 'open', null, 'In Progress']);
    assert.equal(cohort.aggregateCohortSummary(rows).open, 1);
});

// Task 13: a Legacy–DELIVERY pair linked only by another link type is reported with its next action, never combined.
test('the note names Legacy–DELIVERY pairs linked with another type only when there are any', () => {
    const words = { parent: 'Epic', parents: 'Epics' };
    const note = (meta, shown = 0) => lineageModule.lineageNoteText(meta, { shown, words });
    const base = { computed: true, valid: 0, ambiguous: 0, incomplete: 0 };
    assert.equal(note({ ...base, otherTypeLinked: 2, linkTypesSeen: ['Blocks', 'Cloners'] }),
        '2 Legacy–DELIVERY pairs are linked with a type other than Relates, so they are not combined. If the work continues in DELIVERY, link the pair with Relates in Jira.');
    assert.equal(note({ ...base, otherTypeLinked: 1, linkTypesSeen: ['Blocks'] }),
        '1 Legacy–DELIVERY pair is linked with a type other than Relates, so it is not combined. If the work continues in DELIVERY, link the pair with Relates in Jira.');
    assert.equal(note({ ...base, otherTypeLinked: 0, linkTypesSeen: [] }), '', 'zero pairs: no sentence');
    assert.equal(note(base), '', 'an older payload without the field: no sentence');
    assert.equal(note({ computed: false, otherTypeLinked: 3 }), '', 'lineage not computed: no sentence');
    assert.equal(note({ ...base, valid: 1, incomplete: 1, otherTypeLinked: 1 }, 1),
        '1 Epic includes its earlier Legacy history. Couldn’t read the Legacy history of 1 Epic. 1 Legacy–DELIVERY pair is linked with a type other than Relates, so it is not combined. If the work continues in DELIVERY, link the pair with Relates in Jira.');
});

// ---- Stats-source helpers (Task 7, D-L5).
const statsTask = (key, { epicKey, lineage, epicLineage, status = 'In Progress' } = {}) => ({ key, fields: { epicKey, status: { name: status },
    ...(lineage ? { lineage } : {}), ...(epicLineage ? { epicLineage } : {}) } });
const leaf = (id, headStatus = 'In Progress') => ({ id, headKey: 'DLV-1', headStatus, memberKeys: ['DLV-1', 'LEG-1'], sourceKeys: ['LEG-1'] });

test('parentGroupKey is the valid parent head, else the own parent key', () => {
    assert.equal(lineageModule.parentGroupKey(statsTask('LEG-1', { epicLineage: { id: 'x', headKey: 'dlv-10' } }), 'LEG-10'), 'DLV-10');
    assert.equal(lineageModule.parentGroupKey(statsTask('LEG-1', { epicLineage: { state: 'ambiguous', headKeys: ['DLV-10', 'DLV-11'] } }), 'LEG-10'), 'LEG-10');
    assert.equal(lineageModule.parentGroupKey(statsTask('LEG-1'), 'LEG-10'), 'LEG-10');
});

test('collapseRangeLineages keeps one member per head key (ids differ per side), the earliest, with the head status', () => {
    const legacy = statsTask('LEG-1', { lineage: leaf('DLV-1,LEG-1', 'Done'), status: 'Killed' });
    const head = statsTask('DLV-1', { lineage: leaf('DLV-1,LEG-1,LEG-5', 'Done'), status: 'Done' });
    const other = statsTask('X-1');
    const rank = { 'LEG-1': 0, 'DLV-1': 1, 'X-1': 0 };
    const out = lineageModule.collapseRangeLineages([head, other, legacy], task => rank[task.key]);
    assert.deepEqual(out.map(task => [task.key, task.fields.status.name]), [['X-1', 'In Progress'], ['LEG-1', 'Done']]);
    assert.equal(out[0], other, 'rows without lineage stay the same objects');
    assert.equal(legacy.fields.status.name, 'Killed', 'the input is not mutated');
    const tie = lineageModule.collapseRangeLineages([legacy, head], () => 0);
    assert.deepEqual(tie.map(task => task.key), ['DLV-1'], 'a tie counts the head');
    assert.deepEqual(lineageModule.collapseRangeLineages([legacy, head], task => (task.key === 'DLV-1' ? 0 : null)).map(task => task.key), ['DLV-1'],
        'a member outside the range is never the placement');
    const plain = [other];
    assert.equal(lineageModule.collapseRangeLineages(plain, () => 0), plain, 'no lineage: the same array');
});

test('collapseRangeLineages keeps a Done Legacy member Done when the head is Killed, Incomplete or Postponed', () => {
    ['Killed', 'Incomplete', 'Postponed'].forEach((headStatus) => {
        const legacy = statsTask('LEG-1', { lineage: leaf('DLV-1,LEG-1', headStatus), status: 'Done' });
        const head = statsTask('DLV-1', { lineage: leaf('DLV-1,LEG-1', headStatus), status: headStatus });
        const rank = { 'LEG-1': 0, 'DLV-1': 1 };
        const fromLegacy = lineageModule.collapseRangeLineages([legacy, head], task => rank[task.key]);
        assert.deepEqual(fromLegacy.map(task => [task.key, task.fields.status.name]), [['LEG-1', 'Done']], `${headStatus} head, Legacy picked`);
        const fromHead = lineageModule.collapseRangeLineages([legacy, head], task => (task.key === 'DLV-1' ? 0 : 1));
        assert.deepEqual(fromHead.map(task => [task.key, task.fields.status.name]), [['DLV-1', 'Done']], `${headStatus} head, head picked`);
    });
    const open = statsTask('LEG-1', { lineage: leaf('DLV-1,LEG-1', 'Killed'), status: 'In Progress' });
    const killed = statsTask('DLV-1', { lineage: leaf('DLV-1,LEG-1', 'Killed'), status: 'Killed' });
    assert.equal(lineageModule.collapseRangeLineages([open, killed], () => 0)[0].fields.status.name, 'Killed', 'no Done Legacy member: the head status');
});

test('countsOncePerBucket dedupes on the Sprint bucket alone, whatever the members\' parents are', () => {
    const legacy = statsTask('LEG-1', { lineage: leaf('DLV-1,LEG-1') });
    const head = statsTask('DLV-1', { lineage: leaf('DLV-1,LEG-1,LEG-5') });
    const counts = lineageModule.countsOncePerBucket([legacy, head], () => ['S::7']);
    assert.equal(counts(legacy, 'S::7'), false);
    assert.equal(counts(head, 'S::7'), true);
});

test('countsOncePerBucket counts two members of one lineage in one bucket once, as the head', () => {
    const legacy = statsTask('LEG-1', { lineage: leaf('DLV-1,LEG-1') });
    const head = statsTask('DLV-1', { lineage: leaf('DLV-1,LEG-1,LEG-5') });
    const counts = lineageModule.countsOncePerBucket([legacy, head], task => (task.key === 'LEG-1' ? ['A::1', 'A::2'] : ['A::2', 'A::3']));
    assert.equal(counts(legacy, 'A::1'), true);
    assert.equal(counts(legacy, 'A::2'), false);
    assert.equal(counts(head, 'A::2'), true);
    assert.equal(counts(head, 'A::3'), true);
    const ambiguous = statsTask('LEG-2', { lineage: { state: 'ambiguous', headKeys: ['DLV-1', 'DLV-2'] } });
    assert.equal(lineageModule.countsOncePerBucket([ambiguous, head], () => ['A::2'])(ambiguous, 'A::2'), true, 'an ambiguous row never merges');
});
