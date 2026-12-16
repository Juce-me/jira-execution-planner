const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const vm = require('node:vm');
const esbuild = require('esbuild');

const src = (...parts) => path.join(__dirname, '..', 'frontend', 'src', ...parts);
// Modules that share the request-context singleton are bundled together so they see one active context.
function bundle(entry, extra = {}) {
    const entries = Array.isArray(entry) ? entry : [entry];
    const contents = entries.map((file, index) => `export * as m${index} from ${JSON.stringify(file)};`).join('\n');
    const code = esbuild.buildSync({ stdin: { contents, resolveDir: __dirname, loader: 'js' }, bundle: true, write: false, format: 'cjs', platform: 'browser' }).outputFiles[0].text;
    const sandbox = {
        module: { exports: {} }, exports: {}, console, URLSearchParams, AbortController, DOMException, Headers, Promise,
        window: { addEventListener() {}, removeEventListener() {}, dispatchEvent() {} },
        document: { cookie: '' }, CustomEvent: class {}, Event: class {}, ...extra,
    };
    vm.runInContext(code, vm.createContext(sandbox));
    const exported = sandbox.module.exports;
    return entries.length === 1 ? exported.m0 : exported;
}

const cohort = bundle(src('cohort', 'cohortUtils.js'));
const scope = bundle(src('stats', 'statsScope.js'));
const excluded = bundle(src('stats', 'excludedCapacityStats.js'));
const epmUtils = bundle(src('epm', 'epmProjectUtils.mjs'));

const LEGACY = Object.freeze({ id: 'legacy', revision: 3, quarter: '2026Q4', digest: 'dl' });
const LEGACY_Q3 = Object.freeze({ ...LEGACY, quarter: '2026Q3' });
const DELIVERY = Object.freeze({ id: 'delivery', revision: 2, quarter: '2027Q1', digest: 'dd' });
const DELIVERY_REV3 = Object.freeze({ ...DELIVERY, revision: 3 });
const shared = { teamIds: ['t1'], components: ['C'], adHocCapacityEpics: ['AH-1'] };

test('Last N request names the selected configuration and never sends quarters; unpromoted is unchanged', () => {
    const promoted = cohort.buildCohortRequest({ mode: 'last_n', startQuarter: '2026Q1', endQuarter: '2026Q2', ...shared, context: DELIVERY });
    assert.deepEqual({ ...promoted }, {
        mode: 'last_n', quarter: '2027Q1', configurationId: 'delivery', configurationRevision: '2', ...shared, refresh: false,
    });
    assert.equal('startQuarter' in promoted, false);
    assert.equal('endQuarter' in promoted, false);
    assert.deepEqual({ ...cohort.buildCohortRequest({ mode: 'last_n', ...shared }) }, { mode: 'last_n', ...shared, refresh: false });
    assert.deepEqual({ ...cohort.buildCohortRequest({ mode: 'created', startQuarter: '2026Q1', endQuarter: '2026Q2', ...shared, context: DELIVERY }) },
        { startQuarter: '2026Q1', endQuarter: '2026Q2', ...shared, refresh: false });
});

test('cohortQueryKey: unpromoted keys are frozen; quarter is not a cache dimension inside one configuration', () => {
    const base = { mode: 'last_n', scopeKey: 'teams::no-adhoc' };
    assert.equal(cohort.buildCohortQueryKey(base), 'last_n::::::teams::no-adhoc');
    assert.equal(cohort.buildCohortQueryKey({ mode: 'created', startQuarter: '2026Q1', endQuarter: '2026Q2', scopeKey: 's' }), '2026Q1::2026Q2::s');
    assert.equal(cohort.buildCohortQueryKey({ mode: 'closed', closedStartQuarter: '2026Q1', closedEndQuarter: '2026Q2', scopeKey: 's' }), 'closed::2026Q1::2026Q2::s');
    const q4 = cohort.buildCohortQueryKey({ ...base, context: LEGACY });
    const q3 = cohort.buildCohortQueryKey({ ...base, context: LEGACY_Q3 });
    assert.equal(q4, q3, 'same-configuration quarter change reuses the fetched window');
    assert.match(q4, /^last_n::cfg:legacy\|3\|dl::teams::no-adhoc$/);
    assert.notEqual(cohort.buildCohortQueryKey({ ...base, context: DELIVERY }), q4, 'era boundary switches the window');
    assert.notEqual(cohort.buildCohortQueryKey({ ...base, context: DELIVERY_REV3 }), cohort.buildCohortQueryKey({ ...base, context: DELIVERY }), 'revision retires cached results');
    assert.notEqual(cohort.buildCohortQueryKey({ ...base, scopeKey: 'other', context: DELIVERY }), cohort.buildCohortQueryKey({ ...base, context: DELIVERY }));
    assert.notEqual(cohort.buildCohortQueryKey({ ...base, context: DELIVERY }), cohort.buildCohortQueryKey({ mode: 'created', startQuarter: '2027Q1', endQuarter: '2027Q1', scopeKey: 'teams::no-adhoc', context: DELIVERY }));
});

