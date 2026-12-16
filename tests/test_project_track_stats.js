import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildProjectTrackSprintSeries, summarizeProjectTrackTotals,
  buildProjectTrackBreakdownRows, buildProjectTrackColumnSplit, inScopeEpicKeys, NO_TRACK_LABEL,
  projectTrackStripParts } from '../frontend/src/stats/projectTrackStats.js';

// id !== name on purpose, to prove the join keys on id, not name.
const story = (key, sp, track, sprintId, opts = {}) => ({ key, fields: {
  customfield_10004: sp, epicKey: opts.noEpic ? null : (opts.epicKey || `${key}-EPIC`), epicProjectTrack: track,
  epicAssignee: opts.assignee ? { displayName: opts.assignee } : null,
  epicStatus: opts.noEpic ? null : (opts.epicStatus || null),
  status: opts.status ? { name: opts.status } : { name: 'To Do' },
  teamId: opts.teamId || 'team-a', teamName: opts.teamName, projectKey: opts.projectKey || 'PROD',
  customfield_10101: [{ id: sprintId, name: `Sprint ${sprintId}`, state: 'active' }] } });

// Team mode = story granularity. sprintOrder is ids; range = ids 10 & 20.
const base = { capacitySide: 'product', mode: 'team', excludeAdHoc: false,
  excludeExcludedCapacity: false, techProjectKeys: new Set(['TECH']),
  adHocEpicSet: new Set(), excludedEpicSet: new Set(), sprintOrder: ['10', '20'] };

test('buckets by sprint id (not name); null track -> No track', () => {
  const s = buildProjectTrackSprintSeries(
    [story('PROD-1', 5, 'Committed', 10), story('PROD-2', 3, null, 10)], base);
  assert.deepEqual(s.sprints, ['10']);
  assert.equal(s.sprintLabels['10'], 'Sprint 10');
  assert.equal(s.cells['10']['Committed'], 5);
  assert.equal(s.cells['10'][NO_TRACK_LABEL], 3);
});

test('range filter drops sprints outside sprintOrder', () => {
  const s = buildProjectTrackSprintSeries(
    [story('PROD-1', 5, 'Committed', 10), story('PROD-9', 7, 'Committed', 99)], base);
  assert.deepEqual(s.sprints, ['10']);
  assert.equal(summarizeProjectTrackTotals(s).total, 5);
});

test('capacity side product/tech/both', () => {
  const tasks = [story('PROD-1', 5, 'Committed', 10),
                 story('TECH-1', 8, 'Committed', 10, { projectKey: 'TECH' })];
  assert.equal(summarizeProjectTrackTotals(buildProjectTrackSprintSeries(tasks, base)).total, 5);
  assert.equal(summarizeProjectTrackTotals(buildProjectTrackSprintSeries(tasks, { ...base, capacitySide: 'tech' })).total, 8);
  assert.equal(summarizeProjectTrackTotals(buildProjectTrackSprintSeries(tasks, { ...base, capacitySide: 'both' })).total, 13);
});

test('DELIVERY No Allocation work counts only under capacity side both', () => {
  const stamped = (key, sp, stamp) => {
    const task = story(key, sp, 'Committed', 10, { projectKey: 'DLV' });
    return { ...task, fields: { ...task.fields, projectClassification: stamp } };
  };
  const tasks = [stamped('DLV-1', 5, 'product'), stamped('DLV-2', 8, 'tech'), stamped('DLV-3', 2, 'none')];
  const total = side => summarizeProjectTrackTotals(buildProjectTrackSprintSeries(tasks, { ...base, techProjectKeys: new Set(['DLV']), capacitySide: side })).total;
  assert.equal(total('product'), 5);
  assert.equal(total('tech'), 8);
  assert.equal(total('both'), 15);
});

