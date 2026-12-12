import * as React from 'react';
import { joinMyTeam } from '../api/myTeamApi.js';
import { isAuthenticationRequiredError } from '../api/authRequired.js';
import { trackMyTeamJoinAction } from '../analytics/dashboardAnalytics.js';

// The My Team "Join team" action (#311 Task 7, spec sections 5 and 13; approved mock 07-join). It renders only while the roster
// response for the selected Team carries `joinEligible: true`. One click sends one POST with exactly the Department, the Team
// and the Sprint value: the server resolves the ticket and the account, so no key or account id leaves this component. After a
// possible write (confirmed or unknown) the held roster is re-read through `onSettled` (`teams?refresh=true`, then
// `roster?refresh=true`), and the button stays out of reach until that re-read replaces the roster it was clicked on.
const SCENARIO_COPY = 'Joining adds you to this ticket’s watchers. Scenario Planner counts them as the Team’s size in team lane mode.';
const PLAIN_COPY = 'Joining adds you to this ticket’s watchers.';
const NOT_CHANGED = 'Nothing was changed.';
// Typed 409 refusals: the eligibility the roster showed no longer holds. The button hides and Recheck re-reads the roster.
const ELIGIBILITY_REFUSALS = {
    already_has_role: 'You already have a role in this Department.',
    not_current_sprint: 'Join is only available in the current Sprint.',
    roles_incomplete: 'Your roles could not be fully checked.',
    no_ticket_for_team: 'No capacity ticket matches this Team.',
    duplicate_tickets: 'More than one capacity ticket matches this Team.',
    ticket_unreadable: 'The capacity ticket could not be read.',
    sprint_state_unavailable: 'The Sprint state could not be confirmed.',
    stale_ticket: 'This ticket changed.',
};
const UNKNOWN_COPY = 'Jira did not confirm the change. Checking your role before Join is offered again.';

async function readBody(response) {
    try { return await response.json(); } catch { return null; }
}

function refusalCopy(status, code, retryAfter) {
    if (status === 429) return `Too many requests. ${retryAfter ? `Jira asks you to wait ${retryAfter} s.` : 'Try again in a moment.'} ${NOT_CHANGED}`;
    if (status === 403) return `Jira did not allow you to watch this ticket. ${NOT_CHANGED}`;
    if (status === 400) return `This request was not accepted. ${NOT_CHANGED}`;
    return `Jira could not be reached. ${NOT_CHANGED}`;
}

