import * as React from 'react';
import { fetchEngTasks } from '../api/engApi.js';
import { isAuthenticationRequiredError } from '../api/authRequired.js';
import { isCurrentContext, sprintContextKey } from './sprintContext.js';
import { createEstimateOverlay } from './estimateOverlay.js';
import { cohortScopeKey, patchCohortPayload, registerMyTeamCohortPatcher, registerMyTeamCohortStaleListener, takeMyTeamCohortStale } from './cohortPatch.js';

// The My Team Team cohort (#311 Task 4, spec section 7): one `tasks-with-team-name` read with `teamIds=[team]`, the admitted
// Sprint id, its value and the Department, through `fetchEngTasks` (`api_surface=eng_tasks`, `feature_name=my_team`, default
// purpose). It reads once per admitted context and again only for an explicit Refresh (`refresh=true`) or Retry. A failed
// re-read keeps the held cohort of the same context ("Last updated"); a late reply for another context is discarded.
const IDLE = { key: '', status: 'idle', payload: null, error: null, stale: false, updatedAt: null };
// Partial as `cohortCompleteness` reads it: capped, incomplete or without `meta`; only a held payload can be partial.
const isPartialCohort = (payload) => Boolean(payload) && !(payload.meta?.complete === true && payload.meta?.capped !== true);

// When an id-bound My Team read runs (shared by the cohort and the stored number): once per admitted key; again with
// `refresh` for an explicit Refresh (`read.nonce`, set after the Sprint catalog refresh); and again without bypass when a later
// ordinary `teams` read settles with a new payload (the idle return), never for the first `teams` settle it already followed.
export function useMyTeamReadTrigger({ key, read, teams, run, resetOnClose = false }) {
    const issuedRef = React.useRef({ key: '', nonce: read?.nonce ?? 0, settledAt: 0 });
    const nonce = read?.nonce ?? 0;
    // Only a later ordinary read that produced a new payload is an idle return; a failed re-read keeps the held payload.
    const settledAt = teams?.payloadSettledAt || 0;
    React.useEffect(() => {
        const issued = issuedRef.current;
        if (!key) {
            if (resetOnClose) issued.key = '';
            return;
        }
        const sameKey = issued.key === key;
        const forced = sameKey && issued.nonce !== nonce;
        const followed = sameKey && !forced && issued.settledAt && settledAt !== issued.settledAt && !teams?.payloadForced;
        issuedRef.current = { key, nonce, settledAt };
        if (sameKey && !forced && !followed) return;
        run(forced && Boolean(read?.bypass), Boolean(followed));
    }, [key, nonce, settledAt]);
}

export function useMyTeamTasks({ measurement, backendUrl, enabled, context, groupId, read, teams }) {
    const key = enabled && context?.sprintId && context?.teamId && groupId ? `${groupId}|${sprintContextKey(context)}` : '';
    const [state, setState] = React.useState(IDLE);
    const requestRef = React.useRef(0);
    const abortRef = React.useRef(null);
    const scopeRef = React.useRef({});
    scopeRef.current = { key, context, groupId, backendUrl };
    // One Story Points overlay per scope: a read that started before a write never shows the older number again.
    const overlayRef = React.useRef(null);
    if (!overlayRef.current || overlayRef.current.key !== key) overlayRef.current = { key, overlay: createEstimateOverlay() };

    const run = React.useCallback(async ({ refresh = false, timing } = {}) => {
        const scope = scopeRef.current;
        if (!scope.key) return;
        // A scope marked stale by a write acknowledged under another fence reads past the server cache once.
        if (takeMyTeamCohortStale(cohortScopeKey(scope.groupId, scope.context.sprintId, scope.context.teamId))) refresh = true;
        const id = ++requestRef.current;
        const overlay = overlayRef.current.overlay;
        const readSeq = overlay.nextSeq();
        abortRef.current?.abort();
        const controller = new AbortController();
        abortRef.current = controller;
        const current = () => requestRef.current === id && isCurrentContext(scope.context, scopeRef.current.context);
        setState((previous) => (previous.key === scope.key ? { ...previous, status: previous.payload ? previous.status : 'loading', refreshing: true } : { ...IDLE, key: scope.key, status: 'loading' }));
        const fail = (error) => setState((previous) => (previous.key === scope.key && previous.payload
            ? { ...previous, status: 'ready', refreshing: false, stale: true, error }
            : { ...IDLE, key: scope.key, status: 'error', error }));
        try {
            const response = await fetchEngTasks(scope.backendUrl, {
                sprint: scope.context.sprintId, sprintName: scope.context.sprintValue || '', groupId: scope.groupId, teamIds: [scope.context.teamId],
                refresh, signal: controller.signal, apiSurface: 'eng_tasks', featureName: 'my_team',
            });
            let body = null;
            try { body = await response.json(); } catch { body = null; }
            if (!current()) return;
            if (response.ok && body && Array.isArray(body.issues)) {
                setState({ ...IDLE, key: scope.key, status: 'ready', timing, payload: overlay.apply({ issues: body.issues, meta: body.meta || null }, readSeq), updatedAt: Date.now() });
                return;
            }
            fail({ code: body?.error || `http_${response.status}`, status: response.status });
        } catch (error) {
            if (isAuthenticationRequiredError(error)) throw error;
            if (error?.name === 'AbortError' || !current()) return;
            fail({ code: 'network', status: 0 });
        }
    }, []);

    useMyTeamReadTrigger({ key, read, teams, run: (refresh, followed) => run({ refresh, timing: followed ? null : measurement }).catch(() => {}) });

    React.useEffect(() => () => abortRef.current?.abort(), []);
    // A confirmed, optimistic or rolled-back field edit patches the held cohort like Catch Up's lists (one patch, both views).
    React.useEffect(() => registerMyTeamCohortPatcher((issueKey, fieldName, fieldValue, expected, phase) => {
        const { overlay } = overlayRef.current;
        if (fieldName === 'customfield_10004') {
            if (typeof expected === 'number') overlay.revert(issueKey, expected); else overlay.record(issueKey, fieldValue, { pending: phase === 'optimistic' });
        }
        setState((previous) => {
            const payload = patchCohortPayload(previous.payload, issueKey, fieldName, fieldValue, expected);
            return payload === previous.payload ? previous : { ...previous, payload };
        });
    }), []);

    React.useEffect(() => registerMyTeamCohortStaleListener((staleKey) => {
        const scope = scopeRef.current;
        if (scope.key && staleKey === cohortScopeKey(scope.groupId, scope.context.sprintId, scope.context.teamId)) run().catch(() => {});
    }), []);

    const view = key && state.key === key ? state : null;
    return {
        status: !key ? 'idle' : (view ? view.status : 'loading'),
        timing: view?.timing,
        payload: view?.payload || null,
        error: view?.error || null,
        stale: Boolean(view?.stale),
        updatedAt: view?.updatedAt || null,
        // A partial cohort (capped or incomplete) is cached server-side like any other answer, so its Retry bypasses the
        // cache (`refresh=true`); a failed read is never cached, so its Retry is an ordinary read.
        retry: () => { run({ refresh: isPartialCohort(view?.payload) }).catch(() => {}); },
    };
}