test('exclude toggles drop ad hoc / excluded epics', () => {
  const tasks = [story('PROD-1', 5, 'Committed', 10, { epicKey: 'AD-1' }),
                 story('PROD-2', 4, 'Committed', 10, { epicKey: 'EX-1' })];
  const adHoc = new Set(['AD-1']); const ex = new Set(['EX-1']);
  assert.equal(summarizeProjectTrackTotals(buildProjectTrackSprintSeries(tasks,
    { ...base, adHocEpicSet: adHoc, excludedEpicSet: ex, excludeAdHoc: true })).total, 4);
  assert.equal(summarizeProjectTrackTotals(buildProjectTrackSprintSeries(tasks,
    { ...base, adHocEpicSet: adHoc, excludedEpicSet: ex, excludeExcludedCapacity: true })).total, 5);
});

test('Project Track excludes stories whose parent epic is Done, Killed, or Incomplete', () => {
  const tasks = [
    story('PROD-OPEN', 5, 'Committed', 10, { epicKey: 'E-OPEN', epicStatus: 'In Progress' }),
    story('PROD-DONE', 7, 'Committed', 10, { epicKey: 'E-DONE', epicStatus: 'Done' }),
    story('PROD-KILLED', 11, null, 10, { epicKey: 'E-KILLED', epicStatus: ' killed ' }),
    story('PROD-INCOMPLETE', 13, 'Flexible', 10, { epicKey: 'E-INCOMPLETE', epicStatus: 'Incomplete' }),
  ];

  const epicOpts = { ...base, mode: 'epic' };
  const series = buildProjectTrackSprintSeries(tasks, epicOpts);
  const breakdown = buildProjectTrackBreakdownRows(tasks, epicOpts);

  assert.equal(summarizeProjectTrackTotals(series).total, 5);
  assert.deepEqual(inScopeEpicKeys(tasks, epicOpts), ['E-OPEN']);
  assert.equal(breakdown.rows.reduce((total, row) => total + row.total, 0), 5);
});

test('Team mode keeps Done and Incomplete epics and drops Killed epics and Killed stories', () => {
  const tasks = [
    story('PROD-OPEN', 5, 'Committed', 10, { epicKey: 'E-OPEN', epicStatus: 'In Progress' }),
    story('PROD-DONE', 7, 'Committed', 10, { epicKey: 'E-DONE', epicStatus: 'Done' }),
    story('PROD-KILLED-EPIC', 11, null, 10, { epicKey: 'E-KILLED', epicStatus: ' killed ' }),
    story('PROD-INCOMPLETE', 13, 'Flexible', 10, { epicKey: 'E-INCOMPLETE', epicStatus: 'Incomplete' }),
    story('PROD-KILLED-STORY', 17, 'Committed', 10, { epicKey: 'E-OPEN', epicStatus: 'In Progress', status: ' Killed' }),
  ];

  const series = buildProjectTrackSprintSeries(tasks, base);
  const breakdown = buildProjectTrackBreakdownRows(tasks, base);

  assert.equal(summarizeProjectTrackTotals(series).total, 25);
  assert.deepEqual(summarizeProjectTrackTotals(series).byTrack, { Committed: 12, Flexible: 13 });
  assert.equal(breakdown.rows.reduce((total, row) => total + row.total, 0), 25);
  assert.deepEqual(inScopeEpicKeys(tasks, base).sort(), ['E-DONE', 'E-INCOMPLETE', 'E-OPEN']);
});

const board = [
  { id: 'col-todo', name: 'Backlog', colour: '#8c8c8c', statuses: ['To Do'] },
  { id: 'col-build', name: 'Build', colour: '#597ef7', statuses: ['In Progress', 'Review'] },
  { id: 'col-done', name: 'Done', colour: '#52c41a', statuses: ['Done', 'Incomplete'] },
];
const close = (a, b) => Math.abs(a - b) < 1e-9;

