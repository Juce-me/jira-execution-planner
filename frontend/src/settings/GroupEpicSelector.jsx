import * as React from 'react';

export default function GroupEpicSelector({
    label,
    helper = '',
    emptyText = '',
    placeholder = 'Search by key or summary...',
    noResultsText = 'No results found',
    selectedEpics = [],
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
        <div className="group-projects-subsection">
            <div className="team-selector-label">{label}</div>
            {helper ? <div className="group-field-helper">{helper}</div> : null}
            {selected.length > 0 ? (
                <div className="selected-teams-list">
                    {selected.map((epicKey, index) => (
                        <div key={epicKey} className="selected-team-chip is-wrapping">
                            <span className="team-name">{epicKey}</span>
                            <button
                                className="remove-btn"
                                onClick={() => onRemoveEpic(epicKey)}
                                title={`Remove ${epicKey}`}
                                type="button"
                                ref={index === selected.length - 1 ? chipLastRef : null}
                            >×</button>
                        </div>
                    ))}
                </div>
            ) : emptyText ? (
                <div className="team-selector-empty">{emptyText}</div>
            ) : null}
            <div className="team-search-wrapper">
                <input
                    type="text"
                    className="team-search-input"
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
