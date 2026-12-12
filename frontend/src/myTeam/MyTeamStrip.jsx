import * as React from 'react';
import PersonAvatar from '../ui/PersonAvatar.jsx';
import LoadingRows from '../ui/LoadingRows.jsx';
import TrackedExternalLink from '../components/TrackedExternalLink.jsx';
import { buildJiraBrowseLinkAnalytics } from '../analytics/externalLinks.js';
import MyTeamJoinButton from './MyTeamJoinButton.jsx';
import { buildStripModel, initialsOf, tintOf } from './myTeamPeople.js';

// The My Team Team strip (#311 Task 3, spec sections 5, 6 and 12; approved mock 02-team-strip): one row of the lead (48px
// avatar), the delivery owner and every member avatar (a click shows that person in People) and "N Team Members", closed at its right end by the
// capacity-ticket link and the Sprint. The header Teams picker is the only Team control (no strip switcher). A previous
// Sprint's roster is shown as Jira lists it (no history label).
const TICKET_LINK_ANALYTICS = buildJiraBrowseLinkAnalytics({ issueKind: 'unknown', sourceSurface: 'my_team' });

function Avatar({ person, size, className = '' }) {
    if (!person) return <span className={`my-team-avatar is-unset ${className}`.trim()} aria-hidden="true">?</span>;
    const name = person.displayName || 'Unnamed';
    return (
        <span className={`my-team-avatar ${className}`.trim()} data-tint={tintOf(person.accountId)} title={name} aria-label={name}>
            <PersonAvatar avatarUrl={person.avatarUrl} size={size}>{initialsOf(name)}</PersonAvatar>
        </span>
    );
}

function PersonChip({ entry }) {
    const name = entry.person ? (entry.person.displayName || 'Unnamed') : 'Not set';
    return (
        <div className={`my-team-person${entry.lead ? ' my-team-person--lead' : ''}`}>
            <Avatar person={entry.person} size={entry.lead ? 48 : 34} />
            <span className="my-team-person-text">
                <span className={`my-team-person-name${entry.person ? '' : ' is-unset'}`} title={entry.person ? name : undefined}>{name}</span>
                <span className="my-team-role-label">{entry.labels.join(' · ')}</span>
            </span>
        </div>
    );
}

function Message({ title, text, action }) {
    return (
        <div className="my-team-message">
            <b>{title}</b> {text}
            {action && <button type="button" className="alert-action" onClick={action.onClick}>{action.label}</button>}
        </div>
    );
}

function DuplicateSelect({ candidates, pick, teamName, sprintValue, onChoose }) {
    const [open, setOpen] = React.useState(false);
    const hostRef = React.useRef(null);
    React.useEffect(() => {
        if (!open) return undefined;
        const close = (event) => { if (hostRef.current && !hostRef.current.contains(event.target)) setOpen(false); };
        document.addEventListener('mousedown', close);
        return () => document.removeEventListener('mousedown', close);
    }, [open]);
    const choose = (key) => { setOpen(false); onChoose(key); };
    return (
        <div className="my-team-duplicate-select">
            <span>{candidates.length} capacity tickets match {teamName || 'this Team'} for {sprintValue}. Choose the one to use for this session.</span>
            <div className="sprint-dropdown sprint-dropdown-compact" ref={hostRef}>
                <div
                    className={`sprint-dropdown-toggle${open ? ' open' : ''}`}
                    role="button"
                    tabIndex={0}
                    aria-label="Choose the capacity ticket"
                    aria-expanded={open}
                    onClick={() => setOpen((wasOpen) => !wasOpen)}
                    onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setOpen((wasOpen) => !wasOpen); } }}
                >
                    <span>{pick || 'Choose a ticket'}</span>
                    <svg viewBox="0 0 12 12" fill="currentColor" aria-hidden="true"><path d="M6 9L1 4h10z" /></svg>
                </div>
                {open && (
                    <div className="sprint-dropdown-panel">
                        <div className="sprint-dropdown-list" aria-label="Capacity ticket options">
                            {candidates.map((candidate) => (
                                <div
                                    key={candidate.ticketKey}
                                    className={`sprint-dropdown-option${candidate.ticketKey === pick ? ' selected' : ''}`}
                                    role="button"
                                    tabIndex={0}
                                    onClick={() => choose(candidate.ticketKey)}
                                    onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); choose(candidate.ticketKey); } }}
                                >
                                    {candidate.ticketKey}
                                </div>
                            ))}
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}

