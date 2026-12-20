import * as React from 'react';
import { fetchMyTeamWorklogs } from '../api/myTeamApi.js';
import { isAuthenticationRequiredError } from '../api/authRequired.js';
import { writeStampOf } from '../workStructure/configurationContext.js';
import { useMyTeamReadTrigger } from './useMyTeamTasks.js';
import { sprintContextKey } from './sprintContext.js';
import { validWorklogResponse } from './myTeamWorklogs.js';

const EMPTY = { key: '', status: 'unavailable', data: null };

function pause(ms, signal) {
    return new Promise(resolve => {
        const finish = () => {
            clearTimeout(timer);
            signal.removeEventListener('abort', finish);
            resolve();
        };
        const timer = setTimeout(finish, ms);
        signal.addEventListener('abort', finish, { once: true });
    });
}

// A confirmed roster can admit worklogs before assignment details arrive.
export function useMyTeamWorklogs({ measurement, enabled, backendUrl, context, phase, groupId, identity, workContext, teams, roster, cohort, read }) {
    const { ticketKey: ticket, viewerAccountId, rosterStatus, people } = roster.payload || {};
    const eligible = (people || []).filter(p => p.roles?.some(role => role === 'team_lead' || role === 'member')).map(p => p.accountId).sort();
    const allowed = enabled && context.sprintId && ticket && viewerAccountId
        && ['current', 'previous'].includes(phase) && ['ok', 'empty'].includes(rosterStatus);
    const teamKey = allowed ? JSON.stringify([identity, viewerAccountId, groupId, sprintContextKey(context), workContext?.digest]) : '';
    const key = teamKey ? JSON.stringify([teamKey, ticket, rosterStatus, eligible]) : '';
    const stale = roster.stale || teams.stale;
    const [state, setState] = React.useState(EMPTY);
    const [busy, setBusy] = React.useState(false);
    const [notice, setNotice] = React.useState(null);
    const [cooldown, setCooldown] = React.useState(null);
    const [uncertain, setUncertain] = React.useState({});
    const current = React.useRef(null);
    const pending = React.useRef(null);
    const reads = React.useRef(null);
    const confirmations = React.useRef(new Map());
    const warningKeys = React.useRef(new Map());
    const acknowledged = React.useRef(new Map());
    const scope = React.useMemo(() => ({
        key, teamKey, backendUrl, groupId, ticket, sprintValue: context.sprintValue, sprintId: context.sprintId,
        teamId: context.teamId, stamp: writeStampOf(workContext), viewerAccountId, identity,
    }), [key, backendUrl]);
    const view = key && !stale && state.key === key ? state : EMPTY;
    const verified = React.useMemo(() => new Map(view.data?.verifiedIssues.map(issue => [issue.key, issue.issueId])), [view.data]);
    const conflict = view.data && !cohort.stale && cohort.payload?.issues?.some(issue => issue.id && verified.get(issue.key) !== issue.id);
    const data = !conflict && Date.parse(view.data?.expiresAt) > Date.now() ? view.data : null;
    const rechecked = React.useRef(null);
    const observed = React.useRef(null);
    const resume = React.useRef(null);
    const cooling = key && cooldown?.key === key;
    const unknown = uncertain[teamKey];
    const ready = !unknown && view.status === 'ready' && !cohort.stale && Boolean(cohort.payload) && !cooling && Boolean(data?.writeContext);
    current.current = { scope, stale, ready, proof: data?.writeContext, status: view.status };

    React.useEffect(() => {
        if (!cooldown) return;
        const timer = setTimeout(() => setCooldown(null), cooldown.ms);
        return () => clearTimeout(timer);
    }, [cooldown]);
    React.useEffect(() => {
        confirmations.current.clear();
        warningKeys.current.clear();
        acknowledged.current.clear();
        setUncertain({});
        setNotice(null);
    }, [identity]);
    React.useEffect(() => {
        if (!key || stale) setState(EMPTY);
        return () => reads.current?.abort();
    }, [key, stale]);

    async function run(refresh, { exact = false, check = false, timing } = {}) {
        if (!key || current.current.scope !== scope || current.current.stale) return;
        if (cooling) {
            setState(previous => previous.key === key && previous.data ? { ...previous, status: 'stale' } : { ...EMPTY, key, status: 'error' });
            return;
        }
        reads.current?.abort();
        const controller = new AbortController();
        reads.current = controller;
        const active = () => !controller.signal.aborted && current.current.scope === scope;
        const saved = confirmations.current.get(teamKey);
        const receipts = saved?.ticket === ticket ? [saved.receipt] : [];
        const loading = { key, status: 'loading', data: null };
        if (!check) setState(previous => ({ ...loading, data: previous.key === key && !receipts.length ? previous.data : null }));
        const fail = (clear = false, message = '') => setState(previous => !clear && previous.key === key && previous.data
            ? { ...previous, status: 'stale', message } : { ...EMPTY, key, status: 'error', message });
        // An explicit Refresh starts a new exact scan rather than resuming a narrowed one.
        let continuation = !exact && resume.current?.scope === scope ? resume.current.token : null;
        if (continuation) refresh = false;
        let throttles = 0;
        try {
            while (active()) {
                const response = await fetchMyTeamWorklogs(backendUrl, { ...scope, refresh, exact, check, continuation }, { signal: controller.signal, receipts });
                exact = false;
                const body = await response.json().catch(() => null);
                if (!active()) return;
                if (check && (response.status === 429 || body?.scanState === 'admitting')) return;
                if (response.status === 429) {
                    const delay = Number(response.headers.get('Retry-After')) || Number(body?.retryAfterSeconds) || 8;
                    const ms = Math.max(1000, delay * 1000);
                    setCooldown({ key, ms });
                    if (++throttles > 3) return fail(body?.clearSnapshot === true);
                    setState(previous => ({ ...previous, data: body?.clearSnapshot === true ? null : previous.data,
                        message: 'Retrying after ' + new Date(Date.now() + ms).toLocaleTimeString() + '.' }));
                    await pause(ms, controller.signal);
                    continue;
                }
                if (!response.ok) {
                    if (response.status === 409 && rechecked.current !== scope) {
                        rechecked.current = scope;
                        observed.current = null;
                        setState(loading);
                        resume.current = null;
                        continuation = null;
                        refresh = false;
                        continue;
                    }
                    // The checkpoint survives a temporary upstream failure even when
                    // conflicting evidence invalidates the previously displayed snapshot.
                    if (![502, 503].includes(response.status)) resume.current = null;
                    if (body?.error === 'worklog_pending') return fail(true, 'Work saved. Retry to update totals.');
                    if (body?.error === 'roster_restricted') return fail(true, 'Request View voters and watchers access in Jira.');
                    return fail(body?.clearSnapshot === true || [400, 401, 403, 404, 409].includes(response.status)
                        || ['roster_unavailable', 'worklog_scope_unavailable', 'worklog_window_unavailable'].includes(body?.error));
                }
                if (body?.scanState === 'idle') {
                    // No authorized snapshot is left: show why, and leave the next scan to Refresh (T7).
                    setState({ ...EMPTY, key, status: 'error', message: 'Logged SP needs a refresh. Use Refresh to update it.' });
                    return;
                }
                if (body?.scanState === 'admitting') {
                    // Another tab of this viewer holds admission (T6): wait, then join its scan. Not a throttle.
                    await pause(Math.max(1000, (Number(body.retryAfterSeconds) || 1) * 1000), controller.signal);
                    continue;
                }
                // A carried snapshot may expire in transit. Its independent scan
                // still has a useful cursor and must continue without any values.
                if (['running', 'waiting'].includes(body?.scanState) && Date.parse(body.snapshot?.expiresAt) <= Date.now()) {
                    body.snapshot = null;
                }
                if (!validWorklogResponse(body, scope, eligible)) {
                    fail(true, 'Worklogs could not be verified. Refresh My Team.');
                    const mismatch = Array.isArray(body?.eligibleAccountIds)
                        && JSON.stringify(body.eligibleAccountIds.slice().sort()) !== JSON.stringify(eligible);
                    if (mismatch && rechecked.current !== scope) {
                        rechecked.current = scope;
                        roster.refresh();
                    }
                    return;
                }
                throttles = 0;
                const { scanGeneration, step, scanState, scopeDigest, snapshot } = body;
                const prior = observed.current;
                if (prior?.scope === scope && prior.scopeDigest === scopeDigest
                    && (prior.scanGeneration > scanGeneration || (prior.scanGeneration === scanGeneration
                        && (prior.step > step || (prior.scanState === 'complete' && scanState !== 'complete'))))) return fail();
                if (continuation && prior?.scopeDigest !== scopeDigest) return fail(true);
                observed.current = { scope, scanGeneration, step, scanState, scopeDigest };
                if (Array.isArray(body.uncertainIssueKeys)) {
                    const keys = [...new Set(body.uncertainIssueKeys.filter(value => typeof value === 'string' && value))].sort();
                    const warning = JSON.stringify(keys);
                    if (keys.length && acknowledged.current.get(teamKey) !== warning) {
                        warningKeys.current.set(teamKey, warning);
                        setUncertain(previous => previous[teamKey] ? previous : {
                            ...previous, [teamKey]: `The save on ${keys.join(', ')} could not be confirmed.`,
                        });
                    } else if (!keys.length) {
                        acknowledged.current.delete(teamKey);
                    }
                }
                resume.current = scanState !== 'complete' && typeof body.continuation === 'string'
                    ? { scope, token: body.continuation } : null;
                const result = snapshot && { ...snapshot, writeContext: body.writeContext, startDate: body.startDate, endDate: body.endDate };
                if (scanState === 'complete') {
                    if (saved) {
                        confirmations.current.delete(teamKey);
                        setNotice({ key, message: saved.ticket !== ticket || !body.inRoster ? 'Work saved. The roster has changed.' : 'Work logged.' });
                    }
                    const fresh = !timing?.refreshing || (result.generation === scanGeneration
                        && (!view.data || result.generation > view.data.generation));
                    // A same-snapshot access check may settle before the second paint frame.
                    const paint = check && result.generation === view.data?.generation ? view.timing : timing;
                    setState({ key, timing: fresh ? paint : null, data: result, status: 'ready', message: body.writeUnavailableReason === 'roster_too_large'
                        ? 'Log work is unavailable for rosters over 250 members.' : '' });
                    return;
                }
                const delay = Math.max(0, Number(body.retryAfterSeconds) || 0);
                setState({ ...loading, data: receipts.length ? null : result, checked: body.checked, total: body.total,
                    message: delay ? 'Retrying after ' + new Date(Date.now() + delay * 1000).toLocaleTimeString() + '.' : '' });
                if (scanState === 'paused') return fail();
                if (typeof body.continuation !== 'string' || !body.continuation) return fail(true);
                continuation = body.continuation;
                refresh = false;
                await pause(delay * 1000, controller.signal);
            }
        } catch (error) {
            if (active()) fail(isAuthenticationRequiredError(error));
        }
    }

    React.useEffect(() => {
        if (!view.data) return;
        let expired = false;
        const expire = () => {
            if (!expired && Date.parse(view.data.expiresAt) <= Date.now()) {
                expired = true;
                // T7: expiry clears the values and points to Refresh; it never starts a scan.
                const at = new Date(view.data.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                setState(previous => previous.data === view.data
                    ? { ...previous, data: null, status: previous.status === 'loading' ? 'loading' : 'error',
                        message: previous.status === 'loading' ? previous.message : `Logged SP expired at ${at}. Use Refresh to update it.` }
                    : previous);
            }
        };
        const timer = setTimeout(expire, Math.max(0, Date.parse(view.data.expiresAt) - Date.now()));
        return () => clearTimeout(timer);
    }, [view.data]);
    React.useEffect(() => {
        if (!key || stale) return;
        const recheckAccess = () => {
            if (document.visibilityState === 'visible' && current.current.scope === scope) current.current.check();
        };
        document.addEventListener('visibilitychange', recheckAccess);
        return () => document.removeEventListener('visibilitychange', recheckAccess);
    }, [scope, stale]);
    React.useEffect(() => {
        if (!conflict || view.status !== 'ready' || rechecked.current === scope) return;
        rechecked.current = scope;
        run(true);
    }, [conflict, view.status, scope]);

    // Only the explicit Refresh (the trigger's forced bypass) asks for an exact scan; a Teams re-settle only checks (T7).
    useMyTeamReadTrigger({ key: stale ? '' : key, teams, read, resetOnClose: true,
        run: (forced, followed) => (followed ? current.current.check() : run(forced, { exact: forced, timing: measurement })) });
    // The lock lives above the rows. Collapsing a person or opening a second copy cannot dispatch twice.
    function begin(draft) {
        const shouldSend = () => current.current.scope === draft.scope && current.current.ready
            && current.current.proof === draft.writeContext;
        if (pending.current || !shouldSend()) return null;
        pending.current = draft;
        setBusy(true);
        setNotice(null);
        return shouldSend;
    }

    function finish(draft, result, retrySeconds) {
        if (pending.current !== draft) return;
        pending.current = null;
        setBusy(false);
        if (current.current.scope.identity !== identity) return;
        if (result?.receipt) {
            confirmations.current.set(teamKey, { ticket, receipt: result.receipt });
        }
        if (result?.unknown) {
            acknowledged.current.delete(teamKey);
            warningKeys.current.set(teamKey, JSON.stringify([draft.issueKey]));
            setUncertain(previous => ({ ...previous, [teamKey]: result.dateChanged ? `Jira saved work on ${draft.issueKey} on another date.`
                : `The save on ${draft.issueKey} could not be confirmed.` }));
        }
        if (current.current.scope.key !== key) {
            if (result?.receipt && current.current.scope.teamKey === teamKey) current.current.run(true);
            return;
        }
        if (retrySeconds) setCooldown({ key, ms: retrySeconds * 1000 });
        if (result?.unknown) {
            reads.current?.abort();
            setState({ ...EMPTY, key, status: 'error' });
        } else if (result) {
            setNotice({ key, message: result.inRoster ? 'Work logged. Updating totals…' : 'Work logged outside this roster. Team totals exclude it.' });
            current.current.run(true);
        }
    }
    current.current.run = run;
    // T7: re-validate access and serve the authorized snapshot without scanning. Never interrupt a running scan
    // or a pending save confirmation.
    current.current.check = () => {
        if (!key || current.current.status === 'loading' || confirmations.current.has(teamKey)) return;
        run(false, { check: true });
    };
    React.useEffect(() => {
        if (!unknown || !key) return;
        // A lost response can precede a delayed commit. Never repeat the write.
        const timer = setTimeout(() => {
            if (current.current.scope === scope && current.current.status !== 'loading') current.current.run(true);
        }, 30000);
        return () => clearTimeout(timer);
    }, [unknown, scope]);

    const status = conflict && view.status !== 'loading' ? 'error' : view.status;
    const restricted = ['restricted', 'partial'].includes(rosterStatus);
    return {
        timing: view.timing, data, status, busy, begin, finish, checked: view.checked, total: view.total, assignmentsKnown: Boolean(cohort.payload),
        message: restricted ? 'Request View voters and watchers access in Jira.'
            : unknown ? `Check Jira before logging again. ${unknown}`
            : view.message || (cooling ? 'Jira is busy. Please wait before retrying.' : notice?.key === key ? notice.message : ''),
        retry: !cooling && !stale && key && status !== 'loading' && (unknown || ['stale', 'error'].includes(status)) ? () => run(true) : null,
        acknowledge: unknown ? () => {
            acknowledged.current.set(teamKey, warningKeys.current.get(teamKey));
            setUncertain(previous => ({ ...previous, [teamKey]: null }));
        } : null,
        scope, ready, viewer: people?.find(p => p.accountId === viewerAccountId)?.displayName || 'You',
    };
}
