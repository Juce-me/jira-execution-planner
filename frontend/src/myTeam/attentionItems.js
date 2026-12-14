import { normalizeStatus, hasStoryPoints, isExcludedStatus, isBlockedAlertStatus } from '../eng/alertRules.js';
import { buildStoryRequirementId } from '../eng/alertEpicNavigation.js';
import { buildJiraCreateEpicUrl } from '../eng/jiraCreateLink.js';
import { resetEngFacetFilters } from '../eng/engTaskUtils.js';
import { getIssueSprintTokens, issueMatchesSelectedSprint } from '../backlogAlertSprintUtils.mjs';
import { getFuturePlanningNeedsStoriesReasonText } from '../futurePlanningNeedsStories.mjs';
import { WORK_MODEL_RND_2027, resolveEntityNames } from '../eng/engWorkModel.js';

// The My Team attention list, pure layer (#311 Task 5, spec section 7). Four categories over the admitted Team cohort, the
// held Department readiness snapshot and the capacity verdict; no request, no React. Missing Labels, Empty and Waiting are not
// built here (Catch Up only). Dismissal uses the existing lists unchanged: the issue-key list hides leaf rows in every
// category, the composite-id list hides Epics Required and Set team capacity rows.

export const ATTENTION_SOURCES = Object.freeze(['epics_required', 'set_team_capacity', 'blocked', 'missing_story_points']);
const DELIVERY_NAMES = resolveEntityNames(WORK_MODEL_RND_2027);
const text = value => String(value ?? '').trim();
const byKey = (a, b) => text(a).localeCompare(text(b), 'en', { numeric: true });
const browseUrl = (jiraUrl, key) => (text(jiraUrl) && key ? `${text(jiraUrl).replace(/\/+$/, '')}/browse/${key}` : '');

// Set team capacity's composite id (group, Sprint, Team), in the same encoding as the Epics Required id.
export function buildTeamCapacityAttentionId({ groupId, sprintId, teamId } = {}) {
    return ['team-capacity', groupId, sprintId, teamId].map(part => encodeURIComponent(text(part))).join('::');
}

// Ruling R1: the Blocked hand-off clears facet filters only, to a truly neutral status (null, so a hidden status option shows);
// it never calls the broad clearEngFilters (Teams, search, grouping and the burnout filter stay).
export function clearFacetsForReveal(setters) {
    resetEngFacetFilters({ ...setters, defaultEngStatusFilter: null });
}

// The Department readiness snapshot narrowed to one Team: one `{epic, team}` per Initiative whose `missingTeams` names the Team.
// A pure render-time filter (a Team switch re-filters the held snapshot with no request).
export function filterReadinessForTeam(snapshot, teamId) {
    const team = text(teamId);
    if (!team || !snapshot || snapshot.complete !== true || !Array.isArray(snapshot.epics)) return [];
    return snapshot.epics.flatMap((epic) => {
        const entry = (Array.isArray(epic?.missingTeams) ? epic.missingTeams : []).find(missing => text(missing?.id) === team);
        return entry && text(epic?.key) ? [{ epic, team: entry }] : [];
    });
}

const teamIdOf = issue => text(issue?.fields?.teamId ?? issue?.fields?.team?.id);
// The cohort is read for the admitted Sprint; an item that names its Sprint must name this one (one with no Sprint data stays).
const inSprint = (issue, scope) => !getIssueSprintTokens(issue).length
    || issueMatchesSelectedSprint(issue, { selectedSprint: scope.sprintId, selectedSprintName: scope.sprintName });
const cohortComplete = cohort => cohort?.meta?.complete === true && cohort?.meta?.capped !== true;

function epicsRequiredItems({ readiness, scope, names, jiraUrl, createTargetFor, dismissed }) {
    const readinessScope = readiness?.scope || {};
    if (text(readinessScope.groupId) !== text(scope.groupId) || text(readinessScope.sprintId) !== text(scope.sprintId)) return [];
    const heading = `Decide · ${names.childPlural} required`;
    return filterReadinessForTeam(readiness, scope.teamId).flatMap(({ epic, team }) => {
        const identity = buildStoryRequirementId({ groupId: scope.groupId, sprintId: scope.sprintId, epicKey: epic.key, teamId: team.id });
        if (dismissed.has(identity)) return [];
        const fallbackUrl = browseUrl(jiraUrl, epic.key);
        const target = createTargetFor?.(text(epic.projectKey)) || null;
        const url = target ? buildJiraCreateEpicUrl({
            jiraUrl, projectId: target.projectId, issueTypeId: target.issueTypeId,
            parent: { key: epic.key, id: epic.id, summary: epic.summary },
            team: { id: team.id, name: text(team.name) || scope.teamName }, sprint: { id: scope.sprintId, name: scope.sprintName },
            names: { parent: names.parent, child: names.child },
            reporterAccountId: text(scope.viewerAccountId), componentIds: target.componentIds || [],
        }) : '';
        return [{
            source: 'epics_required', heading, identity, key: epic.key, summary: text(epic.summary), priority: text(epic.priority?.name),
            assigneeAccountId: epic.assignee?.accountId || undefined,
            reasonLine: getFuturePlanningNeedsStoriesReasonText(text(team.reason), names),
            action: url ? { type: 'create_in_jira', url, fallbackUrl } : { type: 'open_initiative', url: fallbackUrl },
        }];
    });
}

