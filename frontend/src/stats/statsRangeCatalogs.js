// Statistics range pickers in a promoted workspace (plan Step 2, option A): the other configurations' Sprint catalogs,
// read only when a range view opens, each with its own configuration context and validated like the viewed catalog.

import { validateSiblingSprintCatalog } from '../dashboardRuntime.js';
import { buildConfigurationContext } from '../workStructure/configurationContext.js';

// One catalog context per configuration other than the viewed one; null when it has none usable (that catalog is then
// unavailable, never guessed). Before promotion (no viewed context) there is nothing to add.
export function rangeSiblingSources(summaries, currentContext) {
    if (!currentContext) return [];
    return (Array.isArray(summaries) ? summaries : [])
        .filter(summary => summary?.id && String(summary.id) !== String(currentContext.id))
        .map(summary => buildConfigurationContext(summary, summary.fromQuarter || summary.throughQuarter));
}

const abortError = () => Object.assign(new Error('Range catalog read was aborted.'), { name: 'AbortError' });

// Reads every source once (never a forced refresh) and returns [{ context, status, sprints }], status ready | pending |
// unavailable. An abort or an expired sign-in is thrown, never reported as a status.
export async function readRangeSiblingCatalogs({ sources, read, browserContextId, signal }) {
    if (signal?.aborted) throw abortError();
    const results = await Promise.all((sources || []).map(async (context) => {
        if (!context) return { context, status: 'unavailable' };
        try {
            const response = await read(context, { signal });
            const body = await response.json().catch(() => null);
            if (signal?.aborted) throw abortError();
            return { context, ...validateSiblingSprintCatalog({ httpStatus: response.status, ...(body || {}) }, { context, browserContextId }) };
        } catch (error) {
            if (signal?.aborted || error?.name === 'AbortError' || error?.name === 'AuthenticationRequiredError') throw error;
            return { context, status: 'unavailable' };
        }
    }));
    if (signal?.aborted) throw abortError();
    return results;
}
