import * as React from 'react';
import AllocationTypeSelector from './AllocationTypeSelector.jsx';
import GroupEpicSelector from './GroupEpicSelector.jsx';
import { groupHasScope, formatGroupBoardSummary } from './groupConfigUtils.js';
import { useCapacityIssueDetails } from './useCapacityIssueDetails.js';

const MAX_GROUP_TEAMS = 12;

// Refresh plus the sentences that say what the Team search list holds and why it may be unavailable. It renders in
// the Teams section while a Department is open and at the top of the pane while none is, so Refresh stays reachable.
function TeamsToolsLine({
    availableTeamCount,
    teamCacheLabel,
    sprintGated,
    loadingTeams,
    teamCatalogReady,
    teamCatalogCanRefresh,
    fetchAllTeamsFromJira,
    firstRunConfigurationActive,
}) {
    const stateText = loadingTeams
        ? 'Loading teams...'
        : (!teamCatalogCanRefresh
            ? 'Waiting for Sprint data...'
            : (!teamCatalogReady ? 'Refresh teams to add teams.' : ''));
    return (
        <>
            <div className="group-pane-tools">
                <button
                    className="secondary compact"
                    data-first-run-guide-allow={firstRunConfigurationActive ? 'teams' : undefined}
                    onClick={fetchAllTeamsFromJira}
                    type="button"
                    aria-label="Refresh teams"
                    disabled={!teamCatalogCanRefresh}
                >
                    {loadingTeams ? 'Refreshing...' : 'Refresh teams'}
                </button>
                <span className="group-modal-meta">
                    {availableTeamCount} Team{availableTeamCount === 1 ? '' : 's'} · {teamCacheLabel}
                </span>
            </div>
            {sprintGated && (
                <div className="group-modal-meta">Only Teams in this Sprint can be added.</div>
            )}
            {stateText && <div className="group-modal-meta">{stateText}</div>}
        </>
    );
}

