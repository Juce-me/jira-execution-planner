import { getEngReadingPresentation, subscribeEngReading, projectEngTableReadingOrder, setEngReadingTableRows, releaseEngReadingContext } from './engReadingAnchor.js';
import * as React from 'react';
import IssueCard from '../issues/IssueCard.jsx';
import { createPortal } from 'react-dom';
import ReviewColumnPopover from './PlanningPopover.jsx';
import TrackedExternalLink from '../components/TrackedExternalLink.jsx';
import JiraMarkIcon from '../ui/JiraMarkIcon.jsx';
import { buildJiraBrowseLinkAnalytics, buildJiraCreateLinkAnalytics } from '../analytics/externalLinks.js';
import { buildJiraCreateEpicUrl, planningEpicDefaults } from './jiraCreateLink.js';
import { jiraCreateTargetBoundary, useJiraCreateTargets } from './jiraCreateTarget.js';
import { planningRowId, reviewCellKey, newReviewColumnId, formatReviewDisplay, insertColumnId, nativeAnchorFor, DEFAULT_REVIEW_HIDDEN_COLUMNS, REVIEW_LIMIT_MESSAGES } from './planningReviewTableModel.js';
import { isInheritedHintDismissed } from './usePlanningGroupScope.js';
import SegmentedControl from '../ui/SegmentedControl.jsx';
import EpicRefreshButton from '../ui/EpicRefreshButton.jsx';
import IconButton from '../ui/IconButton.jsx';
import StatusPill from '../ui/StatusPill.jsx';
import { PersonAvatarSlot } from '../ui/PersonAvatar.jsx';
import EpicHeaderValueReadout from './EpicHeaderValueReadout.jsx';
import { withoutReadout } from '../issues/PriorityIcon.jsx';
import PlanningReviewBoundaryPlus from './PlanningReviewBoundaryPlus.jsx';
import PlanningReviewColumnMenu from './PlanningReviewColumnMenu.jsx';
import PlanningReviewStateCluster from './PlanningReviewStateCluster.jsx';
import PlanningReviewDerivedCell from './PlanningReviewDerivedCell.jsx';
import { usePlanningRefreshRows, usePlanningRowMotion } from './usePlanningRowMotion.js';
import { takeInitialPlanningRowMode } from '../shareView/store.js';
import { takeInitialPlanningSort } from '../shareView/store.js';
import { peekInitialPlanningRowMode } from '../shareView/store.js';
import { publishPlanningRowMode, publishPlanningSort, getRememberedPlanningSort, rememberPlanningSort, getRememberedPlanningRowMode, syncRememberedPlanningRowMode } from './planningRowModeChannel.js';
import { getIssueStatusClassName } from '../issues/issueViewUtils.js';
import { reviewLabels, reviewRowIssueKind } from './planningReviewKinds.js';
import { isCombinedWorkModel, resolveEntityNames } from './engWorkModel.js';
import { planningRelatedKeys, PLANNING_DETAILS_CATEGORIES } from './planningRowDetailsModel.js';
import { buildPlanningReviewRows, buildPlanningReviewColumns, planningReviewChildRows, planningReviewRequirementRows, planningReviewHasChildRows, PLANNING_REVIEW_CHILD_COLUMNS, hasZeroStoryPoints, planningReviewZeroChildren, reviewSelectionState, reviewValue, selectedStoryPoints, sortPlanningReviewRows, planningReviewTotals } from './planningReviewTableModel.js';

// Column widths a user drags to; the server stores them in the layout and rejects anything outside this range.
const MIN_COLUMN_WIDTH = 80;
const MAX_COLUMN_WIDTH = 720;
// Summary starts at 300px and may only grow from there: narrower would clip its title beside the row actions.
const MIN_SUMMARY_WIDTH = 220;

function TrimmedValue({ value, children = value }) {
    const editable = React.isValidElement(children) && typeof children.props.onOpen === 'function';
    return <EpicHeaderValueReadout value={value} suppressed={editable && children.props.isOpen}
        measureSelector={editable ? '.issue-summary-editor-trigger' : ''} nativeSelector={editable ? '.issue-summary-editor-trigger' : ''}>
        {({ discoveryProps }) => <span {...discoveryProps} tabIndex={editable ? undefined : discoveryProps.tabIndex} className="planning-review-truncated-value">{children}</span>}
    </EpicHeaderValueReadout>;
}

// A derived column is named after its source kind, everywhere its label appears, so twin labels stay distinguishable.
// Role names follow the configuration: `story` rows are the child level (Story, or Epic in the combined model), `epic` rows the parent level.
const ReviewLabelsContext = React.createContext(reviewLabels());
const derivedKind = (column, labels) => column.rowKind === 'story' ? `${labels.child} property` : `${labels.parent} property`;
const columnName = (column, labels) => column.derived ? `${column.label}, ${derivedKind(column, labels)}` : column.label;
const derivedSentence = (column, labels) => column.rowKind === 'story'
    ? `${labels.child} property, summed from this ${labels.parent}'s ${labels.childPlural} in this Sprint and the current filters`
    : `${labels.parent} property, inherited from the parent ${labels.parent}`;

// The superscript initial of the source level (S or E in Legacy, E or I in the combined model) beside a derived column's heading: a zero-height button whose 24px hit area is its ::before,
// so the 32px header and the label's alignment edge stay put. Only the copy the user can reach is focusable; the other
// is hidden and suppressed, so one readout exists across the dock flip.
function DerivedMarker({ column, docked }) {
    const descriptionId = `planning-review-derived-${React.useId().replace(/:/g, '')}`;
    const labels = React.useContext(ReviewLabelsContext);
    const sentence = derivedSentence(column, labels);
    return <EpicHeaderValueReadout value={sentence} alwaysOn suppressed={docked}>
        {({ triggerRef, pointerProps, focusProps, pinProps }) => <>
            <button ref={triggerRef} type="button" className="planning-review-derived-marker" tabIndex={docked ? -1 : undefined} aria-hidden={docked ? true : undefined}
                aria-label={columnName(column, labels)} aria-describedby={descriptionId} {...pointerProps} {...focusProps} {...pinProps}><span>{column.rowKind === 'story' ? labels.child[0] : labels.parent[0]}</span></button>
            <span id={descriptionId} className="planning-review-sr-only">{sentence}</span>
        </>}
    </EpicHeaderValueReadout>;
}

