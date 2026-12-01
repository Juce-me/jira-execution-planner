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

test('a Legacy Epic closed Killed or Incomplete with an open head is open, not killed', () => {
    for (const status of ['Killed', 'Incomplete']) {
        const { legacy } = openPair({ headInSet: false });
        legacy.status = status;
        legacy.lineage.members[1].status = status;
        const rows = lineageModule.collapseCohortLineages([legacy], { mode: 'created', range: { startDate: '2026-04-01', endDate: '2026-06-30' } });
        assert.equal(cohort.normalizeCohortStatus(rows[0].status), 'open', status);
        const summary = cohort.aggregateCohortSummary(rows);
        assert.equal(summary.killed + summary.incomplete, 0, status);
        assert.equal(summary.open, 1, status);
        const closedRows = lineageModule.collapseCohortLineages([legacy], { mode: 'closed', range: { startDate: '2026-10-01', endDate: '2026-12-31' } });
        assert.deepEqual(cohort.filterCohortIssues(closedRows, { closedOnly: true, statusToggles: { done: true, killed: true, incomplete: true } }), [], status);
    }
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

test('the note counts come from meta.lineage and show each line only when non-zero', () => {
    const words = { parent: 'Initiative', parents: 'Initiatives' };
    assert.equal(lineageModule.lineageNoteText(null, words), '');
    assert.equal(lineageModule.lineageNoteText({ computed: true, valid: 0, ambiguous: 0, incomplete: 0 }, words), '');
    assert.equal(lineageModule.lineageNoteText({ computed: true, valid: 3, ambiguous: 0, incomplete: 0 }, words),
        '3 Initiatives include their earlier Legacy history.');
    assert.equal(lineageModule.lineageNoteText({ computed: true, valid: 2, ambiguous: 4, incomplete: 5 }, words),
        '2 Initiatives include their earlier Legacy history. 4 have more than one DELIVERY item related and are shown separately. Couldn’t read the Legacy history of 5 Initiatives.');
    assert.equal(lineageModule.lineageNoteText({ computed: true, valid: 1, ambiguous: 1, incomplete: 1 }, words),
        '1 Initiative includes its earlier Legacy history. 1 has more than one DELIVERY item related and is shown separately. Couldn’t read the Legacy history of 1 Initiative.');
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
