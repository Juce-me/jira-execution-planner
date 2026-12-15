import * as React from 'react';
import ControlField from '../ui/ControlField.jsx';
import SegmentedControl from '../ui/SegmentedControl.jsx';
import { bucketCount } from '../analytics/dashboardAnalytics.js';

const FIND_EXAMPLES = ['ABC-123', 'payment retries', 'Jordan Lee', 'checkout redesign', 'Q3 migration'];
const FIND_EXAMPLE = FIND_EXAMPLES[Math.floor(Math.random() * FIND_EXAMPLES.length)];

export function SearchControl({
    surface,
    extraClassName = '',
    searchActive,
    searchInput,
    setSearchInput,
    setSearchFocused,
    searchInputRef,
}) {
    return (
        <ControlField label="Find" className={`control-search ${searchActive ? 'active-filter applied-filter' : ''} ${extraClassName}`.trim()}>
            <div className="search-wrap">
                <input
                    data-onboarding-target="search"
                    data-onboarding-surface={surface}
                    type="text"
                    className="search-input"
                    aria-label="Find in view"
                    placeholder={`e.g. ${FIND_EXAMPLE}`}
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)} onFocus={() => setSearchFocused(true)} onBlur={() => setSearchFocused(false)}
                    ref={searchInputRef}
                />
                {searchInput && (
                    <button
                        className="search-clear"
                        onClick={() => setSearchInput('')}
                        title="Clear find"
                        aria-label="Clear find"
                        type="button"
                    >
                        ×
                    </button>
                )}
            </div>
        </ControlField>
    );
}

export function ViewSwitch({
    showEpmNavigation,
    selectedView,
    trackSelectContent,
    currentDashboardView,
    setSelectedView,
}) {
    if (!showEpmNavigation) return null;
    return (
        <SegmentedControl
            className="view-mode-control"
            ariaLabel="Dashboard view"
            value={selectedView}
            onChange={(nextView) => {
                trackSelectContent('dashboard_view', nextView, { from_view: currentDashboardView() });
                setSelectedView(nextView);
            }}
            options={[
                { value: 'eng', label: 'ENG' },
                { value: 'epm', label: 'EPM' },
            ]}
        />
    );
}