test('column split sums each team track by Story status even beneath the same Epic', () => {
  const tasks = [
    story('A-1', 2.5, 'Committed', 10, { teamId: 'team-a', teamName: 'Alpha', epicKey: 'E1', epicStatus: 'In Progress', status: 'Review' }),
    story('A-2', 3, 'Committed', 10, { teamId: 'team-a', teamName: 'Alpha', epicKey: 'E1', epicStatus: 'In Progress', status: 'Done' }),
    story('A-3', 1.25, 'Flexible', 10, { teamId: 'team-a', teamName: 'Alpha', epicKey: 'E3', epicStatus: 'Done', status: 'Unlisted' }),
    story('A-4', 4, 'Flexible', 10, { teamId: 'team-a', teamName: 'Alpha', epicKey: 'E4', epicStatus: 'Done', status: 'To Do' }),
    story('B-1', 6, null, 20, { teamId: 'team-b', teamName: 'Beta', epicKey: 'E5', epicStatus: 'Done', status: 'Review' }),
    story('B-2', 1, null, 20, { teamId: 'team-b', teamName: 'Beta', noEpic: true, status: 'Done' }),
    story('B-3', 0, 'Committed', 20, { teamId: 'team-b', teamName: 'Beta', epicKey: 'E6', epicStatus: 'Done' }),
    story('B-4', 9, 'Committed', 20, { teamId: 'team-b', teamName: 'Beta', epicKey: 'E7', epicStatus: 'Killed' }),
  ];
  const split = buildProjectTrackColumnSplit(tasks, base, board);

  assert.deepEqual(split.columns.map((c) => c.id), ['col-todo', 'col-build', 'col-done']);
  assert.deepEqual(split.rows['team-a'].Committed, { 'col-build': 2.5, 'col-done': 3 });
  assert.deepEqual(split.rows['team-a'].Flexible, { 'col-todo': 5.25 });
  assert.deepEqual(split.rows['team-b'][NO_TRACK_LABEL], { 'col-build': 6, 'col-done': 1 });
  assert.deepEqual(split.all.Committed, { 'col-build': 2.5, 'col-done': 3 });
  assert.deepEqual(projectTrackStripParts(split, split.rows['team-b'], NO_TRACK_LABEL), [
    { key: 'col-todo', label: 'Backlog', colour: '#8c8c8c', value: 0 },
    { key: 'col-build', label: 'Build', colour: '#597ef7', value: 6 },
    { key: 'col-done', label: 'Done', colour: '#52c41a', value: 1 },
  ]);

  // Conservation against the existing breakdown and totals helpers.
  const breakdown = buildProjectTrackBreakdownRows(tasks, base);
  for (const row of breakdown.rows) {
    for (const [track, sp] of Object.entries(row.byTrack)) {
      const parts = Object.values(split.rows[row.id][track] || {});
      assert.ok(close(parts.reduce((a, b) => a + b, 0), sp), `${row.id} ${track}`);
    }
  }
  const totals = summarizeProjectTrackTotals(buildProjectTrackSprintSeries(tasks, base)).byTrack;
  for (const [track, sp] of Object.entries(totals)) {
    assert.ok(close(Object.values(split.all[track]).reduce((a, b) => a + b, 0), sp), track);
  }
});

test('column split does not mutate input', () => {
  const tasks = [story('A-1', 2, 'Committed', 10, { epicStatus: 'Done' })];
  const snapshot = JSON.stringify(tasks);
  const split = buildProjectTrackColumnSplit(tasks, base, board);
  assert.deepEqual(split.columns.map((c) => c.id), ['col-todo', 'col-build', 'col-done']);
  assert.equal(JSON.stringify(tasks), snapshot);
});

test('column split coerces off-palette colours to the default column colour', () => {
  const split = buildProjectTrackColumnSplit([story('A-1', 2, 'Committed', 10, { epicStatus: 'To Do' })], base,
    [{ id: 'col-x', name: 'X', colour: '#123456', statuses: ['To Do'] }]);
  assert.equal(split.columns[0].colour, '#8c8c8c');
});