export default function TeamGroupsSettings(props) {
    const {
        BACKEND_URL,
        savedWorkConfigurations,
        setGroupDraft,
        entityNames,
        groupManageTab,
        showGroupListMobile,
        setShowGroupListMobile,
        addGroupDraftRow,
        groupSearchQuery,
        setGroupSearchQuery,
        filteredGroupDrafts,
        activeGroupDraft,
        groupDraft,
        visibleGroupDraftIds,
        toggleGroupVisibleInControls,
        isGroupVisibleInControls,
        groupVisibilitySaving,
        setActiveGroupDraftId,
        groupsError,
        groupWarnings,
        groupDraftError,
        fetchAllTeamsFromJira,
        loadingTeams,
        teamCatalogReady,
        teamCatalogCanRefresh,
        teamCacheLabel,
        updateGroupDraftName,
        toggleDefaultGroupDraft,
        personalGroupPreferencesEnabled,
        promoted,
        bundleLoading,
        favoriteGroupDraftId,
        setFavoriteGroupDraft,
        duplicateGroupDraft,
        resolveTeamName,
        removeTeamFromGroup,
        teamChipLastRef,
        availableTeams,
        activeTeamQuery,
        handleTeamSearchChange,
        handleTeamSearchFocus,
        handleTeamSearchBlur,
        handleTeamSearchKeyDown,
        activeTeamResultsLimited,
        activeTeamResultCount,
        sprintGated,
        teamSearchInputRefs,
        teamSearchOpen,
        activeTeamIndex,
        addTeamToGroup,
        teamSearchFeedback,
        componentSearchQuery,
        setComponentSearchQuery,
        setComponentSearchOpen,
        componentSearchOpen,
        componentSearchLoading,
        filteredComponentSearchResults,
        componentSearchIndex,
        handleComponentSearchKeyDown,
        addGroupMissingInfoComponent,
        removeGroupMissingInfoComponent,
        excludedEpicSearchQuery,
        handleExcludedEpicSearchChange,
        handleExcludedEpicSearchFocus,
        handleExcludedEpicSearchBlur,
        handleExcludedEpicSearchKeyDown,
        excludedEpicSearchInputRef,
        excludedEpicSearchOpen,
        excludedEpicSearchLoading,
        filteredExcludedEpicSearchResults,
        excludedEpicSearchIndex,
        addGroupExcludedCapacityEpic,
        removeGroupExcludedCapacityEpic,
        excludedEpicChipLastRef,
        adHocEpicSearchQuery,
        handleAdHocEpicSearchChange,
        handleAdHocEpicSearchFocus,
        handleAdHocEpicSearchBlur,
        handleAdHocEpicSearchKeyDown,
        adHocEpicSearchInputRef,
        adHocEpicSearchOpen,
        adHocEpicSearchLoading,
        filteredAdHocEpicSearchResults,
        adHocEpicSearchIndex,
        addGroupAdHocCapacityEpic,
        removeGroupAdHocCapacityEpic,
        adHocEpicChipLastRef,
        showGroupImport,
        setShowGroupImport,
        exportGroupsConfig,
        groupImportText,
        setGroupImportText,
        importGroupsConfig,
        removeGroupDraft,
        firstRunConfigurationActive,
    } = props;
    // The configured parent type name: the new model's Components, Excluded and Ad Hoc lists speak of Initiatives, Legacy of Epics.
    const parentPlural = entityNames.parentPlural;
    const capacityIssueDetails = useCapacityIssueDetails(BACKEND_URL, groupManageTab === 'teams' ? activeGroupDraft : null);

    const hasDuplicableGroup = (groupDraft?.groups || []).some(group => String(group?.id || '').trim());
    const nameFocusValueRef = React.useRef(new Map());
    const favoriteVisibilityHelperId = React.useId();
    const activeGroupIsFavorite = Boolean(activeGroupDraft && (
        personalGroupPreferencesEnabled ? favoriteGroupDraftId : groupDraft?.defaultGroupId
    ) === activeGroupDraft.id);
    const visibilityDescriptionIds = activeGroupIsFavorite ? favoriteVisibilityHelperId : undefined;
    const showAllocationSection = promoted === true || (activeGroupDraft?.allocationTypes || []).length > 0;
    const activeTeamIds = activeGroupDraft?.teamIds || [];
    const teamMembershipWaiting = sprintGated && activeTeamResultsLimited.some(team => !team.canAdd && team.availableInSprint == null);

    const selectName = React.useRef(false);
    const nameRef = React.useRef(null);
    const tools = React.useRef(null);
    const panel = React.useRef(null);
    React.useEffect(() => {
        const dismiss = event => {
            if (tools.current?.open && !tools.current.contains(event.target)) tools.current.open = false;
        };
        document.addEventListener('pointerdown', dismiss);
        document.addEventListener('focusin', dismiss);
        return () => {
            document.removeEventListener('pointerdown', dismiss);
            document.removeEventListener('focusin', dismiss);
        };
    }, []);
    React.useLayoutEffect(() => {
        if (panel.current) panel.current.scrollTop = 0;
        if (!selectName.current || !nameRef.current) return;
        selectName.current = false;
        nameRef.current.select();
    }, [activeGroupDraft?.id, groupManageTab]);
    const create = (duplicate) => {
        selectName.current = true;
        setGroupSearchQuery('');
        if (groupManageTab !== 'teams') props.selectDepartmentSettingsTab('teams');
        if (duplicate) duplicateGroupDraft(activeGroupDraft.id);
        else addGroupDraftRow();
    };

    return (
        <div className="group-modal-body group-modal-split" data-departments="">
            <fieldset
                className={`group-pane group-pane-left team-catalog-edit-lock ${showGroupListMobile ? 'is-mobile-active' : ''}`}
                aria-busy={loadingTeams}
            >
                <div className="group-pane-header">
                    <div className="group-pane-header-row">
                        <div className="group-pane-title">Departments</div>
                        <button className="secondary compact" data-settings-help="deptAdd" onClick={() => create(false)} type="button" disabled={firstRunConfigurationActive}>
                            + Add Department
                        </button>
                    </div>
                    <div className="group-pane-search">
                        <input
                            type="text"
                            className="group-filter-input" data-settings-help="deptSearch" aria-label="Search Departments or Teams"
                            placeholder="Search Departments or Teams..."
                            value={groupSearchQuery}
                            onChange={(event) => setGroupSearchQuery(event.target.value)}
                            disabled={firstRunConfigurationActive}
                        />
                    </div>
                    <div className="group-pane-count">
                        {filteredGroupDrafts.length} Department{filteredGroupDrafts.length !== 1 ? 's' : ''}
                    </div>
                    <button
                        className="group-pane-mobile-close"
                        onClick={() => { if (!firstRunConfigurationActive) setShowGroupListMobile(false); }}
                        disabled={firstRunConfigurationActive}
                        type="button"
                    >
                        Back
                    </button>
                </div>
                <div className="group-pane-list">
                    {filteredGroupDrafts.length === 0 ? (
                        <div className="group-pane-empty">No Departments match this search.</div>
                    ) : filteredGroupDrafts.map(group => {
                        const teamCount = (group.teamIds || []).filter(teamId => String(teamId || '').trim()).length;
                        const hasGroupScope = groupHasScope(group);
                        const isActive = activeGroupDraft?.id === group.id;
                        const isDefault = personalGroupPreferencesEnabled
                            ? favoriteGroupDraftId === group.id
                            : groupDraft?.defaultGroupId === group.id;
                        const normalizedName = String(group.name || '').trim();
                        const nameConflict = !normalizedName || (groupDraft?.groups || []).some(candidate => (
                            candidate.id !== group.id
                            && String(candidate.name || '').trim().toLowerCase() === normalizedName.toLowerCase()
                        ));
                        return (
                            <div
                                key={group.id}
                                className={`group-list-item ${isActive ? 'active' : ''}`}
                                onClick={() => {
                                    if (firstRunConfigurationActive) return;
                                    setActiveGroupDraftId(group.id);
                                    setShowGroupListMobile(false);
                                }}
                            >
                                {isActive ? (
                                    <input
                                        className="group-list-name-input" ref={nameRef} data-settings-help="deptName"
                                        data-first-run-guide-target="name"
                                        value={group.name || ''}
                                        placeholder="Department name"
                                        aria-label="Department name"
                                        aria-invalid={nameConflict || undefined}
                                        aria-describedby={nameConflict ? `group-name-error-${group.id}` : undefined}
                                        onClick={(event) => event.stopPropagation()}
                                        onFocus={() => {
                                            if (!nameFocusValueRef.current.has(group.id)) {
                                                nameFocusValueRef.current.set(group.id, group.name || '');
                                            }
                                        }}
                                        onChange={(event) => updateGroupDraftName(group.id, event.target.value)}
                                        onKeyDown={(event) => {
                                            if (event.key === 'Enter') {
                                                event.preventDefault();
                                                if (!nameConflict) updateGroupDraftName(group.id, normalizedName);
                                            }
                                            if (event.key === 'Escape') {
                                                event.preventDefault();
                                                updateGroupDraftName(group.id, nameFocusValueRef.current.get(group.id) ?? group.name ?? '');
                                                event.currentTarget.focus();
                                            }
                                        }}
                                        onBlur={(event) => {
                                            if (nameConflict) return;
                                            updateGroupDraftName(group.id, event.currentTarget.value.trim());
                                            nameFocusValueRef.current.delete(group.id);
                                        }}
                                    />
                                ) : (
                                    <button
                                        className="group-list-select"
                                        onClick={() => {
                                            if (firstRunConfigurationActive) return;
                                            setActiveGroupDraftId(group.id);
                                            setShowGroupListMobile(false);
                                        }}
                                        type="button"
                                        disabled={firstRunConfigurationActive}
                                    >
                                        <span className="group-list-name">{group.name || 'Untitled Department'}</span>
                                    </button>
                                )}
                                <div className="group-list-line group-list-meta-line">
                                    <span className="group-list-dot">·</span>
                                    <span className="group-list-meta">{teamCount} {teamCount !== 1 ? 'Teams' : 'Team'}</span>
                                    {groupManageTab === 'boards' && <span className="group-list-meta">{formatGroupBoardSummary(group.board)}</span>}
                                </div>
                                {firstRunConfigurationActive && isActive ? (
                                    <span
                                        className="group-list-star group-list-star-status"
                                        data-first-run-guide-target="favorite"
                                        tabIndex={0}
                                        role="status"
                                        aria-label="Favorite Department, selected pending save"
                                    >♥</span>
                                ) : (
                                    <>
                                    <button
                                        type="button"
                                        className="group-list-star" data-settings-help="deptFavorite"
                                        aria-pressed={isDefault}
                                        aria-label={isDefault
                                            ? `${group.name || 'Department'} is your favorite Department`
                                            : `Set ${group.name || 'Department'} as your favorite Department`}
                                        onClick={(event) => {
                                            event.stopPropagation();
                                            if (personalGroupPreferencesEnabled) setFavoriteGroupDraft(group.id);
                                            else toggleDefaultGroupDraft(group.id);
                                        }}
                                        disabled={groupVisibilitySaving || !hasGroupScope}
                                    >{isDefault ? '♥' : '♡'}</button>
                                    {!hasGroupScope ? (
                                        <span className="group-modal-meta">Add a Team first</span>
                                    ) : groupVisibilitySaving ? (
                                        <span className="group-modal-meta">Saving your favorite…</span>
                                    ) : null}
                                    </>
                                )}
                                {isActive && nameConflict && (
                                    <span id={`group-name-error-${group.id}`} className="group-list-name-error" role="alert">
                                        {normalizedName ? 'Department names must be unique.' : 'Department name is required.'}
                                    </span>
                                )}
                            </div>
                        );
                    })}
                </div>
                {activeGroupDraft && (
                    <div className="group-preference-row" data-settings-help="deptVisibility">
                        {firstRunConfigurationActive ? (
                            <div
                                className="first-run-preference-status"
                                data-first-run-guide-target="visibility"
                                tabIndex={0}
                                role="status"
                                aria-label="Show in Department selector, checked. Favorite Departments are always shown"
                            >
                                Shown in Department selector
                            </div>
                        ) : (
                            <label className="group-visible-control">
                                <input
                                    type="checkbox"
                                    checked={isGroupVisibleInControls(activeGroupDraft.id)}
                                    aria-describedby={visibilityDescriptionIds}
                                    disabled={groupVisibilitySaving || activeGroupIsFavorite}
                                    onChange={() => toggleGroupVisibleInControls(activeGroupDraft.id)}
                                />
                                <span>{personalGroupPreferencesEnabled ? 'Show in my Department selector' : 'Show in Department selector'}</span>
                            </label>
                        )}
                        {(firstRunConfigurationActive || activeGroupIsFavorite) && (
                            <span id={favoriteVisibilityHelperId} className="group-visible-helper group-visible-favorite-helper">
                                Favorite Departments are always shown.
                            </span>
                        )}
                    </div>
                )}
            </fieldset>
            <div className="group-pane group-pane-right" ref={panel}>
                <div className="group-pane-mobile-header">
                    <button
                        className="secondary compact"
                        onClick={() => setShowGroupListMobile(true)}
                        type="button"
                    >
                        Departments
                    </button>
                    <div className="group-pane-mobile-title">
                        {activeGroupDraft ? (activeGroupDraft.name || 'Untitled Department') : 'No Department selected'}
                    </div>
                </div>
                {firstRunConfigurationActive && (
                    <div className="group-modal-meta">
                        {hasDuplicableGroup
                            ? 'Easiest way to get started: duplicate an existing Department, then adjust its Teams.'
                            : 'Create a Department, add its Teams, then save and choose it as your starting Department.'}
                    </div>
                )}
                {groupsError && (
                    <div className="group-modal-warning">{groupsError}</div>
                )}
                {(groupWarnings || []).length > 0 && (
                    <div className="group-modal-warning">
                        {(groupWarnings || []).join(' ')}
                    </div>
                )}
                {groupDraftError && (
                    <div className="group-modal-warning">
                        {groupDraftError}
                    </div>
                )}
                {!activeGroupDraft && (
                    <TeamsToolsLine
                        availableTeamCount={availableTeams.length}
                        teamCacheLabel={teamCacheLabel}
                        sprintGated={sprintGated}
                        loadingTeams={loadingTeams}
                        teamCatalogReady={teamCatalogReady}
                        teamCatalogCanRefresh={teamCatalogCanRefresh}
                        fetchAllTeamsFromJira={fetchAllTeamsFromJira}
                        firstRunConfigurationActive={firstRunConfigurationActive}
                    />
                )}
                {(groupDraft?.groups || []).length === 0 && (
                    <div className="group-pane-empty">No Departments yet. Click "Add Department" to create one.</div>
                )}
                {groupManageTab !== 'teams' ? props.children : activeGroupDraft ? (
                    <fieldset className="group-editor team-catalog-edit-lock" aria-busy={loadingTeams}>
                        <div className="group-editor-actions" data-department-heading="">
                            <strong>{activeGroupDraft.name || 'Untitled Department'}</strong>
                            <span className="group-modal-meta">Shared Department</span>
                            <details ref={tools} key={activeGroupDraft.id} data-settings-help="deptMore"
                                onToggle={event => { if (!event.currentTarget.open) setShowGroupImport(false); }}
                                onKeyDown={(event) => {
                                    if (event.key !== 'Escape' || !tools.current.open) return;
                                    event.stopPropagation();
                                    event.preventDefault();
                                    tools.current.open = false;
                                    tools.current.querySelector('summary').focus();
                                }}>
                                <summary>More</summary>
                                {showGroupImport ? (
                                    <div className="group-config-card" data-settings-help="deptImport">
                                        <textarea autoFocus aria-label="Department JSON" rows={6}
                                            value={groupImportText}
                                            onChange={event => setGroupImportText(event.target.value)}
                                            placeholder='{"version":1,"group":{...}}'
                                        />
                                        <div className="group-editor-actions">
                                            <button type="button" className="secondary compact" onClick={() => {
                                                setShowGroupImport(false);
                                                tools.current.querySelector('summary').focus();
                                            }}>Back</button>
                                            <button className="secondary compact" onClick={() => {
                                                if (window.confirm(`Replace the draft settings for ${activeGroupDraft.name}? Save to apply.`)) importGroupsConfig();
                                            }} type="button">Apply Import</button>
                                        </div>
                                    </div>
                                ) : (
                                    <div className="group-config-card" role="group" aria-label="Department actions">
                                        <button className="secondary compact" data-settings-help="deptDuplicate"
                                            onClick={() => create(true)} type="button">Duplicate</button>
                                        <button className="secondary compact" data-settings-help="deptExport"
                                            onClick={() => {
                                                tools.current.open = false;
                                                tools.current.querySelector('summary').focus();
                                                exportGroupsConfig();
                                            }} type="button">Export JSON</button>
                                        <button className="secondary compact" data-settings-help="deptImport"
                                            onClick={() => setShowGroupImport(true)} type="button">Import JSON</button>
                                        <button className="secondary compact danger" data-settings-help="deptDelete"
                                            onClick={() => {
                                                if (window.confirm(`Delete ${activeGroupDraft.name} when you save?\n\nA future Department with the same internal ID will inherit its Sprint review data. Archive the review columns first to prevent this.`)) removeGroupDraft(activeGroupDraft.id);
                                            }} type="button">Delete Department</button>
                                    </div>
                                )}
                            </details>
                        </div>
                        <div
                            className="group-projects-subsection team-selector" data-settings-help="deptTeams"
                            data-first-run-guide-target="teams"
                            data-onboarding-configuration-team-count={activeTeamIds.length}
                            data-onboarding-configuration-team-catalog-unavailable={availableTeams.length === 0 && !loadingTeams ? 'true' : 'false'}
                            tabIndex={-1}
                        >
                            <div className="team-selector-label">
                                Teams {activeTeamIds.length} of {MAX_GROUP_TEAMS}
                            </div>
                            <TeamsToolsLine
                                availableTeamCount={availableTeams.length}
                                teamCacheLabel={teamCacheLabel}
                                sprintGated={sprintGated}
                                loadingTeams={loadingTeams}
                                teamCatalogReady={teamCatalogReady}
                                teamCatalogCanRefresh={teamCatalogCanRefresh}
                                fetchAllTeamsFromJira={fetchAllTeamsFromJira}
                                firstRunConfigurationActive={firstRunConfigurationActive}
                            />
                            {activeTeamIds.length === 0 ? (
                                <div className="team-selector-empty">
                                    Add at least one Team.
                                </div>
                            ) : (
                                <div className="selected-teams-list">
                                    {activeTeamIds.map((teamId, index) => {
                                        const teamName = resolveTeamName(teamId);
                                        const isLast = index === activeTeamIds.length - 1;
                                        return (
                                            <div key={teamId} className="selected-team-chip is-wrapping">
                                                <span className="team-name">{teamName}</span>
                                                {availableTeams.find(team => team.id === teamId)?.sameNameInSprint && <span className="group-modal-meta"> (not in selected Sprint)</span>}
                                                <button
                                                    className="remove-btn"
                                                    onClick={() => removeTeamFromGroup(activeGroupDraft.id, teamId)}
                                                    type="button"
                                                    title="Remove team"
                                                    ref={isLast ? (node) => { teamChipLastRef.current[activeGroupDraft.id] = node; } : null}
                                                >
                                                    ×
                                                </button>
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                            {activeTeamIds.some(teamId => availableTeams.find(team => team.id === teamId)?.sameNameInSprint) && (
                                <div className="group-modal-warning" role="status">
                                    {availableTeams.filter(team => activeTeamIds.includes(team.id) && team.sameNameInSprint).map(team => team.name).join(', ')}: this Team ID was not seen in the selected Sprint, but another ID with the same name was. Keep both IDs if this Department needs work from both periods.
                                </div>
                            )}
                            {activeTeamIds.length >= MAX_GROUP_TEAMS ? (
                                <div className="group-field-helper">{MAX_GROUP_TEAMS} of {MAX_GROUP_TEAMS} Teams selected.</div>
                            ) : (
                                <>
                                {availableTeams.length === 0 && !loadingTeams && (
                                    <div className="team-selector-empty">
                                        No Teams available. Load tasks first or use Refresh teams above.
                                    </div>
                                )}
                                <div className="team-search-wrapper">
                                    <input
                                        aria-label="Search teams to add" data-onboarding-target="configuration-team-add"
                                        type="text"
                                        className="team-search-input"
                                        placeholder="Search teams to add..."
                                        disabled={availableTeams.length === 0 && !loadingTeams}
                                        value={activeTeamQuery}
                                        onChange={(event) => handleTeamSearchChange(activeGroupDraft.id, event.target.value)}
                                        onFocus={() => handleTeamSearchFocus(activeGroupDraft.id)}
                                        onBlur={() => handleTeamSearchBlur(activeGroupDraft.id)}
                                        onKeyDown={(event) => handleTeamSearchKeyDown(activeGroupDraft.id, event, activeTeamResultsLimited)}
                                        ref={(node) => { teamSearchInputRefs.current[activeGroupDraft.id] = node; }}
                                    />
                                    {teamSearchOpen[activeGroupDraft.id] && activeTeamQuery.trim() && (
                                        <div
                                            className="team-search-results"
                                            onMouseDown={(event) => event.preventDefault()}
                                        >
                                            {activeTeamResultsLimited.length === 0 ? (
                                                <div className="team-search-result-item is-empty">
                                                    No Teams found, or already used by another Department.
                                                </div>
                                            ) : (
                                                <>
                                                    {activeTeamResultsLimited.map((team, index) => (
                                                        <button
                                                            key={team.id}
                                                            type="button"
                                                            className={`team-search-result-item ${index === activeTeamIndex ? 'active' : ''}`}
                                                            onClick={() => addTeamToGroup(activeGroupDraft.id, team.id)}
                                                            disabled={!team.canAdd}
                                                        >
                                                            {team.name}
                                                        </button>
                                                    ))}
                                                    {teamMembershipWaiting && (
                                                        <div className="team-search-result-item is-empty">Wait for team membership to load</div>
                                                    )}
                                                    {activeTeamResultCount > activeTeamResultsLimited.length && (
                                                        <div className="team-search-more">
                                                            Showing {activeTeamResultsLimited.length} of {activeTeamResultCount}, keep typing to narrow.
                                                        </div>
                                                    )}
                                                </>
                                            )}
                                        </div>
                                    )}
                                    {teamSearchFeedback[activeGroupDraft.id] && (
                                        <div className={`team-search-feedback ${teamSearchFeedback[activeGroupDraft.id].tone || ''}`}>
                                            {teamSearchFeedback[activeGroupDraft.id].message}
                                        </div>
                                    )}
                                </div>
                                </>
                            )}
                        </div>
                        <GroupEpicSelector
                            label="Excluded capacity"
                            helper="Outside total" helpKey="deptExcluded"
                            placeholder={`Search ${parentPlural} by key or summary...`}
                            noResultsText={`No ${parentPlural} found`}
                            selectedEpics={activeGroupDraft?.excludedCapacityEpics || []}
                            issueDetails={capacityIssueDetails}
                            searchQuery={excludedEpicSearchQuery}
                            onSearchChange={handleExcludedEpicSearchChange}
                            onSearchFocus={handleExcludedEpicSearchFocus}
                            onSearchBlur={handleExcludedEpicSearchBlur}
                            onSearchKeyDown={handleExcludedEpicSearchKeyDown}
                            searchInputRef={excludedEpicSearchInputRef}
                            searchOpen={excludedEpicSearchOpen}
                            searchLoading={excludedEpicSearchLoading}
                            searchResults={filteredExcludedEpicSearchResults}
                            searchIndex={excludedEpicSearchIndex}
                            onAddEpic={(epicKey) => addGroupExcludedCapacityEpic(activeGroupDraft.id, epicKey)}
                            onRemoveEpic={(epicKey) => removeGroupExcludedCapacityEpic(activeGroupDraft.id, epicKey)}
                            chipLastRef={excludedEpicChipLastRef}
                        />
                        <GroupEpicSelector
                            label="Ad Hoc capacity"
                            helper="Inside total" helpKey="deptAdHoc"
                            placeholder={`Search ${parentPlural} by key or summary...`}
                            noResultsText={`No ${parentPlural} found`}
                            selectedEpics={activeGroupDraft?.adHocCapacityEpics || []}
                            issueDetails={capacityIssueDetails}
                            searchQuery={adHocEpicSearchQuery}
                            onSearchChange={handleAdHocEpicSearchChange}
                            onSearchFocus={handleAdHocEpicSearchFocus}
                            onSearchBlur={handleAdHocEpicSearchBlur}
                            onSearchKeyDown={handleAdHocEpicSearchKeyDown}
                            searchInputRef={adHocEpicSearchInputRef}
                            searchOpen={adHocEpicSearchOpen}
                            searchLoading={adHocEpicSearchLoading}
                            searchResults={filteredAdHocEpicSearchResults}
                            searchIndex={adHocEpicSearchIndex}
                            onAddEpic={(epicKey) => addGroupAdHocCapacityEpic(activeGroupDraft.id, epicKey)}
                            onRemoveEpic={(epicKey) => removeGroupAdHocCapacityEpic(activeGroupDraft.id, epicKey)}
                            chipLastRef={adHocEpicChipLastRef}
                        />
                        {showAllocationSection && (
                            <AllocationTypeSelector key={activeGroupDraft.id} backendUrl={BACKEND_URL} group={activeGroupDraft} savedWorkConfigurations={savedWorkConfigurations} setGroupDraft={setGroupDraft} bundleLoading={bundleLoading === true} />
                        )}
                        <div className="group-projects-subsection" data-settings-help="deptComponents" data-first-run-guide-target="components" tabIndex={-1}>
                            <div className="team-selector-label">Components</div>
                            {(activeGroupDraft?.missingInfoComponents || []).length > 0 ? (
                                <div className="selected-teams-list">
                                    {activeGroupDraft.missingInfoComponents.map(comp => (
                                        <div key={comp} className="selected-team-chip is-wrapping">
                                            <span className="team-name">{comp}</span>
                                            <button
                                                className="remove-btn"
                                                onClick={() => removeGroupMissingInfoComponent(activeGroupDraft.id, comp)}
                                                title={`Remove ${comp}`}
                                                type="button"
                                            >×</button>
                                        </div>
                                    ))}
                                </div>
                            ) : (
                                <div className="team-selector-empty">
                                    No Components: Missing Information and Lead Times use Teams only, and the Legacy Board's Component scope is unavailable.
                                </div>
                            )}
                            <div className="team-search-wrapper">
                                <input
                                    type="text"
                                    className="team-search-input"
                                    aria-label="Search Components to add" placeholder="Search Components to add..."
                                    value={componentSearchQuery}
                                    onChange={(e) => {
                                        setComponentSearchQuery(e.target.value);
                                        setComponentSearchOpen(true);
                                    }}
                                    onFocus={() => setComponentSearchOpen(true)}
                                    onBlur={() => window.setTimeout(() => setComponentSearchOpen(false), 200)}
                                    onKeyDown={handleComponentSearchKeyDown}
                                />
                                {componentSearchOpen && componentSearchQuery.trim() && (
                                    <div className="team-search-results">
                                        {componentSearchLoading ? (
                                            <div className="team-search-result-item is-empty">Searching...</div>
                                        ) : filteredComponentSearchResults.length === 0 ? (
                                            <div className="team-search-result-item is-empty">No Components found</div>
                                        ) : filteredComponentSearchResults.map((comp, index) => (
                                            <div
                                                key={comp.id || comp.name}
                                                className={`team-search-result-item ${index === componentSearchIndex ? 'active' : ''}`}
                                                onMouseDown={(e) => {
                                                    e.preventDefault();
                                                    addGroupMissingInfoComponent(activeGroupDraft.id, comp.name);
                                                }}
                                            >
                                                {comp.name}
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </div>
                    </fieldset>
                ) : (
                    <div className="group-pane-empty">Select a Department to edit, or add a new one.</div>
                )}
            </div>
        </div>
    );
}