function setTeamCapacityItem({ cohort, candidates, capacity, scope, dismissed }) {
    // Only a complete candidate set with exactly one readable blank ticket, a settled stored read with no effective number
    // (`myTeamCapacity` over the acknowledged document: any unknown read carries an `unavailableReason`) and a complete cohort.
    const tickets = Array.isArray(candidates?.tickets) ? candidates.tickets : null;
    if (candidates?.complete !== true || !tickets || tickets.length !== 1 || tickets[0]?.capacity !== null) return [];
    if (!capacity || capacity.value !== null || capacity.source !== null || capacity.unavailableReason !== null) return [];
    if (!cohortComplete(cohort)) return [];
    const identity = buildTeamCapacityAttentionId(scope);
    if (dismissed.has(identity)) return [];
    return [{
        source: 'set_team_capacity', heading: 'Decide · Set team capacity', identity,
        summary: `${text(scope.teamName) || 'This Team'} has no capacity for ${text(scope.sprintName) || 'this Sprint'}`,
        reasonLine: `${text(tickets[0].ticketKey)} has no capacity value`,
        action: { type: 'focus_capacity_editor', teamId: text(scope.teamId) },
    }];
}

function leafItems({ cohort, scope, jiraUrl, catchUpIssueKeys, dismissedKeys, holdKeys, savedKeys }) {
    if (!Array.isArray(cohort?.issues)) return { blocked: [], missing: [] };
    const blocked = [];
    const missing = [];
    cohort.issues.forEach((issue) => {
        const key = text(issue?.key);
        // A row holding an in-place Story Points draft, write or open editor keeps that editor until it settles (#311 Task 6,
        // spec section 7): an optimistic value, a refresh that shows Story Points, an excluded or Blocked status, or a dismissal
        // from Catch Up's shared namespace does not remove it while it is held in this Team and Sprint.
        // A row whose Story Points were just saved here stays listed (showing the new value) until the Team or Sprint changes, unless dismissed.
        const editing = holdKeys.has(key);
        const saved = savedKeys.has(key) && !dismissedKeys.has(key);
        const held = editing || saved;
        if (!key || (dismissedKeys.has(key) && !held) || !issue.fields) return;
        if (!teamIdOf(issue) || teamIdOf(issue) !== text(scope.teamId) || !inSprint(issue, scope)) return;
        const status = normalizeStatus(issue.fields.status?.name);
        if (isExcludedStatus(status) && !held) return;
        const isBlocked = isBlockedAlertStatus(status) && !editing;
        const missingPoints = !hasStoryPoints(issue) || editing || (saved && !isBlockedAlertStatus(status));
        if (!isBlocked && !missingPoints) return;
        const row = { key, identity: key, summary: text(issue.fields.summary), assigneeAccountId: issue.fields.assignee?.accountId || undefined };
        const url = browseUrl(jiraUrl, key);
        if (isBlocked) {
            const revealable = !(catchUpIssueKeys instanceof Set) || catchUpIssueKeys.has(key);
            blocked.push({
                source: 'blocked', heading: 'Coordinate · Blocked', ...row,
                ...(missingPoints ? { reasonLine: 'Also missing Story Points' } : {}),
                action: revealable ? { type: 'reveal_in_catch_up', issueKey: key, clear: 'facets', fallbackUrl: url } : { type: 'open_in_jira', url },
            });
            return;
        }
        missing.push({ source: 'missing_story_points', heading: 'Fill info · Missing Story Points', ...row, action: { type: 'edit_story_points', issueKey: key } });
    });
    return { blocked, missing };
}

// buildAttentionItems({cohort, readiness, candidates, capacity, sprintKind, structure, ...context}) -> AttentionItem[]
// AttentionItem = {source, heading, identity, key?, summary, assigneeAccountId?, reasonLine?, action}
// `readiness` is the (held) Department snapshot, passed only when the gate says Epics Required is available; `candidates` is
// `{complete, tickets: [{ticketKey, capacity}]}`; `capacity` is `myTeamCapacity(...)`. Context: `scope {groupId, sprintId,
// sprintName, teamId, teamName}`, `dismissedIssueKeys`, `dismissedCompositeIds`, `jiraUrl`, `createTargetFor(projectKey)` (from
// `useJiraCreateTargets`), `names` (EntityNames, DELIVERY by default) and `catchUpIssueKeys` (a Set when Catch Up's loaded
// scope is known; a Blocked issue outside it opens in Jira). Order: Epics Required, Set team capacity, Blocked, Missing Story
// Points, by key within a category; a leaf with several reasons is one row under its highest-precedence reason.
export function buildAttentionItems({
    cohort = null, readiness = null, candidates = null, capacity = null, sprintKind = null, structure = null,
    scope = {}, dismissedIssueKeys = [], dismissedCompositeIds = [], jiraUrl = '', createTargetFor = null,
    names = DELIVERY_NAMES, catchUpIssueKeys = null, holdKeys = null, savedKeys = null,
} = {}) {
    if (structure !== 'delivery' || (sprintKind !== 'current' && sprintKind !== 'future') || !text(scope.teamId)) return [];
    const dismissedKeys = new Set((dismissedIssueKeys || []).map(text));
    const dismissed = new Set((dismissedCompositeIds || []).map(String));
    const sortRows = rows => rows.sort((a, b) => byKey(a.key, b.key));
    const { blocked, missing } = leafItems({ cohort, scope, jiraUrl, catchUpIssueKeys, dismissedKeys, holdKeys: holdKeys instanceof Set ? holdKeys : new Set(), savedKeys: savedKeys instanceof Set ? savedKeys : new Set() });
    return [
        ...sortRows(epicsRequiredItems({ readiness, scope, names, jiraUrl, createTargetFor, dismissed })),
        ...setTeamCapacityItem({ cohort, candidates, capacity, scope, dismissed }),
        ...sortRows(blocked),
        ...sortRows(missing),
    ];
}
