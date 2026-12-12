import * as React from 'react';
import { fetchMyTeamTeams } from '../api/myTeamApi.js';
import { isAuthenticationRequiredError } from '../api/authRequired.js';

// The My Team `teams` read (#311, spec sections 4 and 12). It runs only while the read gate is open (`enabled`), reads
// once per (Department, Sprint value) scope, sends `refresh=true` only for an explicit Refresh (`read.bypass` with a new
// nonce), and discards a reply that arrives for another scope. The non-retryable 503 `my_team_context_unsupported` is held:
// no manual, automatic or Retry read runs again until the scope or the session (`sessionKey`) changes. A gate that closes and
// reopens on the same scope within one entry into My Team (`entry`, e.g. a Sprint catalog reload) sends no second read; a new
// entry reads once, and a Refresh asked while the gate was closed reads when it reopens. The freshness reader returns `{status, retryAfter?}` and passes the job's `signal`.
const CONTEXT_UNSUPPORTED = 'my_team_context_unsupported';
const IDLE = { scopeKey: '', status: 'idle', payload: null, error: null };
// Each settled read gets a new sequence number (`settledAt`), so the roster (Task 3) can tell a settled re-read with a held payload.
let settleSequence = 0;

async function readBody(response) {
    try { return await response.json(); } catch { return null; }
}

