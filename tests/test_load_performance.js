import test from 'node:test';
import assert from 'node:assert/strict';
import { createEpmLoadMeasurement, createEpmLoadReporter } from '../frontend/src/epm/epmLoadMeasurement.js';
import { createBoardLoadMeasurement, createGroupLoadMeasurement, createPerformanceGate,
    evaluateSelectedSprintRegression, isAcceptedBoardTerminalSample,
    laneMetrics } from '../frontend/src/eng/loadPerformance.js';

test('parallel lanes use group wall time and emit only after render', async () => {
    let now = 0;
    let paint;
    const samples = [];
    const measurement = createGroupLoadMeasurement({ enabled: true, groupId: 'synthetic', sprintId: '7',
        now: () => now, emit: sample => samples.push(sample), afterPaint: () => new Promise(resolve => { paint = resolve; }) });
    now = 100;
    measurement.lane({ project: 'product', durationMs: 100 });
    now = 150;
    measurement.lane({ project: 'tech', durationMs: 150 });
    const finishing = measurement.finish(['applied', 'applied']);
    assert.equal(samples.length, 0);
    now = 170;
    paint();
    await finishing;
    await measurement.finish(['applied', 'applied']);
    assert.equal(samples.length, 1);
    assert.equal(samples[0].durationMs, 170);
    assert.equal(samples[0].outcome, 'success');
});

test('the DELIVERY combined lane is recorded once under project all', async () => {
    const samples = [];
    const measurement = createGroupLoadMeasurement({ enabled: true, groupId: 'synthetic', sprintId: '7',
        emit: sample => samples.push(sample), afterPaint: () => Promise.resolve() });
    measurement.lane(laneMetrics('all', { issues: [{ key: 'S-1', fields: { issuetype: { name: 'Story' } } }] }, null, 80, 120));
    await measurement.finish(['applied']);
    assert.equal(samples.length, 1);
    assert.equal(samples[0].outcome, 'success');
    assert.deepEqual(samples[0].lanes.map(lane => lane.project), ['all']);
});

test('cancellation beats late paint and does not emit twice', async () => {
    let paint;
    const samples = [];
    const measurement = createGroupLoadMeasurement({ enabled: true, groupId: 'synthetic', sprintId: '7',
        emit: sample => samples.push(sample), afterPaint: () => new Promise(resolve => { paint = resolve; }) });
    const finishing = measurement.finish(['applied', 'applied']);
    measurement.cancel();
    paint();
    await finishing;
    assert.equal(samples.length, 1);
    assert.equal(samples[0].outcome, 'cancelled');
});

test('disabled collection and failed telemetry cannot affect loads', async () => {
    let emissions = 0;
    const disabled = createGroupLoadMeasurement({ enabled: false, emit: () => { emissions++; } });
    await disabled.finish(['applied', 'applied']);
    disabled.cancel();
    assert.equal(emissions, 0);
    const failing = createGroupLoadMeasurement({ enabled: true, emit: () => Promise.reject(new Error('offline')) });
    await failing.finish(['non_auth_failure', 'applied']);
});

test('lane counts deduplicate identities and do not claim complete legacy data', () => {
    const data = { issues: [{ key: 'S-1', fields: { issuetype: { name: 'Story' }, epicKey: 'E-1' } },
        { key: 'S-1', fields: { issuetype: { name: 'Story' }, epicKey: 'E-1' } }],
        epics: { 'E-1': {} }, epicsInScope: [{ key: 'E-1' }, { key: 'E-2' }] };
    const result = laneMetrics('product', data, new Headers({ 'Server-Timing': 'jira-search;dur=45, cache;dur=1' }), 100, 200);
    assert.equal(result.issueCount, 1);
    assert.equal(result.storyCount, 1);
    assert.equal(result.epicCount, 2);
    assert.equal(result.cacheState, 'hit');
    assert.equal(result.completeness, 'unknown');
    assert.equal(result.stages['jira-search'], 45);
    assert.equal(result.jiraRequests, null);
});

test('lane stages keep the request-preparation and serialization timers', () => {
    const header = 'auth-context;dur=11, admission;dur=12, groups;dur=13, build-jql;dur=14, field-ids;dur=15, '
        + 'work-types;dur=16, serialize;dur=17, metrics-serialize;dur=18, total;dur=200';
    const result = laneMetrics('tech', { issues: [] }, new Headers({ 'Server-Timing': header }), 250, 10);
    assert.deepEqual(result.stages, { 'auth-context': 11, admission: 12, groups: 13, 'build-jql': 14, 'field-ids': 15,
        'work-types': 16, serialize: 17, 'metrics-serialize': 18, total: 200 });
});

test('first lane render is separate from complete group render', async () => {
    let now = 0;
    const samples = [];
    const measurement = createGroupLoadMeasurement({ enabled: true, now: () => now,
        emit: sample => samples.push(sample), afterPaint: async () => {} });
    now = 100;
    await measurement.contentReady();
    now = 300;
    await measurement.contentReady();
    now = 500;
    await measurement.finish(['applied', 'applied']);
    assert.equal(samples[0].firstContentMs, 100);
    assert.equal(samples[0].durationMs, 500);
});

