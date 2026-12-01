// Statistics under Legacy <-> DELIVERY lineage (plan EXEC-stats-lineage-migration, Task 8). The real StatsPanel renders
// with the built stylesheet; every view's data comes from the real client pipeline (Lead Times: collapse, filters,
// summary, bars; Effort Split and Project Track: the Task 7 builders) on synthetic LEG-*/DLV-*/CTL-* payloads.
// lead_times_lineage_rows.spec.js already proves the open-row `from` text, the `from <n> Legacy Epics` count, the
// held-back row and the three-sentence note's geometry at 1100/1280/1440; this spec does not repeat those cases.
const path = require('node:path');
const fs = require('node:fs');
const esbuild = require('esbuild');
const { test, expect } = require('@playwright/test');

const repoRoot = path.join(__dirname, '..', '..');
const SHOT_DIR = process.env.STATS_LINEAGE_SHOT_DIR || '';
let bundle;
let css;

const ENTRY = `
import { baseStats, cohortStats, mountStatsPanel } from './tests/ui/stats_panel_stub.js';
import { buildEffortTypeSplitRows, summarizeEffortTypeSplitTotals } from './frontend/src/stats/excludedCapacityStats.js';
import { buildProjectTrackBreakdownRows, buildProjectTrackColumnSplit, buildProjectTrackSprintSeries, summarizeProjectTrackTotals } from './frontend/src/stats/projectTrackStats.js';

window.__statsLineage = {
    lead(scenario, workScope) { mountStatsPanel(baseStats(cohortStats(scenario)), workScope); },
    // Effort Split and Project Track read the same stats-source rows and Sprint range, as in useStatsData.
    capacity({ tasks, sprints, view, mode, board }, workScope) {
        const opts = { capacitySide: 'both', mode, excludeAdHoc: false, excludeExcludedCapacity: false, techProjectKeys: new Set(),
            adHocEpicSet: new Set(), excludedEpicSet: new Set(), sprintOrder: sprints.map(sprint => String(sprint.id)) };
        const effortSplitRows = buildEffortTypeSplitRows(tasks, sprints, { excludedEpicKeys: [], adHocEpicKeys: [], teams: [], techProjectKeys: [] });
        const series = buildProjectTrackSprintSeries(tasks, opts);
        const rangeLabel = sprints[0].name + ' \\u2013 ' + sprints[sprints.length - 1].name;
        mountStatsPanel(baseStats({
            statsView: view, excludedCapacitySprintOptions: sprints, excludedCapacityStartSprintId: String(sprints[0].id),
            excludedCapacityEndSprintId: String(sprints[sprints.length - 1].id), excludedCapacitySprintRange: sprints,
            effortSplitRows, effortSplitTotals: summarizeEffortTypeSplitTotals(effortSplitRows), effortSplitSprintLabel: rangeLabel,
            formatExcludedPoints: value => Number(value || 0).toFixed(1), projectTrackCapacitySide: 'both', projectTrackMode: mode,
            projectTrackSeries: series, projectTrackTotals: summarizeProjectTrackTotals(series), projectTrackBreakdown: buildProjectTrackBreakdownRows(tasks, opts),
            projectTrackColumnSplit: mode === 'team' ? buildProjectTrackColumnSplit(tasks, opts, board) : null, projectTrackRangeLabel: rangeLabel,
        }), workScope);
    },
};
`;

// ---- Lead Times fixtures (Created mode, 2026Q1). ----
const ROLES = { parent: 'Initiative', parents: 'Initiatives', child: 'Epic', children: 'Epics' };
const DELIVERY_SCOPE = { quarter: '2026Q1', label: '2026Q1 · DELIVERY', model: 'rnd_2027', parentTypeId: null, legacyParent: 'Epic', roles: ROLES, deliveryRoles: ROLES };
const RANGE = { startDate: '2026-01-01', endDate: '2026-03-31' };
const TODAY = '2026-07-24';
const person = name => ({ id: name, name });
const member = (key, created, terminal, status, inFetchedSet = true) => ({ key, projectKey: key.split('-')[0], createdDate: created, terminalDate: terminal, status, inFetchedSet });
const row = (key, created, terminal, status, extra = {}) => ({ key, summary: `Synthetic ${key}`, projectKey: key.split('-')[0], team: person('Synthetic Team Gamma'),
    assignee: person('Synthetic Person Three'), createdDate: created, terminalDate: terminal, status, jiraStatus: status === 'open' ? 'In Progress' : status, leadTimeDays: 20, ...extra });
