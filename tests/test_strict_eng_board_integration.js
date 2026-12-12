import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { strictEngBoardViewProps } from '../frontend/src/eng/useStrictEngBoardIntegration.js';

test('selector scheduling keeps requested scope suppression separate from ready owner activation', () => {
    const source = fs.readFileSync(new URL('../frontend/src/dashboard.jsx', import.meta.url), 'utf8');
    assert.match(source, /const strictBoardActive = boardScopeRequested && selectedScopeReadiness === 'ready';/);
    assert.match(source, /const recoveringPlan = Boolean\(pendingPlanningAuthResumeRef\.current\);\s*if \(!recoveringPlan && \(selectedView !== 'eng' \|\| isStatsSourceOnlyStatsView \|\| boardScopeRequested \|\| showMyTeam\)\) return;/);
    assert.match(source, /strictBoardActive: boardScopeRequested,/);
    assert.match(source, /useStrictEngBoardOwner\(\{ active: strictBoardOwnerActive,/);
    assert.match(source, /groupRevision: acceptedStrictBoardRevision,/);
    assert.match(source, /acceptedBoardConfigRef\.current = false;/);
    // The accepted-Board-config fence cell and its four write-false sites (before the Board-affecting save, after the groups POST,
    // before the refresh, and on a failed refresh) moved with the save hook (ST5); loadConfig keeps its own writes in the dashboard.
    const saveHook = fs.readFileSync(new URL('../frontend/src/settings/useSharedConfigSave.js', import.meta.url), 'utf8');
    assert.match(saveHook, /const acceptedBoardConfigRef = useRef\(false\);/);
    assert.equal(saveHook.split('acceptedBoardConfigRef.current = false;').length - 1, 4);
    assert.equal(saveHook.split('acceptedBoardConfigRef.current = true;').length - 1, 1);
    assert.equal(source.includes('const acceptedBoardConfigRef = useRef(false);'), false);
    // The groups read fences moved into the Team Groups hook (ST3); loadGroupsConfig still clears the accepted flag on failure.
    const teamGroupHook = fs.readFileSync(new URL('../frontend/src/settings/useTeamGroupSettings.js', import.meta.url), 'utf8');
    assert.match(teamGroupHook, /const acceptedGroupsConfigRef = useRef\(false\);/);
    assert.match(teamGroupHook, /acceptedGroupsConfigRef\.current = true;/);
    assert.match(teamGroupHook, /acceptedGroupsConfigRef\.current = false;/);
    assert.doesNotMatch(source, /showBoard && boardAllWorkAvailable === null/);
});

test('strict Board view props contain data state but no scope control', () => {
    const owner = {
        data: {
            status: 'complete', error: null, scope: { type: 'sprint', sprintId: 22 },
            setScope: () => {}, retry: () => {},
        },
    };
    const props = strictEngBoardViewProps({
        active: true, owner, model: { columns: [], authoritative: true, stale: false },
        legacyLoading: false, legacyError: null, legacyRetry: () => {},
    });

    assert.deepEqual(props.strictColumns, []);
    assert.equal(props.loading, false);
    assert.equal(props.scope, undefined);
    assert.equal(props.onScopeChange, undefined);
});

test('strict Board hard-limit copy distinguishes cold partial data from a stale complete snapshot', () => {
    const cold = strictEngBoardViewProps({
        active: true,
        owner: { data: { status: 'error', error: { code: 'scope_too_large' }, retry: () => {} } },
        model: { columns: [], authoritative: false, stale: false },
        legacyLoading: false, legacyError: null, legacyRetry: () => {},
    });
    assert.equal(cold.error, 'Board limit reached; this result is incomplete.');

    const stale = strictEngBoardViewProps({
        active: true,
        owner: { data: { status: 'error', error: { code: 'scope_too_large' }, retry: () => {} } },
        model: { columns: [], authoritative: true, stale: true },
        legacyLoading: false, legacyError: null, legacyRetry: () => {},
    });
    assert.equal(stale.error, 'Refresh reached the Board limit.');
});

test('strict Board errors stay sanitized and never expose terminal diagnostics', () => {
    const props = strictEngBoardViewProps({
        active: true,
        owner: { data: {
            status: 'error', retry: () => {},
            error: { code: 'scope_too_large', phase: 'index', jql: 'secret project query' },
        } },
        model: { columns: [], authoritative: false, stale: false },
        legacyLoading: false, legacyError: null, legacyRetry: () => {},
    });
    assert.equal(props.error, 'Board limit reached; this result is incomplete.');
    assert.doesNotMatch(props.error, /index|secret|project query/i);
});

test('automatic patch reconciliation compares accepted fields independently and rereads pending identity', async () => {
    const { reconcileStrictBoardPatches } = await import('../frontend/src/eng/useStrictEngBoardIntegration.js');
    const fields = { summary: 'confirmed', customfield_10004: 8, priority: { id: '2' } };
    const patches = { 'SYN-1': fields };
    const accepted = { epicsByKey: {}, childrenByKey: { 'SYN-1': { summary: 'confirmed', storyPoints: 8, priority: { id: '3' } } } };
    assert.deepEqual(reconcileStrictBoardPatches(patches, accepted, new Set(['SYN-1'])), patches);
    assert.deepEqual(reconcileStrictBoardPatches(patches, accepted), { 'SYN-1': { priority: { id: '2' } } });
    assert.deepEqual(reconcileStrictBoardPatches(patches, { epicsByKey: {}, childrenByKey: {} }), patches);
    assert.deepEqual(reconcileStrictBoardPatches({ 'SYN-1': { customfield_10004: null } }, { childrenByKey: { 'SYN-1': { storyPoints: null } } }), {});
});

test("retainPendingBoardPatches keeps a pending Epic's patch and drops a settled one", async () => {
    const { retainPendingBoardPatches } = await import('../frontend/src/eng/useStrictEngBoardIntegration.js');
    const patches = { 'SYN-1': { priority: { id: '2' } }, 'SYN-2': { status: { id: '3' } } };
    assert.deepEqual(retainPendingBoardPatches(patches, new Set(['SYN-2'])), { 'SYN-2': { status: { id: '3' } } });
    assert.deepEqual(retainPendingBoardPatches(patches, undefined), {});
    assert.deepEqual(retainPendingBoardPatches(patches, new Set()), {});
    assert.deepEqual(retainPendingBoardPatches(undefined, new Set(['SYN-2'])), {});
});

test('strict Board owner refresh retains pending patches instead of clearing all', () => {
    const source = fs.readFileSync(new URL('../frontend/src/eng/useStrictEngBoardIntegration.js', import.meta.url), 'utf8');
    assert.match(source, /options\?\.source !== 'automatic'\) setIssuePatchesByKey\(previous => retainPendingBoardPatches\(previous, freshnessBridge\?\.current\?\.pendingKeys\?\.\(\) \?\? new Set\(\)\)\);/);
});


test('Department Allocation Board errors give setup guidance without configuration values', () => {
    for (const [code, expected] of [
        ['board_scope_model_mismatch', 'This Board scope is unavailable for the viewed quarter. Choose a Sprint or the available Board scope.'],
        ['board_allocations_required', 'Add Allocation values in Department settings, then retry.'],
        ['board_allocation_field_required', 'Ask a workspace tool administrator to configure the Initiative Allocation field, then retry.'],
    ]) {
        const props = strictEngBoardViewProps({ active: true, owner: { data: { status: 'error', error: { code }, retry() {} } }, model: { columns: [], authoritative: false, stale: false } });
        assert.equal(props.error, expected);
    }
});
