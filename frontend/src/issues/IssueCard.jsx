import * as React from 'react';
import StatusPill from '../ui/StatusPill.jsx';
import StatusTransitionMenu from './StatusTransitionMenu.jsx';
import PriorityTransitionMenu from './PriorityTransitionMenu.jsx';
import { getIssueStatusClassName, getIssueTeamLabel, normalizeIssueStatus } from './issueViewUtils.js';
import IssueDependencies, { buildIssueDependencyViewModel } from './IssueDependencies.jsx';
import { buildStorySubtaskProgress, formatSubtaskUpdatedDate } from './subtaskProgressUtils.js';
import IssuePersonEditor from './IssuePersonEditor.jsx';
import PersonAvatar from '../ui/PersonAvatar.jsx';
import StoryPointsEditor from './StoryPointsEditor.jsx';
import WorkTypeGlyph from './WorkTypeGlyph.jsx';
import { WORK_MODEL_LEGACY, resolveEntityNames } from '../eng/engWorkModel.js';
import RelatedItemsControl from '../eng/RelatedItemsControl.jsx';

export const IssueCardContext = React.createContext({});
export const REMOVE_FADE_MS = 240;
const SUBTASK_PANEL_EXIT_MS = 140;
const LEGACY_NAMES = resolveEntityNames(WORK_MODEL_LEGACY);

