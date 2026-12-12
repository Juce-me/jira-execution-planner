import { revealShareViewFocus } from '../shareView/focusReveal.js';
import { activateStoryPointsInput } from '../eng/alertStoryNavigation.js';
import { trackEvent } from '../analytics/analytics.js';
import { bucketCount } from '../analytics/dashboardAnalytics.js';
import { clearFacetsForReveal } from './attentionItems.js';

// My Team attention actions that leave the list (#311 Task 5d-2, spec section 7). The Blocked and Missing Story Points hand-off
// opens Catch Up after clearing the facet filters only, to a truly neutral status (ruling R1: Teams, search, grouping and the
// burnout filter stay, so the saved multi-Team selection survives), then waits for the issue's card with the share-view focus
// reveal (a visible-time clock that outlasts a delayed Catch Up load, cancelled by deliberate input). The row offers this only
// for a Story Catch Up can show (the list decides up front and gives any other Story a plain Jira link), so nothing opens a
// window after the click; a revealed Missing Story Points card also focuses its Story Points input (the in-place editor in the
// My Team row is Task 6).
export function revealInCatchUp({
    issueKey, editStoryPoints = false, facetSetters, openCatchUp, reveal = revealShareViewFocus, activate = activateStoryPointsInput,
}) {
    clearFacetsForReveal(facetSetters);
    openCatchUp();
    const run = reveal({ kind: 'story', key: issueKey }, { mode: 'catch-up' });
    run.done.then((result) => { if (result === 'revealed' && editStoryPoints) activate(issueKey); });
    return run;
}

// Whether Catch Up can show a Team's Story after the facet-only clear (R1 keeps the saved Teams): the saved Teams selection
// must cover the Team, and when Catch Up has loaded this Sprint its loaded keys must hold the Story. Returns the Set the
// attention list takes as `catchUpIssueKeys` (an empty Set when the Teams leave the Team out: every Story opens in Jira) or
// null when Catch Up has not loaded this Sprint (it loads the same Department and Sprint on the switch).
export function catchUpIssueKeysFor({ selectedTeams = [], teamId = '', loadedKeys = null } = {}) {
    const teams = Array.isArray(selectedTeams) ? selectedTeams.map(String) : [];
    if (!teams.includes('all') && !teams.includes(String(teamId))) return new Set();
    return loadedKeys instanceof Set ? loadedKeys : null;
}

// The "Show N more" toggle's one analytics event (bucketed count only; no ids, keys or names).
export function trackAttentionShowMore(hiddenCount, track = trackEvent) {
    try {
        track('select_content', {
            content_type: 'my_team_attention', content_id: 'show_more', feature_name: 'my_team', source_surface: 'my_team',
            result_count_bucket: bucketCount(hiddenCount),
        });
    } catch { /* analytics is best-effort */ }
}
