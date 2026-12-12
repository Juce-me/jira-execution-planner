import * as React from 'react';
import PersonAvatar from '../ui/PersonAvatar.jsx';
import StatusPill from '../ui/StatusPill.jsx';
import { getIssueStatusClassName } from '../issues/issueViewUtils.js';
import { resolveFloatingHoverPosition } from '../ui/hoverBubblePosition.js';
import { trackEvent } from '../analytics/analytics.js';
import { buildSortChangedParams } from '../analytics/dashboardAnalytics.js';
import { initialsOf, orderPeople, roleLabels, showsPersonRow, tintOf } from './myTeamPeople.js';
import { formatPoints, showsOutcomes, sortColumn } from './capacityBars.js';

// My Team People rows (#311 Task 4, spec sections 6 and 8; approved mock cap-*): avatar, name and role line, one bar scaled to
// the largest named person and one number under the active sort's header. A click expands the person's issues read-only
// (key, status pill, Story Points; no write). Hover readouts are pointer-positioned in-app readouts (the shared
// `stacked-bar-readout`), never a native title.

export const SORT_OPTIONS = [['name', 'Name'], ['total', 'Total'], ['done', 'Done'], ['inProgress', 'In progress'], ['left', 'Left']];
const READOUT_WIDTH = 220;
const READOUT_LINE_HEIGHT = 16; // 64px for the usual three lines

const safeTrack = (eventName, params) => { try { trackEvent(eventName, params); } catch { /* analytics is best-effort */ } };
export const trackPeopleSort = (sort) => safeTrack('sort_changed', buildSortChangedParams('my_team_people', sort, { feature_name: 'my_team', source_surface: 'my_team' }));
const trackRowExpand = () => safeTrack('select_content', { content_type: 'my_team_person_issues', content_id: 'expand', feature_name: 'my_team', source_surface: 'my_team' });

// A pointer-positioned readout for one bar: `{lines, x, y, side}` while hovered.
export function useBarReadout() {
    const [readout, setReadout] = React.useState(null);
    const handlers = (lines) => {
        const place = (event) => setReadout({ lines, ...resolveFloatingHoverPosition({ x: event.clientX, y: event.clientY, bubbleWidth: READOUT_WIDTH, bubbleHeight: 16 + READOUT_LINE_HEIGHT * lines.length }) });
        return { onMouseEnter: place, onMouseMove: place, onMouseLeave: () => setReadout(null) };
    };
    const node = readout ? (
        <div className={`stacked-bar-readout my-team-readout is-${readout.side || 'right'}`} role="tooltip" style={{ left: `${readout.x}px`, top: `${readout.y}px` }}>
            {readout.lines.map((line, index) => (index === 0 ? <strong key={line}>{line}</strong> : <span key={line}>{line}</span>))}
        </div>
    ) : null;
    return { handlers, node };
}

export function SegmentBar({ segments, team = false, markerAt = null, readoutHandlers = {} }) {
    return (
        <span className={`story-subtasks-progress my-team-capacity-bar${team ? ' my-team-capacity-bar--team' : ''}`} {...readoutHandlers}>
            <span className="story-subtasks-progress-track">
                {segments.map((segment) => (
                    <span key={segment.key} className={`story-subtasks-progress-segment story-subtasks-progress-${segment.key === 'inProgress' || segment.key === 'taken' ? 'in-progress' : segment.key}`}
                        style={{ width: `${segment.width.toFixed(2)}%` }} data-sp={segment.sp}>
                        {team && segment.showValue ? formatPoints(segment.sp) : null}
                    </span>
                ))}
                {markerAt !== null && <span className="microbar-marker" style={{ left: `${markerAt.toFixed(2)}%` }} />}
            </span>
        </span>
    );
}

function personSegments(row, width, phase) {
    const parts = phase === 'future' ? [['taken', row.done + row.inProgress], ['left', row.left]]
        : showsOutcomes(phase) ? [['done', row.done], ['incomplete', row.incomplete || 0], ['inProgress', row.inProgress], ['left', row.left], ['killed', row.killed || 0]]
            : [['done', row.done], ['inProgress', row.inProgress], ['left', row.left]];
    return parts.filter(([, sp]) => sp > 0).map(([key, sp]) => ({ key, sp, width: width(sp) }));
}

function roleLine(row) {
    if (row.unassigned) return '';
    if (row.fromWork) return 'from work';
    if (row.notInRoster) return 'Not in current roster';
    return roleLabels(row.roles).join(' · ');
}