test('column split falls back to the default To Do / In Progress / Done board with stable ids', () => {
  const tasks = [
    story('A-1', 2, 'Committed', 10, { epicStatus: 'Done', status: 'In Progress' }),
    story('A-2', 3, 'Committed', 10, { epicStatus: 'In Progress', status: 'Done' }),
    story('A-3', 4, 'Flexible', 10, { noEpic: true, status: 'Analysis' }),
  ];
  const first = buildProjectTrackColumnSplit(tasks, base, []);
  const second = buildProjectTrackColumnSplit(tasks, base, [{ id: 'col-a', name: 'A', statuses: [] }]);

  assert.deepEqual(first.columns.map((c) => c.name), ['To Do', 'In Progress', 'Done']);
  assert.deepEqual(first.columns.map((c) => c.id), ['default-to-do', 'default-in-progress', 'default-done']);
  assert.deepEqual(second.columns, first.columns);
  assert.deepEqual(first.rows['team-a'].Committed, { 'default-in-progress': 2, 'default-done': 3 });
  assert.deepEqual(first.rows['team-a'].Flexible, { 'default-to-do': 4 });
});

test('default board keeps only phases that hold an observed status', () => {
  const split = buildProjectTrackColumnSplit([story('A-1', 2, 'Committed', 10, { epicStatus: 'In Progress', status: 'Done' })], base, null);
  assert.deepEqual(split.columns.map((c) => c.name), ['Done']);
});

test('epic mode places whole epic SP in its dominant sprint (tie-break by range order)', () => {
  const tasks = [story('PROD-1', 2, 'Committed', 10, { epicKey: 'E1' }),
                 story('PROD-2', 6, 'Committed', 20, { epicKey: 'E1' })];
  const s = buildProjectTrackSprintSeries(tasks, { ...base, mode: 'epic' });
  assert.equal(s.cells['20']['Committed'], 8);
  assert.equal(s.cells['10'], undefined);
});

test('epic mode tie-break: equal SP in two sprints -> later sprintOrder index wins', () => {
  // E1 has 4 SP in sprint 10 and 4 SP in sprint 20 (equal). sprintOrder: ['10','20']
  // -> sprint 20 has the higher index so it wins; all 8 SP land in sprint 20.
  const tasks = [story('PROD-1', 4, 'Committed', 10, { epicKey: 'E1' }),
                 story('PROD-2', 4, 'Committed', 20, { epicKey: 'E1' })];
  const s = buildProjectTrackSprintSeries(tasks, { ...base, mode: 'epic' });
  assert.equal(s.cells['20']['Committed'], 8);
  assert.equal(s.cells['10'], undefined);
});

test('totals aggregate the whole range', () => {
  const s = buildProjectTrackSprintSeries(
    [story('PROD-1', 5, 'Committed', 10), story('PROD-2', 4, 'Committed', 20)], base);
  assert.equal(summarizeProjectTrackTotals(s).total, 9);
});

test('inScopeEpicKeys includes in-range epics and excludes out-of-range epics', () => {
  // sprint '10' is in sprintOrder ['10','20']; sprint '99' is out of range
  const tasks = [
    story('PROD-1', 3, 'Committed', 10, { epicKey: 'E-IN' }),
    story('PROD-2', 5, 'Committed', 99, { epicKey: 'E-OUT' }),
  ];
  const keys = inScopeEpicKeys(tasks, base);
  assert.ok(keys.includes('E-IN'), 'in-range epic should be included');
  assert.ok(!keys.includes('E-OUT'), 'out-of-range epic should be excluded');
  assert.equal(keys.length, 1);
});

