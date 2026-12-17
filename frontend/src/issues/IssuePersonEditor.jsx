import * as React from 'react';
import { createPortal } from 'react-dom';
import useIssueFieldPopover from './useIssueFieldPopover.js';
import { matchesIssueUserQuery } from '../eng/engIssueFieldEditUtils.js';

const SEARCH_THRESHOLD = 3;

function textLength(value) {
    return Array.from(String(value || '').trim()).length;
}

function optionDisabled(person) {
    return person?.eligibility === 'ineligible' || person?.disabled === true;
}

// One issue may have several mounted controls (for example a Board card and its panel).
// Prefer the opener and hand the announcement to a surviving copy on unmount.
const errorHosts = new Map();
function useErrorAnnouncement(key, host, origin) {
    const [announce, setAnnounce] = React.useState(false);
    React.useLayoutEffect(() => {
        if (!key) return;
        const hosts = errorHosts.get(key) || new Set();
        errorHosts.set(key, hosts);
        const entry = { preferred: host === origin, setAnnounce };
        const elect = () => {
            const owner = [...hosts].find(item => item.preferred) || hosts.values().next().value;
            hosts.forEach(item => item.setAnnounce(item === owner));
        };
        hosts.add(entry);
        elect();
        return () => {
            hosts.delete(entry);
            if (hosts.size) elect();
            else errorHosts.delete(key);
        };
    }, [key, host, origin]);
    return Boolean(key && announce);
}

