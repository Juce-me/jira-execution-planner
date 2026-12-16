import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarizeTrackPhaseDurations, sortEpicsByTotalAge } from '../frontend/src/stats/projectTrackPhaseStats.js';

// Minimal epic record factory.
// created: ISO string; durations: { [stateName]: days }; transitions: [{ date, from, to }]
const epic = (key, durations, transitions = [], opts = {}) => ({
    key,
    summary: `${key} summary`,
    currentValue: opts.currentValue || null,
    durations,
    created: opts.created || '2026-01-01T00:00:00.000+0000',
    transitions,
});

// ---- byState sums -------------------------------------------------------

test('byState sums days across all epics per state', () => {
    const epics = [
        epic('E1', { 'Committed': 10, 'Flexible': 5 }),
        epic('E2', { 'Committed': 7, 'No track': 3 }),
    ];
    const { byState } = summarizeTrackPhaseDurations(epics);
    assert.equal(byState['Committed'], 17);
    assert.equal(byState['Flexible'], 5);
    assert.equal(byState['No track'], 3);
});

test('byState handles empty epics array', () => {
    const { byState, avgDaysToFirstTrack, avgDaysToCommitted } = summarizeTrackPhaseDurations([]);
    assert.deepEqual(byState, {});
    assert.equal(avgDaysToFirstTrack, 0);
    assert.equal(avgDaysToCommitted, null);
});

test('byState missing state key counts as zero for that epic (not accumulated)', () => {
    const epics = [
        epic('E1', { 'Committed': 10 }),
        epic('E2', { 'Flexible': 4 }),
    ];
    const { byState } = summarizeTrackPhaseDurations(epics);
    assert.equal(byState['Committed'], 10);
    assert.equal(byState['Flexible'], 4);
    assert.equal(byState['No track'], undefined);
});

// ---- avgDaysToFirstTrack ------------------------------------------------

test('avgDaysToFirstTrack averages "No track" days across epics that have any transition', () => {
    // Both epics have transitions (so they were ever tracked).
    // E1 spent 5d untracked; E2 spent 3d untracked.
    const epics = [
        epic('E1', { 'No track': 5, 'Committed': 10 }, [{ date: '2026-02-01', from: null, to: 'Committed' }]),
        epic('E2', { 'No track': 3, 'Flexible': 7 }, [{ date: '2026-02-10', from: null, to: 'Flexible' }]),
    ];
    const { avgDaysToFirstTrack } = summarizeTrackPhaseDurations(epics);
    assert.equal(avgDaysToFirstTrack, 4); // (5 + 3) / 2
});

test('avgDaysToFirstTrack treats missing "No track" key as 0 for epics with transitions', () => {
    // E1 has transitions but no untracked time recorded.
    // E2 has 6d untracked time.
    const epics = [
        epic('E1', { 'Committed': 10 }, [{ date: '2026-02-01', from: null, to: 'Committed' }]),
        epic('E2', { 'No track': 6, 'Committed': 4 }, [{ date: '2026-02-10', from: null, to: 'Committed' }]),
    ];
    const { avgDaysToFirstTrack } = summarizeTrackPhaseDurations(epics);
    assert.equal(avgDaysToFirstTrack, 3); // (0 + 6) / 2
});

test('avgDaysToFirstTrack is 0 when no epics have any transitions', () => {
    const epics = [
        epic('E1', { 'No track': 5 }), // no transitions
    ];
    const { avgDaysToFirstTrack } = summarizeTrackPhaseDurations(epics);
    assert.equal(avgDaysToFirstTrack, 0);
});

// ---- avgDaysToCommitted -------------------------------------------------

test('avgDaysToCommitted is null when no epic reached Committed', () => {
    const epics = [
        epic('E1', { 'Flexible': 10 }, [{ date: '2026-02-01', from: null, to: 'Flexible' }]),
        epic('E2', { 'No track': 5 }), // never transitioned
    ];
    const { avgDaysToCommitted } = summarizeTrackPhaseDurations(epics);
    assert.equal(avgDaysToCommitted, null);
});