export default function MyTeamJoinButton({ backendUrl, groupId, teamId, sprintValue, eligible, scenarioSizeCounted, rosterPayload, onSettled }) {
    const scopeKey = JSON.stringify([groupId, sprintValue, String(teamId ?? '')]);
    const [phase, setPhase] = React.useState({ scopeKey: '', kind: 'idle' });
    const scopeRef = React.useRef(scopeKey);
    scopeRef.current = scopeKey;
    const settledRef = React.useRef(onSettled);
    settledRef.current = onSettled;
    const inFlightRef = React.useRef(false);
    const current = phase.scopeKey === scopeKey ? phase : { scopeKey, kind: 'idle' };

    // A re-read roster (a new payload object) ends the waiting phases; the eligibility it carries decides what shows next.
    React.useEffect(() => {
        if (phase.scopeKey === scopeKey && phase.baseline !== undefined && phase.baseline !== rosterPayload) {
            setPhase({ scopeKey, kind: 'idle' });
        }
    }, [rosterPayload, phase, scopeKey]);

    const recheck = React.useCallback(() => {
        setPhase((previous) => ({ ...previous, kind: previous.kind === 'refused-eligibility' ? 'rechecking' : previous.kind, baseline: rosterPayload }));
        Promise.resolve(settledRef.current?.()).catch(() => {});
    }, [rosterPayload]);

    const join = React.useCallback(async () => {
        if (inFlightRef.current) return;
        inFlightRef.current = true;
        const startedScope = scopeKey;
        const finish = (next, result, { settle = false } = {}) => {
            if (result) trackMyTeamJoinAction({ result });
            if (scopeRef.current === startedScope) setPhase({ scopeKey: startedScope, ...next });
            // A possible write is re-read even when the user has moved on, so the held roster never shows the old role.
            if (settle) Promise.resolve(settledRef.current?.()).catch(() => {});
        };
        setPhase({ scopeKey: startedScope, kind: 'pending' });
        try {
            const response = await joinMyTeam(backendUrl, { groupId, teamId, sprintValue });
            const body = await readBody(response);
            if (response.ok && body?.status === 'joined') {
                finish({ kind: 'joined', baseline: rosterPayload }, 'success', { settle: true });
            } else if (response.status === 503 && body?.error === 'join_outcome_unknown') {
                finish({ kind: 'unknown', baseline: rosterPayload }, 'unknown', { settle: true });
            } else if (response.status === 409 && body?.error === 'already_has_role') {
                finish({ kind: 'refused-eligibility', code: body.error }, 'already_watching');
            } else if (response.status === 409 && ELIGIBILITY_REFUSALS[body?.error]) {
                finish({ kind: 'refused-eligibility', code: body.error }, 'refused');
            } else {
                const retryAfter = response.headers?.get?.('Retry-After') ?? null;
                finish({ kind: 'refused', message: refusalCopy(response.status, body?.error, /^\d+$/.test(String(retryAfter ?? '')) ? retryAfter : null) }, 'refused');
            }
        } catch (error) {
            // A terminal 401 locks the app behind the sign-in recovery screen; the write is never replayed.
            if (isAuthenticationRequiredError(error)) {
                if (scopeRef.current === startedScope) setPhase({ scopeKey: startedScope, kind: 'idle' });
            } else {
                finish({ kind: 'unknown', baseline: rosterPayload }, 'unknown', { settle: true });
            }
        } finally {
            inFlightRef.current = false;
        }
    }, [backendUrl, groupId, teamId, sprintValue, scopeKey, rosterPayload]);

    const kind = current.kind;
    if (!eligible && kind === 'idle') return null;
    const recheckLink = <button type="button" className="alert-action" onClick={recheck}>Recheck</button>;

    if (kind === 'joined') {
        return <span className="my-team-join"><span className="my-team-join-lane" role="status">You joined this Team.</span></span>;
    }
    if (kind === 'refused-eligibility' || kind === 'rechecking') {
        return (
            <span className="my-team-join">
                <span className="my-team-join-lane is-error" role="alert">
                    {ELIGIBILITY_REFUSALS[current.code] || ELIGIBILITY_REFUSALS.stale_ticket} {kind === 'rechecking' ? 'Checking…' : recheckLink}
                </span>
            </span>
        );
    }
    const pending = kind === 'pending';
    const waiting = kind === 'unknown';
    let lane = scenarioSizeCounted ? SCENARIO_COPY : PLAIN_COPY;
    let tone = '';
    if (pending) lane = 'Waiting for Jira to confirm.';
    if (kind === 'refused') { lane = current.message; tone = ' is-error'; }
    if (waiting) { lane = null; tone = ' is-error'; }
    return (
        <span className="my-team-join">
            <button type="button" className="alerts-panel-toggle" disabled={pending || waiting} onClick={join}>
                {/* Both labels share one grid cell, so the button keeps one width while pending and nothing beside it moves. */}
                <span className="alerts-panel-toggle-label" aria-hidden={pending || undefined}>Join team</span>
                <span className="alerts-panel-toggle-label" aria-hidden={pending ? undefined : true}>Joining…</span>
            </button>
            <span className={`my-team-join-lane${tone}`} role={tone ? 'alert' : undefined}>
                {waiting ? <>{UNKNOWN_COPY} {recheckLink}</> : lane}
            </span>
        </span>
    );
}
