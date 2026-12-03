// Reference props for the Department editor (Settings -> Departments -> Department setup).
//
// Synthetic only: Team names, Components, Allocation values and Jira keys below are invented.
// The shape is the prop bag DepartmentsSettingsTab hands to TeamGroupsSettings, so the Playwright
// harness mounts the real component against it and later tasks can reuse it for markup probes and
// geometry assertions. ESM so CJS suites can `await import()` it and esbuild can bundle it.
//
// Reference data (design 1a "Fit"): 8 Teams selected of 12 available, 4 Components, one Product
// and one Tech Allocation value, 7 Ad Hoc and 5 Excluded keys, personal Department preferences on,
// Sprint-gating off, workspace promoted (a saved DELIVERY Allocation field), no first-run guide.

export const REFERENCE_DEPARTMENT_ID = 'northwind';

export const REFERENCE_TEAMS = [
    { id: 'team-01', name: 'Aurora' },
    { id: 'team-02', name: 'Borealis' },
    { id: 'team-03', name: 'Cascade' },
    { id: 'team-04', name: 'Delta' },
    { id: 'team-05', name: 'Ember' },
    { id: 'team-06', name: 'Fjord' },
    { id: 'team-07', name: 'Glacier' },
    { id: 'team-08', name: 'Harbor' },
    { id: 'team-09', name: 'Island' },
    { id: 'team-10', name: 'Juniper' },
    { id: 'team-11', name: 'Kestrel' },
    { id: 'team-12', name: 'Lagoon' },
];

export const REFERENCE_SELECTED_TEAM_IDS = REFERENCE_TEAMS.slice(0, 8).map((team) => team.id);
export const REFERENCE_COMPONENTS = ['Payments', 'Checkout', 'Identity', 'Reporting'];
export const REFERENCE_AD_HOC_KEYS = ['DEMO-101', 'DEMO-102', 'DEMO-103', 'DEMO-104', 'DEMO-105', 'DEMO-106', 'DEMO-107'];
export const REFERENCE_EXCLUDED_KEYS = ['DEMO-201', 'DEMO-202', 'DEMO-203', 'DEMO-204', 'DEMO-205'];
export const REFERENCE_ALLOCATION_TYPES = [
    { value: 'Platform renewal', type: 'product' },
    { value: 'Operations', type: 'tech' },
];

export function referenceDepartment(overrides = {}) {
    return {
        id: REFERENCE_DEPARTMENT_ID,
        name: 'Northwind',
        teamIds: [...REFERENCE_SELECTED_TEAM_IDS],
        teamLabels: {},
        missingInfoComponents: [...REFERENCE_COMPONENTS],
        excludedCapacityEpics: [...REFERENCE_EXCLUDED_KEYS],
        adHocCapacityEpics: [...REFERENCE_AD_HOC_KEYS],
        allocationTypes: REFERENCE_ALLOCATION_TYPES.map((entry) => ({ ...entry })),
        board: null,
        ...overrides,
    };
}

// Two more Departments so the left list reads like the app; the editor edits the first.
export function referenceDepartments() {
    return [
        referenceDepartment(),
        referenceDepartment({
            id: 'contoso', name: 'Contoso', teamIds: ['team-09', 'team-10'], missingInfoComponents: [],
            excludedCapacityEpics: [], adHocCapacityEpics: [], allocationTypes: [],
        }),
        referenceDepartment({
            id: 'fabrikam', name: 'Fabrikam', teamIds: ['team-11'], missingInfoComponents: [],
            excludedCapacityEpics: [], adHocCapacityEpics: [], allocationTypes: [],
        }),
    ];
}

// A saved DELIVERY bundle whose Allocation field is mapped (see savedAllocationSource).
export function referenceSavedWorkConfigurations() {
    return {
        configurations: [{
            model: 'rnd_2027',
            fields: { allocation: { fieldId: 'customfield_00000' } },
            scope: { projects: [{ key: 'DEMO' }] },
            hierarchy: { parentIssueTypeId: '10000' },
        }],
    };
}

const noop = () => {};
const searchRef = () => ({ current: null });