// The one Summary-line trigger of a row, pinned to the cell's right edge: its readout lists only what applies, from data already loaded
// (no request). An Epic still waiting for children shows the warning pill; a parent whose children all lack points, or a Story without
// points, shows the Missing Story Points alert icon (the same icon and ink as that alert category); every other row shows the (i) glyph.
// A row never carries two triggers.
const MISSING_TEAMS_SHOWN = 5;
const RELATED_KEYS_SHOWN = 5;
const RELATED_LABELS = { 'depends-on': 'Depends on', dependents: 'Dependents', 'blocked-by': 'Blocked by', blocks: 'Blocks' };
function missingChildrenSentence(requirements, labels) {
    const count = requirements.length;
    const teams = [...new Set(requirements.map(item => item.team?.name || 'Unknown Team'))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    const shown = teams.slice(0, MISSING_TEAMS_SHOWN).join(', ');
    return `${count} ${count === 1 ? labels.child : labels.childPlural} missing: ${shown}${teams.length > MISSING_TEAMS_SHOWN ? ` +${teams.length - MISSING_TEAMS_SHOWN} more` : ''}`;
}
function planningRowInfoLines(row, labels, dependencyData, dependencyIncomplete, expanded) {
    const lines = [];
    const zeroChildren = planningReviewZeroChildren(row);
    if (zeroChildren) lines.push(`${zeroChildren} ${zeroChildren === 1 ? `${labels.child} has` : `${labels.childPlural} have`} no Story Points: ${expanded ? 'type a number in each row below, click to hide them' : 'click to show them'}`);
    if (hasZeroStoryPoints(row)) lines.push('Missing Story Points: type a number in this row');
    if (row.rowKind === 'epic' && row.requirements?.length) lines.push(missingChildrenSentence(row.requirements, labels));
    const related = [];
    for (const category of PLANNING_DETAILS_CATEGORIES) {
        const keys = planningRelatedKeys(dependencyData, row.key, category);
        if (keys.length) related.push(`${RELATED_LABELS[category]}: ${keys.slice(0, RELATED_KEYS_SHOWN).join(', ')}${keys.length > RELATED_KEYS_SHOWN ? `, +${keys.length - RELATED_KEYS_SHOWN} more` : ''}`);
    }
    if (related.length && dependencyIncomplete) related[related.length - 1] += ' (may be incomplete)';
    lines.push(...related);
    const fields = row.issue?.fields || row.issue || {};
    if (fields.subtaskSummary?.total > 0) lines.push(`Subtasks: ${fields.subtaskSummary.done || 0} of ${fields.subtaskSummary.total} done`);
    const updated = fields.updated ? new Date(fields.updated) : null;
    if (updated && !Number.isNaN(updated.getTime())) lines.push(`Updated: ${updated.toLocaleDateString('en-CA')}`);
    return lines;
}
// Clicking the alert or the missing-children pill acts on what the readout says: a parent shows its rows (the real children, then a
// placeholder per awaited child) and a second click hides them again; a Story row focuses its own points input, which opens the same inline editor a click on the number does.
function PlanningRowInfo({ row, labels, dependencyData = {}, dependencyIncomplete = false, expanded = false, onToggleChildren }) {
    const lines = planningRowInfoLines(row, labels, dependencyData, dependencyIncomplete, expanded);
    if (!lines.length) return null;
    const missing = row.rowKind === 'epic' && row.requirements?.length > 0;
    const parentAlert = planningReviewZeroChildren(row) > 0;
    const alert = parentAlert || hasZeroStoryPoints(row);
    const value = lines.map((line, index) => <React.Fragment key={index}>{index > 0 && <br />}{line}</React.Fragment>);
    const act = event => {
        if (parentAlert) onToggleChildren?.(row.key);
        else if (hasZeroStoryPoints(row)) {
            const input = event.currentTarget.closest('tr')?.querySelector('td.planning-review-storyPoints input.story-points-editor');
            if (input) { input.focus({ preventScroll: true }); input.select(); }
        }
    };
    return <EpicHeaderValueReadout value={value} alwaysOn>
        {({ triggerRef, pointerProps, focusProps, pinProps }) => missing
            ? <span ref={triggerRef} data-planning-row-info className="planning-review-awaiting-trigger" tabIndex={0} aria-label={lines.join('. ')} {...pointerProps} {...focusProps} {...pinProps}
                onClick={event => { onToggleChildren?.(row.key); pinProps.onClick?.(event); }}>
                <StatusPill className={getIssueStatusClassName('Pending', 'planning-review-awaiting')} label={<><span className="planning-review-awaiting-icon" aria-hidden="true">⚠️</span>{row.requirements.length}</>} />
            </span>
            : <span data-planning-row-info={alert ? 'alert' : ''} style={{ position: 'relative', height: 0, flex: '0 0 24px' }}>
                <IconButton ref={triggerRef} size="sm" className={`planning-review-column-action${alert ? ' planning-review-alert' : ''}`} style={{ position: 'absolute', top: -12, left: 0 }} aria-label={lines.join('. ')} {...pointerProps} {...focusProps} {...pinProps}
                    onClick={event => { event.stopPropagation(); if (alert) act(event); if (parentAlert || !alert) pinProps.onClick(event); }}>
                    {alert ? <svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.5" fill="currentColor" /><path d="M8 4.6v4.2M8 11.3v.1" fill="none" strokeWidth="1.7" strokeLinecap="round" style={{ stroke: 'var(--bg-primary)' }} /></svg>
                        : <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" aria-hidden="true"><circle cx="8" cy="8" r="5.5" /><path d="M8 7.5v3M8 5.1v.1" /></svg>}
                </IconButton>
            </span>}
    </EpicHeaderValueReadout>;
}

// A parent's expander at the start of its Summary line, like a tree row's: a native button, the only control for opening its children.
function ChildrenToggle({ row, open, onToggle, labels }) {
    return <button type="button" className="planning-review-expand" aria-expanded={open} aria-label={`${open ? 'Hide' : 'Show'} ${labels.childPlural} of ${row.key}`} onClick={() => onToggle(row.key)}>
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={open ? 'M4 6l4 4 4-4' : 'M6 4l4 4-4 4'} /></svg>
    </button>;
}

function Selection({ row, selectedKeys, onToggleStory, onSelectStories, disabled = false }) {
    const state = reviewSelectionState(row, selectedKeys);
    const input = React.useRef(null);
    React.useEffect(() => { if (input.current) input.current.indeterminate = state.mixed; }, [state.mixed]);
    return <input ref={input} type="checkbox" checked={state.checked} disabled={state.disabled || disabled} aria-label={`Select ${row.key || row.summary}`} onChange={event => row.rowKind === 'story' ? onToggleStory?.(row.issue) : onSelectStories?.(state.tasks, event.target.checked)} />;
}

function CustomCell({ row, column, review, editing, setEditing, focusNew, onHold }) {
    const stored = reviewValue(row, { ...column, custom: true }, review.cells);
    const value = column.type === 'number' ? formatReviewDisplay(stored) : stored;
    const persistedInput = review.drafts?.[reviewCellKey(row.rowKind, row.issueId, column.id)]?.input;
    const [draft, setDraft] = React.useState(persistedInput ?? value ?? '');
    const [error, setError] = React.useState('');
    const ref = React.useRef(null);
    const initialInput = React.useRef(persistedInput ?? value ?? '');
    const cancelBlur = React.useRef(false);
    const holding = React.useRef(false);
    // The row is held while this input has focus, so a reorder or a filter change cannot unmount it; blur, unmount and row removal release it.
    const hold = on => { if (holding.current !== on) { holding.current = on; onHold?.(on ? row.key : null); } };
    React.useEffect(() => () => { if (holding.current) onHold?.(null); }, []);
    React.useEffect(() => { if (document.activeElement !== ref.current) { setDraft(persistedInput ?? value ?? ''); if (persistedInput === undefined) setError(''); } }, [value, editing, persistedInput]);
    React.useEffect(() => { if (focusNew) ref.current?.focus(); }, [focusNew]);
    if (row.synthetic || !row.issueId || review.unavailableIssueIds?.includes(row.issueId)) return <span aria-label="No review value">—</span>;
    const commit = () => {
        if (cancelBlur.current) { cancelBlur.current = false; return true; }
        let result = review.setCell(row, column, draft);
        // Committing drops a typing artifact such as the trailing dot of "1." so the cell reads "1".
        if (result.valid && column.type === 'number' && draft !== (result.value ?? '')) { setDraft(result.value ?? ''); result = review.setCell(row, column, result.value ?? ''); }
        setError(result.error || '');
        if (result.valid) setEditing(null);
        return result.valid;
    };
    return <><input ref={ref} className={`planning-review-input ${error ? 'invalid' : ''}`} type="text" inputMode={column.type === 'number' ? 'decimal' : 'text'} aria-label={`${column.label} for ${row.key}`} aria-invalid={Boolean(error)} maxLength={column.type === 'text' ? 500 : 16} value={draft} disabled={!review.capabilities?.canSave || review.saving || review.discarding || review.isRowReadable?.(row) === false || review.unavailableIssueIds?.includes(row.issueId)} onFocus={() => { initialInput.current = draft; hold(true); setEditing(row.id); }} onChange={event => { setDraft(event.target.value); const result = review.setCell(row, column, event.target.value); setError(result.error || ''); }} onBlur={() => { hold(false); return commit(); }} onKeyDown={event => { if (event.key === 'Enter') { if (commit()) ref.current.blur(); } else if (event.key === 'Escape') { cancelBlur.current = true; review.setCell(row, column, initialInput.current); setDraft(initialInput.current); setError(''); setEditing(null); ref.current.blur(); } }} />{error && <span className="planning-review-validation" role="alert">{error}</span>}</>;
}

export function PlanningReviewScopeDialog({ review, entityNames = null }) {
    if (!review?.pendingScopeChange) return null;
    const child = (entityNames || resolveEntityNames()).child;
    return <div className="planning-review-dialog-backdrop"><div className="planning-review-dialog" role="dialog" aria-modal="true" aria-labelledby="planning-review-leave-heading">
        <h3 id="planning-review-leave-heading">Save this plan?</h3><p>Save or discard all pending Team changes before leaving this scope. {child} inclusion and layout belong to this Sprint; shared review columns and values span Sprints. Jira edits and capacity settings are saved separately.</p>
        {review.error && <p role="alert">{review.error}</p>}
        <div className="planning-review-dialog-actions"><button type="button" className="planning-action-button" disabled={review.saving || review.discarding || !review.capabilities?.canSave || review.unconfirmed || Boolean(review.conflict) || review.groupBlocked} onClick={() => review.resolveScopeChange('save')}>Save plan</button><button type="button" className="planning-action-button" disabled={review.saving || review.discarding} onClick={() => review.resolveScopeChange('discard')}>Discard changes</button><button type="button" className="planning-action-button" disabled={review.saving || review.discarding} onClick={() => review.resolveScopeChange('stay')}>Stay</button></div>
    </div></div>;
}

export default function PlanningReviewTable({ workContext, departmentComponents, epicRefresh, refreshRevision, refreshScope, epicGroups = [], visibleTasks = [], selectedStoryKeys = new Set(), onToggleStory, onSelectStories, jiraUrl = '', review, getTeamInfo, admittedTeamCount, admittedProjectCount, renderPriorityIcon, renderEpicShareControl, renderFieldEditor, rowDetailsContext = {}, onReviewAction, toolbarHost, excludedEpicSet = new Set(), pendingOriginals = null, onHoldRow, confirmedEdit = null, onConfirmedEditHandled, isRowHeld, onInteractionChange, derived = true, groupName = '', resolveSprintName, inheritedHintDismissals = {}, onDismissInheritedHint, workModel, entityNames = null }) {
    const names = React.useMemo(() => entityNames || resolveEntityNames(workModel), [entityNames, workModel]);
    const labels = React.useMemo(() => reviewLabels(names), [names]);
    const kindOf = role => reviewRowIssueKind(role, names); // analytics kind of a row role
    // A link's rows and a remembered choice (it survives a data reload's remount) count as chosen, like a click on the
    // control; the Epics a mount starts with does not (#323).
    const chosenMode = React.useRef(Boolean(peekInitialPlanningRowMode() || getRememberedPlanningRowMode()));
    const [mode, setMode] = React.useState(() => takeInitialPlanningRowMode() || getRememberedPlanningRowMode() || 'epic');
    const hidden = new Set(review.layouts?.[mode]?.hidden ?? DEFAULT_REVIEW_HIDDEN_COLUMNS);
    const draggedColumn = React.useRef(null);
    const [dropColumn, setDropColumn] = React.useState(null);
    const widths = review.layouts?.[mode]?.widths || {};
    const [resizing, setResizing] = React.useState(null);
    const widthOf = columnId => resizing?.id === columnId ? resizing.width : widths[columnId];
    const sizeStyle = column => widthOf(column.id) ? { width: widthOf(column.id), minWidth: widthOf(column.id), maxWidth: widthOf(column.id) } : undefined;
    const [sort, setSort] = React.useState(() => takeInitialPlanningSort() ?? getRememberedPlanningSort(review.groupId) ?? []);
    const [editing, updateEditing] = React.useState(null);
    const [openMenu, updateOpenMenu] = React.useState(null);   // 'add' or a column id
    const [addAfter, setAddAfter] = React.useState(null);     // column the Add popover inserts after; null appends (corner)
    const [dragging, updateDragging] = React.useState(false);
    const interactionRef = React.useRef({ editing: null, openMenu: null, dragging: false });
    const changeInteraction = (key, value, update) => {
        const wasBlocked = Boolean(interactionRef.current.editing || interactionRef.current.openMenu || interactionRef.current.dragging);
        interactionRef.current[key] = value;
        const blocked = Boolean(interactionRef.current.editing || interactionRef.current.openMenu || interactionRef.current.dragging);
        if (blocked !== wasBlocked) onInteractionChange?.(blocked);
        update(value);
    };
    const setEditing = value => changeInteraction('editing', value, updateEditing);
    const setOpenMenu = value => changeInteraction('openMenu', value, updateOpenMenu);
    const setDragging = value => changeInteraction('dragging', value, updateDragging);
    React.useEffect(() => () => onInteractionChange?.(false), []);
    // Sort, an open menu and the add anchor belong to the group they were chosen in.
    const shownGroup = React.useRef(review.groupId);
    React.useEffect(() => { if (shownGroup.current === review.groupId) return; shownGroup.current = review.groupId; setSort(getRememberedPlanningSort(review.groupId) ?? []); setOpenMenu(null); setAddAfter(null); setFormError(''); }, [review.groupId]);
    const [hotBoundary, setHotBoundary] = React.useState(null);
    const [name, setName] = React.useState('');
    const [type, setType] = React.useState('number');
    const [formError, setFormError] = React.useState('');
    const [newColumnId, setNewColumnId] = React.useState('');
    const stableOrder = React.useRef(null);
    // The dashboard passes a fresh Set every render; key the memo on its content instead.
    const selectionSignature = Array.from(selectedStoryKeys).sort().join('|');
    const rows = React.useMemo(() => buildPlanningReviewRows({ epicGroups, visibleTasks, mode, getTeamInfo, names }).map(row => ({ ...row, accepted: selectedStoryPoints(row, selectedStoryKeys), capacity: row.synthetic ? '' : excludedEpicSet.has(String(row.rowKind === 'epic' ? row.key : row.epicKey || '').toUpperCase()) ? 'Excluded' : 'Included' })), [epicGroups, visibleTasks, mode, getTeamInfo, excludedEpicSet, selectionSignature, names]);
    // Parents whose children are open beneath them (Epics view); session-only, pruned when a parent leaves the row set.
    const [expanded, setExpanded] = React.useState(() => new Set());
    const toggleExpanded = key => setExpanded(previous => { const next = new Set(previous); if (!next.delete(key)) next.add(key); return next; });
    const expandableKeys = mode === 'epic' ? rows.filter(planningReviewHasChildRows).map(row => row.key).join('|') : null;
    React.useEffect(() => {
        if (expandableKeys === null) return;
        const live = new Set(expandableKeys.split('|'));
        setExpanded(previous => { const next = new Set([...previous].filter(key => live.has(key))); return next.size === previous.size ? previous : next; });
    }, [expandableKeys]);
    const scroller = React.useRef(null);
    const dockedHeader = React.useRef(null), dockedFooter = React.useRef(null);
    const [dock, setDock] = React.useState(null);
    // Derived columns come from both row kinds' definitions; their values read the loaded cells through `derivedContext`.
    const allColumns = buildPlanningReviewColumns({ rows, mode, customColumns: review.columns, admittedTeamCount, admittedProjectCount, layout: review.layouts?.[mode], derived, names });
    const layoutColumns = buildPlanningReviewColumns({ rows, mode, customColumns: review.columns, admittedTeamCount: 2, admittedProjectCount: 2, layout: review.layouts?.[mode], derived, names });
    const derivedContext = { isLoaded: (issueId, rowKind) => review.isRowReadable?.({ rowKind, issueId }) === true, forceLoading: Boolean(review.forceLoading) };
    const columns = allColumns.filter(column => column.required || !hidden.has(column.id));
    // Criteria on a column that is not shown (another row kind, hidden, not loaded yet) order nothing, number nothing and count toward nothing; the state keeps them until the user changes the sort.
    const activeSort = sort.filter(item => columns.some(column => column.id === item.columnId));
    const keyHidden = !columns.some(column => column.id === 'key');
    const columnSignature = columns.map(column => `${column.id}:${column.type}`).join(',');
    // Message lines in order; the inherited-view hint follows them and shows only when none does and no layout action is pending.
    const capabilityLine = !review.capabilities?.canSave && !review.loading && review.schemaLoaded;
    const formLine = Boolean(formError) && !openMenu;
    const hintScope = { groupId: review.groupId, sprintId: review.sprintId, inheritedFrom: review.inheritedFrom };
    const hintVisible = Boolean(review.inheritedFrom) && !(review.schemaChanges || []).some(change => change.action === 'layout')
        && !isInheritedHintDismissed(inheritedHintDismissals, hintScope) && !capabilityLine && !review.error && !review.conflict && !review.unconfirmed && !formLine;
    // The hint sits above the sheet: when it appears or goes while rows are read under the docked header, keep them in place
    // (browsers without scroll anchoring, such as WebKit, would move them by its height). Runs before the dock re-measure below.
    const readingTop = React.useRef(null);
    React.useLayoutEffect(() => {
        const previous = readingTop.current;
        if (!previous || previous.table >= previous.stack) return;
        const shift = scroller.current.getBoundingClientRect().top - previous.table;
        if (Math.abs(shift) >= 1) window.scrollBy(0, shift);
    }, [hintVisible]);
    React.useLayoutEffect(() => {
        const node = scroller.current, table = node.querySelector('table');
        const stack = document.querySelector('.planning-review-sticky-stack');
        let frame;
        const measure = () => {
            const bounds = node.getBoundingClientRect();
            const head = table.tHead.getBoundingClientRect(), foot = table.tFoot.getBoundingClientRect();
            const top = Math.max(0, stack?.getBoundingClientRect().bottom || 0);
            const widths = Array.from(table.tHead.rows[0].cells, cell => cell.getBoundingClientRect().width);
            const header = head.top < top && foot.top > top + head.height;
            const footer = bounds.top < window.innerHeight - foot.height && foot.bottom > window.innerHeight && bounds.bottom > top + head.height;
            // The controls are narrower than the sheet; rows must not show beside them above the docked headings.
            node.style.clipPath = header ? `inset(${Math.max(0, top + head.height - bounds.top)}px 0 0 0)` : '';
            readingTop.current = { table: bounds.top, stack: top };
            const next = { top, left: bounds.left + node.clientLeft, width: node.clientWidth, widths, header, footer };
            setDock(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next);
            for (const ref of [dockedHeader, dockedFooter]) if (ref.current) ref.current.scrollLeft = node.scrollLeft;
        };
        const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(measure); };
        const observer = new ResizeObserver(schedule);
        observer.observe(table); observer.observe(node); if (stack) observer.observe(stack);
        // The stack's sticky offset lives in the container's inline variables: it moves when the compact header appears or the filter bar changes height, with no scroll or resize.
        const offsets = stack?.closest('.container');
        const offsetObserver = offsets ? new MutationObserver(schedule) : null;
        offsetObserver?.observe(offsets, { attributes: true, attributeFilter: ['style'] });
        window.addEventListener('resize', schedule); window.addEventListener('scroll', schedule, { passive: true });
        node.addEventListener('scroll', schedule, { passive: true }); measure();
        return () => { observer.disconnect(); offsetObserver?.disconnect(); cancelAnimationFrame(frame); window.removeEventListener('resize', schedule); window.removeEventListener('scroll', schedule); node.removeEventListener('scroll', schedule); };
    }, [columnSignature, hintVisible]);
    React.useLayoutEffect(() => {
        for (const ref of [dockedHeader, dockedFooter]) if (ref.current) ref.current.scrollLeft = scroller.current.scrollLeft;
    }, [dock]);
    // The real header and its docked clone are different elements; a menu left open across the flip would sit on a vanished trigger.
    React.useEffect(() => { setOpenMenu(null); setAddAfter(null); setFormError(''); setDragging(false); }, [dock?.header]);

    const readingPresentation = React.useSyncExternalStore(subscribeEngReading, getEngReadingPresentation, () => null);
    const sorted = sortPlanningReviewRows(rows, activeSort, columns, review.cells, pendingOriginals, derivedContext);
    if (!editing) stableOrder.current = sorted.map(row => row.id);
    const ordered = editing && stableOrder.current ? [...rows].sort((a, b) => stableOrder.current.indexOf(a.id) - stableOrder.current.indexOf(b.id)) : sorted;
    const displayed = editing || isRowHeld?.() || confirmedEdit?.keys?.length ? ordered : projectEngTableReadingOrder(ordered, readingPresentation, mode);
    // An open parent's children follow it in the Stories-view order; the reading anchor and the totals keep working on the parents alone.
    const childColumns = columns.filter(column => PLANNING_REVIEW_CHILD_COLUMNS.includes(column.id));
    const acceptedRows = mode === 'epic' && expanded.size ? displayed.flatMap(row => {
        if (!planningReviewHasChildRows(row) || !expanded.has(row.key)) return [row];
        const children = planningReviewChildRows(row, getTeamInfo).map(child => ({ ...child, accepted: selectedStoryPoints(child, selectedStoryKeys) }));
        const awaited = planningReviewRequirementRows(row, labels.child).map(placeholder => ({ ...placeholder, accepted: selectedStoryPoints(placeholder, selectedStoryKeys) }));
        return [row, ...sortPlanningReviewRows(children, activeSort, childColumns, review.cells, pendingOriginals, derivedContext), ...awaited];
    }) : displayed;
    const tbodyRef = React.useRef(null);
    const { tableRows, highlights, refreshMotion } = usePlanningRefreshRows({
        tbodyRef, rows: acceptedRows, columns, cells: review.cells, derivedContext,
        revision: refreshRevision, scope: JSON.stringify([refreshScope, review.groupId, mode]),
        isHeld: row => Boolean(isRowHeld?.(row?.key) || (editing && (!row || row.id === editing))),
    });
    // A placeholder's key cell links to Jira's create screen once the project and issue type ids are known; nothing is requested until a placeholder is on screen.
    const projectOfRow = row => row.project || String(row.epicKey || '').split('-')[0];
    const placeholders = tableRows.filter(row => row.rowKind === 'requirement' && row.epicKey);
    const delivery = isCombinedWorkModel(names.model);
    const configured = delivery ? (departmentComponents || []).filter(name => name?.trim()) : [];
    const defaultsByParent = new Map();
    if (delivery) for (const row of placeholders) {
        if (!defaultsByParent.has(row.epicKey)) defaultsByParent.set(row.epicKey, planningEpicDefaults(row.requirements[0].epic, configured));
    }
    const needsFallback = configured.length && [...defaultsByParent.values()].some(entry => !entry.componentIds.length);
    const scope = { configurationId: workContext?.id, configurationRevision: workContext?.revision };
    const createTargetFor = useJiraCreateTargets(placeholders.map(projectOfRow), labels.child, names.childTypeId, {
        boundary: delivery ? jiraCreateTargetBoundary({ jiraUrl, ...scope }) : '',
        components: needsFallback ? { ...scope, quarter: workContext?.quarter, names: [configured[0]], projectOnly: true } : null,
    });
    const createUrl = row => {
        const requirement = row.requirements?.[0];
        const defaults = defaultsByParent.get(row.epicKey);
        const target = row.epicKey ? createTargetFor(projectOfRow(row), !defaults?.componentIds.length) : null;
        return target ? buildJiraCreateEpicUrl({ jiraUrl, ...defaults, ...target, parent: { key: row.epicKey, id: row.epicIssueId, summary: row.epic }, team: requirement?.team, sprint: requirement?.sprint, names: { parent: labels.parent, child: labels.child } }) : '';
    };
    React.useLayoutEffect(() => { setEngReadingTableRows(displayed); }, [displayed]);
    React.useEffect(() => () => { setEngReadingTableRows([]); releaseEngReadingContext(); }, []);
    React.useLayoutEffect(() => { if (confirmedEdit?.keys?.length) releaseEngReadingContext(); }, [confirmedEdit]);

    usePlanningRowMotion({ tbodyRef, refreshMotion, orderSignature: tableRows.map(planningRowId).join('|'), pendingCount: pendingOriginals?.size || 0, confirmedEdit, ackConfirmed: onConfirmedEditHandled || (() => {}), isHeld: isRowHeld || (() => false) });
    const totals = planningReviewTotals(rows, columns, review.cells, derivedContext);
    const editable = review.capabilities?.canSave && !review.saving && !review.discarding;
    const trackedAction = (action, params = {}) => onReviewAction?.(action, { mode, ...params });
    // The one row-info trigger (the (i), the alert icon or the missing-children pill) is pinned to the right of the title's line, so the row keeps its one-line height.
    // In the Epics view a parent's line starts with its expander (an empty slot when it has no children), so titles align and children indent past them.
    const summaryCell = row => {
        const title = <TrimmedValue value={row.summary}>{field(row, 'summary', row.summary)}</TrimmedValue>;
        // Without the Key column the Summary still reaches Jira: an icon link stands in for the key.
        const jiraLink = keyHidden && !row.synthetic ? <TrackedExternalLink href={`${jiraUrl.replace(/\/+$/, '')}/browse/${encodeURIComponent(row.key)}`} className="planning-review-jira-link" target="_blank" rel="noopener noreferrer" aria-label={`Open ${row.key} in Jira`} title={`Open ${row.key} in Jira`} analyticsMeta={buildJiraBrowseLinkAnalytics({ issueKind: kindOf(row.rowKind), sourceSurface: 'planning' })}><JiraMarkIcon /></TrackedExternalLink> : null;
        const share = !row.synthetic && (row.rowKind === 'epic' || row.rowKind === 'story') ? renderEpicShareControl?.(row.key, row.rowKind) : null;
        const info = !row.synthetic && row.key ? <PlanningRowInfo row={row} labels={labels} dependencyData={rowDetailsContext.dependencyData} dependencyIncomplete={rowDetailsContext.dependencyIncomplete} expanded={expanded.has(row.key)} onToggleChildren={toggleExpanded} /> : null;
        const expander = mode === 'epic' && row.rowKind === 'epic' && !row.synthetic ? planningReviewHasChildRows(row) ? <ChildrenToggle row={row} open={expanded.has(row.key)} onToggle={toggleExpanded} labels={labels} /> : <span className="planning-review-expand" aria-hidden="true" /> : null;
        const refresh = epicRefresh && !row.synthetic && row.rowKind === 'epic' && row.key
            ? <EpicRefreshButton epicKey={row.key} parentName={labels.parent} state={epicRefresh.epicStates[row.key]}
                errorLabel={`Refresh failed. Retry ${labels.parent} ${row.key}`} onRefresh={epicRefresh.refreshEpic} /> : null;
        if (!jiraLink && !share && !info && !expander) return title;
        return <span className="planning-review-summary-line">{expander}{jiraLink}{title}{share}{refresh}{info}</span>;
    };
    const field = (row, fieldName, fallback) => !row.synthetic && renderFieldEditor ? (renderFieldEditor({ row, field: fieldName, value: fallback }) ?? fallback) : fallback;
    const assigneeCell = row => {
        if (row.synthetic) return '—';
        const editor = field(row, 'assignee', row.assignee || 'Unassigned');
        const person = editor?.props?.ordinaryInline ? editor.props.currentValue : (row.issue?.fields || row.issue)?.assignee;
        return <span className="planning-review-person"><PersonAvatarSlot avatarUrl={person?.avatarUrl} />{editor}</span>;
    };
    // The assignee capacity strip switches the rows through the same path without the analytics action (#323).
    const switchMode = React.useRef(null);
    switchMode.current = (next, chosen = false) => { releaseEngReadingContext(); if (editing) document.activeElement?.blur(); setEditing(null); chosenMode.current = chosen; setMode(next); setNewColumnId(''); };
    const changeMode = next => { switchMode.current(next, true); trackedAction('row_mode_changed', { mode: next }); };
    React.useLayoutEffect(() => { syncRememberedPlanningRowMode(mode, chosenMode.current); publishPlanningRowMode(mode, { setter: next => switchMode.current(next), chosen: chosenMode.current }); }, [mode]);
    React.useLayoutEffect(() => () => publishPlanningRowMode(null), []);
    // A view link carries the sort the table shows, and nothing else.
    const shownSortKey = activeSort.map(item => `${item.columnId}:${item.direction}`).join(',');
    React.useLayoutEffect(() => { publishPlanningSort(activeSort); }, [shownSortKey]);
    const rawSortKey = sort.map(item => `${item.columnId}:${item.direction}`).join(',');
    React.useLayoutEffect(() => { if (shownGroup.current === review.groupId) rememberPlanningSort(review.groupId, sort); }, [rawSortKey, review.groupId]);
    React.useLayoutEffect(() => () => publishPlanningSort(null), []);
    const changeSort = (column, additive) => {
        const current = activeSort.find(item => item.columnId === column.id);
        const direction = !current ? 'asc' : current.direction === 'asc' ? 'desc' : null;   // ascending, descending, off
        const kept = additive ? activeSort.filter(item => item.columnId !== column.id) : [];
        const next = direction ? [...kept, { columnId: column.id, direction }] : kept;
        if (next.length > 5) { setFormError('Use at most five sort criteria.'); return; }
        releaseEngReadingContext(); setSort(next); trackedAction('sort_changed', { sortKey: column.derived || column.custom ? 'custom' : column.id });
    };
    const addColumn = event => {
        event.preventDefault();
        const label = name.trim();
        if (!label || Array.from(label).length > 80) { setFormError('Enter a column name of 1–80 characters.'); return; }
        const id = newReviewColumnId();
        // addAfter is the clicked column; the sent anchor is native, so this Sprint and every other Sprint place the column alike.
        const order = movableIds();
        const after = nativeAnchorFor(order, addAfter, layoutColumns.filter(item => item.derived).map(item => item.id));
        const column = { id, rowKind: mode, label, type, aggregation: type === 'number' ? 'sum' : 'none', archived: false, order: review.columns.filter(item => item.rowKind === mode).length, after };
        if (!review.changeSchema({ action: 'add', column })) { setFormError(REVIEW_LIMIT_MESSAGES.review_column_limit); return; }
        const nextHidden = [...hidden].filter(columnId => columnId !== id);
        review.changeSchema({ action: 'layout', rowKind: mode, order: insertColumnId(order, id, after), hidden: nextHidden, widths });
        setNewColumnId(id); setName(''); setFormError(''); setOpenMenu(null); setAddAfter(null); trackedAction('column_added');
    };
    const updateLayout = (order, nextHidden = [...hidden], nextWidths = widths) => review.changeSchema({ action: 'layout', rowKind: mode, order, hidden: nextHidden, widths: nextWidths });
    // Pointer events cover mouse and touch alike; the width is saved with the layout draft, so Save review keeps it.
    const startResize = (column, event) => {
        if (!editable || event.button > 0) return;
        event.preventDefault();
        event.stopPropagation();
        const handle = event.currentTarget;
        const startX = event.clientX;
        const startWidth = Math.round(handle.closest('th').getBoundingClientRect().width);
        let width = startWidth;
        handle.setPointerCapture?.(event.pointerId);
        const move = moveEvent => {
            width = Math.round(Math.min(MAX_COLUMN_WIDTH, Math.max(column.id === 'summary' ? MIN_SUMMARY_WIDTH : MIN_COLUMN_WIDTH, startWidth + moveEvent.clientX - startX)));
            setResizing({ id: column.id, width });
        };
        const end = () => {
            handle.removeEventListener('pointermove', move);
            handle.removeEventListener('pointerup', end);
            handle.removeEventListener('pointercancel', end);
            setResizing(null);
            if (width !== startWidth && updateLayout(movableIds(), [...hidden], { ...widths, [column.id]: width })) trackedAction('column_resized');
        };
        handle.addEventListener('pointermove', move);
        handle.addEventListener('pointerup', end);
        handle.addEventListener('pointercancel', end);
    };
    // Double-click clears this column's saved width, so it falls back to its natural size.
    const resetWidth = column => {
        if (!editable || !widths[column.id]) return;
        const { [column.id]: removed, ...rest } = widths;
        if (updateLayout(movableIds(), [...hidden], rest)) trackedAction('column_resized');
    };
    const setColumnVisible = (columnId, visible, afterId = null) => {
        const next = new Set(hidden);
        if (visible) next.delete(columnId); else next.add(columnId);
        // Key is pinned first and never part of the saved order; a hidden column cannot keep sorting rows.
        const order = afterId && columnId !== 'key' ? insertColumnId(movableIds(), columnId, afterId) : movableIds();
        if (updateLayout(order, [...next])) { if (!visible) setSort(current => current.filter(item => item.columnId !== columnId)); trackedAction('column_visibility_changed'); }
    };
    const movableIds = () => layoutColumns.filter(column => !['key', 'summary'].includes(column.id)).map(column => column.id);
    const moveColumn = (source, target, after = false) => {
        const ids = movableIds();
        if (source === target || !ids.includes(source) || !ids.includes(target) || !editable) return;
        ids.splice(ids.indexOf(source), 1); ids.splice(ids.indexOf(target) + (after ? 1 : 0), 0, source);
        if (updateLayout(ids)) trackedAction('columns_reordered');
    };
    const reorder = (column, direction) => {
        const visible = columns.map(item => item.id).filter(id => !['key', 'summary'].includes(id));
        const index = visible.indexOf(column.id), target = visible[index + direction];
        if (index >= 0 && target) moveColumn(column.id, target, direction > 0);
    };
    // Rendered into the Filters row's view-controls slot; without a host (local harnesses) it sits above the table instead.
    const toolbar = (
        <div className="planning-review-controls">
            <SegmentedControl className="eng-mode-control segmented-control-compact" ariaLabel="Planning review rows" options={[{ value: 'epic', label: labels.parentPlural }, { value: 'story', label: labels.childPlural }]} value={mode} onChange={changeMode} />
            <PlanningReviewStateCluster review={review} editable={editable}
                onSave={async () => {
                    const saved = await review.save(), current = review.getState?.() || review;
                    trackedAction('save_review', { result: saved ? 'success' : current.unconfirmed ? 'unknown' : current.conflict ? 'conflict' : 'failure' });
                }}
                onDiscard={async () => { if (await review.discard()) trackedAction('discard_review'); }} />
        </div>
    );
    const movable = column => ['key', 'summary'].includes(column.id) ? '' : ' planning-review-movable';
    const visibleMovable = columns.map(item => item.id).filter(id => !['key', 'summary'].includes(id));
    const hiddenColumns = allColumns.filter(column => !column.required && hidden.has(column.id));
    const closeAdd = () => { setOpenMenu(null); setAddAfter(null); setFormError(''); };
    const addContent = <>
        <div className="pop-subject">Add column · {mode === 'epic' ? labels.parentPlural : labels.childPlural}</div>
        <div className="pop-group">
            <form className="planning-review-add" onSubmit={addColumn}>
                <input data-autofocus required maxLength={80} className="planning-review-column-name" aria-label="Column name" placeholder="Column name" value={name} onChange={event => setName(event.target.value)} />
                <div className="planning-review-add-row">
                    <SegmentedControl className="eng-mode-control" ariaLabel="Column type" options={[{ value: 'number', label: 'Number' }, { value: 'text', label: 'Text' }]} value={type} onChange={setType} />
                    <button type="submit" className="planning-action-button" disabled={!editable}>Add column</button>
                </div>
                <p className="planning-review-guidance">Shared with everyone in this Department group.</p>
            </form>
        </div>
        {hiddenColumns.length > 0 && <div className="pop-group">
            <div className="pop-head"><span className="pop-facet">Show hidden</span></div>
            <div className="pop-list">{hiddenColumns.map(column => <button key={column.id} type="button" className="pop-opt" aria-pressed="false" aria-label={column.derived ? columnName(column, labels) : undefined} disabled={!editable} onClick={() => setColumnVisible(column.id, true, addAfter)}>
                <span className="box" aria-hidden="true" /><span className="pop-opt-content"><span className="pop-opt-label" title={column.label}>{column.label}{column.derived && <sup aria-hidden="true">{column.rowKind === 'story' ? labels.child[0] : labels.parent[0]}</sup>}</span></span>
            </button>)}</div>
        </div>}
    </>;
    const header = (floating = false) => {
        // The real header and its docked clone are separate elements: only the one the user can reach owns the popovers.
        const docked = !floating && dock?.header;
        const interactive = floating || !dock?.header;
        const corner = <ReviewColumnPopover open={openMenu === 'add' && addAfter === null && interactive} onClose={closeAdd} label="Add review column" error={formError}
            trigger={<IconButton size="sm" className="planning-review-column-action planning-review-corner" tabIndex={docked ? -1 : undefined} aria-hidden={docked ? true : undefined} disabled={!editable} aria-label="+ Add column"
                onClick={() => { const open = !(openMenu === 'add' && addAfter === null); setAddAfter(null); setOpenMenu(open ? 'add' : null); if (open) { setFormError(''); trackedAction('add_column_opened'); } }}>
                <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" aria-hidden="true"><path d="M8 3.5v9M3.5 8h9" /></svg>
            </IconButton>}>
            {addContent}
        </ReviewColumnPopover>;
        return <thead><tr><th className="planning-review-selection planning-review-text" aria-label="Select">{corner}</th>{columns.map(column => {
        const resizer = column.id !== 'key' && editable && <span className="planning-review-resize" aria-hidden="true" onPointerDown={event => startResize(column, event)} onDoubleClick={() => resetWidth(column)} />;
        // The grip sits in a right-hand gutter outside the content box, so headings, values and totals share their alignment edge.
        const grip = !['key', 'summary'].includes(column.id) && <button type="button" className="planning-review-drag" tabIndex={docked ? -1 : undefined} aria-hidden={docked ? true : undefined} draggable={editable} disabled={!editable} aria-label={`Move ${columnName(column, labels)} column`} title="Drag to move column"
            onDragStart={event => { draggedColumn.current = column.id; setDragging(true); event.dataTransfer.setData('text/plain', column.id); event.dataTransfer.effectAllowed = 'move'; }} onDragEnd={() => { draggedColumn.current = null; setDropColumn(null); setDragging(false); }}
            onKeyDown={event => { if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); reorder(column, event.key === 'ArrowLeft' ? -1 : 1); } }}>⠿</button>;
        const index = visibleMovable.indexOf(column.id);
        const menu = (index >= 0 || column.id === 'key') && <ReviewColumnPopover open={openMenu === column.id && interactive} onClose={() => { setOpenMenu(null); setFormError(''); }} label={`${columnName(column, labels)} column options`} error={openMenu === column.id ? formError : ''}
            trigger={<IconButton size="sm" className="planning-review-column-action planning-review-colmenu" tabIndex={docked ? -1 : undefined} aria-hidden={docked ? true : undefined} disabled={!editable} aria-label={`${columnName(column, labels)} column options`}
                onClick={() => { const open = openMenu !== column.id; setOpenMenu(open ? column.id : null); if (open) { setFormError(''); trackedAction('columns_opened'); } }}>
                <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 6l4 4 4-4" /></svg>
            </IconButton>}>
            <PlanningReviewColumnMenu column={column} editable={editable} review={review} groupName={groupName} canMoveLeft={index > 0} canMoveRight={index < visibleMovable.length - 1}
                onMove={direction => reorder(column, direction)} onHide={() => { setOpenMenu(null); setColumnVisible(column.id, false); }}
                onError={setFormError} onClose={() => { setOpenMenu(null); setFormError(''); }} onTrack={trackedAction} />
        </ReviewColumnPopover>;
        // A boundary-opened Add popover anchors on a zero-width span at this cell's right edge, so it scrolls and clips with the cell.
        const boundary = column.id !== 'key' && <ReviewColumnPopover open={openMenu === 'add' && addAfter === column.id && interactive} onClose={closeAdd} label="Add review column" error={formError} anchorClassName="planning-review-boundary-popover"
            trigger={<span className="planning-review-boundary-anchor" aria-hidden="true" />}>{addContent}</ReviewColumnPopover>;
        const position = activeSort.findIndex(item => item.columnId === column.id);
        const heading = <button type="button" className="planning-review-heading" tabIndex={docked ? -1 : undefined} aria-hidden={docked ? true : undefined} aria-label={column.derived ? columnName(column, labels) : undefined} onClick={event => changeSort(column, event.shiftKey)}>{column.label}{position >= 0 && <span> {activeSort.length > 1 ? position + 1 : ''}{activeSort[position].direction === 'desc' ? '↓' : '↑'}</span>}</button>;
        // The marker leads a right-aligned (numeric) label and trails a left-aligned one, so the label keeps the edge it shares with its values.
        const marker = column.derived && <DerivedMarker column={column} docked={!interactive} />;
        const leading = column.type === 'number';
        return <th key={column.id} aria-label={columnName(column, labels)} data-column-id={column.id} style={sizeStyle(column)} className={`planning-review-${column.id}${column.custom || column.derived ? ' planning-review-custom' : ''} planning-review-${column.type === 'number' ? 'numeric' : 'text'}${movable(column)}${widthOf(column.id) ? ' planning-review-sized' : ''}${hotBoundary === column.id ? ' planning-review-boundary-hot' : ''}${dropColumn === column.id ? ' planning-review-drop' : ''}`}
            onDragOver={event => { if (editable && draggedColumn.current && !['key', 'summary'].includes(column.id)) { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; setDropColumn(column.id); } }}
            onDrop={event => { event.preventDefault(); const source = draggedColumn.current; moveColumn(source, column.id, event.clientX > event.currentTarget.getBoundingClientRect().left + event.currentTarget.offsetWidth / 2); draggedColumn.current = null; setDropColumn(null); setDragging(false); }}>
            <span className="planning-review-head">{leading && marker}{heading}{!leading && marker}{grip}{menu}</span>{boundary}{resizer}</th>;
    })}</tr></thead>;
    };
    const footer = <tfoot><tr><th className="planning-review-selection planning-review-text"><span aria-hidden="true">Σ</span><span className="planning-review-sr-only">Total</span></th>{columns.map(column => <td key={column.id} style={sizeStyle(column)} className={`planning-review-${column.id}${column.custom || column.derived ? ' planning-review-custom' : ''} planning-review-${column.type === 'number' ? 'numeric' : 'text'}${movable(column)}${widthOf(column.id) ? ' planning-review-sized' : ''}`}>{column.id === 'key' ? '' : totals[column.id] ?? ''}</td>)}</tr></tfoot>;
    // The header the user can see: the docked clone while docked, otherwise the real one. Boundaries must fall inside the scroller.
    const liveHeader = () => {
        const host = dock?.header && dockedHeader.current ? dockedHeader.current : scroller.current;
        const row = host?.querySelector('thead tr');
        const bounds = host?.getBoundingClientRect();
        return row && bounds ? { row, left: bounds.left, right: bounds.right } : null;
    };
    const dockedTable = (kind, content, ref) => <div ref={ref} aria-hidden={kind === 'footer' ? true : undefined}
        onScroll={event => { scroller.current.scrollLeft = event.currentTarget.scrollLeft; }}
        onWheel={event => { if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) { scroller.current.scrollLeft += event.deltaX; } }} className={`planning-review-docked-${kind}`} style={{ left: dock.left, top: kind === 'header' ? dock.top : undefined, bottom: kind === 'footer' ? 0 : undefined, width: dock.width }}>
        <table className={`planning-review-table planning-review-docked-table${keyHidden ? ' planning-review-key-hidden' : ''}`} role="presentation" style={{ width: dock.widths.reduce((sum, width) => sum + width, 0) }}>
            <colgroup>{dock.widths.map((width, index) => <col key={index} style={{ width }} />)}</colgroup>{content}
        </table>
    </div>;
    return <ReviewLabelsContext.Provider value={labels}><section className="planning-review-region" aria-label="Planning Sprint review">
        <span className="planning-review-sr-only" role="status">{highlights?.count ? `${highlights.count} ${highlights.count === 1 ? 'row' : 'rows'} updated` : ''}</span>
        {toolbarHost ? createPortal(toolbar, toolbarHost) : toolbar}
        <PlanningReviewBoundaryPlus getLive={liveHeader} suspended={dragging || Boolean(openMenu) || !editable} onHover={setHotBoundary}
            onOpen={afterId => { setAddAfter(afterId); setOpenMenu('add'); setFormError(''); trackedAction('add_column_opened'); }} />
        {capabilityLine && <p className="planning-review-guidance">{review.capabilities?.reason === 'database_required' ? 'Review saving requires the application database.' : review.capabilities?.reason || 'Review saving is unavailable in this deployment.'}</p>}
        {review.error && <p className="planning-review-guidance" role="alert">{review.error}</p>}
        {(review.conflict || review.unconfirmed) && <div className="planning-review-recovery"><span>Your draft stays local until you choose a recovery action.</span><button type="button" className="planning-action-button" disabled={review.loading || review.saving || review.discarding} onClick={() => { void review.loadCurrent(); trackedAction('load_current_review'); }}>Load current and discard draft</button><button type="button" className="planning-action-button" disabled={review.loading || review.saving || review.discarding} onClick={() => { void review.reapply(); trackedAction('reapply_review'); }}>Refresh and reapply draft</button></div>}
        {formLine && <p role="alert" className="planning-review-guidance">{formError}</p>}
        {hintVisible && <div className="planning-review-hint">
            <p className="planning-review-guidance">Layout inherited from {resolveSprintName?.(review.inheritedFrom.sprintId) || 'an earlier Sprint'}.</p>
            <IconButton size="sm" className="planning-review-column-action" aria-label="Dismiss layout hint" onClick={() => onDismissInheritedHint?.(hintScope)}>
                <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" aria-hidden="true"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7" /></svg>
            </IconButton>
        </div>}
        <div ref={scroller} className="planning-review-scroll" tabIndex={0} aria-label="Planning review spreadsheet">
            <table className={`planning-review-table${keyHidden ? ' planning-review-key-hidden' : ''}${dock?.header ? ' planning-review-header-docked' : ''}${dock?.footer ? ' planning-review-footer-docked' : ''}`}>{header()}
            <tbody ref={tbodyRef}>{tableRows.map(row => row.departing
                ? <tr key={planningRowId(row)} aria-hidden="true" data-refresh="removed" data-review-row={planningRowId(row)} className={row.childRow ? 'planning-review-child-row' : undefined}>
                    <td className="planning-review-selection" />
                    {columns.map(column => <td key={column.id} style={sizeStyle(column)} className={`planning-review-${column.id}${widthOf(column.id) ? ' planning-review-sized' : ''}`}>
                        {column.id === 'key' ? row.key : column.id === 'summary' ? <span className="planning-review-truncated-value">{keyHidden && `${row.key} — `}{row.summary}</span> : null}
                    </td>)}
                </tr>
                : <tr key={planningRowId(row)} data-refresh={highlights?.added.has(planningRowId(row)) ? 'added' : undefined} data-planning-row-key={row.childRow ? undefined : row.id || row.key} data-row-kind={row.rowKind} data-epic-key={row.synthetic ? undefined : row.rowKind === 'epic' ? row.key : row.epicKey} data-review-row={planningRowId(row)} data-issue-key={row.synthetic ? undefined : row.key} className={[row.synthetic && 'planning-review-synthetic', row.rowKind === 'requirement' && row.childRow && 'planning-review-requirement-row', row.childRow && 'planning-review-child-row', hasZeroStoryPoints(row) && 'planning-review-zero-sp'].filter(Boolean).join(' ')}>
                {row.readingDeparture ? <td colSpan={columns.length + 1}><IssueCard task={row.issue} jiraUrl={jiraUrl} teamLabel={row.issue.fields?.teamName || ''} readingDeparture entityNames={names} /></td> : <>
                <td className="planning-review-selection"><Selection row={row} selectedKeys={selectedStoryKeys} onToggleStory={onToggleStory} onSelectStories={onSelectStories} disabled={Boolean(review.discarding || review.unconfirmed || review.loading || review.planReady === false || review.capabilities?.canSave === false || row.rowKind === 'story' && review.unavailableIssueIds?.includes(row.issueId))} /></td>
                {columns.map(column => <td key={column.id} data-refresh={highlights?.changed.get(planningRowId(row))?.has(column.id) ? 'changed' : undefined} style={sizeStyle(column)} className={`planning-review-${column.id}${column.custom || column.derived ? ' planning-review-custom' : ''} planning-review-${column.type === 'number' ? 'numeric' : 'text'}${movable(column)}${widthOf(column.id) ? ' planning-review-sized' : ''}`}>
                    {row.childRow && !PLANNING_REVIEW_CHILD_COLUMNS.includes(column.id) ? null
                        : column.derived ? <PlanningReviewDerivedCell row={row} column={column} review={review} derivedContext={derivedContext} />
                        : column.custom ? <CustomCell row={row} column={column} review={review} editing={editing === row.id} setEditing={setEditing} onHold={onHoldRow} focusNew={newColumnId === column.id && row === displayed.find(item => !item.synthetic && item.issueId)} />
                        : column.id === 'key' ? (row.synthetic ? row.rowKind === 'requirement' ? (createUrl(row) ? <TrackedExternalLink href={createUrl(row)} className="task-key-link" target="_blank" rel="noopener noreferrer" title="Open Jira's create screen with this Team, Sprint and parent filled in" analyticsMeta={buildJiraCreateLinkAnalytics({ issueKind: kindOf('story'), sourceSurface: 'planning' })}>Create in Jira</TrackedExternalLink> : 'Not created') : '—' : <TrackedExternalLink href={`${jiraUrl.replace(/\/+$/, '')}/browse/${encodeURIComponent(row.key)}`} className="task-key-link" target="_blank" rel="noopener noreferrer" analyticsMeta={buildJiraBrowseLinkAnalytics({ issueKind: kindOf(row.rowKind), sourceSurface: 'planning' })}>{row.key}</TrackedExternalLink>)
                        : column.id === 'summary' ? summaryCell(row)
                        : column.id === 'priority' ? field(row, 'priority', <span>{withoutReadout(renderPriorityIcon?.(row.priority))} {row.priority || '—'}</span>)
                        : column.id === 'accepted' ? row.accepted ?? ''
                        : column.id === 'storyPoints' ? (row.rowKind === 'requirement' ? '—' : row.rowKind === 'story' ? field(row, 'storyPoints', row.storyPoints ?? 0) : row.storyPoints ?? 0)
                        : column.id === 'teamsInScope' ? <TrimmedValue value={reviewValue(row, column, review.cells) || '—'} />
                        : column.id === 'team' ? field(row, 'team', row.team?.name || 'Unknown Team')
                        : column.id === labels.parentColumnId ? (row.epicKey ? <TrackedExternalLink href={`${jiraUrl.replace(/\/+$/, '')}/browse/${encodeURIComponent(row.epicKey)}`} className="task-key-link" target="_blank" rel="noopener noreferrer" analyticsMeta={buildJiraBrowseLinkAnalytics({ issueKind: kindOf('epic'), sourceSurface: 'planning' })}>{row.epic || row.epicKey}</TrackedExternalLink> : row.epic || '—')
                        : column.id === 'capacity' ? (row.synthetic ? '—' : field(row, 'inclusion', excludedEpicSet.has(String(row.rowKind === 'epic' ? row.key : row.epicKey || '').toUpperCase()) ? 'Excluded' : 'Included'))
                        : column.id === 'projectTrack' ? field(row, 'projectTrack', row.projectTrack || '—')
                        : column.id === 'assignee' ? assigneeCell(row)
                        : column.id === 'deliveryOwner' ? (row.synthetic || row.rowKind === 'story' ? '—' : <span className="planning-review-person"><PersonAvatarSlot avatarUrl={row.issue?.deliveryOwner?.avatarUrl} />{field(row, 'deliveryOwner', row.deliveryOwner || 'Not set')}</span>)
                        : column.id === 'status' ? (row.rowKind === 'requirement' ? 'Awaiting creation' : field(row, 'status', <StatusPill label={row.status || '—'} className={getIssueStatusClassName(row.status)} status={row.status} />)) : reviewValue(row, column, review.cells) || '—'}
                </td>)}
                </>}
            </tr>)}</tbody>{footer}</table>
        </div>
        {dock?.header && createPortal(dockedTable('header', header(true), dockedHeader), document.body)}
        {dock?.footer && createPortal(dockedTable('footer', footer, dockedFooter), document.body)}
        {!rows.length && <p className="planning-review-guidance">No rows in this scope.</p>}
    </section></ReviewLabelsContext.Provider>;
}
