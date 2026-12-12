import * as React from 'react';
import { parseStoryPointsDraft } from '../eng/engIssueFieldEditUtils.js';

function displayStoryPoints(value) {
    return typeof value === 'number' && Number.isFinite(value) ? String(value) : '0';
}

export default function StoryPointsEditor({
    issueKey,
    currentValue = null,
    isOpen = false,
    metadata = null,
    loading = false,
    submitting = false,
    pending = false,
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
}) {
    const inputRef = React.useRef(null);
    const submittedRef = React.useRef(false);
    const recoveryRef = React.useRef('');
    const [draft, setDraft] = React.useState(() => displayStoryPoints(currentValue));
    const [validationError, setValidationError] = React.useState('');
    const recoveryLocked = recoveryMode === 'reload' || recoveryMode === 'check_jira';
    const readOnly = !isOpen || loading || submitting || recoveryLocked || metadata?.editable !== true;

    React.useEffect(() => {
        if (isOpen) return;
        submittedRef.current = false;
        setValidationError('');
        setDraft(retainedDraft ?? displayStoryPoints(currentValue));
    }, [currentValue, isOpen, retainedDraft]);

    React.useEffect(() => {
        if (!isOpen || !metadata?.mappingRevision || retainedDraft !== null) return;
        submittedRef.current = false;
        setValidationError('');
        setDraft(displayStoryPoints(metadata.currentValue));
    }, [isOpen, metadata?.mappingRevision, metadata?.currentValue]);

    React.useEffect(() => {
        if (!isOpen) {
            recoveryRef.current = '';
            return;
        }
        if (!recoveryMode || recoveryRef.current === recoveryMode) return;
        recoveryRef.current = recoveryMode;
        const recover = recoveryMode === 'reload' ? onReload : onCheckJira;
        Promise.resolve(recover?.()).finally(() => {
            requestAnimationFrame(() => inputRef.current?.focus());
        });
    }, [isOpen, recoveryMode, onReload, onCheckJira]);

    const resetAndClose = reason => {
        setValidationError('');
        setDraft(displayStoryPoints(currentValue));
        onClose?.(reason);
    };

    const save = async () => {
        if (submittedRef.current || readOnly) return;
        const parsed = parseStoryPointsDraft(inputRef.current?.value ?? draft);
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
        const result = await onSubmit?.(parsed.value);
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
    const feedbackId = `story-points-${lane ? 'lane' : 'feedback'}-${issueKey}`;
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
                style={{ width: `${Math.max(1, inputValue.length + 0.35)}ch` }}
                onFocus={(event) => {
                    if (!isOpen) onOpen?.();
                    const input = event.currentTarget;
                    requestAnimationFrame(() => input.select());
                }}
                onChange={event => {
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
                <span id={`story-points-feedback-${issueKey}`} className="story-points-editor-feedback" role={feedbackRole}>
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