export function SprintControl({
    surface,
    selectedView,
    showBoard,
    engSprintSelectorState,
    boardStrictScope,
    sprintName,
    selectedSprint,
    sprintsLoading,
    engWorkspaceConfigured,
    getSprintSelectorOptions,
    sprintActiveOptionIndex,
    showSprintDropdown,
    activeControlSurface,
    closeSprintSelector,
    setShowSprintDropdown,
    setSprintActiveOptionIndex,
    sprintSelectorOriginRef,
    commitSprintSelectorOption,
    sprintDropdownRefs,
    sprintSearch,
    setSprintSearch,
    sprintOptionDomId,
    sprintTriggerRefs,
    openSprintSelector,
    availableSprints,
}) {
    const boardScopeControl = selectedView === 'eng' && showBoard;
    const fieldLabel = boardScopeControl ? 'Scope' : 'Sprint';
    const optionLabel = fieldLabel.toLowerCase();
    const canOpen = engSprintSelectorState.ordinarySelectable;
    const displayedSelection = boardScopeControl && boardStrictScope
        ? (boardStrictScope === 'allocation' ? 'Allocation' : boardStrictScope === 'component' ? 'Component' : 'All work')
        : (sprintName || (!selectedSprint && sprintsLoading && engWorkspaceConfigured ? 'Loading…' : fieldLabel));
    const options = getSprintSelectorOptions(boardScopeControl);
    const activeIndex = options.length
        ? Math.min(Math.max(sprintActiveOptionIndex, 0), options.length - 1)
        : -1;
    const listboxId = `sprint-${surface}-listbox`;
    const isActiveOpen = showSprintDropdown && surface === activeControlSurface;
    const handleFilterKeyDown = (event) => {
        event.stopPropagation();
        if (event.key === 'Escape') {
            event.preventDefault();
            closeSprintSelector({ restoreFocus: true });
            return;
        }
        if (event.key === 'Tab') {
            window.setTimeout(() => {
                setShowSprintDropdown(false);
                setSprintActiveOptionIndex(0);
                sprintSelectorOriginRef.current = null;
            }, 0);
            return;
        }
        if (!options.length) return;
        if (event.key === 'ArrowDown') {
            event.preventDefault();
            setSprintActiveOptionIndex(Math.min(activeIndex + 1, options.length - 1));
            return;
        }
        if (event.key === 'ArrowUp') {
            event.preventDefault();
            setSprintActiveOptionIndex(Math.max(activeIndex - 1, 0));
            return;
        }
        if (event.key === 'Home') {
            event.preventDefault();
            setSprintActiveOptionIndex(0);
            return;
        }
        if (event.key === 'End') {
            event.preventDefault();
            setSprintActiveOptionIndex(options.length - 1);
            return;
        }
        if (event.key === 'Enter') {
            event.preventDefault();
            commitSprintSelectorOption(options[activeIndex], boardScopeControl);
        }
    };
    return (<ControlField label={fieldLabel}>
        <div className={`sprint-dropdown sprint-selector-control${selectedView === 'eng' ? ' header-filter-dropdown header-filter-dropdown--sprint' : ''}`} ref={(node) => { sprintDropdownRefs.current[surface] = node; }}>
            {isActiveOpen ? (
                <div
                    className="sprint-dropdown-toggle open"
                    data-onboarding-target="sprint"
                    data-onboarding-surface={surface}
                >
                    <input
                        type="text"
                        className="dropdown-toggle-filter-input"
                        value={sprintSearch}
                        onChange={(event) => {
                            setSprintSearch(event.target.value);
                            setSprintActiveOptionIndex(0);
                        }}
                        onClick={(event) => event.stopPropagation()}
                        onKeyDown={handleFilterKeyDown}
                        placeholder={displayedSelection}
                        aria-label={`Filter ${optionLabel}s`}
                        role="combobox"
                        aria-autocomplete="list"
                        aria-expanded="true"
                        aria-controls={listboxId}
                        aria-activedescendant={activeIndex >= 0
                            ? sprintOptionDomId(surface, options[activeIndex])
                            : undefined}
                        autoFocus
                    />
                    <svg viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
                        <path d="M6 9L1 4h10z"/>
                    </svg>
                </div>
            ) : (
                <button
                    ref={(node) => { sprintTriggerRefs.current[surface] = node; }}
                    type="button"
                    className="sprint-dropdown-toggle"
                    aria-label={`Select ${optionLabel}`}
                    aria-haspopup="listbox"
                    aria-expanded="false"
                    aria-controls={listboxId}
                    aria-disabled={!canOpen}
                    disabled={!canOpen}
                    tabIndex={canOpen ? 0 : -1}
                    onClick={() => {
                        if (!canOpen) return;
                        openSprintSelector(surface, options);
                    }}
                    data-onboarding-target="sprint"
                    data-onboarding-surface={surface}
                >
                    <span>{displayedSelection}</span>
                    <svg viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
                        <path d="M6 9L1 4h10z"/>
                    </svg>
                </button>
            )}
            {isActiveOpen && (
                <div className="sprint-dropdown-panel">
                    <div className="sprint-dropdown-list" id={listboxId} role="listbox" aria-label={`${fieldLabel} options`}>
                        {sprintsLoading && options.length === 0 ? (
                            <div className="dropdown-filter-empty" role="status" aria-label={`${fieldLabel} options status`}>Loading {optionLabel}s...</div>
                        ) : availableSprints.length === 0 && options.length === 0 ? (
                            <div className="dropdown-filter-empty" role="status" aria-label={`${fieldLabel} options status`}>No {optionLabel}s available</div>
                        ) : options.length === 0 ? (
                            <div className="dropdown-filter-empty" role="status" aria-label={`${fieldLabel} options status`}>No matching {optionLabel}s</div>
                        ) : (
                            options.map((option, optionIndex) => {
                                const selected = option.kind === 'scope'
                                    ? boardStrictScope === option.scope
                                    : option.kind === 'quarter' ? !boardStrictScope && option.selected
                                    : !boardStrictScope && String(option.sprint.id) === String(selectedSprint);
                                const state = option.kind === 'sprint'
                                    ? (option.sprint.state || '').toLowerCase()
                                    : option.kind === 'quarter' ? option.state : '';
                                const marker = state === 'closed' ? '[C]' : state === 'active' ? '[A]' : '[F]';
                                return (
                                    <button
                                        key={option.kind === 'scope' ? option.scope : option.kind === 'quarter' ? `quarter-${option.quarter}` : option.sprint.id}
                                        id={sprintOptionDomId(surface, option)}
                                        type="button"
                                        role="option"
                                        tabIndex={-1}
                                        aria-label={option.label}
                                        aria-selected={selected}
                                        aria-disabled={(option.readiness === 'scope_model_mismatch' && !option.quarter) || undefined}
                                        className={`sprint-dropdown-option${selected ? ' selected' : ''}${optionIndex === activeIndex ? ' is-active' : ''}`}
                                        data-sprint-id={option.kind === 'sprint' ? option.sprint.id : undefined}
                                        data-quarter={option.kind === 'quarter' ? option.quarter : undefined}
                                        onMouseMove={() => setSprintActiveOptionIndex(optionIndex)}
                                        onClick={() => commitSprintSelectorOption(option, boardScopeControl)}
                                    >
                                        <span title={option.label}>{option.kind === 'sprint' || (option.kind === 'quarter' && state) ? `${marker} ${option.label}` : option.label}</span>
                                    </button>
                                );
                            })
                        )}
                    </div>
                </div>
            )}
        </div>
    </ControlField>);
}