test('stale Last N completions are dropped by key comparison', () => {
    const key = cohort.buildCohortQueryKey({ mode: 'last_n', scopeKey: 's', context: LEGACY });
    assert.equal(cohort.admitCohortResult(key, cohort.buildCohortQueryKey({ mode: 'last_n', scopeKey: 's', context: LEGACY_Q3 })), true);
    assert.equal(cohort.admitCohortResult(key, cohort.buildCohortQueryKey({ mode: 'last_n', scopeKey: 's', context: DELIVERY })), false);
    assert.equal(cohort.admitCohortResult(key, cohort.buildCohortQueryKey({ mode: 'last_n', scopeKey: 'other', context: LEGACY })), false);
    assert.equal(cohort.admitCohortResult('', ''), false);
});

test('409 configuration codes map to safe messages; other statuses and codes are not configuration failures', () => {
    for (const code of ['configuration_required', 'configuration_scope_changed', 'configuration_incomplete']) {
        const failure = cohort.cohortConfigurationFailure(409, { error: code });
        assert.equal(failure.code, code);
        assert.ok(failure.message && !failure.message.includes(code));
    }
    assert.equal(cohort.cohortConfigurationFailure(409, { error: 'sprint_catalog_mismatch' }), null);
    assert.equal(cohort.cohortConfigurationFailure(500, { error: 'configuration_required' }), null);
    assert.equal(cohort.cohortConfigurationFailure(409, null), null);
});

test('statsApi: Last N admission compares configuration identity, not the viewed quarter', async () => {
    const calls = [];
    const { m0: requests, m1: api } = bundle([src('workStructure', 'requestContext.js'), src('api', 'statsApi.js')], {
        fetch: async (url, options) => { calls.push({ url, options }); return { ok: true, status: 200, headers: new Headers(), clone() { return this; }, json: async () => ({}) }; },
    });
    // Same configuration, different quarter: admitted.
    const sameConfig = { ...LEGACY, fromQuarter: null, throughQuarter: null };
    requests.setActiveWorkContext(sameConfig);
    const pending = api.fetchEpicCohortStats('http://backend', { mode: 'last_n' });
    requests.setActiveWorkContext({ ...sameConfig, quarter: '2026Q3' });
    assert.equal((await pending).ok, true);
    // Era change while in flight: dropped as an abort.
    requests.setActiveWorkContext(sameConfig);
    const stale = api.fetchEpicCohortStats('http://backend', { mode: 'last_n' });
    requests.setActiveWorkContext({ ...DELIVERY });
    await assert.rejects(stale, error => error.name === 'AbortError' && error.code === 'configuration_context_changed');
    requests.setActiveWorkContext(null);
});

test('Project Track key-only requests carry the selected quarter/configuration', async () => {
    let body;
    const { m0: requests, m1: api } = bundle([src('workStructure', 'requestContext.js'), src('api', 'statsApi.js')], {
        fetch: async (_url, options) => { body = JSON.parse(options.body); return { ok: true, status: 200, headers: new Headers(), clone() { return this; }, json: async () => ({}) }; },
    });
    requests.setActiveWorkContext(null);
    await api.fetchProjectTrackPhaseDurations('http://backend', { epicKeys: ['A-1'] });
    assert.deepEqual({ ...body }, { epicKeys: ['A-1'] });
    requests.setActiveWorkContext(DELIVERY);
    await api.fetchProjectTrackPhaseDurations('http://backend', { epicKeys: ['A-1'], refresh: true });
    assert.deepEqual({ ...body }, { epicKeys: ['A-1'], refresh: true, configurationId: 'delivery', configurationRevision: '2', quarter: '2027Q1', configurationDigest: 'dd' });
    // Plan Task 9: an explicit range context wins over the viewed one, so each configuration's part names its own.
    await api.fetchProjectTrackPhaseDurations('http://backend', { epicKeys: ['L-1'], context: LEGACY_Q3 });
    assert.deepEqual({ ...body }, { epicKeys: ['L-1'], configurationId: 'legacy', configurationRevision: '3', quarter: '2026Q3', configurationDigest: 'dl' });
    requests.setActiveWorkContext(null);
});