// A completed pair per Legacy source: the lineage starts at the Legacy creation and ends at the head's resolution.
const completedPair = (legacyKey, headKey, { legacyCreated, legacyTerminal, legacyStatus, headCreated, headTerminal, leadTimeDays, team }) => ({
    id: `${headKey},${legacyKey}`, headKey, headStatus: 'Done', memberKeys: [headKey, legacyKey], sourceKeys: [legacyKey],
    startDate: legacyCreated, startQuarter: '2026Q1', startMonth: legacyCreated.slice(0, 7), endDate: headTerminal, status: 'Done', leadTimeDays, terminalDateSource: 'resolutiondate',
    members: [member(headKey, headCreated, headTerminal, 'Done'), member(legacyKey, legacyCreated, legacyTerminal, legacyStatus)],
    head: { summary: `Synthetic continued work ${headKey}`, team: person(team), assignee: person('Synthetic Person One'), jiraStatus: 'Done' },
});
const PAIR_A = completedPair('LEG-10', 'DLV-20', { legacyCreated: '2026-01-05', legacyTerminal: '2026-02-01', legacyStatus: 'Done',
    headCreated: '2026-02-10', headTerminal: '2026-03-20', leadTimeDays: 74, team: 'Synthetic Team Alpha' });
const PAIR_B = completedPair('LEG-30', 'DLV-40', { legacyCreated: '2026-01-12', legacyTerminal: '2026-02-20', legacyStatus: 'Killed',
    headCreated: '2026-02-21', headTerminal: '2026-03-25', leadTimeDays: 72, team: 'Synthetic Team Beta' });
// A stray Relates link: an unrelated Legacy Epic merged into a DELIVERY Initiative the response did not list (read as a
// counterpart), so the row's identity comes from the link stub. The visible `from` key is how people spot and fix it.
const STRAY = { id: 'DLV-70,LEG-71', headKey: 'DLV-70', headStatus: 'Done', memberKeys: ['DLV-70', 'LEG-71'], sourceKeys: ['LEG-71'],
    startDate: '2026-02-02', startQuarter: '2026Q1', startMonth: '2026-02', endDate: '2026-03-30', status: 'Done', leadTimeDays: 56, terminalDateSource: 'resolutiondate',
    members: [member('DLV-70', '2026-03-01', '2026-03-30', 'Done', false), member('LEG-71', '2026-02-02', '2026-02-27', 'Done')],
    head: { summary: 'Synthetic unrelated DELIVERY work', team: person('Synthetic Team Delta'), assignee: person('Synthetic Person Four'), jiraStatus: 'Done' } };
const PLAIN = [row('LEG-55', '2026-02-01', null, 'open'), row('DLV-56', '2026-02-03', '2026-03-03', 'Done')];
const LINEAGE_ISSUES = [
    row('LEG-10', PAIR_A.startDate, '2026-02-01', 'Done', { leadTimeDays: 27, lineage: PAIR_A }),
    row('DLV-20', '2026-02-10', '2026-03-20', 'Done', { ...PAIR_A.head, leadTimeDays: 38, lineage: PAIR_A }),
    row('LEG-30', PAIR_B.startDate, '2026-02-20', 'Killed', { leadTimeDays: 39, lineage: PAIR_B }),
    row('DLV-40', '2026-02-21', '2026-03-25', 'Done', { ...PAIR_B.head, leadTimeDays: 32, lineage: PAIR_B }),
    row('LEG-71', STRAY.startDate, '2026-02-27', 'Done', { leadTimeDays: 25, lineage: STRAY }),
    ...PLAIN,
];
const lineageMeta = counts => ({ warnings: [], lineage: { computed: true, leafComputed: false, valid: 0, ambiguous: 0, incomplete: 0, overlapSkipped: 0, counterpartPages: 1, ...counts } });
const withoutLineage = issues => issues.map(({ lineage, ...rest }) => rest);
const AMBIGUOUS = row('LEG-57', '2026-01-25', '2026-03-10', 'Done', { lineage: { state: 'ambiguous', headKeys: ['DLV-58', 'DLV-59'] } });
const LEAD = {
    on: { issues: LINEAGE_ISSUES, meta: lineageMeta({ valid: 3 }), range: RANGE, today: TODAY },
    off: { issues: withoutLineage(LINEAGE_ISSUES), meta: { warnings: [] }, range: RANGE, today: TODAY },
};
const SENTENCES = {
    valid: '3 Initiatives include their earlier Legacy history.',
    ambiguous: '1 Legacy Epic is related to more than one DELIVERY Initiative and is counted as open until one is kept.',
    incomplete: 'Couldn’t read the Legacy history of 2 Initiatives.',
};