export function useMyTeamTeams({ backendUrl, enabled, groupId, sprintValue, sessionKey, entry = 0, read, freshnessRef }) {
    const scopeKey = enabled ? JSON.stringify([groupId, sprintValue]) : '';
    const [state, setState] = React.useState(IDLE);
    const requestRef = React.useRef(0);
    const heldRef = React.useRef('');
    const lastNonceRef = React.useRef(read.nonce);
    const issuedRef = React.useRef('');
    const scopeRef = React.useRef({ scopeKey, sessionKey, groupId, sprintValue, backendUrl });
    scopeRef.current = { scopeKey, sessionKey, groupId, sprintValue, backendUrl };

    // Resolves to the freshness outcome `{status}`: 'ok', 'failed', 'rate_limited' (with Retry-After), 'denied' (held), or
    // 'ignored' (gate closed or superseded).
    const run = React.useCallback(async ({ bypass = false, signal } = {}) => {
        const scope = scopeRef.current;
        if (!scope.scopeKey) return { status: 'ignored' };
        if (heldRef.current === `${scope.scopeKey}|${scope.sessionKey}`) return { status: 'denied' };
        const id = ++requestRef.current;
        const current = () => requestRef.current === id;
        setState((previous) => (previous.scopeKey === scope.scopeKey ? { ...previous, status: previous.payload ? previous.status : 'loading' } : { scopeKey: scope.scopeKey, status: 'loading', payload: null, error: null }));
        try {
            const response = await fetchMyTeamTeams(scope.backendUrl, { groupId: scope.groupId, sprintValue: scope.sprintValue, refresh: bypass, signal });
            const body = await readBody(response);
            if (!current()) return { status: 'ignored' };
            settleSequence += 1;
            const settledAt = settleSequence;
            if (response.ok && body && Array.isArray(body.teams)) {
                setState({ scopeKey: scope.scopeKey, status: 'ready', payload: body, error: null, forced: bypass, settledAt, loadedAt: settledAt });
                return { status: 'ok' };
            }
            if (response.status === 503 && body?.error === CONTEXT_UNSUPPORTED) {
                heldRef.current = `${scope.scopeKey}|${scope.sessionKey}`;
                setState({ scopeKey: scope.scopeKey, status: 'context_unsupported', payload: null, error: null });
                return { status: 'denied' };
            }
            const retryAfter = response.status === 429 ? response.headers?.get?.('Retry-After') ?? null : null;
            const error = { code: body?.error || `http_${response.status}`, status: response.status, retryAfterSeconds: /^\d+$/.test(String(retryAfter ?? '')) ? Number(retryAfter) : null };
            // A failed refresh keeps the held payload (spec: background refreshes never drop loaded content).
            setState((previous) => (previous.scopeKey === scope.scopeKey && previous.payload ? { ...previous, settledAt } : { scopeKey: scope.scopeKey, status: 'error', payload: null, error }));
            return response.status === 429 ? { status: 'rate_limited', retryAfter } : { status: 'failed' };
        } catch (error) {
            if (isAuthenticationRequiredError(error)) throw error;
            if (!current()) return { status: 'ignored' };
            settleSequence += 1;
            const settledAt = settleSequence;
            setState((previous) => (previous.scopeKey === scope.scopeKey && previous.payload ? { ...previous, settledAt } : { scopeKey: scope.scopeKey, status: 'error', payload: null, error: { code: 'network', status: 0 } }));
            return { status: 'failed' };
        }
    }, []);

    React.useEffect(() => {
        if (!scopeKey) return;
        const fresh = read.nonce !== lastNonceRef.current;
        lastNonceRef.current = read.nonce;
        const issueKey = `${scopeKey}|${sessionKey}|${entry}`;
        if (!fresh && issuedRef.current === issueKey) return;
        issuedRef.current = issueKey;
        run({ bypass: fresh && Boolean(read.bypass) }).catch(() => {});
    }, [scopeKey, sessionKey, entry, read.nonce, run]);

    React.useEffect(() => {
        if (!freshnessRef) return undefined;
        freshnessRef.current.read = run;
        return () => { if (freshnessRef.current.read === run) freshnessRef.current.read = null; };
    }, [freshnessRef, run]);

    const retry = React.useCallback(() => { run({ bypass: false }).catch(() => {}); }, [run]);
    // Task 7: Join's Recheck and its post-write re-read send `teams?refresh=true`; the roster then re-reads with `refresh=true`.
    const recheck = React.useCallback(() => run({ bypass: true }), [run]);
    // Task 3: a `roster` 503 `my_team_context_unsupported` holds the same page state as a `teams` one (spec section 12): no
    // further My Team read for this Department, Sprint value and session; an in-flight `teams` reply is discarded.
    const hold = React.useCallback(() => {
        const scope = scopeRef.current;
        if (!scope.scopeKey) return;
        requestRef.current += 1;
        heldRef.current = `${scope.scopeKey}|${scope.sessionKey}`;
        setState({ scopeKey: scope.scopeKey, status: 'context_unsupported', payload: null, error: null });
    }, []);

    const view = state.scopeKey === scopeKey ? state : null;
    const status = !scopeKey ? 'idle' : (view ? view.status : 'loading');
    const payload = view?.payload || null;
    return React.useMemo(() => {
        const names = {};
        const roleTeamIds = [];
        const joinVerdicts = {};
        (payload?.teams || []).forEach((team) => {
            const id = String(team?.catalogTeamId ?? '').trim();
            if (!id) return;
            if (team.nameResolved && typeof team.teamName === 'string' && team.teamName.trim()) names[id] = team.teamName.trim();
            if (team.role) roleTeamIds.push(id);
            joinVerdicts[id] = { eligible: Boolean(team.joinEligible), refusal: team.joinRefusal ?? null };
        });
        return {
            status,
            settled: status === 'ready' || status === 'error' || status === 'context_unsupported',
            payload,
            // Task 3: whether the held payload came from a forced (`refresh=true`) read, and the settle sequence of the last read.
            payloadForced: Boolean(view?.forced),
            settledAt: view?.settledAt || 0,
            // Task 4: the settle sequence of the read that produced the held payload (a failed re-read leaves it unchanged).
            payloadSettledAt: view?.loadedAt || 0,
            names,
            roleTeamIds,
            rolesComplete: Boolean(payload?.rolesComplete),
            rolesReason: payload?.rolesReason ?? null,
            sprintState: payload?.sprintState ?? null,
            sprintStateReason: payload?.sprintStateReason ?? null,
            capacityState: payload?.capacityState ?? null,
            capacityProjectVisible: payload ? payload.capacityProjectVisible !== false : true,
            joinVerdicts,
            error: status === 'error' ? (view?.error || null) : null,
            retry,
            recheck,
            hold,
        };
    }, [status, payload, view, retry, recheck, hold]);
}
