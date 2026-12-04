import { buildFocusKeys } from '../issues/dependencyFocusUtils.js';

export const PLANNING_DETAILS_CATEGORIES = ['depends-on', 'dependents', 'blocked-by', 'blocks'];

export function planningRelatedKeys(dependencyData, issueKey, category) {
    if (!PLANNING_DETAILS_CATEGORIES.includes(category)) return [];
    return [...new Set(buildFocusKeys(dependencyData, issueKey, category))].filter(key => key && key !== issueKey);
}
