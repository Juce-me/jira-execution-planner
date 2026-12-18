import * as React from 'react';
import IconButton from '../ui/IconButton.jsx';
import LoadingRows from '../ui/LoadingRows.jsx';
import MyTeamPeople, { LoggedValue, SegmentBar, SortDropdown, trackPeopleSort, useBarReadout } from './MyTeamPeople.jsx';
import CapacityStatusLine, { CapacityTotalEditor, PencilIcon } from './StoredCapacityEditor.jsx';
import { FIRST_SAVE_NOTE } from './myTeamCapacity.js';
import { hasRenderableTickets } from './myTeamPeople.js';
import { formatPoints } from './capacityBars.js';

// The My Team Capacity and People block (#311 Task 4, spec sections 6, 8 and 12; approved mock 03-capacity-people). It owns
// its loading, held-data and retry states independently of the strip: a failed block shows Retry beside a healthy strip.
// The scope label names the rendered Sprint (always an admitted one: a value no catalog holds opens on the current Sprint).

const REASON_TEXT = {
    capacity_unavailable: 'Capacity project not visible to you',
    failed: 'Team capacity could not be read',
    duplicate: 'Choose the capacity ticket above',
    ticket_unreadable: 'Capacity ticket unreadable',
    incomplete: 'Capacity ticket search incomplete',
    unresolved_name: 'No capacity ticket can be matched',
    candidates_unavailable: 'Capacity ticket could not be checked',
    stored_unreadable: 'Stored number unavailable',
    stored_failed: 'Stored number could not be read',
    loading: 'Loading capacity…',
};