test('Lead Times hook gates Last N on its own selected configuration only', () => {
    const source = require('node:fs').readFileSync(src('stats', 'useStatsData.js'), 'utf8').replace(/\s+/g, ' ');
    assert.ok(source.includes("cohortMode === 'last_n' && Boolean(workSetupScope) && (workSetupScope.status === 'setup_required' || workSetupScope.status === 'no_configuration')"));
    assert.ok(source.includes('configurationFailure') && source.includes('cohortConfigurationFailure(response.status, err)'));
    assert.ok(source.includes('admitCohortResult(requestedKey, cohortQueryKeyRef.current)'));
});

test('scope labels are model-aware and never claim SP equivalence', () => {
    const summaries = [{ id: 'legacy', name: 'Legacy', model: 'legacy' }, { id: 'delivery', name: 'DELIVERY', model: 'rnd_2027' }];
    assert.equal(scope.describeStatsScope(null, summaries), null);
    const legacy = scope.describeStatsScope(LEGACY, summaries);
    assert.equal(legacy.label, '2026Q4 · Legacy');
    assert.equal(legacy.roles.parent, 'Epic');
    const delivery = scope.describeStatsScope(DELIVERY, summaries);
    assert.equal(delivery.label, '2027Q1 · DELIVERY');
    assert.deepEqual({ ...delivery.roles }, { parent: 'Initiative', parents: 'Initiatives', child: 'Epic', children: 'Epics' });
    assert.equal(/equivalen|convert/i.test(JSON.stringify(delivery)), false);
});

test('scope role words come from the summary roleTypes; roleLabels takes EntityNames', () => {
    const roleTypes = { planning: { id: '6', name: 'Capability', hierarchyLevel: 1 }, parent: { id: '7', name: 'Theme', hierarchyLevel: 2 }, ancestor: null, optionalAncestor: null };
    const summaries = [{ id: 'delivery', name: 'DELIVERY', model: 'rnd_2027', digest: 'dd', roleTypes }];
    assert.deepEqual({ ...scope.describeStatsScope(DELIVERY, summaries).roles }, { parent: 'Theme', parents: 'Themes', child: 'Capability', children: 'Capabilities' });
    assert.deepEqual({ ...scope.roleLabels(null) }, { parent: 'Epic', parents: 'Epics', child: 'Story', children: 'Stories' });
});

test('scope names the Legacy parent word for lineage text, from the Legacy summary roleTypes', () => {
    const roleTypes = { planning: { id: '1', name: 'Task', hierarchyLevel: 0 }, parent: { id: '2', name: 'Feature', hierarchyLevel: 1 }, ancestor: null, optionalAncestor: null };
    const summaries = [{ id: 'legacy', name: 'Legacy', model: 'legacy', digest: 'dl', roleTypes }, { id: 'delivery', name: 'DELIVERY', model: 'rnd_2027' }];
    assert.equal(scope.describeStatsScope(DELIVERY, summaries).legacyParent, 'Feature');
    assert.equal(scope.describeStatsScope(LEGACY, summaries).legacyParent, 'Feature');
    assert.equal(scope.describeStatsScope(DELIVERY, [summaries[1]]).legacyParent, 'Epic', 'no Legacy summary: the Legacy default');
    const deliveryRoleTypes = { planning: { id: '6', name: 'Capability', hierarchyLevel: 1 }, parent: { id: '7', name: 'Theme', hierarchyLevel: 2 }, ancestor: null, optionalAncestor: null };
    const withDelivery = [summaries[0], { ...summaries[1], digest: 'dd', roleTypes: deliveryRoleTypes }];
    assert.deepEqual({ ...scope.describeStatsScope(LEGACY, withDelivery).deliveryRoles }, { parent: 'Theme', parents: 'Themes', child: 'Capability', children: 'Capabilities' });
    assert.equal(scope.describeStatsScope(LEGACY, [summaries[0]]).deliveryRoles, null, 'no DELIVERY summary: no head words');
});