export default function IssuePersonEditor({
    issueKey,
    field = 'assignee',
    fieldLabel = 'Assignee',
    ordinaryInline = false,
    operation,
    host,
    onDismissError,
    currentValue = null,
    isOpen = false,
    metadata = null,
    suggestions = [],
    query,
    loading = false,
    searching = false,
    submitting = false,
    pending = false,
    error = '',
    statusMessage = '',
    recoveryMode = '',
    configurationChanged = false,
    jiraUrl = '',
    onOpen,
    onClose,
    onSearch,
    onSelect,
    onReload,
    onCheckJira,
    portalTarget,
    triggerClassName = '',
    useVisualViewport = true,
    // Planning's Add assignee reuses the editor: a null matcher keeps the server's results (they carry no email),
    // `emptyLabel` replaces the fixed "Unassigned"/"Not set" copy and `maxOptions` shows a full page of ten.
    matchQuery = matchesIssueUserQuery,
    emptyLabel = '',
    maxOptions = 5,
}) {
    const wrapperRef = React.useRef(null);
    const inputRef = React.useRef(null);
    const recoveryButtonRef = React.useRef(null);
    const [localQuery, setLocalQuery] = React.useState('');
    const [editingStarted, setEditingStarted] = React.useState(false);
    const [activeAccountId, setActiveAccountId] = React.useState(null);
    const [recoveryBusy, setRecoveryBusy] = React.useState(false);
    const submittedRef = React.useRef(false);
    const wasSubmittingRef = React.useRef(false);
    const listId = React.useId().replace(/:/g, '');
    const recoveryLocked = recoveryMode === 'reload' || recoveryMode === 'check_jira';
    const inline = ordinaryInline && field === 'assignee';
    const blocked = !inline && loading;
    const canChoose = (inline && loading) || metadata?.editable === true;
    const inlineError = inline && operation && error;
    const announce = useErrorAnnouncement(inlineError ? issueKey : null, host, operation?.host);
    const effectiveQuery = query === undefined ? localQuery : String(query || '');
    const effectivePortalTarget = portalTarget === undefined
        ? (typeof document === 'undefined' ? null : document.body)
        : portalTarget;

    const options = React.useMemo(() => {
        const values = [];
        const seen = new Set();
        const append = person => {
            const accountId = String(person?.accountId || '').trim();
            const displayName = String(person?.displayName || '').trim();
            if (!accountId || !displayName || seen.has(accountId) || values.length >= maxOptions) return;
            if (!inline && editingStarted && matchQuery && !matchQuery(person, effectiveQuery)) return;
            seen.add(accountId);
            values.push(person);
        };
        // Inline suggestions already match (including email) and merge issue-specific Me eligibility.
        if (!inline && metadata) append(metadata.me);
        (Array.isArray(suggestions) ? suggestions : []).forEach(append);
        return values;
    }, [inline, effectiveQuery, editingStarted, metadata, suggestions, matchQuery, maxOptions]);
    const explicitIndex = options.findIndex(person => person.accountId === activeAccountId && !optionDisabled(person));
    const activeIndex = explicitIndex >= 0 ? explicitIndex : options.findIndex(person => !optionDisabled(person));

    const { triggerRef, panelRef, focusTrigger } = useIssueFieldPopover({
        blockClass: 'issue-person-editor',
        wrapperRef,
        portalTarget: effectivePortalTarget,
        active: isOpen,
        onDismiss: () => onClose?.('outside'),
        restoreFocusOnOutside: !inline,
        useVisualViewport,
        dependencies: [loading, searching, error, options.length],
    });

    React.useEffect(() => {
        setEditingStarted(false);
        setActiveAccountId(null);
        if (!isOpen) return;
        submittedRef.current = false;
    }, [isOpen]);

    React.useLayoutEffect(() => {
        if (!isOpen || blocked || editingStarted) return;
        inputRef.current?.focus();
        inputRef.current?.select();
    }, [isOpen, blocked, editingStarted]);

    React.useEffect(() => {
        if (wasSubmittingRef.current && !submitting) submittedRef.current = false;
        wasSubmittingRef.current = submitting;
    }, [submitting]);

    React.useEffect(() => {
        if (inline || !error) return;
        submittedRef.current = false;
        setEditingStarted(false);
        setActiveAccountId(null);
        requestAnimationFrame(() => inputRef.current?.select());
    }, [error, inline]);

    const closeAndRestore = reason => {
        focusTrigger();
        onClose?.(reason);
    };

    const runRecovery = async () => {
        if (recoveryBusy) return;
        if (inline) focusTrigger();
        setRecoveryBusy(true);
        try {
            if (recoveryMode === 'reload') await onReload?.();
            else if (recoveryMode === 'check_jira') await onCheckJira?.();
        } finally {
            setRecoveryBusy(false);
            if (!inline) requestAnimationFrame(() => (inputRef.current?.disabled ? recoveryButtonRef.current : inputRef.current)?.focus());
        }
    };

    const selectPerson = person => {
        if (!person || optionDisabled(person) || submittedRef.current || submitting || recoveryLocked || !canChoose) return;
        submittedRef.current = true;
        if (!inline && String(metadata?.currentValue?.accountId || '') === String(person.accountId || '')) {
            closeAndRestore('unchanged');
            return;
        }
        if (inline) focusTrigger();
        onSelect?.(person);
    };

    const moveActive = direction => {
        if (!options.length) return;
        let next = activeIndex < 0 && direction < 0 ? 0 : activeIndex;
        for (let attempts = 0; attempts < options.length; attempts += 1) {
            next = (next + direction + options.length) % options.length;
            if (!optionDisabled(options[next])) {
                setActiveAccountId(options[next].accountId);
                return;
            }
        }
    };

    const handleInputKeyDown = event => {
        if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            closeAndRestore('escape');
        } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            moveActive(event.key === 'ArrowDown' ? 1 : -1);
        } else if (inline && event.key === 'Enter' && recoveryLocked) {
            event.preventDefault();
            runRecovery();
        } else if (event.key === 'Enter' && activeIndex >= 0) {
            event.preventDefault();
            selectPerson(options[activeIndex]);
        }
    };

    const displayName = String(currentValue?.displayName || '').trim() || emptyLabel || (field === 'deliveryOwner' ? 'Not set' : 'Unassigned');
    const editor = isOpen ? (
        <div
            ref={panelRef}
            className={`issue-person-editor-menu${effectivePortalTarget ? ' is-portalled' : ''}`}
            data-issue-key={String(issueKey || '')}
            onKeyDown={event => {
                if (event.key !== 'Escape') return;
                event.preventDefault();
                event.stopPropagation();
                closeAndRestore('escape');
            }}
        >
            {loading && <div className="issue-person-editor-menu-note issue-person-editor-menu-loading">Loading people...</div>}
            {!loading && error && <div className="issue-person-editor-menu-note issue-person-editor-menu-error" role={inlineError ? undefined : "alert"} aria-label={`${fieldLabel} error`}>{error}</div>}
            {!loading && configurationChanged && (
                <div className="issue-person-editor-menu-note">Jira field configuration changed. Review the issue in Jira before trying again.</div>
            )}
            {!loading && configurationChanged && jiraUrl && (
                <a className="issue-person-editor-menu-note" href={`${jiraUrl}/browse/${encodeURIComponent(String(issueKey || ''))}`} target="_blank" rel="noopener noreferrer">Open issue in Jira ↗</a>
            )}
            {!loading && metadata && textLength(effectiveQuery) < SEARCH_THRESHOLD && (
                <div className="issue-person-editor-menu-note">Type at least 3 characters to search Jira.</div>
            )}
            {!loading && searching && <div className="issue-person-editor-menu-note issue-person-editor-menu-loading">Searching Jira...</div>}
            {!loading && !searching && textLength(effectiveQuery) >= SEARCH_THRESHOLD && options.length === 0 && (
                <div className="issue-person-editor-menu-note">No people found. Try a display name or check Jira.</div>
            )}
            {!blocked && options.length > 0 && (
                <div id={`${listId}-options`} className="issue-person-editor-menu-options" role="listbox" aria-label={`${fieldLabel} people`}>
                    {options.map((person, index) => {
                        const isMe = person.accountId === metadata?.me?.accountId;
                        return (
                            <button
                                key={person.accountId}
                                id={`${listId}-option-${index}`}
                                type="button"
                                className={`issue-person-editor-option${index === activeIndex ? ' is-active' : ''}`}
                                role="option"
                                aria-selected={index === activeIndex}
                                aria-label={`${person.displayName}${isMe ? ', Me' : ''}`}
                                disabled={optionDisabled(person) || submitting || recoveryLocked || !canChoose}
                                onPointerMove={() => { if (!optionDisabled(person)) setActiveAccountId(person.accountId); }}
                                onClick={() => selectPerson(person)}
                            >
                                <span className="issue-person-editor-option-label">
                                    {person.displayName}{isMe ? ' (Me)' : ''}
                                    {person.emailAddress && <small>{person.emailAddress}</small>}
                                </span>
                            </button>
                        );
                    })}
                </div>
            )}
            {(statusMessage || pending || submitting) && (
                <div className="issue-person-editor-menu-result" role="status" aria-live="polite" aria-atomic="true">
                    {statusMessage || `Saving ${fieldLabel}.`}
                </div>
            )}
            {recoveryMode && (
                <div className="issue-field-editor-recovery-actions">
                    <button ref={recoveryButtonRef} type="button" className="secondary compact" disabled={recoveryBusy} onClick={runRecovery}>
                        {recoveryMode === 'reload' ? 'Reload' : 'Check Jira'}
                    </button>
                </div>
            )}
        </div>
    ) : null;
    const inputValue = isOpen && editingStarted ? effectiveQuery : displayName;
    const contentLength = Math.max(Array.from(displayName).length, Array.from(inputValue).length);
    // Story metadata adds wide uppercase letter spacing; reserve enough width for it before ellipsizing.
    const inputWidth = Math.min(40, Math.max(4, contentLength + 3)) + 0.35;

    return (
        <span className="issue-person-editor" ref={wrapperRef}>
            {inlineError && !isOpen && <span className="issue-person-editor-menu-error" aria-hidden="true" title={error}>⚠</span>}
            {inline && (inlineError || pending) && (
                <span id={`${listId}-feedback`} className="planning-review-sr-only" role={announce ? 'alert' : undefined}>
                    {inlineError || 'Saving Assignee.'}
                </span>
            )}
            <input
                ref={node => {
                    triggerRef.current = node;
                    inputRef.current = node;
                }}
                type="text"
                role="combobox"
                className={`issue-person-editor-trigger${pending ? ' is-pending' : ''} ${triggerClassName}`.trim()}
                data-issue-person-editor-trigger="true"
                aria-label={isOpen ? `Search ${fieldLabel}` : `${fieldLabel}: ${displayName}`}
                aria-controls={`${listId}-options`}
                aria-haspopup="listbox"
                aria-expanded={isOpen}
                aria-autocomplete="list"
                aria-activedescendant={isOpen && activeIndex >= 0 ? `${listId}-option-${activeIndex}` : undefined}
                aria-busy={pending}
                aria-describedby={inline && (inlineError || pending) ? `${listId}-feedback` : undefined}
                aria-invalid={inlineError ? true : undefined}
                title={inlineError || undefined}
                disabled={isOpen ? (!inline && (loading || submitting || recoveryLocked || !canChoose)) : pending}
                readOnly={!isOpen || submitting || recoveryLocked || !canChoose}
                value={inputValue}
                style={{ width: `${inputWidth}ch` }}
                onPointerDown={(event) => event.stopPropagation()}
                onDragStart={(event) => { event.preventDefault(); event.stopPropagation(); }}
                onClick={(event) => {
                    event.stopPropagation();
                    if (!isOpen) {
                        onOpen?.();
                        if (!inline) event.currentTarget.select();
                    }
                }}
                onChange={event => {
                    if (!isOpen) return;
                    const value = event.target.value;
                    setEditingStarted(true);
                    if (query === undefined) setLocalQuery(value);
                    setActiveAccountId(null);
                    onSearch?.(value);
                }}
                onKeyDown={event => {
                    event.stopPropagation();
                    if (!isOpen && inlineError && !operation.locked && event.key === 'Escape') {
                        onDismissError?.();
                        return;
                    }
                    if (!isOpen && (event.key === 'Enter' || event.key === ' ')) {
                        event.preventDefault();
                        onOpen?.();
                        return;
                    }
                    if (isOpen) handleInputKeyDown(event);
                }}
            />
            {editor && (effectivePortalTarget ? createPortal(editor, effectivePortalTarget) : editor)}
        </span>
    );
}