// ---- Effort Split / Project Track fixture: the Task 7 pair. LEG-1 (Legacy Story under LEG-10, Legacy Sprint 101)
// continues in DLV-1 (DELIVERY Epic under DLV-10, DELIVERY Sprint 201), 5 SP each; CTL-1 is a control rolled over
// 101 -> 201 with no lineage. Counted once, the pair equals the control.
const SPRINTS = [{ id: 101, name: 'Legacy Sprint', startDate: '2026-10-01' }, { id: 201, name: 'Delivery Sprint', startDate: '2027-01-04' }];
const BOARD = [
    { id: 'col-todo', name: 'Backlog', colour: '#8c8c8c', statuses: ['To Do'] },
    { id: 'col-build', name: 'Build', colour: '#597ef7', statuses: ['In Progress', 'Review'] },
    { id: 'col-done', name: 'Done', colour: '#52c41a', statuses: ['Done', 'Incomplete'] },
];
const stat = (key, { epicKey, teamId, sprintIds, track }) => ({ key, fields: {
    epicKey, teamId, teamName: `Name ${teamId}`, customfield_10004: 5, projectKey: key.split('-')[0], status: { name: 'In Progress' },
    epicStatus: 'In Progress', epicProjectTrack: track, epicAssignee: { displayName: `Owner ${epicKey}` },
    customfield_10101: sprintIds.map(id => ({ id, name: SPRINTS.find(sprint => sprint.id === id).name, state: 'active' })),
} });
const leaf = (id, extra) => ({ id, headKey: 'DLV-1', headStatus: 'In Progress', memberKeys: ['DLV-1', 'LEG-1'], sourceKeys: ['LEG-1'], ...extra });
const parent = id => ({ id, headKey: 'DLV-10', headStatus: 'In Progress', memberKeys: ['DLV-10', 'LEG-10'], sourceKeys: ['LEG-10'] });
function capacityTasks({ lineage }) {
    const legacy = stat('LEG-1', { epicKey: 'LEG-10', teamId: 'team-leg', sprintIds: [101], track: 'Flexible' });
    const head = stat('DLV-1', { epicKey: 'DLV-10', teamId: 'team-dlv', sprintIds: [201], track: 'Committed' });
    const control = stat('CTL-1', { epicKey: 'CTL-10', teamId: 'team-ctl', sprintIds: [101, 201], track: 'Flexible' });
    if (lineage) {
        // Each side's lineage comes from its own links, so the ids differ; the head key is the shared identity.
        Object.assign(legacy.fields, { lineage: leaf('DLV-1,LEG-1'), epicLineage: parent('DLV-10,LEG-10') });
        Object.assign(head.fields, { lineage: leaf('DLV-1,LEG-1,LEG-5', { memberKeys: ['DLV-1', 'LEG-1', 'LEG-5'], sourceKeys: ['LEG-1', 'LEG-5'] }), epicLineage: parent('DLV-10,LEG-10,LEG-50') });
    }
    return [legacy, head, control];
}
const LEGACY_SCOPE = { quarter: '2026Q4', label: '2026Q4 · Legacy', model: 'legacy', parentTypeId: null, legacyParent: 'Epic',
    roles: { parent: 'Epic', parents: 'Epics', child: 'Story', children: 'Stories' } };

test.beforeAll(() => {
    bundle = esbuild.buildSync({
        stdin: { contents: ENTRY, resolveDir: repoRoot, loader: 'jsx' },
        bundle: true, write: false, format: 'iife', define: { 'process.env.NODE_ENV': '"test"' },
    }).outputFiles[0].text;
    css = fs.readFileSync(path.join(repoRoot, 'frontend', 'dist', 'dashboard.css'), 'utf8');
});