test('unavailable periods are distinct from zero and null points keep their missing marker', () => {
    const periods = scope.classifyPeriods([{ id: 1, name: '2026Q4 S1' }, { id: 2, name: '2027Q1 S1' }, { id: 3, name: '2027Q1 S2' }], ['1', '2'], ['2']);
    assert.deepEqual(periods.map(item => item.state), ['loaded', 'unavailable', 'unavailable']);
    assert.deepEqual([...scope.unavailablePeriodNames(periods)], ['2027Q1 S1', '2027Q1 S2']);
    const spans = scope.unavailablePeriodSpans({ unavailablePeriods: [
        { startQuarter: '2027Q1', endQuarter: '2027Q2', configurationId: 'delivery', reason: 'configuration_incomplete' },
        { startQuarter: '2027Q3', endQuarter: '2027Q3', configurationId: 'delivery', reason: 'configuration_incomplete' },
        { startQuarter: 'bad', endQuarter: '2027Q3' }, null] });
    assert.deepEqual(spans.map(span => span.label), ['2027Q1\u20132027Q2', '2027Q3']);
    assert.equal(spans[0].reason, 'configuration_incomplete');
    assert.equal(scope.sprintInContext({ name: '2027Q1 S1' }, { fromQuarter: '2027Q1', throughQuarter: null }), true);
    assert.equal(scope.sprintInContext({ name: '2026Q4 S1' }, { fromQuarter: '2027Q1', throughQuarter: null }), false);
    assert.equal(scope.sprintInContext({ name: 'no quarter' }, { fromQuarter: null, throughQuarter: null }), false);
    assert.deepEqual({ ...scope.displayStoryPoints(null) }, { text: '0 SP', missing: true });
    assert.deepEqual({ ...scope.displayStoryPoints(0) }, { text: '0 SP', missing: false });
    const merged = excluded.mergeExcludedCapacityStatsSourceChunks([
        { issues: [], meta: { warnings: [] } },
        { issues: [], meta: { warnings: ['Sprint 2 excluded capacity source failed: x'], unavailableSprintId: '2' } },
    ]);
    assert.deepEqual([...merged.meta.unavailableSprintIds], ['2']);
});

test('EPM rollups: Epic-leaf trees render Epics without Stories and count Epic points as progress', () => {
    const tree = epmUtils.buildRollupTree({
        hierarchyNames: { initiative: ['Initiative'], epic: ['Epic'] },
        initiatives: [{ issue: { key: 'I-1', summary: 'I' }, epics: [
            { issue: { key: 'E-1', status: 'Done', storyPoints: 5 }, stories: [] },
            { issue: { key: 'E-2', status: 'In Progress', storyPoints: 3 }, stories: [] },
        ], looseStories: [] }],
    });
    assert.equal(tree.kind, 'tree');
    assert.equal(tree.initiatives[0].epics.length, 2);
    assert.deepEqual(JSON.parse(JSON.stringify(epmUtils.extractEpmHierarchyNames(tree))), { initiative: ['Initiative'], epic: ['Epic'] });
    assert.equal(epmUtils.extractEpmHierarchyNames(epmUtils.buildRollupTree({ initiatives: {} })), null);
    const progress = epmUtils.buildEpmProjectProgress(tree);
    assert.equal(progress.totalStoryPoints, 8);
    assert.equal(progress.doneStoryPoints, 5);
    const legacy = epmUtils.buildRollupTree({ initiatives: [{ issue: { key: 'I-1' }, epics: [{ issue: { key: 'E-1', storyPoints: 5 }, stories: [] }] }] });
    assert.equal('leafRole' in legacy, false);
    assert.equal(epmUtils.buildEpmProjectProgress(legacy), null, 'Legacy still counts Stories only');
});

