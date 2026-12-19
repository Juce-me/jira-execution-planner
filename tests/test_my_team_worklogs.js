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
    assert.deepEqual([0, 1, 288000, 367200].map(n => formatLoggedPoints(n / SECONDS_PER_SP)), ['0', '0.000003', '1', '1.28']);
    assert.equal(formatLoggedPoints(null), '—');
});

test('date follows the named quarter and preserves local noon across offset changes', async () => {
    const { workStarted } = await load();
    const bounds = { startDate: '2026-01-01T00:00:00Z', endDate: '2026-04-01T00:00:00Z' };
    const previous = process.env.TZ;
    try {
        process.env.TZ = 'Europe/Berlin';
        assert.equal(workStarted('2026-03-01', bounds), '2026-03-01T12:00:00.000+01:00');
        assert.equal(workStarted('2026-03-29', bounds), '2026-03-29T12:00:00.000+02:00');
        assert.equal(workStarted('2026-04-01', bounds), null);
        process.env.TZ = 'Pacific/Kiritimati';
        assert.equal(workStarted('2026-01-01', bounds), '2026-01-01T12:00:00.000+14:00');
        assert.equal(workStarted('2025-12-31', bounds), null);
        for (const text of ['2026-04-02', '', '2026-02-29']) assert.equal(workStarted(text, bounds), null);
    } finally {
        if (previous === undefined) delete process.env.TZ; else process.env.TZ = previous;
    }
});

test('snapshot rejects equal-team author swaps, duplicates, unsafe seconds and legacy replies', async () => {
    const { validWorklogResponse } = await load();
    const scope = { viewerAccountId: 'a', teamId: 'team', ticket: 'T-1', sprintId: '41' };
    const snapshot = {
        complete: true, generation: 1, startedAt: '2026-01-01T00:00:00Z', checkedAt: '2026-01-01T00:01:00Z',
        expiresAt: '2026-01-01T00:06:00Z', memberSeconds: { a: 12, b: 0 }, teamSeconds: 12,
        verifiedIssues: [{ key: 'T-2', issueId: '22' }, { key: 'T-3', issueId: '23' }],
        issues: ['2', '3'].map(id => ({ key: 'T-' + id, issueId: '2' + id, inSelectedTeam: true,
            authors: [{ accountId: 'a', seconds: 6 }] })),
    };
    const body = { ...scope, version: 2, eligibleAccountIds: ['a', 'b'], rosterTicket: 'T-1', scopeDigest: 'digest',
        scanState: 'complete', scanGeneration: 1, step: 1, snapshot };
    const check = value => validWorklogResponse(value, scope, ['a', 'b'], Date.parse('2026-01-01T00:04:00Z'));
    assert.equal(check(body), true);
    for (const override of [{ version: 1 }, { snapshot: null }, { eligibleAccountIds: ['b', 'c'] }, { step: -1 }]) {
        assert.equal(check({ ...body, ...override }), false);
    }
    for (const override of [
        { memberSeconds: { a: 0, b: 12 } }, { teamSeconds: 13 }, { complete: false }, { verifiedIssues: [] },
        { issues: [snapshot.issues[0], snapshot.issues[0]] }, { expiresAt: snapshot.checkedAt },
        { issues: [{ ...snapshot.issues[0], authors: [...snapshot.issues[0].authors, ...snapshot.issues[0].authors] }] },
        { issues: [{ ...snapshot.issues[0], authors: [{ accountId: 'a', seconds: Number.MAX_SAFE_INTEGER + 1 }] }] },
    ]) assert.equal(check({ ...body, snapshot: { ...snapshot, ...override } }), false);
});
