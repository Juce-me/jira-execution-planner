import * as React from 'react';
import { fetchCapacityIssues } from '../api/jiraCatalogApi.js';

const MAX_LOOKUP_KEYS = 100;
const JIRA_ISSUE_KEY = /^[A-Z][A-Z0-9_]*-[0-9]+$/;

export function useCapacityIssueDetails(backendUrl, department) {
    const keys = new Set([
        ...(department?.adHocCapacityEpics || []),
        ...(department?.excludedCapacityEpics || []),
    ]);
    const lookupKeys = [...keys].filter(key => key.length <= 64 && JIRA_ISSUE_KEY.test(key)).sort().join(',');
    const [details, setDetails] = React.useState(() => new Map());

    React.useEffect(() => {
        if (!lookupKeys) return;
        const missing = lookupKeys.split(',').filter(key => !details.has(key));
        if (!missing.length) return;
        const controller = new AbortController();
        async function load() {
            const next = new Map(details);
            try {
                for (let offset = 0; offset < missing.length; offset += MAX_LOOKUP_KEYS) {
                    const batch = missing.slice(offset, offset + MAX_LOOKUP_KEYS);
                    const { issues } = await fetchCapacityIssues(backendUrl, batch, controller.signal);
                    if (controller.signal.aborted) return;
                    const returned = new Map(issues.map(issue => [issue.key, issue]));
                    for (const key of batch) next.set(key, returned.get(key) || null);
                }
            } catch {
                // Saved keys stay visible and removable if Jira is unavailable.
            }
            if (!controller.signal.aborted && next.size > details.size) setDetails(next);
        }
        load();
        return () => controller.abort();
    }, [backendUrl, lookupKeys, details]);

    return details;
}