test('EPM rollup requests carry the selected quarter/configuration; metadata requests do not', async () => {
    const urls = [];
    const { m0: requests, m1: api } = bundle([src('workStructure', 'requestContext.js'), src('api', 'epmApi.js')], {
        fetch: async (url) => { urls.push(String(url)); return { ok: true, status: 200, headers: new Headers(), clone() { return this; }, json: async () => ({}) }; },
    });
    requests.setActiveWorkContext(DELIVERY);
    await api.fetchEpmAllProjectsRollup('http://backend', { tab: 'active', sprint: '91' });
    await api.fetchEpmAllProjectsRollup('http://backend', { tab: 'backlog' });
    await api.fetchEpmProjects('http://backend', { tab: 'active' });
    const [active, backlog, projects] = urls.map(url => new URL(url).searchParams);
    assert.equal(active.get('configurationId'), 'delivery');
    assert.equal(active.get('configurationRevision'), '2');
    assert.equal(active.get('quarter'), '2027Q1');
    assert.equal(active.get('sprint'), '91');
    assert.equal(backlog.get('quarter'), '2027Q1');
    assert.equal(backlog.has('sprint'), false);
    assert.equal(projects.has('configurationId'), false);
    requests.setActiveWorkContext(null);
    urls.length = 0;
    await api.fetchEpmAllProjectsRollup('http://backend', { tab: 'active', sprint: '91' });
    assert.equal(new URL(urls[0]).searchParams.has('quarter'), false);
});

// Plan EXEC-statistics-source-fixes-and-era-compatibility, Task 10: Department key lists checked against each configuration's parent.
const DELIVERY_SUMMARY = { id: 'delivery', name: 'DELIVERY', model: 'rnd_2027', digest: 'dd',
    roleTypes: { parent: { id: '10500', name: 'Initiative', hierarchyLevel: 2 }, planning: { id: '10001', name: 'Epic', hierarchyLevel: 1 } } };
const LEGACY_COMPAT = { id: 'legacy', name: 'Legacy', model: 'legacy', digest: 'dl', roleTypes: { parent: { id: null, name: 'Epic', hierarchyLevel: 1 } } };
const LEGACY_CONFIGURED = { ...LEGACY_COMPAT, roleTypes: { parent: { id: '10000', name: 'Epic', hierarchyLevel: 1 } } };
const type = (id, name) => ({ id, name, hierarchyLevel: 1 });

test('capacity key batches normalize, deduplicate and sort the union in batches of at most 100', () => {
    const keys = Array.from({ length: 101 }, (_, n) => `SYN-${n + 1}`);
    const plain = value => JSON.parse(JSON.stringify(value));
    const batches = plain(scope.capacityKeyBatches(new Set(keys.slice(0, 60)), [...keys.slice(40), ' syn-1 ', '']));
    assert.deepEqual(batches.map(batch => batch.length), [100, 1]);
    assert.equal(new Set(batches.flat()).size, 101);
    assert.deepEqual(batches.flat(), [...batches.flat()].sort());
    assert.deepEqual(plain(scope.capacityKeyBatches(new Set(keys.slice(0, 100)))).map(batch => batch.length), [100]);
    assert.deepEqual(plain(scope.capacityKeyBatches(new Set(), [])), []);
});

test('a key list applies by type id for DELIVERY and configured Legacy parents, and by the Epic name only in Legacy compatibility', () => {
    const types = { 'SYN-1': type('10000', 'Epic'), 'SYN-2': type('10500', 'Initiative'), 'SYN-3': type('10999', 'Epic') };
    assert.equal(scope.keyListApplicability(['SYN-1'], types, DELIVERY_SUMMARY.roleTypes), 'does_not_apply');
    assert.equal(scope.keyListApplicability(['SYN-1', 'SYN-2'], types, DELIVERY_SUMMARY.roleTypes), 'applies');
    assert.equal(scope.keyListApplicability(['SYN-3'], types, LEGACY_CONFIGURED.roleTypes), 'does_not_apply', 'a configured Legacy parent compares ids, not names');
    assert.equal(scope.keyListApplicability(['SYN-3'], types, LEGACY_COMPAT.roleTypes), 'applies', 'compatibility compares the Epic name');
    assert.equal(scope.keyListApplicability(['SYN-2'], types, LEGACY_COMPAT.roleTypes), 'does_not_apply');
    assert.equal(scope.keyListApplicability([], types, DELIVERY_SUMMARY.roleTypes), 'empty');
});

test('anything not fully checked is "could not be checked", never "does not apply"', () => {
    const types = { 'SYN-1': type('10000', 'Epic'), 'SYN-4': { name: 'Epic' } };
    assert.equal(scope.keyListApplicability(['SYN-1', 'SYN-9'], types, DELIVERY_SUMMARY.roleTypes), 'unchecked', 'an omitted key');
    assert.equal(scope.keyListApplicability(['SYN-4'], types, DELIVERY_SUMMARY.roleTypes), 'unchecked', 'no type id to compare');
    assert.equal(scope.keyListApplicability(['SYN-1'], null, DELIVERY_SUMMARY.roleTypes), 'unchecked', 'a failed lookup');
    assert.equal(scope.keyListApplicability(['SYN-1'], types, null), 'unchecked', 'no role capture');
    assert.equal(scope.keyListApplicability(['SYN-1'], types, { parent: { id: null, name: '' } }), 'unchecked');
    assert.equal(scope.keyListApplicability(['SYN-1', 'SYN-9'], { ...types, 'SYN-1': type('10500', 'Initiative') }, DELIVERY_SUMMARY.roleTypes), 'applies', 'one known match applies');
});

