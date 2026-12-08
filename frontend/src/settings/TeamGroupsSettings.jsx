import * as React from 'react';
import AllocationTypeSelector from './AllocationTypeSelector.jsx';
import GroupEpicSelector from './GroupEpicSelector.jsx';
import { groupHasScope } from './groupConfigUtils.js';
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
                    Search list: {availableTeamCount} Team{availableTeamCount === 1 ? '' : 's'}, {teamCacheLabel}. Teams already used by another Department are not offered.
                </span>
            </div>
            {sprintGated && (
                <div className="group-modal-meta">Teams not in the selected Sprint are listed but cannot be added.</div>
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
    // Allocation values alone also scope a Department, so the empty Teams text names them wherever that section is in view.
    const showAllocationSection = promoted === true || (activeGroupDraft?.allocationTypes || []).length > 0;
    const activeTeamIds = activeGroupDraft?.teamIds || [];
    const teamMembershipWaiting = sprintGated && activeTeamResultsLimited.some(team => !team.canAdd && team.availableInSprint == null);

    return (
        <>
                                {groupManageTab === 'teams' && (
                                <div className="group-modal-body group-modal-split">
                                    <fieldset
                                        className={`group-pane group-pane-left team-catalog-edit-lock ${showGroupListMobile ? 'is-mobile-active' : ''}`}
                                        aria-busy={loadingTeams}
                                    >
                                        <div className="group-pane-header">
                                            <div className="group-pane-header-row">
                                                <div className="group-pane-title">Departments</div>
                                                <button className="secondary compact group-add-button" onClick={addGroupDraftRow} type="button" disabled={firstRunConfigurationActive}>
                                                    + Add Department
                                                </button>
                                            </div>
                                            <div className="group-pane-search">
                                                <input
                                                    type="text"
                                                    className="group-filter-input"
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
                                                                className="group-list-name-input"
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
                                                                className="group-list-star"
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
                                    </fieldset>
                                    <div className="group-pane group-pane-right">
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
                                        {activeGroupDraft ? (
                                            <fieldset
                                                className="group-editor team-catalog-edit-lock"
                                                aria-busy={loadingTeams}
                                            >
                                                <div className="group-projects-subsection">
                                                    <div className="team-selector-label">Department</div>
                                                    <div className="group-preference-row">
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
                                                                <span>Show in Department selector</span>
                                                            </label>
                                                        )}
                                                        {personalGroupPreferencesEnabled && (
                                                            <span className="group-visible-helper">Only affects your own Department menu.</span>
                                                        )}
                                                        {(firstRunConfigurationActive || activeGroupIsFavorite) && (
                                                            <span id={favoriteVisibilityHelperId} className="group-visible-helper group-visible-favorite-helper">
                                                                Favorite Departments are always shown.
                                                            </span>
                                                        )}
                                                    </div>
                                                    <div className="group-editor-actions">
                                                        <button
                                                            className="secondary compact"
                                                            onClick={() => duplicateGroupDraft(activeGroupDraft.id)}
                                                            type="button"
                                                        >
                                                            Duplicate
                                                        </button>
                                                        <span className="group-field-helper">Creates a new Department with a copy of these settings.</span>
                                                    </div>
                                                </div>
                                                <div
                                                    className="group-projects-subsection team-selector"
                                                    data-first-run-guide-target="teams"
                                                    data-onboarding-configuration-team-count={activeTeamIds.length}
                                                    data-onboarding-configuration-team-catalog-unavailable={availableTeams.length === 0 && !loadingTeams ? 'true' : 'false'}
                                                    tabIndex={-1}
                                                >
                                                    <div className="team-selector-label">
                                                        Teams {activeTeamIds.length} of {MAX_GROUP_TEAMS}
                                                    </div>
                                                    <div className="group-field-helper">Teams whose Jira work belongs to this Department. Maximum {MAX_GROUP_TEAMS}.</div>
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
                                                            Add Teams or Components to scope this Department's work{showAllocationSection ? ' or DELIVERY Allocation values' : ''}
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
                                                                data-onboarding-target="configuration-team-add"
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
                                                <div className="group-projects-subsection" data-first-run-guide-target="components" tabIndex={-1}>
                                                    <div className="team-selector-label">Components</div>
                                                    <div className="group-field-helper">
                                                        Jira Components that scope this Department's {parentPlural}: Missing Information, Lead Times, and the Legacy Board (Boards tab).
                                                    </div>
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
                                                            placeholder="Search Components to add..."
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
                                                {showAllocationSection && (
                                                    <AllocationTypeSelector key={activeGroupDraft.id} backendUrl={BACKEND_URL} group={activeGroupDraft} savedWorkConfigurations={savedWorkConfigurations} setGroupDraft={setGroupDraft} bundleLoading={bundleLoading === true} />
                                                )}
                                                <GroupEpicSelector
                                                    label="Ad Hoc capacity"
                                                    helper={`${parentPlural} whose work is extra or urgent client needs, tracked as its own category inside capacity. Keys from the other era stay listed.`}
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
                                                <GroupEpicSelector
                                                    label="Excluded capacity"
                                                    helper={`${parentPlural} whose work is not counted in a Team's capacity: mandatory quarter activities, operations and management. Keys from the other era stay listed.`}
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
                                                <div className="group-projects-subsection">
                                                    <div className="team-selector-label">Data</div>
                                                    <div className="group-editor-actions">
                                                        <button className="secondary compact" onClick={exportGroupsConfig} type="button">
                                                            Export JSON
                                                        </button>
                                                        <span className="group-field-helper">Downloads this Department's saved settings.</span>
                                                    </div>
                                                    <div className="group-editor-actions">
                                                        <button
                                                            className="secondary compact"
                                                            onClick={() => setShowGroupImport(true)}
                                                            type="button"
                                                        >
                                                            Import JSON
                                                        </button>
                                                        <span className="group-field-helper">Replaces only this Department's settings draft; Save to persist.</span>
                                                    </div>
                                                    {showGroupImport && (
                                                        <>
                                                            <textarea
                                                                value={groupImportText}
                                                                onChange={(event) => setGroupImportText(event.target.value)}
                                                                placeholder='{"version":1,"group":{...}}'
                                                            />
                                                            <div>
                                                                <button className="secondary compact" onClick={importGroupsConfig} type="button">
                                                                    Apply Import
                                                                </button>
                                                            </div>
                                                        </>
                                                    )}
                                                </div>
                                                <div className="group-projects-subsection">
                                                    <div className="group-danger-zone">
                                                        <div>
                                                            <div className="group-danger-title">Danger zone</div>
                                                            <div className="group-field-helper">Delete applies when you Save. A Department added later that receives the same internal id reattaches this one's Sprint review data; archiving its review columns avoids that.</div>
                                                        </div>
                                                        <button
                                                            className="secondary compact danger"
                                                            onClick={() => removeGroupDraft(activeGroupDraft.id)}
                                                            type="button"
                                                        >
                                                            Delete Department
                                                        </button>
                                                    </div>
                                                </div>
                                            </fieldset>
                                        ) : (
                                            <div className="group-pane-empty">Select a Department to edit, or add a new one.</div>
                                        )}
                                    </div>
                                </div>
                                )}
        </>
    );
}