test('avgDaysToCommitted computes days from created to first Committed transition', () => {
    // E1: created 2026-01-01, first Committed 2026-02-01 => 31 days
    // E2: created 2026-01-01, first Committed 2026-03-01 => 59 days
    const epics = [
        epic('E1', { 'Committed': 31 },
            [{ date: '2026-02-01T00:00:00.000+0000', from: null, to: 'Committed' }],
            { created: '2026-01-01T00:00:00.000+0000' }),
        epic('E2', { 'Committed': 59 },
            [{ date: '2026-03-01T00:00:00.000+0000', from: null, to: 'Committed' }],
            { created: '2026-01-01T00:00:00.000+0000' }),
    ];
    const { avgDaysToCommitted } = summarizeTrackPhaseDurations(epics);
    // (31 + 59) / 2 = 45
    assert.equal(avgDaysToCommitted, 45);
});

test('avgDaysToCommitted ignores epics that never reached Committed (only averages those that did)', () => {
    // E1 reached Committed: 31 days. E2 never did.
    const epics = [
        epic('E1', { 'Committed': 31 },
            [{ date: '2026-02-01T00:00:00.000+0000', from: null, to: 'Committed' }],
            { created: '2026-01-01T00:00:00.000+0000' }),
        epic('E2', { 'Flexible': 45 },
            [{ date: '2026-02-10T00:00:00.000+0000', from: null, to: 'Flexible' }],
            { created: '2026-01-01T00:00:00.000+0000' }),
    ];
    const { avgDaysToCommitted } = summarizeTrackPhaseDurations(epics);
    assert.equal(avgDaysToCommitted, 31);
});

test('avgDaysToCommitted uses first Committed transition when there are multiple transitions', () => {
    // E1: created 2026-01-01
    //   transition 1: 2026-01-20 null -> Flexible (20 days)
    //   transition 2: 2026-02-01 Flexible -> Committed (first Committed => 31 days from created)
    const epics = [
        epic('E1', { 'No track': 5, 'Flexible': 12, 'Committed': 14 },
            [
                { date: '2026-01-20T00:00:00.000+0000', from: null, to: 'Flexible' },
                { date: '2026-02-01T00:00:00.000+0000', from: 'Flexible', to: 'Committed' },
            ],
            { created: '2026-01-01T00:00:00.000+0000' }),
    ];
    const { avgDaysToCommitted } = summarizeTrackPhaseDurations(epics);
    assert.equal(avgDaysToCommitted, 31);
});

// ---- sortEpicsByTotalAge ------------------------------------------------

test('sortEpicsByTotalAge orders descending by sum of all durations', () => {
    const epics = [
        epic('E1', { 'Committed': 10, 'Flexible': 5 }), // total 15
        epic('E2', { 'Committed': 30 }),                 // total 30
        epic('E3', { 'No track': 7 }),             // total 7
    ];
    const sorted = sortEpicsByTotalAge(epics);
    assert.deepEqual(sorted.map(e => e.key), ['E2', 'E1', 'E3']);
});

test('sortEpicsByTotalAge handles epics with no durations (total = 0)', () => {
    const epics = [
        epic('E1', {}),               // total 0
        epic('E2', { 'Committed': 5 }), // total 5
    ];
    const sorted = sortEpicsByTotalAge(epics);
    assert.deepEqual(sorted.map(e => e.key), ['E2', 'E1']);
});

// ---- Plan Task 9: one phase request per configuration in the range ------------------------------
import { partitionPhaseKeys, mergePhaseResponses } from '../frontend/src/stats/projectTrackPhaseStats.js';

const LEGACY_SUMMARY = { id: 'legacy', model: 'legacy', revision: 3, digest: 'dl', fromQuarter: null, throughQuarter: '2026Q4' };
const DELIVERY_SUMMARY = { id: 'delivery', model: 'rnd_2027', revision: 2, digest: 'dd', fromQuarter: '2027Q1', throughQuarter: null };
const RANGE = [{ id: '6', name: '2026Q3' }, { id: '7', name: '2026Q4' }, { id: '91', name: '2027Q1' }, { id: '92', name: '2027Q2' }];
const row = (epicKey, owner) => ({ key: `S-${epicKey}`, fields: { epicKey, ...(owner ? { workConfigurationId: owner } : {}) } });