test('capacity key notes name the list, the configuration, its parent word and the next action', () => {
    const excluded = scope.capacityKeyNote({ state: 'does_not_apply', list: 'excluded', summary: DELIVERY_SUMMARY });
    assert.equal(excluded, 'No Excluded capacity key is an Initiative in DELIVERY, so nothing is excluded in its Sprints. To exclude its work, add Initiative keys in Settings → Departments → Excluded capacity.');
    assert.equal(scope.capacityKeyNote({ state: 'does_not_apply', list: 'adHoc', summary: LEGACY_COMPAT }),
        'No Ad Hoc capacity key is an Epic in Legacy, so nothing counts as Ad Hoc in its Sprints. To count its Ad Hoc work, add Epic keys in Settings → Departments → Ad Hoc capacity.');
    assert.equal(scope.capacityKeyNote({ state: 'unchecked', list: 'excluded', summary: DELIVERY_SUMMARY }),
        'The Excluded capacity keys could not be checked against DELIVERY. Use "Refresh tasks and sprints from Jira" in the header to check again.');
    for (const state of ['applies', 'empty']) assert.equal(scope.capacityKeyNote({ state, list: 'excluded', summary: DELIVERY_SUMMARY }), null);
});

// Plan Task 6 / Step 2 (option A): range picker Sprints, range owners and era copy.
const LEGACY_RANGE = { ...LEGACY_CONFIGURED, fromQuarter: null, throughQuarter: '2026Q4',
    roleTypes: { parent: { id: '10000', name: 'Epic', hierarchyLevel: 1 }, planning: { id: '10002', name: 'Story', hierarchyLevel: 0 } } };
const DELIVERY_RANGE = { ...DELIVERY_SUMMARY, fromQuarter: '2027Q1', throughQuarter: null };
const RANGE_SUMMARIES = [DELIVERY_RANGE, LEGACY_RANGE];
const sprint = (id, name) => ({ id, name });
const plainCopy = value => JSON.parse(JSON.stringify(value));

test('range picker Sprints add every validated sibling catalog once, the viewed row winning a shared id', () => {
    const viewed = [sprint(7, '2026Q4'), sprint(6, '2026Q3')];
    const merged = plainCopy(scope.mergeRangeSprintOptions(viewed, [[sprint(91, '2027Q1'), { id: 7, name: 'other' }], [sprint(92, '2027Q2')]]));
    assert.deepEqual(merged, [sprint(7, '2026Q4'), sprint(6, '2026Q3'), sprint(91, '2027Q1'), sprint(92, '2027Q2')]);
    assert.equal(scope.mergeRangeSprintOptions(viewed, []), viewed, 'no sibling list keeps the viewed array identity');
    assert.deepEqual(plainCopy(scope.mergeRangeSprintOptions(null, [[sprint(91, '2027Q1')], null])), [sprint(91, '2027Q1')]);
});

test('range Sprints map to their owning configuration by quarter, in consecutive segments', () => {
    const range = [sprint(6, '2026Q3'), sprint(7, '2026Q4'), sprint(91, '2027Q1'), sprint(92, '2027Q2')];
    const segments = scope.rangeEraSegments(range, RANGE_SUMMARIES);
    assert.deepEqual(plainCopy(segments.map(s => [s.summary?.id, s.sprintIds, s.firstName, s.lastName])),
        [['legacy', ['6', '7'], '2026Q3', '2026Q4'], ['delivery', ['91', '92'], '2027Q1', '2027Q2']]);
    assert.equal(scope.sprintOwner(sprint(91, '2027Q1'), RANGE_SUMMARIES).id, 'delivery');
    assert.equal(scope.sprintOwner(sprint(7, '2026Q4'), RANGE_SUMMARIES).id, 'legacy');
    assert.equal(scope.sprintOwner(sprint(5, 'Sprint 12'), RANGE_SUMMARIES), null, 'a non-canonical name has no owner');
    assert.deepEqual(plainCopy(scope.rangeEraSegments(range, []).map(s => [s.summary, s.sprintIds])), [[null, ['6', '7', '91', '92']]],
        'without summaries (unpromoted) the whole range is one ownerless segment');
    assert.deepEqual(plainCopy(scope.rangeEraSegments([], RANGE_SUMMARIES)), []);
});