const clock = (time) => { const date = new Date(time); return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`; };

function deltaText(delta) {
    if (!delta) return '';
    if (delta.kind === 'free') return `${formatPoints(delta.sp)} SP free`;
    if (delta.kind === 'equal') return 'At capacity';
    if (delta.kind === 'over') return `${formatPoints(delta.sp)} SP over`;
    return 'No capacity (0)';
}

function incompleteNotice(reasons = []) {
    if (reasons.includes('deadline')) return 'Some worklogs timed out.';
    if (reasons.includes('detail_limit')) return 'Some tickets still need worklog details.';
    if (reasons.includes('issue_limit') || reasons.includes('search_limit')) return 'Worklog search reached its ticket or page limit.';
    if (reasons.includes('worklog_restricted')) return 'Jira restricted access to some worklogs.';
    if (reasons.includes('roster_partial')) return 'The team roster is incomplete.';
    return 'Logged totals are incomplete.';
}

function TeamRow({ model }) {
    const { bars, capacity } = model;
    const barReadout = useBarReadout();
    const readout = barReadout('team', bars.segments, bars);
    const over = bars.delta?.kind === 'over';
    const reason = capacity.value === null ? REASON_TEXT[capacity.unavailableReason] || '' : '';
    const { edit } = model;
    const editing = Boolean(edit.draft?.open);
    // Closing the editor (save, Escape or Discard) returns focus to the pencil that opened it.
    const pencilRef = React.useRef(null);
    const wasEditing = React.useRef(false);
    React.useEffect(() => { if (wasEditing.current && !editing) pencilRef.current?.focus(); wasEditing.current = editing; }, [editing]);
    return (
        <div className="my-team-people-row my-team-people-row--team">
            <span className="my-team-people-team-label">Team</span>
            <SegmentBar team segments={bars.segments} markerAt={bars.markerAt} load={bars} scale={bars.teamScale} readout={readout} />
            <b className={`team-stat-value my-team-capacity-total${over ? ' is-over' : ''}`}>
                <span className="my-team-capacity-figure">
                    {formatPoints(bars.total)} /{' '}
                    {editing
                        ? <CapacityTotalEditor inputRef={model.editorInputRef} teamName={model.teamName} branch={edit.branch} draft={edit.draft} onChange={edit.change} onSave={edit.save} onCancel={edit.discard} />
                        : capacity.value === null ? '—' : formatPoints(capacity.value)}
                    {!editing && edit.pencil.visible && (
                        <IconButton variant="secondary compact" className="team-capacity-action team-capacity-edit-action my-team-capacity-pencil" size="sm"
                            ref={pencilRef} onClick={edit.open} disabled={edit.pencil.disabled}
                            aria-label="Edit team capacity" title={edit.pencil.disabled ? (edit.pencil.reason || 'Saving is unavailable') : edit.branch === 'jira' ? 'Edit team capacity in Jira' : 'Edit team capacity (not in Jira)'}>
                            <PencilIcon />
                        </IconButton>
                    )}
                </span>
                <small>{capacity.value === null ? reason : deltaText(bars.delta)}</small>
            </b>
            <LoggedValue load={bars} />
            {readout.node}
        </div>
    );
}

export default function MyTeamCapacityPanel({ model, highlightAccountId = null }) {
    const { worklogs, sprintValue, state, cohort, stored, capacity, edit, sort, onSort, phase, rows, bars, completeness, catchUpHref, teamName } = model;
    const [expandedScope, setExpandedScope] = React.useState(null);
    const head = (
        <div className="my-team-capacity-head">
            <span className="my-team-capacity-label">Capacity · {sprintValue}</span>
            {capacity.storedLabel && <span className="my-team-capacity-note">{capacity.storedLabel}</span>}
            {state === 'ready' && rows.length > 0 && <SortDropdown sort={sort} onSort={(key) => { onSort(key); trackPeopleSort(key); }} />}
        </div>
    );
    let summary = null;
    let body = null;
    if (state === 'loading') {
        body = <LoadingRows className="my-team-capacity-loading" ariaLabel="Loading capacity" rows={3} columns={3} />;
    } else if (state === 'error') {
        body = (
            <div className="my-team-message">
                <b>Capacity and People could not be loaded</b> The Team’s work could not be read.
                <button type="button" className="alert-action" onClick={cohort.retry}>Retry</button>
            </div>
        );
    } else {
        const noCapacity = capacity.value === null && capacity.unavailableReason === null;
        const hasWork = bars.total + bars.killed > 0 || bars.logged > 0 || hasRenderableTickets(rows);
        const partial = hasWork && bars.loggedPartial && !!worklogs.data;
        const expanded = partial && expandedScope === model.scopeKey;
        const notice = (
            <div className="my-team-capacity-notice" data-worklog-notice role="status">
                Logged SP includes only worklogs visible to you.{' '}
                {worklogs.status === 'loading' && 'Loading worklogs…'}
                {worklogs.status === 'unavailable' && 'Worklogs unavailable.'}
                {worklogs.status === 'stale' && 'Showing stale worklogs.'}
                {worklogs.status === 'error' && !worklogs.message && 'Worklogs could not be loaded.'}
                {worklogs.data && bars.loggedPartial && worklogs.status === 'ready' && incompleteNotice(worklogs.data.reasons)}
                {worklogs.message && <span>{worklogs.message}</span>}
                {(worklogs.retry || (bars.loggedPartial && worklogs.retryCoverage)) && <button type="button" className="alert-action" onClick={worklogs.retry || worklogs.retryCoverage}>Retry worklogs</button>}
                {worklogs.acknowledge && <button type="button" className="alert-action" onClick={worklogs.acknowledge}>I checked Jira</button>}
            </div>
        );
        summary = (
            <>
                {cohort.stale && (
                    <div className="my-team-capacity-notice">
                        {cohort.updatedAt ? `Last updated ${clock(cohort.updatedAt)}` : 'Could not refresh'}
                        <button type="button" className="alert-action" onClick={cohort.retry}>Retry</button>
                    </div>
                )}
                <TeamRow model={model} />
                {noCapacity && (
                    <div className="my-team-message">
                        <b>No capacity set for {sprintValue}</b> The bar needs a Team capacity.
                        {edit.pencil.visible && !edit.pencil.disabled && <button type="button" className="alert-action" onClick={edit.open}>Set team capacity →</button>}
                    </div>
                )}
                {/* The partial note sits below the Team row and carries the "at least" wording for every total (mock cap-partial-*). */}
                {completeness.partial && (
                    <div className="my-team-capacity-notice" role="status">
                        {completeness.note}
                        {completeness.retry && <button type="button" className="alert-action" onClick={cohort.retry}>Retry</button>}
                        {!completeness.retry && catchUpHref && <a className="alert-action" href={catchUpHref}>Open in Catch Up →</a>}
                    </div>
                )}
                {hasWork && (
                    <div className="my-team-people-header">
                        <div>
                            <span><i className="my-team-logged-assigned" />Logged on assigned tickets</span>{'　'}
                            <span><i className="my-team-logged-contributed" />Contributed to other tickets</span>
                        </div>
                        <span>Assigned SP</span>
                        <span>Logged SP{partial && (
                            <button type="button" className="alert-action" aria-expanded={expanded}
                                onClick={() => setExpandedScope(expanded ? null : model.scopeKey)}>Partial</button>
                        )}</span>
                    </div>
                )}
                {expanded && notice}
            </>
        );
        body = (
            <>
                {hasWork
                    ? <MyTeamPeople worklogs={worklogs} key={model.scopeKey} rows={rows} bars={bars} phase={phase} sort={sort} viewerAccountId={model.viewerAccountId} highlightAccountId={highlightAccountId} jiraUrl={model.jiraUrl} assign={model.assign} />
                    : <div className="my-team-message">No work assigned in {sprintValue}</div>}
                {!expanded && notice}
            </>
        );
    }
    return (
        <section className="my-team-capacity" data-worklogs={worklogs.status} aria-label={`Capacity · ${sprintValue}`}>
            <div data-capacity-summary>
                {head}
                <CapacityStatusLine draft={edit.draft} branch={edit.branch} firstSaveNote={capacity.source === 'inherited' ? FIRST_SAVE_NOTE : ''}
                    onRetry={edit.retry} onCheckAgain={edit.checkAgain} onDiscard={edit.discard} />
                {stored.doc?.status === 'error' && (
                    <div className="my-team-capacity-notice">
                        Stored number could not be read.
                        <button type="button" className="alert-action" onClick={stored.retryRead}>Retry</button>
                    </div>
                )}
                {summary}
            </div>
            {body}
        </section>
    );
}
