import * as React from 'react';
import LoadingState from '../ui/LoadingState.jsx';
import { publishAuthenticationRequired } from '../api/authRequired.js';
import MyTeamStrip from './MyTeamStrip.jsx';
import { measureStickyBottom } from '../eng/alertEpicNavigation.js';
import MyTeamCapacityPanel from './MyTeamCapacityPanel.jsx';
import MyTeamAttention from './MyTeamAttention.jsx';

// The My Team shell (#311 Task 2b, spec section 12): page states, then the Team strip (Task 3), the attention list (Task 5),
// Capacity and People (Task 4), then the hand-off row. Every state uses
// one state-line composition from the approved mock (`my-team-message`); its actions are the mock's `alert-action` text
// actions on native buttons. Loading reuses LoadingState.
// Sprint-state recovery per reason (spec section 12 Recovery actions): a pending catalog retries through the header Refresh,
// no active Sprint points at the header selector, and an ambiguous Sprint or a missing Board offers Settings to an administrator.
const SPRINT_REASON = {
    catalog_pending: ['Sprint state unavailable', 'The catalog is pending.', 'refresh'],
    no_active_sprint: ['No active Sprint was found', 'Choose a Sprint in the header.', null],
    ambiguous_active_sprint: ['Sprint state unavailable', 'More than one Sprint is active.', 'settings'],
    board_not_configured: ['Sprint state unavailable', 'No Sprint board is configured for this Department.', 'settings'],
};
const ADMIN_NOTE = 'Ask a tool administrator to configure it.';

function sprintState(shell) {
    const [title, text, action] = SPRINT_REASON[shell.teams.sprintStateReason] || ['Sprint state unavailable', 'Retry to read it again.', 'retry'];
    if (action === 'refresh') return { key: 'sprint', title, text, action: { label: 'Retry', onClick: shell.onRefresh } };
    if (action === 'settings') {
        return shell.openSettings
            ? { key: 'sprint', title, text, action: { label: 'Open Settings', onClick: shell.openSettings } }
            : { key: 'sprint', title, text: `${text} ${ADMIN_NOTE}`, action: null };
    }
    return { key: 'sprint', title, text, action: action === 'retry' ? 'retry' : null };
}

function pageStates(shell) {
    const { teams, teamId, settled } = shell;
    const states = [];
    if (teams.sprintState === 'unavailable') states.push(sprintState(shell));
    if (teams.capacityState === 'capacity_unavailable' || !teams.capacityProjectVisible) {
        states.push({ key: 'capacity-visible', title: 'Capacity project not visible to you', text: 'Ticket data is unavailable for this Department. You can still pick any Team.', action: 'retry' });
    } else if (teams.capacityState === 'not_configured' || teams.capacityState === 'field_missing') {
        states.push({ key: 'capacity-config', title: 'Team capacity is not configured', text: 'Ask a tool administrator to set the capacity project. You can still enter a stored number.', action: null });
    } else if (teams.capacityState === 'failed') {
        states.push({ key: 'capacity-failed', title: 'Team capacity could not be read', text: 'Retry to read it again.', action: 'retry' });
    }
    // An unavailable Sprint state already makes roles unknown; it is not repeated as a second warning.
    if (!teams.rolesComplete && teams.sprintState !== 'unavailable') {
        states.push({ key: 'roles', title: 'Roles may be incomplete', text: 'Your role in this Department could not be fully checked.', action: 'retry' });
    }
    // Only once the default rule has settled on no Team (never in the render before it commits).
    if (!teamId && settled) states.push({ key: 'choose', title: 'Choose a Team', text: 'Names could not be read.', action: 'retry' });
    return states;
}

function ActionButton({ action }) {
    return <button type="button" className="alert-action" onClick={action.onClick}>{action.label}</button>;
}

// One state line in the approved mock's composition: bold title, the explanation, and the next action where one can help.
function StateLine({ title, text, action }) {
    return (
        <div className="my-team-message">
            <b>{title}</b> {text}
            {action && <ActionButton action={action} />}
        </div>
    );
}

function rateLimitText(error) {
    return Number.isFinite(error?.retryAfterSeconds) ? `Jira asks you to wait ${error.retryAfterSeconds} s.` : 'Jira asks you to wait a moment.';
}