test('a crossing range gets one era label and one boundary note; a single-era range gets neither', () => {
    const crossing = scope.rangeEraSegments([sprint(7, '2026Q4'), sprint(91, '2027Q1'), sprint(92, '2027Q2')], RANGE_SUMMARIES);
    assert.equal(scope.rangeEraLabel(crossing), '2026Q4 · Legacy → 2027Q2 · DELIVERY');
    assert.equal(scope.rangeBoundaryNote(crossing),
        '2026Q4 and earlier: Legacy, Stories · 2027Q1 and later: DELIVERY, Epics. Points are summed as recorded.');
    const legacyOnly = scope.rangeEraSegments([sprint(6, '2026Q3'), sprint(7, '2026Q4')], RANGE_SUMMARIES);
    const deliveryOnly = scope.rangeEraSegments([sprint(91, '2027Q1')], RANGE_SUMMARIES);
    for (const segments of [legacyOnly, deliveryOnly, []]) {
        assert.equal(scope.rangeEraLabel(segments), null);
        assert.equal(scope.rangeBoundaryNote(segments), null);
    }
});

test('range role words follow the range owner, not the header; a crossing range names both parents', () => {
    const legacyOnly = scope.rangeEraSegments([sprint(6, '2026Q3')], RANGE_SUMMARIES);
    const deliveryOnly = scope.rangeEraSegments([sprint(91, '2027Q1')], RANGE_SUMMARIES);
    const crossing = scope.rangeEraSegments([sprint(7, '2026Q4'), sprint(91, '2027Q1')], RANGE_SUMMARIES);
    const pick = words => words && [words.child, words.childPlural, words.parent, words.parentPlural, words.model];
    assert.deepEqual(plainCopy(pick(scope.rangeRoleWords(legacyOnly))), ['Story', 'Stories', 'Epic', 'Epics', 'legacy']);
    assert.deepEqual(plainCopy(pick(scope.rangeRoleWords(deliveryOnly))), ['Epic', 'Epics', 'Initiative', 'Initiatives', 'rnd_2027']);
    assert.equal(scope.rangeRoleWords(crossing), null, 'a crossing range has no single set of role words');
    assert.equal(scope.rangeRoleWords(scope.rangeEraSegments([sprint(6, '2026Q3')], [])), null, 'no owner, no words');
    assert.equal(scope.rangeParentPlural(crossing), 'Epics / Initiatives');
    assert.equal(scope.rangeParentPlural(deliveryOnly), 'Initiatives');
    assert.equal(scope.rangeParentPlural(scope.rangeEraSegments([sprint(6, '2026Q3')], [])), null);
});

const rangeCatalogs = bundle(src('stats', 'statsRangeCatalogs.js'));
const LEGACY_SOURCE = { ...LEGACY_RANGE, revision: 3 };
const DELIVERY_SOURCE = { ...DELIVERY_RANGE, revision: 2 };
const siblingEnvelope = (context, sprints, extra = {}) => ({
    status: 200,
    json: async () => ({ sprints, cache: { identity: 'ws', browserContextId: 'b1', validatedAt: 'now', catalogVersion: 1,
        configurationId: context.id, configurationRevision: context.revision, ...extra }, context: { ...context } }),
});

test('sibling sources are every other configuration with a usable context; none before promotion', () => {
    const viewed = { id: 'legacy', revision: 3, quarter: '2026Q4', digest: 'dl' };
    const sources = plainCopy(rangeCatalogs.rangeSiblingSources([LEGACY_SOURCE, DELIVERY_SOURCE], viewed));
    assert.deepEqual(sources.map(context => [context.id, context.revision, context.quarter]), [['delivery', 2, '2027Q1']]);
    assert.deepEqual(plainCopy(rangeCatalogs.rangeSiblingSources([LEGACY_SOURCE, { ...DELIVERY_SOURCE, revision: null }], viewed)), [null]);
    assert.deepEqual(plainCopy(rangeCatalogs.rangeSiblingSources([LEGACY_SOURCE, DELIVERY_SOURCE], null)), []);
});

