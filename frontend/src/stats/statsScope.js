// Pure labels for the work-configuration scope a statistics view answers for. No view claims that Story
// Points of different configurations are equivalent; each names its own quarter, model and role words.

import { canonicalQuarter, configurationForQuarter, quarterFromSprintName, quarterInRange } from '../workStructure/configurationContext.js';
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

// Department key lists (Excluded and Ad Hoc capacity) are checked in one lookup: the normalized, deduplicated and
// sorted union, in sequential batches of at most 100 keys (the capacity-issues route limit).
export const CAPACITY_KEY_BATCH_SIZE = 100;
export function capacityKeyBatches(...lists) {
    const keys = [...new Set(lists.flatMap(list => [...(list || [])]).map(key => String(key || '').trim().toUpperCase()).filter(Boolean))].sort();
    const batches = [];
    for (let index = 0; index < keys.length; index += CAPACITY_KEY_BATCH_SIZE) batches.push(keys.slice(index, index + CAPACITY_KEY_BATCH_SIZE));
    return batches;
}

// Whether one key list can match a configuration's parent role (planning_work `parent_term`): by type id when the parent
// type is captured (DELIVERY, configured Legacy), by the Epic name only in Legacy compatibility. Only a nonempty, fully
// checked list with no match "does not apply"; an omitted key, a missing type field, a failed lookup (null) or no
// role capture is "unchecked".
export function keyListApplicability(keys, typesByKey, roleTypes) {
    const list = [...(keys || [])].map(key => String(key || '').trim().toUpperCase()).filter(Boolean);
    if (!list.length) return 'empty';
    const parent = roleTypes?.parent;
    const byId = parent?.id != null && String(parent.id) !== '';
    const byName = !byId && String(parent?.name || '').trim() !== '';
    if (!typesByKey || (!byId && !byName)) return 'unchecked';
    let unknown = false;
    for (const key of list) {
        const issueType = typesByKey[key];
        const value = byId ? issueType?.id : issueType?.name;
        if (value == null || String(value) === '') { unknown = true; continue; }
        if (byId ? String(value) === String(parent.id) : String(value).trim().toLowerCase() === String(parent.name).trim().toLowerCase()) return 'applies';
    }
    return unknown ? 'unchecked' : 'does_not_apply';
}

// The statement for a list that does not apply to, or could not be checked against, one configuration of the range.
// Both lists are edited in Settings → Departments today, by every signed-in user.
const CAPACITY_LISTS = {
    excluded: { label: 'Excluded capacity', effect: 'nothing is excluded in its Sprints', action: 'To exclude its work' },
    adHoc: { label: 'Ad Hoc capacity', effect: 'nothing counts as Ad Hoc in its Sprints', action: 'To count its Ad Hoc work' },
};
export function capacityKeyNote({ state, list, summary }) {
    const copy = CAPACITY_LISTS[list];
    const name = String(summary?.name || '').trim() || 'this configuration';
    if (!copy || (state !== 'does_not_apply' && state !== 'unchecked')) return null;
    if (state === 'unchecked') return `The ${copy.label} keys could not be checked against ${name}. Use "Refresh tasks and sprints from Jira" in the header to check again.`;
    const parent = resolveEntityNames(summary?.model || null, summary?.roleTypes ?? null, null, summary?.digest ?? null).parent;
    const article = /^[aeiou]/i.test(parent) ? 'an' : 'a';
    return `No ${copy.label} key is ${article} ${parent} in ${name}, so ${copy.effect}. ${copy.action}, add ${parent} keys in Settings → Departments → ${copy.label}.`;
}

// Null Story Points display as 0 SP; the missing information is reported next to it, never discarded.
export function displayStoryPoints(value) {
    const missing = value === null || value === undefined;
    return { text: `${missing ? 0 : value} SP`, missing };
}

// Range picker Sprints (plan Step 2, option A): the viewed catalog plus each validated sibling catalog, one row per id,
// the viewed row winning. Without sibling rows the viewed array is returned as is.
export function mergeRangeSprintOptions(viewed, siblingLists) {
    const base = Array.isArray(viewed) ? viewed : [];
    const extra = (Array.isArray(siblingLists) ? siblingLists : []).flatMap(list => (Array.isArray(list) ? list : []));
    if (!extra.length) return base;
    const seen = new Set(base.map(item => String(item?.id)));
    const added = extra.filter((item) => {
        const id = String(item?.id);
        if (item?.id == null || seen.has(id)) return false;
        seen.add(id);
        return true;
    });
    return added.length ? [...base, ...added] : base;
}