export function SortDropdown({ sort, onSort }) {
    const [open, setOpen] = React.useState(false);
    const hostRef = React.useRef(null);
    React.useEffect(() => {
        if (!open) return undefined;
        const close = (event) => { if (hostRef.current && !hostRef.current.contains(event.target)) setOpen(false); };
        document.addEventListener('mousedown', close);
        return () => document.removeEventListener('mousedown', close);
    }, [open]);
    const label = SORT_OPTIONS.find(([key]) => key === sort)?.[1] || 'Name';
    const choose = (key) => { setOpen(false); if (key !== sort) onSort(key); };
    const keyed = (handler) => (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); handler(); } };
    return (
        <div className="sprint-dropdown sprint-dropdown-compact my-team-people-sort" ref={hostRef}>
            <div className={`sprint-dropdown-toggle${open ? ' open' : ''}`} role="button" tabIndex={0} aria-haspopup="listbox" aria-expanded={open} aria-label="Sort People"
                onClick={() => setOpen((wasOpen) => !wasOpen)} onKeyDown={keyed(() => setOpen((wasOpen) => !wasOpen))}>
                <span>Sort: {label}</span>
                <svg viewBox="0 0 12 12" fill="currentColor" aria-hidden="true"><path d="M6 9L1 4h10z" /></svg>
            </div>
            {open && (
                <div className="sprint-dropdown-panel">
                    <div className="sprint-dropdown-list" role="listbox" aria-label="Sort People by">
                        {SORT_OPTIONS.map(([key, text]) => (
                            <div key={key} className={`sprint-dropdown-option${key === sort ? ' selected' : ''}`} role="option" aria-selected={key === sort} tabIndex={0}
                                onClick={() => choose(key)} onKeyDown={keyed(() => choose(key))}>
                                {text}
                            </div>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
}

function PersonIssues({ issues }) {
    if (!issues.length) return <div className="my-team-person-issues"><div className="my-team-person-issue is-empty">No work in this Sprint</div></div>;
    return (
        <div className="my-team-person-issues">
            {issues.map((issue) => (
                <div key={issue.key} className="my-team-person-issue">
                    <span className="epic-key">{issue.key}</span>
                    <span className="my-team-person-issue-summary" title={issue.summary}>{issue.summary}</span>
                    {issue.status && <StatusPill label={issue.status} status={issue.status} className={getIssueStatusClassName(issue.status, 'task-status')} />}
                    <b>{issue.storyPoints === null ? '—' : formatPoints(issue.storyPoints)}</b>
                </div>
            ))}
        </div>
    );
}

export default function MyTeamPeople({ rows, bars, phase, sort, viewerAccountId, highlightAccountId = null }) {
    const [expanded, setExpanded] = React.useState(() => new Set());
    const readout = useBarReadout();
    const column = sortColumn(sort);
    const ordered = orderPeople(rows.filter(showsPersonRow), viewerAccountId, sort);
    const toggle = (id) => {
        if (!expanded.has(id)) trackRowExpand();
        setExpanded((previous) => {
            const next = new Set(previous);
            if (next.has(id)) next.delete(id); else next.add(id);
            return next;
        });
    };
    return (
        <div className="my-team-people" aria-label="People">
            <div className="my-team-people-header"><span>{column.header}</span></div>
            {ordered.map((row) => {
                const id = row.unassigned ? 'unassigned' : row.accountId;
                const value = row[column.key] || 0;
                const name = row.displayName || 'Unnamed';
                const open = expanded.has(id);
                const segments = personSegments(row, bars.personWidth, phase);
                const readoutLines = [name, `Total ${formatPoints(row.total)} · Done ${formatPoints(row.done)}`, `In progress ${formatPoints(row.inProgress)} · Left ${formatPoints(row.left)}`,
                    ...(showsOutcomes(phase) && (row.incomplete || row.killed) ? [`Incomplete ${formatPoints(row.incomplete || 0)} · Killed ${formatPoints(row.killed || 0)}`] : [])];
                return (
                    <React.Fragment key={id}>
                        <div className={`my-team-people-row${row.unassigned ? ' is-unassigned' : ''}${highlightAccountId && row.accountId === highlightAccountId ? ' is-highlighted' : ''}`} role="button" tabIndex={0} aria-expanded={open}
                            data-account-id={row.accountId || ''} data-total={row.total}
                            onClick={() => toggle(id)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); toggle(id); } }}>
                            {row.unassigned
                                ? <span className="my-team-avatar is-unset" aria-hidden="true">?</span>
                                : <span className="my-team-avatar" data-tint={tintOf(row.accountId)} aria-label={[name, ...roleLabels(row.roles)].join(', ')}><PersonAvatar avatarUrl={row.avatarUrl} size={30}>{initialsOf(name)}</PersonAvatar></span>}
                            <span className="my-team-people-name">{name}{roleLine(row) && <span className="my-team-role-label">{roleLine(row)}</span>}</span>
                            {row.total + (row.killed || 0) === 0 ? <span /> : <SegmentBar segments={segments} readoutHandlers={readout.handlers(readoutLines)} />}
                            <b className={`team-stat-value${value === 0 ? ' is-zero' : ''}`}>{formatPoints(value)}</b>
                        </div>
                        {open && <PersonIssues issues={row.issues || []} />}
                    </React.Fragment>
                );
            })}
            {readout.node}
        </div>
    );
}
