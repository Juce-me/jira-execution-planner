import * as React from 'react';
import { STORY_READINESS_STATUS, storyReadinessScopeMatches } from '../eng/useStoryReadiness.js';
import { filterReadinessForTeam } from './attentionItems.js';

// My Team's held Department readiness snapshot (#311 Task 5, spec section 7 "held-copy contract"). `useStoryReadiness` drops
// its snapshot on disable, at every load start and on failure, so My Team keeps its own copy under the held key
// (authority, configuration, scopeKey) and re-filters it to the selected Team at render (a Team switch makes no request).
// The copy is served only while the current key equals the held key AND the replacement read is in flight or failed
// transiently (no response, 429 or 5xx). It is cleared on 401, 403, any other 4xx or non-retryable state, a removed or
// unresolved group, any key change and a false gate, and never restored by returning to an earlier key. Pure React state:
// no request, no storage.

// Authority part (Task 5a findings): the hook's `authRevision` (`authResumeStagedRevision`), the auth mode, the Jira site and
// the viewer's principal (the auth-resume and connection-recovery principals). Configuration part: the hook's
// `configRevision` (`${sharedConfigRevision}:${configRefreshNonce}`), the active group's own `configRevision` and its Team ids
// (order-free). `readinessRevisionsFor` folds every part into the two revisions the dashboard passes to `useStoryReadiness`, so
// any held-key change is also a hook revision change and forces a real re-read (the hook's reload timing is unchanged).
export function readinessRevisionsFor({ authority = {}, configuration = {} } = {}) {
    const part = value => String(value ?? '');
    const teamIds = [...new Set((configuration.teamIds || []).map(id => part(id).trim()).filter(Boolean))].sort();
    return {
        authRevision: JSON.stringify([part(authority.authRevision), part(authority.authMode), part(authority.jiraUrl), part(authority.principal)]),
        configRevision: JSON.stringify([part(configuration.configRevision), part(configuration.groupConfigRevision), teamIds]),
    };
}

// The held key (authority, configuration, scopeKey); an empty scope key (no readable scope) yields no key.
export function heldReadinessKey({ authority = {}, configuration = {}, scopeKey = '' } = {}) {
    if (!scopeKey) return '';
    const revisions = readinessRevisionsFor({ authority, configuration });
    return JSON.stringify([revisions.authRevision, revisions.configRevision, scopeKey]);
}

// Transient means the same authority may answer next time: no response (0), 429 or 5xx.
export const isTransientReadinessStatus = httpStatus => {
    const status = Number(httpStatus) || 0;
    return status === 0 || status === 429 || status >= 500;
};

const EMPTY = Object.freeze({ key: '', snapshot: null, updatedAt: null });

// Returns {state, snapshot, teamEntries, lastUpdated, held, refreshing, failed, error, canRetry, retry}. `state` is one of
// 'off' (gate false or group unresolved: nothing to show here; the gate owns the block text), 'idle' (the hook sent nothing
// for this scope, e.g. a quarter notice; never the unavailable text), 'loading' (no copy yet), 'ready' (fresh), 'held' (the
// held copy, with `refreshing` or `failed` and `lastUpdated`), 'access_denied' (403, with `error.recoveryUrl`) and
// 'unavailable' (any other failure with no copy to serve; `canRetry` follows the hook).
export function useHeldReadiness({
    readiness, gateOk = false, groupResolved = false, authority = {}, configuration = {}, teamId = null, now = Date.now,
} = {}) {
    const revisions = readinessRevisionsFor({ authority, configuration });
    const key = gateOk && groupResolved ? heldReadinessKey({ authority, configuration, scopeKey: readiness?.scopeKey || '' }) : '';
    const heldRef = React.useRef({ seenKey: null, reloaded: false, ...EMPTY });
    let held = heldRef.current;
    // A key change clears the copy before render; `reloaded` turns true once the hook is seen loading or failing under the key.
    if (held.seenKey !== key) held = { ...EMPTY, seenKey: key, reloaded: false };
    const clear = () => { held = { ...held, ...EMPTY }; };
    const status = readiness?.status;
    const error = readiness?.error || null;
    const readUnder = readiness?.readUnder || null;
    // A READY snapshot belongs to the current key when the hook recorded the current scope and revisions for it (the dashboard
    // passes `readinessRevisionsFor`), or when it was read after the hook was seen reloading under this key. Anything else is a
    // read from before the change: not served, and the hook's re-read (forced by the revisions) replaces it.
    const readForKey = Boolean(readUnder) && readUnder.scopeKey === readiness?.scopeKey
        && String(readUnder.authRevision) === revisions.authRevision && String(readUnder.configRevision) === revisions.configRevision;
    let state;
    if (!key) {
        clear();
        state = 'off';
    } else if (status === STORY_READINESS_STATUS.READY && readiness.snapshot && (readForKey || held.reloaded)
        && storyReadinessScopeMatches(readiness.snapshot, readiness.scope)) {
        if (held.snapshot !== readiness.snapshot) held = { ...held, key, snapshot: readiness.snapshot, updatedAt: now() };
        state = 'ready';
    } else if (status === STORY_READINESS_STATUS.READY) {
        state = held.snapshot ? 'held' : 'loading';
    } else if (status === STORY_READINESS_STATUS.LOADING) {
        held = { ...held, reloaded: true };
        state = held.snapshot ? 'held' : 'loading';
    } else if (status === STORY_READINESS_STATUS.UNAVAILABLE && isTransientReadinessStatus(error?.httpStatus)) {
        held = { ...held, reloaded: true };
        state = held.snapshot ? 'held' : 'unavailable';
    } else {
        clear();
        state = status === STORY_READINESS_STATUS.IDLE ? 'idle' : status === STORY_READINESS_STATUS.ACCESS_DENIED ? 'access_denied' : 'unavailable';
    }
    heldRef.current = held;
    const serving = state === 'ready' || state === 'held';
    const snapshot = serving ? held.snapshot : null;
    return {
        state,
        snapshot,
        teamEntries: filterReadinessForTeam(snapshot, teamId),
        lastUpdated: serving ? held.updatedAt : null,
        held: state === 'held',
        refreshing: state === 'held' && status !== STORY_READINESS_STATUS.UNAVAILABLE,
        failed: state === 'held' && status === STORY_READINESS_STATUS.UNAVAILABLE,
        error: state === 'ready' ? null : error,
        canRetry: Boolean(readiness?.canRetry),
        retry: readiness?.retry,
    };
}
