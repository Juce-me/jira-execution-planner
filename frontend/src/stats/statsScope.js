// Pure labels for the work-configuration scope a statistics view answers for. No view claims that Story
// Points of different configurations are equivalent; each names its own quarter, model and role words.

import { canonicalQuarter, quarterFromSprintName, quarterInRange } from '../workStructure/configurationContext.js';
import { WORK_MODEL_LEGACY, isCombinedWorkModel, resolveEntityNames } from '../eng/engWorkModel.js';

// Role words the grouping parent and its child carry, from EntityNames (a model string or null resolves to its defaults).
export function roleLabels(names) {
    const resolved = names && typeof names === 'object' ? names : resolveEntityNames(names);
    return { parent: resolved.parent, parents: resolved.parentPlural, child: resolved.child, children: resolved.childPlural };
}

// "2027Q1 · DELIVERY" style label for the selected quarter; null before promotion (nothing to name).
export function describeStatsScope(workContext, summaries) {
    if (!workContext) return null;
    const summary = (Array.isArray(summaries) ? summaries : []).find(item => item?.id === workContext.id) || null;
    const model = summary?.model || null;
    const name = String(summary?.name || '').trim();
    // Lead Times names a lineage's Legacy sources in the Legacy configuration's parent word, whichever quarter is viewed.
    const legacy = (Array.isArray(summaries) ? summaries : []).find(item => !isCombinedWorkModel(item?.model)) || null;
    const delivery = (Array.isArray(summaries) ? summaries : []).find(item => isCombinedWorkModel(item?.model)) || null;
    return {
        quarter: workContext.quarter,
        configurationName: name,
        model,
        roles: model ? roleLabels(resolveEntityNames(model, summary.roleTypes, null, summary.digest)) : null,
        // The configured parent type id links Lead Times to Jira in the new model; Legacy links by type name.
        parentTypeId: isCombinedWorkModel(model) ? summary?.roleTypes?.parent?.id ?? null : null,
        label: name ? `${workContext.quarter} · ${name}` : workContext.quarter,
        legacyParent: resolveEntityNames(WORK_MODEL_LEGACY, legacy?.roleTypes ?? null, null, legacy?.digest ?? null).parent,
        // Collapsed lineage rows are DELIVERY heads; the note names them in that configuration's words.
        deliveryRoles: delivery ? roleLabels(resolveEntityNames(delivery.model, delivery.roleTypes ?? null, null, delivery.digest ?? null)) : null,
    };
}

// Sprint periods whose source failed or is missing are "unavailable"; only a loaded period with no work is zero.
export function classifyPeriods(periods, loadedSprintIds, failedSprintIds) {
    const loaded = new Set((loadedSprintIds || []).map(String));
    const failed = new Set((failedSprintIds || []).map(String));
    return (periods || []).map((period) => {
        const id = String(period?.id ?? '');
        const state = failed.has(id) || !loaded.has(id) ? 'unavailable' : 'loaded';
        return { id, name: period?.name || id, quarter: quarterFromSprintName(period?.name), state };
    });
}

export const unavailablePeriodNames = classified => classified.filter(item => item.state === 'unavailable').map(item => item.name);

// Server-reported unavailable spans (`meta.unavailablePeriods`: configuration segments of a mixed-era range
// whose setup is incomplete) are kept apart from zero work. Each entry is `{startQuarter, endQuarter, configurationId, reason}`.
export function unavailablePeriodSpans(meta) {
    const raw = Array.isArray(meta?.unavailablePeriods) ? meta.unavailablePeriods : [];
    return raw.flatMap((item) => {
        const start = canonicalQuarter(item?.startQuarter);
        const end = canonicalQuarter(item?.endQuarter);
        if (!start || !end) return [];
        return [{ startQuarter: start, endQuarter: end, configurationId: String(item.configurationId || ''), reason: String(item.reason || ''), label: start === end ? start : `${start}\u2013${end}` }];
    });
}

// Whether a Sprint belongs to the viewed configuration, so selectors may be sent only for ids it answers for.
export function sprintInContext(sprint, context) {
    const quarter = quarterFromSprintName(sprint?.name);
    return Boolean(context && quarter && quarterInRange(quarter, context));
}

// The stamp one Sprint's source read carries: the viewed configuration with the Sprint's own exact catalog name as
// `quarter` (MRT034). Other-era Sprints and non-canonical names are sent unstamped (null); the server admits them by id.
export function sprintRequestContext(sprints, sprintId, context) {
    const sprint = (Array.isArray(sprints) ? sprints : []).find(item => String(item?.id) === String(sprintId));
    const name = sprint?.name;
    if (!sprintInContext(sprint, context) || canonicalQuarter(name) !== name) return null;
    return { ...context, quarter: name };
}

// One recovery sentence per failed Sprint source, by failure code and reader (plan Task 0.1 targets). The header
// Refresh comes first; an administrator gets the exact control path, anyone else the administrators to ask.
// Upstream text is never interpolated: an unmapped code reads as unknown.
const REFRESH = 'Use "Refresh tasks and sprints from Jira" in the header.';
const RETRY = 'Use "Refresh tasks and sprints from Jira" in the header to retry. If it keeps failing, contact support.';
export function sourceFailureSentence(reason, { canEditSettings = false, adminContacts = [] } = {}) {
    const names = (Array.isArray(adminContacts) ? adminContacts : []).filter(name => typeof name === 'string' && name.trim());
    const ask = names.length ? `ask an administrator (${names.join(', ')}) to` : 'ask your administrator to';
    const refreshValues = canEditSettings
        ? 'If it stays unavailable, use Settings → Admin → Project config → its configuration → Scope → "Refresh Sprint values".'
        : `If it stays unavailable, ${ask} refresh Sprint values for its configuration in Settings → Admin → Project config.`;
    switch (reason) {
    case 'sprint_catalog_mismatch': return `${REFRESH} ${refreshValues}`;
    case 'sprint_catalog_pending': return `Its Sprint list is still being prepared. ${REFRESH} ${refreshValues}`;
    case 'configuration_incomplete': return canEditSettings
        ? 'Its configuration is not set up. Finish its setup in Settings → Admin → Project config.'
        : `Its configuration is not set up; ${ask} finish its setup in Settings → Admin → Project config.`;
    case 'invalid_quarter': return 'It is not a quarter Sprint. Choose a range of quarter Sprints, such as 2026Q2 to 2026Q4.';
    case 'timeout': return 'The request timed out. Narrow the range, then use "Refresh tasks and sprints from Jira" in the header.';
    case 'config_storage_unavailable': return `Settings storage did not answer. ${RETRY}`;
    case 'jira_unavailable': return `Jira did not answer. ${RETRY}`;
    default: return `It failed for an unknown reason. ${RETRY}`;
    }
}

// Null Story Points display as 0 SP; the missing information is reported next to it, never discarded.
export function displayStoryPoints(value) {
    const missing = value === null || value === undefined;
    return { text: `${missing ? 0 : value} SP`, missing };
}
