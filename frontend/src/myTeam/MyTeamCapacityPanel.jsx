import * as React from 'react';
import IconButton from '../ui/IconButton.jsx';
import LoadingMark from '../ui/LoadingMark.jsx';
import LoadingRows from '../ui/LoadingRows.jsx';
import MyTeamPeople, { LoggedValue, SegmentBar, SortDropdown, trackPeopleSort, useBarReadout } from './MyTeamPeople.jsx';
import CapacityStatusLine, { CapacityTotalEditor, PencilIcon } from './StoredCapacityEditor.jsx';
import { FIRST_SAVE_NOTE } from './myTeamCapacity.js';
import { hasRenderableTickets } from './myTeamPeople.js';
import { useCapacityPaint } from './useMyTeamPerformance.js';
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

function WorklogNotice({ worklogs }) {
    const { data, status, checked, total, message, retry, acknowledge } = worklogs;
    return (
        <div className="my-team-capacity-notice" data-worklog-notice role="status">
            Eligible members · direct planning-ticket logs visible to you.{' '}
            {data && <span>Checked {new Date(data.startedAt).toLocaleString()} – {new Date(data.checkedAt).toLocaleString()}. </span>}
            {status === 'loading' && <><LoadingMark /> {data ? 'Refreshing worklogs…' : 'Checking worklogs…'}
                {Number.isInteger(checked) && total > 0 && ` ${checked} of ${total} issues checked.`}</>}
            {status === 'unavailable' && 'Worklogs unavailable.'}
            {status === 'stale' && 'Refresh incomplete.'}
            {status === 'error' && !message && 'Logged SP unavailable.'}
            {message && <span>{message}</span>}
            {retry && <button type="button" className="alert-action" onClick={retry}>Retry worklogs</button>}
            {acknowledge && <button type="button" className="alert-action" onClick={acknowledge}>I checked Jira</button>}
        </div>
    );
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
                    {model.worklogs.assignmentsKnown ? formatPoints(bars.total) : '—'} /{' '}
                    {editing
                        ? <CapacityTotalEditor inputRef={model.editorInputRef} teamName={model.teamName} branch={edit.branch} draft={edit.draft} onChange={edit.change} onSave={edit.save} onCancel={edit.discard} />
                        : capacity.value === null ? '—' : formatPoints(capacity.value)}
                    {model.worklogs.assignmentsKnown && !editing && edit.pencil.visible && (
                        <IconButton variant="secondary compact" className="team-capacity-action team-capacity-edit-action my-team-capacity-pencil" size="sm"
                            ref={pencilRef} onClick={edit.open} disabled={edit.pencil.disabled}
                            aria-label="Edit team capacity" title={edit.pencil.disabled ? (edit.pencil.reason || 'Saving is unavailable') : edit.branch === 'jira' ? 'Edit team capacity in Jira' : 'Edit team capacity (not in Jira)'}>
                            <PencilIcon />
                        </IconButton>
                    )}
                </span>
                <small>{capacity.value === null ? reason : model.worklogs.assignmentsKnown && deltaText(bars.delta)}</small>
            </b>
            <LoggedValue load={bars} />
            {readout.node}
        </div>
    );
}