export function GroupControl({
    surface,
    showGroupControl,
    groupDropdownRefs,
    showGroupDropdown,
    groupsLoading,
    applyExclusiveDropdownState,
    groupDropdownQuery,
    setGroupDropdownQuery,
    setShowGroupDropdown,
    activeGroup,
    activeControlSurface,
    visibleControlGroups,
    filteredControlGroups,
    trackFilterChanged,
    currentDashboardView,
    setActiveGroupId,
    groupsConfig,
    groupPreferences,
}) {
    if (!showGroupControl) return null;
    return (
        <div className="group-control">
            <ControlField label="Group">
                <div className="group-dropdown header-filter-dropdown header-filter-dropdown--group" ref={(node) => { groupDropdownRefs.current[surface] = node; }}>
                    <div
                        className={`group-dropdown-toggle ${showGroupDropdown ? 'open' : ''}`}
                        role={showGroupDropdown ? undefined : 'button'}
                        aria-label={showGroupDropdown ? undefined : 'Select group'}
                        tabIndex={showGroupDropdown ? undefined : (groupsLoading ? -1 : 0)}
                        onClick={() => {
                            if (showGroupDropdown) return;
                            if (groupsLoading) return;
                            applyExclusiveDropdownState('group', showGroupDropdown);
                        }}
                        onKeyDown={(event) => {
                            if (showGroupDropdown) return;
                            if (groupsLoading) return;
                            if (event.key === 'Enter' || event.key === ' ') {
                                event.preventDefault();
                                applyExclusiveDropdownState('group', showGroupDropdown);
                            }
                        }}
                        aria-disabled={groupsLoading}
                        data-onboarding-target="group"
                        data-onboarding-surface={surface}
                    >
                        {showGroupDropdown ? (
                            <input
                                type="text"
                                className="dropdown-toggle-filter-input"
                                value={groupDropdownQuery}
                                onChange={(event) => setGroupDropdownQuery(event.target.value)}
                                onClick={(event) => event.stopPropagation()}
                                onKeyDown={(event) => {
                                    event.stopPropagation();
                                    if (event.key === 'Escape') {
                                        event.preventDefault();
                                        setShowGroupDropdown(false);
                                    }
                                }}
                                placeholder={activeGroup?.name || 'Group'}
                                aria-label="Filter groups"
                                autoFocus={surface === activeControlSurface}
                            />
                        ) : (
                            <span>{activeGroup?.name || (groupsLoading ? 'Loading...' : 'Group')}</span>
                        )}
                        <svg viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
                            <path d="M6 9L1 4h10z"/>
                        </svg>
                    </div>
                    {showGroupDropdown && surface === activeControlSurface && (
                        <div className="group-dropdown-panel">
                            {groupsLoading ? (
                                <div className="group-dropdown-option">Loading groups...</div>
                            ) : (visibleControlGroups || []).length === 0 ? (
                                <div className="group-dropdown-option">No groups yet</div>
                            ) : filteredControlGroups.length === 0 ? (
                                <div className="dropdown-filter-empty" role="status">No matching groups</div>
                            ) : (
                                filteredControlGroups.map(group => (
                                    <div
                                        key={group.id}
                                        className="group-dropdown-option"
                                        onClick={() => {
                                            setActiveGroupId(group.id, () => trackFilterChanged('group', { group_count_bucket: bucketCount(group?.teamIds?.length || 0), scope_type: currentDashboardView() }));
                                            setShowGroupDropdown(false);
                                        }}
                                    >
                                        <span>{group.name}</span>
                                        <div className="group-option-tags">
                                            {(groupsConfig.source === 'workspace_db'
                                                ? groupPreferences.activeGroupId === group.id
                                                : groupsConfig.defaultGroupId === group.id) && (
                                                <span
                                                    className="group-option-default"
                                                    title={groupsConfig.source === 'workspace_db' ? 'My favorite group' : 'Default group'}
                                                >★</span>
                                            )}
                                            <span className="group-option-meta">
                                                {group.teamIds?.length || 0} teams
                                            </span>
                                        </div>
                                    </div>
                                ))
                            )}
                        </div>
                    )}
                </div>
            </ControlField>
        </div>
    );
}