test('Team-mode rows use the real team name (not a group label); Epic-mode rows are assignees counted once', () => {
  // Story carries teamId 'team-a' and the real team NAME 'Alpha Team'. The row label
  // must be the real name, and must NOT be a group teamLabels id/value.
  const teamRows = buildProjectTrackBreakdownRows(
    [story('PROD-1', 5, 'Committed', 10, { teamId: 'team-a', teamName: 'Alpha Team' })], base);
  assert.equal(teamRows.rows.find(r => r.label === 'Alpha Team').byTrack['Committed'], 5);
  assert.equal(teamRows.rows.length, 1);
  assert.ok(!teamRows.rows.some(r => r.label === 'team-a'), 'row label must be the team name, not the team id');
  // Falls back to teamId only when the story has no team name.
  const noNameRows = buildProjectTrackBreakdownRows(
    [story('PROD-2', 4, 'Committed', 10, { teamId: 'team-b' })], base);
  assert.equal(noNameRows.rows.find(r => r.label === 'team-b').byTrack['Committed'], 4);
  const epicTasks = [story('S1', 2, 'Committed', 10, { epicKey: 'E1', assignee: 'Dana' }),
                     story('S2', 6, 'Committed', 20, { epicKey: 'E1', assignee: 'Dana' })];
  const epRows = buildProjectTrackBreakdownRows(epicTasks, { ...base, mode: 'epic' });
  assert.equal(epRows.rows.find(r => r.label === 'Dana').byTrack['Committed'], 8);
});

test('Epic-mode assignee rows retain the epic keys behind each Project Track segment', () => {
  const tasks = [
    story('S1', 2, null, 10, { epicKey: 'E-NONE', assignee: 'Dana' }),
    story('S2', 3, 'Committed', 10, { epicKey: 'E-COMMITTED', assignee: 'Dana' }),
    story('S3', 5, null, 20, { epicKey: 'E-NONE', assignee: 'Dana' }),
  ];

  const rows = buildProjectTrackBreakdownRows(tasks, { ...base, mode: 'epic' }).rows;
  const dana = rows.find((row) => row.label === 'Dana');

  assert.deepEqual(dana.epicKeysByTrack[NO_TRACK_LABEL], ['E-NONE']);
  assert.deepEqual(dana.epicKeysByTrack.Committed, ['E-COMMITTED']);
});

test('default board places status-less Stories in To Do regardless of Epic status', () => {
  const task = story('A-1', 2, 'Committed', 10, { epicStatus: 'Done' });
  task.fields.status = null;
  const split = buildProjectTrackColumnSplit([task], base, []);
  assert.deepEqual(split.columns.map((c) => c.id), ['default-to-do']);
  assert.deepEqual(split.rows['team-a'].Committed, { 'default-to-do': 2 });
});

test('Story status strips preserve the range, capacity-side and exclusion scope', () => {
  const tasks = [
    story('A-1', 2, 'Committed', 10, { status: 'Done' }),
    story('A-2', 3, 'Committed', 99, { status: 'Done' }),
    story('A-3', 4, 'Committed', 10, { status: 'Done', projectKey: 'TECH' }),
    story('A-4', 5, 'Committed', 10, { status: 'Done', epicKey: 'AD-1' }),
    story('A-5', 6, 'Committed', 10, { status: 'Done', epicKey: 'EX-1' }),
    story('A-6', 7, 'Committed', 10, { status: 'Killed' }),
    story('A-7', 8, 'Committed', 10, { status: 'Done', epicStatus: 'Killed' }),
    story('A-8', null, 'Committed', 10, { status: 'Done' }),
  ];
  const opts = { ...base, excludeAdHoc: true, excludeExcludedCapacity: true,
    adHocEpicSet: new Set(['AD-1']), excludedEpicSet: new Set(['EX-1']) };
  assert.deepEqual(buildProjectTrackColumnSplit(tasks, opts, board).all, { Committed: { 'col-done': 2 } });
});