// Props are plain data and no-ops: today's editor needs no live state to render its saved view, and
// the measurement harness never interacts with it. `overrides` replaces any prop (for example
// `personalGroupPreferencesEnabled`, `loadingTeams`, `showGroupImport: true`).
export function referenceDepartmentEditorProps(overrides = {}) {
    const groups = referenceDepartments();
    const props = {
        BACKEND_URL: '',
        savedWorkConfigurations: referenceSavedWorkConfigurations(),
        setGroupDraft: noop,
        workModel: 'legacy',
        entityNames: { parent: 'Epic', parentPlural: 'Epics' },
        groupManageTab: 'teams',
        showGroupListMobile: false,
        setShowGroupListMobile: noop,
        addGroupDraftRow: noop,
        groupSearchQuery: '',
        setGroupSearchQuery: noop,
        filteredGroupDrafts: groups,
        activeGroupDraft: groups[0],
        groupDraft: { groups, defaultGroupId: '' },
        visibleGroupDraftIds: groups.map((group) => group.id),
        toggleGroupVisibleInControls: noop,
        isGroupVisibleInControls: () => true,
        groupVisibilitySaving: false,
        setActiveGroupDraftId: noop,
        groupsError: '',
        groupWarnings: [],
        groupDraftError: '',
        fetchAllTeamsFromJira: noop,
        loadingTeams: false,
        teamCatalogReady: true,
        teamCatalogCanRefresh: true,
        teamCacheLabel: 'cached 2 minutes ago',
        updateGroupDraftName: noop,
        toggleDefaultGroupDraft: noop,
        personalGroupPreferencesEnabled: true,
        favoriteGroupDraftId: 'contoso',
        setFavoriteGroupDraft: noop,
        duplicateGroupDraft: noop,
        resolveTeamName: (teamId) => REFERENCE_TEAMS.find((team) => team.id === teamId)?.name || teamId,
        removeTeamFromGroup: noop,
        teamChipLastRef: { current: {} },
        availableTeams: REFERENCE_TEAMS.map((team) => ({
            ...team, canAdd: true, availableInSprint: true, sameNameInSprint: false,
        })),
        activeTeamQuery: '',
        handleTeamSearchChange: noop,
        handleTeamSearchFocus: noop,
        handleTeamSearchBlur: noop,
        handleTeamSearchKeyDown: noop,
        activeTeamResultsLimited: [],
        activeTeamResultCount: 0,
        sprintGated: false,
        promoted: true,
        teamSearchInputRefs: { current: {} },
        teamSearchOpen: {},
        activeTeamIndex: 0,
        addTeamToGroup: noop,
        teamSearchFeedback: {},
        componentSearchQuery: '',
        setComponentSearchQuery: noop,
        setComponentSearchOpen: noop,
        componentSearchOpen: false,
        componentSearchLoading: false,
        filteredComponentSearchResults: [],
        componentSearchIndex: 0,
        handleComponentSearchKeyDown: noop,
        addGroupMissingInfoComponent: noop,
        removeGroupMissingInfoComponent: noop,
        excludedEpicSearchQuery: '',
        handleExcludedEpicSearchChange: noop,
        handleExcludedEpicSearchFocus: noop,
        handleExcludedEpicSearchBlur: noop,
        handleExcludedEpicSearchKeyDown: noop,
        excludedEpicSearchInputRef: searchRef(),
        excludedEpicSearchOpen: false,
        excludedEpicSearchLoading: false,
        filteredExcludedEpicSearchResults: [],
        excludedEpicSearchIndex: 0,
        addGroupExcludedCapacityEpic: noop,
        removeGroupExcludedCapacityEpic: noop,
        excludedEpicChipLastRef: searchRef(),
        adHocEpicSearchQuery: '',
        handleAdHocEpicSearchChange: noop,
        handleAdHocEpicSearchFocus: noop,
        handleAdHocEpicSearchBlur: noop,
        handleAdHocEpicSearchKeyDown: noop,
        adHocEpicSearchInputRef: searchRef(),
        adHocEpicSearchOpen: false,
        adHocEpicSearchLoading: false,
        filteredAdHocEpicSearchResults: [],
        adHocEpicSearchIndex: 0,
        addGroupAdHocCapacityEpic: noop,
        removeGroupAdHocCapacityEpic: noop,
        adHocEpicChipLastRef: searchRef(),
        showGroupImport: false,
        setShowGroupImport: noop,
        exportGroupsConfig: noop,
        groupImportText: '',
        setGroupImportText: noop,
        importGroupsConfig: noop,
        removeGroupDraft: noop,
        firstRunConfigurationActive: false,
    };
    return { ...props, ...overrides };
}

// Pane scroll height (`.group-pane-right` scrollHeight, px) of today's editor with Advanced
// collapsed, per viewport width, measured for the reference props above by
// tests/ui/department_editor_clarity.spec.js. The pane's content height does not depend on the
// viewport (the modal is width-capped at 980px for both), so the two values are equal; the
// pane's visible height is 546px at 1440x900 and 445px at 1280x720, which is why it scrolls.
export const BASELINE_PANE_SCROLL_HEIGHT = { 1440: 1099, 1280: 1099 };