export function TeamControl({
    surface,
    teamDropdownRefs,
    showTeamDropdown,
    isAllTeamsSelected,
    tasks,
    loading,
    applyExclusiveDropdownState,
    teamDropdownQuery,
    setTeamDropdownQuery,
    setShowTeamDropdown,
    selectedTeamsLabel,
    activeControlSurface,
    longestTeamOptionLabel,
    filteredTeamOptions,
    selectedTeamSet,
    toggleTeamSelection,
    myTeam = null,
    departmentName = null,
}) {
    // My Team (#311): a single-Team picker over the Department's Teams, with its own options, width and disabled state.
    const query = teamDropdownQuery.trim().toLowerCase();
    const myTeamOptions = myTeam ? myTeam.options.filter(option => !query || (option.label || '').toLowerCase().includes(query)) : null; // placeholders never match
    const disabled = myTeam ? myTeam.disabled : tasks.length === 0 && loading;
    const label = myTeam ? myTeam.selectionLabel : selectedTeamsLabel;
    const teamControl = (
        <ControlField label="Teams">
            <div className="team-dropdown header-filter-dropdown header-filter-dropdown--team" ref={(node) => { teamDropdownRefs.current[surface] = node; }}>
                <div
                    className={`team-dropdown-toggle ${showTeamDropdown ? 'open' : ''} ${!myTeam && !isAllTeamsSelected ? 'active-filter applied-filter' : ''}`}
                    role={showTeamDropdown ? undefined : 'button'}
                    aria-label={showTeamDropdown ? undefined : (myTeam ? 'Select team' : 'Filter teams')}
                    tabIndex={showTeamDropdown ? undefined : (disabled ? -1 : 0)}
                    onClick={() => {
                        if (showTeamDropdown) return;
                        if (disabled) return;
                        applyExclusiveDropdownState('team', showTeamDropdown);
                    }}
                    onKeyDown={(event) => {
                        if (showTeamDropdown) return;
                        if (disabled) return;
                        if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            applyExclusiveDropdownState('team', showTeamDropdown);
                        }
                    }}
                    aria-disabled={disabled}
                    data-onboarding-target="teams"
                    data-onboarding-surface={surface}
                >
                    {showTeamDropdown ? (
                        <input
                            type="text"
                            className="dropdown-toggle-filter-input"
                            value={teamDropdownQuery}
                            onChange={(event) => setTeamDropdownQuery(event.target.value)}
                            onClick={(event) => event.stopPropagation()}
                            onKeyDown={(event) => {
                                event.stopPropagation();
                                if (event.key === 'Escape') {
                                    event.preventDefault();
                                    setShowTeamDropdown(false);
                                }
                            }}
                            placeholder={label}
                            aria-label="Filter teams"
                            autoFocus={surface === activeControlSurface && myTeam?.autoFocus !== false}
                        />
                    ) : (
                        <span style={{flex: 1, display: 'grid', textAlign: 'left', minWidth: 0}}>
                            <span className="team-dropdown-selection-label" style={{gridArea: '1/1', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap'}}>{label}</span>
                            <span className="team-dropdown-width-label" style={{gridArea: '1/1', visibility: 'hidden', pointerEvents: 'none', whiteSpace: 'nowrap'}} aria-hidden="true">{myTeam ? myTeam.widthLabel : longestTeamOptionLabel}</span>
                        </span>
                    )}
                    <svg viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
                        <path d="M6 9L1 4h10z"/>
                    </svg>
                </div>
                {showTeamDropdown && surface === activeControlSurface && (
                    <div className="team-dropdown-panel">
                        {myTeam ? (myTeamOptions.length === 0 ? (
                            <div className="dropdown-filter-empty" role="status">No matching teams</div>
                        ) : myTeamOptions.map(option => (
                            <label key={option.id} className="team-dropdown-option">
                                <input
                                    type="radio"
                                    name={`my-team-${surface}`}
                                    checked={option.id === myTeam.selectedId}
                                    onChange={() => myTeam.onPick(option.id)}
                                />
                                {option.label ? <span title={option.label}>{option.label}</span> : <span className="team-dropdown-placeholder">{option.placeholder}</span>}
                            </label>
                        ))) : filteredTeamOptions.length === 0 && teamDropdownQuery.trim() ? (
                            <div className="dropdown-filter-empty" role="status">No matching teams</div>
                        ) : filteredTeamOptions.map(team => (
                            <label key={team.id} className="team-dropdown-option">
                                <input
                                    type="checkbox"
                                    checked={team.id === 'all' ? isAllTeamsSelected : selectedTeamSet.has(team.id)}
                                    onChange={() => toggleTeamSelection(team.id)}
                                />
                                <span title={team.name}>{team.name}</span>
                            </label>
                        ))}
                    </div>
                )}
            </div>
        </ControlField>
    );
    if (!departmentName) return teamControl;
    // Single-Department link arrivals and compact My Team display the scope beside Teams.
    return (
        <>
            <ControlField label="Group">
                <span className="control-readonly-value" aria-label="Department" title={departmentName}>{departmentName}</span>
            </ControlField>
            {teamControl}
        </>
    );
}
