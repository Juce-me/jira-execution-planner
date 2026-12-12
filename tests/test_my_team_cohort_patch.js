const test = require('node:test');
const assert = require('node:assert/strict');

// #311 Task 6 review I3 (spec section 7): an acknowledgement for another fence never patches the current My Team cohort; it
// marks that scope's cohort stale for its next read. Synthetic scopes only.
const load = () => import('../frontend/src/myTeam/cohortPatch.js');

test('a stale mark reaches the mounted cohort of that scope and is taken once by its next read', async () => {
    const { markMyTeamCohortStale, registerMyTeamCohortStaleListener, takeMyTeamCohortStale, cohortScopeKey } = await load();
    const heard = [];
    const off = registerMyTeamCohortStaleListener((key) => heard.push(key));
    const scope = { group: 'g-1', sprintId: '7001', teamId: 't-a', generation: 3 };
    markMyTeamCohortStale(scope);
    const key = cohortScopeKey('g-1', '7001', 't-a');
    assert.deepEqual(heard, [key], 'the generation is not part of the cohort key');
    assert.equal(takeMyTeamCohortStale(cohortScopeKey('g-1', '7001', 't-b')), false, 'another Team stays fresh');
    assert.equal(takeMyTeamCohortStale(key), true);
    assert.equal(takeMyTeamCohortStale(key), false, 'taken once');
    off();
    markMyTeamCohortStale(null);
    assert.equal(heard.length, 1);
});

test('a My Team Story Points rollback applies only where the optimistic value still shows', async () => {
    // #311 Task 6 review M5: a header Refresh during the write may already hold a newer Jira value; the rollback leaves it.
    const { patchCohortPayload } = await load();
    const payload = { issues: [{ key: 'ENG-1', fields: { customfield_10004: 5 } }], meta: null };
    assert.equal(patchCohortPayload(payload, 'ENG-1', 'customfield_10004', null, 5).issues[0].fields.customfield_10004, null);
    const refreshed = { issues: [{ key: 'ENG-1', fields: { customfield_10004: 8 } }], meta: null };
    assert.equal(patchCohortPayload(refreshed, 'ENG-1', 'customfield_10004', null, 5), refreshed);
    assert.equal(patchCohortPayload(refreshed, 'ENG-1', 'customfield_10004', 3).issues[0].fields.customfield_10004, 3, 'an unguarded (confirmed) patch applies');
});
