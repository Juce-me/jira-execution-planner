import { useEffect, useMemo, useState } from 'react';
import { buildConfigurationContext, catalogContextKey, quarterFromSprintName } from './configurationContext.js';

const STATE_RANK = { active: 0, closed: 1, future: 2 };

// The configurations other than the viewed one, each with its own catalog context (id, revision, digest).
export function siblingCatalogs(summaries, currentContext) {
    const currentId = currentContext?.id || '';
    return (summaries || []).flatMap((summary) => {
        if (!summary?.id || summary.id === currentId) return [];
        const context = buildConfigurationContext(summary, summary.fromQuarter || summary.throughQuarter);
        return context ? [{ key: catalogContextKey(context), id: context.id, context }] : [];
    });
}

// Quarter -> best Sprint state ('active' > 'closed' > 'future') of one sibling's own rows. A body that is not a catalog
// answer is no observation (null), so it never stands in for an empty catalog.
export function siblingStatesFromBody(body, configurationId) {
    if (!Array.isArray(body?.sprints)) return null;
    const states = {};
    body.sprints.filter(row => row?.configurationId === configurationId).forEach((row) => {
        const quarter = quarterFromSprintName(row.name);
        const state = String(row.state || '').toLowerCase();
        if (quarter && (!(quarter in states) || (STATE_RANK[state] ?? 3) < (STATE_RANK[states[quarter]] ?? 3))) states[quarter] = state;
    });
    return states;
}

// Only observations of the siblings' current catalog identities count; an older revision's quarters are never shown.
export function visibleSiblingStates(observations, catalogs) {
    const merged = {};
    catalogs.forEach(({ key }) => {
        Object.entries(observations?.[key] || {}).forEach(([quarter, state]) => {
            if (!(quarter in merged) || (STATE_RANK[state] ?? 3) < (STATE_RANK[merged[quarter]] ?? 3)) merged[quarter] = state;
        });
    });
    return merged;
}

// A sibling's own catalog rows as My Team resolves a Sprint value against them (#311): `{id, name, state, configurationId}` only.
export function siblingRowsFromBody(body, configurationId) {
    if (!Array.isArray(body?.sprints)) return null;
    return body.sprints.filter(row => row?.configurationId === configurationId)
        .map(({ id, name, state }) => ({ id, name, state, configurationId }));
}

// Quarter -> Sprint state of the configurations other than the viewed one, so the dropdown marks every Sprint alike, plus
// the current siblings' own rows and whether every sibling has answered or failed (My Team resolves a Sprint value with them).
// Each answer replaces that catalog identity's observation; a failed read removes it, leaving that sibling unmarked.
export function useSiblingQuarterStates({ summaries, currentContext, read }) {
    const [observations, setObservations] = useState({});
    const [rowObservations, setRowObservations] = useState({});
    const catalogs = siblingCatalogs(summaries, currentContext);
    const key = catalogs.map(catalog => catalog.key).join('|');
    useEffect(() => {
        let cancelled = false;
        const keep = new Set(catalogs.map(catalog => catalog.key));
        const prune = previous => Object.fromEntries(Object.entries(previous).filter(([catalogKey]) => keep.has(catalogKey)));
        setObservations(prune);
        setRowObservations(prune);
        catalogs.forEach(async ({ key: catalogKey, id, context }) => {
            let states = null;
            let rows = null;
            try {
                const response = await read(context);
                const body = response?.ok === false ? null : await response.json();
                states = body === null ? null : siblingStatesFromBody(body, id);
                rows = body === null ? null : siblingRowsFromBody(body, id);
            } catch (error) { states = null; rows = null; }
            if (cancelled) return;
            setObservations((previous) => {
                const next = { ...previous };
                if (states) next[catalogKey] = states;
                else delete next[catalogKey];
                return next;
            });
            setRowObservations(previous => ({ ...previous, [catalogKey]: rows || [] }));
        });
        return () => { cancelled = true; };
    }, [key]);
    const states = useMemo(() => visibleSiblingStates(observations, catalogs), [observations, key]);
    const rows = useMemo(() => catalogs.flatMap(({ key: catalogKey }) => rowObservations[catalogKey] || []), [rowObservations, key]);
    const settled = catalogs.every(({ key: catalogKey }) => Object.hasOwn(rowObservations, catalogKey));
    return { states, rows, settled };
}
