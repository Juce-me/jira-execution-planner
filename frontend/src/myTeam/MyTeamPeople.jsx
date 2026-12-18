import * as React from 'react';
import PersonAvatar from '../ui/PersonAvatar.jsx';
import StatusPill from '../ui/StatusPill.jsx';
import TrackedExternalLink from '../components/TrackedExternalLink.jsx';
import IssuePersonEditor from '../issues/IssuePersonEditor.jsx';
import { buildJiraBrowseLinkAnalytics } from '../analytics/externalLinks.js';
import { getIssueStatusClassName } from '../issues/issueViewUtils.js';
import { resolveFloatingHoverPosition } from '../ui/hoverBubblePosition.js';
import { trackEvent } from '../analytics/analytics.js';
import { buildSortChangedParams } from '../analytics/dashboardAnalytics.js';
import { confirmAssignDrop, createDropGate, dropNoteState, dropTargetFor, initialsOf, orderPeople, roleLabels, runAssignDrop, showsPersonRow, tintOf } from './myTeamPeople.js';
import { myTeamDraftKey } from '../eng/issueFieldDraftKeys.js';
import StoryPointsEditor from '../issues/StoryPointsEditor.jsx';
import { storyPointsLane } from '../issues/storyPointsLane.jsx';
import { parseStoryPointsDraft } from '../eng/engIssueFieldEditUtils.js';
import { formatPoints, showsOutcomes, loggedText } from './capacityBars.js';

import MyTeamLogWork from './MyTeamLogWork.jsx';
import { SECONDS_PER_SP } from './myTeamWorklogs.js';

export const SORT_OPTIONS = [['name', 'Name'], ['total', 'Assigned SP'], ['done', 'Done'], ['inProgress', 'In progress'], ['left', 'Left'], ['logged', 'Logged SP']];
const READOUT_WIDTH = 220;
const ASSIGN_HOST = 'my_team_people';
const READOUT_LINE_HEIGHT = 22;

const safeTrack = (eventName, params) => { try { trackEvent(eventName, params); } catch { /* analytics is best-effort */ } };
export const trackPeopleSort = (sort) => safeTrack('sort_changed', buildSortChangedParams('my_team_people', sort, { feature_name: 'my_team', source_surface: 'my_team' }));
const trackRowExpand = () => safeTrack('select_content', { content_type: 'my_team_person_issues', content_id: 'expand', feature_name: 'my_team', source_surface: 'my_team' });

const segmentClass = key => 'story-subtasks-progress-' + (key === 'inProgress' || key === 'taken' ? 'in-progress' : key);
const statusLabels = { done: 'Done', inProgress: 'In progress', left: 'To do', incomplete: 'Incomplete', killed: 'Killed', taken: 'Taken' };

