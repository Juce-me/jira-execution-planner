import * as React from 'react';
import { parseStoryPointsDraft } from '../eng/engIssueFieldEditUtils.js';

function displayStoryPoints(value, blank = false) {
    return typeof value === 'number' && Number.isFinite(value) ? String(value) : (blank ? '' : '0');
}

export default function StoryPointsEditor({
    issueKey,
    currentValue = null,
    isOpen = false,
    metadata = null,
    loading = false,
    submitting = false,
    pending = false,
    planningPoints = false,
    error = '',
    statusMessage = '',
    recoveryMode = '',
    configurationChanged = false,
    onOpen,
    onClose,
    onSubmit,
    onReload,
    onCheckJira,
    triggerClassName = '',
    showUnit = true,
    formatValue,
    // #311 alert-row hosts only (every other host keeps the behaviour below unchanged): `retainedDraft` is the controller-owned
    // draft text (it outlives this element; while it exists a metadata change never re-seeds the input), `onDraftChange`
    // records typing into it, `lane` renders the feedback as a visible fixed lane after the editor (always present, empty
    // when idle) holding the host's `laneActions`, and `holdOnBlur` (a failed, stale or unknown write) keeps a lane editor
    // open on blur so the typed value is not discarded.
    retainedDraft = null,
    onDraftChange,
    lane = false,
    laneActions = null,
    holdOnBlur = false,
    // #311 My Team person rows only: `blankWhenMissing` opens a missing value as an empty input (Enter on an untouched empty
    // input closes without a write; a typed 0 writes 0), and `feedbackId` keeps two editors of one ticket's feedback ids apart.
    blankWhenMissing = false,
    feedbackId: feedbackIdProp = '',
}) {
    const inputRef = React.useRef(null);
    const submittedRef = React.useRef(false);
    const recoveryRef = React.useRef('');
    const [draft, setDraft] = React.useState(() => displayStoryPoints(currentValue, blankWhenMissing));
    const [validationError, setValidationError] = React.useState('');
    const recoveryLocked = recoveryMode === 'reload' || recoveryMode === 'check_jira';
    // Keep the value seen at the first keystroke. A late read must neither replace typing nor silently rebase it.
    const typedBase = React.useRef(undefined);
    const readOnly = !isOpen || submitting || recoveryLocked || (loading ? !planningPoints : metadata?.editable !== true);

    React.useEffect(() => {
        if (isOpen) return;
        typedBase.current = undefined;
        submittedRef.current = false;
        setValidationError('');
        if (!planningPoints || !pending) setDraft(retainedDraft ?? displayStoryPoints(currentValue, blankWhenMissing));
    }, [currentValue, isOpen, retainedDraft, planningPoints && pending]);

    React.useEffect(() => {
        if (typedBase.current !== undefined || !isOpen || !metadata?.mappingRevision || retainedDraft !== null) return;
        submittedRef.current = false;
        setValidationError('');
        setDraft(displayStoryPoints(metadata.currentValue, blankWhenMissing));
    }, [isOpen, metadata?.mappingRevision, metadata?.currentValue, planningPoints && recoveryMode]);

    React.useEffect(() => {
        if (!isOpen) {
            recoveryRef.current = '';
            return;
        }
        if (!recoveryMode || recoveryRef.current === recoveryMode) return;
        recoveryRef.current = recoveryMode;
        typedBase.current = undefined;
        const recover = recoveryMode === 'reload' ? onReload : onCheckJira;
        Promise.resolve(recover?.()).finally(() => {
            if (!planningPoints) requestAnimationFrame(() => inputRef.current?.focus());
        });
    }, [isOpen, recoveryMode, onReload, onCheckJira]);

    const resetAndClose = reason => {
        setValidationError('');
        setDraft(displayStoryPoints(currentValue, blankWhenMissing));
        onClose?.(reason);
    };

    const save = async () => {
        if (submittedRef.current || readOnly) return;
        const typed = inputRef.current?.value ?? draft;
        if (blankWhenMissing && String(typed).trim() === '' && typeof metadata?.currentValue !== 'number') {
            submittedRef.current = true;
            inputRef.current?.blur();
            submittedRef.current = false;
            resetAndClose('unchanged');
            return;
        }
        const parsed = parseStoryPointsDraft(typed);
        if (!parsed.valid) {
            setValidationError('Enter a non-negative number.');
            return;
        }
        setValidationError('');
        setDraft(displayStoryPoints(parsed.value));
        if (typeof metadata?.currentValue === 'number' && metadata.currentValue === parsed.value) {
            submittedRef.current = true;
            inputRef.current?.blur();
            submittedRef.current = false;
            resetAndClose('unchanged');
            return;
        }
        submittedRef.current = true;
        recoveryRef.current = '';
        const result = planningPoints ? await onSubmit?.(parsed.value, typedBase.current) : await onSubmit?.(parsed.value);
        submittedRef.current = false;
        if (result) {
            inputRef.current?.blur();
            onClose?.('saved');
        }
    };

    const inputValue = !isOpen && formatValue ? formatValue(currentValue) : draft;
    const feedback = validationError || (configurationChanged
        ? 'Jira field configuration changed. Review the issue in Jira before trying again.'
        : error || statusMessage || (pending || submitting ? 'Saving Story Points.' : ''));

    const feedbackRole = validationError || error ? 'alert' : 'status';
    // The lane has its own id: an alert row and the Story's card can both show feedback for one key (a pending write).
    const feedbackId = feedbackIdProp || `story-points-${lane ? 'lane' : 'feedback'}-${issueKey}`;
    const editor = (
        <span
            className={`story-points-editor-wrap ${triggerClassName}${pending ? ' is-pending' : ''}`.trim()}
            // An alert row's editor leaves `data-issue-key` to the Story's card, which reveals and highlight find by it.
            data-issue-key={lane ? undefined : String(issueKey || '')}
        >
            <input
                ref={inputRef}
                className="story-points-editor"
                type="text"
                inputMode="decimal"
                aria-label="Story Points"
                aria-invalid={!!(validationError || error)}
                aria-describedby={feedback ? feedbackId : undefined}
                aria-busy={pending || loading || submitting}
                title={feedback || 'Story Points'}
                value={inputValue}
                readOnly={readOnly}
                disabled={planningPoints && pending && !isOpen}
                style={{ width: `${Math.max(1, inputValue.length + 0.35)}ch` }}
                onFocus={(event) => {
                    if (!isOpen) onOpen?.();
                    const input = event.currentTarget;
                    if (planningPoints) input.select();
                    else requestAnimationFrame(() => input.select());
                }}
                onChange={event => {
                    if (planningPoints && typedBase.current === undefined) typedBase.current = loading ? currentValue : metadata.currentValue;
                    setDraft(event.target.value);
                    setValidationError('');
                    onDraftChange?.(event.target.value);
                }}
                onBlur={() => {
                    if (submittedRef.current) return;
                    // A lane editor with a failed, stale or unknown write keeps its typed value: blur never discards it.
                    if (isOpen && !(lane && (holdOnBlur || validationError))) resetAndClose('outside');
                }}
                onKeyDown={event => {
                    event.stopPropagation();
                    if (event.key === 'Enter') {
                        event.preventDefault();
                        save();
                    } else if (event.key === 'Escape') {
                        event.preventDefault();
                        resetAndClose('escape');
                        submittedRef.current = true;
                        event.currentTarget.blur();
                        submittedRef.current = false;
                    }
                }}
                onPointerDown={event => event.stopPropagation()}
                onClick={event => event.stopPropagation()}
                onDragStart={event => { event.preventDefault(); event.stopPropagation(); }}
            />
            {showUnit && <span className="story-points-editor-unit" aria-hidden="true" onClick={() => inputRef.current?.focus()}>SP</span>}
            {!lane && feedback && (
                <span id={feedbackIdProp || `story-points-feedback-${issueKey}`} className="story-points-editor-feedback" role={feedbackRole}>
                    {feedback}
                </span>
            )}
        </span>
    );
    if (!lane) return editor;
    return (
        <>
            {editor}
            <span id={feedbackId} className="story-points-editor-feedback story-points-editor-feedback--lane" role={feedback ? feedbackRole : undefined}>
                {feedback && <span className="story-points-editor-feedback-text">{feedback}</span>}
                {laneActions}
            </span>
        </>
    );
}