test('phase keys split by row owner, each stamped with its own configuration and latest in-range Sprint', () => {
    const issues = [row('LEG-2', 'legacy'), row('INI-1', 'delivery'), row('LEG-1', 'legacy'), row('INI-1', 'delivery')];
    const parts = partitionPhaseKeys(['INI-1', 'LEG-1', 'LEG-2'], issues, { summaries: [LEGACY_SUMMARY, DELIVERY_SUMMARY], rangeSprints: RANGE, promoted: true });
    assert.deepEqual(parts.map(part => [part.ownerId, part.keys, part.context?.id, part.context?.quarter, part.context?.revision]), [
        ['legacy', ['LEG-1', 'LEG-2'], 'legacy', '2026Q4', 3],
        ['delivery', ['INI-1'], 'delivery', '2027Q2', 2],
    ]);
});

test('swapped ownership with identical flat keys changes the partition signature; unknown owners get no promoted request', () => {
    const summaries = [LEGACY_SUMMARY, DELIVERY_SUMMARY];
    const a = partitionPhaseKeys(['K-1', 'K-2'], [row('K-1', 'legacy'), row('K-2', 'delivery')], { summaries, rangeSprints: RANGE, promoted: true });
    const b = partitionPhaseKeys(['K-1', 'K-2'], [row('K-1', 'delivery'), row('K-2', 'legacy')], { summaries, rangeSprints: RANGE, promoted: true });
    assert.notEqual(JSON.stringify(a.map(p => [p.ownerId, p.keys])), JSON.stringify(b.map(p => [p.ownerId, p.keys])));
    const unknown = partitionPhaseKeys(['K-1', 'K-3'], [row('K-1', 'legacy'), row('K-3')], { summaries, rangeSprints: RANGE, promoted: true });
    assert.deepEqual(unknown.map(p => [p.ownerId, p.keys]), [['legacy', ['K-1']]]);
    const revised = partitionPhaseKeys(['K-1'], [row('K-1', 'legacy')], { summaries: [{ ...LEGACY_SUMMARY, revision: 4 }, DELIVERY_SUMMARY], rangeSprints: RANGE, promoted: true });
    assert.equal(revised[0].context.revision, 4, 'a revision change reaches the stamp, so the cache identity changes');
});

test('before promotion the phase keys stay one unstamped request; empty input has no partition', () => {
    const parts = partitionPhaseKeys(['B-1', 'A-1'], [row('A-1'), row('B-1')], { summaries: [], rangeSprints: RANGE, promoted: false });
    assert.deepEqual(parts.map(part => [part.ownerId, part.keys, part.context]), [[null, ['A-1', 'B-1'], undefined]]);
    assert.deepEqual(partitionPhaseKeys([], [], { summaries: [], rangeSprints: RANGE, promoted: false }), []);
});

test('phase replies merge by concatenating epics and warnings, summing processed counts and OR-ing truncation', () => {
    const merged = mergePhaseResponses([
        { epics: [{ key: 'LEG-1' }], meta: { truncated: false, processedEpicCount: 1, warnings: ['w1'] } },
        { epics: [{ key: 'INI-1' }, { key: 'INI-2' }], meta: { truncated: true, processedEpicCount: 200, warnings: [] } },
    ]);
    assert.deepEqual(merged, { epics: [{ key: 'LEG-1' }, { key: 'INI-1' }, { key: 'INI-2' }], meta: { truncated: true, processedEpicCount: 201, warnings: ['w1'] } });
    assert.deepEqual(mergePhaseResponses([{ epics: [{ key: 'A' }], meta: { truncated: false, processedEpicCount: 1, warnings: [] } }]),
        { epics: [{ key: 'A' }], meta: { truncated: false, processedEpicCount: 1, warnings: [] } });
});
