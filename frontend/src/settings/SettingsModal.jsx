import * as React from 'react';
import SettingsFieldHelp from './SettingsFieldHelp.jsx';

export default function SettingsModal(props) {
    const {
        title = 'Settings',
        headerAction = null,
        activeTab,
        tabs = [],
        isDirty = false,
        unsavedSectionsCount = 0,
        onRequestClose,
        validationMessages = [],
        validationActions = null,
        showTestConfiguration = false,
        onTestConfiguration,
        testConfigurationDisabled = false,
        testConfigurationLabel = 'Test configuration',
        testConfigurationMessage = '',
        onCancel,
        cancelLabel = 'Cancel',
        onSave,
        showSave = true,
        saveDisabled = false,
        saveTitle = '',
        saveLabel = 'Save',
        saveNote = '',
        showDiscardConfirm = false,
        onDiscard,
        onKeepEditing,
        children
    } = props;

    const handleCancel = onCancel || onRequestClose;

    const confirmRef = React.useRef(null);
    React.useLayoutEffect(() => {
        if (!showDiscardConfirm) return;
        const previous = document.activeElement;
        const prompt = confirmRef.current;
        const siblings = Array.from(prompt.parentElement.children).filter(node => node !== prompt && !node.inert);
        prompt.querySelector('button:last-child').focus();
        siblings.forEach(node => { node.inert = true; });
        return () => {
            siblings.forEach(node => { node.inert = false; });
            if (previous?.isConnected) previous.focus();
        };
    }, [showDiscardConfirm]);

    // Interactive exits (Keep mine / Discard mine) render inside this alert, ahead of the footer
    // in DOM order — without a focus target here they announce but never become reachable by a
    // forward Tab, so focusing the alert when its actions first appear puts Tab on a path into them.
    const validationRef = React.useRef(null);
    const [focusField, setFocusField] = React.useState(null);
    React.useEffect(() => {
        if (!focusField) return;
        const content = validationRef.current?.closest('[data-settings-dialog]')?.querySelector('.group-modal-content');
        if (!content) return;
        const focus = () => {
            const field = `[data-settings-help="${focusField}"]:not([role="tab"])`;
            const target = content.querySelector(`${field} [aria-invalid="true"]:enabled`)
                || content.querySelector(`${field} input:not([type="checkbox"]):enabled, ${field} select:enabled`)
                || content.querySelector(`${field} button:enabled, button${field}:enabled, ${field} input:enabled`);
            if (!target) return;
            target.focus();
            target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
            setFocusField(null);
        };
        // A lazy section may mount after the navigation action. Stop waiting on further input.
        const observer = new MutationObserver(focus);
        const cancel = () => setFocusField(null);
        observer.observe(content, { subtree: true, childList: true });
        document.addEventListener('pointerdown', cancel);
        document.addEventListener('keydown', cancel);
        focus();
        return () => {
            observer.disconnect();
            document.removeEventListener('pointerdown', cancel);
            document.removeEventListener('keydown', cancel);
        };
    }, [focusField]);
    const hasValidationActions = Boolean(validationActions);
    React.useEffect(() => {
        if (hasValidationActions) validationRef.current?.focus();
    }, [hasValidationActions]);

    return (
        <div
            className="group-modal-backdrop"
            role="dialog" aria-label={title}
            aria-modal="true"
            onClick={onRequestClose}
        >
            <div className="group-modal" data-settings-dialog onClick={(event) => event.stopPropagation()}>
                <div className="group-modal-header">
                    <div className="group-modal-title">{title}</div>
                </div>
                <div className="group-modal-tabs">
                    {tabs.map((tab) => (
                        <button
                            key={tab.id}
                            data-settings-help={tab.id}
                            aria-pressed={activeTab === tab.id}
                            className={`group-modal-tab ${activeTab === tab.id ? 'active' : ''}`}
                            onClick={tab.onClick}
                            type="button"
                            disabled={tab.disabled}
                            title={tab.title || ''}
                        >{tab.label}</button>
                    ))}
                </div>
                <div className="group-modal-header-action" data-settings-help="replay">{headerAction}</div>
                <SettingsFieldHelp section={activeTab} />
                <div className="group-modal-content">
                    {children}
                </div>
                {(validationMessages.length > 0 || validationActions) && (
                    <div className="group-modal-validation" role="alert" aria-live="polite" tabIndex={-1} ref={validationRef}>
                        {validationMessages.map((message, index) => (typeof message === 'string'
                            ? <div key={message + index}>&bull; {message}</div>
                            : (
                                <div key={message.text + index}>
                                    &bull; {message.text}{' '}
                                    <button type="button" className="secondary compact" onClick={() => { message.onAction(); if (message.field) setFocusField(message.field); }}>{message.actionLabel}</button>
                                </div>
                            )))}
                        {validationActions}
                    </div>
                )}
                <div className="group-modal-footer">
                    {isDirty && (
                        <div className="group-modal-dirty">Unsaved changes{unsavedSectionsCount > 0 ? ` \u00b7 ${unsavedSectionsCount}` : ''}</div>
                    )}
                    {showTestConfiguration && (
                        <div className="group-modal-button-row">
                            <button
                                className="secondary compact"
                                data-settings-help="test"
                                onClick={onTestConfiguration}
                                disabled={testConfigurationDisabled}
                                type="button"
                            >
                                {testConfigurationLabel}
                            </button>
                            {testConfigurationMessage && (
                                <span className="group-modal-meta" aria-live="polite">{testConfigurationMessage}</span>
                            )}
                        </div>
                    )}
                    <div className="group-modal-button-row">
                        <button className="secondary compact lift-hover" data-settings-help="cancel" data-first-run-settings-cancel onClick={handleCancel} type="button">
                            {cancelLabel}
                        </button>
                    </div>
                    {showSave && (
                        <div className="group-modal-button-row">
                            {saveNote && <span className="group-modal-meta" data-settings-save-note>{saveNote}</span>}
                            <button
                                className="compact"
                                data-settings-help="save"
                                onClick={onSave}
                                disabled={saveDisabled}
                                title={saveTitle}
                                type="button"
                            >
                                {saveLabel}
                            </button>
                        </div>
                    )}
                </div>
                {showDiscardConfirm && (
                    <div className="group-confirm-backdrop" role="dialog" aria-label="Discard changes?" aria-modal="true" ref={confirmRef} onClick={onKeepEditing}>
                        <div className="group-confirm" onClick={(event) => event.stopPropagation()}>
                            <div className="group-confirm-title">Discard changes?</div>
                            <div className="group-confirm-actions">
                                <button className="secondary compact danger lift-hover" onClick={onDiscard} type="button">
                                    Discard
                                </button>
                                <button className="compact" onClick={onKeepEditing} type="button">
                                    Keep editing
                                </button>
                            </div>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}
