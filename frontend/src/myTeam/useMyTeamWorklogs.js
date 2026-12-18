import * as React from 'react';
import { fetchMyTeamWorklogs } from '../api/myTeamApi.js';
import { isAuthenticationRequiredError } from '../api/authRequired.js';
import { writeStampOf } from '../workStructure/configurationContext.js';
import { useMyTeamReadTrigger } from './useMyTeamTasks.js';
import { sprintContextKey } from './sprintContext.js';

const EMPTY = { key: '', status: 'unavailable', data: null };

// Worklogs are independent enrichment. An unresolved roster or a held cohort cannot authorize a new read.
export function useMyTeamWorklogs({ enabled, backendUrl, context, phase, groupId, identity, workContext, teams, roster, cohort, read }) {
    const { ticketKey: ticket, viewerAccountId, rosterStatus, people } = roster.payload || {};
    const eligible = (people || []).filter(p => p.roles?.some(role => role === 'team_lead' || role === 'member')).map(p => p.accountId).sort();
    const allowed = enabled && context.sprintId && ticket && viewerAccountId && cohort.payload
        && ['current', 'previous'].includes(phase)
        && (['ok', 'empty'].includes(rosterStatus) || (['partial', 'restricted'].includes(rosterStatus)
            && eligible.length));
    const teamKey = allowed ? JSON.stringify([identity, viewerAccountId, groupId, sprintContextKey(context), workContext?.digest]) : '';
    const key = teamKey ? JSON.stringify([teamKey, ticket, rosterStatus, eligible]) : '';
    const authoritative = ['ok', 'empty'].includes(rosterStatus);
    const stale = roster.stale || cohort.stale || teams.stale;
    const [state, setState] = React.useState(EMPTY);
    const [busy, setBusy] = React.useState(false);
    const [notice, setNotice] = React.useState(null);
    const [cooldown, setCooldown] = React.useState(null);
    const [uncertain, setUncertain] = React.useState({});
    const current = React.useRef(null);
    const pending = React.useRef(null);
    const reads = React.useRef(null);
    const confirmations = React.useRef(new Map());
    const scope = React.useMemo(() => ({
        key, teamKey, backendUrl, groupId, ticket, sprintValue: context.sprintValue, sprintId: context.sprintId,
        teamId: context.teamId, stamp: writeStampOf(workContext), viewerAccountId, identity,
    }), [key, backendUrl]);
    const view = key && state.key === key ? state : EMPTY;
    const cooling = key && cooldown?.key === key;
    const unknown = uncertain[teamKey];
    const ready = authoritative && !unknown && view.status === 'ready' && !stale && !cooling && Boolean(view.data?.writeContext);
    current.current = { scope, stale, ready, proof: view.data?.writeContext };

    React.useEffect(() => {
        if (!cooldown) return;
        const timer = setTimeout(() => setCooldown(null), cooldown.ms);
        return () => clearTimeout(timer);
    }, [cooldown]);
    React.useEffect(() => {
        confirmations.current.clear();
        setUncertain({});
        setNotice(null);
    }, [identity]);
    React.useEffect(() => {
        if (!key) setState(EMPTY);
        return () => reads.current?.abort();
    }, [key, stale]);

    async function run(refresh) {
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
        setState(previous => ({ key, data: previous.key === key ? previous.data : null, status: 'loading' }));
        const fail = (clear = false) => setState(previous => !clear && previous.key === key && previous.data
            ? { ...previous, status: 'stale' } : { ...EMPTY, key, status: 'error' });
        try {
            const response = await fetchMyTeamWorklogs(backendUrl, { ...scope, refresh }, { signal: controller.signal, receipts });
            const body = await response.json().catch(() => null);
            if (!active()) return;
            if (response.status === 429) setCooldown({ key, ms: (Number(response.headers.get('Retry-After')) || 8) * 1000 });
            if (!response.ok) return fail([401, 403, 409].includes(response.status));
            if (!Array.isArray(body?.issues) || body.viewerAccountId !== viewerAccountId || body.rosterTicket !== ticket
                || String(body.sprintId) !== context.sprintId || body.teamId !== context.teamId) return fail(true);
            if (!authoritative && body.complete) {
                body.complete = false;
                body.reasons = ['roster_partial'];
            }
            if (saved && saved.ticket !== ticket && authoritative && !body.reasons?.includes('roster_partial')) {
                confirmations.current.delete(teamKey);
                setNotice({ key, message: 'Work was saved under the previous roster.' });
            }
            if (receipts.length) {
                if (body.reasons?.includes('roster_changed') || (body.complete && body.inRoster === false)) {
                    setNotice({ key, message: 'Work saved. The roster has changed.' });
                } else if (body.complete || (body.reasons?.length && !body.reasons.includes('worklog_pending'))) {
                    setNotice({ key, message: 'Work logged.' });
                } else {
                    setNotice({ key, message: 'Work saved. Retry to update totals.' });
                    return fail();
                }
                confirmations.current.delete(teamKey);
            }
            setState({ key, data: body, status: 'ready' });
        } catch (error) {
            if (active()) fail(isAuthenticationRequiredError(error));
        }
    }

    useMyTeamReadTrigger({ key: stale ? '' : key, teams, read, run, resetOnClose: true });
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
        if (result?.unknown) setUncertain(previous => ({ ...previous, [teamKey]: result.dateChanged ? `Jira saved work on ${draft.issueKey} on another date.`
            : `The save on ${draft.issueKey} could not be confirmed.` }));
        if (current.current.scope.key !== key) {
            if (result?.receipt && current.current.scope.teamKey === teamKey) current.current.run(true);
            return;
        }
        if (retrySeconds) setCooldown({ key, ms: retrySeconds * 1000 });
        if (result?.unknown) {
            reads.current?.abort();
            setState(previous => ({ ...previous, status: 'stale' }));
        } else if (result) {
            setNotice({ key, message: result.inRoster ? 'Work logged. Updating totals…' : 'Work logged outside this roster. Team totals exclude it.' });
            current.current.run(true);
        }
    }
    current.current.run = run;

    const status = stale && view.data ? 'stale' : view.status;
    return {
        data: view.data, status, busy, begin, finish,
        message: unknown ? `Check Jira before logging again. ${unknown}`
            : cooling ? 'Jira is busy. Please wait before retrying.' : notice?.key === key ? notice.message : '',
        retry: !cooling && !stale && (unknown || ['stale', 'error'].includes(status) || (status === 'ready' && !view.data.complete)) ? () => run(true) : null,
        retryCoverage: !cooling && !stale && status === 'ready' ? () => run(true) : null,
        acknowledge: unknown ? () => setUncertain(previous => ({ ...previous, [teamKey]: null })) : null,
        scope, ready, viewer: people?.find(p => p.accountId === viewerAccountId)?.displayName || 'You',
    };
}