// The configuration owning a Sprint by its quarter name (`configurationForQuarter`); null for a non-canonical name.
export const sprintOwner = (sprint, summaries) => configurationForQuarter(summaries || [], quarterFromSprintName(sprint?.name));

// Range Sprints (chronological) grouped into consecutive runs of one owner: [{ summary, sprintIds, firstName, lastName }].
export function rangeEraSegments(rangeSprints, summaries) {
    const segments = [];
    (Array.isArray(rangeSprints) ? rangeSprints : []).forEach((sprint) => {
        const summary = sprintOwner(sprint, summaries);
        const last = segments[segments.length - 1];
        const name = String(sprint?.name ?? sprint?.id ?? '');
        if (last && (last.summary?.id ?? null) === (summary?.id ?? null)) {
            last.sprintIds.push(String(sprint?.id));
            last.lastName = name;
        } else {
            segments.push({ summary, sprintIds: [String(sprint?.id)], firstName: name, lastName: name });
        }
    });
    return segments;
}

const crossing = segments => Array.isArray(segments) && segments.length > 1 && segments.every(segment => segment.summary);
const segmentNames = segment => resolveEntityNames(segment.summary.model || null, segment.summary.roleTypes ?? null, null, segment.summary.digest ?? null);
const segmentLabel = segment => String(segment.summary?.name || '').trim() || 'this configuration';

// "2026Q4 · Legacy → 2027Q2 · DELIVERY" for a range crossing configurations; null otherwise.
export function rangeEraLabel(segments) {
    if (!crossing(segments)) return null;
    const first = segments[0];
    const last = segments[segments.length - 1];
    return `${first.lastName} · ${segmentLabel(first)} → ${last.lastName} · ${segmentLabel(last)}`;
}

// One sentence naming where each configuration's Sprints start and end, and that points are summed as recorded.
export function rangeBoundaryNote(segments) {
    if (!crossing(segments)) return null;
    const parts = segments.map((segment, index) => {
        const where = index === 0 ? `${segment.lastName} and earlier`
            : index === segments.length - 1 ? `${segment.firstName} and later`
                : `${segment.firstName} to ${segment.lastName}`;
        return `${where}: ${segmentLabel(segment)}, ${segmentNames(segment).childPlural}`;
    });
    return `${parts.join(' · ')}. Points are summed as recorded.`;
}

// The role words of a single-owner range (EntityNames), independent of the header quarter; null when crossing or ownerless.
export function rangeRoleWords(segments) {
    if (!Array.isArray(segments) || segments.length !== 1 || !segments[0].summary) return null;
    return segmentNames(segments[0]);
}

// The parent word controls use for a range: the owner's plural, both for a crossing range ("Epics / Initiatives"), else null.
export function rangeParentPlural(segments) {
    if (crossing(segments)) return [...new Set(segments.map(segment => segmentNames(segment).parentPlural))].join(' / ');
    return rangeRoleWords(segments)?.parentPlural || null;
}

// Range role labels in the `roleLabels` shape: the owner's words for one era, each word joined for a crossing range
// ("Epics / Initiatives"), null without an owner (the caller keeps the header's words).
export function rangeRoleLabels(segments) {
    if (crossing(segments)) {
        const words = segments.map(segment => roleLabels(segmentNames(segment)));
        const join = key => [...new Set(words.map(word => word[key]))].join(' / ');
        return { parent: join('parent'), parents: join('parents'), child: join('child'), children: join('children') };
    }
    const single = rangeRoleWords(segments);
    return single ? roleLabels(single) : null;
}

// What a range view says about its range (plan Task 10): the era label and boundary note of a crossing range, the owner of a
// single-era range and whether it is the viewed configuration, the range role labels, and the first Sprint after a boundary.
export function describeRangeEra(segments, viewedId) {
    if (!Array.isArray(segments) || !segments.length || segments.some(segment => !segment.summary)) return null;
    const first = segments[0];
    const last = segments[segments.length - 1];
    return {
        crossing: crossing(segments),
        label: rangeEraLabel(segments),
        note: rangeBoundaryNote(segments),
        words: rangeRoleLabels(segments),
        viewed: segments.length === 1 && String(first.summary.id) === String(viewedId ?? ''),
        ownerLabel: segments.length === 1 ? segmentLabel(first) : null,
        firstName: first.firstName,
        lastName: last.lastName,
        boundarySprintId: segments.length > 1 ? segments[1].sprintIds[0] : null,
    };
}