// ---- Legacy <-> DELIVERY lineage (plan EXEC-stats-lineage-migration, D-L5 U2). Synthetic keys only.
// LEG-1 (Legacy Story, Legacy Sprint 10) continues in DLV-1 (DELIVERY Epic, DELIVERY Sprint 20), 5 SP each. Parents:
// LEG-10 (Legacy Epic) continues in DLV-10 (DELIVERY Initiative). The two sides carry different lineage ids.
const leafLineage = (headStatus, id) => ({ id, headKey: 'DLV-1', headStatus, memberKeys: ['DLV-1', 'LEG-1'], sourceKeys: ['LEG-1'] });
const parentLineage = (headStatus, id) => ({ id, headKey: 'DLV-10', headStatus, memberKeys: ['DLV-10', 'LEG-10'], sourceKeys: ['LEG-10'] });
function lineagePair({ legacyStatus = 'Killed', headStatus = 'In Progress', legacyEpicStatus = 'Incomplete', initiativeStatus = 'In Progress' } = {}) {
  const legacy = story('LEG-1', 5, 'Flexible', 10, { epicKey: 'LEG-10', status: legacyStatus, epicStatus: legacyEpicStatus,
    teamId: 'team-leg', projectKey: 'LEG', assignee: 'Legacy Owner' });
  legacy.fields.lineage = leafLineage(headStatus, 'DLV-1,LEG-1');
  legacy.fields.epicLineage = parentLineage(initiativeStatus, 'DLV-10,LEG-10');
  const head = story('DLV-1', 5, 'Committed', 20, { epicKey: 'DLV-10', status: headStatus, epicStatus: initiativeStatus,
    teamId: 'team-dlv', projectKey: 'DLV', assignee: 'Initiative Owner' });
  head.fields.lineage = leafLineage(headStatus, 'DLV-1,LEG-1,LEG-5');
  head.fields.epicLineage = parentLineage(initiativeStatus, 'DLV-10,LEG-10,LEG-50');
  return { legacy, head };
}
const lineageOpts = { ...base, capacitySide: 'both' };
const withoutLineage = (tasks) => tasks.map((task) => {
  const { lineage, epicLineage, ...fields } = task.fields;
  return { ...task, fields };
});

test('lineage Team mode: Legacy Killed + DELIVERY open counts once, in the Legacy Sprint and the head status column', () => {
  const { legacy, head } = lineagePair();
  const tasks = [legacy, head];
  const series = buildProjectTrackSprintSeries(tasks, lineageOpts);
  assert.deepEqual(series.sprints, ['10']);
  assert.equal(summarizeProjectTrackTotals(series).total, 5);
  const rows = buildProjectTrackBreakdownRows(tasks, lineageOpts).rows;
  assert.deepEqual(rows.map((row) => [row.id, row.total]), [['team-leg', 5]]);
  const split = buildProjectTrackColumnSplit(tasks, lineageOpts, board);
  assert.deepEqual(split.all, { Flexible: { 'col-build': 5 } });
  assert.deepEqual(split.rows['team-leg'], { Flexible: { 'col-build': 5 } });
});

test('lineage Team mode: DELIVERY Killed + Legacy open is dropped', () => {
  const { legacy, head } = lineagePair({ legacyStatus: 'In Progress', headStatus: 'Killed' });
  const series = buildProjectTrackSprintSeries([legacy, head], lineageOpts);
  assert.equal(summarizeProjectTrackTotals(series).total, 0);
  assert.deepEqual(buildProjectTrackBreakdownRows([legacy, head], lineageOpts).rows, []);
});

test('lineage Team mode: a Killed Legacy Epic whose Initiative is open is not a Killed parent', () => {
  const { legacy, head } = lineagePair({ legacyEpicStatus: 'Killed', legacyStatus: 'In Progress' });
  assert.deepEqual(buildProjectTrackSprintSeries([legacy, head], lineageOpts).cells, { 10: { Flexible: 5 } });
});

test('lineage Team mode counts the pair like one Story (equal to a rolled-over control)', () => {
  const { legacy, head } = lineagePair({ legacyStatus: 'In Progress' });
  const control = story('CTL-1', 5, 'Flexible', 10, { epicKey: 'CTL-10', status: 'In Progress', teamId: 'team-leg' });
  control.fields.customfield_10101.push({ id: '20', name: 'Sprint 20', state: 'active' });
  const pair = summarizeProjectTrackTotals(buildProjectTrackSprintSeries([legacy, head], lineageOpts));
  const alone = summarizeProjectTrackTotals(buildProjectTrackSprintSeries([control], lineageOpts));
  assert.deepEqual(pair, alone);
});