for (const scopeType of ['all_work', 'component', 'allocation']) {
    test(`Board ${scopeType} measurement emits one closed global observation after paint`, async () => {
        let now = 0;
        const paints = [];
        const samples = [];
        const measurement = createBoardLoadMeasurement({ enabled: true, groupId: 'synthetic',
            scopeType, sprintId: 42, now: () => now,
            afterPaint: () => new Promise(resolve => paints.push(resolve)),
            emit: sample => samples.push(sample) });
        measurement.start({ type: 'start', scopeCohortDigest: 'a'.repeat(64) });
        measurement.addPayloadBytes(120);
        const focusedContent = measurement.focusedContentReady();
        assert.equal(paints.length, 1);
        now = 80;
        paints.shift()();
        await focusedContent;
        now = 700;
        const finishing = measurement.finish({ outcome: 'success', epicCount: 3, issueCount: 7,
            dependencyDurationMs: 50, diagnostics: { indexMs: 40, focusedCompleteMs: 400,
                jiraRequests: 5, jiraPages: 5, jiraRetries: 0, cacheState: 'miss', peakChildSearches: 2 } });
        assert.equal(samples.length, 0);
        assert.equal(paints.length, 1);
        paints.shift()();
        await finishing;
        await measurement.finish({ outcome: 'error' });
        assert.equal(samples.length, 1);
        assert.deepEqual(samples[0], { schemaVersion: 1, loadId: samples[0].loadId,
            groupId: 'synthetic', sprintId: null, surface: 'eng_board', scopeType,
            outcome: 'success', durationMs: 700, indexMs: 40, firstFocusedContentMs: 80,
            focusedCompleteMs: 400, dependencyDurationMs: 50, epicCount: 3, issueCount: 7,
            payloadBytes: 120, jiraRequests: 5, jiraPages: 5, jiraRetries: 0,
            completeness: 'complete', cacheState: 'miss', peakChildSearches: 2,
            scopeCohortDigest: 'a'.repeat(64) });
    });
}

test('cancelled Board measurement keeps unavailable diagnostics null and unknown', async () => {
    const samples = [];
    const measurement = createBoardLoadMeasurement({ enabled: true, groupId: 'synthetic',
        scopeType: 'sprint', sprintId: 42, afterPaint: async () => {}, emit: sample => samples.push(sample) });
    await measurement.cancel();
    assert.equal(samples[0].sprintId, '42');
    assert.equal(samples[0].outcome, 'cancelled');
    assert.equal(samples[0].scopeCohortDigest, null);
    assert.equal(samples[0].jiraRequests, null);
    assert.equal(samples[0].cacheState, 'unknown');
    assert.equal(samples[0].completeness, 'partial');
});

test('Board render and terminal races emit one final observation', async () => {
    let now = 0;
    const paints = [];
    const samples = [];
    const measurement = createBoardLoadMeasurement({ enabled: true, groupId: 'synthetic',
        scopeType: 'all_work', now: () => now,
        afterPaint: () => new Promise(resolve => paints.push(resolve)),
        emit: sample => samples.push(sample) });
    const firstContent = measurement.focusedContentReady();
    const duplicateContent = measurement.focusedContentReady();
    assert.equal(paints.length, 1);
    now = 80;
    paints.shift()();
    await Promise.all([firstContent, duplicateContent]);
    const completion = measurement.finish({ outcome: 'success', epicCount: 3, issueCount: 7,
        diagnostics: { indexMs: 40, focusedCompleteMs: 400, jiraRequests: 5, jiraPages: 5,
            jiraRetries: 0, cacheState: 'miss', peakChildSearches: 2 } });
    assert.equal(paints.length, 1);
    now = 100;
    await measurement.cancel();
    paints.shift()();
    await completion;
    assert.equal(samples.length, 1);
    assert.equal(samples[0].outcome, 'cancelled');
    assert.equal(samples[0].firstFocusedContentMs, 80);
});

test('retiring a Component Board measurement silently suppresses a finish waiting for paint', async () => {
    const paints = [];
    const samples = [];
    const measurement = createBoardLoadMeasurement({ enabled: true, groupId: 'synthetic',
        scopeType: 'component', afterPaint: () => new Promise(resolve => paints.push(resolve)),
        emit: sample => samples.push(sample) });
    const finishing = measurement.finish({ outcome: 'success', epicCount: 1, issueCount: 0 });
    assert.equal(paints.length, 1);
    measurement.retire();
    paints.shift()();
    await finishing;
    assert.deepEqual(samples, []);
});