async function open(page, width = 1280) {
    await page.setViewportSize({ width, height: 1400 });
    await page.setContent('<!doctype html><html><head><meta charset="utf-8"></head><body><div class="container"><div id="root"></div></div></body></html>');
    await page.addStyleTag({ content: `${css}\n*, *::before, *::after { animation: none !important; transition: none !important; }` });
    await page.addScriptTag({ content: bundle });
}
async function lead(page, scenario, width) {
    await open(page, width);
    await page.evaluate(([s, scope]) => window.__statsLineage.lead(s, scope), [scenario, DELIVERY_SCOPE]);
    await expect(page.locator('.stats-view.open .cohort-controls')).toBeVisible();
    await expect(page.locator('.stats-view.open .cohort-open-row').first()).toBeVisible();
}
async function capacity(page, scenario) {
    await open(page);
    await page.evaluate(([s, scope]) => window.__statsLineage.capacity(s, scope), [{ ...scenario, sprints: SPRINTS, board: BOARD }, LEGACY_SCOPE]);
    await expect(page.locator('.stats-view.open')).toBeVisible();
}
async function shoot(page, name) {
    if (!SHOT_DIR) return;
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await page.locator('.stats-panel').screenshot({ path: path.join(SHOT_DIR, `stats-lineage-${name}.png`), animations: 'disabled' });
}

// Keys and texts of one Lead Times row list (0 = Open, 1 = Completed).
const listRows = (page, index) => page.locator('.stats-view.open .cohort-open-chart').nth(index).locator('.cohort-open-row').evaluateAll(rows => rows.map(item => ({
    key: item.querySelector('.cohort-open-key')?.textContent, meta: item.querySelector('.cohort-open-meta')?.textContent, value: item.querySelector('.cohort-open-value')?.textContent,
})));
// Text-bearing geometry: the painted text (a Range over the element's text) sits inside the element, which does not clip.
const painted = locator => locator.evaluate((node) => {
    const range = document.createRange();
    range.selectNodeContents(node);
    const text = range.getBoundingClientRect();
    const box = node.getBoundingClientRect();
    return { text: { left: text.left, right: text.right, top: text.top, bottom: text.bottom }, box: { left: box.left, right: box.right, top: box.top, bottom: box.bottom },
        scrollWidth: node.scrollWidth, clientWidth: node.clientWidth, content: node.textContent };
});
async function expectPaintedInside(locator) {
    for (let index = 0; index < await locator.count(); index += 1) {
        const m = await painted(locator.nth(index));
        expect(m.scrollWidth, m.content).toBeLessThanOrEqual(m.clientWidth + 0.5);
        expect(m.text.left, m.content).toBeGreaterThanOrEqual(m.box.left - 0.5);
        expect(m.text.right, m.content).toBeLessThanOrEqual(m.box.right + 0.5);
    }
}

test('each completed pair is one Completed row with its Legacy key and the lineage lead time; a stray link shows its key', async ({ page }) => {
    await lead(page, LEAD.on);
    const completed = await listRows(page, 1);
    const byKey = Object.fromEntries(completed.map(item => [item.key, item]));
    expect(completed.map(item => item.key).sort()).toEqual(['DLV-20', 'DLV-40', 'DLV-56', 'DLV-70']);
    expect(byKey['DLV-20']).toEqual({ key: 'DLV-20', meta: 'DLV · Synthetic Team Alpha · Synthetic Person One · from LEG-10', value: '74d' });
    expect(byKey['DLV-40']).toEqual({ key: 'DLV-40', meta: 'DLV · Synthetic Team Beta · Synthetic Person One · from LEG-30', value: '72d' });
    // The stray link: identity from the link stub (the head was not a response row), the Legacy key visible.
    expect(byKey['DLV-70']).toEqual({ key: 'DLV-70', meta: 'DLV · Synthetic Team Delta · Synthetic Person Four · from LEG-71', value: '56d' });
    expect(byKey['DLV-56'].meta).not.toContain('from');
    // No Legacy member is listed on its own, anywhere.
    const keys = await page.locator('.stats-view.open .cohort-open-key').allTextContents();
    for (const key of ['LEG-10', 'LEG-30', 'LEG-71']) expect(keys).not.toContain(key);
    expect(keys.filter(key => key === 'DLV-20')).toHaveLength(1);
    // Overview counts the pairs once: 4 done (3 lineages + DLV-56), 1 open, nothing killed.
    await expect(page.locator('.stats-view.open .cohort-summary .stats-card').first().locator('.stat-value')).toHaveText('5');
    await expect(page.locator('.stats-view.open .cohort-summary .stats-card').first().locator('.stats-note')).toHaveText('4 done · 0 killed · 0 incomplete');
    await expectPaintedInside(page.locator('.stats-view.open .cohort-open-chart').nth(1).locator('.cohort-open-meta'));
    await shoot(page, 'after-lead-times-1280');
    // Lineage off: each member is its own row, with its own lead time.
    await lead(page, LEAD.off);
    const plain = await listRows(page, 1);
    expect(plain.find(item => item.key === 'DLV-20')).toMatchObject({ value: '38d' });
    expect(plain.map(item => item.meta).filter(text => text.includes('from'))).toEqual([]);
    expect(plain.map(item => item.key)).toEqual(expect.arrayContaining(['LEG-10', 'DLV-20', 'DLV-40']));
    await shoot(page, 'before-lead-times-1280');
});

