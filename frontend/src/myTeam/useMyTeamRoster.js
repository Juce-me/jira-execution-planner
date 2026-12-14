import * as React from 'react';
import { fetchMyTeamRoster } from '../api/myTeamApi.js';
import { isAuthenticationRequiredError } from '../api/authRequired.js';
import { duplicatePick } from './myTeamPeople.js';

// The My Team `roster` read (#311 Task 3, spec sections 5 and 12). It runs for the selected Team under the read gate and only
// after Task 2b's `teams` read has a payload for the same Department and Sprint value (a roster never searches: the candidate
// set belongs to `teams`). It re-reads when the Team, the duplicate pick or the `teams` payload changes, and sends
// `refresh=true` only after a forced `teams` read (the manual Refresh: `teams?refresh=true`, then `roster?refresh=true`).
// `candidates_unavailable` re-reads `teams` once for the scope and then `roster`; a second one shows Retry. A duplicate pick is
// session-only (kept here, above the mounted view) and sent as `ticket=`; a 400 for it clears the pick and re-reads `teams`.
// A failed read keeps the held roster of the same scope and pick ("Last updated"); a late reply for another scope is discarded.
// A failed read for a new pick shows no previous ticket's roster, only the error and the candidates to pick again.
// A 503 `my_team_context_unsupported` hands over to the `teams` hold (the page-level sign-in state; nothing further is read).
const CONTEXT_UNSUPPORTED = 'my_team_context_unsupported';
const FAILED_STATUSES = new Set(['unavailable', 'candidates_unavailable']);
const SKIPPED_ROW_STATES = new Set(['incomplete', 'unresolved_name']);
const SKIPPED_CAPACITY = new Set(['not_configured', 'capacity_unavailable', 'failed']);
const IDLE = { key: '', scopeKey: '', status: 'idle', payload: null, error: null, updatedAt: null, candidates: null };

async function readBody(response) {
    try { return await response.json(); } catch { return null; }
}