test('lineage Epic mode: Legacy Epic Incomplete + Initiative open is one group under the Initiative with its track', () => {
  const { legacy, head } = lineagePair();
  const sibling = story('LEG-2', 3, 'Flexible', 10, { epicKey: 'LEG-10', epicStatus: 'Incomplete', projectKey: 'LEG', assignee: 'Legacy Owner' });
  sibling.fields.epicLineage = parentLineage('In Progress', 'DLV-10,LEG-10');
  const tasks = [legacy, head, sibling];
  const opts = { ...lineageOpts, mode: 'epic' };
  const series = buildProjectTrackSprintSeries(tasks, opts);
  assert.deepEqual(series.tracks, ['Committed']);
  assert.deepEqual(series.cells, { 10: { Committed: 8 } });
  const rows = buildProjectTrackBreakdownRows(tasks, opts).rows;
  assert.deepEqual(rows.map((row) => [row.label, row.total, row.epicKeysByTrack]),
    [['Initiative Owner', 8, { Committed: ['DLV-10'] }]]);
});

test('lineage Epic mode: a closed Initiative drops the group even while its Legacy Epic is open', () => {
  const { legacy, head } = lineagePair({ legacyEpicStatus: 'In Progress', initiativeStatus: 'Done' });
  const series = buildProjectTrackSprintSeries([legacy, head], { ...lineageOpts, mode: 'epic' });
  assert.equal(summarizeProjectTrackTotals(series).total, 0);
});

test('lineage Epic mode falls back to the Legacy Epic track when the Initiative has no loaded Story', () => {
  const { legacy } = lineagePair({ legacyStatus: 'In Progress' });
  const series = buildProjectTrackSprintSeries([legacy], { ...lineageOpts, mode: 'epic' });
  assert.deepEqual(series.cells, { 10: { Flexible: 5 } }, 'no head row loaded: the Legacy Epic track stays');
  assert.deepEqual(buildProjectTrackBreakdownRows([legacy], { ...lineageOpts, mode: 'epic' }).rows[0].epicKeysByTrack, { Flexible: ['DLV-10'] });
});

test('lineage placement takes the earliest in-range member; out-of-range members do not count', () => {
  const { legacy, head } = lineagePair({ legacyStatus: 'In Progress' });
  const onlyDelivery = buildProjectTrackSprintSeries([legacy, head], { ...lineageOpts, sprintOrder: ['20'] });
  assert.deepEqual(onlyDelivery.cells, { 20: { Committed: 5 } });
  assert.deepEqual(buildProjectTrackBreakdownRows([legacy, head], { ...lineageOpts, sprintOrder: ['20'] }).rows.map((row) => row.id), ['team-dlv']);
});

test('lineage filters run after the dedupe: the earliest member decides the exclusion', () => {
  const { legacy, head } = lineagePair({ legacyStatus: 'In Progress' });
  const opts = { ...lineageOpts, excludeExcludedCapacity: true, excludedEpicSet: new Set(['LEG-10']) };
  assert.equal(summarizeProjectTrackTotals(buildProjectTrackSprintSeries([legacy, head], opts)).total, 0);
});

test('ambiguous Legacy rows are held back as open: a Killed Story and a closed Epic still count', () => {
  const killed = story('LEG-3', 4, 'Flexible', 10, { epicKey: 'LEG-30', status: 'Killed', projectKey: 'LEG' });
  killed.fields.lineage = { state: 'ambiguous', headKeys: ['DLV-3', 'DLV-4'] };
  assert.equal(summarizeProjectTrackTotals(buildProjectTrackSprintSeries([killed], lineageOpts)).total, 4);
  const closedEpic = story('LEG-5', 2, 'Flexible', 10, { epicKey: 'LEG-50', epicStatus: 'Done', projectKey: 'LEG' });
  closedEpic.fields.epicLineage = { state: 'ambiguous', headKeys: ['DLV-50', 'DLV-51'] };
  assert.equal(summarizeProjectTrackTotals(buildProjectTrackSprintSeries([closedEpic], { ...lineageOpts, mode: 'epic' })).total, 2);
  assert.equal(summarizeProjectTrackTotals(buildProjectTrackSprintSeries(withoutLineage([killed]), lineageOpts)).total, 0, 'without the marker it drops');
});