for (const [name, scenario, expected] of [
    ['only the valid sentence', { issues: LINEAGE_ISSUES, meta: lineageMeta({ valid: 3 }) }, SENTENCES.valid],
    // meta.valid counts groups the server read; the sentence counts the collapsed rows on display, here none.
    ['only the held-back sentence', { issues: [...PLAIN, AMBIGUOUS], meta: lineageMeta({ valid: 2, ambiguous: 1 }) }, SENTENCES.ambiguous],
    ['only the unread sentence', { issues: PLAIN, meta: lineageMeta({ incomplete: 2 }) }, SENTENCES.incomplete],
    ['no note when every count is zero', { issues: PLAIN, meta: lineageMeta({}) }, null],
    ['no note with lineage off', { issues: PLAIN, meta: { warnings: [] } }, null],
]) test(`Lead Times lineage note: ${name}`, async ({ page }) => {
    await lead(page, { ...scenario, range: RANGE, today: TODAY });
    const note = page.locator('[data-stats-lineage-note]');
    if (expected === null) {
        await expect(note).toHaveCount(0);
        return;
    }
    await expect(note).toHaveCount(1);
    await expect(note).toHaveText(expected);
    for (const sentence of Object.values(SENTENCES)) if (sentence !== expected) await expect(note).not.toContainText(sentence.split(' ').slice(1, 4).join(' '));
    await expectPaintedInside(note);
});

// Controls of the open view and the view toggle: element kind, label and text. Rows, bars and grid cells are data.
const controlInventory = page => page.locator('.stats-panel').evaluate(panel => [...panel.querySelectorAll('.stats-view-toggle button, .stats-view.open .stats-controls button, '
    + '.stats-view.open .stats-controls select, .stats-view.open .stats-controls input, .stats-view.open .stats-actions button, .stats-view.open .effort-type-split-legend button')]
    .map(node => `${node.tagName.toLowerCase()}:${node.getAttribute('aria-label') || node.textContent.trim()}`));
const LEAD_CONTROLS = ['button:Teams', 'button:Priority', 'button:Burndown', 'button:Lead Times', 'button:Excluded Capacity', 'button:Mono vs Cross', 'button:Project Track',
    'select:Lead Times mode', 'button:Start created quarter', 'button:End created quarter', 'button:Quarter', 'button:Month', 'select:Project',
    'input:Exclude Ad Hoc', 'input:Exclude Excluded Capacity', 'button:Done', 'button:In Progress'];
// The controls row: visual line count, height, and every label's painted text inside its group and clear of the next group.
const controlsGeometry = page => page.locator('.stats-view.open .cohort-controls').evaluate((row) => {
    const groups = [...row.children].map(node => node.getBoundingClientRect());
    const labels = [...row.querySelectorAll('.controls-label, label')].map((node) => {
        const range = document.createRange();
        range.selectNodeContents(node);
        const text = range.getBoundingClientRect();
        const group = node.closest('.stats-control-group, .stats-range-control') || node.parentElement;
        const box = group.getBoundingClientRect();
        const next = group.nextElementSibling?.getBoundingClientRect() || null;
        return { content: node.textContent.trim(), textLeft: text.left, textRight: text.right, textTop: text.top, textBottom: text.bottom,
            groupLeft: box.left, groupRight: box.right, nextLeft: next && Math.abs(next.top - box.top) < 2 ? next.left : null,
            clips: node.scrollWidth > node.clientWidth + 0.5 };
    });
    return { lines: new Set(groups.map(rect => Math.round(rect.top))).size, height: row.getBoundingClientRect().height, labels };
});