test('Component Board measurement stays optional when disabled or telemetry fails', async () => {
    let disabledPaints = 0;
    let disabledEmissions = 0;
    const disabled = createBoardLoadMeasurement({ enabled: false, scopeType: 'component', sprintId: 42,
        afterPaint: async () => { disabledPaints++; }, emit: () => { disabledEmissions++; } });
    disabled.start({ type: 'start', scopeCohortDigest: 'a'.repeat(64) });
    disabled.addPayloadBytes(120);
    await disabled.focusedContentReady();
    await disabled.finish({ outcome: 'success', epicCount: 1, issueCount: 0 });
    await disabled.cancel();
    disabled.retire();
    assert.equal(disabledPaints, 0);
    assert.equal(disabledEmissions, 0);

    for (const emit of [
        () => Promise.reject(new Error('offline')),
        () => { throw new Error('offline'); },
    ]) {
        let attempts = 0;
        const measurement = createBoardLoadMeasurement({ enabled: true, scopeType: 'component',
            afterPaint: async () => {}, emit: sample => { attempts++; return emit(sample); } });
        await assert.doesNotReject(measurement.finish({ outcome: 'success', epicCount: 1, issueCount: 0 }));
        assert.equal(attempts, 1);
    }
});

test('only accepted Board terminal samples qualify for api_result', () => {
    assert.equal(isAcceptedBoardTerminalSample({ outcome: 'success', jiraRequests: 0 }), true);
    assert.equal(isAcceptedBoardTerminalSample({ outcome: 'error', jiraRequests: 2 }), true);
    assert.equal(isAcceptedBoardTerminalSample({ outcome: 'error', jiraRequests: null }), false);
    assert.equal(isAcceptedBoardTerminalSample({ outcome: 'cancelled', jiraRequests: 2 }), false);
    assert.equal(isAcceptedBoardTerminalSample(null), false);
});

test('selected-sprint acceptance rejects regression even when both medians are under two seconds', () => {
    const result = evaluateSelectedSprintRegression([800, 800, 800], [1500, 1500, 1500]);
    assert.equal(result.verified, true);
    assert.equal(result.passed, false);
    assert.equal(result.regressionPercent, 87.5);
    assert.equal(evaluateSelectedSprintRegression([], [900]).passed, false);
    assert.equal(evaluateSelectedSprintRegression([0], [900]).verified, false);
});

test('EPM measurement waits for paint, records the project list and per-project lanes, and emits once', async () => {
    let now = 0;
    let paint;
    const samples = [];
    const measurement = createEpmLoadMeasurement({ enabled: true, tab: 'active', sprintId: '42', now: () => now,
        emit: sample => samples.push(sample), afterPaint: () => new Promise(resolve => { paint = resolve; }) });
    now = 300;
    measurement.projectsListed();
    now = 900;
    measurement.projectsListed();
    measurement.lane('p-1', 'Project One', 600);
    measurement.lane('p-2', 'Project Two', 5000);
    measurement.lane('', 'Nameless', 10);
    measurement.lane('p-3', 'Bad', Number.NaN);
    const finishing = measurement.finish();
    assert.equal(samples.length, 0);
    now = 1000;
    paint();
    await finishing;
    await measurement.finish();
    measurement.cancel();
    assert.equal(samples.length, 1);
    const [sample] = samples;
    assert.deepEqual({ ...sample, loadId: undefined }, { schemaVersion: 1, loadId: undefined, groupId: 'epm', sprintId: '42',
        surface: 'epm', scopeType: 'active', outcome: 'success', durationMs: 1000, indexMs: 300,
        lanes: [{ project: 'p-1', name: 'Project One', durationMs: 600 }, { project: 'p-2', name: 'Project Two', durationMs: 1000 }] });
});

test('EPM measurement covers error, cancellation, other tabs and disabled collection', async () => {
    const samples = [];
    const make = options => createEpmLoadMeasurement({ now: () => 50, emit: sample => samples.push(sample), afterPaint: async () => {}, ...options });
    make({ enabled: true, tab: 'backlog', sprintId: '42' }).error();
    const cancelled = make({ enabled: true, tab: 'active', sprintId: '42' });
    cancelled.cancel();
    await cancelled.finish();
    const throwing = createEpmLoadMeasurement({ enabled: true, emit: () => { throw new Error('storage down'); }, afterPaint: async () => {} });
    await assert.doesNotReject(throwing.finish());
    const disabled = make({ enabled: false });
    disabled.projectsListed();
    await disabled.finish();
    disabled.error();
    assert.deepEqual(samples.map(sample => [sample.outcome, sample.scopeType, sample.sprintId, sample.indexMs]),
        [['error', 'backlog', null, null], ['cancelled', 'active', '42', null]]);
});

test('EPM reporter follows the dashboard gate, never blocks, and records nothing without one', async () => {
    const records = [];
    const record = async (url, sample) => records.push([url, sample]);
    const settle = () => new Promise(resolve => setTimeout(resolve, 0));
    const off = createPerformanceGate();
    const disabled = createEpmLoadReporter('http://backend', { gate: off, record });
    const pending = disabled.start({ tab: 'active', sprintId: '42' });   // gate unresolved: collection is assumed on
    off.resolve(false);
    pending.error();
    createEpmLoadReporter('http://backend', { record }).start({ tab: 'active', sprintId: '42' }).error();
    await settle();
    assert.deepEqual(records, []);
    const on = createPerformanceGate();
    on.resolve(true);
    createEpmLoadReporter('http://backend', { gate: on, record }).start({ tab: 'active', sprintId: '42' }).error();
    await settle();
    assert.equal(records.length, 1);
    assert.equal(records[0][1].surface, 'epm');
});
