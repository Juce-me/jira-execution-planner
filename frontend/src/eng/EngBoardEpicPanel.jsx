import * as React from 'react';
import { projectEngReadingOrder } from './engReadingAnchor.js';
import { isAuthenticationRequiredError } from '../api/authRequired.js';
import StatusPill from '../ui/StatusPill.jsx';
import StatusTransitionMenu from '../issues/StatusTransitionMenu.jsx';
import PriorityTransitionMenu from '../issues/PriorityTransitionMenu.jsx';
import ProjectTrackTransitionMenu from '../issues/ProjectTrackTransitionMenu.jsx';
import IssuePersonEditor from '../issues/IssuePersonEditor.jsx';
import IssueTeamEditor from '../issues/IssueTeamEditor.jsx';
import StoryPointsEditor from '../issues/StoryPointsEditor.jsx';
import { PersonAvatarSlot } from '../ui/PersonAvatar.jsx';
import { getIssueStatusClassName } from '../issues/issueViewUtils.js';
import { formatSubtaskUpdatedDate } from '../issues/subtaskProgressUtils.js';
import { epicStatusName, formatStoryPointsFixed, formatStoryPointsNumberFixed, getProjectTrackEmoji, getProjectTrackLabel } from './engTaskUtils.js';
import { epicPriorityName } from './engBoardColumns.js';
import { computeEpicStoryProgress } from './engBoardCardModel.js';
import { isCombinedWorkModel, resolveEntityNames } from './engWorkModel.js';
import { loadEpicDescription } from './engEpicDescriptionCache.js';
import {
    DEFAULT_PANEL_SORT,
    PANEL_SORT_OPTIONS,
    buildPanelStatusOrder,
    formatPanelSprints,
    panelSortLabel,
    sortPanelStories,
} from './engBoardPanelStories.js';

// §6.3 — the epic detail panel. Layout and geometry are lifted from the approved asset
// (docs/plans/assets/eng-group-board/board.html: .m-head/.m-eyebrow/.m-controls/.m-title/.m-body/
// .m-desc/.m-sec). Two deliberate departures from the asset's own class names:
//
//   - the asset's `.backdrop`/`.modal` are generic enough to collide inside the app's single
//     dashboard.css, so this uses the app's existing grammar, `<thing>-modal-backdrop`/`<thing>`
//     (settings/modal-shell.css) as .epic-panel-backdrop/.epic-panel, and the app's
//     --modal-backdrop-z token rather than the asset's literal 9000;
//   - the sort control is the app's own dropdown (`.sprint-dropdown.sprint-dropdown-compact`,
//     exactly as EngView.jsx renders the ENG epic Sort), not the asset's bespoke `.sort-*`.
//
// Every EDITABLE control is the app's existing one (D22): PriorityTransitionMenu,
// ProjectTrackTransitionMenu and StatusTransitionMenu, with their own keyboard behaviour. None of
// them is re-implemented here and none is wrapped in a new labelled dropdown.
//
// FOCUS (§10.1): focus moves in on open and is trapped while open; Escape closes. Returning focus
// to the card that opened it belongs to the caller, which owns the card.

const FOCUSABLE = 'a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])';