test('the Lead Times controls row keeps its line count, height and controls at 1280px with lineage on and off', async ({ page }) => {
    await lead(page, LEAD.off, 1280);
    const off = await controlsGeometry(page);
    const offControls = await controlInventory(page);
    await lead(page, LEAD.on, 1280);
    await expect(page.locator('[data-stats-lineage-note]')).toHaveText(SENTENCES.valid);
    const on = await controlsGeometry(page);
    const onControls = await controlInventory(page);
    expect(on.lines).toBe(1);
    expect(on.lines).toBe(off.lines);
    expect(Math.abs(on.height - off.height)).toBeLessThanOrEqual(0.5);
    expect(on.labels.map(label => label.content)).toEqual(off.labels.map(label => label.content));
    for (const label of on.labels) {
        expect(label.clips, label.content).toBe(false);
        expect(label.textLeft, label.content).toBeGreaterThanOrEqual(label.groupLeft - 0.5);
        expect(label.textRight, label.content).toBeLessThanOrEqual(label.groupRight + 0.5);
        if (label.nextLeft !== null) expect(label.textRight, label.content).toBeLessThanOrEqual(label.nextLeft);
    }
    // No new control: the same inventory as without lineage, and the expected one.
    expect(onControls).toEqual(offControls);
    expect(onControls).toEqual(LEAD_CONTROLS);
});

const effortSplit = page => page.locator('.stats-view.open').evaluate(view => ({
    total: view.querySelector('.excluded-capacity-summary .stats-card .stats-note').textContent,
    rows: [...view.querySelectorAll('.effort-type-split-row')].map(item => [item.querySelector('.effort-type-split-team span').textContent, item.querySelector('.effort-type-split-team strong').textContent]),
}));
const projectTrack = page => page.locator('.stats-view.open').evaluate(view => ({
    total: view.querySelector('.project-track-totals .stacked-bar-row-total')?.textContent || null,
    rows: [...view.querySelectorAll('.project-track-card')].filter(card => /By (team|assignee)/.test(card.querySelector('h4')?.textContent || ''))
        .flatMap(card => [...card.querySelectorAll('.stacked-bar-row')].map(item => [item.querySelector('.stacked-bar-row-label').textContent, item.querySelector('.stacked-bar-row-total').textContent])),
}));

test('Effort Split counts the pair once: its total equals the single count and the pair equals the control', async ({ page }) => {
    await capacity(page, { tasks: capacityTasks({ lineage: true }), view: 'excludedCapacity', mode: 'team' });
    const on = await effortSplit(page);
    expect(on.total).toBe('Out of 10.0 scoped SP');
    // The pair is counted once, under its earliest in-range member's Team, and equals the rolled-over control.
    expect(on.rows).toEqual([['Name team-ctl', '5.0 SP'], ['Name team-leg', '5.0 SP']]);
    await expectPaintedInside(page.locator('.stats-view.open .effort-type-split-team strong'));
    const onControls = await controlInventory(page);
    await shoot(page, 'after-effort-split-1280');
    await capacity(page, { tasks: capacityTasks({ lineage: false }), view: 'excludedCapacity', mode: 'team' });
    const off = await effortSplit(page);
    expect(off.total).toBe('Out of 15.0 scoped SP');
    expect(off.rows).toEqual([['Name team-ctl', '5.0 SP'], ['Name team-dlv', '5.0 SP'], ['Name team-leg', '5.0 SP']]);
    expect(await controlInventory(page)).toEqual(onControls);
    await shoot(page, 'before-effort-split-1280');
});

for (const mode of ['team', 'epic']) test(`Project Track ${mode} mode counts the pair once: the total equals the single count`, async ({ page }) => {
    await capacity(page, { tasks: capacityTasks({ lineage: true }), view: 'projectTrack', mode });
    const on = await projectTrack(page);
    expect(on.total).toBe('10 SP');
    // Team mode: one row per counted Team, the pair on the Legacy Team. Epic mode: one Initiative group with its owner.
    expect(on.rows.sort()).toEqual(mode === 'team'
        ? [['Name team-ctl', '5 SP'], ['Name team-leg', '5 SP']]
        : [['Owner CTL-10', '5 SP'], ['Owner DLV-10', '5 SP']]);
    await expectPaintedInside(page.locator('.stats-view.open .stacked-bar-row-total'));
    const onControls = await controlInventory(page);
    await shoot(page, `after-project-track-${mode}-1280`);
    await capacity(page, { tasks: capacityTasks({ lineage: false }), view: 'projectTrack', mode });
    expect((await projectTrack(page)).total).toBe('15 SP');
    expect(await controlInventory(page)).toEqual(onControls);
    await shoot(page, `before-project-track-${mode}-1280`);
});