test('lineage keeps the time-in-phase Epic set unchanged (Q7)', () => {
  const { legacy, head } = lineagePair();
  const opts = { ...lineageOpts, mode: 'epic' };
  assert.deepEqual(inScopeEpicKeys([legacy, head], opts), inScopeEpicKeys(withoutLineage([legacy, head]), opts));
});

test('without lineage the Project Track outputs are today\'s: the pair counts twice', () => {
  const { legacy, head } = lineagePair({ legacyStatus: 'In Progress', legacyEpicStatus: 'In Progress' });
  const tasks = withoutLineage([legacy, head]);
  assert.deepEqual(buildProjectTrackSprintSeries(tasks, lineageOpts).cells, { 10: { Flexible: 5 }, 20: { Committed: 5 } });
  assert.deepEqual(buildProjectTrackBreakdownRows(tasks, { ...lineageOpts, mode: 'epic' }).rows.map((row) => row.epicKeysByTrack),
    [{ Flexible: ['LEG-10'] }, { Committed: ['DLV-10'] }]);
});

// Plan EXEC-statistics-source-fixes-and-era-compatibility, Task 3: Project Track counts only loaded Sprints.
test('Project Track gaps: a failed Sprint keeps its position without a cell, and a failed-first story moves to its loaded Sprint', async () => {
    const { buildProjectTrackSprintSeries, summarizeProjectTrackTotals, buildProjectTrackBreakdownRows, buildProjectTrackColumnSplit, inScopeEpicKeys } = await import('../frontend/src/stats/projectTrackStats.js');
    const story = (key, epicKey, history, points, track = 'Committed') => ({ key, fields: { epicKey, epicStatus: 'In Progress', epicProjectTrack: track,
        teamId: 'team-a', teamName: 'Team A', status: { name: 'To Do' }, customfield_10004: points, projectKey: 'SYN',
        customfield_10101: history.map(id => ({ id, name: `Sprint ${id}` })) } });
    const tasks = [story('SYN-1', 'EP-1', ['301'], 3), story('SYN-2', 'EP-2', ['302', '303'], 5, 'Flexible')];
    const opts = { mode: 'team', capacitySide: 'both', sprintOrder: ['301', '302', '303'], loadedSprintIds: ['301', '303'], sprintNames: { 302: '2026Q3' } };
    const series = buildProjectTrackSprintSeries(tasks, opts);
    assert.deepEqual(series.sprints, ['301', '302', '303']);
    assert.deepEqual(series.unavailable, ['302']);
    assert.equal(series.cells['302'], undefined, 'no zero cell for the failed Sprint');
    assert.equal(series.sprintLabels['302'], '2026Q3');
    assert.equal(series.cells['303'].Flexible, 5);
    assert.equal(summarizeProjectTrackTotals(series).total, 8);
    assert.equal(buildProjectTrackBreakdownRows(tasks, opts).rows[0].total, 8);
    assert.equal(buildProjectTrackColumnSplit(tasks, opts, []).all.Flexible['default-to-do'], 5);
    assert.deepEqual(inScopeEpicKeys(tasks, { ...opts, mode: 'epic' }).sort(), ['EP-1', 'EP-2']);
    const nothing = { ...opts, loadedSprintIds: [] };
    assert.equal(summarizeProjectTrackTotals(buildProjectTrackSprintSeries(tasks, nothing)).total, 0, 'an empty loaded set admits nothing');
    assert.deepEqual(inScopeEpicKeys(tasks, { ...nothing, mode: 'epic' }), []);
    const before = buildProjectTrackSprintSeries(tasks, { ...opts, loadedSprintIds: undefined });
    assert.equal(before.cells['302'].Flexible, 5, 'without loaded ids the first history entry decides, as before');
});