// Keep the anchor in state so deferred worklog data also updates an open readout.
export function useBarReadout() {
    const [anchor, setAnchor] = React.useState(null);
    const hide = () => setAnchor(null);
    return (id, segments, load, onToggle) => {
        const assigned = segments.map(({ key, sp }) => [segmentClass(key), statusLabels[key], formatPoints(sp)]);
        const logged = [
            ['my-team-logged-assigned', 'On assigned tickets', load.assignedSeconds],
            ['my-team-logged-contributed', 'Contributed', load.contributedSeconds],
        ].filter(([, , seconds]) => seconds > 0).map(([color, label, seconds]) => [color, label, loggedText(seconds)]);
        const all = [...assigned, ...logged];
        const description = all.map(([, label, value]) => label + ' ' + value + ' SP').join('. ');
        const details = anchor?.keyboard ? all : anchor?.logged ? logged : assigned;
        const point = (event) => setAnchor({ id, x: event.clientX, y: event.clientY,
            logged: Boolean(event.target.closest('.my-team-logged-strip')) });
        const focus = (event) => {
            if (!event.currentTarget.matches(':focus-visible')) return;
            const rect = event.currentTarget.getBoundingClientRect();
            setAnchor({ id, keyboard: true, x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
        };
        const position = anchor?.id === id && details.length > 0 && resolveFloatingHoverPosition({
            x: anchor.x, y: anchor.y, bubbleWidth: READOUT_WIDTH, bubbleHeight: 16 + READOUT_LINE_HEIGHT * details.length,
        });
        return {
            description,
            focusProps: {
                'aria-description': description, onFocus: focus, onBlur: hide,
                onKeyDown: (event) => {
                    if (event.key === 'Escape') hide();
                    if (onToggle && (event.key === 'Enter' || event.key === ' ')) {
                        event.preventDefault();
                        onToggle();
                    }
                },
            },
            pointerProps: { onMouseEnter: point, onMouseMove: point, onMouseLeave: hide },
            node: position && (
                <div className={`stacked-bar-readout my-team-readout is-${position.side}`} role="tooltip" style={{ left: `${position.x}px`, top: `${position.y}px` }}>
                    {details.map(([color, label, value]) => (
                        <div key={color}>
                            <i className={`stacked-bar-readout-swatch ${color}`} aria-hidden="true" />
                            <span>{label} </span><span>{value} SP</span>
                        </div>
                    ))}
                </div>
            ),
        };
    };
}

export function LoggedValue({ load }) {
    return <span className={`team-stat-value my-team-logged-value${load.logged === 0 ? ' is-zero' : ''}`}>{loggedText(load.logged, load.loggedPartial)}</span>;
}

export function SegmentBar({ segments, team = false, markerAt = null, readout, load, scale }) {
    const width = (seconds) => scale ? 100 * (seconds / SECONDS_PER_SP) / scale : 0;
    return (
        <span className="my-team-workload" role="img" aria-label="Workload" aria-description={readout.description}
            {...readout.pointerProps} {...(team ? readout.focusProps : {})} tabIndex={team ? 0 : undefined}>
            <AssignedTrack segments={segments} team={team} markerAt={markerAt} />
            {!load.unassigned && (
                <span className="my-team-logged-strip" aria-hidden="true">
                    {load.assignedSeconds > 0 && <span className="my-team-logged-assigned" style={{ width: `${width(load.assignedSeconds)}%` }} />}
                    {load.contributedSeconds > 0 && <span className="my-team-logged-contributed" style={{ width: `${width(load.contributedSeconds)}%` }} />}
                </span>
            )}
        </span>
    );
}

function AssignedTrack({ segments, team, markerAt }) {
    return (
        <span className={`story-subtasks-progress my-team-capacity-bar my-team-capacity-bar--worklogs${team ? ' my-team-capacity-bar--team' : ''}`}>
            <span className="story-subtasks-progress-track">
                {segments.map((segment) => (
                    <span key={segment.key} className={`story-subtasks-progress-segment ${segmentClass(segment.key)}`}
                        style={{ width: `${segment.width.toFixed(2)}%` }} data-sp={segment.sp} />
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

// Typed back to the value Jira holds (the editor's own `unchanged` rule): no draft is kept for it.
const sameAsShown = (text, metadata) => {
    const parsed = parseStoryPointsDraft(String(text ?? ''));
    return parsed.valid && typeof metadata?.currentValue === 'number' && parsed.value === metadata.currentValue;
};

const NOTE_ACTION_LABEL = { confirm: 'Assign anyway', discard: 'Discard', checkJira: 'Check Jira', reload: 'Reload', retry: 'Retry', dismiss: 'Dismiss', review: 'Review' };

// Only cohort tickets have drag grips. Contributor copies allow self-logging only. Unassigned tickets also support the shared
// assignee picker. Both write only that ticket's own assignee through the one field-edit controller, and the note under the ticket
// (`noteFor`) carries the deliberate recovery actions.
function PersonIssues({ issues, contributed = false, worklogs, jiraUrl, issueKind, assign, pickerEnabled, ownerAccountId, dropKey, noteFor, onNoteAction, openAssign, openStoryPoints, onDragStart, onDragEnd }) {
    const base = String(jiraUrl || '').replace(/\/+$/, '');
    const analytics = buildJiraBrowseLinkAnalytics({ issueKind: issueKind || 'epic', sourceSurface: 'my_team' });
    if (!issues.length) return null;
    const edits = assign?.fieldEdits || null;
    return (
        <div className="my-team-person-issues">
            {contributed && <h3 className="my-team-contributor-heading">Contributor Tickets</h3>}
            {issues.map((issue) => {
                const active = Boolean(edits) && edits.activeEditor?.host === ASSIGN_HOST && edits.activeEditor.issueKey === issue.key && edits.activeEditor.field === 'assignee';
                const dropped = active && dropKey === issue.key;
                const note = noteFor?.(issue.key);
                const spDraft = edits ? edits.getDraft(assign.scope, issue.key, 'storyPoints') : null;
                const spActive = Boolean(edits) && edits.activeEditor?.host === ASSIGN_HOST && edits.activeEditor.field === 'storyPoints'
                    && edits.activeEditor.draftKey === myTeamDraftKey(assign.scope, issue.key, 'storyPoints');
                const spLane = storyPointsLane({ fieldEdits: edits, active: spActive, draft: spDraft, scoped: true });
                return (
                    <React.Fragment key={issue.key}>
                        <div className="my-team-person-issue">
                            <div className="my-team-ticket-details">
                                {edits && (
                                    <span className="my-team-drag-grip" draggable aria-hidden="true" data-issue-key={issue.key}
                                        onDragStart={(event) => { event.dataTransfer.setData('text/plain', issue.key); event.dataTransfer.effectAllowed = 'move'; onDragStart({ issueKey: issue.key, ownerAccountId }); }}
                                        onDragEnd={onDragEnd}>⋮⋮</span>
                                )}
                                <span className="epic-key">
                                    {base
                                        ? <TrackedExternalLink className="task-key-link" href={`${base}/browse/${encodeURIComponent(issue.key)}`} target="_blank" rel="noopener noreferrer" analyticsMeta={analytics}>{issue.key}</TrackedExternalLink>
                                        : issue.key}
                                </span>
                                <span className="my-team-person-issue-summary" title={issue.summary}>{issue.summary}</span>
                                {edits && pickerEnabled && (
                                    <IssuePersonEditor
                                        issueKey={issue.key} field="assignee" fieldLabel="Assignee" currentValue={null} emptyLabel="Assign" triggerClassName="my-team-assign-trigger"
                                        isOpen={active && !dropped} metadata={active ? edits.metadata : null} loading={active && edits.status === 'loading'}
                                        submitting={active && ['queued', 'saving'].includes(edits.status)} pending={edits.pendingIssueKeys?.has(issue.key)}
                                        error={active ? edits.errorMessage : ''} statusMessage={active && edits.status === 'confirmed' ? 'Saved in Jira.' : ''}
                                        recoveryMode={active && edits.status === 'conflict' ? 'reload' : active && edits.status === 'unknown' ? 'check_jira' : ''}
                                        configurationChanged={active && edits.outcome?.configurationChanged === true} jiraUrl={jiraUrl}
                                        suggestions={active ? edits.suggestions : []} query={active ? edits.searchQuery : ''} searching={active && edits.searching}
                                        onOpen={() => openAssign(issue.key)}
                                        onClose={(reason) => edits.closeEditor(reason)} onReload={edits.reload} onCheckJira={edits.checkJira}
                                        onSearch={edits.search} onSelect={edits.submit}
                                    />
                                )}
                                {issue.status && <StatusPill label={issue.status} status={issue.status} className={getIssueStatusClassName(issue.status, 'task-status')} />}
                                <MyTeamLogWork issueKey={issue.key} issueId={issue.issueId} worklogs={worklogs} />
                            </div>
                            {edits ? (
                                <StoryPointsEditor
                                    issueKey={issue.key} currentValue={issue.storyPoints} isOpen={spActive} retainedDraft={spDraft ? spDraft.text : null}
                                    metadata={spActive ? edits.metadata : null} loading={spActive && edits.status === 'loading'}
                                    submitting={spActive && ['queued', 'saving'].includes(edits.status)} pending={edits.pendingIssueKeys?.has(issue.key)}
                                    error={spLane.error} statusMessage={spLane.statusMessage} lane laneActions={spLane.actions} holdOnBlur={spLane.hold}
                                    blankWhenMissing showUnit={false} formatValue={value => value == null ? '—' : String(value)} feedbackId={`story-points-people-${issue.key}`}
                                    configurationChanged={spActive && edits.outcome?.configurationChanged === true}
                                    onOpen={() => openStoryPoints(issue.key)}
                                    onClose={(reason) => { if (reason === 'escape' || reason === 'unchanged') edits.discardDraft(); edits.closeEditor(reason, edits.activeEditor?.id); }}
                                    onDraftChange={(text) => (sameAsShown(text, edits.metadata) ? edits.discardDraft() : edits.setDraft(text))}
                                    onSubmit={(value) => edits.submit(value, { editorId: edits.activeEditor?.id })} triggerClassName="task-inline-sp"
                                />
                            ) : <span className="task-inline-sp">{contributed || issue.storyPoints == null ? '—' : issue.storyPoints}</span>}
                            <span className="my-team-logged-value" title="Logged SP">{loggedText(issue.logged, issue.loggedPartial)}</span>
                        </div>
                        {note && (
                            <div className="my-team-assign-note" role={note.role}>
                                {note.text}
                                {note.actions.map((action) => (
                                    <button key={action} type="button" className="alert-action" onClick={() => onNoteAction(action, issue.key)}>{NOTE_ACTION_LABEL[action]}</button>
                                ))}
                            </div>
                        )}
                    </React.Fragment>
                );
            })}
        </div>
    );
}

export default function MyTeamPeople({ worklogs, rows, bars, phase, sort, viewerAccountId, highlightAccountId = null, jiraUrl = '', assign = null }) {
    const [expanded, setExpanded] = React.useState(() => new Set());
    // The live drag is a ref (dragstart and dragover can land in one turn); `dropOver` only paints the row under the pointer.
    const dragSource = React.useRef(null);
    const [dropOver, setDropOver] = React.useState(null);
    // One reassignment at a time: `drop` is the live (or last unconfirmed) drop, `busy` names the ticket a refused drop ran into.
    const gate = React.useRef(null);
    if (!gate.current) gate.current = createDropGate();
    const [drop, setDrop] = React.useState(null);
    const [busy, setBusy] = React.useState('');
    const edits = assign?.fieldEdits || null;
    const dropKey = drop?.key || null;
    const endDrag = () => { dragSource.current = null; setDropOver(null); };
    // The one pinned openEditor call; a drop and a "Review" of a closed draft both go through it.
    const openAssign = (key) => edits.openEditor({ issueKey: key, field: 'assignee', host: ASSIGN_HOST, issueKind: assign.issueKind, sourceSurface: 'my_team', scope: assign.scope });
    const openStoryPoints = (key) => edits.openEditor({ issueKey: key, field: 'storyPoints', host: ASSIGN_HOST, issueKind: assign.issueKind, sourceSurface: 'my_team', scope: assign.scope });
    const personOf = (row) => ({ accountId: row.accountId, displayName: row.displayName || '', avatarUrl: row.avatarUrl || null });
    // A drop opens its own scoped editor, sends the person through that editor and closes that editor only; an unconfirmed write
    // leaves the editor open with the controller's own error under the ticket until a deliberate action.
    const assignTo = async (row) => {
        const source = dragSource.current;
        endDrag();
        if (!source || !assign || !dropTargetFor(row, source)) return;
        const person = personOf(row);
        const result = await runAssignDrop({
            gate: gate.current, edits, issueKey: source.issueKey, person, ownerAtDragStart: source.ownerAccountId,
            open: () => openAssign(source.issueKey),
            onStart: (started) => { setBusy(''); setDrop({ token: started.token, key: source.issueKey, person }); },
            onEnd: (ended, outcome) => setDrop((current) => {
                if (current?.token !== ended.token) return current;
                if (outcome.status === 'unconfirmed') return { ...current, editorId: outcome.editor.id };
                if (outcome.status === 'review') return { ...current, editorId: outcome.editor.id, review: { currentName: outcome.current?.displayName || '', targetName: person.displayName } };
                return null;
            }),
        });
        if (result.status === 'busy') setBusy(result.busyKey);
    };
    const active = (key) => Boolean(edits) && edits.activeEditor?.host === ASSIGN_HOST && edits.activeEditor.issueKey === key && edits.activeEditor.field === 'assignee';
    const noteFor = (key) => {
        if (!edits) return null;
        if (active(key)) {
            const isDrop = drop?.key === key;
            if (!isDrop) return null; // the picker's own editor shows its own state
            return dropNoteState({ review: isDrop ? drop.review : null, status: edits.status, draft: edits.draft || null, errorMessage: edits.errorMessage || '', saving: ['queued', 'saving'].includes(edits.status) });
        }
        const closed = assign.scope && edits.getDraft ? edits.getDraft(assign.scope, key, 'assignee') : null;
        return closed ? dropNoteState({ closedDraft: closed }) : null;
    };
    const onNoteAction = async (action, key) => {
        if (action === 'confirm') {
            if (drop?.person && drop.editorId && drop.key === key) {
                const outcome = await confirmAssignDrop({ edits, gate: gate.current, issueKey: key, editorId: drop.editorId, person: drop.person });
                if (outcome === 'busy') setBusy(gate.current.current()?.issueKey || '');
                else setDrop((current) => (outcome === 'confirmed' || outcome === 'superseded' ? null : current ? { ...current, review: null } : current));
            }
        } else if (action === 'discard' || action === 'dismiss') {
            if (action === 'discard' && active(key)) edits.discardDraft();
            edits.closeEditor(undefined, drop?.editorId);
            setDrop(null);
        } else if (action === 'checkJira') edits.checkJira();
        else if (action === 'reload') edits.reload();
        else if (action === 'retry') {
            const holder = gate.current.current();
            if (holder) setBusy(holder.issueKey); else edits.retryDraft(drop?.person);
        }
        else if (action === 'review') {
            // A reviewed closed draft (after a Team or Sprint return) has no live drop: rebuild it from the draft's own person.
            const closed = assign.scope && edits.getDraft ? edits.getDraft(assign.scope, key, 'assignee') : null;
            const opening = openAssign(key);
            const editor = edits.getState().activeEditor;
            if (closed?.submittedValue && editor?.issueKey === key) setDrop({ token: null, key, person: closed.submittedValue, editorId: editor.id });
            await opening;
        }
    };
    const barReadout = useBarReadout();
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
            {busy && <div className="my-team-assign-note" role="status">Saving {busy}. Drop again when it finishes.</div>}
            {ordered.map((row) => {
                const id = row.unassigned ? 'unassigned' : row.accountId;
                const value = row.total;
                const name = row.displayName || 'Unnamed';
                const expandable = row.issues.length + row.contributions.length > 0;
                const open = expandable && expanded.has(id);
                const segments = personSegments(row, bars.personWidth, phase);
                const readout = barReadout(id, segments, row, () => toggle(id));
                return (
                    <React.Fragment key={id}>
                        <div className={`my-team-people-row${row.unassigned ? ' is-unassigned' : ''}${highlightAccountId && row.accountId === highlightAccountId ? ' is-highlighted' : ''}${dropOver === id ? ' is-drop-target' : ''}`} role={expandable ? 'button' : undefined} tabIndex={expandable ? 0 : undefined} aria-expanded={expandable ? open : undefined}
                            {...(expandable ? readout.focusProps : {})}
                            data-account-id={row.accountId || ''} data-total={row.total}
                            onDragOver={assign ? (event) => { if (!dropTargetFor(row, dragSource.current)) return; event.preventDefault(); event.dataTransfer.dropEffect = 'move'; if (dropOver !== id) setDropOver(id); } : undefined}
                            onDragLeave={assign ? (event) => { if (!event.currentTarget.contains(event.relatedTarget)) setDropOver((current) => (current === id ? null : current)); } : undefined}
                            onDrop={assign ? (event) => { if (!dropTargetFor(row, dragSource.current)) return; event.preventDefault(); void assignTo(row); } : undefined}
                            onClick={expandable ? () => toggle(id) : undefined}>
                            {row.unassigned
                                ? <span className="my-team-avatar is-unset" aria-hidden="true">?</span>
                                : <span className="my-team-avatar" data-tint={tintOf(row.accountId)} aria-label={[name, ...roleLabels(row.roles)].join(', ')}><PersonAvatar avatarUrl={row.avatarUrl} size={30}>{initialsOf(name)}</PersonAvatar></span>}
                            <span className="my-team-people-name">{expandable && <svg width="12" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d={open ? 'M1 3L5 7L9 3' : 'M3 1L7 5L3 9'} stroke="currentColor" fill="none" /></svg>}{name}{roleLine(row) && <span className="my-team-role-label">{roleLine(row)}</span>}</span>
                            {segments.length === 0 && !row.logged ? <span /> : <SegmentBar segments={segments} load={row} scale={bars.personScale} readout={readout} />}
                            <b className={`team-stat-value${value === 0 ? ' is-zero' : ''}`}>{formatPoints(value)}</b>
                            <LoggedValue load={row} />
                        </div>
                        {readout.node}
                        {open && <PersonIssues issues={row.issues} worklogs={worklogs} jiraUrl={jiraUrl} issueKind={assign?.issueKind} assign={assign} pickerEnabled={Boolean(row.unassigned)} ownerAccountId={row.unassigned ? '' : row.accountId || ''} dropKey={dropKey} noteFor={noteFor} openAssign={openAssign} openStoryPoints={openStoryPoints} onNoteAction={onNoteAction} onDragStart={(source) => { dragSource.current = source; }} onDragEnd={endDrag} />}
                        {open && <PersonIssues contributed issues={row.contributions} jiraUrl={jiraUrl} issueKind={assign?.issueKind} worklogs={worklogs} />}
                    </React.Fragment>
                );
            })}
        </div>
    );
}
