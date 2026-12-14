import { applyLocalIssueFieldUpdate } from '../eng/engIssueLocalUpdates.js';

// The My Team cohort's share of the one confirmed-edit patch (#311 Task 6, spec section 7): `applyLocalEngIssueField` in the
// dashboard patches Catch Up's lists and calls `patchMyTeamCohorts` with the same arguments, so one patch updates both views.
// Each mounted cohort (`useMyTeamTasks`) registers its own patcher; the module holds no data.
const patchers = new Set();

export function registerMyTeamCohortPatcher(patcher) {
    patchers.add(patcher);
    return () => patchers.delete(patcher);
}

export function patchMyTeamCohorts(issueKey, fieldName, fieldValue, expected, phase) {
    patchers.forEach((patcher) => patcher(issueKey, fieldName, fieldValue, expected, phase));
}

// One held cohort payload patched in place of a reload: the same field update Catch Up's lists receive. A numeric `expected`
// (a My Team Story Points rollback) applies only where the optimistic value still shows, so a newer read is never overwritten.
export const patchCohortPayload = (payload, issueKey, fieldName, fieldValue, expected) => {
    if (!payload || !Array.isArray(payload.issues)) return payload;
    const numeric = typeof expected === 'number';
    const target = String(issueKey || '').trim().toUpperCase();
    if (numeric && payload.issues.some((issue) => String(issue?.key || '').trim().toUpperCase() === target && issue?.fields?.[fieldName] !== expected)) return payload;
    const issues = applyLocalIssueFieldUpdate(payload.issues, issueKey, fieldName, fieldValue, numeric ? undefined : expected);
    return issues === payload.issues ? payload : { ...payload, issues };
};

// An acknowledgement or error for another fence (spec section 7) is never applied to the current My Team row: it marks that
// scope's cohort stale, so its next read bypasses the server cache (`refresh=true`); a mounted cohort of that scope re-reads
// at once. Keyed by Department, Sprint id and Team (a generation only separates fences, not cohorts).
const staleScopes = new Set();
const staleListeners = new Set();

export const cohortScopeKey = (group, sprintId, teamId) => JSON.stringify([String(group ?? ''), String(sprintId ?? ''), String(teamId ?? '')]);

export function markMyTeamCohortStale(scope) {
    if (!scope) return;
    const key = cohortScopeKey(scope.group, scope.sprintId, scope.teamId);
    staleScopes.add(key);
    staleListeners.forEach((listener) => listener(key));
}

export function registerMyTeamCohortStaleListener(listener) {
    staleListeners.add(listener);
    return () => staleListeners.delete(listener);
}

export const takeMyTeamCohortStale = (key) => staleScopes.delete(key);