test('sibling catalogs are read once each with their own context and validated; failures are unavailable, aborts and sign-in rethrow', async () => {
    const [delivery] = rangeCatalogs.rangeSiblingSources([LEGACY_SOURCE, DELIVERY_SOURCE], { id: 'legacy', revision: 3, quarter: '2026Q4' });
    const reads = [];
    const ready = await rangeCatalogs.readRangeSiblingCatalogs({ sources: [delivery], browserContextId: 'b1',
        read: async (context) => { reads.push(context.id); return siblingEnvelope(context, [sprint(91, '2027Q1'), sprint(92, '2027Q2')]); } });
    assert.deepEqual(reads, ['delivery']);
    assert.deepEqual(plainCopy(ready.map(result => [result.status, (result.sprints || []).map(row => row.id)])), [['ready', [91, 92]]]);
    const wrongRevision = await rangeCatalogs.readRangeSiblingCatalogs({ sources: [delivery], browserContextId: 'b1',
        read: async context => siblingEnvelope({ ...context, revision: 9 }, [sprint(91, '2027Q1')]) });
    assert.equal(wrongRevision[0].status, 'unavailable', 'an answer for another revision is not this configuration');
    const failing = await rangeCatalogs.readRangeSiblingCatalogs({ sources: [delivery, null], browserContextId: 'b1', read: async () => { throw new Error('boom'); } });
    assert.deepEqual(plainCopy(failing.map(result => result.status)), ['unavailable', 'unavailable']);
    const auth = Object.assign(new Error('sign in'), { name: 'AuthenticationRequiredError' });
    await assert.rejects(rangeCatalogs.readRangeSiblingCatalogs({ sources: [delivery], browserContextId: 'b1', read: async () => { throw auth; } }), auth);
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(rangeCatalogs.readRangeSiblingCatalogs({ sources: [delivery], browserContextId: 'b1', signal: controller.signal,
        read: async context => siblingEnvelope(context, []) }), error => error.name === 'AbortError');
});

test('range role labels: the owner\'s words for one era, both joined for a crossing range, none without an owner', () => {
    const legacyOnly = scope.rangeEraSegments([sprint(6, '2026Q3')], RANGE_SUMMARIES);
    const crossing = scope.rangeEraSegments([sprint(7, '2026Q4'), sprint(91, '2027Q1')], RANGE_SUMMARIES);
    assert.deepEqual(plainCopy(scope.rangeRoleLabels(legacyOnly)), { parent: 'Epic', parents: 'Epics', child: 'Story', children: 'Stories' });
    assert.deepEqual(plainCopy(scope.rangeRoleLabels(crossing)), { parent: 'Epic / Initiative', parents: 'Epics / Initiatives', child: 'Story / Epic', children: 'Stories / Epics' });
    assert.equal(scope.rangeRoleLabels(scope.rangeEraSegments([sprint(6, '2026Q3')], [])), null);
});

test('describeRangeEra: crossing, opposite-era and viewed-era ranges; none without an owner', () => {
    const crossing = plainCopy(scope.describeRangeEra(scope.rangeEraSegments([sprint(7, '2026Q4'), sprint(91, '2027Q1'), sprint(92, '2027Q2')], RANGE_SUMMARIES), 'legacy'));
    assert.deepEqual([crossing.crossing, crossing.viewed, crossing.boundarySprintId, crossing.label], [true, false, '91', '2026Q4 · Legacy → 2027Q2 · DELIVERY']);
    const opposite = plainCopy(scope.describeRangeEra(scope.rangeEraSegments([sprint(91, '2027Q1'), sprint(92, '2027Q2')], RANGE_SUMMARIES), 'legacy'));
    assert.deepEqual([opposite.crossing, opposite.viewed, opposite.ownerLabel, opposite.firstName, opposite.lastName, opposite.boundarySprintId, opposite.note],
        [false, false, 'DELIVERY', '2027Q1', '2027Q2', null, null]);
    assert.equal(scope.describeRangeEra(scope.rangeEraSegments([sprint(6, '2026Q3')], RANGE_SUMMARIES), 'legacy').viewed, true);
    assert.equal(scope.describeRangeEra(scope.rangeEraSegments([sprint(6, '2026Q3')], []), 'legacy'), null);
    assert.equal(scope.describeRangeEra([], 'legacy'), null);
});
