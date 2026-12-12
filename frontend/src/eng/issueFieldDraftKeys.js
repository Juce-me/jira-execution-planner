import { contextKey as configurationKey } from '../workStructure/configurationContext.js';

// #311 (spec section 7): the pure keys of a scoped (My Team) Story Points editor, shared by the field-edit controller and the
// hosts that render its drafts. No request, state or write lives here.
const scopeText = value => (value === null || value === undefined ? '' : String(value));
const normalizedIssueKey = value => String(value || '').trim().toUpperCase();

// The My Team draft key: principal, site, workspace, group, Sprint value, Team id, issue key, field. Two drafts in one Team
// and one issue in two Teams never collide, and another signed-in principal never reads this principal's draft.
export function myTeamDraftKey(scope, issueKey, field) {
    return JSON.stringify([scopeText(scope?.principal), scopeText(scope?.site), scopeText(scope?.workspace), scopeText(scope?.group),
        scopeText(scope?.sprintValue), scopeText(scope?.teamId), normalizedIssueKey(issueKey), String(field || '')]);
}

// The dispatch and acknowledgement fence: the draft scope plus the admitted Sprint id, the configuration and the generation.
// A switch away and back (A to B to A) admits a new generation, so an outcome for the old intent never matches it.
export function scopeFenceKey(scope) {
    if (!scope) return '';
    return JSON.stringify([scopeText(scope.principal), scopeText(scope.site), scopeText(scope.workspace), scopeText(scope.group),
        scopeText(scope.sprintValue), scopeText(scope.sprintId), scopeText(scope.teamId), configurationKey(scope.configuration),
        Number.isFinite(scope.generation) ? scope.generation : 0]);
}