// A quick eased scroll (ease-in-out cubic, 280 ms): it starts softly, speeds up and settles; no animation for reduced motion.
function scrollPageTo(target) {
    const top = target();
    const from = window.scrollY;
    const distance = top - from;
    if (Math.abs(distance) < 2 || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
        window.scrollTo({ top });
        window.requestAnimationFrame(() => window.scrollTo({ top: target() }));
        return;
    }
    const started = performance.now();
    const step = (now) => {
        const t = Math.min(1, (now - started) / 280);
        // Logged SP can reorder People and compact controls can appear while scrolling.
        window.scrollTo({ top: t === 1 ? target() : from + distance * (t < 0.5 ? 4 * t * t * t : 1 - ((-2 * t + 2) ** 3) / 2) });
        if (t < 1) window.requestAnimationFrame(step);
    };
    window.requestAnimationFrame(step);
}

export default function MyTeamMode({ shell }) {
    const { teams, guard, readBlocked, catalogBlocked, handoff } = shell;
    // A strip avatar scrolls to that person's People row (below the sticky stack) and highlights it for a moment.
    const [highlightId, setHighlightId] = React.useState(null);
    const highlightTimer = React.useRef(null);
    React.useEffect(() => () => window.clearTimeout(highlightTimer.current), []);
    const showPerson = (accountId) => {
        const row = document.querySelector(`.my-team-people-row[data-account-id="${window.CSS.escape(String(accountId))}"]`);
        if (!row) return;
        const summary = row.closest('.my-team-capacity')?.querySelector('[data-capacity-summary]');
        scrollPageTo(() => {
            if (!row.isConnected) return window.scrollY;
            const offset = measureStickyBottom() + (summary?.offsetHeight || 0);
            return Math.max(0, row.getBoundingClientRect().top + window.scrollY - offset - 12);
        });
        setHighlightId(String(accountId));
        window.clearTimeout(highlightTimer.current);
        highlightTimer.current = window.setTimeout(() => setHighlightId(null), 2000);
    };
    const retry = { label: 'Retry', onClick: teams.retry };
    let content = null;
    if (guard) {
        content = null;
    } else if (catalogBlocked) {
        content = <StateLine title="Sprint catalog unavailable" text="No current Sprint can be chosen." action={{ label: 'Retry', onClick: shell.onRefresh }} />;
    } else if (teams.status === 'context_unsupported') {
        content = (
            <div className="my-team-message is-centered">
                <b>My Team is not available for this sign-in</b>
                <ActionButton action={{ label: 'Sign in again', onClick: () => publishAuthenticationRequired({}) }} />
                If this persists, ask a tool administrator.
            </div>
        );
    } else if (readBlocked) {
        content = <StateLine title="This Sprint has no quarter value." text="Choose a Sprint in the header." />;
    } else if (teams.status === 'idle' || teams.status === 'loading') {
        content = <LoadingState title="Loading My Team" ariaLabel="Loading My Team" />;
    } else if (teams.status === 'error') {
        content = teams.error?.status === 429
            ? <StateLine title="Too many requests." text={rateLimitText(teams.error)} action={retry} />
            : <StateLine title="My Team could not be loaded" text="The Department Teams could not be read." action={retry} />;
    } else {
        let retryShown = false;
        const lines = pageStates(shell).map((state) => {
            // Only the first state that re-reads `teams` shows Retry; a state's own action always shows.
            const showRetry = state.action === 'retry' && !retryShown;
            retryShown = retryShown || showRetry;
            const action = state.action === 'retry' ? (showRetry ? retry : null) : state.action;
            return <StateLine key={state.key} title={state.title} text={state.text} action={action} />;
        });
        content = (
            <>
                {lines}
                {shell.teamId && <MyTeamStrip {...shell.strip} teamsRetry={retryShown ? null : teams.retry} onPersonClick={showPerson} />}
                {shell.attention && <MyTeamAttention key={shell.attention.key} model={shell.attention} />}
                {shell.capacity && <MyTeamCapacityPanel model={shell.capacity} highlightAccountId={highlightId} />}
                {handoff.links.length > 0 && (
                    <div className="my-team-handoff">
                        <span>Open in</span>
                        {handoff.links.map((link) => (
                            <React.Fragment key={link.ariaLabel}>
                                <a className="alert-action" href={link.href} aria-label={link.ariaLabel}>{link.label}</a>
                                {link.disclosure && <span>{link.disclosure}</span>}
                            </React.Fragment>
                        ))}
                    </div>
                )}
            </>
        );
    }
    return (
        <section className="my-team-view" aria-label="My Team" aria-live="polite" data-attention-gate={shell.attentionGate}>
            {content}
        </section>
    );
}
