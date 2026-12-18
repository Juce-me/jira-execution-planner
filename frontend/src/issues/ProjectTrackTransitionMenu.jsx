import React, { useRef } from 'react';
import IssueFieldOptionMenu from './IssueFieldOptionMenu.jsx';
import { getProjectTrackEmoji, getProjectTrackLabel } from '../eng/engTaskUtils.js';
import { filterProjectTrackOptions } from '../eng/engProjectTrackTransitionUtils.js';

// Shared ENG Project Track change control used by Catch Up / Planning Epic headers.
// Presentational: all catalog/loading/submit state and handlers arrive as props from
// useEngProjectTrackTransitions, so this file never imports the project track API or hook.
export default function ProjectTrackTransitionMenu({
    epicKey, currentTrack = '', isOpen = false, options = null,
    optionsLoading = false, submitting = false, error = '', result = null,
    onOpen, onClose, onSubmit, portalTarget = null, previewOnly = null, onPreviewLifecycleChange,
}) {
    const fieldRef = useRef(null);
    const targetIdentity = React.useId().replace(/:/g, '');
    const previewDescriptor = previewOnly?.fieldKind === 'track'
        && previewOnly?.issueKey === epicKey
        && previewOnly?.targetIdentity === targetIdentity
        ? { ...previewOnly, targetIdentity }
        : null;
    const stateLabel = getProjectTrackLabel(currentTrack);
    const visibleOptions = filterProjectTrackOptions(options && options.options, currentTrack);
    return (
        <span className="project-track-transition" ref={fieldRef}>
            <button
                type="button"
                className="epic-track-indicator"
                data-project-track-transition-trigger="true"
                data-onboarding-target="editing-track"
                data-issue-key={epicKey}
                data-issue-kind="epic"
                data-onboarding-target-identity={targetIdentity}
                aria-haspopup="menu"
                aria-expanded={isOpen}
                aria-label={`Project Track: ${stateLabel}. Change Project Track`}
                title={`Project Track: ${stateLabel}. Change Project Track`}
                disabled={submitting && !isOpen}
                onClick={() => {
                    if (isOpen) {
                        onClose?.();
                        if (previewDescriptor) onPreviewLifecycleChange?.(previewDescriptor, { state: 'closed', reason: 'same_trigger' });
                    } else {
                        onOpen?.(epicKey, currentTrack);
                        if (previewDescriptor) onPreviewLifecycleChange?.(previewDescriptor, { state: 'loading', reason: '' });
                    }
                }}
            >
                {getProjectTrackEmoji(currentTrack)}
            </button>
            {isOpen && (
                <IssueFieldOptionMenu
                    blockClass="project-track-transition"
                    portalTarget={portalTarget}
                    issueKey={epicKey}
                    menuLabel="Change Project Track"
                    loading={optionsLoading}
                    loadingLabel="Loading Project Track options..."
                    error={error}
                    showEmpty={!optionsLoading && !error && visibleOptions.length === 0}
                    emptyLabel="No other Project Track available."
                    options={visibleOptions}
                    optionKey={option => option.value}
                    optionLabel={option => option.value}
                    renderMarker={option => (
                        <span className="project-track-option-marker" aria-hidden="true">
                            {getProjectTrackEmoji(option.value)}
                        </span>
                    )}
                    onSelect={option => { if (!previewDescriptor) onSubmit?.(option.value, epicKey); }}
                    disabled={submitting}
                    result={result === 'success' ? 'Updated Project Track.' : ''}
                    onEscape={(reason) => {
                        onClose?.();
                        if (previewDescriptor) onPreviewLifecycleChange?.(previewDescriptor, { state: 'closed', reason: reason || 'escape' });
                    }}
                    dismissRef={fieldRef}
                    previewOnly={previewDescriptor}
                    onPreviewLifecycleChange={onPreviewLifecycleChange}
                />
            )}
        </span>
    );
}