export default function IssueCard({
    task,
    jiraUrl,
    teamInfo,
    teamLabel,
    statusClassName,
    renderPriorityIcon = () => null,
    readingDeparture = false,
    allowSelection = false,
    isSelected = false,
    onToggleSelection,
    onRemove,
    isLeaving = false,
    shouldRenderIssueDependencies = false,
    dependencyContext = {},
    subtaskState = null,
    onToggleSubtasks,
    onRetrySubtasks,
    statusTransitionEnabled = false,
    statusTransitionSourceSurface = 'catch_up',
    statusTransitionActiveKey = null,
    statusTransitionOptions = null,
    statusTransitionOptionsLoading = false,
    statusTransitionError = '',
    statusTransitionErrorCode = '',
    statusTransitionResult = null,
    statusTransitionPendingIssueKeys = null,
    onOpenStatusTransition,
    onPrefetchStatusTransition,
    onCloseStatusTransition,
    onSubmitStatusTransition,
    priorityTransitionEnabled = false,
    priorityTransitionActiveKey = null,
    priorityTransitionOptions = null,
    priorityTransitionOptionsLoading = false,
    priorityTransitionSubmitting = false,
    priorityTransitionError = '',
    priorityTransitionResult = null,
    priorityTransitionPendingIssueKeys = null,
    onOpenPriorityTransition,
    onClosePriorityTransition,
    onSubmitPriorityTransition,
    onboardingPreviewSession = null,
    onPreviewLifecycleChange,
    issueFieldEdits = null,
    // ENG passes the viewed configuration's EntityNames, the planning-leaf role and the App's Initiative icon; EPM passes none
    // and keeps the Legacy defaults and the type-name leaf test.
    entityNames = null,
    isPlanningLeaf,
    InitiativeIcon = null,
    // Catch Up only: `{label, ambiguousWord}` while lineage applies to the view (reserves the related-item slot).
    relatedItems = null,
}) {
    if (readingDeparture) { statusTransitionEnabled = false; priorityTransitionEnabled = false; issueFieldEdits = null; onRemove = null; onToggleSubtasks = null; onRetrySubtasks = null; subtaskState = null; }
    const statusName = task.fields.status?.name;
    const isKilled = statusName === 'Killed';
    const isDone = statusName === 'Done';
    const isIncomplete = normalizeIssueStatus(statusName) === 'incomplete';
    const canSelect = !readingDeparture && allowSelection;
    const embeddedSubtaskSummary = task.fields.subtaskSummary || null;
    const activeSubtaskSummary = subtaskState?.summary || embeddedSubtaskSummary;
    const subtaskProgress = buildStorySubtaskProgress(activeSubtaskSummary);
    const showSubtaskControl = subtaskProgress.total > 0 || subtaskState?.expanded || subtaskState?.loading;
    const subtaskPanelId = `story-subtasks-${task.key}`;
    const subtaskCountLabel = `${subtaskProgress.total} ${subtaskProgress.total === 1 ? 'subtask' : 'subtasks'}`;
    const [isRemoveFading, setIsRemoveFading] = React.useState(false);
    const removeTimerRef = React.useRef(null);
    const [renderSubtaskPanel, setRenderSubtaskPanel] = React.useState(!!subtaskState?.expanded);
    const [isSubtaskPanelClosing, setIsSubtaskPanelClosing] = React.useState(false);
    React.useEffect(() => {
        return () => {
            if (removeTimerRef.current) {
                window.clearTimeout(removeTimerRef.current);
            }
        };
    }, []);
    React.useEffect(() => {
        if (subtaskState?.expanded) {
            setRenderSubtaskPanel(true);
            setIsSubtaskPanelClosing(false);
            return undefined;
        }
        if (!renderSubtaskPanel) return undefined;
        setIsSubtaskPanelClosing(true);
        const timer = window.setTimeout(() => {
            setRenderSubtaskPanel(false);
            setIsSubtaskPanelClosing(false);
        }, SUBTASK_PANEL_EXIT_MS);
        return () => window.clearTimeout(timer);
    }, [subtaskState?.expanded, renderSubtaskPanel]);
    const handleRemove = () => {
        if (isRemoveFading) return;
        setIsRemoveFading(true);
        removeTimerRef.current = window.setTimeout(() => {
            onRemove?.(task);
        }, REMOVE_FADE_MS);
    };
    const subtaskToggle = !readingDeparture && showSubtaskControl ? (
        <button
            type="button"
            className={`story-subtasks-toggle${subtaskState?.expanded ? ' is-expanded' : ''}`}
            onClick={(event) => {
                event.stopPropagation();
                onToggleSubtasks?.(task);
            }}
            aria-expanded={!!subtaskState?.expanded}
            aria-controls={subtaskPanelId}
            aria-label={`${subtaskState?.expanded ? 'Hide' : 'Show'} subtasks for ${task.key}`}
        >
            <span className="story-subtasks-count">{subtaskCountLabel}</span>
            <span className="story-subtasks-progress" aria-hidden="true">
                <span className="story-subtasks-progress-track">
                    {subtaskProgress.hasDone && (
                        <span className="story-subtasks-progress-segment story-subtasks-progress-done" style={{ width: subtaskProgress.doneWidth }} />
                    )}
                    {subtaskProgress.hasInProgress && (
                        <span className="story-subtasks-progress-segment story-subtasks-progress-in-progress" style={{ width: subtaskProgress.inProgressWidth }} />
                    )}
                </span>
                <span className="story-subtasks-progress-percent">{subtaskProgress.percentLabel}</span>
            </span>
        </button>
    ) : null;
    const dependencyModel = buildIssueDependencyViewModel({
        task,
        shouldRender: shouldRenderIssueDependencies,
        entries: dependencyContext.dependencyData?.[task.key] || [],
        dependencyFocus: dependencyContext.dependencyFocus,
        dependencyHover: dependencyContext.dependencyHover,
        activeDependencyFocus: dependencyContext.activeDependencyFocus,
        focusRelatedSet: dependencyContext.focusRelatedSet,
        issueByKey: dependencyContext.issueByKey,
        visibleTaskKeySet: dependencyContext.visibleTaskKeySet,
        dependencyLookupCache: dependencyContext.dependencyLookupCache,
        normalizeStatus: dependencyContext.normalizeStatus || normalizeIssueStatus,
        getTeamInfo: dependencyContext.getTeamInfo,
    });
    const storyPoints = task.fields.customfield_10004;
    const fieldEditingEnabled = issueFieldEdits
        // A card is the planning leaf: ENG says so by role; without it, a Story or an Epic by type name (EPM). The server alone
        // decides the write target from the mapped type; a parent never renders as a card, so this opens nothing new.
        && (isPlanningLeaf ?? ['story', 'epic'].includes(String(task.fields.issuetype?.name || '').trim().toLowerCase()))
        && task.fields.issuetype?.subtask !== true;
    const host = React.useId();
    const assignee = fieldEditingEnabled && issueFieldEdits.assigneeProps?.({
        issueKey: task.key, currentValue: task.fields.assignee, host,
        role: 'child', issueKind: (entityNames || LEGACY_NAMES).childKind, sourceSurface: statusTransitionSourceSurface,
    });
    // An editor opened by an alert row (`host`, #311) is that row's: one issue key has one open editor, never the card's too.
    const fieldIsActive = field => fieldEditingEnabled
        && issueFieldEdits.activeEditor?.issueKey === task.key
        && issueFieldEdits.activeEditor.field === field
        && !issueFieldEdits.activeEditor.host;
    const fieldEditorProps = field => {
        const active = fieldIsActive(field);
        return {
            isOpen: active,
            metadata: active ? issueFieldEdits.metadata : null,
            loading: active && issueFieldEdits.status === 'loading',
            submitting: active && ['queued', 'saving'].includes(issueFieldEdits.status),
            pending: issueFieldEdits.pendingIssueKeys?.has(task.key),
            error: active ? issueFieldEdits.errorMessage : '',
            statusMessage: active && issueFieldEdits.status === 'confirmed' ? 'Saved in Jira.' : active && issueFieldEdits.outcome?.status === 'observed' ? 'Current value loaded from Jira.' : '',
            recoveryMode: active && issueFieldEdits.status === 'conflict' ? 'reload' : active && issueFieldEdits.status === 'unknown' ? 'check_jira' : '',
            configurationChanged: active && issueFieldEdits.outcome?.configurationChanged === true,
            jiraUrl,
            onOpen: () => issueFieldEdits.openEditor({ issueKey: task.key, field, issueKind: (entityNames || LEGACY_NAMES).childKind, sourceSurface: statusTransitionSourceSurface }),
            onClose: issueFieldEdits.closeEditor,
            onReload: issueFieldEdits.reload,
            onCheckJira: issueFieldEdits.checkJira,
        };
    };
    const taskKeyHref = jiraUrl ? `${jiraUrl}/browse/${task.key}` : '#';
    const taskKeyLink = (
        <a
            className="task-key-link"
            href={taskKeyHref}
            target="_blank"
            rel="noopener noreferrer"
        >
            {task.key}
        </a>
    );
    const storyPointsNode = fieldEditingEnabled ? (
        <StoryPointsEditor
            issueKey={task.key} currentValue={storyPoints} {...fieldEditorProps('storyPoints')}
            onSubmit={issueFieldEdits.submit} triggerClassName="task-inline-sp"
        />
    ) : <span className="task-inline-sp">{storyPoints ?? 0} SP</span>;
    const planningSelectionLabel = `Select ${task.key} for sprint planning`;
    const selectionCheckbox = canSelect ? (
        <input
            type="checkbox"
            className="task-checkbox"
            checked={isSelected}
            onChange={() => onToggleSelection(task.key)}
            title="Select for sprint planning"
            aria-label={planningSelectionLabel}
        />
    ) : null;

    return (
        <div
            className={`task-item priority-${task.fields.priority?.name.toLowerCase()} ${isDone ? 'status-done' : ''} ${isKilled ? 'status-killed' : ''} ${isIncomplete ? 'status-incomplete' : ''} ${dependencyModel.isFocusActive && !dependencyModel.isRelated ? 'is-dimmed' : ''} ${dependencyModel.isFocused ? 'is-focused' : ''} ${dependencyModel.isUpstream ? 'is-upstream' : ''} ${dependencyModel.isDownstream ? 'is-downstream' : ''} ${isRemoveFading || isLeaving ? 'is-removing' : ''}`}
            data-reading-departure={readingDeparture || undefined}
            data-task-key={task.key}
            data-task-id={task.id || task.key}
            data-issue-key={task.key}
            data-onboarding-target="hierarchy-story"
        >
            {readingDeparture && <div role="status" className="story-readiness-notice">No longer in the current scope. Read-only until you leave this item.</div>}
            <div className="task-header">
                {onRemove && (
                    <button
                        className="task-remove"
                        onClick={handleRemove}
                        disabled={isRemoveFading || isLeaving}
                        title="Remove task from view"
                        type="button"
                    >
                        &times;
                    </button>
                )}
                <div className="task-headline">
                    <span className="story-icon" aria-hidden="true" title={(entityNames || LEGACY_NAMES).child.toUpperCase()}>
                        <WorkTypeGlyph level={(entityNames || LEGACY_NAMES).childLevel} typeId={entityNames?.childTypeId} InitiativeIcon={InitiativeIcon} />
                    </span>
                    {priorityTransitionEnabled ? (
                        <PriorityTransitionMenu
                            issue={task}
                            fallbackIssueType="Story"
                            issueKind={entityNames?.childKind}
                            priorityLabel={task.fields.priority?.name}
                            renderPriorityIcon={renderPriorityIcon}
                            isOpen={priorityTransitionActiveKey === task.key}
                            options={priorityTransitionOptions}
                            optionsLoading={priorityTransitionOptionsLoading}
                            submitting={priorityTransitionSubmitting || !!priorityTransitionPendingIssueKeys?.has(task.key)}
                            error={priorityTransitionError}
                            result={priorityTransitionResult}
                            onOpen={onOpenPriorityTransition}
                            onClose={onClosePriorityTransition}
                            onSubmit={onSubmitPriorityTransition}
                            previewOnly={onboardingPreviewSession}
                            onPreviewLifecycleChange={onPreviewLifecycleChange}
                        />
                    ) : (
                        renderPriorityIcon(task.fields.priority?.name, task.key)
                    )}
                    <h3 className="task-title">
                        {isIncomplete && <span className="task-incomplete-icon" title="Incomplete - work started but not finished this sprint">&#9680;</span>}
                        <a
                            href={jiraUrl ? `${jiraUrl}/browse/${task.key}` : '#'}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={task.fields.summary || task.key}
                            aria-label={task.fields.summary || task.key}
                        >
                            {task.fields.summary}
                        </a>
                    </h3>
                    {canSelect && selectionCheckbox}
                    {relatedItems && !readingDeparture && <RelatedItemsControl issueKey={task.key} lineage={task.fields.lineage} names={relatedItems} jiraUrl={jiraUrl} />}
                </div>
                <div className="task-header-right">
                    <span className="task-inline-meta">
                        {taskKeyLink}
                        {storyPointsNode}
                    </span>
                </div>
            </div>
            <div className="task-detail-row">
                <div className="task-meta">
                    {readingDeparture ? null : statusTransitionEnabled ? (
                        <StatusTransitionMenu
                            issue={task}
                            fallbackIssueType="Story"
                            issueKind={entityNames?.childKind}
                            statusLabel={statusName}
                            statusClassName={statusClassName || getIssueStatusClassName(statusName)}
                            sourceSurface={statusTransitionSourceSurface}
                            isOpen={statusTransitionActiveKey === task.key}
                            options={statusTransitionOptions}
                            optionsLoading={statusTransitionOptionsLoading}
                            submitting={!!statusTransitionPendingIssueKeys?.has(task.key)}
                            error={statusTransitionError}
                            errorCode={statusTransitionErrorCode}
                            result={statusTransitionResult}
                            onOpen={onOpenStatusTransition}
                            onPrefetch={onPrefetchStatusTransition}
                            onClose={onCloseStatusTransition}
                            onSubmit={onSubmitStatusTransition}
                            previewOnly={onboardingPreviewSession}
                            onPreviewLifecycleChange={onPreviewLifecycleChange}
                        />
                    ) : (
                        <StatusPill
                            className={statusClassName || getIssueStatusClassName(statusName)}
                            label={statusName}
                            status={statusName}
                        />
                    )}
                    <span className="task-team">{teamLabel || getIssueTeamLabel(teamInfo)}</span>
                    {(task.fields.assignee || fieldEditingEnabled) && (
                        <span className="task-assignee">
                            <span className="task-assignee-icon" aria-hidden="true">
                                <PersonAvatar avatarUrl={(assignee ? assignee.currentValue : task.fields.assignee)?.avatarUrl}>
                                    <svg viewBox="0 0 24 24" fill="none">
                                        <path d="M12 12a4.5 4.5 0 1 0-4.5-4.5A4.5 4.5 0 0 0 12 12Z" stroke="currentColor" strokeWidth="1.6"/>
                                        <path d="M4 20c1.8-4 6-5.5 8-5.5S18.2 16 20 20" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"/>
                                    </svg>
                                </PersonAvatar>
                            </span>
                            {fieldEditingEnabled ? (
                                <IssuePersonEditor
                                    issueKey={task.key} field="assignee" fieldLabel="Assignee" currentValue={task.fields.assignee}
                                    {...fieldEditorProps('assignee')}
                                    suggestions={fieldIsActive('assignee') ? issueFieldEdits.suggestions : []}
                                    query={fieldIsActive('assignee') ? issueFieldEdits.searchQuery : ''}
                                    searching={fieldIsActive('assignee') && issueFieldEdits.searching}
                                    onSearch={issueFieldEdits.search} onSelect={issueFieldEdits.submit}
                                    {...assignee}
                                />
                            ) : task.fields.assignee.displayName}
                        </span>
                    )}
                    {task.fields.updated && (
                        <span className="task-updated">
                            Last Update: {new Date(task.fields.updated).toLocaleDateString('en-CA')}
                        </span>
                    )}
                    {subtaskToggle && (
                        <span className="task-subtask-meta">
                            {subtaskToggle}
                        </span>
                    )}
                </div>
                <IssueDependencies
                    task={task}
                    jiraUrl={jiraUrl}
                    model={dependencyModel}
                    placement="header"
                />
            </div>
            <IssueDependencies
                task={task}
                jiraUrl={jiraUrl}
                model={dependencyModel}
                placement="details"
                dependencyLookupLoading={dependencyContext.dependencyLookupLoading}
                onHoverEnter={dependencyContext.onHoverEnter}
                onHoverLeave={dependencyContext.onHoverLeave}
            />
            {!readingDeparture && renderSubtaskPanel && (
                <div id={subtaskPanelId} className={`story-subtasks-panel${isSubtaskPanelClosing ? ' is-closing' : ''}`} aria-live="polite">
                    {subtaskState?.loading ? (
                        <div className="story-subtasks-message">Loading subtasks...</div>
                    ) : subtaskState?.error ? (
                        <div className="story-subtasks-message story-subtasks-error">
                            <span>{subtaskState.error}</span>
                            <button
                                type="button"
                                onClick={(event) => {
                                    event.stopPropagation();
                                    onRetrySubtasks?.(task);
                                }}
                            >
                                Retry
                            </button>
                        </div>
                    ) : (subtaskState?.items || []).length === 0 ? (
                        <div className="story-subtasks-message">No subtasks in selected sprint.</div>
                    ) : (
                        <div className="story-subtasks-rows">
                            {subtaskState.items.map((subtask) => (
                                <div key={subtask.key || subtask.id} className="story-subtask-row">
                                    <a
                                        className="story-subtask-name"
                                        href={jiraUrl ? `${jiraUrl}/browse/${subtask.key}` : '#'}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                    >
                                        {subtask.summary || subtask.key}
                                    </a>
                                    {readingDeparture ? null : statusTransitionEnabled ? (
                                        <StatusTransitionMenu
                                            issue={subtask}
                                            fallbackIssueType="Subtask"
                                            statusLabel={subtask.status?.name || 'Unknown'}
                                            statusClassName={getIssueStatusClassName(subtask.status?.name)}
                                            sourceSurface={statusTransitionSourceSurface}
                                            isOpen={statusTransitionActiveKey === subtask.key}
                                            options={statusTransitionOptions}
                                            optionsLoading={statusTransitionOptionsLoading}
                                            submitting={!!statusTransitionPendingIssueKeys?.has(subtask.key)}
                                            error={statusTransitionError}
                                            errorCode={statusTransitionErrorCode}
                                            result={statusTransitionResult}
                                            onOpen={onOpenStatusTransition}
                                            onPrefetch={onPrefetchStatusTransition}
                                            onClose={onCloseStatusTransition}
                                            onSubmit={onSubmitStatusTransition}
                                            previewOnly={onboardingPreviewSession}
                                            onPreviewLifecycleChange={onPreviewLifecycleChange}
                                        />
                                    ) : (
                                        <StatusPill
                                            className={getIssueStatusClassName(subtask.status?.name)}
                                            label={subtask.status?.name || 'Unknown'}
                                            status={subtask.status?.name}
                                        />
                                    )}
                                    <span className="story-subtask-assignee">{subtask.assignee?.displayName || 'Unassigned'}</span>
                                    {subtask.updated ? (
                                        <time className="story-subtask-updated" dateTime={subtask.updated}>
                                            {formatSubtaskUpdatedDate(subtask.updated)}
                                        </time>
                                    ) : (
                                        <span className="story-subtask-updated">No update</span>
                                    )}
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