export default function EngBoardEpicPanel({
    epicGroup,
    columns = [],
    jiraUrl = '',
    backendUrl = '',
    renderPriorityIcon,
    transitionsEnabled = false,
    statusTransitions = null,
    priorityTransitions = null,
    projectTrackTransitions = null,
    workItemLabel = 'stories',
    workItemLabelSingular = 'story',
    onSubmitStatusTransition,
    issueFieldEdits = null,
    workModel = null,
    workContext = null,
    sprints = [],
    entityNames = null,
    onSortChange,
    onClose,
}) {
    const epic = (epicGroup && epicGroup.epic) || {};
    const epicKey = (epicGroup && epicGroup.key) || epic.key || '';
    // EntityNames (configured Jira type names, model defaults when absent); its analytics kinds come from the configured levels.
    const names = entityNames || resolveEntityNames(workModel);
    const showEpicSprint = !isCombinedWorkModel(workModel);
    const sprintNames = React.useMemo(() => new Map(sprints.map(sprint => [String(sprint.id), sprint.name])), [sprints]);
    const summary = epic.summary || epicKey;
    const tasks = (epicGroup && epicGroup.tasks) || [];
    const privateKeys = epicGroup.readingDepartureKeys;
    const canonicalTasks = Array.isArray(privateKeys) ? tasks.filter(task => !privateKeys.includes(task.key)) : tasks;
    const progress = epicGroup.childProgress || computeEpicStoryProgress(canonicalTasks);
    const incomplete = Boolean(epicGroup.childrenIncomplete);
    const loading = Boolean(epicGroup.childrenLoading);
    const storyPoints = (((epicGroup && epicGroup.storyPoints) || 0)).toFixed(1);
    const titleId = `epic-panel-title-${epicKey}`;

    const panelRef = React.useRef(null);
    const sortHostRef = React.useRef(null);
    const descBodyRef = React.useRef(null);

    const [sort, setSort] = React.useState(DEFAULT_PANEL_SORT);
    const [sortOpen, setSortOpen] = React.useState(false);
    const [expanded, setExpanded] = React.useState(false);
    const [overflows, setOverflows] = React.useState(false);
    // §9.2's four states, as one value rather than three booleans that can disagree.
    const [description, setDescription] = React.useState({ status: 'loading' });
    const descriptionRef = React.useRef(description);
    descriptionRef.current = description;
    // React 19 re-assigns innerHTML whenever the dangerouslySetInnerHTML object changes identity, so
    // an inline object would rebuild the description DOM on every Board render (a pane-mode resize,
    // a hint update) and drop a table's scroll position and focus. One object per loaded payload.
    const descriptionMarkup = React.useMemo(
        () => (description.status === 'loaded' ? { __html: description.html } : null),
        [description],
    );
    const [attempt, setAttempt] = React.useState(0);

    const statusOrder = React.useMemo(() => buildPanelStatusOrder(columns), [columns]);
    const rows = React.useMemo(
        () => projectEngReadingOrder(sortPanelStories(tasks, { sort, statusOrder }), epicGroup.readingStoryKeys),
        [tasks, sort, statusOrder, epicGroup.readingStoryKeys],
    );

    // Lazily, one issue per opened panel, through the session cache — so a second open of the
    // same epic issues no request at all (§9.2). The rest of the panel is already populated from
    // data.epics and never waits on this.
    React.useEffect(() => {
        let cancelled = false;
        const previousDescription = descriptionRef.current;
        setDescription({ status: 'loading' });
        loadEpicDescription(backendUrl, { key: epicKey, includeSprint: showEpicSprint, workContext })
            .then((payload) => {
                if (cancelled) return;
                setDescription({
                    status: payload?.isEmpty ? 'empty' : 'loaded',
                    html: String(payload?.html || ''),
                    sprints: payload?.sprints,
                });
            })
            .catch((error) => {
                if (cancelled) return;
                if (isAuthenticationRequiredError(error)) {
                    setDescription(previousDescription);
                    return;
                }
                setDescription({ status: 'error', message: error?.message || 'Could not load the description.' });
            });
        return () => { cancelled = true; };
    }, [backendUrl, epicKey, attempt, showEpicSprint, workContext]);

    let epicSprint = 'Unavailable';
    if (description.status === 'loading') epicSprint = 'Loading…';
    if (Array.isArray(description.sprints)) epicSprint = formatPanelSprints(description.sprints, sprintNames);

    // Only offer "Show full description" when the body is actually taller than the clamp — an
    // affordance that reveals nothing is the dead control this plan calls a review stop. Measured
    // while clamped; once expanded the control stays so the reader can collapse again. A table
    // clipped by that same boundary is removed from sequential keyboard order until it is visible.
    React.useLayoutEffect(() => {
        const node = descBodyRef.current;
        if (!node || description.status !== 'loaded') return;
        if (!expanded) setOverflows(node.scrollHeight > node.clientHeight + 1);
        const bodyRect = node.getBoundingClientRect();
        node.querySelectorAll('.adf-table-scroll').forEach((tableScroller) => {
            const tableRect = tableScroller.getBoundingClientRect();
            const fullyVisible = (
                tableRect.top >= bodyRect.top - 1
                && tableRect.bottom <= bodyRect.bottom + 1
            );
            tableScroller.tabIndex = expanded || fullyVisible ? 0 : -1;
        });
    }, [description, expanded, overflows]);

    // §10.1: focus moves to the panel on open. The panel itself takes it, so a screen reader
    // announces the dialog rather than landing on whichever control happens to come first.
    React.useEffect(() => {
        panelRef.current?.focus();
    }, []);

    React.useEffect(() => {
        if (!sortOpen) return undefined;
        const onDocPointerDown = (event) => {
            if (sortHostRef.current && !sortHostRef.current.contains(event.target)) setSortOpen(false);
        };
        document.addEventListener('mousedown', onDocPointerDown);
        return () => document.removeEventListener('mousedown', onDocPointerDown);
    }, [sortOpen]);

    // Escape dismisses the innermost thing that is open. IssueFieldOptionMenu already stops Escape
    // propagating while focus is INSIDE the menu, but the menu opens with focus still on its
    // trigger until its options arrive — and Escape on the trigger bubbles here, where closing the
    // whole dialog would be the wrong answer. So an open menu is closed through its own hook's
    // close handler; nothing about the menus' keyboard behaviour is re-implemented.
    const MENU_CLOSERS = [
        ['.status-transition-menu', () => statusTransitions?.closeSingleIssueStatusControl?.()],
        ['.priority-transition-menu', () => priorityTransitions?.closePriorityControl?.()],
        ['.project-track-transition-menu', () => projectTrackTransitions?.closeProjectTrackControl?.()],
        ['.issue-person-editor-menu', () => issueFieldEdits?.closeEditor?.()],
    ];

    // Escape and the Tab cycle are handled on the panel, NOT on the document, so an inner
    // component that stops propagation keeps winning.
    const handleKeyDown = (event) => {
        if (event.key === 'Escape') {
            event.stopPropagation();
            if (sortOpen) {
                setSortOpen(false);
                return;
            }
            const openMenu = MENU_CLOSERS.find(([selector]) => panelRef.current?.querySelector(selector));
            if (openMenu) {
                openMenu[1]();
                return;
            }
            onClose?.();
            return;
        }
        if (event.key !== 'Tab') return;
        const focusable = Array.from(panelRef.current?.querySelectorAll(FOCUSABLE) || [])
            .filter((node) => node.offsetParent !== null || node === document.activeElement);
        if (!focusable.length) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        const active = document.activeElement;
        if (event.shiftKey && (active === first || active === panelRef.current)) {
            event.preventDefault();
            last.focus();
        } else if (!event.shiftKey && active === last) {
            event.preventDefault();
            first.focus();
        }
    };

    const statusLabel = epicStatusName(epic) || 'Unknown';
    const priorityLabel = epicPriorityName(epic);
    const trackValue = epic.projectTrack || '';
    const initiative = epic.initiative && epic.initiative.summary;

    const renderStoryStatus = (task) => {
        const name = task?.fields?.status?.name || 'Unknown';
        const className = getIssueStatusClassName(name);
        if (!transitionsEnabled || !statusTransitions) {
            return <StatusPill className={className} label={name} status={name} />;
        }
        return (
            <StatusTransitionMenu
                issue={task}
                fallbackIssueType="Story"
                issueKind={childEditable(task) ? names.childKind : undefined}
                statusLabel={name}
                statusClassName={className}
                sourceSurface="board"
                isOpen={statusTransitions.activeSingleIssueTarget?.key === task.key}
                options={statusTransitions.transitionOptions}
                optionsLoading={statusTransitions.transitionOptionsLoading}
                submitting={!!statusTransitions.pendingIssueKeys?.has(task.key)}
                error={statusTransitions.transitionError}
                errorCode={statusTransitions.transitionErrorCode}
                result={statusTransitions.transitionResult}
                onOpen={statusTransitions.openSingleIssueStatusControl}
                onPrefetch={statusTransitions.prefetchSingleIssueStatusOptions}
                onClose={statusTransitions.closeSingleIssueStatusControl}
                onSubmit={onSubmitStatusTransition}
                portalTarget={panelRef.current}
            />
        );
    };

    const renderPriorityControl = (issue, kind, label, issueKind) => {
        if (!transitionsEnabled || !priorityTransitions) {
            return renderPriorityIcon ? renderPriorityIcon(label, issue.key) : null;
        }
        return (
            <PriorityTransitionMenu
                issue={issue}
                fallbackIssueType={kind}
                issueKind={issueKind}
                priorityLabel={label}
                renderPriorityIcon={renderPriorityIcon}
                isOpen={priorityTransitions.activePriorityTarget?.key === issue.key}
                options={priorityTransitions.priorityOptions}
                optionsLoading={priorityTransitions.priorityOptionsLoading}
                submitting={priorityTransitions.prioritySubmitting
                    || !!priorityTransitions.pendingIssueKeys?.has(issue.key)}
                error={priorityTransitions.priorityError}
                result={priorityTransitions.priorityResult}
                onOpen={priorityTransitions.openPriorityControl}
                onClose={priorityTransitions.closePriorityControl}
                onSubmit={priorityTransitions.submitPriorityChange}
            />
        );
    };

    // The grouping row is the configured parent (Legacy Epic, new model Initiative). A child row is editable when it is the
    // planning level: a literal Story in Legacy, any non-subtask row in the new model, whose Board query admits only the
    // configured planning type. The server re-checks the issue's own type and role before any write.
    const childEditable = issue => (isCombinedWorkModel(workModel)
        ? Boolean(issue?.fields?.issuetype) && issue.fields.issuetype.subtask !== true
        : String(issue?.fields?.issuetype?.name || '').trim().toLowerCase() === 'story');
    const renderStoryField = (task, field) => {
        const isSprint = field === 'sprint';
        const sprintLabel = isSprint && formatPanelSprints(
            task.fields?.sprint ?? task.fields?.sprintIds ?? task.fields?.customfield_10101, sprintNames,
        );
        if (!issueFieldEdits || !childEditable(task)) return isSprint ? sprintLabel : formatStoryPointsFixed(task);
        const editor = issueFieldEdits.activeEditor;
        const active = editor?.issueKey === task.key && editor.field === field;
        const status = active ? issueFieldEdits.status : '';
        const metadata = active ? issueFieldEdits.metadata : null;
        const common = {
            issueKey: task.key,
            isOpen: active,
            loading: status === 'loading',
            submitting: status === 'queued' || status === 'saving',
            pending: issueFieldEdits.pendingIssueKeys?.has(task.key),
            error: active ? issueFieldEdits.errorMessage : '',
            recoveryMode: status === 'conflict' ? 'reload' : status === 'unknown' ? 'check_jira' : '',
            onOpen: () => issueFieldEdits.openEditor({ issueKey: task.key, field, issueKind: names.childKind, sourceSurface: 'board' }),
            onClose: reason => issueFieldEdits.closeEditor(reason, active ? editor.id : undefined),
            onReload: issueFieldEdits.reload,
            onCheckJira: issueFieldEdits.checkJira,
        };
        if (isSprint) {
            const currentSprint = metadata?.currentValue?.find(sprint => ['active', 'future'].includes(sprint.state.toLowerCase()));
            return <IssueTeamEditor {...common} fieldLabel="Sprint" currentValue={{ name: sprintLabel }}
                metadata={metadata && { ...metadata, currentValue: currentSprint }}
                onSelect={async sprint => {
                    if (await issueFieldEdits.submit(sprint.id)) common.onClose('saved');
                }} />;
        }
        return <StoryPointsEditor {...common} showUnit={false} metadata={metadata} formatValue={formatStoryPointsNumberFixed}
            currentValue={task.fields?.customfield_10004 ?? null} onSubmit={issueFieldEdits.submit} />;
    };

    const host = React.useId();
    const displayAssignee = issueFieldEdits?.getAssigneeOperation?.(epicKey)?.person || epic.assignee;
    const renderPersonEditor = (issue, role, field, label, value, triggerClassName = '') => {
        if (!issueFieldEdits || (role !== 'parent' && !childEditable(issue))) return value?.displayName || (field === 'deliveryOwner' ? 'Not set' : 'Unassigned');
        const active = issueFieldEdits.activeEditor?.issueKey === issue.key && issueFieldEdits.activeEditor.field === field;
        return (
            <IssuePersonEditor
                issueKey={issue.key} field={field} fieldLabel={label} currentValue={value}
                isOpen={active} metadata={active ? issueFieldEdits.metadata : null}
                suggestions={active ? issueFieldEdits.suggestions : []} query={active ? issueFieldEdits.searchQuery : ''}
                loading={active && issueFieldEdits.status === 'loading'} searching={active && issueFieldEdits.searching}
                submitting={active && ['queued', 'saving'].includes(issueFieldEdits.status)}
                pending={issueFieldEdits.pendingIssueKeys?.has(issue.key)} error={active ? issueFieldEdits.errorMessage : ''}
                statusMessage={active && issueFieldEdits.status === 'confirmed' ? 'Saved in Jira.' : active && issueFieldEdits.outcome?.status === 'observed' ? 'Current value loaded from Jira.' : ''}
                recoveryMode={active && issueFieldEdits.status === 'conflict' ? 'reload' : active && issueFieldEdits.status === 'unknown' ? 'check_jira' : ''}
                configurationChanged={active && issueFieldEdits.outcome?.configurationChanged === true} jiraUrl={jiraUrl}
                onOpen={() => issueFieldEdits.openEditor({ issueKey: issue.key, field, issueKind: role === 'parent' ? names.parentKind : names.childKind, sourceSurface: 'board' })}
                onClose={issueFieldEdits.closeEditor} onSearch={issueFieldEdits.search} onSelect={issueFieldEdits.submit}
                onReload={issueFieldEdits.reload} onCheckJira={issueFieldEdits.checkJira}
                portalTarget={panelRef.current} triggerClassName={triggerClassName}
                {...(field === 'assignee' && issueFieldEdits.assigneeProps?.({
                    issueKey: issue.key, currentValue: value, host, role,
                    issueKind: role === 'parent' ? names.parentKind : names.childKind, sourceSurface: 'board',
                }))}
            />
        );
    };

    return (
        <div
            className="epic-panel-backdrop"
            onMouseDown={(event) => { if (event.target === event.currentTarget) onClose?.(); }}
        >
            <div
                className={`epic-panel${expanded ? ' is-description-expanded' : ''}`}
                role="dialog"
                aria-modal="true"
                aria-labelledby={titleId}
                tabIndex={-1}
                ref={panelRef}
                onKeyDown={handleKeyDown}
            >
                <div className="m-head">
                    <div className="m-eyebrow">
                        <span>{epicKey}</span>
                        {initiative && <span aria-hidden="true">·</span>}
                        {initiative && <span>{names.ancestor}: {initiative}</span>}
                        {jiraUrl && (
                            <a href={`${jiraUrl}/browse/${epicKey}`} target="_blank" rel="noopener noreferrer">
                                Open in Jira ↗
                            </a>
                        )}
                        <button type="button" className="m-close" aria-label="Close" onClick={() => onClose?.()}>
                            ×
                        </button>
                    </div>
                    <div className="m-controls">
                        {renderPriorityControl(
                            { key: epicKey, priority: priorityLabel, summary },
                            names.parent,
                            priorityLabel,
                            names.parentKind,
                        )}
                        {(transitionsEnabled && projectTrackTransitions) ? (
                            <ProjectTrackTransitionMenu
                                epicKey={epicKey}
                                currentTrack={trackValue}
                                isOpen={projectTrackTransitions.activeProjectTrackTarget?.key === epicKey}
                                options={projectTrackTransitions.projectTrackOptions}
                                optionsLoading={projectTrackTransitions.projectTrackOptionsLoading}
                                submitting={projectTrackTransitions.projectTrackSubmitting
                                    || !!projectTrackTransitions.pendingProjectTrackIssueKeys?.has(epicKey)}
                                error={projectTrackTransitions.projectTrackError}
                                result={projectTrackTransitions.projectTrackResult}
                                onOpen={projectTrackTransitions.openProjectTrackControl}
                                onClose={projectTrackTransitions.closeProjectTrackControl}
                                onSubmit={projectTrackTransitions.submitProjectTrackChange}
                            />
                        ) : (
                            <span
                                className="epic-track-indicator"
                                title={`Project Track: ${getProjectTrackLabel(trackValue)}`}
                                aria-label={`Project Track: ${getProjectTrackLabel(trackValue)}`}
                            >
                                {getProjectTrackEmoji(trackValue)}
                            </span>
                        )}
                        {(transitionsEnabled && statusTransitions) ? (
                            <StatusTransitionMenu
                                issue={{ key: epicKey, summary, status: epic.status }}
                                fallbackIssueType="Epic"
                                issueKind={names.parentKind}
                                statusLabel={statusLabel}
                                statusClassName={getIssueStatusClassName(statusLabel)}
                                sourceSurface="board"
                                isOpen={statusTransitions.activeSingleIssueTarget?.key === epicKey}
                                options={statusTransitions.transitionOptions}
                                optionsLoading={statusTransitions.transitionOptionsLoading}
                                submitting={!!statusTransitions.pendingIssueKeys?.has(epicKey)}
                                error={statusTransitions.transitionError}
                                errorCode={statusTransitions.transitionErrorCode}
                                result={statusTransitions.transitionResult}
                                onOpen={statusTransitions.openSingleIssueStatusControl}
                                onPrefetch={statusTransitions.prefetchSingleIssueStatusOptions}
                                onClose={statusTransitions.closeSingleIssueStatusControl}
                                onSubmit={onSubmitStatusTransition}
                                portalTarget={panelRef.current}
                            />
                        ) : (
                            <StatusPill className={getIssueStatusClassName(statusLabel)} label={statusLabel} status={statusLabel} />
                        )}
                        <span className="m-sp">
                            {incomplete ? (loading ? `Loading ${workItemLabel}…` : `${workItemLabel} incomplete`)
                                : `${storyPoints} sp · ${progress.done} of ${progress.total} ${workItemLabel} done`}
                        </span>
                        <span className="eperson"><span className="lbl">Assignee</span><PersonAvatarSlot avatarUrl={displayAssignee?.avatarUrl} /><b>{renderPersonEditor({ key: epicKey }, 'parent', 'assignee', 'Assignee', epic.assignee)}</b></span>
                        <span className="eperson"><span className="lbl">Delivery owner</span><PersonAvatarSlot avatarUrl={epic.deliveryOwner?.avatarUrl} /><b>{renderPersonEditor({ key: epicKey }, 'parent', 'deliveryOwner', 'Delivery owner', epic.deliveryOwner)}</b></span>
                    </div>
                    <h2 className="m-title" id={titleId}>{summary}</h2>
                    {showEpicSprint && <div className="m-sec-label">Sprint: {epicSprint}</div>}
                </div>

                <div className="m-body">
                    <div className={`m-desc${description.status === 'loaded' && !expanded ? ' is-clamped' : ''}`}>
                        {description.status === 'loading' && (
                            <div className="m-desc-skeleton" aria-hidden="true">
                                <span /><span /><span />
                            </div>
                        )}
                        {description.status === 'empty' && (
                            <div className="group-modal-meta">No description</div>
                        )}
                        {description.status === 'error' && (
                            <div className="m-desc-error" role="alert">
                                <span>{description.message}</span>
                                <button type="button" className="m-desc-retry" onClick={() => setAttempt((n) => n + 1)}>
                                    Retry
                                </button>
                            </div>
                        )}
                        {description.status === 'loaded' && (
                            // Server-rendered and escaped by backend/epm/home.py's adf_to_html,
                            // with hrefs allowlisted to https?:/mailto: — the only HTML this app
                            // ever injects, and never raw Jira description markup (§9.2).
                            <div
                                className="m-desc-body"
                                ref={descBodyRef}
                                dangerouslySetInnerHTML={descriptionMarkup}
                            />
                        )}
                        {description.status === 'loaded' && (overflows || expanded) && (
                            <button
                                type="button"
                                className="m-desc-more"
                                aria-expanded={expanded}
                                onClick={() => setExpanded((wasExpanded) => !wasExpanded)}
                            >
                                {expanded ? 'Show less' : 'Show full description'}
                            </button>
                        )}
                    </div>

                    <div className="m-sec">
                        <div className="m-sec-head">
                            <span className="m-sec-label">{workItemLabel[0].toUpperCase() + workItemLabel.slice(1)} in scope</span>
                            <span className="m-sec-label">
                                {incomplete ? (loading ? 'Loading…' : 'Incomplete')
                                    : `${canonicalTasks.length} ${canonicalTasks.length === 1 ? workItemLabelSingular : workItemLabel} · ${storyPoints} sp`}
                            </span>
                            <span className="spacer" />
                            <div
                                className="sprint-dropdown sprint-dropdown-compact epic-panel-sort-dropdown"
                                ref={sortHostRef}
                            >
                                <div
                                    className={`sprint-dropdown-toggle ${sortOpen ? 'open' : ''}`}
                                    role="button"
                                    tabIndex={0}
                                    aria-label={`Sort ${workItemLabel}`}
                                    aria-expanded={sortOpen}
                                    onClick={() => setSortOpen((wasOpen) => !wasOpen)}
                                    onKeyDown={(event) => {
                                        if (event.key === 'Enter' || event.key === ' ') {
                                            event.preventDefault();
                                            setSortOpen((wasOpen) => !wasOpen);
                                        }
                                    }}
                                >
                                    <span className="cap">Sort</span>
                                    <span>{panelSortLabel(sort)}</span>
                                    <svg viewBox="0 0 12 12" fill="currentColor" aria-hidden="true"><path d="M6 9L1 4h10z" /></svg>
                                </div>
                                {sortOpen && (
                                    <div className="sprint-dropdown-panel">
                                        <div className="sprint-dropdown-list">
                                            {PANEL_SORT_OPTIONS.map((option) => (
                                                <div
                                                    key={option.value}
                                                    className={`sprint-dropdown-option ${sort === option.value ? 'selected' : ''}`}
                                                    role="button"
                                                    tabIndex={0}
                                                    onClick={() => { setSort(option.value); setSortOpen(false); onSortChange?.(); }}
                                                    onKeyDown={(event) => {
                                                        if (event.key === 'Enter' || event.key === ' ') {
                                                            event.preventDefault();
                                                            setSort(option.value);
                                                            setSortOpen(false);
                                                            onSortChange?.();
                                                        }
                                                    }}
                                                >
                                                    {option.label}
                                                </div>
                                            ))}
                                        </div>
                                        {/* Status order is the board's, left to right — stated
                                            here because it is not alphabetical and not obvious. */}
                                        <div className="group-modal-meta">Status follows the board, left to right</div>
                                    </div>
                                )}
                            </div>
                        </div>

                        {/* .story-subtasks-rows, not .story-subtasks-panel: the panel wrapper adds
                            Catch Up's enter animation and `overflow: hidden`, which would clip a
                            transition menu opened on the last row. The ROW classes — the thing
                            D22 governs — are inherited unchanged. */}
                        {incomplete && <div className="board-child-loading" role="status" aria-busy={loading}>
                            <span>{loading ? `Loading ${workItemLabel}…` : `${workItemLabel} could not finish loading. Retry the board to complete them.`}</span>
                            {loading && <div aria-hidden="true"><span className="board-loading-bar" /><span className="board-loading-bar" /><span className="board-loading-bar" /></div>}
                        </div>}
                        <div className="story-subtasks-rows">
                            <div className="story-subtask-head" aria-hidden="true">
                                <span className="story-subtask-sprint">Sprint</span>
                                <span className="story-subtask-sp">SP</span>
                                <span className="story-subtask-updated">Updated</span>
                            </div>
                            {rows.map((task) => (
                                <div
                                    key={task.key}
                                    className="story-subtask-row has-priority"
                                    data-story-key={task.key}
                                >
                                    {renderPriorityControl(task, names.child, task?.fields?.priority?.name || '', childEditable(task) ? names.childKind : undefined)}
                                    <a
                                        className="story-subtask-name"
                                        href={jiraUrl ? `${jiraUrl}/browse/${task.key}` : '#'}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                    >
                                        {privateKeys?.includes(task.key) && 'Outside scope · '}{task?.fields?.summary || task.key}
                                    </a>
                                    {renderStoryStatus(task)}
                                    <span className="story-subtask-assignee">{renderPersonEditor(task, 'child', 'assignee', 'Assignee', task?.fields?.assignee)}</span>
                                    <span className="story-subtask-sprint">
                                        <span>Sprint: </span>
                                        {renderStoryField(task, 'sprint')}
                                    </span>
                                    <span className="story-subtask-sp">
                                        {renderStoryField(task, 'storyPoints')}
                                    </span>
                                    {task?.fields?.updated ? (
                                        <time className="story-subtask-updated" dateTime={task.fields.updated}>
                                            {formatSubtaskUpdatedDate(task.fields.updated)}
                                        </time>
                                    ) : (
                                        <span className="story-subtask-updated">No update</span>
                                    )}
                                </div>
                            ))}
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
}