export function useMyTeamRoster({ backendUrl, enabled, groupId, sprintValue, teamId, teams }) {
    const row = React.useMemo(() => (teams.payload?.teams || []).find((team) => String(team?.catalogTeamId ?? '') === String(teamId ?? '')) || null, [teams.payload, teamId]);
    // Nothing to read when the ticket data cannot exist: the page states already say why (capacity project, search incomplete).
    const skipped = !row ? 'no_row' : SKIPPED_CAPACITY.has(teams.capacityState) ? 'capacity' : SKIPPED_ROW_STATES.has(row.state) ? row.state : null;
    const scopeKey = enabled && teamId && teams.status === 'ready' && teams.payload && !skipped ? JSON.stringify([groupId, sprintValue, String(teamId)]) : '';
    const [picks, setPicks] = React.useState({});
    const pick = scopeKey ? picks[scopeKey] || null : null;
    // The held state belongs to one scope and one pick, so a shown roster always matches the shown ticket key.
    const stateKey = scopeKey ? `${scopeKey}|${pick || ''}` : '';
    const [state, setState] = React.useState(IDLE);
    const requestRef = React.useRef(0);
    const lastPayloadRef = React.useRef(null);
    const recoveredRef = React.useRef('');
    // The scope waiting for a `teams` re-read it asked for: no roster read runs for it until that read settles.
    const awaitingTeamsRef = React.useRef(null);
    const lastRunKeyRef = React.useRef('');
    const awaitTeams = (scope) => {
        awaitingTeamsRef.current = { scopeKey: scope.scopeKey, settledAt: scope.teamsSettledAt };
        scope.teamsRetry?.();
    };
    const scopeRef = React.useRef({});
    scopeRef.current = { scopeKey, stateKey, groupId, sprintValue, teamId, pick, backendUrl, teamsRetry: teams.retry, teamsHold: teams.hold, teamsSettledAt: teams.settledAt };

    const run = React.useCallback(async ({ refresh = false } = {}) => {
        const scope = scopeRef.current;
        if (!scope.scopeKey) return;
        const id = ++requestRef.current;
        const current = () => requestRef.current === id;
        // Candidates known for the scope (another pick's payload) stay available so the pick can be changed after a failure.
        const carried = (previous) => (previous.scopeKey === scope.scopeKey ? previous.payload?.candidates || previous.candidates || null : null);
        setState((previous) => (previous.key === scope.stateKey ? { ...previous, status: previous.payload ? previous.status : 'loading', error: previous.payload ? previous.error : null }
            : { ...IDLE, key: scope.stateKey, scopeKey: scope.scopeKey, status: 'loading', candidates: carried(previous) }));
        const fail = (error) => setState((previous) => (previous.key === scope.stateKey && previous.payload
            ? { ...previous, status: 'ready', error, stale: true }
            : { ...IDLE, key: scope.stateKey, scopeKey: scope.scopeKey, status: 'error', error, candidates: carried(previous) }));
        try {
            const response = await fetchMyTeamRoster(scope.backendUrl, { groupId: scope.groupId, sprintValue: scope.sprintValue, teamId: scope.teamId, ticket: scope.pick, refresh });
            const body = await readBody(response);
            if (!current()) return;
            if (response.ok && body?.rosterStatus === 'candidates_unavailable') {
                // Re-read `teams` once for this scope (the cold build is its job); the new payload re-runs this read.
                if (recoveredRef.current !== scope.scopeKey) {
                    recoveredRef.current = scope.scopeKey;
                    awaitTeams(scope);
                    return;
                }
                fail({ code: 'candidates_unavailable', status: 200 });
                return;
            }
            if (response.ok && body && typeof body.rosterStatus === 'string' && !FAILED_STATUSES.has(body.rosterStatus)) {
                recoveredRef.current = '';
                setState({ ...IDLE, key: scope.stateKey, scopeKey: scope.scopeKey, status: 'ready', payload: body, stale: false, updatedAt: Date.now() });
                return body;
            }
            if (response.status === 400 && scope.pick) {
                // The pick is no longer a candidate (after a refresh): clear it, show the duplicate state again, re-read `teams`.
                setPicks((previous) => { const next = { ...previous }; delete next[scope.scopeKey]; return next; });
                setState({ ...IDLE, key: `${scope.scopeKey}|`, scopeKey: scope.scopeKey, status: 'loading' });
                awaitTeams(scope);
                return;
            }
            if (response.status === 503 && body?.error === CONTEXT_UNSUPPORTED) {
                // Non-retryable: the page-level state takes over and no My Team read runs again for this scope and session.
                setState(IDLE);
                scope.teamsHold?.();
                return;
            }
            const retryAfter = response.status === 429 ? response.headers?.get?.('Retry-After') ?? null : null;
            fail({
                code: body?.error || (response.ok ? 'unavailable' : `http_${response.status}`), status: response.status,
                retryAfterSeconds: /^\d+$/.test(String(retryAfter ?? '')) ? Number(retryAfter) : null,
            });
        } catch (error) {
            if (isAuthenticationRequiredError(error)) throw error;
            if (!current()) return;
            fail({ code: 'network', status: 0 });
        }
    }, []);

    React.useEffect(() => {
        // A `teams` payload that arrives while no roster can be read (no Team, a skipped row) is consumed here, so its forced
        // flag never turns a later ordinary Team pick into `refresh=true`.
        if (!scopeKey) { if (teams.payload) lastPayloadRef.current = teams.payload; return; }
        const payload = teams.payload;
        const fresh = payload !== lastPayloadRef.current;
        const runKey = `${scopeKey}|${pick || ''}`;
        const awaiting = awaitingTeamsRef.current?.scopeKey === scopeKey ? awaitingTeamsRef.current : null;
        const awaitedSettled = Boolean(awaiting) && awaiting.settledAt !== teams.settledAt;
        if (awaiting && !fresh && !awaitedSettled) return; // still waiting for the `teams` re-read it asked for
        // A `teams` read that settled without a new payload (a failed refresh keeps the held one) re-reads nothing.
        if (!awaiting && !fresh && lastRunKeyRef.current === runKey) return;
        awaitingTeamsRef.current = null;
        lastRunKeyRef.current = runKey;
        const forced = fresh && Boolean(teams.payloadForced);
        lastPayloadRef.current = payload;
        run({ refresh: forced }).catch(() => {});
    }, [scopeKey, pick, teams.payload, teams.settledAt, run]);

    // A forced read (never the server cache) for the Jira capacity write's read-back; resolves to the applied body or nothing.
    const refresh = React.useCallback(() => run({ refresh: true }).catch(() => null), [run]);
        const retry = React.useCallback(() => {
        const scope = scopeRef.current;
        if (!scope.scopeKey) return;
        // A second `candidates_unavailable` retries through `teams` (the roster never searches); anything else re-reads roster.
        if (state.error?.code === 'candidates_unavailable') awaitTeams(scope);
        else run().catch(() => {});
    }, [run, state.error]);

    const heldScope = state.scopeKey;
    const heldCandidates = state.payload?.candidates || state.candidates || null;
    const choose = React.useCallback((ticketKey) => {
        const scope = scopeRef.current;
        if (!scope.scopeKey) return;
        const candidates = heldScope === scope.scopeKey ? heldCandidates : null;
        const chosen = duplicatePick(candidates, ticketKey);
        if (chosen) setPicks((previous) => ({ ...previous, [scope.scopeKey]: chosen }));
    }, [heldScope, heldCandidates]);

    const view = stateKey && state.key === stateKey ? state : null;
    return {
        status: !scopeKey ? 'idle' : (view ? view.status : 'loading'),
        skipped: enabled && teamId && teams.status === 'ready' ? skipped : null,
        rowState: row?.state || null,
        payload: view?.payload || null,
        error: view?.error || null,
        stale: Boolean(view?.stale),
        updatedAt: view?.updatedAt || null,
        pick,
        candidates: view ? view.payload?.candidates || view.candidates || null : null,
        retry,
        refresh,
        choose,
    };
}
