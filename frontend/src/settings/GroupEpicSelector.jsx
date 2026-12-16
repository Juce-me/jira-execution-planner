import * as React from 'react';
import EpicHeaderValueReadout from '../eng/EpicHeaderValueReadout.jsx';
import WorkTypeGlyph from '../issues/WorkTypeGlyph.jsx';

export default function GroupEpicSelector({
    label,
    helper = '',
    helpKey,
    placeholder = 'Search by key or summary...',
    noResultsText = 'No results found',
    selectedEpics = [],
    issueDetails,
    searchQuery = '',
    onSearchChange,
    onSearchFocus,
    onSearchBlur,
    onSearchKeyDown,
    searchInputRef,
    searchOpen = false,
    searchLoading = false,
    searchResults = [],
    searchIndex = 0,
    onAddEpic,
    onRemoveEpic,
    chipLastRef,
}) {
    const selected = Array.isArray(selectedEpics) ? selectedEpics : [];
    return (
        <div className="group-projects-subsection" data-settings-help={helpKey}>
            <div data-capacity-heading="">
                <div className="team-selector-label">{label}</div>
                {helper && <div className="group-field-helper">{helper}</div>}
            </div>
            {selected.length > 0 ? (
                <div className="selected-teams-list">
                    {selected.map((epicKey, index) => {
                        const issue = issueDetails?.get(epicKey);
                        const summary = issue?.summary?.trim();
                        const type = issue?.issueType;
                        const readout = [summary, type?.name, epicKey].filter(Boolean).join(' · ');
                        const hasDetails = Boolean(summary || type?.name);
                        return (
                            <EpicHeaderValueReadout key={epicKey} value={readout} alwaysOn suppressed={!hasDetails}>
                                {({ triggerRef, pointerProps, focusProps }) => (
                                    <div
                                        className="selected-team-chip is-wrapping"
                                        data-capacity-issue={hasDetails ? '' : undefined}
                                        ref={triggerRef}
                                        {...pointerProps}
                                        {...focusProps}
                                    >
                                        {type?.name && (
                                            <span aria-hidden="true">
                                                <WorkTypeGlyph typeId={type.id} level={type.hierarchyLevel ?? 1} size={14} />
                                            </span>
                                        )}
                                        <span className="team-name">{summary || epicKey}</span>
                                        <button
                                            className="remove-btn"
                                            onClick={() => onRemoveEpic(epicKey)}
                                            aria-label={`Remove ${readout}`}
                                            title={hasDetails ? undefined : `Remove ${epicKey}`}
                                            type="button"
                                            ref={index === selected.length - 1 ? chipLastRef : null}
                                        >×</button>
                                    </div>
                                )}
                            </EpicHeaderValueReadout>
                        );
                    })}
                </div>
            ) : null}
            <div className="team-search-wrapper">
                <input
                    type="text"
                    className="team-search-input"
                    aria-label={label}
                    placeholder={placeholder}
                    value={searchQuery}
                    onChange={(event) => onSearchChange(event.target.value)}
                    onFocus={onSearchFocus}
                    onBlur={onSearchBlur}
                    onKeyDown={onSearchKeyDown}
                    ref={searchInputRef}
                />
                {searchOpen && searchQuery.trim() && (
                    <div className="team-search-results">
                        {searchLoading ? (
                            <div className="team-search-result-item is-empty">Searching...</div>
                        ) : searchResults.length === 0 ? (
                            <div className="team-search-result-item is-empty">{noResultsText}</div>
                        ) : searchResults.map((epic, index) => (
                            <div
                                key={epic.key}
                                className={`team-search-result-item ${index === searchIndex ? 'active' : ''}`}
                                onMouseDown={(event) => {
                                    event.preventDefault();
                                    onAddEpic(epic.key);
                                }}
                            >
                                <span>{epic.key}</span>
                                {epic.summary ? <span className="group-modal-meta"> · {epic.summary}</span> : null}
                            </div>
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
}
