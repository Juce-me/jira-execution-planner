import * as React from 'react';
import IconButton from '../ui/IconButton.jsx';
import LoadingRows from '../ui/LoadingRows.jsx';
import MyTeamPeople, { SegmentBar, SortDropdown, trackPeopleSort, useBarReadout } from './MyTeamPeople.jsx';
import StoredCapacityEditor, { PencilIcon } from './StoredCapacityEditor.jsx';
import { FIRST_SAVE_NOTE } from './myTeamCapacity.js';
import { hasRenderableTickets } from './myTeamPeople.js';
import { formatPoints, showsOutcomes } from './capacityBars.js';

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

function teamReadoutLines(bars, phase) {
    const byKey = Object.fromEntries(bars.segments.map((segment) => [segment.key, segment.sp]));
    const parts = phase === 'future'
        ? `Taken ${formatPoints(byKey.taken || 0)} · Rest ${formatPoints(byKey.left || 0)}`
        : `Done ${formatPoints(byKey.done || 0)} · In progress ${formatPoints(byKey.inProgress || 0)} · Left ${formatPoints(byKey.left || 0)}`;
    const outcomes = showsOutcomes(phase) && (byKey.incomplete || byKey.killed) ? [`Incomplete ${formatPoints(byKey.incomplete || 0)} · Killed ${formatPoints(byKey.killed || 0)}`] : [];
    const delta = bars.delta?.kind === 'free' ? `Free ${formatPoints(bars.delta.sp)}` : bars.delta?.kind === 'over' ? `Over by ${formatPoints(bars.delta.sp)}` : null;
    return ['Team', parts, ...outcomes, ...(delta ? [delta] : [])];
}

function TeamRow({ model }) {
    const { bars, capacity, phase } = model;
    const readout = useBarReadout();
    const over = bars.delta?.kind === 'over';
    const reason = capacity.value === null ? REASON_TEXT[capacity.unavailableReason] || '' : '';
    return (
        <div className="my-team-people-row my-team-people-row--team">
            <span className="my-team-people-team-label">Team</span>
            <SegmentBar team segments={bars.segments} markerAt={bars.markerAt} readoutHandlers={readout.handlers(teamReadoutLines(bars, phase))} />
            <b className={`team-stat-value my-team-capacity-total${over ? ' is-over' : ''}`}>
                {formatPoints(bars.total)} / {capacity.value === null ? '—' : formatPoints(capacity.value)}
                <small>{capacity.value === null ? reason : deltaText(bars.delta)}</small>
            </b>
            {readout.node}
        </div>
    );
}

export default function MyTeamCapacityPanel({ model, highlightAccountId = null }) {
    const { sprintValue, state, cohort, stored, capacity, pencil, sort, onSort, phase, rows, bars, completeness, catchUpHref, teamName } = model;
    const draft = stored.draft;
    // Pre-filled with the shown number: the stored one, else the ticket's value when it is the only number (mock cap-editor-open).
    const openEditor = () => stored.open(capacity.source === 'ticket' ? capacity.value : null);
    const editorContext = `Team capacity (not in Jira), Story Points${capacity.source === 'inherited' && capacity.storedLabel ? ` · ${capacity.storedLabel}` : ''}`;
    const head = (
        <div className="my-team-capacity-head">
            <span className="my-team-capacity-label">Capacity · {sprintValue}</span>
            {pencil.visible && (
                <IconButton variant="secondary compact" className="team-capacity-action team-capacity-edit-action my-team-capacity-pencil" size="sm"
                    onClick={openEditor} disabled={pencil.disabled}
                    aria-label="Edit team capacity" title={pencil.disabled ? (pencil.reason || 'Saving is unavailable') : 'Edit team capacity (not in Jira)'}>
                    <PencilIcon />
                </IconButton>
            )}
            {capacity.storedLabel && <span className="my-team-capacity-note">{capacity.storedLabel}</span>}
            {state === 'ready' && rows.length > 0 && <SortDropdown sort={sort} onSort={(key) => { onSort(key); trackPeopleSort(key); }} />}
        </div>
    );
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
        const hasWork = bars.total + bars.killed > 0 || hasRenderableTickets(rows);
        body = (
            <>
                {cohort.stale && (
                    <div className="my-team-capacity-notice">
                        {cohort.updatedAt ? `Last updated ${clock(cohort.updatedAt)}` : 'Could not refresh'}
                        <button type="button" className="alert-action" onClick={cohort.retry}>Retry</button>
                    </div>
                )}
                {noCapacity ? (
                    <div className="my-team-message">
                        <b>No capacity set for {sprintValue}</b> The bar needs a Team capacity.
                        {pencil.visible && !pencil.disabled && <button type="button" className="alert-action" onClick={openEditor}>Set team capacity →</button>}
                    </div>
                ) : <TeamRow model={model} />}
                {/* The partial note sits below the Team row and carries the "at least" wording for every total (mock cap-partial-*). */}
                {completeness.partial && (
                    <div className="my-team-capacity-notice" role="status">
                        {completeness.note}
                        {completeness.retry && <button type="button" className="alert-action" onClick={cohort.retry}>Retry</button>}
                        {!completeness.retry && catchUpHref && <a className="alert-action" href={catchUpHref}>Open in Catch Up →</a>}
                    </div>
                )}
                {hasWork
                    ? <MyTeamPeople key={model.scopeKey} rows={rows} bars={bars} phase={phase} sort={sort} viewerAccountId={model.viewerAccountId} highlightAccountId={highlightAccountId} jiraUrl={model.jiraUrl} assign={model.assign} />
                    : <div className="my-team-message">No work assigned in {sprintValue}</div>}
            </>
        );
    }
    return (
        <section className="my-team-capacity" aria-label={`Capacity · ${sprintValue}`}>
            {head}
            {draft && (
                <StoredCapacityEditor
                    inputRef={model.editorInputRef}
                    teamName={teamName}
                    draft={draft}
                    context={editorContext}
                    firstSaveNote={capacity.source === 'inherited' ? FIRST_SAVE_NOTE : ''}
                    onChange={stored.change}
                    onSave={stored.save}
                    onCancel={stored.discard}
                    onRetry={stored.retry}
                    onCheckAgain={stored.checkAgain}
                    onDiscard={stored.discard}
                />
            )}
            {stored.doc?.status === 'error' && (
                <div className="my-team-capacity-notice">
                    Stored number could not be read.
                    <button type="button" className="alert-action" onClick={stored.retryRead}>Retry</button>
                </div>
            )}
            {body}
        </section>
    );
}
