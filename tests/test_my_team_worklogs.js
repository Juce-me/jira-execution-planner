const test = require('node:test');
const assert = require('node:assert/strict');
const load = () => import('../frontend/src/myTeam/myTeamWorklogs.js');

test('duration accepts minutes, ordered Jira units and standalone SP with exact minute precision', async () => {
    const { workSeconds, formatLoggedPoints, SECONDS_PER_SP } = await load();
    assert.equal(SECONDS_PER_SP, 288000);
    for (const [text, minutes] of Object.entries({ '30': 30, '30m': 30, '2d': 960, '40h': 2400, '1w': 2400, '1w 2d 4h 30m': 3630, '3SP': 14400, '0.5 sp': 2400, '1d4h': 720 })) {
        assert.equal(workSeconds(text), minutes * 60, text);
    }
    for (const text of ['', '0', '-30', '2h3d', '1d2d', '1h 2SP', '0.0001sp', '1.2m', '1e10', '1.00000000000000001SP', '9'.repeat(100)]) assert.equal(workSeconds(text), null, text);
    assert.deepEqual([0, 1, 288000, 367200].map(n => formatLoggedPoints(n / SECONDS_PER_SP)), ['0', '<0.01', '1', '1.28']);
    assert.equal(formatLoggedPoints(null), '—');
});

test('date is local noon clamped to the half-open Sprint and respects offset changes', async () => {
    const { workStarted } = await load();
    const bounds = { startDate: '2026-03-01T22:00:00Z', endDate: '2026-04-01T08:00:00Z' };
    const previous = process.env.TZ;
    try {
        process.env.TZ = 'Europe/Berlin';
        assert.equal(workStarted('2026-03-01', bounds), '2026-03-01T22:00:00.000Z');
        assert.equal(workStarted('2026-03-29', bounds), '2026-03-29T10:00:00.000Z');
        assert.equal(workStarted('2026-04-01', bounds), '2026-03-31T22:00:00.000Z');
        for (const text of ['2026-04-02', '', '2026-02-29']) assert.equal(workStarted(text, bounds), null);
    } finally {
        if (previous === undefined) delete process.env.TZ; else process.env.TZ = previous;
    }
});