const clock = (time) => { const date = new Date(time); return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`; };

function failure(error) {
    if (error?.status === 429) {
        return ['Too many requests.', Number.isFinite(error.retryAfterSeconds) ? `Jira asks you to wait ${error.retryAfterSeconds} s.` : 'Jira asks you to wait a moment.'];
    }
    if (error?.code === 'candidates_unavailable') return ['Roster unavailable', 'Reload the Team list.'];
    return ['Roster unavailable', 'The Team roster could not be read.'];
}

// `teamsRetry` is the `teams` re-read, passed only when no page state above already shows its Retry.
export default function MyTeamStrip({ roster, jiraUrl, sprintValue, teamName, join = null, teamsRetry = null, onPersonClick = null }) {
    if (roster.status === 'idle' && roster.skipped === 'incomplete') {
        return teamsRetry
            ? <div className="my-team-strip"><Message title="Capacity ticket search incomplete" text="Retry to search again." action={{ label: 'Retry', onClick: teamsRetry }} /></div>
            : <div className="my-team-strip"><Message title="Capacity ticket search incomplete" text="Use Retry above to search again." /></div>;
    }
    if (roster.status === 'idle' && roster.skipped === 'unresolved_name') {
        return <div className="my-team-strip"><Message title="No capacity ticket can be matched" text="This Team's name cannot be matched to a ticket summary." /></div>;
    }
    if (roster.status === 'idle') return null;
    const retry = { label: 'Retry', onClick: roster.retry };
    if (roster.status === 'loading' && !roster.payload) {
        return <LoadingRows className="my-team-strip my-team-strip-loading" ariaLabel="Loading Team" rows={1} columns={4} />;
    }
    const payload = roster.payload;
    const duplicateOf = (candidates) => (candidates?.length > 1
        ? <DuplicateSelect candidates={candidates} pick={roster.pick} teamName={teamName} sprintValue={sprintValue} onChoose={roster.choose} />
        : null);
    if (!payload) {
        // A failed read for a pick keeps the candidates, so another ticket can be chosen; no previous ticket's roster shows.
        const [title, text] = failure(roster.error);
        return <div className="my-team-strip">{duplicateOf(roster.candidates)}<Message title={title} text={text} action={retry} /></div>;
    }
    const ticketKey = payload.ticketKey;
    const base = String(jiraUrl || '').replace(/\/+$/, '');
    // With no Jira URL configured there is nothing to open: the Sprint shows without a link.
    const linked = Boolean(ticketKey && base);
    const head = (
        <div className="my-team-strip-head">
            {linked && (
                <TrackedExternalLink
                    className="alert-action my-team-ticket-link"
                    href={`${base}/browse/${encodeURIComponent(ticketKey)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label="Open the capacity ticket in Jira"
                    analyticsMeta={TICKET_LINK_ANALYTICS}
                >
                    Ticket ↗
                </TrackedExternalLink>
            )}
            <span className="my-team-strip-period">{linked ? `· ${sprintValue}` : sprintValue}</span>
            {join && <MyTeamJoinButton {...join} eligible={payload.joinEligible === true} rosterPayload={payload} />}
            {roster.stale && roster.updatedAt && <span className="my-team-strip-note">Last updated {clock(roster.updatedAt)}</span>}
            {roster.stale && <button type="button" className="alert-action" onClick={roster.retry}>Retry</button>}
        </div>
    );
    const duplicate = duplicateOf(payload.candidates);
    // The head closes the strip's one row at its right end (operator, 2026-12-11): no row of its own above the people, so the
    // strip keeps the loading skeleton's height and nothing below it moves when the roster arrives, is held or reads as unset.
    const row = (content) => <div className="my-team-strip-people">{content}{head}</div>;
    if (payload.rosterStatus === 'duplicate') return <div className="my-team-strip">{row(duplicate)}</div>;
    if (payload.rosterStatus === 'missing_ticket') {
        return (
            <div className="my-team-strip">
                {row(<Message title={`No capacity ticket for ${sprintValue}`} text={teamName ? `Expected summary “Team info ${sprintValue} - ${teamName}”.` : ''} />)}
            </div>
        );
    }
    if (payload.rosterStatus === 'ticket_unreadable') {
        return <div className="my-team-strip">{row(<Message title="Capacity ticket unreadable" text="The ticket could not be read." action={retry} />)}</div>;
    }
    const model = buildStripModel(payload);
    const unsetMembers = payload.rosterStatus === 'empty' || payload.rosterStatus === 'restricted';
    return (
        <div className="my-team-strip">
            {duplicate}
            {row(<>
                {model.leads.map((entry) => <PersonChip key={entry.labels.join('|')} entry={entry} />)}
                <span className="my-team-strip-separator" aria-hidden="true" />
                <div className="my-team-strip-others">
                    {model.stack.length > 0 && (
                        <span className="my-team-avatar-stack">
                            {model.stack.map((person) => (
                                <button key={person.accountId} type="button" className="my-team-avatar-jump" onClick={() => onPersonClick?.(person.accountId)} aria-label={`Show ${person.displayName || 'Unnamed'} in People`}>
                                    <Avatar person={person} size={30} />
                                </button>
                            ))}
                        </span>
                    )}
                    <span className={`my-team-strip-members${unsetMembers ? ' is-unset' : ''}`}>{model.membersText}</span>
                </div>
            </>)}
        </div>
    );
}