export default function MyTeamCapacityPanel({ model, highlightAccountId = null }) {
    const { worklogs, sprintValue, state, cohort, stored, capacity, edit, sort, onSort, phase, rows, bars, completeness, catchUpHref, teamName } = model;
    const showRoster = Boolean(worklogs.data);
    // A held, complete cohort can paint immediately on re-entry. Refresh needs its own reply.
    const currentAssignments = !model.measurement?.refreshing || cohort.timing === model.measurement;
    useCapacityPaint(model.measurement, 'sp', currentAssignments && state === 'ready'
        && !cohort.stale && !completeness.partial && worklogs.assignmentsKnown);
    useCapacityPaint(model.measurement, 'logged', worklogs.timing === model.measurement && worklogs.status === 'ready'
        && showRoster && Number.isFinite(bars.logged));
    const head = (
        <div className="my-team-capacity-head">
            <span className="my-team-capacity-label">Capacity · {sprintValue}</span>
            {capacity.storedLabel && <span className="my-team-capacity-note">{capacity.storedLabel}</span>}
            {state === 'ready' && rows.length > 0 && <SortDropdown sort={sort} onSort={(key) => { onSort(key); trackPeopleSort(key); }} />}
        </div>
    );
    let summary = null;
    let body = null;
    if (!showRoster && state === 'loading') {
        body = <LoadingRows className="my-team-capacity-loading" ariaLabel="Loading capacity" rows={3} columns={3} />;
    } else if (!showRoster && state === 'error') {
        body = (
            <div className="my-team-message">
                <b>Assignments could not be loaded</b> The Team’s work could not be read.
                <button type="button" className="alert-action" onClick={cohort.retry}>Retry</button>
            </div>
        );
    } else {
        const noCapacity = capacity.value === null && capacity.unavailableReason === null;
        const hasWork = (showRoster && rows.length > 0) || bars.total + bars.killed > 0 || bars.logged > 0 || hasRenderableTickets(rows);
        summary = (
            <>
                {!worklogs.assignmentsKnown && <div className="my-team-capacity-notice">
                    {state === 'loading' ? 'Loading assignments…' : <>Assignments could not be loaded.
                        <button type="button" className="alert-action" onClick={cohort.retry}>Retry</button></>}
                </div>}
                {cohort.stale && (
                    <div className="my-team-capacity-notice">
                        {cohort.updatedAt ? `Last updated ${clock(cohort.updatedAt)}` : 'Could not refresh'}
                        <button type="button" className="alert-action" onClick={cohort.retry}>Retry</button>
                    </div>
                )}
                <TeamRow model={model} />
                {worklogs.assignmentsKnown && noCapacity && (
                    <div className="my-team-message">
                        <b>No capacity set for {sprintValue}</b> The bar needs a Team capacity.
                        {edit.pencil.visible && !edit.pencil.disabled && <button type="button" className="alert-action" onClick={edit.open}>Set team capacity →</button>}
                    </div>
                )}
                {/* The “at least” notice applies only to assigned totals. Logged SP has independent verification. */}
                {worklogs.assignmentsKnown && completeness.partial && (
                    <div className="my-team-capacity-notice" role="status">
                        {completeness.note}
                        {completeness.retry && <button type="button" className="alert-action" onClick={cohort.retry}>Retry</button>}
                        {!completeness.retry && catchUpHref && <a className="alert-action" href={catchUpHref}>Open in Catch Up →</a>}
                    </div>
                )}
                {hasWork && (
                    <div className="my-team-people-header">
                        <div>
                            {!bars.splitUnknown && <>
                                <span><i className="my-team-logged-assigned" />Logged on assigned tickets</span>{'　'}
                                <span><i className="my-team-logged-contributed" />Contributed to other tickets</span>
                            </>}
                        </div>
                        <span>Assigned SP</span>
                        <span>Logged SP</span>
                    </div>
                )}
            </>
        );
        body = (
            <>
                {hasWork
                    ? <MyTeamPeople worklogs={worklogs} key={model.scopeKey} rows={rows} bars={bars} phase={phase} sort={sort} viewerAccountId={model.viewerAccountId} highlightAccountId={highlightAccountId} jiraUrl={model.jiraUrl} assign={model.assign} />
                    : <div className="my-team-message">No work assigned in {sprintValue}</div>}
            </>
        );
    }
    return (
        <section className="my-team-capacity" data-worklogs={showRoster && worklogs.status === 'loading' ? 'refreshing' : worklogs.status} aria-label={`Capacity · ${sprintValue}`}>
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
                <WorklogNotice worklogs={worklogs} />
                {summary}
            </div>
            {body}
        </section>
    );
}
